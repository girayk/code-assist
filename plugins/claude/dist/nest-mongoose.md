# nest-mongoose 12.0.2

These checks apply to @nestjs/mongoose 12.0.2. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include mongooseRegistration.

https://github.com/nestjs/mongoose/blob/4a5d99a9b068ec7e7d37550414783af246b21917/lib/mongoose-core.module.ts#L71-L95
https://github.com/nestjs/mongoose/blob/4a5d99a9b068ec7e7d37550414783af246b21917/lib/mongoose-core.module.ts#L130-L155
https://github.com/nestjs/mongoose/blob/4a5d99a9b068ec7e7d37550414783af246b21917/lib/common/mongoose.utils.ts#L32-L62
https://github.com/nestjs/mongoose/blob/4a5d99a9b068ec7e7d37550414783af246b21917/lib/mongoose.module.ts
https://github.com/nestjs/mongoose/blob/4a5d99a9b068ec7e7d37550414783af246b21917/lib/mongoose.providers.ts
https://github.com/nestjs/mongoose/blob/4a5d99a9b068ec7e7d37550414783af246b21917/lib/common/mongoose.decorators.ts
https://github.com/nestjs/mongoose/blob/4a5d99a9b068ec7e7d37550414783af246b21917/lib/common/mongoose.utils.ts
## NEST-MONGOOSE-001

MongooseModule.forFeature expects an array of model definitions.
Pass an array of model definitions.

https://github.com/nestjs/mongoose/blob/49d389771c22e414dd96a574b0b0bf15c574cf93/lib/mongoose.providers.ts#L78-L87

## NEST-MONGOOSE-003

MongooseModule.forFeatureAsync expects an array of async model factory definitions; a nullish or non-array value is rejected by the provider builder before Nest can resolve anything.
Pass an array of { name, useFactory, inject?, imports?, collection?, discriminators?, waitForModelInit? } entries, or omit the argument for an empty feature.

https://github.com/nestjs/mongoose/blob/49d389771c22e414dd96a574b0b0bf15c574cf93/lib/mongoose.providers.ts#L116-L124

## NEST-MONGOOSE-004

MongooseModule.forRootAsync() reads connectionName from its options at once, so a call without options throws a TypeError while the module file is loaded.
Pass an object such as { useFactory: () => ({ uri }) } with optional imports/inject/connectionName, or { useClass } / { useExisting } for a MongooseOptionsFactory. Use MongooseModule.forRoot(uri) when the connection string is already known.

https://github.com/nestjs/mongoose/blob/49d389771c22e414dd96a574b0b0bf15c574cf93/lib/mongoose-core.module.ts#L105-L111

## NEST-MONGOOSE-005

Advisory only. This check cannot block a change.

InjectModel builds its injection token from the model name it is given ("<name>Model" or "<connection>Connection/<name>Model"); without a non-empty name the token cannot match any provider that forFeature/forFeatureAsync registers.
Pass the registered model name, e.g. @InjectModel(Cat.name) or @InjectModel(Cat.name, 'cats').

https://github.com/nestjs/mongoose/blob/49d389771c22e414dd96a574b0b0bf15c574cf93/lib/common/mongoose.utils.ts#L9-L14

## NEST-MONGOOSE-006

SchemaFactory.createForClass delegates to DefinitionsFactory.createForClass, which throws when the target class is missing: 'Target class "undefined" passed in to the "DefinitionsFactory#createForClass()" method is "undefined".'
Pass the @Schema() decorated class, e.g. SchemaFactory.createForClass(Cat).

https://github.com/nestjs/mongoose/blob/49d389771c22e414dd96a574b0b0bf15c574cf93/lib/factories/definitions.factory.ts#L18-L23

## NEST-MONGOOSE-002

Advisory only. This check cannot block a change.

Check that the model name is visible to the owning module on the requested Mongoose connection.
Register the model with MongooseModule.forFeature on the requested connection, or make its model provider visible through a module import.

