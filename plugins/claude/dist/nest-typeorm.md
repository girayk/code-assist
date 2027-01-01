# nest-typeorm 12.0.3

These checks apply to @nestjs/typeorm 12.0.3. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include repositoryToken, asyncOptionsBinding, entitySchemaName.

https://github.com/nestjs/typeorm/blob/6c21d6b64fec5227b28ae903ab25ecbddb5b17c8/lib/common/typeorm.utils.ts#L42-L76
https://github.com/nestjs/typeorm/blob/6c21d6b64fec5227b28ae903ab25ecbddb5b17c8/tests/unit/typeorm-utils.spec.ts#L5-L33
https://github.com/nestjs/typeorm/blob/6c21d6b64fec5227b28ae903ab25ecbddb5b17c8/lib/typeorm.module.ts
https://github.com/nestjs/typeorm/blob/6c21d6b64fec5227b28ae903ab25ecbddb5b17c8/lib/typeorm.providers.ts
https://github.com/nestjs/typeorm/blob/6c21d6b64fec5227b28ae903ab25ecbddb5b17c8/lib/common/typeorm.decorators.ts
https://github.com/nestjs/typeorm/blob/6c21d6b64fec5227b28ae903ab25ecbddb5b17c8/lib/common/typeorm.utils.ts
https://github.com/nestjs/typeorm/blob/6c21d6b64fec5227b28ae903ab25ecbddb5b17c8/lib/typeorm.constants.ts
## NEST-TYPEORM-004

Advisory only. This check cannot block a change.

The consumer Node.js engine declaration must overlap the range supported by @nestjs/typeorm 12.
Allow Node.js 20.19.0 or later in engines.node, or select a compatible @nestjs/typeorm release.

https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/package.json#L30-L32

## NEST-TYPEORM-001

getRepositoryToken() throws CircularDependencyException when the entity is undefined or null. The usual cause is a circular import.
Pass a defined entity or repository class.

https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/common/typeorm.utils.ts#L44-L50

## NEST-TYPEORM-002

@InjectRepository() throws CircularDependencyException while the class is defined when the entity is undefined or null. The usual cause is a circular import.
Pass a defined entity or repository class.

https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/common/typeorm.utils.ts#L44-L50

## NEST-TYPEORM-005

Advisory only. This check cannot block a change.

TypeOrmModule.forRootAsync needs one of useFactory, useClass or useExisting to build the TypeOrmModuleOptions provider.
Add useFactory (with inject), useClass, or useExisting to the forRootAsync options object.

https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/typeorm-core.module.ts#L170-L206

## NEST-TYPEORM-006

Advisory only. This check cannot block a change.

getRepositoryToken() throws 'EntitySchema must have either "target" or "name" defined' for a schema that declares neither option.
Set either target (the entity class) or name on the EntitySchema options so a repository token can be derived.

https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/common/typeorm.utils.ts#L63-L74
https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/tests/unit/typeorm-utils.spec.ts#L25-L33

## NEST-TYPEORM-003

Advisory only. This check cannot block a change.

Check that the repository entity is visible to the owning module on the requested data source.
Register the entity with TypeOrmModule.forFeature on the requested data source, or make its repository provider visible through a module import.

https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/typeorm.module.ts#L35-L46
https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/tests/e2e/typeorm.spec.ts#L12-L25

## Best practices

Architectural and usage practices backed by official upstream documentation for @nestjs/typeorm. Follow these before designing schemas, modules, or integrations.

### Core practices

#### NEST-TYPEORM-BP-001 — Register the data source with forRootAsync and ConfigService, never with literal credentials

