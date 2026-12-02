import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createServer } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import "./helpers/isolation.js";
const db = await import("../src/db.js");
const server = await import("../src/server.js");

const period = { startDate: "2026-11-01", endDateExclusive: "2026-12-01" };
const user = { email: "reconcile@example.com" };

test("db: upsertFinancialCycleReconciliation is gone and settings never persist income", async () => {
	await db.initDb();
	assert.equal(db.upsertFinancialCycleReconciliation, undefined);
	const saved = await db.upsertFinancialCycleSettings(user.email, {
		selectedPeriod: period,
		incomeAmount: 1_450_000,
	});
	assert.equal(saved.incomeAmount, null);
	assert.equal(saved.actualBalance, null);
	assert.equal(saved.actualBalanceAt, null);
	const row = (
		await db.db.execute({
			sql: "SELECT income_amount, actual_balance, actual_balance_at FROM financial_periods WHERE user_email = ?",
			args: [user.email],
		})
	).rows[0];
	assert.equal(row.income_amount, null);
	assert.equal(row.actual_balance, null);
	assert.equal(row.actual_balance_at, null);
});

let vite, cache, recon, card;

test.before(async () => {
	cache = await mkdtemp(join(process.env.TMPDIR || tmpdir(), "account-recon-"));
	vite = await createServer({
		configFile: false,
		envFile: false,
		cacheDir: cache,
		optimizeDeps: { noDiscovery: true, include: [] },
		server: { middlewareMode: true, hmr: false, ws: false, watch: null },
	});
	recon = await vite.ssrLoadModule("/src/client/components/analytics/accountReconciliation.ts");
	card = await vite.ssrLoadModule("/src/client/components/analytics/AccountReconciliationChip.tsx");
});

test.after(async () => {
	await vite?.close();
	if (cache) await rm(cache, { recursive: true, force: true });
});

test("analytics: parseClpBalanceInput handles formatted CLP, zero, empty, and rejects invalid", () => {
	assert.equal(recon.parseClpBalanceInput("495.070"), 495_070);
	assert.equal(recon.parseClpBalanceInput("$ 1.200.000"), 1_200_000);
	assert.equal(recon.parseClpBalanceInput("0"), 0);
	assert.equal(recon.parseClpBalanceInput("   "), null);
	assert.equal(recon.parseClpBalanceInput("abc"), undefined);
	assert.equal(recon.parseClpBalanceInput("12,5"), undefined);
});

test("analytics: parseClpBalanceInput accepts negative balances from a credit line", () => {
	assert.equal(recon.parseClpBalanceInput("-500"), -500);
	assert.equal(recon.parseClpBalanceInput("-120.000"), -120_000);
	assert.equal(recon.parseClpBalanceInput("-$120.000"), -120_000);
	assert.equal(recon.parseClpBalanceInput("$-120.000"), -120_000);
	assert.equal(recon.parseClpBalanceInput("−120.000"), -120_000); // typographic minus
	assert.equal(recon.parseClpBalanceInput("-0"), 0);
	assert.equal(recon.parseClpBalanceInput("--500"), undefined);
	assert.equal(recon.parseClpBalanceInput("5-00"), undefined);
	assert.equal(recon.parseClpBalanceInput("-"), undefined);
});

test("analytics: getAccountReconciliation computes gap, surplus, matched, staleness, and pending-amount caveats", () => {
	const now = new Date("2026-11-25T22:40:00.000Z"); // 19:40 America/Santiago
	const base = {
		incomeAmount: 1_450_000,
		totalSpending: 912_430, // theoretical remaining = 537,570
		pendingAmountCount: 0,
		actualBalance: 495_070,
		actualBalanceAt: "2026-11-25T22:20:00.000Z",
		transactions: [],
		now,
	};

	const gap = recon.getAccountReconciliation(base);
	assert.equal(gap.kind, "gap");
	assert.equal(gap.theoreticalRemaining, 537_570);
	assert.equal(gap.difference, 42_500);
	assert.equal(gap.badgeTone, "tight");

	const surplus = recon.getAccountReconciliation({ ...base, actualBalance: 565_000 });
	assert.equal(surplus.kind, "surplus");
	assert.equal(surplus.difference, -27_430);
	assert.equal(surplus.badgeTone, "calm");

	const matched = recon.getAccountReconciliation({ ...base, actualBalance: 537_570 });
	assert.equal(matched.kind, "matched");
	assert.equal(matched.difference, 0);
	assert.equal(matched.badgeTone, "calm");

	const noIncome = recon.getAccountReconciliation({ ...base, incomeAmount: null });
	assert.equal(noIncome.kind, "no-income");
	assert.equal(noIncome.theoreticalRemaining, null);

	const empty = recon.getAccountReconciliation({ ...base, actualBalance: null, actualBalanceAt: null });
	assert.equal(empty.kind, "empty");

	// Stale: 2 recognized expense movements occurred after actualBalanceAt
	const stale = recon.getAccountReconciliation({
		...base,
		actualBalanceAt: "2026-11-23T21:10:00.000Z",
		transactions: [
			{ direction: "outflow", kind: "purchase", amount: 12_000, occurredAt: "2026-11-24T15:00:00.000Z" },
			{ direction: "outflow", kind: "transfer", amount: 8_000, occurredAt: "2026-11-25T12:00:00.000Z" },
			{ direction: "outflow", kind: "purchase", amount: 5_000, occurredAt: "2026-11-22T12:00:00.000Z" }, // before cutoff
			{ direction: "inflow", kind: "income", amount: 50_000, occurredAt: "2026-11-25T14:00:00.000Z" }, // not expense
		],
	});
	assert.equal(stale.movementsAfterCount, 2);
	assert.equal(stale.callout.tone, "warn");
	assert.match(stale.callout.body, /2/);

	// Pending unknown amounts must always surface a warning caveat
	const pending = recon.getAccountReconciliation({ ...base, pendingAmountCount: 2 });
	assert.equal(pending.callout.tone, "warn");
	assert.match(pending.callout.title, /2 movimientos sin monto/i);

	// Short timestamp used by the chip
	assert.equal(gap.shortUpdatedLabel, "hoy 19:20");
	assert.equal(stale.shortUpdatedLabel, "hace 2 días");
	assert.equal(empty.shortUpdatedLabel, null);
	assert.equal(gap.creditLineUsed, null);
});

