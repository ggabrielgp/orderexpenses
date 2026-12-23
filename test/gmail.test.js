import assert from "node:assert/strict";
import test from "node:test";

import "./helpers/isolation.js";
import { configureGoogleFixtures, google, googleCalls } from "./helpers/fixtures.js";

const {
	bancoChileQueriesForPayTiming,
	bancoChileQueriesForRange,
	collectMessagesForQueries,
} = await import("../src/gmail.js");

test("discovers bank emails by sender instead of a subject whitelist", () => {
	const [query, ...rest] = bancoChileQueriesForPayTiming("varies", "2026-08");

	assert.equal(rest.length, 0);
	assert.match(query, /from:\(enviodigital@bancochile\.cl OR serviciodetransferencias@bancochile\.cl OR transferencias@bci\.cl OR notificaciones@cl\.bancofalabella\.com\)/);
	assert.match(query, /-subject:\(Cartola OR "Estado de Cuenta" OR "Pago de Tarjeta de Crédito"\)/);
	assert.doesNotMatch(query, /Aviso de transferencia de fondos recibida|ha instruído/);
});

test("builds one Gmail after and before query for the complete canonical range", () => {
	const queries = bancoChileQueriesForRange({
		startDate: "2026-12-31",
		endDateExclusive: "2027-01-02",
	});

	assert.equal(queries.length, 1);
	assert.match(queries[0], /after:2026\/12\/31/);
	assert.match(queries[0], /before:2027\/1\/2/);
});

test("exhausts every Gmail page for each selected-range query", async () => {
	configureGoogleFixtures({
		list: ({ q, pageToken }) => {
			if (!pageToken) return { data: { messages: [{ id: `${q}-1` }], nextPageToken: "next" } };
			return { data: { messages: [{ id: `${q}-2` }] } };
		},
	});

	const result = await collectMessagesForQueries(google.gmail(), ["first", "second"]);

	assert.equal(result.messages.length, 4);
	assert.equal(result.failedCount, 0);
	assert.deepEqual(googleCalls.list.map(({ q, pageToken }) => ({ q, pageToken })), [
		{ q: "first", pageToken: undefined },
		{ q: "first", pageToken: "next" },
		{ q: "second", pageToken: undefined },
		{ q: "second", pageToken: "next" },
	]);
});
