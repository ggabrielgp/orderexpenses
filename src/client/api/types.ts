export interface SessionProfile {
	email: string;
	name?: string | null;
	picture?: string | null;
}

export interface SessionResponse {
	authenticated: boolean;
	profile: SessionProfile | null;
	gmail: {
		connected: boolean;
		connectUrl: string;
	};
	features: {
		financialCycleOnboarding: boolean;
	};
}

export interface GmailStatusResponse {
	hasCredentials: boolean;
	connected: boolean;
	activeEmail: string | null;
}

/** Response of `POST /api/gmail/disconnect` (`src/server.js`). */
export interface GmailDisconnectResponse {
	ok: boolean;
}

/**
 * Response of `POST /api/gmail/sync`.
 *
 * The shape depends on what the request asked for (`src/movements.js:95-113`): period mode — the
 * only mode this client asks for — always reports `outcome` and `failedCount`, because that is
 * where per-query failures are counted, while month mode reports neither and drops the failure
 * count entirely. `outcome` and `failedCount` are therefore optional rather than assumed: a reader
 * must never turn a response that cannot carry a partial verdict into a complete import.
 */
export interface GmailSyncResponse {
	query?: string;
	outcome?: "success" | "partial";
	scanned: number;
	/** Display-ready period rows, including manual movements, rules and overrides. */
	transactions: FinancialTransaction[];
	failedCount?: number;
	completedAt?: string | null;
	/** Bank emails the server could not read; absent when there were none. */
	unrecognizedEmails?: UnrecognizedEmails;
}

/**
 * Bank emails the parser could not turn into a movement. `count` is the deduplicated total; `items`
 * lists at most 20 of them, newest first, with no body or amounts. Optional wherever it appears: the
 * server omits it when there are none, and cached dashboard entries from older builds lack it.
 */
export interface UnrecognizedEmails {
	count: number;
	items: UnrecognizedEmail[];
}

export interface UnrecognizedEmail {
	subject: string;
	receivedAt: string | null;
}

export interface FinancialPeriod {
	startDate: string;
	endDateExclusive: string;
}

/**
 * The server never persists or answers the amounts: `incomeAmount`, `actualBalance` and `actualBalanceAt` come
 * back `null` and the dashboard takes them from the browser store (`cycleAmounts.ts`) instead.
 */
export interface FinancialCycleResponse {
	selectedPeriod: FinancialPeriod | null;
	incomeAmount: number | null;
	completedAt: string | null;
	actualBalance?: number | null;
	actualBalanceAt?: string | null;
}

/** `PUT /api/financial-cycle` body. The income is browser-only and is never part of it. */
export interface UpdateFinancialCycleRequest {
	selectedPeriod: FinancialPeriod;
}

/**
 * Response of `POST /api/financial-cycle/complete` (`src/server.js:408-472`).
 *
 * The four outcomes are facts the UI has to state, so they are one discriminated union rather than a body of
 * optional fields: only `success` carries a `completedAt`, and the other three carry the server's own
 * `retryable: true` with `completedAt: null`. Only for `partial` and `disconnected`, both answered before the write,
 * is that value the server's report that it recorded no closure; the 502's catch also wraps the upsert and the
 * read-back behind it (`src/server.js:430-471`, `src/db.js:176-181`), so its copy must not repeat it. `transactions`
 * is the count the server reports, not a list of movements (`src/server.js:463`). The `action` of a disconnected
 * account is carried for contract fidelity; the React surface routes the user to its own consent-gated control
 * instead.
 */
export type CompleteFinancialCycleResponse =
	| { outcome: "success"; scanned: number; transactions: number; completedAt: string }
	| { outcome: "partial"; scanned: number; transactions: number; failedCount: number; retryable: true; completedAt: null }
	| { outcome: "disconnected"; action: { label: string; href: string }; retryable: true; completedAt: null }
	| { outcome: "error"; retryable: true; completedAt: null };

export interface FinancialTransaction {
	/** Stable movement identity used by the mutation routes. */
	id?: string;
	source?: string;
	status?: FinancialTransactionStatus;
	/** True for rows stored in the manual ledger; Gmail-derived rows report false. */
	isManual?: boolean;
	amount: unknown;
	direction: unknown;
	kind: unknown;
	occurredAt?: unknown;
	counterparty?: unknown;
	description?: unknown;
	category?: unknown;
}

/**
 * Movement status as the server can emit it. Known values are `manual` (rows stored
 * in the manual ledger), `edited` (Gmail rows overridden through the dashboard),
 * `detected` (parser default) and `needs_review` (parsed email with missing fields,
 * see `src/parser.js`). The space is open-ended rather than a closed union:
 * `sanitizePatch` (`src/server.js`) persists any status string sent through PATCH and
 * maps an empty value to `null`, so this is typed as an open string.
 */
export type FinancialTransactionStatus = string | null;

/**
 * Kind values offered by the manual create form. The legacy `kind` select also
 * offers `unknown` (`public/app.html`); that value is deliberately excluded because
 * a movement with an unknown kind is never a recognized expense and the create form
 * exists to record expenses and income.
 */
export type ManualExpenseKind = "purchase" | "transfer" | "payment" | "income";

