# nest-jwt 12.0.5 — async-config-and-security

Official best practices for @nestjs/jwt (async-config-and-security). Read the linked upstream sources before implementing this area.

## NEST-JWT-BP-017 — Load the signing key through registerAsync instead of a literal in the module decorator

- **Applies to:** JwtModule.registerAsync with useFactory and inject
- **Severity:** must
- **When:** The secret or key comes from configuration, environment variables or a secret store
- **Guidance:** registerAsync accepts useFactory with inject, so the JwtModuleOptions object can be built from ConfigService or any provider that reads the environment. Values placed directly in JwtModule.register({ secret: 'literal' }) are copied into source control, and the Nest authentication guide warns explicitly that the signing key must not be exposed publicly and belongs in a vault, an environment variable or a configuration service. Note that @nestjs/jwt does not validate the key it receives: the factory is the place to fail fast when it is missing.
- **Avoid:** JwtModule.register({ secret: 'hard!to-guess_secret' }) committed in a module file.
- **Prefer:** registerAsync({ imports: [ConfigModule], useFactory: (config) => ({ secret: requireSecret(config) }), inject: [ConfigService] }).
- **Checklist:**
  - No secret or PEM key appears as a string literal in the source tree
  - The factory throws when the configured key is missing
  - The secret is at least as strong as the deployment expects (the Nest auth guidance asks for 32 bytes or more)

```ts
JwtModule.registerAsync({
  imports: [ConfigModule],
  useFactory: (config: ConfigService) => {
    const secret = config.get<string>('JWT_SECRET');
    if (!secret || secret.length < 32) {
      throw new Error('JWT_SECRET must be set and at least 32 characters long');
    }
    return { secret, signOptions: { expiresIn: '15m' } };
  },
  inject: [ConfigService],
});
```

- **Source:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.module.ts#L54-L70
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/README.md#L101-L125
- **Also:** https://docs.nestjs.com/llms-full.txt#passport-auth
- **Also:** https://docs.nestjs.com/security/authentication.md

## NEST-JWT-BP-018 — Pick useFactory, useClass or useExisting deliberately, and prefer useExisting to share configuration

- **Applies to:** JwtModuleAsyncOptions.useFactory, useClass and useExisting
- **Severity:** should
- **When:** Configuring JwtModule asynchronously in a module that already imports a configuration module
- **Guidance:** createAsyncProviders branches on the options: useExisting and useFactory produce the options provider alone, while anything else adds a provider whose token is options.useClass. With useClass, JwtModule instantiates JwtConfigService itself; with useExisting, it injects the instance that the imported module already created and exports, so configuration is parsed once. With useFactory, the inject list supplies the dependencies and the factory result becomes JWT_MODULE_OPTIONS. One of the three must be present, otherwise startup fails, because the options provider depends on an undefined token.
- **Avoid:** useClass for a service that is already a provider of an imported module, or registerAsync options with none of the three keys.
- **Prefer:** useExisting when an options factory class is already provided elsewhere; useFactory plus inject otherwise.
- **Checklist:**
  - Exactly one of useFactory, useClass or useExisting is set
  - useClass implementations implement JwtOptionsFactory.createJwtOptions()
  - imports and inject lists name every dependency the factory or class needs

```ts
// JwtSettingsModule provides and exports this class
@Injectable()
export class JwtOptionsFactoryService implements JwtOptionsFactory {
  createJwtOptions(): JwtModuleOptions {
    return { secret: process.env.JWT_SECRET, signOptions: { expiresIn: '15m' } };
  }
}

JwtModule.registerAsync({
  imports: [JwtSettingsModule],
  useExisting: JwtOptionsFactoryService,
});
```

- **Source:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.module.ts#L39-L52
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.module.ts#L54-L70
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/README.md#L118-L147
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/interfaces/jwt-module-options.interface.ts#L33-L47

## NEST-JWT-BP-019 — Decide the global flag from the injection pattern, not from habit

- **Applies to:** JwtModuleAsyncOptions.global on the registerAsync call
- **Severity:** info
- **When:** The registration is asynchronous and several feature modules need JwtService
- **Guidance:** registerAsync also copies options.global into the returned DynamicModule, and it forwards options.imports (defaulting to an empty array) and options.extraProviders alongside the options provider. Because a global dynamic module is shared by every module without an import, it only behaves predictably while there is exactly one registration; extraProviders are registered into that same module, so keep them scoped to what the options factory itself needs.
- **Avoid:** Two registerAsync calls that both set global: true, or extraProviders used to register unrelated application providers.
- **Prefer:** One global registerAsync for the whole application, with imports limited to the modules the options factory depends on.
- **Checklist:**
  - At most one registerAsync call sets global: true
  - imports lists only what the options factory and its class need
  - extraProviders is empty or holds providers used by the factory alone

