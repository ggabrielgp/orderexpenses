import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createServer } from "vite";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

let vite;
let cache;
let createDiscardGuardHandlers;

test.before(async () => {
	cache = await mkdtemp(join(process.env.TMPDIR || tmpdir(), "discard-guard-native-close-"));
	vite = await createServer({
		configFile: false,
		envFile: false,
		cacheDir: cache,
		optimizeDeps: { noDiscovery: true, include: [] },
		server: { middlewareMode: true, hmr: false, ws: false, watch: null },
	});
	({ createDiscardGuardHandlers } = await vite.ssrLoadModule(
		"/src/client/components/dialog/useDiscardGuard.ts",
	));
});

test.after(async () => {
	await vite?.close();
	if (cache) await rm(cache, { recursive: true, force: true });
});

/** Native dialog stub: `showModal()` reopens it, like Chromium does for a closed <dialog>. */
class Dialog {
	open = true;
	shown = 0;
	keepFocused = 0;
	showModal() {
		this.open = true;
		this.shown++;
	}
	querySelector(selector) {
		return selector === ".sheet-discard-keep" ? { focus: () => this.keepFocused++ } : null;
	}
}

function event(dialog, { cancelable = true, target = dialog } = {}) {
	return {
		target,
		currentTarget: dialog,
		cancelable,
		defaultPrevented: false,
		preventDefault() {
			if (this.cancelable) this.defaultPrevented = true;
		},
	};
}

/** Re-creates the handlers from the current "render" like the hook does on every render. */
function guard(state, { isBusy = false, isDirty = false } = {}) {
	return createDiscardGuardHandlers({
		isBusy,
		isDirty,
		isConfirmingDiscard: state.confirming,
		onDiscard: () => state.discarded++,
		setConfirmingDiscard: (value) => {
			state.confirming = value;
		},
	});
}

/** Chromium: the browser closes the element, then fires `close` on it. */
function nativeClose(dialog, handlers, owner) {
	dialog.open = false;
	handlers.handleDialogClose(event(dialog), owner);
}

test("S3: Esc twice on a dirty form keeps the draft: the non-cancelable second cancel closes natively, the dialog reopens with the prompt", () => {
	const state = { confirming: false, discarded: 0 };
	const dialog = new Dialog();
	let owner = 0;
	const closeOwner = () => owner++;

	// Esc #1 is cancelable: vetoed, prompt shown.
	const first = event(dialog);
	guard(state, { isDirty: true }).handleDialogCancel(first);
	assert.equal(first.defaultPrevented, true);
	assert.equal(state.confirming, true);

	// Esc #2: Chromium makes this `cancel` non-cancelable and then closes the element anyway.
	const handlers = guard(state, { isDirty: true });
	const second = event(dialog, { cancelable: false });
	handlers.handleDialogCancel(second);
	assert.equal(second.defaultPrevented, false);
	nativeClose(dialog, handlers, closeOwner);

	assert.equal(dialog.open, true, "the dialog is shown modally again");
	assert.equal(dialog.shown, 1);
	assert.equal(owner, 0, "the owner's onClose never runs, so the draft is kept");
	assert.equal(state.discarded, 0);
	assert.equal(state.confirming, true, "the discard prompt stays visible");
	assert.equal(dialog.keepFocused, 1, "focus returns to Seguir editando");
});

test("S3: a non-cancelable cancel does not change the prompt state by itself; the native close decides", () => {
	const state = { confirming: false, discarded: 0 };
	const dialog = new Dialog();
	const handlers = guard(state, { isDirty: true });
	handlers.handleDialogCancel(event(dialog, { cancelable: false }));
	assert.equal(state.confirming, false);
	nativeClose(dialog, handlers, () => assert.fail("owner must not close a dirty form"));
	assert.equal(state.confirming, true);
	assert.equal(dialog.open, true);
});

