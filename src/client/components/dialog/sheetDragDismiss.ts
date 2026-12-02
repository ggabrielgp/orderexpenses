const registered = new WeakSet<HTMLDialogElement>();

/** Mobile bottom-sheet height detents: half-screen (`medium`) and nearly full-screen (`large`). */
export type SheetDetent = "medium" | "large";

/** Action resolved when a mobile bottom-sheet grab handle drag is released. */
export type SheetDragReleaseAction = "dismiss" | "expand" | "collapse" | "snap";

/** Minimum downward drag distance (px) that dismisses a mobile bottom sheet on release. */
export const SHEET_DRAG_DISMISS_DISTANCE_PX = 96;

/** Minimum downward release velocity (px/ms) that dismisses a mobile bottom sheet on a quick flick. */
export const SHEET_DRAG_DISMISS_VELOCITY_PX_MS = 0.55;

/** Minimum upward drag distance (px) that expands a medium sheet to its large detent. */
export const SHEET_DRAG_EXPAND_DISTANCE_PX = 48;

/** Minimum upward release velocity (px/ms) that expands a medium sheet on a quick flick. */
export const SHEET_DRAG_EXPAND_VELOCITY_PX_MS = 0.45;

/** Downward drag distance (px) that dismisses an expanded medium sheet directly instead of collapsing. */
export const SHEET_DRAG_COLLAPSE_DISMISS_DISTANCE_PX = 200;

/** Downward release velocity (px/ms) that dismisses an expanded medium sheet directly. */
export const SHEET_DRAG_COLLAPSE_DISMISS_VELOCITY_PX_MS = 0.9;

/** Clamps sheet drag translation to downward-only finite pixel offsets. */
export function clampSheetDragOffset(deltaY: number): number {
	if (!Number.isFinite(deltaY) || deltaY <= 0) return 0;
	return deltaY;
}

/** Pure dismiss decision for a released bottom-sheet handle drag. */
export function shouldDismissSheetDrag({
	offsetY,
	velocityY,
}: {
	offsetY: number;
	velocityY: number;
}): boolean {
	const clampedOffset = clampSheetDragOffset(offsetY);
	if (clampedOffset <= 0) return false;
	if (clampedOffset >= SHEET_DRAG_DISMISS_DISTANCE_PX) return true;
	return Number.isFinite(velocityY) && velocityY >= SHEET_DRAG_DISMISS_VELOCITY_PX_MS;
}

/** Pure detent/dismiss decision for releasing a mobile sheet grab handle. */
export function resolveSheetDragRelease({
	deltaY,
	velocityY,
	currentDetent,
	initialDetent,
}: {
	deltaY: number;
	velocityY: number;
	currentDetent: SheetDetent;
	initialDetent: SheetDetent;
}): SheetDragReleaseAction {
	if (!Number.isFinite(deltaY)) return "snap";

	if (initialDetent === "medium" && currentDetent === "medium") {
		if (
			deltaY < 0 &&
			(Math.abs(deltaY) >= SHEET_DRAG_EXPAND_DISTANCE_PX ||
				(Number.isFinite(velocityY) && velocityY <= -SHEET_DRAG_EXPAND_VELOCITY_PX_MS))
		) {
			return "expand";
		}
		if (shouldDismissSheetDrag({ offsetY: deltaY, velocityY })) return "dismiss";
		return "snap";
	}

	if (initialDetent === "medium" && currentDetent === "large") {
		if (
			deltaY >= SHEET_DRAG_COLLAPSE_DISMISS_DISTANCE_PX ||
			(deltaY > 0 &&
				Number.isFinite(velocityY) &&
				velocityY >= SHEET_DRAG_COLLAPSE_DISMISS_VELOCITY_PX_MS)
		) {
			return "dismiss";
		}
		if (shouldDismissSheetDrag({ offsetY: deltaY, velocityY })) return "collapse";
		return "snap";
	}

	return shouldDismissSheetDrag({ offsetY: deltaY, velocityY }) ? "dismiss" : "snap";
}

