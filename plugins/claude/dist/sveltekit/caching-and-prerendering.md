# sveltekit 3.5.3 — caching-and-prerendering

Official best practices for @sveltejs/kit (caching-and-prerendering). Read the linked upstream sources before implementing this area.

## SVELTEKIT-BP-024 — Opt routes into prerendering explicitly

- **Applies to:** +page.js / +layout.js page options
- **Severity:** should
- **When:** A page's HTML can be generated at build time
- **Guidance:** Export const prerender = true from a +page.js or +layout.js to render the route at build time. SvelteKit follows links from the routes without parameters. For parameterised pages that no prerendered page links to, export an entries() function from the route that returns the params objects; without it the build stops with prerender_unseen_routes. Use prerender = 'auto' when other values should still be rendered by the server. Pages with form actions or user-specific content cannot be prerendered. In SvelteKit 3 the origin used for prerendering is configured with paths.origin — the old prerender.origin option was removed.
- **Avoid:** Assuming every page is static, or setting prerender: { origin } in the config
- **Prefer:** export const prerender = true and an entries() function for parameterised routes
- **Checklist:**
  - Static routes export prerender = true
  - Parameterised routes export entries() unless every page is linked
  - paths.origin is configured instead of prerender.origin
  - No prerendered page has actions or depends on the visitor

```ts
// src/routes/blog/[slug]/+page.js
export const prerender = true;

export async function entries() {
	const posts = await getPosts();
	return posts.map((post) => ({ slug: post.slug }));
}

// vite.config.js → sveltekit({ paths: { origin: 'https://example.com' } })
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/20-core-concepts/40-page-options.md#L12-L117
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/exports/vite/public.d.ts#L319-L332

## SVELTEKIT-BP-025 — Set Cache-Control through setHeaders in server loads

- **Applies to:** load({ setHeaders })
- **Severity:** should
- **When:** A server load produces a response that can be cached
- **Guidance:** Load functions receive setHeaders(headers), which takes an object with Cache-Control and other response headers. In a universal load it works only during SSR. Pair a short max-age with stale-while-revalidate for pages and use private/no-store for authenticated content. Headers set in a load are applied to the page response, not to individual fetch calls. Each header can be set only once per request, also across layouts (header_already_set), and set-cookie is refused: use the cookies API.
- **Avoid:** Adding CDN cache rules blind to what the page depends on, letting private data be cached
- **Prefer:** setHeaders({ 'cache-control': 'public, max-age=60, stale-while-revalidate=300' })
- **Checklist:**
  - Public pages declare an explicit cache policy
  - Authenticated responses set private or no-store
  - Cache duration matches how often the underlying data changes
  - Only one load of the page sets cache-control

```ts
export async function load({ setHeaders, fetch }) {
	setHeaders({
		'cache-control': 'public, max-age=60, stale-while-revalidate=300'
	});
	const res = await fetch('/api/products');
	return { products: await res.json() };
}
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/20-core-concepts/20-load.md#L329-L353

## SVELTEKIT-BP-026 — Preload data on hover or tap and handle preloadData error results

- **Applies to:** data-sveltekit-preload-data and $app/navigation preloadData
- **Severity:** should
- **When:** Navigations should feel instant without blocking first render
- **Guidance:** Add data-sveltekit-preload-data="hover" (or "tap") to links or to a parent element, usually <body> in src/app.html, so SvelteKit starts loading the next page's code and data on intent. Switch it off for a link with data-sveltekit-preload-data="false". Programmatic preloadData(href) resolves with type loaded, redirect or error, each with a status, so handle all three. For a URL outside the app it rejects with preload_url_outside_app.
- **Avoid:** Calling preloadData() and assuming the result is always type 'loaded'
- **Prefer:** data-sveltekit-preload-data="hover" on <body> in src/app.html plus explicit error branches in code
- **Checklist:**
  - Preloading is enabled in app.html or at the link level
  - preloadData results handle loaded, redirect and error
  - Links with side effects such as logout set data-sveltekit-preload-data="false"
  - No output.preloadStrategy option remains, because it stops the build

```svelte
<!-- src/app.html -->
<body data-sveltekit-preload-data="hover">
	<div style="display: contents">%sveltekit.body%</div>
</body>

<!-- a component -->
<script>
	import { preloadData } from '$app/navigation';

	let preview = $state();

	async function show() {
		const result = await preloadData('/blog/hello');
		if (result.type === 'loaded') preview = result.data;
		else if (result.type === 'redirect') location.assign(result.location);
		else console.error(result.status, result.error);
	}
</script>

<button onclick={show}>Preview</button>
<a href="/logout" data-sveltekit-preload-data="false">Log out</a>
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/30-advanced/30-link-options.md#L12-L44
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/60-appendix/35-migrating-to-sveltekit-3.md#L152-L168
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/runtime/client/client.js#L2737-L2782

## SVELTEKIT-BP-027 — Detect new deployments with updated.current and version settings

- **Applies to:** $app/state updated and version config
- **Severity:** should
- **When:** Users keep long-lived tabs open while you deploy new versions
- **Guidance:** updated in $app/state exposes current (true when a newer deployment is detected) and check() to poll manually. SvelteKit 3 detects new versions on data-fetching navigations, remote function calls, tab focus and a polling interval that defaults to one hour (the version.pollInterval option). React to updated.current by offering a reload prompt instead of forcing a refresh that could discard form state.
- **Avoid:** Polling an endpoint yourself every few seconds to compare build ids
- **Prefer:** Read updated.current and prompt the user to reload; SvelteKit already checks on focus
- **Checklist:**
  - version.name, if set, is a fixed value of the build such as the commit hash
  - version.pollInterval is tuned to the deployment cadence
  - The UI offers a non-destructive reload prompt
  - Form state is not silently discarded on reload

```svelte
<script>
	import { updated } from '$app/state';
</script>

{#if updated.current}
	<div role="status">
		A new version is available. <button onclick={() => location.reload()}>Reload</button>
	</div>
{/if}
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/60-appendix/35-migrating-to-sveltekit-3.md#L211-L221
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/exports/vite/public.d.ts#L536-L586
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/runtime/app/state/client.svelte.js#L143-L180
