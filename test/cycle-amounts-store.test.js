import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { after } from "node:test";
import { createServer } from "vite";

// Browser-only cycle amounts (odd/tasks/browser-cycle-amounts.md, T2, S2/S5/S6): income and the actual
// balance live in localStorage per user and cycle, never in the request body. Values the server stored
// earlier are deleted on server start, so the browser has nothing to migrate.
const vite = await createServer({
	configFile: false,
	envFile: false,
	appType: "custom",
	optimizeDeps: { noDiscovery: true, include: [] },
	server: { middlewareMode: true, hmr: false, ws: false },
});
after(() => vite.close());

const store = await vite.ssrLoadModule("/src/client/components/financial-cycle/cycleAmounts.ts");
const settings = await vite.ssrLoadModule("/src/client/components/financial-cycle/cycleSettings.ts");
const client = await vite.ssrLoadModule("/src/client/api/client.ts");
const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const EMAIL = "Ana@Example.com";
const KEY = "gastos-controlados:cycle-amounts:v1:ana@example.com";
const period = { startDate: "2026-11-01", endDateExclusive: "2026-12-01" };
const PERIOD_KEY = "2026-11-01|2026-12-01";
const otherPeriod = { startDate: "2026-10-01", endDateExclusive: "2026-11-01" };
const entry = (incomeAmount = null, actualBalance = null, actualBalanceAt = null) => ({ incomeAmount, actualBalance, actualBalanceAt });

const fakeStorage = (initial = {}, { failWrites = false } = {}) => {
	const data = new Map(Object.entries(initial));
	const writes = [];
	return {
		data,
		writes,
		getItem: (key) => data.get(key) ?? null,
		setItem(key, value) {
			if (failWrites) throw new Error("QuotaExceededError");
			writes.push(key);
			data.set(key, String(value));
		},
		removeItem: (key) => void data.delete(key),
	};
};
const throwingStorage = {
	getItem() { throw new Error("denied"); },
	setItem() { throw new Error("denied"); },
	removeItem() { throw new Error("denied"); },
};
const stored = (s) => JSON.parse(s.data.get(KEY));

test("the key is per lowercased email and the entry per period", () => {
	assert.equal(store.cycleAmountsKey(EMAIL), KEY);
	assert.equal(store.cycleAmountsKey("  ANA@example.com "), KEY);
	assert.equal(store.cycleAmountsPeriodKey(period), PERIOD_KEY);
});

test("reading tolerates missing, corrupt, wrongly shaped and denied storage", () => {
	assert.deepEqual(store.readCycleAmounts(fakeStorage(), EMAIL), {});
	assert.deepEqual(store.readCycleAmounts(null, EMAIL), {});
	assert.deepEqual(store.readCycleAmounts(throwingStorage, EMAIL), {});
	assert.deepEqual(store.readCycleAmounts(fakeStorage({ [KEY]: "{not json" }), EMAIL), {});
	assert.deepEqual(store.readCycleAmounts(fakeStorage({ [KEY]: "[1,2]" }), EMAIL), {});
	assert.deepEqual(store.readCycleAmounts(fakeStorage({ [KEY]: JSON.stringify({ [PERIOD_KEY]: "x" }) }), EMAIL), {});
	assert.deepEqual(store.readCycleAmounts(fakeStorage({ [KEY]: "{}" }), "   "), {});
	// A valid entry survives, a field of the wrong type becomes null.
	const mixed = fakeStorage({ [KEY]: JSON.stringify({ [PERIOD_KEY]: { incomeAmount: 900000, actualBalance: "12", actualBalanceAt: 5 } }) });
	assert.deepEqual(store.readCycleAmounts(mixed, EMAIL), { [PERIOD_KEY]: entry(900000) });
});

test("saving income writes only that user's entry for that period and keeps the rest", () => {
	const storage = fakeStorage({
		[KEY]: JSON.stringify({ [`${otherPeriod.startDate}|${otherPeriod.endDateExclusive}`]: entry(500000) }),
		"gastos-controlados:cycle-amounts:v1:bea@example.com": "{\"keep\":true}",
	});
	const result = store.updateCycleAmounts(storage, EMAIL, period, { incomeAmount: 900000 });
	assert.equal(result.persisted, true);
	assert.deepEqual(stored(storage), {
		"2026-10-01|2026-11-01": entry(500000),
		[PERIOD_KEY]: entry(900000),
	});
	assert.deepEqual(result.store, stored(storage));
	assert.equal(storage.data.get("gastos-controlados:cycle-amounts:v1:bea@example.com"), "{\"keep\":true}");
});

