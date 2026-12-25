const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const engine = require("../.build/engine");
const policies = require("../.build/policy");
const { parsePack } = require("../.build/pack");
const {
  diffStandardFindings,
  draftPolicy,
  evaluateStandards,
  standardsBlindSpot,
  findReuseHints,
} = require("../.build/standards");

const cli = path.resolve(__dirname, "../plugins/claude/dist/cli.cjs");
// The engine knows no naming of its own: these tests use the one of the sample project.
const naming = {
  map: { entityFileSuffixes: [".entity"], repositorySuffixes: ["Repository"] },
  scope: {
    naming: ["repository", "service", "controller"],
    vocabulary: ["repository", "service", "controller"],
  },
};
const buildProjectMap = (files, options) =>
  engine.buildProjectMap(files, { mapConfig: naming.map, ...options });
const parsePolicy = (policy) => policies.parsePolicy({ ...naming, ...policy });

test("ownerReturn catches cross-entity repository returns and allows same entity / scalars / exemptions", () => {
  const map = buildProjectMap({
    "package.json": '{"name":"demo"}',
    "src/users/user.entity.ts": "export class User { id!: string; }",
    "src/invoices/invoice.entity.ts": "export class Invoice { id!: string; }",
    "src/invoices/invoices.repository.ts": `
      import { Invoice } from './invoice.entity';
      export class InvoicesRepository extends EntityRepository<Invoice> {
        listInvoices(): Promise<Invoice[]> { return [] as any; }
      }
    `,
    "src/users/users.repository.ts": `
      import { User } from './user.entity';
      import { Invoice } from '../invoices/invoice.entity';
      export class UsersRepository extends EntityRepository<User> {
        listUsers(): Promise<User[]> { return [] as any; }
        countUsers(): Promise<number> { return 0 as any; }
        listUserInvoices(): Promise<Invoice[]> { return [] as any; }
      }
    `,
    "src/reports/reports.repository.ts": `
      import { User } from '../users/user.entity';
      import { Invoice } from '../invoices/invoice.entity';
      export class ReportsRepository extends EntityRepository<User> {
        listInvoices(): Promise<Invoice[]> { return [] as any; }
      }
    `,
  });
  const policy = parsePolicy({
    version: 1,
    standards: { ownerReturn: "deny" },
    exemptions: { repositories: ["ReportsRepository"] },
  });
  const findings = evaluateStandards(map.records, policy);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].rule, "POLICY-OWNER-001");
  assert.equal(findings[0].enforce, "deny");
  assert.equal(findings[0].name, "listUserInvoices");
  assert.match(findings[0].message, /InvoicesRepository/);
  assert.equal(findings[0].suggestion, "InvoicesRepository.listInvoicesByUser");
});

test("vocabulary denies aliases, asks on unknown nouns, and cites matching return-entity methods", () => {
  const map = buildProjectMap({
    "package.json": '{"name":"demo"}',
    "src/animals/animal.entity.ts": "export class Animal { id!: string; }",
    "src/animals/animals.repository.ts": `
      import { Animal } from './animal.entity';
      export class AnimalsRepository extends EntityRepository<Animal> {
        listAnimals(): Promise<Animal[]> { return [] as any; }
        listLiveCreatures(): Promise<Animal[]> { return [] as any; }
      }
    `,
  });
  const policy = parsePolicy({
    version: 1,
    standards: { vocabulary: "deny" },
    vocabulary: {
      nouns: ["animal"],
      aliases: { creature: "animal" },
    },
  });
  const findings = evaluateStandards(map.records, policy);
  const aliasFinding = findings.find((f) => f.rule === "POLICY-VOCAB-001");
  const unknownFinding = findings.find((f) => f.rule === "POLICY-VOCAB-002");
  assert.ok(aliasFinding);
  assert.equal(aliasFinding.enforce, "deny");
  assert.match(aliasFinding.message, /creature.*animal/);
  assert.match(aliasFinding.message, /listAnimals/);
  assert.ok(unknownFinding);
  assert.equal(unknownFinding.enforce, "ask");
  assert.match(unknownFinding.message, /"live"/);
});

