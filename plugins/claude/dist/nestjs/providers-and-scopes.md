# nestjs 12.7.2 — providers-and-scopes

Official best practices for @nestjs/core (providers-and-scopes). Read the linked upstream sources before implementing this area.

## NEST-BP-031 — Mark request-scoped providers durable when they may be shared across requests

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** must
- **When:** A request-scoped provider exists only to carry context that many requests share, such as the tenant.
- **Guidance:** A `Scope.REQUEST` provider is instantiated once per request. `durable: true` lets requests share it, but only after you register a `ContextIdStrategy` with `ContextIdFactory.apply()`. The strategy maps requests to a shared context id, for example one per tenant, and a durable provider keeps one instance per shared id; without a strategy the flag changes nothing. A provider that is request-scoped only through its dependencies is durable when all of them are durable. One that declares `Scope.REQUEST` follows its own flag and keeps the first instance of a non-durable dependency. Declare the flag on the provider class or in a custom provider (`{ provide, useClass, scope: Scope.REQUEST, durable: true }`). Return the shared values as `payload` from the strategy: in a durable tree `REQUEST` is that payload, not the request. Durable providers get no lifecycle hooks, and every request with the same id sees what they hold. Keep only data of the shared key in them, never the user, the auth principal or the trace id.
- **Avoid:** `durable: true` without a registered strategy, or on a provider that holds the user or other per-request state.
- **Prefer:** Durable, read-only providers for data of the shared key, such as the tenant; non-durable providers for everything that belongs to one request.
- **Checklist:**
  - Durable providers hold only data of the shared key, no user or trace data.
  - Every non-static dependency of a durable provider is itself durable.
  - Per-request mutable state stays in non-durable providers or in interceptor locals.

```ts
// main.ts: ContextIdFactory.apply(strategy) must run first, and its attach()
// returns { resolve, payload: { tenantId } }
@Injectable({ scope: Scope.REQUEST, durable: true })
export class TenantIdentity {
  constructor(@Inject(REQUEST) private readonly payload: { tenantId: string }) {}

  get tenantId(): string {
    return this.payload.tenantId;
  }
}
```

- **Source:** https://docs.nestjs.com/fundamentals/injection-scopes.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/injector/instance-wrapper.ts#L305-L335
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/helpers/context-creator.ts#L75-L90

## NEST-BP-032 — Carry per-request context in an explicit holder instead of spreading REQUEST injection

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** Several services deep in the call tree need the current request, tenant or trace id.
- **Guidance:** Every provider that injects the `REQUEST` token becomes request-scoped, and the scope spreads upwards through everyone that depends on it: repositories, caches and controllers all become per-request instances and lose lifecycle hooks. Keep one narrow request-scoped provider (or an `AsyncLocalStorage` store established by middleware) as the single holder of per-request context, and inject it only where the context is actually needed. Services that just pass a value through should take it as a method argument. Model the context as an interface so tests can provide a stub without building a request.
- **Avoid:** Injecting `@Inject(REQUEST)` in repositories, loggers and mappers so that a method can read a header.
- **Prefer:** One request-scoped context provider (or AsyncLocalStorage) injected at the edge, with plain arguments below it.
- **Checklist:**
  - The `REQUEST` token is injected in at most a handful of dedicated context providers.
  - Repositories and domain services receive context values as arguments.
  - The context type is an interface that tests can substitute.

```ts
@Injectable({ scope: Scope.REQUEST })
export class RequestContext {
  constructor(@Inject(REQUEST) private readonly req: Request) {}
  get tenantId(): string { return this.req.headers['x-tenant'] as string; }
}

@Injectable()   // stays singleton
export class OrdersService {
  constructor(private readonly repo: OrdersRepository) {}

  async list(context: { tenantId: string }) {
    return this.repo.listByTenant(context.tenantId);
  }
}
```

- **Source:** https://docs.nestjs.com/fundamentals/injection-scopes.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/injector/abstract-instance-resolver.ts#L22-L40
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/helpers/context-creator.ts#L75-L90

## NEST-BP-033 — Release per-request resources in an interceptor's finalize(), not in a lifecycle hook

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** must
- **When:** A request-scoped provider opens something per request (transaction, connection, file handle, timer).
- **Guidance:** Lifecycle hooks are skipped for instances whose dependency tree is not static: Nest simply does not call `onModuleDestroy` or `onApplicationShutdown` on request-scoped providers, and the instances are discarded after the response. The hook walk also ignores non-static wrappers when it groups instances by hierarchy level, and transient instances are only included through their static instances. Durable providers are the same: they live until the context goes away, which for a durable context can be longer than one request. So release per-request resources where the request ends — in an interceptor's `finalize()`, or in a `res.on('close')` handler — and keep the cleanup idempotent, since a stream can complete or error.
- **Avoid:** `onModuleDestroy()` on a `Scope.REQUEST` provider to close a transaction or clear a timer.
- **Prefer:** `finalize(() => release())` in a request-scoped interceptor, or a `close` listener on the response.
- **Checklist:**
  - Request-scoped providers contain no lifecycle-hook cleanup.
  - The interceptor that creates the resource also releases it in `finalize()`.
  - Cleanup tolerates a second call on error paths.

