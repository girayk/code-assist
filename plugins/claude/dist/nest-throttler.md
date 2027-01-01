# nest-throttler 6.8.0

These checks apply to @nestjs/throttler 6.8.0. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include rateLimit.

https://github.com/nestjs/throttler/blob/df6ae5a3c4cf495480354d677cc5a50f4bb32abd/src/throttler.guard.ts#L128-L157
https://github.com/nestjs/throttler/blob/df6ae5a3c4cf495480354d677cc5a50f4bb32abd/src/throttler.guard.ts#L328-L349
https://github.com/nestjs/throttler/blob/df6ae5a3c4cf495480354d677cc5a50f4bb32abd/src/throttler.guard.spec.ts#L231-L247
https://github.com/nestjs/throttler/blob/df6ae5a3c4cf495480354d677cc5a50f4bb32abd/src/throttler.decorator.ts#L25-L59
https://github.com/nestjs/throttler/blob/df6ae5a3c4cf495480354d677cc5a50f4bb32abd/src/throttler.module.ts#L31-L39
## NEST-THROTTLE-003

Advisory only. This check cannot block a change.

The consumer Node.js engine declaration must overlap the range declared by @nestjs/throttler 6: ^20.19.0 || ^22.12.0 || >=24.0.0.
Declare a Node.js range in the consumer package.json engines.node that overlaps ^20.19.0 || ^22.12.0 || >=24.0.0.

https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/package.json#L23-L25

## NEST-THROTTLE-001

ThrottlerGuard throws an error like 'Invalid "limit" for the "default" throttler: expected a number' on every request to the route when limit, ttl or blockDuration is not a number or a numeric text.
Supply a number in the expected unit or a numeric string.

https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.ts#L328-L349
https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.spec.ts#L231-L247

## NEST-THROTTLE-002

ThrottlerModule.forRootAsync has no default for its options and reads options.imports immediately, so calling it without an argument throws while the module is defined.
Pass asynchronous options such as { useFactory: () => [{ ttl: 60000, limit: 10 }] }.

https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.module.ts#L31-L39

## NEST-THROTTLE-004

Advisory only. This check cannot block a change.

ThrottlerModule.forRootAsync() without useFactory, useClass or useExisting has nothing to build its options from. Nest cannot resolve THROTTLER:MODULE_OPTIONS and the application does not start.
Pass one of useFactory, useClass or useExisting in the forRootAsync options, for example { useFactory: () => [{ ttl: 60000, limit: 10 }] }.

https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.module.ts#L41-L68

## NEST-THROTTLE-005

Advisory only. This check cannot block a change.

Since v5 @Throttle() takes one object keyed by throttler name; setThrottlerMetadata walks it with for...in, so the removed two-parameter form @Throttle(limit, ttl) registers no metadata and the override is silently ignored.
Pass a single object keyed by throttler name: @Throttle({ default: { limit: 3, ttl: 60000 } }).

https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.decorator.ts#L45-L60

## NEST-THROTTLE-006

Advisory only. This check cannot block a change.

Each named throttler in @Throttle() must be an object. A number, a text or a list has no limit or ttl, so the override is ignored. null throws a TypeError while the class is defined.
Give each named throttler an object: @Throttle({ default: { limit: 3, ttl: 60000 } }).

https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.decorator.ts#L25-L36

## Best practices

Architectural and usage practices backed by official upstream documentation for @nestjs/throttler. Follow these before designing schemas, modules, or integrations.

### Core practices

#### NEST-THROTTLE-BP-001 — Configure at least one throttler entry so the guard has something to enforce

- **Applies to:** ThrottlerModule.forRoot() and forRootAsync() options
- **Severity:** must
- **When:** Bootstrapping ThrottlerModule in any application
- **Guidance:** ThrottlerGuard.onModuleInit() takes the list from the module options (the argument itself when it is an array, otherwise options.throttlers), sorts it by ttl and maps each entry to a name defaulting to "default". When that list is empty it logs "No throttlers are configured, so no request is limited" and canActivate() lets every request through. forRoot() defaults to [], so a bare ThrottlerModule.forRoot() or forRoot([]) looks configured but enforces nothing while the guard still runs.
- **Avoid:** Calling ThrottlerModule.forRoot() with no argument or with an empty array and assuming APP_GUARD enforces a limit.
- **Prefer:** ThrottlerModule.forRoot([{ ttl: 60000, limit: 10 }]) plus the APP_GUARD binding, and treat the startup warning as a failure in CI.
- **Checklist:**
  - The module options contain at least one entry with ttl and limit.
  - Startup logs contain no 'No throttlers are configured' warning.
  - A request above the limit returns 429 in a test.

