# Next.js deployment — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The pinned [self-hosting guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/02-guides/self-hosting.mdx) describes deployment behind a reverse proxy and cache behavior; output modes are documented in [`output`](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/05-config/01-next-config-js/output.mdx). Platform support, environment and adapter behavior affect outcomes.

Do not enforce a hosting provider or deployment topology. Fixture: standalone output plus matching server startup (valid); assumptions about remote platform config (indeterminate). No tests inspected/run.

## Version-specific evidence

The [standalone output guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/05-config/01-next-config-js/output.mdx#L47-L63) explains separate delivery of public and .next/static assets. A CDN can supply them. Their absence from a standalone directory alone does not prove broken deployment.
