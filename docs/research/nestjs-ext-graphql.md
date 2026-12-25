# NestJS pack research — GraphQL code-first metadata

2026-12-17 · Independent integration · See the package version below · [V1 evidence policy](../DESIGN.md)

Package snapshot: [`@nestjs/graphql` 14.2.2](https://github.com/nestjs/graphql/blob/c26cc05030d12ea68877e0c2433dfaa76a6893de/packages/graphql/package.json) at commit `c26cc05030`. This is the inspected manifest version, not a claim about the installed application.

## Runtime candidates

| ID | Invalid call | Correction |
| --- | --- | --- |
| NEST-GQL-001 | registerEnumType without options or with a missing, empty or non-string name | Supply an explicit nonempty schema name. |
| NEST-GQL-002 | createUnionType with invalid name under the same predicate | Supply a nonempty name in the options object. |
| NEST-GQL-003 | createUnionType with a non-function types property | Supply a function returning member classes. |

[Enum registration][r1] and [union construction][r2] throw immediately. The [test matrix][r3] covers missing options, names and member factories. The function check does not prove the returned members are valid. Do not equate whitespace with the empty string under this predicate.

## Schema boundaries

Apply the checks to resolved factory calls, including renamed imports. A schema-first declaration alone does not require code-first metadata. The [resolver guide](https://docs.nestjs.com/graphql/resolvers) allows generated metadata through the CLI plugin. Do not flag every missing Field decorator. Compare the [subscription payload contract](https://docs.nestjs.com/graphql/subscriptions) after any explicit resolver transformation. Preserve custom union type resolution as an exception to the [default instance-based behavior](https://docs.nestjs.com/graphql/unions-and-enums).

Test an empty name, a literal array in place of the member factory, a valid deferred factory and dynamically assembled options. Driver-specific federation and subscription transport checks need separate evidence.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/graphql/blob/c26cc05030d12ea68877e0c2433dfaa76a6893de/packages/graphql/lib/type-factories/register-enum-type.factory.ts#L50-L66
[r2]: https://github.com/nestjs/graphql/blob/c26cc05030d12ea68877e0c2433dfaa76a6893de/packages/graphql/lib/type-factories/create-union-type.factory.ts#L58-L80
[r3]: https://github.com/nestjs/graphql/blob/c26cc05030d12ea68877e0c2433dfaa76a6893de/packages/graphql/tests/type-factories/enum-union-options-validation.spec.ts#L20-L73
