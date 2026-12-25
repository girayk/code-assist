# Documentation

Welcome to the `code-assist` documentation. Start with the [root README](../README.md) for a quick overview, or jump into a topic below.

## Core guides

| Document | What it covers |
| --- | --- |
| [Engine guide](../engine.md) | Plain-English walkthrough of how an edit is analyzed, compared, and allowed or blocked |
| [Claude Code plugin guide](../plugins/claude/README.md) | Installing, enabling, and using the Claude Code plugin |
| [Roadmap](../ROADMAP.md) | Planned packs, readers vs. standards, engine features, and multi-agent adapters |
| [Changelog](../CHANGELOG.md) | Version history and notable changes |
| [Contributing](../CONTRIBUTING.md) | Core invariants, pack layout, local verification, and PR workflow |
| [Pack reference](pack-reference.md) | Every key of `pack.json`, its limits, and when a check is `pass`, `violation`, `unknown` or `inapplicable` |
| [Best practices schema](best-practices-schema.md) | The `bestPractices` fields, what each severity means, and how guides are rendered |
| [Releasing](RELEASING.md) | Release order and commands for the engine, the plugin and the packs |
| [Design decisions](DESIGN.md) | Dated log of approved architectural decisions |
| [Agent instructions](../AGENTS.md) | Repository rules and verification workflow for coding agents |
| [Agent continuity & playbook](AGENT-CONTINUITY.md) | Living architecture guide, known pitfalls, current state, and session closeout checklist |

## Specifications

| Document | Status | What it covers |
| --- | --- | --- |
| [External pack registry](specs/external-pack-registry.md) | Implemented | The `code-assist-packs` layout, `index.json`, signatures and digests, cache, and lazy `sync` |
| [Project map & standards](specs/project-map-and-standards.md) | Implemented (opt-in) | `code-assist:analyze`, incremental `map.jsonl`, `policy.json`, reuse hints, vocabulary, AIP-style naming, and repository ownership |
| [Engine data flow](specs/engine-data-flow.md) | Reference draft | Target data-flow architecture and language adapter contract |

## Evidence & research

The `research/` directory contains the upstream evidence, pack schema contract, and per-release review tables referenced by the automated decision tests:

- [Pack contract](research/pack-contract.md) — How the engine evaluates each pack operation, and why.
- [Research index](research/README.md) — All NestJS notes. [Next.js index](research/nextjs-index.md) — All Next.js notes.
- [Decision review](research/decision-review.md) — Summary of blocking vs. advisory dispositions across the baseline rules.
- [Framework feature inventory](research/framework-inventory/README.md) — Coverage tables across the documented baseline features.
- [NestJS 12.6.3 release review](research/nest-12.6.3.md) — Per-rule evidence pins for NestJS 12.6.3.
- [Next.js release review](research/next-release-review.md) — Per-rule evidence matrix for Next.js 15.5.26 and 16.3.5.
- [Engine review](research/engine-review.md) and [reuse and novelty](research/reuse-and-novelty.md) — Known boundaries, mutation tracking, and reuse detection limits.
