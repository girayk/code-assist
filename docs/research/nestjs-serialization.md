# NestJS pack research — response serialization

2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · [V1 evidence policy](../DESIGN.md)

## Evidence and exceptions

[ClassSerializerInterceptor][r1] passes streams, StreamableFile and non-objects through. Arrays are transformed element by element. An explicit type can enable plain-to-instance conversion before serialization. Compare [plain object and instance tests][r2] and [file handling][r3].

The [serialization guide](https://docs.nestjs.com/techniques/serialization) distinguishes class instances from plain objects. A universal ban on returning an object literal would reject supported configurations. Establish the active interceptor, configured type and actual returned value before considering missing transformation metadata.

## Proposed fixtures

Use a plain object with an explicit target type, an instance of that type, an array containing both, a stream and an unresolved response helper. Check the [mixed-array regression][r4]. No general blocking rule follows from object syntax.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/nest/blob/v12.7.2/packages/common/serializer/class-serializer.interceptor.ts#L106-L139
[r2]: https://github.com/nestjs/nest/blob/v12.7.2/packages/common/test/serializer/class-serializer.interceptor.spec.ts#L473-L535
[r3]: https://github.com/nestjs/nest/blob/v12.7.2/packages/common/test/serializer/class-serializer.interceptor.spec.ts#L398-L418
[r4]: https://github.com/nestjs/nest/blob/v12.7.2/packages/common/test/serializer/class-serializer.interceptor.spec.ts#L629-L660
