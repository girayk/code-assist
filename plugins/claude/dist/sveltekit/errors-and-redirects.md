# sveltekit 3.5.3 — errors-and-redirects

Official best practices for @sveltejs/kit (errors-and-redirects). Read the linked upstream sources before implementing this area.

## SVELTEKIT-BP-028 — Throw error() with a 400-599 status and shape the App.Error interface

- **Applies to:** @sveltejs/kit error()
- **Severity:** must
- **When:** A request cannot be served and an HTTP error should be returned
- **Guidance:** error(status, message, properties) throws an HttpError. From a load function, SvelteKit renders the nearest +error.svelte; from +server.js or handle it answers with JSON or src/error.html. On the server and in development the status must be between 400 and 599; anything else throws invalid_error_status, which ends as a 500. Declare extra fields of App.Error in src/app.d.ts (status and message are always there), and pass a message string plus optional properties — the old App.Error-object-as-second-argument form is deprecated and warns.
- **Avoid:** error(200, 'oops') or passing an App.Error object as the second argument
- **Prefer:** error(404, 'Not found', { code: 'POST_MISSING' }) with App.Error declaring code
- **Checklist:**
  - All error() statuses are within 400-599
  - App.Error is declared in src/app.d.ts, and the file has export {}
  - Messages are passed as strings, extra data as the third argument
  - Client code uses isHttpError rather than instanceof

```ts
// src/app.d.ts
declare global {
	namespace App {
		interface Error { code?: string }
	}
}

export {};

// src/routes/posts/[id]/+page.server.js
import { error } from '@sveltejs/kit';
import { getPost } from '#lib/server/posts.js';

export async function load({ params }) {
	const post = await getPost(params.id);
	if (!post) error(404, 'Not found', { code: 'POST_MISSING' });
	return { post };
}
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/30-advanced/25-errors.md#L14-L78
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/exports/index.js#L71-L97
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/30-advanced/25-errors.md#L145-L171

## SVELTEKIT-BP-029 — Redirect with redirect(303, ...) after a successful action and declare external hosts

- **Applies to:** @sveltejs/kit redirect()
- **Severity:** must
- **When:** A handler must send the browser to another URL
- **Guidance:** redirect(status, location, options) throws a Redirect that SvelteKit turns into an HTTP response. Use 303 after a form POST so the follow-up request is a GET. The status must be between 300 and 308 (invalid_redirect_status otherwise). Redirecting to a different origin now requires { external: true } or an allowlist — pass { external: ['https://auth.example.com'] } rather than disabling the check.
- **Avoid:** redirect(200, '/next') or redirecting to an external URL without the external option
- **Prefer:** redirect(303, '/dashboard') and redirect(303, url, { external: ['https://id.example.com'] })
- **Checklist:**
  - Redirect statuses are between 300 and 308
  - Form actions redirect with 303
  - External targets are allowed explicitly via the external option
  - Redirects are thrown, not caught by surrounding try/catch

```ts
import { redirect } from '@sveltejs/kit';
import { save } from '#lib/server/data.js';

export const actions = {
	save: async () => {
		await save();
		redirect(303, '/dashboard');
	},
	login: async () => {
		redirect(303, 'https://id.example.com/authorize', { external: ['https://id.example.com'] });
	}
};
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/exports/index.js#L111-L142
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/20-core-concepts/30-form-actions.md#L234-L278
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/60-appendix/35-migrating-to-sveltekit-3.md#L666-L675

## SVELTEKIT-BP-030 — Report unexpected errors through handleError without leaking internals

- **Applies to:** handleError in src/hooks.server.js and src/hooks.client.js
- **Severity:** should
- **When:** A handler, a load or rendering fails
- **Guidance:** In SvelteKit 3 handleError({ kind, error, event }) receives every error, also expected ones. kind is 'app' for error() calls, 'framework' for SvelteKit's own errors such as a 404, 'validation' for remote function arguments and 'unknown' for everything else. The first three are safe to show, so return error for them. For 'unknown', report the original error (Sentry, logs) and return a generic message, plus a correlation id if you need one. The returned object becomes page.error; status and message are optional. Redirects are not passed to it, and the hook itself must never throw.
- **Avoid:** Returning error.stack or error.message straight to the client
- **Prefer:** Report the full error to your telemetry and return a generic message
- **Checklist:**
  - handleError reports only kind 'unknown' as a failure
  - The returned message contains no internal details
  - error() and 404 messages are returned unchanged
  - A correlation id is logged and declared in App.Error

```ts
// src/app.d.ts
declare global {
	namespace App {
		interface Error { errorId?: string }
	}
}

export {};

// src/hooks.server.js
/** @type {import('@sveltejs/kit/hooks').HandleServerError} */
export function handleError({ kind, error, event }) {
	// error() calls, 404s and validation errors are already safe to show
	if (kind !== 'unknown') return error;

	const errorId = crypto.randomUUID();
	console.error(errorId, event.url.pathname, error);
	return { message: 'Something went wrong', errorId };
}
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/30-advanced/20-hooks.md#L159-L296
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/30-advanced/25-errors.md#L8-L130
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/60-appendix/35-migrating-to-sveltekit-3.md#L386-L389

## SVELTEKIT-BP-031 — Provide +error.svelte boundaries per route segment

- **Applies to:** +error.svelte files
- **Severity:** should
- **When:** A route subtree needs a tailored error page
- **Guidance:** When error() is thrown in a load function or rendering fails, SvelteKit walks up the route tree to the nearest +error.svelte and renders it with the props data, form, params and error; the status is error.status or page.status. A root +error.svelte catches the rest; nested ones let a section keep its own layout and messaging. If a layout's own load fails, the boundary above that layout is used, and for the root layout only the static src/error.html is left. Errors in handle and +server.js do not use +error.svelte.
- **Avoid:** Relying on the default plain error page for user-facing routes
- **Prefer:** A +error.svelte in the section whose layout should survive, plus a root fallback
- **Checklist:**
  - A root +error.svelte exists
  - src/error.html exists for errors in the root layout load
  - Section-specific error pages sit inside the section's directory
  - The page renders error.status and error.message
  - Recovery links (back, retry) are provided

```svelte
<!-- src/routes/blog/+error.svelte -->
<script>
	import { page } from '$app/state';
</script>

<h1>{page.status}</h1>
<p>{page.error?.message}</p>
<a href="/blog">Back to the blog</a>
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/30-advanced/25-errors.md#L131-L171
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/20-core-concepts/10-routing.md#L150-L172
