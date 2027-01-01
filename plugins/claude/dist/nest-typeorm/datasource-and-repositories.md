# nest-typeorm 12.0.3 — datasource-and-repositories

Official best practices for @nestjs/typeorm (datasource-and-repositories). Read the linked upstream sources before implementing this area.

## NEST-TYPEORM-BP-006 — Enable autoLoadEntities and register every entity with forFeature()

- **Applies to:** @nestjs/typeorm 12 (entity registration)
- **Severity:** must
- **When:** An entity exists in the codebase and you expect TypeORM to create its repository or table.
- **Guidance:** With autoLoadEntities: true, createDataSourceFactory concatenates the explicitly configured entities (array or object map) with the entities collected from every TypeOrmModule.forFeature() call for that data source name. That keeps entity paths out of the root module, but it also means an entity that is never passed to forFeature() is not part of the data source metadata at all - the docs call out that entities referenced only from another entity's relation are not picked up. An entity missing from metadata produces `EntityMetadataNotFoundError` style failures or a missing table, and its repository token has no provider.
- **Avoid:** Maintaining a manual `entities: [User, Photo, ...]` list in the root module, or assuming a relation target is auto-registered.
- **Prefer:** autoLoadEntities: true plus TypeOrmModule.forFeature([User]) in each owning module.
- **Checklist:**
  - autoLoadEntities: true is set in the forRoot()/forRootAsync() options (or the full entities list is explicit).
  - Every entity class is listed in at least one forFeature() call for its data source.
  - Entities referenced only through relations are registered with forFeature() too.
  - The data source name passed to forFeature() matches the registration.

```ts
@Module({
  imports: [
    TypeOrmModule.forRoot({ type: 'postgres', url: process.env.DATABASE_URL!, autoLoadEntities: true }),
    TypeOrmModule.forFeature([User]),
    // Photo is reached through User.photos, so it needs its own forFeature()
    TypeOrmModule.forFeature([Photo]),
  ],
})
export class AppModule {}
```

- **Source:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/typeorm-core.module.ts#L229-L245
- **Also:** https://docs.nestjs.com/llms-full.txt#typeorm
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/tests/unit/auto-load-entities.spec.ts#L29-L62
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/entities-metadata.storage.ts#L8-L30

## NEST-TYPEORM-BP-007 — Derive every token through getRepositoryToken, getDataSourceToken and getEntityManagerToken

- **Applies to:** @nestjs/typeorm 12 (custom providers, factory providers, tests)
- **Severity:** should
- **When:** You register or inject a repository, data source or entity manager from a factory provider, ModuleRef lookup or testing module.
- **Guidance:** The token strings are an implementation detail of getDataSourcePrefix(): the default data source yields an empty prefix and the DataSource/EntityManager classes are used directly, while a named data source yields `<name>DataSource`, `<name>EntityManager` and a `<name>_` prefix on repository tokens. getRepositoryToken(entity, dataSource) returns the entity class itself for a custom repository without a prefix, `<prefix><ClassName>` for one on a named data source, otherwise `<prefix><EntityName>Repository`; getDataSourceToken() returns the DataSource class for the default name. Hand-written strings such as 'UserRepository' no longer match when the entity moves to a named data source, and the failure is an UnknownDependenciesException at startup rather than a type error.
- **Avoid:** inject: ['UserRepository'] or provide: 'albumsDataSource' as hand-written strings.
- **Prefer:** inject: [getRepositoryToken(User)] / [getDataSourceToken('albums')] / [getEntityManagerToken()] so the token always matches the registration.
- **Checklist:**
  - No string literal token appears where getRepositoryToken()/getDataSourceToken()/getEntityManagerToken() is available.
  - The data source argument passed to the token helper equals the one used in forFeature().
  - Custom providers built in tests use the same helper as production code.
  - Tokens are computed, not concatenated by hand, for named data sources.

```ts
@Module({
  imports: [TypeOrmModule.forFeature([Album], 'albums')],
  providers: [
    {
      provide: AlbumsService,
      useFactory: (repo: Repository<Album>, ds: DataSource) => new AlbumsService(repo, ds),
      inject: [getRepositoryToken(Album, 'albums'), getDataSourceToken('albums')],
    },
  ],
})
export class AlbumsModule {}
```

