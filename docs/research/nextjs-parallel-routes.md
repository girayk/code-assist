# Next.js parallel routes — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The pinned [Parallel Routes reference](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/parallel-routes.mdx) defines named `@slot` folders passed as props to the shared layout; slots do not add URL segments. It documents `default.js` as fallback for unmatched slots during hard navigation, because slot state cannot be recovered from the URL. This is a documented requirement for slot fallback handling, not a requirement to use slots or to define a slot for every layout.

Candidate fixtures: `app/@modal/default.tsx` (fallback present); slot with `default.tsx` absent (documented missing fallback); ordinary child route (not a slot); dynamically generated slot tree (indeterminate). Check only statically recognized `@` folders and account for custom extensions. Docs inspected; no negative test inspected or run.
