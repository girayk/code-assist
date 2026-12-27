const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parsePack } = require("../.build/pack");
const { analyze, compare } = require("../.build/engine");
const packs = require("./bundled-packs.cjs");
function run(active, files, override = {}) {
  const deps = Object.assign(
    {},
    ...active.map((p) => ({ [p.dependency]: p.version, ...p.requires })),
  );
  return analyze(
    {
      "package.json": JSON.stringify({ dependencies: deps }),
      "package-lock.json": JSON.stringify({
        packages: Object.fromEntries(
          Object.entries({ ...deps, ...override }).map(([k, v]) => [
            "node_modules/" + k,
            { version: v },
          ]),
        ),
      }),
      ...files,
    },
    active,
  );
}
const fixture = require("./site-fixture.cjs");
// A selector can be limited to certain files. Its fixture needs such a path.
function pathFor(selector, name) {
  const files = selector.when?.files ?? [];
  if (files.includes("**/+page.server.*"))
    return "src/routes/" + name + "/+page.server.ts";
  if (files.some((glob) => glob.startsWith("app/**/page.")))
    return "app/" + name + "/page.tsx";
  return name + ".tsx";
}
for (const p of packs.filter((x) => x.selectors))
  test(p.name + " selector origins and version boundaries", () => {
    const files = {},
      expected = [];
    // Several rules can describe the same site, each with its own selector.
    // Write one file per site and expect a hit for every selector that covers it.
    const origins = (s) => [].concat(s.from);
    const covers = (s, site) =>
      s.kind === site.kind &&
      s.names.includes(site.name) &&
      (site.from === undefined || origins(s).includes(site.from)) &&
      (site.kind !== "decorator" || s.targets.includes(site.target)) &&
      (!site.member || s.members.includes(site.member));
    const written = new Set();
    for (const s of p.selectors)
      for (const name of s.names) {
        const [from] = origins(s);
        const site = {
          kind: s.kind,
          name,
          from,
          target: s.targets?.[0],
          member: s.kind === "instance" ? s.members[0] : undefined,
        };
        const id = JSON.stringify(site);
        if (written.has(id)) continue;
        written.add(id);
        const file = pathFor(s, "site-" + written.size);
        files[file] = fixture(s, name, from);
        if (from)
          files[pathFor(s, "other-" + written.size)] = fixture(
            s,
            name,
            "unrelated-" + from,
          );
        const sites = [site];
        // A receiver fixture also constructs its object or calls a factory.
        if (s.kind === "instance")
          sites.push({ kind: name.includes(".") ? "call" : "new", name, from });
        for (const place of sites)
          for (const other of p.selectors)
            if (covers(other, place))
              expected.push([file, other.feature, other.kind]);
      }
    const report = run([p], files);
    assert.ok(!report.unknown.some((x) => x.reason.startsWith("Syntax error")));
    const hits = report.map
      .filter((x) => x.kind === "feature")
      .map((x) => [x.file, x.key, x.status]);
    assert.deepEqual(hits.sort(), expected.sort());
    const wrong = run([p], files, { [p.dependency]: "0.0.0" });
    assert.ok(!wrong.map.some((x) => x.kind === "feature"));
    assert.equal(wrong.bindings.length, 0);
  });
