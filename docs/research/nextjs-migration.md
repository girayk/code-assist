# Next.js migration — research

Reviewed 2026-12-17 · v16.5.2 · Research only

Migration guidance is version-specific. The pinned [Middleware-to-Proxy migration note](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/middleware.mdx) marks the old convention deprecated and renamed. Deprecation alone is not a runtime rejection and must not be reported as a hard V1 failure absent an explicit prohibition.

Pin installed framework version before applying migration rules. Candidate fixtures: `proxy.ts` current name (valid); `middleware.ts` legacy/deprecated (informational); mixed versions across workspace (resolve per package). No migration tests inspected/run.

## Version-specific evidence

**NEXT-MIG-001.** The [v16 support table](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/02-guides/upgrading/version-16.mdx#L93-L105) gives minimum Node 20.9.0 and TypeScript 5.1.0 when using TypeScript. Check resolved versions for the active project. Do not reject a permissive version range as if it proved an installed version.
