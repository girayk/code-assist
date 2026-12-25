# Engine capability matrix

2026-12-17 · Research proposal · [Decision log](../DESIGN.md) · [Conversion contract](pack-conversion.md) · [Comparison](engine-comparison.md)

## What the inventory measures

The [NestJS index](README.md) covers 41 topics and the [Next.js index](nextjs-index.md) covers 35. Of these, 48 contain numbered references and 28 provide context or unnumbered candidates. The 85 NestJS and 27 Next.js identifiers appear once each below, grouped into 85 rows by primary need. These counts measure references. They do not establish 112 independent checks or V1 eligibility.

Nest core v12.7.2 and Next.js v16.5.2 are research snapshots. Each independent integration has its own version in the linked review. Recheck installed versions, applicable evidence, fixtures and assertions before enforcement. This comparison used local reviews. No new upstream tests, implementation or synthetic fixtures were run.

## Reading the matrix

- **D** means a direct binding looks plausible given resolved host facts. This assumes the host can already establish the API identity, activation, effective values and completeness indicated by the row. A direct binding can still require expensive analysis.
- **F** means budget for a pure pack function to project framework semantics onto the same record types. This is a design estimate. Shared inputs may remove the need for some functions. No pack action can grant itself enforcement authority.
- The host supplies scope, immutable inputs, locations and resolution status. The pack supplies role names, selectors, thresholds, activation and exception semantics. Every unresolved input that could change a result must remain visible. Operational failure of a required check stops the change separately.
- The primary need is a grouping for investigation. It may cover several operations. For instance, lookup can require both reachability and identity. Read the linked review for the exact predicate, evidence, correction and valid neighbors.

## Distribution by primary need

| Primary need | NestJS | Next.js | D | F | What must be preserved |
| --- | ---: | ---: | ---: | ---: | --- |
| Value | 13 | 4 | 8 | 9 | Exact predicate, conversion and version |
| Shape | 6 | 7 | 10 | 3 | Presence, ownership, nullish values and spreads |
| Member | 14 | 0 | 8 | 6 | Actual receiver, inheritance and callability versus existence |
| Conflict | 7 | 4 | 2 | 9 | Group identity, conflicting roles, multiplicity and lifetime |
| Compatibility | 7 | 4 | 0 | 11 | Effective context and applicable combination |
| Membership | 11 | 0 | 0 | 11 | Completeness of the searched set |
| Identity | 2 | 0 | 0 | 2 | Resolved token identity within scope |
| Reachability | 9 | 4 | 0 | 13 | Typed edges, roots, visibility and unknown edges |
| Cycle | 6 | 0 | 0 | 6 | Resolution state and deferred edges |
| Order | 5 | 1 | 0 | 6 | Object identity, ordering and successful transitions |
| Flow | 5 | 3 | 0 | 8 | Normal exits, effects, return values and unknown paths |
| **Total** | **85** | **27** | **28** | **84** | Distinct identifiers |

## NestJS candidates

