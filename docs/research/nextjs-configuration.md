# Next.js configuration — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The pinned [Next config reference](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/05-config/01-next-config-js/index.mdx) documents `next.config.*` as the project configuration entry and enumerates supported options. Option behavior can vary by version, router and build mode. Never infer invalidity from an unknown third-party key; plugins may extend configuration.

Fixtures: supported literal option (valid); documented wrong value type (candidate type/build error); function-generated value (indeterminate absent evaluation). Do not read `.env` or ignored config. No test inspected or run.

## Version-specific evidence

For each application, trace config through literal spreads and wrappers before checking [custom route validation](https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/lib/load-custom-routes.ts#L285-L326). Keep unknown return values unresolved. Never import the user configuration into the analyzer.
