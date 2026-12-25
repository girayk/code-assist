# Next.js dynamic routes — research

Reviewed 2026-12-17 · Next.js v16.5.2 (`48b4194`) · Research only

## Pages Router documented grammar

The official guide defines `[name]` as a dynamic segment, `[...name]` as catch-all, and `[[...name]]` as optional catch-all. It describes `useRouter().query` for Pages Router parameters and documents the optional catch-all root case ([pinned guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/02-pages/03-building-your-application/01-routing/02-dynamic-routes.mdx)).

For dynamic Pages Router pages rendered with `getStaticProps`, `getStaticPaths` must define paths to prerender ([pinned guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/02-pages/03-building-your-application/03-data-fetching/02-get-static-paths.mdx)). Apply this only when the same page exports `getStaticProps` and configuration is statically understood; runtime generation and fallback semantics affect coverage.

## Limits and fixtures

| Fixture | Expected result |
| --- | --- |
| `pages/blog/[slug].tsx` | Pattern `/blog/:slug` |
| `pages/shop/[...parts].tsx` | One-or-more trailing segments |
| `pages/shop/[[...parts]].tsx` | Zero-or-more trailing segments, root `/shop` included |
| Dynamic page with statically visible `getStaticProps` but no `getStaticPaths` | Candidate documented violation; confirm exports and aliases before reporting |
| `getStaticPaths` imported through unresolved helper | Indeterminate |

Do not flag sample names, parameter use, or dynamic rendering as errors. No negative upstream test was inspected or run; documentation is the evidence basis for the `getStaticPaths` obligation.

## Route sorter counterexamples

The [sorter](https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/shared/lib/router/utils/sorted-routes.ts#L75-L202) and its [negative tests](https://github.com/vercel/next.js/blob/v16.5.2/test/unit/page-route-sorter.test.ts#L70-L123) establish three further candidates when paths participate in the same sorter invocation.

- **NEXT-DYN-001.** Reject a catch-all followed by a further segment, such as /blog/[...id]/abc. Move the catch-all to the end.
- **NEXT-DYN-002.** Reject reusing the same parameter name along one path, including a catch-all. Give each parameter its own name.
- **NEXT-DYN-003.** Reject two names for the same dynamic node, such as /blog/[id] and /blog/[cid]. Report both owners and align the parameter names. Different application roots are separate.

These assertions were inspected separately from the Pages data-fetching requirement. They were not executed.
