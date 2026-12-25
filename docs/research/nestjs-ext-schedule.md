# NestJS pack research — task scheduling

2026-12-17 · Independent integration · See the package version below · [V1 evidence policy](../DESIGN.md)

Package snapshot: [`@nestjs/schedule` 12.0.4](https://github.com/nestjs/schedule/blob/7ed2e323edd7e6eb167d89b61b4e99dc14b50334/package.json) at commit `7ed2e323ed`. This is the inspected manifest version, not a claim about the installed application.

## Runtime candidates

The [orchestrator][r1] stores names separately for each job kind. Duplicate registrations in the same kind and registry throw during application initialization. Report both definitions and keep a single schedule or give distinct jobs distinct names.

| ID | Kind | Upstream rejection |
| --- | --- | --- |
| NEST-SCHED-001 | Cron | [Same name across services][r2] |
| NEST-SCHED-002 | Interval | [Duplicate interval][r3] |
| NEST-SCHED-003 | Timeout | [Duplicate timeout][r4] |

## Boundaries

Generated names are supported. Equal names across different kinds or independent application contexts do not prove a collision. The [registry][r5] also has dynamic lookup and insertion checks. Respect registration order and prior deletion before predicting a runtime conflict. The [scheduling guide](https://docs.nestjs.com/techniques/task-scheduling) requires a name when a declarative job must be accessed by name through the dynamic API.

Test two providers with the same cron name, a timeout sharing that name, an unnamed interval and two independent application roots. A name computed at runtime may remain unresolved.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/schedule/blob/7ed2e323edd7e6eb167d89b61b4e99dc14b50334/lib/scheduler.orchestrator.ts#L133-L165
[r2]: https://github.com/nestjs/schedule/blob/7ed2e323edd7e6eb167d89b61b4e99dc14b50334/tests/e2e/cron-jobs.spec.ts#L400-L425
[r3]: https://github.com/nestjs/schedule/blob/7ed2e323edd7e6eb167d89b61b4e99dc14b50334/tests/e2e/interval.spec.ts#L214-L240
[r4]: https://github.com/nestjs/schedule/blob/7ed2e323edd7e6eb167d89b61b4e99dc14b50334/tests/e2e/timeout.spec.ts#L174-L200
[r5]: https://github.com/nestjs/schedule/blob/7ed2e323edd7e6eb167d89b61b4e99dc14b50334/lib/scheduler.registry.ts#L25-L81
