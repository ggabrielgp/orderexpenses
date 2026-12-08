import { randomUUID } from "node:crypto";
import { access, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { parseBancoChileEmail } from "./parser.js";
import { withServerTiming } from "./server-timing.js";
import {
	disconnectGoogle,
	getAuthUrl,
	getSessionUserProfile,
	hasGoogleCredentials,
	hasGoogleToken,
	saveTokenFromCode,
} from "./gmail.js";

import {
	clearSessionUser,
	createSession,
	deleteCounterpartyCategoryRule,
	deleteManualMovement,
	deleteUserCategory,
	deleteUserCategoryReassigning,
	ensureDbInitialized,
	getSession,
	completeFinancialCyclePeriod,
	getFinancialCyclePeriod,
	getFinancialCycleSettings,
	hideMovement,
	insertManualMovement,
	listCounterpartyCategoryRules,
	listUserCategories,
	renameUserCategory,
	sessionExpiryTime,
	touchSession,
	updateManualMovement,
	upsertCounterpartyCategoryRule,
	upsertUserCategory,
	upsertFinancialCycleSettings,
} from "./db.js";
import { ReviewPeriod } from "./shared/review-period.js";
import {
	loadIncomeCandidateMovements,
	loadMovementsForPeriodResult,
	loadMovementsForMonthResult,
	normalizeCounterpartyKey,
	saveMovementOverride,
	syncRuntimeMovements,
	toRuntimeMovement,
} from "./movements.js";

const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? "127.0.0.1";
if (!isLoopbackHost(HOST) && process.env.ALLOW_UNSAFE_HOST !== "true") {
	throw new Error(
		`Refusing to bind to ${HOST}. This app contains local finance/Gmail data. Use HOST=127.0.0.1 or set ALLOW_UNSAFE_HOST=true only if you understand the risk.`,
	);
}
const MAX_BODY_BYTES = 256 * 1024;
const PUBLIC_DIR = join(process.cwd(), "public");
const VITE_DIST_DIR = join(process.cwd(), "dist");
const SHARED_DIR = join(process.cwd(), "src", "shared");
const SESSION_COOKIE_NAME =
	process.env.SESSION_COOKIE_NAME ?? "finance_session";
const configuredTtl = process.env.SESSION_TTL_DAYS ?? "30";
const SESSION_TTL_MS = /^\+?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(configuredTtl.trim())
	? Number(configuredTtl) * 24 * 60 * 60 * 1000
	: NaN;
// Validate at startup and again at creation: the Date range depends on the clock.
configuredSessionDeadline();

function configuredSessionDeadline() {
	const now = Date.now();
	const deadline = new Date(now + SESSION_TTL_MS);
	if (!Number.isFinite(SESSION_TTL_MS) || SESSION_TTL_MS <= 0 ||
		!Number.isFinite(deadline.getTime()) || deadline.getTime() <= now) {
		throw new Error(
			"Invalid SESSION_TTL_DAYS: use a finite positive number of days with a representable future deadline (e.g. 30 or 0.5); omit the variable for the 30-day default.",
		);
	}
	return deadline.toISOString();
}
const APP_BASE_URL = process.env.APP_BASE_URL ?? null;

const DEFAULT_CATEGORIES = [
	{ name: "Supermercado", color: "#16a34a", builtin: true },
	{ name: "Comida", color: "#f97316", builtin: true },
	{ name: "Transporte", color: "#2563eb", builtin: true },
	{ name: "Salud", color: "#dc2626", builtin: true },
	{ name: "Educación", color: "#7c3aed", builtin: true },
	{ name: "Servicios", color: "#0891b2", builtin: true },
	{ name: "Entretenimiento", color: "#db2777", builtin: true },
	{ name: "Ocio", color: "#a855f7", builtin: true },
	{ name: "Hogar", color: "#65a30d", builtin: true },
	{ name: "Transferencias", color: "#64748b", builtin: true },
	{ name: "Suscripciones", color: "#9333ea", builtin: true },
	{ name: "Otros", color: "#475569", builtin: true },
];

const mimeTypes = {
	".html": "text/html; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".json": "application/json; charset=utf-8",
};

export default async function handleRequest(req, res) {
	try {
		const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
		if (req.method === "GET") {
			const redirect = resolveStaticRedirect(url.pathname, url.searchParams);
			if (redirect) {
				res.writeHead(302, { location: redirect });
				return res.end();
			}
		}
		if (isStaticRequest(url.pathname, req.method)) {
			return await serveStatic(url, res);
		}

		await ensureDbInitialized();
		guardMutationRequest(req);
		const session = await getOrCreateSession(req, res);
		if (url.pathname === "/api/session/profile" && req.method === "GET") {
			const profile = await getSessionUserProfile(session);
			return sendJson(res, {
				authenticated: Boolean(profile?.email),
				profile: profile ?? null,
				gmail: {
					connected: Boolean(
						session.userEmail && (await hasGoogleToken(session.userEmail)),
					),
					connectUrl: "/auth/google",
				},
				features: { financialCycleOnboarding: true },
			});
		}
		if (
			url.pathname === "/api/financial-cycle" ||
			url.pathname === "/api/financial-cycle/complete"
		) {
			const user = await requireActiveUser(session);
			const result = await dispatchFinancialCycleRequest({
				pathname: url.pathname,
				method: req.method,
				user,
				readBody: () => readJson(req),
				api: createFinancialCycleApi({
					isConnected: hasGoogleToken,
					read: getFinancialCycleSettings,
					readPeriod: getFinancialCyclePeriod,
					write: upsertFinancialCycleSettings,
					complete: completeFinancialCyclePeriod,
					syncPeriod: syncFinancialCyclePeriod,
				}),
			});
			if (result) return sendJson(res, result.body, result.status);
		}

		if (url.pathname === "/api/transactions" && req.method === "GET") {
			const user = await getSessionUserProfile(session);
			const month = normalizeMonthParam(url.searchParams.get("month"));
			if (!user?.email) return sendJson(res, { transactions: [] });
			const period = financialCyclePeriodFromQuery(url.searchParams);
			const { result, serverTiming } = await withServerTiming(() => period
				? loadMovementsForPeriodResult(user.email, period)
				: loadMovementsForMonthResult(user.email, {
						month,
						payTiming: url.searchParams.get("payTiming") ?? "varies",
					}));
			res.setHeader("Server-Timing", serverTiming);
			return sendJson(res, {
				transactions: result.movements,
				warning: result.warning,
				// Absent when nothing was unrecognized, so the common response keeps its shape.
				...(result.unrecognizedEmails?.count > 0
					? { unrecognizedEmails: result.unrecognizedEmails }
					: {}),
			});
		}

		if (url.pathname === "/api/income-candidates" && req.method === "GET") {
			const user = await getSessionUserProfile(session);
			const month = normalizeMonthParam(url.searchParams.get("month"));
			const payTiming = url.searchParams.get("payTiming") ?? "varies";
			return sendJson(res, {
				candidates: user?.email
					? await loadIncomeCandidateMovements(user.email, { month, payTiming })
					: [],
			});
		}

		if (url.pathname === "/api/transactions" && req.method === "POST") {
			const user = await requireActiveUser(session);
			const body = await readJson(req);
			const transaction = await insertManualMovement(
				createManualTransaction(body),
				user.email,
			);
			return sendJson(res, { transaction }, 201);
		}

		if (url.pathname === "/api/categories" && req.method === "GET") {
			const user = await requireActiveUser(session);
			return sendJson(res, {
				categories: mergeCategories(await listUserCategories(user.email)),
			});
		}

		if (url.pathname === "/api/categories" && req.method === "PUT") {
			const user = await requireActiveUser(session);
			const body = await readJson(req);
			const name = normalizeCategoryName(body.name);
			if (!name) throw httpError(400, "name es obligatorio");
			const color = normalizeCategoryColor(body.color);
			if (!color) throw httpError(400, "color inválido");
			const category = await upsertUserCategory(user.email, { name, color });
			return sendJson(res, { category });
		}

		const categoryMatch = url.pathname.match(/^\/api\/categories\/([^/]+)$/);
		if (categoryMatch && req.method === "PATCH") {
			const user = await requireActiveUser(session);
			const body = await readJson(req);
			const from = normalizeCategoryName(decodeURIComponent(categoryMatch[1]));
			const name = normalizeCategoryName(body.name);
			if (!name) throw httpError(400, "name es obligatorio");
			const color = normalizeCategoryColor(body.color);
			if (!color) throw httpError(400, "color inválido");
			const customCategories = await listUserCategories(user.email);
			if (!from || !customCategories.some((row) => row.name === from)) {
				throw httpError(404, "No se encontró la categoría.");
			}
			// The name may only change for a custom row; keeping the same name (even with another
			// case or spacing) is a colour update and is always allowed.
			if (name.toLowerCase() !== from.toLowerCase()) {
				if (isBuiltinCategoryName(from)) {
					throw httpError(400, "Las categorías predeterminadas no se pueden renombrar.");
				}
				if (
					isBuiltinCategoryName(name) ||
					customCategories.some((row) => row.name.toLowerCase() === name.toLowerCase())
				) {
					throw httpError(409, "Ya existe una categoría con ese nombre.");
				}
			}
			const result = await renameUserCategory(user.email, from, { name, color });
			if (result.status === "not_found") throw httpError(404, "No se encontró la categoría.");
			if (result.status === "conflict") {
				throw httpError(409, "Ya existe una categoría con ese nombre.");
			}
			return sendJson(res, { category: result.category, updated: result.updated });
		}
		if (categoryMatch && req.method === "DELETE") {
			const user = await requireActiveUser(session);
			const name = normalizeCategoryName(decodeURIComponent(categoryMatch[1]));
			if (!name) throw httpError(400, "name inválido");
			// Optional `reassignTo` (query or JSON body): a catalog category name moves what used the
			// deleted category there; an empty value (or null) means "Sin categoría". Absent keeps the
			// historical behaviour: only the row is removed.
			const body = await readOptionalJson(req);
			const choice = readReassignChoice(url.searchParams, body);
			if (choice === undefined) {
				const deleted = await deleteUserCategory(user.email, name);
				if (!deleted) return sendJson(res, { error: "Category not found" }, 404);
				return sendJson(res, { ok: true });
			}
			const customCategories = await listUserCategories(user.email);
			if (!customCategories.some((row) => row.name === name)) {
				return sendJson(res, { error: "Category not found" }, 404);
			}
			// A custom row that took a predetermined name: deleting it brings the builtin back, so
			// nothing was ever pointing at a name that disappears and nothing is reassigned.
			if (isBuiltinCategoryName(name)) {
				await deleteUserCategory(user.email, name);
				return sendJson(res, {
					ok: true,
					updated: { rules: 0, manualMovements: 0, overrides: 0 },
					restoredBuiltin: true,
				});
			}
			let target = null;
			if (choice !== null) {
				const key = choice.toLowerCase();
				if (key === name.toLowerCase()) {
					throw httpError(400, "Elige una categoría de destino distinta de la que eliminas.");
				}
				const catalogEntry = mergeCategories(customCategories).find(
					(category) => category.name.toLowerCase() === key,
				);
				if (!catalogEntry) throw httpError(400, "La categoría de destino no existe.");
				target = catalogEntry.name;
			}
			const result = await deleteUserCategoryReassigning(user.email, name, { target });
			if (!result.deleted) return sendJson(res, { error: "Category not found" }, 404);
			return sendJson(res, { ok: true, updated: result.updated });
		}

		if (url.pathname === "/api/counterparty-rules" && req.method === "GET") {
			const user = await requireActiveUser(session);
			return sendJson(res, {
				rules: await listCounterpartyCategoryRules(user.email),
			});
		}

		if (url.pathname === "/api/counterparty-rules" && req.method === "PUT") {
			const user = await requireActiveUser(session);
			const body = await readJson(req);
			const counterpartyKey = normalizeCounterpartyKey(body.counterpartyKey);
			if (!counterpartyKey) {
				throw httpError(400, "counterpartyKey es obligatorio");
			}
			const category = String(body.category ?? "").trim();
			if (!category) {
				await deleteCounterpartyCategoryRule(user.email, counterpartyKey);
				return sendJson(res, { ok: true, deleted: true });
			}
			const displayName = String(body.displayName ?? "").trim() || counterpartyKey;
			const rule = await upsertCounterpartyCategoryRule(user.email, {
				counterpartyKey,
				displayName,
				category,
			});
			return sendJson(res, { rule });
		}

		const ruleMatch = url.pathname.match(/^\/api\/counterparty-rules\/([^/]+)$/);
		if (ruleMatch && req.method === "DELETE") {
			const user = await requireActiveUser(session);
			const counterpartyKey = normalizeCounterpartyKey(
				decodeURIComponent(ruleMatch[1]),
			);
			if (!counterpartyKey)
				return sendJson(res, { error: "counterpartyKey inválido" }, 400);
			const deleted = await deleteCounterpartyCategoryRule(
				user.email,
				counterpartyKey,
			);
			if (!deleted) return sendJson(res, { error: "Rule not found" }, 404);
			return sendJson(res, { ok: true });
		}

		if (url.pathname === "/api/gmail/status" && req.method === "GET") {
			const profile = await getSessionUserProfile(session);
			return sendJson(res, {
				hasCredentials: hasGoogleCredentials(),
				connected: Boolean(
					session.userEmail && (await hasGoogleToken(session.userEmail)),
				),
				activeEmail: profile?.email ?? session.userEmail ?? null,
			});
		}

		if (url.pathname === "/api/gmail/profile" && req.method === "GET") {
			const profile = await getSessionUserProfile(session);
			return sendJson(res, profile ?? { connected: false });
		}

		if (url.pathname === "/api/gmail/disconnect") {
			if (req.method !== "POST") {
				return sendJson(res, { error: "Use POST to disconnect Gmail" }, 405);
			}
			if (session.userEmail) await disconnectGoogle(session.userEmail);
			await clearSessionUser(session.sessionId);
			return sendJson(res, { ok: true });
		}

		if (isAuthPath(url.pathname, "/google") && req.method === "GET") {
			res.writeHead(302, { location: await getAuthUrl(session.sessionId, url.searchParams.get("returnOrigin")) });
			return res.end();
		}

		if (isAuthPath(url.pathname, "/google/callback") && req.method === "GET") {
			const oauthError = url.searchParams.get("error");
			if (oauthError) throw httpError(400, `Google OAuth error: ${oauthError}`);
			const code = url.searchParams.get("code");
			const state = url.searchParams.get("state");
			if (!code) throw httpError(400, "Missing OAuth code");
			const result = await saveTokenFromCode(code, state);
			const callbackSession = await getSession(result.sessionId);
			if (!refreshSessionCookie(res, callbackSession)) {
				throw httpError(401, "La sesión expiró; vuelve a iniciar sesión.");
			}
			res.writeHead(302, { location: `${result.returnOrigin ?? ""}/app?gmail=connected` });
			return res.end();
		}

		// The authorized sign-out route. It drops only the session's user association and returns
		// the unauthenticated app route, so the session row, its cookie and the stored finance/Gmail
		// data all survive: signing out never deletes data and never touches Google credentials.
		if (isAuthPath(url.pathname, "/logout") && req.method === "GET") {
			await clearSessionUser(session.sessionId);
			res.writeHead(302, { location: "/app" });
			return res.end();
		}

		if (url.pathname === "/api/gmail/sync" && req.method === "POST") {
			const user = await requireActiveUser(session);
			const body = await readJson(req);
			const { unrecognizedEmails, ...result } = await syncGmail(body, user.email);
			return sendJson(res, {
				...result,
				...(unrecognizedEmails?.count > 0 ? { unrecognizedEmails } : {}),
			});
		}

		if (url.pathname === "/api/parse" && req.method === "POST") {
			await requireActiveUser(session);
			const body = await readJson(req);
			const parsed = parseBancoChileEmail(body.rawEmail, {
				subject: body.subject,
			});
			const transaction = toRuntimeMovement({
				...parsed,
				source: "manual_email_parse",
				sourceId: parsed.sourceId,
			});
			return sendJson(res, { transaction, parsed });
		}

		const updateMatch = url.pathname.match(/^\/api\/transactions\/([^/]+)$/);
		if (updateMatch && req.method === "PATCH") {
			const user = await requireActiveUser(session);
			const body = await readJson(req);
			const movementId = decodeURIComponent(updateMatch[1]);
			const patch = sanitizePatch(body);
			const transaction = movementId.startsWith("manual_")
				? await updateManualMovement(movementId, patch, user.email)
				: await saveExistingMovementOverride(user.email, movementId, patch, {
						month: normalizeMonthParam(url.searchParams.get("month") ?? body.month),
						payTiming: body.payTiming,
					});
			if (!transaction)
				return sendJson(res, { error: "Transaction not found" }, 404);
			return sendJson(res, { transaction });
		}

		if (updateMatch && req.method === "DELETE") {
			const user = await requireActiveUser(session);
			const body = await readOptionalJson(req);
			const movementId = decodeURIComponent(updateMatch[1]);
			const deleted = movementId.startsWith("manual_")
				? await deleteManualMovement(movementId, user.email)
				: await hideExistingMovement(user.email, movementId, {
						month: normalizeMonthParam(url.searchParams.get("month") ?? body.month),
						payTiming: body.payTiming,
					});
			if (!deleted) return sendJson(res, { error: "Transaction not found" }, 404);
			return sendJson(res, { ok: true });
		}

		return await serveStatic(url, res);
	} catch (error) {
		if (error.status)
			return sendJson(res, { error: error.message }, error.status);
		console.error(error);
		return sendJson(res, { error: "Internal server error" }, 500);
	}
}

export async function dispatchFinancialCycleRequest({
	pathname,
	method,
	user,
	sameOrigin = true,
	readBody,
	api,
}) {
	const allowedMethods =
		pathname === "/api/financial-cycle"
			? ["GET", "PUT"]
			: pathname === "/api/financial-cycle/complete"
				? ["POST"]
				: null;
	if (!allowedMethods) return null;
	if (!allowedMethods.includes(method))
		return financialCycleResponse(
			405,
			"method_not_allowed",
			"Unsupported financial-cycle route method",
		);
	if (method !== "GET" && !sameOrigin)
		return financialCycleResponse(
			403,
			"forbidden",
			"Same-origin request required",
		);
	return api({ pathname, method, user, body: ["PUT", "POST"].includes(method) ? await readBody() : null });
}

export function createFinancialCycleApi({
	isConnected,
	read,
	readPeriod = read,
	write,
	complete = write,
	syncPeriod = unavailableRangeSync,
}) {
	return async ({ pathname = "/api/financial-cycle", method, user, body, sameOrigin = true }) => {
		if (!user?.email)
			return financialCycleResponse(
				401,
				"unauthorized",
				"Authentication is required",
			);
		if (["PUT", "POST"].includes(method) && !sameOrigin)
			return financialCycleResponse(
				403,
				"forbidden",
				"Same-origin request required",
			);
		if (method === "GET")
			return {
				status: 200,
				body: withoutAmounts((await read(user.email)) ?? emptyFinancialCycle()),
			};
		if (method === "PUT") {
			const validation = validateFinancialCycle(body);
			if (validation.error) return validation.error;
			return {
				status: 200,
				body: withoutAmounts(await write(user.email, validation.value)),
			};
		}
		if (method !== "POST")
			return financialCycleResponse(
				405,
				"method_not_allowed",
				"Use GET, PUT, or POST",
			);
		const validation = validateFinancialCycle({
			selectedPeriod: body?.period,
		});
		if (validation.error) return validation.error;
		if (!(await isConnected(user.email))) {
			return {
				status: 409,
				body: {
					outcome: "disconnected",
					action: { label: "Connect with Google", href: "/auth/google" },
					retryable: true,
					completedAt: null,
				},
			};
		}
		try {
			const outcome = await syncPeriod(
				user.email,
				validation.value.selectedPeriod,
			);
			if (outcome.outcome === "partial") {
				return {
					status: 207,
					body: {
						outcome: "partial",
						scanned: outcome.scanned,
						transactions: outcome.transactions.length,
						failedCount: outcome.failedCount,
						retryable: true,
						completedAt: null,
					},
				};
			}
			const existing = await readPeriod(
				user.email,
				validation.value.selectedPeriod,
			);
			const completedAt = existing?.completedAt ?? new Date().toISOString();
			await complete(user.email, {
				...validation.value,
				incomeAmount: null,
				completedAt,
			});
			return {
				status: 200,
				body: {
					outcome: "success",
					scanned: outcome.scanned,
					transactions: outcome.transactions.length,
					completedAt,
				},
			};
		} catch {
			return {
				status: 502,
				body: { outcome: "error", retryable: true, completedAt: null },
			};
		}
	};
}

function validateFinancialCycle(body) {
	try {
		const selectedPeriod = ReviewPeriod.create(body?.selectedPeriod).toJSON();
		// Income stays in the browser: the server never validates nor stores it.
		return { value: { selectedPeriod, incomeAmount: null } };
	} catch (error) {
		const field = error.field ?? financialCycleErrorField(error.message);
		return {
			error: {
				status: 400,
				body: { error: { code: "invalid_input", message: error.message, field } },
			},
		};
	}
}

export function financialCyclePeriodFromQuery(searchParams) {
	const startDate = searchParams.get("startDate");
	const endDateExclusive = searchParams.get("endDateExclusive");
	if (!startDate && !endDateExclusive) return null;
	return ReviewPeriod.create({ startDate, endDateExclusive }).toJSON();
}

function withoutAmounts(cycle) {
	return {
		...cycle,
		incomeAmount: null,
		actualBalance: null,
		actualBalanceAt: null,
	};
}

function emptyFinancialCycle() {
	return {
		selectedPeriod: null,
		incomeAmount: null,
		completedAt: null,
		actualBalance: null,
		actualBalanceAt: null,
	};
}

function financialCycleErrorField(message) {
	if (/incomeAmount/.test(message)) return "incomeAmount";
	if (/startDate must be before/.test(message)) return "startDate";
	return /endDateExclusive/.test(message) ? "endDateExclusive" : "startDate";
}

async function unavailableRangeSync() {
	throw new Error("Financial-cycle range sync is not available until WU3");
}

function financialCycleResponse(status, code, message) {
	return { status, body: { error: { code, message } } };
}

if (process.env.VERCEL !== "1") {
	const server = createServer(handleRequest);
	server.listen(PORT, HOST, () => {
		console.log(`Finance MVP running at http://${HOST}:${PORT}`);
	});
}

async function readJson(req) {
	if (!String(req.headers["content-type"] ?? "").includes("application/json")) {
		throw httpError(415, "Content-Type must be application/json");
	}
	return readJsonBody(req);
}

async function readOptionalJson(req) {
	const contentType = String(req.headers["content-type"] ?? "");
	if (contentType && !contentType.includes("application/json")) {
		throw httpError(415, "Content-Type must be application/json");
	}
	return readJsonBody(req);
}

async function readJsonBody(req) {
	const chunks = [];
	let size = 0;

	for await (const chunk of req) {
		size += chunk.length;
		if (size > MAX_BODY_BYTES) throw httpError(413, "Request body is too large");
		chunks.push(chunk);
	}

	const raw = Buffer.concat(chunks).toString("utf8");
	try {
		return raw ? JSON.parse(raw) : {};
	} catch {
		throw httpError(400, "Invalid JSON body");
	}
}

async function syncGmail(body, userEmail) {
	const period = body.period ? ReviewPeriod.create(body.period).toJSON() : null;
	// A period result reused by the dashboard must cover the same range as its GET.
	// Keep the existing cap for month mode and callers that explicitly request a limit.
	const limit = period && body.limit == null
		? undefined
		: Math.min(Math.max(Number(body.limit ?? 200), 1), 200);
	return syncRuntimeMovements(userEmail, {
		limit,
		month: normalizeMonthParam(body.month),
		period,
		payTiming: body.payTiming,
	});
}

async function syncFinancialCyclePeriod(userEmail, period) {
	return syncRuntimeMovements(userEmail, { period });
}

async function saveExistingMovementOverride(
	userEmail,
	movementId,
	patch,
	options,
) {
	if (!(await runtimeMovementExists(userEmail, movementId, options)))
		return null;
	return await saveMovementOverride(userEmail, movementId, patch);
}

async function hideExistingMovement(userEmail, movementId, options) {
	if (!(await runtimeMovementExists(userEmail, movementId, options)))
		return false;
	await hideMovement(userEmail, movementId);
	return true;
}

async function runtimeMovementExists(userEmail, movementId, options) {
	const result = await loadMovementsForMonthResult(userEmail, options);
	return result.movements.some((movement) => movement.id === movementId);
}

function createManualTransaction(body) {
	const amount = Number(body.amount);
	if (!Number.isFinite(amount) || amount <= 0)
		throw httpError(400, "Amount must be greater than 0");
	if (!body.occurredAt) throw httpError(400, "Date is required");
	const kind = body.kind || "purchase";

	return {
		source: "manual",
		sourceId: `manual:${randomUUID()}`,
		occurredAt: normalizeDateTime(body.occurredAt),
		amount: Math.round(amount),
		currency: "CLP",
		direction: body.direction || (kind === "income" ? "inflow" : "outflow"),
		kind,
		counterparty: body.counterparty || null,
		description: body.description || null,
		category: body.category || null,
		confidence: 1,
		status: "manual",
		rawPreview: null,
	};
}

function sanitizePatch(body) {
	const patch = {};
	for (const key of [
		"occurredAt",
		"direction",
		"kind",
		"counterparty",
		"description",
		"category",
		"status",
	]) {
		if (Object.hasOwn(body, key))
			patch[key] = body[key] === "" ? null : body[key];
	}
	if (Object.hasOwn(body, "amount")) {
		if (body.amount === "" || body.amount == null) {
			patch.amount = null;
		} else {
			const amount = Number(body.amount);
			if (!Number.isFinite(amount) || amount < 0)
				throw httpError(400, "Invalid amount");
			patch.amount = Math.round(amount);
		}
	}
	return patch;
}

async function requireActiveUser(session) {
	const profile = await getSessionUserProfile(session);
	if (!profile?.email) throw httpError(401, "Connect Gmail first");
	return profile;
}

function normalizeMonthParam(value) {
	if (value == null || value === "") return currentMonthKey();
	const month = String(value);
	const match = month.match(/^(\d{4})-(\d{2})$/);
	if (!match) throw httpError(400, "Invalid month. Use YYYY-MM.");
	const monthNumber = Number(match[2]);
	if (monthNumber < 1 || monthNumber > 12) {
		throw httpError(400, "Invalid month. Month must be between 01 and 12.");
	}
	return month;
}

function currentMonthKey() {
	const today = new Date();
	return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
}

/**
 * Compatibility redirects for the retired legacy dashboard entry points.
 *
 * `/legacy-app` is retired in favor of the canonical React app, and the legacy
 * `/app?demo` entry point is retired in favor of the explicit `/app/demo` route.
 * Extra query parameters are intentionally dropped: only the two decided mappings
 * are preserved, so the OAuth return path (`/app?gmail=connected`) still serves React.
 */
export function resolveStaticRedirect(pathname, searchParams = new URLSearchParams()) {
	if (pathname === "/legacy-app" || pathname === "/legacy-app/") return "/app";
	if (
		(pathname === "/app" || pathname === "/app/") &&
		searchParams.has("demo")
	) {
		return "/app/demo";
	}
	return null;
}

export function resolveStaticAsset(pathname) {
	if (
		pathname === "/" ||
		pathname === "/app" ||
		pathname === "/app/" ||
		pathname === "/app/demo" ||
		pathname === "/app/demo/"
	) {
		return { directory: "dist", pathname: "/index.html" };
	}
	if (pathname === "/src/shared/review-period.js") {
		return { directory: "shared", pathname: "/review-period.js" };
	}
	if (pathname === "/version.json") {
		return { directory: "dist", pathname: "/version.json" };
	}
	if (pathname.startsWith("/assets/")) {
		return { directory: "dist", pathname };
	}
	return { directory: "public", pathname };
}

export function getStaticAssetHeaders(pathname) {
	if (pathname === "/version.json") {
		return { "cache-control": "no-store, no-cache, must-revalidate" };
	}
	return {};
}

async function serveStatic(url, res) {
	const asset = resolveStaticAsset(url.pathname);
	const safePath = normalize(asset.pathname).replace(/^\.\.(?:\/|$)/, "");
	const root =
		asset.directory === "dist"
			? VITE_DIST_DIR
			: asset.directory === "shared"
				? SHARED_DIR
				: PUBLIC_DIR;
	const fullPath = join(root, safePath);

	try {
		await access(fullPath);
	} catch {
		throw httpError(404, "Not found");
	}

	const content = await readFile(fullPath);
	const type = mimeTypes[extname(fullPath)] ?? "application/octet-stream";
	res.writeHead(200, {
		"content-type": type,
		...getStaticAssetHeaders(asset.pathname),
	});
	res.end(content);
}

function normalizeDateTime(value) {
	return String(value).length === 16 ? `${value}:00` : String(value);
}

function guardMutationRequest(req) {
	if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method ?? "")) return;

	const secFetchSite = req.headers["sec-fetch-site"];
	if (secFetchSite && !["same-origin", "none"].includes(secFetchSite)) {
		throw httpError(403, "Cross-site requests are not allowed");
	}

	const origin = req.headers.origin;
	if (!origin) return;
	const parsed = parseRequestOrigin(origin);
	if (APP_BASE_URL || process.env.VERCEL_URL) {
		const allowedOrigins = configuredAllowedOrigins();
		if (!allowedOrigins.has(parsed.origin)) {
			throw httpError(403, "Cross-origin requests are not allowed");
		}
		return;
	}
	if (!isLoopbackHost(parsed.hostname) || parsed.port !== String(PORT)) {
		throw httpError(403, "Cross-origin requests are not allowed");
	}
}

