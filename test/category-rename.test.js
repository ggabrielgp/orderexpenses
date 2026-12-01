import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import "./helpers/isolation.js";
import { request } from "./helpers/request.js";

const { default: handler } = await import("../src/server.js");
const store = await import("../src/db.js");
const { db } = store;

let counter = 0;
async function signedIn() {
	await store.ensureDbInitialized();
	const email = `rename-${++counter}-${randomUUID()}@example.com`;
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
const rename = (sessionId, from, body) =>
	call(sessionId, "PATCH", `/api/categories/${encodeURIComponent(from)}`, body);

// Manual movement keys (and their source ids) are unique across users, so scope them to the user.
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
	return (await store.listUserCategories(email)).map((row) => [row.name, row.color]);
}
async function seedCategory(email, name, color = "#112233") {
	await store.upsertUserCategory(email, { name, color });
}
async function seedRule(email, key, category) {
	await store.upsertCounterpartyCategoryRule(email, { counterpartyKey: key, displayName: key, category });
}

test("S8: renaming a custom category answers with the new row and the cascade counts", async () => {
	const { email, sessionId } = await signedIn();
	await seedCategory(email, "Mascotas", "#112233");
	await seedRule(email, "petshop", "Mascotas");
	await seedRule(email, "vet", "mascotas ");
	await seedRule(email, "uber", "Transporte");
	await seedManual(email, "m1", "Mascotas");
	await seedManual(email, "m2", "Transporte");
	await store.upsertMovementOverride(email, "g1", { category: "Mascotas", description: "keep me" });
	await store.upsertMovementOverride(email, "g2", { description: "no category" });
	await store.upsertMovementOverride(email, "g3", { category: "Comida" });

	const response = await rename(sessionId, "Mascotas", { name: "  Animales  ", color: "#aabbcc" });
	assert.equal(response.status, 200);
	assert.equal(response.body.category.name, "Animales");
	assert.equal(response.body.category.color, "#aabbcc");
	assert.deepEqual(response.body.updated, { rules: 2, manualMovements: 1, overrides: 1 });

	assert.deepEqual(await customRows(email), [["Animales", "#aabbcc"]]);
	assert.deepEqual(await ruleCategories(email), [["petshop", "Animales"], ["uber", "Transporte"], ["vet", "Animales"]]);
	assert.deepEqual(await manualCategories(email), [["m1", "Animales"], ["m2", "Transporte"]]);
	const overrides = new Map((await store.getOverrides(email)).map((item) => [item.movementKey, item.patch]));
	// Only the category key changes; every other field of the patch survives.
	assert.deepEqual(overrides.get("g1"), { category: "Animales", description: "keep me" });
	assert.deepEqual(overrides.get("g2"), { description: "no category" });
	assert.deepEqual(overrides.get("g3"), { category: "Comida" });
});

test("S8: the catalog lists the renamed category and no longer the old one", async () => {
	const { email, sessionId } = await signedIn();
	await seedCategory(email, "Mascotas");
	assert.equal((await rename(sessionId, "Mascotas", { name: "Animales", color: "#112233" })).status, 200);
	const catalog = await call(sessionId, "GET", "/api/categories");
	const names = catalog.body.categories.map((category) => category.name);
	assert.ok(names.includes("Animales"));
	assert.ok(!names.includes("Mascotas"));
});

test("S8: a rename never touches another user's categories, rules, movements or overrides", async () => {
	const owner = await signedIn();
	const other = await signedIn();
	for (const { email } of [owner, other]) {
		await seedCategory(email, "Mascotas", "#112233");
		await seedRule(email, "petshop", "Mascotas");
		await seedManual(email, "m-other", "Mascotas");
		await store.upsertMovementOverride(email, "g1", { category: "Mascotas" });
	}
	assert.equal((await rename(owner.sessionId, "Mascotas", { name: "Animales", color: "#112233" })).status, 200);

	assert.deepEqual(await customRows(other.email), [["Mascotas", "#112233"]]);
	assert.deepEqual(await ruleCategories(other.email), [["petshop", "Mascotas"]]);
	assert.deepEqual(await manualCategories(other.email), [["m-other", "Mascotas"]]);
	assert.deepEqual((await store.getOverrides(other.email))[0].patch, { category: "Mascotas" });
});

