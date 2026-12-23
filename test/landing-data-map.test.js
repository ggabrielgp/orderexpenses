import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { before, after } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

// odd/tasks/home-data-map.md (S3, S7, S8): the home says, in two plain cards, what never stays on our server
// and what we keep, with a one-time entrance animation (artboard design/datos-simple/02-contigo-vs-nosotros.html).
let vite, html, section, css;

before(async () => {
	vite = await createServer({
		envFile: false, appType: "custom", optimizeDeps: { noDiscovery: true, include: [] },
		server: { middlewareMode: true, hmr: false, ws: false, watch: null },
	});
	const Page = (await vite.ssrLoadModule("/src/client/pages/LandingPage.tsx")).LandingPage;
	html = renderToStaticMarkup(React.createElement(Page));
	section = html.match(/<section[^>]*id="seguridad"[\s\S]*?<\/section>/)?.[0] ?? "";
	css = await readFile(new URL("../src/client/components/landing/landing-data-map.css", import.meta.url), "utf8");
});
after(async () => { await vite?.close(); });

const plain = (markup) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const card = (name) => section.match(new RegExp(`<div class="landing-data-map-card landing-data-map-card-${name}"[\\s\\S]*?</ul>[\\s\\S]*?</p>`))?.[0] ?? "";
const items = (markup) => [...markup.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((match) => plain(match[1]));

test("S3: the section is the single privacy section (#seguridad), between Cómo funciona and the FAQ", () => {
	assert.ok(section, "section#seguridad is rendered");
	const how = html.indexOf('id="como-funciona"');
	const map = html.indexOf('id="seguridad"');
	const faq = html.indexOf('id="preguntas"');
	assert.ok(how < map && map < faq, "order: como-funciona → seguridad (datos) → preguntas");
	assert.equal((html.match(/\bid="seguridad"/g) ?? []).length, 1);
	assert.ok(!html.includes('id="datos"') && !html.includes("Seguridad y datos") && !html.includes("landing-security"), "no separate security section");
	assert.match(section, /aria-labelledby="data-map-title"/);
	assert.match(section, /<h2 id="data-map-title">Tus gastos del banco no se guardan\.<\/h2>/);
	assert.match(plain(section), /Los leemos de tu correo cuando abres la app, y listo\./);
});

test("S8: the dark card lists what does not stay on our server", () => {
	const yours = card("yours");
	assert.ok(yours, "dark card rendered");
	assert.match(yours, /En tu navegador y memoria/);
	assert.match(yours, /<h3[^>]*>Esto no queda guardado en nuestro servidor<\/h3>/);
	assert.deepEqual(items(yours), ["Los gastos de tu banco", "Tus correos", "Tu ingreso", "Tu saldo", "Lo que te queda"]);
	const text = plain(yours);
	assert.match(text, /Tu ingreso, tu saldo y lo que te queda viven solo en este navegador mientras tengas la sesión abierta\./);
	assert.match(text, /Si entras desde otro equipo, vuelves a escribir tu ingreso y tu saldo\./);
});

test("S8: the light card lists exactly what we keep, with the amount caveats", () => {
	const ours = card("ours");
	assert.ok(ours, "light card rendered");
	assert.match(ours, /Solo tus ajustes mínimos/);
	assert.match(ours, /<h3[^>]*>Solo tus ajustes, para no pedírtelos otra vez<\/h3>/);
	assert.deepEqual(items(ours), [
		"Tus categorías y reglas",
		"Cambios a un gasto nunca el monto",
		"Gastos que agregas tú con su monto",
		"Fechas de tu ciclo",
		"Tu acceso con Google",
	]);
	const text = plain(ours);
	assert.match(text, /Otros usuarios no pueden ver nada tuyo\./);
	assert.match(text, /Guardamos tu cambio con una marca del aviso del banco, no el gasto\./);
});

test("S7/S8: no false promise and none of the forbidden words", () => {
	const text = plain(section);
	assert.doesNotMatch(text, /nunca llega|no sale de tu correo|nadie (m[aá]s )?(que t[uú] )?(los |la )?(puede|podr[aá]) (ver|leer)/i);
	assert.doesNotMatch(text, /\bper[ií]odos?\b|localmente|en tu dispositivo|presupuesto/i);
	assert.doesNotMatch(section, /Pausar animación|landing-data-map-steps|landing-data-map-match/, "old diagram is gone");
});

test("S8: icons are decorative and the entrance runs once, only when visible and motion is allowed", () => {
	assert.equal((section.match(/<svg[^>]*aria-hidden="true"/g) ?? []).length, 10);
	assert.doesNotMatch(css, /infinite/, "no looping animation");
	const motion = css.match(/@media \(prefers-reduced-motion: no-preference\)\s*\{[\s\S]*?\n\}/)?.[0] ?? "";
	assert.match(motion, /\.is-visible \.landing-data-map-card li\s*\{[^}]*animation:/);
	assert.match(motion, /\.is-visible \.landing-data-map-card li svg path\s*\{[^}]*animation:/);
	// Light theme: "Se queda contigo" is a soft calm tint, not a dark block; the dark theme keeps the anchor surface.
	assert.match(css, /^\.landing-data-map-card-yours \{[^}]*background: #e7f6f2/m, "light card uses a verified calm tint");
	assert.doesNotMatch(css.match(/^\.landing-data-map-card-yours \{[^}]*\}/m)?.[0] ?? "", /--anchor-background/);
	assert.match(css, /:root\[data-theme="dark"\] \.landing-data-map-card-yours \{[^}]*background: #16352f/, "dark card keeps a verified memory-lane surface");
	assert.match(css, /@media \(prefers-color-scheme: dark\)[\s\S]*:root:not\(\[data-theme="light"\]\) \.landing-data-map-card-yours \{[^}]*background: #16352f/, "system dark keeps the memory-lane surface");
	assert.match(css, /\.landing-data-map-lane/);
});
