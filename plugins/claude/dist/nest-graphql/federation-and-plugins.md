# nest-graphql 14.2.2 — federation-and-plugins

Official best practices for @nestjs/graphql (federation-and-plugins). Read the linked upstream sources before implementing this area.

## NEST-GQL-BP-021 — Build subgraphs with a federation driver and split gateway from server options in the gateway

- **Applies to:** ApolloFederationDriver/ApolloGatewayDriver (+ Mercurius), autoSchemaFile.federation, gateway/server options
- **Severity:** must
- **When:** One service is a federated subgraph, or the service composes other subgraphs
- **Guidance:** A subgraph registers GraphQLModule with ApolloFederationDriver (or MercuriusFederationDriver) and builds its schema with buildSubgraphSchema from @apollo/subgraph; in code first, autoSchemaFile: { federation: 2 } makes Nest add the @link directive to the generated schema, and @Directive('@key(fields: "id")') on the entity plus a @ResolveReference() method gives the gateway its entity resolver. ApolloGatewayDriver takes { driver, gateway: { supergraphSdl }, server: { ... } }: gateway holds the composition config, while server holds Apollo Server options and omits the schema-shaping options (typeDefs, typePaths, include, resolvers, autoSchemaFile, transformSchema, definitions, schema, subscriptions, buildSchemaOptions, fieldResolverEnhancers, driver). The gateway does not generate a schema of its own and does not forward subscriptions to subgraphs.
- **Avoid:** Passing autoSchemaFile or resolvers directly to the ApolloGatewayDriver options instead of server, or expecting gateway subscriptions to work.
- **Prefer:** Subgraph: federation driver + autoSchemaFile { federation: 2 } + @ResolveReference(). Gateway: gateway.supergraphSdl and server options.
- **Checklist:**
  - Each subgraph registers a federation driver, never ApolloDriver
  - Entity types carry @key and the resolver exposes @ResolveReference
  - Gateway configuration separates gateway from server

```ts
@Resolver(() => User)
export class UsersResolver {
  constructor(private readonly usersService: UsersService) {}

  // an ID arrives as a string
  @ResolveReference()
  resolveReference(reference: { __typename: string; id: string }): User {
    return this.usersService.findById(reference.id);
  }
}

GraphQLModule.forRoot<ApolloGatewayDriverConfig>({
  driver: ApolloGatewayDriver,
  server: { context: ({ req }: { req: Request }) => ({ req }) },
  gateway: {
    supergraphSdl: new IntrospectAndCompose({
      subgraphs: [
        { name: 'users', url: 'http://user-service/graphql' },
        { name: 'posts', url: 'http://post-service/graphql' },
      ],
    }),
  },
}),
```

- **Source:** https://docs.nestjs.com/graphql/federation.md
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/apollo/lib/interfaces/apollo-gateway-driver-config.interface.ts#L14-L67
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/apollo/lib/drivers/apollo-federation.driver.ts#L31-L64

## NEST-GQL-BP-022 — Keep every @Plugin() provider a singleton

- **Applies to:** @Plugin() classes from @nestjs/apollo, PluginsExplorerService, ApolloDriver plugins
- **Severity:** must
- **When:** Registering an Apollo Server plugin as a Nest provider
- **Guidance:** ApolloDriver and ApolloFederationDriver extend the plugins option with every provider whose class carries the @Plugin() metadata: PluginsExplorerService scans the modules in options.include and returns the matching instances. Apollo Server receives those instances once, so a plugin whose dependency tree is not static (a request- or transient-scoped provider, or a plugin that depends on a request-scoped provider) throws at startup with the message that the class must be static (singleton). Plugins are also only applied to the HTTP pipeline: the graphql-ws server runs queries and mutations outside Apollo Server, so a plugin-based check is not a boundary for WebSocket clients.
- **Avoid:** Injecting a request-scoped service into a @Plugin() provider, or moving a plugin into a module outside include and expecting discovery.
- **Prefer:** Singleton plugin providers declared in a module that the GraphQL endpoint includes.
- **Checklist:**
  - The plugin provider is statically scoped
  - Its module is reachable through options.include when include is used
  - Nothing that must bind WebSocket clients lives only in a plugin

```ts
@Plugin()
export class LoggingPlugin implements ApolloServerPlugin {
  async requestDidStart(): Promise<GraphQLRequestListener<any>> {
    return {
      async willSendResponse() {
        // runs for HTTP operations only
      },
    };
  }
}

@Module({ providers: [LoggingPlugin] })
export class CommonModule {}
```

