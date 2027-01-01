# nest-config 12.1.1 — env-files-and-caching

Official best practices for @nestjs/config (env-files-and-caching). Read the linked upstream sources before implementing this area.

## NEST-CONFIG-BP-018 — List env files most-specific first: the first file that defines a key wins

- **Applies to:** ConfigModule.forRoot({ envFilePath }) with a string or an array of paths
- **Severity:** should
- **When:** More than one env file is configured
- **Guidance:** readEnvFiles() walks the paths in order and keeps the first value it sees for a key, skipping files that do not exist, `__proto__` keys and keys that are already present (lib/utils/read-env-files.util.ts L10-L37). Keys from the first file also come first in the merged object, which is the order chained ${VAR} references are expanded in. A single string path is wrapped into a one-element array, and a missing envFilePath falls back to .env resolved against process.cwd() (lib/config.module.ts L162-L164). Files are read synchronously while forRoot() runs, so they must exist at boot time.
- **Avoid:** envFilePath: ['.env', '.env.local'] — the generic file wins over the local override.
- **Prefer:** envFilePath: ['.env.local', '.env'] with .env.local git-ignored.
- **Checklist:**
  - The most specific file comes first in envFilePath
  - Local override files are git-ignored
  - No key is defined in two files with the intent that the second one wins

```ts
ConfigModule.forRoot({
  // .env.local wins over .env for every key it defines
  envFilePath: ['.env.local', '.env'],
});
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/utils/read-env-files.util.ts#L10-L37
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.module.ts#L162-L164

## NEST-CONFIG-BP-019 — Rely on process.env precedence and use override: true only when the file must win

- **Applies to:** override, validatePredefined and skipProcessEnv options of forRoot()
- **Severity:** should
- **When:** A variable exists both in the runtime environment and in a .env file
- **Guidance:** When predefined variables are validated (the default: validatePredefined is true and ignoreEnvVars is not set) the merged input is `{ ...config, ...env }`, so a variable already exported in the shell beats the env file; with override: true the order flips to `{ ...env, ...config }` (lib/config.module.ts L199-L203). With validatePredefined: false a predefined variable keeps its process.env value and is served unvalidated (L246-L255), which is the documented replacement for the deprecated ignoreEnvVars. skipProcessEnv: true stops ConfigService.get() from reading process.env, except for variables the validation schema declares; without validation it also hides the variables of the env file, which are served through process.env (lib/config.service.ts L182-L190, lib/config.module.ts L323-L325).
- **Avoid:** Setting override: true to fix a missing variable when the real cause is a stale shell export.
- **Prefer:** Keep the default process.env precedence and document the variable in .env.example.
- **Checklist:**
  - Precedence is documented: shell env beats .env by default
  - override: true is used only where the file must win
  - skipProcessEnv and validatePredefined are chosen deliberately

```ts
ConfigModule.forRoot({
  envFilePath: '.env',
  // default: an exported variable wins over .env
  override: false,
  // default: variables set before the import are validated too
  validatePredefined: true,
});
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.module.ts#L199-L203
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.service.ts#L182-L190
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/interfaces/config-module-options.interface.ts#L96-L101

## NEST-CONFIG-BP-020 — Turn on cache: true for hot paths, knowing the cache key is the path string

- **Applies to:** ConfigModule.forRoot({ cache: true }) and ConfigService.get()
- **Severity:** should
- **When:** ConfigService.get() is called repeatedly for process.env values
- **Guidance:** forRoot({ cache: true }) sets isCacheEnabled on the ConfigService provider (lib/config.module.ts L320-L322). get() then memoises what it read from process.env in a Map keyed by the property path exactly as it was passed (lib/config.service.ts L76-L77, L332-L360), so get('database.host') and get('database') are different entries. set() refreshes the entry for its path (L291-L293). Values resolved from loaded factories or the validated-env layer are returned before the cache is consulted, so caching only affects process.env lookups.
- **Avoid:** Enabling the cache while mutating process.env directly — the cached value keeps winning.
- **Prefer:** cache: true together with ConfigService.set() for changes, or no cache in tests that rewrite process.env.
- **Checklist:**
  - cache: true is enabled where lookups are hot
  - process.env is not mutated behind ConfigService when the cache is on

