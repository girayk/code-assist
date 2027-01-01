# nest-jwt 12.0.5 — verification-and-guards

Official best practices for @nestjs/jwt (verification-and-guards). Read the linked upstream sources before implementing this area.

## NEST-JWT-BP-012 — Verify tokens in one guard or strategy and answer 401 from there

- **Applies to:** JwtService.verify/verifyAsync called from a Nest guard or Passport strategy
- **Severity:** must
- **When:** A route must require a valid bearer token
- **Guidance:** JwtService.verify() and verifyAsync() do not return a failure value: jsonwebtoken throws, and @nestjs/jwt propagates that throw out of the service. Verification belongs in one guard (or a Passport strategy, which verifies before it calls validate()) that extracts the token, awaits verifyAsync, and converts a rejection into a 401 before the handler runs. The Nest authentication docs describe the same shape: the strategy verifies the signature and decodes the JSON, and validate() maps the claims to a user object.
- **Avoid:** Calling jwtService.verify() inside controllers or services and letting the jsonwebtoken error escape as a 500.
- **Prefer:** A CanActivate guard that awaits verifyAsync in a try/catch and throws UnauthorizedException, or a Passport JWT strategy with the same behaviour.
- **Checklist:**
  - One guard or strategy owns token extraction and verification
  - A verification failure becomes 401, not 500
  - The verified payload is attached to the request for handlers to read

```ts
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly jwtService: JwtService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) throw new UnauthorizedException();
    try {
      req.user = await this.jwtService.verifyAsync(token);
      return true;
    } catch {
      throw new UnauthorizedException();
    }
  }
}
```

- **Source:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.ts#L119-L141
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.ts#L143-L168
- **Also:** https://docs.nestjs.com/llms-full.txt#passport-auth

## NEST-JWT-BP-013 — Map the re-exported jsonwebtoken error classes to distinct 401 responses

- **Applies to:** TokenExpiredError, NotBeforeError and JsonWebTokenError from @nestjs/jwt
- **Severity:** should
- **When:** A guard or interceptor reports why a token was rejected
- **Guidance:** @nestjs/jwt re-declares TokenExpiredError, NotBeforeError and JsonWebTokenError from jsonwebtoken as values, so instanceof checks keep working under ESM and a client can tell an expired token (refresh it) from a malformed or wrongly signed one (sign in again). TokenExpiredError and NotBeforeError extend JsonWebTokenError, so test them first. Any other error, such as a failing key provider, is a server problem and is rethrown. Distinguishing them keeps refresh logic on the client correct and keeps the failure reason out of the response body.
- **Avoid:** A single catch-all that answers 500, or an error message echoing the jsonwebtoken failure text to the client.
- **Prefer:** catch (error) with instanceof TokenExpiredError and instanceof JsonWebTokenError branches, each raising a 401 with a stable client-facing code.
- **Checklist:**
  - Errors are matched with instanceof against the re-exported classes
  - Expired tokens are distinguishable from invalid ones
  - No internal error text is returned to the caller
  - Other errors are rethrown and not reported as 401

```ts
import { JsonWebTokenError, TokenExpiredError } from '@nestjs/jwt';

try {
  req.user = await this.jwtService.verifyAsync(token);
  return true;
} catch (error) {
  if (error instanceof TokenExpiredError) {
    throw new UnauthorizedException({ code: 'token_expired' });
  }
  if (error instanceof JsonWebTokenError) {
    throw new UnauthorizedException({ code: 'invalid_token' });
  }
  throw error; // for example a failing key provider: not a bad token
}
```

- **Source:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/index.ts#L9-L21
- **Also:** https://github.com/auth0/node-jsonwebtoken/blob/ed59e76ea37a80f54b833668c02a5271984dcba3/lib/TokenExpiredError.js#L1-L13
- **Also:** https://docs.nestjs.com/security/authentication.md

## NEST-JWT-BP-014 — Constrain verification with algorithms, issuer and audience

