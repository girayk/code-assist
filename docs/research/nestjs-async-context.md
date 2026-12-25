# NestJS pack research — asynchronous context propagation

2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · [V1 evidence policy](../DESIGN.md)

## Valid Store Access

The [guards fixture][r1] exercises storage access across guards. [Interceptor execution][r2] is lazy. An [AsyncLocalStorage fixture][r3] establishes a value around next.handle() and reads it in the handler.

## V1 boundary

Binding context in an interceptor cannot be rejected solely because an alternative example uses middleware. A callback may run after its syntactic caller returns. Do not infer a missing value from the absence of a local assignment.

Compare two isolated request contexts and deferred Observable subscription. Report unknown callback behavior when the execution boundary is unresolved. No universal storage placement or singleton restriction follows.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/guards/guards-consumer.spec.ts#L88-L117
[r2]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/interceptors/interceptors-consumer.ts#L13-L74
[r3]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/interceptors/interceptors-consumer.spec.ts#L106-L131
