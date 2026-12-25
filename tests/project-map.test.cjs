const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const engine = require("../.build/engine");
const {
  formatMapJsonl,
  parseMapJsonl,
  queryMap,
  writeMapJsonl,
} = require("../.build/map-store");

const cli = path.resolve(__dirname, "../plugins/claude/dist/cli.cjs");
// The engine knows no naming of its own: these tests use the one of the sample project.
const mapConfig = {
  entityFileSuffixes: [".entity"],
  repositorySuffixes: ["Repository"],
  listKeys: ["items", "data"],
};
const buildProjectMap = (files, options) =>
  engine.buildProjectMap(files, { mapConfig, ...options });

test("buildProjectMap produces canonical, deterministic JSONL independent of input order", () => {
  const filesA = {
    "package.json": '{"name":"demo","version":"1.0.0"}',
    "src/users/user.entity.ts": `
      export class User {
        id!: string;
        name!: string;
        surname?: string;
        private internalSecret!: string;
      }
    `,
    "src/users/users.repository.ts": `
      import { User } from './user.entity';
      export class UsersRepository extends EntityRepository<User> {
        async listUsers(includeSurname = false): Promise<User[]> {
          return [];
        }
        private helper() { return 1; }
        #hidden() { return 2; }
      }
    `,
  };
  const filesB = Object.fromEntries(Object.entries(filesA).reverse());
  const mapA = buildProjectMap(filesA, { packRelease: "v2026.12.18.2" });
  const mapB = buildProjectMap(filesB, { packRelease: "v2026.12.18.2" });
  const textA = formatMapJsonl(mapA.meta, mapA.records);
  const textB = formatMapJsonl(mapB.meta, mapB.records);
  assert.equal(textA, textB);
  assert.ok(textA.endsWith("\n"));

  const parsed = parseMapJsonl(textA);
  assert.deepEqual(parsed.meta, {
    kind: "meta",
    version: 2,
    packRelease: "v2026.12.18.2",
  });
  const entity = parsed.records.find((r) => r.kind === "entity");
  assert.ok(entity);
  assert.equal(entity.name, "User");
  assert.equal(entity.singular, "user");
  assert.equal(entity.plural, "users");
  assert.deepEqual(entity.fields, ["id", "name", "surname"]);

  const repo = parsed.records.find((r) => r.kind === "repository");
  assert.ok(repo);
  assert.equal(repo.name, "UsersRepository");
  assert.equal(repo.owner, "User");
  assert.equal(repo.via, "EntityRepository<User>");

  const methods = parsed.records.filter((r) => r.kind === "method");
  assert.equal(methods.length, 1);
  assert.equal(methods[0].name, "listUsers");
  assert.equal(methods[0].verb, "list");
  assert.equal(methods[0].container, "UsersRepository");
  assert.equal(methods[0].owner, "User");
  assert.deepEqual(methods[0].params, [
    { name: "includeSurname", type: "unknown", optional: true },
  ]);
  assert.deepEqual(methods[0].returns, {
    kind: "array",
    entity: "User",
    fields: ["id", "name", "surname"],
    unknown: false,
  });
});

