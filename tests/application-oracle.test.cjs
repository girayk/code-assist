const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze, compare } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");
const coverage = require("../.build/coverage");
const pack = loadPacks("packs").find((x) => x.name === "nestjs");
const deps = { [pack.dependency]: pack.version, ...pack.requires };
const base = {
  "package.json": JSON.stringify({ dependencies: deps }),
  "package-lock.json": JSON.stringify({
    packages: Object.fromEntries(
      Object.entries(deps).map(([key, version]) => [
        "node_modules/" + key,
        { version },
      ]),
    ),
  }),
};
const run = (steps, members = "", extra = "") =>
  analyze(
    {
      ...base,
      "app.ts": `import {Module,Inject,Global} from '@nestjs/common';
 import {NestFactory,LazyModuleLoader as Loader,DiscoveryService as Lookup,DiscoveryModule as Catalog} from '@nestjs/core';
 @Module({})class Feature{}
 ${extra}
 @Module({${members}})class Root{}
 async function start(){
 const app=await NestFactory.createApplicationContext(Root);
 ${steps}
 }
 start()`,
    },
    [pack],
  );
const ids = (items) => items.map((f) => f.rule).sort();
const outcomes = (r, id) =>
  r.evaluations
    .filter((e) => e.rule === id)
    .map((e) => e.outcome)
    .sort();
const catalog = "imports:[Catalog]";
const lazy = "NEST-LAZY-001",
  discovery = "NEST-DISCOVERY-001",
  life = "NEST-LIFE-001";
for (const [rule, members, call, good, bad] of [
  [life, "", "app.enableShutdownHooks", "['SIGTERM']", "'SIGTERM'"],
  [lazy, "", "await app.get(Loader).load", "()=>Feature", "()=>undefined"],
  [
    discovery,
    catalog,
    "app.get(Lookup).getControllers",
    "{include:[Root]}",
    "{include:42}",
  ],
])
  test(
    rule + " distinguishes changes to a proven call from dynamic arguments",
    () => {
      const check = (arg) => run(call + "(" + arg + ")", members);
      const valid = check(good),
        invalid = check(bad),
        unknown = check("runtime()");
      assert.deepEqual(outcomes(valid, rule), ["pass"]);
      assert.deepEqual(outcomes(invalid, rule), ["violation"]);
      assert.deepEqual(outcomes(unknown, rule), ["unknown"]);
      assert.deepEqual(ids(compare(valid, invalid).added), [rule]);
      assert.deepEqual(ids(compare(unknown, invalid).uncertain), [rule]);
      assert.deepEqual(
        ids(compare(invalid, check("/* unchanged */ " + bad)).added),
        [],
      );
    },
  );
test("service identity is local to a closed graph and an active entry", () => {
  const call = "const loader=app.get(Loader);await loader.load(42)";
  for (const members of [
    "providers:[{provide:Loader,useValue:{load(x){}}}]",
    "imports:[runtime()]",
  ]) {
    const r = run(call, members);
    assert.deepEqual(r.findings, []);
    assert.deepEqual(outcomes(r, lazy), ["unknown"]);
  }
  const other = run(
    "function dormant(){app.enableShutdownHooks('bad')}",
    "",
    "function typed(loader:Loader){loader.load(42)}",
  );
  assert.deepEqual(other.findings, []);
  assert.deepEqual(outcomes(other, lazy), []);
  assert.deepEqual(outcomes(other, life), []);
  assert.deepEqual(
    outcomes(run("app.get(Lookup).getProviders(null)"), discovery),
    ["unknown"],
  );
});
test("filter precedence, explicit module lists and lazy callbacks remain separate", () => {
  const r = run(
    `const d=app.get(Lookup);
 d.getProviders({include:null,metadataKey:'key'});
 d.getControllers({include:42},[]);
 d.getControllers({include:'bad'});
 const l=app.get(Loader);
 await l.load(async()=>Feature);
 await l.load(()=>select());
 await l.load(null)`,
    catalog,
  );
  assert.deepEqual(outcomes(r, discovery), ["pass", "unknown", "violation"]);
  assert.deepEqual(outcomes(r, lazy), ["pass", "unknown", "violation"]);
});
test("a possible imperative global registration affects only exported tokens", () => {
  const r = run(
    "",
    "imports:[Shared,Consumer]",
    `
 @Module({providers:[{provide:'port',useValue:1}],exports:['port']})class Shared{}
 if(flag)Global()(Shared)
 class Reader{constructor(@Inject('port') p:any,@Inject('absent') a:any){}}
 @Module({providers:[Reader]})class Consumer{}`,
  );
  assert.deepEqual(outcomes(r, "NEST-DI-006"), ["unknown", "violation"]);
  assert.deepEqual(ids(r.findings), ["NEST-DI-006"]);
});
test("the application call plan detects a dropped service evaluation", (t) => {
  const execute = coverage.evaluateCandidates;
  t.mock.method(coverage, "evaluateCandidates", (tasks, domain) =>
    execute(domain === "application calls" ? tasks.slice(1) : tasks),
  );
  assert.throws(
    () => run("const service=app.get(Loader);await service.load(()=>Feature)"),
    /Missing check result.*NEST-LAZY-001/,
  );
});

test("skipping the complete application call scan is detected", (t) => {
  t.mock.method(
    require("../.build/application-calls"),
    "checkApplicationCalls",
    () => {},
  );
  assert.throws(
    () => run("app.enableShutdownHooks('bad')"),
    /Missing check result/,
  );
});

test("runtime service results do not leak across two application contexts", () => {
  const r = run(
    "app.get(Lookup).getProviders(null); const second=await NestFactory.createApplicationContext(Feature); second.get(Lookup).getProviders(null)",
    catalog,
  );
  assert.deepEqual(outcomes(r, discovery), ["unknown", "violation"]);
  assert.deepEqual(ids(r.findings), [discovery]);
});
test("imperative global metadata cannot hide an unrelated missing dependency", () => {
  const r = run(
    "",
    "imports:[Shared,Consumer]",
    `
 @Module({providers:[{provide:'port',useValue:1}],exports:['port']})class Shared{}
 Global()(Shared)
 class Reader{constructor(@Inject('port') p:any,@Inject('absent') a:any){}}
 @Module({providers:[Reader]})class Consumer{}`,
  );
  assert.deepEqual(outcomes(r, "NEST-DI-006"), ["unknown", "violation"]);
  assert.deepEqual(ids(r.findings), ["NEST-DI-006"]);
});
