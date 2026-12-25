const test = require("node:test");
const assert = require("node:assert/strict");
const { parsePack } = require("../.build/pack");
const { analyze } = require("../.build/engine");

const SRC = "https://example.com/docs/v1#L1";

function runPack(
  packDef,
  code,
  pkgName = "demo-lib",
  fileName = "index.ts",
  extra = {},
) {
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
      [fileName]: code,
      ...extra,
    },
    [pack],
  );
}

test("checks expect absent works on call, decorator, and instance without false positives", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "noPortOption",
          kind: "decorator",
          from: "demo-lib",
          names: ["Gateway"],
          checks: [
            {
              argument: 0,
              fields: ["port"],
              expect: "absent",
              rule: {
                id: "DEMO-ABS-001",
                source: SRC,
                requirement: "Gateway options ignore port; pass port positionally.",
                fix: "Pass the port as the first numeric argument.",
              },
            },
          ],
        },
        {
          feature: "removedOptions",
          kind: "call",
          from: "demo-lib",
          names: ["verify"],
          checks: [
            {
              argument: 2,
              fields: ["expiresInMinutes", "headers"],
              expect: "absent",
              rule: {
                id: "DEMO-ABS-002",
                source: SRC,
                requirement: "expiresInMinutes and headers were removed.",
                fix: "Remove legacy option keys.",
              },
            },
          ],
        },
      ],
    },
    `
import { Gateway, verify } from 'demo-lib';
declare const dyn: Record<string, unknown>;
declare function flag(): boolean;

@Gateway({ port: 3000 })
class BadGw {}

@Gateway(3000)
class PositionalGw {}

@Gateway()
class EmptyGw {}

@Gateway
class BareGw {}

@Gateway({ namespace: '/chat' })
class GoodGw {}

verify('t', 's');
verify('t', 's', { expiresInMinutes: 10 });
verify('t', 's', { headers: undefined });
verify('t', 's', { ...dyn });
verify('t', 's', { headers: flag() ? {} : undefined });
`,
  );
  assert.deepEqual(
    report.findings.map((f) => [f.rule, f.line]),
    [
      ["DEMO-ABS-001", 6],
      ["DEMO-ABS-002", 22],
    ],
  );
  // Spread & conditional undefined stay unknown, never false positive
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-ABS-002" && e.line === 24 && e.outcome === "unknown"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-ABS-002" && e.line === 25 && e.outcome === "unknown"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-ABS-002" && e.line === 21 && e.outcome === "pass"),
    true,
  );
});

test("checks expect oneOf + when.present work on call, new, and instance", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "verifyAlgs",
          kind: "call",
          from: "demo-lib",
          names: ["verify"],
          checks: [
            {
              argument: 2,
              fields: ["algorithms"],
              expect: "oneOf",
              values: ["HS256", "RS256"],
              allowArray: true,
              allowMissing: true,
              rule: {
                id: "DEMO-ONE-001",
                source: SRC,
                requirement: "Only strong algorithms are allowed.",
                fix: "Use HS256 or RS256.",
              },
            },
          ],
        },
        {
          feature: "resp3Protocol",
          kind: "new",
          from: "demo-lib",
          names: ["Client"],
          checks: [
            {
              argument: 0,
              fields: ["protocol"],
              expect: "oneOf",
              values: [3],
              when: { field: "replyMapping", present: true },
              rule: {
                id: "DEMO-ONE-002",
                source: SRC,
                requirement: "replyMapping requires protocol: 3.",
                fix: "Set protocol: 3.",
              },
            },
          ],
        },
        {
          feature: "instanceMode",
          kind: "instance",
          from: "demo-lib",
          names: ["createClient"],
          members: ["query", "close"],
          checks: [
            {
              member: "query",
              argument: 0,
              fields: ["mode"],
              expect: "oneOf",
              values: ["read", "write"],
              rule: {
                id: "DEMO-ONE-003",
                source: SRC,
                requirement: "mode must be read or write.",
                fix: "Set mode to read or write.",
              },
            },
          ],
        },
      ],
    },
    `
import { verify, Client, createClient } from 'demo-lib';
declare const algs: string[];

verify('t', 's');
verify('t', 's', { algorithms: ['HS256'] });
verify('t', 's', { algorithms: ['none'] });
verify('t', 's', { algorithms: [] });
verify('t', 's', { algorithms: [...algs, 'none'] });
verify('t', 's', { algorithms: [...algs, 'HS256'] });

new Client();
new Client({ replyMapping: 'resp3' });
new Client({ replyMapping: 'resp3', protocol: 2 });
new Client({ replyMapping: 'resp3', protocol: 3 });

const c = createClient();
c.close();
c.query({ mode: 'read' });
c.query({ mode: 'admin' });
`,
  );
  assert.deepEqual(
    report.findings.map((f) => [f.rule, f.line]).sort((a, b) => a[1] - b[1]),
    [
      ["DEMO-ONE-001", 7],
      ["DEMO-ONE-001", 8],
      ["DEMO-ONE-001", 9],
      ["DEMO-ONE-002", 13],
      ["DEMO-ONE-002", 14],
      ["DEMO-ONE-003", 20],
    ],
  );
  // Spread with only valid literal stays unknown
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-ONE-001" && e.line === 10 && e.outcome === "unknown"),
    true,
  );
});

test("argumentContract supports oneOf, allowNull, nonEmpty array/object, and allowMissing function", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "effectDeps",
          kind: "call",
          from: "demo-lib",
          names: ["useEffect"],
          argumentContract: {
            argument: 1,
            test: { kind: "array", allowMissing: true, allowNull: true },
            rule: { id: "DEMO-NULL-001", source: SRC, requirement: "deps must be an array", fix: "Pass an array." },
          },
        },
        {
          feature: "clusterNodes",
          kind: "new",
          from: "demo-lib",
          names: ["Cluster"],
          argumentContract: {
            argument: 0,
            test: { kind: "array", nonEmpty: true },
            rule: { id: "DEMO-NE-001", source: SRC, requirement: "Cluster requires at least one node", fix: "Pass startup nodes." },
          },
        },
        {
          feature: "updateSet",
          kind: "call",
          from: "demo-lib",
          names: ["setValues"],
          argumentContract: {
            argument: 0,
            test: { kind: "plainObject", nonEmpty: true },
            rule: { id: "DEMO-NE-002", source: SRC, requirement: "setValues cannot be empty", fix: "Provide at least one field." },
          },
        },
        {
          feature: "optionalCb",
          kind: "call",
          from: "demo-lib",
          names: ["query"],
          argumentContract: {
            argument: 1,
            test: { kind: "function", allowMissing: true },
            rule: { id: "DEMO-FN-001", source: SRC, requirement: "callback must be a function", fix: "Pass a callback function." },
          },
        },
        {
          feature: "levelEnum",
          kind: "call",
          from: "demo-lib",
          names: ["setLevel"],
          argumentContract: {
            argument: 0,
            test: { kind: "oneOf", values: ["info", "warn", "error"], allowNull: true },
            rule: { id: "DEMO-ENUM-001", source: SRC, requirement: "Unsupported level", fix: "Use info, warn, or error." },
          },
        },
      ],
    },
    `
import { useEffect, Cluster, setValues, query, setLevel } from 'demo-lib';
declare const dynArr: unknown[];
declare const dynObj: Record<string, unknown>;
declare const node: unknown;
declare function flag(): boolean;

useEffect(() => {});
useEffect(() => {}, null);
useEffect(() => {}, []);
useEffect(() => {}, 123);

new Cluster([]);
new Cluster([node]);
new Cluster([...dynArr]);

setValues({});
setValues({ a: 1 });
setValues({ ...dynObj });

query('SELECT 1');
query('SELECT 1', () => {});
query('SELECT 1', 'notafn');
query('SELECT 1', flag() ? () => {} : undefined);

setLevel('info');
setLevel(null);
setLevel('debug');
`,
  );
  assert.deepEqual(
    report.findings.map((f) => [f.rule, f.line]).sort((a, b) => a[1] - b[1]),
    [
      ["DEMO-NULL-001", 11],
      ["DEMO-NE-001", 13],
      ["DEMO-NE-002", 17],
      ["DEMO-FN-001", 23],
      ["DEMO-ENUM-001", 28],
    ],
  );
  // Dynamic spreads & conditional fn stay unknown (never false positive or silent pass)
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-NE-001" && e.line === 15 && e.outcome === "unknown"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-NE-002" && e.line === 19 && e.outcome === "unknown"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-FN-001" && e.line === 24 && e.outcome === "unknown"),
    true,
  );
});

test("noInterpolatedString and notString catch dynamic SQL interpolation and plain raw strings cleanly", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "rawUnsafeNoInterp",
          kind: "call",
          from: "demo-lib",
          names: ["queryUnsafe"],
          argumentContract: {
            argument: 0,
            test: { kind: "noInterpolatedString", allowMissing: true },
            rule: {
              id: "DEMO-SQL-001",
              source: SRC,
              requirement: "Do not interpolate dynamic values into raw SQL strings.",
              fix: "Use parameterized placeholders.",
            },
          },
        },
        {
          feature: "rawTaggedNotString",
          kind: "call",
          from: "demo-lib",
          names: ["queryRaw"],
          argumentContract: {
            argument: 0,
            test: { kind: "notString", allowMissing: true },
            rule: {
              id: "DEMO-SQL-002",
              source: SRC,
              requirement: "queryRaw requires a tagged template or Sql object, not a plain string.",
              fix: "Use queryRaw`...` or Sql`...`.",
            },
          },
        },
      ],
    },
    `
import { queryUnsafe, queryRaw, sql } from 'demo-lib';
declare const userId: string;
declare const opaque: string;
const TABLE = 'users';

queryUnsafe('SELECT * FROM users WHERE id = $1', [userId]);
queryUnsafe(\`SELECT * FROM \${TABLE} WHERE id = $1\`, [userId]);
queryUnsafe('SELECT ' + '1');
queryUnsafe(\`SELECT * FROM users WHERE id = \${userId}\`);
queryUnsafe('SELECT * FROM users WHERE id = ' + userId);
const badQ = \`DELETE FROM users WHERE id = \${userId}\`;
queryUnsafe(badQ);
queryUnsafe(opaque);

queryRaw\`SELECT 1\`;
queryRaw(sql\`SELECT 1\`);
const safeSql = sql\`SELECT 2\`;
queryRaw(safeSql);
queryRaw('SELECT 1');
queryRaw(\`SELECT \${userId}\`);
queryRaw(opaque);
`,
  );
  assert.deepEqual(
    report.findings.map((f) => [f.rule, f.line]).sort((a, b) => a[1] - b[1]),
    [
      ["DEMO-SQL-001", 10],
      ["DEMO-SQL-001", 11],
      ["DEMO-SQL-001", 13],
      ["DEMO-SQL-002", 20],
      ["DEMO-SQL-002", 21],
    ],
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-SQL-001" && e.line === 14 && e.outcome === "unknown"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-SQL-002" && e.line === 22 && e.outcome === "unknown"),
    true,
  );
});

test("requireAwait flags unhandled Promise calls while allowing await, void, return, assignment, and chaining", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "waitForAwait",
          kind: "call",
          from: "demo-lib",
          names: ["waitFor"],
          requireAwait: {
            id: "DEMO-AWAIT-001",
            source: SRC,
            requirement: "waitFor() returns a Promise that must be awaited.",
            fix: "Add await before waitFor().",
          },
        },
        {
          feature: "userClickAwait",
          kind: "instance",
          from: "demo-lib",
          names: ["default.setup"],
          members: ["click", "type"],
          requireAwait: {
            id: "DEMO-AWAIT-002",
            source: SRC,
            requirement: "userEvent methods return a Promise that must be awaited.",
            fix: "Add await before the userEvent call.",
          },
        },
      ],
    },
    `
import userEvent, { waitFor } from 'demo-lib';
declare const btn: unknown;
declare function expect(v: unknown): { resolves: unknown };

async function goodAndBad() {
  waitFor(() => true);
  await waitFor(() => true);
  void waitFor(() => true);
  const p = waitFor(() => true);
  waitFor(() => true).catch(() => {});
  expect(waitFor(() => true));

  const user = userEvent.setup();
  user.click(btn);
  (user.type(btn, 'hi') as Promise<void>);
  await user.click(btn);
  void user.click(btn);
  user.click?.(btn);
  const fn = () => user.click(btn);
  return user.click(btn);
}
`,
  );
  assert.deepEqual(
    report.findings.map((f) => [f.rule, f.line]).sort((a, b) => a[1] - b[1]),
    [
      ["DEMO-AWAIT-001", 7],
      ["DEMO-AWAIT-002", 15],
      ["DEMO-AWAIT-002", 16],
    ],
  );
});

test("multi-subpath from, nested default-member origins, and multi-member instance argumentContract work cleanly", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "multiDriverSet",
          kind: "instance",
          from: ["demo-lib/driver-a", "demo-lib/driver-b"],
          names: ["connect"],
          members: ["set"],
          fluent: ["update", "set"],
          argumentContract: {
            argument: 0,
            test: { kind: "plainObject", nonEmpty: true },
            rule: {
              id: "DEMO-MULTI-001",
              source: SRC,
              requirement: "set() requires at least one field.",
              fix: "Pass a non-empty object to set().",
            },
          },
        },
        {
          feature: "nestedDefaultMember",
          kind: "call",
          from: "demo-lib",
          names: ["default.Sub.only", "Sub.only"],
          argumentContract: {
            argument: 0,
            test: { kind: "present" },
            rule: {
              id: "DEMO-NESTED-001",
              source: SRC,
              requirement: "Sub.only() requires an element.",
              fix: "Pass an element to Sub.only().",
            },
          },
        },
        {
          feature: "multiMemberInstance",
          kind: "instance",
          from: "demo-lib",
          names: ["default.setup"],
          members: ["click", "hover", "clear"],
          argumentContract: {
            argument: 0,
            test: { kind: "present" },
            rule: {
              id: "DEMO-MM-001",
              source: SRC,
              requirement: "Target element is required.",
              fix: "Pass a target element.",
            },
          },
        },
      ],
    },
    `
import Pkg, { Sub } from 'demo-lib';
import { connect as connectA } from 'demo-lib/driver-a';
import { connect as connectB } from 'demo-lib/driver-b';
declare const client: unknown;
declare const tbl: unknown;
declare const el: unknown;

const dbA = connectA(client);
const dbB = connectB(client);
dbA.update(tbl).set({});
dbA.update(tbl).set({ a: 1 });
dbB.update(tbl).set({});

Pkg.Sub.only(null);
Pkg.Sub.only(el);
Sub.only();

const u = Pkg.setup();
u.click();
u.hover();
u.clear(el);
`,
  );
  assert.deepEqual(
    report.findings.map((f) => [f.rule, f.line]).sort((a, b) => a[1] - b[1]),
    [
      ["DEMO-MULTI-001", 11],
      ["DEMO-MULTI-001", 13],
      ["DEMO-NESTED-001", 15],
      ["DEMO-NESTED-001", 17],
      ["DEMO-MM-001", 20],
      ["DEMO-MM-001", 21],
    ],
  );
});

test("anyOf union tests and noInterpolatedString allowObject handle overloads without false positives", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "valuesUnion",
          kind: "call",
          from: "demo-lib",
          names: ["insertValues"],
          argumentContract: {
            argument: 0,
            test: {
              kind: "anyOf",
              tests: [
                { kind: "plainObject", nonEmpty: true },
                { kind: "array", nonEmpty: true },
              ],
            },
            rule: {
              id: "DEMO-ANY-001",
              source: SRC,
              requirement: "insertValues requires a non-empty object or non-empty array.",
              fix: "Pass at least one row.",
            },
          },
        },
        {
          feature: "modeUnion",
          kind: "call",
          from: "demo-lib",
          names: ["scaleMode"],
          argumentContract: {
            argument: 0,
            test: {
              kind: "anyOf",
              tests: [
                { kind: "oneOf", values: ["master", "slave", "all"] },
                { kind: "function" },
              ],
            },
            rule: {
              id: "DEMO-ANY-002",
              source: SRC,
              requirement: "scaleMode requires master/slave/all or a selector function.",
              fix: "Use a valid mode or callback.",
            },
          },
        },
        {
          feature: "queryAllowObject",
          kind: "call",
          from: "demo-lib",
          names: ["runQuery"],
          argumentContract: {
            argument: 0,
            test: { kind: "noInterpolatedString", allowObject: true },
            rule: {
              id: "DEMO-OBJSQL-001",
              source: SRC,
              requirement: "Avoid interpolating runtime values into query strings.",
              fix: "Use query parameters.",
            },
          },
        },
      ],
    },
    `
import { insertValues, scaleMode, runQuery } from 'demo-lib';
declare const dynArr: unknown[];
declare const dynMode: unknown;
declare const id: string;
declare const extra: Record<string, unknown>;

insertValues({ name: 'a' });
insertValues([{ name: 'a' }]);
insertValues({});
insertValues([]);
insertValues(42);
insertValues([...dynArr]);

scaleMode('slave');
scaleMode(() => 'slave');
scaleMode('primary');
scaleMode(dynMode);

runQuery({ text: 'SELECT $1', values: [id] });
runQuery({ text: \`SELECT * FROM u WHERE id = \${id}\` });
runQuery({ text: 'SELECT ' + id });
runQuery({ ...extra });
`,
  );
  assert.deepEqual(
    report.findings.map((f) => [f.rule, f.line]).sort((a, b) => a[1] - b[1]),
    [
      ["DEMO-ANY-001", 10],
      ["DEMO-ANY-001", 11],
      ["DEMO-ANY-001", 12],
      ["DEMO-ANY-002", 17],
      ["DEMO-OBJSQL-001", 21],
      ["DEMO-OBJSQL-001", 22],
    ],
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-ANY-001" && e.line === 13 && e.outcome === "unknown"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-ANY-002" && e.line === 18 && e.outcome === "unknown"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-OBJSQL-001" && e.line === 20 && e.outcome === "pass"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-OBJSQL-001" && e.line === 23 && e.outcome === "unknown"),
    true,
  );
});

