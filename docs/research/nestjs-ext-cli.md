# NestJS pack research — CLI and monorepo configuration

2026-12-17 · Independent integration · See the package version below · [V1 evidence policy](../DESIGN.md)

Package snapshot: [`@nestjs/cli` 12.0.15](https://github.com/nestjs/nest-cli/blob/05f04311b3bf7ad5e0f5eb497eaf39d2bbeecf7c/package.json) at commit `05f04311b3`. This is the inspected manifest version, not a claim about the installed application.

## Project selection and generation

The [CLI project utilities][r1] distinguish project selection from deciding whether to generate a test file. An explicit input can override configuration. A schematic-specific entry can override the fallback. The [tests][r2] exercise both boolean and per-schematic choices.

[Library build fixtures][r3] distinguish including library assets in an application build from a standalone library build. Determine the selected project and its own configuration before deriving any path expectation.

## V1 boundary

Generated file layouts, flat mode and optional spec generation are not runtime obligations. No mandatory filename or one-service-per-module check follows. Test two applications with different project settings and a shared library. Inspect every eligible package manifest and resolve dependencies per consuming project. Never execute the project CLI to infer its configuration.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/nest-cli/blob/05f04311b3bf7ad5e0f5eb497eaf39d2bbeecf7c/lib/utils/project-utils.ts#L9-L58
[r2]: https://github.com/nestjs/nest-cli/blob/05f04311b3bf7ad5e0f5eb497eaf39d2bbeecf7c/test/lib/utils/project-utils.spec.ts#L92-L168
[r3]: https://github.com/nestjs/nest-cli/blob/05f04311b3bf7ad5e0f5eb497eaf39d2bbeecf7c/test/e2e/library-assets.e2e-spec.ts#L52-L79
