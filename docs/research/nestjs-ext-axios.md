# NestJS pack research — HTTP client behavior

2026-12-17 · Independent integration · See the package version below · [V1 evidence policy](../DESIGN.md)

Package snapshot: [`@nestjs/axios` 12.0.2](https://github.com/nestjs/axios/blob/9cb7ec434e114609bf4a542a7eb264bc6e0c49cf/package.json) at commit `9cb7ec434e`. This is the inspected manifest version, not a claim about the installed application.

## API boundaries

Nest [HttpService][r1] exposes axiosRef alongside Observable-based methods. The [HTTP tests][r2] demonstrate ordinary responses, request errors and direct Axios access. A Promise returned through axiosRef and an Observable from HttpService are distinct valid interfaces.

[Teardown][r3] and [cancellation tests][r4] distinguish an in-flight request, a completed response, stream responses and caller-supplied cancellation. Unsubscription alone does not prove a stream was cancelled.

## V1 boundary

No new blocking candidate. Do not force one consumption style. Test a stream response, normal teardown and a shared configuration object. Different methods, payloads, request context and cancellation behavior prevent URL-only duplicate detection.

## Evidence limits

Upstream source and tests were inspected, not executed. Apply only to verified versions and new violations. Report unresolved inputs explicitly. Proposed fixtures have not been implemented.

[r1]: https://github.com/nestjs/axios/blob/9cb7ec434e114609bf4a542a7eb264bc6e0c49cf/lib/http.service.ts#L134-L179
[r2]: https://github.com/nestjs/axios/blob/9cb7ec434e114609bf4a542a7eb264bc6e0c49cf/tests/http.service.spec.ts#L86-L166
[r3]: https://github.com/nestjs/axios/blob/9cb7ec434e114609bf4a542a7eb264bc6e0c49cf/lib/http.service.ts#L181-L205
[r4]: https://github.com/nestjs/axios/blob/9cb7ec434e114609bf4a542a7eb264bc6e0c49cf/tests/http.service.spec.ts#L168-L243
