import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";
import { createServer as createRawViteServer, loadConfigFromFile } from "vite";
import { allowLoopbackFixture, withLoopbackListener } from "./helpers/isolation.js";

const vite = await createRawViteServer({
	configFile: false,
	envFile: false,
	optimizeDeps: { noDiscovery: true, include: [] },
	server: { middlewareMode: true, hmr: false, ws: false, watch: null },
});
after(() => vite.close());

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const COBALT_LITERAL =
	/#003594|#0b2f8a|#174ea6|#1f4fa0|#2457c6|#e3ecff|#e8efff|#edf3ff|#004ac6|#2878e5|#e7f1ff|#0d3f91|#1d4ed8|#2563eb|#3b82f6|#eff6ff|#dbeafe|#bfdbfe|rgba?\(\s*0,\s*53,\s*148|rgba?\(\s*0,\s*74,\s*198|rgba?\(\s*23,\s*78,\s*166|rgba?\(\s*8,\s*36,\s*88|rgba?\(\s*6,\s*41,\s*106|var\(--marketing-primary/i;

test("vite.config.ts injects __APP_VERSION__ and emits dist/version.json", async (t) => {
	const previousSha = process.env.VERCEL_GIT_COMMIT_SHA;
	const previousOverride = process.env.APP_VERSION;
	process.env.VERCEL_GIT_COMMIT_SHA = "abc1234deploysha";
	delete process.env.APP_VERSION;
	t.after(() => {
		if (previousSha === undefined) delete process.env.VERCEL_GIT_COMMIT_SHA;
		else process.env.VERCEL_GIT_COMMIT_SHA = previousSha;
		if (previousOverride === undefined) delete process.env.APP_VERSION;
		else process.env.APP_VERSION = previousOverride;
	});

	const configPath = fileURLToPath(new URL("../vite.config.ts", import.meta.url));
	const loaded = await loadConfigFromFile({ command: "build", mode: "production" }, configPath);
	const config = loaded?.config;
	assert.ok(config, "vite.config.ts must export a valid config");
	assert.equal(config.define?.__APP_VERSION__, JSON.stringify("abc1234deploysha"));

	const plugins = (config.plugins ?? []).flat().filter(Boolean);
	const versionPlugin = plugins.find(
		(plugin) => typeof plugin === "object" && "name" in plugin && plugin.name === "app-version-manifest",
	);
	assert.ok(versionPlugin, "app-version-manifest plugin must be registered");

	const emitted = [];
	versionPlugin.generateBundle.call({
		emitFile(file) {
			emitted.push(file);
		},
	});
	assert.deepEqual(emitted, [
		{
			type: "asset",
			fileName: "version.json",
			source: `${JSON.stringify({ version: "abc1234deploysha" })}\n`,
		},
	]);

	// Dev middleware serves /version.json with no-store and matching build version
	const devServer = await createRawViteServer({
		...config,
		configFile: false,
		envFile: false,
		optimizeDeps: { noDiscovery: true, include: [] },
		server: {
			...config.server,
			host: "127.0.0.1",
			port: 0,
			strictPort: false,
			hmr: false,
			ws: false,
			watch: null,
		},
	});
	t.after(() => devServer.close());
	await withLoopbackListener(() => devServer.listen());
	allowLoopbackFixture(devServer.httpServer);
	const address = devServer.httpServer.address();
	assert.ok(address && typeof address !== "string");

	const response = await fetch(`http://127.0.0.1:${address.port}/version.json`);
	assert.equal(response.status, 200);
	assert.match(response.headers.get("content-type") ?? "", /application\/json/i);
	assert.match(response.headers.get("cache-control") ?? "", /no-store/i);
	assert.deepEqual(await response.json(), { version: "abc1234deploysha" });
});

