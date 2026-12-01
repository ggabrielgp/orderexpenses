import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import "./helpers/isolation.js";
import { request } from "./helpers/request.js";

const { default: handler } = await import("../src/server.js");
const store = await import("../src/db.js");
const { applyMovementOverrides } = await import("../src/movements.js");
const { db } = store;

let counter = 0;
async function signedIn() {
	await store.ensureDbInitialized();
	const email = `delete-${++counter}-${randomUUID()}@example.com`;
	await store.upsertGoogleToken(email, { access_token: "synthetic-token" });
	await store.upsertGoogleProfile(email, { email, name: "Synthetic fixture" });
	const sessionId = randomUUID();
	await store.createSession(sessionId, new Date(Date.now() + 3600_000).toISOString());
	await store.linkSessionToUser(sessionId, email);
	return { email, sessionId };
}
async function call(sessionId, method, path, body) {
	const response = await request(handler, path, {
		sessionId,
		method,
		body,
		headers: body === undefined ? {} : { "content-type": "application/json" },
	});
	return { status: response.status, body: response.body ? JSON.parse(response.body) : null };
}
const del = (sessionId, name, query = "") =>
	call(sessionId, "DELETE", `/api/categories/${encodeURIComponent(name)}${query}`);
const reassignQuery = (target) => `?reassignTo=${encodeURIComponent(target)}`;

async function seedManual(email, key, category) {
	await store.insertManualMovement(
		{ movementKey: `${email}:${key}`, occurredAt: "2026-01-10", amount: 1000, counterparty: "Cafe", description: "x", category },
		email,
	);
}
async function manualCategories(email) {
	const result = await db.execute({
		sql: "SELECT movement_key AS key, category FROM manual_movements WHERE user_email = ? ORDER BY movement_key",
		args: [email],
	});
	return result.rows.map((row) => [row.key.slice(email.length + 1), row.category]);
}
async function ruleCategories(email) {
	return (await store.listCounterpartyCategoryRules(email))
		.map((rule) => [rule.counterpartyKey, rule.category])
		.sort();
}
async function customRows(email) {
	return (await store.listUserCategories(email)).map((row) => row.name);
}
const seedCategory = (email, name) => store.upsertUserCategory(email, { name, color: "#112233" });
const seedRule = (email, key, category) =>
	store.upsertCounterpartyCategoryRule(email, { counterpartyKey: key, displayName: key, category });
async function seedFixture(email, category = "Mascotas") {
	await seedCategory(email, category);
	await seedRule(email, "petshop", category);
	await seedRule(email, "vet", ` ${category.toLowerCase()} `);
	await seedRule(email, "uber", "Transporte");
	await seedManual(email, "m1", category);
	await seedManual(email, "m2", "Transporte");
	await store.upsertMovementOverride(email, "g1", { category, description: "keep me" });
	await store.upsertMovementOverride(email, "g2", { category: "Comida" });
}

test("S9: a delete without a parameter only removes the row and answers exactly { ok: true }", async () => {
	const { email, sessionId } = await signedIn();
	await seedFixture(email);
	assert.deepEqual(await del(sessionId, "Mascotas"), { status: 200, body: { ok: true } });
	assert.deepEqual(await customRows(email), []);
	assert.deepEqual(await ruleCategories(email), [["petshop", "Mascotas"], ["uber", "Transporte"], ["vet", " mascotas "]]);
	assert.deepEqual(await manualCategories(email), [["m1", "Mascotas"], ["m2", "Transporte"]]);
	assert.deepEqual((await store.getOverrides(email))[0].patch, { category: "Mascotas", description: "keep me" });
	assert.deepEqual(await del(sessionId, "Mascotas"), { status: 404, body: { error: "Category not found" } });
});

