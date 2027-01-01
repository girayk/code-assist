# nest-graphql 14.2.2 — errors-and-security

Official best practices for @nestjs/graphql (errors-and-security). Read the linked upstream sources before implementing this area.

## NEST-GQL-BP-017 — Mask unexpected errors in formatError and know how the driver wraps it

- **Applies to:** ApolloDriverConfig.formatError, autoTransformHttpErrors, preserveHttpStatusForExecutionErrors
- **Severity:** must
- **When:** Configuring error responses for a GraphQL API that is reachable from outside
- **Guidance:** The Apollo driver wraps formatError during mergeDefaultOptions. Unless autoTransformHttpErrors is false, an HttpException thrown by a resolver is unwrapped with unwrapResolverError and remapped: 400 becomes BAD_REQUEST, 422 BAD_USER_INPUT, 401 UNAUTHENTICATED, 403 FORBIDDEN and every other status INTERNAL_SERVER_ERROR with the status in extensions; your own formatError is called after that transform, so read extensions.code from the transformed value. The same wrapper is applied to the graphql-ws server started next to Apollo Server, where a formatter that throws is replaced by a generic Internal server error. The message of every unexpected error reaches the client by default, also in production, so replace it there. A NotFoundException has the code INTERNAL_SERVER_ERROR too; keep results whose extensions.status is below 500.
- **Avoid:** formatError: (error) => error on a public production endpoint.
- **Prefer:** Keep intentional codes and messages, and rewrite INTERNAL_SERVER_ERROR to a generic message.
- **Checklist:**
  - formatError returns a shaped error for INTERNAL_SERVER_ERROR
  - Unexpected codes are not silently dropped from logged errors
  - autoTransformHttpErrors is turned off only with a replacement mapping plan

```ts
GraphQLModule.forRoot<ApolloDriverConfig>({
  driver: ApolloDriver,
  autoSchemaFile: true,
  autoTransformHttpErrors: true,
  formatError: (error) => {
    const { code, status } = error.extensions ?? {};
    // a NotFoundException has this code too, with status 404
    const unexpected =
      code === 'INTERNAL_SERVER_ERROR' && Number(status ?? 500) >= 500;
    return unexpected && process.env.NODE_ENV === 'production'
      ? {
          message: 'Internal server error',
          path: error.path,
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        }
      : error;
  },
}),
```

- **Source:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/apollo/lib/drivers/apollo-base.driver.ts#L571-L592
- **Also:** https://docs.nestjs.com/llms-full.txt#graphql-api
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/apollo/lib/interfaces/apollo-driver-config.interface.ts#L23-L83

## NEST-GQL-BP-018 — Turn introspection off deliberately, including on the subscriptions server

- **Applies to:** GqlModuleOptions.introspection, debug, graphiql, subscriptions['graphql-ws']
- **Severity:** should
- **When:** Deploying a GraphQL endpoint to production
- **Guidance:** introspection defaults to true unless NODE_ENV is production, and the Apollo driver resolves it the same way for WebSocket operations: nodeEnv (or process.env.NODE_ENV) decides the default, options.introspection overrides it. When introspection is disabled the driver composes a NoIntrospection validation rule that refuses __schema and __type with the Apollo Server message and the validationErrorCode INTROSPECTION_DISABLED, and it applies that rule, your validationRules and your formatError to every operation the graphql-ws server receives, queries and mutations included, because those bypass Apollo Server's own pipeline. Apollo Server plugins and options such as maxRecursiveSelections are not applied there, so a plugin used as a gate can be bypassed over WebSocket.
- **Avoid:** Relying on an Apollo Server plugin alone to block introspection or expensive operations for WebSocket clients.
- **Prefer:** Set introspection: false explicitly for production and disable graphiql alongside it.
- **Checklist:**
  - Production configuration sets introspection: false
  - graphiql is off wherever introspection is off
  - Checks that must bind WebSocket clients live in validationRules or subscriptions['graphql-ws']

```ts
GraphQLModule.forRoot<ApolloDriverConfig>({
  driver: ApolloDriver,
  autoSchemaFile: true,
  introspection: false,
  graphiql: false,
  // introspection: false covers operations over WebSocket as well
  subscriptions: { 'graphql-ws': true },
}),
```

- **Source:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/apollo/lib/drivers/apollo-base.driver.ts#L192-L234
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/interfaces/gql-module-options.interface.ts#L143-L164
- **Also:** https://docs.nestjs.com/graphql/quick-start.md

## NEST-GQL-BP-019 — Cap operation cost with a complexity plugin in the code-first approach

