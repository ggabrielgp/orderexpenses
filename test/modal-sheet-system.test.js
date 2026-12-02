import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createServer } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

let vite;
let cache;

test.before(async () => {
	cache = await mkdtemp(join(process.env.TMPDIR || tmpdir(), "modal-sheet-system-"));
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

const loadTs = (path) => vite.ssrLoadModule(`/${path}`);

class Pointer extends Event {
	constructor(type, options = {}) {
		super(type, { cancelable: true, bubbles: true });
		const { timeStamp, ...rest } = options;
		Object.assign(
			this,
			{ pointerId: 1, button: 0, isPrimary: true, clientX: 180, clientY: 400 },
			rest,
		);
		if (typeof timeStamp === "number") {
			Object.defineProperty(this, "timeStamp", { value: timeStamp });
		}
	}
}

class Handle extends EventTarget {
	attrs = new Map();
	captured = new Set();
	setPointerCapture(id) { this.captured.add(id); }
	releasePointerCapture(id) { this.captured.delete(id); }
	setAttribute(k, v) { this.attrs.set(k, String(v)); }
	getAttribute(k) { return this.attrs.get(k) ?? null; }
	getBoundingClientRect() { return { left: 160, right: 200, top: 410, bottom: 414, width: 40, height: 4 }; }
}

class SheetDialog extends EventTarget {
	open = true;
	cancels = 0;
	closes = 0;
	requests = 0;
	dataset = {};
	style = { transform: "", transition: "", height: "", maxHeight: "" };
	handle = new Handle();
	handleSelector;
	constructor({ initial = "medium", selector = ".cycle-grab", native = true, blocked = false } = {}) {
		super();
		this.handleSelector = selector;
		this.dataset.sheetInitial = initial;
		this.dataset.sheetDetent = initial;
		this.ownerDocument = {
			defaultView: {
				HTMLDialogElement: SheetDialog,
				PointerEvent: Pointer,
				Event,
				innerHeight: 844,
				matchMedia: (q) => ({ matches: q.includes("max-width: 760px") }),
			},
		};
		this.addEventListener("cancel", (event) => {
			this.cancels++;
			if (blocked) event.preventDefault();
		});
		if (native) {
			this.requestClose = () => {
				this.requests++;
				if (this.dispatchEvent(new Event("cancel", { cancelable: true }))) this.close();
			};
		}
	}
	getBoundingClientRect() {
		const h = this.dataset.sheetDetent === "large" ? 776 : 422;
		return { left: 0, right: 390, top: 844 - h, bottom: 844, width: 390, height: h };
	}
	querySelector(selector) {
		return selector === this.handleSelector ? this.handle : null;
	}
	close() {
		this.open = false;
		this.closes++;
		this.dispatchEvent(new Event("close"));
	}
	showModal() {
		this.open = true;
	}
}

const fire = (target, type, options) => target.dispatchEvent(new Pointer(type, options));

test("S2: resolveSheetDragRelease handles expand, collapse, dismiss and snap across medium and large detents", async () => {
	const {
		SHEET_DRAG_EXPAND_DISTANCE_PX,
		SHEET_DRAG_EXPAND_VELOCITY_PX_MS,
		SHEET_DRAG_DISMISS_DISTANCE_PX,
		SHEET_DRAG_COLLAPSE_DISMISS_DISTANCE_PX,
		SHEET_DRAG_COLLAPSE_DISMISS_VELOCITY_PX_MS,
		resolveSheetDragRelease,
	} = await loadTs("src/client/components/dialog/sheetDragDismiss.ts");

	// Medium sheet dragged up past threshold or quick upward flick -> expand to large
	assert.equal(
		resolveSheetDragRelease({
			deltaY: -SHEET_DRAG_EXPAND_DISTANCE_PX,
			velocityY: -0.1,
			currentDetent: "medium",
			initialDetent: "medium",
		}),
		"expand",
	);
	assert.equal(
		resolveSheetDragRelease({
			deltaY: -20,
			velocityY: -SHEET_DRAG_EXPAND_VELOCITY_PX_MS,
			currentDetent: "medium",
			initialDetent: "medium",
		}),
		"expand",
	);
	// Small upward nudge below threshold snaps back
	assert.equal(
		resolveSheetDragRelease({
			deltaY: -12,
			velocityY: -0.1,
			currentDetent: "medium",
			initialDetent: "medium",
		}),
		"snap",
	);
	// Medium sheet dragged down past dismiss threshold -> dismiss
	assert.equal(
		resolveSheetDragRelease({
			deltaY: SHEET_DRAG_DISMISS_DISTANCE_PX,
			velocityY: 0.1,
			currentDetent: "medium",
			initialDetent: "medium",
		}),
		"dismiss",
	);
	// Expanded medium sheet dragged down moderately -> collapse back to medium
	assert.equal(
		resolveSheetDragRelease({
			deltaY: SHEET_DRAG_DISMISS_DISTANCE_PX,
			velocityY: 0.2,
			currentDetent: "large",
			initialDetent: "medium",
		}),
		"collapse",
	);
	// Expanded medium sheet dragged down far or flicked fast -> dismiss directly
	assert.equal(
		resolveSheetDragRelease({
			deltaY: SHEET_DRAG_COLLAPSE_DISMISS_DISTANCE_PX,
			velocityY: 0.2,
			currentDetent: "large",
			initialDetent: "medium",
		}),
		"dismiss",
	);
	assert.equal(
		resolveSheetDragRelease({
			deltaY: 40,
			velocityY: SHEET_DRAG_COLLAPSE_DISMISS_VELOCITY_PX_MS,
			currentDetent: "large",
			initialDetent: "medium",
		}),
		"dismiss",
	);
	// Large-only form sheet dragged up never expands; dragged down dismisses
	assert.equal(
		resolveSheetDragRelease({
			deltaY: -120,
			velocityY: -1,
			currentDetent: "large",
			initialDetent: "large",
		}),
		"snap",
	);
	assert.equal(
		resolveSheetDragRelease({
			deltaY: SHEET_DRAG_DISMISS_DISTANCE_PX,
			velocityY: 0,
			currentDetent: "large",
			initialDetent: "large",
		}),
		"dismiss",
	);
});

test("S2: dragging medium sheet up expands to large, dragging down collapses or dismisses, and tapping grabber toggles detent", async () => {
	const { registerSheetDragDismiss, resetSheetDetent } = await loadTs(
		"src/client/components/dialog/sheetDragDismiss.ts",
	);
	const dialog = new SheetDialog({ initial: "medium", selector: ".sheet-grab" });
	registerSheetDragDismiss(dialog);

	// Drag up -> expands to large
	fire(dialog.handle, "pointerdown", { clientY: 420, timeStamp: 100 });
	fire(dialog.handle, "pointermove", { clientY: 340, timeStamp: 200 });
	assert.equal(dialog.dataset.dragging, "true");
	fire(dialog.handle, "pointerup", { clientY: 340, timeStamp: 210 });
	assert.equal(dialog.dataset.sheetDetent, "large");
	assert.equal(dialog.open, true);
	assert.equal(dialog.style.height, "");
	assert.equal(dialog.style.maxHeight, "");

	// Moderate drag down from expanded -> collapses back to medium
	fire(dialog.handle, "pointerdown", { clientY: 100, timeStamp: 500 });
	fire(dialog.handle, "pointermove", { clientY: 210, timeStamp: 750 });
	fire(dialog.handle, "pointerup", { clientY: 210, timeStamp: 780 });
	assert.equal(dialog.dataset.sheetDetent, "medium");
	assert.equal(dialog.open, true);

	// Tap grabber (click without drag) toggles medium -> large -> medium
	dialog.handle.dispatchEvent(new Event("click"));
	assert.equal(dialog.dataset.sheetDetent, "large");
	assert.equal(dialog.handle.getAttribute("aria-expanded"), "true");
	dialog.handle.dispatchEvent(new Event("click"));
	assert.equal(dialog.dataset.sheetDetent, "medium");
	assert.equal(dialog.handle.getAttribute("aria-expanded"), "false");

	// Expand again, then resetSheetDetent restores initial detent on reopen
	dialog.handle.dispatchEvent(new Event("click"));
	assert.equal(dialog.dataset.sheetDetent, "large");
	resetSheetDetent(dialog);
	assert.equal(dialog.dataset.sheetDetent, "medium");
});

test("S2: registerSheetDragDismiss also discovers .consent-grab handles", async () => {
	const { registerSheetDragDismiss } = await loadTs("src/client/components/dialog/sheetDragDismiss.ts");
	const dialog = new SheetDialog({ initial: "large", selector: ".consent-grab" });
	registerSheetDragDismiss(dialog);

	fire(dialog.handle, "pointerdown", { clientY: 100, timeStamp: 100 });
	fire(dialog.handle, "pointermove", { clientY: 240, timeStamp: 250 });
	fire(dialog.handle, "pointerup", { clientY: 240, timeStamp: 270 });
	assert.equal(dialog.open, false);
	assert.equal(dialog.closes, 1);
});

test("S3: decideModalDismiss protects unsaved edits, blocks in-flight saves, and lets Escape return to editing from prompt", async () => {
	const { decideModalDismiss } = await loadTs("src/client/components/dialog/useDiscardGuard.ts");

	// In-flight save always blocks without showing discard prompt
	assert.equal(decideModalDismiss({ isBusy: true, isDirty: false, isConfirmingDiscard: false }), "block");
	assert.equal(decideModalDismiss({ isBusy: true, isDirty: true, isConfirmingDiscard: false }), "block");
	assert.equal(decideModalDismiss({ isBusy: true, isDirty: true, isConfirmingDiscard: true }), "block");

	// Clean form closes immediately
	assert.equal(decideModalDismiss({ isBusy: false, isDirty: false, isConfirmingDiscard: false }), "close");

	// Dirty form asks before discarding
	assert.equal(decideModalDismiss({ isBusy: false, isDirty: true, isConfirmingDiscard: false }), "prompt");

	// Pressing Esc while confirmation prompt is visible safely returns to editing
	assert.equal(decideModalDismiss({ isBusy: false, isDirty: true, isConfirmingDiscard: true }), "continue");
});

test("S3: DiscardChangesPrompt renders exact Descartar and Seguir editando choices when open", async () => {
	const { DiscardChangesPrompt } = await loadTs("src/client/components/dialog/DiscardChangesPrompt.tsx");

	assert.equal(
		renderToStaticMarkup(createElement(DiscardChangesPrompt, { isOpen: false, onDiscard() {}, onKeepEditing() {} })),
		"",
	);
	const html = renderToStaticMarkup(
		createElement(DiscardChangesPrompt, { isOpen: true, onDiscard() {}, onKeepEditing() {} }),
	);
	assert.match(html, /role="alertdialog"/);
	assert.match(html, /Descartar cambios sin guardar/);
	assert.match(html, />Seguir editando</);
	assert.match(html, />Descartar</);
});

test("S6: syncNativeModalDialog wires drag-to-dismiss and resets detent on open, and modal-sheet.css styles detents and discard prompt", async () => {
	const [createSrc, mainSrc, css] = await Promise.all([
		read("src/client/components/movements/CreateManualExpenseDialog.tsx"),
		read("src/client/main.tsx"),
		read("src/client/modal-sheet.css"),
	]);
	const sync = createSrc.slice(
		createSrc.indexOf("export function syncNativeModalDialog"),
		createSrc.indexOf("export interface CreateManualExpenseDialogProps"),
	);
	assert.match(sync, /registerSheetDragDismiss\(dialog\)/);
	assert.match(sync, /resetSheetDetent\(dialog\)/);
	assert.match(mainSrc, /import "\.\/modal-sheet\.css"/);
	assert.match(css, /data-sheet-detent="medium"/);
	assert.match(css, /data-sheet-detent="large"/);
	assert.match(css, /92dvh/);
	assert.match(css, /min-width:\s*40px/);
	assert.match(css, /min-height:\s*4px/);
	assert.match(css, /\.sheet-discard-overlay/);
	assert.match(css, /prefers-reduced-motion:\s*reduce/);
});

test("S2/S5: all read-only, confirmation, onboarding and consent dialogs declare their approved mobile detent and grabber", async () => {
	const mediumDialogs = [
		"src/client/components/movements/ViewMovementDialog.tsx",
		"src/client/components/analytics/SpendingDayDetailDialog.tsx",
		"src/client/components/movements/RemoveMovementDialog.tsx",
		"src/client/components/financial-cycle/CompleteCycleDialog.tsx",
		"src/client/components/gmail/GmailConnectionPanel.tsx",
		"src/client/components/onboarding/FirstResultDialog.tsx",
		"src/client/components/analytics/AccountReconciliationChip.tsx",
	];
	for (const path of mediumDialogs) {
		const src = await read(path);
		assert.match(src, /data-sheet-initial="medium"/, `${path} must open at medium detent on mobile`);
		assert.match(src, /data-sheet-detent="medium"/, `${path} must declare initial sheet detent attribute`);
		assert.match(src, /className="[^"]*(?:cycle-grab|sheet-grab)[^"]*"/, `${path} must render a grab handle`);
		assert.match(src, /syncNativeModalDialog/, `${path} must use syncNativeModalDialog`);
	}

	const consentSrc = await read("src/client/components/gmail/GmailConsentDialog.tsx");
	assert.match(consentSrc, /data-sheet-initial="large"/, "GmailConsentDialog must open at large detent on mobile");
	assert.match(consentSrc, /data-sheet-detent="large"/);
	assert.match(consentSrc, /className="consent-grab"/);
	assert.match(consentSrc, /syncNativeModalDialog/);
});

test("S2/S3/S5: all form dialogs declare large mobile detent and wire the Descartar / Seguir editando dirty guard", async () => {
	const formDialogs = [
		"src/client/components/movements/CreateManualExpenseDialog.tsx",
		"src/client/components/movements/EditMovementDialog.tsx",
		"src/client/components/financial-cycle/FinancialCycleEditDialog.tsx",
		"src/client/components/financial-cycle/FinancialCycleSetupForm.tsx",
		"src/client/components/settings/AccountSettingsDialog.tsx",
	];
	for (const path of formDialogs) {
		const src = await read(path);
		assert.match(src, /data-sheet-initial="large"/, `${path} must open at large detent on mobile`);
		assert.match(src, /data-sheet-detent="large"/, `${path} must declare initial sheet detent`);
		assert.match(src, /useDiscardGuard/, `${path} must wire useDiscardGuard`);
		assert.match(src, /DiscardChangesPrompt/, `${path} must render DiscardChangesPrompt`);
	}

	const [catSrc, rulesSrc] = await Promise.all([
		read("src/client/components/settings/CategorySettingsDialog.tsx"),
		read("src/client/components/settings/CounterpartyRulesDialog.tsx"),
	]);
	assert.match(catSrc, /onDirtyChange\?:/);
	assert.match(rulesSrc, /onDirtyChange\?:/);
});

test("S2: resolveSheetDragRelease enforces exact boundary thresholds and ignores non-finite values", async () => {
	const { resolveSheetDragRelease } = await loadTs("src/client/components/dialog/sheetDragDismiss.ts");

	// Medium upward expand boundaries (-47 snap vs -48 expand, -0.44 snap vs -0.45 expand)
	assert.equal(resolveSheetDragRelease({ deltaY: -47, velocityY: -0.44, currentDetent: "medium", initialDetent: "medium" }), "snap");
	assert.equal(resolveSheetDragRelease({ deltaY: -48, velocityY: -0.01, currentDetent: "medium", initialDetent: "medium" }), "expand");
	assert.equal(resolveSheetDragRelease({ deltaY: -1, velocityY: -0.45, currentDetent: "medium", initialDetent: "medium" }), "expand");

	// Expanded medium collapse vs direct dismiss boundaries (199/0.89 collapse vs 200/0.90 dismiss)
	assert.equal(resolveSheetDragRelease({ deltaY: 95, velocityY: 0.54, currentDetent: "large", initialDetent: "medium" }), "snap");
	assert.equal(resolveSheetDragRelease({ deltaY: 199, velocityY: 0.89, currentDetent: "large", initialDetent: "medium" }), "collapse");
	assert.equal(resolveSheetDragRelease({ deltaY: 200, velocityY: 0.01, currentDetent: "large", initialDetent: "medium" }), "dismiss");
	assert.equal(resolveSheetDragRelease({ deltaY: 10, velocityY: 0.90, currentDetent: "large", initialDetent: "medium" }), "dismiss");

	// Non-finite inputs never falsely expand or dismiss
	for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
		assert.equal(resolveSheetDragRelease({ deltaY: bad, velocityY: 0, currentDetent: "medium", initialDetent: "medium" }), "snap");
	}
	assert.equal(resolveSheetDragRelease({ deltaY: 10, velocityY: Number.POSITIVE_INFINITY, currentDetent: "medium", initialDetent: "medium" }), "snap");
	assert.equal(resolveSheetDragRelease({ deltaY: -10, velocityY: Number.NEGATIVE_INFINITY, currentDetent: "medium", initialDetent: "medium" }), "snap");
});

test("S2/S5: grabber ignores desktop viewports, suppresses trailing pointer click after drag, allows keyboard toggle, and composes with backdrop dismiss", async () => {
	const { syncNativeModalDialog } = await loadTs("src/client/components/movements/CreateManualExpenseDialog.tsx");

	// Desktop viewport: drag and click are no-ops
	const desk = new SheetDialog({ initial: "medium", selector: ".sheet-grab" });
	desk.ownerDocument.defaultView.matchMedia = () => ({ matches: false });
	desk.open = false;
	syncNativeModalDialog(desk, true);
	fire(desk.handle, "pointerdown", { clientY: 400, timeStamp: 10 });
	fire(desk.handle, "pointermove", { clientY: 300, timeStamp: 50 });
	fire(desk.handle, "pointerup", { clientY: 300, timeStamp: 60 });
	fire(desk.handle, "click", { detail: 1 });
	assert.equal(desk.dataset.sheetDetent, "medium");

	// Backdrop click outside bounding box dismisses on desktop and honors cancel veto when blocked
	fire(desk, "pointerdown", { clientX: -10, clientY: 10 });
	fire(desk, "pointerup", { clientX: -10, clientY: 10 });
	fire(desk, "click", { clientX: -10, clientY: 10, detail: 1 });
	assert.equal(desk.open, false);

	const blockedDesk = new SheetDialog({ initial: "large", selector: ".cycle-grab", blocked: true });
	blockedDesk.ownerDocument.defaultView.matchMedia = () => ({ matches: false });
	blockedDesk.open = false;
	syncNativeModalDialog(blockedDesk, true);
	fire(blockedDesk, "pointerdown", { clientX: -10, clientY: 10 });
	fire(blockedDesk, "pointerup", { clientX: -10, clientY: 10 });
	fire(blockedDesk, "click", { clientX: -10, clientY: 10, detail: 1 });
	assert.equal(blockedDesk.cancels, 1);
	assert.equal(blockedDesk.open, true);

	// Mobile medium sheet: drag-up suppresses immediate pointer click (detail > 0) but allows keyboard click (detail === 0)
	const sheet = new SheetDialog({ initial: "medium", selector: ".sheet-grab" });
	sheet.open = false;
	syncNativeModalDialog(sheet, true);
	fire(sheet.handle, "pointerdown", { clientY: 450, timeStamp: 100 });
	fire(sheet.handle, "pointermove", { clientY: 380, timeStamp: 150 });
	fire(sheet.handle, "pointerup", { clientY: 380, timeStamp: 160 });
	assert.equal(sheet.dataset.sheetDetent, "large");
	fire(sheet.handle, "click", { detail: 1 });
	assert.equal(sheet.dataset.sheetDetent, "large");
	fire(sheet.handle, "click", { detail: 0 });
	assert.equal(sheet.dataset.sheetDetent, "medium");
	assert.equal(sheet.handle.getAttribute("aria-expanded"), "false");
});

test("S3: decideModalDismiss covers all 8 combinations of busy, dirty and confirming states", async () => {
	const { decideModalDismiss } = await loadTs("src/client/components/dialog/useDiscardGuard.ts");
	const matrix = [
		[true, false, false, "block"],
		[true, false, true, "block"],
		[true, true, false, "block"],
		[true, true, true, "block"],
		[false, false, false, "close"],
		[false, false, true, "continue"],
		[false, true, false, "prompt"],
		[false, true, true, "continue"],
	];
	for (const [isBusy, isDirty, isConfirmingDiscard, expected] of matrix) {
		assert.equal(decideModalDismiss({ isBusy, isDirty, isConfirmingDiscard }), expected);
	}
});
