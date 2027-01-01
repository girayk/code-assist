# nest-throttler 6.8.0 — multi-throttler-and-limits

Official best practices for @nestjs/throttler (multi-throttler-and-limits). Read the linked upstream sources before implementing this area.

## NEST-THROTTLE-BP-006 — Name every throttler set and use those exact names in the decorators

- **Applies to:** named throttler entries and @Throttle()/@SkipThrottle() object keys
- **Severity:** must
- **When:** Configuring more than one throttler, such as short, medium and long windows
- **Guidance:** An entry without a name is registered as "default". Every configured entry applies to a guarded route, and @Throttle()/@SkipThrottle() only touch the sets named in their object keys, so a key that does not exist in the module configuration has no effect: @SkipThrottle() alone skips only "default" and leaves named sets running. The name is also appended to the response headers (X-RateLimit-Remaining-long) and to the storage key, so spelling must match exactly.
- **Avoid:** @SkipThrottle() on a controller when only named throttlers exist, or decorator keys that never appear in forRoot.
- **Prefer:** @Throttle({ short: { limit: 5, ttl: 1000 } }) and @SkipThrottle({ long: true }) using the configured names.
- **Checklist:**
  - Every decorator key matches a name in the module options.
  - Unnamed throttlers are addressed as 'default'.
  - Skipping a whole controller names each throttler set.

```ts
@SkipThrottle({ medium: true, long: true })
@Controller('reports')
export class ReportsController {
  @Get()
  @Throttle({ short: { limit: 5, ttl: 1000 } })
  list() {
    return [];
  }
}
```

- **Source:** https://docs.nestjs.com/security/rate-limiting.md
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/README.md#L97-L131
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.ts#L97-L107

## NEST-THROTTLE-BP-007 — Let @Throttle() change only the fields it lists

- **Applies to:** @Throttle({ <name>: { limit, ttl, blockDuration } })
- **Severity:** should
- **When:** Tightening or loosening one route's limit
- **Guidance:** For each throttler the guard resolves limit as routeOrClassLimit ?? namedThrottler.limit and ttl the same way, and blockDuration as routeOrClassBlockDuration ?? namedThrottler.blockDuration ?? ttl. The ?? operator keeps an explicit 0, so @Throttle({ default: { limit: 5 } }) lowers the limit and keeps the configured ttl, and 0 is a real value rather than "unset". Handler metadata wins over class metadata because the guard reads with getAllAndOverride over [handler, classRef].
- **Avoid:** Repeating the full ttl and limit in every decorator, or expecting @Throttle() to switch a throttler off.
- **Prefer:** @Throttle({ default: { limit: 5 } }) when only the limit changes, and @SkipThrottle() when the set should not run at all.
- **Checklist:**
  - Only the fields that must change are listed.
  - An explicit 0 is written on purpose, never as a placeholder.
  - Routes that need no limit use @SkipThrottle(), not a huge limit.

```ts
@Post('login')
@Throttle({ default: { limit: 5, ttl: 60000 } })
login() {
  return this.authService.login();
}
```

- **Source:** https://docs.nestjs.com/security/rate-limiting.md
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.ts#L110-L152
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/CHANGELOG.md#L22-L22

## NEST-THROTTLE-BP-008 — Pass explicit names to @SkipThrottle() and use false to un-skip a handler

- **Applies to:** @SkipThrottle() and @SkipThrottle({ name: boolean })
- **Severity:** should
- **When:** Exempting a controller or a single handler from rate limiting
- **Guidance:** @SkipThrottle() defaults to { default: true } and the decorator defines one skip flag per object key, so with named throttlers a bare @SkipThrottle() skips nothing. Inside a skipped class an explicit { default: false } (or { short: false }) re-enables that set for one handler, because the guard reads THROTTLER_SKIP + name with getAllAndOverride over [handler, classRef]. WebSocket subscriptions, health probes and webhook receivers are the usual exemptions; a request-dependent exemption belongs in skipIf instead.
- **Avoid:** @SkipThrottle() on a controller whose throttlers are all named, or relying on a bare literal such as @SkipThrottle(true).
- **Prefer:** @SkipThrottle({ default: true }) for the default set and @SkipThrottle({ short: true, long: true }) for named sets.
- **Checklist:**
  - Decorator keys match configured throttler names.
  - Handler-level overrides use false for the sets that must keep running.
  - Dynamic exemptions use skipIf, not a decorator.

```ts
@SkipThrottle({ default: true })
@Controller('health')
export class HealthController {
  @Get('ping')
  @SkipThrottle({ default: false })
  ping() {
    return 'ok';
  }
}
```

- **Source:** https://docs.nestjs.com/security/rate-limiting.md
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.decorator.ts#L62-L83
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/README.md#L166-L206

