const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze, compare } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");
const pack = loadPacks("packs").find((p) => p.name === "nestjs");
const common =
  "import {Optional,Inject,Module,Controller,Get,Injectable} from '@nestjs/common';";
function run(parent, child = "", extra = "", p = pack) {
  return analyze(
    {
      "package.json": '{"dependencies":{"@nestjs/core":"12.7.2"}}',
      "package-lock.json":
        '{"packages":{"node_modules/@nestjs/core":{"version":"12.7.2"},"node_modules/@nestjs/common":{"version":"12.7.2"}}}',
      "base.ts": common + "@Injectable() export class Base{" + parent + "}",
      "bridge.ts": "export {Base as Parent} from './base'",
      "app.ts":
        common +
        `import {NestFactory} from '@nestjs/core';import {Parent} from './bridge'
 @Controller('users')class Child extends Parent{${child}}
 @Module({controllers:[Child],providers:[{provide:'ok',useValue:1}${extra}]})class App{}
 NestFactory.create(App)`,
    },
    [p],
  );
}
const hits = (r, k) => r.map.filter((m) => m.kind === k);
test("inherited constructor and property dependencies retain child registration and base location", () => {
  const parent =
    "constructor(@Inject('users') db:any){} @Inject('ok') prop:any";
  const a = run(parent, "", ",{provide:'users',useValue:1}"),
    b = run(parent);
  assert.deepEqual(a.findings, []);
  assert.equal(hits(a, "lookup").length, 2);
  assert.equal(compare(a, b).added[0].file, "base.ts");
  assert.ok(hits(b, "lookup").every((x) => x.facts.owner.endsWith("#Child")));
  assert.equal(
    hits(
      run(parent, "", "", {
        ...pack,
        scope: { ...pack.scope, inheritance: undefined },
      }),
      "lookup",
    ).length,
    0,
  );
});
test("own constructor replaces optional flags and property metadata uses the nearest explicit key", () => {
  const parent =
    "constructor(@Optional() @Inject('parent') x:any){} @Inject('old') x:any";
  const good = run(parent, "@Inject('ok') override x:any");
  assert.deepEqual(good.findings, []);
  assert.ok(hits(good, "lookup").some((x) => x.status === "optional"));
  const own = run(
    parent,
    "constructor(@Inject('new') x:any){super(x)} @Inject('ok') override x:any",
  );
  assert.deepEqual(
    own.findings.map((x) => x.rule),
    ["NEST-DI-006"],
  );
  assert.equal(
    hits(own, "lookup").find((x) => x.key === "string:new").facts.optional,
    false,
  );
  const mixed = run(
    parent,
    "constructor(x:any){super(x)} @Inject('ok') override x:any",
  );
  assert.deepEqual(mixed.findings, []);
  assert.ok(mixed.unknown.length);
});
test("method and accessor overrides shadow inherited route and lifecycle sites", () => {
  const parent = "@Get('all') list(){} onModuleInit(){}";
  const r = run(parent);
  assert.equal(hits(r, "route")[0].key, "Get /users/all");
  assert.equal(
    hits(r, "participant")[0].facts.declaredBy,
    "declaration:base.ts#Base",
  );
  const override = run(
    parent,
    "override list(){} get onModuleInit(){return ()=>1}",
  );
  assert.equal(hits(override, "route").length, 0);
  assert.equal(hits(override, "participant").length, 0);
  const next = run(parent, "@Get('new') override list(){}");
  assert.deepEqual(
    hits(next, "route").map((x) => x.key),
    ["Get /users/new"],
  );
});

test("inherited explicit tokens stay separate from the child parameter type and optional flag", () => {
  const parent = "constructor(@Inject('users') port?:unknown){}";
  const child = "constructor(other:unknown){super(other)}";
  const required = run(parent, child);
  assert.deepEqual(
    required.findings.map((x) => x.rule),
    ["NEST-DI-006"],
  );
  assert.equal(required.findings[0].file, "base.ts");
  const replaced = run(
    parent,
    "constructor(@Inject('ok') other:unknown){super(other)}",
  );
  assert.deepEqual(replaced.findings, []);
  assert.deepEqual(
    hits(replaced, "lookup").map((x) => x.key),
    ["string:ok"],
  );
  const optional = run(
    parent,
    "constructor(@Optional() other?:unknown){super(other)}",
  );
  assert.equal(hits(optional, "lookup")[0].status, "optional");
  const uncertain = run(parent.replace("'users'", "runtime()"), child);
  assert.deepEqual(uncertain.findings, []);
  assert.equal(compare(uncertain, required).uncertain.length, 1);
});

test("an inherited class dependency list survives a constructor without emitted metadata", () => {
  const inspect = (emit, provider, decorator = "@Injectable()") =>
    analyze(
      {
        "package.json": '{"dependencies":{"@nestjs/core":"12.7.2"}}',
        "package-lock.json":
          '{"packages":{"node_modules/@nestjs/core":{"version":"12.7.2"},"node_modules/@nestjs/common":{"version":"12.7.2"}}}',
        ...(emit === undefined
          ? {}
          : {
              "tsconfig.json": JSON.stringify({
                compilerOptions: {
                  experimentalDecorators: true,
                  emitDecoratorMetadata: emit,
                },
              }),
            }),
        "base.ts":
          "import {Dependencies} from '@nestjs/common';@Dependencies('port') export class Base {}",
        "app.ts":
          common +
          `import {NestFactory} from '@nestjs/core';import {Base} from './base';
      class Mid extends Base{} ${decorator}class Reader extends Mid{constructor(){super()}}
      @Module({providers:[Reader${provider ? ",{provide:'port',useValue:1}" : ""}]})class App{}
      NestFactory.createApplicationContext(App)`,
      },
      [pack],
    );
  const outcome = (r) =>
    r.evaluations.filter((x) => x.rule === "NEST-DI-006").map((x) => x.outcome);
  const good = inspect(false, true),
    bad = inspect(false, false),
    opaque = inspect(undefined, false);
  assert.deepEqual(outcome(good), ["pass"]);
  assert.deepEqual(outcome(bad), ["violation"]);
  assert.deepEqual(outcome(opaque), ["unknown"]);
  assert.deepEqual(outcome(inspect(true, false)), []);
  assert.deepEqual(outcome(inspect(true, false, "")), ["violation"]);
  assert.deepEqual(
    compare(good, bad).added.map((x) => x.rule),
    ["NEST-DI-006"],
  );
  assert.deepEqual(
    compare(opaque, bad).uncertain.map((x) => x.rule),
    ["NEST-DI-006"],
  );
});
