const assert = require("node:assert/strict");
const { probe, http, get, listen } = require("./http-fixture.cjs");
const duplicate = "@Get('me')a(){return 'a'} @Get('me')b(){return 'b'}";
const shadow = "@Get(':id')a(){return 'param'} @Get('me')b(){return 'me'}";
const conflict = /Conflicting HTTP routes detected/;
http("duplicate rejected", duplicate, {
  options: "routeConflictPolicy:{duplicate:'error'}",
  rule: "NEST-ROUTE-001",
  error: conflict,
});
http("duplicate warned", duplicate, {
  options: "routeConflictPolicy:{duplicate:'warn'}",
  steps: listen,
  verify: async (a) => assert.deepEqual(await get(a, "/users/me"), [200, "a"]),
});
http("earlier parameter rejected", shadow, {
  options: "routeConflictPolicy:{shadow:'error'}",
  rule: "NEST-ROUTE-002",
  error: conflict,
});
http("specificity puts literal first", shadow, {
  options:
    "routeConflictPolicy:{shadow:'error'},routeResolutionStrategy:'specificity'",
  steps: listen,
  verify: async (a) => assert.deepEqual(await get(a, "/users/me"), [200, "me"]),
});
http(
  "URI version and prefix reach the projected handler",
  "@Version('2')@Get('me')a(){return 'v2'} @Get('me')b(){return 'v1'}",
  {
    options: "routeConflictPolicy:{duplicate:'error'}",
    steps:
      "app.setGlobalPrefix('api');app.enableVersioning({type:VersioningType.URI,defaultVersion:'1'});" +
      listen,
    verify: async (a, r) => {
      const keys = r.map
        .filter((x) => x.kind === "effectiveRoute")
        .map((x) => x.key)
        .sort();
      assert.deepEqual(keys, ["GET /api/v1/users/me", "GET /api/v2/users/me"]);
      for (const key of keys)
        assert.deepEqual(await get(a, key.slice(4)), [200, key.split("/")[2]]);
    },
  },
);
probe("empty signing list rejected", {
  options: "cookies:{secret:[]}",
  rule: "NEST-HTTP-004",
  error: /cookies.secret/,
});
probe("hook registered after init", {
  steps: "await app.init();app.enableCsrfProtection()",
  rule: "NEST-HTTP-002",
  error: /must be called before/,
});
probe("same hook registered twice", {
  steps: "app.useSecurityHeaders();app.useSecurityHeaders()",
  rule: "NEST-HTTP-003",
  error: /only be called once/,
});
for (const [binding, rule, error] of [
  ["useValue:Guard", "NEST-GLOBAL-001", /canActivate/],
  ["useFactory:()=>({})", "NEST-GLOBAL-002", /canActivate/],
  ["useExisting:Scoped"],
  [
    "useExisting:Scoped,scope:Scope.DEFAULT",
    "NEST-GLOBAL-003",
    /request-scoped/,
  ],
  ["useFactory:g=>g,inject:[Scoped]", "NEST-GLOBAL-003", /request-scoped/],
  ["useFactory:g=>g,inject:[Scoped],scope:Scope.REQUEST"],
  ["useClass:Guard"],
  ["useValue:new Guard()"],
  ["useFactory:()=>null"],
])
  probe("global guard " + binding, {
    declarations:
      "class Guard{canActivate(){return true}} @Injectable({scope:Scope.REQUEST}) class Scoped{canActivate(){return false}}",
    members: "providers:[Scoped,{provide:APP_GUARD," + binding + "}]",
    rule,
    error,
  });
http(
  "passthrough delegates response",
  "@Get()a(@Res({passthrough:true}) r:any){return 'ok'}",
  {
    steps: listen,
    verify: async (a) => assert.deepEqual(await get(a, "/users"), [200, "ok"]),
  },
);
http("observable stream", "@Sse()a(){return of({data:'test'})}", {
  steps: listen,
  verify: async (a) => assert.match((await get(a, "/users"))[1], /data: test/),
});
http("inert stream", "@Sse()a(){return []}", {
  steps: listen,
  rule: "NEST-RESP-002",
  verify: async (a) => assert.equal((await get(a, "/users"))[0], 500),
});
for (const active of [true, false])
  probe("TCP pattern in " + (active ? "controllers" : "providers"), {
    declarations:
      "@Controller()class H{@MessagePattern('probe')handle(){return 'ok'}}",
    members: active ? "controllers:[H]" : "providers:[H]",
    method: "createMicroservice",
    options: "transport:Transport.TCP,options:{host:'127.0.0.1',port:0}",
    steps: "await app.listen()",
    rule: active ? undefined : "NEST-MS-001",
    verify: async (app, r) => {
      const { fixtureRequire } = require("./runtime.cjs");
      const { ClientProxyFactory, Transport } = fixtureRequire(
        "@nestjs/microservices",
      );
      const { firstValueFrom, timeout } = fixtureRequire("rxjs");
      const port = app.unwrap().address().port;
      const client = ClientProxyFactory.create({
        transport: Transport.TCP,
        options: { port, host: "127.0.0.1" },
      });
      try {
        const reply = firstValueFrom(
          client.send("probe", {}).pipe(timeout(3000)),
        );
        if (active) assert.equal(await reply, "ok");
        else await assert.rejects(reply, /no matching message handler/i);
      } finally {
        await client.close();
      }
    },
  });
