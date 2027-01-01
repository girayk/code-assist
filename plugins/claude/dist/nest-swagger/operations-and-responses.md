# nest-swagger 12.1.3 — operations-and-responses

Official best practices for @nestjs/swagger (operations-and-responses). Read the linked upstream sources before implementing this area.

## NEST-OAS-BP-017 — Set `operationIdFactory` when operationIds must be stable and unique

- **Applies to:** SwaggerDocumentOptions.operationIdFactory and linkNameFactory
- **Severity:** should
- **When:** Client generators key on operationId, or two controllers expose methods with the same name.
- **Guidance:** The default factory builds `Controller_method_version` when a version is present, `Controller_method` otherwise, and falls back to `methodKey` when the class name is empty. Methods reachable through several route aliases get `method[<index>]` as their methodKey, and RequestMethod.ALL handlers get one operationId per verb with the verb appended. Passing `operationIdFactory: (controllerKey, methodKey) => methodKey` produces `createUser` instead of `UsersController_createUser`, but two controllers with the same method name then get the same id. Keep the factory deterministic so repeated builds produce identical ids, and remember linkNameFactory uses the same inputs with the default `${controllerKey}_${methodKey}_from_${fieldKey}` for response links.
- **Avoid:** An operationIdFactory that depends on an index, a timestamp or a random value.
- **Prefer:** operationIdFactory: (controllerKey, methodKey) => `${controllerKey.replace(/Controller$/, '')}_${methodKey}`
- **Checklist:**
  - Generated operationIds are unique across the document
  - The factory is deterministic for the same inputs
  - linkNameFactory is adjusted if links are used

```ts
const options: SwaggerDocumentOptions = {
  operationIdFactory: (controllerKey: string, methodKey: string) =>
    `${controllerKey.replace(/Controller$/, '')}_${methodKey}`,
};
const documentFactory = () => SwaggerModule.createDocument(app, config, options);
```

- **Source:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/swagger-explorer.ts#L82-L102
- **Also:** https://docs.nestjs.com/openapi/introduction.md

## NEST-OAS-BP-018 — Register models no controller references with `@ApiExtraModels()`

- **Applies to:** @ApiExtraModels(), SwaggerDocumentOptions.extraModels, getSchemaPath() and refs()
- **Severity:** should
- **When:** A response or request uses a generic wrapper, a hand-written $ref, or oneOf/allOf members that no handler type points at directly.
- **Guidance:** components.schemas is filled from the models the explorer reaches, plus the class-level and method-level @ApiExtraModels() lists and the extraModels option of createDocument() (SwaggerScanner.addExtraModels calls exploreModelSchema for each entry). A generic like PaginatedDto<CatDto> is invisible to reflection, so build the schema by hand with getSchemaPath(PaginatedDto) / getSchemaPath(CatDto) inside allOf or oneOf and list both models with @ApiExtraModels(). getSchemaPath returns `#/components/schemas/<name>` and honours @ApiSchema({ name }); refs(A, B) returns the same as { $ref } objects. Without the registration the $ref points at a component that is not in the document.
- **Avoid:** { $ref: getSchemaPath(PaginatedDto) } in a response without any model registration.
- **Prefer:** @ApiExtraModels(PaginatedDto, CatDto) on the controller, then allOf with getSchemaPath() entries.
- **Checklist:**
  - Every model used in a hand-written $ref is registered as an extra model
  - Generic wrappers list both the wrapper and its type argument
  - Component names in $refs match @ApiSchema({ name }) overrides

```ts
export const ApiPaginatedResponse = <TModel extends Type<any>>(model: TModel) =>
  applyDecorators(
    ApiExtraModels(PaginatedDto, model),
    ApiOkResponse({
      schema: {
        title: `PaginatedResponseOf${model.name}`,
        allOf: [
          { $ref: getSchemaPath(PaginatedDto) },
          { properties: { results: { type: 'array', items: { $ref: getSchemaPath(model) } } } },
        ],
      },
    }),
  );
```

