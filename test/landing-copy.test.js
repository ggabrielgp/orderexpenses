import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test, { before, after } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

// S25 (odd/tasks/identidad-b.md, T27): the landing speaks like the app. One word for the user's range
// ("ciclo de gastos" / "ciclo"), the month gauge and its three states, the onboarding steps, the honest Gmail scope (S9),
// and no promise about something the product does not do.
let vite, html, text, sources;

before(async () => {
	vite = await createServer({
		envFile: false, appType: "custom", optimizeDeps: { noDiscovery: true, include: [] },
		server: { middlewareMode: true, hmr: false, ws: false, watch: null },
	});
	const Page = (await vite.ssrLoadModule("/src/client/pages/LandingPage.tsx")).LandingPage;
	html = renderToStaticMarkup(React.createElement(Page));
	// Visible text plus the text-bearing attributes a reader or a screen reader meets.
	const attributes = [...html.matchAll(/\s(?:aria-label|title|alt)="([^"]*)"/g)].map((match) => match[1]).join("\n");
	text = html.replace(/<(script|style)[\s\S]*?<\/\1>/g, "").replace(/<[^>]+>/g, "\n") + "\n" + attributes;
	const dir = new URL("../src/client/components/landing/", import.meta.url);
	sources = await Promise.all((await readdir(dir)).filter((name) => name.endsWith(".tsx"))
		.map(async (name) => [name, await readFile(new URL(name, dir), "utf8")]));
});
after(async () => { await vite?.close(); });

