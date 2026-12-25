const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");
const evaluation = require("../.build/coverage");
const items = require("../.build/items");
const packs = loadPacks("packs");

function run(pack, files) {
  const deps = { [pack.dependency]: pack.version, ...pack.requires };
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
      ...files,
    },
    [pack],
  );
}

test("payload selector plans each candidate before yielding pass, violation and unknown", () => {
  const pack = packs.find((p) => p.name === "nest-jwt");
  const report = run(pack, {
    "a.ts": `import {JwtService} from '@nestjs/jwt';
      const jwt = new JwtService({signOptions:{expiresIn:'1h'}});
      const plain = new JwtService(); jwt.sign('payload',{expiresIn:'2h'});
      plain.sign('another',{}); plain.sign(opaque(),{});`,
  });
  const rule = "NEST-JWT-001";
  assert.deepEqual(
    report.evaluations
      .filter((x) => x.rule === rule)
      .map((x) => x.outcome)
      .sort(),
    ["pass", "unknown", "violation"],
  );
  assert.ok(
    report.coverage.some(
      (x) => x.rule === rule && x.planned === 3 && x.count === 3,
    ),
  );
  assert.equal(
    run(pack, { "a.ts": "export const unused=1" }).coverage.find(
      (x) => x.rule === rule,
    ).planned,
    0,
  );
});

test("item selector batch detects an omitted evaluator through analyze", (t) => {
  const pack = packs.find((p) => p.name === "nestjs");
  const files = {
    "a.ts": `import {UseGuards} from '@nestjs/common';
      class Good{canActivate(){}} @UseGuards(Good) class A{} @UseGuards(1) class B{} @UseGuards(opaque()) class C{}`,
  };
  const rule = "NEST-GUARD-001";
  const report = run(pack, files);
  assert.deepEqual(
    report.evaluations
      .filter((x) => x.rule === rule)
      .map((x) => x.outcome)
      .sort(),
    ["pass", "unknown", "violation"],
  );
  assert.ok(
    report.coverage.some(
      (x) => x.rule === rule && x.planned === 3 && x.count === 3,
    ),
  );
  t.mock.method(items, "checkItems", () => {});
  assert.throws(() => run(pack, files), /Missing check result.*NEST-GUARD-001/);
});

test("participant contracts batch pass, violation and unknown candidates and reject dropped evaluation", (t) => {
  const pack = packs.find((p) => p.name === "nest-bullmq");
  const report = run(pack, {
    "a.ts": `import {Module} from '@nestjs/common'; import {NestFactory} from '@nestjs/core';
      import {Processor,WorkerHost} from '@nestjs/bullmq';
      @Processor('ok') class Good extends WorkerHost {process(){}}
      @Processor('bad') class Bad {}
      @Processor('unknown') class Maybe extends dynamicBase() {}
      @Module({providers:[Good,Bad,Maybe]}) class Root{}
      NestFactory.createApplicationContext(Root);`,
  });
  const rule = "NEST-QUEUE-001";
  assert.deepEqual(
    report.evaluations
      .filter((x) => x.rule === rule)
      .map((x) => x.outcome)
      .sort(),
    ["pass", "unknown", "violation"],
  );
  assert.ok(
    report.coverage.some(
      (x) => x.rule === rule && x.planned === 3 && x.count === 3,
    ),
  );
  const empty = run(pack, { "a.ts": "export const unused=1" });
  assert.equal(empty.coverage.find((x) => x.rule === rule).planned, 0);
  assert.deepEqual(
    empty.scans.find((x) => x.domain === "participant boots").inputs,
    [],
  );
  const execute = evaluation.evaluateCandidates;
  t.mock.method(evaluation, "evaluateCandidates", (candidates) =>
    execute(candidates.slice(0, -1)),
  );
  assert.throws(
    () =>
      run(pack, {
        "a.ts": `import {Module} from '@nestjs/common'; import {NestFactory} from '@nestjs/core';
        import {Processor,WorkerHost} from '@nestjs/bullmq';
        @Processor('ok') class Good extends WorkerHost {process(){}}
        @Processor('bad') class Bad {}
        @Processor('unknown') class Maybe extends dynamicBase() {}
        @Module({providers:[Good,Bad,Maybe]}) class Root{}
        NestFactory.createApplicationContext(Root);`,
      }),
    /Missing check result.*NEST-QUEUE-001/,
  );
});

