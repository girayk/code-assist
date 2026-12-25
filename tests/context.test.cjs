const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze, compare } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");
const packs = loadPacks("packs");
function run(code, extra = {}, names = ["nestjs"]) {
  const active = packs.filter((p) => names.includes(p.name));
  const dependencies = Object.assign(
    {},
    ...active.map((p) => ({ [p.dependency]: p.version, ...p.requires })),
  );
  return analyze(
    {
      "package.json": JSON.stringify({ dependencies }),
      "package-lock.json": JSON.stringify({
        packages: Object.fromEntries(
          Object.entries(dependencies).map(([key, version]) => [
            "node_modules/" + key,
            { version },
          ]),
        ),
      }),
      "app.ts": `import {Module, Injectable, Inject, Scope, Controller} from '@nestjs/common'
 import {NestFactory as F} from '@nestjs/core'
 @Injectable({scope:Scope.REQUEST}) class Scoped{}
 class Reader{constructor(@Inject("SERVICE") x:any){}}
 @Module({providers:[{provide:"SERVICE",useValue:1}],exports:["SERVICE"]})class Lib{}
 ${code}`,
      ...extra,
    },
    active,
  );
}
const ids = (r) => r.findings.map((x) => x.rule).sort();
test("entry metadata accepts promised helpers and resolves each application separately", () => {
  const a = run(
    "const meta=async()=>({imports:[Lib],providers:[Reader]});const ok=await F.createApplicationContext(meta());const bad=await F.createApplicationContext({providers:[Reader]})",
  );
  assert.deepEqual(ids(a), ["NEST-DI-006"]);
  const lookups = a.map.filter((x) => x.kind === "lookup");
  assert.deepEqual(lookups.map((x) => x.status).sort(), [
    "missing",
    "resolved",
  ]);
  assert.equal(new Set(lookups.map((x) => x.facts.root)).size, 2);
  assert.deepEqual(
    ids(
      run(
        "const app=await F.createApplicationContext(Promise.resolve({providers:[Scoped]}));app.get(Scoped)",
      ),
    ),
    ["NEST-DI-002"],
  );
  assert.deepEqual(ids(run("F.create({controllers:[Reader],imports:[Lib]})")), [
    "NEST-CTRL-002",
  ]);
  assert.deepEqual(
    ids(
      run("F.createApplicationContext({controllers:[Reader],imports:[Lib]})"),
    ),
    [],
  );
});
test("metadata key validation honors module overloads and uncertain projections", () => {
  const check = (value) => run("F.createApplicationContext(" + value + ")");
  for (const value of [
    "{controller:[]}",
    "Promise.resolve({extra:true})",
    "{...{extra:true}}",
  ])
    assert.deepEqual(ids(check(value)), ["NEST-CTX-001"], value);
  for (const value of [
    "{module:Lib,extra:true}",
    "{forwardRef:()=>Lib}",
    "{imports:[Lib]}",
    "{...dynamic(),bad:1}",
    "opaque()",
  ])
    assert.deepEqual(ids(check(value)), [], value);
  assert.equal(
    compare(check("runtime()"), check("{bad:true}")).uncertain.length,
    1,
  );
});
test("inline factory injection requests keep comparison identity after line insertions", () => {
  const code =
    "const app=await F.createApplicationContext({providers:[{provide:'A',useFactory:()=>1,inject:['B']}]})";
  const before = run(code);
  assert.deepEqual(ids(before), ["NEST-DI-006"]);
  assert.deepEqual(compare(before, run("const x=0;\n" + code)).added, []);
});
test("curried tokens keep independent capture environments through a barrel and callback", () => {
  const project = (name) =>
    run(
      `import {token} from './index'
 const users=token("USER"), orders=token("ORDER")
 class Client{constructor(@Inject(users()) a:any,@Inject(orders()) b:any){}}
 const bind=(prefix:string)=>(suffix:string)=>({provide:prefix+'_'+suffix,useValue:1})
 @Module({providers:[Client,...["SERVICE"].map(bind("${name}")),{provide:orders(),useValue:0}]})class App{}
 F.create(App)`,
      {
        "index.ts": "export {make as token} from './keys'",
        "keys.ts":
          "export function make(name){const base=name+'_';return (suffix='SERVICE')=>base+suffix}",
      },
    );
  const good = project("USER"),
    bad = project("MOVED");
  assert.deepEqual(
    good.map
      .filter((x) => x.kind === "lookup")
      .map((x) => x.key)
      .sort(),
    ["string:ORDER_SERVICE", "string:USER_SERVICE"],
  );
  assert.deepEqual(ids(good), []);
  assert.deepEqual(
    compare(good, bad).added.map((f) => f.rule),
    ["NEST-DI-006"],
  );
});
test("async closure factories settle at the caller and preserve mutations as gaps", () => {
  const test = (code) => run(code + ";F.createApplicationContext(meta())");
  const good = test(
    "const make=(x)=>async()=>({providers:[Reader,{provide:x,useValue:0}]});const meta=make('SERVICE')",
  );
  assert.ok(
    good.map.some((x) => x.kind === "lookup" && x.status === "resolved"),
  );
  assert.deepEqual(
    ids(
      test(
        "const make=(x)=>async()=>({providers:[Reader,{provide:x,useValue:0}]});const meta=make('OTHER')",
      ),
    ),
    ["NEST-DI-006"],
  );
  const r = test(
    "const state={key:'OTHER'};const make=(x)=>()=>({providers:[Reader,{provide:x.key,useValue:0}]});const meta=make(state);state.key='SERVICE'",
  );
  assert.deepEqual(ids(r), []);
  assert.ok(r.unknown.length);
});
test("application lookups follow invoked bootstrap bodies, aliases and helper parameters", () => {
  const main = (body) =>
    run(
      `import {read} from './reader';async function main(){const app=await F.createApplicationContext({providers:[Scoped]});${body}}main()`,
      { "reader.ts": "export function read(ctx,token){return ctx.get(token)}" },
    );
  for (const body of [
    "const copy=app;const x=copy.get(Scoped)",
    "return app.get(Scoped)",
    "return read(app,Scoped)",
  ])
    assert.deepEqual(ids(main(body)), ["NEST-DI-002"], body);
  for (const body of [
    "if(false)app.get(Scoped)",
    "const fake=make();read(fake,Scoped)",
    "const f=()=>app.get(Scoped)",
    "app.get=other;read(app,Scoped)",
    "return;app.get(Scoped)",
  ])
    assert.deepEqual(ids(main(body)), [], body);
  assert.deepEqual(
    ids(
      run(
        "async function unused(){const app=await F.createApplicationContext({providers:[Scoped]});app.get(Scoped)}",
      ),
    ),
    [],
  );
});
test("compiled test contexts apply explicit value overrides before scoped get", () => {
  const check = (ops = "", call = "get", providers = "Scoped") =>
    run(
      `import {Test as T} from '@nestjs/testing';class Other{}
 const app=await T.createTestingModule({providers:[${providers}]})${ops}.compile()
 app.${call}(Scoped)`,
      {},
      ["nest-testing"],
    );
  for (const ops of ["", ".overrideProvider(Other).useValue({})"])
    assert.deepEqual(ids(check(ops)), ["NEST-TEST-001"]);
  for (const r of [
    check(".overrideProvider(Scoped).useValue({})"),
    check(".overrideProvider(Scoped).useClass(Other)"),
    check("", "resolve"),
    check("", "get", "Other"),
    check(".overrideProvider(dynamic()).useValue({})"),
  ])
    assert.deepEqual(ids(r), []);
  assert.ok(check(".overrideProvider(dynamic()).useValue({})").unknown.length);
});
const graph = (body, pack, lib = {}) =>
  run(
    `
import {CommandHandler as Cmd} from '@nestjs/cqrs'
import {Processor} from '@nestjs/bullmq'
import {WebSocketGateway as Gateway} from '@nestjs/websockets'
import {ScheduleModule as Jobs, Cron, Interval, Timeout} from '@nestjs/schedule'
class Message{}
${body}`,
    lib,
    [pack],
  );
