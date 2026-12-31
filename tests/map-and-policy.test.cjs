const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parsePack } = require("../.build/pack");
const {
  buildProjectMap,
  checkRawSql,
  diffRawSqlFindings,
  updateProjectMapIncremental,
} = require("../.build/engine");
const { readPolicy } = require("../.build/policy");
const { readMapJsonl } = require("../.build/map-store");

const cli = path.resolve(__dirname, "../plugins/claude/dist/cli.cjs");

const sampleOrmPack = parsePack({
  format: 1,
  type: "orm",
  name: "sample-orm",
  dependency: "sample-orm",
  version: "1.0.0",
  requires: {},
  evidence: ["https://example.com/orm"],
  selectors: [
    {
      feature: "init",
      kind: "call",
      from: "sample-orm",
      names: ["ORM.init"],
      argumentContract: {
        argument: 0,
        test: { kind: "nonNullish" },
        rule: {
          id: "SAMPLE-ORM-INIT",
          source: "https://example.com/orm#init",
          requirement: "ORM.init requires options",
          fix: "Pass options",
        },
      },
    },
  ],
  entityTypes: [
    { from: "sample-orm", names: ["Loaded", "InferEntity"] },
    { from: "sample-orm", names: ["Collection"], list: true },
  ],
  entities: [
    {
      call: { from: "sample-orm", name: "defineEntity" },
      nameField: "name",
      fieldsField: "properties",
    },
    {
      call: { from: "sample-orm", name: "Entity" },
      decorator: true,
    },
  ],
  rawSql: [
    {
      from: "sample-orm",
      receivers: ["EntityManager", "Connection"],
      repositoryBases: ["EntityRepository"],
      repositoryProps: ["em"],
      chains: ["getConnection", "getBuilder", "fork"],
      methods: ["execute", "raw"],
      calls: ["raw", "sql.raw"],
      templates: ["sql"],
    },
  ],
});

test("entity readers extract defineEntity arrow/object properties, InferEntity, and @Entity", () => {
  const files = {
    "package.json": '{"name":"demo"}',
    "src/users/user.entity.ts": `
      import { defineEntity, type InferEntity } from 'sample-orm';
      export const User = defineEntity({
        name: 'User',
        properties: (p) => ({
          id: p.integer(),
          email: p.string(),
          active: p.boolean(),
        }),
      });
      export type UserEntity = InferEntity<typeof User>;
    `,
    "src/billing/invoice.ts": `
      import { Entity } from 'sample-orm';
      @Entity()
      export class Invoice {
        id!: string;
        total!: number;
      }
    `,
    "src/users/users.repository.ts": `
      import { EntityRepository } from 'sample-orm';
      import type { UserEntity } from './user.entity';
      export class UsersRepository extends EntityRepository<UserEntity> {
        listUsers(): Promise<UserEntity[]> { return [] as any; }
      }
    `,
  };
  const withPack = buildProjectMap(files, { packs: [sampleOrmPack] });
  const entities = withPack.records.filter((r) => r.kind === "entity");
  assert.equal(entities.length, 2);
  const user = entities.find((e) => e.name === "User");
  assert.equal(user.source, "sample-orm");
  assert.deepEqual(user.fields, ["active", "email", "id"]);
  const invoice = entities.find((e) => e.name === "Invoice");
  assert.equal(invoice.source, "sample-orm");
  assert.deepEqual(invoice.fields, ["id", "total"]);

  const method = withPack.records.find(
    (r) => r.kind === "method" && r.name === "listUsers",
  );
  assert.equal(method.returns.kind, "array");
  assert.deepEqual(method.returns.fields, ["active", "email", "id"]);

  // Without a pack only the policy says which files hold entities.
  assert.deepEqual(
    buildProjectMap(files).records.filter((r) => r.kind === "entity"),
    [],
  );
  const noPack = buildProjectMap(files, {
    mapConfig: { entityFileSuffixes: [".entity"] },
  });
  const fallbackUser = noPack.records.find(
    (r) => r.kind === "entity" && r.name === "User",
  );
  assert.equal(fallbackUser.source, "convention");
  assert.deepEqual(fallbackUser.fields, ["active", "email", "id"]);
});

