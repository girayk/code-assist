# Next.js revalidation and ISR — research

Reviewed 2026-12-17 · v16.5.2 · Research only

Time-based and on-demand revalidation APIs depend on the cache model in use. The [Cache Components guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/08-caching.mdx) directs to the pinned [Revalidating guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/09-revalidating.mdx) and `cacheLife`/`revalidateTag` APIs. Do not require ISR or a particular interval: freshness and cache policy are application choices.

Potential static checks must resolve directive/config and literal arguments. Candidate fixtures: explicit cache lifetime (valid); on-demand invalidation in server action (valid); omitted revalidation for uncached data (not a defect); dynamic tag/path alias (indeterminate). No rejection test inspected; tests not run.

## Additional release evidence

**NEXT-ISR-001.** [updateTag](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/09-revalidating.mdx#L119-L165) requires a Server Action. A Route Handler can use revalidateTag with appropriate semantics instead. Inspect the [runtime guard](https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/server/web/spec-extension/revalidate.ts#L55-L80). An indirect helper needs a resolved invocation context.
