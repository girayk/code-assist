# Parser and runtime evidence for the Claude Code plugin

2026-12-17 · Research proposal · [Recorded samples](samples.csv) · [Reproduction and assertions](replay.md) · [Engine draft](../../specs/engine-data-flow.md)

## Recommendation for the first pilot

Start with a TypeScript implementation, an analyzer-owned TypeScript 6.0.3 Compiler API behind a small language adapter and a single CommonJS bundle launched by Node. Keep the same adapter for JS, JSX, TS and TSX. Keep a Bun executable as a distribution candidate for machines without Node or projects with frequent repeated launches. Revisit the choice after testing through [Claude Code](../claude-code-plugin-boundaries.md). No dependency, runtime or performance threshold is approved.

Three observations drive this proposal.

1. Changing one re-export redirected all 250 unchanged call sites in the 1,002-file case. Project-wide binding matters even when a proposed edit contains no decorator or call. A syntax-only prefilter that drops that edit loses evidence.
2. The checker found the helper, defaults and local bindings. Its result type for the call was just `string`. Keep [expression tracing](../static-expression-resolution.md) separate from symbol lookup. Both registration and injection need the same identity analysis.
3. The 8.42 MiB Node bundle ran without a local dependency tree. A 105.14 MiB standalone Bun executable was faster after its first launch. Every fresh copy had a substantial first-launch cost here. The shipping decision depends on installation behavior and launch frequency.

## What the binding tests establish

All inputs were invented in memory. No application code was imported, executed or taken from a user project. The following checks passed under both Node and Bun with TypeScript 6.0.3.

