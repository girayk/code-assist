# NestJS pack research — WebSocket gateways

2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · [V1 evidence policy](../DESIGN.md)

## NEST-WS-001 · Gateway registration

The [gateway guide](https://docs.nestjs.com/websockets/gateways) requires registration as a provider for Nest to instantiate a gateway. The [socket module][r1] scans module providers for gateway metadata. The [adapter tests][r2] cover connection order and default adapter initialization.

Use the reachable provider graph, including dynamic modules, before reporting an intended gateway missing from the application. A library export alone is insufficient evidence. This is a documented discovery condition, not a thrown error.

## NEST-WS-002 · Invalid effective socket port

The [decorator overload][r3] distinguishes options from the port. The [controller][r4] applies Number.isInteger and raises InvalidSocketPortException. [Tests][r5] cover string metadata, NaN, fractions and defaults.

Reject a proven non-integer port. Preserve zero, omitted ports and options-only calls. This check alone does not establish a permitted port range. A runtime configuration expression stays indeterminate.

## Scope and shutdown

Nest v12 supports connection-scoped gateway providers. Do not enforce an older singleton-only rule. Compare the [scope guide](https://docs.nestjs.com/fundamentals/injection-scopes) with [Socket.IO and ws cases][r6]. Exercise separate connections and repeated messages. The [shutdown tests][r7] also accept custom adapters without dispose().

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/nest/blob/v12.7.2/packages/websockets/socket-module.ts#L86-L121
[r2]: https://github.com/nestjs/nest/blob/v12.7.2/packages/websockets/test/socket-module.spec.ts#L63-L97
[r3]: https://github.com/nestjs/nest/blob/v12.7.2/packages/websockets/decorators/socket-gateway.decorator.ts#L23-L40
[r4]: https://github.com/nestjs/nest/blob/v12.7.2/packages/websockets/web-sockets-controller.ts#L116-L126
[r5]: https://github.com/nestjs/nest/blob/v12.7.2/packages/websockets/test/web-sockets-controller.spec.ts#L98-L152
[r6]: https://github.com/nestjs/nest/blob/v12.7.2/integration/websockets/e2e/scoped-connection-hook-error.spec.ts#L138-L207
[r7]: https://github.com/nestjs/nest/blob/v12.7.2/packages/websockets/test/socket-module.spec.ts#L98-L153
