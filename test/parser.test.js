import test from "node:test";
import assert from "node:assert/strict";
import { decodeHtmlEntities, parseBancoChileEmail } from "../src/parser.js";

test("parses a Banco de Chile transfer email text", () => {
	const parsed = parseBancoChileEmail(`
    Banco de Chile
    Comprobante de transferencia
    Fecha: 15/05/2026 14:22
    Monto: $25.000
    Destinatario: Persona Ejemplo
    Descripción: almuerzo compartido
  `);

	assert.equal(parsed.amount, 25000);
	assert.equal(parsed.occurredAt, "2026-05-15T14:22:00");
	assert.equal(parsed.kind, "transfer");
	assert.equal(parsed.direction, "outflow");
	assert.equal(parsed.counterparty, "Persona Ejemplo");
	assert.equal(parsed.description, "almuerzo compartido");
	assert.equal(parsed.status, "detected");
});

test("parses a purchase and suggests category", () => {
	const parsed = parseBancoChileEmail(`
    Aviso de compra con tarjeta
    Fecha: 16/05/2026
    Comercio: Supermercado Lider
    Monto: $41.990
  `);

	assert.equal(parsed.amount, 41990);
	assert.equal(parsed.kind, "purchase");
	assert.equal(parsed.category, "Comida");
});

test("marks incomplete email as needs review", () => {
	const parsed = parseBancoChileEmail("Banco de Chile aviso sin monto claro");

	assert.equal(parsed.status, "needs_review");
	assert.ok(parsed.missing.includes("amount"));
});

test("parses Banco de Chile transfer HTML table format", () => {
	const parsed = parseBancoChileEmail(`
		<td>Comprobante de Transferencia a terceros</td>
		<td>Nombre y Apellido</td><td>Persona Destino</td>
		<td>Rut</td><td>12345678-9</td>
		<td>Banco</td><td>Mercado Pago</td>
		<td>Email</td><td>persona@example.com</td>
		<td>Monto</td><td>$2.500</td>
		<td>Mensaje</td><td></td>
		<p>Fecha y Hora:</p>
		<p>miércoles 13 de mayo de 2026 14:12</p>
		<p>Transacción</p>
		<p>TEFMBCO2605131411000000000001</p>
	`);

	assert.equal(parsed.amount, 2500);
	assert.equal(parsed.occurredAt, "2026-05-13T14:12:00");
	assert.equal(parsed.kind, "transfer");
	assert.equal(parsed.direction, "outflow");
	assert.equal(parsed.counterparty, "Persona Destino");
	assert.equal(parsed.description, "Transferencia Persona Destino");
	assert.equal(parsed.sourceId, "banco-chile:TEFMBCO2605131411000000000001");
	assert.equal(parsed.status, "detected");
	assert.match(parsed.rawPreview, /\[email\]/);
	assert.match(parsed.rawPreview, /\[rut\]/);
});

test("parses Banco de Chile account charge purchase email", () => {
	const parsed = parseBancoChileEmail(
		`
		Te informamos que se ha realizado una compra por $30.000 con cargo a Cuenta ****1234 en ORTOFUNCION SPA el 15/05/2026 19:15.
		Revisa Saldos y Movimientos en App Mi Banco o Banco en Línea.
		Este mensaje ha sido enviado a persona@example.com con información exclusiva para clientes del banco.
	`,
		{ subject: "Cargo en Cuenta" },
	);

	assert.equal(parsed.amount, 30000);
	assert.equal(parsed.occurredAt, "2026-05-15T19:15:00");
	assert.equal(parsed.kind, "purchase");
	assert.equal(parsed.direction, "outflow");
	assert.equal(parsed.counterparty, "ORTOFUNCION SPA");
	assert.equal(parsed.description, "Compra ORTOFUNCION SPA");
	assert.equal(parsed.status, "detected");
	assert.match(parsed.rawPreview, /Asunto: Cargo en Cuenta/);
	assert.match(parsed.rawPreview, /Cuenta \[cuenta\]/);
	assert.match(parsed.rawPreview, /\[email\]/);
});

test("uses Banco de Chile subject as kind signal", () => {
	const parsed = parseBancoChileEmail("Monto: $1.000\nFecha: 15/05/2026", {
		subject: "Cargo en Cuenta",
	});

	assert.equal(parsed.kind, "purchase");
	assert.equal(parsed.status, "detected");
});