test("overload-safe checks (objectOnly, nonEmpty, plainObject, allowNull) and guaranteedTruthy NewExpression work cleanly", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "clientOpts",
          kind: "new",
          from: "demo-lib",
          names: ["StoreClient"],
          checks: [
            {
              argument: 0,
              fields: ["protocol"],
              expect: "oneOf",
              values: [3],
              when: { field: "replyMapping", present: true },
              objectOnly: true,
              rule: {
                id: "DEMO-OO-001",
                source: SRC,
                requirement: "replyMapping requires protocol: 3.",
                fix: "Set protocol: 3.",
              },
            },
            {
              argument: 0,
              fields: ["nodes"],
              expect: "array",
              nonEmpty: true,
              allowMissing: true,
              objectOnly: true,
              rule: {
                id: "DEMO-OO-002",
                source: SRC,
                requirement: "nodes cannot be empty when supplied.",
                fix: "Provide at least one node.",
              },
            },
          ],
        },
        {
          feature: "upsertOpts",
          kind: "call",
          from: "demo-lib",
          names: ["upsert"],
          checks: [
            {
              argument: 0,
              fields: ["set"],
              expect: "plainObject",
              nonEmpty: true,
              rule: {
                id: "DEMO-PO-001",
                source: SRC,
                requirement: "set must be a non-empty object.",
                fix: "Provide fields to update.",
              },
            },
            {
              argument: 0,
              fields: ["mode"],
              expect: "oneOf",
              values: ["strict", "loose"],
              allowMissing: true,
              allowNull: true,
              rule: {
                id: "DEMO-AN-001",
                source: SRC,
                requirement: "mode must be strict or loose.",
                fix: "Use strict, loose, or null.",
              },
            },
          ],
        },
        {
          feature: "exclusiveAdapter",
          kind: "new",
          from: "demo-lib",
          names: ["DbClient"],
          argumentContract: {
            argument: 0,
            test: { kind: "exactlyOneTruthy", fields: ["adapter", "url"] },
            rule: {
              id: "DEMO-TRUTH-001",
              source: SRC,
              requirement: "Provide exactly one of adapter or url.",
              fix: "Pass either adapter or url.",
            },
          },
        },
      ],
    },
    `
import { StoreClient, upsert, DbClient } from 'demo-lib';
class Adapter {}
const adapter = new Adapter();
declare const unknownAdapter: unknown;

new StoreClient('redis://localhost:6379');
new StoreClient(6379);
new StoreClient({ replyMapping: 'resp3', protocol: 3 });
new StoreClient({ replyMapping: 'resp3', protocol: 2 });
new StoreClient({ nodes: [] });
new StoreClient({ nodes: ['n1'] });

upsert({ set: { a: 1 }, mode: null });
upsert({ set: {} });
upsert({ set: { a: 1 }, mode: 'invalid' });

new DbClient({ adapter });
new DbClient({ adapter, url: 'https://x' });
new DbClient({});
new DbClient({ adapter: unknownAdapter });
`,
  );
  assert.deepEqual(
    report.findings.map((f) => [f.rule, f.line]).sort((a, b) => a[1] - b[1]),
    [
      ["DEMO-OO-001", 10],
      ["DEMO-OO-002", 11],
      ["DEMO-PO-001", 15],
      ["DEMO-AN-001", 16],
      ["DEMO-TRUTH-001", 19],
      ["DEMO-TRUTH-001", 20],
    ],
  );
  // new Adapter() via const resolves to pass (not unknown!)
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-TRUTH-001" && e.line === 18 && e.outcome === "pass"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-TRUTH-001" && e.line === 21 && e.outcome === "unknown"),
    true,
  );
});

test("requireChain catches incomplete chains and local builders while staying safe on helpers and exports", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "pipelineExec",
          kind: "instance",
          from: "demo-lib",
          names: ["Cache"],
          members: ["multi", "pipeline"],
          requireChain: {
            after: ["multi", "pipeline"],
            mustCall: ["exec"],
            rule: {
              id: "DEMO-CHAIN-001",
              source: SRC,
              requirement: "multi()/pipeline() must end with .exec() to send commands.",
              fix: "Call .exec() on the pipeline.",
            },
          },
        },
        {
          feature: "deleteWhere",
          kind: "instance",
          from: "demo-lib",
          names: ["connect"],
          members: ["delete"],
          requireChain: {
            after: ["delete"],
            mustCall: ["where"],
            rule: {
              id: "DEMO-CHAIN-002",
              source: SRC,
              requirement: "delete() without .where() deletes every row.",
              fix: "Chain .where(...) before executing.",
            },
          },
        },
      ],
    },
    `
import { Cache, connect } from 'demo-lib';
declare const tbl: unknown;
declare const cond: unknown;
declare function addFilters(q: unknown): unknown;

const cache = new Cache();
const db = connect();

async function scenarios(typed: Cache) {
  cache.multi().set('a', '1');
  await cache.multi().set('a', '1').exec();

  const dropped = cache.pipeline();
  dropped.set('a', '1');

  const okPipe = cache.pipeline();
  okPipe.set('a', '1');
  await okPipe.exec();

  await db.delete(tbl);
  await db.delete(tbl).where(cond);

  let q = db.delete(tbl);
  q = q.where(cond);
  await q;

  const forwarded = db.delete(tbl);
  addFilters(forwarded);

  typed.multi().set('a', '1');
}

export function makeBuilder() {
  return db.delete(tbl);
}
`,
  );
  assert.deepEqual(
    report.findings.map((f) => [f.rule, f.line]).sort((a, b) => a[1] - b[1]),
    [
      ["DEMO-CHAIN-001", 11],
      ["DEMO-CHAIN-001", 14],
      ["DEMO-CHAIN-002", 21],
    ],
  );
  // Forwarded / returned builders stay unknown, never false positive
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-CHAIN-002" && e.line === 28 && e.outcome === "unknown"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-CHAIN-002" && e.line === 35 && e.outcome === "unknown"),
    true,
  );
});

test("mutable keeps a step of a stored chain that is used later, and still reports a lost one", () => {
  const source = `
import request from 'demo-lib';
async function loop() {
  const req = request('app').post('/a');
  for (const f of ['x', 'y']) {
    req.attach(f);
  }
  await req;
}
function returned() {
  const req = request('app').post('/a');
  req.attach('x');
  return req.attach('y');
}
async function lost() {
  const req = request('app').post('/a');
  req.attach('x');
}
async function agent() {
  const api = request('app');
  api.post('/lost');
  await api.post('/b');
}
`;
  const lines = (mutable) =>
    runPack(
      {
        selectors: [
          {
            feature: "chain",
            kind: "instance",
            from: "demo-lib",
            names: ["default"],
            members: ["post", "attach"],
            fluent: ["post", "attach"],
            ...(mutable ? { mutable } : {}),
            requireAwait: { id: "DEMO-CHAIN-001", source: SRC, fix: "Await it." },
          },
        ],
      },
      source,
    )
      .findings.map((f) => f.line)
      .sort((a, b) => a - b);
  assert.deepEqual(lines(true), [17, 21]);
  assert.deepEqual(lines(false), [6, 12, 17, 21]);
});

test("requireAwaitUnlessCallback ignores callback calls and stays safe on opaque last arguments", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "queryAwait",
          kind: "instance",
          from: "demo-lib",
          names: ["Pool"],
          members: ["query"],
          requireAwait: {
            id: "DEMO-CB-001",
            source: SRC,
            requirement: "Await pool.query() or pass a completion callback.",
            fix: "Add await before pool.query() or supply a callback.",
          },
          requireAwaitUnlessCallback: true,
        },
      ],
    },
    `
import { Pool } from 'demo-lib';
declare const opaqueCb: unknown;
declare const args: unknown[];
const namedCb = () => {};

const pool = new Pool();
async function run() {
  pool.query('SELECT 1');
  pool.query('SELECT $1', [1]);
  pool.query('SELECT 1', () => {});
  pool.query('SELECT $1', [1], namedCb);
  await pool.query('SELECT 1');
  pool.query('SELECT 1', opaqueCb);
  pool.query('SELECT 1', ...args);
}
`,
  );
  assert.deepEqual(
    report.findings.map((f) => [f.rule, f.line]).sort((a, b) => a[1] - b[1]),
    [
      ["DEMO-CB-001", 9],
      ["DEMO-CB-001", 10],
    ],
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-CB-001" && e.line === 14 && e.outcome === "unknown"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-CB-001" && e.line === 15 && e.outcome === "unknown"),
    true,
  );
});

test("callback parameter receiver origins bind handler params, honor arity bounds, and work with fluent chains", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "resStatusNumber",
          kind: "instance",
          from: "demo-lib",
          names: ["default"],
          callback: {
            methods: ["get", "post", "use"],
            param: 1,
            maxParams: 3,
          },
          members: ["status"],
          argumentContract: {
            argument: 0,
            test: { kind: "number", integer: true, min: 100, max: 999 },
            rule: {
              id: "DEMO-HCB-001",
              source: SRC,
              requirement: "res.status() requires an integer HTTP status code (100-999).",
              fix: "Pass a numeric status code such as 200 or 404.",
            },
          },
        },
        {
          feature: "resChainedLegacy",
          kind: "instance",
          from: "demo-lib",
          names: ["default"],
          callback: {
            methods: ["get", "use"],
            param: 1,
            maxParams: 3,
          },
          fluent: ["status"],
          members: ["legacySend"],
          prohibit: {
            id: "DEMO-HCB-002",
            source: SRC,
            requirement: "res.legacySend() was removed.",
            fix: "Use res.send().",
          },
        },
        {
          feature: "routerCtxLegacy",
          kind: "instance",
          from: "demo-lib",
          names: ["Router"],
          callback: {
            methods: ["get"],
            param: 0,
          },
          fluent: ["use"],
          members: ["oldMethod"],
          prohibit: {
            id: "DEMO-HCB-003",
            source: SRC,
            requirement: "c.oldMethod() was removed.",
            fix: "Use c.text().",
          },
        },
      ],
    },
    `
import createApp, { Router } from 'demo-lib';
type Req = { status(x: string): void };
type Res = { status(n: unknown): Res; legacySend(): void };
declare const auth: unknown;

const app = createApp();
app.get('/ok', (req, res) => {
  res.status(200);
});
app.post('/bad-str', (req: Req, res: Res) => {
  res.status('400');
  res.status(99);
  res.status(200.5);
});
app.use('/mw', auth, (req, res) => {
  res.status(200).legacySend();
});
// 4-param error handler: param 1 is req, NOT res (maxParams: 3 protects it!)
app.use((err: unknown, req: Req, res: Res, next: unknown) => {
  req.status('not-a-response');
});
// Standalone function outside app.get does not match
function standalone(req: unknown, res: Res) {
  res.status('400');
}

const router = new Router();
router.use(auth).get('/v', (c) => {
  c.oldMethod();
});
`,
  );
  assert.deepEqual(
    report.findings.map((f) => [f.rule, f.line]).sort((a, b) => a[1] - b[1]),
    [
      ["DEMO-HCB-001", 12],
      ["DEMO-HCB-001", 13],
      ["DEMO-HCB-001", 14],
      ["DEMO-HCB-002", 17],
      ["DEMO-HCB-003", 30],
    ],
  );
});

test("checks numeric bounds, boolean, field anyOf, cross-arg whenArg, and awaitedResult resource pairing work cleanly", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "clusterScaleAndCookie",
          kind: "call",
          from: "demo-lib",
          names: ["configure"],
          checks: [
            {
              argument: 0,
              fields: ["scaleReads"],
              expect: "anyOf",
              anyOf: ["oneOf", "function"],
              values: ["master", "slave", "all"],
              allowMissing: true,
              objectOnly: true,
              rule: {
                id: "DEMO-FANY-001",
                source: SRC,
                requirement: "scaleReads must be master/slave/all or a selector function.",
                fix: "Pass a valid scaleReads value.",
              },
            },
            {
              argument: 0,
              fields: ["maxAge"],
              expect: "number",
              integer: true,
              min: 0,
              max: 34560000,
              allowMissing: true,
              objectOnly: true,
              rule: {
                id: "DEMO-NUM-001",
                source: SRC,
                requirement: "maxAge must be an integer between 0 and 34560000.",
                fix: "Pass a valid integer maxAge.",
              },
            },
            {
              argument: 0,
              fields: ["secure"],
              expect: "boolean",
              allowMissing: true,
              objectOnly: true,
              rule: {
                id: "DEMO-BOOL-001",
                source: SRC,
                requirement: "secure must be a boolean.",
                fix: "Use true or false.",
              },
            },
          ],
        },
        {
          feature: "signSecretExceptNone",
          kind: "call",
          from: "demo-lib",
          names: ["signToken"],
          argumentContract: {
            argument: 1,
            whenArg: { argument: 2, field: "algorithm", notEquals: "none" },
            test: { kind: "requiredTruthy" },
            rule: {
              id: "DEMO-XARG-001",
              source: SRC,
              requirement: "signToken requires a secret unless algorithm is 'none'.",
              fix: "Provide a signing secret.",
            },
          },
        },
        {
          feature: "verifySecretExceptNoneArr",
          kind: "call",
          from: "demo-lib",
          names: ["verifyToken"],
          argumentContract: {
            argument: 1,
            whenArg: { argument: 2, field: "algorithms", notEquals: "none" },
            test: { kind: "requiredTruthy" },
            rule: {
              id: "DEMO-XARG-002",
              source: SRC,
              requirement: "verifyToken requires a secret unless algorithms includes 'none'.",
              fix: "Provide a verification secret.",
            },
          },
        },
        {
          feature: "settingEqualsGuard",
          kind: "call",
          from: "demo-lib",
          names: ["setOption"],
          argumentContract: {
            argument: 1,
            whenArg: { argument: 0, equals: "etag" },
            test: { kind: "oneOf", values: ["weak", "strong", false, true] },
            rule: {
              id: "DEMO-XARG-003",
              source: SRC,
              requirement: "Invalid etag setting.",
              fix: "Use weak, strong, or boolean.",
            },
          },
        },
        {
          feature: "poolConnectRelease",
          kind: "instance",
          from: "demo-lib",
          names: ["Pool"],
          members: ["connect"],
          requireChain: {
            after: ["connect"],
            mustCall: ["release"],
            awaitedResult: true,
            rule: {
              id: "DEMO-RES-001",
              source: SRC,
              requirement: "A client acquired from pool.connect() must call client.release().",
              fix: "Call client.release() in a finally block.",
            },
          },
        },
      ],
    },
    `
import { configure, signToken, verifyToken, setOption, Pool } from 'demo-lib';
declare const dynOpts: Record<string, unknown>;
declare const dynScale: unknown;

configure('string-overload');
configure({ scaleReads: 'slave', maxAge: 3600, secure: true });
configure({ scaleReads: () => 'slave' });
configure({ scaleReads: 'primary' });
configure({ maxAge: 99999999 });
configure({ secure: 'yes' });
configure({ scaleReads: dynScale });

signToken({}, null);
signToken({}, null, { algorithm: 'HS256' });
signToken({}, null, { algorithm: 'none' });
signToken({}, null, dynOpts);

verifyToken('t', null, { algorithms: ['none'] });
verifyToken('t', null, { algorithms: ['HS256'] });
verifyToken('t', null, () => {});

setOption('etag', 'weak');
setOption('etag', 'bogus');
setOption('views', 'bogus');

const pool = new Pool();
async function okAcquire() {
  const client = await pool.connect();
  try {
    await client.query('SELECT 1');
  } finally {
    client.release();
  }
}
async function leakAcquire() {
  const client = await pool.connect();
  await client.query('SELECT 1');
}
async function bareAcquire() {
  await pool.connect();
}
async function helperAcquire() {
  return await pool.connect();
}
`,
  );
  assert.deepEqual(
    report.findings.map((f) => [f.rule, f.line]).sort((a, b) => a[1] - b[1]),
    [
      ["DEMO-FANY-001", 9],
      ["DEMO-NUM-001", 10],
      ["DEMO-BOOL-001", 11],
      ["DEMO-XARG-001", 14],
      ["DEMO-XARG-001", 15],
      ["DEMO-XARG-002", 20],
      ["DEMO-XARG-002", 21],
      ["DEMO-XARG-003", 24],
      ["DEMO-RES-001", 37],
      ["DEMO-RES-001", 41],
    ],
  );
  // Dynamic options keep cross-arg rule unknown; helperAcquire stays unknown
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-XARG-001" && e.line === 17 && e.outcome === "unknown"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-RES-001" && e.line === 44 && e.outcome === "unknown"),
    true,
  );
});

