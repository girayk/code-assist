# nest-throttler 6.8.0 — guards-and-overrides

Official best practices for @nestjs/throttler (guards-and-overrides). Read the linked upstream sources before implementing this area.

## NEST-THROTTLE-BP-017 — Enable the adapter's trust proxy setting before reading client addresses

- **Applies to:** Express trust proxy, Fastify trustProxy and the Node adapter trustProxy
- **Severity:** must
- **When:** The application sits behind a load balancer or reverse proxy
- **Guidance:** The default tracker returns normalizeIp(req.ip), and req.ip is the proxy's address unless the HTTP adapter trusts it, so every client collapses into one counter. Enable trust proxy on the adapter and it fills req.ip from X-Forwarded-For: app.set('trust proxy', 'loopback') for Express, new FastifyAdapter({ trustProxy: 'loopback' }) for Fastify, or the same option on the Node adapter. Since Fastify v5.12.1, which @nestjs/platform-fastify v12 installs, a numeric hop count such as 1 makes Fastify trust no proxy at all, and the Node adapter behaves the same, so pass the address or range of your proxy instead. Never trust every proxy with true: the client then chooses its own address.
- **Avoid:** Parsing X-Forwarded-For by hand while trust proxy is off, passing a hop count like trustProxy: 1 to Fastify or the Node adapter, or trust proxy: true.
- **Prefer:** trustProxy: 'loopback' or the proxy CIDR on the adapter, with the default tracker left in place.
- **Checklist:**
  - The adapter trusts the proxy address or range.
  - A test behind the proxy shows distinct counters per client.
  - No numeric hop count is used with Fastify v5 or the Node adapter.

```ts
async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.set('trust proxy', 'loopback');
  await app.listen(3000);
}
bootstrap();
```

- **Source:** https://docs.nestjs.com/security/rate-limiting.md
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.ts#L253-L263

## NEST-THROTTLE-BP-018 — Keep the built-in tracker for address limits, or reproduce its IPv6 subnet grouping

- **Applies to:** getTracker override, ipv6SubnetPrefix and normalizeIp
- **Severity:** should
- **When:** Customizing the tracker for API keys, user ids or proxied requests
- **Guidance:** The default getTracker returns normalizeIp(req.ip, ipv6SubnetPrefix). IPv4 addresses come back unchanged; IPv6 addresses are masked to the prefix (default 64, DEFAULT_IPV6_SUBNET_PREFIX) and rendered as a CIDR block so a client cannot evade the limit by rotating addresses inside its own subnet; the loopback collapses to ::1; and addresses that embed an IPv4 host, such as NAT64 64:ff9b::a.b.c.d, are tracked by that IPv4 address. Anything that is not an IP address is returned untouched, so a custom getTracker returning user ids or API keys works as written, but the IPv6 grouping is also skipped. Key only on an identity that was verified before the throttler runs: with a raw header such as x-api-key every made-up value gets its own counter.
- **Avoid:** Using an unverified header as the tracker, returning req.ip verbatim from a custom getTracker while IPv6 clients are expected, or widening the prefix below the range your ISP hands out (56 or 48 for many access networks).
- **Prefer:** Keep the default tracker for address limits and add a getTracker only for identifiers you must key on, calling normalizeIp for addresses.
- **Checklist:**
  - A custom getTracker returns a stable string per client.
  - IPv6 addresses are grouped rather than tracked per address.
  - ipv6SubnetPrefix is tuned for the size of block clients receive.

```ts
ThrottlerModule.forRoot({
  throttlers: [{ ttl: 60000, limit: 10 }],
  ipv6SubnetPrefix: 56,
  // req.user is set by an authentication guard that runs before the throttler
  getTracker: (req) => req.user?.id ?? normalizeIp(req.ip, 56),
})
```

- **Source:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.ts#L253-L263
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/ip.ts#L1-L14
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/ip.ts#L145-L189
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler-module-options.interface.ts#L94-L102

## NEST-THROTTLE-BP-019 — Extend the guard per transport for WebSockets and GraphQL instead of binding it globally

- **Applies to:** ThrottlerGuard subclasses: handleRequest, getRequestResponse, shouldSkip
- **Severity:** must
- **When:** Rate limiting WebSocket messages, GraphQL resolvers or subscriptions
- **Guidance:** handleRequest reads req and res from context.switchToHttp() through getRequestResponse and throws when the storage reports a block. For WebSockets, override handleRequest: take the client address from the socket (client._socket.remoteAddress on @nestjs/platform-ws, client.conn.remoteAddress on socket.io), build the key with generateKey(context, tracker, throttler.name) and call storageService.increment with throttler.name. Throw a WsException there: a ThrottlerException reaches the socket client as 'Internal server error'. Do not register that guard with APP_GUARD, because global guards also run for HTTP routes. A default ThrottlerGuard bound with APP_GUARD also runs for gateways and counts all sockets as one client, so let its shouldSkip return context.getType() !== 'http'. For GraphQL, override getRequestResponse to read req and res from the GraphQL context, and override shouldSkip to leave subscriptions out. The default Apollo context has no res: set context: ({ req, res }) => ({ req, res }).
- **Avoid:** Registering a WebSocket guard as APP_GUARD, or using a GraphQL context without req and res, where setting a header fails on the first request.
- **Prefer:** One small subclass per transport, bound with @UseGuards on the relevant resolver or gateway, and shouldSkip for subscriptions.
- **Checklist:**
  - The WebSocket guard is bound per gateway or handler, not with APP_GUARD.
  - handleRequest passes throttler.name to increment().
  - The GraphQL context option provides req and res, or setHeaders is false.
  - Subscriptions are skipped through shouldSkip or @SkipThrottle with names.

