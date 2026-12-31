# code-assist

[![CI](https://github.com/girayk/code-assist/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/girayk/code-assist/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js >= 22.14](https://img.shields.io/badge/node-%3E%3D22.14-brightgreen.svg)](package.json)

**A safety net for AI coding agents — catching version bugs, silent footguns, and architecture drift before an edit ever hits disk.**

`code-assist` checks your JavaScript and TypeScript changes offline, before they are written, using the exact library versions in your lockfile. No extra LLM calls. No running your app code. No guessing.

![code-assist interactive panel in Claude Code](docs/assets/panel-demo.gif)

---

## Table of Contents

- [The problem](#the-problem)
- [The solution](#the-solution)
- [What it actually catches](#what-it-actually-catches)
- [Getting started](#getting-started)
  - [Claude Code](#claude-code)
  - [GitHub Actions](#github-actions)
- [Project standards (optional)](#project-standards-optional)
- [Philosophy](#philosophy)
- [Supported stacks & packs](#supported-stacks--packs)
- [Develop locally](#develop-locally)
- [Documentation](#documentation)
- [License](#license)

---

## The problem

AI coding agents write code fast — and they make the same frustrating mistakes over and over:

- **Wrong library version:** Your agent remembers an API from last year (or next year's docs) and uses something that was removed, renamed, or changed in the exact version you actually have installed.
- **Silent runtime footguns:** Code compiles cleanly, TypeScript stays happy, and then it breaks in production — a Redis pipeline without `.exec()`, a leaked `pool.connect()` without `.release()`, an unawaited `user.click()`, or a NestJS provider that was never registered in its module.
- **Reinventing the wheel:** Because the agent cannot see your whole repo at once, it writes a duplicate helper or drops raw SQL (`em.execute()`, `sql.raw()`) into a service instead of extending the repository method you already have.
- **Inconsistent naming & boundaries:** One file says `fetchAccount`, the next says `getUser`, another returns an `Order` from `UserRepository`.
- **Noisy linters & AI reviewers:** Most tools either slow you down with another LLM call, block you on pre-existing tech debt, or raise false alarms whenever code is dynamic.

## The solution

`code-assist` sits quietly between your coding agent and your files.

1. **You click Initialize once.** `code-assist` reads your lockfile (`npm`, `pnpm`, `yarn`, or `bun`), sees the exact library versions installed in your repo or monorepo, and downloads signed rule packs just for your stack from [code-assist-packs](https://github.com/girayk/code-assist-packs).
2. **Every edit is checked before it is saved.** Whenever your agent proposes a `Write` or `Edit`, `code-assist` previews the change in memory and checks it offline: zero extra LLM calls, zero code execution. A small project takes about a second. A workspace with 1,600 source files takes about five to six seconds per edit (`node scripts/measure.cjs` measures both), and one of the largest open-source monorepos up to 45. Results of files that the edit cannot affect are kept.
3. **Only *new* and *certain* failures get blocked.** Your existing codebase never stops you from shipping. If the agent introduces code that cannot work with your installed version, `code-assist` blocks the edit and hands the agent the exact file, line, official upstream source, and fix. Code that runs but is risky gets a warning instead.
4. **Zero guesswork.** If a piece of code is too dynamic to prove statically, `code-assist` marks it as *unverified* instead of crying wolf or silently passing it. `analyze` also names what it did not check: dependencies without a pack and files it cannot read. **`.vue`, `.svelte` and `.astro` files are not checked yet**, only `.js` and `.ts` files (with their `x`, `m` and `c` forms).
5. **Release notes your agent reads.** Packs also carry best practices for the installed version. The agent reads them before it edits code that uses the library.

And because it runs automatically in the background (with a compact control bar right above your Claude Code prompt), you don't have to babysit your agent.

---

## What it actually catches

```ts
// Blocked: certainly fails with the installed version
new PrismaClient();                        // Prisma 7 requires adapter or accelerateUrl
app.post("/items", (req, res) => {
  res.status("400");                       // Express 5 requires an integer status code
});
ReactDOM.render(<App />, root);            // removed in React 19
await client.end();
await client.query("SELECT 1");            // pg: the client is already closed

// Warned: runs, but probably not what you want
redis.multi().set("k", "v");               // missing .exec() — commands are never sent
const conn = await pool.connect();         // missing conn.release() — leaks a DB connection
user.click(submitButton);                  // missing await on async user-event action
sql.raw(`LIMIT ${limit}`);                 // dynamic interpolation bypasses parameter binding

// Optional workspace rules (.code-assist/policy.json): off, ask or block — you choose
em.execute("UPDATE users SET ...");        // raw SQL outside *.repository.ts
                                           // -> points to existing UserRepository methods to reuse
```

---

## Getting started

### Claude Code

1. Install the plugin in Claude Code and enable it (it is off after the installation):

   ```sh
   claude plugin marketplace add girayk/code-assist
   claude plugin install code-assist@code-assist
   claude plugin enable code-assist@code-assist
   ```

2. Open any JavaScript or TypeScript project and click **Initialize** in the `code-assist` bar above the prompt (or run `/code-assist:init`).

   It detects your lockfile, fetches the latest signed packs for your dependencies, and writes `.code-assist/config.json` + the project pack lock (`.code-assist/packs-lock.v2.json` or legacy `.code-assist/packs-lock.json`).

3. Click **↻ Analyze** anytime to scan the whole project, inspect findings, and send one-click **Fix** or **Fix all** prompts straight into the prompt box. Open **Packs** to browse active packs and docs, or **Rules** / **⚙ Settings** to tune project standards — no commands to memorize.

To update the plugin later:

```sh
claude plugin marketplace update code-assist
claude plugin update code-assist@code-assist
```

*(Pack updates happen independently — click **↑ Update** in the panel whenever a pack you use gets new rules, or turn on automatic update checks in **Settings**.)*

See [plugins/claude/README.md](plugins/claude/README.md) for a walkthrough of every panel screen and setting.

### GitHub Actions

Run the exact same checks in CI on every pull request:

```yaml
- uses: actions/checkout@v7
- uses: girayk/code-assist@main # or pin a release tag
  with:
    mode: check # check | analyze | staged
```

See [action.yml](action.yml) for all inputs (`working-directory`, `sync`, `summary`, `check-map`, `fail-on-unknown`, `node-version`, `github-token`).

<details>
<summary><strong>CLI commands (optional — for scripting, pre-commit hooks, or headless use)</strong></summary>

```sh
node plugins/claude/dist/cli.cjs init                  # detect deps, download packs, write project pack lock
node plugins/claude/dist/cli.cjs sync                  # fetch exact packs pinned in the project lock
node plugins/claude/dist/cli.cjs sync --offline        # verify cache without network access
node plugins/claude/dist/cli.cjs report                # readable report in .code-assist/report/
node plugins/claude/dist/cli.cjs analyze --update-map  # full check + refresh .code-assist/map.jsonl
node plugins/claude/dist/cli.cjs query --entity User   # instant offline lookup of your project map
node plugins/claude/dist/cli.cjs policy init           # draft .code-assist/policy.json from your codebase
node plugins/claude/dist/cli.cjs check --summary       # compact pass / unknown / violation summary
node plugins/claude/dist/cli.cjs staged --check-map    # check staged git changes & map freshness
```

Exit codes for `check` and `analyze`: `0` clean (or advisory only), `1` blocking finding(s), `2` config or integrity error, `3` unresolved (`unknown`) checks with no blocking findings.

</details>

---

## Project standards (optional)

Framework and library checks work out of the box once you initialize. When you also want your agent to respect **your team's own conventions**, opt in with `/code-assist:policy` (or the **Rules** button in the panel):

- **Live project map (`.code-assist/map.jsonl`):** Keeps a lightweight, sorted index of your entities, repositories, and public methods (types and names only — never runtime values) so the agent knows what already exists. Automatically shards per package in large monorepos.
- **Raw SQL guard:** Keeps raw SQL inside approved files (like `*.repository.ts` or migrations) and suggests existing repository methods instead.
- **Repository boundaries:** Stops one entity's repository from quietly returning another entity.
- **Vocabulary & naming:** Keeps verbs (`create`/`get`/`update`/`delete` vs. `insert`/`fetch`) and domain terms consistent, with human-approved overrides in `.code-assist/policy.json`.
- **Human-owned settings:** The agent can never silently edit `.code-assist/policy.json` or turn off rules on its own.

*(Commit `.code-assist/config.json`, the project pack lock (`.code-assist/packs-lock.v2.json` or legacy `.code-assist/packs-lock.json`), and `.code-assist/policy.json`. Committing `.code-assist/map.jsonl` is recommended. Keep `.code-assist/state/` local.)*

---

## Philosophy

- **Deterministic & offline:** Pure static analysis over source files — no LLMs in the loop, no executing untrusted app code or configs.
- **Evidence first:** A framework rule blocks only code that certainly fails with your exact installed version: it throws, does not resolve or start, or never completes. Everything else is advisory. Every rule links the upstream source.
- **Safe supply chain:** Every external pack in [code-assist-packs](https://github.com/girayk/code-assist-packs) is 100% declarative JSON (zero executable pack code) and verified with Ed25519 signatures and SHA-256 digests.
- **Quiet until you opt in:** Does nothing in a repo until you initialize it, and never blocks you on old issues you didn't touch.

---

After the signed revision channel launches, existing projects can run `init --migrate` to select independent pack revisions. Keep both locks for older clients. See the [registry specification](docs/specs/external-pack-registry.md).

## Supported stacks & packs

`code-assist` supports JavaScript and TypeScript (`.js`, `.jsx`, `.ts`, `.tsx`, `.mjs`, `.cjs`, `.mts`, `.cts`) across **npm**, **pnpm (v9)**, **Yarn (v1 & Berry)**, and **Bun** lockfiles.

All library and framework packs live in [girayk/code-assist-packs](https://github.com/girayk/code-assist-packs) — covering React, Next.js, NestJS (+ integrations), Express, Fastify, Hono, Drizzle, Prisma, MikroORM, ioredis, pg, Zod, TanStack Query/Router/Form/Table, Vitest, Testing Library, Vite, RxJS, jsonwebtoken, and more. Check that repo for the live list of packs, pinned versions, and rules.

Claude Code is supported today via [`plugins/claude`](plugins/claude/README.md); Codex and Cursor adapters are on the [roadmap](ROADMAP.md).

---

## Develop locally

Requires Node 22.14+ (and `zip` for packaging). Packs are maintained in [code-assist-packs](https://github.com/girayk/code-assist-packs) and gitignored at `/packs/`.

```sh
git clone https://github.com/girayk/code-assist-packs.git packs
git -C packs checkout --detach "$(node -p "require('./scripts/bootstrap.json').commit")"
npm ci --ignore-scripts
npm run test:decisions   # fast feedback loop
npm run test:catalog     # cases of all packs, needs a code-assist-packs checkout (CODE_ASSIST_PACKS)
npm test                 # build + full standard test suite
npm run validate         # strict Claude Code plugin validation (requires claude CLI)
npm run package          # build .build/code-assist.zip
```

`packs/` holds the whole catalog. The plugin ships only the packs in [`scripts/bundled-packs.json`](scripts/bundled-packs.json), and the fixtures of `npm test` and `npm run test:decisions` describe these. `npm run test:catalog` tests every pack; it reads the catalog from `CODE_ASSIST_PACKS` (default `.build/code-assist-packs`).

Optional isolated suites (real framework fixtures with `--ignore-scripts`, zero user projects):

```sh
npm ci --prefix tests/framework --ignore-scripts && npm run test:framework
npm ci --prefix tests/nest126 --ignore-scripts && npm run test:nest126
npm ci --prefix tests/next15 --ignore-scripts && npm ci --prefix tests/next16 --ignore-scripts && npm run test:next-releases
npm ci --prefix tests/integrations --ignore-scripts && npm run test:integrations
npm run smoke            # isolated Claude Code hook test over 127.0.0.1
```

### Repository layout

```text
.claude-plugin/   # Root Claude Code marketplace catalog (points to plugins/claude on plugin-claude branch)
src/              # Library-agnostic engine, CLI, pack loader, lockfile readers, registry sync, map, standards, panel
plugins/
  claude/         # Claude Code plugin manifest, hooks, AbovePrompt panel, slash commands, types, and guide
packs/            # Gitignored local checkout of code-assist-packs (shared by all adapters)
scripts/          # Bundler, distribution builder, archive builder, version bumper, index generator, smoke/measure scripts
tests/            # Standard, decision, registry, lockfile, hook, panel, map/policy, and framework suites
docs/             # Architecture docs, specs, and evidence tables (see docs/README.md)
.github/          # CI, nightly framework suites, release automation, issue and PR templates, Dependabot
```

## Documentation

- [Claude Code plugin guide](plugins/claude/README.md) — Panel, slash commands, config options, and hooks.
- [Engine guide](engine.md) — How an edit flows through the engine, pipeline, and diffing.
- [Changelog](CHANGELOG.md) — Version history and notable changes.
- [Pack reference](docs/pack-reference.md) — Every key a pack can use, with its outcomes.
- [Releasing](docs/RELEASING.md) — How the engine, the plugin and the packs are released.
- [Documentation hub](docs/README.md) — Design decisions, specifications, and evidence indexes.
- [Roadmap](ROADMAP.md) — Upcoming packs, adapters, and engine improvements.
- [Contributing](CONTRIBUTING.md) — Invariants, pack layout, local verification, and PR workflow.
- [Agent instructions](AGENTS.md) — Rules and workflow for coding agents working in this repo.

## License

[MIT](LICENSE)
