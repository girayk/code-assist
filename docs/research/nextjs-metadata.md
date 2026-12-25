# Next.js metadata — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The App Router metadata API is available through static `metadata` or `generateMetadata` exports in layouts/pages. The pinned [Metadata API reference](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/04-functions/generate-metadata.mdx) says these exports are Server Component only and both must not be exported from the same segment. File-based metadata conventions are separately listed in [project structure](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/02-project-structure.mdx).

Candidate rule: same statically resolved segment exports both named forms. Client component export, inherited metadata, and segment merging require context; do not infer missing SEO metadata as an error. Fixtures: static metadata only (valid); generateMetadata only (valid); both same segment (candidate invalid); dynamic re-export (indeterminate). Docs reviewed; no negative test inspected or run.