test("only a type imported from the package of the pack stands for its argument", () => {
  const files = {
    "package.json": '{"name":"demo"}',
    "src/order.entity.ts": "export class Order { id!: string; }",
    "src/orders.ts": `
      import type { Loaded, Collection as Many } from 'sample-orm';
      import type * as orm from 'sample-orm';
      import type { Loaded as Other } from 'another-library';
      import { Order } from './order.entity';
      export function one(): Promise<Loaded<Order, 'lines'>> { return null as any; }
      export function qualified(): orm.Loaded<Order> { return null as any; }
      export function many(): Many<Order> { return null as any; }
      export function other(): Other<Order> { return null as any; }
    `,
  };
  const returns = (packs) =>
    Object.fromEntries(
      buildProjectMap(files, { packs })
        .records.filter((r) => r.kind === "function" || r.kind === "method")
        .map((r) => [r.name, [r.returns.kind, r.returns.entity]]),
    );
  assert.deepEqual(returns([sampleOrmPack]), {
    one: ["object", "Order"],
    qualified: ["object", "Order"],
    many: ["array", "Order"],
    other: ["object", "Other"],
  });
  // The engine itself knows no library type.
  assert.deepEqual(returns([]).one, ["object", "Loaded"]);
});

test("updateProjectMapIncremental skips unchanged consumers and prunes deletions", () => {
  const base = {
    "package.json": '{"name":"root"}',
    "apps/api/package.json": '{"name":"api"}',
    "apps/api/src/a.ts": "export function alpha(): number { return 1; }",
    "apps/web/package.json": '{"name":"web"}',
    "apps/web/src/b.ts": "export function beta(): string { return 'x'; }",
  };
  const m1 = buildProjectMap(base, { packRelease: "v1" });
  const same = updateProjectMapIncremental(base, m1, { packRelease: "v1" });
  assert.equal(same.changed, false);
  assert.deepEqual(same.updatedConsumers, []);

  const edited = {
    ...base,
    "apps/api/src/a.ts":
      "export function alpha(): number { return 1; }\nexport function gamma(): boolean { return true; }",
  };
  const inc = updateProjectMapIncremental(edited, m1, { packRelease: "v1" });
  assert.equal(inc.changed, true);
  assert.deepEqual(inc.updatedConsumers, ["apps/api"]);
  assert.ok(inc.map.records.some((r) => r.kind === "method" && r.name === "gamma"));
  assert.ok(inc.map.records.some((r) => r.kind === "method" && r.name === "beta"));

  // Delete file
  const removed = { ...edited };
  delete removed["apps/api/src/a.ts"];
  const afterDel = updateProjectMapIncremental(removed, inc.map, {
    packRelease: "v1",
  });
  assert.equal(afterDel.changed, true);
  assert.ok(!afterDel.map.records.some((r) => r.file === "apps/api/src/a.ts"));
});