function mergeCategories(customCategories = []) {
	const merged = new Map(
		DEFAULT_CATEGORIES.map((category) => [
			normalizeCategoryName(category.name).toLowerCase(),
			{ ...category },
		]),
	);
	for (const category of customCategories) {
		const name = normalizeCategoryName(category.name);
		if (!name) continue;
		const key = name.toLowerCase();
		const existing = merged.get(key);
		merged.set(key, {
			name,
			color:
				normalizeCategoryColor(category.color) || existing?.color || "#64748b",
			builtin: false,
			// A custom row that took a predetermined name: it keeps that name (colour only).
			...(existing?.builtin ? { shadowsBuiltin: true } : {}),
		});
	}
	return [...merged.values()].sort((a, b) => a.name.localeCompare(b.name, "es"));
}

/**
 * The `reassignTo` of a category delete: `undefined` when not asked, `null` for "Sin categoría"
 * (empty string or JSON null), otherwise the normalized target name. The JSON body wins over the
 * query string when both are present.
 */
function readReassignChoice(searchParams, body) {
	let raw;
	if (body && typeof body === "object" && Object.hasOwn(body, "reassignTo")) raw = body.reassignTo;
	else if (searchParams.has("reassignTo")) raw = searchParams.get("reassignTo");
	else return undefined;
	if (raw === null) return null;
	if (typeof raw !== "string") {
		throw httpError(400, "reassignTo debe ser el nombre de una categoría o vacío");
	}
	return normalizeCategoryName(raw) || null;
}

