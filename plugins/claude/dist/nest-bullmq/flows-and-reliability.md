# nest-bullmq 12.0.2 — flows-and-reliability

Official best practices for @nestjs/bullmq (flows-and-reliability). Read the linked upstream sources before implementing this area.

## NEST-BULLMQ-BP-019 — Create parent/child job trees through a registered FlowProducer

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** should
- **When:** A job fans out into dependent child jobs, or a parent must run only after its children succeed.
- **Guidance:** BullMQ models that as a flow: jobs are nodes of a tree whose depth is arbitrary. Register the producer with `BullModule.registerFlowProducer({ name })` (or `registerFlowProducerAsync`) and inject it with `@InjectFlowProducer(name)`; the tokens are `BullFlowProducer_<name>` and `BullMQFlowProducerOptions_<name>`, with a `_default` variant when no name is given. The injected object is a real BullMQ `FlowProducer`, so you add the tree with `flow.add({ name, queueName, data, opts, children: [...] })`, and BullMQ runs the child jobs before the parent. Two Nest-specific details: the shared `defaultJobOptions` do not apply to jobs added through a `FlowProducer`, so give every node its own `attempts` and `backoff`; and each node names its queue, so that queue must be registered with a worker somewhere or the job sits unprocessed.
- **Avoid:** A flow whose nodes rely on queue-wide defaultJobOptions, or whose child queueName no worker registers.
- **Prefer:** flow.add({ name: 'render', queueName: 'video', data, opts, children: [{ name: 'fetch', queueName: 'download', data, opts }] }) with attempts and backoff in every opts.
- **Checklist:**
  - The flow producer is registered and injected with matching names.
  - Every node carries its own `attempts` and `backoff`.
  - A child that can fail for good sets `failParentOnFailure` or `ignoreDependencyOnFailure`; otherwise its parent waits forever.
  - Every `queueName` in the tree is registered with a worker.
  - The producer's module can see its registration.

```ts
@Injectable()
export class VideoService {
  constructor(
    @InjectFlowProducer('video') private readonly flow: FlowProducer,
  ) {}

  async render(sourceId: string) {
    const opts = { attempts: 3, backoff: { type: 'exponential', delay: 1000 } };
    await this.flow.add({
      name: 'render',
      queueName: 'video',
      data: { sourceId },
      opts,
      children: [
        {
          name: 'fetch',
          queueName: 'download',
          data: { sourceId },
          opts: { ...opts, failParentOnFailure: true },
        },
      ],
    });
  }
}
```

- **Source:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.module.ts#L309-L326
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.providers.ts#L119-L139
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/decorators/inject-flow-producer.decorator.ts#L10-L11
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/utils/get-flow-producer-token.util.ts#L1-L3
- **Also:** https://docs.nestjs.com/techniques/queues

## NEST-BULLMQ-BP-020 — Enable shutdown hooks so in-flight jobs finish before the queues close

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** should
- **When:** The application runs workers in production and receives SIGTERM during a deploy or an autoscale-down.
- **Guidance:** The teardown order in this release is deliberate. Workers are created during `BullRegistrar.onModuleInit`; `BullExplorer.onModuleDestroy` then closes every worker it created in Nest's first shutdown phase, which lets a running job finish; and each queue provider carries an `onApplicationShutdown` hook that closes the workers of its inline `processors`, then the queue itself. A job still active while the application closes can therefore keep adding to another queue, and the upstream e2e test asserts exactly that. Nest only invokes these hooks on a signal when `app.enableShutdownHooks()` has been called — without it, SIGTERM kills the process with jobs mid-flight, and another worker runs such a job again from the start once its lock expires. Keep the orchestrator's grace period longer than the longest job, and call `app.close()` explicitly in scripts and standalone contexts.
- **Avoid:** process.exit() or a custom SIGTERM handler that skips close(), and applications that never called enableShutdownHooks().
- **Prefer:** app.enableShutdownHooks() in bootstrap for HTTP apps, and await app.close() in scripts, tests and standalone contexts.
- **Checklist:**
  - `app.enableShutdownHooks()` runs during bootstrap.
  - The deploy grace period exceeds the longest expected job.
  - Standalone scripts and workers call `app.close()`.
  - A test closes the app while a job is active and asserts it finished.

```ts
async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks(); // SIGTERM runs the shutdown hooks
  await app.listen(3000);
}

// Scripts and tests: await app.close() runs the same hooks without a signal
```

