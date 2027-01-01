# nest-typeorm 12.0.3 — transactions-and-migrations

Official best practices for @nestjs/typeorm (transactions-and-migrations). Read the linked upstream sources before implementing this area.

## NEST-TYPEORM-BP-012 — Inside a transaction use the transaction-bound EntityManager, not an injected repository

- **Applies to:** @nestjs/typeorm 12 + TypeORM 0.3/1.0 transactions
- **Severity:** must
- **When:** A service wraps several writes in dataSource.transaction() or in a QueryRunner and the write goes through @InjectRepository().
- **Guidance:** The repository providers created by forFeature() are built once from the data source's global manager (inject: [dataSource], then dataSource.manager), so a repository call inside a transaction callback runs on a different connection than the transaction: it commits on its own, is not rolled back, and can deadlock on rows the transaction already locked. Real transactional work must use the EntityManager handed to the callback (manager.save(...), manager.getRepository(Entity)) or queryRunner.manager. The same applies to subscribers and to any helper that injects a repository - pass the manager down instead.
- **Avoid:** await dataSource.transaction(async () => { await this.users.save(user); }) with an injected repository.
- **Prefer:** await dataSource.transaction(async (manager) => { await manager.save(user); await manager.getRepository(Audit).insert(row); }).
- **Checklist:**
  - No injected repository or EntityManager is used inside a transaction callback.
  - All writes in the transaction use the `manager` parameter (or queryRunner.manager).
  - Helper methods that run in a transaction accept an EntityManager argument.
  - A test that throws mid-transaction runs on the production database type; SQLite has one connection and hides the mistake.

```ts
@Injectable()
export class UsersService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async register(user: User, audit: Audit) {
    // manager is bound to the transaction; repositories are not
    return this.dataSource.transaction(async (manager) => {
      const saved = await manager.save(user);
      await manager.getRepository(Audit).insert({ ...audit, userId: saved.id });
      return saved;
    });
  }
}
```

- **Source:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/typeorm.providers.ts#L14-L32
- **Also:** https://docs.nestjs.com/llms-full.txt#typeorm
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/typeorm-core.module.ts#L208-L216

## NEST-TYPEORM-BP-013 — Always release a manually created QueryRunner in a finally block

- **Applies to:** @nestjs/typeorm 12 + TypeORM 0.3/1.0
- **Severity:** must
- **When:** You create a transaction with dataSource.createQueryRunner() to control commit and rollback yourself.
- **Guidance:** A QueryRunner takes a connection out of the pool. Only the callback form of DataSource.transaction() returns it automatically; a runner you created by hand holds its connection until release() is awaited, even after commitTransaction() or rollbackTransaction(). A path that throws before rollback - or a `return` inside try - leaks the connection, and once the pool is exhausted every request waits, with pg forever unless connectTimeoutMS is set. The safe shape is try { connect, startTransaction, ...commitTransaction() } catch { roll back when isTransactionActive; throw } finally { await release() }. Because the runner owns the manager you must route every write through queryRunner.manager. A small QueryRunnerFactory interface makes this testable without mocking the whole DataSource.
- **Avoid:** const qr = ds.createQueryRunner(); await qr.connect(); await qr.startTransaction(); ... without finally { await qr.release(); }.
- **Prefer:** try/catch/finally with await queryRunner.release(), or the callback form DataSource.transaction() which does it for you.
- **Checklist:**
  - Every createQueryRunner() has a matching awaited release().
  - rollbackTransaction() runs in the catch path and the error is rethrown.
  - All writes inside the transaction go through queryRunner.manager.
  - Tests exercise the error path and assert the runner was released.

```ts
const queryRunner = this.dataSource.createQueryRunner();
try {
  await queryRunner.connect();
  await queryRunner.startTransaction();
  await queryRunner.manager.save(users[0]);
  await queryRunner.manager.save(users[1]);
  await queryRunner.commitTransaction();
} catch (err) {
  if (queryRunner.isTransactionActive) {
    await queryRunner.rollbackTransaction();
  }
  throw err;
} finally {
  await queryRunner.release(); // always, even when commit threw
}
```

