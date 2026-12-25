# NestJS pack research — HTTP adapter configuration

2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · [V1 evidence policy](../DESIGN.md)

## V1 candidates

The following checks apply to the same Nest HTTP application instance. The [registration guard][r1] checks adapter capability, initialization and prior activation. Both [feature entry points][r2] reach it. The tests cover [CSRF registration][r3] and [header registration][r4].

| ID | Proven failure | Correction |
| --- | --- | --- |
| NEST-HTTP-001 | enableCsrfProtection or useSecurityHeaders on an adapter without registerSecurityHook | Select a supporting adapter or supported integration. |
| NEST-HTTP-002 | A call after successful application initialization | Configure before init or listen. |
| NEST-HTTP-003 | A second successful activation attempt for the same feature | Consolidate options into the first call. |
| NEST-HTTP-004 | Explicit empty cookie signing string, empty array or invalid array element | Supply a nonempty string or array of nonempty strings through configuration. |

For HTTP-004 inspect only configuration shape. Never read secret values from files or log them. An omitted option differs from an explicitly empty value. See [signer setup][r5], [validation][r6] and [negative tests][r7].

## Adapter and control-flow boundaries

Test both features on one app, the same feature on two apps, a failed options validation followed by a valid call, and an unresolvable custom adapter. The [retry test][r8] confirms failed validation need not consume the registration. Unawaited startup alone cannot establish execution order.

Do not infer the adapter from dependencies alone. For Express ordering, Fastify constraints, native responses and signed-cookie fallback see [controller and routing evidence](nestjs-controller-routing.md). Adapter-specific plugins require their own versioned evidence.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/nest-application.ts#L692-L714
[r2]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/nest-application.ts#L430-L456
[r3]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/nest-application.spec.ts#L655-L707
[r4]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/nest-application.spec.ts#L797-L837
[r5]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/nest-application.ts#L660-L676
[r6]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/helpers/cookies/cookie-signer.ts#L25-L36
[r7]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/nest-application.spec.ts#L42-L66
[r8]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/nest-application.spec.ts#L797-L812