```ts
@Injectable()
export class WsThrottlerGuard extends ThrottlerGuard {
  protected async handleRequest(requestProps: ThrottlerRequest): Promise<boolean> {
    const { context, limit, ttl, throttler, blockDuration, generateKey } = requestProps;
    const client = context.switchToWs().getClient();
    const tracker = client._socket.remoteAddress; // socket.io: client.conn.remoteAddress
    const key = generateKey(context, tracker, throttler.name!);
    const { isBlocked } = await this.storageService.increment(
      key, ttl, limit, blockDuration, throttler.name!,
    );
    if (isBlocked) {
      throw new WsException('Too Many Requests');
    }
    return true;
  }
}
```

- **Source:** https://docs.nestjs.com/security/rate-limiting.md
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/README.md#L248-L329
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.ts#L183-L203

## NEST-THROTTLE-BP-020 — Shape the 429 response through errorMessage or a guard subclass

- **Applies to:** errorMessage option, getErrorMessage() and throwThrottlingException()
- **Severity:** should
- **When:** Returning a custom message or payload for throttled requests
- **Guidance:** When storage reports isBlocked the guard calls throwThrottlingException, which throws new ThrottlerException(await getErrorMessage(...)). The default message is "ThrottlerException: Too Many Requests" and the status is 429 (HttpStatus.TOO_MANY_REQUESTS). errorMessage is read only from the object form of the module options and may be a string or a function of (context, throttlerLimitDetail); ThrottlerLimitDetail extends the storage record with limit, ttl, key and tracker, which is what a client-facing retry hint needs.
- **Avoid:** Catching ThrottlerException in every controller to reshape the body, or passing errorMessage in the array form where it is ignored.
- **Prefer:** Set errorMessage on the object form, or override getErrorMessage or throwThrottlingException in a guard subclass for a structured body.
- **Checklist:**
  - The response is a 429 with a message a client can act on.
  - errorMessage is configured on the object form of the options.
  - A custom body keeps the 429 status code.

```ts
ThrottlerModule.forRoot({
  throttlers: [{ ttl: 60000, limit: 10 }],
  errorMessage: (_context, detail) =>
    'Too many requests: retry in ' + detail.timeToBlockExpire + 's',
})
```

- **Source:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.exception.ts#L1-L14
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.ts#L305-L324
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.interface.ts#L12-L32
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler-module-options.interface.ts#L83-L88

## NEST-THROTTLE-BP-021 — Keep the rate limit headers on except where the response cannot carry them

- **Applies to:** setHeaders option, headerPrefix and the X-RateLimit-* / Retry-After headers
- **Severity:** should
- **When:** Exposing RFC-style rate limit headers or running on a custom HTTP adapter
- **Guidance:** With setHeaders unset the guard writes X-RateLimit-Limit, X-RateLimit-Remaining and X-RateLimit-Reset on allowed requests and Retry-After on a rejection; headerPrefix is X-RateLimit and named throttlers append a -name suffix, so a "long" set reports X-RateLimit-Remaining-long and Retry-After-long. Clients that only read the standard Retry-After need a throttler without a name. Values come from the storage record, with Remaining computed as max(0, limit - totalHits). setHeaders can be set per throttler or on the object form, and the per-throttler value wins. Headers are written through res.header() when present and res.setHeader() otherwise; a response with neither is left alone instead of failing the request.
- **Avoid:** Setting setHeaders: false everywhere and then debugging limits blind, or re-implementing the same headers in an interceptor.
- **Prefer:** Leave setHeaders at its default true and let named throttlers add their suffix; turn it off only when the response object has no header methods.
- **Checklist:**
  - Headers appear on both allowed and rejected responses.
  - Named throttlers expose the -name suffix, also on Retry-After.
  - setHeaders is false only where the response object cannot carry the headers.

```ts
ThrottlerModule.forRoot({
  throttlers: [{ name: 'api', ttl: 60000, limit: 10 }],
  setHeaders: true,
})
```

- **Source:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.ts#L205-L251
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.ts#L265-L279
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler-module-options.interface.ts#L54-L57
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/CHANGELOG.md#L20-L20

## NEST-THROTTLE-BP-022 — Override getTracker and generateKey through the options before subclassing the guard