probe("inherited lifetime runs the request guard", {
  declarations:
    "@Injectable({scope:Scope.REQUEST})class Scoped{canActivate(){return false}} @Controller()class H{@Get()read(){return 'unguarded'}}",
  members:
    "controllers:[H],providers:[Scoped,{provide:APP_GUARD,useExisting:Scoped}]",
  steps: listen,
  verify: async (a) => assert.equal((await get(a, "/"))[0], 403),
});
probe("string alias has no inherited class lifetime", {
  declarations:
    "@Injectable({scope:Scope.REQUEST})class Scoped{canActivate(){return false}}",
  members:
    "providers:[{provide:'guard',useClass:Scoped},{provide:APP_GUARD,useExisting:'guard'}]",
  rule: "NEST-GLOBAL-003",
  error: /request-scoped/,
});
for (const [binding, ok] of [
  ["useClass:Guard", false],
  ["useClass:Guard,scope:Scope.REQUEST", true],
  ["useExisting:Guard", false],
  ["useFactory:x=>x,inject:[Guard]", false],
  ["useExisting:'ALIAS'", false],
  ["useExisting:'STATIC'", true],
])
  probe("indirect guard " + binding, {
    declarations: `@Injectable({scope:Scope.REQUEST})class Context{}
@Injectable()class Reader{constructor(@Inject(Context) ctx:Context){}}
@Module({providers:[Context,Reader],exports:[Reader]})class Lib{}
@Injectable()class Guard{constructor(@Inject(Reader) reader:Reader){} canActivate(){return true}}`,
    members: `imports:[Lib],providers:[Guard,{provide:'ALIAS',useExisting:Guard},{provide:'STATIC',useValue:{canActivate(){return true}}},{provide:APP_GUARD,${binding}}]`,
    rule: ok ? undefined : "NEST-GLOBAL-003",
    error: ok ? undefined : /request-scoped/,
  });
for (const global of [true, false])
  probe("dynamic global visibility " + global, {
    declarations: `const token=()=> 'SERVICE'
 @Module({})class Registry{
 static register(){return {module:Registry,global:${global},providers:[{provide:token(),useValue:'found'}],exports:[token()]}}
 }
 @Injectable()class Reader{constructor(@Inject(token()) public value:string){}}
 @Module({providers:[Reader]})class Feature{}`,
    members: "imports:[Registry.register(),Feature]",
    rule: global ? undefined : "NEST-DI-006",
    error: global ? undefined : /resolve dependencies of the Reader/,
  });
http("directly written response", "@Get()a(@Res() r:any){r.send('sent')}", {
  steps: listen,
  verify: async (a) => assert.deepEqual(await get(a, "/users"), [200, "sent"]),
});
http(
  "a return value cannot finish a native response",
  "@Get()a(@Res() r:any){return 'ignored'}",
  {
    steps: listen,
    rule: "NEST-RESP-001",
    verify: async (a) => {
      const server = a.getHttpServer();
      let response;
      server.once("request", (_, res) => {
        response = res;
      });
      const url = await a.getUrl();
      await assert.rejects(
        fetch(url + "/users", { signal: AbortSignal.timeout(400) }),
        { name: "TimeoutError" },
      );
      assert.ok(response, "the request must have reached this HTTP server");
      assert.equal(response.writableEnded, false);
    },
  },
);
const helpers = `
function setup(target,prefix){target.setGlobalPrefix(prefix)}
async function start(target,version){
 setup(target,'api')
 target.enableVersioning({type:VersioningType.URI,defaultVersion:version})
 await target.listen(0,'127.0.0.1')
}
function configure(target){target.useSecurityHeaders()}
const init=target=>target.init()
`;
probe("awaited helper projects its own version and prefix", {
  declarations:
    helpers + "@Controller('users')class H{@Get() handle(){return 'joined'}}",
  members: "controllers:[H]",
  steps: "await start(app,'7')",
  verify: async (app, r) => {
    assert.deepEqual(await get(app, "/api/v7/users"), [200, "joined"]);
    assert.deepEqual(
      r.map.filter((x) => x.kind === "effectiveRoute").map((x) => x.key),
      ["GET /api/v7/users"],
    );
  },
});
probe("returned initialization is joined by the caller", {
  declarations: helpers,
  steps: "await init(app); configure(app)",
  rule: "NEST-HTTP-002",
  error: /must be called before/,
});
probe("repeated synchronous helper registration", {
  declarations: helpers,
  steps: "configure(app); configure(app)",
  rule: "NEST-HTTP-003",
  error: /only be called once/,
});
probe("registration before awaited helper is valid", {
  declarations: helpers,
  steps: "configure(app);await init(app)",
});
const retainsScope =
  require("./runtime.cjs").manifest.dependencies["@nestjs/core"] === "12.6.3";
