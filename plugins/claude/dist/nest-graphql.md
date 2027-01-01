# nest-graphql 14.2.2

These checks apply to @nestjs/graphql 14.2.2. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include graphqlResolver, graphqlTypes, graphqlModuleOptions.

https://github.com/nestjs/graphql/blob/c26cc05030d12ea68877e0c2433dfaa76a6893de/packages/graphql/lib/type-factories/register-enum-type.factory.ts#L50-L66
https://github.com/nestjs/graphql/blob/c26cc05030d12ea68877e0c2433dfaa76a6893de/packages/graphql/lib/type-factories/create-union-type.factory.ts#L58-L80
https://github.com/nestjs/graphql/blob/c26cc05030d12ea68877e0c2433dfaa76a6893de/packages/graphql/tests/type-factories/enum-union-options-validation.spec.ts#L20-L73
## NEST-GQL-004

ResolveField cannot attach resolver metadata to an accessor descriptor.
Declare the field resolver as a method.

https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/decorators/resolve-field.decorator.ts#L100-L115

## NEST-GQL-005

GraphQLModule.forRoot() throws 'Missing "driver" option' at once when the options have no driver.
Add driver: ApolloDriver, ApolloFederationDriver, ApolloGatewayDriver or MercuriusDriver to the forRoot options object.

https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/graphql.module.ts#L109-L127

## NEST-GQL-006

GraphQLModule.forRootAsync() reads driver from the async options object, not from the factory result, and throws 'Missing "driver" option' at once when it is not there.
Pass driver as a top-level property of the forRootAsync options, next to useFactory, useClass or useExisting.

https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/graphql.module.ts#L129-L148

## NEST-GQL-001

registerEnumType requires a nonempty string name.
Supply a nonempty schema name in the options object.

https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/type-factories/register-enum-type.factory.ts#L50-L66
https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/tests/type-factories/enum-union-options-validation.spec.ts#L20-L73

## NEST-GQL-002

createUnionType requires a nonempty string name.
Supply a nonempty schema name in the options object.

https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/type-factories/create-union-type.factory.ts#L58-L80
https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/tests/type-factories/enum-union-options-validation.spec.ts#L20-L73

## NEST-GQL-003

Union member types must be supplied as a function.
Use a function that returns the member classes.

https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/type-factories/create-union-type.factory.ts#L58-L80
https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/tests/type-factories/enum-union-options-validation.spec.ts#L20-L73

## Best practices

Architectural and usage practices backed by official upstream documentation for @nestjs/graphql. Follow these before designing schemas, modules, or integrations.

### Core practices

#### NEST-GQL-BP-001 — Pass a driver class to GraphQLModule.forRoot instead of relying on a default driver

- **Applies to:** GraphQLModule.forRoot / GraphQLModule.forRootAsync options
- **Severity:** must
- **When:** Registering the GraphQL module in an application or feature module
- **Guidance:** forRoot and forRootAsync both call the private assertDriver(options) before returning the dynamic module, and it throws Error('Missing "driver" option. In the latest version of "@nestjs/graphql" package (v10) a new required configuration property called "driver" has been introduced...') when options.driver is missing. The class is bound as the AbstractGraphQLDriver provider with useClass, so it must be a constructor: ApolloDriver, ApolloFederationDriver or ApolloGatewayDriver from @nestjs/apollo, MercuriusDriver, MercuriusFederationDriver or MercuriusGatewayDriver from @nestjs/mercurius, or your own AbstractGraphQLDriver subclass. forRootAsync reads the driver from the async options object itself, not from the value the factory resolves (that value is typed Omit<T, 'driver'>). The generic parameter (forRoot<ApolloDriverConfig>) is what types every other option.
- **Avoid:** GraphQLModule.forRoot({ typePaths: ['./**/*.graphql'] }) with no driver, or returning { driver } from useFactory.
- **Prefer:** Put driver: ApolloDriver next to the other options and type the call with the matching driver config interface.
- **Checklist:**
  - driver is a top-level property of the forRoot / forRootAsync options object
  - The generic parameter matches the driver (ApolloDriverConfig, ApolloFederationDriverConfig, ApolloGatewayDriverConfig, MercuriusDriverConfig)
  - The driver package is installed next to @nestjs/graphql (@nestjs/apollo or @nestjs/mercurius)

```ts
import { Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';

@Module({
  imports: [
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      autoSchemaFile: true,
      sortSchema: true,
    }),
  ],
})
export class AppModule {}
```

- **Source:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/graphql.module.ts#L241-L251
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/graphql.module.ts#L109-L127
- **Also:** https://docs.nestjs.com/graphql/quick-start.md

#### NEST-GQL-BP-002 — Pick one schema strategy: autoSchemaFile for code first, typePaths or typeDefs for schema first

