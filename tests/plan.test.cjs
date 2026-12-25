const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");
const evaluation = require("../.build/coverage");
const scope = require("../.build/scope");
const fieldChecks = require("../.build/fields");
const packs = loadPacks("packs");
const nest = packs.find((x) => x.name === "nestjs");
const fixture = (pack, files) => {
  const deps = { [pack.dependency]: pack.version, ...pack.requires };
  return analyze(
    {
      "package.json": JSON.stringify({ dependencies: deps }),
      "package-lock.json": JSON.stringify({
        packages: Object.fromEntries(
          Object.entries(deps).map(([name, version]) => [
            "node_modules/" + name,
            { version },
          ]),
        ),
      }),
      ...files,
    },
    [pack],
  );
};
const source = `import { Module,Inject } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
class Reader{constructor(@Inject('ok') a:any, @Inject(runtime()) b:any, @Inject('missing') c:any){}}
@Module({providers:[Reader,{provide:'ok',useValue:0}]})class Root{}
NestFactory.createApplicationContext(Root)`;
const inspect = (src = source) =>
  fixture(nest, { "root.ts": src, "empty.ts": "" });

test("coverage records each DI request on the same line, including an opaque key and a missing match", () => {
  const report = inspect();
  const results = report.evaluations.filter((x) => x.rule === "NEST-DI-006");
  assert.deepEqual(results.map((x) => x.outcome).sort(), [
    "pass",
    "unknown",
    "violation",
  ]);
  assert.equal(new Set(results.map((x) => x.candidate)).size, 3);
  const unresolved = results.find((x) => x.outcome === "unknown");
  assert.ok(
    report.unknown.some(
      (g) =>
        g.candidate === unresolved.candidate &&
        g.rules.includes(unresolved.rule),
    ),
  );
  assert.ok(
    report.coverage.some(
      (x) => x.rule === "NEST-DI-006" && x.planned === 3 && x.count === 3,
    ),
  );
  const none = inspect("export const unused=0");
  assert.ok(
    none.coverage.some(
      (x) => x.rule === "NEST-DI-006" && x.planned === 0 && x.count === 0,
    ),
  );
  assert.deepEqual(
    none.scans.find((x) => x.domain === "scope sources").inputs.sort(),
    ["empty.ts", "root.ts"],
  );
  assert.deepEqual(
    none.scans.find((x) => x.domain === "applications").inputs,
    [],
  );
});
test("analyze fails when the DI evaluator drops or substitutes a candidate", (t) => {
  const execute = evaluation.evaluateCandidates;
  const mock = t.mock.method(
    evaluation,
    "evaluateCandidates",
    (candidates, domain) =>
      execute(domain === "dependencies" ? candidates.slice(0, -1) : candidates),
  );
  assert.throws(() => inspect(), /Missing check result.*NEST-DI-009/);
  mock.mock.mockImplementation((candidates, domain) =>
    execute(
      domain === "dependencies"
        ? [...candidates.slice(0, -1), candidates.at(-2)]
        : candidates,
    ),
  );
  assert.throws(() => inspect(), /duplicate check result.*NEST-DI-009/);
});
test("a known DI candidate still requires the missing-provider result if its self check completes", (t) => {
  const original = scope.scopes;
  function dropMissingCheck(context) {
    return {
      ...context,
      partition: (...args) => dropMissingCheck(context.partition(...args)),
      candidate: (key) => dropMissingCheck(context.candidate(key)),
      check: (rule, subject, ...args) => {
        if (rule.id === "NEST-DI-006" && subject.includes("string:missing"))
          return;
        context.check(rule, subject, ...args);
      },
    };
  }
  t.mock.method(scope, "scopes", (context, lang, spec) =>
    original(dropMissingCheck(context), lang, spec),
  );
  assert.throws(() => inspect(), /Missing check result.*NEST-DI-006/);
});
test("analyze detects a skipped source scan even with zero DI candidates", (t) => {
  t.mock.method(scope, "scopes", () => {});
  assert.throws(() => inspect(""), /Missing check result/);
});
test("analyze detects omission of a selector predicate for a passing JSX candidate", (t) => {
  const pack = packs.find((x) => x.name === "nextjs");
  const src = {
    "link.tsx":
      "import Link from 'next/link';export const example=<Link href='/ok'/>",
  };
  const report = fixture(pack, src);
  const rule = pack.selectors.find((x) => x.from === "next/link" && x.checks)
    .checks[0].rule.id;
  assert.ok(
    report.evaluations.some((x) => x.rule === rule && x.outcome === "pass"),
  );
  t.mock.method(fieldChecks, "checkFields", () => {});
  assert.throws(() => fixture(pack, src), /Missing check result/);
});
test("a null factory token is rejected once and its lookup is inapplicable", () => {
  const report = inspect(
    source.replace(
      "Reader,{provide:'ok',useValue:0}",
      "{provide:'factory',useFactory:()=>0,inject:[null]}",
    ),
  );
  assert.deepEqual(
    report.evaluations
      .filter((x) => x.rule === "NEST-DI-001")
      .map((x) => x.outcome),
    ["violation"],
  );
  assert.deepEqual(
    report.evaluations
      .filter((x) => x.rule === "NEST-DI-006")
      .map((x) => x.outcome),
    ["inapplicable"],
  );
});

