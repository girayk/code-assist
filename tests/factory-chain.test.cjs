const test = require("node:test");
const assert = require("node:assert/strict");
const { parsePack } = require("../.build/pack");
const { analyze, checkRawSql } = require("../.build/engine");

const SRC = "https://example.com/docs/v1#L1";

function runPack(packDef, code, pkgName = "demo-lib") {
  const pack = parsePack({
    format: 1,
    type: "library",
    name: pkgName,
    dependency: pkgName,
    version: "1.0.0",
    requires: {},
    evidence: [SRC],
    ...packDef,
  });
  return analyze(
    {
      "package.json": JSON.stringify({
        name: "app",
        dependencies: { [pkgName]: "1.0.0" },
      }),
      "package-lock.json": JSON.stringify({
        lockfileVersion: 3,
        packages: {
          "": { dependencies: { [pkgName]: "1.0.0" } },
          [`node_modules/${pkgName}`]: { version: "1.0.0" },
        },
      }),
      "index.ts": code,
    },
    [pack],
  );
}

test("factory-return origin supports instance prohibit and argumentContract without trusting annotations", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "removedDel",
          kind: "instance",
          from: "demo-lib",
          names: ["default"],
          members: ["del"],
          prohibit: {
            id: "DEMO-001",
            source: SRC,
            requirement: "del() was removed; use delete().",
            fix: "Use delete() instead.",
          },
        },
        {
          feature: "setupClick",
          kind: "instance",
          from: "demo-lib",
          names: ["default.setup"],
          members: ["click"],
          argumentContract: {
            argument: 0,
            test: { kind: "present" },
            rule: {
              id: "DEMO-002",
              source: SRC,
              requirement: "click() requires a target element.",
              fix: "Pass a target element.",
            },
          },
        },
      ],
    },
    `
import lib, { type App } from 'demo-lib';
declare const el: unknown;
declare function flag(): boolean;
const app = lib();
app.del('/x');
app.delete('/y');
app.del?.('/guarded');
function typed(a: App) { a.del('/z'); }
function inTest() {
  const user = lib.setup();
  const rest = [1, 2];
  user.click();
  user.click(el, ...rest);
  user.click(flag() ? el : undefined);
}
`,
  );
  assert.deepEqual(
    report.findings.map((f) => [f.rule, f.line]).sort((a, b) => a[1] - b[1]),
    [
      ["DEMO-001", 6],
      ["DEMO-002", 13],
    ],
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-002" && e.line === 14 && e.outcome === "pass"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-002" && e.line === 15 && e.outcome === "unknown"),
    true,
  );
});

test("step-chain and fluent-chain origins match accurately without leaking across non-fluent methods", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "updateSet",
          kind: "instance",
          from: "demo-lib",
          names: ["createDb.update"],
          members: ["set"],
          argumentContract: {
            argument: 0,
            test: { kind: "present" },
            rule: {
              id: "DEMO-003",
              source: SRC,
              requirement: "set() requires values.",
              fix: "Pass an object of values.",
            },
          },
        },
        {
          feature: "fluentLegacy",
          kind: "instance",
          from: "demo-lib",
          names: ["Router", "Router.get"],
          fluent: ["get", "post"],
          members: ["legacy"],
          prohibit: {
            id: "DEMO-004",
            source: SRC,
            requirement: "legacy() was removed.",
            fix: "Use the supported API.",
          },
        },
      ],
    },
    `
import { createDb, Router } from 'demo-lib';
const db = createDb();
db.update('users').set();
db.update('users').set({ active: true });
new Router().get('/a').post('/b').legacy();
new Router().other().legacy();
const r = new Router();
const r2 = r.get('/a');
r2.legacy();
`,
  );
  assert.deepEqual(
    report.findings.map((f) => [f.rule, f.line]).sort((a, b) => a[1] - b[1]),
    [
      ["DEMO-003", 4],
      ["DEMO-004", 6],
      ["DEMO-004", 10],
    ],
  );
});

test("rawSql resolves constructor receivers such as new Client()", () => {
  const pack = parsePack({
    format: 1,
    type: "orm",
    name: "demo-orm",
    dependency: "demo-orm",
    version: "1.0.0",
    requires: {},
    evidence: [SRC],
    rawSql: [
      {
        from: "demo-orm",
        receivers: ["Client"],
        methods: ["queryRaw"],
      },
    ],
    selectors: [
      {
        feature: "dummy",
        kind: "call",
        from: "demo-orm",
        names: ["unused"],
        argumentContract: {
          argument: 0,
          test: { kind: "present" },
          rule: { id: "DORM-001", source: SRC, requirement: "req", fix: "fix" },
        },
      },
    ],
  });
  const findings = checkRawSql(
    {
      "package.json": JSON.stringify({ name: "app", dependencies: { "demo-orm": "1.0.0" } }),
      "package-lock.json": JSON.stringify({
        lockfileVersion: 3,
        packages: {
          "": { dependencies: { "demo-orm": "1.0.0" } },
          "node_modules/demo-orm": { version: "1.0.0" },
        },
      }),
      "index.ts": `import { Client } from 'demo-orm';
const c = new Client();
c.queryRaw('SELECT 1');
class Repo {
  private client = new Client();
  run() { return this.client.queryRaw('SELECT 2'); }
}`,
    },
    [pack],
    { standards: { rawSql: "deny" }, rawSql: { allowIn: [] } },
  );
  assert.equal(findings.length, 2);
  assert.equal(findings[0].rule, "POLICY-RAW-SQL-001");
  assert.equal(findings[1].rule, "POLICY-RAW-SQL-001");
});
