# Next.js layouts — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The pinned [`layout` reference](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/layout.mdx) defines segment layouts, nesting and the root layout. A root layout defines `<html>` and `<body>`; layouts wrap their segment descendants. The reference documents multiple root layouts when the top-level root layout is omitted and route groups partition roots.

Treat root markup as a requirement only for an identified root layout. Nested layouts need not independently provide document tags. A static analyzer can locate layout files and JSX tags, but cannot prove returned JSX through arbitrary helpers or conditional branches. Candidate fixtures: root layout with both tags (valid); nested layout without them (valid); root layout omitting either tag (candidate); helper-returned tags (indeterminate). Upstream tests were not executed.

## NEXT-LAYOUT-001 — Root markup

The [development fixture](https://github.com/vercel/next.js/blob/v16.5.2/test/development/app-dir/missing-required-html-tags/index.test.ts#L10-L66) checks the error for missing document tags. Check each actual root separately, including a root beneath a route group. Report missing tags only when all relevant render paths are understood.
