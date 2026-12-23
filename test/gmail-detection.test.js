import assert from "node:assert/strict";
import test from "node:test";

import "./helpers/isolation.js";
import { configureGoogleFixtures, googleCalls } from "./helpers/fixtures.js";

const { parseBancoChileEmail } = await import("../src/parser.js");
const { parseEmailsToMovements, CONFIRMATION_SUBJECTS } = await import("../src/movements.js");
const {
	bancoChileQueriesForPayTiming,
	bancoChileQueriesForRange,
	listBancoChileEmails,
} = await import("../src/gmail.js");
const { ensureDbInitialized, upsertGoogleToken, upsertGoogleProfile } = await import("../src/db.js");

// Anonymized normalized texts of real Banco de Chile emails (Dec 2026).
const cargoBody = (counterparty = "PAGO ONLINE KUSHK", amount = "$2.699", time = "14:18") =>
	`Banco de Chile\n[NOMBRE]\nTe informamos que se ha realizado una compra por ${amount} con cargo a Cuenta ****1234 en ${counterparty} el 01/12/2026 ${time}.\nRevisa Saldos y Movimientos en App Mi Banco o Banco en Línea.`;
const comprobanteBody = (counterparty = "PAGO ONLINE KUSHKI", amount = "$2.699", time = "14:18:25") =>
	`Comprobante de pago exitoso\nEstimado(a): [NOMBRE]\nAdjuntamos comprobante de pago de las cuenta(s) pagada(s) a través de la\nApp Mi Banco:\nDetalle cuenta(s) pagada(s)\nComercio\n${counterparty}\nMonto\n${amount}\nFecha y Hora\n01/12/2026 ${time}\nCódigo de autorización\n0000a000b000c0001\nN° de consulta\nBMV000000000000000000000`;
const avisoBody = (amount = "$2.699") => `
	<strong>Aviso de transferencia de fondos recibida</strong>
	Le informamos que hoy, 01-12-2026, nuestro(a) cliente
	PAGO ONLINE KUSHKI ha instruído una transferencia de fondos a su cuenta con el
	siguiente detalle:
	<td>Asunto</td><td>Transferencia</td>
	<td>Monto transferencia</td><td>${amount}</td>
	<td>Fecha</td><td>01-12-2026</td>
	<td>Hora</td><td>14:18</td>
	<td>Nº de operación</td><td>100000000999</td>`;

const email = (gmailId, subject, body, internalDate) => ({
	gmailId, subject, from: "banco@bancochile.cl", internalDate, body,
});
const cargo = (id = "cargo-1", date = "2026-12-01T17:18:01.000Z") =>
	email(id, "Cargo en Cuenta", cargoBody(), date);
const comprobante = (id = "comp-1", date = "2026-12-01T17:18:02.000Z") =>
	email(id, "Comprobante de Pago", comprobanteBody(), date);

test("fixtures parse as the real emails do (S5)", () => {
	const parsedCargo = parseBancoChileEmail(cargoBody(), { subject: "Cargo en Cuenta" });
	assert.equal(parsedCargo.amount, 2699);
	assert.equal(parsedCargo.occurredAt, "2026-12-01T14:18:00");
	assert.equal(parsedCargo.counterparty, "PAGO ONLINE KUSHK");
	assert.equal(parsedCargo.direction, "outflow");
	const parsedComprobante = parseBancoChileEmail(comprobanteBody(), { subject: "Comprobante de Pago" });
	assert.equal(parsedComprobante.amount, 2699);
	assert.equal(parsedComprobante.occurredAt, "2026-12-01T14:18:00");
	assert.equal(parsedComprobante.counterparty, "PAGO ONLINE KUSHKI");
	assert.equal(parsedComprobante.direction, "outflow");
	const parsedAviso = parseBancoChileEmail(avisoBody(), { subject: "Aviso de transferencia de fondos recibida" });
	assert.equal(parsedAviso.direction, "inflow");
	assert.equal(parsedAviso.amount, 2699);
	assert.equal(parsedAviso.occurredAt, "2026-12-01T14:18:00");
});

test("Comprobante de Pago is the known confirmation subject (S2)", () => {
	assert.deepEqual(CONFIRMATION_SUBJECTS, ["Comprobante de Pago"]);
});

