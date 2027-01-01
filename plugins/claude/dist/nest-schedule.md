# nest-schedule 12.0.4

These checks apply to @nestjs/schedule 12.0.4. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include schedule.

https://github.com/nestjs/schedule/blob/7ed2e323edd7e6eb167d89b61b4e99dc14b50334/lib/scheduler.orchestrator.ts#L133-L165
https://github.com/nestjs/schedule/blob/7ed2e323edd7e6eb167d89b61b4e99dc14b50334/tests/e2e/cron-jobs.spec.ts#L400-L425
https://github.com/nestjs/schedule/blob/7ed2e323edd7e6eb167d89b61b4e99dc14b50334/tests/e2e/interval.spec.ts#L214-L240
https://github.com/nestjs/schedule/blob/7ed2e323edd7e6eb167d89b61b4e99dc14b50334/tests/e2e/timeout.spec.ts#L174-L200
https://github.com/nestjs/schedule/blob/7ed2e323edd7e6eb167d89b61b4e99dc14b50334/lib/schedule.module.ts
https://github.com/nestjs/schedule/blob/7ed2e323edd7e6eb167d89b61b4e99dc14b50334/lib/schedule.explorer.ts
https://github.com/nestjs/schedule/blob/7ed2e323edd7e6eb167d89b61b4e99dc14b50334/lib/decorators/interval.decorator.ts
https://github.com/nestjs/schedule/blob/7ed2e323edd7e6eb167d89b61b4e99dc14b50334/lib/decorators/timeout.decorator.ts
https://github.com/nestjs/schedule/blob/7ed2e323edd7e6eb167d89b61b4e99dc14b50334/lib/decorators/cron.decorator.ts
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/nest-application-context.ts#L526-L545
## NEST-SCHED-001

Two active @Cron jobs with the same name stop the startup with "Cron Job with the given name (...) already exists".
Rename one of the Cron jobs or register it only once.

https://github.com/nestjs/schedule/blob/3c29c582c4ce17a080d0e9451f64a91c4ccb7cc1/lib/scheduler.orchestrator.ts#L133-L165
https://github.com/nestjs/schedule/blob/3c29c582c4ce17a080d0e9451f64a91c4ccb7cc1/tests/e2e/cron-jobs.spec.ts#L400-L425

## NEST-SCHED-002

Two active @Interval jobs with the same name stop the startup with "Interval with the given name (...) already exists".
Rename one of the Interval jobs or register it only once.

https://github.com/nestjs/schedule/blob/3c29c582c4ce17a080d0e9451f64a91c4ccb7cc1/lib/scheduler.orchestrator.ts#L133-L165
https://github.com/nestjs/schedule/blob/3c29c582c4ce17a080d0e9451f64a91c4ccb7cc1/tests/e2e/interval.spec.ts#L214-L240

## NEST-SCHED-003

Two active @Timeout jobs with the same name stop the startup with "Timeout with the given name (...) already exists".
Rename one of the Timeout jobs or register it only once.

https://github.com/nestjs/schedule/blob/3c29c582c4ce17a080d0e9451f64a91c4ccb7cc1/lib/scheduler.orchestrator.ts#L133-L165
https://github.com/nestjs/schedule/blob/3c29c582c4ce17a080d0e9451f64a91c4ccb7cc1/tests/e2e/timeout.spec.ts#L174-L200