function isBuiltinCategoryName(name) {
	const key = normalizeCategoryName(name).toLowerCase();
	return DEFAULT_CATEGORIES.some((category) => category.name.toLowerCase() === key);
}

function normalizeCategoryName(value) {
	return String(value ?? "")
		.trim()
		.replace(/\s+/g, " ")
		.slice(0, 40);
}

function normalizeCategoryColor(value) {
	const normalized = String(value ?? "").trim();
	return /^#[0-9a-fA-F]{6}$/.test(normalized) ? normalized : "";
}

function httpError(status, message) {
	const error = new Error(message);
	error.status = status;
	return error;
}

function isLoopbackHost(host) {
	return host === "127.0.0.1" || host === "localhost" || host === "::1";
}

export function parseRequestOrigin(value) {
	try {
		return new URL(value);
	} catch {
		throw httpError(403, "Invalid origin URL");
	}
}

function configuredAllowedOrigins() {
	return new Set(
		[APP_BASE_URL, vercelUrl()]
			.filter(Boolean)
			.map((value) => parseRequestOrigin(value).origin),
	);
}

function vercelUrl() {
	return process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null;
}

function isStaticRequest(pathname, method) {
	return (
		method === "GET" &&
		!pathname.startsWith("/api/") &&
		!pathname.startsWith("/auth/")
	);
}

