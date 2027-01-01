# nextjs 16.5.2 — security-and-deployment

Official best practices for next (security-and-deployment). Read the linked upstream sources before implementing this area.

## NEXT-BP-066 — Validate environment variables at startup and never prefix a secret with NEXT_PUBLIC_

- **Severity:** must
- **When:** A module reads process.env for a database URL, API key, or session secret
- **Guidance:** Next.js loads `.env*` files into `process.env` and inlines every `NEXT_PUBLIC_` variable into the client bundle, so that prefix is a publish switch, not a convenience. Keep `.env` files out of version control, load them from the project root (not from `src/`), and read and validate the values a module needs once at module scope so a missing secret fails at build or boot instead of at the first request. `NODE_ENV` accepts only `production`, `development`, and `test`.
- **Avoid:** `NEXT_PUBLIC_STRIPE_SECRET`, or a `process.env.X!` used deep inside a request handler with no validation
- **Prefer:** A validated `env` module imported at the top of the files that need it, with secrets read only in server modules
- **Checklist:**
  - Confirm .env files are git-ignored
  - Rename any NEXT_PUBLIC_ variable that is actually secret
  - Fail fast when a required variable is missing
  - Keep .env.test committed while .env.test.local stays ignored

```ts
// env.ts
import 'server-only'

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Missing environment variable: ${name}`)
  return value
}

export const env = {
  databaseUrl: required('DATABASE_URL'),
  sessionSecret: required('SESSION_SECRET'),
}
```

- **Source:** https://nextjs.org/docs/app/guides/environment-variables
- **Also:** https://nextjs.org/docs/app/guides/data-security

## NEXT-BP-067 — Taint private objects and values so they cannot be serialized to the client

- **Severity:** should
- **When:** A Server Component passes objects that may contain tokens, passwords, or whole user records
- **Guidance:** React's taint APIs block secrets from reaching a Client Component: `experimental_taintObjectReference` for an entire object and `experimental_taintUniqueValue` for a specific string such as a token. Enable them with `experimental.taint` in the config. A copy or a derived value is not tainted. Tainting is a second layer of defence and produces a runtime error rather than a filtered value, so the primary fix is still to trim data in the Data Access Layer and pass a DTO.
- **Avoid:** Relying on taint alone to sanitize a session object before passing it to a client provider
- **Prefer:** A trimmed DTO from the DAL, with taint on the fields that must never leave the server
- **Checklist:**
  - Enable experimental.taint in next.config
  - Taint the session object or the token value in the DAL
  - Still return only the fields the UI renders
  - Add a test that rendering the tainted value throws

```ts
// lib/dal.ts — needs experimental: { taint: true } in next.config
import 'server-only'
import { experimental_taintObjectReference as taintObjectReference } from 'react'
import { db } from '@/lib/db'

export async function getUser(id: string) {
  const user = await db.user.findUnique({ where: { id } })
  if (!user) return null
  taintObjectReference('Do not pass the whole user to the client', user)
  return { id: user.id, name: user.name }
}
```

- **Source:** https://nextjs.org/docs/app/guides/data-security
- **Also:** https://nextjs.org/docs/app/api-reference/config/next-config-js/taint

## NEXT-BP-068 — Generate a CSP nonce per request in proxy and drop unsafe-eval outside development

- **Severity:** should
- **When:** Serving a strict Content-Security-Policy with nonce-based script-src
- **Guidance:** A nonce must be unpredictable and unique for every request, so it can only be produced when the page is rendered per request: adding nonces requires dynamic rendering. Generate the nonce in proxy, set the CSP header on the response, and pass the nonce through to the scripts that need it. `'unsafe-eval'` is required in development because React uses eval for error reconstruction, and it is not required in production, where neither React nor Next.js use eval by default.
- **Avoid:** A static nonce baked into the config, or shipping 'unsafe-eval' to production
- **Prefer:** `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'` set from proxy, with unsafe-eval gated on NODE_ENV
- **Checklist:**
  - Build the nonce from crypto.randomUUID() in proxy
  - Attach the CSP header on the response the proxy returns
  - Gate 'unsafe-eval' on NODE_ENV === 'development'
  - Accept that nonce-based CSP opts the route into dynamic rendering
  - Keep the header value on one line; a line break makes every request fail

```ts
// proxy.ts
import { NextResponse, type NextRequest } from 'next/server'

export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64')
  const isDev = process.env.NODE_ENV === 'development'
  // One line: a header value with a line break throws.
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' ${isDev ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join('; ')
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set('content-security-policy', csp)
  return NextResponse.next({
    request: { headers: requestHeaders },
    headers: { 'content-security-policy': csp },
  })
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)'],
}
```

- **Source:** https://nextjs.org/docs/app/guides/content-security-policy
- **Also:** https://nextjs.org/docs/app/api-reference/file-conventions/proxy

## NEXT-BP-069 — Ship security headers from next.config headers() or the proxy, and drop x-powered-by

