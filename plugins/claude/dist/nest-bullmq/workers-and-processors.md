# nest-bullmq 12.0.2 — workers-and-processors

Official best practices for @nestjs/bullmq (workers-and-processors). Read the linked upstream sources before implementing this area.

## NEST-BULLMQ-BP-013 — Extend WorkerHost and implement process() on every @Processor class

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** must
- **When:** A class is decorated with @Processor() and registered as a provider, or you are porting a Bull processor that used @Process().
- **Guidance:** `BullExplorer.registerWorkers()` selects providers whose class carries `PROCESSOR_METADATA` and then checks `instance instanceof WorkerHost`; a decorated class that does not extend `WorkerHost` throws `InvalidProcessorClassError` (`Processor class ("<name>") should inherit from the abstract "WorkerHost" class.`) during registration. The abstract class requires `process(job: Job, token?: string): Promise<any>` and exposes the `worker` getter, which the explorer fills in after it constructs the BullMQ `Worker`. Exactly one method name is looked up — `process` — so a class that extends `WorkerHost` must implement it, and the base class cannot be replaced by a look-alike.
- **Avoid:** @Processor('audio') class AudioProcessor { async handle(job: Job) {} } — no WorkerHost base class, no process method.
- **Prefer:** @Processor('audio') export class AudioProcessor extends WorkerHost { async process(job: Job): Promise<void> { ... } }
- **Checklist:**
  - Every `@Processor` class extends `WorkerHost`.
  - It implements `process(job, token?)` with the BullMQ `Job` type.
  - `super()` is called when the constructor is declared.
  - No `@Process()` handler-name decorators remain.

```ts
@Processor('audio')
export class AudioProcessor extends WorkerHost {
  async process(job: Job<{ fileId: string }>): Promise<void> {
    await this.transcode(job.data.fileId);
  }
}
```

- **Source:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.explorer.ts#L112-L126
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/hosts/worker-host.class.ts#L1-L16
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/errors/invalid-processor-class.error.ts#L4-L10
- **Also:** https://docs.nestjs.com/llms-full.txt#queues

## NEST-BULLMQ-BP-014 — Return the job result from process() and throw to fail the job

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** must
- **When:** process() finishes a job, or catches an error raised by a downstream service.
- **Guidance:** `process()` is the function handed to BullMQ's worker: the value it resolves is stored as the job's return value and is available in the `completed` event, and a rejected promise marks the attempt failed and hands the job to its retry policy. Catching an error and logging it turns a failure into a success — the job is marked completed, it is never retried, and the failed set stays empty, which is the hardest kind of queue bug to notice. Let errors propagate (or rethrow a wrapped one with context) and keep the return value small and serializable, such as ids and counts, because it is persisted with the job. Both outcomes are observable from the event listeners, so make the messages useful.
- **Avoid:** try { await this.send(job.data) } catch (err) { this.logger.error(err) } — the job completes and is never retried.
- **Prefer:** await this.send(job.data); return { sent: true }; with no catch, or a catch that rethrows after logging.
- **Checklist:**
  - No `process()` swallows an exception.
  - Failures reach the retry policy and the failed set.
  - Return values are serializable summaries, not entities.
  - Error messages identify the job and the failing step.

```ts
@Processor('audio')
export class AudioProcessor extends WorkerHost {
  async process(job: Job<{ fileId: string }>): Promise<{ ok: true }> {
    await this.storage.move(job.data.fileId); // throws -> job fails -> retried
    return { ok: true }; // stored as the job return value
  }
}
```

- **Source:** https://docs.nestjs.com/llms-full.txt#queues
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/e2e/module.e2e-spec.ts#L657-L668
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/hosts/worker-host.class.ts#L15-L15

