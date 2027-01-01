# nest-axios 12.0.2

These checks apply to @nestjs/axios 12.0.2. Read the linked upstream evidence before changing a covered behavior.

Mapped observations include httpClient.

https://github.com/nestjs/axios/blob/9cb7ec434e114609bf4a542a7eb264bc6e0c49cf/lib/http.service.ts#L134-L179
https://github.com/nestjs/axios/blob/9cb7ec434e114609bf4a542a7eb264bc6e0c49cf/tests/http.service.spec.ts#L86-L166
https://github.com/nestjs/axios/blob/9cb7ec434e114609bf4a542a7eb264bc6e0c49cf/lib/http.service.ts#L181-L205
## NEST-AXIOS-001

HttpModule.register reads its options immediately and requires a non-nullish argument.
Pass a configuration object. If synchronous registration uses the defaults, pass an empty object.

https://github.com/nestjs/axios/blob/4ec94683bd10f07587488e8cf61ba18891934a7d/lib/http.module.ts#L33-L41

## NEST-AXIOS-002

HttpModule.registerAsync reads its options immediately and requires a non-nullish argument.
Pass asynchronous module options such as a useFactory configuration.

https://github.com/nestjs/axios/blob/4ec94683bd10f07587488e8cf61ba18891934a7d/lib/http.module.ts#L50-L55

## NEST-AXIOS-003

Advisory only. This check cannot block a change.

HttpService.get() without a URL sends a request with no address. It fails with "Invalid URL" unless the axios instance has a baseURL; then it requests the base URL itself.
Pass the request URL as the first argument.

https://github.com/nestjs/axios/blob/4ec94683bd10f07587488e8cf61ba18891934a7d/lib/http.service.ts#L22-L27
