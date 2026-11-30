import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { before, after } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

// odd/tasks/home-data-map.md (S1-S7): the home shows, in plain language and with an animated diagram, that bank
// expenses are read from the email when the app opens and not stored, and what the app does keep.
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
});

test("S7: the headline states the honest promise in plain words", () => {
	assert.match(section, /<h2 id="data-map-title">Tus gastos del banco no se guardan\.<\/h2>/);
	const text = plain(section);
	assert.match(text, /Se leen de tu correo solo cuando abres la app\./);
	// browser-cycle-amounts S5: income and balance stay in this browser; manual expenses are the only stored amounts.
	assert.match(text, /Tu ingreso, tu saldo y lo que te queda no llegan a nuestro servidor: todo queda solo en este navegador mientras tengas la sesión abierta\. Si entras desde otro equipo, vuelves a escribir tu ingreso y tu saldo\./);
	assert.match(text, /Los únicos montos que guardamos son los gastos que agregas tú\./);
	assert.doesNotMatch(text, /(?<!No )guardamos[^.]*tu ingreso/i);
	assert.match(text, /Otros usuarios no pueden ver nada tuyo: todo queda ligado a tu cuenta de Google\./);
	assert.doesNotMatch(text, /nadie (m[aá]s )?(que t[uú] )?(los |la )?(puede|podr[aá]) (ver|leer)/i, "no claim the product cannot keep");
	assert.doesNotMatch(text, /no (guardamos|almacenamos) tu informaci[oó]n monetaria/i);
});

test("S1: the category story is told step by step with the app's real labels", () => {
	const steps = section.match(/<ol class="landing-data-map-steps"[\s\S]*?<\/ol>/)?.[0] ?? "";
	const titles = [...steps.matchAll(/<h3>([^<]+)<\/h3>/g)].map((match) => match[1]);
	assert.deepEqual(titles, ["Abres la app", "Eliges una categoría", "Marcas «Usar siempre»", "Se aplica sola"]);
	const text = plain(steps);
	assert.match(text, /No los guardamos\./);
	assert.match(text, /Usar siempre para/);
	assert.match(text, /se respeta ese cambio/);
});

test("S2: the list names everything kept, with plain titles, and what is not kept", () => {
	const saved = plain(section.match(/<ul class="landing-data-map-saved"[\s\S]*?<\/ul>/)?.[0] ?? "");
	for (const item of ["Tus reglas por comercio", "Tus cambios a un gasto", "Gastos que ocultas", "Gastos que agregas tú", "Tus categorías", "Las fechas de tu ciclo", "Tu acceso con Google"]) {
		assert.ok(saved.includes(item), `saved: ${item}`);
	}
	assert.match(saved, /Nunca el monto\./);
	assert.match(saved, /Agregar gasto/);
	assert.doesNotMatch(saved, /ingreso|saldo/i, "income and balance are not in the stored list");
	const notSaved = plain(section.match(/class="landing-data-map-not-saved"[\s\S]*?<\/div>/)?.[0] ?? "");
	assert.match(notSaved, /No guardamos:/);
	assert.match(notSaved, /los gastos de tu banco, tus correos, tu ingreso, tu saldo ni lo que te queda/);
	const security = plain(html.match(/id="seguridad"[\s\S]*?<\/section>/)?.[0] ?? "");
	assert.match(security, /Tu ingreso y el saldo que anotas quedan solo en este navegador/);
	assert.doesNotMatch(security, /ingresos informados/);
	assert.doesNotMatch(plain(section), /\bper[ií]odos?\b|localmente|en tu dispositivo|presupuesto/i);
});

test("S6: the match block explains in plain words how a change finds its expense", () => {
	const block = section.match(/<div class="landing-data-map-stage landing-data-map-match[^"]*"[\s\S]*?<\/dl>/)?.[0] ?? "";
	assert.ok(block, "match block is a pausable stage");
	assert.match(block, /<h3[^>]*>¿Cómo sabe la app a qué gasto va tu cambio\?<\/h3>/);
	assert.match(block, /class="landing-data-map-match-visual"[^>]*aria-hidden="true"/);
	const text = plain(block);
	assert.match(text, /Cada aviso del banco trae un código propio/);
	assert.match(text, /no revela el monto ni la fecha/);
	for (const term of ["Para un gasto", "Para un comercio", "Si el aviso ya no está"]) {
		assert.match(block, new RegExp(`<dt>${term}</dt>`), term);
	}
	assert.match(text, /mayúsculas o tildes distintas/);
	assert.match(text, /no tenemos una copia para mostrar/);
});

test("S5: the animation is decorative, pausable and starts paused until the section is visible", () => {
	assert.match(section, /class="landing-data-map-visual"[^>]*aria-hidden="true"/);
	assert.match(section, /<button[^>]*aria-pressed="false"[^>]*>Pausar animación<\/button>/);
	assert.match(section, /class="landing-data-map-stage"/);
	assert.match(css, /@keyframes landing-data-map-/);
	assert.match(css, /\.landing-data-map-stage \*[^{]*\{[^}]*animation-play-state: paused/);
	assert.match(css, /\.is-visible \.landing-data-map-stage:not\(\.is-paused\) \*[^{]*\{[^}]*animation-play-state: running/);
	const reduce = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\n\}/)?.[0] ?? "";
	assert.match(reduce, /animation: none/);
	assert.match(reduce, /\.landing-data-map-toggle\s*\{[^}]*display: none/);
});
