# sveltekit 3.5.3 — load-functions

Official best practices for @sveltejs/kit (load-functions). Read the linked upstream sources before implementing this area.

## SVELTEKIT-BP-010 — Choose +page.server.js for secrets and +page.js for universal data

- **Applies to:** load functions
- **Severity:** must
- **When:** A route needs to fetch data before rendering
- **Guidance:** A +page.js (or +layout.js) load function runs on the server during SSR, again in the browser during hydration and on every client navigation, so it must not touch secrets or Node APIs. Use +page.server.js when the load needs the database, private environment variables or cookies: its result is serialised to the client and the function itself never ships. Both receive params, route, url, fetch, parent, depends, setHeaders and untrack. Only the server load also gets cookies, locals, platform, request and getClientAddress; the universal load gets data, the result of the server load.
- **Avoid:** Reading process.env secrets or querying the database from a universal +page.js load
- **Prefer:** +page.server.js for privileged work, +page.js only for public data and UI logic
- **Checklist:**
  - Any load touching secrets, DB or cookies lives in a .server.js file
  - Universal loads only use the provided fetch and public data
  - Universal loads do not import Node built-ins
  - Server loads return only what this user may see, in a form that devalue can serialise

```ts
// src/routes/orders/+page.server.js
import { error } from '@sveltejs/kit';
import { listOrders } from '#lib/server/orders.js';

export async function load({ locals }) {
	if (!locals.user) error(401, 'Sign in first');
	return { orders: await listOrders(locals.user.id) };
}

// src/routes/rates/+page.js (public data)
export async function load({ fetch }) {
	const res = await fetch('/api/public/rates');
	return { rates: await res.json() };
}
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/20-core-concepts/20-load.md#L175-L237

## SVELTEKIT-BP-011 — Return plain, serialisable data from server load functions

- **Applies to:** Server load return values
- **Severity:** must
- **When:** A load function returns fetched or computed data
- **Guidance:** Whatever a server load returns is serialised with devalue and sent to the browser. Functions, class instances and symbols make the request fail with load_not_serializable (response 500). Plain objects, arrays, Date, Map, Set, RegExp, URL, BigInt, typed arrays, repeated or cyclic references and promises (streamed) work. Convert database rows and ORM entities into plain objects explicitly, or register a custom class in the transport hook, and never return a secret you do not want the client to hold. The result of a universal load is not serialised.
- **Avoid:** return { user: ormEntity } where the entity has methods or hidden columns
- **Prefer:** Map rows to plain objects: return { users: rows.map((r) => ({ id: r.id, name: r.name })) }
- **Checklist:**
  - Every value in the returned object is serialisable
  - ORM entities are mapped to plain objects
  - No functions are returned, and class instances only with a transport hook
  - Sensitive columns are omitted before returning

```ts
import { db } from '#lib/server/db.js';

export async function load() {
	const rows = await db.user.findMany();
	return {
		users: rows.map((row) => ({ id: row.id, name: row.name })),
		fetchedAt: new Date()
	};
}
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/20-core-concepts/20-load.md#L202-L207
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/30-advanced/20-hooks.md#L372-L392

## SVELTEKIT-BP-012 — Declare load dependencies with depends() and rerun them with invalidate/refreshAll

- **Applies to:** Rerunning load functions
- **Severity:** should
- **When:** Data shown by a load can change because of a mutation elsewhere
- **Guidance:** A load function reruns when a params or url value that it read changes, when a parent load that it awaited reruns, and when one of its dependencies is invalidated: a key from depends('app:key') or, in a universal load only, a URL passed to fetch. A server load never tracks its fetches. After a mutation call invalidate('app:key') (or invalidate((url) => ...)) in the browser to rerun exactly those loads, or refreshAll() to rerun every load without wiping page.state. use:enhance already calls refreshAll() after a successful action. untrack() reads a value without creating a dependency.
- **Avoid:** Calling invalidateAll() after every save because dependencies were never declared
- **Prefer:** depends('app:orders') in load plus invalidate('app:orders') in the browser after the mutation
- **Checklist:**
  - Loads that depend on external stores declare depends('app:...')
  - Mutations made with fetch() invalidate the specific dependency key
  - refreshAll() is preferred over the deprecated invalidateAll()
  - untrack() wraps reads that must not create a dependency

