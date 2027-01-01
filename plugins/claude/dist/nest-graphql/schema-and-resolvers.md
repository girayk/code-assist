# nest-graphql 14.2.2 — schema-and-resolvers

Official best practices for @nestjs/graphql (schema-and-resolvers). Read the linked upstream sources before implementing this area.

## NEST-GQL-BP-006 — Choose the autoSchemaFile form deliberately and sort the generated schema

- **Applies to:** autoSchemaFile (boolean, path, { path, federation }), sortSchema, transformAutoSchemaFile
- **Severity:** should
- **When:** Using the code-first approach and deciding where the generated SDL lives
- **Guidance:** autoSchemaFile accepts true, a path string, or a SchemaFileConfig object { path, federation }. With true the schema exists only in memory; with a path GraphQLSchemaBuilder prints it (header line plus printSchema) and writes the file on every application start, after applying transformSchema when transformAutoSchemaFile is also true and after lexicographicSortSchema when sortSchema is set. Without sortSchema the types appear in definition order, so moving a class to another module produces a spurious diff in the committed file. buildSchemaOptions.addNewlineAtEnd controls whether a trailing newline is written.
- **Avoid:** autoSchemaFile: 'src/schema.gql' committed to git with no sortSchema, producing noisy reorder diffs.
- **Prefer:** autoSchemaFile: true for tests and ephemeral environments, a sorted file only where the SDL is reviewed.
- **Checklist:**
  - autoSchemaFile is true, a string path, or { path, federation }
  - sortSchema: true whenever the generated file is committed
  - The generated file is either git-ignored or reviewed as an artifact

```ts
GraphQLModule.forRoot<ApolloDriverConfig>({
  driver: ApolloDriver,
  autoSchemaFile: join(process.cwd(), 'src/schema.gql'),
  sortSchema: true,
  transformAutoSchemaFile: true,
  transformSchema: (schema) => upperDirectiveTransformer(schema, 'upper'),
}),
```

- **Source:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/graphql-schema.builder.ts#L75-L90
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/interfaces/schema-file-config.interface.ts#L23-L37
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/graphql.factory.ts#L70-L107
- **Also:** https://docs.nestjs.com/graphql/quick-start.md

## NEST-GQL-BP-007 — Register types that no resolver reaches through buildSchemaOptions.orphanedTypes

- **Applies to:** buildSchemaOptions.orphanedTypes (code first)
- **Severity:** must
- **When:** A code-first type or enum is never referenced by a resolver or field
- **Guidance:** The code-first schema is built from the object graph reachable from the root types, so a class that nothing references is omitted from the generated schema. Federation makes this concrete: entity stubs that are reached only through _entities, such as an @extends type resolved with @ResolveReference(), are not reachable from the root types and must be listed in buildSchemaOptions.orphanedTypes, otherwise the type is missing and startup fails with `"User" defined in resolvers, but not in schema`. GraphQLSchemaFactory#create accepts the same BuildSchemaOptions for offline SDL generation, so the list belongs next to the resolver classes it documents.
- **Avoid:** Adding a dummy @Query that returns the type just to force it into the schema.
- **Prefer:** buildSchemaOptions: { orphanedTypes: [User, Order] } next to autoSchemaFile.
- **Checklist:**
  - Every type reachable only from _entities is listed in orphanedTypes
  - orphanedTypes also lists enums and input types that no field references
  - The offline SDL generation script passes the same list

```ts
GraphQLModule.forRoot<ApolloFederationDriverConfig>({
  driver: ApolloFederationDriver,
  autoSchemaFile: { federation: 2 },
  buildSchemaOptions: {
    orphanedTypes: [User, Order],
  },
}),
```

- **Source:** https://docs.nestjs.com/graphql/generating-sdl.md
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/interfaces/build-schema-options.interface.ts#L12-L58
- **Also:** https://docs.nestjs.com/graphql/federation.md

## NEST-GQL-BP-008 — Enable fieldResolverEnhancers for guarded fields and write @ResolveField handlers as methods

- **Applies to:** @ResolveField handlers, GqlModuleOptions.fieldResolverEnhancers
- **Severity:** must
- **When:** A field needs its own resolver, or guards/interceptors/filters should run for field resolvers
- **Guidance:** In the GraphQL context Nest does not run enhancers (guards, interceptors, filters) at field level by default: fieldResolverEnhancers defaults to an empty array in the driver, and the resolvers explorer reads it once to build a { guards, filters, interceptors } lookup that only applies to non-root resolver methods. A @UseGuards() on a @ResolveField() method is therefore ignored without a warning, and the field is sent to every caller, until fieldResolverEnhancers contains 'guards'. Turning enhancers on makes them run once per resolved field and row, which is expensive on large lists, so enable only the kind you need and let class-level or global enhancers return early for fields with a helper that reads info.parentType.name. @ResolveField() must decorate a method: on an accessor it throws a TypeError while the class is loaded (NEST-GQL-004).
- **Avoid:** fieldResolverEnhancers: ['guards', 'interceptors', 'filters'] on a schema with list fields that resolve thousands of items.
- **Prefer:** Enable the one enhancer you need and short-circuit per-field work with isResolvingGraphQLField(context).
- **Checklist:**
  - Every @ResolveField handler is declared as a method
  - A guard on a @ResolveField method is backed by fieldResolverEnhancers: ['guards'] and a test
  - fieldResolverEnhancers lists only the enhancers field resolvers actually need
  - Enhancers skip work for fields only, never when info.parentType.name is Query, Mutation or Subscription