test("checkRawSql detects ORM raw SQL, skips unrelated receivers and allowIn, and suggests repo methods", () => {
  const files = {
    "package.json": '{"name":"demo"}',
    "src/users/user.entity.ts": "export class User { id!: string; }",
    "src/users/users.repository.ts": `
      import { EntityRepository } from 'sample-orm';
      import { User } from './user.entity';
      export class UsersRepository extends EntityRepository<User> {
        listUsers(): Promise<User[]> { return [] as any; }
        badRepoSql() { return this.em.execute('SELECT 1'); }
      }
    `,
    "src/users/users.service.ts": `
      import { raw, sql, type EntityManager } from 'sample-orm';
      import type { CommandBus } from 'sample-cqrs';
      export class UsersService {
        constructor(
          private readonly em: EntityManager,
          private readonly commandBus: CommandBus,
        ) {}
        bad1() { return this.em.execute('SELECT * FROM users'); }
        bad2() { return this.em.getConnection().execute('SELECT 1'); }
        bad3() { return this.em.fork().getBuilder().raw('SELECT 1'); }
        bad4() { return raw('NOW()'); }
        bad5() { return sql\`SELECT 1\`; }
        goodCqrs() { return this.commandBus.execute({ type: 'PING' }); }
      }
    `,
    "src/migrations/001.ts": `
      import type { EntityManager } from 'sample-orm';
      export function up(em: EntityManager) { return em.execute('CREATE TABLE x (id int)'); }
    `,
  };
  const map = buildProjectMap(files, { packs: [sampleOrmPack] });
  const policy = {
    version: 1,
    rawSql: {
      enforce: "deny",
      allowIn: ["**/migrations/**"],
      methods: [],
      calls: [],
    },
  };
  const findings = checkRawSql(files, [sampleOrmPack], policy, {
    mapRecords: map.records,
  });
  const calls = findings.map((f) => `${f.file}:${f.call}`);
  assert.equal(findings.length, 6, calls.join("\n"));
  assert.ok(!findings.some((f) => f.call.includes("commandBus")));
  assert.ok(!findings.some((f) => f.file.includes("migrations")));

  const svcFinding = findings.find((f) => f.file.endsWith("users.service.ts"));
  assert.ok(svcFinding.suggestions.some((s) => s.name === "listUsers"));
  assert.match(svcFinding.message, /UsersRepository\.listUsers/);

  // Unrelated sibling repository in the same folder must NOT be suggested;
  // hyphenated file names must match their camelCase repository owner.
  const multiFiles = {
    "package.json": JSON.stringify({
      name: "sample-app",
      dependencies: { "sample-orm": "1.0.0" },
    }),
    "src/catalog/document-type.repository.ts": `
      import type { EntityManager } from 'sample-orm';
      export class DocumentTypeRepository {
        constructor(private readonly em: EntityManager) {}
        listDocumentTypes() { return []; }
        raw() { return this.em.execute('SELECT 1'); }
      }
    `,
    "src/catalog/law.repository.ts": `
      export class LawRepository {
        changeAliases() { return []; }
      }
    `,
    "src/catalog/rule.repository.ts": `
      import type { EntityManager } from 'sample-orm';
      export class RuleRepository {
        constructor(private readonly em: EntityManager) {}
        lock() { return this.em.execute('SELECT 1'); }
      }
    `,
    "src/catalog/rule-alert.repository.ts": `
      export class RuleAlertRepository {
        changeEmailedAt() { return []; }
      }
    `,
    "src/catalog/document-type.service.ts": `
      import type { EntityManager } from 'sample-orm';
      export class DocumentTypeService {
        constructor(private readonly em: EntityManager) {}
        run() { return this.em.execute('SELECT 1'); }
      }
    `,
  };
  const multiMap = buildProjectMap(multiFiles, {
    packs: [sampleOrmPack],
    mapConfig: { repositorySuffixes: ["Repository"] },
  });
  const multiFindings = checkRawSql(multiFiles, [sampleOrmPack], policy, {
    mapRecords: multiMap.records,
  });
  const docRepoFinding = multiFindings.find((f) =>
    f.file.endsWith("document-type.repository.ts"),
  );
  assert.ok(docRepoFinding);
  assert.equal(docRepoFinding.suggestions.length, 0);
  const docSvcFinding = multiFindings.find((f) =>
    f.file.endsWith("document-type.service.ts"),
  );
  assert.ok(docSvcFinding);
  assert.ok(
    docSvcFinding.suggestions.some((s) => s.name === "listDocumentTypes"),
  );
  assert.ok(
    !docSvcFinding.suggestions.some((s) => s.name === "changeAliases"),
  );
  // Prefix-sharing repository (RuleRepository vs RuleAlertRepository) must NOT match
  const ruleRepoFinding = multiFindings.find((f) =>
    f.file.endsWith("rule.repository.ts"),
  );
  assert.ok(ruleRepoFinding);
  assert.equal(ruleRepoFinding.suggestions.length, 0);

  // policy.exemptions.methods (e.g. Class.method) exempts specific raw SQL calls
  const exemptFindings = checkRawSql(multiFiles, [sampleOrmPack], {
    ...policy,
    exemptions: { repositories: [], methods: ["RuleRepository.lock"] },
  });
  assert.ok(!exemptFindings.some((f) => f.file.endsWith("rule.repository.ts")));

  // Adding a leading comment must not make an existing raw SQL call look "new"
  const shifted = {
    ...files,
    "src/users/users.service.ts": "// comment\n" + files["src/users/users.service.ts"],
  };
  const after = checkRawSql(shifted, [sampleOrmPack], policy);
  assert.deepEqual(diffRawSqlFindings(findings, after), []);
});