```ts
// +page.server.js
import { listOrders } from '#lib/server/orders.js';

export async function load({ depends }) {
	depends('app:orders');
	return { orders: await listOrders() };
}

// +page.svelte
<script>
	import { invalidate } from '$app/navigation';

	let { data } = $props();

	async function save() {
		const res = await fetch('/api/orders', { method: 'POST' });
		if (res.ok) await invalidate('app:orders');
	}
</script>
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/20-core-concepts/20-load.md#L573-L700

## SVELTEKIT-BP-013 — Stream slow data by returning promises from server load functions

- **Applies to:** Streamed load promises
- **Severity:** should
- **When:** Part of the page data is slow and the rest is fast
- **Guidance:** A server load may return promises for the slow parts. SvelteKit renders the fast data first and streams the resolved values, so the page becomes interactive sooner; in the component, wrap the promise in {#await}. A promise that rejects before rendering starts is an unhandled rejection and stops the Node.js process: attach .catch(() => {}) to it (the fetch of the load event is already safe) and render the {:catch} branch. Streaming needs JavaScript: without it, and in the HTML of a prerendered page, only the pending state is visible. After streaming has started a promise can no longer set headers or redirect.
- **Avoid:** Awaiting every slow query before returning anything from load
- **Prefer:** const posts = loadPosts(); posts.catch(() => {}); return { user: await loadUser(), posts } and render {#await data.posts} in the page
- **Checklist:**
  - Slow fields are returned as unresolved promises, fast fields are awaited
  - Every streamed promise has a .catch() on the server
  - The component renders a pending state and an error state
  - Content that must work without JavaScript is awaited

```ts
// +page.server.js
import { getCurrentUser, getPosts } from '#lib/server/data.js';

export async function load() {
	const posts = getPosts(); // not awaited, so it is streamed
	posts.catch(() => {}); // an early rejection must not stop the server
	return { user: await getCurrentUser(), posts };
}

// +page.svelte
<script>
	let { data } = $props();
</script>

{#await data.posts}
	<p>Loading posts…</p>
{:then posts}
	<ul>{#each posts as post}<li>{post.title}</li>{/each}</ul>
{:catch}
	<p>The posts could not be loaded.</p>
{/await}
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/20-core-concepts/20-load.md#L494-L568

## SVELTEKIT-BP-014 — Avoid serial waterfalls: start independent requests before await parent()

- **Applies to:** load functions with parent()
- **Severity:** should
- **When:** A child load needs data from a layout load
- **Guidance:** SvelteKit runs all load functions of a page at the same time. await parent() makes the child load wait for the loads of its layouts, so everything after it starts late. Start independent requests first and combine them with Promise.all. A second await parent() returns the same data and costs nothing. If the child does not need layout data, do not call parent() at all: it also makes the child rerun whenever a parent load reruns.
- **Avoid:** const layout = await parent(); const res = await fetch(...) when the request does not need the layout data
- **Prefer:** const layoutPromise = parent(); const dataPromise = fetch(...); const [layout, data] = await Promise.all([layoutPromise, dataPromise])
- **Checklist:**
  - Requests that do not need the layout data start before await parent()
  - Independent requests run in parallel
  - parent() is only called when the layout data is actually used

```ts
export async function load({ parent, fetch }) {
	const layoutPromise = parent();
	const productPromise = fetch('/api/product').then((r) => r.json());
	const [layout, product] = await Promise.all([layoutPromise, productPromise]);
	return { user: layout.user, product };
}
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/20-core-concepts/20-load.md#L354-L422
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/20-core-concepts/20-load.md#L569-L572
