# nest-config 12.1.1

These checks apply to @nestjs/config 12.1.1. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include configuration.

https://github.com/nestjs/config/blob/1800f52c537aa74c7c3ae1fd5b32dce88aed2152/lib/config.module.ts#L256-L277
https://github.com/nestjs/config/blob/1800f52c537aa74c7c3ae1fd5b32dce88aed2152/tests/e2e/validate-function.spec.ts#L91-L105
https://github.com/nestjs/config/blob/1800f52c537aa74c7c3ae1fd5b32dce88aed2152/lib/config.module.ts#L353-L380
https://github.com/nestjs/config/blob/1800f52c537aa74c7c3ae1fd5b32dce88aed2152/lib/config.module.ts#L167-L170
https://github.com/nestjs/config/blob/1800f52c537aa74c7c3ae1fd5b32dce88aed2152/lib/utils/create-config-factory.util.ts#L10-L18
https://github.com/nestjs/config/blob/1800f52c537aa74c7c3ae1fd5b32dce88aed2152/lib/utils/register-as.util.ts#L28-L45
## NEST-CONFIG-001

Advisory only. This check cannot block a change.

When both options are set, @nestjs/config 12.1.1 calls validate and ignores validationSchema without a warning.
Keep one of the two options, or call the schema inside validate.

https://github.com/nestjs/config/blob/c264bc814aaaebbae3b126b097e37c6edab7eab5/lib/config.module.ts#L215-L236

## NEST-CONFIG-002

ConfigModule.forFeature requires a config factory; it reads the factory KEY property, so a missing factory throws a TypeError.
Pass a config factory, typically one created with registerAs.

https://github.com/nestjs/config/blob/c264bc814aaaebbae3b126b097e37c6edab7eab5/lib/utils/create-config-factory.util.ts#L10-L18

## NEST-CONFIG-003

registerAs requires a config factory; it defines properties on the factory, so a missing factory throws a TypeError.
Pass a factory function as the second argument to registerAs.

https://github.com/nestjs/config/blob/c264bc814aaaebbae3b126b097e37c6edab7eab5/lib/utils/register-as.util.ts#L28-L45

## NEST-CONFIG-004

ConfigModule.forRoot() calls every truthy validate value as a function, so another value fails with "options.validate is not a function" when the module is created.
Pass a validate function, or remove validate and use validationSchema instead.

https://github.com/nestjs/config/blob/c264bc814aaaebbae3b126b097e37c6edab7eab5/lib/config.module.ts#L214-L223

## NEST-CONFIG-005

ConfigModule.forRoot() reads validationSchema["~standard"].validate when validate is not set. A plain object has no such property, so the module fails with "Cannot read properties of undefined (reading 'validate')".
Pass a Standard Schema object (Zod, Valibot, Joi 18+, ArkType) or use the validate function option instead.

https://github.com/nestjs/config/blob/c264bc814aaaebbae3b126b097e37c6edab7eab5/lib/utils/validate-with-schema.util.ts#L35-L43

## Best practices

Architectural and usage practices backed by official upstream documentation for @nestjs/config. Follow these before designing schemas, modules, or integrations.

### Core practices

#### NEST-CONFIG-BP-001 — Call ConfigModule.forRoot() once in the root module and set isGlobal: true

- **Applies to:** AppModule imports with ConfigModule.forRoot({ isGlobal: true })
- **Severity:** should
- **When:** More than one feature module injects ConfigService
- **Guidance:** forRoot() loads the env files, merges process.env and returns a dynamic module (lib/config.module.ts L347-L353). Its `global: options.isGlobal` makes ConfigService and the tokens of the loaded namespaces visible in every module. Without isGlobal, a feature module that injects ConfigService and imports nothing fails at startup with a DI error; a plain ConfigModule import there gives the same configured service, but not the registerAs() tokens from `load`. Calling forRoot() again is allowed (envVariablesLoaded waits for every pending load, L81-L83 and L356-L360), yet every call adds its own validated-env layer to the same service and one layer can override another, so keep one root call and use forFeature() for feature-specific files.
- **Avoid:** forRoot() calls with different options in several modules: they all configure the same service.
- **Prefer:** ConfigModule.forRoot({ isGlobal: true, ... }) in AppModule and no forRoot() call in feature modules.
- **Checklist:**
  - forRoot() is called once, in the root module
  - isGlobal: true is set when feature modules inject ConfigService
  - cache / skipProcessEnv / validate live in that one call

