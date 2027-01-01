# nestjs 12.7.2

These checks apply to @nestjs/core 12.7.2. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include module, globalModule, injectable, controller, requestParameter, response, responseStream, guard, pipe, interceptor, filter, authorizationMetadata, serialization, logging, validation, globalEnhancer, applicationContext, httpAdapter, providerLookup, executionContext, middleware, asyncContext, discovery, lazyModule, versioning, rpcFilter.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L683-L723
https://github.com/nestjs/nest/blob/v12.7.2/packages/common/decorators/core/inject.decorator.ts#L52-L65
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/metadata-scanner.ts#L80-L121
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/compiler.ts#L24-L26
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L265-L353
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/container.ts#L233-L245
https://docs.nestjs.com/fundamentals/circular-dependency
https://github.com/nestjs/nest/tree/v12.7.2/packages/common/decorators
https://github.com/nestjs/nest/tree/v12.7.2/packages/core
https://github.com/nestjs/nest/blob/v12.7.2/packages/common/interfaces/exceptions/rpc-exception-filter.interface.ts#L10-L19
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/nest-factory.ts#L289-L306
https://github.com/nestjs/nest/blob/v12.7.2/packages/common/constants.ts#L1-L6
## NEST-DI-006

A required constructor token must resolve in the module context. Inherited explicit tokens survive unless overridden at the same position. Optional flags follow the constructor metadata owner.
Register the requested token locally or import a module that exports it.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L892-L955
https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/optional-factory-provider-dep.spec.ts#L79-L96

## NEST-DI-009

A provider cannot directly require its own registration token. An explicit injection key takes precedence over a matching type annotation.
Remove the direct self-dependency or inject a different registered token.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L901-L910
https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/injector.spec.ts#L237-L246

## NEST-MOD-001

An injectable class cannot be listed as an imported module.
Register the provider in providers or import its module.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L225-L235
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L530-L536

## NEST-MOD-002

A controller cannot be listed as an imported module.
Move the controller to controllers.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L236-L242
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L537-L543

## NEST-MOD-003

An exception filter class cannot be listed as an imported module.
Remove the filter from imports and bind it in its intended context.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L243-L245
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L544-L550

## NEST-LIFE-001

enableShutdownHooks() throws a TypeError for a nonempty string, an object or a number instead of a list of signals, and for a list that contains null or undefined.
Pass an array of signal names without null entries or omit the argument.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/nest-application-context.ts#L376-L380

## NEST-DISCOVERY-001

getProviders() and getControllers() throw a TypeError for null options and for an include filter that is not an array.
Supply an options object with an array of module classes or omit the filter.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/discovery/discovery-service.ts#L85-L158

## NEST-LAZY-001

load() rejects with a TypeError when its argument is not a callable loader or the loader returns no module.
Pass a callback returning a module class or a dynamic module definition.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/lazy-module-loader/lazy-module-loader.ts#L31-L39

## NEST-DI-002

Static access cannot retrieve a request provider.
Use resolve() with the intended context.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/abstract-instance-resolver.ts#L22-L35
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/nest-application-context.spec.ts#L762-L783

## NEST-DI-003

Static access cannot retrieve a transient provider.
Use resolve() with the intended context.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/abstract-instance-resolver.ts#L22-L35
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/nest-application-context.spec.ts#L785-L805

## NEST-HTTP-004

Each signing secret must be a non-empty string.
Supply a non-empty signing key or list of keys.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/helpers/cookies/cookie-signer.ts#L25-L36
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/nest-application.spec.ts#L42-L66

## NEST-HTTP-002

Security hooks must precede initialization.
Register this hook before init or listen.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/nest-application.ts#L692-L714
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/nest-application.spec.ts#L655-L707

## NEST-HTTP-003

Each security hook is enabled at most once.
Combine settings in one registration.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/nest-application.ts#L692-L714
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/nest-application.spec.ts#L797-L837

## NEST-ROUTE-001

Duplicate routes abort initialization under the error policy.
Change the conflicting verb or path.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/route-conflict-detector.ts#L287-L316
https://github.com/nestjs/nest/blob/v12.7.2/integration/route-conflict/e2e/conflict-policy.spec.ts#L205-L264

## NEST-ROUTE-002

An earlier parameter route shadows a literal sibling under declaration order and an explicit shadow error policy.
Separate the matching domains, or keep the literal path after the parameter path and set routeResolutionStrategy: 'specificity'. Registering the literal path first does not help: the policy reports overlapping paths in either order.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/nest-application.ts#L244-L351
https://github.com/nestjs/nest/blob/v12.7.2/integration/route-conflict/e2e/conflict-policy.spec.ts#L64-L204

## NEST-RESP-001

Native response mode requires sending a response.
Send the response or enable passthrough and return the body.

https://docs.nestjs.com/controllers

## NEST-RESP-002

A server-sent events handler must produce an Observable after awaiting its result.
Return an Observable of events or a promise that resolves to one.

https://docs.nestjs.com/http/server-sent-events
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/router/router-response-controller.spec.ts#L849-L869

## NEST-CTRL-002

Registered HTTP controllers require path metadata.
Add @Controller() to the intended controller or remove it from controllers.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/router-explorer.ts#L129-L139
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/router/router-explorer.spec.ts#L482-L497

## NEST-CTRL-003

Host array entries must be strings or regular expressions.
Use a host string or regular expression for each controller host.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/router-explorer.ts#L360-L391
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/router/router-explorer.spec.ts#L695-L720

## NEST-MW-001

Truthy middleware entries must be functions or classes.
Pass a middleware class or function to apply().

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/middleware/utils.ts#L283-L293
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/middleware/builder.spec.ts#L87-L106

## NEST-CTX-001

Plain application metadata accepts only imports, exports, controllers and providers.
Correct the metadata property name or move application options to the options argument.

