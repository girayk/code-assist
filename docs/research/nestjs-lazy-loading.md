# NestJS pack research — lazy module loading

2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · [V1 evidence policy](../DESIGN.md)

## Resolution boundaries

The [loader][r1] awaits the loader result, scans dependencies and accounts for concurrent builds. [Repeated access][r2] can return an existing module reference. [Concurrent loads][r3] can share provider creation. [Global module coverage][r4] confirms reuse in that fixture.

## Implication for dependency checks

Keep startup visibility distinct from the module reference returned by a later load. A provider loaded after startup cannot be assumed visible to an earlier constructor. Conversely, rejecting every lookup absent from the initial imports would discard legitimate lazy loading.

Test a direct reference after load, concurrent calls and a loader chosen by an unresolved condition. Reuse the core missing-dependency check when the graph is proven. No blanket ban on repeated load calls.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/lazy-module-loader/lazy-module-loader.ts#L31-L98
[r2]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/lazy-module-loader/lazy-module-loader.spec.ts#L74-L103
[r3]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/lazy-module-loader/lazy-module-loader.spec.ts#L206-L238
[r4]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/lazy-module-loader/lazy-module-loader.spec.ts#L927-L939
