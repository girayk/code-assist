# NestJS pack research — guards

2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · [V1 evidence policy](../DESIGN.md)

## NEST-GUARD-001 · Invalid decorator argument

For a named target, `@UseGuards(...items)` rejects an entry that is neither a function nor an object exposing callable `canActivate`. The [decorator][r1] delegates to [validateEach][r2], which throws `InvalidDecoratorItemException` and skips unnamed contexts. See the [decorator tests][r3] and [official guide](https://docs.nestjs.com/guards).

Resolve aliases, spreads and inherited methods. Identify the offending argument and suggest a valid guard class or instance. The initial function check alone cannot prove the resolved value implements the contract.

## NEST-GUARD-002 · Invalid global value

`app.useGlobalGuards()` checks each non-null supplied value at [registration][r4]. The [shared assertion][r5] throws `InvalidEnhancerException` when `canActivate` is not callable on that value. See [global configuration tests][r6]. Pass a constructed instance when the method lives on the prototype. Keep decorator, provider token and direct registration paths distinct.

## Exceptions and fixtures

[A real application fixture][r7] passes an abstract token to the decorator. Registration under useClass does not rescue the missing guard method on the object that reaches this binding. The [global guard case][r8] rejects a bare class with only an instance method. A [static callable][r9] can satisfy the runtime check.

[Guard execution][r10] consumes asynchronous results. Preserve [foreign Observables and async Observable results][r11]. A false result triggers [ordinary HTTP denial][r12], not a code violation. Test a deliberately denying guard and an inherited method.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/nest/blob/v12.7.2/packages/common/decorators/core/use-guards.decorator.ts#L35-L55
[r2]: https://github.com/nestjs/nest/blob/v12.7.2/packages/common/utils/validate-each.util.ts#L16-L32
[r3]: https://github.com/nestjs/nest/blob/v12.7.2/packages/common/test/decorators/use-guards.decorator.spec.ts#L39-L61
[r4]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/application-config.ts#L114-L123
[r5]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/helpers/assert-enhancer.ts#L9-L31
[r6]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/application-config.spec.ts#L106-L137
[r7]: https://github.com/nestjs/nest/blob/v12.7.2/integration/hello-world/e2e/invalid-enhancers.spec.ts#L19-L81
[r8]: https://github.com/nestjs/nest/blob/v12.7.2/integration/hello-world/e2e/invalid-enhancers.spec.ts#L114-L123
[r9]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/helpers/assert-enhancer.spec.ts#L20-L37
[r10]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/guards/guards-consumer.ts#L12-L63
[r11]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/guards/guards-consumer.spec.ts#L48-L88
[r12]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/router-execution-context.ts#L528-L542
