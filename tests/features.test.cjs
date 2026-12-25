const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parsePack } = require("../.build/pack");
const { analyze, compare } = require("../.build/engine");

const pack = parsePack({
  format: 1,
  type: "integration",
  name: "sample-orm",
  dependency: "sample-orm",
  version: "1.0.0",
  requires: {},
  evidence: ["https://example.com/orm/evidence"],
  features: [
    {
      container: { from: "sample-di", name: "Module" },
      global: { from: "sample-di", name: "Global" },
      deferred: { from: "sample-di", name: "forwardRef" },
      imports: "imports",
      exports: "exports",
      memberLists: ["providers", "controllers"],
      register: {
        call: { from: "sample-orm", name: "OrmModule.forFeature" },
        module: { from: "sample-orm", name: "OrmModule" },
        argument: 0,
        list: true,
        entitiesField: "entities",
        channel: {
          argument: 1,
          field: "contextName",
          fallback: "default",
        },
      },
      inject: {
        decorator: { from: "sample-orm", name: "InjectRepository" },
        argument: 0,
        channel: {
          argument: 1,
          fallback: "default",
        },
      },
      rule: {
        id: "SAMPLE-ORM-001",
        source: "https://example.com/orm/docs#for-feature",
        test: "https://example.com/orm/tests#L1-L10",
        requirement:
          "Injected repositories must be registered via OrmModule.forFeature() in the owning module scope.",
        fix: "Import OrmModule.forFeature([Entity]) for the matching context, or import a module that exports OrmModule.",
      },
    },
  ],
});

const run = (src, extra = {}) =>
  analyze(
    {
      "package.json": '{"dependencies":{"sample-orm":"1.0.0"}}',
      "package-lock.json":
        '{"packages":{"node_modules/sample-orm":{"version":"1.0.0"}}}',
      "main.ts": `import { Module, Global, forwardRef } from 'sample-di';
import { OrmModule, InjectRepository } from 'sample-orm';
${src}`,
      ...extra,
    },
    [pack],
  );

test("same-module registration passes and missing registration fails", () => {
  const good = run(`
    class User {}
    class UsersService {
      constructor(@InjectRepository(User) readonly repo: unknown) {}
    }
    @Module({
      imports: [OrmModule.forFeature([User])],
      providers: [UsersService],
    })
    class UsersModule {}
  `);
  assert.deepEqual(good.findings, []);
  assert.deepEqual(good.unknown, []);

  const bad = run(`
    class User {}
    class UsersService {
      constructor(@InjectRepository(User) readonly repo: unknown) {}
    }
    @Module({
      imports: [],
      providers: [UsersService],
    })
    class UsersModule {}
  `);
  assert.deepEqual(
    bad.findings.map((f) => f.rule),
    ["SAMPLE-ORM-001"],
  );
  assert.match(bad.findings[0].message, /User.*default.*UsersModule/);
  assert.equal(compare(good, bad).added.length, 1);
});

test("named channels and object overloads match only the registered context", () => {
  const good = run(`
    class User {}
    class Book {}
    class Order {}
    class Svc {
      constructor(
        @InjectRepository(User, 'db1') r1: unknown,
        @InjectRepository(Book, 'db2') r2: unknown,
        @InjectRepository(Order, 'db3') r3: unknown,
      ) {}
    }
    const entities = [Order];
    @Module({
      imports: [
        OrmModule.forFeature([User], 'db1'),
        OrmModule.forFeature({ entities: [Book] }, 'db2'),
        OrmModule.forFeature({ entities, contextName: 'db3' }),
      ],
      providers: [Svc],
    })
    class AppModule {}
  `);
  assert.deepEqual(good.findings, []);
  assert.deepEqual(good.unknown, []);

  const wrongChannel = run(`
    class User {}
    class Svc {
      constructor(@InjectRepository(User, 'db2') r1: unknown) {}
    }
    @Module({
      imports: [OrmModule.forFeature([User], 'db1')],
      providers: [Svc],
    })
    class AppModule {}
  `);
  assert.deepEqual(
    wrongChannel.findings.map((f) => f.rule),
    ["SAMPLE-ORM-001"],
  );
  assert.match(wrongChannel.findings[0].message, /context: db2/);
});