https://github.com/nestjs/nest/blob/v12.7.2/packages/common/utils/validate-module-keys.util.ts#L8-L23
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/nest-factory.spec.ts#L182-L235

## NEST-GLOBAL-001

A guard class registered as a value must itself expose callable canActivate.
Use useClass to construct the guard, or supply an instance.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/helpers/assert-enhancer.ts#L9-L31
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L863-L878

## NEST-GLOBAL-002

A non-null guard factory result must provide callable canActivate.
Return a guard instance implementing canActivate.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L809-L822
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L879-L886

## NEST-GLOBAL-003

A static global guard cannot depend on a request-scoped provider.
Mark the guard class with @Injectable({ scope: Scope.REQUEST }), or set scope: Scope.REQUEST on its useClass or factory provider. A useExisting alias must point at a class marked that way.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L767-L797
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L768-L815

## NEST-PRV-001

A token registration needs an accepted binding.
Supply useClass, useFactory, useExisting or an explicit useValue.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/module.ts#L310-L351
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/module.spec.ts#L185-L215

## NEST-MOD-009

Exported tokens must identify local providers or imported modules.
Export a local provider or re-export its imported module.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/module.ts#L492-L508
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/module.spec.ts#L581-L606

## NEST-CIRC-002

Required factory inputs cannot depend on one another in a closed cycle.
Break the factory dependency ring by extracting a shared input.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L226-L235
https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/circular-custom-providers.spec.ts#L56-L66

## NEST-CIRC-003

Required factory inputs cannot depend on one another in a closed cycle.
Break the factory dependency ring by extracting a shared input.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L226-L235
https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/circular-custom-providers.spec.ts#L68-L79

## NEST-MOD-004

An active module cannot contain undefined in imports.
Remove the entry from imports or supply its intended runtime value.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L177-L182
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L1123-L1132

## NEST-MOD-005

An active module cannot contain null in imports.
Remove the entry from imports or supply its intended runtime value.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L183-L190
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L1133-L1142

## NEST-MOD-006

An active module cannot contain undefined in providers.
Remove the entry from providers or supply its intended runtime value.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L287-L298
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L1144-L1164

## NEST-MOD-007

An active module cannot contain undefined in controllers.
Remove the entry from controllers or supply its intended runtime value.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L312-L320
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L1144-L1164

## NEST-MOD-008

An active module cannot contain undefined in exports.
Remove the entry from exports or supply its intended runtime value.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L342-L354
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L1144-L1164

## NEST-DI-001

Each factory injection position needs a non-null token. Sparse slots also fail.
Provide the intended token or remove the slot and adjust the factory parameters.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L650-L680
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/injector.spec.ts#L2563-L2610

## NEST-NODE-001

Advisory only. This check cannot block a change.

The declared Node.js range has no overlap with this release of @nestjs/core.
Allow a compatible Node.js release or select a compatible version of NestJS.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/package.json

## NEST-GUARD-001

Each decorator item must be a function or expose callable canActivate.
Pass a class, function or object with canActivate().

https://github.com/nestjs/nest/blob/v12.7.2/packages/common/decorators/core/use-guards.decorator.ts#L35-L54
https://github.com/nestjs/nest/blob/v12.7.2/packages/common/test/decorators/use-guards.decorator.spec.ts#L39-L61

## NEST-PIPE-001

UsePipes accepts a function or an object with callable transform. Nullish items, primitives, lists and explicit noncallable members can block. A missing member on an object is advisory.
Pass a class, function or object with transform().

https://docs.nestjs.com/pipes
https://github.com/nestjs/nest/blob/v12.7.2/packages/common/test/decorators/use-pipes.decorator.spec.ts#L30-L43

## NEST-INT-001

Each decorator item must be a function or expose callable intercept.
Pass a class, function or object with intercept().

https://github.com/nestjs/nest/blob/v12.7.2/packages/common/decorators/core/use-interceptors.decorator.ts#L35-L67
https://github.com/nestjs/nest/blob/v12.7.2/packages/common/test/decorators/use-interceptors.decorator.spec.ts#L31-L53

## NEST-FILTER-001

UseFilters accepts a function or an object with callable catch. Nullish items, primitives, lists and explicit noncallable members can block. A missing member on an object is advisory.
Pass a class, function or object with catch().

https://docs.nestjs.com/exception-filters
https://github.com/nestjs/nest/blob/v12.7.2/packages/common/test/decorators/exception-filters.decorator.spec.ts#L33-L40

## NEST-GUARD-002

Each non-null global value must expose callable canActivate.
Pass an instance with canActivate().

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/application-config.ts#L114-L123
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/application-config.spec.ts#L106-L137

## NEST-PIPE-002

Each non-null global value must expose callable transform.
Pass an instance with transform().

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/application-config.ts#L69-L78
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/application-config.spec.ts#L106-L137

## NEST-INT-002

Each non-null global value must expose callable intercept.
Pass an instance with intercept().

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/application-config.ts#L100-L109
https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/application-config.spec.ts#L106-L137

## NEST-PIPE-003

ParseEnumPipe throws during construction if its enum argument is missing or falsy.
Pass the enum object as the first argument to ParseEnumPipe.

https://github.com/nestjs/nest/blob/v12.7.2/packages/common/pipes/parse-enum.pipe.ts#L43-L51
https://github.com/nestjs/nest/blob/v12.7.2/packages/common/test/pipes/parse-enum.pipe.spec.ts#L58-L66

## NEST-VALIDATE-001

Advisory only. This check cannot block a change.

A truthy StandardSchemaValidationPipe exceptionFactory option must be callable when validation produces issues.
Provide an exception factory function or omit the option to use the built-in factory.

