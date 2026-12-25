# NestJS pack research — pipes

2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · [V1 evidence policy](../DESIGN.md)

## NEST-PIPE-001 · Invalid decorator argument

For a named target, `@UsePipes(...items)` rejects an entry that is neither a function nor an object exposing callable `transform`. The [decorator][r1] delegates to [validateEach][r2], which throws `InvalidDecoratorItemException` and skips unnamed contexts. See the [decorator tests][r3] and [official guide](https://docs.nestjs.com/pipes).

Resolve aliases, spreads and inherited methods. Identify the offending argument and suggest a valid pipe class or instance. The initial function check alone cannot prove the resolved value implements the contract.

## NEST-PIPE-002 · Invalid global value

`app.useGlobalPipes()` checks each non-null supplied value at [registration][r4]. The [shared assertion][r5] throws `InvalidEnhancerException` when `transform` is not callable on that value. See [global configuration tests][r6]. Pass a constructed instance when the method lives on the prototype. Keep decorator, provider token and direct registration paths distinct.

## Exceptions and fixtures

[Pipe execution][r7] feeds each transformation into the next. Tests cover [promise inputs, rejected values and transformation order][r8]. A rejected input can prevent all transforms. A transformed result need not match its original type.

Test a pipe converting a string to a number, an async pipe and a pipe that rejects invalid input. A validation error for bad input is expected behavior. Do not require every project to install ValidationPipe or a specific validation library. The [HTTP extractor test][r9] covers failures before handler invocation.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/nest/blob/v12.7.2/packages/common/decorators/core/use-pipes.decorator.ts#L35-L50
[r2]: https://github.com/nestjs/nest/blob/v12.7.2/packages/common/utils/validate-each.util.ts#L16-L32
[r3]: https://github.com/nestjs/nest/blob/v12.7.2/packages/common/test/decorators/use-pipes.decorator.spec.ts#L30-L43
[r4]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/application-config.ts#L69-L78
[r5]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/helpers/assert-enhancer.ts#L9-L31
[r6]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/application-config.spec.ts#L106-L137
[r7]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/pipes/pipes-consumer.ts#L10-L43
[r8]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/pipes/pipes-consumer.spec.ts#L24-L89
[r9]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/router/router-execution-context.spec.ts#L502-L514
