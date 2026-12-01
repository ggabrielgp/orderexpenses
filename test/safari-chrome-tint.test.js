import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { before, after } from "node:test";
import { createServer } from "vite";

// Safari 26 ignores <meta name="theme-color"> and tints its top bar from a fixed element at the top edge,
// latching the colour it first read. A runtime theme switch therefore re-tints the bar through a thin fixed
// strip whose background follows the theme, plus a same-URL replaceState nudge. Every browser tab gets it
// (iOS Chrome/Firefox share WebKit; elsewhere it is invisible and theme-color still drives Android); installed
// web apps are left alone because their status bar follows apple-mobile-web-app-status-bar-style.
let vite;
let scratch;
let tint;

before(async () => {
	scratch = await mkdtemp(join(process.env.TMPDIR || tmpdir(), "safari-chrome-tint-"));
	vite = await createServer({ configFile: false, envFile: false, cacheDir: scratch, appType: "custom",
		optimizeDeps: { noDiscovery: true, include: [] },
		server: { middlewareMode: true, hmr: false, ws: false, watch: null } });
	tint = await vite.ssrLoadModule("/src/client/theme/safariChromeTint.ts");
});
after(async () => { await vite?.close(); if (scratch) await rm(scratch, { recursive: true, force: true }); });

const SAFARI_IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
const CHROME_IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0 Mobile/15E148 Safari/604.1";
const CHROME_ANDROID = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36";
const SAFARI_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";

function fakeEnv({ userAgent = SAFARI_IOS, standalone = false, href = "https://app.example.com/#preguntas" } = {}) {
	const appended = [];
	const calls = [];
	const doc = {
		body: { appendChild(node) { appended.push(node); node.isConnected = true; } },
		getElementById(id) { return appended.find((node) => node.id === id) ?? null; },
		createElement() { return { id: "", style: {}, attributes: {}, isConnected: false, setAttribute(name, value) { this.attributes[name] = value; } }; },
	};
	const win = {
		navigator: { userAgent, standalone },
		matchMedia: (query) => ({ matches: standalone && query.includes("standalone") }),
		location: { href },
		history: { state: { keep: 1 }, replaceState(state, title, url) { calls.push([state, url]); } },
	};
	return { doc, win, appended, calls };
}

test("every browser tab gets the tint strip; installed web apps do not", () => {
	for (const userAgent of [SAFARI_IOS, SAFARI_MAC, CHROME_IOS, CHROME_ANDROID]) {
		assert.equal(tint.isBrowserTab(fakeEnv({ userAgent }).win), true, userAgent);
	}
	assert.equal(tint.isBrowserTab(fakeEnv({ standalone: true }).win), false);
});

test("the strip is a 12px fixed, non-interactive band at the top whose colour follows the theme", () => {
	const env = fakeEnv();
	tint.syncSafariChromeTint("#131b2e", { doc: env.doc, win: env.win, nudge: false });
	assert.equal(env.appended.length, 1);
	const strip = env.appended[0];
	assert.equal(strip.id, "safari-chrome-tint");
	assert.equal(strip.attributes["aria-hidden"], "true");
	assert.equal(strip.style.position, "fixed");
	assert.equal(strip.style.top, "0");
	assert.equal(strip.style.left, "0");
	assert.equal(strip.style.right, "0");
	assert.equal(strip.style.height, "12px");
	assert.equal(strip.style.pointerEvents, "none");
	// 12% alpha: WebKit reads the declared colour (alpha >= 0.1), while the band stays nearly invisible.
	assert.equal(strip.style.backgroundColor, "rgb(19 27 46 / 0.12)");
	// A second switch reuses the same strip and only repaints it.
	tint.syncSafariChromeTint("#f6f5f2", { doc: env.doc, win: env.win, nudge: false });
	assert.equal(env.appended.length, 1);
	assert.equal(strip.style.backgroundColor, "rgb(246 245 242 / 0.12)");
	assert.deepEqual(env.calls, []);
});

test("a runtime switch nudges Safari to re-read the bar with a same-URL replaceState round trip", () => {
	const env = fakeEnv();
	tint.syncSafariChromeTint("#131b2e", { doc: env.doc, win: env.win, nudge: true });
	assert.equal(env.calls.length, 2);
	assert.notEqual(env.calls[0][1], "https://app.example.com/#preguntas");
	// It ends exactly where it started: same URL and same history state, so nothing visible changes.
	assert.deepEqual(env.calls[1], [{ keep: 1 }, "https://app.example.com/#preguntas"]);
});

test("installed web apps are left untouched", () => {
	const env = fakeEnv({ standalone: true });
	tint.syncSafariChromeTint("#131b2e", { doc: env.doc, win: env.win, nudge: true });
	assert.equal(env.appended.length, 0);
	assert.deepEqual(env.calls, []);
});

test("the theme hook tints on load without a nudge and re-tints with a nudge on every runtime change", async () => {
	const source = await readFile(new URL("../src/client/theme/useTheme.ts", import.meta.url), "utf8");
	assert.match(source, /syncSafariChromeTint\(THEME_COLORS\[currentSnapshot\.resolvedTheme\], \{ nudge: false \}\)/);
	assert.match(source, /syncSafariChromeTint\(THEME_COLORS\[resolvedTheme\], \{ nudge: true \}\)/);
});

test("the tint is re-applied once the theme transition settles, not only inside its snapshot", async () => {
	// Inside a view transition Safari samples the old snapshot, so a tint written only in the update
	// callback stayed latched until the next navigation. Every path of the switch must report settling.
	const effect = await readFile(new URL("../src/client/theme/dollarRainEffect.ts", import.meta.url), "utf8");
	assert.match(effect, /export function switchThemeWithDollarRain\(update: \(\) => void, onSettled\?: \(\) => void\)/);
	assert.match(effect, /transition\.finished\.then\(settle, settle\)/, "after the rain (or a skipped one)");
	assert.match(effect, /instantWithCrossfade\(update, onSettled\)/, "after the crossfade fallback");
	assert.match(effect, /run\.cleanup\(\);\s*update\(\);\s*onSettled\?\.\(\);/, "when the transition cannot start");
	const hook = await readFile(new URL("../src/client/theme/useTheme.ts", import.meta.url), "utf8");
	assert.match(hook, /switchThemeWithDollarRain\(\(\) => setThemePreference\(next\), resyncChromeTint\)/);
	assert.match(hook, /function resyncChromeTint\(\): void \{\s*syncSafariChromeTint\(THEME_COLORS\[currentSnapshot\.resolvedTheme\], \{ nudge: true \}\);/);
});