test("selector when.dependencyRanges activates rules only when installed companion matches semver range", () => {
  const pack = parsePack({
    format: 1,
    type: "library",
    name: "demo-lib",
    dependency: "demo-lib",
    version: "1.0.0",
    requires: {},
    evidence: [SRC],
    selectors: [
      {
        feature: "peerV19Only",
        kind: "call",
        from: "demo-lib",
        names: ["render"],
        when: { dependencyRanges: { "peer-ui": ">=19.0.0" } },
        checks: [
          {
            argument: 1,
            fields: ["legacyRoot"],
            expect: "absent",
            rule: {
              id: "DEMO-PEER-001",
              source: SRC,
              requirement: "legacyRoot is not supported on peer-ui >=19.",
              fix: "Remove legacyRoot.",
            },
          },
        ],
      },
    ],
  });
  const runWithPeer = (peerVersion) =>
    analyze(
      {
        "package.json": JSON.stringify({
          name: "app",
          dependencies: { "demo-lib": "1.0.0", "peer-ui": peerVersion },
        }),
        "package-lock.json": JSON.stringify({
          name: "app",
          lockfileVersion: 3,
          packages: {
            "": { dependencies: { "demo-lib": "1.0.0", "peer-ui": peerVersion } },
            "node_modules/demo-lib": { version: "1.0.0" },
            "node_modules/peer-ui": { version: peerVersion },
          },
        }),
        "index.ts": `import { render } from 'demo-lib'; render(null, { legacyRoot: true });`,
      },
      [pack],
    );
  assert.deepEqual(
    runWithPeer("19.3.1").findings.map((f) => f.rule),
    ["DEMO-PEER-001"],
  );
  assert.deepEqual(runWithPeer("18.3.1").findings, []);
});

test("negative tests (notEquals, notFunction, notPlainObject, falsy, checks notEquals) and atLeastOnePresent work cleanly", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "schemaName",
          kind: "call",
          from: "demo-lib",
          names: ["defineSchema"],
          argumentContract: {
            argument: 0,
            test: { kind: "notEquals", values: ["public"] },
            rule: {
              id: "DEMO-NEQ-001",
              source: SRC,
              requirement: "defineSchema() cannot use the reserved 'public' schema.",
              fix: "Use a custom schema name.",
            },
          },
        },
        {
          feature: "queryTextNotFn",
          kind: "call",
          from: "demo-lib",
          names: ["runSql"],
          argumentContract: {
            argument: 0,
            test: { kind: "notFunction" },
            rule: {
              id: "DEMO-NFN-001",
              source: SRC,
              requirement: "runSql() expects a SQL string or config object, not a function.",
              fix: "Pass SQL text as the first argument.",
            },
          },
        },
        {
          feature: "secretNotObject",
          kind: "call",
          from: "demo-lib",
          names: ["cookieMiddleware"],
          argumentContract: {
            argument: 0,
            test: { kind: "notPlainObject", allowMissing: true },
            rule: {
              id: "DEMO-NPO-001",
              source: SRC,
              requirement: "First argument is the secret, not an options object.",
              fix: "Pass secret first and options second.",
            },
          },
        },
        {
          feature: "renderFalsyAndVary",
          kind: "call",
          from: "demo-lib",
          names: ["mountView"],
          checks: [
            {
              argument: 1,
              fields: ["legacyRoot"],
              expect: "falsy",
              objectOnly: true,
              rule: {
                id: "DEMO-FALSY-001",
                source: SRC,
                requirement: "legacyRoot: true is unsupported.",
                fix: "Remove legacyRoot or set it to false.",
              },
            },
            {
              argument: 1,
              fields: ["vary"],
              expect: "notEquals",
              values: ["*"],
              allowMissing: true,
              objectOnly: true,
              rule: {
                id: "DEMO-CNEQ-001",
                source: SRC,
                requirement: "vary cannot be '*'.",
                fix: "Specify explicit header names.",
              },
            },
          ],
        },
        {
          feature: "authAtLeastOne",
          kind: "call",
          from: "demo-lib",
          names: ["bearerAuth"],
          argumentContract: {
            argument: 0,
            test: { kind: "atLeastOnePresent", fields: ["token", "verifyToken"] },
            rule: {
              id: "DEMO-ANYKEY-001",
              source: SRC,
              requirement: "bearerAuth requires token or verifyToken.",
              fix: "Provide token or verifyToken.",
            },
          },
        },
      ],
    },
    `
import { defineSchema, runSql, cookieMiddleware, mountView, bearerAuth } from 'demo-lib';
declare const dynName: string;
declare const dynSpread: Record<string, unknown>;
declare const dynTok: string | undefined;

defineSchema('app');
defineSchema('public');
defineSchema(dynName);

runSql('SELECT 1');
runSql({ text: 'SELECT 1' });
runSql(() => {});

cookieMiddleware();
cookieMiddleware('secret');
cookieMiddleware(['s1', 's2']);
cookieMiddleware({ decode: () => '' });

mountView(null, { legacyRoot: false, vary: 'Accept' });
mountView(null, { legacyRoot: true });
mountView(null, { vary: '*' });

bearerAuth({ token: 'abc' });
bearerAuth({ verifyToken: () => true });
bearerAuth({});
bearerAuth({ ...dynSpread });
bearerAuth({ token: dynTok });
`,
  );
  assert.deepEqual(
    report.findings.map((f) => [f.rule, f.line]).sort((a, b) => a[1] - b[1]),
    [
      ["DEMO-NEQ-001", 8],
      ["DEMO-NFN-001", 13],
      ["DEMO-NPO-001", 18],
      ["DEMO-FALSY-001", 21],
      ["DEMO-CNEQ-001", 22],
      ["DEMO-ANYKEY-001", 26],
    ],
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-NEQ-001" && e.line === 9 && e.outcome === "unknown"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-ANYKEY-001" && e.line === 27 && e.outcome === "unknown"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-ANYKEY-001" && e.line === 28 && e.outcome === "unknown"),
    true,
  );
});

test("array element checks (notAwaited, plainObject, checks itemExpect) and allowDeferred instance calls work cleanly", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "txNotAwaited",
          kind: "call",
          from: "demo-lib",
          names: ["runTx"],
          argumentContract: {
            argument: 0,
            test: {
              kind: "array",
              element: { kind: "notAwaited" },
            },
            rule: {
              id: "DEMO-NAW-001",
              source: SRC,
              requirement: "Do not await queries inside a batch transaction array.",
              fix: "Pass unawaited query promises.",
            },
          },
        },
        {
          feature: "logItemExpect",
          kind: "new",
          from: "demo-lib",
          names: ["Client"],
          checks: [
            {
              argument: 0,
              fields: ["log"],
              expect: "array",
              itemExpect: ["oneOf", "plainObject"],
              values: ["info", "query", "warn", "error"],
              allowMissing: true,
              objectOnly: true,
              rule: {
                id: "DEMO-ITEM-001",
                source: SRC,
                requirement: "Each log entry must be a valid level or definition object.",
                fix: "Use info/query/warn/error or { emit, level }.",
              },
            },
          ],
        },
        {
          feature: "deferredPoolQuery",
          kind: "instance",
          from: "demo-lib",
          names: ["Client"],
          members: ["query"],
          allowDeferred: true,
          argumentContract: {
            argument: 0,
            test: { kind: "notFunction" },
            rule: {
              id: "DEMO-DEF-001",
              source: SRC,
              requirement: "client.query() cannot take a function as its first argument.",
              fix: "Pass SQL text as the first argument.",
            },
          },
        },
      ],
    },
    `
import { runTx, Client } from 'demo-lib';
declare const q1: Promise<unknown>;
declare const q2: Promise<unknown>;
declare const extra: Promise<unknown>[];

async function batch() {
  await runTx([q1, q2]);
  await runTx([await q1, q2]);
  await runTx([...extra]);
}

const c1 = new Client({ log: ['query', { emit: 'event', level: 'warn' }] });
const c2 = new Client({ log: ['query', 'bogus'] });
const c3 = new Client({ log: ['query', 42] });

async function queryInsideFn() {
  await c1.query('SELECT 1');
  await c1.query(() => {});
}
`,
  );
  assert.deepEqual(
    report.findings.map((f) => [f.rule, f.line]).sort((a, b) => a[1] - b[1]),
    [
      ["DEMO-NAW-001", 9],
      ["DEMO-ITEM-001", 14],
      ["DEMO-ITEM-001", 15],
      ["DEMO-DEF-001", 19],
    ],
  );
  // c1.query('SELECT 1') inside async function resolves cleanly to pass (not unknown!)
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-DEF-001" && e.line === 18 && e.outcome === "pass"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-NAW-001" && e.line === 10 && e.outcome === "unknown"),
    true,
  );
});

test("import prohibit, checks when.truthy, and checks notString work cleanly on imports, options, and JSX", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "removedSubpath",
          kind: "import",
          from: ["demo-lib/removed-a", "demo-lib/removed-b"],
          names: ["*"],
          prohibit: {
            id: "DEMO-IMP-001",
            source: SRC,
            requirement: "Subpath was removed in this release.",
            fix: "Import from the supported entrypoint instead.",
          },
        },
        {
          feature: "partitionedRequiresSecure",
          kind: "call",
          from: "demo-lib",
          names: ["setCookie"],
          checks: [
            {
              argument: 1,
              fields: ["secure"],
              expect: "oneOf",
              values: [true],
              when: { field: "partitioned", truthy: true },
              objectOnly: true,
              rule: {
                id: "DEMO-WTRUTH-001",
                source: SRC,
                requirement: "partitioned: true requires secure: true.",
                fix: "Add secure: true alongside partitioned: true.",
              },
            },
          ],
        },
        {
          feature: "jsxNoStringRef",
          kind: "jsx",
          from: "demo-lib",
          names: ["Panel"],
          checks: [
            {
              fields: ["ref"],
              expect: "notString",
              allowMissing: true,
              rule: {
                id: "DEMO-JNS-001",
                source: SRC,
                requirement: "String refs are removed; pass a ref callback or ref object.",
                fix: "Use useRef() or a callback ref.",
              },
            },
          ],
        },
      ],
    },
    `
import { setCookie, Panel } from 'demo-lib';
import { legacy } from 'demo-lib/removed-a';
export { x } from 'demo-lib/removed-b';
declare const dynBool: boolean;
declare const myRef: unknown;
const load = () => import('demo-lib/removed-a').then(legacy);

setCookie('k', { partitioned: false });
setCookie('k', { partitioned: true, secure: true });
setCookie('k', { partitioned: true });
setCookie('k', { partitioned: dynBool });

const a = <Panel />;
const b = <Panel ref="oldRef" />;
const c = <Panel ref={() => {}} />;
const d = <Panel ref={myRef} />;
`,
    "demo-lib",
    "index.tsx",
  );
  assert.deepEqual(
    report.findings.map((f) => [f.rule, f.line]).sort((a, b) => a[1] - b[1]),
    [
      ["DEMO-IMP-001", 3],
      ["DEMO-IMP-001", 4],
      ["DEMO-IMP-001", 7],
      ["DEMO-WTRUTH-001", 11],
      ["DEMO-JNS-001", 15],
    ],
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-WTRUTH-001" && e.line === 12 && e.outcome === "unknown"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-JNS-001" && e.line === 17 && e.outcome === "unknown"),
    true,
  );
});

test("allowedKeys, exclusiveKeys, and whenArg null/absent/present enforce option & cross-arg contracts", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "clientConfig",
          kind: "new",
          from: "demo-lib",
          names: ["Client"],
          argumentContract: {
            argument: 0,
            whenArg: { argument: 1, field: "authenticator", absent: true },
            test: { kind: "nonEmptyString" },
            rule: {
              id: "DEMO-KEY-001",
              source: SRC,
              requirement: "Client requires an API key unless config.authenticator is provided.",
              fix: "Pass a secret key or config.authenticator.",
            },
          },
        },
        {
          feature: "clientConfigChecks",
          kind: "new",
          from: "demo-lib",
          names: ["Client"],
          checks: [
            {
              argument: 1,
              fields: ["apiVersion", "timeout", "authenticator"],
              expect: "allowedKeys",
              rule: {
                id: "DEMO-AK-001",
                source: SRC,
                requirement: "Unknown client config key is rejected at runtime.",
                fix: "Use only supported config keys.",
              },
            },
            {
              argument: 1,
              fields: ["authenticator"],
              expect: "absent",
              whenArg: { argument: 0, present: true },
              rule: {
                id: "DEMO-WA-001",
                source: SRC,
                requirement: "Cannot specify both apiKey and config.authenticator.",
                fix: "Pass either apiKey or config.authenticator, not both.",
              },
            },
          ],
        },
        {
          feature: "exclusiveRequestOpts",
          kind: "call",
          from: "demo-lib",
          names: ["send"],
          checks: [
            {
              argument: 1,
              fields: ["account", "context", "tenant"],
              expect: "exclusiveKeys",
              rule: {
                id: "DEMO-EX-001",
                source: SRC,
                requirement: "account, context, and tenant are mutually exclusive.",
                fix: "Specify at most one scoping option.",
              },
            },
            {
              argument: 1,
              fields: ["fallback"],
              expect: "present",
              whenArg: { argument: 0, equals: null },
              rule: {
                id: "DEMO-NULL-001",
                source: SRC,
                requirement: "fallback is required when target is null.",
                fix: "Provide fallback when passing null target.",
              },
            },
          ],
        },
      ],
    },
    `
import { Client, send, Auth } from 'demo-lib';
declare const dynOpts: Record<string, unknown>;
declare const dynAuth: unknown;
declare const dynCtx: unknown;

new Client();
new Client(null);
new Client(null, { apiVersion: '2026' });
new Client(null, { authenticator: new Auth() });
new Client(null, { authenticator: dynAuth });
new Client('sk_123', { authenticator: new Auth() });
new Client('sk_123', { apiVersion: '2026', timeout: 5000 });
new Client('sk_123', { foo: 'bar' });
new Client('sk_123', { ...dynOpts, foo: 'bar' });
new Client('sk_123', { ...dynOpts, apiVersion: '2026' });
new Client('sk_123', '2026');

send('t', { account: 'a' });
send('t', { account: 'a', context: 'c' });
send('t', { account: 'a', context: dynCtx });
send('t', { account: 'a', ...dynOpts });
send(null, {});
send(null, { fallback: 'x' });
`,
  );
  assert.deepEqual(
    report.findings.map((f) => [f.rule, f.line]).sort((a, b) => a[1] - b[1]),
    [
      ["DEMO-KEY-001", 7],
      ["DEMO-KEY-001", 8],
      ["DEMO-KEY-001", 9],
      ["DEMO-WA-001", 12],
      ["DEMO-AK-001", 14],
      ["DEMO-AK-001", 15],
      ["DEMO-EX-001", 20],
      ["DEMO-NULL-001", 23],
    ],
  );
  // new Client(null, { authenticator: new Auth() }) -> inapplicable (zero FP)
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-KEY-001" && e.line === 10 && e.outcome === "inapplicable"),
    true,
  );
  // Opaque authenticator / spread opts stay unknown (fail closed)
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-KEY-001" && e.line === 11 && e.outcome === "unknown"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-AK-001" && e.line === 16 && e.outcome === "unknown"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-EX-001" && e.line === 21 && e.outcome === "unknown"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-EX-001" && e.line === 22 && e.outcome === "unknown"),
    true,
  );
});