| References | Need | Map | Host inputs | Pack interpretation | Exception or limit |
| --- | --- | --- | --- | --- | --- |
| [NEST-MOD-001, NEST-MOD-002, NEST-MOD-003](nestjs-core.md) | Compatibility | F | Import entries, decorators | Resolve forward references and classify injectable, controller or filter in imports | Names alone cannot prove roles |
| [NEST-MOD-004, NEST-MOD-005, NEST-MOD-006, NEST-MOD-007, NEST-MOD-008](nestjs-core.md) | Value | D | Indexed module arrays | Separate undefined imports, other falsy imports and undefined providers, controllers or exports | Unknown flags are not false |
| [NEST-MOD-009](nestjs-core.md) | Membership | F | Providers, exports, imports | Compare exported token to local providers or imported module classes | Injection visibility alone is insufficient |
| [NEST-PRV-001](nestjs-core.md) | Shape | D | Provider object keys and values | Own useValue key or non-nullish alternative binding | Explicit undefined differs from omission |
| [NEST-DI-001](nestjs-core.md) | Shape | D | Factory injection array | Inspect holes, nullish entries and wrapped tokens | Empty array valid |
| [NEST-DI-002, NEST-DI-003](nestjs-core.md) | Compatibility | F | Lookup calls, token bindings | Pair get with effective request or transient scope | Resolve aliases and overrides first |
| [NEST-DI-004, NEST-DI-005](nestjs-core.md) | Reachability | F | Injection edges, context, calls | Trace non-static trees for get and request dependencies for create | Include attached enhancers or property injection as applicable |
| [NEST-GLOBAL-001, NEST-GLOBAL-002](nestjs-core.md) | Member | F | Global token, value or factory result | Select effective guard value and require callable canActivate | Skipped factory result differs from unknown return |
| [NEST-GLOBAL-003](nestjs-core.md) | Reachability | F | Enhancer scope and bindings | Compare static registration to dependent scopes | Guard fixtures do not cover every enhancer |
| [NEST-DI-006, NEST-DI-007, NEST-DI-008](nestjs-core.md) | Reachability | F | Required tokens and module edges | Trace providers through exports, globals and re-exports | Private and broken paths explain the same missing resolution |
| [NEST-DI-009, NEST-DI-010](nestjs-core.md) | Identity | F | Consumer token, injection target | Compare registration identities for direct or custom self-injection | Equal labels are insufficient |
| [NEST-DI-011, NEST-DI-012](nestjs-core.md) | Membership | F | Runtime metadata, constructor, optional flags | Find undefined or unsatisfied required parameters | New constructor can change optionality |
| [NEST-CIRC-001, NEST-CIRC-002, NEST-CIRC-003, NEST-CIRC-004, NEST-CIRC-005, NEST-CIRC-006](nestjs-core.md) | Cycle | F | Provider edges, resolution entry, scopes | Trace pending waits, two or three factories, class or alias bindings and one-sided deferral | An import cycle alone proves none of these |
| [NEST-CTRL-001](nestjs-controller-routing.md) | Reachability | F | Controller and app roots | Find intended controller in active modules | Library exports may be unused |
| [NEST-CTRL-002](nestjs-controller-routing.md) | Membership | F | Registered class metadata | Locate effective controller path | Unavailable emitted metadata |
| [NEST-CTRL-003](nestjs-controller-routing.md) | Value | D | Host array entries | Accept strings and regular expressions | Omitted host bypasses filter |
| [NEST-ROUTE-001, NEST-ROUTE-002](nestjs-controller-routing.md) | Conflict | F | Endpoints, policy, adapter, order | Project duplicate or shadowing pairs under rejecting policy | Version, host, prefix and order affect overlap |
| [NEST-PARAM-001](nestjs-controller-routing.md) | Membership | F | Signed cookie arguments and request setup | Find signer or populated request field | Middleware can supply it |
| [NEST-RESP-001](nestjs-controller-routing.md) | Flow | F | Response mode and exits | Track send or delegation on normal paths | Passthrough, throws and opaque helpers |
| [NEST-RESP-002](nestjs-controller-routing.md) | Flow | F | SSE return paths | Unwrap promised Observable | Unknown async result |
| [NEST-RESP-003](nestjs-controller-routing.md) | Order | F | Stream references and effects | Trace locked or disturbed non-errored state at use | Aliases and stream errors |
| [NEST-VER-001](nestjs-controller-routing.md) | Value | F | Media key and header convention | Match expected separator | No universal key spelling |
| [NEST-VER-002](nestjs-controller-routing.md) | Order | F | Extractor result and selection mode | Compare descending preference | Opaque version order or adapter |
| [NEST-GUARD-001](nestjs-guards.md) | Member | D | Named decorator arguments | Function or callable canActivate | Unnamed target skipped |
| [NEST-GUARD-002](nestjs-guards.md) | Member | D | Resolved direct call arguments | Require callable canActivate on non-null value | Static callable valid |
| [NEST-PIPE-001](nestjs-pipes.md) | Member | D | Named decorator arguments | Function or callable transform | Unknown spread |
| [NEST-PIPE-002](nestjs-pipes.md) | Member | D | Resolved direct call arguments | Require callable transform on non-null value | Instance method alone cannot satisfy class value |
| [NEST-INT-001](nestjs-interceptors.md) | Member | D | Named decorator arguments | Function or callable intercept | Abstract tokens can be functions |
| [NEST-INT-002](nestjs-interceptors.md) | Member | D | Resolved direct call arguments | Require callable intercept on non-null value | Inherited callable can qualify |
| [NEST-FILTER-001](nestjs-filters.md) | Member | D | Named decorator arguments | Function or callable catch | Internal filter setup is separate |
| [NEST-MW-001](nestjs-middleware.md) | Value | F | Middleware arguments after filtering | Check truthy retained items for function identity | Preserve flattening depth |
| [NEST-MW-002](nestjs-middleware.md) | Member | F | Bound middleware instance | Test use for undefined | Functional middleware follows another path |
| [NEST-MW-003](nestjs-middleware.md) | Flow | F | Response and next calls | Find unfinished normal exits | Delegated effects unknown |
| [NEST-HTTP-001](nestjs-http-adapters.md) | Member | F | Application calls and adapter | Find registerSecurityHook capability | Resolve actual adapter |
| [NEST-HTTP-002, NEST-HTTP-003](nestjs-http-adapters.md) | Order | F | App identity and lifecycle calls | Check activation after init or repeated successful activation | Failed calls do not establish success |
| [NEST-HTTP-004](nestjs-http-adapters.md) | Shape | D | Signing option shape | Nonempty string or valid nonempty array | Never read or report secrets |
| [NEST-UPLOAD-001](nestjs-uploads.md) | Membership | F | Version, adapter, multipart setup | Establish plugin availability on required path | Hold for registration evidence and negative fixture |
| [NEST-WS-001](nestjs-websockets.md) | Reachability | F | Gateway and provider graph | Find intended gateway from application root | Unused library class insufficient |
| [NEST-WS-002](nestjs-websockets.md) | Value | F | Gateway overload and arguments | Extract effective port for integer check | Zero and options-only forms valid |
| [NEST-MS-001](nestjs-microservices.md) | Reachability | F | Message handler and registrations | Check controller discovery for selected transport | Inherited handler or different server |
| [NEST-MS-002](nestjs-microservices.md) | Flow | F | RPC filter and return values | Resolve Observable contract | Hold ambiguous async and fallback cases |
| [NEST-KAFKA-001](nestjs-transports.md) | Membership | F | Client, topic and subscriptions | Pair reply subscription with request-response use | Event emission excluded |
| [NEST-GRPC-001](nestjs-transports.md) | Membership | F | Package and descriptor set | Find configured package | Opaque loader |
| [NEST-GRPC-002](nestjs-transports.md) | Flow | F | Streaming method and returned value | Check full-duplex Observable contract | Unary methods excluded |
| [NEST-TEST-001](nestjs-testing.md) | Compatibility | F | Testing builder and overrides | Reuse DI 002–004 in compiled context | Alias only, overrides after compile are separate |
| [NEST-CACHE-001](nestjs-ext-cache-manager.md) | Conflict | F | Interceptor bindings and native response | Pair active cache interceptor with manual ownership | Passthrough or custom interception |
| [NEST-CONFIG-001](nestjs-ext-config.md) | Conflict | D | Merged option values | Exclude simultaneous truthy validate and validationSchema | Last spread can override |
| [NEST-CQRS-001, NEST-CQRS-002](nestjs-ext-cqrs.md) | Member | F | Command or query handler binding | Find execute on effective handler | No generic runtime result-type check |
| [NEST-GQL-001, NEST-GQL-002](nestjs-ext-graphql.md) | Shape | D | Enum or union factory options | Require nonempty string name | Code-first calls only |
| [NEST-GQL-003](nestjs-ext-graphql.md) | Member | D | Union options | Require function-valued types | Deferred factory valid |
| [NEST-JWT-001](nestjs-ext-jwt.md) | Compatibility | F | Payload kind and effective option names | Pair string with object-only signing options | Inherited options matter, never inspect keys |
| [NEST-QUEUE-001, NEST-QUEUE-002](nestjs-ext-queues.md) | Membership | F | Processor and listener heritage | Require respective host base and processor implementation | Inherited process valid, legacy Bull excluded |
| [NEST-QUEUE-003](nestjs-ext-queues.md) | Order | F | Instance reads and registration | Compare getter access with initialization | Automatic mode differs |
| [NEST-SCHED-001, NEST-SCHED-002, NEST-SCHED-003](nestjs-ext-schedule.md) | Conflict | F | Name, job kind, registry and lifetime | Group live cron, interval or timeout registrations separately | Deletion or another kind prevents collision |
| [NEST-OAS-001](nestjs-ext-swagger.md) | Value | D | Extension string key | Check lowercase x- prefix | Bare prefix passes this predicate |
| [NEST-OAS-002](nestjs-ext-swagger.md) | Membership | F | DTO metadata and lazy references | Resolve non-built-in property type | Generated metadata may be unavailable |
| [NEST-HEALTH-001, NEST-HEALTH-002](nestjs-ext-terminus.md) | Value | F | Numeric or string arguments | Parse duration and size using separate unit sets | Do not mix units |
| [NEST-THROTTLE-001](nestjs-ext-throttler.md) | Value | F | Resolved overrides and numeric options | Apply conversion and test for NaN | Nonblank numeric strings accepted |
| [NEST-TYPEORM-001](nestjs-ext-typeorm.md) | Shape | F | Repository token call and schema | Find target or name on effective EntitySchema | Dynamic factory or different data source |

