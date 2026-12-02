import { ApiError } from "../../api/client";
import type {
	Category,
	DeleteCategoryResponse,
	RenameCategoryResponse,
	UpsertCategoryRequest,
	UpsertCategoryResponse,
} from "../../api/types";
import type { CounterpartyPeriodReload } from "./counterpartyRules";
import {
	acquireInFlightLock,
	releaseInFlightLock,
	type InFlightLockRef,
} from "../movements/CreateManualExpenseDialog";

/**
 * Category administration decisions.
 *
 * Every rule that keeps the settings surface honest is a pure function, because this repository's
 * test harness has no DOM: the draft validation that must reject before a request leaves, the
 * catalog derivation that decides which rows can be deleted, the truthful delete confirmation, and
 * the single in-flight mutation lock are all provable without rendering the dialog.
 *
 * The lock is the one the movement dialogs already use. A second implementation would be a second
 * rule, so `acquireInFlightLock` is imported from its owner instead of duplicated here.
 */

/** The server slices every category name to this length (`src/server.js:773-777`). */
export const MAX_CATEGORY_NAME_LENGTH = 40;
/** Colour the legacy settings list and the server substitute when a stored one is unusable. */
export const DEFAULT_CATEGORY_COLOR = "#64748b";
/** Initial value of the create form's colour input, matching the legacy form. */
export const DEFAULT_CATEGORY_DRAFT_COLOR = "#22c55e";
export const CATEGORY_NAME_REQUIRED_MESSAGE = "Ingresa un nombre de categoría.";
export const CATEGORY_COLOR_INVALID_MESSAGE =
	"El color debe ser un valor hexadecimal de seis dígitos, por ejemplo #22c55e.";

const categoryColorPattern = /^#[0-9a-fA-F]{6}$/;
const CATEGORY_MUTATION_FAILURE_MESSAGE =
	"No se pudo completar la operación con la categoría. Inténtalo de nuevo.";

export type CategoryDraft = {
	name: string;
	color: string;
};

export type CategoryDisplayRow = {
	name: string;
	color: string;
	/**
	 * `Predeterminada` for a server builtin, `Personalizada` for a category the server reported as
	 * non-builtin, and `Protegida` for a row whose provenance was not reported. The label always
	 * agrees with `canDelete`: a row is never labelled as one thing while offering the other one's
	 * control.
	 */
	label: "Predeterminada" | "Personalizada" | "Protegida";
	/** True only when the server flagged this row as one of its merged builtins. */
	builtin: boolean;
	/**
	 * Builtins offer no delete control, exactly like the legacy settings list. An unknown provenance
	 * is protected too, so this is true only for an explicit non-builtin.
	 */
	canDelete: boolean;
	/** True for a custom row that took a predetermined name; deleting it restores the builtin. */
	shadowsBuiltin: boolean;
	/**
	 * Only a custom row that does not shadow a predetermined name can change its name; builtins and
	 * shadows keep it (colour only), and an unknown provenance fails safe like `canDelete`.
	 */
	canRename: boolean;
};

export type CategoryDeleteConfirmation = {
	name: string;
	title: string;
	message: string;
	confirmLabel: string;
	cancelLabel: string;
	/** Label of the destination select; `null` when there is nothing to choose (a shadow row). */
	choicePrompt: string | null;
	/** False until a destination is chosen (when one is required). */
	canConfirm: boolean;
};

/** What the user picked in the delete confirmation's destination select. */
export type CategoryDeleteChoice =
	| { kind: "unchosen" }
	/** "Sin categoría": movements lose the category and the rules that assigned it are deleted. */
	| { kind: "none" }
	| { kind: "target"; name: string };

/** Select value for "Sin categoría"; target values are `target:<name>`, so no name can collide. */
export const CATEGORY_DELETE_NONE_VALUE = "none";
export const CATEGORY_DELETE_TARGET_PREFIX = "target:";
export const CATEGORY_DELETE_CHOICE_PROMPT = "¿A qué categoría pasan sus movimientos y reglas?";

