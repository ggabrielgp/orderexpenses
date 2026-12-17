import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createServer } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import "./helpers/isolation.js";
import { configureGoogleFixtures } from "./helpers/fixtures.js";
import { request } from "./helpers/request.js";

const { parseBancoChileEmail } = await import("../src/parser.js");
const movements = await import("../src/movements.js");
const { default: handler } = await import("../src/server.js");
const db = await import("../src/db.js");

const owner = "unrecognized-fixture@example.com";
const period = { startDate: "2026-12-01", endDateExclusive: "2027-01-01" };
await db.ensureDbInitialized();
await db.upsertGoogleToken(owner, { access_token: "synthetic-unrecognized-token" });
await db.upsertGoogleProfile(owner, { email: owner, name: "Synthetic unrecognized fixture" });

// Anonymized text of a real Cargo en Cuenta email (Dec 2026).
const cargoBody = "Banco de Chile\n[NOMBRE]\nTe informamos que se ha realizado una compra por $2.699 con cargo a Cuenta ****1234 en PAGO ONLINE KUSHK el 01/12/2026 14:18.\nRevisa Saldos y Movimientos en App Mi Banco o Banco en Línea.";
const noAmountBody = "Banco de Chile\nTe contamos que actualizamos nuestros términos y condiciones.\nRevisa los detalles en Banco en Línea.";
const unknownKindBody = "Banco de Chile\nResumen de tu producto\nMonto: $5.000\nFecha: 02/12/2026";
const email = (gmailId, subject, body, internalDate) => ({
	gmailId, subject, from: "enviodigital@bancochile.cl", internalDate, body,
});
const cargo = () => email("cargo-1", "Cargo en Cuenta", cargoBody, "2026-12-01T17:18:01.000Z");
const aviso = () => email("aviso-1", "Aviso importante", noAmountBody, "2026-12-03T12:00:00.000Z");
const unknownKind = () => email("kind-1", "Resumen de producto", unknownKindBody, "2026-12-02T12:00:00.000Z");

test("fixtures: the unrecognized bodies parse without amount, or with amount and unknown kind (S4)", () => {
	const noAmount = parseBancoChileEmail(noAmountBody, { subject: "Aviso importante" });
	assert.equal(noAmount.amount, null);
	const noKind = parseBancoChileEmail(unknownKindBody, { subject: "Resumen de producto" });
	assert.equal(noKind.amount, 5000);
	assert.equal(noKind.kind, "unknown");
});

test("an email with no amount yields no movement and is reported as unrecognized (S4)", () => {
	const result = movements.parseEmailsWithUnrecognized([aviso()]);
	assert.deepEqual(result.movements, []);
	assert.deepEqual(result.unrecognized, [{ subject: "Aviso importante", receivedAt: "2026-12-03T12:00:00.000Z" }]);
	assert.deepEqual(Object.keys(result.unrecognized[0]).sort(), ["receivedAt", "subject"]);
	assert.deepEqual(movements.parseEmailsToMovements([aviso()]), []);
});

test("an email with an amount but an unknown kind is unrecognized too (S4)", () => {
	const result = movements.parseEmailsWithUnrecognized([unknownKind()]);
	assert.deepEqual(result.movements, []);
	assert.deepEqual(result.unrecognized, [{ subject: "Resumen de producto", receivedAt: "2026-12-02T12:00:00.000Z" }]);
});

test("a recognized Cargo en Cuenta next to an unrecognized email is unchanged (S4)", () => {
	const alone = movements.parseEmailsToMovements([cargo()]);
	assert.equal(alone.length, 1);
	for (const emails of [[cargo(), aviso()], [aviso(), cargo()]]) {
		const result = movements.parseEmailsWithUnrecognized(emails);
		assert.deepEqual(result.movements, alone);
		assert.equal(result.unrecognized.length, 1);
		assert.deepEqual(movements.parseEmailsToMovements(emails), alone);
	}
});

test("no unrecognized emails gives count 0 and an empty list (S4)", () => {
	const result = movements.parseEmailsWithUnrecognized([cargo()]);
	assert.deepEqual(result.unrecognized, []);
	assert.deepEqual(movements.summarizeUnrecognizedEmails(result.unrecognized), { count: 0, items: [] });
});

test("the summary deduplicates, lists newest first and caps the list at 20 while counting all (S4)", () => {
	const mail = (subject, receivedAt) => ({ subject, receivedAt });
	const duplicated = movements.summarizeUnrecognizedEmails([
		mail("A", "2026-12-01T10:00:00.000Z"),
		mail("B", "2026-12-03T10:00:00.000Z"),
		mail("A", "2026-12-01T10:00:00.000Z"),
		mail("A", "2026-12-02T10:00:00.000Z"),
	]);
	assert.deepEqual(duplicated, {
		count: 3,
		items: [mail("B", "2026-12-03T10:00:00.000Z"), mail("A", "2026-12-02T10:00:00.000Z"), mail("A", "2026-12-01T10:00:00.000Z")],
	});
	const many = Array.from({ length: 25 }, (_, i) => mail(`Aviso ${i}`, new Date(Date.UTC(2026, 11, 1, i)).toISOString()));
	const capped = movements.summarizeUnrecognizedEmails(many);
	assert.equal(capped.count, 25);
	assert.equal(capped.items.length, 20);
	assert.equal(capped.items[0].subject, "Aviso 24");
	assert.equal(capped.items[19].subject, "Aviso 5");
});

