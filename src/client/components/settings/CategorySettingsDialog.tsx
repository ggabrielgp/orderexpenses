import { useSuccessToast } from "../feedback/SuccessToast";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { getCategories, getCounterpartyRules } from "../../api/client";
import type { CounterpartyRule } from "../../api/types";
import {
	MAX_CATEGORY_NAME_LENGTH,
	createCategoryCatalogState,
	createCategoryDraft,
	CATEGORY_DELETE_NONE_VALUE,
	CATEGORY_DELETE_TARGET_PREFIX,
	getCategoryDeleteConfirmation,
	getCategoryDeleteTargets,
	getCategoryDisplayRows,
	CATEGORY_RELOAD_FAILED_MESSAGE,
	getCategoryMutationFailureMessage,
	normalizeCategoryName,
	parseCategoryDeleteChoice,
	reduceCategoryCatalog,
	shouldClearCategoryMutationPhase,
	isCategoryDraftDirty,
	validateCategoryDraft,
	type CategoryCatalogState,
	type CategoryDeleteConfirmation,
	type CategoryDisplayRow,
	type CategoryDraft,
	type CategoryMutation,
	type CategoryMutationOutcome,
	type CategoryMutationSubmitter,
} from "./categorySettings";
import { formatCycleUsage, getCategoryUsageKey, type SettingsUsage } from "./settingsUsage";
import { revealEditForm } from "./revealEditForm";

/**
 * Category administration surface (`Categorías` tab of the account settings modal).
 *
 * Every decision it renders comes from `categorySettings`: validation happens there (and again
 * inside the submitter), the rows and their labels come from the catalog derivation, and the delete
 * confirmation copy comes from the pure function that states the real consequence — including the
 * automatic rules that keep assigning a removed name. These components own only React state.
 *
 * The form comes first so creating is reachable without scrolling a long catalog. `Editar` on a row
 * loads its name and colour into the form. The name is editable only for a custom category that
 * does not shadow a predetermined name: changing it renames the category and carries the new name to
 * the user's rules and movements. Otherwise (and when only the colour changed) saving is an upsert
 * by name, so the colour is all that changes.
 *
 * Deletion is confirmed in place, inside the row, rather than through a second nested modal.
 */

type CategoryStatusTone = "pending" | "success" | "warning" | "error";

type CategoryStatus = {
	message: string;
	tone: CategoryStatusTone;
};

const CATEGORY_MUTATION_PENDING_MESSAGE = "Guardando los cambios de categorías...";
const CATEGORY_SAVED_MESSAGE = "Categoría guardada.";
const CATEGORY_RENAMED_MESSAGE = "Categoría actualizada";
const CATEGORY_DELETED_MESSAGE = "Categoría eliminada.";

export interface CategorySettingsRowProps {
	row: CategoryDisplayRow;
	/** Confirmation copy when this row is the one awaiting confirmation; `null` otherwise. */
	confirmation: CategoryDeleteConfirmation | null;
	/** Set while a mutation is in flight, so no second one can be offered. */
	busy: boolean;
	/** Movement count copy for the loaded cycle; `null` when no cycle is loaded. */
	usageLabel?: string | null;
	/** This row is loaded in the form. */
	editing?: boolean;
	/** Catalog categories the deleted one can hand its movements and rules to. */
	deleteTargets?: string[];
	/** Current value of the destination select (`""` while nothing is chosen). */
	deleteChoice?: string;
	onDeleteChoiceChange?: (value: string) => void;
	onEdit?: (row: CategoryDisplayRow) => void;
	onRequestDelete: (name: string) => void;
	onCancelDelete: () => void;
	onConfirmDelete: (name: string) => void;
}

/**
 * One catalog row. Exported so the builtin/custom distinction and the confirmation copy are
 * provable from markup instead of from a source-text guess.
 */