test("integration scopes merge promised factories with declarations and preserve override uncertainty", () => {
  const check = (extra, boot = "F.create({imports:[Feature.bind()]})") =>
    graph(
      `@Cmd(Message)class Handler{}
 @Module({providers:[Handler]})class Feature{static async bind(){return {module:Feature,providers:[${extra}]}}}
 ${boot}`,
      "nest-cqrs",
    );
  assert.deepEqual(ids(check("Reader")), ["NEST-CQRS-001"]);
  assert.deepEqual(ids(check("{provide:Handler,useValue:{}}")), []);
  assert.deepEqual(ids(check("...other()")), []);
  assert.deepEqual(ids(check("", "F.create(Lib)")), []);
  assert.deepEqual(
    ids(
      graph(
        "@Processor('work')class P{} F.createApplicationContext(Promise.resolve({providers:[P]}))",
        "nest-bullmq",
      ),
    ),
    ["NEST-QUEUE-001"],
  );
});
test("socket port overloads need a registered provider and a started web application", () => {
  const check = (
    arg,
    boot = "const app=await F.create(App);await app.listen(3000)",
    providers = "Server",
  ) =>
    graph(
      `@Gateway(${arg})class Server{}
 @Module({providers:[${providers}]})class App{}${boot}`,
      "nest-websockets",
    );
  for (const arg of ["'80'", "1.5,{}", "2.25"])
    assert.deepEqual(ids(check(arg)), ["NEST-WS-002"], arg);
  for (const arg of [
    "",
    "0",
    "80",
    "null",
    "undefined",
    "{path:'/a'}",
    "environment()",
  ])
    assert.deepEqual(ids(check(arg)), [], arg);
  for (const r of [
    check("1.5", "F.createApplicationContext(App)"),
    check("1.5", "F.create(App)"),
    check("1.5", "const app=await F.create(App);app.init()", "Reader"),
  ])
    assert.deepEqual(ids(r), []);
});
const jobs = (
  first,
  second,
  config = "",
  finish = "F.createApplicationContext(App)",
  classPrefix = "@Injectable()",
  extra = "",
) =>
  graph(
    `
 const name='sync'
 @Injectable()class One{@${first} a(){}}
 ${classPrefix} class Two{@${second} b(){}}
 @Module({providers:[One]})class A{}
 @Module({imports:[Jobs.forRoot(${config}),A,A],providers:[Two]})class App{}
 ${extra} ${finish}`,
    "nest-schedule",
  );
