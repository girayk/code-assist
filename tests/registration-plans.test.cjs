const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze } = require("../.build/engine");
const { CheckPlan } = require("../.build/coverage");
const { loadPacks } = require("../.build/pack");
const pack = loadPacks("packs").find((p) => p.name === "nestjs");
const dependencies = { [pack.dependency]: pack.version, ...pack.requires };

const run = (body) =>
  analyze(
    {
      "package.json": JSON.stringify({ dependencies }),
      "package-lock.json": JSON.stringify({
        packages: Object.fromEntries(
          Object.entries(dependencies).map(([name, version]) => [
            "node_modules/" + name,
            { version },
          ]),
        ),
      }),
      "app.ts": `import { Injectable, Module } from '@nestjs/common';
        import { APP_GUARD, NestFactory } from '@nestjs/core';
        ${body}`,
    },
    [pack],
  );
const rules = [
  "NEST-PRV-001",
  "NEST-MOD-009",
  "NEST-CIRC-002",
  "NEST-CIRC-003",
  "NEST-GLOBAL-001",
  "NEST-GLOBAL-002",
  "NEST-GLOBAL-003",
];
const coverage = (report, rule) => report.coverage.find((x) => x.rule === rule);
const outcomes = (report, rule) =>
  report.evaluations
    .filter((x) => x.rule === rule)
    .map((x) => x.outcome)
    .sort();

test("declares registration rules with zero candidates before bootstrap discovery", () => {
  const report = run("@Module({providers:[{provide:'x'}]}) class Inactive {}");
  for (const rule of rules) {
    const { count, planned } = coverage(report, rule);
    assert.equal(count, 0, rule);
    assert.equal(planned, 0, rule);
  }
});

test("cycles, exports, and shared bindings get distinct terminal results", () => {
  const report = run(`
    class Guard { static canActivate() {} }
    @Module({
      providers: [
        {provide:'a', useFactory:()=>1, inject:['b']},
        {provide:'b', useFactory:()=>1, inject:['a']},
        {provide:APP_GUARD, useValue:Guard},
      ],
      exports: ['a', 'missing'],
    }) class App {}
    NestFactory.create(App);
  `);
  for (const [rule, expected] of [
    ["NEST-PRV-001", ["pass", "pass", "pass"]],
    ["NEST-MOD-009", ["pass", "violation"]],
    ["NEST-CIRC-002", ["pass", "violation"]],
    ["NEST-CIRC-003", ["pass", "pass"]],
    ["NEST-GLOBAL-001", ["pass"]],
    ["NEST-GLOBAL-002", ["inapplicable"]],
    ["NEST-GLOBAL-003", ["inapplicable"]],
  ]) {
    assert.deepEqual(outcomes(report, rule), expected, rule);
    assert.equal(coverage(report, rule).planned, expected.length, rule);
  }
});

test("opaque provider slots and open factory graphs record uncertainty", () => {
  const report = run(`
    @Module({
      providers: [
        {provide:'a', useFactory:()=>1, inject:['opaque']},
        external(),
      ],
      exports: ['a', 'opaque'],
    }) class App {}
    NestFactory.create(App);
  `);
  assert.deepEqual(outcomes(report, "NEST-PRV-001"), ["pass", "unknown"]);
  assert.deepEqual(outcomes(report, "NEST-MOD-009"), ["pass", "unknown"]);
  assert.deepEqual(outcomes(report, "NEST-CIRC-002"), ["unknown"]);
  assert.deepEqual(outcomes(report, "NEST-GLOBAL-003"), ["unknown"]);
  assert.ok(
    report.scans.some(
      (scan) =>
        scan.domain.startsWith("registration slots ") &&
        !scan.complete &&
        scan.inputs.includes("member:1"),
    ),
  );
});

test("literal shared aliases get independent results in two active roots", () => {
  const report = run(`
    @Injectable() class Guard { canActivate() { return true; } }
    @Module({ providers: [Guard, {provide:'APP_GUARD', useExisting:Guard}] })
    class Shared {}
    @Module({ imports: [Shared] }) class First {}
    @Module({ imports: [Shared] }) class Second {}
    NestFactory.create(First);
    NestFactory.create(Second);
  `);
  const results = report.evaluations.filter(
    (x) => x.rule === "NEST-GLOBAL-003",
  );
  assert.deepEqual(outcomes(report, "NEST-GLOBAL-003"), ["pass", "pass"]);
  assert.equal(new Set(results.map((x) => x.candidate)).size, 2);
  assert.deepEqual(report.findings, []);
});

test("analyze rejects omission of a planned passing registration result", (t) => {
  const body = `
    @Module({ providers: [{provide:'token', useValue:1}] }) class App {}
    NestFactory.create(App);
  `;
  const rule = "NEST-PRV-001";
  assert.deepEqual(outcomes(run(body), rule), ["pass"]);
  const result = CheckPlan.prototype.result;
  t.mock.method(CheckPlan.prototype, "result", function (key, spec, ...args) {
    if (spec.id !== rule) result.call(this, key, spec, ...args);
  });
  assert.throws(() => run(body), /Missing check result.*NEST-PRV-001/);
});

test("a class registered as a shared value is checked through metadata decorators only", () => {
  const outcome = (cls) =>
    outcomes(
      run(`import { custom } from './custom'; ${cls}
        @Module({ providers: [{ provide: APP_GUARD, useValue: Guard }] }) class App {}
        NestFactory.create(App);`),
      "NEST-GLOBAL-001",
    );
  const body = "class Guard { canActivate() { return true; } }";
  assert.deepEqual(outcome("@Injectable() " + body), ["violation"]);
  assert.deepEqual(
    outcome(
      "@Injectable() class Guard { static canActivate() { return true; } }",
    ),
    ["pass"],
  );
  for (const cls of [
    "@custom() " + body,
    "@Injectable() @custom() " + body,
    "@Injectable() class Guard extends custom {}",
    "@Injectable() " + body + " Guard.canActivate = () => true;",
  ])
    assert.deepEqual(outcome(cls), ["unknown"], cls);
});
