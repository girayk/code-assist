# NestJS pack research — application lifecycle

2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · [V1 evidence policy](../DESIGN.md)

## What Nest actually runs

The [HTTP initialization path][r1] registers modules and routes before module initialization, then router hooks and application bootstrap. In an [application context][r2] initialization also awaits module initialization before bootstrap. On [close][r3], the destroy hook precedes before-shutdown, disposal and application shutdown. See the [ordered integration fixture][r4].

## V1 boundary

The [lifecycle guide](https://docs.nestjs.com/fundamentals/lifecycle-events) explains that application hooks do not run on request-scoped classes. Nest tests the [actual hook method and dependency tree][r5]. Do not require an explicit TypeScript interface or block an unused method solely for its name. Predicting the author's reliance on a hook would require more evidence.

- A rejected hook can stop initialization. The [gateway startup tests][r6] cover both completion and failure. A potential throw in application code is not a forbidden Nest API.
- Explicit close and signal-triggered shutdown differ. The [signal suite][r7] covers absent subscriptions and signal selection. Never mandate enableShutdownHooks for every application.
- No independent blocking candidate in this pass. Use lifecycle facts to evaluate the timing rules in the HTTP adapter review.

## Proposed fixtures

Record startup and teardown order, initialize twice, close explicitly without signal hooks, and exercise an indirect request-scoped dependency. Use [initialization idempotence][r8] as the positive control.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/nest-application.ts#L203-L227
[r2]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/nest-application-context.ts#L257-L276
[r3]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/nest-application-context.ts#L305-L324
[r4]: https://github.com/nestjs/nest/blob/v12.7.2/integration/hooks/e2e/lifecycle-hook-order.spec.ts#L25-L51
[r5]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/hooks/on-module-init.hook.ts#L10-L61
[r6]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/nest-application.spec.ts#L246-L288
[r7]: https://github.com/nestjs/nest/blob/v12.7.2/integration/hooks/e2e/enable-shutdown-hook.spec.ts#L11-L80
[r8]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/nest-application.spec.ts#L208-L245
