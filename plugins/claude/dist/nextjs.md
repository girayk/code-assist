# nextjs 16.5.2

These checks apply to next 16.5.2. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include clientBoundary, serverAction, cache, link, image, script, font, streaming, revalidation, revalidateTagProfile, pagesRouterHook.

https://github.com/vercel/next.js/tree/v16.5.2/docs/01-app/03-api-reference/01-directives
https://github.com/vercel/next.js/tree/v16.5.2/docs/01-app/03-api-reference/02-components
https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/lib/redirect-status.ts#L3
https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/02-guides/upgrading/version-16.mdx#L93-L105
https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/02-guides/testing/vitest.mdx
https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/05-server-and-client-components.mdx#L12
https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/server/config.ts#L1396-L1410
https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/server/web/spec-extension/revalidate.ts#L55-L80
https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/server/config-shared.ts
https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/lib/turbopack-warning.ts
https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/server/web/spec-extension/revalidate.ts
https://github.com/vercel/next.js/blob/v16.5.2/errors/next-router-not-mounted.mdx
## NEXT-TEST-001

This Next.js experimental-test command does not support Vitest as its runner.
Run Vitest directly or select a supported runner for experimental-test.

https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/cli/next-test.ts#L76-L93
https://github.com/vercel/next.js/blob/v16.5.2/test/e2e/next-test/next-test.test.ts#L112-L161

## NEXT-MIG-001

Advisory only. This check cannot block a change.

The upgrade guide lists TypeScript 5.1.0 as the minimum. The installed checker warns about older versions.
Update the TypeScript dependency and lockfile.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/02-guides/upgrading/version-16.mdx#L93-L105

## NEXT-BUILD-001

The default build fails with custom Webpack and no Turbopack configuration.
Choose an explicit bundler flag or migrate the custom configuration.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/02-guides/upgrading/version-16.mdx#L125-L140

## NEXT-REVALIDATE-001

Advisory only. This check cannot block a change.

revalidateTag requires a cacheLife profile as its second argument in Next.js 16; the single-argument form is deprecated and produces a TypeScript error.
Pass a profile, for example revalidateTag('posts', 'max'), or call updateTag(tag) inside a Server Action when the write must be visible immediately.

https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/server/web/spec-extension/revalidate.ts#L41-L45

## NEXT-LINK-001

Link requires href.
Supply a string or URL object as href.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/02-components/link.mdx#L58-L81

## NEXT-IMAGE-001

Advisory only. This check cannot block a change.

A remote image needs both dimensions unless fill is enabled.
Supply the intrinsic width and height or use fill with an appropriate parent.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/02-components/image.mdx#L104-L118

## NEXT-FONT-001

A local font needs src.
Provide src as a relative path or an array of font descriptors.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/02-components/font.mdx#L99-L111

## NEXT-ROUTER-001

useRouter imported from next/router reads the Pages Router context and throws "NextRouter was not mounted" when an App Router page or layout renders it (only page and layout files under app/ are checked; a component under app/ can still be used by a pages/ route).
Import useRouter from next/navigation in App Router Client Components, or use next/compat/router for code shared with the pages directory during a migration.

https://github.com/vercel/next.js/blob/v16.5.2/errors/next-router-not-mounted.mdx#L9-L15

## NEXT-DYN-001

A catch-all must be the last segment.
Move the catch-all parameter to the end of the page route.

https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/shared/lib/router/utils/sorted-routes.ts#L75-L202
https://github.com/vercel/next.js/blob/v16.5.2/test/unit/page-route-sorter.test.ts#L70-L123

## NEXT-DYN-002

Each dynamic parameter name must be unique along a route.
Give the repeated parameter a different name.

https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/shared/lib/router/utils/sorted-routes.ts#L75-L202
https://github.com/vercel/next.js/blob/v16.5.2/test/unit/page-route-sorter.test.ts#L70-L123

## NEXT-DYN-003

Dynamic segments sharing a node must use the same parameter name.
Align the parameter names at the shared dynamic node.

https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/shared/lib/router/utils/sorted-routes.ts#L75-L202
https://github.com/vercel/next.js/blob/v16.5.2/test/unit/page-route-sorter.test.ts#L70-L123

## NEXT-GROUP-001

Different groups cannot publish the same page URL.
Change one public path or keep a single page.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/route-groups.mdx#L31

## NEXT-SLOT-001

A named slot that can be unmatched requires a default file.
Add a fallback in this named slot or cover the unmatched child route.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/parallel-routes.mdx#L92-L114

## NEXT-INTERCEPT-001

Interception cannot climb above the normalized route root.
Count public parent segments and choose a shallower marker.

https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/shared/lib/router/utils/interception-routes.ts#L155-L210
https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/shared/lib/router/utils/interception-routes.test.ts#L67-L79

## NEXT-INSTRUMENT-001

The Node.js server calls a truthy register export during instrumentation startup.
Export a register function or omit the optional hook.

https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/server/lib/router-utils/instrumentation-globals.external.ts#L156-L167

## NEXT-PROXY-001

A Proxy entry requires a default or named proxy function.
Export a default function or a named proxy handler.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/proxy.mdx#L55-L68

## NEXT-PROXY-002

Proxy does not support a runtime export.
Remove the runtime export from this Proxy file.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/proxy.mdx#L253-L260

## NEXT-EXPORT-API

Advisory only. This check cannot block a change.

Static output cannot serve Pages API routes.
Use a server deployment or move the API to a separate service.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/02-guides/static-exports.mdx#L284-L334

## NEXT-EXPORT-SSR

Static output cannot run getServerSideProps.
Choose static data generation or server deployment.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/02-guides/static-exports.mdx#L284-L334

## NEXT-RUNTIME-002

Cache Components does not support a runtime route segment export.
Remove the runtime export to use the default runtime with Cache Components.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/02-route-segment-config/runtime.mdx#L6-L25

## NEXT-LOADING-001

Advisory only. This check cannot block a change.

A numeric default export cannot render as the active segment's loading component.
Export a React component from the loading entry.

https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/server/app-render/create-component-tree.tsx#L444

## NEXT-WORKSPACE-001

