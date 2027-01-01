---
description: Run a full project check and generate or refresh the canonical sorted .code-assist/map.jsonl index (file hashes, entities, repositories, and public method shapes).
allowed-tools: Bash
---

Run the analysis command for the current project root:

```sh
node "${CLAUDE_PLUGIN_ROOT}/dist/cli.cjs" analyze --update-map $ARGUMENTS
```

Use a timeout of 10 minutes for this command, because it analyzes the whole project. Most projects take less than a minute, very large ones several minutes.

Then report clearly to the user:
1. Summary counts (`total`, `pass`, `violation`, `unknown`, `inapplicable`) and any blocking findings or unresolved items grouped by file/rule.
2. The report of the project: link the file in `report.path`. It lists every finding and every open check with its reason, file and line. If `report.complete` is false, say that parts of the project were not checked and that the section "Not covered" names them.
3. Whether `.code-assist/map.jsonl` changed and was updated, along with record counts (`files`, `entities`, `repositories`, `methods`).
4. Remind the user that `.code-assist/map.jsonl` can be queried quickly without loading the whole file:
   - `node "${CLAUDE_PLUGIN_ROOT}/dist/cli.cjs" query --entity User`
   - `node "${CLAUDE_PLUGIN_ROOT}/dist/cli.cjs" query --container UsersRepository`
   - `node "${CLAUDE_PLUGIN_ROOT}/dist/cli.cjs" query --verb list`
5. Ask before modifying source code to fix reported violations.
