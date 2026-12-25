import "reflect-metadata";
import { Reflector } from "@nestjs/core";
import {
  Processor,
  QueueEventsListener,
  WorkerHost,
  QueueEventsHost,
} from "@nestjs/bullmq";
import { BullExplorer } from "./node_modules/@nestjs/bullmq/dist/bull.explorer.js";
import { BullMetadataAccessor } from "./node_modules/@nestjs/bullmq/dist/bull-metadata.accessor.js";
import {
  CommandBus,
  CommandHandler,
  QueryBus,
  QueryHandler,
} from "@nestjs/cqrs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { HttpModule } from "@nestjs/axios";
import { NestConfigurationLoader } from "@nestjs/cli/lib/configuration/nest-configuration.loader.js";
import { OnEvent } from "@nestjs/event-emitter";
import { ResolveField } from "@nestjs/graphql";
import { MongooseModule } from "@nestjs/mongoose";
import { PassportStrategy } from "@nestjs/passport";
import { getModelToken, InjectModel } from "@nestjs/sequelize";
import { ServeStaticModule } from "@nestjs/serve-static";
import { getRepositoryToken, InjectRepository } from "@nestjs/typeorm";

const readJson = (url) => JSON.parse(readFileSync(url, "utf8"));

test("adapter runtime fixtures use the versions verified by the packs", () => {
  for (const adapter of [
    "axios",
    "bullmq",
    "cqrs",
    "cli",
    "event-emitter",
    "graphql",
    "mongoose",
    "passport",
    "sequelize",
    "serve-static",
    "typeorm",
  ]) {
    const installed = readJson(
      new URL(
        `./node_modules/@nestjs/${adapter}/package.json`,
        import.meta.url,
      ),
    );
    const line = `v${installed.version.split(".")[0]}`;
    const pack = readJson(
      new URL(
        `../../packs/npm/@nestjs/${adapter}/${line}/pack.json`,
        import.meta.url,
      ),
    );
    assert.equal(pack.dependency, `@nestjs/${adapter}`);
    assert.equal(installed.version, pack.version, pack.dependency);
  }
});

class Handler {
  run() {}
  get value() {
    return 1;
  }
}
const method = Object.getOwnPropertyDescriptor(Handler.prototype, "run");
const accessor = Object.getOwnPropertyDescriptor(Handler.prototype, "value");

test("GraphQL ResolveField accepts methods and rejects accessor descriptors", () => {
  const decorate = ResolveField();
  assert.doesNotThrow(() => decorate(Handler.prototype, "run", method));
  assert.throws(
    () => decorate(Handler.prototype, "value", accessor),
    TypeError,
  );
  assert.doesNotThrow(() =>
    decorate(Handler.prototype, "value", { value: Handler.prototype.run }),
  );
});

test("OnEvent needs a method descriptor at decoration time", () => {
  const decorate = OnEvent("start");
  assert.doesNotThrow(() => decorate(Handler.prototype, "run", method));
  assert.throws(() => decorate(Handler), TypeError);
  for (const descriptor of [undefined, 0, accessor]) {
    assert.throws(
      () => decorate(Handler.prototype, "value", descriptor),
      TypeError,
    );
  }
});

test("PassportStrategy rejects definite nonconstructors as eager bases", () => {
  class Strategy {}
  for (const base of [Strategy, null]) {
    assert.doesNotThrow(() => PassportStrategy(base));
  }
  for (const base of [undefined, 3, [], {}, () => Strategy]) {
    assert.throws(() => PassportStrategy(base), TypeError);
  }
});

test("Axios registration reads its options before creating providers", () => {
  assert.doesNotThrow(() => HttpModule.register({}));
  assert.doesNotThrow(() =>
    HttpModule.registerAsync({ useFactory: () => ({}) }),
  );
  for (const options of [undefined, null]) {
    assert.throws(() => HttpModule.register(options), TypeError);
    assert.throws(() => HttpModule.registerAsync(options), TypeError);
  }
});

test("ServeStatic async registration reads its options immediately", () => {
  assert.doesNotThrow(() =>
    ServeStaticModule.forRootAsync({ useFactory: () => [] }),
  );
  assert.doesNotThrow(() => ServeStaticModule.forRoot());
  for (const options of [undefined, null]) {
    assert.throws(() => ServeStaticModule.forRootAsync(options), TypeError);
  }
});

