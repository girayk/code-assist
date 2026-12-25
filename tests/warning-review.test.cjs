// Forms from public projects that got a wrong warning, and the right ones next to them.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parsePack } = require("../.build/pack");
const { analyze } = require("../.build/engine");

const SRC = "https://example.com/demo/source.js#L1";
const rule = (id, extra = {}) => ({
  id,
  source: SRC,
  fix: "Fix it.",
  ...extra,
});
function make(definition, version = "2.4.0") {
  return parsePack({
    format: 1,
    type: "library",
    name: "demo-lib",
    dependency: "demo-lib",
    version,
    requires: {},
    evidence: [SRC],
    ...definition,
  });
}
function run(pack, code, version = pack.version, file = "index.ts") {
  return analyze(
    {
      "package.json": JSON.stringify({
        name: "app",
        dependencies: { "demo-lib": version },
      }),
      "package-lock.json": JSON.stringify({
        lockfileVersion: 3,
        packages: {
          "": { dependencies: { "demo-lib": version } },
          "node_modules/demo-lib": { version },
        },
      }),
      [file]: code,
    },
    [pack],
  );
}

const old = (extra) =>
  make({
    selectors: [
      {
        feature: "old",
        kind: "call",
        from: "demo-lib",
        names: ["old"],
        prohibit: rule("DEMO-001", { since: "2.3.0", ...extra }),
      },
    ],
  });
test("a rule with `since` says nothing for an older release", () => {
  const code = "import { old } from 'demo-lib'; old();";
  const at = (version) => {
    const report = run(old(), code, version);
    return [
      report.findings.map((f) => !!f.advisory),
      report.evaluations.map((e) => e.outcome),
    ];
  };
  assert.deepEqual(at("2.4.0"), [[false], ["violation"]]);
  assert.deepEqual(at("2.3.0"), [[true], ["violation"]]);
  assert.deepEqual(at("2.2.9"), [[], ["inapplicable"]]);
  assert.deepEqual(at("2.3.0-beta.1"), [[], ["inapplicable"]]);
  assert.deepEqual(run(old(), code, "2.2.9").bindings[0].inapplicableRules, [
    "DEMO-001",
  ]);
});
test("`typesOnlySince`: from that release on JavaScript is not checked", () => {
  const pack = old({ since: undefined, typesOnlySince: "2.3.0" });
  const code = "import { old } from 'demo-lib'; old();";
  const at = (version, file) =>
    run(pack, code, version, file).evaluations.map((e) => e.outcome);
  assert.deepEqual(at("2.4.0", "index.js"), ["inapplicable"]);
  assert.deepEqual(at("2.3.0", "index.mjs"), ["inapplicable"]);
  assert.deepEqual(at("2.2.9", "index.js"), ["violation"]);
  assert.deepEqual(at("2.4.0", "index.ts"), ["violation"]);
  assert.deepEqual(run(pack, code, "2.4.0", "index.jsx").findings, []);
});
test("`since` must be an exact version that the evidence covers", () => {
  assert.throws(() => old({ since: "2.5.0" }), /starts after its evidence/);
  assert.throws(() => old({ evidenceVersion: "2.2.0" }), /starts after/);
  assert.throws(() => old({ since: "2.3" }));
});

const sql = (options) =>
  make({
    selectors: [
      {
        feature: "raw",
        kind: "call",
        from: "demo-lib",
        names: ["raw"],
        argumentContract: {
          argument: 0,
          test: { kind: "noInterpolatedString", ...options },
          rule: rule("DEMO-SQL"),
        },
      },
    ],
  });
