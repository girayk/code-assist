# nest-config 12.1.1 — namespaces-and-typing

Official best practices for @nestjs/config (namespaces-and-typing). Read the linked upstream sources before implementing this area.

## NEST-CONFIG-BP-007 — Group related settings in a registerAs() file and load it through forRoot({ load })

- **Applies to:** Configuration files such as src/config/database.config.ts
- **Severity:** should
- **When:** The application reads more than a couple of related settings
- **Guidance:** registerAs(token, factory) returns the factory with three non-writable properties defined on it: the namespace token (PARTIAL_CONFIGURATION_KEY), KEY = getConfigToken(token), which renders as CONFIGURATION(<token>), and asProvider() (lib/utils/register-as.util.ts L28-L51, lib/utils/get-config-token.util.ts L4-L6, lib/utils/get-registration-token.util.ts L6-L8). List the returned value in the `load` array of forRoot() (lib/interfaces/config-module-options.interface.ts L83-L87); createConfigProvider() registers the factory under KEY (lib/utils/create-config-factory.util.ts L10-L18). Inside the factory process.env already holds the merged env-file and process variables (lib/config.module.ts L261-L268).
- **Avoid:** One growing configuration() factory that returns a single flat object for the whole application.
- **Prefer:** One registerAs('database', () => ({ host, port })) file per concern, all listed in load.
- **Checklist:**
  - Each concern has its own registerAs() file
  - Every namespace is listed in forRoot({ load: [...] })
  - The namespace name matches the first path segment used to read it

```ts
// src/config/database.config.ts
import { registerAs } from '@nestjs/config';

export default registerAs('database', () => ({
  host: process.env.DATABASE_HOST,
  port: Number.parseInt(process.env.DATABASE_PORT ?? '', 10) || 5432,
}));

// app.module.ts
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [databaseConfig] }),
  ],
})
export class AppModule {}
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/utils/register-as.util.ts#L28-L51
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/utils/create-config-factory.util.ts#L10-L18
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/interfaces/config-module-options.interface.ts#L83-L87

## NEST-CONFIG-BP-008 — Inject a namespace through @Inject(nsConfig.KEY) and type it with ConfigType

- **Applies to:** Constructor injection of registerAs() namespaces
- **Severity:** should
- **When:** A provider needs a whole namespace object rather than single keys
- **Guidance:** KEY is the injection token createConfigProvider() uses for a registered factory, so `@Inject(databaseConfig.KEY) private readonly db: ConfigType<typeof databaseConfig>` yields a strongly typed object without a string path (lib/utils/register-as.util.ts L44-L45, lib/utils/create-config-factory.util.ts L10-L18). ConfigType unwraps the factory return type and also unwraps a Promise, which matters for async factories (lib/types/config.type.ts L4-L10). forRoot() re-exports every loaded provider token (lib/config.module.ts L347-L353), so the token resolves everywhere when forRoot() has isGlobal: true. Otherwise a plain ConfigModule import gives ConfigService but not the token; import ConfigModule.forFeature(databaseConfig) there. Import ConfigType as a type (`import { type ConfigType }`): it does not exist at runtime, and compilers that work file by file would keep the import for decorator metadata.
- **Avoid:** this.configService.get('database') as DatabaseConfig repeated in every service.
- **Prefer:** @Inject(databaseConfig.KEY) private readonly dbConfig: ConfigType<typeof databaseConfig>.
- **Checklist:**
  - The namespace is injected with its KEY token
  - The field type is ConfigType<typeof namespaceConfig>
  - No `as` cast on a namespace read

```ts
@Injectable()
export class DatabaseService {
  constructor(
    @Inject(databaseConfig.KEY)
    private readonly dbConfig: ConfigType<typeof databaseConfig>,
  ) {}

  host(): string {
    return this.dbConfig.host;
  }
}
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/utils/register-as.util.ts#L14-L21
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/types/config.type.ts#L4-L10
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration

## NEST-CONFIG-BP-009 — Convert env strings inside the factory instead of at every call site

