# NestJS pack research — modules and dependency injection

Recorded 2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · Research only

The first two reviews produced 31 candidate IDs. They describe observable failure scenarios. Several share a single cause and may become one check. No pack code or fixtures have been written. The upstream source and tests were read, not executed.

## Evidence and scope

- V1 accepts explicit requirements in official documentation or a framework error backed by an upstream test of that behavior. Recommendations, warnings and example layouts alone cannot justify blocking. User-defined architecture belongs to V2.
- Each row links the implementation and a relevant upstream test. The exception column comes from the implementation. Some tests assert only rejection or a failed lookup. Read the evidence limits below before implementing any check.
- Apply these findings only to the inspected version until other versions are verified. A dependency range alone may leave the installed version unknown.
- Report only new violations. When a dynamic registration, runtime token, scope or resolution order cannot be established, report the uncertainty explicitly. Never equate an unknown value with JavaScript `undefined`.
- Keep Nest-specific decorators, metadata keys, token semantics and exceptions in the pack. Any engine capability needs a concrete rule and a fixture.

## 1. Modules, providers, scopes and global enhancers

| Candidate | Condition and response | Nest exception | Evidence |
| --- | --- | --- | --- |
| NEST-MOD-001 | A class marked @Injectable() appears in imports. Register the provider or import its module. | `InvalidClassModuleException` | [Source][s225-235] · [Test][S530-536] |
| NEST-MOD-002 | A @Controller() class appears in imports. Register it in controllers. | `InvalidClassModuleException` | [Source][s236-242] · [Test][S537-543] |
| NEST-MOD-003 | A @Catch() class appears in imports. Register the filter in the appropriate context. | `InvalidClassModuleException` | [Source][s243-245] · [Test][S544-550] |
| NEST-MOD-004 | An imports entry resolves to undefined. Report its index and inspect the import path. | `UndefinedModuleException` | [Source][s177-182] · [Test][S1123-1132] |
| NEST-MOD-005 | An imports entry has another falsy value. The fixture uses null. Omit the entry when the feature is disabled. | `InvalidModuleException` | [Source][s183-190] · [Test][S1133-1142] |
| NEST-MOD-006 | An entry in providers is undefined. Show the index and fix or remove the unresolved entry. | `UndefinedModuleEntryException` | [Source][s287-298] · [Test][S1144-1164] |
| NEST-MOD-007 | An entry in controllers is undefined. Show the index and fix or remove the unresolved entry. | `UndefinedModuleEntryException` | [Source][s312-320] · [Test][S1144-1164] |
| NEST-MOD-008 | An entry in exports is undefined. Show the index and fix or remove the unresolved entry. | `UndefinedModuleEntryException` | [Source][s342-354] · [Test][S1144-1164] |
| NEST-MOD-009 | The exported token is neither a local provider nor an imported module class. Re-export the imported module where appropriate. | `UnknownExportException` | [Source][m492-508] · [Test][M581-606] |
| NEST-PRV-001 | A custom provider supplies no accepted binding. Check useClass, useValue, useFactory and useExisting using the distinct predicates below. | `InvalidProviderException` | [Source][m310-351] · [Test][M185-215] |
| NEST-DI-001 | A factory inject array contains a hole, null, undefined or an object with a null token. Supply a valid token or remove the entry. | `UndefinedDependencyException` | [Source][i650-680] · [Test][I2563-2610] |
| NEST-DI-002 | get() targets a request-scoped provider. Use resolve() with the intended context. | `InvalidClassScopeException` | [Source][a22-35] · [Test][R568-572] |
| NEST-DI-003 | get() targets a transient provider. Use resolve(). | `InvalidClassScopeException` | [Source][a22-35] · [Test][A785-805] |
| NEST-DI-004 | get() targets a provider with a non-static dependency tree. Check indirect dependencies and attached enhancers before suggesting resolve(). | `InvalidClassScopeException` | [Source][a22-35] · [Test][A983-1011] |
| NEST-DI-005 | ModuleRef.create() requires a request-scoped dependency but receives no context ID or the static context. Supply the request context. Include property injection. | `RequestScopedCreateException` | [Source][r189-255] · [Test][R447-476] |
| NEST-GLOBAL-001 | APP_GUARD uses a class as useValue without a callable canActivate on that value. Supply an instance or useClass. | `InvalidEnhancerException` | [Source][h9-31] · [Test][S863-878] |
| NEST-GLOBAL-002 | An APP_GUARD factory returns a non-null object without a callable canActivate. Return a valid guard. | `InvalidEnhancerException` | [Source][s809-822] · [Test][S879-886] |
| NEST-GLOBAL-003 | A global enhancer registered as static has a non-static dependency tree. Review the registration scope for useExisting, useFactory or useClass. The tests exercise APP_GUARD. | `RequestScopedGlobalEnhancerException` | [Source][s767-797] · [Test][S768-815] |

