# sveltekit 3.5.3 — form-actions

Official best practices for @sveltejs/kit (form-actions). Read the linked upstream sources before implementing this area.

## SVELTEKIT-BP-015 — Handle form submissions with named actions and return fail() for invalid input

- **Applies to:** +page.server.js actions
- **Severity:** should
- **When:** A page accepts a POST form submission
- **Guidance:** Export an actions object from +page.server.js; each key becomes a named action selectable with <form method="POST" action="?/name">. A default action cannot be combined with named actions (action_default_with_named). Validate the FormData server-side and return fail(status, data) with 4xx status for invalid input instead of throwing, so the page re-renders with the form values and error details available through the form prop. Only call redirect() or error() when the outcome is not a user-correctable validation failure.
- **Avoid:** Throwing error(400) for validation problems, which discards field values
- **Prefer:** return fail(400, { email, missing: true }) and render the message next to the field
- **Checklist:**
  - Actions are exported as named keys in the actions object
  - Validation happens on the server against FormData
  - Invalid submissions return fail(status, data) with a 4xx status
  - The page renders form?.missing / form?.errors without losing input

```ts
// +page.server.js
import { fail } from '@sveltejs/kit';
import { createUser } from '#lib/server/users.js';

export const actions = {
	register: async ({ request }) => {
		const form = await request.formData();
		const email = String(form.get('email') ?? '');
		if (!email.includes('@')) return fail(400, { email, missing: true });
		await createUser(email);
		return { success: true };
	}
};

// +page.svelte
<script>
	let { form } = $props();
</script>

<form method="POST" action="?/register">
	<input name="email" value={form?.email ?? ''} />
	{#if form?.missing}<p>Enter a valid email</p>{/if}
	<button>Register</button>
</form>
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/20-core-concepts/30-form-actions.md#L58-L234

## SVELTEKIT-BP-016 — Progressive-enhance forms with use:enhance

- **Applies to:** $app/forms enhance
- **Severity:** should
- **When:** A form action should submit without a full page reload
- **Guidance:** Adding use:enhance to a <form> keeps the native POST as a fallback and, when JavaScript is available, applies the action result without a full page load: a success resets the form and calls refreshAll(), a failure keeps the entered values, a redirect navigates and an error renders the nearest +error.svelte. If the action belongs to another page, the browser goes to that page; update({ navigate: false }) stays. A callback that you return replaces all of this, so call update() in it, for example update({ reset: false }) to keep the values after a success.
- **Avoid:** Rewriting a form as fetch() + JSON and losing the no-JavaScript path
- **Prefer:** <form method="POST" use:enhance={({ formData }) => ...}>
- **Checklist:**
  - The form keeps method="POST", and an action attribute when the action is named or on another page
  - use:enhance is imported from '$app/forms'
  - Custom callbacks call update() with the options they need
  - The page still works with JavaScript disabled

```svelte
<script>
	import { enhance } from '$app/forms';

	let { form } = $props();
</script>

<form
	method="POST"
	use:enhance={() => {
		return async ({ update }) => {
			await update({ reset: false });
		};
	}}
>
	<input name="email" value={form?.email ?? ''} />
	<button>Sign up</button>
</form>
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/20-core-concepts/30-form-actions.md#L343-L521

## SVELTEKIT-BP-017 — Validate FormData on the server and never trust client-side checks

- **Applies to:** Actions and +server.js handlers
- **Severity:** must
- **When:** Accepting user input from a form or request body
- **Guidance:** request.formData() gives you strings (and File objects); coerce and validate every field with a schema library before touching the database. Client-side checks are UX only. Return field-level messages from fail() so the UI can show them, but not the raw issues of the library: they contain the submitted values, so a password would be sent back. Reject unexpected fields rather than spreading the FormData into your persistence layer.
- **Avoid:** const data = Object.fromEntries(await request.formData()); await db.insert(data)
- **Prefer:** Parse with a schema, return fail(400, { errors }) on failure, insert only parsed fields
- **Checklist:**
  - FormData is parsed and typed before use
  - Validation errors map to per-field messages
  - Only whitelisted fields reach the database
  - File uploads validate size and type

```ts
import { fail } from '@sveltejs/kit';
import * as v from 'valibot';

const Schema = v.object({ email: v.pipe(v.string(), v.email('Enter a valid email')) });

export const actions = {
	default: async ({ request }) => {
		const parsed = v.safeParse(Schema, Object.fromEntries(await request.formData()));
		// messages only: the raw issues also contain the submitted values
		if (!parsed.success) return fail(400, { errors: v.flatten(parsed.issues).nested });
		return { email: parsed.output.email };
	}
};
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/20-core-concepts/30-form-actions.md#L169-L233

## SVELTEKIT-BP-018 — Keep remote function forms explicit about validation and sensitive data

- **Applies to:** form() from $app/server (experimental remote functions)
- **Severity:** should
- **When:** Using remote functions to handle forms instead of classic actions
- **Guidance:** With experimental.remoteFunctions enabled in the sveltekit() plugin, form() from '$app/server' in a *.remote.ts (or .js) file defines a typed form handler. A Standard Schema validates the fields, and invalid() from '@sveltejs/kit' reports your own errors; both appear in fields.*.issues(). Spread the form on <form> and each field with .as(type). A field name with a leading underscore, such as _password, is not sent back when a submission without JavaScript is invalid. A remote function can be called from anywhere, so check the user inside it.
- **Avoid:** Returning the raw validated payload including password fields to the client
- **Prefer:** form(Schema, handler) with sensitive fields excluded and invalid() for per-field errors
- **Checklist:**
  - experimental.remoteFunctions is enabled in the sveltekit() plugin options
  - The form lives in a .remote.ts or .remote.js file
  - Fields are declared with a Standard Schema validator
  - Names of sensitive fields start with an underscore, and the handler does not return them
  - invalid() is imported from '@sveltejs/kit' and used for your own errors

```ts
// src/routes/login/login.remote.ts
import { invalid } from '@sveltejs/kit';
import { form } from '$app/server';
import * as v from 'valibot';
import { checkLogin } from '#lib/server/auth.ts';

export const login = form(
	v.object({ name: v.string(), _password: v.string() }),
	async ({ name, _password }) => {
		if (!(await checkLogin(name, _password))) invalid('Incorrect username or password');
		return { name };
	}
);

// src/routes/login/+page.svelte
<script lang="ts">
	import { login } from './login.remote.ts';
</script>

<form {...login}>
	<input {...login.fields.name.as('text')} />
	<input {...login.fields._password.as('password')} />
	{#each login.fields.allIssues() as issue}<p>{issue.message}</p>{/each}
	<button>Log in</button>
</form>
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/20-core-concepts/60-remote-functions.md#L319-L910
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/20-core-concepts/60-remote-functions.md#L1354-L1430