## NEST-BULLMQ-BP-015 — Route job kinds with a switch on job.name instead of @Process

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** should
- **When:** One queue carries several kinds of job, or you are porting a Bull consumer that used @Process('name').
- **Guidance:** Bull's `@Process('transcode')` handler-name routing does not exist in BullMQ, and the NestJS documentation warns about it explicitly. `handleProcessor` binds exactly one function — the processor's `process` method — and creates one BullMQ `Worker` per processor class, so every job on the queue enters that single method. Branch on `job.name` and delegate to a private method per kind, keeping the names in a shared constant or enum so a producer rename cannot silently miss a case. Give the switch a `default` branch that logs and throws: an unknown job name is a deployment mismatch, and a silent `return` would mark it completed and hide it forever. If the kinds diverge in concurrency or rate limit, split them into separate queues instead of branching further.
- **Avoid:** @Process('transcode') on a method, or a switch without a default that completes unknown jobs successfully.
- **Prefer:** switch (job.name) { case JOB.TRANSCODE: return this.transcode(job); default: throw new Error(`Unknown job name: ${job.name}`); }
- **Checklist:**
  - No `@Process()` decorator is used.
  - Job names come from one shared constant or enum.
  - The switch has a throwing default branch.
  - Kinds with different resource needs live on separate queues.

```ts
@Processor('audio')
export class AudioProcessor extends WorkerHost {
  async process(job: Job): Promise<unknown> {
    switch (job.name) {
      case 'transcode':
        return this.transcode(job);
      case 'concatenate':
        return this.concatenate(job);
      default:
        throw new Error(`Unknown job name: ${job.name}`);
    }
  }
}
```

- **Source:** https://docs.nestjs.com/llms-full.txt#queues
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.explorer.ts#L173-L211
- **Also:** https://docs.nestjs.com/techniques/queues

## NEST-BULLMQ-BP-016 — Set concurrency and rate limits through @Processor(name, workerOptions)

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** should
- **When:** A worker must process several jobs at once, respect a downstream rate limit, or needs worker-level options such as lock duration.
- **Guidance:** The second argument of `@Processor(name, workerOptions)` is stored under `WORKER_METADATA` and read back by the explorer, which builds the worker options as `{ connection, sharedConnection, prefix, telemetry }` copied from the queue options and then spreads your options last, so worker settings win while the connection stays owned by the queue configuration. `NestWorkerOptions` is BullMQ's `WorkerOptions` with `connection` made optional, so `concurrency`, `limiter`, `lockDuration` and `stalledInterval` are forwarded to the `Worker` verbatim. The same settings can be given to a queue's inline processors with `registerQueue({ processors: [{ callback, concurrency }] })` or to a forked processor file with `{ path }`. Choose a concurrency the downstream can absorb, and prefer a `limiter` over a small concurrency when you need a rate rather than a count.
- **Avoid:** Leaving a slow I/O-bound processor on the default concurrency of one, or expecting a limiter set per job to throttle a whole queue.
- **Prefer:** @Processor('email', { concurrency: 5, limiter: { max: 100, duration: 1000 } }) with the connection left to forRoot().
- **Checklist:**
  - The processor's `concurrency` matches what the downstream tolerates.
  - Rate-limited work uses `limiter` (max per duration), not only concurrency.
  - `lockDuration` is raised only for code that blocks the event loop; for other jobs the worker renews the lock itself.
  - Worker options never repeat `connection` from the queue configuration.

```ts
@Processor('email', {
  concurrency: 5,
  limiter: { max: 100, duration: 1000 },
})
export class EmailProcessor extends WorkerHost {
  async process(job: Job): Promise<void> {
    await this.mailer.send(job.data);
  }
}
```

- **Source:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.explorer.ts#L212-L227
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/decorators/processor.decorator.ts#L39-L79
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/interfaces/worker-options.interface.ts#L8-L22
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.providers.ts#L37-L56
- **Also:** https://github.com/taskforcesh/bullmq/blob/ee008a781fbed509c7ae3392f196eff5acde1b1a/src/classes/lock-manager.ts#L97-L127

