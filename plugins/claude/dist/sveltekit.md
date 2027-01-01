# sveltekit 3.5.3

These checks apply to @sveltejs/kit 3.5.3. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include errorStatusRange, redirectStatusRange, removedAppStores, removedServiceWorkerModule, removedLibAlias, removedNodePolyfills, deprecatedAppEnvironment, deprecatedEnvModules, deprecatedJsonTextHelpers, deprecatedShallowStateHelpers, deprecatedInvalidateAll, removedGotoOptions, deprecatedGotoOptions.

https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/20-core-concepts/10-routing.md#L397-L406
https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/test/apps/basics/test/playwright/client.test.js#L1412-L1425
https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/exports/vite/index.js#L165-L176
https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/core/config/index.js#L172-L195
https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/core/config/options.js#L115-L151
https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/core/sync/create_manifest_data/index.js#L174-L181
## SVELTEKIT-001

Advisory only. This check cannot block a change.

The consumer Node.js engine declaration must overlap the range supported by @sveltejs/kit 3.
Use Node.js 22.17 or newer, or pin a SvelteKit 2 release that supports your runtime.

https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/package.json#L197-L199

## SVELTEKIT-002

error(status) throws invalid_error_status on the server unless the status is a number between 400 and 599
Pass an HTTP error status in the 400-599 range, for example error(404, 'Not found').

https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/exports/index.js#L83-L86
https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/exports/index.spec.js#L211-L217

## SVELTEKIT-003

redirect(status, location) throws invalid_redirect_status on the server unless the status is a number between 300 and 308
Use a redirect status such as 303 (See Other), 307 or 308.

https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/exports/index.js#L129-L132
https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/exports/index.spec.js#L219-L231

## SVELTEKIT-013

Advisory only. This check cannot block a change.

The goto options keepFocus and noScroll were replaced by reset: false and throw goto_options_removed in development builds.
Pass { reset: false } to keep focus and scroll position instead of keepFocus/noScroll.

https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/runtime/client/client.js#L2642-L2644

## SVELTEKIT-014

Advisory only. This check cannot block a change.

The goto options replaceState and invalidateAll were renamed to replace and refreshAll and warn in development builds.
Pass { replace: true } or { refreshAll: true } instead of replaceState/invalidateAll.

https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/runtime/client/client.js#L2637-L2667

## SVELTEKIT-004

Advisory only. This check cannot block a change.

$app/stores was removed in SvelteKit 3; its exports are stubs that throw app_stores_removed when they are called or subscribed to.
Import page, navigating and updated from '$app/state' instead and drop the $ prefix.

https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/runtime/app/stores.js#L1-L20

## SVELTEKIT-005

$service-worker was removed in SvelteKit 3 and importing it fails the build with module_removed_service_worker.
Use version from '$app/env', assets/immutable/prerendered from '$app/manifest' and resolve from '$app/paths'.

https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/exports/vite/index.js#L83-L87

## SVELTEKIT-006

Advisory only. This check cannot block a change.

The default $lib alias was removed in SvelteKit 3 (importing it fails with module_removed_lib unless the project re-adds $lib with the deprecated alias option).
Declare a #lib subpath import in package.json and import '#lib/...' (with the file extension).

https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/exports/vite/index.js#L78-L82

## SVELTEKIT-007

@sveltejs/kit/node/polyfills was removed in SvelteKit 3; the package exports map no longer exposes that subpath.
Delete the polyfill import and run on a supported Node.js version (>=22.17).

https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/package.json#L150-L195

## SVELTEKIT-008

Advisory only. This check cannot block a change.

$app/environment is deprecated in SvelteKit 3 in favour of $app/env and warns in development builds.
Import browser, building, dev and version from '$app/env'.

https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/runtime/app/environment/index.js#L1-L7

## SVELTEKIT-009

Advisory only. This check cannot block a change.