A package cannot be both transpiled and externalized by the same application.
Remove the shared package name from one of transpilePackages or serverExternalPackages.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/05-config/01-next-config-js/transpilePackages.mdx#L29

## NEXT-CONFIG-001

A different input type is advisory only.

An explicit pageExtensions list must be a non-empty array of strings.
Supply a non-empty array of extension strings or remove pageExtensions.

https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/server/config.ts#L423-L441
https://github.com/vercel/next.js/blob/v16.5.2/test/production/page-extensions/page-extensions.test.ts#L23-L47

## NEXT-CONFIG-002

A different input type is advisory only.

An explicit build output directory must be a non-blank string.
Use a non-blank directory name or remove distDir.

https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/server/config.ts#L406-L419
https://github.com/vercel/next.js/blob/v16.5.2/test/e2e/dist-dir/dist-dir.test.ts#L30-L47

## NEXT-CONFIG-003

A non-empty basePath must start with a slash and must not end with one.
Use an empty string or a path such as /shop.

https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/server/config.ts#L755-L778

## NEXT-TARGET-001

A truthy legacy deployment target other than server is unsupported.
Remove target and select a supported output mode if needed.

https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/server/config.ts#L2363-L2367

## NEXT-EXPORT-001

Static output does not support Cache Components or Partial Prefetching.
Disable these options or deploy with a server.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/02-guides/static-exports.mdx#L284-L334

## NEXT-LOCALE-001

Built-in internationalized routing conflicts with static output.
Use explicit locale paths or a server deployment.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/02-guides/static-exports.mdx#L284-L334

## NEXT-HEADER-001

Each route must have a nonempty list of string key and value pairs.
Provide one or more string key and value pairs or remove the route.

https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/lib/load-custom-routes.ts#L111-L135
https://github.com/vercel/next.js/blob/v16.5.2/test/e2e/invalid-custom-routes/invalid-custom-routes.test.ts#L56-L72

## NEXT-REWRITE-001

Every rewrite needs a path source and a valid destination prefix.
Use a source starting with / and a destination starting with /, http:// or https://.

https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/lib/load-custom-routes.ts#L290-L313
https://github.com/vercel/next.js/blob/v16.5.2/test/e2e/invalid-custom-routes/invalid-custom-routes.test.ts#L211-L300

## NEXT-REDIRECT-001

Each redirect needs a boolean permanent or a supported numeric statusCode.
Set permanent to true or false, or supply a numeric redirect status from the supported set.

https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/lib/load-custom-routes.ts#L91-L108
https://github.com/vercel/next.js/blob/v16.5.2/test/e2e/invalid-custom-routes/invalid-custom-routes.test.ts#L101-L207

## NEXT-FILE-002

Advisory only. This check cannot block a change.

The global error entry replaces the root document and requires html and body.
Render html and body in the global error component.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/error.mdx#L163-L167

## NEXT-LAYOUT-001

Advisory only. This check cannot block a change.

Each root layout must define html and body.
Render html and body in this root layout.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/layout.mdx#L141-L147
https://github.com/vercel/next.js/blob/v16.5.2/test/development/app-dir/missing-required-html-tags/index.test.ts#L10-L66

## NEXT-SCRIPT-001

Advisory only. This check cannot block a change.

Early scripts belong in a root layout or the Pages document.
Move beforeInteractive to the root layout or Pages document, or choose an appropriate strategy.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/02-components/script.mdx#L72-L83

## NEXT-RSC-001

Client hooks and other client-only exports of react, react-dom, next/navigation and next/link cannot be imported in a Server Component.
Move the code that uses it to a Client Component and mark its boundary with use client.

https://github.com/vercel/next.js/blob/v16.5.2/errors/react-client-hook-in-server-component.mdx#L5-L23

## NEXT-FETCH-001

Advisory only. This check cannot block a change.

A server fetch cannot combine no-store with a positive revalidation interval.
Choose the intended caching policy and remove the conflicting option.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/04-functions/fetch.mdx#L70-L79

## NEXT-RENDER-001

Return an array of parameters for a dynamic route. Cache Components requires at least one parameter.
Return a parameter array with a valid example for the configured rendering mode.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/04-functions/generate-static-params.mdx#L303-L311

## NEXT-ISR-001

updateTag is restricted to Server Actions and cannot run in a Route Handler.
Move the update to a Server Action or use revalidateTag with an appropriate cache profile.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/09-revalidating.mdx#L119-L165

## NEXT-HANDLER-001

A normally completed Route Handler must yield a Response.
Return a Response or NextResponse from the handler.

https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/server/route-modules/app-route/module.ts#L504-L520
https://github.com/vercel/next.js/blob/v16.5.2/test/e2e/app-dir/app-routes/app-custom-routes.test.ts#L725-L758

## NEXT-RUNTIME-001

Native filesystem operations cannot run in an Edge route.
Move filesystem work into a Node.js entry or use a supported storage service.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/07-edge.mdx#L146-L165

## NEXT-FILE-001

An App Router error boundary must be a Client Component.
Put 'use client' at the top of the error file itself. A re-export or a wrapper around a Client Component from another file fails too.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/error.mdx#L21

## NEXT-CLIENT-001

Metadata exports belong to Server Components.
Keep metadata in the server entry and move client behavior into a child component.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/04-functions/generate-metadata.mdx#L110-L120

## NEXT-ACTION-001

Only async functions may be exported at runtime from a use server module.
Move non-action values out of the module and make action functions async.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/01-directives/use-server.mdx#L48
https://github.com/vercel/next.js/blob/v16.5.2/test/e2e/app-dir/actions/app-action.test.ts#L1005-L1030

## NEXT-CACHE-001

Cached functions and components must be async with Cache Components enabled.
Make the cached function async or remove the cache directive from its scope.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/01-directives/use-cache.mdx#L42-L62

## NEXT-PAGES-001

A page exporting getStaticPaths must export getStaticProps and cannot also export getServerSideProps.
Pair getStaticPaths with getStaticProps or remove getStaticPaths when rendering per request.

https://github.com/vercel/next.js/blob/v16.5.2/docs/02-pages/03-building-your-application/03-data-fetching/02-get-static-paths.mdx#L97-L103