test("named participant registrations enumerate all decorated jobs before duplicate checks", (t) => {
  const pack = packs.find((p) => p.name === "nest-schedule");
  const files = {
    "a.ts": `import {Module,Injectable} from '@nestjs/common';
      import {NestFactory} from '@nestjs/core'; import {ScheduleModule,Cron} from '@nestjs/schedule';
      const name='sync'; @Injectable() class One{@Cron('* * * * *',{name}) a(){}}
      @Injectable() class Two{@Cron('* * * * *',{name}) b(){}}
      @Module({providers:[One]}) class A{}
      @Module({imports:[ScheduleModule.forRoot(),A,A],providers:[Two]}) class App{}
      NestFactory.createApplicationContext(App);`,
  };
  const rule = "NEST-SCHED-001";
  const report = run(pack, files);
  assert.deepEqual(
    report.evaluations
      .filter((x) => x.rule === rule)
      .map((x) => x.outcome)
      .sort(),
    ["pass", "violation"],
  );
  assert.ok(
    report.coverage.some(
      (x) => x.rule === rule && x.planned === 2 && x.count === 2,
    ),
  );
  const execute = evaluation.evaluateCandidates;
  t.mock.method(evaluation, "evaluateCandidates", (candidates) =>
    execute(candidates.slice(0, -1)),
  );
  assert.throws(() => run(pack, files), /Missing check result.*NEST-SCHED-001/);
});

test("numeric participant options batch every guarded field before evaluation", (t) => {
  const pack = packs.find((p) => p.name === "nest-throttler");
  const files = (value) => ({
    "a.ts": `import {Controller,Module,UseGuards,Get} from '@nestjs/common';
      import {NestFactory} from '@nestjs/core';
      import {Throttle,ThrottlerGuard,ThrottlerModule} from '@nestjs/throttler';
      @Controller() class Routes{@Get() @UseGuards(ThrottlerGuard) run(){}}
      @Module({controllers:[Routes],imports:[ThrottlerModule.forRoot([{ttl:${value},limit:1}])]}) class App{}
      const app=await NestFactory.create(App); await app.listen(3000);`,
  });
  const rule = "NEST-THROTTLE-001";
  const invalid = run(pack, files("' '")).evaluations.filter(
    (x) => x.rule === rule,
  );
  assert.deepEqual(invalid.map((x) => x.outcome).sort(), [
    "pass",
    "pass",
    "violation",
  ]);
  assert.ok(invalid.length === 3);
  const mocked = files("' '");
  mocked["a.ts"] += "vi.spyOn(ThrottlerGuard.prototype,'canActivate');";
  assert.ok(
    !run(pack, mocked).evaluations.some((x) => x.outcome === "violation"),
  );
  const unknown = run(pack, files("runtime()")).evaluations.filter(
    (x) => x.rule === rule,
  );
  assert.equal(unknown.length, 3);
  assert.deepEqual(unknown.map((x) => x.outcome).sort(), [
    "pass",
    "pass",
    "unknown",
  ]);
  assert.ok(
    run(pack, files("10")).coverage.some(
      (x) => x.rule === rule && x.planned === 3 && x.count === 3,
    ),
  );
  assert.equal(
    run(pack, { "a.ts": "export const unused=1" }).coverage.find(
      (x) => x.rule === rule,
    ).planned,
    0,
  );
  const execute = evaluation.evaluateCandidates;
  t.mock.method(evaluation, "evaluateCandidates", (candidates) =>
    execute(candidates.slice(0, -1)),
  );
  assert.throws(
    () => run(pack, files("10")),
    /Missing check result.*NEST-THROTTLE-001/,
  );
});

test("method participant contracts enumerate marked handlers before ownership and result checks", (t) => {
  const pack = packs.find((p) => p.name === "nest-microservices");
  const files = {
    "a.ts": `import {Module,Controller,UseFilters,type RpcExceptionFilter} from '@nestjs/common';
      import {NestFactory} from '@nestjs/core';
      import {MessagePattern,Transport} from '@nestjs/microservices';
      class Filter implements RpcExceptionFilter{catch(){return 'not-an-observable'}}
      class Provider{@MessagePattern('provider') handle(){}}
      @Controller() class ControllerHandler{@UseFilters(Filter) @MessagePattern('controller') handle(){}}
      @Module({providers:[Provider],controllers:[ControllerHandler]}) class App{}
      const app=await NestFactory.createMicroservice(App,{transport:Transport.GRPC}); await app.listen();`,
  };
  const handlerOnly = run(pack, files).evaluations.filter(
    (x) => x.rule === "NEST-MS-001",
  );
  assert.deepEqual(handlerOnly.map((x) => x.outcome).sort(), [
    "pass",
    "violation",
  ]);
  const filterResult = run(pack, files).evaluations.filter(
    (x) => x.rule === "NEST-MS-002",
  );
  assert.deepEqual(filterResult.map((x) => x.outcome).sort(), [
    "inapplicable",
    "violation",
  ]);
  for (const rule of ["NEST-MS-001", "NEST-MS-002"])
    assert.ok(
      run(pack, files).coverage.some(
        (x) => x.rule === rule && x.planned === x.count && x.planned > 0,
      ),
    );
  const execute = evaluation.evaluateCandidates;
  t.mock.method(evaluation, "evaluateCandidates", (candidates) =>
    execute(candidates.slice(0, -1)),
  );
  assert.throws(() => run(pack, files), /Missing check result.*NEST-MS-002/);
});