- **Source:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.explorer.ts#L56-L62
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.providers.ts#L103-L115
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/e2e/shutdown.e2e-spec.ts#L16-L84
- **Also:** https://docs.nestjs.com/llms-full.txt#lifecycle-events

## NEST-BULLMQ-BP-021 — Do not rely on forceDisconnectOnShutdown to end a hung shutdown

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** should
- **When:** Shutdown must not wait on a stalled Redis connection, or a process hangs on close and you need to know why.
- **Guidance:** The two registration families have different defaults. A queue from `registerQueue()`/`registerQueueAsync()` disconnects after closing only when `forceDisconnectOnShutdown` is `true`; a flow producer from `registerFlowProducer()`/`registerFlowProducerAsync()` checks `forceDisconnectOnShutdown ?? true`. In both cases the shutdown hook awaits `close()` first and disconnects afterwards. The flag therefore does not help when Redis keeps the connection open but stops answering: `close()` waits for a reply, the disconnect is never reached, and `app.close()` hangs with either value. When Redis answers or is down, `close()` returns quickly without the flag. Limit the shutdown time outside BullMQ: the orchestrator's kill after the grace period for services, and a timer around `app.close()` in scripts and tests.
- **Avoid:** forceDisconnectOnShutdown: true as the protection against a Redis connection that hangs at shutdown.
- **Prefer:** The defaults, plus a grace period or a timer around app.close() that ends the process.
- **Checklist:**
  - The orchestrator grace period or a timer limits the shutdown time, not this flag.
  - Shutdown time is measured in a test or a staging rollout.
  - `forceDisconnectOnShutdown` is set only for an effect that a test shows.

```ts
// scripts and tests: do not wait forever for a Redis that stopped answering
const timer = setTimeout(() => process.exit(1), 10_000);
await app.close();
clearTimeout(timer);
```

- **Source:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.providers.ts#L103-L137
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/interfaces/register-queue-options.interface.ts#L43-L48
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/interfaces/register-flow-options.interface.ts#L27-L32
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/utils/helpers.ts#L50-L66

## NEST-BULLMQ-BP-022 — Use Scope.REQUEST processors with the JOB_REF token to read the current job

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** should
- **When:** A processor's dependencies must be per-job (tenant, trace, per-job context), or the constructor needs the job itself.
- **Guidance:** `@Processor({ name, scope: Scope.REQUEST })` writes the options into Nest's `SCOPE_OPTIONS_METADATA`, so one processor instance is created per job. The explorer detects a non-static dependency tree, registers the job as the request so Nest can key the context by it, resolves a per-context instance through `Injector.loadPerContext`, assigns its worker and calls `process` bound to that instance. Inject the job with `@Inject(JOB_REF) jobRef: Job`: `JOB_REF` is re-exported from `@nestjs/bullmq` and is an alias of `@nestjs/core`'s `REQUEST` token. Because the instance is per job, event listeners declared on a scoped processor are ignored with a warning and its lifecycle hooks such as `onModuleInit` are never called, so keep such a class thin and put listeners on a separate static class.
- **Avoid:** Scope.REQUEST on a processor that also relies on @OnWorkerEvent handlers, or injecting REQUEST expecting an HTTP request object.
- **Prefer:** @Processor({ name: 'audio', scope: Scope.REQUEST }) with @Inject(JOB_REF) job: Job in the constructor.
- **Checklist:**
  - Request-scoped processors contain no `@OnWorkerEvent` handlers.
  - The job is injected through `JOB_REF`, not through a custom token.
  - Per-job dependencies are genuinely per job.
  - The processor stays cheap to construct, since it is built per job.

```ts
@Processor({ name: 'audio', scope: Scope.REQUEST })
export class AudioProcessor extends WorkerHost {
  constructor(@Inject(JOB_REF) private readonly job: Job) {
    super();
  }

  async process(job: Job): Promise<void> {
    await this.transcode(job.data, this.job.id);
  }
}
```

- **Source:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.explorer.ts#L184-L207
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/decorators/processor.decorator.ts#L9-L22
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.tokens.ts#L1-L3
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bull-shared/lib/bull.tokens.ts#L1-L3
- **Also:** https://docs.nestjs.com/llms-full.txt#queues