function isAuthPath(pathname, suffix) {
	return pathname === `/auth${suffix}` || pathname === `/api/auth${suffix}`;
}

function sendJson(res, payload, status = 200) {
	res.writeHead(status, {
		"content-type": "application/json; charset=utf-8",
		"cache-control": "no-store",
	});
	res.end(JSON.stringify(payload));
}

async function getOrCreateSession(req, res) {
	const cookies = parseCookies(req.headers.cookie ?? "");
	const fromCookie = cookies[SESSION_COOKIE_NAME];
	if (fromCookie) {
		const existing = await getSession(fromCookie);
		if (existing) {
			const touched = await touchSession(fromCookie);
			if (refreshSessionCookie(res, touched)) return touched;
		}
	}

	const sessionId = randomUUID();
	const created = await createSession(sessionId, configuredSessionDeadline());
	if (!refreshSessionCookie(res, created)) {
		throw httpError(503, "La sesión expiró antes de crearse; intenta nuevamente.");
	}
	return created;
}

function refreshSessionCookie(res, session) {
	const remainingMs = sessionExpiryTime(session?.expiresAt) - Date.now();
	if (!Number.isFinite(remainingMs) || remainingMs <= 0) return false;
	const secure =
		process.env.COOKIE_SECURE === "true" || process.env.NODE_ENV === "production";
	const maxAgeSeconds = Math.floor(remainingMs / 1000);
	const cookie = [
		`${SESSION_COOKIE_NAME}=${encodeURIComponent(session.sessionId)}`,
		"Path=/",
		"HttpOnly",
		"SameSite=Lax",
		`Max-Age=${maxAgeSeconds}`,
		secure ? "Secure" : null,
	]
		.filter(Boolean)
		.join("; ");
	res.setHeader("Set-Cookie", cookie);
	return true;
}

function parseCookies(cookieHeader) {
	const parsed = {};
	for (const part of String(cookieHeader).split(";")) {
		const [key, ...value] = part.trim().split("=");
		if (!key) continue;
		parsed[key] = decodeURIComponent(value.join("=") || "");
	}
	return parsed;
}
