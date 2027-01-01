# sveltekit 3.5.3 — routing-and-layouts

Official best practices for @sveltejs/kit (routing-and-layouts). Read the linked upstream sources before implementing this area.

## SVELTEKIT-BP-005 — Name route files by role and let the directory tree define the URL

- **Applies to:** src/routes/**
- **Severity:** must
- **When:** Adding a page, layout, endpoint or error boundary
- **Guidance:** A route is a directory under src/routes whose role is decided by the +file suffix: +page.svelte renders HTML, +page.js/+page.server.js provide its load function, +layout.svelte wraps children with +layout.js/+layout.server.js data, +server.js is an HTTP endpoint, +error.svelte catches errors for that segment, and +page.svelte plus +server.js in the same directory is allowed and content negotiation picks one. Directories without a +file are only organisational.
- **Avoid:** Inventing +file names (+foo.svelte stops the build with route_file_reserved) or expecting a _components directory to be private: a +page.svelte in it is a route
- **Prefer:** One directory per URL segment with +page.svelte and an optional +page.server.js beside it
- **Checklist:**
  - Every routable directory contains +page.svelte or +server.js
  - Data loads use the +page.server.js / +layout.server.js suffix when they need the server
  - Endpoints use +server.js exporting GET/POST/etc
  - Route-private components sit next to the route without the + prefix

```ts
src/routes/
├── +layout.svelte
├── +layout.server.js
├── +page.svelte
├── blog/
│   ├── +page.svelte
│   ├── +page.server.js
│   └── [slug]/
│       ├── +page.svelte
│       └── +page.server.js
└── api/
    └── health/
        └── +server.js
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/20-core-concepts/10-routing.md#L5-L22
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/20-core-concepts/10-routing.md#L397-L404
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/20-core-concepts/10-routing.md#L442-L449
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/10-getting-started/30-project-structure.md#L36-L63

## SVELTEKIT-BP-006 — Use route parameters, rest parameters and matchers instead of parsing URLs

- **Applies to:** Dynamic route segments
- **Severity:** should
- **When:** A route depends on part of the URL path
- **Guidance:** Name dynamic directories [slug], catch-all directories [...rest] and optional segments [[lang]]. Validate constrained segments with a matcher: one file, src/params.js or src/params.ts, exports params = defineParams({ ... }) from '@sveltejs/kit/params'. A matcher is a function that returns the parsed value, or undefined when the segment does not match, or a Standard Schema. The returned value becomes the param, so do not return true or false: false also counts as a match. Invalid URLs then never reach the load function. The src/params directory of SvelteKit 2 is no longer read.
- **Avoid:** Catching every path with [...rest] and parsing the string inside load
- **Prefer:** A [slug] directory plus defineParams matcher for constrained formats
- **Checklist:**
  - Dynamic segments use the [param] directory syntax
  - All matchers live in one src/params.js with defineParams imported from '@sveltejs/kit/params'
  - Matchers return the value or undefined, never a boolean
  - Catch-all routes only where a nested path is genuinely free-form
  - Optional segments use double brackets [[optional]]

```ts
// src/params.js
import { defineParams } from '@sveltejs/kit/params';

export const params = defineParams({
	integer: (param) => (/^\d+$/.test(param) ? Number(param) : undefined)
});

// src/routes/items/[id=integer]/+page.svelte
// params.id is the number 5 for /items/5, and /items/abc is a 404
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/30-advanced/10-advanced-routing.md#L73-L130
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/60-appendix/35-migrating-to-sveltekit-3.md#L408-L429
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/30-advanced/10-advanced-routing.md#L6-L72

## SVELTEKIT-BP-007 — Use route groups and layout resets deliberately

- **Applies to:** (group) directories and +layout@.svelte
- **Severity:** should
- **When:** Different sections of the app need different chrome or shared layout data
- **Guidance:** A directory named (group) contributes layout nesting without adding a URL segment, so (marketing) and (app) can each own their own +layout.svelte while serving /about and /dashboard. To leave an outer layout, name the layout to keep after the @: +layout@(app).svelte or +page@(app).svelte, and +layout@.svelte or +page@.svelte for the root layout. The root layout itself always applies, so put section chrome into the groups. One directory cannot hold +layout.svelte and +layout@.svelte together (route_duplicate_files).
- **Avoid:** Prefixing URLs with /app/ just to get a different layout
- **Prefer:** (group) directories for layout-only nesting and @ resets for intentional opt-outs
- **Checklist:**
  - Groups use parentheses and add no URL segment
  - Each group owns the layout it needs
  - The root layout contains only what every page needs
  - Layout resets use +layout@.svelte or +page@.svelte and are commented
  - Shared data comes from +layout.server.js in the group root

```ts
src/routes/
├── +layout.svelte               ← applies to every page
├── (marketing)/
│   ├── +layout.svelte
│   ├── +page.svelte             → /
│   └── pricing/+page.svelte     → /pricing
└── (app)/
    ├── +layout.svelte
    ├── dashboard/+page.svelte   → /dashboard
    └── print/
        ├── +layout@.svelte      ← skips (app)/+layout.svelte, keeps the root layout
        └── +page.svelte         → /print
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/30-advanced/10-advanced-routing.md#L201-L318

## SVELTEKIT-BP-008 — Build every internal URL with resolve() and every asset URL with asset()

- **Applies to:** $app/paths
- **Severity:** should
- **When:** Linking to a route or referencing a file from the static directory
- **Guidance:** $app/paths exports resolve() for route IDs and pathnames and asset() for files in the static directory; both prefix the configured base path. In SvelteKit 3 the pathname forms no longer start with a slash (resolve('blog/hello')), only route IDs do (resolve('/blog/[slug]', { slug })), and asset('foo.png') drops the leading slash. The old base, assets and resolveRoute exports were removed.
- **Avoid:** Concatenating paths.base + '/foo' or hard-coding '/static/logo.png'
- **Prefer:** resolve('/blog/[slug]', { slug }) for routes and asset('logo.png') for static files
- **Checklist:**
  - No import of base, assets or resolveRoute from $app/paths
  - Route links are built with resolve()
  - Static file references are built with asset()
  - Types use Path and AssetPath rather than the removed Pathname/Asset

```svelte
<script>
	import { resolve, asset } from '$app/paths';

	let { slug } = $props();
</script>

<a href={resolve('/blog/[slug]', { slug })}>Read more</a>
<img src={asset('logo.png')} alt="Logo" />
<a href={resolve('about')}>About</a>
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/60-appendix/35-migrating-to-sveltekit-3.md#L169-L195
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/runtime/app/paths/server.js#L14-L28

## SVELTEKIT-BP-009 — Give each page its own <title> and meta through <svelte:head>

- **Applies to:** Page metadata
- **Severity:** should
- **When:** A route needs a distinct title, description or canonical URL
- **Guidance:** SvelteKit renders pages on the server, so metadata must be available without JavaScript. Emit it with <svelte:head> inside the page or layout (values derived from load data), which is rendered into the document head on the server. A <title> in the page replaces a <title> from the layout, but <meta> and <link> tags are not merged: a description in both the layout and the page is rendered twice.
- **Avoid:** Setting document.title inside onMount only, leaving crawlers with no title
- **Prefer:** <svelte:head><title>{data.title}</title></svelte:head> driven by server load data
- **Checklist:**
  - Each page emits its own title from load data
  - Meta description and og tags come from the same data source
  - No client-only document.title mutation is required for SEO
  - Layouts do not set meta tags that a page also sets

```svelte
<script>
	let { data } = $props();
</script>

<svelte:head>
	<title>{data.title}</title>
	<meta name="description" content={data.description} />
	<link rel="canonical" href={data.canonical} />
</svelte:head>
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/40-best-practices/20-seo.md#L7-L30