for (const [name, chain, fail] of [
  ["request class", ".overrideProvider(Base).useClass(Scoped)", true],
  ["static class", ".overrideProvider(Scoped).useClass(Base)", false],
  [
    "static factory",
    ".overrideProvider(Scoped).useFactory({factory:()=>({})})",
    retainsScope,
  ],
  [
    "factory after a value override",
    ".overrideProvider(Scoped).useValue({}).overrideProvider(Scoped).useFactory({factory:()=>({})})",
    retainsScope,
  ],
  [
    "factory after a class override",
    ".overrideProvider(Base).useClass(Scoped).overrideProvider(Base).useFactory({factory:()=>({})})",
    false,
  ],
  [
    "final class",
    ".overrideProvider(Base).useValue({}).overrideProvider(Base).useClass(Scoped)",
    true,
  ],
  [
    "final value",
    ".overrideProvider(Base).useClass(Scoped).overrideProvider(Base).useValue({})",
    false,
  ],
])
  probe("compiled import " + name, {
    declarations: `import {Test} from '@nestjs/testing'
 @Injectable() class Base{}
 @Injectable({scope:Scope.REQUEST}) class Scoped{}
 @Module({providers:[Base,Scoped]})class Inner{}`,
    members: "imports:[Inner]",
    start: "Test.createTestingModule({imports:[App]})" + chain + ".compile()",
    steps:
      "app.get(" +
      (chain.startsWith(".overrideProvider(Base)") ? "Base" : "Scoped") +
      ")",
    rule: fail ? "NEST-TEST-001" : undefined,
    error: fail ? /scoped provider/i : undefined,
    verify: (_, r) =>
      assert.ok(!r.unknown.some((x) => x.pack === "nest-testing")),
  });
http(
  "several URI versions with disabled prefix",
  "@Get()@Version(['1','2'])a(){return 'ok'}",
  {
    steps:
      "app.enableVersioning({type:VersioningType.URI,prefix:false});" + listen,
    verify: async (app, r) => {
      assert.deepEqual(await get(app, "/1/users"), [200, "ok"]);
      assert.deepEqual(await get(app, "/2/users"), [200, "ok"]);
      assert.deepEqual(
        r.map
          .filter((m) => m.kind === "effectiveRoute")
          .map((m) => m.key)
          .sort(),
        ["GET /1/users", "GET /2/users"],
      );
    },
  },
);
http(
  "overlap on a single URI version",
  "@Get()@Version(['1','2'])a(){} @Get()@Version(['2','3'])b(){}",
  {
    options: "routeConflictPolicy:{duplicate:'error'}",
    steps: "app.enableVersioning({type:VersioningType.URI});await app.init()",
    rule: "NEST-ROUTE-001",
    error: conflict,
  },
);
for (const [active, opaque] of [
  [true, false],
  [false, false],
  [true, true],
  [false, true],
]) {
  probe(
    "conditional transitive guard active=" + active + " runtime=" + opaque,
    {
      declarations: `const enabled=${opaque ? "Boolean(" + active + ")" : active}
 @Injectable({scope:Scope.REQUEST}) class Current{}
 @Injectable()class Reader{constructor(@Inject(Current) current:Current){}}
 @Module({providers:[Current,Reader],exports:[Reader]})class Scoped{}
 @Module({providers:[{provide:Reader,useValue:{}}],exports:[Reader]})class Static{}
 @Injectable()class Guard{constructor(@Inject(Reader) reader:Reader){}canActivate(){return true}}`,
      members:
        "imports:[enabled?Scoped:Static],providers:[Guard,{provide:APP_GUARD,useExisting:Guard}]",
      rule: active && !opaque ? "NEST-GLOBAL-003" : undefined,
      error: active ? /request-scoped/ : undefined,
      verify: (_, r) => {
        if (opaque) assert.ok(r.unknown.some((g) => g.pack === "nestjs"));
      },
    },
  );
}
for (const scoped of [true, false])
  probe("global re-export lifecycle dependency " + scoped, {
    declarations: `import {Global} from '@nestjs/common'
 @Injectable(${scoped ? "{scope:Scope.REQUEST}" : ""})class Current{}
 @Module({providers:[Current],exports:[Current]})class Providers{}
 @Global()@Module({imports:[Providers],exports:[Providers]})class Shared{}
 @Injectable()class Mid{constructor(@Inject(Current)current:Current){}}
 @Injectable()class Listener{constructor(@Inject(Mid)mid:Mid){} onModuleInit(){traces.push('init')}}
 const traces=[]
 @Module({providers:[Mid,Listener]}) class Feature{}`,
    members:
      "imports:[Shared,Feature],providers:[{provide:'trace',useValue:traces}]",
    verify: (app, r) => {
      assert.deepEqual(app.get("trace"), scoped ? [] : ["init"]);
      assert.deepEqual(
        r.map
          .filter((m) => m.kind === "participantDependency")
          .map((m) => m.facts.distance),
        scoped ? [2] : [],
      );
    },
  });

