# nest-websockets 12.7.2 — guards-pipes-filters

Official best practices for @nestjs/websockets (guards-pipes-filters). Read the linked upstream sources before implementing this area.

## NEST-WS-BP-013 — Authorize every message handler with guards; false becomes WsException('Forbidden resource')

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** must
- **When:** A message handler must be restricted to authenticated or authorized clients.
- **Guidance:** WebSocket guards are HTTP guards: `canActivate(context)` where `context.switchToWs()` gives the client and the payload. Guards bound with `@UseGuards()` on a handler or a gateway, and global guards registered with `app.useGlobalGuards()` or the `APP_GUARD` token, run for every `@SubscribeMessage` handler — a guard that returns `false` makes Nest throw `WsException('Forbidden resource')` before the handler runs. Guards do **not** run for `handleConnection`/`handleDisconnect`, which are bound directly to the server events, so a guard is the per-message gate and the handshake check is the connection gate. Read the authenticated identity from the client (attached during the handshake), never from the message payload, and keep guards synchronous or cheap: they run for every message.
- **Avoid:** Deciding authorization in the handler body after reading a user id from the payload, or relying on `handleConnection` to keep a client out.
- **Prefer:** `@UseGuards(AuthGuard)` on the gateway plus a handshake check that attaches the identity to the socket.
- **Checklist:**
  - Every handler that needs authorization is covered by a guard (handler, gateway or global).
  - The guard reads identity from the client/socket, not from the payload.
  - Guards throw `WsException` (not `HttpException`) when they reject.
  - A global guard registered with `APP_GUARD` is known to apply to gateways too.

```ts
@Injectable()
export class WsAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const client = context.switchToWs().getClient<AuthenticatedSocket>();
    if (!client.data.user) throw new WsException('Unauthorized');
    return true;
  }
}

@UseGuards(WsAuthGuard)
@WebSocketGateway({ path: '/live' })
export class LiveGateway {}
```

- **Source:** https://docs.nestjs.com/websockets/guards.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/context/ws-context-creator.ts#L186-L205
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/web-sockets-controller.ts#L321-L336

## NEST-WS-BP-014 — Throw WsException so the client sees the message; anything else becomes 'Internal server error'

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** should
- **When:** A guard, pipe, interceptor or handler rejects a message and the client needs to know why.
- **Guidance:** Only a `WsException` reaches the client with its own message. `new WsException('Invalid credentials.')` produces the payload `{ status: 'error', message, cause: { pattern, data } }`; an object passed to the constructor is emitted as-is. Any other exception — including `HttpException`, `BadRequestException` from a built-in validation pipe, or a `TypeError` — is reported with `status: 'error'` and the message `Internal server error`, so a rejected validation error looks identical to a crash. Pass `exceptionFactory: (errors) => new WsException(errors)` to `ValidationPipe` (or to `StandardSchemaValidationPipe`) and throw `WsException` from guards and handlers.
- **Avoid:** `throw new BadRequestException('email is required')` inside a gateway handler, or a default `ValidationPipe` that throws `BadRequestException`.
- **Prefer:** `throw new WsException('email is required')` and `new ValidationPipe({ exceptionFactory: (e) => new WsException(e) })`.
- **Checklist:**
  - Every deliberate failure in gateway code throws `WsException`.
  - Validation pipes are configured with a `WsException`-producing `exceptionFactory`.
  - Client-facing messages contain no internal detail (stack, SQL, upstream URL).

```ts
@UsePipes(new ValidationPipe({ exceptionFactory: (errors) => new WsException(errors) }))
@SubscribeMessage('events')
onEvent(@MessageBody() dto: CreateEventDto) {
  if (!this.allowed(dto)) throw new WsException({ status: 'error', message: 'not allowed', code: 'E_NOT_ALLOWED' });
  return this.events.create(dto);
}
```

- **Source:** https://docs.nestjs.com/websockets/exception-filters.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/errors/ws-exception.ts#L3-L27
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/exceptions/base-ws-exception-filter.ts#L107-L150

