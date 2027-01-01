# nextjs 16.5.2 — server-vs-client

Official best practices for next (server-vs-client). Read the linked upstream sources before implementing this area.

## NEXT-BP-016 — Pass only serializable props across the server/client boundary

- **Severity:** must
- **When:** A Server Component renders a Client Component or passes data to children
- **Guidance:** Props that cross into a Client Component are serialized into the RSC payload, so they must be supported types: strings, numbers, booleans, plain objects, arrays, Dates, Maps, Sets, promises, Server Functions, and React elements. Other functions and class instances throw. Marking an event handler prop without a client boundary, or passing a database row straight through, either fails at build time or ships fields the UI never needs.
- **Avoid:** Passing `onSelect={handler}` from a Server Component, or spreading a full user record into a client child
- **Prefer:** A plain DTO with the fields the client renders, and client-side handlers defined inside the Client Component
- **Checklist:**
  - List the props of each Client Component and confirm each value is serializable
  - Trim database rows to the fields the UI renders
  - Define event handlers inside the Client Component
  - Wrap browser-only code in useEffect or a client boundary

```tsx
// Server Component
import { getUser } from '@/app/lib/dal'
import { ProfileCard } from '@/app/ui/profile-card'

export default async function Page() {
  const user = await getUser()
  return <ProfileCard name={user.name} avatarUrl={user.avatarUrl} />
}

// Client Component
'use client'
export function ProfileCard({ name, avatarUrl }: { name: string; avatarUrl: string }) {
  return (
    <button onClick={() => navigator.clipboard.writeText(name)}>
      {name}
    </button>
  )
}
```

- **Source:** https://nextjs.org/docs/app/getting-started/server-and-client-components
- **Also:** https://nextjs.org/docs/app/guides/server-and-client-boundary

## NEXT-BP-017 — Keep secrets and non-public env reads on the server and guard them with server-only

- **Severity:** must
- **When:** A module reads process.env, a private API key, or internal business logic
- **Guidance:** Environment variables are only available on the server unless prefixed with `NEXT_PUBLIC_`, which inlines the value into the client bundle. A module shared between server and client code can leak a secret by accident, so add `import 'server-only'` to data-access modules: the build fails if a Client Component imports them. Next.js handles the `server-only` import internally; installing the package only silences lint warnings about extraneous dependencies.
- **Avoid:** `process.env.STRIPE_SECRET` inside a file that a Client Component imports, or renaming a secret to NEXT_PUBLIC_
- **Prefer:** `import 'server-only'` at the top of lib/data.ts, and a NEXT_PUBLIC_ prefix only for values safe to publish
- **Checklist:**
  - Put `import 'server-only'` at the top of every module that touches secrets or the database
  - Audit NEXT_PUBLIC_ variables and confirm each is safe to publish
  - Never read a secret at module scope in a shared utility
  - Load .env files from the project root, not from src/

```ts
// lib/data.ts
import 'server-only'

export async function getBillingAccount(userId: string) {
  const res = await fetch(`${process.env.BILLING_API}/accounts/${encodeURIComponent(userId)}`, {
    headers: { authorization: `Bearer ${process.env.BILLING_TOKEN}` },
    cache: 'no-store',
  })
  if (!res.ok) throw new Error(`Billing request failed: ${res.status}`)
  return res.json()
}
```

- **Source:** https://nextjs.org/docs/app/guides/data-security
- **Also:** https://nextjs.org/docs/app/guides/environment-variables
- **Also:** https://nextjs.org/docs/app/getting-started/server-and-client-components

## NEXT-BP-018 — Fetch data in Server Components; use Route Handlers for browser-initiated requests

- **Severity:** should
- **When:** A Client Component needs data that lives behind the server boundary
- **Guidance:** Client Components cannot query the database or read server-only env variables directly. The default is to fetch in the Server Component and pass the result down as props, which also removes a client round trip on first render. When the client must trigger a fetch itself (polling, infinite scroll, a search box), call your own Route Handler from the client and keep the token exchange server-side, or use a client data library such as SWR or TanStack Query for cache and revalidation semantics.
- **Avoid:** Importing the database client into a Client Component or exposing an upstream API key to the browser
- **Prefer:** Server Component fetch plus props, or a Route Handler reached from the client with relative URLs
- **Checklist:**
  - Fetch on the server when the data is needed for first render
  - Proxy third-party calls through a Route Handler to keep credentials server-side
  - Use a client cache library when the data must refetch in the browser
  - Never ship server-only env values through a NEXT_PUBLIC_ variable
- **Source:** https://nextjs.org/docs/app/getting-started/fetching-data
- **Also:** https://nextjs.org/docs/app/guides/backend-for-frontend
- **Also:** https://nextjs.org/docs/app/guides/client-side-data-fetching

## NEXT-BP-019 — Do not gate authorization in a layout or in a parent that also renders the route

- **Severity:** must
- **When:** Adding a session check to a layout, or hiding a parallel slot based on the session
- **Guidance:** Layouts do not re-render on navigation and do not control whether the rest of the route renders: route segments and parallel slots are rendered by the router, so hiding or swapping them in a layout does not stop them from running or from appearing in the RSC payload. Fetch user data in the layout, but perform the authorization check in the Data Access Layer or the component that consumes the data, so every call site is protected.
- **Avoid:** `if (!session) return null` in a layout, or a layout that conditionally renders a slot to hide it
- **Prefer:** `verifySession()` inside the DAL function that reads the data, running for every page, action, and handler
- **Checklist:**
  - Move the check into the DAL function, not the layout
  - Call the same DAL function from pages, Server Actions, and Route Handlers
  - Wrap the DAL session read in React `cache` to dedupe within a render pass
  - Do not rely on `cache` for dedupe inside Server Actions or Route Handlers