function gmailMessage(id, subject, body, internalDate) {
	return { data: { id, threadId: `thread-${id}`, internalDate: String(Date.parse(internalDate)), payload: {
		headers: [{ name: "Subject", value: subject }, { name: "From", value: "enviodigital@bancochile.cl" }],
		body: { data: Buffer.from(body).toString("base64url") },
	} } };
}
function configureMailbox(messages) {
	const byId = new Map(messages.map((message) => [message.data.id, message]));
	configureGoogleFixtures({
		list: () => ({ data: { messages: messages.map((message) => ({ id: message.data.id })) } }),
		get: ({ id }) => byId.get(id),
	});
}
async function authenticatedSession() {
	const id = randomUUID();
	await db.createSession(id, new Date(Date.now() + 3600_000).toISOString());
	await db.linkSessionToUser(id, owner);
	return id;
}
const periodQuery = `/api/transactions?startDate=${period.startDate}&endDateExclusive=${period.endDateExclusive}`;
const mixedMailbox = () => [
	gmailMessage("m-cargo", "Cargo en Cuenta", cargoBody, "2026-12-01T17:18:01.000Z"),
	gmailMessage("m-aviso", "Aviso importante", noAmountBody, "2026-12-03T12:00:00.000Z"),
];

test("the period load returns the movements and the unrecognized summary (S4)", async () => {
	configureMailbox(mixedMailbox());
	const result = await movements.loadMovementsForPeriodResult(owner, period);
	assert.equal(result.movements.length, 1);
	assert.equal(result.movements[0].counterparty, "PAGO ONLINE KUSHK");
	assert.deepEqual(result.unrecognizedEmails, {
		count: 1,
		items: [{ subject: "Aviso importante", receivedAt: "2026-12-03T12:00:00.000Z" }],
	});
	configureMailbox(mixedMailbox().slice(0, 1));
	const clean = await movements.loadMovementsForPeriodResult(owner, period);
	assert.deepEqual(clean.unrecognizedEmails, { count: 0, items: [] });
});

test("GET /api/transactions carries unrecognizedEmails only when there are some (S4)", async () => {
	const sessionId = await authenticatedSession();
	configureMailbox(mixedMailbox());
	const response = await request(handler, periodQuery, { sessionId });
	assert.equal(response.status, 200);
	const body = JSON.parse(response.body);
	assert.equal(body.transactions.length, 1);
	assert.equal(body.warning, null);
	assert.deepEqual(body.unrecognizedEmails, {
		count: 1,
		items: [{ subject: "Aviso importante", receivedAt: "2026-12-03T12:00:00.000Z" }],
	});

	configureMailbox(mixedMailbox().slice(0, 1));
	const clean = await request(handler, periodQuery, { sessionId });
	const cleanBody = JSON.parse(clean.body);
	assert.equal(cleanBody.transactions.length, 1);
	assert.equal(Object.hasOwn(cleanBody, "unrecognizedEmails"), false);
	assert.deepEqual(Object.keys(cleanBody).sort(), ["transactions", "warning"]);
});

test("POST /api/gmail/sync carries unrecognizedEmails in period mode (S4)", async () => {
	const sessionId = await authenticatedSession();
	configureMailbox(mixedMailbox());
	const response = await request(handler, "/api/gmail/sync", {
		sessionId, method: "POST", body: { period }, headers: { "content-type": "application/json" },
	});
	assert.equal(response.status, 200);
	const body = JSON.parse(response.body);
	assert.equal(body.outcome, "success");
	assert.equal(body.scanned, 2);
	assert.equal(body.transactions.length, 1);
	assert.deepEqual(body.unrecognizedEmails, {
		count: 1,
		items: [{ subject: "Aviso importante", receivedAt: "2026-12-03T12:00:00.000Z" }],
	});
});

// Client: dashboard notice and cached-entry compatibility.
const cache = await mkdtemp(join(process.env.TMPDIR || tmpdir(), "unrecognized-emails-"));
const vite = await createServer({
	configFile: false, envFile: false, cacheDir: cache, appType: "custom",
	optimizeDeps: { noDiscovery: true, include: [] },
	server: { middlewareMode: true, hmr: false, ws: false, watch: null },
});
test.after(async () => { await vite.close(); await rmdir(cache); });
const render = (component, props) => renderToStaticMarkup(createElement(component, props));
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
const storage = new Map();
Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
	getItem: (key) => storage.get(key) ?? null,
	setItem: (key, value) => storage.set(key, value),
	removeItem: (key) => storage.delete(key),
} });
test.after(() => {
	if (originalStorage) Object.defineProperty(globalThis, "sessionStorage", originalStorage);
	else delete globalThis.sessionStorage;
});

