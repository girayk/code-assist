# NestJS pack research — static file routing

2026-12-17 · Independent integration · See the package version below · [V1 evidence policy](../DESIGN.md)

Package snapshot: [`@nestjs/serve-static` 12.1.1](https://github.com/nestjs/serve-static/blob/e54128c564de4f7e318312222338409dfbd0b7aa/package.json) at commit `e54128c564`. This is the inspected manifest version, not a claim about the installed application.

## Express route ownership

The [Express loader][r1] consults exclusions before rendering. [Root and prefix composition][r2] determines which URL the application registers. A static fallback does not by itself establish a duplicate controller route.

The [excluded-route tests][r3] include consecutive requests. [Prefix coverage][r4] exercises separate applications. Resolve the effective adapter and application configuration independently.

## Proposed fixtures

Compare a mounted root, a prefixed application, an excluded API route and a repeated request. No general V1 ban on static fallbacks or wildcard controllers follows. Leave other adapters open until their own tests are examined.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/serve-static/blob/e54128c564de4f7e318312222338409dfbd0b7aa/lib/loaders/express.loader.ts#L30-L58
[r2]: https://github.com/nestjs/serve-static/blob/e54128c564de4f7e318312222338409dfbd0b7aa/lib/loaders/express.loader.ts#L109-L137
[r3]: https://github.com/nestjs/serve-static/blob/e54128c564de4f7e318312222338409dfbd0b7aa/tests/e2e/express-adapter.e2e-spec.ts#L203-L251
[r4]: https://github.com/nestjs/serve-static/blob/e54128c564de4f7e318312222338409dfbd0b7aa/tests/e2e/express-adapter.e2e-spec.ts#L537-L572
