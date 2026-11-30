import type { FinancialCycleResponse, FinancialPeriod } from "../../api/types";

/**
 * Browser-only cycle amounts (S1-S6 of odd/tasks/browser-cycle-amounts.md).
 *
 * The income and the actual account balance never reach the server database. They live in `localStorage`
 * under one key per signed-in account, keyed inside by the cycle's period, and are removed on sign-out.
 * Everything here is pure over an injected `Storage`-like object so it is provable without a DOM, and
 * every function degrades instead of throwing when storage is missing, denied, full or corrupt: the
 * dashboard then simply has no amounts, exactly like a cycle without income.
 */

const KEY_PREFIX = "gastos-controlados:cycle-amounts:v1:";

/** The subset of `Storage` this module needs, so tests can pass a fake. */
export interface CycleAmountsStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

export interface CycleAmounts {
	incomeAmount: number | null;
	actualBalance: number | null;
	actualBalanceAt: string | null;
}

/** Entries keyed by `cycleAmountsPeriodKey`. */
export type CycleAmountsStore = Record<string, CycleAmounts>;

type MaybeStorage = CycleAmountsStorage | null | undefined;

export const NO_CYCLE_AMOUNTS: CycleAmounts = Object.freeze({ incomeAmount: null, actualBalance: null, actualBalanceAt: null });

const normalizeEmail = (email: string): string => String(email ?? "").trim().toLowerCase();

/** `gastos-controlados:cycle-amounts:v1:<lowercased email>`; the sole identity is the session email. */
export const cycleAmountsKey = (email: string): string => `${KEY_PREFIX}${normalizeEmail(email)}`;

/** `<startDate>|<endDateExclusive>`. */
export const cycleAmountsPeriodKey = (period: FinancialPeriod): string =>
	`${period.startDate}|${period.endDateExclusive}`;

const asInteger = (value: unknown): number | null =>
	typeof value === "number" && Number.isSafeInteger(value) ? value : null;
const asTimestamp = (value: unknown): string | null =>
	typeof value === "string" && value !== "" ? value : null;

/** A stored or received entry, with every field of the wrong type turned into `null`. */
function normalizeAmounts(value: unknown): CycleAmounts | null {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
	const raw = value as Record<string, unknown>;
	const actualBalance = asInteger(raw.actualBalance);
	return {
		incomeAmount: asInteger(raw.incomeAmount),
		actualBalance,
		// A timestamp without a balance describes nothing.
		actualBalanceAt: actualBalance === null ? null : asTimestamp(raw.actualBalanceAt),
	};
}

const isEmpty = (amounts: CycleAmounts): boolean =>
	amounts.incomeAmount === null && amounts.actualBalance === null;

