const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");

const nest = loadPacks("packs").find((pack) => pack.name === "nestjs");
const dependencies = { [nest.dependency]: nest.version, ...nest.requires };
const files = {
  "package.json": JSON.stringify({ dependencies }),
  "package-lock.json": JSON.stringify({
    packages: Object.fromEntries(
      Object.entries(dependencies).map(([name, version]) => [
        "node_modules/" + name,
        { version },
      ]),
    ),
  }),
  "app.ts": `import {Controller,Get,Module,Version,VersioningType,VERSION_NEUTRAL} from '@nestjs/common'
import {NestFactory} from '@nestjs/core'
@Controller('items') class C {
  @Get() @Version(VERSION_NEUTRAL) first() { return 'first' }
  @Get() @Version(VERSION_NEUTRAL) second() { return 'second' }
  @Get() @Version('2') v2() { return 'v2' }
}
@Module({controllers:[C]}) class App {}
const app=await NestFactory.create(App,{routeConflictPolicy:{duplicate:'error'}})
app.enableVersioning({type:VersioningType.URI,defaultVersion:'1'})
await app.listen(0)`,
};

test("VERSION_NEUTRAL projects the unversioned route and exposes its duplicate", () => {
  const report = analyze(files, [nest]);
  assert.deepEqual(
    report.findings.map((finding) => finding.rule),
    ["NEST-ROUTE-001"],
  );
  assert.deepEqual(
    report.map
      .filter((entry) => entry.kind === "effectiveRoute")
      .map((entry) => entry.key)
      .sort(),
    ["GET /items", "GET /items", "GET /v2/items"],
  );
});

test("neutral URI defaults and controller versions honor method overrides", () => {
  const source = files["app.ts"].replaceAll("@Version(VERSION_NEUTRAL) ", "");
  for (const app of [
    source.replace("defaultVersion:'1'", "defaultVersion:VERSION_NEUTRAL"),
    source.replace(
      "Controller('items')",
      "Controller({path:'items',version:VERSION_NEUTRAL})",
    ),
  ]) {
    const report = analyze({ ...files, "app.ts": app }, [nest]);
    assert.deepEqual(
      report.findings.map((x) => x.rule),
      ["NEST-ROUTE-001"],
    );
    assert.deepEqual(
      report.map
        .filter((x) => x.kind === "effectiveRoute")
        .map((x) => x.key)
        .sort(),
      ["GET /items", "GET /items", "GET /v2/items"],
    );
  }
});

test("a lookalike symbol or unresolved spread cannot authorize a duplicate", () => {
  for (const expr of [
    "Symbol('VERSION_NEUTRAL')",
    "[...versions,VERSION_NEUTRAL]",
    "[...[],VERSION_NEUTRAL,'2']",
  ]) {
    const app = files["app.ts"].replaceAll(
      "@Version(VERSION_NEUTRAL)",
      "@Version(" + expr + ")",
    );
    const report = analyze({ ...files, "app.ts": app }, [nest]);
    assert.deepEqual(report.findings, []);
    assert.ok(
      report.evaluations.some(
        (e) => e.rule === "NEST-ROUTE-001" && e.outcome === "unknown",
      ),
      expr,
    );
  }
});

test("a different locked core or companion only advises and preserves pending through prompts", () => {
  const { reconcile } = require("../.build/engine");
  const clean = analyze({ ...files, "app.ts": "" }, [nest]);
  const bad = analyze(files, [nest]);
  const due = reconcile(clean, bad).pending;
  assert.equal(due.length, 1);
  for (const name of Object.keys(dependencies)) {
    const deps = { ...dependencies, [name]: "12.6.3" };
    const lock = JSON.parse(files["package-lock.json"]);
    lock.packages["node_modules/" + name].version = deps[name];
    const view = {
      ...files,
      "package.json": JSON.stringify({ dependencies: deps }),
      "package-lock.json": JSON.stringify(lock),
    };
    assert.throws(
      () => analyze(view, [nest], { required: ["nestjs"] }),
      /No verified binding/,
    );
    const advice = analyze(view, [nest]);
    const f = advice.findings[0];
    assert.equal(f.advisory, true);
    assert.deepEqual(f.unverified, { target: deps, evidence: dependencies });
    assert.equal(advice.bindings[0].unverifiedRules.length, 53);
    const result = reconcile(clean, advice);
    assert.deepEqual(result.diff.advisory, [f]);
    assert.deepEqual(result.pending, []);
    assert.equal(reconcile(advice, bad).diff.uncertain.length, 1);
    const retry = reconcile(bad, advice, due, true);
    assert.deepEqual(retry.pending, due);
    assert.deepEqual(reconcile(advice, bad, retry.pending).diff.added, due);
    assert.deepEqual(reconcile(advice, clean, retry.pending).pending, []);
    delete lock.packages["node_modules/" + name];
    assert.deepEqual(
      analyze({ ...view, "package-lock.json": JSON.stringify(lock) }, [nest])
        .bindings,
      [],
    );
  }
});

test("individual evidence pins restrict one rule without disabling verified neighbors", () => {
  const copy = structuredClone(nest);
  const { rules } = require("../.build/pack");
  rules(copy).find((r) => r.id === "NEST-ROUTE-001").evidenceVersion = "12.6.3";
  const view = analyze(files, [copy], { required: ["nestjs"] });
  assert.deepEqual(view.bindings[0].unverifiedRules, ["NEST-ROUTE-001"]);
  assert.equal(view.findings[0].advisory, true);
});

test("rules of another major release say nothing", () => {
  const next = loadPacks("packs").find((pack) => pack.name === "nextjs");
  const at = (version) =>
    analyze(
      {
        "package.json": JSON.stringify({
          dependencies: { next: version },
          scripts: { build: "next build" },
        }),
        "package-lock.json": JSON.stringify({
          packages: { "node_modules/next": { version } },
        }),
        "next.config.mjs": "export default {webpack(c){return c}}",
        "app/x/page.js": "export default function Page(){return null}",
        "app/x/route.js": "export function GET(){return new Response('')}",
      },
      [next],
    );
  const result = (version) => {
    const report = at(version);
    return [
      report.findings.map((f) => f.rule + (f.advisory ? " advice" : "")).sort(),
      report.bindings.map((b) => !!b.otherMajor),
    ];
  };
  const both = ["NEXT-APP-001", "NEXT-BUILD-001"];
  assert.deepEqual(result("16.5.2"), [both, [false]]);
  // Unreviewed releases of a reviewed major give advice. The release file of
  // 15.5.26 says that its major has no NEXT-BUILD-001.
  assert.deepEqual(result("16.5.1"), [both.map((x) => x + " advice"), [false]]);
  assert.deepEqual(result("15.5.29"), [["NEXT-APP-001 advice"], [false]]);
  for (const version of ["14.2.0", "17.0.0"]) {
    assert.deepEqual(result(version), [[], [true]]);
    assert.ok(
      at(version).evaluations.every((e) => e.outcome === "inapplicable"),
    );
  }
});
