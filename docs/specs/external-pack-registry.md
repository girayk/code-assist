# External pack registry and auto-download specification

## Independent revisions (1.0.0-pre.3)

Fresh default initialization checks the signed channel. Only a missing channel or explicit offline initialization permits a fresh default project to use the verified legacy path. Verification failures, custom channels, migration and existing revision locks never trigger that fallback.

Existing legacy projects opt in with `init --migrate`. Commit `.code-assist/packs-lock.v2.json` alongside the preserved legacy lock. Older clients continue reading their original lock. The revision reader verifies signed metadata and content hashes, selects compatible revisions per consumer and dependency, and retains valid pins when newer revisions are incompatible. Use `sync --offline` with a populated cache to replay the lock without discovery.

Revision selection also governs project maps, SQL checks and pack summaries. Compatibility metadata controls selection only. Enforcement still requires runtime evidence. See [release sequencing](../RELEASING.md#independent-pack-revisions).

## Legacy registry

2026-12-18 · Status: **Implemented**. Packs live in the public repository [girayk/code-assist-packs](https://github.com/girayk/code-assist-packs); `/packs/` is kept gitignored in `code-assist` for local development. [Releasing](../RELEASING.md) describes the release steps. See [design decisions](../DESIGN.md) and [engine data flow](engine-data-flow.md).

## Goals

- Keep the `code-assist` repository focused on the deterministic engine, CLI, Claude Code adapter, and synthetic core tests.
- Host all framework and library packs in a separate public repository (`code-assist-packs`).
- Download only the packs needed by the active workspace so scaling to hundreds of libraries does not bloat the plugin archive or slow down hooks.
- Preserve strict offline determinism during analysis and edit preflight hooks.
- Prevent silent rule drift or supply-chain tampering by pinning immutable releases and verifying SHA-256 digests.

## Pack repository layout

The external repository preserves the Option B major-line layout already used under `packs/`:

```text
npm/
  <package>/
    v<major>/
      pack.json
      releases/
        <version>.json
      docs/
        README.md
```

- Scoped packages use their npm namespace directly (`npm/@nestjs/core/v12/pack.json`).
- `docs/` holds repository-only evidence summaries, proof tables, counterexample notes, and pinned upstream permalinks. It is never copied verbatim from upstream repositories, never listed in `index.json`, and never downloaded by the plugin.
- CI in `code-assist-packs` validates every PR with the pinned `code-assist` pack validator (`loadPackEntries` and `parsePack`), checks for duplicate pack names and rule IDs within each pack, and builds `index.json` on tagged releases.

## Release index (`index.json`)

Every tagged GitHub Release of `code-assist-packs` publishes an immutable `index.json` asset describing all packs in that release. Clients never fetch from a mutable branch such as `main`.

```json
{
  "indexFormat": 1,
  "packFormat": 1,
  "minEngineVersion": "0.1.0",
  "release": "v2026.12.18",
  "commit": "0000000000000000000000000000000000000000",
  "packs": [
    {
      "name": "nextjs",
      "ecosystem": "npm",
      "dependency": "next",
      "line": "v16",
      "version": "16.5.2",
      "releases": ["15.5.26", "16.3.5"],
      "requires": {},
      "pathExtensions": ["css", "scss"],
      "documents": [],
      "path": "npm/next/v16",
      "files": {
        "npm/next/v16/pack.json": "<sha256>",
        "npm/next/v16/releases/15.5.26.json": "<sha256>",
        "npm/next/v16/releases/16.3.5.json": "<sha256>"
      }
    }
  ]
}
```

- Including `pathExtensions` and `documents` lets `cli.cjs` build workspace snapshots without downloading unselected packs.
- An engine skips packs whose `packFormat` is higher than the one it supports.
- `minEngineVersion` is written to the index but **not enforced yet**. New schema keys do not change `packFormat`, so an older engine downloads such a pack and stops with a schema error. Release the engine first.

## Trust and pinning model

- **Immutable release pin:** The plugin embeds a default `{ release, indexSha256 }` pair matching the release it shipped with. Projects may override it with an explicit `{ release, indexSha256 }` pin (so teammates and CI evaluate the exact same pack revision).
- **Two-stage digest verification:**
  1. Download `index.json` and verify its SHA-256 equals the pinned `indexSha256` before parsing or acting on its entries.
  2. Download each required `pack.json` and `releases/<version>.json` and verify its SHA-256 against `index.json` before committing it to the cache.
- **No silent downgrades or tampering:** Any digest mismatch, invalid JSON, or symlink fails the sync or load with an operational error (exit 2).
- **Declared network hosts:** The allowed download hostnames are declared under `network.hosts` in `plugins/claude/.claude-plugin/plugin.json`.
- **Signature:** Releases carry an Ed25519 signature (`index.json.sig`). With the embedded or configured `publicKey`, `init` and the panel can use the newest signed release without a new plugin version. If that release cannot be reached or verified, they use the embedded pin.

## Sync lifecycle vs. offline analysis

- **Strictly offline commands:** `analyze()`, `check`, `map`, `staged`, `PreToolUse`, `PostToolUse`, `Stop`, and `TaskCompleted` perform **zero** network requests. They read only from the verified local cache, or from the packs bundled with the plugin when a project has no `packs-lock.json` and no `registry` setting.
- **Explicit sync entry points:**
  - `node cli.cjs sync` (manual sync for the current workspace; supports `--offline` to verify cache completeness without network access).
  - `SessionStart` hook (opt-in auto-sync when enabled in `.code-assist/config.json` and the pinned release lacks one or more needed packs in cache). Enforce a short bounded timeout (for example 10 seconds total) and treat transient network failures as a cache miss rather than hanging startup.
- **Lazy selection:** Read `package.json` manifests (and nearest lockfiles where available) in the workspace, match declared/locked dependencies against `index.json`, and download only the matching major-line pack(s) plus their `releases/*.json` files. If multiple major lines exist in `index.json` for one dependency and a lockfile resolves the exact version, apply the same single-pack selection rules used by `src/engine.ts` (`selectPack`) before downloading.
- **Incompatible packs:** Skip entries whose `packFormat` exceeds the running engine's supported version and surface them explicitly in the sync summary / report.

## Local cache and generated guides

- Store synced packs in a user-level cache **outside** the target project repository:
  - macOS / Linux: `${XDG_CACHE_HOME:-~/.cache}/code-assist/packs/<release>/`
  - Windows: `%LOCALAPPDATA%\code-assist\packs\<release>\`
  - Override: `CODE_ASSIST_PACK_CACHE` (for CI and isolated tests).
- Write downloads to a sibling temporary directory and move into place atomically so interrupted runs never corrupt a cached pack.
- Re-verify every loaded file's SHA-256 against the cached, pinned `index.json` on load (replacing `plugins/claude/dist/integrity.json` for externally synced packs).
- Generate deterministic release-note guides (`<name>.md`, used for `cfg.documentation` `Read` receipts) into `<cache>/<release>/guides/<name>.md` when a pack is synced, and record each guide's hash for `PostToolUse` `Read` verification.

## Baselines and failure modes

- Include the active `release` tag and `indexSha256` (plus the loaded pack digests) in the session baseline `revision` so switching pack releases cleanly invalidates stale baselines and requires a new session.
- Distinguish missing-pack outcomes clearly:
  - Dependency has **no entry** in `index.json` → `unsupported`.
  - Dependency **has an entry** in `index.json` but is not cached (for example offline without prior sync) → `unknown` gap naming the pack and instructing the user to run `sync`.
  - Dependency is listed in `config.required` and is missing from the verified cache → fail closed (exit 2).
- Never accept an unverified pack or fall back to an older unpinned release when the pinned release is unavailable.

## Decisions made during implementation

- Projects pin their packs in a separate, committed `.code-assist/packs-lock.json`, not in `config.json`.
- Packs are downloaded as individual `pack.json` and `releases/*.json` files, each checked against the index.
- Generated guides are stored in the user cache beside the packs. The agent reads them there.

## Open

- Enforce `minEngineVersion`, and skip only the pack that is too new instead of stopping `init` for the whole project.