test("imported local modules propagate features only when exporting the feature module", () => {
  const exported = run(`
    class User {}
    @Module({
      imports: [OrmModule.forFeature([User])],
      exports: [OrmModule],
    })
    class DataModule {}
    class UsersService {
      constructor(@InjectRepository(User) r: unknown) {}
    }
    @Module({
      imports: [forwardRef(() => DataModule)],
      providers: [UsersService],
    })
    class UsersModule {}
  `);
  assert.deepEqual(exported.findings, []);

  const notExported = run(`
    class User {}
    @Module({
      imports: [OrmModule.forFeature([User])],
    })
    class DataModule {}
    class UsersService {
      constructor(@InjectRepository(User) r: unknown) {}
    }
    @Module({
      imports: [DataModule],
      providers: [UsersService],
    })
    class UsersModule {}
  `);
  assert.deepEqual(
    notExported.findings.map((f) => f.rule),
    ["SAMPLE-ORM-001"],
  );
});

test("global module re-exporting the feature module satisfies downstream modules", () => {
  const r = run(`
    class User {}
    @Global()
    @Module({
      imports: [OrmModule.forFeature([User])],
      exports: [OrmModule],
    })
    class SharedDataModule {}
    class UsersController {
      @InjectRepository(User) repo!: unknown;
    }
    @Module({
      controllers: [UsersController],
    })
    class UsersModule {}
  `);
  assert.deepEqual(r.findings, []);
});

test("top-level schema factory constants and external imported tokens are resolved", () => {
  const good = run(
    `
    import { SharedEntity } from '@acme/shared';
    import { defineEntity } from 'sample-orm';
    export const UserSchema = defineEntity({ name: 'User' });
    class Svc {
      constructor(
        @InjectRepository(UserSchema) u: unknown,
        @InjectRepository(SharedEntity) s: unknown,
      ) {}
    }
    @Module({
      imports: [OrmModule.forFeature([UserSchema, SharedEntity])],
      providers: [{ provide: 'SVC', useClass: Svc }],
    })
    class AppModule {}
  `,
  );
  assert.deepEqual(good.findings, []);
  assert.deepEqual(good.unknown, []);

  const missing = run(`
    import { SharedEntity } from '@acme/shared';
    import { defineEntity } from 'sample-orm';
    export const UserSchema = defineEntity({ name: 'User' });
    class Svc {
      constructor(
        @InjectRepository(UserSchema) u: unknown,
        @InjectRepository(SharedEntity) s: unknown,
      ) {}
    }
    @Module({
      imports: [],
      providers: [Svc],
    })
    class AppModule {}
  `);
  assert.equal(missing.findings.length, 2);
});

test("opaque registrations, external module imports, and dynamic tokens stay uncertain", () => {
  const dynamicList = run(`
    import { getEntities } from './dyn';
    class User {}
    class Svc {
      constructor(@InjectRepository(User) r: unknown) {}
    }
    @Module({
      imports: [OrmModule.forFeature(getEntities())],
      providers: [Svc],
    })
    class AppModule {}
  `);
  assert.deepEqual(dynamicList.findings, []);
  assert.ok(dynamicList.unknown.length > 0);

  const externalImport = run(`
    import { ExternalModule } from '@acme/ext';
    class User {}
    class Svc {
      constructor(@InjectRepository(User) r: unknown) {}
    }
    @Module({
      imports: [ExternalModule.forRoot()],
      providers: [Svc],
    })
    class AppModule {}
  `);
  assert.deepEqual(externalImport.findings, []);
  assert.ok(externalImport.unknown.length > 0);

  const dynamicToken = run(`
    declare const entity: any;
    class Svc {
      constructor(@InjectRepository(entity) r: unknown) {}
    }
    @Module({
      imports: [],
      providers: [Svc],
    })
    class AppModule {}
  `);
  assert.deepEqual(dynamicToken.findings, []);
  assert.ok(dynamicToken.unknown.length > 0);

  const conditionalConst = run(`
    declare const cond: boolean;
    class User {}
    class Book {}
    const picked = cond ? User : Book;
    class Svc {
      constructor(@InjectRepository(User) r: unknown) {}
    }
    @Module({
      imports: [OrmModule.forFeature([picked])],
      providers: [Svc],
    })
    class AppModule {}
  `);
  assert.deepEqual(conditionalConst.findings, []);
  assert.ok(conditionalConst.unknown.length > 0);
});

