import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createServer } from "vite";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

let vite;
let cache;
let categories;
let rules;

test.before(async () => {
	cache = await mkdtemp(join(process.env.TMPDIR || tmpdir(), "settings-draft-dirty-"));
	vite = await createServer({
		configFile: false,
		envFile: false,
		cacheDir: cache,
		optimizeDeps: { noDiscovery: true, include: [] },
		server: { middlewareMode: true, hmr: false, ws: false, watch: null },
	});
	categories = await vite.ssrLoadModule("/src/client/components/settings/categorySettings.ts");
	rules = await vite.ssrLoadModule("/src/client/components/settings/counterpartyRules.ts");
});

test.after(async () => {
	await vite?.close();
	if (cache) await rm(cache, { recursive: true, force: true });
});

test("S3: a new category is dirty only once a name is typed", () => {
	const fresh = categories.createCategoryDraft();
	assert.equal(categories.isCategoryDraftDirty(fresh, null), false);
	assert.equal(categories.isCategoryDraftDirty({ ...fresh, name: "   " }, null), false);
	assert.equal(categories.isCategoryDraftDirty({ ...fresh, name: "Café" }, null), true);
});

test("S3: editing a category is dirty only when name or colour differ from the row loaded by Editar", () => {
	const loaded = { name: "Comida", color: "#22c55e" };
	// Pressing Editar and closing without changes must not prompt.
	assert.equal(categories.isCategoryDraftDirty({ ...loaded }, loaded), false);
	assert.equal(categories.isCategoryDraftDirty({ name: "Comida  ", color: "#22C55E" }, loaded), false);
	assert.equal(categories.isCategoryDraftDirty({ name: "Comidas", color: loaded.color }, loaded), true);
	assert.equal(categories.isCategoryDraftDirty({ name: loaded.name, color: "#ef4444" }, loaded), true);
	// Clearing the name of a loaded row is a change.
	assert.equal(categories.isCategoryDraftDirty({ name: "", color: loaded.color }, loaded), true);
});

test("S3: a new counterparty rule is dirty once a counterparty or a category is chosen", () => {
	const fresh = rules.createCounterpartyRuleDraft();
	assert.equal(rules.isCounterpartyRuleDraftDirty(fresh, null), false);
	assert.equal(rules.isCounterpartyRuleDraftDirty({ ...fresh, counterparty: "  " }, null), false);
	assert.equal(rules.isCounterpartyRuleDraftDirty({ ...fresh, counterparty: "Jumbo" }, null), true);
	assert.equal(rules.isCounterpartyRuleDraftDirty({ ...fresh, category: "Comida" }, null), true);
	assert.equal(rules.isCounterpartyRuleDraftDirty({ ...fresh, category: "" }, null), false);
});

test("S3: editing a counterparty rule is dirty only when counterparty or category differ from the row loaded by Editar", () => {
	const loaded = { counterparty: "Jumbo", category: "Comida" };
	assert.equal(rules.isCounterpartyRuleDraftDirty({ ...loaded }, loaded), false);
	assert.equal(rules.isCounterpartyRuleDraftDirty({ counterparty: "Jumbo ", category: "Comida" }, loaded), false);
	assert.equal(rules.isCounterpartyRuleDraftDirty({ counterparty: "Lider", category: "Comida" }, loaded), true);
	assert.equal(rules.isCounterpartyRuleDraftDirty({ counterparty: "Jumbo", category: "Hogar" }, loaded), true);
	// A row whose category left the catalog loads with no selectable category: unchanged is still clean.
	const orphan = { counterparty: "Jumbo", category: null };
	assert.equal(rules.isCounterpartyRuleDraftDirty({ ...orphan }, orphan), false);
	assert.equal(rules.isCounterpartyRuleDraftDirty({ counterparty: "Jumbo", category: "Comida" }, orphan), true);
});

test("S3: both settings sections feed the Editar baseline into their dirty flag", async () => {
	const [category, counterparty] = await Promise.all([
		read("src/client/components/settings/CategorySettingsDialog.tsx"),
		read("src/client/components/settings/CounterpartyRulesDialog.tsx"),
	]);
	assert.match(category, /const isDirty = isCategoryDraftDirty\(draft, loadedDraft\)/);
	assert.match(counterparty, /const isDirty = isCounterpartyRuleDraftDirty\(draft, loadedDraft\)/);
});
