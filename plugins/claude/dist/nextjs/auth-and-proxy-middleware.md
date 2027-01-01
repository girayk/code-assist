# nextjs 16.5.2 — auth-and-proxy-middleware

Official best practices for next (auth-and-proxy-middleware). Read the linked upstream sources before implementing this area.

## NEXT-BP-038 — Rename middleware to proxy and expect the Node.js runtime

- **Severity:** should
- **When:** Upgrading a Next.js 15 project that has middleware.ts, or adding request interception
- **Guidance:** In Next.js 16 the `middleware` file convention is deprecated in favour of `proxy`, and the named export should be `proxy` (a default export still works). The `edge` runtime is not supported in `proxy`: the runtime is `nodejs` and cannot be configured, so a project that needs edge must keep using `middleware`. Config flags were renamed too, for example `skipMiddlewareUrlNormalize` is now `skipProxyUrlNormalize`.
- **Avoid:** `export const runtime = 'edge'` in proxy.ts, or keeping middleware.ts and the old flag names
- **Prefer:** proxy.ts at the project root exporting a `proxy` function, with skipProxyUrlNormalize in next.config.ts
- **Checklist:**
  - Rename middleware.ts to proxy.ts and the named export to proxy
  - Remove any runtime export from the proxy file; it stops the build
  - Rename middleware-named config flags to their proxy equivalents
  - Move edge-only dependencies out of the proxy or keep legacy middleware

```ts
// proxy.ts
import { NextResponse, type NextRequest } from 'next/server'

export function proxy(request: NextRequest) {
  const url = request.nextUrl.clone()
  url.pathname = `/app${url.pathname}`
  return NextResponse.rewrite(url)
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
```

- **Source:** https://nextjs.org/docs/app/api-reference/file-conventions/proxy
- **Also:** https://nextjs.org/docs/app/guides/upgrading/version-16
- **Also:** https://nextjs.org/docs/app/api-reference/config/next-config-js/skipProxyUrlNormalize

## NEXT-BP-039 — Write matcher values as static constants and exclude static assets deliberately

- **Severity:** must
- **When:** A proxy should run on some routes and not others
- **Guidance:** The `matcher` config must be statically analyzable at build time: string literals and array literals work, variables and computed values stop the build. Exclude `_next/static`, `_next/image`, and the favicon so a proxy does not run for assets. Note that proxy still runs for `_next/data` routes even when a negative pattern excludes them, which is intentional so a protected page's data route cannot be reached unprotected.
- **Avoid:** `matcher: [protectedPath]` built from a variable, or running auth logic on every image request
- **Prefer:** An exported `config` object with literal patterns such as '/dashboard/:path*' and an explicit exclusion list
- **Checklist:**
  - Export a config object with literal matcher strings
  - Exclude _next/static, _next/image, and favicon.ico
  - Remember Server Function POSTs hit the page's own path and inherit its matcher
  - Do not assume an excluded path is unauthenticated because of the matcher alone

```ts
export const config = {
  matcher: ['/dashboard/:path*', '/api/private/:path*'],
}
```

- **Source:** https://nextjs.org/docs/app/api-reference/file-conventions/proxy
- **Also:** https://nextjs.org/docs/app/guides/authentication

## NEXT-BP-040 — Use proxy only for optimistic cookie checks, never for database lookups

- **Severity:** must
- **When:** Adding a redirect-to-login check or a paywall gate in proxy
- **Guidance:** Proxy runs on every matched route, including prefetched routes, and is meant to be invoked separately from your render code, sometimes on a CDN. Keep it to cheap work: read the cookie, decrypt or verify it, and redirect. Do not query the database, rely on shared modules or globals, or treat the result as authorization, because the real check must still run where the data is read.
- **Avoid:** `await db.session.findUnique(...)` inside proxy, or skipping the DAL call because proxy already redirected
- **Prefer:** Decrypt the session cookie in proxy for an early redirect, then verifySession() in the DAL for enforcement
- **Checklist:**
  - Limit proxy to cookie reads and redirects
  - Keep a second, authoritative check in the DAL
  - Avoid globals and shared mutable modules in the proxy file
  - Use waitUntil only for best-effort side effects

```ts
// proxy.ts
import { NextResponse, type NextRequest } from 'next/server'
import { decrypt } from '@/app/lib/session'

export default async function proxy(req: NextRequest) {
  const session = await decrypt(req.cookies.get('session')?.value)
  if (!session?.userId) {
    return NextResponse.redirect(new URL('/login', req.nextUrl))
  }
  return NextResponse.next()
}

export const config = {
  matcher: ['/dashboard/:path*'],
}
```

- **Source:** https://nextjs.org/docs/app/guides/authentication
- **Also:** https://nextjs.org/docs/app/api-reference/file-conventions/proxy

## NEXT-BP-041 — Centralize session verification in a Data Access Layer wrapped with React cache

