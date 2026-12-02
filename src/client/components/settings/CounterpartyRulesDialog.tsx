import { useSuccessToast } from "../feedback/SuccessToast";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { getCategories, getCounterpartyRules } from "../../api/client";
import { getCategoryDisplayRows } from "./categorySettings";
import {
	NO_CATEGORY_VALUE,
	UNCHOSEN_CATEGORY_VALUE,
	createCounterpartyRuleDraft,
	createCounterpartyRuleListState,
	getCounterpartyRuleMutationFailureMessage,
	getCounterpartyRuleNotice,
	getCounterpartyRuleRows,
	normalizeCounterpartyKey,
	reduceCounterpartyRuleList,
	shouldClearCounterpartyRuleMutationPhase,
	isCounterpartyRuleDraftDirty,
	validateCounterpartyRuleDraft,
	type CounterpartyRuleDraft,
	type CounterpartyRuleListState,
	type CounterpartyRuleRow as CounterpartyRuleRowData,
	type CounterpartyRuleSubmitOutcome,
	type CounterpartyRuleSubmitter,
} from "./counterpartyRules";
import {
	formatCycleUsage,
	getCategoryUsageKey,
	getCounterpartySuggestions,
	type SettingsUsage,
} from "./settingsUsage";
import { revealEditForm } from "./revealEditForm";

/**
 * Automatic rules surface (`Reglas` tab of the account settings modal).
 *
 * The server applies these rules while it loads movements, so this is a list plus a form, not a
 * movement editor: the user picks a counterparty (suggested from the loaded cycle) and a category,
 * and the dashboard reloads the configured period so the rule becomes visible. Every rule row
 * offers `Editar` (loads it into the form) and `Eliminar` (confirmed in place). Deleting reuses the
 * documented clearing path — a PUT with an empty category — which removes the rule and reloads the
 * period through the same submitter, lock and feedback as a save.
 *
 * Everything decided here comes from `counterpartyRules` / `settingsUsage`; these components own
 * only React state. The content is mounted only from the authenticated tree, so the read-only demo
 * never renders it.
 */

type CounterpartyStatusTone = "pending" | "success" | "warning" | "error";

type CounterpartyStatus = {
	message: string;
	tone: CounterpartyStatusTone;
};

const PENDING_SAVE_MESSAGE = "Guardando la regla...";
const PENDING_CLEAR_MESSAGE = "Eliminando la regla...";
export const STALE_RULE_CATEGORY_LABEL = "Categoría eliminada";
/** How many of the cycle's unruled counterparties are offered as one-tap picks. */
export const MAX_COUNTERPARTY_PICKS = 8;

export interface CounterpartyRuleRowProps {
	row: CounterpartyRuleRowData;
	/** Movement count copy for the loaded cycle; `null` when no cycle is loaded. */
	usageLabel?: string | null;
	/** The rule assigns a category that is no longer in the catalog. */
	staleCategory?: boolean;
	/** This row awaits the delete confirmation. */
	confirmingDelete?: boolean;
	/** This row is loaded in the form. */
	editing?: boolean;
	/** Set while a mutation is in flight, so no second one can be offered. */
	busy?: boolean;
	onEdit?: (row: CounterpartyRuleRowData) => void;
	onRequestDelete?: (row: CounterpartyRuleRowData) => void;
	onCancelDelete?: () => void;
	onConfirmDelete?: (row: CounterpartyRuleRowData) => void;
}

