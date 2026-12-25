# NestJS pack research — standalone applications

2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · [V1 evidence policy](../DESIGN.md)

## Distinguish application roots

[NestFactory.createApplicationContext][r1] creates and initializes a context without creating an HTTP listener. [Factory tests][r2] accept inline provider metadata, promised metadata and imported modules. Track the entry point rather than requiring a particular bootstrap filename.

## Proposed fixtures

Compile a standalone worker with no controllers, a metadata object with imports, and a shared provider used by both an HTTP app and a script. Resolve tokens separately for each root. Preserve [explicit shutdown ordering][r3]. A script may explicitly close its context without subscribing to process signals.

No independent V1 block for missing listen(), controller files or a root class named AppModule follows from these examples.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/nest-factory.ts#L204-L233
[r2]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/nest-factory.spec.ts#L182-L216
[r3]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/nest-application-context.ts#L305-L324
