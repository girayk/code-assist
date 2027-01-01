# nest-bullmq 12.0.2

These checks apply to @nestjs/bullmq 12.0.2. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include queue, queueRegistrationOptions, sharedConfigurationArgument.

https://github.com/nestjs/bull/blob/47f6f5a380737bb61753d4754b9235117159385b/packages/bullmq/lib/bull.explorer.ts#L92-L125
https://github.com/nestjs/bull/blob/47f6f5a380737bb61753d4754b9235117159385b/packages/bullmq/lib/bull.explorer.ts#L292-L322
https://github.com/nestjs/bull/blob/47f6f5a380737bb61753d4754b9235117159385b/packages/bullmq/e2e/module.e2e-spec.ts#L644-L681
https://docs.nestjs.com/techniques/queues
## NEST-QUEUE-001

Advisory only. This check cannot block a change.

When BullModule.registerQueue() is imported and the application starts, a @Processor class that does not extend WorkerHost stops the startup with "Processor class should inherit from the abstract WorkerHost class".
Extend WorkerHost in the registered class.

https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.explorer.ts#L112-L113

## NEST-QUEUE-002

Advisory only. This check cannot block a change.

When BullModule.registerQueue() is imported and the application starts, a @QueueEventsListener class that does not extend QueueEventsHost stops the startup with InvalidQueueEventsListenerClassError.
Extend QueueEventsHost in the registered class.

https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.explorer.ts#L308-L311

## NEST-QUEUE-005

Advisory only. This check cannot block a change.

A string or an array has no name property, so the queue is registered as "default" and @InjectQueue('audio') cannot be resolved. null throws at once.
Pass an options object per queue: BullModule.registerQueue({ name: 'audio' }), and list several queues as separate arguments.

https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.providers.ts#L141-L164

## NEST-QUEUE-006

BullModule.forRoot() and forRootAsync() read their first argument at once, so a call without it throws a TypeError while the module file is loaded.
Pass the shared configuration object: BullModule.forRoot({ connection: { ... } }), or a key plus its object: BullModule.forRoot('alternative-config', { connection: { ... } }).

https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.module.ts#L114-L141

## NEST-QUEUE-004

Advisory only. This check cannot block a change.

Check that the named queue is visible to the owning module.
Register the queue with BullModule.registerQueue in the owning module, or import a module that exports the queue provider.

https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.module.ts#L194-L209
https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/e2e/module.e2e-spec.ts#L23-L46

## Best practices

Architectural and usage practices backed by official upstream documentation for @nestjs/bullmq. Follow these before designing schemas, modules, or integrations.

### Core practices

#### NEST-BULLMQ-BP-001 — Resolve the Redis connection from configuration with forRootAsync

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** must
- **When:** You are wiring BullModule.forRoot() or forRootAsync() and the Redis host, port, password or URL differs between environments.
- **Guidance:** `forRoot(config)` stores its argument as a `useValue` provider under the shared-configuration token `BULLMQ_CONFIG(default)`, so the object is built once, when the module file is imported. `forRootAsync({ useFactory, inject, imports })` instead registers a factory provider that Nest calls during module initialization, which is the only form that can read `ConfigService`. Both overloads also accept a configuration key first (`forRoot('alternative-config', config)`), which is how you register a second Redis instance. Keep the host, port and credentials out of source files and read them through `@nestjs/config` (ideally with schema validation, so a missing variable stops the application at startup instead of at the first job), then pass the resolved values into `connection`. Everything except `extraOptions` is forwarded to the BullMQ `Queue` constructor.
- **Avoid:** BullModule.forRoot({ connection: { host: 'localhost', port: 6379, password: 'secret' } }) committed to the repository.
- **Prefer:** BullModule.forRootAsync({ imports: [ConfigModule], inject: [ConfigService], useFactory: (c: ConfigService) => ({ connection: { host: c.getOrThrow('REDIS_HOST'), port: c.getOrThrow('REDIS_PORT') } }) })
- **Checklist:**
  - No Redis host, port, password or URL literal appears in a module file.
  - `forRootAsync` declares `inject` for every dependency its factory uses.
  - Connection values come from `ConfigService`, or from a `SharedBullConfigurationFactory` via `useClass`/`useExisting`.
  - A second Redis instance uses a named configuration instead of a per-queue override.

```ts
// app.module.ts
@Module({
  imports: [
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: {
          host: config.getOrThrow('REDIS_HOST'),
          port: config.getOrThrow<number>('REDIS_PORT'),
          password: config.get('REDIS_PASSWORD'),
        },
      }),
    }),
    BullModule.registerQueue({ name: 'audio' }),
  ],
})
export class AppModule {}
```