// A call with one argument per line. The result has one outcome per line.
function sqlOutcomes(lines, options = { sqlValues: true }) {
  const head = [
    "import { raw } from 'demo-lib';",
    "const TABLES = ['a', 'b'];",
    "const where = `name = '${input()}'`;",
    "const cols = ids.map((x, i) => `$${i + 1}`);",
    "const id = input();",
    'const tbl = (name: string) => `"${schema}"."${name}"`;',
    "const lit = (v: string) => `'${v}'`;",
    "const now = Math.floor(Date.now() / 1000);",
    "const rows = ids.map((x) => `('${x}')`).join(',');",
    "const quoted = (list: string[]) => `(${list.map((x) => `'${x}'`).join()})`;",
    "const own = (list: string[]) => `(${list.map((x) => `'${x}'`).join()})`;",
    "own(TABLES); own(['c']);",
    "function literal(v: unknown) { if (v === null) return 'NULL'; return `'${v}'`; }",
    "declare const n: number[]; declare const p: { ids: readonly number[]; names: string[] };",
    "import { ZONE, env } from 'elsewhere';",
    "const DAY = 24 * 60 * 60;",
    "function typed(v: unknown): string { if (!v) return 'NULL'; if (v === 1) return String(v); return `'${v}'`; }",
    "const safe = (v: string) => { if (!v) throw new Error(); return v.trim(); };",
    "const text = (v: string) => { const k = safe(v); return `'${k.replaceAll('a', 'b')}'`; };",
    "const PAIRS = [['a', 'b'], ['c', 'd']];",
  ];
  const report = run(
    sql(options),
    [...head, ...lines.map((x) => "raw(" + x + ");")].join("\n"),
  );
  return lines.map((_, i) => {
    const at = report.evaluations.filter((e) => e.line === head.length + 1 + i);
    assert.equal(at.length, 1, lines[i]);
    return at[0].outcome;
  });
}
const every = (outcome, lines, options) =>
  assert.deepEqual(
    sqlOutcomes(lines, options).map((o, i) => [lines[i], o]),
    lines.map((x) => [x, outcome]),
  );