https://github.com/nestjs/nest/blob/v12.7.2/packages/common/pipes/standard-schema-validation.pipe.ts

## NEST-SERIALIZE-002

Advisory only. This check cannot block a change.

A truthy default schema must expose a callable ~standard.validate when the interceptor serializes a response with that schema.
Provide a Standard Schema with a callable ~standard.validate.

https://github.com/nestjs/nest/blob/v12.7.2/packages/common/serializer/standard-schema-serializer.interceptor.ts

## NEST-VALIDATE-002

Advisory only. This check cannot block a change.

A truthy ValidationPipe exceptionFactory option must be callable when validation produces errors.
Provide an exception factory function or omit the option to use the built-in factory.

https://github.com/nestjs/nest/blob/v12.7.2/packages/common/pipes/validation.pipe.ts

## NEST-SERIALIZE-001

Advisory only. This check cannot block a change.

An explicitly constructed ClassSerializerInterceptor needs a reflector to retrieve handler and controller options.
Pass a Reflector instance as the first argument.

https://github.com/nestjs/nest/blob/v12.7.2/packages/common/serializer/class-serializer.interceptor.ts

## NEST-CONTEXT-001

ExecutionContextHost.switchToHttp().getRequest() throws if the host was constructed with nullish arguments.
Pass the handler argument array as the first constructor argument.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/helpers/execution-context-host.ts#L38-L55

## NEST-REFLECTOR-001

Reflector.getAllAndOverride() iterates its targets argument and throws a TypeError when it is null or undefined.
Pass an array of metadata targets, such as the handler and controller.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/services/reflector.service.ts#L264-L275

## NEST-REFLECTOR-002

Reflector.get() reads KEY from its first argument and throws a TypeError when it is null or undefined.
Pass a metadata key or a decorator created by Reflector.createDecorator.

https://github.com/nestjs/nest/blob/v12.7.2/packages/core/services/reflector.service.ts#L120-L129

## NEST-ASYNC-CONTEXT-001

AsyncLocalStorage.run() calls its second argument, so a value that is not a function throws a TypeError.
Pass the function that should run with the specified store.

https://nodejs.org/docs/latest-v22.x/api/async_context.html#asynclocalstoragerunstore-callback-args

## NEST-ASYNC-CONTEXT-002

AsyncLocalStorage.exit() calls its first argument, so a value that is not a function throws a TypeError.
Pass the function that should run outside the current store.

https://nodejs.org/docs/latest-v22.x/api/async_context.html#asynclocalstorageexitcallback-args

## NEST-LOG-001

Logger.overrideLogger() throws for an instance of a class that extends Logger.
Extend ConsoleLogger or supply a logger implementation.

https://github.com/nestjs/nest/blob/v12.7.2/packages/common/services/logger.service.ts#L304-L309

## Best practices

Architectural and usage practices backed by official upstream documentation for @nestjs/core. Follow these before designing schemas, modules, or integrations.

### Core practices

#### NEST-BP-001 — Resolve every dependency through providers, imports and exports

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** must
- **When:** One module injects a token that another module owns, or you are tempted to register the same class in two modules.
- **Guidance:** Nest resolves tokens per module. A token is visible inside its own module and inside any module that imports a module exporting it; the only exception is a module marked `@Global()`, whose exports are visible everywhere. Declare each injectable in the `providers` array of exactly one module, list the tokens importers need in `exports`, and have consumers name that module in `imports`. Re-exporting a whole module (`exports: [OtherModule]`) is the only transitive exposure. Controllers are never injectable through exports, and a missing export surfaces at bootstrap as `UnknownDependenciesException`. Keep the export surface minimal: every exported token is a public contract. Prefer constructor injection so the dependency is visible in the module graph and validated at startup instead of at first request.
- **Avoid:** Injecting a class owned by a module that does not export it, or listing a provider or controller class directly in `imports`.
- **Prefer:** Owner module: `providers: [CatsService], exports: [CatsService]`. Consumer module: `imports: [CatsModule]`.
- **Checklist:**
  - Each injectable appears in exactly one `providers` array.
  - Every token a consumer injects is exported by the owning module.
  - Consumers list the owning module (or a module re-exporting it) in `imports`.
  - No provider, controller or filter class is listed in `imports`.

```ts
// cats/cats.module.ts
@Module({
  providers: [CatsService],
  exports: [CatsService],
})
export class CatsModule {}

// orders/orders.module.ts
@Module({
  imports: [CatsModule],
  providers: [OrdersService],
})
export class OrdersModule {}

@Injectable()
export class OrdersService {
  constructor(private readonly cats: CatsService) {}
}
```

- **Source:** https://docs.nestjs.com/modules.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/injector/injector.ts#L893-L927
- **Also:** https://docs.nestjs.com/providers.md

#### NEST-BP-002 — Redeclare @Optional() on any subclass constructor that redeclares parameters

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** must
- **When:** A subclass declares its own constructor and the parent constructor has parameters marked `@Optional()`.
- **Guidance:** Since v12, Nest reads optional markers from the class that declares the constructor it instantiates. A subclass with no constructor of its own still inherits the parent's parameter types and `@Optional()` flags (12.1+). A subclass that writes its own constructor does not: the parent's markers are gone, so a parameter that used to resolve to `undefined` now fails bootstrap with `UnknownDependenciesException`. Either keep the inherited constructor by not declaring one, or repeat `@Optional()` on the redeclared parameters. Treat the exception as a real finding — silently injecting `undefined` was the bug, not the fix.
- **Avoid:** Relying on `@Optional()` markers inherited from a parent constructor after redeclaring the constructor.
- **Prefer:** Not declaring a constructor in the subclass, or repeating `@Optional()` for every optional parameter.
- **Checklist:**
  - Every subclass that declares a constructor repeats the `@Optional()` markers it relies on.
  - Optional parameters are typed as possibly `undefined` and guarded before use.
  - Bootstrap tests cover the subclass with the optional dependency absent.