export function CategorySettingsRow({
	row,
	confirmation,
	busy,
	usageLabel = null,
	editing = false,
	deleteTargets = [],
	deleteChoice = "",
	onDeleteChoiceChange,
	onEdit,
	onRequestDelete,
	onCancelDelete,
	onConfirmDelete,
}: CategorySettingsRowProps) {
	return (
		<li className={`react-category-row${editing ? " is-editing" : ""}`}>
			<span
				className="react-category-swatch"
				style={{ "--category-color": row.color } as CSSProperties}
				aria-hidden="true"
			/>
			<div className="react-category-main">
				<span
					className="react-category-badge"
					style={{ "--category-color": row.color } as CSSProperties}
				>
					{row.name}
				</span>
				<span className="react-category-meta">
					<small className="react-category-origin">{row.label}</small>
					{usageLabel !== null && <small className="react-settings-usage">{usageLabel}</small>}
				</span>
			</div>
			{confirmation === null && (
				<div className="react-category-row-actions react-settings-row-actions">
					{onEdit !== undefined && (
						<button
							type="button"
							className="secondary react-settings-row-action react-category-edit"
							onClick={() => onEdit(row)}
							disabled={busy}
							aria-label={`Editar la categoría ${row.name}`}
						>
							Editar
						</button>
					)}
					{/* A builtin is listed but protected: no delete control is rendered for it at all. */}
					{row.canDelete && (
						<button
							type="button"
							className="secondary react-settings-row-action react-settings-row-action-danger react-category-delete"
							onClick={() => onRequestDelete(row.name)}
							disabled={busy}
							aria-label={`Eliminar la categoría ${row.name}`}
						>
							Eliminar
						</button>
					)}
				</div>
			)}
			{confirmation !== null && (
				<div
					className="react-category-delete-confirmation react-settings-delete-confirmation"
					role="group"
					aria-label={confirmation.title}
				>
					<p>{confirmation.message}</p>
					{confirmation.choicePrompt !== null && (
						<label className="react-settings-delete-choice">
							<span>{confirmation.choicePrompt}</span>
							<select
								className="react-settings-delete-select"
								value={deleteChoice}
								onChange={(event) => onDeleteChoiceChange?.(event.target.value)}
								disabled={busy}
							>
								<option value="">Elige una categoría</option>
								{deleteTargets.map((target) => (
									<option key={target} value={`${CATEGORY_DELETE_TARGET_PREFIX}${target}`}>
										{target}
									</option>
								))}
								<option value={CATEGORY_DELETE_NONE_VALUE}>Sin categoría</option>
							</select>
						</label>
					)}
					<div className="react-shell-actions">
						<button
							type="button"
							className="secondary react-category-delete-cancel"
							onClick={onCancelDelete}
							disabled={busy}
						>
							{confirmation.cancelLabel}
						</button>
						<button
							type="button"
							className="react-category-delete-confirm react-settings-danger-button"
							onClick={() => onConfirmDelete(confirmation.name)}
							disabled={busy || !confirmation.canConfirm}
						>
							{confirmation.confirmLabel}
						</button>
					</div>
				</div>
			)}
		</li>
	);
}

export interface CategorySettingsContentProps {
	/** The parent owns visibility; the content only loads and mutates while the surface is open. */
	isOpen: boolean;
	/** Performs the single in-flight mutation; rejects only through its returned outcome. */
	submitMutation: CategoryMutationSubmitter;
	/** Reports the in-flight phase to the owning dialog, which refuses `Esc` while it is unsettled. */
	onBusyChange?: (busy: boolean) => void;
	onDirtyChange?: (dirty: boolean) => void;
	/** Movements of the loaded cycle, for counts; `null` while no cycle is loaded. */
	usage?: SettingsUsage | null;
	/** Bumped by the owner whenever this section becomes visible, so rule counts stay current. */
	refreshKey?: number;
}

/**
 * The stateful category administration body: catalog load, draft, edit mode, in-place delete
 * confirmation, mutation runner and truthful status line.
 */
