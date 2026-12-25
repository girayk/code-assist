# NestJS pack research — JWT service call contracts

2026-12-17 · Independent integration · See the package version below · [V1 evidence policy](../DESIGN.md)

Package snapshot: [`@nestjs/jwt` 12.0.5](https://github.com/nestjs/jwt/blob/75cabf306592d81cd8e016ce40b10d3bc691851d/package.json) at commit `75cabf3065`. This is the inspected manifest version, not a claim about the installed application.

## NEST-JWT-001 · Incompatible string payload and signing options

[Both signing paths][r1] reject a string payload with object-only options. [Tests][r2] explicitly cover expiresIn and notBefore, including options inherited from the service configuration. Determine the effective options before reporting the offending call. Where claims are intended, use the supported object payload shape. Never recommend removing an expiry requirement to avoid the error.

## Proposed fixtures and limits

Compare string and object payloads under identical literal options, a string inheriting expiresIn and an unresolved provider. The positive test expressions lack a terminal matcher, so add explicit positive assertions locally. Analyze only types and option names. Never inspect, generate or log key material or token values.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/jwt/blob/75cabf306592d81cd8e016ce40b10d3bc691851d/lib/jwt.service.ts#L66-L118
[r2]: https://github.com/nestjs/jwt/blob/75cabf306592d81cd8e016ce40b10d3bc691851d/lib/jwt.service.spec.ts#L555-L604