## Next.js candidates

| References | Need | Map | Host inputs | Pack interpretation | Exception or limit |
| --- | --- | --- | --- | --- | --- |
| [NEXT-APP-001](nextjs-app-router.md) | Conflict | F | Active files and app root | Group page and handler by actual segment | Equal URLs across slots insufficient |
| [NEXT-BUILD-001](nextjs-build.md) | Compatibility | F | Build flags and resolved config | Pair default build with custom Webpack and absent Turbopack setup | Explicit flags and wrappers |
| [NEXT-CACHE-001](nextjs-caching.md) | Value | F | Directive scope and function flags | Check async on cached entries | Ordinary synchronous helpers allowed |
| [NEXT-FETCH-001](nextjs-data-fetching.md) | Conflict | D | Resolved fetch and merged options | Pair positive revalidation with no-store | Shadowed fetch excluded |
| [NEXT-DYN-001](nextjs-dynamic-routes.md) | Order | F | Ordered route segments | Catch-all must terminate path | Unknown route discovery |
| [NEXT-DYN-002, NEXT-DYN-003](nextjs-dynamic-routes.md) | Conflict | F | Parameters and dynamic nodes | Group repeated names per path or conflicting names per node | Independent app roots |
| [NEXT-FONT-001](nextjs-fonts.md) | Shape | D | Local font options | Require src path or supported array | Google imports excluded |
| [NEXT-HEADER-001](nextjs-headers.md) | Shape | D | Resolved header route entries | Nonempty array of string key and value pairs | Empty outer list valid |
| [NEXT-IMAGE-001](nextjs-images.md) | Shape | F | JSX props, spreads and asset identity | Require dimensions unless static import or fill | Unknown source or overriding spread |
| [NEXT-INTERCEPT-001](nextjs-intercepting-routes.md) | Value | F | Route markers and parent segments | Compare traversal count with effective depth | Exclude slots and route groups |
| [NEXT-LAYOUT-001](nextjs-layouts.md) | Flow | F | Layout roots and returned JSX | Find html and body per actual root | Nested layouts exempt, opaque children |
| [NEXT-MIG-001](nextjs-migration.md) | Value | D | Resolved runtime and tool versions | Check Node and applicable TS minimums | Manifest ranges insufficient |
| [NEXT-LINK-001](nextjs-navigation.md) | Shape | D | Resolved component props | Require href including URL object | Spread may supply prop |
| [NEXT-PAGES-001](nextjs-pages-router.md) | Compatibility | F | Router, dynamic path and exports | Pair static paths with static props and exclude server props | Custom extensions or unresolved exports |
| [NEXT-PROXY-001](nextjs-proxy-middleware.md) | Shape | F | Entry and runtime exports | Find one default or named proxy handler | Preserve config export |
| [NEXT-PROXY-002](nextjs-proxy-middleware.md) | Compatibility | F | Entry and config exports | Exclude runtime option from Proxy | Legacy middleware differs |
| [NEXT-REDIRECT-001](nextjs-redirects.md) | Shape | D | Resolved redirect entries | Boolean permanent or supported numeric status | False valid, numeric string invalid |
| [NEXT-RENDER-001](nextjs-rendering.md) | Flow | F | Static parameter result and cache mode | Require array and conditional nonempty result | Empty can be valid outside mode |
| [NEXT-ISR-001](nextjs-revalidation-isr.md) | Reachability | F | Tag update and call origins | Trace Server Action context | Shared helper may have multiple callers |
| [NEXT-REWRITE-001](nextjs-rewrites.md) | Shape | D | Resolved rewrite entries | Check slash-prefixed source and destination presence | Preserve external targets and phases |
| [NEXT-HANDLER-001](nextjs-route-handlers.md) | Flow | F | Active handler and normal exits | Check Response or NextResponse | Throwing redirect has no normal exit |
| [NEXT-RUNTIME-001](nextjs-runtime.md) | Reachability | F | Runtime roots and dependency edges | Trace reachable native filesystem use from Edge | Type-only imports excluded |
| [NEXT-SCRIPT-001](nextjs-scripts.md) | Reachability | F | Strategy, render ancestry and router | Find root layout or custom Document placement | Unknown parent of shared component |
| [NEXT-ACTION-001](nextjs-server-actions.md) | Value | F | Directive scope and module exports | Check async runtime function exports | Erased types excluded, wrappers unresolved |
| [NEXT-FILE-001](nextjs-special-files.md) | Reachability | F | Error entry and re-exports | Trace client boundary | Optional file absent is valid |
| [NEXT-EXPORT-001](nextjs-static-export.md) | Compatibility | F | Output mode and active features | Pair static export with incompatible feature use | Fixed build-time GET can be valid |

