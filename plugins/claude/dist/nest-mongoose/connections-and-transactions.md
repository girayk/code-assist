# nest-mongoose 12.0.2 — connections-and-transactions

Official best practices for @nestjs/mongoose (connections-and-transactions). Read the linked upstream sources before implementing this area.

## NEST-MONGOOSE-BP-013 — Name every connection once there are two, and repeat the name everywhere

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** must
- **When:** The application talks to two or more MongoDB databases or wants a second isolated connection.
- **Guidance:** Each forRoot(uri, { connectionName }) / forRootAsync({ connectionName, ... }) call creates its own connection provider under getConnectionToken(name). The documentation makes the name mandatory once there is more than one connection and warns that unnamed or equally named connections override each other. Every consumer must name the same connection: forFeature([...], 'cats'), @InjectModel(Cat.name, 'cats'), @InjectConnection('cats'), or getConnectionToken('cats')/getModelToken(Cat.name, 'cats') in a custom provider. An omitted name means the default connection ('DatabaseConnection') and never matches a named one, so a model registered on 'cats' cannot be injected without the name; connectionName is excluded from MongooseModuleFactoryOptions, so it sits on the async options object, not in the factory's return value.
- **Avoid:** forFeature([{ name: Cat.name, schema: CatSchema }], 'cats') consumed by @InjectModel(Cat.name), or two unnamed forRoot() calls.
- **Prefer:** Register the model and inject it with the same connection name: @InjectModel(Cat.name, 'cats') and @InjectConnection('cats').
- **Checklist:**
  - Every connection has a unique, non-empty connectionName when more than one is registered.
  - Every forFeature/forFeatureAsync call for that model passes the same name.
  - Every @InjectModel/@InjectConnection for that database passes the same name.
  - Custom providers use getConnectionToken(name)/getModelToken(name, connectionName).

```ts
@Module({
  imports: [
    MongooseModule.forRoot(process.env.CATS_URI!, { connectionName: 'cats' }),
    MongooseModule.forRoot(process.env.USERS_URI!, { connectionName: 'users' }),
    MongooseModule.forFeature([{ name: Cat.name, schema: CatSchema }], 'cats'),
  ],
})
export class AppModule {}

@Injectable()
export class CatsService {
  constructor(
    @InjectModel(Cat.name, 'cats') private readonly catModel: Model<Cat>,
    @InjectConnection('cats') private readonly connection: Connection,
  ) {}
}
```

- **Source:** https://docs.nestjs.com/llms-full.txt#mongodb
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose-core.module.ts#L105-L111
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose.module.ts#L35-L45
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/common/mongoose.utils.ts#L9-L23
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/interfaces/mongoose-options.interface.ts#L52-L61

## NEST-MONGOOSE-BP-014 — Run multi-document writes in a session taken from the injected connection

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** must
- **When:** One operation must write to several documents or collections atomically.
- **Guidance:** Inject the connection with @InjectConnection() - with the connection name for a named connection - and call connection.startSession(), not mongoose.startSession(): the injected connection is the one Nest created and closes, while the global default connection is never opened, so mongoose.startSession() times out after 10 seconds, and the driver rejects a session of another client. Run the work through session.withTransaction(async () => { ... }) so the driver commits, aborts and retries on transient transaction errors, and pass { session } to every read and write inside the callback; a query that omits it executes outside the transaction and is not rolled back. Always await session.endSession() in a finally block. Remember transactions require a replica set / mongos, and that MongoDB before 4.4 cannot create a collection inside a transaction.
- **Avoid:** mongoose.startSession() in a service, or session.startTransaction() followed by writes that forget { session }.
- **Prefer:** const session = await this.connection.startSession(); try { await session.withTransaction(async () => { ... { session } ... }); } finally { await session.endSession(); }
- **Checklist:**
  - The session comes from the injected Connection, with the right connection name.
  - Every query inside the transaction passes { session }.
  - withTransaction is used so transient errors are retried.
  - endSession() runs in a finally block.
  - The deployment target is a replica set or mongos.

```ts
@Injectable()
export class OrdersService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Order.name) private readonly orderModel: Model<Order>,
    @InjectModel(Stock.name) private readonly stockModel: Model<Stock>,
  ) {}

  async place(order: OrderDto) {
    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        await this.orderModel.create([order], { session });
        await this.stockModel.updateOne({ sku: order.sku }, { $inc: { reserved: 1 } }, { session });
      });
    } finally {
      await session.endSession();
    }
  }
}
```

- **Source:** https://docs.nestjs.com/llms-full.txt#mongodb
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/common/mongoose.decorators.ts#L13-L14
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/common/mongoose.utils.ts#L19-L23
- **Also:** https://www.mongodb.com/docs/manual/core/transactions/

## NEST-MONGOOSE-BP-015 — Reject malformed ObjectIds at the edge with the shipped pipes

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** should
- **When:** A handler accepts a document id from the request and passes it to a model query.
- **Guidance:** Mongoose converts a route id to an ObjectId when it builds the query, and when the string is not one it throws a CastError that reaches the client as a 500 - the server looks broken when the request was. ParseObjectIdPipe and IsObjectIdPipe both call Types.ObjectId.isValid(value) and throw BadRequestException("Invalid ObjectId: '<value>' is not a valid MongoDB ObjectId") for a value that fails; ParseObjectIdPipe returns a Types.ObjectId, IsObjectIdPipe returns the original string after validation. Pick one on the parameter (or validate with the same check in a custom pipe) so a bad id is a 400 before any query runs, and answer 404 for a well-formed id that matches no document. With Mongoose 8 and 9 only a 24-hex string passes; with Mongoose 7 ObjectId.isValid also accepts any 12-character string, so validate the 24-hex pattern explicitly there.
- **Avoid:** Passing req.params.id straight into findById() and mapping the resulting CastError to 500.
- **Prefer:** @Param('id', ParseObjectIdPipe) id: Types.ObjectId, plus a 404 when the lookup returns null.
- **Checklist:**
  - Every :id parameter that reaches a query is validated (pipe or schema).
  - A malformed id answers 400, an unknown id answers 404.
  - ObjectId construction happens in one place (the pipe or a mapper).
  - With Mongoose 7, the 24-hex form is validated as well.

