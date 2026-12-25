# Next.js streaming and Suspense — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The pinned [Fetching Data guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/06-fetching-data.mdx) describes streaming async Server Components with Suspense and route `loading` boundaries. Streaming is an available rendering strategy, not universally required. The cache guide explains that uncached request-time data can be streamed when placed behind Suspense ([Caching](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/08-caching.mdx)).

Candidate fixtures: slow async child under Suspense (valid); route loading file (valid); no Suspense for fully static page (not a violation); async work hidden in helper (indeterminate). No negative rejection test reviewed or run.

## Additional release evidence

**Boundary fixture.** [Runtime params](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/08-caching.mdx#L500-L526) read at layout level differ from deferred reads in a child under Suspense. Resolve which params were provided at build time and the boundary enclosing the actual read. A fallback nested below a completed await cannot cover that earlier read.
