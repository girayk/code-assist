# Security Policy

## Supported Versions

Only the latest release on `main` receives security fixes.

## Security Model

`code-assist` is designed to run deterministically and offline:

- Source files and configuration are analyzed strictly as data — never executed
  by the engine (`src/`).
- Pack indexes are verified against pinned SHA-256 digests and Ed25519
  signatures (`index.json.sig`) during explicit `sync` / update flows.
- External packs are strictly declarative JSON with no executable pack code.
- Mutating actions in the Claude Code plugin panel require a single-use
  human-click grant file (`grant.json`).

## Reporting a Vulnerability

Please **do not** open a public issue for security vulnerabilities.

Instead, report vulnerabilities privately through
[GitHub Private Vulnerability Reporting](https://github.com/girayk/code-assist/security/advisories/new).
Include:

- A clear description of the issue and its potential impact.
- Minimal reproduction steps or a synthetic fixture (do not include real
  credentials, secrets, or proprietary code).
- The affected `code-assist` version and pack release (if applicable).

We will acknowledge receipt and follow up with a remediation plan as soon as
possible.