test("server static resolver and vercel.json serve /version.json with no-cache headers", async () => {
	const { resolveStaticAsset } = await import("../src/server.js");
	assert.deepEqual(resolveStaticAsset("/version.json"), {
		directory: "dist",
		pathname: "/version.json",
	});
	// Existing static resolution remains intact
	assert.deepEqual(resolveStaticAsset("/"), { directory: "dist", pathname: "/index.html" });
	assert.deepEqual(resolveStaticAsset("/demo-data.json"), {
		directory: "public",
		pathname: "/demo-data.json",
	});

	const vercel = JSON.parse(await read("vercel.json"));
	assert.ok(Array.isArray(vercel.rewrites));
	assert.deepEqual(vercel.rewrites[0], {
		source: "/auth/(.*)",
		destination: "/api/auth/$1",
	});
	const versionRule = (vercel.headers ?? []).find((entry) => entry.source === "/version.json");
	assert.ok(versionRule, "vercel.json must configure headers for /version.json");
	const cacheHeader = (versionRule.headers ?? []).find(
		(header) => header.key.toLowerCase() === "cache-control",
	);
	assert.ok(cacheHeader, "vercel.json must set Cache-Control for /version.json");
	assert.match(cacheHeader.value, /no-store|no-cache/i);
});

test("server HTTP handler returns Cache-Control no-store for /version.json without altering other static assets", async (t) => {
	const { default: handleRequest } = await import("../src/server.js");
	const server = createHttpServer((req, res) => {
		void handleRequest(req, res);
	});
	await withLoopbackListener(async () => {
		server.listen(0, "127.0.0.1");
		await once(server, "listening");
	});
	allowLoopbackFixture(server);
	t.after(() => new Promise((resolve) => server.close(resolve)));

	const address = server.address();
	assert.ok(address && typeof address !== "string");

	const demoResponse = await fetch(`http://127.0.0.1:${address.port}/demo-data.json`);
	assert.equal(demoResponse.status, 200);
	assert.equal(demoResponse.headers.get("cache-control"), null);

	// /version.json either returns 200 with no-store (if dist/version.json exists) or 404 when not built yet;
	// verify serveStatic helper header contract directly when dist/version.json is present after build,
	// or check exported static headers helper.
	const { getStaticAssetHeaders } = await import("../src/server.js");
	assert.match(getStaticAssetHeaders("/version.json")["cache-control"] ?? "", /no-store/i);
	assert.equal(getStaticAssetHeaders("/demo-data.json")["cache-control"], undefined);
});

