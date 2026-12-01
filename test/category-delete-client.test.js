import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createServer as createRawViteServer, loadConfigFromFile } from "vite";

async function load(t) {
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
	const [settings, client, dialog, React, renderer] = await Promise.all([
		vite.ssrLoadModule("/src/client/components/settings/categorySettings.ts"),
		vite.ssrLoadModule("/src/client/api/client.ts"),
		vite.ssrLoadModule("/src/client/components/settings/CategorySettingsDialog.tsx"),
		import("react"),
		import("react-dom/server"),
	]);
	return { settings, client, dialog, React, renderer };
}
const noop = () => {};

test("S9: deleteCategory sends reassignTo as a query only when a choice was made", async (t) => {
	const { client } = await load(t);
	const original = globalThis.fetch;
	t.after(() => {
		globalThis.fetch = original;
	});
	const calls = [];
	globalThis.fetch = async (path, options) => {
		calls.push([path, options.method]);
		return { ok: true, status: 200, json: async () => ({ ok: true }) };
	};
	await client.deleteCategory("Mas cotas");
	await client.deleteCategory("Mas cotas", undefined);
	await client.deleteCategory("Mas cotas", "Gastos/fijos");
	await client.deleteCategory("Mas cotas", null);
	assert.deepEqual(calls, [
		["/api/categories/Mas%20cotas", "DELETE"],
		["/api/categories/Mas%20cotas", "DELETE"],
		["/api/categories/Mas%20cotas?reassignTo=Gastos%2Ffijos", "DELETE"],
		["/api/categories/Mas%20cotas?reassignTo=", "DELETE"],
	]);
	globalThis.fetch = async () => ({
		ok: false,
		status: 400,
		json: async () => ({ error: "La categoría de destino no existe." }),
	});
	await assert.rejects(
		client.deleteCategory("Mascotas", "Nada"),
		(error) => error instanceof client.ApiError && error.message === "La categoría de destino no existe.",
	);
});

test("S9: the select value maps to a choice and the targets exclude the deleted category", async (t) => {
	const { settings } = await load(t);
	assert.deepEqual(settings.parseCategoryDeleteChoice(""), { kind: "unchosen" });
	assert.deepEqual(settings.parseCategoryDeleteChoice("garbage"), { kind: "unchosen" });
	assert.deepEqual(settings.parseCategoryDeleteChoice(settings.CATEGORY_DELETE_NONE_VALUE), { kind: "none" });
	assert.deepEqual(settings.parseCategoryDeleteChoice("target:Viajes"), { kind: "target", name: "Viajes" });
	assert.deepEqual(settings.parseCategoryDeleteChoice("target:"), { kind: "unchosen" });

	const rows = settings.getCategoryDisplayRows([
		{ name: "Comida", builtin: true },
		{ name: "Mascotas", builtin: false },
		{ name: "Viajes", builtin: false },
	]);
	assert.deepEqual(settings.getCategoryDeleteTargets(rows, "mascotas"), ["Comida", "Viajes"]);
	assert.deepEqual(settings.getCategoryDeleteTargets(rows, " Viajes "), ["Comida", "Mascotas"]);
});

