---
description: Initialize code-assist for this project: detect lockfiles and dependencies (npm, pnpm, Yarn, Bun), download matching packs from code-assist-packs, and write the project pack lock.
allowed-tools: Bash
---

Run the initialization command for the current project root:

```sh
node "${CLAUDE_PLUGIN_ROOT}/dist/cli.cjs" init $ARGUMENTS
```

Use a timeout of 10 minutes for this command, because it analyzes the whole project. Most projects take less than a minute, very large ones several minutes.

Then report clearly to the user:
1. Each detected consumer directory and its package manager (`npm`, `pnpm`, `yarn`, `bun`, `none`, or `ambiguous`).
2. Which packs were matched, downloaded, or reused from cache (and any `missing` or `incompatible` entries if offline or pinned).
3. Name the lock written (packs-lock.v2.json or packs-lock.json). Keep both after migration. Report whether `.code-assist/config.json` was created and that the project pack lock was written (remind the user to commit the project pack lock and `.code-assist/config.json`, while keeping `.code-assist/state/` local).
4. The report of the project, if `report.path` is present: link that file and give the number of errors, warnings and open checks. Say that nobody has reviewed the findings yet, and that an open check is not a pass. If `report.complete` is false, say that parts of the project were not checked and that the section "Not covered" names them. Give the number in `report.unreadFiles` if it is not 0. If `report.error` is present instead, say why there is no report. The initialization itself still succeeded.
5. Next steps to offer the user:
   - Run `/code-assist:analyze` to write the report again after changes and generate `.code-assist/map.jsonl`.
   - Run `/code-assist:policy init` if they want to opt into `.code-assist/policy.json` guardrails (raw SQL boundary, repository ownership, vocabulary, AIP-style naming, and reuse hints).