test("S9: reassigning moves rules, manual movements and overrides to the chosen category in one operation", async () => {
	const { email, sessionId } = await signedIn();
	await seedFixture(email);
	await seedCategory(email, "Viajes");
	const response = await del(sessionId, "Mascotas", reassignQuery("viajes"));
	assert.equal(response.status, 200);
	assert.deepEqual(response.body, { ok: true, updated: { rules: 2, manualMovements: 1, overrides: 1 } });
	assert.deepEqual(await customRows(email), ["Viajes"]);
	// The target keeps the catalog's own spelling, not the request's.
	assert.deepEqual(await ruleCategories(email), [["petshop", "Viajes"], ["uber", "Transporte"], ["vet", "Viajes"]]);
	assert.deepEqual(await manualCategories(email), [["m1", "Viajes"], ["m2", "Transporte"]]);
	const overrides = new Map((await store.getOverrides(email)).map((item) => [item.movementKey, item.patch]));
	assert.deepEqual(overrides.get("g1"), { category: "Viajes", description: "keep me" });
	assert.deepEqual(overrides.get("g2"), { category: "Comida" });
});

test("S9: a predetermined category is a valid target", async () => {
	const { email, sessionId } = await signedIn();
	await seedFixture(email);
	const response = await del(sessionId, "Mascotas", reassignQuery("Otros"));
	assert.equal(response.status, 200);
	assert.deepEqual(await ruleCategories(email), [["petshop", "Otros"], ["uber", "Transporte"], ["vet", "Otros"]]);
});

test("S9: 'Sin categoría' (empty reassignTo) clears movements and deletes the rules that assigned the category", async () => {
	const { email, sessionId } = await signedIn();
	await seedFixture(email);
	const response = await del(sessionId, "Mascotas", "?reassignTo=");
	assert.equal(response.status, 200);
	assert.deepEqual(response.body, { ok: true, updated: { rules: 2, manualMovements: 1, overrides: 1 } });
	assert.deepEqual(await customRows(email), []);
	assert.deepEqual(await ruleCategories(email), [["uber", "Transporte"]]);
	assert.deepEqual(await manualCategories(email), [["m1", null], ["m2", "Transporte"]]);
	const overrides = new Map((await store.getOverrides(email)).map((item) => [item.movementKey, item.patch]));
	assert.deepEqual(overrides.get("g1"), { category: null, description: "keep me" });
	assert.deepEqual(overrides.get("g2"), { category: "Comida" });
	// A movement carrying that override really shows no category.
	const [shown] = applyMovementOverrides(
		[{ movementKey: "g1", category: "Comida", isManual: false }],
		await store.getOverrides(email),
	);
	assert.equal(shown.category, null);
});

test("S9: the choice can also arrive as a JSON body", async () => {
	const { email, sessionId } = await signedIn();
	await seedFixture(email);
	await seedCategory(email, "Viajes");
	const toTarget = await call(sessionId, "DELETE", "/api/categories/Mascotas", { reassignTo: "Viajes" });
	assert.deepEqual(toTarget, { status: 200, body: { ok: true, updated: { rules: 2, manualMovements: 1, overrides: 1 } } });
	await seedCategory(email, "Gatos");
	await seedManual(email, "m3", "Gatos");
	const cleared = await call(sessionId, "DELETE", "/api/categories/Gatos", { reassignTo: null });
	assert.deepEqual(cleared, { status: 200, body: { ok: true, updated: { rules: 0, manualMovements: 1, overrides: 0 } } });
	assert.deepEqual(await manualCategories(email), [["m1", "Viajes"], ["m2", "Transporte"], ["m3", null]]);
});

test("S9: an unknown target, the deleted category itself or a malformed value is a 400 and nothing changes", async () => {
	const { email, sessionId } = await signedIn();
	await seedFixture(email);
	for (const [query, error] of [
		[reassignQuery("Inexistente"), "La categoría de destino no existe."],
		[reassignQuery("mascotas"), "Elige una categoría de destino distinta de la que eliminas."],
	]) {
		const response = await del(sessionId, "Mascotas", query);
		assert.equal(response.status, 400, query);
		assert.deepEqual(response.body, { error }, query);
	}
	const malformed = await call(sessionId, "DELETE", "/api/categories/Mascotas", { reassignTo: 7 });
	assert.equal(malformed.status, 400);
	assert.deepEqual(malformed.body, { error: "reassignTo debe ser el nombre de una categoría o vacío" });
	assert.deepEqual(await customRows(email), ["Mascotas"]);
	assert.deepEqual(await ruleCategories(email), [["petshop", "Mascotas"], ["uber", "Transporte"], ["vet", " mascotas "]]);
	assert.deepEqual(await manualCategories(email), [["m1", "Mascotas"], ["m2", "Transporte"]]);
	assert.deepEqual((await store.getOverrides(email))[0].patch, { category: "Mascotas", description: "keep me" });
});

