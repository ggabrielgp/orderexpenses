import test from "node:test";
import assert from "node:assert/strict";

import "./helpers/isolation.js";

const { parseBancoChileEmail } = await import("../src/parser.js");
const {
	applyMovementOverrides,
	computeMovementKey,
	parseEmailsToMovements,
	parseEmailsWithUnrecognized,
	SELF_TRANSFER_KIND,
	SELF_TRANSFER_LABEL,
} = await import("../src/movements.js");

const outgoingBody = `
	<td>Comprobante de Transferencia a terceros</td>
	<td>Te informamos que has realizado una Transferencia a terceros en forma exitosa</td>
	<td>Origen</td>
	<td>Tipo de Cuenta</td><td>Cuenta Corriente</td>
	<td>Nº de Cuenta</td><td>00-000-00000-00</td>
	<td>Destino</td>
	<td>Nombre y Apellido</td><td>TITULAR DEMO</td>
	<td>Rut</td><td>11.111.111-1</td>
	<td>Tipo de Cuenta</td><td>Cuenta Vista</td>
	<td>Monto</td><td>$50.000</td>
	<p>Fecha y Hora:</p>
	<p>martes 05 de mayo de 2026 10:00</p>
	<p>Transacción</p>
	<p>TEFMBCO0000001</p>
`;

const incomingBody = `
	<td>Aviso de transferencia de fondos</td>
	<td>Estimado(a): <b>TITULAR DEMO</b></td>
	<td>Te informamos que nuestro(a) cliente <b>TITULAR DEMO</b> ha efectuado una transferencia de fondos a tu cuenta con el siguiente detalle:</td>
	<td>Datos de cuenta</td>
	<td>Fecha</td><td>05/05/2026</td>
	<td>Asunto</td><td></td>
	<td>Datos de destinatario</td>
	<td>Nombre y Apellido</td><td>TITULAR DEMO</td>
	<td>Rut</td><td>11.111.111-1</td>
	<td>Email</td><td>titular@example.com</td>
	<td>Banco</td><td>Banco Chile/Edwards</td>
	<td>Cuenta destino</td><td>Cuenta Vista<br>00-000-00000-00</td>
	<td>Monto</td><td>$50.000</td>
	<td>Número de comprobante</td>
	<td>TEFMBCO0000001</td>
	<td>Fecha y Hora:</td>
	<td>martes 05 de mayo de 2026 10:00</td>
`;

const email = (gmailId, subject, body, internalDate) => ({
	gmailId,
	subject,
	from: "enviodigital@bancochile.cl",
	internalDate,
	body,
});

const outgoing = () =>
	email("out-1", "Transferencia a Terceros", outgoingBody, "2026-05-05T14:00:00.000Z");
const incoming = () =>
	email("in-1", "Aviso de transferencia de fondos", incomingBody, "2026-05-05T14:00:01.000Z");

test("self-transfer fixtures parse as opposite directions that share one transaction id", () => {
	const out = parseBancoChileEmail(outgoingBody, { subject: "Transferencia a Terceros" });
	const inn = parseBancoChileEmail(incomingBody, { subject: "Aviso de transferencia de fondos" });
	assert.equal(out.direction, "outflow");
	assert.equal(out.kind, "transfer");
	assert.equal(inn.direction, "inflow");
	assert.equal(inn.kind, "income");
	assert.equal(out.sourceId, "banco-chile:TEFMBCO0000001");
	assert.equal(inn.sourceId, out.sourceId);
	assert.equal(out.amount, 50000);
	assert.equal(inn.amount, 50000);
});

test("opposite-direction pairs consolidate as Traspaso propio in both Gmail orders (AC2)", () => {
	const expectedKey = computeMovementKey({
		source: "gmail_banco_chile",
		sourceId: "banco-chile:TEFMBCO0000001",
	});
	for (const emails of [[outgoing(), incoming()], [incoming(), outgoing()]]) {
		const movements = parseEmailsToMovements(emails);
		assert.equal(movements.length, 1);
		assert.equal(movements[0].kind, SELF_TRANSFER_KIND);
		assert.equal(movements[0].direction, "outflow");
		assert.equal(movements[0].description, SELF_TRANSFER_LABEL);
		assert.equal(movements[0].amount, 50000);
		assert.equal(movements[0].movementKey, expectedKey);
		assert.equal(movements[0].counterparty, "TITULAR DEMO");
	}
});

test("non-colliding movement keys stay source + sourceId only (AC3)", () => {
	const cargo = parseEmailsToMovements([
		email(
			"cargo-1",
			"Cargo en Cuenta",
			"Te informamos que se ha realizado una compra por $30.000 con cargo a Cuenta ****1234 en COMERCIO EJEMPLO el 15/05/2026 19:15.",
			"2026-05-15T23:15:00.000Z",
		),
	]);
	assert.equal(cargo.length, 1);
	assert.equal(
		cargo[0].movementKey,
		computeMovementKey({
			source: "gmail_banco_chile",
			sourceId: cargo[0].sourceId,
		}),
	);
	assert.equal(
		computeMovementKey({
			source: "gmail_banco_chile",
			sourceId: "banco-chile:TEFMBCO0000001",
			direction: "outflow",
		}),
		computeMovementKey({
			source: "gmail_banco_chile",
			sourceId: "banco-chile:TEFMBCO0000001",
			direction: "inflow",
		}),
	);
});