test("nested instance paths, aliases, destructuring, wildcards, and chained list calls resolve cleanly", () => {
  // Wildcard schema rejects bare '*' or '*.*'
  assert.throws(() =>
    parsePack({
      format: 1,
      type: "library",
      name: "bad-wild",
      dependency: "demo-lib",
      version: "1.0.0",
      requires: {},
      evidence: [SRC],
      selectors: [
        {
          feature: "bad",
          kind: "instance",
          from: "demo-lib",
          names: ["Sdk"],
          members: ["*"],
          prohibit: { id: "BAD-1", source: SRC, fix: "x" },
        },
      ],
    }),
  );

  const report = runPack(
    {
      selectors: [
        {
          feature: "nestedWebhooks",
          kind: "instance",
          from: "demo-lib",
          names: ["Sdk", "default"],
          members: ["webhooks.constructEvent"],
          allowDeferred: true,
          argumentContract: {
            argument: 0,
            test: { kind: "nonEmptyString" },
            rule: {
              id: "DEMO-WH-001",
              source: SRC,
              requirement: "webhooks.constructEvent requires a non-empty raw body.",
              fix: "Pass the raw request body.",
            },
          },
        },
        {
          feature: "nestedCreateRemovedKey",
          kind: "instance",
          from: "demo-lib",
          names: ["Sdk", "default"],
          members: ["checkout.sessions.create", "*.create"],
          allowDeferred: true,
          checks: [
            {
              member: "checkout.sessions.create",
              argument: 0,
              fields: ["legacyFlag"],
              expect: "absent",
              rule: {
                id: "DEMO-CS-001",
                source: SRC,
                requirement: "legacyFlag was removed from checkout.sessions.create.",
                fix: "Remove legacyFlag.",
              },
            },
            {
              member: "*.create",
              argument: 1,
              fields: ["account", "context"],
              expect: "exclusiveKeys",
              rule: {
                id: "DEMO-REQ-001",
                source: SRC,
                requirement: "Cannot pass both account and context.",
                fix: "Pass only one scoping option.",
              },
            },
          ],
        },
        {
          feature: "chainedAutoPaging",
          kind: "instance",
          from: "demo-lib",
          names: ["Sdk", "default"],
          fluent: ["*.list"],
          members: ["autoPagingToArray"],
          allowDeferred: true,
          checks: [
            {
              argument: 0,
              fields: ["limit"],
              expect: "number",
              min: 1,
              max: 10000,
              rule: {
                id: "DEMO-PAGE-001",
                source: SRC,
                requirement: "autoPagingToArray requires limit between 1 and 10000.",
                fix: "Pass { limit } <= 10000.",
              },
            },
          ],
        },
        {
          feature: "nestedRemovedMethod",
          kind: "instance",
          from: "demo-lib",
          names: ["Sdk", "default"],
          members: ["subscriptionItems.createUsageRecord"],
          prohibit: {
            id: "DEMO-REM-001",
            source: SRC,
            requirement: "createUsageRecord was removed; use billing.meterEvents.create.",
            fix: "Migrate to billing.meterEvents.create.",
          },
        },
      ],
    },
    `
import Sdk from 'demo-lib';
declare const rawBody: string;

const sdk = new Sdk('sk_test');
sdk.webhooks.constructEvent('', 'sig', 'whsec_1');
sdk.webhooks.constructEvent(rawBody, 'sig', 'whsec_1');

const wh = sdk.webhooks;
wh.constructEvent('', 'sig', 'whsec_1');

const { webhooks } = sdk;
webhooks.constructEvent('', 'sig', 'whsec_1');

const { checkout: { sessions } } = sdk;
sessions.create({ legacyFlag: true });
sessions.create({ mode: 'payment' }, { account: 'a', context: 'c' });

sdk.customers.create({ email: 'a@b.com' }, { account: 'a', context: 'c' });
sdk.customers.list().autoPagingToArray({ limit: 50000 });
sdk.checkout.sessions.list().autoPagingToArray({});
sdk.customers.list().autoPagingToArray({ limit: 100 });

const list = sdk.invoices.list();
list.autoPagingToArray({ limit: 20000 });

sdk.subscriptionItems.createUsageRecord('si_1', { quantity: 5 });

export function insideHandler(typed: Sdk) {
  sdk.webhooks.constructEvent('', 'sig', 'whsec_1');
  typed.subscriptionItems.createUsageRecord('si_1', { quantity: 5 });
}
`,
  );
  assert.deepEqual(
    report.findings.map((f) => [f.rule, f.line]).sort((a, b) => a[1] - b[1]),
    [
      ["DEMO-WH-001", 6],
      ["DEMO-WH-001", 10],
      ["DEMO-WH-001", 13],
      ["DEMO-CS-001", 16],
      ["DEMO-REQ-001", 17],
      ["DEMO-REQ-001", 19],
      ["DEMO-PAGE-001", 20],
      ["DEMO-PAGE-001", 21],
      ["DEMO-PAGE-001", 25],
      ["DEMO-REM-001", 27],
      ["DEMO-WH-001", 30],
    ],
  );
  // Annotation-only receiver stays inapplicable (zero FP)
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-REM-001" && e.line === 31 && e.outcome === "inapplicable"),
    true,
  );
});

test("nested option field paths, negative numeric literals, and itemExpect function work fail-closed", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "nestedOptions",
          kind: "call",
          from: "demo-lib",
          names: ["configure"],
          checks: [
            {
              argument: 0,
              fields: ["baseURL.allowedHosts"],
              expect: "array",
              nonEmpty: true,
              allowMissing: true,
              rule: {
                id: "DEMO-NEST-001",
                source: SRC,
                requirement: "baseURL.allowedHosts cannot be empty.",
                fix: "Provide at least one allowed host.",
              },
            },
            {
              argument: 0,
              fields: ["cacheSize"],
              expect: "number",
              min: 0,
              integer: true,
              allowMissing: true,
              rule: {
                id: "DEMO-NEG-001",
                source: SRC,
                requirement: "cacheSize must be a non-negative integer.",
                fix: "Pass an integer >= 0.",
              },
            },
            {
              argument: 0,
              fields: ["plugins"],
              expect: "array",
              itemExpect: ["function"],
              allowMissing: true,
              rule: {
                id: "DEMO-FNITEM-001",
                source: SRC,
                requirement: "plugins must be an array of functions.",
                fix: "Pass function callbacks inside plugins.",
              },
            },
          ],
        },
      ],
    },
    `
import { configure } from 'demo-lib';
declare const dynBase: Record<string, unknown>;
declare const dynFn: unknown;

configure({ baseURL: { allowedHosts: [] } });
configure({ baseURL: { allowedHosts: ['myapp.com'] } });
configure({ baseURL: 'https://myapp.com' });
configure({ baseURL: { ...dynBase } });
configure({ cacheSize: -1 });
configure({ cacheSize: +10 });
configure({ cacheSize: 0 });
configure({ plugins: ['not-a-fn'] });
configure({ plugins: [() => {}] });
configure({ plugins: [dynFn] });
`,
  );
  assert.deepEqual(
    report.findings.map((f) => [f.rule, f.line]).sort((a, b) => a[1] - b[1]),
    [
      ["DEMO-NEST-001", 6],
      ["DEMO-NEG-001", 10],
      ["DEMO-FNITEM-001", 13],
    ],
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-NEST-001" && e.line === 8 && e.outcome === "pass"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-NEST-001" && e.line === 9 && e.outcome === "unknown"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-FNITEM-001" && e.line === 15 && e.outcome === "unknown"),
    true,
  );
});

test("multi-check selectors evaluate checks independently unless sequential is set", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "independentChecks",
          kind: "call",
          from: "demo-lib",
          names: ["configure"],
          checks: [
            {
              argument: 0,
              fields: ["secret"],
              expect: "notEquals",
              values: ["default-secret"],
              allowMissing: true,
              rule: {
                id: "DEMO-IND-001",
                source: SRC,
                requirement: "Do not use default-secret.",
                fix: "Use a generated secret.",
              },
            },
            {
              argument: 0,
              fields: ["secrets"],
              expect: "array",
              nonEmpty: true,
              allowMissing: true,
              rule: {
                id: "DEMO-IND-002",
                source: SRC,
                requirement: "secrets must be non-empty.",
                fix: "Supply at least one secret.",
              },
            },
          ],
        },
        {
          feature: "sequentialChecks",
          kind: "call",
          from: "demo-lib",
          names: ["ordered"],
          sequential: true,
          checks: [
            {
              argument: 0,
              fields: ["name"],
              expect: "nonEmptyString",
              rule: {
                id: "DEMO-SEQ-001",
                source: SRC,
                requirement: "name is required first.",
                fix: "Provide name.",
              },
            },
            {
              argument: 0,
              fields: ["types"],
              expect: "function",
              rule: {
                id: "DEMO-SEQ-002",
                source: SRC,
                requirement: "types must be a function.",
                fix: "Provide types function.",
              },
            },
          ],
        },
      ],
    },
    `
import { configure, ordered } from 'demo-lib';
declare const envSecret: string;

configure({ secret: envSecret, secrets: [] });
configure({ secret: 'default-secret', secrets: [] });
ordered({ name: envSecret, types: null });
ordered({ types: null });
`,
  );
  assert.deepEqual(
    report.findings.map((f) => [f.rule, f.line]).sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])),
    [
      ["DEMO-IND-002", 5],
      ["DEMO-IND-001", 6],
      ["DEMO-IND-002", 6],
      ["DEMO-SEQ-001", 8],
    ],
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-SEQ-002" && e.line === 7 && e.outcome === "unknown"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-SEQ-002" && e.line === 8 && e.outcome === "inapplicable"),
    true,
  );
});

test("instance receivers resolve across files, functions, default exports, readonly fields, singletons, helpers, and CJS require", () => {
  const { parsePack } = require("../.build/pack");
  const { analyze } = require("../.build/engine");
  const pack = parsePack({
    format: 1,
    name: "demo-lib",
    type: "library",
    dependency: "demo-lib",
    version: "1.0.0",
    requires: {},
    evidence: [SRC],
    selectors: [
      {
        feature: "clientQuery",
        kind: "instance",
        from: "demo-lib",
        names: ["Client"],
        members: ["query"],
        argumentContract: {
          member: "query",
          argument: 0,
          test: { kind: "notFunction" },
          rule: {
            id: "DEMO-INST-001",
            source: SRC,
            requirement: "query() cannot take a function as first argument.",
            fix: "Pass SQL text first.",
          },
        },
      },
      {
        feature: "cjsCall",
        kind: "call",
        from: "demo-lib",
        names: ["default", "configure", "default.configure"],
        checks: [
          {
            argument: 0,
            fields: ["mode"],
            expect: "oneOf",
            values: ["strict", "loose"],
            allowMissing: true,
            rule: {
              id: "DEMO-CJS-001",
              source: SRC,
              requirement: "mode must be strict or loose.",
              fix: "Use strict or loose.",
            },
          },
        ],
      },
    ],
  });
  const report = analyze(
    {
      "package.json": JSON.stringify({ dependencies: { "demo-lib": "1.0.0" } }),
      "package-lock.json": JSON.stringify({
        lockfileVersion: 3,
        packages: { "node_modules/demo-lib": { version: "1.0.0" } },
      }),
      "src/clients.ts": `
import { Client } from 'demo-lib';
const g = globalThis as unknown as { client?: Client };
export const namedClient = new Client();
export const globalClient = g.client ?? new Client();
export function makeClient() { return new Client(); }
export const arrowClient = () => new Client();
export default new Client();
`,
      "src/use.ts": `
import defaultClient, { namedClient, globalClient, makeClient, arrowClient } from './clients';
import { Client } from 'demo-lib';
declare const customMock: unknown;

export async function runAll() {
  namedClient.query(() => {});
  defaultClient.query(() => {});
  globalClient.query(() => {});
  makeClient().query(() => {});
  arrowClient().query(() => {});
  const typed: Client = new Client();
  typed.query(() => {});
  const unsafe = customMock ?? new Client();
  unsafe.query(() => {});
}

export class Service {
  private readonly roClient = new Client();
  private mutClient = new Client();
  run() {
    this.roClient.query(() => {});
    this.mutClient.query(() => {});
  }
}

export function annotated(c: Client) {
  c.query(() => {});
}
`,
      "src/cjs.js": `
const demo = require('demo-lib');
const { Client } = require('demo-lib');
demo({ mode: 'invalid' });
demo.configure({ mode: 'invalid' });
const c = new Client();
c.query(() => {});
`,
      "src/shadowed.js": `
function require() { return () => {}; }
const demo = require('demo-lib');
demo({ mode: 'invalid' });
`,
    },
    [pack],
  );
  const hits = report.findings.map((f) => [f.file, f.rule, f.line]).sort((a, b) => a[0].localeCompare(b[0]) || a[2] - b[2]);
  assert.deepEqual(hits, [
    ["src/cjs.js", "DEMO-CJS-001", 4],
    ["src/cjs.js", "DEMO-CJS-001", 5],
    ["src/cjs.js", "DEMO-INST-001", 7],
    ["src/use.ts", "DEMO-INST-001", 7],
    ["src/use.ts", "DEMO-INST-001", 8],
    ["src/use.ts", "DEMO-INST-001", 9],
    ["src/use.ts", "DEMO-INST-001", 10],
    ["src/use.ts", "DEMO-INST-001", 11],
    ["src/use.ts", "DEMO-INST-001", 13],
    ["src/use.ts", "DEMO-INST-001", 22],
  ]);
});

test("string, array, and plainObject format and bound primitives enforce limits and reject unsafe regexes", () => {
  const { parsePack, isSafeRegexPattern } = require("../.build/pack");
  // ReDoS and syntax guards
  for (const unsafe of [
    "(a+)+",
    "(a*)*",
    "(a|aa)+",
    "([a-z]+)*",
    "(?<=foo)bar",
    "(?!foo)bar",
    "(a)\\1",
    "[unclosed",
  ]) {
    assert.equal(isSafeRegexPattern(unsafe), false, `expected unsafe: ${unsafe}`);
  }
  for (const safe of [
    "^[a-z0-9-]+$",
    "^[\\x20-\\x7e]+$",
    "^(https?|wss?)://[a-z0-9.-]+$",
    "^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$",
  ]) {
    assert.equal(isSafeRegexPattern(safe), true, `expected safe: ${safe}`);
  }
  // Invalid schema combinations fail parsePack
  assert.throws(() =>
    parsePack({
      format: 1,
      name: "bad-re",
      type: "library",
      dependency: "bad-re",
      version: "1.0.0",
      requires: {},
      evidence: [SRC],
      selectors: [
        {
          feature: "f",
          kind: "call",
          from: "bad-re",
          names: ["fn"],
          argumentContract: {
            argument: 0,
            test: { kind: "string", pattern: "(a+)+" },
            rule: { id: "BAD-001", source: SRC, fix: "x" },
          },
        },
      ],
    }),
  );
  assert.throws(() =>
    parsePack({
      format: 1,
      name: "bad-bounds",
      type: "library",
      dependency: "bad-bounds",
      version: "1.0.0",
      requires: {},
      evidence: [SRC],
      selectors: [
        {
          feature: "f",
          kind: "call",
          from: "bad-bounds",
          names: ["fn"],
          checks: [
            {
              argument: 0,
              fields: ["items"],
              expect: "array",
              minItems: 5,
              maxItems: 2,
              rule: { id: "BAD-002", source: SRC, fix: "x" },
            },
          ],
        },
      ],
    }),
  );

  const report = runPack(
    {
      selectors: [
        {
          feature: "queueName",
          kind: "new",
          from: "demo-lib",
          names: ["Queue"],
          argumentContract: {
            argument: 0,
            test: {
              kind: "nonEmptyString",
              maxLength: 10,
              notContains: [":"],
              pattern: "^[a-z0-9-]+$",
            },
            rule: {
              id: "DEMO-STR-001",
              source: SRC,
              requirement: "Queue name must be lowercase alphanumeric/dash, <=10 chars, without ':'.",
              fix: "Use a short slug without colons.",
            },
          },
        },
        {
          feature: "endpointConfig",
          kind: "call",
          from: "demo-lib",
          names: ["configure"],
          checks: [
            {
              argument: 0,
              fields: ["url"],
              expect: "string",
              startsWith: ["https://", "http://localhost"],
              allowMissing: true,
              rule: {
                id: "DEMO-STR-002",
                source: SRC,
                requirement: "url must start with https:// or http://localhost.",
                fix: "Use https://.",
              },
            },
            {
              argument: 0,
              fields: ["items"],
              expect: "array",
              minItems: 2,
              maxItems: 3,
              allowMissing: true,
              rule: {
                id: "DEMO-ARR-001",
                source: SRC,
                requirement: "items must have 2..3 entries.",
                fix: "Pass 2 to 3 items.",
              },
            },
            {
              argument: 0,
              fields: ["metadata"],
              expect: "plainObject",
              maxKeys: 2,
              keyMaxLength: 8,
              keyPattern: "^[a-z_]+$",
              valueMaxLength: 5,
              allowMissing: true,
              rule: {
                id: "DEMO-OBJ-001",
                source: SRC,
                requirement: "metadata allows at most 2 lowercase keys <=8 chars with values <=5 chars.",
                fix: "Trim metadata keys and values.",
              },
            },
          ],
        },
      ],
    },
    `
import { Queue, configure } from 'demo-lib';
declare const dynStr: string;
declare const extra: unknown[];
declare const extraObj: Record<string, string>;

new Queue('bad:name');
new Queue('toolongname1');
new Queue('BadCase');
new Queue('ok-queue');
new Queue(dynStr);

configure({ url: 'http://evil.example' });
configure({ url: 'https://ok.example' });
configure({ url: 'http://localhost:3000' });
configure({ url: '' });

configure({ items: [1] });
configure({ items: [1, 2, 3, 4] });
configure({ items: [1, 2, 3, 4, ...extra] });
configure({ items: [1, ...extra] });
configure({ items: [1, 2] });

configure({ metadata: { a: '1', b: '2', c: '3' } });
configure({ metadata: { a: '1', b: '2', c: '3', ...extraObj } });
configure({ metadata: { too_long_key: '1' } });
configure({ metadata: { BADKEY: '1' } });
configure({ metadata: { a: '123456' } });
configure({ metadata: { a: '12345', b: 'ok' } });
configure({ metadata: { a: '1', ...extraObj } });
`,
  );
  assert.deepEqual(
    report.findings
      .map((f) => [f.rule, f.line])
      .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])),
    [
      ["DEMO-STR-001", 7],
      ["DEMO-STR-001", 8],
      ["DEMO-STR-001", 9],
      ["DEMO-STR-002", 13],
      ["DEMO-STR-002", 16],
      ["DEMO-ARR-001", 18],
      ["DEMO-ARR-001", 19],
      ["DEMO-ARR-001", 20],
      ["DEMO-OBJ-001", 24],
      ["DEMO-OBJ-001", 25],
      ["DEMO-OBJ-001", 26],
      ["DEMO-OBJ-001", 27],
      ["DEMO-OBJ-001", 28],
    ],
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-STR-001" && e.line === 11 && e.outcome === "unknown"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-ARR-001" && e.line === 21 && e.outcome === "unknown"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-OBJ-001" && e.line === 30 && e.outcome === "unknown"),
    true,
  );
});

