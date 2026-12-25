# NestJS pack research — caching

2026-12-17 · Independent integration · See the package version below · [V1 evidence policy](../DESIGN.md)

Package snapshot: [`@nestjs/cache-manager` 12.0.5](https://github.com/nestjs/cache-manager/blob/d9e6b8649444d89362a142cbe6f87eb6eb6e7600/package.json) at commit `d9e6b86494`. This is the inspected manifest version, not a claim about the installed application.

## NEST-CACHE-001 · Native HTTP response ownership

The [official caching guide](https://docs.nestjs.com/techniques/caching) excludes routes managing the native response from CacheInterceptor use. Resolve method, class and global interceptor registrations. For a proven native response handler, restore framework response handling or remove the incompatible binding. A passthrough or custom interceptor needs separate verification. The TTL tests do not establish this restriction.

## Defaults and exceptions

The [default method list][r1] contains GET. The [trackBy implementation][r2] considers explicit metadata or a key factory before the HTTP method check. A non-GET decorator alone cannot justify a block. Preserve custom trackBy implementations and non-HTTP contexts.

Test an ordinary cacheable GET, a handler with an explicit key, and a manually answered response. [Expiration tests][r3] contrast reuse inside the configured TTL with recomputation after expiry. Cache reuse is not proof of duplicate application code.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/cache-manager/blob/d9e6b8649444d89362a142cbe6f87eb6eb6e7600/lib/interceptors/cache.interceptor.ts#L48-L59
[r2]: https://github.com/nestjs/cache-manager/blob/d9e6b8649444d89362a142cbe6f87eb6eb6e7600/lib/interceptors/cache.interceptor.ts#L114-L141
[r3]: https://github.com/nestjs/cache-manager/blob/d9e6b8649444d89362a142cbe6f87eb6eb6e7600/tests/e2e/custom-ttl.spec.ts#L21-L38
