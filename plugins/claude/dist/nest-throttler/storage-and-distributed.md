# nest-throttler 6.8.0 — storage-and-distributed

Official best practices for @nestjs/throttler (storage-and-distributed). Read the linked upstream sources before implementing this area.

## NEST-THROTTLE-BP-012 — Share one storage across replicas instead of the per-process in-memory cache

- **Applies to:** storage module option and the built-in ThrottlerStorageService
- **Severity:** should
- **When:** Running more than one instance of the application behind a load balancer
- **Guidance:** Without a storage option the module provides a fresh ThrottlerStorageService, which keeps counters in a Map inside the process, so every replica counts independently and a client gets limit times the number of replicas. Provide a shared implementation instead: the docs point at the community Redis provider (@nest-lab/throttler-storage-redis, which needs an ioredis client) or any class implementing ThrottlerStorage. Version 1.2.0 of that provider declares Nest 7 to 11 as peers, so npm stops with ERESOLVE on Nest 12 unless you override it, and it cannot handle blockDuration: 0. The storage factory reads the option only from the object form, using !Array.isArray(options) && options.storage, so an array-form configuration always falls back to the in-memory store.
- **Avoid:** Returning a bare array from forRootAsync while expecting a shared store, or relying on in-memory counters in a horizontally scaled deployment.
- **Prefer:** ThrottlerModule.forRoot({ throttlers: [...], storage: new ThrottlerStorageRedisService(new Redis(url)) }) with one Redis for all replicas.
- **Checklist:**
  - A shared storage is configured whenever more than one replica runs.
  - storage sits in the object form next to throttlers.
  - A request above the limit is rejected on a second replica.

```ts
// import Redis from 'ioredis';
// import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';
ThrottlerModule.forRoot({
  throttlers: [{ ttl: 60000, limit: 10 }],
  storage: new ThrottlerStorageRedisService(new Redis(process.env.REDIS_URL!)),
})
```

- **Source:** https://docs.nestjs.com/security/rate-limiting.md
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.providers.ts#L16-L24
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.service.ts#L16-L28
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/README.md#L443-L447
- **Also:** https://github.com/jmcdo29/nest-lab/tree/main/packages/throttler-storage-redis

## NEST-THROTTLE-BP-013 — Implement ThrottlerStorage.increment with all five arguments and return the full record

- **Applies to:** custom ThrottlerStorage implementations
- **Severity:** must
- **When:** Writing a Redis, database or shared-memory storage
- **Guidance:** ThrottlerStorage is one method: increment(key, ttl, limit, blockDuration, throttlerName) returning a Promise of a ThrottlerStorageRecord with totalHits, timeToExpire, isBlocked and timeToBlockExpire. The guard awaits it once per throttler per request and decides the 429 from isBlocked, so a storage that drops throttlerName merges named sets when a custom generateKey leaves the name out, and one that ignores blockDuration never locks a client out. ThrottlerStorage is both an interface and an injection token; InjectThrottlerStorage() and getStorageToken() give you that token for your own providers.
- **Avoid:** Storing one counter per key without the throttler name, or returning a bare count instead of the record.
- **Prefer:** Keep key and throttlerName apart (for example key:throttlerName) and return all four record fields on every call.
- **Checklist:**
  - increment accepts (key, ttl, limit, blockDuration, throttlerName).
  - The returned record carries all four fields.
  - Named throttlers keep separate counters in the shared store.

```ts
@Injectable()
export class MemoryThrottlerStorage implements ThrottlerStorage {
  // shows the contract only: one process, and old keys are never removed
  private readonly records = new Map<string, { hits: number[]; blockedUntil: number }>();

  async increment(key: string, ttl: number, limit: number, blockDuration: number, throttlerName: string) {
    const id = key + ':' + throttlerName;
    const now = Date.now();
    const record = this.records.get(id) ?? { hits: [], blockedUntil: 0 };
    this.records.set(id, record);
    if (record.blockedUntil && record.blockedUntil <= now) {
      record.blockedUntil = 0;
      record.hits = [];
    }
    record.hits = record.hits.filter((expiresAt) => expiresAt > now);
    let isBlocked = record.blockedUntil > now;
    if (!isBlocked && record.hits.length >= limit) {
      isBlocked = true;
      record.blockedUntil = blockDuration > 0 ? now + blockDuration : 0;
    } else if (!isBlocked) {
      record.hits.push(now + ttl);
    }
    const oldest = record.hits[0] ?? now + ttl;
    const inSeconds = (at: number) => Math.ceil((at - now) / 1000);
    return {
      totalHits: record.hits.length + (isBlocked ? 1 : 0),
      timeToExpire: inSeconds(oldest),
      isBlocked,
      timeToBlockExpire: isBlocked ? inSeconds(record.blockedUntil || oldest) : 0,
    };
  }
}
```

- **Source:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler-storage.interface.ts#L1-L17
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler-storage-record.interface.ts#L1-L21
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.decorator.ts#L92-L97
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.ts#L200-L203