test("analytics: getAccountReconciliation handles a negative real balance (credit line)", () => {
	const negative = recon.getAccountReconciliation({
		incomeAmount: 1_450_000,
		totalSpending: 912_430, // theoretical remaining = 537,570
		pendingAmountCount: 0,
		actualBalance: -120_000,
		actualBalanceAt: "2026-11-25T22:20:00.000Z",
		transactions: [],
		now: new Date("2026-11-25T22:40:00.000Z"),
	});
	assert.equal(negative.kind, "gap");
	assert.equal(negative.actualBalance, -120_000);
	assert.equal(negative.difference, 657_570);
	assert.equal(negative.creditLineUsed, 120_000);
	assert.equal(recon.formatSignedReconciliationClp(-120_000), "-$120.000");
	assert.equal(recon.formatSignedReconciliationClp(495_070), "$495.070");
});

test("UI: AccountReconciliationChip renders the state chip and a closed panel with equation, caveat and Sí/No confirmation", () => {
	const model = recon.getAccountReconciliation({
		incomeAmount: 1_450_000,
		totalSpending: 912_430,
		pendingAmountCount: 1,
		actualBalance: 495_070,
		actualBalanceAt: "2026-11-25T22:20:00.000Z",
		transactions: [],
		now: new Date("2026-11-25T22:40:00.000Z"),
	});
	const closedHtml = renderToStaticMarkup(
		createElement(card.AccountReconciliationChip, {
			model,
			onSave: async () => {},
		}),
	);
	// Chip: one line answers "does it match?" and closed state renders no unmounted <dialog>
	assert.match(closedHtml, /class="react-recon-chip is-tight"/);
	assert.match(closedHtml, /aria-expanded="false"/);
	assert.match(closedHtml, /\$42\.500 sin seguimiento/);
	assert.match(closedHtml, /hoy 19:20/);
	assert.match(closedHtml, /react-recon-chip-dot/); // pending amount caveat dot
	assert.doesNotMatch(closedHtml, /<dialog/);

	// Open state renders a native <dialog> (top-layer, medium mobile detent) with equation, caveat and Sí/No confirmation
	const html = renderToStaticMarkup(
		createElement(card.AccountReconciliationChip, {
			model,
			onSave: async () => {},
			defaultOpen: true,
		}),
	);
	assert.match(html, /<dialog[^>]*class="[^"]*react-recon-dialog[^"]*"[^>]*data-sheet-initial="medium"/);
	assert.match(html, /class="[^"]*cycle-grab[^"]*"/);
	assert.match(html, /Cuadre con tu cuenta/);
	assert.match(html, /537\.570/);
	assert.match(html, /495\.070/);
	assert.match(html, /1 movimiento sin monto/i);
	assert.match(html, /¿Sigues teniendo/);
	assert.match(html, /Sí, confirmar/);
	assert.match(html, /No, cambió/);
	assert.doesNotMatch(html, /Actualizar saldo/);
});

