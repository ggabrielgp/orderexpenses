# Security Policy

## Supported Versions

Only the latest state of the `main` branch (and the current production deployment) receives security updates.

| Version | Supported |
| --- | --- |
| `main` (latest) | Yes |
| Older commits | No |

## Reporting a Vulnerability

**Do not open a public GitHub issue for security vulnerabilities.**

Please report security issues privately using [GitHub Security Advisories](https://github.com/ggabrielgp/orderexpenses/security/advisories/new).

Include as much of the following as you can:

- A clear description of the vulnerability and its potential impact.
- Step-by-step reproduction instructions or a minimal proof of concept.
- Affected files, endpoints, or configurations.

### What to Expect

- **Acknowledgement:** within 72 hours.
- **Triage & fix:** confirmed issues are prioritized and patched on `main`.
- **Disclosure:** coordinated after a fix is available, with credit if you wish.

## Privacy & Security Model

Order Expenses is designed around minimal server-side data retention:

- **Gmail OAuth:** requests read-only scope (`gmail.readonly`) and queries Banco de Chile transactional senders within the selected period.
- **Runtime parsing:** bank emails are parsed on demand and are not persisted as a permanent transaction ledger.
- **Browser-only amounts:** monthly income and noted account balances stay in the browser (`localStorage`) and are cleared on sign-out.
- **Secrets hygiene:** never commit `.env` files, OAuth credentials, database files (`data/`), or unredacted bank emails containing personal identifiers (names, emails, RUTs, or account numbers).
