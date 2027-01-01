# nest-mongoose 12.0.2 — hooks-and-plugins

Official best practices for @nestjs/mongoose (hooks-and-plugins). Read the linked upstream sources before implementing this area.

## NEST-MONGOOSE-BP-018 — Register pre/post hooks before the model is compiled, with forFeatureAsync when they need injection

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** must
- **When:** A schema needs pre('save'), post('findOneAndUpdate') or any other Mongoose middleware.
- **Guidance:** Mongoose middleware lives on the schema, so it must be attached before connection.model(name, schema) compiles the model; the documentation states plainly that calling pre() or post() after compiling a model does not work. forFeatureAsync() is the supported place for it: the model provider's factory injects the connection (and the waitForModelInit flag), awaits your useFactory, receives the schema you return, and only then compiles the model. The factory may be async and may inject dependencies through the entry's imports/inject, which is how a hook reads configuration or a logger. A plain forFeature() entry compiles the schema object it gets, so a hook without dependencies can also be attached in the schema file. The factory runs for every import of the feature and for every application in the process (tests): attach hooks to CatSchema.clone(), because on the shared CatSchema object they pile up and run more than once.
- **Avoid:** Calling CatSchema.pre('save', ...) in a service constructor or in onModuleInit: the model is already compiled and the hook never runs. Adding hooks to the shared CatSchema object inside the factory.
- **Prefer:** forFeatureAsync([{ name: Cat.name, imports: [ConfigModule], inject: [ConfigService], useFactory: (config) => { const schema = CatSchema.clone(); schema.pre('save', ...); return schema; } }])
- **Checklist:**
  - Every hook is attached in the schema file or inside a forFeatureAsync useFactory that returns the schema.
  - The factory clones the shared schema and returns the clone the hook was attached to.
  - Injected dependencies are declared in imports/inject on the factory entry.
  - No schema.pre/post call happens after the model provider has resolved.

```ts
@Module({
  imports: [
    MongooseModule.forFeatureAsync([
      {
        name: Cat.name,
        imports: [ConfigModule],
        inject: [ConfigService],
        useFactory: (config: ConfigService) => {
          const schema = CatSchema.clone();
          schema.pre('save', function () {
            console.log(`${config.get('APP_NAME')}: saving`);
          });
          return schema;
        },
      },
    ]),
  ],
})
export class CatsModule {}
```

- **Source:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose.providers.ts#L116-L148
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose.module.ts#L47-L61
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/interfaces/async-model-factory.interface.ts#L7-L18
- **Also:** https://docs.nestjs.com/llms-full.txt#mongodb

## NEST-MONGOOSE-BP-019 — Use function expressions for hooks and getters, arrow functions for refs, and throw to abort a write

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** must
- **When:** Writing a Mongoose pre/post hook, a @Virtual() getter/setter or a ref callback.
- **Guidance:** Mongoose invokes document middleware and virtual getters with this bound to the document or query. An arrow function captures the surrounding lexical this instead, so this is undefined in an ES module and the hook or getter throws a TypeError; declare them as function expressions (schema.pre('save', async function () { ... })) and reach injected services through the closure the forFeatureAsync factory already created. To reject an operation, throw inside the hook. Mongoose 9 passes no next to pre hooks, so a hook that calls next() fails every save with 'next is not a function' (Mongoose 7 and 8 still pass it); the thrown error aborts the write and rejects save()/updateOne() in the caller, where the service can translate it into an HTTP exception. The same binding rule applies to @Virtual({ get, set }) and to ref: () => Class - the definition factory deliberately calls ref() and wraps the TypeError as 'Unsupported syntax: Class constructor ... cannot be invoked without new' when a bare class is supplied.
- **Avoid:** schema.pre('save', () => { this.updatedAt = new Date(); }) and ref: OwnerClass without the arrow wrapper.
- **Prefer:** schema.pre('save', async function () { this.updatedAt = new Date(); }); and ref: () => OwnerClass.
- **Checklist:**
  - Every hook and virtual getter/setter is a function expression, not an arrow function.
  - Rejections throw rather than silently returning, and no pre hook uses next().
  - The caller handles the rejected save()/update() promise.
  - ref callbacks are arrow functions returning the class.

