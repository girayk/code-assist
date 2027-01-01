# nestjs 12.7.2 — guards-pipes-interceptors

Official best practices for @nestjs/core (guards-pipes-interceptors). Read the linked upstream sources before implementing this area.

## NEST-BP-020 — Make guards fail closed and return a boolean, promise or observable

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** must
- **When:** A guard decides whether the route handler may run.
- **Guidance:** A guard's `canActivate` result is awaited and, if it is an Observable, reduced to its last value; an Observable that completes without emitting counts as `false`, not as an error. Returning `false` makes Nest throw the standard `ForbiddenException`, so an unauthenticated request gets 403 even when 401 was intended. To choose the response, throw the specific `HttpException` yourself (`UnauthorizedException`) instead of returning `false`. A guard that throws passes the exception straight to the exception filters, and it runs before any pipe, so it cannot rely on validated parameters.
- **Avoid:** Returning an Observable that may complete empty, or returning `false` where the client must receive a 401 with a challenge.
- **Prefer:** Throwing `UnauthorizedException` / `ForbiddenException` explicitly, or returning a strict boolean.
- **Checklist:**
  - Every guard path ends in a boolean or a thrown `HttpException`.
  - Guards do not read validated DTOs.
  - Observable-based guards always emit a value.

```ts
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const user = await this.auth.fromHeader(req.headers.authorization);
    if (!user) {
      throw new UnauthorizedException('Missing or invalid credentials');
    }
    req.user = user;
    return true;
  }
}
```

- **Source:** https://docs.nestjs.com/guards.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/guards/guards-consumer.ts#L9-L36
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/router/router-execution-context.ts#L523-L542

## NEST-BP-021 — Read metadata with getAllAndOverride over the handler and its class

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** A guard or interceptor reads decorator metadata such as roles, public/private flags or cache settings.
- **Guidance:** Pass `[context.getHandler(), context.getClass()]` to `Reflector.getAllAndOverride`, so a method-level decorator wins over a class-level one and the first defined value is returned. `getAllAndMerge` concatenates arrays and spreads objects in the same order, which is what you want for lists of requirements rather than single values. Prefer `Reflector.createDecorator<T>()` over `SetMetadata` for new decorators: it returns a typed decorator plus a key, so `reflector.get(roles, target)` is type-checked and the metadata key cannot collide with a stringly-typed one. The same decorator can be applied to the class or to the method, so a lookup has to read both.
- **Avoid:** `reflector.get('roles', context.getHandler())` (string keys, no class fallback) inside guards.
- **Prefer:** `reflector.getAllAndOverride(Roles, [context.getHandler(), context.getClass()])` with `Roles` from `Reflector.createDecorator()`.
- **Checklist:**
  - Metadata lookups pass handler first, class second.
  - New decorators are built with `Reflector.createDecorator()`.
  - Guard behaviour with metadata on the class only is covered by a test.

```ts
export const Roles = Reflector.createDecorator<string[]>();

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride(Roles, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!roles?.length) return true;
    const { user } = context.switchToHttp().getRequest();
    return roles.some(role => user?.roles?.includes(role));
  }
}
```

- **Source:** https://docs.nestjs.com/custom-decorators.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/services/reflector.service.ts#L264-L275
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/services/reflector.service.ts#L202-L233

## NEST-BP-022 — Configure ValidationPipe with whitelist, transform and an explicit errorFormat

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** must
- **When:** DTOs are class-based and validated with class-validator decorators.
- **Guidance:** `new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })` strips unknown properties, rejects requests that carry them, and instantiates the DTO class so decorators and defaults apply. Set `expectedType` when the metatype would otherwise be `Object` (for example with a custom decorator or generic), and set `enableImplicitConversion` inside `transformOptions` if you rely on coercion. v12 adds `errorFormat`: `'list'` (default) keeps `message` as `string[]`, `'grouped'` returns `Record<string, string[]>` keyed by property path — a change that breaks filters or interceptors assuming an array. `maxErrorMessagesLength` caps the total message size (default 1_000_000) so a hostile payload cannot produce an unbounded error body.
- **Avoid:** `new ValidationPipe()` with defaults in production (unknown properties survive) or switching to `errorFormat: 'grouped'` without checking clients and filters.
- **Prefer:** `whitelist` + `forbidNonWhitelisted` + `transform`, registered via `APP_PIPE` or `app.useGlobalPipes()` before init.
- **Checklist:**
  - Unknown properties are rejected, not silently kept.
  - DTOs are classes with class-validator decorators, not interfaces.
  - Filters and interceptors handle the chosen `errorFormat` shape.
  - The pipe is registered before `app.init()` or `app.listen()`.

```ts
app.useGlobalPipes(new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  errorFormat: 'list',
  maxErrorMessagesLength: 5_000,
}));
```

- **Source:** https://docs.nestjs.com/application/validation.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/common/pipes/validation.pipe.ts#L43-L64
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/common/pipes/validation.pipe.ts#L128-L138

