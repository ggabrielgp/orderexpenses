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
async function load(t) {
	const vite = await createSettingsVite(t);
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

test("S8: only a custom row that does not shadow a predetermined name can be renamed", async (t) => {
	const { settings } = await load(t);
	const rows = settings.getCategoryDisplayRows([
		{ name: "Comida", color: "#f97316", builtin: true },
		{ name: "Mascotas", color: "#112233", builtin: false },
		{ name: "Salud", color: "#112233", builtin: false, shadowsBuiltin: true },
		{ name: "Misterio", color: "#112233" },
	]);
	const byName = new Map(rows.map((row) => [row.name, row]));
	assert.equal(byName.get("Mascotas").canRename, true);
	assert.equal(byName.get("Mascotas").shadowsBuiltin, false);
	assert.equal(byName.get("Comida").canRename, false);
	assert.equal(byName.get("Salud").canRename, false);
	assert.equal(byName.get("Salud").shadowsBuiltin, true);
	// Deletion is untouched: a shadow row still deletes (it restores the builtin).
	assert.equal(byName.get("Salud").canDelete, true);
	assert.equal(byName.get("Misterio").canRename, false);
});

test("S8: renameCategory sends PATCH with the new name and colour and surfaces the server's message", async (t) => {
	const { client } = await load(t);
	const original = globalThis.fetch;
	t.after(() => {
		globalThis.fetch = original;
	});
	const calls = [];
	globalThis.fetch = async (path, options) => {
		calls.push({ path, method: options.method, body: JSON.parse(options.body), headers: options.headers });
		return {
			ok: true,
			status: 200,
			json: async () => ({
				category: { name: "Animales", color: "#aabbcc" },
				updated: { rules: 1, manualMovements: 2, overrides: 3 },
			}),
		};
	};
	const response = await client.renameCategory("Mas cotas/1", { name: "Animales", color: "#aabbcc" });
	assert.deepEqual(response.updated, { rules: 1, manualMovements: 2, overrides: 3 });
	assert.equal(calls[0].path, "/api/categories/Mas%20cotas%2F1");
	assert.equal(calls[0].method, "PATCH");
	assert.deepEqual(calls[0].body, { name: "Animales", color: "#aabbcc" });
	assert.equal(calls[0].headers["content-type"], "application/json");

	globalThis.fetch = async () => ({
		ok: false,
		status: 409,
		json: async () => ({ error: "Ya existe una categoría con ese nombre." }),
	});
	await assert.rejects(
		client.renameCategory("Mascotas", { name: "Viajes", color: "#aabbcc" }),
		(error) => error instanceof client.ApiError && error.message === "Ya existe una categoría con ese nombre.",
	);
});

test("S8: the submitter validates a rename, sends it once, reloads the period and reports reload failures as warnings", async (t) => {
	const { settings, client } = await load(t);
	const lock = { current: false };
	const calls = [];
	let reloads = 0;
	const build = (overrides = {}) =>
		settings.createCategoryMutationSubmitter({
			upsertCategory: async () => {
				throw new Error("upsert must not be used for a rename");
			},
			deleteCategory: async () => ({ ok: true }),
			renameCategory: async (from, payload) => {
				calls.push([from, payload]);
				return { category: payload, updated: { rules: 1, manualMovements: 0, overrides: 0 } };
			},
			reload: async () => {
				reloads += 1;
				return true;
			},
			lock,
			...overrides,
		});
	const submit = build();

	// Invalid drafts never leave and never take the lock.
	assert.deepEqual(
		await submit({ type: "rename", from: "Mascotas", draft: { name: "  ", color: "#112233" } }),
		{ status: "failed", message: settings.CATEGORY_NAME_REQUIRED_MESSAGE },
	);
	assert.deepEqual(
		await submit({ type: "rename", from: "Mascotas", draft: { name: "Animales", color: "x" } }),
		{ status: "failed", message: settings.CATEGORY_COLOR_INVALID_MESSAGE },
	);
	assert.deepEqual(
		await submit({ type: "rename", from: "  ", draft: { name: "Animales", color: "#112233" } }),
		{ status: "failed", message: settings.CATEGORY_NAME_REQUIRED_MESSAGE },
	);
	assert.deepEqual(calls, []);
	assert.equal(reloads, 0);
	assert.equal(lock.current, false);

	// A valid rename sends the normalized payload, reloads and releases the lock.
	assert.deepEqual(
		await submit({ type: "rename", from: " Mascotas ", draft: { name: "  Animales  ", color: "#112233" } }),
		{ status: "renamed", reloadFailed: false },
	);
	assert.deepEqual(calls, [["Mascotas", { name: "Animales", color: "#112233" }]]);
	assert.equal(reloads, 1);
	assert.equal(lock.current, false);

	// The same tick: the second attempt is busy and sends nothing.
	const first = submit({ type: "rename", from: "Mascotas", draft: { name: "Animales", color: "#112233" } });
	const second = submit({ type: "rename", from: "Mascotas", draft: { name: "Animales", color: "#112233" } });
	assert.deepEqual(await second, { status: "busy" });
	await first;
	assert.equal(calls.length, 2);

	// The write is stored but the refresh is not: a warning flag, never a failure.
	for (const reload of [null, async () => false, async () => { throw new Error("offline"); }]) {
		assert.deepEqual(
			await build({ reload })({ type: "rename", from: "Mascotas", draft: { name: "Animales", color: "#112233" } }),
			{ status: "renamed", reloadFailed: true },
		);
	}

	// A refused rename shows the server's message, does not reload, and stays retryable.
	const before = reloads;
	const refusing = build({
		renameCategory: async () => {
			throw new client.ApiError("Ya existe una categoría con ese nombre.");
		},
	});
	assert.deepEqual(
		await refusing({ type: "rename", from: "Mascotas", draft: { name: "Viajes", color: "#112233" } }),
		{ status: "failed", message: "Ya existe una categoría con ese nombre." },
	);
	assert.equal(reloads, before);
	assert.equal(lock.current, false);
});

test("S8: the phase predicate and failure copy treat a rename like any settled attempt", async (t) => {
	const { settings } = await load(t);
	assert.equal(settings.shouldClearCategoryMutationPhase({ status: "renamed", reloadFailed: false }), true);
	assert.equal(settings.shouldClearCategoryMutationPhase({ status: "busy" }), false);
	assert.match(settings.CATEGORY_RELOAD_FAILED_MESSAGE, /no se pudo actualizar/);
});

test("S8: the form edits the name only for a renameable row and explains the cascade", async (t) => {
	const { dialog } = await load(t);
	const source = await readFile(
		new URL("../src/client/components/settings/CategorySettingsDialog.tsx", import.meta.url),
		"utf8",
	);
	// The name is read-only exactly when the loaded row cannot be renamed.
	assert.match(source, /readOnly=\{isEditing && !canRename\}/);
	assert.match(source, /const canRename = editingRow\?\.canRename === true/);
	// A changed name is a rename; an unchanged one stays the existing upsert (colour only).
	assert.match(source, /type: "rename", from: editingName, draft/);
	assert.match(source, /type: "upsert", draft/);
	assert.match(source, /Al cambiar el nombre, tus movimientos y reglas pasan al nuevo nombre\./);
	assert.match(source, /Categoría actualizada/);
	assert.equal(typeof dialog.CategorySettingsContent, "function");
});

test("S8: the dashboard wires renameCategory and the period reload into the category submitter", async () => {
	const page = await readFile(new URL("../src/client/pages/DashboardPage.tsx", import.meta.url), "utf8");
	const block = page.match(/createCategoryMutationSubmitter\(\{[\s\S]*?\}\),/)?.[0] ?? "";
	assert.match(block, /renameCategory,/);
	assert.match(block, /reload: financialDashboard\?\.reloadInBackground \?\? null/);
});

test("S8: existing upsert and delete submissions still behave as before", async (t) => {
	const { settings } = await load(t);
	const calls = [];
	const submit = settings.createCategoryMutationSubmitter({
		upsertCategory: async (payload) => {
			calls.push(["PUT", payload]);
			return { category: payload };
		},
		deleteCategory: async (name) => {
			calls.push(["DELETE", name]);
			return { ok: true };
		},
		renameCategory: async () => {
			throw new Error("not a rename");
		},
		reload: async () => {
			throw new Error("a plain save or delete never reloads");
		},
		lock: { current: false },
	});
	assert.deepEqual(await submit({ type: "upsert", draft: { name: " Casa ", color: "#22c55e" } }), { status: "saved" });
	assert.deepEqual(await submit({ type: "delete", name: " Casa " }), { status: "deleted" });
	assert.deepEqual(calls, [["PUT", { name: "Casa", color: "#22c55e" }], ["DELETE", "Casa"]]);
});
