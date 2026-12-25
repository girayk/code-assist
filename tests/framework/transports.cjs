const { test } = require("node:test");
const assert = require("node:assert/strict");
const { assess } = require("./runtime.cjs");
const { Logger, ConsoleLogger } = require("@nestjs/common");
const {
  ClientKafka,
  getGrpcPackageDefinition,
} = require("@nestjs/microservices");
const { MultipartModule } = require("@nestjs/platform-fastify/multipart");

test("Kafka construction defaults missing options but reads explicit null", () => {
  for (const field of ["client", "consumer"]) {
    assert.throws(() => new ClientKafka({ [field]: null }), TypeError);
    assert.doesNotThrow(() => new ClientKafka({ [field]: undefined }));
    assess(
      {
        "client.ts": `import {ClientKafka} from '@nestjs/microservices';new ClientKafka({${field}:null})`,
      },
      ["NEST-KAFKA-001"],
    );
  }
});
test("gRPC definition sources are mutually exclusive and one is required", () => {
  const packageDefinition = {};
  assert.equal(
    getGrpcPackageDefinition({ packageDefinition }),
    packageDefinition,
  );
  assert.throws(() => getGrpcPackageDefinition({}), /must be defined/);
  assert.throws(
    () => getGrpcPackageDefinition({ protoPath: "a.proto", packageDefinition }),
    /cannot be defined/,
  );
  assess(
    {
      "client.ts":
        "import {getGrpcPackageDefinition} from '@nestjs/microservices'; getGrpcPackageDefinition({protoPath:'a.proto',packageDefinition:{}})",
    },
    ["NEST-GRPC-001"],
  );
});
test("async multipart module reads options before bootstrap", () => {
  assert.throws(() => MultipartModule.registerAsync(null), TypeError);
  assert.doesNotThrow(() =>
    MultipartModule.registerAsync({ useFactory: () => ({}) }),
  );
  assess(
    {
      "upload.ts":
        "import {MultipartModule} from '@nestjs/platform-fastify/multipart'; MultipartModule.registerAsync(null)",
    },
    ["NEST-UPLOAD-001"],
  );
});
test("Logger rejects direct Logger subclasses and accepts ConsoleLogger", () => {
  class Invalid extends Logger {}
  class Valid extends ConsoleLogger {}
  Logger.overrideLogger(false);
  assert.throws(() => Logger.overrideLogger(new Invalid()), /extends Logger/);
  assert.doesNotThrow(() => Logger.overrideLogger(new Valid()));
  assess(
    {
      "log.ts":
        "import {Logger} from '@nestjs/common';class Invalid extends Logger{} Logger.overrideLogger(new Invalid())",
    },
    ["NEST-LOG-001"],
  );
});
test("the pinned core manifest supplies the Node engine constraint", () => {
  const pack = require("../../packs/npm/@nestjs/core/v12/pack.json");
  assert.equal(
    require("@nestjs/core/package.json").engines.node.replaceAll(" ", ""),
    pack.manifest.declarations.find((x) => x.compatibility).compatibility.range,
  );
});

test("the RPC proxy accepts a plain reply from a matching custom filter", async () => {
  const { RpcException } = require("@nestjs/microservices");
  const { RpcProxy } = require("@nestjs/microservices/context/rpc-proxy.js");
  const {
    RpcExceptionsHandler,
  } = require("@nestjs/microservices/exceptions/rpc-exceptions-handler.js");
  const { lastValueFrom, throwError, toArray } = require("rxjs");
  const handler = new RpcExceptionsHandler();
  handler.setCustomFilters([
    { exceptionMetatypes: [RpcException], func: () => "reply" },
  ]);
  const proxy = new RpcProxy().create(
    async () => throwError(() => new RpcException("failure")),
    handler,
  );
  assert.deepEqual(await lastValueFrom((await proxy(null)).pipe(toArray())), [
    "reply",
  ]);
});