## NEST-BP-023 — Prefer a Standard Schema per parameter for schema-first validation in v12

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** You already own Zod, Valibot or ArkType schemas and want coercion plus validation without a DTO class.
- **Guidance:** Route parameter decorators accept a `schema` option (`@Body({ schema })`, `@Query({ schema })`, `@Param('id', { schema })`). On its own it only attaches metadata; register `StandardSchemaValidationPipe` (globally or at route level) to validate against it. The pipe's `transform` option defaults to `true`, meaning the schema's coerced output is what the handler receives — pass `transform: false` to keep the raw input after a successful check. `validateCustomDecorators` defaults to `false`, so custom parameters are skipped unless enabled. Built-in failures raise the configured `errorHttpStatusCode` (400 by default) through `exceptionFactory`, which receives the schema issues.
- **Avoid:** Attaching `{ schema }` and expecting validation without registering `StandardSchemaValidationPipe`, or mixing class-validator and Standard Schema on the same parameter.
- **Prefer:** One Standard Schema per parameter plus `StandardSchemaValidationPipe`; keep `ValidationPipe` for class DTOs.
- **Checklist:**
  - `StandardSchemaValidationPipe` is registered wherever `{ schema }` metadata is used.
  - The handler parameter type matches the schema's output when `transform` is true.
  - Custom-decorator parameters are explicitly opted in or out.

```ts
const idSchema = z.coerce.number().int().positive();

@Get(':id')
findOne(@Param('id', { schema: idSchema }) id: number) {
  return this.cats.findOne(id);
}

// bootstrap
app.useGlobalPipes(new StandardSchemaValidationPipe({ transform: true }));
```

- **Source:** https://docs.nestjs.com/migration-guide.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/common/pipes/standard-schema-validation.pipe.ts#L23-L64
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/common/pipes/standard-schema-validation.pipe.ts#L86-L112

## NEST-BP-024 — Use the built-in Parse* pipes for route parameters instead of hand-rolled parsing

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** A handler reads an id, an enum or a boolean from the path or query and expects a typed value.
- **Guidance:** `ParseIntPipe`, `ParseBoolPipe`, `ParseUUIDPipe` and `ParseEnumPipe` return the typed value or throw a 400 by default. `ParseEnumPipe` requires the enum object as its first argument — the constructor throws immediately when it is missing — and accepts `errorHttpStatusCode` plus `exceptionFactory` in its options. Parameter-level pipes run after the route and controller pipes and start with the last parameter, so with several invalid parameters the response reports the last one. Register them per parameter (`@Param('id', ParseIntPipe)`) rather than globally, because a global pipe applies to every argument including bodies that are already validated by a DTO.
- **Avoid:** A global pipe that parses strings for every parameter, or `Number(id)` inside the handler with no validation.
- **Prefer:** `@Param('id', ParseIntPipe) id: number` and `@Param('status', new ParseEnumPipe(Status))`.
- **Checklist:**
  - Typed path and query values come from built-in parse pipes.
  - `ParseEnumPipe` receives the enum object as an argument.
  - Parse pipes are bound per parameter, not globally.

```ts
@Get(':id/:status')
findOne(
  @Param('id', ParseIntPipe) id: number,
  @Param('status', new ParseEnumPipe(Status, { errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY }))
  status: Status,
) {
  return this.cats.findOne(id, status);
}
```

- **Source:** https://docs.nestjs.com/pipes.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/common/pipes/parse-enum.pipe.ts#L43-L59
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/pipes/pipes-consumer.ts#L9-L42

## NEST-BP-025 — Keep pipes pure, synchronous where possible, and unaware of unrelated arguments

- **Applies to:** NestJS 12 (@nestjs/core 12.7.x)
- **Severity:** should
- **When:** You write a custom `PipeTransform` or register a global pipe.
- **Guidance:** A pipe runs for every argument of every route it covers, so decide from `metadata.type` and `metadata.metatype` whether it should act at all — return the value untouched otherwise. Pipes may be async (the runtime awaits `transform`), but the value is resolved before the handler runs, which means an expensive schema compilation inside `transform` runs on every request: compile or cache at construction time instead. A pipe must return the value (transformed or untouched) rather than mutate the request, and it should throw an `HttpException` for invalid input so the exception filters can map it. When several pipes chain, each receives the previous pipe's output, and `metadata.schema` is set only when the parameter carries schema metadata.
- **Avoid:** Global pipes that rewrite every value, or compiling a JSON schema inside `transform()` on each request.
- **Prefer:** Per-parameter pipes, early `return value` for arguments the pipe does not own, and construction-time preparation.
- **Checklist:**
  - Pipes return the input unchanged for arguments they do not own.
  - Expensive setup happens in the constructor, not in `transform()`.
  - Invalid input raises an `HttpException` subclass.

```ts
@Injectable()
export class SlugPipe implements PipeTransform<string, string> {
  transform(value: string, metadata: ArgumentMetadata): string {
    if (metadata.type !== 'param' || metadata.data !== 'slug') {
      return value;
    }
    if (typeof value !== 'string' || !/^[a-z0-9-]+$/.test(value)) {
      throw new BadRequestException('slug must be lowercase kebab-case');
    }
    return value;
  }
}
```

- **Source:** https://docs.nestjs.com/pipes.md
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/pipes/pipes-consumer.ts#L29-L42
- **Also:** https://github.com/nestjs/nest/blob/4b4b1d5ff9a01666112a744227fc83e4c26d1ce4/packages/core/router/router-execution-context.ts#L498-L507
