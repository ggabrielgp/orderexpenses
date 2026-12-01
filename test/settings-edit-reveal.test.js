import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createServer as createRawViteServer, loadConfigFromFile } from "vite";

async function createSettingsVite(t) {
	const configPath = fileURLToPath(new URL("../vite.config.ts", import.meta.url));
	const loadedConfig = await loadConfigFromFile({ command: "serve", mode: "test" }, configPath);
	const vite = await createRawViteServer({
		...loadedConfig?.config,
		configFile: false,
		envFile: false,
		appType: "custom",
		optimizeDeps: { noDiscovery: true, include: [] },
		server: { middlewareMode: true, hmr: false, ws: false, watch: null },
	});
	t.after(() => vite.close());
	return vite;
}

/** A fake element recording what `revealEditForm` does to it. */
function createFakeElement({ reduceMotion = false, withView = true } = {}) {
	const calls = { scroll: [], focus: [], reads: 0, classes: [] };
	const classes = new Set();
	const element = {
		scrollIntoView: (options) => calls.scroll.push(options),
		focus: (options) => calls.focus.push(options),
		classList: {
			add: (name) => {
				classes.add(name);
				calls.classes.push(`add:${name}`);
			},
			remove: (name) => {
				classes.delete(name);
				calls.classes.push(`remove:${name}`);
			},
			contains: (name) => classes.has(name),
		},
		ownerDocument: withView
			? {
					defaultView: {
						matchMedia: (query) => ({
							matches: reduceMotion && query === "(prefers-reduced-motion: reduce)",
						}),
					},
				}
			: undefined,
	};
	Object.defineProperty(element, "offsetWidth", {
		get() {
			calls.reads += 1;
			return 100;
		},
	});
	return { element, calls };
}

test("S10: Editar scrolls the panel smoothly to the form, focuses the heading and highlights the card", async (t) => {
	const vite = await createSettingsVite(t);
	const { revealEditForm } = await vite.ssrLoadModule("/src/client/components/settings/revealEditForm.ts");

	const form = createFakeElement();
	const heading = createFakeElement();
	revealEditForm(form.element, heading.element);
	assert.deepEqual(form.calls.scroll, [{ behavior: "smooth", block: "start" }]);
	// Focus lands on the heading without a second, competing scroll.
	assert.deepEqual(heading.calls.focus, [{ preventScroll: true }]);
	assert.equal(form.calls.focus.length, 0);
	assert.equal(form.element.classList.contains("is-revealed"), true);
});

test("S10: the reveal is instant under reduced motion", async (t) => {
	const vite = await createSettingsVite(t);
	const { revealEditForm } = await vite.ssrLoadModule("/src/client/components/settings/revealEditForm.ts");

	const form = createFakeElement({ reduceMotion: true });
	const heading = createFakeElement();
	revealEditForm(form.element, heading.element);
	assert.deepEqual(form.calls.scroll, [{ behavior: "auto", block: "start" }]);
	assert.deepEqual(heading.calls.focus, [{ preventScroll: true }]);
	assert.equal(form.element.classList.contains("is-revealed"), true);
});

test("S10: revealing twice restarts the highlight and a missing form or heading is harmless", async (t) => {
	const vite = await createSettingsVite(t);
	const { revealEditForm } = await vite.ssrLoadModule("/src/client/components/settings/revealEditForm.ts");

	const form = createFakeElement();
	revealEditForm(form.element, null);
	revealEditForm(form.element, null);
	// The class is removed, layout is read, then it is added again so the animation replays.
	assert.deepEqual(form.calls.classes, [
		"remove:is-revealed",
		"add:is-revealed",
		"remove:is-revealed",
		"add:is-revealed",
	]);
	assert.equal(form.calls.reads, 2);
	assert.equal(form.calls.scroll.length, 2);

	// No form (the row's effect ran before the form mounted): nothing throws and nothing is focused.
	const heading = createFakeElement();
	assert.doesNotThrow(() => revealEditForm(null, heading.element));
	assert.equal(heading.calls.focus.length, 0);

	// Without a window the motion preference is unknown: it stays smooth and never throws.
	const detached = createFakeElement({ withView: false });
	assert.doesNotThrow(() => revealEditForm(detached.element, null));
	assert.deepEqual(detached.calls.scroll, [{ behavior: "smooth", block: "start" }]);
});