test("scheduler duplicate names use the active registry, kind and options", () => {
  for (const [marker, id, setting] of [
    ["Cron('* * * * *',{name})", "001", "cronJobs"],
    ["Interval(name,50)", "002", "intervals"],
    ["Timeout(name,1)", "003", "timeouts"],
  ]) {
    const r = jobs(marker, marker);
    assert.deepEqual(ids(r), ["NEST-SCHED-" + id]);
    assert.ok(r.findings[0].related.length);
    assert.deepEqual(ids(jobs(marker, marker, "{" + setting + ":false}")), []);
    assert.deepEqual(
      ids(
        jobs(
          marker,
          marker,
          "{}",
          "const app=await F.create(App);await app.init()",
        ),
      ),
      ["NEST-SCHED-" + id],
    );
    for (const r of [
      jobs(marker, marker, "runtime()"),
      jobs(marker, marker, "", "F.create(App)"),
      jobs(marker, marker, "", undefined, "@Injectable({scope:Scope.REQUEST})"),
      jobs(marker, marker, "", "F.createApplicationContext(A)"),
    ])
      assert.deepEqual(ids(r), []);
  }
  assert.deepEqual(ids(jobs("Interval(name,7)", "Timeout(name,2)")), []);
  assert.deepEqual(ids(jobs("Interval(7)", "Interval(7)")), []);
  assert.deepEqual(
    ids(jobs("Interval('__proto__',1)", "Interval('__proto__',2)")),
    ["NEST-SCHED-002"],
  );
});
test("separate entry roots cannot share a scheduler registry or activate a dormant job", () => {
  const body = `class A{@Interval('x',20) run(){}}class B{@Interval('x',30)run(){}}
 @Module({imports:[Jobs.forRoot()],providers:[A]})class First{}
 @Module({imports:[Jobs.forRoot()],providers:[B]})class Second{}
 F.createApplicationContext(First);F.createApplicationContext(Second)`;
  assert.deepEqual(ids(graph(body, "nest-schedule")), []);
  assert.deepEqual(
    ids(
      graph(
        body
          .replaceAll("Jobs.forRoot()", "Lib")
          .replace("providers:[A]", "providers:[A,B]"),
        "nest-schedule",
      ),
    ),
    [],
  );
});
test("abrupt and recursive dispatch paths cannot prove a later lookup", () => {
  for (const body of [
    "loop(ctx);ctx.get(Scoped)",
    "throw Error()",
    "if(stop)return;ctx.get(Scoped)",
  ]) {
    const r = run(
      "function loop(ctx){" +
        body +
        "}const app=await F.createApplicationContext({providers:[Scoped]});loop(app);app.get(Scoped)",
    );
    assert.deepEqual(ids(r), [], body);
    assert.ok(r.unknown.length);
  }
});
test("a verified static test override is a comparable baseline", () => {
  const check = (ops) =>
    run(
      "import {Test} from '@nestjs/testing';const ctx=await Test.createTestingModule({providers:[Scoped]})" +
        ops +
        ".compile();ctx.get(Scoped)",
      {},
      ["nest-testing"],
    );
  assert.deepEqual(
    compare(
      check(".overrideProvider(Scoped).useValue({})"),
      check(""),
    ).added.map((x) => x.rule),
    ["NEST-TEST-001"],
  );
  assert.deepEqual(
    compare(check(".overrideProvider(unresolved()).useValue({})"), check(""))
      .added,
    [],
  );
});
test("application discovery requires a reached startup and excludes preview registries", () => {
  const interval = "Interval(name,1)";
  const check = (entry) => jobs(interval, interval, "", entry);
  for (const call of [
    "function unused(){F.createApplicationContext(App)}",
    "if(false)F.createApplicationContext(App)",
    "F.createApplicationContext(App,{preview:true})",
    "async function go(){if(flag)return;await F.createApplicationContext(App)}go()",
  ])
    assert.deepEqual(ids(check(call)), [], call);
  const active = check(
    "async function go(){await F.createApplicationContext(App)}go()",
  );
  assert.deepEqual(ids(active), ["NEST-SCHED-002"]);
  assert.deepEqual(
    compare(
      active,
      check(
        "async function go(){await F.createApplicationContext(App)}go();const unrelated=1",
      ),
    ).added,
    [],
  );
  assert.deepEqual(
    ids(
      run(
        "function unused(){F.createApplicationContext({providers:[Reader]})}",
      ),
    ),
    [],
  );
});
test("identical class tokens in different bootstraps retain their own lookup lifetime", () => {
  const project = (body) =>
    run(`function read(app,t){return app.get(t)}
 const first=await F.createApplicationContext({providers:[Scoped]})
 const second=await F.createApplicationContext({providers:[{provide:Scoped,useValue:{}}]})
 ${body}`);
  assert.deepEqual(ids(project("read(second,Scoped)")), []);
  assert.deepEqual(ids(project("read(first,Scoped);read(second,Scoped)")), [
    "NEST-DI-002",
  ]);
});
test("a called immutable bootstrap supports rejection handlers and preserves receiver proof", () => {
  const main =
    "const start=async()=>{const app=await F.createApplicationContext({providers:[Scoped]});app.get(Scoped)};";
  for (const call of ["start()", "void start().catch(log)", "await start()"])
    assert.deepEqual(ids(run(main + call)), ["NEST-DI-002"]);
  for (const call of ["start", "f(start)", "if(flag)start()"])
    assert.deepEqual(ids(run(main + call)), []);
});
test("active global bindings honor their exact origin, strategy, static member and alias scope", () => {
  const check = (fields, token = "G", pre = "", entry = "F.create(App)") =>
    run(`import {APP_GUARD as G,APP_FILTER as Filter} from '@nestjs/core'
 class Bad{canActivate(){}} class Good{static canActivate(){}}
 ${pre} @Module({providers:[Scoped,{provide:${token},${fields}}]})class App{} ${entry}`);
  assert.deepEqual(ids(check("useValue:Bad")), ["NEST-GLOBAL-001"]);
  assert.deepEqual(ids(check("useFactory:async()=>({})")), ["NEST-GLOBAL-002"]);
  const inherited = check("useExisting:Scoped");
  assert.deepEqual(ids(inherited), []);
  assert.equal(
    inherited.map.find((x) => x.kind === "sharedBinding").facts.lifetime,
    "REQUEST",
  );
  for (const fields of [
    "useExisting:Scoped,scope:Scope.DEFAULT",
    "useFactory:g=>g,inject:[Scoped]",
  ])
    assert.deepEqual(ids(check(fields)), ["NEST-GLOBAL-003"]);
  for (const fields of [
    "useValue:Good",
    "useClass:Bad,useValue:Bad",
    "useValue:{canActivate(){}}",
    "useFactory:()=>null",
    "useFactory:()=>({canActivate:()=>true})",
    "useFactory:()=>runtime()",
    "useExisting:Scoped,scope:Scope.REQUEST",
    "useValue:Bad,...runtime()",
    "useFactory:()=>({}),inject:[Scoped],scope:Scope.REQUEST",
  ])
    assert.deepEqual(ids(check(fields)), [], fields);
  assert.deepEqual(ids(check("useValue:Bad", "Filter")), []);
  assert.deepEqual(ids(check("useValue:Bad", "G", "", "F.create(Lib)")), []);
  assert.deepEqual(
    ids(
      check(
        "useValue:Bad",
        "Other",
        "import {APP_GUARD as Other} from 'other'",
      ),
    ),
    [],
  );
});
test("conditional global visibility affects only reachable exports and retains direct obligations", () => {
  const check = (flag) =>
    run(`class Other{constructor(@Inject('UNRELATED') item:any){}}
 @Module({providers:[Reader,Other]})class Feature{}
 @Module({imports:[{module:Lib,global:${flag}},Feature]})class App{} F.create(App)`);
  const maybe = check("flag");
  assert.deepEqual(ids(maybe), ["NEST-DI-006"]);
  assert.equal(
    maybe.map.find((x) => x.kind === "lookup" && x.key === "string:SERVICE")
      .status,
    "unknown",
  );
  assert.deepEqual(ids(check("true")), ["NEST-DI-006"]);
  assert.equal(compare(maybe, check("false")).uncertain.length, 1);
  assert.equal(compare(check("true"), check("false")).added.length, 1);
});
test("lifecycle map records declared request scope without promising invocation", () => {
  const r = run(
    "@Injectable({scope:Scope.REQUEST})class Listener{onModuleInit(){}} F.createApplicationContext({providers:[Listener]})",
  );
  assert.equal(
    r.map.find((x) => x.kind === "participant").facts.lifetime,
    "REQUEST",
  );
});