test("Google AIP naming checks forbidden verbs, custom verbs, stacked nouns, and singular/plural", () => {
  const map = buildProjectMap({
    "package.json": '{"name":"demo"}',
    "src/users/user.entity.ts": "export class User { id!: string; }",
    "src/users/users.service.ts": `
      import { User } from './user.entity';
      export class UsersService {
        listUsersByTenant(): Promise<User[]> { return [] as any; }
        getUserById(): Promise<User> { return null as any; }
        insertUser(): Promise<User> { return null as any; }
        approveUser(): Promise<User> { return null as any; }
        listUsersMyBestFriends(): Promise<User[]> { return [] as any; }
        listUser(): Promise<User[]> { return [] as any; }
        getUsers(): Promise<User> { return null as any; }
        onModuleInit(): void {}
        onSampleReady(): void {}
      }
    `,
  }, {
    packs: [
      parsePack({
        format: 1,
        type: "framework",
        name: "sample",
        dependency: "sample",
        version: "1.0.0",
        requires: {},
        evidence: ["https://example.com/sample"],
        frameworkMethods: ["onSampleReady"],
        selectors: [
          { feature: "init", kind: "call", from: "sample", names: ["init"] },
        ],
      }),
    ],
  });
  const policy = parsePolicy({
    version: 1,
    standards: { naming: "deny" },
    vocabulary: { nouns: ["user", "tenant", "friend"] },
  });
  const findings = evaluateStandards(map.records, policy);
  const byName = (n) => findings.filter((f) => f.name === n).map((f) => f.rule);
  assert.deepEqual(byName("listUsersByTenant"), []);
  assert.deepEqual(byName("getUserById"), []);
  // Only a pack knows the methods of a framework.
  assert.deepEqual(byName("onSampleReady"), []);
  assert.ok(byName("onModuleInit").includes("POLICY-NAMING-002"));
  assert.deepEqual(byName("insertUser"), ["POLICY-NAMING-001"]);
  assert.deepEqual(byName("approveUser"), ["POLICY-NAMING-002"]);
  assert.ok(byName("listUsersMyBestFriends").includes("POLICY-NAMING-003"));
  assert.deepEqual(byName("listUser"), ["POLICY-NAMING-004"]);
  assert.deepEqual(byName("getUsers"), ["POLICY-NAMING-004"]);
});

test("policy init drafts the naming that the project shows", () => {
  const files = { "package.json": '{"name":"demo"}' };
  for (const name of ["User", "Room", "Order"])
    files[`src/${name}.model.ts`] = `
      import { Entity, BaseStore } from 'sample';
      @Entity() export class ${name} { id!: string; }
      export class ${name}View { id!: string; }
      export class ${name}Store extends BaseStore<${name}> {
        get${name}(): Promise<${name}> { return null as any; }
      }
      export class ${name}Handler {
        show${name}(): Promise<${name}View> { return null as any; }
      }`;
  const pack = parsePack({
    format: 1,
    type: "orm",
    name: "sample",
    dependency: "sample",
    version: "1.0.0",
    requires: {},
    evidence: ["https://example.com/sample"],
    entities: [{ call: { name: "Entity", from: "sample" }, decorator: true }],
    rawSql: [{ from: "sample", repositoryBases: ["BaseStore"], methods: ["run"] }],
    selectors: [{ feature: "init", kind: "call", from: "sample", names: ["init"] }],
  });
  const { records } = engine.buildProjectMap(files, { packs: [pack] });
  const draft = draftPolicy(records);
  assert.deepEqual(draft.map, {
    entityFileSuffixes: [".model"],
    repositorySuffixes: ["Store"],
    entitySuffixes: ["View"],
  });
  assert.deepEqual(draft.scope.naming, ["handler", "store"]);
  assert.deepEqual(draft.vocabulary.nouns, ["order", "room", "user"]);
  assert.deepEqual(standardsBlindSpot([], draft), []);
  assert.equal(standardsBlindSpot([], draftPolicy()).length, 3);
  assert.equal(standardsBlindSpot([pack], draftPolicy()).length, 2);
});