## NEST-THROTTLE-BP-009 — Use blockDuration: 0 for reject-only limits and a positive blockDuration for lockouts

- **Applies to:** blockDuration option and the blockDuration field of @Throttle()
- **Severity:** should
- **When:** Deciding what happens to a client after it reaches the limit
- **Guidance:** blockDuration is milliseconds and defaults to the ttl. With a positive blockDuration the storage marks the key blocked once totalHits exceeds limit and keeps rejecting until the block expires, and Retry-After reports the remaining block. When the block ends the counter starts again at 0, so a blockDuration far below ttl allows limit requests per block, not per ttl. With blockDuration: 0 the storage rejects while the window holds limit hits and lets requests through again as soon as the oldest hit expires; rejected requests are not recorded, so a retrying client cannot extend its own window, and Retry-After then reports the oldest hit's expiry.
- **Avoid:** Setting blockDuration far below ttl and expecting a lockout for the whole window, or carrying v4 block semantics into a v6 configuration.
- **Prefer:** Leave blockDuration unset to block for one ttl, or set 0 for a pure sliding-window reject.
- **Checklist:**
  - blockDuration is expressed in milliseconds.
  - blockDuration: 0 is used only when rejected requests must not extend the window.
  - The lockout length matches what Retry-After tells the client.

```ts
ThrottlerModule.forRoot([
  { name: 'api', ttl: minutes(1), limit: 100, blockDuration: 0 },
])
```

- **Source:** https://docs.nestjs.com/security/rate-limiting.md
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.ts#L145-L152
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.service.ts#L163-L191
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/README.md#L348-L350
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.service.ts#L223-L244

## NEST-THROTTLE-BP-010 — Assume every throttler must allow a request and a limit of 0 blocks the route

- **Applies to:** multi-entry throttler lists and limit: 0
- **Severity:** should
- **When:** Stacking several rate limits on the same route
- **Guidance:** canActivate() loops over every configured throttler, awaits handleRequest for each, so a request must pass all of them. The first set that blocks throws, and the sets after it do not count that request. The list is sorted by ttl with callback ttls last, so shorter windows are evaluated first and a burst they reject does not use up a longer limit. limit: 0 is accepted and blocks the route instead of disabling it: with blockDuration: 0 nothing is ever allowed through, and with a positive blockDuration it re-blocks as soon as a block lapses.
- **Avoid:** Expecting a longer throttler to count requests that a shorter one already rejected, or writing limit: 0 to turn an entry off.
- **Prefer:** One entry per policy, and @SkipThrottle({ name: true }) to remove an entry for a route.
- **Checklist:**
  - Each entry expresses a distinct policy.
  - Removing a policy uses @SkipThrottle(), not limit: 0.
  - Tests cover a request that passes one set and fails another.

```ts
ThrottlerModule.forRoot([
  { name: 'short', ttl: seconds(1), limit: 3 },
  { name: 'long', ttl: minutes(1), limit: 100 },
])
```

- **Source:** https://docs.nestjs.com/security/rate-limiting.md
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.ts#L84-L171
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.service.ts#L163-L191
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/CHANGELOG.md#L9-L13

## NEST-THROTTLE-BP-011 — Prefer skipIf over repeating @SkipThrottle() when the exemption depends on the request

- **Applies to:** skipIf option on the module object form or on a single throttler
- **Severity:** should
- **When:** Exempting internal callers, a tenant or an environment from rate limiting
- **Guidance:** skipIf receives the ExecutionContext and may return a boolean or a Promise of one; it is resolved per throttler, and a throttler-level skipIf takes precedence over the module-level one (skipIf = namedThrottler.skipIf || commonOptions.skipIf). @SkipThrottle() metadata is static, so exemptions such as "internal network" or "disabled in development" belong in skipIf, which can read configuration, an async lookup or a header that your own proxy sets. A header the client can set lets everyone skip the limit. A truthy result short-circuits only that throttler and leaves the others running.
- **Avoid:** @SkipThrottle() on dozens of handlers that share one exemption, or reading process.env on every request inside a guard subclass.
- **Prefer:** skipIf: async () => (await settings.get('rateLimitDisabled')) === 'true' on the module object form.
- **Checklist:**
  - skipIf returns a boolean or a Promise of one.
  - A per-throttler skipIf is used when only one set should be skipped.
  - No environment lookup happens per request inside the guard.

```ts
ThrottlerModule.forRoot({
  throttlers: [{ ttl: 60000, limit: 10 }],
  skipIf: async () => (await settings.get('rateLimitDisabled')) === 'true',
})
```

- **Source:** https://docs.nestjs.com/security/rate-limiting.md
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler-module-options.interface.ts#L40-L44
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.ts#L99-L107
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/CHANGELOG.md#L5-L5