export function parseCategoryDeleteChoice(value: string): CategoryDeleteChoice {
	if (value === CATEGORY_DELETE_NONE_VALUE) return { kind: "none" };
	if (value.startsWith(CATEGORY_DELETE_TARGET_PREFIX)) {
		const name = normalizeCategoryName(value.slice(CATEGORY_DELETE_TARGET_PREFIX.length));
		if (name) return { kind: "target", name };
	}
	return { kind: "unchosen" };
}

/** Catalog categories a deleted one can hand its movements and rules to: every other row. */
export function getCategoryDeleteTargets(rows: CategoryDisplayRow[], name: string): string[] {
	const key = normalizeCategoryName(name).toLowerCase();
	return rows.map((row) => row.name).filter((candidate) => candidate.toLowerCase() !== key);
}

export type CategoryDraftValidation =
	| { ok: true; payload: UpsertCategoryRequest }
	| { ok: false; message: string };

export function createCategoryDraft(): CategoryDraft {
	return { name: "", color: DEFAULT_CATEGORY_DRAFT_COLOR };
}

/**
 * True when the draft holds something the user would lose: any typed name on a new category, or a
 * name/colour that differs from the row `Editar` loaded (`loaded`), so opening a row and closing
 * without a change is never "unsaved".
 */
export function isCategoryDraftDirty(draft: CategoryDraft, loaded: CategoryDraft | null): boolean {
	if (loaded === null) return draft.name.trim().length > 0;
	return (
		normalizeCategoryName(draft.name) !== normalizeCategoryName(loaded.name) ||
		draft.color.trim().toLowerCase() !== loaded.color.trim().toLowerCase()
	);
}

/**
 * Mirrors the server's `normalizeCategoryName` (`src/server.js`): trim, collapse repeated
 * whitespace, and slice to 40 characters. The same rule is applied before sending, so the payload
 * is the value the server would store and the 40-character limit is not a surprise rejection.
 */
export function normalizeCategoryName(value: unknown): string {
	return String(value ?? "")
		.trim()
		.replace(/\s+/g, " ")
		.slice(0, MAX_CATEGORY_NAME_LENGTH);
}

export function isValidCategoryColor(value: unknown): value is string {
	return typeof value === "string" && categoryColorPattern.test(value.trim());
}

/**
 * Validates a draft and produces the exact `PUT /api/categories` body.
 *
 * A draft that fails here is an invalid draft, never a rejected request, so the caller reports it
 * without sending anything. The colour is validated rather than replaced with the grey fallback:
 * silently storing a different colour than the one on screen would be a lie, and the grey is only
 * a *display* fallback for rows the server already stored.
 */
export function validateCategoryDraft(draft: CategoryDraft): CategoryDraftValidation {
	const name = normalizeCategoryName(draft.name);
	if (!name) return { ok: false, message: CATEGORY_NAME_REQUIRED_MESSAGE };
	const color = typeof draft.color === "string" ? draft.color.trim() : "";
	if (!isValidCategoryColor(color)) return { ok: false, message: CATEGORY_COLOR_INVALID_MESSAGE };
	return { ok: true, payload: { name, color } };
}

function getCategoryColor(category: Category) {
	return isValidCategoryColor(category.color) ? category.color.trim() : DEFAULT_CATEGORY_COLOR;
}

/**
 * Derives the display rows from the merged catalog `GET /api/categories` returns.
 *
 * The server already merges the builtins and reports provenance, so this does not re-merge
 * defaults: it normalizes what arrived, labels it, and sorts it the way the server and the legacy
 * list sort (`localeCompare` in Spanish). `canDelete` is the row-level expression of the product
 * rule that builtins are listed and protected.
 *
 * A nameless row is dropped instead of rendered: it could not be deleted by name nor used in the
 * form, so showing it would only offer a control that cannot work.
 *
 * Deletability fails safe. The server stamps `builtin` on every row it merges today, but the
 * derivation does not depend on that: a missing or non-boolean flag is unknown provenance, and the
 * only row that may be deleted is one the server explicitly reported as a non-builtin. An unknown
 * row is therefore protected and labelled `Protegida` rather than silently claiming to be a
 * custom category: labelling it `Personalizada` while offering nothing to delete, or deleting a row
 * that may well be a builtin, would both be dishonest about what is actually known.
 */
