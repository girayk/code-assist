# Framework runtime comparison

2026-12-17 · [Prior framework pass](framework-pass.md) · [Pack contract](pack-contract.md) · [Current coverage](framework-inventory/README.md#executable-coverage)

The comparison uses isolated applications with locked releases. It uncovered one false denial for a valid NestJS guard registration, missed failures for static bindings and unmatched Next.js slots, and two Webpack rejections that remain outside enforcement. The original count of 95 rules with witnesses across 65 descriptions is unchanged.

## Reproduction

Use a development checkout with npm, a supported Node version and loopback access. This run used Node 26.15.0, npm 11.21.3 and macOS arm64. The real framework suite has a [separate manifest](../../tests/framework/package.json) and [lockfile](../../tests/framework/package-lock.json). The plugin never loads these frameworks or runs consumer code.

```sh
npm ci --ignore-scripts
npm ci --prefix tests/framework --ignore-scripts
npm run test:framework
```

The [fixture runner](../../tests/framework/runtime.cjs) checks the installed versions against both files. It analyzes the same application source passed to the compiler or builder, compares findings against an empty source view with the same dependencies and confirms that rechecking identical findings adds nothing. The applications use temporary directories under the ignored tests/framework/.build directory. Node transpiles Nest fixtures through the project's TypeScript dependency with decorator metadata enabled. There is no standalone type check of these intentionally invalid fixture applications. HTTP and TCP listeners use ephemeral ports on 127.0.0.1. Next builds run the installed CLI with telemetry disabled and verify the exit status and expected diagnostic for failed builds.

## NestJS 12.7.2

All 38 [NestJS runtime cases](../../tests/framework/nest.cjs) passed. They cover application initialization, live HTTP requests and TCP request-response dispatch.

### Correction to NEST-GLOBAL-003

The earlier check treated a direct alias to a request-scoped class as a static global registration. The [scanner registration path](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L533-L551) infers class scope before [applying global providers](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L767-L797). The [class alias test](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L632-L658) exercises that inference. The [static wrapper tests](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L768-L815) start at a later stage. A mock static wrapper alone could not establish how Nest registered the alias.

| Registration | Observed outcome | Engine decision |
| --- | --- | --- |
| Direct useExisting of a request-scoped guard class | Starts and returns HTTP 403 when the guard denies access | Accept and record inherited scope |
| Same target with explicit Scope.DEFAULT | Startup rejects the static dependency | Report the lifetime violation |
| Static string alias to a token backed by the scoped class | Startup rejects the registration | Follow the token and its implementation |
| Static factory with a request-scoped input | Startup rejects the registration | Follow the factory inputs |
| Static class, alias or factory reaching a scoped dependency through an imported reader | Startup rejects the registration | Trace resolved dependency edges after collecting all modules |
| Factory or class explicitly registered with request scope | Starts successfully | Accept |

The correction uses [pack-local scope selection](https://github.com/girayk/code-assist-packs/blob/main/npm/@nestjs/core/v12/pack.json) and the existing [registration graph](../../src/scope.ts). A missing identity, an unconfirmed export or a structural cycle alone cannot establish this failure. Dynamic scopes and unobserved runtime mutation remain open.

### Other controls

- The [HTTP routing matrix](nestjs-controller-routing.md) distinguished warning and rejection policies, specificity sorting, and versioned handlers. Actual requests reached the projected prefix and version. An inert SSE result returned HTTP 500. A real observable produced event data.
- The [response mode guidance](https://docs.nestjs.com/controllers) was checked with a direct send, passthrough and an ignored return value. The last case reached the HTTP server without ending the response before the client timeout. This bounded observation cannot establish that arbitrary handlers will hang.
- The [receiver analysis](../../src/receivers.ts) follows synchronous setup, awaited async helpers and promises returned to an awaiting caller. Prefix and version arguments remain local to each invocation. Unawaited asynchronous work does not establish completion. Timing-dependent and conditional calls need separate evidence.
- A dynamic module exporting a computed token resolved a consumer in a sibling module only when global visibility was active. The [microservice controls](https://docs.nestjs.com/microservices/basics) received a TCP reply from a controller and a missing-handler response for a provider-only pattern.

## Next.js 16.5.2

All 25 [Next.js build assertions](../../tests/framework/next.cjs) passed. They include expected build failures and two explicit differences between the engine and Webpack.

| Fixture | Build outcome | Engine decision |
| --- | --- | --- |
| Unmatched literal child with a named slot and layout | Both builders reject | Require a matching page or default |
| Matched nested sibling | Both builders succeed | Accept |
| Grouped child missing a corresponding named page | Both builders reject | Compare relative public paths under the physical layout |
| Deeper descendant or path supplied by a second named slot | Turbopack rejects the unmatched slot | Report the missing fallback and link the sibling |
| No declaring parent layout | Turbopack succeeds in the tested fixture | Keep the slot observational |
| Root slot with only a root page, or with a matching settings page | Webpack rejects both. Turbopack accepts both | No denial without a concrete unmatched sibling |
| Two literal pages with the same grouped URL | Webpack rejects | Report the pair |
| Custom Webpack function on an exact default build without Turbopack configuration | Default build rejects | Report the configuration conflict |
| Explicit builder selection or a supplied Turbopack configuration | Tested builds succeed | Accept |

The [release guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/03-api-reference/03-file-conventions/parallel-routes.mdx#L92-L114) distinguishes unmatched named slots, childless parents and catch-all ancestry. The [Webpack loader](https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/build/webpack/loaders/next-app-loader/index.ts) has an additional fallback path. The root-only cases produced a missing default diagnostic with Webpack, even though no unmatched sibling could be demonstrated. Keep that difference visible in the tests. There is no cross-builder rule for it. The [slot projection](../../src/routes.ts) defers dynamic and intercepted alternatives. The build command cases follow the [upgrade guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/02-guides/upgrading/version-16.mdx#L125-L140).

## Verification and limits

A clean Git export installed the fixture dependencies offline and passed all 63 runtime tests. The ordinary suite passed 248 tests separately. The archived plugin passed local strict validation. Both inline and temporary installed Claude Code runs rejected 46 invalid actions, accepted the inherited guard and permitted a valid route Write and Edit. The CLI used a scripted loopback endpoint. No user project, permanent installation, remote model generation or upstream test suite was involved.

The runtime samples cover selected public behavior. They do not establish full framework compatibility. Keep the [31 observation-only descriptions](framework-pass.md#remaining-work) separate from this work. Next controls include provider overrides in multiple roots, conditional imports, bootstraps crossing external modules and alternate router settings. Production latency and marketplace approval remain unverified.