test("vocabulary: the range is 'ciclo de gastos' / 'ciclo', never 'período'", () => {
	assert.doesNotMatch(text, /\bper[ií]odos?\b/i, "período names the range in the old copy");
	for (const [name, source] of sources) {
		assert.doesNotMatch(source, /["'`>][^"'`<]*\bper[ií]odos?\b/i, `${name} has período in copy`);
	}
	assert.match(text, /Tu ciclo de gastos, más claro/);
	assert.match(text, /Lee los avisos de Banco de Chile en tu Gmail/);
	assert.match(text, /Un ciclo\. Cada gasto en su lugar\./);
});

test("the month gauge and its three states are described where the product is", () => {
	const product = html.match(/id="producto"[\s\S]*?<\/section>/)?.[0] ?? "";
	for (const word of ["medidor", "En ritmo", "Ajustado", "Vas rápido"]) assert.ok(product.includes(word), `product: ${word}`);
	const hero = html.match(/class="landing-hero"[\s\S]*?<\/section>/)?.[0] ?? "";
	assert.ok(hero.includes("medidor"), "hero mentions the gauge");
	assert.match(hero, /Te quedan/);
	assert.doesNotMatch(text, /Al límite|En peligro|Pasado\b/);
});

test("the how-it-works steps are the onboarding steps: Conectar · Tu ciclo · Tu medidor", () => {
	const steps = html.match(/id="como-funciona"[\s\S]*?<\/section>/)?.[0] ?? "";
	const titles = [...steps.matchAll(/<h3>([^<]+)<\/h3>/g)].map((match) => match[1]);
	assert.deepEqual(titles, ["Conectar", "Tu ciclo", "Tu medidor"]);
	for (const option of ["Mes calendario", "Desde mi día de pago", "Otro rango"]) assert.ok(steps.includes(option), option);
	assert.match(steps, /qué leemos/i);
});

test("Gmail scope is honest and consistent with the consent copy (S9)", () => {
	const faq = html.match(/id="preguntas"[\s\S]*?<\/section>/)?.[0] ?? "";
	for (const phrase of ["solo lectura de Gmail", "no se limita a los correos del banco", "no permite enviar ni modificar mensajes", "filtra", "Banco de Chile", "base de datos", "asociados a tu cuenta"]) {
		assert.ok(faq.includes(phrase), phrase);
	}
	const privacy = html.match(/id="seguridad"[\s\S]*?<\/section>/)?.[0] ?? "";
	assert.match(privacy, /Esto no queda guardado en nuestro servidor/);
	assert.doesNotMatch(text, /localmente|en tu dispositivo|presupuesto/i);
});

test("no promise about a feature the product does not have", () => {
	assert.doesNotMatch(text, /presupuesto|Próximamente|próximamente|topes?\b|alertas? (?:por|de)|notificaci/i);
	assert.match(text, /Banco de Chile/);
	assert.match(html, /Compatibilidad bancaria/);
});

test("S1: sections, anchors, sign-in, entry and demo links keep working", () => {
	for (const id of ["contenido", "producto", "como-funciona", "compatibilidad", "seguridad", "recorrido"]) {
		assert.ok(html.includes(`id="${id}"`), `section ${id}`);
	}
	for (const id of ["producto", "como-funciona", "compatibilidad", "seguridad"]) assert.ok(html.includes(`href="#${id}"`), `anchor ${id}`);
	assert.match(html, /href="\/auth\/google" aria-label="Acceder con Google"/);
	assert.match(html, /href="\/app"[^>]*>Comenzar ahora/);
	assert.match(html, /href="\/app\/demo"[^>]*>Probar demo/);
	assert.match(html, /href="\/app\/demo"[^>]*>Explorar la demo/);
	assert.match(html, /aria-label="Controles del recorrido"/);
});

test("the FAQ answers the common doubts and every footer anchor lands on a section", () => {
	const faq = html.match(/<section[^>]*id="preguntas"[\s\S]*?<\/section>/)?.[0] ?? "";
	assert.match(faq, /aria-labelledby="faq-title"/);
	const questions = [...faq.matchAll(/<summary>([^<]+)<\/summary>/g)].map((match) => match[1]);
	assert.deepEqual(questions, [
		"¿Leen todos mis correos?",
		"¿Guardan mis gastos del banco?",
		"¿Qué guardan y por cuánto tiempo?",
		"¿Guardan mi ingreso o mi saldo?",
		"Mi banco no es Banco de Chile, ¿lo puedo usar?",
		"¿Cómo desconecto mi cuenta?",
	]);
	assert.match(faq, /Desconectar Gmail elimina los tokens y el perfil guardados por la app; no revoca el permiso en Google y no elimina tus datos manuales, correcciones ni configuración/);
	assert.match(faq, /href="https:\/\/myaccount\.google\.com\/connections"/);
	assert.match(faq, /Revocar ese permiso tampoco elimina los datos que guardaste en la app/);
	assert.match(faq, /viven solo en tu navegador y se borran al cerrar sesión/);
	const footer = html.match(/<footer[\s\S]*?<\/footer>/)?.[0] ?? "";
	const anchors = [...footer.matchAll(/href="#([^"]+)"/g)].map((match) => match[1]);
	assert.deepEqual(anchors, ["producto", "como-funciona", "seguridad", "preguntas"]);
	for (const id of anchors) assert.ok(html.includes(`id="${id}"`), `footer anchor ${id} has a target`);
	assert.match(footer, /href="\/app\/demo">Demo</);
});

test("each how-it-works step shows its visual, hidden from assistive technology", () => {
	const steps = html.match(/id="como-funciona"[\s\S]*?<\/section>/)?.[0] ?? "";
	assert.equal((steps.match(/class="landing-step-visual" aria-hidden="true"/g) ?? []).length, 3);
	for (const label of ["Solo lectura", "Tu ingreso queda en tu navegador", "UBER", "Supermercado", "En ritmo", "Ajustado", "Vas rápido"]) {
		assert.ok(steps.includes(label), label);
	}
});

test("FAQ items stay native <details> and glide open and closed unless the user prefers reduced motion", async () => {
	const faq = html.match(/<section[^>]*id="preguntas"[\s\S]*?<\/section>/)?.[0] ?? "";
	// Server markup is unchanged: plain details/summary pairs, all closed, so it works without JS.
	assert.equal((faq.match(/<details>/g) ?? []).length, 6);
	assert.doesNotMatch(faq, /<details[^>]*\sopen/);
	const source = await readFile(new URL("../src/client/components/landing/LandingFaqSection.tsx", import.meta.url), "utf8");
	assert.match(source, /prefers-reduced-motion: reduce/);
	assert.match(source, /details\.animate\(/);
	assert.match(source, /if \(closing\) details\.open = false;/, "closing commits [open] only after the glide");
	const css = await readFile(new URL("../src/client/components/landing/landing-how-faq.css", import.meta.url), "utf8");
	assert.match(css, /details\.is-closing p \{ opacity: 0; \}/);
	assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*details p \{ transition: none; \}/);
});