```ts
ConfigModule.forRoot({
  cache: true, // process.env lookups are memoised per property path
});
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.service.ts#L332-L360
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.module.ts#L320-L322
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration

## NEST-CONFIG-BP-021 — Keep secrets out of committed env files and skip file loading where the platform injects variables

- **Applies to:** envFilePath, ignoreEnvFile and repository .gitignore rules
- **Severity:** must
- **When:** The application runs in a deployed environment with injected variables
- **Guidance:** An env file is parsed into the same keys process.env would hold, and its values are written into process.env after validation (lib/config.module.ts L473-L498), so a committed .env leaks every secret it holds into the repository and into any log that dumps the environment. Commit only `.env.example` with key names and let real values come from the runtime environment. ignoreEnvFile: true skips reading files entirely ({} instead of readEnvFiles, L180-L182) while process.env stays fully available, which is also the right setting when Node's own --env-file flag or process.loadEnvFile() loaded the file before AppModule was imported.
- **Avoid:** Committing .env with production credentials, or baking envFilePath at a shared secret-store path into the image.
- **Prefer:** A git-ignored .env for local work, ignoreEnvFile: true in production with platform-injected variables.
- **Checklist:**
  - .env is git-ignored and .env.example documents every key
  - Production starts with ignoreEnvFile: true or with platform variables
  - No secret is required to exist in a committed file

```bash
# .gitignore
.env
.env.local

# production: variables come from the platform; with ignoreEnvFile: true
# in forRoot() no env file is read
NODE_ENV=production node dist/main.js
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.module.ts#L180-L182
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.module.ts#L473-L498

## NEST-CONFIG-BP-022 — Use parser only to replace the file format, and convert the Buffer before parsing

- **Applies to:** The parser option of ConfigModule.forRoot()
- **Severity:** should
- **When:** Env files use a format other than dotenv, or Node's parseEnv() is used
- **Guidance:** parser receives the contents of each env file as a Buffer and must return a flat key/value object; the default is dotenv.parse (lib/types/parser.type.ts L1, lib/utils/get-default-parser.util.ts L4, lib/config.module.ts L165-L182). Node's util.parseEnv() accepts only a string, so wrap it: `parser: (buffer) => parseEnv(buffer.toString())`. Node's parser is not fully dotenv-compatible — a UTF-8 BOM stays in the first key, a quote inside a quoted value ends it — and it returns keys sorted by name, which breaks chained expansions, so never combine it with expandVariables.
- **Avoid:** parser: util.parseEnv (it receives a Buffer), or a parser that returns nested objects instead of flat strings.
- **Prefer:** parser: (buffer) => parseEnv(buffer.toString()), with expandVariables left off.
- **Checklist:**
  - The parser converts the Buffer to a string first
  - The parser returns a flat object of string values
  - expandVariables is not combined with a non-dotenv parser

```ts
import { parseEnv } from 'node:util';

ConfigModule.forRoot({
  envFilePath: '.env',
  parser: (buffer) => parseEnv(buffer.toString()),
});
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.module.ts#L165-L182
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/types/parser.type.ts#L1-L1
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/utils/get-default-parser.util.ts#L1-L4

## NEST-CONFIG-BP-023 — Enable expandVariables deliberately, and pass an options object rather than a non-boolean value

- **Applies to:** The expandVariables option of ConfigModule.forRoot()
- **Severity:** should
- **When:** Env files contain ${OTHER_VAR} references
- **Guidance:** Expansion runs inside loadEnv() on the parsed file object before validation, using dotenv-expand with your options object when expandVariables is an object (lib/config.module.ts L175-L194, L362-L400). Only an object is forwarded to dotenv-expand; any other truthy value enables expansion with defaults, so a string such as 'false' turns expansion on. `{ processEnv: {} }` does not keep values out of process.env: forRoot() still writes them there, and references to shell variables expand to an empty string. With override: true the keys defined by the file are removed from the processEnv copy first so the file value is expanded instead of the stale process value, and a self-reference such as PATH=/opt/bin:$PATH keeps its previous value through a renamed alias (L372-L393).
- **Avoid:** expandVariables: 'true' (a string), or expanding values that are read before validation runs.
- **Prefer:** expandVariables: true; pass an options object only when dotenv-expand really needs another target.
- **Checklist:**
  - expandVariables is a boolean or an options object, never a string
  - Chained references are resolvable in file order
  - A custom processEnv target is not used to keep values out of process.env

```ts
ConfigModule.forRoot({
  // .env: APP_URL=mywebsite.com, SUPPORT_EMAIL=support@${APP_URL}
  expandVariables: true,
});
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.module.ts#L175-L194
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.module.ts#L362-L400

