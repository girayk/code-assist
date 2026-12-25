# Next.js special files — research

Reviewed 2026-12-17 · Next.js v16.5.2 (`48b4194`) · Research only

The official project-structure guide enumerates recognized files for each router: App Router files include `page`, `layout`, `loading`, `error`, `not-found`, and `route`; top-level conventions include `next.config`, `instrumentation`, `proxy`, `public`, and environment/configuration files. See [pinned project structure](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/02-project-structure.mdx).

These names identify framework conventions; many are optional. Presence or absence alone is not a defect. `pageExtensions` and root placement alter matching, and Pages Router conventions differ. Avoid prescribing optional loading, error, or not-found boundaries.

| Fixture | Expected result |
| --- | --- |
| `app/orders/page.tsx` | App page candidate |
| `app/orders/not-found.tsx` | Segment not-found boundary candidate |
| `app/orders/helper.tsx` | Not a route solely by its filename |
| `pages/custom.page.tsx` with custom extensions | Indeterminate until config resolution |

No restriction-level upstream test reviewed; tests not run. Enforce only a separately documented obligation or verified build rejection.

## NEXT-FILE-001 — Error boundary component type

The [pinned error file guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/error.mdx#L14-L36) explicitly requires a Client Component. For a resolved App Router error boundary implemented as a Server Component, move the implementation behind a valid client boundary. Accept a client entry, and resolve re-exports before reporting. Do not infer the same requirement for loading or not-found files.
