# nest-swagger 12.1.3

These checks apply to @nestjs/swagger 12.1.3. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include openApi.

https://github.com/nestjs/swagger/blob/37db774e171896d77b61c85e3c8218648a5e835d/lib/decorators/api-extension.decorator.ts#L16-L33
https://github.com/nestjs/swagger/blob/37db774e171896d77b61c85e3c8218648a5e835d/test/decorators/api-extension.decorator.spec.ts#L175-L202
https://github.com/nestjs/swagger/blob/37db774e171896d77b61c85e3c8218648a5e835d/lib/services/schema-object-factory.ts#L727-L747
https://github.com/nestjs/swagger/blob/37db774e171896d77b61c85e3c8218648a5e835d/lib/document-builder.ts#L153-L171
https://github.com/nestjs/swagger/blob/37db774e171896d77b61c85e3c8218648a5e835d/e2e/validate-schema.e2e-spec.ts#L418-L424
## NEST-OAS-003

Advisory only. This check cannot block a change.

The consumer Node.js engine declaration must overlap the range declared by @nestjs/swagger 12 (^20.19.0 || >=22.12.0).
Declare a Node.js range that overlaps ^20.19.0 || >=22.12.0.

https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/package.json#L38-L40

## NEST-OAS-001

ApiExtension keys must start with the lowercase x- prefix.
Prefix the extension key with x-.

https://github.com/nestjs/swagger/blob/37db774e171896d77b61c85e3c8218648a5e835d/lib/decorators/api-extension.decorator.ts#L16-L33
https://github.com/nestjs/swagger/blob/37db774e171896d77b61c85e3c8218648a5e835d/test/decorators/api-extension.decorator.spec.ts#L175-L202

## NEST-OAS-002

DocumentBuilder.addExtension keys must start with the lowercase x- prefix.
Prefix the document extension key with x-.

https://github.com/nestjs/swagger/blob/37db774e171896d77b61c85e3c8218648a5e835d/lib/document-builder.ts#L153-L171
https://github.com/nestjs/swagger/blob/37db774e171896d77b61c85e3c8218648a5e835d/e2e/validate-schema.e2e-spec.ts#L418-L424

## NEST-OAS-004

Advisory only. This check cannot block a change.

The third argument of DocumentBuilder.addExtension is ExtensionLocation = 'root' | 'info' (default 'root'). Any other value writes the extension onto this.document[location] instead of the document root: a name no document field matches throws a TypeError, and an array-valued field such as tags or servers drops the property when the document is serialized.
Pass 'root' or 'info' as the third argument, or omit it to keep the default 'root'.

https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/document-builder.ts#L153-L171

## NEST-OAS-005

Advisory only. This check cannot block a change.

addSecurityRequirements(name, requirements) copies requirements verbatim into the security requirement object, which is a Record<string, string[]>; a non-array second argument produces a document that fails OpenAPI validation. Omit it to document the scheme without scopes.
Pass the scope names as an array of strings, for example addSecurityRequirements('oauth2', ['pets:write']), or omit the second argument.

https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/document-builder.ts#L219-L235

## NEST-OAS-006

Advisory only. This check cannot block a change.

SwaggerCustomOptions.patchDocumentOnRequest is called as a function while serving swagger-ui-init.js (and again for the JSON/YAML definition routes), so a truthy non-function value throws on the first documentation request.
Pass a function such as (req, res, document) => document (or an async function), or remove the option.

https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/swagger-module.ts#L378-L398

## Best practices

Architectural and usage practices backed by official upstream documentation for @nestjs/swagger. Follow these before designing schemas, modules, or integrations.

### Core practices

#### NEST-OAS-BP-001 — Create the OpenAPI document lazily with a factory function

- **Applies to:** SwaggerModule.setup() third argument, SwaggerModule.createDocument()
- **Severity:** should
- **When:** setup() runs during bootstrap and createDocument() would otherwise scan every module, controller and DTO before the server listens.
- **Guidance:** SwaggerModule.setup(path, app, documentOrFactory, options) accepts a document object or a function returning one. With an object, createDocument() already ran during bootstrap; with a factory, serveDocuments() calls getBuiltDocument() only the first time a documentation route is requested, and memoizes the result for later requests. The lazy form also keeps generation after the rest of bootstrap, so app.enableVersioning() and app.setGlobalPrefix() are in effect when paths are computed. The same factory is what the official bootstrap snippet uses.
- **Avoid:** Computing SwaggerModule.createDocument(app, config) inline and passing the finished object to setup().
- **Prefer:** const documentFactory = () => SwaggerModule.createDocument(app, config); SwaggerModule.setup('api', app, documentFactory);
- **Checklist:**
  - setup() receives a function, not a pre-built document
  - createDocument() is the only call inside that function
  - enableVersioning()/setGlobalPrefix() run before the app is used

