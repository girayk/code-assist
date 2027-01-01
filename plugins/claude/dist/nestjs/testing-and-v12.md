# nestjs 12.7.2 — testing-and-v12

Official best practices for @nestjs/core (testing-and-v12). Read the linked upstream sources before implementing this area.

## NEST-BP-041 — Use a standalone application context for CLIs, workers and hook tests

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** You need Nest's DI container and lifecycle hooks without an HTTP server.
- **Guidance:** `NestFactory.createApplicationContext(AppModule, options)` builds the container, initializes modules and runs `onModuleInit` / `onApplicationBootstrap` without creating a server. Because it initializes in the factory call, `--watch`-style workers and scripts get their hooks immediately; close the context with `await app.close()` in a `finally` block so teardown runs and the process can exit. Use `{ logger: false }` for CLI output or `{ bufferLogs: true }` plus a custom logger to keep startup logs out of stdout. `createApplicationContext` also accepts the context options (`abortOnError`, `preview`, `moduleIdGeneratorAlgorithm`), which makes it the right harness for testing lifecycle ordering and shutdown behaviour without an adapter.
- **Avoid:** Booting an HTTP app in a CLI script just to call a service, or forgetting `app.close()` so hooks never run and the process hangs.
- **Prefer:** `createApplicationContext(AppModule)` plus `app.get(Service)` and `await app.close()` in a `finally` block.
- **Checklist:**
  - Scripts and workers use `createApplicationContext`, not `NestFactory.create`.
  - The context is closed in a `finally` block.
  - Logging is configured for the script's output channel.

```ts
async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  try {
    await app.get(ReportService).run();
  } finally {
    await app.close();
  }
}
main();
```

- **Source:** https://docs.nestjs.com/standalone-applications.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/nest-application-context.ts#L260-L279
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/nest-application-context.ts#L285-L319

## NEST-BP-042 — Set abortOnError: false where a bootstrap failure must surface as an error

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** The application is created inside tests, a CLI command, a serverless handler or another embedding process.
- **Guidance:** `abortOnError` defaults to `true`: when scanning or dependency resolution throws (a missing export, an invalid module entry, a circular import), Nest logs the error and exits the process instead of rejecting the promise. That is right for a server entrypoint and wrong for anything that has to report the failure. Pass `abortOnError: false` to `NestFactory.create` or `createApplicationContext` and the error is rethrown to your code, so a test can assert the exact exception type (`UnknownDependenciesException`, `InvalidClassModuleException`, `UndefinedModuleEntryException`) and a CLI can print a clean message. Expect the option through `NestApplicationContextOptions`; the same flag is accepted by `create` and by context-creation helpers that forward options.
- **Avoid:** Testing invalid module metadata with the default options — the test runner process exits instead of failing the assertion.
- **Prefer:** `{ abortOnError: false }` in tests and embedded contexts, and asserting on the thrown exception.
- **Checklist:**
  - Every negative bootstrap test passes `abortOnError: false`.
  - Production entrypoints keep the default and log clearly before exiting.
  - No test depends on the process exiting.

```ts
import { UnknownDependenciesException } from '@nestjs/core/errors/exceptions/unknown-dependencies.exception.js';

const create = (module: Type<unknown>) =>
  NestFactory.createApplicationContext(module, { abortOnError: false, logger: false });

await expect(create(BrokenModule)).rejects.toBeInstanceOf(UnknownDependenciesException);
```

- **Source:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/nest-factory.ts#L415-L417
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/nest-factory.ts#L270-L280
- **Also:** https://docs.nestjs.com/fundamentals/testing.md

## NEST-BP-043 — Respect the v12 ESM runtime floor and import extensions

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** must
- **When:** You upgrade to Nest 12, run on Node.js 20.x or 22.x, or keep a CommonJS project or Jest test runner.
- **Guidance:** Nest 12 packages are ESM-only: `@nestjs/core` declares `type: module`, `main: ./index.js` and an `exports` map. Running a CommonJS application against them depends on `require(esm)`, which is unflagged from Node.js 20.19 and 22.12 (the 21.x line never got it), while the package itself only declares `engines: { node: '>= 20' }`. Generated ESM projects default to Vitest; Jest can load the ESM-only packages only on Node.js 24.9 or later, otherwise failing with `ERR_REQUIRE_ASYNC_MODULE`. Staying on CommonJS or Jest is supported — but stay on a runtime that can load ESM. In your own ESM code, relative imports need `.js` extensions and `__dirname` / `require` are gone.
- **Avoid:** Upgrading to v12 on Node.js 20.0–20.18, or running the v12 packages under Jest on Node.js below 24.9.
- **Prefer:** Node.js 22.12+ (or 24.9+ when using Jest), `.js` extensions on relative imports, `import.meta.dirname` instead of `__dirname`.
- **Checklist:**
  - Runtime satisfies the v12 floor for the module system in use.
  - Jest (if kept) runs on Node.js 24.9 or later; otherwise Vitest is used.
  - Relative imports in ESM sources carry a `.js` extension.
  - Build tooling does not assume CommonJS-only Nest packages.