```ts
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: ['.env.local', '.env'],
    }),
  ],
})
export class AppModule {}
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.module.ts#L347-L353
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.module.ts#L81-L83

#### NEST-CONFIG-BP-002 — Await ConfigModule.envVariablesLoaded before reading process.env in a factory

- **Applies to:** Dynamic-module factories that read process.env
- **Severity:** must
- **When:** A factory branches on a variable that comes from a .env file
- **Guidance:** forRoot() is asynchronous: it awaits loadEnv() — including an async validate function or a Standard Schema — before it builds the dynamic module (lib/config.module.ts L99-L112), and the env-file variables are written into process.env only after validation (assignVariablesToProcess, L473-L498). ConfigModule.envVariablesLoaded resolves once every forRoot() call in progress has finished loading its environment (L81-L83, L356-L360), and it is the same promise ConditionalModule.registerWhen() waits for (lib/conditional.module.ts L59-L61). Without it a module factory that runs while validation is still in progress does not see the env-file values and picks the wrong branch. Provider factories run later and need no wait. The promise never resolves when the application has no forRoot() call.
- **Avoid:** `process.env.STORAGE === 'S3'` evaluated inside a module factory while forRoot() is still loading.
- **Prefer:** await ConfigModule.envVariablesLoaded, then read process.env.
- **Checklist:**
  - Factories that branch on env vars await envVariablesLoaded first
  - No top-level env read that depends on a .env file

```ts
export async function getStorageModule(): Promise<Type> {
  await ConfigModule.envVariablesLoaded;
  return process.env.STORAGE === 'S3' ? S3StorageModule : DefaultStorageModule;
}
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.module.ts#L99-L112
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.module.ts#L356-L360
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/conditional.module.ts#L59-L61

#### NEST-CONFIG-BP-003 — Read validated configuration through ConfigService rather than raw process.env

- **Applies to:** Services and guards that consume configuration values
- **Severity:** should
- **When:** A value is produced, converted or defaulted by validation
- **Guidance:** ConfigService.get() resolves in three steps: the internal config object that holds loaded factories and validated-env layers (getFromInternalConfig, lib/config.service.ts L362-L367), the validated-env layer (L173-L180), then process.env unless skipProcessEnv is set (L182-L190). Coercions and defaults declared in a validation schema keep their type only in that validated layer (lib/config.module.ts L300-L312): defaults are written back to process.env as strings and object values not at all, so a raw process.env read sees a string or nothing. set() writes through to process.env and publishes on changes$ (L272-L300), which code reading process.env cannot observe.
- **Avoid:** Number(process.env.PORT) scattered over services while ConfigModule already validates and converts PORT.
- **Prefer:** this.configService.get<number>('PORT') — or getOrThrow for required keys — inside the consumer.
- **Checklist:**
  - Consumers inject ConfigService instead of reading process.env
  - Conversions declared in the schema are not repeated by hand

```ts
@Injectable()
export class DatabaseService {
  constructor(private readonly config: ConfigService) {}

  port(): number {
    // a number only because the schema converts PORT (z.coerce.number());
    // without validation this returns the string from process.env
    return this.config.get<number>('PORT') ?? 5432;
  }
}
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.service.ts#L162-L193
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.module.ts#L300-L312
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.service.ts#L362-L367
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration

#### NEST-CONFIG-BP-004 — Type ConfigService with an interface and use the validated generic only under validation

- **Applies to:** Constructor injection of ConfigService<K, WasValidated>
- **Severity:** should
- **When:** Injecting ConfigService into a provider
- **Guidance:** ConfigService takes two type arguments: K describes the configuration and narrows the accepted keys, and WasValidated decides whether get()/getOrThrow() may still resolve to no value (lib/config.service.ts L56-L59, L110-L132). ConfigService<Env, true> is a promise to the compiler that every key resolves; it is only correct when a validate function or validationSchema rejects missing keys, because without validation get() can come back empty while typed as present. With the default second argument the declared result keeps the missing-value union (L33-L36), which forces the caller to handle absence. `{ infer: true }` reads the value type from K, including dot paths into nested objects (L117-L124).
- **Avoid:** ConfigService<any, true> used to silence null checks when nothing validates the environment.
- **Prefer:** ConfigService<EnvironmentVariables> for optional keys; ConfigService<EnvironmentVariables, true> only when validation guarantees them.
- **Checklist:**
  - The K interface lists exactly the keys the application reads
  - WasValidated=true is backed by validate or validationSchema
  - No ConfigService<any, true>

```ts
interface EnvironmentVariables {
  PORT: number;
  DATABASE_URL: string;
}

