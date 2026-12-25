const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");

const nest = loadPacks("packs").find((x) => x.name === "nestjs");
const imports = `import {NestFactory} from '@nestjs/core'
import {Controller,Get,Module,Res,MiddlewareConsumer,Injectable,Inject,Scope} from '@nestjs/common'`;
function inspect(body) {
  const deps = { [nest.dependency]: nest.version, ...nest.requires };
  return analyze(
    {
      "package.json": JSON.stringify({ dependencies: deps }),
      "package-lock.json": JSON.stringify({
        packages: Object.fromEntries(
          Object.entries(deps).map(([name, version]) => [
            "node_modules/" + name,
            { version },
          ]),
        ),
      }),
      "app.ts": imports + "\n" + body,
    },
    [nest],
  );
}
const report = (controller, options = "", setup = "") =>
  inspect(`@Controller('users') class C { ${controller} }
@Module({controllers:[C]}) class App{}
async function bootstrap(){
 const app=await NestFactory.create(App,{logger:false,abortOnError:false,${options}})
 ${setup}
 await app.init()
}
bootstrap()`);

test("HTTP option checks record pass and violation outcomes", () => {
  const invalid = report("@Get() route(){return 'ok'}", "cookies:{secret:[]}");
  const secret = invalid.coverage.find((x) => x.rule === "NEST-HTTP-004");
  assert.deepEqual(
    invalid.evaluations
      .filter((x) => x.rule === "NEST-HTTP-004")
      .map((x) => x.outcome),
    ["violation"],
  );
  assert.equal(secret.count, 1);
  assert.equal(secret.planned, 1);

  const valid = report(
    "@Get() route(){return 'ok'}",
    "cookies:{secret:['strong-key']}",
  );
  assert.ok(
    valid.evaluations.some(
      (x) => x.rule === "NEST-HTTP-004" && x.outcome === "pass",
    ),
  );
});

test("route and response plans cover each eligible handler", () => {
  const result = report(
    "@Get('same') first(){return 'a'} @Get('same') second(@Res() response:any){}",
    "routeConflictPolicy:{duplicate:'error'}",
  );
  for (const rule of [
    "NEST-ROUTE-001",
    "NEST-ROUTE-002",
    "NEST-RESP-001",
    "NEST-RESP-002",
  ]) {
    const row = result.coverage.find((x) => x.rule === rule);
    assert.ok(row);
    assert.equal(row.count, row.planned);
    assert.ok(row.planned > 0);
  }
  assert.ok(
    result.evaluations.some(
      (x) => x.rule === "NEST-ROUTE-001" && x.outcome === "violation",
    ),
  );
  assert.ok(
    result.evaluations.some(
      (x) => x.rule === "NEST-ROUTE-001" && x.outcome === "pass",
    ),
  );
});

test("unresolved global prefix marks planned route checks unknown", () => {
  const result = report(
    "@Get() route(){return 'ok'}",
    "",
    "app.setGlobalPrefix(computePrefix())",
  );
  assert.ok(
    result.evaluations.some(
      (x) => x.rule === "NEST-ROUTE-001" && x.outcome === "unknown",
    ),
  );
  const noRoutes = report("");
  assert.ok(
    noRoutes.coverage.some(
      (x) => x.rule === "NEST-ROUTE-001" && x.count === 0 && x.planned === 0,
    ),
  );
});

test("hook and middleware checks have planned terminal results", () => {
  const hooks = report(
    "@Get() route(){return 'ok'}",
    "",
    "app.useSecurityHeaders(); app.useSecurityHeaders();",
  );
  const repeats = hooks.evaluations.filter((x) => x.rule === "NEST-HTTP-003");
  assert.deepEqual(repeats.map((x) => x.outcome).sort(), ["pass", "violation"]);
  assert.equal(
    hooks.coverage.find((x) => x.rule === "NEST-HTTP-003").count,
    repeats.length,
  );

  const middleware = inspect(`
@Module({}) class App { configure(consumer:MiddlewareConsumer){consumer.apply('bad').forRoutes('*')} }
async function bootstrap(){const app=await NestFactory.create(App,{logger:false});await app.init()}
bootstrap()`);
  const row = middleware.coverage.find((x) => x.rule === "NEST-MW-001");
  assert.ok(row);
  assert.equal(row.count, row.planned);
  assert.ok(
    middleware.evaluations.some(
      (x) => x.rule === "NEST-MW-001" && x.outcome === "violation",
    ),
  );
});

test("static lookups plan each forbidden lifetime rule", () => {
  const result = inspect(`
@Injectable({scope:Scope.REQUEST}) class RequestScoped{}
@Module({providers:[RequestScoped]}) class App{}
async function bootstrap(){const app=await NestFactory.createApplicationContext(App);app.get(RequestScoped)}
bootstrap()`);
  const row = result.coverage.find((x) => x.rule === "NEST-DI-002");
  assert.ok(row);
  assert.equal(row.count, row.planned);
  assert.ok(
    result.evaluations.some(
      (x) => x.rule === "NEST-DI-002" && x.outcome === "violation",
    ),
  );
});