test("return shapes unwrap wrappers, Pick/Omit, pagination, tuples, and never leak runtime values", () => {
  const map = buildProjectMap({
    "package.json": '{"name":"demo"}',
    "src/user.entity.ts": `
      export class User {
        id!: string;
        name!: string;
        passwordHash!: string;
      }
    `,
    "src/svc.ts": `
      import { User } from './user.entity';
      export type UserSummary = Pick<User, 'id' | 'name'>;
      export class OrdersRepository {
        getOne(id: string): Promise<User | null> { return null as any; }
        listPaged(): Promise<{ items: User[]; total: number }> { return null as any; }
        listTuple(): Promise<[User[], number]> { return null as any; }
        getReadonly(): Promise<Readonly<User>> { return null as any; }
        getPublic(): Promise<Omit<User, 'passwordHash'>> { return null as any; }
        getSummary(): UserSummary { return { id: '1', name: 'a' }; }
        countAll(): Promise<number> { return 0 as any; }
        reset(): Promise<void> { return undefined as any; }
        mystery(): any { return 'TOP_SECRET_VALUE'; }
        inferredLiteral() { return { id: 1, title: 'NEVER_LEAK_ME' }; }
      }
    `,
  });
  const text = formatMapJsonl(map.meta, map.records);
  assert.doesNotMatch(text, /TOP_SECRET_VALUE/);
  assert.doesNotMatch(text, /NEVER_LEAK_ME/);

  const repo = map.records.find((r) => r.kind === "repository");
  assert.equal(repo.owner, "Order");
  assert.equal(repo.via, "name");

  const byName = Object.fromEntries(
    map.records.filter((r) => r.kind === "method").map((m) => [m.name, m]),
  );
  assert.deepEqual(byName.getOne.returns, {
    kind: "object",
    entity: "User",
    fields: ["id", "name", "passwordHash"],
    unknown: false,
  });
  assert.equal(byName.listPaged.returns.kind, "array");
  assert.equal(byName.listPaged.returns.entity, "User");
  assert.equal(byName.listTuple.returns.kind, "array");
  assert.equal(byName.listTuple.returns.entity, "User");
  assert.equal(byName.getReadonly.returns.entity, "User");
  assert.deepEqual(byName.getPublic.returns.fields, ["id", "name"]);
  assert.deepEqual(byName.getSummary.returns.fields, ["id", "name"]);
  assert.deepEqual(byName.countAll.returns, { kind: "scalar", unknown: false });
  assert.deepEqual(byName.reset.returns, { kind: "void", unknown: false });
  assert.deepEqual(byName.mystery.returns, { kind: "unknown", unknown: true });
  assert.deepEqual(byName.inferredLiteral.returns, {
    kind: "object",
    fields: ["id", "title"],
    unknown: false,
  });
});

test("parameters, circular types, field cap, exported helpers, and skipped files", () => {
  const manyFields = Array.from({ length: 70 }, (_, i) => `f${i}: string;`).join("\n");
  const map = buildProjectMap({
    "package.json": '{"name":"demo"}',
    "src/node.entity.ts": `
      export class Node {
        id!: string;
        parent?: Node;
        children!: Node[];
        ${manyFields}
      }
    `,
    "src/helpers.ts": `
      export interface ListOpts { tenantId: string; limit?: number; orderBy?: string; }
      export function listNodes(opts: ListOpts, tx?: unknown): string[] { return []; }
      export const ping = (): boolean => true;
      function privateHelper() { return 1; }
    `,
    "src/helpers.spec.ts": `export function shouldBeSkipped() {}`,
    "src/types.d.ts": `export declare function alsoSkipped(): void;`,
  });

  const entity = map.records.find((r) => r.kind === "entity");
  assert.equal(entity.fields.length, 64);
  assert.equal(entity.truncated, true);

  const files = map.records.filter((r) => r.kind === "file").map((r) => r.file);
  assert.ok(files.includes("src/helpers.ts"));
  assert.ok(!files.includes("src/helpers.spec.ts"));
  assert.ok(!files.includes("src/types.d.ts"));

  const listNodes = map.records.find(
    (r) => r.kind === "method" && r.name === "listNodes",
  );
  assert.deepEqual(listNodes.params, [
    { name: "opts", type: "ListOpts" },
    { name: "tx", type: "unknown", optional: true },
  ]);
  assert.equal("context" in listNodes, false);
  assert.ok(
    map.records.some((r) => r.kind === "method" && r.name === "ping"),
  );
  assert.ok(
    !map.records.some((r) => r.kind === "method" && r.name === "privateHelper"),
  );
});

