# NestJS pack research — Sequelize connection lifecycle

2026-12-17 · Independent integration · See the package version below · [V1 evidence policy](../DESIGN.md)

Package snapshot: [`@nestjs/sequelize` 12.0.1](https://github.com/nestjs/sequelize/blob/01504788c1b6257d3feef4b788e9c978f6bba9c4/package.json) at commit `01504788c1`. This is the inspected manifest version, not a claim about the installed application.

## Integration behavior

In the [connection factory][r1], autoLoadModels controls whether Nest looks up models for the connection token, authenticates and conditionally synchronizes. Without it this branch returns the new instance early. When an attempt fails, the integration tries to close the discarded instance and propagates the original error into retry handling.

[Retry tests][r2] exercise failed authentication, failed sync, a failing close and a later successful connection. A transient failure is not evidence of invalid source. No new blocking candidate here.

## Proposed fixtures

Compare named and default connections, synchronization disabled and model auto-loading disabled. Do not demand a manual sync or close for each framework-managed attempt. Keep data access placement out of the integration pack.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/sequelize/blob/01504788c1b6257d3feef4b788e9c978f6bba9c4/lib/sequelize-core.module.ts#L163-L195
[r2]: https://github.com/nestjs/sequelize/blob/01504788c1b6257d3feef4b788e9c978f6bba9c4/tests/unit/sequelize-core-retry.spec.ts#L32-L104

## Adapter navigation on 2026-12-17

The [module](https://github.com/nestjs/sequelize/blob/01504788c1b6257d3feef4b788e9c978f6bba9c4/lib/sequelize.module.ts) supplies feature inputs to the [provider factory](https://github.com/nestjs/sequelize/blob/01504788c1b6257d3feef4b788e9c978f6bba9c4/lib/sequelize.providers.ts). The [injection decorator](https://github.com/nestjs/sequelize/blob/01504788c1b6257d3feef4b788e9c978f6bba9c4/lib/common/sequelize.decorators.ts) delegates to the [token helper](https://github.com/nestjs/sequelize/blob/01504788c1b6257d3feef4b788e9c978f6bba9c4/lib/common/sequelize.utils.ts). The omitted connection uses the [default name](https://github.com/nestjs/sequelize/blob/01504788c1b6257d3feef4b788e9c978f6bba9c4/lib/sequelize.constants.ts). The [pack](https://github.com/girayk/code-assist-packs/blob/main/npm/@nestjs/sequelize/v12/pack.json) uses its own release and selector origins. [Synthetic tests](../../tests/sites.test.cjs) cover cross-file helper keys, a second model, another channel, defaults, dynamic inputs and redaction. No database connection was made. A candidate links matching inputs only. Token collisions, asynchronous registration and actual consumer module visibility remain open. Avoid deriving placement or query policy from a match.
