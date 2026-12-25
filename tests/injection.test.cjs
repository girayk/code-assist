"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { analyze, compare } = require("../.build/engine");
const { loadPacks, parsePack } = require("../.build/pack");

const bundled = loadPacks("packs");
const nest = bundled.find((p) => p.name === "nestjs");
const testing = bundled.find((p) => p.name === "nest-testing");
const SRC = "https://example.com/demo/v1.0.0/src/client.js#L1";
const rule = (id) => ({ id, source: SRC, requirement: id, fix: "Fix it." });
const client = { kind: "instance", from: "demo-lib", names: ["Client"] };
const library = parsePack({
  format: 1,
  type: "library",
  name: "demo-lib",
  dependency: "demo-lib",
  version: "1.0.0",
  requires: {},
  evidence: [SRC],
  selectors: [
    {
      ...client,
      feature: "removed",
      members: ["removed", "pool.removed"],
      fluent: ["fork"],
      prohibit: rule("DEMO-REMOVED"),
    },
    {
      ...client,
      feature: "query",
      members: ["query"],
      argumentContract: {
        argument: 0,
        test: { kind: "nonNullish" },
        rule: rule("DEMO-QUERY"),
      },
    },
    {
      ...client,
      feature: "options",
      members: ["open"],
      checks: [
        {
          argument: 0,
          fields: ["legacy"],
          expect: "absent",
          rule: rule("DEMO-OPTIONS"),
        },
      ],
    },
    {
      ...client,
      feature: "send",
      members: ["send"],
      requireAwait: rule("DEMO-AWAIT"),
    },
    {
      ...client,
      feature: "select",
      members: ["select"],
      requireChain: {
        after: ["select"],
        mustCall: ["exec"],
        rule: rule("DEMO-CHAIN"),
      },
    },
  ],
});

function run(files, versions = {}, packs = []) {
  const dependencies = {
    "demo-lib": "1.0.0",
    "other-lib": "1.0.0",
    [testing.dependency]: testing.version,
    [nest.dependency]: nest.version,
    ...nest.requires,
    ...versions,
  };
  return analyze(
    {
      "package.json": JSON.stringify({ name: "app", dependencies }),
      "package-lock.json": JSON.stringify({
        lockfileVersion: 3,
        packages: {
          "": { dependencies },
          ...Object.fromEntries(
            Object.entries(dependencies).map(([name, version]) => [
              "node_modules/" + name,
              { version },
            ]),
          ),
        },
      }),
      ...files,
    },
    [library, nest, testing, ...packs],
  );
}
const outcomes = (report, id = "DEMO-REMOVED") =>
  report.evaluations.filter((e) => e.rule === id).map((e) => e.outcome);

const head = `import { Injectable, Controller, Catch, Module, Inject, Optional } from '@nestjs/common'
import { Client } from 'demo-lib'
`;
const service = `${head}@Injectable() export class Service {
  constructor(private readonly client: Client) {}
  run() { return this.client.removed() }
}`;
const module_ = `import { Module } from '@nestjs/common'
import { Client } from 'demo-lib'
import { Service } from './service'
import * as other from 'other-lib'
`;
const app =
  module_ + "@Module({ providers: [Service] }) export class AppModule {}";
// One file with the class, one with its module.
const only = (code, extra = {}) =>
  outcomes(run({ "service.ts": head + code, "app.module.ts": app, ...extra }));
const beside = (code, extra = {}) =>
  outcomes(
    run({ "service.ts": service, "app.module.ts": module_ + code, ...extra }),
  );