function readInitialDetent(dialog: HTMLDialogElement): SheetDetent {
	const value =
		dialog.dataset?.sheetInitial ??
		(typeof dialog.getAttribute === "function" ? dialog.getAttribute("data-sheet-initial") : null);
	return value === "medium" ? "medium" : "large";
}

function readCurrentDetent(dialog: HTMLDialogElement): SheetDetent {
	const value =
		dialog.dataset?.sheetDetent ??
		(typeof dialog.getAttribute === "function" ? dialog.getAttribute("data-sheet-detent") : null);
	if (value === "medium" || value === "large") return value;
	return readInitialDetent(dialog);
}

function findSheetHandle(dialog: HTMLDialogElement): HTMLElement | null {
	if (typeof dialog.querySelector !== "function") return null;
	return (
		(dialog.querySelector(".cycle-grab") as HTMLElement | null) ??
		(dialog.querySelector(".consent-grab") as HTMLElement | null) ??
		(dialog.querySelector(".sheet-grab") as HTMLElement | null)
	);
}

function applyDetentState(
	dialog: HTMLDialogElement,
	detent: SheetDetent,
	handle?: HTMLElement | null,
): void {
	if (dialog.dataset) {
		dialog.dataset.sheetDetent = detent;
	} else if (typeof dialog.setAttribute === "function") {
		dialog.setAttribute("data-sheet-detent", detent);
	}
	const targetHandle = handle ?? findSheetHandle(dialog);
	if (!targetHandle || typeof targetHandle.setAttribute !== "function") return;
	if (readInitialDetent(dialog) === "medium") {
		const expanded = detent === "large";
		targetHandle.setAttribute("aria-expanded", expanded ? "true" : "false");
		targetHandle.setAttribute(
			"aria-label",
			expanded ? "Reducir panel a media pantalla" : "Expandir panel a pantalla completa",
		);
	}
}

/**
 * `showModal()` focuses the first *focusable* descendant, and `tabindex="-1"` is still focusable, so a
 * mobile grabber button that opens the dialog would take the initial focus. This hands that focus to the
 * first enabled, visible control (what desktop gets, where the grabber is hidden). Focus that already sits
 * on anything else is left alone.
 */
export function releaseSheetHandleFocus(candidate: unknown): void {
	const dialog = candidate as HTMLDialogElement | null;
	if (!dialog || typeof dialog.querySelectorAll !== "function") return;
	const handle = findSheetHandle(dialog);
	if (!handle || dialog.ownerDocument?.activeElement !== handle) return;
	const next = Array.from(
		dialog.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, [tabindex]"),
	).find(
		(element) =>
			element !== handle &&
			element.tabIndex >= 0 &&
			!(element as HTMLButtonElement).disabled &&
			!element.closest("[hidden], [inert]"),
	);
	next?.focus({ preventScroll: true });
}

/** Resets a dialog's sheet detent back to its configured initial detent (medium or large) on open. */
export function resetSheetDetent(candidate: unknown): void {
	const dialog = candidate as HTMLDialogElement | null;
	if (!dialog || (typeof dialog.dataset !== "object" && typeof dialog.setAttribute !== "function")) {
		return;
	}
	const initial =
		dialog.dataset?.sheetInitial ??
		(typeof dialog.getAttribute === "function" ? dialog.getAttribute("data-sheet-initial") : null);
	if (initial !== "medium" && initial !== "large") return;
	applyDetentState(dialog, initial);
}

/**
 * Element-owned drag-to-dismiss and iOS-style detent expansion on the mobile bottom-sheet
 * grab handle (`.cycle-grab`, `.consent-grab`, or `.sheet-grab`).
 * Preserves native `requestClose()` / cancelable `cancel` veto so in-flight saving dialogs
 * and dirty-guarded forms are never silently abandoned when dragged.
 */
