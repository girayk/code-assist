# V1 engine data flow

2026-12-17 · Design target · [Scoped full resolution](../DESIGN.md#2026-12-17--v1-uses-scoped-full-resolution-b)

## Purpose and boundaries

Code-assist is a Claude Code plugin for JavaScript and TypeScript projects. It starts disabled and keeps configuration, reviewed map and state local to each enabled project.

## Plugin integration criteria

The [plugin boundary review](../research/claude-code-plugin-boundaries.md) targets CLI 2.1.351. The first proposed adapter uses local synchronous command hooks. The adapter owns protocol validation, project activation and deadlines. Keep Claude Code event names out of framework packs.

| Input | Data available to the engine | Adapter response |
| --- | --- | --- |
| PreToolUse for Write or Edit | Authorized before view and reproducible overlay | Deny a proven new blocking violation with a correction. Preserve normal permission checks otherwise. Reconcile actual contents after the call. |
| Shell, injected command or unknown writer | Command or tool input, often without final contents | Report unavailable preview explicitly. Apply a separate command policy. A post-call check can detect a change after the fact. |
| TaskCompleted or Stop | Current authorized project and a captured baseline if available | Request correction through the matching event. An absent baseline leaves novelty unresolved. Host failure and interruption paths prevent a guaranteed final gate. |
| Commit | No universal Claude Code event | Require a separate authorized Git integration for staged content. A working tree check cannot certify a partially staged commit. |

Use explicit failure blocking on supported synchronous pre-action events. Treat missing or malformed engine replies as failures inside the adapter. A plugin that never loads cannot enforce its own checks. Verify registration and disabled-project behavior separately. The host's failure policy does not apply to Stop or TaskCompleted.

Compare candidates through the plugin invocation path. Include installation prerequisites, platform-specific dependencies, cold startup, end-to-end hook latency, peak memory and the size of feedback added to Claude's context. Separate per-edit costs from project-wide checks. Return actionable locations, evidence and corrections to Claude without sending the entire project model. No performance budget or process lifetime is assumed.

## Proposed language adapter

The [parser experiments](../research/parser-bench/README.md) suggest starting with an analyzer-owned TypeScript 6.0.3 Compiler API and a Node bundle. A bytecode executable is a second distribution candidate. Both comparisons used synthetic inputs outside Claude Code. The choice remains open.

- Supply only the consumer's authorized files, effective module settings and view identifier. Apply the same exclusions to directory queries, config references and implicit compiler lookups. A missing input must never trigger an unrestricted fallback to disk.
- Keep compiler objects inside the adapter. Expose stable source ranges, declaration origins, alias edges, availability as a runtime value and evidence of incomplete syntax. The engine can then trace expressions requested by independent pack mappings. A call's return type alone cannot establish its value.
- Verify unchanged consumers when an export, dependency or configuration changes. The same JavaScript source can bind to different files in different consumers. A type-only import can reach a declaration while failing as a value. Keep both facts visible during resolution.

## Engine responsibilities

Given an enabled project and a proposed change, explain which implementations already exist, what the change affects and which proven violations it introduces. Produce read-only map observations and a report that can be audited without rerunning application code. The user controls the committed map. An observation never edits it or creates a prohibition.

The engine runs deterministically without an LLM. Each independent framework pack describes its own features and release evidence. No global feature list, inheritance or shared private keys. The [inventory](../research/framework-inventory/README.md) exercises the design. It supplies no executable grammar.

## Approaches

The [comparison](../research/engine-analysis-flow.md) considered three execution strategies.

- A. File visitors with final aggregation are useful for collection. They still need a way to account for cross-file obligations and absent registrations.
- B. **Selected for V1.** Collect first and resolve the full applicable scope before rule evaluation. This makes it easier to audit which inputs and checks were covered. It may spend time resolving unused branches.
- C. Demand-driven resolution can save work but must account for every skipped branch. Consider it only after measuring B on representative synthetic workloads and demonstrating equivalent results including uncertainty. Cross-edit caching is a separate decision.

## One change, two views

The caller supplies an authorized before view, an atomic set of proposed edits and requested map outputs. The host overlays additions, edits, moves and deletions in memory. Each view runs the same stages from scratch. If the project is disabled, exit before discovery. Commands with unknown effects need separate hook design. An unknown change cannot be represented as an empty edit.

| Stage | Responsibility | Output for the next stage |
| --- | --- | --- |
| 1. Discover | Enumerate eligible manifests and source files. Resolve application roots, consuming workspaces, configuration evidence and actual dependency versions separately in each view. | Scoped inputs plus known exclusions and unresolved boundaries |
| 2. Bind | Match versioned packs, select the converter by pack type and validate required inputs, contract and references. | Independent bindings and explicit coverage gaps |
| 3. Collect | Parse permitted sources, preserve symbol origins and extract observations with pack mappings. Index registrations before following references. | Immutable facts, registration identities and evidence of incomplete collection |
| 4. Enumerate | For each active check identify the domain to inspect and every candidate subject, including sites with zero matches. Include requested map observations and their dependencies. | Expected checks per scope and a record of whether each domain was fully enumerated |
| 5. Resolve | Resolve direct and indirect relations across the complete required scope. Preserve alternative targets, alias paths and missing evidence. | Resolved records with provenance and explicit uncertainty |
| 6. Evaluate | Apply versioned predicates and exceptions. Evaluate applicability conditions that require resolved data here. | One terminal result per expected check, potentially with multiple findings |
| 7. Verify | Reconcile expected subjects, results and domain completeness. Reject stale, malformed or missing required results. | Coverage report and validated findings |
| 8. Compare | Match findings across views and classify novelty. Return the proposed map observations separately. | Stable diagnostics, unresolved comparisons and operational status |

Only the host can read authorized inputs. Exclude environment files, Git metadata, ignored paths and targets outside the project, including indirect paths through symlinks. Never execute application configuration. An inaccessible source of version evidence leaves the version unresolved. A manifest range cannot pick release rules. Pack transforms receive bounded immutable data, cannot import or access disk, network or environment, and cannot authorize or block changes. Their isolation mechanism remains open.

Each stage consumes results from the same immutable view. If the underlying project changes during a run, discard stale results and rebuild both views against the new base. If the proposed edit no longer applies, return a failed check instead of publishing a decision for different content.

The host records required pack bindings from project configuration and dependency evidence before loading any pack. For each valid binding it records the active rule set independently of the results a pack returns. A missing required binding cannot silently turn into unsupported coverage. If activation itself is unresolved, identify that uncertainty at the consumer level.

## What must survive conversion

- **Scope.** Partition every observation by view, consumer, application, pack binding and evaluation context. Include the effective module, test compilation or route root where relevant. Two apps using a shared file can have different resolutions.
- **Identity.** Keep the declaration, registration, lookup site and resolved target distinct. A string token and a same-named class are different values. Within one view retain the source range and derivation inputs for each fact.
- **Coverage.** Keep one record per active check and domain even if no subjects were found. Record which inputs were searched and which unresolved inputs might affect that domain. An empty complete domain can legitimately require zero evaluations. An incomplete domain cannot certify absence.
- **Ordering.** A feature reference does not schedule computation. Register identities before resolving links. Revisit a cyclic set of dependencies only while new evidence appears. Retain unresolved cycles and their paths. The pack describes the conditions under which an application cycle violates a rule. Exceeding the required computation budget is an operational failure.

If subject discovery requires resolution, seed the broader candidate domain first. For example, start from all injection sites in potentially reachable modules and prune proven inactive cases after resolution. When new subjects emerge, expand the expected set and resolve again until stable before evaluation. Never start a missing-provider check from the providers that were found.

For example, assume one consumer, one active rule and two required injection sites. The first resolves and the second has an opaque token. Two completed evaluations yield one pass and one indeterminate result. Receiving only the first result is a required check failure. If an opaque declaration might hide more sites, report incomplete discovery in addition to both known outcomes. Counts alone cannot verify coverage. Compare the expected and returned identities and reject duplicate or foreign results.

## Tracing computed identifiers

When the pack selects an expression as a lookup key, apply the same identity projection to its declaration and use. Trace imports, aliases, arguments and reachable return values without executing application code. Preserve identity through each hop. Report the first unresolved input and the alternatives it affects. A call expression alone never establishes uncertainty. An unsupported operation required by a binding is a contract failure, distinct from a supported operation encountering runtime-only data.

For example, the [NestJS token study](../research/nestjs-injection-tracing.md) distinguishes passing a function from invoking it. An imported helper returning a constant can identify a visible registration even if the consuming class uses another local name. Return the evidence to the coding assistant. Do not ask the user to infer generated code behavior or choose a provider to make a check pass.

The [expression study](../research/static-expression-resolution.md) proposes one host operation for both identity and field requests. Keep alternative values attached to their path conditions. If two uses read the same stable choice, the key comparison may be conclusive even when the exact string is unknown. A proven mismatch excludes that binding only. Check all visible alternatives before claiming absence. For object fields, track the last effective write along each requested path and preserve uncertainty only where it can affect the result. Resolve these inputs within stage 5 for all applicable subjects.

## Outcomes and comparison

| Observation | Proposed handling |
| --- | --- |
| Check succeeded, failed its predicate or was proven inapplicable | Record pass, proven violation or inapplicable with supporting evidence. |
| A dynamic input can change the answer | Record indeterminate with its cause and affected scope. Enforcement policy requires a separate decision. |
| No supported pack for a library | Report unsupported coverage. Do not claim compliance. |
| Required pack missing, malformed output, timeout or expected result omitted | Stop the change as a failed required check. Report the failing component. |
| Only a convention or suggestion applies | Preserve it for discovery. No V1 violation follows. |

Compare by consumer, application, evaluation context, pack and canonical rule, then by semantic subject and affected participant identities. Keep offsets and snapshot IDs out of cross-view matching. Preserve distinct repeated occurrences. If matching is ambiguous or the previous view could not establish absence, report uncertain novelty. A changed line number alone cannot create a new violation. A move may change the semantic subject when placement is part of the rule. A newly created subject can be new when the before view proves its absence. Do not assume rule equivalence across release changes. When the applicable release or pack revision changes, require an explicit compatibility mapping for comparison or mark novelty unresolved.

For a proven new violation show the file and line, related evidence sites, rule, release source and correction. Include an existing implementation only with evidence of identity. A file-only conflict can point to line 1 of the new file and identify the whole file as the subject. If a configuration edit activates two existing files, use the edited setting as the primary location when its causal role is proven. Do not infer duplicated behavior from similar names or calls. Sort results by project-relative path, location, rule and subject.

## Synthetic acceptance examples

These are proposed expectations for [NestJS core](../research/nestjs-core.md), [Next.js routing](../research/nextjs-app-router.md) and the [worked examples](../research/framework-inventory/examples.json). The [engine tests](../../tests/engine.test.cjs) cover a subset. The rows below remain acceptance targets wherever the pilot report lists limitations.

| Change | Expected result |
| --- | --- |
| Remove the only visible binding for a required token from a closed module scope | The unchanged injection site is still enumerated. One new NEST-DI-006 if the release evidence and all preconditions hold. Point to the injection site and suggest registering or exposing the token. |
| Replace the binding with an opaque dynamic module that might supply it | Indeterminate lookup. Do not diagnose a missing provider. |
| Follow an explicit token via useExisting back to the owner | Preserve the alias path and check actual resolution context. Matching type names alone cannot prove self-injection. An independent useValue stub breaks this path. |
| Add an active app/items/route.ts next to an existing active app/items/page.tsx | One NEXT-APP-001 at app/items/route.ts line 1, referencing the page and the pinned release guide. Suggest moving the handler to a separate endpoint. |
| Change only extensions so both files become active | Recompute ownership. Report the configuration change and both paths. With unknown previous activation, report uncertain novelty. |
| Move the handler to a second app, reverse traversal order or run packs separately | No cross-app pairing. Order and unrelated packs cannot change per-pack outcomes. |
| Omit a required result while all other checks pass | Coverage verification stops the change. No source violation is invented. |
| Shift an existing conflict by blank lines | No new finding. Keep the current locations available for explanation. |

## Remaining decisions

The pilot recorded provisional choices and measured hook behavior. The broader design still needs multi-manager release evidence, mutation and alias semantics, cross-turn baselines, discovery completeness, command coverage and proof of upstream documentation consultation. The pilot's successful checks do not close those questions.