test("shared bindings retain their own provider requests and never merge", () => {
  const r = run(`import {APP_GUARD as G} from '@nestjs/core'
 F.create({providers:[{provide:G,useClass:Reader},{provide:G,useFactory:x=>x,inject:['MISSING']}]})`);
  assert.deepEqual(ids(r), ["NEST-DI-006", "NEST-DI-006"]);
});
function web(body, setup = "", options = "{}", path = "'users'") {
  return run(`import {Get,Post,Res,Response,Sse,Version,VersioningType,Param,UseInterceptors}from '@nestjs/common'
 @Controller(${path})class H{${body}} @Module({controllers:[H]})class App{}
 const app=await F.create(App,${options});${setup};await app.init()`);
}
test("effective URI paths honor method precedence, prefix and bound parameter names", () => {
  const r = web(
    "@Get(':id') @Version('2') read(@Param('id') id:string){} @Post() write(){}",
    "app.setGlobalPrefix('api');app.enableVersioning({type:VersioningType.URI,defaultVersion:'3'})",
    "{}",
    "{path:'users',version:'1'}",
  );
  const rows = r.map.filter((x) => x.kind === "effectiveRoute");
  assert.deepEqual(rows.map((x) => x.key).sort(), [
    "GET /api/v2/users/:id",
    "POST /api/v1/users",
  ]);
  assert.deepEqual(rows.find((x) => x.key.startsWith("GET")).facts.params, [
    "id",
  ]);
});
test("same-controller duplicates require an explicit rejection policy and identical projected paths", () => {
  const body = "@Get('x')a(){} @Get('x')b(){}",
    opt = "{routeConflictPolicy:{duplicate:'error'}}";
  assert.deepEqual(ids(web(body, "", opt)), ["NEST-ROUTE-001"]);
  for (const r of [
    web(body),
    web(body, "", opt.replace("error", "warn")),
    web(
      body.replace("b()", "@Version('2')b()"),
      "app.enableVersioning({type:VersioningType.URI})",
      opt,
    ),
    web(body, "app.setGlobalPrefix(dynamic)", opt),
    web(body, "", opt, "{host:'a'}"),
  ])
    assert.deepEqual(ids(r), []);
});
test("native response modes and inert streams skip external response flows", () => {
  assert.deepEqual(
    ids(
      web(
        "@Get()a(@Response() res:any){return {ok:true}} @Sse('x') async b(){return []}",
      ),
    ),
    ["NEST-RESP-001", "NEST-RESP-002"],
  );
  for (const body of [
    "@Get()a(@Res({passthrough:true}) res:any){return {ok:true}}",
    "@Get()a(@Res(options) res:any){}",
    "@Get()a(@Res() res:any){res.send('ok')}",
    "@Sse()a(){return of({})}",
    "@UseInterceptors(I) @Sse()a(){return []}",
  ])
    assert.deepEqual(ids(web(body)), []);
});
test("security registration order is local to an awaited receiver and secrets stay out of the report", () => {
  const code =
    "@Module({})class App{} const a=await F.create(App);const b=await F.create(App);const alias=a;";
  assert.deepEqual(
    ids(
      run(
        code +
          "a.enableCsrfProtection();alias.enableCsrfProtection();await b.listen(3000);b.useSecurityHeaders()",
      ),
    ),
    ["NEST-HTTP-002", "NEST-HTTP-003"],
  );
  assert.deepEqual(
    ids(
      run(
        code +
          "a.useSecurityHeaders();b.useSecurityHeaders();a.init();a.enableCsrfProtection()",
      ),
    ),
    [],
  );
  const report = run(
    "@Module({})class App{} F.create(App,{cookies:{secret:['PRIVATE_TEST','']}})",
  );
  assert.deepEqual(ids(report), ["NEST-HTTP-004"]);
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE_TEST/);
  for (const v of [
    "{cookies:{secret:env}}",
    "{cookies:{secret:['ok']}}",
    "{patch(){},cookies:{secret:[]}}",
  ])
    assert.deepEqual(ids(run(code + "F.create(App," + v + ")")), []);
});
function micro(
  members,
  body = "return 'x'",
  setup = "await app.listen()",
  mode = "Transport.GRPC",
) {
  return run(
    `import {MessagePattern as Pattern,GrpcStreamMethod,Transport} from '@nestjs/microservices'
 import {UseFilters,type RpcExceptionFilter} from '@nestjs/common'
 class Filter implements RpcExceptionFilter{catch(){${body}}}
 class P{@Pattern('one') f(){}}
 @Controller()class C{@UseFilters(Filter) @Pattern('two') f(){} @GrpcStreamMethod('S','M')stream(){}}
 @Module({${members}})class Root{} const app=await F.createMicroservice(Root,{transport:${mode}});${setup}`,
    {},
    ["nest-microservices"],
  );
}
test("listeners distinguish provider-only handlers, active controllers and attached RPC filters", () => {
  const r = micro("providers:[P],controllers:[C]");
  assert.deepEqual(ids(r), ["NEST-MS-001", "NEST-MS-002"]);
  assert.equal(
    r.map.find((x) => x.key === "GrpcStreamMethod")?.facts.transport,
    "GRPC",
  );
  for (const data of [
    "providers:[P],controllers:[P,C]",
    "controllers:[C]",
    "imports:[dynamic],providers:[P]",
    "controllers:[C],providers:[]",
  ])
    assert.deepEqual(ids(micro(data, "return throwError(()=>err)")), []);
  assert.deepEqual(
    ids(micro("providers:[P],controllers:[C]", "return []", "")),
    [],
  );
});
test("cache interceptor requires manual native mode on the actual active method", () => {
  const check = (arg, native) =>
    run(
      `import {CacheInterceptor as Cache} from '@nestjs/cache-manager'; import {Get,UseInterceptors,Response}from '@nestjs/common'
 @Controller()class H{@Get()@UseInterceptors(${arg})f(@Response(${native}) res:any){res.send(1)}}
 @Module({controllers:[H]})class App{} const a=await F.create(App); await a.listen(3000)`,
      {},
      ["nest-cache-manager"],
    );
  assert.deepEqual(ids(check("Cache", "")), ["NEST-CACHE-001"]);
  for (const r of [
    check("Other", ""),
    check("Cache", "{passthrough:true}"),
    check("Cache", "opts"),
  ])
    assert.deepEqual(ids(r), []);
});
test("numeric guard settings use route, class and named registration precedence", () => {
  function check(value, cls = "", method = "", guard = "G", extra = "") {
    return ids(
      run(
        `import {Throttle as T,ThrottlerGuard as G,ThrottlerModule as M}from '@nestjs/throttler';import {UseGuards,Get}from '@nestjs/common'
 @Controller()${cls} class C{@Get()@UseGuards(${guard})${method}f(){}}
 @Module({controllers:[C],imports:[M.forRoot([{ttl:${value},limit:1,${extra}}])]})class A{}const a=await F.create(A);await a.listen(3000)`,
        {},
        ["nest-throttler"],
      ),
    );
  }
  const bad = "@T({default:{ttl:' '}})",
    good = "@T({default:{ttl:'0'}})";
  for (const r of [check("'1m'"), check("10", bad), check("10", good, bad)])
    assert.deepEqual(r, ["NEST-THROTTLE-001"]);
  for (const r of [
    check("'1m'", bad, good),
    check("10", bad, "@T({default:{ttl:()=>x}})"),
    check("10", bad, "", "Other"),
    check("'1m'", "", "", "G", "skipIf:()=>true"),
    check("'1m'", "", "@SkipThrottle()"),
    check("0"),
    check("'1.5'"),
  ])
    assert.deepEqual(r, []);
});
test("an unrelated insertion cannot make earlier shared factory requests look new", () => {
  const check = (extra) =>
    run(`import {APP_GUARD as G} from '@nestjs/core';class Other{}
 F.create({providers:[${extra}{provide:G,useFactory:x=>x,inject:['MISSING',null]}]})`);
  const before = check("");
  assert.deepEqual(ids(before).length, 2);
  assert.deepEqual(
    compare(before, check("Other,{provide:G,useValue:{}},")).added,
    [],
  );
  assert.equal(
    compare(before, check("{provide:G,useFactory:x=>x,inject:['MISSING']},"))
      .added.length,
    1,
  );
});
test("ordered overlap needs an unsorted earlier parameter, a literal sibling and the shadow policy", () => {
  const opts = "{routeConflictPolicy:{shadow:'error'}}",
    param = "@Get('items/:id')byId(){}",
    literal = "@Get('items/me')me(){}";
  assert.deepEqual(ids(web(param + literal, "", opts)), ["NEST-ROUTE-002"]);
  for (const r of [
    web(literal + param, "", opts),
    web(param + literal, "", opts.replace("error", "warn")),
    web(
      param + literal,
      "",
      opts.replace("{route", "{routeResolutionStrategy:'specificity',route"),
    ),
    web(param + literal.replace("items", "products"), "", opts),
    web(param + literal, "", opts.replace("shadow", "duplicate")),
  ])
    assert.deepEqual(ids(r), []);
});
test("unknown route settings keep an older possible overlap out of definite additions", () => {
  const check = (p) =>
    web(
      "@Get()a(){} @Get()b(){}",
      "app.setGlobalPrefix(" + p + ")",
      "{routeConflictPolicy:{duplicate:'error'}}",
    );
  const change = compare(check("runtime"), check("'api'"));
  assert.deepEqual(change.added, []);
  assert.deepEqual(
    change.uncertain.map((x) => x.rule),
    ["NEST-ROUTE-001"],
  );
});
test("shared lifetime checks follow resolved dependencies across imports and custom tokens", () => {
  const check = (strategy, consumer = "@Injectable()", target = "Scoped") =>
    run(`import {APP_GUARD} from '@nestjs/core'
 const key=()=> 'GUARD'
 @Module({providers:[Scoped],exports:[Scoped]})class Dep{}
 ${consumer} class G{constructor(@Inject(${target}) v:any){} canActivate(){return true}}
 @Module({imports:[Dep],providers:[G,{provide:key(),useExisting:G},{provide:APP_GUARD,${strategy}}]})class Root{}
 F.create(Root)`);
  for (const strategy of [
    "useExisting:key()",
    "useClass:G",
    "useExisting:G",
    "useFactory:g=>g,inject:[G]",
  ]) {
    const r = check(strategy);
    assert.deepEqual(ids(r), ["NEST-GLOBAL-003"]);
    assert.ok(r.findings[0].related.length >= 2);
  }
  for (const valid of [
    check("useClass:G,scope:Scope.REQUEST"),
    check("useExisting:G", "@Injectable({scope:Scope.REQUEST})"),
    check("useFactory:g=>g,inject:[G],scope:Scope.REQUEST"),
    check("useExisting:key()", "@Injectable()", "unknown()"),
  ])
    assert.deepEqual(ids(valid), []);
});
test("receiver helpers retain caller-specific ordering, names and return joins", () => {
  const fixture = `import {Get,VersioningType}from '@nestjs/common'
 @Controller('users')class H{@Get()get(){}}
 @Module({controllers:[H]})class App{}
 function configure(a,key){a.setGlobalPrefix(key)}
 const init=x=>x.init()
 async function start(a,p,v){configure(a,p);a.enableVersioning({type:VersioningType.URI,defaultVersion:v});await init(a)}
 function hook(a){a.useSecurityHeaders()}
 const one=await F.create(App);const two=await F.create(App);`;
  const r = run(
    fixture +
      "await start(one,'api','3');hook(two);await start(two,'app','1');hook(one)",
  );
  assert.deepEqual(ids(r), ["NEST-HTTP-002"]);
  assert.deepEqual(
    r.map
      .filter((x) => x.kind === "effectiveRoute")
      .map((x) => x.key)
      .sort(),
    ["GET /api/v3/users", "GET /app/v1/users"],
  );
  assert.deepEqual(ids(run(fixture + "hook(one);hook(two)")), []);
  assert.deepEqual(ids(run(fixture + "hook(one);hook(one)")), [
    "NEST-HTTP-003",
  ]);
  for (const code of [
    "start(one,'p','1');hook(one)",
    "init(one);hook(one)",
    "const push=async a=>{await wait();hook(a)};push(one);hook(one)",
    "if(flag)hook(one);hook(one)",
  ])
    assert.deepEqual(ids(run(fixture + code)), [], code);
});
test("two compiled containers follow imported overrides, final strategy and shared helper independently", () => {
  const fixture = (first, second, imports = "[Lib2]") =>
    run(
      `import {Test} from '@nestjs/testing'
 import {read} from './read'
 @Injectable() class Base{}
 @Module({providers:[Base]})class Child{}
 @Module({imports:[Child]})class Lib2{}
 const one=await Test.createTestingModule({imports:${imports}})${first}.compile()
 const two=await Test.createTestingModule({providers:[Base]})${second}.compile()
 read(one,Base)
 read(two,Base)`,
      { "read.ts": "export function read(ctx,key){ctx.get(key)}" },
      ["nest-testing"],
    );
  const value = ".overrideProvider(Base).useValue({})",
    cls = ".overrideProvider(Base).useClass(Scoped)",
    factory = ".overrideProvider(Base).useFactory({factory:()=>({})})";
  const a = fixture(value + cls, cls + factory),
    b = fixture(cls + value, cls);
  assert.deepEqual(ids(a), ["NEST-TEST-001"]);
  assert.equal(a.unknown.length, 0);
  assert.equal(compare(a, b).added.length, 1);
  assert.equal(compare(fixture(cls, value, "choose()"), b).added.length, 1);
  assert.deepEqual(ids(fixture(cls, cls)), ["NEST-TEST-001", "NEST-TEST-001"]);
  for (const x of ["choose()", "flag?[Lib2]:[]"])
    assert.equal(compare(fixture(cls, value, x), a).uncertain.length, 1);
  assert.equal(fixture(cls, value, "flag?[Lib2]:[Lib2]").findings.length, 1);
  assert.ok(
    fixture(
      ".overrideProvider(Base).useFactory({factory:()=>1,scope:Scope.REQUEST})",
      value,
    ).unknown.length,
  );
});
test("cross-file aliases keep multi-version routes separated and dynamic policies uncertain", () => {
  const fixture = (a, b) =>
    run(
      `import {start} from './start';import {Get,Version} from '@nestjs/common'
 @Controller('items')class C{@Get()@Version(['1','2'])a(){} @Get()@Version(['2','3'])b(){}}
 @Module({controllers:[C]})class Root{}
 const launch=start
 const first=await F.create(Root,{routeConflictPolicy:{duplicate:${a}}})
 await launch(first,'first')
 const second=await F.create(Root,{routeConflictPolicy:{duplicate:${b}}})
 await launch(second,'second')`,
      {
        "start.ts": `import {VersioningType as V} from '@nestjs/common'
 export async function start(app,prefix){app.setGlobalPrefix(prefix);app.enableVersioning({type:V.URI,prefix:false});await app.init()}`,
      },
    );
  const before = fixture("'error'", "'warn'"),
    after = fixture("'warn'", "'error'");
  assert.deepEqual(ids(before), ["NEST-ROUTE-001"]);
  assert.equal(compare(before, after).added.length, 1);
  assert.equal(
    compare(fixture("'warn'", "runtime()"), after).uncertain.length,
    1,
  );
  const rows = after.map.filter((x) => x.kind === "effectiveRoute");
  assert.equal(rows.length, 8);
  assert.ok(
    rows.every((x) => x.key.startsWith("GET /" + x.facts.instance + "/")),
  );
});
test("standalone imported mutations invalidate shared lists through aliases", () => {
  const r = run(
    `import {configure} from 'external'; const providers=[Reader],alias=providers;configure(alias);F.createApplicationContext({providers})`,
  );
  assert.deepEqual(ids(r), []);
  assert.ok(r.unknown.length);
});
test("manifest declarations describe runtime evidence without assuming a deployment", () => {
  const r = run("", {
    "package.json": JSON.stringify({
      dependencies: { "@nestjs/core": "12.7.2", "@nestjs/common": "12.7.2" },
      engines: { node: "22.17.0" },
      type: "module",
    }),
  });
  const facts = r.map.filter((x) => x.key === "runtimeCompatibility");
  assert.deepEqual(facts.map((x) => x.facts.shape).sort(), ["exact", "module"]);
  assert.deepEqual(r.findings, []);
});
test("global re-exports and transitive hook dependencies stay within the importing root", () => {
  const r = run(`import {Global} from '@nestjs/common'
 @Module({providers:[Scoped],exports:[Scoped]})class Providers{}
 @Global()@Module({imports:[Providers],exports:[Providers]})class Shared{}
 @Injectable()class Mid{constructor(@Inject(Scoped)x:Scoped){}}
 @Injectable()class Listener{constructor(@Inject(Mid)x:Mid){} onModuleInit(){}}
 @Module({providers:[Mid,Listener]})class Feature{}
 @Module({imports:[Shared,Feature]})class First{}
 @Module({imports:[Feature]})class Second{}
 F.createApplicationContext(First)
 F.createApplicationContext(Second)`);
  const hits = r.map.filter((x) => x.kind === "participantDependency");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].detail, "REQUEST");
  assert.equal(hits[0].facts.distance, 2);
  assert.match(hits[0].facts.root, /#First$/);
  assert.equal(
    r.map.find((x) => x.kind === "visibility").facts.reexports.length,
    1,
  );
  assert.deepEqual(ids(r), ["NEST-DI-006"]);
});

