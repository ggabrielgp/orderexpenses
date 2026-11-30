# Browser-only cycle amounts (income and actual balance)

The user's income and actual account balance never reach the server database: they live in the browser,
per user, until sign-out. Existing stored values move to the browser once and are then deleted.
Branch `feat/browser-cycle-amounts`, stacked on `feat/home-data-map`.

## Specs
- S1: "es importante que no guardemos el monto, es decir, el sueldo del usuario, que nunca vaya a la bdd, debería quizas persistir en el navegador, asi durante la sesion del usuario unicamente va a existir... pero nosotros no debemos guardar esa informacion que para algunas personas es tan personal" — the server never persists `incomeAmount`; a PUT that carries it does not store it.
- S2: chosen duration: "En este navegador hasta cerrar sesión (recomendado)" — localStorage keyed by user email and cycle; cleared on sign-out; not shared across devices.
- S3: chosen scope: "Ingreso y saldo real (recomendado)" — `actualBalance`/`actualBalanceAt` follow the same rule; manual expenses are out of scope.
- S4: chosen legacy handling: "Pasarlos al navegador y borrarlos (recomendado)" — on sign-in the browser receives the stored values once, saves them, and only then the server clears them (income_amount, actual_balance, actual_balance_at → NULL for that user).
- S5: the gauge, "Te quedan", pace curve and reconciliation keep working with the browser values; landing and security copy say where the income lives.
- S6: (technical contract, decided by the orchestrator, L4)
  - `PUT /api/financial-cycle` body `{selectedPeriod, incomeAmount?}`: `incomeAmount` is ignored (never validated, never persisted). New rows insert `income_amount` NULL; an existing row's legacy `income_amount` is left untouched until claimed (S4). Response keeps its shape with `incomeAmount: null, actualBalance: null, actualBalanceAt: null`.
  - `GET /api/financial-cycle` (with or without period query) always answers `incomeAmount: null, actualBalance: null, actualBalanceAt: null`; `selectedPeriod` and `completedAt` are unchanged.
  - `POST /api/financial-cycle/complete` inserts `income_amount` NULL (no passthrough of a stored income).
  - `PUT /api/financial-cycle/reconciliation` is removed: the route answers 404 like any unknown path (no handler, no DB write). `upsertFinancialCycleReconciliation` is deleted.
  - New `GET /api/financial-cycle/legacy-amounts` → 200 `{ periods: [{ selectedPeriod: {startDate, endDateExclusive}, incomeAmount: int|null, actualBalance: int|null, actualBalanceAt: string|null }] }` listing only this user's rows where any of the three is not NULL, ordered by start_date. 401 when not signed in, same as the other financial-cycle routes.
  - New `DELETE /api/financial-cycle/legacy-amounts` (same-origin required, like other writes) → 200 `{ cleared: <rows changed> }`; sets income_amount, actual_balance, actual_balance_at to NULL for every row of this user only. Other users' rows are untouched.
  - Browser store: localStorage key `gastos-controlados:cycle-amounts:v1:<lowercased email>` holding `{ "<startDate>|<endDateExclusive>": { incomeAmount: int|null, actualBalance: int|null, actualBalanceAt: string|null } }`. Removed on sign-out. Legacy migration: after sign-in, GET legacy-amounts; if non-empty, merge into the store without overwriting values already present locally, and only after the write succeeds call DELETE. If localStorage is unavailable, do not call DELETE.

## Tasks
- T1 (S1, S3, S4) server: stop persisting amounts, legacy claim/clear endpoints, tests — inline — commit: pending
- T2 (S2, S4, S5) client: browser store, cycle save/reconciliation wiring, legacy migration, sign-out clear, tests — inline — commit: pending
- T3 (S5) landing/security copy + README — inline — commit: pending
- T4 independent verification (Risk items 1 and 3) — gentle-ai-verify

## Log
- L1: "es importante que no guardemos el monto, es decir, el sueldo del usuario, que nunca vaya a la bdd, debería quizas persistir en el navegador, asi durante la sesion del usuario unicamente va a existir... pero nosotros no debemos guardar esa informacion que para algunas personas es tan personal"
- L2: answers: Duración = "En este navegador hasta cerrar sesión (recomendado)"; Alcance = "Ingreso y saldo real (recomendado)"; Datos actuales = "Pasarlos al navegador y borrarlos (recomendado)".
- L3: evidence (explore): no server computation uses income; pace/reconciliation math is client-side (dashboardPace.ts, accountReconciliation.ts); storage in financial_periods (db.js:129-152); endpoints PUT /api/financial-cycle, PUT /api/financial-cycle/reconciliation, POST /api/financial-cycle/complete (server.js:495-587); sessionStorage dashboard cache holds the cycle incl. income (api/client.ts:345-461).
- L4: contract S6 fixed before launching the server and client writers in parallel.