test("function async/arity and instanceOf contracts enforce sync/async, param counts, built-ins, and imported classes fail-closed", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "syncEffect",
          kind: "call",
          from: "demo-lib",
          names: ["useEffect"],
          argumentContract: {
            argument: 0,
            test: { kind: "function", async: false },
            rule: {
              id: "DEMO-SYNC-001",
              source: SRC,
              requirement: "useEffect callback must be synchronous.",
              fix: "Define an async helper inside the effect instead.",
            },
          },
        },
        {
          feature: "errorMiddleware",
          kind: "call",
          from: "demo-lib",
          names: ["registerErrorHandler"],
          argumentContract: {
            argument: 0,
            test: { kind: "function", minParams: 4, maxParams: 4 },
            rule: {
              id: "DEMO-ARITY-001",
              source: SRC,
              requirement: "Error handler must declare exactly 4 parameters (err, req, res, next).",
              fix: "Use (err, req, res, next) => { ... }.",
            },
          },
        },
        {
          feature: "instanceChecks",
          kind: "call",
          from: "demo-lib",
          names: ["request"],
          checks: [
            {
              argument: 0,
              fields: ["signal"],
              expect: "instanceOf",
              classes: ["AbortSignal"],
              allowMissing: true,
              allowNull: true,
              rule: {
                id: "DEMO-INSTOF-001",
                source: SRC,
                requirement: "signal must be an AbortSignal.",
                fix: "Pass AbortSignal.timeout(...) or controller.signal.",
              },
            },
            {
              argument: 0,
              fields: ["pattern"],
              expect: "instanceOf",
              classes: ["RegExp"],
              allowMissing: true,
              rule: {
                id: "DEMO-INSTOF-002",
                source: SRC,
                requirement: "pattern must be a RegExp.",
                fix: "Pass a RegExp literal or new RegExp(...).",
              },
            },
            {
              argument: 0,
              fields: ["token"],
              expect: "instanceOf",
              classes: ["Token"],
              instanceFrom: "demo-lib",
              allowMissing: true,
              rule: {
                id: "DEMO-INSTOF-003",
                source: SRC,
                requirement: "token must be a demo-lib Token instance.",
                fix: "Pass new Token(...).",
              },
            },
          ],
        },
      ],
    },
    `
import { useEffect, registerErrorHandler, request, Token } from 'demo-lib';
declare const dynFn: () => void;
declare const dynSignal: unknown;
class SubToken extends Token {}

async function asyncNamed() {}
const asyncConst = async () => {};
const syncConst = () => {};

useEffect(async () => {});
useEffect(asyncNamed);
useEffect(asyncConst);
useEffect(() => {});
useEffect(syncConst);
useEffect(dynFn);

registerErrorHandler((req, res) => {});
registerErrorHandler((err, req, res, next) => {});
registerErrorHandler(function (this: unknown, err: unknown, req: unknown, res: unknown, next: unknown) {});
registerErrorHandler((...args: unknown[]) => {});
registerErrorHandler((err: unknown, req: unknown, res: unknown, next?: unknown) => {});

const ac = new AbortController();
const tok = new Token();
request({ signal: 'not-a-signal' });
request({ signal: new Date() });
request({ signal: ac.signal });
request({ signal: AbortSignal.timeout(500) });
request({ signal: null });
request({ signal: dynSignal });

request({ pattern: 'abc' });
request({ pattern: /abc/ });
request({ pattern: new RegExp('abc') });

request({ token: 'bad' });
request({ token: new Date() });
request({ token: tok });
request({ token: new SubToken() });
`,
  );
  assert.deepEqual(
    report.findings
      .map((f) => [f.rule, f.line])
      .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])),
    [
      ["DEMO-SYNC-001", 11],
      ["DEMO-SYNC-001", 12],
      ["DEMO-SYNC-001", 13],
      ["DEMO-ARITY-001", 18],
      ["DEMO-INSTOF-001", 26],
      ["DEMO-INSTOF-001", 27],
      ["DEMO-INSTOF-002", 33],
      ["DEMO-INSTOF-003", 37],
      ["DEMO-INSTOF-003", 38],
    ],
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-ARITY-001" && e.line === 21 && e.outcome === "unknown"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-ARITY-001" && e.line === 22 && e.outcome === "unknown"),
    true,
  );
  assert.equal(
    report.evaluations.some((e) => e.rule === "DEMO-INSTOF-003" && e.line === 40 && e.outcome === "unknown"),
    true,
  );
});

test("same-instance lifecycle primitive catches duplicate terminals and use-after-close while staying zero-FP across branches, try/catch, resets, and reassignments", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "clientLifecycle",
          kind: "instance",
          from: "demo-lib",
          names: ["Client", "Pool"],
          fluent: ["connect"],
          members: ["end", "release", "commit", "rollback", "query", "reconnect"],
          lifecycle: {
            terminal: ["end", "release", "commit", "rollback"],
            reset: ["reconnect"],
            forbidDuplicate: {
              id: "DEMO-LC-DUP-001",
              source: SRC,
              requirement: "Cannot call a terminal lifecycle method more than once on the same instance.",
              fix: "Remove the duplicate release/end/commit/rollback call.",
            },
            forbidAfter: {
              members: ["query"],
              rule: {
                id: "DEMO-LC-AFTER-001",
                source: SRC,
                requirement: "Cannot call query() after ending/releasing/committing the instance.",
                fix: "Run queries before closing or releasing the handle.",
              },
            },
          },
        },
      ],
    },
    `
import { Client, Pool } from 'demo-lib';
declare const ok: boolean;
declare const mode: number;

// 1. Direct duplicate end() and use-after-end()
async function badDirect() {
  const c = new Client();
  await c.end();
  await c.query('SELECT 1');
  await c.end();
}

// 2. Mutually exclusive commit + rollback in straight-line block
async function badTx() {
  const tx = new Client();
  await tx.commit();
  await tx.rollback();
}

// 3. Chained/awaited handle from pool.connect() + nested if dominated by release()
async function badPool() {
  const pool = new Pool();
  const conn = await pool.connect();
  conn.release();
  if (ok) {
    await conn.query('SELECT 1');
  }
  conn.release();
}

// 4. Readonly class property
class Repo {
  private readonly client = new Client();
  async run() {
    await this.client.end();
    await this.client.query('SELECT 1');
  }
}

// 5. SAFE: reset via reconnect()
async function safeReconnect() {
  const c = new Client();
  await c.end();
  await c.reconnect();
  await c.query('SELECT 1');
  await c.end();
}

// 6. SAFE: if/else, try/catch, try/finally, early return, braceless if, switch, let reassignment, callbacks, separate instances, annotation
async function safeControlFlow(annotated: Client) {
  const tx1 = new Client();
  if (ok) {
    await tx1.commit();
  } else {
    await tx1.rollback();
  }

  const tx2 = new Client();
  try {
    await tx2.query('SELECT 1');
    await tx2.commit();
  } catch {
    await tx2.rollback();
  }

  const tx3 = new Client();
  try {
    await tx3.commit();
  } finally {
    await tx3.rollback();
  }

  const tx4 = new Client();
  if (ok) {
    await tx4.rollback();
    return;
  }
  await tx4.commit();

  const tx5 = new Client();
  if (ok) tx5.rollback();
  tx5.commit();

  const tx6 = new Client();
  switch (mode) {
    case 1: tx6.commit(); break;
    case 2: tx6.rollback(); break;
  }

  let reassigned = new Client();
  await reassigned.end();
  reassigned = new Client();
  await reassigned.query('SELECT 1');
  await reassigned.end();

  const c1 = new Client();
  const c2 = new Client();
  await c1.end();
  await c2.query('SELECT 1');
  await c2.end();

  const c3 = new Client();
  const deferredClose = () => c3.end();
  await c3.query('SELECT 1');
  await c3.end();

  const c4 = new Client();
  ok && c4.end();
  await c4.query('SELECT 1');

  await annotated.end();
  await annotated.query('SELECT 1');
}
`,
  );
  assert.deepEqual(
    report.findings
      .map((f) => [f.rule, f.line])
      .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])),
    [
      ["DEMO-LC-AFTER-001", 10],
      ["DEMO-LC-DUP-001", 11],
      ["DEMO-LC-DUP-001", 18],
      ["DEMO-LC-AFTER-001", 27],
      ["DEMO-LC-DUP-001", 29],
      ["DEMO-LC-AFTER-001", 37],
    ],
  );
  // Every lifecycle finding links the earlier terminal call in `related`
  for (const f of report.findings) {
    assert.ok(f.related?.length >= 1, `expected related prior terminal on line ${f.line}`);
  }
});

const outcomes = (report) =>
  Object.fromEntries(
    report.evaluations.map((e) => [e.rule + "@" + e.line, e.outcome]),
  );
const demoRule = (id) => ({ id, source: SRC, requirement: id, fix: "Fix it." });

test("regex guard rejects optional atoms that backtrack exponentially", () => {
  const { isSafeRegexPattern } = require("../.build/pack");
  for (const unsafe of [
    "^(a?){30}a{30}$",
    "(a?a?)*b",
    "(?:a?)+$",
    "^" + "a?".repeat(30) + "a{30}$",
    "a*".repeat(12) + "b",
  ])
    assert.equal(isSafeRegexPattern(unsafe), false, unsafe);
  for (const safe of [
    "^(?:ab)+$",
    "^\\s*[+-]?\\d+(\\.\\d+)?([eE][+-]?\\d+)?\\s*$",
  ])
    assert.equal(isSafeRegexPattern(safe), true, safe);
  const report = runPack(
    {
      selectors: [
        {
          feature: "slug",
          kind: "call",
          from: "demo-lib",
          names: ["slug"],
          argumentContract: {
            argument: 0,
            test: { kind: "string", pattern: "a*a*a*a*b" },
            rule: demoRule("DEMO-RE"),
          },
        },
      ],
    },
    `import { slug } from 'demo-lib';
slug('aab');
slug('aac');
slug('${"a".repeat(200)}');
`,
  );
  // The pattern is polynomial, so only a short input is worth evaluating.
  assert.deepEqual(outcomes(report), {
    "DEMO-RE@2": "pass",
    "DEMO-RE@3": "violation",
    "DEMO-RE@4": "unknown",
  });
});

test("elements of mapped and conditional arrays are judged by their value, not by the input syntax", () => {
  const element = (name, id, test) => ({
    feature: name,
    kind: "call",
    from: "demo-lib",
    names: [name],
    argumentContract: {
      argument: 0,
      test: { kind: "array", element: test },
      rule: demoRule(id),
    },
  });
  const report = runPack(
    {
      selectors: [
        element("dates", "DEMO-EL-DATE", { kind: "instanceOf", classes: ["Date"] }),
        element("maps", "DEMO-EL-OBJ", { kind: "plainObject", nonEmpty: true, maxKeys: 1 }),
      ],
    },
    `import { dates, maps } from 'demo-lib';
declare const flag: boolean;
dates([new Date()]);
dates(['2020']);
dates(['2020'].map((s) => new Date(s)));
dates([new Date()].map(() => 'text'));
dates(flag ? ['2020'] : [new Date()]);
dates([...[new Date()].map(() => 'text')]);
maps([{ a: 1, b: 2 }].map((o) => ({ a: o.a })));
maps([{ a: 1 }].map(() => ({})));
`,
  );
  assert.deepEqual(outcomes(report), {
    "DEMO-EL-DATE@3": "pass",
    "DEMO-EL-DATE@4": "violation",
    "DEMO-EL-DATE@5": "unknown",
    "DEMO-EL-DATE@6": "unknown",
    "DEMO-EL-DATE@7": "unknown",
    "DEMO-EL-DATE@8": "unknown",
    "DEMO-EL-OBJ@9": "pass",
    "DEMO-EL-OBJ@10": "violation",
  });
});

test("instanceOf accepts literals and supertypes of built-ins and never mistakes an import for a global", () => {
  const instanceOf = (name, id, classes, from) => ({
    feature: name,
    kind: "call",
    from: "demo-lib",
    names: [name],
    argumentContract: {
      argument: 0,
      test: { kind: "instanceOf", classes, ...(from ? { from } : {}) },
      rule: demoRule(id),
    },
  });
  const report = runPack(
    {
      selectors: [
        instanceOf("list", "DEMO-IO-ARR", ["Array"]),
        instanceOf("object", "DEMO-IO-OBJ", ["Object"]),
        instanceOf("target", "DEMO-IO-EVT", ["EventTarget"]),
        instanceOf("promise", "DEMO-IO-PRO", ["Promise"]),
        instanceOf("bytes", "DEMO-IO-BUF", ["Buffer"]),
        instanceOf("token", "DEMO-IO-TOK", ["Token"], "demo-lib"),
        instanceOf("url", "DEMO-IO-URL", ["URL"], "node:url"),
      ],
    },
    `import { list, object, target, promise, bytes, token, url, Map } from 'demo-lib';
import Promise from 'bluebird';
import { Buffer } from 'node:buffer';
const items = [1];
list([1]);
list(items);
list({ a: 1 });
object({ a: 1 });
object(() => 1);
object('text');
target(AbortSignal.timeout(5));
target(new AbortController().signal);
promise(new Promise(() => {}));
bytes(Buffer.from('x'));
token(new Map());
token([1]);
url(new URL('http://x'));
url(new Date());
`,
  );
  assert.deepEqual(outcomes(report), {
    "DEMO-IO-ARR@5": "pass",
    "DEMO-IO-ARR@6": "pass",
    "DEMO-IO-ARR@7": "violation",
    "DEMO-IO-OBJ@8": "pass",
    "DEMO-IO-OBJ@9": "pass",
    "DEMO-IO-OBJ@10": "violation",
    "DEMO-IO-EVT@11": "pass",
    "DEMO-IO-EVT@12": "pass",
    "DEMO-IO-PRO@13": "unknown",
    "DEMO-IO-BUF@14": "pass",
    "DEMO-IO-TOK@15": "unknown",
    "DEMO-IO-TOK@16": "violation",
    "DEMO-IO-URL@17": "unknown",
    "DEMO-IO-URL@18": "violation",
  });
});