```ts
@Injectable()
class Base {
  constructor(@Optional() readonly options?: BaseOptions) {}
}

@Injectable()
class Child extends Base {
  constructor(@Optional() options?: BaseOptions) {
    super(options);
  }
}
```

- **Source:** https://docs.nestjs.com/migration-guide.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/injector/injector.ts#L693-L720
- **Also:** https://docs.nestjs.com/faq/common-errors.md

#### NEST-BP-003 — Configure global prefix, versioning and request-level security before init()

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** must
- **When:** The bootstrap function sets a global prefix, enables versioning, or enables security headers / CSRF protection.
- **Guidance:** `app.init()` registers parser middleware, module middleware and routes in that order, so anything that changes how routes are matched or which hooks precede them has to be configured before it runs. `setGlobalPrefix()` and `enableVersioning()` mutate the application config that route resolution reads; `useSecurityHeaders()` and `enableCsrfProtection()` install adapter hooks that must sit ahead of the routes. Nest enforces this for the security hooks: calling one after `init()` or `listen()`, or calling it twice, throws. `listen()` calls `init()` for you when the app is not initialized yet, so call configuration first and `listen()` last.
- **Avoid:** Calling `enableVersioning()`, `setGlobalPrefix()` or a security hook after `app.init()` / `app.listen()` has started.
- **Prefer:** One bootstrap function: create app, configure prefix/versioning/hooks, then `await app.listen(port)`.
- **Checklist:**
  - Global prefix and versioning are set before `init()` or `listen()`.
  - Each security hook is enabled at most once, with all its options in one call.
  - Any route excluded from the prefix is listed in the `exclude` option.

```ts
const app = await NestFactory.create(AppModule);
app.setGlobalPrefix('api', { exclude: ['health'] });
app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
app.useSecurityHeaders(); // also removes X-Powered-By by default
app.enableCsrfProtection();
await app.listen(3000);
```

- **Source:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/nest-application.ts#L700-L714
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/nest-application.ts#L196-L231
- **Also:** https://docs.nestjs.com/faq/global-prefix.md

#### NEST-BP-004 — Break module and provider cycles with forwardRef() on both sides

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** Two modules import each other, or two providers inject each other.
- **Guidance:** A circular import leaves the class unset at decoration time: in CommonJS output Nest reports an undefined module or dependency, in ESM the file fails with `ReferenceError: Cannot access 'X' before initialization`. In ESM the emitted constructor type also reads the class, so wrap it (`type WrapperType<T> = T`). `forwardRef()` defers reading the reference until scanning, and must be applied on both sides for module imports and for constructor injections. Circular relationships between custom providers (factories) are not supported at all, because a factory function cannot be called twice — extract the shared input instead. Prefer removing the cycle: move the shared token into a third module that both sides import. `forwardRef` is an escape hatch, and each hop makes the graph harder to reason about and to test.
- **Avoid:** Wrapping only one side in `forwardRef()`, or trying to break a factory-to-factory cycle with `forwardRef()`.
- **Prefer:** A shared third module owning the common provider, or restructuring so the dependency points one way.
- **Checklist:**
  - Module-level cycles use `forwardRef(() => OtherModule)` in both `imports` arrays.
  - Constructor-level cycles use `@Inject(forwardRef(() => Other))` on both sides.
  - No factory provider participates in a dependency cycle.

```ts
export type WrapperType<T> = T;

@Module({ imports: [forwardRef(() => CatsModule)], providers: [CommonService] })
export class CommonModule {}

@Injectable()
export class CatsService {
  constructor(
    @Inject(forwardRef(() => CommonService))
    private readonly common: WrapperType<CommonService>,
  ) {}
}
```

- **Source:** https://docs.nestjs.com/fundamentals/circular-dependency.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/scanner.ts#L498-L509
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/injector/injector.ts#L227-L234
- **Also:** https://docs.nestjs.com/recipes/swc.md

#### NEST-BP-005 — Register global enhancers with APP_GUARD, APP_PIPE, APP_INTERCEPTOR and APP_FILTER

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** must
- **When:** A guard, pipe, interceptor or filter must apply to every route and needs injected dependencies.
- **Guidance:** Registering an instance with `app.useGlobalGuards()` and friends bypasses the container: the enhancer gets no constructor injection, no scope and no lifecycle hooks. Binding the enhancer through a provider token in a module (`APP_GUARD`, `APP_PIPE`, `APP_INTERCEPTOR`, `APP_FILTER`) makes the container create it, so it can inject services and be shared. The token accepts `useClass`, `useExisting` and `useFactory`; the value must expose the real method (`canActivate`, `transform`, `intercept`), otherwise bootstrap throws; a filter without `catch` is skipped with a warning. A static global enhancer also cannot depend on a request-scoped provider: give the enhancer itself request scope instead of mixing the two. Guards, pipes and interceptors run after module middleware, so they never run for requests rejected in middleware; a global filter still handles an exception thrown there.
- **Avoid:** `app.useGlobalGuards(new RolesGuard(rolesService))` in a module that also needs DI, or a static `APP_GUARD` that injects a request-scoped service.
- **Prefer:** `{ provide: APP_GUARD, useClass: RolesGuard }` in the root module's `providers`.
- **Checklist:**
  - Global enhancers are provided through `APP_*` tokens, not instantiated by hand.
  - The bound class or factory result implements the enhancer method for its token.
  - Enhancers that need per-request state are themselves request-scoped.

```ts
@Module({
  providers: [
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_PIPE, useClass: ValidationPipe },
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
```

- **Source:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/scanner.ts#L767-L797
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/helpers/assert-enhancer.ts#L21-L57
- **Also:** https://docs.nestjs.com/faq/request-lifecycle.md