test("decodes HTML entities in names and descriptions", () => {
	const parsed = parseBancoChileEmail(`
		Comprobante de Transferencia a terceros
		Fecha: 15/05/2026 14:22
		Monto: $25.000
		Destinatario: Sof&iacute;a G&oacute;mez Pe&ntilde;a
		Descripci&oacute;n: caf&eacute; y colaci&oacute;n
	`);

	assert.equal(parsed.counterparty, "Sofía Gómez Peña");
	assert.equal(parsed.description, "café y colación");
	assert.match(parsed.rawPreview, /Gómez/);
	assert.doesNotMatch(parsed.rawPreview, /&oacute;/);
});

test("decodes double-encoded named and numeric entities in transfer and purchase fields", () => {
	assert.equal(decodeHtmlEntities("G&amp;oacute;mez"), "Gómez");
	assert.equal(decodeHtmlEntities("Pe&amp;ntilde;a"), "Peña");
	assert.equal(decodeHtmlEntities("Mar&amp;#237;a"), "María");
	assert.equal(decodeHtmlEntities("Mar&amp;#xED;a"), "María");
	assert.equal(decodeHtmlEntities("Sof&iacute;a"), "Sofía");
	assert.equal(decodeHtmlEntities("&#243;"), "ó");
	assert.equal(decodeHtmlEntities("&#xF3;"), "ó");

	const transfer = parseBancoChileEmail(`
		Comprobante de Transferencia a terceros
		Fecha: 15/05/2026 14:22
		Monto: $25.000
		Destinatario: TITULAR G&amp;oacute;mez Pe&amp;ntilde;a
		Descripci&oacute;n: pago Mar&amp;#237;a
	`);
	assert.equal(transfer.counterparty, "TITULAR Gómez Peña");
	assert.equal(transfer.description, "pago María");

	const purchase = parseBancoChileEmail(
		`
		Te informamos que se ha realizado una compra por $12.990 con Tarjeta de Crédito ****1234 en COMERCIO G&amp;oacute;mez el 15/05/2026 19:15.
	`,
		{ subject: "Compra con Tarjeta de Crédito" },
	);
	assert.equal(purchase.counterparty, "COMERCIO Gómez");
});

test("plain encoded ampersands stay literal and do not mangle nearby text", () => {
	assert.equal(decodeHtmlEntities("A &amp; B"), "A & B");
	assert.equal(decodeHtmlEntities("A &amp; B Comercio"), "A & B Comercio");
	assert.equal(decodeHtmlEntities("A & B"), "A & B");
	assert.equal(decodeHtmlEntities("precio &amp; stock"), "precio & stock");

	const parsed = parseBancoChileEmail(`
		Comprobante de Transferencia a terceros
		Fecha: 15/05/2026 14:22
		Monto: $8.000
		Destinatario: TIENDA A &amp; B
		Descripci&oacute;n: A &amp; B
	`);
	assert.equal(parsed.counterparty, "TIENDA A & B");
	assert.equal(parsed.description, "A & B");
});

test("keeps purchase charges as expenses even with generic footer copy", () => {
	const parsed = parseBancoChileEmail(
		`
		Te informamos que se ha realizado una compra por $30.000 con cargo a Cuenta ****1234 en ORTOFUNCION SPA el 15/05/2026 19:15.
		Mensaje recibido por clientes del banco.
		Abono a tu cuenta.
	`,
		{ subject: "Cargo en Cuenta" },
	);

	assert.equal(parsed.kind, "purchase");
	assert.equal(parsed.direction, "outflow");
});

test("keeps outgoing transfers with abono wording as expenses", () => {
	const parsed = parseBancoChileEmail(
		`
		Banco de Chile
		Comprobante de Transferencia a terceros
		Has realizado una transferencia
		Fecha: 15/05/2026 14:22
		Monto: $25.000
		Destinatario: Persona Ejemplo
		Tipo de transferencia: Abono en cuenta
		Mensaje: almuerzo compartido
	`,
		{ subject: "Comprobante de Transferencia a terceros" },
	);

	assert.equal(parsed.amount, 25000);
	assert.equal(parsed.kind, "transfer");
	assert.equal(parsed.direction, "outflow");
	assert.equal(parsed.counterparty, "Persona Ejemplo");
	assert.equal(parsed.status, "detected");
});