test("function contracts leave rest parameters and promise-returning functions unresolved", () => {
  const fn = (name, id, spec) => ({
    feature: name,
    kind: "call",
    from: "demo-lib",
    names: [name],
    argumentContract: {
      argument: 0,
      test: { kind: "function", ...spec },
      rule: demoRule(id),
    },
  });
  const report = runPack(
    {
      selectors: [
        fn("unary", "DEMO-FN-MAX", { maxParams: 1 }),
        fn("handler", "DEMO-FN-ASYNC", { async: true }),
        fn("binary", "DEMO-FN-MIN", { minParams: 2 }),
      ],
    },
    `import { unary, handler, binary } from 'demo-lib';
unary((a) => {});
unary((a, b) => {});
unary((...rest) => {});
unary((a = 1, b, ...rest) => {});
handler(async () => {});
handler(() => {});
handler(() => fetch('x'));
handler(() => { return fetch('x'); });
function overloaded(a: string): void;
function overloaded(a: unknown, b?: unknown): void;
function overloaded(a: unknown, b: unknown) {}
declare function ambient(a: string): void;
binary(overloaded);
binary(ambient);
binary((a) => {});
`,
  );
  assert.deepEqual(outcomes(report), {
    "DEMO-FN-MAX@2": "pass",
    "DEMO-FN-MAX@3": "violation",
    "DEMO-FN-MAX@4": "unknown",
    "DEMO-FN-MAX@5": "unknown",
    "DEMO-FN-ASYNC@6": "pass",
    "DEMO-FN-ASYNC@7": "violation",
    "DEMO-FN-ASYNC@8": "unknown",
    "DEMO-FN-ASYNC@9": "unknown",
    "DEMO-FN-MIN@14": "pass",
    "DEMO-FN-MIN@15": "unknown",
    "DEMO-FN-MIN@16": "violation",
  });
});

test("a possibly replaced instance or member cannot authorize a receiver finding", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "clientQuery",
          kind: "instance",
          from: "demo-lib",
          names: ["Client"],
          members: ["query"],
          argumentContract: {
            member: "query",
            argument: 0,
            test: { kind: "notFunction" },
            rule: demoRule("DEMO-RCV"),
          },
        },
      ],
    },
    `import { Client } from 'demo-lib';
const store = globalThis as unknown as { client?: Client };
const shared = store.client ?? new Client();
store.client = shared;
shared.query(() => {});
const patched = new Client();
patched.query = (f) => f();
patched.query(() => {});
function injected(given: Client) {
  const client = given ?? new Client();
  client.query(() => {});
}
class Replaced {
  private readonly client: Client = new Client();
  constructor(given: Client) { this.client = given; }
  run() {
    this.client.query(() => {});
  }
}
class Owned {
  private readonly client: Client = new Client();
  run() {
    this.client.query(() => {});
  }
}
class Open {
  protected readonly client: Client = new Client();
  run() {
    this.client.query(() => {});
  }
}
class Injected {
  @Inject() private readonly client: Client = new Client();
  run() {
    this.client.query(() => {});
  }
}
const cached = globalThis.other ?? new Client();
cached.query = (f) => f();
cached.query(() => {});
class Sub extends Client {}
const sub: Client = new Sub();
sub.query(() => {});
function patchedHelper() {
  const client = new Client();
  client.query = (f) => f();
  return client;
}
patchedHelper().query(() => {});
async function open() { return new Client(); }
open().query(() => {});
async function awaited() {
  (await open()).query(() => {});
}
`,
  );
  assert.deepEqual(outcomes(report), {
    "DEMO-RCV@5": "violation",
    "DEMO-RCV@8": "unknown",
    "DEMO-RCV@11": "unknown",
    "DEMO-RCV@17": "unknown",
    "DEMO-RCV@23": "violation",
    "DEMO-RCV@29": "unknown",
    "DEMO-RCV@35": "unknown",
    "DEMO-RCV@40": "unknown",
    "DEMO-RCV@43": "unknown",
    "DEMO-RCV@53": "violation",
  });
});

test("lifecycle needs an earlier terminal call that always runs and cannot be undone", () => {
  const report = runPack(
    {
      selectors: [
        {
          feature: "clientLifecycle",
          kind: "instance",
          from: "demo-lib",
          names: ["Client"],
          members: ["end", "query", "reconnect"],
          lifecycle: {
            terminal: ["end"],
            reset: ["reconnect"],
            forbidAfter: { members: ["query"], rule: demoRule("DEMO-LC") },
          },
        },
      ],
    },
    `import { Client } from 'demo-lib';
async function incrementor(n) {
  const c = new Client();
  for (let i = 0; i < n; c.end()) break;
  c.query(5);
}
async function assignment(x) {
  const c = new Client();
  x ??= c.end();
  c.query(10);
}
async function fallback(o) {
  const c = new Client();
  const { x = c.end() } = o;
  c.query(15);
}
async function callback() {
  const c = new Client();
  await c.end();
  await retry(() => c.reconnect());
  await c.query(21);
}
async function escaped() {
  const c = new Client();
  await c.end();
  await reopen(c);
  await c.query(27);
}
async function replaced() {
  const c = new Client();
  c.end = () => {};
  c.end();
  c.query(33);
}
const shared = new Client();
const reopenShared = () => shared.reconnect();
async function helper() {
  await shared.end();
  await reopenShared();
  await shared.query(40);
}
class Repo {
  private readonly c = new Client();
  async run() {
    await this.c.end();
    await log('closed');
    await this.c.query(47);
  }
}
async function optionalReset() {
  const c = new Client();
  await c.end();
  await c.reconnect?.();
  await c.query(54);
}
async function resetInArgument() {
  const c = new Client();
  await c.end();
  await c.query(await c.reconnect());
}
async function assignmentDefault(o) {
  let x;
  const c = new Client();
  ({ x = c.end() } = o);
  ({ y: x = c.end() } = o);
  [x = c.end()] = o;
  await c.query(67);
}
`,
  );
  assert.deepEqual(
    report.findings.map((f) => f.line),
    [47],
  );
});

const lifecycleCases = {
  violation: {
    "both branches end the instance": "if (x) { await c.end(); } else { await c.rollback(); } await c.query(1);",
    "finally always ends it": "try { await c.query(0); } finally { await c.end(); } await c.query(1);",
    "an endless loop leaves only through the ending branch":
      "while (true) { if (await poll()) { await c.end(); break; } } await c.query(1);",
    "an alias is the same instance": "const d = c; await d.end(); await c.query(1);",
    "a later branch cannot reopen it": "await c.end(); if (x) { await c.query(1); }",
    "a static block runs in order":
      "class A { static { const e = new Client(); e.end(); e.query(1); } }",
    "a swallowed error does not reopen it":
      "await c.end(); try { await work(); } catch {} await c.query(1);",
  },
  pass: {
    "commit is the last step that can fail":
      "try { await c.query(0); await c.commit(); } catch { await c.query(1); }",
    "logging after commit cannot fail":
      "try { await c.commit(); console.log('done'); } catch { await c.query(1); }",
    "the ending branch returns": "if (x) { await c.end(); return; } await c.query(1);",
    "the ending branch exits the process":
      "if (x) { await c.end(); process.exit(1); } await c.query(1);",
    "the ending branch throws": "if (x) { await c.end(); throw new Error('x'); } await c.query(1);",
    "branches exclude each other": "if (x) { await c.end(); } else { await c.query(1); }",
    "switch clauses exclude each other":
      "switch (x) { case 1: await c.end(); break; default: await c.query(1); }",
    "each iteration owns its instance":
      "for (const i of x) { const e = new Client(); await e.query(1); await e.end(); }",
    "a direct reset reopens it": "await c.end(); await c.reconnect(); await c.query(1);",
    "nested finally blocks stay cheap":
      "try { if (x) return; await work(); } finally { ".repeat(14) +
      "await c.query(1); await c.end(); " +
      "}".repeat(14),
    "a shutdown handler does not run inline":
      "process.on('SIGTERM', () => c.end()); await c.query(1);",
  },
  unknown: {
    "a step after commit can fail":
      "try { await c.commit(); await notify(); } catch { await c.query(1); }",
    "a swallowed rejection may leave it open":
      "await c.end().catch(() => {}); await c.query(1);",
    "a rejection handler may leave it open":
      "await c.end().then(() => {}, () => {}); await c.query(1);",
    "an object passed on may reopen it":
      "await c.end(); await reopen({ c }); await c.query(1);",
    "only one branch ends it": "if (x) { await c.end(); } await c.query(1);",
    "a short circuit may end it": "x && (await c.end()); await c.query(1);",
    "switch falls through": "switch (x) { case 1: await c.end(); case 2: await c.query(1); }",
    "finally runs after success and failure":
      "try { await c.commit(); } finally { await c.query(1); }",
    "the instance is asked first": "await c.end(); if (!c.finished) { await c.query(1); }",
    "an early return asks the instance":
      "await c.end(); if (c.isCompleted()) return; await c.query(1);",
    "the next iteration reuses it": "for (const i of x) { await c.query(1); await c.end(); }",
    "an awaited callback may end it": "await retry(() => c.end()); await c.query(1);",
    "a labeled break skips the end":
      "outer: for (const i of x) { for (const j of i) { if (j) break outer; } await c.end(); break; } await c.query(1);",
    "a reset in a callback may reopen it":
      "await c.end(); await retry(() => c.reconnect()); await c.query(1);",
    "a helper may reopen it": "await c.end(); await reopen(c); await c.query(1);",
    "an alias may be reopened by a listener":
      "const d = c; d.on('end', () => d.reconnect()); await c.end(); await c.query(1);",
  },
};
for (const [expected, cases] of Object.entries(lifecycleCases))
  for (const [name, body] of Object.entries(cases))
    test("lifecycle " + expected + ": " + name, () => {
      const report = runPack(
        {
          selectors: [
            {
              feature: "clientLifecycle",
              kind: "instance",
              from: "demo-lib",
              names: ["Client"],
              members: ["end", "commit", "rollback", "query", "reconnect"],
              lifecycle: {
                terminal: ["end", "commit", "rollback"],
                reset: ["reconnect"],
                forbidAfter: { members: ["query"], rule: demoRule("DEMO-FLOW") },
              },
            },
          ],
        },
        "import { Client } from 'demo-lib';\nasync function run(x) {\nconst c = new Client();\n" +
          body.replace(/((?:await )?\w+\.query\(1\))/, "\n$1") +
          "\n}\n",
      );
      const line = ("\n\n\n" + body).split(/(?:await )?\w+\.query\(1\)/)[0].split("\n").length + 1;
      const found = report.evaluations.filter((e) => e.rule === "DEMO-FLOW" && e.line === line);
      assert.deepEqual(found.map((e) => e.outcome), [expected]);
    });
test("lifecycle treats only the real process and console as globals", () => {
  const outcome = (imports) =>
    runPack(
      {
        selectors: [
          {
            feature: "clientLifecycle",
            kind: "instance",
            from: "demo-lib",
            names: ["Client"],
            members: ["end", "query"],
            lifecycle: {
              terminal: ["end"],
              forbidAfter: { members: ["query"], rule: demoRule("DEMO-EXIT") },
            },
          },
        ],
      },
      `import { Client } from 'demo-lib';
${imports}
export async function run(x) {
  const c = new Client();
  if (x) { await c.end(); process.exit(1); }
  await c.query(1);
}`,
    ).evaluations.filter((e) => e.rule === "DEMO-EXIT").map((e) => e.outcome);
  assert.deepEqual(outcome(""), ["pass"]);
  assert.deepEqual(outcome("import process from 'node:process';"), ["pass"]);
  assert.deepEqual(outcome("import { process } from 'job-runner';"), ["unknown"]);
});

// Each line is [source, outcome]: only one rule applies to it.
function lineOutcomes(selectors, setup, lines, extra = "") {
  const report = runPack(
    { selectors },
    [setup, ...lines.map(([code]) => code), extra].join("\n"),
    "demo-lib",
    "index.tsx",
  );
  return lines.map(([code], i) => [
    code,
    ...report.evaluations
      .filter((e) => e.rule.startsWith("DEMO-RULE") && e.line === i + 2)
      .map((e) => e.outcome),
  ]);
}

test("removed calls behind a version or same-API check stay unknown, unrelated conditions do not", () => {
  const selectors = [
    {
      feature: "removedCalls",
      kind: "call",
      from: "demo-lib",
      names: ["render", "default.render", "default.tools.click", "ns.old"],
      prohibit: demoRule("DEMO-RULE"),
    },
    {
      feature: "removedMembers",
      kind: "instance",
      from: "demo-lib",
      names: ["schema"],
      members: ["partial"],
      prohibit: demoRule("DEMO-RULE-2"),
    },
  ];
  const lines = [
    ["if (Lib.render) Lib.render();", "unknown"],
    ["if (typeof Lib.render === 'function') { Lib.render(); }", "unknown"],
    ["if (version >= '2') {} else { Lib.render(); }", "unknown"],
    ["isOld ? render() : null;", "unknown"],
    ["isOld && Lib.render();", "unknown"],
    ["!Lib.render || Lib.render();", "unknown"],
    ["if ('render' in Lib) [1].forEach(() => Lib.render());", "unknown"],
    ["if (Lib.tools) Lib.tools.click();", "unknown"],
    ["function a() { if (!isOld) return; Lib.render(); }", "unknown"],
    ["function b() { if (!Lib.render) { throw new Error(); } Lib.render(); }", "unknown"],
    ["for (const x of [1]) { if (!isOld) continue; Lib.render(); }", "unknown"],
    ["switch (version) { case '1.0.0': Lib.render(); }", "unknown"],
    ["switch (true) { case isOld: Lib.render(); }", "unknown"],
    ["switch (container) { case 1: Lib.render(); }", "violation"],
    ["const p = s.partial ? s.partial() : s;", "unknown"],
    ["Lib.render();", "violation"],
    ["if (container) Lib.render();", "violation"],
    ["if (Lib) Lib.render();", "violation"],
    ["if (typeof window !== 'undefined') Lib.render();", "violation"],
    ["if (props.render || props.version) Lib.render();", "violation"],
    ["if (Lib.create) Lib.render();", "violation"],
    ["if (Lib.tools.press) Lib.tools.click();", "violation"],
    ["ns.shape({ a: ns.old() });", "violation"],
    ["if (ns.other) [1].forEach(() => ns.old());", "violation"],
    ["ns.each(() => ns.old());", "violation"],
    ["if (Lib.render()) {}", "violation"],
    ["function c() { if (!container) return; Lib.render(); }", "violation"],
    ["function d() { if (!isOld) { log(); } Lib.render(); }", "violation"],
    ["const q = other.partial ? s.partial() : s;", "violation"],
  ];
  const setup =
    "import Lib, { ns, render, schema, version } from 'demo-lib'; const s = schema(), other = schema(), isOld = parseInt(version) < 2; declare const container: any, props: any, log: any;";
  assert.deepEqual(lineOutcomes(selectors, setup, lines), lines);
});

test("option checks behind a version check stay unknown, also through a test wrapper", () => {
  const selectors = [
    {
      feature: "mountOptions",
      kind: "call",
      from: "demo-lib",
      names: ["mount"],
      checks: [
        { argument: 0, fields: ["legacy"], expect: "absent", rule: demoRule("DEMO-RULE") },
      ],
    },
  ];
  const lines = [
    ["it('a', () => { if (!isOld) return; mount({ legacy: true }); });", "unknown"],
    ["it.skipIf(!isOld)('b', () => { mount({ legacy: true }); });", "unknown"],
    ["it.skipIf(!isOld)('c', () => { mount({}); });", "pass"],
    ["it('d', () => { mount({ legacy: true }); });", "violation"],
    ["it('e', () => { if (!process.env.CI) return; mount({ legacy: true }); });", "violation"],
    ["it.skipIf(process.env.CI)('f', () => { mount({ legacy: true }); });", "violation"],
  ];
  assert.deepEqual(
    lineOutcomes(
      selectors,
      "import { mount, version } from 'demo-lib'; import { it } from 'runner'; const isOld = version.startsWith('1');",
      lines,
    ),
    lines,
  );
});