/** The user's store, or `{}` when it is absent, unreadable, corrupt or the account is unknown. */
export function readCycleAmounts(storage: MaybeStorage, email: string): CycleAmountsStore {
	if (!storage || !normalizeEmail(email)) return {};
	let serialized: string | null;
	try {
		serialized = storage.getItem(cycleAmountsKey(email));
	} catch {
		return {};
	}
	if (serialized === null) return {};
	let parsed: unknown;
	try {
		parsed = JSON.parse(serialized);
	} catch {
		return {};
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
	const result: CycleAmountsStore = {};
	for (const [key, value] of Object.entries(parsed)) {
		const amounts = normalizeAmounts(value);
		if (amounts && !isEmpty(amounts)) result[key] = amounts;
	}
	return result;
}

/** Writes the whole store and confirms it by reading it back; `false` when nothing was kept. */
function persist(storage: MaybeStorage, email: string, next: CycleAmountsStore): boolean {
	if (!storage || !normalizeEmail(email)) return false;
	const key = cycleAmountsKey(email);
	try {
		const serialized = JSON.stringify(next);
		storage.setItem(key, serialized);
		return storage.getItem(key) === serialized;
	} catch {
		return false;
	}
}

export interface CycleAmountsUpdate {
	/** Whether the browser kept the write. The returned `store` is the merged result either way. */
	persisted: boolean;
	store: CycleAmountsStore;
}

/**
 * Merges `patch` into one period's entry and stores the result. The patch only touches the fields it
 * names; an entry left with no income and no balance is dropped. `base` is the in-memory store used when
 * the browser has none to read, so the values still show for the life of the page when storage is denied.
 */
export function updateCycleAmounts(
	storage: MaybeStorage,
	email: string,
	period: FinancialPeriod,
	patch: Partial<CycleAmounts>,
	base: CycleAmountsStore = {},
): CycleAmountsUpdate {
	const stored = storage ? readCycleAmountsOr(storage, email, base) : base;
	const apply = (current: CycleAmountsStore): CycleAmountsStore => {
		const key = cycleAmountsPeriodKey(period);
		const merged: CycleAmounts = { ...(current[key] ?? NO_CYCLE_AMOUNTS), ...patch };
		const next: CycleAmountsStore = { ...current };
		if (isEmpty(merged)) delete next[key];
		else next[key] = { ...merged, actualBalanceAt: merged.actualBalance === null ? null : merged.actualBalanceAt };
		return next;
	};
	const store = apply(stored);
	if (persist(storage, email, store)) return { persisted: true, store };
	// Nothing was kept, so the page's own copy stays the source of what it shows.
	return { persisted: false, store: apply({ ...base, ...stored }) };
}

/** Reads the browser's store; when it cannot be read at all the caller's in-memory copy stands in. */
function readCycleAmountsOr(storage: CycleAmountsStorage, email: string, fallback: CycleAmountsStore): CycleAmountsStore {
	try {
		storage.getItem(cycleAmountsKey(email));
	} catch {
		return fallback;
	}
	return readCycleAmounts(storage, email);
}

/** Saves or clears the actual balance; the reconciliation reads `actualBalanceAt` as "last cut". */
export function saveActualBalance(
	storage: MaybeStorage,
	email: string,
	period: FinancialPeriod,
	actualBalance: number | null,
	now: Date = new Date(),
	base: CycleAmountsStore = {},
): CycleAmountsUpdate {
	return updateCycleAmounts(
		storage,
		email,
		period,
		{ actualBalance, actualBalanceAt: actualBalance === null ? null : now.toISOString() },
		base,
	);
}

/** Sign-out: removes only this account's entry. Storage that fails is left as it is. */
export function clearCycleAmounts(storage: MaybeStorage, email: string): void {
	if (!storage || !normalizeEmail(email)) return;
	try {
		storage.removeItem(cycleAmountsKey(email));
	} catch {
		// Nothing more can be done for a denied storage.
	}
}

/** The parts of `Storage` needed to find every account's entry. */
export interface EnumerableStorage extends CycleAmountsStorage {
	readonly length: number;
	key(index: number): string | null;
}

/**
 * No session (expired, signed out elsewhere, or `/auth/logout` visited directly): remove every account's
 * amounts, so sign-out ends them even without the "Cerrar sesión" click. Other keys are untouched.
 */
export function clearAllCycleAmounts(storage: EnumerableStorage | null | undefined): void {
	if (!storage) return;
	try {
		const keys: string[] = [];
		for (let index = 0; index < storage.length; index += 1) {
			const key = storage.key(index);
			if (key?.startsWith(KEY_PREFIX)) keys.push(key);
		}
		for (const key of keys) storage.removeItem(key);
	} catch {
		// Nothing more can be done for a denied storage.
	}
}

/**
 * The cycle as the dashboard uses it: the server's period and closure, with the amounts of that period
 * taken from the browser only. Whatever amounts the server sent are ignored, so a stale response or
 * cache entry can never show a value the browser does not hold.
 */
export function overlayCycleAmounts(cycle: FinancialCycleResponse, store: CycleAmountsStore): FinancialCycleResponse {
	const amounts = cycle.selectedPeriod ? store[cycleAmountsPeriodKey(cycle.selectedPeriod)] : undefined;
	return {
		...cycle,
		incomeAmount: amounts?.incomeAmount ?? null,
		actualBalance: amounts?.actualBalance ?? null,
		actualBalanceAt: amounts?.actualBalanceAt ?? null,
	};
}
