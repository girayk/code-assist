# Review of the fourth engine pass

2026-12-17 · Reviewed a43b68d through 734dda2 · Corrected source 1a128a7 · [Original measurements](engine-depth-results.md) · [Pack contract](pack-contract.md)

The review focused on erroneous denials, missed checks and bounded execution. The deployed rule set remains unchanged. The local review used synthetic compiler inputs. Model feedback supplied hypotheses. Only reproducible findings informed changes.

Two separate language model reviews were consulted. They did not reach a common conclusion. The review tools are separate from the enforcement engine.

## Findings and corrections

| Impact | Reproduced behavior | Resolution and regression cases |
| --- | --- | --- |
| False block | Editing an unrelated option in an anonymous factory changed its identity and renewed an existing missing dependency. Both review channels identified this. | [Scope comparison](../../src/scope.ts) uses the base declaration, parent, file and sorted registration, export and handler keys. Separate objects keep graph identities. Equivalent instances compare by finding counts. [Instance tests](../../tests/dynamic.test.cjs) cover edits, reordered instances, duplicate findings and unresolved inputs. |
| Missed check | A lazy package or asset import suppressed a new invalid export in another file. | [Module analysis](../../src/modules.ts) applies the same local edge filter to both import forms. [Tests](../../tests/modules.test.cjs) change a reachable action with unrelated package, stylesheet and image imports. The suggested static declaration-file example was not necessary to reproduce the dynamic edge bug. |
| Missed check or false block | An exported arrow loading a module was skipped. A later refactor could report old violations as new. | Recognize direct exported function expressions, arrows and member call chains. Record uncertainty through a conditional local subgraph after definite paths have been processed. An unused helper does not activate a contract. |
| Missed check | An unresolved superclass or computed property suppressed lookup changes on other registrations. | [Registration tests](../../tests/registrations.test.cjs) keep owner uncertainty inside its registration group while allowing broad uncertainty for opaque module scopes. |
| False block | Reordering constructor or factory arguments renewed old findings. A formerly opaque factory input could be reported as newly null. | Compare key multiplicities by request kind. Keep named parameter slots, positional factory gaps and property names. A disappearing positional gap can weaken other unmatched positions in the same group. A retained gap leaves independent positions active. |
| False block or missed check | Stale arrays survived writes through defaults, nested dispatch, shallow copies and callbacks. Rebinding a parameter to a fresh array could incorrectly invalidate the caller. | [Write analysis](../../src/writes.ts) substitutes arguments per dispatch, tracks selected nested references and distinguishes a direct fresh assignment from a caller mutation. [Controls](../../tests/registrations.test.cjs) include independent callbacks and edits to a copied container. |
| False block or missed check | A helper throwing before the target call still triggered a denial. Explicit undefined defaults, binary operands and returned imports could hide invocations. | [Flow analysis](../../src/flows.ts) separates return, throw and fallthrough, accounts for awaited helpers and evaluates defaults inside recursion guards. [Controls](../../tests/modules.test.cjs) distinguish returning a callback from invoking it. Complex try/catch remains uncertain. |
| Availability | Repeated star paths in a 12-level diamond exhausted a 15,000-step analysis budget. | [Export traversal](../../src/exports.ts) reuses complete subtrees at the same depth. Opaque and cyclic paths remain conservative. The same fixture now completes within the original test budget. |

## Limits

- Full exception semantics, external callback effects, computed module targets and bundler transformations remain open. Unsupported paths can still hide real problems.
- The registration comparison groups anonymous instances with equivalent exposed keys. The group can change with the file, owner or key set. A group cannot prove which of two indistinguishable objects changed.
- Mutation tracking covers selected syntax. It can conservatively invalidate several aliases. A simple fresh assignment does not establish general flow-sensitive alias analysis.
- The synthetic preflight driver measured repeat medians of 60.8 ms disabled, 261.4 and 281.4 ms at 100 callers, and 543.3 and 605.9 ms at 1,000 callers for route and key edits respectively. The previous key median was 659.2 ms at 1,000 callers. Individual runs do not establish a performance trend.

## Verification

A clean Git export of 1a128a7 passed 170 tests, including 15 additional regression tests since 734dda2. The export used cached packages and disabled lifecycle scripts. Strict local plugin validation and ZIP integrity passed. All 60 extracted files matched the working archive byte for byte.

The [Claude Code harness](../../scripts/claude-smoke.cjs) used the rebuilt archive twice with Claude Code 2.1.351. Both direct loading and a temporary marketplace installation denied all 12 invalid operations and accepted a valid Write and Edit. Scripted responses ran over loopback. The test runs used no user application, model inference or permanent installation. Review consultations were separate. No upstream suites or public release were attempted.