## NEST-CONFIG-BP-024 — Gate optional modules with ConditionalModule.registerWhen() and give it a timeout when config loads slowly

- **Applies to:** ConditionalModule.registerWhen(module, condition, { timeout, debug })
- **Severity:** should
- **When:** A module should be imported only when an environment variable allows it
- **Guidance:** registerWhen() awaits ConfigModule.envVariablesLoaded and then evaluates the condition against process.env (lib/conditional.module.ts L59-L61). A string condition is true unless the variable equals 'false', case-insensitively, so an unset variable loads the module (L53-L58); a function receives the process.env reference and returns a boolean. The wait is guarded by a timer that raises the uncaught error `Nest was not able to resolve the config variables within <timeout> milliseconds...` when loading takes too long (L43-L48), and the default timeout is 5000 ms with debug defaulting to true (L39). `load` factories are not part of the wait. ConfigModule.forRoot() must be called somewhere in the application: without it envVariablesLoaded never resolves, and because the timer is unref()ed the process can end without any error before the timeout.
- **Avoid:** Calling registerWhen() without loading ConfigModule, or expecting an unset variable to keep the module out.
- **Prefer:** ConditionalModule.registerWhen(FooModule, 'USE_FOO') next to ConfigModule.forRoot(), with an explicit timeout when an async validate function delays the load.
- **Checklist:**
  - ConfigModule.forRoot() is part of the application
  - Loading the module when the variable is unset is intentional
  - timeout covers the slowest async validate function or schema

```ts
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ConditionalModule.registerWhen(FooModule, 'USE_FOO'),
    ConditionalModule.registerWhen(
      FooBarModule,
      (env: NodeJS.ProcessEnv) => !!env['foo'] && !!env['bar'],
      { timeout: 10_000 },
    ),
  ],
})
export class AppModule {}
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/conditional.module.ts#L34-L47
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/conditional.module.ts#L53-L61

## NEST-CONFIG-BP-025 — Change configuration at runtime with ConfigService.set() and observe changes$

- **Applies to:** ConfigService.set(path, value) and the changes$ observable
- **Severity:** should
- **When:** A value has to change after bootstrap, or code needs to react to a change
- **Guidance:** set() writes the value into the internal config object, mirrors it into process.env for string paths, updates the cache when caching is enabled, emits { path, oldValue, newValue } on changes$ and, with expandVariables, re-expands the env-file variables that reference the changed key (without an event for them) (lib/config.service.ts L272-L300, L101-L103, L466-L474). A re-expanded value longer than 128 KiB throws `Environment variable "<key>" is too long after variable expansion` (L25, L455-L458). changes$ is an Observable, so unsubscribe or complete it when the consumer is destroyed.
- **Avoid:** Assigning process.env directly: changes$ never sees that update, and cached or validated values in ConfigService stay old.
- **Prefer:** this.config.set('FEATURE_FLAG', 'on') in a provider, with changes$ for the reactions.
- **Checklist:**
  - Runtime changes go through ConfigService.set()
  - Subscriptions to changes$ are cleaned up
  - Expansion chains cannot grow without bound

```ts
@Injectable()
export class FeatureFlagService implements OnModuleDestroy {
  private readonly until = new Subject<void>();

  constructor(private readonly config: ConfigService) {
    this.config.changes$
      .pipe(takeUntil(this.until))
      .subscribe(c => console.log(c.path, c.oldValue, c.newValue));
  }

  enable(): void {
    this.config.set('FEATURE_FLAG', 'on');
  }

  onModuleDestroy(): void {
    this.until.next();
    this.until.complete();
  }
}
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.service.ts#L272-L300
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.service.ts#L101-L103
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.service.ts#L455-L458