test("project unit rules plan known, invalid and unresolved values before evaluation", (t) => {
  const pack = packs.find((p) => p.name === "nest-terminus");
  const files = {
    "a.ts": `import {MemoryHealthIndicator} from '@nestjs/terminus';
      const memory = new MemoryHealthIndicator();
      memory.checkHeap('ok','2mb'); memory.checkHeap('bad','2s');
      memory.checkHeap('unknown',runtime());`,
  };
  const rule = "NEST-HEALTH-002";
  const report = run(pack, files);
  assert.deepEqual(
    report.evaluations
      .filter((x) => x.rule === rule)
      .map((x) => x.outcome)
      .sort(),
    ["pass", "unknown", "violation"],
  );
  assert.ok(
    report.coverage.some(
      (x) => x.rule === rule && x.planned === 3 && x.count === 3,
    ),
  );
  assert.equal(
    run(pack, { "a.ts": "export const unused=1" }).coverage.find(
      (x) => x.rule === rule,
    ).planned,
    0,
  );
  const execute = evaluation.evaluateCandidates;
  t.mock.method(evaluation, "evaluateCandidates", (candidates) =>
    execute(candidates.slice(0, -1)),
  );
  assert.throws(
    () => run(pack, files),
    /Missing check result.*NEST-HEALTH-002/,
  );
});

for (const [marker, member, rule] of [
  ["UsePipes", "transform", "NEST-PIPE-001"],
  ["UseFilters", "catch", "NEST-FILTER-001"],
]) {
  test(
    marker + " distinguishes explicit invalid members from incomplete context",
    () => {
      const pack = packs.find((p) => p.name === "nestjs");
      const inspect = (arg, body = "", other = "") =>
        run(pack, {
          "a.ts": `import {${marker} as Apply} from '@nestjs/common';@Apply(${arg}) ${other} class Handler{${body}}`,
        });
      const good = inspect("{" + member + "(){}}");
      const missing = inspect("{}");
      const invalid = inspect("{" + member + ":false}");
      const { compare } = require("../.build/engine");
      assert.deepEqual(
        compare(good, invalid).added.map((x) => x.rule),
        [rule],
      );
      assert.deepEqual(
        compare(good, missing).advisory.map((x) => x.rule),
        [rule],
      );
      assert.deepEqual(
        compare(missing, invalid).added.map((x) => x.rule),
        [rule],
      );
      for (const r of [inspect("null"), inspect("...[{" + member + ":1}]")])
        assert.deepEqual(
          compare(good, r).added.map((x) => x.rule),
          [rule],
        );
      for (const r of [
        inspect("()=>null"),
        inspect("{" + member + "(){}}"),
        inspect("{...runtime()}"),
        inspect("item()"),
      ])
        assert.deepEqual(r.findings, []);
      for (const r of [
        inspect("null", "static name=''"),
        inspect("null", "", "@rename()"),
        inspect("null", "static {}"),
      ])
        assert.deepEqual(compare(good, r).added, []);
      const opaque = inspect("{" + member + ":runtime()}");
      assert.equal(
        opaque.evaluations.find((x) => x.rule === rule).outcome,
        "unknown",
      );
      assert.equal(compare(opaque, invalid).uncertain.length, 1);
    },
  );
}

