# nest-websockets 12.7.2

These checks apply to @nestjs/websockets 12.7.2. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include gateway.

https://github.com/nestjs/nest/blob/v12.7.2/packages/websockets/socket-module.ts#L86-L121
https://github.com/nestjs/nest/blob/v12.7.2/packages/websockets/decorators/socket-gateway.decorator.ts#L23-L40
https://github.com/nestjs/nest/blob/v12.7.2/packages/websockets/web-sockets-controller.ts#L116-L126
https://github.com/nestjs/nest/blob/v12.7.2/packages/websockets/test/web-sockets-controller.spec.ts#L98-L152
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/nest-application-context.ts#L526-L545
## NEST-WS-002

Nest throws InvalidSocketPortException at startup when the first argument of @WebSocketGateway() is not an integer. null, no argument and options alone are fine.
Pass an integer such as 3001, or Number(process.env.WS_PORT) when the variable is always set.

https://github.com/nestjs/nest/blob/v12.7.2/packages/websockets/web-sockets-controller.ts#L116-L126
https://github.com/nestjs/nest/blob/v12.7.2/packages/websockets/test/web-sockets-controller.spec.ts#L98-L152

## NEST-WS-003

Advisory only. This check cannot block a change.

SubscribeMessage stores its message name on the handler, and a handler without one is registered under an undefined event name.
Pass the event name, for example @SubscribeMessage('events').

https://github.com/nestjs/nest/blob/v12.7.2/packages/websockets/decorators/subscribe-message.decorator.ts#L8-L17

## NEST-WS-006

Advisory only. This check cannot block a change.

@SubscribeMessage() does not check its argument. An empty text, a number or an object becomes the event key, so only a client that sends exactly the same value reaches the handler. With WsAdapter an object never matches.
Pass a non-empty string event name, for example @SubscribeMessage('events').

https://github.com/nestjs/nest/blob/v12.7.2/packages/websockets/decorators/subscribe-message.decorator.ts#L8-L17

## NEST-WS-004

Advisory only. This check cannot block a change.

@WebSocketGateway() reads the port only from its first argument. A port inside the options is ignored, and the gateway shares the port of the HTTP server.
Pass the port as the first argument, for example @WebSocketGateway(3000, { path: '/socket' }).

https://github.com/nestjs/nest/blob/v12.7.2/packages/websockets/decorators/socket-gateway.decorator.ts#L24-L32

## NEST-WS-005

Advisory only. This check cannot block a change.

WebSocketGateway reads the port from its first argument only. In the two-argument call @WebSocketGateway(port, options) the options object is stored as-is, so a port property inside it is never used and the gateway keeps listening on the first-argument port.
Pass the port as the first argument and drop the port property from the options object.

https://github.com/nestjs/nest/blob/v12.7.2/packages/websockets/decorators/socket-gateway.decorator.ts#L24-L38

## Best practices

Architectural and usage practices backed by official upstream documentation for @nestjs/websockets. Follow these before designing schemas, modules, or integrations.

### Core practices

#### NEST-WS-BP-001 — List every gateway in a module's providers array

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** must
- **When:** A class is decorated with @WebSocketGateway() but no module registers it, or a gateway works in one module and not in another.
- **Guidance:** Gateways are providers. SocketModule walks every module's provider map and connects only the wrappers whose metatype carries the gateway metadata, so a @WebSocketGateway() class that is not listed in some module's `providers` array is never instantiated and never binds a server. Because a gateway is an ordinary provider, it can inject services through its constructor and other providers can inject it. Register it in the feature module that owns its handlers and keep the gateway class as thin as a controller: transport concerns and `@SubscribeMessage` bindings in the gateway, business logic in injected services.
- **Avoid:** Declaring a gateway class and expecting Nest to pick it up from the file system, or importing the gateway class in a module's `imports` array.
- **Prefer:** `@Module({ providers: [EventsGateway, EventsService] })` in the module that owns the gateway.
- **Checklist:**
  - Each @WebSocketGateway() class appears in exactly one module's `providers` array.
  - Business logic lives in injected services, not in handler bodies.
  - A gateway is never listed in `imports` or `controllers`; `exports` is fine when another module injects it.

