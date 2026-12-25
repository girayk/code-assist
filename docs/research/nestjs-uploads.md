# NestJS pack research — file uploads

2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · [V1 evidence policy](../DESIGN.md)

## NEST-UPLOAD-001 · Missing Fastify multipart dependency

The [upload guide](https://docs.nestjs.com/techniques/file-upload) documents Fastify multipart support beginning in v12.1. The [adapter][r1] attempts package loading on the registration path and throws if the plugin is unavailable. Preserve the off mode, already-requested branch and an existing multipart request decorator. A missing direct manifest dependency alone cannot prove failed package resolution.

This candidate depends on the guide for the plugin requirement. The Express tests below do not prove the Fastify failure. Keep automatic blocking pending a verified registration path and version-specific negative fixture.

## Express behavior

The [single-file interceptor][r2] merges configuration, processes the named field and delegates. [Tests][r3] cover error conversion and cleanup on pipe rejection. Treat an invalid incoming file as a request outcome.

## Proposed fixtures

Compare Express, Fastify with automatic registration, a pre-registered plugin and an unresolved custom adapter. Do not impose field names or ban Fastify uploads based on older guidance.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/nest/blob/v12.7.2/packages/platform-fastify/adapters/fastify-adapter.ts#L1225-L1247
[r2]: https://github.com/nestjs/nest/blob/v12.7.2/packages/platform-express/multer/interceptors/file.interceptor.ts#L31-L69
[r3]: https://github.com/nestjs/nest/blob/v12.7.2/packages/platform-express/test/multer/interceptors/file.interceptor.spec.ts#L33-L83
