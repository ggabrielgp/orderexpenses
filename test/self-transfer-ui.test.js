import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import "./helpers/isolation.js";

const vite = await createServer({
	configFile: false,
	envFile: false,
	optimizeDeps: { noDiscovery: true, include: [] },
	server: { middlewareMode: true, hmr: false, ws: false },
});
test.after(() => vite.close());

const summary = await vite.ssrLoadModule("/src/client/components/movements/movementSummary.ts");
const pace = await vite.ssrLoadModule("/src/client/components/analytics/dashboardPace.ts");
const edit = await vite.ssrLoadModule("/src/client/components/movements/manualExpense.ts");
const dialog = await vite.ssrLoadModule("/src/client/components/movements/EditMovementDialog.tsx");
const table = await vite.ssrLoadModule("/src/client/components/movements/MovementsTable.tsx");
const filters = await vite.ssrLoadModule("/src/client/components/movements/movementFilters.ts");

const purchase = {
	id: "gm_purchase",
	direction: "outflow",
	kind: "purchase",
	amount: 12000,
	occurredAt: "2026-05-10T10:00:00",
	counterparty: "COMERCIO EJEMPLO",
	description: "Compra COMERCIO EJEMPLO",
	category: "Comida",
};
const selfTransfer = {
	id: "gm_self",
	direction: "outflow",
	kind: "self_transfer",
	amount: 80000,
	occurredAt: "2026-05-18T10:00:00",
	counterparty: "TITULAR DEMO",
	description: "Traspaso propio",
	category: null,
};

const { parseEmailsToMovements } = await import("../src/movements.js");

test("self-transfers stay visible in the activity list and out of spending totals (AC2)", () => {
	const transactions = [purchase, selfTransfer];
	assert.equal(summary.isRecognizedExpense(selfTransfer), false);
	assert.equal(summary.isSelfTransfer(selfTransfer), true);
	assert.deepEqual(
		summary.summarizeRecognizedExpenses(transactions),
		{ count: 1, totalSpending: 12000, pendingAmountCount: 0 },
	);
	assert.deepEqual(
		summary.getRecognizedExpenseMovements(transactions).map((row) => row.counterparty),
		["COMERCIO EJEMPLO"],
	);
	assert.deepEqual(
		summary.getActivityMovements(transactions).map((row) => [row.counterparty, row.kind]),
		[["COMERCIO EJEMPLO", "purchase"], ["TITULAR DEMO", "self_transfer"]],
	);
});

test("the monthly pace gauge uses the spending total that excludes self-transfers (AC2)", () => {
	const totalSpending = summary.summarizeRecognizedExpenses([purchase, selfTransfer]).totalSpending;
	const excluded = pace.getDashboardPace({
		startDate: "2026-05-01",
		endDateExclusive: "2026-06-01",
		incomeAmount: 100_000,
		totalSpending,
		today: { year: 2026, month: 5, day: 15 },
	});
	const inflated = pace.getDashboardPace({
		startDate: "2026-05-01",
		endDateExclusive: "2026-06-01",
		incomeAmount: 100_000,
		totalSpending: 12000 + 80000,
		today: { year: 2026, month: 5, day: 15 },
	});
	assert.equal(excluded.totalSpending, 12000);
	assert.equal(excluded.state, "calm");
	assert.equal(inflated.state, "over");
});

test("reclassifying a self-transfer through the edit payload counts it as spending again (AC2)", () => {
	const [editable] = summary.getEditableRecognizedExpenseMovements([selfTransfer]);
	assert.equal(editable.kind, "self_transfer");
	assert.ok(dialog.getMovementEditKindOptions().some((option) => option.value === "self_transfer" && option.label === "Traspaso propio"));
	const payload = edit.createMovementUpdatePayload(
		{
			occurredAt: "2026-05-18T10:00",
			amount: "80.000",
			kind: "transfer",
			direction: "outflow",
			category: "",
			counterparty: "TITULAR DEMO",
			description: "Traspaso propio",
		},
		{ movementId: "gm_self", originalOccurredAt: "2026-05-18T10:00:00", isManual: false },
		{ startDate: "2026-05-01", endDateExclusive: "2026-06-01" },
		[],
	);
	assert.equal(payload.kind, "transfer");
	const reclassified = { ...selfTransfer, ...payload };
	assert.equal(summary.isRecognizedExpense(reclassified), true);
	assert.equal(summary.summarizeRecognizedExpenses([purchase, reclassified]).totalSpending, 92000);
});

test("the movements table labels Traspaso propio and keeps it out of Total gastado (AC2)", () => {
	const period = { startDate: "2026-05-01", endDateExclusive: "2026-06-01" };
	const rows = summary.getActivityMovements([purchase, selfTransfer]);
	const html = renderToStaticMarkup(createElement(table.MovementsTableView, {
		filteredView: filters.getMovementFilterView(filters.createMovementFilterSelection(period), period, rows),
		periodMovements: rows,
		sort: { key: null, direction: null },
		editableMovements: [],
		onActivate() {},
		onSelect() {},
		onClear() {},
		onEdit() {},
		onRemove() {},
	}));
	assert.match(html, /Traspaso propio/);
	assert.match(html, /TITULAR DEMO/);
	const clp = (amount) => new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 }).format(amount);
	assert.match(html, new RegExp(clp(12000).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
	assert.doesNotMatch(html, new RegExp(clp(92000).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

test("a single-email own-account transfer is excluded from spending and the pace gauge (AC2)", () => {
	const [movement] = parseEmailsToMovements([{
		gmailId: "interbank-ui-1",
		subject: "Transferencia a Terceros",
		internalDate: "2026-05-05T15:30:00.000Z",
		body: `
			<td>Estimado(a): JUAN ANDRES PEREZ GOMEZ</td>
			<td>Te informamos que has realizado una Transferencia a terceros en forma exitosa</td>
			<td>Destino</td>
			<td>Nombre y Apellido</td><td>JUAN PEREZ GOMEZ</td>
			<td>Banco</td><td>Banco Ejemplo</td>
			<td>Monto</td><td>$75.000</td>
			<p>Fecha y Hora:</p>
			<p>martes 05 de mayo de 2026 11:30</p>
			<p>Transacción</p>
			<p>TEFMBCO0000002</p>
		`,
	}]);
	assert.equal(movement.kind, "self_transfer");
	const transactions = [purchase, movement];
	assert.deepEqual(
		summary.summarizeRecognizedExpenses(transactions),
		{ count: 1, totalSpending: 12000, pendingAmountCount: 0 },
	);
	const excluded = pace.getDashboardPace({
		startDate: "2026-05-01",
		endDateExclusive: "2026-06-01",
		incomeAmount: 100_000,
		totalSpending: summary.summarizeRecognizedExpenses(transactions).totalSpending,
		today: { year: 2026, month: 5, day: 15 },
	});
	const inflated = pace.getDashboardPace({
		startDate: "2026-05-01",
		endDateExclusive: "2026-06-01",
		incomeAmount: 100_000,
		totalSpending: 12000 + 75000,
		today: { year: 2026, month: 5, day: 15 },
	});
	assert.equal(excluded.totalSpending, 12000);
	assert.equal(excluded.state, "calm");
	assert.equal(inflated.state, "over");
	assert.equal(summary.getActivityMovements(transactions).some((row) => row.kind === "self_transfer"), true);
});