```ts
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
  app.enableVersioning();

  const config = new DocumentBuilder()
    .setTitle('Cats example')
    .setVersion('1.0')
    .build();

  const documentFactory = () => SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api', app, documentFactory);

  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
```

- **Source:** https://docs.nestjs.com/openapi/introduction.md
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/swagger-module.ts#L323-L333
- **Also:** https://docs.nestjs.com/openapi/other-features.md

#### NEST-OAS-BP-002 — Mount the docs UI and definitions only outside production

- **Applies to:** SwaggerModule.setup() UI, static asset, JSON and YAML routes
- **Severity:** should
- **When:** The same build runs in production and setup() is called unconditionally during bootstrap.
- **Guidance:** setup() registers plain HTTP adapter routes: the UI at the path you pass, its static assets, plus the definitions at `${finalPath}-json` and `${finalPath}-yaml` (or jsonDocumentUrl / yamlDocumentUrl). They are added straight to the adapter, so Nest guards never run for them and on Express middleware sees them only if it is registered before setup() is called; app.use('/api', ...) covers the UI path and leaves the other two open. Guard the call with a NODE_ENV check, or put your own middleware in front of all three paths. If only the machine-readable contract should ship, keep `raw: ['json']` and set `ui: false`.
- **Avoid:** Calling setup() in every environment and assuming a global guard or the UI path prefix protects the definition routes.
- **Prefer:** if (process.env.NODE_ENV !== 'production') { SwaggerModule.setup('api', app, documentFactory); }
- **Checklist:**
  - setup() is skipped (or wrapped) in production
  - All three paths are protected when it is not skipped: UI, -json, -yaml
  - Any protecting middleware is registered before setup()

```ts
import { SwaggerModule } from '@nestjs/swagger';

const documentFactory = () => SwaggerModule.createDocument(app, config);

if (process.env.NODE_ENV !== 'production') {
  SwaggerModule.setup('api', app, documentFactory);
}
```

- **Source:** https://docs.nestjs.com/openapi/introduction.md
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/swagger-module.ts#L454-L458
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/swagger-module.ts#L483-L503
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/swagger-module.ts#L552-L558

#### NEST-OAS-BP-003 — Treat `ui` and `raw` as two independent switches

- **Applies to:** SwaggerCustomOptions.ui, SwaggerCustomOptions.raw, deprecated swaggerUiEnabled
- **Severity:** should
- **When:** You want to hide the interactive Swagger UI but keep serving the JSON definition (or the reverse).
- **Guidance:** setup() resolves `const ui = options?.ui ?? options?.swaggerUiEnabled ?? true` and `const raw = options?.raw ?? true`. serveSwaggerUi() exists only when `ui` is truthy, and serveDefinitions() exists only when `raw === true` or `raw` is a non-empty array; inside it JSON is served when `raw === true || raw.includes('json')` and YAML when `raw === true || raw.includes('yaml')`. So `ui: false` keeps the definitions reachable, `raw: false` or `raw: []` drops them while the UI keeps working, and `raw: ['json']` serves only JSON. swaggerUiEnabled is the deprecated spelling of `ui`; do not set both to different values.
- **Avoid:** { ui: false, raw: false } when the goal was only to hide the interactive UI.
- **Prefer:** { ui: false, raw: ['json'] } serves /api-json without the UI.
- **Checklist:**
  - `ui` and `raw` are chosen separately for the environment
  - raw is true, false or a non-empty array of 'json' / 'yaml'
  - swaggerUiEnabled is not mixed with ui

```ts
const options: SwaggerCustomOptions = {
  ui: false,
  raw: ['json'],
  jsonDocumentUrl: 'api/openapi.json',
};
SwaggerModule.setup('api', app, documentFactory, options);
```

- **Source:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/interfaces/swagger-custom-options.interface.ts#L28-L37
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/swagger-module.ts#L560-L561
- **Also:** https://docs.nestjs.com/openapi/introduction.md

#### NEST-OAS-BP-004 — Enable versioning and the global prefix before the document is scanned