test("queryMap filters by entity, container, verb, consumer, and kind", () => {
  const map = buildProjectMap({
    "package.json": '{"name":"root"}',
    "apps/api/package.json": '{"name":"api"}',
    "apps/api/src/users/user.entity.ts": "export class User { id!: string; }",
    "apps/api/src/users/users.repository.ts": `
      import { User } from './user.entity';
      export class UsersRepository extends EntityRepository<User> {
        listUsers(): Promise<User[]> { return [] as any; }
        createUser(): Promise<User> { return null as any; }
      }
    `,
    "apps/api/src/invoices/invoices.repository.ts": `
      export class InvoicesRepository {
        listInvoices(): Promise<unknown[]> { return [] as any; }
      }
    `,
  });
  assert.equal(queryMap(map.records, { entity: "user" }).total, 4);
  assert.equal(queryMap(map.records, { entity: "user", kind: "method" }).total, 2);
  assert.equal(
    queryMap(map.records, { entity: "user", verb: "list" }).results[0].name,
    "listUsers",
  );
  assert.equal(
    queryMap(map.records, { container: "InvoicesRepository", kind: "method" }).total,
    1,
  );
  assert.equal(
    queryMap(map.records, { consumer: "apps/api", kind: "repository" }).total,
    2,
  );
});