## Other topics and unnumbered candidates

| Source | Implication for analysis |
| --- | --- |
| [NestJS · Async context](nestjs-async-context.md) | Trace lazy interceptor execution and storage lifetime only with proven ordering. |
| [NestJS · Discovery](nestjs-discovery.md) | Use decorator key identity and registration target, including overwritten constructors. |
| [NestJS · Execution context](nestjs-execution-context.md) | Select argument views by transport and preserve custom metadata. |
| [NestJS · Axios](nestjs-ext-axios.md) | Preserve Observable and direct client use. Shared calls do not prove equivalent requests. |
| [NestJS · CLI](nestjs-ext-cli.md) | Resolve workspace selection separately from schematic options and command overrides. |
| [NestJS · Events](nestjs-ext-events.md) | Carry request scope and context reuse. Singleton-only enforcement is unsupported. |
| [NestJS · Mongoose](nestjs-ext-mongoose.md) | Separate retry defaults from mandatory option values. |
| [NestJS · Passport](nestjs-ext-passport.md) | Resolve instance functions as well as prototype methods and explicit callback arity. |
| [NestJS · Sequelize](nestjs-ext-sequelize.md) | Track connection token and auto-loading branch. Retry outcomes are runtime facts. |
| [NestJS · Serve static](nestjs-ext-serve-static.md) | Resolve prefixes and exclusions before overlap analysis. Fallback alone proves no duplicate. |
| [NestJS · Lazy loading](nestjs-lazy-loading.md) | Distinguish registration lifetime from repeated or concurrent access. |
| [NestJS · Lifecycle](nestjs-lifecycle.md) | Provide initialization order and scope for HTTP timing, including standalone differences. |
| [NestJS · Logging](nestjs-logging.md) | Hold override rejection until matching negative evidence or an explicit prohibition. |
| [NestJS · Migration](nestjs-migration.md) | Keep application runtime and CLI requirements separate. No general ESM mandate. |
| [NestJS · Serialization](nestjs-serialization.md) | Resolve interceptor and transformation options before interpreting plain objects. |
| [NestJS · Standalone](nestjs-standalone.md) | Separate discovery roots and token graphs. Workers can omit controllers. |
| [NestJS · Validation](nestjs-validation.md) | Resolve metatype, custom parameter flags and transformation options. |
| [Next.js · Configuration](nextjs-configuration.md) | Resolve effective config statically. A wrong-type example needs option-specific evidence. |
| [Next.js · Deployment](nextjs-deployment.md) | Resolve target and adapter support. Do not infer platform from a path. |
| [Next.js · Instrumentation](nextjs-instrumentation.md) | Identify optional register entry and conditional runtime imports. |
| [Next.js · Internationalization](nextjs-internationalization.md) | Recognize optional locale segments without requiring a locale scheme. |
| [Next.js · Metadata](nextjs-metadata.md) | Unnumbered candidate for incompatible metadata exports in one segment and server-only scope. Resolve re-exports and merging first. |
| [Next.js · Monorepos](nextjs-monorepo.md) | Separate consuming roots, tracing roots and shared dependencies within project scope. |
| [Next.js · Pages API routes](nextjs-pages-api-routes.md) | Classify default API handler by router and extensions. Preserve mixed trees. |
| [Next.js · Parallel routes](nextjs-parallel-routes.md) | Retain slot identity and fallback context. Missing fallback needs a proven applicable requirement. |
| [Next.js · Server and Client Components](nextjs-server-client-components.md) | Unnumbered boundary and serializability questions require call and import context. Preserve composed children. |
| [Next.js · Streaming and Suspense](nextjs-streaming-suspense.md) | Optional boundaries and unresolved async helpers do not justify required placement. |
| [Next.js · Testing](nextjs-testing.md) | Supported runners are examples. No mandatory runner or test presence follows. |