```ts
@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 10 }])],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
```

- **Source:** https://docs.nestjs.com/security/rate-limiting.md
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.ts#L46-L62
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.module.ts#L19-L26

#### NEST-THROTTLE-BP-002 — Express ttl and blockDuration in milliseconds and limit as a request count

- **Applies to:** ttl, limit and blockDuration in module options and @Throttle()
- **Severity:** must
- **When:** Writing rate limit numbers or migrating a v4 configuration
- **Guidance:** ttl is the number of milliseconds a request stays in storage and limit is the number of requests allowed inside that window; blockDuration is milliseconds and defaults to ttl. Since v5 ttl is no longer seconds, so a v4 value such as ttl: 60 now means 60 milliseconds and limits almost nothing. The package exports seconds(), minutes(), hours(), days() and weeks(), each returning milliseconds. Numeric strings are coerced, so ConfigService values work, and any other value, also undefined, makes every request fail with a 500 and the error Invalid "ttl" for the "default" throttler: expected a number, got ...
- **Avoid:** Copying v4 values such as ttl: 60 (one minute) or multiplying by 1000 by hand in a v6 configuration.
- **Prefer:** ttl: seconds(60) or ttl: 60000, and minutes(15) for longer windows, with limit as the request count.
- **Checklist:**
  - Every ttl is a millisecond value or a time helper call.
  - blockDuration, when set, is in milliseconds too.
  - No ttl or limit is a boolean or a non-numeric string.

```ts
ThrottlerModule.forRoot([
  { name: 'short', ttl: seconds(1), limit: 3 },
  { name: 'long', ttl: minutes(1), limit: 100, blockDuration: minutes(5) },
])
```

- **Source:** https://docs.nestjs.com/security/rate-limiting.md
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler-module-options.interface.ts#L20-L33
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/utilities.ts#L1-L5
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.ts#L334-L342

#### NEST-THROTTLE-BP-003 — Bind ThrottlerGuard with APP_GUARD so routes added later are limited by default

- **Applies to:** Guard binding: APP_GUARD provider or @UseGuards(ThrottlerGuard)
- **Severity:** must
- **When:** Enabling rate limiting for a whole application or for a subset of routes
- **Guidance:** ThrottlerModule is decorated with @Global but it does not bind the guard, so nothing is limited until ThrottlerGuard is applied. Registering it as an APP_GUARD provider limits every route, including ones added later, and the guard resolves its options, storage and reflector through dependency injection. @UseGuards(ThrottlerGuard) on a controller or handler limits only those routes, so a route without it carries no limit at all. An APP_GUARD also runs for GraphQL resolvers and WebSocket gateways, where the default guard fails or puts all clients into one counter, so those need a subclass. Pass the guard as a class, never as an instance, so DI keeps working.
- **Avoid:** Importing ThrottlerModule and expecting limits, or mixing global binding with per-route binding and losing track of which routes are covered.
- **Prefer:** providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }] in AppModule, with @SkipThrottle() on the few routes that must stay open.
- **Checklist:**
  - APP_GUARD or @UseGuards(ThrottlerGuard) is present.
  - Custom guard subclasses are passed as a class, not an instance.
  - Routes meant to be unlimited are skipped with @SkipThrottle(), not left unguarded.

```ts
@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 10 }])],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
```

- **Source:** https://docs.nestjs.com/security/rate-limiting.md
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/README.md#L133-L151
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.module.ts#L13-L26

#### NEST-THROTTLE-BP-004 — Give forRootAsync one of useFactory, useClass or useExisting

- **Applies to:** ThrottlerModule.forRootAsync()
- **Severity:** must
- **When:** Reading ttl and limit from ConfigService, a secret store or any asynchronous source
- **Guidance:** forRootAsync has no default argument: it reads its options immediately, so calling it with nothing throws a TypeError while the module is defined. It then builds the options provider from useFactory, or from useExisting/useClass; with none of the three the provider injects [options.useExisting || options.useClass] and the options token cannot be resolved at bootstrap. A missing variable read with config.get() makes every request fail with a 500, getOrThrow() stops startup instead. The factory result uses the same array or { throttlers } shape as forRoot, and useClass implementations must satisfy ThrottlerOptionsFactory with createThrottlerOptions().
- **Avoid:** ThrottlerModule.forRootAsync() or forRootAsync({ imports: [ConfigModule] }) with no factory, class or existing provider.
- **Prefer:** forRootAsync({ imports: [ConfigModule], inject: [ConfigService], useFactory: (config) => [{ ttl: config.getOrThrow('THROTTLE_TTL'), limit: config.getOrThrow('THROTTLE_LIMIT') }] }).
- **Checklist:**
  - forRootAsync receives an options object.
  - At least one of useFactory, useClass or useExisting is set.
  - inject lists every provider the factory reads.
  - The factory returns an array or an object with a throttlers array.

