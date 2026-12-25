const fs = require("node:fs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze, compare, reconcile } = require("../.build/engine");
const { parsePack, rules } = require("../.build/pack");
const { packs, nestWitness } = require("./decision-fixture.cjs");
const nest = packs.find((p) => p.name === "nestjs");
const older = "12.6.3";
const release = nest.verifiedReleases.find((r) => r.version === older);
const run = (input) => analyze(input, [nest]);

test("the 12.6.3 witness covers each ID with the reviewed authority and release links", () => {
  const inputs = nestWitness(older);
  const report = analyze(inputs, [nest], { required: ["nestjs"] });
  const binding = report.bindings[0];
  assert.deepEqual(binding.target, binding.evidence);
  assert.equal(binding.version, older);
  // Both checks arrived with 12.7. The older release starts with these values.
  const inactive = ["NEST-CTRL-003", "NEST-MW-001"];
  const [eligible, skipped, held] = fs
    .readFileSync("docs/research/nest-12.6.3.md", "utf8")
    .split(/## (?:Rules that do not apply|Advisory rules)/);
  const ids = (text) =>
    text
      .split("\n")
      .filter((line) => line.startsWith("| NEST-"))
      .flatMap((line) => line.split("|")[1].match(/NEST-[A-Z0-9-]+/g));
  assert.deepEqual(ids(eligible).sort(), Object.keys(release.rules).sort());
  assert.deepEqual(ids(skipped).sort(), inactive);
  assert.deepEqual(Object.keys(release.inapplicable).sort(), inactive);
  assert.deepEqual([...binding.inapplicableRules].sort(), inactive);
  assert.deepEqual(
    [...ids(held), ...inactive].sort(),
    [...binding.unverifiedRules].sort(),
  );
  const core = rules(nest);
  assert.equal(core.length, 53);
  assert.equal(Object.keys(release.rules).length, 46);
  assert.equal(binding.unverifiedRules.length, 7);
  for (const rule of core) {
    const id = rule.id;
    if (inactive.includes(id)) {
      const results = report.evaluations.filter((e) => e.rule === id);
      assert.ok(results.length, id);
      assert.ok(
        results.every((e) => e.outcome === "inapplicable"),
        id,
      );
      assert.ok(!report.findings.some((f) => f.rule === id), id);
      continue;
    }
    const advisory = !!rule.advisory;
    const proof = release.rules[id];
    assert.equal(!!proof, !advisory, id);
    if (proof) {
      const row = eligible
        .split("\n")
        .find((line) => line.startsWith("| " + id + " |"));
      assert.ok(
        row.includes(proof.source) &&
          row.includes(proof.test ?? proof.contract),
        id,
      );
    }
    assert.equal(binding.unverifiedRules.includes(id), advisory, id);
    assert.equal(binding.ruleEvidence[id], advisory ? nest.version : older, id);
    const findings = report.findings.filter((f) => f.rule === id);
    assert.ok(findings.length, id);
    assert.ok(
      report.evaluations.some(
        (e) =>
          e.rule === id &&
          e.outcome === "violation" &&
          !!e.advisory === advisory,
      ),
      id,
    );
    for (const f of findings) {
      assert.equal(!!f.advisory, advisory, id);
      assert.equal(f.version, older);
      if (advisory) {
        assert.equal(f.unverified.evidence[nest.dependency], nest.version);
        assert.equal(f.unverified.evidence["@nestjs/common"], nest.version);
      } else {
        assert.equal(f.source, proof.source);
        assert.match(
          f.source,
          /\/blob\/v12\.6\.3\/|^https:\/\/nodejs\.org\/docs\//,
        );
        if (proof.test)
          assert.match(proof.test, /\/blob\/v12\.6\.3\/.*\.spec\.ts#L/);
      }
    }
  }
  assert.deepEqual(compare(report, report).added, []);
});

function view(version, bad, common = version) {
  const files = nestWitness(version, common);
  return {
    "package.json": JSON.stringify({
      dependencies: { "@nestjs/core": version, "@nestjs/common": common },
    }),
    "package-lock.json": files["package-lock.json"],
    "app.ts": bad
      ? files["bootstrap.ts"]
      : "import {Module} from '@nestjs/common'; import {NestFactory} from '@nestjs/core'; @Module({}) class App{} NestFactory.create(App)",
  };
}

test("advice coexists with verified violations and incomplete retries retain pending findings", () => {
  const baseline = run(view(older, false));
  const failing = run(view(older, true));
  const result = reconcile(baseline, failing);
  const ids = (a) => a.map((f) => f.rule).sort();
  assert.deepEqual(ids(result.diff.added), [
    "NEST-CTRL-002",
    "NEST-DI-002",
    "NEST-DI-003",
  ]);
  assert.deepEqual(ids(result.diff.advisory), []);
  assert.deepEqual(result.pending, result.diff.added);
  for (const input of [
    view("12.6.4", true),
    view(older, true, nest.version),
    view(nest.version, true, older),
    view("12.6.3-beta.1", true),
    { ...view(older, true), "package-lock.json": "{}" },
  ]) {
    const other = run(input);
    assert.ok(other.findings.every((f) => f.advisory));
    assert.throws(
      () => analyze(input, [nest], { required: ["nestjs"] }),
      /No verified binding/,
    );
    const retry = reconcile(baseline, other, result.pending, true);
    assert.equal(retry.hidden, 3);
    assert.deepEqual(
      ids(reconcile(other, failing, retry.pending).diff.added),
      ids(result.pending),
    );
    assert.deepEqual(reconcile(other, baseline, retry.pending).pending, []);
  }
  const transition = compare(baseline, run(view(nest.version, true)));
  assert.equal(transition.uncertain.length, 5);
  assert.deepEqual(transition.added, []);
});

test("release reviews reject partial tuples, duplicate versions and unauthorized rules", () => {
  const proof = release.rules["NEST-DI-006"];
  for (const entry of [
    { ...release, requires: {} },
    { ...release, version: "^12" },
    { ...release, version: nest.version },
    { ...release, rules: {} },
    ...["UNKNOWN", "NEST-VALIDATE-001", "NEST-MW-001"].map((id) => ({
      ...release,
      rules: { [id]: proof },
    })),
    { ...release, rules: { "NEST-DI-006": { source: proof.source } } },
  ])
    assert.throws(() => parsePack({ ...nest, verifiedReleases: [entry] }));
  assert.throws(
    () => parsePack({ ...nest, verifiedReleases: [release, release] }),
    /Duplicate release/,
  );
});

test("factory overrides use the semantics of the locked core release", () => {
  const testing = packs.find((p) => p.name === "nest-testing");
  function check(version, options = "{factory:()=>({})}") {
    const files = nestWitness(version);
    const pkg = JSON.parse(files["package.json"]);
    const lock = JSON.parse(files["package-lock.json"]);
    pkg.dependencies[testing.dependency] = version;
    lock.packages["node_modules/" + testing.dependency].version = version;
    return analyze(
      {
        "package.json": JSON.stringify(pkg),
        "package-lock.json": JSON.stringify(lock),
        "app.ts": `import {Test} from '@nestjs/testing'
        import {Injectable,Scope} from '@nestjs/common'
        @Injectable({scope:Scope.REQUEST}) class Reader {}
        const ctx=await Test.createTestingModule({providers:[Reader]})
          .overrideProvider(Reader).useFactory(${options}).compile()
        ctx.get(Reader)`,
      },
      [testing],
    );
  }
  const scoped = check(older);
  assert.deepEqual(
    scoped.findings.map((f) => f.rule),
    ["NEST-TEST-001"],
  );
  assert.ok(!scoped.findings[0].advisory);
  assert.equal(scoped.findings[0].version, older);
  assert.equal(
    scoped.findings[0].source,
    testing.verifiedReleases.find((r) => r.version === older).rules[
      "NEST-TEST-001"
    ].source,
  );
  const current = check(nest.version);
  assert.equal(current.findings.length, 0);
  assert.equal(current.unknown.length, 0);
  const dynamic = check(older, "options()");
  assert.equal(dynamic.findings.length, 0);
  assert.ok(dynamic.unknown.some((g) => g.pack === testing.name));
});
