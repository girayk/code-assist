# nest-fastify 12.7.2

These checks apply to @nestjs/platform-fastify 12.7.2. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include multipart, adapter.

https://github.com/nestjs/nest/blob/v12.7.2/packages/platform-fastify/adapters/fastify-adapter.ts#L554-L560
https://github.com/nestjs/nest/blob/v12.7.2/packages/platform-fastify/adapters/fastify-adapter.ts#L1224-L1248
## NEST-UPLOAD-001

MultipartModule.registerAsync() reads options.imports at once, so a call without options throws a TypeError while the module file is loaded.
Pass an async registration options object with a provider.

https://github.com/nestjs/nest/blob/v12.7.2/packages/platform-fastify/multipart/multipart.module.ts#L37-L42

## NEST-UPLOAD-002

listen derives the port from its first argument and rejects a missing or invalid port before Fastify starts listening.
Pass a port, a socket path, or a listen options object.

https://github.com/nestjs/nest/blob/v12.7.2/packages/platform-fastify/adapters/fastify-adapter.ts#L810-L861
https://github.com/nestjs/nest/blob/v12.7.2/packages/platform-fastify/test/adapters/fastify-adapter.spec.ts#L3273-L3286

## NEST-UPLOAD-003

Advisory only. This check cannot block a change.

register() passes its first argument to Fastify, which throws "Plugin must be a function or a promise" for another value. An object with a default function also works.
Pass a Fastify plugin function, for example fastify.register(multipart).

https://github.com/nestjs/nest/blob/v12.7.2/packages/platform-fastify/adapters/fastify-adapter.ts#L1194-L1212
