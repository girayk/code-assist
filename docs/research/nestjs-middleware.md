# NestJS pack research — middleware

2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · [V1 evidence policy](../DESIGN.md)

## Candidates

| ID | Evidence | Trigger and correction |
| --- | --- | --- |
| NEST-MW-001 | [Predicate][r1] · [Builder regression][r2] | A truthy entry reaching the module middleware filter is not a function. Nest throws `InvalidMiddlewareConfigurationException`. Pass the class or function instead of an instance, namespace object or still-nested array. |
| NEST-MW-002 | [Binding][r3] · [Test][r4] | When the bound instance lacks `use` (undefined), Nest throws `InvalidMiddlewareException`. Supply the method or register functional middleware. |
| NEST-MW-003 | [Official middleware guide](https://docs.nestjs.com/middleware) | Middleware must finish the response or call `next()`. Report a proven normal path that does neither. Delegate or finish the response on that path. |

## Registration and flow

Trace `configure(consumer)` through `apply()`, exclusions and `forRoutes()`. Do not apply the builder predicate indiscriminately to native adapter calls. The [mapping code][r5] skips falsy entries and wraps functions. Inspect inherited methods before rejecting a class. A bound middleware and a controller can share the same path.

Exclusions depend on version and pattern matching. See [default version coverage][r6] and [extractor failure][r7]. Filter classes attached to middleware generate a [warning][r8], insufficient for a V1 block.

## Proposed fixtures

- Reject an instance passed to the module builder. Accept its class with a valid use method and a plain function.
- Accept a branch that responds early and another that calls next. Reject an empty function that simply returns on every path.
- Report indeterminate control flow when an opaque helper receives the response and callback. Do not infer failure from a missing literal next call.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/middleware/utils.ts#L283-L293
[r2]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/middleware/builder.spec.ts#L87-L106
[r3]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/middleware/middleware-module.ts#L264-L276
[r4]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/middleware/middleware-module.spec.ts#L155-L188
[r5]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/middleware/utils.ts#L283-L325
[r6]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/middleware/builder.spec.ts#L550-L595
[r7]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/middleware/utils.spec.ts#L840-L876
[r8]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/middleware/middleware-module.spec.ts#L502-L530