test("typed receivers preserve provenance and never retain token payloads", () => {
  const result = run(
    packs.filter((p) => p.name === "nest-jwt"),
    {
      "a.ts":
        "import {JwtService as Service} from '@nestjs/jwt'; function encode(s:Service){s.sign({private:'NEVER_PERSIST'},{secret:'ALSO_PRIVATE'})}; function other(s:any){s.sign({})}",
    },
  );
  const hits = result.map.filter((x) => x.kind === "feature");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].facts.via, "annotation");
  assert.doesNotMatch(JSON.stringify(result), /NEVER_PERSIST|ALSO_PRIVATE/);
});
test("JSX aliases via re-export, erased types, directives and shadowing", () => {
  const result = run(
    packs.filter((p) => p.name === "nextjs"),
    {
      "barrel.ts": "export {default as Img} from 'next/image'",
      "a.tsx": `import {Img} from './barrel';import type Erased from 'next/link'
 const a=<Img width={20} {...opts}/>;const b=<Erased/>;function d(Img){return <Img/>}
 export async function save(){'use server';return true}
 function other(){start();'use cache'}`,
    },
  );
  const hits = result.map.filter((x) => x.kind === "feature");
  assert.deepEqual(hits.map((x) => x.key).sort(), ["image", "serverAction"]);
  assert.equal(hits.find((x) => x.key === "image").facts.spreads, 1);
  assert.equal(
    hits.find((x) => x.key === "serverAction").facts.target,
    "function",
  );
});
test("arbitrary callbacks, incomplete selectors and undocumented domains fail validation", () => {
  const p = packs.find((p) => p.name === "nest-axios");
  for (const s of [
    { kind: "call", feature: "x", names: ["f"] },
    { kind: "directive", feature: "x", names: ["f"], from: "any" },
    { kind: "new", from: "a", names: ["f"], feature: "x", code: "eval" },
  ])
    assert.throws(() => parsePack({ ...p, selectors: [s] }));
});
test("type-only contracts identify instance implementations without authorizing runtime matches", () => {
  const r = run(
    packs.filter((p) => p.name === "nestjs"),
    {
      "contract.ts":
        "export type {RpcExceptionFilter as Base} from '@nestjs/common'",
      "a.ts": `import type {Base} from './contract';import type {Controller} from '@nestjs/common'
 class Good implements Base{async catch(x:any,h:any){}} class Other{catch(){}}
 class Bad implements Base{static catch(){}}
 @Controller('ignored')class Ignored{}`,
    },
  );
  const hits = r.map.filter((x) => x.kind === "feature");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].key, "rpcFilter");
  assert.equal(hits[0].facts.className, "Good");
  assert.equal(hits[0].facts.async, true);
});
test("pack projections preserve units and option states without exposing source values", () => {
  const r = run(
    packs.filter((p) => ["nest-fastify", "nest-terminus"].includes(p.name)),
    {
      "a.ts": `import {MemoryHealthIndicator as Memory} from '@nestjs/terminus'
 import {FastifyAdapter as Adapter} from '@nestjs/platform-fastify'
 const a=new Adapter({multipart:false});const b=new Adapter({...options,multipart:{}});b.useMultipart()
 const c=new Adapter({multipart:true,...options})
 function probe(m:Memory,other:Other){const size='1.5mb';m.checkRSS('hidden',size);m.checkHeap('hidden','2s');m.checkRSS('hidden',runtime());other.checkHeap('hidden','22gb')}`,
    },
  );
  const shapes = (k) =>
    r.map
      .filter((x) => x.key === k && x.facts.shape)
      .map((x) => x.facts.unit ?? x.facts.shape)
      .sort();
  assert.deepEqual(shapes("health"), ["mb", "unknown", "unrecognized"]);
  assert.deepEqual(shapes("multipart"), [
    "absent",
    "false",
    "object",
    "unknown",
  ]);
  assert.ok(
    r.map.some(
      (x) => x.key === "multipart" && x.facts.member === "useMultipart",
    ),
  );
  assert.doesNotMatch(JSON.stringify(r), /hidden|1\.5mb/);
  assert.deepEqual(r.findings, []);
});
const jwt = packs.filter((x) => x.name === "nest-jwt");
const signing = (body) =>
  run(jwt, { "a.ts": "import {JwtService as J} from '@nestjs/jwt';" + body });
