# Next.js scripts — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The pinned [Script Component reference](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/02-components/script.mdx) and [scripts guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/02-guides/scripts.mdx) document `next/script` and strategies including `beforeInteractive`, `afterInteractive` (default), `lazyOnload`, and `worker` where supported. Strategy is a timing choice; examples and recommendations do not create universal obligations.

A static checker can validate literal strategy names if type/build evidence establishes invalidity. Candidate fixtures: default strategy (valid); valid explicit strategy (valid); arbitrary computed strategy (indeterminate). No rejection test inspected or run.

## Additional release evidence

**NEXT-SCRIPT-001.** [beforeInteractive placement](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/02-components/script.mdx#L72-L84) depends on the router. Trace usage to an App root layout or the Pages custom Document. An ordinary page-only placement fails this requirement. A component reused from an unknown parent stays indeterminate.