- **Severity:** should
- **When:** Several pages, actions, and handlers need the current user
- **Guidance:** Put the session check in one `verifySession()` function in a server-only module and have every data function call it, so a forgotten check is impossible at the call site. Wrap it with React's `cache` to dedupe within a render pass; note that Server Actions and Route Handlers are not part of a render pass, so the wrapper does nothing there and the function runs each time. Mark the module `import 'server-only'` so a Client Component import fails the build.
- **Avoid:** Copy-pasting a cookie read into each page, or calling the DAL from a Client Component
- **Prefer:** `export const verifySession = cache(async () => { ... })` in app/lib/dal.ts with server-only
- **Checklist:**
  - Create one verifySession() in a server-only module
  - Call it at the top of every data function, action, and handler
  - Wrap it in React cache for render-pass dedupe
  - Return a DTO such as `{ isAuth, userId }` instead of the raw session
- **Source:** https://nextjs.org/docs/app/guides/authentication
- **Also:** https://nextjs.org/docs/app/guides/authentication-with-cache-components

## NEXT-BP-042 — Set session cookies with httpOnly, secure, sameSite and an expiry, and delete them in an action

- **Severity:** must
- **When:** Creating, refreshing, or clearing a session cookie
- **Guidance:** A stateless session is a signed or encrypted value in a cookie, so the cookie flags are the whole security model: `httpOnly` keeps it away from JavaScript, `secure` limits it to HTTPS, `sameSite: 'lax'` blunts cross-site POSTs, and an explicit `expires` bounds its life. `cookies().set` and `.delete` are only allowed in a Server Action or Route Handler, and setting a cookie there re-renders the current page so the UI reflects the new value. Keep the helper that creates a session a plain server-only function: with `'use server'` it becomes an endpoint that anyone can call with any user id.
- **Avoid:** `document.cookie = ...`, or a session cookie without an expiry or sameSite
- **Prefer:** `cookieStore.set('session', session, { httpOnly: true, secure: true, sameSite: 'lax', expires, path: '/' })` inside an action
- **Checklist:**
  - Set the four attributes on every session cookie
  - Sign or encrypt the payload with a secret from the environment
  - Refresh the expiry on activity, and delete the cookie on logout
  - Never write cookies from a render body
  - Never put 'use server' on the function that creates a session

```ts
// app/lib/session.ts
import 'server-only'
import { cookies } from 'next/headers'
import { encrypt } from '@/app/lib/crypto'

// Call this from the login action, after the password check.
export async function createSession(userId: string) {
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  const session = await encrypt({ userId, expiresAt })
  const cookieStore = await cookies()
  cookieStore.set('session', session, {
    httpOnly: true,
    secure: true,
    expires: expiresAt,
    sameSite: 'lax',
    path: '/',
  })
}
```

- **Source:** https://nextjs.org/docs/app/guides/authentication
- **Also:** https://nextjs.org/docs/app/api-reference/functions/cookies

## NEXT-BP-043 — Protect static pages that share data between users with proxy, not only with the DAL

- **Severity:** must
- **When:** A prerendered page contains content only some visitors should see, such as a paywalled article
- **Guidance:** A DAL protects data fetched at request time. A static route shared between users is fetched at build time, so there is no per-request check to hook into. For those routes, filter in proxy: check the session cookie and rewrite or redirect unauthorized visitors before the cached page is served, and keep any user-specific fragment dynamic behind Suspense.
- **Avoid:** Relying on a build-time DAL call to gate a page that is statically rendered for everyone
- **Prefer:** A proxy matcher over the paywalled paths that redirects visitors without a valid session
- **Checklist:**
  - List statically rendered pages with restricted content
  - Add those paths to the proxy matcher
  - Redirect unauthorized visitors instead of rendering a partial page
  - Keep the personalized part in a dynamic component
- **Source:** https://nextjs.org/docs/app/guides/authentication
- **Also:** https://nextjs.org/docs/app/api-reference/file-conventions/proxy

## NEXT-BP-044 — Add session and role checks to every Route Handler, with distinct 401 and 403 responses

- **Severity:** must
- **When:** Exposing an API endpoint from app/api or route.ts
- **Guidance:** A Route Handler is a public HTTP endpoint with no implicit authentication. Do a two-tier check: verify the session exists and return 401 when it does not, then verify the role or ownership and return 403 when the caller is known but not permitted. Return a plain `Response` with the right status rather than throwing, and do not leak whether a resource exists to an anonymous caller.
- **Avoid:** A GET handler that returns database rows with no session check
- **Prefer:** A session read that returns null instead of redirecting, then a role check, returning `new Response(null, { status: 401 })` or 403
- **Checklist:**
  - Check the session first and answer 401 when missing
  - Check role or ownership and answer 403 when insufficient
  - Validate query and body input before querying
  - Return a Response from every path, including early exits

```ts
import { getSession, listAdminData } from '@/app/lib/dal'

// getSession() returns null without a session; it does not redirect like a page guard.
export async function GET() {
  const session = await getSession()
  if (!session) return new Response(null, { status: 401 })
  if (session.role !== 'admin') return new Response(null, { status: 403 })
  return Response.json(await listAdminData())
}
```

- **Source:** https://nextjs.org/docs/app/guides/authentication
- **Also:** https://nextjs.org/docs/app/api-reference/file-conventions/route
