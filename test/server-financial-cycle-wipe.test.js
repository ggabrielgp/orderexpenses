import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import "./helpers/isolation.js";
import { request } from "./helpers/request.js";

const { default: handleRequest } = await import("../src/server.js");
const db = await import("../src/db.js");

const owner = "legacy-owner@example.com";
const other = "legacy-other@example.com";
const p1 = { startDate: "2026-01-01", endDateExclusive: "2026-02-01" };
const p2 = { startDate: "2026-02-01", endDateExclusive: "2026-03-01" };
const p3 = { startDate: "2026-03-01", endDateExclusive: "2026-04-01" };
const p4 = { startDate: "2026-04-01", endDateExclusive: "2026-05-01" };
const base = "/api/financial-cycle";
const json = { "content-type": "application/json" };

async function signIn(email) {
	await db.ensureDbInitialized();
	const id = randomUUID();
	await db.db.execute({
		sql: "INSERT INTO sessions (session_id, user_email, expires_at) VALUES (?, ?, ?)",
		args: [id, email, new Date(Date.now() + 3_600_000).toISOString()],
	});
	await db.upsertGoogleProfile(email, { email, name: "Synthetic account" });
	return id;
}

async function insertRow(email, period, { income = null, balance = null, balanceAt = null, completedAt = null } = {}) {
	await db.db.execute({
		sql: `INSERT INTO financial_periods (user_email, start_date, end_date_exclusive, income_amount, completed_at, actual_balance, actual_balance_at)
			VALUES (?, ?, ?, ?, ?, ?, ?)`,
		args: [email, period.startDate, period.endDateExclusive, income, completedAt, balance, balanceAt],
	});
}

async function rows() {
	return (
		await db.db.execute(
			"SELECT user_email, start_date, income_amount, completed_at, actual_balance, actual_balance_at FROM financial_periods ORDER BY user_email, start_date",
		)
	).rows.map((row) => ({ ...row }));
}

async function resetTables() {
	await db.ensureDbInitialized();
	await db.db.execute("DELETE FROM financial_periods");
	await db.db.execute("DELETE FROM financial_preferences");
}

test("PUT /api/financial-cycle ignores incomeAmount: GET answers null and the row stores NULL", async () => {
	await resetTables();
	const sessionId = await signIn(owner);
	for (const incomeAmount of [900000, -5, 1.5, "x"]) {
		const put = await request(handleRequest, base, {
			method: "PUT",
			sessionId,
			headers: json,
			body: { selectedPeriod: p1, incomeAmount },
		});
		assert.equal(put.status, 200, String(incomeAmount));
		const body = JSON.parse(put.body);
		assert.deepEqual(body.selectedPeriod, p1);
		assert.equal(body.incomeAmount, null);
		assert.equal(body.actualBalance, null);
		assert.equal(body.actualBalanceAt, null);
	}
	const get = JSON.parse((await request(handleRequest, base, { sessionId })).body);
	assert.deepEqual(get.selectedPeriod, p1);
	assert.equal(get.incomeAmount, null);
	const stored = await rows();
	assert.equal(stored.length, 1);
	assert.equal(stored[0].income_amount, null);
});

test("PUT clears an existing row's stored income and GET never exposes amounts", async () => {
	await resetTables();
	const sessionId = await signIn(owner);
	await insertRow(owner, p1, { income: 800000, balance: 5, balanceAt: "2026-01-05T00:00:00.000Z" });
	const put = await request(handleRequest, base, {
		method: "PUT",
		sessionId,
		headers: json,
		body: { selectedPeriod: p1, incomeAmount: 1 },
	});
	assert.equal(put.status, 200);
	assert.equal(JSON.parse(put.body).incomeAmount, null);
	const get = JSON.parse(
		(await request(handleRequest, `${base}?startDate=2026-01-01&endDateExclusive=2026-02-01`, { sessionId })).body,
	);
	assert.equal(get.incomeAmount, null);
	assert.equal(get.actualBalance, null);
	assert.equal(get.actualBalanceAt, null);
	const [row] = await rows();
	assert.equal(row.income_amount, null);
});

