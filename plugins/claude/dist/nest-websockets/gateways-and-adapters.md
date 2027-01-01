# nest-websockets 12.7.2 — gateways-and-adapters

Official best practices for @nestjs/websockets (gateways-and-adapters). Read the linked upstream sources before implementing this area.

## NEST-WS-BP-007 — Register the WebSocket adapter explicitly instead of relying on the implicit socket.io default

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** should
- **When:** The application must run on the ws library, on a customized socket.io adapter, or in a standalone context without an HTTP server.
- **Guidance:** When no adapter is registered, Nest loads `IoAdapter` from `@nestjs/platform-socket.io` on first use and wraps the HTTP server; that package is an optional peer dependency and without it the process exits at bootstrap. Call `app.useWebSocketAdapter(...)` (typically `new WsAdapter(app)` from `@nestjs/platform-ws`, or an `IoAdapter` subclass configured with limits) before `app.listen()`. The adapter instance carries `forceCloseConnections` from the application options and is the single object through which every server is created, bound and closed, so registering it once is what makes custom transports, limits and shutdown behaviour consistent across gateways.
- **Avoid:** Leaving the adapter implicit and letting the transport depend on which optional package happens to be installed.
- **Prefer:** `app.useWebSocketAdapter(new WsAdapter(app, { maxPayload: 1 << 20 }))` or a configured `IoAdapter` registered at bootstrap.
- **Checklist:**
  - Exactly one adapter is registered with `useWebSocketAdapter()` before `listen()`.
  - The transport choice (socket.io vs ws) is explicit in code, not inferred from installed packages.
  - Adapter limits (`maxConcurrentMessages`, `maxPayload`, …) are set deliberately.

```ts
import { NestFactory } from '@nestjs/core';
import { WsAdapter } from '@nestjs/platform-ws';
import { AppModule } from './app.module.js';

const app = await NestFactory.create(AppModule);
app.useWebSocketAdapter(new WsAdapter(app, { maxPayload: 1 << 20 }));
await app.listen(3000);
```

- **Source:** https://docs.nestjs.com/websockets/adapter.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/socket-module.ts#L168-L185

## NEST-WS-BP-008 — Extend AbstractWsAdapter and implement create and bindMessageHandlers

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** should
- **When:** Writing a custom adapter for another transport, or wrapping a third-party WebSocket server library.
- **Guidance:** A custom adapter extends `AbstractWsAdapter` and implements `create(port, options)` and `bindMessageHandlers(client, handlers, transform)`; `bindClientConnect`, `bindClientDisconnect`, `closeClient`, `close` and `dispose` already have working defaults (override `bindClientDisconnect` when the clients emit `close` instead of `disconnect`). `handler.callback(data)` runs the handler with its guards, interceptors, pipes and exception filters and returns a promise; `transform(promise)` turns it into an Observable of the replies, also when the handler returned an Observable, so the adapter must subscribe to it. Port 0 means the HTTP server of the application (`this.httpServer`). Parse client data inside try/catch: an error in an async listener ends the process. Implement `createWithoutListener(options)` when gateways without a port should still broadcast from a standalone application (a microservice), and override `close(server)` to release the listener in the adapter's own way — Nest awaits it during shutdown, then calls `dispose()`.
- **Avoid:** Sending the result of `handler.callback(...)` without `transform(...)`, parsing client data without try/catch, or overriding `create` without honouring `options`.
- **Prefer:** A subclass of AbstractWsAdapter that pipes every message through `transform(...)` and implements `close(server)`.
- **Checklist:**
  - `create` and `bindMessageHandlers` are implemented and typed.
  - Every message goes through the `transform` callback's Observable, and malformed client data is dropped.
  - `close(server)` releases the transport; `dispose()` releases adapter-wide resources.
  - `createWithoutListener` is implemented if the app runs without an HTTP server.

