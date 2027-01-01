# nest-graphql 14.2.2 — context-and-dataloaders

Official best practices for @nestjs/graphql (context-and-dataloaders). Read the linked upstream sources before implementing this area.

## NEST-GQL-BP-013 — Build the GraphQL context per request in the context option and read it with @Context

- **Applies to:** GqlModuleOptions.context, @Context(), GqlExecutionContext
- **Severity:** should
- **When:** Resolvers, guards or interceptors need the request, the response or a per-user value
- **Guidance:** The Apollo driver always installs a context function. Without the context option it uses async (contextOrRequest) => ({ req: contextOrRequest.req ?? contextOrRequest }). When context is a function, its result is awaited and req is assigned onto a copy of it; when context is a plain object, each request receives a copy of it made with Object.create(Object.getPrototypeOf(ctx)) so methods of class-based contexts survive. The driver never hands out the original object: with one shared object every request would see the first request's req, and over graphql-ws, which does not copy the context, the per-request state Nest assigns to it (for example the context id). Read the result with @Context() in resolvers or GqlExecutionContext.create(context).getContext() in guards.
- **Avoid:** Keeping per-request values in nested objects of a module-level context object: the copy is shallow, so all requests share them.
- **Prefer:** context: ({ req, res }) => ({ req, res, user: ... }), keeping the context factory a pure function of the request.
- **Checklist:**
  - The context option returns a fresh object per operation
  - Nothing in resolvers mutates the context object itself
  - Guards and interceptors use GqlExecutionContext.create(context)

```ts
GraphQLModule.forRoot<ApolloDriverConfig>({
  driver: ApolloDriver,
  autoSchemaFile: true,
  context: ({ req, res }: { req: Request; res: Response }) => ({ req, res }),
}),

@Query(() => String)
userAgent(@Context('req') req: Request): string {
  return req.headers['user-agent'] ?? '';
}
```

- **Source:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/apollo/lib/drivers/apollo-base.driver.ts#L638-L668
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/apollo/lib/drivers/apollo-base.driver.ts#L670-L687
- **Also:** https://docs.nestjs.com/graphql/quick-start.md

## NEST-GQL-BP-014 — Create DataLoaders per request as request-scoped providers to batch nested fields

- **Applies to:** DataLoader instances injected into field resolvers, Scope.REQUEST providers
- **Severity:** must
- **When:** A field resolver is called once per parent row and each call queries the same table
- **Guidance:** A query for 50 posts with their authors runs the author resolver 50 times, and if each call issues its own query the request sends 51 queries: the N+1 problem. DataLoader collects the keys the resolvers ask for in one tick and loads them with a single batch function call. Keep one loader per table and register it with Scope.REQUEST so Nest creates a new instance for every request: a request's batches then never mix with another viewer's, and nothing the loader cached outlives the operation. The request scope bubbles up, so the resolvers injecting the loader are request-scoped too, which is the trade-off to weigh before injecting a loader into a singleton service.
- **Avoid:** A module-scoped singleton DataLoader shared across users and requests.
- **Prefer:** @Injectable({ scope: Scope.REQUEST }) loader classes with one method per batched lookup.
- **Checklist:**
  - Each loader is a request-scoped provider
  - The batch function returns one result per requested key, in the same order
  - Field resolvers that need a loader receive it through the constructor

```ts
@Injectable({ scope: Scope.REQUEST })
export class UsersLoader {
  private readonly byId: DataLoader<string, User | undefined>;

  constructor(private readonly users: UsersService) {
    this.byId = new DataLoader(async (ids: readonly string[]) => {
      const rows = await this.users.findByIds([...ids]);
      return ids.map((id) => rows.find((row) => row.id === id));
    });
  }

  load(id: string): Promise<User | undefined> {
    return this.byId.load(id);
  }
}
```

- **Source:** https://docs.nestjs.com/llms-full.txt#graphql-api
- **Also:** https://docs.nestjs.com/graphql/resolvers.md
- **Also:** https://docs.nestjs.com/graphql/other-features.md

