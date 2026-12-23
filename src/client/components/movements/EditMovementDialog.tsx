import { useEffect, useRef, useState, type FormEvent } from "react";
import { getCategories } from "../../api/client";
import { DiscardChangesPrompt } from "../dialog/DiscardChangesPrompt";
import { registerSheetDragDismiss } from "../dialog/sheetDragDismiss";
import { useDiscardGuard } from "../dialog/useDiscardGuard";
import { useRetainedWhileClosing } from "../feedback/motion";
import "../financial-cycle/cycle-setup.css";
import "./expense-sheet.css";
import type {
	FinancialPeriod,
	MovementUpdateTarget,
	ActivityMovementKind,
	UpdateTransactionRequest,
} from "../../api/types";
// @ts-expect-error The shared JavaScript review-period contract has no TypeScript declaration.
import { ReviewPeriod } from "../../../shared/review-period.js";
import {
	acquireInFlightLock,
	createCategoryCatalogState,
	getCategoryCatalogNames,
	getCategoryCatalogOptions,
	reduceCategoryCatalog,
	releaseInFlightLock,
	resolveCategoryForSubmission,
	syncNativeModalDialog,
	type CategoryCatalogState,
} from "./CreateManualExpenseDialog";
import {
	createMovementEditDraft,
	createMovementUpdatePayload,
	formatPeriodLabel,
	getMovementUpdateTarget,
	isMovementNotFoundError,
	type EditableRecognizedExpenseMovement,
	type MovementEditDraft,
} from "./manualExpense";
import type { UpsertCounterpartyRuleRequest } from "../../api/types";
import { getAlwaysUseLabel, type RecategorizeUndo, type RuleOutcome } from "./recategorizeRule";

/**
 * Edit flow for a recognized expense.
 *
 * The decisions live in pure functions on purpose: this repository's test harness has no DOM, so
 * the invariants that keep the flow truthful (one in-flight PATCH, entered values preserved on
 * failure, a Gmail date that is never offered, a movement the server cannot locate that is never
 * retried, and a successful PATCH whose refresh failed never reported as a failed save) must be
 * provable without rendering the component.
 *
 * It reuses the C1 conventions instead of defining a second set: the synchronous in-flight lock,
 * the native-modal sync, and the category catalog state/options/name resolution all come from
 * `CreateManualExpenseDialog`. The payload, target and draft rules come from unit A.
 */

export type MovementEditPhase = "idle" | "invalid" | "saving" | "failed" | "notFound" | "saved";

export type MovementEditState = {
	phase: MovementEditPhase;
	draft: MovementEditDraft;
	/** Truthful message for the current phase; null while no problem is known. */
	errorMessage: string | null;
	/** True when the PATCH succeeded but the follow-up cycle-first reload failed. */
	reloadFailed: boolean;
};

export type MovementEditEvent =
	| { type: "open"; draft: MovementEditDraft }
	| { type: "change"; patch: Partial<MovementEditDraft> }
	| { type: "invalid"; message: string }
	| { type: "submitted" }
	| { type: "failed"; message: string }
	| { type: "notFound"; message: string }
	| { type: "succeeded"; reloadFailed: boolean };

const MOVEMENT_EDIT_INVALID_MESSAGE =
	"Revisa los datos: necesitamos un monto mayor que cero, un tipo válido y una categoría existente.";
/**
 * The out-of-period `RangeError` is the authorized product rule shared with creation, so its copy
 * names the accepted range through the single shared period label instead of blaming the save.
 */
function getMovementEditPeriodMessage(period: FinancialPeriod) {
	return `La fecha debe estar dentro del ciclo seleccionado (${formatPeriodLabel(period)}). Un movimiento fuera del ciclo no aparecería en el resumen, así que no se guarda.`;
}
const MOVEMENT_EDIT_FAILURE_MESSAGE =
	"No se pudo guardar el cambio. Los datos ingresados se mantienen para que puedas reintentar.";
const MOVEMENT_EDIT_NOT_FOUND_MESSAGE =
	"No se encontró el movimiento, así que no se pudo guardar el cambio. Puede que ya se haya eliminado u ocultado en otro lugar, o que una edición anterior haya cambiado su fecha. Actualiza la página para ver el estado real.";
