# How the analysis engine works

`code-assist` answers two simple questions without ever executing your application or calling an LLM:

1. **What can be proven about this snapshot of the code?** (Used by `check` and `map`.)
2. **Did this edit introduce a *new* violation?** (Used by `PreToolUse`, `staged`, `Stop`, and `TaskCompleted`.)

```text
Proposed Write/Edit
        │
        ▼
In-memory snapshot (disk untouched; respects .gitignore, .env, symlinks)
        │
        ▼
Per-consumer lockfile binding (npm / pnpm v9 / Yarn v1 & Berry / Bun)
        │
        ▼
5-stage pipeline: Collect ─► Plan ─► Resolve ─► Evaluate ─► Reconcile
        │
        ▼
Multiset diff vs. baseline ─► Allow / Advise / Ask / Deny
```

---

## Follow one edit

Imagine a NestJS module where a developer (or coding agent) edits a constructor to add a second required provider parameter that was never registered or exported.

1. **Snapshot in memory:** [cli.ts](src/cli.ts) reads the current project files and applies the proposed edit in memory. Nothing on disk changes yet.
2. **Bind the exact release:** [engine/releases.ts](src/engine/releases.ts) finds the owning `package.json` and nearest lockfile, verifies the exact installed version (and companions like `@nestjs/common`), and selects the matching major-line pack.
3. **Collect & plan:** The engine collects module registrations and injection sites, and records an expected evaluation pair for every candidate *before* resolving it (even if zero candidates match).
4. **Resolve & evaluate:** It follows the token across visible registrations for that module instance. A proven missing required token becomes a `violation`; a valid visible provider becomes a `pass`; a dynamic token or broken import becomes an `unknown`.
5. **Compare & decide:** The engine diffs the before/after reports. Because this `violation` is *new* (not already present before the edit), `PreToolUse` denies the edit with the file, line, pinned upstream source link, and fix. If an *existing* violation merely moved down by 5 lines because you added a comment, it stays allowed because its semantic identity did not change.

---

## Core principles

- **Offline & deterministic analysis:** `analyze()`, `check`, `map`, `staged`, and edit hooks never touch the network, never execute app code or config files, and never call a model. Only `init`, explicit `sync`, a pack update from the panel and the opt-in `SessionStart` steps (`registry.autoSync`, `registry.autoUpdateHours`) perform network requests.
- **No framework names in `src/` & strictly declarative JSON packs:** All library origins, decorators, file conventions, release pins, and rules live as pure declarative JSON packs validated by Zod in [pack/schema.ts](src/pack/schema.ts) — external packs never execute JavaScript.
- **Four explicit outcomes:** Every planned check finishes as exactly one of:
  - `pass` — proven valid.
  - `violation` — proven invalid for the bound release.
  - `unknown` — missing evidence (dynamic value, syntax error, unsupported flow). Never silently turned into `pass`. Code that runs only behind a version check, code in a test that expects the error and code that a test replaces with a mock are `unknown` as well.
  - `inapplicable` — rule does not apply to this candidate or pinned release.
- **Monorepo isolation:** Files belong to the deepest qualifying `package.json` root. Each consumer gets its own TypeScript compiler program, lockfile binding, and step budget (default **5,000,000** steps per consumer, more for a package with more than 2.5 MB of source, so one large package cannot starve sibling packages).
- **Safe file boundaries:** [workspace.ts](src/workspace.ts) skips `.git`, `.code-assist`, `node_modules`, `.env*` files, symlinks, and all `.gitignore`d paths.

---

## Lockfiles, packs, and version binding

### Supported lockfiles

| Package manager | Lockfile | Reader | Notes |
| --- | --- | --- | --- |
| npm | `package-lock.json` | [engine/releases.ts](src/engine/releases.ts) | Requires `packages` table; ancestor locks must list the workspace |
| pnpm | `pnpm-lock.yaml` | [pnpm.ts](src/pnpm.ts) | v9 project document (optional leading boot document), exact peer-qualified snapshots |
| Yarn | `yarn.lock` | [locks.ts](src/locks.ts) | v1 classic (exact workspace listing) and Berry YAML v2+ (`@npm:` resolutions) |
| Bun | `bun.lock` | [locks.ts](src/locks.ts) | Text JSONC (`lockfileVersion` 0 to 3); binary `bun.lockb` stays unresolved |

- **Fail closed on conflicts:** If several lockfiles coexist in the same directory, `packageManager` in `package.json` decides which one counts. Without it, or when it names none of them or conflicts with the nearest lockfile, the version stays unresolved (`unknown`).
- **No unverified protocols:** `workspace:`, `link:`, `file:`, `patch:`, `portal:`, aliases, and git URLs stay unresolved rather than guessing a version. `catalog:` is read from `pnpm-lock.yaml` and `bun.lock`; the catalog of Yarn (`.yarnrc.yml`) is not read.

### Pack layout & selection

