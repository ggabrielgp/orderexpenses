import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

let vite;
let cache;
const load = (path) => vite.ssrLoadModule(`/src/client/components/${path}`);

test.before(async () => {
	cache = await mkdtemp(join(process.env.TMPDIR || tmpdir(), "sheet-grabber-focus-"));
	vite = await createServer({
		configFile: false,
		envFile: false,
		cacheDir: cache,
		optimizeDeps: { noDiscovery: true, include: [] },
		server: { middlewareMode: true, hmr: false, ws: false, watch: null },
	});
});

test.after(async () => {
	await vite?.close();
	if (cache) await rm(cache, { recursive: true, force: true });
});

const noop = () => {};
const period = { startDate: "2026-02-01", endDateExclusive: "2026-03-01" };
const movement = {
	id: "m1", occurredAt: "2026-02-10T10:00:00", date: "2026-02-10", amount: 5000, kind: "purchase",
	direction: "outflow", category: "Comida", counterparty: "Café", isManual: true, hasTime: true,
};

/** Every medium-detent dialog that renders its grabber as a <button>, opened as the app opens it. */
const dialogs = {
	RemoveMovementDialog: async () => createElement((await load("movements/RemoveMovementDialog.tsx")).RemoveMovementDialog, {
		movement: { id: "m1", counterparty: "Café", amount: 5000, date: "2026-02-10" },
		state: { phase: "confirming", errorMessage: null, reloadFailed: false, removedMovementIds: [] },
		onCancel: noop, onConfirm: noop,
	}),
	CompleteCycleDialog: async () => createElement((await load("financial-cycle/CompleteCycleDialog.tsx")).CompleteCycleDialog, {
		isOpen: true, cycle: { selectedPeriod: period, incomeAmount: 900000, completedAt: null },
		onClose: noop, submitCompletion: async () => ({ status: "failed" }),
	}),
	GmailDisconnectDialog: async () => createElement((await load("gmail/GmailConnectionPanel.tsx")).GmailDisconnectDialog, {
		isOpen: true, state: { phase: "confirming", errorMessage: null }, onCancel: noop, onConfirm: noop,
	}),
	ViewMovementDialog: async () => createElement((await load("movements/ViewMovementDialog.tsx")).ViewMovementDialog, {
		movement, editableMovement: movement, onClose: noop, onEdit: noop, onRemove: noop,
	}),
	SpendingDayDetailDialog: async () => createElement((await load("analytics/SpendingDayDetailDialog.tsx")).SpendingDayDetailDialog, {
		dialogRef: { current: null }, isOpen: true, onClose: noop, children: createElement("p", null, "Detalle"),
	}),
	FirstResultDialog: async () => {
		const pace = (await load("analytics/dashboardPace.ts")).getDashboardPace({
			startDate: "2026-11-01", endDateExclusive: "2026-12-01", today: { year: 2026, month: 11, day: 15 },
			incomeAmount: 1_000_000, totalSpending: 300_000,
		});
		return createElement((await load("onboarding/FirstResultDialog.tsx")).FirstResultDialog, {
			phase: "shown", pace, onDone: noop, onAddIncome: noop,
		});
	},
	AccountReconciliationChip: async () => {
		const model = (await load("analytics/accountReconciliation.ts")).getAccountReconciliation({
			incomeAmount: 1_450_000, totalSpending: 912_430, pendingAmountCount: 1, actualBalance: 495_070,
			actualBalanceAt: "2026-11-25T22:20:00.000Z", transactions: [], now: new Date("2026-11-25T22:40:00.000Z"),
		});
		return createElement((await load("analytics/AccountReconciliationChip.tsx")).AccountReconciliationChip, {
			model, onSave: async () => {}, defaultOpen: true,
		});
	},
};

for (const [name, build] of Object.entries(dialogs)) {
	test(`S2: ${name} keeps its grabber out of the tab order so showModal focuses real content`, async () => {
		const html = renderToStaticMarkup(await build());
		const grabbers = [...html.matchAll(/<button\b[^>]*\bclass="[^"]*\b(?:cycle-grab|sheet-grab)\b[^"]*"[^>]*>/g)].map((m) => m[0]);
		assert.equal(grabbers.length, 1, "exactly one grabber button");
		assert.match(grabbers[0], /\btabindex="-1"/);
		// Screen readers can still activate it, so it keeps its name and expanded state.
		assert.match(grabbers[0], /aria-label="Expandir panel a pantalla completa"/);
		assert.match(grabbers[0], /aria-expanded="false"/);
		// Something else in the dialog is focusable: a button or field that is not a grabber.
		const withoutGrabber = html.replace(grabbers[0], "");
		assert.match(withoutGrabber, /<(?:button|input|select|textarea|a)\b(?![^>]*tabindex="-1")/);
	});
}
