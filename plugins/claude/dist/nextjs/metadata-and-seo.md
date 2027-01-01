# nextjs 16.5.2 — metadata-and-seo

Official best practices for next (metadata-and-seo). Read the linked upstream sources before implementing this area.

## NEXT-BP-052 — Use the static metadata export unless the value depends on request data

- **Severity:** should
- **When:** Adding title, description, or Open Graph fields to a layout or page
- **Guidance:** Export a `metadata` object when the values are known ahead of time, and reach for `generateMetadata` only when a value depends on params, a fetch, or a parent segment. Next.js resolves either form and emits the matching `<head>` tags, and metadata can be defined in both layouts and pages. Both functions run on the server only, so a Client Component cannot export them and duplicate `metadata` plus `generateMetadata` in one segment is not allowed.
- **Avoid:** `export async function generateMetadata()` that returns constants
- **Prefer:** `export const metadata: Metadata = { title, description }`, reserving generateMetadata for dynamic values
- **Checklist:**
  - Use the static object unless a value must be computed per request
  - Keep one of metadata or generateMetadata per segment
  - Remember fetch calls in generateMetadata are memoized with the rest of the route
  - Never export metadata from a file with 'use client'

```tsx
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Acme Store',
  description: 'Fast, static, and searchable.',
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return <>{children}</>
}
```

- **Source:** https://nextjs.org/docs/app/api-reference/functions/generate-metadata
- **Also:** https://nextjs.org/docs/app/getting-started/metadata-and-og-images

## NEXT-BP-053 — Set metadataBase once in the root layout so relative URLs resolve

- **Severity:** should
- **When:** Metadata fields contain URLs such as openGraph.images or alternates.canonical
- **Guidance:** `metadataBase` is typically set in the root layout and applies to URL-based metadata fields across all routes, so relative paths become absolute Open Graph and canonical URLs. When `generateMetadata` carries `'use cache'`, its return value must be serializable and `URL` instances are not supported by Cache Functions, so return `metadataBase` and other URLs as strings.
- **Avoid:** Relative `openGraph.images` paths with no metadataBase, or a `URL` object returned from a cached generateMetadata
- **Prefer:** `metadataBase: new URL(siteUrl)` in app/layout.tsx, and plain strings inside cached generators
- **Checklist:**
  - Define metadataBase in the root layout
  - Use absolute URLs or rely on the base for every social image
  - Return strings, not URL instances, from any cached generateMetadata
  - Check the rendered head tags for absolute URLs
  - Set alternates.canonical per page, not in the root layout

```ts
// app/layout.tsx
import type { Metadata } from 'next'

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL
if (!siteUrl) throw new Error('NEXT_PUBLIC_SITE_URL is not set')

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  openGraph: { images: '/og.png' },
}
```

- **Source:** https://nextjs.org/docs/app/api-reference/functions/generate-metadata
- **Also:** https://nextjs.org/docs/app/guides/upgrading/version-16

## NEXT-BP-054 — Declare title.default whenever you use title.template

- **Severity:** should
- **When:** Setting a title template on a layout for its child routes
- **Guidance:** `title.template` applies to child route segments and not to the segment that defines it, so a layout that sets only a template leaves its own page with no title. `title.default` is required whenever you add a template: the default is used by children that do not define their own title, and it augments the closest parent's template.
- **Avoid:** `metadata = { title: { template: '%s | Acme' } }` without a default
- **Prefer:** `title: { default: 'Acme', template: '%s | Acme' }` in the root layout
- **Checklist:**
  - Add title.default next to every title.template
  - Remember child pages set only the %s part
  - Check the root page title renders the default
  - Keep one template at the layout that owns the brand

```ts
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: {
    default: 'Acme',
    template: '%s | Acme',
  },
}
```

- **Source:** https://nextjs.org/docs/app/api-reference/functions/generate-metadata
- **Also:** https://nextjs.org/docs/app/api-reference/file-conventions/layout

## NEXT-BP-055 — Move themeColor, colorScheme, and viewport out of metadata into the viewport export

- **Severity:** should
- **When:** A layout still declares themeColor, colorScheme, or viewport inside the metadata object
- **Guidance:** Those three `metadata` fields are deprecated since Next.js 14. Use the separate `viewport` object or `generateViewport` function from the same segment; Next.js renders the default viewport meta tag from it, and you can tune it with `width`, `initialScale`, `maximumScale`, `userScalable`, and theme colors. In metadata they are ignored with a build warning, so the tags are missing from the page.
- **Avoid:** `export const metadata = { themeColor: '#000', viewport: 'width=device-width' }`
- **Prefer:** `export const viewport: Viewport = { themeColor: '#000', width: 'device-width', initialScale: 1 }`
- **Checklist:**
  - Search for themeColor, colorScheme, and viewport inside metadata objects
  - Move each to the viewport export of the same segment
  - Use generateViewport when the value depends on request data
  - Confirm the rendered meta tags

