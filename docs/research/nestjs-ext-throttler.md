# NestJS pack research — rate limit options

2026-12-17 · Independent integration · See the package version below · [V1 evidence policy](../DESIGN.md)

Package snapshot: [`@nestjs/throttler` 6.8.0](https://github.com/nestjs/throttler/blob/df6ae5a3c4cf495480354d677cc5a50f4bb32abd/package.json) at commit `df6ae5a3c4`. This is the inspected manifest version, not a claim about the installed application.

## NEST-THROTTLE-001 · Non-numeric resolved option

The [guard][r1] converts limit, ttl and blockDuration after resolving effective values. Its [number conversion][r2] accepts nonblank numeric strings, rejects non-numbers and NaN, and names the option and throttler. The [regression][r3] proves the rejection for a nonnumeric TTL.

Use a number in the required unit. Do not add positivity, integer-only or finite-only restrictions based on this check. Resolve overrides before evaluating the effective value. A runtime factory is not itself an error.

## Fixtures

Compare a numeric literal, a numeric string, a blank string and the literal 'one minute'. Test a controller option overridden at a method. Do not read or echo environment values. A request exceeding a valid limit is normal runtime behavior.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/throttler/blob/df6ae5a3c4cf495480354d677cc5a50f4bb32abd/src/throttler.guard.ts#L128-L157
[r2]: https://github.com/nestjs/throttler/blob/df6ae5a3c4cf495480354d677cc5a50f4bb32abd/src/throttler.guard.ts#L328-L349
[r3]: https://github.com/nestjs/throttler/blob/df6ae5a3c4cf495480354d677cc5a50f4bb32abd/src/throttler.guard.spec.ts#L231-L247
