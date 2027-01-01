# nextjs 16.5.2 — performance-and-images

Official best practices for next (performance-and-images). Read the linked upstream sources before implementing this area.

## NEXT-BP-059 — Always give next/image an intrinsic size or an explicit fill

- **Severity:** should
- **When:** Rendering a remote image, or any image whose dimensions are unknown
- **Guidance:** `next/image` needs `width` and `height` to reserve space and build the `srcset`. A remote source (`http://` or `https://`) requires both dimension props unless `fill` is set, and `fill` positions the image absolutely so the parent must provide the box, usually with `position: relative` and a size. Without the dimensions `next dev` throws, while a production build renders the image without reserved space, which causes layout shift.
- **Avoid:** `<Image src={remoteUrl} />` with neither width and height nor fill
- **Prefer:** `<Image src={src} width={1200} height={630} alt="..." />`, or `fill` inside a sized relative parent
- **Checklist:**
  - Supply width and height for every remote image
  - Use fill only inside a sized, relatively positioned parent
  - Set height: 'auto' when overriding width with the style prop
  - Add alt text that describes the image

```tsx
// heroUrl is a remote URL; its host must be listed in images.remotePatterns
<Image src={heroUrl} width={1200} height={630} alt="Mountain range at sunrise" />
```

- **Source:** https://nextjs.org/docs/app/api-reference/components/image
- **Also:** https://nextjs.org/docs/app/getting-started/images

## NEXT-BP-060 — Describe responsive breakpoints with sizes instead of shipping the largest image

- **Severity:** should
- **When:** An image fills a fluid container or changes size across breakpoints
- **Guidance:** `sizes` tells the browser how wide the image will be at each breakpoint so it can pick the right candidate from the generated `srcset`. A `fill` image without it is treated as `100vw`, so a small card downloads a file as wide as the screen. An image with `width` and no `sizes` gets only a 1x and a 2x candidate, whatever the layout does with it.
- **Avoid:** A full-width hero image with no sizes attribute
- **Prefer:** `sizes="(min-width: 1024px) 512px, 100vw"` that matches the real CSS layout
- **Checklist:**
  - Match sizes to the CSS breakpoints of the container
  - Use 100vw for edge-to-edge hero images
  - Check the srcset candidates in the network panel
  - Combine sizes with fill for responsive containers

```tsx
<Image
  src={hero}
  alt="Dashboard preview"
  fill
  sizes="(min-width: 1024px) 512px, 100vw"
  style={{ objectFit: 'cover' }}
/>
```

- **Source:** https://nextjs.org/docs/app/api-reference/components/image
- **Also:** https://nextjs.org/docs/app/getting-started/images

## NEXT-BP-061 — Replace the deprecated priority prop with preload on the LCP image only

- **Severity:** should
- **When:** An above-the-fold image should load before lazy loading would start it
- **Guidance:** Starting in Next.js 16 the `priority` property is deprecated. Use `preload` to preserve the preload behavior: `preload={true}` inserts a `<link>` in the head, and the default is `false`. If you only need to disable lazy loading, use `loading="eager"`. Preload exactly one image per page, the Largest Contentful Paint candidate; image loading defaults to `loading="lazy"`, so mark each image's role explicitly.
- **Avoid:** `<Image priority />` on every image above the fold
- **Prefer:** `preload` on the single LCP image and the default lazy loading elsewhere
- **Checklist:**
  - Grep for the deprecated priority prop and replace it
  - Mark only the LCP image with preload
  - Use loading="eager" where you only need to defeat lazy loading
  - Never combine preload with loading="eager" for two candidate images

```tsx
<Image
  src="/hero.jpg"
  alt="Product hero"
  width={1200}
  height={630}
  preload
/>
```

- **Source:** https://nextjs.org/docs/app/api-reference/components/image
- **Also:** https://nextjs.org/docs/app/guides/upgrading/version-16
- **Also:** https://nextjs.org/docs/app/getting-started/images

## NEXT-BP-062 — Allowlist image sources and qualities in next.config instead of relying on defaults

- **Severity:** must
- **When:** Images come from a remote host or you pass a non-default quality value
- **Guidance:** `images.qualities` is required from Next.js 16: the default allowlist is `[75]`, a `quality` prop that does not match falls back to the closest allowed value, and a direct API request with a disallowed quality returns 400 Bad Request. Configure allowed hosts with `remotePatterns`, which supports protocol, port, pathname, and search matching; the legacy `domains` option is deprecated because it cannot restrict protocol, port, or pathname. Omitting `search` or `pathname` implies the `**` wildcard.
- **Avoid:** `images: { domains: ['cdn.example.com'] }`, or `quality={90}` with the default qualities list
- **Prefer:** `remotePatterns` with explicit protocol, hostname, and pathname, plus `qualities` listing every value you use
- **Checklist:**
  - Replace every domains entry with a remotePatterns entry
  - Keep remotePatterns as narrow as the URLs in use
  - List each quality value the app passes in images.qualities
  - Remember minimumCacheTTL now defaults to 4 hours and a disallowed quality returns 400