export function getCategoryDisplayRows(categories: Category[]): CategoryDisplayRow[] {
	const rows: CategoryDisplayRow[] = [];
	for (const category of categories) {
		const name = normalizeCategoryName(category?.name);
		if (!name) continue;
		const builtin = category?.builtin === true;
		const canDelete = category?.builtin === false;
		const shadowsBuiltin = canDelete && category?.shadowsBuiltin === true;
		rows.push({
			name,
			color: getCategoryColor(category),
			label: builtin ? "Predeterminada" : canDelete ? "Personalizada" : "Protegida",
			builtin,
			canDelete,
			shadowsBuiltin,
			canRename: canDelete && !shadowsBuiltin,
		});
	}
	return rows.sort((a, b) => a.name.localeCompare(b.name, "es"));
}

export interface CategoryDeleteConfirmationOptions {
	/** Movements of the loaded cycle that use the category; `null`/absent when no cycle is loaded. */
	movementsUsingCategory?: number | null;
	/** The destination picked so far; absent means nothing was chosen yet. */
	choice?: CategoryDeleteChoice;
	/** The row is a custom one that took a predetermined name: deleting it restores the builtin. */
	shadowsBuiltin?: boolean;
}

/**
 * Delete confirmation copy.
 *
 * It states what the server will actually do for the chosen option: a target moves the user's rules,
 * manual movements and overrides there; "Sin categoría" clears the movements and deletes the rules
 * that assigned the category; a row that shadows a predetermined name only restores that builtin.
 * Counts are the ones the surface knows — the loaded cycle's movements and the stored rules — and are
 * stated as such, never as totals.
 */
export function getCategoryDeleteConfirmation(
	name: string,
	rulesUsingCategory = 0,
	options: CategoryDeleteConfirmationOptions = {},
): CategoryDeleteConfirmation {
	const normalizedName = normalizeCategoryName(name);
	const base = {
		name: normalizedName,
		title: `¿Eliminar la categoría ${normalizedName}?`,
		confirmLabel: "Eliminar categoría",
		cancelLabel: "Cancelar",
	};
	if (options.shadowsBuiltin) {
		return {
			...base,
			message: `Se quita tu versión de "${normalizedName}": vuelve la categoría predeterminada con ese nombre y tus movimientos y reglas no cambian.`,
			choicePrompt: null,
			canConfirm: true,
		};
	}
	const parts: string[] = [];
	const movements = options.movementsUsingCategory ?? 0;
	if (movements > 0) {
		parts.push(`${movements} ${movements === 1 ? "movimiento" : "movimientos"} de este ciclo`);
	}
	if (rulesUsingCategory > 0) {
		parts.push(
			`${rulesUsingCategory} ${rulesUsingCategory === 1 ? "regla automática" : "reglas automáticas"}`,
		);
	}
	const countsNote = parts.length > 0 ? ` Afecta a ${parts.join(" y ")}.` : "";
	const choice = options.choice ?? { kind: "unchosen" };
	const consequence =
		choice.kind === "target"
			? `Sus movimientos y reglas pasan a "${choice.name}".`
			: choice.kind === "none"
				? "Sus movimientos quedan sin categoría y se eliminan las reglas que la asignaban."
				: "Elige a qué categoría pasan sus movimientos y reglas, o déjalos sin categoría.";
	return {
		...base,
		message: `${consequence}${countsNote}`,
		choicePrompt: CATEGORY_DELETE_CHOICE_PROMPT,
		canConfirm: choice.kind !== "unchosen",
	};
}

export type CategoryCatalogPhase = "idle" | "loading" | "ready" | "failed";

export type CategoryCatalogState = {
	phase: CategoryCatalogPhase;
	/** Only ever categories a successful load returned. */
	categories: Category[];
	/** Truthful failure detail; null unless the phase is `failed`. */
	errorMessage: string | null;
};

export type CategoryCatalogEvent =
	| { type: "loadStarted" }
	| { type: "loaded"; categories: Category[] }
	| { type: "loadFailed" };

const CATEGORY_CATALOG_FAILURE_MESSAGE =
	"No se pudieron cargar las categorías. Puedes reintentar la carga.";
