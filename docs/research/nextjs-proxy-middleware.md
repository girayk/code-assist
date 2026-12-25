# Next.js Proxy and Middleware — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The [`proxy` convention](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/proxy.mdx) runs request logic before completion and can rewrite, redirect or alter headers. In v16.5.2, `middleware` is deprecated and renamed `proxy`; see the [migration note](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/middleware.mdx). This is a documented deprecation, not proof that old files fail builds. Matchers and runtime semantics require config parsing; no universal proxy requirement. Fixtures: root proxy with exported function (valid); legacy middleware (deprecated); arbitrary helper named middleware (not convention); dynamic matcher (indeterminate). No negative test reviewed or run.

## Version-specific evidence

**NEXT-PROXY-001.** The [entry contract](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/proxy.mdx#L55-L68) requires one handler, default or named proxy. Preserve the separate config export. **NEXT-PROXY-002.** A [runtime config export](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/proxy.mdx#L253-L260) in Proxy is rejected. Remove it from that entry point. Do not apply these rules to legacy middleware based only on naming.
