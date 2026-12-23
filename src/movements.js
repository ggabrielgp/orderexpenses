import { createHash } from "node:crypto";

import { listBancoChileEmails } from "./gmail.js";
import {
	isInterbankSource,
	isStableBankSourceId,
	parseRegisteredEmail,
} from "./bank-registry.js";
import { normalizeEmailText } from "./parser.js";
import {
	getOverrides,
	listCounterpartyCategoryRules,
	listManualMovements,
	monthRange,
	upsertMovementOverride,
} from "./db.js";

export async function loadMovementsForMonth(
	userEmail,
	{ month, payTiming = "varies", limit = 200 } = {},
) {
	const result = await loadMovementsForMonthResult(userEmail, {
		month,
		payTiming,
		limit,
	});
	return result.movements;
}

export async function loadMovementsForMonthResult(
	userEmail,
	{ month, payTiming = "varies", limit = 200 } = {},
) {
	const manualMovements = await listManualMovements(userEmail, month);
	const {
		movements: gmailMovements,
		warning,
		unrecognizedEmails,
	} = await safeLoadGmailMovements(userEmail, {
		month,
		payTiming,
		limit,
	});
	const selectedMonthMovements = gmailMovements.filter((movement) =>
		isInMonth(movement.occurredAt, month),
	);
	const movements = await applyStoredCounterpartyRules(userEmail, [
		...selectedMonthMovements,
		...manualMovements,
	]);
	return {
		movements: await applyStoredOverrides(userEmail, movements),
		warning,
		unrecognizedEmails,
	};
}

export async function loadIncomeCandidateMovements(
	userEmail,
	{ month, payTiming = "varies", limit = 200 } = {},
) {
	const { movements: gmailMovements } = await safeLoadGmailMovements(
		userEmail,
		{
			month,
			payTiming,
			limit,
		},
	);
	const candidates = (
		await applyStoredOverrides(
			userEmail,
			await applyStoredCounterpartyRules(userEmail, gmailMovements),
		)
	)
		.filter(
			(movement) =>
				movement.direction === "inflow" &&
				hasKnownAmount(movement) &&
				Number(movement.amount) > 0,
		)
		.sort(
			(a, b) =>
				Number(b.amount) - Number(a.amount) ||
				String(b.occurredAt || "").localeCompare(String(a.occurredAt || "")),
		);
	return candidates.slice(0, 2);
}

export async function syncRuntimeMovements(
	userEmail,
	{ month, period, payTiming = "varies", limit } = {},
) {
	const { emails, query, failedCount = 0 } = await listBancoChileEmails(userEmail, {
		month,
		period,
		payTiming,
		limit,
	});
	const { movements: gmailMovements, unrecognized } = parseEmailsWithUnrecognized(emails);
	const unrecognizedEmails = summarizeUnrecognizedEmails(
		unrecognized.filter(unrecognizedInScope({ month, period })),
	);
	const selectedMovements = period
		? filterMovementsForPeriod(gmailMovements, period)
		: gmailMovements.filter((movement) => isInMonth(movement.occurredAt, month));
	const manualMovements = period
		? await loadManualMovementsForPeriod(userEmail, period)
		: await listManualMovements(userEmail, month);
	const movements = await applyStoredOverrides(
		userEmail,
		await applyStoredCounterpartyRules(userEmail, [
			...selectedMovements,
			...manualMovements,
		]),
	);
	return period
		? { query, ...toRangeSyncResult({ scanned: emails.length, transactions: movements, failedCount }), unrecognizedEmails }
		: { query, scanned: emails.length, transactions: movements, unrecognizedEmails };
}

export async function loadMovementsForPeriodResult(userEmail, period) {
	const manualMovements = await loadManualMovementsForPeriod(userEmail, period);
	const {
		movements: gmailMovements,
		warning,
		unrecognizedEmails,
	} = await safeLoadGmailMovements(userEmail, { period });
	const movements = await applyStoredCounterpartyRules(userEmail, [
		...filterMovementsForPeriod(gmailMovements, period),
		...manualMovements,
	]);
	return {
		movements: await applyStoredOverrides(userEmail, movements),
		warning,
		unrecognizedEmails,
	};
}

export function toRangeSyncResult({ scanned, transactions, failedCount = 0 }) {
	return failedCount > 0
		? { outcome: "partial", scanned, transactions, failedCount, completedAt: null }
		: { outcome: "success", scanned, transactions, failedCount: 0 };
}

