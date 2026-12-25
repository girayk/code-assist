# Compatibility at 3b5264e

2026-12-17 · [Inventory](README.md) · 34 passing pilot tests before extension

The starting point has three executable sections. Inventory match kinds are research vocabulary. No runtime operation should be selected by an inventory key. The figures below count descriptions, not prohibitions. The baseline includes narrowly observable facts even if a feature shares its source with another feature.

| Independent inventory | Findings can refer to | Other partial evidence | Remaining descriptions |
| --- | --- | --- | ---: |
| NestJS (38) | module, injectable, provider, injection, controller, filter | globalModule, dependencyCycle (alias path only), route, applicationContext, httpAdapter (entry only), runtimeCompatibility (binding only) | 26 |
| Next.js (39) | page, routeHandler | workspace, configuration, appSegment, fetch, runtimeCompatibility | 32 |
| Integrations (19) | None | None | 19 |

By this deliberately broad definition, 19 of 96 descriptions contribute some evidence, including 8 touched by 6 rules. None is certified complete. The first bottleneck is generic symbol provenance and value projection. Of 57 Nest and integration descriptions, 14 explicitly select method calls and 11 select bindings. Other selectors also use origins. A function called by a local alias needs its external origin, while a runtime key needs its evaluated value. The second bottleneck is route context. Of 39 Next descriptions, 6 select file stems, 5 named exports, 4 configuration fields, 3 prologues and 3 path segments. A path stem alone cannot prove an export contract.

## Verification criteria

1. Check all 96 records against the source, match, extract, scope and boundary fields. Keep the three assessments separate and require exact key equality. Preserve scope and release limits in each.
2. Count a runtime observation only if a synthetic subject reaches the deployed converter. Check false matches using type erasure, unrelated receivers, inactive roots and unsupported versions. A catalog entry without an observed result stays pending.
3. Reserve enforcement for proven obligations. Verify each new predicate with both accepting and rejecting cases and retain gaps for unresolved evidence. Keep framework names, method names, locations and correction text in pack data.
4. Use fresh processes, a clean build, CLI validation and isolated hook runs as regression checks. No application inputs or upstream test execution are required to classify the inventory.