- **Applies to:** getTracker and generateKey precedence: @Throttle() then throttler option then module option then guard method
- **Severity:** should
- **When:** Keying limits on a user, API key or tenant instead of the client address
- **Guidance:** For each throttler the guard selects getTracker = routeOrClassGetTracker || namedThrottler.getTracker || commonOptions.getTracker and generateKey the same way, with the bound guard methods as the last fallback. The default generateKey hashes Class.name-handler.name-throttlerName-tracker with sha256, so named sets already get separate keys; a custom generateKey must include the throttler name itself or two sets will share one counter. @Throttle() can override both per route, which is usually enough and keeps a single guard class. req.user exists only when an authentication guard runs before the throttler.
- **Avoid:** Hashing only the tracker in a custom generateKey, so named throttlers collide, or subclassing the guard just to key one route differently.
- **Prefer:** Set getTracker and generateKey on the module object form for the app, and override them per route in @Throttle().
- **Checklist:**
  - The storage key includes class, handler, throttler name and tracker.
  - Per-route overrides use @Throttle({ name: { getTracker } }).
  - Keys for different throttlers never collide.

```ts
ThrottlerModule.forRoot({
  throttlers: [{ name: 'short', ttl: 1000, limit: 3 }],
  getTracker: (req) => req.user?.id ?? normalizeIp(req.ip),
  generateKey: (context, tracker, name) =>
    context.getClass().name + ':' + context.getHandler().name + ':' + name + ':' + tracker,
})
```

- **Source:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.ts#L153-L156
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.ts#L289-L296
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler-module-options.interface.ts#L147-L159

## NEST-THROTTLE-BP-023 — Treat ignoreUserAgents as an exemption list that a throttler-level value replaces

- **Applies to:** ignoreUserAgents option on a throttler entry and on the module object form
- **Severity:** info
- **When:** Excluding health probes, monitoring agents or load balancer checks
- **Guidance:** handleRequest resolves ignoreUserAgents = throttler.ignoreUserAgents ?? commonOptions.ignoreUserAgents and returns true, with no counter and no headers, when any pattern matches the User-Agent header. The client chooses that header, so every pattern is a way around the limit for anyone who knows it. The loop resets pattern.lastIndex before each test, so patterns written with the g or y flag match every request instead of every other one. Because the throttler-level value wins over the module-level value, an entry that sets ignoreUserAgents replaces the global list rather than extending it.
- **Avoid:** A global pattern added alongside a per-throttler list and expecting both to apply, or matching the whole request instead of the User-Agent header.
- **Prefer:** @SkipThrottle() on the health route. Use ignoreUserAgents only where a bypass does no harm, as one module-level list of anchored patterns such as /^kube-probe/.
- **Checklist:**
  - Patterns match the User-Agent header value.
  - A per-throttler ignoreUserAgents list repeats every exemption it needs.
  - An exempt agent is exercised in a test.

```ts
ThrottlerModule.forRoot({
  throttlers: [{ ttl: 60000, limit: 10 }],
  ignoreUserAgents: [/^kube-probe/, /^ELB-HealthChecker/],
})
```

- **Source:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.ts#L183-L203
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler-module-options.interface.ts#L35-L38
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler-module-options.interface.ts#L66-L69
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/CHANGELOG.md#L14-L14

## NEST-THROTTLE-BP-024 — Let the ThrottlerException reach the Nest exception layer

- **Applies to:** ThrottlerException, throwThrottlingException() and exception filters
- **Severity:** should
- **When:** Returning a structured body for throttled requests, or investigating a request that slipped past a limit
- **Guidance:** The guard never returns false for a throttled request: throwThrottlingException throws a ThrottlerException, which extends HttpException with HttpStatus.TOO_MANY_REQUESTS (429), so the response is written by the Nest exception layer. A guard runs before the handler, so a try/catch inside the handler never sees the error. A custom envelope belongs in an exception filter registered for ThrottlerException (or for a subclass your guard throws); on WebSockets a reached limit emits an exception event, so the gateway needs a listener. Guard order also matters: an earlier global guard that rejects the request means the throttler never counts it, so failed logins stay unlimited unless ThrottlerGuard is registered before the authentication guard.
- **Avoid:** Catching ThrottlerException inside controllers or wrapping handlers in try/catch, and leaving a throttled WebSocket gateway without an exception listener.
- **Prefer:** A Nest exception filter for ThrottlerException that maps the 429 to your error envelope, with errorMessage carrying the retry hint.
- **Checklist:**
  - A throttled request reaches the client as 429 with the expected body.
  - Custom envelopes come from an exception filter, not per-handler try/catch.
  - WebSocket gateways listen for the exception event.

```ts
@Catch(ThrottlerException)
export class ThrottlerExceptionFilter implements ExceptionFilter {
  catch(exception: ThrottlerException, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    // Fastify: res.status(429).send(...)
    res.status(429).json({ error: "rate_limited", message: exception.message });
  }
}
```

- **Source:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.exception.ts#L1-L14
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/src/throttler.guard.ts#L298-L310
- **Also:** https://github.com/nestjs/throttler/blob/919f9c7613d8eec5b991a1ec65630a506749d98d/README.md#L285-L288