```ts
JwtModule.registerAsync({
  global: true,
  imports: [ConfigModule],
  useFactory: async (config: ConfigService) => ({
    secret: config.getOrThrow<string>('JWT_SECRET'),
    signOptions: { expiresIn: '15m' },
  }),
  inject: [ConfigService],
});
```

- **Source:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.module.ts#L27-L37
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/interfaces/jwt-module-options.interface.ts#L40-L47

## NEST-JWT-BP-020 — Rate-limit and monitor the endpoints that mint tokens

- **Applies to:** Sign-in, refresh and token-issuing routes that call JwtService.sign/signAsync
- **Severity:** should
- **When:** An unauthenticated route hands out tokens for credentials
- **Guidance:** @nestjs/jwt signs whatever payload it is given and never rate-limits or audits the call, so the login and refresh endpoints that wrap sign/signAsync are the point where credential guessing and token flooding happen. Sign only after the credentials were verified, keep the minted token's lifetime short, and put the Nest rate-limiting guard in front of those routes so a single client cannot mint tokens in a tight loop.
- **Avoid:** An unguarded login route that signs a token for every request, or signing a token before validating the password.
- **Prefer:** Credentials verified first, token minted with a short expiresIn, and ThrottlerGuard applied to the sign-in and refresh routes.
- **Checklist:**
  - Tokens are signed only after credential verification succeeds
  - Sign-in, refresh and reset routes carry a rate limit
  - Failed sign-in attempts are logged and capped per account

```ts
@UseGuards(ThrottlerGuard)
@Post('sign-in')
async signIn(@Body() dto: SignInDto) {
  const user = await this.auth.verifyCredentials(dto.email, dto.password);
  if (!user) throw new UnauthorizedException();
  return { access_token: await this.jwtService.signAsync({ sub: user.id }) };
}
```

- **Source:** https://docs.nestjs.com/security/rate-limiting.md
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.ts#L27-L66
- **Also:** https://docs.nestjs.com/llms-full.txt#rate-limiting
- **Also:** https://docs.nestjs.com/security/authentication.md

## NEST-JWT-BP-021 — Give each token type its own key, audience and lifetime

- **Applies to:** Separate JwtService instances or distinct secretOrKeyProvider results per token purpose
- **Severity:** must
- **When:** The application issues access tokens and longer-lived refresh, reset or invitation tokens
- **Guidance:** With one shared key and no audience check a reset or refresh token also passes the access guard. Every register()/registerAsync() call has its own options but provides the same JwtService token, so with two registrations in one module only the first is injected. Register JwtModule for access tokens and provide one more JwtService with its own options under its own token for every other purpose. The Nest authentication guidance keeps access tokens short-lived and refresh tokens opaque and single-use, and revokes a whole refresh family when a spent token returns; a JWT used as a refresh token cannot be revoked that way, so its lifetime and its key are the only limits you have.
- **Avoid:** One registration whose expiresIn is a week and which serves both access and refresh tokens.
- **Prefer:** A short-lived access-token registration plus a separate JwtService provider (different key and audience, narrower claims) for reset or refresh flows.
- **Checklist:**
  - Access and refresh/reset tokens differ by key or by an audience that every verifier checks
  - Every token type has its own expiresIn
  - Revocation or rotation is planned for the long-lived token type

```ts
export const RESET_JWT = Symbol('RESET_JWT');

@Module({
  imports: [
    ConfigModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('ACCESS_TOKEN_SECRET'),
        signOptions: { expiresIn: '15m', audience: 'store-api' },
        verifyOptions: { audience: 'store-api' },
      }),
      inject: [ConfigService],
    }),
  ],
  providers: [
    {
      provide: RESET_JWT, // use it with @Inject(RESET_JWT)
      useFactory: (config: ConfigService) =>
        new JwtService({
          secret: config.getOrThrow<string>('RESET_TOKEN_SECRET'),
          signOptions: { expiresIn: '10m', audience: 'password-reset' },
          verifyOptions: { audience: 'password-reset' },
        }),
      inject: [ConfigService],
    },
  ],
  exports: [JwtModule, RESET_JWT],
})
export class AuthModule {}
```

- **Source:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.module.ts#L19-L25
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.ts#L189-L202
- **Also:** https://docs.nestjs.com/security/authentication.md
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/README.md#L186-L194