| Probe | Observed evidence | Consequence for the design |
| --- | --- | --- |
| [Two ends of an injection](replay.md#bindingscjs) | The decorator argument `k()` and registration `k('USERS')` reached the same `getServiceToken` declaration through a renamed re-export. The declared parameter type resolved to `UsersService`. The return expression referenced the parameter and a local constant. | The source gives a default of `USERS`, separator `_` and suffix `SERVICE`. By hand these yield `USERS_SERVICE` for both calls. The test inspects each input. It does **not** evaluate the function, resolve a module's providers or establish a self-injection error. |
| Shadowing and missing bodies | A same-spelled call inside a function bound to a local parameter. An ambient function had a declaration and no body. | Follow symbols before interpreting calls. Seek a versioned pack mapping for a known external helper. Otherwise preserve the missing implementation as an evidence gap. |
| Type-only import | The checker still led to the helper declaration through `import type`. Using it as a value produced TS1361. | Verify the value path, including intermediate re-exports. A matching terminal symbol alone can give a false positive. For this example a runtime import supplies the value. |
| [Consumer-specific resolution](replay.md#consumerscjs) | Identical `shared.js` bytes importing `@app/tokens` selected either `a/tokens.ts` or `b/tokens.ts` through different paths settings. With the first target withheld, its declaration disappeared and TS2307 was observed. Restoring the target restored the original binding. | Partition facts by consumer, effective settings and view. Never reuse a resolution by source path or content alone. The probe supplies settings directly and does not test config discovery, symlinks or ignored-file filtering. |
| [Unicode and incomplete syntax](replay.md#positionscjs) | After `// ığ🚀` and a newline, the decorator starts after 7 code points, 8 UTF-16 code units or 12 UTF-8 bytes. TypeScript, Oxc and the tested Tree-sitter JS binding returned 8. SWC returned 13. All four accepted the valid parameter decorator. For a truncated decorator TypeScript and Oxc reported an error, Tree-sitter marked the root and SWC threw. | Preserve original bytes and source version. Normalize offsets and line endings once before reporting locations. Detect parse errors even when a tree exists. Verify BOM, CRLF and multiple spans before adopting any conversion. |

The synthetic decorator in the binding test uses a local declaration. The timed corpus leaves external imports and the service type unresolved on purpose. These tests establish language behavior. Eligibility to block still requires [framework evidence](../../DESIGN.md#2026-12-17--evidence-for-v1-rules) and a new finding. The spelling of a decorator in a probe cannot establish its origin in user code.

## Measurements

Apple M2 arm64, 24 GiB, macOS 27.3, Node 26.15.0, Bun 1.4.5, npm 11.21.3 and Python 3.9.6. The first run recorded 592 process launches across 74 configurations. Each table reports wall milliseconds from before spawn through exit, median of seven after one excluded round per configuration. Each observation uses a fresh process. Runs were serial, in shuffled order within a series. Filesystem caches remained available. These are neither tail-latency estimates nor Claude Code hook timings.

Each group adds one small decorated TypeScript class, one TSX component, a JS fetch with nested options and one JSX component. Two shared files supply the function and re-export. The 102 and 1,002 file single views contain just 11,674 and 116,974 bytes. A pair adds an alternate function and redirects the export in the proposed view. All consumers remain byte-identical. Each view rebuilds its program independently inside the same process. There is no persistent analysis service, full diagnostic pass, standard library, ambient package load, rule evaluation, project discovery, real edit reconstruction or comparison of findings.

### One view

| Measured work | Node 102 | Bun 102 | Node 1,002 | Bun 1,002 |
| --- | ---: | ---: | ---: | ---: |
| Generate input and report only | 56.6 | 9.8 | 55.7 | 10.8 |
| Oxc 0.163.0 visitor | 64.9 | 18.3 | 85.9 | 31.8 |
| SWC core 1.16.31 object walk | 80.5 | 32.2 | 99.7 | 46.1 |
| Tree-sitter 0.21.1 descendant query | 72.8 | 25.1 | 94.0 | 44.6 |
| TypeScript 5.9.3 syntax walk | 151.7 | 206.8 | 173.6 | 228.8 |
| TypeScript 6.0.3 syntax walk | 150.8 | 212.7 | 173.7 | 229.6 |
| TypeScript 5.9.3 with bindings | 169.3 | 227.8 | 216.0 | 267.8 |
| TypeScript 6.0.3 with bindings | 169.1 | 228.6 | 213.2 | 267.1 |
| ts-morph 28.0.0 with bindings | 212.8 | 308.0 | 269.3 | 361.4 |
| TypeScript 7.0.2 async with bindings | 128.0 | 84.0 | 369.5 | 222.8 |

Syntax rows verify two decorators per group. Binding rows also check one alias per group through the barrel to its named value declaration in the expected file. Traversal and JS conversion costs vary by API. The 31.8 ms Oxc result answers a smaller question than the 213.2 ms TypeScript result. None of these measurements establishes a speed ranking for whole engines.

### Two views per process

| Approach | Node 102 | Bun 102 | Node 1,002 | Bun 1,002 |
| --- | ---: | ---: | ---: | ---: |
| TypeScript 6.0.3 | 177.2 | 231.3 | 249.5 | 293.1 |
| ts-morph with its TypeScript 6.0.2 | 219.9 | 314.0 | 308.9 | 393.0 |
| TypeScript 7 async, sequential file and alias requests | 165.0 | 111.0 | 616.4 | 366.8 |
| TypeScript 7 async, up to 32 concurrent requests | 150.4 | 101.5 | 483.2 | 280.7 |

Both TypeScript 7 paths batch symbol lookup and create a fresh native API session per view. Concurrency improves that path substantially. Snapshot reuse and a long-running server could change the result. The ts-morph probe creates the in-memory project and walks its underlying compiler objects. No wrapper-based refactoring was measured. TypeScript 6 and ts-morph use fresh projects and a shared loaded JS module per process. These are different setup and transport costs.

### Delivery and first launch

The same TypeScript 6-only driver was built twice with [Bun's bundler](https://bun.com/docs/bundler). Each round copied one artifact to a new directory, supplied a temporary home and minimal system PATH, then ran that copy twice in separate processes. Node was launched by absolute path. The executable ran directly. Neither copy had a sibling node_modules directory. Copy time is excluded.

| Artifact | Bytes | 1,002 first | 1,002 repeat | 5,002 first | 5,002 repeat |
| --- | ---: | ---: | ---: | ---: | ---: |
| Node CommonJS, external Node required | 8,831,811 | 258.1 | 254.8 | 474.9 | 474.5 |
| Bun compiled with bytecode, macOS arm64 | 110,245,890 | 966.7 | 104.9 | 1,131.1 | 274.1 |

At 1,002 files the seven first launches of newly copied executables ranged from 952.6 to 1,001.3 ms. Repeat launches ranged from 93.7 to 110.6 ms. The cause was not isolated. At 5,002 files each view checked 1,250 redirected calls and 2,500 decorators. The median peak resident sizes for repeat launches were 254.6 MiB for Node and 253.8 MiB for the executable. Sizes omit the externally installed Node runtime and any future plugin assets. No compressed download, signing or update was tested.

A separate scale series reused the same artifact path with a clean environment. At 1,002 / 5,002 files the unbundled TypeScript 6-only script took 252.4 / 478.5 ms on Node and 184.6 / 381.4 ms on Bun. Enabling [Node's module compile cache](https://nodejs.org/api/module.html#module-compile-cache) in the temporary lab yielded 190.3 / 416.1 ms after warm-up. The executable took 104.3 / 284.4 ms. This cache stores compiled modules. It provides no project resolution or change tracking. The multi-candidate driver and the isolated driver differ in code and environment, especially relevant to the unbundled Bun times. Compare like series. Memory samples exclude child processes, so they cannot rank TypeScript 7's total footprint.

### Clean replay

A [second set of 592 launches](replication.csv) used the archived scripts in a different temporary directory after an offline npm ci with lifecycle scripts disabled. All expected series, counts and target assertions passed again. The separate TypeScript 7 sync smoke probe reproduced the Bun failure. The tables above use the first run only.

For 5,002 files the second run measured 462.0 / 474.1 ms on first / repeated launch of the Node bundle and 1,154.0 / 274.5 ms for the executable. The rebuilt Node file was 8,831,873 bytes, 62 bytes larger than in the first run. The executable size was unchanged. This checks behavior and the direction of the timing difference on the same machine. It does not establish reproducible binary contents or portability.

## Evidence and tradeoffs by candidate

- **TypeScript 6.0.3.** The [Compiler API guide](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API), [alias resolution](https://github.com/microsoft/TypeScript/blob/v6.0.3/src/compiler/checker.ts#L4301) and [program test](https://github.com/microsoft/TypeScript/blob/v6.0.3/src/testRunner/unittests/programApi.ts#L209-L221) support explicit hosts and symbol lookup. [getConstantValue](https://github.com/microsoft/TypeScript/blob/v6.0.3/src/compiler/checker.ts#L51072) handles restricted enum cases. General helper evaluation still needs its own proof. Pin the analyzer separately from the consumer's compiler and test differences in syntax and module resolution against the consumer version. Never require arbitrary project packages to analyze them.
- **TypeScript 7.0.2.** [Microsoft describes the API transition](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/). The installed root exported only version information. The experiments used unstable subpaths. The upstream [alias test](https://github.com/microsoft/TypeScript/blob/v7.0.2/tsc/_packages/native-preview/test/async/api.test.ts#L100-L119) checks one hop. The [filesystem contract](https://github.com/microsoft/TypeScript/blob/v7.0.2/tsc/_packages/native-preview/src/api/fs.ts#L8-L22) permits real filesystem fallback for an undefined read. The probe returned null on a missing file and empty entries for absent directories. A production adapter would need to audit every path callback. [Sync lookup](replay.md#smokecjs) worked on Node and failed in Bun 1.4.5 when the channel read `stdout._handle.fd`. [Async lookup](replay.md#asynccjs) worked in both. Reassess once the supported interface and distribution are clear.
- **ts-morph 28.0.0.** Its [memory filesystem](https://ts-morph.com/setup/file-system), [project setup](https://github.com/dsherret/ts-morph/blob/699815f54ae9b5c2a93f016ba1a9df1e8ac1c014/packages/ts-morph/src/Project.ts#L132-L143) and [tests](https://github.com/dsherret/ts-morph/blob/699815f54ae9b5c2a93f016ba1a9df1e8ac1c014/packages/ts-morph/src/tests/projectTests.ts#L217-L236) are useful for convenient navigation. The measured read-only path still delegates to TypeScript. A second layer would need a demonstrated benefit for a real check.
- **Oxc and SWC.** The [Oxc parser](https://oxc.rs/docs/guide/usage/parser), [binding](https://github.com/oxc-project/oxc/blob/fb1f146b8c52beeda053eca28fc0cf0fb48b7c9d/napi/parser/src/lib.rs#L141-L161) and [UTF-16 test](https://github.com/oxc-project/oxc/blob/fb1f146b8c52beeda053eca28fc0cf0fb48b7c9d/napi/parser/test/parse.test.ts#L755-L760) support the syntax experiment. SWC exposes [core parsing](https://swc.rs/docs/usage/core), a [synchronous wrapper](https://github.com/swc-project/swc/blob/v1.16.31/packages/core/src/index.ts#L519-L525) and [basic AST assertions](https://github.com/swc-project/swc/blob/v1.16.31/packages/core/__tests__/parse/api_test.js#L11-L17). The measured bindings did no cross-file resolution. A native Rust host might avoid JS conversion but would need equivalent resolution and platform builds. Neither rustc nor Cargo was installed. No standalone Rust timing was obtained.
- **Tree-sitter.** The [incremental parsing guide](https://tree-sitter.github.io/tree-sitter/using-parsers/3-advanced-parsing.html) is relevant if retaining trees between edits becomes worthwhile. The [TypeScript grammar corpus](https://github.com/tree-sitter/tree-sitter-typescript/blob/v0.23.2/test/corpus/declarations.txt#L953-L976) covers decorators on parameters. The experiment used the 0.23.2 TS grammar and 0.21.4 JS grammar with the 0.21.1 binding. No incremental tree was reused.

Upstream tests were inspected selectively and were not executed. The recorded wall times and assertion results come exclusively from local synthetic scripts. Successful installation with npm and lifecycle scripts disabled on this machine does not prove [Claude Code installation](https://code.claude.com/docs/en/plugins/loading#node-js-package-dependencies). Cached and in-place plugin loading differ. Verify a missing runtime and missing native dependency explicitly.

## Implications for scoped full resolution

1. The plugin adapter must provide each consumer's authorized source view. Restrict file reads, directory listings, config inheritance, package lookups and path canonicalization to that view. A withheld source is unavailable evidence. Project exclusions still apply when an import requests it.
2. Give the language adapter ownership of parser-specific nodes, identity, value availability, syntax diagnostics and spans. Give the engine the facts required for the [approved B strategy](../../DESIGN.md#2026-12-17--v1-uses-scoped-full-resolution-b). Keep each framework's selectors, path mappings, token projections and exceptions inside its independent pack. No framework switch or joint feature list is needed.
3. Enumerate sites even for missing aliases or empty registrations. Track the unresolved hop. Distinguish unsupported syntax, incomplete source and a genuinely dynamic value from a crashed analyzer. Rebuild each required scope before comparing findings. Shortcuts must demonstrate parity on indirect changes first.
4. Test a valid alias and explicit/default token pair, a redirected provider, an erased import, an unavailable module, a shadowed call and two consumers with different settings. An unresolved result must never become a proven match or a self-injection allegation. Separately test a Next.js option obtained from a helper and overwritten by a later spread. That last expression case remains unmeasured.

A future approved pilot should use the real disabled and enabled plugin paths, cached and local loading, Write and Edit overlays, mixed larger sources, versioned package metadata, missing inputs and failure handling. Measure launch through diagnostic output, bytes returned to Claude, memory including children and sustained edit latency on each supported platform. The present results leave language coverage, indeterminate outcomes, packaging and the need for a persistent process open.
