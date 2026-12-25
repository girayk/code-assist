# Engine boundaries from NestJS and Next.js

2026-12-17 · Design input only · [V1 decisions](../DESIGN.md) · [NestJS research](README.md) · [Next.js research](nextjs-index.md)

This comparison uses the existing NestJS core v12.7.2 and Next.js v16.5.2 reviews. The independent Nest TypeORM integration was reviewed at 12.0.3. These are evidence snapshots. Select evidence by the version resolved for each consumer. No new upstream verification or tests were performed.

## What the engine supplies and what a pack decides

| Case | Reusable input from the engine | Interpretation owned by the pack |
| --- | --- | --- |
| [NEXT-APP-001](nextjs-app-router.md) and [workspace boundaries](nextjs-monorepo.md) | Project-relative paths, directories, package ownership and static configuration facts | Select active roots and extensions. Prove a page and handler compete in one segment. Equal normalized URLs alone are insufficient. |
| [NEST-GUARD-001 and 002](nestjs-guards.md) | Import origins, aliases, decorator and call arguments, receiver identity, static and inherited instance members | A class can pass the decorator check yet fail direct global registration when only its instances expose the required method. |
| [Client boundaries](nextjs-server-client-components.md) | Directive prologues, imports, re-exports and unresolved edges | Interpret client boundaries and composition. A component name alone proves nothing. |
| [NEST-DI-002](nestjs-core.md) and [testing overrides](nestjs-testing.md) | Declarations, references, call chains and ordering where provable | Build separate effective registrations for production and each test setup. Reuse the same scoped lookup rule with the appropriate registrations. |
| [NEST-TYPEORM-001](nestjs-ext-typeorm.md) | Independently resolved package identities, object fields, call and declaration locations | The integration interprets repository token generation. A dynamic schema may hide the name. No repository layout follows from this check. |

These are capability candidates. Add a capability only when a concrete rule and test require it. A generic import graph cannot by itself establish route ownership or dependency injection visibility.

See the [fixed conversion contract proposal](pack-conversion.md) for a narrower division of work between pack transformations and engine checks.

## Proposed evaluation contract

1. The host builds immutable before and proposed project views. Apply edits, additions, deletions and moves in memory. Respect project boundaries and exclusions in both views. Never execute project configuration. Track unresolved inputs and their causes.
2. Resolve dependencies per consuming workspace. Pass scoped facts with source locations to matching versioned packs. One shared file can have several consumers. Keep their interpretations separate. A manifest range alone cannot select release evidence.
3. Packs derive their own structures using pure functions over supplied data. Keep framework paths, API names, registration semantics, rule evidence and correction text in packs. A pack can supply an identity for the subject of a finding and related locations. The engine need not understand that subject. Pack isolation still needs a concrete design.
4. Distinguish a proven violation, a verified pass, an inapplicable rule and insufficient evidence. Include the missing fact for the last case. Keep operational failures separate. A failed required check stops the change. An unsupported dependency is a coverage gap. The policy for unresolved semantics remains open.
5. Compare findings across both views within the same consumer and evaluation context. Try canonical rule identity plus pack-provided subject identity. Use line numbers for display only. Test collisions, moves and repeated identical calls before adopting this strategy. An unresolved baseline cannot prove novelty. Report a single finding with related locations, source and correction when two reviews describe the same violation.

Start with complete scoped evaluation as a correctness reference. Later compare incremental results against it. A changed configuration, deleted export or new sibling file can change the meaning of untouched code. The derived view does not authorize writes to the reviewed project map or require a persistent index.

## Proposed feasibility checks

Use synthetic applications with pinned versions and exact expected diagnostics. These cases are proposals, not an approved plan.

| Stage | Change | Expected observation |
| --- | --- | --- |
| One Next.js app | Add an active route handler beside an existing active page | One new NEXT-APP-001 with both locations, evidence and a correction. Removing the handler clears the conflict. |
| Same app | Edit an unrelated file with an existing conflict | No new violation. An unresolved active extension list must surface uncertainty when it affects ownership. |
| Add NestJS | Compare a valid guard class in a decorator with the same class passed directly to global registration, with only an instance method | Only direct registration fails. A valid instance passes. An opaque factory result is indeterminate. |
| Both apps in one workspace | Change a shared export used by both, then change an application-local file | Re-evaluate each affected consumer independently. No route pairing across applications or leakage of framework diagnostics. |
| Optional integration | Compare a named schema, an unnamed schema without a target and a dynamic factory in token generation | Pass, violation and indeterminate respectively, only under the applicable integration. |

The second pack may reveal missing generic inputs. Require a consuming test for each addition. If adding it requires framework branches in the host, revisit the boundary. Defer parser selection, pack execution isolation, hook coverage and duplicate implementation detection to separate evaluations.