https://github.com/nestjs/mongoose/blob/49d389771c22e414dd96a574b0b0bf15c574cf93/lib/mongoose.module.ts#L35-L44
https://github.com/nestjs/mongoose/blob/49d389771c22e414dd96a574b0b0bf15c574cf93/tests/e2e/mongoose.spec.ts#L12-L32

## Best practices

Architectural and usage practices backed by official upstream documentation for @nestjs/mongoose. Follow these before designing schemas, modules, or integrations.

### Core practices

#### NEST-MONGOOSE-BP-001 — Build the connection options from configuration, never from a hardcoded URI

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** must
- **When:** The root module registers the connection with forRoot() or forRootAsync().
- **Guidance:** forRoot(uri, options) stores the URI in the connection provider's factory and hands it to mongoose.createConnection() when the provider is instantiated, so a URI written in source is a production credential in version control. Use forRootAsync() with the options object: useFactory (plus imports/inject) or useClass/useExisting with a class implementing MongooseOptionsFactory. Read the URI with ConfigService.getOrThrow() so a missing variable stops startup at once with the config error; with get() the module first retries createConnection(undefined) for all its attempts, and return the connection tuning options (retryAttempts, retryDelay, serverSelectionTimeoutMS, tls/auth options) from the same object so the URI and its credentials can never drift apart. connectionName is not part of MongooseModuleFactoryOptions: it belongs on the async options object, next to useFactory, not in the returned value.
- **Avoid:** MongooseModule.forRoot('mongodb://user:pass@host/db') committed in AppModule, or a literal fallback URI such as process.env.MONGODB_URI || 'mongodb://localhost/test' in production code.
- **Prefer:** MongooseModule.forRootAsync({ imports: [ConfigModule], inject: [ConfigService], useFactory: (config: ConfigService) => ({ uri: config.getOrThrow<string>('MONGODB_URI') }) })
- **Checklist:**
  - No MongoDB URI literal anywhere in src/, including test-only fallbacks used in production paths.
  - The URI and its auth/TLS options are read from the same config object.
  - getOrThrow (not get) is used so a missing variable aborts bootstrap.
  - connectionName, when needed, is set on the async options and not in the factory result.

```ts
@Module({
  imports: [
    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        uri: config.getOrThrow<string>('MONGODB_URI'),
        retryAttempts: 5,
        serverSelectionTimeoutMS: 5000,
      }),
    }),
  ],
})
export class AppModule {}
```

- **Source:** https://docs.nestjs.com/llms-full.txt#mongodb
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose-core.module.ts#L105-L156
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/interfaces/mongoose-options.interface.ts#L44-L61
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration

#### NEST-MONGOOSE-BP-002 — Derive connection and model tokens instead of typing them

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** should
- **When:** A custom provider, factory inject array, guard or test double needs the connection or model token.
- **Guidance:** getConnectionToken(name?) returns the constant 'DatabaseConnection' when the name is omitted, empty or already 'DatabaseConnection', and '<name>Connection' otherwise. getModelToken(model, connectionName?) returns '<model>Model' when the connection name is omitted and '<connectionToken>/<model>Model' when one is passed (also for '' and 'DatabaseConnection'), so the same model name registered on two connections yields two different tokens and an omitted name never matches a named connection. @InjectModel(name, connectionName) and @InjectConnection(name) are thin Inject() wrappers over exactly these functions, so any hand-written token string is a copy that can drift; a typo resolves to nothing and surfaces only at bootstrap as an unresolved dependency. Call the functions in custom providers, in useFactory inject arrays, and in test overrides.
- **Avoid:** { provide: 'DatabaseConnection', useValue: conn } or @Inject('CatModel') with a literal token string.
- **Prefer:** inject: [getConnectionToken('cats')], @InjectModel(Cat.name, 'cats'), provide: getModelToken(Cat.name)
- **Checklist:**
  - No token string containing 'Model' or 'Connection' is written by hand.
  - Custom providers inject getConnectionToken(...)/getModelToken(...) results.
  - Test overrides use getModelToken(...) with the same name and connection as the module.
  - The connection name passed to getModelToken matches the one passed to forFeature.