```ts
CatSchema.pre('save', async function () {
  if (!this.name) {
    throw new BadRequestException('name is required');
  }
  this.name = this.name.trim();
});

@Virtual({
  get: function (this: Person) {
    return `${this.firstName} ${this.lastName}`;
  },
})
fullName: string;
```

- **Source:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/decorators/virtual.decorator.ts#L34-L46
- **Also:** https://github.com/Automattic/mongoose/blob/afe43c422f9fd707ebeb02faf25b989c9d7ef02f/docs/migrating_to_9.md#L13-L36
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/factories/definitions.factory.ts#L107-L122
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose.providers.ts#L116-L148
- **Also:** https://docs.nestjs.com/llms-full.txt#mongodb

## NEST-MONGOOSE-BP-020 — Attach plugins per schema in forFeatureAsync, or once per connection in connectionFactory

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** should
- **When:** A Mongoose plugin (autopopulate, paginate, soft delete) must apply to one schema or to every model.
- **Guidance:** Inside a forFeatureAsync factory you own the schema instance, so schema.plugin(myPlugin, options) before returning it applies the plugin to that model only (take CatSchema.clone(), the factory runs for every import of the feature); the provider compiles the returned schema immediately afterwards. To apply one plugin to every model of a connection, call connection.plugin(...) inside connectionFactory, which runs before any model exists - the documentation is explicit that the connection has to be reached before models are created. Neither pattern can run afterwards: Mongoose cannot add middleware to a compiled model. Keep plugin registration in the owner module of the schema or connection, not in a second module that re-imports the same feature, since only the factory that actually compiles the model defines the schema.
- **Avoid:** schema.plugin(autopopulate) in a service or in onModuleInit, after the model was compiled, or on the shared CatSchema object in a factory that runs more than once.
- **Prefer:** schema.plugin(plugin) inside the forFeatureAsync factory for one model; connection.plugin(plugin) inside connectionFactory for all models.
- **Checklist:**
  - Per-schema plugins are applied in the schema file or inside a forFeatureAsync factory that returns the schema.
  - Connection-wide plugins are applied in connectionFactory and the connection is returned.
  - Plugin registration exists in exactly one module per schema/connection.
  - Plugin options come from configuration, not hardcoded.
  - Model compiles after the plugin is attached (observed in a test).

```ts
@Module({
  imports: [
    MongooseModule.forFeatureAsync([
      {
        name: Cat.name,
        useFactory: () => {
          const schema = CatSchema.clone();
          schema.plugin(autopopulate);
          return schema;
        },
      },
    ]),
  ],
})
export class CatsModule {}
```

- **Source:** https://docs.nestjs.com/llms-full.txt#mongodb
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose.providers.ts#L116-L148
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose-core.module.ts#L56-L58
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose-core.module.ts#L215-L232

## NEST-MONGOOSE-BP-021 — Expose derived values as @Virtual() instead of stored columns

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** should
- **When:** A response needs a value computed from stored fields, or a populate-style virtual.
- **Guidance:** @Virtual({ get, set, options, subPath }) records virtual metadata; SchemaFactory.createForClass() then installs it on the schema through VirtualsFactory, after the schema definition is built, and virtuals are inherited from parent classes. A virtual is never persisted, so a fullName derived from firstName and lastName cannot drift from the stored fields the way a copied column does. Use options for a populate-style virtual (ref, localField, foreignField) and subPath to name a nested path. Virtuals only exist on hydrated documents: they appear in toJSON/toObject output when the schema (or the toJSON options) enables virtuals, and a .lean() read path has none, so keep the mapping in the DTO/serializer layer there.
- **Avoid:** A stored fullName column maintained in every write path, or expecting a virtual on a .lean() result.
- **Prefer:** @Virtual({ get: function (this: Person) { return `${this.firstName} ${this.lastName}`; } }) fullName: string;
- **Checklist:**
  - Derived values are virtuals, not stored columns.
  - Getters/setters are function expressions that use this.
  - toJSON/toObject options enable virtuals if the API exposes them.
  - Lean read paths map the derived value in the DTO layer.

```ts
@Schema({ toJSON: { virtuals: true } })
export class Person {
  @Prop()
  firstName: string;

  @Prop()
  lastName: string;

  @Virtual({
    get: function (this: Person) {
      return `${this.firstName} ${this.lastName}`;
    },
  })
  fullName: string;
}
export const PersonSchema = SchemaFactory.createForClass(Person);
```

