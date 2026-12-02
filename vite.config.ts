import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const backendTarget = "http://127.0.0.1:3000";

export function resolveAppVersion(
	env: Record<string, string | undefined> = process.env,
	fallbackNow: number = Date.now(),
): string {
	const candidates = [env.APP_VERSION, env.VERCEL_GIT_COMMIT_SHA, env.GITHUB_SHA];
	for (const candidate of candidates) {
		const trimmed = candidate?.trim();
		if (trimmed) return trimmed;
	}
	return `build-${fallbackNow}`;
}

export function appVersionPlugin(version: string): Plugin {
	const payload = `${JSON.stringify({ version })}\n`;
	const isVersionRequest = (url?: string) => {
		if (!url) return false;
		return url === "/version.json" || url.startsWith("/version.json?");
	};
	return {
		name: "app-version-manifest",
		generateBundle() {
			this.emitFile({
				type: "asset",
				fileName: "version.json",
				source: payload,
			});
		},
		configureServer(server) {
			server.middlewares.use((request, response, next) => {
				if (!isVersionRequest(request.url)) return next();
				response.statusCode = 200;
				response.setHeader("Content-Type", "application/json; charset=utf-8");
				response.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
				response.end(payload);
			});
		},
		configurePreviewServer(server) {
			server.middlewares.use((request, response, next) => {
				if (isVersionRequest(request.url)) {
					response.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
				}
				next();
			});
		},
	};
}

function backendProxy() {
	return {
		target: backendTarget,
		changeOrigin: true,
		headers: { origin: backendTarget },
	};
}

function demoAppProxy(requestUrl?: string) {
	const url = new URL(requestUrl ?? "/app", backendTarget);
	if (url.pathname === "/app/demo" || url.pathname === "/app/demo/") return "/app";
	if (url.searchParams.has("demo")) return undefined;
	return url.pathname === "/app" || url.pathname === "/app/" ? "/app" : undefined;
}

export default defineConfig(() => {
	const appVersion = resolveAppVersion(process.env);
	return {
		define: {
			__APP_VERSION__: JSON.stringify(appVersion),
		},
		plugins: [react(), appVersionPlugin(appVersion)],
		server: {
			proxy: {
				"/api": backendProxy(),
				"/auth": backendProxy(),
				"^/app(?:/|\\?|$)": {
					...backendProxy(),
					bypass: (request) => demoAppProxy(request.url),
				},
				"/legacy-app": backendProxy(),
			},
		},
	};
});