test("S8: a case or whitespace-only change is allowed and the colour can change with it", async () => {
	const { email, sessionId } = await signedIn();
	await seedCategory(email, "mascotas", "#112233");
	await seedRule(email, "petshop", "mascotas");
	const response = await rename(sessionId, "mascotas", { name: " Mascotas ", color: "#445566" });
	assert.equal(response.status, 200);
	assert.deepEqual(await customRows(email), [["Mascotas", "#445566"]]);
	assert.deepEqual(await ruleCategories(email), [["petshop", "Mascotas"]]);
	assert.deepEqual(response.body.updated, { rules: 1, manualMovements: 0, overrides: 0 });
});

test("S8: the same name is a colour update that rewrites nothing", async () => {
	const { email, sessionId } = await signedIn();
	await seedCategory(email, "Mascotas", "#112233");
	await seedRule(email, "petshop", "Mascotas");
	const response = await rename(sessionId, "Mascotas", { name: "Mascotas", color: "#445566" });
	assert.equal(response.status, 200);
	assert.deepEqual(response.body.updated, { rules: 0, manualMovements: 0, overrides: 0 });
	assert.deepEqual(await customRows(email), [["Mascotas", "#445566"]]);
});

test("S8: a name that already belongs to another custom or predetermined category is refused and nothing changes", async () => {
	const { email, sessionId } = await signedIn();
	await seedCategory(email, "Mascotas", "#112233");
	await seedCategory(email, "Viajes", "#334455");
	await seedRule(email, "petshop", "Mascotas");
	await seedManual(email, "m1", "Mascotas");
	await store.upsertMovementOverride(email, "g1", { category: "Mascotas" });

	for (const name of ["viajes", "VIAJES", " Viajes ", "comida", "Educación", "otros"]) {
		const response = await rename(sessionId, "Mascotas", { name, color: "#ffffff" });
		assert.equal(response.status, 409, name);
		assert.deepEqual(response.body, { error: "Ya existe una categoría con ese nombre." }, name);
	}
	assert.deepEqual(await customRows(email), [["Mascotas", "#112233"], ["Viajes", "#334455"]]);
	assert.deepEqual(await ruleCategories(email), [["petshop", "Mascotas"]]);
	assert.deepEqual(await manualCategories(email), [["m1", "Mascotas"]]);
	assert.deepEqual((await store.getOverrides(email))[0].patch, { category: "Mascotas" });
});

test("S8: a custom row that shadows a predetermined name cannot be renamed, only recoloured", async () => {
	const { email, sessionId } = await signedIn();
	await seedCategory(email, "Comida", "#112233");
	await seedRule(email, "cafe", "Comida");
	const refused = await rename(sessionId, "Comida", { name: "Restaurantes", color: "#112233" });
	assert.equal(refused.status, 400);
	assert.deepEqual(refused.body, { error: "Las categorías predeterminadas no se pueden renombrar." });
	assert.deepEqual(await customRows(email), [["Comida", "#112233"]]);
	assert.deepEqual(await ruleCategories(email), [["cafe", "Comida"]]);

	const recoloured = await rename(sessionId, "Comida", { name: "Comida", color: "#998877" });
	assert.equal(recoloured.status, 200);
	assert.deepEqual(await customRows(email), [["Comida", "#998877"]]);
});

test("S8: an unknown category and a predetermined one without a stored row answer 404", async () => {
	const { email, sessionId } = await signedIn();
	await seedCategory(email, "Mascotas");
	for (const from of ["Nada", "Comida", "mascotas"]) {
		const response = await rename(sessionId, from, { name: "Otro nombre", color: "#112233" });
		assert.equal(response.status, 404, from);
		assert.deepEqual(response.body, { error: "No se encontró la categoría." }, from);
	}
	assert.deepEqual(await customRows(email), [["Mascotas", "#112233"]]);
});

test("S8: an empty name or an invalid colour is a 400 and changes nothing", async () => {
	const { email, sessionId } = await signedIn();
	await seedCategory(email, "Mascotas", "#112233");
	await seedRule(email, "petshop", "Mascotas");
	for (const [body, error] of [
		[{ name: "   ", color: "#112233" }, "name es obligatorio"],
		[{ color: "#112233" }, "name es obligatorio"],
		[{ name: "Animales", color: "rojo" }, "color inválido"],
		[{ name: "Animales", color: "" }, "color inválido"],
		[{ name: "Animales" }, "color inválido"],
		[{ name: "Animales", color: "#12345" }, "color inválido"],
	]) {
		const response = await rename(sessionId, "Mascotas", body);
		assert.equal(response.status, 400, JSON.stringify(body));
		assert.deepEqual(response.body, { error }, JSON.stringify(body));
	}
	assert.deepEqual(await customRows(email), [["Mascotas", "#112233"]]);
	assert.deepEqual(await ruleCategories(email), [["petshop", "Mascotas"]]);
});