```ts
GraphQLModule.forRoot<ApolloDriverConfig>({
  driver: ApolloDriver,
  autoSchemaFile: true,
  fieldResolverEnhancers: ['guards'], // without it the guard below never runs
}),

@Resolver(() => Recipe)
export class RecipesResolver {
  @ResolveField(() => String)
  title(@Parent() recipe: Recipe): string {
    return recipe.title.trim();
  }

  @UseGuards(OwnerGuard)
  @ResolveField(() => String, { nullable: true })
  notes(@Parent() recipe: Recipe): string | null {
    return recipe.notes;
  }
}
```

- **Source:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/services/resolvers-explorer.service.ts#L658-L679
- **Also:** https://docs.nestjs.com/graphql/other-features.md
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/decorators/resolve-field.decorator.ts#L100-L115

## NEST-GQL-BP-009 — Return class instances from resolvers that feed an @InterfaceType, or supply resolveType

- **Applies to:** @InterfaceType abstract classes, resolveType option, interface resolvers
- **Severity:** should
- **When:** An object type implements a GraphQL interface in the code-first approach
- **Guidance:** The code-first interface is an abstract class decorated with @InterfaceType(). The default resolveType() generated by the library determines the concrete type from the value returned by the resolver, which means resolvers must return class instances, not plain JavaScript object literals; a literal or a database row cast to the interface has no constructor identity to inspect and fails with an error, unless it carries a __typename. Passing resolveType(value) in the decorator options replaces that default and lets you branch on a discriminator field. Interface resolvers (a @Resolver() class for the interface) supply fields shared by every implementing type.
- **Avoid:** Returning plain rows without __typename for a field typed as an interface and expecting the default resolveType to work.
- **Prefer:** Map rows into entity instances, or declare @InterfaceType({ resolveType: (value) => ... }) explicitly.
- **Checklist:**
  - Resolvers return instances of the concrete @ObjectType class, or objects with __typename
  - Each implementing class declares implements the interface in its @ObjectType options
  - resolveType is provided when values arrive from an ORM or a cache

```ts
@InterfaceType({
  resolveType: (value: SearchResult) => (value.kind === 'recipe' ? Recipe : Ingredient),
})
export abstract class SearchResult {
  @Field(() => ID)
  id: string;

  kind: 'recipe' | 'ingredient'; // read by resolveType, not a GraphQL field
}

@ObjectType({ implements: () => [SearchResult] })
export class Recipe extends SearchResult {
  @Field()
  title: string;
}
```

- **Source:** https://docs.nestjs.com/graphql/interfaces.md
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/decorators/interface-type.decorator.ts#L36-L60

## NEST-GQL-BP-010 — Declare custom scalars once and choose the date and number scalar modes explicitly

- **Applies to:** @Scalar + CustomScalar, buildSchemaOptions.scalarsMap, dateScalarMode, numberScalarMode
- **Severity:** should
- **When:** A field uses Date, a numeric type with a fixed representation, or a domain-specific value
- **Guidance:** A scalar class implements CustomScalar<K, V> and is registered with @Scalar('Date', () => Date); ScalarsExplorerService collects those classes and GraphQLSchemaBuilder merges them into buildSchemaOptions.scalarsMap, skipping a type that the scalarsMap already covers, so an explicit map entry wins over a decorated scalar of the same type. dateScalarMode selects 'isoDate' (the default) or 'timestamp', and numberScalarMode selects 'float' (the default) or 'integer'. Registering both for one type works only when they have the same GraphQL name, and then only the scalarsMap entry is used; with another name startup fails with `"Date" defined in resolvers, but not in schema`. dateScalarMode has no effect once a custom scalar covers Date. Schema-first and code-first share the same classes when @Scalar is given without a type function.
- **Avoid:** Two different Date scalars (one decorated, one in scalarsMap) with different serialization, depending on discovery order.
- **Prefer:** One scalar class per GraphQL type, plus explicit dateScalarMode/numberScalarMode in buildSchemaOptions.
- **Checklist:**
  - Each custom scalar has one implementation registered in one place
  - dateScalarMode is chosen explicitly when the client expects epoch milliseconds
  - Scalar parseValue/serialize handle null and invalid input

