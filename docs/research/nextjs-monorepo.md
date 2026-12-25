# Next.js monorepos — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The pinned [Turbopack config reference](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/05-config/01-next-config-js/turbopack.mdx) documents root/workspace resolution for monorepos. Each app may have its own config and router roots; repository-wide file scans can incorrectly combine independent applications.

Determine workspace package and app root before route checks. Fixtures: two workspace apps with separate `app` trees (independent); shared package imported by both (not a route root by itself); symlinked/generated roots (indeterminate). No test inspected/run.

## Version-specific evidence

[Output tracing](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/05-config/01-next-config-js/output.mdx#L98-L118) defaults to the project directory. Check outputFileTracingRoot separately from the Turbopack root. A shared dependency outside an app is not itself an error. Never scan outside the authorized project to follow an unresolved target.
