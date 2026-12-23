import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer, loadConfigFromFile } from "vite";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const fixture = JSON.parse(await readFile(new URL("../public/demo-data.json", import.meta.url), "utf8"));
const clp = (amount) => new Intl.NumberFormat("es-CL", {
  style: "currency", currency: "CLP", maximumFractionDigits: 0,
}).format(amount);

async function modules(t) {
  const loaded = await loadConfigFromFile({ command: "serve", mode: "test" },
    fileURLToPath(new URL("../vite.config.ts", import.meta.url)));
  const vite = await createServer({ ...loaded?.config, envFile: false, configFile: false,
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: "custom", server: { middlewareMode: true, hmr: false, ws: false, watch: null } });
  t.after(() => vite.close());
  return Promise.all([
    vite.ssrLoadModule("/src/client/demo-data.ts"),
    vite.ssrLoadModule("/src/client/components/landing/LandingHero.tsx"),
  ]);
}

function renderWithoutFetch(Component, props) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => { throw new Error("Landing illustration must not fetch"); };
  try { return renderToStaticMarkup(React.createElement(Component, props)); }
  finally { globalThis.fetch = originalFetch; }
}

// S25: the phone is the real demo in an iframe (see landing-phones.test.js); the hero keeps its chrome,
// links, floating cards and caption, and the cards still read the one example fixture.
test("hero preserves links, interactive gauge, privacy chips and synthetic caption", async (t) => {
  const [, hero] = await modules(t);
  const markup = renderWithoutFetch(hero.LandingHero, {});
  assert.match(markup, /hero-gauge-preview/);
  assert.match(markup, /Gmail · Solo lectura/);
  assert.match(markup, /En memoria · 0 gastos guardados/);
  assert.doesNotMatch(markup, /landing-stage-topbar|landing-phone|<iframe/);
  assert.match(markup, /<figure class="landing-stage" aria-label="Medidor de ejemplo/);
  assert.match(markup, /<figcaption class="landing-stage-caption">Ejemplo interactivo · datos sintéticos<\/figcaption>/);
  assert.match(markup, /<a class="landing-primary-button" href="\/app">Comenzar ahora/);
  assert.match(markup, /href="\/app\/demo"/);
  assert.match(markup, /Te quedan/);
  assert.doesNotMatch(markup, /68% utilizado|Presupuesto|Sincronizados|Agosto 2026|landing-bars/);
  assert.doesNotMatch(markup, /Cargando datos de ejemplo|Cargando ejemplo/);
  const ids = [...markup.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const file of ["LandingHero.tsx", "HeroGaugePreview.tsx", "LandingPhoneScreen.tsx"]) {
    const source = await readFile(new URL(`../src/client/components/landing/${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /\bfetch\s*\(|api\/client|loadDemoDashboardData|createManualExpense|syncGmail/);
  }
});

test("the hero gauge renders immediately from local synthetic scenarios", async (t) => {
  const [, hero] = await modules(t);
  const markup = renderWithoutFetch(hero.LandingHero, {});
  assert.match(markup, /role="tablist"/);
  assert.match(markup, /En ritmo/);
  assert.match(markup, /Ajustado/);
  assert.match(markup, /Vas rápido/);
  assert.match(markup, /href="\/app\/demo"/);
  assert.doesNotMatch(markup, /<iframe/);
});
