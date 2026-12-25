const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze, compare, reconcile } = require("../.build/engine");
const { parsePack, rules } = require("../.build/pack");
const { nextWitness, packs } = require("./decision-fixture.cjs");
const next = packs.find((p) => p.name === "nextjs");
const matrix = require("node:fs")
  .readFileSync("docs/research/next-release-review.md", "utf8")
  .split("\n")
  .filter((row) => row.startsWith("| NEXT-"))
  .map((row) => row.split(" | "));
const recent = "16.3.5";
const older = "15.5.26";
// These only warn on both releases.
const held = [
  "CONFIG-003",
  "EXPORT-API",
  "FETCH-001",
  "FILE-002",
  "IMAGE-001",
  "LAYOUT-001",
  "LOADING-001",
  "REVALIDATE-001",
  "ROUTER-001",
  "SCRIPT-001",
].map((k) => "NEXT-" + k);
const skipped = [
  "BUILD-001",
  "MIG-001",
  "PROXY-001",
  "PROXY-002",
  "SLOT-001",
  "ISR-001",
  "RUNTIME-002",
  "CACHE-001",
  "REVALIDATE-001",
  "EXPORT-001",
].map((k) => "NEXT-" + k);
const run = (version, extra) =>
  analyze(
    {
      "package.json": JSON.stringify({ dependencies: { next: version } }),
      "package-lock.json": JSON.stringify({
        packages: { "node_modules/next": { version } },
      }),
      ...extra,
    },
    [next],
  );
for (const version of [older, recent]) {
  const old = version === older;
  const advisory = new Set([
    ...held.filter((id) => !old || !skipped.includes(id)),
    ...(old ? ["NEXT-WORKSPACE-001"] : ["NEXT-MIG-001", "NEXT-EXPORT-001"]),
  ]);
  const inactive = new Set(old ? skipped : []);
  const release = next.verifiedReleases.find((r) => r.version === version);
  test(
    "each Next.js decision has release evidence, advice or an inapplicable result at " +
      version,
    () => {
      const files = nextWitness(version);
      const entry = "app/(a)/@slot/[id]/page.tsx";
      files[entry] = files[entry].replace("return []", "return {}");
      const report = analyze(files, [next], { required: ["nextjs"] });
      assert.equal(report.bindings.length, 3);
      assert.equal(rules(next).length, 47);
      const verified = rules(next)
        .map((r) => r.id)
        .filter((id) => !inactive.has(id) && !advisory.has(id))
        .sort();
      assert.equal(verified.length, old ? 27 : 35);
      assert.deepEqual(Object.keys(release.rules).sort(), verified);
      assert.deepEqual(
        matrix.map((row) => row[0].slice(2)).sort(),
        rules(next)
          .map((r) => r.id)
          .sort(),
      );
      for (const row of matrix) {
        const id = row[0].slice(2);
        const proof = release.rules[id];
        const expected = proof
          ? proof.test
            ? "[Test](" + proof.test + ")"
            : "[Contract](" + proof.contract + ")"
          : inactive.has(id)
            ? "[N/A](" + release.inapplicable[id] + ")"
            : "Advice";
        assert.equal(row[old ? 2 : 1], expected, id);
      }
      for (const b of report.bindings) {
        assert.equal(b.version, version);
        assert.deepEqual(
          [...b.unverifiedRules].sort(),
          [...advisory, ...inactive].sort(),
        );
        assert.deepEqual(
          [...(b.inapplicableRules ?? [])].sort(),
          [...inactive].sort(),
        );
      }
      for (const { id } of rules(next)) {
        const fs = report.findings.filter((f) => f.rule === id);
        const results = report.evaluations.filter((e) => e.rule === id);
        assert.ok(results.length, id);
        if (inactive.has(id)) {
          assert.equal(fs.length, 0, id);
          assert.ok(
            results.every((e) => e.outcome === "inapplicable"),
            id,
          );
          continue;
        }
        assert.ok(fs.length, id);
        assert.ok(
          results.some(
            (e) =>
              e.outcome === "violation" && !!e.advisory === advisory.has(id),
          ),
          id,
        );
        for (const f of fs) {
          assert.equal(!!f.advisory, advisory.has(id), id);
          assert.equal(f.version, version);
          if (advisory.has(id))
            assert.equal(f.unverified.evidence.next, next.version);
          else {
            assert.equal(f.source, release.rules[id].source);
            const proof = release.rules[id];
            for (const url of [proof.source, proof.test ?? proof.contract])
              assert.ok(url.includes("/blob/v" + version + "/"), id);
          }
        }
      }
      assert.deepEqual(compare(report, report).added, []);
    },
  );
  test(
    "array returns, uncertain filenames and typed settings at " + version,
    () => {
      const entry = (value) => ({
        "next.config.ts": "export default {cacheComponents:true}",
        "app/[id]/page.tsx":
          "export function generateStaticParams(){return " + value + "}",
      });
      const empty = run(version, entry("[]"));
      assert.deepEqual(
        empty.findings.map((f) => f.rule),
        old ? [] : ["NEXT-RENDER-001"],
      );
      assert.equal(run(version, entry("[{id:'x'}]")).findings.length, 0);
      const unknown = run(version, entry("load()"));
      assert.ok(
        unknown.unknown.some((g) => g.rules?.includes("NEXT-RENDER-001")),
      );
      assert.equal(unknown.findings.length, 0);
      const cfg = run(version, {
        "next.config.mts": "export default {pageExtensions:[]}",
        "app/page.js": "",
        "app/route.js": "",
      });
      assert.equal(cfg.findings.length, 0);
      assert.ok(cfg.unknown.some((g) => g.reason.includes("filename")));
      const wrong = run(version, {
        "next.config.js": "module.exports={pageExtensions:7,distDir:false}",
      });
      assert.equal(wrong.findings.length, 2);
      assert.ok(wrong.findings.every((f) => f.advisory));
    },
  );
}
test("changing the locked Next release or losing the lock cannot establish novelty or clear pending", () => {
  const files = { "app/page.js": "export default function Page(){}" };
  const bad = {
    ...files,
    "app/route.js": "export function GET(){return new Response(null)}",
  };
  const baseline = run(older, files);
  const after = run(older, bad);
  const initial = reconcile(baseline, after);
  assert.deepEqual(
    initial.pending.map((f) => f.rule),
    ["NEXT-APP-001"],
  );
  assert.equal(compare(baseline, run(recent, bad)).uncertain.length, 1);
  for (const retry of [
    run(older, { ...bad, "package-lock.json": "{}" }),
    run("16.3.6", bad),
    run("15.5.26-rc.1", bad),
  ]) {
    assert.ok(retry.findings.every((f) => f.advisory));
    const result = reconcile(baseline, retry, initial.pending, true);
    assert.equal(result.hidden, 1);
    assert.equal(reconcile(retry, after, result.pending).diff.added.length, 1);
    assert.deepEqual(reconcile(retry, baseline, result.pending).pending, []);
  }
});
test("release exclusions need valid IDs, fields and filenames and cannot override proofs", () => {
  const r = next.verifiedReleases.find((r) => r.version === older);
  const url = r.rules["NEXT-APP-001"].source;
  for (const overrides of [
    { inapplicable: { "NEXT-APP-001": url } },
    { inapplicable: { OTHER: url } },
    { ignoredSettings: { missing: url } },
    { ignoredSettings: { pageExtensions: url } },
    { uncertainConfigs: { "other.js": url } },
  ])
    assert.throws(
      () => parsePack({ ...next, verifiedReleases: [{ ...r, ...overrides }] }),
      /Invalid/,
    );
});
