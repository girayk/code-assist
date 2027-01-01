# nest-jwt 12.0.5

These checks apply to @nestjs/jwt 12.0.5. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include jwtSigning, jwtModule, jwtAsync, jwtModuleAsyncSource, jwtSecretProvider.

https://github.com/nestjs/jwt/blob/75cabf306592d81cd8e016ce40b10d3bc691851d/lib/jwt.service.ts#L66-L118
https://github.com/nestjs/jwt/blob/75cabf306592d81cd8e016ce40b10d3bc691851d/lib/jwt.service.spec.ts#L555-L654
https://github.com/nestjs/jwt/blob/75cabf306592d81cd8e016ce40b10d3bc691851d/lib/jwt.service.ts#L15-L23
https://github.com/nestjs/jwt/blob/75cabf306592d81cd8e016ce40b10d3bc691851d/lib/jwt.service.ts#L212-L231
https://github.com/nestjs/jwt/blob/75cabf306592d81cd8e016ce40b10d3bc691851d/lib/jwt.module.ts#L19-L37
## NEST-JWT-001

JwtService.sign() and signAsync() throw "Payload as string is not allowed with the following sign options" when the payload is text and the call or the service defaults contain a sign option such as expiresIn.
Pass an object payload such as { sub: userId }, or remove the sign options from the call and from the service defaults.

https://github.com/nestjs/jwt/blob/b6e28a8a92a6779c265a3f90647174876cbc342f/lib/jwt.service.ts#L53-L63
https://github.com/nestjs/jwt/blob/b6e28a8a92a6779c265a3f90647174876cbc342f/lib/jwt.service.spec.ts#L526-L564

## NEST-JWT-002

JwtModule.register requires an options argument; it reads options.global and throws when no argument is supplied.
Pass an options object to JwtModule.register.

https://github.com/nestjs/jwt/blob/b6e28a8a92a6779c265a3f90647174876cbc342f/lib/jwt.module.ts#L19-L25

## NEST-JWT-003

JwtModule.registerAsync requires an options argument; it reads options.global and throws when no argument is supplied.
Pass an options object to JwtModule.registerAsync.

https://github.com/nestjs/jwt/blob/b6e28a8a92a6779c265a3f90647174876cbc342f/lib/jwt.module.ts#L27-L37

## NEST-JWT-005

Advisory only. This check cannot block a change.

JwtModule.registerAsync() without useFactory, useClass or useExisting has nothing to build its options from. Nest cannot resolve JWT_MODULE_OPTIONS and the application does not start.
Add one of useFactory (with inject), useClass or useExisting to the registerAsync options.

https://github.com/nestjs/jwt/blob/b6e28a8a92a6779c265a3f90647174876cbc342f/lib/jwt.module.ts#L39-L70

## NEST-JWT-006

Advisory only. This check cannot block a change.

secretOrKeyProvider is called as a function on every sign and verify, so a non-function value makes the first token operation throw a TypeError.
Pass a (requestType, tokenOrPayload, options) => key function to secretOrKeyProvider, or use secret/privateKey/publicKey instead.

https://github.com/nestjs/jwt/blob/b6e28a8a92a6779c265a3f90647174876cbc342f/lib/jwt.service.ts#L215-L233

## NEST-JWT-004

Advisory only. This check cannot block a change.

JwtService.signAsync and verifyAsync return a Promise; the token or the verified payload only exists after the promise settles, so the call must be awaited or returned.
await the signAsync/verifyAsync call (or return the promise) before using the token or the decoded payload.

https://github.com/nestjs/jwt/blob/b6e28a8a92a6779c265a3f90647174876cbc342f/lib/jwt.service.ts#L68-L117

## Best practices

Architectural and usage practices backed by official upstream documentation for @nestjs/jwt. Follow these before designing schemas, modules, or integrations.

### Core practices

#### NEST-JWT-BP-001 — Register JwtModule once and treat its options as application configuration

- **Applies to:** JwtModule.register / JwtModule.registerAsync and the JWT_MODULE_OPTIONS provider
- **Severity:** should
- **When:** Two or more modules inject JwtService, or signing and verifying keys can drift apart
- **Guidance:** register() and registerAsync() each return a DynamicModule that carries its own JWT_MODULE_OPTIONS value (createJwtProvider stores the options object with useValue) and whose module, JwtModule, declares and exports JwtService. Every call therefore creates a separate module instance with its own options: two registrations that disagree on secret, privateKey or signOptions sign with one key and verify with another, and the tokens of one are refused by the other with `invalid signature`. Register once in a shared module, pass global: true if every module needs it, and import that module elsewhere instead of registering again.
- **Avoid:** Calling JwtModule.register({ secret: ... }) in several feature modules with different secrets or different signOptions.
- **Prefer:** A single JwtModule.registerAsync() in an AuthModule, re-exported (or marked global: true) for the rest of the application.
- **Checklist:**
  - One JwtModule registration per application
  - Secret, keys and signOptions come from a single configuration source
  - The registering module is exported or declared global so feature modules share the same options