@Injectable()
export class DatabaseService {
  constructor(
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  port(): number {
    return this.config.get('PORT', { infer: true });
  }
}
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.service.ts#L56-L59
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.service.ts#L110-L132
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration

#### NEST-CONFIG-BP-005 — Pass { infer: true } as the only key of the options object

- **Applies to:** ConfigService.get(path, { infer: true }) and getOrThrow(path, { infer: true })
- **Severity:** should
- **When:** The second argument to get() is an options object
- **Guidance:** get() decides whether its second argument is options or a default value with isGetOptionsObject(): an object counts as options only when `infer` is truthy and it has exactly one key (lib/config.service.ts L376-L380, used at L167-L171). An object with extra keys is treated as a default value, so get('PORT', { infer: true, optional: true }) hands back that very object when PORT is missing instead of a number. getOrThrow() forwards its arguments to get() (L250-L257), so the same rule applies there. Express optionality with the interface or a schema default instead of extra option keys.
- **Avoid:** get('PORT', { infer: true, optional: true }) — a multi-key object becomes the default value.
- **Prefer:** get('PORT', { infer: true }) with `infer` as the only key, and optional keys read without extra options.
- **Checklist:**
  - Every { infer: true } object has exactly one key
  - Default values are passed as a separate second argument

```ts
@Injectable()
export class ApiConfigService {
  constructor(
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  get port(): number {
    // one key only: the object is read as options, not as a default value
    return this.config.get('PORT', { infer: true });
  }
}
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.service.ts#L376-L380
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.service.ts#L167-L171
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration

#### NEST-CONFIG-BP-006 — Use getOrThrow() for keys the application cannot start without

- **Applies to:** ConfigService.getOrThrow(propertyPath, defaultValue?, { infer: true }?)
- **Severity:** should
- **When:** A required environment variable or namespace property is read
- **Guidance:** getOrThrow() calls get() and throws `TypeError: Configuration key "<path>" does not exist` when the key resolves to no value (lib/config.service.ts L250-L266). It accepts the same arguments as get() — a property path, an optional default value and `{ infer: true }` — and its return type already drops the missing-value case (L200-L241). Prefer it over a non-null assertion on get(), which defers the failure to first use of the value. Validating at startup is still the better place for required variables: doing both gives an early bootstrap error and a local guarantee.
- **Avoid:** const url = this.config.get<string>('DATABASE_URL')!;
- **Prefer:** const url = this.config.getOrThrow<string>('DATABASE_URL');
- **Checklist:**
  - Required keys are read with getOrThrow
  - No non-null assertion on get()
  - Required variables are also declared in the validation schema

```ts
@Injectable()
export class JwtConfig {
  readonly secret: string;

  constructor(config: ConfigService) {
    // stops the start with 'Configuration key "JWT_SECRET" does not exist'
    this.secret = config.getOrThrow<string>('JWT_SECRET');
  }
}
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.service.ts#L250-L266
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.service.ts#L200-L211
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration

### Topic guides

Before working on a topic below, use Read on the corresponding topic guide next to this file:

#### namespaces-and-typing (`nest-config/namespaces-and-typing.md`)

- **NEST-CONFIG-BP-007**: Group related settings in a registerAs() file and load it through forRoot({ load })
- **NEST-CONFIG-BP-008**: Inject a namespace through @Inject(nsConfig.KEY) and type it with ConfigType
- **NEST-CONFIG-BP-009**: Convert env strings inside the factory instead of at every call site
- **NEST-CONFIG-BP-010**: Reuse a namespace in another module's forRootAsync with asProvider()
- **NEST-CONFIG-BP-011**: Know where a factory is merged: registerAs() nests under its token, a plain factory lands at the root

#### validation-and-schemas (`nest-config/validation-and-schemas.md`)

- **NEST-CONFIG-BP-012**: Set either validate or validationSchema, never both
- **NEST-CONFIG-BP-013**: Validate environment variables with a Standard Schema library through validationSchema
- **NEST-CONFIG-BP-014**: Pass library-specific schema settings under validationOptions.libraryOptions
- **NEST-CONFIG-BP-015**: Keep the default Joi message templates so a rejected secret is not printed
- **NEST-CONFIG-BP-016**: Write validate as a module-scope function that returns the object ConfigService should serve
- **NEST-CONFIG-BP-017**: Remember that validationSchema validates environment variables, not values loaded by load

#### env-files-and-caching (`nest-config/env-files-and-caching.md`)

- **NEST-CONFIG-BP-018**: List env files most-specific first: the first file that defines a key wins
- **NEST-CONFIG-BP-019**: Rely on process.env precedence and use override: true only when the file must win
- **NEST-CONFIG-BP-020**: Turn on cache: true for hot paths, knowing the cache key is the path string
- **NEST-CONFIG-BP-021**: Keep secrets out of committed env files and skip file loading where the platform injects variables
- **NEST-CONFIG-BP-022**: Use parser only to replace the file format, and convert the Buffer before parsing
- **NEST-CONFIG-BP-023**: Enable expandVariables deliberately, and pass an options object rather than a non-boolean value
- **NEST-CONFIG-BP-024**: Gate optional modules with ConditionalModule.registerWhen() and give it a timeout when config loads slowly
- **NEST-CONFIG-BP-025**: Change configuration at runtime with ConfigService.set() and observe changes$
