# nextjs 16.5.2 — streaming-and-suspense

Official best practices for next (streaming-and-suspense). Read the linked upstream sources before implementing this area.

## NEXT-BP-045 — Push dynamic access down instead of awaiting params, cookies, or searchParams at the top

- **Severity:** should
- **When:** A layout or page needs params, searchParams, cookies(), headers(), or a data fetch
- **Guidance:** Awaiting any of these at the top of a layout or page makes everything below that point dynamic and keeps it out of the static shell. Pass the promise down and let the component that actually needs the value resolve it inside a Suspense boundary, so the shell renders immediately and only that subtree streams. The same reasoning applies to generateMetadata: uncached fetches there surface the same insights as in the page.
- **Avoid:** `const { slug } = await params` in the first lines of a layout that wraps a whole section
- **Prefer:** A layout that forwards the params promise to a nested async component wrapped in Suspense
- **Checklist:**
  - Move awaits into the smallest component that needs the value
  - Wrap only that component in Suspense
  - Keep headers, nav, and static copy outside the boundary
  - Check the build output to confirm the shell contains the static parts

```tsx
// app/dashboard/[org]/layout.tsx
import { Suspense } from 'react'
import { OrgHeader } from '@/app/ui/org-header'

export default function Layout({ children, params }: LayoutProps<'/dashboard/[org]'>) {
  return (
    <div>
      <nav>Static nav</nav>
      <Suspense fallback={<p>Loading…</p>}>
        <OrgHeader params={params} />
      </Suspense>
      {children}
    </div>
  )
}
```

- **Source:** https://nextjs.org/docs/app/guides/streaming
- **Also:** https://nextjs.org/docs/app/getting-started/caching
- **Also:** https://nextjs.org/docs/app/api-reference/file-conventions/dynamic-routes

## NEXT-BP-046 — Give each independent async component its own sibling Suspense boundary

- **Severity:** should
- **When:** A page awaits several independent pieces of data
- **Guidance:** Each boundary streams as soon as its own async work completes, in whatever order that happens, without blocking its siblings. Wrapping several slow components in one boundary makes the fastest wait for the slowest. Create the promises in the parent so they start in parallel, then render each one inside its own boundary.
- **Avoid:** One Suspense boundary around three unrelated slow sections
- **Prefer:** Three sibling boundaries, each wrapping one async component
- **Checklist:**
  - Start the promises in the parent before rendering
  - Wrap each slow component in its own boundary
  - Give each boundary a fallback that matches its own content
  - Verify streaming order with the network panel
- **Source:** https://nextjs.org/docs/app/guides/streaming
- **Also:** https://nextjs.org/docs/app/getting-started/caching

## NEXT-BP-047 — Choose a fallback that reserves the final layout, and use null only for non-visual work

- **Severity:** should
- **When:** Adding a Suspense boundary around visible content
- **Guidance:** Once a boundary exists, React may show its fallback even if you expect it not to, so the fallback must be something you are willing to display. Use a skeleton or a loading message that matches the final layout; omitting the fallback or passing `null` leaves a hole whose content shifts the page when it arrives. Reserve `fallback={null}` for non-visual work such as analytics markers, hidden inputs, or a decorative indicator whose space is already reserved.
- **Avoid:** `<Suspense>` with no fallback around a card, a table, or a sidebar
- **Prefer:** A skeleton sized like the content it replaces
- **Checklist:**
  - Size the fallback like the content it replaces
  - Use null only where nothing visible appears
  - Watch the layout shifts track in the browser performance panel
  - Check the boundary under a throttled connection
- **Source:** https://nextjs.org/docs/app/guides/streaming
- **Also:** https://nextjs.org/docs/app/api-reference/file-conventions/loading

## NEXT-BP-048 — Prefer explicit Suspense over loading.js and keep the nearest boundary granular