## NEXT-META-001

A segment cannot export both static and generated metadata.
Keep one metadata export in this entry and move the other implementation to a helper module if needed.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/04-functions/generate-metadata.mdx#L111

## NEXT-APP-001

An active page and route handler cannot own the same route segment. Check the active app root and page extensions first.
Move the route handler to a distinct endpoint or remove the unintended owner.

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/15-route-handlers.mdx#L140-L171

## Best practices

Architectural and usage practices backed by official upstream documentation for next. Follow these before designing schemas, modules, or integrations.

### Core practices

#### NEXT-BP-001 — Keep Server Components the default and move 'use client' to leaf components

- **Severity:** should
- **When:** Deciding where a component renders: a route segment, a layout, or shared UI
- **Guidance:** Layouts and pages are Server Components by default, so they can query databases, call internal services, and keep secrets off the client. Add 'use client' only to the module that needs state, event handlers, lifecycle effects, or browser APIs (window, localStorage, navigator). The directive marks a boundary, not a single component: every module imported from a client file joins the client bundle. Keep the boundary as deep as possible so the rest of the tree still renders and streams on the server.
- **Avoid:** Putting 'use client' at the top of a layout or page so that one button becomes interactive
- **Prefer:** A leaf Client Component such as LikeButton that receives serialized props from its Server Component parent
- **Checklist:**
  - Find 'use client' in layouts and pages and push each boundary down to the interactive leaf
  - Keep data fetching, secret reads, and formatting in the Server Component parent
  - Pass only serializable props across the boundary
  - Pass Server Components into client files as children props instead of importing them

```tsx
// app/[id]/page.tsx — Server Component (no directive)
import { getPost } from '@/app/lib/posts'
import LikeButton from '@/app/ui/like-button'

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const post = await getPost(id)
  return (
    <main>
      <h1>{post.title}</h1>
      <LikeButton likes={post.likes} />
    </main>
  )
}

// app/ui/like-button.tsx
'use client'
import { useState } from 'react'
export default function LikeButton({ likes }: { likes: number }) {
  const [count, setCount] = useState(likes)
  return <button onClick={() => setCount(count + 1)}>{count}</button>
}
```

- **Source:** https://nextjs.org/docs/app/getting-started/server-and-client-components
- **Also:** https://nextjs.org/docs/app/api-reference/directives/use-client
- **Also:** https://nextjs.org/docs/app/guides/server-and-client-boundary

#### NEXT-BP-002 — Treat caching as opt-in: nothing is cached unless you ask for it

- **Severity:** should
- **When:** Reading data in a Server Component, Route Handler, or cached helper
- **Guidance:** In Next.js 16 `fetch` requests are not cached by default. Without Cache Components, cache a request with `{ cache: 'force-cache' }` or a positive `next.revalidate`, and cache non-fetch work with `unstable_cache`. With `cacheComponents: true`, put the `'use cache'` directive on the async function or component that produces the value and set a lifetime with `cacheLife`. Never assume a repeated fetch is deduplicated across requests: only the React render pass memoizes identical `fetch` calls.
- **Avoid:** Relying on implicit caching of `fetch`
- **Prefer:** Explicit `'use cache'` plus `cacheLife`/`cacheTag`, or `{ cache: 'force-cache' }` on the exact request
- **Checklist:**
  - Decide per data source whether it is cached, and declare it in code
  - Pair every `'use cache'` scope with `cacheLife` and a `cacheTag`
  - Remove `cache: 'no-store'` where a positive `next.revalidate` is also set
  - Remember Route Handlers get no fetch memoization

```ts
import { cacheLife, cacheTag } from 'next/cache'
import { db } from '@/lib/db'

export async function getProducts() {
  'use cache'
  cacheLife('hours')
  cacheTag('products')
  return db.query('SELECT * FROM products')
}
```

- **Source:** https://nextjs.org/docs/app/getting-started/caching
- **Also:** https://nextjs.org/docs/app/api-reference/functions/fetch
- **Also:** https://nextjs.org/docs/app/guides/caching-without-cache-components

#### NEXT-BP-003 — Authenticate and authorize inside every Server Action, Route Handler, and data call

- **Severity:** must
- **When:** Writing any Server Function, Route Handler, or data-access function that mutates or returns private data
- **Guidance:** A Server Function is reachable by direct POST to the page that uses it, and a Route Handler is a public HTTP endpoint. Rendering a form only for signed-in users is not a security boundary. Verify the session and the resource ownership inside the action or handler, derive identity from the session instead of trusting a client-supplied id, and shape return values to what the UI renders rather than returning raw rows.
- **Avoid:** Trusting that a form was only rendered for authenticated users, or accepting a full record from the client
- **Prefer:** `const session = await verifySession()` at the top of every action and handler, then an ownership query
- **Checklist:**
  - Call the session check before any database work in the action or handler
  - Take an id plus the user's change from the client, then re-read the row by owner id
  - Return a small DTO, not the database record
  - Require an elevated check for destructive operations

```ts
'use server'
import { auth } from '@/lib/auth'
import { db } from '@/lib/db'

export async function completeItem(itemId: string) {
  const session = await auth()
  if (!session?.user) throw new Error('Unauthorized')
  const item = await db.item.findFirst({
    where: { id: itemId, ownerId: session.user.id },
  })
  if (!item) return { ok: false }
  await db.item.update({ where: { id: item.id }, data: { completed: true } })
  return { ok: true }
}
```

- **Source:** https://nextjs.org/docs/app/guides/server-actions
- **Also:** https://nextjs.org/docs/app/guides/data-security
- **Also:** https://nextjs.org/docs/app/guides/authentication

#### NEXT-BP-004 — Await every request-time API: cookies, headers, draftMode, params, searchParams