test("S3: a native close on a dirty form with no prompt yet (e.g. a non-cancelable first cancel) reopens and prompts", () => {
	const state = { confirming: false, discarded: 0 };
	const dialog = new Dialog();
	nativeClose(dialog, guard(state, { isDirty: true }), () => assert.fail("owner must not close"));
	assert.equal(dialog.open, true);
	assert.equal(state.confirming, true);
	assert.equal(state.discarded, 0);
});

test("S3: Esc twice while a save is in flight reopens the dialog without prompting and never closes the owner", () => {
	for (const isDirty of [false, true]) {
		const state = { confirming: false, discarded: 0 };
		const dialog = new Dialog();
		const handlers = guard(state, { isBusy: true, isDirty });
		const cancel = event(dialog);
		handlers.handleDialogCancel(cancel);
		assert.equal(cancel.defaultPrevented, true);
		nativeClose(dialog, handlers, () => assert.fail("owner must not close while saving"));
		assert.equal(dialog.open, true);
		assert.equal(dialog.shown, 1);
		assert.equal(state.confirming, false);
		assert.equal(state.discarded, 0);
	}
});

test("S3: a clean form still closes through the owner, on cancelable and non-cancelable Esc alike, without reopening", () => {
	for (const cancelable of [true, false]) {
		const state = { confirming: false, discarded: 0 };
		const dialog = new Dialog();
		const handlers = guard(state);
		const cancel = event(dialog, { cancelable });
		handlers.handleDialogCancel(cancel);
		assert.equal(cancel.defaultPrevented, false);
		let owner = 0;
		nativeClose(dialog, handlers, () => owner++);
		assert.equal(owner, 1);
		assert.equal(dialog.open, false);
		assert.equal(dialog.shown, 0);
	}
});

test("S3: after Descartar the owner closes and a following native close is not reopened", () => {
	const state = { confirming: true, discarded: 0 };
	const dialog = new Dialog();
	guard(state, { isDirty: true }).confirmDiscard();
	assert.equal(state.discarded, 1);
	assert.equal(state.confirming, false);
	// The owner reset the draft: the next render is clean, so the programmatic close goes through.
	let owner = 0;
	nativeClose(dialog, guard(state), () => owner++);
	assert.equal(owner, 1);
	assert.equal(dialog.open, false);
});

test("S3/S5: cancel and close events from a nested dialog never prompt, block, reopen or close the owner", () => {
	const nested = new Dialog();
	for (const config of [{ isDirty: true }, { isBusy: true }, {}]) {
		const state = { confirming: false, discarded: 0 };
		const parent = new Dialog();
		const handlers = guard(state, config);

		const cancel = event(parent, { target: nested });
		handlers.handleDialogCancel(cancel);
		assert.equal(cancel.defaultPrevented, false, "the nested dialog may be dismissed");
		assert.equal(state.confirming, false);

		nested.open = false;
		handlers.handleDialogClose(event(parent, { target: nested }), () => assert.fail("owner must not close"));
		assert.equal(parent.shown, 0);
		assert.equal(state.confirming, false);
		assert.equal(state.discarded, 0);
	}
});

test("S3: every form dialog routes the native close through the guard instead of calling onClose directly", async () => {
	const files = [
		"src/client/components/movements/CreateManualExpenseDialog.tsx",
		"src/client/components/movements/EditMovementDialog.tsx",
		"src/client/components/financial-cycle/FinancialCycleEditDialog.tsx",
		"src/client/components/financial-cycle/FinancialCycleSetupForm.tsx",
		"src/client/components/settings/AccountSettingsDialog.tsx",
		"src/client/components/analytics/AccountReconciliationChip.tsx",
	];
	for (const path of files) {
		const src = await read(path);
		assert.match(src, /discardGuard\.handleDialogClose\(/, `${path} must use handleDialogClose`);
		assert.doesNotMatch(src, /onClose=\{isOpen \? onClose : undefined\}/, `${path} must not close the owner on a raw native close`);
	}
});
