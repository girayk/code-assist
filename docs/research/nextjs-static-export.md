# Next.js static export — research

Reviewed 2026-12-17 · v16.5.2 · Research only

The [static export guide](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/02-guides/static-exports.mdx) documents `output: 'export'` and features requiring a server that are unsupported in static export. The valid feature set depends on router and config. This is an explicit deployment mode, not a default requirement.

Candidate checks must resolve export mode and route features. Fixtures: static page export (valid); server-dependent route handler under export (candidate incompatible); dynamic params with supported generation (valid); unresolved config (indeterminate). No negative test inspected/run.

## Version-specific evidence

**NEXT-EXPORT-001.** Under [static export](https://github.com/vercel/next.js/blob/v16.5.2/docs/01-app/02-guides/static-exports.mdx#L284-L334), App Router Server Actions, Proxy, ISR and request-dependent handlers are unsupported. Resolve router-specific exclusions and output mode. A build-time GET returning a fixed response is a valid neighbor. Report both the feature and configuration site.
