# Static expression resolution for independent framework packs

2026-12-17 · Research proposal · [Approved execution strategy](../DESIGN.md#2026-12-17--v1-uses-scoped-full-resolution-b) · [Data flow draft](../specs/engine-data-flow.md)

## The question a pack needs answered

Given a source expression and a consumer, what value or identity can the engine prove at this use site, and why? A second question is often answerable even when the first has several answers. Do these two expressions always select the same key? For example, a single immutable variable can hold either of two strings. Both reads of that variable still agree.

Keep the JavaScript and TypeScript semantics in the engine. A pack selects an expression, names the fields or identity it needs, supplies versioned framework mappings and interprets the resulting evidence. The engine can answer both [NestJS token comparisons](nestjs-injection-tracing.md) and [Next.js option checks](nextjs-data-fetching.md) without knowing either API.

## Evidence from existing tools

| Approach | What the evidence supports | Limit for this project |
| --- | --- | --- |
| TypeScript checker alone | The [API guide](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API) and [v5.9.3 declarations](https://github.com/microsoft/TypeScript/blob/v5.9.3/src/compiler/types.ts#L5179-L5273) expose symbol and alias lookup. The [alias resolver](https://github.com/microsoft/TypeScript/blob/v5.9.3/src/compiler/checker.ts#L4270-L4289) tracks circular resolution. | [getConstantValue](https://github.com/microsoft/TypeScript/blob/v5.9.3/src/compiler/checker.ts#L50811-L50829) handles enum members and certain const enum accesses. It cannot compute an arbitrary helper call. A [type assertion](https://www.typescriptlang.org/docs/handbook/2/everyday-types.html#type-assertions) supplies no runtime guarantee. |
| Angular compiler partial evaluation as a precedent | In 20.3.0 the [interpreter](https://github.com/angular/angular/blob/20.3.0/packages/compiler-cli/src/ngtsc/partial_evaluator/src/interpreter.ts#L527-L574) creates a fresh parameter scope, binds arguments and defaults, and visits a return expression. [Template interpolation](https://github.com/angular/angular/blob/20.3.0/packages/compiler-cli/src/ngtsc/partial_evaluator/src/interpreter.ts#L218-L231) retains the source of an unresolved part. | The reviewed function path requires a single return statement. Unknown conditional tests propagate uncertainty. Applying these limits unchanged would lose simple local variables and correlated alternatives. |
| Host-owned, bounded expression analysis over resolved declarations | Recommended to investigate. A language adapter supplies syntax, declarations, source ranges and module identities. An independent analysis step traces values. | Requires explicit handling of effects, identity and termination. No parser, compiler dependency or evaluator implementation has been selected. |

The [TypeScript program test](https://github.com/microsoft/TypeScript/blob/v5.9.3/src/testRunner/unittests/programApi.ts#L209-L220) checks diagnostics after a symbol lookup. It does not test helper evaluation. Angular's [evaluator tests](https://github.com/angular/angular/blob/20.3.0/packages/compiler-cli/src/ngtsc/partial_evaluator/test/evaluator_spec.ts#L33-L76) check imported constants, calls and defaults that refer to earlier parameters. Its [diagnostic test](https://github.com/angular/angular/blob/20.3.0/packages/compiler-cli/src/ngtsc/partial_evaluator/test/diagnostics_spec.ts#L205-L226) points to both the call and the declaration when a function also logs a message.

## Worked trace: NestJS

Assume one consumer, one active module, a reachable controller and these synthetic declarations. The wrapper name is arbitrary.

```ts
// keys.ts
export function makeKey(name = 'USERS') {
  const suffix = 'SERVICE';
  return `${name}_${suffix}`;
}

// barrel.ts
export { makeKey as serviceKey } from './keys';

// consumer.ts
import { Controller, Inject, Injectable, Module } from '@nestjs/common';
import { serviceKey as getServiceToken } from './barrel';

@Injectable()
class UsersService {}

@Controller()
class UsersController {
  constructor(@Inject(getServiceToken()) private readonly users: UsersService) {}
}

@Module({
  controllers: [UsersController],
  providers: [{ provide: 'USERS_SERVICE', useClass: UsersService }]
})
export class UsersModule {}
```

1. The pack selects the argument of the resolved Inject decorator. Retain the declared type separately.
2. The engine follows the local import and re-export to the function declaration. Establish a runtime value binding in this module instance. A type-only declaration is insufficient.
3. Bind the omitted argument to the default and trace the immutable local initializer. The [default parameter rule](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Functions/Default_parameters) also applies to known undefined. An unknown argument may have a value.
4. Both template substitutions are known strings. The result is USERS_SERVICE. Trace the registration's provide expression independently and compare the keys.
5. The pack checks visibility and binding kind. If this is the only visible registration, the selected implementation is UsersService. Changing the argument to 'ORDERS' changes the lookup. If the required token is absent in a complete scope, report the injection site, helper return, and mismatched registration when relevant. Suggest reusing the intended exported key or providing the missing binding.

This example goes beyond Angular's single-statement path. An unrelated local name, a coincidental suffix or a matching TypeScript annotation cannot establish the answer.

## What the analysis must preserve

- **Use-site state.** Track declarations, lexical scope, initialization order, aliases and possible writes. A const object can change. Never read a getter, call project code or load a module to discover a value. Trace supported expressions in source. Account for observable effects of earlier expressions even if their result is unused.
- **Call context.** Preserve argument bindings, captures, source ranges and invocation identity. A call and a reference to its function are different. A helper's return annotation alone cannot settle its result. Treat unknown external code, effects, throws and unproven fallthrough explicitly. A known result on normal return does not prove that a call completes.
- **Identity.** [Symbol()](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Symbol) creates a fresh identity per invocation. [Symbol.for()](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Symbol/for) can reuse a key in the same registry. Verify the actual built-in binding. A user function named Symbol requires ordinary call analysis. Memoizing a helper by name and arguments alone can accidentally merge fresh identities.
- **Conditions.** Keep alternatives tied to the same proven stable condition. Compare only feasible pairs. Separate calls to a mutable flag reader cannot share a condition by spelling. When the token may vary but lookup always succeeds, record existence separately from the identity of the selected implementation.
- **Limits.** Preserve unresolved dependency paths and distinguish re-entering an expression from a framework dependency cycle. A required evaluator that exhausts its operational budget fails the check. A successful analysis with genuinely unavailable runtime evidence reports the reason. Neither is proof of a missing provider.

## Cross-check: Next.js

For NEXT-FETCH-001, select the resolved framework fetch call and inspect the final cache and next.revalidate fields of the second argument. [Object spread order](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/Spread_syntax#overriding_properties) matters. For plain data records with no relevant side effects:

| Options | Expected result for this predicate |
| --- | --- |
| `{ ...opts, cache: 'no-store', next: { revalidate: 60 } }` | Both final fields are known. Report the conflicting pair together. |
| `{ cache: 'no-store', next: { revalidate: 60 }, ...opts }` | Unresolved if opts can override either field. Preserve the spread site. |
| `{ cache: 'no-store', next: { revalidate: 60 }, ...{ next: { tags: ['users'] } } }` | The later next object replaces the earlier one. No positive interval remains. |

A missing field and an explicit undefined value are distinct observations. A correction should align both settings with the application's intended cache behavior. Do not select a cache policy on the user's behalf. Unknown properties irrelevant to both paths need not make the result unknown.

## Verification scope

Context7 and DeepWiki assisted discovery. The TypeScript release sources above take precedence over examples from other compiler versions. The Angular sources illustrate mechanisms and limits. They impose no framework rules on this project. Source and assertions were read. No upstream tests, application code or evaluator ran. The examples are proposals for synthetic acceptance checks.