/** One stored rule. Exported so the list markup is provable from rendered output. */
export function CounterpartyRuleRow({
	row,
	usageLabel = null,
	staleCategory = false,
	confirmingDelete = false,
	editing = false,
	busy = false,
	onEdit,
	onRequestDelete,
	onCancelDelete,
	onConfirmDelete,
}: CounterpartyRuleRowProps) {
	const hasActions = onEdit !== undefined || onRequestDelete !== undefined;
	return (
		<li
			className={`react-counterparty-rule-row${editing ? " is-editing" : ""}${
				staleCategory ? " is-stale" : ""
			}`}
		>
			<div className="react-counterparty-rule-main">
				<strong className="react-counterparty-rule-name">{row.displayName}</strong>
				<span className="react-counterparty-rule-target">
					<span className="react-counterparty-rule-arrow" aria-hidden="true">
						→
					</span>
					<small className="react-counterparty-rule-origin">{row.categoryLabel}</small>
					{staleCategory && (
						<span className="react-counterparty-rule-stale">{STALE_RULE_CATEGORY_LABEL}</span>
					)}
				</span>
				{usageLabel !== null && (
					<small className="react-settings-usage">{usageLabel}</small>
				)}
			</div>
			{hasActions && !confirmingDelete && (
				<div className="react-settings-row-actions">
					{onEdit !== undefined && (
						<button
							type="button"
							className="secondary react-settings-row-action"
							onClick={() => onEdit(row)}
							disabled={busy}
							aria-label={`Editar la regla de ${row.displayName}`}
						>
							Editar
						</button>
					)}
					{onRequestDelete !== undefined && (
						<button
							type="button"
							className="secondary react-settings-row-action react-settings-row-action-danger"
							onClick={() => onRequestDelete(row)}
							disabled={busy}
							aria-label={`Eliminar la regla de ${row.displayName}`}
						>
							Eliminar
						</button>
					)}
				</div>
			)}
			{confirmingDelete && (
				<div
					className="react-settings-delete-confirmation"
					role="group"
					aria-label={`¿Eliminar la regla de ${row.displayName}?`}
				>
					<p>
						Los movimientos de <strong>{row.displayName}</strong> vuelven a su categoría
						detectada.
					</p>
					<div className="react-shell-actions">
						<button type="button" className="secondary" onClick={onCancelDelete} disabled={busy}>
							Cancelar
						</button>
						<button
							type="button"
							className="react-settings-danger-button"
							onClick={() => onConfirmDelete?.(row)}
							disabled={busy}
						>
							Eliminar regla
						</button>
					</div>
				</div>
			)}
		</li>
	);
}

export interface CounterpartyRulesListProps {
	state: CounterpartyRuleListState;
	usage?: SettingsUsage | null;
	/** Lowercased catalog names; `null` while the catalog is unknown, so nothing is flagged. */
	categoryKeys?: ReadonlySet<string> | null;
	confirmingKey?: string | null;
	editingKey?: string | null;
	busy?: boolean;
	onEdit?: (row: CounterpartyRuleRowData) => void;
	onRequestDelete?: (row: CounterpartyRuleRowData) => void;
	onCancelDelete?: () => void;
	onConfirmDelete?: (row: CounterpartyRuleRowData) => void;
}

/**
 * The stored rules with their three truthful states. A failed load must never read as "loading",
 * an empty list has its own message, and a failed refresh keeps the last known rows on screen
 * instead of presenting a network failure as if the rules had been deleted.
 */
export function CounterpartyRulesList({
	state,
	usage = null,
	categoryKeys = null,
	confirmingKey = null,
	editingKey = null,
	busy = false,
	onEdit,
	onRequestDelete,
	onCancelDelete,
	onConfirmDelete,
}: CounterpartyRulesListProps) {
	const rows = getCounterpartyRuleRows(state.rules);
	return (
		<>
			{rows.length > 0 && (
				<ul className="react-counterparty-list react-settings-list">
					{rows.map((row, index) => (
						<CounterpartyRuleRow
							key={`${row.key}-${index}`}
							row={row}
							usageLabel={
								usage === null
									? null
									: formatCycleUsage(usage.byCounterparty.get(row.key)?.count ?? 0)
							}
							staleCategory={
								categoryKeys !== null &&
								row.category !== "" &&
								!categoryKeys.has(getCategoryUsageKey(row.category))
							}
							confirmingDelete={confirmingKey === row.key}
							editing={editingKey === row.key}
							busy={busy}
							onEdit={onEdit}
							onRequestDelete={onRequestDelete}
							onCancelDelete={onCancelDelete}
							onConfirmDelete={onConfirmDelete}
						/>
					))}
				</ul>
			)}
			{state.phase === "ready" ? (
				rows.length === 0 && (
					<p className="react-counterparty-loading react-settings-empty" role="status">
						No hay reglas guardadas todavía.
					</p>
				)
			) : (
				state.errorMessage === null && (
					<p className="react-counterparty-loading" role="status">
						Cargando reglas...
					</p>
				)
			)}
			{state.errorMessage !== null && (
				<p className="react-counterparty-load-error" role="status">
					{state.errorMessage}
				</p>
			)}
		</>
	);
}

