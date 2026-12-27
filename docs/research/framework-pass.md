# Framework checks and application evidence

2026-12-17 · Source checkpoint 0b2ac59 · [Previous pass](application-flow-results.md) · [Coverage tables](framework-inventory/README.md#executable-coverage) · [Pack operations](pack-contract.md)

Twenty new checks move fifteen of the previous 46 observation-only descriptions into the rule column. That pass reached 95 checks across 65 descriptions. The [configuration pass](#configuration-and-deployment) reached 99 checks across 67 descriptions. The [application pass](#application-contexts) reached 102 checks across 71 descriptions. The [HTTP pass](#http-requests) reached 103 checks across 73 descriptions. The [Next.js pass](#nextjs-workspaces-and-startup) reached 105 checks across 75 descriptions. The [combined pass](#combined-checks) reached 133 checks across 96 descriptions. Each check covers a specific case. The engine does not load the research inventory or consult a model.

The subsequent [runtime comparison](framework-runtime.md) corrects the interpretation of direct class aliases and expands named slot and receiver coverage. Use the newer report for these cases.

## What changes an edit decision

| Checks | Evidence and implementation | Deliberate limits |
| --- | --- | --- |
| NEST-GLOBAL-001 to 003 | [Guard registration study](nestjs-core.md) and [scope fixtures](../../tests/context.test.cjs). Check a class used as a value, a zero-input factory result or a static registration with a request-scoped dependency. Direct aliases can inherit class scope. | A static method can satisfy a class value. Unknown factories and unresolved lifetime chains defer. A conditional global export only affects lookups it could satisfy. |
| NEST-HTTP-002 to 004 | [Adapter evidence](nestjs-http-adapters.md) and [receiver checks](../../src/http.ts). Enforce hook order after awaited initialization, a repeated registration after an argument-free first call, and selected invalid signing inputs. | Custom adapters and opaque calls remain outside these checks. Signing diagnostics contain no key material. |
| NEST-ROUTE-001 and 002 | [Conflict policy and tests](nestjs-controller-routing.md). Compare literal duplicates and an earlier final parameter against a later literal sibling in one active controller. | Require an explicit error policy for the matching kind. Skip shadow enforcement under specificity ordering. Host constraints, complex patterns, multiple versions and route arrays need more evidence. |
| NEST-RESP-001 and 002 | [Response mode and stream evidence](nestjs-controller-routing.md). Detect an inert native response handler or an inert stream result on a selected route. | Passthrough and potential delegation are controls. No general proof of response completion or stream liveness. |
| NEXT-GROUP-001 and NEXT-SLOT-001 | [Route groups](https://nextjs.org/docs/app/api-reference/file-conventions/route-groups) and [named slot requirements](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/parallel-routes.mdx#L92-L114). Compare static grouped page paths and find an unmatched child next to a named slot. | The slot fixture requires a layout, a page at the slot root and a literal child page. Implicit children, dynamic or intercepted slot alternatives and catch-all parents do not establish this failure. |
| NEXT-FILE-002 | [Global document requirement](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/error.mdx#L163-L167) and [view fixtures](../../tests/next-contracts.test.cjs). Inspect transparent JSX for both document tags. | Components that can supply their own markup keep absence uncertain. An ordinary error boundary has no such obligation. |
| NEST-MS-001 and 002 | [Controller discovery](https://docs.nestjs.com/microservices/basics) and [RPC filters](https://docs.nestjs.com/microservices/exception-filters). Trace a provider-only request handler and a directly attached local filter with an inert return. | Require listener activation. An open graph cannot prove a missing controller. An inherited controller can carry the same handler. Hybrid listeners, filter factories and stream composition remain open. |
| NEST-CACHE-001 | [Response caching](nestjs-ext-cache-manager.md). A direct GET handler combines a cache interceptor with manual native response mode. | Passthrough, global activation and custom interceptors stay separate. |
| NEST-THROTTLE-001 | [Numeric conversion](nestjs-ext-throttler.md) and [metadata writes](https://github.com/nestjs/throttler/blob/df6ae5a3c4cf495480354d677cc5a50f4bb32abd/src/throttler.decorator.ts#L25-L59). Resolve one named registration, direct guard and class and method overrides. | Numeric strings and zero are valid. Conditional skips, callbacks and multiple registrations do not establish a literal failure. |
| NEST-HEALTH-002 | [Size conversion](nestjs-ext-terminus.md) and [receiver fixtures](../../tests/sites.test.cjs). Check byte units on a directly constructed memory indicator. | A receiver type alone cannot authorize a check. Numbers pass through. Duration syntax is independent. |
| NEXT-BUILD-001 and NEXT-MIG-001 | [Build command](nextjs-build.md), [version table](nextjs-migration.md) and [consumer fixtures](../../tests/manifest.test.cjs). Join an exact default build with custom Webpack and no Turbopack settings. Check a stable locked compiler version when an active entry uses TypeScript. | Explicit flags, wrappers, non-entry files, unresolved versions and the runtime Node version stay outside these predicates. |

The [coverage fixture](../../tests/coverage.test.cjs) reconciles every deployed ID against a finding in its declared document. A separate regression check reconciles the handoff totals, the inventory table and every remaining key by inventory. The [operator guide](../../plugins/claude/README.md) explains project activation and baseline comparison. A missing rule witness, an incompatible release or an unresolved previous state cannot prove a new violation.

## Review and verification

A local comparison reproduced an incorrect denial when inserting an unrelated provider before an existing global factory with missing inputs. Separate graph vertices now share a stable comparison key by token and binding strategy. Counts still detect a second invalid registration. Additional controls cover ambiguous route settings, conditional global exports, imports with the same local names, malformed operation declarations, key redaction and script argument redaction. External source review was unavailable. Review relied on local reproduction, source comparison and regression tests.

A clean Git export installed locked development dependencies offline with scripts disabled. All 245 tests passed. Local strict validation, packaging and archive integrity checks passed. All 60 files in the two archives matched byte for byte. Directory submission still requires a license and the validator recommends an icon.

The [CLI fixture](../../scripts/claude-smoke.cjs) used Claude Code 2.1.351 with a temporary project and a scripted loopback endpoint. Both the unpacked archive and a temporary local marketplace installation read 13 generated guides, rejected 46 invalid actions including all twenty added checks and accepted a valid Write and Edit. No user project, upstream test suite, actual application server, remote generation or permanent installation was involved.

The [synthetic preflight measurement](../../scripts/measure.cjs) used one first launch and five repeats per case. Median repeated latency was 60.5 ms disabled, 275.0 ms and 597.8 ms for 100 and 1,000 route owners, and 269.3 ms and 621.1 ms for 100 and 1,000 token callers. These local measurements provide no production latency guarantee.

## Configuration and deployment

The Next.js 16.5.2 [configuration loader](https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/server/config.ts) and [eight production builds](../../tests/framework/next.cjs) establish four narrow checks. The independent [Next.js pack](https://github.com/girayk/code-assist-packs/blob/main/npm/next/v16/pack.json) selects the fields and constraints. The engine never runs user configuration.

| Rule | Concrete failure | Passing control |
| --- | --- | --- |
| NEXT-CONFIG-001 | Empty pageExtensions or a numeric element | An array containing js |
| NEXT-CONFIG-002 | Whitespace-only distDir | .next |
| NEXT-CONFIG-003 | basePath ending in a slash | /shop |
| NEXT-TARGET-001 | Legacy target serverless | Legacy target server |

The five failing builds initially yielded no finding. A sixth build accepted the four controls together. Two further builds confirmed that null pageExtensions retains the default routing collision and that Next rejects the unsupported .cjs filename before inspecting its fields. The latter leaves the layout unresolved. [Fast tests](../../tests/next-oracle.test.cjs) also cover overrides, dynamic inputs and redaction. These checks do not determine the hosting platform or inspect deployed assets.

## Application contexts

The [runtime suite](../../tests/framework/nest.cjs) adds 19 NestJS 12.7.2 contexts. The [fast controls](../../tests/application-oracle.test.cjs) compare edits, service replacements, multiple applications and deliberately missing evaluations. The pack defines the methods, origins and arguments. The host checks direct calls on an awaited application and follows selected constant service references.

| Feature | Evidence | Scope |
| --- | --- | --- |
| Global modules | A sibling receives an exported value and startup fails when the export is removed. The existing NEST-DI-006 covers this case. | An imperative global decorator used to produce a false missing registration. Its execution can depend on control flow. Only potentially exported keys become uncertain. |
| Lifecycle | NEST-LIFE-001 rejects a string instead of a shutdown signal list and a null list entry. Default registration and a signal list succeeded. | This checks [registration](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/nest-application-context.ts). Hook execution order and operating system events remain observational. |
| Discovery | NEST-DISCOVERY-001 covers invalid options and inclusion filters for both queries. An empty include list is valid. A metadata key bypasses the include branch. | Require the [service module](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/discovery/discovery-module.ts) in the application. Explicit module selection can bypass filtering. The result count is unrestricted. |
| Lazy loading | NEST-LAZY-001 catches a non-callable loader and an undefined module result. Repeated loading returned the same reference and resolved its local token. | A real instance decorator replaced the service and accepted the same numeric input. Keep [instrumented services](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/nest-factory.ts) uncertain. A valid callback result alone cannot prove the module will initialize. |

## HTTP requests

The [HTTP fixture](../../tests/framework/http-fixture.cjs) runs the same TypeScript source through the engine and NestJS 12.7.2. It distinguishes failures during module evaluation from rejected startup and HTTP responses.

- [Parameter pipes](../../tests/framework/parameters.cjs) fail during decorator evaluation when ParseEnumPipe receives null, even with optional input. NEST-PIPE-003 implements the [constructor guard](https://github.com/nestjs/nest/blob/v12.7.2/packages/common/pipes/parse-enum.pipe.ts#L43-L51). A valid enum accepted a member and returned 400 for an invalid request. A local runtime enum declared before construction passes. Computed undefined values, including missing own fields that might resolve through a prototype, and deferred construction remain uncertain.
- [URI routes](../../tests/framework/nest.cjs) with two neutral handlers failed under the duplicate error policy. A mixed list served both the unversioned route and version 2, alongside a separate default version 1. NEST-ROUTE-001 now checks direct neutral imports. The [fast controls](../../tests/version-oracle.test.cjs) keep unresolved lists and unrelated symbols uncertain.
- [Guard context](../../tests/framework/context.cjs) covers handler overrides, merged permissions, absent metadata, 200 and 403 responses, and overlapping requests in separate async stores. The engine observes calls. The authorization policy and deferred continuation behavior remain application-specific.
- [Validation and serialization](../../tests/framework/parameters.cjs) exercise Standard Schema transformation, invalid input (400), invalid output (500) and responses without a schema. Static observations alone cannot predict schema results.
- [Fastify uploads](../../tests/framework/parameters.cjs) use the pinned adapter and multipart plugin. A matching file succeeded (201), the wrong field failed (400) and a large file exceeded the configured limit (413). The engine records limit shapes. Plugin activation and ownership of streams remain open.

## Next.js workspaces and startup

The [Next.js 16.5.2 fixtures](../../tests/framework/next.cjs) compare the same configuration and entry sources with the engine. The [fast checks](../../tests/next-plans.test.cjs) cover root precedence, ambiguous exports, last writes and separate applications.

- NEXT-WORKSPACE-001 rejects an exact shared package name in explicit transpilation and server external lists. Both Webpack and Turbopack rejected the overlap. Disjoint lists built successfully. The check does not infer package aliases, compiler defaults or external file inclusion.
- NEXT-INSTRUMENT-001 catches a direct truthy non-callable register literal in the active server entry. A production build with a numeric export succeeded. The compiled hook failed when the pinned Next.js Node registration routine called it in a fresh process. A function ran successfully with an invalid sibling outside the selected root. Static export is excluded. Duplicate entries, injected hooks, default exports and unresolved values remain uncertain.
- [Suspense](../../tests/streaming-oracle.test.cjs) records JSX ancestry across directly invoked return expressions and stops at deferred callbacks. Render scheduling and suspension remain unknown.
- [Vitest](../../tests/testing-oracle.test.cjs) separates a script declaration from compatible lock evidence. Neither proves that a test ran.

## Combined checks

The 21 previously observation-only topics now have 28 narrow predicates. The [NestJS](framework-inventory/nestjs-coverage.md), [Next.js](framework-inventory/nextjs-coverage.md) and [integration](framework-inventory/nestjs-integrations-coverage.md) tables give each rule ID and its limits. The omitted-result test exercises all 133 IDs. A matching count does not prove input discovery is complete.

- [Core controls](../../tests/framework/core-batch.cjs) compare method calls, skipped defaults and invalid callbacks. Validation failures exercise the configured error path. The class validation and serializer examples supply local validator or transformer implementations. These cases do not establish which inputs a deployed app receives.
- [Transport and startup controls](../../tests/framework/transports.cjs) exercise option reads before broker connection, gRPC definition selection, logger replacement and multipart registration. The Node check uses the declared package engine range. It cannot determine the deployment version.
- [Next.js controls](../../tests/framework/next.cjs) cover a numeric loading component and an explicit unsupported Vitest selection in the experimental Next CLI. Direct Vitest scripts remain valid. A static page need not use Suspense.
- [Adapter controls](../../tests/integrations/adapters.test.mjs) exercise nine pinned packages. Run `npm ci --prefix tests/integrations --ignore-scripts` followed by `npm run test:integrations`. These tests need no database, broker or application network. They check actual registration and decorator code. The [storage](../../tests/storage-oracle.test.cjs) and [other adapter](../../tests/extra-batch-oracle.test.cjs) cases separately test the analyzer.

## Remaining work

No description is observation-only. The following work concerns behavior outside the narrow examples.

- NestJS needs stronger evidence for active routes, override order, async propagation, transport descriptors and broker ownership.
- Next.js needs evidence for dynamic configuration, indirect component exports, render timing and commands invoked through wrappers.
- Integrations need evidence for connection identity, module visibility, schema mode, listener activation, CLI overrides and runtime lifecycle. Invalid options can fail before any connection is attempted. A successful options check does not verify a connection.

Keep ambiguous cases advisory. Compare each new predicate with both an actual failure and a working neighbor.
