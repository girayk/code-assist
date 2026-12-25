# Next.js rewrites — research

Reviewed 2026-12-17 · v16.5.2 · Research only

## NEXT-REWRITE-001 — Configuration validation

A rewrite needs a source string beginning with / and a destination. Compare a missing destination with a literal mapping from /hello to /another. Preserve valid external destinations and consider phased rewrites separately.

[Official rewrites reference](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/05-config/01-next-config-js/rewrites.mdx) · [Validator](https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/lib/load-custom-routes.ts#L285-L326) · [Build regression](https://github.com/vercel/next.js/blob/v16.5.2/test/e2e/invalid-custom-routes/invalid-custom-routes.test.ts#L211-L300)

Resolve the effective rewrites configuration for one application. Analyze statically known entries without executing configuration functions. Unknown spreads or generated rules remain indeterminate. Report the offending field and route index. An optional configuration hook can be absent. Upstream tests were read, not run.