export interface CounterpartyRulesContentProps {
	/** The parent owns visibility; the content only loads and mutates while the surface is open. */
	isOpen: boolean;
	/** Performs the single in-flight mutation and its follow-up period reload. */
	submitMutation: CounterpartyRuleSubmitter;
	/**
	 * Reports the in-flight phase to the owning dialog, which uses it to refuse `Esc` while a
	 * request is unsettled.
	 */
	onBusyChange?: (busy: boolean) => void;
	onDirtyChange?: (dirty: boolean) => void;
	/** Movements of the loaded cycle, for counts and suggestions; `null` while no cycle is loaded. */
	usage?: SettingsUsage | null;
	/**
	 * Bumped by the owner whenever this section becomes visible, so a category created in the other
	 * tab appears in the select without reopening the modal.
	 */
	refreshKey?: number;
}

/**
 * The stateful rules body: stored-rule load, category catalog for the select, draft, edit mode,
 * in-place delete confirmation, mutation runner and truthful status line.
 */
export function CounterpartyRulesContent({
	isOpen,
	submitMutation,
	onBusyChange,
	onDirtyChange,
	usage = null,
	refreshKey = 0,
}: CounterpartyRulesContentProps) {
	const [list, setList] = useState<CounterpartyRuleListState>(createCounterpartyRuleListState);
	const [listToken, setListToken] = useState(0);
	const [draft, setDraft] = useState<CounterpartyRuleDraft>(createCounterpartyRuleDraft);
	const [status, setStatus] = useState<CounterpartyStatus | null>(null);
	const showSuccessToast = useSuccessToast();
	const formRef = useRef<HTMLFormElement | null>(null);
	const formTitleRef = useRef<HTMLHeadingElement | null>(null);
	/** Bumped by `Editar`; the effect runs after the form rendered the loaded row. */
	const [revealToken, setRevealToken] = useState(0);
	useEffect(() => {
		if (revealToken > 0) revealEditForm(formRef.current, formTitleRef.current);
	}, [revealToken]);
	const [isMutating, setIsMutating] = useState(false);
	const [categoryNames, setCategoryNames] = useState<string[] | null>(null);
	const [categoryCatalogFailed, setCategoryCatalogFailed] = useState(false);
	const [categoryToken, setCategoryToken] = useState(0);
	/** Key of the rule loaded in the form; `null` while the form creates a new rule. */
	const [editingKey, setEditingKey] = useState<string | null>(null);
	/** The row `Editar` loaded into the form; the draft is only unsaved when it differs from it. */
	const [loadedDraft, setLoadedDraft] = useState<CounterpartyRuleDraft | null>(null);
	/** Key of the rule awaiting the delete confirmation. */
	const [confirmingKey, setConfirmingKey] = useState<string | null>(null);

	// Opening always starts a fresh surface: no previous outcome or draft leaks into a new attempt.
	useEffect(() => {
		if (!isOpen) return;
		setDraft(createCounterpartyRuleDraft());
		setStatus(null);
		setIsMutating(false);
		setEditingKey(null);
		setLoadedDraft(null);
		setConfirmingKey(null);
	}, [isOpen]);

	// A settled mutation re-runs this effect through `listToken`, which is what makes the list show
	// what the server now holds.
	useEffect(() => {
		if (!isOpen) return;
		const controller = new AbortController();
		setList((current) => reduceCounterpartyRuleList(current, { type: "loadStarted" }));
		getCounterpartyRules(controller.signal)
			.then((rules) => {
				if (controller.signal.aborted) return;
				setList((current) => reduceCounterpartyRuleList(current, { type: "loaded", rules }));
			})
			.catch(() => {
				if (!controller.signal.aborted) {
					setList((current) => reduceCounterpartyRuleList(current, { type: "loadFailed" }));
				}
			});
		return () => controller.abort();
	}, [isOpen, listToken, refreshKey]);

	// The merged catalog `GET /api/categories` returns, sorted the way the category tab lists it.
	useEffect(() => {
		if (!isOpen) return;
		const controller = new AbortController();
		setCategoryCatalogFailed(false);
		getCategories(controller.signal)
			.then((categories) => {
				if (controller.signal.aborted) return;
				setCategoryNames(getCategoryDisplayRows(categories).map((row) => row.name));
			})
			.catch(() => {
				if (!controller.signal.aborted) setCategoryCatalogFailed(true);
			});
		return () => controller.abort();
	}, [isOpen, categoryToken, refreshKey]);

	useEffect(() => {
		onBusyChange?.(isMutating);
	}, [isMutating, onBusyChange]);

	const isDirty = isCounterpartyRuleDraftDirty(draft, loadedDraft);
	useEffect(() => {
		onDirtyChange?.(isDirty);
	}, [isDirty, onDirtyChange]);

	const categoryKeys = useMemo(
		() => (categoryNames === null ? null : new Set(categoryNames.map(getCategoryUsageKey))),
		[categoryNames],
	);
	const suggestions = useMemo(() => {
		const ruled = new Set(getCounterpartyRuleRows(list.rules).map((row) => row.key));
		return getCounterpartySuggestions(usage, ruled);
	}, [usage, list.rules]);

	const resetForm = () => {
		setDraft(createCounterpartyRuleDraft());
		setEditingKey(null);
		setLoadedDraft(null);
	};

	/**
	 * Runs one mutation and reports exactly what happened. A failure never claims success and keeps
	 * the entered values; a settled mutation re-reads the stored rules from the server.
	 */
	const runMutation = async (submitted: CounterpartyRuleDraft) => {
		const clearing = submitted.category === NO_CATEGORY_VALUE;
		setStatus({
			message: clearing ? PENDING_CLEAR_MESSAGE : PENDING_SAVE_MESSAGE,
			tone: "pending",
		});
		setIsMutating(true);
		const outcome: CounterpartyRuleSubmitOutcome = await submitMutation(submitted).catch(
			(error): CounterpartyRuleSubmitOutcome => ({
				status: "failed",
				message: getCounterpartyRuleMutationFailureMessage(error),
			}),
		);
		if (!shouldClearCounterpartyRuleMutationPhase(outcome)) return;
		setIsMutating(false);
		if (outcome.status === "failed") {
			setStatus({ message: outcome.message, tone: "error" });
			return;
		}
		// A deletion leaves an unrelated draft alone; `confirmDelete` already reset the form when it
		// removed the rule being edited.
		if (!clearing) resetForm();
		const notice = getCounterpartyRuleNotice(outcome);
		if (notice.tone === "success") {
			showSuccessToast(outcome.status === "cleared" ? "Regla eliminada" : "Regla guardada");
			setStatus(null);
		} else {
			setStatus(notice);
		}
		setListToken((token) => token + 1);
	};

	const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (isMutating) return;
		const validation = validateCounterpartyRuleDraft(draft);
		if (!validation.ok) {
			setStatus({ message: validation.message, tone: "error" });
			return;
		}
		void runMutation(draft);
	};

	const startEdit = (row: CounterpartyRuleRowData) => {
		setConfirmingKey(null);
		setStatus(null);
		setEditingKey(row.key);
		// A category no longer in the catalog cannot be selected again, so the user must pick one.
		const selectable =
			row.category !== "" &&
			categoryKeys !== null &&
			categoryKeys.has(getCategoryUsageKey(row.category));
		const loaded = { counterparty: row.displayName, category: selectable ? row.category : null };
		setDraft(loaded);
		setLoadedDraft(loaded);
		// The form sits above the list: the effect below brings it into view once it shows the row.
		setRevealToken((token) => token + 1);
	};

	const confirmDelete = (row: CounterpartyRuleRowData) => {
		setConfirmingKey(null);
		// The key is a fixed point of the normalization, so it always targets the stored rule even
		// when the display name normalizes differently.
		if (editingKey === row.key) resetForm();
		void runMutation({ counterparty: row.key, category: NO_CATEGORY_VALUE });
	};

	if (!isOpen) return null;

	const isEditing = editingKey !== null;
	const submitLabel = isMutating ? "Guardando..." : isEditing ? "Guardar cambios" : "Crear regla";
	const selectValue =
		draft.category === null || draft.category === NO_CATEGORY_VALUE
			? UNCHOSEN_CATEGORY_VALUE
			: draft.category;

	return (
		<div className="react-settings-section react-counterparty-content">
			<p className="react-counterparty-intro react-settings-intro">
				Asigna siempre la misma categoría a los movimientos de un comercio o persona. La
				coincidencia es exacta, sin importar mayúsculas ni tildes, y se aplica a todos tus
				movimientos al guardar.
			</p>
			<form
				ref={formRef}
				className="react-counterparty-form react-settings-form-card"
				onSubmit={handleSubmit}
				aria-busy={isMutating}
				aria-labelledby="react-counterparty-form-title"
			>
				<div className="react-settings-form-head">
					<h3 id="react-counterparty-form-title" ref={formTitleRef} tabIndex={-1}>{isEditing ? "Editar regla" : "Nueva regla"}</h3>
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
				<div className="react-settings-form-fields">
					<label htmlFor="counterparty-rule-name">
						<span>Comercio o persona</span>
						<input
							id="counterparty-rule-name"
							name="counterparty"
							type="text"
							autoComplete="off"
							list="counterparty-rule-suggestions"
							value={draft.counterparty}
							placeholder={suggestions[0] ? `Ej: ${suggestions[0]}` : "Nombre de la contraparte"}
							onChange={(event) =>
								setDraft((current) => ({ ...current, counterparty: event.target.value }))
							}
							readOnly={isEditing}
							disabled={isMutating}
						/>
						<datalist id="counterparty-rule-suggestions">
							{suggestions.map((name) => (
								<option key={name} value={name} />
							))}
						</datalist>
					</label>
					<label htmlFor="counterparty-rule-category">
						<span>Categoría</span>
						<select
							id="counterparty-rule-category"
							name="category"
							// `null` is the untouched draft, rendered through a placeholder the select cannot
							// offer as a real choice (`disabled`), so the sentinel is unreachable from the UI.
							value={selectValue}
							onChange={(event) => {
								const picked = event.target.value;
								setDraft((current) => ({
									...current,
									category: picked === UNCHOSEN_CATEGORY_VALUE ? null : picked,
								}));
							}}
							disabled={isMutating}
						>
							<option value={UNCHOSEN_CATEGORY_VALUE} disabled>
								Elige una categoría
							</option>
							{(categoryNames ?? []).map((name) => (
								<option key={name} value={name}>
									{name}
								</option>
							))}
						</select>
					</label>
				</div>
				{/* One-tap picks: the cycle's real counterparties without a rule, most frequent first. They
				    are derived from the loaded movements at render time and never stored. */}
				{!isEditing && suggestions.length > 0 && (
					<div
						className="react-counterparty-picks"
						role="group"
						aria-labelledby="react-counterparty-picks-label"
					>
						<span id="react-counterparty-picks-label" className="react-counterparty-picks-label">
							En este ciclo, sin regla
						</span>
						<div className="react-counterparty-picks-list">
							{suggestions.slice(0, MAX_COUNTERPARTY_PICKS).map((name) => {
								const key = normalizeCounterpartyKey(name);
								const count = usage?.byCounterparty.get(key)?.count ?? 0;
								return (
									<button
										key={key}
										type="button"
										className="react-counterparty-pick"
										aria-pressed={normalizeCounterpartyKey(draft.counterparty) === key}
										aria-label={`Usar ${name} (${count} ${count === 1 ? "movimiento" : "movimientos"})`}
										onClick={() => setDraft((current) => ({ ...current, counterparty: name }))}
										disabled={isMutating}
									>
										<span className="react-counterparty-pick-name">{name}</span>
										<span className="react-counterparty-pick-count" aria-hidden="true">
											{count}
										</span>
									</button>
								);
							})}
						</div>
					</div>
				)}
				{isEditing && (
					<small className="react-counterparty-form-help">
						Para cambiar el comercio, elimina esta regla y crea una nueva.
					</small>
				)}
				{categoryCatalogFailed && (
					<div className="react-counterparty-form-error" role="status">
						<p>No se pudieron cargar las categorías.</p>
						<button
							type="button"
							className="secondary react-counterparty-category-retry"
							onClick={() => setCategoryToken((token) => token + 1)}
							disabled={isMutating}
						>
							Reintentar categorías
						</button>
					</div>
				)}
				<div className="react-shell-actions">
					<button type="submit" disabled={isMutating}>
						{submitLabel}
					</button>
				</div>
			</form>
			{status !== null && (
				<p
					className={`react-counterparty-status react-counterparty-status-${status.tone}`}
					role={status.tone === "error" ? "alert" : "status"}
				>
					{status.message}
				</p>
			)}
			<section
				className="react-counterparty-section"
				aria-labelledby="react-counterparty-list-title"
			>
				<h3 id="react-counterparty-list-title">Reglas guardadas</h3>
				<CounterpartyRulesList
					state={list}
					usage={usage}
					categoryKeys={categoryCatalogFailed ? null : categoryKeys}
					confirmingKey={confirmingKey}
					editingKey={editingKey}
					busy={isMutating}
					onEdit={startEdit}
					onRequestDelete={(row) => setConfirmingKey(row.key)}
					onCancelDelete={() => setConfirmingKey(null)}
					onConfirmDelete={confirmDelete}
				/>
				{list.errorMessage !== null && (
					<button
						type="button"
						className="secondary react-counterparty-list-retry"
						onClick={() => setListToken((token) => token + 1)}
						disabled={isMutating}
					>
						Reintentar carga
					</button>
				)}
			</section>
		</div>
	);
}