### Cases to preserve

- **MOD-001–003.** Resolve imports and decorators, including aliases and forward references. A class name ending in Service or Controller is insufficient evidence.
- **MOD-004–008.** A conditional import such as `flag && PaymentsModule` contributes `false` only when the flag is known to be false. The [upstream tests][S1123-1142] for invalid imports check exception types inside catch blocks. Add explicit rejection assertions in our own fixtures.
- **MOD-009.** A module can inject a provider exported by an imported module without acquiring the right to export that token directly. Test both a local provider export and an imported module re-export.
- **PRV-001.** [The binding predicates][m334-348] check ownership of the `useValue` property. Preserve `false`, `null` and explicit `undefined` at this step. The other three predicates reject nullish bindings. Test each invalid form in isolation.
- **DI-001.** An empty inject array is valid. A sparse array contains a missing element. See the [sparse array regression test][I491-521].
- **GLOBAL-001–003.** The [shared helper][h9-31] checks callable methods for guards, pipes and interceptors. Verify each registration path separately. A [static factory returning nothing][S816-831] is skipped. An [invalid APP_FILTER in this path][S887-901] only emits a warning, so it cannot justify a V1 block here.

## 2. Dependency resolution and circular dependencies

| Candidate | Condition and response | Nest exception | Evidence |
| --- | --- | --- | --- |
| NEST-DI-006 | No visible provider satisfies a required token. Check local bindings, imports, re-exports, global modules and dynamic registrations. | `UnknownDependenciesException` | [Source][i892-955] · [Test][o79-96] |
| NEST-DI-007 | The only candidate is private to an imported module. Expose the intended token through an export. | `UnknownDependenciesException` | [Source][i989-1028] · [Test][I1056-1192] |
| NEST-DI-008 | An intermediate module imports a module without re-exporting it. Restore the export path or directly import the providing module. | `UnknownDependenciesException` | [Source][i989-1018] · [Test][I1223-1261] |
| NEST-DI-009 | A provider requires its own registration token directly. Remove the self-reference. | `UnknownDependenciesException` | [Source][i901-910] · [Test][e237-246] |
| NEST-DI-010 | A custom provider requests its own token. Compare token identity after resolving the registration. | `UnknownDependenciesException` | [Source][i901-910] · [Test][e256-264] |
| NEST-DI-011 | A required injection parameter resolves to undefined at runtime. Check the explicit token and runtime metadata. | `UndefinedDependencyException` | [Source][i727-745] · [Test][I453-462] |
| NEST-DI-012 | A subclass declares a new constructor with an unresolved required parameter. Parent optional flags do not apply to that constructor. | `UnknownDependenciesException` | [Source][i693-720] · [Test][b48-82] |
| NEST-CIRC-001 | A pending provider waits on its inquirer in the same resolution context. Inspect deferred references and context before reporting the cycle. | `CircularDependencyException` | [Source][i216-240] · [Test][I202-222] |
| NEST-CIRC-002 | Two required factory providers depend on one another. Break the factory cycle. | `CircularDependencyException` | [Source][i226-235] · [Test][c56-66] |
| NEST-CIRC-003 | A required factory chain returns to its starting token. The test covers three factories. Report the full path. | `CircularDependencyException` | [Source][i226-235] · [Test][c68-79] |
| NEST-CIRC-004 | A useClass binding closes an unresolved cycle with a regular provider. Follow the implementation behind the token. | `CircularDependencyException` | [Source][i226-235] · [Test][c23-54] |
| NEST-CIRC-005 | A useExisting alias closes an unresolved three-class cycle. Include the alias in the reported path. | `CircularDependencyException` | [Source][i1052-1084] · [Test][c81-88] |
| NEST-CIRC-006 | A one-sided forwardRef between request-scoped providers fails when the plain side is resolved directly in the tested context. Verify entry point and scope. | `CircularDependencyException` | [Source][i226-235] · [Test][f206-300] |

