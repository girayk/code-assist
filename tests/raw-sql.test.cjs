const { test } = require("node:test");
const assert = require("node:assert/strict");
const { checkRawSql } = require("../.build/engine");
const { parsePack } = require("../.build/pack");
const { parsePolicy } = require("../.build/policy");

const pack = parsePack({
  format: 1,
  type: "orm",
  name: "demo-db",
  dependency: "demo-db",
  version: "1.0.0",
  requires: {},
  evidence: ["https://example.com/db"],
  rawSql: [
    {
      from: "demo-db",
      receivers: ["Client", "connect"],
      chains: ["session", "transaction"],
      methods: ["run"],
      calls: ["raw"],
      templates: ["sql", "tag"],
      repositoryBases: ["Store"],
      repositoryProps: ["db"],
    },
  ],
  selectors: [
    { feature: "client", kind: "new", from: "demo-db", names: ["Client"] },
  ],
});
const policy = parsePolicy({ version: 1, rawSql: { enforce: "deny" } });
const calls = (code, extra = {}) =>
  checkRawSql(
    {
      "package.json": '{"dependencies":{"demo-db":"1.0.0"}}',
      // The project hands its client out through a class, a function and a type.
      "context.ts": `import type { Client } from 'demo-db';
export type Db = Client | undefined;
export interface Work<T> { (db: Client, id: string): Promise<T> }
export class Context {
  constructor(readonly db: Client) {}
  current() { return this.db; }
  as<T>(id: string, work: Work<T>): Promise<T> { return work(this.db, id); }
}
export const within = (work: (label: string, db: Client) => void) => work('', null as any);`,
      "a.ts":
        "import { Client, connect, raw, sql, Store } from 'demo-db'; import * as all from 'demo-db'; import { Context, within, type Db } from './context';\n" +
        code,
      ...extra,
    },
    [pack],
    policy,
  ).filter((f) => f.file === "a.ts").length;

test("raw SQL is found on every way to the database object", () => {
  for (const code of [
    "new Client().run('q')",
    "connect().run('q')",
    "export const f = (db: Client) => db?.run('q')",
    "export const f = (db: Client) => db['run']('q')",
    "const name = 'run'; export const f = (db: Client) => db[name]('q')",
    "export const f = (db: Client) => { const other = db; return other.run('q') }",
    "export const f = (db: Client) => { const { run } = db; return run('q') }",
    "export const f = (db: Client) => { const { run: go } = db; return go('q') }",
    "export const f = (db: Client) => db.run.call(db, 'q')",
    "export const f = (db: Client) => db.session().run('q')",
    "export const f = async (db: Client) => (await db.session()).run('q')",
    "export const f = (db: Client) => db.transaction(async (tx) => tx.run('q'))",
    "export const f = (db: Client) => db.transaction('serializable', async function (tx) { return tx.run('q') })",
    "export const f = (db: Db) => db!.run('q')",
    "export const f = (deps: { db: Client }) => deps.db.run('q')",
    "export const f = ({ db }: { db: Client }) => db.run('q')",
    "export const f = (a?: Client, b?: Client) => (a ?? b)!.run('q')",
    "export const f = (c: Context) => c.db.run('q')",
    "export const f = (c: Context) => c.current().run('q')",
    "export const f = (c: Context) => { const { db } = c; return db.run('q') }",
    "export const f = (c: Context) => c.as('1', async (db) => db.run('q'))",
    "within((label, db) => db.run('q'))",
    "class Own extends Client { all() { return this.run('q') } }",
    "class Own extends Client {} new Own().run('q')",
    "class Parcels extends Store { all() { return this.db.run('q') } }",
    "class Parcels extends Store { all() { const { db } = this; return db.run('q') } }",
    "raw('q')",
    "const text = raw; text('q')",
    "all.raw('q')",
    "all['raw']('q')",
    "sql`q`",
    "export const f = (db: Client) => db.tag`q`",
  ])
    assert.equal(calls(code), 1, code);
});

test("a method with the same name on another object is not raw SQL", () => {
  for (const code of [
    "interface Step { run(text: string): void } export const f = (step: Step) => step.run('q')",
    "const run = (text: string) => text; run('q')",
    "export const f = (db: Client) => db.find({ run: 'q' })",
    "export const f = (c: Context) => c.as('1', async (db, id) => id.run('q'))",
    "within((label, db) => label.run('q'))",
    "class Parcels { db = { run: (text: string) => text }; all() { return this.db.run('q') } }",
    "export const f = (list: any) => list.map((db) => db.run('q'))",
    "export const f = (raw: (text: string) => void) => raw('q')",
    "let self: any = null; self = self; self.run('q')",
  ])
    assert.equal(calls(code), 0, code);
});