test("a patch touches only its fields; clearing every value drops the period entry", () => {
	const storage = fakeStorage();
	store.updateCycleAmounts(storage, EMAIL, period, { incomeAmount: 900000 });
	store.updateCycleAmounts(storage, EMAIL, period, { actualBalance: 120000, actualBalanceAt: "2026-11-10T12:00:00.000Z" });
	assert.deepEqual(stored(storage)[PERIOD_KEY], entry(900000, 120000, "2026-11-10T12:00:00.000Z"));
	store.updateCycleAmounts(storage, EMAIL, period, { incomeAmount: null });
	assert.deepEqual(stored(storage)[PERIOD_KEY], entry(null, 120000, "2026-11-10T12:00:00.000Z"));
	store.updateCycleAmounts(storage, EMAIL, period, { actualBalance: null, actualBalanceAt: null });
	assert.deepEqual(stored(storage), {});
});

test("an unavailable or failing storage reports not persisted but still returns the merged values", () => {
	for (const storage of [null, throwingStorage, fakeStorage({}, { failWrites: true })]) {
		const result = store.updateCycleAmounts(storage, EMAIL, period, { incomeAmount: 900000 }, { [PERIOD_KEY]: entry(null, 5, "2026-11-01T00:00:00.000Z") });
		assert.equal(result.persisted, false);
		assert.deepEqual(result.store, { [PERIOD_KEY]: entry(900000, 5, "2026-11-01T00:00:00.000Z") });
	}
});

test("saving the actual balance stamps actualBalanceAt with now and a cleared one stores null", () => {
	const storage = fakeStorage();
	const now = new Date("2026-11-10T15:30:00.000Z");
	store.saveActualBalance(storage, EMAIL, period, -45000, now);
	assert.deepEqual(stored(storage)[PERIOD_KEY], entry(null, -45000, "2026-11-10T15:30:00.000Z"));
	store.saveActualBalance(storage, EMAIL, period, null, now);
	assert.deepEqual(stored(storage), {});
});

test("sign-out removes only this user's entry and tolerates unavailable storage", () => {
	const storage = fakeStorage({ [KEY]: "{}", "gastos-controlados:cycle-amounts:v1:bea@example.com": "{}", other: "1" });
	store.clearCycleAmounts(storage, "ANA@example.com");
	assert.deepEqual([...storage.data.keys()].sort(), ["gastos-controlados:cycle-amounts:v1:bea@example.com", "other"]);
	assert.doesNotThrow(() => store.clearCycleAmounts(null, EMAIL));
	assert.doesNotThrow(() => store.clearCycleAmounts(throwingStorage, EMAIL));
});

test("the overlay applies the browser values of the selected period and ignores whatever the server sent", () => {
	const cycle = { selectedPeriod: period, incomeAmount: 777, completedAt: "2026-11-30T00:00:00Z", actualBalance: 1, actualBalanceAt: "x" };
	const full = { [PERIOD_KEY]: entry(900000, 120000, "2026-11-10T12:00:00.000Z"), "2026-10-01|2026-11-01": entry(5) };
	assert.deepEqual(store.overlayCycleAmounts(cycle, full), {
		selectedPeriod: period,
		incomeAmount: 900000,
		completedAt: "2026-11-30T00:00:00Z",
		actualBalance: 120000,
		actualBalanceAt: "2026-11-10T12:00:00.000Z",
	});
	assert.deepEqual(store.overlayCycleAmounts({ ...cycle }, {}), { ...cycle, incomeAmount: null, actualBalance: null, actualBalanceAt: null });
	const unconfigured = { selectedPeriod: null, incomeAmount: null, completedAt: null };
	assert.deepEqual(store.overlayCycleAmounts(unconfigured, full), { ...unconfigured, actualBalance: null, actualBalanceAt: null });
});

