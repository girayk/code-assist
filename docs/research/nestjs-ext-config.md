# NestJS pack research — configuration validation

2026-12-17 · Independent integration · See the package version below · [V1 evidence policy](../DESIGN.md)

Package snapshot: [`@nestjs/config` 12.1.1](https://github.com/nestjs/config/blob/1800f52c537aa74c7c3ae1fd5b32dce88aed2152/package.json) at commit `1800f52c53`. This is the inspected manifest version, not a claim about the installed application.

## NEST-CONFIG-001 · Competing validation options

[ConfigModule.forRoot][r1] rejects simultaneous truthy validate and validationSchema options. The [upstream regression][r2] confirms that setting ignoreEnvFile does not bypass the check. Pick the intended validation mechanism and remove the other. Resolve object spreads and final overrides before evaluating the condition.

The [validation branch][r3] handles user validators and schema results. [Schema tests][r4] cover issues, asynchronous validation and nested paths. A missing deployment variable is not proof of an invalid source change.

## Fixtures

Reject a literal validator plus schema. Accept either one alone. Treat an unresolved spread as indeterminate. Inspect the option structure only. Never load environment files, query runtime variables or execute validator code.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/config/blob/1800f52c537aa74c7c3ae1fd5b32dce88aed2152/lib/config.module.ts#L256-L277
[r2]: https://github.com/nestjs/config/blob/1800f52c537aa74c7c3ae1fd5b32dce88aed2152/tests/e2e/validate-function.spec.ts#L91-L105
[r3]: https://github.com/nestjs/config/blob/1800f52c537aa74c7c3ae1fd5b32dce88aed2152/lib/config.module.ts#L353-L380
[r4]: https://github.com/nestjs/config/blob/1800f52c537aa74c7c3ae1fd5b32dce88aed2152/tests/e2e/validation-standard-schema.spec.ts#L36-L118