const MOVEMENT_EDIT_DATE_LOCK_MESSAGE =
	"La fecha de un movimiento importado desde Gmail no se puede cambiar, pero puedes editar todo lo demás.";

export function createMovementEditState(draft: MovementEditDraft): MovementEditState {
	return { phase: "idle", draft, errorMessage: null, reloadFailed: false };
}

/** The only phases that may start a request: not in flight, not already saved, not unreachable. */
function isMovementEditSubmittable(phase: MovementEditPhase) {
	return phase === "idle" || phase === "invalid" || phase === "failed";
}

export function canSubmitMovementEdit(state: MovementEditState): boolean {
	return isMovementEditSubmittable(state.phase);
}

/**
 * True while dismissing the dialog is truthful. Closing while the PATCH is in flight would hide
 * the outcome of a write that is already on its way.
 */
export function canDismissMovementEdit(state: MovementEditState): boolean {
	return state.phase !== "saving";
}

function normalizeMovementEditMessage(message: unknown, fallback: string) {
	return typeof message === "string" && message.trim() ? message.trim() : fallback;
}

/**
 * Pure reducer for the edit lifecycle. Events that cannot legally apply return the identical
 * state, so `reduceMovementEdit(state, event) === state` proves nothing happened.
 */
export function reduceMovementEdit(
	state: MovementEditState,
	event: MovementEditEvent,
): MovementEditState {
	switch (event.type) {
		case "open":
			return createMovementEditState(event.draft);
		case "change":
			// The values on screen must be the values that were sent, so the draft is frozen
			// while the request is in flight and after it succeeded.
			if (!isMovementEditSubmittable(state.phase)) return state;
			return { ...state, draft: { ...state.draft, ...event.patch } };
		case "invalid":
			return {
				...state,
				phase: "invalid",
				errorMessage: normalizeMovementEditMessage(event.message, MOVEMENT_EDIT_INVALID_MESSAGE),
				reloadFailed: false,
			};
		case "submitted":
			// The single in-flight lock at state level: a duplicate submit lands on a phase that
			// may not start a request, so exactly one PATCH is sent.
			if (!isMovementEditSubmittable(state.phase)) return state;
			return { ...state, phase: "saving", errorMessage: null, reloadFailed: false };
		case "failed":
			// Only the request that was in flight can fail, and it never touches the draft.
			if (state.phase !== "saving") return state;
			return {
				...state,
				phase: "failed",
				errorMessage: normalizeMovementEditMessage(event.message, MOVEMENT_EDIT_FAILURE_MESSAGE),
				reloadFailed: false,
			};
		case "notFound":
			// `notFound` is terminal. A 404 means the server could not locate the movement at all, so
			// the identical PATCH can only 404 again; re-arming it would be an automatic retry of a
			// request that cannot succeed.
			if (state.phase !== "saving") return state;
			return {
				...state,
				phase: "notFound",
				errorMessage: normalizeMovementEditMessage(event.message, MOVEMENT_EDIT_NOT_FOUND_MESSAGE),
				reloadFailed: false,
			};
		case "succeeded":
			// A failed follow-up reload is still a success, and `saved` is terminal: it can never
			// send the PATCH again because of a refresh that did not work.
			if (state.phase !== "saving") return state;
			return {
				...state,
				phase: "saved",
				errorMessage: null,
				reloadFailed: event.reloadFailed === true,
			};
	}
}

/** The date is only editable for a manual movement; `updateTransaction` refuses a Gmail change. */
export function isMovementDateEditable(target: MovementUpdateTarget | null): boolean {
	return target !== null && target.isManual === true;
}

/** Explains the locked date instead of letting the user edit a value the server will reject. */
export function getMovementDateLockMessage(): string {
	return MOVEMENT_EDIT_DATE_LOCK_MESSAGE;
}

export function getMovementNotFoundMessage(): string {
	return MOVEMENT_EDIT_NOT_FOUND_MESSAGE;
}

/**
 * Maps a rejection to Spanish copy.
 *
 * The out-of-period `RangeError` is the authorized product rule shared with creation: it explains
 * that an out-of-period movement would not appear in the summary instead of blaming the save, and
 * it names the accepted range.
 */