test("gauge, Te quedan and reconciliation keep working from the browser values (S5)", async () => {
	const pace = await vite.ssrLoadModule("/src/client/components/analytics/dashboardPace.ts");
	const recon = await vite.ssrLoadModule("/src/client/components/analytics/accountReconciliation.ts");
	const lead = await vite.ssrLoadModule("/src/client/components/analytics/dashboardLead.ts");
	const serverCycle = { selectedPeriod: period, incomeAmount: null, completedAt: null, actualBalance: null, actualBalanceAt: null };
	const withoutAmounts = store.overlayCycleAmounts(serverCycle, {});
	const shown = store.overlayCycleAmounts(serverCycle, { [PERIOD_KEY]: entry(900000, 400000, "2026-11-10T12:00:00.000Z") });
	const paceFor = (cycle) => pace.getDashboardPace({
		startDate: period.startDate, endDateExclusive: period.endDateExclusive, incomeAmount: cycle.incomeAmount,
		totalSpending: 300000, today: { year: 2026, month: 11, day: 15 },
	});
	assert.notDeepEqual(paceFor(shown), paceFor(withoutAmounts));
	const reconFor = (cycle) => recon.getAccountReconciliation({
		incomeAmount: cycle.incomeAmount, totalSpending: 300000, pendingAmountCount: 0,
		actualBalance: cycle.actualBalance, actualBalanceAt: cycle.actualBalanceAt, transactions: [], now: new Date("2026-11-15T00:00:00.000Z"),
	});
	assert.equal(reconFor(withoutAmounts).kind, "no-income");
	const model = reconFor(shown);
	assert.notEqual(model.kind, "no-income");
	assert.equal(model.theoreticalRemaining, 600000);
	assert.equal(model.actualBalance, 400000);
	assert.equal(model.difference, 200000); // theoretical remaining minus the real balance
	const leadFor = (cycle) => lead.getDashboardLead({
		periodLabel: "1 nov – 30 nov", totalSpending: 300000, expenseCount: 3, pendingAmountCount: 0,
		incomeAmount: cycle.incomeAmount, incomeSource: "configured-cycle",
	});
	assert.notDeepEqual(leadFor(shown), leadFor(withoutAmounts));
});

// ---- network contract (S6) ----

function mockFetch(t, respond) {
	const original = globalThis.fetch;
	const calls = [];
	globalThis.fetch = async (path, init = {}) => {
		calls.push({ path: String(path), method: init.method ?? "GET", body: init.body === undefined ? undefined : JSON.parse(init.body) });
		const { status = 200, body = {} } = respond(String(path), init) ?? {};
		return { ok: status >= 200 && status < 300, status, json: async () => structuredClone(body) };
	};
	t.after(() => { globalThis.fetch = original; });
	return calls;
}

test("PUT /api/financial-cycle carries the period and never an income", async (t) => {
	const calls = mockFetch(t, () => ({ body: { selectedPeriod: period, incomeAmount: null, completedAt: null, actualBalance: null, actualBalanceAt: null } }));
	// Even a caller that passes an income cannot put it on the wire.
	await client.updateFinancialCycle({ selectedPeriod: period, incomeAmount: 900000 });
	assert.deepEqual(calls, [{ path: "/api/financial-cycle", method: "PUT", body: { selectedPeriod: period } }]);
});

test("the reconciliation endpoint is gone from the client", () => {
	assert.equal(client.updateFinancialCycleReconciliation, undefined);
});

// ---- the cycle save (submitter) ----

const draft = { startDate: "2026-11-01", endDate: "2026-11-30", incomeValue: "900.000" };

function submitterWith(overrides = {}) {
	const puts = [];
	const saved = [];
	const deps = {
		updateCycle: async (payload) => (puts.push(payload), { selectedPeriod: payload.selectedPeriod, incomeAmount: null, completedAt: null }),
		saveIncome: (p, income) => void saved.push({ period: p, income }),
		reload: async () => true,
		lock: { current: false },
		...overrides,
	};
	return { puts, saved, submit: settings.createCycleEditSubmitter(deps) };
}

test("saving income writes the browser store and sends the PUT without an income", async () => {
	const { puts, saved, submit } = submitterWith();
	assert.deepEqual(await submit(draft), { status: "saved", reloadFailed: false });
	assert.deepEqual(puts, [{ selectedPeriod: period }]);
	assert.deepEqual(saved, [{ period, income: 900000 }]);
});

test("an emptied income is stored as null and still sends no income", async () => {
	const { puts, saved, submit } = submitterWith();
	await submit({ ...draft, incomeValue: "" });
	assert.deepEqual(puts, [{ selectedPeriod: period }]);
	assert.deepEqual(saved, [{ period, income: null }]);
});

test("a rejected PUT stores nothing and an invalid draft sends and stores nothing", async () => {
	const rejected = submitterWith({ updateCycle: async () => { throw new client.ApiError("Request to /api/financial-cycle failed (500)"); } });
	assert.equal((await rejected.submit(draft)).status, "failed");
	assert.deepEqual(rejected.saved, []);
	const invalid = submitterWith();
	assert.deepEqual(await invalid.submit({ ...draft, incomeValue: "abc" }), { status: "failed", message: settings.CYCLE_INCOME_INVALID_MESSAGE });
	assert.deepEqual(invalid.puts, []);
	assert.deepEqual(invalid.saved, []);
});

