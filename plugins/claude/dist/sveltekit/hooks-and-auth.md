# sveltekit 3.5.3 — hooks-and-auth

Official best practices for @sveltejs/kit (hooks-and-auth). Read the linked upstream sources before implementing this area.

## SVELTEKIT-BP-019 — Authenticate in hooks.server.js and expose the session through event.locals

- **Applies to:** src/hooks.server.js handle
- **Severity:** must
- **When:** Requests must be authenticated or authorised before a route runs
- **Guidance:** The handle hook in hooks.server.js runs for every server request after the route is matched and before loads, actions and endpoints, so read the session cookie there, resolve the user and store it on event.locals. Type the locals in app.d.ts. Protect groups of routes in handle by event.route.id, not by event.url.pathname, which can be encoded (/%61dmin). Do not make +layout.server.js the only guard: layout and page loads run at the same time, and the layout load does not run on every navigation. Remote functions can be called from any page, so they must check locals themselves. Prerendered pages and static files are served without handle.
- **Avoid:** Checking cookies independently inside each load function
- **Prefer:** event.locals.user set in handle, read in +page.server.js load and actions
- **Checklist:**
  - handle resolves the session once per request
  - event.locals is typed in src/app.d.ts
  - Routes are matched by event.route.id, and unknown routes are protected by default
  - Protected loads, actions and remote functions check locals before doing work
  - No protected page is prerendered

```ts
// src/hooks.server.js
import { redirect } from '@sveltejs/kit';
import { getUserFromCookie } from '#lib/server/auth.js';

const PUBLIC_ROUTES = new Set(['/', '/login']);

export async function handle({ event, resolve }) {
	event.locals.user = await getUserFromCookie(event.cookies.get('session'));
	if (!event.locals.user && !PUBLIC_ROUTES.has(event.route.id ?? '')) redirect(303, '/login');
	return resolve(event);
}

// src/routes/account/+page.server.js
import { redirect } from '@sveltejs/kit';

export function load({ locals }) {
	if (!locals.user) redirect(303, '/login');
	return { user: { name: locals.user.name } };
}
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/40-best-practices/03-auth.md#L15-L92
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/20-core-concepts/20-load.md#L701-L714
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/20-core-concepts/60-remote-functions.md#L1354-L1430
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/30-advanced/20-hooks.md#L16-L115

## SVELTEKIT-BP-020 — Compose multiple handle hooks with sequence()

- **Applies to:** @sveltejs/kit/hooks sequence
- **Severity:** should
- **When:** Several concerns (logging, auth, locals) need to wrap resolve
- **Guidance:** Import sequence() from '@sveltejs/kit/hooks' to run several handle functions in order. Types such as Handle now live in '@sveltejs/kit/hooks' rather than the root package. The first hook is the outermost one. Each hook calls resolve(event) to delegate; a hook that returns its own Response short-circuits the ones after it, so order matters: put logging first, so that it also sees requests that authentication rejects, then authentication, then hooks that need the user.
- **Avoid:** Nesting three handle functions by hand inside one giant handle
- **Prefer:** export const handle = sequence(logging, authentication)
- **Checklist:**
  - Multiple concerns are separate handle functions
  - sequence() is imported from '@sveltejs/kit/hooks'
  - Hook order is intentional and documented
  - Each hook returns resolve(event) or a Response

```ts
import { sequence } from '@sveltejs/kit/hooks';
import type { Handle } from '@sveltejs/kit/hooks';

const logging: Handle = async ({ event, resolve }) => {
	const response = await resolve(event);
	console.log(event.request.method, event.url.pathname, response.status);
	return response;
};

const authentication: Handle = async ({ event, resolve }) => {
	event.locals.user = await getUser(event.cookies.get('session'));
	return resolve(event);
};

export const handle = sequence(logging, authentication);
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/exports/hooks/sequence.js#L10-L83
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/30-advanced/20-hooks.md#L16-L115

## SVELTEKIT-BP-021 — Store sessions in httpOnly, secure, sameSite cookies managed with the cookies API