- **Source:** https://docs.nestjs.com/openapi/operations.md
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/swagger-scanner.ts#L289-L296
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/decorators/api-extra-models.decorator.ts#L6-L33
- **Also:** https://docs.nestjs.com/openapi/types-and-parameters.md

## NEST-OAS-BP-019 — Prefix extension keys with lowercase `x-` and use valid locations

- **Applies to:** @ApiExtension(key, value) and DocumentBuilder.addExtension(key, value, location)
- **Severity:** must
- **When:** An operation, controller or the root document is annotated with a vendor extension.
- **Guidance:** @ApiExtension throws `Extension key is not prefixed. Please ensure you prefix it with `x-`.` when the key does not start with `x-`; DocumentBuilder.addExtension repeats the check on `!extensionKey.startsWith('x-')` and throws `Extension key is not prefixed. Please ensure you prefix it with `x-`.` as well. Both checks are case sensitive and require the dash, so `X-Trace` and `xTrace` are rejected. addExtension's third argument is ExtensionLocation = 'root' | 'info' with a default of 'root'; any other value is used as a field name: an unknown field throws a TypeError, and 'tags' sets the key on an array, where the JSON output drops it. @ApiQuery() and @ApiParam() accept an `extensions` bag whose keys are prefixed for you when they are missing one.
- **Avoid:** @ApiExtension('Trace', {...}) and addExtension('x-trace', value, 'tags').
- **Prefer:** @ApiExtension('x-trace', {...}) and addExtension('x-trace', value, 'info').
- **Checklist:**
  - Every extension key starts with lowercase `x-`
  - addExtension uses 'root' or 'info' (or omits the argument)
  - Extension values are JSON-serializable

```ts
@ApiExtension('x-trace', { enabled: true })
@Controller('cats')
export class CatsController {}

const config = new DocumentBuilder()
  .addExtension('x-owner', { team: 'platform' })
  .addExtension('x-doc', { version: 2 }, 'info')
  .build();
```

- **Source:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/document-builder.ts#L153-L171
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/decorators/api-extension.decorator.ts#L19-L24
- **Also:** https://docs.nestjs.com/openapi/operations.md

## NEST-OAS-BP-020 — Declare shared responses and parameters once on the DocumentBuilder

- **Applies to:** DocumentBuilder.addGlobalResponse() and addGlobalParameters()
- **Severity:** should
- **When:** Every endpoint returns the same error envelope, or every request carries the same header.
- **Guidance:** addGlobalResponse(...responses) groups ApiResponseOptions by `status` (default 'default') and stores them under a symbol key on the document; the explorer reads them back for every operation, so one entry replaces dozens of identical @ApiResponse({ status: 500, ... }) decorators. addGlobalParameters(...parameters) appends the same parameter objects to each operation, and the method's own comment records that examples must be placed under `schema`, since top-level `example`/`examples` are ignored. Both live on the base document produced by DocumentBuilder, so they apply to every createDocument() call that uses that configuration, and a handler-level @ApiResponse or @ApiQuery for the same status/name still takes precedence.
- **Avoid:** Copying @ApiResponse({ status: 500, description: 'Internal server error' }) onto every handler.
- **Prefer:** addGlobalResponse({ status: 500, description: 'Internal server error' }) in the DocumentBuilder chain.
- **Checklist:**
  - Shared error responses are declared once with addGlobalResponse
  - Shared headers/query parameters use addGlobalParameters
  - Parameter examples live under schema, not at the parameter top level

```ts
const config = new DocumentBuilder()
  .setTitle('Cats')
  .addGlobalParameters({ name: 'tenantId', in: 'header' })
  .addGlobalResponse({ status: 500, description: 'Internal server error' })
  .build();
```

- **Source:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/document-builder.ts#L181-L217
- **Also:** https://docs.nestjs.com/openapi/other-features.md

## NEST-OAS-BP-021 — Set the OpenAPI version the features you use actually need

