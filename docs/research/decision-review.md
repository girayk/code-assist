# Blocking decision review

2026-12-17 · [Design](../DESIGN.md) · [Data flow](../specs/engine-data-flow.md) · [Earlier evidence](framework-evidence.md)

The current pilot still needs independent verification before it can serve as a sole enforcement gate. The work below changes existing decisions. The inventory remains at 25 packs, 133 rule IDs and no observation-only rows in the original framework group.

## Evidence decisions on 2026-12-17

The [initial source screen](v1-evidence.md) covered 40 checks. The remaining [41 NestJS core](v1-core-review.md), [36 Next.js](v1-next-review.md) and [16 integration](v1-integration-review.md) decisions were reviewed separately. The [alignment test](../../tests/decision-evidence.test.cjs) compares IDs, dispositions and witnessed findings. A hold preserves detection and recommendations while excluding the result from denial and pending violations.

| Pack group | IDs | Can block in a covered case | Advisory only |
| --- | ---: | ---: | ---: |
| NestJS core at 12.7.2 | 53 | 48 | 5 |
| Next.js at 16.5.2 | 45 | 42 | 3 |
| Other packs | 35 | 26 | 9 |
| Total | 133 | 116 | 17 |

The table shows the state after 2026-12-22. Since then a failure that is reproduced with the pinned package and follows from its source is enough to block ([decision](../DESIGN.md#2026-12-22--blocking-requires-certain-failure)). Twenty-five rules left hold on that day. Eight became advisory because the code can still run: `NEST-NODE-001`, `NEST-QUEUE-001`, `NEST-QUEUE-002`, `NEST-CACHE-001`, `NEST-CONFIG-001`, `NEST-CQRS-001`, `NEST-CQRS-002` and `NEST-MS-001`.

The [12.6.3 review](nest-12.6.3.md) reuses the same 53 core IDs. For an exact core and common pair it allows 46 checks to block in covered cases and keeps seven advisory. Controller host and middleware startup rejections apply only on the reviewed 12.7.2 pair. The testing pack is separate. The totals above count distinct IDs across the primary releases.

The [Next.js matrix](next-release-review.md) keeps all 45 IDs. On 16.3.5, 41 can block in covered cases and four advise. On 15.5.26, 33 can block, three advise and nine do not apply. A [shared witness](../../tests/decision-next-release.test.cjs) verifies each decision against the tagged sources. The coverage totals above count each ID once.

The [coverage tables](framework-inventory/README.md#executable-coverage) mark advisory cases in the observable subset and retain each remaining-work column. They measure whether a feature has an executable example. They do not measure production accuracy.

- The [pipe](https://docs.nestjs.com/pipes#custom-pipes) and [filter](https://docs.nestjs.com/exception-filters#exception-filters) contracts require callable transform and catch members on instances. [Class and method probes](../../tests/framework/parameters.cjs) exercise each validator and the [name bypass](https://github.com/nestjs/nest/blob/v12.7.2/packages/common/utils/validate-each.util.ts#L16-L31). Functions pass the decorator check. A missing member alone remains advisory because it may be inherited. Stacked decorators and static name replacement leave the target uncertain.
- The [queue](https://docs.nestjs.com/techniques/queues) and [CQRS](https://docs.nestjs.com/recipes/cqrs) class contracts apply to directly registered decorated providers with inspectable ancestry. [Adapter probes](../../tests/integrations/adapters.test.mjs) exercise the pinned queue explorer up to host rejection without starting a broker, and both buses through registration and dispatch. The checks make no claim about manual startup or successful job processing.
- The [SSE contract](https://docs.nestjs.com/http/server-sent-events) and pinned [response check](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/router-response-controller.ts#L826-L832) support NEST-RESP-002 for direct inert results. Isolated probes accept an async Observable and an interceptor replacement, and return HTTP 500 for an async string. The shared witness now yields 126 blocking occurrences across 116 IDs and 17 advisory occurrences.
- A suspect factory or default schema does not prove it will run. [Working neighbors](../../tests/framework/core-batch.cjs) bypass validation and override serializer defaults. [Hook controls](../../tests/hooks.test.cjs) verify advisory output.
- The [RPC proxy](../../tests/framework/transports.cjs) delivers a plain response as one item. Its interface recommends an Observable. A plain result cannot justify a denial in this release.
- The [image probe](../../tests/framework/next.cjs) accepts legacy layout fill despite an explicit false fill flag. Ordered writes and an unresolved layout are covered by [JSX controls](../../tests/fields.test.cjs).
- The [participant cases](../../tests/context.test.cjs) exclude static methods from instance discovery, retain empty interval and timeout keys, and treat repeated native response decorators as unresolved. Cron generates a fresh name for an empty string.
- [Configuration controls](../../tests/next-oracle.test.cjs) separate invalid list entries and blank directories from unverified type mismatches. The latter have distinct advisory subjects. An unresolved extension list affects route discovery. Independent direct settings retain their own evidence.

A [leading-dot path](../../tests/next-oracle.test.cjs) previously produced zero planned group checks. Two isolated 16.5.2 Turbopack builds rejected the duplicate `/.well-known/info` and accepted a different sibling path. This extends the existing [group conflict requirement](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/route-groups.mdx). Dynamic, intercepted and slot paths retain their separate limits.

Two readers of the same baseline could both publish and lose a pending conflict. [Writer tests](../../tests/session-writers.test.cjs) exercise absent and stale baselines, an occupied stage and a failed rename. A hook replay publishes the winning baseline during the losing hook's scan. A retry retains the conflict. Post-action and completion checks now reserve the session stage before reading the baseline. A [nested prompt](../../tests/hooks.test.cjs) cannot accept an edit during that scan. Overlapping publication returns an explicit retry error. Resume and source preflight also detect an occupied stage. Neither removes another writer’s file. When multiple allowed edits share one starting view, the [interrupted delivery test](../../tests/hooks.test.cjs) combines a configuration Edit and a route Write. Each passes independently. The next prompt recovers their joint conflict only when reversing matched content hashes reconstructs the previous view. A changed proposal or unrelated disk update can prevent recovery. Previews expire on prompt capture or completion. A preflight cannot make an external write atomic.

The current checkpoint passed 439 standard tests, 205 isolated framework tests and 14 integration tests. The standard count includes 438 batch cases and the final combined mutation run separately. The framework count includes the two imported-helper builds verified separately and excluded from the 203-case batch. The [staged control](../../tests/lifecycle.test.cjs) accepts an advisory alone and retains it alongside a newly denied handler result.

Strict validation passed. Both temporary Claude Code archive modes denied 46 invalid operations, accepted two advisory writes and allowed the positive controls. All 61 archive entries matched the generated distribution byte for byte.

## Remaining advisory decisions

The table groups the 17 remaining holds by the evidence still needed. The [source ledger](v1-evidence.md), [core review](v1-core-review.md), [integration review](v1-integration-review.md) and [Next.js review](v1-next-review.md) retain the release-specific details. A rule leaves this table when its failing call and a working neighbor were run with the pinned package.

| Cases | IDs | What could change the decision |
| --- | ---: | --- |
| Validation and serialization | 4 | Prove invocation, schema selection and error paths. An overridden default or a skipped validator can work. |
| Declared Node range | 1 | None. `engines.node` does not stop the program. |
| RPC filter result | 1 | The pinned [proxy assertions](https://github.com/nestjs/nest/blob/v12.7.2/packages/microservices/test/context/rpc-proxy.spec.ts#L299-L319) accept ordinary values. Revisit only if this behavior changes. |
| Event handler target | 1 | A property with another decorator below `@OnEvent` can run. The engine must leave it unresolved first. |
| Queue and CQRS base classes | 4 | The application runs when the integration module is not imported, in preview mode, before `init()` or with manual registration. Require an imported registration and an active startup. |
| Cached native response | 1 | Report only a handler that sends the response and also returns a value. |
| Competing validation options | 1 | Release 12.1.1 ignores the schema. A later release rejects both options. |
| Provider-only message pattern | 1 | The application starts, and a controller may answer the same pattern. |
| Next.js migration, loading and basePath | 3 | Resolve the TypeScript recommendation versus minimum discrepancy. Find evidence for the selected loading component and the exact invalid basePath branches. Neighboring page failures and valid prefix examples are insufficient. |

## Earlier latency sample

The synthetic [measurement](../../scripts/measure.cjs) used fresh Node 26.15.0 processes on this Mac. Each row has one initial Write preflight and five repeats. Values are milliseconds. These are local latency samples only.

| Input | Initial | Median of five repeats |
| --- | ---: | ---: |
| Disabled | 64.4 | 63.5 |
| Route conflict, 100 callers | 312.4 | 313.4 |
| Token edit, 100 callers | 305.8 | 304.0 |
| Route conflict, 1,000 callers | 627.7 | 622.2 |
| Token edit, 1,000 callers | 633.6 | 623.3 |

## What the report establishes

All 133 rule IDs across 25 packs now report candidate counts. The [inventory test](../../tests/coverage.test.cjs) requires a planned violation, a finding in the same consumer and a matching count of terminal results for every rule. It also checks the manifest-only view and adds a leading comment to every JS and TS source in the combined fixture. The multiset of finding identities must stay unchanged. This caught eight integration rules whose subjects included the startup call offset. Offsets now distinguish repeated calls within a view only.

Run `npm run test:decisions` for the small suite after changing a collector. Add a failing example, a passing neighbor and a case where the answer depends on runtime data. Include a dropped-evaluator test for new paths. Use the isolated framework suite for a batch of changes and keep counterexamples as fixtures. The [Nest comparison](nest-tool-comparison.md) shows which cases were checked against real startup.

For a planned check, compare `coverage[].planned` with `count`, inspect `scans` for input lists and completeness, and follow each `evaluations` record by scope, candidate and rule. A result can be a pass, a violation, unknown or inapplicable. Candidate IDs belong to one analysis view. The comparison across edits uses semantic subjects and multiplicities. A missing, duplicated or unexpected result fails analysis. An omitted input that the enumerator itself never recognized can still escape verification.

The [plan tests](../../tests/plan.test.cjs) drop one required DI result while retaining its sibling, repeat a candidate, skip a source scan and bypass a selector evaluator. The [ownership tests](../../tests/identity.test.cjs) remove a whole scan and drop a directory evaluation. All these tests go through `analyze`. An opaque layout yields a partial domain. Syntax recovery can also leave a partial source scan while independent path checks remain conclusive.

## Automated counterexamples

The [shared fixture](../../tests/decision-fixture.cjs) drives two additional tests. Both discover the current packs at run time.

- [Omissions](../../tests/decision-omissions.test.cjs) removes one terminal result per rule, one analysis at a time. The analysis must reject the specific missing rule and candidate. A separate test skips the entire participant collector. This exposed an error where the caller credited every startup site as visited after an empty scan. The collector now records visits as it consumes the planned sites. The engine also rejects a bound rule with no plan.
- [Mutations](../../tests/decision-mutations.test.cjs) reverses the file map, changes line endings, renames a NestFactory import, redirects 103 named Nest imports through renamed exports in 22 source files and inserts a malformed sibling in separate runs. The test compares finding identities and multiplicities. A second sequence removes the lock evidence, simulates a retry, restores the evidence and then checks a correction. All 103 pending occurrences across 99 rule IDs survived the gap. The other 34 advisory occurrences never entered the pending set. Without prior evidence the same reappearing findings were uncertain.

These are deterministic checks of analysis and session behavior. They do not establish the runtime semantics of all rules. To extend the suite, add a witness to the shared fixture, a cheap paired case in a `tests/*-oracle.test.cjs` file and a matching runtime pair when the framework is available. The inventory test fails if a new rule has no witnessed violation.

The [dependency oracle](../../tests/nest-oracle.test.cjs) independently requires one planned result for each literal, constant, helper, re-export and opaque target. The [alias registration](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/module.ts#L442-L459) supplies an injection request and the [injector](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L744-L763) unwraps the deferred target. Six [isolated probes](../../tests/framework/nest.cjs) cover resolution and rejection for explicit tokens, deferred aliases and inherited explicit parameters. A shorter constructor keeps inherited [explicit tokens](https://github.com/nestjs/nest/blob/v12.7.2/packages/common/decorators/core/inject.decorator.ts#L43-L62) unless it overrides the same position. The [injector](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L683-L724) takes optional flags from the nearest class with its own metadata. [Upstream assertions](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/injector.spec.ts#L2473-L2540) distinguish inherited, replaced and empty constructors. Eight additional probes exercise these combinations, including disabled decorator metadata and sparse lists. The effective design list can come from a grandparent when a child constructor emits no design types. The [class list decorator](https://github.com/nestjs/nest/blob/v12.7.2/packages/common/decorators/core/dependencies.decorator.ts) overrides emitted types on its own class. Six additional probes distinguish an inherited list, a replacement by empty emitted metadata and a type supplied through a decorated parent parameter. A proven optional gap inside a known list passes under the [optional resolution path](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L551-L568). A required hole remains unknown. The [sparse factory test](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/injector.spec.ts#L491-L521) does not cover that constructor case.

The [deferred registration tests](../../tests/dynamic.test.cjs) require the same dynamic module instance to retain its exports through a direct and deferred reference. The [pinned compiler assertions](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/compiler.spec.ts#L32-L68) verify memoization and token equality. Only a shared bound object is followed. Fresh allocation and opaque factories remain unresolved. A [combined mutation](../../tests/decision-mutations.test.cjs) changes the shared provider graph, inherited class list and Next.js helper in one analysis. All 137 findings retain their comparison identities.

The [workspace oracle](../../tests/next-oracle.test.cjs) pairs two consumers under a hoisted release and checks root selection, shadowed and escaped exports, and field order. Replacing `module.exports` detaches the initial `exports` binding. The Next.js pack also projects configuration functions with unused ordinary parameters. Two isolated builds verify an imported helper returning different page extensions. Phase reads, default parameter expressions, argument inspection and escaped objects remain unresolved. The [Next.js probes](../../tests/framework/next.cjs) confirm that a JSX page conflicts with the route only when the effective configuration includes its extension.

## Lessons from framework linters

The Next.js [script placement rule](https://github.com/vercel/next.js/blob/v16.5.2/packages/eslint-plugin-next/src/rules/no-before-interactive-script-outside-document.ts) follows an imported local JSX name and applies file exemptions. The [view collector](../../src/views.ts) uses the resolved import origin to scope uncertainty when a rendered expression is opaque. An unrelated return call does not introduce a script gap. A conditional expression containing the selected component stays unresolved. The pack retains its own root layout and document roles. The upstream lint rule skips all App Router files.

The Next.js [attribute helper](https://github.com/vercel/next.js/blob/v16.5.2/packages/eslint-plugin-next/src/utils/node-attributes.ts) distinguishes shorthand flags from explicit values. [Field checks](../../src/fields.ts) use that distinction with effective JSX write order. A final true `fill` exempts an image even if its source is dynamic. A later opaque spread can hide that flag. [Regression cases](../../tests/fields.test.cjs) include explicit false, shorthand and both spread orders. No lint runtime dependency is required.

The [Next.js path normalizer](https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/shared/lib/router/utils/app-paths.ts) and [ESLint URL helper](https://github.com/vercel/next.js/blob/v16.5.2/packages/eslint-plugin-next/src/utils/url.ts) informed a [dotted URL test](../../tests/next-oracle.test.cjs). Turbopack rejected two route groups publishing `/guide.html` and accepted `/guide.html` alongside `/guide.pdf`. The previous collector planned zero checks for either path. Literal dotted segments now participate in group detection. Parallel slot evidence retains its narrower boundary.

The NestJS [injection decorator](https://github.com/nestjs/nest/blob/v12.7.2/packages/common/decorators/core/inject.decorator.ts#L38-L59) reads emitted types when `@Inject()` has no argument. Four real [context tests](../../tests/framework/nest.cjs) cover a constructor and a property with the provider present and absent. Both missing cases previously returned unknown. The [fast controls](../../tests/nest-oracle.test.cjs) also require an unknown outcome when the class token is erased or the metadata settings are unavailable.

## Counterexamples and remaining limits

| Decision | Verified behavior | Boundary |
| --- | --- | --- |
| [Edits, staged files and retries](../../tests/lifecycle.test.cjs) | A syntax error in an unrelated file preserves route conflict enforcement. Pending findings survive an opaque configuration or lost binding and clear after a verified correction. | A shared import graph can make several related checks uncertain. Start a fresh session after upgrading. An interrupted, unobserved change can still escape. |
| [Consumers and releases](../../tests/consumer-isolation.test.cjs) | A module-format manifest below a route keeps the route in its application. Sibling bootstrap calls cannot seed local scans. A child borrowing an ancestor npm lock needs a matching workspace entry and a compatible exact release. | The required list checks pack presence project-wide. Review each consumer's gaps. Unsupported dependency requests, unverified cross-package module metadata and directories visible only through ignored files remain outside verified coverage. |
| [NestJS 12.7.2](../../tests/framework/nest.cjs) | The module class can satisfy injection. Its constructor and unconsumed aliases introduce requests. Tests cover inherited metadata, dynamic definitions, import order and conditional overrides. | Imperative decorator application can change registration metadata and leaves an explicit gap. The pinned [module implementation](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/module.ts) and [injector](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts) underpin these comparisons. |
| [Next.js 16.5.2](../../tests/framework/next.cjs) | Straight-line CommonJS writes to page extensions follow assignment order. Turbopack accepts the excluded JSX pair and rejects the re-enabled conflict. | Conditional writes, escaped references and opaque calls can leave the layout unresolved. The custom single-extension fixture encountered a separate Webpack loader error. |
| [Identity and reuse](../../tests/identity.test.cjs) | Comment-only edits preserve a bound symbol. Two allocations sharing a description stay distinct. Unary operators and shorthand bindings contribute to reuse fingerprints. | Anonymous lexical sites can move when siblings change. Reuse remains advisory. |
| [Selector outcomes](../../tests/fields.test.cjs) | A skipped check after a failed prerequisite reports inapplicable. An unresolved prerequisite propagates uncertainty. A single top-level call reads its direct options before its own potential write. | Aliases and multiple possible mutations can still prevent a proof. |

## Earlier verification

After the [combined pass](framework-pass.md#combined-checks), `npm test` passed 406 tests, `npm run test:framework` passed 161 and `npm run test:integrations` passed 10. The 131 fast checks are a subset of the standard suite. Strict local validation and the ZIP integrity check passed. The earlier independent audit replay used six Nest contexts, five Next.js Turbopack builds, synthetic hook events and temporary Git repositories. The control, unrelated syntax error and nested module-format manifest all produced a denied Write, staged status 1 and Stop status 2. The comment-only edit was allowed.

Earlier distribution checks verified 61 archive entries against built files. Two isolated runs of `scripts/claude-smoke.cjs --archive`, one with `--installed`, used scripted loopback replies and temporary homes. Both denied the 46 invalid operations and accepted the positive controls. No submission or permanent installation took place. Directory submission still needs a project license and the validator recommends an icon.

Discovery remains a priority. A predicate can account for all candidates it received while the collector missed a supported form. Compare new counterexamples with real startup or builds and add each confirmed discrepancy to the fast suite. Each topic has a witness. Coverage of other code shapes and runtime behavior remains partial.
