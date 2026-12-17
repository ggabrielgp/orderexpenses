# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

### Fixed
- Made the sign-in period dialog test date-independent so it passes across calendar month transitions.