```ts
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { AuthService } from './auth.service.js';

@Module({
  imports: [
    JwtModule.registerAsync({
      global: true,
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('JWT_SECRET'),
        signOptions: { expiresIn: '15m' },
      }),
      inject: [ConfigService],
    }),
  ],
  providers: [AuthService],
  exports: [AuthService],
})
export class AuthModule {}
```

- **Source:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.module.ts#L19-L25
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.module.ts#L14-L17
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.providers.ts#L7-L9

#### NEST-JWT-BP-002 — Sign object payloads and carry the user id in the sub claim

- **Applies to:** The payload argument of JwtService.sign and JwtService.signAsync
- **Severity:** must
- **When:** Minting a token for an authenticated subject, with an expiry or any other sign option in play
- **Guidance:** sign() and signAsync() accept a string, Buffer or object payload, but a string payload is rejected with "Payload as string is not allowed with the following sign options: ..." as soon as any sign option other than secret or privateKey is present, including options merged in from the module signOptions. A string payload therefore cannot carry expiresIn, notBefore or audience. Sign an object instead: the Nest authentication docs mint access tokens from { username, sub: userId }, and the object payload keeps expiresIn, issuer and audience working per token.
- **Avoid:** jwtService.sign(userId, { expiresIn: '1h' }) or a module-level signOptions.expiresIn combined with string payloads.
- **Prefer:** jwtService.signAsync({ sub: user.id, username: user.username }, { expiresIn: '15m' }).
- **Checklist:**
  - Payload is an object literal or a typed object, never a bare string
  - The subject identifier is stored in the registered sub claim
  - No sign option except secret and privateKey, so not even algorithm or header, is combined with a string payload

```ts
@Injectable()
export class AuthService {
  constructor(private readonly jwtService: JwtService) {}

  async login(user: { id: string; username: string }): Promise<{ access_token: string }> {
    const payload = { sub: user.id, username: user.username };
    return { access_token: await this.jwtService.signAsync(payload) };
  }
}
```

- **Source:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.ts#L53-L63
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.ts#L27-L33
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.spec.ts#L515-L566
- **Also:** https://docs.nestjs.com/llms-full.txt#passport-auth

#### NEST-JWT-BP-003 — Await or return every signAsync and verifyAsync call

- **Applies to:** JwtService.signAsync and JwtService.verifyAsync
- **Severity:** must
- **When:** A service, script or seed job calls the async token methods
- **Guidance:** signAsync() and verifyAsync() return a Promise (only a string payload with sign options makes signAsync() throw at once): both wrap the jsonwebtoken callback form in new Promise(...) and resolve with the encoded token or the decoded payload. A statement-level call that is not awaited discards the result and hides rejections, so a failed signing or an invalid token becomes an unhandled rejection instead of an error at the call site. Await the call, or return the promise unchanged so the caller awaits it.
- **Avoid:** jwtService.signAsync(payload); as a bare statement, or assigning the Promise where a string is expected.
- **Prefer:** const token = await this.jwtService.signAsync(payload); or return this.jwtService.signAsync(payload);
- **Checklist:**
  - Every signAsync/verifyAsync call is awaited or returned
  - Callers of async helpers are themselves async
  - No token value is read before the Promise resolves

```ts
async issue(userId: string): Promise<string> {
  const token = await this.jwtService.signAsync({ sub: userId });
  return token;
}

async read(token: string): Promise<{ sub: string }> {
  const payload = await this.jwtService.verifyAsync<{ sub: string }>(token);
  return payload;
}
```

- **Source:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.ts#L68-L117
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.ts#L143-L168
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.spec.ts#L567-L594

#### NEST-JWT-BP-004 — Set a default lifetime in signOptions and override it per call

