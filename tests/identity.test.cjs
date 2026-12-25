const { test } = require("node:test");
const assert = require("node:assert/strict");
const engine = require("../.build/engine");
const { analyze } = engine;
// Only the same code. similar-methods.test.cjs covers close code.
const compare = (a, b) => {
  const diff = engine.compare(a, b);
  return { ...diff, reuse: diff.reuse.filter((x) => x.similarity === 1) };
};
const { loadPacks } = require("../.build/pack");
const packs = loadPacks("packs");
const run = (files) =>
  analyze(
    {
      "package.json":
        '{"dependencies":{"@nestjs/core":"12.7.2","next":"16.5.2"},"scripts":{"build":"next build"}}',
      "package-lock.json":
        '{"packages":{"node_modules/@nestjs/core":{"version":"12.7.2"},"node_modules/@nestjs/common":{"version":"12.7.2"},"node_modules/next":{"version":"16.5.2"}}}',
      ...files,
    },
    packs,
  );

test("fresh token bindings survive edits and aliases but never share a description as identity", () => {
  const fixture = (request, prefix = "") =>
    run({
      "keys.ts":
        prefix +
        "export const A=Symbol('same'),B=Symbol('same'),C=Symbol('same')",
      "bridge.ts": "export { A as shared, B, C } from './keys'",
      "main.ts": `import {Inject,Module} from '@nestjs/common'
      import {NestFactory} from '@nestjs/core'
      import {shared,B,C} from './bridge'
      class Reader {constructor(@Inject(${request}) key){}}
      @Module({providers:[Reader,{provide:shared,useValue:1}]}) class App{}
      NestFactory.create(App)`,
    });
  assert.deepEqual(fixture("shared").findings, []);
  const before = fixture("B");
  assert.deepEqual(
    before.findings.map((x) => x.rule),
    ["NEST-DI-006"],
  );
  assert.deepEqual(
    compare(before, fixture("B", "// moved\nconst extra=Symbol();")).added,
    [],
  );
  assert.equal(compare(before, fixture("C")).added.length, 1);
});

test("inline symbol requests keep their owners through unrelated declarations", () => {
  const fixture = (prefix) =>
    run({
      "app.ts": `import {Inject,Module} from '@nestjs/common'
  import {NestFactory} from '@nestjs/core'
  ${prefix}
  class Reader {constructor(@Inject(Symbol('x')) a, @Inject(Symbol('x')) b){}}
  @Module({providers:[Reader]}) class App{}
  NestFactory.create(App)`,
    });
  const before = fixture("");
  assert.equal(new Set(before.findings.map((x) => x.subject)).size, 2);
  assert.deepEqual(compare(before, fixture("class Other{}")).added, []);
});

test("reuse retains shorthand keys and their parameter or external binding", () => {
  const file = (name, params = "tenant,tx", key = "tenant") =>
    `export function ${name}(${params}){return db.read({where:{${key}},transaction:tx,take:1})}`;
  const before = run({ "one.ts": file("first") });
  const diff = (src) =>
    compare(
      before,
      run({ "one.ts": "// shift\n" + file("first"), "two.ts": src }),
    ).reuse;
  assert.equal(diff(file("second")).length, 1);
  assert.deepEqual(diff(file("second", "tx,tenant")), []);
  assert.deepEqual(diff(file("second", "org,tx", "org")), []);
  const imported = (source) =>
    `import {tenant} from '${source}';` + file("first", "tx");
  const a = { "a.ts": imported("one") };
  assert.deepEqual(
    compare(run(a), run({ ...a, "b.ts": imported("two") })).reuse,
    [],
  );
  assert.equal(
    compare(run(a), run({ ...a, "b.ts": imported("one") })).reuse.length,
    1,
  );
});

test("reuse keeps unary operations and namespace receivers distinct", () => {
  const src = (operator, source = "one") =>
    `import * as db from '${source}'; export function load(amount){return db.update({amount:${operator}amount, version:1})}`;
  const a = { "a.ts": src("+") };
  const diff = (b) => compare(run(a), run({ ...a, "b.ts": b })).reuse;
  assert.equal(diff(src("+")).length, 1);
  assert.deepEqual(diff(src("-")), []);
  assert.deepEqual(diff(src("+", "two")), []);
});

const config = (src, file = "next.config.js") =>
  run({
    [file]: src,
    "app/home/page.js": "",
    "app/home/route.js": "",
  });
test("route ownership follows the final straight-line CommonJS configuration", () => {
  const fixture = (source) =>
    run({
      "app/home/page.jsx": "",
      "app/home/route.jsx": "",
      "next.config.js": source,
    });
  const base = "module.exports={};module.exports.pageExtensions=['js']";
  for (const [source, expected] of [
    [base, []],
    [base + ";module.exports['pageExtensions']=['jsx']", ["NEXT-APP-001"]],
    [
      "const key='page'+'Extensions';module['exports'][key]=['jsx']",
      ["NEXT-APP-001"],
    ],
    [base + ";module.exports={pageExtensions:['jsx']}", ["NEXT-APP-001"]],
    [
      "module.exports={pageExtensions:['jsx']};module.exports={pageExtensions:['js']}",
      [],
    ],
  ]) {
    const result = fixture(source);
    assert.deepEqual(result.unknown, [], source);
    const receipt = result.coverage.find((row) => row.rule === "NEXT-APP-001");
    assert.equal(receipt.planned, expected.length, source);
    assert.deepEqual(
      result.findings.map((f) => f.rule),
      expected,
      source,
    );
  }
});

