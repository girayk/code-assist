# NestJS pack research — discovery metadata

2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · [V1 evidence policy](../DESIGN.md)

## Provider and controller discovery

[DiscoveryService][r1] has distinct provider and controller queries. Tests cover [provider filtering][r2], [controller filtering][r3] and [class and method metadata][r4]. No matching metadata can legitimately yield an empty list or undefined.

## Proposed fixtures

Compare two decorators with similar display names and different keys, a method-level registration and a class-level registration. Preserve the [overwritten constructor case][r5]. Trace actual registrations instead of using a filename or class suffix. An empty discovery result alone does not establish a V1 violation.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/discovery/discovery-service.ts#L85-L158
[r2]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/discovery/discovery-service.spec.ts#L155-L196
[r3]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/discovery/discovery-service.spec.ts#L353-L376
[r4]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/discovery/discovery-service.spec.ts#L409-L476
[r5]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/discovery/discovery-service.spec.ts#L553-L581