- **Applies to:** @Plugin() providers using graphql-query-complexity, @Field/@Query/@Mutation complexity options
- **Severity:** should
- **When:** Clients can request deeply nested or widely expanded selections
- **Guidance:** Query complexity lets you express the cost of each field as a number and reject operations above a maximum. The documented pattern is a provider annotated with @Plugin() (from @nestjs/apollo) that implements ApolloServerPlugin, injects GraphQLSchemaHost to read the schema after init, and hooks didResolveOperation to call getComplexity with estimators: fieldExtensionsEstimator() reads the complexity declared on a field, and simpleEstimator({ defaultComplexity: 1 }) is the fallback. Declare field-level cost with @Field({ complexity: 3 }) or an estimator function, and operation-level cost in the @Query/@Mutation options object. Give the error its own code and a 4xx status; without them Apollo Server answers 500 with INTERNAL_SERVER_ERROR. Remember that Apollo Server plugins only run for HTTP operations, not for operations served over graphql-ws.
- **Avoid:** A complexity estimator that only reads field extensions while most fields declare no complexity and the default is unset.
- **Prefer:** A @Plugin() provider with fieldExtensionsEstimator plus simpleEstimator and an explicit maximum.
- **Checklist:**
  - The plugin is registered as a provider so @Plugin() discovery finds it
  - At least one default estimator gives every field a cost
  - The maximum is configurable per environment

```ts
@Plugin()
export class ComplexityPlugin implements ApolloServerPlugin {
  constructor(private readonly gqlSchemaHost: GraphQLSchemaHost) {}

  async requestDidStart(): Promise<GraphQLRequestListener<BaseContext>> {
    const maxComplexity = 20;
    const { schema } = this.gqlSchemaHost;

    return {
      async didResolveOperation({ request, document }) {
        const complexity = getComplexity({
          schema,
          operationName: request.operationName,
          query: document,
          variables: request.variables,
          estimators: [
            fieldExtensionsEstimator(),
            simpleEstimator({ defaultComplexity: 1 }),
          ],
        });
        if (complexity > maxComplexity) {
          throw new GraphQLError(
            `Query is too complex: ${complexity}. Maximum allowed complexity: ${maxComplexity}`,
            { extensions: { code: 'QUERY_TOO_COMPLEX', http: { status: 400 } } },
          );
        }
      },
    };
  }
}
```

- **Source:** https://docs.nestjs.com/graphql/complexity.md
- **Also:** https://docs.nestjs.com/graphql/plugins.md

## NEST-GQL-BP-020 — Authorize subscription start-up over WebSocket; subscriptions are refused over HTTP

- **Applies to:** subscriptions['graphql-ws'].onConnect / onSubscribe, @Subscription() handlers
- **Severity:** must
- **When:** An application exposes subscriptions next to its queries and mutations
- **Guidance:** graphql-js executes a subscription operation handed to it like a query: it calls the resolve function of the root field and never subscribe, which is where Nest runs the guards, interceptors and filters of the handler. The Apollo driver therefore registers a plugin that answers build-request-time subscription operations over HTTP with 400 and the message 'Subscription operations are not supported over HTTP. Use a WebSocket connection instead.' Because the graphql-ws server executes the operations it receives outside Apollo Server (queries and mutations too), its guards do run, but plugin-based checks do not: validate the token in onConnect and refuse unwanted operations in onSubscribe (return an array of GraphQLError; a bare Error is taken for execution arguments and closes the whole socket with code 4500), as the subscription resolver's own resolve side is only reachable for an active subscription.
- **Avoid:** Relying on an HTTP interceptor or an Apollo Server plugin to protect a subscription field.
- **Prefer:** onConnect for authentication plus onSubscribe for operation allow-listing, and guards on the handler for per-operation rules.
- **Checklist:**
  - onConnect rejects unauthenticated sockets
  - onSubscribe rejects operations the socket may not run
  - Handlers keep their own guards, since resolve only runs after subscribe

```ts
GraphQLModule.forRoot<ApolloDriverConfig>({
  driver: ApolloDriver,
  subscriptions: {
    'graphql-ws': {
      onConnect: (ctx) => authenticate(ctx),
      onSubscribe: (_ctx, _id, payload) => {
        const operation = getOperationAST(parse(payload.query ?? ''));
        if (operation?.operation !== 'subscription') {
          return [new GraphQLError('Only subscription operations are accepted')];
        }
      },
    },
  },
}),
```

- **Source:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/apollo/lib/drivers/apollo-base.driver.ts#L504-L541
- **Also:** https://docs.nestjs.com/graphql/subscriptions.md
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/apollo/lib/interfaces/apollo-driver-config.interface.ts#L30-L48
- **Also:** https://github.com/enisdenjo/graphql-ws/blob/088bd3ded2092f6491e166f12b8ec3b9c5cac591/src/server.ts#L814-L829
