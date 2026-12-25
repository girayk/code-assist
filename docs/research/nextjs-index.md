# Next.js research index

2026-12-17 · [Next.js v16.5.2](https://github.com/vercel/next.js/tree/v16.5.2) · [V1 evidence policy](../DESIGN.md)

35 topic reviews for the code-assist pack. Context7 and DeepWiki supplied discovery context. The linked release documentation, implementation and upstream assertions are the evidence. This is research only. No upstream suite or local fixtures were executed.

## Applying the findings

Resolve the workspace application, installed version, file extensions and router first. Then establish the build mode, deployment target, runtime and applicable feature flags. Treat unresolved wrappers, generated routes and runtime data as indeterminate. Do not run user configuration, read environment files or scan ignored directories.

A documented prohibition can support a candidate directly. A source-only throw requires corroborating tests. Do not block a recommendation, an optional convention, a deprecation or an unresolved input as a proven violation. Check only new violations and report location, rule, source and correction.

## Routing and file ownership

- [App Router](nextjs-app-router.md)
- [Pages Router](nextjs-pages-router.md)
- [special files](nextjs-special-files.md)
- [dynamic routes](nextjs-dynamic-routes.md)
- [layouts](nextjs-layouts.md)
- [parallel routes](nextjs-parallel-routes.md)
- [intercepting routes](nextjs-intercepting-routes.md)
- [navigation](nextjs-navigation.md)
- [Route Handlers](nextjs-route-handlers.md)
- [Pages API Routes](nextjs-pages-api-routes.md)

## Rendering and data

- [Server and Client Components](nextjs-server-client-components.md)
- [Server Actions](nextjs-server-actions.md)
- [rendering](nextjs-rendering.md)
- [streaming and Suspense](nextjs-streaming-suspense.md)
- [data fetching](nextjs-data-fetching.md)
- [caching and Cache Components](nextjs-caching.md)
- [revalidation and ISR](nextjs-revalidation-isr.md)
- [metadata](nextjs-metadata.md)

## Assets and localization

- [images](nextjs-images.md)
- [fonts](nextjs-fonts.md)
- [scripts](nextjs-scripts.md)
- [internationalization](nextjs-internationalization.md)

## Requests and platform

- [Proxy and Middleware](nextjs-proxy-middleware.md)
- [Node and Edge runtimes](nextjs-runtime.md)
- [redirects](nextjs-redirects.md)
- [rewrites](nextjs-rewrites.md)
- [headers](nextjs-headers.md)
- [instrumentation](nextjs-instrumentation.md)

## Build and operations

- [configuration](nextjs-configuration.md)
- [builds](nextjs-build.md)
- [deployment](nextjs-deployment.md)
- [static export](nextjs-static-export.md)
- [monorepos](nextjs-monorepo.md)
- [testing](nextjs-testing.md)
- [migration](nextjs-migration.md)

## Avoid duplicate diagnostics

- Page versus route ownership is one finding even if both App Router and Route Handler checks see it. A shared normalized URL alone does not prove a slot conflict.
- Pages getStaticPaths and App generateStaticParams have distinct contracts. Cache Components and static export can further constrain the latter.
- A single build option can affect multiple features. Link the configuration site and affected files instead of emitting unrelated errors for every import.

## Verification still needed

The sorter, root markup, action exports, Route Handler responses and custom route configuration have linked upstream regression examples. Other reviews rely primarily on the pinned guides. The collection does not certify other Next.js releases, every adapter, compiler plugin or custom deployment. Before implementation, pair each candidate with a failing fixture, an accepted alternative and a case that cannot be determined statically.

## Cross-framework research

- [Isolated NestJS and Next.js runtime comparison](framework-runtime.md)

- [Static expression resolution for independent packs](static-expression-resolution.md)
- [Engine capability matrix](engine-capability-matrix.md)
- [Framework feature inventory and JSON examples](framework-inventory/README.md)
- [Expanded framework evidence, plugin baselines and remaining limits](framework-evidence.md)
