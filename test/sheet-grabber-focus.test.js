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

// Chromium's dialog focusing steps pick the first *focusable* element, and tabindex="-1" is still focusable:
// probed in Chromium, showModal() kept focusing the grabber. syncNativeModalDialog therefore moves focus
// from the grabber to the first real control the moment it opens a dialog.
class Focusable {
	constructor(name, { tabIndex = 0, disabled = false, hidden = false } = {}) {
		Object.assign(this, { name, tabIndex, disabled, hidden });
	}
	focus() {
		this.dialog.ownerDocument.activeElement = this;
	}
	closest(selector) {
		return selector.includes("[hidden]") && this.hidden ? this : null;
	}
}

function openStubDialog(elements, { focusOnShow = null } = {}) {
	const grabber = new Focusable("grabber", { tabIndex: -1 });
	const dialog = {
		open: false,
		ownerDocument: { activeElement: null },
		dataset: {},
		showModal() {
			this.open = true;
			// What Chromium does: the first focusable descendant, tabindex="-1" included.
			this.ownerDocument.activeElement = focusOnShow ?? grabber;
		},
		close() {
			this.open = false;
		},
		querySelector: (selector) => (selector === ".sheet-grab" ? grabber : null),
		querySelectorAll: () => [grabber, ...elements],
	};
	for (const element of [grabber, ...elements]) element.dialog = dialog;
	return { dialog, grabber };
}

test("S2: opening a dialog moves focus off the grabber to the first enabled, visible control", async () => {
	const { syncNativeModalDialog } = await load("movements/CreateManualExpenseDialog.tsx");
	const title = new Focusable("title", { tabIndex: -1 });
	const disabled = new Focusable("disabled", { disabled: true });
	const hidden = new Focusable("hidden", { hidden: true });
	const cancel = new Focusable("cancel");
	const confirm = new Focusable("confirm");
	const { dialog, grabber } = openStubDialog([title, disabled, hidden, cancel, confirm]);

	syncNativeModalDialog(dialog, true);

	assert.equal(dialog.open, true);
	assert.equal(dialog.ownerDocument.activeElement, cancel);
	assert.notEqual(dialog.ownerDocument.activeElement, grabber);
});

test("S2: focus that showModal already placed on real content is left alone", async () => {
	const { syncNativeModalDialog } = await load("movements/CreateManualExpenseDialog.tsx");
	const first = new Focusable("first");
	const chosen = new Focusable("chosen");
	const { dialog } = openStubDialog([first, chosen], { focusOnShow: chosen });
	syncNativeModalDialog(dialog, true);
	assert.equal(dialog.ownerDocument.activeElement, chosen);

	// A dialog that is already open is not touched again by a re-sync (no focus theft while typing).
	const typing = new Focusable("typing");
	typing.dialog = dialog;
	dialog.ownerDocument.activeElement = typing;
	syncNativeModalDialog(dialog, true);
	assert.equal(dialog.ownerDocument.activeElement, typing);
});
