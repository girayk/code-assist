# Best Practices Schema

`pack.json` supports an optional `bestPractices` array alongside deterministic rules. Best practices capture official architectural and usage guidance that an AI coding agent should read before designing schemas, modules, or integrations, without creating false-positive blocking errors.

## Schema (`bestPractices`)

Each element in `bestPractices` is validated strictly by `bestPracticeSchema` in [src/pack-schema.ts](../src/pack-schema.ts):

| Field | Type | Required | Constraints | Purpose |
| --- | --- | --- | --- | --- |
| `id` | `string` | Yes | `/^[A-Z][A-Z0-9-]+$/`, max 128 chars | Unique identifier (e.g. `ACME-BP-001`). Must be unique across `bestPractices` and cannot collide with deterministic rule IDs in the same pack. |
| `topic` | `string` | No | `/^[a-z][a-z0-9-]*$/`, max 128 chars | Optional domain/area slug (e.g. `core`, `catalog`, `currencies`, `webhooks`). Preserves first-seen order when rendered. |
| `title` | `string` | Yes | 1–160 chars | Short, imperative summary of the practice. |
| `appliesTo` | `string` | No | 1–160 chars | Optional scope (e.g. `App Router`, `PostgreSQL`, `Serverless`, `Vue 3.5+`). |
| `severity` | `string` | No | `"must" \| "should" \| "avoid" \| "info"` | Optional strength. `must`: ignoring it breaks the program, loses data or opens a security hole. `should`: any other recommendation, also when the official page shows it as a warning. |
| `when` | `string` | No | 1–240 chars | Concrete trigger describing when the practice applies. |
| `guidance` | `string` | Yes | 1–1500 chars | Concrete, actionable architectural guidance, trade-offs, and invariants. |
| `avoid` | `string` | No | 1–320 chars | Concrete anti-pattern to avoid. |
| `prefer` | `string` | No | 1–320 chars | Concrete recommended pattern. |
| `checklist` | `string[]` | No | 1–12 items, max 240 chars each | Concrete implementation items (e.g. required DB fields, exact event names, edge cases to handle). |
| `example` | `string` | No | 1–1500 chars | Short, concrete code or schema snippet illustrating the recommended usage (rendered as a fenced code block). |
| `exampleLang` | `string` | No | `/^[a-z0-9][a-z0-9+._-]*$/`, max 32 chars | Optional fence language for `example` (e.g. `ts`, `tsx`, `sql`, `prisma`, `svelte`, `vue`, `yaml`, `graphql`, `bash`). Defaults to `ts`. Requires `example`. |
| `source` | `string` | Yes | `https://` URL | Primary official documentation or upstream evidence URL, verified live. |
| `sources` | `string[]` | No | 1–6 unique `https://` URLs | Optional additional official URLs (must not duplicate `source` or each other). |

No artificial low item cap is imposed on `bestPractices` — small libraries may have a handful of entries while broad domain platforms can document every critical topic completely.

## Authoring Rules

1. **Primary sources only.** Every `source` (and optional `sources` entry) must point to official vendor documentation, upstream repository docs, or official specifications verified live (HTTP 200 and content checked against the claim). Never cite blog posts, forum answers, or inferred conventions.
2. **Release-accurate.** Claims must hold for the pack's pinned major line (`version`). When vendor docs default to a newer major version, link to the matching versioned documentation path.
3. **No overlap with deterministic blocking checks unless framing architecture.** Deterministic API misuse belongs in `selectors` / `files` / `manifest` rules. Use `bestPractices` for data modeling, lifecycle design, security boundaries, and cross-cutting architectural decisions.
4. **Strict validation.** Always validate the resulting `pack.json` with `parsePack` before publishing. Unknown keys, duplicate IDs, colliding rule IDs, non-HTTPS URLs, and duplicate URLs are rejected.

## Guide Rendering & Enforcement

[src/guide.ts](../src/guide.ts) renders `bestPractices` automatically into the pack's release guide:

- **Inline mode** (`<= 12` entries, or fewer than 2 non-`core` topics): all practices render directly inside `guides/<pack>.md`, grouped by `topic` when topics are present.
- **Topic-split mode** (`> 12` entries across 2+ non-`core` topics):
  - Entries without a `topic` (or with `topic: "core"`) render inline in `guides/<pack>.md` so critical invariants are always read on first edit.
  - Each non-`core` topic renders as a compact index in `guides/<pack>.md` (topic name, file reference `<pack>/<topic>.md`, and one-line `ID: title` summary per entry).
  - Full topic details are written to `guides/<pack>/<topic>.md` alongside `guides/<pack>.md`.
- **Mandatory Read receipt**: when `documentation: true` (the default), any bound pack with verified rules **or** `bestPractices` requires the agent to `Read` its complete `guides/<pack>.md` (verified by SHA-256 digest) before editing source files.

## Example

```json
{
  "bestPractices": [
    {
      "id": "ACME-BP-001",
      "topic": "core",
      "title": "Validate signed payloads against the raw request body",
      "when": "Handling incoming signed webhook HTTP requests",
      "guidance": "Pass the exact unparsed body buffer and signature header to the SDK verification helper. Running a JSON parser first alters whitespace and encoding and breaks HMAC verification.",
      "avoid": "Calling verify(req.body, sig) after a JSON body parser middleware",
      "prefer": "Mount a raw body parser on the webhook route before calling verify(rawBody, sig)",
      "source": "https://docs.example.com/webhooks/signatures"
    },
    {
      "id": "ACME-BP-002",
      "topic": "billing",
      "title": "Store and transmit monetary amounts in integer minor units",
      "when": "Persisting prices or sending payment amounts to the API",
      "guidance": "Represent amounts as integers in the currency's smallest unit (e.g. cents) and account for zero-decimal and three-decimal currencies explicitly.",
      "avoid": "Floating-point dollars or multiplying every currency blindly by 100",
      "prefer": "Integer minor units paired with an explicit currency exponent lookup",
      "source": "https://docs.example.com/currencies#zero-decimal",
      "sources": [
        "https://docs.example.com/currencies#three-decimal"
      ]
    }
  ]
}
```
