import { useEffect, useId, useRef } from "react";

export interface DiscardChangesPromptProps {
	isOpen: boolean;
	onKeepEditing: () => void;
	onDiscard: () => void;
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

	useEffect(() => {
		if (isOpen) keepRef.current?.focus({ preventScroll: true });
	}, [isOpen]);

	if (!isOpen) return null;

	return (
		<div
			className="sheet-discard-overlay"
			role="alertdialog"
			aria-modal="true"
			aria-labelledby={titleId}
			aria-describedby={bodyId}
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
