# nest-bullmq 12.0.2 — queues-and-producers

Official best practices for @nestjs/bullmq (queues-and-producers). Read the linked upstream sources before implementing this area.

## NEST-BULLMQ-BP-007 — Add jobs with a stable job name and JSON-serializable data

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** must
- **When:** A producer adds work with queue.add(), or the payload is a class instance, a Date or a value with a circular reference.
- **Guidance:** Inject the queue with `@InjectQueue(<queueName>)` and type it as BullMQ's `Queue`; the provider factory returns a real `new Queue(name, options)`, so every BullMQ method including `add()` is available. `add(name, data, opts)` takes the job name first and the payload second. The payload is written to Redis, so it must be serializable: dates come back as strings, class instances lose their prototype and behaviour, and circular references make the add fail. The name is the contract between producer and consumer — the processor receives it as `job.name` and routes on it — so keep it a shared constant and never derive it from a value that changes between releases. Pass ids rather than snapshots: a worker that re-reads the row it needs always sees current data.
- **Avoid:** queue.add({ fileId }) with no job name, or queue.add('send', new UserEntity(row)) with a live entity instance.
- **Prefer:** queue.add(JOB.TRANSCODE, { fileId }) where JOB.TRANSCODE is a shared constant and the payload holds ids and primitives.
- **Checklist:**
  - Every `add()` call passes a job name from a shared constant.
  - Payloads contain only JSON values: ids, strings, numbers and plain objects.
  - Producers inject the queue with `@InjectQueue(<same name>)`.
  - Job names are covered by a test so a rename cannot go unnoticed.

```ts
export const JOB = { TRANSCODE: 'transcode' } as const;

@Injectable()
export class AudioService {
  constructor(@InjectQueue('audio') private readonly queue: Queue) {}

  async enqueue(fileId: string) {
    await this.queue.add(JOB.TRANSCODE, { fileId, requestedAt: Date.now() });
  }
}
```

- **Source:** https://docs.nestjs.com/llms-full.txt#queues
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.providers.ts#L201-L212
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/e2e/module.e2e-spec.ts#L686-L691
- **Also:** https://docs.nestjs.com/techniques/queues

## NEST-BULLMQ-BP-008 — Give every job an explicit retry policy with attempts and backoff

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** should
- **When:** A job can fail transiently, or you assume the framework retries a failed job for you.
- **Guidance:** Nothing retries by default: `attempts` defaults to 1, so the first throw moves the job straight to the failed set. Set `attempts` and a `backoff` strategy per job in the third argument of `add()`, or in the shared configuration's `defaultJobOptions` so every queue created from that configuration inherits them (the shared object is spread into each queue's options before the queue is constructed). `backoff` is either a number of milliseconds or a `{ type, delay }` object; exponential backoff keeps a struggling downstream from being hit by every worker at once. A retry runs `process()` again from the start, so a side effect such as a charge needs an idempotency key. Retries are per job, so a job with a user-visible deadline should carry its own smaller `attempts` rather than inheriting a long one.
- **Avoid:** queue.add('charge', data) with no options and no defaultJobOptions in forRoot, expecting three retries.
- **Prefer:** queue.add('charge', data, { attempts: 5, backoff: { type: 'exponential', delay: 1000 } }) plus the same pair in defaultJobOptions.
- **Checklist:**
  - Every `add()` either sets `attempts`/`backoff` or inherits them from `defaultJobOptions`.
  - Backoff type and delay are chosen for the failure mode of the dependency.
  - Jobs with a deadline override `attempts` explicitly.
  - Flow jobs set their own retry options, because queue defaults do not apply to them.

```ts
BullModule.forRoot({
  connection,
  defaultJobOptions: {
    attempts: 5,
    backoff: { type: 'exponential', delay: 1000 },
  },
});

// a job with its own policy; the charge itself must be idempotent
await this.queue.add('charge', payload, {
  attempts: 3,
  backoff: { type: 'fixed', delay: 5000 },
});
```

- **Source:** https://docs.nestjs.com/llms-full.txt#queues
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.providers.ts#L141-L164
- **Also:** https://docs.nestjs.com/techniques/queues