test("an imported module in an unbound consumer leaves a partial graph and cannot seed a second application", () => {
  const report = fixture(nest, {
    "root.ts": `import {Module, Inject} from '@nestjs/common';import {NestFactory} from '@nestjs/core';import {Feature} from './feature/feature';
    class Reader{constructor(@Inject('token') token:any){}} @Module({imports:[Feature],providers:[Reader]})class Root{}
    NestFactory.createApplicationContext(Root)`,
    "feature/package.json": '{"name":"feature"}',
    "feature/feature.ts": `import {Module} from '@nestjs/common';import {NestFactory} from '@nestjs/core';
      @Module({providers:[{provide:'token',useValue:1}],exports:['token']})export class Feature{}
      @Module({providers:[undefined]})class Independent{} NestFactory.createApplicationContext(Independent)`,
  });
  assert.deepEqual(report.findings, []);
  assert.ok(
    report.unknown.some(
      (g) =>
        g.file === "feature/feature.ts" &&
        g.reason === "Module metadata belongs to another consumer",
    ),
  );
  assert.deepEqual(
    report.scans.find((x) => x.domain === "scope sources").inputs,
    ["root.ts"],
  );
  assert.equal(
    report.scans.find((x) => x.domain === "applications").inputs.length,
    1,
  );
  assert.ok(
    report.scans.some((x) => x.domain.startsWith("modules ") && !x.complete),
  );
  assert.deepEqual(
    report.evaluations
      .filter((x) => x.rule === "NEST-DI-006")
      .map((x) => x.outcome),
    ["unknown"],
  );
});
test("unresolved import slots remain candidates for marker and collection rules", () => {
  const report = inspect(
    source.replace(
      "providers:[Reader,",
      "imports:[runtime()],providers:[Reader,",
    ),
  );
  for (const rule of ["NEST-MOD-001", "NEST-MOD-004"])
    assert.deepEqual(
      report.evaluations.filter((x) => x.rule === rule).map((x) => x.outcome),
      ["unknown"],
    );
});

test("class dependency vectors set slot count, type overrides and explicit parameter precedence", () => {
  const run = (vector, ctor, extra = "") =>
    inspect(`import {Module,Dependencies as Keys,Inject} from '@nestjs/common'
 import {NestFactory} from '@nestjs/core'
 @Keys(${vector}) class Reader{${ctor}}
 @Module({providers:[Reader,{provide:'ok',useValue:1}${extra}]})class Root{}
 NestFactory.createApplicationContext(Root)`);
  const outcomes = (r) =>
    r.evaluations
      .filter((e) => e.rule === "NEST-DI-006")
      .map((e) => e.outcome)
      .sort();
  assert.deepEqual(outcomes(run("['ok',['missing']]", "")), [
    "pass",
    "violation",
  ]);
  assert.deepEqual(run("'ok'", "constructor(x:Reader){}").findings, []);
  assert.deepEqual(
    outcomes(run("'missing'", "constructor(@Inject('ok') x:any){}")),
    ["pass"],
  );
  assert.deepEqual(
    outcomes(run("'ok'", "constructor(@Inject('other') x:any){}")),
    ["violation"],
  );
  const opaque = run("...entries(),'other'", "");
  assert.equal(opaque.findings.length, 0);
  assert.ok(
    opaque.unknown.some((x) => x.reason.includes("class dependency list")),
  );
});

test("enhancer aliases and literal tokens do not register ordinary injectable keys", () => {
  for (const token of [
    "APP_GUARD",
    "APP_PIPE",
    "APP_INTERCEPTOR",
    "APP_FILTER",
  ]) {
    const run = (binding, provider, request) =>
      inspect(`import {Module,Inject,Injectable,Optional} from '@nestjs/common'
 import {NestFactory} from '@nestjs/core'
 ${binding}
 @Injectable()class Impl{}
 class Reader{constructor(${request} value:any){}}
 @Module({providers:[Impl,Reader,{provide:${provider},useExisting:Impl}]})class Root{}
 NestFactory.createApplicationContext(Root)`).findings.map((x) => x.rule);
    const imported = "import {" + token + " as Hook} from '@nestjs/core'";
    assert.deepEqual(
      run(imported, "Hook", "@Inject('" + token + "')"),
      ["NEST-DI-006"],
      token,
    );
    assert.deepEqual(
      run(imported, "'" + token + "'", "@Inject(Hook)"),
      ["NEST-DI-006"],
      token,
    );
    assert.deepEqual(
      run(imported, "Hook", "@Optional() @Inject(Hook)"),
      [],
      token,
    );
    assert.deepEqual(
      run("const Hook='local'", "Hook", "@Inject(Hook)"),
      [],
      token,
    );
  }
});
