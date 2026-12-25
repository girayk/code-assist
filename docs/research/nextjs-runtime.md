# Next.js Node and Edge runtimes — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The pinned [Edge Runtime reference](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/07-edge.mdx) describes API/runtime limitations; segment configuration documents runtime selection. Node.js remains the default documented runtime. Runtime support is entry-specific and deployment-dependent.

Only flag a statically obvious unsupported Node builtin under a resolved Edge target. Do not require Edge or assume a file's runtime from its directory. Fixtures: Node target importing `fs` (valid); Edge target importing `fs` (candidate invalid); runtime inherited from unresolved config (indeterminate). Docs reviewed; no negative test inspected/run.

## Version-specific evidence

**NEXT-RUNTIME-001.** The [Edge restrictions](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/07-edge.mdx#L146-L165) exclude native Node filesystem access. Trace runtime-reachable dependencies. A type-only import or separate Node entry does not establish an Edge runtime call.