test("a removed member of an injected package instance is a violation", () => {
  for (const [name, code] of Object.entries({
    service: `@Injectable() export class Service {
      constructor(private readonly client: Client) {}
      run() { return this.client.removed() }
    }`,
    guard: `@Injectable() export class Service implements CanActivate {
      constructor(private client: Client) {}
      canActivate() { if (this.enabled) { this.client.removed() } return true }
    }`,
    controller: `@Controller('items') export class Service {
      constructor(protected readonly client: Client) {}
      async read() { await this.client.removed() }
    }`,
    filter: `@Catch() export class Service {
      constructor(readonly client: Client) {}
      catch() { this.client.removed() }
    }`,
    module: `@Module({}) export class Service {
      constructor(private readonly client: Client) {}
      configure() { this.client.removed() }
    }`,
    "plain parameter": `@Injectable() export class Service {
      constructor(client: Client) { client.removed() }
    }`,
    "assigned field": `@Injectable() export class Service {
      private client: Client
      constructor(client: Client, private readonly name: string) { this.client = client }
      run() { return this.client.removed() }
    }`,
    "assigned private name": `@Injectable() export class Service {
      readonly #client
      constructor(given: Client) { this.#client = given }
      run() { return this.#client.removed() }
    }`,
    "local alias": `@Injectable() export class Service {
      constructor(private readonly client: Client) {}
      run() { const c = this.client; return c.removed() }
    }`,
    "same instance after a fluent step": `@Injectable() export class Service {
      constructor(private readonly client: Client) {}
      run() { return this.client.fork().removed() }
    }`,
    "nested member": `@Injectable() export class Service {
      constructor(private readonly client: Client) {}
      run() { return this.client.pool.removed() }
    }`,
    "type argument": `@Injectable() export class Service {
      constructor(private readonly client: Client<Driver>) {}
      run() { return this.client.removed() }
    }`,
    "base class of a package": `import { Base } from 'other-lib'
    @Injectable() export class Service extends Base {
      constructor(private readonly client: Client) { super() }
      run() { return this.client.removed() }
    }`,
  }))
    assert.deepEqual(only(code), ["violation"], name);
});

test("an injected instance is found through a local barrel and across files", () => {
  const report = run({
    "lib.ts": "export { Client as Db } from 'demo-lib'",
    "service.ts": `import { Injectable } from '@nestjs/common'
      import { Db } from './lib'
      @Injectable() export class Service {
        constructor(private readonly db: Db) {}
        run() { return this.db.removed() }
      }`,
    "app.module.ts": app,
  });
  assert.deepEqual(
    report.findings.map((f) => [f.rule, f.file, f.line]),
    [["DEMO-REMOVED", "service.ts", 5]],
  );
});

test("every kind of instance rule reads injected instances", () => {
  const report = run({
    "service.ts": `${head}@Injectable() export class Service {
  constructor(private readonly client: Client) {}
  async bad() {
    this.client.query(null)
    this.client.open({ legacy: 1 })
    this.client.send()
    await this.client.select()
  }
  async good() {
    this.client.query('q')
    this.client.open({})
    await this.client.send()
    await this.client.select().exec()
    this.client.kept()
  }
  async open(value) {
    this.client.query(value)
    this.client?.removed()
    if (value) this.client.query(null)
  }
}`,
  });
  const at = (from, to) =>
    report.evaluations
      .filter(
        (e) => e.rule.startsWith("DEMO") && e.line >= from && e.line <= to,
      )
      .map((e) => [e.rule, e.line, e.outcome])
      .sort((a, b) => a[1] - b[1]);
  assert.deepEqual(at(6, 9), [
    ["DEMO-QUERY", 6, "violation"],
    ["DEMO-OPTIONS", 7, "violation"],
    ["DEMO-AWAIT", 8, "violation"],
    ["DEMO-CHAIN", 9, "violation"],
  ]);
  assert.deepEqual(
    at(11, 16).map((e) => e[2]),
    ["pass", "pass", "pass", "pass"],
  );
  assert.deepEqual(at(18, 21), [
    ["DEMO-QUERY", 19, "unknown"],
    ["DEMO-REMOVED", 20, "inapplicable"],
    ["DEMO-QUERY", 21, "violation"],
  ]);
});

test("a provider that replaces the class makes every use unknown", () => {
  for (const code of [
    "@Module({ providers: [Service, { provide: Client, useValue: {} }] }) export class AppModule {}",
    "@Module({ providers: [Service, { provide: Client, useClass: Service }] }) export class AppModule {}",
    "@Module({ providers: [Service, { provide: Client, useFactory: () => ({}) }] }) export class AppModule {}",
    "@Module({ providers: [Service, { provide: Client, useExisting: Service }] }) export class AppModule {}",
    "@Module({ providers: [Service, { 'provide': (Client as any), useValue: {} }] }) export class AppModule {}",
    "const extra = { provide: Client, useValue: {} }; @Module({ providers: [Service, extra] }) export class AppModule {}",
    "const Alias = Client; export const extra = { provide: Alias, useValue: {} }",
    // The same class can have a second name in the package.
    "import { SqlClient } from 'demo-lib'; export const extra = { provide: SqlClient, useValue: {} }",
    "export const replace = (token, useValue) => ({ provide: token, useValue })",
    "export const replace = (provide, useValue) => ({ provide, useValue })",
    "export const extra = { provide: other.token(), useValue: {} }",
    "export const extra = { provide: process.env.X ? Client : Service, useValue: {} }",
    "const extra: any = {}; extra.provide = Client; extra.useValue = {}",
    // A list that cannot be read may contain such an object.
    "@Module({ providers: [Service, ...other.providers] }) export class AppModule {}",
    "@Module({ providers: [Service, other.provider()] }) export class AppModule {}",
    "@Module({ providers: other.providers }) export class AppModule {}",
    "import { extra } from '@app/missing'; @Module({ providers: [Service, extra] }) export class AppModule {}",
    "export class Dynamic { static register(providers) { return { module: Dynamic, providers } } }",
    "const list = [Service]; list.push(other.provider()); @Module({ providers: list }) export class AppModule {}",
    // The start option of the framework that can wrap every instance.
    "import { NestFactory } from '@nestjs/core'; NestFactory.create(Service, { instrument: { instanceDecorator: (x) => x } })",
    "import { NestFactory } from '@nestjs/core'; NestFactory.create(Service, other.options())",
  ])
    assert.deepEqual(beside(code), ["unknown"], code);
});