export function registerSheetDragDismiss(
	candidate: unknown,
	handleCandidate?: unknown,
): void {
	const dialog = candidate as HTMLDialogElement | null;
	const realm = dialog?.ownerDocument?.defaultView;
	// Minimal lifecycle stubs and SSR are intentionally supported without registration.
	if (
		!realm?.HTMLDialogElement ||
		!realm.PointerEvent ||
		!(dialog instanceof realm.HTMLDialogElement) ||
		registered.has(dialog)
	) {
		return;
	}
	const handle = (handleCandidate ?? findSheetHandle(dialog)) as HTMLElement | null;
	if (!handle || typeof handle.addEventListener !== "function") return;
	registered.add(dialog);

	let drag: {
		pointerId: number;
		startY: number;
		lastY: number;
		lastTime: number;
		deltaY: number;
		velocityY: number;
		startHeight: number;
		moved: boolean;
	} | null = null;
	let suppressNextClick = false;

	const isSheetActive = () => {
		if (typeof realm.matchMedia === "function") {
			return realm.matchMedia("(max-width: 760px)").matches;
		}
		if (typeof handle.getBoundingClientRect === "function") {
			const rect = handle.getBoundingClientRect();
			return rect.width > 0 && rect.height > 0;
		}
		return true;
	};

	const setDraggingFlag = (active: boolean) => {
		if (dialog.dataset) {
			if (active) dialog.dataset.dragging = "true";
			else delete dialog.dataset.dragging;
		} else if (active && typeof dialog.setAttribute === "function") {
			dialog.setAttribute("data-dragging", "true");
		} else if (!active && typeof dialog.removeAttribute === "function") {
			dialog.removeAttribute("data-dragging");
		}
	};

	/**
	 * Releasing the grabber removes `data-dragging`, which would restart the `[open]` entrance animation
	 * and slide the sheet in again (and away from a touch tap). `data-sheet-settled` is set once the
	 * entrance ended, or at the first grab, and stays until the dialog closes.
	 */
	const setSettledFlag = (active: boolean) => {
		if (dialog.dataset) {
			if (active) dialog.dataset.sheetSettled = "true";
			else delete dialog.dataset.sheetSettled;
		} else if (active && typeof dialog.setAttribute === "function") {
			dialog.setAttribute("data-sheet-settled", "true");
		} else if (!active && typeof dialog.removeAttribute === "function") {
			dialog.removeAttribute("data-sheet-settled");
		}
	};

	const clearVisual = () => {
		setDraggingFlag(false);
		if (dialog.style) {
			dialog.style.transform = "";
			dialog.style.transition = "";
			dialog.style.height = "";
			dialog.style.maxHeight = "";
		}
	};

	const releaseCapture = (pointerId: number) => {
		if (typeof handle.releasePointerCapture !== "function") return;
		try {
			handle.releasePointerCapture(pointerId);
		} catch {
			// Synthetic events or uncaptured pointers do not need release.
		}
	};

	const reset = () => {
		if (drag) releaseCapture(drag.pointerId);
		drag = null;
		clearVisual();
	};

	const requestDismiss = () => {
		if (typeof dialog.requestClose === "function") {
			dialog.requestClose();
			return;
		}
		const cancel = new realm.Event("cancel", { cancelable: true });
		if (dialog.dispatchEvent(cancel) && dialog.open) dialog.close();
	};

	if (readInitialDetent(dialog) === "medium") {
		applyDetentState(dialog, readCurrentDetent(dialog), handle);
	}

	handle.addEventListener("pointerdown", (event) => {
		if (!dialog.open || !isSheetActive() || !event.isPrimary || event.button !== 0) return;
		suppressNextClick = false;
		setSettledFlag(true);
		reset();
		const now = event.timeStamp || Date.now();
		const rect =
			typeof dialog.getBoundingClientRect === "function" ? dialog.getBoundingClientRect() : null;
		drag = {
			pointerId: event.pointerId,
			startY: event.clientY,
			lastY: event.clientY,
			lastTime: now,
			deltaY: 0,
			velocityY: 0,
			startHeight: rect && Number.isFinite(rect.height) ? rect.height : 0,
			moved: false,
		};
		if (typeof handle.setPointerCapture === "function") {
			try {
				handle.setPointerCapture(event.pointerId);
			} catch {
				// Ignore capture errors for synthetic pointer events.
			}
		}
		setDraggingFlag(true);
		if (dialog.style) dialog.style.transition = "none";
	});

	handle.addEventListener("pointermove", (event) => {
		if (!drag || event.pointerId !== drag.pointerId) return;
		if (!dialog.open) {
			reset();
			return;
		}
		const deltaY = event.clientY - drag.startY;
		if (Math.abs(deltaY) > 5) drag.moved = true;
		const now = event.timeStamp || Date.now();
		const dt = now - drag.lastTime;
		if (dt > 0) drag.velocityY = (event.clientY - drag.lastY) / dt;
		drag.lastY = event.clientY;
		drag.lastTime = now;
		drag.deltaY = deltaY;

		const initialDetent = readInitialDetent(dialog);
		const currentDetent = readCurrentDetent(dialog);

		if (dialog.style) {
			if (deltaY > 0) {
				dialog.style.height = "";
				dialog.style.maxHeight = "";
				dialog.style.transform = `translateY(${deltaY}px)`;
			} else if (deltaY < 0 && initialDetent === "medium" && currentDetent === "medium") {
				dialog.style.transform = "";
				if (drag.startHeight > 0) {
					const viewportHeight = realm.innerHeight || 844;
					const maxTarget = Math.round(viewportHeight * 0.92);
					const nextHeight = Math.min(maxTarget, Math.round(drag.startHeight + Math.abs(deltaY)));
					dialog.style.height = `${nextHeight}px`;
					dialog.style.maxHeight = `${nextHeight}px`;
				}
			} else {
				dialog.style.transform = "";
				dialog.style.height = "";
				dialog.style.maxHeight = "";
			}
		}
	});

	handle.addEventListener("pointerup", (event) => {
		if (!drag || event.pointerId !== drag.pointerId) return;
		const finalDeltaY = event.clientY - drag.startY;
		const now = event.timeStamp || Date.now();
		const dt = now - drag.lastTime;
		const finalVelocityY =
			event.clientY !== drag.lastY && dt > 0
				? (event.clientY - drag.lastY) / dt
				: drag.velocityY;
		const pointerId = drag.pointerId;
		const moved = drag.moved || Math.abs(finalDeltaY) > 5;
		drag = null;
		releaseCapture(pointerId);
		if (moved) suppressNextClick = true;

		const initialDetent = readInitialDetent(dialog);
		const currentDetent = readCurrentDetent(dialog);
		const action = resolveSheetDragRelease({
			deltaY: finalDeltaY,
			velocityY: finalVelocityY,
			currentDetent,
			initialDetent,
		});

		clearVisual();

		if (action === "expand") {
			applyDetentState(dialog, "large", handle);
		} else if (action === "collapse") {
			applyDetentState(dialog, "medium", handle);
		} else if (action === "dismiss") {
			requestDismiss();
		}
	});

	handle.addEventListener("click", (event) => {
		const isPointerClick = "detail" in event && Number((event as MouseEvent).detail) > 0;
		if (suppressNextClick && isPointerClick) {
			suppressNextClick = false;
			return;
		}
		suppressNextClick = false;
		if (!dialog.open || !isSheetActive()) return;
		if (readInitialDetent(dialog) !== "medium") return;
		const next: SheetDetent = readCurrentDetent(dialog) === "medium" ? "large" : "medium";
		applyDetentState(dialog, next, handle);
	});

	handle.addEventListener("pointercancel", reset);
	dialog.addEventListener("animationend", (event) => {
		if (event.target === dialog && (event as AnimationEvent).animationName === "motion-sheet-up") {
			setSettledFlag(true);
		}
	});
	dialog.addEventListener("cancel", (event) => {
		if (event.target === dialog) reset();
	});
	dialog.addEventListener("close", (event) => {
		if (event.target !== dialog) return;
		reset();
		setSettledFlag(false);
	});
}
