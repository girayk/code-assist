# Framework engine verification at 3c0c79d

Historical second pass. See [scope and flow verification](scope-and-flow-results.md) for the current distribution.

2026-12-17 · Source checkpoint 3c0c79d · [Coverage by feature](framework-inventory/README.md#executable-coverage) · [Operator guide](../../plugins/claude/README.md)

## Results

The initial pilot used two independent documents, six checks and 34 tests. The extended distribution contains 25 independently parsed framework documents and 76 selector declarations. There are 24 distinct rule IDs. Of the 96 inventory descriptions, 16 participate in at least one implemented rule and 80 have observation or binding evidence only. Each table links its research source, runtime implementation and remaining gap. Several descriptions share a witness. These counts do not measure semantic completeness or precision on real applications.

| Pack | Checks | Tested boundary |
| --- | ---: | --- |
| [NestJS](https://github.com/girayk/code-assist-packs/blob/main/npm/@nestjs/core/v12/pack.json) | 11 | Three prohibited import categories, five invalid collection positions, invalid factory input, missing visible registration and direct self-dependency |
| [Next.js](https://github.com/girayk/code-assist-packs/blob/main/npm/next/v16/pack.json) | 10 | App ownership, Pages export pairing, conflicting metadata exports, three dynamic segment checks, remote image dimensions and three custom route configuration checks |
| [Nest GraphQL](https://github.com/girayk/code-assist-packs/blob/main/npm/@nestjs/graphql/v14/pack.json) | 3 | Enum name, union name and member factory shape at supported top-level calls |
| Other 22 documents | 0 | Evidence including integration sites, project hints, threshold units and default SvelteKit route roles |

The [coverage fixture](../../tests/coverage.test.cjs) binds all documents together and reaches every rule with intentional violations. It reconciles feature keys, linked sources and witnesses. The [site suite](../../tests/sites.test.cjs) tests origins and mismatched releases separately. Interface evidence is type-only. A type annotation cannot authorize a runtime finding. Selector-generated cases validate the mapping machinery. The [registration](../../tests/registrations.test.cjs), [field](../../tests/fields.test.cjs), [file](../../tests/files.test.cjs) and [manifest](../../tests/manifest.test.cjs) cases additionally use hand-written inputs.

## Reproduction

1. Export the committed source into an empty directory. With populated npm caches, run `npm ci --offline --ignore-scripts --no-fund --no-audit`. The verification used Node 26.15.0.
2. Run `npm test`, `npm run validate`, `npm run package` and `unzip -t .build/code-assist.zip`. All 102 tests passed. Local strict validation and archive integrity passed. All 60 extracted files matched the workspace archive byte for byte. Public directory submission still requires a project license. The validator also warned about a missing icon.
3. Run `node scripts/claude-smoke.cjs --archive` and repeat with `--installed`. Claude Code 2.1.351 loaded the extracted plugin inline and through a temporary local marketplace. Both sessions read the applicable guides, rejected the same four actions and completed a valid write and edit. The installed cache copy separately ran the map command. The [harness](../../scripts/claude-smoke.cjs) uses scripted responses over loopback and disposable homes. No external model, user application or upstream test suite participated.

| Proposed change | Observed outcome in both sessions |
| --- | --- |
| Change the helper default from USERS to MOVED behind a renamed export | NEST-DI-006 at the unchanged property request. The original token file stayed intact. |
| Supply an array as the union member factory | NEST-GQL-003. The file stayed absent. |
| Set a redirect status to the string 301 | NEXT-REDIRECT-001. The file stayed absent. |
| Write a route handler beside an active page | NEXT-APP-001. The file stayed absent. |
| Write an independent handler and rename GET to POST | Both operations succeeded and the saved file contained POST. |

## Measurements

The [measurement driver](../../scripts/measure.cjs) exercised 30 fresh Node processes. Each row used one initial invocation and five repeats on temporary files. Both framework bindings were active for the enabled cases. Each class obtained its key through a separate helper. The driver checked the expected denial for each enabled run. Timing includes snapshot, two analyses, stale-view verification and CLI output. Git, documentation receipts, Claude scheduling and model latency are excluded.

| Scenario | First ms | Repeat median ms | Five repeats in ms |
| --- | ---: | ---: | --- |
| Disabled | 100.6 | 66.1 | 66.1, 66.8, 64, 66.1, 108.9 |
| Route, 100 callers | 289.9 | 261.7 | 261.7, 258.6, 258.3, 303.3, 286.7 |
| Token, 100 callers | 286.1 | 273.5 | 273.5, 267.9, 317.2, 268.2, 279.5 |
| Route, 1,000 callers | 528.9 | 527.7 | 569.6, 527.7, 525.5, 519.7, 643.5 |
| Token, 1,000 callers | 637.1 | 609.6 | 609.6, 590.3, 586.9, 642.1, 964.6 |

The earlier 1,000-caller medians were 450.0 ms and 493.6 ms. The extended implementation costs more in this sample. A single development machine and synthetic file distribution do not predict production performance. Profile repeated compiler passes and sorting before introducing a persistent cache.

## Limits and next verification targets

- A default server entry requires a local default function in a selected role. Full render graphs, runtime branches, framework transforms and alternative package managers remain open. Custom SvelteKit configuration suspends default mapping. Templates contribute names only.
- A resolved lookup includes root, owner, registration, requested slot, alias path and target when available. Direct array and field writes through common aliases invalidate assumptions. Arbitrary helper effects, dynamic modules, inherited keys and conditional registration remain incomplete. A structural cycle is advisory.
- Keep registration keys and literal option observations in mind when reviewing the project map. Avoid sharing maps without review. A receipt covers the local guide. It cannot establish an upstream visit or comprehension.
- Focus the next implementation pass on false positives and negatives under conditional scopes, reachability, import boundaries and runtime effects. Keep validation independent of available selectors. A new predicate needs a concrete obligation and valid, invalid and uncertain fixtures. The broader hook and novelty limitations in the original report still apply.
