# NestJS pack research — Mongoose retry behavior

2026-12-17 · Independent integration · See the package version below · [V1 evidence policy](../DESIGN.md)

Package snapshot: [`@nestjs/mongoose` 12.0.2](https://github.com/nestjs/mongoose/blob/4a5d99a9b068ec7e7d37550414783af246b21917/package.json) at commit `4a5d99a9b0`. This is the inspected manifest version, not a claim about the installed application.

## Integration behavior

Both [ordinary setup][r1] and [asynchronous setup][r2] delegate retry handling. [The operator][r3] substitutes defaults for NaN. The [upstream cases][r4] show nine attempts and a 3000 ms delay for the respective NaN inputs, and continued attempts for Infinity.

These are accepted fallback behaviors, not proof of a forbidden configuration. Never evaluate environment expressions to reproduce them. Retry count is unrelated to duplicate query detection.

## Proposed fixtures

Contrast an explicit attempt limit, an unresolvable configuration option and an async provider. Keep tolerated values out of the blocking inventory unless version-specific evidence changes.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/mongoose/blob/4a5d99a9b068ec7e7d37550414783af246b21917/lib/mongoose-core.module.ts#L71-L95
[r2]: https://github.com/nestjs/mongoose/blob/4a5d99a9b068ec7e7d37550414783af246b21917/lib/mongoose-core.module.ts#L130-L155
[r3]: https://github.com/nestjs/mongoose/blob/4a5d99a9b068ec7e7d37550414783af246b21917/lib/common/mongoose.utils.ts#L32-L62
[r4]: https://github.com/nestjs/mongoose/blob/4a5d99a9b068ec7e7d37550414783af246b21917/tests/e2e/handle-retry.spec.ts#L22-L80

## Adapter navigation on 2026-12-17

The [module](https://github.com/nestjs/mongoose/blob/4a5d99a9b068ec7e7d37550414783af246b21917/lib/mongoose.module.ts) supplies feature inputs to the [provider factory](https://github.com/nestjs/mongoose/blob/4a5d99a9b068ec7e7d37550414783af246b21917/lib/mongoose.providers.ts). The [injection decorator](https://github.com/nestjs/mongoose/blob/4a5d99a9b068ec7e7d37550414783af246b21917/lib/common/mongoose.decorators.ts) delegates to the [token helper](https://github.com/nestjs/mongoose/blob/4a5d99a9b068ec7e7d37550414783af246b21917/lib/common/mongoose.utils.ts). Omission differs from an explicit connection name, including the literal default. The [pack](https://github.com/girayk/code-assist-packs/blob/main/npm/@nestjs/mongoose/v12/pack.json) uses its own release and selector origins. [Synthetic tests](../../tests/sites.test.cjs) cover cross-file helper keys, a second model, another channel, defaults, dynamic inputs and redaction. No database connection was made. A candidate links matching inputs only. Token collisions, asynchronous registration and actual consumer module visibility remain open. Avoid deriving placement or query policy from a match.
