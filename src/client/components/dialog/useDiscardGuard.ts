import { useEffect, useState, type SyntheticEvent } from "react";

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

export interface DiscardGuardResult {
	confirmingDiscard: boolean;
	/** Native `<dialog onCancel>` handler (Esc, backdrop click, and mobile drag-down). */
	handleDialogCancel: (event: SyntheticEvent<HTMLDialogElement>) => void;
	/** Cancel / Close button handler inside the modal. */
	requestClose: () => void;
	/** "Seguir editando" action inside the discard prompt. */
	keepEditing: () => void;
	/** "Descartar" action inside the discard prompt. */
	confirmDiscard: () => void;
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

	const handleDialogCancel = (event: SyntheticEvent<HTMLDialogElement>) => {
		const decision = decideModalDismiss({
			isBusy,
			isDirty,
			isConfirmingDiscard: confirmingDiscard,
		});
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

	const requestClose = () => {
		const decision = decideModalDismiss({
			isBusy,
			isDirty,
			isConfirmingDiscard: confirmingDiscard,
		});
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

	return {
		confirmingDiscard,
		handleDialogCancel,
		requestClose,
		keepEditing,
		confirmDiscard,
	};
}
