# A fixed conversion contract for packs

2026-12-17 · Proposal for discussion · [Engine comparison](engine-comparison.md) · [Decisions](../DESIGN.md)

## What is converted

Convert evidence about an application into inputs for reusable checks. Do not translate arbitrary framework code, execute project configuration or infer rules from package names. The same engine should accept an independently distributed pack without a new dispatch branch.

There are two distinct operations.

1. **Bind a pack once per consumer and version.** Match its manifest against resolved package identities. Validate the contract version, requested input capabilities, output schemas, rule identifiers, evidence references and supported check types. Bind declared inputs to host data and outputs to checks. Reject an invalid required binding before evaluation. A dependency without a matching pack remains unsupported.
2. **Convert each project view independently.** The host supplies immutable, scoped records and stable source references. Simple bindings can select and rename fields directly. When interpretation is required, the pack supplies a pure function with the same output contract. The host validates the records, evaluates checks and compares results across views. The pack never receives a filesystem handle or a live compiler object.

The engine owns the conversion protocol and check implementations. The pack owns the mapping, release-specific parameters, exceptions, sources and correction templates. A transform cannot issue a block, set severity or declare its own evidence sufficient.

## Minimal record contract to test

The host attaches consumer, evaluation context, snapshot and pack binding. A pack cannot override those fields. Each output references a declared binding and input locations. A binding fixes the check type and parameters. Its output carries typed operands or an explicit reason why they are unknown.

For each requested input unit, distinguish produced records, proven exclusion and unresolved mapping. A missing response is a contract failure. An empty collection can establish absence only when the relevant input set and mapping are complete. Schema validation cannot prove a mapping is semantically correct. Require counterexamples for every mapping.

### Conflict between two roles

For [NEXT-APP-001](nextjs-app-router.md), the pack selects active files and computes a segment identity within the effective app root. Preserve route groups and slots for this narrow check. The binding declares two incompatible roles.

| Input | Converted group | Role | Source |
| --- | --- | --- | --- |
| app/items/page.tsx | items | page | file A |
| app/items/route.ts | items | handler | file B |

The engine groups records within the host context and tests whether both declared roles occur. It produces one conflict with both sources. Two records with the same role do not prove this particular conflict. Distinct apps never share a group. Unknown activation of the second file leaves the pair unresolved. Two proven active owners remain a conflict even if a third unrelated input is unknown.

### A callable member on the supplied value

The pack identifies the actual registration API and selects the non-null arguments. The engine resolves each argument as a runtime value, preserving the distinction between a constructor and an instance. Three bindings exercise one check.

| Binding | API selected by pack | Required member supplied by pack |
| --- | --- | --- |
| [NEST-GUARD-002](nestjs-guards.md) | useGlobalGuards | canActivate |
| [NEST-PIPE-002](nestjs-pipes.md) | useGlobalPipes | transform |
| [NEST-INT-002](nestjs-interceptors.md) | useGlobalInterceptors | intercept |

The converted operand is a reference to the argument value with its call site. The engine checks callability on that value. A class with only an instance method fails when supplied directly if the static side is provably closed. A callable static member or an instance with an inherited callable member passes. An opaque factory result remains unresolved. A same-named method on an unrelated receiver is excluded. The decorator path accepts functions and cannot reuse this binding unchanged.

## Limits and falsification

- Test a third binding using only manifest data before adding more conversion features. Do not add a general expression language to handle a difficult case. If a rule cannot be represented faithfully, document the missing operation and require a real case and test before extending the contract.
- A new source syntax may require a separate parser that preserves locations in the original file. A post-parse transform cannot recover information the host never extracted. Keep parser selection and isolation open.
- Validate references, operand types and scope. Reject missing outputs, out-of-scope references, incompatible schemas and timed-out required transforms as failed checks. A typed interface alone does not enforce isolation. The execution mechanism remains undecided.
- Compare the same synthetic workspace with shuffled file order, two consumers and a changed configuration. Expect stable findings, no cross-consumer collisions and re-evaluation of untouched files affected by configuration. Keep uncertain baselines explicit.

This is a paper comparison using the linked reviews. No parser, runtime, fixture or upstream test was executed. These two check types do not establish coverage of all reviewed rules.
