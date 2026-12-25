# Project map, vocabulary, naming, and ownership specification

2026-12-18 · Status: **Implemented (opt-in)**. Defines the architecture for keeping a live, incremental, Git-friendly project map (`.code-assist/map.jsonl`) alongside a human-approved domain policy (`.code-assist/policy.json`) to prevent code duplication, vocabulary drift, inconsistent naming, and repository ownership leaks. See [design decisions](../DESIGN.md) and [roadmap](../../ROADMAP.md).

## Problem and big picture

AI coding agents frequently rewrite existing logic because they lack a compact, trustworthy, machine-checked contract of:

1. **What already exists** (method signatures and input/output shapes).
2. **Which domain words the project uses** (`animal` vs. inventing `liveCreature` or `client` vs. `user`).
3. **How methods are named** (`create`/`get`/`list`/`update`/`delete` + allowed prepositions vs. `insert`/`put`/`fetch`/`listUsersMyBestFriends`).
4. **Which repository owns which entity** (`UsersRepository` returning `User`, not `listUserInvoices()` returning `Invoice[]`).

Because `code-assist` must stay **offline, deterministic, and safe against silent self-approval**, this architecture separates **auto-updated derived code facts** from **human-approved project policy**.

---

## Core separation: derived facts vs. human policy

Mixing derived facts and approved rules in one file creates a trap: either the agent auto-updates it (and could silently approve its own bad noun or verb), or a human must manually approve every edit (and the map goes stale in a day).

Instead, `.code-assist/` splits responsibility cleanly across files:

| File | Committed? | Who updates it? | Format | Purpose |
| --- | --- | --- | --- | --- |
| `.code-assist/config.json` | Yes | Owner | JSON | Enabled flag, active standards, registry pin, budget, `autoUpdateMap` |
| `.code-assist/policy.json` | Yes | Owner (via `analyze` bootstrap or explicit approval) | JSON | Approved vocabulary (`nouns`, `aliases`), custom verbs, allowed prepositions, exemptions |
| `.code-assist/map.jsonl` | Yes *(recommended)* | **Auto-updated incrementally** on verified edits (`analyze`, `PostToolUse`, `Stop`, `SessionStart`) | Canonical sorted JSONL | Derived code facts: file hashes, entities, repositories, public methods |
| `.code-assist/packs-lock.json` | Yes | `init` | JSON | Project-pinned pack release and SHA-256 digests |
| `.code-assist/state/` | No (gitignored) | Engine hooks | JSON | Ephemeral session baselines, `Read` receipts, atomic staging locks |

*(Teams that prefer no generated file in Git may gitignore `map.jsonl` and keep `policy.json` committed; `SessionStart` / `analyze` then keeps `map.jsonl` fresh locally.)*

---

## Why canonical sorted JSONL (not monolithic JSON)

- **Monolithic `map.json`** breaks down above a few hundred files: every edit rewrites a massive file, produces noisy diffs, triggers merge conflicts on trailing commas, and forces an agent to load the whole file to inspect one entity.
- **Append-only JSONL** avoids mid-file edits, but grows forever with tombstones and causes merge conflicts at EOF whenever two developers touch different files.
- **Canonical sorted JSONL (`.code-assist/map.jsonl`)** — one compact single-line JSON object per record, sorted lexicographically by deterministic key:
  - **1-line diffs:** Adding `listUsers` inserts one line with no trailing-comma churn.
  - **Minimal merge conflicts:** Parallel PRs in different files modify disjoint lines. If a conflict ever happens on the same line, `cli.cjs analyze --update-map` regenerates it deterministically.
  - **Streaming & grep-friendly:** Both the engine and agents can filter by entity, file, or verb without loading the entire index into memory or LLM context.
  - **Optional monorepo sharding:** A single `.code-assist/map.jsonl` comfortably holds ~10,000 records (~2 MB). Larger monorepos may shard by consumer (`.code-assist/map/<consumer>.jsonl`) using the exact same line format.

### Record schemas

