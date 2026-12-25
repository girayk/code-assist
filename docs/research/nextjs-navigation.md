# Next.js navigation — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The pinned [Link component reference](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/02-components/link.mdx) documents client-side navigation, prefetching and href behavior; [Pages Router linking guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/02-pages/03-building-your-application/01-routing/03-linking-and-navigating.mdx) describes router-specific behavior. Native anchors remain valid for external links and deliberate full navigations. Prefetching is not a correctness requirement.

Do not report use of `<a>` or disabled prefetch as a framework error. Candidate fixtures: internal Link (valid); external anchor (valid); dynamic href expression (indeterminate for route resolution). No negative test reviewed or run.

## Additional release evidence

**NEXT-LINK-001.** A [Link](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/02-components/link.mdx#L58-L81) requires href. Accept URL objects as well as strings. An unresolved props spread can supply href. Never infer an invalid destination solely from the absence of a local page.