- **Severity:** must
- **When:** Calling cookies(), headers(), draftMode(), or reading params and searchParams in a layout, page, route handler, or metadata file
- **Guidance:** Next.js 16 removed the synchronous compatibility layer introduced in 15. `cookies()`, `headers()`, and `draftMode()` return promises, and `params` and `searchParams` are promises in layouts, pages, route handlers, default files, and the image metadata files. Await them inside the component that needs the value, and run `next typegen` to get the global `PageProps`, `LayoutProps`, and `RouteContext` helpers instead of hand-written promise types.
- **Avoid:** `const { slug } = params` or `cookies().get('session')` without an await
- **Prefer:** `const { slug } = await params` and `const cookieStore = await cookies()`
- **Checklist:**
  - Type page props with the generated `PageProps<'/route'>` helper
  - Await `params` and `searchParams` before destructuring
  - Await `cookies()`, `headers()`, and `draftMode()` before calling methods on them
  - Do not await `params` at the top of a layout if the layout should prerender

```tsx
import { cookies } from 'next/headers'
import { Post } from '@/app/ui/post'

export default async function Page(props: PageProps<'/blog/[slug]'>) {
  const { slug } = await props.params
  const query = await props.searchParams
  const cookieStore = await cookies()
  const session = cookieStore.get('session')?.value
  return <Post slug={slug} query={query} session={session} />
}
```

- **Source:** https://nextjs.org/docs/app/guides/upgrading/version-16
- **Also:** https://nextjs.org/docs/app/api-reference/functions/cookies
- **Also:** https://nextjs.org/docs/app/api-reference/file-conventions/page

#### NEXT-BP-005 — Invalidate by tag with a cacheLife profile; never call revalidatePath to clear everything

- **Severity:** should
- **When:** Refreshing cached data after a mutation in a Server Action or Route Handler
- **Guidance:** `revalidateTag` and `updateTag` target the tags you attached with `cacheTag`, while `revalidatePath` invalidates every cached entry under a route and over-invalidates. In Next.js 16 `revalidateTag` requires a second argument, the cacheLife profile that sets how long stale content may be served while fresh content generates; the single-argument form is deprecated and is a TypeScript error. Use `updateTag` when the caller must see its own write immediately.
- **Avoid:** `revalidateTag('posts')` with one argument, or `revalidatePath('/')` after every mutation
- **Prefer:** `revalidateTag('posts', 'max')` for background refresh and `updateTag('posts')` for read-your-own-writes
- **Checklist:**
  - Tag every cached read with `cacheTag`
  - Pass a profile to `revalidateTag`, for example `'max'`
  - Use `updateTag` only inside Server Actions
  - Reserve `revalidatePath` for routes whose tags you cannot know

```ts
import { revalidateTag } from 'next/cache'
import { auth } from '@/lib/auth'
import { db } from '@/lib/db'

export async function publishArticle(articleId: string) {
  'use server'
  const session = await auth()
  if (!session?.user) throw new Error('Unauthorized')
  await db.article.update({
    where: { id: articleId, authorId: session.user.id },
    data: { draft: false },
  })
  revalidateTag(`article-${articleId}`, 'max')
}
```

- **Source:** https://nextjs.org/docs/app/getting-started/revalidating
- **Also:** https://nextjs.org/docs/app/api-reference/functions/revalidateTag
- **Also:** https://nextjs.org/docs/app/api-reference/functions/updateTag

#### NEXT-BP-006 — Wrap every uncached read and runtime API access in a Suspense boundary

- **Severity:** must
- **When:** A component reads cookies(), headers(), searchParams, params, or awaits an uncached fetch or database query
- **Guidance:** With Cache Components the build expects each route to produce a static shell. A runtime API access or uncached read with no Suspense boundary above it fails the build with a blocking route error and surfaces the same insight in the dev overlay. Wrap the component that performs the dynamic work, not its parent, so the fallback ships with the prerendered shell while the async work runs at request time.
- **Avoid:** Awaiting cookies(), searchParams, or an uncached fetch directly inside a layout or page without a boundary
- **Prefer:** A nested async component inside `<Suspense fallback={...}>` that owns the dynamic access
- **Checklist:**
  - Locate the component that performs the dynamic access
  - Wrap that component, not the whole page, in Suspense with a skeleton fallback
  - Keep `fallback={null}` for non-visual work only
  - Re-run the build and confirm no blocking route error is reported

```tsx
import { Suspense } from 'react'
import { cookies } from 'next/headers'

async function UserGreeting() {
  const theme = (await cookies()).get('theme')?.value ?? 'light'
  return <p>Your theme: {theme}</p>
}

export default function Page() {
  return (
    <>
      <h1>Dashboard</h1>
      <Suspense fallback={<p>Loading...</p>}>
        <UserGreeting />
      </Suspense>
    </>
  )
}
```

- **Source:** https://nextjs.org/docs/app/getting-started/caching
- **Also:** https://nextjs.org/docs/app/guides/streaming
- **Also:** https://nextjs.org/docs/app/api-reference/file-conventions/loading

#### NEXT-BP-007 — Never mutate data, set cookies, or revalidate during render

- **Severity:** must
- **When:** A page, layout, or Client Component render body performs a write, logout, or cache invalidation
- **Guidance:** Next.js explicitly prevents setting cookies and triggering cache revalidation inside render methods: `revalidatePath`, `revalidateTag`, and `updateTag` throw a render-phase error, and a `cookies().set` outside a Server Action or Route Handler throws too. Keep render pure so a prerender, prefetch, or retry cannot repeat a mutation. Move every side effect into a Server Action invoked from a form or event handler.
- **Avoid:** A page that calls `cookieStore.delete('AUTH_TOKEN')` or `revalidatePath('/')` while rendering
- **Prefer:** A Server Action that performs the mutation and then redirects or revalidates
- **Checklist:**
  - Search pages and layouts for `revalidatePath`, `revalidateTag`, `updateTag`, and `cookies().set`
  - Move the call into a `'use server'` action or a Route Handler
  - Trigger the action from a form or an event handler
  - Revalidate before `redirect`, since `redirect` throws and ends execution

```tsx
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'

// BAD: mutation during render
export default async function Page({ searchParams }) {
  if ((await searchParams).logout) {
    const cookieStore = await cookies()
    cookieStore.delete('AUTH_TOKEN')
  }
  return <UserProfile />
}

// GOOD: mutation in a Server Action
async function logout() {
  'use server'
  const cookieStore = await cookies()
  cookieStore.delete('AUTH_TOKEN')
  redirect('/login')
}
```

