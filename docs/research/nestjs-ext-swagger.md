# NestJS pack research — OpenAPI and Swagger

2026-12-17 · Independent integration · See the package version below · [V1 evidence policy](../DESIGN.md)

Package snapshot: [`@nestjs/swagger` 12.1.3](https://github.com/nestjs/swagger/blob/37db774e171896d77b61c85e3c8218648a5e835d/package.json) at commit `37db774e17`. This is the inspected manifest version, not a claim about the installed application.

## Runtime candidates

- **NEST-OAS-001.** [ApiExtension][r1] rejects a string key without the exact lowercase prefix `x-`. [Tests][r2] cover the prefix. Suggest a prefixed key and preserve existing valid extensions. This predicate alone does not reject the bare prefix.
- **NEST-OAS-002.** In [non-built-in reference creation][r3], undefined effective type metadata triggers an error. The [nested DTO fixture][r4] supplies a lazy resolver returning undefined. Report the owning DTO and property, then fix the reference or defer it until the class exists. Despite the exception wording, undefined metadata alone does not prove a circular dependency.

## Exceptions and fixtures

Do not reuse the DI cycle detector for schema references. A valid recursive schema may resolve correctly. Preserve [enum metadata][r5]. The [CLI plugin](https://docs.nestjs.com/openapi/cli-plugin) can generate schema information. Check the build configuration before concluding metadata is absent. No endpoint description or naming convention follows from these checks.

Compare an invalid extension, a valid prefixed extension, an undefined nested type and an equivalent resolvable lazy type. Treat incomplete plugin configuration as unknown.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/swagger/blob/37db774e171896d77b61c85e3c8218648a5e835d/lib/decorators/api-extension.decorator.ts#L16-L33
[r2]: https://github.com/nestjs/swagger/blob/37db774e171896d77b61c85e3c8218648a5e835d/test/decorators/api-extension.decorator.spec.ts#L175-L202
[r3]: https://github.com/nestjs/swagger/blob/37db774e171896d77b61c85e3c8218648a5e835d/lib/services/schema-object-factory.ts#L727-L747
[r4]: https://github.com/nestjs/swagger/blob/37db774e171896d77b61c85e3c8218648a5e835d/test/services/schema-object-factory.spec.ts#L3212-L3263
[r5]: https://github.com/nestjs/swagger/blob/37db774e171896d77b61c85e3c8218648a5e835d/test/services/schema-object-factory.spec.ts#L3133-L3181