test("unrelated providers do not hide a violation", () => {
  for (const code of [
    "@Module({ providers: [Service, { provide: 'NAME', useValue: 1 }] }) export class AppModule {}",
    "const NAME = Symbol('name'); @Module({ providers: [Service, { provide: NAME, useValue: 1 }] }) export class AppModule {}",
    "@Module({ providers: [Service, { provide: Service, useClass: Service }] }) export class AppModule {}",
    "@Module({ providers: [Service, { provide: other.TOKEN, useValue: 1 }] }) export class AppModule {}",
    "enum Token { Name = 'name' } @Module({ providers: [Service, { provide: Token.Name, useValue: 1 }] }) export class AppModule {}",
    "export const named = (name) => ({ provide: `${name}Logger`, useValue: 1 })",
    "export const merge = (target, input) => Object.assign(target, input)",
    "export const merge = (target, key, value) => { target[key] = value }",
    // Registering the class itself still creates the package class.
    "@Module({ providers: [Service, Client] }) export class AppModule {}",
    "@Module({ imports: [other.Module.forRoot()], providers: [Service] }) export class AppModule {}",
    "const list = [Service]; @Module({ providers: [...list, ...(process.env.X ? [Service] : [])] }) export class AppModule {}",
    "import { NestFactory } from '@nestjs/core'; NestFactory.create(Service, { logger: other.logger() })",
  ])
    assert.deepEqual(beside(code), ["violation"], code);
});

test("a class that can be built with another object is unknown", () => {
  for (const code of [
    "export const manual = new Service({ removed() {} } as any)",
    "const Alias = Service; export const manual = new Alias(other.fake)",
    "export class Child extends Service { constructor() { super(other.fake) } }",
    "export class Child extends Service {}",
    "export class Child extends other.mixin(Service) {}",
    "const make = (C) => new C({}); export const manual = make(Service)",
    "class Build { static make(C, ...args) { return new C(...args) } } export const manual = Build.make(Service, {})",
    "export const all = [Service].map((C) => new C({}))",
    "export const make = (C: any = Service) => new C({})",
    "export const manual = Reflect.construct(Service, [{}])",
    "export const manual = Object.create(Service.prototype, {})",
  ])
    assert.deepEqual(beside(code), ["unknown"], code);
  for (const code of [
    `@Injectable() export class Service {
      constructor(private readonly client: Client) {}
      static create() { return new this({} as any) }
      run() { return this.client.removed() }
    }`,
    `@Injectable() export abstract class Service {
      constructor(protected readonly client: Client) {}
      run() { return this.client.removed() }
    }`,
    `import { Replace } from 'other-lib'
    @Replace() @Injectable() export class Service {
      constructor(private readonly client: Client) {}
      run() { return this.client.removed() }
    }`,
  ])
    assert.deepEqual(only(code), ["unknown"], code);
});

