import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

async function loadSheetDragModule() {
	const source = await read("src/client/components/dialog/sheetDragDismiss.ts");
	const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
	return import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);
}

class Pointer extends Event {
	constructor(type, options = {}) {
		super(type, { cancelable: true, bubbles: true });
		const { timeStamp, ...rest } = options;
		Object.assign(this, { pointerId: 1, button: 0, isPrimary: true, clientX: 120, clientY: 100 }, rest);
		if (typeof timeStamp === "number") Object.defineProperty(this, "timeStamp", { value: timeStamp });
	}
}

class Handle extends EventTarget {
	attrs = new Map();
	setPointerCapture() {}
	releasePointerCapture() {}
	setAttribute(k, v) { this.attrs.set(k, String(v)); }
	getBoundingClientRect() { return { left: 100, right: 140, top: 12, bottom: 16, width: 40, height: 4 }; }
}

class Dialog extends EventTarget {
	open = true;
	dataset = { sheetInitial: "medium", sheetDetent: "medium" };
	style = { transform: "", transition: "", height: "", maxHeight: "" };
	handle = new Handle();
	constructor() {
		super();
		this.ownerDocument = {
			defaultView: {
				HTMLDialogElement: Dialog,
				PointerEvent: Pointer,
				Event,
				innerHeight: 844,
				matchMedia: (query) => ({ matches: query.includes("max-width: 760px") }),
			},
		};
	}
	getBoundingClientRect() { return { left: 0, right: 390, top: 422, bottom: 844, width: 390, height: 422 }; }
	querySelector(selector) { return selector === ".sheet-grab" ? this.handle : null; }
	close() { this.open = false; this.dispatchEvent(new Event("close")); }
}

const fire = (target, type, options) => target.dispatchEvent(new Pointer(type, options));
const animationEnd = (target, animationName) => {
	const event = new Event("animationend", { bubbles: true });
	event.animationName = animationName;
	target.dispatchEvent(event);
};

test("S2: the entrance animation is flagged finished once it ends, so releasing the grabber can never replay it", async () => {
	const { registerSheetDragDismiss } = await loadSheetDragModule();
	const dialog = new Dialog();
	registerSheetDragDismiss(dialog);
	assert.equal(dialog.dataset.sheetSettled, undefined);

	// Other animations and animations bubbling up from content do not settle the sheet.
	animationEnd(dialog, "some-other-animation");
	animationEnd(dialog.handle, "motion-sheet-up");
	assert.equal(dialog.dataset.sheetSettled, undefined);

	animationEnd(dialog, "motion-sheet-up");
	assert.equal(dialog.dataset.sheetSettled, "true");
});

test("S2: grabbing the sheet settles it, and the flag survives drag, expand, collapse, snap and a vetoed dismiss", async () => {
	const { registerSheetDragDismiss } = await loadSheetDragModule();
	const dialog = new Dialog();
	dialog.addEventListener("cancel", (event) => event.preventDefault());
	dialog.requestClose = () => dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
	registerSheetDragDismiss(dialog);

	// The grab happens before the entrance finished: it must not restart afterwards.
	fire(dialog.handle, "pointerdown", { clientY: 420, timeStamp: 100 });
	assert.equal(dialog.dataset.sheetSettled, "true");
	assert.equal(dialog.dataset.dragging, "true");
	fire(dialog.handle, "pointermove", { clientY: 340, timeStamp: 200 });
	fire(dialog.handle, "pointerup", { clientY: 340, timeStamp: 210 });
	assert.equal(dialog.dataset.sheetDetent, "large");
	assert.equal(dialog.dataset.dragging, undefined);
	assert.equal(dialog.dataset.sheetSettled, "true", "expand");

	fire(dialog.handle, "pointerdown", { clientY: 100, timeStamp: 500 });
	fire(dialog.handle, "pointermove", { clientY: 210, timeStamp: 750 });
	fire(dialog.handle, "pointerup", { clientY: 210, timeStamp: 780 });
	assert.equal(dialog.dataset.sheetDetent, "medium");
	assert.equal(dialog.dataset.sheetSettled, "true", "collapse");

	fire(dialog.handle, "pointerdown", { clientY: 100, timeStamp: 900 });
	fire(dialog.handle, "pointermove", { clientY: 120, timeStamp: 1100 });
	fire(dialog.handle, "pointerup", { clientY: 120, timeStamp: 1110 });
	assert.equal(dialog.dataset.sheetSettled, "true", "snap");

	fire(dialog.handle, "pointerdown", { clientY: 100, timeStamp: 1300 });
	fire(dialog.handle, "pointermove", { clientY: 320, timeStamp: 1400 });
	fire(dialog.handle, "pointerup", { clientY: 320, timeStamp: 1410 });
	assert.equal(dialog.open, true);
	assert.equal(dialog.dataset.dragging, undefined);
	assert.equal(dialog.dataset.sheetSettled, "true", "vetoed dismiss");
});

test("S2: a touch tap on the grabber toggles medium and large, and the sheet stays settled between taps", async () => {
	const { registerSheetDragDismiss } = await loadSheetDragModule();
	const dialog = new Dialog();
	registerSheetDragDismiss(dialog);

	for (const expected of ["large", "medium", "large"]) {
		fire(dialog.handle, "pointerdown", { clientY: 100, timeStamp: 100 });
		fire(dialog.handle, "pointerup", { clientY: 100, timeStamp: 140 });
		assert.equal(dialog.dataset.dragging, undefined);
		assert.equal(dialog.dataset.sheetSettled, "true");
		fire(dialog.handle, "click", { detail: 1 });
		assert.equal(dialog.dataset.sheetDetent, expected);
	}
});

test("S2: closing clears the flag so the next open plays the entrance once", async () => {
	const { registerSheetDragDismiss } = await loadSheetDragModule();
	const dialog = new Dialog();
	registerSheetDragDismiss(dialog);
	animationEnd(dialog, "motion-sheet-up");
	assert.equal(dialog.dataset.sheetSettled, "true");

	dialog.close();
	assert.equal(dialog.dataset.sheetSettled, undefined);

	dialog.open = true;
	animationEnd(dialog, "motion-sheet-up");
	assert.equal(dialog.dataset.sheetSettled, "true");
});

test("S2: a settled mobile sheet drops the entrance animation while keeping detent and closing transitions", async () => {
	const css = await read("src/client/modal-sheet.css");
	const mobile = css.slice(css.indexOf("@media (max-width: 760px)"));
	assert.match(
		mobile,
		/dialog\[class\*="react-"\]\[open\]\[data-sheet-settled\]\s*\{[^}]*animation:\s*none;[^}]*\}/,
	);
	const rule = mobile.match(/dialog\[class\*="react-"\]\[open\]\[data-sheet-settled\]\s*\{([^}]*)\}/)[1];
	assert.doesNotMatch(rule, /transition/, "height/transform transitions stay for detent changes and the closing slide");
});