test("sqlValues: a value in the SQL text is reported", () => {
  every("violation", [
    "`SELECT * FROM t WHERE id = ${id}`",
    "`SELECT * FROM t WHERE id=${user.id}`",
    "`SELECT * FROM t WHERE name = '${user.name}'`",
    "`SELECT * FROM t WHERE name LIKE '%${q}%'`",
    "`SELECT * FROM t WHERE a > ${Number(q)} AND b = $1`",
    "`SELECT * FROM t LIMIT ${size} OFFSET ${from}`",
    "`SELECT * FROM t WHERE id IN ('${ids.join(\"','\")}')`",
    "`SELECT now() - INTERVAL '${days} days'`",
    "'SELECT * FROM t WHERE id = ' + id",
    '"SELECT * FROM t WHERE name = \'" + id + "\'"',
    "`SELECT * FROM t WHERE ${where}`",
    "`SELECT * FROM t WHERE a ${on ? `= '${id}'` : ''}`",
    "`INSERT INTO t VALUES ${rows.map((r) => `('${r.a}')`).join(', ')}`",
    "`SELECT ${lit(id)}`",
    "`NOTIFY events, '${JSON.stringify(data)}'`",
    "`DROP TABLE a; DELETE FROM t WHERE id = ${id}`",
    "`SELECT 'it''s' FROM t WHERE id = ${id}`",
    "`SELECT * FROM t WHERE id = ${literal(id)}`",
    "`SELECT * FROM t WHERE id = ${typed(id)}`",
    "`SELECT * FROM t WHERE a > ${DAY * id}`",
    "`SELECT * FROM t WHERE a = ${text(id)}`",
    "`SELECT * FROM t WHERE a = '${ids.slice(1)}'`",
    "`SELECT * FROM t WHERE a = '${env.NAME}'`",
    "`SELECT ${ids.map(([k]) => `'${k}'`).join()}`",
    "`SELECT * FROM t WHERE a IN ${quoted(ids)}`",
    "`SELECT * FROM t WHERE a IN ${quoted([...TABLES, id])}`",
    "`INSERT INTO t VALUES ${rows}`",
    "`INSERT INTO t (a, b, c) VALUES ('a', ${now}, 'b')`",
    "`SELECT * FROM t WHERE id = ANY(ARRAY[${n.join(',')}])`",
    "`(${p.ids.join(',')})`",
    "`INSERT INTO t VALUES ${Array.from({ length: 2 }, (_, i) => `('${i}')`).join(',')}`",
    "`-- it's a note\nSELECT * FROM t WHERE id = ${id}`".replace("\n", "\\n"),
  ]);
});
test("sqlValues: placeholders and fixed parts pass", () => {
  every("pass", [
    "`UPDATE t SET a = $${n} WHERE id = :${key}`",
    "`SELECT '${1}'`",
    "`SELECT * FROM t WHERE id IN (${cols.join(', ')})`",
    "`SELECT * FROM t WHERE a > ${DAY}`",
    "`SELECT * FROM t WHERE a = ${text('c')}`",
    "`SELECT * FROM t WHERE a = '${ZONE}'`",
    "`SELECT ${PAIRS.map(([k, v]) => `'${k}', a.${v}`).join()}`",
    "`SELECT * FROM t WHERE a IN ${quoted(TABLES)}`",
    "`SELECT * FROM t WHERE a IN ${quoted([...TABLES, 'z'])}`",
    "`SELECT 1; ${TABLES.map((t) => `SELECT '${t}'`).join('; ')}`",
  ]);
});
// No parameter can stand for a name, but the name can still come from a request.
test("sqlValues: an open name or statement without parameters stays open", () => {
  every("unknown", [
    "`SELECT * FROM ${table} WHERE id = $1`",
    '`SELECT * FROM "${table}" WHERE id = $1`',
    "'SELECT * FROM `' + table + '` WHERE id = ?'",
    "`SELECT * FROM ${schema}.users`",
    "`SELECT * FROM tenant_${id}.users`",
    "`SELECT * FROM ${tbl('users')} WHERE id = ?`",
    "`INSERT INTO ${table} (a) VALUES ($1)`",
    "`UPDATE ${table} SET a = $${n}`",
    "`SELECT * FROM t ORDER BY ${column}`",
    "`CREATE SCHEMA IF NOT EXISTS ${schema}`",
    "`DROP DATABASE ${name}`",
    "`TRUNCATE ${names} CASCADE`",
    "`SET search_path TO ${schema}`",
    "`ALTER TABLE t ALTER COLUMN c SET DEFAULT ${id}`",
    "`SELECT a::${type} FROM t`",
    "`SELECT * FROM t /* ${note} */`",
    "`SELECT * FROM t -- ${note}`",
    "`DO $$ BEGIN PERFORM 1 WHERE 1 = ${id}; END $$`",
  ]);
});
test("sqlValues: what the text does not tell stays open", () => {
  every("unknown", [
    "`SELECT * FROM t WHERE ${conditions}`",
    "`SELECT ${columns} FROM t`",
    "`SELECT * FROM t WHERE id IN (${list})`",
    "`SELECT * FROM t WHERE id IN (${p.names.join(', ')})`",
    "`INSERT INTO t (a, ${id}) VALUES (${list}, 1)`",
    "`SELECT * FROM t WHERE id = ${quote(id)}`",
    "`CREATE USER a PASSWORD '${secret}'`",
    "`EXPLAIN ${query}`",
    "`${a}${b}`",
    "query",
  ]);
});
test("sqlValues: the fields of an object are read one by one", () => {
  const options = { sqlValues: true, allowObject: true };
  every(
    "violation",
    [
      "{ text: `SELECT * FROM t WHERE id = ${id}` }",
      "{ name: `a ${id}`, text: `SELECT * FROM t WHERE id = '${id}'` }",
    ],
    options,
  );
  every(
    "pass",
    ["{ text: `SELECT * FROM t WHERE a = $${n}`, values: [id] }"],
    options,
  );
  every(
    "unknown",
    [
      "{ name: `load ${id}`, text: 'SELECT 1' }",
      "{ text: `SELECT * FROM ${table}`, values: [id] }",
    ],
    options,
  );
});
test("sqlValues: a parameter that only gets fixed lists is fixed", () => {
  const at = (code) =>
    run(
      sql({ sqlValues: true }),
      "import { raw } from 'demo-lib';\n" + code,
    ).evaluations.map((e) => e.outcome);
  const oneOf =
    "function oneOf(list) { return raw(`a IN (${list.map((x) => `'${x}'`).join(',')})`); }\n";
  assert.deepEqual(at(oneOf + "oneOf(['a']); oneOf(['b', 'c']);"), ["pass"]);
  assert.deepEqual(at(oneOf + "oneOf(['a']); oneOf(input());"), ["violation"]);
  const shared = (list) =>
    at(
      "import { column } from 'other'; const L = ['a']" +
        list +
        "; column({ enum: L });\n" +
        oneOf +
        "oneOf(L);",
    );
  assert.deepEqual(shared(" as const"), ["pass"]);
  assert.deepEqual(shared(""), ["violation"]);
  assert.deepEqual(at(oneOf + "oneOf(['a']); run(oneOf);"), ["violation"]);
  assert.deepEqual(at("export " + oneOf + "oneOf(['a']);"), ["violation"]);
  // In a whole query the value can be bound, also when the callers fix it.
  const count =
    "const count = (m) => raw(`SELECT 1 FROM t WHERE m = '${m}'`);\n";
  assert.deepEqual(at(count + "count('a'); count('b');"), ["violation"]);
});
test("sqlValues: a parameter that only takes given texts is fixed", () => {
  const at = (type) =>
    run(
      sql({ sqlValues: true }),
      "import { raw } from 'demo-lib';\ntype Key = 'a' | 'b';\n" +
        `export const read = (key: ${type}) => raw(\`setting('\${key}')\`);`,
    ).evaluations.map((e) => e.outcome);
  assert.deepEqual(at("Key"), ["pass"]);
  assert.deepEqual(at("'a'"), ["pass"]);
  assert.deepEqual(at("string"), ["violation"]);
  assert.deepEqual(at("Key | number"), ["violation"]);
});
test("sqlValues: everyStatement also reads statements like CREATE USER", () => {
  const options = { sqlValues: "everyStatement" };
  every("violation", ["`CREATE USER '${id}' IDENTIFIED BY 'a'`"], options);
  every("unknown", ["`CREATE DATABASE ${id}`"], options);
  every("pass", ["`DROP TABLE a`"], options);
});
test("notInside: a call in an argument of the named function is left alone", () => {
  const pack = sql({ sqlValues: true });
  pack.selectors[0].argumentContract.notInside = [
    { from: "demo-lib/schema", name: "check" },
  ];
  const at = (code) =>
    run(
      parsePack(pack),
      "import { raw } from 'demo-lib';\nimport { check } from 'demo-lib/schema';\n" +
        code,
    ).evaluations.map((e) => e.outcome);
  const text = "raw(`a IN ('${input()}')`)";
  assert.deepEqual(at("check('a', " + text + ");"), ["inapplicable"]);
  assert.deepEqual(at("t(() => [check('a', and(" + text + "))]);"), [
    "inapplicable",
  ]);
  assert.deepEqual(at("check('a', () => " + text + ");"), ["violation"]);
  assert.deepEqual(at("other('a', " + text + ");"), ["violation"]);
});
test("without sqlValues every open part is reported", () => {
  every(
    "violation",
    ["`SELECT * FROM ${table}`", "`a ${id} b`", "'a' + id"],
    {},
  );
});

