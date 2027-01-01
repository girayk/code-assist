# nest-testing 12.7.2

These checks apply to @nestjs/testing 12.7.2. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include testingModule.

https://github.com/nestjs/nest/blob/v12.7.2/packages/testing/test/testing-module.spec.ts#L39-L53
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/abstract-instance-resolver.ts#L22-L35
https://github.com/nestjs/nest/blob/v12.7.2/packages/testing/testing-module.builder.ts#L92-L183
https://docs.nestjs.com/fundamentals/testing
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/instance-wrapper.ts
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/injector/instance-wrapper.ts#L597-L626

## NEST-TEST-001

A compiled test context can retrieve only static providers with get.
Use resolve for a scoped provider or supply a static test value before compilation.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/abstract-instance-resolver.ts#L26-L33

## NEST-TEST-002

createTestingModule() reads the keys of its metadata and throws a TypeError when it is null or undefined.
Pass module metadata, for example { providers: [Service] } or {} for an empty module.

https://github.com/nestjs/nest/blob/v12.7.2/packages/testing/test.ts#L11-L16

## Additional evidence for @nestjs/testing 12.6.3

Requires @nestjs/core 12.6.3.
Requires @nestjs/common 12.6.3.
Only the rules below have blocking evidence for this combination. Other findings are advisory.

### NEST-TEST-001

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/injector/abstract-instance-resolver.ts#L29-L36
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/nest-application-context.spec.ts#L760-L803

### NEST-TEST-002

https://github.com/nestjs/nest/blob/v12.6.3/packages/testing/test.ts#L11-L16
https://github.com/nestjs/nest/blob/v12.6.3/packages/common/decorators/modules/module.decorator.ts#L18-L20