## First cross-framework experiment

Start with one question the engine can answer for both a direct mapping and a function mapping. Within one complete, scoped group, are both prohibited roles active? Use [configuration validation](nestjs-ext-config.md) and [route ownership](nextjs-app-router.md). A guard check and a route check alone would exercise different operations.

| Binding | Host scope and pack group | Role A | Role B | Required evidence |
| --- | --- | --- | --- | --- |
| NestJS configuration | Consumer, app, one resolved forRoot invocation | Effective validate is truthy | Effective validationSchema is truthy | Origins of both final options after overrides |
| Next.js App Router | Consumer, app, one active physical segment | Active page | Active handler | Both paths and resolved activation inputs |
| Next.js fetch as a third binding | Consumer, app, one framework fetch call | Positive revalidation interval | Effective no-store | Both resolved option sites and API identity |

Keep group identity separate from role identity. The host partitions by evaluation context, binding and snapshot before grouping. A mapping emits role observations with source references, never a precomputed conflict. Repeated observations of one role cannot substitute for the other.

| Proposed synthetic change | NestJS | Next.js | Expected comparison |
| --- | --- | --- | --- |
| Add the second active role | Add a truthy schema beside a validator | Add a handler beside an active page | One new finding with both origins |
| Separate scopes | Use two different calls | Put the files in different apps | No conflict |
| Deactivate a role | Override a field with false | Use an excluded extension | No conflict with complete inputs |
| Lose certainty | Final spread could override a field | Unknown extensions affect inclusion | Indeterminate with a reason |
| Shift source positions | Insert blank lines above the call | Edit unrelated file contents | No new finding if identity is preserved |