const init = make({
  selectors: [
    {
      feature: "init",
      kind: "call",
      from: "demo-lib",
      names: ["init"],
      requireAwaitUnlessFields: ["resources"],
      requireAwait: rule("DEMO-INIT"),
    },
  ],
});
test("requireAwaitUnlessFields: a call with the field has nothing to wait for", () => {
  const lines = [
    ["init();", "violation"],
    ["init({ lng: 'en' });", "violation"],
    ["init({ resources: undefined });", "violation"],
    ["init({ resources: { en: {} } });", "pass"],
    ["init({ resources: load() });", "pass"],
    ["init({ resources });", "pass"],
    ["init(fixed);", "unknown"],
    ["init({ ...fixed, lng: 'en' });", "unknown"],
    ["init({ ...open });", "unknown"],
    ["init(open);", "unknown"],
    ["await init(open);", "pass"],
  ];
  const report = run(
    init,
    [
      "import { init } from 'demo-lib'; import { open, resources } from './open'; const fixed = { resources: { en: {} } };",
      ...lines.map(([code]) => code),
    ].join("\n"),
  );
  assert.deepEqual(
    lines.map(([code], i) => [
      code,
      ...report.evaluations
        .filter((e) => e.line === i + 2)
        .map((e) => e.outcome),
    ]),
    lines,
  );
});