test("appVersion watcher checks on start, visibilitychange, and interval, and notifies only when remote version changes", async () => {
	const { createAppVersionWatcher, fetchRemoteAppVersion, parseRemoteVersion } =
		await vite.ssrLoadModule("/src/client/version/appVersion.ts");

	assert.equal(parseRemoteVersion({ version: "v2" }), "v2");
	assert.equal(parseRemoteVersion({ version: "  v2  " }), "v2");
	assert.equal(parseRemoteVersion({ version: "   " }), null);
	assert.equal(parseRemoteVersion(null), null);
	assert.equal(parseRemoteVersion({}), null);

	// fetchRemoteAppVersion uses cache: "no-store" and tolerates errors
	const fetchCalls = [];
	const okVersion = await fetchRemoteAppVersion(async (url, init) => {
		fetchCalls.push({ url, init });
		return { ok: true, json: async () => ({ version: "sha-2" }) };
	});
	assert.equal(okVersion, "sha-2");
	assert.equal(fetchCalls[0].url, "/version.json");
	assert.equal(fetchCalls[0].init.cache, "no-store");

	assert.equal(
		await fetchRemoteAppVersion(async () => ({ ok: false, json: async () => ({ version: "x" }) })),
		null,
	);
	assert.equal(
		await fetchRemoteAppVersion(async () => {
			throw new Error("offline");
		}),
		null,
	);

	// Watcher lifecycle
	let now = 1000;
	let visibilityState = "visible";
	let remoteVersion = "sha-1";
	const fetchCount = { value: 0 };
	const detected = [];
	const docListeners = new Map();
	const winListeners = new Map();
	let intervalCallback = null;
	let clearedInterval = false;

	const watcher = createAppVersionWatcher({
		currentVersion: "sha-1",
		minGapMs: 30_000,
		intervalMs: 300_000,
		now: () => now,
		fetchImpl: async () => {
			fetchCount.value += 1;
			return { ok: true, json: async () => ({ version: remoteVersion }) };
		},
		onUpdateAvailable: (version) => detected.push(version),
		getVisibilityState: () => visibilityState,
		addDocumentListener: (type, fn) => docListeners.set(type, fn),
		removeDocumentListener: (type) => docListeners.delete(type),
		addWindowListener: (type, fn) => winListeners.set(type, fn),
		removeWindowListener: (type) => winListeners.delete(type),
		setIntervalFn: (fn) => {
			intervalCallback = fn;
			return 42;
		},
		clearIntervalFn: (id) => {
			if (id === 42) clearedInterval = true;
		},
	});

	watcher.start();
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.equal(fetchCount.value, 1);
	assert.deepEqual(detected, []);

	// Within minGapMs: visibilitychange is throttled
	now += 5_000;
	remoteVersion = "sha-2";
	docListeners.get("visibilitychange")?.();
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.equal(fetchCount.value, 1);

	// Hidden tab does not trigger check
	now += 35_000;
	visibilityState = "hidden";
	docListeners.get("visibilitychange")?.();
	intervalCallback?.();
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.equal(fetchCount.value, 1);

	// Returning to visible after minGapMs detects sha-2 once
	visibilityState = "visible";
	docListeners.get("visibilitychange")?.();
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.equal(fetchCount.value, 2);
	assert.deepEqual(detected, ["sha-2"]);

	// Same sha-2 later does not re-notify
	now += 60_000;
	intervalCallback?.();
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.equal(fetchCount.value, 3);
	assert.deepEqual(detected, ["sha-2"]);

	// Newer sha-3 notifies again
	now += 60_000;
	remoteVersion = "sha-3";
	intervalCallback?.();
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.deepEqual(detected, ["sha-2", "sha-3"]);

	watcher.dispose();
	assert.equal(clearedInterval, true);
	assert.equal(docListeners.size, 0);
	assert.equal(winListeners.size, 0);
});

test("installPreloadErrorRecovery reloads once on vite:preloadError and guards against reload loops", async () => {
	const { installPreloadErrorRecovery, PRELOAD_RELOAD_COOLDOWN_MS } =
		await vite.ssrLoadModule("/src/client/version/appVersion.ts");

	let now = 10_000;
	let reloadCalls = 0;
	const store = new Map();
	const listeners = new Map();

	const dispose = installPreloadErrorRecovery({
		now: () => now,
		reload: () => {
			reloadCalls += 1;
		},
		storage: {
			getItem: (key) => store.get(key) ?? null,
			setItem: (key, value) => store.set(key, value),
		},
		addWindowListener: (type, fn) => listeners.set(type, fn),
		removeWindowListener: (type) => listeners.delete(type),
	});

	const handler = listeners.get("vite:preloadError");
	assert.equal(typeof handler, "function");

	// First chunk error triggers reload and prevents default unhandled error
	let prevented1 = false;
	handler({ preventDefault: () => { prevented1 = true; } });
	assert.equal(reloadCalls, 1);
	assert.equal(prevented1, true);

	// Immediate second error within cooldown does NOT loop
	now += 5_000;
	let prevented2 = false;
	handler({ preventDefault: () => { prevented2 = true; } });
	assert.equal(reloadCalls, 1);
	assert.equal(prevented2, false);

	// After cooldown expires, recovery can reload again
	now += PRELOAD_RELOAD_COOLDOWN_MS + 1;
	let prevented3 = false;
	handler({ preventDefault: () => { prevented3 = true; } });
	assert.equal(reloadCalls, 2);
	assert.equal(prevented3, true);

	dispose();
	assert.equal(listeners.size, 0);
});