test("the notice states the count calmly and lists subject and date; nothing at 0 (S4)", async () => {
	const { UnrecognizedEmailsNotice } = await vite.ssrLoadModule("/src/client/components/gmail/UnrecognizedEmailsNotice.tsx");
	const one = render(UnrecognizedEmailsNotice, { unrecognizedEmails: {
		count: 1, items: [{ subject: "Aviso importante", receivedAt: "2026-12-03T12:00:00.000Z" }],
	} });
	assert.match(one, /1 correo del banco no se pudo leer/);
	assert.match(one, /Aviso importante/);
	assert.match(one, /03\/12\/2026/);
	assert.match(one, /<details/);
	const two = render(UnrecognizedEmailsNotice, { unrecognizedEmails: { count: 2, items: [
		{ subject: "Aviso importante", receivedAt: "2026-12-03T12:00:00.000Z" },
		{ subject: "Otro aviso", receivedAt: "2026-12-02T12:00:00.000Z" },
	] } });
	assert.match(two, /2 correos del banco no se pudieron leer/);
	assert.match(two, /Otro aviso/);
	assert.doesNotMatch(`${one}${two}`, /\bvos\b|tenés|podés/);
	for (const props of [{}, { unrecognizedEmails: undefined }, { unrecognizedEmails: { count: 0, items: [] } }]) {
		assert.equal(render(UnrecognizedEmailsNotice, props), "");
	}
});

test("the dashboard renders the notice next to the Gmail warning from the loaded data (S4)", async () => {
	const { readFile } = await import("node:fs/promises");
	const source = await readFile(new URL("../src/client/pages/DashboardPage.tsx", import.meta.url), "utf8");
	assert.match(source, /<UnrecognizedEmailsNotice unrecognizedEmails=\{state\.data\.unrecognizedEmails\} \/>/);
	assert.ok(source.indexOf("Advertencia: {state.data.warning}") < source.indexOf("<UnrecognizedEmailsNotice"));
});

test("cached dashboard entries with and without unrecognizedEmails still load; malformed ones are a miss (S4)", async () => {
	const client = await vite.ssrLoadModule("/src/client/api/client.ts");
	const email = "cache-unrecognized@example.com";
	const cycle = { selectedPeriod: period, incomeAmount: null, completedAt: null };
	const store = (data) => {
		client.clearFinancialDashboardCache();
		storage.clear();
		client.writeFinancialDashboardCache(email, data);
	};
	const legacy = { cycle, transactions: [], warning: null };
	store(legacy);
	assert.deepEqual(client.readFinancialDashboardCache(email), legacy);
	const withField = { ...legacy, unrecognizedEmails: { count: 1, items: [{ subject: "Aviso", receivedAt: "2026-12-03T12:00:00.000Z" }] } };
	store(withField);
	assert.deepEqual(client.readFinancialDashboardCache(email), withField);
	store({ ...legacy, unrecognizedEmails: { count: "1", items: "x" } });
	assert.equal(client.readFinancialDashboardCache(email), null);
});

test("the dashboard load keeps unrecognizedEmails from the movement response and omits it otherwise (S4)", async (t) => {
	const client = await vite.ssrLoadModule("/src/client/api/client.ts");
	const cycle = { selectedPeriod: period, incomeAmount: null, completedAt: null };
	const summary = { count: 1, items: [{ subject: "Aviso", receivedAt: "2026-12-03T12:00:00.000Z" }] };
	const original = globalThis.fetch;
	t.after(() => { globalThis.fetch = original; });
	for (const extra of [{ unrecognizedEmails: summary }, {}]) {
		globalThis.fetch = async (path) => ({ ok: true, json: async () => (
			String(path).startsWith("/api/financial-cycle") ? cycle : { transactions: [], warning: null, ...extra }
		) });
		const data = await client.loadFinancialDashboardData();
		assert.deepEqual(data, { cycle, transactions: [], warning: null, ...extra });
	}
});

test("a reused complete sync keeps its unrecognizedEmails, and drops stale ones when it has none (S4)", async () => {
	const client = await vite.ssrLoadModule("/src/client/api/client.ts");
	const email = "reuse-unrecognized@example.com";
	const cycle = { selectedPeriod: period, incomeAmount: null, completedAt: null };
	const summary = { count: 1, items: [{ subject: "Aviso", receivedAt: "2026-12-03T12:00:00.000Z" }] };
	const row = { id: "gm_new", amount: 1200, direction: "outflow", kind: "purchase", occurredAt: "2026-12-15" };
	const base = { cycle, transactions: [], warning: null, unrecognizedEmails: { count: 3, items: [] } };
	const reuse = () => client.prepareFinancialDashboardSyncReuse(email, period, () => ({
		data: base, loadEpoch: 1, mounted: true, stale: false, loading: false,
	}));
	const payload = { outcome: "success", failedCount: 0, scanned: 1, transactions: [row] };
	assert.deepEqual(reuse()({ ...payload, unrecognizedEmails: summary }), { cycle, transactions: [row], warning: null, unrecognizedEmails: summary });
	assert.deepEqual(reuse()(payload), { cycle, transactions: [row], warning: null });
});