- **Source:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/decorators/virtual.decorator.ts#L34-L46
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/factories/schema.factory.ts#L20-L27
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/tests/e2e/schema.factory.spec.ts#L77-L94
- **Also:** https://docs.nestjs.com/llms-full.txt#mongodb

## NEST-MONGOOSE-BP-022 — Know what re-importing the same feature does to your schema

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** should
- **When:** More than one module registers the same model name, or a shared library ships a forFeature definition.
- **Guidance:** Model providers are idempotent about compilation. A forFeature() provider resolves connection.models[name] when the model already exists and only calls connection.model(name, schema, collection) otherwise. A forFeatureAsync() provider compiles inside a try/catch and turns Mongoose's OverwriteModelError into connection.models[name]. Discriminators are handled the same way: an existing discriminator is returned unless the discriminator or base schema sets overwriteModels. Re-importing a feature therefore does not throw, but only one factory result is compiled - a hook that another import adds to its own schema never runs - while every factory runs, so a hook added to a shared schema object runs once per import. Add hooks to schema.clone(). With a custom collection, forFeatureAsync() compiles a new model on every import. Also, a forFeature() entry that passes a different schema object for the same name is silently ignored.
- **Avoid:** Two modules attaching different pre('save') hooks to the same model name and expecting both to run.
- **Prefer:** One owner module registers schema, hooks and plugins; other modules import the owner module or re-import the identical feature definition.
- **Checklist:**
  - One module owns each model name and its hooks/plugins.
  - Other modules import the owner module instead of redefining the schema.
  - Different collection names use different model names.
  - overwriteModels is set only where replacing the model is intended.

```ts
// owner module
@Module({
  imports: [
    MongooseModule.forFeatureAsync([
      { name: Event.name, useFactory: () => {
          const schema = EventSchema.clone();
          schema.pre('save', hook);
          return schema;
        } },
    ]),
  ],
  exports: [MongooseModule],
})
export class EventsModule {}

// consumer
@Module({ imports: [EventsModule], providers: [EventsService] })
export class ReportsModule {}
```

- **Source:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose.providers.ts#L39-L76
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose.providers.ts#L101-L110
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/tests/e2e/feature-reimport.spec.ts#L53-L100
- **Also:** https://docs.nestjs.com/llms-full.txt#mongodb

## NEST-MONGOOSE-BP-023 — Override models in tests with the derived token, and close the module afterwards

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** should
- **When:** A unit or integration test instantiates a service that injects a model or connection.
- **Guidance:** getModelToken(name, connectionName?) and getConnectionToken(name?) are plain string functions, so a test can provide a fake model or connection under exactly the token the real module would use: { provide: getModelToken(Cat.name), useValue: mockModel } with useValue, useClass or useFactory. That is the documented way to avoid a database in unit tests, and it is also why hand-written token strings in production code are a hazard - a typo makes the override miss silently. Assert on the model methods your code calls (find, create, save) rather than on Mongoose internals, and derive every token. End-to-end tests that do connect must close the testing module (await app.close()) so the module's shutdown hook closes the connection instead of leaking it.
- **Avoid:** { provide: 'CatModel', useValue: mock } with a literal token, or an e2e test that never closes its module.
- **Prefer:** { provide: getModelToken(Cat.name), useValue: { find: vi.fn(), create: vi.fn() } } and await app.close() in afterEach.
- **Checklist:**
  - Test doubles are registered under getModelToken(...)/getConnectionToken(...).
  - The connection name in the token matches the production registration.
  - Tests assert on the mocked model methods, not on Mongoose internals.
  - Every test that boots a module closes it.

```ts
const moduleRef = await Test.createTestingModule({
  providers: [
    CatsService,
    {
      provide: getModelToken(Cat.name),
      useValue: {
        find: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue([]) }),
        create: vi.fn(),
      },
    },
  ],
}).compile();

const service = moduleRef.get(CatsService);
await expect(service.findAll()).resolves.toEqual([]);
```

- **Source:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/common/mongoose.utils.ts#L9-L14
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/common/mongoose.utils.ts#L19-L23
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose-core.module.ts#L234-L239
- **Also:** https://docs.nestjs.com/llms-full.txt#testing
- **Also:** https://docs.nestjs.com/llms-full.txt#mongodb
