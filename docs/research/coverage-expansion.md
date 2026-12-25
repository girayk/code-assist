# Framework coverage expansion

2026-12-17 · Baseline c0e299a · [Inventory](framework-inventory/README.md#executable-coverage) · [Operations](pack-contract.md) · [Prior review](engine-review.md)

The pass examined the 72 descriptions that previously had observations only. It added 35 predicates. Of the 96 descriptions, 45 now have at least one executable rule and 51 have observations only. The previous counts were 24 and 72. Several new checks refine an already covered feature. These counts measure the presence of a witness, never full API support.

## Evidence and boundaries

Each [pack](https://github.com/girayk/code-assist-packs) carries release sources, a correction and either a documented requirement or a rejection with matching upstream tests. The coverage suite triggers every deployed rule and checks its inventory references. Companion versions are resolved in the consuming project. Missing evidence does not enable a rule.

| Added | Cases | Verified scope and controls |
| ---: | --- | --- |
| 4 | [Registration and cycles](../../tests/scope-contracts.test.cjs) | Missing binding, unregistered local string export and two or three mandatory single-input factories forming a ring. The [pinned provider dispatch](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/module.ts#L310-L351) selects a class first, then an own value key, then a factory, then an alias. An explicitly undefined value still wins. General graph cycles remain observations. |
| 5 | [Application access and HTTP](../../src/application.ts) | Reject direct request and transient lifetime lookups on an unmodified awaited application. Require unique direct registration and imported scope constants. Web entries check missing controller metadata, invalid host list elements with a recognized route and non-callable builder inputs. Standalone contexts do not trigger these HTTP checks. |
| 7 | [Decorator and global items](../../src/items.ts) | Guard, pipe, interceptor and filter decorators accept function alternatives. Three global checks require the corresponding member on the supplied value. A bare class and an instance are distinct. No global filter denial was inferred from warning behavior. |
| 9 | [Routing, build settings and required fields](../../tests/next-contracts.test.cjs) | Interception depth skips slots and groups. Proxy checks inspect export names and runtime placement. Static output checks cover Pages API, server-side props, built-in locale routing and incompatible cache settings. Direct Link and local font checks look for effective required fields. |
| 5 | [Results](../../src/flows.ts) and [views](../../src/views.ts) | Empty handlers or a single known plain return, missing root tags in transparent JSX, misplaced early scripts, direct imported effect hooks and conflicting server fetch options. Check local default entries. Preserve unknown components and conditional code. The [fetch reference](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/04-functions/fetch.mdx#L70-L79) explicitly disallows the conflict. The runtime can warn and ignore the settings. The documented prohibition qualifies under the V1 evidence policy. |
| 5 | [Integration tests](../../tests/sites.test.cjs) | Two host checks from the [queue guide](https://docs.nestjs.com/techniques/queues) and two execute checks from the [CQRS guide](https://docs.nestjs.com/recipes/cqrs) follow direct application providers and local ancestry. The [JWT service tests](https://github.com/nestjs/jwt/blob/75cabf306592d81cd8e016ce40b10d3bc691851d/lib/jwt.service.spec.ts#L555-L654) cover string payloads with incompatible signing keys. Inspect call and constructor fields without reporting their contents. |

The [module fixtures](../../tests/modules.test.cjs) still test unreachable invalidation calls. Returning null or false now independently violates the result contract. Other route fixtures that isolated ownership now return a Response. The [integration checks](../../src/participants.ts) defer mixed registrations, unresolved bases, constructors and computed members where replacement could hide the required member. They do not prove that a job or command will be dispatched.

## Remaining observation-only descriptions

The three linked tables give the actual map witness and next proof needed for every row. The groups below account for all 51 remaining descriptions. They are research priorities. No shared registry is loaded by the plugin.

| Area | Descriptions | Missing evidence |
| --- | --- | --- |
| [NestJS](framework-inventory/nestjs-coverage.md) activation | globalModule, globalEnhancer, lifecycle, discovery, lazyModule, applicationContext, testingModule | Resolve dynamic roots, global order, scoped reuse and test overrides before checking participants. |
| HTTP and transport | route, requestParameter, response, responseStream, versioning, executionContext, httpAdapter, multipart | Combine adapter selection, effective prefixes and middleware, transport context and response exits. |
| Metadata and runtime | authorizationMetadata, asyncContext, logging, runtimeCompatibility, validation, serialization | Trace merged metadata, reflected types, callbacks, logger options and actual runtime versions. |
| Messaging | gateway, messageHandler, rpcFilter, kafka, grpc | Establish active transport, overloads, client registration order, descriptors and async returns. |
| [Next.js](framework-inventory/nextjs-coverage.md) routing | appSegment, specialFile, parallelSlot, streaming | Complete URL normalization, extension precedence and rendered fallback reachability. |
| Configuration and runtime | workspace, configuration, runtime, instrumentation | Recover roots, wrappers, target-specific branches and reachable imports. |
| Tool invocation | build, deployment, testing, runtimeCompatibility | Confirm the actual executable, invocation, deployment adapter, runner and runtime. |
| [Integrations](framework-inventory/nestjs-integrations-coverage.md) registration | graphqlResolver, schedule, eventListener, cache, rateLimit | Verify schema mode, registry keys, lifetimes, tracking and overrides. |
| Integration behavior | health, httpClient, passport, staticAssets, cliProject | Resolve receiver binding, return flow, callbacks, path options and selected schematics. |
| Data integrations | repositoryToken, sequelizeRegistration, mongooseRegistration | Keep connection identity and model registration research separate from new ORM and query operations. |

## Review

A language model review identified the need to check duplicate registrations, overrides, callable fields, shadowing and the fetch evidence threshold. The model output supplied review leads only. It is never consulted by the engine.

Local regression cases reproduced two erroneous denials. A discarded factory could contribute invalid requests when a value binding won. The registration fields now include a priority permutation. A number at an intermediate option field could incorrectly satisfy a deeper positive-number test. The evaluator now requires the complete path and defers recognized global writes. A direct lookup with a duplicate or replacement provider cannot establish an invalid lifetime.

A second, focused model review found two sources of uncertainty. A spread after the inspected option cannot shift that position. The engine now examines only earlier and current arguments for positional uncertainty. An opaque component can render missing document tags, so that gap remains intentional. Neither gap was a denial. Separately, a previously unexamined multi-statement handler could appear newly invalid after simplification. The engine now retains uncertainty for its own export, leaving a sibling method independently checkable.

## Verification

- The [coverage test](../../tests/coverage.test.cjs) reconciles all 67 checks with the three tables. The 25 independent documents include a separate SvelteKit probe. No runtime feature catalog, framework dispatch by name or model dependency was added.
- A fresh Git export used an offline install with scripts disabled, 200 passing tests, strict local plugin validation, packaging and an archive integrity check. All 60 file contents matched the workspace distribution. Directory submission remains blocked by the missing license. The validator also recommends an icon.
- The [CLI fixture](../../scripts/claude-smoke.cjs) exercised Claude Code 2.1.351 with the extracted archive and a temporary local marketplace installation. Each run used six generated reference reads, 18 denials, a valid Write and Edit, and file assertions. The first installed run exposed an obsolete positional override that replaced the JWT guide read with a second Next.js read. Removing it restored the intended evidence gate.
- Scripted loopback responses drove the CLI. No real model generated code during those runs. No project outside the fixtures, upstream test suite, framework build or permanent installation was used. Model reviews were separate. No release or push was performed.

The last standalone [synthetic preflight run](../../scripts/measure.cjs) used a first launch and five repeats per case. Repeated medians were 60.4 ms disabled, 282.4 ms for 100 route owners, 286.0 ms for 100 token callers, 570.5 ms for 1,000 owners and 649.5 ms for 1,000 callers. A run concurrent with clean verification measured 747.4 ms for the last case. These are local latency samples. They do not establish a trend or a production budget.
