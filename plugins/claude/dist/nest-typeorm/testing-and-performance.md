# nest-typeorm 12.0.3 — testing-and-performance

Official best practices for @nestjs/typeorm (testing-and-performance). Read the linked upstream sources before implementing this area.

## NEST-TYPEORM-BP-018 — Unit-test services by overriding the repository token, not by connecting to a database

- **Applies to:** @nestjs/typeorm 12 + @nestjs/testing
- **Severity:** should
- **When:** A provider under test injects @InjectRepository(Entity) or @InjectDataSource() and the test only needs the wiring.
- **Guidance:** Every registered repository is represented by the token getRepositoryToken(entity, dataSource) - `<prefix><EntityName>Repository` - and @InjectRepository() injects exactly that token. Register a mock under the same token (providers: [{ provide: getRepositoryToken(User), useValue: mockRepository }]) or via Test.createTestingModule(...).overrideProvider(getRepositoryToken(User)).useValue(mock). overrideProvider exists for the case where the real provider comes from an imported module, which is common when the test module imports the feature module. The data source name argument must be identical in the token helper and in the decorator, otherwise the mock silently replaces nothing and Nest fails with an unresolved dependency.
- **Avoid:** Booting a real DataSource in every unit test, or providing the mock under the string 'UserRepository' without the token helper.
- **Prefer:** overrideProvider(getRepositoryToken(User)).useValue(mockRepo) with the same data source name as the decorator.
- **Checklist:**
  - Mocks are provided under getRepositoryToken(Entity, dataSource), not a hand-written string.
  - Imported feature modules are stubbed with overrideProvider(...) rather than re-registering services.
  - Only the repository methods the test exercises are mocked.
  - Tests close the module ref when they instantiate a real data source.

```ts
const moduleRef = await Test.createTestingModule({
  imports: [UsersModule],
})
  .overrideProvider(getRepositoryToken(User))
  .useValue({ findOneBy: vi.fn().mockResolvedValue({ id: 1, email: 'a@b.c' }) })
  .compile();

const service = moduleRef.get(UsersService);
await expect(service.findOne(1)).resolves.toMatchObject({ id: 1 });
```

- **Source:** https://docs.nestjs.com/llms-full.txt#typeorm
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/tests/unit/inject-repository.spec.ts#L26-L47
- **Also:** https://docs.nestjs.com/llms-full.txt#custom-providers

## NEST-TYPEORM-BP-019 — Use manualInitialization in tests that only need the DI graph, and close the module ref

- **Applies to:** @nestjs/typeorm 12 + @nestjs/testing
- **Severity:** should
- **When:** An integration-style test boots a module with a real TypeOrmModule.forRoot()/forRootAsync() but does not run queries.
- **Guidance:** With manualInitialization: true the data source is constructed, but initialize() is never called and no entity metadata is built, so the test neither opens a socket nor pays for the connection retry loop (handleRetry defaults to 10 attempts with a 3000 ms delay, which turns a wrong test host into a hang of at least 27 seconds). The wiring is still exercised: providers, tokens, autoLoadEntities merging and the shutdown hook all behave as in production, only repository.metadata and tree repositories do not. Close the module ref (await moduleRef.close()) so onApplicationShutdown destroys the data source and unregisters its name; leaving names registered across tests makes the duplicate-name warning fire on the next unrelated registration.
- **Avoid:** Pointing tests at a real host with retryAttempts left at 10, or leaving module refs open across test cases.
- **Prefer:** manualInitialization: true for wiring tests, and await moduleRef.close() in afterEach.
- **Checklist:**
  - Tests that do not query the database set manualInitialization: true.
  - Each test closes its module ref (await moduleRef.close()).
  - No test depends on the default 10 x 3000 ms retry loop.
  - Data source names are unique per test file (or the registry is cleared between tests).

```ts
const moduleRef = await Test.createTestingModule({
  imports: [
    TypeOrmModule.forRoot({
      type: 'postgres',
      host: '0.0.0.0',
      manualInitialization: true,   // no socket, no retry loop
      autoLoadEntities: true,
    }),
    UsersModule,
  ],
}).compile();

// ... assertions on providers/tokens ...
await moduleRef.close(); // onApplicationShutdown unregisters the name
```

- **Source:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/interfaces/typeorm-options.interface.ts#L39-L46
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/tests/unit/typeorm-core-shutdown.spec.ts#L98-L114
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/common/typeorm.utils.ts#L141-L179

## NEST-TYPEORM-BP-020 — Load relations deliberately: find() relations or one QueryBuilder join instead of eager relations

- **Applies to:** @nestjs/typeorm 12 + TypeORM 0.3/1.0
- **Severity:** should
- **When:** A list endpoint returns entities that have @OneToMany/@ManyToMany relations, or an entity declares eager: true.
- **Guidance:** N+1 appears where children are loaded per row: a repository call in a loop, or a lazy (Promise) relation that is read in a loop. An eager relation is joined by every find(), also where nobody needs it, and QueryBuilder ignores it. Both costs are invisible in tests with ten rows. One request should run a fixed, small number of statements. Either list the relations you need on the find call (relations: { photos: true }) or write a QueryBuilder with leftJoinAndSelect. Note that a join on a to-many relation multiplies rows - use take/skip (which reads the parent ids in a first statement) rather than limit/offset, or load the children in separate statements with relationLoadStrategy: 'query'.
- **Avoid:** eager: true on to-many relations, or `for (const user of users) user.photos = await photos.find({ where: { userId: user.id } })`.
- **Prefer:** Explicit relations in find(), or one leftJoinAndSelect QueryBuilder with take/skip.
- **Checklist:**
  - No eager: true on to-many relations.
  - No repository call inside a loop over rows.
  - List endpoints use a single QueryBuilder join (or a fixed number of batched queries).
  - Query count per request is asserted in a test or a production rule.