- **Applies to:** DocumentBuilder.setOpenAPIVersion(), @ApiWebhook(), addTag(name, description, externalDocs, options)
- **Severity:** should
- **When:** You use webhooks, tag hierarchy fields (parent/kind) or 3.1/3.2 only keywords.
- **Guidance:** createDocument() reads `config.openapi` and falls back to '3.0.0', and setOpenAPIVersion only accepts a `\d+.\d+.\d+` string, warning `The OpenApi version is invalid. Expecting format "x.x.x"` otherwise. Webhooks exist as a top-level field only since 3.1: with an older version, @ApiWebhook handlers are folded into `paths`, and one that collides with a route logs a warning that it shares its path and method with a route and is left out of the document. From 3.1 the document is converted away from `nullable`; non-standard HTTP methods move under `additionalOperations` only from 3.2 and are dropped from older documents. Tag parent/kind belong to the 3.2 Tag Object and can only be declared through addTag(), never through @ApiTags().
- **Avoid:** Passing { parent: 'Animals' } to addTag() while the document still declares openapi: 3.0.0.
- **Prefer:** setOpenAPIVersion('3.2.0') before using tag hierarchy fields, and '3.1.0' before @ApiWebhook().
- **Checklist:**
  - setOpenAPIVersion is called with an x.y.z version string
  - Webhooks are only used with OpenAPI 3.1 or later
  - Tag hierarchy fields are declared with addTag(), not @ApiTags()

```ts
const config = new DocumentBuilder()
  .setOpenAPIVersion('3.2.0')
  .addTag('Animals', 'Everything about animals', { url: 'https://example.org/animals' }, { kind: 'nav' })
  .addTag('Cats', 'Cat operations', { url: 'https://example.org/cats' }, { parent: 'Animals' })
  .build();
```

- **Source:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/swagger-module.ts#L185-L241
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/document-builder.ts#L69-L82
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/document-builder.ts#L131-L151
- **Also:** https://docs.nestjs.com/openapi/operations.md

## NEST-OAS-BP-022 — Decide where the global prefix lives: document paths or docs URLs

- **Applies to:** SwaggerDocumentOptions.ignoreGlobalPrefix and SwaggerCustomOptions.useGlobalPrefix
- **Severity:** should
- **When:** The app calls app.setGlobalPrefix() and the generated paths or the docs URL do not match the deployed routes.
- **Guidance:** createDocument() prepends the app's global prefix to every scanned path unless `ignoreGlobalPrefix: true`: SwaggerScanner derives `globalPrefix` from getGlobalPrefix(app) and the explorer passes it to routePathFactory.create. setup() is independent: `useGlobalPrefix: true` prefixes the docs path and the definition URLs with the same prefix (`${globalPrefix}${validatePath(path)}`), while jsonDocumentUrl and yamlDocumentUrl default to `${finalPath}-json` and `${finalPath}-yaml`. The UI gets its document from its own path, so it works with either setting; with `ignoreGlobalPrefix: true` its requests go to paths without the prefix and 404 unless a server URL adds it. setBasePath() is deprecated precisely because the prefix is now automatic.
- **Avoid:** setGlobalPrefix('api') with SwaggerModule.setup('api', ...) and no useGlobalPrefix, then expecting the UI under /api/api.
- **Prefer:** Keep document paths prefixed (default) and set useGlobalPrefix: true when the docs belong under the prefix; with ignoreGlobalPrefix: true add the prefix with addServer().
- **Checklist:**
  - Document paths and the docs URL agree about the prefix
  - ignoreGlobalPrefix is only set when paths must not carry it
  - jsonDocumentUrl/yamlDocumentUrl account for the prefix when useGlobalPrefix is on

```ts
app.setGlobalPrefix('api');

const documentFactory = () =>
  SwaggerModule.createDocument(app, config, { ignoreGlobalPrefix: false });

SwaggerModule.setup('docs', app, documentFactory, {
  useGlobalPrefix: true,
  jsonDocumentUrl: 'docs/json',
});
```

- **Source:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/swagger-scanner.ts#L89-L91
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/swagger-module.ts#L540-L558
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/document-builder.ts#L121-L129
- **Also:** https://docs.nestjs.com/openapi/other-features.md
