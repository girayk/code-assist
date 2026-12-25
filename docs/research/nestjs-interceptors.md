# NestJS pack research — interceptors

2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · [V1 evidence policy](../DESIGN.md)

## NEST-INT-001 · Invalid decorator argument

For a named target, `@UseInterceptors(...items)` rejects an entry that is neither a function nor an object exposing callable `intercept`. The [decorator][r1] delegates to [validateEach][r2], which throws `InvalidDecoratorItemException` and skips unnamed contexts. See the [decorator tests][r3] and [official guide](https://docs.nestjs.com/interceptors).

Resolve aliases, spreads and inherited methods. Identify the offending argument and suggest a valid interceptor class or instance. The initial function check alone cannot prove the resolved value implements the contract.

## NEST-INT-002 · Invalid global value

`app.useGlobalInterceptors()` checks each non-null supplied value at [registration][r4]. The [shared assertion][r5] throws `InvalidEnhancerException` when `intercept` is not callable on that value. See [global configuration tests][r6]. Pass a constructed instance when the method lives on the prototype. Keep decorator, provider token and direct registration paths distinct.

## Exceptions and fixtures

The [consumer][r7] defers execution. Tests verify [subscription timing][r8] and [synchronous throws becoming error notifications][r9]. A cached result may bypass the handler. Never require a literal next.handle() call on every path.

Test a short-circuiting cache, a delegating interceptor and a factory with unknown return shape. An Observable error during a handled operation is not proof of an invalid binding.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/nest/blob/v12.7.2/packages/common/decorators/core/use-interceptors.decorator.ts#L35-L68
[r2]: https://github.com/nestjs/nest/blob/v12.7.2/packages/common/utils/validate-each.util.ts#L16-L32
[r3]: https://github.com/nestjs/nest/blob/v12.7.2/packages/common/test/decorators/use-interceptors.decorator.spec.ts#L31-L53
[r4]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/application-config.ts#L100-L109
[r5]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/helpers/assert-enhancer.ts#L9-L31
[r6]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/application-config.spec.ts#L106-L137
[r7]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/interceptors/interceptors-consumer.ts#L13-L74
[r8]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/interceptors/interceptors-consumer.spec.ts#L48-L106
[r9]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/interceptors/interceptors-consumer.spec.ts#L318-L330