test("Cargo + Comprobante count once and the Cargo movement survives untouched, in both input orders (S2)", () => {
	const alone = parseEmailsToMovements([cargo()]);
	assert.equal(alone.length, 1);
	for (const emails of [[cargo(), comprobante()], [comprobante(), cargo()]]) {
		const movements = parseEmailsToMovements(emails);
		assert.equal(movements.length, 1);
		assert.deepEqual(movements[0], alone[0]);
		assert.equal(movements[0].counterparty, "PAGO ONLINE KUSHK");
	}
});

test("the confirmation email loses even when it was received first (S2)", () => {
	const early = comprobante("comp-early", "2026-12-01T17:18:00.000Z");
	const late = cargo("cargo-late", "2026-12-01T17:19:30.000Z");
	for (const emails of [[early, late], [late, early]]) {
		const movements = parseEmailsToMovements(emails);
		assert.equal(movements.length, 1);
		assert.equal(movements[0].counterparty, "PAGO ONLINE KUSHK");
	}
});

test("without a confirmation subject the earlier-received email survives, in both input orders (S2)", () => {
	const first = email("first", "Cargo en Cuenta", cargoBody("PAGO ONLINE KUSHK"), "2026-12-01T17:18:01.000Z");
	const second = email("second", "Compra con Tarjeta de Crédito", cargoBody("PAGO ONLINE KUSHKI"), "2026-12-01T17:18:09.000Z");
	for (const emails of [[first, second], [second, first]]) {
		const movements = parseEmailsToMovements(emails);
		assert.equal(movements.length, 1);
		assert.equal(movements[0].counterparty, "PAGO ONLINE KUSHK");
	}
});

test("a Comprobante de Pago alone is kept as a movement (S2)", () => {
	const movements = parseEmailsToMovements([comprobante()]);
	assert.equal(movements.length, 1);
	assert.equal(movements[0].amount, 2699);
	assert.equal(movements[0].counterparty, "PAGO ONLINE KUSHKI");
	assert.equal(movements[0].direction, "outflow");
});

test("two emails of the same type are never merged (S2)", () => {
	const a = email("a", "Cargo en Cuenta", cargoBody("PAGO ONLINE KUSHK", "$2.699", "14:18"), "2026-12-01T17:18:01.000Z");
	const b = email("b", "Cargo en Cuenta", cargoBody("PAGO ONLINE KUSHK", "$2.699", "14:19"), "2026-12-01T17:19:01.000Z");
	assert.equal(parseEmailsToMovements([a, b]).length, 2);
	assert.equal(parseEmailsToMovements([b, a]).length, 2);
});

test("an outgoing and an incoming notice with the same amount and time stay two movements (S2)", () => {
	const out = cargo();
	const incoming = email("aviso-1", "Aviso de transferencia de fondos recibida", avisoBody(), "2026-12-01T17:18:01.000Z");
	for (const emails of [[out, incoming], [incoming, out]]) {
		const movements = parseEmailsToMovements(emails);
		assert.equal(movements.length, 2);
		assert.deepEqual(movements.map((m) => m.direction).sort(), ["inflow", "outflow"]);
	}
});

test("amounts differing by 1 stay two movements (S2)", () => {
	const other = email("comp-1", "Comprobante de Pago", comprobanteBody("PAGO ONLINE KUSHKI", "$2.700"), "2026-12-01T17:18:02.000Z");
	assert.equal(parseEmailsToMovements([cargo(), other]).length, 2);
});

test("emails 3 minutes apart stay two movements, 2 minutes apart merge (S2)", () => {
	const farther = email("comp-1", "Comprobante de Pago", comprobanteBody("PAGO ONLINE KUSHKI", "$2.699", "14:21:00"), "2026-12-01T17:21:00.000Z");
	assert.equal(parseEmailsToMovements([cargo(), farther]).length, 2);
	const boundary = email("comp-1", "Comprobante de Pago", comprobanteBody("PAGO ONLINE KUSHKI", "$2.699", "14:20:00"), "2026-12-01T17:20:00.000Z");
	assert.equal(parseEmailsToMovements([cargo(), boundary]).length, 1);
});

test("counterparties that are not prefixes of each other stay two movements (S2)", () => {
	const other = email("comp-1", "Comprobante de Pago", comprobanteBody("OTRO COMERCIO"), "2026-12-01T17:18:02.000Z");
	assert.equal(parseEmailsToMovements([cargo(), other]).length, 2);
});

