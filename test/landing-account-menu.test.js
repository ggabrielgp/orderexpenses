import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { before, after } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

let vite;
let scratch;
let LandingHeader;

before(async () => {
	scratch = await mkdtemp(join(process.env.TMPDIR || tmpdir(), "landing-account-menu-"));
	vite = await createServer({ configFile: false, envFile: false, plugins: [react()],
		cacheDir: scratch, appType: "custom", optimizeDeps: { noDiscovery: true, include: [] },
		server: { middlewareMode: true, hmr: false, ws: false, watch: null } });
	({ LandingHeader } = await vite.ssrLoadModule("/src/client/components/landing/LandingHeader.tsx"));
});
after(async () => { await vite?.close(); if (scratch) await rm(scratch, { recursive: true, force: true }); });

const authenticated = {
	authenticated: true,
	profile: { name: "Cuenta de prueba", email: "test@example.invalid" },
	gmail: { connected: true, connectUrl: "/auth/gmail" },
	features: { financialCycleOnboarding: true },
};
const render = (session) => renderToStaticMarkup(React.createElement(LandingHeader, { session }));
const menuOf = (html) => html.match(/<div[^>]*role="menu"[\s\S]*$/)?.[0] ?? "";

test("authenticated landing header offers the account menu with sign-out only; the dashboard is the header button", () => {
	const html = render(authenticated);
	assert.match(html, /<button[^>]*class="react-account-trigger"[^>]*aria-haspopup="menu"/);
	assert.match(html, /<strong class="react-account-name">Cuenta de prueba<\/strong>/);
	const menu = menuOf(html);
	assert.match(menu, /<a [^>]*href="\/auth\/logout"[^>]*>[\s\S]*Cerrar sesión<\/a>/);
	assert.match(menu, /class="react-account-logout"/);
	assert.equal((menu.match(/role="menuitem"/g) ?? []).length, 1);
	assert.doesNotMatch(menu, /Ir al dashboard|href="\/app"/);
	assert.doesNotMatch(html, /Configuración/);
	assert.match(menu, /Gmail conectado/);
	// The primary header button stays and the old plain identity text is gone.
	assert.match(html, /href="\/app" aria-label="Ir al dashboard"/);
	assert.doesNotMatch(html, /landing-identity/);
});

test("anonymous landing header has no account menu and keeps the Google login link", () => {
	for (const session of [null, { ...authenticated, authenticated: false, profile: null }]) {
		const html = render(session);
		assert.doesNotMatch(html, /react-account|role="menu"|Cerrar sesión/);
		assert.match(html, /href="\/auth\/google" aria-label="Acceder con Google"/);
	}
});

test("the shared sign-out item renders the dashboard markup and owns the cleanup", async () => {
	const { AccountLogoutItem } = await vite.ssrLoadModule("/src/client/components/account/AccountLogoutItem.tsx");
	const html = renderToStaticMarkup(React.createElement(AccountLogoutItem, { email: "a@b.c", role: "menuitem", tabIndex: -1 }));
	assert.match(html, /^<a href="\/auth\/logout" role="menuitem" class="react-account-logout" tabindex="-1">/);
	assert.match(html, /<svg[^>]*aria-hidden="true"/);
	assert.match(html, /Cerrar sesión<\/a>$/);
	const item = await readFile(new URL("../src/client/components/account/AccountLogoutItem.tsx", import.meta.url), "utf8");
	assert.match(item, /clearFinancialDashboardCache\(\);[\s\S]*clearCycleAmounts\(browserStorage\(\), email/);
	const dashboard = await readFile(new URL("../src/client/pages/DashboardPage.tsx", import.meta.url), "utf8");
	assert.match(dashboard, /<AccountLogoutItem email=\{profile\?\.email\} \/>/);
	assert.match(await readFile(new URL("../src/client/components/landing/LandingHeader.tsx", import.meta.url), "utf8"), /<AccountLogoutItem email=\{profile\?\.email\} \/>/);
});

test("landing styles drop the plain identity and style the account menu exactly like the dashboard", async () => {
	const css = await readFile(new URL("../src/client/styles.css", import.meta.url), "utf8");
	const dark = await readFile(new URL("../src/client/dark-mode.css", import.meta.url), "utf8");
	assert.doesNotMatch(css + dark, /landing-identity/);
	// No landing-only overrides: the header reuses the dashboard's global account-menu styles.
	assert.doesNotMatch(css + dark, /\.landing-[\w-]+ \.react-account/);
});

test("the sign-out item's click handler runs and clears the tab cache (catches a broken import)", async () => {
	const { AccountLogoutItem } = await vite.ssrLoadModule("/src/client/components/account/AccountLogoutItem.tsx");
	const store = new Map([["gastos-controlados:financial-dashboard:v3", "cached"]]);
	const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: (key) => store.delete(key) };
	const previous = { window: globalThis.window, sessionStorage: globalThis.sessionStorage };
	globalThis.window = { localStorage: storage };
	globalThis.sessionStorage = storage;
	try {
		const element = AccountLogoutItem({ email: "a@b.c", role: "menuitem", tabIndex: -1 });
		assert.doesNotThrow(() => element.props.onClick());
		assert.equal(store.has("gastos-controlados:financial-dashboard:v3"), false);
	} finally {
		globalThis.window = previous.window;
		globalThis.sessionStorage = previous.sessionStorage;
	}
});
