# nest-mongoose 12.0.2 — schemas-and-models

Official best practices for @nestjs/mongoose (schemas-and-models). Read the linked upstream sources before implementing this area.

## NEST-MONGOOSE-BP-007 — Declare every schema as an @Schema() class plus SchemaFactory.createForClass

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** should
- **When:** A feature needs a Mongoose schema and a typed model.
- **Guidance:** @Schema(options?) only records metadata for the class. SchemaFactory.createForClass(Class) is what builds the mongoose.Schema: it walks the prototype chain collecting @Prop() metadata, converts each entry into a schema definition, constructs new mongoose.Schema(definition, options) with the recorded @Schema() options, and then installs the @Virtual() entries. Only decorated properties exist in the schema, and properties inherited from a parent class are collected too. Without @Schema() on the class the schema has only _id, and its fields are dropped on save. Type the document with HydratedDocument<T> and the injected dependency as Model<T> so queries, created documents and virtuals are checked. The options passed to @Schema() are forwarded verbatim to mongoose.Schema, e.g. timestamps, discriminatorKey, collection or autoIndex.
- **Avoid:** A hand-written new mongoose.Schema({...}) next to decorated classes, or Model<any> losing every type.
- **Prefer:** @Schema() class Cat { @Prop() name: string } export const CatSchema = SchemaFactory.createForClass(Cat); export type CatDocument = HydratedDocument<Cat>;
- **Checklist:**
  - Every schema class carries @Schema() with the options it needs.
  - The schema constant is created with SchemaFactory.createForClass(Class).
  - Document types use HydratedDocument<T> and injected models use Model<T>.
  - Schema files live next to the domain module that owns them.

```ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type CatDocument = HydratedDocument<Cat>;

@Schema({ timestamps: true })
export class Cat {
  @Prop({ required: true })
  name: string;

  @Prop()
  age: number;
}

export const CatSchema = SchemaFactory.createForClass(Cat);
```

- **Source:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/factories/schema.factory.ts#L12-L28
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/decorators/schema.decorator.ts#L15-L22
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/tests/e2e/schema.factory.spec.ts#L52-L75
- **Also:** https://docs.nestjs.com/llms-full.txt#mongodb

## NEST-MONGOOSE-BP-008 — Give @Prop() an explicit type for arrays, subdocuments, unions and refs

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** must
- **When:** A decorated property is an array, a nested class, a union/intersection type, Object or a reference to another collection.
- **Guidance:** @Prop() falls back to the design:type metadata: Array becomes type: [] (Mixed items, nothing is cast) and any class is used as-is, but Object (or missing metadata) cannot be mapped, and the decorator throws CannotDetermineTypeError at import time with the message 'Cannot determine a type for the "<Class>.<field>" field (union/intersection/ambiguous type was used). Make sure your property is decorated with a "@Prop({ type: TYPE_HERE })" decorator.' Supply @Prop([String]) for primitive arrays, @Prop({ type: [Child] }) or @Prop([ChildSchema]) for subdocument arrays, and @Prop({ type: mongoose.Schema.Types.ObjectId, ref: () => Owner }) for references. The ref is an arrow function returning the class, or the model name as a string (ref: Owner.name). A bare class makes SchemaFactory.createForClass() throw 'Unsupported syntax: Class constructor "X" cannot be invoked without 'new''.
- **Avoid:** @Prop() tags: string[] with no element type, @Prop({ ref: Owner }), or @Prop() on a Record<string, any> / union field.
- **Prefer:** @Prop([String]) tags: string[]; @Prop({ type: [{ type: mongoose.Schema.Types.ObjectId, ref: () => Owner }] }) owners: Owner[];
- **Checklist:**
  - Every array property names its element type.
  - Every reference uses ref: () => Class or the model name string, never the bare class.
  - Union, object and map properties pass an explicit type or raw().
  - No imported class triggers CannotDetermineTypeError at module load.

```ts
@Schema()
export class Cat {
  @Prop([String])
  tags: string[];

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: () => Owner })
  owner: Owner;

  @Prop({ type: [mongoose.Schema.Types.ObjectId], ref: () => Owner, default: [] })
  kittens: Owner[];
}
```

- **Source:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/decorators/prop.decorator.ts#L20-L46
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/factories/definitions.factory.ts#L101-L128
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/errors/cannot-determine-type.error.ts#L1-L6
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/tests/e2e/schema-definitions.factory.spec.ts#L198-L211
- **Also:** https://docs.nestjs.com/llms-full.txt#mongodb

