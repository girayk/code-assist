const assert = require("node:assert/strict");
const { test } = require("node:test");
const { AsyncLocalStorage } = require("node:async_hooks");
const { fixtureRequire } = require("./runtime.cjs");
fixtureRequire("reflect-metadata");
const common = fixtureRequire("@nestjs/common");
const { Reflector } = fixtureRequire("@nestjs/core");
const { ExecutionContextHost } = fixtureRequire("@nestjs/core/internal");
const { lastValueFrom, of } = fixtureRequire("rxjs");

test("Reflector rejects nullish metadata keys and override targets", () => {
  const reflector = new Reflector();
  const target = {};
  Reflect.defineMetadata("roles", ["reader"], target);
  assert.deepEqual(reflector.get("roles", target), ["reader"]);
  assert.deepEqual(reflector.getAllAndOverride("roles", [target]), ["reader"]);
  for (const missing of [null, undefined]) {
    assert.throws(() => reflector.get(missing, target), TypeError);
    assert.throws(
      () => reflector.getAllAndOverride("roles", missing),
      TypeError,
    );
    assert.deepEqual(reflector.getAllAndMerge("roles", missing), []);
  }
});

test("ExecutionContextHost transport accessors need non-null arguments", () => {
  const request = {};
  assert.equal(
    new ExecutionContextHost([request]).switchToHttp().getRequest(),
    request,
  );
  for (const missing of [null, undefined]) {
    assert.throws(
      () => new ExecutionContextHost(missing).switchToHttp().getRequest(),
      TypeError,
    );
  }
});

test("AsyncLocalStorage run and exit call their respective callbacks", () => {
  const store = new AsyncLocalStorage();
  assert.equal(
    store.run(1, () => store.getStore()),
    1,
  );
  assert.equal(
    store.run(1, () => store.exit(() => store.getStore())),
    undefined,
  );
  assert.throws(() => store.run(1, 1), TypeError);
  assert.throws(() => store.exit(false), TypeError);
});

test("validation pipes invoke a configured exception factory on rejection", async () => {
  class Dto {}
  const issues = [{ message: "invalid input" }];
  const schema = { "~standard": { validate: () => ({ issues }) } };
  const validatorPackage = {
    validate: async () => [{ constraints: { isString: "invalid input" } }],
  };
  const transformerPackage = { plainToInstance: (type) => new type() };
  const hooks = { validatorPackage, transformerPackage };
  const error = new Error("custom validation exception");
  const factory = () => error;
  for (const [build, metadata] of [
    [
      (exceptionFactory) =>
        new common.StandardSchemaValidationPipe({ exceptionFactory }),
      { type: "body", schema },
    ],
    [
      (exceptionFactory) =>
        new common.ValidationPipe({ ...hooks, exceptionFactory }),
      { type: "body", metatype: Dto },
    ],
  ]) {
    await assert.rejects(
      build(factory).transform({}, metadata),
      (caught) => caught === error,
    );
    await assert.rejects(build(true).transform({}, metadata), TypeError);
    await assert.rejects(
      build(false).transform({}, metadata),
      common.BadRequestException,
    );
  }
});

test("serializers use the reflector and call a truthy default Standard Schema", async () => {
  class Controller {}
  const context = new ExecutionContextHost([], Controller, () => {});
  const next = { handle: () => of({ value: 1 }) };
  const reflector = new Reflector();
  const transformerPackage = { classToPlain: (value) => value };
  const make = (value) =>
    new common.ClassSerializerInterceptor(value, { transformerPackage });
  assert.deepEqual(
    await lastValueFrom(await make(reflector).intercept(context, next)),
    { value: 1 },
  );
  await assert.rejects(make(null).intercept(context, next), TypeError);
  const schema = {
    "~standard": {
      validate: ({ value }) => ({ value: { nextValue: value + 1 } }),
    },
  };
  const validate = (value) =>
    lastValueFrom(
      new common.StandardSchemaSerializerInterceptor(reflector, {
        schema: value,
      }).intercept(context, next),
    );
  assert.deepEqual(await validate(schema), { nextValue: 2 });
  await assert.rejects(
    validate({ "~standard": { validate: false } }),
    TypeError,
  );
  assert.deepEqual(await validate(false), { value: 1 });
});

test("unused validation callbacks and overridden serializer defaults do not throw", async () => {
  const pipe = new common.StandardSchemaValidationPipe({
    exceptionFactory: true,
  });
  assert.equal(await pipe.transform("ok", { type: "body" }), "ok");
  const classPipe = new common.ValidationPipe({
    exceptionFactory: "invalid",
    validatorPackage: { validate: async () => [] },
    transformerPackage: { plainToInstance: (type) => new type() },
  });
  assert.equal(
    await classPipe.transform("ok", { type: "body", metatype: String }),
    "ok",
  );
  const unused = new common.ClassSerializerInterceptor(null, {
    transformerPackage: { classToPlain: (x) => x },
  });
  assert.ok(unused);
  const handler = () => {};
  const schema = { "~standard": { validate: (value) => ({ value }) } };
  common.SerializeOptions({ schema })(handler);
  const serializer = new common.StandardSchemaSerializerInterceptor(
    new Reflector(),
    {
      schema: { "~standard": { validate: false } },
    },
  );
  const context = new ExecutionContextHost([], class Controller {}, handler);
  assert.deepEqual(
    await lastValueFrom(
      serializer.intercept(context, { handle: () => of({ ok: true }) }),
    ),
    { ok: true },
  );
});