```ts
@Injectable({ scope: Scope.REQUEST })
export class TransactionInterceptor implements NestInterceptor {
  constructor(private readonly db: Db) {}

  async intercept(_ctx: ExecutionContext, next: CallHandler) {
    const tx = await this.db.begin();
    return next.handle().pipe(
      finalize(async () => { await tx.close().catch(() => undefined); }),
    );
  }
}
```

- **Source:** https://docs.nestjs.com/fundamentals/lifecycle-events.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/hooks/utils/get-instances-grouped-by-hierarchy-level.ts#L22-L40
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/hooks/on-module-init.hook.ts#L34-L61

## NEST-BP-034 — Declare factory dependencies in the inject array and mark optional ones explicitly

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** must
- **When:** You register a `useFactory` provider, especially one whose parameters are optional or resolved by token.
- **Guidance:** A factory provider receives exactly what its `inject` array names, positionally. Every slot must be a non-null token: a `null` or `undefined` slot — including a sparse array — throws `UndefinedDependencyException` at bootstrap, and an empty `inject` with parameters that expect values passes `undefined`. For optional inputs use `{ token, optional: true }` instead of relying on a missing token. A factory may be `async`; Nest awaits the returned promise before injecting the value, but only along that provider's own resolution, so a factory that returns an unresolved promise must be awaited by Nest, not by a dependent's constructor. Keep factories pure: they may be called once and the result is cached for the provider's scope.
- **Avoid:** `useFactory: (config) => ..., inject: [null]` (fails at bootstrap) or reading configuration from globals instead of `inject`.
- **Prefer:** `useFactory` with a complete `inject` array, `{ token, optional: true }` for optional inputs, and tokens shared as constants.
- **Checklist:**
  - The `inject` array length matches the factory signature.
  - No `inject` slot is null, undefined or sparse.
  - Optional inputs use `{ token, optional: true }` and are handled when absent.
  - Async factories return a promise that resolves to the provider value.

```ts
@Module({
  providers: [
    {
      provide: HTTP_CLIENT,
      useFactory: async (cfg: AppConfig, logger?: Logger) => {
        return createClient(cfg.baseUrl, { logger });
      },
      inject: [AppConfig, { token: Logger, optional: true }],
    },
  ],
  exports: [HTTP_CLIENT],
})
export class HttpClientModule {}
```

- **Source:** https://docs.nestjs.com/fundamentals/custom-providers.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/injector/injector.ts#L650-L680
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/injector/injector.ts#L873-L884
- **Also:** https://docs.nestjs.com/fundamentals/async-providers.md

## NEST-BP-035 — Pick the custom-provider shape that matches the value's lifetime

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** You register a token with `useValue`, `useClass`, `useFactory` or `useExisting` and want it injectable by other modules.
- **Guidance:** A custom provider must have a `provide` token plus at least one binding: `useClass`, `useValue` (an own property, even `undefined`), `useFactory` or `useExisting` — anything else throws `InvalidProviderException` at bootstrap. The binding is checked in the order class, value, factory, alias, so a provider that sets two of them silently picks the first. `useValue` is bound when the module is defined and is shared by reference; anything that must be produced from runtime configuration belongs in `useFactory`. Scope is inherited from the class for `useClass` and from the alias target for `useExisting`. Export the token, not the class, when consumers should depend on the interface.
- **Avoid:** `{ provide: TOKEN }` with no binding, or a `useValue` object that is mutated later and expected to stay in sync with configuration.
- **Prefer:** `useClass` for classes, `useFactory` for configured values, `useValue` for constants, `useExisting` for aliases.
- **Checklist:**
  - Every custom provider has a `provide` token and exactly one binding.
  - Runtime configuration is built with `useFactory`, not `useValue`.
  - The exported token is the one consumers inject.

```ts
export const RATE_LIMIT = Symbol('RATE_LIMIT');

@Module({
  providers: [
    { provide: RATE_LIMIT, useFactory: (cfg: AppConfig) => cfg.rateLimit, inject: [AppConfig] },
    { provide: CachePort, useExisting: RedisCacheService },
    { provide: RedisCacheService, useClass: RedisCacheService },
    { provide: APP_NAME, useValue: 'orders' },
  ],
  exports: [RATE_LIMIT, CachePort],
})
export class PlatformModule {}
```

- **Source:** https://docs.nestjs.com/fundamentals/custom-providers.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/injector/module.ts#L311-L332
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/injector/module.ts#L334-L348