test("argument contracts behind a version check stay unknown", () => {
  const selectors = [
    {
      feature: "send",
      kind: "call",
      from: "demo-lib",
      names: ["send"],
      argumentContract: {
        argument: 0,
        test: { kind: "string" },
        rule: demoRule("DEMO-RULE"),
      },
    },
  ];
  const lines = [
    ["function a() { if (!isOld) return; send(1); }", "unknown"],
    ["function b() { if (!isOld) throw new Error(); send(1); }", "unknown"],
    ["function c() { switch (version) { case '1.0.0': send(1); } }", "unknown"],
    ["function d() { if (!isOld) return; send('a'); }", "pass"],
    ["function e() { if (!flag) return; send(1); }", "violation"],
    ["function f() { switch (flag) { case true: send(1); } }", "violation"],
  ];
  assert.deepEqual(
    lineOutcomes(
      selectors,
      "import { send, version } from 'demo-lib'; const isOld = version.startsWith('1'); declare const flag: boolean;",
      lines,
    ),
    lines,
  );
});

test("a removed entry point is not reported for imports that only exist for types", () => {
  const selectors = [
    {
      feature: "removedEntry",
      kind: "import",
      from: "demo-lib/old",
      names: ["*"],
      prohibit: demoRule("DEMO-RULE"),
    },
  ];
  const lines = [
    ["import type { A } from 'demo-lib/old';", "inapplicable"],
    ["import type * as B from 'demo-lib/old';", "inapplicable"],
    ["import { type C } from 'demo-lib/old';", "inapplicable"],
    ["export type { D } from 'demo-lib/old';", "inapplicable"],
    ["export type * from 'demo-lib/old';", "inapplicable"],
    ["import { type E, f } from 'demo-lib/old'; f();", "violation"],
    ["import g, { type H } from 'demo-lib/old'; g();", "violation"],
    // The compiler also drops an import that only types use.
    [
      "import { K } from 'demo-lib/old'; const k = (x: K) => x;",
      "inapplicable",
    ],
    ["import L from 'demo-lib/old'; class M implements L {}", "inapplicable"],
    ["import { N } from 'demo-lib/old'; type O = typeof N;", "inapplicable"],
    [
      "import { P, q } from 'demo-lib/old'; const r = (x: P) => q(x);",
      "violation",
    ],
    ["import { S } from 'demo-lib/old'; class T extends S {}", "violation"],
    ["import { U } from 'demo-lib/old'; export { U };", "violation"],
    ["import {} from 'demo-lib/old';", "inapplicable"],
    ["import 'demo-lib/old';", "violation"],
    ["export * from 'demo-lib/old';", "violation"],
    ["export { i } from 'demo-lib/old';", "violation"],
    ["await import('demo-lib/old');", "violation"],
  ];
  assert.deepEqual(lineOutcomes(selectors, "", lines), lines);
});

test("a removed member that the project defines on a prototype is unknown", () => {
  const selectors = [
    {
      feature: "removedMembers",
      kind: "instance",
      from: "demo-lib",
      names: ["schema"],
      members: ["ip", "cidr", "partial"],
      prohibit: demoRule("DEMO-RULE"),
    },
  ];
  const lines = [
    ["s.ip();", "unknown"],
    ["s.cidr();", "unknown"],
    ["s.partial();", "violation"],
  ];
  assert.deepEqual(
    lineOutcomes(
      selectors,
      "import * as lib from 'demo-lib'; const s = lib.schema();",
      lines,
      `lib.Schema.prototype.ip = function () { return this; };
Object.defineProperty(lib.Schema.prototype, 'cidr', { value() { return this; } });
class Local {}
Local.prototype.partial = () => 1;`,
    ),
    lines,
  );
});

test("exclusiveKeys does not treat an empty list as an active option", () => {
  const selectors = [
    {
      feature: "findOptions",
      kind: "call",
      from: "demo-lib",
      names: ["find"],
      checks: [
        { argument: 0, fields: ["only", "omit"], expect: "exclusiveKeys", rule: demoRule("DEMO-RULE") },
      ],
    },
  ];
  const lines = [
    ["find({ only: ['a'], omit: [] });", "unknown"],
    ["find({ only: ['a'], omit: list ?? [] });", "unknown"],
    ["find({ only: ['a'], omit: [...list] });", "unknown"],
    ["find({ only: ['a'] });", "pass"],
    ["find({ only: ['a'], omit: ['b'] });", "violation"],
    ["find({ only: ['a'], omit: [...BASE] });", "violation"],
  ];
  assert.deepEqual(
    lineOutcomes(
      selectors,
      "import { find } from 'demo-lib'; const BASE = ['b']; declare const list: string[];",
      lines,
    ),
    lines,
  );
});

test("unlessTrue accepts several fields that switch a check off", () => {
  const selectors = [
    {
      feature: "transport",
      kind: "call",
      from: "demo-lib",
      names: ["create"],
      checks: [
        {
          argument: 0,
          fields: ["cloud.client"],
          expect: "present",
          when: { field: "cloud", truthy: true },
          unlessTrue: ["pool", "stream"],
          rule: demoRule("DEMO-RULE"),
        },
      ],
    },
  ];
  const lines = [
    ["create({ pool: true, cloud: {} });", "inapplicable"],
    ["create({ stream: true, cloud: {} });", "inapplicable"],
    ["create({ stream: flag, cloud: {} });", "unknown"],
    ["create({ cloud: { client: 1 } });", "pass"],
    ["create({ cloud: {} });", "violation"],
    ["create({ pool: false, cloud: {} });", "violation"],
  ];
  assert.deepEqual(
    lineOutcomes(selectors, "import { create } from 'demo-lib'; declare const flag: boolean;", lines),
    lines,
  );
});

test("notFunction with allowMissing rejects only a callback", () => {
  const selectors = [
    {
      feature: "mergeBase",
      kind: "call",
      from: "demo-lib",
      names: ["merge"],
      argumentContract: {
        argument: 0,
        test: { kind: "notFunction", allowMissing: true },
        rule: demoRule("DEMO-RULE"),
      },
    },
  ];
  const lines = [
    ["merge(() => ({}), {});", "violation"],
    ["merge(callback, {});", "violation"],
    ["merge(null, {});", "pass"],
    ["merge(undefined, {});", "pass"],
    ["merge([], {});", "pass"],
    ["merge({}, {});", "pass"],
    ["merge();", "pass"],
  ];
  assert.deepEqual(
    lineOutcomes(selectors, "import { merge } from 'demo-lib'; const callback = () => ({});", lines),
    lines,
  );
});

test("a builder chain is checked unless the project replaced the member", () => {
  const selectors = [
    {
      feature: "builder",
      kind: "instance",
      from: "demo-lib",
      names: ["Builder"],
      fluent: ["title"],
      members: ["extend"],
      argumentContract: {
        member: "extend",
        argument: 0,
        test: { kind: "prefix", prefix: "x-" },
        rule: demoRule("DEMO-RULE"),
      },
    },
  ];
  const lines = [
    ["new Builder().title('a').extend('logo').build();", "violation"],
    ["function f() { return new Builder().title('a').title('b').extend('logo'); }", "violation"],
    ["started.extend('logo');", "violation"],
    ["new Builder().title('a').extend('x-logo').build();", "pass"],
    ["new Builder().title('a').extend(key).build();", "unknown"],
    ["patched.title('a').extend('logo');", "unknown"],
  ];
  assert.deepEqual(
    lineOutcomes(
      selectors,
      "import { Builder } from 'demo-lib'; const started = new Builder().title('a'); const patched = new Builder(); patched.extend = () => patched; declare const key: string;",
      lines,
    ),
    lines,
  );
});

test("a member of a plain promise is not its result", () => {
  const selector = (more) => ({
    feature: "load",
    kind: "call",
    from: "demo-lib",
    names: ["load"],
    requireAwait: demoRule("DEMO-RULE"),
    ...more,
  });
  const lines = [
    ["load();", "violation"],
    ["load().id;", "violation"],
    ["(load() as any).user.get();", "violation"],
    ["const { id } = load();", "violation"],
    ["const { then } = load();", "pass"],
    ["const { ...rest } = load();", "pass"],
    ["const { id: a } = await load();", "pass"],
    ["(await load()).id;", "pass"],
    ["load().then((x) => x.id);", "pass"],
    ["const later = load();", "pass"],
    ["use(load());", "pass"],
  ];
  const setup = "import { load } from 'demo-lib'; declare const use: any;";
  assert.deepEqual(lineOutcomes([selector({ plainPromise: true })], setup, lines), lines);
  // Without the key, a builder may have members of its own.
  assert.deepEqual(
    lineOutcomes([selector({})], setup, [["load().id;"]]),
    [["load().id;", "pass"]],
  );
  assert.throws(() => runPack({ selectors: [{ ...selector({ plainPromise: true }), requireAwait: undefined, prohibit: demoRule("DEMO-RULE") }] }, ""));
});

test("an object that a test runner passes is followed", () => {
  const selectors = [
    {
      feature: "page",
      kind: "instance",
      from: "demo-lib",
      names: ["launch.newPage"],
      fixtures: { names: ["test", "test.only"], field: "page" },
      members: ["gone", "old.*"],
      prohibit: demoRule("DEMO-RULE"),
    },
  ];
  const lines = [
    ["async function z() { const p = await (await launch()).newPage(); p.gone(); }", "violation"],
    ["test('a', async ({ page }) => { await page.gone(); });", "violation"],
    ["test.only('b', async ({ page: p }) => { p.old.read(); });", "violation"],
    ["test('c', async (all) => { all.page.gone(); });", "violation"],
    ["test('d', async ({ page: { old } }) => { old.read(); });", "violation"],
    ["test('e', async ({ page }) => { page.fine(); });"],
    ["test('f', async ({ page = other }) => { page.gone(); });"],
    ["test('g', async ({ other: page }) => { page.gone(); });"],
    ["test('h', async (all, { page }) => { page.gone(); });"],
    ["mine('i', async ({ page }) => { page.gone(); });"],
    ["test.skip('j', async ({ page }) => { page.gone(); });"],
    ["test('k', async ({ page }) => { page.frame().gone(); });"],
  ];
  assert.deepEqual(
    lineOutcomes(
      selectors,
      "import { launch, test } from 'demo-lib'; const mine = test.extend({ page: 1 }); declare const other: any;",
      lines,
    ),
    lines,
  );
  assert.throws(() =>
    runPack({ selectors: [{ ...selectors[0], callback: { param: 0 } }] }, ""),
  );
});

test("a required module is found by its plain and by its default names", () => {
  const rule = (feature, kind, names, more = {}) => ({
    feature,
    kind,
    from: "demo-lib",
    names,
    prohibit: demoRule("DEMO-RULE-" + feature.toUpperCase()),
    ...more,
  });
  const selectors = [
    rule("plain", "call", ["old"]),
    rule("both", "call", ["both", "default.both"]),
    rule("only", "call", ["default.only"]),
    rule("itself", "new", ["default"]),
    rule("made", "new", ["Client"]),
    rule("member", "instance", ["Client"], { members: ["gone"] }),
  ];
  const lines = [
    ["lib.old();", "violation"],
    ["lib.both();", "violation"],
    ["lib.only();", "violation"],
    ["again.old();", "violation"],
    ["new lib();", "violation"],
    ["new lib.Client().gone();", "violation", "violation"],
    ["require('demo-lib').old();", "violation"],
    ["lib.fine();"],
    ["changed.old();"],
    ["local.old();"],
  ];
  assert.deepEqual(
    lineOutcomes(
      selectors,
      "const lib = require('demo-lib'); const again = lib; let changed = require('demo-lib'); const local = require('./local');",
      lines,
    ),
    lines,
  );
  // A default import has no named members, and a namespace no default ones.
  const imported = runPack(
    { selectors },
    "import lib from 'demo-lib'; import * as ns from 'demo-lib'; lib.old(); ns.only();",
  );
  assert.deepEqual(imported.evaluations, []);
});

test("a call in a branch is decided unless the condition is about the call", () => {
  const selectors = [
    {
      feature: "verify",
      kind: "call",
      from: "demo-lib",
      names: ["verify"],
      argumentContract: {
        argument: 0,
        test: { kind: "present" },
        rule: demoRule("DEMO-RULE"),
      },
    },
    {
      feature: "verifyMode",
      kind: "call",
      from: "demo-lib",
      names: ["verify"],
      checks: [
        { argument: 1, fields: ["mode"], expect: "present", rule: demoRule("DEMO-MODE") },
      ],
    },
  ];
  const lines = [
    ["function a(user) { if (!user) throw verify(); }", "violation"],
    ["function b(user) { return user ? user : verify(); }", "violation"],
    ["function c(user) { user.id === 1 && verify(); }", "violation"],
    ["function d(user) { if (user) { return 1; } else { verify(); } }", "violation"],
    ["function e(user) { if (user) verify(key, { mode: 1 }); }", "pass"],
    ["if (off) verify();", "unknown"],
    ["if (typeof window === 'undefined') verify();", "unknown"],
    ["if (process.env.OLD) verify();", "unknown"],
    ["if (verify) verify();", "unknown"],
    ["if (version.startsWith('2')) verify();", "unknown"],
    ["if (old) verify();", "unknown"],
  ];
  const outcomes = (rule, code) =>
    runPack({ selectors }, code)
      .evaluations.filter((e) => e.rule === rule)
      .map((e) => e.outcome);
  const head =
    "import { verify, version } from 'demo-lib'; const off = false; const old = version === '1'; declare const key: string; ";
  for (const [line, expected] of lines)
    assert.deepEqual(outcomes("DEMO-RULE", head + line), [expected], line);
  // The condition decides about the checked value.
  for (const [line, expected] of [
    ["function f(user, o = {}) { if (user) verify(key, {}); }", "violation"],
    ["function f(mode) { const o = { mode }; if (mode) verify(key, o); }", "unknown"],
  ])
    assert.deepEqual(outcomes("DEMO-MODE", head + line), [expected], line);
});

test("a member that only fails after another step needs that step in the chain", () => {
  const selectors = [
    {
      feature: "locked",
      kind: "instance",
      from: "demo-lib",
      names: ["Builder"],
      fluent: ["title", "lock"],
      fluentIncludes: ["lock"],
      members: ["add"],
      prohibit: demoRule("DEMO-RULE"),
    },
  ];
  const lines = [
    ["new Builder().lock().add();", "violation"],
    ["new Builder().title('a').lock().title('b').add();", "violation"],
    ["locked.add();", "violation"],
  ];
  const head =
    "import { Builder } from 'demo-lib'; const locked = new Builder().lock(); const open = new Builder().title('a');";
  assert.deepEqual(lineOutcomes(selectors, head, lines), lines);
  // Without the step, or with one that may return something else, nothing is said.
  const silent = runPack(
    { selectors },
    head + " new Builder().add(); open.add(); open.other().add(); new Builder().lock().other().add();",
  );
  assert.deepEqual(silent.evaluations, []);
  // The step must be one that the chain follows.
  assert.throws(() =>
    runPack({ selectors: [{ ...selectors[0], fluentIncludes: ["other"] }] }, head),
  );
});

test("a removed member is followed through a forked instance and a driver package", () => {
  const selectors = [
    {
      feature: "removedSave",
      kind: "instance",
      from: ["demo-lib", "demo-driver"],
      names: ["Orm.init", "Orm"],
      fluent: ["em.fork"],
      members: ["em.save", "save"],
      prohibit: demoRule("DEMO-RULE"),
    },
  ];
  const outcomes = (extra, expected) => {
    const lines = [
      ["db.em.fork().save(1);", expected],
      ["em.save(1);", expected],
      ["driver.em.save(1);", expected],
    ];
    assert.deepEqual(
      lineOutcomes(
        selectors,
        "import * as lib from 'demo-lib'; import { Orm } from 'demo-driver'; const db = await lib.Orm.init({}); const em = db.em.fork(); const driver = new Orm({});",
        lines,
        extra,
      ),
      lines,
      extra,
    );
  };
  outcomes("class Local { save() {} } class Child extends Local { save() {} }", "violation");
  outcomes("class Custom extends lib.Manager { save() {} }", "unknown");
  outcomes("lib.Manager.prototype.save = () => 1;", "unknown");
});