A second experiment should deliberately break the analogy. Two [cron registrations](nestjs-ext-schedule.md) with one name can conflict even when they have the same role. That needs distinct registration identities, multiplicity and overlapping lifetimes. A two-role exclusion check cannot establish it. Likewise, [dependency cycles](nestjs-core.md) require resolution context beyond graph connectivity.

## Architecture review

A language model review of the architecture informed this synthesis. It supplied design criticism only. The eleven labels above describe primary needs across three provisional families.

1. **Record predicates** inspect a resolved value, shape or member.
2. **Grouped constraints** compare identities, membership, compatibility or conflicts within a scope.
3. **Graph and sequence analysis** tracks reachability, cycles, order or execution paths. Sharing graph storage does not make their semantics interchangeable.

The host should enforce scope partitioning and track activation evidence. Packs still define what makes a segment active or a registration live for the applicable release. Preserve known absence, inactive records, unresolved inputs and proven invalid values separately. A malformed converter response is an operational failure. Require stable provenance under shuffled input order and preserve the distinction between a previously unknown baseline and a newly introduced violation.

The first experiment succeeds only if the same check evaluates both bindings unchanged with the expected diagnostics, exclusions and uncertainty. It would demonstrate reuse of that operation only. Before choosing a parser or expanding the operation set, identify which facts each mapping actually needs and which cannot be recovered statically.

## Framework group follow-up

The [three-framework comparison](sveltekit-route-ownership.md) narrows the initial experiment to framework packs. Keep the configuration integration example above for later evaluation.
