# NestJS pack research — version and migration boundaries

2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · [V1 evidence policy](../DESIGN.md)

## Version evidence

The [core package manifest][r1] declares a broad Node engine range. The [v12 migration guide](https://docs.nestjs.com/migration-guide) distinguishes application execution from CLI schematics and explains the CommonJS dependency on require(esm). For the guide reviewed on this date, the application floor is 20.19 on Node 20 and 22.12 on Node 22. Node 21 is excluded. The guide lists separate schematics floors of 22.22.3 on Node 22, 24.15 on Node 24, or 26 and later. Do not apply generator requirements to an application that only runs the framework.

CommonJS applications are supported under the documented runtime conditions. Never require an application-wide ESM conversion solely from the framework's package format. Version declarations describe possible installations. Use a resolved package version before applying release-specific checks.

## Migration examples

- [Legacy route conversion][r2] can rewrite wildcard patterns. Compare the [multiple-wildcard tests][r3]. A conversion warning alone cannot justify rejecting every legacy route.
- Check [gateway scope](nestjs-websockets.md), [Fastify multipart](nestjs-uploads.md) and [CLI project selection](nestjs-ext-cli.md) against their own versions.
- Test separate workspace applications with different runtime declarations. Overlapping ranges or unknown deployment targets remain indeterminate. No engine-wide minimum follows from one version's guide.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/package.json#L1-L38
[r2]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/legacy-route-converter.ts#L29-L91
[r3]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/router/legacy-route-converter.spec.ts#L76-L120
