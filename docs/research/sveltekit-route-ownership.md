# SvelteKit route ownership and the framework converter

2026-12-17 · Focused comparison · [Group decision](../DESIGN.md) · [Earlier matrix](engine-capability-matrix.md)

## A valid page and endpoint pair

The inspected [manifest](https://github.com/sveltejs/kit/blob/3b204df3ccbb2e11238088b451d8524ceed2e669/packages/kit/package.json#L3) identifies @sveltejs/kit 3.5.3 at commit 3b204df3ccbb2e11238088b451d8524ceed2e669. Resolve the consumer version, active routes directory, extensions and file roles first. This review covers coexistence only.

The [routing guide](https://github.com/sveltejs/kit/blob/3b204df3ccbb2e11238088b451d8524ceed2e669/documentation/docs/20-core-concepts/10-routing.md#L397-L406) allows a page and endpoint in the same directory. The [request selector](https://github.com/sveltejs/kit/blob/3b204df3ccbb2e11238088b451d8524ceed2e669/packages/kit/src/runtime/server/endpoint.js#L114-L128) considers method, enhanced form actions and Accept preferences. No request simulation is needed to preserve coexistence.

The [page fixture](https://github.com/sveltejs/kit/blob/3b204df3ccbb2e11238088b451d8524ceed2e669/packages/kit/test/apps/basics/src/routes/routing/content-negotiation/+page.svelte) renders text and sends requests to its own route. The [endpoint](https://github.com/sveltejs/kit/blob/3b204df3ccbb2e11238088b451d8524ceed2e669/packages/kit/test/apps/basics/src/routes/routing/content-negotiation/+server.js) responds with method names. The [Playwright assertions](https://github.com/sveltejs/kit/blob/3b204df3ccbb2e11238088b451d8524ceed2e669/packages/kit/test/apps/basics/test/playwright/client.test.js#L1412-L1425) check the page text, Vary header and replies to five methods. Context7 and DeepWiki assisted discovery. The source, fixtures and assertions were inspected. No tests were executed.

## Proposed framework contract

1. After resolving package identity and version, use the manifest field `type: "framework"` to select a versioned converter contract. Validate requested capabilities before evaluating a required binding. Package names and file conventions remain pack data.
2. Require consumer, application context, source references and resolution status on each observation. Allow optional capabilities. File-based packs can supply segment and role from paths. Registration-based packs can supply a binding and role from resolved symbols. No framework has to synthesize missing concepts from another framework.
3. The converter validates references and scopes. The engine runs only the constraints explicitly bound by the matching pack. A missing required binding fails validation. A valid pack with no exclusion for a pair has no applicable exclusion check. Never inherit policy across packs.
4. Keep the [earlier conversion proposal](pack-conversion.md) as a starting point. The 112 references include integrations. Their counts do not define mandatory framework capabilities. The Nest configuration example exercises an integration and is outside this first comparison.

## Synthetic acceptance cases

| Consumer | Mapping and input | Expected result |
| --- | --- | --- |
| [Next.js 16.5.2](nextjs-app-router.md) | Add an active app/items/route.ts beside app/items/page.tsx | One new NEXT-APP-001 with both sources. Move the handler to a distinct endpoint. |
| SvelteKit 3.5.3 | Add src/routes/items/+server.js beside +page.svelte | Preserve both roles. No exclusion applies and no move should be suggested. |
| [NestJS core 12.7.2](nestjs-guards.md) | Directly register a class with only an instance canActivate method in a verified closed context | NEST-GUARD-002 on the supplied value. Pass a suitable instance. No file route capability required. |
| Same three apps in one workspace | Use matching directory labels and reverse traversal order | Same per-app observations and findings. No cross-pack pairing. |
| Unknown route configuration | An unresolved root or extension affects classification | Preserve unresolved ownership. Do not invent a conflict or certify ownership. |

The first two cases test shared conversion with distinct policies. The third tests whether the contract accommodates a different input shape. This comparison establishes no universal route model, component parser support or new SvelteKit prohibition.

## Executable comparison on 2026-12-17

Version 3.5.3 reads [plugin options](https://github.com/sveltejs/kit/blob/3b204df3ccbb2e11238088b451d8524ceed2e669/packages/kit/src/exports/vite/index.js#L165-L176) from Vite. The previous standalone JS and TS files trigger an [unsupported config error](https://github.com/sveltejs/kit/blob/3b204df3ccbb2e11238088b451d8524ceed2e669/packages/kit/src/exports/vite/index.js#L278-L281). Set files.routes directly or use the [files.src fallback](https://github.com/sveltejs/kit/blob/3b204df3ccbb2e11238088b451d8524ceed2e669/packages/kit/src/core/config/index.js#L172-L195). The [pack](https://github.com/girayk/code-assist-packs/blob/main/npm/@sveltejs/kit/v3/pack.json) now describes both options, route groups, matchers and separate component and module extensions.

The [manifest probes](../../tests/framework/kit.cjs) call the installed config validator and manifest generator against disposable files. All three path combinations retained page and endpoint roles on the same grouped dynamic route. The engine separately analyzed the corresponding Vite source. No Vite build, browser or request negotiation was exercised. Without a config file the map shows conventional candidates. Additional plugins, unknown wrappers, root relocation, router overrides and untracked extensions produce a gap. Matcher names are observations only. This adds no rule to the original inventories.