test("the Nest CLI reads the default configuration as strict JSON", () => {
  const fixtures = new Map([
    ["nest-cli.json", '{"projects": {},}'],
    ["null.json", "null"],
    ["whitespace.json", " "],
    ["comments.json", "// comment"],
    ["empty.json", ""],
    ["valid.json", '{"projects": {}}'],
    ["primitive.json", "false"],
  ]);
  const loader = new NestConfigurationLoader({
    read(name) {
      return fixtures.get(name);
    },
    readAnyOf(names) {
      assert.deepEqual(names, ["nest-cli.json", ".nest-cli.json"]);
      return this.read(names[0]);
    },
  });
  assert.throws(() => loader.load(), /Could not parse Nest CLI configuration/);
  assert.throws(() => loader.load("null.json"), TypeError);
  for (const name of ["whitespace.json", "comments.json"]) {
    assert.throws(
      () => loader.load(name),
      /Could not parse Nest CLI configuration/,
    );
  }
  for (const name of ["empty.json", "valid.json", "primitive.json"]) {
    assert.doesNotThrow(() => loader.load(name));
  }
});

test("TypeORM token and injection helpers immediately reject nullish entities", () => {
  class Entity {}
  assert.equal(getRepositoryToken(Entity), "EntityRepository");
  assert.equal(typeof InjectRepository(Entity), "function");
  for (const entity of [null, undefined]) {
    assert.throws(() => getRepositoryToken(entity), /circular dependency/i);
    assert.throws(() => InjectRepository(entity), /circular dependency/i);
  }
});

test("Sequelize token and injection helpers immediately reject nullish models", () => {
  class Model {}
  assert.equal(getModelToken(Model), "ModelRepository");
  assert.equal(typeof InjectModel(Model), "function");
  for (const model of [null, undefined]) {
    assert.throws(() => getModelToken(model), /circular dependency/i);
    assert.throws(() => InjectModel(model), /circular dependency/i);
  }
});

test("Mongoose feature registration accepts default and explicit arrays", () => {
  assert.deepEqual(MongooseModule.forFeature().providers, []);
  assert.deepEqual(MongooseModule.forFeature([]).providers, []);
  for (const models of [null, 42, "model", false, {}]) {
    assert.throws(() => MongooseModule.forFeature(models), TypeError);
  }
});

function provider(metatype) {
  return {
    metatype,
    instance: new metatype(),
    isDependencyTreeStatic: () => true,
  };
}

for (const [marker, host] of [
  [Processor, WorkerHost],
  [QueueEventsListener, QueueEventsHost],
]) {
  test("BullMQ checks " + host.name + " before opening a connection", () => {
    class Invalid {}
    class Intermediate extends host {}
    class Valid extends Intermediate {
      process() {}
    }
    marker("jobs")(Invalid);
    marker("jobs")(Valid);
    const access = new BullMetadataAccessor(new Reflector());
    // Stop at the actual explorer rejection. No worker or event stream is started.
    const explorer = new BullExplorer(
      { get: () => ({ opts: {} }) },
      { getProviders: () => [provider(Invalid)] },
      access,
    );
    assert.throws(
      () => explorer.register(),
      new RegExp("Invalid.*" + host.name),
    );
    assert.ok(access.isProcessor(Valid) || access.isQueueEventsListener(Valid));
    assert.ok(provider(Valid).instance instanceof host);
  });
}
for (const [marker, Bus] of [
  [CommandHandler, CommandBus],
  [QueryHandler, QueryBus],
]) {
  test(
    Bus.name +
      " requires an instance execute method and accepts an inherited one",
    async () => {
      class Task {}
      class Invalid {
        static execute() {}
      }
      class Base {
        async execute() {
          return 42;
        }
      }
      class Valid extends Base {}
      marker(Task)(Invalid);
      marker(Task)(Valid);
      const bus = new Bus();
      assert.throws(
        () => bus.register([provider(Invalid)]),
        /invalid .*handler.*execute/i,
      );
      bus.register([provider(Valid)]);
      assert.equal(await bus.execute(new Task()), 42);
    },
  );
}