#### NEST-BP-006 — Declare literal routes before parametric ones and opt in to route-conflict diagnostics

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** A controller has both literal and parametric paths such as `/users/me` and `/users/:id`.
- **Guidance:** Nest registers routes in declaration order by default. On order-sensitive adapters (Express and the Node adapter), an earlier parametric route matches first and silently shadows a later literal one. v12 adds two opt-in options on `NestFactory.create`: `routeConflictPolicy` with per-kind levels `'off' | 'warn' | 'error'` for `duplicate` and `shadow` conflicts, and `routeResolutionStrategy` (`'declaration'` default or `'specificity'`), which registers literal segments before parametric and wildcard ones. Both default to the previous behavior. In declaration order `shadow` reports every overlap, also when the literal route comes first; with `'specificity'` it leaves out the overlaps that the ordering resolves. When a policy is set, Nest collects routes first and throws one aggregated `RouteConflictException` for every `'error'` conflict.
- **Avoid:** Relying on declaration order to disambiguate overlapping patterns, or enabling `error` policy without fixing the overlaps it reports.
- **Prefer:** Declaring literal paths first, plus `routeConflictPolicy: { duplicate: 'error', shadow: 'warn' }` in CI.
- **Checklist:**
  - Literal paths are declared before parametric siblings.
  - `routeConflictPolicy` is set for at least `duplicate: 'error'` in the bootstrap.
  - If `routeResolutionStrategy: 'specificity'` is used, e2e tests confirm the intended winner.

```ts
const app = await NestFactory.create(AppModule, {
  routeConflictPolicy: { duplicate: 'error', shadow: 'warn' },
  routeResolutionStrategy: 'specificity',
});
```

- **Source:** https://docs.nestjs.com/controllers.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/common/interfaces/router-options.interface.ts#L7-L30
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/router/route-conflict-detector.ts#L291-L316

#### NEST-BP-007 — Keep providers statically scoped unless a shorter lifetime is required

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** You are about to decorate a provider with `Scope.REQUEST` or `Scope.TRANSIENT`, or a provider starts depending on one.
- **Guidance:** Default-scoped providers are instantiated once and shared; Nest builds the whole dependency tree at bootstrap and static access (`app.get()`, `ModuleRef.get()`) works. Request scope bubbles up: any provider that injects a request-scoped dependency becomes request-scoped itself, and so does every controller above it. Request-scoped classes get no lifecycle hooks; a transient instance injected into a singleton does. Neither has a shared instance, and `get()` on them throws `InvalidClassScopeException` — use `resolve()` with a context id instead. Transient scope creates one instance per consumer, which multiplies memory and hides shared state bugs. Before scoping a provider, ask whether the per-request value (request object, tenant, trace) can be passed as an argument or read from a request-scoped holder instead.
- **Avoid:** Marking a repository or service `Scope.REQUEST` so that one method can read the request object.
- **Prefer:** Default scope plus explicit arguments, or a narrow request-scoped provider injected only where needed.
- **Checklist:**
  - Each `Scope.REQUEST` / `Scope.TRANSIENT` provider has a documented per-request need.
  - Static access to scoped providers uses `resolve()` with a context id, not `get()`.
  - No singleton depends on a scoped provider without accepting the scope change.

```ts
@Injectable()            // singleton, shared
export class CatsService {}

@Injectable({ scope: Scope.REQUEST })   // one instance per request
export class RequestContextService {
  constructor(@Inject(REQUEST) private readonly req: unknown) {}
}
```

- **Source:** https://docs.nestjs.com/fundamentals/injection-scopes.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/injector/abstract-instance-resolver.ts#L22-L40
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/injector/instance-wrapper.ts#L483-L517

### Topic guides

Before working on a topic below, use Read on the corresponding topic guide next to this file:

#### modules-and-di (`nestjs/modules-and-di.md`)

- **NEST-BP-008**: Export the smallest token set a module's importers actually need
- **NEST-BP-009**: Use @Global() only for infrastructure imported once from the root
- **NEST-BP-010**: Return a complete dynamic module object from static forRoot/forFeature methods
- **NEST-BP-011**: Alias a provider with useExisting instead of registering the class again
- **NEST-BP-012**: Use ModuleRef for late-bound lookups and resolve() for scoped providers
- **NEST-BP-013**: Defer rarely used feature modules with LazyModuleLoader

#### request-lifecycle (`nestjs/request-lifecycle.md`)

- **NEST-BP-014**: Bind middleware through NestModule.configure() with explicit forRoutes and exclude
- **NEST-BP-015**: Return the response body instead of writing to the native response
- **NEST-BP-016**: Place logic in the lifecycle stage that matches when it must run
- **NEST-BP-017**: Keep interceptors inside the RxJS chain and return a real Observable
- **NEST-BP-018**: Enable versioning once, on the application, and mark neutral routes explicitly
- **NEST-BP-019**: Stream by returning a generator, a stream or an @Sse() Observable, not through manual res writes

#### guards-pipes-interceptors (`nestjs/guards-pipes-interceptors.md`)

- **NEST-BP-020**: Make guards fail closed and return a boolean, promise or observable
- **NEST-BP-021**: Read metadata with getAllAndOverride over the handler and its class
- **NEST-BP-022**: Configure ValidationPipe with whitelist, transform and an explicit errorFormat
- **NEST-BP-023**: Prefer a Standard Schema per parameter for schema-first validation in v12
- **NEST-BP-024**: Use the built-in Parse* pipes for route parameters instead of hand-rolled parsing
- **NEST-BP-025**: Keep pipes pure, synchronous where possible, and unaware of unrelated arguments

#### exception-filters (`nestjs/exception-filters.md`)