test("S9: the confirmation copy states the real consequence of the chosen option, with known counts", async (t) => {
	const { settings } = await load(t);
	const confirm = (rules, options) => settings.getCategoryDeleteConfirmation("  Mascotas ", rules, options);

	const unchosen = confirm(0, { choice: { kind: "unchosen" } });
	assert.equal(unchosen.name, "Mascotas");
	assert.equal(unchosen.title, "¿Eliminar la categoría Mascotas?");
	assert.equal(unchosen.choicePrompt, "¿A qué categoría pasan sus movimientos y reglas?");
	assert.equal(unchosen.canConfirm, false);
	assert.match(unchosen.message, /Elige a qué categoría pasan sus movimientos y reglas/);
	// The default (no options) is the unchosen state: a choice is required.
	assert.equal(confirm(0).canConfirm, false);
	assert.equal(unchosen.confirmLabel, "Eliminar categoría");
	assert.equal(unchosen.cancelLabel, "Cancelar");

	const target = confirm(0, { choice: { kind: "target", name: "Viajes" } });
	assert.equal(target.canConfirm, true);
	assert.equal(target.message, 'Sus movimientos y reglas pasan a "Viajes".');

	const none = confirm(0, { choice: { kind: "none" } });
	assert.equal(none.canConfirm, true);
	assert.equal(none.message, "Sus movimientos quedan sin categoría y se eliminan las reglas que la asignaban.");

	// Known counts: movements of the loaded cycle and the rules that use the category.
	assert.equal(
		confirm(2, { movementsUsingCategory: 3, choice: { kind: "target", name: "Viajes" } }).message,
		'Sus movimientos y reglas pasan a "Viajes". Afecta a 3 movimientos de este ciclo y 2 reglas automáticas.',
	);
	assert.equal(
		confirm(1, { movementsUsingCategory: 1, choice: { kind: "none" } }).message,
		"Sus movimientos quedan sin categoría y se eliminan las reglas que la asignaban. Afecta a 1 movimiento de este ciclo y 1 regla automática.",
	);
	assert.equal(
		confirm(0, { movementsUsingCategory: 4, choice: { kind: "target", name: "Viajes" } }).message,
		'Sus movimientos y reglas pasan a "Viajes". Afecta a 4 movimientos de este ciclo.',
	);
	assert.equal(
		confirm(2, { movementsUsingCategory: null, choice: { kind: "target", name: "Viajes" } }).message,
		'Sus movimientos y reglas pasan a "Viajes". Afecta a 2 reglas automáticas.',
	);
	assert.equal(
		confirm(0, { movementsUsingCategory: 0, choice: { kind: "target", name: "Viajes" } }).message,
		'Sus movimientos y reglas pasan a "Viajes".',
	);
	assert.match(confirm(2, { choice: { kind: "unchosen" } }).message, /Afecta a 2 reglas automáticas\.$/);

	// The old promise (nothing is reassigned) is gone for good.
	for (const options of [undefined, { choice: { kind: "none" } }, { choice: { kind: "target", name: "Viajes" } }]) {
		assert.doesNotMatch(confirm(1, options).message, /conservan su categoría|no se reasigna/);
	}

	// A row that shadows a predetermined name only restores the builtin: no choice, nothing moves.
	const shadow = confirm(3, { shadowsBuiltin: true, movementsUsingCategory: 5 });
	assert.equal(shadow.choicePrompt, null);
	assert.equal(shadow.canConfirm, true);
	assert.match(shadow.message, /vuelve la categoría predeterminada/);
	assert.match(shadow.message, /no cambian/);
	assert.doesNotMatch(shadow.message, /Afecta a/);
});

test("S9: a delete with a choice reloads the period; a plain delete does not", async (t) => {
	const { settings, client } = await load(t);
	const lock = { current: false };
	const calls = [];
	let reloads = 0;
	const build = (overrides = {}) =>
		settings.createCategoryMutationSubmitter({
			upsertCategory: async () => ({ category: {} }),
			deleteCategory: async (name, reassignTo) => {
				calls.push(reassignTo === undefined ? [name] : [name, reassignTo]);
				return { ok: true };
			},
			renameCategory: async () => ({ category: {}, updated: {} }),
			reload: async () => {
				reloads += 1;
				return true;
			},
			lock,
			...overrides,
		});
	const submit = build();

	assert.deepEqual(await submit({ type: "delete", name: " Mascotas ", reassignTo: " Viajes " }), {
		status: "deleted",
		reloadFailed: false,
	});
	assert.deepEqual(await submit({ type: "delete", name: "Gatos", reassignTo: null }), {
		status: "deleted",
		reloadFailed: false,
	});
	assert.deepEqual(calls, [["Mascotas", "Viajes"], ["Gatos", null]]);
	assert.equal(reloads, 2);

	// No choice (a shadow row, or the historical call): only the row goes, nothing to refresh.
	assert.deepEqual(await submit({ type: "delete", name: "Comida" }), { status: "deleted" });
	assert.deepEqual(calls.at(-1), ["Comida"]);
	assert.equal(reloads, 2);

	// A blank target is not a target: it is refused locally like a blank name.
	assert.deepEqual(await submit({ type: "delete", name: "Mascotas", reassignTo: "   " }), {
		status: "failed",
		message: settings.CATEGORY_NAME_REQUIRED_MESSAGE,
	});
	assert.equal(calls.length, 3);

	// Stored but not refreshed: a warning flag, never a failure.
	for (const reload of [null, async () => false, async () => { throw new Error("offline"); }]) {
		assert.deepEqual(await build({ reload })({ type: "delete", name: "Mascotas", reassignTo: null }), {
			status: "deleted",
			reloadFailed: true,
		});
	}

	// A refused delete surfaces the server's message, does not reload and releases the lock.
	const before = reloads;
	const refusing = build({
		deleteCategory: async () => {
			throw new client.ApiError("La categoría de destino no existe.");
		},
	});
	assert.deepEqual(await refusing({ type: "delete", name: "Mascotas", reassignTo: "Nada" }), {
		status: "failed",
		message: "La categoría de destino no existe.",
	});
	assert.equal(reloads, before);
	assert.equal(lock.current, false);

	// Two clicks in one tick send one request.
	const first = submit({ type: "delete", name: "A", reassignTo: null });
	assert.deepEqual(await submit({ type: "delete", name: "B", reassignTo: null }), { status: "busy" });
	await first;
});

