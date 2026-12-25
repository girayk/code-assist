# Next.js fonts — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The pinned [Font Optimization guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/02-components/font.mdx) documents `next/font` for local and Google fonts. It is an optimization facility, not a requirement; system fonts and other loading methods remain valid. Google font fetching occurs at build time as documented.

Do not require `next/font` or inspect font secrets. Candidate fixtures: local font path passed to `next/font/local` (valid); nonexistent literal local file (filesystem candidate); runtime-computed path (indeterminate). No framework-rejection test reviewed or run.

## Additional release evidence

**NEXT-FONT-001.** The [local font reference](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/02-components/font.mdx#L99-L111) requires src. Resolve relative paths from the calling file. Accept a path or supported array, reject a proven missing property. Do not apply this check to Google font imports.