- **Source:** https://nextjs.org/docs/app/guides/data-security
- **Also:** https://nextjs.org/docs/app/guides/server-actions
- **Also:** https://nextjs.org/docs/app/api-reference/functions/cookies

### Topic guides

Before working on a topic below, use Read on the corresponding topic guide next to this file:

#### app-router-and-layouts (`nextjs/app-router-and-layouts.md`)

- **NEXT-BP-008**: Render <html> and <body> in the root layout, and only there
- **NEXT-BP-009**: Use route groups to share layouts without adding a URL segment
- **NEXT-BP-010**: Give every parallel route slot a default.js
- **NEXT-BP-011**: Keep intercepting routes level with their target and never climb above the route root
- **NEXT-BP-012**: Name dynamic segments once per route and put the catch-all last
- **NEXT-BP-013**: Give an active segment exactly one owner: page.js or route.js
- **NEXT-BP-014**: Use template.js when a segment must remount on navigation
- **NEXT-BP-015**: Import navigation hooks from next/navigation in the App Router

#### server-vs-client (`nextjs/server-vs-client.md`)

- **NEXT-BP-016**: Pass only serializable props across the server/client boundary
- **NEXT-BP-017**: Keep secrets and non-public env reads on the server and guard them with server-only
- **NEXT-BP-018**: Fetch data in Server Components; use Route Handlers for browser-initiated requests
- **NEXT-BP-019**: Do not gate authorization in a layout or in a parent that also renders the route
- **NEXT-BP-020**: Render Client Components inside Server Components by passing them as children
- **NEXT-BP-021**: Keep browser APIs and effects out of the server render path
- **NEXT-BP-022**: Serialize server data into the client through one provider instead of many props

#### caching-and-revalidation (`nextjs/caching-and-revalidation.md`)

- **NEXT-BP-023**: Enable cacheComponents and partialPrefetching together, and say which one you chose
- **NEXT-BP-024**: Pair every 'use cache' scope with cacheLife and cacheTag
- **NEXT-BP-025**: Choose updateTag for read-your-own-writes and revalidateTag for background refresh
- **NEXT-BP-026**: Handle random values and timestamps explicitly instead of letting them block the prerender
- **NEXT-BP-027**: Pass runtime values into cached functions as arguments instead of reading cookies inside
- **NEXT-BP-028**: Use 'use cache: remote' plus a cache handler when several instances must share entries
- **NEXT-BP-029**: Without Cache Components, opt each fetch in and keep route revalidate statically analyzable
- **NEXT-BP-030**: Keep GET Route Handlers honest under Cache Components, and never call updateTag in one

#### server-actions-and-mutations (`nextjs/server-actions-and-mutations.md`)

- **NEXT-BP-031**: Treat every Server Action as an unauthenticated POST endpoint
- **NEXT-BP-032**: Return minimal serializable results from actions, never raw database records
- **NEXT-BP-033**: Do not try to parallelize Server Actions from the client
- **NEXT-BP-034**: Invalidate before you redirect inside an action
- **NEXT-BP-035**: Drive forms with useActionState so pending and error states come from the action result
- **NEXT-BP-036**: Define actions in a 'use server' module, not inside a Client Component
- **NEXT-BP-037**: Configure allowedOrigins, bodySizeLimit, and the action encryption key before deploying

#### auth-and-proxy-middleware (`nextjs/auth-and-proxy-middleware.md`)

- **NEXT-BP-038**: Rename middleware to proxy and expect the Node.js runtime
- **NEXT-BP-039**: Write matcher values as static constants and exclude static assets deliberately
- **NEXT-BP-040**: Use proxy only for optimistic cookie checks, never for database lookups
- **NEXT-BP-041**: Centralize session verification in a Data Access Layer wrapped with React cache
- **NEXT-BP-042**: Set session cookies with httpOnly, secure, sameSite and an expiry, and delete them in an action
- **NEXT-BP-043**: Protect static pages that share data between users with proxy, not only with the DAL
- **NEXT-BP-044**: Add session and role checks to every Route Handler, with distinct 401 and 403 responses

#### streaming-and-suspense (`nextjs/streaming-and-suspense.md`)

- **NEXT-BP-045**: Push dynamic access down instead of awaiting params, cookies, or searchParams at the top
- **NEXT-BP-046**: Give each independent async component its own sibling Suspense boundary
- **NEXT-BP-047**: Choose a fallback that reserves the final layout, and use null only for non-visual work
- **NEXT-BP-048**: Prefer explicit Suspense over loading.js and keep the nearest boundary granular
- **NEXT-BP-049**: Handle mid-stream errors with error.js, remembering the status is already 200
- **NEXT-BP-050**: Keep the data a prerendered shell depends on available at request time for bots
- **NEXT-BP-051**: Verify streaming end to end, because proxies and compression can buffer it away

#### metadata-and-seo (`nextjs/metadata-and-seo.md`)

- **NEXT-BP-052**: Use the static metadata export unless the value depends on request data
- **NEXT-BP-053**: Set metadataBase once in the root layout so relative URLs resolve
- **NEXT-BP-054**: Declare title.default whenever you use title.template
- **NEXT-BP-055**: Move themeColor, colorScheme, and viewport out of metadata into the viewport export
- **NEXT-BP-056**: Use the file-based metadata conventions for sitemap, robots, manifest, and social images
- **NEXT-BP-057**: Render JSON-LD with a native script tag and escape the payload
- **NEXT-BP-058**: Generate one sitemap per shard when a catalog outgrows a single file

#### performance-and-images (`nextjs/performance-and-images.md`)

- **NEXT-BP-059**: Always give next/image an intrinsic size or an explicit fill
- **NEXT-BP-060**: Describe responsive breakpoints with sizes instead of shipping the largest image
- **NEXT-BP-061**: Replace the deprecated priority prop with preload on the LCP image only
- **NEXT-BP-062**: Allowlist image sources and qualities in next.config instead of relying on defaults
- **NEXT-BP-063**: Self-host fonts with next/font and declare the subsets you preload
- **NEXT-BP-064**: Code-split heavy client components with next/dynamic and keep them out of the initial bundle
- **NEXT-BP-065**: Control third-party scripts with next/script strategies and never rely on the worker strategy