## NEST-WS-BP-015 — Bind WebSocket exception filters with @UseFilters — global filters do not apply to gateways

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** should
- **When:** A custom exception filter (logging, error mapping, redaction) must run for gateway handlers.
- **Guidance:** Global exception filters registered with `app.useGlobalFilters()` or the `APP_FILTER` token do not apply to gateways. Bind a filter at the gateway or handler level with `@UseFilters(new MyWsFilter())`, or pass the class so that Nest creates it with its dependencies, and let the class implement `WsExceptionFilter` with `catch(exception, host)`. Filters run in order: a matching custom filter handles the exception, otherwise the built-in `BaseWsExceptionFilter` shapes the payload. Extend `BaseWsExceptionFilter` and call the inherited `catch()` to delegate the wire format, and note that `WsExceptionsHandler` awaits an asynchronous filter — the adapter counts the message as handled until the returned promise settles.
- **Avoid:** Relying on `app.useGlobalFilters()` to log or redact gateway errors.
- **Prefer:** `@UseFilters(WsLoggingFilter)` on the gateway class (or method), with the filter extending `BaseWsExceptionFilter`.
- **Checklist:**
  - At least one `@UseFilters(...)` binding covers the gateway's handlers if filter behaviour is expected.
  - The filter implements `catch(exception, host)` and maps to `WsException`/`BaseWsExceptionFilter`.
  - Global HTTP filters are not assumed to run for sockets.

```ts
@Catch(WsException, Error)
export class WsLoggingFilter extends BaseWsExceptionFilter {
  private readonly log = new Logger(WsLoggingFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const client = host.switchToWs().getClient<{ id: string }>();
    this.log.error(`message failed for ${client.id}`, exception as Error);
    super.catch(exception, host);
  }
}

@UseFilters(WsLoggingFilter)
@WebSocketGateway({ path: '/live' })
export class LiveGateway {}
```

- **Source:** https://docs.nestjs.com/websockets/exception-filters.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/exceptions/ws-exceptions-handler.ts#L28-L66
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/exceptions/ws-exceptions-handler.ts#L44-L49

## NEST-WS-BP-016 — Stop the default error payload from echoing the client's message

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** should
- **When:** Handlers mutate the incoming payload (adding user data, tokens, documents) or clients send large/nested objects.
- **Guidance:** `BaseWsExceptionFilter` defaults to `includeCause: true`, so every error payload carries `cause: { pattern, data }` where `data` is the message object as it is when the error is handled — including anything a guard, interceptor, pipe or the handler wrote onto it. The default `causeFactory` drops the data only when it holds binary values (Buffer, ArrayBuffer, views, Blob). Register the filter with `{ includeCause: false }` (or a `causeFactory` that returns only `{ pattern }`) when the payload may hold personal data, and note that a cause that cannot be serialized is re-sent without the cause (`emitErrorPayload`). An error thrown by an Observable a handler returned has a cause with only the pattern, since the stream may outlive the message.
- **Avoid:** Attaching the authenticated user, tokens or fetched entities to the payload object, and leaving `includeCause` at its default.
- **Prefer:** `@UseFilters(new BaseWsExceptionFilter({ includeCause: false }))` or a `causeFactory` that returns `{ pattern }`.
- **Checklist:**
  - The exception filter sets `includeCause: false` or a minimal `causeFactory`.
  - Handlers keep secrets off the payload object.
  - Error shapes returned to clients are documented and tested.

```ts
@UseFilters(new BaseWsExceptionFilter({ includeCause: false }))
@WebSocketGateway({ path: '/live' })
export class LiveGateway {}

// custom shape: keep only the event name
@UseFilters(new BaseWsExceptionFilter({ causeFactory: (pattern) => ({ pattern }) }))
@WebSocketGateway({ path: '/admin' })
export class AdminGateway {}
```

- **Source:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/exceptions/base-ws-exception-filter.ts#L65-L104
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/exceptions/base-ws-exception-filter.ts#L117-L169
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/exceptions/base-ws-exception-filter.ts#L203-L224

