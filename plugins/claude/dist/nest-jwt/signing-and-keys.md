# nest-jwt 12.0.5 — signing-and-keys

Official best practices for @nestjs/jwt (signing-and-keys). Read the linked upstream sources before implementing this area.

## NEST-JWT-BP-006 — Choose symmetric keys for a single issuer and PEM key pairs for shared verification

- **Applies to:** JwtModuleOptions.secret, privateKey and publicKey
- **Severity:** must
- **When:** Deciding how the application's tokens are signed and who verifies them
- **Guidance:** getSecretKey resolves the key for a sign call as secret, then privateKey, and for a verify call as secret, then publicKey: a secret next to a key pair wins, and RS256 signing then fails with `secretOrPrivateKey must be an asymmetric key when using RS256`. A shared secret is used for both directions, while privateKey signs and publicKey verifies: a resource server that only verifies needs publicKey and never holds the signing key. A private key needs signOptions.algorithm, because the default is HS256. The Nest authentication guidance makes the same split: HS256 with a shared secret suits an API that signs and verifies its own tokens, and an ES256 private key lets other services verify with the public half.
- **Avoid:** Sharing one HMAC secret with every service that only needs to verify tokens.
- **Prefer:** privateKey (PEM or KeyObject) at the issuer, publicKey at the verifiers, with signOptions.algorithm matching the key type.
- **Checklist:**
  - Signing key stays on the issuer only
  - Verify-only services are configured with publicKey, not secret
  - signOptions.algorithm matches the configured key type
  - No secret is configured next to privateKey or publicKey

```ts
JwtModule.register({
  privateKey: await readFile('keys/access-private.pem', 'utf8'),
  publicKey: await readFile('keys/access-public.pem', 'utf8'),
  signOptions: { algorithm: 'RS256', expiresIn: '15m' },
  verifyOptions: { algorithms: ['RS256'] },
});
```

- **Source:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.ts#L215-L233
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/README.md#L60-L90
- **Also:** https://docs.nestjs.com/security/authentication.md

## NEST-JWT-BP-007 — Remove the deprecated secretOrPrivateKey option

- **Applies to:** JwtModuleOptions.secretOrPrivateKey
- **Severity:** avoid
- **When:** An existing module configuration still sets secretOrPrivateKey
- **Guidance:** secretOrPrivateKey is marked @deprecated in JwtModuleOptions for a reason: overrideSecretFromOptions runs after the key has been resolved from secretOrKeyProvider, options.secret, options.privateKey, options.publicKey or options.secret, and replaces that result with options.secretOrPrivateKey while logging a deprecation warning on every single sign and verify call. That means a leftover secretOrPrivateKey silently defeats a key rotation or a provider you configured on purpose.
- **Avoid:** Keeping secretOrPrivateKey next to a new secret or secretOrKeyProvider 'for compatibility'.
- **Prefer:** Replace secretOrPrivateKey with secret, privateKey/publicKey, or a secretOrKeyProvider function.
- **Checklist:**
  - No secretOrPrivateKey in any register() or registerAsync() result
  - No deprecation warning from JwtService in the application log
  - The replacement option is the one getSecretKey should resolve

```ts
// before
JwtModule.register({ secretOrPrivateKey: process.env.JWT_SECRET });

// after
JwtModule.register({ secret: process.env.JWT_SECRET });
```

- **Source:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.ts#L204-L213
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/interfaces/jwt-module-options.interface.ts#L12-L28
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.spec.ts#L278-L323

## NEST-JWT-BP-008 — Use secretOrKeyProvider for rotating or per-tenant keys, and keep it off the sync path

- **Applies to:** JwtModuleOptions.secretOrKeyProvider and JwtService sign/verify versus signAsync/verifyAsync
- **Severity:** must
- **When:** Keys rotate, come from a vault or KMS, or differ per tenant
- **Guidance:** secretOrKeyProvider has the highest precedence in getSecretKey: when it is defined, secret, privateKey and publicKey are never consulted, and it receives the JwtSecretRequestType (SIGN or VERIFY) plus the payload or token, so one function can return a different key per purpose. It may return a Promise, but sign() and verify() cannot consume one: they detect a Promise, log a warning and throw WrongSecretProviderError. Use signAsync()/verifyAsync() whenever the provider can be async. For rotation, sign with keyid and on VERIFY read kid from the token header to choose a key from your own list; otherwise every older token fails with `invalid signature` after the change.
- **Avoid:** An async provider combined with jwtService.sign()/verify(), or a provider that returns a Promise only sometimes.
- **Prefer:** A provider that takes (requestType, tokenOrPayload) and returns a key or a Promise of a key, paired with signAsync/verifyAsync everywhere.
- **Checklist:**
  - Provider branches on JwtSecretRequestType.SIGN versus VERIFY
  - All call sites use signAsync/verifyAsync when the provider can be async
  - WrongSecretProviderError is handled rather than ignored

