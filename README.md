# Gastos Controlados (Order Expenses)

[![CI](https://github.com/ggabrielgp/orderexpenses/actions/workflows/ci.yml/badge.svg)](https://github.com/ggabrielgp/orderexpenses/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![Node >= 24](https://img.shields.io/badge/Node-%3E%3D24-339933.svg)](./.nvmrc)
[![Live App](https://img.shields.io/badge/App-gastoscontrolados.cl-blue.svg)](https://gastoscontrolados.cl)
[![Live Demo](https://img.shields.io/badge/Demo-Try%20without%20account-0ea5e9.svg)](https://gastoscontrolados.cl/app/demo)

Privacy-first personal expense dashboard that reads Banco de Chile transactional notifications, plus incoming interbank transfer notices from BCI and Banco Falabella, from Gmail at runtime—without storing your bank transaction history or income on the server.

Live at **[gastoscontrolados.cl](https://gastoscontrolados.cl)** — or try the interactive read-only demo without connecting an account at **[gastoscontrolados.cl/app/demo](https://gastoscontrolados.cl/app/demo)**.

## Highlights

- **Read-only Gmail sync:** connects via Google OAuth (`gmail.readonly`) and fetches Banco de Chile transactional senders, plus BCI and Banco Falabella incoming-transfer senders, for your selected billing cycle, excluding statements and credit card bill payments.
- **Smart deduplication & visibility:** merges cross-type duplicates (such as `Comprobante de Pago` repeating a `Cargo en Cuenta`) and surfaces an in-app notice if a new bank email format cannot be parsed.
- **Privacy-first storage:** Gmail-derived movements are parsed on demand; monthly income and noted account balance stay strictly in browser `localStorage` and are cleared on sign-out.
- **Custom spending cycles & rules:** define calendar, pay-day, or custom date ranges, categorize counterparties automatically, add manual expenses, and review daily/category breakdowns on desktop or mobile.
- **Fast & observable:** downloads up to 10 Gmail messages concurrently with trimmed API fields, reuses manual sync payloads without double-fetching, and exposes non-sensitive `Server-Timing` metrics (`gmail-list`, `gmail-details`, `transactions`).

## Data & Privacy Model

| Data | Where it lives | Notes |
| --- | --- | --- |
| Bank emails & parsed Gmail expenses | Parsed in memory at runtime | Never persisted as a permanent server-side transaction history |
| Monthly income & noted account balance | Browser `localStorage` only | Scoped per account & cycle; cleared on sign-out; never accepted or stored by `/api/financial-cycle` |
| OAuth session & tokens | Local SQLite (`data/finance.db`) or Turso | Bound to your Google account; revocable anytime in Google Account third-party access |
| Categories, counterparty rules, overrides, manual expenses, cycle dates | Local SQLite (`data/finance.db`) or Turso | Stores only user-authored configuration and corrections |

## Quick Start

### Requirements

- **Node.js >= 24** (see [`.nvmrc`](./.nvmrc))
- **Google OAuth credentials** for Gmail read-only access (optional if you only want to run tests or explore `/app/demo`)

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment (for Gmail sync)

Copy `.env.example` to `.env` and fill in your credentials, or follow [`GMAIL_SETUP.md`](./GMAIL_SETUP.md).

Available environment templates:
- `.env.example` — local SQLite development
- `.env.turso.example` — local/remote Turso (`libSQL`) database
- `.env.vercel.example` — Vercel production deployment

### 3. Run locally

```bash
# Development (Node API at 127.0.0.1:3000 + Vite HMR at localhost:5173)
npm run dev

# Production build + local server (127.0.0.1:3000)
npm start
```

Google OAuth redirects back to the exact origin and port where sign-in started, bound into single-use OAuth state. See [`GMAIL_SETUP.md`](./GMAIL_SETUP.md#return-to-the-pages-original-domain) for allowed origins.

### 4. Build & test

```bash
# Type-check and build frontend
npm run build

# Run the full isolated test suite (no credentials or network required)
npm test

# Run specific test files
npm test -- test/parser.test.js test/gmail-detection.test.js
```

`scripts/run-tests.js` runs `node:test` with an allowlisted child environment and blocks accidental database, credential, or network access.

## Project Structure

```text
api/           Vercel serverless entrypoints
public/        Static assets and synthetic demo fixture (/demo-data.json)
scripts/       Isolated test runner and build helpers
src/
  server.js    HTTP server, OAuth flow, and API routes
  gmail.js     Gmail API query builder and concurrent message fetcher
  parser.js         Banco de Chile parser, interbank inflow parsers, and PII redaction preview
  bank-registry.js  Sender/parser registry for Banco de Chile, BCI, and Banco Falabella
  movements.js      Movement assembly, cross-type deduplication, and unrecognized email summary
  db.js        Async SQLite / Turso (libSQL) persistence layer
  client/      React 19 + TypeScript + Vite frontend (landing, demo, dashboard)
test/          Deterministic unit, API, and Vite SSR test suite
```

## Documentation

- [Gmail OAuth Setup](./GMAIL_SETUP.md) — configuring Google Cloud credentials and OAuth redirect origins
- [Deployment Guide](./DEPLOYMENT.md) — deploying to Vercel with Turso (`libSQL`)
- [Contributing Guide](./CONTRIBUTING.md) — workflow, privacy rules for fixtures, and commit conventions
- [Security Policy](./SECURITY.md) — reporting vulnerabilities privately and threat-model overview
- [Code of Conduct](./CODE_OF_CONDUCT.md) — community participation standards
- [Changelog](./CHANGELOG.md) — notable changes and release history

## License

Licensed under the [MIT License](./LICENSE) — Copyright (c) 2026 Gabriel Gomez Piña.
