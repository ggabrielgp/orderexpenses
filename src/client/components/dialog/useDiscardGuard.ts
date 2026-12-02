import { useEffect, useState } from "react";

export type ModalDismissDecision = "block" | "prompt" | "continue" | "close";

/**
 * Pure dismissal policy shared across all form modals:
 * - In-flight saves/mutations always block dismissal without prompting.
 * - While the discard prompt is open, Escape/backdrop safely returns to editing.
 * - Unsaved user edits ask for confirmation before discarding.
 * - Clean forms close immediately.
 */
export function decideModalDismiss({
	isBusy,
	isDirty,
	isConfirmingDiscard,
}: {
	isBusy: boolean;
	isDirty: boolean;
	isConfirmingDiscard: boolean;
}): ModalDismissDecision {
	if (isBusy) return "block";
	if (isConfirmingDiscard) return "continue";
	if (isDirty) return "prompt";
	return "close";
}

export interface UseDiscardGuardOptions {
	isOpen: boolean;
	isBusy: boolean;
	isDirty: boolean;
	onDiscard: () => void;
}

/** Native dialog surface the close recovery needs; `HTMLDialogElement` satisfies it structurally. */
interface GuardedDialog {
	open: boolean;
	showModal: () => void;
	querySelector: (selector: string) => { focus: (options?: FocusOptions) => void } | null;
}

/** Event surface the guard reads; React's `SyntheticEvent<HTMLDialogElement>` satisfies it structurally. */
interface GuardedDialogEvent {
	target: unknown;
	currentTarget: GuardedDialog;
	cancelable?: boolean;
	preventDefault: () => void;
}

export interface DiscardGuardHandlers {
	/**
	 * Native `<dialog onCancel>` handler (Esc, backdrop click, and mobile drag-down). It only vetoes
	 * cancelable events of its own dialog: Chromium makes a second consecutive Esc non-cancelable, and
	 * that case is recovered by `handleDialogClose`.
	 */
	handleDialogCancel: (event: GuardedDialogEvent) => void;
	/**
	 * Native `<dialog onClose>` handler. The owner's `closeOwner` only runs when closing is allowed;
	 * when the element already closed while dismissal is blocked or needs confirmation (a `cancel` that
	 * could not be vetoed), the dialog is shown again with its draft and the prompt.
	 */
	handleDialogClose: (event: GuardedDialogEvent, closeOwner: () => void) => void;
	/** Cancel / Close button handler inside the modal. */
	requestClose: () => void;
	/** "Seguir editando" action inside the discard prompt. */
	keepEditing: () => void;
	/** "Descartar" action inside the discard prompt. */
	confirmDiscard: () => void;
}

export interface DiscardGuardResult extends DiscardGuardHandlers {
	confirmingDiscard: boolean;
}

/** Handlers for one render's guard state; kept free of React so the dismissal flows are testable. */
export function createDiscardGuardHandlers({
	isBusy,
	isDirty,
	isConfirmingDiscard,
	onDiscard,
	setConfirmingDiscard,
}: {
	isBusy: boolean;
	isDirty: boolean;
	isConfirmingDiscard: boolean;
	onDiscard: () => void;
	setConfirmingDiscard: (value: boolean) => void;
}): DiscardGuardHandlers {
	const decide = () => decideModalDismiss({ isBusy, isDirty, isConfirmingDiscard });

	const handleDialogCancel = (event: GuardedDialogEvent) => {
		// `cancel` and `close` of a nested dialog bubble through React into this dialog's handlers.
		if (event.target !== event.currentTarget) return;
		// A non-cancelable `cancel` cannot be vetoed: the element closes and `handleDialogClose` recovers.
		if (event.cancelable === false) return;
		const decision = decide();
		if (decision === "block") {
			event.preventDefault();
			return;
		}
		if (decision === "prompt") {
			event.preventDefault();
			setConfirmingDiscard(true);
			return;
		}
		if (decision === "continue") {
			event.preventDefault();
			setConfirmingDiscard(false);
		}
	};

	const handleDialogClose = (event: GuardedDialogEvent, closeOwner: () => void) => {
		if (event.target !== event.currentTarget) return;
		const decision = decide();
		if (decision === "close") {
			closeOwner();
			return;
		}
		const dialog = event.currentTarget;
		if (!dialog.open) dialog.showModal();
		if (decision === "block") return;
		// The prompt may already be showing (Esc twice): state does not change, so focus is moved here.
		if (decision === "continue") dialog.querySelector(".sheet-discard-keep")?.focus({ preventScroll: true });
		setConfirmingDiscard(true);
	};

	const requestClose = () => {
		const decision = decide();
		if (decision === "block") return;
		if (decision === "prompt") {
			setConfirmingDiscard(true);
			return;
		}
		if (decision === "continue") {
			setConfirmingDiscard(false);
			return;
		}
		onDiscard();
	};

	const keepEditing = () => setConfirmingDiscard(false);

	const confirmDiscard = () => {
		setConfirmingDiscard(false);
		onDiscard();
	};

	return { handleDialogCancel, handleDialogClose, requestClose, keepEditing, confirmDiscard };
}

/**
 * Protects form modals from losing typed user input on backdrop click, drag-down, Esc or Cancel.
 */
export function useDiscardGuard({
	isOpen,
	isBusy,
	isDirty,
	onDiscard,
}: UseDiscardGuardOptions): DiscardGuardResult {
	const [confirmingDiscard, setConfirmingDiscard] = useState(false);

	useEffect(() => {
		if (!isOpen || !isDirty || isBusy) setConfirmingDiscard(false);
	}, [isOpen, isDirty, isBusy]);

	return {
		confirmingDiscard,
		...createDiscardGuardHandlers({
			isBusy,
			isDirty,
			isConfirmingDiscard: confirmingDiscard,
			onDiscard,
			setConfirmingDiscard,
		}),
	};
}
