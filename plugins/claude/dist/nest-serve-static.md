# nest-serve-static 12.1.1

These checks apply to @nestjs/serve-static 12.1.1. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include staticAssets.

https://github.com/nestjs/serve-static/blob/e54128c564de4f7e318312222338409dfbd0b7aa/lib/loaders/express.loader.ts#L30-L58
https://github.com/nestjs/serve-static/blob/e54128c564de4f7e318312222338409dfbd0b7aa/lib/loaders/express.loader.ts#L109-L137
https://github.com/nestjs/serve-static/blob/e54128c564de4f7e318312222338409dfbd0b7aa/tests/e2e/express-adapter.e2e-spec.ts#L203-L251
## NEST-STATIC-001

ServeStaticModule.forRootAsync() reads its options immediately and throws a TypeError when they are null or undefined.
Pass asynchronous module options such as a useFactory configuration.

https://github.com/nestjs/serve-static/blob/e54128c564de4f7e318312222338409dfbd0b7aa/lib/serve-static.module.ts#L45-L55

## NEST-STATIC-002

Advisory only. This check cannot block a change.

A supplied transformIndexHtml option is invoked as a function for the SPA fallback response.
Pass a function (indexHtml, req) => html, or omit transformIndexHtml.

https://github.com/nestjs/serve-static/blob/e54128c564de4f7e318312222338409dfbd0b7aa/lib/loaders/express.loader.ts#L45-L64