test("an existing override keyed by the unchanged movementKey still applies (AC2, AC3)", () => {
	const [movement] = parseEmailsToMovements([outgoing(), incoming()]);
	const overridden = applyMovementOverrides(
		[movement],
		[{ movementKey: movement.movementKey, patch: { kind: "transfer", category: "Vivienda", status: "edited" }, hidden: false }],
	);
	assert.equal(overridden.length, 1);
	assert.equal(overridden[0].kind, "transfer");
	assert.equal(overridden[0].category, "Vivienda");
	assert.equal(overridden[0].movementKey, movement.movementKey);
	assert.equal(overridden[0].override, true);
});

test("same-direction duplicates with one transaction id still collapse (AC3)", () => {
	const first = incoming();
	const second = email("in-2", "Aviso de transferencia de fondos", incomingBody, "2026-05-05T14:00:05.000Z");
	assert.equal(parseEmailsToMovements([first, second]).length, 1);
	assert.equal(parseEmailsToMovements([second, first]).length, 1);
	assert.equal(parseEmailsToMovements([first, second])[0].kind, "income");
});

const interbankOwnAccountBody = ({
	holder = "JUAN ANDRES PEREZ GOMEZ",
	destination = "JUAN ANDRES PEREZ GOMEZ",
	transactionId = "TEFMBCO0000002",
} = {}) => `
	<td>Comprobante de Transferencia a terceros</td>
	<td>Estimado(a): <b>${holder}</b></td>
	<td>Te informamos que has realizado una Transferencia a terceros en forma exitosa</td>
	<td>Origen</td>
	<td>Tipo de Cuenta</td><td>Cuenta Corriente</td>
	<td>Nº de Cuenta</td><td>00-000-00000-00</td>
	<td>Destino</td>
	<td>Nombre y Apellido</td><td>${destination}</td>
	<td>Rut</td><td>11.111.111-1</td>
	<td>Banco</td><td>Banco Ejemplo</td>
	<td>Tipo de Cuenta</td><td>Cuenta Vista</td>
	<td>Nº de Cuenta</td><td>00-000-00000-01</td>
	<td>Monto</td><td>$75.000</td>
	<p>Fecha y Hora:</p>
	<p>martes 05 de mayo de 2026 11:30</p>
	<p>Transacción</p>
	<p>${transactionId}</p>
`;

test("a single outgoing transfer to the holder's own account at another bank is Traspaso propio (AC2)", () => {
	const cases = [
		{ holder: "JUAN ANDRES PEREZ GOMEZ", destination: "JUAN ANDRES PEREZ GOMEZ" },
		{ holder: "JUAN ANDRES PEREZ GOMEZ", destination: "JUAN PEREZ GOMEZ" },
		{ holder: "JUAN ANDRÉS PÉREZ GÓMEZ", destination: "JUAN PEREZ GOMEZ" },
		{ holder: "JUAN ANDRES PEREZ GOMEZ", destination: "juan perez gomez" },
	];
	for (const names of cases) {
		const body = interbankOwnAccountBody(names);
		const parsed = parseBancoChileEmail(body, { subject: "Transferencia a Terceros" });
		assert.equal(parsed.kind, "transfer");
		assert.equal(parsed.direction, "outflow");
		const [movement] = parseEmailsToMovements([
			email("interbank-1", "Transferencia a Terceros", body, "2026-05-05T15:30:00.000Z"),
		]);
		assert.equal(movement.kind, SELF_TRANSFER_KIND, JSON.stringify(names));
		assert.equal(movement.description, SELF_TRANSFER_LABEL);
		assert.equal(movement.direction, "outflow");
		assert.equal(movement.amount, 75000);
		assert.equal(
			movement.movementKey,
			computeMovementKey({
				source: "gmail_banco_chile",
				sourceId: "banco-chile:TEFMBCO0000002",
			}),
		);
	}
});

test("a transfer to a relative who only shares surnames stays a regular transfer (AC2)", () => {
	const body = interbankOwnAccountBody({
		holder: "MARIA PEREZ GOMEZ",
		destination: "JUAN PEREZ GOMEZ",
		transactionId: "TEFMBCO0000003",
	});
	const [movement] = parseEmailsToMovements([
		email("family-1", "Transferencia a Terceros", body, "2026-05-05T16:00:00.000Z"),
	]);
	assert.equal(movement.kind, "transfer");
	assert.equal(movement.direction, "outflow");
	assert.notEqual(movement.kind, SELF_TRANSFER_KIND);
	assert.equal(movement.counterparty, "JUAN PEREZ GOMEZ");
	assert.equal(
		movement.movementKey,
		computeMovementKey({
			source: "gmail_banco_chile",
			sourceId: "banco-chile:TEFMBCO0000003",
		}),
	);
});

test("unrecognized emails stay reported next to a consolidated self-transfer (AC5)", () => {
	const unread = email(
		"aviso-1",
		"Aviso importante",
		"Banco de Chile\nTe contamos que actualizamos nuestros términos y condiciones.",
		"2026-05-06T12:00:00.000Z",
	);
	const result = parseEmailsWithUnrecognized([outgoing(), unread, incoming()]);
	assert.equal(result.movements.length, 1);
	assert.equal(result.movements[0].kind, SELF_TRANSFER_KIND);
	assert.deepEqual(result.unrecognized, [
		{ subject: "Aviso importante", receivedAt: "2026-05-06T12:00:00.000Z" },
	]);
});