- **Severity:** should
- **When:** Deciding between a loading.tsx file and a Suspense boundary
- **Guidance:** A `loading.js` wraps the whole page in a Suspense boundary and is prefetched as an instant navigation fallback, which is convenient for pages where nothing renders without data. For everything else it is too coarse: when the prerenderer hits dynamic work it walks up to the nearest boundary, finds loading.js, and the whole page falls back to a full-page skeleton. Prefer explicit boundaries close to the dynamic access, and keep loading.js for page-level fallback.
- **Avoid:** A root-level loading.tsx that turns every route into a full-page spinner
- **Prefer:** Granular `<Suspense>` at the dynamic access, with loading.tsx only where a page cannot render without data
- **Checklist:**
  - List pages where a full-page skeleton is acceptable
  - Move granular fallbacks down to their components
  - Keep the loading component small so it prefetches cheaply
  - Confirm the build reports no blocking route error
- **Source:** https://nextjs.org/docs/app/guides/streaming
- **Also:** https://nextjs.org/docs/app/api-reference/file-conventions/loading

## NEXT-BP-049 — Handle mid-stream errors with error.js, remembering the status is already 200

- **Severity:** should
- **When:** A component throws after streaming has started
- **Guidance:** Once the first chunk is sent, the HTTP status is fixed: a failure after that point cannot become a 4xx or 5xx. The nearest `error.js` boundary catches the error and replaces only the failed section, leaving the rest of the page intact, so place error boundaries around the sections that can fail rather than only at the route root. `error.js` must be a Client Component, and `global-error.js` replaces the root layout with its own html and body.
- **Avoid:** Relying on status codes for errors that happen inside a streamed section
- **Prefer:** Per-section error.tsx files that render a retry UI next to the intact rest of the page
- **Checklist:**
  - Add error.tsx next to the segments with fallible async work
  - Make the error component a Client Component with a button that calls retry()
  - Give global-error.tsx its own html and body
  - Return early 4xx responses from Route Handlers before streaming starts
- **Source:** https://nextjs.org/docs/app/guides/streaming
- **Also:** https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/10-error-handling.mdx#L205-L271

## NEXT-BP-050 — Keep the data a prerendered shell depends on available at request time for bots

- **Severity:** should
- **When:** The static shell reads build-time data and metadata is generated per request
- **Guidance:** Bots that cannot handle streaming HTML need metadata inside the initial `<head>`, so Next.js detects them by user agent and renders the route dynamically for them. A shell that depends on inputs that exist only while prerendering, such as build-time files or values unreachable in the request environment, can render for a person and fail with a 500 for a crawler. Make sure every data source the shell uses is also readable at request time, and adjust `htmlLimitedBots` if you need a different user-agent list.
- **Avoid:** A prerendered shell that imports a file present only during `next build`
- **Prefer:** Data available in both build and request environments, with htmlLimitedBots tuned if needed
- **Checklist:**
  - List the data sources the static shell reads
  - Confirm each one resolves at request time too
  - Test a page fetch with a crawler user agent
  - Customize htmlLimitedBots only with a concrete reason
- **Source:** https://nextjs.org/docs/app/guides/streaming
- **Also:** https://nextjs.org/docs/app/api-reference/config/next-config-js/htmlLimitedBots
- **Also:** https://nextjs.org/docs/app/getting-started/caching

## NEXT-BP-051 — Verify streaming end to end, because proxies and compression can buffer it away

- **Severity:** should
- **When:** Deploying behind a reverse proxy, CDN, or serverless platform
- **Guidance:** Streaming only helps if bytes reach the browser as they are produced. A reverse proxy or CDN that buffers the whole response, or compression middleware that waits for the full body, silently removes the benefit even though the code is correct. Verify with a request that does not buffer, for example `curl -N`, and check that the first bytes arrive before the slow section resolves.
- **Avoid:** Assuming Suspense means streaming without checking the deployed response
- **Prefer:** A direct curl check behind the real proxy that shows early chunks arriving
- **Checklist:**
  - Run `curl -N` against the deployed URL
  - Confirm the first chunk arrives before the slow data resolves
  - Disable response buffering in the proxy for streamed routes
  - Re-test after any CDN or compression change
- **Source:** https://nextjs.org/docs/app/guides/streaming
- **Also:** https://nextjs.org/docs/app/guides/self-hosting
- **Also:** https://nextjs.org/docs/app/guides/cdn-caching