- **Applies to:** @nestjs/typeorm 12 (TypeOrmModule.forRootAsync)
- **Severity:** must
- **When:** You call TypeOrmModule.forRoot()/forRootAsync() in a module and the connection options contain a host, username, password or database value.
- **Guidance:** TypeOrmModule.forRoot() freezes the options object at class-declaration time (TypeOrmCoreModule.forRoot stores it with useValue), so a literal password ends up in the bundle and cannot differ per environment. Use forRootAsync() with useFactory + inject so the options are resolved from configuration at bootstrap: the factory behaves exactly like any async provider, may be async, and its result becomes the TypeOrmModuleOptions provider value. Read every secret from process.env through ConfigService (or a validated config object) and keep the factory free of side effects. `inject` is optional but must list exactly the tokens the factory parameters need. If you prefer a class, implement TypeOrmOptionsFactory.createTypeOrmOptions() and pass useClass, or reuse an imported provider with useExisting.
- **Avoid:** TypeOrmModule.forRoot({ type: 'postgres', host: 'db', username: 'app', password: 'secret' }) committed in app.module.ts.
- **Prefer:** TypeOrmModule.forRootAsync({ imports: [ConfigModule], inject: [ConfigService], useFactory: (c: ConfigService) => ({ type: 'postgres', url: c.getOrThrow('DATABASE_URL') }) }).
- **Checklist:**
  - No literal host, username, password or database string appears in forRoot()/forRootAsync().
  - forRootAsync() declares inject for every parameter of useFactory.
  - Secrets are read with ConfigService / process.env and validated at startup.
  - useClass implementations implement TypeOrmOptionsFactory and return the options object.

```ts
TypeOrmModule.forRootAsync({
  imports: [ConfigModule],
  inject: [ConfigService],
  useFactory: (config: ConfigService) => ({
    type: 'postgres',
    url: config.getOrThrow<string>('DATABASE_URL'),
    autoLoadEntities: true,
    synchronize: false,
  }),
}),
```

- **Source:** https://docs.nestjs.com/llms-full.txt#typeorm
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/typeorm-core.module.ts#L186-L206
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/typeorm-core.module.ts#L47-L57
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration

#### NEST-TYPEORM-BP-002 — Give every extra data source a unique name and declare that name at the registration level

- **Applies to:** @nestjs/typeorm 12 (multiple data sources)
- **Severity:** must
- **When:** The application registers more than one TypeOrmModule.forRoot()/forRootAsync() data source, or a single one that is not the default.
- **Guidance:** The data source name is read from the options object by getDataSourceName() before any factory runs, and it decides the injection tokens: `default` maps to the DataSource class, any other name to the string `<name>DataSource`. With forRootAsync() the name must therefore sit next to useFactory/useClass/useExisting, not only inside the returned object; the module passes options.name to createDataSourceFactory explicitly. Two registrations under the same name are unsupported by TypeORM (the second silently overrides the first); @nestjs/typeorm detects it and logs a warning instead of throwing, so nothing fails loudly at bootstrap. Unnamed registrations all collapse onto `default`.
- **Avoid:** Two TypeOrmModule.forRoot() calls without `name`, or `name` returned only from the forRootAsync() useFactory result.
- **Prefer:** TypeOrmModule.forRootAsync({ name: 'albums', useFactory, inject }) for every non-default data source.
- **Checklist:**
  - Each registration has a distinct `name`; at most one may stay unnamed (default).
  - For forRootAsync(), `name` is a sibling of useFactory/useClass/useExisting.
  - forFeature(), @InjectRepository(), @InjectDataSource() and @InjectEntityManager() pass the same data source reference.
  - No `name` is duplicated across forRoot()/forRootAsync() in the same process.

```ts
@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      name: 'albums',            // <- sibling of useFactory
      useFactory: () => ({ type: 'postgres', url: process.env.ALBUMS_URL!, autoLoadEntities: true }),
    }),
    TypeOrmModule.forFeature([Album], 'albums'),
  ],
})
export class AppModule {}
```

- **Source:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/typeorm-core.module.ts#L88-L109
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/data-source-name.registry.ts#L14-L26
- **Also:** https://docs.nestjs.com/llms-full.txt#typeorm
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/tests/unit/typeorm-core-shutdown.spec.ts#L38-L73

#### NEST-TYPEORM-BP-003 — Run @nestjs/typeorm 12 on Node.js 20.19.0+ with an ESM build and a compatible TypeORM peer

