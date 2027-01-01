# nextjs 16.5.2 — caching-and-revalidation

Official best practices for next (caching-and-revalidation). Read the linked upstream sources before implementing this area.

## NEXT-BP-023 — Enable cacheComponents and partialPrefetching together, and say which one you chose

- **Severity:** should
- **When:** Turning on Cache Components or creating a new App Router project
- **Guidance:** Cache Components is opt-in through `cacheComponents: true` in next.config.ts and it changes the rendering model for every route: routes produce a static shell and anything uncached must be handled explicitly. Set `partialPrefetching` explicitly too. Leaving it unset logs a warning, and `partialPrefetching: true` without `cacheComponents` throws. Enable both, or set `partialPrefetching: false` only while an existing app migrates. New projects created with the recommended create-next-app defaults already have both enabled.
- **Avoid:** Setting `cacheComponents: true` alone and ignoring the partialPrefetching warning, or setting partialPrefetching without cacheComponents
- **Prefer:** `{ cacheComponents: true, partialPrefetching: true }` in the config, set together in one change
- **Checklist:**
  - Add both flags to next.config.ts in the same commit
  - Run the build and resolve every blocking route insight before shipping
  - Migrate routes incrementally instead of enabling mid-feature
  - Remove `experimental.dynamicIO` and `experimental.ppr`; both stop the build

```ts
import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
}

export default nextConfig
```

- **Source:** https://nextjs.org/docs/app/api-reference/config/next-config-js/cacheComponents
- **Also:** https://nextjs.org/docs/app/getting-started/caching
- **Also:** https://nextjs.org/docs/app/api-reference/config/next-config-js/partialPrefetching

## NEXT-BP-024 — Pair every 'use cache' scope with cacheLife and cacheTag

- **Severity:** should
- **When:** Adding the 'use cache' directive to a function, component, or module
- **Guidance:** A cache directive without `cacheLife` falls back to the implicit `default` profile (5m stale, 15m revalidate, never expires), which is rarely the lifetime you want and cannot be reasoned about from the call site. Without `cacheTag` the entry can only be invalidated by time or by path. Arguments and values captured from parent scopes become part of the cache key, so different inputs produce separate entries; keep the cached function's arguments serializable and narrow.
- **Avoid:** A bare `'use cache'` on a query helper with no profile and no tag
- **Prefer:** `'use cache'` followed by `cacheLife('hours')` and `cacheTag('products')` inside the same function body
- **Checklist:**
  - Name the profile at the top of every cached scope
  - Attach at least one cacheTag for on-demand invalidation
  - Keep arguments and closed-over values serializable, and URL values as strings
  - Remember a file-level 'use cache' caches every export in that file

```ts
import { cacheLife, cacheTag } from 'next/cache'

export async function getBlogPosts() {
  'use cache'
  cacheLife('hours')
  cacheTag('posts')
  const res = await fetch(`${process.env.CATALOG_API}/blog`)
  if (!res.ok) throw new Error(`Blog request failed: ${res.status}`)
  return res.json()
}
```

- **Source:** https://nextjs.org/docs/app/api-reference/directives/use-cache
- **Also:** https://nextjs.org/docs/app/api-reference/functions/cacheLife
- **Also:** https://nextjs.org/docs/app/api-reference/functions/cacheTag

## NEXT-BP-025 — Choose updateTag for read-your-own-writes and revalidateTag for background refresh

- **Severity:** should
- **When:** Invalidating cached data from a mutation
- **Guidance:** `updateTag` expires the entry and refreshes it inside the same request, so the user who made the change sees it immediately; it is allowed only in Server Actions and also refreshes the calling route and client cache entries. `revalidateTag(tag, 'max')` serves stale content while fresh content generates in the background, which suits catalogs and posts. Both need the matching `cacheTag`, and `revalidateTag` with a stale-while-revalidate profile does not re-render the current page.
- **Avoid:** `revalidateTag('posts', 'max')` inside a form action when the user must see the new row immediately
- **Prefer:** `updateTag('posts')` before `redirect(...)` in the form's Server Action
- **Checklist:**
  - Ask whether the caller must see the write in the same response
  - Use updateTag only in Server Actions and never in Route Handlers
  - Call revalidate before redirect, because redirect throws
  - In a Route Handler that needs an immediate expiry, pass `{ expire: 0 }` instead of leaving the profile out

