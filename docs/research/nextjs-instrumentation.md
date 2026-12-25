# Next.js instrumentation — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The pinned [Instrumentation guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/02-guides/instrumentation.mdx) and [file convention](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/instrumentation.mdx) define root `instrumentation.ts` and exported `register()` lifecycle hook. Instrumentation is optional. Runtime-specific imports may require conditional logic.

Candidate checks: file exports `register` (valid); unused helper with similar filename (not convention); conditional runtime import (analyze cautiously). No test inspected/run.