test("a parameter or field that may hold something else is unknown", () => {
  const cls = (parameter, body = "", before = "") =>
    `${before}@Injectable() export class Service {
      constructor(${parameter}) {}
      ${body}
      run() { return this.client.removed() }
    }`;
  for (const code of [
    cls("private readonly client?: Client"),
    cls("private readonly client: Client = other"),
    cls("@Optional() private readonly client: Client"),
    cls("@Inject('CLIENT') private readonly client: Client"),
    cls("private client: Client", "swap(x) { this.client = x }"),
    cls("private client: Client", "swap(x) { this['client'] = x }"),
    cls("private client: Client", "swap(x) { (this as any).client = x }"),
    cls("private client: Client", "swap(x) { Object.assign(this, x) }"),
    cls(
      "private client: Client",
      "swap(x) { Object.assign(this, { client: x }) }",
    ),
    cls("private client: Client", "swap(k, x) { this[k] = x }"),
    cls(
      "private client: Client",
      "swap(x) { Object.defineProperty(this, 'client', { value: x }) }",
    ),
    // The project replaces the member itself.
    cls("private client: Client", "patch() { this.client.removed = () => 1 }"),
    cls(
      "private client: Client",
      "patch() { const c = this.client; c.removed = () => 1 }",
    ),
    cls(
      "private client: Client",
      "patch() { Object.assign(this.client, { removed() {} }) }",
    ),
    cls(
      "private client: Client",
      "patch() { patch(this.client) }",
      "function patch(c) { c.removed = () => 1 }\n",
    ),
    cls(
      "private client: Client",
      "patch() { Object.setPrototypeOf(this.client, Legacy.prototype) }",
    ),
    cls(
      "private client: Client",
      "",
      "Client.prototype.removed = function () {}\n",
    ),
    cls(
      "private client: Client",
      "",
      "Client.prototype['removed'] = function () {}\n",
    ),
    cls(
      "private client: Client",
      "",
      "Object.assign(Client.prototype, { removed() {} })\n",
    ),
    cls(
      "private client: Client",
      "",
      "const proto = Client.prototype; proto.removed = function () {}\n",
    ),
    cls(
      "private client: Client",
      "",
      "declare module 'demo-lib' { interface Client { removed(): void } }\n",
    ),
    cls(
      "private client: Client",
      "",
      "class Legacy extends Client { removed() {} }\n",
    ),
    `@Injectable() export class Service {
      private client: Client
      constructor(client: Client, other: any) { this.client = client; this.client = other }
      run() { return this.client.removed() }
    }`,
    `@Injectable() export class Service {
      private client: Client
      constructor(client: Client) { this.client = client }
      swap(x) { this.client = x }
      run() { return this.client.removed() }
    }`,
    `@Injectable() export class Service {
      @Inject('CLIENT') private client: Client
      constructor(client: Client) { this.client = client }
      run() { return this.client.removed() }
    }`,
  ])
    assert.deepEqual(only(code), ["unknown"], code);
});

test("a test of the injected object or of the release is unknown", () => {
  for (const body of [
    "if (this.client instanceof Legacy) this.client.removed()",
    "if (isLegacy(this.client)) this.client.removed()",
    "if (!isLegacy(this.client)) return; this.client.removed()",
    "if (this.client.removed) this.client.removed()",
    "if ('removed' in this.client) this.client.removed()",
    "const c = this.client; if (c instanceof Legacy) c.removed()",
    "if (this.client instanceof Legacy) { const c = this.client; c.removed() }",
    "if (this.client instanceof Legacy) this.client.fork().removed()",
    "if (version.startsWith('0')) this.client.removed()",
  ])
    assert.deepEqual(
      only(`import { version } from 'demo-lib'
      @Injectable() export class Service {
        constructor(private readonly client: Client) {}
        run() { ${body} }
      }`),
      ["unknown"],
      body,
    );
  const guarded = run({
    "service.ts": `${head}@Injectable() export class Service {
      constructor(private readonly client: Client) {}
      run() {
        if (!(this.client instanceof Legacy)) return
        this.client.query(null)
        this.client.send()
        this.client.select()
      }
    }`,
  });
  assert.deepEqual(guarded.findings, []);
});

test("other objects are not treated as injected", () => {
  // A project class with the same name, erased imports and classes that no
  // framework creates.
  for (const [code, expected] of [
    [
      `@Injectable() export class Service {
      constructor(private readonly client: Wrapper) {}
      run() { return this.client.removed() }
    }
    class Wrapper extends Client { removed() {} }`,
      [],
    ],
    [
      `type Alias = Client
    @Injectable() export class Service {
      constructor(private readonly client: Alias) {}
      run() { return this.client.removed() }
    }`,
      [],
    ],
    [
      `@Injectable() export class Service {
      constructor(private readonly client: Client | Other) {}
      run() { return this.client.removed() }
    }`,
      [],
    ],
    [
      `@Injectable() export class Service<T extends Client> {
      constructor(private readonly client: T) {}
      run() { return this.client.removed() }
    }`,
      [],
    ],
    [
      `export class Service {
      constructor(private readonly client: Client) {}
      run() { return this.client.removed() }
    }`,
      ["inapplicable"],
    ],
    [
      `@Injectable() export class Service {
      run(client: Client) { return client.removed() }
    }`,
      ["inapplicable"],
    ],
  ])
    assert.deepEqual(only(code), expected, code);
  for (const line of [
    "import type { Client } from 'demo-lib'",
    "import { type Client } from 'demo-lib'",
    "import { Client } from './client'",
  ])
    assert.deepEqual(
      outcomes(
        run({
          "client.ts": "export class Client { removed() {} }",
          "service.ts": service.replace(
            "import { Client } from 'demo-lib'",
            line,
          ),
        }),
      ),
      [],
      line,
    );
});