#### security-and-deployment (`nextjs/security-and-deployment.md`)

- **NEXT-BP-066**: Validate environment variables at startup and never prefix a secret with NEXT_PUBLIC_
- **NEXT-BP-067**: Taint private objects and values so they cannot be serialized to the client
- **NEXT-BP-068**: Generate a CSP nonce per request in proxy and drop unsafe-eval outside development
- **NEXT-BP-069**: Ship security headers from next.config headers() or the proxy, and drop x-powered-by
- **NEXT-BP-070**: Treat public/ as public: serve static assets only and keep metadata files in app/
- **NEXT-BP-071**: Configure standalone output, a shared cache handler, and a deploymentId before self-hosting
- **NEXT-BP-072**: Know what a static export cannot do before choosing output: export

## Additional evidence for next 15.5.26

Only the rules below have blocking evidence for this combination. Other findings are advisory.
NEXT-MIG-001 does not apply. https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/lib/verify-typescript-setup.ts#L144-L152
NEXT-BUILD-001 does not apply. https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/cli/next-build.ts#L82-L90
NEXT-PROXY-001 does not apply. https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/lib/constants.ts#L44-L49
NEXT-PROXY-002 does not apply. https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/lib/constants.ts#L44-L49
NEXT-SLOT-001 does not apply. https://github.com/vercel/next.js/blob/v15.5.26/docs/01-app/03-api-reference/03-file-conventions/default.mdx#L24-L28
NEXT-ISR-001 does not apply. https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/server/web/spec-extension/revalidate.ts#L15-L27
NEXT-RUNTIME-002 does not apply. https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/server/config-shared.ts#L818-L832
NEXT-EXPORT-001 does not apply. https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/server/config.ts#L370-L390
NEXT-CACHE-001 does not apply. https://github.com/vercel/next.js/blob/v15.5.26/docs/01-app/03-api-reference/01-directives/use-cache.mdx#L1-L18
NEXT-REVALIDATE-001 does not apply. https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/server/web/spec-extension/revalidate.ts#L20-L22
next.config.mts leaves configuration unresolved. https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/shared/lib/constants.ts#L93-L98
cacheComponents is ignored at the top level. https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/server/config-shared.ts#L818-L832

### NEXT-TEST-001

https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/cli/next-test.ts#L69-L88
https://github.com/vercel/next.js/blob/v15.5.26/test/e2e/next-test/next-test.test.ts#L128-L161

### NEXT-INSTRUMENT-001

https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/server/lib/router-utils/instrumentation-globals.external.ts#L55-L61
https://github.com/vercel/next.js/blob/v15.5.26/docs/01-app/03-api-reference/03-file-conventions/instrumentation.mdx#L16-L21

### NEXT-CONFIG-001

https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/server/config.ts#L300-L319
https://github.com/vercel/next.js/blob/v15.5.26/test/integration/page-extensions/test/index.test.js#L28-L61

### NEXT-CONFIG-002

https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/server/config.ts#L276-L298
https://github.com/vercel/next.js/blob/v15.5.26/test/integration/dist-dir/test/index.test.js#L74-L91

### NEXT-TARGET-001

https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/server/config.ts#L1513-L1519
https://github.com/vercel/next.js/blob/v15.5.26/errors/deprecated-target-config.mdx#L5-L12

### NEXT-HEADER-001

https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/lib/load-custom-routes.ts#L110-L135
https://github.com/vercel/next.js/blob/v15.5.26/test/integration/invalid-custom-routes/test/index.test.js#L28-L461

### NEXT-REWRITE-001

https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/lib/load-custom-routes.ts#L283-L307
https://github.com/vercel/next.js/blob/v15.5.26/test/integration/invalid-custom-routes/test/index.test.js#L274-L290

### NEXT-REDIRECT-001

https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/lib/load-custom-routes.ts#L96-L102
https://github.com/vercel/next.js/blob/v15.5.26/test/integration/invalid-custom-routes/test/index.test.js#L151-L159

### NEXT-EXPORT-SSR

https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/export/routes/pages.ts#L72-L73
https://github.com/vercel/next.js/blob/v15.5.26/docs/01-app/02-guides/static-exports.mdx#L311-L315

### NEXT-LOCALE-001

https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/server/config.ts#L384-L388
https://github.com/vercel/next.js/blob/v15.5.26/docs/01-app/02-guides/static-exports.mdx#L301-L308

### NEXT-APP-001

https://github.com/vercel/next.js/blob/v15.5.26/docs/01-app/01-getting-started/15-route-handlers-and-middleware.mdx#L38-L42
https://github.com/vercel/next.js/blob/v15.5.26/docs/01-app/01-getting-started/15-route-handlers-and-middleware.mdx#L93-L101

### NEXT-DYN-001

https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/shared/lib/router/utils/sorted-routes.ts#L78-L200
https://github.com/vercel/next.js/blob/v15.5.26/test/unit/page-route-sorter.test.ts#L93-L107

### NEXT-DYN-002

https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/shared/lib/router/utils/sorted-routes.ts#L135-L143
https://github.com/vercel/next.js/blob/v15.5.26/test/unit/page-route-sorter.test.ts#L81-L91

### NEXT-DYN-003

https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/shared/lib/router/utils/sorted-routes.ts#L127-L134
https://github.com/vercel/next.js/blob/v15.5.26/test/unit/page-route-sorter.test.ts#L69-L79

### NEXT-GROUP-001

https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/build/webpack/loaders/next-app-loader/index.ts#L647-L653
https://github.com/vercel/next.js/blob/v15.5.26/docs/01-app/03-api-reference/03-file-conventions/route-groups.mdx#L28-L32

### NEXT-INTERCEPT-001

https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/shared/lib/router/utils/interception-routes.ts#L41-L78
https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/shared/lib/router/utils/interception-routes.test.ts#L67-L76

### NEXT-PAGES-001

