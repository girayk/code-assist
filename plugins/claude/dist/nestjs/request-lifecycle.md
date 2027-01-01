# nestjs 12.7.2 — request-lifecycle

Official best practices for @nestjs/core (request-lifecycle). Read the linked upstream sources before implementing this area.

## NEST-BP-014 — Bind middleware through NestModule.configure() with explicit forRoutes and exclude

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** Middleware must apply to specific routes, controllers or paths, or must be skipped for health checks and static assets.
- **Guidance:** Module middleware is declared in `configure(consumer: MiddlewareConsumer)` and attached with `apply(...).forRoutes(...)`, optionally narrowed by `.exclude(...)`. `apply()` accepts classes and functions; a falsy entry is skipped (so `isDev && DevMiddleware` works), while any other value — an instance, or the `{ default: fn }` object an ESM import of a CommonJS module yields — throws `InvalidMiddlewareConfigurationException`. `forRoutes()` accepts a controller class, a path string or a `{ path, method }` object; a class without `@Controller()` also throws, because the binding would match nothing. Module middleware runs after `app.use()` middleware and after the adapter's parser middleware during `init()`.
- **Avoid:** Passing a middleware instance to `apply()`, or importing a CommonJS middleware with `import x from` in an ESM project and passing the namespace object.
- **Prefer:** `consumer.apply(LoggerMiddleware).exclude({ path: 'health', method: RequestMethod.GET }).forRoutes(CatsController)`.
- **Checklist:**
  - Every middleware passed to `apply()` is a class or function.
  - `forRoutes()` targets a decorated controller, a path or a route object.
  - Routes that must stay unprotected are listed in `exclude()`.

```ts
@Module({ imports: [CatsModule] })
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(LoggerMiddleware)
      .exclude({ path: 'health', method: RequestMethod.GET })
      .forRoutes(CatsController);
  }
}
```

- **Source:** https://docs.nestjs.com/middleware.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/middleware/utils.ts#L275-L293
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/middleware/routes-mapper.ts#L37-L55

## NEST-BP-015 — Return the response body instead of writing to the native response

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** A handler needs to set a header or a cookie but otherwise returns data, or you are considering injecting `@Res()`.
- **Guidance:** A handler that returns a value lets Nest serialize it, apply interceptors on the way back, and hand errors to exception filters. Injecting `@Res()` switches the route to native response mode: Nest stops sending anything, response interceptors can no longer change the body, and a handler that forgets `res.send()` leaves the request hanging. When you only need headers or cookies, use `@Res({ passthrough: true })` and still return the body. For server-sent events use `@Sse()` and return an Observable of messages rather than writing to `res`.
- **Avoid:** `@Res() res` followed by manual `res.json(...)` in every handler, especially with interceptors or filters in play.
- **Prefer:** Plain return values; `@Res({ passthrough: true })` for headers/cookies; `@Sse()` for event streams.
- **Checklist:**
  - No handler uses bare `@Res()` unless it fully owns the response.
  - Handlers that need headers return the body and use `passthrough: true`.
  - SSE handlers return an Observable of messages.

```ts
@Get('profile')
setCookieAndReturn(
  @Res({ passthrough: true }) res: Response,
  @SignedCookies() session: Record<string, string>,
) {
  res.setHeader('Cache-Control', 'no-store');
  return { session };
}

@Sse('events')
streamEvents(): Observable<MessageEvent> {
  return this.events.stream();
}
```

- **Source:** https://docs.nestjs.com/controllers.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/router/router-execution-context.ts#L986-L1000
- **Also:** https://docs.nestjs.com/http/server-sent-events.md

## NEST-BP-016 — Place logic in the lifecycle stage that matches when it must run

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** must
- **When:** You are deciding whether a concern belongs in middleware, a guard, an interceptor, a pipe or the handler.
- **Guidance:** The runtime order is fixed: parser and `app.use()` middleware, then module middleware, then guards, then interceptors on the way in, then pipes, then the handler, then interceptors on the way out (route to controller to global), and finally exception filters. Within a stage, enhancers are collected global first, then controller, then method, and each keeps its binding order. Pipes are the exception: route and parameter pipes run last-parameter-first. Middleware runs outside Nest's enhancer chain, so a request rejected there never reaches a guard or interceptor; an exception thrown there reaches only global exception filters. Anything that must see the resolved parameters belongs in a pipe; anything that must abort before the handler belongs in a guard; anything that shapes the value or measures the call belongs in an interceptor.
- **Avoid:** Authentication in middleware (no access to pipes, or to controller and route filters), or response shaping inside the handler when an interceptor owns it.
- **Prefer:** Guards for authorization, pipes for validation, interceptors for cross-cutting value shaping and timing, filters for error mapping.
- **Checklist:**
  - Auth decisions live in guards, not middleware.
  - Validation of resolved arguments lives in pipes.
  - Value shaping and timing live in interceptors.
  - Nothing expects middleware to be wrapped by interceptors or by controller or route filters.

```ts
// Order for a request: middleware -> guards -> interceptors(in) -> pipes -> handler
//                                        -> interceptors(out) -> filters on throw
@UseGuards(AuthGuard)          // before any pipe runs
@UseInterceptors(TimingInterceptor)
@Get(':id')
findOne(@Param('id', ParseIntPipe) id: number) {   // pipe runs after the guard
  return this.cats.findOne(id);
}
```

