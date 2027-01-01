# nest-swagger 12.1.3 — auth-and-security

Official best practices for @nestjs/swagger (auth-and-security). Read the linked upstream sources before implementing this area.

## NEST-OAS-BP-012 — Declare the security scheme under the exact name the decorator references

- **Applies to:** @ApiBearerAuth(), @ApiBasicAuth(), @ApiCookieAuth(), @ApiOAuth2(), @ApiSecurity() with DocumentBuilder security helpers
- **Severity:** should
- **When:** An operation declares a security requirement but components.securitySchemes has no matching entry.
- **Guidance:** The decorators only record a requirement object keyed by name; the scheme itself comes from DocumentBuilder. The defaults line up: addBearerAuth(options, name = 'bearer') with @ApiBearerAuth(name = 'bearer'); addBasicAuth(options, name = 'basic') with @ApiBasicAuth(name = 'basic'); addOAuth2(options, name = 'oauth2') with @ApiOAuth2(scopes, name = 'oauth2'); addCookieAuth(cookieName = 'connect.sid', options, securityName = 'cookie') with @ApiCookieAuth(); addApiKey(options, name = 'api_key'). Rename both sides or neither: addSecurity('jwt', { type: 'http', scheme: 'bearer' }) pairs with @ApiSecurity('jwt'). A requirement naming a scheme that is missing from components.securitySchemes leaves the UI with no way to authorize.
- **Avoid:** @ApiBearerAuth('jwt') next to a plain addBearerAuth(), which registers the scheme as 'bearer'.
- **Prefer:** addBearerAuth({ type: 'http', bearerFormat: 'JWT' }, 'jwt') together with @ApiBearerAuth('jwt').
- **Checklist:**
  - Every name used in a security decorator exists in components.securitySchemes
  - Custom names are passed to both the decorator and the DocumentBuilder helper
  - The scheme object declares type and the matching scheme/in/name fields

```ts
const config = new DocumentBuilder()
  .addBearerAuth({ type: 'http', description: 'JWT access token' }, 'bearer')
  .addBasicAuth()
  .build();

@ApiBearerAuth()
@ApiTags('cats')
@Controller('cats')
export class CatsController {}
```

- **Source:** https://docs.nestjs.com/openapi/security.md
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/decorators/api-bearer.decorator.ts#L6-L8
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/document-builder.ts#L237-L249
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/document-builder.ts#L294-L308

## NEST-OAS-BP-013 — Pass OAuth2 scopes as an array of strings

- **Applies to:** @ApiSecurity(name, requirements), @ApiOAuth2(scopes), DocumentBuilder.addSecurityRequirements(name, requirements)
- **Severity:** should
- **When:** An operation or the whole document declares scopes for a requirement.
- **Guidance:** SecurityRequirementObject is Record<string, string[]>. @ApiSecurity(name, requirements = []) stores `{ [name]: requirements }` as-is, and DocumentBuilder.addSecurityRequirements(name, requirements = []) concatenates `{ ...securityRequirement }` into document.security. A bare string is therefore emitted where the OpenAPI Security Requirement Object requires an array, and the document fails validation. Omitting the second argument yields `[]`, which documents the scheme with no scopes. Both helpers also accept a full requirement object, which is copied verbatim: @ApiSecurity({ oauth2: ['pets:write'] }) or addSecurityRequirements({ api_key: [] }).
- **Avoid:** addSecurityRequirements('oauth2', 'pets:write') or @ApiOAuth2('pets:write').
- **Prefer:** @ApiOAuth2(['pets:write']) and addSecurityRequirements('oauth2', ['pets:write']).
- **Checklist:**
  - The scopes argument is always an array
  - Document-level requirements are declared with addSecurityRequirements
  - Per-operation requirements come from @ApiOAuth2 / @ApiSecurity

```ts
const config = new DocumentBuilder()
  .addOAuth2({
    type: 'oauth2',
    flows: {
      implicit: {
        authorizationUrl: 'https://example.org/oauth/authorize',
        scopes: { 'pets:write': 'Write pets' },
      },
    },
  })
  .addSecurityRequirements('oauth2', ['pets:write'])
  .build();
```

- **Source:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/document-builder.ts#L219-L235
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/decorators/api-security.decorator.ts#L9-L17
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/interfaces/open-api-spec.interface.ts#L332-L334

## NEST-OAS-BP-014 — Adjust the built-in schemes through their options argument