- **Applies to:** JwtModuleOptions.signOptions.expiresIn and the per-call sign options
- **Severity:** should
- **When:** The application issues access tokens with different lifetimes for different clients or flows
- **Guidance:** mergeJwtOptions spreads the module signOptions first and the per-call options second, after deleting the Nest-only secret, privateKey and publicKey fields, so a call-time option always wins and module defaults fill the rest. Put the common lifetime in signOptions.expiresIn and override it only where a shorter or longer token is needed. Tokens without exp never expire on the verifier side, which is why the Nest authentication guidance keeps access tokens short-lived. A token for another purpose, such as a password reset, needs its own key or audience as well: with the same key every access guard accepts it.
- **Avoid:** Minting tokens with no expiry at all, or repeating the same expiresIn literal at every sign call.
- **Prefer:** signOptions: { expiresIn: '15m' } at registration, then signAsync(payload, { expiresIn: '2m' }) only for the exceptional flow.
- **Checklist:**
  - signOptions.expiresIn is set at registration
  - Every per-call override states why it differs from the default
  - Refresh, reset and invitation tokens have their own key or audience, not only another expiresIn

```ts
JwtModule.register({
  secret: process.env.JWT_SECRET,
  signOptions: { expiresIn: '15m', issuer: 'store-api' },
});

// per-call override: tokens for the admin console live two minutes
const adminToken = await this.jwtService.signAsync(
  { sub: user.id, role: 'admin' },
  { expiresIn: '2m' },
);
```

- **Source:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.ts#L189-L202
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/interfaces/jwt-module-options.interface.ts#L12-L28
- **Also:** https://docs.nestjs.com/security/authentication.md

#### NEST-JWT-BP-005 — Keep the global flag deliberate instead of making every module global

- **Applies to:** JwtModuleOptions.global and JwtModuleAsyncOptions.global
- **Severity:** should
- **When:** Deciding whether feature modules should import the JwtModule themselves
- **Guidance:** Both register() and registerAsync() copy options.global straight into the returned DynamicModule's global field, so the flag is only read by Nest's module container: it re-exports the module's providers everywhere without an import. Set global: true when many modules inject JwtService and there is exactly one registration; otherwise leave it off and import the module, which keeps the dependency visible in the module graph and avoids two global registrations fighting over JwtService.
- **Avoid:** global: true on more than one JwtModule registration, or global: true on a registration that also re-exports other providers.
- **Prefer:** One registration, global: true only if the alternative is an import list repeated in a dozen modules.
- **Checklist:**
  - At most one global JwtModule registration
  - Feature modules either rely on that global registration or import the module explicitly
  - No second register() call exists that could shadow a global one

```ts
@Module({
  imports: [JwtModule.registerAsync({ global: true, useFactory: jwtOptions })],
})
export class AuthModule {}
```

- **Source:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.module.ts#L27-L37
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/interfaces/jwt-module-options.interface.ts#L40-L47

### Topic guides

Before working on a topic below, use Read on the corresponding topic guide next to this file:

#### signing-and-keys (`nest-jwt/signing-and-keys.md`)

- **NEST-JWT-BP-006**: Choose symmetric keys for a single issuer and PEM key pairs for shared verification
- **NEST-JWT-BP-007**: Remove the deprecated secretOrPrivateKey option
- **NEST-JWT-BP-008**: Use secretOrKeyProvider for rotating or per-tenant keys, and keep it off the sync path
- **NEST-JWT-BP-009**: Pass KeyObject instances so keys are not re-parsed on every token operation
- **NEST-JWT-BP-010**: Remember that per-call keys win over module options but lose to secretOrKeyProvider
- **NEST-JWT-BP-011**: Pin the signing algorithm and the accepted verification algorithms explicitly

#### verification-and-guards (`nest-jwt/verification-and-guards.md`)

- **NEST-JWT-BP-012**: Verify tokens in one guard or strategy and answer 401 from there
- **NEST-JWT-BP-013**: Map the re-exported jsonwebtoken error classes to distinct 401 responses
- **NEST-JWT-BP-014**: Constrain verification with algorithms, issuer and audience
- **NEST-JWT-BP-015**: Use decode only for inspection, never as an authorisation check
- **NEST-JWT-BP-016**: Call verifyAsync in guards whenever the key comes from an async provider

#### async-config-and-security (`nest-jwt/async-config-and-security.md`)

- **NEST-JWT-BP-017**: Load the signing key through registerAsync instead of a literal in the module decorator
- **NEST-JWT-BP-018**: Pick useFactory, useClass or useExisting deliberately, and prefer useExisting to share configuration
- **NEST-JWT-BP-019**: Decide the global flag from the injection pattern, not from habit
- **NEST-JWT-BP-020**: Rate-limit and monitor the endpoints that mint tokens
- **NEST-JWT-BP-021**: Give each token type its own key, audience and lifetime
