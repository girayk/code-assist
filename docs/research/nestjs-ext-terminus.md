# NestJS pack research — health check units

2026-12-17 · Independent integration · See the package version below · [V1 evidence policy](../DESIGN.md)

Package snapshot: [`@nestjs/terminus` 12.2.1](https://github.com/nestjs/terminus/blob/b89a846027d47685a10623098e35865cfc5daebc/package.json) at commit `b89a846027`. This is the inspected manifest version, not a claim about the installed application.

## Runtime candidates

| ID | Predicate | Fixture |
| --- | --- | --- |
| NEST-HEALTH-001 | A duration entering toMs has invalid syntax or an unknown duration unit. | Compare a number, `2s` and a malformed unit. |
| NEST-HEALTH-002 | A size entering toBytes has invalid syntax or an unknown size unit. | Compare a number, `1.5mb` and a duration used as a size. |

The [unit tables][r1] distinguish durations (ms, s, m, h, d, w) from sizes (kb, mb, gb, tb). The [parsers][r2] pass numeric values through and require a supported lowercase unit on strings. See [duration tests][r3] and [size tests][r4].

Only apply the predicate on a traced path to these conversions. Do not assign this grammar to every Nest timeout. An unhealthy external dependency is not a static application violation.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/terminus/blob/b89a846027d47685a10623098e35865cfc5daebc/lib/utils/units.ts#L1-L24
[r2]: https://github.com/nestjs/terminus/blob/b89a846027d47685a10623098e35865cfc5daebc/lib/utils/units.ts#L32-L68
[r3]: https://github.com/nestjs/terminus/blob/b89a846027d47685a10623098e35865cfc5daebc/lib/utils/units.spec.ts#L10-L45
[r4]: https://github.com/nestjs/terminus/blob/b89a846027d47685a10623098e35865cfc5daebc/lib/utils/units.spec.ts#L46-L71