```ts
JwtModule.register({
  secretOrKeyProvider: async (
    requestType: JwtSecretRequestType,
    tokenOrPayload: string | object | Buffer,
  ) => {
    const keyId = requestType === JwtSecretRequestType.SIGN ? 'access-sign' : 'access-verify';
    // an HMAC key must be the same value under both names
    return vault.read(keyId);
  },
});

// with an async provider the sync methods throw WrongSecretProviderError
const token = await this.jwtService.signAsync({ sub: userId });
```

- **Source:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.ts#L215-L233
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.ts#L45-L51
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.ts#L128-L134
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.errors.ts#L1-L1

## NEST-JWT-BP-009 — Pass KeyObject instances so keys are not re-parsed on every token operation

- **Applies to:** secret, privateKey and publicKey as string, Buffer or KeyObject
- **Severity:** should
- **When:** The service signs or verifies many tokens per second with PEM keys
- **Guidance:** JwtSecret, privateKey and publicKey accept any jsonwebtoken secret, including a Node.js KeyObject. The README recommends createSecretKey(), createPrivateKey() and createPublicKey() for performance, and the upstream tests cover KeyObject values at module level and per call. Building the KeyObject once when the options are created avoids re-parsing the PEM text on each sign and verify.
- **Avoid:** Passing the same PEM string on every call, or re-reading the key file inside the secret provider per request.
- **Prefer:** createPrivateKey()/createPublicKey()/createSecretKey() once in the options factory and reuse the KeyObject.
- **Checklist:**
  - Keys are created once, not per sign/verify call
  - Key material is still passed through the options factory rather than a module-level literal
  - KeyObject values work with both the sync and async methods

```ts
import { createPrivateKey, createPublicKey, createSecretKey } from 'node:crypto';

JwtModule.register({
  secret: createSecretKey(Buffer.from(process.env.JWT_SECRET!, 'utf8')),
});

JwtModule.register({
  privateKey: createPrivateKey(process.env.JWT_PRIVATE_PEM!),
  publicKey: createPublicKey(process.env.JWT_PUBLIC_PEM!),
});
```

- **Source:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/README.md#L186-L194
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.spec.ts#L197-L277

## NEST-JWT-BP-010 — Remember that per-call keys win over module options but lose to secretOrKeyProvider

- **Applies to:** JwtSignOptions.secret/privateKey and JwtVerifyOptions.secret/publicKey per call
- **Severity:** info
- **When:** A single call must sign or verify with a key that differs from the module configuration
- **Guidance:** getSecretKey checks secretOrKeyProvider first, then options.secret, then the per-call privateKey or publicKey, then the module secret, then the module privateKey or publicKey. Per-call keys therefore override module options for that one call, but never override a configured provider. mergeJwtOptions then deletes secret, and either privateKey or publicKey, before handing the options to jsonwebtoken, so those Nest-only fields never reach the library.
- **Avoid:** Assuming a per-call secret changes which key a secretOrKeyProvider returns.
- **Prefer:** Per-call keys for narrow, explicit cases (impersonation, a different tenant) and a provider when key choice is dynamic.
- **Checklist:**
  - Per-call key overrides are intentional and documented in the call site
  - No module also configures secretOrKeyProvider when per-call keys are expected to apply
  - Nest-only key fields are not expected to appear in the jsonwebtoken options

```ts
// module has secret, but this one token is signed for another tenant
const tenantToken = await this.jwtService.signAsync(
  { sub: user.id, tenant: 'acme' },
  { secret: await tenants.signingKey('acme'), expiresIn: '5m' },
);
```

- **Source:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.ts#L221-L228
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.ts#L189-L202
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.spec.ts#L457-L493
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/README.md#L158-L178

## NEST-JWT-BP-011 — Pin the signing algorithm and the accepted verification algorithms explicitly

- **Applies to:** signOptions.algorithm and verifyOptions.algorithms
- **Severity:** should
- **When:** Tokens cross a service boundary or the key type could accept more than one algorithm
- **Guidance:** signOptions and verifyOptions are forwarded to jsonwebtoken unchanged apart from the deleted Nest-only key fields, so algorithm and algorithms are the only place where the package can be told which signature schemes to use. Leaving them out gives the decision back to jsonwebtoken's defaults and to the token header: version 9 refuses none and an HMAC token under an RSA key, but accepts every algorithm of the key's family, such as HS512 or PS256. Set signOptions.algorithm to match the configured key and verifyOptions.algorithms to the accepted list, so a token claiming another algorithm is rejected before its signature is trusted.
- **Avoid:** Verifying with no verifyOptions.algorithms while the key type could serve several algorithms.
- **Prefer:** signOptions: { algorithm: 'RS256' } together with verifyOptions: { algorithms: ['RS256'] }.
- **Checklist:**
  - signOptions.algorithm matches the configured key
  - verifyOptions.algorithms lists only the accepted algorithms
  - The signing and verifying configurations agree in one registration

```ts
JwtModule.register({
  privateKey: signingKey,
  publicKey: signingKeyPublic,
  signOptions: { algorithm: 'RS256', expiresIn: '15m' },
  verifyOptions: { algorithms: ['RS256'] },
});
```

- **Source:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.ts#L189-L202
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/interfaces/jwt-module-options.interface.ts#L52-L63
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/package.json#L62-L65
