# How should the engine collect and resolve evidence?

2026-12-17 · Architecture research · [Decisions](../DESIGN.md) · [Previous converter proposal](pack-conversion.md)

## Findings from the local inventory

The [JSON descriptions](framework-inventory/README.md) at `3728cc0` already contain reciprocal relations. Treating each relation as an instruction to run the target first would reject valid packs before reading any project.

| Independent description | Features | Directed relations | Features without numbered candidates | Mutually reachable groups with multiple members |
| --- | ---: | ---: | ---: | ---: |
| NestJS | 38 | 57 | 13 | 2 |
| Next.js | 39 | 52 | 15 | 1 |
| NestJS integrations | 19 | 1 | 8 | 0 |
| Total | 96 | 110 | 36 | 3 |

Method: in each file separately, take each feature key as a vertex and each local `relations` entry as a directed edge. Check that every target exists. Group two vertices together when each reaches the other. Exclude context hints and singletons. The three groups are:

- NestJS: controller, httpAdapter, injectable, injection, lifecycle, module, provider, route, versioning.
- NestJS: filter, globalEnhancer, guard, interceptor, pipe, requestParameter.
- Next.js: page, routeHandler.

Three distinct kinds of cycle need different treatment. Two feature descriptions can refer to one another. An impossible evaluation order between required computations is a contract problem. A dependency cycle in application code needs release-specific evidence about the actual registrations and resolution context. None implies either of the others.

A feature without a numbered rule can still help locate code, explain a registration or supply evidence for another rule. For example, the NestJS injectable description participates in provider discovery. Restricting discovery to rules would lose those observations.

## Two upstream mechanisms

### ESLint v9.39.1: collect local observations