- **Applies to:** GqlModuleOptions.autoSchemaFile, typePaths, typeDefs, schema
- **Severity:** must
- **When:** Configuring how the GraphQL schema is produced at module init
- **Guidance:** GraphQLFactory.generateSchema branches on options.autoSchemaFile first: when it is set, the schema is built from the decorated classes by GraphQLSchemaBuilder and the merged typePaths/typeDefs are never used, so declaring both strategies silently discards your SDL files. Without autoSchemaFile the merged SDL (typePaths globs loaded by GraphQLTypesLoader plus inline typeDefs) is turned into an executable schema with makeExecutableSchema, merged into a ready-made schema option when one is given, and the resolvers discovered plus the resolvers option are bound on top. In both branches transformSchema runs after the resolvers are bound, and sortSchema sorts the transformed schema last.
- **Avoid:** Setting autoSchemaFile together with typePaths and expecting the SDL files to be merged into the generated schema.
- **Prefer:** Code first: autoSchemaFile: true (or a path). Schema first: typePaths: ['./**/*.graphql'] plus definitions.
- **Checklist:**
  - Only one of autoSchemaFile and typePaths/typeDefs drives the schema
  - Code-first classes carry the right decorators (@ObjectType, @InputType, @Resolver)
  - Schema-first resolvers are written against the SDL types and registered as providers

```ts
GraphQLModule.forRoot<ApolloDriverConfig>({
  driver: ApolloDriver,
  // code first: the schema is generated from decorators
  autoSchemaFile: true,
  sortSchema: true,
}),

// schema first: the SDL files are the source of truth
GraphQLModule.forRoot<ApolloDriverConfig>({
  driver: ApolloDriver,
  typePaths: ['./**/*.graphql'],
  definitions: { path: join(process.cwd(), 'src/graphql.ts') },
}),
```

- **Source:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/graphql.factory.ts#L70-L107
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/graphql.factory.ts#L108-L147
- **Also:** https://docs.nestjs.com/graphql/quick-start.md

#### NEST-GQL-BP-003 — Configure the module asynchronously with forRootAsync when options come from config or env

- **Applies to:** GraphQLModule.forRootAsync (useFactory, useClass, useExisting, inject, imports)
- **Severity:** should
- **When:** GraphQL options depend on ConfigService, environment variables or any other provider
- **Guidance:** forRootAsync creates the GRAPHQL_MODULE_OPTIONS provider from useFactory (+ inject/imports), from useClass implementing GqlOptionsFactory#createGqlOptions(), or from useExisting to reuse an existing provider instead of a private copy. assertDriver runs on the async options object before anything is resolved, so driver stays a top-level property while the rest of the configuration lives in the factory result (typed Omit<T, 'driver'>). On init the module awaits the resolved options, merges the driver defaults and normalizes them, resolves typePaths and only then generates the schema and starts the driver, which means factory-provided typePaths work the same as static ones.
- **Avoid:** Reading process.env inline in a static forRoot and scattering process.env checks across the codebase.
- **Prefer:** forRootAsync with useFactory + inject: [ConfigService], or useClass with a GqlOptionsFactory provider.
- **Checklist:**
  - driver is declared on the forRootAsync options object, not inside the factory result
  - useFactory declares every dependency it reads in inject
  - The class form implements GqlOptionsFactory with createGqlOptions()

```ts
GraphQLModule.forRootAsync<ApolloDriverConfig>({
  driver: ApolloDriver,
  imports: [ConfigModule],
  useFactory: async (config: ConfigService) => ({
    autoSchemaFile: true,
    sortSchema: true,
    path: config.get<string>('GRAPHQL_PATH') ?? '/graphql',
    introspection: config.get('NODE_ENV') !== 'production',
  }),
  inject: [ConfigService],
}),
```

- **Source:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/graphql.module.ts#L129-L148
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/interfaces/gql-module-options.interface.ts#L167-L187
- **Also:** https://docs.nestjs.com/graphql/quick-start.md

#### NEST-GQL-BP-004 — Set graphiql explicitly instead of the deprecated playground boolean

- **Applies to:** ApolloDriverConfig.graphiql / playground, GqlModuleOptions.path
- **Severity:** should
- **When:** Deciding whether the landing page / IDE is served with the GraphQL endpoint
- **Guidance:** The graphql-playground package was removed in @nestjs/graphql v14: playground survives only as a deprecated boolean alias for GraphiQL. The Apollo driver resolves useGraphiQL = options.graphiql ?? options.playground ?? (process.env.NODE_ENV !== 'production'); when that is truthy it appends a GraphiQL landing-page plugin whose url defaults to options.path, otherwise it appends ApolloServerPluginLandingPageDisabled. Because the fallback depends on NODE_ENV, leaving both unset means production behavior is decided by the environment rather than by your code. graphiql also accepts a GraphiQLOptions object (url, headers, shouldPersistHeaders) and graphiql wins when both options are set. The default url has no global prefix: with useGlobalPrefix the page is served under /api/graphql but sends its requests to /graphql, so set graphiql.url there.
- **Avoid:** playground: true in new code, or relying on NODE_ENV alone to hide the IDE.
- **Prefer:** graphiql: false in production configuration and graphiql: { ... } where you want a customized IDE.
- **Checklist:**
  - No new playground option is added
  - graphiql is set for production deployments
  - With useGlobalPrefix, graphiql.url contains the prefix