- **Source:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/common/typeorm.utils.ts#L44-L75
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/common/typeorm.utils.ts#L99-L139
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/tests/unit/data-source-ref.spec.ts#L30-L65
- **Also:** https://docs.nestjs.com/llms-full.txt#typeorm

## NEST-TYPEORM-BP-008 — Inject the DataSource for work that spans entities and keep the EntityManager token for the raw manager

- **Applies to:** @nestjs/typeorm 12 (repository vs data source injection)
- **Severity:** should
- **When:** A service needs to write across several entities, run a query builder on a joined model, or read the migration/pool state.
- **Guidance:** Each forFeature() entity gets its own repository provider whose factory receives the data source for that name and returns getRepository()/getTreeRepository()/getMongoRepository() depending on the entity metadata. That is exactly what you want for per-entity CRUD, but a repository is bound to one entity and to the data source's global manager. For anything that spans entities - QueryBuilder across tables, bulk upserts, transactions, subscribers, migrations - inject the DataSource itself with @InjectDataSource(dataSource) or getDataSourceToken(dataSource), and use @InjectEntityManager() when you need the manager without the data source. Both providers are exported by the global core module, so no extra import is required.
- **Avoid:** Injecting five repositories into a service to emulate a join, or reading `dataSource.manager` off a repository to reach another entity.
- **Prefer:** @InjectDataSource() for cross-entity work and transactions; @InjectRepository(Entity) for single-entity CRUD.
- **Checklist:**
  - Services that run QueryBuilder joins or transactions inject DataSource, not several repositories.
  - The data source name passed to @InjectDataSource()/@InjectEntityManager() matches the registration.
  - MongoDB and tree entities are only registered through forFeature() (they get the specialised repository).
  - Repositories are used for CRUD within one entity, not as a gateway to other tables.

```ts
@Injectable()
export class AlbumsService {
  constructor(
    @InjectRepository(Album, 'albums') private readonly albums: Repository<Album>,
    @InjectDataSource('albums') private readonly dataSource: DataSource,
    @InjectEntityManager('albums') private readonly manager: EntityManager,
  ) {}

  countAll(): Promise<number> {
    return this.albums.count();
  }
}
```

- **Source:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/typeorm.providers.ts#L10-L41
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/common/typeorm.decorators.ts#L21-L35
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/typeorm-core.module.ts#L54-L71
- **Also:** https://docs.nestjs.com/llms-full.txt#typeorm

## NEST-TYPEORM-BP-009 — Give every EntitySchema a target or a name so its repository token can be derived

- **Applies to:** @nestjs/typeorm 12 (EntitySchema entities)
- **Severity:** must
- **When:** You define an entity with `new EntitySchema({...})` instead of decorators and register it with forFeature().
- **Guidance:** getRepositoryToken() reads the schema name from options.target?.name when a target class is present and from options.name otherwise; when neither exists it throws `EntitySchema must have either "target" or "name" defined`. That same token is what forFeature() provides and @InjectRepository() injects, so a nameless schema fails before DI even starts. When target is provided, the name option must match the target class name (otherwise metadata and token disagree); without target, any name is allowed. An EntitySchema is resolved to its target class for tree/metadata detection inside the repository factory.
- **Avoid:** new EntitySchema({ columns: { id: { type: Number, primary: true } } }) with neither target nor name.
- **Prefer:** new EntitySchema<User>({ name: 'User', target: User, columns: {...} }) or a schema with an explicit name.
- **Checklist:**
  - Every EntitySchema declares target or name.
  - When target is set, name equals the target class name.
  - forFeature([UserSchema]) and @InjectRepository(UserSchema) use the same schema object.
  - A unit test asserts the repository token for the schema (getRepositoryToken(schema)).

```ts
export const UserSchema = new EntitySchema<User>({
  name: 'User',   // or target: User
  columns: {
    id: { type: Number, primary: true, generated: true },
    email: { type: String },
  },
});

// getRepositoryToken(UserSchema) === 'UserRepository'
// on a named data source: 'albums_UserRepository'
```

