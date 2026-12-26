# Framework feature inventory

2026-12-17 · [Design decision](../../DESIGN.md#2026-12-17--framework-language-coverage) · Research data only

The inventory covers the 76 existing topic reviews. It does not claim complete coverage of either published API. Start with the [worked cases](examples.json) and look up each qualified feature in its file.

| File | Contents |
| --- | --- |
| [NestJS](nestjs.json) | 38 descriptions from Nest core and related topics, including injection and route resolution |
| [Next.js](nextjs.json) | 39 descriptions including App Router, Pages Router, exports, components and build settings |
| [NestJS integrations](nestjs-integrations.json) | 19 descriptions from 18 separately versioned reviews, kept outside the base framework contract |
| [Examples](examples.json) | 23 proposed observations and expected outcomes for a future evaluator |

Each framework description stands alone. The language should express all observed features without a global feature catalog, cross-pack imports or inheritance. Integration context and role hints are descriptive labels only. The shared examples are research cases, never pack inputs. The [capability matrix](../engine-capability-matrix.md) tracks candidate needs separately.

The [NestJS token study](../nestjs-injection-tracing.md) illustrates a pack-local projection shared by the injection and registration sites. The [expression study](../static-expression-resolution.md) proposes a common engine operation, resolveExpression. NestJS asks for key identity and Next.js asks for the final values of two option fields. Each pack declares its inputs independently. The follow, call and symbol cases previously listed in the token projection are language semantics described in the study. The JSON operation and its parameters are illustrative.

## Reading a description

- A qualified reference combines the file's name field and a feature key. Local relations resolve in that file. Integration snapshots apply independently. Resolve actual package identities for the consumer before selecting evidence.
- Match describes the candidate site, its expected origin and alternative selectors. Resolve aliases and receiver identity. Patterns include literal names, role labels and path examples. They are proposed vocabulary without an executable grammar. A bare identifier, inferred interface or suffix cannot establish registration.
- Extract lists desired facts. Scope identifies the local partition within the consumer, active application and before or after view. Each fact should retain source locations, origin and certainty. Relations identify other descriptions needed for interpretation.
- Bindings, resolve, derive and predicate examples explore a possible JSON syntax. Follow explicit tokens before interpreting runtime metadata. Preserve direct targets separately from alias endpoints. An unknown explicit token stays unresolved. Do not execute source code or read secrets.
- Candidate references point into the linked reviews. They do not grant blocking authority. The testing reference reuses the scoped lookup checks. Several reviews contain only observations. CLI suffixes are user-supplied examples pending verification against generator versions and overrides.
- Source links establish review provenance. Some selectors are proposed extrapolations and need API-level checks. Unknown, inactive, absent and invalid inputs must remain distinguishable. Defaults, optional conventions and explicit requirements need separate evidence.

## Verification and limits

Local checks parsed JSON with duplicate-key rejection, compared topic paths and candidate references with the research collection, checked local relations and verified independent feature references. The expected results are paper examples. No parser, evaluator, upstream tests or application code ran. The DSL syntax and implementation plan remain open.

The [compatibility baseline](baseline.md) records the pilot capabilities before the second pass.

## Executable coverage

The [third pass](../scope-and-flow-results.md) assessed all 96 descriptions separately. The [fourth pass](../engine-depth-results.md) expanded the supported inputs for existing operations. The [coverage expansion](../coverage-expansion.md) examined the 72 observation-only descriptions and expanded existing checks. The [application and flow pass](../application-flow-results.md) added eight checks across five more descriptions. The [framework pass](../framework-pass.md) added twenty checks across fifteen more descriptions. A single description can have several rules. A rule can touch several descriptions. A feature may have only one of its requested facts available. This table measures the existence of evidence, with no claim that the complete behavior is implemented.

| Assessment | Descriptions | Rule | Map | Open |
| --- | ---: | ---: | ---: | ---: |
| [NestJS](nestjs-coverage.md) | 38 | 38 | 0 | 0 |
| [Next.js](nextjs-coverage.md) | 39 | 39 | 0 | 0 |
| [Integrations](nestjs-integrations-coverage.md) | 19 | 19 | 0 | 0 |
| Total | 96 | 96 | 0 | 0 |

- **Rule** means that a narrow predicate can produce a finding in a verified release. The fixture must actually trigger it. Only a comparable new violation with blocking authority can deny a source edit. The evidence review cleared 116 narrow cases for blocking and held 17 as advisories. Missing pipe or filter members alone remain advisory. An incorrect container type for pageExtensions or distDir also remains advisory. Review the observable subset before interpreting counts. See the [decision review](../decision-review.md) and each row’s remaining work. There are 133 distinct predicates across 96 descriptions.
- **Map** means that a synthetic input produced at least one relevant observation or release binding. A selector can show only an origin and a call shape. A binding records the consumer, locked target, pack evidence and any unverified rules. The [pnpm controls](../../../tests/pnpm.test.cjs) exercise release selection without adding inventory topics. Other rows show deeper resolution such as alias paths and structural cycles. No blocking decision follows from these alone.
- **Open** would mean the row has no executable evidence. Every row still has a remaining-work column. The missing work includes runtime registration, external effects, computed imports, component graphs, actual runtime versions and integration-specific relationships.

The [NestJS 12.6.3 review](../nest-12.6.3.md) changes release eligibility within the same 38 NestJS descriptions. The 53 core checks split into 46 potentially blocking and seven advisory on that pair, compared with 48 and five on 12.7.2.

The [Next.js release matrix](../next-release-review.md) keeps the same 39 descriptions. Of the 45 IDs, 41 have a blocking case at 16.3.5 and 33 at 15.5.26. Nine predicates do not apply to 15.5.26. The feature table retains the remaining work for every row.

The [coverage test](../../../tests/coverage.test.cjs) compares exact feature keys and source links, matches witnesses against a synthetic analysis and reconciles every deployed rule. [Selector tests](../../../tests/sites.test.cjs) also change import origins and installed versions. The inventory fixtures are synthetic compiler inputs, including intentionally invalid cases. The separate [runtime comparison](../framework-runtime.md) runs selected applications and builds against locked releases. These tables and the three inventories are never runtime inputs. [SvelteKit](https://github.com/girayk/code-assist-packs/blob/main/npm/@sveltejs/kit/v3/pack.json) is an independent third framework probe outside these counts.

The [follow-up evidence](../framework-evidence.md) expanded the earlier 31 map rows. The [configuration pass](../framework-pass.md#configuration-and-deployment) added checks to two of those descriptions. The [application pass](../framework-pass.md#application-contexts) covered four more.

## External packs (published in `code-assist-packs`)

The `girayk/code-assist-packs` release `v2026.12.18.2` adds `@mikro-orm/nestjs` 7.1.0, `@mikro-orm/core` 7.2.15, and `zod` 4.6.7 (28 packs and 150 rule IDs total). The 96 descriptions above track the December 17 framework snapshot. The coverage tests account for the loaded catalog using those inventories and each pack's evidence table. The catalog and registry tests check pack paths and release files against the catalog on disk.

| Pack | Rule | Observable subset | Remaining work |
| --- | --- | --- | --- |
| `nest-mikro-orm` | `NEST-MIKRO-001` | The shared selector witness triggers the documented requirement for explicit `forRoot` options. Calls with opaque options retain an unknown result. | Resolve async provider options, named repository visibility and request-context activation. |
| `mikro-orm` | `MIKRO-001` through `MIKRO-004` | Direct module-level `init` options, missing `defineEntity` properties and non-callable `RequestContext.create` callbacks can block. Disjoint declared Node.js ranges are advisory. | Resolve awaited and nested initialization, discovery and driver options, entity registration order, active request contexts and raw query ordering. |
| `zod` | `ZOD-001` through `ZOD-012` | Two advisories across six resolved import origins for `zod` and `zod/v4`. They observe missing typed `record` value arguments and missing or invalid `codec` handlers. Supplied opaque arguments stay unknown. | Resolve schema field and format facts, async parsing, discriminated union options, JSON Schema conversion and dialect-specific imports. |

## Published additions (`v2026.12.18.3`)

The `girayk/code-assist-packs` release `v2026.12.18.3` adds the MikroORM 7.2.13 core release pin, `@mikro-orm/postgresql` 7.2.13, and `NEST-MIKRO-002` (29 packs and 152 unique rule IDs total). The additional core release record reuses `MIKRO-001` and `MIKRO-002` with evidence from 7.2.13. All 159 decision and coverage tests, six pack tests, and six registry tests passed against that catalog.

| Pack | Rule | Observable subset | Remaining work |
| --- | --- | --- | --- |
| `mikro-orm-postgresql` | `MIKRO-PG-001` | Advisory for missing or nullish options at the PostgreSQL `MikroORM.init` entry point. The driver's typed API expects options and the runtime can use settings supplied through the environment. | Resolve effective options and driver-specific query contracts. |

### Current catalog with module-scoped repository registration

The current combined catalog includes `NEST-MIKRO-002` and has 29 packs and 152 rule IDs. All 160 decision and coverage tests passed against this catalog.

| Pack | Rule | Observable subset | Remaining work |
| --- | --- | --- | --- |
| `nest-mikro-orm` | `NEST-MIKRO-002` | The fixture passes a same-context repository injection, reports a mismatched context in a closed module, and leaves a dynamic entity list unresolved. | Verify repository visibility through runtime-created modules and custom providers. |

## Extended selector coverage

The [shared decision tests](../../../tests/decision-evidence.test.cjs) cover invalid inputs, valid neighbors, and unresolved inputs using the loaded catalog. See the [evidence review](../decision-review.md) for the decision standard and [code-assist-packs](https://github.com/girayk/code-assist-packs) for the released catalog.

| Pack | Rules | Observable subset | Remaining work |
| --- | --- | --- | --- |
| `zod` | `ZOD-*` | Shared IDs across equivalent import forms, typed factory advisories, and removed factory and constructor checks. | Resolve schema members, receiver methods, and asynchronous parsing. Preserve empty discriminator keys. |
| `tanstack-react-query` | `TQ-QUERY-*` | Options objects, provider clients, parallel query arrays, pagination and the removed hashing name. | Resolve effective query defaults, providers, and explicit nullable starting cursors. |
| `tanstack-react-router` | `TQ-ROUTER-*` | Route callbacks, public router option shapes, provider instances and route factory inputs. | Resolve tree membership, generated paths, and the context-dependent output of a curried route factory. |
| `mikro-orm` | `MIKRO-*` | Explicit options, Node compatibility, schema metadata, callbacks and removed initialization and collection APIs. | Resolve effective driver and entity options, registration ordering and instance API migrations. |
| `pg-boss` | `PGBOSS-*` | Required constructor, job and worker arguments, known schedule expression shapes and batch arrays. Declared Node compatibility and the type of the send options are advisory. | Resolve startup and queue creation order, worker callback overloads, and job and recurrence validation. |
| `vite` | `VITE-*` | Object-form merge arguments, missing config or env helper arguments and the reserved `local` mode. Declared Node compatibility is advisory. | Resolve effective config and detect empty client env prefixes across optional string and array forms. |
| `react` | `REACT-*` | Checks required element, resource, reducer, subscription, and calculation arguments and calls to the removed `createFactory` export. Missing arguments for diagnostic-only callbacks receive advisory feedback. | Resolve component and resource identity, Hook context, nullable dependencies, and callback behavior. |
| `react-dom` | `REACT-DOM-*` | Checks client containers, the form reset argument, and calls to removed client, server, and test utility APIs. Resource hints and the legacy `act` wrapper receive advisory feedback. | Resolve nullable options, server rendering input and DOM node shapes, root lifecycle, and nested test utility references. |
| `tanstack-react-form` | `TQ-FORM-*` | Options objects for `useForm`, `useField`, `createFormHook` and `formOptions`, required `form`/`name` field options, and the contexts and component maps required by `createFormHook`. A missing options object, `form` or `name` in `useField` and an invalid `makePathArray` path can block. The other checks are advisory. | Resolve `formOptions` results, `form.Field` binding, and `createFormHook` defaults; `mergeForm` accepts nullish inputs and re-exported store hooks belong to their own release. |
| `tanstack-react-table` | `TQ-TABLE-*` | `useTable` options and the required `features` option, `tableOptions` and `createTableHook` option objects, the renamed `useReactTable` hook, the v8 row-model getters that left the main entry, and declared Node compatibility. | Resolve `tableFeatures` registration, row-model placement, and the separate legacy entry; `flexRender` accepts nullish templates. |
| `vitest` | `VITEST-*` | `vi.spyOn` targets, lifecycle hook callbacks, the `vi.hoisted` factory, module-mocking path arguments, removed top-level `bench` and `sequential` chains, and declared Node compatibility. | Resolve test-context fixtures, config helper unions, and removed deprecated entrypoints; collector names coerce any value. |

## Module-scoped injection visibility

The [shared decision tests](../../../tests/decision-evidence.test.cjs) assert a visible registration, an advisory for a missing registration, and an unresolved input for each rule. Pack evidence records the published release and pinned source and runtime assertions. See the [decision review](../decision-review.md) for the evidence standard and [code-assist-packs](https://github.com/girayk/code-assist-packs) for the released catalog.

| Pack | Advisory rule | Observable subset | Remaining work |
| --- | --- | --- | --- |
| `nest-typeorm` | `NEST-TYPEORM-003` | `InjectRepository` matches an entity registered via `forFeature` on the same data source, including an imported module that re-exports `TypeOrmModule`. | Resolve object-valued data sources and repositories registered under custom providers. |
| `nest-mongoose` | `NEST-MONGOOSE-002` | `InjectModel` matches a statically known model name. An omitted connection stays distinct from a connection named `default`. | Resolve `forFeatureAsync`, discriminator providers, class `.name`, and custom providers. |
| `nest-sequelize` | `NEST-SEQUELIZE-003` | `InjectModel` matches a model registered on the same connection. A registration in a module that keeps its model providers private does not satisfy the consumer. | Resolve object-valued connections and model providers defined by the application. |
| `nest-bullmq` | `NEST-QUEUE-004` | `InjectQueue` matches the name in the first `registerQueue` argument. The Redis configuration key does not affect the queue token. | Follow the rest of the queue arguments, `registerQueueAsync`, and custom providers. |