probe("module graph instantiates the module constructor", {
  declarations:
    "@Module({})class Feature{constructor(@Inject('absent') value:unknown){}}",
  members: "imports:[Feature]",
  method: "createApplicationContext",
  steps: "",
  rule: "NEST-DI-006",
  error: /can't resolve dependencies of the Feature/,
});
probe("module graph supplies the containing module as a provider", {
  declarations: `@Module({})class Feature{}
  const configured={module:Feature,providers:[{provide:'owner',useFactory:(m)=>m.constructor.name,inject:[Feature]}]}`,
  members: "imports:[configured]",
  method: "createApplicationContext",
  steps: "",
  verify: (app) => assert.equal(app.get("owner"), "Feature"),
});
probe("module graph resolves a required alias even without a consumer", {
  members: "providers:[{provide:'alias',useExisting:'absent'}]",
  method: "createApplicationContext",
  steps: "",
  rule: "NEST-DI-006",
  error: /can't resolve dependencies of the alias/,
});
for (const override of [false, true])
  probe(
    "module graph inherits each metadata field unless replaced " + override,
    {
      declarations: `@Module({providers:[{provide:'key',useValue:42}],exports:['key']})class Parent{}
    @Module({${override ? "providers:[],exports:[]" : ""}})class Child extends Parent{}`,
      members:
        "imports:[Child],providers:[{provide:'result',useFactory:(x)=>x,inject:['key']}]",
      method: "createApplicationContext",
      steps: "",
      rule: override ? "NEST-DI-006" : undefined,
      error: override ? /can't resolve dependencies of the result/ : undefined,
      verify: (app) => {
        if (!override) assert.equal(app.get("result"), 42);
      },
    },
  );
for (const first of ["Static", "Scoped"])
  probe("module graph chooses the first re-exported provider " + first, {
    declarations: `@Injectable({scope:Scope.REQUEST})class Current{}
      @Module({providers:[{provide:'value',useValue:1}],exports:['value']})class Static{}
      @Module({providers:[{provide:'value',useClass:Current}],exports:['value']})class Scoped{}
      @Module({imports:[${first}],exports:[${first}]})class Bridge{}
      @Injectable()class Guard{constructor(@Inject('value') value:any){} canActivate(){return true}}`,
    members: `imports:[Bridge,${first === "Static" ? "Scoped" : "Static"}],providers:[Guard,{provide:APP_GUARD,useExisting:Guard}]`,
    rule: first === "Scoped" ? "NEST-GLOBAL-003" : undefined,
    error: first === "Scoped" ? /request-scoped/ : undefined,
    verify: (_, r) =>
      assert.ok(
        r.map.some(
          (x) =>
            x.kind === "lookup" &&
            x.key === "string:value" &&
            x.facts.targetModule?.endsWith("#" + first),
        ),
      ),
  });
