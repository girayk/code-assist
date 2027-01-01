# nest-swagger 12.1.3 — dtos-and-cli-plugin

Official best practices for @nestjs/swagger (dtos-and-cli-plugin). Read the linked upstream sources before implementing this area.

## NEST-OAS-BP-006 — Import mapped-type helpers from `@nestjs/swagger`

- **Applies to:** PartialType, PickType, OmitType, IntersectionType and their plugin metadata
- **Severity:** must
- **When:** A DTO derives from another DTO and the project also relies on the CLI plugin or on $ref-based schemas.
- **Guidance:** The swagger helpers in lib/type-helpers wrap the @nestjs/mapped-types ones: after inheriting validation and transformation metadata they copy the parent's @ApiProperty metadata, clone the plugin metadata factory with clonePluginMetadataFactory() and register the derived class name with setMappedTypeClassName() (for example `PickCreateCatDtoAge`). Only keys the parent actually documents are spelled into that name. Importing PartialType or PickType from @nestjs/mapped-types gives you a class the swagger metadata loader and schema explorer do not know, so the derived DTO shows up empty. Use `PickType(CreateCatDto, ['age'] as const)` so the key tuple stays typed.
- **Avoid:** import { PartialType } from '@nestjs/mapped-types' in a DTO consumed by Swagger.
- **Prefer:** import { PartialType, PickType, OmitType, IntersectionType } from '@nestjs/swagger'.
- **Checklist:**
  - Mapped types are imported from @nestjs/swagger
  - Derived DTOs appear under their own schema name in components.schemas
  - Key lists are passed as `as const` tuples where required

```ts
import { PartialType, OmitType, PickType } from '@nestjs/swagger';

export class UpdateCatDto extends PartialType(
  OmitType(CreateCatDto, ['name'] as const),
) {}

export class UpdateCatAgeDto extends PickType(CreateCatDto, ['age'] as const) {}
```

- **Source:** https://docs.nestjs.com/openapi/cli-plugin.md
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/type-helpers/pick-type.helper.ts#L1-L23
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/type-helpers/mapped-types.utils.ts#L18-L45
- **Also:** https://docs.nestjs.com/openapi/mapped-types.md

## NEST-OAS-BP-007 — Give every DTO a unique schema name or an explicit `@ApiSchema({ name })`

- **Applies to:** component schema names, @ApiSchema({ name }), getSchemaPath()
- **Severity:** must
- **When:** Two classes from different modules share a class name with different properties.
- **Guidance:** components.schemas is keyed by the class name unless @ApiSchema({ name }) overrides it (getSchemaMetadata reads the last @ApiSchema metadata entry, falling back to type.name). When a name is written twice with different content, exploreModelSchema logs `Duplicate DTO detected` with the note `Consider using unique class names or applying @ApiExtraModels() decorator with custom schema names.` and `Note: this will throw an error in the next major version.` The last definition wins, so one of your endpoints silently points at the wrong schema. getSchemaPath() resolves the same name (it reads @ApiSchema too), so an override keeps hand-written $refs, allOf and oneOf pointing at the right component.
- **Avoid:** Two DTO classes named CreateUserDto with different fields in one application.
- **Prefer:** @ApiSchema({ name: 'AdminCreateUserRequest' }) on the second class, and getSchemaPath() for every $ref.
- **Checklist:**
  - No duplicated DTO class names across modules
  - Custom schema names are declared with @ApiSchema({ name })
  - Every hand-written $ref is built with getSchemaPath()

```ts
import { ApiExtraModels, ApiOkResponse, ApiProperty, ApiSchema, getSchemaPath } from '@nestjs/swagger';

@ApiSchema({ name: 'AdminCreateUserRequest' })
export class CreateUserDto {
  @ApiProperty()
  email: string;
}

// elsewhere: register the model, because a hand-written $ref does not
@ApiExtraModels(CreateUserDto)
@ApiOkResponse({ schema: { $ref: getSchemaPath(CreateUserDto) } })
```