The $env/* modules are deprecated in SvelteKit 3 in favour of $app/env/private and $app/env/public and warn in development builds.
Declare the variables in src/env.ts with defineEnvVars and import them by name from '$app/env/private' or '$app/env/public'.

https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/runtime/env/static/private.js#L1-L7

## SVELTEKIT-010

Advisory only. This check cannot block a change.

json() and text() are deprecated in SvelteKit 3.
Return Response.json(data, init) or new Response(text, init) from endpoints.

https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/exports/index.js#L153-L186

## SVELTEKIT-011

Advisory only. This check cannot block a change.

pushState() and replaceState() are deprecated in SvelteKit 3 and warn in development builds.
Call goto(url, { state, shallow: true }) or goto(url, { state, shallow: true, replace: true }).

https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/runtime/client/client.js#L2858-L2886

## SVELTEKIT-012

Advisory only. This check cannot block a change.

invalidateAll() is deprecated in SvelteKit 3 because it resets page.state; refreshAll() does not.
Use refreshAll() from '$app/navigation'.

https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/runtime/client/client.js#L2717-L2722

## Best practices

Architectural and usage practices backed by official upstream documentation for @sveltejs/kit. Follow these before designing schemas, modules, or integrations.

### Core practices

#### SVELTEKIT-BP-001 — Configure SvelteKit inside vite.config with the sveltekit() plugin

- **Applies to:** SvelteKit 3 projects
- **Severity:** must
- **When:** Creating or upgrading a project's build configuration
- **Guidance:** SvelteKit 3 no longer reads svelte.config.js: with that file present every Vite command stops with config_file_unsupported. Project options that used to live under config.kit.* are now top-level arguments to the sveltekit() plugin from '@sveltejs/kit/vite', next to options such as compilerOptions and adapter, and inside the same defineConfig() call as other Vite plugins. A kit key is rejected (config_kit_namespace). Anything that is not a SvelteKit option is forwarded to vite-plugin-svelte.
- **Avoid:** Keeping svelte.config.js with a kit: { ... } block
- **Prefer:** sveltekit({ adapter: adapter(), compilerOptions: {...}, experimental: {...} }) inside plugins[]
- **Checklist:**
  - svelte.config.js is deleted and its options moved into vite.config.js
  - The sveltekit() plugin is imported from '@sveltejs/kit/vite'
  - SvelteKit options are passed as plugin arguments, not under a kit key
  - vite-plugin-svelte options (e.g. inspector) are passed to the same plugin call

```ts
// vite.config.js
import { defineConfig } from 'vite';
import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-node';

export default defineConfig({
	plugins: [
		sveltekit({
			adapter: adapter(),
			compilerOptions: { experimental: { async: true } },
			experimental: { remoteFunctions: true }
		})
	]
});
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/60-appendix/35-migrating-to-sveltekit-3.md#L25-L72
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/exports/vite/public.d.ts#L14-L36

#### SVELTEKIT-BP-002 — Read reactive app state from $app/state instead of stores

- **Applies to:** $app/state
- **Severity:** must
- **When:** A component needs the current page, navigation status or deployment version
- **Guidance:** $app/state exports page, navigating and updated as fine-grained Svelte 5 state, so read them without the store $ prefix. page.url is typed as ReadonlyURL: copy it with new URL(page.url.href) before you change searchParams. $app/stores was removed: the module still resolves, but getStores() and every subscription, so also $page, throw app_stores_removed. $navigating on the new object also fails at runtime (store.subscribe is not a function).
- **Avoid:** import { page } from '$app/stores' and reading $page.url
- **Prefer:** import { page, navigating, updated } from '$app/state'
- **Checklist:**
  - No import from '$app/stores' remains
  - Values are read directly (page.url.pathname) without the $ prefix
  - page.url is copied before any mutation
  - updated.current is used to prompt for a new deployment

```svelte
<script>
	import { page, navigating } from '$app/state';

	const filter = $derived(page.url.searchParams.get('filter') ?? 'all');
</script>

<p>Path: {page.url.pathname}</p>
{#if navigating.to}<p>Loading…</p>{/if}
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/60-appendix/35-migrating-to-sveltekit-3.md#L200-L221
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/60-appendix/35-migrating-to-sveltekit-3.md#L222-L233

#### SVELTEKIT-BP-003 — Declare a #lib subpath import in package.json instead of the removed $lib alias

- **Applies to:** package.json imports
- **Severity:** must
- **When:** Importing project-local modules from src/lib
- **Guidance:** SvelteKit 3 stops generating the $lib alias; importing it now fails the build with module_removed_lib. Declare the alias in the package.json imports field using Node subpath imports so Vite and TypeScript resolve it natively. Write the file extension in the specifier (#lib/foo.js instead of $lib/foo): Vite also finds the file without it, but TypeScript and Node.js do not.
- **Avoid:** import { thing } from '$lib/thing'
- **Prefer:** imports: { "#lib": "./src/lib/index.js", "#lib/*": "./src/lib/*" } and import from '#lib/thing.js'
- **Checklist:**
  - package.json declares the #lib subpath imports
  - Every $lib import is rewritten to #lib with an explicit extension
  - tsconfig.json extends $app/tsconfig, which resolves the imports field (moduleResolution bundler)
  - No files.lib option remains in the SvelteKit config

```json
// package.json
{
	"imports": {
		"#lib": "./src/lib/index.js",
		"#lib/*": "./src/lib/*"
	}
}

// src/routes/+page.svelte
<script>
	import { formatDate } from '#lib/format.js';
</script>
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/60-appendix/35-migrating-to-sveltekit-3.md#L73-L94

#### SVELTEKIT-BP-004 — Keep server-only code behind explicit module boundaries

- **Applies to:** +page.server.js, *.server.js and $app/server
- **Severity:** must
- **When:** Code touches secrets, the database or Node-only APIs
- **Guidance:** SvelteKit separates universal code (shipped to the browser) from server-only code. Database clients, private environment variables and Node built-ins belong in +page.server.js, +layout.server.js, +server.js, hooks.server.js, remote functions, or modules marked as server-only: a file name with a server segment (db.server.js, server.js) or a server directory outside src/routes and static. Importing such a module, $app/env/private or $app/server from browser code stops the build with server_only_import. A secret in a module without that mark is shipped to the browser without any warning.
- **Avoid:** Keeping a secret or a database client in a normal module such as src/lib/db.js that a +page.js file or a component also imports
- **Prefer:** Put secrets and DB access in +page.server.js or *.server.js and pass only serialised data to the page
- **Checklist:**
  - Secret reads happen in $app/env/private or server-only modules
  - Server-only modules are never imported by components or +page.js/+layout.js
  - Remote functions from $app/server never expose raw DB handles to the client
  - No secret sits in a module without the server mark, because the build does not report it

```ts
// src/lib/server/db.js
import pg from 'pg';
import { DATABASE_URL } from '$app/env/private';

export const db = new pg.Pool({ connectionString: DATABASE_URL });

// src/routes/admin/+page.server.js
import { error } from '@sveltejs/kit';
import { db } from '#lib/server/db.js';

export async function load({ locals }) {
	if (!locals.user?.admin) error(403, 'Forbidden');
	const { rows } = await db.query('SELECT id FROM orders');
	return { rows: rows.map((r) => ({ id: r.id })) };
}
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/30-advanced/50-server-only-modules.md#L7-L68
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/60-appendix/35-migrating-to-sveltekit-3.md#L592-L601

### Topic guides

Before working on a topic below, use Read on the corresponding topic guide next to this file:

#### routing-and-layouts (`sveltekit/routing-and-layouts.md`)

- **SVELTEKIT-BP-005**: Name route files by role and let the directory tree define the URL
- **SVELTEKIT-BP-006**: Use route parameters, rest parameters and matchers instead of parsing URLs
- **SVELTEKIT-BP-007**: Use route groups and layout resets deliberately
- **SVELTEKIT-BP-008**: Build every internal URL with resolve() and every asset URL with asset()
- **SVELTEKIT-BP-009**: Give each page its own <title> and meta through <svelte:head>

#### load-functions (`sveltekit/load-functions.md`)

- **SVELTEKIT-BP-010**: Choose +page.server.js for secrets and +page.js for universal data
- **SVELTEKIT-BP-011**: Return plain, serialisable data from server load functions
- **SVELTEKIT-BP-012**: Declare load dependencies with depends() and rerun them with invalidate/refreshAll
- **SVELTEKIT-BP-013**: Stream slow data by returning promises from server load functions
- **SVELTEKIT-BP-014**: Avoid serial waterfalls: start independent requests before await parent()

#### form-actions (`sveltekit/form-actions.md`)

- **SVELTEKIT-BP-015**: Handle form submissions with named actions and return fail() for invalid input
- **SVELTEKIT-BP-016**: Progressive-enhance forms with use:enhance
- **SVELTEKIT-BP-017**: Validate FormData on the server and never trust client-side checks
- **SVELTEKIT-BP-018**: Keep remote function forms explicit about validation and sensitive data

#### hooks-and-auth (`sveltekit/hooks-and-auth.md`)

- **SVELTEKIT-BP-019**: Authenticate in hooks.server.js and expose the session through event.locals
- **SVELTEKIT-BP-020**: Compose multiple handle hooks with sequence()
- **SVELTEKIT-BP-021**: Store sessions in httpOnly, secure, sameSite cookies managed with the cookies API
- **SVELTEKIT-BP-022**: Validate environment variables once with defineEnvVars
- **SVELTEKIT-BP-023**: Whitelist cross-origin form senders with csrf.trustedOrigins

#### caching-and-prerendering (`sveltekit/caching-and-prerendering.md`)

- **SVELTEKIT-BP-024**: Opt routes into prerendering explicitly
- **SVELTEKIT-BP-025**: Set Cache-Control through setHeaders in server loads
- **SVELTEKIT-BP-026**: Preload data on hover or tap and handle preloadData error results
- **SVELTEKIT-BP-027**: Detect new deployments with updated.current and version settings

#### errors-and-redirects (`sveltekit/errors-and-redirects.md`)

- **SVELTEKIT-BP-028**: Throw error() with a 400-599 status and shape the App.Error interface
- **SVELTEKIT-BP-029**: Redirect with redirect(303, ...) after a successful action and declare external hosts
- **SVELTEKIT-BP-030**: Report unexpected errors through handleError without leaking internals
- **SVELTEKIT-BP-031**: Provide +error.svelte boundaries per route segment

#### adapters-and-deployment (`sveltekit/adapters-and-deployment.md`)

- **SVELTEKIT-BP-032**: Pick exactly one adapter that matches the deployment target
- **SVELTEKIT-BP-033**: Configure the public origin for adapter-node and CSRF checks
- **SVELTEKIT-BP-034**: Prerender everything for adapter-static and provide a fallback only for SPA mode
- **SVELTEKIT-BP-035**: Build with vite build and migrate with the official codemod before upgrading