```ts
'use server'
import { updateTag } from 'next/cache'
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { db } from '@/lib/db'

export async function createPost(formData: FormData) {
  const session = await auth()
  if (!session?.user) throw new Error('Unauthorized')
  const post = await db.post.create({
    data: { title: String(formData.get('title')), authorId: session.user.id },
  })
  updateTag('posts')
  redirect(`/posts/${post.id}`)
}
```

- **Source:** https://nextjs.org/docs/app/api-reference/functions/updateTag
- **Also:** https://nextjs.org/docs/app/api-reference/functions/revalidateTag
- **Also:** https://nextjs.org/docs/app/getting-started/revalidating

## NEXT-BP-026 — Handle random values and timestamps explicitly instead of letting them block the prerender

- **Severity:** must
- **When:** A component calls Math.random(), Date.now(), new Date(), or crypto.randomUUID()
- **Guidance:** Cache Components refuses to guess what these calls mean: a random value or current time during prerender surfaces a blocking-prerender insight and fails the build. Either defer to request time by calling `await io()` before the operation inside a Suspense boundary, or cache the result with `'use cache'` so every user sees the same value until it revalidates. Use `connection()` when the code must wait for a real user request. `performance.now()` is treated as telemetry and is not guarded.
- **Avoid:** `const id = crypto.randomUUID()` in a page body with no cache directive and no boundary
- **Prefer:** `await io()` plus Suspense for a per-request value, or `'use cache'` for one shared value
- **Checklist:**
  - Find every random, time, and UUID call in server components
  - Decide per call: per-request value or shared cached value
  - Wrap the per-request branch in Suspense
  - Do not render performance.now() output

```tsx
import { io } from 'next/cache'
import { Suspense } from 'react'

async function RequestId() {
  await io()
  return <p>{crypto.randomUUID()}</p>
}

export default function Page() {
  return (
    <Suspense fallback={<p>Loading...</p>}>
      <RequestId />
    </Suspense>
  )
}
```

- **Source:** https://nextjs.org/docs/app/getting-started/caching
- **Also:** https://nextjs.org/docs/app/api-reference/functions/io
- **Also:** https://nextjs.org/docs/app/api-reference/functions/connection

## NEXT-BP-027 — Pass runtime values into cached functions as arguments instead of reading cookies inside

- **Severity:** must
- **When:** A cached function needs a session id, locale, or search param
- **Guidance:** Reading `cookies()`, `headers()`, or `searchParams` directly inside a `'use cache'` scope is an error: the build fails, or the request does when the route is dynamic. Extract the value in a non-cached component and pass it as an argument so it becomes part of the cache key. For per-user results that must be cached, `'use cache: private'` gives a function that reads runtime APIs a lifetime and ships it in the prefetch, while `'use cache: remote'` moves the entry to a durable shared store.
- **Avoid:** Calling `await cookies()` inside a function that carries 'use cache'
- **Prefer:** A non-cached component that reads the cookie and passes `sessionId` into the cached component
- **Checklist:**
  - Read runtime APIs outside the cached scope
  - Pass the extracted value as an argument so it joins the cache key
  - Use 'use cache: private' for per-request data that needs a lifetime
  - Remember the resulting entry is gated behind request data and is not in the static shell

```tsx
import { cookies } from 'next/headers'
import { fetchUserData } from '@/app/lib/data'

async function ProfileContent() {
  const session = (await cookies()).get('session')?.value
  return <CachedContent sessionId={session ?? 'anon'} />
}

async function CachedContent({ sessionId }: { sessionId: string }) {
  'use cache'
  const data = await fetchUserData(sessionId)
  return <p>{data.name}</p>
}
```

- **Source:** https://nextjs.org/docs/app/getting-started/caching
- **Also:** https://nextjs.org/docs/app/api-reference/directives/use-cache-private
- **Also:** https://nextjs.org/docs/app/api-reference/directives/use-cache-remote

## NEXT-BP-028 — Use 'use cache: remote' plus a cache handler when several instances must share entries

- **Severity:** should
- **When:** Self-hosting or running serverless functions where more than one instance serves traffic
- **Guidance:** By default a cached value stays in a per-instance in-memory store that is ephemeral on serverless, and prerendered output is scoped to a single deployment. `'use cache: remote'` moves entries to a durable cache handler shared across instances, which is a network roundtrip that pays off only at a high hit rate. Configure a cache handler through `cacheHandlers`, and expect entries to survive a deploy only while the cached function's code, the Next.js version and the environment variables it reads are unchanged. With webpack builds, or when the code reads `process.env[name]` dynamically, every deploy starts with new entries.
- **Avoid:** Assuming an in-memory 'use cache' entry is visible from every instance or survives a deploy
- **Prefer:** 'use cache: remote' with a configured cacheHandlers implementation, and a warm-up for hot keys
- **Checklist:**
  - Decide whether an entry must be shared across instances
  - Configure cacheHandlers and point it at shared storage
  - Move only high-hit-rate functions to 'use cache: remote'
  - Check caching and ISR settings in the self-hosting notes before deploying