```ts
export class CustomWsAdapter extends AbstractWsAdapter {
  private readonly logger = new Logger(CustomWsAdapter.name);

  create(port: number, options: Record<string, unknown> = {}) {
    const target = port === 0 ? { server: this.httpServer } : { port };
    return new MyServer({ ...target, ...options });
  }

  bindMessageHandlers(client: any, handlers: WsMessageHandler[], transform: (data: any) => Observable<any>) {
    client.on('message', (raw: Buffer) => {
      let message: { event?: string; data?: unknown } | null;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        return; // malformed client data
      }
      const handler = handlers.find((h) => h.message === message?.event);
      if (!handler) return;
      transform(handler.callback(message?.data))
        .pipe(filter((reply) => reply != null))
        .subscribe({
          next: (reply) => client.send(JSON.stringify(reply)),
          error: (err) => this.logger.error(err),
        });
    });
  }
}
```

- **Source:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/adapters/ws-adapter.ts#L40-L93
- **Also:** https://docs.nestjs.com/websockets/adapter.md

## NEST-WS-BP-009 — Do not use namespaces with the ws adapter; mount separate paths instead

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** must
- **When:** The application registers WsAdapter (the ws library) and a gateway declares `namespace` in its options.
- **Guidance:** Socket.IO namespaces are a socket.io-only concept: the ws library has no channels, and `WsAdapter` throws when a gateway sets `namespace`. With the ws adapter, model a logical channel as its own path — `@WebSocketGateway({ path: '/chat' })`, `@WebSocketGateway({ path: '/admin' })` — which creates one server per path and is what the adapter can bind. With socket.io, keep using `namespace` (or rooms for finer-grained groups): a namespace is validated with a leading slash and gateways on the same `port`+`path`+`namespace` share one host and one connection/disconnection stream, while a `RegExp` namespace is served from its first matching parent, so a second one would never receive a connection.
- **Avoid:** `@WebSocketGateway({ namespace: 'chat' })` on an application that uses WsAdapter.
- **Prefer:** One gateway per path under the ws adapter; namespaces or rooms under socket.io.
- **Checklist:**
  - No gateway sets `namespace` when the active adapter is `WsAdapter`.
  - Under the ws adapter, each logical channel has its own `path`.
  - Under socket.io, gateways that share a namespace also share its connection/disconnection streams.

```ts
// ws adapter: one path per channel
@WebSocketGateway({ path: '/chat' })
export class ChatGateway {}

@WebSocketGateway({ path: '/admin' })
export class AdminGateway {}

// socket.io: a namespace, shared by both gateways
@WebSocketGateway({ path: '/socket', namespace: '/chat' })
export class ChatNsGateway {}
```

- **Source:** https://docs.nestjs.com/websockets/adapter.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/socket-server-provider.ts#L161-L201
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/socket-server-provider.ts#L225-L230

## NEST-WS-BP-010 — Spell paths in one form and rely on Nest's normalization instead of patching the server

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** should
- **When:** Several gateways (or a client and a gateway) use the same socket path with different leading or trailing slashes.
- **Guidance:** Nest normalizes the `path` option of a gateway before using it as the server's identity and before passing it to the adapter, so `events`, `/events` and `/events/` all resolve to one server on that port and share its clients. That only works for the gateway options: the client must still connect to the normalized path, and the socket.io path is served with its leading slash. Pass `path` as a plain string in the gateway options (a non-string value is passed through untouched), configure the same shape in the browser client, and let Nest create one server instead of working around duplicate servers by disabling paths.
- **Avoid:** Creating one server per spelling of a path, or mutating `options.path` after the gateway has been registered.
- **Prefer:** `@WebSocketGateway({ path: '/socket' })` on every gateway and `/socket` in the client.
- **Checklist:**
  - Every gateway and client on the same channel uses the same normalized `path`.
  - `path` is a string literal or a configuration value, not a computed non-string.
  - No code rewrites the socket server's path after bootstrap.

```ts
// gateway
@WebSocketGateway({ path: '/socket' })
export class EventsGateway {}

// client
const socket = io('http://localhost:3000', { path: '/socket' });
```

- **Source:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/socket-server-provider.ts#L215-L223
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/socket-server-provider.ts#L61-L102

