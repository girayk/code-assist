# Next.js images — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The pinned [Image component reference](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/02-components/image.mdx) documents `next/image`, required `src` and sizing/loading behavior. Remote sources require configuration when using the built-in optimizer; the [remote patterns reference](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/05-config/01-next-config-js/images.mdx) defines allowed remote patterns. Ordinary `<img>` remains possible; optimization benefits are not obligations.

Static analysis can check literal remote source against statically resolved patterns, but cannot predict computed URLs or custom loaders. Candidate fixtures: local static import (valid); remote URL allowed by pattern (valid); remote URL with no matching pattern under default optimizer (candidate failure); custom loader or dynamic source (indeterminate). No negative test inspected or run.

## Additional release evidence

**NEXT-IMAGE-001.** The [size contract](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/02-components/image.mdx#L104-L118) requires both dimensions except for static imports and fill. Inspect [resolved props](https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/shared/lib/get-img-props.ts#L464-L524) including spreads. A remote string with neither dimensions nor fill is a negative fixture. Preserve inferred static import dimensions.
