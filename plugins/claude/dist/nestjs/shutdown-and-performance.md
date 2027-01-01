# nestjs 12.7.2 — shutdown-and-performance

Official best practices for @nestjs/core (shutdown-and-performance). Read the linked upstream sources before implementing this area.

## NEST-BP-036 — Enable shutdown hooks and implement the teardown interfaces in the right order

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** must
- **When:** The application owns connections, pools or timers that must be released when the process stops.
- **Guidance:** `onModuleDestroy`, `beforeApplicationShutdown` and `onApplicationShutdown` only run when you call `app.close()` or when `app.enableShutdownHooks()` registered signal listeners. The sequence inside one cycle is `onModuleDestroy` for every module, then `beforeApplicationShutdown(signal)`, then the adapter closes connections, then `onApplicationShutdown(signal)`. Within each hook, instances are grouped by hierarchy level: initialization runs from the deepest dependency level up to the root, and shutdown runs in the reverse order, so a provider is torn down after everything that depends on it. Errors in `onApplicationShutdown` are logged, not thrown, and the other hooks still run. Request-scoped instances never take part in any of this.
- **Avoid:** Expecting the hooks to run on `SIGTERM` without `enableShutdownHooks()`, closing a pool in `onModuleDestroy` while requests still use it, or assuming `onModuleDestroy` runs in registration order.
- **Prefer:** `app.enableShutdownHooks()` at bootstrap plus `OnModuleDestroy` / `BeforeApplicationShutdown` / `OnApplicationShutdown` on the providers that own resources.
- **Checklist:**
  - `enableShutdownHooks()` is called for long-running servers.
  - The provider that opens a resource is the one that closes it in a shutdown hook.
  - Teardown logic tolerates being skipped for request-scoped providers.
  - An e2e test calls `app.close()` and asserts the resource was released.

```ts
const app = await NestFactory.create(AppModule);
app.enableShutdownHooks();          // listens for SIGTERM/SIGINT/etc.
await app.listen(3000);

@Injectable()
export class DbPool implements OnApplicationShutdown {
  async onApplicationShutdown(signal?: string) {
    await this.pool.end(); // after the server has finished its requests
    this.logger.log(`closed on ${signal}`);
  }
}
```

- **Source:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/nest-application-context.ts#L298-L319
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/nest-application-context.ts#L368-L384
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/hooks/on-app-shutdown.hook.ts#L44-L68
- **Also:** https://docs.nestjs.com/fundamentals/lifecycle-events.md

## NEST-BP-037 — Close the application once and await the shared shutdown promise

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** Both a signal handler and a test or request path can trigger teardown.
- **Guidance:** `shutdown()` memoizes the in-flight teardown: a second caller that arrives while a cycle is running awaits the same promise instead of starting a concurrent teardown, and the promise is cleared once the cycle settles so the context can be closed again later. A shutdown that arrives during `init()` first waits for initialization to settle; a failed initialization does not stop the teardown, so partially acquired resources are still released. This means you can call `app.close()` from a signal handler and from an `afterAll` hook without racing. A `close()` after the teardown has finished runs the shutdown hooks again, so a hook that releases a resource must accept a second call.
- **Avoid:** Custom `isClosing` flags around `app.close()`, or calling `process.exit()` inside a signal handler before teardown finishes.
- **Prefer:** `await app.close()` in every path and let Nest's memoized shutdown sequence serialize them.
- **Checklist:**
  - No hand-rolled flag prevents concurrent `close()` calls.
  - Signal handlers await `app.close()` before exiting.
  - Tests close the application in `afterAll` / `finally`.

```ts
process.once('SIGTERM', async () => {
  await app.close();            // drains, runs hooks, closes the server
  process.exitCode = 0;
});

// tests
afterAll(async () => { await app.close(); });
```

- **Source:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/nest-application-context.ts#L285-L319
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/nest-application-context.ts#L386-L396

## NEST-BP-038 — Choose return503OnClosing and forceCloseConnections deliberately

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** The service runs behind a load balancer, uses keep-alive connections, or takes a long time to restart.
- **Guidance:** During shutdown Nest runs the shutdown hooks, closes the listening socket and waits for in-flight requests. `return503OnClosing` (default `false`) makes requests that arrive while the `onModuleDestroy` and `beforeApplicationShutdown` hooks run receive 503, so a load balancer stops routing to an instance that is going away; after that new connections are refused. Idle kept-alive connections then hold the shutdown until the keep-alive timeout. `forceCloseConnections` destroys every open socket, also those with a request in flight: `close()` finishes at once, and clients of running requests get a connection reset. Both are application options read when the adapter creates the server, so they must be passed to `NestFactory.create`, not set later. Without `forceCloseConnections`, in-flight requests still need their own timeouts; `return503OnClosing` does not bound the drain.
- **Avoid:** Relying on keep-alive connections to time out on their own during deploys, or setting these flags after the app was created.
- **Prefer:** `return503OnClosing: true` behind a load balancer; `forceCloseConnections: true` only where cutting running requests is acceptable, such as in development.
- **Checklist:**
  - Both options are passed to `NestFactory.create`.
  - In-flight requests have their own timeout budget.
  - A deploy test confirms the process exits promptly after `close()`.

