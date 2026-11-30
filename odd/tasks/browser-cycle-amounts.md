# Browser-only cycle amounts (income and actual balance)

The user's income and actual account balance never reach the server database: they live in the browser,
per user, until sign-out. Existing stored values are deleted on server start (S4).
Branch `feat/browser-cycle-amounts`, stacked on `feat/home-data-map`.

## Specs
- S1: "es importante que no guardemos el monto, es decir, el sueldo del usuario, que nunca vaya a la bdd, debería quizas persistir en el navegador, asi durante la sesion del usuario unicamente va a existir... pero nosotros no debemos guardar esa informacion que para algunas personas es tan personal" — the server never persists `incomeAmount`; a PUT that carries it does not store it.
- S2: chosen duration: "En este navegador hasta cerrar sesión (recomendado)" — localStorage keyed by user email and cycle; cleared on sign-out; not shared across devices.
- S3: chosen scope: "Ingreso y saldo real (recomendado)" — `actualBalance`/`actualBalanceAt` follow the same rule; manual expenses are out of scope.
- S4: (rewritten by L5) "con los ingresos que ya estan guardados en la base simplemente los borramos y que el usuario los coloque de nuevo pero esta vez funcionando desde el navegador y ya" — on server start an idempotent migration sets income_amount, actual_balance and actual_balance_at to NULL for every row. No browser migration, no legacy endpoints.
- S5: the gauge, "Te quedan", pace curve and reconciliation keep working with the browser values; landing and security copy say where the income lives.
- S6: (technical contract, decided by the orchestrator, L4)
  - `PUT /api/financial-cycle` body `{selectedPeriod, incomeAmount?}`: `incomeAmount` is ignored (never validated, never persisted). New rows insert `income_amount` NULL; an existing row's `income_amount` is set to NULL on update (L5). Response keeps its shape with `incomeAmount: null, actualBalance: null, actualBalanceAt: null`.
  - `GET /api/financial-cycle` (with or without period query) always answers `incomeAmount: null, actualBalance: null, actualBalanceAt: null`; `selectedPeriod` and `completedAt` are unchanged.
  - `POST /api/financial-cycle/complete` inserts `income_amount` NULL (no passthrough of a stored income).
  - `PUT /api/financial-cycle/reconciliation` is removed: the route answers 404 like any unknown path (no handler, no DB write). `upsertFinancialCycleReconciliation` is deleted.
  - Startup migration in `src/db.js` (inside the financial_periods setup): `UPDATE financial_periods SET income_amount = NULL, actual_balance = NULL, actual_balance_at = NULL WHERE income_amount IS NOT NULL OR actual_balance IS NOT NULL OR actual_balance_at IS NOT NULL`; idempotent, keeps rows, `completed_at` and dates. No `/api/financial-cycle/legacy-amounts` routes exist.
  - Browser store: localStorage key `gastos-controlados:cycle-amounts:v1:<lowercased email>` holding `{ "<startDate>|<endDateExclusive>": { incomeAmount: int|null, actualBalance: int|null, actualBalanceAt: string|null } }`. Removed on sign-out. No legacy migration in the browser.

- S7: "ahora en base a esto tambien hay que actualizar todos los lugares del producto donde diga como funciona y ahora si aclarar que no guardamos el ingreso ni el restante, que solo vive en el navegador en la sesion, y ya" — every product surface that explains how the app works or asks for income/balance states, in plain words, that the income, the balance and what remains ("lo que te queda") are not stored by us and live only in this browser while the session is open. Canonical phrase: "queda solo en este navegador mientras tengas la sesión abierta". Surfaces: Gmail consent storageNote (gmailConsent.ts), income field in cycle setup/edit (FinancialCycleSetupForm, FinancialCycleEditDialog), balance input (AccountReconciliationChip), pace gauge details (DashboardPaceGauge), landing how-it-works step 02 and #datos promise, DEPLOYMENT.md and GMAIL_SETUP.md privacy notes. Never use "localmente" or "en tu dispositivo" (landing copy tests).

## Tasks
- T1 (S1, S3, S4) server: stop persisting amounts, startup NULL migration (legacy endpoints removed per L5), tests — gentle-ai-worker — commit: see Log L8
- T2 (S2, S5) client: browser store, cycle save/reconciliation wiring, sign-out clear, tests (legacy migration removed per L5) — gentle-ai-worker — commit: pending
- T3 (S5) landing/security copy + README — inline — (landing-home-polish pin updated to the new security phrase) — see Log L8
- T5 (S7) product copy: say income, balance and remaining live only in the browser — gentle-ai-worker + inline toast — commit: docs(copy) income-in-browser (776/776, build ok)
- T4 independent verification (Risk items 1 and 3) — gentle-ai-verify — PASS S1-S6 (151/151 focused, tsc clean); minors fixed: sign-out without the click now cleared on unauthenticated load (clearAllCycleAmounts), S6 text drift

## Log
- L1: "es importante que no guardemos el monto, es decir, el sueldo del usuario, que nunca vaya a la bdd, debería quizas persistir en el navegador, asi durante la sesion del usuario unicamente va a existir... pero nosotros no debemos guardar esa informacion que para algunas personas es tan personal"
- L2: answers: Duración = "En este navegador hasta cerrar sesión (recomendado)"; Alcance = "Ingreso y saldo real (recomendado)"; Datos actuales = "Pasarlos al navegador y borrarlos (recomendado)".
- L3: evidence (explore): no server computation uses income; pace/reconciliation math is client-side (dashboardPace.ts, accountReconciliation.ts); storage in financial_periods (db.js:129-152); endpoints PUT /api/financial-cycle, PUT /api/financial-cycle/reconciliation, POST /api/financial-cycle/complete (server.js:495-587); sessionStorage dashboard cache holds the cycle incl. income (api/client.ts:345-461).
- L4: contract S6 fixed before launching the server and client writers in parallel.
- L5: "igual mejor con los ingresos que ya estan guardados en la base simplemente los borramos y que el usuario los coloque de nuevo pero esta vez funcionando desde el navegador y ya, tampoco nos compliquemos intentando que el ingreso que estaba en bd se pase a al navegador y luego de eso borrarlo.."
- L6: legacy endpoints and browser migration are removed; S4/S6 rewritten; verification restarted after the rework.
- L7: T4 verify: S1-S6 met; minor: amounts survived expiry/other-tab logout → clear all cycle-amount keys whenever the app or landing sees no session.
- L8: commits: T1 aca4aeb (server, own commit for risk items 1/3); T2 4fe0e4e (client); T3 102cabe (copy/README). Full suite 770/770, build ok. Slice boundaries: landing 89d4cfc..ae2a178, cycle amounts d812f55..102cabe; ~2.1k lines total → publish as chained PRs (landing first).
- L9: "perfecto. ahora en base a esto tambien hay que actualizar todos los lugares del producto donde diga como funciona y ahora si aclarar que no guardamos el ingreso ni el restante, que solo vive en el navegador en la sesion, y ya"