test("only instance methods enter the scheduling registry", () => {
  for (const [id, marker] of [
    ["001", "Cron('* * * * *',{name})"],
    ["002", "Interval(name,5)"],
    ["003", "Timeout(name,5)"],
  ]) {
    const report = jobs(marker, marker + " static");
    assert.deepEqual(ids(report), []);
    const row = report.coverage.find((x) => x.rule === "NEST-SCHED-" + id);
    assert.equal(row.planned, 1);
    assert.equal(row.count, 1);
    assert.deepEqual(ids(jobs(marker, marker)), ["NEST-SCHED-" + id]);
    assert.deepEqual(ids(jobs(marker, marker, "runtime()")), []);
  }
});

test("conflicting response decorators cannot prove manual mode per parameter", () => {
  const report = run(
    `import {CacheInterceptor} from '@nestjs/cache-manager';
    import {Get,UseInterceptors,Response,Res}from '@nestjs/common'
    @Controller()class H{@Get()@UseInterceptors(CacheInterceptor)f(@Response({passthrough:true}) a:any,@Res() b:any){return 1}}
    @Module({controllers:[H]})class App{} const app=await F.create(App);await app.init()`,
    {},
    ["nest-cache-manager"],
  );
  assert.deepEqual(ids(report), []);
  assert.deepEqual(
    report.evaluations
      .filter((x) => x.rule === "NEST-CACHE-001")
      .map((x) => x.outcome),
    ["unknown"],
  );
});

