# nestjs 12.7.2 — modules-and-di

Official best practices for @nestjs/core (modules-and-di). Read the linked upstream sources before implementing this area.

## NEST-BP-008 — Export the smallest token set a module's importers actually need

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** You add a provider to a module and are deciding whether it belongs in `exports`.
- **Guidance:** `exports` is the module's public API to other modules. Export only the providers other modules inject, or the modules they must re-export. Everything else stays private, so it can be renamed, split or replaced without touching consumers. `exports` accepts provider tokens that are registered locally, or module classes that this module imports; anything else fails bootstrap with `UnknownExportException`, including a class that is only listed in `controllers`. When a barrel module re-exports several feature modules, keep it shallow: long chains hide which module a provider comes from. They do not create extra instances.
- **Avoid:** `exports: [CatsService, CatsHelper, CatsMapper, ...]` as a habit, or exporting a controller class.
- **Prefer:** Exporting the facade service and any token consumers genuinely inject; keep helpers private.
- **Checklist:**
  - Every exported token is injected by at least one other module.
  - No controller or filter class appears in `exports`.
  - Re-exported modules are listed in `imports` of the same module.

```ts
@Module({
  imports: [DatabaseModule],
  providers: [CatsService, CatsMapper],
  exports: [CatsService, DatabaseModule],
})
export class CatsModule {}
```

- **Source:** https://docs.nestjs.com/modules.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/injector/module.ts#L492-L508

## NEST-BP-009 — Use @Global() only for infrastructure imported once from the root

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** A module would otherwise be imported by most feature modules, such as logging, configuration or an in-process event bus.
- **Guidance:** A `@Global()` module is registered once and its exported providers become visible in every module without an explicit import. That convenience hides dependencies: a feature module that injects a global provider looks like it works standalone but does not, and tests that build only that module fail with `UnknownDependenciesException`. Import a global module exactly once, from the root module, and keep the global surface small — ideally one or two tokens. Everything domain-specific should stay explicit. Verifying a feature module in isolation is only meaningful if its dependencies come through its own `imports`.
- **Avoid:** Marking feature modules `@Global()` to avoid writing `imports`, or importing a global module in several places.
- **Prefer:** One `CoreModule` decorated `@Global()` that exports a small set of cross-cutting providers, imported once from `AppModule`.
- **Checklist:**
  - Each `@Global()` module exports only cross-cutting tokens.
  - The global module is imported once, from the root module.
  - Feature-module tests build without relying on global providers.

```ts
@Global()
@Module({ providers: [LoggerService], exports: [LoggerService] })
export class CoreModule {}

@Module({ imports: [CoreModule] })   // imported once, from the root
export class AppModule {}
```

- **Source:** https://docs.nestjs.com/modules.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/injector/container.ts#L408-L423

## NEST-BP-010 — Return a complete dynamic module object from static forRoot/forFeature methods

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** A module needs configuration or per-import options, such as `forRoot(options)` and `forFeature([Entity])`.
- **Guidance:** A dynamic module must return an object carrying `module` — the class whose metadata Nest should scan — together with whatever `providers`, `exports`, `controllers`, `imports` and `global` flag the factory computed. Nest merges those lists with the class's own decorator metadata, so for a token declared in both places the returned provider replaces the decorator's one. `global: true` on the returned object makes that specific registration global; use it only for root configuration modules. Since scanning awaits promises, an async factory (for example one reading environment configuration) is supported. By default each returned object is a separate module instance, also with equal options, and so is a new class per call. Reuse one returned object, or set `moduleIdGeneratorAlgorithm: 'deep-hash'`, to share the instance.
- **Avoid:** Returning `{ providers, exports }` without `module`, or calling `forRoot()` in several modules and expecting one shared instance.
- **Prefer:** Returning `{ module: ConfigModule, providers, exports }`, with `global: true` only where intended.
- **Checklist:**
  - The returned object always names the `module` class.
  - Providers are declared either in the decorator or in the returned object, not both.
  - `global: true` appears only on root-level configuration modules.

```ts
@Module({})
export class StoreModule {
  static forRoot(options: StoreOptions): DynamicModule {
    return {
      module: StoreModule,
      providers: [{ provide: STORE_OPTIONS, useValue: options }, StoreService],
      exports: [StoreService],
    };
  }
}
```

- **Source:** https://docs.nestjs.com/fundamentals/dynamic-modules.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/scanner.ts#L162-L175

