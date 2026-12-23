import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test, { after, before } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

let vite;
let Page;
let Hero;
let Gauge;
let Problem;
let Product;
let DataMap;
let FinalCta;

before(async () => {
	vite = await createServer({
		envFile: false, appType: "custom", optimizeDeps: { noDiscovery: true, include: [] },
		server: { middlewareMode: true, hmr: false, ws: false, watch: null },
	});
	Page = (await vite.ssrLoadModule("/src/client/pages/LandingPage.tsx")).LandingPage;
	Hero = (await vite.ssrLoadModule("/src/client/components/landing/LandingHero.tsx")).LandingHero;
	Gauge = (await vite.ssrLoadModule("/src/client/components/landing/HeroGaugePreview.tsx")).HeroGaugePreview;
	Problem = (await vite.ssrLoadModule("/src/client/components/landing/LandingProblemSection.tsx")).LandingProblemSection;
	Product = (await vite.ssrLoadModule("/src/client/components/landing/LandingProductSection.tsx")).LandingProductSection;
	DataMap = (await vite.ssrLoadModule("/src/client/components/landing/LandingDataMapSection.tsx")).LandingDataMapSection;
	FinalCta = (await vite.ssrLoadModule("/src/client/components/landing/LandingFinalCta.tsx")).LandingFinalCta;
});
after(async () => { await vite?.close(); });

test("App lazy-loads DashboardRoute so the landing entry does not import dashboard code", async () => {
	const app = await read("src/client/App.tsx");
	assert.match(app, /lazy\(\(\)\s*=>/);
	assert.match(app, /import\("\.\/hooks\/DashboardRoute"\)/);
	assert.match(app, /<Suspense/);
	assert.doesNotMatch(app, /import \{ DashboardRoute \}/);
});

test("the interactive hero gauge exposes three keyboard tabs and synthetic Chilean amounts", () => {
	const html = renderToStaticMarkup(React.createElement(Hero));
	assert.equal((html.match(/role="tablist"/g) ?? []).length, 2, "compact mobile gauge and desktop preview share the same control");
	assert.match(html, /role="tab"/);
	assert.match(html, /aria-selected="true"/);
	assert.match(html, /aria-live="polite"/);
	for (const label of ["En ritmo", "Ajustado", "Vas rápido"]) assert.ok(html.includes(label), label);
	assert.match(html, /780/);
	assert.match(html, /Gmail · Solo lectura/);
	assert.match(html, /En memoria · 0 gastos guardados/);
	assert.equal((html.match(/Ejemplo interactivo · datos sintéticos/g) ?? []).length, 1);
	assert.doesNotMatch(html, /Ejemplo sintético · sin datos reales/);
	assert.doesNotMatch(html, /<iframe|landing-phone/);
	const source = [
		"src/client/components/landing/HeroGaugePreview.tsx",
		"src/client/components/landing/heroGaugeScenarios.ts",
	];
	return Promise.all(source.map(read)).then(([gauge, scenarios]) => {
		assert.match(gauge, /ArrowRight/);
		assert.match(gauge, /ArrowLeft/);
		assert.match(gauge, /strokeDashoffset/);
		assert.match(scenarios, /780_000/);
		assert.doesNotMatch(scenarios, /@|gmail\.com|RUT/i);
	});
});

test("gauge scenario data stays local and formats remaining amounts in CLP", async () => {
	const { HERO_GAUGE_SCENARIOS, formatHeroClp } = await vite.ssrLoadModule("/src/client/components/landing/heroGaugeScenarios.ts");
	assert.deepEqual(HERO_GAUGE_SCENARIOS.map((item) => item.label), ["En ritmo", "Ajustado", "Vas rápido"]);
	assert.equal(formatHeroClp(780_000).replace(/\s/g, " ").includes("780"), true);
	const html = renderToStaticMarkup(React.createElement(Gauge, { scenario: "over", onScenarioChange() {}, compact: true }));
	assert.match(html, /hero-gauge-preview--compact/);
	assert.match(html, /data-scenario="over"/);
	assert.match(html, /Vas rápido/);
	assert.match(html, /145/);
});

test("problem section is a three-step Gmail to gauge bento, product cards share aligned pills", () => {
	const problem = renderToStaticMarkup(React.createElement(Problem));
	assert.match(problem, /landing-bento-flow/);
	assert.equal((problem.match(/landing-bento-card/g) ?? []).length, 3);
	for (const title of ["Correo Banco de Chile", "Gasto clasificado", "Medidor del mes"]) assert.ok(problem.includes(title), title);
	assert.doesNotMatch(problem, /Información dispersa|Tiempo perdido/);
	const product = renderToStaticMarkup(React.createElement(Product));
	assert.equal((product.match(/landing-product-badge/g) ?? []).length, 3);
	assert.match(product, /TUS REGLAS/);
});

test("privacy diagram uses two verified lanes and the page ends with a capsule CTA", () => {
	const html = renderToStaticMarkup(React.createElement(Page));
	const privacy = html.match(/id="seguridad"[\s\S]*?<\/section>/)?.[0] ?? "";
	assert.match(privacy, /En tu navegador y memoria/);
	assert.match(privacy, /Solo tus ajustes mínimos/);
	assert.match(html, /landing-final-cta-card/);
	const faq = html.indexOf('id="preguntas"');
	const cta = html.indexOf("landing-final-cta");
	const footer = html.indexOf("<footer");
	assert.ok(faq < cta && cta < footer);
	const ctaHtml = renderToStaticMarkup(React.createElement(FinalCta));
	assert.match(ctaHtml, /href="\/app"/);
	assert.match(ctaHtml, /href="\/app\/demo"/);
	assert.ok(renderToStaticMarkup(React.createElement(DataMap)).includes("En tu navegador y memoria"));
});

test("dark-mode contrast, reveal threshold, reduced motion and press feedback are pinned", async () => {
	const [dark, reveal, gaugeCss, bubble] = await Promise.all([
		read("src/client/dark-mode.css"),
		read("src/client/components/landing/RevealOnScroll.tsx"),
		read("src/client/components/landing/hero-gauge-preview.css"),
		read("src/client/apple-bubble.css"),
	]);
	assert.match(dark, /#4fd1be/);
	assert.match(dark, /background:\s*#166b5f/);
	assert.match(dark, /color:\s*#ffffff/);
	assert.match(reveal, /threshold:\s*0\.05/);
	assert.match(gaugeCss, /prefers-reduced-motion:\s*reduce/);
	assert.match(gaugeCss, /stroke-dashoffset/);
	assert.match(gaugeCss, /\.hero-gauge-preview--compact \.hero-gauge-preview-ring\s*\{[^}]*width:\s*152px/);
	assert.match(bubble, /scale\(0\.985\)/);
	assert.match(bubble, /prefers-reduced-motion:\s*reduce/);
});

test("production build keeps dashboard and echarts out of the landing entry chunk", async () => {
	const assets = await readdir(new URL("../dist/assets/", import.meta.url)).catch(() => []);
	if (assets.length === 0) return;
	const index = await read("dist/index.html");
	const entry = index.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
	assert.ok(entry, "built index names an entry chunk");
	const entryJs = await read(`dist${entry}`);
	assert.doesNotMatch(entryJs, /echarts/);
	assert.doesNotMatch(entryJs, /react-pace-gauge/);
	const jsFiles = assets.filter((name) => name.endsWith(".js"));
	assert.ok(jsFiles.length >= 2, `expected a lazy dashboard chunk, got ${jsFiles.join(", ")}`);
});
