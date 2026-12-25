---
description: Inspect or explicitly update human-approved .code-assist/policy.json guardrails (show, init, add-noun, add-verb, add-alias).
allowed-tools: Bash
---

Manage `.code-assist/policy.json` for the current project root:

```sh
node "${CLAUDE_PLUGIN_ROOT}/dist/cli.cjs" policy $ARGUMENTS
```

Subcommands:
- `show` (default if no arguments): display current `.code-assist/policy.json` (or note if absent).
- `init [--dry-run]`: propose a starter `.code-assist/policy.json` seeded with entities from `.code-assist/map.jsonl`.
- `add-noun <word>`: approve a new domain noun in `vocabulary.nouns`.
- `add-verb <word>`: approve a custom domain verb in `verbs.custom`.
- `add-alias <alias> <canonical>`: map a disallowed synonym to its canonical noun in `vocabulary.aliases`.

Rules:
1. Never run `add-noun`, `add-verb`, `add-alias`, or `init` (without `--dry-run`) unless the user explicitly requested that approval.
2. When no arguments are given, run `show` first and summarize which guardrails (`rawSql`, `ownerReturn`, `vocabulary`, `naming`, `reuseHint`) are enabled and their enforcement levels (`off`, `ask`, `deny`).
3. Remind the user to commit `.code-assist/policy.json` after reviewing any changes.