- **Source:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/apollo/lib/services/plugins-explorer.service.ts#L19-L36
- **Also:** https://docs.nestjs.com/graphql/plugins.md
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/apollo/lib/drivers/apollo.driver.ts#L26-L54

## NEST-GQL-BP-023 — Apply directives through transformSchema and the @Directive decorator; directiveResolvers is ignored

- **Applies to:** GqlModuleOptions.directiveResolvers (deprecated), transformSchema, @Directive()
- **Severity:** must
- **When:** A schema directive has to do something at runtime, such as transforming a field value
- **Guidance:** Setting the directiveResolvers option logs a warning during schema generation: the option is ignored and has had no effect since v9.2.0, so the resolvers passed through it are never called. Directives are applied by transforming the schema: attach the directive to a field, type or handler with @Directive('@upper') (or an array of SDL strings) and pass transformSchema, built with mapSchema plus getDirective from @graphql-tools/utils, to the module options. @Directive validates its SDL eagerly by parsing 'type String ' + sdl and throws DirectiveParsingError ('Directive SDL "..." is invalid. Please, pass a valid directive definition.') otherwise, so a directive must include the leading @.
- **Avoid:** directiveResolvers: { upper: (...) => ... } and @Directive('upper') without the leading @.
- **Prefer:** transformSchema: (schema) => upperDirectiveTransformer(schema, 'upper') plus @Directive('@upper').
- **Checklist:**
  - No directiveResolvers option is configured
  - Each @Directive argument is a complete directive SDL starting with @
  - transformSchema is registered on the module that owns the schema

```ts
GraphQLModule.forRoot<ApolloDriverConfig>({
  driver: ApolloDriver,
  autoSchemaFile: true,
  transformSchema: (schema) => upperDirectiveTransformer(schema, 'upper'),
}),

@Query(() => String)
@Directive('@upper')
title(): string {
  return 'hello';
}
```

- **Source:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/graphql.factory.ts#L45-L49
- **Also:** https://docs.nestjs.com/graphql/directives.md
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/decorators/directive.decorator.ts#L13-L48

## NEST-GQL-BP-024 — Treat the gateway transformSchema as a schema shaper, not an access-control layer

- **Applies to:** ApolloGatewayDriverConfig.transformSchema, transformAutoSchemaFile, MercuriusGatewayDriver
- **Severity:** should
- **When:** A composed supergraph schema has to be rewritten before it is exposed
- **Guidance:** In the Apollo gateway, transformSchema runs on the supergraph schema produced by the gateway for the initial composition and again for every schema update the gateway emits; while an update is being transformed, or when the transform fails, the previous transformed schema stays in use. It is not an access-control boundary: operations are validated (and their root type and variable values checked) against the transformed schema, but the gateway still plans and executes them against the composed supergraph, introspection is answered from the untransformed supergraph, and resolvers the transform attaches are never invoked, so authorization belongs in the subgraphs. MercuriusGatewayDriver refuses the option outright because it composes its schema at runtime. On a subgraph, transformAutoSchemaFile: true applies transformSchema to the schema that is printed into autoSchemaFile as well.
- **Avoid:** Implementing field-level authorization with a gateway directive transformer while the subgraph stays open.
- **Prefer:** Enforce authorization in the subgraphs and use the gateway transform only for compatibility or documentation shaping.
- **Checklist:**
  - Authorization rules live in the subgraphs, not in the gateway transform
  - MercuriusGatewayDriver configuration does not set transformSchema
  - Subgraphs that print SDL set transformAutoSchemaFile when the transform must appear in the file

```ts
GraphQLModule.forRoot<ApolloGatewayDriverConfig>({
  driver: ApolloGatewayDriver,
  gateway: {
    supergraphSdl: new IntrospectAndCompose({
      subgraphs: [
        { name: 'users', url: 'http://user-service/graphql' },
        { name: 'posts', url: 'http://post-service/graphql' },
      ],
    }),
  },
  // shapes the composed schema for clients; it does not authorize anything
  transformSchema: (schema) => stripInternalDirectives(schema),
}),
```

- **Source:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/apollo/lib/interfaces/apollo-gateway-driver-config.interface.ts#L45-L66
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/mercurius/lib/drivers/mercurius-gateway.driver.ts#L13-L24
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/graphql-schema.builder.ts#L75-L90
