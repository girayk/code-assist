# Next.js Server Actions — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The pinned [Mutating Data guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/07-mutating-data.mdx) documents Server Functions, including `'use server'` at module or function scope and invocation from forms or client components. A client-importable action module must mark exported functions appropriately; server actions are network-callable entry points and authorization remains application responsibility.

Only report statically established directive/export mismatches under the documented contract. Do not infer security vulnerability merely from an action declaration. Fixtures: module-level directive with exported async function (valid); client component imports unmarked server helper as action (candidate invalid); aliased barrel export (indeterminate). Upstream tests were not executed.

## NEXT-ACTION-001 — Runtime exports

The [build regression](https://github.com/vercel/next.js/blob/v16.5.2/test/e2e/app-dir/actions/app-action.test.ts#L1005-L1030) verifies the async export restriction. The [runtime validator](https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/build/webpack/loaders/next-flight-loader/action-validate.ts) tests function identity only. Exclude erased type exports and resolve wrappers before rejecting. Move a non-action value to a separate module.