```ts
GraphQLModule.forRoot<ApolloDriverConfig>({
  driver: ApolloDriver,
  autoSchemaFile: true,
  // explicitly off; the default would enable the IDE outside production
  graphiql: false,
}),
```

- **Source:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/apollo/lib/drivers/apollo-base.driver.ts#L117-L172
- **Also:** https://docs.nestjs.com/graphql/quick-start.md
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/apollo/lib/interfaces/apollo-driver-config.interface.ts#L23-L83

#### NEST-GQL-BP-005 — Scope endpoints with include and registerIn when one app serves several GraphQL schemas

- **Applies to:** GqlModuleOptions.include and the registerIn option of type decorators and type factories
- **Severity:** should
- **When:** Registering more than one GraphQLModule endpoint in the same application
- **Guidance:** By default GraphQLModule scans the whole application for resolvers. include limits that scan to the listed modules, but not the types: a type without registerIn is available to every schema and becomes part of each one that references it, or that references an interface it implements. registerIn assigns such a type to one module (registerIn: () => CatsModule); this works for @ObjectType, @InputType, @InterfaceType, @ArgsType, registerEnumType and createUnionType. The schema builder passes options.include down as includeModules, and types assigned to other modules are left out. An endpoint that still references such a type does not start: `Cannot determine a GraphQL output type for the "<field>"`. Pass the factory form whenever the type and the module import each other: it defers module resolution and avoids circular-import failures.
- **Avoid:** registerIn on a type that a resolver of another endpoint also returns: that endpoint does not start.
- **Prefer:** include: [CatsModule] on the endpoint plus registerIn: () => CatsModule on the types that belong to it.
- **Checklist:**
  - Each GraphQLModule.forRoot call that scopes endpoints sets include
  - Types that must not be shared declare registerIn
  - registerIn uses a factory when type and module reference each other

```ts
@ObjectType({ registerIn: () => CatsModule })
export class Cat {
  @Field()
  name: string;
}

registerEnumType(CatBreed, {
  name: 'CatBreed',
  registerIn: () => CatsModule,
});

GraphQLModule.forRoot<ApolloDriverConfig>({
  driver: ApolloDriver,
  autoSchemaFile: true,
  include: [CatsModule],
}),
```

- **Source:** https://docs.nestjs.com/graphql/quick-start.md
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/decorators/object-type.decorator.ts#L38-L50
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/graphql-schema.builder.ts#L41-L74

### Topic guides

Before working on a topic below, use Read on the corresponding topic guide next to this file:

#### schema-and-resolvers (`nest-graphql/schema-and-resolvers.md`)

- **NEST-GQL-BP-006**: Choose the autoSchemaFile form deliberately and sort the generated schema
- **NEST-GQL-BP-007**: Register types that no resolver reaches through buildSchemaOptions.orphanedTypes
- **NEST-GQL-BP-008**: Enable fieldResolverEnhancers for guarded fields and write @ResolveField handlers as methods
- **NEST-GQL-BP-009**: Return class instances from resolvers that feed an @InterfaceType, or supply resolveType
- **NEST-GQL-BP-010**: Declare custom scalars once and choose the date and number scalar modes explicitly
- **NEST-GQL-BP-011**: Schema first: generate TypeScript definitions from the SDL instead of writing them by hand
- **NEST-GQL-BP-012**: Let the optional CLI plugin fill in @Field metadata for model and DTO classes

#### context-and-dataloaders (`nest-graphql/context-and-dataloaders.md`)

- **NEST-GQL-BP-013**: Build the GraphQL context per request in the context option and read it with @Context
- **NEST-GQL-BP-014**: Create DataLoaders per request as request-scoped providers to batch nested fields
- **NEST-GQL-BP-015**: Disable the DataLoader cache for loaders used by subscriptions
- **NEST-GQL-BP-016**: Carry per-connection state through the extra field when the client connects over graphql-ws

#### errors-and-security (`nest-graphql/errors-and-security.md`)

- **NEST-GQL-BP-017**: Mask unexpected errors in formatError and know how the driver wraps it
- **NEST-GQL-BP-018**: Turn introspection off deliberately, including on the subscriptions server
- **NEST-GQL-BP-019**: Cap operation cost with a complexity plugin in the code-first approach
- **NEST-GQL-BP-020**: Authorize subscription start-up over WebSocket; subscriptions are refused over HTTP

#### federation-and-plugins (`nest-graphql/federation-and-plugins.md`)

- **NEST-GQL-BP-021**: Build subgraphs with a federation driver and split gateway from server options in the gateway
- **NEST-GQL-BP-022**: Keep every @Plugin() provider a singleton
- **NEST-GQL-BP-023**: Apply directives through transformSchema and the @Directive decorator; directiveResolvers is ignored
- **NEST-GQL-BP-024**: Treat the gateway transformSchema as a schema shaper, not an access-control layer