Packs follow the major-line layout (stored in [code-assist-packs](https://github.com/girayk/code-assist-packs) and cloned to `/packs/` for local development):

```text
npm/<package>/v<major>/
  pack.json                  # primary verified release & rules
  releases/<version>.json    # optional additional exact release pins
  docs/                      # repository-only evidence (ignored at runtime & excluded from ZIP)
```

When multiple major-line packs exist for the same dependency, `selectPack` in [engine/releases.ts](src/engine/releases.ts) picks **one** pack deterministically:
1. Exact primary version + exact companion versions match.
2. Exact entry in `releases/<version>.json` matches (including companions).
3. Same major version as the installed release (highest pack version).
4. Closest major version (breaking equidistant ties toward the older line).

Only rules with exact release + companion evidence can block; unverified or older/newer locked releases run in **advisory** mode. Dependencies with no pack appear in `unsupported`, and `notes` counts them. `notes` also names files that the engine cannot read and a raw SQL guard that knows no SQL call of the project.

### What may block

A pack rule blocks only when the code certainly fails with the installed release: it throws, does not resolve or start, or never completes. Everything that still runs is advisory (`"advisory": true`): risky calls, deprecations, options without effect, `engines.node` ranges. An advisory finding is reported and never stops an edit.

Packs also contain `bestPractices`. These are texts for the agent, not checks. The [pack reference](docs/pack-reference.md) lists every key, and [best-practices-schema.md](docs/best-practices-schema.md) explains the texts.

### Integrity & external registry sync

- **Bundled packs:** `scripts/distribution.cjs` hashes every pack listed in `scripts/bundled-packs.json` and every generated guide into `plugins/claude/dist/integrity.json`. `cli.ts` verifies both hash and `path` before running.
- **External registry (`init` / `sync`):** [registry.ts](src/registry.ts) verifies `index.json` against the pinned `indexSha256` and/or embedded Ed25519 `publicKey` (`index.json.sig`), downloads only packs matching the workspace's dependencies, verifies every file's SHA-256, writes atomically into the user cache (`~/.cache/code-assist/packs/<release>/`), and renders deterministic `guides/<name>.md` files. See [external-pack-registry.md](docs/specs/external-pack-registry.md).

---

## The 5-stage analysis pipeline (Approach B)

The engine uses **scoped full resolution** (Approach B):

| Stage | What it does | Why it matters | Implementation |
| --- | --- | --- | --- |
| **1. Collect** | Finds eligible files, calls, decorators, JSX, owners, registrations, and entry points | Filters AST sites to active pack kinds | [sites/collect.ts](src/sites/collect.ts), [owners.ts](src/owners.ts), [application/calls.ts](src/application/calls.ts) |
| **2. Plan** | Registers every expected `(candidate, rule)` pair, including rules with 0 matches | Prevents silent drops before evaluation starts | [coverage.ts](src/coverage.ts) |
| **3. Resolve** | Resolves module scopes, DI bindings, feature registrations, composition graphs, `.d.ts` contracts, participants, options, and route trees | Tracks aliases, barrels, inheritance, mount chains, and bounded writes | [scope.ts](src/scope.ts), [features.ts](src/features.ts), [composition.ts](src/composition.ts), [dts.ts](src/dts.ts), [extra-checks.ts](src/extra-checks.ts), [participants.ts](src/participants.ts), [receivers.ts](src/receivers.ts), [writes.ts](src/writes.ts), [http.ts](src/http.ts), [routes.ts](src/routes.ts) |
| **4. Evaluate** | Produces one terminal outcome per pair with concrete evidence | Keeps tentative passes from hiding relevant gaps | [engine.ts](src/engine.ts), [fields.ts](src/fields.ts), [items.ts](src/items.ts), [lifecycle.ts](src/lifecycle.ts), [guards.ts](src/guards.ts), [pack contract](docs/research/pack-contract.md) |
| **5. Reconcile** | Verifies every planned pair produced exactly one result and sorts report rows | `finish()` rejects missing, duplicate, or unexpected results | [coverage.ts](src/coverage.ts), [model.ts](src/model.ts) |

Syntax errors create scoped gaps traced across affected imports/callers so one broken file does not hide an unrelated finding elsewhere.

---

## Comparing reports & legacy code

Findings are grouped by semantic identity — **not** by line number:

```text
[consumer, pack, version, rule, subject]
```

Across two views, the engine compares the **count** of each identity (multiset diff). If 2 identical violations already existed and the edit leaves 2 (even on different lines), nothing is blocked. If 3 now exist, only 1 is new.

- **Advisory findings** (`advisory: true` or unverified target releases) and **reuse suggestions** ([indexer.ts](src/indexer.ts)) never block edits. A suggestion names methods with the same code (`similarity: 1`) or with a close vocabulary: members, types, literals, operators and words in names, where rare words weigh more. Reports keep only short hashes of these words.
- **Pending violations** observed during a session stay pending through inconclusive retries (such as temporary syntax errors or missing evidence) until a confirmed fix clears them.
- **Kept results:** An edit analyzes only the packages it can affect. A report lists the outside files that each package read or looked for (`inputs`). A package keeps its rows when no changed file belongs to it or is in that list. A changed manifest, lockfile, compiler setting or document affects every package. The session keeps the last analyzed view, so the hook after an edit reuses the preview. A lost or damaged copy only costs time. An edited package is analyzed again, except for these parts: the method descriptions of its unchanged files, which depend only on their text and path, the releases that its lock files gave, while only source files change, and the results per file.
- **Results per file:** [kept.ts](src/kept.ts) holds, for each file, what the mutation scan found, the declarations and origins that the type checker gave, and the project files that its imports load. They hold until the file, or a file that it loads directly or not, changes. They are all dropped when a changed file declares something for every file (a script, `declare global`, `declare module "x"`), and when a manifest, a lock, a setting or a document that a pack reads changes. The checks themselves always run on the whole package. A kept result takes the same number of analysis steps as a new one, and a report never depends on earlier edits: `tests/kept-files.test.cjs` compares both with an analysis from nothing. A new kind of kept result needs the same comparison.
- **Session safety:** Checksummed baselines live in `.code-assist/state/` and use atomic per-session staging files to prevent concurrent writers from corrupting state.

---

## CLI and hook lifecycle

| Entry point | Network | Purpose |
| --- | --- | --- |
| `init` | Yes (unless `--offline`) | Detect consumers & lockfiles, download matching packs, create `.code-assist/config.json` and the project pack lock (`.code-assist/packs-lock.v2.json` or legacy `.code-assist/packs-lock.json`) |
| `sync` / `sync --offline` | Yes (unless `--offline`) | Download and verify exact packs from the project pack lock (`.code-assist/packs-lock.v2.json` or legacy `.code-assist/packs-lock.json`) (or workspace deps) |
| `check` / `check --summary` | Never | Analyze the current working tree (exit `0` / `1` / `2` / `3`) |
| `map` | Never | Output the derived project map for owner review (`.code-assist/map.json`) |
| `staged` | Never | Compare Git `HEAD` vs. staged index (usable in pre-commit scripts) |
| `analyze` / `analyze --update-map` | Never | `check` plus workspace standards; write the report in `.code-assist/report/`; optionally refresh `.code-assist/map.jsonl` |
| `report` | Never | Write only the readable report (`report.md`) and the list of all checks (`checks.csv`). `init` ends with it |
| `query` | Never | Look up entities, repositories and methods in `.code-assist/map.jsonl` |
| `policy` | Never | Show or change `.code-assist/policy.json` (`show`, `init`, `add-noun`, `add-verb`, `add-alias`) |
| `panel` | Only for `init` and pack updates | State and actions of the Claude Code panel |
| `SessionStart` | Only if `registry.autoSync: true` or `registry.autoUpdateHours` is set | Optionally sync missing cached packs and check for a pack update, load/establish baseline, check map status |
| `UserPromptSubmit` | Never | Capture current baseline and retain any unresolved pending violations |
| `PreToolUse` | Never | Preview `Write`/`Edit` in memory; defer normal shell commands to Claude Code's own permissions (always ask on `.code-assist` references, or on all `Bash`/`PowerShell`/`NotebookEdit` when `confirmShell: true`); deny injected skill shell commands |
| `PostToolUse` | Never | Record verified `Read` receipts for release guides; reconcile observed edits |
| `Stop` / `TaskCompleted` | Never | Recheck the workspace; report or stop on newly added blocking violations |

When `documentation: true` is enabled, Claude Code must `Read` the generated release guide (`<name>.md`) for any active pack with verified rules before editing. A matching SHA-256 records the receipt for the session (it verifies the bytes were read, not comprehension).

---

## Known limits

- **Discovery risk:** `CheckPlan` guarantees every *planned* candidate is evaluated, not that a collector never missed an exotic syntax pattern. [Omission tests](tests/decision-omissions.test.cjs), mutations, and isolated framework suites guard against missed sites.
- **JS/TS AST only:** Non-JS/TS files (such as `.svelte`) are currently inspected by filename/path role only.
- **Dynamic code stays `unknown`:** Runtime `process.env` values, complex `try/catch` branches, or escaped mutations cannot be statically proven and are reported honestly as `unknown`.
- **A caught failure still blocks:** A call that certainly throws is a violation inside `try` too, also when the `catch` handles it on purpose.
- **Instances need a visible origin:** An object known only by its type annotation stays `unknown` or is not checked. Constructor injection counts as an origin when the framework pack declares it ([`lookup.constructs`](docs/pack-reference.md#lookups)) and no visible code can supply another object. A replacement inside an imported package is not visible.
- **`lifecycle` reads one function:** Calls in helpers or callbacks that are not awaited are not counted, so `pass` there is not a proof.

The [continuity guide](docs/AGENT-CONTINUITY.md#known-gaps) lists the gaps per rule.