test("parses incoming Banco de Chile transfer as inflow", () => {
	const parsed = parseBancoChileEmail(
		`
		Banco de Chile
		Transferencia recibida
		Fecha: 29/04/2026 09:10
		Monto: $1.200.000
		Desde: Empresa Ejemplo SPA
		Mensaje: sueldo abril
	`,
		{ subject: "Transferencia recibida" },
	);

	assert.equal(parsed.amount, 1200000);
	assert.equal(parsed.occurredAt, "2026-04-29T09:10:00");
	assert.equal(parsed.kind, "income");
	assert.equal(parsed.direction, "inflow");
	assert.equal(parsed.counterparty, "Empresa Ejemplo SPA");
	assert.equal(parsed.status, "detected");
});

test("parses outgoing transfer destination name from HTML sections", () => {
	const parsed = parseBancoChileEmail(`
		<td>Comprobante de Transferencia a terceros</td>
		<td>Te informamos que has realizado una Transferencia a terceros en forma exitosa</td>
		<td>Origen</td>
		<td>Tipo de Cuenta</td><td>Cuenta Corriente</td>
		<td>Nº de Cuenta</td><td>00-123-45678-90</td>
		<td>Destino</td>
		<td>Nombre y Apellido</td><td>Camila Andrea Muñoz Rojas</td>
		<td>Rut</td><td>12345678-5</td>
		<td>Tipo de Cuenta</td><td>Cuenta Corriente</td>
		<td>Monto</td><td>$470.250</td>
		<p>Fecha y Hora:</p>
		<p>sábado 02 de mayo de 2026 09:53</p>
		<p>Transacción</p>
		<p>TEFMBCO2605020953000000000002</p>
	`);

	assert.equal(parsed.amount, 470250);
	assert.equal(parsed.occurredAt, "2026-05-02T09:53:00");
	assert.equal(parsed.kind, "transfer");
	assert.equal(parsed.direction, "outflow");
	assert.equal(parsed.counterparty, "Camila Andrea Muñoz Rojas");
	assert.notEqual(parsed.counterparty, "Tipo de Cuenta");
	assert.notEqual(parsed.counterparty, "Cuenta Corriente");
	assert.equal(parsed.sourceId, "banco-chile:TEFMBCO2605020953000000000002");
	assert.equal(parsed.status, "detected");
});

test("parses Banco de Chile transfer with Datos del Destinatario format", () => {
	const parsed = parseBancoChileEmail(`
		<p>Le informamos que usted ha efectuado una transferencia de fondos a Punto Pagos, el día 19 de mayo de 2026, desde su Cuenta Corriente.</p>
		<td>Datos del Destinatario</td>
		<td>Nombre</td><td>Punto Pagos</td>
		<td>Rut</td><td>76.000.000-1</td>
		<td>Cuenta</td><td>1234567</td>
		<td>Banco</td><td>Banco Bice</td>
		<td>Mail</td><td>transferencias@example.com</td>
		<td>Datos de la Transferencia</td>
		<td>Fecha</td><td>19/05/2026</td>
		<td>Cuenta</td><td>1234567890</td>
		<td>Monto</td><td>$50.000</td>
		<td>ID</td><td>TEF_IPE2605191211000000000003</td>
		<td>Abono a tu cuenta</td>
	`);

	assert.equal(parsed.amount, 50000);
	assert.equal(parsed.occurredAt, "2026-05-19T00:00:00");
	assert.equal(parsed.kind, "transfer");
	assert.equal(parsed.direction, "outflow");
	assert.equal(parsed.counterparty, "Punto Pagos");
	assert.equal(parsed.sourceId, "banco-chile:TEF_IPE2605191211000000000003");
	assert.equal(parsed.status, "detected");
	assert.match(parsed.rawPreview, /\[email\]/);
	assert.match(parsed.rawPreview, /\[rut\]/);
});

