# nestjs 12.7.2 — exception-filters

Official best practices for @nestjs/core (exception-filters). Read the linked upstream sources before implementing this area.

## NEST-BP-026 — Throw HttpException subclasses instead of inventing ad-hoc error handling in controllers

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** A service or handler detects an invalid state that should produce a specific HTTP status.
- **Guidance:** Exceptions are part of the API contract. `HttpException` carries a status and a response body; everything else, except errors in the shape of the `http-errors` package, reaches the default filter as an unrecognized error and becomes a 500 with `Internal server error`, while the original error is logged. Use `NotFoundException`, `BadRequestException`, `ConflictException`, `UnauthorizedException` and friends, or `new HttpException(message, HttpStatus.X)`. Do not try/catch in a controller just to send a response — that skips interceptors on the way out and bypasses filters. In services, throw domain-meaningful `HttpException`s or your own error classes that a registered filter maps.
- **Avoid:** `res.status(404).json({ error: 'not found' })`, or returning `null` and letting serializers emit 200.
- **Prefer:** Throwing a typed `HttpException` from the layer that knows the failure, with a message that is safe for clients.
- **Checklist:**
  - Every failure path throws an `HttpException` subclass or a mapped domain error.
  - Controllers contain no response-writing `try/catch` blocks.
  - Client-facing messages carry no internal details.

```ts
@Injectable()
export class CatsService {
  async findOne(id: number): Promise<Cat> {
    const cat = await this.repo.find(id);
    if (!cat) {
      throw new NotFoundException(`Cat ${id} not found`);
    }
    return cat;
  }
}
```

- **Source:** https://docs.nestjs.com/exception-filters.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/exceptions/base-exception-filter.ts#L33-L58
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/exceptions/exceptions-handler.ts#L16-L21

## NEST-BP-027 — Rely on first-match filter selection and bind Catch() to specific types

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** must
- **When:** More than one exception filter is registered globally, on a controller and on a handler.
- **Guidance:** Nest collects the global, controller and handler filters, reverses that list, and picks the first whose `@Catch()` list matches by `instanceof`; a filter with an empty catch list matches anything. That makes ordering a behavioural decision: inside one level the filter registered last is tried first, so the broad catch-all filter must be registered first, and type-specific filters after it. Register global filters with `APP_FILTER` so they get DI; filters registered with `app.useGlobalFilters()` are appended after module-bound ones, so they are tried before them, and cannot inject. `setCustomFilters` rejects anything that is not an array with `InvalidExceptionFilterException`, and a filter bound as a class is instantiated by the container, not by hand.
- **Avoid:** A `@Catch()` (empty) filter registered after a `@Catch(HttpException)` filter, or an array of instances where the order is accidental.
- **Prefer:** A single catch-all first, type-specific filters after it, all provided through `APP_FILTER`.
- **Checklist:**
  - The catch-all filter is registered before all other filters of its level.
  - Type-specific filters list concrete exception classes in `@Catch()`.
  - Global filters are provided by token so they can inject dependencies.

```ts
@Catch(HttpException)
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: HttpException, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    const status = exception.getStatus();
    res.status(status).json({ status, message: exception.message });
  }
}

@Module({
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },     // catch-all first
    { provide: APP_FILTER, useClass: HttpExceptionFilter },     // specific after it, tried before it
  ],
})
export class AppModule {}
```

- **Source:** https://docs.nestjs.com/exception-filters.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/common/utils/select-exception-filter-metadata.util.ts#L3-L13
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/exceptions/exceptions-handler.ts#L30-L53
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/router/router-exception-filters.ts#L40-L50

## NEST-BP-028 — Write context-agnostic filters through ArgumentsHost

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** A shared filter must serve HTTP routes as well as the request contexts Nest registers (for example a hybrid app).
- **Guidance:** Use `host.getType()` to decide whether to handle the exception, and `host.switchToHttp()` / `switchToRpc()` / `switchToWs()` to reach the arguments. `switchToHttp()` maps getRequest/getResponse/getNext to argument indexes 0/1/2, and `switchToRpc()` maps getData/getContext to 0/1, so a filter written against HTTP arguments alone breaks silently in another context. In the request/response context, check whether headers were already sent before replying: the built-in filter replies when they are not, and destroys or ends an already-started response so a half-written body is not presented as complete. Returning the exception or an observable from a filter does not answer an HTTP request by itself — the framework answers with the built-in response after the filter settles.
- **Avoid:** Assuming `host.getArgByIndex(1)` is an HTTP response in a filter shared with another context, or writing a second response after `isHeadersSent`.
- **Prefer:** `switchToHttp()` / `switchToRpc()` after a `host.getType()` check, and extending `BaseExceptionFilter` for the fallback reply.
- **Checklist:**
  - The filter branches on `host.getType()` before using context-specific helpers.
  - Replying checks that headers are not already sent.
  - A shared filter is covered by a test in every context it is registered for.

