# Next.js internationalization — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The official [internationalization guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/02-guides/internationalization.mdx) describes locale routing with dynamic segments and middleware/proxy negotiation patterns. Locale routing is optional and may be implemented by libraries or deployment configuration.

Do not require a locale segment or infer supported locales from naming. Fixtures: `[lang]/layout.tsx` (valid pattern); single-language root page (valid); locale selection in external middleware (indeterminate). No negative test inspected/run.

## Version-specific evidence

The [configuration check](https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/server/config.ts#L723-L731) rejects built-in i18n configuration under static export. A locale path such as app/[lang] is a different mechanism. Keep the source-only rejection pending independent test or explicit guide evidence.
