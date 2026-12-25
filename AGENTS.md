# Working on code-assist

Read [AGENT-CONTINUITY.md](docs/AGENT-CONTINUITY.md), [DESIGN.md](docs/DESIGN.md), the [engine guide](engine.md), and the [roadmap](ROADMAP.md) before changing behavior. Use the [pack reference](docs/pack-reference.md) for pack keys and [RELEASING.md](docs/RELEASING.md) for releases. Keep your own session notes out of the repository. Write user updates in the user's language and repository content and commits in English.

## Current priority

Maintain deterministic, evidence-backed blocking decisions, finish the [catalog audit](docs/AGENT-CONTINUITY.md#catalog-audit), and expand pack coverage alongside the opt-in project map and workspace standards. Keep the [evidence review](docs/research/decision-review.md) and remaining-work columns visible when reporting progress. For live pack counts and pinned versions, treat [code-assist-packs](https://github.com/girayk/code-assist-packs) and `src/registry.ts` as the single source of truth — do not duplicate volatile counts or release tags in public docs.

## Invariants

- Keep the engine deterministic and offline. Analyze source as data. Never execute application code, configuration or a model to discover facts. Only run framework code in isolated test projects.
- Keep framework names, origins, release constraints and sources in [packs](packs). Give each new engine operation a real pack consumer and a regression test.
- Bind the installed release per consumer. A declared range alone cannot choose a pack. Separate consumers, application roots, runtime instances and analysis views.
- Follow scoped full resolution, approach B. Collect registrations, plan checks independently of successful matches, resolve required relations, evaluate and reconcile coverage. Include empty candidate sets. A collector can still miss inputs even with perfect result counts.
- Block only comparable new violations. Distinguish unresolved evidence, failed checks and unsupported dependencies. Preserve pending findings through an inconclusive retry. Keep reuse suggestions advisory.
- For framework rules (packs), block only code that certainly fails with the installed release: it throws, does not resolve or start, or never completes. Reproduce the failure with the real package and cite the upstream rejection, with its test when there is one. Read the assertions. An official requirement alone, a declared range such as `engines.node`, a silently ignored option, a lint convention or an AI suggestion does not establish this standard; such rules are advisory. Keep custom architecture and naming policies opt-in inside `.code-assist/policy.json`.
- Respect ignored files, environment files, links, project boundaries and the owner's reviewed map. Keep session state, generated bundles, credentials and test installations local.

## Verification workflow

1. Reproduce the suspected failure using a small counterexample. Write it as an application writes it, not only as the shortest call. Add a working neighbor and an unresolved case. Check the actual release implementation and relevant lint rules before adding logic.
2. Update the relevant pack, collector, evaluation and [shared witness](tests/decision-fixture.cjs). Describe new pack keys in the [pack reference](docs/pack-reference.md). Keep IDs unique. Exercise missing results, stable identities and evidence loss. Update the [coverage tables](docs/research/framework-inventory/README.md) and handoff together.
3. Use `npm run test:decisions` during development. Batch the full standard, framework and integration suites for the checkpoint. See [setup and commands](README.md#develop-locally). Rebuild before using generated files.
4. Review the actual changes and report residual uncertainty. Use parallel work for independent areas and share expensive builds. Consult a second reviewer for ambiguous decisions. Verify claims against primary sources (check upstream GitHub permalinks live via `gh api` before pushing packs).
5. **Document every meaningful update** in [CHANGELOG.md](CHANGELOG.md) (`[Unreleased]`) and [AGENT-CONTINUITY.md](docs/AGENT-CONTINUITY.md) (plus your own untracked session notes, if you keep any) before finishing. Keep public docs free of internal phase labels (such as "V1"/"V2") and hardcoded pack counts or version tags that go stale; link to `code-assist-packs` and `src/registry.ts` instead.
6. Stage only intended files. Preserve concurrent work. Change the visibility of this repository only when the owner authorizes it. Push only when requested. Marketplace publication, a change of license and real application testing require separate authorization.