/** Kind values that count as a recognized expense. */
export type RecognizedExpenseKind = "purchase" | "transfer" | "payment";

/** Kind used for a consolidated transfer between the user's own accounts. */
export type SelfTransferKind = "self_transfer";

/** Kinds the movements list can show, including self-transfers excluded from spending. */
export type ActivityMovementKind = RecognizedExpenseKind | SelfTransferKind;

export interface Category {
	name: string;
	color?: string;
	builtin?: boolean;
	/**
	 * Set by the server on a custom row that took a predetermined name: it keeps that name (only its
	 * colour changes) and deleting it brings the predetermined category back.
	 */
	shadowsBuiltin?: boolean;
}

export interface CategoriesResponse {
	categories: Category[];
}

/**
 * One stored counterparty category rule, as `GET /api/counterparty-rules` returns it
 * (`src/db.js:409-423`). The server applies these rules only when it loads movements, so the
 * `counterpartyKey` must be the exact key it computes for them (`normalizeCounterpartyKey`).
 */
export interface CounterpartyRule {
	counterpartyKey: string;
	displayName: string;
	category: string;
	createdAt?: string | null;
	updatedAt?: string | null;
}

export interface CounterpartyRulesResponse {
	rules: CounterpartyRule[];
}

/**
 * Body of `PUT /api/counterparty-rules`. An empty `category` is the documented clearing path: the
 * server deletes the rule instead of storing it (`src/server.js:213-218`).
 */
export interface UpsertCounterpartyRuleRequest {
	counterpartyKey: string;
	displayName: string;
	category: string;
}

/**
 * Response of `PUT /api/counterparty-rules`.
 *
 * The server answers one of two shapes (`src/server.js:205-223`) and they mean different things:
 * `{ rule }` when it stored the rule, and `{ ok: true, deleted: true }` when the empty category
 * cleared it. Modelled as a discriminated union instead of two optional fields, so a cleared rule
 * cannot be read as a saved one: `outcome` has to be narrowed before either payload is reachable,
 * and only the stored branch carries a rule at all.
 */
export type UpsertCounterpartyRuleResponse =
	| { outcome: "saved"; rule: CounterpartyRule }
	| { outcome: "cleared" };

/** Body of `PUT /api/categories`; the server normalizes both fields again on arrival. */
export interface UpsertCategoryRequest {
	name: string;
	color: string;
}

/**
 * Response of `PUT /api/categories`.
 *
 * It carries the single stored row — `{ name, color, createdAt, updatedAt }`
 * (`src/db.js:483-505`) — and never the merged catalog, so it has no `builtin` flag and must not
 * be treated as a catalog entry: only `GET /api/categories` reports provenance.
 */
export interface UpsertCategoryResponse {
	category: {
		name: string;
		color: string;
		createdAt?: string | null;
		updatedAt?: string | null;
	};
}

/** How many stored references a category rename (or reassigning delete) rewrote. */
export interface CategoryCascadeCounts {
	rules: number;
	manualMovements: number;
	overrides: number;
}

/**
 * Response of `PATCH /api/categories/:name`: the renamed row and what the new name was carried to.
 * Refusals (`404`, `409`, `400`) answer `{ error }` with a Spanish message instead.
 */
export interface RenameCategoryResponse {
	category: {
		name: string;
		color: string;
		createdAt?: string | null;
		updatedAt?: string | null;
	};
	updated: CategoryCascadeCounts;
}

/**
 * Response of `DELETE /api/categories/:name`. A category that does not exist is a 404 whose body
 * is `{ error: "Category not found" }`, not this shape. Without `reassignTo` it is exactly
 * `{ ok: true }`; with it, the counts of what moved (`restoredBuiltin` when the deleted row only
 * shadowed a predetermined name, so nothing moved).
 */
export interface DeleteCategoryResponse {
	ok: true;
	updated?: CategoryCascadeCounts;
	restoredBuiltin?: true;
}

export interface CreateManualExpenseRequest {
	occurredAt: string;
	amount: number;
	kind: ManualExpenseKind;
	direction: "outflow" | "inflow";
	counterparty: string | null;
	category: string | null;
	description: string | null;
}

export interface UpdateTransactionRequest {
	amount: number;
	kind: ManualExpenseKind | SelfTransferKind;
	direction: "outflow" | "inflow";
	counterparty: string | null;
	description: string | null;
	category: string | null;
	/** Manual rows keep `manual`; Gmail overrides are recorded as `edited`. */
	status: "manual" | "edited";
	/** Only manual movements may send a changed date; the original date defines the override month. */
	occurredAt?: string;
}

/**
 * Identifies the original movement record. Its original occurred date determines
 * the single month the server validates Gmail-derived mutations against.
 */
export interface MovementUpdateTarget {
	movementId: string;
	originalOccurredAt: string;
	isManual: boolean;
}

export interface TransactionsResponse {
	transactions: FinancialTransaction[];
	warning: string | null;
	unrecognizedEmails?: UnrecognizedEmails;
}

export interface FinancialDashboardData {
	cycle: FinancialCycleResponse;
	transactions: FinancialTransaction[];
	warning: string | null;
	unrecognizedEmails?: UnrecognizedEmails;
}