test("syntax recovery cannot certify a complete source scan", () => {
  const r = run({
    "root.ts": "import { NestFactory } from '@nestjs/core'; const boot = ;",
  });
  for (const domain of ["scope sources", "applications", "selector sources"])
    assert.equal(r.scans.find((s) => s.domain === domain).complete, false);
  assert.equal(
    r.scans.find((s) => s.domain === "ownership discovery").complete,
    true,
  );
});

test("an incomplete layout and a skipped owner scan cannot certify an empty domain", (t) => {
  const report = config("module.exports={pageExtensions: runtime()}");
  const domain = report.scans.find((s) => s.domain === "ownership discovery");
  assert.equal(domain.complete, false);
  assert.equal(
    report.coverage.find((row) => row.rule === "NEXT-APP-001").planned,
    0,
  );
  t.mock.method(require("../.build/owners"), "owners", () => {});
  assert.throws(() => run({}), /Missing check result.*layout/);
});

test("each possible owner directory must receive a terminal check", (t) => {
  const files = {
    "app/ambiguous/page.js": "",
    "app/ambiguous/page.tsx": "",
    "app/conflict/page.tsx": "",
    "app/conflict/route.ts": "",
    "app/ordinary/page.js": "",
  };
  const result = run(files);
  const receipt = result.coverage.find((row) => row.rule === "NEXT-APP-001");
  assert.equal(receipt.planned, 3);
  assert.equal(receipt.count, 3);
  assert.deepEqual(
    Object.fromEntries(
      result.evaluations
        .filter((row) => row.rule === receipt.rule)
        .map((row) => [row.candidate, row.outcome]),
    ),
    {
      "app/ambiguous": "unknown",
      "app/conflict": "violation",
      "app/ordinary": "pass",
    },
  );
  assert.deepEqual(
    result.findings.map((f) => f.subject),
    ["app/conflict"],
  );
  assert.deepEqual(
    result.unknown.map((g) => g.partition),
    ["app/ambiguous"],
  );
  const coverage = require("../.build/coverage");
  t.mock.method(coverage, "evaluateCandidates", (evaluators, domain) => {
    for (const evaluate of domain === "ownership"
      ? evaluators.slice(1)
      : evaluators)
      evaluate();
  });
  assert.throws(() => run(files), /Missing check result.*NEXT-APP-001/);
});

test("opaque CommonJS mutations and aliases defer config findings", () => {
  const valid = "module.exports={pageExtensions:['js']}";
  const baseline = config(valid);
  assert.deepEqual(
    baseline.findings.map((x) => x.rule),
    ["NEXT-APP-001"],
  );
  for (const statement of [
    "const alias=module.exports;alias['pageExtensions']=['jsx']",
    "module['exports'][external()]=['jsx']",
    "Object.assign(module.exports,{pageExtensions:['jsx']})",
    "if(flag) module.exports={pageExtensions:['jsx']}",
    "configure(module.exports)",
    "module.exports={set pageExtensions(list){configure(list)}};module.exports.pageExtensions=['jsx']",
    "module.exports.pageExtensions.push('jsx')",
  ]) {
    const changed = config(valid + ";" + statement);
    assert.deepEqual(changed.findings, [], statement);
    assert.ok(changed.unknown.length);
    assert.equal(compare(changed, baseline).uncertain.length, 1);
  }
});

test("opaque and computed writes through aliases defer layout while a fresh copy preserves it", () => {
  const fixture = (effect) =>
    config(
      `import * as plugin from 'external'
  const opts={pageExtensions:['js']};const list=opts.pageExtensions;
  ${effect};export default opts`,
      "next.config.mjs",
    );
  assert.deepEqual(
    fixture("const copy=[...list];copy.pop()").findings.map((x) => x.rule),
    ["NEXT-APP-001"],
  );
  for (const effect of [
    "const key='pageExtensions';opts[key]=['jsx']",
    "list.splice(0,1,'jsx')",
    "const result=plugin.configure(list)",
    "plugin.configure(opts.pageExtensions)",
    "const key='splice';list[key](0,1,'jsx')",
    "list[operation()](0,1,'jsx')",
  ]) {
    const result = fixture(effect);
    assert.deepEqual(result.findings, [], effect);
    assert.ok(result.unknown.length, effect);
  }
});

test("captures retain the enclosing lexical binding across sibling edits", () => {
  const block = (owner) => `const ${owner}=(store)=>{
    function first(id){return store.read({where:{tenant:id},limit:10})}
    function second(id){return store.read({where:{tenant:id},limit:10})}
    return [first,second]
  }`;
  const before = run({ "reader.ts": block("query") });
  const after = run({ "reader.ts": "const unrelated=1;" + block("query") });
  assert.deepEqual(compare(before, after).reuse, []);
  const extra = run({
    "reader.ts":
      block("query") +
      block("other")
        .replace(/function second.*\n/, "")
        .replace("first,second", "first"),
  });
  assert.deepEqual(compare(before, extra).reuse, []);
});
