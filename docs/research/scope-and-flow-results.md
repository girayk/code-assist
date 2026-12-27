# Scope and flow verification

2026-12-17 · Source checkpoint 89cce22 · [Coverage](framework-inventory/README.md#executable-coverage) · [Previous measurements](extended-results.md) · [Operator guide](../../plugins/claude/README.md)

This checkpoint predates the [fourth pass](engine-depth-results.md), which revisits the limits on async calls, inheritance, import paths and uncertainty.

The third pass brings the 25 independent packs to 32 checks across 24 inventory descriptions. Eight previously observation-only descriptions now have narrow predicates. The other 72 descriptions retain observations or release evidence. The coverage test exercises all 32 predicates. No measurement here estimates accuracy on real applications.

## Resolving registrations

The [NestJS document](https://github.com/girayk/code-assist-packs/blob/main/npm/@nestjs/core/v12/pack.json) declares the target and global flag for additional metadata, plus the imported wrapper that may defer references. The [scanner](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L265-L353) combines decorated and dynamic arrays. The [container](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/container.ts#L233-L245) supplies global visibility. The [circular dependency guide](https://docs.nestjs.com/fundamentals/circular-dependency) describes delayed references.

The host tracks each resolved metadata object independently. A shared constant retains one identity. Separate factory calls can expose different registrations. A bound static method can return its own class with a readonly key. An unresolved factory, detached method, deferred object allocation or ambiguous alias stays uncertain. Runtime deduplication strategies, asynchronous factories, arbitrary side effects, inherited metadata and dynamic overrides remain open. Instance ordinals can shift after insertion or reordering. A cycle witness alone carries no blocking rule.

[Dynamic scope fixtures](../../tests/dynamic.test.cjs) change a key behind a renamed import, preserve the base provider list, compare multiple instances, exercise global flags and cyclic imports, and change the JSON field names. Uncertainty attaches to a verified application root where possible. A gap in an independent root cannot mask a new missing registration. A gap in the same root still prevents an unsupported claim of novelty.

## Added predicates

| Predicate | Release evidence | Tested limits and correction |
| --- | --- | --- |
| NEST-CONFIG-001 | [Config 12.1.1 rejection](https://github.com/nestjs/config/blob/1800f52c537aa74c7c3ae1fd5b32dce88aed2152/tests/e2e/validate-function.spec.ts#L91-L105) | Keep one truthy validator option. A final falsy override is valid. Unknown spreads or generated schemas stay unresolved. No environment values are read. |
| NEST-OAS-001 | [Swagger 12.1.3 prefix cases](https://github.com/nestjs/swagger/blob/37db774e171896d77b61c85e3c8218648a5e835d/test/decorators/api-extension.decorator.spec.ts#L175-L202) | Use the lowercase x- prefix. A helper may supply the resolved string. A bare prefix passes this predicate. |
| NEXT-ACTION-001 | [Module exports](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/01-directives/use-server.mdx#L48) and [negative fixture](https://github.com/vercel/next.js/blob/v16.5.2/test/e2e/app-dir/actions/app-action.test.ts#L1005-L1030) | Export async functions from marked modules. Move other values elsewhere. Follow named aliases and exclude types. Opaque wrappers remain uncertain. |
| NEXT-CACHE-001 | [Cached functions](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/01-directives/use-cache.mdx#L42-L62) | Under an enabled configuration, make the cached function async. Preserve unexported helpers outside an inline boundary. |
| NEXT-FILE-001 | [Error files](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/error.mdx#L21) | A direct local boundary component needs the client directive. Accept a resolved client re-export. Other re-exports and wrappers can remain unknown. |
| NEXT-CLIENT-001 | [Metadata restrictions](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/04-functions/generate-metadata.mdx#L110-L120) | Keep metadata on a server page or layout and isolate client behavior. Exclude type-only exports. |
| NEXT-RENDER-001 | [Static parameters](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/04-functions/generate-static-params.mdx#L303-L311) | Return an array on a dynamic page or layout. Require a nonempty array under Cache Components. Unknown configuration prevents an empty-array finding. Other segment constraints remain open. |
| NEXT-ISR-001 | [Route handler guard](https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/server/web/spec-extension/revalidate.ts#L55-L80) | Move updateTag into a Server Action or choose appropriate revalidateTag semantics. Direct calls and straight-line helper chains carry locations. Nested callbacks, conditionals and indirect dispatch are outside this proof. |

The [Next.js pack](https://github.com/girayk/code-assist-packs/blob/main/npm/next/v16/pack.json) binds v16.5.2. The [module tests](../../tests/modules.test.cjs) include unused and erased imports, alternate roots, proxy-only modules, diamonds, cycles, shadowing, aliased exports and runtime configuration. Static edges are candidate reachability. A bundler may remove code, resolve conditional exports differently or load further modules dynamically. The [argument tests](../../tests/arguments.test.cjs) distinguish imported origins, aliased decorators and uncertain execution sites.

## Distribution checks

- An empty Git export installed eight cached npm packages with lifecycle scripts disabled. All 129 tests passed. Local strict validation and ZIP integrity passed. The 60 extracted files matched the working archive byte for byte. Directory submission still lacks a project license and the validator warned about the icon.
- [Claude Code 2.1.351](../../scripts/claude-smoke.cjs) ran both archive modes in disposable homes. The harness uses scripted loopback responses. Each run read five guides, rejected all eight new cases and retained the four previous denials. The dependency fixture now registers through a static factory with a readonly token. The action fixture changes an export reached through a barrel. A valid independent handler was written and changed from GET to POST. No actual model, permanent installation, user application or upstream test suite participated.
- The [measurement driver](../../scripts/measure.cjs) ran 30 fresh Node invocations with synthetic files and receipts disabled. Repeat medians over five observations were 66.5 ms disabled, 269.4 ms and 263.4 ms for route and token changes at 100 callers, and 548.4 ms and 581.5 ms at 1,000 callers. These inputs primarily exercise registration and ownership. They do not benchmark deep application import graphs.

The next useful controls are stable identity across reordered dynamic instances, explicit unknown paths for unsupported control flow, and regression cases for bundler-specific module boundaries. The current results establish the tested subsets only.