test("two names of one entity are not two entities", () => {
  const findings = (extra, policy = {}) =>
    evaluateStandards(
      buildProjectMap({
        "package.json": '{"name":"demo"}',
        "src/user.entity.ts": "export class UserEntity { id!: string; }",
        "src/invoice.entity.ts": "export class Invoice { id!: string; }",
        "src/users.repository.ts": `
          import { UserEntity } from './user.entity';
          import { Invoice } from './invoice.entity';
          export interface User { id: string }
          export interface InvoiceDto { id: string }
          ${extra}`,
      }).records,
      parsePolicy({
        version: 1,
        standards: { ownerReturn: "deny" },
        vocabulary: { nouns: ["user"] },
        ...policy,
      }),
    ).map((f) => f.name);
  const byName = (returns) =>
    `export class UserRepository { find(): Promise<${returns}> { return null as any; } }`;
  const byBase = (returns) =>
    `export class UserRepository extends BaseRepository<UserEntity> { find(): Promise<${returns}> { return null as any; } }`;
  assert.deepEqual(findings(byName("UserEntity")), []);
  assert.deepEqual(findings(byBase("User")), []);
  assert.deepEqual(findings(byName("Invoice")), ["find"]);
  assert.deepEqual(findings(byBase("Invoice")), ["find"]);
  // The policy says that "Dto" does not make another entity.
  assert.deepEqual(findings(byName("InvoiceDto")), []);
  const map = { ...naming.map, entitySuffixes: ["Dto", "Entity"] };
  assert.deepEqual(findings(byName("InvoiceDto"), { map }), ["find"]);
  assert.deepEqual(findings(byName("UserEntity"), { map }), []);
});

test("a new method asks only when nothing tells it from an existing one", () => {
  const files = (methods = "") => ({
    "package.json": '{"name":"demo"}',
    "src/user.entity.ts":
      "export class User { id!: string; name!: string; surname!: string; }",
    "src/users.repository.ts": `
      import { User } from './user.entity';
      export class UsersRepository extends EntityRepository<User> {
        listUsers(tenantId: string): Promise<Pick<User, 'id' | 'name'>[]> { return [] as any; }
        ${methods}
      }
    `,
  });
  const policy = parsePolicy({ version: 1, standards: { reuseHint: "ask" } });
  const before = buildProjectMap(files());
  const hints = (method) =>
    findReuseHints(before.records, buildProjectMap(files(method)).records, policy);
  const body = "{ return [] as any; }";
  const [hint, ...more] = hints(
    "listAllUsersForTenant(tenantId: string): Promise<Pick<User, 'name' | 'id'>[]> " + body,
  );
  assert.deepEqual(more, []);
  assert.equal(hint.rule, "POLICY-REUSE-001");
  assert.equal(hint.enforce, "ask");
  assert.match(hint.message, /UsersRepository\.listUsers/);
  for (const other of [
    "listUsersByRoom(tenantId: string, room: string): Promise<Pick<User, 'id' | 'name'>[]> ",
    "listUsersForRoom(roomId: string): Promise<Pick<User, 'id' | 'name'>[]> ",
    "listUsersForTenant(tenantId: string): Promise<User[]> ",
    "listLockedUsers(tenantId: string): Promise<Pick<User, 'id' | 'name'>[]> ",
    "listUsersForTenant(tenantId: string) ",
  ])
    assert.deepEqual(hints(other + body), [], other);
});

test("a type variable is not an entity", () => {
  const controller = (name) => `import { run } from "./run";
export class ${name}Service { list(tenantId: string) { return run(tenantId, async () => [new ${name}()]); } }
export class ${name} { id!: string }
export class ${name}Controller {
  constructor(private readonly service: ${name}Service) {}
  list(tenantId: string) { return this.service.list(tenantId); }
}`;
  const files = {
    "package.json": '{"name":"demo"}',
    "src/run.ts":
      "export function run<T>(tenantId: string, work: () => Promise<T>): Promise<T> { return work(); }",
    "src/users.ts": controller("User"),
  };
  const policy = parsePolicy({ version: 1, standards: { reuseHint: "ask" } });
  const before = buildProjectMap(files).records;
  const after = buildProjectMap({ ...files, "src/rooms.ts": controller("Room") }).records;
  assert.deepEqual(findReuseHints(before, after, policy), []);
  assert.deepEqual(
    after.filter((r) => r.kind === "method" && r.returns.entity === "T"),
    [],
  );
});