```ts
// the root module registers forRoot(uri, { connectionName: 'cats' })
@Module({
  imports: [MongooseModule.forFeature([{ name: Cat.name, schema: CatSchema }], 'cats')],
  providers: [
    {
      provide: CatsHealth,
      useFactory: (connection: Connection) => new CatsHealth(connection),
      inject: [getConnectionToken('cats')],
    },
    {
      provide: CatsRepository,
      useFactory: (model: Model<Cat>) => new CatsRepository(model),
      inject: [getModelToken(Cat.name, 'cats')],
    },
  ],
})
export class CatsModule {}
```

- **Source:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/common/mongoose.utils.ts#L9-L23
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/common/mongoose.decorators.ts#L7-L14
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose.constants.ts#L1-L3
- **Also:** https://docs.nestjs.com/llms-full.txt#mongodb

#### NEST-MONGOOSE-BP-003 — Let Nest close the Mongoose connection in its own shutdown hook

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** should
- **When:** The application registers one or more connections and must shut down cleanly.
- **Guidance:** MongooseCoreModule is a @Global() module that implements onApplicationShutdown(): it resolves the connection token from ModuleRef and awaits connection.close() when something is registered under it. Nest only runs that hook when shutdown hooks actually run (app.enableShutdownHooks() for process signals, app.close() in tests and bootstrap), so wire them up rather than adding a close() call of your own: a second close() in a service's onModuleDestroy races with in-flight queries and with the module's own close. Because the provider token is the connection token, registering two connections under the same name (or two unnamed ones) opens both and closes both, but every consumer gets the same one of them, so the other is never used.
- **Avoid:** mongoose.disconnect() or connection.close() inside an onModuleDestroy handler that already runs next to the module's shutdown hook.
- **Prefer:** app.enableShutdownHooks() in main.ts and await app.close() in tests; no manual close() in application code.
- **Checklist:**
  - main.ts calls app.enableShutdownHooks() or relies on app.close().
  - No service calls connection.close() or mongoose.disconnect().
  - Every connection has a unique name when more than one is registered.
  - End-to-end tests call await app.close().

```ts
async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  await app.listen(3000);
}

// in tests
afterEach(async () => {
  await app.close();
});
```

- **Source:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose-core.module.ts#L234-L239
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose-core.module.ts#L31-L37
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose-core.module.ts#L94-L102
- **Also:** https://docs.nestjs.com/llms-full.txt#lifecycle-events

#### NEST-MONGOOSE-BP-004 — Meet the v12 runtime floor: ESM-only package, Nest 11/12 and Mongoose 7-9

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** should
- **When:** Upgrading to @nestjs/mongoose 12 or bundling it into an application.
- **Guidance:** The published package is type: module with a single exports entry ('.' -> dist/index.js plus dist/index.d.ts) and declares peers @nestjs/common and @nestjs/core ^11.0.0 || ^12.0.0, mongoose ^7.0.0 || ^8.0.0 || ^9.0.0 and rxjs ^7.0.0; the 12.0.x line is developed and tested against mongoose 9 and Nest 12. A CommonJS build can require() the package only on a Node.js version that loads ES modules with require() (20.19+, 22.12+); older ones fail with ERR_REQUIRE_ESM. A mongoose pin below 7 or a Nest 10 app is outside the declared peers. Import only from the package root - a deep path fails with ERR_PACKAGE_PATH_NOT_EXPORTED - and expect the whole public surface there: MongooseModule, InjectModel, InjectConnection, getModelToken, getConnectionToken, Schema, Prop, SchemaFactory, DefinitionsFactory, VirtualsFactory, CannotDetermineTypeError, Virtual, raw, ParseObjectIdPipe, IsObjectIdPipe.
- **Avoid:** A CommonJS build on a Node.js version without require() of ES modules, a mongoose@6 lockfile entry, or deep imports such as @nestjs/mongoose/dist/lib/decorators.
- **Prefer:** "type": "module" in the app, mongoose ^9, @nestjs/core ^12, and root imports from '@nestjs/mongoose'.
- **Checklist:**
  - package.json declares mongoose ^7/^8/^9 and @nestjs/core ^11/^12.
  - The build output is ESM, or it runs on a Node.js version that supports require() of ES modules.
  - Every import comes from '@nestjs/mongoose', with no dist/ subpaths.
  - No code depends on internals that are not exported from lib/index.ts.