https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/server/render.tsx#L591-L603
https://github.com/vercel/next.js/blob/v15.5.26/docs/02-pages/03-building-your-application/03-data-fetching/02-get-static-paths.mdx#L97-L103

### NEXT-HANDLER-001

https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/server/route-modules/app-route/module.ts#L631-L635
https://github.com/vercel/next.js/blob/v15.5.26/test/e2e/app-dir/app-routes/app-custom-routes.test.ts#L695-L704

### NEXT-LINK-001

https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/client/app-dir/link.tsx#L49-L58
https://github.com/vercel/next.js/blob/v15.5.26/docs/01-app/03-api-reference/02-components/link.mdx#L58-L88

### NEXT-FONT-001

https://github.com/vercel/next.js/blob/v15.5.26/packages/font/src/local/validate-local-font-function-call.ts#L60-L64
https://github.com/vercel/next.js/blob/v15.5.26/docs/01-app/03-api-reference/02-components/font.mdx#L98-L110

### NEXT-FILE-001

https://github.com/vercel/next.js/blob/v15.5.26/crates/next-custom-transforms/src/transforms/react_server_components.rs#L750-L768
https://github.com/vercel/next.js/blob/v15.5.26/docs/01-app/03-api-reference/03-file-conventions/error.mdx#L17-L24

### NEXT-CLIENT-001

https://github.com/vercel/next.js/blob/v15.5.26/crates/next-custom-transforms/src/transforms/react_server_components.rs#L911-L924
https://github.com/vercel/next.js/blob/v15.5.26/docs/01-app/03-api-reference/04-functions/generate-metadata.mdx#L107-L110

### NEXT-META-001

https://github.com/vercel/next.js/blob/v15.5.26/crates/next-custom-transforms/src/transforms/react_server_components.rs#L924-L943
https://github.com/vercel/next.js/blob/v15.5.26/docs/01-app/03-api-reference/04-functions/generate-metadata.mdx#L107-L110

### NEXT-ACTION-001

https://github.com/vercel/next.js/blob/v15.5.26/crates/next-custom-transforms/src/transforms/server_actions.rs#L3080-L3100
https://github.com/vercel/next.js/blob/v15.5.26/errors/invalid-use-server-value.mdx#L5-L23

### NEXT-RENDER-001

https://github.com/vercel/next.js/blob/v15.5.26/packages/next/src/build/static-paths/app.ts#L585-L614
https://github.com/vercel/next.js/blob/v15.5.26/docs/01-app/03-api-reference/04-functions/generate-static-params.mdx#L291-L296

### NEXT-RSC-001

https://github.com/vercel/next.js/blob/v15.5.26/crates/next-custom-transforms/src/transforms/react_server_components.rs#L586-L602
https://github.com/vercel/next.js/blob/v15.5.26/errors/react-client-hook-in-server-component.mdx#L5-L24

### NEXT-RUNTIME-001

https://github.com/vercel/next.js/blob/v15.5.26/docs/01-app/03-api-reference/07-edge.mdx#L146-L152
https://github.com/vercel/next.js/blob/v15.5.26/docs/01-app/03-api-reference/07-edge.mdx#L148-L150

## Additional evidence for next 16.3.5

Only the rules below have blocking evidence for this combination. Other findings are advisory.
next.config.mts leaves configuration unresolved. https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/shared/lib/constants.ts#L111-L118

### NEXT-TEST-001

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/cli/next-test.ts#L69-L88
https://github.com/vercel/next.js/blob/v16.3.5/test/e2e/next-test/next-test.test.ts#L128-L161

### NEXT-INSTRUMENT-001

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/server/lib/router-utils/instrumentation-globals.external.ts#L55-L61
https://github.com/vercel/next.js/blob/v16.3.5/docs/01-app/03-api-reference/03-file-conventions/instrumentation.mdx#L16-L21

### NEXT-CONFIG-001

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/server/config.ts#L367-L386
https://github.com/vercel/next.js/blob/v16.3.5/test/production/page-extensions/page-extensions.test.ts#L23-L47

### NEXT-CONFIG-002

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/server/config.ts#L343-L365
https://github.com/vercel/next.js/blob/v16.3.5/test/e2e/dist-dir/dist-dir.test.ts#L30-L47

### NEXT-TARGET-001

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/server/config.ts#L2103-L2110
https://github.com/vercel/next.js/blob/v16.3.5/errors/deprecated-target-config.mdx#L5-L12

### NEXT-HEADER-001

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/lib/load-custom-routes.ts#L117-L142
https://github.com/vercel/next.js/blob/v16.3.5/test/e2e/invalid-custom-routes/invalid-custom-routes.test.ts#L56-L443

### NEXT-REWRITE-001

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/lib/load-custom-routes.ts#L290-L314
https://github.com/vercel/next.js/blob/v16.3.5/test/e2e/invalid-custom-routes/invalid-custom-routes.test.ts#L279-L293

### NEXT-REDIRECT-001

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/lib/load-custom-routes.ts#L103-L109
https://github.com/vercel/next.js/blob/v16.3.5/test/e2e/invalid-custom-routes/invalid-custom-routes.test.ts#L173-L180

### NEXT-EXPORT-SSR

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/export/routes/pages.ts#L48-L49
https://github.com/vercel/next.js/blob/v16.3.5/docs/01-app/02-guides/static-exports.mdx#L315-L319

### NEXT-LOCALE-001

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/server/config.ts#L580-L584
https://github.com/vercel/next.js/blob/v16.3.5/docs/01-app/02-guides/static-exports.mdx#L305-L312

### NEXT-APP-001

https://github.com/vercel/next.js/blob/v16.3.5/docs/01-app/01-getting-started/15-route-handlers.mdx#L37-L41
https://github.com/vercel/next.js/blob/v16.3.5/docs/01-app/01-getting-started/15-route-handlers.mdx#L151-L160

### NEXT-DYN-001

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/shared/lib/router/utils/sorted-routes.ts#L78-L200
https://github.com/vercel/next.js/blob/v16.3.5/test/unit/page-route-sorter.test.ts#L93-L107

### NEXT-DYN-002

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/shared/lib/router/utils/sorted-routes.ts#L135-L143
https://github.com/vercel/next.js/blob/v16.3.5/test/unit/page-route-sorter.test.ts#L81-L91