- **Source:** https://nextjs.org/docs/app/api-reference/directives/use-cache-remote
- **Also:** https://nextjs.org/docs/app/api-reference/config/next-config-js/cacheHandlers
- **Also:** https://nextjs.org/docs/app/guides/self-hosting

## NEXT-BP-029 — Without Cache Components, opt each fetch in and keep route revalidate statically analyzable

- **Severity:** should
- **When:** An app still uses the previous caching model (cacheComponents off)
- **Guidance:** In the previous model `fetch` is not cached by default: caching requires `{ cache: 'force-cache' }` or a positive `next.revalidate`, and non-fetch work needs `unstable_cache`. A route segment `revalidate` export must be a literal, a static `600` works but `60 * 10` fails the build. The lowest revalidate value across the layouts, pages, and fetches in a route sets the frequency for the whole route, and `{ revalidate: 3600, cache: 'no-store' }` on one fetch is ignored with a development warning.
- **Avoid:** `export const revalidate = 60 * 10` or mixing `cache: 'no-store'` with a positive revalidate
- **Prefer:** `export const revalidate = 600` plus `next: { tags: ['user'] }` on the fetches that need on-demand invalidation
- **Checklist:**
  - Mark each cached fetch with cache: 'force-cache' or next.revalidate
  - Keep revalidate a static literal
  - Tag fetches with next.tags so revalidateTag can find them
  - Pick one caching policy per request; never combine no-store with a positive revalidate

```ts
// app/lib/data.ts
export async function getMemberById(id: string) {
  const res = await fetch(`${process.env.API_BASE}/members/${encodeURIComponent(id)}`, {
    next: { revalidate: 3600, tags: [`member-${id}`] },
  })
  if (!res.ok) throw new Error(`Member request failed: ${res.status}`)
  return res.json()
}

// app/members/[id]/page.tsx
export const revalidate = 600
```

- **Source:** https://nextjs.org/docs/app/guides/caching-without-cache-components
- **Also:** https://nextjs.org/docs/app/api-reference/functions/fetch
- **Also:** https://nextjs.org/docs/app/api-reference/functions/unstable_cache

## NEXT-BP-030 — Keep GET Route Handlers honest under Cache Components, and never call updateTag in one

- **Severity:** must
- **When:** A Route Handler reads cached data or invalidates a tag
- **Guidance:** With `cacheComponents` enabled, `GET` Route Handlers follow the same prerendering model as pages and the `revalidate` export is unsupported: cache data in a helper carrying `'use cache'` and set its lifetime with `cacheLife`. `updateTag` throws when the page ends in `/route`, because it exists for Server Action read-your-own-writes; use `revalidateTag` with a profile in a handler instead. Every successfully completed handler must return a Response.
- **Avoid:** `export const revalidate = 60` in a Route Handler with Cache Components on, or `updateTag(...)` inside GET
- **Prefer:** A `'use cache'` helper with `cacheLife`, and `revalidateTag(tag, 'max')` for invalidation in the handler
- **Checklist:**
  - Delete the revalidate export from Route Handlers when Cache Components is on
  - Move cached reads into a 'use cache' helper
  - Replace updateTag with revalidateTag in handlers
  - Return a Response or NextResponse from every branch

```ts
// app/api/products/route.ts
import { revalidateTag } from 'next/cache'
import { auth } from '@/lib/auth'
import { db } from '@/lib/db'
import { getProducts } from '@/lib/products'

export async function GET() {
  const products = await getProducts() // carries 'use cache' and cacheTag('products')
  return Response.json(products)
}

export async function POST(request: Request) {
  const session = await auth()
  if (session?.user?.role !== 'admin') return new Response(null, { status: 403 })
  const { name } = await request.json()
  if (typeof name !== 'string' || !name) return new Response(null, { status: 400 })
  await db.product.create({ data: { name } })
  revalidateTag('products', 'max')
  return Response.json({ ok: true })
}
```

- **Source:** https://nextjs.org/docs/app/api-reference/file-conventions/route
- **Also:** https://nextjs.org/docs/app/api-reference/functions/revalidateTag
- **Also:** https://nextjs.org/docs/app/guides/migrating-to-cache-components