- **NEST-BP-026**: Throw HttpException subclasses instead of inventing ad-hoc error handling in controllers
- **NEST-BP-027**: Rely on first-match filter selection and bind Catch() to specific types
- **NEST-BP-028**: Write context-agnostic filters through ArgumentsHost
- **NEST-BP-029**: Attach a stable errorCode to HttpException responses in v12
- **NEST-BP-030**: Let the built-in filter map http-errors shaped errors and keep internal errors opaque

#### providers-and-scopes (`nestjs/providers-and-scopes.md`)

- **NEST-BP-031**: Mark request-scoped providers durable when they may be shared across requests
- **NEST-BP-032**: Carry per-request context in an explicit holder instead of spreading REQUEST injection
- **NEST-BP-033**: Release per-request resources in an interceptor's finalize(), not in a lifecycle hook
- **NEST-BP-034**: Declare factory dependencies in the inject array and mark optional ones explicitly
- **NEST-BP-035**: Pick the custom-provider shape that matches the value's lifetime

#### shutdown-and-performance (`nestjs/shutdown-and-performance.md`)

- **NEST-BP-036**: Enable shutdown hooks and implement the teardown interfaces in the right order
- **NEST-BP-037**: Close the application once and await the shared shutdown promise
- **NEST-BP-038**: Choose return503OnClosing and forceCloseConnections deliberately
- **NEST-BP-039**: Keep onModuleInit small and move cross-module readiness to onApplicationBootstrap
- **NEST-BP-040**: Keep the request path allocation-light: no per-request validators, no scoped singletons

#### testing-and-v12 (`nestjs/testing-and-v12.md`)

- **NEST-BP-041**: Use a standalone application context for CLIs, workers and hook tests
- **NEST-BP-042**: Set abortOnError: false where a bootstrap failure must surface as an error
- **NEST-BP-043**: Respect the v12 ESM runtime floor and import extensions
- **NEST-BP-044**: Use StandardSchemaSerializerInterceptor with @SerializeOptions({ schema }) in v12
- **NEST-BP-045**: Control startup logging with bufferLogs, autoFlushLogs and useLogger

## Additional evidence for @nestjs/core 12.6.3

Requires @nestjs/common 12.6.3.
Only the rules below have blocking evidence for this combination. Other findings are advisory.
NEST-CTRL-003 does not apply. https://github.com/nestjs/nest/blob/v12.6.3/packages/core/router/router-explorer.ts#L368-L383
NEST-MW-001 does not apply. https://github.com/nestjs/nest/blob/v12.6.3/packages/core/middleware/utils.ts#L230-L233

### NEST-DI-006

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/injector/injector.ts#L866-L929
https://github.com/nestjs/nest/blob/v12.6.3/integration/injector/e2e/inherited-optional.spec.ts#L53-L70

### NEST-DI-009

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/injector/injector.ts#L875-L884
https://github.com/nestjs/nest/blob/v12.6.3/integration/injector/e2e/injector.spec.ts#L237-L264

### NEST-MOD-001

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/scanner.ts#L221-L231
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/scanner.spec.ts#L513-L519

### NEST-MOD-002

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/scanner.ts#L232-L238
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/scanner.spec.ts#L520-L526

### NEST-MOD-003

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/scanner.ts#L239-L241
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/scanner.spec.ts#L527-L533

### NEST-DI-002

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/injector/abstract-instance-resolver.ts#L25-L38
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/nest-application-context.spec.ts#L760-L781

### NEST-DI-003

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/injector/abstract-instance-resolver.ts#L25-L38
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/nest-application-context.spec.ts#L783-L803

### NEST-HTTP-004

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/helpers/cookies/cookie-signer.ts#L25-L36
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/nest-application.spec.ts#L42-L66

### NEST-HTTP-002

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/nest-application.ts#L677-L699
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/nest-application.spec.ts#L625-L677

### NEST-HTTP-003

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/nest-application.ts#L677-L699
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/nest-application.spec.ts#L767-L807

### NEST-ROUTE-001

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/router/route-conflict-detector.ts#L287-L316
https://github.com/nestjs/nest/blob/v12.6.3/integration/route-conflict/e2e/conflict-policy.spec.ts#L205-L264

### NEST-ROUTE-002

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/nest-application.ts#L242-L342
https://github.com/nestjs/nest/blob/v12.6.3/integration/route-conflict/e2e/conflict-policy.spec.ts#L64-L204

### NEST-RESP-001

https://github.com/nestjs/nest/blob/v12.6.3/packages/common/decorators/http/route-params.decorator.ts#L29-L41
https://docs.nestjs.com/controllers

### NEST-RESP-002

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/router/router-response-controller.ts#L780-L786
https://docs.nestjs.com/http/server-sent-events

### NEST-CTRL-002

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/router/router-explorer.ts#L128-L138
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/router/router-explorer.spec.ts#L480-L495

### NEST-CTX-001

https://github.com/nestjs/nest/blob/v12.6.3/packages/common/utils/validate-module-keys.util.ts#L8-L23
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/nest-factory.spec.ts#L182-L235

### NEST-GLOBAL-001

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/helpers/assert-enhancer.ts#L9-L31
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/scanner.spec.ts#L846-L861

### NEST-GLOBAL-002

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/scanner.ts#L798-L811
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/scanner.spec.ts#L862-L869

### NEST-GLOBAL-003

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/scanner.ts#L756-L786
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/scanner.spec.ts#L751-L798

### NEST-PRV-001

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/injector/module.ts#L310-L354
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/injector/module.spec.ts#L185-L215

### NEST-MOD-009

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/injector/module.ts#L495-L511
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/injector/module.spec.ts#L581-L606

