# NestJS pack research — BullMQ queues

2026-12-17 · Independent integration · See the package version below · [V1 evidence policy](../DESIGN.md)

Package snapshot: [`@nestjs/bullmq` 12.0.2](https://github.com/nestjs/bull/blob/47f6f5a380737bb61753d4754b9235117159385b/packages/bullmq/package.json) at commit `47f6f5a380`. This is the inspected manifest version, not a claim about the installed application.

## Discovery requirements

- **NEST-QUEUE-001.** A processor provider must extend WorkerHost and implement process. The [explorer][r1] rejects an unrelated instance with InvalidProcessorClassError. Check inheritance, including inherited process implementations.
- **NEST-QUEUE-002.** A queue event listener must extend QueueEventsHost. See the [listener check][r2]. Keep queue-level listeners distinct from worker events on a processor.

The [queues guide](https://docs.nestjs.com/techniques/queues) supplies both requirements. The [working fixture][r3] demonstrates the two roles. Do not apply these contracts to legacy Bull decorators.

## NEST-QUEUE-003 · Access before registration

The getters for [worker][r4] and [queueEvents][r5] throw before initialization. With manual registration the [forRoot test][r6] and [async variant][r7] contrast access before and after BullRegistrar.register(). Check the actual instance and sequence. Do not mandate a manual call in automatic mode.

Compare a valid class, a structurally similar object without the required base class, an inherited process implementation and manual registration performed by a bootstrap helper.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/bull/blob/47f6f5a380737bb61753d4754b9235117159385b/packages/bullmq/lib/bull.explorer.ts#L92-L125
[r2]: https://github.com/nestjs/bull/blob/47f6f5a380737bb61753d4754b9235117159385b/packages/bullmq/lib/bull.explorer.ts#L292-L322
[r3]: https://github.com/nestjs/bull/blob/47f6f5a380737bb61753d4754b9235117159385b/packages/bullmq/e2e/module.e2e-spec.ts#L644-L681
[r4]: https://github.com/nestjs/bull/blob/47f6f5a380737bb61753d4754b9235117159385b/packages/bullmq/lib/hosts/worker-host.class.ts#L3-L16
[r5]: https://github.com/nestjs/bull/blob/47f6f5a380737bb61753d4754b9235117159385b/packages/bullmq/lib/hosts/queue-events-host.class.ts#L4-L20
[r6]: https://github.com/nestjs/bull/blob/47f6f5a380737bb61753d4754b9235117159385b/packages/bullmq/e2e/module.e2e-spec.ts#L700-L766
[r7]: https://github.com/nestjs/bull/blob/47f6f5a380737bb61753d4754b9235117159385b/packages/bullmq/e2e/module.e2e-spec.ts#L769-L833