test("UI: AccountReconciliationChip shows a negative balance and credit-line hint, and a read-only panel without actions", () => {
	const model = recon.getAccountReconciliation({
		incomeAmount: 1_450_000,
		totalSpending: 912_430,
		pendingAmountCount: 0,
		actualBalance: -120_000,
		actualBalanceAt: "2026-11-25T22:20:00.000Z",
		transactions: [],
		now: new Date("2026-11-25T22:40:00.000Z"),
	});
	const html = renderToStaticMarkup(createElement(card.AccountReconciliationChip, { model, readOnly: true, defaultOpen: true }));
	assert.match(html, /-\$120\.000/);
	assert.match(html, /línea de crédito/i);
	assert.match(html, /\$657\.570 sin seguimiento/);
	assert.doesNotMatch(html, /Sí, confirmar/);
	assert.doesNotMatch(html, /Quitar saldo real/);
});

test("UI: AccountReconciliationChip invites to reconcile when there is no real balance yet", () => {
	const model = recon.getAccountReconciliation({
		incomeAmount: 1_450_000,
		totalSpending: 912_430,
		pendingAmountCount: 0,
		actualBalance: null,
		actualBalanceAt: null,
		transactions: [],
	});
	const html = renderToStaticMarkup(createElement(card.AccountReconciliationChip, { model, onSave: async () => {}, defaultOpen: true }));
	assert.match(html, /class="react-recon-chip is-empty"/);
	assert.match(html, /Cuadrar con tu banco/);
	assert.match(html, /¿Cuánto tienes hoy en tu cuenta\?/);
	assert.match(html, /Saldo en negativo/);
	assert.match(html, /Guardar saldo/);
});

test("UI: AccountReconciliationChip summarizes the balance as a compact ledger with a labeled result", () => {
	const model = recon.getAccountReconciliation({
		incomeAmount: 1_450_000,
		totalSpending: 912_430,
		pendingAmountCount: 0,
		actualBalance: -20_000,
		actualBalanceAt: "2026-11-25T22:20:00.000Z",
		transactions: [],
		now: new Date("2026-11-25T22:40:00.000Z"),
	});
	const html = renderToStaticMarkup(createElement(card.AccountReconciliationChip, { model, onSave: async () => {}, defaultOpen: true }));
	const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
	assert.doesNotMatch(html, /react-recon-equation/);
	assert.match(html, /<dl class="react-recon-ledger"/);
	assert.match(text, /Según tus registros \$537\.570/);
	assert.match(text, /En tu cuenta -\$20\.000/);
	assert.match(text, /Dinero sin seguimiento \$557\.570/);
	assert.match(html, /react-recon-ledger-total is-tight/);
});

test("UI: AccountReconciliationChip balance field shows the amount with CLP thousands while typing", async () => {
	const { readFile } = await import("node:fs/promises");
	const source = await readFile(new URL("../src/client/components/analytics/AccountReconciliationChip.tsx", import.meta.url), "utf8");
	assert.match(source, /formatClpAmountInput/);
	const manual = await vite.ssrLoadModule("/src/client/components/movements/manualExpense.ts");
	assert.equal(manual.formatClpAmountInput("20000"), "20.000");
	assert.equal(manual.formatClpAmountInput("1.2345"), "12.345");
	assert.equal(manual.formatClpAmountInput("0"), "0");
	assert.equal(recon.parseClpBalanceInput(manual.formatClpAmountInput("1495070")), 1_495_070);
});

test("UI: AccountReconciliationChip uses native dialog, closes on save, guards unsaved edits, and .shell does not trap fixed elements", async () => {
	const { readFile } = await import("node:fs/promises");
	const [chipSrc, appCss] = await Promise.all([
		readFile(new URL("../src/client/components/analytics/AccountReconciliationChip.tsx", import.meta.url), "utf8"),
		readFile(new URL("../src/client/app.css", import.meta.url), "utf8"),
	]);
	assert.match(chipSrc, /syncNativeModalDialog/);
	assert.match(chipSrc, /useDiscardGuard/);
	assert.match(chipSrc, /DiscardChangesPrompt/);
	assert.match(chipSrc, /if \(await runSave\(value,[^)]+\)\) close\(\)/);
	assert.match(chipSrc, /if \(await runSave\(null,[^)]+\)\) close\(\)/);
	const shellBlock = appCss.slice(appCss.indexOf(".shell {"), appCss.indexOf(".hero {"));
	assert.match(shellBlock, /animation:\s*fadeInUp[^;]*backwards/);
	assert.doesNotMatch(shellBlock, /animation:\s*fadeInUp[^;]*both/);
});

test("UI: reconciliation balance input stays borderless inside .react-recon-clp (no double-input from dialog-polish.css)", async () => {
	const { readFile } = await import("node:fs/promises");
	const [polishCss, reconCss] = await Promise.all([
		readFile(new URL("../src/client/dialog-polish.css", import.meta.url), "utf8"),
		readFile(new URL("../src/client/components/analytics/account-reconciliation.css", import.meta.url), "utf8"),
	]);
	assert.match(polishCss, /:not\(\.react-recon-input\)/);
	assert.match(reconCss, /dialog\.react-recon-dialog\s+\.react-recon-clp\s*>\s*input\.react-recon-input/);
});