```ts
const users = await this.users
  .createQueryBuilder('user')
  .leftJoinAndSelect('user.photos', 'photo')
  .orderBy('user.id')
  .take(20)          // take/skip paginate joined to-many rows correctly
  .skip(0)
  .getMany();

// or separate statements for parents and children, without a join:
const rows = await this.users.find({
  relations: { photos: true },
  relationLoadStrategy: 'query',
  order: { id: 'ASC' },
  take: 20,
});
```

- **Source:** https://docs.nestjs.com/llms-full.txt#typeorm
- **Also:** https://docs.nestjs.com/llms-full.txt#production-rules
- **Also:** https://github.com/typeorm/typeorm/blob/a68efbacdfceca3f2b76ffcbdf7de7c1ab8b09a5/packages/typeorm/src/find-options/FindOneOptions.ts#L32-L39
- **Also:** https://typeorm.io/docs/relations/eager-and-lazy-relations/

## NEST-TYPEORM-BP-021 — Select only the columns you need and always bound the result set

- **Applies to:** @nestjs/typeorm 12 + TypeORM 0.3/1.0
- **Severity:** should
- **When:** A repository method is used for a list endpoint, a report, or an existence check, or the entity has wide columns (json, blob, text).
- **Guidance:** find() and findOne() without select load every column, and find() without take/skip returns every matching row. Both are invisible on a seeded development database and fatal in production. Use select (or `select: false` on the columns that are rarely needed) to project only what the caller uses, use take/skip for pagination, and use count()/exists() when the answer is a number or a boolean (exist() was removed in TypeORM 1.0). On QueryBuilder the equivalent is .select([...]) / .getRawMany() for flat projections, and getCount() for pagination totals instead of loading the rows to count them.
- **Avoid:** await this.orders.find() on a growing table, or loading a json payload column for a list view that renders only id and status.
- **Prefer:** find({ select: { id: true, status: true }, take, skip }) plus count()/exists() where sufficient.
- **Checklist:**
  - Every list query has take/skip (or an explicit bound).
  - Wide columns are excluded with select or marked select: false.
  - Existence checks use exists()/count() instead of findOne().
  - Pagination totals come from getCount()/count(), not from loaded rows.

```ts
const [rows, total] = await this.orders.findAndCount({
  select: { id: true, status: true, total: true },
  where: { status },
  order: { id: 'DESC' },
  take: 25,
  skip: 25 * page,
});

const exists = await this.orders.exists({ where: { id } }); // no rows loaded
```

- **Source:** https://docs.nestjs.com/llms-full.txt#typeorm
- **Also:** https://docs.nestjs.com/llms-full.txt#production-rules
- **Also:** https://github.com/typeorm/typeorm/blob/a68efbacdfceca3f2b76ffcbdf7de7c1ab8b09a5/packages/typeorm/src/repository/Repository.ts#L533-L540

## NEST-TYPEORM-BP-022 — Size the connection bootstrap retry loop deliberately

- **Applies to:** @nestjs/typeorm 12 (retryAttempts, retryDelay, toRetry, verboseRetryLog)
- **Severity:** should
- **When:** The service starts before the database is reachable (container orchestration, rolling deploys) or you tune startup latency.
- **Guidance:** createDataSourceFactory wraps the whole creation + initialize step in handleRetry(): retryAttempts defaults to 10 including the first attempt, retryDelay to 3000 ms, verboseRetryLog to false. Each failed attempt logs `Unable to connect to the database. Retrying (n)...`, with ` (<name>)` for a named data source, and the last error is rethrown once `errorCount + 1 >= retryAttempts`. So the defaults mean up to ~27 s of delay before an unreachable database fails the bootstrap - usually what you want behind a load balancer, rarely what you want in a CLI command or a test. The loop repeats every error, also wrong entity metadata or a failing migration. Supply toRetry when only some errors are worth retrying (for example refuse to retry on authentication failures), and remember the options are part of TypeOrmModuleOptions, so they can be computed inside the forRootAsync() factory.
- **Avoid:** Leaving the 10 x 3000 ms defaults for short-lived processes, or retrying errors that can never succeed (bad password, wrong database name).
- **Prefer:** Explicit retryAttempts/retryDelay per process type, plus toRetry for non-retryable errors.
- **Checklist:**
  - retryAttempts and retryDelay are set explicitly where the defaults do not fit.
  - toRetry excludes permanent failures (authentication, unknown database).
  - verboseRetryLog is enabled when retry messages must include the driver message.
  - Startup time budget is understood: attempts x delay before bootstrap fails.

```ts
TypeOrmModule.forRootAsync({
  useFactory: () => ({
    type: 'postgres',
    url: process.env.DATABASE_URL!,
    retryAttempts: 5,
    retryDelay: 1000,
    verboseRetryLog: true,
    toRetry: (err) => !/password authentication failed/i.test(err.message),
  }),
}),
```

- **Source:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/common/typeorm.utils.ts#L141-L179
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/interfaces/typeorm-options.interface.ts#L13-L30
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/tests/unit/handle-retry.spec.ts#L21-L44