export function CategorySettingsContent({
	isOpen,
	submitMutation,
	onBusyChange,
	onDirtyChange,
	usage = null,
	refreshKey = 0,
}: CategorySettingsContentProps) {
	const [catalog, setCatalog] = useState<CategoryCatalogState>(createCategoryCatalogState);
	const [catalogToken, setCatalogToken] = useState(0);
	const [draft, setDraft] = useState<CategoryDraft>(createCategoryDraft);
	const [status, setStatus] = useState<CategoryStatus | null>(null);
	const [isMutating, setIsMutating] = useState(false);
	/** Name awaiting the delete confirmation; `null` while no confirmation is open. */
	const [confirmingDeleteName, setConfirmingDeleteName] = useState<string | null>(null);
	/** Value of the confirmation's destination select; `""` until the user chooses. */
	const [deleteChoice, setDeleteChoice] = useState("");
	/** Name loaded in the form; `null` while the form creates a new category. */
	const [editingName, setEditingName] = useState<string | null>(null);
	/** The row `Editar` loaded into the form; the draft is only unsaved when it differs from it. */
	const [loadedDraft, setLoadedDraft] = useState<CategoryDraft | null>(null);
	/** Stored rules, read only to state how many keep assigning a category about to be deleted. */
	const [rules, setRules] = useState<CounterpartyRule[]>([]);
	const showSuccessToast = useSuccessToast();
	const formRef = useRef<HTMLFormElement | null>(null);
	const formTitleRef = useRef<HTMLHeadingElement | null>(null);
	/** Bumped by `Editar`; the effect runs after the form rendered the loaded row. */
	const [revealToken, setRevealToken] = useState(0);
	useEffect(() => {
		if (revealToken > 0) revealEditForm(formRef.current, formTitleRef.current);
	}, [revealToken]);

	// Opening always starts a fresh surface: no previous outcome, draft or confirmation leaks into
	// a new attempt.
	useEffect(() => {
		if (!isOpen) return;
		setDraft(createCategoryDraft());
		setStatus(null);
		setIsMutating(false);
		setConfirmingDeleteName(null);
		setDeleteChoice("");
		setEditingName(null);
		setLoadedDraft(null);
	}, [isOpen]);

	// The catalog is only requested while the surface is open, so a dashboard that never opens
	// `Configuración` never asks for it.
	useEffect(() => {
		if (!isOpen) return;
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
				if (!controller.signal.aborted) {
					setCatalog((current) => reduceCategoryCatalog(current, { type: "loadFailed" }));
				}
			});
		return () => controller.abort();
	}, [isOpen, catalogToken, refreshKey]);

	// A failed read only drops the rules note from the confirmation; it never blocks the catalog.
	useEffect(() => {
		if (!isOpen) return;
		const controller = new AbortController();
		getCounterpartyRules(controller.signal)
			.then((loaded) => {
				if (!controller.signal.aborted) setRules(loaded);
			})
			.catch(() => {
				if (!controller.signal.aborted) setRules([]);
			});
		return () => controller.abort();
	}, [isOpen, refreshKey]);

	useEffect(() => {
		onBusyChange?.(isMutating);
	}, [isMutating, onBusyChange]);

	const isDirty = isCategoryDraftDirty(draft, loadedDraft);
	useEffect(() => {
		onDirtyChange?.(isDirty);
	}, [isDirty, onDirtyChange]);

	const rows = getCategoryDisplayRows(catalog.categories);
	const rulesByCategory = useMemo(() => {
		const counts = new Map<string, number>();
		for (const rule of rules) {
			const key = getCategoryUsageKey(rule?.category);
			if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
		}
		return counts;
	}, [rules]);

	const resetForm = () => {
		setDraft(createCategoryDraft());
		setEditingName(null);
		setLoadedDraft(null);
	};

	/**
	 * Runs one mutation and reports exactly what happened. A failed mutation never claims success
	 * and keeps the draft; a success re-reads the catalog from the server.
	 */
	const runMutation = async (mutation: CategoryMutation) => {
		setStatus({ message: CATEGORY_MUTATION_PENDING_MESSAGE, tone: "pending" });
		setIsMutating(true);
		const outcome: CategoryMutationOutcome = await submitMutation(mutation).catch(
			(error): CategoryMutationOutcome => ({
				status: "failed",
				message: getCategoryMutationFailureMessage(error),
			}),
		);
		if (!shouldClearCategoryMutationPhase(outcome)) return;
		setIsMutating(false);
		if (outcome.status === "failed") {
			setStatus({ message: outcome.message, tone: "error" });
			return;
		}
		if (outcome.status === "deleted" && outcome.reloadFailed) {
			// The delete moved movements and rules; only the movements on screen may be stale.
			setStatus({ message: CATEGORY_RELOAD_FAILED_MESSAGE, tone: "warning" });
			setCatalogToken((token) => token + 1);
			return;
		}
		if (outcome.status === "renamed") {
			resetForm();
			if (outcome.reloadFailed) {
				// The rename is stored; only the movements on screen may be stale.
				setStatus({ message: CATEGORY_RELOAD_FAILED_MESSAGE, tone: "warning" });
				setCatalogToken((token) => token + 1);
				return;
			}
			showSuccessToast(CATEGORY_RENAMED_MESSAGE);
		} else if (outcome.status === "saved") {
			resetForm();
			showSuccessToast(CATEGORY_SAVED_MESSAGE);
		} else {
			showSuccessToast(CATEGORY_DELETED_MESSAGE);
		}
		setStatus(null);
		setCatalogToken((token) => token + 1);
	};

	const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (isMutating) return;
		const validation = validateCategoryDraft(draft);
		if (!validation.ok) {
			setStatus({ message: validation.message, tone: "error" });
			return;
		}
		// A changed name is a rename (the server cascades it); an unchanged one only recolours.
		if (editingName !== null && normalizeCategoryName(draft.name) !== editingName) {
			void runMutation({ type: "rename", from: editingName, draft });
			return;
		}
		void runMutation({ type: "upsert", draft });
	};

	const startEdit = (row: CategoryDisplayRow) => {
		setConfirmingDeleteName(null);
		setDeleteChoice("");
		setStatus(null);
		setEditingName(row.name);
		setDraft({ name: row.name, color: row.color });
		setLoadedDraft({ name: row.name, color: row.color });
		// The form sits above the list: the effect below brings it into view once it shows the row.
		setRevealToken((token) => token + 1);
	};

	const requestDelete = (name: string) => {
		setDeleteChoice("");
		setConfirmingDeleteName(name);
	};

	const cancelDelete = () => {
		setConfirmingDeleteName(null);
		setDeleteChoice("");
	};

	const confirmDelete = (name: string) => {
		const row = rows.find((candidate) => candidate.name === name);
		const choice = parseCategoryDeleteChoice(deleteChoice);
		// A row that shadows a predetermined name only restores it: nothing to move. Any other row
		// needs the user's destination, and the confirm button stays disabled until there is one.
		if (!row?.shadowsBuiltin && choice.kind === "unchosen") return;
		const reassignTo = row?.shadowsBuiltin
			? undefined
			: choice.kind === "target"
				? choice.name
				: null;
		setConfirmingDeleteName(null);
		setDeleteChoice("");
		if (editingName !== null && getCategoryUsageKey(editingName) === getCategoryUsageKey(name)) {
			resetForm();
		}
		void runMutation(
			reassignTo === undefined ? { type: "delete", name } : { type: "delete", name, reassignTo },
		);
	};

	if (!isOpen) return null;

	const isEditing = editingName !== null;
	const editingRow = isEditing
		? rows.find((row) => getCategoryUsageKey(row.name) === getCategoryUsageKey(editingName))
		: undefined;
	/** The name is editable only while the loaded row is a custom, non-shadowing category. */
	const canRename = editingRow?.canRename === true;
	const submitLabel = isMutating ? "Guardando..." : isEditing ? "Guardar cambios" : "Crear categoría";

	return (
		<div className="react-settings-section react-category-content">
			<form
				ref={formRef}
				className="react-category-form react-settings-form-card"
				onSubmit={handleSubmit}
				aria-busy={isMutating}
				aria-labelledby="react-category-form-title"
			>
				<div className="react-settings-form-head">
					<h3 id="react-category-form-title" ref={formTitleRef} tabIndex={-1}>{isEditing ? "Editar categoría" : "Nueva categoría"}</h3>
					{isEditing && (
						<button
							type="button"
							className="secondary react-settings-row-action"
							onClick={resetForm}
							disabled={isMutating}
						>
							Cancelar edición
						</button>
					)}
				</div>
				<div className="react-settings-form-fields react-category-form-fields">
					<label htmlFor="category-settings-name">
						<span>Nombre</span>
						<input
							id="category-settings-name"
							name="name"
							type="text"
							maxLength={MAX_CATEGORY_NAME_LENGTH}
							value={draft.name}
							placeholder="Ej: Mascotas"
							onChange={(event) =>
								setDraft((current) => ({ ...current, name: event.target.value }))
							}
							readOnly={isEditing && !canRename}
							disabled={isMutating}
						/>
					</label>
					<label htmlFor="category-settings-color" className="react-category-color-field">
						<span>Color</span>
						<input
							id="category-settings-color"
							name="color"
							type="color"
							value={draft.color}
							onChange={(event) =>
								setDraft((current) => ({ ...current, color: event.target.value }))
							}
							disabled={isMutating}
						/>
					</label>
				</div>
				<small className="react-category-form-help">
					{isEditing
						? canRename
							? "Al cambiar el nombre, tus movimientos y reglas pasan al nuevo nombre."
							: editingRow?.label === "Predeterminada"
								? "Cambiar el color de una categoría predeterminada la deja como personalizada. El nombre no se puede cambiar."
								: "El nombre de esta categoría no se puede cambiar; solo su color."
						: `Hasta ${MAX_CATEGORY_NAME_LENGTH} caracteres. Si el nombre ya existe, se actualiza su color.`}
				</small>
				<div className="react-shell-actions">
					<button type="submit" disabled={isMutating}>
						{submitLabel}
					</button>
				</div>
			</form>
			{status !== null && (
				<p
					className={`react-category-status react-category-status-${status.tone}`}
					role={status.tone === "error" ? "alert" : "status"}
				>
					{status.message}
				</p>
			)}
			<section className="react-category-section" aria-labelledby="react-category-list-title">
				<h3 id="react-category-list-title">Tus categorías</h3>
				{/* Loading, loaded-and-empty and failed are three different truths. */}
				{rows.length > 0 && (
					<ul className="react-category-list react-settings-list">
						{rows.map((row, index) => (
							<CategorySettingsRow
								key={`${row.name}-${index}`}
								row={row}
								confirmation={
									confirmingDeleteName === row.name && row.canDelete
										? getCategoryDeleteConfirmation(
												row.name,
												rulesByCategory.get(getCategoryUsageKey(row.name)) ?? 0,
												{
													movementsUsingCategory:
														usage === null
															? null
															: (usage.byCategory.get(getCategoryUsageKey(row.name)) ?? 0),
													choice: parseCategoryDeleteChoice(deleteChoice),
													shadowsBuiltin: row.shadowsBuiltin,
												},
											)
										: null
								}
								busy={isMutating}
								usageLabel={
									usage === null
										? null
										: formatCycleUsage(usage.byCategory.get(getCategoryUsageKey(row.name)) ?? 0)
								}
								editing={
									editingName !== null &&
									getCategoryUsageKey(editingName) === getCategoryUsageKey(row.name)
								}
								deleteTargets={getCategoryDeleteTargets(rows, row.name)}
								deleteChoice={deleteChoice}
								onDeleteChoiceChange={setDeleteChoice}
								onEdit={startEdit}
								onRequestDelete={requestDelete}
								onCancelDelete={cancelDelete}
								onConfirmDelete={confirmDelete}
							/>
						))}
					</ul>
				)}
				{catalog.phase === "ready" ? (
					rows.length === 0 && (
						<p className="react-category-loading react-settings-empty" role="status">
							No hay categorías guardadas todavía.
						</p>
					)
				) : (
					catalog.errorMessage === null && (
						<p className="react-category-loading" role="status">
							Cargando categorías...
						</p>
					)
				)}
				{catalog.errorMessage !== null && (
					<div className="react-category-catalog-error" role="status">
						<p>{catalog.errorMessage}</p>
						<button
							type="button"
							className="secondary react-category-catalog-retry"
							onClick={() => setCatalogToken((token) => token + 1)}
							disabled={isMutating}
						>
							Reintentar carga
						</button>
					</div>
				)}
			</section>
		</div>
	);
}