/**
 * Copy for a refresh that failed after a list was already loaded. Only a load that never succeeded
 * may claim no categories could be loaded; when a known list is on screen, the honest statement is
 * that it may be stale.
 */
const CATEGORY_CATALOG_STALE_MESSAGE =
	"No se pudo actualizar la lista de categorías y puede estar desactualizada. Se muestra la última versión conocida.";

export function createCategoryCatalogState(): CategoryCatalogState {
	return { phase: "idle", categories: [], errorMessage: null };
}

/**
 * Pure catalog reducer.
 *
 * A failed load keeps the categories of the last successful one: after a mutation whose refresh
 * failed, clearing the list would erase the user's catalog from the screen and present a transient
 * network failure as if the categories no longer existed. The error message says which of the two
 * situations applies.
 */
export function reduceCategoryCatalog(
	state: CategoryCatalogState,
	event: CategoryCatalogEvent,
): CategoryCatalogState {
	switch (event.type) {
		case "loadStarted":
			return { phase: "loading", categories: state.categories, errorMessage: null };
		case "loaded":
			return { phase: "ready", categories: [...event.categories], errorMessage: null };
		case "loadFailed":
			return {
				phase: "failed",
				categories: state.categories,
				errorMessage:
					state.categories.length > 0
						? CATEGORY_CATALOG_STALE_MESSAGE
						: CATEGORY_CATALOG_FAILURE_MESSAGE,
			};
	}
}

export type CategoryMutation =
	| { type: "upsert"; draft: CategoryDraft }
	/** Renames `from` to `draft.name` (and recolours it); the name cascades to rules and movements. */
	| { type: "rename"; from: string; draft: CategoryDraft }
	/**
	 * `reassignTo`: a catalog category name to move the category's rules and movements to, `null` for
	 * "Sin categoría", or absent to remove only the row (a shadow row, which restores the builtin).
	 */
	| { type: "delete"; name: string; reassignTo?: string | null };

export type CategoryMutationOutcome =
	| { status: "saved" }
	/** `reloadFailed`: the rename is stored but the movements on screen could not be refreshed. */
	| { status: "renamed"; reloadFailed: boolean }
	/** `reloadFailed` is only present when movements moved, so the screen needed a refresh. */
	| { status: "deleted"; reloadFailed?: boolean }
	| { status: "failed"; message: string }
	/** No request left: another mutation already holds the single in-flight lock. */
	| { status: "busy" };

/**
 * Whether a settled mutation outcome owns the in-flight phase and must release it.
 *
 * `busy` is the one outcome that did not settle anything: no request left, because an earlier
 * attempt still holds the lock. Releasing the phase there would re-enable the submit and delete
 * controls while that attempt is unresolved, so the pending state has to stay and only the attempt
 * that owns the lock may clear it. Every other outcome — success and failure alike — belongs to
 * this attempt, so the phase is released for it and the surface can never stay locked forever.
 *
 * The decision lives here, next to the outcomes it reasons about, because this repository's test
 * harness has no DOM: as a pure function the invariant is executable instead of being a claim about
 * the component's source.
 */
export function shouldClearCategoryMutationPhase(outcome: CategoryMutationOutcome): boolean {
	return outcome.status !== "busy";
}

export type CategoryMutationSubmitter = (
	mutation: CategoryMutation,
) => Promise<CategoryMutationOutcome>;

export interface CategoryMutationSubmitterDeps {
	/** PUTs the category; rejects when the server refuses it. */
	upsertCategory: (payload: UpsertCategoryRequest) => Promise<UpsertCategoryResponse>;
	/** DELETEs the category by name (optionally moving its rules and movements); rejects on refusal. */
	deleteCategory: (name: string, reassignTo?: string | null) => Promise<DeleteCategoryResponse>;
	/** PATCHes the category's name and colour; rejects when the server refuses it. */
	renameCategory: (from: string, payload: UpsertCategoryRequest) => Promise<RenameCategoryResponse>;
	/**
	 * The dashboard handle's reload, or `null` while the financial summary has not published it. A
	 * rename rewrites the category of stored rules and movements, which the screen only reads when
	 * the period loads, so `null` is reported as a failed refresh, never as a refresh.
	 */
	reload: CounterpartyPeriodReload | null;
	/** The same single in-flight lock the movement dialogs and the Gmail sync use. */
	lock: InFlightLockRef;
}

