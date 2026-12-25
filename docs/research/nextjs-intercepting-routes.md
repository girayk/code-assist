# Next.js intercepting routes — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The pinned [Intercepting Routes reference](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/intercepting-routes.mdx) defines relative interception markers `(..)`, `(...)`, `(.)`, and `(..)(..)` for navigating across segment levels. It describes intercepted soft navigation and direct/hard navigation behavior. These markers are route structure, not literal URL segments.

Do not require interception or modal patterns. Resolve route-segment depth excluding slots and route groups before interpreting relative markers; a simple string count can misclassify them. Fixtures: `(.)photo/[id]` sibling interception (candidate valid); `(..)photo` parent interception (candidate valid); marker in a Pages Router path (not App Router semantics); alias-generated tree (indeterminate). Upstream tests were not executed.

## NEXT-INTERCEPT-001 — Traversal above the root

The [segment checks](https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/shared/lib/router/utils/interception-routes.ts#L155-L210) and [negative tests](https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/shared/lib/router/utils/interception-routes.test.ts#L67-L79) reject (..) at the root and (..)(..) with fewer than two parent levels. Use (.) for same-level interception. Count route segments after normalization.