test("counterparty comparison ignores case, accents, spacing and trailing punctuation (S2)", () => {
	const real = [
		["UNIV.DE CHILE NIC", "UNIV.DE CHILE NIC-CH"],
		["WOWTICKET.CL", "WOWTICKET.CL"],
		["Café  Ñandú.", "CAFE ÑANDU SPA"],
	];
	for (const [short, long] of real) {
		const a = email("a", "Cargo en Cuenta", cargoBody(short), "2026-12-01T17:18:01.000Z");
		const b = email("b", "Comprobante de Pago", comprobanteBody(long), "2026-12-01T17:18:02.000Z");
		assert.equal(parseEmailsToMovements([a, b]).length, 1, `${short} / ${long}`);
	}
});

test("exact transaction ids keep deduplicating as before (S2)", () => {
	const body = `<strong>Aviso de transferencia de fondos recibida</strong>${avisoBody()}`;
	const a = email("one", "Aviso de transferencia de fondos recibida", body, "2026-12-01T17:18:01.000Z");
	const b = email("two", "Aviso de transferencia de fondos recibida", body, "2026-12-01T17:18:05.000Z");
	assert.equal(parseEmailsToMovements([a, b]).length, 1);
});

// ---- T4: sender-based fetch (S3) ----

const SENDERS = [
	"enviodigital@bancochile.cl",
	"serviciodetransferencias@bancochile.cl",
	"transferencias@bci.cl",
	"notificaciones@cl.bancofalabella.com",
];

function assertSenderQuery(query) {
	for (const sender of SENDERS) assert.ok(query.includes(sender), `query includes ${sender}`);
	assert.match(query, /-subject:\(Cartola OR "Estado de Cuenta" OR "Pago de Tarjeta de Crédito"\)/);
	assert.doesNotMatch(query.replace(/-subject:\([^)]*\)/, ""), /subject:/);
	assert.doesNotMatch(query, /Transferencia a Terceros|Cargo en Cuenta|se ha realizado una compra/);
}

test("the range query filters by sender with exclusions and no subject whitelist, in one query (S3)", () => {
	const queries = bancoChileQueriesForRange({ startDate: "2026-12-31", endDateExclusive: "2027-01-02" });
	assert.equal(queries.length, 1);
	assertSenderQuery(queries[0]);
	assert.match(queries[0], /after:2026\/12\/31/);
	assert.match(queries[0], /before:2027\/1\/2/);
});

test("the pay-timing query is one query covering the union of the expense and income ranges (S3)", () => {
	const varies = bancoChileQueriesForPayTiming("varies", "2026-08");
	assert.equal(varies.length, 1);
	assertSenderQuery(varies[0]);
	assert.match(varies[0], /after:2026\/7\/25 before:2026\/9\/1$/);

	const first = bancoChileQueriesForPayTiming("first_week", "2026-08");
	assert.equal(first.length, 1);
	assert.match(first[0], /after:2026\/8\/1 before:2026\/9\/1$/);

	const mid = bancoChileQueriesForPayTiming("mid_month", "2026-08");
	assert.match(mid[0], /after:2026\/8\/1 before:2026\/9\/1$/);

	const last = bancoChileQueriesForPayTiming("last_week", "2026-08");
	assert.equal(last.length, 1);
	assert.match(last[0], /after:2026\/7\/25 before:2026\/9\/1$/);
});

test("a read issues exactly one Gmail list query (S3)", async () => {
	const owner = "detection-fixture@example.com";
	await ensureDbInitialized();
	await upsertGoogleToken(owner, { access_token: "synthetic-detection-token" });
	await upsertGoogleProfile(owner, { email: owner, name: "Synthetic detection fixture" });
	configureGoogleFixtures({ list: () => ({ data: { messages: [] } }) });

	const period = { startDate: "2026-12-01", endDateExclusive: "2027-01-01" };
	const result = await listBancoChileEmails(owner, { period });
	assert.equal(googleCalls.list.length, 1);
	assertSenderQuery(googleCalls.list[0].q);
	assert.equal(result.query, googleCalls.list[0].q);

	configureGoogleFixtures({ list: () => ({ data: { messages: [] } }) });
	await listBancoChileEmails(owner, { month: "2026-12", payTiming: "varies" });
	assert.equal(googleCalls.list.length, 1);
	assertSenderQuery(googleCalls.list[0].q);
});