```ts
@Get(':id')
async findOne(@Param('id', ParseObjectIdPipe) id: Types.ObjectId) {
  const cat = await this.catsService.findById(id);
  if (!cat) {
    throw new NotFoundException('Cat not found');
  }
  return cat;
}
```

- **Source:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/pipes/parse-object-id.pipe.ts#L5-L16
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/pipes/is-object-id.pipe.ts#L5-L16
- **Also:** https://docs.nestjs.com/llms-full.txt#mongodb-crud-api

## NEST-MONGOOSE-BP-016 — Size retryAttempts, retryDelay and serverSelectionTimeoutMS for the environment

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** should
- **When:** The database can be unreachable at boot (rolling deploys, CI, local development).
- **Guidance:** The connection provider wraps connection creation in defer(...) piped through handleRetry(retryAttempts, retryDelay, verboseRetryLog): defaults are 9 attempts and a 3000 ms delay, every failure logs 'Unable to connect to the database.' with the stack trace (verboseRetryLog also puts the driver message into that line), the retry is announced as 'Retrying (n)...' only when another attempt follows, and the final error is rethrown - through connectionErrorFactory if supplied - aborting bootstrap. An unreachable host therefore costs about retryAttempts x serverSelectionTimeoutMS plus the delays before the process dies, close to five minutes with the defaults: lower retryAttempts in tests and CI, and pair a raised attempt count with a small retryDelay in production. The module consumes uri, retryAttempts, retryDelay, connectionFactory, connectionErrorFactory, lazyConnection, onConnectionCreate, verboseRetryLog and waitForModelInit; everything else is forwarded to mongoose.createConnection as ConnectOptions, so set serverSelectionTimeoutMS there to make each attempt fail fast.
- **Avoid:** Leaving the defaults in CI (about five minutes for an unreachable host), or raising retryAttempts without setting serverSelectionTimeoutMS.
- **Prefer:** retryAttempts: 3, retryDelay: 1000, serverSelectionTimeoutMS: 5000 in tests/CI; a longer attempt budget with a short delay in production.
- **Checklist:**
  - Connection options set retryAttempts/retryDelay appropriate to the environment.
  - serverSelectionTimeoutMS is set so one attempt cannot hang for the 30 s default.
  - verboseRetryLog is on where the driver message should be in the log line; the stack trace is always logged.
  - connectionErrorFactory, if used, returns the error object that should abort bootstrap.

```ts
MongooseModule.forRootAsync({
  useFactory: () => ({
    uri: process.env.MONGODB_URI!,
    retryAttempts: process.env.NODE_ENV === 'production' ? 9 : 2,
    retryDelay: process.env.NODE_ENV === 'production' ? 3000 : 500,
    serverSelectionTimeoutMS: 5000,
    verboseRetryLog: process.env.NODE_ENV !== 'production',
  }),
})
```

- **Source:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/common/mongoose.utils.ts#L29-L33
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/common/mongoose.utils.ts#L43-L62
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose-core.module.ts#L43-L93
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/tests/e2e/handle-retry.spec.ts#L22-L32

## NEST-MONGOOSE-BP-017 — Use onConnectionCreate and connectionFactory for connection-wide hooks and plugins

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** should
- **When:** Connection lifecycle events must be observed, or a Mongoose plugin must apply to every schema on a connection.
- **Guidance:** createMongooseConnection() calls mongoose.createConnection(uri, options) and then invokes onConnectionCreate(connection) before the connection opens, so listeners registered there see connected, open, disconnected, reconnected and disconnecting. With lazyConnection the connection object is returned as is; otherwise the provider awaits connection.asPromise(). connectionFactory(connection, name) then runs on that object and its return value is what the DI token exposes - the place to call connection.plugin(...) once for all models, provided you return the connection. Both callbacks are stripped from the options object handed to mongoose.createConnection. Per-schema hooks and plugins belong on the schema instead, because Mongoose cannot register them after a model is compiled.
- **Avoid:** connection.on('connected', ...) in a service constructor, which registers late and again for every instance.
- **Prefer:** onConnectionCreate for listeners and connectionFactory for connection-wide plugins, both returned from the forRootAsync factory.
- **Checklist:**
  - Lifecycle listeners are registered in onConnectionCreate, not in services.
  - connectionFactory calls connection.plugin(...) and returns the connection.
  - Per-schema plugins are registered on the schema (forFeatureAsync), not globally.
  - Nothing relies on the connection being open inside onConnectionCreate.

```ts
MongooseModule.forRootAsync({
  useFactory: () => ({
    uri: process.env.MONGODB_URI!,
    onConnectionCreate: (connection: Connection) => {
      connection.on('connected', () => logger.log('mongo connected'));
      connection.on('disconnected', () => logger.warn('mongo disconnected'));
      return connection;
    },
    connectionFactory: (connection: Connection) => {
      connection.plugin(autopopulate);
      return connection;
    },
  }),
})
```

- **Source:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose-core.module.ts#L215-L232
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose-core.module.ts#L56-L85
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/interfaces/mongoose-options.interface.ts#L12-L15
- **Also:** https://docs.nestjs.com/llms-full.txt#mongodb
