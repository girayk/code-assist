# NestJS pack research — execution context and authorization metadata

2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · [V1 evidence policy](../DESIGN.md)

## Transport-specific argument roles

The [host][r1] provides different argument views. HTTP indexes request, response and next. RPC indexes data and context. WebSockets expose client, data and the final pattern argument. [Tests][r2] allow custom type strings and absent handler information. Preserve adapters such as GraphQL that derive their own execution context.

## Authorization metadata

[Reflector][r3] distinguishes combining metadata from selecting the first defined value. [Tests][r4] exercise merging, target order and undefined entries. The [authorization guide](https://docs.nestjs.com/security/authorization) illustrates a policy, but does not mandate any project role names.

Test a method-level false overriding a class-level true, missing metadata, and a guard that selects the view by context type. Do not classify every switchToHttp call in shared code as invalid. A denied request is a normal guard outcome.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/helpers/execution-context-host.ts#L34-L63
[r2]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/helpers/execution-context-host.spec.ts#L43-L108
[r3]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/services/reflector.service.ts#L202-L276
[r4]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/services/reflector.service.spec.ts#L203-L268