test("an income-only save reuses the loaded summary without a reload, and a period change reloads", async () => {
	const reloads = [];
	const reused = [];
	const make = (extra) => submitterWith({
		reload: async () => (reloads.push("reload"), true),
		prepareIncomeOnlyReuse: () => (savedCycle) => (reused.push(savedCycle), true),
		...extra,
	});
	const incomeOnly = make();
	assert.deepEqual(await incomeOnly.submit(draft), { status: "saved", reloadFailed: false });
	assert.equal(reused.length, 1);
	assert.deepEqual(reloads, []);
	// The reuse is applied after the income is in the store, so the overlay it feeds already has it.
	const ordered = [];
	const checked = make({
		saveIncome: () => void ordered.push("store"),
		prepareIncomeOnlyReuse: () => () => (ordered.push("reuse"), true),
	});
	await checked.submit(draft);
	assert.deepEqual(ordered, ["store", "reuse"]);
	// A saved period different from the requested one is not reused.
	const moved = make({ updateCycle: async () => ({ selectedPeriod: otherPeriod, incomeAmount: null, completedAt: null }) });
	reused.length = 0;
	await moved.submit(draft);
	assert.equal(reused.length, 0);
	assert.deepEqual(reloads, ["reload"]);
});

test("validation still returns the draft payload with the income for the caller to store", () => {
	assert.deepEqual(settings.validateCycleEditDraft(draft), { ok: true, payload: { selectedPeriod: period, incomeAmount: 900000 } });
});

// ---- wiring in the page (no DOM in this harness, so the source is the contract) ----

test("the page wires the store: overlay, balance without network and sign-out", async () => {
	const source = await read("src/client/pages/DashboardPage.tsx");
	assert.doesNotMatch(source, /updateFinancialCycleReconciliation/);
	assert.match(source, /overlayCycleAmounts\(/);
	assert.match(source, /saveActualBalance\(/);
	assert.doesNotMatch(source, /LegacyCycleAmounts/);
	assert.match(source, /<AccountLogoutItem email=\{profile\?\.email\} \/>/);
	const logout = await read("src/client/components/account/AccountLogoutItem.tsx");
	assert.match(logout, /clearCycleAmounts\(browserStorage\(\), email \?\? ""\)/);
	assert.match(logout, /className="react-account-logout"[\s\S]{0,80}onClick=/);
	// The balance handler never reaches the network.
	const handler = source.match(/const handleSaveActualBalance = async[\s\S]*?\n  \};/)?.[0] ?? "";
	assert.ok(handler.includes("saveActualBalance("), handler);
	assert.doesNotMatch(handler, /fetch|update[A-Z]\w+\(|reloadInBackground/);
	assert.match(handler, /"Saldo real borrado" : "Saldo anotado en este navegador"/);
	// The onboarding setup form stores the income instead of PUTting it.
	const setup = await read("src/client/components/financial-cycle/FinancialCycleSetupForm.tsx");
	assert.match(setup, /updateFinancialCycle\(\{ selectedPeriod: cycle\.selectedPeriod \}\)/);
	assert.match(setup, /onSaved\(cycle\)/);
	assert.match(source, /handleFirstCycleSaved = useCallback\(\(cycle[^)]*\) => \{[\s\S]{0,200}saveCycleIncome\(/);
});

// S2 (T4 finding): sign-out that is not the "Cerrar sesión" click (expired session, /auth/logout visited
// directly, logout in another tab) still ends the browser-only amounts the next time the app sees no session.
test("S2: with no session, every account's amounts are removed and other keys survive", () => {
	const data = new Map([
		[KEY, JSON.stringify({ [PERIOD_KEY]: entry(900000) })],
		["gastos-controlados:cycle-amounts:v1:otra@example.com", JSON.stringify({ [PERIOD_KEY]: entry(1) })],
		["gastos-theme", "dark"],
	]);
	const storage = {
		get length() { return data.size; },
		key: (index) => [...data.keys()][index] ?? null,
		getItem: (key) => data.get(key) ?? null,
		setItem: (key, value) => data.set(key, String(value)),
		removeItem: (key) => data.delete(key),
	};
	store.clearAllCycleAmounts(storage);
	assert.deepEqual([...data.keys()], ["gastos-theme"]);
	assert.doesNotThrow(() => store.clearAllCycleAmounts(null));
	assert.doesNotThrow(() => store.clearAllCycleAmounts({ get length() { throw new Error("denied"); } }));
});

test("S2: the account route and the landing clear the amounts when the session is not authenticated", async () => {
	for (const path of ["src/client/hooks/DashboardRoute.tsx", "src/client/hooks/useLandingSession.ts"]) {
		const source = await read(path);
		assert.match(source, /if \(!(?:session|nextSession)\.authenticated\) clearAllCycleAmounts\(/, path);
	}
});