## NEST-BULLMQ-BP-017 — Listen to worker and queue events from static providers only

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** must
- **When:** You want to react to completed, failed, active or stalled jobs, or add progress logging.
- **Guidance:** Worker events belong to the processor class: `@OnWorkerEvent(name)` stores `{ eventName }` under `ON_WORKER_EVENT_METADATA`, and the explorer scans the prototype and wires each handler to `instance.worker.on(eventName, ...)`. Queue-level events belong to a separate class decorated with `@QueueEventsListener(name)` that extends `QueueEventsHost`, uses `@OnQueueEvent(name)`, and gets its own BullMQ `QueueEvents` instance created from the queue options. Both mechanisms skip request-scoped providers: the explorer logs a warning (`... class is request-scoped and it defines an event listener ... this handler will be ignored`) and registers nothing. Queue event listeners must extend `QueueEventsHost`, or registration throws `InvalidQueueEventsListenerClassError`. Keep handlers thin and idempotent; do the actual work in the job, not in the listener.
- **Avoid:** An @OnWorkerEvent handler on a Scope.REQUEST processor, or a @QueueEventsListener class that does not extend QueueEventsHost.
- **Prefer:** @OnWorkerEvent('failed') on the processor for per-worker signals, and a static @QueueEventsListener class extending QueueEventsHost for queue-wide signals.
- **Checklist:**
  - Event handlers live on static (non request-scoped) providers.
  - `@OnWorkerEvent` methods are on the `@Processor` class; `@OnQueueEvent` methods are on the `@QueueEventsListener` class.
  - The queue event listener extends `QueueEventsHost`.
  - Both classes appear in a `providers` array.

```ts
@Processor('audio')
export class AudioProcessor extends WorkerHost {
  private readonly logger = new Logger(AudioProcessor.name);

  async process(job: Job): Promise<void> {}

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error) {
    this.logger.error(`job ${job?.id} failed: ${err.message}`);
  }
}

@QueueEventsListener('audio')
export class AudioEvents extends QueueEventsHost {
  private readonly logger = new Logger(AudioEvents.name);

  @OnQueueEvent('completed')
  onCompleted(payload: { jobId: string }) {
    this.logger.log(`job ${payload.jobId} completed`);
  }
}
```

- **Source:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.explorer.ts#L233-L263
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.explorer.ts#L265-L345
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/decorators/on-worker-event.decorator.ts#L19-L24
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/decorators/queue-events-listener.decorator.ts#L15-L25
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/hosts/queue-events-host.class.ts#L4-L20

## NEST-BULLMQ-BP-018 — Touch this.worker and this.queueEvents only after registration

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** should
- **When:** A processor or listener needs the underlying BullMQ Worker or QueueEvents instance, for example to pause a worker or read its concurrency.
- **Guidance:** `WorkerHost.worker` and `QueueEventsHost.queueEvents` are getters over a private field that the explorer assigns when it constructs the BullMQ object, so reading them too early throws. The worker getter's message is `"Worker" has not yet been initialized. Make sure to interact with worker instances after the "onModuleInit" lifecycle hook is triggered for example, in the "onApplicationBootstrap" hook, or if "manualRegistration" is set to true make sure to call "BullRegistrar.register()"`, and the `queueEvents` getter carries the same wording. Registration happens inside `BullRegistrar.onModuleInit`, so a provider's own `onModuleInit` may run before the worker exists — read the getters from `onApplicationBootstrap`, or after an explicit `BullRegistrar.register()` call. The upstream e2e test asserts both throws.
- **Avoid:** Reading this.worker in the constructor or in onModuleInit to call worker.pause().
- **Prefer:** Reading this.worker in onApplicationBootstrap, or immediately after awaiting bullRegistrar.register().
- **Checklist:**
  - No constructor or `onModuleInit` reads `this.worker` or `this.queueEvents`.
  - Code that needs the instance runs in `onApplicationBootstrap` or later.
  - Applications using `manualRegistration` call `register()` before touching the getters.
  - Tests cover the deferred-registration path.

```ts
@Processor('audio')
export class AudioProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  async process(job: Job): Promise<void> {}

  async onApplicationBootstrap() {
    // registration ran in BullRegistrar.onModuleInit
    await this.worker.waitUntilReady();
  }
}
```

- **Source:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/hosts/worker-host.class.ts#L6-L13
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/hosts/queue-events-host.class.ts#L9-L16
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.registrar.ts#L14-L22
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/e2e/module.e2e-spec.ts#L748-L765