test("a step of a stored request is sent by a later end(callback)", () => {
  const steps = ["get", "set", "buffer", "expect"];
  const pack = make({
    selectors: [
      {
        feature: "chain",
        kind: "instance",
        from: "demo-lib",
        names: ["request"],
        members: steps,
        fluent: steps,
        mutable: true,
        requireAwaitUnlessCallback: true,
        requireAwait: rule("DEMO-CHAIN"),
      },
    ],
  });
  const found = (tail) =>
    run(
      pack,
      `import { request } from 'demo-lib';
export function load(done: any) {
  const r = request(app).get('/');
  r.set('a', 'b');
  ${tail}
}`,
    )
      .findings.map((f) => f.line)
      .sort();
  assert.deepEqual(found("r.buffer().end(done);"), []);
  assert.deepEqual(found("r.end((e: any) => done(e));"), []);
  assert.deepEqual(found("r.expect(200, () => done());"), []);
  assert.deepEqual(found("return r;"), []);
  assert.deepEqual(found("r.buffer();"), [4, 5]);
  assert.deepEqual(found(""), [4]);
});

test("a connection may be released in the callback of then()", () => {
  const pack = make({
    selectors: [
      {
        feature: "pool",
        kind: "instance",
        from: "demo-lib",
        names: ["createPool"],
        members: ["getConnection"],
        requireChain: {
          after: ["getConnection"],
          mustCall: ["release"],
          awaitedResult: true,
          rule: rule("DEMO-POOL"),
        },
      },
    ],
  });
  const outcome = (tail) =>
    run(
      pack,
      `import { createPool } from 'demo-lib';
const pool = createPool();
export function load() { pool.getConnection()${tail}; }`,
    ).evaluations.map((e) => e.outcome);
  assert.deepEqual(outcome(".then((c: any) => { c.ping(); c.release(); })"), [
    "pass",
  ]);
  assert.deepEqual(outcome(".then((c: any) => c.release()).catch(log)"), [
    "pass",
  ]);
  assert.deepEqual(outcome(".then((c: any) => { c.ping(); })"), ["violation"]);
  assert.deepEqual(outcome(".then(() => log('ok'))"), ["violation"]);
  assert.deepEqual(outcome(".then((c: any) => use(c))"), ["unknown"]);
  assert.deepEqual(outcome(".then(use)"), ["unknown"]);
  assert.deepEqual(outcome(".catch(log)"), ["violation"]);
});

test("features: `rest` reads every argument of the register call", () => {
  const feature = (extra) =>
    make({
      features: [
        {
          container: { from: "sample-di", name: "Module" },
          imports: "imports",
          exports: "exports",
          memberLists: ["providers"],
          register: {
            call: { from: "demo-lib", name: "Queues.register" },
            module: { from: "demo-lib", name: "Queues" },
            argument: 0,
            field: "name",
            ...extra,
          },
          inject: {
            decorator: { from: "demo-lib", name: "InjectQueue" },
            argument: 0,
          },
          rule: rule("DEMO-QUEUE"),
        },
      ],
    });
  const outcome = (pack, call, name = "b") =>
    run(
      pack,
      `import { Module } from 'sample-di';
import { Queues, InjectQueue } from 'demo-lib';
class Job { constructor(@InjectQueue('${name}') q: any) {} }
const queues = ${call};
@Module({ imports: [queues], providers: [Job] }) export class App {}`,
    ).evaluations.map((e) => e.outcome);
  const two = "Queues.register({ name: 'a' }, { name: 'b' })";
  const all = feature({ rest: true });
  assert.deepEqual(outcome(feature({}), two), ["violation"]);
  assert.deepEqual(outcome(all, two), ["pass"]);
  assert.deepEqual(outcome(all, two, "c"), ["violation"]);
  assert.deepEqual(outcome(all, "Queues.register({ name: 'a' }, more)", "c"), [
    "unknown",
  ]);
  assert.deepEqual(outcome(all, "Queues.register()", "c"), ["unknown"]);
});
