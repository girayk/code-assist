# code-assist for Claude Code

**Everything you need sits right above your Claude Code prompt — no commands to memorize, no config files to write by hand.**

`code-assist` checks Claude Code's JavaScript and TypeScript edits *before* they are written to disk, bound to the exact library versions in your lockfile — offline, deterministically, and with zero extra LLM calls.

![code-assist interactive panel in Claude Code](https://raw.githubusercontent.com/girayk/code-assist/main/docs/assets/panel-demo.gif)

---

## Install

```sh
claude plugin marketplace add girayk/code-assist
claude plugin install code-assist@code-assist
claude plugin enable code-assist@code-assist
```

The plugin is off after the installation. The last command turns it on.

To update the plugin to a newer release later:

```sh
claude plugin marketplace update code-assist
claude plugin update code-assist@code-assist
```

---

## Using the panel

The plugin is **off by default** in every repo until you turn it on. Everything works by clicking right in the `code-assist` bar above the prompt:

1. **Click Initialize** — detects your lockfile (`npm`, `pnpm`, `yarn`, or `bun`), fetches the latest Ed25519-signed packs from [code-assist-packs](https://github.com/girayk/code-assist-packs) just for the dependencies your project actually uses, and writes `.code-assist/config.json` + the project pack lock (`.code-assist/packs-lock.v2.json` or legacy `.code-assist/packs-lock.json`). Then it checks the whole project once and writes a readable report to `.code-assist/report/report.md`: what failed, what passed, and which checks stayed open, each with its reason, file and line. The list of every single check is next to it in `checks.csv`.
2. **Stay compact while coding** — collapses to a single quiet line showing your active packs, policy status, findings count, and a quick **↻** re-analyze icon.
3. **Click Details** — opens a 3-column summary (**Packs**, **Policy**, **Activity**) with direct buttons for **Rules**, **↻ Analyze**, and **⚙ Settings**.
4. **Click ↻ Analyze → Fix / Fix all** — scans the project and lists framework and workspace findings. Clicking **Fix** or **Fix all** prefills a clear fix prompt in your Claude Code input box without auto-submitting, so you always stay in control.
5. **Click Packs** — browse **Active** packs (with exact locked versions, rule counts, and clickable upstream doc links), **Project deps**, and the full **Catalog** — completely offline.
6. **Click ↑ Update (when shown)** — appears automatically whenever a pack your project uses gets a newer signed release. You can also turn on scheduled update checks (`3h` / `12h` / `24h`) under **⚙ Settings → Auto-update packs**.
7. **Click Rules or ⚙ Settings** — toggle framework/policy checks (`Off` / `ask` / `deny`), raw SQL `allowIn` globs, approved vocabulary, verbs, and exemptions by click. Every panel edit uses a single-use human click grant (`grant.json`), so Claude can never silently change your settings or weaken your rules.

*(Commit `.code-assist/config.json`, the project pack lock (`.code-assist/packs-lock.v2.json` or legacy `.code-assist/packs-lock.json`), and `.code-assist/policy.json`. Committing `.code-assist/map.jsonl` is recommended. Keep `.code-assist/state/` and `.code-assist/report/` local.)*

---

## What runs in the background

Once initialized, Claude Code hooks keep your project safe automatically:

- **Before every `Write` or `Edit`:** Previews the change in memory and blocks only proven *new* bugs — pre-existing issues never get in your way.
- **On shell commands:** Normal commands follow your usual Claude Code permissions; commands that might modify `.code-assist` state or settings ask for confirmation (you can also turn on **Confirm shell** in Settings to review every command).
- **When Claude finishes a turn:** Re-verifies the workspace so newly introduced blocking bugs don't slip through, and refreshes `.code-assist/map.jsonl` if you enabled **Auto-update map** in Settings.

---

<details>
<summary><strong>Settings reference (`.code-assist/config.json`)</strong></summary>

All of these can be toggled from **⚙ Settings** in the panel:

| Field | Default | What it does |
| --- | --- | --- |
| `enabled` | `false` | Turns hooks and checks on for this project |
| `documentation` | `true` | Has Claude read the generated release guide for active packs before editing |
| `autoUpdateMap` | `false` | Refreshes `.code-assist/map.jsonl` automatically as files change |
| `confirmShell` | `false` | Prompts before every shell command (off = only `.code-assist` edits ask) |
| `showUnknown` | `false` | Shows unverified `[GAP]` items in the panel with an opt-in **Share** button (drafts a sanitized GitHub issue link; nothing is ever sent automatically) |
| `required` | `[]` | Pack names (e.g. `["nextjs"]`) that must bind cleanly in this repo |
| `budget` | `5000000`, more for a package with over 2.5 MB of source | Deterministic analysis step cap per package (a value that you set is at most `10000000`) |
| `exclude` | `[]` | Files that are not analyzed, as `.gitignore` patterns (e.g. `["**/generated/**"]`). Useful in a repository with over 96 MB of source, where whole packages are left out otherwise. Session start names what is not checked |
| `registry` | *(default)* | External pack registry settings (`autoSync`, `autoUpdateHours`, or optional custom pin) |

</details>

<details>
<summary><strong>Slash commands, CLI & local build (optional — for CI or power users)</strong></summary>

If you prefer typing commands or wiring `code-assist` into scripts/CI:

- **Slash commands in Claude Code:** `/code-assist:init`, `/code-assist:analyze`, `/code-assist:policy`
- **Direct CLI commands** (from your project root):

```sh
node /path/to/plugins/claude/dist/cli.cjs init                  # initialize project & download packs
node /path/to/plugins/claude/dist/cli.cjs sync                  # fetch packs pinned in the project lock
node /path/to/plugins/claude/dist/cli.cjs sync --offline        # verify cache without network
node /path/to/plugins/claude/dist/cli.cjs analyze --update-map  # full check + refresh map.jsonl
node /path/to/plugins/claude/dist/cli.cjs report                # write only the report
node /path/to/plugins/claude/dist/cli.cjs query --entity User   # instant offline lookup of map.jsonl
node /path/to/plugins/claude/dist/cli.cjs policy init           # draft .code-assist/policy.json
node /path/to/plugins/claude/dist/cli.cjs check --summary       # compact breakdown
node /path/to/plugins/claude/dist/cli.cjs staged --check-map    # check staged git changes
```

Exit codes for `check` and `analyze`: `0` clean / advisory only, `1` blocking finding(s), `2` config or integrity error, `3` unresolved (`unknown`) checks without blocking findings.

**Running from a local build or extracted archive** (requires Node 22.14+):

```sh
claude --plugin-dir /absolute/path/to/plugins/claude \
  --add-dir /absolute/path/to/plugins/claude \
  --settings '{"enabledPlugins":{"code-assist@inline":true}}'
```

</details>

<details>
<summary><strong>Supported lockfiles & isolation</strong></summary>

`code-assist` reads the nearest lockfile for each `package.json`:
- `package-lock.json` (npm)
- `pnpm-lock.yaml` (pnpm v9)
- `yarn.lock` (Yarn v1 and Berry v2+)
- `bun.lock` (Bun JSONC; binary `bun.lockb` stays unresolved)

With several lockfiles in one folder, `packageManager` in `package.json` decides. Without it, no release is known. A patched package (`patch:` or `patchedDependencies`) counts as unknown, because its code differs from the reviewed release.

Separate projects (for example a Next.js repo and a NestJS repo) stay strictly isolated via the project pack lock (`.code-assist/packs-lock.v2.json` or legacy `.code-assist/packs-lock.json`) even when sharing one user cache (`~/.cache/code-assist/packs`).

</details>

---

Supported packs, pinned versions, and rule lists live in [girayk/code-assist-packs](https://github.com/girayk/code-assist-packs). See the [main README](https://github.com/girayk/code-assist/blob/main/README.md) and [engine guide](https://github.com/girayk/code-assist/blob/main/engine.md) for more details.