```ts
@WebSocketGateway(3001, { cors: { origin: process.env.WEB_ORIGIN } })
export class EventsGateway {
  constructor(private readonly events: EventsService) {}

  @SubscribeMessage('events')
  onEvent(@MessageBody() data: unknown) {
    return this.events.handle(data);
  }
}

@Module({ providers: [EventsGateway, EventsService] })
export class EventsModule {}
```

- **Source:** https://docs.nestjs.com/websockets/gateways.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/socket-module.ts#L97-L107
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/socket-module.ts#L109-L129

#### NEST-WS-BP-002 — Choose the port once: decorator argument, never an options property

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** must
- **When:** Writing @WebSocketGateway(...) for a gateway that shares the HTTP server or listens on its own port.
- **Guidance:** The decorator separates the two forms by the type of the first argument: an object becomes the options and the port stays 0 (share the HTTP server); anything else becomes the port and the optional second argument becomes the options. A `port` property inside the options object is never used as the port: with socket.io the gateway silently shares the HTTP server, with WsAdapter the application does not start (`One and only one of the "port", "server", or "noServer" options must be specified`). The resolved port is then validated with `Number.isInteger` when the gateway is connected and a non-integer — for example `Number(process.env.PORT)` while the variable is unset — throws `InvalidSocketPortException` and the application fails to start. Prefer omitting the port so the gateway shares the HTTP server, and pass a literal integer only when the socket must listen on its own port.
- **Avoid:** `@WebSocketGateway({ port: 3001 })` or `@WebSocketGateway(Number(process.env.PORT) || '3001')`.
- **Prefer:** `@WebSocketGateway()` to share the HTTP server, or `@WebSocketGateway(3001, { path: '/ws' })` for a dedicated port.
- **Checklist:**
  - The port is the first argument of the decorator (or omitted).
  - No `port` key is set inside the options object.
  - A port taken from the environment is validated as an integer before it reaches the decorator.
  - `path`, `namespace` and `cors` live in the options object, never the port.

```ts
// share the HTTP server (port 0)
@WebSocketGateway({ path: '/socket', cors: { origin: process.env.WEB_ORIGIN } })
export class ChatGateway {}

// dedicated port, options second
@WebSocketGateway(3001, { path: '/socket' })
export class AdminGateway {}
```

- **Source:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/decorators/socket-gateway.decorator.ts#L22-L40
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/web-sockets-controller.ts#L116-L126
- **Also:** https://docs.nestjs.com/websockets/gateways.md

#### NEST-WS-BP-003 — Give gateways that share a server the same connection-check options

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** must
- **When:** Two or more gateways declare the same port and path (including the default port 0 and default path) and one of them sets verifyClient or allowRequest.
- **Guidance:** Gateways are matched to a server by port and normalized path; the first gateway declared for that pair creates the server with its own options and every later gateway joins it. `verifyClient` (WsAdapter only) and `allowRequest` (socket.io only) decide whether a client may connect at all, so a later gateway with a different value would silently serve clients it meant to refuse: Nest logs the mismatch and throws, and the application does not start. Every other option a later gateway sets differently is not applied at all and only produces a warning that names the dropped keys. Functions are compared by reference, so two inline copies of one check do not match. Decide the connection checks once, on the gateway declared first, or give the gateway its own port or path.
- **Avoid:** Setting `verifyClient` or `allowRequest` on a gateway that shares its port and path with an earlier gateway that sets a different value.
- **Prefer:** One gateway per port+path carries the connection check, or set the same `verifyClient`/`allowRequest` on the first-declared gateway of that server.
- **Checklist:**
  - Gateways sharing a port and path pass the same `verifyClient` or `allowRequest` function, or only the first one sets it.
  - Shared-server options (`cors`, `transports`, `pingInterval`, …) are set on the gateway declared first.
  - Each gateway's options are reviewed against the other gateways on the same port and path.

