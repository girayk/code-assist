# Tracing injection tokens from both ends

2026-12-17 · Follow-up to [NestJS core](nestjs-core.md) · [Pack draft](framework-inventory/nestjs.json)

## What Nest resolves

The [provider guide](https://docs.nestjs.com/fundamentals/custom-providers) explains class shorthand, custom tokens and aliases. A class in a providers array normally supplies its own token. A custom provider supplies the key through provide. Injectable metadata alone does not register an implementation.

In Nest v12.7.2 the [Inject decorator](https://github.com/nestjs/nest/blob/v12.7.2/packages/common/decorators/core/inject.decorator.ts#L38-L55) receives the JavaScript argument value. For constructors the [injector](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L683-L691) overlays parameter metadata by index. The [tests](https://github.com/nestjs/nest/blob/v12.7.2/packages/common/test/decorators/inject.decorator.spec.ts#L8-L53) preserve function identity for a function passed directly and distinguish omitted arguments from explicit undefined. Preserve the decorator's design:type fallback for falsy values. Do not infer design:paramtypes for an explicit undefined argument.

The [forward reference branch](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L755-L764) has special deferred semantics. [Local lookup](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L900-L923) checks the registration token and local providers. [Import traversal](https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L988-L1019) uses exports and provider visibility. Retain the actual owning module, re-exports, globals, scope and override context.

## A real helper pattern

At [@nestjs/typeorm 12.0.3](nestjs-ext-typeorm.md), [InjectRepository](https://github.com/nestjs/typeorm/blob/6c21d6b64fec5227b28ae903ab25ecbddb5b17c8/lib/common/typeorm.decorators.ts#L13-L16) passes a helper result into Inject. The [provider registration](https://github.com/nestjs/typeorm/blob/6c21d6b64fec5227b28ae903ab25ecbddb5b17c8/lib/typeorm.providers.ts#L10-L17) uses the same helper to supply provide. Its [implementation](https://github.com/nestjs/typeorm/blob/6c21d6b64fec5227b28ae903ab25ecbddb5b17c8/lib/common/typeorm.utils.ts#L44-L75) depends on entity kind and data source. [Schema tests](https://github.com/nestjs/typeorm/blob/6c21d6b64fec5227b28ae903ab25ecbddb5b17c8/tests/unit/typeorm-utils.spec.ts#L4-L33) assert two valid names and a rejection. The helper illustrates a general tracing need. Its formula belongs only to the applicable integration.

## Proposed analysis

For both the requested key and registration key, follow resolved imports, re-exports, aliases and immutable initializers. For calls, bind arguments to parameters and inspect reachable return expressions without executing project code. Preserve source sites along both paths. An integration can describe a verified helper by package identity, export and version. Never infer a helper's behavior from its spelling.

Compare strings by value and classes, functions and symbols by runtime identity when provable. A helper returning a shared symbol constant preserves its identity. Two separate invocations that each construct a fresh Symbol do not match even with identical labels. An object carrying forwardRef needs separate deferred resolution. Trace useExisting aliases after lookup. For useFactory distinguish the registration key, the factory's own dependencies and its returned value. An unknown result need not hide a known registration key.

A genuinely runtime-dependent branch can still yield a known key if every possible return agrees. Otherwise preserve alternatives and their conditions. Report a missing required provider only after proving absence for every feasible choice in a complete visible scope. A runtime-dependent choice between a match and a miss requires uncertainty with a trace. Do not ask the user to resolve a symbol. A correction for a proven mismatch is to reuse the same exported token at both sites and expose its provider through the appropriate module.

Context7 and DeepWiki assisted discovery. The linked code, tests and assertions were inspected, not run. [Worked cases](framework-inventory/examples.json) are design examples. No engine or project code ran.
