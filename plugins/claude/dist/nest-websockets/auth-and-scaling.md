# nest-websockets 12.7.2 — auth-and-scaling

Official best practices for @nestjs/websockets (auth-and-scaling). Read the linked upstream sources before implementing this area.

## NEST-WS-BP-019 — Authenticate the handshake and attach the identity to the socket

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** must
- **When:** Clients connect with a token, cookie or mTLS identity that later messages must be authorized against.
- **Guidance:** Verify credentials during the handshake — socket.io middleware registered with `server.use()` inside `afterInit()`, and attach the resolved identity to the socket (`socket.data.user = …`) before calling `next()`. With WsAdapter use `verifyClient`: it sees only the upgrade request, so put the identity on `info.req` and copy it in `handleConnection(client, request)`. A `server.use()` check covers only the namespace of its gateway, so repeat it for every namespace. With cookies also check the `Origin` header, because browsers send cookies from any site. Reject there with an error rather than accepting and disconnecting later: a client rejected in the handshake never reaches a handler, and listeners on `connect`/`disconnect` never fire for it. Read cookies and headers from `socket.handshake` on the server, never from a client-sent field. Tokens that expire mid-connection must be re-checked by a guard (it runs for every message), because the connection itself lives as long as the socket does.
- **Avoid:** Reading a `userId` or `role` from `@MessageBody()` and trusting it, or validating the token only in the first message.
- **Prefer:** A `server.use()` handshake middleware that verifies the token, loads the user and attaches it to `socket.data`.
- **Checklist:**
  - The token/cookie is verified in a handshake middleware of every namespace before `next()` is called.
  - The identity is stored on `socket.data`, not on the payload.
  - Expired/revoked tokens are re-checked by a guard on sensitive handlers.
  - Failed authentication rejects the handshake (no handler runs, no `connect` listener fires).

```ts
afterInit(server: Server) {
  server.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token ?? readCookie(socket.handshake.headers.cookie, 'sid');
      socket.data.user = await this.auth.verify(token);
      next();
    } catch (err) {
      next(new Error('unauthorized'));
    }
  });
}
```

- **Source:** https://docs.nestjs.com/websockets/gateways.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/socket-module.ts#L131-L146
- **Also:** https://docs.nestjs.com/websockets/guards.md

## NEST-WS-BP-020 — Treat the connected socket as untrusted input on every message

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** must
- **When:** A handler uses the client object, its handshake data or its rooms to make a decision.
- **Guidance:** A socket is a long-lived, client-controlled transport: anything it sends (event names, payload, headers, acks) is attacker-controlled, and a handler that joins a room or emits to a room named by the client lets one client read another's traffic. Authorize the target of every room join/broadcast against the identity attached during the handshake (`client.data.user`), validate event payloads with pipes or schemas, and never echo the client's own payload inside an error (`includeCause` defaults to `true`). Limit per-socket work: handlers can be invoked concurrently by one client, so per-client rate limits and bounded concurrency belong in a guard or interceptor.
- **Avoid:** `client.join(@MessageBody('room'))` without checking that the user may join that room.
- **Prefer:** Derive room names from server-side ids (`user:${user.id}`) and authorize before `join`/`emit`.
- **Checklist:**
  - Room names and broadcast targets are derived server-side and authorized.
  - Every handler validates its payload.
  - Per-client rate/size limits are enforced.
  - Error payloads do not echo client data.

```ts
@SubscribeMessage('room:join')
async join(@ConnectedSocket() client: AuthenticatedSocket, @MessageBody('roomId') roomId: string) {
  const user = client.data.user;
  if (!(await this.rooms.canAccess(user, roomId))) throw new WsException('Forbidden');
  await client.join(`room:${roomId}`);
  return { event: 'room:joined', data: { roomId } };
}
```

- **Source:** https://docs.nestjs.com/websockets/guards.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/exceptions/base-ws-exception-filter.ts#L65-L104
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/decorators/connected-socket.decorator.ts#L7-L9