- **Source:** https://docs.nestjs.com/llms-full.txt#queues
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.module.ts#L125-L133
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.module.ts#L456-L475
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration

#### NEST-BULLMQ-BP-002 — Use one queue name constant across registerQueue, @InjectQueue and @Processor

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** must
- **When:** You add a queue, a producer or a consumer, and the injection token, the worker and the event listener must line up.
- **Guidance:** The queue name is the single key that ties a registration to its producers and consumers, because every token is derived from it. `registerQueue({ name })` provides the queue as `BullQueue_<name>` and its options as `BullMQQueueOptions_<name>`; `@InjectQueue(name)` is literally `Inject(getQueueToken(name))`, evaluated when the class is decorated. `@Processor(name)` writes the same name into `PROCESSOR_METADATA`, and the explorer resolves the queue with `getQueueToken(queueName || 'default')`. A typo therefore compiles. A wrong name in `@InjectQueue` stops startup with a DI error, but a wrong name in `@Processor` or `@QueueEventsListener` raises nothing while a shared `forRoot()` configuration exists: the worker listens to a queue that nobody fills. An omitted name attaches to the queue named `default` in the same silent way. Keep one exported constant per queue and pass that constant to the registration, the producers, the processor and any `@QueueEventsListener`.
- **Avoid:** @InjectQueue('audio') beside registerQueue({ name: 'audio-queue' }), or @Processor() with no name while the queue was registered under its own name.
- **Prefer:** export const AUDIO_QUEUE = 'audio'; shared by registerQueue({ name: AUDIO_QUEUE }), @InjectQueue(AUDIO_QUEUE), @Processor(AUDIO_QUEUE) and @QueueEventsListener(AUDIO_QUEUE).
- **Checklist:**
  - One exported constant per queue name is the only place the string appears.
  - `@InjectQueue(name)` matches the `registerQueue({ name })` entry exactly.
  - `@Processor(name)` and `@QueueEventsListener(name)` name the same queue as the producer.
  - Queues registered without a name are intentionally the `default` queue.

```ts
export const AUDIO_QUEUE = 'audio';

@Injectable()
export class AudioService {
  constructor(@InjectQueue(AUDIO_QUEUE) private readonly queue: Queue) {}
}

@Processor(AUDIO_QUEUE)
export class AudioProcessor extends WorkerHost {
  async process(job: Job): Promise<void> {}
}

@QueueEventsListener(AUDIO_QUEUE)
export class AudioEvents extends QueueEventsHost {}
```

- **Source:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.providers.ts#L193-L214
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/utils/get-queue-options-token.util.ts#L1-L3
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/decorators/inject-queue.decorator.ts#L10-L11
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.explorer.ts#L102-L105
- **Also:** https://docs.nestjs.com/llms-full.txt#queues

#### NEST-BULLMQ-BP-003 — Register or import the queue in every module that injects it

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** must
- **When:** A provider in a feature module injects a queue with @InjectQueue, and the module that called registerQueue is not imported there.
- **Guidance:** `registerQueue()` returns a dynamic module whose `module` is `BullModule` and whose `exports` are exactly the queue providers it created, so a `BullQueue_<name>` token is visible to the importing module and to any module that imports a module re-exporting that dynamic module — nowhere else. `forRoot()` is global but registers no queue at all; it only publishes the shared connection options. The worker side has its own failure mode: `BullExplorer.getQueueOptions` looks the queue token up across the container, falls back to the shared configuration, and when neither resolves it logs `No Queue was found with the given name (<name>). Check your configuration.` and rethrows the DI error. Register the queue once in a module that owns it and import that module, or register it in each module that needs it.
- **Avoid:** registerQueue({ name: 'audio' }) only in AppModule, then @InjectQueue('audio') in a feature module that does not import the registration module.
- **Prefer:** The queue's own module imports the registration and exports the same dynamic module, and feature modules import the queue module.
- **Checklist:**
  - Every module that injects a queue either calls `registerQueue` or imports a module that exports it.
  - `forRoot()` is not relied on to provide a queue.
  - A module that shares a registration lists it, or `BullModule`, in `exports`.
  - Startup tests resolve the queue token in each module that injects it.

```ts
// audio/audio.module.ts
const audioQueue = BullModule.registerQueue({ name: 'audio' });

@Module({
  imports: [audioQueue],
  providers: [AudioService],
  exports: [audioQueue],
})
export class AudioModule {}

// reports/reports.module.ts
@Module({
  imports: [AudioModule], // sees BullQueue_audio through the re-export
  providers: [ReportsService],
})
export class ReportsModule {}
```