```json
{
  "type": "module",
  "dependencies": {
    "@nestjs/common": "^12.0.0",
    "@nestjs/core": "^12.0.0",
    "@nestjs/mongoose": "^12.0.2",
    "mongoose": "^9.0.0",
    "rxjs": "^7.0.0"
  }
}
```

- **Source:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/package.json#L62-L67
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/package.json#L17-L25
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/package.json#L44-L56
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/index.ts#L1-L8
- **Also:** https://docs.nestjs.com/llms-full.txt#mongodb
- **Also:** https://nodejs.org/api/modules.html#loading-ecmascript-modules-using-require

#### NEST-MONGOOSE-BP-005 — Choose waitForModelInit deliberately instead of letting index builds fail silently

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** should
- **When:** Schemas declare unique or otherwise build-critical indexes and the app must not serve traffic before they exist.
- **Guidance:** By default a model provider resolves as soon as Mongoose compiles the model: Nest never waits for Model.init(), so a unique index that cannot be built over existing duplicates, a conflicting index option or a missing permission is swallowed in the background and the app serves requests anyway. Set waitForModelInit: true in the connection options to make every model provider await Model.init() before resolving, or set it on a single forFeature()/forFeatureAsync() entry where it overrides the connection setting in either direction; a model's discriminators follow the model's setting. A failed build then fails startup with the driver error (for example E11000). Two caveats are built into the provider: the wait is skipped while the connection is not yet open (lazyConnection: true), and with autoIndex: false nothing is built, so there is nothing to wait for.
- **Avoid:** Relying on the default (off) for a model whose unique index is a correctness guarantee, or setting waitForModelInit: true while autoIndex is disabled and expecting indexes to be built.
- **Prefer:** waitForModelInit: true on the connection plus a per-model override for models whose indexes are built by a release step.
- **Checklist:**
  - Models whose indexes gate correctness set waitForModelInit: true.
  - Models whose indexes are built by a release step set autoIndex: false / waitForModelInit: false.
  - Startup failure on a duplicate key (E11000) is intended and observed in a test.
  - lazyConnection: true deployments do not rely on waitForModelInit.

```ts
@Module({
  imports: [
    MongooseModule.forRoot(process.env.MONGODB_URI!, { waitForModelInit: true }),
    MongooseModule.forFeature([
      { name: Cat.name, schema: CatSchema },
      { name: Audit.name, schema: AuditSchema, waitForModelInit: false },
    ]),
  ],
})
export class AppModule {}
```

- **Source:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose.providers.ts#L14-L33
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose.providers.ts#L101-L110
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/interfaces/mongoose-options.interface.ts#L16-L29
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/tests/e2e/model-init.spec.ts#L119-L133
- **Also:** https://docs.nestjs.com/llms-full.txt#mongodb