```ts
// package.json of a Nest 12 app: { "type": "module" }
// packages/core/package.json (v12): "type": "module", "engines": { "node": ">= 20" }
// commonjs consumers need Node >= 20.19 or >= 22.12 for require(esm)

// relative imports in ESM sources
import { AppModule } from './app.module.js';
```

- **Source:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/package.json#L20-L36
- **Also:** https://docs.nestjs.com/migration-guide.md

## NEST-BP-044 — Use StandardSchemaSerializerInterceptor with @SerializeOptions({ schema }) in v12

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** The response shape already exists as a Zod, Valibot or ArkType schema and you do not want class-transformer decorators.
- **Guidance:** `StandardSchemaSerializerInterceptor` reads the schema from `@SerializeOptions({ schema })` on the handler or the class, with a default schema optionally passed to the interceptor, and validates/transforms the outgoing value through the schema's `~standard.validate()`. A handler-level schema wins over the class-level one. The interceptor is applied with `@UseInterceptors(...)` like any other, and it serializes a streaming body one object at a time, so it does not buffer the stream. A handler without a schema is sent unchanged. Keep `ClassSerializerInterceptor` for class-transformer models; choose one per handler rather than stacking both, since each walks the whole response.
- **Avoid:** Registering both serializers globally and letting two passes transform the same response, or expecting validation without `@SerializeOptions({ schema })`.
- **Prefer:** `@UseInterceptors(StandardSchemaSerializerInterceptor)` plus `@SerializeOptions({ schema })`, one serializer path per handler.
- **Checklist:**
  - Every handler using the interceptor declares a schema at method or class level.
  - Streaming handlers are checked to confirm the response is not buffered.
  - Only one serializer interceptor applies to a given handler.

```ts
@UseInterceptors(StandardSchemaSerializerInterceptor)
@SerializeOptions({ schema: userResponseSchema })
@Get(':id')
findOne(@Param('id') id: string) {
  return this.users.findOne(id);
}
```

- **Source:** https://docs.nestjs.com/migration-guide.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/common/serializer/standard-schema-serializer.interceptor.ts#L168-L207
- **Also:** https://docs.nestjs.com/application/serialization.md

## NEST-BP-045 — Control startup logging with bufferLogs, autoFlushLogs and useLogger

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** Tests capture noisy startup logs, or a CLI must replace Nest's logger before the first record is printed.
- **Guidance:** With `bufferLogs: true` the framework holds log records until `app.useLogger(customLogger)` or `app.flushLogs()` is called, which is how a custom logger replaces the default one before anything is printed. `autoFlushLogs` defaults to `true`: buffered logs are flushed and the buffer detached when initialization completes or fails, and the same flush runs in a `finally` block around `init()`, so an application that is never started with `listen()` (serverless handlers, e2e tests) does not hold logs forever. `NestFactory.createApplicationContext()` does not flush after a successful start: call `useLogger()` or `flushLogs()` there. Pass `{ logger: false }` to silence output entirely in tests, and set `forceConsole: true` where a test runner buffers `console` calls but not stdout writes.
- **Avoid:** Calling `app.useLogger()` without `bufferLogs: true` — the default logger has already printed the first startup records.
- **Prefer:** `bufferLogs: true` then `app.useLogger(logger)` before `listen()`; `logger: false` or `forceConsole: true` in tests where needed.
- **Checklist:**
  - `useLogger()` is called after `bufferLogs: true` and before `listen()`.
  - Tests that assert on logs either set `logger: false` or install a stub logger.
  - No custom code calls `flushLogs()` when `autoFlushLogs` already handles it, which it does not in a standalone context.

```ts
const app = await NestFactory.create(AppModule, { bufferLogs: true });
app.useLogger(new JsonLogger());          // replaces the default before anything prints
await app.listen(3000);

// tests: keep output quiet and nothing buffered
const testApp = await NestFactory.create(AppModule, { logger: false });
```

- **Source:** https://docs.nestjs.com/application/logger.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/nest-application-context.ts#L342-L353
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/nest-application.ts#L224-L229