test("the reflector of a guard is checked with the real pack", () => {
  const guard = (targets) => `import { Injectable } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
@Injectable() export class RolesGuard {
  constructor(private reflector: Reflector) {}
  canActivate(context) { return this.reflector.getAllAndOverride('roles', ${targets}) }
}`;
  for (const [targets, expected] of [
    ["undefined", "violation"],
    ["[context.getHandler(), context.getClass()]", "pass"],
    ["context.targets", "unknown"],
  ])
    assert.deepEqual(
      outcomes(run({ "roles.guard.ts": guard(targets) }), "NEST-REFLECTOR-001"),
      [expected],
      targets,
    );
});

test("signed payloads and units of injected services are checked with the real packs", () => {
  const packs = ["nest-jwt", "nest-terminus"].map((name) =>
    bundled.find((p) => p.name === name),
  );
  const check = (rule, imports, type, call) => {
    const versions = Object.fromEntries(
      packs.map((p) => [p.dependency, p.version]),
    );
    const report = run(
      {
        "service.ts": `import { Injectable } from '@nestjs/common'
import { ${type} } from '${imports}'
@Injectable() export class Service {
  constructor(private readonly it: ${type}) {}
  async run(input) { return this.it.${call} }
}`,
      },
      versions,
      packs,
    );
    return outcomes(report, rule);
  };
  for (const [call, outcome] of [
    ["sign('user', { expiresIn: '1h' })", "violation"],
    ["signAsync('user', { subject: 'x' })", "violation"],
    // The defaults of the module can contain such an option.
    ["sign('user')", "unknown"],
    ["sign('user', input)", "unknown"],
    ["sign({ sub: 1 }, { expiresIn: '1h' })", "inapplicable"],
  ])
    assert.deepEqual(
      check("NEST-JWT-001", "@nestjs/jwt", "JwtService", call),
      [outcome],
      call,
    );
  for (const [call, outcome] of [
    ["checkHeap('memory', '150 MB')", "violation"],
    ["checkHeap('memory', '150mb')", "pass"],
    ["checkHeap('memory', input)", "unknown"],
  ])
    assert.deepEqual(
      check(
        "NEST-HEALTH-002",
        "@nestjs/terminus",
        "MemoryHealthIndicator",
        call,
      ),
      [outcome],
      call,
    );
});

test("only a reviewed framework release proves the injection", () => {
  const files = { "service.ts": service, "app.module.ts": app };
  assert.deepEqual(outcomes(run(files)), ["violation"]);
  for (const { version, requires } of nest.verifiedReleases)
    assert.deepEqual(
      outcomes(run(files, { [nest.dependency]: version, ...requires })),
      ["violation"],
      version,
    );
  assert.deepEqual(outcomes(run(files, { "@nestjs/common": "12.0.0" })), [
    "inapplicable",
  ]);
  assert.deepEqual(outcomes(run(files, { "@nestjs/core": "11.0.0" })), [
    "inapplicable",
  ]);
  assert.deepEqual(
    outcomes(
      run({
        ...files,
        "tsconfig.json": '{"compilerOptions":{"emitDecoratorMetadata":false}}',
      }),
    ),
    ["unknown"],
  );
});