test("parses Banco de Chile incoming transfer to observed account", () => {
	const parsed = parseBancoChileEmail(`
		<td>Comprobante de transferencia electrónica de fondos</td>
		<td>Estimado(a): <b>Titular Ejemplo</b></td>
		<td>Te informamos que nuestro(a) cliente <b>Remitente Ejemplo</b> ha efectuado una transferencia de fondos a tu cuenta con el siguiente detalle:</td>

		<td>Datos de cuenta</td>
		<td>Fecha</td><td>05/05/2026</td>
		<td>Asunto</td><td></td>

		<td>Datos de destinatario</td>
		<td>Nombre y Apellido</td><td>Titular Ejemplo</td>
		<td>Rut</td><td>11222333-4</td>
		<td>Email</td><td>titular@example.com</td>
		<td>Banco</td><td>Banco Chile/Edwards</td>
		<td>Cuenta destino</td><td>Cuenta Corriente<br>00-123-45678-90</td>

		<td>Monto</td><td>$33.000</td>

		<td>Número de comprobante</td>
		<td>TEFMBCO2605052318000000000004</td>

		<td>Fecha y Hora:</td>
		<td>martes 05 de mayo de 2026 23:19</td>
	`);

	assert.equal(parsed.amount, 33000);
	assert.equal(parsed.occurredAt, "2026-05-05T23:19:00");
	assert.equal(parsed.kind, "income");
	assert.equal(parsed.direction, "inflow");
	assert.equal(parsed.counterparty, "Remitente Ejemplo");
	assert.equal(parsed.sourceId, "banco-chile:TEFMBCO2605052318000000000004");
	assert.equal(parsed.status, "detected");
	assert.match(parsed.rawPreview, /\[email\]/);
	assert.match(parsed.rawPreview, /\[rut\]/);
	assert.match(parsed.rawPreview, /\[cuenta\]/);
});

test("parses sender-bank incoming transfer notice as inflow", () => {
	const parsed = parseBancoChileEmail(
		`
			<strong>Aviso de transferencia de fondos recibida</strong>
			Le informamos que hoy, 24-05-2026, nuestro(a) cliente
			REMITENTE EJEMPLO DEMO ha instruído una transferencia de fondos a su cuenta con el
			siguiente detalle:
			<td>Banco de destino</td><td>Banco De Chile - Edwards Citi</td>
			<td>Cuenta de destino</td><td>Cuenta Corriente 001234567890</td>
			<td>Rut destinatario</td><td>11.222.333-4</td>
			<td>Asunto</td><td>Transferencia</td>
			<td>Monto transferencia</td><td>$16.925</td>
			<td>Fecha</td><td>24-05-2026</td>
			<td>Hora</td><td>15:39</td>
			<td>Nº de operación</td><td>100000000585</td>
		`,
		{ subject: "Aviso de transferencia de fondos recibida" },
	);

	assert.equal(parsed.amount, 16925);
	assert.equal(parsed.occurredAt, "2026-05-24T15:39:00");
	assert.equal(parsed.kind, "income");
	assert.equal(parsed.direction, "inflow");
	assert.equal(parsed.counterparty, "REMITENTE EJEMPLO DEMO");
	assert.equal(parsed.description, "Transferencia");
	assert.equal(parsed.sourceId, "banco-chile:100000000585");
	assert.equal(parsed.status, "detected");
	assert.match(parsed.rawPreview, /\[rut\]/);
	assert.match(parsed.rawPreview, /\[cuenta\]/);
});

test("parses Compra con Tarjeta de Crédito merchant and never the footer copy (AC1)", () => {
	const parsed = parseBancoChileEmail(
		`
		Banco de Chile
		TITULAR DEMO
		Te informamos que se ha realizado una compra por $12.990 con Tarjeta de Crédito ****1234 en COMERCIO EJEMPLO el 15/05/2026 19:15.
		Revisa Saldos y Movimientos en App Mi Banco o Banco en Línea.
	`,
		{ subject: "Compra con Tarjeta de Crédito" },
	);

	assert.equal(parsed.amount, 12990);
	assert.equal(parsed.kind, "purchase");
	assert.equal(parsed.direction, "outflow");
	assert.equal(parsed.counterparty, "COMERCIO EJEMPLO");
	assert.notEqual(parsed.counterparty, "Saldos y Movimientos en App Mi Banco o Banco en Línea");
	assert.equal(parsed.status, "detected");
});