- **Source:** https://docs.nestjs.com/llms-full.txt#typeorm
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/typeorm.providers.ts#L14-L32
- **Also:** https://node-postgres.com/apis/pool

## NEST-TYPEORM-BP-014 — Keep transactions short and set the isolation level explicitly for read-modify-write paths

- **Applies to:** @nestjs/typeorm 12 + TypeORM 0.3/1.0
- **Severity:** should
- **When:** A transaction performs a read followed by a write on the same rows (balance, inventory, sequence counter) or calls out to the network inside the transaction.
- **Guidance:** A transaction holds locks and a pool connection for as long as the callback runs, so HTTP calls, file uploads and slow queries inside dataSource.transaction() turn under load into pool exhaustion and lock waits. Keep the callback to the writes it needs. For read-modify-write, the default isolation level of the database may still allow lost updates; pass the level explicitly (`SERIALIZABLE`, or `REPEATABLE READ` on PostgreSQL) as the first argument of transaction() or `queryRunner.startTransaction('SERIALIZABLE')`, and retry on serialization failure (error code 40001 on PostgreSQL), or lock the row with `lock: { mode: 'pessimistic_write' }`. Publish side effects (events, jobs, e-mails) after the commit - ideally from a transactional outbox table written in the same transaction - so a rollback never leaves an external effect behind.
- **Avoid:** await dataSource.transaction(async (m) => { await m.save(x); await this.http.post(...); await m.save(y); }) with no isolation level.
- **Prefer:** Short callbacks with an explicit isolation level, retry on serialization failure, and side effects published after the commit.
- **Checklist:**
  - No network or filesystem I/O inside the transaction callback.
  - Read-modify-write paths set the isolation level explicitly and retry on serialization errors.
  - Domain events/jobs are published after commit (or from an outbox written in the transaction).
  - The transaction callback holds no locks longer than the writes it needs.

```ts
// on error code 40001 run the whole call again
await this.dataSource.transaction('SERIALIZABLE', async (manager) => {
  const account = await manager.getRepository(Account).findOneByOrFail({ id });
  account.balance -= amount;
  await manager.save(account);
  await manager.getRepository(Outbox).insert({ topic: 'transfer', payload: { id } });
});
// publish the outbox row (or the event) after the commit
await this.outbox.publishPending();
```

- **Source:** https://docs.nestjs.com/llms-full.txt#typeorm
- **Also:** https://docs.nestjs.com/llms-full.txt#transactional-outbox
- **Also:** https://www.postgresql.org/docs/current/transaction-iso.html

## NEST-TYPEORM-BP-015 — Set synchronize: false in production and apply schema changes through migrations

- **Applies to:** @nestjs/typeorm 12 (schema management)
- **Severity:** must
- **When:** The application talks to a database that holds data you cannot lose (staging or production), or you add/rename a column.
- **Guidance:** synchronize: true makes TypeORM alter tables to match your entities at every initialization; it drops columns that the entity no longer has, with their data, and it runs with the privileges of the application user. The supported path is migrations: point `migrations` at the compiled migration files, keep synchronize off, and either run them with the TypeORM CLI (typeorm migration:run) as a deployment step or set migrationsRun: true to apply pending migrations during data source initialization. TypeORM takes no lock for migrations, so use the deployment step when several replicas start together. With manualInitialization: true neither initialization nor migrations run - you then own both calls.
- **Avoid:** synchronize: true in a production or staging configuration, and schema changes made by hand outside a migration.
- **Prefer:** synchronize: false with migrations: ['dist/migrations/*.js'] and migrationsRun: true (or a CLI migration:run deploy step).
- **Checklist:**
  - synchronize is false wherever real data exists.
  - The migrations glob points at compiled files that exist in the deployed build.
  - Either migrationsRun: true or a CLI migration:run step runs before the new version serves traffic.
  - Every schema change has a migration with an up and a down path.

```ts
TypeOrmModule.forRoot({
  type: 'postgres',
  url: process.env.DATABASE_URL!,
  autoLoadEntities: true,
  migrations: ['dist/migrations/*.js'],
  migrationsRun: true,
  synchronize: false,
}),
```

