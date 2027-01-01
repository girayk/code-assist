# sveltekit 3.5.3 — adapters-and-deployment

Official best practices for @sveltejs/kit (adapters-and-deployment). Read the linked upstream sources before implementing this area.

## SVELTEKIT-BP-032 — Pick exactly one adapter that matches the deployment target

- **Applies to:** adapter configuration
- **Severity:** must
- **When:** Configuring how the build output is packaged
- **Guidance:** An adapter turns the build into a runnable app for one environment. Choose @sveltejs/adapter-node or adapter-bun for your own server, adapter-static for a fully prerendered site, adapter-vercel/adapter-cloudflare/adapter-netlify for those platforms, or adapter-auto while prototyping. Configure it as the adapter option of the sveltekit() plugin; the option takes one adapter. Without an adapter, or with adapter-auto on an unknown platform, the build still succeeds with a message but produces nothing that you can deploy.
- **Avoid:** Shipping adapter-auto to a self-hosted server
- **Prefer:** adapter: adapter() from the specific @sveltejs/adapter-* package
- **Checklist:**
  - Exactly one adapter is configured
  - The adapter matches the production hosting environment
  - The adapter package is a devDependency
  - Build output directory is documented in the deployment pipeline

```ts
// vite.config.js
import { defineConfig } from 'vite';
import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-node';

export default defineConfig({
	plugins: [sveltekit({ adapter: adapter() })]
});
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/25-build-and-deploy/20-adapters.md#L7-L47
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/25-build-and-deploy/30-adapter-auto.md#L5-L20

## SVELTEKIT-BP-033 — Configure the public origin for adapter-node and CSRF checks

- **Applies to:** adapter-node and paths.origin
- **Severity:** should
- **When:** The app runs behind a reverse proxy or load balancer
- **Guidance:** When neither paths.origin nor the ORIGIN environment variable is set, adapter-node builds the origin from the Host header and assumes https. A wrong origin gives wrong absolute URLs and rejects your own forms with 403. Set ORIGIN at runtime, or paths.origin in the SvelteKit config, which takes precedence. For client IPs behind a proxy set ADDRESS_HEADER and XFF_DEPTH, the number of trusted proxies. PROTOCOL_HEADER and HOST_HEADER are an alternative to ORIGIN and have no effect next to it. Trust these headers only when a proxy that you control sets them, because clients can forge them.
- **Avoid:** Leaving ORIGIN unset behind a proxy, producing wrong redirects and 403 CSRF failures
- **Prefer:** ORIGIN=https://app.example.com node build, or paths.origin in the plugin config
- **Checklist:**
  - paths.origin or ORIGIN is set to the public URL
  - ADDRESS_HEADER and XFF_DEPTH are set when the client IP is needed behind a proxy
  - PROTOCOL_HEADER/HOST_HEADER are used only without ORIGIN and only behind a trusted proxy
  - The origin matches the URLs users actually see

```ts
# adapter-node behind one trusted proxy
ORIGIN=https://app.example.com \
ADDRESS_HEADER=X-Forwarded-For \
XFF_DEPTH=1 \
node build
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/25-build-and-deploy/40-adapter-node.md#L73-L145
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/src/exports/vite/public.d.ts#L319-L332

## SVELTEKIT-BP-034 — Prerender everything for adapter-static and provide a fallback only for SPA mode

- **Applies to:** @sveltejs/adapter-static
- **Severity:** should
- **When:** Deploying to static hosting or a CDN
- **Guidance:** adapter-static requires that every page can be prerendered: set export const prerender = true in the root +layout.js and export entries() from parameterised routes that no page links to. For a single-page app instead set export const ssr = false in the root +layout.js and pass a fallback page, so unknown paths are rendered in the browser. Name it 200.html or as your host demands: index.html overwrites a prerendered home page. There is no server: form actions, server hooks and cookies do not work after the build, and server loads run only at build time.
- **Avoid:** Using cookies or server-only loads on a site built with adapter-static and no fallback
- **Prefer:** Root prerender = true for a static site; ssr = false plus fallback: '200.html' for a single-page app
- **Checklist:**
  - All routes are prerenderable or a fallback is configured
  - Parameterised routes export entries() unless they are linked
  - No page depends on cookies, form actions or per-user server data
  - The static host serves the fallback page for unknown paths

```ts
// Static site: src/routes/+layout.js
export const prerender = true;

// vite.config.js
import adapter from '@sveltejs/adapter-static';
sveltekit({ adapter: adapter() })

// Single-page app instead: src/routes/+layout.js
export const ssr = false;

// vite.config.js
sveltekit({ adapter: adapter({ fallback: '200.html' }) })
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/25-build-and-deploy/50-adapter-static.md#L9-L97
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/25-build-and-deploy/55-single-page-apps.md#L5-L56

## SVELTEKIT-BP-035 — Build with vite build and migrate with the official codemod before upgrading

- **Applies to:** SvelteKit 3 upgrades and builds
- **Severity:** should
- **When:** Upgrading from SvelteKit 2 or wiring CI
- **Guidance:** SvelteKit 3 requires Node 22.17+, Svelte 5.57.1+, Vite 8.0.12+, @sveltejs/vite-plugin-svelte 7 and, if you use it, TypeScript 6 (or 7.1+). Upgrade to the latest 2.x first to pick up deprecation warnings, then run npx sv migrate sveltekit-3, which automates many of the changes, and review the rest with the migration guide. In CI run vite build for the production build: removed options in vite.config.js stop it with an error that names the replacement.
- **Avoid:** Jumping straight from an early 2.x release to 3 without reading the deprecation warnings
- **Prefer:** Latest 2.x → npx sv migrate sveltekit-3 → vite build → test
- **Checklist:**
  - Node, TypeScript, Svelte, Vite and vite-plugin-svelte versions meet the v3 minimums
  - npx sv migrate sveltekit-3 has been run and its result reviewed
  - Removed options (vitePlugin, preloadStrategy, csrf.checkOrigin, files.lib) are gone
  - CI builds with vite build and runs the test suite

```ts
npx sv migrate sveltekit-3
npm install
npm run build   # vite build

# minimum versions
# node >= 22.17, typescript >= 6, svelte >= 5.57.1, vite >= 8.0.12,
# @sveltejs/vite-plugin-svelte >= 7
```

- **Source:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/60-appendix/35-migrating-to-sveltekit-3.md#L7-L71
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/packages/kit/package.json#L48-L54
- **Also:** https://github.com/sveltejs/kit/blob/b7148c5cafb8540304dee66bd9c8032f4990afa5/documentation/docs/25-build-and-deploy/10-building-your-app.md#L5-L30