Line 1 is always a metadata header:

```json
{"kind":"meta","version":2,"packRelease":"v2026.12.18"}
```

Subsequent lines are sorted by `(consumer, kind, file, name, line)` (`line` is only a tie-breaker for overloads, never a semantic identity):

- **`file`** (tracks freshness even for files with zero symbols):
  ```json
  {"kind":"file","consumer":"apps/api","file":"apps/api/src/users/users.repository.ts","sha256":"<sha256>"}
  ```
- **`entity`** (derived from ORM/framework `nouns` readers):
  ```json
  {"kind":"entity","consumer":"apps/api","file":"apps/api/src/users/user.entity.ts","line":5,"name":"User","singular":"user","plural":"users","source":"mikro-orm","fields":["id","name","surname"]}
  ```
- **`repository`** (maps a repository class to its owned entity):
  ```json
  {"kind":"repository","consumer":"apps/api","file":"apps/api/src/users/users.repository.ts","line":8,"name":"UsersRepository","owner":"User","via":"EntityRepository<User>"}
  ```
- **`method`** (exported/public methods on repositories, services, controllers, and exported helpers — **types and field names only, never runtime values or secrets**):
  ```json
  {"kind":"method","consumer":"apps/api","file":"apps/api/src/users/users.repository.ts","line":14,"container":"UsersRepository","name":"listUsers","verb":"list","owner":"User","params":[{"name":"includeSurname","type":"boolean","optional":true}],"returns":{"kind":"array","entity":"User","fields":["id","name"],"unknown":false}}
  ```
- **`route` / `module` / `schema`**: Not implemented. The map holds only `meta`, `file`, `entity`, `repository` and `method` records.

**Noise and size guards:**
- Skip `private` methods, test files (`*.spec.*`, `*.test.*`), generated declarations (`*.d.ts`), and `node_modules`.
- Cap `fields` per record at 64 entries (adding `"truncated": true` when exceeded).
- Unwrap `Promise<T>`, `T[]`, `T | null | undefined`, `[T[], number]`, and `{ items: T[], total: number }` using the TypeScript `TypeChecker` already created in `src/language.ts`. When a return type is `any` or unresolvable, set `"unknown": true` instead of guessing.

---

## Incremental freshness lifecycle

`code-assist:analyze` is the **bootstrap**, not the only update point. `map.jsonl` stays fresh automatically as the repository evolves:

| Event | What happens to `map.jsonl` | What happens to `policy.json` |
| --- | --- | --- |
| **`code-assist:analyze`** (bootstrap / full) | Scans all consumers, reports existing violations and `unknown`s, and writes a fresh canonical `map.jsonl` (with `--update-map` or owner confirmation). | Proposes initial `nouns` (from entities/modules) and observed `custom` verbs; **requires owner review** before saving. |
| **`PreToolUse`** (`Write`/`Edit`) | **Read-only.** Never mutates `map.jsonl` before an edit is accepted. | **Read-only.** Evaluates proposed edit against policy. |
| **`PostToolUse`** (`Write`/`Edit`) | If `autoUpdateMap: true` and the edit introduced no blocking violation, re-indexes the changed file(s) **plus** their direct/transitive type-dependent importers (so adding a field to `User` refreshes `UsersRepository.listUsers`). | **Never modified automatically.** |
| **`Stop` / `TaskCompleted`** | Compares `file` `sha256` entries against the workspace to catch changes made by shell commands (`mv`, `rm`, codegen), pruning deleted files and re-indexing modified/added ones. | **Never modified automatically.** |
| **`SessionStart`** | Fast `sha256` check catches edits made outside the agent (IDE edits, `git pull`, rebase) and incrementally refreshes only stale files. | **Read-only.** |
| **`staged` / CI** (`--check-map`) | Verifies staged `map.jsonl` matches staged source files without modifying the index. | **Read-only.** |

**Concurrency safety:** All writes to `map.jsonl` use an exclusive staging lock (reusing `.code-assist/state/` lock mechanics) and atomic temp-file rename (`writeAtomic`).