- **Source:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/services/schema-object-factory.ts#L506-L514
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/utils/get-schema-path.util.ts#L5-L25
- **Also:** https://docs.nestjs.com/openapi/types-and-parameters.md

## NEST-OAS-BP-008 — Break circular relations with a lazy type function

- **Applies to:** @ApiProperty({ type: () => ClassType }) on mutually referencing models
- **Severity:** must
- **When:** Two models reference each other and the property type cannot be resolved when the decorator runs.
- **Guidance:** When a property's type cannot be resolved to a constructor, schema-object-factory raises `A circular dependency has been detected` for that property key and closes with: `To resolve this, use a lazy resolver for the property type ("type: () => ClassType") on each side of the relationship, or break the cycle by introducing a reference via @ApiExtraModels.` The message is prefixed with the class chain while the recursion unwinds, so `[RootDto] [ChildDto] ...` identifies the models involved. The arrow is only invoked during document generation, so the decorator no longer depends on the load order. The type metadata TypeScript emits still does: in an ESM build with emitDecoratorMetadata two files that import each other fail with `Cannot access 'X' before initialization` until the property type is written through an alias such as `type Ref<T> = T`. Arrays need the same wrapper: `type: () => [Node]`.
- **Avoid:** @ApiProperty() node: Node on both sides of a bidirectional relation.
- **Prefer:** @ApiProperty({ type: () => Node }) node: Node on both sides.
- **Checklist:**
  - Both sides of every cycle use a lazy type function
  - Both directions still produce a $ref to the other schema
  - No circular-dependency error at document generation

```ts
export class Node {
  @ApiProperty({ type: () => [Node], required: false })
  children?: Node[];

  @ApiProperty({ type: () => Node, required: false })
  parent?: Node;
}
```

- **Source:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/services/schema-object-factory.ts#L727-L747
- **Also:** https://docs.nestjs.com/openapi/types-and-parameters.md

## NEST-OAS-BP-009 — Name files so the CLI plugin really visits them

- **Applies to:** PluginOptions.dtoFileNameSuffix, controllerFileNameSuffix, nest-cli.json plugins
- **Severity:** should
- **When:** The CLI plugin is enabled but a DTO or controller gets no generated decorators.
- **Guidance:** The transformer visits a file only when isFilenameMatched(options.dtoFileNameSuffix, sf.fileName) is true (model visitor) or isFilenameMatched(options.controllerFileNameSuffix, sf.fileName) is true (controller visitor); anything else is returned untouched. Defaults in merge-options.ts are `['.dto.ts', '.entity.ts']` and `['.controller.ts']`; a plain string is normalized to a one-element array, and any `.ts` pattern is removed with the warning `Skipping <key> option ".ts" because it can cause unwanted behaviour.` so `.ts` cannot be used as a catch-all. The plugin is a compile step: delete the dist folder (or clear the Jest cache) after changing its options.
- **Avoid:** Keeping models in `src/models/user.ts` while relying on the default dtoFileNameSuffix patterns.
- **Prefer:** Name the file `user.entity.ts` or add the suffix to dtoFileNameSuffix in nest-cli.json.
- **Checklist:**
  - Every DTO file matches a dtoFileNameSuffix pattern
  - Every controller file matches a controllerFileNameSuffix pattern
  - No `.ts` entry is used as a suffix pattern
  - dist/ is rebuilt after changing plugin options

```json
{
  "collection": "@nestjs/schematics",
  "sourceRoot": "src",
  "compilerOptions": {
    "plugins": [
      {
        "name": "@nestjs/swagger",
        "options": { "dtoFileNameSuffix": [".dto.ts", ".entity.ts"] }
      }
    ]
  }
}
```