const findings = (r) => r.findings.map((x) => x.rule).sort();
test("string payload contracts read option names from both layers without retaining values", () => {
  for (const k of [
    "expiresIn",
    "notBefore",
    "noTimestamp",
    "audience",
    "issuer",
    "subject",
    "jwtid",
  ]) {
    const r = signing(
      "const a=new J({secret:'PRIVATE-A'}); const token=a.sign('PRIVATE-B',{" +
        k +
        ":'PRIVATE-C'})",
    );
    assert.deepEqual(findings(r), ["NEST-JWT-001"], k);
    assert.doesNotMatch(JSON.stringify(r), /PRIVATE-/);
  }
  for (const code of [
    "await new J({signOptions:{expiresIn:4}}).signAsync('data')",
    "new J().sign('data',{...{notBefore:undefined}})",
  ])
    assert.deepEqual(findings(signing(code)), ["NEST-JWT-001"]);
  for (const code of [
    "new J().sign({id:1},{expiresIn:2})",
    "new J().sign('x',{algorithm:'HS512'})",
    "new J({signOptions:{expiresIn:3},signOptions:{}}).sign('x')",
  ])
    assert.deepEqual(findings(signing(code)), []);
});
test("opaque and replaced signing receivers cannot prove violations", () => {
  for (const code of [
    "declare const a:J;a.sign('x',{expiresIn:2})",
    "new J().sign('x',options())",
    "const a=new J();a.sign=other;a.sign('x',{expiresIn:2})",
    "new J().sign(runtime(),{expiresIn:2})",
    "new J().sign(...args,{expiresIn:2})",
  ]) {
    const r = signing(code);
    assert.deepEqual(findings(r), [], code);
    assert.ok(r.unknown.length, code);
  }
});
const plugins = packs.filter((x) =>
  ["nest-bullmq", "nest-cqrs"].includes(x.name),
);
const participant = (
  code,
  providers = "Handler",
  boot = "NestFactory.create(App)",
  override = {},
) =>
  run(
    plugins,
    {
      "base.ts":
        "import {WorkerHost as W} from '@nestjs/bullmq';export class Jobs extends W{};export class Commands{execute(){}}",
      "app.ts": `import {Module} from '@nestjs/common';import {NestFactory} from '@nestjs/core'
 import {Processor as P,QueueEventsListener as L,QueueEventsHost as H} from '@nestjs/bullmq'
 import {QueryHandler as Q,CommandHandler as C} from '@nestjs/cqrs';import {Jobs,Commands} from './base'
 class Task{} ${code}
 @Module({providers:[${providers}]})class Child{}
 @Module({imports:[Child]})class App{} ${boot}`,
    },
    override,
  );