test("a name is corrected only when its last noun is the returned entity", () => {
  const names = (methods, extra = {}) =>
    evaluateStandards(
      buildProjectMap({
        "package.json": '{"name":"demo"}',
        "src/entities.ts":
          "export class Parcel { id!: string } export class ParcelSettings { size!: number } export class Child { id!: string }",
        "src/parcels.repository.ts":
          "import { Parcel, ParcelSettings, Child } from './entities'; export class ParcelsRepository extends EntityRepository<Parcel> {" +
          methods +
          "}",
      }).records,
      parsePolicy({ version: 1, standards: { naming: "ask" }, ...extra }),
    )
      .filter((f) => f.rule === "POLICY-NAMING-004")
      .map((f) => f.suggestion)
      .sort();
  const body = "{ return null as any; }";
  assert.deepEqual(
    names(
      "listParcel(): Parcel[]" + body +
        "listLostParcelByRoom(): Parcel[]" + body +
        "getLostParcels(): Parcel" + body,
    ),
    ["getLostParcel", "listLostParcelsByRoom", "listParcels"],
  );
  assert.deepEqual(
    names(
      "listParcelIds(): string[]" + body +
        "listUnconfirmed(): Parcel[]" + body +
        "listAvailability(): { day: string }[]" + body +
        "getSettings(): ParcelSettings" + body +
        "listChild(): Child[]" + body,
    ),
    [],
  );
  assert.deepEqual(
    names("listChild(): Child[]" + body, {
      vocabulary: { irregularPlurals: { child: "children" } },
    }),
    ["listChildren"],
  );
});

