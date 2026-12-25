# Next.js App Router — research

Reviewed 2026-12-17 · Next.js v16.5.2 (`48b4194`) · Research only

## Evidence boundary

V1 enforcement requires an explicit official obligation or a framework rejection backed by an upstream test. This review records documented behavior; it does not turn organizational recommendations or conventions into errors. Sources are pinned to the release tag.

## App Router path normalization

App Router routes are discovered from the `app` directory. The v16.5.2 project structure guide enumerates segment files and says folders define route segments. Route groups in parentheses and parallel slots prefixed with `@` organize the tree without adding URL segments. Dynamic segments use bracket notation. The pinned implementation independently normalizes route paths by dropping group and parallel-slot segments and stripping terminal `page` or `route` ([source](https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/shared/lib/router/utils/app-paths.ts); [guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/02-project-structure.mdx)).

This is evidence for route mapping, not a prohibition on any folder arrangement. Multiple files can normalize to the same public pathname; determining whether that is invalid requires considering page/route ownership and the active build checks. The normalizer alone is not a negative test.

## NEXT-APP-001 — Page and route handler ownership

The [release guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/15-route-handlers.mdx#L160-L194) explicitly prohibits a page and a Route Handler at the same route. When both files are active in one segment, report both paths and move the handler to a distinct endpoint or remove the unintended owner. Keep uncertain cross-slot matches separate from a proven conflict.

## Deterministic analysis limits

A static analyzer can parse literal file paths and classify route-group, slot, and dynamic-segment syntax. It cannot infer runtime URL construction, rewrites, basePath, deployment routing, or whether competing route entries are actually included in one build without resolving configuration and workspace boundaries. Treat unresolved aliases and generated routes as indeterminate.

## Fixture proposals

| Fixture | Expected analysis |
| --- | --- |
| `app/(shop)/products/[id]/page.tsx` | Public pattern `/products/[id]`; group omitted |
| `app/@modal/(.)photo/[id]/page.tsx` | Slot and intercept marker preserved as routing structure, not literal URL components |
| Active `app/items/page.tsx` and `app/items/route.ts` | Reject under NEXT-APP-001 |
| `app/items/page.tsx` and `app/api/items/route.ts` | Accept distinct routes |
| Literal page path plus runtime rewrite | Indeterminate without resolved configuration |

## Test evidence

NEXT-APP-001 relies on the explicit documentation. The path normalizer alone does not establish rejection. No upstream tests were executed.