test("S9: deleting an unknown category with a reassignment is still a 404", async () => {
	const { sessionId } = await signedIn();
	assert.deepEqual(await del(sessionId, "Nada", "?reassignTo="), { status: 404, body: { error: "Category not found" } });
});

test("S9: a custom row that shadows a predetermined name only restores the builtin, whatever was asked", async () => {
	const { email, sessionId } = await signedIn();
	await seedFixture(email, "Comida");
	await seedCategory(email, "Viajes");
	for (const query of [reassignQuery("Viajes"), "?reassignTo="]) {
		await seedCategory(email, "Comida");
		const response = await del(sessionId, "Comida", query);
		assert.equal(response.status, 200, query);
		assert.deepEqual(response.body, {
			ok: true,
			updated: { rules: 0, manualMovements: 0, overrides: 0 },
			restoredBuiltin: true,
		}, query);
		assert.deepEqual(await customRows(email), ["Viajes"]);
		// The builtin name still exists, so everything that used it keeps working untouched.
		assert.deepEqual(await ruleCategories(email), [["petshop", "Comida"], ["uber", "Transporte"], ["vet", " comida "]]);
		assert.deepEqual(await manualCategories(email), [["m1", "Comida"], ["m2", "Transporte"]]);
	}
	const catalog = (await call(sessionId, "GET", "/api/categories")).body.categories;
	assert.equal(catalog.find((category) => category.name === "Comida").builtin, true);
});

test("S9: a reassigning delete never touches another user's categories, rules, movements or overrides", async () => {
	const owner = await signedIn();
	const other = await signedIn();
	await seedFixture(owner.email);
	await seedFixture(other.email);
	await seedCategory(owner.email, "Viajes");
	assert.equal((await del(owner.sessionId, "Mascotas", reassignQuery("Viajes"))).status, 200);
	assert.equal((await del(owner.sessionId, "Viajes", "?reassignTo=")).status, 200);

	assert.deepEqual(await customRows(other.email), ["Mascotas"]);
	assert.deepEqual(await ruleCategories(other.email), [["petshop", "Mascotas"], ["uber", "Transporte"], ["vet", " mascotas "]]);
	assert.deepEqual(await manualCategories(other.email), [["m1", "Mascotas"], ["m2", "Transporte"]]);
	assert.deepEqual((await store.getOverrides(other.email))[0].patch, { category: "Mascotas", description: "keep me" });
});

test("S9: the delete is atomic — a failure while cascading keeps the row and every reference", async (t) => {
	const { email, sessionId } = await signedIn();
	await seedFixture(email);
	await seedCategory(email, "Viajes");
	await db.execute("CREATE TRIGGER fail_override_reassign BEFORE UPDATE ON movement_overrides BEGIN SELECT RAISE(ABORT, 'forced failure'); END");
	t.after(() => db.execute("DROP TRIGGER IF EXISTS fail_override_reassign"));
	const original = console.error;
	console.error = () => {};
	let response;
	try {
		response = await del(sessionId, "Mascotas", reassignQuery("Viajes"));
	} finally {
		console.error = original;
	}
	assert.equal(response.status, 500);
	assert.deepEqual(await customRows(email), ["Mascotas", "Viajes"]);
	assert.deepEqual(await ruleCategories(email), [["petshop", "Mascotas"], ["uber", "Transporte"], ["vet", " mascotas "]]);
	assert.deepEqual(await manualCategories(email), [["m1", "Mascotas"], ["m2", "Transporte"]]);
});

test("S9: a reassigning delete requires a signed-in user", async () => {
	await store.ensureDbInitialized();
	assert.equal((await del(randomUUID(), "Mascotas", "?reassignTo=")).status, 401);
});
