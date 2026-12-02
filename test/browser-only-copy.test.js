import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { after } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

// odd/tasks/browser-cycle-amounts.md (S7): every surface that explains how the app works or asks for income or
// balance says, in plain words, that the income, the balance and what remains are not stored by us and live
// only in this browser while the session is open.
const vite = await createServer({
	configFile: false,
	envFile: false,
	optimizeDeps: { noDiscovery: true, include: [] },
	server: { middlewareMode: true, hmr: false, ws: false, watch: null },
});
after(() => vite.close());

const load = (path) => vite.ssrLoadModule(path);
const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const plain = (markup) => markup.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const FORBIDDEN = /localmente|en tu dispositivo|\bper[ií]odos?\b|localStorage/i;

const INCOME_NOTE = "Tu ingreso queda solo en este navegador mientras tengas la sesión abierta. No lo guardamos.";
const BALANCE_NOTE = "Tu saldo queda solo en este navegador mientras tengas la sesión abierta. No lo guardamos.";
const GAUGE_NOTE = "Tu ingreso y lo que te queda se calculan en este navegador; no los guardamos.";
const CANONICAL = "queda solo en este navegador mientras tengas la sesión abierta";

test("S7: the Gmail consent storage note separates what the server keeps from what stays in the browser", async () => {
	const { getGmailConsentCopy } = await load("/src/client/components/gmail/gmailConsent.ts");
	const note = getGmailConsentCopy().storageNote;
	assert.equal(
		note,
		"Lo que tú decides aplicar —categorías, reglas, correcciones, gastos manuales y las fechas de tu ciclo— se guarda en nuestro servidor, ligado a tu cuenta. Tu ingreso, tu saldo y lo que te queda no se guardan: quedan solo en este navegador mientras tengas la sesión abierta.",
	);
	assert.doesNotMatch(note, FORBIDDEN);
	const source = await read("src/client/components/gmail/gmailConsent.ts");
	assert.doesNotMatch(source, /Nothing is kept in the browser/);
	assert.match(source, /income, the actual balance and what remains/);
});

test("S7: the income field in cycle setup and cycle edit carries the browser-only hint, tied by aria-describedby", async () => {
	const settings = await load("/src/client/components/financial-cycle/cycleSettings.ts");
	assert.equal(settings.CYCLE_INCOME_BROWSER_NOTE, INCOME_NOTE);
	assert.ok(settings.CYCLE_INCOME_BROWSER_NOTE.includes(CANONICAL));

	const edit = await load("/src/client/components/financial-cycle/FinancialCycleEditDialog.tsx");
	const cycle = { selectedPeriod: { startDate: "2026-11-01", endDateExclusive: "2026-12-01" }, incomeAmount: 900000, completedAt: null };
	const editHtml = renderToStaticMarkup(createElement(edit.FinancialCycleEditDialog, {
		isOpen: true, cycle, onClose() {}, submitCycle: async () => ({ status: "saved", reloadFailed: false }), onSaved() {},
	}));
	const setup = await load("/src/client/components/financial-cycle/FinancialCycleSetupForm.tsx");
	const setupHtml = renderToStaticMarkup(createElement(setup.FinancialCycleSetupForm, { onSaved() {} }));

	for (const [name, html] of [["edit", editHtml], ["setup", setupHtml]]) {
		assert.ok(plain(html).includes(INCOME_NOTE), `${name}: hint text`);
		const noteId = html.match(/<p class="cycle-help"[^>]*id="([^"]+)"[^>]*>Tu ingreso queda solo/)?.[1]
			?? html.match(/<p[^>]*id="([^"]+)"[^>]*class="cycle-help"[^>]*>Tu ingreso queda solo/)?.[1];
		assert.ok(noteId, `${name}: the hint has an id`);
		const input = html.match(/<input[^>]*id="financial-cycle-income"[^>]*>/)?.[0] ?? "";
		const described = input.match(/aria-describedby="([^"]+)"/)?.[1].split(" ") ?? [];
		assert.ok(described.includes(noteId), `${name}: the income input is described by the hint`);
		assert.ok(described.includes("financial-cycle-income-help"), `${name}: the existing help stays described`);
		assert.ok(plain(html).includes("Lo usamos para tu medidor. Puedes agregarlo después."), `${name}: existing help kept`);
	}
});

