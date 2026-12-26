# Engine verification across framework packs

2026-12-17 · Source checkpoint 2fee061 · [Previous results](scope-and-flow-results.md) · [Pack contract](pack-contract.md) · [Inventory](framework-inventory/README.md#executable-coverage)

This historical checkpoint predates the [correctness review](engine-review.md), which supersedes the inline identity and uncertainty details below.

The fourth pass expands the inputs understood by the existing 32 checks. The 25 documents remain independent. Of the 96 descriptions, 24 have at least one narrow check and 72 have observations or release evidence only. No operation selects a framework by name. The plugin reads source without running the project or requesting a model decision.

## What was exercised

| Area | Witness | Remaining boundary |
| --- | --- | --- |
| Async factories | [Dynamic registrations](../../tests/dynamic.test.cjs) change a key returned by an async static factory. Disabling awaitImports in the pack keeps it uncertain. | Runtime loaders and arbitrary effects |
| Promise results | [Language adapter](../../src/language.ts) projects await, Promise.resolve, ordered Promise.all and selected then callbacks. A pending key stays unresolved. | Rejections, custom thenables and unknown members |
| Conditions | [Language tests](../../tests/language.test.cjs) retain facts common to both return paths. Effectful guards and differences in field presence can prevent a proof. | Loops, exceptions and arbitrary control flow |
| Callback dispatch | [Route tests](../../tests/modules.test.cjs) follow an aliased callback through an imported helper. Unused callbacks have no invocation witness. | External schedulers and unbounded recursion |
| Inheritance | [Override tests](../../tests/inheritance.test.cjs) distinguish constructor metadata, optional properties and shadowed methods. Findings retain the active registration and evidence location. | Computed properties, unresolved bases and mixed metadata |
| Dynamic imports and barrels | [Export projection](../../src/exports.ts) follows local value exports through stars, omits default from stars and excludes erased types. [Graph tests](../../tests/modules.test.cjs) cover direct literal imports, conditional paths and collisions. | Computed paths, bundler transforms and tree shaking |
| Returns and effects | [Flow tests](../../tests/modules.test.cjs) trace async list results, early exits, short circuits and calls made while evaluating a condition. | The analysis cannot prove arbitrary helper purity |
| Mutation and references | [Write tests](../../tests/registrations.test.cjs) invalidate stale lists through parameters, destructuring, aliases, dispatched callbacks and branch returns. [Trace tests](../../tests/language.test.cjs) keep the write location. | Aliases can be conservatively invalidated together. External mutations may escape detection. |
| Dynamic identity | [Instance tests](../../tests/dynamic.test.cjs) reorder and insert sibling calls. Only the new instance adds a missing dependency. A shared constant stays one instance. | Renames, changed inline expressions and runtime deduplication |
| Local uncertainty | A prior gap weakens the same [request](../../tests/registrations.test.cjs), [component](../../tests/fields.test.cjs) or [route export](../../tests/modules.test.cjs). A separate proven change stays visible. | Unresolved whole scopes still weaken their partition. Repeated uses under the same owner can share a slot. |

## Release evidence and implementation choices

The NestJS v12.7.2 [module compiler](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/compiler.ts#L24-L38) awaits a supplied module. The [injector](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L683-L723), [injection decorator](https://github.com/nestjs/nest/blob/v12.7.2/packages/common/decorators/core/inject.decorator.ts#L52-L65) and [method scanner](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/metadata-scanner.ts#L80-L122) informed the inherited cases. The [pack](https://github.com/girayk/code-assist-packs/blob/main/npm/@nestjs/core/v12/pack.json) opts into awaiting module inputs and declares inheritance separately for parameters, properties and methods. The [previous report](scope-and-flow-results.md#added-predicates) records the Next.js release evidence.

The host bounds branch splitting, call depth and traversal. A route path supports up to 512 function visits and a chain depth of 32. A helper body allows 16 unresolved branch splits. The class traversal covers up to 32 classes. These limits are pilot settings. A global analysis budget failure stops the check.

A dynamic object's comparison key uses a digest of a named top-level binding when available. Anonymous instances use the parent identity, file and a printed expression without comments. Only identical anchors require an ordinal. Separate application roots still compare independently. An unresolved lookup position excludes the requested key from its uncertainty slot, so replacing an unknown expression with a literal cannot by itself prove novelty.

## Reproduction and results

- A clean Git export installed eight cached packages with lifecycle scripts disabled. All 155 tests passed, up from 129. Local strict validation and ZIP integrity passed. All 60 extracted files matched the working package byte for byte.
- The [Claude Code 2.1.351 harness](../../scripts/claude-smoke.cjs) loaded the ZIP directly and through a temporary local marketplace install. Each session denied 12 invalid edits or writes and accepted a valid Write and Edit. The changed fixtures use inherited injection, an async registration with an ordered promise group, a literal dynamic import through a barrel and an explicitly dispatched callback. The client used scripted loopback responses in temporary homes. No real model, user application, permanent install, upstream suite or publication was involved.
- The [measurement script](../../scripts/measure.cjs) started 30 fresh processes. The table shows the median of five repeats after an initial run. Caller count refers to synthetic code references. These timings do not measure deep production import graphs.

| Scenario | Previous median in ms | Current median in ms |
| --- | ---: | ---: |
| Disabled | 66.5 | 62.8 |
| Route edit, 100 callers | 269.4 | 272.6 |
| Key edit, 100 callers | 263.4 | 268.7 |
| Route edit, 1,000 callers | 548.4 | 560.2 |
| Key edit, 1,000 callers | 581.5 | 659.2 |

The largest measured change was 77.7 ms for the shared key edit at 1,000 callers. Profile repeated workloads before attributing the difference to one code path. Next controls should cover indirect external writes, equivalent inline configuration edits and bundler-specific reachability. The directory publication checks for a project license and icon remain separate from local validation.