- **Severity:** should
- **When:** Hardening responses with HSTS, frame options, or a referrer policy
- **Guidance:** Static response headers belong in the `headers()` function of next.config, which runs before filesystem routes and applies to every matched path; per-request headers such as a nonce belong in proxy. Each entry needs a `source` and a non-empty list of key/value pairs. Next.js adds an `x-powered-by` header by default, so set `poweredByHeader: false` unless you have a reason to advertise the framework, and use `crossOrigin` when scripts need explicit cross-origin credentials.
- **Avoid:** A proxy that only sets static headers, or leaving x-powered-by enabled on a hardened deployment
- **Prefer:** Static headers in next.config headers() with poweredByHeader: false, dynamic headers in proxy
- **Checklist:**
  - Move static security headers into next.config headers()
  - Set poweredByHeader: false
  - Give every header entry a non-empty key/value list
  - Keep nonce and per-request headers in proxy

```ts
import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
    ]
  },
}

export default nextConfig
```

- **Source:** https://nextjs.org/docs/app/api-reference/config/next-config-js/headers
- **Also:** https://nextjs.org/docs/app/api-reference/config/next-config-js/poweredByHeader
- **Also:** https://nextjs.org/docs/app/api-reference/config/next-config-js/crossOrigin

## NEXT-BP-070 — Treat public/ as public: serve static assets only and keep metadata files in app/

- **Severity:** must
- **When:** Adding a downloadable file, an image, or robots.txt to the project
- **Guidance:** Files in `public` are served from the base URL and are world-readable, so nothing secret, private, or user-uploaded belongs there. Next.js cannot safely cache these assets because they may change; the default headers are `Cache-Control: public, max-age=0`. For static metadata files such as robots.txt or favicons, use the special metadata files inside `app` instead of the public folder.
- **Avoid:** A private API dump or an unauthenticated upload directory under public/
- **Prefer:** Only publishable assets in public/, with robots and icons declared through app/ metadata conventions
- **Checklist:**
  - Audit public/ for anything that should require authentication
  - Move robots.txt and favicon declarations into app/
  - Use a CDN or a signed URL for user content
  - Remember public assets are served with max-age=0 by default
- **Source:** https://nextjs.org/docs/app/api-reference/file-conventions/public-folder
- **Also:** https://nextjs.org/docs/app/api-reference/file-conventions/metadata

## NEXT-BP-071 — Configure standalone output, a shared cache handler, and a deploymentId before self-hosting

- **Severity:** should
- **When:** Running `next build` and deploying the output yourself, in Docker or across several instances
- **Guidance:** `output: 'standalone'` copies only the files needed for production into `.next/standalone` with a minimal server.js, which does not copy `public` or `.next/static`, so copy those two yourself. It does contain copies of `.env` and `.env.production`, so keep secrets out of those files or delete the copies before you build an image. Run more than one instance and you need a shared cache handler for `'use cache: remote'`, one `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` shared by every instance, and a `deploymentId` (or `NEXT_DEPLOYMENT_ID`) so version skew protection keeps clients on matching assets.
- **Avoid:** Scaling standalone builds without a shared cache handler, or letting each build generate its own action key
- **Prefer:** output: 'standalone', a configured cacheHandlers entry, a fixed encryption key, and a per-release deploymentId
- **Checklist:**
  - Set output: 'standalone' and copy public and .next/static into the image
  - Point cacheHandlers at shared storage
  - Distribute one NEXT_SERVER_ACTIONS_ENCRYPTION_KEY across instances
  - Set deploymentId per release for version skew protection
  - Delete .env and .env.production from .next/standalone, or keep only non-secret defaults in them

```ts
import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  output: 'standalone',
  deploymentId: process.env.RELEASE_ID,
}

export default nextConfig
```

- **Source:** https://nextjs.org/docs/app/guides/self-hosting
- **Also:** https://nextjs.org/docs/app/api-reference/config/next-config-js/output
- **Also:** https://nextjs.org/docs/app/api-reference/config/next-config-js/deploymentId

## NEXT-BP-072 — Know what a static export cannot do before choosing output: export

- **Severity:** must
- **When:** Building for static hosting with `output: 'export'`
- **Guidance:** A static export produces HTML, CSS, and JS with no Next.js server at request time, so anything that needs one is unsupported: dynamic routes without `generateStaticParams`, Route Handlers that rely on the request, cookies, rewrites, redirects, headers, Proxy, ISR, Draft Mode, Server Actions, intercepting routes, and Image Optimization through the default loader. Server Actions, intercepting routes, `cookies()` and a dynamic route without params fail the build. Proxy, headers, redirects and rewrites are only dropped with a warning, so an access check in them is gone. Cache Components and Partial Prefetching are not supported with static exports either, and built-in i18n conflicts with `output: 'export'` at build time.
- **Avoid:** Adding a Server Action or a Proxy file to an `output: 'export'` project
- **Prefer:** Static-only features, `generateStaticParams` for every dynamic route, and an image loader or `unoptimized` images
- **Checklist:**
  - Disable cacheComponents and partialPrefetching for static export
  - Give every dynamic route a generateStaticParams
  - Remove cookies, Proxy, rewrites, redirects, and headers usage
  - Configure a custom image loader or unoptimized images
- **Source:** https://nextjs.org/docs/app/guides/static-exports
- **Also:** https://nextjs.org/docs/app/api-reference/config/next-config-js/output
- **Also:** https://nextjs.org/docs/app/guides/deploying-to-platforms
