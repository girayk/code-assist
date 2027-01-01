# nextjs 16.5.2 — server-actions-and-mutations

Official best practices for next (server-actions-and-mutations). Read the linked upstream sources before implementing this area.

## NEXT-BP-031 — Treat every Server Action as an unauthenticated POST endpoint

- **Severity:** must
- **When:** Writing or reviewing a function marked with 'use server'
- **Guidance:** At build time the `'use server'` directive replaces the function in client bundles with an action ID and a dispatcher that POSTs back to the page. Anyone who can send that POST can call it, whether or not a form was ever rendered. Next.js adds CSRF and body-size protections and encrypts action IDs, but application authorization is yours: authenticate, authorize the resource, validate the input, and constrain the return value inside every action.
- **Avoid:** An action that trusts a form was only reachable from an authenticated page
- **Prefer:** Session check, ownership query, schema validation, and a minimal return value in every action
- **Checklist:**
  - Call the session check first in every action
  - Validate FormData or argument shape before touching the database
  - Re-read the row using the session's owner id
  - Return only what the UI renders
- **Source:** https://nextjs.org/docs/app/guides/server-actions
- **Also:** https://nextjs.org/docs/app/guides/data-security
- **Also:** https://nextjs.org/docs/app/getting-started/mutating-data

## NEXT-BP-032 — Return minimal serializable results from actions, never raw database records

- **Severity:** must
- **When:** An action returns data that the client will consume from useActionState or an awaited call
- **Guidance:** Action return values are serialized and sent to the client. Returning the row you just wrote ships internal columns, relations, and anything else the mapper produced, and it leaks fields the UI never renders. Return a small object such as `{ success: true }` or the few fields the UI needs, and keep validation errors as structured values rather than thrown strings.
- **Avoid:** `return db.user.update(...)` from an action
- **Prefer:** `await db.user.update(...)` followed by `return { success: true }`
- **Checklist:**
  - Map the write result, then return only the fields the UI renders
  - Return structured validation errors instead of throwing raw messages
  - Never return secrets, tokens, or internal identifiers
  - Serialize dates and URLs explicitly rather than returning client classes

```ts
'use server'
import { auth } from '@/lib/auth'
import { db } from '@/lib/db'

export async function updateUserSafe(data: FormData) {
  const session = await auth()
  if (!session?.user) throw new Error('Unauthorized')
  await db.user.update({
    where: { id: session.user.id },
    data: { name: String(data.get('name')) },
  })
  return { success: true }
}
```

- **Source:** https://nextjs.org/docs/app/guides/data-security
- **Also:** https://nextjs.org/docs/app/guides/server-actions

## NEXT-BP-033 — Do not try to parallelize Server Actions from the client

- **Severity:** should
- **When:** A client component triggers several actions in one handler, or wraps them in Promise.all
- **Guidance:** Next.js dispatches Server Actions one at a time per client: a second action waits for the first to finish, so `Promise.all([a(), b()])` still runs sequentially and gives no speedup. If the client needs parallel work, keep it in a single Server Action, fetch in parallel from a Server Component, or use a Route Handler for non-mutation reads. The server itself does not queue actions; the ordering is a property of the client dispatcher.
- **Avoid:** `await Promise.all([incrementLikes(), incrementViews()])` in a click handler
- **Prefer:** One action that performs both writes, or parallel fetches in a Server Component
- **Checklist:**
  - Look for Promise.all over action calls in client code
  - Combine dependent mutations into one action
  - Use a Route Handler for read-only parallel requests
  - Keep per-action work small so the client queue stays short
- **Source:** https://nextjs.org/docs/app/guides/server-actions
- **Also:** https://nextjs.org/docs/app/getting-started/mutating-data

## NEXT-BP-034 — Invalidate before you redirect inside an action

- **Severity:** must
- **When:** An action finishes a mutation and then navigates
- **Guidance:** `redirect` throws a framework control-flow exception, so any statement after it never runs and any revalidation placed after it is silently lost. In one roundtrip Next.js runs the action and re-renders the current route when the action calls `updateTag`, `revalidatePath`, `refresh()`, mutates cookies, or redirects, so the client commits the new UI without a follow-up fetch. Put the invalidation first and the navigation second.
- **Avoid:** `redirect('/posts')` followed by `revalidatePath('/posts')`
- **Prefer:** `updateTag('posts')` or `revalidatePath('/posts')` first, then `redirect('/posts')`
- **Checklist:**
  - Order: mutate, invalidate, then redirect or refresh
  - Use refresh() when only the client router needs new data
  - Remember a stale-while-revalidate revalidateTag does not re-render the page
  - Catch nothing around redirect; let it propagate

```ts
'use server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { db } from '@/lib/db'

export async function createPost(formData: FormData) {
  const session = await auth()
  if (!session?.user) throw new Error('Unauthorized')
  await db.post.create({ data: { title: String(formData.get('title')) } })
  revalidatePath('/posts')
  redirect('/posts')
}
```

- **Source:** https://nextjs.org/docs/app/getting-started/mutating-data
- **Also:** https://nextjs.org/docs/app/api-reference/functions/redirect
- **Also:** https://nextjs.org/docs/app/guides/server-actions