```ts
import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'cdn.example.com', pathname: '/products/**' },
    ],
    qualities: [50, 75, 100],
  },
}

export default nextConfig
```

- **Source:** https://nextjs.org/docs/app/api-reference/config/next-config-js/images
- **Also:** https://nextjs.org/docs/app/api-reference/components/image
- **Also:** https://nextjs.org/docs/app/guides/upgrading/version-16

## NEXT-BP-063 — Self-host fonts with next/font and declare the subsets you preload

- **Severity:** should
- **When:** The app uses a Google font or a local font file
- **Guidance:** `next/font` downloads the font at build time and serves it from your own domain, so there is no request to Google at runtime and no layout shift from a late swap. Google Fonts are subset automatically, and without `subsets` while `preload` is true a Turbopack build silently skips the preload and a webpack build fails. Use a variable font where the family offers one, and attach the font to the root html or body through its `className` or `variable` export.
- **Avoid:** A `<link>` to fonts.googleapis.com in the document head
- **Prefer:** `Inter({ subsets: ['latin'], variable: '--font-inter' })` applied in the root layout
- **Checklist:**
  - Declare subsets for every Google font you preload
  - Apply the font on the root html or body element
  - Use the underscore form for multi-word names such as Roboto_Mono
  - Define multiple fonts as separate calls, not a shared object

```tsx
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

- **Source:** https://nextjs.org/docs/app/api-reference/components/font
- **Also:** https://nextjs.org/docs/app/getting-started/fonts

## NEXT-BP-064 — Code-split heavy client components with next/dynamic and keep them out of the initial bundle

- **Severity:** should
- **When:** A component is large, is a chart or editor, or only renders after an interaction
- **Guidance:** `next/dynamic` splits a component into its own chunk and loads it on demand. A component that renders only after an interaction or from browser-only state is not part of prerendering, so it stays out of the server render without needing `ssr: false`. Wrap the state update that shows the component in a transition so a later Suspense or loading.js boundary in the tree cannot replace the UI you already showed with a fallback.
- **Avoid:** A static import of a charting library in a Client Component used on one page
- **Prefer:** `const Chart = dynamic(() => import('./chart'), { loading: () => <Skeleton /> })`
- **Checklist:**
  - Identify client-only heavy dependencies in the bundle analysis
  - Load them with next/dynamic and a matching loading fallback
  - Wrap the render trigger in a transition
  - Keep dynamic imports out of the server-rendered critical path

```tsx
import dynamic from 'next/dynamic'

const Chart = dynamic(() => import('./chart'), {
  loading: () => <div className="h-64 animate-pulse" />,
})

export function Panel({ show }: { show: boolean }) {
  return show ? <Chart /> : null
}
```

- **Source:** https://nextjs.org/docs/app/guides/lazy-loading
- **Also:** https://nextjs.org/docs/app/guides/package-bundling

## NEXT-BP-065 — Control third-party scripts with next/script strategies and never rely on the worker strategy

- **Severity:** must
- **When:** Adding analytics, consent, or other third-party JavaScript to a page
- **Guidance:** `next/script` moves a script out of the critical path according to its strategy: `beforeInteractive` for code that must run before the page is interactive, `afterInteractive` (the default) for analytics, and `lazyOnload` for low-priority scripts. A `beforeInteractive` script is always injected into the head regardless of where you place the component, and it should live in the root layout. The `worker` strategy is not stable and does not work with the App Router.
- **Avoid:** `strategy="worker"`, or a raw `<script>` tag for an analytics provider
- **Prefer:** `<Script src={...} strategy="afterInteractive" />` and beforeInteractive only in the root layout
- **Checklist:**
  - Pick the latest-loading strategy that still works for each script
  - Keep beforeInteractive scripts in the root layout only
  - Pass onLoad and onReady only from a Client Component; onLoad does not work with beforeInteractive
  - Never use the worker strategy in the App Router

```tsx
'use client'
import Script from 'next/script'

export function Analytics({ src }: { src: string }) {
  return <Script src={src} strategy="afterInteractive" onReady={() => window.analytics?.init('key')} />
}
```

- **Source:** https://nextjs.org/docs/app/api-reference/components/script
- **Also:** https://nextjs.org/docs/app/guides/scripts