## NEST-WS-BP-021 — Plan for sticky sessions and a shared adapter before scaling socket.io horizontally

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** must
- **When:** More than one application instance serves socket.io clients behind a load balancer.
- **Guidance:** The in-memory adapter is per process: a client connected to instance A never sees an event emitted on instance B. Running several instances therefore needs two things — a shared adapter/backplane (for example a Redis adapter) so broadcasts cross processes, and client affinity so the HTTP polling handshake and the WebSocket upgrade land on the same instance: either enable cookie-based sticky sessions in the load balancer or set `transports: ['websocket']` in the clients' socket.io options. Redis alone is not enough; without affinity the handshake fails with "Session ID unknown". Broadcasts must then go through the server (`server.to(room).emit(...)`) so they reach the adapter, never through a process-local list of sockets.
- **Avoid:** Adding a Redis adapter and deploying several instances with plain round-robin and polling left enabled.
- **Prefer:** Shared adapter + sticky sessions (cookie routing) or websocket-only transports; broadcast via `server.to(...)`.
- **Checklist:**
  - All instances share an adapter/backplane.
  - The load balancer keeps a client on one instance (sticky cookies) or clients use websocket-only transport.
  - No broadcast depends on a process-local list of connected sockets.
  - Room membership survives an instance restart (or clients re-join on connect).

```ts
// client: websocket only, so no polling handshake affinity is needed
const socket = io(process.env.API_URL!, { path: '/socket', transports: ['websocket'], withCredentials: true });

// server: broadcast through the shared adapter
@SubscribeMessage('room:message')
async message(@ConnectedSocket() client: AuthenticatedSocket, @MessageBody() dto: MessageDto) {
  if (!(await this.rooms.canAccess(client.data.user, dto.roomId))) throw new WsException('Forbidden');
  await this.messages.save(dto);
  this.server.to(`room:${dto.roomId}`).emit('room:message', dto);
}
```

- **Source:** https://docs.nestjs.com/websockets/adapter.md
- **Also:** https://socket.io/docs/v4/using-multiple-nodes/

## NEST-WS-BP-022 — Bound concurrency, waiting messages and payload size explicitly

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** should
- **When:** Clients can send bursts of messages or large frames, or the process serves many sockets from one event loop.
- **Guidance:** Both built-in adapters limit how many messages of one client are handled at the same time — 1000 by default (`DEFAULT_MAX_CONCURRENT_MESSAGES`), counted per event by the `IoAdapter` and over all events by the `WsAdapter`; later messages wait their turn. The `IoAdapter` also disconnects a client with more than 10 000 waiting messages of one event and logs a warning; its message size is limited by the gateway option `maxHttpBufferSize` (default 1 MB). `WsAdapter` adds `maxPayload` (largest message in bytes, default 1 MiB, a client exceeding it is disconnected with close code 1009; the gateway option of the same name takes precedence) and `maxSendBufferSize` (default 128 MiB queued for a client that does not read). Configure these where the adapter is constructed — `new IoAdapter(app, { maxConcurrentMessages, maxWaitingMessages })`, `new WsAdapter(app, { maxPayload })` — and treat a non-numeric value (for example `Number(undefined)`) as its default, so validate configuration before passing it.
- **Avoid:** Leaving every limit at its default while accepting large uploads or unbounded bursts over the socket.
- **Prefer:** Explicit `maxConcurrentMessages`/`maxWaitingMessages`/`maxPayload` values derived from validated configuration.
- **Checklist:**
  - Concurrency and waiting-message limits are set on the IoAdapter (or a subclass).
  - `maxPayload` is set for the ws adapter and matches the largest legitimate message.
  - Limits come from validated configuration (non-numeric values fall back to defaults).
  - Client behaviour under the limit (disconnect code 1009, queueing) is documented.

```ts
// socket.io
app.useWebSocketAdapter(
  new IoAdapter(app, { maxConcurrentMessages: 100, maxWaitingMessages: 1_000 }),
);

// or ws: an application has one adapter
app.useWebSocketAdapter(
  new WsAdapter(app, { maxPayload: 10 * 1024 * 1024, maxSendBufferSize: 32 * 1024 * 1024 }),
);
```