export function getMovementEditErrorMessage(
	error: unknown,
	period: FinancialPeriod,
): string {
	if (error instanceof RangeError) return getMovementEditPeriodMessage(period);
	if (error instanceof TypeError) return MOVEMENT_EDIT_INVALID_MESSAGE;
	return MOVEMENT_EDIT_FAILURE_MESSAGE;
}

export type MovementEditSubmitOutcome =
	| {
			status: "saved";
			reloadFailed: boolean;
			/** Present only when an "always use" rule was requested with the save. */
			ruleOutcome?: Exclude<RuleOutcome, "none">;
			/** Rule state before the save; null when the rule was not saved. */
			previousRule?: UpsertCounterpartyRuleRequest | null;
	  }
	| { status: "notFound" }
	| { status: "failed"; message: string };

/** Optional "always use" rule saved in the same step as the PATCH (S7). */
export interface MovementEditSubmitOptions {
	alwaysUse?: { counterparty: string; category: string };
}

export type MovementEditSubmitter = (
	target: MovementUpdateTarget,
	payload: UpdateTransactionRequest,
	options?: MovementEditSubmitOptions,
) => Promise<MovementEditSubmitOutcome>;

export interface MovementEditSubmitterDeps {
	/** Selected financial period; the out-of-period copy names its accepted range. */
	period: FinancialPeriod;
	/** PATCHes the movement; rejects when the server refuses it. */
	updateMovement: (
		target: MovementUpdateTarget,
		payload: UpdateTransactionRequest,
	) => Promise<void>;
	/** Re-runs the cycle-first dashboard load. Resolves `false` when the reload failed. */
	reload: () => Promise<boolean>;
	/** Stores an "always use" rule and returns the previous rule state; rejects when it fails. */
	saveRule?: (input: { counterparty: string; category: string }) => Promise<UpsertCounterpartyRuleRequest>;
}

/**
 * Creates the submit callback the dialog awaits.
 *
 * A requested rule is saved after the PATCH succeeds and before the reload, so the refreshed list
 * already reflects it. A failed rule never turns the saved movement into a failed save.
 *
 * A rejected PATCH is classified: a 404 becomes a terminal `notFound` so the dialog can state the
 * real situation without retrying, and anything else is a retryable failure. A successful PATCH
 * always resolves with the reload outcome, so a refresh that failed (or threw) says the visible
 * list may be stale and never re-sends the successful PATCH.
 */
export function createMovementEditSubmitter({
	period,
	updateMovement,
	reload,
	saveRule,
}: MovementEditSubmitterDeps): MovementEditSubmitter {
	return async (target, payload, options) => {
		try {
			await updateMovement(target, payload);
		} catch (error) {
			if (isMovementNotFoundError(error)) return { status: "notFound" };
			return { status: "failed", message: getMovementEditErrorMessage(error, period) };
		}
		let rule: { ruleOutcome: "saved" | "failed"; previousRule: UpsertCounterpartyRuleRequest | null } | null = null;
		if (options?.alwaysUse && saveRule) {
			try {
				rule = { ruleOutcome: "saved", previousRule: await saveRule(options.alwaysUse) };
			} catch {
				rule = { ruleOutcome: "failed", previousRule: null };
			}
		}
		let reloadFailed: boolean;
		try {
			reloadFailed = (await reload()) === false;
		} catch {
			reloadFailed = true;
		}
		return rule ? { status: "saved", reloadFailed, ...rule } : { status: "saved", reloadFailed };
	};
}

export type MovementEditNotice = {
	message: string;
	tone: "success" | "warning";
};

/**
 * Copy for the outcome shown after the dialog closes. A saved movement whose refresh failed is
 * reported as a stale list, never as a failed save.
 */
export function getMovementEditNotice(reloadFailed: boolean): MovementEditNotice {
	if (reloadFailed) {
		return {
			message:
				"El movimiento se guardó correctamente, pero la lista no se pudo actualizar y puede estar desactualizada. Actualiza la página para ver el estado real.",
			tone: "warning",
		};
	}
	return { message: "El movimiento se guardó correctamente.", tone: "success" };
}