test("S11: the rule form offers the cycle's counterparties as capped picks with counts, never stored", async (t) => {
	const vite = await createSettingsVite(t);
	const [React, renderer, dialog, usageModule] = await Promise.all([
		import("react"),
		import("react-dom/server"),
		vite.ssrLoadModule("/src/client/components/settings/CounterpartyRulesDialog.tsx"),
		vite.ssrLoadModule("/src/client/components/settings/settingsUsage.ts"),
	]);
	const tx = (counterparty) => ({ id: `${counterparty}-${Math.random()}`, amount: 1, counterparty, category: "Comida" });
	const render = (usage) =>
		renderer.renderToStaticMarkup(
			React.createElement(dialog.CounterpartyRulesContent, {
				isOpen: true,
				usage,
				submitMutation: async () => ({ status: "saved", reloadFailed: false }),
			}),
		);

	const usage = usageModule.summarizeSettingsUsage([
		tx("Café Juan"),
		tx("Café Juan"),
		tx("Café Juan"),
		tx("Uber"),
		tx("Uber"),
		tx("Netflix"),
	]);
	const markup = render(usage);
	assert.match(markup, /En este ciclo, sin regla/);
	assert.match(markup, /aria-label="Usar Café Juan \(3 movimientos\)"/);
	assert.match(markup, /aria-label="Usar Uber \(2 movimientos\)"/);
	assert.match(markup, /aria-label="Usar Netflix \(1 movimiento\)"/);
	// Most frequent first, and nothing is pressed while the draft is empty.
	assert.ok(markup.indexOf("Usar Café Juan") < markup.indexOf("Usar Uber"));
	assert.ok(markup.indexOf("Usar Uber") < markup.indexOf("Usar Netflix"));
	assert.equal((markup.match(/aria-pressed="false"/g) ?? []).length, 3);
	assert.doesNotMatch(markup, /aria-pressed="true"/);

	// More counterparties than the cap: only MAX_COUNTERPARTY_PICKS become picks.
	const many = usageModule.summarizeSettingsUsage(
		Array.from({ length: dialog.MAX_COUNTERPARTY_PICKS + 5 }, (_, index) => tx(`Comercio ${index}`)),
	);
	assert.equal(
		(render(many).match(/class="react-counterparty-pick"/g) ?? []).length,
		dialog.MAX_COUNTERPARTY_PICKS,
	);

	// No loaded cycle (or an empty one) offers no picks and no empty group.
	for (const none of [null, usageModule.summarizeSettingsUsage([])]) {
		assert.doesNotMatch(render(none), /react-counterparty-picks|En este ciclo, sin regla/);
	}
});

test("S11: picks are hidden while editing, excluded when ruled and only fill the draft", async () => {
	const source = await readFile(
		new URL("../src/client/components/settings/CounterpartyRulesDialog.tsx", import.meta.url),
		"utf8",
	);
	// Derived at render time from the loaded cycle and the stored rules' keys.
	assert.match(source, /getCounterpartySuggestions\(usage, ruled\)/);
	assert.match(source, /suggestions\.slice\(0, MAX_COUNTERPARTY_PICKS\)/);
	// Editing a rule keeps its comercio fixed, so the picks disappear.
	assert.match(source, /!isEditing && suggestions\.length > 0/);
	assert.match(source, /aria-pressed=\{normalizeCounterpartyKey\(draft\.counterparty\) === key\}/);
	// A pick only fills the form field; it never calls the submitter or any API.
	assert.match(
		source,
		/onClick=\{\(\) => setDraft\(\(current\) => \(\{ \.\.\.current, counterparty: name \}\)\)\}/,
	);
});