## NEST-MONGOOSE-BP-009 — Use discriminators to keep a polymorphic family in one collection

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** should
- **When:** Several document kinds share one collection and a common base schema.
- **Guidance:** A discriminator family is one collection: the base schema declares the discriminator key (@Schema({ discriminatorKey: 'kind' }), default __t) and each variant is an @Schema() class compiled with SchemaFactory. Register the family through the discriminators field of one forFeature()/forFeatureAsync() entry; the module then publishes a provider per discriminator under getModelToken(variant.name, connectionName) whose factory calls model.discriminator(name, schema, value) on the base model, so @InjectModel(ClickedLinkEvent.name) resolves to the variant model. An already registered discriminator is reused unless the discriminator or base schema sets overwriteModels, the model's waitForModelInit setting also covers its discriminators, and variants share the base collection's indexes.
- **Avoid:** One @Schema() per event kind in separate collections when queries must span the whole family, or calling model.discriminator() by hand outside the registration.
- **Prefer:** discriminators: [{ name: ClickedLinkEvent.name, schema: ClickedLinkEventSchema }, { name: SignUpEvent.name, schema: SignUpEventSchema }] on the base entry.
- **Checklist:**
  - The base schema sets discriminatorKey and the key property is a required enum of variant names.
  - Variants are registered through the discriminators option, not by hand.
  - Every variant model is injected with @InjectModel(Variant.name).
  - Indexes on the family are designed for the shared collection.

```ts
@Schema({ discriminatorKey: 'kind' })
export class Event {
  @Prop({ type: String, required: true, enum: [ClickedLinkEvent.name, SignUpEvent.name] })
  kind: string;
}
export const EventSchema = SchemaFactory.createForClass(Event);

MongooseModule.forFeature([
  {
    name: Event.name,
    schema: EventSchema,
    discriminators: [
      { name: ClickedLinkEvent.name, schema: ClickedLinkEventSchema },
      { name: SignUpEvent.name, schema: SignUpEventSchema },
    ],
  },
])
```

- **Source:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/mongoose.providers.ts#L60-L100
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/interfaces/model-definition.interface.ts#L6-L10
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/tests/e2e/discriminator.spec.ts#L17-L44
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/tests/src/event/event.service.ts#L10-L21
- **Also:** https://docs.nestjs.com/llms-full.txt#mongodb

## NEST-MONGOOSE-BP-010 — Build indexes from a release step, not from every application process

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** should
- **When:** Schemas declare indexes (unique, compound, TTL, partial) and the application runs more than one process or replica.
- **Guidance:** Mongoose builds the indexes a schema declares when it compiles the model, unless autoIndex is off. Building an index reads the whole collection and slows every other request while it runs, so the Nest MongoDB tutorial turns autoIndex off in production (autoIndex: config.get('NODE_ENV', { infer: true }) !== 'production') and builds the indexes once per release from a plain Mongoose script: open the connection with autoIndex: false, then call connection.model(Name, Schema).createIndexes(). createIndexes() only adds what is missing; syncIndexes() also drops indexes the schema no longer declares, including ones added by hand, so choose deliberately. A unique index declared in the schema is the only real uniqueness guarantee - a check in application code cannot replace it, because two requests can both check before either writes.
- **Avoid:** autoIndex: true in production with no release step, or checking for a duplicate with findOne() before save() and calling that uniqueness.
- **Prefer:** autoIndex: false in production, a create-indexes release script, and the uniqueness guarantee expressed as a unique index in the schema.
- **Checklist:**
  - Production connection options set autoIndex: false (or per schema).
  - A release script calls createIndexes() (or syncIndexes() if drops are intended).
  - Every uniqueness rule is enforced by a unique index in the schema.
  - A duplicate key surfaces as a handling case (E11000 -> 409) in the service.

```ts
// release step (plain Mongoose, no Nest app)
const connection = await createConnection(MONGODB_URI, { autoIndex: false }).asPromise();
try {
  await connection.model(Product.name, ProductSchema).createIndexes();
} finally {
  await connection.close();
}

// AppModule
MongooseModule.forRootAsync({
  useFactory: () => ({ uri: MONGODB_URI, autoIndex: process.env.NODE_ENV !== 'production' }),
})
```

- **Source:** https://docs.nestjs.com/llms-full.txt#mongodb-crud-api
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/tests/e2e/model-init.spec.ts#L22-L23
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/tests/e2e/model-init.spec.ts#L212-L219
- **Also:** https://docs.nestjs.com/llms-full.txt#mongodb

