# NestJS pack research — Passport strategy callbacks

2026-12-17 · Independent integration · See the package version below · [V1 evidence policy](../DESIGN.md)

Package snapshot: [`@nestjs/passport` 12.0.2](https://github.com/nestjs/passport/blob/4740e765685085ca35ed9b0f34dda6429b3992cf/package.json) at commit `4740e76568`. This is the inspected manifest version, not a claim about the installed application.

## Callback discovery

The [strategy factory][r1] invokes validate on the instance and may derive callback arity from the prototype or an explicit number. The [strategy tests][r2] accept a property function with no prototype method as well as explicit arity.

## V1 boundary

Do not flag a class merely because its prototype lacks validate. Check for inherited members, property initializers and mixin construction. The tests exercise construction and arity, not success of every authentication request. No independent blocking rule follows from this pass.

Use local synthetic classes to compare method syntax, arrow-property syntax and an unresolved mixin. Never use real credentials or invoke a strategy during analysis.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/passport/blob/4740e765685085ca35ed9b0f34dda6429b3992cf/lib/passport/passport.strategy.ts#L75-L124
[r2]: https://github.com/nestjs/passport/blob/4740e765685085ca35ed9b0f34dda6429b3992cf/test/common/passport-strategy.e2e-spec.ts#L6-L51