## NEST-WS-BP-011 — Configure CORS and transport options in the gateway options

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** should
- **When:** A browser client on another origin connects, or the deployment must restrict transports or ping/timeout budgets.
- **Guidance:** The options object of `@WebSocketGateway()` is handed to the adapter when the server is created (without `namespace` and `server`, and with the normalized `path`), so `cors`, `transports`, `allowUpgrades`, `pingInterval`, `pingTimeout`, `maxHttpBufferSize` and `cookie` belong there — and, because the first gateway on a port+path owns the server, they must be declared on that gateway. `cors` must list the exact origins when credentials are used, because a wildcard origin cannot carry cookies. CORS only covers HTTP polling: a browser page on any origin can open a WebSocket with the user's cookies, so check the `Origin` header in `allowRequest` (socket.io) or `verifyClient` (WsAdapter). Options differ per adapter: `transports` and `cookie` are socket.io concepts, while the ws adapter reads `verifyClient` and `maxPayload`. Decide values from configuration and pass immutable objects, never a mutated shared literal.
- **Avoid:** Patching the underlying server's CORS or ping settings after `listen()`, or relying on defaults for a cross-origin deployment.
- **Prefer:** Declare `cors`/`transports`/timeouts in the options of the first gateway on the server, fed from validated configuration.
- **Checklist:**
  - `cors.origin` lists explicit origins when `credentials: true`, and the handshake checks the `Origin` header.
  - Server-wide options are declared on the first-declared gateway for that port+path.
  - Adapter-specific options match the registered adapter (socket.io vs ws).
  - Ping/timeout and buffer values come from configuration, not hardcoded constants scattered in gateways.

```ts
@WebSocketGateway({
  path: '/socket',
  cors: { origin: ['https://app.example.com'], credentials: true },
  // CORS does not cover WebSocket connections
  allowRequest: (req, cb) => cb(null, req.headers.origin === 'https://app.example.com'),
  pingInterval: 25_000,
  pingTimeout: 20_000,
})
export class EventsGateway {}
```

- **Source:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/interfaces/gateway-metadata.interface.ts#L96-L124
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/socket-server-provider.ts#L61-L102
- **Also:** https://docs.nestjs.com/websockets/adapter.md
- **Also:** https://socket.io/docs/v4/handling-cors/

## NEST-WS-BP-012 — Use allowRequest with socket.io and verifyClient with WsAdapter

- **Applies to:** NestJS 12 (@nestjs/websockets 12.7.x)
- **Severity:** must
- **When:** Choosing how to reject a client during the handshake, or sharing a server between gateways that use different adapters.
- **Guidance:** `allowRequest(req, fn)` is an Engine.IO/socket.io handshake hook: `WsAdapter` never calls it, and it refuses a gateway that sets `allowRequest` without also setting `verifyClient`, its own check of a client. The other way round there is no error: socket.io ignores `verifyClient`, so a gateway that relies on it admits every client. A conflicting value of either option on a later gateway of the same server stops the application from starting. Pick the mechanism of the registered adapter: `verifyClient` for WsAdapter, `allowRequest` for socket.io, socket.io's `server.use()` middleware registered in `afterInit()` when the check needs the socket.io `Socket` (auth payload, `socket.data`), or a guard for per-message authorization. An `Origin` check only stops browsers, it is not authentication.
- **Avoid:** Setting `verifyClient` alone on a socket.io application, where it never runs, or `allowRequest` alone under the ws adapter.
- **Prefer:** `verifyClient` with WsAdapter; `allowRequest` or `server.use()` in `afterInit()` with socket.io.
- **Checklist:**
  - The handshake check matches the adapter actually registered.
  - A test shows that a refused client cannot connect with the registered adapter.
  - Shared servers set the check on the first-declared gateway.

```ts
// WsAdapter
@WebSocketGateway({
  path: '/live',
  verifyClient: (info: { origin: string }, cb: (ok: boolean) => void) => cb(info.origin === 'https://app.example.com'),
})
export class LiveGateway {}

// socket.io
@WebSocketGateway({
  path: '/live',
  allowRequest: (req, cb) => cb(null, req.headers.origin === 'https://app.example.com'),
})
export class LiveIoGateway {}
```

- **Source:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/interfaces/gateway-metadata.interface.ts#L58-L69
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/websockets/socket-server-provider.ts#L121-L147
- **Also:** https://docs.nestjs.com/websockets/adapter.md
