# Next.js Server and Client Components — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The official [component guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/05-server-and-client-components.mdx) says App Router pages and layouts are Server Components by default. `'use client'` establishes a client boundary; props crossing that boundary must be serializable. Client Components can receive server-rendered UI as children/props through composition.

Do not flag browser API use from names alone or demand a directive in every file. Analyze directive prologue and imported module graph; re-exports, package boundaries, and conditional exports complicate certainty. Candidate fixtures: browser hook component with `'use client'` (valid); server-only function passed as ordinary prop (candidate invalid per serializability); React node child passed to client shell (valid documented composition); opaque imported value (indeterminate). No negative test inspected or run.
