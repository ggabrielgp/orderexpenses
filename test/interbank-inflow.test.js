import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";

import "./helpers/isolation.js";

const {
	parseBancoChileEmail,
	parseBciIncomingEmail,
	parseFalabellaIncomingEmail,
} = await import("../src/parser.js");
const {
	ALL_GMAIL_SENDERS,
	BANCO_CHILE_SENDERS,
	INTERBANK_INFLOW_SENDERS,
	resolveBankParser,
} = await import("../src/bank-registry.js");
const {
	applyMovementOverrides,
	computeMovementKey,
	parseEmailsToMovements,
	parseEmailsWithUnrecognized,
} = await import("../src/movements.js");
const { bancoChileQueriesForRange } = await import("../src/gmail.js");

const vite = await createServer({
	configFile: false,
	envFile: false,
	optimizeDeps: { noDiscovery: true, include: [] },
	server: { middlewareMode: true, hmr: false, ws: false },
});
test.after(() => vite.close());
const summary = await vite.ssrLoadModule("/src/client/components/movements/movementSummary.ts");
const pace = await vite.ssrLoadModule("/src/client/components/analytics/dashboardPace.ts");

const bciIncomingBody = `
	<p>Hola, has recibido una transferencia de fondos de REMITENTE DEMO BCI hacia tu cuenta del Banco de Chile.</p>
	<table>
		<tr><td>Monto recibido</td><td>$85.000</td></tr>
		<tr><td>Fecha de la transferencia</td><td>15/05/2026</td></tr>
		<tr><td>Banco de origen</td><td>BCI</td></tr>
		<tr><td>Mensaje</td><td>Transferencia</td></tr>
		<tr><td>Número de comprobante</td><td>BCI0000001</td></tr>
	</table>
	<p>Aviso enviado a titular@example.com. RUT 11.111.111-1. Cuenta 00-000-00000-00.</p>
`;

const falabellaIncomingBody = `
	<p>Te informamos que nuestro cliente REMITENTE DEMO FALABELLA ha realizado una transferencia a tu cuenta.</p>
	<table>
		<tr><td>Monto transferencia</td><td>$32.500</td></tr>
		<tr><td>Fecha</td><td>16-05-2026</td></tr>
		<tr><td>Banco de destino</td><td>Banco de Chile</td></tr>
		<tr><td>Cuenta de destino</td><td>Cuenta Corriente ****0000</td></tr>
		<tr><td>Número de operación</td><td>FAL0000001</td></tr>
	</table>
	<p>Contacto titular@example.com RUT 11.111.111-1</p>
`;

const bciOutgoingBody = `
	<p>Realizaste una transferencia</p>
	<p>Monto transferido $10.000</p>
	<p>Nombre del destinatario PERSONA DESTINO</p>
	<p>Fecha de abono 15/05/2026</p>
`;

const falabellaOutgoingBody = `
	<p>Comprobante de transferencia</p>
	<p>Realizaste una transferencia a PERSONA DESTINO</p>
	<p>Monto $12.000</p>
	<p>Fecha 16-05-2026</p>
`;

const bancoChileIncomingBody = `
	<strong>Aviso de transferencia de fondos recibida</strong>
	Le informamos que hoy, 15-05-2026, nuestro(a) cliente
	REMITENTE DEMO BCI ha instruído una transferencia de fondos a su cuenta con el
	siguiente detalle:
	<td>Asunto</td><td>Transferencia</td>
	<td>Monto transferencia</td><td>$85.000</td>
	<td>Fecha</td><td>15-05-2026</td>
	<td>Hora</td><td>15:39</td>
	<td>Nº de operación</td><td>100000000111</td>
`;

const cargoBody =
	"Te informamos que se ha realizado una compra por $12.000 con cargo a Cuenta ****1234 en COMERCIO EJEMPLO el 15/05/2026 19:15.";

const email = (gmailId, subject, body, from, internalDate) => ({
	gmailId,
	subject,
	from,
	internalDate,
	body,
});

test("the sender registry keeps Banco de Chile senders and adds BCI and Falabella inflow senders (AC1)", () => {
	assert.deepEqual(BANCO_CHILE_SENDERS, [
		"enviodigital@bancochile.cl",
		"serviciodetransferencias@bancochile.cl",
	]);
	assert.deepEqual(INTERBANK_INFLOW_SENDERS, [
		"transferencias@bci.cl",
		"notificaciones@cl.bancofalabella.com",
	]);
	assert.deepEqual(ALL_GMAIL_SENDERS, [
		...BANCO_CHILE_SENDERS,
		...INTERBANK_INFLOW_SENDERS,
	]);
	assert.equal(resolveBankParser("BCI <transferencias@bci.cl>").id, "bci");
	assert.equal(
		resolveBankParser("Banco Falabella <notificaciones@cl.bancofalabella.com>").id,
		"banco_falabella",
	);
	assert.equal(resolveBankParser("banco@bancochile.cl").id, "banco_chile");
	assert.equal(resolveBankParser("").id, "banco_chile");
});