### NEST-CIRC-002

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/injector/injector.ts#L209-L218
https://github.com/nestjs/nest/blob/v12.6.3/integration/injector/e2e/circular-custom-providers.spec.ts#L56-L66

### NEST-CIRC-003

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/injector/injector.ts#L209-L218
https://github.com/nestjs/nest/blob/v12.6.3/integration/injector/e2e/circular-custom-providers.spec.ts#L68-L79

### NEST-MOD-006

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/scanner.ts#L283-L294
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/scanner.spec.ts#L1127-L1147

### NEST-MOD-007

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/scanner.ts#L308-L316
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/scanner.spec.ts#L1127-L1147

### NEST-MOD-008

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/scanner.ts#L338-L350
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/scanner.spec.ts#L1127-L1147

### NEST-DI-001

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/injector/injector.ts#L625-L655
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/injector/injector.spec.ts#L2468-L2515

### NEST-GUARD-001

https://github.com/nestjs/nest/blob/v12.6.3/packages/common/decorators/core/use-guards.decorator.ts#L35-L54
https://github.com/nestjs/nest/blob/v12.6.3/packages/common/test/decorators/use-guards.decorator.spec.ts#L39-L61

### NEST-PIPE-001

https://github.com/nestjs/nest/blob/v12.6.3/packages/common/interfaces/features/pipe-transform.interface.ts#L36-L51
https://docs.nestjs.com/pipes#custom-pipes

### NEST-INT-001

https://github.com/nestjs/nest/blob/v12.6.3/packages/common/decorators/core/use-interceptors.decorator.ts#L35-L67
https://github.com/nestjs/nest/blob/v12.6.3/packages/common/test/decorators/use-interceptors.decorator.spec.ts#L31-L53

### NEST-FILTER-001

https://github.com/nestjs/nest/blob/v12.6.3/packages/common/interfaces/exceptions/exception-filter.interface.ts#L9-L18
https://docs.nestjs.com/exception-filters#exception-filters

### NEST-GUARD-002

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/application-config.ts#L114-L123
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/application-config.spec.ts#L106-L137

### NEST-PIPE-002

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/application-config.ts#L69-L78
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/application-config.spec.ts#L106-L137

### NEST-INT-002

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/application-config.ts#L100-L109
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/application-config.spec.ts#L106-L137

### NEST-MOD-004

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/scanner.ts#L173-L178
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/scanner.spec.ts#L1106-L1115

### NEST-MOD-005

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/scanner.ts#L179-L186
https://github.com/nestjs/nest/blob/v12.6.3/packages/core/test/scanner.spec.ts#L1116-L1125

### NEST-PIPE-003

https://github.com/nestjs/nest/blob/v12.6.3/packages/common/pipes/parse-enum.pipe.ts#L43-L51
https://github.com/nestjs/nest/blob/v12.6.3/packages/common/test/pipes/parse-enum.pipe.spec.ts#L58-L66

### NEST-LIFE-001

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/nest-application-context.ts#L376-L380
https://docs.nestjs.com/fundamentals/lifecycle-events#application-shutdown

### NEST-DISCOVERY-001

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/discovery/discovery-service.ts#L85-L158
https://docs.nestjs.com/fundamentals/discovery-service

### NEST-LAZY-001

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/injector/lazy-module-loader/lazy-module-loader.ts#L27-L35
https://docs.nestjs.com/fundamentals/lazy-loading-modules#getting-started

### NEST-CONTEXT-001

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/helpers/execution-context-host.ts#L38-L55
https://docs.nestjs.com/fundamentals/execution-context#arguments-host

### NEST-REFLECTOR-001

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/services/reflector.service.ts#L263-L274
https://docs.nestjs.com/fundamentals/execution-context#reflection-and-metadata

### NEST-REFLECTOR-002

https://github.com/nestjs/nest/blob/v12.6.3/packages/core/services/reflector.service.ts#L119-L128
https://docs.nestjs.com/fundamentals/execution-context#reflection-and-metadata

### NEST-ASYNC-CONTEXT-001

https://nodejs.org/docs/latest-v22.x/api/async_context.html#asynclocalstoragerunstore-callback-args
https://docs.nestjs.com/recipes/async-local-storage

### NEST-ASYNC-CONTEXT-002

https://nodejs.org/docs/latest-v22.x/api/async_context.html#asynclocalstorageexitcallback-args
https://docs.nestjs.com/recipes/async-local-storage

### NEST-LOG-001

https://github.com/nestjs/nest/blob/v12.6.3/packages/common/services/logger.service.ts#L304-L309
https://docs.nestjs.com/techniques/logger

## Additional evidence for @nestjs/core 12.7.6

Requires @nestjs/common 12.7.6.
Only the rules below have blocking evidence for this combination. Other findings are advisory.

### NEST-ASYNC-CONTEXT-001

https://nodejs.org/docs/latest-v22.x/api/async_context.html#asynclocalstoragerunstore-callback-args
https://docs.nestjs.com/recipes/async-local-storage

### NEST-ASYNC-CONTEXT-002

https://nodejs.org/docs/latest-v22.x/api/async_context.html#asynclocalstorageexitcallback-args
https://docs.nestjs.com/recipes/async-local-storage

### NEST-CIRC-002

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/injector/injector.ts#L236-L245
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/integration/injector/e2e/circular-custom-providers.spec.ts#L56-L66

### NEST-CIRC-003

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/injector/injector.ts#L236-L245
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/integration/injector/e2e/circular-custom-providers.spec.ts#L68-L79

### NEST-CONTEXT-001

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/helpers/execution-context-host.ts#L38-L55
https://docs.nestjs.com/fundamentals/execution-context#arguments-host

### NEST-CTRL-002

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/router/router-explorer.ts#L129-L139
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/router/router-explorer.spec.ts#L482-L497

