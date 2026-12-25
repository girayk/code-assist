const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze, compare } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");

const packs = loadPacks("packs");
const deps = { "@nestjs/common": "12.7.2", "@nestjs/core": "12.7.2", "ext-orm": "1.0.0" };
const base = {
  "package.json": JSON.stringify({ name: "demo", dependencies: deps }),
  "package-lock.json": JSON.stringify({
    lockfileVersion: 3,
    packages: Object.fromEntries(
      Object.entries(deps).map(([name, version]) => ["node_modules/" + name, { version }]),
    ),
  }),
  "tsconfig.json":
    '{"compilerOptions":{"experimentalDecorators":true,"emitDecoratorMetadata":true}}',
};
// ItemsController needs PageService. Only the options decide who supplies it.
function app({ imports = "", extra = "", providers = "", service = "@Injectable()", files = {} }) {
  return {
    ...base,
    "src/page.service.ts": `import { Injectable } from '@nestjs/common'; import { Auto } from 'ext-orm'; import { Own } from './own';
${service} export class PageService {}`,
    "src/items.module.ts": `import { Controller, Module } from '@nestjs/common'; import { PageService } from './page.service';
@Controller() export class ItemsController { constructor(private readonly page: PageService) {} }
@Module({ controllers: [ItemsController], providers: [${providers}] }) export class ItemsModule {}`,
    "src/app.module.ts": `import { Module } from '@nestjs/common'; import { NestFactory } from '@nestjs/core'; import { OrmModule, OrmFeature } from 'ext-orm';
import { ItemsModule } from './items.module'; import { PageService } from './page.service'; import { User } from './user'; import { settings } from './settings'; import defaults from './defaults';
${extra}
@Module({ imports: [${imports}] }) export class AppModule {}
void NestFactory.create(AppModule);`,
    "src/user.ts": "export class User {}",
    "src/settings.ts": "export const settings = { name: 'demo' };",
    "src/defaults.ts":
      "import { define } from 'ext-orm'; import { User } from './user'; export default define({ entities: [User] });",
    "src/own.ts": "export const Own = () => () => {};",
    ...files,
  };
}
const outcome = (input) =>
  analyze(app(input), packs)
    .evaluations.filter((e) => e.rule === "NEST-DI-006")
    .map((e) => e.outcome);

test("a module of a dependency does not hide a missing provider of the project", () => {
  const extra =
    "const named = (name: string) => { const say = () => name; return say(); };";
  for (const imports of [
    "ItemsModule",
    "OrmModule, ItemsModule",
    "OrmModule.forRoot({ name: 'demo' }), ItemsModule",
    "OrmModule.forRoot(settings), ItemsModule",
    "OrmModule.forRoot({ ...defaults, name: settings.name }), ItemsModule",
    "OrmModule.forRootAsync({ useFactory: () => ({ name: process.env.NAME }) }), ItemsModule",
    "OrmModule.forFeature([User]), ItemsModule",
    "OrmModule.forRoot({ entities: ['dist/**/*.entity.js'] }), ItemsModule",
    // The functions get their values from code that is followed.
    "OrmModule.forRoot({ name: named('demo') }), ItemsModule",
  ])
    assert.deepEqual(outcome({ imports, extra }), ["violation"], imports);
});

test("a provider with an unreadable class or factory only answers for its own key", () => {
  const extra = "class Fast {} class Slow {}";
  for (const provider of [
    "{ provide: 'STORE', useClass: process.env.FAST === '1' ? Fast : Slow }",
    "{ provide: 'STORE', useFactory: createStore }",
  ]) {
    const imports = "StoreModule, ItemsModule";
    const app = (key) => ({
      imports,
      extra:
        extra +
        " import { createStore } from 'ext-orm'; @Module({ providers: [" +
        provider.replace("'STORE'", key) +
        "] }) class StoreModule {}",
    });
    assert.deepEqual(outcome(app("'STORE'")), ["violation"], provider);
    // This key can be the missing class.
    assert.deepEqual(outcome(app("settings.key")), ["unknown"], provider);
  }
});

