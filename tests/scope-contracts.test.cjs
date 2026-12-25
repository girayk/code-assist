const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze, compare } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");
const nest = loadPacks("packs").find((p) => p.name === "nestjs");
function run(meta, extra = "", entry = "NestFactory.create(App)", p = nest) {
  return analyze(
    {
      "package.json": '{"dependencies":{"@nestjs/core":"12.7.2"}}',
      "package-lock.json":
        '{"packages":{"node_modules/@nestjs/core":{"version":"12.7.2"},"node_modules/@nestjs/common":{"version":"12.7.2"}}}',
      "app.ts": `import {Module,Controller,Get,Injectable,Scope,Sse,Inject,Optional} from '@nestjs/common'
 import {NestFactory} from '@nestjs/core'
 ${extra}
 @Module({${meta}}) class App{}
 ${entry}`,
    },
    [p],
  );
}
const ids = (r) => r.findings.map((f) => f.rule).sort();
test("custom registrations distinguish absent strategies from explicit value presence", () => {
  const check = (fields) => run("providers:[{provide:'X'," + fields + "}]");
  for (const fields of [
    "",
    "useFactory:null",
    "useExisting:undefined",
    "useClass:null",
  ])
    assert.deepEqual(ids(check(fields)), ["NEST-PRV-001"], fields);
  for (const fields of [
    "useValue:undefined",
    "useValue:null",
    "useValue:false",
    "useFactory:()=>null",
  ])
    assert.deepEqual(ids(check(fields)), [], fields);
  assert.deepEqual(ids(check("useExisting:'OTHER'")), ["NEST-DI-006"]);
  assert.deepEqual(
    ids(
      run(
        "providers:[{provide:'X',useExisting:'OTHER'},{provide:'OTHER',useValue:0}]",
      ),
    ),
    [],
  );
  for (const fields of ["...unknown()", "useClass:external()"]) {
    const r = check(fields);
    assert.deepEqual(ids(r), []);
    assert.ok(r.unknown.length);
  }
  assert.deepEqual(
    ids(run("", "@Module({providers:[{provide:'missing'}]})class Unused{}")),
    [],
  );
});
test("closed exports permit local registrations and imported modules but not a forwarded private token", () => {
  const lib =
    "@Module({providers:[{provide:'KEY',useValue:0}],exports:['KEY']}) class Lib{}";
  const check = (x) => run("imports:[Lib],exports:[" + x + "]", lib);
  assert.deepEqual(ids(check("Lib")), []);
  assert.deepEqual(ids(check("'KEY'")), ["NEST-MOD-009"]);
  assert.deepEqual(
    ids(run("providers:[{provide:'KEY',useValue:undefined}],exports:['KEY']")),
    [],
  );
  assert.deepEqual(ids(run("providers:[...unknown()],exports:['KEY']")), []);
  assert.deepEqual(ids(run("exports:[unknown()]")), []);
});
test("only direct mandatory default-scope factory rings of verified sizes are actionable", () => {
  const factory = (key, other, extra = "") =>
    `{provide:'${key}',useFactory:()=>0,inject:[${other}]${extra}}`;
  const check = (a, b, c = "") =>
    run("providers:[" + [a, b, c].filter(Boolean).join(",") + "]");
  const a = factory("a", "'b'"),
    b = factory("b", "'a'");
  const two = check(a, b);
  assert.deepEqual(ids(two), ["NEST-CIRC-002"]);
  assert.equal(compare(two, check(b, a)).added.length, 0);
  assert.deepEqual(ids(check(a, factory("b", "'c'"), factory("c", "'a'"))), [
    "NEST-CIRC-003",
  ]);
  for (const x of [
    factory("a", "{token:'b',optional:true}"),
    factory("a", "'b'", ",scope:Scope.REQUEST"),
    factory("a", "runtime()"),
    "{provide:'a',useValue:1}",
  ])
    assert.deepEqual(ids(check(x, b)), [], x);
});
test("lifetime checks use the selected application instance and actual class origin", () => {
  const check = (scope, method = "get", arg = "A", opts = "") =>
    run(
      "providers:[A]",
      `@Injectable({scope:${scope}}) class A{}`,
      `const ctx=await NestFactory.createApplicationContext(App);ctx.${method}(${arg}${opts})`,
    );
  assert.deepEqual(ids(check("Scope.REQUEST")), ["NEST-DI-002"]);
  assert.deepEqual(ids(check("Scope.TRANSIENT")), ["NEST-DI-003"]);
  for (const r of [
    check("Scope.REQUEST", "resolve"),
    check("Scope.DEFAULT"),
    check("user.REQUEST"),
    check("Scope.TRANSIENT", "get", "runtime()"),
    check("Scope.REQUEST", "get", "A", ",{strict:true}"),
  ])
    assert.deepEqual(ids(r), []);
  assert.ok(check("user.REQUEST").unknown.length);
});
test("web handler registration distinguishes inherited, composed, standalone and missing metadata", () => {
  const check = (body, entry) => run("controllers:[C]", body, entry);
  assert.deepEqual(ids(check("class C{}")), ["NEST-CTRL-002"]);
  for (const r of [
    check("@Controller()class Base{} class C extends Base{}"),
    check("@compose()class C{}"),
    check("class C{}", "NestFactory.createApplicationContext(App)"),
  ])
    assert.deepEqual(ids(r), []);
  assert.ok(check("@compose()class C{}").unknown.length);
});
test("a host list is inspected only on a registered web route", () => {
  const check = (hosts, handler = "@Get()read(){}") =>
    run("controllers:[C]", `@Controller({host:[${hosts}]})class C{${handler}}`);
  assert.deepEqual(ids(check("'example.org',null")), ["NEST-CTRL-003"]);
  for (const r of [
    check("'example.org'"),
    check("/abc/"),
    check("runtime()"),
    check("0", ""),
  ])
    assert.deepEqual(ids(r), []);
  assert.ok(check("runtime()").unknown.length);
});
test("direct configured middleware inspects truthy values at the final builder call", () => {
  const check = (values, suffix = ".forRoutes('x')") =>
    run(
      "",
      `import {MiddlewareConsumer} from '@nestjs/common';class M{use(){}};@Module({})class Site{configure(c:MiddlewareConsumer){c.apply(${values})${suffix}}}`,
      "NestFactory.create(Site)",
    );
  assert.deepEqual(ids(check("{use(){}}")), ["NEST-MW-001"]);
  for (const r of [
    check("M,undefined,[null,()=>1]"),
    check("runtime()"),
    check("{}", ""),
  ])
    assert.deepEqual(ids(r), []);
});
for (const [family, plural, member] of [
  ["GUARD", "Guards", "canActivate"],
  ["PIPE", "Pipes", "transform"],
  ["INT", "Interceptors", "intercept"],
  ["FILTER", "Filters", "catch"],
]) {
  test(
    plural + " use different contracts for decorator and direct registration",
    () => {
      const check = (args, global = false, source = "@nestjs/common") =>
        run(
          "",
          `import {Use${plural} as Attach} from '${source}'
 class Good{${member}(){}}
 class Static{static ${member}(){}}
 ${global ? "" : "class C{@Attach(" + args + ")work(){}}"}`,
          global
            ? "const app=await NestFactory.create(App);app.useGlobal" +
                plural +
                "(" +
                args +
                ")"
            : "NestFactory.create(App)",
        );
      const id = "NEST-" + family + "-001";
      for (const arg of [
        "null",
        "false",
        "{}",
        "... [Good,{}]",
        "{" + member + ":4}",
      ])
        assert.deepEqual(ids(check(arg)), [id], arg);
      for (const arg of [
        "Good",
        "{" + member + "(){}}",
        "()=>true",
        "... [Good]",
      ])
        assert.deepEqual(ids(check(arg)), [], arg);
      assert.deepEqual(ids(check("{}", false, "other")), []);
      const opaque = check("dynamic()");
      assert.ok(opaque.unknown.length);
      assert.deepEqual(ids(opaque), []);
      assert.equal(compare(opaque, check("{}")).uncertain.length, 1);
      assert.deepEqual(
        ids(check("Good", true)),
        family === "FILTER" ? [] : ["NEST-" + family + "-002"],
      );
      for (const arg of ["null", "Static", "{" + member + "(){}}"])
        assert.deepEqual(ids(check(arg, true)), [], arg);
    },
  );
}
test("a renamed callable contract comes entirely from pack data", () => {
  const p = structuredClone(nest);
  const s = p.selectors.find((x) => x.names.includes("UseGuards"));
  s.items.member = "custom";
  const check = (v) =>
    run(
      "",
      `import {UseGuards} from '@nestjs/common';@UseGuards({${v}(){}})class C{}`,
      "NestFactory.create(App)",
      p,
    );
  assert.deepEqual(ids(check("canActivate")), ["NEST-GUARD-001"]);
  assert.deepEqual(ids(check("custom")), []);
});
test("registration precedence prevents requests from a discarded strategy", () => {
  const check = (fields, code = "class X{}") =>
    run("providers:[{provide:'svc'," + fields + "}]", code);
  const factory = "useFactory:()=>0,inject:[null]";
  for (const row of [
    "useClass:X," + factory,
    "useValue:undefined," + factory,
    "useClass:unknown()," + factory,
    "useValue:0,useExisting:'missing'",
  ])
    assert.deepEqual(ids(check(row)), [], row);
  assert.deepEqual(ids(check("useExisting:'other'," + factory)), [
    "NEST-DI-001",
  ]);
  for (const row of [
    "useFactory(){}",
    "['use'+'Value']:undefined",
    "...{useValue:null}",
    "useFactory",
  ])
    assert.deepEqual(ids(check(row, "const useFactory=()=>0")), []);
});
test("overrides, shadowed enum imports and duplicated active lifetimes remain inconclusive", () => {
  const code = "@Injectable({scope:Scope.REQUEST}) class A{}";
  const call = "const app=await NestFactory.create(App);app.get(A)";
  for (const meta of [
    "providers:[A,{provide:A,useClass:A,scope:Scope.DEFAULT}]",
    "providers:[{provide:A,useClass:A,scope:Scope.DEFAULT}]",
    "providers:[A],imports:[Lib]",
  ])
    assert.deepEqual(
      ids(run(meta, code + "@Module({providers:[A]})class Lib{}", call)),
      [],
    );
  assert.deepEqual(
    ids(
      run(
        "providers:[A]",
        code,
        call.replace("app.get", "app.get=other;app.get"),
      ),
    ),
    [],
  );
});