- **Applies to:** DocumentBuilder.addBearerAuth(options, name), addOAuth2(options, name), addApiKey(options, name), addCookieAuth(cookieName, options, securityName)
- **Severity:** should
- **When:** The bearer, oauth2 or apiKey scheme needs a different format, description or location.
- **Guidance:** addBearerAuth(options = { type: 'http' }, name = 'bearer') calls addSecurity(name, { scheme: 'bearer', bearerFormat: 'JWT', ...options }), so your options are spread last and override the defaults. The `type: 'http'` is only in the default argument, so repeat it when you pass options. addOAuth2(options, name) pre-seeds `type: 'oauth2'` and `flows: {}`; addApiKey(options, name) pre-seeds `type: 'apiKey'`, `in: 'header'` and `name` (the same string as the component key); addBasicAuth options pre-seed `type: 'http'` and `scheme: 'basic'`; addCookieAuth options pre-seed `type: 'apiKey'`, `in: 'cookie'` and `name: cookieName`. Because the spread wins, `{ ...options }` can override `type` or `scheme` into an inconsistent combination, so pass only the fields you mean to change or use addSecurity(name, options) for anything unusual.
- **Avoid:** addBearerAuth({ scheme: 'basic' }) to document basic auth instead of addBasicAuth().
- **Prefer:** addBearerAuth({ type: 'http', bearerFormat: 'opaque', description: 'API token' }) to tweak the bearer scheme.
- **Checklist:**
  - Scheme-specific fields are passed through the helper's options argument
  - type/scheme fields are not overridden into a hybrid definition
  - addSecurity() is used for schemes with no dedicated helper

```ts
const config = new DocumentBuilder()
  .addBearerAuth({ type: 'http', bearerFormat: 'JWT', description: 'Access token' })
  .addApiKey({ type: 'apiKey' }, 'x-api-key')
  .addCookieAuth('session-id')
  .build();
```

- **Source:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/document-builder.ts#L237-L249
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/document-builder.ts#L265-L278
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/document-builder.ts#L280-L308

## NEST-OAS-BP-015 — Shape the served document per request with `patchDocumentOnRequest`

- **Applies to:** SwaggerCustomOptions.patchDocumentOnRequest
- **Severity:** should
- **When:** Tenants, environments or roles need a different view of the same generated document.
- **Guidance:** patchDocumentOnRequest runs for every documentation response. serveSwaggerInitJs awaits `swaggerOptions.patchDocumentOnRequest(req, res, document)` before buildSwaggerInitJS, and serveDefinitions awaits it before JSON.stringify for the JSON route and jsyaml.dump for the YAML route, so it can be async. It has to be a function: a truthy non-function value throws on the first documentation request. Always return the document (or a Promise of it); the returned object is what gets serialized. Keep the hook pure and cheap, because it runs on every request to swagger-ui-init.js and to the definition URLs.
- **Avoid:** patchDocumentOnRequest: true or a pre-built document returned unchanged on every request.
- **Prefer:** patchDocumentOnRequest: (req, res, document) => ({ ...document, servers: [{ url: tenantBaseUrl(req) }] })
- **Checklist:**
  - patchDocumentOnRequest is a function returning the document
  - Async work inside it is awaited by the caller
  - The operation is cheap enough to run on every documentation request

```ts
SwaggerModule.setup('api', app, documentFactory, {
  patchDocumentOnRequest: async (req, res, document) => {
    const tenant = tenantOf(req);
    return {
      ...document,
      servers: [{ url: `https://${tenant}.example.com` }],
    };
  },
});
```

- **Source:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/interfaces/swagger-custom-options.interface.ts#L56-L67
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/swagger-module.ts#L378-L398
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/swagger-module.ts#L483-L503

## NEST-OAS-BP-016 — Choose between document-wide and per-operation security on purpose

- **Applies to:** DocumentBuilder.addSecurityRequirements() versus @ApiSecurity/@ApiBearerAuth on classes and handlers
- **Severity:** should
- **When:** Only some endpoints require credentials, or one endpoint needs a different scheme than the rest.
- **Guidance:** addSecurityRequirements() appends to the document-level `security` array, which covers every operation that does not declare its own. @ApiSecurity (and the @ApiBearerAuth/@ApiBasicAuth/@ApiCookieAuth/@ApiOAuth2 shortcuts that call it) are class and method decorators: exploreGlobalMetadata reads the class-level record and merges it into each operation of that controller. A method-level record is added to it, and the entries are alternatives, so either scheme is enough. Under OpenAPI semantics an operation-level security array replaces the document-level one rather than adding to it, which is what the transformer comment states when two route patterns collapse onto one path and it has to merge requirements. So an endpoint that declares one scheme loses a document-wide requirement unless you repeat it.
- **Avoid:** addSecurityRequirements('bearer') plus one @ApiSecurity('api_key') endpoint, expecting both to apply there.
- **Prefer:** @ApiSecurity on each controller that needs it, or document-level security with explicit per-operation overrides that repeat everything.
- **Checklist:**
  - Document-level requirements are intentional and repeated on overridden operations
  - Class-level decorators cover a whole controller
  - Every decorated name exists in components.securitySchemes

```ts
const config = new DocumentBuilder()
  .addBearerAuth()
  .addApiKey()
  .addSecurityRequirements('bearer')
  .build();

@Controller('hooks')
export class HooksController {
  // This endpoint replaces the document requirement with api_key only.
  @ApiSecurity('api_key')
  @Get('webhooks')
  list() {}
}
```

- **Source:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/swagger-explorer.ts#L345-L361
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/swagger-transformer.ts#L86-L106
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/decorators/api-security.decorator.ts#L9-L41
- **Also:** https://docs.nestjs.com/openapi/security.md