- **Source:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.explorer.ts#L132-L147
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.module.ts#L194-L209
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.messages.ts#L1-L4
- **Also:** https://docs.nestjs.com/techniques/queues

#### NEST-BULLMQ-BP-004 — Pair every configKey with a matching named forRoot registration

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** must
- **When:** A queue points at a second Redis instance with configKey, and the shared configuration under that key was never registered.
- **Guidance:** Queue and flow-producer registrations build a conditional dependency holder for the shared-configuration token derived from `configKey`: `BULLMQ_CONFIG(<key>)`, or `BULLMQ_CONFIG(default)` when no key is given. When a registration names a non-default key and no provider exists for it, the holder throws `MissingBullSharedConfigurationError` with the message `Configuration "BULLMQ_CONFIG(<key>)" referenced from the "Queue(<name>)" options does not exist.`, while the option factory runs. Register each extra configuration once with `forRoot('alternative-config', { connection })` or `forRootAsync('alternative-config', {...})`, and reference the same key from `registerQueue({ name, configKey })`, `registerQueueAsync`, or the flow-producer equivalents. The per-queue option object is then spread over the shared one, so a queue can override a single top-level option; a `connection` on the queue replaces the whole shared `connection`.
- **Avoid:** registerQueue({ name: 'video', configKey: 'alternative-config' }) in an application that only ever called the one-argument forRoot({...}).
- **Prefer:** BullModule.forRoot('alternative-config', { connection }) next to registerQueue({ name: 'video', configKey: 'alternative-config' }).
- **Checklist:**
  - Every `configKey` used by a registration has a matching `forRoot`/`forRootAsync` call with the same key.
  - Each key maps to one Redis instance, and its queues all use that key.
  - The default configuration still exists for queues without a `configKey`.
  - Startup tests build the module with all named configurations present.

```ts
@Module({
  imports: [
    BullModule.forRoot({ connection: { host: 'localhost', port: 6379 } }),
    BullModule.forRoot('alternative-config', {
      connection: { host: 'localhost', port: 6380 },
    }),
    BullModule.registerQueue(
      { name: 'audio' },
      { name: 'video', configKey: 'alternative-config' },
    ),
  ],
})
export class AppModule {}
```

- **Source:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bull-shared/lib/helpers/create-conditional-dep-holder.helper.ts#L14-L23
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bull-shared/lib/errors/missing-shared-bull-config.error.ts#L1-L7
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/utils/get-shared-config-token.util.ts#L1-L5
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.providers.ts#L141-L164

#### NEST-BULLMQ-BP-005 — Declare processors and event listeners as providers so they are discovered

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** must
- **When:** You add a @Processor() or @QueueEventsListener() class and no job is ever picked up.
- **Guidance:** Neither decorator registers anything. `BullRegistrar.onModuleInit` calls `BullExplorer.register()`, which asks `DiscoveryService.getProviders()` for every provider in the container and keeps the ones whose class carries `PROCESSOR_METADATA` or `QUEUE_EVENTS_LISTENER_METADATA`. A decorated class that is not listed in some module's `providers` array is never seen, so no worker and no `QueueEvents` instance is ever created. Non-class providers work too: when a wrapper has no metatype (a `useValue` provider) or has an `inject` list (a `useFactory` provider), the explorer falls back to `wrapper.instance.constructor` to find the decorator. Register the class in the module that owns the work, next to the queue registration it consumes.
- **Avoid:** A @Processor('audio') class that is exported from a file but never appears in any providers array, or lives in a module that cannot see the queue.
- **Prefer:** @Module({ imports: [BullModule.registerQueue({ name: 'audio' })], providers: [AudioProcessor] }).
- **Checklist:**
  - Every `@Processor` and `@QueueEventsListener` class appears in a `providers` array.
  - That module can see the queue registration, through its own import or a re-export.
  - `useValue` and `useFactory` processors are instances of the decorated class.
  - A startup test asserts that a job added to the queue reaches `process()`.

```ts
@Processor('audio')
export class AudioProcessor extends WorkerHost {
  async process(job: Job): Promise<void> {}
}

@Module({
  imports: [BullModule.registerQueue({ name: 'audio' })],
  providers: [AudioProcessor], // without this the class is never discovered
})
export class AudioModule {}
```

- **Source:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.explorer.ts#L69-L92
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.registrar.ts#L14-L26
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull-metadata.accessor.ts#L22-L34
- **Also:** https://docs.nestjs.com/llms-full.txt#queues

#### NEST-BULLMQ-BP-006 — Test queues with a TestingModule and overrideProvider on getQueueToken