const MOVEMENT_EDIT_KIND_OPTIONS: { value: ActivityMovementKind; label: string }[] = [
	{ value: "purchase", label: "Compra" },
	{ value: "transfer", label: "Transferencia" },
	{ value: "payment", label: "Pago" },
	{ value: "self_transfer", label: "Traspaso propio" },
];

/**
 * Kind labels for the edit form. Recognized kinds and self-transfers are offered so a
 * "Traspaso propio" can be reclassified, and a regular expense can be marked as one.
 * `income`/`unknown` stay out: they are not activity-list rows. Direction is not a control,
 * the same as creation.
 */
export function getMovementEditKindOptions() {
	return MOVEMENT_EDIT_KIND_OPTIONS.map((option) => ({ ...option }));
}

/** Valid draft for a not-yet-mounted dialog; never rendered because the component returns null. */
const EMPTY_MOVEMENT_EDIT_DRAFT: MovementEditDraft = {
	occurredAt: "",
	amount: "",
	kind: "purchase",
	direction: "outflow",
	category: "",
	counterparty: "",
	description: "",
};

export interface EditMovementDialogProps {
	/** The parent owns visibility; the dialog only opens or closes the native element. */
	isOpen: boolean;
	/** Movement being edited; `null` renders nothing. */
	movement: EditableRecognizedExpenseMovement | null;
	/** Selected financial period; a manual date must stay inside it. */
	period: FinancialPeriod;
	/** Dismissal intent. It never re-sends the PATCH. */
	onClose: () => void;
	/** Performs the PATCH and the follow-up reload; it never rejects for a reload failure. */
	submitEdit: MovementEditSubmitter;
	/**
	 * Called after a successful save so the parent can report the outcome and close. A changed
	 * category also carries what undo needs to restore it (and the previous rule state).
	 */
	onSaved: (reloadFailed: boolean, recategorized?: MovementRecategorized) => void;
}

/** A saved category change, with everything the dashboard notice needs to offer "Deshacer". */
export interface MovementRecategorized {
	undo: RecategorizeUndo;
	ruleOutcome: RuleOutcome;
	counterparty: string;
	category: string;
}