- **Applies to:** app.enableVersioning(), app.setGlobalPrefix(), SwaggerModule.createDocument()
- **Severity:** must
- **When:** The app uses URI versioning or a global prefix and the document is generated eagerly at bootstrap.
- **Guidance:** SwaggerExplorer builds every path with routePathFactory.create({ methodPath, methodVersion, modulePath, globalPrefix, controllerVersion, ctrlPath, versioningOptions: applicationConfig.getVersioning() }). The version segments and the prefix therefore come from the ApplicationConfig at scan time: a document built before app.enableVersioning() or app.setGlobalPrefix() runs contains paths without those segments. The lazy factory form of setup() (BP-001) sidesteps the ordering question because generation happens after bootstrap. SwaggerDocumentOptions.ignoreGlobalPrefix is the supported way to keep a prefix out of the paths on purpose, and DocumentBuilder.setBasePath() is deprecated because the prefix is now automatic.
- **Avoid:** const document = SwaggerModule.createDocument(app, config) placed above app.enableVersioning() in bootstrap.
- **Prefer:** Call enableVersioning()/setGlobalPrefix() first, or hand setup() a factory so the document is built on demand.
- **Checklist:**
  - enableVersioning() and setGlobalPrefix() run before any eager createDocument()
  - Generated paths contain the expected prefix and version segment
  - ignoreGlobalPrefix is used deliberately, not to hide an ordering bug

```ts
const app = await NestFactory.create(AppModule);
app.setGlobalPrefix('api');
app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });

const config = new DocumentBuilder().setTitle('Cats').setVersion('1').build();
// lazy: built after the configuration above is active
const documentFactory = () => SwaggerModule.createDocument(app, config);
SwaggerModule.setup('docs', app, documentFactory);
```

- **Source:** https://docs.nestjs.com/openapi/introduction.md
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/swagger-explorer.ts#L416-L443

#### NEST-OAS-BP-005 — Install `@fastify/static` when the app runs on Fastify

- **Applies to:** SwaggerModule.setup() static asset serving with the Fastify adapter
- **Severity:** must
- **When:** The Nest application uses the Fastify adapter and setup() serves the Swagger UI.
- **Guidance:** serveStatic() branches on `httpAdapter.getType() === 'fastify'`. In that branch it registers an async plugin that loads `@fastify/static` through loadPackage(..., () => import('@fastify/static')) with root = the swagger-ui-dist directory, prefix = the docs path and decorateReply: false. Without the package loadPackage() logs `The "@fastify/static" package is missing.` and ends the process with exit code 1 while the app starts, so the JSON/YAML definition routes are gone too. The Express/Node branch uses app.useStaticAssets() instead, so the extra package is only needed for Fastify. Use customSwaggerUiPath when the swagger-ui-dist assets live somewhere else.
- **Avoid:** Registering Swagger UI on a Fastify app without the @fastify/static peer dependency.
- **Prefer:** Add @fastify/static to the dependencies before calling SwaggerModule.setup() on Fastify.
- **Checklist:**
  - @fastify/static is installed for Fastify apps
  - customSwaggerUiPath is set when assets are not resolvable from swagger-ui-dist
  - The docs route is reachable on the deployed adapter

```bash
npm install --save @fastify/static
# then, as usual:
# SwaggerModule.setup('api', app, documentFactory);
```

- **Source:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/swagger-module.ts#L266-L293
- **Also:** https://docs.nestjs.com/openapi/introduction.md

### Topic guides

Before working on a topic below, use Read on the corresponding topic guide next to this file:

#### dtos-and-cli-plugin (`nest-swagger/dtos-and-cli-plugin.md`)

- **NEST-OAS-BP-006**: Import mapped-type helpers from `@nestjs/swagger`
- **NEST-OAS-BP-007**: Give every DTO a unique schema name or an explicit `@ApiSchema({ name })`
- **NEST-OAS-BP-008**: Break circular relations with a lazy type function
- **NEST-OAS-BP-009**: Name files so the CLI plugin really visits them
- **NEST-OAS-BP-010**: Use the plugin shims deliberately and keep class-validator decorators
- **NEST-OAS-BP-011**: Use `@ApiPropertyOptional()` for optional fields and `@ApiHideProperty()` to exclude one

#### auth-and-security (`nest-swagger/auth-and-security.md`)

- **NEST-OAS-BP-012**: Declare the security scheme under the exact name the decorator references
- **NEST-OAS-BP-013**: Pass OAuth2 scopes as an array of strings
- **NEST-OAS-BP-014**: Adjust the built-in schemes through their options argument
- **NEST-OAS-BP-015**: Shape the served document per request with `patchDocumentOnRequest`
- **NEST-OAS-BP-016**: Choose between document-wide and per-operation security on purpose

#### operations-and-responses (`nest-swagger/operations-and-responses.md`)

- **NEST-OAS-BP-017**: Set `operationIdFactory` when operationIds must be stable and unique
- **NEST-OAS-BP-018**: Register models no controller references with `@ApiExtraModels()`
- **NEST-OAS-BP-019**: Prefix extension keys with lowercase `x-` and use valid locations
- **NEST-OAS-BP-020**: Declare shared responses and parameters once on the DocumentBuilder
- **NEST-OAS-BP-021**: Set the OpenAPI version the features you use actually need
- **NEST-OAS-BP-022**: Decide where the global prefix lives: document paths or docs URLs
