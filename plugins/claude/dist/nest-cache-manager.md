# nest-cache-manager 12.0.5

These checks apply to @nestjs/cache-manager 12.0.5. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include cache.

https://github.com/nestjs/cache-manager/blob/d9e6b8649444d89362a142cbe6f87eb6eb6e7600/lib/interceptors/cache.interceptor.ts#L48-L59
https://github.com/nestjs/cache-manager/blob/d9e6b8649444d89362a142cbe6f87eb6eb6e7600/lib/interceptors/cache.interceptor.ts#L114-L141
https://github.com/nestjs/cache-manager/blob/d9e6b8649444d89362a142cbe6f87eb6eb6e7600/tests/e2e/custom-ttl.spec.ts#L21-L38
## NEST-CACHE-001

Advisory only. This check cannot block a change.

CacheInterceptor stores the value that the handler returns. A handler that answers through @Res() and returns nothing is never cached. If it also returns a value, the next request is a cache hit and gets no response.
Return the value and let Nest send it, or remove CacheInterceptor from this route.

https://github.com/nestjs/cache-manager/blob/5fa4afb2b4b9605a6fcba07162891556cf36e993/lib/interceptors/cache.interceptor.ts#L77-L110

## NEST-CACHE-002

CacheModule.registerAsync reads its options argument immediately, so it must be supplied.
Pass asynchronous module options such as a useFactory configuration.

https://github.com/nestjs/cache-manager/blob/5fa4afb2b4b9605a6fcba07162891556cf36e993/lib/cache.module.ts#L61-L73
