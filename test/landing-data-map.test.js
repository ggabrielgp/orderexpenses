import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { before, after } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

// odd/tasks/home-data-map.md (S1-S5): the home shows, with an animated diagram, which user decisions are
// saved and that Gmail receipts are only processed when the dashboard loads.
let vite, html, section, css;

before(async () => {
	vite = await createServer({
		envFile: false, appType: "custom", optimizeDeps: { noDiscovery: true, include: [] },
		server: { middlewareMode: true, hmr: false, ws: false, watch: null },
	});
	const Page = (await vite.ssrLoadModule("/src/client/pages/LandingPage.tsx")).LandingPage;
	html = renderToStaticMarkup(React.createElement(Page));
	section = html.match(/<section[^>]*id="datos"[\s\S]*?<\/section>/)?.[0] ?? "";
	css = await readFile(new URL("../src/client/components/landing/landing-data-map.css", import.meta.url), "utf8");
});
after(async () => { await vite?.close(); });

const plain = (markup) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

test("S3: the data map sits between Cómo funciona and Seguridad", () => {
	assert.ok(section, "section#datos is rendered");
	const how = html.indexOf('id="como-funciona"');
	const map = html.indexOf('id="datos"');
	const security = html.indexOf('id="seguridad"');
	assert.ok(how < map && map < security, "order: como-funciona → datos → seguridad");
	assert.match(section, /aria-labelledby="data-map-title"/);
	assert.match(section, /<h2 id="data-map-title">/);
});

test("S1: the category story is told step by step with the app's real labels", () => {
	const steps = section.match(/<ol class="landing-data-map-steps"[\s\S]*?<\/ol>/)?.[0] ?? "";
	const titles = [...steps.matchAll(/<h3>([^<]+)<\/h3>/g)].map((match) => match[1]);
	assert.deepEqual(titles, ["Llega un comprobante", "Eliges una categoría", "Marcas «Usar siempre»", "Se aplica sola"]);
	const text = plain(steps);
	assert.match(text, /Usar siempre para/);
	assert.match(text, /no se guarda/);
	assert.match(text, /la corrección de ese movimiento manda/);
});

test("S2: the map lists every saved kind of data and what is not stored", () => {
	const saved = plain(section.match(/<ul class="landing-data-map-saved"[\s\S]*?<\/ul>/)?.[0] ?? "");
	for (const item of ["Reglas de contraparte", "Correcciones", "Movimientos ocultos", "Gastos manuales", "Categorías y colores", "Ciclo de gastos e ingreso", "Sesión y conexión con Google"]) {
		assert.ok(saved.includes(item), `saved: ${item}`);
	}
	assert.match(saved, /Ocultar del dashboard/);
	assert.match(saved, /Agregar gasto/);
	const notSaved = plain(section.match(/class="landing-data-map-not-saved"[\s\S]*?<\/div>/)?.[0] ?? "");
	assert.match(notSaved, /comprobantes de Gmail/i);
	assert.match(notSaved, /cada vez que cargas/);
	assert.doesNotMatch(plain(section), /\bper[ií]odos?\b|localmente|en tu dispositivo|presupuesto/i);
});

test("S6: the match block explains how a saved decision joins its expense at load time", () => {
	const block = section.match(/<div class="landing-data-map-stage landing-data-map-match[^"]*"[\s\S]*?<\/dl>/)?.[0] ?? "";
	assert.ok(block, "match block is a pausable stage");
	assert.match(block, /<h3[^>]*>Cómo se une lo guardado con tu gasto<\/h3>/);
	assert.match(block, /class="landing-data-map-match-visual"[^>]*aria-hidden="true"/);
	const text = plain(block);
	assert.match(text, /no quedan en nuestra base de datos/);
	assert.match(text, /cada vez que cargas tu ciclo/);
	for (const term of ["Por movimiento", "Por comercio", "Sin coincidencia"]) {
		assert.match(block, new RegExp(`<dt>${term}</dt>`), term);
	}
	assert.match(text, /referencia del comprobante/);
	assert.match(text, /solo los campos que cambiaste/);
	assert.match(text, /sin importar mayúsculas ni tildes/);
	assert.match(text, /sin monto ni fecha/);
	assert.doesNotMatch(text, /nadie (los )?puede ver/i);
});

test("S5: the animation is decorative, pausable and starts paused until the section is visible", () => {
	assert.match(section, /class="landing-data-map-visual"[^>]*aria-hidden="true"/);
	assert.match(section, /<button[^>]*aria-pressed="false"[^>]*>Pausar animación<\/button>/);
	assert.match(css, /@keyframes landing-data-map-/);
	assert.match(section, /class="landing-data-map-stage"/);
	assert.match(css, /\.landing-data-map-stage \*[^{]*\{[^}]*animation-play-state: paused/);
	assert.match(css, /\.is-visible \.landing-data-map-stage:not\(\.is-paused\) \*[^{]*\{[^}]*animation-play-state: running/);
	const reduce = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\n\}/)?.[0] ?? "";
	assert.match(reduce, /animation: none/);
	assert.match(reduce, /\.landing-data-map-toggle\s*\{[^}]*display: none/);
});