- **Applies to:** event.cookies
- **Severity:** must
- **When:** Setting or reading a login session or any auth token
- **Guidance:** Use the cookies API from the request event: cookies.set(name, value, { path: '/', httpOnly: true, sameSite: 'lax', secure: true, maxAge }) and cookies.delete(name, { path: '/' }). These values are also the defaults of SvelteKit 3, except maxAge and secure, which is off in development and on http://localhost. httpOnly keeps the token out of reach of scripts, sameSite limits cross-site sending, and secure requires HTTPS. Keep sessions opaque and validated server-side; never store a token that grants long-lived access in a URL.
- **Avoid:** document.cookie = 'token=' + token or localStorage for the session token
- **Prefer:** event.cookies.set('session', token, { path: '/', httpOnly: true, sameSite: 'lax', secure: true })
- **Checklist:**
  - Session cookies are set with httpOnly: true
  - sameSite and secure are configured for your deployment
  - Cookies are deleted with the same path on logout
  - Session ids are opaque and validated on the server

```ts
// src/routes/login/+page.server.js
import { fail, redirect } from '@sveltejs/kit';
import { authenticate } from '#lib/server/auth.js';

export const actions = {
	default: async ({ request, cookies }) => {
		const token = await authenticate(await request.formData());
		if (!token) return fail(400, { incorrect: true });
		cookies.set('session', token, {
			path: '/',
			httpOnly: true,
			sameSite: 'lax',
			secure: true,
			maxAge: 60 * 60 * 24 * 30
		});
		redirect(303, '/account');
	}
};
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/exports/public.d.ts#L362-L397
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/40-best-practices/03-auth.md#L7-L14
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/runtime/server/cookie.js#L74-L79

## SVELTEKIT-BP-022 — Validate environment variables once with defineEnvVars

- **Applies to:** @sveltejs/kit/env
- **Severity:** should
- **When:** The app reads configuration from the environment
- **Guidance:** defineEnvVars from '@sveltejs/kit/env' declares in src/env.ts the variables that the app expects. Import each variable by its name from $app/env/private (server only) or, with public: true, from $app/env/public. A schema (Standard Schema or function) validates and converts the value; without one the variable must be set but may be empty. Both vite build and the start of the app check the values, so a missing or malformed variable stops them with env_invalid instead of failing a request. The older $env/static/* and $env/dynamic/* modules are deprecated and also contain only declared variables.
- **Avoid:** Reading process.env.DATABASE_URL directly inside application code
- **Prefer:** defineEnvVars({...}) in src/env.ts and import from $app/env/private or $app/env/public
- **Checklist:**
  - All variables are declared in one defineEnvVars call
  - Server secrets are read from $app/env/private only
  - Only variables that every visitor may see have public: true; a PUBLIC_ prefix has no effect
  - The build environment also provides valid values
  - No $env/static/* or $env/dynamic/* imports remain

```ts
// src/env.ts
import { defineEnvVars } from '@sveltejs/kit/env';
import * as v from 'valibot';

export const variables = defineEnvVars({
	DATABASE_URL: { schema: v.pipe(v.string(), v.url()) },
	APP_NAME: { public: true }
});

// src/lib/server/db.ts
import { DATABASE_URL } from '$app/env/private';

// src/routes/+layout.svelte
import { APP_NAME } from '$app/env/public';
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/20-core-concepts/70-environment-variables.md#L23-L159
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/exports/env/public.d.ts#L1-L40

## SVELTEKIT-BP-023 — Whitelist cross-origin form senders with csrf.trustedOrigins

- **Applies to:** csrf configuration
- **Severity:** should
- **When:** Third-party sites must POST forms to your app, or CSRF errors appear in production
- **Guidance:** CSRF protection is always on in SvelteKit 3 production builds: the csrf.checkOrigin option is gone, and POST, PUT, PATCH and DELETE requests from another origin get a 403 when they send a form content type or no Content-Type header. JSON requests are not checked, because browsers send a CORS preflight for them. To accept form submissions from a known external origin (payment gateway, identity provider), list it in csrf.trustedOrigins on the sveltekit() plugin options, passing the complete origin including protocol. '*' switches the check off for every site. Remote functions ignore this list.
- **Avoid:** Setting csrf: { checkOrigin: false } to silence 403 responses
- **Prefer:** csrf: { trustedOrigins: ['https://checkout.partner.com'] }
- **Checklist:**
  - No csrf.checkOrigin option remains in vite.config.js
  - Trusted origins are complete origins with protocol
  - For a 403 on your own forms the public origin is corrected (ORIGIN or paths.origin), not the trusted list
  - Wildcard trust is avoided

```ts
// vite.config.js
sveltekit({
	adapter: adapter(),
	csrf: { trustedOrigins: ['https://checkout.partner.com'] }
})
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/60-appendix/35-migrating-to-sveltekit-3.md#L306-L347
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/runtime/server/csrf.js#L1-L81
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/exports/vite/public.d.ts#L94-L124
