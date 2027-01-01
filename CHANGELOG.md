# Changelog

All notable changes to `code-assist` are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions with `-pre.N` are pre-releases. There is no stable 0.1.0: the version after `0.1.0-pre.23` is `1.0.0-pre.1`. [Releasing](docs/RELEASING.md) explains how a version reaches users. Rule and best-practice changes are in the [pack changelog](https://github.com/girayk/code-assist-packs/blob/main/CHANGELOG.md).

## [Unreleased]

## [1.0.0-pre.4] - 2027-01-01

### Added
- Add signed pack rule defaults, project rule proposals and separate ignored-check reporting. Managed approval is opt-in and requires a validated controlled Claude host; unenrolled projects retain existing behavior. See [managed rule policy](docs/specs/managed-rule-policy.md).

## [1.0.0-pre.3] - 2026-12-31

### Added
- Added signed, immutable pack revisions selected per dependency consumer. Compatible updates can ship without rebuilding the engine. Existing locks remain usable. See the [registry specification](docs/specs/external-pack-registry.md).

## [1.0.0-pre.2] - 2026-12-28

### Changed
- New projects get the packs of `v2026.12.28` (`src/registry.ts`): five verified release pins (`openai` 7.82.1, `@nestjs/core` 12.7.6, `vite` 8.4.6, `hono` 5.0.6, `bullmq` 6.9.3) and the `@nestjs/core` evidence fix. The pack release is not marked as latest, so the engine pin is the way it reaches new projects.

### Fixed
- The image and the two repository links in the plugin README work in an installed plugin and on the `plugin-claude` branch. They pointed to files outside the plugin folder, which only `main` has.

## [1.0.0-pre.1] - 2026-12-27

The first pre-release of 1.0.0. It includes 0.1.0-pre.23, which has no GitHub release. It uses the same packs as 0.1.0-pre.22 (`v2026.12.25`), and the checks are unchanged.

### Fixed
- The installation guides name the command that enables the plugin. It is off after the installation, so the panel did not appear.

### Changed
- The plugin ships the TypeScript compiler as its own minified file, `dist/typescript.cjs`. `engine.cjs` shrinks from 12 MB to 2 MB, every shipped file is under 5 MiB (CI checks this), and the engine starts faster. `scripts/bundle.cjs` builds the bundles for `npm run build` and for the GitHub Action.
- Large files in `src/` are split by responsibility. The parts of a module are in a folder with its name, such as `src/pack/schema.ts` and `src/pack/selector.ts` for `src/pack.ts`. Only the place of the code changed. The original files export the same names.

## [0.1.0-pre.22] - 2026-12-26

The first version that is published as a GitHub release. It uses the same packs as 0.1.0-pre.21 (`v2026.12.25`). The checks are unchanged.

### Fixed
- `init`, `sync` and pack updates work when `GH_TOKEN` or `GITHUB_TOKEN` is expired or limited to other repositories. GitHub answers 404 for a public file with such a token, which stopped the installation. The file is now requested again without the token (`src/registry.ts`, `tests/registry.test.cjs`).
- The README no longer says that a Drizzle `delete()` without `.where()` gives a warning. The packs dropped that rule in `v2026.12.25`.
- Links from `docs/research/` to pack files open the packs repository. They pointed to a folder that Git ignores.

### Changed
- `npm test` passes with the whole pack catalog in `packs/`. `scripts/bundled-packs.json` lists the packs that the plugin ships, and the build and the generated fixtures use this list. The plugin contains the same packs as before.
- The `CI` and `Framework suites` workflows are enabled, and `CI` can also be started by hand. The nightly run also tests the whole catalog (`npm run test:catalog`).
- A `v*` tag creates a GitHub release with the notes of this file. A version with a suffix such as `-pre.22` becomes a pre-release.
- The plugin and its marketplace entry have keywords, and the plugin names its homepage and repository.

## [0.1.0-pre.21] - 2026-12-25

New projects get the packs of `v2026.12.25` (`src/registry.ts`). They give far fewer wrong warnings: of 5,644 warnings in 1,909 public projects, 1,699 were wrong before, and 13 of 3,918 are now ([report](https://github.com/girayk/code-assist-packs/blob/main/reports/report.md)). An initialized project keeps its packs until you click **Update** in the panel or automatic updates are on. After that, everyone who works on the project needs this version, because older ones reject 17 of the new packs. Packs that use `since`, `typesOnlySince`, `sqlValues`, `notInside`, `requireAwaitUnlessFields` or `features[].register.rest` need this version. Older versions reject the whole pack.

### Added
- The rule key `since` names the first release for which a rule holds. For an older installed version the result is `inapplicable` (`src/engine.ts`, `src/pack.ts`, `src/guide.ts`, `tests/warning-review.test.cjs`).
- The rule key `typesOnlySince` names the release from which the code runs again and only the types reject it. From it on JavaScript files are `inapplicable` (`src/engine.ts`, `src/pack.ts`, `tests/warning-review.test.cjs`).
- The key `sqlValues` of the test `noInterpolatedString` reports only the parts of an SQL text that a bound parameter could replace. A placeholder and a text that the program fixes pass. An open table name, an open part of a statement without parameters and a part that the text does not explain are `unknown`. The value `"everyStatement"` is for drivers that write the values into the text themselves (`src/sql-text.ts`, `src/fields.ts`, `src/pack.ts`, `tests/warning-review.test.cjs`).
- The key `argumentContract.notInside` leaves a call alone that stands in an argument of a named function, such as the condition of a table definition (`src/fields.ts`, `src/pack.ts`, `tests/warning-review.test.cjs`).
- The key `requireAwaitUnlessFields` accepts a call without `await` when its options hold one of the listed fields (`src/sites.ts`, `src/pack.ts`, `tests/warning-review.test.cjs`).
- The key `features[].register.rest` reads every argument of a register call (`src/features.ts`, `src/pack.ts`, `tests/warning-review.test.cjs`).
- `init` ends with a readable report of the project in `.code-assist/report/`: `report.md` with the findings, the open checks and their causes, the results by library and what was not covered, and `checks.csv` with every single check. It follows the format of the public test reports. `analyze` writes it again, and the new command `report` writes only this. What could not be read is always named: a file with a syntax error, also if no check is left in it, and a place that a rule could not follow. The first sentence says so and never calls such a project free of problems. Git ignores the folder. `init --no-report` skips it, and a failed report does not undo the initialization (`src/project-report.ts`, `src/cli.ts`, `tests/project-report.test.cjs`, `tests/registry.test.cjs`).
- Every check with the outcome `unknown` has a `cause` in the output of `check`: the reason and, if known, the file and line that keep it open. In 1,929 scanned projects, 56,065 of 520,208 open checks had no reason of their own, all of them file rules under a configuration that cannot be read (`src/coverage.ts`, `src/owners.ts`, `src/engine.ts`).

### Changed
- When a condition decides whether a call runs, the reason of the open check says so. It named an unresolved argument before, also when the argument was readable (`src/fields.ts`).

### Fixed
- A module that is imported in its dynamic form, such as `QueueModule.register()`, can also export what it registers. The result of an injection that depends on it is now `unknown` instead of a warning (`src/features.ts`, `tests/catalog/cases.cjs`).
- With `mutable`, a step of a stored chain is not reported when a later statement finishes the chain with a method such as `.end(callback)` (`src/sites.ts`, `tests/warning-review.test.cjs`).
- With `requireChain.awaitedResult`, a method that is called in the callback of `.then()` counts (`src/sites.ts`, `tests/warning-review.test.cjs`).
- In a JavaScript file, `const config = {…}; module.exports = config` is read. Before, the assignment counted as a change of `config`, so every rule that needs this configuration stayed `unknown` (`src/writes.ts`, `tests/next-oracle.test.cjs`).
- A clone of the packs repository loads as `packs/` when it has the `reports/` folder with public test reports (`src/pack.ts`, `tests/pack.test.cjs`).

## [0.1.0-pre.20] - 2026-12-24

New projects get the packs of `v2026.12.24` (`src/registry.ts`). An initialized project keeps its packs until you click **Update** in the panel or automatic updates are on. After that, everyone who works on the project needs this version, because older ones reject some of the new packs. Packs that use `aliases`, `entityTypes`, `files.graph.contracts[].exportList`, `files.trees[].branches.builds`, `files.trees[].numbered`, `files.trees[].support`, `files.views.excludeCall.imports`, `files.views.excludeCall.defaults`, `files.views.excludeCall.dropped`, `files.views.excludeCall.noReturn`, `files.views.excludeCall.reach`, `frameworkMethods` or `mutable` need this version. Older versions reject the whole pack.

### Added
- The setting `exclude` in `.code-assist/config.json` takes files out of the analysis with `.gitignore` patterns, such as `"**/generated/**"`. `check` and the session start name them (`src/workspace.ts`, `src/cli.ts`, `tests/workspace.test.cjs`).
- The pack keys `files.views.excludeCall.reach` and `files.views.excludeCall.defaults` check every file that a build puts on the server, and a default import that is the whole module (`src/views.ts`, `src/modules.ts`, `src/routes.ts`, `tests/next-contracts.test.cjs`).
- The pack key `files.trees[].support` lists the roles that count only above a page (`src/routes.ts`, `src/pack.ts`, `tests/next-oracle.test.cjs`).
- The pack key `files.trees[].numbered` lists the roles whose file name may end with a digit, such as `icon2` (`src/routes.ts`, `src/pack.ts`, `tests/next-contracts.test.cjs`).
- The pack key `files.views.excludeCall.dropped` lists functions whose call some bundlers remove, such as `React.useEffect(…)` with webpack. The result is `unknown` (`src/views.ts`, `src/pack.ts`, `tests/next-contracts.test.cjs`).
- The pack key `files.views.excludeCall.noReturn` lists functions that never return. The result of a call after one of them is `unknown` (`src/views.ts`, `src/pack.ts`, `tests/next-contracts.test.cjs`).
- The pack key `entityTypes` names the types of a package that wrap or list an entity, such as a reference or a loaded entity. The engine no longer knows such names itself (`src/types.ts`, `src/project-map.ts`, `src/pack.ts`, `tests/map-and-policy.test.cjs`, `tests/project-map.test.cjs`).
- The pack key `mutable` tells `requireAwait` that a step changes the object of a stored chain, so `const q = f().a(); q.b(); await q` is correct (`src/sites.ts`, `src/pack.ts`, `tests/selector-contracts.test.cjs`).
- The pack key `aliases` lists the other module paths and names of an export, such as `drizzle-orm/pg-core/table` for `drizzle-orm/pg-core`. An import through them was not checked before (`src/language.ts`, `src/pack.ts`, `tests/aliases.test.cjs`).
- The pack key `files.trees[].branches.builds` lists path conflicts that only some releases and build modes reject (`src/routes.ts`, `src/manifest.ts`, `src/pack.ts`, `tests/next-oracle.test.cjs`).
- `npm run test:catalog` also writes each program of the packs repository in six other ways that mean the same (renamed, namespace, `require` and re-exported imports, a constant for an argument, a type assertion) and compares the result. Three failing programs stay `unknown` and are listed in the test (`tests/catalog/variants.cjs`).
- `npm run test:catalog` also proves the advisory rules. It writes a failing and a working program for every name, member and option of a rule from the rule itself, and it reads cases with `warns` from the packs repository. It fails when an advisory rule has no failing program (`tests/catalog/generated.cjs`, `tests/catalog/cases.cjs`).

### Changed
- Both hooks of an edit take 9 to 13% less time together, measured in turns with the previous version on three open-source projects. The reports are the same text. The hook after an edit no longer loads the compiler when it needs no new analysis (`src/reconcile.ts`, `src/reuse.ts`, `src/cli.ts`). An edited package keeps the method descriptions of its unchanged files, and the answers of the lock files while only source files change (`src/engine.ts`, `src/indexer.ts`, `tests/kept-results.test.cjs`). The scans skip syntax that they do not need (`src/writes.ts`, `src/syntax.ts`, `src/language.ts`).
- An edited package keeps the results of the files that the edit cannot affect (`src/kept.ts`, `src/writes.ts`, `src/language.ts`, `src/indexer.ts`, `tests/kept-files.test.cjs`). On files picked by hash, both hooks take 43 to 44% less time on two open-source applications, 36% less on a server file of `twentyhq/twenty` and on `vercel/next.js`, and 11 to 15% less in a repository of many small packages. A second measurement by someone else, with other files, gave 30 to 45% less on the same five projects. When almost every file depends on the edited one, the gain is about 10%. The reports are the same text, and the budget counts the same steps with and without kept results. Steps that find the origin of a name are no longer counted, because they depended on the order of the questions.
- A hook reads a large repository with less repeated work: a bundled file is examined once in a run and not for each reading of the project, each folder is checked for links once, and the rows of an earlier report are grouped by package once (`src/workspace.ts`, `src/compiled.ts`, `src/engine.ts`).
- **A large project no longer blocks every edit.** Source over 64 MB, more than 20,000 files, or one generated file that overflows the TypeScript compiler stopped the analysis, and with it each edit (`src/workspace.ts`, `src/engine.ts`, `src/packages.ts`, `src/cli.ts`, `tests/workspace.test.cjs`, `tests/engine.test.cjs`, `tests/hooks.test.cjs`):
  - One run reads up to 96 MB of source. If a project has more, whole packages are left out: the smallest one that is enough, or the largest ones. All other packages are checked.
  - A source file over 16 MB, a file that is nested too deeply for the compiler, and a package that uses up its budget are left out alone.
  - The session start, `check` and `analyze` name what is not checked, and so does each edit of it. Nothing of this counts as passed.
  - An edit that would switch the check of a package off is refused, for example one that uses up the budget.
  - The files of each package are grouped once, not searched again for every package. The session start in `vercel/next.js` (922 `package.json` files) needed 478 seconds, more than the hook has, and now needs about 90 (`src/packages.ts`, `src/engine.ts`, `tests/workspace.test.cjs`).
  - The record of a session may be larger than 16 MB. The session started, and then every edit stopped with "Invalid or oversized input", for example in `twentyhq/twenty` (`src/workspace.ts`).
  - The hooks give Node.js up to 8 GB of memory and have 300 seconds instead of 180. A project with 50 MB of source needs about 45 seconds and 4 GB.
- **Naming habits are no longer built into the engine.** A pack or `.code-assist/policy.json` names them (`src/project-map.ts`, `src/types.ts`, `src/standards.ts`, `src/raw-sql.ts`, `src/policy.ts`, `tests/standards.test.cjs`, `tests/project-map.test.cjs`):
  - `scope.naming` and `scope.vocabulary` take the last word of any class name. Without `scope`, these standards check nothing. They applied to `Repository`, `Service` and `Controller` before. A policy that already has `scope` works as before.
  - A repository is a class that extends a repository class of a pack, or that ends as `map.repositorySuffixes` says. `Repository` is no longer the default.
  - `map.entityFileSuffixes` has no default. `.entity` and `.model` were it before.
  - New keys: `map.entitySuffixes` (such as `Dto`) and `map.listKeys` (such as `items`).
  - The method records of the project map no longer have `context` (`tenant`, `tx`, `pagination`, `sort`). It was guessed from parameter names, and nothing read it.
  - Lifecycle methods of a framework come from the new pack key `frameworkMethods`.
- A pack without a reviewed release of the installed major version reports nothing, and `notes` names it. Projects on an older major got warnings that were only true for a newer one (`src/engine.ts`, `src/cli.ts`, `tests/version-oracle.test.cjs`).
- `policy init` drafts these keys from the project map. `check`, `analyze` and the session start say in `notes` when a standard is on but checks nothing.
- A check for a path alias read every file again for each package import. It reads a file once now. `ever-co/demand` stopped with "Analysis budget exceeded" before and now needs 14% of the budget (`src/guards.ts`).
- The default budget grows with the size of the source: two steps per character, at least 5,000,000. A project with 33 MB of source stopped with "Analysis budget exceeded" before (`src/engine.ts`).
- Bundled and binary files are not read: a file that the TypeScript parser rejects as binary, or a file of 50,000 characters or more with over 1,000 characters per line, most of its code on such lines and no `import`, `export`, `require` or `module` statement on a shorter line. So is a file of 500,000 characters or more without such a statement and with code over 300 levels deep. A comment, a string or a NUL character does not decide this. `check` names them, and an edit of such a file is allowed with a note. Copied bundles overflowed the stack or took most of the time (`src/compiled.ts`, `src/workspace.ts`, `src/cli.ts`, `tests/workspace.test.cjs`, `tests/hooks.test.cjs`).

### Fixed
- `NEXT-RSC-001` no longer blocks a Server Component for code that the build leaves out (`src/modules.ts`, `src/views.ts`, `tests/next-contracts.test.cjs`). The result is `unknown`:
  - a file of a package with `sideEffects` as `false` or a list, when only a branch that a build setting switches off uses it, such as `if (typeof window !== 'undefined')` or `if (process.env.NODE_ENV === 'test')`, or only code after a `return`. The condition can also be a function with a constant result;
  - `return React.useEffect(…)`, which webpack removes like the call alone.
- **Packages whose release was in the lock file but was not found are checked now.** Of 1,929 real projects, 548 had at least one package without a release. The engine now reads (`src/pnpm.ts`, `src/locks.ts`, `src/engine.ts`, `tests/locks.test.cjs`):
  - `catalog:` and `catalog:<name>` in `pnpm-lock.yaml` and `bun.lock`. The catalog of Yarn is in `.yarnrc.yml` and is not read.
  - `bun.lock` in version 2 and 3, and a release that only one workspace has.
  - In `pnpm-lock.yaml`: `overrides`, a hash instead of a long peer list, peer cycles in a short form, and a peer that pnpm installed by itself.
  - Workspace patterns such as `packages/*` with Yarn 1, and tags such as `latest`.
  - Several lock files in one folder, when `packageManager` in `package.json` names one of them.
- A valid `package.json` in a route folder, such as `app/package.json`, switched the file rules off below it. The framework ignores it, and so does the engine now, unless it declares a dependency, has `workspaces` or a lock file. With a dependency its code can get other releases than the package above it. Then it is a package, as elsewhere, and the hooks name the framework and the imported libraries that it does not declare (`src/packages.ts`, `src/engine.ts`, `src/cli.ts`, `tests/hooks.test.cjs`, `tests/catalog/route-folder.cjs`).
- `import.defer(…)`, a path alias to a file such as `x.tsx`, and `ns.default` of a CommonJS module that hands on an ES module made the TypeScript checker throw and stopped the analysis. If the compiler fails in another way, only that package is not checked, and the hooks say so (`src/language.ts`, `src/engine.ts`, `tests/engine.test.cjs`).
- Git has 60 seconds to list the files instead of 10. The first session start in a repository with tens of thousands of files could fail (`src/workspace.ts`).
- **The file rules also run when the framework configuration cannot be read.** They were skipped without a finding, for example behind `withSentryConfig(...)`: in 45 of 144 real Next.js packages. The default file extensions are assumed now, so every such result is advice and never blocks. A check without a finding is `unknown`. The rules still do not run when the configuration file mentions the extension setting itself (`src/owners.ts`, `src/engine.ts`, `src/manifest.ts`, `tests/engine.test.cjs`, `tests/hooks.test.cjs`).
- **A helper file in the `app` folder is no longer taken for a part of a route.** `app/lib/error.ts` or `app/hooks/loading.ts` was blocked although `next build` accepts it: a layout, template, loading, error, not-found or default file counts only when a page is in its folder or below it. In 215 real builds the wrong blocks went from 48 to 0.
- A `pnpm-lock.yaml` with keys of more than 1,024 characters is read. pnpm writes them for packages with many peer dependencies, and no pack of such a package was active (`src/pnpm.ts`, `src/locks.ts`, `tests/locks.test.cjs`).
- A function with a very long text, such as a data migration, no longer overflows the stack. It stopped the check of the whole package (`src/model.ts`, `src/indexer.ts`, `src/engine.ts`, `tests/engine.test.cjs`).
- **A `package.json`, `tsconfig.json` or lock file that cannot be read no longer blocks every edit.** Merge conflict markers or a broken test fixture were enough. The package is reported as not checked at the session start and with each edit in it (`src/packages.ts`, `src/engine.ts`, `src/language.ts`, `src/locks.ts`, `src/pnpm.ts`, `tests/engine.test.cjs`, `tests/hooks.test.cjs`).
- **A broken input file no longer switches the check off without a word.** An edit of a lock file after which no release is known is refused, for npm, pnpm, Yarn and Bun, also when it leaves an empty but valid file. When a command does it, or breaks another file that the check needs, the next hook says so, and `Stop` reports it once. A new version range in `package.json` is still allowed before the package manager runs, with a note on what is not checked until then (`src/cli.ts`, `src/engine.ts`, `tests/hooks.test.cjs`).
- With `"sideEffects": false` or a list in `package.json`, a file from which nothing is used is no longer reported for a client-only export: the bundler may leave it out, so the result is `unknown`. The file that defines what is used is still checked, also through re-exports. An `import()` after a `return` is `unknown` too (`src/modules.ts`, `src/language.ts`, `tests/next-contracts.test.cjs`).
- `NEXT-GROUP-001` finds catch-all pages with different parameter names and an optional catch-all below a page. New values `restNames` and `optional` in `files.trees[].branches.builds` (`src/routes.ts`, `tests/next-oracle.test.cjs`).
- `NEXT-RSC-001` also finds client-only exports in loading, not-found, template and route files and in the modules that server files import, and `React.useState()` through the default import. `next build` rejects all of them. A call that depends on a condition is `unknown` now (`src/views.ts`, `tests/next-contracts.test.cjs`).
- The analysis no longer stops on a function that is passed inside the default value of a parameter (`src/writes.ts`, `tests/language.test.cjs`).
- A file whose extension only starts like a source extension, such as `.mjsx`, no longer stops the analysis with "Missing check result" (`src/model.ts`, `tests/files.test.cjs`).
- A server page or layout that imports a client-only export (`useState`, `createContext`, `useRouter` and 27 more) is reported, not only a call of `useEffect`. New pack key `files.views.excludeCall.imports` (`src/views.ts`, `src/guards.ts`, `tests/next-contracts.test.cjs`).
- A plain function in a `"use server"` file is reported only in the forms that `next build` rejects. Parentheses or a type assertion around it, and on 15.5.26 a separate `export { save }`, build and run; they are `unknown` now. New pack key `files.graph.contracts[].exportList` (`src/modules.ts`, `tests/next-contracts.test.cjs`).
- Two pages with the same URL are reported by what `next build` does with the installed release and bundler. `app/page.tsx` beside `app/(group)/page.tsx` builds on most releases, but not with webpack on 15.5.26 and 16.3.5. Equal paths with a parameter, such as `(a)/[id]` and `(b)/[id]`, are reported now (`src/routes.ts`, `tests/framework/next-release.cjs`).
- An options object kept in a constant is read when the call is inside another call or a function: `const options = {…}; app.use(helmet(options))`. It was `unknown` before (`src/writes.ts`).
- `undefined` kept in a constant counts as `undefined`, and a function is not a text (`src/fields.ts`).
- A type of a namespace import (`constructor(his: Lib.HealthIndicatorService)`) and a type assertion around the argument of a module decorator no longer hide a violation (`src/language.ts`, `src/injection.ts`, `src/fields.ts`, `src/application.ts`).
- A replaced method is recognized when its name is a constant (`mock.method(bus, NAME)`) and when the class comes from `require` (`src/guards.ts`, `src/writes.ts`).
- Content inside an ordinary tag such as `<main>{children}</main>` no longer hides that a root layout has no `html` and `body` (`src/views.ts`).
- `requireAwaitUnlessCallback` knows that a `const` made with `new` is not a callback (`src/sites.ts`).
- The panel ignores a stored offer of an older pack release, and a "latest" release on GitHub that is older than the release in use is not taken (`src/panel.ts`, `src/registry.ts`, `tests/pack-update-offer.test.cjs`).
- The test that compares each decision with the evidence of the packs skipped the rules whose evidence states no decision. Every row must state one now, and the first reviews are compared too. Six Next.js rules in `v1-next-review.md` that only warn no longer say "Supported" (`tests/decision-evidence.test.cjs`, `tests/decision-evidence-fixture.cjs`).

## [0.1.0-pre.19] - 2026-12-23

Packs that use `scope.lookup.constructs`, `generated`, `unreadExtensions`, `fluentIncludes`, `fixtures` or `plainPromise` need this version. Older versions reject the whole pack.

### Added
- `analyze`, `check` and the session start name what they did not check, in `notes`: dependencies without a pack (not type packages, own packages and packages that another pack describes), source files with an extension from the new pack key `unreadExtensions` (such as `.vue`), and a raw SQL guard that is on while no pack of the project describes a SQL call. Before, the guard then did nothing without a word (`src/cli.ts`, `src/raw-sql.ts`, `src/workspace.ts`, `src/pack.ts`, `tests/limits.test.cjs`).
- A new method that repeats an existing one gets a note with up to three originals, also when names, types, order, style or package differ. The engine compares what the methods work with: members, types, literals, operators and the words in their names. Only identical code has `similarity: 1`. The note never blocks or asks. A copy that was rewritten with other means can stay unseen (`src/indexer.ts`, `tests/similar-methods.test.cjs`).
- The pack key `fluentIncludes` limits a rule to calls after a certain step of a chain, for a method that only fails then (`src/sites.ts`, `src/pack.ts`, `tests/selector-contracts.test.cjs`).
- The pack key `fixtures` makes a rule also check an object that a test runner passes to a test, such as the `page` in `test("…", async ({ page }) => …)` (`src/sites.ts`, `src/pack.ts`, `tests/selector-contracts.test.cjs`).
- The pack key `plainPromise` extends `requireAwait` to code that reads a member of the promise instead of its result: `load().id` and `const { id } = load()` (`src/sites.ts`, `src/pack.ts`, `tests/selector-contracts.test.cjs`).
- `policy init` writes the `rawSql` section, switched off (`src/policy.ts`).
- The pack key `generated` describes a class that a package writes into the project, such as an ORM client. The rules of the pack then also check an import from that path, through a `paths` alias too. The folder is found by the runtime function in the generated files or, when Git ignores them, by the setting that names it (`src/generated.ts`, `src/language.ts`, `src/pack.ts`, `src/cli.ts`, `tests/generated.test.cjs`).
- `npm run test:catalog` runs the cases that the packs repository keeps in `tests/` against every pack. `npm test` only sees the bundled packs (`tests/catalog/cases.cjs`, `src/pack.ts`).
- Rules for an `instance` also check objects that arrive by constructor injection, such as `constructor(private readonly em: EntityManager)`, as a parameter, a parameter property or a field set from it. The framework pack declares it with `scope.lookup.constructs`. The call stays `unknown` when visible code can supply or change the object, or names the member outside a call. `payloadOptions` and `project.unitRule` read such objects too (`src/injection.ts`, `src/sites.ts`, `src/engine.ts`, `src/pack.ts`, `src/participants.ts`, `tests/injection.test.cjs`).

### Fixed
- The panel no longer offers "Update" to an older pack release. A project with newer packs than the built-in ones always showed the button, and a click could install the older packs when the newest release could not be looked up. Release tags are compared by number (`src/registry.ts`, `src/panel.ts`, `tests/pack-update-offer.test.cjs`).
- The hook also denies an edit that removes a provider while something about the whole application is unknown, such as the start of a script. The `check` command found it before, but the hook compared with a stored report that no longer said what had passed (`src/engine.ts`, `src/cli.ts`, `tests/hooks.test.cjs`).
- An edit of a file that the engine does not read is no longer blocked: `.yml`, most `.json`, `.sh`, `.sql`, `.d.ts`, `Dockerfile`, files that Git ignores, links and files outside the project. Only `.code-assist` stays protected, also behind a link. An edit in a project that is opened through a link is checked (`src/workspace.ts`, `src/cli.ts`, `tests/hooks.test.cjs`).
- A check may take 180 seconds instead of 60. A check that runs out of time blocks the edit, and a large project on a busy computer came close to the old limit (`plugins/claude/hooks/hooks.json`).
- A similar method is named once, with the edit that brings the copy, and not again after the edit and at the end (`src/cli.ts`, `tests/hooks.test.cjs`).
- A type parameter such as `T` is not an entity for `POLICY-REUSE-001` and the naming rules (`src/types.ts`, `tests/standards.test.cjs`).
- An argument rule also decides a call inside a condition, such as `if (!user) throw redirect()`. Before, every condition made it `unknown`. It still does when the condition is about the call, the environment or a version (`src/fields.ts`, `tests/selector-contracts.test.cjs`).
- Rules find the members of `const x = require("pkg")`. Before, they did so only when the pack listed a second name for each of them (`src/language.ts`, `src/sites.ts`, `tests/selector-contracts.test.cjs`).
- The raw SQL guard (`POLICY-RAW-SQL-001`) finds a call also when the database object has another name, comes from a function, a property, a callback or a type of the project, and when the method is read with brackets, destructured or bound. Before, it only knew objects with a type of the package at the same place (`src/raw-sql.ts`, `tests/raw-sql.test.cjs`). `npm run test:catalog` also runs cases of the packs repository with the rule id `POLICY-RAW-SQL-001`.
- `POLICY-REUSE-001` asks only when the new method has the parameters, the result and the entity of an existing one and no word in its name tells them apart. The same verb and entity were enough before (`src/standards.ts`).
- `POLICY-NAMING-004` corrects only the last noun of a name, and only when it is the returned entity. It suggested names such as `listUnconfirmeds` before (`src/standards.ts`).
- A missing provider is found next to a module of a dependency. One such module, which most applications have, made every missing provider `unknown`. A class of the project is now decided when the project does not pass it to that module, does not let it load the file through a pattern or a lazy import, and marks the class only with decorators of the framework. When the values that the module receives cannot be followed, the engine asks whether any file that the application loads can give the class to other code. A provider with an unreadable class or factory only leaves its own key open. A package of the same repository counts as a dependency when its files cannot load the project (`src/scope.ts`, `src/application.ts`, `src/engine.ts`, `tests/external-modules.test.cjs`).
- A violation is new when exactly the same candidate passed before the edit. Before, an open question about the whole application, such as an unknown start, made it uncertain and nothing blocked (`src/engine.ts`, `tests/external-modules.test.cjs`).
- `init` and pack updates take the index and its signature from the same signed release. A tag can hold an older `index.json`, and then every newer release failed the signature check. When `init` still has to use the built-in release, its output says so in `fallback` (`src/registry.ts`, `tests/registry.test.cjs`).
- Working code that blocked before is now `unknown` or not reported (`src/guards.ts`, `src/writes.ts`, `src/language.ts`, `src/sites.ts`, `src/engine.ts`, `tests/selector-contracts.test.cjs`):
  - a removed member behind a check of its parent, such as `if (client.beta.chat) client.beta.chat.parse()`, behind an optional call, or added to the imported object by the project itself
  - a list or object that other code can still fill: `push.apply`, a constructor or a call that the engine cannot resolve, or a property of another object
  - a parameter of another emitter below a tracked object. `callback.methods` now needs the path of a member, such as `sockets.on`
  - a mock of a virtual module, such as `mock("pkg:content")`
  - a removed import that is only used as a type, and one that a `paths` entry or a bundler alias maps to another file. With `verbatimModuleSyntax` the import stays and still blocks
  - a test that checks the error in a callback or in `catch`
- A call that a test replaces with a mock in the same file no longer blocks: `spyOn(x, "send")`, `mock.method(x, "send")` and `mock("package")` make it `unknown` (`src/guards.ts`, `src/engine.ts`). All rules now also respect a test that expects the error. Some rules skipped this check before.
- Members that the project adds to an imported class are also found through a prototype alias, `Object.assign`, `Object.defineProperties`, a quoted name and `declare module` (`src/writes.ts`).

### Changed
- An edit analyzes only the packages that it can affect. The session keeps the last analysis, and a package keeps its results when no changed file belongs to it, is read for it or was looked for by one of its imports. The hook after an edit reuses the result from before it. In the large sample of `scripts/measure.cjs` (1,600 source files) one edit with both hooks takes about 5 seconds instead of 33 (`src/engine.ts`, `src/cli.ts`, `src/language.ts`, `tests/kept-results.test.cjs`).
- The evidence tables know the status `Reproduced`: the failing call was run with the pinned package and follows from its source, without an upstream test. Twenty-five NestJS rules left `Hold` and block, and seven that also hit running code went to `Hold` (`docs/research/v1-evidence.md`, `docs/research/v1-core-review.md`, `docs/research/v1-integration-review.md`). Twelve of them are listed for `@nestjs/core` 12.6.3 too, so 46 of its 53 core rules can block there (`docs/research/nest-12.6.3.md`). The [pack changelog](https://github.com/girayk/code-assist-packs/blob/main/CHANGELOG.md) names the rules.
- The tests follow the audited packs. Six decision test files stopped while loading, so they checked nothing. Every bundled rule now has a violating example, and the evidence check reads the tables that the packs keep. Rules that do not apply to NestJS 12.6.3 and rules that only warn on older Next.js releases are expected as such (`tests/`, `scripts/claude-smoke.cjs`, `docs/research/`).

## [0.1.0-pre.18] - 2026-12-22

Packs that use `lifecycle`, `metadataDecorators`, `scope.http.responders`, `items.replacementOption`, `compiled.callbacks`, a list in `checks[].unlessTrue` or the new string, size, function and class tests need this version. Older versions reject the whole pack.

### Added
- **String/array/object format & bound checks, function async/arity & `instanceOf` contracts, and same-instance `lifecycle` ordering (`src/pack.ts`, `src/fields.ts`, `src/sites.ts`, `src/lifecycle.ts`, `tests/selector-contracts.test.cjs`):**
  - Added ReDoS-safe regex validation (`isSafeRegexPattern` rejecting nested/alternating quantifiers, lookarounds, and backreferences, with a per-pattern input limit from `regexInputLimit` so a longer literal stays `unknown`) plus `string` / `nonEmptyString` constraints (`minLength`, `maxLength`, `pattern`, `notPattern`, `notContains`, `startsWith`, `endsWith`), `array` length bounds (`minItems`, `maxItems` with exact spread semantics), and `plainObject` bounds (`maxKeys`, `keyMaxLength`, `keyPattern`, `valueMaxLength` preserving definite literal keys across spreads while staying fail-closed on value overwrites) across `argumentContract`, `array.element`, `checks[]`, `anyOf`, and `itemExpect`.
  - Added `function` `async` (`true`/`false`) and parameter arity (`minParams`/`maxParams`, ignoring TypeScript `this` parameters and staying fail-closed on rest/optional/default parameters), plus `instanceOf` (`classes`, optional `from`/`instanceFrom`) for built-in constructors, `RegExp` literals, `Buffer.*`/`AbortSignal.*`/`AbortController.signal`, and imported classes (staying fail-closed on subclasses). `async: true` leaves a plain function that returns a value `unknown`, because it may return a promise.
  - Added same-instance `selector.lifecycle` (`terminal`, optional `reset`, `forbidDuplicate`, `forbidAfter`), decided by the control flow of the calling function (`src/lifecycle.ts`): `violation` when every path to the call has ended the instance, `unknown` when only some paths have, `pass` when none has. It follows branches, loops, labels, `try`/`catch`/`finally`, early exits, short circuits, swallowed rejections, awaited callbacks, resets, and `const` aliases, and `related` links the terminal calls. Only `const` bindings and `readonly` fields qualify. Terminal calls in other functions, in helpers that receive the instance, or in callbacks that are not awaited are not counted, so `pass` there is not a proof.
- **Independent multi-check evaluation, cross-file & in-function instance resolution, and CommonJS `require()` origins (`src/fields.ts`, `src/sites.ts`, `src/language.ts`, `src/pack.ts`, `tests/selector-contracts.test.cjs`, `tests/fields.test.cjs`, `tests/core-batch-oracle.test.cjs`):**
  - Multi-check `selector.checks[]` entries now evaluate independently by default so an earlier `unknown` or `violation` check does not silence sibling checks on the same call site; opt into short-circuiting with `selector.sequential: true`.
  - Constructor-bound `instance` selectors (`via === "construction"`) now evaluate inside functions and across files by default (`allowDeferred !== false`) while keeping `if`/conditional branches and type-annotation-only receivers fail-closed.
  - Extended `receiver()` in `src/sites.ts` to resolve `export default new Client()` / factory default exports across files, undecorated `private readonly` class field initializers (`private readonly db = new Client()`), typed `const` initializers (`const db: Client = new Client()`, prioritizing concrete construction provenance over the type annotation), `globalThis` singleton fallback idioms (`globalForClient.client ?? new Client()`), and single-origin local helper factories (`export function createDb() { return new Client(); }`).
  - Added CommonJS `require("pkg")` origin resolution in `src/language.ts` (`const lib = require("pkg")`, `const { Client } = require("pkg")`, `require("pkg").fn()`) while staying fail-closed when `require` is locally shadowed.
- **Reference and release documents:** a complete [pack reference](docs/pack-reference.md) that a test compares with the schema, a [release guide](docs/RELEASING.md), and one changelog section per version.

### Changed
- Framework rules block only code that certainly fails with the installed release: it throws, does not resolve or start, or never completes. `engines.node` ranges and silently ignored options are advisory (`AGENTS.md`, `docs/AGENT-CONTINUITY.md`).
- A pack checkout may contain a root `CHANGELOG.md` (`src/pack.ts`).
- `README.md` separates code that is blocked from code that only produces a warning, and no longer claims checks "in milliseconds": one edit takes about a second (`npm run measure`).

### Fixed
- **False blocks found by a catalog audit (`src/guards.ts`, `src/fields.ts`, `src/sites.ts`, `src/writes.ts`, `src/scope.ts`, `src/http.ts`, `src/features.ts`, `src/pack.ts`, `tests/selector-contracts.test.cjs`, `tests/http-plans.test.cjs`, `tests/features.test.cjs`, `tests/nest-oracle.test.cjs`):**
  - `prohibit` and `checks[]` stay `unknown` behind a check of the package version, and `prohibit` also behind a check of the same API. Unrelated conditions still block. A removed member that the project defines on the imported class's prototype is `unknown` too.
  - Argument contracts are `unknown` too after a version check that returns or throws early, and every rule accepts `switch (version)` as such a check.
  - A removed entry point is not reported for `import type`, `export type` and imports that name only types. The compiler removes them.
  - `checks[].unlessTrue` accepts a list of fields, and `exclusiveKeys` no longer treats an empty list as an active option.
  - A controller decorated by a plain call, `Reflect.decorate`, `Reflect.metadata` or `Reflect.defineMetadata` is `unknown` instead of undecorated.
  - A native response that middleware or a guard may send first is `unknown`. Packs name these entry points in `scope.http.responders`.
  - Feature registration treats manual providers, combined parameter decorators such as optional injection, class/schema/name token forms and dynamic local modules as `unknown` instead of missing.
- **Blocking rules that missed the code they exist for (`src/items.ts`, `src/receivers.ts`, `src/application.ts`, `src/scope.ts`, `src/engine.ts`, `src/guards.ts`, `src/fields.ts`, `src/sites.ts`, `src/writes.ts`, `src/pack.ts`, `tests/selector-contracts.test.cjs`, `tests/context.test.cjs`, `tests/integration-plans.test.cjs`, `tests/registration-plans.test.cjs`):**
  - Global guards, pipes and interceptors are also checked inside a bootstrap function that the entry file always calls. An option named by `items.replacementOption` leaves them `unknown`.
  - Decorator items and shared values are checked on classes whose other decorators only record metadata. A pack lists these in `metadataDecorators`; any other decorator keeps the result `unknown`.
  - A scoped `get()` is checked beside imported dependency modules, unless the inputs of such a module can reach the class.
  - Compiled test modules are checked inside test and setup callbacks that always run (`compiled.callbacks`). Skipped tests, test options, early returns and mocked modules are not reported.
  - Code inside an assertion that expects an error, such as `expect(callback).toThrow()` or `assert.throws(callback)`, is `unknown` for every rule.
  - A member that the project replaces on a prototype, an instance or a subclass of an imported class is `unknown` for removed-API, field and argument checks.
  - Packs: `DocumentBuilder` chains, `em.fork()` and the MikroORM driver packages are followed; the dotted i18next resource form and an empty item in an `envPrefix` list are rejected; the `must` best practices of the audited packs were run against the real packages and corrected.
- **Review of the unreleased selector primitives (`src/fields.ts`, `src/sites.ts`, `src/pack.ts`, `src/language.ts`, `src/writes.ts`, `tests/selector-contracts.test.cjs`):**
  - Overwritten receiver members (`client.query = mock`) are `unknown` again instead of blocking, including helper returns, constructor-replaced and decorated fields. Caching an instance (`store.client = client`) still leaves it verifiable.
  - An annotated value in `given ?? new Client()`, an un-awaited async helper, and a generator helper no longer count as proven instances.
  - Elements of mapped, joined, and settled arrays are judged by their value, not by the syntax of the input array.
  - `instanceOf` accepts array, object, and function literals for `Array` / `Object` / `Function` and signals for `EventTarget`, and no longer mistakes an imported class for the global of the same name.
  - Function arity reads the implementation of an overloaded function, and `maxParams` stays `unknown` for rest parameters.
  - The regex guard rejects optional-atom and long quantifier chains that could hang analysis.

## [0.1.0-pre.17] - 2026-12-19

### Added
- **Import-scoped guide `Read` gating, nested option field paths, unary numeric literals & `itemExpect: "function"` (`src/cli.ts`, `src/fields.ts`, `src/language.ts`, `src/pack.ts`, `tests/best-practices.test.cjs`, `tests/selector-contracts.test.cjs`):**
  - Scoped `PreToolUse` `documentation: true` `Read` enforcement to bound packs relevant to the edited file (matching static/dynamic imports/requires in before or proposed code, findings/evaluations touching the file, consumer config/manifest files, or app-wide framework packs) so multi-pack projects do not force unrelated guide reads on every first edit.
  - Added dotted nested field paths (`a.b.c`) in `checks` (`fields`, `when.field`, `unlessTrue`, `unlessEquals`) and `whenArg.field` (`readFieldPath` in `src/fields.ts`) with fail-closed handling on spreads and opaque intermediates.
  - Added unary signed numeric literal evaluation (`-1`, `+5`) in `src/language.ts` and `"function"` support in `checks[].itemExpect`.

## [0.1.0-pre.16] - 2026-12-19

### Added
- **Nested instance paths, destructuring/aliases, segment wildcards, `allowedKeys`, `exclusiveKeys` & `whenArg` `null`/`absent`/`present` (`src/pack.ts`, `src/sites.ts`, `src/fields.ts`, `src/participants.ts`, `tests/selector-contracts.test.cjs`):**
  - `receiver()` and `construction()` now resolve multi-level nested property paths (`client.resource.method()`), `const` property aliases (`const sub = client.resource`), nested `const` object destructuring (`const { a: { b } } = client`), and chained call results off nested resources (`client.resources.list().autoPagingToArray(...)`) while preserving type-annotation safety (`via === "annotation"` stays `inapplicable`).
  - Added full-segment wildcard patterns (`*.list`, `*.create`, `query.*.findMany`) on `instance` `members`, `fluent`, `requireChain.after`, `checks[].member`, and `argumentContract.member` (rejecting bare `*`).
  - Added `checks[].expect: "allowedKeys"` (rejects unknown option keys while staying fail-closed on spreads; raised `checks[].fields` max to 64) and `"exclusiveKeys"` (rejects 2+ mutually exclusive keys).
  - Extended `whenArg` with `null` literals (`equals`/`notEquals`) plus `present: true` and `absent: true` cross-argument guards (with `guaranteedPresent` and spread/opaque fail-closed safety).
- **Structured `bestPractices` schema & topic-split release guides (`src/pack.ts`, `src/guide.ts`, `src/registry.ts`, `src/cli.ts`, `scripts/distribution.cjs`, `scripts/archive.cjs`, `docs/best-practices-schema.md`, `tests/best-practices.test.cjs`):**
  - Added strict `bestPracticeSchema` (`id`, optional `topic`, `title`, optional `appliesTo`, optional `severity`, optional `when`, `guidance` up to 1500 chars, optional `avoid`/`prefer`, optional `checklist`, optional fenced code `example` + `exampleLang`, mandatory `https://` `source`, optional `sources`) and optional `bestPractices` array on `pack.json` with unique ID and non-colliding rule-ID validation, allowing packs with `bestPractices` alone without artificial low item caps.
  - Updated `src/guide.ts` (`renderGuide` + `renderTopicGuides`) to render small/single-topic practice sets inline and automatically split large multi-topic sets (`> 12` entries across `2+` non-`core` topics) into inline core practices + a compact topic index in `guides/<pack>.md` backed by per-topic files `guides/<pack>/<topic>.md`.
  - Wired `src/registry.ts` (`ensurePacksInCache`), `scripts/distribution.cjs`, and `scripts/archive.cjs` to write and prune topic guide files alongside main release guides, and updated `PreToolUse` in `src/cli.ts` so bound packs declaring `bestPractices` enforce the SHA-256 `Read` receipt whenever `documentation: true`.

## [0.1.0-pre.15] - 2026-12-18

### Added
- **Auto-latest signed pack init, callback parameter receivers, numeric/union field checks, cross-arg conditions & resource pairing (`src/registry.ts`, `src/cli.ts`, `src/pack.ts`, `src/sites.ts`, `src/fields.ts`, `src/engine.ts`, `tests/registry.test.cjs`, `tests/selector-contracts.test.cjs`):**
  - `code-assist init` (and 1-click panel **Initialize**) now discovers and verifies the latest Ed25519-signed `code-assist-packs` release when online (`preferLatest`), automatically falling back to the bundled default pin when offline, unreachable, or unsigned/tampered.
  - Added handler callback parameter receiver origins (`selector.callback: { methods?, param, minParams?, maxParams? }`) on `instance` selectors so calls on route/handler callback parameters (including fluent chains on both outer routers and callback receivers, with arity bounds to separate error handlers) evaluate `argumentContract`, `checks`, `prohibit`, `requireAwait`, and `requireChain`.
  - Added `checks[].expect: "number"` (`min`/`max`/`integer`), `"boolean"`, and field-level `"anyOf"`, plus `argumentContract.test.kind: "number"` (`min`/`max`/`integer`/`allowMissing`/`allowNull`).
  - Added cross-argument `whenArg` (`{ argument, field?, equals | notEquals }`, supporting scalar and array membership) on `argumentContract` and `checks[]`.
  - Added semver companion dependency gating (`selector.when.dependencyRanges`) resolved against verified lockfile versions.
  - Added `selector.requireChain.awaitedResult` to pair awaited resource acquisition (`const client = await pool.connect()`) with required release/cleanup calls in the enclosing block while keeping returned/exported handles `unknown`.
  - Added negative/exclusion tests (`notEquals`, `notFunction`, `notPlainObject` on `argumentContract`; `falsy`, `notEquals`, and `notString` on `checks[]`), `checks[].when.truthy`, subpath `kind: "import"` `prohibit` (static `import`/`export`, `require()`, and dynamic `import()`), key-presence OR (`atLeastOnePresent` on both `argumentContract` and `checks[]`), array element validation (`array.element` including `notAwaited`, `plainObject`, `number`, `oneOf`, `nonEmptyString`; `checks[].itemExpect` for homogeneous or mixed element types), and opt-in `selector.allowDeferred` so constructor-bound instance calls inside function bodies evaluate cleanly without spurious `unknown` gaps.

## [0.1.0-pre.14] - 2026-12-18

### Added
- **Multi-subpath selectors, union contracts, chain-completion & overload-safe field checks (`src/pack.ts`, `src/sites.ts`, `src/fields.ts`, `src/language.ts`, `tests/selector-contracts.test.cjs`):**
  - `selector.from` now accepts a string array (`string | string[]`) so one selector covers multiple package driver/subpath entrypoints without duplicating rule IDs.
  - Recursive nested member origin unfolding (`callOrigin` in `src/sites.ts`) resolves multi-level default-member calls (e.g. `DefaultPkg.Sub.method()`).
  - Multi-member `instance` selectors can omit `member` on `argumentContract` and `checks` to apply one rule across all listed `members`.
  - Added `argumentContract.test.kind: "anyOf"` (flat union of leaf argument tests with fail-closed `unknown` handling) and `allowObject` on `noInterpolatedString` (passes clean config object literals while still catching interpolated string fields).
  - Added overload-safe `checks[].objectOnly` (returns `inapplicable` on provable non-object overloads), `checks[].expect: "plainObject"`, `checks[].nonEmpty` (for `array`/`plainObject`), `checks[].allowNull`, and `checks[].allowMissing` across typed field expectations.
  - Preserved unmodified `const` shorthand property expressions in `src/language.ts` and added `isGuaranteedTruthy` (resolving `new Class()`, literals, and functions through `const`) in `exactlyOneTruthy`/`exclusiveTruthy`, plus made `array`/`nonEmptyString` reject provable `Fields`/`Closure` values instead of returning `unknown`.
  - Added `selector.requireChain` (`{ after, mustCall, rule }`) to catch unfinished inline fluent chains and dropped local builder variables while keeping returned/forwarded/exported builders `unknown`, and added `selector.requireAwaitUnlessCallback` to exempt callback-terminated async calls while keeping opaque/spread last arguments `unknown`.

## [0.1.0-pre.13] - 2026-12-18

### Added
- **Interpolated string / raw string guards and missing-`await` detection (`src/pack.ts`, `src/fields.ts`, `src/sites.ts`, `tests/selector-contracts.test.cjs`):** Added `argumentContract.test.kind: "noInterpolatedString"` (catches dynamic template interpolation and string concatenation, including through local `const` bindings, while passing constant literals and keeping opaque inputs `unknown`), `"notString"` (rejects plain/template string arguments when tagged templates or structured query objects are required), and `selector.requireAwait` on `call` and `instance` selectors (flags unhandled standalone Promise call statements while honoring `await`, `void`, `return`, arrow returns, assignment, arguments, and `.then`/`.catch`/`.finally` chains).
- **Expanded declarative selector & field contract primitives (`src/pack.ts`, `src/fields.ts`, `src/sites.ts`, `tests/selector-contracts.test.cjs`):** Added `checks[].expect: "absent"` (forbidden/removed option keys) and `"oneOf"` (literal allow-lists with optional `allowArray`/`allowMissing`), `checks[].when.present`, `checks` support on `new`, `instance` (with optional `member`), and `decorator` selectors, `argumentContract.test.kind: "oneOf"`, `allowNull` on `array`/`plainObject`/`nonEmptyString`/`function`/`oneOf`, `nonEmpty` on `array` and `plainObject` (keeping dynamic spreads `unknown`), and `allowMissing` on `function`.
- **Factory-return & chain-result receiver tracking + `prohibit` on `instance` (`src/pack.ts`, `src/sites.ts`, `src/fields.ts`, `src/raw-sql.ts`, `tests/factory-chain.test.cjs`):** `receiver()` now follows direct factory-call results (e.g. `const app = createApp()`) and step-by-step method chains (`db.update(t).set()`), added optional `fluent` allow-lists on `instance` selectors for fluent builder/router chains (e.g. `new Router().get().post().legacy()`), enabled `prohibit` on `instance` selectors (treating type-annotation-only receivers as `inapplicable`), evaluated factory/chain `instance` `argumentContract` calls via `isEvaluableCall`, and resolved constructor receivers (`new Client()`) in `rawSql` checks.
- Added npm ORM and data packs for `drizzle-orm`, `@prisma/client`, `ioredis`, `pg`, and `react-hook-form` (including `rawSql` metadata for Drizzle and Prisma and Node.js engine compatibility declarations), pinned to published releases with upstream evidence.
- Added npm packs for `express`, `fastify`, `hono`, `axios`, and `jsonwebtoken` covering argument contracts, class construction, and Node.js engine compatibility.
- Added declarative npm packs for `@testing-library/react`, `@testing-library/user-event`, `tailwindcss`, `@vitejs/plugin-react`, and `cookie-parser`.
- Enriched the NestJS integration packs for `passport`, `websockets`, `terminus`, `testing`, `axios`, `cqrs`, `serve-static`, and `platform-fastify` with new selector rules and evidence docs.

## [0.1.0-pre.12] - 2026-12-18

### Added
- Enriched the NestJS integration packs for `@nestjs/config`, `@nestjs/swagger`, `@nestjs/jwt`, `@nestjs/throttler`, `@nestjs/cache-manager`, and `@nestjs/event-emitter` with verified argument contracts (documented per pack in `docs/evidence.md`).
- Added library packs for `openapi-fetch`, `openapi-react-query`, Nodemailer, and `supertest` covering required client/transport arguments and declared Node.js compatibility. See [code-assist-packs](https://github.com/girayk/code-assist-packs) for catalog releases.
- Added RxJS, i18next, and react-i18next packs with pinned upstream evidence (operator/creation arguments, deprecated `throwError` factory advisory, resource/plugin arguments, `I18nextProvider` `i18n` prop advisory, and declared Node.js compatibility). See [code-assist-packs](https://github.com/girayk/code-assist-packs) for catalog releases.
- Expanded the React packs with documented legacy API removals, Hook arguments, resource hint diagnostics, and the React-managed form argument. The deprecated test-utils `act` wrapper receives advisory feedback.
- Added TanStack React Form, TanStack React Table, and Vitest packs with release-bound evidence: form and table options objects, required field options and table features, lifecycle hook callbacks, spy and mock arguments, declared Node.js compatibility, and the verified v9 hook/row-model renames plus Vitest v5 `bench` and `sequential` removals. Shared decision fixtures cover violations, valid neighbors, and unresolved inputs for every new selector rule. See [code-assist-packs](https://github.com/girayk/code-assist-packs) for catalog releases.

### Fixed
- **Allow community-standard root files in pack checkouts (`src/pack.ts`):** Added `CODE_OF_CONDUCT.md`, `CONTRIBUTING.md`, and `SECURITY.md` to `ROOT_META` so `loadPackEntries()` can read `code-assist-packs` git checkouts directly.

## [0.1.0-pre.11] - 2026-12-18

### Added
- Added React and React DOM packs for element and component arguments, client root containers, hydration containers, and portal containers. Each check shares a rule ID across supported import forms.

## [0.1.0-pre.10] - 2026-12-18

### Added
- Added module-scope injection visibility advisories to the NestJS TypeORM, Mongoose, Sequelize, and BullMQ packs. Shared decision fixtures cover visible, missing, and unresolved registrations.

### Fixed
- **Stop spamming pre-existing `Incomplete` gaps in hook notices (`src/cli.ts`):** `brief()` now respects `config.showUnknown` (default `false`) and filters out `unknown` gaps already present in the turn baseline across non-blocking `PreToolUse` context, `PostToolUse`, `TaskCompleted`, and `Stop` (preserving full diagnostics when `PreToolUse` denies an edit), so untouched pre-existing gaps no longer flood Claude Code's `Stop says:` notice or edit context on every turn (full `unknown` lists remain in `Analyze` and `cli.cjs check`, and internal engine soundness / pending retention are unchanged).
- **Quote-aware `.code-assist` shell guard (`src/cli.ts`, `tests/hooks.test.cjs`):** Made `mightMutateStateDir` parse single/double quotes and track `cd` directory depth into `.code-assist`, so harmless commands like `cd .code-assist && ls`, `ls .code-assist >/dev/null`, `find .code-assist -type f`, `git -C … status`, and `git add .code-assist && git commit -m "… <email@example.com>"` no longer trigger false approval prompts, while mutating commands (`rm`, `find -delete`, `git checkout -- .code-assist`, `> .code-assist/…`, `cd .code-assist && rm …`, `$(…)`) continue to ask.

## [0.1.0-pre.9] - 2026-12-18

### Added
- Added pg-boss and Vite packs with release evidence for queue arguments, Vite configuration helpers, and declared Node.js compatibility. See [code-assist-packs](https://github.com/girayk/code-assist-packs) for catalog releases.

### Changed
- **Redesigned Claude Code `AbovePrompt` panel & added `Packs` view (`plugins/claude/hooks/panel.tsx`, `src/panel.ts`, `plugins/claude/types/index.d.ts`):** Simplified the Compact bar to a single line (removed framework stack names, added clickable status and `N packs` triggers, and icon-only `↻` Analyze), promoted `Rules` directly into the `Details` header alongside `Analyze`, `Settings`, and `Compact`, refreshed `Details` into a 3-column layout (`findings`, `packs`, `activity`) with subtle hairline dividers (1px SVG rules on Desktop, `─` on terminal), added the offline `Packs` view (`Active` / `Project deps` / `Catalog` tabs with active green indicators, rule counts, and expandable inline clickable `Pack ↗` / `Docs ↗` / `GitHub ↗` links), and synced project binding live in `ui.render` with a `Waiting for first message…` state when no project is bound yet.

## [0.1.0-pre.8] - 2026-12-18

### Added
- Expanded the Zod, TanStack Query, TanStack Router, and MikroORM packs with release-bound argument contracts and removed-API checks. Consolidated Zod import variants and added examples for violations, valid neighbors, and unresolved inputs. See [code-assist-packs](https://github.com/girayk/code-assist-packs) for catalog releases.

### Fixed
- **Session-start cwd ordering, read-only `.code-assist` shell reads, exact raw SQL matching, and raw SQL exemptions (`plugins/claude/hooks/panel.tsx`, `src/cli.ts`, `src/raw-sql.ts`):** Wait for `next(e)` in `session.start` and pass `res.cwd || e.cwd` so new Desktop sessions never briefly flash `Not initialized`; allow pure read-only shell commands (`cat`, `grep`, `ls`, `sed -n`, `git log/status/diff`) inspecting `.code-assist` without forcing an approval popup while still gating mutating commands; match raw SQL reuse suggestions by exact role-stripped entity/container key instead of substring (so `RuleRepository` no longer suggests `RuleAlertRepository`); and honor `policy.exemptions.methods` and `policy.exemptions.repositories` in `checkRawSql` (e.g. exempting a single `Class.lock` method that uses a DB advisory lock).

## [0.1.0-pre.7] - 2026-12-18

### Fixed
- **Hide `Unknown` `[GAP]` rows in the panel by default + opt-in `Share` (`src/workspace.ts`, `src/panel.ts`, `src/cli.ts`, `plugins/claude/hooks/panel.tsx`):** Added `showUnknown` (default `false`, toggleable under **Settings → Show unknown gaps**) so the panel focuses on actionable `Framework` and `Policy` findings while the engine keeps full `unknown` soundness internally. When `showUnknown` is enabled, each `[GAP]` row offers a **Share** button that drafts a sanitized single-line report and pre-filled GitHub issue URL in the prompt box for user review (anonymized file shape, redacted URLs/secrets, `.env` refused, zero automatic network calls).
- **Direct CLI entrypoint guards (`src/receivers.ts`, `src/fields.ts`):** Recognized standard top-level `if (process.argv[1] === fileURLToPath(import.meta.url))`, `if (import.meta.main)`, and `if (require.main === module)` guards as reachable entrypoints so standalone CLI scripts no longer produce spurious `Unverified application startup` or argument-check gaps.

## [0.1.0-pre.6] - 2026-12-18

### Fixed
- **Stop overriding Claude Code permissions on every `Bash` command (`src/cli.ts`, `src/workspace.ts`, `src/panel.ts`, `plugins/claude/hooks/panel.tsx`):** `PreToolUse` no longer forces a confirmation popup before normal `Bash`/`PowerShell`/`NotebookEdit` calls (such as `grep`, `cat`, `git diff`, or running tests); `PostToolUse`, `Stop`, and `TaskCompleted` still verify any out-of-band file edits on disk. Shell commands referencing `.code-assist` paths still ask for confirmation, and strict per-command prompting remains available via `confirmShell: true` (**Settings → Confirm shell commands**). Also fast-pathed `PostToolUse` on non-edit tools when the workspace fingerprint and pending set are unchanged so read-only shell commands skip redundant full re-analysis.
- **Faster `PreToolUse` previews & higher hook timeout (`src/cli.ts`, `src/engine.ts`, `plugins/claude/hooks/hooks.json`):** Reused the matching session baseline report and policy snapshot (when unchanged with zero pending findings) instead of running `analyze()` and `policySnapshot()` twice per edit, introduced `scanPolicy()` to share a single `Language` instance per consumer across raw SQL / `.d.ts` / composition checks and scope `PreToolUse` policy scans to the edited file's consumer, skipped `.d.ts` contract scanning when only `reuseHint` is enabled, and raised hook command timeouts from `20s` to `60s` for large monorepos.

## [0.1.0-pre.5] - 2026-12-18

### Fixed
- **Automatic session baseline refresh on config, pack, or engine updates (`src/cli.ts`):** When a session baseline has a valid checksum (untampered) but a different `revision` because the user changed panel settings, updated packs, or upgraded the plugin between turns, `SessionStart` and `UserPromptSubmit` now atomically refresh the baseline with a status note instead of blocking the next prompt. Mid-turn hooks (`PreToolUse`, `PostToolUse`, `Stop`, `TaskCompleted`) and tampered/corrupt baselines continue to fail closed.

## [0.1.0-pre.4] - 2026-12-18

### Added
- **Signed pack updates in the panel (`src/registry.ts`, `src/cli.ts`, `plugins/claude/hooks/panel.tsx`):** **↑ Update** appears when a pack of the project has a newer signed release. `registry.autoUpdateHours` checks on a schedule.

## [0.1.0-pre.3] - 2026-12-18

### Fixed
- **Full Fix prompts & non-fixable gap rows in the Claude Code panel (`src/panel.ts`, `plugins/claude/hooks/panel.tsx`):** Preserved full finding messages in `.code-assist/state/last-analyze.json` (up to a 2,000-character word-boundary cap instead of hard-slicing at 240 characters) so **Fix** / **Fix all** prompts are never cut off mid-word; hid **Fix** and excluded `[GAP]` (`Unknown`) items from **Fix all** since resolution gaps are not code violations.
- **More accurate raw SQL reuse suggestions (`src/raw-sql.ts`):** Normalized hyphenated file names against camelCase entity/repository owners and stopped suggesting unrelated sibling repositories or service/controller methods when a raw SQL call occurs inside a repository file.
- **Fewer false `unknown` outcomes on nested builder calls & spread options (`src/fields.ts`, `src/pack.ts`, `src/registry.ts`):** Added the `present` argument contract test kind for call-arity checks (catching omitted or nullish arguments while passing nested schema/builder expressions and keeping spreads and nullable ternaries `unknown`), evaluated unconditional nested call/object/chain expressions while keeping short-circuiting `&&`/`||`/`??` RHS guarded, recognized guaranteed non-nullish expressions (such as `{ ...spread }` object literals) for `nonNullish`, and added GitHub Release asset fallback for `index.json.sig` when synced from `raw.githubusercontent.com`.
  - Enforces single-use human-only click grants (`${CLAUDE_PLUGIN_DATA}/grant.json`) before any mutation in `cli.cjs panel run`, plus per-project daily `guides read` and `blocks today` counters (`events.jsonl`). Verified with `claude plugin test` and `claude plugin validate --strict`, and packaged into `code-assist.zip` alongside all slash commands.

## [0.1.0-pre.2] - 2026-12-18

### Added
- **Selector & declarative check extensions:**
  - Multi-name `names` support on `argumentContract` and `checks` selectors so import variants share a single rule ID.
  - `plainObject` and `nonEmptyString` tests for `argumentContract`, `expect: "array"` for `checks`, and `prohibit` rules for removed/forbidden APIs.
  - Per-rule `notIn` (glob exclusions) and `when` (`files`, `dependencies`, `missingDependencies`) filters on `selectors` (`src/sites.ts`).
  - `ignoredChecks` for `.gitignore` coverage of non-code files (respecting ancestor `.gitignore` and `whenFiles`) and `declarations` (`kind: "listed"` for barrel/JSON array listings and `kind: "declared"` for `memberPrefixes` environment/key declarations with explicit `unknown` gaps on dynamic access) in `src/extra-checks.ts`.
  - Architectural decision: packs remain 100% pure declarative JSON (dropped bounded executable pack functions from the roadmap to preserve public-repo supply-chain safety).

## [0.1.0-pre.1] - 2026-12-18

### Added
- **Project map & workspace standards (opt-in):**
  - Canonical sorted `.code-assist/map.jsonl` store (`src/map-store.ts`), AST/TypeChecker type-shape extractor (`src/types.ts`), and project indexer (`src/project-map.ts`) with atomic lock-guarded writes, 64-field caps, cycle guards, and zero runtime value leakage.
  - `cli.cjs analyze [--update-map]` and `/code-assist:analyze` slash command (full check + canonical map refresh, including deterministic recovery of corrupted/conflicted `map.jsonl`).
  - Fast offline `cli.cjs query` (`--entity`, `--container`, `--verb`, `--consumer`, `--kind`, `--file`, `--name`, `--limit`) running without loading `engine.cjs` or TypeScript.
  - Pack-declared `entities` readers (`defineEntity`, `EntitySchema`, decorator classes) plus convention fallback for `*.entity.*` / `*.model.*` and `InferEntity` / `typeof` unwrapping.
  - Incremental `autoUpdateMap` (`SessionStart`, `PostToolUse`, `Stop`, `TaskCompleted`) skipping unchanged consumers via file SHA-256, and `cli.cjs staged --check-map` for CI/pre-commit freshness verification.
  - Human-owned `.code-assist/policy.json` (`src/policy.ts`) with `cli.cjs policy show | init | add-noun | add-verb | add-alias`.
  - Direct raw SQL bypass guard (`POLICY-RAW-SQL-001`, `src/raw-sql.ts`) driven by pack-declared `rawSql` origins, `allowIn` globs (such as migrations/seeds), `deny`/`ask` enforcement on newly added calls, and reuse suggestions from `map.jsonl`.
  - Opt-in domain standards (`src/standards.ts`): repository ownership boundary (`POLICY-OWNER-001`), project vocabulary aliases & unknown nouns (`POLICY-VOCAB-001`, `POLICY-VOCAB-002`), Google AIP-style naming (`POLICY-NAMING-001`..`004`), and extend-instead-of-duplicate hints (`POLICY-REUSE-001`), enforced on *new* findings only during `PreToolUse`, `Stop`/`TaskCompleted`, and `staged`.
  - Body return-type inference in `src/types.ts` (resolves `async` void methods, object/array literals, `new Class()`, and delegated local/repository calls when explicit return types are omitted under `noLib`).
  - Configurable `policy.json` `map` overrides (`entityFileSuffixes`, `repositorySuffixes`, `typeWrappers`) across map indexing, return-shape unwrapping, and repository ownership checks.
  - `/code-assist:policy` Claude Code slash command (`plugins/claude/commands/policy.md`) and updated `/code-assist:init` next-step guidance.
  - Reusable composite GitHub Action (`action.yml`) for running `code-assist` (`check`, `analyze`, or `staged`) in external repositories.
- **Ed25519 signed pack indexes:**
  - `signIndexText` and `verifyIndexSignature` in `src/registry.ts`, embedded production Ed25519 `publicKey` in `DEFAULT_REGISTRY`, optional `registry.publicKey` override in `.code-assist/config.json`, `cli.cjs init --public-key`, and `--keygen` / `--sign-key` / `--verify-key` in `code-assist-packs/scripts/index.mjs` + `release.yml` — enabling signed release verification and key-based rotation.
- **`.d.ts` contract reading (`src/dts.ts`):**
  - Offline, read-only declaration parser reading required/optional interface methods from installed `node_modules/**/*.d.ts` and `@types/**` (supporting `exports.types`, re-exports, and `extends` inheritance).
  - Supports both pack-driven `dtsContracts` rules and universal opt-in `policy.standards.dtsContracts` (`POLICY-DTS-001`), plus automatic exclusion of `.d.ts` interface methods from vocabulary and naming checks.
- **Framework-agnostic composition graph & stage coverage (`src/composition.ts`, `src/composition-schema.ts`):**
  - Declarative `sequence` (stage ordering) and `coverage` (endpoint stage coverage with exemptions and path/method filters) checks supporting both call-sequence pipelines (middleware chains, mounted sub-routers, hook phases, standalone pipeline calls) and decorator-based pipelines (global calls/tokens, container/endpoint decorators, marker decorators, cross-layer `layerOrder`).
  - Works in both packs (`Pack["composition"]` with full `CheckPlan` coverage and `compare()` diffing) and opt-in workspace policies (`.code-assist/policy.json` `composition`, enforced across `analyze`, `check`, `staged`, `PreToolUse`, and `Stop`/`TaskCompleted`). Reports unresolved dynamic spreads or `useFactory` registrations as explicit `unknown` gaps rather than false positives.
- **Monorepo map sharding (`src/map-store.ts`, `src/cli.ts`, `src/workspace.ts`):**
  - Splits `.code-assist/map.jsonl` into per-consumer shards (`.code-assist/map/<consumer>.jsonl`, with `_root.jsonl` for the root consumer) automatically above `policy.map.shardThreshold` (default 5,000 records across multiple consumers) or explicitly via `policy.map.sharded` / `--sharded` / `--single`.
  - Selective shard writes only rewrite changed consumers and prune removed shards; `cli.cjs query --consumer` reads a single shard directly; `cli.cjs staged --check-map` and `autoUpdateMap` hooks validate and refresh sharded layouts transparently.
- **Claude Code `AbovePrompt` plugin panel (`plugins/claude/hooks/panel.tsx`, `src/panel.ts`):**
  - Interactive band directly above the Claude Code prompt (terminal & Desktop, registered via `hooks/hooks.json` `modules` + `plugins/claude/types/index.d.ts`) with one-click **Initialize** (for uninitialized projects), **↑ Update packs** (shown only when a pack used by the project has a newer Ed25519-signed release in `code-assist-packs`), **↻ Analyze** (with cached `.code-assist/state/last-analyze.json` results view, category filters, and per-finding **Fix** / **Fix all** buttons that prefill the Claude Code prompt box via `$.prompt.fill` without submitting), **Settings** (real `config.json` toggles, optional `Auto-update packs` schedule cycling `Off / 3h / 12h / 24h` + **Check now**, shard mode, and `policy.json` `Off / ask / deny` switches), and **Rules & exemptions** (inline edit/add/remove for prepositions, custom verbs, nouns, forbidden verbs, aliases, raw SQL `allowIn`, and exemptions).
- **GitHub Actions & repository hygiene:**
  - `ci.yml` (build, bundle-size hygiene, full test suite, automated invariant/code-review gates, packaging, and automatic orphan `plugin-claude` branch publishing on `main` pushes).
  - Root `.claude-plugin/marketplace.json` pointing `code-assist` to `plugins/claude` on the CI-built `plugin-claude` branch via `git-subdir` (keeps `main` free of `dist/` and leaves root clear for future `.agents/plugins/` and `.cursor-plugin/` catalogs).
  - `framework-suites.yml` (nightly/manual isolated real-framework verification suites).
  - `release.yml` (tagged plugin archive release with `SHA256SUMS.txt`).
  - Pull request template, Dependabot configuration, and `CHANGELOG.md`.

### Changed
- Default embedded `code-assist-packs` release pin updated in `src/registry.ts` (see [code-assist-packs](https://github.com/girayk/code-assist-packs) releases for pack details).
- Refreshed `README.md`, `plugins/claude/README.md`, `ROADMAP.md`, `docs/README.md`, and `docs/specs/project-map-and-standards.md`; removed dead links.

## Before 0.1.0-pre.1 - 2026-12-18

### Added
- **Deterministic offline engine (`src/`):** Scoped full-resolution analysis (Collect → Plan → Resolve → Evaluate → Reconcile) with `pass`, `violation`, `unknown`, and `inapplicable` outcomes, multiset diffing against session baselines, and zero framework names in `src/`.
- **Generic module-scoped feature registration checks (`src/features.ts`):** Verifies feature registrations and injections (e.g. `forFeature` + `@InjectRepository`) across module imports, exports, `@Global()` modules, `forwardRef`, named channels, and open-export boundaries.
- **Multi-lockfile release binding (`src/locks.ts`):** Reads exact installed versions from `package-lock.json` (npm), `pnpm-lock.yaml` (v9), `yarn.lock` (v1 & Berry), and `bun.lock` (JSONC) per monorepo consumer.
- **External pack registry (`src/registry.ts`, `scripts/build-index.cjs`):** Option B major-line layout (`npm/<pkg>/v<major>/pack.json`, `releases/<version>.json`, `docs/`), single-pack selection, SHA-256-verified lazy sync, cached guide rendering, `SessionStart` opt-in `autoSync`, and `cli.cjs init` / `/code-assist:init` with per-project `.code-assist/packs-lock.json` isolation.
- **Multi-agent adapter layout (`plugins/claude/`):** Moved Claude Code plugin under `plugins/claude/` with shared root `packs/` staging, `PreToolUse` / `PostToolUse` / `SessionStart` / `UserPromptSubmit` / `Stop` / `TaskCompleted` hooks, and strict manifest/network declarations.
- **Public documentation & baseline:** Added MIT `LICENSE`, `CONTRIBUTING.md`, `ROADMAP.md`, `engine.md`, and `docs/specs/` (external pack registry and project map/standards). Published `code-assist-packs` `v2026.12.18` (25 packs, 133 rules), `v2026.12.18.1` (MikroORM v7), `v2026.12.18.2` (Zod 4.6.7), and `v2026.12.18.3` (`NEST-MIKRO-002`, MikroORM `7.2.13` pin, `@mikro-orm/postgresql` `7.2.13`).

### Changed
- Enabled awaited, exported, and function-scoped selector call evaluation (`src/fields.ts`) while keeping branches and dynamic arguments `unknown`.
- Decoupled pack catalog and registry tests from the hardcoded 25-pack count and added conditional `NEST-MIKRO-002` witness coverage.