```ts
@Scalar('Date', () => Date)
export class DateScalar implements CustomScalar<number, Date> {
  description = 'Date as epoch milliseconds';

  parseValue(value: unknown): Date {
    const date = new Date(typeof value === 'number' ? value : NaN);
    if (Number.isNaN(date.getTime())) {
      throw new GraphQLError('Date must be a number of epoch milliseconds');
    }
    return date;
  }

  serialize(value: unknown): number {
    return (value as Date).getTime();
  }

  parseLiteral(ast: ValueNode): Date {
    return this.parseValue(ast.kind === Kind.INT ? Number(ast.value) : undefined);
  }
}

GraphQLModule.forRoot<ApolloDriverConfig>({
  driver: ApolloDriver,
  autoSchemaFile: true,
  // dateScalarMode would be ignored next to DateScalar
  buildSchemaOptions: { numberScalarMode: 'float' },
}),
```

- **Source:** https://docs.nestjs.com/graphql/scalars.md
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/graphql-schema.builder.ts#L41-L74
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/interfaces/build-schema-options.interface.ts#L12-L58

## NEST-GQL-BP-011 — Schema first: generate TypeScript definitions from the SDL instead of writing them by hand

- **Applies to:** GqlModuleOptions.definitions, GraphQLDefinitionsFactory#generate
- **Severity:** should
- **When:** Using typePaths and needing TypeScript classes or interfaces that match the SDL
- **Guidance:** With definitions.path set, the module regenerates the TypeScript definitions from the SDL AST on every start; the file is only written when its content differs from what is on disk, so an unchanged schema produces no churn. outputAs defaults to 'interface' and 'class' generates classes. emitTypenameField, skipResolverArgs, defaultScalarType, customScalarTypeMapping, enumsAsTypes, emitDescriptions, typeName and additionalHeader tune the output. GraphQLDefinitionsFactory#generate runs the same generation from a script, with watch: true to regenerate when a .graphql file changes, which keeps the loop out of application startup.
- **Avoid:** Hand-written interfaces that drift from the .graphql files, or a definitions.path that is regenerated only by luck.
- **Prefer:** definitions: { path, outputAs: 'class' } or a generate-typings script run in watch mode during development.
- **Checklist:**
  - definitions.path points at a generated file that is either committed or git-ignored consistently
  - outputAs matches how the resolvers use the generated types
  - A standalone script regenerates definitions without booting the application

```ts
import { GraphQLDefinitionsFactory } from '@nestjs/graphql';
import { join } from 'node:path';

const definitionsFactory = new GraphQLDefinitionsFactory();
definitionsFactory.generate({
  typePaths: ['./src/**/*.graphql'],
  path: join(process.cwd(), 'src/graphql.ts'),
  outputAs: 'class',
  watch: true,
});
```

- **Source:** https://docs.nestjs.com/graphql/quick-start.md
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/graphql.factory.ts#L229-L245

## NEST-GQL-BP-012 — Let the optional CLI plugin fill in @Field metadata for model and DTO classes

- **Applies to:** @nestjs/graphql CLI plugin (typeFileNameSuffix, introspectComments)
- **Severity:** info
- **When:** Code-first models carry repetitive @Field decorators, or reflection cannot express optionality
- **Guidance:** TypeScript's metadata reflection cannot tell which properties a class has or whether a property is optional. The Nest GraphQL CLI plugin hooks the TypeScript compilation: it annotates properties of object type, input type and args classes with @Field unless @HideField is used, sets nullable from the question mark, sets the type from the declared type (arrays included) and can generate descriptions from comments when introspectComments is enabled. Files are only analysed when their name ends with .input.ts, .args.ts, .entity.ts or .model.ts unless typeFileNameSuffix is configured. The plugin is opt-in and annotation is additive: an explicit @Field() option always wins.
- **Avoid:** Fighting the plugin with @HideField on every internal property in files it does not analyse.
- **Prefer:** Enable the plugin, name model files with a recognised suffix, and keep explicit @Field() only where you override.
- **Checklist:**
  - Model file names match the configured typeFileNameSuffix list
  - Properties that must stay out of the schema use @HideField
  - introspectComments is enabled only where comments are safe to publish

```json
{
  "compilerOptions": {
    "plugins": [
      {
        "name": "@nestjs/graphql",
        "options": {
          "typeFileNameSuffix": [".input.ts", ".args.ts", ".entity.ts", ".model.ts"],
          "introspectComments": true
        }
      }
    ]
  }
}
```

- **Source:** https://docs.nestjs.com/graphql/cli-plugin.md
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/plugin/merge-options.ts#L22-L28
- **Also:** https://github.com/nestjs/graphql/blob/2aa74f24ba581bff9cd2a37b3a991aead9bdb317/packages/graphql/lib/plugin/compiler-plugin.ts#L9-L24