**Agent lookup command (`cli.cjs query`):** To avoid dumping an entire `map.jsonl` into an LLM's context window, expose a fast offline query helper:

```sh
node plugins/claude/dist/cli.cjs query --entity User
node plugins/claude/dist/cli.cjs query --container UsersRepository
node plugins/claude/dist/cli.cjs query --verb list
```

---

## `policy.json` schema and approval model

```json
{
  "version": 1,
  "standards": {
    "naming": "deny",
    "vocabulary": "ask",
    "ownerReturn": "deny",
    "reuseHint": "ask"
  },
  "vocabulary": {
    "nouns": ["user", "animal", "invoice", "tenant"],
    "aliases": {
      "creature": "animal",
      "client": "user",
      "bill": "invoice"
    },
    "irregularPlurals": {
      "person": "people"
    }
  },
  "verbs": {
    "canonical": ["create", "get", "list", "update", "delete", "count", "exists"],
    "custom": ["approve", "archive", "cancel"],
    "forbidden": {
      "new": "create",
      "insert": "create",
      "add": "create",
      "make": "create",
      "fetch": "get",
      "load": "get",
      "read": "get",
      "retrieve": "get",
      "put": "update",
      "edit": "update",
      "modify": "update",
      "patch": "update",
      "remove": "delete",
      "destroy": "delete"
    },
    "prepositions": ["By", "With", "Without", "In", "On", "Of", "For", "From", "To"]
  },
  "exemptions": {
    "repositories": ["ReportsRepository", "DashboardReadRepository"],
    "methods": []
  },
  "scope": {
    "naming": ["repository", "service", "controller"],
    "vocabulary": ["repository", "service", "controller"]
  },
  "map": {
    "entityFileSuffixes": [".entity"],
    "repositorySuffixes": ["Repository"],
    "entitySuffixes": ["Dto"],
    "listKeys": ["items"]
  }
}
```

The engine has no naming of its own. What it cannot read from a pack, the policy has to say:

| Key | Meaning | Without it |
| --- | --- | --- |
| `scope.naming`, `scope.vocabulary` | The last word of the class names that the standard applies to, or `function`. `repository` also covers every class that the map records as one | The standard checks nothing, and `notes` says so |
| `map.repositorySuffixes` | Endings of repository class names | Only a class that extends a repository class of a pack (`rawSql.repositoryBases`) is one |
| `map.entityFileSuffixes` | Endings of the files that declare entities | Only the entities that a pack describes are known |
| `map.entitySuffixes` | Endings that do not make another entity, such as `Dto` in `UserDto` | `UserDto` is not counted as `User` |
| `map.listKeys` | Properties that hold the list of a page | `{ items: User[] }` is an object, not a list of `User` |

`policy init` drafts these keys from what the project map shows and leaves out what the project does not show.

- All four standards are **opt-in**. The blocking rules of the packs do not depend on them.
- New nouns, custom verbs, or aliases enter `policy.json` **only** via explicit human action (editing the file, approving during `analyze`, or running an explicit approval command such as `cli.cjs policy add-noun ...` / `add-verb ...` after an `ask` prompt).

---

## The four checks in detail

### 1. Reuse / extend-instead-of-duplicate hints (`enforce: "ask"`)
When an edit adds a **new** method (e.g. `listUsersWithSurname()` returning `{ id, name, surname }[]`), compare it against `method` records in `map.jsonl` (and `src/indexer.ts` structural fingerprints):
- Match on same `owner`/`entity` + same canonical `verb` + the same parameters and `returns.fields`.
- Emit **`ask`** (not rigid `deny`, because distinct auth/performance/transaction contracts can legitimately justify separate methods):
  > *"`UsersRepository.listUsers` (`users.repository.ts:14`) already returns `Array<{ id, name }>` for `User`. Consider extending it (e.g. optional flag or select parameter) instead of adding `listUsersWithSurname`."*

