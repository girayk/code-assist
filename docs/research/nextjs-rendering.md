# Next.js rendering — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The App Router rendering model combines Server Components, prerendering, request-time rendering and streaming; exact behavior depends on dynamic inputs, cache directives, configuration and Suspense boundaries. See pinned [Server and Client Components](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/05-server-and-client-components.mdx), [Caching](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/08-caching.mdx), and [Fetching Data](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/06-fetching-data.mdx).

Rendering choices are generally supported alternatives, not requirements. A static analyzer cannot infer all dynamic API use, remote data, runtime values, or deploy settings. Candidate fixtures: static literal component (prerender candidate); request API within uncached boundary (dynamic candidate); opaque helper access (indeterminate). No rendering rejection test inspected; tests not run.

## Additional release evidence

**NEXT-RENDER-001.** [generateStaticParams](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/04-functions/generate-static-params.mdx#L300-L315) must return an array. With Cache Components enabled, a dynamic route defining this function needs at least one parameter object. An empty array is supported in other configurations, subject to additional segment constraints. Never invoke application code to infer its result.
