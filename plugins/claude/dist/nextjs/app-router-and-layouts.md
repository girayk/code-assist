# nextjs 16.5.2 — app-router-and-layouts

Official best practices for next (app-router-and-layouts). Read the linked upstream sources before implementing this area.

## NEXT-BP-008 — Render <html> and <body> in the root layout, and only there

- **Severity:** should
- **When:** Creating or refactoring app/layout.tsx or a global-error.tsx
- **Guidance:** The root layout is the outermost element Next.js renders and it must define the `html` and `body` tags. Nested layouts must not repeat them. `global-error.tsx` replaces the root layout while an error is active, so it renders its own `html` and `body` and must be a Client Component. Attach `next/font` variables and the `lang` attribute here so every route inherits them.
- **Avoid:** A root layout that returns a fragment, or a nested layout that adds a second html/body pair
- **Prefer:** `<html lang="en"><body>{children}</body></html>` in app/layout.tsx with font variables on html or body
- **Checklist:**
  - Define html and body once in app/layout.tsx
  - Put the lang attribute and font variables on the root elements
  - Give global-error.tsx its own html and body plus a client directive
  - Keep nested layouts free of document-level tags

```tsx
// app/layout.tsx
import { Inter } from 'next/font/google'

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' })

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body>{children}</body>
    </html>
  )
}
```

- **Source:** https://nextjs.org/docs/app/api-reference/file-conventions/layout
- **Also:** https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/01-getting-started/10-error-handling.mdx#L401-L420
- **Also:** https://nextjs.org/docs/app/getting-started/layouts-and-pages

## NEXT-BP-009 — Use route groups to share layouts without adding a URL segment

- **Severity:** should
- **When:** Two areas of the app need different layouts or a separate root layout but no path prefix
- **Guidance:** A folder wrapped in parentheses such as `(marketing)` organizes routes and can hold its own layout, but it adds nothing to the URL. That makes it the tool for per-area shells, and for giving a subsection its own root layout with a different html: remove the top-level app/layout.tsx and put the html and body tags in the layout of every group. The home page then has to live inside one of the groups, and moving between two root layouts is a full page load. Two groups that publish the same static URL collide and fail the build, so the public path, not the group name, stays the source of truth.
- **Avoid:** Creating a `(dashboard)` group and a `dashboard` folder for the same public path
- **Prefer:** One group per layout shell, with distinct public paths inside each
- **Checklist:**
  - Name the group after the audience or shell, not the URL
  - Keep every public path unique across groups
  - Move the shared layout into the group folder
  - Check that the URL is unchanged after the move
- **Source:** https://nextjs.org/docs/app/api-reference/file-conventions/route-groups
- **Also:** https://nextjs.org/docs/app/getting-started/project-structure

## NEXT-BP-010 — Give every parallel route slot a default.js

- **Severity:** must
- **When:** Adding a named slot such as @modal or @sidebar next to a layout
- **Guidance:** A parallel route slot that can be unmatched needs an explicit `default.js` in Next.js 16, and the build fails without one. The default is what renders when the slot has no matching child route: `return null` renders nothing, while `notFound()` turns the whole page into a 404. A slot needs no default when it has a page for every sibling route, when it sits inside a catch-all segment, or when its parent segment has no child routes.
- **Avoid:** Creating app/@modal/page.tsx next to other routes with no app/@modal/default.tsx
- **Prefer:** A default.tsx that returns null for a modal or sidebar; notFound() only when an unmatched slot must reject the page
- **Checklist:**
  - Add default.tsx beside every named slot folder
  - Decide per slot between null and notFound()
  - Pass the slot as a named prop in the parent layout
  - Confirm the build no longer reports the missing default

```tsx
// app/@modal/default.tsx
export default function Default() {
  return null
}

// app/layout.tsx
export default function Layout(props: LayoutProps<'/'>) {
  return (
    <html lang="en">
      <body>
        {props.children}
        {props.modal}
      </body>
    </html>
  )
}
```

- **Source:** https://nextjs.org/docs/app/api-reference/file-conventions/parallel-routes
- **Also:** https://nextjs.org/docs/app/api-reference/file-conventions/default
- **Also:** https://nextjs.org/docs/app/guides/upgrading/version-16

## NEXT-BP-011 — Keep intercepting routes level with their target and never climb above the route root

- **Severity:** must
- **When:** Showing a modal over a route with (.), (..), (..)(..), or (...) folder markers
- **Guidance:** An intercepting marker is relative to the segment that contains it: `(.)` matches the same level, `(..)` matches one level up, `(..)(..)` two levels up, and `(...)` matches from the root. Interception cannot climb above the normalized route root, so a marker that escapes the root fails. The markers count route segments, so `@slot` folders and route groups do not count, and the target must also exist as a normal route or the build fails. Count the public parent segments and pick the shallowest marker that reaches the target, and remember intercepting routes are not supported with `output: 'export'`.
- **Avoid:** `(..)(..)` inside a top-level segment, or a marker that points at a sibling of the root
- **Prefer:** The shallowest marker that reaches the target segment, verified by navigating to the intercepted URL
- **Checklist:**
  - Count the public segments between the marker folder and the target
  - Use `(.)` for a sibling, `(..)` for one level up, `(...)` from the root
  - Confirm the marker does not climb above the app root
  - Keep the intercepted route a Server Component when it needs data