for (const order of [
  [1, 2],
  [2, 1],
])
  probe("module graph resolves dynamic exports in import order " + order, {
    declarations: `@Module({})class Feature {
      static register(n){return {module:Feature,providers:[{provide:'base',useValue:n}],exports:['base']}}
    }`,
    members: `imports:[Feature.register(${order[0]}),Feature.register(${order[1]})],providers:[{provide:'result',useFactory:(x)=>x,inject:['base']}]`,
    method: "createApplicationContext",
    steps: "",
    verify: (app, report) => {
      assert.equal(app.get("result"), order[0]);
      const request = report.map.find(
        (x) => x.kind === "lookup" && x.key === "string:base",
      );
      assert.equal(request.status, "resolved");
      assert.ok(request.facts.targetModule.includes("#instance:"));
    },
  });

probe(
  "module graph distinguishes a dynamic definition from its decorated class",
  {
    declarations: "@Injectable()class Feature{}",
    members:
      "imports:[{module:Feature,providers:[{provide:'marker',useValue:42}]}]",
    method: "createApplicationContext",
    steps: "",
    verify: (app) => assert.equal(app.get("marker"), 42),
  },
);
probe(
  "module graph detects an inherited injectable marker on a direct import",
  {
    declarations: "@Injectable()class Parent{} class Feature extends Parent{}",
    members: "imports:[Feature]",
    method: "createApplicationContext",
    steps: "",
    rule: "NEST-MOD-001",
    error: /provider|@Injectable/,
  },
);

for (const override of [true, false])
  probe(
    "module graph does not prove a guard lifetime across a conditional replacement " +
      override,
    {
      declarations: `const key=Boolean(${override})?'value':'other';
    @Injectable({scope:Scope.REQUEST})class Current{}
    @Injectable()class Guard{constructor(@Inject('value') value:any){}canActivate(){return true}}`,
      members:
        "providers:[{provide:'value',useClass:Current},{provide:key,useValue:0},Guard,{provide:APP_GUARD,useExisting:Guard}]",
      error: override ? undefined : /request-scoped/,
      verify: (_, r) =>
        assert.ok(
          r.unknown.some(
            (g) => g.pack === "nestjs" && g.rules?.includes("NEST-GLOBAL-003"),
          ),
        ),
    },
  );

for (const decorator of ["", "@Module({})"])
  probe(
    "module graph leaves imperative module decoration open " +
      (decorator || "plain class"),
    {
      declarations: `${decorator}class Feature{}
      Module({providers:[{provide:'key',useValue:42}],exports:['key']})(Feature)
      class Reader {constructor(@Inject('key') public value:unknown){}}`,
      members:
        "imports:[Feature],providers:[Reader,{provide:'reader',useExisting:Reader}]",
      method: "createApplicationContext",
      steps: "",
      verify: (app, r) => {
        assert.equal(app.get("reader").value, 42);
        assert.ok(
          r.unknown.some(
            (g) =>
              g.pack === "nestjs" &&
              g.reason.includes("Incomplete registration scope"),
          ),
        );
      },
    },
  );

for (const [name, ctor, providers, missing] of [
  [
    "class metadata replaces an otherwise missing annotation",
    "constructor(value:Unused){}",
    ",{provide:'port',useValue:1}",
    false,
  ],
  ["dependency metadata creates a slot without a constructor", "", "", true],
  [
    "parameter metadata overrides a class dependency",
    "constructor(@Inject('wire') value:any){}",
    ",{provide:'wire',useValue:1}",
    false,
  ],
]) {
  probe(name, {
    declarations: `import {Dependencies as Keys} from '@nestjs/common'
    class Unused{}
    @Keys(['port'])class Reader{${ctor}}`,
    members: "providers:[Reader" + providers + "]",
    method: "createApplicationContext",
    steps: "",
    ...(missing ? { rule: "NEST-DI-006", error: /port/ } : {}),
    verify: (_app, report) =>
      assert.deepEqual(
        report.evaluations
          .filter((x) => x.rule === "NEST-DI-006")
          .map((x) => x.outcome),
        [missing ? "violation" : "pass"],
      ),
  });
}
probe(
  "an application guard alias does not expose the shared token for injection",
  {
    declarations: `@Injectable()class Guard{canActivate(){return true}}
 class Reader{constructor(@Inject(APP_GUARD) guard:any){}}`,
    members: "providers:[Guard,{provide:APP_GUARD,useExisting:Guard},Reader]",
    method: "createApplicationContext",
    steps: "",
    error: /APP_GUARD/,
    rule: "NEST-DI-006",
  },
);