- **Applies to:** @nestjs/bullmq 12 (bullmq 3-6)
- **Severity:** should
- **When:** You write a unit or module test for a service that injects a queue, or for a processor that injects other services.
- **Guidance:** The queue provider is an ordinary factory provider whose token is `getQueueToken(name)` — `BullQueue_<name>`, or `BullQueue_default`. That makes it replaceable: build the module with `Test.createTestingModule({ imports: [BullModule.registerQueue({ name: 'audio' }), AudioModule] })` and call `overrideProvider(getQueueToken('audio')).useValue({ add: vi.fn() })`, so the producer's assertions run without Redis. Workers are only created during `BullRegistrar.onModuleInit`, so a module that is compiled and never initialized starts no worker (a queue that is not overridden still connects during `compile()`); add `BullModule.forRoot({ connection, extraOptions: { manualRegistration: true } })` when a test calls `init()` and must still not start a worker. For a processor, prefer calling the class directly with a fake `Job` or overriding its dependencies over connecting to Redis.
- **Avoid:** A unit test that needs a running Redis because it imports the real forRoot() connection and lets init() create the workers.
- **Prefer:** overrideProvider(getQueueToken('audio')).useValue({ add: addMock }) plus manualRegistration for modules that call init().
- **Checklist:**
  - Producer tests override the queue token with a stub whose `add` is asserted.
  - The override token comes from `getQueueToken(name)`, not a hand-written string.
  - Tests that call `init()` set `extraOptions.manualRegistration` or register no processor.
  - No unit test requires a live Redis.

```ts
const addMock = vi.fn().mockResolvedValue({ id: '1' });

const moduleRef = await Test.createTestingModule({
  imports: [
    BullModule.forRoot({
      connection: { host: 'localhost', port: 6379 }, // required by the type, never opened
      extraOptions: { manualRegistration: true },
    }),
    BullModule.registerQueue({ name: 'audio' }),
    AudioModule,
  ],
})
  .overrideProvider(getQueueToken('audio'))
  .useValue({ add: addMock })
  .compile();

await moduleRef.get(AudioService).enqueue('file-1');
expect(addMock).toHaveBeenCalledWith('transcode', { fileId: 'file-1' });
```

- **Source:** https://docs.nestjs.com/llms-full.txt#testing
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bull-shared/lib/utils/get-queue-token.util.ts#L1-L3
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/lib/bull.providers.ts#L201-L212
- **Also:** https://github.com/nestjs/bull/blob/e1161aa41c204d583d8d4869a6234efc942464c8/packages/bullmq/e2e/module.e2e-spec.ts#L729-L767

### Topic guides

Before working on a topic below, use Read on the corresponding topic guide next to this file:

#### queues-and-producers (`nest-bullmq/queues-and-producers.md`)

- **NEST-BULLMQ-BP-007**: Add jobs with a stable job name and JSON-serializable data
- **NEST-BULLMQ-BP-008**: Give every job an explicit retry policy with attempts and backoff
- **NEST-BULLMQ-BP-009**: Make job creation idempotent with an explicit jobId
- **NEST-BULLMQ-BP-010**: Bound the completed and failed sets with removeOnComplete and removeOnFail
- **NEST-BULLMQ-BP-011**: Use upsertJobScheduler instead of the removed repeat option
- **NEST-BULLMQ-BP-012**: Use delay, priority and lifo only where ordering is part of the contract

#### workers-and-processors (`nest-bullmq/workers-and-processors.md`)

- **NEST-BULLMQ-BP-013**: Extend WorkerHost and implement process() on every @Processor class
- **NEST-BULLMQ-BP-014**: Return the job result from process() and throw to fail the job
- **NEST-BULLMQ-BP-015**: Route job kinds with a switch on job.name instead of @Process
- **NEST-BULLMQ-BP-016**: Set concurrency and rate limits through @Processor(name, workerOptions)
- **NEST-BULLMQ-BP-017**: Listen to worker and queue events from static providers only
- **NEST-BULLMQ-BP-018**: Touch this.worker and this.queueEvents only after registration

#### flows-and-reliability (`nest-bullmq/flows-and-reliability.md`)

- **NEST-BULLMQ-BP-019**: Create parent/child job trees through a registered FlowProducer
- **NEST-BULLMQ-BP-020**: Enable shutdown hooks so in-flight jobs finish before the queues close
- **NEST-BULLMQ-BP-021**: Do not rely on forceDisconnectOnShutdown to end a hung shutdown
- **NEST-BULLMQ-BP-022**: Use Scope.REQUEST processors with the JOB_REF token to read the current job
- **NEST-BULLMQ-BP-023**: Defer worker start with extraOptions.manualRegistration and BullRegistrar
- **NEST-BULLMQ-BP-024**: Alert on the failed set and keep Redis durable for queue data