test("only code that the application loads can hand the class over", () => {
  const imports = "OrmModule.forRoot(settings), ItemsModule";
  const files = {
    "src/change.ts":
      "import { settings } from './settings'; import { PageService } from './page.service'; Object.assign(settings, { use: PageService });",
    "src/index.ts": "export * from './change'; export const ready = true;",
  };
  assert.deepEqual(outcome({ imports, files }), ["violation"]);
  for (const extra of [
    "import './change';",
    "import { ready } from './index';",
    "void import('./change');",
    "void import(process.env.PLUGIN);",
    "require('./change');",
  ])
    assert.deepEqual(outcome({ imports, files, extra }), ["unknown"], extra);
});

test("only a pattern that fits the file lets a dependency load it", () => {
  const imports = "OrmModule.forRoot({ load: [pattern] }), ItemsModule";
  for (const [pattern, expected] of [
    ["dist/**/*.js", "unknown"],
    ["**/*.{service,entity}.{ts,js}", "unknown"],
    ["**/{item,{user,page}.service}.js", "unknown"],
    ["**/!(*.spec).js", "unknown"],
    ["src/*", "unknown"],
    ["**/page.*", "unknown"],
    ["**/*.{entity,schema}.js", "violation"],
    ["image/*", "violation"],
    ["*", "violation"],
    ["select count(*) from pages, items", "violation"],
    ["}; filename*=UTF-8", "violation"],
    ["\\d+(?:-\\d+)*", "violation"],
  ])
    assert.deepEqual(
      outcome({ imports, extra: "const pattern = " + JSON.stringify(pattern) + ";" }),
      [expected],
      pattern,
    );
});

test("a package that gets the settings can only store what the project passes", () => {
  const imports = "OrmModule.forRoot({ name: settings.name }), ItemsModule";
  const files = (call) => ({
    "src/settings.ts":
      "import { define } from 'ext-orm'; import { PageService } from './page.service'; export const settings: any = { name: 'demo' }; const other = settings; export default " +
      call,
  });
  assert.deepEqual(
    outcome({ imports, files: files("define({ name: settings.name });") }),
    ["violation"],
  );
  for (const call of [
    "define(settings, PageService);",
    "[define({ of: settings.name }), define({ of: other }, PageService)];",
  ])
    assert.deepEqual(outcome({ imports, files: files(call) }), ["unknown"], call);
});

test("the provider stays unknown when the dependency can know the class", () => {
  for (const [reason, input] of Object.entries({
    argument: { imports: "OrmModule.forRoot({ providers: [PageService] }), ItemsModule" },
    "through a class": {
      imports: "OrmModule.forFeature([User]), ItemsModule",
      files: {
        "src/user.ts":
          "import { Entity } from 'ext-orm'; import { PageService } from './page.service'; @Entity({ repository: () => PageService }) export class User {}",
      },
    },
    "through a constant": {
      imports: "OrmModule.forRoot(settings), ItemsModule",
      files: {
        "src/settings.ts":
          "import { PageService } from './page.service'; export const settings = { use: PageService };",
      },
    },
    "through a default export": {
      imports: "OrmModule.forRoot({ ...defaults }), ItemsModule",
      files: {
        "src/defaults.ts":
          "import { PageService } from './page.service'; export default { use: PageService };",
      },
    },
    "through a parameter": {
      imports: "itemsOf(PageService)",
      extra:
        "const itemsOf = (value: any) => ({ module: ItemsModule, imports: [OrmModule.forRoot({ use: value })] });",
    },
    "through a function that writes": {
      imports: "OrmModule.forRoot(settings), ItemsModule",
      extra:
        "const use = (value: any) => { Object.assign(settings, { value }); }; use(PageService);",
    },
    "through a function that is also called elsewhere": {
      imports: "OrmModule.forRoot({ name: use(1) }), ItemsModule",
      extra:
        "const store: any = {}; const use = (value: any) => { store.last = value; return store; }; use(PageService);",
    },
    "a file pattern": {
      imports: "OrmModule.forRoot({ load: ['dist/**/*.service{.ts,.js}'] }), ItemsModule",
    },
    "a pattern in a template": {
      imports: "OrmModule.forRoot({ load: [`${__dirname}/**/*.js`] }), ItemsModule",
    },
    "a lazy import": {
      imports: "OrmModule.forRoot({ load: () => import('./page.service') }), ItemsModule",
    },
    "a decorator of the dependency": {
      imports: "OrmModule.forRoot(), ItemsModule",
      service: "@Auto() @Injectable()",
    },
    "an own decorator": { imports: "OrmModule.forRoot(), ItemsModule", service: "@Own() @Injectable()" },
    "a module that cannot be read": { imports: "...globalThis.more, OrmModule.forRoot(), ItemsModule" },
  }))
    assert.deepEqual(outcome(input), ["unknown"], reason);
});