test("controller metadata and host candidates terminate independently", () => {
  const missing = inspect(`
class C {@Get() route(){return 'ok'}}
@Module({controllers:[C]}) class App{}
async function bootstrap(){const app=await NestFactory.create(App,{logger:false});await app.init()}
bootstrap()`);
  const required = missing.coverage.find((x) => x.rule === "NEST-CTRL-002");
  assert.ok(required);
  assert.equal(required.count, required.planned);
  assert.ok(
    missing.evaluations.some(
      (x) => x.rule === "NEST-CTRL-002" && x.outcome === "violation",
    ),
  );

  const invalidHost = inspect(`
@Controller({host:[42]}) class C {@Get() route(){return 'ok'}}
@Module({controllers:[C]}) class App{}
async function bootstrap(){const app=await NestFactory.create(App,{logger:false});await app.init()}
bootstrap()`);
  const hosts = invalidHost.coverage.find((x) => x.rule === "NEST-CTRL-003");
  assert.ok(hosts);
  assert.equal(hosts.count, hosts.planned);
  assert.ok(
    invalidHost.evaluations.some(
      (x) => x.rule === "NEST-CTRL-003" && x.outcome === "violation",
    ),
  );
});

test("two applications may share the same controller and middleware owner", () => {
  const r =
    inspect(`@Controller()class SharedController{@Get()route(){return 'ok'}}
 @Module({controllers:[SharedController]})class Shared{configure(consumer:MiddlewareConsumer){consumer.apply('bad').forRoutes('*')}}
 @Module({imports:[Shared]})class A{}
 @Module({imports:[Shared]})class B{}
 async function run(){const a=await NestFactory.create(A); await a.init(); const b=await NestFactory.create(B);await b.init()}
 run()`);
  for (const rule of ["NEST-CTRL-002", "NEST-MW-001"])
    assert.equal(r.coverage.find((x) => x.rule === rule).planned, 2, rule);
});

test("repeated calls through one receiver helper have separate lookup results", () => {
  const r = inspect(`@Injectable({scope:Scope.REQUEST}) class Scoped{}
 @Module({providers:[Scoped]})class App{}
 function read(app){app.get(Scoped)}
 async function bootstrap(){const app=await NestFactory.createApplicationContext(App);read(app);read(app)}
 bootstrap()`);
  assert.equal(r.coverage.find((x) => x.rule === "NEST-DI-002").planned, 2);
});

const outcomesOf = (r, rule) =>
  r.evaluations.filter((x) => x.rule === rule).map((x) => x.outcome);

test("a controller decorated without decorator syntax is unknown", () => {
  const boot = "NestFactory.create(App)";
  for (const [setup, outcome] of [
    ["", "violation"],
    ["class Other{} Controller('x')(Other)", "violation"],
    ["Controller('cats')(Cats)", "unknown"],
    ["Reflect.decorate([Controller('cats')],Cats)", "unknown"],
    ["(Reflect as any).decorate([Controller('cats')],Cats)", "unknown"],
    ["(Reflect as any).metadata('path','cats')(Cats)", "unknown"],
    ["Reflect.defineMetadata('path','cats',Cats)", "unknown"],
    ["for(const c of [Cats])Controller('cats')(c)", "unknown"],
  ])
    assert.deepEqual(
      outcomesOf(
        inspect(`class Cats{@Get()route(){return 'ok'}}
${setup}
@Module({controllers:[Cats]})class App{}
${boot}`),
        "NEST-CTRL-002",
      ),
      [outcome],
      setup,
    );
});

test("a native response that earlier middleware or a guard may send is unknown", () => {
  const route = "@Get() route(@Res() response:any){}";
  const response = (options, setup) =>
    outcomesOf(report(route, options, setup), "NEST-RESP-001");
  assert.deepEqual(response("", ""), ["violation"]);
  assert.deepEqual(response("", "app.enableCors()"), ["violation"]);
  assert.deepEqual(response("", "app.use((req,res)=>res.end())"), ["unknown"]);
  assert.deepEqual(response("", "app.useGlobalGuards(guard)"), ["unknown"]);
  const module = (body, providers = "") =>
    outcomesOf(
      inspect(`import {APP_GUARD} from '@nestjs/core'
@Controller()class C{${route}}
class Guard{canActivate(){return true}}
@Module({controllers:[C],providers:[${providers}]})class App{${body}}
async function run(){const app=await NestFactory.create(App);await app.init()}
run()`),
      "NEST-RESP-001",
    );
  assert.deepEqual(module(""), ["violation"]);
  assert.deepEqual(module("", "{provide:APP_GUARD,useClass:Guard}"), ["unknown"]);
  assert.deepEqual(
    module("configure(consumer:MiddlewareConsumer){consumer.apply((a,b,next)=>next()).forRoutes('*')}"),
    ["unknown"],
  );
});