export function filterMovementsForPeriod(movements, { startDate, endDateExclusive }) {
	return movements.filter((movement) => isInRange(movement.occurredAt, startDate, endDateExclusive));
}

async function safeLoadGmailMovements(userEmail, { month, period, payTiming, limit }) {
	try {
		const { emails } = await listBancoChileEmails(userEmail, {
				month,
				period,
			payTiming,
			limit,
		});
		const { movements, unrecognized } = parseEmailsWithUnrecognized(emails);
		return {
			movements,
			warning: null,
			unrecognizedEmails: summarizeUnrecognizedEmails(
				unrecognized.filter(unrecognizedInScope({ month, period })),
			),
		};
	} catch (error) {
		return {
			movements: [],
			unrecognizedEmails: summarizeUnrecognizedEmails([]),
			warning:
				error.status === 401
					? "Gmail no está conectado; se muestran solo movimientos manuales."
					: "No se pudo leer Gmail; se muestran solo movimientos manuales.",
		};
	}
}

/** Email subjects that only confirm a payment another email type already notified. */
export const CONFIRMATION_SUBJECTS = ["Comprobante de Pago"];
const DUPLICATE_WINDOW_MS = 2 * 60 * 1000;

const MAX_UNRECOGNIZED_LISTED = 20;

export function parseEmailsToMovements(emails) {
	return parseEmailsWithUnrecognized(emails).movements;
}

/**
 * Same movements as `parseEmailsToMovements`, plus the emails the parser could not understand:
 * no amount, or an unknown kind. Those never become movements; only their subject and received
 * date are kept (no body, no amounts).
 */
export function parseEmailsWithUnrecognized(emails) {
	const parsedEntries = [];
	const unrecognized = [];
	for (const email of emails) {
		const { bank, parsed } = parseRegisteredEmail(email.body, {
			subject: email.subject,
			from: email.from,
		});
		if (parsed.skipped) continue;
		if (parsed.amount == null || parsed.kind === "unknown") {
			unrecognized.push({ subject: email.subject ?? "", receivedAt: email.internalDate ?? null });
			continue;
		}
		if (bank.scope === "inflow" && parsed.direction !== "inflow") continue;
		const sourceId = isStableBankSourceId(parsed.sourceId)
			? parsed.sourceId
			: `gmail:${email.gmailId}`;
		const movement = markOwnAccountSelfTransfer(
			toRuntimeMovement({
				...parsed,
				source: bank.source,
				sourceId,
			}),
			email.body,
		);
		parsedEntries.push({ movement, email, order: parsedEntries.length });
	}
	const entriesByKey = new Map();
	for (const entry of consolidateSelfTransfers(parsedEntries)) {
		entriesByKey.set(entry.movement.movementKey, { ...entry, order: entriesByKey.size });
	}
	return {
		movements: dropCrossTypeDuplicates(dropInterbankInflowDuplicates([...entriesByKey.values()])),
		unrecognized,
	};
}

export const SELF_TRANSFER_KIND = "self_transfer";
export const SELF_TRANSFER_LABEL = "Traspaso propio";

/**
 * A self-transfer produces an outflow notice and an inflow notice that share one Banco de Chile
 * transaction id. `computeMovementKey` hashes `source + sourceId` without direction, so writing both
 * into `entriesByKey` would keep whichever Gmail returned last. Opposite-direction pairs are merged
 * into one "Traspaso propio" movement instead, independent of arrival order. Same-direction
 * duplicates still collapse by key, and non-colliding keys stay `source + sourceId` only.
 */
function consolidateSelfTransfers(entries) {
	const groups = new Map();
	for (const entry of entries) {
		const sourceId = entry.movement.sourceId;
		if (typeof sourceId !== "string" || !sourceId.startsWith("banco-chile:")) continue;
		const group = groups.get(sourceId) ?? [];
		group.push(entry);
		groups.set(sourceId, group);
	}
	const selfTransferIds = new Set();
	for (const [sourceId, group] of groups) {
		const directions = new Set(group.map((entry) => entry.movement.direction));
		if (directions.has("inflow") && directions.has("outflow")) selfTransferIds.add(sourceId);
	}
	if (selfTransferIds.size === 0) return entries;

	const emitted = new Set();
	const consolidated = [];
	for (const entry of entries) {
		const sourceId = entry.movement.sourceId;
		if (!selfTransferIds.has(sourceId)) {
			consolidated.push(entry);
			continue;
		}
		if (emitted.has(sourceId)) continue;
		emitted.add(sourceId);
		consolidated.push(toSelfTransferEntry(groups.get(sourceId)));
	}
	return consolidated;
}