test("S9: the in-row confirmation asks where the movements go and blocks confirming until chosen", async (t) => {
	const { settings, dialog, React, renderer } = await load(t);
	const custom = { name: "Mascotas", color: "#ff8800", label: "Personalizada", builtin: false, canDelete: true, shadowsBuiltin: false, canRename: true };
	const render = (confirmation, extra = {}) =>
		renderer.renderToStaticMarkup(
			React.createElement(dialog.CategorySettingsRow, {
				row: custom,
				confirmation,
				busy: false,
				deleteTargets: ["Comida", "Viajes"],
				onEdit: noop,
				onRequestDelete: noop,
				onCancelDelete: noop,
				onConfirmDelete: noop,
				...extra,
			}),
		);

	const unchosen = render(settings.getCategoryDeleteConfirmation("Mascotas", 2, { choice: { kind: "unchosen" } }));
	assert.match(unchosen, /¿A qué categoría pasan sus movimientos y reglas\?/);
	assert.match(unchosen, /<select[^>]*class="react-settings-delete-select"/);
	assert.match(unchosen, /<option value="" selected="">Elige una categoría<\/option>/);
	assert.match(unchosen, /<option value="target:Comida">Comida<\/option>/);
	assert.match(unchosen, /<option value="target:Viajes">Viajes<\/option>/);
	assert.match(unchosen, /<option value="none">Sin categoría<\/option>/);
	// The deleted category is not offered as its own destination.
	assert.doesNotMatch(unchosen, /<option value="target:Mascotas"/);
	assert.match(unchosen, /react-category-delete-confirm[^>]*disabled=""/);
	assert.match(unchosen, /Elige a qué categoría pasan/);

	const chosen = render(
		settings.getCategoryDeleteConfirmation("Mascotas", 0, { choice: { kind: "target", name: "Viajes" } }),
		{ deleteChoice: "target:Viajes" },
	);
	assert.match(chosen, /<option value="target:Viajes" selected="">Viajes<\/option>/);
	assert.match(chosen, /Sus movimientos y reglas pasan a &quot;Viajes&quot;\./);
	assert.doesNotMatch(chosen, /react-category-delete-confirm[^>]*disabled=""/);

	const none = render(
		settings.getCategoryDeleteConfirmation("Mascotas", 0, { choice: { kind: "none" } }),
		{ deleteChoice: "none" },
	);
	assert.match(none, /<option value="none" selected="">Sin categoría<\/option>/);
	assert.doesNotMatch(none, /react-category-delete-confirm[^>]*disabled=""/);

	// While a mutation is in flight the select and both buttons are disabled.
	const busy = render(
		settings.getCategoryDeleteConfirmation("Mascotas", 0, { choice: { kind: "none" } }),
		{ deleteChoice: "none", busy: true },
	);
	assert.equal((busy.match(/disabled=""/g) ?? []).length, 3);

	// A shadow row has nothing to choose: no select, and confirming is allowed.
	const shadowRow = { ...custom, name: "Comida", shadowsBuiltin: true, canRename: false };
	const shadow = render(
		settings.getCategoryDeleteConfirmation("Comida", 1, { shadowsBuiltin: true }),
		{ row: shadowRow },
	);
	assert.doesNotMatch(shadow, /<select/);
	assert.match(shadow, /vuelve la categoría predeterminada/);
	assert.doesNotMatch(shadow, /react-category-delete-confirm[^>]*disabled=""/);
});

test("S9: the dialog sends the chosen destination and styles the select like the form fields", async () => {
	const [source, styles] = await Promise.all([
		readFile(new URL("../src/client/components/settings/CategorySettingsDialog.tsx", import.meta.url), "utf8"),
		readFile(new URL("../src/client/settings.css", import.meta.url), "utf8"),
	]);
	// The mutation carries the destination: a name, null for "Sin categoría", nothing for a shadow row.
	assert.match(source, /type: "delete", name, reassignTo/);
	assert.match(source, /parseCategoryDeleteChoice\(deleteChoice\)/);
	assert.match(source, /getCategoryDeleteTargets\(rows, row\.name\)/);
	assert.match(source, /shadowsBuiltin: row\.shadowsBuiltin/);
	assert.match(source, /Categoría eliminada/);
	// The select fills the confirmation card, meets the 44px touch target and has a dark variant.
	assert.match(styles, /\.react-settings-delete-confirmation \.react-settings-delete-choice \{/);
	const select = styles.match(/\.react-settings-delete-confirmation \.react-settings-delete-select \{[^}]*\}/)?.[0] ?? "";
	assert.match(select, /width: 100%/);
	assert.match(select, /min-height: 44px/);
	assert.match(styles, /:root\[data-theme="dark"\][^{]*\.react-settings-delete-select/);
});