test("S7: the balance input in the reconciliation chip carries the browser-only hint, tied by aria-describedby", async () => {
	const chip = await load("/src/client/components/analytics/AccountReconciliationChip.tsx");
	const recon = await load("/src/client/components/analytics/accountReconciliation.ts");
	assert.equal(chip.BALANCE_BROWSER_NOTE, BALANCE_NOTE);
	assert.ok(chip.BALANCE_BROWSER_NOTE.includes(CANONICAL));
	const model = recon.getAccountReconciliation({
		incomeAmount: 1_450_000, totalSpending: 912_430, pendingAmountCount: 0, actualBalance: null, actualBalanceAt: null, transactions: [],
	});
	const html = renderToStaticMarkup(createElement(chip.AccountReconciliationChip, { model, onSave: async () => {}, defaultOpen: true }));
	assert.ok(plain(html).includes(BALANCE_NOTE));
	const noteId = html.match(/<p[^>]*id="([^"]+)"[^>]*>(?:(?!<\/p>)[\s\S])*Tu saldo queda solo/)?.[1];
	assert.ok(noteId, "the hint has an id");
	const input = html.match(/<input[^>]*class="react-recon-input"[^>]*>/)?.[0] ?? "";
	const described = input.match(/aria-describedby="([^"]+)"/)?.[1].split(" ") ?? [];
	assert.ok(described.includes(noteId), "the balance input is described by the hint");
	assert.ok(described.length >= 2, "the sign checkbox label stays described too");
	assert.doesNotMatch(BALANCE_NOTE, FORBIDDEN);
});

test("S7: the pace gauge details say the income and what remains are computed in the browser, muted and small", async () => {
	const gauge = await load("/src/client/components/analytics/DashboardPaceGauge.tsx");
	const pace = await load("/src/client/components/analytics/dashboardPace.ts");
	assert.equal(gauge.PACE_BROWSER_NOTE, GAUGE_NOTE);
	const income = pace.getDashboardPace({
		startDate: "2026-11-01", endDateExclusive: "2026-12-01", incomeAmount: 1_000_000, totalSpending: 400_000, today: { year: 2026, month: 11, day: 15 },
	});
	const html = renderToStaticMarkup(createElement(gauge.DashboardPaceGauge, { pace: income }));
	assert.match(html, /<p class="react-pace-gauge-browser-note">Tu ingreso y lo que te queda se calculan en este navegador; no los guardamos\.<\/p>/);
	const compact = renderToStaticMarkup(createElement(gauge.DashboardPaceGauge, { pace: income, compact: true }));
	assert.doesNotMatch(compact, /react-pace-gauge-browser-note/);
	const css = await read("src/client/components/analytics/dashboard-pace.css");
	const rule = css.match(/\.react-pace-gauge-browser-note\s*\{([^}]*)\}/)?.[1] ?? "";
	assert.match(rule, /font-size:\s*13px/);
	assert.match(rule, /color:\s*var\(--color-ink-muted/);
});

test("S7: landing how-it-works step 02 says the income stays only in the browser and keeps its options", async () => {
	const { LandingHowItWorksSection } = await load("/src/client/components/landing/LandingHowItWorksSection.tsx");
	const html = renderToStaticMarkup(createElement(LandingHowItWorksSection));
	const titles = [...html.matchAll(/<h3>([^<]+)<\/h3>/g)].map((match) => match[1]);
	assert.deepEqual(titles, ["Conectar", "Tu ciclo", "Tu medidor"]);
	const text = plain(html);
	for (const option of ["Mes calendario", "Desde mi día de pago", "Otro rango"]) assert.ok(text.includes(option), option);
	assert.match(text, /Suma tu ingreso \(es opcional\): queda solo en este navegador mientras tengas la sesión abierta y no lo guardamos\./);
	assert.doesNotMatch(text, FORBIDDEN);
});

test("S7: DEPLOYMENT.md and GMAIL_SETUP.md say income and balance are never stored server-side", async () => {
	const deployment = await read("DEPLOYMENT.md");
	const privacy = deployment.split("\n").find((line) => line.startsWith("> Privacidad")) ?? "";
	assert.match(privacy, /ingreso/);
	assert.match(privacy, /saldo/);
	assert.match(privacy, /nunca se guardan en el servidor/);
	assert.match(privacy, /cerrar sesión/);
	assert.match(privacy, /se borran al iniciar el servidor/);
	const gmail = await read("GMAIL_SETUP.md");
	const intro = gmail.split("\n")[2];
	assert.match(intro, /income/i);
	assert.match(intro, /balance/i);
	assert.match(intro, /never stored on the server/);
	assert.match(intro, /signing out/);
	assert.match(intro, /wiped when the server starts/);
});