## NEST-BULLMQ-BP-023 — Defer worker start with extraOptions.manualRegistration and BullRegistrar

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** should
- **When:** Workers must not start until another step has finished: migrations, a warm-up, a feature flag, or a test that calls init().
- **Guidance:** `extraOptions: { manualRegistration: true }` on `forRoot()` or `forRootAsync()` stores a flag under the `BULLMQ_EXTRA_OPTIONS` token, and `BullRegistrar.onModuleInit` returns without registering anything when it is set. In `forRootAsync()` it stands beside `useFactory`; returned from the factory it has no effect. With several `forRoot()` calls for named configurations the last imported one decides, so set it there. Until you call `bullRegistrar.register()`, no worker, no `QueueEvents` and no queue-event listener exists, and the `worker`/`queueEvents` getters throw. The documentation suggests calling `register()` from a provider's `onModuleInit` or `onApplicationBootstrap` once your precondition holds. Queue providers are still created by their factories, so producers can enqueue while no consumer is running — which is what makes this a boot-ordering tool rather than a way to switch queues off.
- **Avoid:** manualRegistration: true with no register() call anywhere — a queue that accepts jobs and never processes one.
- **Prefer:** manualRegistration in forRoot() plus an explicit bullRegistrar.register() after the precondition step has completed.
- **Checklist:**
  - Applications using `manualRegistration` call `register()` exactly once.
  - The call happens after the precondition (migrations, warm-up) completes.
  - Producers are safe to add jobs before registration.
  - A startup test asserts jobs are processed after registration.
  - With named configurations, the last `forRoot()` call carries `extraOptions`.

```ts
@Module({
  imports: [
    BullModule.forRoot({
      connection,
      extraOptions: { manualRegistration: true },
    }),
    BullModule.registerQueue({ name: 'audio' }),
  ],
})
export class AppModule implements OnApplicationBootstrap {
  constructor(
    private readonly bullRegistrar: BullRegistrar,
    private readonly migrations: MigrationRunner,
  ) {}

  async onApplicationBootstrap() {
    await this.migrations.run();
    this.bullRegistrar.register(); // workers start here
  }
}
```

- **Source:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.registrar.ts#L14-L37
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.module.ts#L130-L133
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/interfaces/shared-bull-config.interface.ts#L13-L19
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/e2e/module.e2e-spec.ts#L729-L767

## NEST-BULLMQ-BP-024 — Alert on the failed set and keep Redis durable for queue data

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** should
- **When:** Jobs are business-critical (emails, payments, invoices) and a silent failure would be a customer-visible bug.
- **Guidance:** A failed job raises no HTTP error and stops retrying once `attempts` is exhausted; it simply sits in the failed set while something downstream never happens. Watch it: expose `queue.getJobCounts('failed', 'delayed', 'waiting')` from a health endpoint, or count failures from `@OnQueueEvent('failed')` (once, after the last attempt) or `@OnWorkerEvent('failed')` (after every failed attempt), and keep a bounded `removeOnFail` window long enough to inspect. Because jobs live in Redis — a named queue processes jobs left over from a previous unfinished session when it starts — the Redis instance needs persistence and `maxmemory-policy noeviction`; an evicted key is a lost job. The worker renews a job's lock while the event loop is free, so a long asynchronous job does not stall; code that blocks the event loop longer than `lockDuration` (30 s by default) does, and the job runs again. Move such code to a separate processor file or raise `lockDuration`, and alert on the `stalled` worker event.
- **Avoid:** No monitoring of the failed set, and a Redis instance used as a volatile cache with an allkeys eviction policy.
- **Prefer:** Per-queue failed, delayed and waiting counts in the health check plus a bounded removeOnFail window, on a Redis with persistence and noeviction.
- **Checklist:**
  - Failed, delayed and waiting counts are exported per queue.
  - An alert fires when the failed count grows.
  - Redis has persistence enabled and `maxmemory-policy noeviction`.
  - Code that blocks the event loop runs in a separate processor file or under a longer `lockDuration`.

```ts
@QueueEventsListener('email')
export class EmailEvents extends QueueEventsHost {
  private readonly logger = new Logger(EmailEvents.name);

  @OnQueueEvent('failed')
  onFailed(payload: { jobId: string }) {
    this.logger.error(`email job ${payload.jobId} failed`);
  }
}

// health check
const counts = await this.queue.getJobCounts('failed', 'delayed', 'waiting');
```

- **Source:** https://docs.nestjs.com/llms-full.txt#emails-and-background-jobs
- **Also:** https://docs.nestjs.com/llms-full.txt#queues
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.explorer.ts#L249-L263
- **Also:** https://docs.nestjs.com/techniques/queues
- **Also:** https://github.com/taskforcesh/bullmq/blob/ee008a781fbed509c7ae3392f196eff5acde1b1a/src/classes/lock-manager.ts#L97-L127