/**
 * A rejection the API layer produced carries the server's own Spanish message
 * (`"name es obligatorio"`, `"color inválido"`, `"Category not found"`), which is user-facing and
 * must be shown as-is. Any other rejection is local, and its technical text is not written for the
 * user, so it is replaced with copy that names the operation instead of leaking an internal string.
 */
/** Warning shown when a change was stored but the movements on screen could not be refreshed. */
export const CATEGORY_RELOAD_FAILED_MESSAGE =
	"La categoría se actualizó, pero la lista de movimientos no se pudo actualizar y puede estar desactualizada. Actualiza la página para ver el estado real.";

export function getCategoryMutationFailureMessage(error: unknown): string {
	if (error instanceof ApiError && error.message.trim()) return error.message.trim();
	return CATEGORY_MUTATION_FAILURE_MESSAGE;
}

/**
 * Creates the submit callback the settings dialog awaits.
 *
 * Both decisions the lock protects are synchronous and happen before the first `await`: an invalid
 * draft or an empty delete name is refused without a request, and the lock is acquired before
 * anything leaves, so two clicks in the same tick can never issue two mutations — the second
 * reports `busy`. The lock is released on every settled attempt, so a failed mutation stays
 * retryable and never holds the surface hostage.
 */
export function createCategoryMutationSubmitter({
	upsertCategory,
	deleteCategory,
	renameCategory,
	reload,
	lock,
}: CategoryMutationSubmitterDeps): CategoryMutationSubmitter {
	/** Re-runs the period load; `true` when the screen could NOT be refreshed. */
	const reloadFailed = async () => {
		try {
			return reload === null || (await reload()) === false;
		} catch {
			return true;
		}
	};
	return async (mutation) => {
		if (mutation.type === "rename") {
			const from = normalizeCategoryName(mutation.from);
			if (!from) return { status: "failed", message: CATEGORY_NAME_REQUIRED_MESSAGE };
			const renameValidation = validateCategoryDraft(mutation.draft);
			if (!renameValidation.ok) return { status: "failed", message: renameValidation.message };
			if (!acquireInFlightLock(lock)) return { status: "busy" };
			try {
				await renameCategory(from, renameValidation.payload);
				return { status: "renamed", reloadFailed: await reloadFailed() };
			} catch (error) {
				return { status: "failed", message: getCategoryMutationFailureMessage(error) };
			} finally {
				releaseInFlightLock(lock);
			}
		}

		if (mutation.type === "delete") {
			const name = normalizeCategoryName(mutation.name);
			if (!name) return { status: "failed", message: CATEGORY_NAME_REQUIRED_MESSAGE };
			// A blank destination is not a destination: refuse it like a blank name instead of
			// silently turning it into "Sin categoría".
			const reassignTo =
				mutation.reassignTo === undefined || mutation.reassignTo === null
					? mutation.reassignTo
					: normalizeCategoryName(mutation.reassignTo);
			if (reassignTo === "") return { status: "failed", message: CATEGORY_NAME_REQUIRED_MESSAGE };
			if (!acquireInFlightLock(lock)) return { status: "busy" };
			try {
				await deleteCategory(name, reassignTo);
				// Moving movements rewrites what the screen shows; a plain delete changes nothing visible.
				if (reassignTo === undefined) return { status: "deleted" };
				return { status: "deleted", reloadFailed: await reloadFailed() };
			} catch (error) {
				return { status: "failed", message: getCategoryMutationFailureMessage(error) };
			} finally {
				releaseInFlightLock(lock);
			}
		}

		// The dialog validates for its inline message; this is the invariant that makes "no request
		// leaves for an invalid draft" true no matter which caller submits.
		const validation = validateCategoryDraft(mutation.draft);
		if (!validation.ok) return { status: "failed", message: validation.message };
		if (!acquireInFlightLock(lock)) return { status: "busy" };
		try {
			await upsertCategory(validation.payload);
			return { status: "saved" };
		} catch (error) {
			return { status: "failed", message: getCategoryMutationFailureMessage(error) };
		} finally {
			releaseInFlightLock(lock);
		}
	};
}