- **Applies to:** @nestjs/typeorm 12.0.3 runtime requirements
- **Severity:** should
- **When:** You install @nestjs/typeorm 12 or pin engines.node / module settings for the application.
- **Guidance:** The published package declares engines.node ">=20.19.0" and ships as an ES module (`type: module`, exports map with a single `./dist/index.js` for both `import` and `default`), so a CommonJS build cannot require() it without the Node 20.19+/22.12+ require(esm) support. Its peers are @nestjs/common and @nestjs/core ^10 || ^11 || ^12, typeorm ^0.3.0 || ^1.0.0-dev, rxjs ^7.2.0 and reflect-metadata ^0.1.13 || ^0.2.0. Because `Connection` and `AbstractRepository` were removed in TypeORM 1.0, @nestjs/typeorm resolves them lazily through createRequire and they are `undefined` on TypeORM 1.x: the DataSource token is the only supported one, and the Connection alias provider is only registered when that symbol exists.
- **Avoid:** engines.node: "18.x", or a static `import { Connection } from 'typeorm'`, which is a SyntaxError on TypeORM 1.x.
- **Prefer:** engines.node ">=20.19.0", `type: module` in package.json, and DataSource + @InjectDataSource() instead of Connection.
- **Checklist:**
  - package.json engines.node allows 20.19.0 or later.
  - The app is ESM ("type": "module") or runs on a Node version with require(esm) enabled.
  - typeorm peer satisfies ^0.3.0 || ^1.0.0-dev; @nestjs/core satisfies ^10 || ^11 || ^12.
  - reflect-metadata is imported once, before any decorated class is evaluated.

```json
// package.json
{
  "type": "module",
  "engines": { "node": ">=20.19.0" },
  "dependencies": {
    "@nestjs/typeorm": "^12.0.3",
    "typeorm": "^0.3.27",
    "reflect-metadata": "^0.2.2"
  }
}
```

- **Source:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/package.json#L30-L32
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/package.json#L19-L29
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/package.json#L70-L76
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/common/typeorm-compat.ts#L37-L51

#### NEST-TYPEORM-BP-004 — Use manualInitialization only when you own initialize(), and rely on onApplicationShutdown to destroy()

- **Applies to:** @nestjs/typeorm 12 (connection lifecycle)
- **Severity:** should
- **When:** You need to control when the connection is established (tests, CLI commands, serverless) or you shut the application down.
- **Guidance:** With manualInitialization: true the data source is constructed but neither initialize() nor migrations run, and you must call DataSource.initialize() yourself (including your own retry logic). Without it, createDataSourceFactory initializes every data source during module initialization and applies the retry pipeline. Teardown is automatic: TypeOrmCoreModule implements OnApplicationShutdown, resolves its own data source through ModuleRef and calls destroy() when isInitialized is true, logging `Failed to close the "<name>" data source: <message>` and still unregistering the name when destroy() rejects. Nest invokes that hook on app.close() (and on signals only when enableShutdownHooks() is enabled), so long-running servers must close the app context rather than exit the process.
- **Avoid:** manualInitialization: true in production without an initialize() call, or process.exit() that skips app.close() while connections are open.
- **Prefer:** Leave manualInitialization off in production; call app.enableShutdownHooks() (or app.close()) so the data source is destroyed.
- **Checklist:**
  - Every manualInitialization: true registration has an explicit DataSource.initialize() path.
  - The process closes the Nest application context on SIGTERM/SIGINT (enableShutdownHooks or your own handler).
  - A failed destroy() is visible in logs (it is swallowed and logged, not rethrown).
  - Tests that never connect set manualInitialization: true and close the module ref.

```ts
@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: 'postgres',
      url: process.env.DATABASE_URL!,
      manualInitialization: true, // you own initialize()
    }),
  ],
})
export class AppModule {}

// bootstrap
const app = await NestFactory.create(AppModule);
app.enableShutdownHooks(); // onApplicationShutdown -> dataSource.destroy()
await app.get(DataSource).initialize(); // before listen()
await app.listen(3000);
```

- **Source:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/interfaces/typeorm-options.interface.ts#L39-L46
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/typeorm-core.module.ts#L152-L168
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/typeorm-core.module.ts#L246-L248
- **Also:** https://docs.nestjs.com/llms-full.txt#lifecycle-events

#### NEST-TYPEORM-BP-005 — Keep the forRoot() registration in one module: TypeOrmCoreModule is @Global()

