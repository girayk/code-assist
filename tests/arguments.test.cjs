const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadPacks } = require("../.build/pack");
const { analyze, compare } = require("../.build/engine");
const packs = loadPacks("packs").filter((p) =>
  ["nest-config", "nest-swagger"].includes(p.name),
);
const run = (src, extra = {}) =>
  analyze(
    {
      "package.json":
        '{"dependencies":{"@nestjs/config":"12.1.1","@nestjs/swagger":"12.1.3"}}',
      "package-lock.json":
        '{"packages":{"node_modules/@nestjs/config":{"version":"12.1.1"},"node_modules/@nestjs/swagger":{"version":"12.1.3"}}}',
      "main.ts": `import {ConfigModule as Config} from '@nestjs/config'
 import {Module as App} from '@nestjs/common'
 import {ApiExtension as Extension} from '@nestjs/swagger'
 ${src}`,
      ...extra,
    },
    packs,
  );
test("exclusive effective options in an aliased module decorator follow object spreads without reading values", () => {
  const check = (opts) =>
    run(`const base={validate:x=>x,validationSchema:{"~standard":{validate:x=>x},hidden:"NOT_FOR_REPORT"}};
 @App({imports:[Config.forRoot({...base,ignoreEnvFile:true,${opts}})]}) class Root{}`);
  const invalid = check("");
  assert.deepEqual(
    invalid.findings.map((x) => x.rule),
    ["NEST-CONFIG-001"],
  );
  assert.doesNotMatch(JSON.stringify(invalid), /NOT_FOR_REPORT/);
  for (const opt of [
    "validate:undefined",
    "validationSchema:null",
    "validate:false",
    "...extra,validate:null",
  ]) {
    const good = check(opt);
    assert.deepEqual(good.findings, []);
    assert.equal(compare(good, invalid).advisory.length, 1);
  }
  const runtime = check("...options");
  assert.ok(runtime.unknown.length);
  assert.deepEqual(compare(runtime, invalid).added, []);
});
test("calls check aliases across top-level, await, export default, and functions while branches stay uncertain", () => {
  const call = "Config.forRoot({validate:x=>x,validationSchema:{}})";
  for (const src of [
    call,
    "await " + call,
    "const c = await " + call,
    "export default " + call,
    "async function f(){ await " + call + " }",
    "const f = () => " + call,
  ]) {
    assert.equal(run(src).findings.length, 1, src);
  }
  for (const src of [
    "if(false)" + call,
    "if(cond)" + call,
    "function f(opts: any){ Config.forRoot(opts) }",
    "@Other({imports:[" + call + "]})class Root{}",
  ]) {
    const r = run(src);
    assert.equal(r.findings.length, 0, src);
    assert.ok(r.unknown.length, src);
  }
  assert.deepEqual(run("Config.forRoot()").findings, []);
});
test("extension key prefixes follow imported helper calls for top-level classes and methods", () => {
  const check = (value) =>
    run(
      `import {key} from './keys';@Extension(key(),{})class C{@Extension(key(),{}) foo(){}}`,
      { "keys.ts": "export function key(){return " + value + "}" },
    );
  for (const v of ["'x-'", "'x-'+'demo'"])
    assert.deepEqual(check(v).findings, []);
  for (const v of ["'X-bad'", "'abc'", "''"])
    assert.deepEqual(
      check(v).findings.map((x) => x.rule),
      ["NEST-OAS-001", "NEST-OAS-001"],
    );
  assert.equal(check("runtime()").unknown.length, 2);
  assert.deepEqual(
    run(
      "import {ApiExtension as Other} from 'other';@Other('invalid',{})class C{}",
    ).findings,
    [],
  );
});
