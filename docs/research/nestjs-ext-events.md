# NestJS pack research — event listeners

2026-12-17 · Independent integration · See the package version below · [V1 evidence policy](../DESIGN.md)

Package snapshot: [`@nestjs/event-emitter` 12.0.3](https://github.com/nestjs/event-emitter/blob/0da6eeabe239abfdf2724034b543857ad4027ff2/package.json) at commit `0da6eeabe2`. This is the inspected manifest version, not a claim about the installed application.

## Discovery and priorities

The [loader][r1] recognizes request-scoped dependency trees. Its [context handling][r2] can reuse an existing context when configured. Do not enforce a singleton-only listener rule.

The [priority logic][r3] and [ordering tests][r4] preserve discovery order on ordinary ties and reverse discovery order for prepended ties. Non-numeric values and NaN fall back to the default here. A direct listener or wildcard subscription cannot be ordered by looking only at the decorator priority.

## V1 boundary

[Rejection and async tests][r5] show that an earlier rejection need not prevent the next listener from running. A listener's rejection does not by itself justify blocking registration. No hard rule based solely on priority was established. See the [official event guide](https://docs.nestjs.com/application/events).

Test a request-scoped listener, tied priorities, a prepended listener, and a rejected higher-priority callback. Record the observed execution order separately from intended business semantics.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/event-emitter/blob/0da6eeabe239abfdf2724034b543857ad4027ff2/lib/event-subscribers.loader.ts#L65-L124
[r2]: https://github.com/nestjs/event-emitter/blob/0da6eeabe239abfdf2724034b543857ad4027ff2/lib/event-subscribers.loader.ts#L195-L234
[r3]: https://github.com/nestjs/event-emitter/blob/0da6eeabe239abfdf2724034b543857ad4027ff2/lib/event-subscribers.loader.ts#L139-L188
[r4]: https://github.com/nestjs/event-emitter/blob/0da6eeabe239abfdf2724034b543857ad4027ff2/tests/e2e/priority.spec.ts#L159-L220
[r5]: https://github.com/nestjs/event-emitter/blob/0da6eeabe239abfdf2724034b543857ad4027ff2/tests/e2e/priority.spec.ts#L222-L242
