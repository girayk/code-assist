# nest-config 12.1.1 — validation-and-schemas

Official best practices for @nestjs/config (validation-and-schemas). Read the linked upstream sources before implementing this area.

## NEST-CONFIG-BP-012 — Set either validate or validationSchema, never both

- **Applies to:** ConfigModule.forRoot() options that enable validation
- **Severity:** should
- **When:** forRoot() receives both a validate function and a validationSchema
- **Guidance:** loadEnv() tests `options.validate` first and reaches the `validationSchema` branch only through an `else if` (lib/config.module.ts L214-L223). A schema passed next to a validate function is therefore silently ignored: no schema defaults, no schema coercions, no schema errors — only the function runs, and its return value becomes what ConfigService serves. 12.1.2 throws `The "validate" and "validationSchema" options of "ConfigModule.forRoot()" cannot be used together`, and this pack's advisory rule NEST-CONFIG-001 reports it, so keep exactly one of the two options and delete the other.
- **Avoid:** ConfigModule.forRoot({ validate: validateEnv, validationSchema: envSchema }) — the schema is ignored.
- **Prefer:** Either { validate: validateEnv } or { validationSchema: envSchema }, one per forRoot() call.
- **Checklist:**
  - Only one of validate / validationSchema is passed
  - The option that was silently ignored has been deleted
  - The chosen option covers every required variable

```ts
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // one validation option only
      validationSchema: z.object({ PORT: z.coerce.number().default(3000) }),
    }),
  ],
})
export class AppModule {}
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.module.ts#L214-L223
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/interfaces/config-module-options.interface.ts#L41-L51
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/interfaces/config-module-options.interface.ts#L72-L76

## NEST-CONFIG-BP-013 — Validate environment variables with a Standard Schema library through validationSchema

- **Applies to:** validationSchema option accepting Zod, Valibot, Joi 18+ or ArkType schemas
- **Severity:** should
- **When:** The application cannot start without certain environment variables
- **Guidance:** validateWithStandardSchema() awaits schema['~standard'].validate(config, options) and treats a truthy `issues` value as failure, so loadEnv() throws `Config validation error: <messages>` (lib/utils/validate-with-schema.util.ts L35-L53, lib/config.module.ts L217-L227). Each issue is rendered as `PATH: message` and the messages are joined by newlines, so every failing variable is reported at once. Object schemas strip the keys they do not declare, so undeclared variables are merged back in afterwards, minus process.env-only keys when skipProcessEnv is set (L402-L429). A variable without a default is the way to make it required.
- **Avoid:** Hand-rolled if/throw checks over process.env that report only the first missing variable.
- **Prefer:** validationSchema: z.object({ PORT: z.coerce.number().default(3000) })
- **Checklist:**
  - The schema library implements Standard Schema (Zod, Valibot, Joi 18+, ArkType)
  - Every required variable is declared without a default
  - Coercions replace ad-hoc parsing in consumers

```ts
import { z } from 'zod';

@Module({
  imports: [
    ConfigModule.forRoot({
      validationSchema: z.object({
        NODE_ENV: z
          .enum(['development', 'production', 'test'])
          .default('development'),
        PORT: z.coerce.number().default(3000),
        DATABASE_URL: z.string().url(),
      }),
    }),
  ],
})
export class AppModule {}
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/utils/validate-with-schema.util.ts#L35-L53
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.module.ts#L217-L227

## NEST-CONFIG-BP-014 — Pass library-specific schema settings under validationOptions.libraryOptions

- **Applies to:** validationOptions for Joi or another Standard Schema library
- **Severity:** should
- **When:** The schema library needs options such as Joi allowUnknown or abortEarly
- **Guidance:** validationOptions is typed against the Standard Schema spec, so library-specific settings live one level down in `libraryOptions` (lib/interfaces/config-module-options.interface.ts L78-L81). For Joi schemas getLibraryOptions() merges its historical defaults `allowUnknown: true` and `abortEarly: false` underneath the libraryOptions you pass, and merges your `messages` over its redaction templates (lib/utils/validate-with-schema.util.ts L78-L95). Top-level keys such as `allowUnknown` or `abortEarly` are never read, so they change nothing and the merged defaults stay in force. Joi support requires Joi 18 or later, the first release that implements Standard Schema.
- **Avoid:** validationOptions: { abortEarly: true } — the key is ignored and the merged defaults stay in force.
- **Prefer:** validationOptions: { libraryOptions: { abortEarly: true } }
- **Checklist:**
  - Library settings are nested under libraryOptions
  - Joi is at version 18 or later
  - Only options the library actually documents are set