for (const [marker, member, rule] of [
  ["UsePipes", "transform", "NEST-PIPE-001"],
  ["UseFilters", "catch", "NEST-FILTER-001"],
]) {
  test(
    marker +
      " is checked on a controller whose earlier decorators only record metadata",
    () => {
      const pack = packs.find((p) => p.name === "nestjs");
      const outcome = (cls) => {
        const report = run(pack, {
          "a.ts": `import {Controller,Get,HttpCode,Injectable,${marker} as Apply} from '@nestjs/common';
import {custom} from './custom';
@Injectable() class Good{${member}(){}}
${cls}`,
        });
        const found = report.evaluations.filter((x) => x.rule === rule);
        assert.equal(found.length, 1, cls);
        return found[0].outcome;
      };
      for (const cls of [
        "@Controller('a') class C{@Get() @Apply(null) read(){}}",
        "@Controller('a') class C{@Apply(undefined) @Get() @HttpCode(200) read(){}}",
        "@Controller('a') @Apply(null) class C{@Get() read(){}}",
        "@Controller('a') class C{@Get() @Apply([Good]) read(){}}",
        "@Controller('a') class C{@Get() @Apply({" +
          member +
          ":true}) read(){}}",
        "@custom() @Controller('a') class C{@custom() @Get() @Apply(null) read(){} @custom() later(){}}",
        "@custom() @Apply(null) @Controller('a') class C{@Get() read(){}}",
      ])
        assert.equal(outcome(cls), "violation", cls);
      assert.equal(
        outcome("@Controller('a') class C{@Get() @Apply(Good) read(){}}"),
        "pass",
      );
      // A decorator that ran earlier can remove the name the check depends on.
      for (const cls of [
        "@Controller('a') @Apply(null) @custom() class C{@Get() read(){}}",
        "@Controller('a') @Apply(null) class C{@custom() read(){}}",
        "@Controller('a') class C{@Get() @Apply(null) @custom() read(){}}",
        "@Controller('a') class C{@custom() first(){} @Get() @Apply(null) read(){}}",
        "@Controller('a') class C{@Get() @Apply(null) static read(){} @custom() later(){}}",
      ])
        assert.equal(outcome(cls), "unknown", cls);
    },
  );
}

for (const [method, member, rule] of [
  ["useGlobalGuards", "canActivate", "NEST-GUARD-002"],
  ["useGlobalPipes", "transform", "NEST-PIPE-002"],
  ["useGlobalInterceptors", "intercept", "NEST-INT-002"],
]) {
  test(method + " is checked inside a called bootstrap function", () => {
    const pack = packs.find((p) => p.name === "nestjs");
    const outcome = (
      body,
      { create = "App", start = "bootstrap()", extra = "" } = {},
    ) => {
      const report = run(pack, {
        "main.ts": `import {Injectable,Module} from '@nestjs/common';
import {NestFactory} from '@nestjs/core';
import {FastifyAdapter} from '@nestjs/platform-fastify';
import {custom} from './custom';
@Injectable() class Item{${member}(){return true}}
${extra}
@Module({}) class App{}
async function bootstrap(){const app=await NestFactory.create(${create});${body}}
${start}`,
      });
      const found = report.evaluations.filter((x) => x.rule === rule);
      assert.equal(found.length, 1, body);
      return found[0].outcome;
    };
    const call = (value) =>
      "app." + method + "(" + value + ");await app.listen(3000)";
    for (const value of ["Item", "{}", "[Item]", "null,Item"])
      assert.equal(outcome(call(value)), "violation", value);
    for (const options of [
      { create: "App,{bufferLogs:true}" },
      { create: "App,new FastifyAdapter(),{bufferLogs:true}" },
      { start: "void bootstrap().catch(console.error)" },
    ])
      assert.equal(
        outcome(call("Item"), options),
        "violation",
        JSON.stringify(options),
      );
    assert.equal(outcome(call("null")), "pass");
    assert.equal(
      outcome(call("Fixed"), {
        extra:
          "@Injectable() class Fixed{static " + member + "(){return true}}",
      }),
      "pass",
    );
    for (const [body, options] of [
      [call("new Item()")],
      [call("app.get(Item)")],
      [call("{__proto__:Item.prototype}")],
      [call("Mixed"), { extra: "@Injectable() @custom() class Mixed{}" }],
      [call("Child"), { extra: "@Injectable() class Child extends Item{}" }],
      [
        call("Merged"),
        {
          extra:
            "@Injectable() class Merged{} namespace Merged{export function " +
            member +
            "(){return true}}",
        },
      ],
      [call("Item"), { create: "App,{instrument:{instanceDecorator:custom}}" }],
      [call("Item"), { create: "App,settings()" }],
      [call("Item"), { start: "export {bootstrap}" }],
      [call("Item"), { start: "if(enabled)bootstrap()" }],
      ["if(disabled)return;" + call("Item")],
      ["if(enabled){app." + method + "(Item)}"],
      ["try{app." + method + "(Item)}catch{}"],
      ["app." + method + "=()=>app;" + call("Item")],
    ])
      assert.equal(
        outcome(body, options),
        "unknown",
        body + JSON.stringify(options),
      );
  });
}