test("PUT /api/financial-cycle/reconciliation is a 404 and writes nothing", async () => {
	await resetTables();
	const sessionId = await signIn(owner);
	await insertRow(owner, p1);
	const before = await rows();
	const response = await request(handleRequest, `${base}/reconciliation`, {
		method: "PUT",
		sessionId,
		headers: json,
		body: { period: p1, actualBalance: 495070 },
	});
	assert.equal(response.status, 404);
	assert.deepEqual(await rows(), before);
});

test("POST /api/financial-cycle/complete inserts income NULL and never stores an income", async () => {
	await resetTables();
	const sessionId = await signIn(owner);
	await db.upsertGoogleToken(owner, { refresh_token: "synthetic" });
	const complete = await request(handleRequest, `${base}/complete`, {
		method: "POST",
		sessionId,
		headers: json,
		body: { period: p2 },
	});
	// Range sync needs Gmail fixtures; whatever the outcome, no income may ever be stored.
	assert.ok([200, 207, 409, 502].includes(complete.status));
	for (const row of await rows()) assert.equal(row.income_amount, null);
	const direct = await db.completeFinancialCyclePeriod(owner, {
		selectedPeriod: p3,
		incomeAmount: 123456,
		completedAt: "2026-03-02T00:00:00.000Z",
	});
	assert.equal(direct.incomeAmount, null);
	const stored = (await rows()).find((row) => row.start_date === p3.startDate);
	assert.equal(stored.income_amount, null);
	assert.equal(stored.completed_at, "2026-03-02T00:00:00.000Z");
});

test("the startup migration NULLs income and balance for every user and keeps rows, completed_at and dates", async () => {
	await resetTables();
	const balanceAt = "2026-02-05T00:00:00.000Z";
	await insertRow(owner, p1, { income: 900000, completedAt: "2026-01-31T00:00:00.000Z" });
	await insertRow(owner, p2, { income: 700000, balance: 10, balanceAt, completedAt: "2026-02-28T00:00:00.000Z" });
	await insertRow(owner, p3, { balance: 0, balanceAt });
	await insertRow(other, p2, { income: 555, balance: 7, balanceAt });
	await insertRow(other, p4, { balanceAt });
	await insertRow(other, p1); // already clean
	const before = await rows();
	assert.equal(before.length, 6);

	await db.initDb();

	const after = await rows();
	assert.equal(after.length, before.length);
	assert.deepEqual(
		after,
		before.map((row) => ({ ...row, income_amount: null, actual_balance: null, actual_balance_at: null })),
	);
	assert.equal(after.find((row) => row.user_email === owner && row.start_date === p2.startDate).completed_at, "2026-02-28T00:00:00.000Z");

	// Running it again is harmless and a repeated start leaves the same rows.
	await db.initDb();
	await db.initDb();
	assert.deepEqual(await rows(), after);
});

test("the startup migration leaves the selected cycle preference alone", async () => {
	await resetTables();
	await db.upsertFinancialCycleSettings(owner, { selectedPeriod: p1 });
	await insertRow(owner, p2, { income: 1 });
	const prefBefore = await db.getFinancialCycleSettings(owner);
	await db.initDb();
	assert.deepEqual(await db.getFinancialCycleSettings(owner), prefBefore);
	assert.equal((await rows()).find((row) => row.start_date === p2.startDate).income_amount, null);
});

test("/api/financial-cycle/legacy-amounts is not a financial-cycle route and behaves like any unknown path", async () => {
	await resetTables();
	const sessionId = await signIn(owner);
	await insertRow(owner, p1);
	const before = await rows();
	const unknown = await request(handleRequest, "/api/financial-cycle/not-a-route", { sessionId });
	assert.notEqual(unknown.status, 200);
	for (const method of ["GET", "DELETE", "POST", "PUT"]) {
		for (const withSession of [true, false]) {
			const response = await request(handleRequest, `${base}/legacy-amounts`, {
				method,
				...(withSession ? { sessionId } : {}),
				headers: json,
				body: method === "GET" || method === "DELETE" ? undefined : {},
			});
			const reference = await request(handleRequest, "/api/financial-cycle/not-a-route", {
				method,
				...(withSession ? { sessionId } : {}),
				headers: json,
				body: method === "GET" || method === "DELETE" ? undefined : {},
			});
			assert.equal(response.status, reference.status, `${method} session=${withSession}`);
			assert.equal(response.body, reference.body, `${method} session=${withSession}`);
		}
	}
	assert.deepEqual(await rows(), before);
});