## NEST-GQL-BP-015 — Disable the DataLoader cache for loaders used by subscriptions

- **Applies to:** new DataLoader(batchFn, { cache: false }) in fields served by @Subscription()
- **Severity:** should
- **When:** A field resolver that batches with DataLoader also runs for subscription events
- **Guidance:** In GraphQL a request is one operation, and a subscription is one request for as long as it runs, whatever else its socket carries. With DataLoader's cache enabled, the later events of that subscription are served the rows its first event loaded, so a comment that arrives after its author publishes a post still lists the author's posts as they were. Passing { cache: false } keeps the batching of a single tick while re-reading the rows for each event. When a field's arguments change the query (for example a first argument), keep one loader per argument value instead of one loader per field.
- **Avoid:** A cached loader shared by a subscription's event stream, returning stale rows for every event after the first.
- **Prefer:** { cache: false } for subscription-facing loaders and a Map of loaders keyed by the argument that changes the query.
- **Checklist:**
  - Loaders used by subscription resolvers pass cache: false
  - Field arguments that change the query get their own loader
  - A test asserts the row count is re-read on each subscription event

```ts
@Injectable({ scope: Scope.REQUEST })
export class CommentsLoader {
  private readonly byFirst = new Map<number, DataLoader<string, CommentRow[]>>();

  constructor(private readonly db: CommentsService) {}

  byPost(postId: string, first: number): Promise<CommentRow[]> {
    let loader = this.byFirst.get(first);
    if (!loader) {
      loader = new DataLoader(
        (ids: readonly string[]) => this.db.firstOfEach([...ids], first),
        { cache: false },
      );
      this.byFirst.set(first, loader);
    }
    return loader.load(postId);
  }
}
```

- **Source:** https://docs.nestjs.com/llms-full.txt#graphql-api
- **Also:** https://docs.nestjs.com/graphql/subscriptions.md

## NEST-GQL-BP-016 — Carry per-connection state through the extra field when the client connects over graphql-ws

- **Applies to:** subscriptions['graphql-ws'].onConnect, context: ({ extra }) => ...
- **Severity:** should
- **When:** A WebSocket client authenticates, or the context factory has to run for subscription operations
- **Guidance:** With graphql-ws the onConnect callback receives the connection context, which contains connectionParams and extra; additional values must be stored on extra, because the graphql-ws server hands that object to the context factory for every operation it serves. The Apollo driver passes options.context to the GqlSubscriptionService, and because there is no HTTP request behind a subscription the socket's upgrade request stands in for req, which the context factory can read as extra.request; without a context option req is the graphql-ws context, which has no headers. credentials carried in connectionParams stay on the connection context, so onConnect is where the token is validated and rejected. Take the user from the verified token: the client sets every other field of connectionParams too.
- **Avoid:** Taking the user id from connectionParams, reading req.headers inside a subscription resolver, or mutating a shared context object in onConnect.
- **Prefer:** Validate the token in onConnect, store the user on extra, and read { extra } in the context factory.
- **Checklist:**
  - onConnect rejects connections with an invalid token instead of letting them open
  - Session values are stored on extra, not on the connection context
  - The context factory reads extra.request when it needs the upgrade request

```ts
GraphQLModule.forRoot<ApolloDriverConfig>({
  driver: ApolloDriver,
  autoSchemaFile: true,
  subscriptions: {
    'graphql-ws': {
      onConnect: (context: Context<any, any>) => {
        const { connectionParams, extra } = context;
        const user = verifyToken(connectionParams?.authToken);
        if (!user) {
          throw new Error('Token is not valid');
        }
        // from the verified token, never from another connectionParams field
        extra.user = user;
      },
    },
  },
  context: ({ req, res, extra }: any) => ({
    req: req ?? extra?.request,
    res,
    user: extra?.user,
  }),
}),
```

- **Source:** https://docs.nestjs.com/graphql/subscriptions.md
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/services/gql-subscription.service.ts#L26-L78
- **Also:** https://docs.nestjs.com/graphql/quick-start.md