#### NEST-MONGOOSE-BP-006 — Register the connection once and let feature modules own their models

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** should
- **When:** Several modules need the same or different models.
- **Guidance:** forRoot()/forRootAsync() return a dynamic module that imports MongooseCoreModule, a @Global() module owning the connection provider under the connection token, so calling it from more than one module creates extra providers under the same token and the documentation warns that unnamed or equally named connections override each other. Call it once in the root module. forFeature()/forFeatureAsync() return a dynamic module whose providers and exports are the model providers of that module only, so a model is visible only to the module that imports the feature. Another module can inject it when the owner lists MongooseModule in its exports and that module imports the owner. Re-importing the same feature is safe and idempotent: the provider returns connection.models[name] when the model already exists, and the async provider turns Mongoose's OverwriteModelError into the existing model.
- **Avoid:** MongooseModule.forRoot() in every feature module, or injecting a model in a module that neither registered it with forFeature nor imports the module that did.
- **Prefer:** One forRootAsync() in AppModule; forFeature([{ name: Cat.name, schema: CatSchema }]) in CatsModule; other modules import CatsModule, which exports CatsService or MongooseModule.
- **Checklist:**
  - Exactly one forRoot/forRootAsync call in the application (per connection name).
  - Each model is registered with forFeature in the module that owns it.
  - Consumers import the owning module instead of re-registering the model.
  - Exported modules/models are documented, since exports are the public surface.

```ts
@Module({
  imports: [MongooseModule.forFeature([{ name: Cat.name, schema: CatSchema }])],
  providers: [CatsService],
  exports: [CatsService], // add MongooseModule to let importers inject the model
})
export class CatsModule {}

@Module({ imports: [CatsModule], providers: [OrdersService] })
export class OrdersModule {}
```

- **Source:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose.module.ts#L18-L45
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose-core.module.ts#L31-L37
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose.providers.ts#L101-L110
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/tests/e2e/feature-reimport.spec.ts#L53-L64
- **Also:** https://docs.nestjs.com/llms-full.txt#mongodb

### Topic guides

Before working on a topic below, use Read on the corresponding topic guide next to this file:

#### schemas-and-models (`nest-mongoose/schemas-and-models.md`)

- **NEST-MONGOOSE-BP-007**: Declare every schema as an @Schema() class plus SchemaFactory.createForClass
- **NEST-MONGOOSE-BP-008**: Give @Prop() an explicit type for arrays, subdocuments, unions and refs
- **NEST-MONGOOSE-BP-009**: Use discriminators to keep a polymorphic family in one collection
- **NEST-MONGOOSE-BP-010**: Build indexes from a release step, not from every application process
- **NEST-MONGOOSE-BP-011**: Make list queries index-backed, deterministic and lean
- **NEST-MONGOOSE-BP-012**: Model embedded documents and raw definitions explicitly

#### connections-and-transactions (`nest-mongoose/connections-and-transactions.md`)

- **NEST-MONGOOSE-BP-013**: Name every connection once there are two, and repeat the name everywhere
- **NEST-MONGOOSE-BP-014**: Run multi-document writes in a session taken from the injected connection
- **NEST-MONGOOSE-BP-015**: Reject malformed ObjectIds at the edge with the shipped pipes
- **NEST-MONGOOSE-BP-016**: Size retryAttempts, retryDelay and serverSelectionTimeoutMS for the environment
- **NEST-MONGOOSE-BP-017**: Use onConnectionCreate and connectionFactory for connection-wide hooks and plugins

#### hooks-and-plugins (`nest-mongoose/hooks-and-plugins.md`)

- **NEST-MONGOOSE-BP-018**: Register pre/post hooks before the model is compiled, with forFeatureAsync when they need injection
- **NEST-MONGOOSE-BP-019**: Use function expressions for hooks and getters, arrow functions for refs, and throw to abort a write
- **NEST-MONGOOSE-BP-020**: Attach plugins per schema in forFeatureAsync, or once per connection in connectionFactory
- **NEST-MONGOOSE-BP-021**: Expose derived values as @Virtual() instead of stored columns
- **NEST-MONGOOSE-BP-022**: Know what re-importing the same feature does to your schema
- **NEST-MONGOOSE-BP-023**: Override models in tests with the derived token, and close the module afterwards