```ts
const app = await NestFactory.create(AppModule, {
  return503OnClosing: true,      // 503 for new requests while the shutdown hooks run
  // forceCloseConnections: true would also cut the requests still running
});
```

- **Source:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/common/interfaces/nest-application-options.interface.ts#L33-L43
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/nest-application.ts#L103-L122
- **Also:** https://docs.nestjs.com/faq/keep-alive-connections.md

## NEST-BP-039 — Keep onModuleInit small and move cross-module readiness to onApplicationBootstrap

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** Startup work must wait until other modules are initialized, or a hook is slow enough to affect cold start.
- **Guidance:** `onModuleInit` runs for a module once its own dependencies are resolved, and Nest awaits each hierarchy level before moving to the next: the deepest imported modules and global modules go first and the root module last. `onApplicationBootstrap` runs after every module has initialized and before the server starts listening, which makes it the right place for work that reads across modules or must happen once per process. Both hooks run once per static instance, so a provider that is instantiated per request never sees them. Slow synchronous work in either hook delays the whole bootstrap; warm caches, run migrations and prime indexes here but keep the critical path short and do not block on user traffic.
- **Avoid:** Cross-module wiring inside `onModuleInit` (the other module may not be initialized yet), or long synchronous loops that delay `listen()`.
- **Prefer:** `onModuleInit` for a provider's own resources; `onApplicationBootstrap` for app-wide readiness work that may read other modules.
- **Checklist:**
  - Each hook only touches resources its own module owns, unless it is `onApplicationBootstrap`.
  - Bootstrap hooks do not run blocking loops over large data.
  - Hooks do not assume request-scoped instances exist.

```ts
@Injectable()
export class CacheWarmer implements OnApplicationBootstrap {
  constructor(private readonly cache: CacheService, private readonly repo: Repo) {}

  async onApplicationBootstrap() {
    await this.cache.warm(await this.repo.keys());   // all modules already initialized
  }
}
```

- **Source:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/hooks/on-module-init.hook.ts#L34-L61
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/nest-application.ts#L215-L223
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/hooks/utils/get-sorted-hierarchy-levels.ts#L1-L11
- **Also:** https://docs.nestjs.com/fundamentals/lifecycle-events.md

## NEST-BP-040 — Keep the request path allocation-light: no per-request validators, no scoped singletons

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** Throughput or p99 latency regressed after adding validation, serialization or logging layers.
- **Guidance:** Three things dominate framework overhead on a hot route: request-scoped provider instantiation (every instance in that tree is built per request), work repeated inside `transform()` of a pipe, and whole-body serialization. Compile schemas and validators once in a constructor, register validation per parameter rather than globally, and reuse singleton providers for anything that does not need request state. `ClassSerializerInterceptor` walks every object response of the handlers it covers, also plain ones, so do not bind it to handlers that already return plain JSON. Startup cost is separate: lazy-load modules that few requests touch, and avoid module-level providers that connect eagerly to remote systems during instantiation.
- **Avoid:** Building a schema, regex or class-transformer instance inside a request handler or `transform()`, or marking entire feature slices request-scoped.
- **Prefer:** Singletons with construction-time preparation, per-parameter pipes, and lazy loading for rarely used features.
- **Checklist:**
  - No validation schema is compiled per request.
  - Hot controllers depend only on static providers.
  - Serialization is skipped for handlers that return plain payloads.
  - Rarely used feature modules are lazy-loaded.

```ts
@Injectable()
export class QueryPipe implements PipeTransform {
  private readonly schema = z.object({ limit: z.coerce.number().int().max(100) });  // compiled once

  transform(value: unknown): unknown {
    const parsed = this.schema.safeParse(value);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return parsed.data;
  }
}
```

- **Source:** https://docs.nestjs.com/http/performance.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/pipes/pipes-consumer.ts#L29-L42
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/injector/instance-wrapper.ts#L483-L517
- **Also:** https://docs.nestjs.com/application/serialization.md