### 2. Project vocabulary (`enforce: "ask"` for unknown nouns, `"deny"` for explicit aliases)
Split method/class names into camelCase tokens (e.g. `listLiveCreatures` → `["list", "live", "creatures"]`) and normalize singular/plural forms:
- If a token matches `vocabulary.aliases` (e.g. `creature` → `animal`), **deny** and point to the canonical noun (`animal`).
- If a token is not in `vocabulary.nouns` (and not a verb, preposition, or known library method), emit **`ask`** with:
  1. The project's approved noun list (so the coding agent immediately recognizes `animal` when it wrote `creature`, without needing an LLM inside the engine).
  2. Any existing method returning the **same TypeScript entity** (if `listLiveCreatures()` actually returns `Animal[]`, the engine proves the match deterministically and cites `listAnimals`).
- **Exclusions:** Methods inherited from `node_modules/**/*.d.ts` or `@types/**` (e.g. `onModuleInit`, `render`, `toString`, `constructor`) and React hooks (`use*`) are skipped automatically.

### 3. Google AIP-style naming standard (`standard/naming-aip`)
- **Forbidden verb synonyms (`deny`):** `insertUser` → `createUser`, `putUser` → `updateUser`, `fetchUser` → `getUser` / `listUsers`, `removeUser` → `deleteUser`.
- **Structured grammar:** `<verb><Noun>[<Preposition><Noun>]*` using only `verbs.prepositions` (`By`, `With`, `Without`, `In`, `On`, `Of`, `For`, `From`, `To`).
  - Valid: `listUsers`, `listUsersByTenant`, `listUsersWithRoles`, `listUsersOnFriends`, `listInvoicesForUser`.
  - Invalid: `listUsersMyBestFriends` (missing preposition and unknown tokens).
- **Singular/plural alignment:** `list*` with an array return expects a plural noun (`listUsers`); `get*` with a single return expects a singular noun (`getUser`).
- **Custom domain verbs (`ask`):** Verbs outside `canonical`, `custom`, and `forbidden` (e.g. `approve`, `archive`, `cancel`) trigger `ask` so the owner can approve them once into `policy.json`.

### 4. Repository ownership boundary (`enforce: "deny"` or `"ask"`)
- Determine each repository's owned entity:
  1. Generic base class / ORM metadata first (`extends EntityRepository<User>`, `Repository<User>`).
  2. Class/file name fallback (`UsersRepository` → `User`).
- Inspect every public method's unwrapped return entity:
  - If it resolves to a **different known entity** in the vocabulary (e.g. `UsersRepository.listUserInvoices()` returning `Invoice[]`), report the mismatch and suggest the owning repository (`InvoicesRepository`, e.g. `listInvoicesByUser`).
  - **Allowed:** scalars (`void`, `boolean`, `number`, `string`), root-entity wrappers (`Loaded<User, "invoices">`), and repositories listed in `exemptions.repositories` (or read/report repositories without a single-entity base).
  - **Uncertain:** `any` or unresolvable return types become `unknown` (never falsely blocked).

---

## Implementation

| Part | Where |
| --- | --- |
| Type shapes and return types | `src/types.ts` |
| `map.jsonl`, sharding, queries | `src/map-store.ts`, `src/project-map.ts` |
| `policy.json` and the `policy` command | `src/policy.ts`, `src/cli.ts` |
| Ownership, vocabulary, naming, reuse hints | `src/standards.ts` |
| Raw SQL guard | `src/raw-sql.ts` |
| `.d.ts` contracts | `src/dts.ts` |
| Composition checks | `src/composition.ts`, `src/composition-schema.ts` |

The naming standard is part of the engine and is switched on in `policy.json`. It is not a pack.

## Resolved questions

- `map.jsonl` should be committed. `init` does not change `.gitignore` for it.
- A project with several packages gets one map file per package when the map reaches `policy.map.shardThreshold` records. `policy.map.sharded`, `--sharded` and `--single` override this.
- Words such as `active` in `listActiveUsers` are allowed when they are in `policy.vocabulary.qualifiers`.
