# NestJS pack research — microservices and RPC

2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · [V1 evidence policy](../DESIGN.md)

## NEST-MS-001 · Message handler outside controller discovery

The [microservices guide](https://docs.nestjs.com/microservices/basics) restricts @MessagePattern to controllers. [Listener setup][r1] visits controllers while client setup also visits providers. Confirm the decorated method belongs only to a provider, then move the entry point to a registered controller. Nest can silently ignore an undiscovered handler. This is a documentation-backed check.

Resolve the effective class, inherited methods and module registrations. A service suffix proves nothing. [Pattern binding][r2] and [transport tests][r3] distinguish handlers scoped to one transport from handlers without a transport restriction. A handler absent from one server may be correct on another.

## NEST-MS-002 · RPC exception filter contract

The [RPC filter guide](https://docs.nestjs.com/microservices/exception-filters) requires catch() to return an Observable. The [implementation][r4] also handles asynchronous results and fallback behavior. [Tests][r5] cover observable and error cases. Do not claim every non-observable produces a thrown exception. Verify the effective transport and resolved result before applying the documented contract. Leave incompatible or unknown promise behavior open for version-specific verification.

## Proposed fixtures

Compare provider-only and controller registrations of the same method, a transport-specific pattern on a hybrid application and a valid RPC filter. Never apply the HTTP response contract to an RPC handler automatically. See [transport evidence](nestjs-transports.md).

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/microservices-module.ts#L76-L117
[r2]: https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/listeners-controller.ts#L73-L118
[r3]: https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/test/listeners-controller.spec.ts#L136-L192
[r4]: https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/exceptions/rpc-exceptions-handler.ts#L23-L68
[r5]: https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/test/exceptions/rpc-exceptions-handler.spec.ts#L95-L161