test("explicit empty names collide only in registries that preserve them", () => {
  for (const [kind, id] of [
    ["Interval", "002"],
    ["Timeout", "003"],
  ]) {
    assert.deepEqual(ids(jobs(kind + "('',1)", kind + "('',2)")), [
      "NEST-SCHED-" + id,
    ]);
    assert.deepEqual(ids(jobs(kind + "('',1)", kind + "(2)")), []);
    assert.deepEqual(ids(jobs(kind + "('',1)", kind + "(runtime(),2)")), []);
  }
  const cron = "Cron('* * * * *',{name:''})";
  assert.deepEqual(ids(jobs(cron, cron)), []);
});

test("SSE denial needs an inert result without a replacement interceptor", () => {
  const rule = "NEST-RESP-002";
  const before = web("");
  for (const qualifier of ["", "async "]) {
    const body = "@Sse()" + qualifier + "a(){return []}";
    const after = web(body);
    assert.deepEqual(
      compare(before, after).added.map((x) => x.rule),
      [rule],
    );
    for (const report of [
      web(body.replace("[]", "runtime()")),
      web(body, "app.useGlobalInterceptors(i)"),
      run(`import {APP_INTERCEPTOR as TOKEN} from '@nestjs/core';import {Sse} from '@nestjs/common';
        @Controller()class H{${body}} @Module({providers:[{provide:TOKEN,useValue:{intercept(){return of({})}}}]})class Interceptors{}
        @Module({controllers:[H],imports:[Interceptors]})class App{} const app=await F.create(App);await app.init()`),
    ]) {
      assert.deepEqual(ids(report), []);
      assert.deepEqual(
        report.evaluations.filter((x) => x.rule === rule).map((x) => x.outcome),
        ["unknown"],
      );
    }
  }
});
test("a dependency module leaves a project lookup open only when its inputs reach the class", () => {
  const dependencies = {
    "@nestjs/core": packs.find((p) => p.name === "nestjs").version,
    "@nestjs/common": packs.find((p) => p.name === "nestjs").version,
    "@acme/db": "1.0.0",
  };
  const check = (
    imports,
    { extra = "", files = {}, call = "get", exports = "" } = {},
  ) =>
    run(
      `import {DbModule,CacheModule} from '@acme/db';import {PathModule} from '@app/path'
 class Config{url='x'} class User{name='x'}
 ${extra}
 @Module({imports:[${imports}],providers:[Scoped],exports:[${exports}]})class App{}
 async function main(){const app=await F.create(App);const x=app.${call}(Scoped)}main()`,
      {
        "package.json": JSON.stringify({ dependencies }),
        "package-lock.json": JSON.stringify({
          packages: Object.fromEntries(
            Object.entries(dependencies).map(([key, version]) => [
              "node_modules/" + key,
              { version },
            ]),
          ),
        }),
        ...files,
      },
    );
  for (const [imports, options] of [
    ["CacheModule"],
    ["DbModule.forRoot({url:'x'}),CacheModule", { exports: "DbModule" }],
    ["await DbModule.forRoot()"],
    ["DbModule.forFeature([User])"],
    [
      "DbModule.forRootAsync({useFactory:(c:Config)=>({url:c.url}),inject:[Config]})",
    ],
    [
      "DbModule.forRoot(settings)",
      { extra: "const settings={url:process.env.URL,entities:[User]}" },
    ],
    [
      "DbModule.forRoot(settings)",
      {
        extra: "import {settings} from './settings'",
        files: {
          "settings.ts":
            "import {join} from 'node:path';export const settings={dir:join('a','b')}",
        },
      },
    ],
  ]) {
    const report = check(imports, options);
    assert.deepEqual(ids(report), ["NEST-DI-002"], imports);
    assert.deepEqual(
      compare(
        check(imports, { ...options, call: "resolve" }),
        report,
      ).added.map((x) => x.rule),
      ["NEST-DI-002"],
      imports,
    );
  }
  for (const [imports, options] of [
    ["DbModule.forRoot({providers:[{provide:Scoped,useValue:{}}]})"],
    [
      "DbModule.forRoot(settings)",
      { extra: "const list=[{provide:Scoped,useValue:{}}],settings={list}" },
    ],
    [
      "DbModule.forRoot(settings())",
      {
        extra:
          "function settings(){return {list:[{provide:Scoped,useValue:{}}]}}",
      },
    ],
    [
      "DbModule.forRootAsync({useClass:Options})",
      { extra: "class Options{create(){return {list:[Scoped]}}}" },
    ],
    [
      "DbModule.forRoot(settings)",
      { extra: "const settings:any={};settings.list=load()" },
    ],
    ["DbModule.forRoot({load:()=>import('./list')})"],
    [
      "DbModule.forRoot(settings)",
      { extra: "import {settings} from './missing'" },
    ],
    [
      "DbModule.forRoot(all)",
      {
        extra: "import * as all from './all'",
        files: {
          "all.ts": "export * from './more'",
          "more.ts": "export const x=1",
        },
      },
    ],
    ["PathModule"],
    ["...modules()"],
    [
      "CacheModule",
      {
        files: { "libs/db/package.json": JSON.stringify({ name: "@acme/db" }) },
      },
    ],
  ]) {
    const report = check(imports, options);
    assert.deepEqual(ids(report), [], imports);
    assert.ok(
      report.evaluations.some(
        (x) => x.rule === "NEST-DI-002" && x.outcome === "unknown",
      ),
      imports,
    );
  }
});
test("a compiled context is checked inside a test callback that always runs", () => {
  const compiled =
    "const m=await Test.createTestingModule({providers:[Scoped]}).compile();";
  const hook = (body = compiled + "s=m.get<Scoped>(Scoped)") =>
    "beforeEach(async()=>{" + body + "});";
  const check = (code, imports = "") =>
    run("import {Test} from '@nestjs/testing';" + imports + "\n" + code, {}, [
      "nest-testing",
    ]);
  for (const [code, imports] of [
    [
      "describe('S',()=>{let s;" +
        hook() +
        "it('works',()=>{expect(s).toBeDefined()})})",
    ],
    [
      "describe(Scoped.name,()=>{describe('in',()=>{test('works',async function(){" +
        compiled +
        "const s=m.get(Scoped)},5000)})})",
    ],
    [
      "it('works',async()=>{" + compiled + "m.get(Scoped)})",
      "import {it} from 'vitest'",
    ],
  ])
    assert.deepEqual(ids(check(code, imports)), ["NEST-TEST-001"], code);
  const body = compiled + "m.get(Scoped)";
  for (const [code, imports] of [
    ["it.skip('x',async()=>{" + body + "})"],
    ["it('x',{fails:true},async()=>{" + body + "})"],
    ["it('x',async()=>{" + body + "},{skip:true})"],
    ["it('x',async(c)=>{c.skip();" + body + "})"],
    ["it('x',async()=>{if(!process.env.DB)return;" + body + "})"],
    ["it('x',async()=>{" + compiled + "expect(()=>m.get(Scoped)).toThrow()})"],
    ["it('x',async()=>{" + compiled + "try{m.get(Scoped)}catch{}})"],
    ["it('x',async()=>{" + compiled + "await m.resolve(Scoped)})"],
    [
      "it('x',async()=>{" +
        body.replace(
          ".compile",
          ".overrideProvider(Scoped).useValue({}).compile",
        ) +
        "})",
    ],
    ["if(process.env.DB)describe('x',()=>{it('y',async()=>{" + body + "})})"],
    [
      "describe('x',()=>{if(!process.env.DB)return;it('y',async()=>{" +
        body +
        "})})",
    ],
    ["describe('x',()=>{" + hook() + "it.skip('y',()=>{})})"],
    ["it('x',async()=>{" + body + "})", "import {it} from './fixtures'"],
    ["function it(name,fn){} it('x',async()=>{" + body + "})"],
    ["vi.mock('./scoped');it('x',async()=>{" + body + "})"],
    [
      "jest.mock('@acme/lib',()=>({}));it('x',async()=>{" + body + "})",
      "import {y} from '@acme/lib'",
    ],
    ["vi.mock(import('./scoped'));it('x',async()=>{" + body + "})"],
  ])
    assert.deepEqual(ids(check(code, imports)), [], code);
});