- **Source:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/plugin/merge-options.ts#L51-L63
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/plugin/compiler-plugin.ts#L29-L39
- **Also:** https://docs.nestjs.com/openapi/cli-plugin.md

## NEST-OAS-BP-010 — Use the plugin shims deliberately and keep class-validator decorators

- **Applies to:** PluginOptions.introspectComments, classValidatorShim, dtoKeyOfComment, autoFillEnumName, skipAutoHttpCode
- **Severity:** should
- **When:** You rely on the CLI plugin for descriptions, examples and validation keywords.
- **Guidance:** The plugin derives @ApiProperty() from TypeScript types, so it documents but never validates: runtime validation still needs class-validator decorators. `classValidatorShim` (default true) merges validation metadata, and only for property declarations or signatures. `introspectComments` (default false) turns a doc comment into the key named by `dtoKeyOfComment` (default 'description') and an @example tag into the example, but only when the key is still missing, so an explicit @ApiProperty({ description }) always wins. Controller comments go to `controllerKeyOfComment` (default 'summary'). `autoFillEnumName` adds enumName for enum properties, `skipAutoHttpCode` leaves the status code out of the generated response, which then appears as `default`, `skipDefaultValues` drops defaults from initializers, and `esmCompatible` adjusts emitted import paths when it is not detected.
- **Avoid:** Removing class-validator decorators because the plugin now generates @ApiProperty().
- **Prefer:** Enable introspectComments for descriptions, keep validators, and override a single property with @ApiProperty() when the inference is wrong.
- **Checklist:**
  - Runtime validation still uses class-validator decorators
  - introspectComments / classValidatorShim settings are intentional
  - At least one explicit @ApiProperty() override exists where inference is wrong

```ts
export class CreateUserDto {
  /** A list of user's roles
   * @example ['admin']
   */
  roles: RoleEnum[] = [];

  @IsEmail()
  email: string;
}
```

- **Source:** https://docs.nestjs.com/openapi/cli-plugin.md
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/plugin/visitors/model-class.visitor.ts#L437-L443
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/plugin/visitors/model-class.visitor.ts#L1241-L1266

## NEST-OAS-BP-011 — Use `@ApiPropertyOptional()` for optional fields and `@ApiHideProperty()` to exclude one

- **Applies to:** @ApiPropertyOptional(), @ApiHideProperty(), @ApiResponseProperty()
- **Severity:** should
- **When:** A DTO property is optional (`name?: type`), read-only, or must stay out of the document.
- **Guidance:** @ApiPropertyOptional(options) is literally ApiProperty({ ...options, required: false }), and @ApiResponseProperty(options) adds `readOnly: true`. The schema object factory builds the schema-level `required` array from the properties whose `required` is not false (and is not an array), so marking a property optional removes it from that list while keeping it in `properties`. The CLI plugin treats @ApiHideProperty() as final: the property is skipped, and when both @ApiHideProperty() and @ApiProperty() sit on one property the hide decorator wins (that conflict is only logged when the plugin's debug option is on).
- **Avoid:** @ApiProperty() on an optional field, which leaves the key in the schema's required list.
- **Prefer:** @ApiPropertyOptional() on optional fields and @ApiHideProperty() to drop internal fields.
- **Checklist:**
  - Optional properties use @ApiPropertyOptional() or required: false
  - The schema's required list matches the DTO
  - Internal properties are excluded with @ApiHideProperty()

```ts
export class CreateCatDto {
  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ default: true })
  isEnabled?: boolean;

  @ApiHideProperty()
  internalRevision: number;
}
```

- **Source:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/decorators/api-property.decorator.ts#L162-L169
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/services/schema-object-factory.ts#L494-L504
- **Also:** https://github.com/nestjs/swagger/blob/dba43d67cfebd36b782d32bccf0101a87224165c/lib/plugin/visitors/model-class.visitor.ts#L246-L275
- **Also:** https://docs.nestjs.com/openapi/types-and-parameters.md