### NEST-CTRL-003

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/router/router-explorer.ts#L360-L391
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/router/router-explorer.spec.ts#L695-L720

### NEST-CTX-001

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/common/utils/validate-module-keys.util.ts#L8-L23
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/nest-factory.spec.ts#L182-L235

### NEST-DI-001

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/injector/injector.ts#L660-L690
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/injector/injector.spec.ts#L2639-L2686

### NEST-DI-002

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/injector/abstract-instance-resolver.ts#L22-L35
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/nest-application-context.spec.ts#L762-L783

### NEST-DI-003

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/injector/abstract-instance-resolver.ts#L22-L35
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/nest-application-context.spec.ts#L785-L805

### NEST-DI-006

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/injector/injector.ts#L902-L965
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/integration/injector/e2e/optional-factory-provider-dep.spec.ts#L79-L96

### NEST-DI-009

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/injector/injector.ts#L911-L920
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/integration/injector/e2e/injector.spec.ts#L237-L246

### NEST-DISCOVERY-001

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/discovery/discovery-service.ts#L85-L158
https://docs.nestjs.com/fundamentals/discovery-service

### NEST-FILTER-001

https://docs.nestjs.com/exception-filters
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/common/test/decorators/exception-filters.decorator.spec.ts#L33-L40

### NEST-GLOBAL-001

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/helpers/assert-enhancer.ts#L9-L31
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/scanner.spec.ts#L863-L878

### NEST-GLOBAL-002

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/scanner.ts#L837-L850
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/scanner.spec.ts#L879-L886

### NEST-GLOBAL-003

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/scanner.ts#L795-L825
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/scanner.spec.ts#L768-L815

### NEST-GUARD-001

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/common/decorators/core/use-guards.decorator.ts#L35-L54
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/common/test/decorators/use-guards.decorator.spec.ts#L39-L61

### NEST-GUARD-002

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/application-config.ts#L114-L123
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/application-config.spec.ts#L106-L137

### NEST-HTTP-002

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/nest-application.ts#L719-L741
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/nest-application.spec.ts#L690-L742

### NEST-HTTP-003

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/nest-application.ts#L719-L741
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/nest-application.spec.ts#L832-L872

### NEST-HTTP-004

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/helpers/cookies/cookie-signer.ts#L25-L36
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/nest-application.spec.ts#L42-L66

### NEST-INT-001

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/common/decorators/core/use-interceptors.decorator.ts#L35-L67
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/common/test/decorators/use-interceptors.decorator.spec.ts#L31-L53

### NEST-INT-002

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/application-config.ts#L100-L109
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/application-config.spec.ts#L106-L137

### NEST-LAZY-001

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/injector/lazy-module-loader/lazy-module-loader.ts#L31-L39
https://docs.nestjs.com/fundamentals/lazy-loading-modules#getting-started

### NEST-LIFE-001

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/nest-application-context.ts#L377-L381
https://docs.nestjs.com/fundamentals/lifecycle-events#application-shutdown

### NEST-LOG-001

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/common/services/logger.service.ts#L304-L309
https://docs.nestjs.com/techniques/logger

### NEST-MOD-001

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/scanner.ts#L232-L242
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/scanner.spec.ts#L530-L536

### NEST-MOD-002

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/scanner.ts#L243-L249
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/scanner.spec.ts#L537-L543

### NEST-MOD-003

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/scanner.ts#L250-L252
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/scanner.spec.ts#L544-L550

### NEST-MOD-004

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/scanner.ts#L184-L189
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/scanner.spec.ts#L1196-L1205

### NEST-MOD-005

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/scanner.ts#L190-L197
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/scanner.spec.ts#L1206-L1215

### NEST-MOD-006

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/scanner.ts#L295-L306
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/scanner.spec.ts#L1217-L1237

### NEST-MOD-007

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/scanner.ts#L320-L328
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/scanner.spec.ts#L1217-L1237

### NEST-MOD-008

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/scanner.ts#L361-L363
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/scanner.spec.ts#L1217-L1237

### NEST-MOD-009

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/injector/module.ts#L492-L508
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/injector/module.spec.ts#L581-L606

### NEST-MW-001

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/middleware/utils.ts#L283-L293
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/middleware/builder.spec.ts#L87-L106

### NEST-PIPE-001

https://docs.nestjs.com/pipes
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/common/test/decorators/use-pipes.decorator.spec.ts#L30-L43

### NEST-PIPE-002

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/application-config.ts#L69-L78
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/application-config.spec.ts#L106-L137

### NEST-PIPE-003

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/common/pipes/parse-enum.pipe.ts#L43-L51
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/common/test/pipes/parse-enum.pipe.spec.ts#L58-L66

### NEST-PRV-001

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/injector/module.ts#L310-L351
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/injector/module.spec.ts#L185-L215

### NEST-REFLECTOR-001

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/services/reflector.service.ts#L264-L275
https://docs.nestjs.com/fundamentals/execution-context#reflection-and-metadata

### NEST-REFLECTOR-002

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/services/reflector.service.ts#L120-L129
https://docs.nestjs.com/fundamentals/execution-context#reflection-and-metadata

### NEST-RESP-001

https://docs.nestjs.com/controllers
https://docs.nestjs.com/controllers

### NEST-RESP-002

https://docs.nestjs.com/http/server-sent-events
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/test/router/router-response-controller.spec.ts#L849-L869

### NEST-ROUTE-001

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/router/route-conflict-detector.ts#L291-L320
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/integration/route-conflict/e2e/conflict-policy.spec.ts#L205-L264

### NEST-ROUTE-002

https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/packages/core/nest-application.ts#L271-L378
https://github.com/nestjs/nest/blob/985066a0118ab5c31a3a23161d8e61c8afc5d249/integration/route-conflict/e2e/conflict-policy.spec.ts#L64-L204