### NEXT-DYN-003

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/shared/lib/router/utils/sorted-routes.ts#L127-L134
https://github.com/vercel/next.js/blob/v16.3.5/test/unit/page-route-sorter.test.ts#L69-L79

### NEXT-GROUP-001

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/build/webpack/loaders/next-app-loader/index.ts#L778-L784
https://github.com/vercel/next.js/blob/v16.3.5/docs/01-app/03-api-reference/03-file-conventions/route-groups.mdx#L28-L32

### NEXT-INTERCEPT-001

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/shared/lib/router/utils/interception-routes.ts#L60-L97
https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/shared/lib/router/utils/interception-routes.test.ts#L67-L76

### NEXT-PAGES-001

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/server/render.tsx#L596-L608
https://github.com/vercel/next.js/blob/v16.3.5/docs/02-pages/03-building-your-application/03-data-fetching/02-get-static-paths.mdx#L97-L103

### NEXT-HANDLER-001

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/server/route-modules/app-route/module.ts#L714-L730
https://github.com/vercel/next.js/blob/v16.3.5/test/e2e/app-dir/app-routes/app-custom-routes.test.ts#L693-L702

### NEXT-LINK-001

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/client/app-dir/link.tsx#L48-L57
https://github.com/vercel/next.js/blob/v16.3.5/docs/01-app/03-api-reference/02-components/link.mdx#L58-L88

### NEXT-FONT-001

https://github.com/vercel/next.js/blob/v16.3.5/packages/font/src/local/validate-local-font-function-call.ts#L60-L64
https://github.com/vercel/next.js/blob/v16.3.5/docs/01-app/03-api-reference/02-components/font.mdx#L98-L110

### NEXT-FILE-001

https://github.com/vercel/next.js/blob/v16.3.5/crates/next-custom-transforms/src/transforms/react_server_components.rs#L850-L866
https://github.com/vercel/next.js/blob/v16.3.5/docs/01-app/03-api-reference/03-file-conventions/error.mdx#L17-L24

### NEXT-CLIENT-001

https://github.com/vercel/next.js/blob/v16.3.5/crates/next-custom-transforms/src/transforms/react_server_components.rs#L1035-L1048
https://github.com/vercel/next.js/blob/v16.3.5/docs/01-app/03-api-reference/04-functions/generate-metadata.mdx#L109-L112

### NEXT-META-001

https://github.com/vercel/next.js/blob/v16.3.5/crates/next-custom-transforms/src/transforms/react_server_components.rs#L1048-L1067
https://github.com/vercel/next.js/blob/v16.3.5/docs/01-app/03-api-reference/04-functions/generate-metadata.mdx#L109-L112

### NEXT-ACTION-001

https://github.com/vercel/next.js/blob/v16.3.5/crates/next-custom-transforms/src/transforms/server_actions.rs#L3860-L3880
https://github.com/vercel/next.js/blob/v16.3.5/errors/invalid-use-server-value.mdx#L5-L23

### NEXT-RENDER-001

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/build/static-paths/app.ts#L638-L658
https://github.com/vercel/next.js/blob/v16.3.5/docs/01-app/03-api-reference/04-functions/generate-static-params.mdx#L301-L312

### NEXT-RSC-001

https://github.com/vercel/next.js/blob/v16.3.5/crates/next-custom-transforms/src/transforms/react_server_components.rs#L651-L664
https://github.com/vercel/next.js/blob/v16.3.5/errors/react-client-hook-in-server-component.mdx#L5-L24

### NEXT-RUNTIME-001

https://github.com/vercel/next.js/blob/v16.3.5/docs/01-app/03-api-reference/07-edge.mdx#L146-L152
https://github.com/vercel/next.js/blob/v16.3.5/docs/01-app/03-api-reference/07-edge.mdx#L148-L150

### NEXT-BUILD-001

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/lib/turbopack-warning.ts#L117-L165
https://github.com/vercel/next.js/blob/v16.3.5/docs/01-app/02-guides/upgrading/version-16.mdx#L154-L162

### NEXT-WORKSPACE-001

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/build/webpack-config.ts#L892-L901
https://github.com/vercel/next.js/blob/v16.3.5/docs/01-app/03-api-reference/05-config/01-next-config-js/transpilePackages.mdx#L29

### NEXT-SLOT-001

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/build/webpack/loaders/next-app-loader/index.ts#L593-L620
https://github.com/vercel/next.js/blob/v16.3.5/docs/01-app/03-api-reference/03-file-conventions/default.mdx#L26-L36

### NEXT-PROXY-001

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/build/analysis/get-page-static-info.ts#L407-L439
https://github.com/vercel/next.js/blob/v16.3.5/docs/01-app/03-api-reference/03-file-conventions/proxy.mdx#L55-L60

### NEXT-PROXY-002

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/build/analysis/get-page-static-info.ts#L828-L843
https://github.com/vercel/next.js/blob/v16.3.5/docs/01-app/03-api-reference/03-file-conventions/proxy.mdx#L253-L258

### NEXT-RUNTIME-002

https://github.com/vercel/next.js/blob/v16.3.5/crates/next-custom-transforms/src/transforms/react_server_components.rs#L903-L944
https://github.com/vercel/next.js/blob/v16.3.5/test/e2e/app-dir/cache-components-segment-configs/cache-components-segment-configs.test.ts#L68-L146

### NEXT-CACHE-001

https://github.com/vercel/next.js/blob/v16.3.5/crates/next-custom-transforms/src/transforms/server_actions.rs#L3860-L3880
https://github.com/vercel/next.js/blob/v16.3.5/docs/01-app/03-api-reference/01-directives/use-cache.mdx#L48-L68

### NEXT-ISR-001

https://github.com/vercel/next.js/blob/v16.3.5/packages/next/src/server/web/spec-extension/revalidate.ts#L52-L65
https://github.com/vercel/next.js/blob/v16.3.5/docs/01-app/03-api-reference/04-functions/updateTag.mdx#L10-L14

https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/04-functions/fetch.mdx#L70-L79
