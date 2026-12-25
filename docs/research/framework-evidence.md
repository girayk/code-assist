# Framework evidence and session continuity

2026-12-17 · [Previous runtime comparison](framework-runtime.md) · [Pack contract](pack-contract.md) · [Exact inventory](framework-inventory/README.md#executable-coverage)

The engine still interprets independent packs. The first 96 descriptions retain 95 checks across 65 descriptions. The 31 observation-only rows now have more specific evidence. No observation was promoted to a blocking rule merely because a test generated it. SvelteKit remains a separate third framework. The three data adapters remain independently activated Nest integrations. This pass does not implement general database or query semantics.

## Eight engine questions

| Question | Evidence now available | Boundary |
| --- | --- | --- |
| Multiple applications | The same controller under two named receivers preserves separate prefixes and conflict subjects. Two test containers use the same helper with different overrides. | Names, file moves and anonymous entry identities can still change between snapshots. |
| Provider overrides | A compiled test builder follows imported module classes and the last value, class or simple factory replacement. The installed [builder](https://github.com/nestjs/nest/blob/v12.7.2/packages/testing/testing-module.builder.ts) and [instance wrapper](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/instance-wrapper.ts) determine replacement semantics. | Duplicate tokens, dynamic registries, inherited module metadata and additional factory options remain unresolved. |
| Conditional imports | Two static and two runtime conditions choose different dependencies for the same guard. The runtime-dependent cases remain unknown even when the fixture knows the answer. | Arbitrary branch correlations and external providers remain open. |
| Cross-file helpers | Imported helpers and immutable aliases preserve arguments and receiver ownership. Both reads and metadata registrations can use computed keys from another module. | Opaque calls, nested dispatch and mutable bindings can lose identity. |
| Transitive dependencies | An imported global module re-exports a provider. The listener has a two-edge request dependency. Its initialization hook ran only for the static control. | A declared path is reported as evidence. It cannot predict every invocation. |
| Configuration | Next.js 16.5.2 uses the settled export for layout analysis. The default build command reads the immediate result. | Zero-argument local factories are supported. Inputs such as phase or an external wrapper remain unknown. |
| Router settings | NestJS 12.7.2 served two URI versions with the prefix disabled and rejected two lists with one common version under strict conflict settings. SvelteKit 3.5.3 retained page and endpoint roles under three directory choices. | Neutral symbols, unverified adapters, custom plugins and external roots need separate evidence. |
| Mutations | A standalone external function receiving a literal container through a local alias invalidates the projected value. | This does not cover every mutation through callbacks, properties, delayed writes or unknown aliases. |

The [context tests](../../tests/context.test.cjs) include paired before and after reports. [NestJS probes](../../tests/framework/nest.cjs) use real dependency injection, compilation, lifecycle hooks and loopback listeners. The [Next.js builds](../../tests/framework/next.cjs) corrected a false denial during development. An async factory with a custom Webpack field passed the default Turbopack build. A synchronous factory returning the same object failed. The [command check](https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/lib/turbopack-warning.ts) does not await the factory. The [configuration normalizer](https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/server/config-shared.ts) does. Keep the async case uncertain for this command. See the [third framework study](sveltekit-route-ownership.md#executable-comparison-on-2026-12-17) for the manifest-only comparison.

## What the 31 rows mean

- [16 NestJS rows](framework-inventory/nestjs-coverage.md) include per-root visibility, lifecycle witnesses, version lists, selected option shapes, request arguments, immediate transport accessors, metadata key candidates and scoped storage reads. None establishes arbitrary runtime dispatch.
- [Six Next.js rows](framework-inventory/nextjs-coverage.md) now distinguish deferred settings, workspace option shapes, nested render boundaries, unshadowed hook guards, deployment labels and direct runner evidence. Neither environment contents nor external paths are read.
- [Six framework integrations](framework-inventory/nestjs-integrations-coverage.md) expose returned resolver classes, listener signatures, cancellation fields, direct validation methods, nested static delivery options and project-local generator options.
- [TypeORM](nestjs-ext-typeorm.md#adapter-navigation-on-2026-12-17), [Sequelize](nestjs-ext-sequelize.md#adapter-navigation-on-2026-12-17) and [Mongoose](nestjs-ext-mongoose.md#adapter-navigation-on-2026-12-17) use a separate input link for each pack and consumer. A matching declaration or name and connection identifies a candidate. No connection was opened. Missing candidates are advisory because provider visibility, schema identities and custom registrations may differ.

The [selector fixtures](../../tests/sites.test.cjs), [file fixtures](../../tests/files.test.cjs) and [manifest fixtures](../../tests/manifest.test.cjs) verify these projections. Sensitive sample values in the new argument and option projections stay out of their output. This is not a blanket guarantee for all map entries. Existing lookup diagnostics intentionally include token and path identities.

## Review and plugin verification

Two language model reviews covered abstract comparison and session designs. No repository source was submitted. Their concerns included loss of application identity, interruption and false novelty after uncertainty. Local review and actual framework behavior determined the changes. Pinned repository sources, separately installed packages and existing studies were used.

[Session tests](../../tests/hooks.test.cjs) simulate a source change during a read, stale settings, damaged state, repeat prompts after a blocked stop and unrelated changes between prompts. Baselines record a checksum, configuration, engine and pack revision signature plus unresolved finding multiplicities. Existing sessions created with the previous format need a new session. The second read is a consistency check. It cannot prevent a later write. Concurrent writers and interrupted actions before any post-action check can still leave gaps.

[Reuse tests](../../tests/engine.test.cjs) distinguish barrel aliases of one local implementation from another connection, a shared call and a changed query. Sorting now serializes each row once. Comparison indexes earlier ownership, revisions and uncertainty by consumer and pack. Five repeat samples in fresh processes gave a median of 62.1 ms disabled, 571.5 ms for the 1,000-owner edit and 553.4 ms for a shared token edit at 1,000 callers. The earlier shared token run measured 621.1 ms. These synthetic runs do not establish a trend or a production latency bound.

## Reproduction and results

Follow the [build instructions](../../README.md#develop-locally) and [fixture instructions](../../README.md#develop-locally). This run used Node 26.15.0. The optional framework fixtures require at least 22.17 for the pinned Kit package. To check the archive explicitly after packaging, run both commands below.

```sh
node scripts/claude-smoke.cjs --archive
node scripts/claude-smoke.cjs --archive --installed
```

| Check | Result |
| --- | --- |
| Ordinary suite on a clean Git export | 269 passed |
| Isolated framework suite on both the workspace and a clean Git export | 51 NestJS cases, 28 Next.js production builds and three SvelteKit manifests passed |
| Local strict validator and ZIP | Passed. All 60 entries matched a clean build byte for byte. |
| Claude Code 2.1.351 inline archive and temporary installation | Each rejected 46 invalid operations and accepted the inherited guard and valid route Write and Edit. The driver used scripted loopback replies. |

No real user application, external model generation in the plugin, upstream test suite, browser session, live broker or database was needed. No installation was retained. Directory submission still lacks a license and the validator recommends an icon. Publication requires a separate decision.
