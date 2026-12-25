# Next.js Route Handlers — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The pinned [`route` reference](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/route.mdx) defines `route.ts/js` handlers using Web Request/Response APIs and supported named methods GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS. A route file cannot coexist with `page` at the same route segment. The latter is an explicit routing constraint in the reference.

Fixture proposals: GET export returning Response (valid); unsupported named method (not a handler); same-segment `page.tsx` and `route.ts` (candidate invalid); route hidden behind generated alias (indeterminate). Determine effective app root and extensions. Upstream tests were not executed.

## NEXT-HANDLER-001 — Return a response

A normally completed handler must yield a Response or NextResponse. [Runtime check](https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/server/route-modules/app-route/module.ts#L504-L520) · [request test](https://github.com/vercel/next.js/blob/v16.5.2/test/e2e/app-dir/app-routes/app-custom-routes.test.ts#L725-L758). Reject a proven fallthrough or plain object return. A framework redirect that throws does not fall through. An unsupported request receiving 405 is a different outcome.