```ts
ConfigModule.forRoot({
  validationSchema: Joi.object({ PORT: Joi.number().required() }),
  validationOptions: {
    // allowUnknown: true and abortEarly: false are merged in by @nestjs/config
    libraryOptions: { abortEarly: true },
  },
});
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/utils/validate-with-schema.util.ts#L78-L95
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/interfaces/config-module-options.interface.ts#L78-L81
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration

## NEST-CONFIG-BP-015 — Keep the default Joi message templates so a rejected secret is not printed

- **Applies to:** validationOptions.libraryOptions.messages for secret-bearing variables
- **Severity:** should
- **When:** A schema rule (pattern, enum, min length) can fail on a credential
- **Guidance:** Validation messages end up in the bootstrap error and therefore in logs. formatIssues() replaces the rejected value with [redacted] only where a message shows it in quotes (lib/utils/validate-with-schema.util.ts L97-L136), and the default Joi templates replace the built-in pattern messages, which quote the value, with `{{#label}} fails to match the required pattern: {{#regex}}` (L15-L27). A custom message that prints the value without quotes puts it back, and errors thrown by a `validate` function are not redacted at all. Only the value is redacted, never the variable name, so keep names descriptive instead of secret-bearing.
- **Avoid:** Custom Joi messages that interpolate {{#value}} for a token, password or key rule.
- **Prefer:** Leave libraryOptions.messages unset, or override it with templates that do not interpolate the value.
- **Checklist:**
  - No custom validation message interpolates the rejected value
  - Secret variables are validated with pattern/enum rules whose default messages stay in place
  - A `validate` function does not put a rejected value into the error it throws

```ts
ConfigModule.forRoot({
  validationSchema: Joi.object({
    JWT_SECRET: Joi.string()
      .pattern(/^[A-Za-z0-9]{32,}$/)
      .required(),
  }),
  // the default templates keep the rejected value out of the error
});
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/utils/validate-with-schema.util.ts#L19-L27
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/utils/validate-with-schema.util.ts#L124-L136
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration

## NEST-CONFIG-BP-016 — Write validate as a module-scope function that returns the object ConfigService should serve

- **Applies to:** The validate option of ConfigModule.forRoot()
- **Severity:** must
- **When:** Using the validate function instead of a validation schema
- **Guidance:** loadEnv() awaits options.validate(config) and, when the result is an object, serves it as the validated-env layer (lib/config.module.ts L214-L216, L237-L265); a thrown error or a rejected promise prevents bootstrapping (tests/e2e/validate-function.spec.ts). The returned object is what ConfigService serves for those keys, and its string, boolean and number members are written back to process.env, so a function that returns {} hides the variables it was given. It may be async, but it cannot use Nest providers, because it runs before the injector exists. With class-transformer, enableImplicitConversion turns the string "false" into true, so convert booleans explicitly. Remember that predefined process variables are part of its input unless ignoreEnvVars or validatePredefined: false is set (L199-L203).
- **Avoid:** A validate function that mutates its argument and returns nothing, or returns only the keys it checked.
- **Prefer:** Take config: Record<string, unknown>, build the validated instance, throw on error, return it.
- **Checklist:**
  - validate returns the full validated object
  - Errors are thrown, not logged
  - The function needs no injected providers
  - Async work is awaited (an async validate function is supported)
  - Boolean variables are converted explicitly, not by enableImplicitConversion

```ts
export function validateEnv(config: Record<string, unknown>) {
  const validated = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(validated, { skipMissingProperties: false });
  if (errors.length > 0) {
    throw new Error(errors.toString());
  }
  return validated;
}
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.module.ts#L214-L216
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.module.ts#L199-L203

## NEST-CONFIG-BP-017 — Remember that validationSchema validates environment variables, not values loaded by load

- **Applies to:** Settings coming from custom configuration files, YAML or registerAs() factories
- **Severity:** should
- **When:** A setting comes from a load factory rather than from an env file or process.env
- **Guidance:** Validation runs inside loadEnv() over the merged env-file and process.env object, before createDynamicModule() resolves the `load` factories (lib/config.module.ts L214-L235 versus L276-L282). Custom configuration files and registerAs() namespaces are therefore never validated: a YAML file or a factory that returns an out-of-range port boots happily. Validate inside the factory by throwing, or move the value into an environment variable so the schema can see it.
- **Avoid:** Assuming validationSchema covers a value that a load factory computed from a file.
- **Prefer:** Throw inside the factory (or validate right after load) for file-derived settings.
- **Checklist:**
  - File-derived settings are validated in the factory or after load
  - Secrets and ranges that matter are expressed as env variables when a schema is used

```ts
export default registerAs('http', () => {
  const config = load(readFileSync(configPath, 'utf8')) as HttpConfig;
  if (!(config.port >= 1024 && config.port <= 49151)) {
    throw new Error('HTTP port must be between 1024 and 49151');
  }
  return config;
});
```

- **Source:** https://docs.nestjs.com/llms-full.txt#configuration
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.module.ts#L214-L235
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.module.ts#L276-L282
