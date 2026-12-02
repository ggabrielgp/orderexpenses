import { useEffect, useId, useRef, type KeyboardEvent } from "react";

export interface DiscardChangesPromptProps {
	isOpen: boolean;
	onKeepEditing: () => void;
	onDiscard: () => void;
}

/**
 * Where Tab/Shift+Tab must be sent to stay inside the two prompt buttons, or `null` when the browser's
 * own move already lands on the other button.
 */
export function resolvePromptTabTarget<T>({
	shiftKey,
	active,
	first,
	last,
}: {
	shiftKey: boolean;
	active: unknown;
	first: T;
	last: T;
}): T | null {
	if (active === first || active === last) {
		if (shiftKey) return active === first ? last : null;
		return active === last ? first : null;
	}
	return shiftKey ? last : first;
}

type FocusCandidate = { isConnected: boolean; ownerDocument: { body: unknown } };

/** The element that takes focus back when the prompt closes: the one focused before it, else the dialog title. */
export function resolvePromptFocusRestore<T>({
	previous,
	fallback,
}: {
	previous: FocusCandidate | null;
	fallback: T | null;
}): FocusCandidate | T | null {
	if (previous && previous.isConnected && previous !== previous.ownerDocument.body) return previous;
	return fallback;
}

/**
 * In-dialog unsaved changes confirmation ("Descartar" / "Seguir editando").
 * Lives inside the open `<dialog>` so top-layer focus trapping and mobile sheet stacking stay intact.
 */
export function DiscardChangesPrompt({
	isOpen,
	onKeepEditing,
	onDiscard,
}: DiscardChangesPromptProps) {
	const titleId = useId();
	const bodyId = useId();
	const keepRef = useRef<HTMLButtonElement | null>(null);

	const discardRef = useRef<HTMLButtonElement | null>(null);

	// The prompt takes focus when it opens and gives it back when it closes while the dialog stays
	// open (Seguir editando, Esc); when the dialog itself closes, the browser restores focus.
	useEffect(() => {
		const keep = keepRef.current;
		if (!isOpen || !keep) return;
		const dialog = keep.closest("dialog");
		const previous = keep.ownerDocument.activeElement as HTMLElement | null;
		keep.focus({ preventScroll: true });
		return () => {
			if (!dialog?.open || dialog.inert) return;
			const labelledBy = dialog.getAttribute("aria-labelledby");
			const title = labelledBy ? dialog.ownerDocument.getElementById(labelledBy) : null;
			const target = resolvePromptFocusRestore({ previous, fallback: title }) as HTMLElement | null;
			if (!target) return;
			if (target === title && !title?.hasAttribute("tabindex")) title?.setAttribute("tabindex", "-1");
			target.focus({ preventScroll: true });
		};
	}, [isOpen]);

	const trapTab = (keyEvent: KeyboardEvent<HTMLDivElement>) => {
		if (keyEvent.key !== "Tab" || !keepRef.current || !discardRef.current) return;
		const target = resolvePromptTabTarget({
			shiftKey: keyEvent.shiftKey,
			active: keepRef.current.ownerDocument.activeElement,
			first: keepRef.current,
			last: discardRef.current,
		});
		if (!target) return;
		keyEvent.preventDefault();
		target.focus();
	};

	if (!isOpen) return null;

	return (
		<div
			className="sheet-discard-overlay"
			role="alertdialog"
			aria-modal="true"
			aria-labelledby={titleId}
			aria-describedby={bodyId}
			onKeyDown={trapTab}
		>
			<div className="sheet-discard-card">
				<h3 id={titleId} className="sheet-discard-title">
					¿Descartar cambios sin guardar?
				</h3>
				<p id={bodyId} className="sheet-discard-copy">
					Si sales ahora, perderás lo que escribiste.
				</p>
				<div className="sheet-discard-actions">
					<button
						ref={keepRef}
						type="button"
						className="sheet-discard-btn sheet-discard-keep"
						onClick={onKeepEditing}
					>
						Seguir editando
					</button>
					<button
						ref={discardRef}
						type="button"
						className="sheet-discard-btn sheet-discard-confirm"
						onClick={onDiscard}
					>
						Descartar
					</button>
				</div>
			</div>
		</div>
	);
}