## NEST-BULLMQ-BP-009 — Make job creation idempotent with an explicit jobId

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** should
- **When:** The same logical unit of work can be enqueued twice: a retried HTTP call, a redelivered webhook, a double submit.
- **Guidance:** `jobId` overrides BullMQ's generated job id, and a job whose id already exists is not added again. Derive the id from the identity of the work (`email-${userId}-welcome`) rather than from a timestamp or a random value, so a duplicate request collapses into one job. BullMQ throws `Custom Id cannot be integers` for a plain integer and `Custom Id cannot contain :` for an id with a colon (only exactly three parts are tolerated), so join the parts with `-` or `_`. Because you own the id, you also own its collisions: two different units of work sharing an id means the second is silently dropped, so include every discriminator (tenant, template, entity id) in the string. The id is reserved only while the job exists: `removeOnComplete: true` frees it at once and a later duplicate runs again, while a completed or failed job that is kept blocks a new job with that id. Choose `removeOnComplete` and `removeOnFail` ages that cover the time in which duplicates can arrive. BullMQ 6 also has a `deduplication: { id, ttl }` option that does not depend on how long the job is kept.
- **Avoid:** One send-email job per request with a generated id, then treating the second email as a bug.
- **Prefer:** queue.add(JOB.SEND_EMAIL, { userId }, { jobId: `email-${userId}-welcome`, removeOnComplete: { age: 24 * 3600 } }).
- **Checklist:**
  - Job ids are derived deterministically from domain identity.
  - Every component that distinguishes two jobs is part of the id.
  - Ids contain no colon and are not plain integers.
  - `removeOnComplete` and `removeOnFail` keep a job as long as a duplicate can arrive.
  - A test adds the same job twice and asserts a single execution.

```ts
await this.queue.add(
  'send-email',
  { userId, template: 'welcome' },
  {
    jobId: `email-${userId}-welcome`, // no ':' and not a plain integer
    removeOnComplete: { age: 24 * 3600 }, // seconds; the id stays reserved
    removeOnFail: { age: 24 * 3600 },
  },
);
// a second identical add is ignored while that job still exists
```

- **Source:** https://docs.nestjs.com/llms-full.txt#queues
- **Also:** https://docs.nestjs.com/techniques/queues
- **Also:** https://docs.nestjs.com/llms-full.txt#emails-and-background-jobs
- **Also:** https://github.com/taskforcesh/bullmq/blob/ee008a781fbed509c7ae3392f196eff5acde1b1a/src/classes/job.ts#L1362-L1375

## NEST-BULLMQ-BP-010 — Bound the completed and failed sets with removeOnComplete and removeOnFail

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** should
- **When:** A queue runs continuously for weeks, or you want to inspect failures without keeping every success forever.
- **Guidance:** By default a finished job stays in the completed set and a job that used up its attempts stays in the failed set, so both grow with traffic and live in Redis memory. `removeOnComplete` and `removeOnFail` each accept `true` (drop it immediately), a number (keep the newest N) or a `KeepJobs` object with `age` and/or `count`; set them per `add()` or once in `defaultJobOptions`. Keeping a bounded window of failures is what makes them inspectable; keeping every success usually buys nothing. `stackTraceLimit` keeps only the last N stack traces of a job, one per failed attempt. If you rely on job ids for idempotency, remember that a retained job keeps its id reserved.
- **Avoid:** removeOnComplete: false and removeOnFail: false on a high-throughput queue with no retention window.
- **Prefer:** defaultJobOptions: { removeOnComplete: { count: 1000 }, removeOnFail: { count: 5000 }, stackTraceLimit: 3 }.
- **Checklist:**
  - Every queue has a retention policy for completed and for failed jobs.
  - The retained failure window is long enough for the alerting you have.
  - Job ids used for deduplication are removable once the work completes.
  - Redis memory growth is monitored against the chosen counts.

```ts
BullModule.forRoot({
  connection,
  defaultJobOptions: {
    removeOnComplete: { count: 1000, age: 24 * 3600 },
    removeOnFail: { count: 5000 },
    stackTraceLimit: 3,
  },
});
```

