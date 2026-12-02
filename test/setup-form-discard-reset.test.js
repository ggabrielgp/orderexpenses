import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createServer } from "vite";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

let vite;
let cache;
let setup;

test.before(async () => {
	cache = await mkdtemp(join(process.env.TMPDIR || tmpdir(), "setup-form-discard-"));
	vite = await createServer({
		configFile: false,
		envFile: false,
		cacheDir: cache,
		optimizeDeps: { noDiscovery: true, include: [] },
		server: { middlewareMode: true, hmr: false, ws: false, watch: null },
	});
	setup = await vite.ssrLoadModule("/src/client/components/financial-cycle/FinancialCycleSetupForm.tsx");
});

test.after(async () => {
	await vite?.close();
	if (cache) await rm(cache, { recursive: true, force: true });
});

const period = { startDate: "2026-12-01", endDateExclusive: "2027-01-01" };

test("S3: Descartar resets option, payDay, income, dates, range selection and every message to their initial values", () => {
	const initial = setup.createFinancialSetupDraft(period);
	assert.deepEqual(initial, {
		option: "calendar",
		payDay: 25,
		incomeValue: "",
		startDate: "2026-12-01",
		endDate: "2026-12-31",
		awaitingRangeEnd: false,
	});

	const calls = {};
	const record = (name) => (value) => {
		calls[name] = value;
	};
	setup.resetFinancialSetupForm(initial, {
		setOption: record("option"),
		setPayDay: record("payDay"),
		setIncomeValue: record("incomeValue"),
		setStartDate: record("startDate"),
		setEndDate: record("endDate"),
		setAwaitingRangeEnd: record("awaitingRangeEnd"),
		setError: record("error"),
		setIncomeError: record("incomeError"),
		setCalendarError: record("calendarError"),
	});
	assert.deepEqual(calls, {
		option: "calendar",
		payDay: 25,
		incomeValue: "",
		startDate: "2026-12-01",
		endDate: "2026-12-31",
		awaitingRangeEnd: false,
		error: null,
		incomeError: null,
		calendarError: null,
	});
});

test("S3: only the Descartar action resets the retained draft; a clean cancel keeps the form as it was", async () => {
	const source = await read("src/client/components/financial-cycle/FinancialCycleSetupForm.tsx");
	const form = source.slice(source.indexOf("export function FinancialCycleSetupForm"));
	// The prompt's Descartar resets after closing; the guard's own onDiscard (clean Cancelar / Esc) does not.
	assert.match(form, /<DiscardChangesPrompt[\s\S]*?onDiscard=\{[^}]*confirmDiscard\(\)[^}]*resetForm\(\)[^}]*\}/);
	const guard = form.slice(form.indexOf("useDiscardGuard({"), form.indexOf("});", form.indexOf("useDiscardGuard({")));
	assert.doesNotMatch(guard, /resetForm/);
});
