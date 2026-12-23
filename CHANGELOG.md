# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed
- Modernized the public landing: lazy-loaded dashboard entry, interactive synthetic month gauge, Gmail-to-gauge bento, two-lane privacy diagram, and a closing capsule CTA.

### Added
- Open-source repository standards: MIT `LICENSE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `CHANGELOG.md`, `.editorconfig`, `.nvmrc`, GitHub Actions CI, Dependabot, and issue/PR templates.
- Sender-based Gmail email discovery for Banco de Chile notifications with exclusions for statements and credit card payments.
- Cross-type duplicate merging (`Cargo en Cuenta` + `Comprobante de Pago`) and an in-dashboard notice for unrecognized bank emails.
- Higher-concurrency Gmail message downloads (`10` concurrent fetches with trimmed API `fields`) and `Server-Timing` observability headers.
- Build version update checker (`version.json`) and floating reload toast.
- Browser-only storage for monthly income and noted account balance (cleared on sign-out).
- Public read-only interactive demo at `/app/demo` and mobile-first responsive dashboard.

### Changed
- Reorganized `README.md` for open-source onboarding and updated `package.json` metadata.
- Untracked local workspace artifacts (`.codegraph/`, `design/`, `odd/`) and anonymized parser test fixtures.

### Added
- Client-side movements pagination at 10 rows per page, with range and page indicators, reset on filter/search/sort/cycle changes, and clamp when the current page becomes empty.

### Changed
- Visual redesign of the landing page and dashboard toward Apple-like simplicity: bubbly cards, pills and chips, quieter type, frosted chrome, and smoother CSS motion that still honors `prefers-reduced-motion`.
- Increased inner padding on summary panels, movement cards, and the cycle activity metrics so text stays clear of rounded edges on desktop and mobile.
- Simplified the Resumen and Movimientos header to the view title plus a compact cycle pill, and made the demo badge and scenario control more discreet.
- Kept the desktop Movimientos column header sticky beneath the top navbar so sorting stays available while scrolling.

### Added
- Self-transfers ("Traspaso propio") stay visible in the activity list, are excluded from spending totals and the monthly pace gauge by default, and can be reclassified through the existing edit flow.
- Incoming interbank transfer notices from BCI and Banco Falabella are fetched from Gmail and parsed as cycle inflows, without counting toward spending totals.

### Fixed
- Made the sign-in period dialog test date-independent so it passes across calendar month transitions.
- Credit card purchase emails (`Compra con Tarjeta de Crédito`) now extract the merchant instead of falling back to footer copy.
- Incoming transfer notices with an empty `Asunto` no longer use `Datos de destinatario` as the description.
- Opposite-direction Banco de Chile notices that share a transaction id no longer overwrite each other depending on Gmail order.
- A single outgoing `Transferencia a Terceros` to the holder's own account at another bank is classified as `Traspaso propio` by comparing the greeting and destination names in memory.
- `inferKind()` prefers explicit incoming/outgoing transfers over generic purchase keywords, and `pos` now matches only as a whole word.
- Double-encoded HTML entities in Banco de Chile names (`G&amp;oacute;mez`) now decode fully to `Gómez`.
- Banco Falabella incoming notices that say `ha instruido una transferencia de fondos a su cuenta` are parsed as inflows.
- BCI incoming transfers whose `Mensaje` is `Sin mensaje` use `Abono <Remitente>` as the description.