function toSelfTransferEntry(group) {
	const outflow = group.find((entry) => entry.movement.direction === "outflow") ?? group[0];
	return {
		...outflow,
		movement: asSelfTransfer(outflow.movement),
	};
}

/**
 * A Transferencia a Terceros to the holder's own account at another bank produces only the
 * outgoing email. The greeting names the account holder and Destino names the recipient; both
 * stay in memory for this comparison and are never persisted. Matching requires every token of
 * the shorter name to appear in the longer one, and at least two shared tokens, so a relative
 * who only shares surnames stays a regular transfer.
 */
function markOwnAccountSelfTransfer(movement, body) {
	if (movement.direction !== "outflow" || movement.kind !== "transfer") return movement;
	const holder = extractAccountHolderName(body);
	const destination = movement.counterparty;
	if (!holder || !destination || !isOwnAccountNameMatch(holder, destination)) return movement;
	return asSelfTransfer(movement);
}

function asSelfTransfer(movement) {
	return {
		...movement,
		kind: SELF_TRANSFER_KIND,
		direction: "outflow",
		description: SELF_TRANSFER_LABEL,
	};
}

function extractAccountHolderName(body) {
	const text = normalizeEmailText(body);
	const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
	for (let index = 0; index < lines.length; index += 1) {
		const line = lines[index];
		const sameLine = line.match(
			/^estimad[oa](?:\s*\(\s*a\s*\))?[:\s]+(.+)$/i,
		);
		if (sameLine?.[1] && looksLikePersonName(sameLine[1])) return cleanPersonName(sameLine[1]);
		if (/^estimad[oa](?:\s*\(\s*a\s*\))?[:\s]*$/i.test(line)) {
			const next = lines[index + 1];
			if (next && looksLikePersonName(next)) return cleanPersonName(next);
		}
	}
	return null;
}

function looksLikePersonName(value) {
	const tokens = nameTokens(value);
	return tokens.length >= 2 && tokens.length <= 8;
}

function cleanPersonName(value) {
	return String(value).replace(/\s{2,}/g, " ").trim().slice(0, 120);
}

function nameTokens(value) {
	return String(value ?? "")
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9\s]/g, " ")
		.trim()
		.split(/\s+/)
		.filter(Boolean);
}

export function isOwnAccountNameMatch(holder, destination) {
	const holderTokens = nameTokens(holder);
	const destinationTokens = nameTokens(destination);
	if (holderTokens.length < 2 || destinationTokens.length < 2) return false;
	const [shorter, longer] =
		holderTokens.length <= destinationTokens.length
			? [holderTokens, destinationTokens]
			: [destinationTokens, holderTokens];
	const longerSet = new Set(longer);
	if (!shorter.every((token) => longerSet.has(token))) return false;
	return shorter.length >= 2;
}

/** Deduplicated count plus at most 20 `{ subject, receivedAt }` items, newest first. */
export function summarizeUnrecognizedEmails(unrecognized) {
	const unique = new Map();
	for (const { subject, receivedAt } of unrecognized) {
		const key = `${subject}\u0000${receivedAt}`;
		if (!unique.has(key)) unique.set(key, { subject, receivedAt });
	}
	const time = (item) => Date.parse(item.receivedAt ?? "") || Number.NEGATIVE_INFINITY;
	const items = [...unique.values()].sort((a, b) => time(b) - time(a) || 0);
	return { count: items.length, items: items.slice(0, MAX_UNRECOGNIZED_LISTED) };
}

/** Scopes an unrecognized email by the day it arrived in Chile, as movements are scoped by theirs. */
function unrecognizedInScope({ month, period }) {
	return ({ receivedAt }) => {
		const received = Date.parse(receivedAt ?? "");
		if (Number.isNaN(received)) return true;
		const local = new Date(received).toLocaleString("sv-SE", { timeZone: "America/Santiago" }).replace(" ", "T");
		if (period) return isInRange(local, period.startDate, period.endDateExclusive);
		return month ? isInMonth(local, month) : true;
	};
}

/**
 * The same payment can be notified by two different email types (e.g. "Cargo en Cuenta" and
 * "Comprobante de Pago"). Survivors are chosen by priority, independent of input order:
 * non-confirmation subjects first, then earlier-received, then first in input. A lower-priority
 * entry is dropped when it matches an already-kept one; survivors are returned untouched.
 */
