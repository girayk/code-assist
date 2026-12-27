# Design decisions

Dated log. An entry describes the decision of that day. A later entry can replace it; the older one then says so.

## 2026-12-17 — Evidence for V1 rules

*Replaced by [Blocking requires certain failure](#2026-12-22--blocking-requires-certain-failure). An official requirement alone no longer permits a block.*

V1 may enforce a requirement when the installed version's official documentation explicitly requires it, or when the framework rejects the behavior and an upstream test covers that rejection. Check the test fixture and its assertions against the implementation. Recommendations, warnings and example layouts alone do not qualify.

User-defined architecture rules are deferred to V2. Earlier proposals about services per module, repository ownership and access between layers are not V1 requirements.

## 2026-12-17 — Pack boundaries

Keep library-specific knowledge in packs. The engine provides deterministic capabilities shared by packs. Each engine feature needs a concrete pack rule and a test. Report uncertainty explicitly and check only newly introduced violations.

The [NestJS core research](research/nestjs-core.md) records evidence and open questions. Candidate IDs do not imply approval for implementation.

## 2026-12-17 — Research assistance

Answers from language models used during research are leads. Verify their claims against primary sources. The enforcement engine remains deterministic and must never call an LLM.

## 2026-12-17 — Group packs by type

Packs declare their group with a type field. Start with `type: "framework"`. The engine uses the group to select shared conversion capabilities. Framework-specific mappings, exceptions and versioned constraints remain in packs. Evaluate ORM and query groups separately later. The precise framework contract is still open. See the [three-framework comparison](research/sveltekit-route-ownership.md).

## 2026-12-17 — Framework language coverage

Design the JSON description language to express every feature observed across framework packs. For example, 12 and 10 features with 3 genuinely shared concepts yield 19 concepts. These figures are illustrative. Each pack describes its own subset. Preserve distinct detection, placement, exceptions and rules even when concepts overlap. A shared label alone cannot establish equivalence.

A feature description should capture how to recognize code, extract values, register identities, resolve references within scope, relate records and evaluate constraints. Include source-backed naming and placement conventions separately from mandatory rules. A CLI-generated suffix can help classify a file without making other suffixes violations. Use bounded deterministic pack functions for transformations that declarative mappings cannot express. The exact syntax remains open.

For example, a route can come from decorators or file structure. For injection, preserve the explicit token and declared type separately. Resolve visible bindings and aliases before comparing registration identities or analyzing cycles. A matching type name alone cannot prove self-injection. Keep unresolved cases explicit.

## 2026-12-17 — Independent pack definitions

Each pack describes its own features using the engine contract. No union file, shared feature catalog, inheritance or references to another pack’s internal feature keys. Adding a pack must leave existing pack definitions untouched. Cross-framework comparisons guide language design only.

## 2026-12-17 — V1 uses scoped full resolution (B)

Decided after the [analysis comparison](research/engine-analysis-flow.md). For each before and proposed view, collect registrations per consumer and application. Identify all applicable check sites independently of successful matches. Resolve the complete scope of relations needed by active checks and requested map observations, including indirect dependencies, before evaluating predicates. Verify coverage and compare findings across views. Keep pack resolution independent.

Choose B for auditability. Demand-driven resolution could also identify missing registrations with exhaustive coverage. Reconsider it only if measured costs justify a change and equivalent results can be demonstrated. No benchmark, parser, persistence mechanism, semantic uncertainty policy, specification or implementation plan was approved by this decision.

## 2026-12-17 — Combined research and pilot authorization

Stages 5–13 run as a single pass, including the specification, plan, implementation and verification, and are reported together. Keep framework details in independent packs and use scoped full resolution. Specific runtime, coverage and enforcement choices made during the pilot are provisional. No external publication or changes to user applications are included.

## 2026-12-17 — Framework coverage expansion

Continue the existing framework group under scoped full resolution. The [expansion report](research/coverage-expansion.md) records the verified subset and open cases. An inventory entry earns rule coverage only when the released pack has a predicate and a synthetic input triggers it. Multiple predicates may cover one description. A version binding, naming convention or observed API alone cannot justify a denial. Keep integration evidence and registration projections in each independent document. ORM and query semantics remain separate.

## 2026-12-17 — Application context and helper flow

Continue the approved scoped approach through [application roots and function calls](research/application-flow-results.md). A shared class or helper can contribute different facts to different applications. Keep application entries separate, bind helper arguments per invocation and distinguish test replacements from production registrations. Each framework document declares its own entry shapes, activation paths, lifecycle exclusions and runtime restrictions.

## 2026-12-17 — Framework checks and application evidence

The [framework pass](research/framework-pass.md) extends the same independent format. Join a registration to the application that uses it, a command to the configuration of its own consumer and an entry to the selected file tree. Keep distinct multi-registration graph vertices and compare finding counts independently of unrelated array positions. A new blocking condition still needs release evidence and a negative fixture. Scope gaps, name hints, optional hooks and observed broker calls remain evidence for review. The separate data access group is still deferred.

## 2026-12-17 — Verification with isolated applications

The [runtime comparison](research/framework-runtime.md) uses separately locked test projects. Production analysis remains static and offline. Before turning an upstream exception into a denial, verify that the earlier registration or build steps actually reach that exception. Include valid controls with the same surface syntax. The direct scoped alias and builder-specific root slot cases illustrate why this matters. Preserve documented differences as regression fixtures when a portable hard rule lacks sufficient evidence.

## 2026-12-17 — Application evidence and retry boundaries

The [expanded verification](research/framework-evidence.md) continues the approved framework and plugin work. Preserve separate consumers and receivers, immediate versus settled configuration and the distinction between candidate links and actual runtime registration. Keep data adapter identities in their own packs. Preserve observed unresolved changes across prompt retries while accepting unrelated pre-existing edits at the next prompt. The engine never runs application code. Only isolated fixtures may execute framework code for comparison.

## 2026-12-18 — Major-line pack layout and colocated evidence docs

Organize packs under `packs/<ecosystem>/<package>/v<major>/pack.json` (starting with `npm`, supporting scoped packages such as `npm/@nestjs/core/v12/pack.json`) rather than flat filenames or GitHub repository names, because the engine resolves by package manager identity and multiple packages can share one monorepo. Store additional exact release pins in sibling `releases/<version>.json` files instead of inline `verifiedReleases` arrays in `pack.json`; `loadPackEntries` merges them before calling `parsePack` and rejects inline arrays on disk. Keep repository-only evidence notes, proof tables and pinned upstream permalinks in a sibling `docs/` directory; `loadPackEntries` ignores `docs/` and `scripts/archive.cjs` excludes it from the distribution ZIP. Do not copy full upstream documentation or source files verbatim into `docs/`.

When multiple major-line packs exist for the same dependency, `analyze` selects a single pack using deterministic ranking: exact primary pin and companions, exact `verifiedReleases` match, same major version (highest pack version), then closest major version (breaking equidistant ties toward the older line). Missing-companion gaps are emitted only when no candidate line resolves. Pack limits are raised from 64 packs / 128 KB to 4,096 packs / 1 MB per `pack.json` (256 KB per release pin). `next@15.5.26` currently stays in `npm/next/v16/releases/15.5.26.json` because it shares the `v16` rule matrix with explicit `inapplicable` rules; split into `v15/` only when rules diverge structurally.

## 2026-12-18 — External pack repository and lazy sync (planned)

*Implemented. The packs are in [code-assist-packs](https://github.com/girayk/code-assist-packs).*

Once pack coverage matures, packs will move out of `code-assist` into a separate repository (recommended name: `code-assist-packs`) preserving the `npm/<package>/v<major>/` layout. Analysis and edit hooks stay strictly offline and deterministic; the plugin will download only the packs matching a workspace's dependencies during an explicit `sync` step or opt-in `SessionStart` hook, pinned to an immutable tagged release and verified with SHA-256 digests from a published `index.json`. `docs/` stays in the pack repository and is never downloaded. See the full [external pack registry specification](specs/external-pack-registry.md).

## 2026-12-18 — Multi-agent `plugins/` layout and shared root `packs/`

Rename `plugin/` to `plugins/claude/` so future adapters for other coding agents (such as Codex) can live alongside Claude Code without reshaping the repository. Move the pack source of truth to root `packs/` so all agent adapters share one definition set (and the eventual extraction to `code-assist-packs` leaves `plugins/claude/` untouched). During `npm run build`, `scripts/distribution.cjs` stages verified runtime pack files (`pack.json` and `releases/*.json`, excluding `docs/`) into gitignored `plugins/claude/packs/` alongside `plugins/claude/dist/`, keeping `plugins/claude/` a complete self-contained plugin directory for `--plugin-dir`, smoke tests, and `scripts/archive.cjs`.

## 2026-12-18 — Incremental `map.jsonl` separated from human-approved `policy.json` (planned)

*Implemented as an opt-in feature.*

To keep the V2 project map fresh as repositories grow without letting an agent silently approve its own naming or vocabulary exceptions, split `.code-assist/` into two distinct layers: canonical sorted `.code-assist/map.jsonl` (auto-updated incrementally on verified edits using per-file SHA-256 hashes and type-dependency invalidation, one compact record per line for clean Git diffs and streaming/querying) and human-owned `.code-assist/policy.json` (approved nouns, aliases, custom verbs, prepositions, and exemptions, changed only by explicit owner action). `code-assist:analyze` bootstraps both files; subsequent `PostToolUse`, `Stop`, and `SessionStart` hooks refresh only `map.jsonl` (leaving `PreToolUse` strictly read-only). See the full [project map, vocabulary, naming, and ownership specification](specs/project-map-and-standards.md).

## 2026-12-18 — Strictly declarative JSON packs (no executable pack functions)

Do not add executable JavaScript pack functions (even inside a worker sandbox). Keeping external packs in `code-assist-packs` strictly declarative, Zod-validated JSON guarantees that community pack PRs and `autoSync` updates can never execute arbitrary code on a developer's machine. Express new cross-framework needs through generic declarative engine primitives instead (such as `features`, `composition`, `dtsContracts`, `ignoredChecks`, `declarations` (`listed` / `declared`), and per-rule `notIn` / `when` filters).

## 2026-12-19 — Best practices beside rules

Packs carry `bestPractices`: texts for the agent about design, limits and recommended use of the pinned release. They never create a finding. The engine renders them into the release guide and requires the agent to read the guide before it edits code that imports the library. Reason: most advice cannot be proven from source code, and a rule that guesses would block working code. See the [schema](best-practices-schema.md).

## 2026-12-22 — Blocking requires certain failure

A pack rule blocks only code that certainly fails with the installed release: it throws, does not resolve or start, or never completes. The failure must be reproduced with the real package. Everything that still runs is advisory. This includes official requirements, declared ranges such as `engines.node`, and options that are silently ignored.

Reason: an audit ran the blocking rules against the real packages. Several of them blocked code that worked, because a document said "must" or a manifest declared a range. A tool that blocks working code gets switched off.

## 2026-12-22 — Intended failures are unknown

Code behind a check of the package version or of the same API supports several releases. Code inside an assertion that expects an error is written to fail. A member that the project replaces on an instance, a subclass or a prototype no longer has the library's behavior. All three are `unknown`, for every rule. They are not `pass`, because the engine did not prove that the code works.

## 2026-12-22 — Outcomes of `lifecycle`

`selector.lifecycle` checks the order of calls on one instance, such as a query after the connection was closed. The outcome follows the control flow of the calling function: `violation` when every path to the call has ended the instance, `unknown` when only some paths have, `pass` when none has. Other functions are not followed. Random programs were executed and compared with the engine to confirm these outcomes.

## 2026-12-22 — Packs name the harmless decorators

An unknown decorator can replace a class, so the engine cannot assume that the decorated class behaves as written. The engine must not contain framework names either. Therefore a pack lists the decorators that only record metadata (`metadataDecorators`). Any other decorator keeps the result `unknown`.

## 2026-12-22 — Meaning of `must`

A best practice is `must` only when ignoring it breaks the program, loses data or opens a security hole. Everything else is `should`, also when the official page shows it as a warning. Reason: when most entries were `must`, the word no longer helped the agent to choose.

## 2026-12-22 — Constructor injection is a fact of the framework pack

A framework that fills constructor parameters by their class passes an instance of that class. The framework pack states this once (`scope.lookup.constructs`), and the `instance` selectors of all packs use it. A key per selector or per library pack would repeat the same fact and tie every library to one framework. The registration keys of the pack already describe how a project replaces a class, so they are reused. Whatever could supply another object makes the call `unknown`.

## 2026-12-22 — Engine before packs

A new schema key is released in the engine first and used by a published pack afterwards. The parser rejects unknown keys on purpose, because ignoring one could turn an exception into a false block. See [Releasing](RELEASING.md).

## 2026-12-22 — One reference for the pack schema

[pack-reference.md](pack-reference.md) describes every key. A test compares it with the schema in `src/pack-schema.ts`, so a new key cannot stay undocumented. The [pack contract](research/pack-contract.md) keeps the reasons and the evaluation design.
