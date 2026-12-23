import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createServer } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const vite = await createServer({
	configFile: false,
	envFile: false,
	optimizeDeps: { noDiscovery: true, include: [] },
	server: { middlewareMode: true, hmr: false, ws: false },
});
test.after(() => vite.close());

const pagination = await vite.ssrLoadModule("/src/client/components/movements/movementPagination.ts");
const table = await vite.ssrLoadModule("/src/client/components/movements/MovementsTable.tsx");
const filters = await vite.ssrLoadModule("/src/client/components/movements/movementFilters.ts");

const period = { startDate: "2026-05-01", endDateExclusive: "2026-06-01" };
const rows = Array.from({ length: 38 }, (_, index) => ({
	id: `m-${index + 1}`,
	counterparty: `Comercio ${index + 1}`,
	description: `Comercio ${index + 1}`,
	date: "2026-05-05",
	amount: 1000 + index,
	category: "Comida",
	kind: "purchase",
}));

const viewProps = (overrides = {}) => ({
	filteredView: filters.getMovementFilterView(filters.createMovementFilterSelection(period), period, overrides.rows ?? rows),
	periodMovements: overrides.rows ?? rows,
	sort: { key: null, direction: null },
	editableMovements: [],
	onActivate() {},
	onSelect() {},
	onClear() {},
	onEdit() {},
	onRemove() {},
	...overrides,
});

test("pagination slices 10 movements per page and labels the visible range", () => {
	assert.equal(pagination.MOVEMENT_PAGE_SIZE, 10);
	assert.deepEqual(pagination.sliceMovementPage(rows, 1).map((row) => row.id), rows.slice(0, 10).map((row) => row.id));
	assert.deepEqual(pagination.sliceMovementPage(rows, 4).map((row) => row.id), rows.slice(30, 38).map((row) => row.id));
	assert.equal(pagination.getMovementPaginationView(38, 1).rangeLabel, "Mostrando 1–10 de 38");
	assert.equal(pagination.getMovementPaginationView(38, 4).rangeLabel, "Mostrando 31–38 de 38");
	assert.equal(pagination.getMovementPaginationView(38, 1).pageLabel, "Página 1 de 4");
	assert.equal(pagination.getMovementPaginationView(38, 4).pageLabel, "Página 4 de 4");
});

test("pagination stays hidden at 10 items or fewer, including an empty result", () => {
	assert.equal(pagination.getMovementPaginationView(10, 1).showPagination, false);
	assert.equal(pagination.getMovementPaginationView(0, 1).showPagination, false);
	assert.equal(pagination.getMovementPaginationView(11, 1).showPagination, true);
	const ten = renderToStaticMarkup(createElement(table.MovementsTableView, viewProps({ rows: rows.slice(0, 10) })));
	assert.doesNotMatch(ten, /react-movements-pagination|Anterior|Siguiente/);
	const empty = renderToStaticMarkup(createElement(table.MovementsTableView, viewProps({
		rows: [],
		filteredView: {
			...filters.getMovementFilterView(filters.createMovementFilterSelection(period), period, rows),
			rows: [],
		},
		periodMovements: rows,
	})));
	assert.doesNotMatch(empty, /react-movements-pagination/);
});

test("filter, search, sort and cycle changes reset to page 1; a shrunk list clamps to the last valid page", () => {
	assert.equal(pagination.reconcileMovementPage(4, 38, true), 1);
	assert.equal(pagination.reconcileMovementPage(4, 38, false), 4);
	assert.equal(pagination.reconcileMovementPage(4, 25, false), 3);
	assert.equal(pagination.reconcileMovementPage(4, 8, false), 1);
	assert.equal(pagination.reconcileMovementPage(3, 0, false), 1);
	assert.equal(pagination.clampMovementPage(9, 38), 4);
});

test("the movements table renders at most 10 rows and the pagination bar on page 1 of 38", () => {
	const html = renderToStaticMarkup(createElement(table.MovementsTableView, viewProps({ page: 1 })));
	const tbody = html.match(/<tbody>([\s\S]*?)<\/tbody>/)[1];
	assert.equal((tbody.match(/<tr[ >]/g) ?? []).length, 10);
	assert.match(html, /Comercio 1/);
	assert.match(html, /Comercio 10/);
	assert.doesNotMatch(html, /Comercio 11/);
	assert.match(html, /Mostrando 1–10 de 38/);
	assert.match(html, /Página 1 de 4/);
	assert.match(html, />Anterior</);
	assert.match(html, />Siguiente</);
	assert.match(html, /disabled=""/);
	const last = renderToStaticMarkup(createElement(table.MovementsTableView, viewProps({ page: 4 })));
	const lastBody = last.match(/<tbody>([\s\S]*?)<\/tbody>/)[1];
	assert.equal((lastBody.match(/<tr[ >]/g) ?? []).length, 8);
	assert.match(last, /Mostrando 31–38 de 38/);
	assert.match(last, /Comercio 38/);
	assert.doesNotMatch(last, /Comercio 1</);
});

test("cycle totals stay computed over the full period, not the current page", () => {
	const html = renderToStaticMarkup(createElement(table.MovementsTableView, viewProps({ page: 1 })));
	assert.match(html, /Gastos reconocidos<\/span><strong>38<\/strong>/);
	assert.match(html, /38 de 38 movimientos/);
});

test("compact cycle labels stay short for same-month and cross-month ranges", async () => {
	const dates = await vite.ssrLoadModule("/src/client/components/movements/manualExpense.ts");
	assert.equal(dates.formatCompactPeriodLabel({ startDate: "2026-12-01", endDateExclusive: "2027-01-01" }), "1–31 dic");
	assert.equal(dates.formatCompactPeriodLabel({ startDate: "2026-08-28", endDateExclusive: "2026-09-22" }), "28 ago–21 sep");
});

test("MovementsTable resets and clamps page state, and page changes scroll the list unless motion is reduced", async () => {
	const source = await read("src/client/components/movements/MovementsTable.tsx");
	assert.match(source, /reconcileMovementPage\(page, visibleRows\.length, paginationReset\)/);
	assert.match(source, /\$\{period\.startDate\}\|\$\{period\.endDateExclusive\}/);
	assert.match(source, /\$\{search\}\|\$\{kind\}/);
	assert.match(source, /sort\.key/);
	assert.match(source, /scrollIntoView/);
	assert.match(source, /prefers-reduced-motion: reduce/);
	assert.match(source, /sliceMovementPage\(sortedRows, pagination\.page\)/);
});