test("Gmail queries include interbank senders and keep statement exclusions (AC1)", () => {
	const [query] = bancoChileQueriesForRange({
		startDate: "2026-05-01",
		endDateExclusive: "2026-06-01",
	});
	for (const sender of ALL_GMAIL_SENDERS) {
		assert.ok(query.includes(sender), `query includes ${sender}`);
	}
	assert.match(query, /-subject:\(Cartola OR "Estado de Cuenta" OR "Pago de Tarjeta de Crédito"\)/);
	assert.doesNotMatch(query, /Cartola de Cuenta Corriente/);
});

test("BCI incoming transfer notices parse as CLP inflows (AC2)", () => {
	const parsed = parseBciIncomingEmail(bciIncomingBody, {
		subject: "Aviso de Transferencia de Fondos",
		from: "transferencias@bci.cl",
	});
	assert.equal(parsed.skipped, false);
	assert.equal(parsed.amount, 85000);
	assert.equal(parsed.occurredAt, "2026-05-15T00:00:00");
	assert.equal(parsed.kind, "income");
	assert.equal(parsed.direction, "inflow");
	assert.equal(parsed.counterparty, "REMITENTE DEMO BCI");
	assert.equal(parsed.sourceId, "bci:BCI0000001");
	assert.equal(parsed.status, "detected");
	assert.match(parsed.rawPreview, /\[email\]/);
	assert.match(parsed.rawPreview, /\[rut\]/);
	assert.match(parsed.rawPreview, /\[cuenta\]/);
});

test("Banco Falabella incoming transfer notices parse as CLP inflows (AC2)", () => {
	const parsed = parseFalabellaIncomingEmail(falabellaIncomingBody, {
		subject: "Transferencia recibida",
		from: "notificaciones@cl.bancofalabella.com",
	});
	assert.equal(parsed.skipped, false);
	assert.equal(parsed.amount, 32500);
	assert.equal(parsed.occurredAt, "2026-05-16T00:00:00");
	assert.equal(parsed.kind, "income");
	assert.equal(parsed.direction, "inflow");
	assert.equal(parsed.counterparty, "REMITENTE DEMO FALABELLA");
	assert.equal(parsed.sourceId, "falabella:FAL0000001");
	assert.equal(parsed.status, "detected");
	assert.match(parsed.rawPreview, /\[email\]/);
	assert.match(parsed.rawPreview, /\[rut\]/);
});

const falabellaHtmlTableBody = `
	<strong>Aviso de transferencia de fondos recibida</strong>
	<p>Le informamos que hoy, 24-05-2026, nuestro(a) cliente
	REMITENTE DEMO FALABELLA ha instruido una transferencia de fondos a su cuenta con el
	siguiente detalle:</p>
	<table>
		<tr><td>Banco de destino</td><td>Banco de Chile</td></tr>
		<tr><td>Cuenta de destino</td><td>Cuenta Corriente ****0000</td></tr>
		<tr><td>Monto transferencia</td><td>$16.925</td></tr>
		<tr><td>Fecha</td><td>24-05-2026</td></tr>
		<tr><td>Hora</td><td>15:39</td></tr>
		<tr><td>N&uacute;mero de operaci&oacute;n</td><td>FAL0000002</td></tr>
	</table>
	<p>Aviso enviado a titular@example.com. RUT 11.111.111-1.</p>
`;

test("Banco Falabella HTML-table notices with real incoming wording parse as inflows (AC2)", () => {
	const parsed = parseFalabellaIncomingEmail(falabellaHtmlTableBody, {
		subject: "Aviso de transferencia de fondos recibida",
		from: "notificaciones@cl.bancofalabella.com",
	});
	assert.equal(parsed.skipped, false);
	assert.equal(parsed.amount, 16925);
	assert.equal(parsed.occurredAt, "2026-05-24T15:39:00");
	assert.equal(parsed.kind, "income");
	assert.equal(parsed.direction, "inflow");
	assert.equal(parsed.counterparty, "REMITENTE DEMO FALABELLA");
	assert.equal(parsed.sourceId, "falabella:FAL0000002");
	assert.equal(parsed.status, "detected");
	assert.match(parsed.rawPreview, /\[email\]/);
	assert.match(parsed.rawPreview, /\[rut\]/);
});