### Resolution and false positives

1. Compare actual token identities. Preserve distinctions between class references, strings and symbols. Follow [alias chains and imported aliases][I1337-1389]. A repeated provider class in different modules can be valid ([integration test][e22-80]).
2. Resolve local bindings first. Include [global module bindings][G408-427], [global and dynamic module tests][g254-305] and [dynamic exports by object or token][e268-285]. Follow [first-match behavior][I1145-1192]. DI-007 and DI-008 explain DI-006 only if no other path satisfies the token. Report the most specific cause once.
3. Preserve optional constructor and property injection ([constructor][I2290-2339], [property][I2386-2431]) and [optional factory tokens][o5-78]. A missing optional dependency can yield `undefined`. Failure to instantiate a registered dependency can propagate during context resolution. The [integration tests][p70-126] also cover a transient failure tolerated at bootstrap.
4. For DI-012, preserve inherited optional flags when the subclass inherits the constructor. Inspect runtime metadata before deciding whether it declares a replacement.
5. For DI-011, [the unit test][I453-462] only checks that rejection occurs. The exact exception is visible in source. A missing token and an unregistered token have different causes.

### Circular dependencies and counterexamples

Separate file imports, module imports, constructor dependencies, property injection, aliases and factory dependencies. A graph cycle alone cannot establish that Nest will reject the application.