```ts
@Catch(DomainError)
export class DomainErrorFilter implements ExceptionFilter {
  catch(error: DomainError, host: ArgumentsHost) {
    if (host.getType() !== 'http') {
      throw error;
    }
    const res = host.switchToHttp().getResponse();
    if (res.headersSent) return void res.destroy();
    const status = error.code === 'NOT_FOUND' ? 404 : 400;
    res.status(status).json({ error: error.code });
  }
}
```

- **Source:** https://docs.nestjs.com/fundamentals/execution-context.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/helpers/execution-context-host.ts#L42-L63
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/exceptions/base-exception-filter.ts#L52-L58

## NEST-BP-029 — Attach a stable errorCode to HttpException responses in v12

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** Clients branch on specific failures and parsing the human message would be brittle.
- **Guidance:** `HttpExceptionOptions` accepts `errorCode`, which Nest stores on the exception and serializes into the response body when the response is not already an object. Clients then branch on a stable identifier instead of a message string. Keep codes uppercase and namespaced (`WEAK_PASSWORD`, `ORDER_ALREADY_LOCKED`) and register them next to the errors that use them so a rename is a compile-time change. The field appears in the default reply produced by the built-in filter and in `getResponse()` output where the options are applied; a custom filter that builds its own body must include it.
- **Avoid:** Encoding machine-readable identifiers inside the thrown message and letting clients regex it.
- **Prefer:** `new BadRequestException('Password is too weak', { errorCode: 'WEAK_PASSWORD' })`.
- **Checklist:**
  - Each client-relevant failure has a documented, stable `errorCode`.
  - Custom filters include `errorCode` in the body they write.
  - Codes are constants shared between producers and tests.

```ts
throw new BadRequestException('Password is too weak', {
  errorCode: 'WEAK_PASSWORD',
});

// response body (default filter)
// { "message": "Password is too weak", "error": "Bad Request", "statusCode": 400, "errorCode": "WEAK_PASSWORD" }
```

- **Source:** https://docs.nestjs.com/exception-filters.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/common/exceptions/http.exception.ts#L8-L34
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/exceptions/base-exception-filter.ts#L41-L50

## NEST-BP-030 — Let the built-in filter map http-errors shaped errors and keep internal errors opaque

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** Third-party middleware or libraries throw plain errors carrying `statusCode`, or you need 5xx responses that leak nothing.
- **Guidance:** The built-in filter replies with the error's own status and message when the thrown value looks like an `http-errors` error (`expose` boolean, `statusCode`, matching `status`) or a validation error carrying a status code. Errors that carry `expose: false` — the default `http-errors` applies to 5xx — are answered with the standard reason phrase for that status, so a 500 message is not leaked unless the error opts in with `expose: true`. Anything that does not match is answered as a generic 500 and logged with its stack. That means the safe default is to leave unrecognized errors alone and let the filter produce the opaque reply; wrapping them in `try/catch` to send `err.message` is what creates the leak.
- **Avoid:** Sending `err.message` for unknown errors, or catching a third-party error to rethrow `new InternalServerErrorException(err.message)`.
- **Prefer:** Letting unrecognized errors reach the built-in filter, and using `expose: true` deliberately where a message is safe.
- **Checklist:**
  - Unknown errors produce the default 500 body.
  - 5xx messages are never copied from `err.message` by hand.
  - Error logging happens in the filter or interceptor, not in each controller.

```ts
// Built-in behaviour with an http-errors value:
// expose: false  -> { "statusCode": 502, "message": "Bad Gateway" }
// expose: true   -> the message of the error is used
throw createError(502, 'Upstream gateway failed', { expose: true });
```

- **Source:** https://docs.nestjs.com/exception-filters.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/exceptions/base-exception-filter.ts#L60-L85
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/exceptions/base-exception-filter.ts#L136-L170