## NEST-BP-011 — Alias a provider with useExisting instead of registering the class again

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** The same implementation should be injectable under two tokens, such as a concrete class and an abstract interface token.
- **Guidance:** `useExisting` points a token at another already-registered provider, so both tokens resolve to one instance. `useClass` with the same class under a second token creates a second instance with its own state and its own lifecycle hooks; `useValue` freezes whatever instance you passed at module definition time. Register the implementation once and expose the alias. An alias follows its target: for a request-scoped target, `get()` on the alias throws and every consumer of the alias becomes request-scoped. Export both tokens if consumers inject both.
- **Avoid:** Registering `{ provide: CACHE, useClass: RedisCacheService }` next to `RedisCacheService` and expecting one instance.
- **Prefer:** `{ provide: CACHE, useExisting: RedisCacheService }` plus a single `providers: [RedisCacheService]` entry.
- **Checklist:**
  - The implementation class is registered once.
  - Aliases use `useExisting` and point at a token registered in the same module or exported by an imported one.
  - Consumers of an alias for a request-scoped provider are treated as request-scoped.

```ts
@Module({
  providers: [
    RedisCacheService,
    { provide: CACHE_PORT, useExisting: RedisCacheService },
  ],
  exports: [CACHE_PORT],
})
export class CacheModule {}
```

- **Source:** https://docs.nestjs.com/fundamentals/custom-providers.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/injector/module.ts#L346-L348
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/injector/abstract-instance-resolver.ts#L60-L70

## NEST-BP-012 — Use ModuleRef for late-bound lookups and resolve() for scoped providers

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** A provider must find another provider at runtime instead of at construction time, or the target is request-scoped.
- **Guidance:** `ModuleRef.get(token)` returns a static instance and throws `UnknownElementException` when the token is not registered in the module that owns the `ModuleRef`, even if that module imports it; `ModuleRef.resolve(token, contextId)` loads a per-context instance and is the only correct call for request- and transient-scoped providers. `get(token)` on a scoped provider throws `InvalidClassScopeException`. Pass `{ strict: false }` to reach a provider of another module; it searches the whole application, not only the imports. Prefer constructor injection and reach for `ModuleRef` only for genuine late binding; overusing it turns compile-time-visible dependencies into runtime failures.
- **Avoid:** `moduleRef.get(token)` in a service that expects a request-scoped provider, or `{ strict: false }` used to paper over missing imports.
- **Prefer:** Constructor injection; `ModuleRef.get()` for optional late binding and `ModuleRef.resolve(token, contextId)` for scoped targets.
- **Checklist:**
  - Lookup tokens are registered in the module that owns the `ModuleRef`, or the call passes `{ strict: false }`.
  - Scoped providers are resolved with `resolve()` and a context id.
  - Failed lookups are handled instead of assuming a value.

```ts
@Injectable()
export class ReportsService {
  constructor(private readonly moduleRef: ModuleRef) {}

  async report(contextId: ContextId) {
    const tenant = await this.moduleRef.resolve(TenantContext, contextId, { strict: false });
    return tenant.describe();
  }
}
```

- **Source:** https://docs.nestjs.com/fundamentals/module-ref.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/injector/instance-links-host.ts#L64-L92
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/injector/abstract-instance-resolver.ts#L45-L88

## NEST-BP-013 — Defer rarely used feature modules with LazyModuleLoader

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** Bootstrap time or cold-start memory is dominated by feature modules that only some requests need.
- **Guidance:** `LazyModuleLoader.load()` takes a callback returning a module class or dynamic module, scans it at call time and returns a `ModuleRef` for it. Only providers can be loaded this way: controllers, gateways, resolvers and middleware of a lazy module are not registered, and its lifecycle hooks never run, neither at load time nor on `app.close()`. Nest caches a loaded module class, so later `load()` calls return the same `ModuleRef`; a new dynamic module object is built again each time, so cache that `ModuleRef` yourself. Keep the loaded module self-contained: it sees its own `imports` and the global modules. Avoid using laziness to hide a broken module graph.
- **Avoid:** Putting controllers or lifecycle hooks in a lazy module, or calling `lazyModuleLoader.load()` per request with a new dynamic module object.
- **Prefer:** Loading once on first use (or during a warm-up step) and reusing the returned `ModuleRef`.
- **Checklist:**
  - The loader callback returns a module class or dynamic module definition.
  - The loaded `ModuleRef` of a dynamic module is cached, not rebuilt per request.
  - The lazy module declares its own imports instead of relying on ambient providers.

```ts
@Injectable()
export class SearchService {
  private loaded?: ModuleRef;

  constructor(private readonly lazyModuleLoader: LazyModuleLoader) {}

  async search(query: string) {
    this.loaded ??= await this.lazyModuleLoader.load(() => import('./search/search.module.js').then(m => m.SearchModule));
    const engine = this.loaded.get(SearchEngine);
    return engine.run(query);
  }
}
```

- **Source:** https://docs.nestjs.com/fundamentals/lazy-loading-modules.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/injector/lazy-module-loader/lazy-module-loader.ts#L31-L67
