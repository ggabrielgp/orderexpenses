# Contributing to Order Expenses

Thank you for your interest in contributing. Follow the quick path below to set up the project, run the isolated test suite, and open a clean pull request.

## Quick Path

1. Fork the repository and clone your fork.
2. Use Node.js 24 or later (`.nvmrc` pins `24`).
3. Install dependencies and verify the baseline:

```bash
npm install
npm run build
npm test
```

4. Create a descriptive branch from `main`:

```bash
git checkout -b feat/short-description
```

5. Make your changes with focused tests, verify `npm run build` and `npm test`, and open a pull request.

## Local Development

| Command | Purpose |
| --- | --- |
| `npm run dev` | Runs the Node API server (`127.0.0.1:3000`) and Vite dev server (`localhost:5173`) together |
| `npm start` | Builds the frontend (`tsc -b && vite build`) and serves the app at `127.0.0.1:3000` |
| `npm run build` | Type-checks TypeScript and builds the production Vite bundle |
| `npm test` | Runs the full isolated `node:test` suite (no credentials or network required) |
| `npm test -- test/parser.test.js` | Runs one or more specific test files |

To test Gmail OAuth locally, follow [`GMAIL_SETUP.md`](./GMAIL_SETUP.md) and start from `.env.example`.

## Privacy Rule for Fixtures & Examples

Because this project parses real bank notification formats, **never commit personal or sensitive data**:

- Anonymize names, email addresses (use `@example.com`), Chilean RUTs, account numbers, and transaction IDs in every test fixture and issue report.
- Never commit `.env` files, OAuth client secrets, or local SQLite databases (`data/`).

## Commit Style

This repository follows [Conventional Commits](https://www.conventionalcommits.org/):

- `feat(scope): ...` for new features
- `fix(scope): ...` for bug fixes
- `docs(scope): ...` for documentation updates
- `test(scope): ...` for test-only changes
- `refactor(scope): ...` for behavior-preserving refactors
- `chore(scope): ...` for maintenance, CI, and tooling

## Pull Request Checklist

- [ ] Changes stay focused on a single problem or feature.
- [ ] New behavior and bug fixes include deterministic tests.
- [ ] `npm run build` and `npm test` pass cleanly.
- [ ] No personal data, credentials, or local artifacts are included in the diff.
- [ ] Documentation (`README.md`, `GMAIL_SETUP.md`, or `DEPLOYMENT.md`) is updated if behavior or configuration changed.

## Issues & Security

- Report bugs or request features using the templates in `.github/ISSUE_TEMPLATE/`.
- Report security vulnerabilities privately via [`SECURITY.md`](./SECURITY.md).
- Participation is governed by our [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md).
