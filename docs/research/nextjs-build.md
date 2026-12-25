# Next.js builds — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The release documents both Turbopack and Webpack configuration: [Turbopack](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/05-config/01-next-config-js/turbopack.mdx) and [Webpack](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/05-config/01-next-config-js/webpack.mdx). Build selection/options are configurable; no rule should mandate one bundler. `output: 'standalone'` is separately documented for deployment packaging ([output config](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/05-config/01-next-config-js/output.mdx)).

A static analyzer cannot establish successful compilation. Candidate fixtures: explicit supported bundler option (valid); config syntax error (parser-level); plugin-mutated config (indeterminate). No build tests run; no rejection test inspected.

## Version-specific evidence

**NEXT-BUILD-001.** The [v16 build guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/02-guides/upgrading/version-16.mdx#L125-L140) describes the failure when a default build encounters custom Webpack configuration without a corresponding Turbopack setup. Distinguish explicit --webpack and --turbopack choices. Prefer preserving the existing build behavior. An unknown wrapper can inject configuration.
