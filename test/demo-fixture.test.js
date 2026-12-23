import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer as createViteServer, loadConfigFromFile } from "vite";

const fixture = JSON.parse(await readFile(new URL("../public/demo-data.json", import.meta.url), "utf8"));

async function loadDemoModules(t) {
  const loaded = await loadConfigFromFile(
    { command: "serve", mode: "test" },
    fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
  );
  const vite = await createViteServer({
    ...loaded?.config,
    envFile: false,
    configFile: false,
    appType: "custom",
    // SSR module loading needs neither browser HMR nor a WebSocket listener.
    server: { middlewareMode: true, hmr: false, ws: false },
  });
  t.after(() => vite.close());
  return Promise.all([
    vite.ssrLoadModule("/src/client/demo-data.ts"),
    vite.ssrLoadModule("/src/client/pages/DashboardPage.tsx"),
  ]);
}

test("published demo fixture has one coherent CLP month and rebased totals", async (t) => {
  const [demo, page] = await loadDemoModules(t);
  assert.ok(fixture.length >= 35);
  for (const field of ["id", "movementKey", "sourceId"]) {
    assert.equal(new Set(fixture.map((row) => row[field])).size, fixture.length, `${field} must be unique`);
  }
  const categories = new Set();
  const inflows = [];
  for (const movement of fixture) {
    assert.equal(movement.id, movement.movementKey);
    assert.equal(movement.currency, "CLP");
    assert.equal(movement.source, "gmail_banco_chile");
    assert.match(movement.sourceId, /^gmail:\d+$/);
    assert.equal(movement.isManual, false);
    assert.equal(movement.counterpartyKey, movement.counterparty.toLocaleLowerCase("es-CL"));
    assert.ok(movement.description.trim());
    assert.ok(Number.isSafeInteger(movement.amount) && movement.amount > 0);
    assert.match(movement.occurredAt, /^2026-05-\d{2}T\d{2}:\d{2}:\d{2}$/);
    const parsed = new Date(movement.occurredAt);
    assert.ok(!Number.isNaN(parsed.getTime()));
    assert.equal(parsed.getFullYear(), 2026);
    assert.equal(parsed.getMonth(), 4);
    assert.equal(parsed.getDate(), Number(movement.occurredAt.slice(8, 10)));
    if (movement.direction === "inflow") inflows.push(movement);
    else if (movement.category !== null) categories.add(movement.category);
  }
  assert.ok(categories.size >= 10);
  assert.ok(inflows.length >= 2);
  assert.ok(inflows.some((row) => /sueldo/i.test(row.description)));
  assert.ok(inflows.some((row) => /proyecto/i.test(row.description)));
  assert.ok(fixture.some((row) => row.direction === "outflow" && row.category === null));
  for (const merchant of ["Spotify", "Netflix"]) {
    assert.equal(fixture.filter((row) => row.counterparty === merchant).length, 1);
  }
  assert.ok(fixture.some((row) => row.category === "Vivienda" && row.kind === "transfer"));
  assert.ok(fixture.some((row) => row.category === "Servicios" && row.kind === "payment"));
  const selfTransfers = fixture.filter((row) => row.kind === "self_transfer");
  assert.equal(selfTransfers.length, 1);
  assert.equal(selfTransfers[0].description, "Traspaso propio");
  assert.equal(selfTransfers[0].counterparty, "TITULAR DEMO");

  const before = structuredClone(fixture);
  const data = demo.createDemoDashboardData(fixture, new Date(2025, 1, 10, 12));
  assert.deepEqual(fixture, before, "rebasing must leave the published fixture untouched");
  assert.equal(data.movements.length, fixture.length);
  assert.deepEqual(data.period, { startDate: "2025-02-01", endDateExclusive: "2025-03-01" });
  for (const row of data.movements) {
    assert.match(row.occurredAt, /^2025-02-\d{2}T/);
    assert.ok(Number(row.occurredAt.slice(8, 10)) <= 28);
  }
  const sum = (direction) => fixture
    .filter((row) => row.direction === direction)
    .reduce((total, row) => total + row.amount, 0);
  const spendingOutflows = fixture.filter((row) => row.direction === "outflow" && row.kind !== "self_transfer");
  const spendingTotal = spendingOutflows.reduce((total, row) => total + row.amount, 0);
  assert.equal(data.currentPeriodSpending, spendingTotal);
  assert.notEqual(data.currentPeriodSpending, sum("outflow"));
  assert.equal(data.currentPeriodInflow, sum("inflow"));
  assert.equal(page.summarizeRecognizedExpenses(demo.getDemoTransactions(data)).totalSpending, spendingTotal);
  assert.equal(page.summarizeRecognizedExpenses(demo.getDemoTransactions(data)).count, spendingOutflows.length);
  assert.equal(
    page.getActivityMovements(demo.getDemoTransactions(data)).some((row) => row.kind === "self_transfer"),
    true,
  );
});

test("December demo fixture rolls endDateExclusive into January of the next year", async (t) => {
  const [demo, page] = await loadDemoModules(t);
  const data = demo.createDemoDashboardData(fixture, new Date(2026, 11, 1, 12));
  assert.deepEqual(data.period, { startDate: "2026-12-01", endDateExclusive: "2027-01-01" });
  assert.equal(page.formatPeriodLabel(data.period), "01/12/2026 a 31/12/2026");
  for (const row of data.movements) {
    assert.match(row.occurredAt, /^2026-12-\d{2}T/);
    assert.ok(Number(row.occurredAt.slice(8, 10)) <= 31);
  }
});