test("a string argument and list items reject a value of another kind", () => {
  const selectors = [
    {
      feature: "bundle",
      kind: "call",
      from: "demo-lib",
      names: ["addBundle"],
      argumentContract: {
        argument: 1,
        test: { kind: "string" },
        rule: demoRule("DEMO-RULE"),
      },
    },
    {
      feature: "prefix",
      kind: "call",
      from: "demo-lib",
      names: ["resolvePrefix"],
      checks: [
        {
          argument: 0,
          fields: ["prefix"],
          expect: "anyOf",
          anyOf: ["array", "nonEmptyString"],
          itemExpect: ["nonEmptyString"],
          allowMissing: true,
          rule: demoRule("DEMO-RULE-2"),
        },
      ],
    },
  ];
  const lines = [
    ["addBundle('en.translation', { a: 'b' });", "violation"],
    ["addBundle('en.translation', resources);", "violation"],
    ["addBundle('en');", "violation"],
    ["addBundle('en', 'translation', { a: 'b' });", "pass"],
    ["addBundle('en', input, { a: 'b' });", "unknown"],
    ["resolvePrefix({ prefix: ['', 'APP_'] });", "violation"],
    ["resolvePrefix({ prefix: '' });", "violation"],
    ["resolvePrefix({ prefix: ['APP_'] });", "pass"],
    ["resolvePrefix({});", "pass"],
    ["resolvePrefix({ prefix: ['APP_', input] });", "unknown"],
  ];
  assert.deepEqual(
    lineOutcomes(
      selectors,
      "import { addBundle, resolvePrefix } from 'demo-lib'; const resources = { a: 'b' }; declare const input: any;",
      lines,
    ),
    lines,
  );
});

test("code inside an assertion that expects an error stays unknown", () => {
  const selectors = [
    {
      feature: "prefixed",
      kind: "call",
      from: "demo-lib",
      names: ["extend"],
      argumentContract: {
        argument: 0,
        test: { kind: "prefix", prefix: "x-" },
        rule: demoRule("DEMO-RULE"),
      },
    },
  ];
  const lines = [
    ["expect(() => extend('logo')).toThrow();", "unknown"],
    ["expect(() => { extend('logo'); }).toThrowError('prefix');", "unknown"],
    ["assert.throws(() => extend('logo'));", "unknown"],
    ["it.fails('rejects', () => { extend('logo'); });", "unknown"],
    ["expect(() => extend('logo')).not.toThrow();", "violation"],
    ["it('works', () => { extend('logo'); });", "violation"],
    ["extend('logo');", "violation"],
  ];
  assert.deepEqual(
    lineOutcomes(selectors, "import { extend } from 'demo-lib';", lines),
    lines,
  );
});

test("a member or a package that a test replaces is unknown", () => {
  const selectors = [
    {
      feature: "sign",
      kind: "instance",
      from: "demo-lib",
      names: ["Signer"],
      members: ["sign", "verify"],
      argumentContract: {
        argument: 0,
        test: { kind: "string" },
        rule: demoRule("DEMO-RULE"),
      },
    },
  ];
  const run = (replacement, sign, verify = sign) => {
    const lines = [
      ["signer.sign(1);", sign],
      ["signer.verify(1);", verify],
    ];
    assert.deepEqual(
      lineOutcomes(
        selectors,
        "import { Signer } from 'demo-lib'; const signer = new Signer();",
        lines,
        replacement,
      ),
      lines,
      replacement,
    );
  };
  run("mock.method(signer, 'sign', () => 'x');", "unknown", "violation");
  run("vi.spyOn(signer, 'sign').mockReturnValue('x');", "unknown", "violation");
  run("sinon.stub(Signer.prototype, 'sign');", "unknown");
  run("vi.mock('demo-lib');", "unknown");
  run("jest.mock('demo-lib', () => ({ Signer: Fake }));", "unknown");
  run("vi.mock('other-lib');", "violation");
  run("describe('demo-lib', () => {});", "violation");
  run("log('sign', signer);", "violation");
});

test("a member the project replaces on an instance or a subclass is unknown", () => {
  const selector = {
    feature: "find",
    kind: "instance",
    from: "demo-lib",
    names: ["Orm"],
    fluent: ["em.fork"],
    members: ["find", "save"],
  };
  const selectors = [
    {
      ...selector,
      argumentContract: {
        member: "find",
        argument: 0,
        test: { kind: "string" },
        rule: demoRule("DEMO-RULE"),
      },
    },
    {
      ...selector,
      feature: "removedSave",
      members: ["save"],
      prohibit: demoRule("DEMO-RULE-2"),
    },
  ];
  const run = (extra, find, save) => {
    const lines = [
      ["em.find(1);", find],
      ["em.save(1);", save],
    ];
    assert.deepEqual(
      lineOutcomes(
        selectors,
        "import { Orm, Manager } from 'demo-lib'; const em = new Orm().em.fork();",
        lines,
        extra,
      ),
      lines,
      extra,
    );
  };
  run("", "violation", "violation");
  run("class Custom extends Manager { find() {} }", "unknown", "violation");
  run("em.save = () => 1;", "unknown", "unknown");
});

test("a test of an object between the instance and the removed member is a guard", () => {
  const selectors = [
    {
      feature: "removedNamespace",
      kind: "instance",
      from: "demo-lib",
      names: ["Client"],
      members: ["legacy.create", "legacy.items.list"],
      prohibit: demoRule("DEMO-RULE"),
    },
  ];
  const lines = [
    ["if (client.legacy) client.legacy.create();", "unknown"],
    ["if ('legacy' in client) { client.legacy.create(); }", "unknown"],
    ["client.legacy && client.legacy.items.list();", "unknown"],
    ["if (client.legacy.items) client.legacy.items.list();", "unknown"],
    [
      "function a() { if (!client.legacy) return; client.legacy.create(); }",
      "unknown",
    ],
    ["client.legacy?.create();", "inapplicable"],
    ["client.legacy.create();", "violation"],
    ["if (client) client.legacy.create();", "violation"],
    ["if (client.current) client.legacy.create();", "violation"],
    ["if (other.legacy) client.legacy.create();", "violation"],
  ];
  assert.deepEqual(
    lineOutcomes(
      selectors,
      "import { Client } from 'demo-lib'; const client = new Client(), other = new Client();",
      lines,
    ),
    lines,
  );
});

test("a literal that other code may fill or keep is not judged by its first value", () => {
  const selectors = [
    {
      feature: "start",
      kind: "call",
      from: "demo-lib",
      names: ["start"],
      argumentContract: {
        argument: 0,
        test: { kind: "array", nonEmpty: true },
        rule: demoRule("DEMO-RULE"),
      },
    },
  ];
  const run = (code, outcome) => {
    const report = runPack(
      { selectors },
      "import { start } from 'demo-lib'; import { registry, Registry } from './local';\n" +
        code,
    );
    assert.deepEqual(
      report.evaluations.map((e) => e.outcome),
      [outcome],
      code,
    );
  };
  for (const fill of [
    "list.push.apply(list, more);",
    "list.push.call(list, 1);",
    "Array.prototype.push.apply(list, more);",
    "registry.collect(list);",
    "registry.collect({ list });",
    "registry.collect([list]);",
    "new Registry(list);",
    "registry.list = list; registry.fill();",
    "const alias = list; registry.collect(alias);",
    "const box = { list }; registry.collect(box);",
    "function pass(x) { registry.collect(x); } pass(list);",
    "const tools = { add(x) { x.push(1); } }; tools.add(list);",
    "class Filler { constructor(x) { x.push(1); } } new Filler(list);",
    "class Holder { constructor(x) { this.x = x; } } new Holder(list).fill();",
    "function apply(fn, x) { fn(x); } apply(registry.collect, list);",
    "export function apply(fn) { fn(list); }",
  ])
    run("const list = [];\n" + fill + "\nstart(list);", "unknown");
  for (const [name, fill] of [
    ["nothing", ""],
    ["log", "console.log(list);"],
    ["copy", "const size = new Set(list).size, text = JSON.stringify(list);"],
    ["spread", "registry.collect([...list]);"],
    ["other", "const rest = []; registry.collect(rest);"],
    ["reader", "function count(x) { return x.length; } count(list);"],
    ["export", "module.exports.list = list;"],
    ["callback", "function apply(fn, x) { fn(x); } apply((x) => x.length, list);"],
  ])
    run("const list = [];\n" + fill + "\nstart(list);", "violation", name);
  // A later call cannot change what the package already received.
  run("const list = [];\nstart(list);\nregistry.collect(list);", "violation");
  run(
    "function a() { const list = []; start(list); registry.collect(list); }",
    "violation",
  );
  // Neither can the package itself, inside another call or a function.
  run("const list = [];\nregistry.use(start(list));", "violation");
  run("const list = [];\nexport const a = () => start(list);", "violation");
  // Another function can run first.
  run(
    "const list = [];\nfunction a() { start(list); }\nfunction b() { registry.collect(list); }",
    "unknown",
  );
  run(
    "const list = [];\nfunction a() { start(list); }\nfunction b() { list.push(1); }",
    "unknown",
  );
  run(
    "const list = [];\nfor (const x of [1, 2]) { start(list); registry.collect(list); }",
    "unknown",
  );
});

test("a path alias of the project makes a removed entry point unknown", () => {
  const selectors = [
    {
      feature: "removedEntry",
      kind: "import",
      from: ["demo-lib/old", "demo-lib/gone"],
      names: ["*"],
      prohibit: demoRule("DEMO-RULE"),
    },
  ];
  const run = (files) =>
    runPack(
      { selectors },
      "import { a } from 'demo-lib/old'; a();",
      "demo-lib",
      "index.ts",
      files,
    ).evaluations.map((e) => e.outcome);
  const paths = (value) => ({
    "tsconfig.json": JSON.stringify({ compilerOptions: { paths: value } }),
  });
  assert.deepEqual(run({}), ["violation"]);
  assert.deepEqual(
    run({
      ...paths({ "demo-lib/old": ["./old.ts"] }),
      "old.ts": "export const a = () => 1;",
    }),
    ["unknown"],
  );
  assert.deepEqual(run(paths({ "demo-lib/*": ["./generated/*"] })), [
    "unknown",
  ]);
  assert.deepEqual(run(paths({ "demo-lib/gone": ["./gone.ts"] })), [
    "violation",
  ]);
  assert.deepEqual(run(paths({ "@/*": ["./src/*"], "*": ["./types/*"] })), [
    "violation",
  ]);
  assert.deepEqual(
    run({
      "bundler.config.mjs":
        "export default { alias: { 'demo-lib/old': './old.js' } };",
    }),
    ["unknown"],
  );
  assert.deepEqual(
    run({
      "bundler.config.mjs":
        "export default { alias: [{ find: 'demo-lib/old', replacement: './old.js' }] };",
    }),
    ["unknown"],
  );
});

test("many imports of one entry point stay within the default budget", () => {
  const files = {};
  for (let i = 0; i < 60; i++)
    files[`part${i}.ts`] =
      `import { a } from 'demo-lib/old'; a([${"0,".repeat(2000)}]);`;
  const report = runPack(
    {
      selectors: [
        {
          feature: "removedEntry",
          kind: "import",
          from: "demo-lib/old",
          names: ["*"],
          prohibit: demoRule("DEMO-RULE"),
        },
      ],
    },
    "export {};",
    "demo-lib",
    "index.ts",
    files,
  );
  assert.equal(report.findings.length, 60);
});

test("compiler settings that keep type imports make a removed entry point certain", () => {
  const selectors = [
    {
      feature: "removedEntry",
      kind: "import",
      from: "demo-lib/old",
      names: ["*"],
      prohibit: demoRule("DEMO-RULE"),
    },
  ];
  const run = (files, name = "index.ts") =>
    runPack(
      { selectors },
      "import { A } from 'demo-lib/old'; export const f = (a: A) => a;",
      "demo-lib",
      name,
      files,
    ).evaluations.map((e) => e.outcome);
  const config = (compilerOptions, extra = {}) =>
    JSON.stringify({ compilerOptions, ...extra });
  assert.deepEqual(run({}), ["inapplicable"]);
  assert.deepEqual(
    run({ "tsconfig.json": config({ verbatimModuleSyntax: true }) }),
    ["violation"],
  );
  assert.deepEqual(
    run({ "tsconfig.json": config({ verbatimModuleSyntax: false }) }),
    ["inapplicable"],
  );
  // tsc keeps the import for decorator metadata, esbuild removes it.
  assert.deepEqual(
    runPack(
      { selectors },
      "import { A } from 'demo-lib/old'; declare const dec: any; class B { @dec m(a: A) {} }",
      "demo-lib",
      "index.ts",
      {
        "tsconfig.json": config({
          experimentalDecorators: true,
          emitDecoratorMetadata: true,
        }),
      },
    ).evaluations.map((e) => e.outcome),
    ["unknown"],
  );
  assert.deepEqual(
    run({ "tsconfig.json": config({}, { extends: "shared-config" }) }),
    ["unknown"],
  );
  assert.deepEqual(
    run({
      "tsconfig.json": config({}),
      "tsconfig.app.json": config({ verbatimModuleSyntax: true }),
    }),
    ["unknown"],
  );
});

test("a mocked module of the rule is unknown, also when it is not the package name", () => {
  const selectors = [
    {
      feature: "virtual",
      kind: "call",
      from: "demo-lib:content",
      names: ["read"],
      argumentContract: {
        argument: 0,
        test: { kind: "present" },
        rule: demoRule("DEMO-RULE"),
      },
    },
    {
      feature: "other",
      kind: "call",
      from: "demo-lib:assets",
      names: ["image"],
      argumentContract: {
        argument: 0,
        test: { kind: "present" },
        rule: demoRule("DEMO-RULE-2"),
      },
    },
  ];
  const run = (mock, read, image) => {
    const lines = [
      ["read();", read],
      ["image();", image],
    ];
    assert.deepEqual(
      lineOutcomes(
        selectors,
        "import { read } from 'demo-lib:content'; import { image } from 'demo-lib:assets';",
        lines,
        mock,
      ),
      lines,
      mock,
    );
  };
  run("", "violation", "violation");
  run(
    "vi.mock('demo-lib:content', () => ({ read: () => [] }));",
    "unknown",
    "violation",
  );
  run("vi.mock('demo-lib:assets');", "violation", "unknown");
});

test("a callback belongs to the object that receives it, not to its members or other callbacks", () => {
  const selectors = [
    {
      feature: "events",
      kind: "instance",
      from: "demo-lib",
      names: ["Server"],
      members: ["emit"],
      callback: { methods: ["on", "main.on"], param: 0 },
      prohibit: demoRule("DEMO-RULE"),
    },
  ];
  const lines = [
    ["io.on('open', (socket) => socket.emit('x'));", "violation"],
    ["io.main.on('open', (socket) => socket.emit('x'));", "violation"],
    ["io.engine.on('open', (raw) => raw.emit('x'));"],
    [
      "io.on('open', (socket) => { socket.on('data', (data) => data.emit('x')); });",
    ],
  ];
  assert.deepEqual(
    lineOutcomes(
      selectors,
      "import { Server } from 'demo-lib'; const io = new Server();",
      lines,
    ),
    lines,
  );
});

test("a removed function that the project adds or calls optionally is not a violation", () => {
  const selectors = [
    {
      feature: "removedFunction",
      kind: "call",
      from: "demo-lib",
      names: ["default.old", "default.gone", "default.lost"],
      prohibit: demoRule("DEMO-RULE"),
    },
  ];
  const lines = [
    ["Lib.old();", "unknown"],
    ["Lib.gone();", "unknown"],
    ["Lib.lost?.();", "inapplicable"],
    ["Lib.lost();", "violation"],
  ];
  assert.deepEqual(
    lineOutcomes(
      selectors,
      "import Lib from 'demo-lib';",
      lines,
      "Lib.old = () => 1; Object.assign(Lib, { gone() {} }); const local = {}; local.lost = () => 1;",
    ),
    lines,
  );
});

test("a test that checks the error in a callback or a catch block expects the failure", () => {
  const selectors = [
    {
      feature: "prefixed",
      kind: "call",
      from: "demo-lib",
      names: ["extend"],
      argumentContract: {
        argument: 0,
        test: { kind: "prefix", prefix: "x-" },
        rule: demoRule("DEMO-RULE"),
      },
    },
  ];
  const lines = [
    ["extend('a', (error) => expect(error).toBeInstanceOf(Error));", "unknown"],
    ["extend('a', (error) => { assert.ok(error); });", "unknown"],
    ["extend('a', (error) => { expect(error).not.toBeNull(); });", "unknown"],
    [
      "extend('a', (error) => { expect(error.message).toMatch('x-'); });",
      "unknown",
    ],
    [
      "try { extend('a'); } catch (error) { expect(error).toBeDefined(); }",
      "unknown",
    ],
    ["extend('a', (error) => { expect(error).toBeNull(); });", "violation"],
    ["extend('a', (error) => { assert.ifError(error); });", "violation"],
    ["extend('a', (error) => { log(error); });", "violation"],
    ["try { extend('a'); } catch (error) { log(error); }", "violation"],
  ];
  assert.deepEqual(
    lineOutcomes(
      selectors,
      "import { extend } from 'demo-lib'; declare const log: any, expect: any, assert: any;",
      lines,
    ),
    lines,
  );
});