for (const position of ["constructor", "property"])
  for (const present of [true, false])
    probe(
      `tokenless injection in a ${position} with provider present ${present}`,
      {
        declarations: `import {Dependencies} from '@nestjs/common'
      class Port { value = 42 }
      ${position === "constructor" ? "@Dependencies('unregistered')" : ""}
      class Reader { ${position === "constructor" ? "constructor(@Inject() public port: Port) {}" : "@Inject() port: Port"} }`,
        members: `providers:[{provide:'reader',useClass:Reader}${present ? ",Port" : ""}]`,
        compilerConfig: {
          experimentalDecorators: true,
          emitDecoratorMetadata: true,
        },
        method: "createApplicationContext",
        steps: "",
        ...(present ? {} : { rule: "NEST-DI-006", error: /Port/ }),
        verify: (app, report) => {
          if (present) assert.equal(app.get("reader").port.value, 42);
          const lookup = report.map.find((entry) => entry.kind === "lookup");
          assert.equal(lookup.key, "declaration:app.ts#Port");
          assert.equal(lookup.status, present ? "resolved" : "missing");
        },
      },
    );

const contextOptions = { method: "createApplicationContext", steps: "" };
for (const exported of [true, false])
  probe("global provider export reaches sibling " + exported, {
    ...contextOptions,
    declarations: `import {Global} from '@nestjs/common'
 @Global() @Module({providers:[{provide:'port',useValue:42}],exports:[${exported ? "'port'" : ""}]})class Shared{}
 class Reader{constructor(@Inject('port') public value:any){}}
 @Module({providers:[Reader,{provide:'reader',useExisting:Reader}]})class Consumer{}`,
    members: "imports:[Shared,Consumer]",
    ...(exported
      ? { verify: (app) => assert.equal(app.get("reader").value, 42) }
      : {
          rule: "NEST-DI-006",
          error: /can't resolve dependencies of the Reader/,
        }),
  });
probe("global provider imperative decorator avoids false missing", {
  ...contextOptions,
  declarations: `import {Global as Publish} from '@nestjs/common'
 @Module({providers:[{provide:'port',useValue:42}],exports:['port']})class Shared{}
 Publish()(Shared)
 class Reader{constructor(@Inject('port') public value:any){}}
 @Module({providers:[Reader,{provide:'reader',useExisting:Reader}]})class Consumer{}`,
  members: "imports:[Shared,Consumer]",
  verify: (app) => assert.equal(app.get("reader").value, 42),
});
for (const [name, args, error] of [
  ["string", "'SIGTERM'", /signals.map is not a function/],
  ["null element", "[null]", /toString/],
  ["explicit list", "['SIGTERM']"],
  ["defaults", ""],
])
  probe("shutdown registration " + name, {
    ...contextOptions,
    declarations: "class Listener{onApplicationShutdown(){}}",
    members: "providers:[Listener]",
    steps: "app.enableShutdownHooks(" + args + ")",
    ...(error ? { rule: "NEST-LIFE-001", error } : {}),
  });
for (const method of ["getProviders", "getControllers"])
  for (const [name, args, error] of [
    ["invalid options", "null", /metadataKey/],
    ["invalid inclusion", "{include:'wrong'}", /include.some/],
    ["empty list", "{include:[]}"],
    ["metadata filter", "{include:'ignored',metadataKey:'nonexistent'}"],
  ])
    probe("discovery query " + method + " " + name, {
      ...contextOptions,
      declarations:
        "import {DiscoveryModule, DiscoveryService as Lookup} from '@nestjs/core'",
      members: "imports:[DiscoveryModule]",
      steps: `const service=app.get(Lookup); const result=service.${method}(${args}); if(result.length)throw Error('unexpected matches')`,
      ...(error ? { rule: "NEST-DISCOVERY-001", error } : {}),
    });
for (const [name, loader, error] of [
  ["non callable", "42", /loaderFn is not a function/],
  [
    "undefined module",
    "()=>undefined",
    (err) => err instanceof TypeError && /DependenciesScanner/.test(err.stack),
  ],
  ["repeated", "()=>Feature"],
])
  probe("lazy load " + name, {
    ...contextOptions,
    declarations:
      "import {LazyModuleLoader as Loader} from '@nestjs/core'; @Module({providers:[{provide:'token',useValue:42}]})class Feature{}",
    steps:
      `const service=app.get(Loader);const ref=await service.load(${loader});` +
      (error
        ? ""
        : "const second=await service.load(()=>Feature);if(ref!==second||ref.get('token')!==42)throw Error('unexpected module reference')"),
    ...(error ? { rule: "NEST-LAZY-001", error } : {}),
  });

