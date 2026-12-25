# Next.js Pages API Routes — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The pinned [API Routes guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/02-pages/03-building-your-application/01-routing/07-api-routes.mdx) states files under `pages/api` map to `/api/*` and are server-side endpoints. It documents the default exported handler contract and request/response helpers. Pages API routes are distinct from App Router Route Handlers.

Do not require API routes for apps using another supported server interface. Candidate fixtures: `pages/api/hello.ts` default handler (valid); file elsewhere in `pages` (not an API route); mixed `app` and `pages/api` trees (analyze by router ownership); custom extensions/config not resolved (indeterminate). Documentation reviewed; no negative test inspected or run.
