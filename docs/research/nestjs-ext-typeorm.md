# NestJS pack research — TypeORM repository tokens

2026-12-17 · Independent integration · See the package version below · [V1 evidence policy](../DESIGN.md)

Package snapshot: [`@nestjs/typeorm` 12.0.3](https://github.com/nestjs/typeorm/blob/6c21d6b64fec5227b28ae903ab25ecbddb5b17c8/package.json) at commit `6c21d6b64f`. This is the inspected manifest version, not a claim about the installed application.

## NEST-TYPEORM-001 · Unnamed EntitySchema

When deriving a repository token, the [Nest integration][r1] uses the target class name when a target exists, otherwise the schema name. A schema with neither raises an error. [Unit tests][r2] verify both valid branches and the missing-name rejection.

Preserve the data source identity and distinguish a TypeORM EntitySchema from an ordinary entity class. Report the call and declaration together. Supply a usable target or schema name. A dynamic schema factory can make the effective name indeterminate.

## Ownership

Test a schema with both fields, a name-only schema, and a missing target and name. This check concerns Nest token generation only. It does not require a repository filename, forbid direct manager use or prescribe a query return type.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/typeorm/blob/6c21d6b64fec5227b28ae903ab25ecbddb5b17c8/lib/common/typeorm.utils.ts#L42-L76
[r2]: https://github.com/nestjs/typeorm/blob/6c21d6b64fec5227b28ae903ab25ecbddb5b17c8/tests/unit/typeorm-utils.spec.ts#L5-L33

## Adapter navigation on 2026-12-17

The [module](https://github.com/nestjs/typeorm/blob/6c21d6b64fec5227b28ae903ab25ecbddb5b17c8/lib/typeorm.module.ts) supplies feature inputs to the [provider factory](https://github.com/nestjs/typeorm/blob/6c21d6b64fec5227b28ae903ab25ecbddb5b17c8/lib/typeorm.providers.ts). The [injection decorator](https://github.com/nestjs/typeorm/blob/6c21d6b64fec5227b28ae903ab25ecbddb5b17c8/lib/common/typeorm.decorators.ts) delegates to the [token helper](https://github.com/nestjs/typeorm/blob/6c21d6b64fec5227b28ae903ab25ecbddb5b17c8/lib/common/typeorm.utils.ts). The omitted connection uses the [default name](https://github.com/nestjs/typeorm/blob/6c21d6b64fec5227b28ae903ab25ecbddb5b17c8/lib/typeorm.constants.ts). The [pack](https://github.com/girayk/code-assist-packs/blob/main/npm/@nestjs/typeorm/v12/pack.json) uses its own release and selector origins. [Synthetic tests](../../tests/sites.test.cjs) cover cross-file helper keys, a second model, another channel, defaults, dynamic inputs and redaction. No database connection was made. A candidate links matching inputs only. Token collisions, asynchronous registration and actual consumer module visibility remain open. Avoid deriving placement or query policy from a match.