- **Source:** https://docs.nestjs.com/faq/request-lifecycle.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/helpers/context-creator.ts#L17-L42
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/guards/guards-consumer.ts#L9-L36
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/pipes/pipes-consumer.ts#L29-L42

## NEST-BP-017 — Keep interceptors inside the RxJS chain and return a real Observable

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** An interceptor reads the handler result, adds headers, times the call or converts errors.
- **Guidance:** `intercept(context, next)` must return an Observable or a promise of one. The runtime subscribes one level at a time: it subscribes an Observable you return directly and flattens a promise of one, so returning `undefined` or a plain object fails with a 500, and swallowing an error hides it from filters. Use `next.handle().pipe(map(...))` to shape the value, `tap(...)` to observe it, `catchError(...)` to convert errors and `finalize(...)` to release resources — the outbound half runs last-in, first-out, so route-level interceptors finish before global ones. `await next.handle()` gives you the Observable, not the value; to await the value use `lastValueFrom` and wrap the result again with `of()`.
- **Avoid:** `async intercept(ctx, next) { return lastValueFrom(next.handle()); }` — the plain value is not an Observable, so the request fails with a 500.
- **Prefer:** `return next.handle().pipe(tap(...), map(...))`, with `catchError` to rethrow as the exception you want filters to see.
- **Checklist:**
  - Every interceptor returns `next.handle().pipe(...)` (or an Observable it builds).
  - Errors are re-thrown or converted, never swallowed.
  - Per-request resources are released in `finalize()`, not in the handler.

```ts
@Injectable()
export class TimingInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const started = Date.now();
    return next.handle().pipe(
      tap(() => Logger.log(`${Date.now() - started}ms`, ctx.getClass().name)),
      catchError(err => throwError(() => err)),
      finalize(() => releaseScopedResources(ctx)),
    );
  }
}
```

- **Source:** https://docs.nestjs.com/interceptors.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/interceptors/interceptors-consumer.ts#L19-L66
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/router/router-execution-context.ts#L223-L260

## NEST-BP-018 — Enable versioning once, on the application, and mark neutral routes explicitly

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** The API serves more than one version, or some routes must stay outside the version prefix.
- **Guidance:** `app.enableVersioning({ type, prefix, defaultVersion })` stores versioning options on the application config that route resolution reads, so it has to run before `init()`. `VersioningType.URI` prefixes routes with `v<version>` by default (the `prefix` option changes it), and `VERSION_NEUTRAL` keeps a route or controller unversioned. `defaultVersion` may be a single version or an array; duplicate entries are collapsed when it is a list. Route resolution reads the version metadata at registration time, so changing the options after init has no effect on already-registered routes, and `@Version()` on a handler overrides the controller and app default.
- **Avoid:** Enabling versioning after `app.init()`, or expecting `@Version()` to apply to routes registered before the call.
- **Prefer:** One `app.enableVersioning({...})` in bootstrap, `@Version('1')` / `VERSION_NEUTRAL` on controllers and handlers.
- **Checklist:**
  - `enableVersioning()` runs before `init()` / `listen()`.
  - Routes that must stay unversioned use `VERSION_NEUTRAL`.
  - `defaultVersion` is a single value or a de-duplicated list.

```ts
const app = await NestFactory.create(AppModule);
app.enableVersioning({
  type: VersioningType.URI,
  prefix: 'v',
  defaultVersion: ['1', '2'],
});

@Controller({ path: 'cats', version: '2' })
export class CatsV2Controller {
  @Get('health')
  @Version(VERSION_NEUTRAL)
  health() { return { ok: true }; }
}
```

- **Source:** https://docs.nestjs.com/http/versioning.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/application-config.ts#L164-L176
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/nest-application.ts#L457-L462

## NEST-BP-019 — Stream by returning a generator, a stream or an @Sse() Observable, not through manual res writes

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** A handler returns a stream, a large file or server-sent events.
- **Guidance:** Nest sends what an async generator, a `ReadableStream` or a web `Response` produces as it comes: it waits for the first chunk before sending headers, so errors raised before that point can still be turned into an HTTP error by a filter. An Observable from a normal route is not streamed, the client gets only its last value. A generator body is only read after the interceptors return, inside the async context it was created in, which is how request-scoped state set by an interceptor stays visible while streaming. For server-sent events, `@Sse()` requires an Observable; awaiting a promise inside the method is fine as long as the value you return is that Observable. Its headers are sent at once, so a later error arrives as an `error` event, not as an HTTP error. Writing to the raw response yourself bypasses all of this and turns every later failure into a socket error.
- **Avoid:** `res.write(chunk)` loops or `res.flushHeaders()` inside a handler that could return a generator or a `StreamableFile`.
- **Prefer:** Returning an async generator, a `ReadableStream` or a `StreamableFile`, or an Observable from `@Sse()`; pausing work with `res.on('close')` only when the adapter requires it.
- **Checklist:**
  - Streaming handlers return a generator or a supported stream, not raw writes or a plain Observable.
  - `@Sse()` handlers resolve to an Observable even when they await setup work.
  - Errors emitted before the first chunk are expected to reach an exception filter, except in `@Sse()` once its headers are sent.

```ts
@Sse('events')
events(@Query() query: EventsQuery): Observable<MessageEvent> {
  return this.bus.subscribe(query.topic).pipe(
    map(payload => ({ type: 'message', data: payload })),
  );
}
```

- **Source:** https://docs.nestjs.com/http/streaming-responses.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/router/router-execution-context.ts#L241-L260
- **Also:** https://docs.nestjs.com/http/server-sent-events.md