- **Applies to:** @nestjs/typeorm 12 (module layout)
- **Severity:** should
- **When:** You are deciding where to declare TypeOrmModule.forRoot()/forRootAsync() and where to declare TypeOrmModule.forFeature().
- **Guidance:** TypeOrmModule.forRoot()/forRootAsync() only import TypeOrmCoreModule, which is decorated @Global() and exports the DataSource and EntityManager providers. The data source is therefore visible everywhere without re-importing, and a second forRoot() in a feature module just registers another global data source under the same default name. Declare the registration once (typically in the root module or a DatabaseModule imported by it) and keep TypeOrmModule.forFeature([...]) next to the entities it serves, exporting it only from the module that owns those entities. forRoot(options, name) also accepts the data source name as a second argument, mirroring the `name` property of forRootAsync().
- **Avoid:** Calling TypeOrmModule.forRoot() in several feature modules, or repeating the connection options in every module that injects a repository.
- **Prefer:** One forRootAsync() in the root/DatabaseModule; TypeOrmModule.forFeature([Entity]) in the owning feature module, with exports: [TypeOrmModule] when other modules need those repositories.
- **Checklist:**
  - Exactly one TypeOrmModule.forRoot()/forRootAsync() per data source name in the application.
  - Feature modules import TypeOrmModule.forFeature([...]) for their own entities only.
  - Modules that need a repository they do not own re-export/import the owning module.
  - No module re-declares the connection options.

```ts
// app.module.ts
@Module({
  imports: [TypeOrmModule.forRootAsync({ useFactory: () => ({ type: 'postgres', url: process.env.DATABASE_URL!, autoLoadEntities: true }) })],
})
export class AppModule {}

// users.module.ts
@Module({
  imports: [TypeOrmModule.forFeature([User])],
  exports: [TypeOrmModule],
})
export class UsersModule {}
```

- **Source:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/typeorm-core.module.ts#L36-L38
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/typeorm.module.ts#L26-L46
- **Also:** https://docs.nestjs.com/llms-full.txt#modules

### Topic guides

Before working on a topic below, use Read on the corresponding topic guide next to this file:

#### datasource-and-repositories (`nest-typeorm/datasource-and-repositories.md`)

- **NEST-TYPEORM-BP-006**: Enable autoLoadEntities and register every entity with forFeature()
- **NEST-TYPEORM-BP-007**: Derive every token through getRepositoryToken, getDataSourceToken and getEntityManagerToken
- **NEST-TYPEORM-BP-008**: Inject the DataSource for work that spans entities and keep the EntityManager token for the raw manager
- **NEST-TYPEORM-BP-009**: Give every EntitySchema a target or a name so its repository token can be derived
- **NEST-TYPEORM-BP-010**: Export TypeOrmModule from the module that owns the forFeature() registration
- **NEST-TYPEORM-BP-011**: Never return entity instances raw: exclude sensitive columns before serialization

#### transactions-and-migrations (`nest-typeorm/transactions-and-migrations.md`)

- **NEST-TYPEORM-BP-012**: Inside a transaction use the transaction-bound EntityManager, not an injected repository
- **NEST-TYPEORM-BP-013**: Always release a manually created QueryRunner in a finally block
- **NEST-TYPEORM-BP-014**: Keep transactions short and set the isolation level explicitly for read-modify-write paths
- **NEST-TYPEORM-BP-015**: Set synchronize: false in production and apply schema changes through migrations
- **NEST-TYPEORM-BP-016**: Treat migration classes as plain TypeORM code: no dependency injection inside them
- **NEST-TYPEORM-BP-017**: Write domain events into an outbox inside the transaction and publish after the commit

#### testing-and-performance (`nest-typeorm/testing-and-performance.md`)

- **NEST-TYPEORM-BP-018**: Unit-test services by overriding the repository token, not by connecting to a database
- **NEST-TYPEORM-BP-019**: Use manualInitialization in tests that only need the DI graph, and close the module ref
- **NEST-TYPEORM-BP-020**: Load relations deliberately: find() relations or one QueryBuilder join instead of eager relations
- **NEST-TYPEORM-BP-021**: Select only the columns you need and always bound the result set
- **NEST-TYPEORM-BP-022**: Size the connection bootstrap retry loop deliberately