- **Source:** https://docs.nestjs.com/websockets/adapter.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/constants.ts#L17-L18
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/platform-ws/adapters/ws-adapter.ts#L48-L108
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/platform-socket.io/adapters/io-adapter.ts#L28-L45

## NEST-WS-BP-023 — Release resources in onApplicationShutdown, not in a disconnect hook

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** should
- **When:** A gateway owns connections, timers, subscriptions or per-client records that must be cleaned up.
- **Guidance:** During shutdown Nest closes the socket servers after `onModuleDestroy()` and `beforeApplicationShutdown()` have run and before `onApplicationShutdown()` is called: `SocketModule.close()` rejects new clients, awaits `adapter.close(server)` for every server and then `adapter.dispose()`. A `handleDisconnect()` hook is per client and runs while the server is still closing, so it must stay small and synchronous; process-wide resources (database pools, Redis clients, timers, the auth cache) belong in `onApplicationShutdown()`. `app.close()` always runs these hooks; on a signal such as SIGTERM they only run after `app.enableShutdownHooks()`.
- **Avoid:** Closing a shared database or Redis connection from `handleDisconnect()`, or relying on process exit to release sockets.
- **Prefer:** `onApplicationShutdown()` for shared resources, `handleDisconnect()` only for per-client bookkeeping, plus `enableShutdownHooks()`.
- **Checklist:**
  - `app.enableShutdownHooks()` is called (or shutdown is triggered by the platform).
  - Shared resources are released in `onApplicationShutdown()`.
  - `handleDisconnect()` does not await slow I/O.
  - Per-client state is removed when the client disconnects.

```ts
@WebSocketGateway({ path: '/live' })
export class LiveGateway implements OnGatewayDisconnect, OnApplicationShutdown {
  handleDisconnect(client: Socket) {
    this.presence.remove(client.id);
  }

  async onApplicationShutdown() {
    await this.presence.flush();
  }
}

// main.ts
app.enableShutdownHooks();
```

- **Source:** https://docs.nestjs.com/websockets/adapter.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/socket-module.ts#L148-L166
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/adapters/ws-adapter.ts#L72-L77

## NEST-WS-BP-024 — Know that hooks and decorators are resolved from the prototype, not from instance fields

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** info
- **When:** Declaring handleConnection/handleDisconnect as class properties, or expecting a helper method to be picked up automatically.
- **Guidance:** The metadata explorer walks the method names of the gateway prototype: `@SubscribeMessage` metadata is read from the method function and `@Ack()` is detected from the parameter metadata of that method. Hooks are looked up by name (`afterInit`, `handleConnection`, `handleDisconnect`) on the instance, and for a request-scoped gateway the wrapper's instance may not carry a hook declared as an arrow-function class property — the framework only sees it on the per-connection instance, which it resolves before `handleConnection` or `handleDisconnect` runs, while an `afterInit` property of such a gateway never runs. Keep hooks and handlers as ordinary prototype methods, keep the decorator on the method itself (not an alias), and remember `@SubscribeMessage` on a non-method member throws a TypeError when the class is loaded. Disconnect hooks in v12 also receive the disconnect reason as a second argument: a text with socket.io, the numeric close code with WsAdapter.
- **Avoid:** `afterInit = (server: Server) => { … }` class fields on a request-scoped gateway, or wrapping `@SubscribeMessage` handlers in generated aliases.
- **Prefer:** Prototype methods with the decorators applied directly; bind explicitly in the constructor if `this` matters.
- **Checklist:**
  - `afterInit`, `handleConnection`, `handleDisconnect` are prototype methods.
  - `@SubscribeMessage` sits on the method that implements the handler.
  - No dynamic reassignment of decorated handlers after class definition.

```ts
export class LiveGateway implements OnGatewayConnection, OnGatewayDisconnect {
  // prototype method: visible to the metadata explorer and to request-scoped wrappers
  handleConnection(client: Socket) {
    this.presence.add(client.id);
  }

  handleDisconnect(client: Socket, reason?: string | number) {
    this.presence.remove(client.id, reason);
  }
}
```

- **Source:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/gateway-metadata-explorer.ts#L25-L57
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/web-sockets-controller.ts#L525-L545
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/web-sockets-controller.ts#L507-L513