- **Source:** https://docs.nestjs.com/llms-full.txt#typeorm
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/typeorm-core.module.ts#L246-L248
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/interfaces/typeorm-options.interface.ts#L39-L46
- **Also:** https://github.com/typeorm/typeorm/blob/a68efbacdfceca3f2b76ffcbdf7de7c1ab8b09a5/packages/typeorm/src/schema-builder/RdbmsSchemaBuilder.ts#L768-L794

## NEST-TYPEORM-BP-016 — Treat migration classes as plain TypeORM code: no dependency injection inside them

- **Applies to:** @nestjs/typeorm 12 (migrations)
- **Severity:** info
- **When:** You write a migration class and reach for a service, ConfigService or repository from the Nest container.
- **Guidance:** TypeORM instantiates migration classes itself and owns their lifecycle, so they are outside the Nest DI graph: constructor parameters are not injected, providers are not resolvable, and @InjectRepository() does nothing there. Read configuration directly from process.env or pass it through the CLI environment, use the EntityManager/QueryRunner TypeORM hands to up()/down(), and keep the migration self-contained. Entities used inside migrations should be queried through a query runner with raw SQL or a local entity reference, not through the application's repository providers, so the migration still runs unchanged after the entity class is renamed.
- **Avoid:** class AddIndex implements MigrationInterface { constructor(private readonly config: ConfigService) {} } relying on Nest to inject it.
- **Prefer:** Self-contained migrations that read process.env and use queryRunner.manager / raw SQL.
- **Checklist:**
  - No injected constructor parameters in migration classes.
  - Configuration comes from process.env or CLI flags, not ConfigService.
  - up() and down() are symmetric and use queryRunner/queryRunner.manager.
  - The migration does not import application services.

```ts
import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUserIndex1700000000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('CREATE INDEX IF NOT EXISTS idx_user_email ON "user" (email)');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS idx_user_email');
  }
}
```

- **Source:** https://docs.nestjs.com/llms-full.txt#typeorm
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/interfaces/typeorm-options.interface.ts#L7-L46

## NEST-TYPEORM-BP-017 — Write domain events into an outbox inside the transaction and publish after the commit

- **Applies to:** @nestjs/typeorm 12 + transactional outbox
- **Severity:** should
- **When:** A transaction must both change data and trigger an external effect (queue job, webhook, e-mail, event).
- **Guidance:** Emitting an event or enqueueing a job inside the transaction callback makes the external effect independent of the commit: if the transaction rolls back the job still exists, and if the process dies after commit before publishing, the effect is lost. The durable pattern is a transactional outbox: insert a row describing the event with the same manager, commit, then let a dispatcher deliver pending rows and delete or mark them. @nestjs/outbox provides table, relay and inbox for PostgreSQL and MySQL and works with TypeORM. Delivery must be idempotent on the consumer side because the dispatcher can retry after a crash. Nest's durable-workflow guidance applies the same rule to multi-step jobs: persist state in the database inside the transaction, and let the retry loop operate on committed rows.
- **Avoid:** await manager.save(order); await this.queue.add('order.created', order) inside the transaction callback.
- **Prefer:** Insert into an outbox table with manager, commit, then dispatch committed rows with idempotent consumers.
- **Checklist:**
  - No queue.add()/event emit/http call inside the transaction callback.
  - The outbox row is written with the transaction's manager.
  - A dispatcher delivers pending rows and is safe to re-run after a crash.
  - Consumers deduplicate on an event id.

```ts
await this.dataSource.transaction(async (manager) => {
  await manager.save(order);
  await manager.getRepository(Outbox).insert({
    id: randomUUID(),
    topic: 'order.created',
    payload: { orderId: order.id },
  });
});
// after commit
await this.outbox.dispatchPending(); // idempotent consumer on the other side
```

- **Source:** https://docs.nestjs.com/llms-full.txt#transactional-outbox
- **Also:** https://docs.nestjs.com/llms-full.txt#typeorm