probe("lazy load uses the instrumented runtime service", {
  ...contextOptions,
  declarations: "import {LazyModuleLoader as Loader} from '@nestjs/core'",
  options:
    "instrument:{instanceDecorator:instance=>instance instanceof Loader?{load:()=>42}:instance}",
  steps:
    "const service=app.get(Loader); const value=await service.load(42);if(value!==42)throw Error('replacement ignored')",
  verify: (_, r) =>
    assert.ok(
      r.evaluations.some(
        (x) => x.rule === "NEST-LAZY-001" && x.outcome === "unknown",
      ),
    ),
});

probe("URI neutral versions stay unprefixed beside versioned routes", {
  declarations:
    "import {VERSION_NEUTRAL} from '@nestjs/common';" +
    "@Controller('items')class H{@Get()@Version(VERSION_NEUTRAL) neutral(){return 'neutral'} @Get()@Version(VERSION_NEUTRAL) duplicate(){return 'duplicate'} @Get()@Version('2')v2(){return 'v2'}}",
  members: "controllers:[H]",
  options: "routeConflictPolicy:{duplicate:'error'}",
  steps:
    "app.enableVersioning({type:VersioningType.URI,defaultVersion:'1'});" +
    listen,
  rule: "NEST-ROUTE-001",
  error: /Conflicting HTTP routes detected/,
});

probe("URI neutral and numbered versions can share a controller and handler", {
  declarations: `import {VERSION_NEUTRAL as neutral} from '@nestjs/common'
    @Controller('items')class H{
      @Get()@Version([neutral,'2']) read(){return 'available'}
      @Get() fallback(){return 'default'}
    }`,
  members: "controllers:[H]",
  options: "routeConflictPolicy:{duplicate:'error'}",
  steps:
    "app.enableVersioning({type:VersioningType.URI,defaultVersion:'1'});" +
    listen,
  verify: async (app, report) => {
    assert.deepEqual(await get(app, "/items"), [200, "available"]);
    assert.deepEqual(await get(app, "/v1/items"), [200, "default"]);
    assert.deepEqual(await get(app, "/v2/items"), [200, "available"]);
    assert.deepEqual(
      report.map
        .filter((x) => x.kind === "effectiveRoute")
        .map((x) => x.key)
        .sort(),
      ["GET /items", "GET /v1/items", "GET /v2/items"],
    );
  },
});

const { dependency } = require("../dependency-cases.cjs");
for (const shape of ["constructor", "alias", "base"])
  for (const present of [true, false])
    probe("dependency " + shape + (present ? " resolved" : " absent"), {
      ...dependency(shape, "'port'", present),
      method: "createApplicationContext",
      steps: "",
      rule: present ? undefined : "NEST-DI-006",
      error: present ? undefined : /can.t resolve dependencies/i,
      verify: async (_, report) =>
        assert.deepEqual(
          report.evaluations
            .filter((x) => x.rule === "NEST-DI-006")
            .map((x) => x.outcome),
          [present ? "pass" : "violation"],
        ),
    });

http("async observable stream", "@Sse()async a(){return of({data:'test'})}", {
  steps: listen,
  verify: async (a) => assert.match((await get(a, "/users"))[1], /data: test/),
});
http("async inert stream", "@Sse()async a(){return 'test'}", {
  steps: listen,
  rule: "NEST-RESP-002",
  verify: async (a) => assert.equal((await get(a, "/users"))[0], 500),
});
probe("global interceptor supplies the effective stream", {
  declarations:
    "import {APP_INTERCEPTOR as TOKEN} from '@nestjs/core'; @Controller('users')class C{@Sse()a(){return []}}",
  members:
    "controllers:[C],providers:[{provide:TOKEN,useValue:{intercept(){return of({data:'replacement'})}}}]",
  steps: listen,
  verify: async (a) =>
    assert.match((await get(a, "/users"))[1], /data: replacement/),
});

