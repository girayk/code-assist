# Next.js Pages Router — research

Reviewed 2026-12-17 · Next.js v16.5.2 (`48b4194`) · Research only

## Scope and evidence

The release's official documentation labels Pages Router as a file-system router and distinguishes it from App Router. The project structure guide recognizes `pages` as a top-level routing directory. See [Pages Router overview](https://github.com/vercel/next.js/blob/v16.5.2/docs/02-pages/index.mdx) and [project structure](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/02-project-structure.mdx).

This establishes supported architecture, not a mandatory migration or a rule against using both routers. V1 should identify which router owns a file before applying router-specific checks. Runtime aliases and custom `pageExtensions` can alter discovery.

## Deterministic limits and fixture proposals

| Fixture | Expected result |
| --- | --- |
| `pages/about.tsx` | Pages Router route candidate `/about` |
| `app/about/page.tsx` alongside it | Do not assert conflict without matching v16.5.2 build rejection evidence |
| `pages/api/status.ts` | Pages API route candidate; analyze separately from UI page |
| Custom `pageExtensions` or generated route tree | Indeterminate until configuration/build inputs are resolved |

No negative upstream test was inspected for a restriction on Pages Router usage. Tests were not run; no V1 block follows from this overview.

## NEXT-PAGES-001 — Static path exports

The [release contract](https://github.com/vercel/next.js/blob/v16.5.2/docs/02-pages/03-building-your-application/03-data-fetching/02-get-static-paths.mdx#L97-L103) requires a standalone getStaticPaths export paired with getStaticProps. It cannot be combined with getServerSideProps. The [build checks](https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/build/utils.ts#L1119-L1149) distinguish a dynamic SSG page missing its paths from a non-dynamic page supplying them. Move the export to a dynamic page or remove it when using server rendering. An unresolved re-export is indeterminate. Apply the same check only once across this review and [dynamic routes](nextjs-dynamic-routes.md).