test("a mock in a test file neither hides the application nor is reported", () => {
  const spec = `import { Test } from '@nestjs/testing'
import { Injectable } from '@nestjs/common'
import { Client } from 'demo-lib'
import { Service } from './service'
const mock = { provide: Client, useValue: { removed() {} } }
@Injectable() class Helper {
  constructor(private readonly client: Client) {}
  run() { return this.client.removed() }
}
const build = () => Test.createTestingModule({ providers: [Service, Helper, mock] }).compile()
const chained = () => Test.createTestingModule({ providers: [Service] })
  .overrideProvider(Client).useValue({ removed() {} }).compile()
const manual = new Service({ removed() {} } as any)`;
  const report = run({
    "service.ts": service,
    "app.module.ts": app,
    "service.spec.ts": spec,
  });
  assert.deepEqual(
    report.evaluations
      .filter((e) => e.rule === "DEMO-REMOVED")
      .map((e) => [e.file, e.outcome]),
    [
      ["service.spec.ts", "unknown"],
      ["service.ts", "violation"],
    ],
  );
  // A unit test without the test container.
  assert.deepEqual(
    beside("@Module({ providers: [Service] }) export class AppModule {}", {
      "unit.spec.ts": `import { Service } from './service'
        describe('service', () => { it('runs', () => new Service({ removed() {} } as any).run()) })`,
    }),
    ["violation"],
  );
  // The same provider outside a test file belongs to the application.
  assert.deepEqual(
    beside("@Module({ providers: [Service] }) export class AppModule {}", {
      "mock.ts":
        "import { Client } from 'demo-lib'; export const mock = { provide: Client, useValue: {} }",
    }),
    ["unknown"],
  );
});

test("a broken file leaves injected instances unknown", () => {
  assert.deepEqual(
    beside("@Module({ providers: [Service] ) export class AppModule {}"),
    ["unknown"],
  );
});

test("a member that another class adds to the shared object is unknown", () => {
  for (const patch of [
    "this.client.removed = () => 1",
    "Object.assign(this.client, { removed: () => 1 })",
    "Object.defineProperty(this.client, 'removed', { value: () => 1 })",
    "Object.assign(this.client, other)",
    "Object.assign(this.client, { ...other })",
    "Object.setPrototypeOf(this.client, other.prototype)",
    "for (const key of ['removed']) (this.client as any)[key] = () => 1",
    "for (const key of ['removed']) (Client.prototype as any)[key] = () => 1",
    "Object.assign(Client.prototype, other)",
    "other.log(); extend(Client)",
  ])
    assert.deepEqual(
      beside(`import { Injectable } from '@nestjs/common'
      @Injectable() export class Compatibility {
        constructor(private readonly client: Client) {}
        onModuleInit() { ${patch} }
      }`),
      ["unknown"],
      patch,
    );
});

test("a member that the project names outside a call is unknown", () => {
  const compat = "const compat = { removed() { return 1 } }; ";
  for (const code of [
    // The changed object comes from a container, so its class is not visible.
    compat + "Object.assign(other.get(Client), compat)",
    compat + "for (const key of Object.keys(compat)) other.client[key] = compat[key]",
    compat + "export const install = (target) => Object.assign(target, compat)",
    "export const install = (target, removed) => Object.assign(target, { removed })",
    "for (const key of ['removed']) Reflect.set(other.client, key, () => 1)",
  ])
    assert.deepEqual(beside(code), ["unknown"], code);
  for (const body of [
    "legacy() { return 'removed' in this.client } run() { if (this.legacy()) this.client.removed() }",
    "get legacy() { return !!this.client.removed } run() { if (this.legacy) this.client.removed() }",
  ])
    assert.deepEqual(
      only(`@Injectable() export class Service {
        constructor(private readonly client: Client) {}
        ${body}
      }`),
      ["unknown"],
      body,
    );
  // Another call or a class with the same member says nothing about it.
  assert.deepEqual(
    beside("export class Other { removed() { return other.removed() } }"),
    ["violation"],
  );
});

test("a module of another workspace package makes every use unknown", () => {
  const code =
    "import { DbModule } from '@app/db'; @Module({ imports: [DbModule.forRoot()], providers: [Service] }) export class AppModule {}";
  assert.deepEqual(beside(code), ["unknown"]);
  assert.deepEqual(
    outcomes(
      run(
        {
          "service.ts": service,
          "app.module.ts": module_ + code,
          "packages/db/package.json": JSON.stringify({
            name: "@app/db",
            version: "1.0.0",
          }),
        },
        { "@app/db": "1.0.0" },
      ),
    ),
    ["unknown"],
  );
});

test("only the added call is a new finding", () => {
  const kept = service.replace("removed()", "kept()");
  const before = run({ "service.ts": kept, "app.module.ts": app });
  const bad = run({ "service.ts": service, "app.module.ts": app });
  assert.deepEqual(
    compare(before, bad).added.map((f) => f.rule),
    ["DEMO-REMOVED"],
  );
  assert.deepEqual(compare(bad, bad).added, []);
});
