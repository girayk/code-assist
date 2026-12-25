# Next.js data fetching — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The pinned [Fetching Data guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/06-fetching-data.mdx) allows async I/O in Server Components, including `fetch` and database/ORM calls. Its v16 text states identical fetches in a React tree are memoized by default, while fetch results are not cached by default; `use cache` opts into caching, and Suspense can stream uncached work.

Do not enforce a fetch strategy as universally required. Determine router, Cache Components setting, explicit cache options and request context. Candidate fixtures: awaited fetch in server page (valid); fetch inside client component (different API/runtime boundary); imported fetch wrapper with hidden options (indeterminate). Documentation reviewed; tests not inspected or run.

## Additional release evidence

**NEXT-FETCH-001.** The [fetch options guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/04-functions/fetch.mdx#L70-L79) explicitly disallows conflicting settings such as a positive revalidation interval with no-store. Both values are ignored. Report the conflicting pair together only for the framework fetch implementation, with no assumption about the desired cache policy.
