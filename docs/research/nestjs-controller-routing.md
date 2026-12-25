# NestJS pack research — HTTP controllers and routing

Recorded 2026-12-17 · [nestjs/nest v12.7.2](https://github.com/nestjs/nest/tree/v12.7.2) · Research only

This review continues the [core and DI research](nestjs-core.md) under the [V1 evidence policy](../DESIGN.md). The earlier 31 candidates keep their IDs. The eleven scenarios below are candidates for HTTP applications. No rule was implemented and no upstream tests were executed.

**Main finding.** A second handler for the same URL does not by itself justify blocking a change. Nest distinguishes a duplicate from a shadow, applies a separate policy to each and takes the HTTP adapter into account. A configuration that produces a warning cannot justify a V1 error on that evidence.

## Evidence and decision boundary

Seven candidates have a runtime rejection and a corresponding upstream test. Four rely on explicit instructions in the live official guides, with source or tests for the surrounding behavior. The guides are not pinned to the Git tag. Confirm that each documented constraint applies to the installed version before enabling it.

For a new violation, report the affected file and line, candidate ID, evidence and a specific correction. Distinguish a failed check from an unresolved input. Report unresolved inputs explicitly. Never infer an absent registration from a dynamic module the analyzer cannot resolve. A runtime rejection can be established in source and still be impossible to predict statically for a particular change.

## 1. Controllers

### NEST-CTRL-001 · Controller missing from the application modules · Documentation

The [controller guide][controllers] requires a controller to belong to a module. Nest visits the controllers of each registered module ([resolver][resolver], [registration tests][registration]). A class with effective controller metadata but no reachable registration will not acquire routes through that application.

- Check the target HTTP application, including dynamic module metadata and controller arrays. A provider registration alone does not register HTTP routes.
- Suggest adding the concrete controller to the intended module's `controllers` list. For a library export, base class, test fixture or a second app in a monorepo, establish the intended application first.
- This is a project-wide check. A new controller file can precede its registration in a multi-file edit. The registration tests do not assert that an unregistered class throws.

### NEST-CTRL-002 · Registered controller lacks path metadata · Runtime and test

During HTTP discovery, `extractRouterPath()` throws `UnknownRequestMappingException` when `PATH_METADATA` resolves to `undefined` ([source][path], [test][missing]). Check effective metadata, including inherited and composed decorators. A root controller declared with `@Controller()` is valid. For an ordinary class mistakenly registered as a controller, correct the registration. For an intended controller, supply the controller metadata.

### NEST-CTRL-003 · Invalid host list entry · Runtime and test

Nest throws `TypeError` for a host array element that is neither a string nor a regular expression ([host filter][host], [test cases][hostTest]). The tests cover `undefined`, `null`, `0` and `{}` inside a list. Remove an invalid entry or supply a supported host pattern. Preserve regex hosts and arrays. An omitted host bypasses this filter. Do not extend the list-element test to every falsy top-level option.

## 2. Constructing the effective route

These operations describe matching behavior. They are not independent style requirements.

1. Start from the application's modules. Resolve module mounts, controller path aliases and each method's path aliases. Read the HTTP verb and method metadata. Methods without route metadata are skipped. The handler's name does not determine the URL ([discovery][methods], [alias tests][alias], [module paths][modulepaths]).
2. For enabled versioning, consider the method version, controller version and configured default in that order. Expand URI versions and path arrays. A neutral URI variant omits the version segment. Respect custom version prefixes and prefix exclusions for each path and method ([defaults][default], [path construction][paths], [exclusion tests][exclusions], [URI integration][uri]).
3. For example, prefix `api`, URI version `2`, module mount `admin`, controller `users` and method `:id` give `/api/v2/admin/users/:id` when no exclusion applies.
4. Compare effective method, hosts, versions and paths. Resolve order and case sensitivity using the actual adapter. Overlap and equality are separate decisions ([detector][detect], [comparison tests][compare], [host tests][hostCompare]). Header versions with disjoint sets can separate otherwise identical paths. A neutral version can overlap a versioned route.
5. Preserve optional groups, wildcards and mixed segments. Textual equality or a simple regex substitution cannot reproduce these cases ([Express path syntax tests][syntax]).

### NEST-ROUTE-001 · Duplicate rejected by the active policy · Runtime and test

If Nest classifies two effective routes as duplicates and `routeConflictPolicy.duplicate` is `'error'`, bootstrap throws `RouteConflictException`. Report both handlers and the shared effective route. Remove an unintended second registration or correct the route mapping. Do not propose weakening the policy.

Evidence: [policy handler][policy], [exception test][exception], [Express duplicate cases][duplicates], [case-insensitive fixture][case].

### NEST-ROUTE-002 · Shadow rejected by the active policy · Runtime and test

If an overlap survives adapter and ordering filters as a shadow and `routeConflictPolicy.shadow` is `'error'`, bootstrap throws `RouteConflictException`. Report the winning handler and the affected handler in effective order. Suggest separating their matching domains or correcting registration order where it matters.

Evidence: [registration pipeline][pipeline], [policy matrix][matrix], [host shadow][hostShadow], [specificity tests][specificity].

| Express fixture | Expected result |
| --- | --- |
| Earlier `GET /users/:userId`, later `GET /users/me`, declaration order, no policy | The parameter handler receives `me`. No Nest conflict-policy block. |
| Same pair with `shadow: 'warn'` | Warning only. |
| Same pair with `shadow: 'error'` in declaration order | Bootstrap fails. |
| Same pair sorted by `specificity`, with the shadow resolved | Static handler wins for `me`. Bootstrap succeeds even with `shadow: 'error'`. |
| Exact duplicate with only `shadow: 'error'` | Duplicate-only fixture starts. The two policies are independent. |
| Exact duplicate with `duplicate: 'error'` | Bootstrap fails. |

The [specificity sorter][sort] prioritizes literal over mixed, parameter and wildcard segments. Nest filters only shadows actually resolved by sorting. The [Fastify adapter][fastify] declares order-insensitive matching. With a policy, Nest can skip later unconstrained duplicates on such adapters. Adapter-specific constraints can defer the decision to the adapter. Without a Nest policy an adapter can still reject a registration. Do not extrapolate the Express matrix to another adapter.

## 3. Parameters, response ownership and streams

### NEST-PARAM-001 · Signed cookies without a reader · Runtime and test

For `@SignedCookies()` or a named signed cookie, Nest needs a configured signer or a populated `req.signedCookies` object. The request helper throws `Error` when neither exists ([parameter dispatch][params], [fallback][cookies], [test][cookieTest]). Configure the supported signing mechanism or ensure middleware supplies signed cookies before the route runs. Never inspect secret values or read environment files. An unknown middleware chain is inconclusive. A missing or invalid individual cookie can yield `undefined` without a configuration error.

**Other parameters.** A named `@Param('id')` looks up a request parameter. A missing key alone does not establish a Nest exception. Preserve whole-object extraction, inherited or overridden handlers and custom decorators. [Parameter tests][paramTest], [overridden parameters][override] and [custom response decorators][custom] demonstrate why decorator names alone are insufficient.

### NEST-RESP-001 · Manual response left unfinished · Documentation

The [controller guide][controllers] assigns response completion to the handler in library-specific mode. Nest suppresses normal result handling for response or next parameters unless passthrough is enabled ([mode selection][mode], [normal reply][reply]). For a plain `@Res()` handler that only returns a DTO, send the response explicitly or restore standard handling. Use `@Res({ passthrough: true })` when the handler needs native access and wants Nest to send the result.

Check normal completion paths. A delegated send, `next()`, a thrown exception, a special response handler or an interceptor can change the outcome. Unknown helper effects require an indeterminate result. The mere presence of `@Res()` or `@Next()` is insufficient. See [overridden response handling][override] and [special response handlers][special].

### NEST-RESP-002 · Invalid SSE result · Runtime and test

The [SSE guide][sseGuide] requires an Observable or a promise resolving to one. Nest awaits setup and rejects a non-observable result with `ReferenceError` ([setup][sseSetup], [assertion][assert], [negative test][badSse], [promise test][goodSse]). A plain array reaching this check fails. Return an Observable, or use an ordinary streaming route when SSE is not intended. Consider the effective result after interceptors and do not treat a TypeScript annotation alone as runtime proof.

### NEST-RESP-003 · Consumed or locked streaming body · Runtime and test

The streaming response path throws `TypeError` for a locked source or a disturbed source that is not errored ([predicate][consumed], [throw site][stream], [unit test][read], [HTTP tests][locked]). For example, awaiting `response.text()` before returning the same web Response consumes its body. Return an unread body or construct a fresh response. Track object identity and the state at handoff. A null body is valid and a previously acquired reader may have released its lock.

**Response defaults.** Ordinary POST handlers default to 201 and other methods to 200. These are defaults, not compulsory status codes. Redirects can use a returned URL or status, then decorator values, with a default status of 302. Preserve explicit overrides and rendering behavior ([implementation][defaults], [status tests][status], [redirect tests][redirect]).

## 4. Versioning

### NEST-VER-001 · Media type version key missing its separator · Documentation

The [versioning guide][versioning] requires the prefix to contain the key and separator. For `Accept: application/json;v=2`, use `key: 'v='`. Do not require that exact key for another scheme. Check only when the expected header convention is established. The [Express implementation][media] and [media type tests][mediaTest] show matching behavior. They do not prove that every malformed prefix throws.

### NEST-VER-002 · Multiple requested versions in the wrong order · Documentation

For a custom extractor that returns an array of supported versions for highest-match selection, the [guide][versioning] specifies descending preference. Its numeric example expects `['3', '2', '1']`. Establish ordering semantics first. Opaque labels or runtime-dependent arrays may be indeterminate. A single version or empty result does not violate this ordering rule.

Express and Node do not reliably select the highest match from multiple values. The [Express extractor path][extract] and [custom versioning fixture][customVersion] illustrate the limitation. The commented-out test is not evidence of a runtime rejection. Do not turn the adapter recommendation into a separate ban.

## 5. Verification before implementation

- For each candidate, build a failing fixture, a valid neighbor and a case with insufficient information. Test registration and conflicts across files, including a change to a global prefix that affects unchanged controllers.
- For conflicts, retain both source locations, method, effective paths, host, version, adapter, policy and order. Compare against the baseline so an existing conflict is not reported again on an unrelated change.
- Verify adapter-specific duplicate handling separately. The Express policy fixtures establish only the cases shown above. Check unresolved decorators, dynamic registrations and configuration derived from unavailable inputs without running application code.
- Keep these checks separate from business conventions. The reviewed evidence does not impose controller filenames, CRUD method names, one controller per module, a service count or a repository-only database policy.
- Next research topic from the existing sequence: middleware. No pack API or implementation plan has been approved.

[controllers]: https://docs.nestjs.com/controllers
[versioning]: https://docs.nestjs.com/http/versioning
[sseGuide]: https://docs.nestjs.com/http/server-sent-events
[resolver]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/routes-resolver.ts#L70-L116
[registration]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/router/routes-resolver.spec.ts#L90-L131
[path]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/router-explorer.ts#L129-L139
[missing]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/router/router-explorer.spec.ts#L482-L497
[host]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/router-explorer.ts#L360-L391
[hostTest]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/router/router-explorer.spec.ts#L695-L720
[methods]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/paths-explorer.ts#L50-L82
[alias]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/router/paths-explorer.spec.ts#L49-L143
[modulepaths]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/router/routes-resolver.spec.ts#L234-L303
[default]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/routes-resolver.ts#L212-L221
[paths]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/route-path-factory.ts#L33-L121
[exclusions]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/router/route-path-factory.spec.ts#L232-L326
[uri]: https://github.com/nestjs/nest/blob/v12.7.2/integration/versioning/e2e/uri-versioning.spec.ts#L7-L67
[detect]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/route-conflict-detector.ts#L229-L281
[compare]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/router/route-conflict-detector.spec.ts#L494-L578
[hostCompare]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/router/route-conflict-detector.spec.ts#L579-L655
[syntax]: https://github.com/nestjs/nest/blob/v12.7.2/integration/route-conflict/e2e/path-syntax.spec.ts#L27-L110
[policy]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/route-conflict-detector.ts#L287-L316
[exception]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/router/route-conflict-detector.spec.ts#L938-L994
[duplicates]: https://github.com/nestjs/nest/blob/v12.7.2/integration/route-conflict/e2e/conflict-policy.spec.ts#L205-L264
[case]: https://github.com/nestjs/nest/blob/v12.7.2/integration/route-conflict/e2e/conflict-policy.spec.ts#L322-L356
[pipeline]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/nest-application.ts#L244-L351
[matrix]: https://github.com/nestjs/nest/blob/v12.7.2/integration/route-conflict/e2e/conflict-policy.spec.ts#L88-L204
[hostShadow]: https://github.com/nestjs/nest/blob/v12.7.2/integration/route-conflict/e2e/conflict-policy.spec.ts#L265-L309
[specificity]: https://github.com/nestjs/nest/blob/v12.7.2/integration/route-conflict/e2e/resolution-strategy.spec.ts#L26-L109
[sort]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/route-specificity-sorter.ts#L15-L40
[fastify]: https://github.com/nestjs/nest/blob/v12.7.2/packages/platform-fastify/adapters/fastify-adapter.ts#L1905-L1917
[params]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/route-params-factory.ts#L39-L85
[cookies]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/helpers/cookies/request-cookies.ts#L46-L102
[cookieTest]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/router/route-params-factory.spec.ts#L220-L269
[paramTest]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/router/route-params-factory.spec.ts#L40-L177
[override]: https://github.com/nestjs/nest/blob/v12.7.2/integration/hello-world/e2e/overriding-route-params.spec.ts#L69-L164
[custom]: https://github.com/nestjs/nest/blob/v12.7.2/integration/http-adapters/e2e/response-param.spec.ts#L33-L73
[mode]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/router-execution-context.ts#L986-L1000
[reply]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/router-execution-context.ts#L763-L786
[special]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/router-execution-context.ts#L637-L703
[sseSetup]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/router-response-controller.ts#L627-L639
[assert]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/router-response-controller.ts#L826-L832
[badSse]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/router/router-response-controller.spec.ts#L849-L869
[goodSse]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/router/router-response-controller.spec.ts#L962-L984
[consumed]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/streaming-body.ts#L59-L66
[stream]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/router-response-controller.ts#L291-L302
[read]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/router/router-response-controller.spec.ts#L219-L227
[locked]: https://github.com/nestjs/nest/blob/v12.7.2/integration/http-adapters/e2e/streaming.spec.ts#L165-L201
[defaults]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/router/router-response-controller.ts#L410-L449
[status]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/router/router-response-controller.spec.ts#L579-L598
[redirect]: https://github.com/nestjs/nest/blob/v12.7.2/packages/core/test/router/router-response-controller.spec.ts#L668-L751
[media]: https://github.com/nestjs/nest/blob/v12.7.2/packages/platform-express/adapters/express-adapter.ts#L752-L780
[mediaTest]: https://github.com/nestjs/nest/blob/v12.7.2/integration/versioning/e2e/media-type-versioning.spec.ts#L7-L116
[extract]: https://github.com/nestjs/nest/blob/v12.7.2/packages/platform-express/adapters/express-adapter.ts#L700-L742
[customVersion]: https://github.com/nestjs/nest/blob/v12.7.2/integration/versioning/e2e/custom-versioning.spec.ts#L8-L80