test("readPolicy rejects unknown keys and returns undefined when missing", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "code-assist-policy-"));
  try {
    assert.equal(readPolicy(dir), undefined);
    fs.mkdirSync(path.join(dir, ".code-assist"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".code-assist", "policy.json"),
      JSON.stringify({ version: 1, rawsql: { enforce: "deny" } }),
    );
    assert.throws(() => readPolicy(dir));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI staged --check-map, SessionStart autoUpdateMap, and PreToolUse rawSql deny", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "code-assist-v2-cli-"));
  try {
    const git = (args) =>
      spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    git(["init", "-q"]);
    git(["config", "user.email", "test@example.com"]);
    git(["config", "user.name", "Test"]);
    fs.mkdirSync(path.join(dir, ".code-assist"), { recursive: true });
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".code-assist", "config.json"),
      JSON.stringify({ enabled: true, autoUpdateMap: true, documentation: false }),
    );
    fs.writeFileSync(
      path.join(dir, ".code-assist", "policy.json"),
      JSON.stringify({
        version: 1,
        rawSql: { enforce: "deny", allowIn: ["**/migrations/**"], calls: ["rawExec"] },
      }),
    );
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "demo" }));
    fs.writeFileSync(
      path.join(dir, "src", "svc.ts"),
      "export function ok(): number { return 1; }\n",
    );
    git(["add", "."]);
    git(["commit", "-q", "-m", "init"]);

    // 1. staged --check-map fails when map.jsonl is not staged
    const stagedMissing = spawnSync(
      process.execPath,
      [cli, "staged", "--check-map"],
      { cwd: dir, encoding: "utf8" },
    );
    assert.equal(stagedMissing.status, 1);
    assert.equal(JSON.parse(stagedMissing.stdout).mapCheck.ok, false);

    // 2. analyze --update-map creates map.jsonl; stage it -> staged --check-map passes
    const an = spawnSync(process.execPath, [cli, "analyze", "--update-map"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(an.status, 0, an.stderr);
    git(["add", ".code-assist/map.jsonl"]);
    const stagedOk = spawnSync(
      process.execPath,
      [cli, "staged", "--check-map"],
      { cwd: dir, encoding: "utf8" },
    );
    assert.equal(stagedOk.status, 0, stagedOk.stdout + stagedOk.stderr);
    assert.equal(JSON.parse(stagedOk.stdout).mapCheck.ok, true);

    // 3. SessionStart autoUpdateMap refreshes map.jsonl after an out-of-band edit
    fs.writeFileSync(
      path.join(dir, "src", "svc.ts"),
      "export function ok(): number { return 1; }\nexport function added(): string { return 'a'; }\n",
    );
    const start = spawnSync(process.execPath, [cli, "hook"], {
      cwd: dir,
      encoding: "utf8",
      input: JSON.stringify({
        hook_event_name: "SessionStart",
        session_id: "s1",
        cwd: dir,
      }),
    });
    assert.equal(start.status, 0, start.stderr);
    const refreshed = readMapJsonl(dir);
    assert.ok(
      refreshed.map.records.some((r) => r.kind === "method" && r.name === "added"),
    );

    // 4. PreToolUse denies a newly added rawExec() call
    const pre = spawnSync(process.execPath, [cli, "hook"], {
      cwd: dir,
      encoding: "utf8",
      input: JSON.stringify({
        hook_event_name: "PreToolUse",
        tool_name: "Write",
        session_id: "s1",
        cwd: dir,
        tool_input: {
          file_path: path.join(dir, "src", "svc.ts"),
          content: "declare function rawExec(s: string): void;\nexport function bad() { rawExec('SELECT 1'); }\n",
        },
      }),
    });
    assert.equal(pre.status, 0, pre.stderr);
    const preJson = JSON.parse(pre.stdout);
    assert.equal(preJson.hookSpecificOutput.permissionDecision, "deny");
    assert.match(preJson.hookSpecificOutput.permissionDecisionReason, /POLICY-RAW-SQL-001/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test("same-name revisions isolate entity and SQL selectors and invalidate unchanged source",()=>{
 const early={...sampleOrmPack,entities:[],rawSql:[]};
 const packs=[early,sampleOrmPack],files={};
 for(const c of ["one","two"]){
 files[c+"/package.json"]='{"dependencies":{"sample-orm":"1.0.0"}}';
 files[c+"/app.ts"]="import { Entity,raw } from 'sample-orm'; @Entity() export class Sample { run(){ return raw('NOW()') } }";
 }
 const selected=new Map([["one",[early]],["two",[sampleOrmPack]]]);
 const options={packs,packRelease:"same",packsForConsumer:c=>selected.get(c),includeRawSql:true};
 const map=buildProjectMap(files,options);
 const entities=m=>m.records.filter(r=>r.kind==="entity").map(r=>r.consumer);
 assert.deepEqual(entities(map),["two"]);
 const policy={version:1,rawSql:{enforce:"deny",methods:[],allowIn:[],calls:[]}};
 for(const findings of [checkRawSql(files,packs,policy,options),require("../.build/engine").scanPolicy(files,packs,policy,options).rawSql])
 assert.deepEqual(findings.map(f=>f.consumer),["two"]);
 assert.equal(updateProjectMapIncremental(files,map,options).changed,false);
 selected.set("one",[sampleOrmPack]);
 const updated=updateProjectMapIncremental(files,map,options);
 assert.deepEqual(updated.updatedConsumers,["one"]);
 assert.deepEqual(entities(updated.map),["one","two"]);
 assert.deepEqual(updated.map,buildProjectMap(files,options));
});
