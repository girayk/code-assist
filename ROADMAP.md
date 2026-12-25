# Roadmap

This roadmap tracks upcoming capabilities for `code-assist`. Finished work is in the [changelog](CHANGELOG.md); known gaps per rule are in the [continuity guide](docs/AGENT-CONTINUITY.md#known-gaps). For the full list of currently supported packs, versions, and rules, see [code-assist-packs](https://github.com/girayk/code-assist-packs).

## Distribution & launch

- **Latest packs:** Mark the newest pack release as latest once no user has an engine that rejects it ([release guide](docs/RELEASING.md)).
- **Automation:** Make the test fixtures independent of the catalog size and enable the CI workflows again.
- **Compatibility check:** Enforce `minEngineVersion` from the pack index and skip only the pack that is too new.
- **Public launch:** `code-assist-packs` is public with signed releases. The launch of `code-assist` consists of public visibility, `main` branch protection, and the first tagged release (`v0.1.0`). *(Production Ed25519 signing key is published and embedded in `src/registry.ts`.)*

## Multi-agent adapters (`plugins/`)

The core engine and pack catalog live outside any single editor or agent so adapters stay thin:

- `plugins/claude` — Claude Code plugin with hooks, slash commands, and interactive `AbovePrompt` panel (`hooks/panel.tsx`: 1-click Initialize, Analyze + Fix prompt prefill, Settings, Rules & exemptions) *(available today)*.
- `plugins/codex` — OpenAI Codex adapter.
- Additional editor and agent adapters (such as Cursor) sharing the same CLI, cache, and packs.

## Pack ecosystem (`code-assist-packs`)

- **Catalog audit:** Run every rule and best practice against the real packages. Blocking rules must only hit code that certainly fails, and must find the form that applications write.
- **Expand existing packs:** Keep deepening verified rule coverage across web frameworks, ORMs, testing libraries, validation, and runtime libraries as engine capabilities expand, and wire `entities` / `rawSql` readers across ORM packs.
- **New packs:** Broaden npm ecosystem coverage across top downloaded libraries and standalone config wrappers (such as `next-intl`, Sentry, or MDX).
- **Readers vs. standards:** Keep library-specific readers (routes, schemas, queries, entities) separate from reusable cross-framework standards (such as Google AIP route/field conventions and duplicate detection).

## Project map & workspace standards

Full specification: [docs/specs/project-map-and-standards.md](docs/specs/project-map-and-standards.md).

The core implementation (`.code-assist/map.jsonl` and optional per-consumer sharding under `.code-assist/map/<consumer>.jsonl`, `analyze`, offline `query`, incremental `autoUpdateMap`, `staged --check-map`, `.code-assist/policy.json` including configurable `map` overrides and composition rules, raw SQL guard, repository ownership, vocabulary, AIP-style naming, reuse hints, and `.d.ts` contract checks) is implemented.

## Engine & rule contract

Packs remain **100% declarative JSON** (zero executable code in external packs) to preserve offline safety and supply-chain security for public pack repositories. Declarative `composition` checks (`sequence` / `coverage`), `.d.ts` contract checks, `ignoredChecks`, `declarations` (`listed` / `declared`), per-rule selector `notIn` / `when` filters (including semver `dependencyRanges`), multi-subpath `from`, factory/chain/callback-parameter and nested/destructured instance receiver origins (with segment wildcards), `requireChain` (including `awaitedResult` resource pairing), `requireAwait` (with callback exemptions), `anyOf` unions, `allowedKeys`/`exclusiveKeys` option checks, negative/exclusion tests, array element checks, cross-argument `whenArg` (including `null`/`present`/`absent`), subpath `import` prohibitions, string/size/function/class tests, and call order on one instance (`lifecycle`) are implemented. The [pack reference](docs/pack-reference.md) lists every key. Remaining engine work:

- **Best-practice guidance & package-wide advisories:** Declarative `bestPractices` entries (`docs/best-practices-schema.md`) with automatic inline/topic-split guide rendering (`guides/<pack>.md` + `guides/<pack>/<topic>.md`) and mandatory `documentation: true` `Read` receipts are implemented; next is adding optional package-wide deterministic advisory signals (such as Checkout usage without a verified webhook handler) while keeping blocking rules strictly deterministic.
- **Non-JS/TS AST support:** Extend beyond filename-only inspection for `.svelte`, `.vue`, `.astro`, and `.prisma`.
- **Reducing remaining `unknown` outcomes:** Improve precision for `try/catch` and multi-statement return flows without silently passing uncertain code.