test("another package of the repository only supplies a class that it can load", () => {
  const outcomes = (report) =>
    report.evaluations.filter((e) => e.rule === "NEST-DI-006").map((e) => e.outcome);
  const files = {
    ...app({ imports: "OrmModule.forRoot(), ItemsModule" }),
    "orm/package.json": '{"name":"ext-orm","dependencies":{"ext-core":"*","zod":"4.0.0"}}',
    "core/package.json": '{"name":"ext-core"}',
    "core/src/index.ts": "export const core = 1;",
  };
  const index = "orm/src/index.ts";
  const closed = {
    ...files,
    [index]:
      "import 'node:fs'; import 'zod'; import 'ext-core'; import './own'; export class OrmModule {}",
    "orm/src/own.ts": "export * from 'ext-orm/other'; void import('./index');",
  };
  const before = analyze(closed, packs);
  assert.deepEqual(outcomes(before), ["violation"]);
  for (const edit of [
    { [index]: "export * from '../../src/page.service';" },
    { [index]: "import 'demo/src/page.service';" },
    { [index]: "import '@app/page.service';" },
    { [index]: "void import(process.env.PLUGIN);" },
    { [index]: "require(`./${name}`);" },
    { "orm/src/more.ts": "import '../../src/page.service';" },
    { "core/src/index.ts": "import '../../src/page.service';" },
  ]) {
    const next = { ...closed, ...edit };
    const report = analyze(next, packs);
    assert.deepEqual(outcomes(report), ["unknown"], JSON.stringify(edit));
    // A kept result must notice the change in the other package.
    assert.deepEqual(
      analyze(next, packs, {}, { report: before, changed: Object.keys(edit) }),
      report,
    );
  }
  // Without its sources nothing is known about it.
  assert.deepEqual(outcomes(analyze(files, packs)), ["unknown"]);
});

test("an unknown start of the application does not hide a provider that was there", () => {
  const files = {
    "src/tool.ts":
      "import { NestFactory } from '@nestjs/core'; void NestFactory.create(globalThis.other);",
  };
  const report = (providers, more = {}) =>
    analyze(app({ imports: "ItemsModule", providers, files: { ...files, ...more } }), packs);
  const before = report("PageService");
  assert.ok(before.unknown.some((u) => u.reason === "Unknown application entry"));
  const after = report("");
  assert.deepEqual(
    compare(before, after).added.map((f) => f.rule),
    ["NEST-DI-006"],
  );
  // Without the old result, the violation may be older than the edit.
  const unclear = {
    ...before,
    evaluations: before.evaluations.filter((e) => e.rule !== "NEST-DI-006"),
  };
  assert.deepEqual(compare(unclear, after).added, []);
  assert.equal(compare(unclear, after).uncertain.length, 1);
});

test("deleting a provider next to a module of a dependency is a new violation", () => {
  const imports = "OrmModule.forRoot(settings), ItemsModule";
  const before = analyze(app({ imports, providers: "PageService" }), packs);
  assert.deepEqual(before.findings, []);
  const diff = compare(before, analyze(app({ imports }), packs));
  assert.deepEqual(
    diff.added.map((f) => [f.rule, f.file]),
    [["NEST-DI-006", "src/items.module.ts"]],
  );
  assert.deepEqual(diff.uncertain, []);
});