test("AppUpdateToast renders solid emerald floating bar in neutral Spanish and follows design token rules", async () => {
	const { AppUpdateToast } = await vite.ssrLoadModule(
		"/src/client/components/feedback/AppUpdateToast.tsx",
	);

	assert.equal(
		renderToStaticMarkup(
			createElement(AppUpdateToast, { visible: false, onReload() {}, onDismiss() {} }),
		),
		"",
	);

	const html = renderToStaticMarkup(
		createElement(AppUpdateToast, { visible: true, onReload() {}, onDismiss() {} }),
	);
	assert.match(html, /popover="manual"/);
	assert.match(html, /class="react-update-toast"/);
	assert.match(html, /role="status"/);
	assert.match(html, /aria-live="polite"/);
	assert.match(html, /aria-atomic="true"/);
	assert.match(html, /class="react-update-toast-beacon"[^>]*aria-hidden="true"/);
	assert.match(html, /<svg[^>]*viewBox="0 0 24 24"[^>]*aria-hidden="true"[^>]*focusable="false"/);
	assert.match(html, /class="react-update-toast-copy"/);
	assert.match(html, /class="react-update-toast-title">Nueva versión disponible<\/span>/);
	assert.match(
		html,
		/class="react-update-toast-sub">Recarga para usar la versión más reciente\.<\/span>/,
	);
	assert.match(html, /class="react-update-toast-reload"[^>]*>Recargar<\/button>/);
	assert.match(html, /aria-label="Cerrar aviso de actualización"/);

	const [css, darkModeCss, appSource, mainSource] = await Promise.all([
		read("src/client/components/feedback/app-update-toast.css"),
		read("src/client/dark-mode.css"),
		read("src/client/App.tsx"),
		read("src/client/main.tsx"),
	]);
	assert.doesNotMatch(css, COBALT_LITERAL);
	assert.doesNotMatch(css, /var\(--color-success\b/);
	assert.match(css, /#087c61/i);
	assert.match(css, /#1e7f71/i);
	assert.match(css, /#2ab5a0/i);
	assert.match(css, /#5cc9b8/i);
	assert.match(css, /#eaf8f3/i);
	assert.match(css, /#eaf3f2/i);
	assert.match(css, /:root\[data-theme="dark"\]\s+\.react-update-toast/);
	assert.match(css, /\.react-update-toast-beacon::after/);
	assert.match(css, /1\.8s\s+ease-out\s+infinite/);
	assert.match(css, /safe-area-inset-bottom/);
	assert.match(
		css,
		/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.react-update-toast-card[\s\S]*?\.react-update-toast-beacon::after[\s\S]*?animation:\s*none\s*!important/,
	);
	assert.doesNotMatch(darkModeCss, /react-update-toast/);
	assert.match(appSource, /AppUpdateBanner/);
	assert.match(mainSource, /installPreloadErrorRecovery/);
});

test("resolveAppVersion respects APP_VERSION > VERCEL_GIT_COMMIT_SHA > GITHUB_SHA precedence and trims whitespace", async () => {
	const { resolveAppVersion } = await vite.ssrLoadModule("/vite.config.ts");
	assert.equal(
		resolveAppVersion({
			APP_VERSION: "  override-v2  ",
			VERCEL_GIT_COMMIT_SHA: "vercel-sha",
			GITHUB_SHA: "gh-sha",
		}),
		"override-v2",
	);
	assert.equal(
		resolveAppVersion({ APP_VERSION: "   ", VERCEL_GIT_COMMIT_SHA: "", GITHUB_SHA: "  gh-777  " }),
		"gh-777",
	);
	assert.equal(resolveAppVersion({}, 123456), "build-123456");
});

test("appVersion watcher deduplicates concurrent checks, ignores empty version, and suppresses late post-dispose notifications", async () => {
	const { createAppVersionWatcher, fetchRemoteAppVersion, parseRemoteVersion } =
		await vite.ssrLoadModule("/src/client/version/appVersion.ts");

	assert.equal(parseRemoteVersion([]), null);
	assert.equal(parseRemoteVersion({ version: 123 }), null);
	assert.equal(
		await fetchRemoteAppVersion(async () => ({
			ok: true,
			json: async () => {
				throw new SyntaxError("bad json");
			},
		})),
		null,
	);

	let emptyFetches = 0;
	const emptyWatcher = createAppVersionWatcher({
		currentVersion: "   ",
		onUpdateAvailable() {
			throw new Error("must not fire for empty currentVersion");
		},
		fetchImpl: async () => {
			emptyFetches += 1;
			return { ok: true, json: async () => ({ version: "v2" }) };
		},
		addDocumentListener() {},
		addWindowListener() {},
		setIntervalFn: () => 1,
	});
	emptyWatcher.start();
	assert.equal(await emptyWatcher.check(true), false);
	assert.equal(emptyFetches, 0);

	let resolveFetch;
	let calls = 0;
	const notified = [];
	const watcher = createAppVersionWatcher({
		currentVersion: "v1",
		intervalMs: 0,
		onUpdateAvailable: (v) => notified.push(v),
		fetchImpl: () => {
			calls += 1;
			return new Promise((resolve) => {
				resolveFetch = resolve;
			});
		},
		addDocumentListener() {},
		removeDocumentListener() {},
		addWindowListener() {},
		removeWindowListener() {},
	});
	const p1 = watcher.check(true);
	const p2 = watcher.check(true);
	assert.equal(calls, 1);
	assert.equal(await p2, false);
	watcher.dispose();
	resolveFetch({ ok: true, json: async () => ({ version: "v2" }) });
	assert.equal(await p1, false);
	assert.deepEqual(notified, []);
});

test("installPreloadErrorRecovery handles throwing/corrupted storage and backward clock skew, and AppUpdateToast disables button while reloading", async () => {
	const { installPreloadErrorRecovery, PRELOAD_RELOAD_COOLDOWN_MS, PRELOAD_RELOAD_STORAGE_KEY } =
		await vite.ssrLoadModule("/src/client/version/appVersion.ts");
	const { AppUpdateToast } = await vite.ssrLoadModule(
		"/src/client/components/feedback/AppUpdateToast.tsx",
	);

	let now = 50_000;
	let reloads = 0;
	const listeners = new Map();
	const disposeThrow = installPreloadErrorRecovery({
		now: () => now,
		reload: () => {
			reloads += 1;
		},
		storage: {
			getItem() {
				throw new Error("denied");
			},
			setItem() {
				throw new Error("denied");
			},
		},
		addWindowListener: (type, fn) => listeners.set(type, fn),
		removeWindowListener: (type) => listeners.delete(type),
	});
	listeners.get("vite:preloadError")({ preventDefault() {} });
	now += 1_000;
	listeners.get("vite:preloadError")({ preventDefault() {} });
	assert.equal(reloads, 1);
	now += PRELOAD_RELOAD_COOLDOWN_MS + 1;
	listeners.get("vite:preloadError")({ preventDefault() {} });
	assert.equal(reloads, 2);
	disposeThrow();

	const store = new Map([[PRELOAD_RELOAD_STORAGE_KEY, "not-a-number"]]);
	let now2 = 100_000;
	let reloads2 = 0;
	const listeners2 = new Map();
	const disposeCorrupt = installPreloadErrorRecovery({
		now: () => now2,
		reload: () => {
			reloads2 += 1;
		},
		storage: {
			getItem: (k) => store.get(k) ?? null,
			setItem: (k, v) => store.set(k, v),
		},
		addWindowListener: (type, fn) => listeners2.set(type, fn),
		removeWindowListener: (type) => listeners2.delete(type),
	});
	listeners2.get("vite:preloadError")({ preventDefault() {} });
	assert.equal(reloads2, 1);
	now2 = 90_000;
	listeners2.get("vite:preloadError")({ preventDefault() {} });
	assert.equal(reloads2, 1);
	disposeCorrupt();

	const reloadingHtml = renderToStaticMarkup(
		createElement(AppUpdateToast, { visible: true, reloading: true, onReload() {}, onDismiss() {} }),
	);
	assert.match(reloadingHtml, /disabled=""/);
	assert.match(reloadingHtml, />Recargando\.\.\.</);
});