## NEST-THROTTLE-BP-014 — Convert to seconds inside the record: ttl and blockDuration arrive in milliseconds

- **Applies to:** ThrottlerStorageRecord fields used for Retry-After and X-RateLimit-Reset
- **Severity:** should
- **When:** Implementing a custom storage or asserting on rate limit headers
- **Guidance:** The guard passes ttl and blockDuration in milliseconds, while timeToExpire and timeToBlockExpire are seconds. The built-in store computes Math.ceil((expiresAt - Date.now()) / 1000) and does the same for blockExpiresAt, and the guard writes the first into X-RateLimit-Reset and the second into Retry-After. Returning milliseconds makes a client wait about a thousand times too long, and returning a fraction breaks the integer header format.
- **Avoid:** Mixing units inside one record, for example a milliseconds timeToExpire next to a seconds timeToBlockExpire.
- **Prefer:** Math.ceil((expiresAt - Date.now()) / 1000) for both expiry columns, and 0 for timeToBlockExpire when nothing is blocked.
- **Checklist:**
  - ttl and blockDuration arguments are treated as milliseconds.
  - timeToExpire and timeToBlockExpire are whole seconds.
  - Retry-After and X-RateLimit-Reset show the intended wait in tests.

```ts
return {
  totalHits,
  timeToExpire: Math.ceil((expiresAt - Date.now()) / 1000),
  isBlocked,
  timeToBlockExpire: isBlocked ? Math.ceil((blockExpiresAt - Date.now()) / 1000) : 0,
};
```

- **Source:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.service.ts#L123-L135
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler-storage-record.interface.ts#L1-L21
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.ts#L209-L248

## NEST-THROTTLE-BP-015 — Size the in-memory store for your tracker count and rely on its sweeper and shutdown hook

- **Applies to:** ThrottlerStorageService (built-in storage) and its sweepIntervalMs
- **Severity:** should
- **When:** Keeping the default in-memory storage in a long-running process
- **Guidance:** ThrottlerStorageService keeps one map entry per distinct tracker and sweeps idle records every DEFAULT_SWEEP_INTERVAL (60 000 ms). A record is dropped only after every pending hit has expired and any block has lapsed, so eviction never shortens a live window. The interval is created on first use through AsyncResource.bind and unref'ed so it never keeps the event loop alive, and onApplicationShutdown clears the timer and both maps. Subclasses can override sweepIntervalMs; a stream of unique addresses still costs memory in proportion to the ttl window.
- **Avoid:** Using the built-in store with a long ttl for a limit keyed on unique client addresses: the sweeper drops nothing before the ttl ends.
- **Prefer:** Short ttl windows for coarse limits locally, and a shared or bounded storage for long windows at scale.
- **Checklist:**
  - Long ttl windows are backed by a shared or bounded storage.
  - sweepIntervalMs is lowered only for short ttl windows.
  - Shutdown clears the sweeper and the maps.

```ts
// forRoot({ throttlers: [...], storage: new FastSweepStorage() })
export class FastSweepStorage extends ThrottlerStorageService {
  protected override readonly sweepIntervalMs = 10_000;
}
```

- **Source:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.service.ts#L7-L55
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.service.ts#L61-L85
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.service.ts#L256-L263

## NEST-THROTTLE-BP-016 — Expect stored counters to reset when the tracker or key format changes

- **Applies to:** storage keys produced by generateKey and the default tracker
- **Severity:** info
- **When:** Upgrading @nestjs/throttler or changing getTracker or generateKey
- **Guidance:** Storage keys are derived from the tracker, so a change in either shape starts a new counter: 6.7.0 began normalizing IPv6 trackers to a CIDR block (2001:db8:0:1::/64) and the changelog states the tracker string changes shape and storage keys rotate once on upgrade. The default generateKey hashes Class.name-handler.name-throttlerName-tracker with sha256, so a renamed handler, throttler or tracker also resets the count. In-memory counters are lost at every restart anyway, while a shared store keeps the old keys until they expire.
- **Avoid:** Treating a limit reset after a deploy as a bug, or reusing one Redis namespace across applications with different throttler configurations.
- **Prefer:** Announce tracker or key changes with the deploy, and namespace shared-storage keys per application.
- **Checklist:**
  - Upgrade notes mention a one-time counter reset when the tracker shape changes.
  - Shared-storage keys are namespaced per application.
  - Custom generateKey changes are covered by a test that asserts the new key shape.

```ts
// import { createHash } from 'node:crypto';
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected generateKey(context: ExecutionContext, tracker: string, name: string): string {
    const prefix = 'my-api-' + context.getClass().name + '-' + context.getHandler().name + '-' + name;
    return createHash('sha256').update(prefix + '-' + tracker).digest('hex');
  }
}
```

- **Source:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/CHANGELOG.md#L31-L37
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.ts#L289-L296
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/ip.ts#L145-L189