test("BCI empty Mensaje falls back to Abono plus the sender (AC2)", () => {
	const parsed = parseBciIncomingEmail(
		`
		<p>Hola, has recibido una transferencia de fondos de REMITENTE DEMO BCI hacia tu cuenta del Banco de Chile.</p>
		<table>
			<tr><td>Monto recibido</td><td>$85.000</td></tr>
			<tr><td>Fecha de la transferencia</td><td>15/05/2026</td></tr>
			<tr><td>Mensaje</td><td>Sin mensaje</td></tr>
			<tr><td>Número de comprobante</td><td>BCI0000001</td></tr>
		</table>
	`,
		{ subject: "Aviso de Transferencia de Fondos", from: "transferencias@bci.cl" },
	);
	assert.equal(parsed.skipped, false);
	assert.equal(parsed.counterparty, "REMITENTE DEMO BCI");
	assert.equal(parsed.description, "Abono REMITENTE DEMO BCI");
	assert.notEqual(parsed.description, "Sin mensaje");
});

test("outgoing transfers, purchases and statements from other banks are skipped (AC1, AC2)", () => {
	assert.equal(
		parseBciIncomingEmail(bciOutgoingBody, { subject: "Aviso de Transferencia de Fondos" }).skipped,
		true,
	);
	assert.equal(
		parseFalabellaIncomingEmail(falabellaOutgoingBody, { subject: "Comprobante de transferencia" }).skipped,
		true,
	);
	assert.equal(
		parseBciIncomingEmail("Cartola de cuenta corriente\nSaldo $10.000", { subject: "Cartola" }).skipped,
		true,
	);
	assert.equal(
		parseFalabellaIncomingEmail("Estado de Cuenta\nSaldo disponible $20.000", {
			subject: "Estado de Cuenta",
		}).skipped,
		true,
	);
	assert.equal(
		parseBciIncomingEmail("Notificación de uso de tu tarjeta de crédito\nMonto $4.500\nComercio COMERCIO EJEMPLO", {
			subject: "Notificación de uso de tu tarjeta de crédito",
		}).skipped,
		true,
	);
});

test("interbank inflows become cycle movements and stay out of spending and pace (AC2)", () => {
	const movements = parseEmailsToMovements([
		email("bci-1", "Aviso de Transferencia de Fondos", bciIncomingBody, "transferencias@bci.cl", "2026-05-15T18:00:00.000Z"),
		email(
			"fal-1",
			"Transferencia recibida",
			falabellaIncomingBody,
			"notificaciones@cl.bancofalabella.com",
			"2026-05-16T12:00:00.000Z",
		),
		email("cargo-1", "Cargo en Cuenta", cargoBody, "enviodigital@bancochile.cl", "2026-05-15T23:15:00.000Z"),
		email("bci-out", "Aviso de Transferencia de Fondos", bciOutgoingBody, "transferencias@bci.cl", "2026-05-15T19:00:00.000Z"),
	]);
	assert.equal(movements.length, 3);
	const inflows = movements.filter((movement) => movement.direction === "inflow");
	assert.equal(inflows.length, 2);
	assert.deepEqual(
		inflows.map((movement) => [movement.source, movement.kind, movement.amount, movement.counterparty]).sort(),
		[
			["gmail_banco_falabella", "income", 32500, "REMITENTE DEMO FALABELLA"],
			["gmail_bci", "income", 85000, "REMITENTE DEMO BCI"],
		],
	);
	assert.equal(summary.summarizeRecognizedExpenses(movements).totalSpending, 12000);
	assert.equal(summary.isRecognizedExpense(inflows[0]), false);
	const totalSpending = summary.summarizeRecognizedExpenses(movements).totalSpending;
	const excluded = pace.getDashboardPace({
		startDate: "2026-05-01",
		endDateExclusive: "2026-06-01",
		incomeAmount: 200_000,
		totalSpending,
		today: { year: 2026, month: 5, day: 15 },
	});
	const inflated = pace.getDashboardPace({
		startDate: "2026-05-01",
		endDateExclusive: "2026-06-01",
		incomeAmount: 200_000,
		totalSpending: 12000 + 85000 + 32500,
		today: { year: 2026, month: 5, day: 15 },
	});
	assert.equal(excluded.totalSpending, 12000);
	assert.equal(excluded.state, "calm");
	assert.equal(inflated.state, "over");
});