for (const [title, child, providers, expected, error, emit = true] of [
  [
    "own token replaces only its position",
    "constructor(@Inject('own') x:unknown){super(x)}",
    ["own", "tail"],
    ["pass", "pass"],
  ],
  [
    "shorter child still needs the inherited tail",
    "constructor(@Inject('own') x:unknown){super(x)}",
    ["own"],
    ["pass", "violation"],
    /tail/,
  ],
  [
    "own optional flag exempts inherited token",
    "constructor(@Inject('own') x:unknown,@Optional() y?:unknown){super(x,y)}",
    ["own"],
    ["pass", "pass"],
  ],
  [
    "emitted empty constructor clears inherited optional flags",
    "constructor(){super()}",
    ["base"],
    ["pass", "violation"],
    /tail/,
  ],
  [
    "no emitted child metadata retains optional flags",
    "constructor(){super()}",
    ["base"],
    ["pass", "pass"],
    undefined,
    false,
  ],
  [
    "child without constructor inherits both tokens and flags",
    "",
    ["base"],
    ["pass", "pass"],
  ],
])
  probe("metadata inheritance " + title, {
    declarations:
      "import {Optional} from '@nestjs/common';class Base{constructor(@Inject('base') x?:unknown,@Optional() @Inject('tail') y?:unknown){}} @Injectable() class Reader extends Base{" +
      child +
      "}",
    members:
      "providers:[Reader," +
      providers.map((x) => "{provide:'" + x + "',useValue:1}").join(",") +
      "]",
    method: "createApplicationContext",
    steps: "",
    compilerConfig: {
      experimentalDecorators: true,
      emitDecoratorMetadata: emit,
    },
    error,
    rule: error ? "NEST-DI-006" : undefined,
    verify: async (_, r) =>
      assert.deepEqual(
        r.evaluations
          .filter((x) => x.rule === "NEST-DI-006")
          .map((x) => x.outcome),
        expected,
      ),
  });
for (const optional of [true, false])
  probe("metadata inheritance sparse " + (optional ? "optional" : "required"), {
    declarations:
      "import {Optional,Dependencies} from '@nestjs/common';class Base{constructor(x?:unknown,y?:unknown,@Inject('tail') z?:unknown){}} @Dependencies('zero') class Reader extends Base{constructor(x:unknown," +
      (optional ? "@Optional() " : "") +
      "y?:unknown){super(x,y)}}",
    members:
      "providers:[Reader,{provide:'zero',useValue:0},{provide:'tail',useValue:2}]",
    method: "createApplicationContext",
    steps: "",
    error: optional ? undefined : /index \[1\]/,
    verify: async (_, r) => {
      const hole = r.map.find(
        (x) => x.kind === "lookup" && x.facts.slot === "parameter:1",
      );
      assert.equal(hole.status, optional ? "optional" : "unknown");
      assert.equal(hole.facts.optional, optional);
      assert.deepEqual(
        r.evaluations
          .filter((x) => x.rule === "NEST-DI-006")
          .map((x) => x.outcome)
          .sort(),
        ["pass", "pass", optional ? "pass" : "unknown"],
      );
    },
  });

for (const [title, decoration, emit, present, needsPort] of [
  ["no emitted metadata", "@Injectable()", false, false, true],
  ["inherited port registered", "@Injectable()", false, true, true],
  ["own empty design list", "@Injectable()", true, false, false],
  ["undecorated child", "", true, false, true],
])
  probe("inherited class list " + title, {
    declarations: `import {Dependencies} from '@nestjs/common';@Dependencies('port') class Base{} class Middle extends Base{} ${decoration} class Reader extends Middle{constructor(){super()}}`,
    members:
      "providers:[Reader" +
      (present ? ",{provide:'port',useValue:1}" : "") +
      "]",
    compilerConfig: {
      experimentalDecorators: true,
      emitDecoratorMetadata: emit,
    },
    method: "createApplicationContext",
    steps: "",
    rule: needsPort && !present ? "NEST-DI-006" : undefined,
    error: needsPort && !present ? /port/ : undefined,
    verify: (_, r) =>
      assert.deepEqual(
        r.evaluations
          .filter((x) => x.rule === "NEST-DI-006")
          .map((x) => x.outcome),
        needsPort ? [present ? "pass" : "violation"] : [],
      ),
  });

for (const present of [true, false])
  probe("inherited emitted types " + (present ? "resolved" : "missing"), {
    declarations:
      "import {Optional} from '@nestjs/common'; class Port {} class Base { constructor(@Optional() optional?:unknown, port?:Port){} } class Reader extends Base { constructor(){super()} }",
    members: "providers:[Reader" + (present ? ",Port" : "") + "]",
    compilerConfig: {
      experimentalDecorators: true,
      emitDecoratorMetadata: true,
    },
    method: "createApplicationContext",
    steps: "",
    rule: present ? undefined : "NEST-DI-006",
    error: present ? undefined : /Port/,
    verify: (_, r) =>
      assert.deepEqual(
        r.map
          .filter((x) => x.kind === "lookup" && x.key.endsWith("#Port"))
          .map((x) => x.status),
        [present ? "resolved" : "missing"],
      ),
  });
