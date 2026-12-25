# Next.js testing — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The official [Vitest guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/02-guides/testing/vitest.mdx) presents one supported testing integration; Next.js documentation also covers other tools. A guide's setup recommendations do not mandate a test runner or test presence.

Analyze only explicit framework incompatibilities with the configured runner. Fixtures: documented Vitest setup (valid); another supported runner (valid); custom transformer chain (indeterminate). Guide inspected; tests not run.

## Version-specific evidence

The [Vitest limitation](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/02-guides/testing/vitest.mdx#L5-L14) concerns async Server Components. A test of a synchronous child or an end-to-end test of the containing page is different. The guide does not establish an application build failure.
