# Next.js caching and Cache Components — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The pinned [Caching guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/08-caching.mdx) explicitly scopes itself to Cache Components when `cacheComponents: true`; without it, the previous caching model applies. It documents `use cache` for async functions/components and cache keys based on arguments and captured values. The guide notes that `cacheLife` is recommended, while an implicit default profile exists; recommendation is not a V1 requirement.

Never apply one model across both configurations. Read only tracked Next config, not environment secrets; unresolved config or wrapper behavior is indeterminate. Fixtures: directive with Cache Components enabled (valid); no directive but dynamic uncached fetch (valid); assuming `cacheLife` mandatory (not a violation); unresolved imported cache function (indeterminate). No negative test inspected or run.

## Additional release evidence

**NEXT-CACHE-001.** [Cached functions and components](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/01-directives/use-cache.mdx#L42-L62) must be async. Check actual directive scope and feature configuration. Keep an ordinary synchronous helper outside the cache boundary valid.
