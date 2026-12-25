# NestJS pack research — logger overrides

2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · [V1 evidence policy](../DESIGN.md)

## Pending evidence

[Logger.overrideLogger][r1] distinguishes arrays, objects and disabled logging. Its object branch throws for an instance of a Logger subclass whose constructor is not Logger. The branch concerns the supplied override instance. The presence of a class declaration alone is insufficient.

The [logger guide](https://docs.nestjs.com/techniques/logger) and [ConsoleLogger tests][r2] illustrate a supported extension. They do not provide a negative test of the rejected override. Do not promote this observation to a V1 block until a matching negative test or explicit documented prohibition is verified.

## Proposed fixtures

Compare a ConsoleLogger subclass, a plain Logger instance, an override receiving a Logger subclass and logging disabled. Preserve custom providers implementing the required interface. Avoid reading actual log payloads.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/nest/blob/v12.7.2/packages/common/services/logger.service.ts#L299-L313
[r2]: https://github.com/nestjs/nest/blob/v12.7.2/packages/common/test/services/logger.service.spec.ts#L965-L1018