```ts
// WsAdapter: one server, one connection check
const checkOrigin = (info: { origin: string }, cb: (ok: boolean) => void) =>
  cb(info.origin === 'https://app.example.com');

@WebSocketGateway({ path: '/live', verifyClient: checkOrigin })
export class LiveGateway {}

// same port+path: pass the same function or leave it out
@WebSocketGateway({ path: '/live', verifyClient: checkOrigin })
export class LiveAdminGateway {}
```

- **Source:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/socket-server-provider.ts#L121-L159
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/socket-server-provider.ts#L37-L59
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/test/socket-server-provider.spec.ts#L199-L228

#### NEST-WS-BP-004 — Treat handleConnection and afterInit as notifications, not gates

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** must
- **When:** Authenticating a client in handleConnection, initializing gateway state in afterInit, or using a request-scoped/transient gateway.
- **Guidance:** Nest does not await an async `handleConnection()`, so messages that arrive while it is still running are already handled: it cannot refuse a client. Bind guards to the message handlers to vet each message, and reject a connection before any message is handled with a connection-level check — socket.io's `server.use()` inside `afterInit()`, or `verifyClient` in the gateway options for the ws adapter. `server.use()` covers only the namespace of its gateway. `afterInit()` is not awaited either: register connection checks synchronously in it and do asynchronous setup in `onModuleInit()`/`onApplicationBootstrap()`, which Nest awaits before it accepts clients (clients that connect before the hooks finish are dropped). For a request-scoped or transient gateway `afterInit()` runs before any instance exists, so it may only use its `server` argument.
- **Avoid:** Deciding in `handleConnection()` whether a client may stay, or awaiting database work inside `afterInit()` before registering the connection check.
- **Prefer:** Guards on @SubscribeMessage handlers plus a synchronous `server.use()` check registered in `afterInit()`; async warm-up in `onModuleInit()`.
- **Checklist:**
  - `handleConnection` performs no authorization decision.
  - Connection-level checks are registered synchronously in `afterInit()` (or `verifyClient`).
  - Asynchronous setup used by handlers happens in `onModuleInit()`.
  - A request-scoped gateway does not touch instance fields inside `afterInit()`.

```ts
@WebSocketGateway({ path: '/live' })
export class LiveGateway implements OnGatewayInit, OnGatewayConnection {
  @WebSocketServer() server!: Server;

  async onModuleInit() {
    await this.tokens.warm(); // awaited before clients are accepted
  }

  afterInit(server: Server) {
    server.use((socket, next) => this.verifyToken(socket).then(() => next(), next));
  }

  handleConnection(client: Socket) {
    this.metrics.connected(client.id);
  }
}
```

- **Source:** https://docs.nestjs.com/websockets/gateways.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/socket-module.ts#L131-L146
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/web-sockets-controller.ts#L270-L287

#### NEST-WS-BP-005 — Reach the native server through @WebSocketServer() after initialization

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** should
- **When:** Broadcasting to all clients, joining rooms or using adapter-specific server APIs from a gateway.
- **Guidance:** `@WebSocketServer()` marks a property and seeds it with `null`; Nest assigns the native server of the gateway once the server exists, before the connection hooks run. Read the property from `afterInit(server)`, `onModuleInit()`, `handleConnection()` or a message handler — never from the constructor or a field initializer, where it is still `null`. The value is the adapter's own object (a socket.io `Server`, a `ws` `WebSocketServer`, or the namespace), so keep it typed as `Server`/`WebSocketServer` rather than `any`, and prefer the `server` argument of `afterInit` when one is available so the code also works for request-scoped gateways.
- **Avoid:** Reading a `@WebSocketServer()` property in the constructor or in a field initializer.
- **Prefer:** Assign in `afterInit(server)` / read inside handlers, with an explicit `Server` type.
- **Checklist:**
  - The property is declared with `@WebSocketServer()` and a concrete server type.
  - No read of the property in the constructor or a field initializer.
  - Broadcasts go through the server (or a small injected broadcaster), not through module-level globals.

```ts
@WebSocketGateway({ path: '/live' })
export class LiveGateway implements OnGatewayInit {
  @WebSocketServer() server!: Server;

  afterInit(server: Server) {
    this.broadcaster.attach(server);
  }

  // called by a service, not by a client
  publish(news: unknown) {
    this.server.emit('news', news);
  }
}
```