## NEST-WS-BP-017 — Validate the payload at the parameter level with a schema or pipe

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** should
- **When:** A handler accepts a DTO from @MessageBody() and must reject malformed input before touching services.
- **Guidance:** Method-, gateway- and global-scoped pipes run for every parameter of the handler, which is easy to get wrong for sockets where the payload is one of several parameters. Bind the pipe to the payload parameter instead: `@MessageBody(new ValidationPipe(...))`, `@MessageBody('id', ParseIntPipe)`, or the v12 options form `@MessageBody({ schema })` with a Standard Schema-compatible schema (Zod, Valibot, ArkType). The schema is only checked when `StandardSchemaValidationPipe` is bound to the handler, the gateway or globally: without that pipe the payload arrives unchecked. The pipe passes parameters without a schema through unchanged. `@MessageBody('property')` extracts a single property from the payload before the pipes run. Always set an `exceptionFactory` that produces `WsException`, otherwise validation failures reach the client as `Internal server error`.
- **Avoid:** Trusting `data: any` in a handler, or validating by hand inside the handler after the first database call.
- **Prefer:** `@MessageBody(new ValidationPipe({ whitelist: true, exceptionFactory: (e) => new WsException(e) })) dto: CreateEventDto`.
- **Checklist:**
  - Every handler that accepts a payload declares a typed DTO and a validating pipe or schema.
  - Pipes are bound at the parameter; only `StandardSchemaValidationPipe` is bound to the method, the gateway or globally.
  - The validation failure shape reaching the client is a `WsException`.
  - Property extraction (`@MessageBody('id')`) is followed by a pipe for that value.

```ts
const CreateEventSchema = z.object({ name: z.string().min(1), at: z.coerce.date() });

// without this pipe the schema is ignored
@UsePipes(new StandardSchemaValidationPipe({ exceptionFactory: (issues) => new WsException([...issues]) }))
@SubscribeMessage('events')
onEvent(@MessageBody({ schema: CreateEventSchema }) dto: z.infer<typeof CreateEventSchema>) {
  return this.events.create(dto);
}

@SubscribeMessage('events:one')
findOne(@MessageBody('id', new ParseIntPipe({ exceptionFactory: (error) => new WsException(error) })) id: number) {
  return this.events.findOne(id);
}
```

- **Source:** https://docs.nestjs.com/websockets/pipes.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/utils/param.utils.ts#L37-L92
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/decorators/message-body.decorator.ts#L54-L101

## NEST-WS-BP-018 — Return WsResponse or use @Ack() deliberately — never both for the same message

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** should
- **When:** The client waits for an acknowledgement, or the handler answers on a different event name.
- **Guidance:** With socket.io a plain return value goes to the acknowledgement callback of the client and is dropped when the client sent none; a `WsResponse` `{ event, data }` is emitted under its own event name and does not acknowledge; of an Observable only the first plain value acknowledges, so stream `WsResponse` objects; `undefined`/`void` sends nothing, and a client that waits for an acknowledgement times out. With WsAdapter every value is sent as a JSON message. Declaring an `@Ack()` parameter tells Nest the handler will acknowledge manually, so a plain return value is no longer sent (a `WsResponse` still is) — call the ack callback exactly once, on both the success and the failure path, or the client's promise never settles. `@Ack()` takes no pipes, is `undefined` when the client sent no callback, and has no effect with WsAdapter. `@ConnectedSocket()` injects the client; `@MessageBody()` the payload. A plain object returned as `WsResponse` data is not transformed by `ClassSerializerInterceptor`, so return a class instance when serialization matters.
- **Avoid:** Declaring `@Ack()` and also returning a value, or returning a long-lived Observable for a request/response message.
- **Prefer:** `@Ack() ack` with an explicit `ack?.(result)`/`ack?.({ status: 'error', … })` on every branch, or a returned `WsResponse` when no ack is expected.
- **Checklist:**
  - Each handler either auto-responds (return value) or declares `@Ack()`, not both.
  - `ack()` is called on success and on every error path.
  - Streams (Observables) are only returned when the client expects multiple events.
  - Serialized payloads are class instances when `ClassSerializerInterceptor` is expected to run.

```ts
@SubscribeMessage('events:create')
async create(@MessageBody() dto: CreateEventDto, @Ack() ack?: (res: unknown) => void) {
  try {
    const event = await this.events.create(dto);
    ack?.({ status: 'ok', id: event.id });
  } catch {
    ack?.({ status: 'error', message: 'could not create event' });
  }
}

@SubscribeMessage('events:stream')
stream(): Observable<WsResponse<Event>> {
  return this.events.stream().pipe(map((event) => ({ event: 'events:updated', data: event })));
}
```

- **Source:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/decorators/ack.decorator.ts#L8-L28
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/gateway-metadata-explorer.ts#L33-L80
- **Also:** https://docs.nestjs.com/websockets/gateways.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/platform-socket.io/adapters/io-adapter.ts#L379-L394