test("credit card purchase without a merchant sentence never uses the footer as counterparty (AC1)", () => {
	const parsed = parseBancoChileEmail(
		`
		Banco de Chile
		Compra con Tarjeta de Crédito
		Monto: $12.990
		Fecha: 15/05/2026
		Revisa Saldos y Movimientos en App Mi Banco o Banco en Línea.
	`,
		{ subject: "Compra con Tarjeta de Crédito" },
	);

	assert.equal(parsed.kind, "purchase");
	assert.notEqual(parsed.counterparty, "Saldos y Movimientos en App Mi Banco o Banco en Línea");
});

test("Cargo en Cuenta merchant extraction stays intact after the credit-card fix (AC1)", () => {
	const parsed = parseBancoChileEmail(
		`
		Te informamos que se ha realizado una compra por $30.000 con cargo a Cuenta ****1234 en COMERCIO EJEMPLO el 15/05/2026 19:15.
		Revisa Saldos y Movimientos en App Mi Banco o Banco en Línea.
	`,
		{ subject: "Cargo en Cuenta" },
	);

	assert.equal(parsed.counterparty, "COMERCIO EJEMPLO");
	assert.equal(parsed.kind, "purchase");
	assert.equal(parsed.direction, "outflow");
});

test("empty Asunto ignores Datos de destinatario with and without del (AC4)", () => {
	for (const header of ["Datos de destinatario", "Datos del Destinatario"]) {
		const parsed = parseBancoChileEmail(
			`
			<td>Aviso de transferencia de fondos</td>
			<td>Te informamos que nuestro(a) cliente <b>REMITENTE DEMO</b> ha efectuado una transferencia de fondos a tu cuenta con el siguiente detalle:</td>
			<td>Fecha</td><td>05/05/2026</td>
			<td>Asunto</td><td></td>
			<td>${header}</td>
			<td>Nombre y Apellido</td><td>TITULAR DEMO</td>
			<td>Rut</td><td>11.111.111-1</td>
			<td>Monto</td><td>$33.000</td>
			<td>Número de comprobante</td>
			<td>TEFMBCO0000001</td>
			<td>Fecha y Hora:</td>
			<td>martes 05 de mayo de 2026 23:19</td>
		`,
			{ subject: "Aviso de transferencia de fondos" },
		);

		assert.equal(parsed.kind, "income");
		assert.equal(parsed.direction, "inflow");
		assert.equal(parsed.counterparty, "REMITENTE DEMO");
		assert.notEqual(parsed.description, "Datos de destinatario");
		assert.notEqual(parsed.description, "Datos del Destinatario");
		assert.equal(parsed.description, "Abono REMITENTE DEMO");
	}
});

test("explicit incoming transfers win over generic purchase keywords (AC4)", () => {
	const parsed = parseBancoChileEmail(
		`
		<td>Aviso de transferencia de fondos</td>
		<td>Te informamos que nuestro(a) cliente <b>REMITENTE DEMO</b> ha efectuado una transferencia de fondos a tu cuenta con el siguiente detalle:</td>
		<td>Asunto</td><td>Transferencia</td>
		<td>Monto</td><td>$16.925</td>
		<td>Fecha y Hora:</td>
		<td>martes 05 de mayo de 2026 15:39</td>
		<td>Número de comprobante</td><td>TEFMBCO0000001</td>
		<td>Revisa tu Tarjeta de Crédito en la App.</td>
	`,
		{ subject: "Aviso de transferencia de fondos" },
	);

	assert.equal(parsed.kind, "income");
	assert.equal(parsed.direction, "inflow");
});

test("pos matches only as a whole word (AC4)", () => {
	const posible = parseBancoChileEmail("Aviso posible\nMonto: $1.000\nFecha: 15/05/2026", {
		subject: "Aviso posible",
	});
	assert.equal(posible.kind, "unknown");

	const deposito = parseBancoChileEmail(
		"Deposito recibido\nFecha: 15/05/2026\nMonto: $10.000\nDesde: REMITENTE DEMO",
		{ subject: "Deposito recibido" },
	);
	assert.equal(deposito.kind, "income");
	assert.equal(deposito.direction, "inflow");

	const posPurchase = parseBancoChileEmail(
		"Compra POS\nComercio: COMERCIO EJEMPLO\nMonto: $4.500\nFecha: 15/05/2026",
		{ subject: "Aviso de compra" },
	);
	assert.equal(posPurchase.kind, "purchase");
});
