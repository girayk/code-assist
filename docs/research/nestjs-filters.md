# NestJS pack research — exception filters

2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · [V1 evidence policy](../DESIGN.md)

## NEST-FILTER-001 · Invalid decorator argument

For a named target, `@UseFilters(...items)` rejects an entry that is neither a function nor an object exposing callable `catch`. The [decorator][r1] delegates to [validateEach][r2], which throws `InvalidDecoratorItemException` and skips unnamed contexts. See the [decorator tests][r3] and [official guide](https://docs.nestjs.com/exception-filters).

Resolve aliases, spreads and inherited methods. Identify the offending argument and suggest a valid filter class or instance. The initial function check alone cannot prove the resolved value implements the contract.

## Exceptions and fixtures

[Global registration][r4] only warns for an invalid filter in this path. The [global configuration test][r5] and [APP_FILTER integration test][r6] confirm the application can start. Do not convert the warning to an error.

The [internal handler][r7] rejects a non-array passed directly to setCustomFilters ([test][r8]). This internal API is distinct from decorator arguments. Preserve catch-all filters and asynchronous filters ([resolution and rejection tests][r9]). Test a method inherited from a base filter and a plain invalid object.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/nest/blob/v12.7.2/packages/common/decorators/core/exception-filters.decorator.ts#L35-L64
[r2]: https://github.com/nestjs/nest/blob/v12.7.2/packages/common/utils/validate-each.util.ts#L16-L32
[r3]: https://github.com/nestjs/nest/blob/v12.7.2/packages/common/test/decorators/exception-filters.decorator.spec.ts#L33-L40
[r4]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/application-config.ts#L80-L92
[r5]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/application-config.spec.ts#L138-L155
[r6]: https://github.com/nestjs/nest/blob/v12.7.2/integration/hello-world/e2e/invalid-enhancers.spec.ts#L92-L112
[r7]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/exceptions/exceptions-handler.ts#L19-L39
[r8]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/exceptions/exceptions-handler.spec.ts#L622-L634
[r9]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/exceptions/exceptions-handler.spec.ts#L566-L587