- **Source:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/decorators/gateway-server.decorator.ts#L8-L12
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/web-sockets-controller.ts#L801-L810
- **Also:** https://docs.nestjs.com/websockets/gateways.md

#### NEST-WS-BP-006 — Keep gateways singleton-scoped; scope them only for per-connection state

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** info
- **When:** A gateway stores per-client state in instance fields, or a gateway injects a request-scoped provider.
- **Guidance:** A singleton gateway (the default) shares one instance across every connected client, so a field set for one client is visible to all of them. Store per-client state on the client (`client.data`, a room name, a map keyed by client id) instead. When the gateway itself must hold per-connection state, declare it request-scoped (`@Injectable({ scope: Scope.REQUEST })`): Nest then resolves a fresh gateway instance per connection and runs its hooks per connection, at the cost of per-connection instantiation, a dynamic `handleConnection`/`handleDisconnect` resolution, and an `afterInit` that can only use its `server` argument. A gateway that injects any request-scoped provider becomes request-scoped itself.
- **Avoid:** Storing the current client, its user or its subscriptions in a singleton gateway field.
- **Prefer:** `client.data` or a `Map<clientId, State>` on the singleton; request scope only when the instance itself is the state.
- **Checklist:**
  - No singleton gateway field holds per-client data.
  - Per-client state is keyed by the client or kept on `client.data`.
  - A request-scoped gateway's `afterInit` uses only its `server` argument.

```ts
@Injectable({ scope: Scope.REQUEST })
@WebSocketGateway({ path: '/live' })
export class SessionGateway {
  private received = 0; // one instance per connection

  @SubscribeMessage('count')
  count() {
    return { event: 'count', data: ++this.received };
  }
}
```

- **Source:** https://docs.nestjs.com/websockets/gateways.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/web-sockets-controller.ts#L507-L560

### Topic guides

Before working on a topic below, use Read on the corresponding topic guide next to this file:

#### gateways-and-adapters (`nest-websockets/gateways-and-adapters.md`)

- **NEST-WS-BP-007**: Register the WebSocket adapter explicitly instead of relying on the implicit socket.io default
- **NEST-WS-BP-008**: Extend AbstractWsAdapter and implement create and bindMessageHandlers
- **NEST-WS-BP-009**: Do not use namespaces with the ws adapter; mount separate paths instead
- **NEST-WS-BP-010**: Spell paths in one form and rely on Nest's normalization instead of patching the server
- **NEST-WS-BP-011**: Configure CORS and transport options in the gateway options
- **NEST-WS-BP-012**: Use allowRequest with socket.io and verifyClient with WsAdapter

#### guards-pipes-filters (`nest-websockets/guards-pipes-filters.md`)

- **NEST-WS-BP-013**: Authorize every message handler with guards; false becomes WsException('Forbidden resource')
- **NEST-WS-BP-014**: Throw WsException so the client sees the message; anything else becomes 'Internal server error'
- **NEST-WS-BP-015**: Bind WebSocket exception filters with @UseFilters — global filters do not apply to gateways
- **NEST-WS-BP-016**: Stop the default error payload from echoing the client's message
- **NEST-WS-BP-017**: Validate the payload at the parameter level with a schema or pipe
- **NEST-WS-BP-018**: Return WsResponse or use @Ack() deliberately — never both for the same message

#### auth-and-scaling (`nest-websockets/auth-and-scaling.md`)

- **NEST-WS-BP-019**: Authenticate the handshake and attach the identity to the socket
- **NEST-WS-BP-020**: Treat the connected socket as untrusted input on every message
- **NEST-WS-BP-021**: Plan for sticky sessions and a shared adapter before scaling socket.io horizontally
- **NEST-WS-BP-022**: Bound concurrency, waiting messages and payload size explicitly
- **NEST-WS-BP-023**: Release resources in onApplicationShutdown, not in a disconnect hook
- **NEST-WS-BP-024**: Know that hooks and decorators are resolved from the prototype, not from instance fields