- **Source:** https://docs.nestjs.com/llms-full.txt#queues
- **Also:** https://docs.nestjs.com/techniques/queues
- **Also:** https://github.com/taskforcesh/bullmq/blob/ee008a781fbed509c7ae3392f196eff5acde1b1a/src/classes/job.ts#L1420-L1431

## NEST-BULLMQ-BP-011 — Use upsertJobScheduler instead of the removed repeat option

- **Applies to:** @nestjs/bullmq 12 with bullmq 6
- **Severity:** avoid
- **When:** You need a cron-like or repeated job, or you are porting queue.add(..., { repeat: { ... } }) from Bull.
- **Guidance:** The job options documented for `Queue.add()` no longer include `repeat`: BullMQ 6 stopped accepting it (BullMQ 5 still does), and the NestJS documentation now points at `Queue#upsertJobScheduler()` for anything that has to run repeatedly. Because a `repeat` option passed to `add()` does nothing, a ported cron job is enqueued once and never fires again — a silent failure with no error to catch. Create the schedule on the queue itself (the injected `Queue` is a real BullMQ instance) with a stable scheduler id, so that restarting every instance updates one schedule instead of creating duplicates; `upsertJobScheduler` is idempotent, which makes calling it from `onModuleInit` safe.
- **Avoid:** queue.add('digest', data, { repeat: { pattern: '0 8 * * *' } }) — the option is not accepted any more, so nothing repeats.
- **Prefer:** await queue.upsertJobScheduler('nightly-digest', { pattern: '0 8 * * *' }, { name: 'digest', data: {} }) in onModuleInit.
- **Checklist:**
  - No `add()` call passes `repeat`.
  - Repeated work is created with `upsertJobScheduler` under a stable scheduler id.
  - The scheduler is created once, in an idempotent lifecycle hook.
  - A test asserts that the schedule exists after two application boots.

```ts
@Injectable()
export class DigestScheduler implements OnModuleInit {
  constructor(@InjectQueue('digest') private readonly queue: Queue) {}

  async onModuleInit() {
    await this.queue.upsertJobScheduler(
      'nightly-digest',
      { pattern: '0 8 * * *' },
      { name: 'digest', data: {} },
    );
  }
}
```

- **Source:** https://docs.nestjs.com/llms-full.txt#queues
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.providers.ts#L201-L212
- **Also:** https://docs.nestjs.com/techniques/queues
- **Also:** https://github.com/taskforcesh/bullmq/blob/ee008a781fbed509c7ae3392f196eff5acde1b1a/src/types/job-options.ts#L55-L67

## NEST-BULLMQ-BP-012 — Use delay, priority and lifo only where ordering is part of the contract

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** should
- **When:** You need to postpone a job, favour one class of work, or change FIFO into LIFO for a queue.
- **Guidance:** Consumers take jobs in FIFO order by default. `delay` postpones a job by milliseconds and is accurate only when producers and workers have synchronized clocks, so it is a delay, not a scheduler. `priority` runs from 0 to 2,097,151: 0 (the default) means no explicit priority, jobs without a priority are processed before prioritized ones, and among prioritized jobs lower numbers run first; the documentation notes a small performance cost, so reserve it for orders that actually matter. `lifo: true` pushes the job to the other end of the queue, which suits stacks and undo work. All three are per-job options: keep them next to the job they describe rather than hiding them in queue-wide defaults that then apply to unrelated work.
- **Avoid:** priority: 1 on every job (the same ordering as no priority, plus the cost) or delay used as a substitute for a cron schedule.
- **Prefer:** queue.add('report', data, { priority: 5 }) while ordinary jobs keep the default; delay for a one-off postponement.
- **Checklist:**
  - Every prioritized job has a documented reason for its number.
  - Delayed jobs do not encode a schedule that should be a job scheduler.
  - LIFO queues document that they are stacks.
  - Ordering options live next to the job, not in queue defaults.

```ts
// FIFO by default
await this.queue.add('transcode', data, { delay: 30_000 }); // not before 30s
await this.queue.add('report', data, { priority: 5 }); // among prioritized jobs, lower wins
await this.queue.add('undo', data, { lifo: true }); // pushed to the other end
```

- **Source:** https://docs.nestjs.com/llms-full.txt#queues
- **Also:** https://docs.nestjs.com/techniques/queues