```ts
import type { Viewport } from 'next'

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#0f172a',
}
```

- **Source:** https://nextjs.org/docs/app/api-reference/functions/generate-viewport
- **Also:** https://nextjs.org/docs/app/api-reference/functions/generate-metadata

## NEXT-BP-056 — Use the file-based metadata conventions for sitemap, robots, manifest, and social images

- **Severity:** should
- **When:** The app needs a sitemap.xml, robots.txt, a web manifest, or Open Graph images
- **Guidance:** Convention files inside app replace hand-written static files: `sitemap.ts` and `robots.ts` export typed objects or functions, `manifest.ts` produces the web manifest, and `opengraph-image.tsx` with `ImageResponse` generates social cards, at build time unless they read request data. For dynamic segments the route params are promises, so `icon`, `apple-icon`, `opengraph-image`, `twitter-image`, and the sitemap `id` must be awaited in Next.js 16. Use `next/script` only for executable JavaScript, not for structured data.
- **Avoid:** Hand-maintaining public/robots.txt and public/sitemap.xml next to a dynamic site
- **Prefer:** app/robots.ts, app/sitemap.ts, app/manifest.ts, and app/opengraph-image.tsx with awaited params
- **Checklist:**
  - Replace static metadata files with the convention files in app/
  - Await params and id in the metadata image and sitemap routes
  - Call generateSitemaps when the sitemap exceeds one file
  - Keep social images in the route's own segment so metadata resolves automatically

```ts
// app/sitemap.ts
import type { MetadataRoute } from 'next'

export default function sitemap(): MetadataRoute.Sitemap {
  const base = process.env.SITE_URL
  if (!base) throw new Error('SITE_URL is not set')
  return [
    { url: `${base}/`, lastModified: new Date(), changeFrequency: 'weekly', priority: 1 },
    { url: `${base}/blog`, changeFrequency: 'daily', priority: 0.8 },
  ]
}
```

- **Source:** https://nextjs.org/docs/app/api-reference/file-conventions/metadata
- **Also:** https://nextjs.org/docs/app/api-reference/file-conventions/metadata/sitemap
- **Also:** https://nextjs.org/docs/app/api-reference/file-conventions/metadata/opengraph-image
- **Also:** https://nextjs.org/docs/app/api-reference/functions/generate-sitemaps

## NEXT-BP-057 — Render JSON-LD with a native script tag and escape the payload

- **Severity:** must
- **When:** A page carries schema.org structured data
- **Guidance:** Structured data is not executable code, so render it in a plain `<script type="application/ld+json">` in the layout or page rather than through `next/script`, which is optimized for loading JavaScript. `JSON.stringify` does not sanitize malicious strings, so replace `<` with `\u003c` before injecting the payload, or use a serializer such as serialize-javascript. Type the object with a package like schema-dts when you want compile-time checks.
- **Avoid:** `<Script type="application/ld+json">` or JSON.stringify injected without escaping `<`
- **Prefer:** A native script tag with `dangerouslySetInnerHTML` over a `<`-escaped JSON payload
- **Checklist:**
  - Render JSON-LD in the page or layout that describes the entity
  - Escape `<` in the serialized payload
  - Validate the markup with a rich results or schema validator
  - Keep the @type definitions in sync with the visible content

```tsx
<script
  type="application/ld+json"
  dangerouslySetInnerHTML={{
    __html: JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: product.name,
      image: product.image,
    }).replace(/</g, '\\u003c'),
  }}
/>
```

- **Source:** https://nextjs.org/docs/app/guides/json-ld
- **Also:** https://nextjs.org/docs/app/api-reference/components/script

## NEXT-BP-058 — Generate one sitemap per shard when a catalog outgrows a single file

- **Severity:** info
- **When:** The sitemap contains thousands of URLs
- **Guidance:** `generateSitemaps` returns the list of sitemap ids and Next.js serves each as its own `/sitemap/[id].xml`, which keeps one large catalog from producing a single giant file. The route receives the `id` param as a promise in Next.js 16 and must await it, then return only the entries for that shard. Link the shards from robots.ts so crawlers can discover them.
- **Avoid:** One sitemap.ts that generates tens of thousands of URLs at build time
- **Prefer:** generateSitemaps with sharded queries and awaited id params
- **Checklist:**
  - Return the shard ids from generateSitemaps
  - Await the id param in the shard route
  - Query only the rows for that shard
  - Reference the shards from robots.ts
- **Source:** https://nextjs.org/docs/app/api-reference/functions/generate-sitemaps
- **Also:** https://nextjs.org/docs/app/api-reference/file-conventions/metadata/sitemap
- **Also:** https://nextjs.org/docs/app/guides/upgrading/version-16
