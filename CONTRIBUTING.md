# Contributing to code-assist

Thank you for your interest in contributing. This repository follows strict determinism, offline analysis, and evidence-backed rule standards. Read [DESIGN.md](docs/DESIGN.md) and [engine.md](engine.md) before proposing architectural changes.

## Core invariants

- **Deterministic and offline:** Never execute application code, configuration files, or a language model inside the engine (`src/`). Keep network access strictly outside analysis (only in explicit registry `sync` flows).
- **Library-agnostic engine:** Keep framework and library names, origins, release constraints, and evidence inside packs — never hardcode them in `src/`.
- **Evidence first:** A rule may block only code that certainly fails with the pinned release: it throws, does not resolve or start, or never completes. Reproduce the failure with the real package. Everything that still runs is advisory (`"advisory": true`), also when the official documentation requires something else: warnings, deprecations, ignored options, `engines.node` ranges, style.
- **Explicit uncertainty:** Report unresolved semantics as `unknown` instead of silently passing or inventing violations. Code behind a version check and code in a test that expects the error are `unknown` too.

## Repository layout

- `src/` — TypeScript analysis engine, CLI, pack validator, lockfile readers, and registry sync.
- `packs/` — Declarative JSON packs organized by ecosystem, package name, and major version line:

```text
packs/
  npm/
    <package>/
      v<major>/
        pack.json
        releases/
          <exact-version>.json   # optional additional verified release pins
        docs/
          README.md              # summary and pinned upstream permalinks
          evidence.md            # optional evidence disposition table for rules in this pack
```

*(Packs are hosted in [girayk/code-assist-packs](https://github.com/girayk/code-assist-packs) and gitignored at `/packs/` in this repository. Clone them with `git clone https://github.com/girayk/code-assist-packs.git packs` for local builds and tests; open pack PRs against `code-assist-packs`. See [external-pack-registry.md](docs/specs/external-pack-registry.md).)*

## Adding or updating a pack

The [pack reference](docs/pack-reference.md) describes every key and when a check is `pass`, `violation`, `unknown` or `inapplicable`.

1. Choose `type`: `"framework"`, `"library"`, `"integration"`, or `"orm"`.
2. Pin an exact primary `version` in `pack.json` and place additional verified release pins in `releases/<version>.json` (do not inline `verifiedReleases` in `pack.json`). These files may list only blocking rules.
3. Include pinned upstream `https://` permalinks (with release tag or commit SHA and line numbers) for every rule's `source` and optional `test`.
4. Add a `docs/README.md` with your own summary and links. **Do not copy-paste full upstream documentation or source code verbatim** into `docs/`. `docs/` is ignored by the runtime loader and excluded from the distribution archive.
5. For packs with new rules, add `docs/evidence.md` containing a Markdown table with columns `| Rule | Status | Detail |`, where `Status` is one of `Document`, `Manifest`, `Paired`, `Supported`, or `Hold`. `Manifest` and `Hold` rules are advisory.
6. Add synthetic regression tests (violating example, working neighbor, and unresolved case) under `tests/`. Write the violating example as an application writes it: inside a bootstrap function, a test callback or a builder chain, not only as the shortest call. Never commit private application code or local paths.
7. Run every claim and example in [`bestPractices`](docs/best-practices-schema.md) against the pinned package before you add it.

## Adding an engine capability

1. Check whether existing `src/pack.ts` primitives (`selectors`, `scope`, `participants`, `ownership`, `files`, `manifest`) already express the requirement.
2. Every new engine operation must be library-agnostic, have at least one real pack consumer, and include regression tests covering missing results, stable identities, and evidence loss.
3. Describe new keys in the [pack reference](docs/pack-reference.md). `tests/pack-reference.test.cjs` fails when one is missing.
4. Packs with a new key may reach users only together with an engine that knows it. See [Releasing](docs/RELEASING.md).

## Local verification

Use Node 22.14 or newer:

```sh
npm ci --ignore-scripts
npm run test:decisions   # fast feedback during development
npm run test:catalog     # cases of all packs, needs a code-assist-packs checkout (CODE_ASSIST_PACKS)
npm test                 # build + full standard test suite
npm run validate         # strict Claude Code plugin validation (requires claude CLI)
npm run package          # build .build/code-assist.zip
npm run index            # generate .build/packs-index.json
```

`npm test` covers the packs that the plugin ships ([`scripts/bundled-packs.json`](scripts/bundled-packs.json)), `npm run test:catalog` covers all of them. See [README.md](README.md#develop-locally).

Optional isolated framework/adapter suites (see [README.md](README.md#develop-locally)):

```sh
npm run test:framework
npm run test:integrations
```

## Pull requests

- Keep PRs focused (one engine change, one pack, or one release pin per PR).
- Write repository files, docs, and commit messages in English.
- State clearly which test suites you ran and any residual uncertainty or open limits.