- [Provider cycles][w6-18], [module cycles][u7-19] and [property injection cycles][v7-19] have working upstream examples. The [official guide](https://docs.nestjs.com/fundamentals/circular-dependency) documents forward references and deferred provider lookup via `ModuleRef`. Do not suggest forward references as a general fix for factory cycles.
- A diamond (`Top → Left → Bottom` and `Top → Right → Bottom`) is [a shared dependency][c90-101]. A [self-referencing dynamic module options object][d5-15] also does not establish an injection cycle.
- The [request-scoped fixture][f240-300] shows why entry order matters. It rejects direct resolution of the plain side in the tested one-sided setup and accepts two-sided forward references. Preserve the [separate-context case][I202-222].
- **Evidence caveat.** The [forwardRef self-injection test][e247-255] names self-injection, but its [fixture](https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/src/self-injection/self-injection-provider.module.ts) references a different, unregistered class. Do not count it as independent proof of self-injection. The [same-name test][e219-227] also [registers only the string value](https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/src/inject/inject-same-name.module.ts). Add a fixture that actually instantiates the consumer.

## What a diagnostic needs

Show the changed file and line, the failed condition, the applicable rule and source, and a concrete correction. For a proven cycle, include each participating token and source location, for example `UsersService → OrdersService → PaymentsService → UsersService`. Distinguish the edge introduced by the change from pre-existing edges.

## Open verification work

- Reproduce each candidate with a failing fixture and a nearby valid case. Cover dynamic values explicitly. Never use a user's real project as a fixture without permission.
- Verify the minimal evidence needed for each check before assigning it to a pre-write hook or a project-wide check. Runtime-only failures may remain indeterminate.
- Continue with [HTTP controllers and routing](nestjs-controller-routing.md). No implementation plan or pack API has been approved.

[s225-235]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L225-L235
[S530-536]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L530-L536
[s236-242]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L236-L242
[S537-543]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L537-L543
[s243-245]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L243-L245
[S544-550]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L544-L550
[s177-182]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L177-L182
[S1123-1132]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L1123-L1132
[s183-190]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L183-L190
[S1133-1142]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L1133-L1142
[s287-298]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L287-L298
[S1144-1164]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L1144-L1164
[s312-320]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L312-L320
[s342-354]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L342-L354
[m492-508]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/module.ts#L492-L508
[M581-606]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/module.spec.ts#L581-L606
[m310-351]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/module.ts#L310-L351
[M185-215]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/module.spec.ts#L185-L215
[i650-680]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L650-L680
[I2563-2610]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/injector.spec.ts#L2563-L2610
[a22-35]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/abstract-instance-resolver.ts#L22-L35
[R568-572]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/module-ref.spec.ts#L568-L572
[A785-805]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/nest-application-context.spec.ts#L785-L805
[A983-1011]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/nest-application-context.spec.ts#L983-L1011
[r189-255]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/module-ref.ts#L189-L255
[R447-476]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/module-ref.spec.ts#L447-L476
[h9-31]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/helpers/assert-enhancer.ts#L9-L31
[S863-878]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L863-L878
[s809-822]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L809-L822
[S879-886]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L879-L886
[s767-797]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/scanner.ts#L767-L797
[S768-815]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L768-L815
[S1123-1142]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L1123-L1142
[m334-348]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/module.ts#L334-L348
[I491-521]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/injector.spec.ts#L491-L521
[S816-831]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L816-L831
[S887-901]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/scanner.spec.ts#L887-L901
[i892-955]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L892-L955
[o79-96]: https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/optional-factory-provider-dep.spec.ts#L79-L96
[i989-1028]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L989-L1028
[I1056-1192]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/injector.spec.ts#L1056-L1192
[i989-1018]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L989-L1018
[I1223-1261]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/injector.spec.ts#L1223-L1261
[i901-910]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L901-L910
[e237-246]: https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/injector.spec.ts#L237-L246
[e256-264]: https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/injector.spec.ts#L256-L264
[i727-745]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L727-L745
[I453-462]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/injector.spec.ts#L453-L462
[i693-720]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L693-L720
[b48-82]: https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/inherited-optional.spec.ts#L48-L82
[i216-240]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L216-L240
[I202-222]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/injector.spec.ts#L202-L222
[i226-235]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L226-L235
[c56-66]: https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/circular-custom-providers.spec.ts#L56-L66
[c68-79]: https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/circular-custom-providers.spec.ts#L68-L79
[c23-54]: https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/circular-custom-providers.spec.ts#L23-L54
[i1052-1084]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/injector.ts#L1052-L1084
[c81-88]: https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/circular-custom-providers.spec.ts#L81-L88
[f206-300]: https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/request-scoped-forward-ref.spec.ts#L206-L300
[I1337-1389]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/injector.spec.ts#L1337-L1389
[e22-80]: https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/injector.spec.ts#L22-L80
[G408-427]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/injector/container.ts#L408-L427
[g254-305]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/container.spec.ts#L254-L305
[e268-285]: https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/injector.spec.ts#L268-L285
[I1145-1192]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/injector.spec.ts#L1145-L1192
[I2290-2339]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/injector.spec.ts#L2290-L2339
[I2386-2431]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/injector/injector.spec.ts#L2386-L2431
[o5-78]: https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/optional-factory-provider-dep.spec.ts#L5-L78
[p70-126]: https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/optional-failing-dependency.spec.ts#L70-L126
[w6-18]: https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/circular.spec.ts#L6-L18
[u7-19]: https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/circular-modules.spec.ts#L7-L19
[v7-19]: https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/circular-property-injection.spec.ts#L7-L19
[c90-101]: https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/circular-custom-providers.spec.ts#L90-L101
[d5-15]: https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/circular-structure-dynamic-modules.spec.ts#L5-L15
[f240-300]: https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/request-scoped-forward-ref.spec.ts#L240-L300
[e247-255]: https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/injector.spec.ts#L247-L255
[e219-227]: https://github.com/nestjs/nest/blob/v12.7.2/integration/injector/e2e/injector.spec.ts#L219-L227