test("writeMapJsonl rejects concurrent writes when staging tmp file exists", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "code-assist-map-lock-"));
  try {
    fs.mkdirSync(path.join(dir, ".code-assist"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".code-assist", "map.jsonl.tmp"), "busy");
    assert.throws(
      () => writeMapJsonl(dir, { kind: "meta", version: 2 }, []),
      /Map write in progress/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI analyze and query work end-to-end and recover corrupted map.jsonl", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "code-assist-cli-map-"));
  try {
    fs.mkdirSync(path.join(dir, ".code-assist"), { recursive: true });
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".code-assist", "config.json"),
      JSON.stringify({ enabled: true }),
    );
    fs.writeFileSync(
      path.join(dir, ".code-assist", "policy.json"),
      JSON.stringify({ version: 1, map: mapConfig }),
    );
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "cli-demo" }),
    );
    fs.writeFileSync(
      path.join(dir, "src", "animal.entity.ts"),
      "export class Animal { id!: string; species!: string; }\n",
    );
    fs.writeFileSync(
      path.join(dir, "src", "animals.repository.ts"),
      `import { Animal } from './animal.entity';
export class AnimalsRepository extends EntityRepository<Animal> {
  listAnimals(): Promise<Animal[]> { return [] as any; }
}\n`,
    );

    // query before analyze fails cleanly
    const missing = spawnSync(process.execPath, [cli, "query", "--entity", "Animal"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(missing.status, 2);
    assert.match(missing.stdout, /Missing \.code-assist\/map\.jsonl/);

    // analyze without --update-map reports changed=true, written=false
    const dry = spawnSync(process.execPath, [cli, "analyze"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(dry.status, 0, dry.stderr);
    const dryJson = JSON.parse(dry.stdout);
    assert.equal(dryJson.map.changed, true);
    assert.equal(dryJson.map.written, false);
    assert.equal(fs.existsSync(path.join(dir, ".code-assist", "map.jsonl")), false);

    // analyze --update-map writes map.jsonl
    const write = spawnSync(process.execPath, [cli, "analyze", "--update-map"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(write.status, 0, write.stderr);
    const writeJson = JSON.parse(write.stdout);
    assert.equal(writeJson.map.changed, true);
    assert.equal(writeJson.map.written, true);
    assert.equal(writeJson.map.records.entities, 1);
    assert.equal(writeJson.map.records.repositories, 1);
    assert.equal(writeJson.map.records.methods, 1);

    // query finds listAnimals without loading engine.cjs
    const q = spawnSync(
      process.execPath,
      [cli, "query", "--entity", "animal", "--verb", "list"],
      { cwd: dir, encoding: "utf8" },
    );
    assert.equal(q.status, 0, q.stderr);
    const qJson = JSON.parse(q.stdout);
    assert.equal(qJson.total, 1);
    assert.equal(qJson.results[0].name, "listAnimals");

    // corrupted map.jsonl is regenerated cleanly by analyze --update-map
    fs.writeFileSync(path.join(dir, ".code-assist", "map.jsonl"), "<<<<<<< HEAD\n");
    const regen = spawnSync(process.execPath, [cli, "analyze", "--update-map"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(regen.status, 0, regen.stderr);
    assert.equal(JSON.parse(regen.stdout).map.written, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("body return-type inference resolves async void, object literals, delegated repo calls, and keeps conflicts unknown", () => {
  const map = buildProjectMap({
    "package.json": '{"name":"demo"}',
    "src/user.entity.ts": "export class User { id!: string; name!: string; }",
    "src/users.repository.ts": `
      import { User } from './user.entity';
      export class UsersRepository extends EntityRepository<User> {
        listUsers(): Promise<User[]> { return [] as any; }
      }
    `,
    "src/users.service.ts": `
      import { User } from './user.entity';
      import { UsersRepository } from './users.repository';
      export class UsersService {
        constructor(private readonly repo: UsersRepository) {}
        async touchUser(id: string) {
          await Promise.resolve(id);
        }
        async getSummary() {
          return { id: '1', name: 'a' };
        }
        async listDelegated() {
          return await this.repo.listUsers();
        }
        buildNew() {
          return new User();
        }
        nullableUser(flag: boolean) {
          if (!flag) return null;
          return new User();
        }
        conflicting(flag: boolean) {
          if (flag) return 1;
          return { ok: true };
        }
      }
    `,
  });
  const byName = Object.fromEntries(
    map.records
      .filter((r) => r.kind === "method" && r.container === "UsersService")
      .map((m) => [m.name, m.returns]),
  );
  assert.deepEqual(byName.touchUser, { kind: "void", unknown: false });
  assert.deepEqual(byName.getSummary, {
    kind: "object",
    fields: ["id", "name"],
    unknown: false,
  });
  assert.deepEqual(byName.listDelegated, {
    kind: "array",
    entity: "User",
    fields: ["id", "name"],
    unknown: false,
  });
  assert.deepEqual(byName.buildNew, {
    kind: "object",
    entity: "User",
    fields: ["id", "name"],
    unknown: false,
  });
  assert.deepEqual(byName.nullableUser, {
    kind: "object",
    entity: "User",
    fields: ["id", "name"],
    unknown: false,
  });
  assert.deepEqual(byName.conflicting, { kind: "unknown", unknown: true });
});

test("policy.map overrides entityFileSuffixes, repositorySuffixes, and typeWrappers", () => {
  const map = buildProjectMap(
    {
      "package.json": '{"name":"demo"}',
      "src/users/user.schema.ts": "export class User { id!: string; name!: string; }",
      "src/invoices/invoice.schema.ts": "export class Invoice { id!: string; }",
      "src/users/users.dao.ts": `
        import { User } from './user.schema';
        import { Invoice } from '../invoices/invoice.schema';
        export class UsersDao {
          getUser(): Promise<ApiResult<User>> { return null as any; }
          listBad(): Promise<ApiResult<Invoice[]>> { return [] as any; }
        }
      `,
    },
    {
      mapConfig: {
        entityFileSuffixes: [".schema"],
        repositorySuffixes: ["Dao"],
        typeWrappers: ["ApiResult"],
      },
    },
  );
  assert.deepEqual(
    map.records.filter((r) => r.kind === "entity").map((e) => e.name).sort(),
    ["Invoice", "User"],
  );
  const repo = map.records.find((r) => r.kind === "repository");
  assert.equal(repo.name, "UsersDao");
  assert.equal(repo.owner, "User");
  const getUser = map.records.find(
    (r) => r.kind === "method" && r.name === "getUser",
  );
  assert.deepEqual(getUser.returns, {
    kind: "object",
    entity: "User",
    fields: ["id", "name"],
    unknown: false,
  });
  const { parsePolicy } = require("../.build/policy");
  const { evaluateStandards } = require("../.build/standards");
  const findings = evaluateStandards(
    map.records,
    parsePolicy({
      version: 1,
      map: {
        entityFileSuffixes: [".schema"],
        repositorySuffixes: ["Dao"],
        typeWrappers: ["ApiResult"],
      },
      standards: { ownerReturn: "deny" },
    }),
  );
  assert.equal(findings.length, 1);
  assert.equal(findings[0].rule, "POLICY-OWNER-001");
  assert.equal(findings[0].name, "listBad");
});