export function EditMovementDialog({
	isOpen,
	movement: openMovement,
	period,
	onClose,
	submitEdit,
	onSaved,
}: EditMovementDialogProps) {
	const dialogRef = useRef<HTMLDialogElement | null>(null);
	const titleRef = useRef<HTMLHeadingElement | null>(null);
	const saveLock = useRef(false);
	// The parent closes this dialog by passing `null`; the last movement stays rendered while the CSS
	// exit (300ms sheet / 150ms desktop, immediate under reduced motion) plays, then it is released.
	// `isOpen` and the lifecycle effects below keep reading the live props.
	const shown = useRetainedWhileClosing(openMovement);
	const movement = shown.value;
	const [edit, setEdit] = useState<MovementEditState>(() =>
		createMovementEditState(
			openMovement ? createMovementEditDraft(openMovement) : EMPTY_MOVEMENT_EDIT_DRAFT,
		),
	);
	const [catalog, setCatalog] = useState<CategoryCatalogState>(createCategoryCatalogState);
	const [catalogRetryToken, setCatalogRetryToken] = useState(0);
	const [alwaysUse, setAlwaysUse] = useState(false);
	const reviewPeriod = ReviewPeriod.create(period);
	const minDateTime = `${reviewPeriod.startDate}T00:00`;
	const maxDateTime = `${reviewPeriod.visibleEndDate}T23:59`;
	const movementId = movement?.id ?? null;
	const movementOccurredAt = movement?.occurredAt ?? null;
	// The unit A target helper owns the identity rule, so the dialog cannot build a PATCH the
	// API layer would refuse: a missing id or an unparseable date yields no editable target.
	const target = movement
		? getMovementUpdateTarget({
				id: movement.id ?? undefined,
				occurredAt: movement.occurredAt,
				isManual: movement.isManual,
			})
		: null;
	const isDateEditable = isMovementDateEditable(target);

	// showModal() focuses the first field, which on a phone raises the keyboard over the sheet
	// before anything can be read. Opening moves focus to the title instead: screen readers still
	// start at the dialog's name and the keyboard only appears when a field is tapped.
	useEffect(() => {
		const wasOpen = dialogRef.current?.open === true;
		syncNativeModalDialog(dialogRef.current, isOpen);
		if (isOpen && !wasOpen) titleRef.current?.focus({ preventScroll: true });
		registerSheetDragDismiss(dialogRef.current);
	}, [isOpen, movementId]);

	// Reopening starts a brand new edit: no stale error, outcome or lock may leak into it.
	useEffect(() => {
		if (!isOpen || !movement) return;
		releaseInFlightLock(saveLock);
		setAlwaysUse(false);
		setEdit(createMovementEditState(createMovementEditDraft(movement)));
		// `movementId`/`movementOccurredAt` identify the record; the object identity may change
		// on every parent render.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [isOpen, movementId, movementOccurredAt]);

	// The catalog is only requested while the dialog is open, so a dashboard that cannot edit a
	// movement never asks for it.
	useEffect(() => {
		if (!isOpen || !movementId) return;
		const controller = new AbortController();
		setCatalog((current) => reduceCategoryCatalog(current, { type: "loadStarted" }));
		getCategories(controller.signal)
			.then((categories) => {
				if (controller.signal.aborted) return;
				setCatalog((current) =>
					reduceCategoryCatalog(current, { type: "loaded", categories }),
				);
			})
			.catch(() => {
				if (!controller.signal.aborted)
					setCatalog((current) => reduceCategoryCatalog(current, { type: "loadFailed" }));
			});
		return () => controller.abort();
	}, [isOpen, movementId, catalogRetryToken]);

	const initialDraft = movement ? createMovementEditDraft(movement) : null;
	const isDirty =
		initialDraft !== null &&
		edit.phase !== "notFound" &&
		(edit.draft.amount !== initialDraft.amount ||
			edit.draft.occurredAt !== initialDraft.occurredAt ||
			edit.draft.kind !== initialDraft.kind ||
			edit.draft.category !== initialDraft.category ||
			edit.draft.counterparty !== initialDraft.counterparty ||
			edit.draft.description !== initialDraft.description ||
			alwaysUse);

	const discardGuard = useDiscardGuard({
		isOpen,
		isBusy: !canDismissMovementEdit(edit),
		isDirty,
		onDiscard: onClose,
	});

	if (!movement || !target) return null;

	const { phase, draft, errorMessage } = edit;
	const isSaving = phase === "saving";
	const isNotFound = phase === "notFound";
	const isSubmitOpen = canSubmitMovementEdit(edit);
	const categoryNames = getCategoryCatalogNames(catalog);
	const categoryOptions = getCategoryCatalogOptions(catalog);
	// The C1 resolver keeps a failed catalog from blocking the save: nothing can be proven to
	// exist before a successful load, so an unloaded catalog saves without a category instead of
	// rejecting a save the user cannot repair.
	const categoryValue = resolveCategoryForSubmission(catalog, draft.category);
	const isCatalogReady = catalog.phase === "ready";
	const originalCategory = movement.category ?? null;
	const alwaysUseLabel = getAlwaysUseLabel({
		originalCategory,
		category: categoryValue,
		counterparty: draft.counterparty,
	});

	const updateDraft = (patch: Partial<MovementEditDraft>) =>
		setEdit((current) => reduceMovementEdit(current, { type: "change", patch }));

	const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (!isSubmitOpen) return;

		let payload: UpdateTransactionRequest;
		try {
			payload = createMovementUpdatePayload(
				{ ...draft, category: categoryValue },
				target,
				period,
				categoryNames,
			);
		} catch (error) {
			// Nothing was sent, so this is an invalid draft rather than a failed save, and every
			// entered value stays for correction.
			setEdit((current) =>
				reduceMovementEdit(current, {
					type: "invalid",
					message: getMovementEditErrorMessage(error, period),
				}),
			);
			return;
		}

		if (!acquireInFlightLock(saveLock)) return;
		setEdit((current) => reduceMovementEdit(current, { type: "submitted" }));
		try {
			const savedCategory = typeof payload.category === "string" ? payload.category : null;
			const categoryChanged = (savedCategory ?? "") !== (originalCategory ?? "");
			const wantsRule = alwaysUse && alwaysUseLabel !== null && savedCategory !== null;
			const outcome = await submitEdit(
				target,
				payload,
				wantsRule ? { alwaysUse: { counterparty: draft.counterparty, category: savedCategory } } : undefined,
			);
			if (outcome.status === "saved") {
				setEdit((current) =>
					reduceMovementEdit(current, {
						type: "succeeded",
						reloadFailed: outcome.reloadFailed,
					}),
				);
				// The parent reports the outcome on the dashboard and closes the dialog.
				onSaved(
					outcome.reloadFailed,
					categoryChanged
						? {
								undo: {
									target,
									payload,
									previousCategory: originalCategory,
									previousRule: outcome.previousRule ?? null,
								},
								ruleOutcome: outcome.ruleOutcome ?? "none",
								counterparty: draft.counterparty,
								category: savedCategory ?? "",
							}
						: undefined,
				);
				return;
			}
			if (outcome.status === "notFound") {
				setEdit((current) =>
					reduceMovementEdit(current, {
						type: "notFound",
						message: getMovementNotFoundMessage(),
					}),
				);
				return;
			}
			releaseInFlightLock(saveLock);
			setEdit((current) =>
				reduceMovementEdit(current, { type: "failed", message: outcome.message }),
			);
		} catch (error) {
			releaseInFlightLock(saveLock);
			setEdit((current) =>
				reduceMovementEdit(current, {
					type: "failed",
					message: getMovementEditErrorMessage(error, period),
				}),
			);
		}
	};

	const retryCategoryCatalog = () => setCatalogRetryToken((token) => token + 1);

	return (
		<dialog
			ref={dialogRef}
			className="react-edit-movement-dialog cycle-dialog"
			data-sheet-initial="large"
			data-sheet-detent="large"
			aria-labelledby="react-edit-movement-title"
			inert={!isOpen}
			onCancel={discardGuard.handleDialogCancel}
			onClose={isOpen ? (event) => discardGuard.handleDialogClose(event, onClose) : undefined}
			onTransitionEnd={shown.onTransitionEnd}
		>
			<form className="react-edit-movement-form cycle-form" onSubmit={handleSubmit} aria-busy={isSaving}>
				<div className="cycle-body">
				<div className="cycle-grab" aria-hidden="true" />
				<h2 id="react-edit-movement-title" className="cycle-title" ref={titleRef} tabIndex={-1}>Editar movimiento</h2>
				<div className="react-edit-movement-fields">
					<label className="react-edit-movement-full" htmlFor="edit-movement-occurred-at">
						<span>Fecha y hora</span>
						<input
							id="edit-movement-occurred-at"
							name="occurredAt"
							type="datetime-local"
							value={draft.occurredAt}
							min={minDateTime}
							max={maxDateTime}
							onChange={(event) => updateDraft({ occurredAt: event.target.value })}
							disabled={!isDateEditable || isSaving}
							readOnly={!isDateEditable}
							aria-describedby="edit-movement-date-help"
							required
						/>
						<small
							id="edit-movement-date-help"
							className={isDateEditable ? undefined : "react-edit-movement-date-locked"}
						>
							{isDateEditable
								? "La fecha y hora del movimiento."
								: getMovementDateLockMessage()}
						</small>
					</label>
					<label className="react-edit-movement-full react-edit-movement-amount" htmlFor="edit-movement-amount">
						<span>Monto CLP</span>
						<span className="cycle-money">
						<span className="cycle-money-unit cycle-money-prefix" aria-hidden="true">$</span>
						<input
							id="edit-movement-amount"
							name="amount"
							type="text"
							inputMode="numeric"
							value={draft.amount}
							placeholder="12500"
							onChange={(event) => updateDraft({ amount: event.target.value })}
							disabled={isSaving}
							required
						/>
						<span className="cycle-money-unit cycle-money-suffix" aria-hidden="true">CLP</span>
						</span>
					</label>
					<label htmlFor="edit-movement-kind">
						<span>Tipo</span>
						<select
							id="edit-movement-kind"
							name="kind"
							value={draft.kind}
							onChange={(event) =>
								updateDraft({ kind: event.target.value as ActivityMovementKind })
							}
							disabled={isSaving}
							required
						>
							{getMovementEditKindOptions().map((option) => (
								<option key={option.value} value={option.value}>
									{option.label}
								</option>
							))}
						</select>
					</label>
					<label htmlFor="edit-movement-counterparty">
						<span>Comercio o persona</span>
						<input
							id="edit-movement-counterparty"
							name="counterparty"
							type="text"
							value={draft.counterparty}
							placeholder="Supermercado, persona o comercio"
							onChange={(event) => updateDraft({ counterparty: event.target.value })}
							disabled={isSaving}
						/>
					</label>
					<label htmlFor="edit-movement-description">
						<span>Descripción</span>
						<input
							id="edit-movement-description"
							name="description"
							type="text"
							value={draft.description}
							placeholder="Detalle breve"
							onChange={(event) => updateDraft({ description: event.target.value })}
							disabled={isSaving}
						/>
					</label>
					<label className="react-edit-movement-full" htmlFor="edit-movement-category">
						<span>Categoría</span>
						<select
							id="edit-movement-category"
							name="category"
							value={categoryValue}
							onChange={(event) => updateDraft({ category: event.target.value })}
							disabled={!isCatalogReady || isSaving}
						>
							{categoryOptions.map((option) => (
								<option key={option.value} value={option.value} disabled={option.disabled}>
									{option.label}
								</option>
							))}
						</select>
						<small>Elige una de tus categorías o déjalo sin categoría.</small>
					</label>
					{alwaysUseLabel !== null && (
						<label className="react-edit-movement-full react-edit-movement-always" htmlFor="edit-movement-always-use">
							<input
								id="edit-movement-always-use"
								type="checkbox"
								checked={alwaysUse}
								onChange={(event) => setAlwaysUse(event.target.checked)}
								disabled={isSaving}
							/>
							<span>{alwaysUseLabel}</span>
							<small>Los próximos movimientos de este comercio irán a esta categoría.</small>
						</label>
					)}
					{catalog.phase === "failed" ? (
						<>
							<p className="react-edit-movement-catalog-error" role="status">
								{catalog.errorMessage}
							</p>
							<button
								type="button"
								className="secondary react-edit-movement-catalog-retry"
								onClick={retryCategoryCatalog}
								disabled={isSaving}
							>
								Reintentar categorías
							</button>
						</>
					) : (
						<p className={isCatalogReady ? "react-edit-movement-catalog cycle-sr" : "react-edit-movement-catalog"} role="status" aria-live="polite">
							{isCatalogReady ? "Categorías disponibles." : "Cargando categorías..."}
						</p>
					)}
				</div>
				{errorMessage !== null && (
					<p className="react-edit-movement-error" role="alert">
						{errorMessage}
					</p>
				)}
				{isSaving && (
					<p className="react-edit-movement-pending" role="status">
						Guardando cambios...
					</p>
				)}
				</div>
				<div className="cycle-foot">
				<div className="react-shell-actions cycle-actions">
					{/* A missing movement is terminal: the PATCH cannot succeed with the same request,
					    so the dialog offers only a truthful close and never a retry control. */}
					{isNotFound ? (
						<button type="button" className="secondary cycle-btn cycle-btn-ghost" onClick={onClose}>
							Cerrar
						</button>
					) : (
						<>
							<button type="button" className="secondary cycle-btn cycle-btn-ghost" onClick={discardGuard.requestClose} disabled={isSaving}>
								Cancelar
							</button>
							<button type="submit" className="cycle-btn cycle-btn-primary" disabled={!isSubmitOpen}>
								{isSaving ? "Guardando..." : "Guardar cambios"}
							</button>
						</>
					)}
				</div>
				</div>
			</form>
			<DiscardChangesPrompt
				isOpen={discardGuard.confirmingDiscard}
				onKeepEditing={discardGuard.keepEditing}
				onDiscard={discardGuard.confirmDiscard}
			/>
		</dialog>
	);
}