test("CLI policy init/add-noun/add-verb/add-alias and PreToolUse enforcement", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "code-assist-std-cli-"));
  try {
    fs.mkdirSync(path.join(dir, ".code-assist"), { recursive: true });
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".code-assist", "config.json"),
      JSON.stringify({ enabled: true, documentation: false }),
    );
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "demo" }));
    fs.writeFileSync(
      path.join(dir, "src", "animal.entity.ts"),
      "export class Animal { id!: string; }\n",
    );
    fs.writeFileSync(
      path.join(dir, "src", "animals.repository.ts"),
      `import { Animal } from './animal.entity';
export class AnimalsRepository extends EntityRepository<Animal> {
  listAnimals(): Promise<Animal[]> { return [] as any; }
}\n`,
    );

    const an = spawnSync(process.execPath, [cli, "analyze", "--update-map"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(an.status, 0, an.stderr);

    const init = spawnSync(process.execPath, [cli, "policy", "init"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(init.status, 0, init.stderr);
    // Nothing in this project says what an entity is, and init does not guess.
    const drafted = JSON.parse(init.stdout).policy;
    assert.deepEqual(drafted.vocabulary.nouns, []);
    assert.deepEqual(drafted.scope, { naming: [], vocabulary: [] });
    const silent = spawnSync(process.execPath, [cli, "analyze"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.match(silent.stdout, /standards\.naming is on but checks nothing/);
    fs.writeFileSync(
      path.join(dir, ".code-assist", "policy.json"),
      JSON.stringify({
        ...drafted,
        ...naming,
        vocabulary: { ...drafted.vocabulary, nouns: ["animal"] },
      }),
    );

    const addVerb = spawnSync(process.execPath, [cli, "policy", "add-verb", "archive"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(addVerb.status, 0, addVerb.stderr);

    const addAlias = spawnSync(
      process.execPath,
      [cli, "policy", "add-alias", "creature", "animal"],
      { cwd: dir, encoding: "utf8" },
    );
    assert.equal(addAlias.status, 0, addAlias.stderr);

    // PreToolUse returns "ask" on new insertCreature()
    const pre = spawnSync(process.execPath, [cli, "hook"], {
      cwd: dir,
      encoding: "utf8",
      input: JSON.stringify({
        hook_event_name: "PreToolUse",
        tool_name: "Write",
        session_id: "s1",
        cwd: dir,
        tool_input: {
          file_path: path.join(dir, "src", "animals.repository.ts"),
          content: `import { Animal } from './animal.entity';
export class AnimalsRepository extends EntityRepository<Animal> {
  listAnimals(): Promise<Animal[]> { return [] as any; }
  insertCreature(): Promise<Animal> { return null as any; }
}\n`,
        },
      }),
    });
    assert.equal(pre.status, 0, pre.stderr);
    const preJson = JSON.parse(pre.stdout);
    assert.equal(preJson.hookSpecificOutput.permissionDecision, "ask");
    assert.match(preJson.hookSpecificOutput.permissionDecisionReason, /POLICY-NAMING-001|POLICY-VOCAB-001/);

    // diffStandardFindings ignores existing findings when line numbers shift
    const shifted = [
      { rule: "POLICY-NAMING-001", enforce: "deny", consumer: "", file: "a.ts", line: 10, container: "C", name: "insertX", message: "m" },
    ];
    const orig = [{ ...shifted[0], line: 5 }];
    assert.deepEqual(diffStandardFindings(orig, shifted), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("staged and Stop hooks enforce newly added policy findings while ignoring pre-existing ones", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "code-assist-staged-stop-"));
  try {
    const git = (args) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    git(["init", "-q"]);
    git(["config", "user.email", "test@example.com"]);
    git(["config", "user.name", "Test"]);
    fs.mkdirSync(path.join(dir, ".code-assist"), { recursive: true });
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".code-assist", "config.json"),
      JSON.stringify({ enabled: true, documentation: false }),
    );
    fs.writeFileSync(
      path.join(dir, ".code-assist", "policy.json"),
      JSON.stringify({
        version: 1,
        rawSql: { enforce: "deny", calls: ["rawExec"] },
        standards: { naming: "deny" },
        scope: naming.scope,
      }),
    );
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "demo" }));
    fs.writeFileSync(
      path.join(dir, "src", "users.service.ts"),
      `declare function rawExec(sql: string): void;
export class UsersService {
  insertLegacy(): void { rawExec('SELECT 1'); }
}\n`,
    );
    git(["add", "."]);
    git(["commit", "-q", "-m", "init"]);

    // SessionStart captures baseline with pre-existing violations
    const start = spawnSync(process.execPath, [cli, "hook"], {
      cwd: dir,
      encoding: "utf8",
      input: JSON.stringify({
        hook_event_name: "SessionStart",
        session_id: "s-stop",
        cwd: dir,
      }),
    });
    assert.equal(start.status, 0, start.stderr);

    // Unchanged staged index has zero new policy findings
    const cleanStaged = spawnSync(process.execPath, [cli, "staged"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(cleanStaged.status, 0, cleanStaged.stderr);
    assert.equal(JSON.parse(cleanStaged.stdout).policyFindings, undefined);

    // Out-of-band edit (e.g. Bash) adds a new forbidden verb + rawExec
    fs.writeFileSync(
      path.join(dir, "src", "users.service.ts"),
      `declare function rawExec(sql: string): void;
export class UsersService {
  insertLegacy(): void { rawExec('SELECT 1'); }
  fetchFresh(): void { rawExec('SELECT 2'); }
}\n`,
    );

    // Stop hook blocks completion due to newly added deny policy findings
    const stopped = spawnSync(process.execPath, [cli, "hook"], {
      cwd: dir,
      encoding: "utf8",
      input: JSON.stringify({
        hook_event_name: "Stop",
        session_id: "s-stop",
        cwd: dir,
        stop_hook_active: false,
      }),
    });
    assert.equal(stopped.status, 2);
    assert.match(stopped.stderr, /POLICY-RAW-SQL-001/);
    assert.match(stopped.stderr, /POLICY-NAMING-001/);

    // Staging the same edit fails `cli.cjs staged` with exit code 1 and policyFindings
    git(["add", "src/users.service.ts"]);
    const badStaged = spawnSync(process.execPath, [cli, "staged"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(badStaged.status, 1);
    const badJson = JSON.parse(badStaged.stdout);
    const rules = badJson.policyFindings.map((f) => f.rule).sort();
    assert.deepEqual(rules, ["POLICY-NAMING-001", "POLICY-RAW-SQL-001"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