function dropCrossTypeDuplicates(entries) {
	const confirmations = new Set(CONFIRMATION_SUBJECTS.map(normalizeSubject));
	const rank = (entry) => [
		confirmations.has(normalizeSubject(entry.email.subject)) ? 1 : 0,
		Date.parse(entry.email.internalDate ?? "") || Number.POSITIVE_INFINITY,
		entry.order,
	];
	const byPriority = [...entries].sort((a, b) => {
		const [ra, rb] = [rank(a), rank(b)];
		for (let i = 0; i < ra.length; i++) {
			if (ra[i] !== rb[i]) return ra[i] < rb[i] ? -1 : 1;
		}
		return 0;
	});
	const kept = [];
	for (const entry of byPriority) {
		if (!kept.some((other) => isCrossTypeDuplicate(other, entry))) kept.push(entry);
	}
	const keptSet = new Set(kept);
	return entries.filter((entry) => keptSet.has(entry)).map((entry) => entry.movement);
}

/**
 * An interbank incoming notice can coincide with a Banco de Chile (or another bank)
 * notice for the same credit. Other banks often omit the time of day, so matching
 * uses the calendar day, amount, and counterparty. Banco de Chile survivors keep
 * their existing `movementKey`.
 */
function dropInterbankInflowDuplicates(entries) {
	const rank = (entry) => [
		isInterbankSource(entry.movement.source) ? 1 : 0,
		Date.parse(entry.email.internalDate ?? "") || Number.POSITIVE_INFINITY,
		entry.order,
	];
	const byPriority = [...entries].sort((a, b) => {
		const [ra, rb] = [rank(a), rank(b)];
		for (let i = 0; i < ra.length; i++) {
			if (ra[i] !== rb[i]) return ra[i] < rb[i] ? -1 : 1;
		}
		return 0;
	});
	const kept = [];
	for (const entry of byPriority) {
		if (!kept.some((other) => isInterbankInflowDuplicate(other, entry))) kept.push(entry);
	}
	const keptSet = new Set(kept);
	return entries.filter((entry) => keptSet.has(entry));
}

function isInterbankInflowDuplicate(a, b) {
	const [x, y] = [a.movement, b.movement];
	if (x.direction !== "inflow" || y.direction !== "inflow") return false;
	if (!isInterbankSource(x.source) && !isInterbankSource(y.source)) return false;
	if (x.amount == null || x.amount !== y.amount) return false;
	const dayX = String(x.occurredAt ?? "").slice(0, 10);
	const dayY = String(y.occurredAt ?? "").slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(dayX) || dayX !== dayY) return false;
	const [nameX, nameY] = [normalizeDuplicateText(x.counterparty), normalizeDuplicateText(y.counterparty)];
	if (!nameX || !nameY) return false;
	return nameX.startsWith(nameY) || nameY.startsWith(nameX);
}

function isCrossTypeDuplicate(a, b) {
	if (normalizeSubject(a.email.subject) === normalizeSubject(b.email.subject)) return false;
	const [x, y] = [a.movement, b.movement];
	if (x.direction !== y.direction) return false;
	if (x.amount == null || x.amount !== y.amount) return false;
	const [timeX, timeY] = [Date.parse(x.occurredAt ?? ""), Date.parse(y.occurredAt ?? "")];
	if (Number.isNaN(timeX) || Number.isNaN(timeY)) return false;
	if (Math.abs(timeX - timeY) > DUPLICATE_WINDOW_MS) return false;
	const [nameX, nameY] = [normalizeDuplicateText(x.counterparty), normalizeDuplicateText(y.counterparty)];
	if (!nameX || !nameY) return false;
	return nameX.startsWith(nameY) || nameY.startsWith(nameX);
}

const normalizeSubject = (subject) => normalizeDuplicateText(subject);

function normalizeDuplicateText(value) {
	return String(value ?? "")
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/\s+/g, " ")
		.replace(/[\s.,;:\-_]+$/, "")
		.trim();
}