```ts
ThrottlerModule.forRootAsync({
  imports: [ConfigModule],
  inject: [ConfigService],
  useFactory: (config: ConfigService) => [
    { ttl: config.getOrThrow('THROTTLE_TTL'), limit: config.getOrThrow('THROTTLE_LIMIT') },
  ],
})
```

- **Source:** https://docs.nestjs.com/security/rate-limiting.md
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.module.ts#L28-L68
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler-module-options.interface.ts#L117-L142

#### NEST-THROTTLE-BP-005 — Declare a Node.js engine range inside the published engines.node

- **Applies to:** consumer package.json engines.node
- **Severity:** should
- **When:** Adding @nestjs/throttler 6 to a package that pins its Node.js range
- **Guidance:** @nestjs/throttler 6.8.0 declares engines.node "^20.19.0 || ^22.12.0 || >=24.0.0" and peer dependencies on @nestjs/common and @nestjs/core from ^7 through ^12 plus reflect-metadata. A consumer range outside it, for example ^18.19.0, promises a Node.js line this release does not declare or test; npm only prints an EBADENGINE warning, and only when the Node.js version in use is outside the published range. Rule NEST-THROTTLE-003 reports a pair without any overlap; a range such as >=16 overlaps, but still promises untested versions.
- **Avoid:** engines.node set to "^18.19.0" or ">=16" in a project that installs @nestjs/throttler 6.
- **Prefer:** engines.node: "^20.19.0 || ^22.12.0" (or ">=22.12 <23") so the consumer range lies inside the published one.
- **Checklist:**
  - engines.node lies inside ^20.19.0 || ^22.12.0 || >=24.0.0.
  - CI runs on one of the declared Node.js lines.
  - NEST-THROTTLE-003 reports no finding for the project.

```json
{
  "engines": {
    "node": "^20.19.0 || ^22.12.0"
  }
}
```

- **Source:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/package.json#L23-L25
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/package.json#L96-L100

### Topic guides

Before working on a topic below, use Read on the corresponding topic guide next to this file:

#### multi-throttler-and-limits (`nest-throttler/multi-throttler-and-limits.md`)

- **NEST-THROTTLE-BP-006**: Name every throttler set and use those exact names in the decorators
- **NEST-THROTTLE-BP-007**: Let @Throttle() change only the fields it lists
- **NEST-THROTTLE-BP-008**: Pass explicit names to @SkipThrottle() and use false to un-skip a handler
- **NEST-THROTTLE-BP-009**: Use blockDuration: 0 for reject-only limits and a positive blockDuration for lockouts
- **NEST-THROTTLE-BP-010**: Assume every throttler must allow a request and a limit of 0 blocks the route
- **NEST-THROTTLE-BP-011**: Prefer skipIf over repeating @SkipThrottle() when the exemption depends on the request

#### storage-and-distributed (`nest-throttler/storage-and-distributed.md`)

- **NEST-THROTTLE-BP-012**: Share one storage across replicas instead of the per-process in-memory cache
- **NEST-THROTTLE-BP-013**: Implement ThrottlerStorage.increment with all five arguments and return the full record
- **NEST-THROTTLE-BP-014**: Convert to seconds inside the record: ttl and blockDuration arrive in milliseconds
- **NEST-THROTTLE-BP-015**: Size the in-memory store for your tracker count and rely on its sweeper and shutdown hook
- **NEST-THROTTLE-BP-016**: Expect stored counters to reset when the tracker or key format changes

#### guards-and-overrides (`nest-throttler/guards-and-overrides.md`)

- **NEST-THROTTLE-BP-017**: Enable the adapter's trust proxy setting before reading client addresses
- **NEST-THROTTLE-BP-018**: Keep the built-in tracker for address limits, or reproduce its IPv6 subnet grouping
- **NEST-THROTTLE-BP-019**: Extend the guard per transport for WebSockets and GraphQL instead of binding it globally
- **NEST-THROTTLE-BP-020**: Shape the 429 response through errorMessage or a guard subclass
- **NEST-THROTTLE-BP-021**: Keep the rate limit headers on except where the response cannot carry them
- **NEST-THROTTLE-BP-022**: Override getTracker and generateKey through the options before subclassing the guard
- **NEST-THROTTLE-BP-023**: Treat ignoreUserAgents as an exemption list that a throttler-level value replaces
- **NEST-THROTTLE-BP-024**: Let the ThrottlerException reach the Nest exception layer
