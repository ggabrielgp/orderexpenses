import type { FinancialTransaction } from "../../api/types";
import { normalizeCounterpartyKey } from "./counterpartyRules";

/**
 * How the loaded cycle uses each category and counterparty.
 *
 * The settings surface has no server endpoint that counts affected movements, so it reads the
 * movements the dashboard already loaded for the configured cycle. The counts are therefore
 * "in this cycle", never totals, and the copy says so. `null` means no cycle is loaded, which the
 * surface renders as no count at all instead of a misleading zero.
 */
export type SettingsUsage = {
	/** Normalized counterparty key → the most frequent display name and its movement count. */
	byCounterparty: Map<string, { name: string; count: number }>;
	/** Lowercased, whitespace-collapsed category name → movement count. */
	byCategory: Map<string, number>;
};

export const MAX_COUNTERPARTY_SUGGESTIONS = 50;

export function getCategoryUsageKey(name: unknown): string {
	return String(name ?? "")
		.trim()
		.replace(/\s+/g, " ")
		.toLowerCase();
}

export function summarizeSettingsUsage(
	transactions: readonly FinancialTransaction[] | null | undefined,
): SettingsUsage | null {
	if (!transactions) return null;
	const byCategory = new Map<string, number>();
	const counterparties = new Map<string, { names: Map<string, number>; count: number }>();
	for (const transaction of transactions) {
		const category = getCategoryUsageKey(
			typeof transaction?.category === "string" ? transaction.category : "",
		);
		if (category) byCategory.set(category, (byCategory.get(category) ?? 0) + 1);
		const rawName = typeof transaction?.counterparty === "string" ? transaction.counterparty.trim() : "";
		const key = normalizeCounterpartyKey(rawName);
		if (!key) continue;
		const entry = counterparties.get(key) ?? { names: new Map<string, number>(), count: 0 };
		entry.count += 1;
		entry.names.set(rawName, (entry.names.get(rawName) ?? 0) + 1);
		counterparties.set(key, entry);
	}
	const byCounterparty = new Map<string, { name: string; count: number }>();
	for (const [key, entry] of counterparties) {
		let name = key;
		let best = 0;
		for (const [candidate, seen] of entry.names) {
			if (seen > best) {
				name = candidate;
				best = seen;
			}
		}
		byCounterparty.set(key, { name, count: entry.count });
	}
	return { byCounterparty, byCategory };
}

/**
 * Counterparties worth suggesting in the rule form: the cycle's real counterparties without a rule,
 * most frequent first, so typing a key that never matches anything becomes the exception.
 */
export function getCounterpartySuggestions(
	usage: SettingsUsage | null,
	ruledKeys: ReadonlySet<string>,
): string[] {
	if (!usage) return [];
	return [...usage.byCounterparty.entries()]
		.filter(([key]) => !ruledKeys.has(key))
		.sort((a, b) => b[1].count - a[1].count || a[1].name.localeCompare(b[1].name, "es"))
		.slice(0, MAX_COUNTERPARTY_SUGGESTIONS)
		.map(([, entry]) => entry.name);
}

/** Copy for a movement count in the loaded cycle; `null` when no cycle is loaded. */
export function formatCycleUsage(count: number | null): string | null {
	if (count === null) return null;
	if (count === 0) return "Sin movimientos en este ciclo";
	return count === 1 ? "1 movimiento en este ciclo" : `${count} movimientos en este ciclo`;
}