## NEST-MONGOOSE-BP-011 — Make list queries index-backed, deterministic and lean

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** should
- **When:** A list endpoint sorts or filters on schema fields, or a read path returns documents only to serialize them.
- **Guidance:** Every field a list endpoint sorts or filters on needs an index; an unindexed sort is a collection scan, and the tutorial's indexes exist precisely for its list query. Paginate on a stable tiebreaker - the cursor condition is a later sort value, or the same sort value and a later _id - because offset pagination skips documents that share the sort value at a page boundary. For updates, keep the fields that make the write conditional in the filter (for example { _id, version }), otherwise concurrent writes silently overwrite each other; the tutorial shows the concurrency test that fails when those fields are dropped. For read-only responses use .select() plus .lean(): a hydrated document carries change tracking, getters and virtuals for nothing, but transforms (toJSON/toObject) only run on documents, so a lean path maps in the DTO layer. Decide deletions explicitly: hard delete, a soft-delete marker filtered by every query, or a TTL index - each changes what a later read must filter.
- **Avoid:** find().sort({ createdAt: -1 }).skip(n).limit(m) over an unindexed field, or findOneAndUpdate({ _id }, patch) without the fields the write is conditioned on.
- **Prefer:** A compound index for the sort/filter pair, cursor pagination by sort key plus _id, and .select('sku name price').lean() for read models.
- **Checklist:**
  - Every filter/sort combination used by a list endpoint has a supporting index.
  - Pagination uses a stable tiebreaker (sort key plus _id).
  - Conditional updates repeat the version/expected fields in the filter.
  - Read-only paths use .select()/.lean() and map to a DTO/serializer.
  - Deletion strategy (hard, soft-delete flag, TTL) is documented per entity.

```ts
// read model: index { price: 1, _id: 1 }, deterministic, lean; cursor is validated input
return this.productModel
  .find({
    $or: [
      { price: { $gt: cursor.price } },
      { price: cursor.price, _id: { $gt: cursor.id } },
    ],
  })
  .sort({ price: 1, _id: 1 })
  .select('sku name price')
  .limit(20)
  .lean()
  .exec();

// conditional write: repeat the fields you depend on; null means not found or changed meanwhile
const updated = await this.productModel.findOneAndUpdate(
  { _id, version: expectedVersion },
  { $set: patch, $inc: { version: 1 } },
  { returnDocument: 'after', runValidators: true },
);
```

- **Source:** https://docs.nestjs.com/llms-full.txt#mongodb-crud-api
- **Also:** https://docs.nestjs.com/llms-full.txt#mongodb
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/tests/src/cats/cats.service.ts#L19-L21
- **Also:** https://github.com/Automattic/mongoose/blob/afe43c422f9fd707ebeb02faf25b989c9d7ef02f/docs/migrating_to_9.md#L95-L106

## NEST-MONGOOSE-BP-012 — Model embedded documents and raw definitions explicitly

- **Applies to:** @nestjs/mongoose 12.0.x on NestJS 11/12 with Mongoose 7-9
- **Severity:** should
- **When:** A document embeds nested objects, arrays of subdocuments or arbitrary maps.
- **Guidance:** Embed a class schema with @Prop(NameSchema) and an array with @Prop([NameSchema]); the definition factory turns a decorated class into its own nested mongoose.Schema when that class carries @Schema({...}) options, and otherwise inlines the generated definition. For a nested object with no class, wrap the plain definition in raw({...}): it marks the object with an internal flag so @Prop() accepts it instead of throwing CannotDetermineTypeError. DefinitionsFactory.createForClass(Class) returns the generated definition when you need to patch it by hand before building the schema - the docs present it as the escape hatch for shapes decorators cannot express. Subdocuments get their own _id by default; disable it with @Schema({ _id: false }) on the child when the parent already identifies the row, and type subdocument arrays with Types.DocumentArray<T> (or Types.Subdocument<Types.ObjectId> & T) so HydratedDocument stays accurate.
- **Avoid:** @Prop() on a Record<string, any> field, or subdocument arrays whose child schemas silently gain their own _id in every document.
- **Prefer:** @Prop(raw({ firstName: { type: String }, lastName: { type: String } })) details: Record<string, unknown>;
- **Checklist:**
  - Nested classes are @Schema() classes used as @Prop(NameSchema) / @Prop([NameSchema]).
  - Class-less nested objects use raw({...}).
  - Child schemas set _id: false when the parent identifies the document.
  - HydratedDocument overrides cover DocumentArray/Subdocument properties.

```ts
@Schema({ _id: false })
export class Name {
  @Prop()
  firstName: string;
  @Prop()
  lastName: string;
}
export const NameSchema = SchemaFactory.createForClass(Name);

@Schema()
export class Person {
  @Prop(NameSchema)
  name: Name;

  @Prop([NameSchema])
  aliases: Name[];

  @Prop(raw({ notes: [{ type: String }] }))
  details: Record<string, unknown>;
}
export const PersonSchema = SchemaFactory.createForClass(Person);
```

- **Source:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/factories/definitions.factory.ts#L67-L99
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/lib/utils/raw.util.ts#L3-L10
- **Also:** https://github.com/nestjs/mongoose/blob/5f66e9841fc9af2b0d630d37e62458cd92ad8d92/tests/e2e/schema.factory.spec.ts#L16-L34
- **Also:** https://docs.nestjs.com/llms-full.txt#mongodb