test("independent packs follow active direct providers and local inherited contracts", () => {
  for (const [marker, id] of [
    ["P('a')", "QUEUE-001"],
    ["L('a')", "QUEUE-002"],
    ["C(Task)", "CQRS-001"],
    ["Q(Task)", "CQRS-002"],
  ]) {
    const bad = "@" + marker + " class Handler{static execute(){}}";
    const registered = participant(bad);
    assert.deepEqual(findings(registered), ["NEST-" + id]);
    assert.deepEqual(
      compare(participant(bad, "Task"), registered).advisory.map((x) => x.rule),
      ["NEST-" + id],
    );
    assert.deepEqual(
      compare(registered, participant("// edit\n" + bad)).added,
      [],
    );
    for (const r of [
      participant(bad, "Task"),
      participant(bad, "Handler", ""),
      participant(bad, "Handler", "NestFactory.create(App)", {
        "@nestjs/core": "12.7.1",
      }),
    ])
      assert.deepEqual(findings(r), []);
  }
  for (const ok of [
    "@P('a') class Handler extends Jobs{}",
    "@L('a') class Handler extends H{}",
    "@C(Task) class Handler extends Commands{}",
    "@Q(Task) class Handler{execute(){}}",
  ])
    assert.deepEqual(findings(participant(ok)), []);
});
test("constructor replacement, mixins, opaque registrations and computed members defer", () => {
  for (const r of [
    participant("@C(Task)class Handler{constructor(){return other()}}"),
    participant("@C(Task)class Handler{} Handler.prototype.execute=()=>1"),
    participant(
      "@Q(Task)class Handler{} Object.assign(Handler.prototype,{execute(){}})",
    ),
    participant("@P('a')class Handler extends mixin(Base){}"),
    participant("@Q(Task)class Handler{[key](){}}"),
    participant("@P('a')class Handler{}", "Handler,...list()"),
    participant(
      "@C(Task)class Handler{}",
      "Handler,{provide:Handler,useClass:Commands}",
    ),
  ]) {
    assert.deepEqual(findings(r), []);
    assert.ok(r.unknown.length);
  }
});
test("byte unit checks require an unmodified construction, not an annotation", () => {
  const check = (code) =>
    run(
      packs.filter((x) => x.name === "nest-terminus"),
      {
        "mem.ts":
          "import {MemoryHealthIndicator as M} from '@nestjs/terminus';const m=new M(service);" +
          code,
      },
    );
  for (const val of ["'20s'", "'0MB'", "'1.'", "' 2mb'"])
    assert.deepEqual(
      check("m.checkRSS('m'," + val + ")").findings.map((x) => x.rule),
      ["NEST-HEALTH-002"],
    );
  for (const val of ["'1.5mb'", "0", "'2tb'", "runtime()"])
    assert.deepEqual(check("m.checkHeap('m'," + val + ")").findings, []);
  for (const code of [
    "function f(m:M){m.checkRSS('m','1s')}",
    "m.checkRSS=other;m.checkRSS('m','1s')",
    "if(flag)m.checkHeap('m','1s')",
  ])
    assert.deepEqual(check(code).findings, []);
});
test("reply correlation stays on the constructed client and does not expose topic literals", () => {
  const r = run(
    packs.filter((x) => x.name === "nest-microservices"),
    {
      "broker.ts":
        "import {ClientKafka as K} from '@nestjs/microservices'; const a=new K({});const b=new K({});const t='PRIVATE_TOPIC';a.send(t,1);a.subscribeToResponseOf(t);b.send(t,1);a.send(t,1);a.send('different',1)",
    },
  );
  assert.deepEqual(
    r.map
      .filter((x) => x.kind === "correlation")
      .map((x) => x.status)
      .sort(),
    ["earlier", "unproven", "unproven", "unproven"],
  );
  assert.doesNotMatch(JSON.stringify(r), /PRIVATE_TOPIC/);
  assert.deepEqual(r.findings, []);
});
test("named projections read the final fields and choose per-method option positions", () => {
  const r = run(
    packs.filter((x) =>
      ["nest-axios", "nest-event-emitter", "nestjs"].includes(x.name),
    ),
    {
      "a.ts": `import {OnEvent} from '@nestjs/event-emitter';import {HttpService}from '@nestjs/axios'; import {ValidationPipe}from '@nestjs/common'
 class A{@OnEvent('event',{async:true}) f(h:HttpService){h.post('/x',{timeout:1},{responseType:'stream'})}}
 new ValidationPipe({whitelist:true,...runtime,transform:false})`,
    },
  );
  const facts = (name) => r.map.find((x) => x.key === name).facts;
  assert.deepEqual(facts("eventListener").enabled, ["async"]);
  assert.deepEqual(facts("httpClient").fields, ["responseType"]);
  assert.deepEqual(facts("validation").disabled, ["transform"]);
  assert.equal(facts("validation").complete, false);
});
test("partial operation declarations cannot silently disable their own contracts", () => {
  for (const [name, remove] of [
    ["nestjs", (p) => delete p.scope.routes],
    ["nest-microservices", (p) => delete p.participants.handlers],
    ["nextjs", (p) => delete p.files.trees[0].slot],
    ["nextjs", (p) => delete p.manifest.packages[0].extensions],
    ["nextjs", (p) => delete p.ownership],
    ["nest-terminus", (p) => delete p.selectors[0].project.units],
  ]) {
    const p = structuredClone(packs.find((x) => x.name === name));
    remove(p);
    assert.throws(() => parsePack(p));
  }
});
test("metadata key navigation follows imported helper outputs and never discloses values", () => {
  const r = run(
    packs.filter((p) => p.name === "nestjs"),
    {
      "keys.ts": "export const key=(suffix)=>'hidden_'+suffix",
      "guards.ts": `import {Reflector} from '@nestjs/core'
 import {key} from './keys'
 function check(r:Reflector){
 r.getAllAndOverride(key('A'),[])
 r.getAllAndMerge(key('B'),[])
 r.getAllAndMerge(dynamic(),[])
 }`,
      "owner.ts": `import {SetMetadata} from '@nestjs/common';import {key} from './keys'
 @SetMetadata(key('A'),['private-role']) class A{}`,
    },
  );
  const links = r.map.filter((m) => m.kind === "link");
  assert.deepEqual(links.map((x) => x.status).sort(), [
    "candidate",
    "unknown",
    "unmatched",
  ]);
  assert.equal(
    links.find((x) => x.status === "candidate").related[0].file,
    "owner.ts",
  );
  assert.doesNotMatch(JSON.stringify(r), /hidden_|private-role/);
  assert.deepEqual(r.findings, []);
});
for (const [adapter, moduleName, inject, token] of [
  ["typeorm", "TypeOrmModule", "InjectRepository", "getRepositoryToken"],
  ["sequelize", "SequelizeModule", "InjectModel", "getModelToken"],
  ["mongoose", "MongooseModule", "InjectModel", "getModelToken"],
]) {
  test(
    adapter +
      " adapter links exact model and connection inputs within its own package",
    () => {
      const active = packs.filter((p) => p.name === "nest-" + adapter);
      const model = adapter === "mongoose" ? "label('A')" : "A";
      const other = adapter === "mongoose" ? "label('B')" : "B";
      const list =
        adapter === "mongoose" ? "[{name:label('A'),schema:external}]" : "[A]";
      const pre = `import {label,A,B} from './model';import {${moduleName} as M,${inject} as I,${token} as token} from '@nestjs/${adapter}';`;
      const r = run(active, {
        "model.ts":
          "export class A{};export class B{};export function label(x){return 'private_'+x}",
        "register.ts":
          pre + `M.forFeature(${list},label('channel'));M.forFeature(${list})`,
        "read.ts":
          pre +
          `
 class Reader{constructor(@I(${model},label('channel')) arg:any){}}
 token(${model},label('other'))
 token(${other},label('channel'))
 token(${model},dynamic())
 token(${model})
 token(${model},'default')
 token(flag?${model}:${other})`,
      });
      const links = r.map
        .filter((m) => m.kind === "link")
        .sort((a, b) => a.line - b.line);
      assert.deepEqual(
        links.map((m) => m.status),
        [
          "candidate",
          "unmatched",
          "unmatched",
          "unknown",
          "candidate",
          adapter === "mongoose" ? "unmatched" : "candidate",
          "unknown",
        ],
      );
      assert.deepEqual(links[0].related, [{ file: "register.ts", line: 1 }]);
      assert.doesNotMatch(JSON.stringify(r), /private_/);
      assert.deepEqual(r.findings, []);
    },
  );
}
test("callback results, options and receiver evidence stay bounded by source and package", () => {
  const files = {
    "data.ts": "export class Entity{}",
    "app.ts": `
 import {LazyModuleLoader,DiscoveryService} from '@nestjs/core'
 import {ExecutionContext,ValidationPipe,SerializeOptions,Param,ConsoleLogger} from '@nestjs/common'
 import {FastifyAdapter} from '@nestjs/platform-fastify'
 import {AsyncLocalStorage} from 'node:async_hooks'
 import {Resolver} from '@nestjs/graphql'
 import {PassportStrategy} from '@nestjs/passport'
 import {ServeStaticModule} from '@nestjs/serve-static'
 import {OnEvent} from '@nestjs/event-emitter'
 import {Entity} from './data'
 @Resolver(()=>Entity) @SerializeOptions({type:Entity,groups:['private-field']}) class R{
 @OnEvent('private-event',{async:true}) async listen(@Param('id',new ValidationPipe({transformOptions:{enableImplicitConversion:true}})) id:string){}
 }
 class Strategy extends PassportStrategy(Base,'private-provider',true){validate(a,b){}}
 new FastifyAdapter({multipart:{limits:{fileSize:10}}})
 ServeStaticModule.forRoot({rootPath:'private-path',serveStaticOptions:{redirect:false}})
 const a=new AsyncLocalStorage(),b=new AsyncLocalStorage()
 a.run({},()=>{a.getStore();b.getStore();const later=()=>a.getStore()})
 function f(l:LazyModuleLoader,c:ExecutionContext,d:DiscoveryService){
 l.load(async()=>Entity)
 l.load(()=>dynamic())
 c.switchToHttp().getRequest()
 d.getProviders({include:[Entity]})
 }
 new ConsoleLogger({json:true,logLevels:['private-level']})`,
  };
  const r = run(packs, files);
  const rows = (key) =>
    r.map.filter((m) => m.kind === "feature" && m.key === key);
  const facts = (key) => rows(key)[0].facts;
  assert.equal(facts("graphqlResolver").callbackResult, "class");
  assert.equal(rows("graphqlResolver")[0].related[0].file, "data.ts");
  assert.deepEqual(
    rows("lazyModule")
      .map((x) => x.facts.callbackResult)
      .sort(),
    ["class", "unknown"],
  );
  assert.deepEqual(
    rows("asyncContext")
      .filter((x) => x.facts.member === "getStore")
      .map((x) => x.facts.enclosed)
      .sort(),
    [false, false, true],
  );
  assert.equal(facts("executionContext").next, "getRequest");
  assert.equal(facts("passport").parameters, 2);
  assert.equal(facts("eventListener").async, true);
  assert.deepEqual(facts("requestParameter").inputs, [
    "string",
    "construction",
  ]);
  assert.ok(facts("serialization").options.includes("type=class"));
  assert.ok(
    facts("validation").options.includes(
      "transformOptions.enableImplicitConversion=true",
    ),
  );
  assert.ok(facts("discovery").options.includes("include=list"));
  assert.ok(facts("logging").options.includes("logLevels=list"));
  assert.ok(facts("multipart").options.includes("limits.fileSize=number"));
  assert.ok(
    facts("staticAssets").options.includes("serveStaticOptions.redirect=false"),
  );
  assert.doesNotMatch(JSON.stringify(r), /private-/);
});
test("nested render evidence stops at callbacks", () => {
  const r = run(packs, {
    "app/page.tsx": `import {Suspense as S} from 'react'
 export default function Page(){return <S fallback={<span/>}><S><Child/></S>{()=> <S>pending</S>}</S>}`,
  });
  const rows = r.map.filter((m) => m.key === "streaming");
  assert.deepEqual(rows.map((x) => x.facts.depth).sort(), [0, 0, 1]);
  assert.equal(rows.find((m) => m.facts.depth === 1).facts.childElements, 1);
});
test("transport and cancellation projections describe only shapes on matching receivers", () => {
  const r = run(packs, {
    "features.ts": `import {ClientKafka,GrpcStreamMethod}from '@nestjs/microservices'
 import {HttpService}from '@nestjs/axios'
 class X{@GrpcStreamMethod('private-rpc','private-method') async stream(req){return req}}
 function publish(bus:ClientKafka,http:HttpService){
 bus.send('private-topic',{value:'private-message'})
 http.post('private-url',{}, {signal:external,timeout:200})
 }`,
  });
  const get = (key) =>
    r.map.find((x) => x.kind === "feature" && x.key === key).facts;
  assert.equal(get("grpc").parameters, 1);
  assert.deepEqual(get("grpc").inputs, ["string", "string"]);
  assert.deepEqual(get("kafka").inputs, ["string", "object"]);
  assert.deepEqual(get("httpClient").options, [
    "signal=unknown",
    "timeout=number",
  ]);
  assert.doesNotMatch(JSON.stringify(r), /private-/);
});