- **Applies to:** Configuration factories reading process.env
- **Severity:** should
- **When:** A factory reads a number, boolean or structured value from process.env
- **Guidance:** Every value that reaches a factory through process.env is a string: env files are parsed by dotenv.parse (lib/utils/get-default-parser.util.ts L4) and assignVariablesToProcess() writes booleans and numbers as strings as well (lib/config.module.ts L487-L497). Convert once in the factory — `Number.parseInt(process.env.DATABASE_PORT ?? '', 10) || 5432` — so consumers receive real numbers and booleans. `|| 5432` also hides a mistyped value; throw instead when a wrong value must stop the start. A Standard Schema library can do the conversion for env variables (Zod `z.coerce.number()`), but values produced by `load` factories are never validated automatically, so the factory is where a file-derived value must be checked or defaulted.
- **Avoid:** `port: process.env.PORT` returned as a string and compared with `< 3000` later.
- **Prefer:** `port: Number.parseInt(process.env.DATABASE_PORT ?? '', 10) || 5432` inside the factory.
- **Checklist:**
  - Numeric and boolean values are converted in the factory
  - Each conversion has a default or throws on an invalid value
  - Consumers do not re-parse the same value

```ts
export default registerAs('database', () => ({
  host: process.env.DATABASE_HOST,
  port: Number.parseInt(process.env.DATABASE_PORT ?? '', 10) || 5432,
  ssl: process.env.DATABASE_SSL === 'true',
}));
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.module.ts#L487-L497
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/utils/get-default-parser.util.ts#L1-L4
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration

## NEST-CONFIG-BP-010 — Reuse a namespace in another module's forRootAsync with asProvider()

- **Applies to:** nsConfig.asProvider() passed to forRootAsync()/forRoot() of an integrating module
- **Severity:** info
- **When:** An integrating module needs the namespace as its options object
- **Guidance:** registerAs() attaches asProvider() to the factory; calling it returns `{ imports: [ConfigModule.forFeature(factory)], useFactory: (config) => config, inject: [getConfigToken(token)] }` (lib/utils/register-as.util.ts L46-L50). Passing that object to TypeOrmModule.forRootAsync() and friends wires the namespace in without repeating the factory or its token by hand. forFeature() merges the same provider into the host configuration (lib/config.module.ts L118-L157), so the values stay available through ConfigService as well. The token string itself is CONFIGURATION(<token>) (lib/utils/get-config-token.util.ts L4-L6), which is only needed when wiring a provider manually.
- **Avoid:** Hand-written { useFactory: (config: ConfigService) => config.get('database'), inject: [ConfigService] } adapters for every integration.
- **Prefer:** TypeOrmModule.forRootAsync(databaseConfig.asProvider()).
- **Checklist:**
  - Integrating modules receive nsConfig.asProvider() instead of a ConfigService adapter
  - The manual token, when needed, is nsConfig.KEY

```ts
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [databaseConfig] }),
    TypeOrmModule.forRootAsync(databaseConfig.asProvider()),
  ],
})
export class AppModule {}
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/utils/register-as.util.ts#L46-L50
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/utils/get-config-token.util.ts#L1-L6
- **Also:** https://docs.nestjs.com/llms-full.txt#configuration

## NEST-CONFIG-BP-011 — Know where a factory is merged: registerAs() nests under its token, a plain factory lands at the root

- **Applies to:** Mixing registerAs() namespaces and plain configuration factories in `load`
- **Severity:** should
- **When:** The `load` array contains both registerAs() values and plain factory functions
- **Guidance:** mergePartial() passes the registered token to mergeConfigObject(), which does `setProperty(host, token, partial)` when a token exists and `Object.assign(host, partial)` when it does not (lib/config.module.ts L500-L508, lib/utils/merge-configs.util.ts L6-L16). A registerAs('database') namespace is therefore read as 'database.host', while a plain `export default () => ({ port })` factory lands at the root as 'port'. A symbol token is stored under the symbol key itself and must be read with that token rather than a string path (setProperty keeps non-string keys whole, lib/utils/property-path.util.ts L140-L159).
- **Avoid:** Mixing both styles for the same keys, or reading a registerAs() namespace without its prefix.
- **Prefer:** Either all namespaces read as 'database.host' or plain root factories read as 'host', consistently.
- **Checklist:**
  - Each loaded factory is either registerAs() or a plain root factory, documented as such
  - Read paths match the merge style
  - Symbol namespaces are read with the exported symbol, not a string

```ts
// registerAs('database', ...) is merged under its token:
const host = this.config.get<string>('database.host');

// a plain `export default () => ({ port })` factory is merged at the root:
const port = this.config.get<number>('port');
```

- **Source:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/utils/merge-configs.util.ts#L6-L16
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/config.module.ts#L500-L508
- **Also:** https://github.com/nestjs/config/blob/0b7e9b25c2993547c8c8276d18af6976980455c7/lib/utils/property-path.util.ts#L140-L159
