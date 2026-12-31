# Pack reference

This page lists every key of a pack: its type, its limits, what it does and when it changes a result. The schema itself starts in [src/pack/schema.ts](../src/pack/schema.ts), with its parts in the other files of `src/pack/` and in [src/composition/schema.ts](../src/composition/schema.ts). A test (`tests/pack-reference.test.cjs`) fails when a key is missing on this page or when an example is not a valid pack.

Related pages:

- [Pack contract](research/pack-contract.md): why the engine evaluates packs this way.
- [Best practices schema](best-practices-schema.md): the `bestPractices` block.

How to read the tables:

- "Req." says whether the key is required. "=x" is the default value.
- Every object is strict: an unknown key makes the pack invalid.
- "Observation" means that the key only adds facts to the project map. It never creates a finding.
- An example shows only the keys of its section. Merge it into the minimal pack under [top-level fields](#top-level-fields) to get a valid pack.

## Files and loading: `pack.json` and `verifiedReleases`

A pack is one folder: `npm/<dependency>/v<major>/`.

| Path | Content | Size limit |
| --- | --- | --- |
| `pack.json` | The pack: all keys on this page except `verifiedReleases` | 1 MiB |
| `releases/<version>.json` | Evidence for one more release of the same dependency (optional) | 256 KiB per file |
| `docs/` | Notes for people (optional). The loader does not read them. | none |

The loader (`loadPackEntries`) stops with an error when one of these rules is broken:

- The only ecosystem folder is `npm`. A scoped package has two folders, for example `npm/@scope/name/v2`.
- The version folder is `v0`, `v1`, `v2` and so on. It must be the major number of `version`, and the package folder must be `dependency`.
- A pack folder contains only `pack.json`, `releases` and `docs`. `.DS_Store` is ignored. Symbolic links are not accepted.
- `pack.json` must not contain `verifiedReleases`. The loader builds this list from the files in `releases/`.
- The name of a release file is its `version` plus `.json`.
- `name` is unique in the whole tree, and the tree has at most 4096 packs.
- The root folder may also contain `.git`, `.github`, `.gitignore`, `CHANGELOG.md`, `CODE_OF_CONDUCT.md`, `CONTRIBUTING.md`, `LICENSE`, `README.md`, `SECURITY.md`, `index.json`, `index.json.sig`, `index.json.sha256`, `scripts`, `tests` and `reports`. Every other name is an error. `tests/<pack name>.json` holds the cases of `npm run test:catalog`.

### Release files

One release file holds the evidence for one more exact release. `pack.json` holds the evidence for `version`.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `version` | exact version, different from the pack `version` and from the other release files | yes | The release that was reviewed |
| `requires` | record: package → exact version. Same packages as `requires` in `pack.json` | yes | The companion versions of this review. All must match the installed versions. |
| `rules` | record: rule id → proof, at least one | yes | The rules that may block for this release. The other rules stay advisory. |
| `rules.*.source` | https URL | yes | The upstream code that rejects the input in this release |
| `rules.*.test` | https URL | one of the two | The upstream test that proves it |
| `rules.*.contract` | https URL | one of the two | The official contract, when no upstream test exists |
| `inapplicable` | record: rule id → https URL | no | Rules that do not exist in this release. Their result is `inapplicable`. An id must not also be in `rules`. |
| `uncertainConfigs` | record: file name → https URL. The name must be in `ownership.configs` | no | When this configuration file exists, the configuration stays unresolved |
| `ignoredSettings` | record: setting → https URL. The name must be in `files.fields` and must not be `ownership.field` | no | This release ignores the setting, so the engine treats it as not set |

`rules` must not name an advisory rule or a rule with `evidenceVersion`.

The loader result of a pack with one release file looks like this:

```json
{
  "selectors": [
    {
      "feature": "oldCall",
      "kind": "call",
      "from": "demo-lib",
      "names": ["oldCall"],
      "prohibit": {
        "id": "DEMO-001",
        "source": "https://example.com/demo/v1.0.0/src/index.js#L10",
        "fix": "Use newCall."
      }
    }
  ],
  "verifiedReleases": [
    {
      "version": "1.1.0",
      "requires": {},
      "rules": {
        "DEMO-001": {
          "source": "https://example.com/demo/v1.1.0/src/index.js#L12",
          "test": "https://example.com/demo/v1.1.0/test/index.js#L40"
        }
      }
    }
  ]
}
```

### When a pack applies

- The project must declare `dependency` in `package.json` (normal, peer, dev or optional). The engine reads the installed version of it and of every package in `requires` from the lock file (npm, pnpm, Yarn or Bun). Without an installed version there is no result, only a gap ("No verified release binding").
- When several packs exist for one dependency, the engine takes the one with the exact version and `requires`, then the one with a matching release file, then the same major, then the nearest major.
- A rule applies only when its evidence is for the installed major version: that of `version`, of a release file or of `evidenceVersion`. Below 1.0.0 the minor version counts as the major. When only a release file is of the installed major, its `inapplicable` list also holds for the other releases of that major. A rule with `since` does not apply to a release before it. A pack without any reviewed release of the installed major reports nothing. `check` and `analyze` name it in `notes`.
- A rule may block only when the installed versions match the evidence: `version` (or `evidenceVersion`) and `requires`, or a release file that lists the rule. In all other cases the finding is advisory and marked as `unverified`.

### Checks outside the schema

`parsePack` also rejects a pack in these cases:

| Error | Reason |
| --- | --- |
| Empty pack | The pack has none of `scope`, `features`, `dtsContracts`, `composition`, `ignoredChecks`, `declarations`, `ownership`, `options`, `bestPractices`, and no `selectors`, `files` or `manifest` together with `evidence`. `participants`, `entities` and `rawSql` alone are not enough. |
| Duplicate rule | Two rules have the same `id` |
| Duplicate best practice, or id collides with a rule | `bestPractices` ids must be unique and different from the rule ids. The URLs of one practice must be different. |
| Duplicate release, release companion set differs, empty release evidence, ineligible release rule, invalid release setting or configuration | See the release file table |
| Shared bindings need lifetime metadata | `scope.sharedBindings` needs `scope.access` |
| HTTP contracts need entry methods and route projections | `scope.http` needs `scope.routes` and `scope.handlerChecks` |
| Method contracts need a handler collection | `participants.transport` and the contract kinds `handlerOnly`, `filterResult`, `nativeConflict` and `numericOptions` need `participants.handlers` |
| Branch contracts need group and slot syntax | `files.trees[].branches` needs `group` and `slot` |
| Build failures need a listed flag or the default mode | Each `mode` in `files.trees[].branches.builds.failures` must be `default` or one of `flags` |
| Minimum versions need typed file roles and extensions | `manifest.packages[].minimum` needs `extensions` and `files` |
| Command conflicts need resolved configuration | `manifest.commands[].conflict` needs `ownership` |
| Invalid factory scope companion | `compiled.retainFactoryScope.dependency` must be in `requires` and its `version` must be exact |

## Top-level fields

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `format` | `1` | yes | Version of the pack format |
| `type` | `framework`, `library`, `integration` or `orm` | yes | Describes the package. It does not change a result. |
| `name` | id | yes | Name of the pack in reports |
| `dependency` | word | yes | The npm package that the pack describes |
| `version` | word, exact version | yes | The release that the evidence was checked against |
| `requires` | record: package → version | yes (may be empty) | Companion packages. All must be installed. Their versions must match before a rule may block. |
| `evidence` | 1–40 https URLs | see "Empty pack" | General upstream sources. They are shown in the guide. |
| `verifiedReleases` | list | no | Built by the loader, see above |
| all other keys | object or list | no | One block of rules or observations. Each block has its own section below. |

```json
{
  "format": 1,
  "type": "library",
  "name": "demo-lib",
  "dependency": "demo-lib",
  "version": "1.0.0",
  "requires": {},
  "evidence": ["https://example.com/demo/v1.0.0/README.md"],
  "selectors": [
    {
      "feature": "client",
      "kind": "new",
      "from": "demo-lib",
      "names": ["Client"]
    }
  ]
}
```

### Common value types

| Name on this page | Meaning |
| --- | --- |
| word | text with 1–128 characters |
| text | text with 1–256 characters |
| id | word with lower-case letters, digits and `-`. It starts with a letter. |
| origin | `{ "from": word, "name": word }`: the module (`from`) and the exported `name`. The engine compares the real import, not the spelling, so an alias is found. `default` is the default export. |
| member pattern | word such as `query`, `users.create` or `*.create`. `*` replaces one or more whole parts. At least one part must be a real name. |
| index | whole number, 0 for the first argument. The usual maximum is 32. |
| glob | text in `.gitignore` syntax. It is compared with the file path from the project root. |
| extension | letters and digits, without a dot |
| safe regular expression | 1–256 characters, no lookaround, no backreference, no nested or alternating repetition. For a text that is too long for the expression (at most 4096 characters) the result is `unknown`. |
| feature | word. The name of the observation in the project map. |

## The rule object

Every check has a rule. In the tables below, "rule" means this object.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `id` | word, unique in the pack | yes | Name of the rule, for example `DEMO-001` |
| `source` | https URL | yes | The upstream code or document that proves the rule |
| `test` | https URL | no | The upstream test that proves the rule |
| `requirement` | 1–512 characters | no | What the package needs. For most checks it replaces the standard message. |
| `fix` | 1–512 characters | yes | How to correct the code. It is added to the end of the message. |
| `advisory` | `true` | no | The finding is shown but never blocks |
| `evidenceVersion` | exact version | no | The evidence is for this release and not for the pack `version` |
| `since` | exact version, not later than the evidence | no | The first release for which the rule holds, for example the one that deprecates a function. For an older installed version the result is `inapplicable`. Set it when the major version alone does not tell. |
| `typesOnlySince` | exact version | no | The first release that runs the code of this rule and only rejects it in the types. From it on a JavaScript file is `inapplicable`; a TypeScript file is still checked. |

```json
{
  "selectors": [
    {
      "feature": "removedCall",
      "kind": "call",
      "from": "demo-lib",
      "names": ["oldCall"],
      "prohibit": {
        "id": "DEMO-001",
        "source": "https://example.com/demo/v1.0.0/src/index.js#L10",
        "test": "https://example.com/demo/v1.0.0/test/index.js#L20",
        "requirement": "oldCall was removed and throws.",
        "fix": "Use newCall.",
        "advisory": true
      }
    }
  ]
}
```

### Outcomes

The engine first collects all places where a rule applies. Each place gets one result per rule:

| Result | Meaning |
| --- | --- |
| `pass` | The engine read all needed values and the code is correct |
| `violation` | The engine read all needed values and the code is wrong. This creates a finding. |
| `unknown` | A needed value cannot be read, or the code may not run. This creates a gap, never a finding. |
| `inapplicable` | A condition of the rule is not met, so there is nothing to check |

General rules for all blocks:

- A file with a syntax error gives `unknown`.
- A violation in code that expects the error is `unknown`: a callback of `expect(…)` with `toThrow` or `rejects`, of `assert.throws` or of similar helpers, and a call whose error the test checks in its callback or in `catch`.
- A removed member is `unknown` behind a check of the member or of an object on its path, and gives `inapplicable` in an optional call.
- A literal in a `const` is `unknown` when other code can have changed it, such as `list.push(…)` or a call that received it and cannot be resolved.
- A violation in a file that replaces the member or the package is `unknown`: `spyOn(x, "send")`, `mock.method(x, "send")`, `mock("package")`. A replacement in another file, such as a setup file, is not seen.
- A place that does not match (another name, another file, a condition in `when` or `notIn`) gives no result at all.
- Only a new violation can block an edit. See the [engine guide](../engine.md).

## `manifest`

Reads `package.json`, the locked versions, the scripts and one JSON file. At least one of the four keys is required. It never runs a script.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `declarations` | up to 12 items | no | A field of `package.json`, for example `engines.node` |
| `declarations[].feature` | feature | yes | Name of the observation |
| `declarations[].field` | word | yes | Top-level field, for example `engines` |
| `declarations[].member` | word | no | Key inside the field, for example `node` |
| `declarations[].labels` | up to 8 words | no | Observation: values that are recorded by name. Other values are recorded as "exact" or "declared". |
| `declarations[].compatibility` | `{ range, rule }` | no | Compares the declared range with `range` (word, a semver range) |
| `packages` | up to 24 items | no | An installed package |
| `packages[].dependency` | word | yes | Name of the package |
| `packages[].feature` | feature | yes | Name of the observation |
| `packages[].extensions` | list of extensions, at least one | no | Files that make the package relevant |
| `packages[].minimum` | `{ version, roles, rule }` | no | `version` is a list of three numbers, for example `[5, 1, 0]`. `roles` are file roles from `files.trees`. |
| `commands` | up to 16 items | no | Scripts that start with exactly these words |
| `commands[].tokens` | 1–8 words | yes | For example `["demo", "build"]` |
| `commands[].feature` | feature | yes | Name of the observation |
| `commands[].flags` | list of words, at least one | no | Known single flags. They name the mode in the observation. |
| `commands[].rejectRule` | rule | no | The command itself is not supported |
| `commands[].conflict` | `{ field, unless, immediate?, alternate?, rule }` | no | The command without flags conflicts with a setting. Needs `ownership`, because the setting comes from that configuration file. |
| `conflict.field`, `conflict.unless` | word | yes | The setting that conflicts, and the setting that removes the conflict |
| `conflict.immediate` | `true` | no | The command reads the configuration without waiting for a promise |
| `conflict.alternate` | `{ field, prefix }`, words | no | Another setting that may also remove the conflict: a key of `field` that starts with `prefix` |
| `document` | object | no | One JSON file in the project root |
| `document.file` | file name `name.json` in lower case | yes | |
| `document.feature`, `document.group` | word | yes | Observation: name, and the key that holds a group of sub-projects |
| `document.fields` | 1–32 words | yes | Observation: which of these keys exist |
| `document.nested` | record: key → 1–12 words | no | Observation: options inside a key |
| `document.jsonRule` | rule | no | The file must be valid JSON |

| Check | pass | violation | unknown | inapplicable |
| --- | --- | --- | --- | --- |
| `compatibility` | The two ranges overlap | They do not overlap | Not a text or not a valid range | The value is `null`. A missing field gives no result. |
| `minimum` | The locked version is high enough | It is lower | never | Not installed, or a pre-release. No file with such a role and extension gives no result. |
| `rejectRule` | never | The script is exactly the command | never | The script has more words |
| `conflict` | never | `field` is a function and `unless` is not set | `immediate` and the configuration is a promise, or `alternate` may apply | All other cases, also when the script has flags or the configuration cannot be read |
| `jsonRule` | Valid JSON or an empty file | Invalid JSON or `null`. Comments are invalid. | never | never. A missing file gives no result. |

Used by: `next` (`packages`, `commands`), `@nestjs/cli` (`document`).

```json
{
  "manifest": {
    "declarations": [
      {
        "feature": "runtime",
        "field": "engines",
        "member": "node",
        "compatibility": {
          "range": ">=22",
          "rule": {
            "id": "DEMO-ENGINE-001",
            "source": "https://example.com/demo/v1.0.0/package.json",
            "fix": "Declare a supported Node.js range.",
            "advisory": true
          }
        }
      }
    ],
    "commands": [
      {
        "feature": "lint",
        "tokens": ["demo", "lint"],
        "rejectRule": {
          "id": "DEMO-CMD-001",
          "source": "https://example.com/demo/v1.0.0/src/cli.js#L10",
          "fix": "Run the linter directly."
        }
      }
    ]
  }
}
```

## `selectors`

A list of 1–128 selectors. A selector finds places in the code ("sites") and can check them. Without a check it only adds an observation.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `feature` | feature | yes | Name of the observation |
| `kind` | see [site kinds](#site-kinds-and-origins) | yes | What the selector finds |
| `from` | word, or a list of 1–32 words | yes, except `directive` | The module of the import. A list means "one of these modules". |
| `names` | 1–40 words | yes | The imported names |
| `targets` | list, at least one | no | Only for `decorator` and `directive`: where it stands |
| `members` | 1–50 member patterns | for `instance` and `implements` | The methods. Not allowed for other kinds. |

```json
{
  "selectors": [
    {
      "feature": "client",
      "kind": "instance",
      "from": "demo-lib",
      "names": ["Client", "createClient"],
      "members": ["query", "users.*"]
    }
  ]
}
```

### Site kinds and origins

The engine follows the import to its origin. A renamed import, a namespace import and a constant alias (`const g = f`) still match. A local function with the same name does not match.

| `kind` | Finds | Names |
| --- | --- | --- |
| `call` | A call of an imported function | `verify`, or `Class.method` for a static method |
| `new` | `new Name(…)` | `Client` |
| `decorator` | `@Name(…)` and `@Name` | `Injectable` |
| `jsx` | A component element. HTML tags such as `<div>` do not match. | `Script` |
| `instance` | A method call on a tracked object, see [receiver tracking](#receiver-tracking) | The class, or the function that returns the object |
| `member` | Reading a property of a tracked object, without calling it. A read that is directly a call argument (`fn(client.prop)`) is not found. | `Client.prop` |
| `implements` | The methods of a class that implements the interface. Observation only. | The interface |
| `reference` | An object property whose value is the import: `{ key: Name }` | `TOKEN` |
| `import` | Every import of the exact module: `import`, `export … from`, `import()` and `require()`. `import x = require(…)` is not found. Needs `prohibit`. | `["*"]` |
| `directive` | A text at the start of a file or function, such as `"use client"`. Has no `from`. | The text |

| `targets` value | Place |
| --- | --- |
| `class`, `method`, `property`, `accessor`, `parameter` | Place of a decorator |
| `module`, `function` | Place of a directive: start of the file or start of a function |

Not every key is allowed for every kind:

| Key | Allowed for |
| --- | --- |
| `argumentContract` | `call`, `new`, `decorator`, `instance` |
| `checks` | `jsx`, `call`, `new`, `instance`, `decorator` |
| `prohibit` | `call`, `new`, `jsx`, `decorator`, `reference`, `member`, `instance`, `import` |
| `requireAwait` | `call`, `instance` |
| `plainPromise` | `call` |
| `mutable` | `instance` with `fluent` |
| `items` | `instance`, `decorator` |
| `project` | `call`, `new`, `instance`, `decorator` |
| `link` | `call`, `decorator`, `instance` |
| `compiled`, `implementation` | `call` |
| `fluent`, `fluentIncludes`, `callback`, `fixtures`, `allowDeferred`, `chain`, `requireChain`, `lifecycle`, `correlation`, `enclosing`, `payloadOptions` | `instance` |

`argumentContract` and `checks` cannot be used together. `items`, `compiled` and `payloadOptions` need exactly one name. `items` and `compiled` cannot be combined with `argumentContract` or `checks`.

```json
{
  "selectors": [
    {
      "feature": "clientDirective",
      "kind": "directive",
      "names": ["use client"],
      "targets": ["module"]
    },
    {
      "feature": "deepImport",
      "kind": "import",
      "from": "demo-lib/internal",
      "names": ["*"],
      "prohibit": {
        "id": "DEMO-IMPORT-001",
        "source": "https://example.com/demo/v1.0.0/package.json#L20",
        "fix": "Import from demo-lib."
      }
    }
  ]
}
```

### Receiver tracking

For `instance` and `member` the engine must know where the object comes from.

| Source of the object | Example | Result of a rule |
| --- | --- | --- |
| Construction | `new Client()` | normal |
| Result of a call | `createClient()`, also after `await` | normal |
| Callback parameter | see `callback` and `fixtures` | normal |
| Constructor injection | `constructor(private readonly c: Client)` in a class that the framework creates, see `lookup.constructs` in [Lookups](#lookups) | normal, or `unknown` when another object can arrive |
| Only a type | `function f(c: Client)`, `const c: Client = …` | never a violation: `inapplicable` or `unknown`. Exception: a `member` selector with `prohibit` does report it. |

The engine follows `const` variables, `private readonly` class fields with an initial value, property paths (`client.users.create` is the member `users.create`) and local functions that always return the object. It does not follow `let` variables, other class fields, objects stored in another object, a method taken out with destructuring, or `c["name"]()`. Such calls give no result.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `fluent` | 1–50 member patterns | no | Methods that return the same object. With `["where"]` the call `c.where().query()` is still a `query` on the client. Any other step ends the tracking. |
| `fluentIncludes` | 1–16 words, each also matched by `fluent` | no | Only calls with at least one of these steps before them. With `["lock"]` the call `c.lock().where().add()` matches and `c.where().add()` does not. For a method that fails after another one. |
| `callback` | object | no | The object is a parameter of a function that the code passes to the package. Only such places are used then. |
| `callback.methods` | 1–32 words | no | The methods of the tracked object that receive the function. Without it, the function is passed to the imported function itself. A method of a member needs its path, such as `sockets.on`. Parameters of a function inside such a function are not tracked. |
| `callback.param` | 0–8 | yes | Position of the parameter in that function. A field of the parameter is a member: `({ page }) => page.goto()` is `page.goto` |
| `callback.minParams`, `callback.maxParams` | 1–8 | no | The function must have at least or at most this many parameters |
| `fixtures` | object | no | The object is also a field of the first parameter of a function that the code passes to one of `fixtures.names` (1–12 origins): `test("opens", async ({ page }) => …)` has the `field` `page`. Not together with `callback`. |
| `allowDeferred` | true or false, =true | no | `false`: for an object from `new`, `argumentContract` and `checks` decide only when the call is a statement at file level or follows the construction directly (`new Client().get(…)`). Every other call is `unknown`. Use it when the object can change before the call. |

`callback` needs a function written directly in the call. A named function that is passed gives no result.

Used by: `express`, `hono`, `kysely` (`callback`), `playwright` (`fixtures`), `drizzle-orm` (`fluent`), `zod` (`fluentIncludes`), `axios` (`allowDeferred`).

```json
{
  "selectors": [
    {
      "feature": "transaction",
      "kind": "instance",
      "from": "demo-lib",
      "names": ["Client"],
      "members": ["query"],
      "fluent": ["withSchema"],
      "callback": {
        "methods": ["transaction"],
        "param": 0,
        "minParams": 1,
        "maxParams": 1
      },
      "requireAwait": {
        "id": "DEMO-AWAIT-001",
        "source": "https://example.com/demo/v1.0.0/src/tx.js#L10",
        "fix": "Await the query inside the transaction."
      }
    },
    {
      "feature": "request",
      "kind": "instance",
      "from": "demo-lib",
      "names": ["Client"],
      "members": ["get"],
      "allowDeferred": false,
      "argumentContract": {
        "argument": 0,
        "test": { "kind": "nonEmptyString" },
        "rule": {
          "id": "DEMO-GET-001",
          "source": "https://example.com/demo/v1.0.0/src/get.js#L10",
          "fix": "Pass a path."
        }
      }
    }
  ]
}
```

### When a call is checked

`argumentContract` and `checks` decide only for a call that certainly runs when the code around it runs. In these cases the result is `unknown`:

- The call is in an `if` branch, in a ternary branch, or on the right side of `&&`, `||` or `??`, and the condition is about the call or never changes. It is when it reads a variable or a member that the call also reads, a name of the environment such as `process` or `window`, or a constant with a known value. An unrelated condition, as in `if (!user) throw redirect()`, changes nothing: the call fails whenever the branch runs. `if (true)` and a direct "is this the main file" test are accepted.
- The call is an optional call (`f?.(…)`).
- An argument list with a spread at or before the checked position.
- For `instance`: the object is known only by its type, or the project may have changed the object or its method.
- For `decorator`: the class is not at file level.

A wrong value behind a version test is also `unknown`, for example after `if (!version.startsWith("2")) return;` or in a `switch (version)`.

Other calls in a function, a loop, a `switch` or a `try` block are checked normally.

### `argumentContract`: one argument

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `argument` | index, up to 32 | yes | The argument to check |
| `test` | object with `kind` | yes | One row of the table below |
| `rule` | rule | yes | |
| `member` | one of `members` | no | `instance` only: check only this method |
| `chain` | 1–6 words | no | These calls must follow directly, for example `["then"]` for `f(x).then()`. Otherwise the result is `inapplicable`. |
| `within` | `{ decorator, field }`: origin and word | no | Also check a call that is an element of this list in a class decorator: `@Module({ imports: [f(1)] })` |
| `notInside` | 1–16 origins (`{ from, name }`) | no | The rule does not apply to a call that is written in an argument of one of these functions, for example a text that becomes part of a table definition: `check("a", sql.raw(...))`. A call in an inner function is still checked. |
| `whenArg` | see [conditions](#conditions) | no | Check only when another argument has a value |

The call in `class X extends f(1)` and `new X(1)` inside a parameter decorator are checked too.

Words used in the table: "missing" means that the argument is not there or is `undefined`. "Other type" means a value with a known, different type. When the engine cannot read the value (a parameter, the result of an unknown function, a template text with a dynamic part), the result is `unknown` for every kind, except where the table says something else. For the type kinds (`string`, `nonEmptyString`, `number`, `oneOf`, `array`, `plainObject`) a function, a class or a `new` expression is also `unknown`.

| `kind` | Extra keys | pass | violation | Notes |
| --- | --- | --- | --- | --- |
| `prefix` | `prefix` (word, required) | Text that starts with `prefix` | Text without the prefix | Missing or not a text: `unknown` |
| `requiredTruthy` | | A true-like value | Missing, `null`, `0`, `""`, `false` | |
| `nonNullish` | | Any known value except `null` and `undefined` | Missing or `null` | |
| `present` | | Any expression, also one that cannot be read | Missing, `null` or `void 0` | A ternary with one empty side is `unknown` |
| `string` | text limits | Text | Missing, `null`, other type, or a limit is broken | |
| `nonEmptyString` | text limits | Text that is not `""`. A space is a text. | As `string`, and `""` | |
| `number` | `min`, `max` (numbers), `integer` (true or false) | Number inside the limits | Missing, `null`, other type, or a limit is broken | `NaN`, `Infinity` and a bigint are `unknown` |
| `oneOf` | `values` (1–32 texts, numbers or booleans) | One of the values | Missing, `null` or another known value | |
| `array` | `nonEmpty` (true or false), `minItems`, `maxItems` (0–100000), `element` | A list inside the limits | Missing, `null`, other type, or a limit is broken | A dynamic spread makes the count open: `unknown`, unless the known items already decide |
| `plainObject` | `nonEmpty` and object limits | An object | Missing, `null`, a list or a simple value, or a limit is broken | With limits, a dynamic spread is `unknown`, unless a known key already breaks one |
| `function` | `path`, `whenTruthy` and function limits | A function | Missing, `null` or a known value that is not a function | A class is `unknown` |
| `constructor` | | A named class, or `null` | Missing, a simple value, a list, an object or an arrow function | A normal function is `unknown` |
| `instanceOf` | `classes` (1–16 words, required), `from` (word) | `new` of a listed class | Missing, `null`, a simple value, an object, list or function, or `new` of an unrelated built-in class | See below. A class of the project is `unknown`. |
| `notString` | | Any known value that is not a text, also a tagged template | A text, also a text with dynamic parts | Missing and `null`: `unknown`. `allowMissing` accepts only an argument that is not there. |
| `notEquals` | `values` (1–32, required) | Another known value, missing, or `null` | One of the values | `allowNull: false` makes `null` a violation. `allowMissing` has no effect. |
| `notFunction` | | A known value that is not a function, also `null` | A function or class | Missing: `unknown`, or `pass` with `allowMissing` |
| `notPlainObject` | | A known value that is not an object, also `null` | An object | `new X()`: `unknown`. Missing: `unknown`, or `pass` with `allowMissing` |
| `noInterpolatedString` | `allowObject` (true or false) | A fixed text, or a tagged template | A template or a `+` with a dynamic part | Missing: `unknown`, or `pass` with `allowMissing`. `allowObject` also checks the direct properties of an object. `sqlValues` (true or false, or `everyStatement`): see below. |
| `atLeastOnePresent` | `fields` (2–10 words, required) | One field has a value that is not `null` | No field has one, or the argument is missing, `null` or a simple value | |
| `exactlyOneTruthy` | `fields` (exactly 2 words, required) | Exactly one field is true-like | Both, none, or the argument is missing or `null` | A simple value is `unknown` |
| `exclusiveTruthy` | `fields` (exactly 2 words, required) | At most one field is true-like, or the argument is missing or `null` | Both are true-like | A simple value is `unknown` |
| `nonNullFields` | `fields` (1–10 words, required) | No field is `null`. A missing field or argument passes. | A field is exactly `null` | A simple value is `unknown` |
| `decoratorTarget` | `reject` (1–5 of `method`, `property`, `class`, `parameter`, `accessor`) | The decorator stands at another place | It stands at a rejected place | `decorator` only. An accessor with more decorators below this one is `unknown`. |
| `rejectDerived` | `base` (origin, required) | `new` of the base class itself | `new` of an empty class of the project that extends it | Everything else is `unknown` |
| `anyOf` | `tests` (2–6 of the tests above, required) | At least one test passes | All tests are violations | `unknown` when no test passes and at least one is unknown |

`sqlValues` of `noInterpolatedString` is for texts that are SQL. A bound parameter can only replace a value, so only an open part at the place of a value counts:

| Open part of the text | Result |
| --- | --- |
| Inside single quotes, also `'%${x}%'`; a single value after `=`, `<`, `>`, `LIKE`, `LIMIT`, `OFFSET` and similar words; the joined items of a `number[]`; a computed number in `VALUES` | `violation` |
| The number or name of a placeholder (`$${n}`, `:${key}`) | `pass` |
| Everything else. A name: after `FROM`, `JOIN`, `INTO`, `UPDATE`, `TABLE` or `BY`, inside `"` or a backtick, or joined to a name or a dot; a cast; a comment; a statement that takes no parameters (`CREATE`, `ALTER`, `DROP`, `SET` and others); a condition, a list of columns or values, a whole statement, the result of a function, a quoted text in a statement that takes no parameters | `unknown` |

No parameter can stand for a name, so an open name is not reported. It is not a `pass` either, because the name can come from a request.

Fixed variables, the entries of a fixed list and functions of the project are read, with the arguments of the call. So are arithmetic on fixed numbers, text methods such as `.replace()` on a fixed text, and an imported name that the files of the project do not show. A parameter counts as fixed when its type only allows given texts (`"a" | "b"`), or when only the same file can call the function and every call gives it a fixed value. The second way does not count when the text is a whole `SELECT`, `INSERT`, `UPDATE`, `DELETE`, `MERGE`, `REPLACE` or `WITH` statement: a value can always be bound there.

A quoted text in a statement that takes no parameters, such as `CREATE USER '${name}'`, is `unknown`, because the database refuses a parameter there. Use `"sqlValues": "everyStatement"` for a driver that writes the values into the text itself: then it is a `violation`.

`allowMissing` and `allowNull` (true or false) turn a missing value or `null` into `pass`. They exist for `array`, `plainObject`, `string`, `nonEmptyString`, `number`, `function`, `instanceOf`, `oneOf` and `notEquals`. `notString`, `notFunction`, `notPlainObject`, `noInterpolatedString` and `atLeastOnePresent` have only `allowMissing`.

Limits that several kinds share:

| Group | Keys |
| --- | --- |
| Text limits | `minLength`, `maxLength` (0–100000), `pattern` (must match) and `notPattern` (must not match), both safe regular expressions, `notContains` (1–16 texts that must not occur), `startsWith` and `endsWith` (1–16 texts, one of them is enough). A text in these lists has 1–64 characters. |
| Object limits | `maxKeys` (0–10000), `keyMaxLength` (1–1024), `keyPattern` (safe regular expression for every key), `valueMaxLength` (0–100000, only for text values) |
| Function limits | `async` (true or false), `minParams` and `maxParams` (0–16) |

- `async: true` passes for an async function and is a violation for a function that returns nothing. A function that returns a value is `unknown`, because the value can be a promise. `async: false` is a violation for an async function.
- `minParams` and `maxParams` compare the number of parameters. When optional, default or rest parameters can change the answer, the result is `unknown`.
- `path` (1–6 words) names a function inside the argument: `["schema", "validate"]`. `whenTruthy` (1–6 words) is a second path. When its value is false-like or missing, the result is `pass`. When it cannot be read, the result is `unknown`.
- `element` of `array` tests every item. Its `kind` is `string`, `nonEmptyString`, `plainObject`, `number`, `oneOf`, `function`, `instanceOf` (with the same keys as above, but without `allowMissing`, `allowNull`, `path` and `whenTruthy`) or `notAwaited`. `notAwaited` is a violation for an item written as `await x` and passes for every other item. One bad item is enough for a violation.
- `instanceOf.from` is the module of the classes. Without it the names are built-in classes such as `Date` or `Error`. The engine knows that `TypeError` is an `Error` and knows the built-in factories of `Buffer` and `AbortSignal`.
- A minimum must not be larger than its maximum.

```json
{
  "selectors": [
    {
      "feature": "connect",
      "kind": "call",
      "from": "demo-lib",
      "names": ["connect"],
      "argumentContract": {
        "argument": 0,
        "test": {
          "kind": "anyOf",
          "tests": [
            { "kind": "nonEmptyString", "startsWith": ["https://", "http://"] },
            { "kind": "plainObject", "nonEmpty": true }
          ]
        },
        "whenArg": { "argument": 1, "absent": true },
        "rule": {
          "id": "DEMO-CONNECT-001",
          "source": "https://example.com/demo/v1.0.0/src/connect.js#L10",
          "fix": "Pass a URL or an options object."
        }
      }
    },
    {
      "feature": "batch",
      "kind": "call",
      "from": "demo-lib",
      "names": ["batch"],
      "argumentContract": {
        "argument": 0,
        "test": {
          "kind": "array",
          "nonEmpty": true,
          "element": { "kind": "function", "maxParams": 1 }
        },
        "rule": {
          "id": "DEMO-BATCH-001",
          "source": "https://example.com/demo/v1.0.0/src/batch.js#L10",
          "fix": "Pass a list of functions."
        }
      }
    }
  ]
}
```

### `checks`: fields of an options object

A list of 1–12 checks. Each check reads fields of one argument, or the properties of a `jsx` element.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `argument` | index, up to 32 | yes, except `jsx` (not allowed there) | The argument with the options |
| `member` | one of `members` | no | `instance` only: check only this method |
| `fields` | 1–64 words | yes | The fields. All must be correct. A path such as `retry.limit` is allowed, except for `allowedKeys`. |
| `expect` | see the table | yes | What each field must be |
| `anyOf` | 2–4 of `string`, `nonEmptyString`, `function`, `array`, `plainObject`, `number`, `boolean`, `instanceOf`, `oneOf` | only for `expect: "anyOf"` | One of these types is enough |
| `itemExpect` | 1–3 of `string`, `nonEmptyString`, `plainObject`, `number`, `oneOf`, `function`, `instanceOf` | no | For a list: each item must be one of these |
| `values` | 1–32 texts, numbers or booleans | for `oneOf` and `notEquals` | The values |
| `allowArray` | true or false | no | `oneOf` only: a list is accepted when every item is one of `values`. An empty list is a violation. |
| `classes` | 1–16 words | for `instanceOf` | Class names |
| `instanceFrom` | word | no | Module of the classes. Without it they are built-in classes. |
| `nonEmpty` | true or false | no | For `array` and `plainObject` |
| `min`, `max`, `integer` | numbers, true or false | no | For `number` |
| `minItems`, `maxItems` | 0–100000 | no | For `array` |
| `minLength`, `maxLength`, `pattern`, `notPattern`, `notContains`, `startsWith`, `endsWith` | text limits, as above | no | For `string` and `nonEmptyString` |
| `maxKeys`, `keyMaxLength`, `keyPattern`, `valueMaxLength` | object limits, as above | no | For `plainObject` |
| `async`, `minParams`, `maxParams` | function limits, as above | no | For `function` |
| `allowMissing`, `allowNull` | true or false | no | A missing field, or `null`, is correct. Allowed for `oneOf`, `notEquals`, `notString`, `string`, `nonEmptyString`, `function`, `array`, `plainObject`, `number`, `boolean`, `instanceOf` and `anyOf`. |
| `objectOnly` | true or false | no | When the argument is missing, `null`, a list or a simple value, the result is `inapplicable` instead of a violation. Not for `jsx`. |
| `when`, `whenArg`, `unlessTrue`, `unlessEquals` | see [conditions](#conditions) | no | `whenArg` is not for `jsx` |
| `rule` | rule | yes | |

| `expect` | pass | violation | unknown |
| --- | --- | --- | --- |
| `absent` | Not set, or `undefined` | Any known value, also `null` and `false` | The value cannot be read |
| `falsy` | Not set or false-like | True-like value, also an empty object or list | The value cannot be read |
| `present` | Any known value except `null` | Not set, `undefined` or `null` | The value cannot be read |
| `string`, `nonEmptyString`, `number`, `boolean` | Value of this type, inside the limits | Not set, `null`, other type, or a limit is broken | Also for a function, a class or `new X()` |
| `array`, `plainObject` | List or object, inside the limits | As above | As above, and when a dynamic spread leaves a limit open |
| `function` | A function. A class passes too when no function limit is set. | Not set, `null` or another known value | `new X()`. A class with function limits. |
| `instanceOf` | `new` of a listed class | Not set, `null`, a simple value, an object, a list, a function, or an unrelated built-in class | A class of the project |
| `oneOf` | One of `values` | Not set, `null` or another known value | `new X()` |
| `anyOf` | One of the types matches | None matches | None matches, and one is unknown |
| `notEquals` | A known value that is not in `values` | One of `values`. Not set and `null` are violations too, unless allowed. | `new X()` |
| `notString` | A known value that is not a text | A text. Not set and `null` are violations too, unless allowed. | The value cannot be read |
| `atLeastOnePresent` | One of `fields` (at least 2) has a value that is not `null` | None has one | None is known, and one cannot be read |
| `exclusiveKeys` | At most one of `fields` (at least 2) has a value | Two or more have a value. `undefined` and `null` do not count, `false` counts. | A value cannot be read or is an empty list |
| `allowedKeys` | Every key of the object is in `fields` | Another key exists, also with the value `undefined` | A dynamic spread or a computed key |

What happens when the argument itself is not an object:

| Argument | `absent`, `falsy`, `exclusiveKeys`, `allowedKeys` | All other values of `expect` |
| --- | --- | --- |
| Missing or `null` | `pass` | Violation. With `allowMissing` a missing argument passes. With `when` a missing argument is `inapplicable`. |
| Text, number, boolean | `inapplicable` | Violation |
| List | `inapplicable` | `unknown` |
| Function, class, `new X()` or a value that cannot be read | `unknown` | `unknown` |

More rules:

- One wrong field is enough for a violation, also when another field cannot be read.
- A dynamic spread (`{ ...options }`) makes every field before it, and every field that is not set after it, `unknown`. The order counts for `jsx` too: in `<X {...p} a={1} />` the value of `a` is known.
- `argumentContract` and `checks` treat `notEquals` and `notString` differently when the value is missing or `null`. Compare the two tables.

```json
{
  "selectors": [
    {
      "feature": "client",
      "kind": "new",
      "from": "demo-lib",
      "names": ["Client"],
      "sequential": true,
      "checks": [
        {
          "argument": 0,
          "fields": ["retries", "pool.size"],
          "expect": "number",
          "min": 0,
          "integer": true,
          "allowMissing": true,
          "rule": {
            "id": "DEMO-CLIENT-001",
            "source": "https://example.com/demo/v1.0.0/src/client.js#L10",
            "fix": "Use a whole number that is not negative."
          }
        },
        {
          "argument": 0,
          "fields": ["mode"],
          "expect": "oneOf",
          "values": ["read", "write"],
          "allowArray": true,
          "allowMissing": true,
          "unlessTrue": "custom",
          "rule": {
            "id": "DEMO-CLIENT-002",
            "source": "https://example.com/demo/v1.0.0/src/client.js#L20",
            "fix": "Use read or write."
          }
        }
      ]
    }
  ]
}
```

#### `sequential`

`sequential` (true or false, only with `checks`) says that the package tests the fields one after the other and stops at the first error. After a violation the later checks are `inapplicable`. After an `unknown` check the later checks are `unknown`. An `inapplicable` check does not stop the order.

### Conditions

| Key | Where | Type | Condition is met when |
| --- | --- | --- | --- |
| `notIn` | selector | 1–32 globs | The file matches none of them |
| `when.files` | selector | 1–32 globs | The file matches one of them |
| `when.dependencies` | selector | 1–16 words | The project declares all of these packages |
| `when.missingDependencies` | selector | 1–16 words | The project declares none of these packages |
| `when.dependencyRanges` | selector | record: package → semver range | Every installed version is in its range. An unknown version does not match. |
| `whenArg.argument` | `argumentContract`, `checks` | index, up to 32 | Names the other argument |
| `whenArg.field` | same | word | Optional: a field of that argument |
| `whenArg.equals`, `whenArg.notEquals` | same | text, number, boolean or `null` | The value is, or is not, equal. For a list, `equals` means "contains". A missing value is not equal. |
| `whenArg.present`, `whenArg.absent` | same | `true` | The value is set, or is missing or `null` |
| `when.field` | `checks` | word | Names a field of the same object |
| `when.startsWith` | `checks` | list of words | The field is a text that starts with one of them |
| `when.present`, `when.truthy` | `checks` | `true` | The field is set and not `null`, or is true-like |
| `unlessTrue` | `checks` | word, or 1–8 words | None of these fields is `true` |
| `unlessEquals` | `checks` | `{ field, value }`, words | The field is not this text |

- A selector condition that is not met gives no result at all. `when` on a selector needs at least one key, and all given keys must match.
- Any other condition that is not met gives `inapplicable`. When its value cannot be read, the result is `unknown`.
- `whenArg` needs exactly one of `equals`, `notEquals`, `present` and `absent`. `when` inside `checks` needs exactly one of `startsWith`, `present` and `truthy`.
- For `unlessTrue`, a true-like value that is not `true` is `unknown`.

```json
{
  "selectors": [
    {
      "feature": "cookie",
      "kind": "call",
      "from": "demo-lib",
      "names": ["setCookie"],
      "notIn": ["**/*.test.ts"],
      "when": {
        "files": ["src/**"],
        "missingDependencies": ["demo-compat"],
        "dependencyRanges": { "demo-lib": ">=1.0.0" }
      },
      "checks": [
        {
          "argument": 1,
          "fields": ["secure"],
          "expect": "present",
          "when": { "field": "sameSite", "startsWith": ["none"] },
          "whenArg": { "argument": 0, "notEquals": "debug" },
          "unlessEquals": { "field": "env", "value": "test" },
          "rule": {
            "id": "DEMO-COOKIE-001",
            "source": "https://example.com/demo/v1.0.0/src/cookie.js#L10",
            "fix": "Set secure."
          }
        }
      ]
    }
  ]
}
```

### `prohibit`: the site itself is wrong

`prohibit` is a rule. Every matching site is a violation, so it never passes.

| Site | Result |
| --- | --- |
| Normal use, also in a function, a branch or as `f?.()` | `violation` |
| `instance`: only the type is known, or the call is optional (`c?.old()`, `c.old?.()`) | `inapplicable` |
| Behind a version or feature test, for example `if (c.old) c.old()`, or the project defines the method itself | `unknown` |
| Inside code that expects an error | `unknown` |
| `import` of values, for side effects, or of values and types together | `violation` |
| `import` that the compiler removes: `import type`, `export type`, or only `type` names in the braces | `inapplicable` |

```json
{
  "selectors": [
    {
      "feature": "removedMethod",
      "kind": "instance",
      "from": "demo-lib",
      "names": ["Client"],
      "members": ["oldQuery"],
      "prohibit": {
        "id": "DEMO-OLD-001",
        "source": "https://example.com/demo/v1.0.0/src/client.js#L30",
        "fix": "Use query."
      }
    }
  ]
}
```

### `requireAwait`

| Key | Type | Effect |
| --- | --- | --- |
| `requireAwait` | rule | The returned promise must not be ignored |
| `requireAwaitUnlessCallback` | true or false | The method has a second form with a callback as last argument |
| `requireAwaitUnlessFields` | 1–8 words | The call has nothing to wait for when its first argument has one of these fields, for example data that is given directly |
| `plainPromise` | true or false | The call returns a normal promise, so its result cannot be read without `await`. Only for `call`. Do not set it for query builders, whose methods work before `await` |
| `mutable` | true or false | A step changes the object and returns it, so a step of a stored chain is not lost. Needs `fluent`. Do not set it for builders that return a new object |

| Code | Result |
| --- | --- |
| `f();` as a statement of its own, also in a branch | `violation` |
| `plainPromise`: `f().id` or `const { id } = f()` | `violation` |
| Any other use: `await f()`, `void f()`, `return f()`, `const p = f()`, `f().then(…)`, `use(f())` | `pass` |
| `mutable`: `const q = f().a(); q.b(); await q`, or a later statement `q.end()` with a method that is not in `fluent`, or with a callback as last argument | `pass` |
| `instance`: only the type is known, or an optional call | `inapplicable` |
| `requireAwaitUnlessCallback` and the last argument is a function | `pass` |
| `requireAwaitUnlessCallback` and the last argument cannot be read | `unknown` |
| `requireAwaitUnlessFields` and a field has a value that is not `undefined` or `null` | `pass` |
| `requireAwaitUnlessFields` and the first argument cannot be read | `unknown` |

```json
{
  "selectors": [
    {
      "feature": "send",
      "kind": "call",
      "from": "demo-lib",
      "names": ["send"],
      "requireAwait": {
        "id": "DEMO-SEND-001",
        "source": "https://example.com/demo/v1.0.0/src/send.js#L10",
        "fix": "Await the call or handle its promise.",
        "advisory": true
      },
      "requireAwaitUnlessCallback": true
    }
  ]
}
```

### `requireChain`

For a builder that does nothing until a last method is called. Only for `instance`.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `after` | 1–16 member patterns, each also in `members` | yes | The method that starts the chain |
| `mustCall` | 1–16 words | yes | One of these methods must be called on the result |
| `awaitedResult` | true or false | no | The method belongs to the awaited value: `const r = await c.query(); r.release();` |
| `rule` | rule | yes | |

| Code (`after` is `q`, `mustCall` is `run`) | Result |
| --- | --- |
| `c.q().run()`, `c.q().other().run()` | `pass` |
| `const x = c.q(); x.run();`, also when `x.run()` is in a branch or an inner function of the same block | `pass` |
| `c.q();`, `await c.q();`, `void c.q();`, `c.q().then(…)`, `c.q().other();` | `violation` |
| `const x = c.q();` and `x` is not used again, or is only awaited | `violation` |
| `x` is passed to a function, returned or exported; `use(c.q())`; `return c.q()` | `unknown` |
| Only the type of `c` is known, or an optional call | `inapplicable` |
| With `awaitedResult`: `const r = await c.q(); r.run();` | `pass` |
| With `awaitedResult`: `const r = await c.q();` and no use of `r`, or `await c.q();` | `violation` |
| With `awaitedResult`: `r` is passed on, or `(await c.q()).run()` | `unknown` |

```json
{
  "selectors": [
    {
      "feature": "insert",
      "kind": "instance",
      "from": "demo-lib",
      "names": ["createDb"],
      "members": ["insert", "values"],
      "requireChain": {
        "after": ["insert"],
        "mustCall": ["values", "select"],
        "rule": {
          "id": "DEMO-INSERT-001",
          "source": "https://example.com/demo/v1.0.0/src/insert.js#L10",
          "fix": "Call values() on the builder."
        }
      }
    }
  ]
}
```

### `lifecycle`

For an object that cannot be used after it was closed. Only for `instance`. The engine follows the order of the calls in one function. At least one of `forbidDuplicate` and `forbidAfter` is required.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `terminal` | 1–16 member patterns | yes | The methods that close the object |
| `reset` | 1–8 member patterns | no | The methods that open it again |
| `forbidDuplicate` | rule | no | Closing twice is wrong |
| `forbidAfter.members` | 1–32 member patterns | yes | These methods are wrong after closing |
| `forbidAfter.rule` | rule | yes | |

Every pattern must match an entry of `members`.

| State before the call | Result |
| --- | --- |
| The object is open on every path | `pass` |
| The object is closed on every path | `violation` |
| It is closed on some paths: a branch, a loop, `try`/`finally`, `end().catch(…)` | `unknown` |
| Only the type of the object is known | `inapplicable` |

- The object must be a `const` variable or a `private readonly` field that starts with `new` or a tracked call. For other variables there is no result.
- Each function is checked alone. A close in another method of the class does not count (`pass`). A close in a function written inside an `await` expression gives `unknown`. A close in a named helper function that is called before is not seen (`pass`).
- With `reset`: passing the object to a function, or a reset in another function, gives `unknown`.

Used by: `pg`.

```json
{
  "selectors": [
    {
      "feature": "pool",
      "kind": "instance",
      "from": "demo-lib",
      "names": ["Pool"],
      "members": ["query", "end", "reopen"],
      "lifecycle": {
        "terminal": ["end"],
        "reset": ["reopen"],
        "forbidDuplicate": {
          "id": "DEMO-POOL-001",
          "source": "https://example.com/demo/v1.0.0/src/pool.js#L10",
          "fix": "End the pool once."
        },
        "forbidAfter": {
          "members": ["query"],
          "rule": {
            "id": "DEMO-POOL-002",
            "source": "https://example.com/demo/v1.0.0/src/pool.js#L20",
            "fix": "Run the query before the pool ends."
          }
        }
      }
    }
  ]
}
```

### `items`: a list of handlers

Every argument of the call must be a class or an object with a given method. For `decorator` (`@UseGuards(A, B)`) and `instance` (`app.useGlobalGuards(a, b)`).

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `member` | word | yes | The method that each item needs |
| `acceptFunction` | true or false | yes | A function or a class is also correct |
| `skipNullish` | true or false | yes | `null` and `undefined` are also correct |
| `requireDirectEvidence` | `true` | no | Only a certain mistake can block: a simple value, a list, `null`, or an object whose member is not a function. For a missing member the finding is only advisory. |
| `replacementOption` | word | no | `instance` only: an option of the start call that can replace the items. When it may be set, the result is `unknown`. |
| `rule` | rule | yes | |

| Item | Result |
| --- | --- |
| Object with the method; class with it as a static method | `pass` |
| Function or class with `acceptFunction`; `null` with `skipNullish` | `pass` |
| Object without the method or with another value there; class without the static method; text, number, list | `violation` |
| `null` or `undefined` without `skipNullish` | `violation` |
| Class with `extends`, with an unknown decorator, or with the member as a static property; `new X()`; function without `acceptFunction`; dynamic value or spread | `unknown` |
| Call without arguments, or a decorator without `()` | `inapplicable` |
| `decorator`: the class has no name or is not at file level | `unknown` |
| `instance`: the call is not a direct statement after `const app = await Factory.create(…)`, or its function may never run | `unknown` |

One wrong item is enough for a violation. For `instance` the selector name is the start call, for example `NestFactory.create`.

Class decorators that only store data are listed in [metadataDecorators](#metadatadecorators).

Used by: `@nestjs/core`.

```json
{
  "metadataDecorators": { "from": "demo-lib", "names": ["Injectable"] },
  "selectors": [
    {
      "feature": "guard",
      "kind": "decorator",
      "from": "demo-lib",
      "names": ["UseGuards"],
      "targets": ["class", "method"],
      "items": {
        "member": "canActivate",
        "acceptFunction": true,
        "skipNullish": false,
        "requireDirectEvidence": true,
        "rule": {
          "id": "DEMO-GUARD-001",
          "source": "https://example.com/demo/v1.0.0/src/guard.js#L10",
          "fix": "Pass a guard class or an object with canActivate."
        }
      }
    }
  ]
}
```

### `compiled`: a test container

Follows a test module from its creation to a lookup: `const m = await Test.create({ providers: [A] }).compile(); m.get(A);`. Only for `call`. The lookup is wrong when the class has a forbidden lifetime.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `members`, `imports` | word | yes | The fields with the classes and with the imported modules |
| `module` | origin | yes | The decorator of an imported module |
| `finish` | word | yes | The method that builds the container. The call has no arguments. |
| `override` | word | yes | The method that replaces a class |
| `replacement`, `value`, `factory` | word | yes | After `override`: replace by a class, by a value, by a factory |
| `callback` | word | yes | The field of the factory object that holds the function |
| `retainFactoryScope` | `{ dependency, version, source }` | no | In exactly this version of the companion, a factory keeps the lifetime of the replaced class. `source` is an https URL. |
| `method` | word | yes | The lookup method |
| `decorator` | origin | yes | The decorator with the lifetime |
| `field`, `enum` | word, origin | yes | Its field, and the enum of the values |
| `forbidden` | 1–12 words | yes | The enum members that `method` cannot return |
| `callbacks` | 1–12 words | no | Test functions that always call their callback, such as `it` or `beforeEach`. Without it only code at file level or in a function that surely runs is followed. |
| `rule` | rule | yes | |

Every lookup gives one result for each entry of `forbidden`.

| Lookup | Result |
| --- | --- |
| The class has this forbidden lifetime | `violation` |
| The class has another known lifetime. A decorator without the field has the default lifetime. | `pass` |
| The class has no such decorator, its lifetime cannot be read, or it is not in the container | `unknown` |
| The class was replaced by a value, or by a factory with only a function | no result |
| The container cannot be read: a dynamic list, a provider object, a dynamic `override`, a mocked module | no result, only a gap |
| The test callback has a parameter, is skipped, or the lookup is in a branch | no result |

Used by: `@nestjs/testing`.

```json
{
  "requires": { "demo-core": "1.0.0" },
  "selectors": [
    {
      "feature": "testModule",
      "kind": "call",
      "from": "demo-lib",
      "names": ["Test.create"],
      "compiled": {
        "members": "providers",
        "imports": "imports",
        "module": { "from": "demo-core", "name": "Module" },
        "finish": "compile",
        "override": "overrideProvider",
        "replacement": "useClass",
        "value": "useValue",
        "factory": "useFactory",
        "callback": "factory",
        "retainFactoryScope": {
          "dependency": "demo-core",
          "version": "1.0.0",
          "source": "https://example.com/demo-core/v1.0.0/src/wrapper.js#L10"
        },
        "method": "get",
        "decorator": { "from": "demo-core", "name": "Injectable" },
        "field": "scope",
        "enum": { "from": "demo-core", "name": "Scope" },
        "forbidden": ["REQUEST"],
        "callbacks": ["it", "test", "beforeEach"],
        "rule": {
          "id": "DEMO-TEST-001",
          "source": "https://example.com/demo/v1.0.0/src/module.js#L10",
          "fix": "Use resolve() for this class."
        }
      }
    }
  ]
}
```

### `project`: observe an argument

Adds facts about one argument to the project map. Only `unitRule` can create a finding.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `argument` | index, up to 32 | yes | The argument |
| `positions` | record: method → index, up to 32 | no | Another argument for some of the `members` |
| `field` | word | no | Read this field of the argument instead of the argument |
| `fields` | 1–32 words | no | Record which of these fields exist and which are `true` or `false` |
| `nested` | record: key → 1–16 words | no | The same for fields inside a key |
| `result` | `true` | no | The argument is a function: record what it returns |
| `units` | 1–24 words | no | Allowed units of a text such as `5s` |
| `unitRule` | rule | no | The unit must be one of `units` |

| `unitRule` | Value |
| --- | --- |
| `pass` | A number followed by an allowed unit, for example `"1.5ms"` |
| `violation` | Any other text |
| `unknown` | The value cannot be read, or the object does not come directly from `new` |
| `inapplicable` | Not a text, or not set |

Used by: `@nestjs/terminus` (`unitRule`), `@nestjs/axios` (`positions`).

```json
{
  "selectors": [
    {
      "feature": "memoryCheck",
      "kind": "instance",
      "from": "demo-lib",
      "names": ["Health"],
      "members": ["checkHeap", "checkRss"],
      "project": {
        "argument": 1,
        "positions": { "checkRss": 0 },
        "field": "limit",
        "units": ["kb", "mb", "gb"],
        "unitRule": {
          "id": "DEMO-UNIT-001",
          "source": "https://example.com/demo/v1.0.0/src/health.js#L10",
          "fix": "Use kb, mb or gb."
        }
      }
    },
    {
      "feature": "logger",
      "kind": "new",
      "from": "demo-lib",
      "names": ["Logger"],
      "project": {
        "argument": 0,
        "fields": ["json", "colors"],
        "nested": { "format": ["pretty"] }
      }
    }
  ]
}
```

### `payloadOptions`

For a method that accepts some options only with an object payload. Only for `instance` with one name.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `payload`, `options` | index, up to 32, different | yes | The two arguments |
| `defaults` | word | yes | The field of the constructor argument with default options |
| `objectOnly` | 1–24 words | yes | The options that need an object payload |
| `rule` | rule | yes | |

| Case | Result |
| --- | --- |
| The payload is a text, and one of `objectOnly` is in the options or in the defaults, also with the value `undefined` | `violation` |
| The payload is a text, and the options and defaults contain none of them | `pass` |
| The payload is not a text | `inapplicable` |
| The payload, the options or the defaults cannot be read, or the object does not come directly from `new` | `unknown` |

Used by: `@nestjs/jwt`.

```json
{
  "selectors": [
    {
      "feature": "signing",
      "kind": "instance",
      "from": "demo-lib",
      "names": ["Signer"],
      "members": ["sign"],
      "payloadOptions": {
        "payload": 0,
        "options": 1,
        "defaults": "signOptions",
        "objectOnly": ["expiresIn", "subject"],
        "rule": {
          "id": "DEMO-SIGN-001",
          "source": "https://example.com/demo/v1.0.0/src/sign.js#L10",
          "fix": "Sign an object, or remove these options."
        }
      }
    }
  ]
}
```

### Observations about calls: `correlation`, `chain`, `enclosing`, `implementation`, `link`

These keys only add facts. They never create a finding.

| Key | Type and limits | Effect |
| --- | --- | --- |
| `correlation.before`, `correlation.after` | words, required, both in `members` | Two methods of the same object. Only objects from `new` and calls that are statements at file level count. For each call of `after` the map says whether an earlier `before` call has the same text ("earlier") or not ("unproven"). |
| `correlation.argument` | index, up to 12, required | The argument with the text |
| `chain` | 1–12 words | The next method of the chain, when it is one of these |
| `enclosing.method`, `enclosing.argument`, `enclosing.read` | word, index up to 12, word; all required | Whether a call of `read` stands inside the function passed to `method` |
| `implementation` | word | For `class X extends f(…)`: whether the class has this method |
| `link.role` | `provide` or `read`, required | Connects places that register a value (`provide`) with places that ask for it (`read`). Both selectors need the same `feature`. |
| `link.argument` | index, up to 32, required | The argument with the value |
| `link.list` | `true` | The argument is a list of values |
| `link.field` | word | The value is this field of the argument or of each list item |
| `link.channel.argument` | index, up to 32, required | A second value that must match too, for example a connection name |
| `link.channel.fallback` | word | The channel when that argument is not set |

A `read` place gets the status "candidate" (a matching `provide` exists), "unmatched" or "unknown".

Used by: `@nestjs/microservices` (`correlation`), `@nestjs/core` (`chain`, `enclosing`), `@nestjs/passport` (`implementation`), `@nestjs/typeorm` (`link`).

```json
{
  "selectors": [
    {
      "feature": "topic",
      "kind": "instance",
      "from": "demo-lib",
      "names": ["Broker"],
      "members": ["subscribe", "send"],
      "correlation": { "before": "subscribe", "after": "send", "argument": 0 },
      "chain": ["then", "pipe"]
    },
    {
      "feature": "context",
      "kind": "instance",
      "from": "demo-lib",
      "names": ["Context"],
      "members": ["run", "current"],
      "enclosing": { "method": "run", "argument": 1, "read": "current" }
    },
    {
      "feature": "strategy",
      "kind": "call",
      "from": "demo-lib",
      "names": ["Strategy"],
      "implementation": "validate"
    },
    {
      "feature": "model",
      "kind": "call",
      "from": "demo-lib",
      "names": ["Models.register"],
      "link": {
        "role": "provide",
        "argument": 0,
        "list": true,
        "field": "name",
        "channel": { "argument": 1, "fallback": "default" }
      }
    }
  ]
}
```

## `metadataDecorators`

Class decorators that only store data. A class that has only these decorators can still be checked by [items](#items-a-list-of-handlers). Every other decorator could change the class, so there the result is `unknown`.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `from` | word | yes | The module |
| `names` | 1–64 words | yes | The decorators |

Used by: `@nestjs/core`.

```json
{
  "metadataDecorators": { "from": "demo-lib", "names": ["Injectable", "Controller"] }
}
```

## `participants`

Follows the modules of a started application and checks the classes that carry a marker decorator. The engine starts at the start call (`entry` + `methods`), reads the module decorators and collects all registered classes. Nothing is executed.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `entry` | origin | yes | The object with the start methods, for example `NestFactory` |
| `methods` | list of words, at least one | yes | The start methods, for example `create`. The first argument is the root module. |
| `decorator` | origin | yes | The module decorator |
| `imports`, `members` | word | yes | Its fields with imported modules and with registered classes |
| `handlers` | word | no | Its field with the classes that handle requests |
| `transport` | `{ field, enum, markers }`: word, origin, list of origins | no | Observation: the transport option of the start call for each marked method. Needs `handlers`. |
| `dynamic` | object | no | How to read modules that a function returns |
| `dynamic.target` | word | yes | The field of the returned object that names the module class |
| `dynamic.await`, `dynamic.inline` | true or false | yes | `await`: a promise in the list is followed. `inline`: the start call may get an object with the module fields instead of a class. |
| `dynamic.exclude` | up to 8 words | yes | An object with one of these keys is not accepted for `inline` |
| `activation` | object | no | Contracts run only when the application really starts |
| `activation.automatic` | up to 12 words | yes | Start methods that start it at once |
| `activation.calls` | 1–12 words | yes | Methods of the application that start it, for example `listen` |
| `activation.skipOption` | word | no | An option of the start call that prevents the start |
| `contracts` | 1–32 contracts | yes | See below |

Every contract has `kind`, `marker` (origin of the decorator on the class or method) and `rule`.

| `kind` | Extra keys | Violation when |
| --- | --- | --- |
| `handlerOnly` | none, needs `handlers` | A marked method is in a class that is registered in `members` and not in `handlers` |
| `filterResult` | `binding`, `contract` (origins), `member` (word), needs `handlers` | A filter that `binding` adds to a marked method has a `member` method that returns nothing or a plain value. `contract` is the interface that the filter implements. |
| `nativeConflict` | `binding`, `interceptor` (origins), `parameters` (list of origins), `passthrough` (word), needs `handlers` | The method uses the interceptor and also takes the native response with one of the `parameters`, without the option `passthrough` |
| `numericOptions` | `activate`, `binding`, `guard`, `owner` (origins), `routes` (list of origins), `key`, `fallback`, `conditional` (words), `fields` (list of words), needs `handlers` | On a route that the guard protects, one of `fields` is a boolean or a text that is not a number. The engine reads the options of the method, then of the class, then of the module. `key` names the option set, `fallback` is its default name. When the option `conditional` is set, the result is `unknown`. A value that is not set passes. |
| `integerArgument` | `argument` (index, up to 12) | The argument of the marker is a text, a boolean or a number that is not whole. A missing argument, `null`, an object or a list passes. |
| `uniqueName` | `activate`, `participant` (origins), `option` (word), `argument` (index, up to 12), `field` (word, optional), `allowEmptyName` (`true`, optional) | Two marked methods of one application use the same name. `activate` is the module that reads the markers. With `option`: `false` in its options, or without the module, the result is `inapplicable`. `participant` is the only class decorator that the classes may have. An empty name counts only with `allowEmptyName`. |
| `extends` | `base` (origin) | The marked class does not extend the base class |
| `instanceMethod` | `method` (word) | The marked class has no such method |

Results for all kinds: `pass` when the class is in the application and correct. `unknown` when the engine cannot decide. For `extends`, `instanceMethod` and `integerArgument` this depends only on the class: an unknown base class, a second decorator, a constructor or a decorated member. For the other kinds it depends also on the module tree, for example a dynamic import list. `inapplicable` when the needed binding is missing or the contract is switched off. A class that no started application contains gives no result.

Used by: `@nestjs/bullmq` (`extends`), `@nestjs/cqrs` (`instanceMethod`), `@nestjs/schedule` (`uniqueName`), `@nestjs/microservices` (`handlerOnly`, `filterResult`, `transport`), `@nestjs/cache-manager` (`nativeConflict`), `@nestjs/throttler` (`numericOptions`), `@nestjs/websockets` (`integerArgument`).

```json
{
  "participants": {
    "entry": { "from": "demo-lib", "name": "Factory" },
    "methods": ["create"],
    "decorator": { "from": "demo-lib", "name": "Module" },
    "imports": "imports",
    "members": "providers",
    "dynamic": {
      "target": "module",
      "await": true,
      "inline": true,
      "exclude": ["forwardRef"]
    },
    "activation": { "automatic": [], "calls": ["listen"], "skipOption": "preview" },
    "contracts": [
      {
        "kind": "extends",
        "marker": { "from": "demo-lib", "name": "Worker" },
        "base": { "from": "demo-lib", "name": "WorkerHost" },
        "rule": {
          "id": "DEMO-WORKER-001",
          "source": "https://example.com/demo/v1.0.0/src/worker.js#L10",
          "fix": "Extend WorkerHost."
        }
      }
    ]
  }
}
```

## `scope`

Checks dependency injection: which class can see which registered token. The engine starts at each start call that surely runs, reads all modules and resolves every requested token. An application that may not start gives no result.

### Modules and registrations

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `decorator`, `global`, `entry` | origin | yes | The module decorator, the decorator of a global module, the object with the start methods |
| `methods` | list of words, at least one | yes | The start methods |
| `imports`, `exports`, `members`, `handlers` | word | yes | The module fields: imported modules, exports, registered providers, request handlers |
| `registration.key` | word | yes | The field with the token, for example `provide` |
| `registration.implementation`, `registration.value`, `registration.factory`, `registration.alias` | word | yes | The fields for the four ways to register: class, value, factory, other token |
| `registration.priority` | the four words `implementation`, `value`, `factory`, `alias` in any order | yes | Which way wins when several fields are set |
| `dynamic` | `{ target, global }`, words | no | Fields of a module object that a function returns: the module class and the global flag |
| `deferred` | origin | no | Function that wraps a later reference, for example `forwardRef` |
| `awaitImports` | true or false | no | A promise in the import list is awaited |
| `registerModuleClass` | true or false | no | A module class can be injected in its own module |
| `inheritModuleMetadata` | true or false | no | A module class inherits the fields of its base class |
| `inheritance` | `{ methods, properties, parameters }`, each true or false | no | Which decorators of a base class count |
| `participantMethods` | 1–32 words | no | Observation: start and stop methods of registered classes |
| `routes` | `{ owner, methods }`: origin, list of origins | no | The controller decorator and the route decorators |

### Lookups

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `lookup.decorator`, `lookup.optional` | origin | yes | The decorator with an explicit token, and the decorator of an optional dependency |
| `lookup.parameterTypes` | true or false | yes | A constructor parameter without a decorator asks for its class type. Without `emitDecoratorMetadata` in `tsconfig.json` such a parameter is `unknown`. |
| `lookup.constructs` | object | no | The framework creates classes with these decorators and passes an instance of the parameter's class. `instance` selectors of **every** pack then check such parameters, see below. |
| `lookup.constructs.from`, `lookup.constructs.names` | word, 1–16 words | yes | The package and the names of the class decorators |
| `lookup.constructs.replacementOption` | word | no | A start option that can replace every instance: `unknown` when it is set or cannot be read |
| `lookup.classDependencies` | origin | no | A class decorator that lists the tokens |
| `lookup.multiTokens` | up to 32 origins | no | Tokens that may be registered many times |
| `lookup.firstImportMatch` | true or false | no | With several visible registrations the first import wins. Without it the result is `unknown`. |
| `lookup.aliasDependencies` | true or false | no | The target of an alias must exist too |
| `lookup.implicitKeys` | list of words | yes | Tokens that the framework provides itself |
| `lookup.missing` | rule | yes | A needed token has no visible registration |
| `lookup.self` | rule | yes | A provider asks for its own token |

`lookup.constructs` counts only with a release that the pack lists. The parameter must name one imported class as its type, not an `import type`, an alias or a union. A field that the constructor sets once to the parameter counts too. The result is `unknown` instead of a violation when:

- the parameter is optional or has a default value or its own decorator, or the field is written again;
- the class is abstract, has a decorator that is not in `constructs` or `metadataDecorators`, is extended, or is created or handed to a function by the project;
- a registration (`registration.key`) names the class, or a token or list (`members`) cannot be read;
- `imports` contains a module of another workspace package or of a path that cannot be resolved;
- the project tests the object, or changes it, its class or a member with the same name;
- the project names the member outside a call: as a string, as a key of an object literal or as a value (`"find" in em`, `{ find() {} }`, `!!em.find`);
- a function creates an object from a class parameter with arguments (`new C(x)`);
- the class is in a test file, a file has a syntax error, or `emitDecoratorMetadata` is `false`.

Test files import the package of a `compiled` selector or call one of its `callbacks` at the top. Their replacements do not count for the application. A replacement inside an imported package is not visible.

Used by: `@nestjs/core`.

### Module rules

| Key | Type and limits | Violation when |
| --- | --- | --- |
| `inline` | `{ exclude, rule }`: up to 12 words | The start call gets an object instead of a class, and the object has a key that is not a module field. An object with a key from `exclude` is not checked. |
| `prohibited` (required, up to 50) | `{ decorator, rule }`: origin | A class with this decorator is in the import list |
| `entries` (up to 24) | `{ field, reject, rule }`: word, `undefined` or `null` | The list `field` contains this value |
| `bindingRule` | rule | A registration has a token but none of the four ways |
| `exportRule` | rule | A module exports a text token that it does not register. Other tokens are not checked. |
| `factoryInputs` | `{ list, key, optional, invalid }`: words and a rule | A token in the input list of a factory is `null` or missing (`invalid`). `key` and `optional` are the fields of an input object. |
| `factoryCycles` | `{ lifetime, sizes }`: word, 1–11 items `{ size, rule }` with `size` 2–12 | Factories of one module need each other in a ring of exactly this size. Only factories with one text token as input count. A factory with the field `lifetime` does not count. |

### Lifetimes

| Key | Type and limits | Violation when |
| --- | --- | --- |
| `access` | `{ method, decorator, field, enum, forbidden }`. `forbidden`: 1–12 items `{ member, rule }` | `app.get(Token)` (`method`) asks for a class whose decorator has a forbidden lifetime. `field` is the lifetime field and `enum` the origin of its values. |
| `sharedBindings` (1–16, needs `access`) | object | A global handler that is registered for `token` is wrong |
| `sharedBindings[].token`, `sharedBindings[].member` | origin, word | The token, and the method that the handler needs |
| `sharedBindings[].lifetime`, `sharedBindings[].static`, `sharedBindings[].request` | words | The lifetime field, its shared value and its request value |
| `sharedBindings[].inherit` | up to 2 of `implementation`, `alias` | The ways to register that take the lifetime of the class |
| `sharedBindings[].valueRule` | rule | The value is a class (not an object) without this static method. Other values are not checked. |
| `sharedBindings[].factoryRule` | rule | A factory without inputs returns something without this method |
| `sharedBindings[].lifetimeRule` | rule | A shared handler (class, alias, or factory with inputs) needs, directly or through others, something with the request lifetime |

### Calls on the application

`applicationCalls` has up to 16 items.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `methods` | 1–12 words | yes | Methods of the application or of the service |
| `service.lookup`, `service.token` | word, origin | yes (inside `service`) | The object comes from `app.get(Token)` |
| `service.providedBy` | origin | no | The module that must be imported |
| `service.replacementOption` | word | no | A start option that can replace the service: `unknown` when it is set |
| `argument.kind` | `optionalList`, `filter` or `loader` | yes | What the first argument must be |
| `argument.map` | word | for `optionalList` | `pass`: not set, `null`, or a list of simple values. Violation: a list with `null`, another simple value, or an object without this method. A list with objects is `unknown`. |
| `argument.bypass`, `argument.list`, `argument.method` | words | for `filter` | Violation: `null` or a simple value, or an object whose field `list` is not a list and has no `method`. With the field `bypass` it passes. |
| `argument.module` | word | for `loader` | `pass`: a function that returns a class, or an object whose field `module` is a class. Violation: not a function, or it returns a simple value. Everything else is `unknown`. |
| `rule` | rule | yes | |

### HTTP routes

`handlerChecks` checks the classes in `handlers`:

| Key | Type | Effect |
| --- | --- | --- |
| `handlerChecks.entries` | list of words, at least one | Only for these start methods |
| `handlerChecks.required` | rule | Violation: the class has no controller decorator (`routes.owner`) |
| `handlerChecks.hostField`, `handlerChecks.hostRule` | word, rule | Violation: an entry of the host list in the controller options is not a text |
| `handlerChecks.builder` | `{ method, receiver, apply, finish, rule }`: words, origin, rule | Violation: in `method`, a value passed to `apply` is not a function or class. Only a statement `x.apply(…).finish(…)` on the parameter with the type `receiver` is read. |

`http` checks the order of the start calls and the routes. It needs `routes` and `handlerChecks`. All keys are required, except `neutral` and `responders`.

| Keys | Type | Meaning |
| --- | --- | --- |
| `adapterMarker` | word | A method that an object must have to be an HTTP adapter |
| `cookies`, `secret` | word | The start option for cookies, and its key for the secret |
| `start`, `once` | lists of words, at least one | Methods that start the server, and methods that must be called once and before the start |
| `prefix`, `versioning` | word | Methods that set the path prefix and the versioning |
| `type`, `enum`, `uri` | word, origin, word | The versioning type option, its enum and the member for versions in the path |
| `versionPrefix`, `defaultPrefix`, `defaultVersion` | word | The option for the version prefix, its default text, and the option for the default version |
| `version`, `path` | word | Controller options for version and path |
| `neutral`, `override` | origin | The value "no version", and the method decorator for the version |
| `policy`, `duplicate`, `shadow`, `strategy`, `declaration`, `reject` | word | The start option for route conflicts, its two parts, the option and value for the order of declaration, and the value that rejects a conflict |
| `param`, `responses`, `passthrough`, `stream` | origin, list of origins, word, origin | The path parameter decorator, the native response decorators, their option that keeps the normal response, and the stream decorator |
| `interceptors`, `interceptorToken` | word, origin | The method and the token that add global interceptors |
| `responders` | `{ methods, tokens }`: 1–8 words, 1–8 origins | Other methods and tokens whose handlers may answer first |

| Rule | Violation when |
| --- | --- |
| `secretRule` | The cookie secret, or one entry of a list of secrets, is not usable: an empty text, a number, a boolean or `null`, or the list is empty |
| `lateRule` | A `once` method without arguments is called after the start |
| `repeatRule` | A `once` method without arguments is called twice before the start |
| `conflictRule` | Two methods of one class have the same verb and fixed path, and the policy rejects duplicates |
| `shadowRule` | An earlier route with a parameter hides a later fixed route, and the policy rejects this |
| `responseRule` | A method takes the native response but never uses it, so the request never ends |
| `streamRule` | A stream method returns nothing |

### Results of `scope`

| Rule | pass | violation | unknown | inapplicable |
| --- | --- | --- | --- | --- |
| `lookup.missing` | A visible registration exists, or the dependency is optional | All modules can be read and none registers the token | A module cannot be read, a token has several matches, or the token is implicit | The input token itself is invalid |
| `lookup.self` | Another token | The same token and its own registration | The reference is deferred, or a module cannot be read | |
| `prohibited`, `entries`, `inline` | The entry is correct | See above | The entry cannot be read | An entry that the rule does not cover |
| `access`, `applicationCalls` | The call is correct | See above | The object, the token or the option cannot be read | |
| `sharedBindings` | The handler is correct | See above | The registration or a needed lifetime cannot be read | The rules that do not fit the way of registration. All three when the handler itself has another lifetime than `static`. |
| `http` rules | The order or route is correct | See above | A call, path or policy cannot be read, or another handler may answer first | The call has arguments, or the policy is not set |

Used by: `@nestjs/core`.

```json
{
  "scope": {
    "entry": { "from": "demo-lib", "name": "Factory" },
    "methods": ["create"],
    "decorator": { "from": "demo-lib", "name": "Module" },
    "global": { "from": "demo-lib", "name": "Global" },
    "imports": "imports",
    "exports": "exports",
    "members": "providers",
    "handlers": "controllers",
    "dynamic": { "target": "module", "global": "global" },
    "deferred": { "from": "demo-lib", "name": "forwardRef" },
    "registration": {
      "key": "provide",
      "implementation": "useClass",
      "value": "useValue",
      "factory": "useFactory",
      "alias": "useExisting",
      "priority": ["implementation", "value", "factory", "alias"]
    },
    "lookup": {
      "decorator": { "from": "demo-lib", "name": "Inject" },
      "optional": { "from": "demo-lib", "name": "Optional" },
      "parameterTypes": true,
      "implicitKeys": [],
      "missing": {
        "id": "DEMO-DI-001",
        "source": "https://example.com/demo/v1.0.0/src/injector.js#L10",
        "fix": "Register the token or import a module that exports it."
      },
      "self": {
        "id": "DEMO-DI-002",
        "source": "https://example.com/demo/v1.0.0/src/injector.js#L20",
        "fix": "Remove the dependency on itself."
      }
    },
    "prohibited": [
      {
        "decorator": { "from": "demo-lib", "name": "Injectable" },
        "rule": {
          "id": "DEMO-DI-003",
          "source": "https://example.com/demo/v1.0.0/src/scanner.js#L10",
          "fix": "Move the class to providers."
        }
      }
    ]
  }
}
```

## `files`

Rules about files and folders: which file has which role, what it exports, and settings of a configuration file. The roles come from `trees`; most other keys need them.

### `trees`: from path to role

1–16 trees. For each tree, only the first existing folder of `roots` is used.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `roots` | list of words, at least one | yes | Start folders, for example `["app", "src/app"]`. `.` is the project folder. |
| `roles` | record: file name without extension → role | yes | For example `{ "page": "page" }` |
| `numbered` | list of roles, at least one | no | The file name of these roles may end with one digit, for example `icon2` for `icon` |
| `subtrees` | record: first folder → role | no | Every file in this folder gets this role. Wins over `roles`. |
| `fallback` | word | no | Role of all other files. Without it they have no role. |
| `extensions` | list of extensions, at least one | no | Default: `ownership.extensions` |
| `extensionSetting` | word | no | Only with `pluginLayout`: the plugin option that selects some of `extensions`. An empty list switches the tree off. |
| `rootOnly` | true or false | no | Ignore files in sub-folders |
| `hidden` | word | no | Ignore folders that start with this text |
| `support` | `{ page, roles, rootStems, rootNeedsPage }` | no | A file with one of `roles` counts only when a file with the role `page` is in its folder or below it. Otherwise it has no role: it can be a helper with the same name. In the root it always counts. The `branches.fallback` file of a slot also counts for a page next to the slot. `rootStems` (optional) lists file names that count only in the root. `rootNeedsPage` (optional) lists exact releases in which the root files count only when the tree has a page. |
| `fileSegment` | `{ index }`, word | no | The file name is also a part of the path, except the name `index` |
| `group` | two words, start and end | no | A folder such as `(shop)` is not a part of the public path |
| `slot` | word | no | Start of a named slot folder, for example `@` |
| `params` | two words, start and end | no | A path parameter such as `[id]`. The marks twice mean an optional parameter. |
| `catchAll` | word | no | Start of a parameter that takes the rest of the path, for example `...` |
| `matcher` | word | no | Mark between a parameter and its matcher, as in `[id=number]` |
| `markers` | list of words | no | Start texts of folders that change the position in the path, for example `(..)` |

Three keys add rules about paths. Each has its own rules inside.

| Key | Rule keys | Violation when | Otherwise |
| --- | --- | --- | --- |
| `constraints` (with `roles`: list of roles) | `terminal` | A catch-all parameter is not the last part of the path | `pass` |
| | `unique` | A path uses the same parameter name twice | `pass` |
| | `consistent` | Two files in the same folder position use different parameter names | `pass` |
| `branches` (with `page`, `layout`, `fallback`: roles, and `reserved`: a slot name that is not checked). Needs `group` and `slot`. | `groupRule` | Two pages have the same public path, because only their groups differ. Five forms fail only in some releases and are reported only when `builds` lists them, see below. | `pass` |
| | `slotRule` | A slot next to a `layout` does not cover a sibling page and has no `fallback` file | `unknown` when the slot contains a path that cannot be compared, otherwise `pass` |
| `traversal` (with `roles`, and `levels`: record marker → 0–16) | `rule` | A marker goes up more folders than the path has | `pass`. Without a marker there is no result. |

`branches.builds` lists path conflicts that only some releases and build modes reject. Without it, `groupRule` does not report these forms.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `tokens` | 1–8 words | yes | The build command, for example `["demo", "build"]`. The engine looks for it in the `scripts` of `package.json`. |
| `flags` | 1–12 words | yes | The flags of that command that choose another build mode |
| `failures` | 1–32 objects | yes | Each names one combination that fails |
| `failures[].version` | exact version | yes | The installed release. Other releases are not reported. |
| `failures[].mode` | `default` or one of `flags` | yes | `default` also stands for a project without a build script |
| `failures[].conflict` | `nested`, `rest`, `names`, `restNames` or `optional` | yes | The form of the conflict, see the next table |

| `conflict` | Meaning |
| --- | --- |
| `nested` | One of the two pages is in a group below the folder of the other page |
| `rest` | Both paths have the same parameter that takes the rest of the path |
| `names` | The paths differ only in the name of a parameter, such as `[id]` and `[slug]` |
| `restNames` | The paths take the rest of the path and differ only in parameter names, such as `[...path]` and `[...slug]` |
| `optional` | A parameter for the optional rest of the path, such as `docs/[[...slug]]`, beside a page of its parent folder `docs`, with or without groups |

For example `{ "tokens": ["demo", "build"], "flags": ["--other"], "failures": [{ "version": "1.0.0", "mode": "--other", "conflict": "nested" }] }`.

Used by: `next` (all three), `@sveltejs/kit` (`matcher`, `extensionSetting`).

### Configuration file

These keys only say how to read the configuration file.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `configs` | list of words | no | Names of the configuration file. When more than one exists, nothing is read (gap). Without `ownership` this list is needed. |
| `configFactory` | `true` or `unusedParameters` | no | The configuration may be a function. `true`: a function without parameters. `unusedParameters`: parameters are allowed when the function does not use them. |
| `configWrappers` | list of objects | no | Functions around the configuration, for example `withPlugin(config)` |
| `configWrappers[].package`, `configWrappers[].version` | words | yes | The package and its exact version |
| `configWrappers[].factory` | origin | yes | The function |
| `configWrappers[].curried` | true or false | no | `withPlugin(options)(config)` |
| `configWrappers[].argument` | index, =0 | no | Position of the configuration |
| `configWrappers[].modifies` | list of words | yes | Settings that the wrapper can change. They are read as unknown. |
| `configWrappers[].source` | https URL | yes | Evidence |
| `pluginLayout` | object | no | The folders come from the options of a plugin in the configuration |
| `pluginLayout.unsupported` | list of words | yes | When one of these files exists, nothing is read (gap) |
| `pluginLayout.wrapper`, `pluginLayout.plugin` | origin | yes | The function around the configuration, and the plugin |
| `pluginLayout.list` | word | yes | The setting with the plugin list. The list must contain only this plugin. |
| `pluginLayout.root` | word | yes | When this setting is set, nothing is read (gap) |
| `pluginLayout.paths` | word | yes | The plugin option with the folders |
| `pluginLayout.folder` | word | yes | Inside `paths`: the key of the route folder. It becomes the root of all trees. |
| `pluginLayout.base`, `pluginLayout.baseDefault`, `pluginLayout.nested` | words | yes | Used when `folder` is not set: the key of the base folder, its default, and the folder below it |
| `pluginLayout.reject` | list of words | yes | When the plugin has one of these options, nothing is read (gap) |
| `pathExtensions` | up to 8 extensions | no | More file extensions that count as a path in the text of a command |

### `entryContracts`

Up to 32 rules about the exports of a file with a role.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `roles` | list of words, at least one | yes | The files |
| `beside` | list of words, at least one | no | Check only when one of these folders exists next to the files of the tree |
| `when` | `{ field, equals }`: word, and word or true/false | only `excludeRole` | Check only when this setting has this value. `component` and `optionalCallable` ignore it. |
| `kind` | see below | yes | |
| `rule` | rule | yes | |

| `kind` | Extra keys | Violation when | Other results |
| --- | --- | --- | --- |
| `requireAny` | `names` (at least one) | None of the names is exported | `unknown` with `export *` from a file that cannot be read |
| `forbid` | `names` (at least one) | One of the names is exported | As above |
| `excludeRole` | none | The file exists | `inapplicable` when the setting does not match |
| `component` | `sibling` (role), `name` | The export `name` is a number (not 0) | `inapplicable` without a file with the role `sibling` in the same folder. `unknown` when the export is not a function. |
| `optionalCallable` | `name`, `roots` (1–12 words), `skipWhen` (`{ field, equals }`), `override` (word) | The export `name` exists and cannot be called | `inapplicable` when the export does not exist, `skipWhen` matches, or the file is not next to the first existing folder of `roots`. `unknown` when the setting `override` is set. |

### `settingContracts`

Up to 32 rules about the configuration file. Each has `rule` and one of these forms:

| Form | Keys | pass | violation | inapplicable |
| --- | --- | --- | --- | --- |
| Forbidden together | `when` (`{ field, equals }`), `fields` (at least one), `reject` (`true` or `truthy`) | Each field is not set or allowed | A field is exactly `true` (`true`) or any true-like value (`truthy`) | `when` does not match |
| Type | `field`, `expect`, `advisoryOnTypeMismatch` (`true`, optional) | See below | See below | Not set or `null` |
| Fixed value | `field`, `truthyEquals` (word) | False-like, or equal to this text | Another true-like value | Not set or `null` |
| No overlap | `field`, `disjointWith` (another field) | The two lists have no shared entry | They share an entry | One is not set or `null` |

| `expect` | pass | violation |
| --- | --- | --- |
| `nonEmptyStringList` | A list with at least one entry, all texts | `[]` or not a list |
| `nonBlankString` | A text that is not empty and not only spaces | Any other known value |
| `pathPrefix` | `""`, or a path such as `/docs` | `/`, no `/` at the start, or a `/` at the end |

`advisoryOnTypeMismatch` makes the finding advisory when the value has the wrong type. The result is always `unknown` when the setting cannot be read, and there is no result without a configuration file.

### Rules about exported functions

| Key | Keys inside | Meaning |
| --- | --- | --- |
| `flows` (1–16) | `kind`, `roles`, `names`, `rule` and the keys below | What exported functions return or call |
| `boundaries` (1–16) | `mode`, `roles`, `directive`, `rule`, and `name` or `names` | A directive that an export needs or must not have |
| `graph` | `roles`, `contracts` (1–16) | Functions in files with a directive, reached by import from these roles |
| `checks` (up to 40) | `roles`, `when`, `requires`, `excludes`, `rule` | The export `when` needs the export `requires`, or cannot stand next to `excludes`. At least one of the two is required. |
| `hooks` | `role`, `names` (at least one), `guard` (`{ path, values }`: 2–6 words and 1–12 words) | Observation: does the function exist. With `guard`: which calls stand behind a test such as `process.env.X === "value"`. |

| Rule | Violation when | Other results |
| --- | --- | --- |
| `flows` `rejectPlainResult`, extra key `constructors` (list of words) | The function returns nothing or a plain value | `pass` for `new` of a listed constructor. `unknown` for a body with several statements that cannot be followed. `inapplicable` when it only throws. |
| `flows` `arrayReturn`, extra key `nonemptyWhen` (word) | On a path with a parameter, the function returns something that is not a list, or an empty list while the setting `nonemptyWhen` is `true` | `unknown` when the value cannot be read or nothing is returned. No result without a parameter in the path. |
| `flows` `excludeCall`, extra keys `target` (origin), `alternatives` (up to 40 origins), `whenExport` (`{ name, equals, unlessSetting }`) | The function always calls `target`, directly or in a local function that it calls | `unknown` when the call depends on a condition or on an alternative. `pass` without such a call. With `whenExport`: `inapplicable` when the export `name` is not `equals`, or when the setting `unlessSetting` is on. |
| `boundaries` `requires` (`name`: one word) | The file exports `name` and has no such directive. For `export … from` the file with the implementation counts. | `inapplicable` when the file itself has the directive or has no such export. `unknown` when the exports cannot be read. |
| `boundaries` `excludes` (`names`: list) | The file has the directive and exports one of `names`. One result for each name. | `pass` when the name is not exported. `inapplicable` without the directive. |
| `graph.contracts[]`: `directive`, `expect`, `enabledBy` (setting, optional), `inline` (true or false: also functions with the directive inside), `exportList` (release range, optional) | `expect: "asyncExports"`: an exported function is not async, or an export is a value. `expect: "asyncFunctions"`: a function is not async. | `inapplicable`: no such directive, not reached, or `enabledBy` is not on. `unknown`: reached only by an `import()` that may not run, or an export that cannot be read. With `asyncExports` also a plain function that parentheses or a type assertion hide, and one that a separate `export { name }` exports, unless the release is in `exportList`. |
| `checks` | `when` is exported, and `requires` is missing or `excludes` is there | `unknown` when the exports cannot be read, otherwise `pass` |

### `views`: components

Reads what a component returns. `name` is the export, `roles` are the files.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `name` | word | yes | The export, for example `default` |
| `roles`, `roots`, `serverRoles` | lists of roles, at least one | yes | The files, the top files that must contain `markup`, and the files that run on the server |
| `exclude` | list of words | yes | Directives that switch `excludeCall` and `conflict` off |
| `markup` | `{ tags, rule }` | no | Violation: a top file returns no such tag |
| `document` | `{ stem, tags, rule }` | no | The same for one file with this name directly in the root folder of the tree |
| `placement` | `{ origin, field, equals, rule }` | no | Violation: a component of `origin` whose property `field` is `equals`, in a file that is not a top file. A top file gives no result. |
| `excludeCall` | `{ origin, imports, defaults, dropped, noReturn, reach, rule }` | no | Violation: the component of a server file calls this function in its own body, also in a branch. A call in another function passes. `imports` (1–64 origins, optional) lists exports that the build refuses by the import alone: a server file that imports one of them by name and uses it as a value, anywhere, is a violation. A use only as a type passes. Through a namespace, `require` or another file, a call in the body of the component is a violation, and so is a call or a base class that the file needs when it loads. Any other such call is `unknown`. `defaults` (1–16 modules, optional) lists modules whose default export is the module itself. `reach` (`{ roles, stop }`, optional) checks more files: the files of these roles and every local module that they import, until a module with one of the directives in `stop`. An `import()` that depends on a condition or stands after a `return` gives `unknown`. So does a file from which nothing is used when its `package.json` has `sideEffects` as `false` or a list, because the bundler may leave it out. A use in a branch whose condition a bundler may know, or after a `return`, does not count there. `dropped` (`{ default, namespace }`, each 1–16 of the refused names, optional) lists functions whose call some bundlers remove when nothing uses the result: such a call through the default import or through a namespace, as a statement of its own or as the returned value, is `unknown`. `noReturn` (1–16 origins, optional) lists functions that never return, such as a redirect: what a component calls or renders after such a call, directly or in a local function, is `unknown`. A listed name of `imports` stays a violation there. |
| `conflict` | `{ callee, argument, field, equals, positive, rule }`: word, index up to 16, words, path of 1–8 words | no | Violation: a call has `field` equal to `equals` and at the path `positive` a number above 0 |
| `boundary` | `{ origin, field }` | no | Observation: this component has the property `field` |

The result is `unknown` when the returned value cannot be read, `inapplicable` when the export does not exist, and `pass` otherwise.

### Observations from files and settings

| Key | Keys inside | Observation |
| --- | --- | --- |
| `fields` | up to 32 words | These settings of the configuration file |
| `directives` | up to 20 words | The directives of each file |
| `defaults` (up to 12) | `roles`, `exclude` (lists, at least one), `feature` | A file without one of these directives and with a default export has the feature |
| `objects` (up to 12) | `field`, `keys` (at least one), `feature` | These keys of an object setting |
| `labels` (up to 20) | `field`, `equals`, `feature` | The setting has this value |

`collections` (1–32) checks a setting that is a function or a list, such as a list of redirects:

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `field`, `feature` | words | yes | The setting, and the name of the observation |
| `phases` | 1–8 words | no | The rows can also stand in an object with these keys |
| `requirements` | 1–12 items with `field` and `expect` | yes | What each row needs |
| `rule` | rule | yes | |

| `expect` | Extra keys | A row is wrong when |
| --- | --- | --- |
| `text` | `prefixes` (at least one, optional) | The field is not a text, or has none of the prefixes |
| `nonemptyList` | `strings` (at least one) | The field is not a list, is empty, or an entry has no text in one of these keys |
| `oneOf` | `values` (numbers, at least one), `fallbackBoolean` (word) | The field is not one of the numbers, and the field `fallbackBoolean` is not `true` or `false` |

One wrong row is a violation. A row that cannot be read is `unknown`.

Used by: `next`.

```json
{
  "ownership": {
    "roots": ["app"],
    "extensions": ["tsx", "ts"],
    "configs": ["demo.config.ts"],
    "field": "pageExtensions",
    "ignorePrefix": "_",
    "primary": "page",
    "exclusive": "route",
    "rule": {
      "id": "DEMO-OWNER-001",
      "source": "https://example.com/demo/v1.0.0/src/routes.js#L10",
      "fix": "Keep one of the two files."
    }
  },
  "files": {
    "trees": [
      {
        "roots": ["app"],
        "roles": { "page": "page", "error": "error" },
        "params": ["[", "]"],
        "catchAll": "...",
        "constraints": {
          "roles": ["page"],
          "terminal": {
            "id": "DEMO-PATH-001",
            "source": "https://example.com/demo/v1.0.0/src/routes.js#L20",
            "fix": "Move the catch-all part to the end."
          },
          "unique": {
            "id": "DEMO-PATH-002",
            "source": "https://example.com/demo/v1.0.0/src/routes.js#L30",
            "fix": "Rename the parameter."
          },
          "consistent": {
            "id": "DEMO-PATH-003",
            "source": "https://example.com/demo/v1.0.0/src/routes.js#L40",
            "fix": "Use one parameter name."
          }
        }
      }
    ],
    "fields": ["basePath"],
    "directives": ["use client"],
    "entryContracts": [
      {
        "roles": ["page"],
        "kind": "requireAny",
        "names": ["default"],
        "rule": {
          "id": "DEMO-PAGE-001",
          "source": "https://example.com/demo/v1.0.0/src/page.js#L10",
          "fix": "Export a default component."
        }
      }
    ],
    "settingContracts": [
      {
        "field": "basePath",
        "expect": "pathPrefix",
        "rule": {
          "id": "DEMO-CONFIG-001",
          "source": "https://example.com/demo/v1.0.0/src/config.js#L10",
          "fix": "Start with / and do not end with /."
        }
      }
    ],
    "boundaries": [
      {
        "mode": "requires",
        "roles": ["error"],
        "name": "default",
        "directive": "use client",
        "rule": {
          "id": "DEMO-ERROR-001",
          "source": "https://example.com/demo/v1.0.0/src/error.js#L10",
          "fix": "Add the directive at the start of the file."
        }
      }
    ]
  }
}
```

## `ownership`

Two files that want the same place, such as a page and a route in one folder.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `roots` | list of words, at least one | yes | The first existing folder is used |
| `extensions` | list of words, at least one | yes | The extensions of source files |
| `configs` | list of words | yes | Names of the configuration file. When more than one exists, nothing is read (gap). |
| `unsupportedConfigs` | list of words | no | Configuration file names that the engine cannot read. When only such a file exists: gap. |
| `field` | word | yes | Setting that replaces `extensions` |
| `ignorePrefix` | word | yes | Ignore folders that start with this text |
| `primary`, `exclusive` | words | yes | The two file names without extension |
| `rule` | rule | yes | |

| Folder contains | Result |
| --- | --- |
| Only one of the two names | `pass` |
| Both names | `violation` |
| One name twice with different extensions | `unknown` |
| The configuration cannot be read | no result, only a gap |

Used by: `next`. For an example see [files](#files).

## `options`

Observation only: the options of a call to a global function, for example in a build script. The name must not be declared or imported in the file.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `callee` | word | yes | Name of the global function |
| `argument` | index | yes | The argument |
| `fields` | up to 20 paths, each a list of words | yes | The fields to record |
| `source` | URL | yes | Evidence |

Used by: `next`.

```json
{
  "options": {
    "callee": "demoBuild",
    "argument": 0,
    "fields": [["cache"], ["output", "dir"]],
    "source": "https://example.com/demo/v1.0.0/docs/build.md"
  }
}
```

## `features`

1–16 items. A module registers a value (for example a repository), and a class asks for it. The value must be registered in the module of the class or be exported by an imported module.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `container` | origin | yes | The module decorator |
| `global`, `deferred` | origin | no | The decorator of a global module, and the function around a later reference |
| `imports`, `exports` | words | yes | The module fields |
| `memberLists` | 1–8 words | yes | The module fields with classes |
| `register.call` | origin | yes | The call that registers, for example `DbModule.forFeature` |
| `register.module` | origin | no | The module of that call. Without it the engine does not see that a module exports it again (`exports: [DbModule]`) and reports a violation. |
| `register.argument` | index, up to 8 | yes | The argument with the values |
| `register.rest` | true or false | no | Every argument from `argument` on is an entry: `register(a, b)` |
| `register.list` | true or false | no | The argument is a list |
| `register.entitiesField` | word | no | The list is in this field of the argument |
| `register.field` | word | no | The value is in this field of each item |
| `register.channel` | `{ argument?, field?, fallback }` | no | A second value that must match, for example a connection name |
| `inject.decorator`, `inject.argument` | origin, index up to 8 | yes | The parameter decorator that asks for the value |
| `inject.channel` | `{ argument, fallback }` | no | Where its second value is |
| `rule` | rule | yes | |

| Case | Result |
| --- | --- |
| Every module of the class can see the value | `pass` |
| A module can be read completely and cannot see the value | `violation` |
| A value, a list or an import cannot be read; the parameter has a second decorator; the module may register its own token | `unknown` |
| The class is in no module | `inapplicable` |

Used by: `@nestjs/typeorm`, `@nestjs/mongoose`, `@nestjs/sequelize`, `@mikro-orm/nestjs`.

```json
{
  "features": [
    {
      "container": { "from": "demo-lib", "name": "Module" },
      "imports": "imports",
      "exports": "exports",
      "memberLists": ["providers", "controllers"],
      "register": {
        "call": { "from": "demo-lib", "name": "DbModule.forFeature" },
        "module": { "from": "demo-lib", "name": "DbModule" },
        "argument": 0,
        "list": true,
        "channel": { "argument": 1, "fallback": "default" }
      },
      "inject": {
        "decorator": { "from": "demo-lib", "name": "InjectRepository" },
        "argument": 0,
        "channel": { "argument": 1, "fallback": "default" }
      },
      "rule": {
        "id": "DEMO-REPO-001",
        "source": "https://example.com/demo/v1.0.0/src/module.js#L10",
        "fix": "Register the entity in this module."
      }
    }
  ]
}
```

## `composition`

The order of steps that run before a handler, such as middleware, and which endpoints they cover. A project policy file can use the same keys.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `stages` | 1–128 items | yes | Gives a name (`tag`) to steps |
| `bindings` | 1–16 items | yes | How steps and endpoints are written in the code |
| `checks` | 1–64 items | yes | The rules |
| `layerOrder` | up to 16 words | no | Order of the layers. Without it the code order counts. |

A stage has `tag` (text up to 256) and at least one way to find it:

| Key | Type and limits | Finds |
| --- | --- | --- |
| `origins` | up to 32 `{ from, name }` | An import |
| `names` | up to 64 texts | A variable or function with this name |
| `namePattern` | word, a regular expression | A name that matches |
| `decorators` | up to 32 `{ from?, name }` | A decorator |

### Bindings

`kind: "callSequence"` reads calls such as `app.use(a)` and `app.get("/x", b, handler)`. Every list has up to 32 items, except `standaloneCalls` and `mountMethods` with up to 16. An index is a number from 0 to 8.

| Key | Keys inside | Effect |
| --- | --- | --- |
| `factories` | `from`, `name` | Only objects from these functions. Without it every object with these methods is used. |
| `stageMethods` | `name`, `layer` (default "middleware"), `argStart` (index of the first step), `pathPrefixArg` (index of a path), `hookArg` (`{ index, values }`, 1–32 values) | A method that adds steps. With `hookArg` the call counts only when this argument is one of `values`, and the value is the layer. |
| `standaloneCalls` | `from` (optional), `name`, `layer` (default "stage") | A function that gets all steps: `sequence(a, b)` |
| `endpointMethods` | `name`, `method` (default: the name), `pathArg`, `handlerPosition` (`last`, the default, or `none`), `optionsArg`, `optionsStageFields` (up to 16) | A method that adds an endpoint. With `last` the last argument is the handler and not a step. `optionsStageFields` are fields of the options object that hold steps. |
| `mountMethods` | `name`, `pathArg` | A method that puts one object under a path of another |

`kind: "decorator"` reads classes. A decorator item is `{ from?, name }`.

| Key | Keys inside | Effect |
| --- | --- | --- |
| `endpoints` (1–32, required) | decorator item | Decorators of endpoint methods |
| `containers` (up to 16) | decorator item | Decorators of classes with endpoints. Without it every class is used. |
| `stageDecorators` (up to 32, default empty) | decorator item, `layer` (default "decorator") | A decorator with the steps as arguments |
| `markerDecorators` (up to 32) | decorator item, `tag`, `layer` (default "marker") | A decorator that is itself a step |
| `globalCalls` (up to 16) | `method`, `layer` (default "global") | A method that adds steps for all endpoints |
| `globalTokens` (up to 16) | decorator item, `layer` (default "global") | A token that registers a step for all endpoints |

### Checks

| `kind` | Keys | Violation when |
| --- | --- | --- |
| `sequence` | `before`, `after` (tags), `scope` (`all`, the default, `endpoints` or `pipelines`), `rule` | The step `after` runs before the step `before` |
| `coverage` | `required` (1–16 tags, one of them is enough), `exempt` (up to 16 tags), `excludePaths` (up to 64 words, the path and everything below it), `methods` (up to 16 words), `rule` | An endpoint has neither a required nor an exempt step |

| Check | pass | unknown | inapplicable |
| --- | --- | --- | --- |
| `sequence` | The order is correct | never | One of the two steps is missing, or the pair was already checked for another endpoint |
| `coverage` | A required or an exempt step runs for the endpoint | No such step was found, and a list of steps cannot be read | The path is in `excludePaths`, or the method is not in `methods` |

A step counts for an endpoint only when it is added before the endpoint.

```json
{
  "composition": {
    "stages": [
      { "tag": "auth", "names": ["requireAuth"] },
      { "tag": "limit", "origins": [{ "from": "demo-lib", "name": "rateLimit" }] },
      { "tag": "public", "decorators": [{ "name": "Public" }] }
    ],
    "bindings": [
      {
        "kind": "callSequence",
        "factories": [{ "from": "demo-lib", "name": "createApp" }],
        "stageMethods": [{ "name": "use" }],
        "endpointMethods": [{ "name": "get", "pathArg": 0 }, { "name": "post", "pathArg": 0 }]
      }
    ],
    "checks": [
      {
        "kind": "sequence",
        "before": "limit",
        "after": "auth",
        "scope": "pipelines",
        "rule": {
          "id": "DEMO-ORDER-001",
          "source": "https://example.com/demo/v1.0.0/docs/order.md",
          "fix": "Add the limit before the authentication.",
          "advisory": true
        }
      },
      {
        "kind": "coverage",
        "required": ["auth"],
        "exempt": ["public"],
        "excludePaths": ["/health"],
        "rule": {
          "id": "DEMO-COVER-001",
          "source": "https://example.com/demo/v1.0.0/docs/auth.md",
          "fix": "Add requireAuth to the endpoint.",
          "advisory": true
        }
      }
    ]
  }
}
```

## `dtsContracts`

Compares a class with the interface that it implements. The interface comes from the installed type files of a package.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `packages` | 1–32 texts | yes | The packages with the interfaces |
| `rule` | rule | yes | |

| Class | Result |
| --- | --- |
| It has every required method of the interface | `pass` |
| A required method is missing | `violation` |
| A required method is missing, and the class extends a class that cannot be read | `unknown` |
| The type files are not installed or are too large | `unknown` |
| The class is abstract, or the interface has no required method | `inapplicable` |

```json
{
  "dtsContracts": {
    "packages": ["demo-lib"],
    "rule": {
      "id": "DEMO-TYPES-001",
      "source": "https://example.com/demo/v1.0.0/types/index.d.ts#L10",
      "fix": "Add the missing methods."
    }
  }
}
```

## `declarations`

1–32 rules about things that must be written in two places.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `kind` | `listed` or `declared` | yes | |
| `rule` | rule | yes | |
| `notIn` | 1–16 globs | no | Files that are not checked |
| `match` | 1–16 globs | `listed` | Every file that matches must be listed |
| `registryFile` | path up to 256 characters | `listed` | The file with the list |
| `mode` | `barrel` or `jsonArray`, =`barrel` | no | `barrel`: a source file that imports or exports the files. `jsonArray`: a JSON file with a list of paths. |
| `jsonField` | word | with `jsonArray` | The key of the list in the JSON file |
| `memberPrefixes` | 1–8 words | `declared` | Texts such as `process.env`. Each key that the code reads there must be declared. |
| `keyPattern` | word, a regular expression | no | Only keys that match |
| `excludeKeys` | up to 64 words | no | Keys that need no declaration |
| `declaredIn` | 1–16 globs | `declared` | The files with the declarations |

| Case | `listed` | `declared` |
| --- | --- | --- |
| Found | `pass` | `pass` |
| Not found | `violation`, also when `registryFile` does not exist | `violation` |
| Cannot be read | `unknown`: a dynamic import in the barrel, invalid JSON or not a list | `unknown`: the key is dynamic |
| Not checked | no result: `notIn`, or no file matches | no result: `notIn`, `excludeKeys` or `keyPattern` |

```json
{
  "declarations": [
    {
      "kind": "listed",
      "match": ["src/jobs/*.ts"],
      "registryFile": "src/jobs/index.ts",
      "rule": {
        "id": "DEMO-JOBS-001",
        "source": "https://example.com/demo/v1.0.0/docs/jobs.md",
        "fix": "Export the job from the index file.",
        "advisory": true
      }
    },
    {
      "kind": "declared",
      "memberPrefixes": ["process.env"],
      "keyPattern": "^DEMO_",
      "excludeKeys": ["DEMO_DEBUG"],
      "declaredIn": ["src/env.ts"],
      "rule": {
        "id": "DEMO-ENV-001",
        "source": "https://example.com/demo/v1.0.0/docs/env.md",
        "fix": "Add the key to src/env.ts.",
        "advisory": true
      }
    }
  ]
}
```

## `aliases`

1–128 objects. A package often offers one export under several module paths or names. The rules of the pack name one of them. This key lists the others, so an import of any of them is checked too.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `from` | word | yes | The other module path, or the same one when only the name differs |
| `to` | word | yes | The module path that the rules use |
| `names` | record: name in `from` → name in `to`, at least one | yes | List a name only when both are the same value at run time. `default` is the default export. |

A rule must not name the left side: it is read as the right side everywhere, so such a rule never finds anything. The catalog suite shows this mistake.

Used by: `drizzle-orm`, `openai`, `rxjs` and others.

```json
{ "aliases": [{ "from": "demo-lib/client", "to": "demo-lib", "names": { "Client": "Client" } }] }
```

## `generated`

1–8 classes that the package writes into the project. An import of such a class then counts as an import of `dependency`, so the selectors of the pack see it.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `name` | word | yes | The export of the package that the class stands for. Generated files must export it under the same name. |
| `factory.from` | word or 1–8 words | yes | The runtime modules that the generated code imports |
| `factory.name` | word | yes | The runtime function that creates the class |
| `output.document` | file name | with `output` | The settings file that names the folder. It is read as text in every folder of the project. |
| `output.field` | word | with `output` | The setting, written as `field = "folder"` on its own line. The folder is relative to the settings file. |
| `output.modules` | 1–8 texts | with `output` | The files in that folder that export the class, without extension. `index` also covers an import of the folder. |

| Case | Result |
| --- | --- |
| The imported file exists and the class comes from `factory`, directly or through functions that only return it | counts as the package |
| The imported file does not exist, for example because Git ignores it, and `output` names it | counts as the package |
| The imported file exists, but the class comes from other code | does not count |

Used by: `@prisma/client`.

```json
{
  "generated": [
    {
      "name": "Client",
      "factory": { "from": "demo-lib/runtime", "name": "createClass" },
      "output": { "document": "model.demo", "field": "output", "modules": ["client"] }
    }
  ]
}
```

## `unreadExtensions`

1–8 file extensions, without a dot. Source files of the package that the engine does not read. When the project has such files, `analyze`, `check` and the session start say that they are not checked. No rule depends on it.

Used by: `vue`, `nuxt`, `svelte`, `@sveltejs/kit`, `astro`.

```json
{ "unreadExtensions": ["demo"] }
```

## `ignoredChecks`

1–16 rules about `.gitignore`. The finding is reported at `package.json` or `.gitignore`.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `patterns` | 1–32 words | yes | Paths that must be ignored |
| `whenFiles` | 1–16 globs | no | Check only when a file matches |
| `rule` | rule | yes | |

| Case | Result |
| --- | --- |
| All paths are ignored | `pass` |
| At least one path is not ignored | `violation` |
| No file matches `whenFiles` | `inapplicable` |

```json
{
  "ignoredChecks": [
    {
      "patterns": [".demo/cache"],
      "whenFiles": ["demo.config.ts"],
      "rule": {
        "id": "DEMO-IGNORE-001",
        "source": "https://example.com/demo/v1.0.0/docs/cache.md",
        "fix": "Add .demo/cache to .gitignore.",
        "advisory": true
      }
    }
  ]
}
```

## `entities`

1–16 items. Observation only: database entities for the project map.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `call` | origin | yes | The function that defines an entity |
| `decorator` | true or false | no | `call` is a class decorator |
| `nameField` | word | no | The option with the name. Default `name`. |
| `fieldsField` | word | no | The option with the fields. Default `properties`. |

Used by: `@mikro-orm/core`, `@mikro-orm/postgresql`, `@nestjs/mongoose`, `@nestjs/sequelize`, `drizzle-orm`, `typeorm`.

```json
{
  "entities": [
    { "call": { "from": "demo-lib", "name": "defineEntity" }, "fieldsField": "columns" },
    { "call": { "from": "demo-lib", "name": "Entity" }, "decorator": true }
  ]
}
```

## `entityTypes`

1–32 items. Observation only: generic types of a package that stand for the entity in their first type argument, for the return types in the project map. A type counts only when the file imports it from this package.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `from` | text | yes | The package |
| `names` | 1–32 words | yes | The types |
| `list` | true or false | no | The types hold many entities |

Used by: `@mikro-orm/core`, `@mikro-orm/postgresql`, `drizzle-orm`, `typeorm`.

```json
{
  "entityTypes": [
    { "from": "demo-lib", "names": ["Loaded", "Ref"] },
    { "from": "demo-lib", "names": ["Collection"], "list": true }
  ]
}
```

## `frameworkMethods`

1–64 words. Observation only: methods that a framework calls by their name, such as a startup hook. The project did not choose these names, so its own naming and vocabulary standards skip them.

Used by: `@nestjs/core`, `@nestjs/cqrs`.

```json
{ "frameworkMethods": ["onStart", "onStop"] }
```

## `rawSql`

1–16 items. Tells the engine where a package runs SQL text. It creates no findings by itself. The project policy uses it for its own rule about raw SQL.

| Key | Type and limits | Req. | Effect |
| --- | --- | --- | --- |
| `from` | text | yes | The package |
| `receivers` | up to 32 words | no | Classes, types or functions that give a database object. A subclass and a type alias of the project count too. |
| `methods` | up to 32 texts | no | Methods of that object that run SQL text |
| `chains` | up to 32 words | no | Members that lead to another such object: `db.session().query()`. A callback that gets one, such as `db.transaction((tx) => …)`, has it as its first parameter. |
| `calls` | up to 32 texts | no | Functions that run SQL text: `raw` or `Class.method` |
| `templates` | up to 32 texts | no | Template tags that write SQL text |
| `repositoryBases`, `repositoryProps` | up to 16 words each | no | In a class that extends a base class, `this.<property>` is such an object. The project map also records such a class as a repository; its first type argument is the entity |

The engine follows the object through variables, properties, destructuring, functions, callbacks and types of the project. `db["query"]()`, `db.query.call()` and a renamed method are the same call.

Used by: `@mikro-orm/core`, `pg`, `typeorm`.

```json
{
  "rawSql": [
    {
      "from": "demo-lib",
      "receivers": ["Client"],
      "methods": ["query"],
      "chains": ["manager"],
      "calls": ["raw"],
      "templates": ["sql"],
      "repositoryBases": ["Repository"],
      "repositoryProps": ["client"]
    }
  ]
}
```

## `bestPractices`

Advice for people and agents, grouped by topic. It never blocks. All keys and limits are in [best-practices-schema.md](best-practices-schema.md).

```json
{
  "bestPractices": [
    {
      "id": "DEMO-BP-001",
      "title": "Create one client per process",
      "guidance": "Share the client. Each new client opens its own connections.",
      "source": "https://example.com/demo/v1.0.0/docs/client.md"
    }
  ]
}
```

### Optional rule defaults (reader pre.4)

A signed pack may map executable rule IDs in `ruleDefaults` to `accept`, `ignore` or `ask`. Project choices by pack line and ID override this map. Omission means accept under the existing evidence constraints. Defaults supply no evidence. Change IDs for changed executable semantics. Keep production packs free of this field until the released reader and producer compatibility gate support it. See [deployment](specs/managed-rule-deployment.md).
