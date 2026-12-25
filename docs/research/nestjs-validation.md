# NestJS pack research — validation pipes

2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · [V1 evidence policy](../DESIGN.md)

## What the pipe can validate

The [validation predicate][r1] excludes built-in metatypes and skips custom parameters unless validateCustomDecorators is enabled. Follow [option initialization][r2] and the effective [transform branch][r3]. Static TypeScript shapes alone cannot establish runtime validation.

The [whitelist tests][r4] contrast removal of extra properties with rejection when forbidNonWhitelisted is enabled. Both configurations are supported. A request rejected by the chosen policy is not a source violation. See [validation documentation](https://docs.nestjs.com/techniques/validation).

## Proposed fixtures

Use the same extra property with both settings, then compare a custom parameter with the flag on and off. Preserve projects using another validation mechanism. No V1 requirement to install this pipe, use classes everywhere or enable a particular whitelist policy follows.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/nest/blob/v12.7.2/packages/common/pipes/validation.pipe.ts#L396-L411
[r2]: https://github.com/nestjs/nest/blob/v12.7.2/packages/common/pipes/validation.pipe.ts#L110-L137
[r3]: https://github.com/nestjs/nest/blob/v12.7.2/packages/common/pipes/validation.pipe.ts#L169-L197
[r4]: https://github.com/nestjs/nest/blob/v12.7.2/packages/common/test/pipes/validation.pipe.spec.ts#L705-L728