## NEXT-BP-035 — Drive forms with useActionState so pending and error states come from the action result

- **Severity:** should
- **When:** A form submits to a Server Action and needs a pending indicator or field errors
- **Guidance:** `useActionState(action, initialState)` returns the current state, a wrapped action, and a `pending` boolean, so the button can show a spinner without a second piece of state and the action can return field errors the form renders. Pass the wrapped action to `<form action={...}>`; React runs it in a transition. Use `startTransition` only when you call the wrapped action from code, for example in an event handler. Keep the validation result in the returned state instead of throwing.
- **Avoid:** A local `isSubmitting` flag set by hand around an action call
- **Prefer:** `const [state, formAction, pending] = useActionState(savePost, initialState)`
- **Checklist:**
  - Return a serializable state object from the action
  - Render `pending` state from useActionState
  - Render field errors from the returned state
  - Wrap programmatic calls in startTransition

```tsx
'use client'
import { useActionState } from 'react'
import { savePost } from '@/app/actions'

export function PostForm() {
  const [state, formAction, pending] = useActionState(savePost, { error: null })
  return (
    <form action={formAction}>
      <input name="title" />
      {state.error ? <p role="alert">{state.error}</p> : null}
      <button disabled={pending}>{pending ? 'Saving…' : 'Save'}</button>
    </form>
  )
}
```

- **Source:** https://nextjs.org/docs/app/guides/forms
- **Also:** https://nextjs.org/docs/app/api-reference/components/form
- **Also:** https://nextjs.org/docs/app/getting-started/mutating-data

## NEXT-BP-036 — Define actions in a 'use server' module, not inside a Client Component

- **Severity:** must
- **When:** A Client Component needs to call a Server Function
- **Guidance:** It is not possible to define a Server Function inside a Client Component. Put `'use server'` at the top of the file that exports the action (or at the top of an async function body in a Server Component), then import the action into the Client Component and pass it to `formAction` or call it from an event handler. Actions passed as props must be typed as functions that take FormData when bound to a form.
- **Avoid:** `'use server'` inside a file that also has `'use client'`, or a non-async exported value in a 'use server' module
- **Prefer:** app/actions.ts with 'use server' at the top, imported by both Server and Client Components
- **Checklist:**
  - Keep one actions module per feature with the directive at the top
  - Export only async functions from that module
  - Import the action into the Client Component instead of defining it there
  - Use formAction for buttons and startTransition for programmatic calls

```tsx
// app/actions.ts
'use server'
import { auth } from '@/lib/auth'
import { db } from '@/lib/db'

export async function createPost(formData: FormData) {
  const session = await auth()
  if (!session?.user) throw new Error('Unauthorized')
  await db.post.create({
    data: { title: String(formData.get('title')), authorId: session.user.id },
  })
}

// app/ui/new-post.tsx
'use client'
import { createPost } from '@/app/actions'

export function NewPost() {
  return (
    <form>
      <input name="title" required />
      <button formAction={createPost}>Create</button>
    </form>
  )
}
```

- **Source:** https://nextjs.org/docs/app/getting-started/mutating-data
- **Also:** https://nextjs.org/docs/app/api-reference/directives/use-server

## NEXT-BP-037 — Configure allowedOrigins, bodySizeLimit, and the action encryption key before deploying

- **Severity:** must
- **When:** Actions run behind a proxy or CDN, accept large payloads, or are served by more than one instance
- **Guidance:** Next.js compares the request's Origin with the Host (or X-Forwarded-Host) and aborts mismatches, so a proxy that changes the Host and sends no X-Forwarded-Host breaks every action. Let the proxy forward the public host, or add the public host that browsers send as Origin to `experimental.serverActions.allowedOrigins`; the option accepts exact hosts and `*.` wildcards. Action bodies are capped at 1MB by default, so raise `bodySizeLimit` only where a real upload demands it. Set `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` (base64, 16/24/32 bytes) so every instance can decrypt the closed-over variables of inline actions.
- **Avoid:** Shipping behind a proxy that rewrites the Host header without allowedOrigins, or letting each build generate a different encryption key
- **Prefer:** Explicit allowedOrigins, a deliberate bodySizeLimit, and one shared NEXT_SERVER_ACTIONS_ENCRYPTION_KEY
- **Checklist:**
  - Check that the proxy sends X-Forwarded-Host with the public host, or list the public host in allowedOrigins
  - Keep the default 1MB limit unless a feature needs more
  - Generate the encryption key with `openssl rand -base64 32` and share it across instances
  - Re-check allowedOrigins whenever the domain or proxy changes

```js
// next.config.js
module.exports = {
  experimental: {
    serverActions: {
      allowedOrigins: ['shop.example.com'],
      bodySizeLimit: '2mb',
    },
  },
}
```

- **Source:** https://nextjs.org/docs/app/api-reference/config/next-config-js/serverActions
- **Also:** https://nextjs.org/docs/app/guides/data-security
- **Also:** https://nextjs.org/docs/app/guides/self-hosting