```ts
// app/lib/dal.ts
import 'server-only'
import { cache } from 'react'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { decrypt } from '@/app/lib/session'

export const verifySession = cache(async () => {
  const cookie = (await cookies()).get('session')?.value
  const session = await decrypt(cookie)
  if (!session?.userId) redirect('/login')
  return { isAuth: true, userId: session.userId }
})
```

- **Source:** https://nextjs.org/docs/app/guides/authentication
- **Also:** https://nextjs.org/docs/app/api-reference/file-conventions/layout
- **Also:** https://nextjs.org/docs/app/api-reference/file-conventions/parallel-routes

## NEXT-BP-020 — Render Client Components inside Server Components by passing them as children

- **Severity:** should
- **When:** A Client Component must wrap Server Component content such as a modal, tabs, or a provider
- **Guidance:** A Client Component cannot import a Server Component, but it can receive one as a prop. Pass the server-rendered subtree as `children` (or any React node prop) into the client wrapper, so the wrapper owns state and the subtree still renders on the server. This interleaving keeps data fetching and secrets server-side while the shell stays interactive.
- **Avoid:** Converting a Server Component to a Client Component so that a client wrapper can import it
- **Prefer:** `<ClientTabs overview={serverRendered}>` or children, with React nodes passed as props
- **Checklist:**
  - Define the interactive shell as a Client Component receiving children
  - Render the data-dependent subtree in the Server Component parent
  - Keep providers (theme, intl) as client wrappers around server children
  - Confirm the subtree is not imported from the client file

```tsx
// app/ui/tabs.tsx — client wrapper
'use client'
import { useState } from 'react'

export function Tabs({ overview, details }: { overview: React.ReactNode; details: React.ReactNode }) {
  const [tab, setTab] = useState<'overview' | 'details'>('overview')
  return (
    <div>
      <button onClick={() => setTab('overview')}>Overview</button>
      <button onClick={() => setTab('details')}>Details</button>
      {tab === 'overview' ? overview : details}
    </div>
  )
}

// app/page.tsx — Server Component
import { fetchReport } from '@/app/lib/report'
import { Tabs } from '@/app/ui/tabs'

export default async function Page() {
  const report = await fetchReport()
  return <Tabs overview={<section>{report.summary}</section>} details={<section>{report.details}</section>} />
}
```

- **Source:** https://nextjs.org/docs/app/getting-started/server-and-client-components
- **Also:** https://nextjs.org/docs/app/guides/server-and-client-boundary

## NEXT-BP-021 — Keep browser APIs and effects out of the server render path

- **Severity:** must
- **When:** A component reads window, localStorage, or navigator, or uses useEffect
- **Guidance:** Server Components cannot use client hooks: importing `useEffect` in a server file fails the build, and reading `window` there throws `ReferenceError: window is not defined`. Even in Client Components, the component is prerendered to HTML during `next build`, where `window` and `localStorage` do not exist, so read them inside `useEffect` or after a mount check. Custom hooks and event handlers belong in Client Components only.
- **Avoid:** `window.innerHeight` or `useEffect` in a page or a client component's render body
- **Prefer:** A Client Component that reads browser APIs inside useEffect after mount
- **Checklist:**
  - Search server files for window, localStorage, navigator, and useEffect
  - Move browser reads into a Client Component and an effect
  - Guard SSR-time access with a mount check or a dynamic import
  - Keep the server parent free of the browser-only state

```tsx
'use client'
import { useEffect, useState } from 'react'

export function ViewportHeight() {
  const [height, setHeight] = useState<number | null>(null)
  useEffect(() => {
    setHeight(window.innerHeight)
  }, [])
  return <p>{height === null ? '…' : `${height}px`}</p>
}
```

- **Source:** https://nextjs.org/docs/app/guides/static-exports
- **Also:** https://nextjs.org/docs/app/api-reference/directives/use-client
- **Also:** https://nextjs.org/docs/app/getting-started/server-and-client-components

## NEXT-BP-022 — Serialize server data into the client through one provider instead of many props

- **Severity:** info
- **When:** Several Client Components deep in the tree need the same server-fetched session or settings
- **Guidance:** Threading the same value through many props couples the tree to the data. Run the server read (such as `verifySession()` or `getUser()`) in a Server Component parent, then pass the value once into a client context provider and read it with React's `use` hook in the consumer. Client Components can never import the DAL themselves, so the provider is the boundary; keep sensitive fields out of the context value.
- **Avoid:** Importing the DAL in a Client Component, or shipping the whole session object into the client context
- **Prefer:** A Server Component parent that reads the session and passes a trimmed value into a client provider
- **Checklist:**
  - Read the session once in a Server Component parent
  - Create a client provider that takes the value as a prop
  - Consume it with React `use` in client children
  - Taint or strip fields the client must not receive
- **Source:** https://nextjs.org/docs/app/guides/authentication
- **Also:** https://nextjs.org/docs/app/guides/single-page-applications