test("S8: renaming requires a signed-in user", async () => {
	await store.ensureDbInitialized();
	const response = await call(randomUUID(), "PATCH", "/api/categories/Mascotas", { name: "X", color: "#112233" });
	assert.equal(response.status, 401);
});

test("S8: the existing PUT, GET and DELETE category routes keep their behaviour", async () => {
	const { email, sessionId } = await signedIn();
	const created = await call(sessionId, "PUT", "/api/categories", { name: " Mascotas ", color: "#112233" });
	assert.equal(created.status, 200);
	assert.equal(created.body.category.name, "Mascotas");
	assert.equal((await call(sessionId, "PUT", "/api/categories", { name: "Mascotas", color: "bad" })).status, 400);
	await seedRule(email, "petshop", "Mascotas");
	const removed = await call(sessionId, "DELETE", "/api/categories/Mascotas");
	assert.deepEqual(removed, { status: 200, body: { ok: true } });
	// A plain delete still leaves the rules alone (no reassignment was asked for).
	assert.deepEqual(await ruleCategories(email), [["petshop", "Mascotas"]]);
	assert.equal((await call(sessionId, "DELETE", "/api/categories/Mascotas")).status, 404);
});

test("S8: the rename is atomic — a failure while cascading leaves the category row and every reference untouched", async (t) => {
	const { email, sessionId } = await signedIn();
	await seedCategory(email, "Mascotas", "#112233");
	await seedRule(email, "petshop", "Mascotas");
	await seedManual(email, "m1", "Mascotas");
	await store.upsertMovementOverride(email, "g1", { category: "Mascotas" });
	// A later statement of the batch (the override rewrite) aborts: the earlier ones must roll back.
	await db.execute("CREATE TRIGGER fail_override_rewrite BEFORE UPDATE ON movement_overrides BEGIN SELECT RAISE(ABORT, 'forced failure'); END");
	t.after(() => db.execute("DROP TRIGGER IF EXISTS fail_override_rewrite"));
	const original = console.error;
	console.error = () => {};
	let response;
	try {
		response = await rename(sessionId, "Mascotas", { name: "Animales", color: "#aabbcc" });
	} finally {
		console.error = original;
	}
	assert.equal(response.status, 500);
	assert.deepEqual(await customRows(email), [["Mascotas", "#112233"]]);
	assert.deepEqual(await ruleCategories(email), [["petshop", "Mascotas"]]);
	assert.deepEqual(await manualCategories(email), [["m1", "Mascotas"]]);
	assert.deepEqual((await store.getOverrides(email))[0].patch, { category: "Mascotas" });
});

test("S8: the storage layer refuses a duplicate custom name by itself, not only through the route", async () => {
	const { email } = await signedIn();
	await seedCategory(email, "Mascotas");
	await seedCategory(email, "Viajes");
	assert.deepEqual(await store.renameUserCategory(email, "Mascotas", { name: "viajes", color: "#112233" }), { status: "conflict" });
	assert.deepEqual(await store.renameUserCategory(email, "Nada", { name: "X", color: "#112233" }), { status: "not_found" });
	assert.deepEqual(await customRows(email), [["Mascotas", "#112233"], ["Viajes", "#112233"]]);
});

test("S8: the catalog flags a custom row that shadows a predetermined name", async () => {
	const { email, sessionId } = await signedIn();
	await seedCategory(email, "comida", "#112233");
	await seedCategory(email, "Mascotas", "#112233");
	const catalog = (await call(sessionId, "GET", "/api/categories")).body.categories;
	const byName = new Map(catalog.map((category) => [category.name, category]));
	assert.equal(byName.get("comida").shadowsBuiltin, true);
	assert.equal(byName.get("comida").builtin, false);
	assert.equal(byName.get("Mascotas").shadowsBuiltin, undefined);
	assert.equal(byName.get("Salud").shadowsBuiltin, undefined);
	assert.equal(byName.get("Salud").builtin, true);
});