test("an interbank notice coinciding with a Banco de Chile inflow keeps one movement and the original key (AC3)", () => {
	const bancoChile = email(
		"bch-in",
		"Aviso de transferencia de fondos recibida",
		bancoChileIncomingBody,
		"serviciodetransferencias@bancochile.cl",
		"2026-05-15T18:39:00.000Z",
	);
	const bci = email(
		"bci-1",
		"Aviso de Transferencia de Fondos",
		bciIncomingBody,
		"transferencias@bci.cl",
		"2026-05-15T18:40:00.000Z",
	);
	const expectedKey = computeMovementKey({
		source: "gmail_banco_chile",
		sourceId: "banco-chile:100000000111",
	});
	for (const emails of [[bancoChile, bci], [bci, bancoChile]]) {
		const movements = parseEmailsToMovements(emails);
		assert.equal(movements.length, 1);
		assert.equal(movements[0].source, "gmail_banco_chile");
		assert.equal(movements[0].direction, "inflow");
		assert.equal(movements[0].amount, 85000);
		assert.equal(movements[0].movementKey, expectedKey);
	}
});

test("existing Banco de Chile movement keys stay source + sourceId (AC3)", () => {
	const cargo = parseEmailsToMovements([
		email("cargo-1", "Cargo en Cuenta", cargoBody, "banco@bancochile.cl", "2026-05-15T23:15:00.000Z"),
	]);
	assert.equal(cargo.length, 1);
	assert.equal(cargo[0].source, "gmail_banco_chile");
	assert.equal(
		cargo[0].movementKey,
		computeMovementKey({
			source: "gmail_banco_chile",
			sourceId: cargo[0].sourceId,
		}),
	);
	const parsed = parseBancoChileEmail(cargoBody, { subject: "Cargo en Cuenta" });
	assert.equal(parsed.kind, "purchase");
	assert.equal(parsed.direction, "outflow");
	assert.equal(parsed.counterparty, "COMERCIO EJEMPLO");
});

test("an existing override keyed by the unchanged Banco de Chile movementKey still applies (AC3)", () => {
	const [movement] = parseEmailsToMovements([
		email("cargo-1", "Cargo en Cuenta", cargoBody, "enviodigital@bancochile.cl", "2026-05-15T23:15:00.000Z"),
	]);
	const overridden = applyMovementOverrides(
		[movement],
		[{ movementKey: movement.movementKey, patch: { category: "Comida", status: "edited" }, hidden: false }],
	);
	assert.equal(overridden.length, 1);
	assert.equal(overridden[0].category, "Comida");
	assert.equal(overridden[0].movementKey, movement.movementKey);
	assert.equal(overridden[0].override, true);
});

test("two distinct interbank inflows on the same day stay two movements (AC3)", () => {
	const first = email(
		"bci-1",
		"Aviso de Transferencia de Fondos",
		bciIncomingBody,
		"transferencias@bci.cl",
		"2026-05-15T18:00:00.000Z",
	);
	const secondBody = bciIncomingBody
		.replace("REMITENTE DEMO BCI", "OTRO REMITENTE DEMO")
		.replace("$85.000", "$21.000")
		.replace("BCI0000001", "BCI0000002");
	const second = email(
		"bci-2",
		"Aviso de Transferencia de Fondos",
		secondBody,
		"transferencias@bci.cl",
		"2026-05-15T19:00:00.000Z",
	);
	assert.equal(parseEmailsToMovements([first, second]).length, 2);
});

test("skipped other-bank mail is not reported as unrecognized (AC4)", () => {
	const result = parseEmailsWithUnrecognized([
		email("bci-out", "Aviso de Transferencia de Fondos", bciOutgoingBody, "transferencias@bci.cl", "2026-05-15T19:00:00.000Z"),
		email("bci-1", "Aviso de Transferencia de Fondos", bciIncomingBody, "transferencias@bci.cl", "2026-05-15T18:00:00.000Z"),
	]);
	assert.equal(result.movements.length, 1);
	assert.deepEqual(result.unrecognized, []);
});

test("an incoming interbank notice without an amount is unrecognized (AC4)", () => {
	const result = parseEmailsWithUnrecognized([
		email(
			"bci-missing",
			"Aviso de Transferencia de Fondos",
			"Hola, has recibido una transferencia de fondos de REMITENTE DEMO BCI hacia tu cuenta del Banco de Chile.",
			"transferencias@bci.cl",
			"2026-05-15T18:00:00.000Z",
		),
	]);
	assert.deepEqual(result.movements, []);
	assert.deepEqual(result.unrecognized, [
		{ subject: "Aviso de Transferencia de Fondos", receivedAt: "2026-05-15T18:00:00.000Z" },
	]);
});