The [rule guide](https://github.com/eslint/eslint/blob/v9.39.1/docs/src/extend/custom-rules.md#L68-L80) describes entry and exit visitors. The [linter](https://github.com/eslint/eslint/blob/v9.39.1/lib/linter/linter.js#L1046-L1216) gets traversal steps, registers selectors from configured rules and drives the visitor. The [enhanced parser fixture and assertions](https://github.com/eslint/eslint/blob/v9.39.1/tests/lib/linter/linter.js#L8760-L8855) collect node types for a decorated class. They expect the decorator in the traversal and repeat the check with reused source.

Transferable lesson: a host can collect local observations for several interested checks together. Parser coverage matters. A skipped decorator can look like a missing decorator. Require a synthetic alias and decorator case before trusting a parser. This example gives no evidence about module visibility or effective application registration. Executable rule listeners would also need a different boundary for isolated packs.

### TypeScript v5.9.3: a lookup can change while its caller stays untouched

The [compiler API guide](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API) describes a program and its host. In this release, the [reuse checks](https://github.com/microsoft/TypeScript/blob/v5.9.3/src/compiler/program.ts#L2348-L2385) refuse to reuse structure when a previously missing file appears. The [freshness checks](https://github.com/microsoft/TypeScript/blob/v5.9.3/src/compiler/program.ts#L1228-L1277) also consider options, source versions and invalidated resolutions.

The [watch fixture](https://github.com/microsoft/TypeScript/blob/v5.9.3/src/testRunner/unittests/tscWatch/moduleResolution.ts#L16-L88) changes the main entry of a referenced package, then restores it. Its [expected output](https://github.com/microsoft/TypeScript/blob/v5.9.3/tests/baselines/reference/tscWatch/moduleResolution/watches-for-changes-to-package-json-main-fields.js#L89-L366) moves from zero errors to TS2305 in the unchanged importer and back to zero. This test covers package metadata. The missing-file case above comes from source inspection.

Transferable lesson: if reuse is introduced, it must track the search space as well as existing hits. The default compiler host has filesystem access. Only an authorized project view could supply inputs to our analyzer. If a version or symbol can only be resolved by reading excluded files, surface the evidence gap. Neither upstream project determines our parser choice.

## Three approaches to compare

| Approach | Strong case | Cost or failure to test |
| --- | --- | --- |
| File visitors with final aggregation | Local option and decorator predicates | A missing sibling or a provider outside the file requires an additional scoped index. Early absence decisions depend on visit order. |
| Resolve every relation in each scoped view | Straightforward reference for comparing outputs and tracing omissions | Resolving unused relation paths can consume time and memory. Measure on synthetic large workspaces before promising performance. |
| Collect scoped registrations first, then resolve requests from checks and map queries | Supports forward references and avoids pursuing unrelated relations | Must track incomplete sets, recursive requests and provenance. Two query orders must yield identical findings. |

The initial comparison favored the third approach. The follow-up review below favors the second for the first release. Demand-driven resolution within a single view and incremental reuse between edits are independent decisions. A project map is reviewed user data and cannot double as an automatically updated cache.

## Follow-up review on 2026-12-17

A review by several language models recommended scoped eager resolution for V1 and demand-driven resolution as a possible later optimization. In a separate comparison two models favored eager resolution and one favored demand-driven resolution to avoid unnecessary work. None of these responses measured performance.

**Revised recommendation, pending approval.** For each authorized before and proposed view, collect registrations per consumer and application. Determine which relations active checks and requested map outputs require, including indirect dependencies. Resolve those relations across their entire applicable scopes before evaluating predicates. If dependency declarations are incomplete, broaden the analysis within the authorized scope or report the gap. Do not infer execution dependencies from the descriptive relations counted above. A feature with no numbered candidate may supply essential inputs.

The difference is easiest to see when a registration is missing. Start from every applicable required injection site, including those with zero matches. Enumerate visible registrations for that site. A proven empty result can support a missing-provider finding only when scope and visibility are complete and exceptions are excluded. A dynamic registration that could supply the token makes absence uncertain. Starting solely from discovered providers would miss exactly the sites that need this check. Demand-driven resolution can handle this too, provided every obligation initiates a query.

Keep the following project constraints when interpreting the advice:

- The reviewed map cannot establish framework activation. Resolve that from versioned source and configuration evidence. Compare both views before calling a violation new.
- An indeterminate semantic result remains visible. Its enforcement policy is open. A required check that fails to run stops the change. A healthy evaluation can still encounter incomplete evidence.
- Prefer a single analysis strategy for V1. If measurement later shows excessive resolution cost, compare demand-driven evaluation on the same synthetic inputs. Measure collection, resolution, reporting and peak memory separately. Faster resolution cannot fix a bottleneck in shared collection. Require equivalent findings, related locations and uncertainty reasons under reordered queries, as well as independent expected results. No performance threshold has been agreed.

## Independent model review on 2026-12-17

A second model review received the three alternatives and the same cases without the earlier recommendation. This review also favored B for V1 on auditability grounds. It supplied no performance evidence.

**Correction to the earlier rationale.** Missing providers test whether the engine enumerates every applicable check site. They do not distinguish eager from demand-driven resolution when both enumerate those sites exhaustively. For each view and consumer, collect the subjects of the checks independently of successful matches. Account for every applicable rule and subject pair, including those returning zero matches. A site with no evaluation result reveals a coverage gap. If subject discovery itself is incomplete, report that gap at scope level even when no site is known. Map queries can request observations but cannot introduce V1 prohibitions.

For example, remove the only visible registration while keeping a required injection site unchanged. With complete visibility, expect a missing-provider finding. Introduce a dynamic registration that may supply it and expect uncertainty instead. Remove the obligation itself and expect no such finding. Run all three cases in either evaluation order. A return path through an alias still needs the [NestJS resolution checks](nestjs-core.md) before diagnosing a cycle.

The cost objection applies even with independent packs. A broad active relation set in one consumer may have many branches that individual checks never read. Benchmark this case within one pack. Resolving an unrelated, inactive pack would indicate a scope bug. Consider C only if equivalent results, including coverage and uncertainty, can be demonstrated at lower measured cost where B misses an agreed budget.

## Cases that distinguish the approaches

1. **Explicit injection token.** In the [UsersService examples](framework-inventory/examples.json), register both the provider and the token before resolving either. Preserve the parameter site, the token declaration, each alias hop and the terminal registration. An independent value breaks the path. A return to the owner warrants [cycle analysis](nestjs-core.md), with the entry point and deferred edges retained. An opaque explicit token leaves lookup unresolved. Reversing input order must change none of these outcomes.
2. **New file without a prior match.** For [Next.js App Router](nextjs-app-router.md), record the eligible membership of the physical segment. Add an active handler beside an existing page. Expect one new conflict referencing both files. Move the handler to another endpoint to clear it. A different app or an unresolved extension list must never produce that same proven finding. A [SvelteKit pair](sveltekit-route-ownership.md) has its own policy.
3. **Versioned settings.** Change only the applicable extension configuration and repeat the same ownership query. The answer can change even when the source bytes match. If the previous view could not establish activation, a new positive observation alone cannot establish novelty.
4. **Discovery without a block.** A registered controller in `users.ts` remains discoverable. A suffix on an ordinary class cannot establish registration. The reviewed [CLI behavior](nestjs-ext-cli.md) cannot justify a mandatory rename.
5. **Isolation.** Run each pack alone and then together, with an overlapping file name in two consumers. Each pack must retain its observations and original source ranges. No relation lookup may traverse another pack's private identifiers.

For every case, compare the expected answer with the result for reversed discovery order, an unrelated edit and a clean rebuild. Preserve the reason for any uncertainty. A broken required transform is an operational failure, even if no finding was produced.

## Evidence limits

The release source and expected output above take precedence over secondary documentation. A model review highlighted absence tracking and stale results. Its response is design input only.

The local graph counts were computed from the JSON files. Upstream code, fixtures and expected outputs were read. No upstream tests, application code, performance measurements or engine simulations were run. The comparison establishes requirements for a design discussion. It selects no dependency or release for implementation.
