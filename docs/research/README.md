# NestJS research index

2026-12-17 · [Design decisions](../DESIGN.md) · 41 topic reviews

Start with the first two reviews for the original 31 core and 11 HTTP scenarios. The next 39 reviews cover additional features and independent packages. Each link leads to the evidence, exceptions and proposed verification cases for that subject. A review can establish a valid use case without introducing a blocking rule.

Core references use [Nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2). The 18 independent package reviews link to the exact repository snapshot and its manifest. Do not assume matching major versions across packages. Live guide links can change after the review date.

Commit ids quoted in these notes belong to the development history before the initial commit of this repository. They cannot be resolved here.

## How to use this research

1. Identify the installed version, application root, enabled integration, adapter and registration path.
2. A blocking rule needs code that certainly fails: a framework rejection, read together with its upstream test. An official obligation alone supports an advisory rule ([decision](../DESIGN.md#2026-12-22--blocking-requires-certain-failure)). A warning, default setting or suggested folder layout is insufficient for either.
3. Separate observable framework behavior from what can be proven before a write. A failed request, unreachable registration or unverified runtime configuration may require different treatment.
4. Report uncertainty and preserve valid alternatives. Consolidate overlapping checks before assigning implementation IDs. Only newly introduced violations are in scope.

## Core and the request lifecycle

| Review | Candidate references in this review |
| --- | --- |
| [Modules and dependency injection](nestjs-core.md) | 31 original scenarios |
| [HTTP controllers and routing](nestjs-controller-routing.md) | 11 original scenarios |
| [Middleware](nestjs-middleware.md) | `NEST-MW-001`, `NEST-MW-002`, `NEST-MW-003` |
| [Guards](nestjs-guards.md) | `NEST-GUARD-001`, `NEST-GUARD-002` |
| [Pipes](nestjs-pipes.md) | `NEST-PIPE-001`, `NEST-PIPE-002` |
| [Interceptors](nestjs-interceptors.md) | `NEST-INT-001`, `NEST-INT-002` |
| [Exception filters](nestjs-filters.md) | `NEST-FILTER-001` |
| [Execution context and authorization metadata](nestjs-execution-context.md) | Behavior and exceptions |
| [Asynchronous context propagation](nestjs-async-context.md) | Behavior and exceptions |
| [Application lifecycle](nestjs-lifecycle.md) | Behavior and exceptions |
| [Discovery metadata](nestjs-discovery.md) | Behavior and exceptions |
| [Lazy module loading](nestjs-lazy-loading.md) | Behavior and exceptions |
| [Standalone applications](nestjs-standalone.md) | Behavior and exceptions |
| [Testing modules](nestjs-testing.md) | `NEST-TEST-001`, `NEST-DI-002` |
| [Logger overrides](nestjs-logging.md) | Behavior and exceptions |
| [Version and migration boundaries](nestjs-migration.md) | Behavior and exceptions |

## HTTP and messaging

| Review | Candidate references in this review |
| --- | --- |
| [HTTP adapter configuration](nestjs-http-adapters.md) | `NEST-HTTP-001`, `NEST-HTTP-002`, `NEST-HTTP-003`, `NEST-HTTP-004` |
| [Validation pipes](nestjs-validation.md) | Behavior and exceptions |
| [Response serialization](nestjs-serialization.md) | Behavior and exceptions |
| [File uploads](nestjs-uploads.md) | `NEST-UPLOAD-001` |
| [WebSocket gateways](nestjs-websockets.md) | `NEST-WS-001`, `NEST-WS-002` |
| [Microservices and RPC](nestjs-microservices.md) | `NEST-MS-001`, `NEST-MS-002` |
| [Transport-specific behavior](nestjs-transports.md) | `NEST-KAFKA-001`, `NEST-GRPC-001`, `NEST-GRPC-002` |

## Independent integrations

| Review | Candidate references in this review |
| --- | --- |
| [GraphQL code-first metadata](nestjs-ext-graphql.md) | `NEST-GQL-001`, `NEST-GQL-002`, `NEST-GQL-003` |
| [OpenAPI and Swagger](nestjs-ext-swagger.md) | `NEST-OAS-001`, `NEST-OAS-002` |
| [CQRS handlers](nestjs-ext-cqrs.md) | `NEST-CQRS-001`, `NEST-CQRS-002` |
| [Task scheduling](nestjs-ext-schedule.md) | `NEST-SCHED-001`, `NEST-SCHED-002`, `NEST-SCHED-003` |
| [BullMQ queues](nestjs-ext-queues.md) | `NEST-QUEUE-001`, `NEST-QUEUE-002`, `NEST-QUEUE-003` |
| [Event listeners](nestjs-ext-events.md) | Behavior and exceptions |
| [Configuration validation](nestjs-ext-config.md) | `NEST-CONFIG-001` |
| [Caching](nestjs-ext-cache-manager.md) | `NEST-CACHE-001` |
| [Rate limit options](nestjs-ext-throttler.md) | `NEST-THROTTLE-001` |
| [Health check units](nestjs-ext-terminus.md) | `NEST-HEALTH-001`, `NEST-HEALTH-002` |
| [TypeORM repository tokens](nestjs-ext-typeorm.md) | `NEST-TYPEORM-001` |
| [Sequelize connection lifecycle](nestjs-ext-sequelize.md) | Behavior and exceptions |
| [Mongoose retry behavior](nestjs-ext-mongoose.md) | Behavior and exceptions |
| [HTTP client behavior](nestjs-ext-axios.md) | Behavior and exceptions |
| [Passport strategy callbacks](nestjs-ext-passport.md) | Behavior and exceptions |
| [JWT service call contracts](nestjs-ext-jwt.md) | `NEST-JWT-001` |
| [Static file routing](nestjs-ext-serve-static.md) | Behavior and exceptions |
| [CLI and monorepo configuration](nestjs-ext-cli.md) | Behavior and exceptions |

## Open evidence and implementation limits

- [Testing](nestjs-testing.md) reuses the core scoped-resolution check. The references are not a count of distinct enforcement rules.
- [Logger overrides](nestjs-logging.md) need a matching negative test or explicit prohibition. [Fastify uploads](nestjs-uploads.md) need targeted negative coverage. Keep those automatic blocks pending.
- [RPC filter results](nestjs-microservices.md), [Swagger metadata](nestjs-ext-swagger.md) and [GraphQL schema generation](nestjs-ext-graphql.md) require context that can depend on build plugins or runtime transformations.
- Transport coverage is selective. Custom transports, individual GraphQL drivers, legacy Bull and ORM-specific query semantics are outside the verified cases. These reviews do not certify every API of each integration.
- This collection records research only. No upstream suite was run. No local plugin, fixture suite, spec or implementation plan is implied by the inventory.

## Cross-framework research

- [Isolated NestJS and Next.js runtime comparison](framework-runtime.md)

- [Static expression resolution for independent packs](static-expression-resolution.md)
- [Engine boundaries from NestJS and Next.js](engine-comparison.md)
- [Engine capability matrix covering both research collections](engine-capability-matrix.md)
- [SvelteKit route ownership and the framework converter](sveltekit-route-ownership.md)
- [Framework feature inventory and JSON examples](framework-inventory/README.md)
- [Engine data flow and upstream analysis mechanisms](engine-analysis-flow.md)

## NestJS follow-up research

- [Tracing injection tokens from both ends](nestjs-injection-tracing.md)

## Claude Code integration

- [Plugin packaging and enforcement boundaries](claude-code-plugin-boundaries.md)
- [Parser and runtime measurements for a command hook](parser-bench/README.md)
- [Independent framework contract](pack-contract.md)
- [Implementation reuse and finding comparison](reuse-and-novelty.md)
- [Expanded framework evidence, plugin baselines and remaining limits](framework-evidence.md)