- **Source:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/common/typeorm.utils.ts#L63-L74
- **Also:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/tests/unit/typeorm-utils.spec.ts#L4-L33
- **Also:** https://docs.nestjs.com/llms-full.txt#typeorm

## NEST-TYPEORM-BP-010 — Export TypeOrmModule from the module that owns the forFeature() registration

- **Applies to:** @nestjs/typeorm 12 (module encapsulation)
- **Severity:** must
- **When:** A provider outside the module that called TypeOrmModule.forFeature([Entity]) uses @InjectRepository(Entity).
- **Guidance:** forFeature() creates the repository providers and exports them from the dynamic module it returns, so they are visible only to the declaring module and to modules that import something re-exporting them. TypeOrmModule.forFeature([User]) in UsersModule does not make @InjectRepository(User) resolvable in UserHttpModule unless UsersModule exports TypeOrmModule (or the repository provider) and UserHttpModule imports UsersModule. The data source itself is not affected - it lives in the global core module - so the failure surfaces as an unresolved repository token, not as a missing connection.
- **Avoid:** Registering forFeature([User]) in UsersModule and injecting @InjectRepository(User) in a sibling module without importing UsersModule.
- **Prefer:** exports: [TypeOrmModule] on the owning module, or declare forFeature([User]) in every module that injects the repository.
- **Checklist:**
  - Every @InjectRepository() call sits in a module that either declares the entity's forFeature() or imports a module that exports it.
  - Modules re-exporting repositories add TypeOrmModule to exports.
  - The data source name used by forFeature() is the one the injector asks for.
  - No repository token is expected to be globally available.

```ts
@Module({
  imports: [TypeOrmModule.forFeature([User])],
  exports: [TypeOrmModule],   // re-export the repository providers
})
export class UsersModule {}

@Module({
  imports: [UsersModule],     // now @InjectRepository(User) resolves here
  providers: [UsersService],
  controllers: [UsersController],
})
export class UserHttpModule {}
```

- **Source:** https://github.com/nestjs/typeorm/blob/2e3a2d932d27ad1ff76e5fa914b09bb2f89c45b3/lib/typeorm.module.ts#L35-L46
- **Also:** https://docs.nestjs.com/llms-full.txt#typeorm
- **Also:** https://docs.nestjs.com/llms-full.txt#modules

## NEST-TYPEORM-BP-011 — Never return entity instances raw: exclude sensitive columns before serialization

- **Applies to:** @nestjs/typeorm 12 + Nest serialization
- **Severity:** must
- **When:** A controller returns a repository result (find(), findOne(), a QueryBuilder result) directly from a handler.
- **Guidance:** Entity classes are the persistence shape, so they carry password hashes, internal flags, soft-delete timestamps and foreign keys the client must not see. Serialization happens before the object is written to the network response and is the right place to sanitize it: mark columns with @Exclude() and enable ClassSerializerInterceptor (globally or per route), or map the entity to a response object explicitly. @Exclude() only works on class instances: getRawMany() rows and spread copies are sent with every field, and save() returns a `select: false` value that it was given. Because eager relations and `select: false` interplay with what TypeORM actually loads, an entity returned straight from a repository also leaks whatever the ORM happened to load - including columns added later by someone else.
- **Avoid:** return this.usersRepository.findOneBy({ id }) straight from the handler while User.passwordHash is a plain @Column().
- **Prefer:** @Exclude() on sensitive columns plus ClassSerializerInterceptor, or an explicit DTO mapping layer.
- **Checklist:**
  - Every credential, token or internal column carries @Exclude(); `select: false` alone only keeps it out of queries.
  - ClassSerializerInterceptor is registered (globally, per controller or per route) where entities are returned.
  - Relation fields are not serialized implicitly (@Exclude on the inverse side or map to a DTO).
  - A test asserts the serialized payload omits the sensitive property.

```ts
@Entity()
export class User {
  @PrimaryGeneratedColumn() id: number;

  @Column() email: string;

  @Exclude()                 // never leaves the process
  @Column() passwordHash: string;
}

// app.module.ts providers
{ provide: APP_INTERCEPTOR, useClass: ClassSerializerInterceptor }
```

- **Source:** https://docs.nestjs.com/llms-full.txt#serialization
- **Also:** https://docs.nestjs.com/llms-full.txt#typeorm
