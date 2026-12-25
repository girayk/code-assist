# NestJS pack research — testing modules

2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · [V1 evidence policy](../DESIGN.md)

## NEST-TEST-001 · Scoped resolution is shared with the core pack

The [testing guide](https://docs.nestjs.com/fundamentals/testing) limits get() to static instances. The [testing module test][r1] checks inheritance from NestApplicationContext. The [shared resolver][r2] throws InvalidClassScopeException for request, transient or non-static trees. See [scope tests][r3]. Reuse NEST-DI-002 through 004 with the effective test graph. Do not emit a second diagnostic. Use resolve() with the intended context.

## Registration order

The [builder][r4] supplies module overrides to scanning, applies provider overrides and creates dependencies before returning a TestingModule. A test double can change visibility or scope. Do not assume the production graph or read an override as a production edit. A call made after compile cannot retroactively change that compilation.

[Test application construction][r5] differs from application initialization. The [integration fixture][r6] distinguishes rejection during compile from rejection at app.init(). A unit test may legitimately stop after compile.

## Proposed fixtures

Compare a static override of a request-scoped token with the original registration. Test a scoped get failure and a matching resolve success. Preserve the [adapter proxy and chaining behavior][r7]. Unresolved test factories require an indeterminate result.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/nest/blob/v12.7.2/packages/testing/test/testing-module.spec.ts#L39-L53
[r2]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/abstract-instance-resolver.ts#L22-L35
[r3]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/nest-application-context.spec.ts#L762-L805
[r4]: https://github.com/nestjs/nest/blob/v12.7.2/packages/testing/testing-module.builder.ts#L73-L143
[r5]: https://github.com/nestjs/nest/blob/v12.7.2/packages/testing/testing-module.ts#L72-L112
[r6]: https://github.com/nestjs/nest/blob/v12.7.2/integration/hello-world/e2e/invalid-enhancers.spec.ts#L73-L90
[r7]: https://github.com/nestjs/nest/blob/v12.7.2/packages/testing/test/testing-module.spec.ts#L143-L199
