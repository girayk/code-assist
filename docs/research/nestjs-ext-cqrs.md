# NestJS pack research — CQRS handlers

2026-12-17 · Independent integration · See the package version below · [V1 evidence policy](../DESIGN.md)

Package snapshot: [`@nestjs/cqrs` 12.1.3](https://github.com/nestjs/cqrs/blob/8e6440476991bd5bf3911b29e8e00f11e5dda812/package.json) at commit `8e64404769`. This is the inspected manifest version, not a claim about the installed application.

## Documented contracts

- **NEST-CQRS-001.** A command handler must provide execute. The [static command binding][r1] throws InvalidCommandHandlerException for a missing method. See the [command walkthrough and related events][r2].
- **NEST-CQRS-002.** A query handler must provide execute and fulfill its declared result. The [query binding][r3] checks method presence. The [query tests][r4] demonstrate results. No general runtime type check follows from these tests.

The [CQRS guide](https://docs.nestjs.com/recipes/cqrs) supplies the contracts. The linked integration tests are positive cases only. Before diagnosing a missing handler, resolve scanner registration, inherited methods, dynamic modules and test overrides. The bus may throw when nothing is registered, but a missing local file cannot prove that.

## Other behaviors

Preserve command, query, event and saga roles. A saga can dispatch a command without calling its handler directly. [Aggregate tests][r5] distinguish a rejected publication promise from a synchronous throw. Do not mandate automatic commits or a controller-service-repository chain. Test a bound inherited method, an empty static handler and a dynamic handler with unresolved type information.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/cqrs/blob/8e6440476991bd5bf3911b29e8e00f11e5dda812/src/command-bus.ts#L107-L142
[r2]: https://github.com/nestjs/cqrs/blob/8e6440476991bd5bf3911b29e8e00f11e5dda812/test/e2e/basic-flows.spec.ts#L51-L102
[r3]: https://github.com/nestjs/cqrs/blob/8e6440476991bd5bf3911b29e8e00f11e5dda812/src/query-bus.ts#L106-L145
[r4]: https://github.com/nestjs/cqrs/blob/8e6440476991bd5bf3911b29e8e00f11e5dda812/test/e2e/basic-flows.spec.ts#L104-L125
[r5]: https://github.com/nestjs/cqrs/blob/8e6440476991bd5bf3911b29e8e00f11e5dda812/src/aggregate-root.spec.ts#L154-L185