- **Applies to:** verifyOptions passed to JwtModule.register/registerAsync or to verify/verifyAsync
- **Severity:** must
- **When:** The application verifies tokens it did not mint, or shares one key across several token audiences
- **Guidance:** verifyOptions is merged with the per-call options and forwarded to jsonwebtoken, so algorithms, issuer, audience, subject, clockTolerance and maxAge are all available. Restricting algorithms keeps a token from choosing its own signature scheme, and checking issuer and audience keeps a token minted for another service (or another purpose) from being accepted here. The Nest authentication guidance takes the same position: issuer and audience are required when the key comes from an identity provider, and clockTolerance is for another issuer's clock. It must be a number of seconds: a string such as '30s' makes jsonwebtoken skip the exp, nbf and maxAge checks.
- **Avoid:** Verifying with only a secret and no algorithms, issuer or audience restriction.
- **Prefer:** verifyOptions: { algorithms: ['RS256'], issuer: 'store-api', audience: 'store-web' } at registration, overridden per call only where needed.
- **Checklist:**
  - algorithms is an explicit allow-list
  - issuer and audience are checked for tokens from another source
  - clockTolerance is a number of seconds and is only widened for a known clock skew

```ts
JwtModule.register({
  publicKey: identityProviderPublicKey,
  verifyOptions: {
    algorithms: ['RS256'],
    issuer: 'https://issuer.example.com',
    audience: 'store-api',
    clockTolerance: 30, // seconds, never a string
    maxAge: '1h',
  },
});
```

- **Source:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.ts#L119-L141
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/interfaces/jwt-module-options.interface.ts#L60-L63
- **Also:** https://docs.nestjs.com/security/authentication.md
- **Also:** https://github.com/auth0/node-jsonwebtoken/blob/ed59e76ea37a80f54b833668c02a5271984dcba3/verify.js#L175-L192

## NEST-JWT-BP-015 — Use decode only for inspection, never as an authorisation check

- **Applies to:** JwtService.decode
- **Severity:** avoid
- **When:** Reading claims for logging, debugging, routing or client-side hints
- **Guidance:** decode() is a thin pass-through to jsonwebtoken.decode: it splits the token and returns the payload (or the header, payload and signature object with complete: true) without touching the signature or the expiry, and returns null for a malformed token. Anything read from decode() is attacker-controlled input, so it can drive logging or UI hints but never a permission decision or a lookup key that grants access.
- **Avoid:** const user = jwtService.decode(token) followed by trusting user.sub or user.roles.
- **Prefer:** decode() for diagnostics only; every access decision goes through verify()/verifyAsync() first.
- **Checklist:**
  - No decode() result is used for authentication or authorisation
  - A null decode result is handled
  - Anything read from a decoded token is treated as untrusted input

```ts
// diagnostics only: the signature and expiry are not checked here
const peeked = this.jwtService.decode<{ sub?: string }>(token);
this.logger.debug(`token subject ${peeked?.sub ?? 'unknown'}`);

// authorisation always verifies first
const payload = await this.jwtService.verifyAsync<{ sub: string }>(token);
```

- **Source:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.ts#L170-L187
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.spec.ts#L646-L713
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/README.md#L171-L174

## NEST-JWT-BP-016 — Call verifyAsync in guards whenever the key comes from an async provider

- **Applies to:** Guards and strategies that verify tokens with a secretOrKeyProvider
- **Severity:** must
- **When:** The module uses secretOrKeyProvider that can return a Promise
- **Guidance:** verify() resolves the key and then checks whether it is a Promise: when it is, it logs "For async version of \"secretOrKeyProvider\", please use \"verifyAsync\"", suppresses the rejection and throws WrongSecretProviderError. A guard that calls verify() therefore fails every request instead of verifying it. Guards can be async, so await verifyAsync and let the rejection reach the error mapping.
- **Avoid:** A synchronous canActivate() that calls jwtService.verify() against a registered async secretOrKeyProvider.
- **Prefer:** async canActivate() that awaits jwtService.verifyAsync(token) and maps rejections to 401.
- **Checklist:**
  - No guard calls verify() when a provider is configured
  - WrongSecretProviderError is never surfaced as a 500
  - The guard's promise is awaited by Nest (canActivate returns a Promise)

```ts
async canActivate(ctx: ExecutionContext): Promise<boolean> {
  const token = extractBearer(ctx.switchToHttp().getRequest());
  if (!token) throw new UnauthorizedException();
  try {
    ctx.switchToHttp().getRequest().user = await this.jwtService.verifyAsync(token);
    return true;
  } catch (error) {
    throw new UnauthorizedException();
  }
}
```

- **Source:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.ts#L128-L134
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/lib/jwt.service.ts#L143-L168
- **Also:** https://github.com/nestjs/jwt/blob/11a32a6a01fb90c6bdd941186d85078b9e6d55d4/README.md#L162-L169
