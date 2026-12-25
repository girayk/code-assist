# Next.js headers — research

Reviewed 2026-12-17 · v16.5.2 · Research only

## NEXT-HEADER-001 — Configuration validation

Each header route needs a nonempty headers array with string keys and values. Reject an empty headers array inside a route. An empty list of routes is a different case.

[Official headers reference](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/05-config/01-next-config-js/headers.mdx) · [Validator](https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/lib/load-custom-routes.ts#L116-L142) · [Build regression](https://github.com/vercel/next.js/blob/v16.5.2/test/e2e/invalid-custom-routes/invalid-custom-routes.test.ts#L56-L72)

Resolve the effective headers configuration for one application. Analyze statically known entries without executing configuration functions. Unknown spreads or generated rules remain indeterminate. Report the offending field and route index. An optional configuration hook can be absent. Upstream tests were read, not run.