test("open exports affect importing modules without hiding local violations", () => {
  const r = run(`
    declare const extraExports: any[];
    class User {}
    class ProducerSvc {
      constructor(@InjectRepository(User) r: unknown) {}
    }
    @Module({
      imports: [],
      providers: [ProducerSvc],
      exports: [...extraExports],
    })
    class ProducerModule {}
    class ConsumerSvc {
      constructor(@InjectRepository(User) r: unknown) {}
    }
    @Module({
      imports: [ProducerModule],
      providers: [ConsumerSvc],
    })
    class ConsumerModule {}
  `);
  assert.equal(r.findings.length, 1);
  assert.match(r.findings[0].message, /ProducerModule/);
  assert.ok(r.unknown.some((g) => /ConsumerSvc/.test(g.reason)));
});

test("unregistered classes are inapplicable and empty projects reconcile cleanly", () => {
  const unreg = run(`
    class User {}
    class LooseService {
      constructor(@InjectRepository(User) r: unknown) {}
    }
  `);
  assert.deepEqual(unreg.findings, []);
  assert.deepEqual(unreg.unknown, []);
  assert.ok(unreg.evaluations.some((e) => e.outcome === "inapplicable"));

  const empty = run(`export const x = 1;`);
  assert.deepEqual(empty.findings, []);
  assert.deepEqual(empty.unknown, []);
});

test("other ways to register the same token stay unknown, unrelated providers do not", () => {
  const outcome = (inject, providers, imports = "", before = "") => {
    const r = run(`
      import { Optional } from 'sample-di';
      import { getRepositoryToken, defineEntity } from 'sample-orm';
      class User {}
      class Order {}
      const UserSchema = defineEntity({ class: User });
      ${before}
      class UsersService {
        constructor(${inject} readonly repo: unknown) {}
      }
      @Module({ imports: [${imports}], providers: [UsersService, ${providers}] })
      class UsersModule {}
    `);
    return r.evaluations
      .filter((e) => e.rule === "SAMPLE-ORM-001")
      .map((e) => e.outcome);
  };
  const user = "@InjectRepository(User)";
  const manual = "{ provide: getRepositoryToken(User), useValue: {} }";
  const data = (body) => `@Module(${body}) class DataModule {
    static register() { return { module: DataModule, imports: [OrmModule.forFeature([User])] }; }
  }`;
  for (const args of [
    [user, manual],
    [user, "{ provide: 'UserRepository', useFactory: () => ({}) }"],
    [user, "", "DataModule", data(`{ providers: [${manual}], exports: [getRepositoryToken(User)] }`)],
    [user, "", "DataModule.register()", data("{ exports: [OrmModule] }")],
    ["@Optional() " + user, ""],
    [user, "", "OrmModule.forFeature([UserSchema])"],
    ["@InjectRepository(UserSchema)", "", "OrmModule.forFeature([User])"],
    ["@InjectRepository('User')", "", "OrmModule.forFeature([User])"],
  ])
    assert.deepEqual(outcome(...args), ["unknown"], args.join(" | "));
  for (const args of [
    [user, ""],
    [user, "Order, { provide: Order, useValue: {} }, { provide: 'CACHE', useValue: {} }"],
    [user, "{ provide: CACHE, useValue: {} }", "", "const CACHE = Symbol('cache');"],
    [user, "", "OrmModule.forFeature([Order])"],
    [user, "", "DataModule", data(`{ providers: [${manual}] }`)],
  ])
    assert.deepEqual(outcome(...args), ["violation"], args.join(" | "));
});