- **Source:** https://nextjs.org/docs/app/api-reference/file-conventions/intercepting-routes
- **Also:** https://nextjs.org/docs/app/guides/static-exports

## NEXT-BP-012 — Name dynamic segments once per route and put the catch-all last

- **Severity:** must
- **When:** Adding [id], [...slug], or [[...slug]] folders to a route
- **Guidance:** A route may not contain the same dynamic parameter name twice, may not mix names at a shared dynamic level (for example `[id]` and `[slug]` as siblings), and may not place a catch-all or optional catch-all anywhere but the last segment. These rules come from Next.js's route sorter and are enforced with tests. Use unique names such as `[org]/[repo]`, and add `generateStaticParams` when the dynamic params should be prerendered.
- **Avoid:** `app/[id]/[id]/page.tsx`, or `app/shop/[...slug]/featured/page.tsx`
- **Prefer:** Unique segment names on each level, with the catch-all as the final folder
- **Checklist:**
  - Make each dynamic parameter name unique along a route
  - Use the same name for siblings at one dynamic level
  - Place [...slug] and [[...slug]] only in the last segment
  - Add generateStaticParams for the params that should prerender
- **Source:** https://nextjs.org/docs/app/api-reference/file-conventions/dynamic-routes
- **Also:** https://nextjs.org/docs/app/getting-started/project-structure
- **Also:** https://nextjs.org/docs/app/api-reference/functions/generate-static-params

## NEXT-BP-013 — Give an active segment exactly one owner: page.js or route.js

- **Severity:** must
- **When:** Adding an API endpoint next to an existing page in the same folder
- **Guidance:** A `page.js` and a `route.js` in the same segment both claim the same route, and Next.js cannot build that. Keep the UI in `page.js` and move HTTP endpoints into their own segment, typically under an `api/` folder. Route Handlers only exist inside the app directory, are never described by `page.js`, and answer the exported HTTP methods (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`).
- **Avoid:** app/dashboard/page.tsx and app/dashboard/route.ts in the same folder
- **Prefer:** app/dashboard/page.tsx for the UI plus app/api/dashboard/route.ts for the endpoint
- **Checklist:**
  - Keep at most one of page or route per segment
  - Export only the HTTP methods the endpoint supports
  - Return a Response or NextResponse from every handler path
  - Call `updateTag` only from Server Actions, not from a handler
- **Source:** https://nextjs.org/docs/app/getting-started/route-handlers
- **Also:** https://nextjs.org/docs/app/api-reference/file-conventions/route

## NEXT-BP-014 — Use template.js when a segment must remount on navigation

- **Severity:** should
- **When:** A layout must reset local state or re-run effects each time the user navigates between its children
- **Guidance:** A layout keeps its state and does not re-render when the route changes underneath it, which is what preserves UI state across navigation. A `template.js` looks the same but remounts when the segment at its own level changes, so client state in it is recreated and effects run again. A navigation deeper in the tree or a change of the search params does not remount it. Reach for a template only for enter/exit animation or a per-navigation reset, and keep the persistent shell in the layout.
- **Avoid:** Storing per-navigation form or scroll state in a layout and expecting it to reset
- **Prefer:** A layout for the persistent shell, a template for the part that must remount
- **Checklist:**
  - Decide whether state should survive navigation
  - Wrap the remounting part in template.tsx and receive children from the layout
  - Keep the template component free of data fetching
  - Verify state resets by navigating between children
- **Source:** https://nextjs.org/docs/app/api-reference/file-conventions/template
- **Also:** https://nextjs.org/docs/app/guides/preserving-ui-state
- **Also:** https://nextjs.org/docs/app/api-reference/file-conventions/layout

## NEXT-BP-015 — Import navigation hooks from next/navigation in the App Router

- **Severity:** must
- **When:** A file inside app/ needs the current route, params, or a programmatic navigation
- **Guidance:** `useRouter` from `next/router` reads the Pages Router context and throws `NextRouter was not mounted` when it runs inside the app directory. Use `useRouter`, `usePathname`, `useSearchParams`, and `useParams` from `next/navigation` in Client Components, and the server functions `redirect`, `permanentRedirect`, `notFound` from the same package in Server Components. A static page that renders a `useSearchParams` component outside a Suspense boundary fails the build. `next/compat/router` exists only for code shared with the pages directory during a migration.
- **Avoid:** `import { useRouter } from 'next/router'` in app/**/components
- **Prefer:** `import { useRouter, usePathname } from 'next/navigation'` in Client Components
- **Checklist:**
  - Grep app/ for imports from next/router
  - Replace useRouter, usePathname, and query reads with next/navigation hooks
  - Wrap components that call useSearchParams in Suspense
  - Use redirect or notFound from next/navigation on the server

```tsx
'use client'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'

export function Filters() {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  return (
    <button onClick={() => router.push(`${pathname}?sort=asc`)}>
      Sort ({params.get('sort') ?? 'default'})
    </button>
  )
}
```

- **Source:** https://nextjs.org/docs/app/api-reference/functions/use-router
- **Also:** https://nextjs.org/docs/app/api-reference/functions/navigation
- **Also:** https://nextjs.org/docs/app/api-reference/functions/use-search-params