export function toRuntimeMovement(input) {
	const movementKey = computeMovementKey(input);
	const counterparty = input.counterparty ?? null;
	return {
		id: movementKey,
		movementKey,
		isManual: false,
		userEmail: input.userEmail ?? null,
		source: input.source ?? "gmail_banco_chile",
		sourceId: input.sourceId ?? null,
		occurredAt: input.occurredAt ?? null,
		amount: input.amount ?? null,
		currency: input.currency ?? "CLP",
		direction: input.direction ?? "outflow",
		kind: input.kind ?? "unknown",
		counterparty,
		counterpartyKey: normalizeCounterpartyKey(counterparty),
		description: input.description ?? null,
		category: input.category ?? null,
		confidence: input.confidence ?? 0.5,
		status: input.status ?? "detected",
		rawPreview: input.rawPreview ?? null,
		createdAt: input.createdAt ?? null,
		updatedAt: input.updatedAt ?? null,
	};
}

export function computeMovementKey(input) {
	if (input.movementKey) return String(input.movementKey);
	const source = normalizePart(input.source ?? "unknown");
	const sourceId = normalizePart(input.sourceId ?? "");
	if (sourceId) return `gm_${sha256(`${source}:${sourceId}`)}`;
	return `gm_${sha256(
		[
			source,
			input.occurredAt ?? "",
			input.amount ?? "",
			input.direction ?? "",
			input.kind ?? "",
			input.counterparty ?? "",
			input.description ?? "",
		]
			.map(normalizePart)
			.join("|"),
	)}`;
}

export function applyMovementOverrides(movements, overrides) {
	const overridesByKey = new Map(
		overrides.map((override) => [override.movementKey, override]),
	);
	return movements.flatMap((movement) => {
		if (movement.isManual) return [movement];
		const override = overridesByKey.get(movement.movementKey);
		if (!override) return [movement];
		if (override.hidden) return [];
		return [
			{
				...movement,
				...override.patch,
				id: movement.movementKey,
				movementKey: movement.movementKey,
				isManual: false,
				override: true,
			},
		];
	});
}

export function saveMovementOverride(userEmail, movementKey, patch) {
	return upsertMovementOverride(userEmail, movementKey, patch, false);
}

async function applyStoredOverrides(userEmail, movements) {
	return applyMovementOverrides(movements, await getOverrides(userEmail));
}

async function applyStoredCounterpartyRules(userEmail, movements) {
	const rules = await listCounterpartyCategoryRules(userEmail);
	return applyCounterpartyCategoryRules(movements, rules);
}

export function applyCounterpartyCategoryRules(movements, rules) {
	if (!rules?.length) {
		return movements.map((movement) => ({
			...movement,
			counterpartyKey:
				movement.counterpartyKey ??
				normalizeCounterpartyKey(movement.counterparty),
		}));
	}
	const ruleByKey = new Map(
		rules.map((rule) => [rule.counterpartyKey, rule.category]),
	);
	return movements.map((movement) => {
		const counterpartyKey =
			movement.counterpartyKey ??
			normalizeCounterpartyKey(movement.counterparty);
		const categoryRule = counterpartyKey
			? ruleByKey.get(counterpartyKey)
			: null;
		if (!categoryRule) {
			return {
				...movement,
				counterpartyKey,
			};
		}
		return {
			...movement,
			counterpartyKey,
			category: categoryRule,
		};
	});
}

function normalizePart(value) {
	return String(value ?? "")
		.trim()
		.toLowerCase()
		.replace(/\s+/g, " ");
}

export function normalizeCounterpartyKey(value) {
	const normalized = String(value ?? "")
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.trim()
		.replace(/\s+/g, " ");
	return normalized || "";
}

function sha256(value) {
	return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

function hasKnownAmount(movement) {
	return movement.amount !== null && Number.isFinite(Number(movement.amount));
}

function isInMonth(value, month) {
	if (!value) return false;
	const { start, end } = monthRange(month);
	return String(value) >= start && String(value) < end;
}

function isInRange(value, startDate, endDateExclusive) {
	const date = String(value ?? "").slice(0, 10);
	return date >= startDate && date < endDateExclusive;
}

async function loadManualMovementsForPeriod(userEmail, period) {
	const months = monthsForPeriod(period);
	const movements = (await Promise.all(months.map((month) => listManualMovements(userEmail, month)))).flat();
	return filterMovementsForPeriod(movements, period);
}

function monthsForPeriod({ startDate, endDateExclusive }) {
	const months = [];
	let [year, month] = startDate.slice(0, 7).split("-").map(Number);
	const endMonth = endDateExclusive.slice(0, 7);
	while (`${year}-${String(month).padStart(2, "0")}` <= endMonth) {
		months.push(`${year}-${String(month).padStart(2, "0")}`);
		month += 1;
		if (month === 13) {
			year += 1;
			month = 1;
		}
	}
	return months;
}
