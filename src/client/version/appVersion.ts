/** Static build manifest emitted by Vite and compared against `__APP_VERSION__`. */
export const APP_VERSION_ENDPOINT = "/version.json";
export const VERSION_CHECK_INTERVAL_MS = 5 * 60 * 1000;
export const VERSION_CHECK_MIN_GAP_MS = 30 * 1000;
export const PRELOAD_RELOAD_STORAGE_KEY = "orderexpenses:preload-reload-at";
export const PRELOAD_RELOAD_COOLDOWN_MS = 30 * 1000;

interface VersionResponseLike {
	ok: boolean;
	json(): Promise<unknown>;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<VersionResponseLike>;

interface StorageLike {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
}

interface EventLike {
	preventDefault(): void;
}

type Listener = (event?: EventLike) => void;

export function getCurrentAppVersion(): string {
	return typeof __APP_VERSION__ === "string" ? __APP_VERSION__.trim() : "";
}

export function isEmbeddedFrame(): boolean {
	if (typeof window === "undefined") return false;
	try {
		return window.self !== window.top;
	} catch {
		return true;
	}
}

export function parseRemoteVersion(payload: unknown): string | null {
	if (!payload || typeof payload !== "object") return null;
	const raw = (payload as { version?: unknown }).version;
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	return trimmed.length > 0 ? trimmed : null;
}

export async function fetchRemoteAppVersion(
	fetchImpl: FetchLike = fetch,
	endpoint: string = APP_VERSION_ENDPOINT,
): Promise<string | null> {
	try {
		const response = await fetchImpl(endpoint, {
			cache: "no-store",
			headers: { accept: "application/json" },
		});
		if (!response.ok) return null;
		const data = await response.json();
		return parseRemoteVersion(data);
	} catch {
		return null;
	}
}

export interface AppVersionWatcherOptions {
	currentVersion?: string;
	onUpdateAvailable: (remoteVersion: string) => void;
	fetchImpl?: FetchLike;
	endpoint?: string;
	intervalMs?: number;
	minGapMs?: number;
	now?: () => number;
	getVisibilityState?: () => DocumentVisibilityState | string;
	addDocumentListener?: (type: string, listener: Listener) => void;
	removeDocumentListener?: (type: string, listener: Listener) => void;
	addWindowListener?: (type: string, listener: Listener) => void;
	removeWindowListener?: (type: string, listener: Listener) => void;
	setIntervalFn?: (handler: () => void, ms: number) => ReturnType<typeof setInterval> | number;
	clearIntervalFn?: (id: ReturnType<typeof setInterval> | number) => void;
}

export interface AppVersionWatcher {
	start(): void;
	check(force?: boolean): Promise<boolean>;
	dispose(): void;
}

export function createAppVersionWatcher(options: AppVersionWatcherOptions): AppVersionWatcher {
	const currentVersion = (options.currentVersion ?? getCurrentAppVersion()).trim();
	const fetchImpl = options.fetchImpl ?? fetch;
	const endpoint = options.endpoint ?? APP_VERSION_ENDPOINT;
	const intervalMs = options.intervalMs ?? VERSION_CHECK_INTERVAL_MS;
	const minGapMs = options.minGapMs ?? VERSION_CHECK_MIN_GAP_MS;
	const now = options.now ?? (() => Date.now());
	const getVisibilityState =
		options.getVisibilityState ??
		(() => (typeof document === "undefined" ? "visible" : document.visibilityState));
	const addDocumentListener =
		options.addDocumentListener ??
		((type, listener) => {
			if (typeof document !== "undefined") document.addEventListener(type, listener as EventListener);
		});
	const removeDocumentListener =
		options.removeDocumentListener ??
		((type, listener) => {
			if (typeof document !== "undefined") {
				document.removeEventListener(type, listener as EventListener);
			}
		});
	const addWindowListener =
		options.addWindowListener ??
		((type, listener) => {
			if (typeof window !== "undefined") window.addEventListener(type, listener as EventListener);
		});
	const removeWindowListener =
		options.removeWindowListener ??
		((type, listener) => {
			if (typeof window !== "undefined") window.removeEventListener(type, listener as EventListener);
		});
	const setIntervalFn = options.setIntervalFn ?? ((fn, ms) => globalThis.setInterval(fn, ms));
	const clearIntervalFn =
		options.clearIntervalFn ?? ((id) => globalThis.clearInterval(id as ReturnType<typeof setInterval>));

	let disposed = false;
	let inFlight = false;
	let lastCheckedAt: number | null = null;
	let notifiedVersion: string | null = null;
	let timerId: ReturnType<typeof setInterval> | number | null = null;

	async function check(force = false): Promise<boolean> {
		if (disposed || !currentVersion || inFlight) return false;
		const timestamp = now();
		if (!force && lastCheckedAt !== null && timestamp - lastCheckedAt < minGapMs) {
			return false;
		}
		inFlight = true;
		lastCheckedAt = timestamp;
		try {
			const remoteVersion = await fetchRemoteAppVersion(fetchImpl, endpoint);
			if (disposed || !remoteVersion) return false;
			if (remoteVersion !== currentVersion && remoteVersion !== notifiedVersion) {
				notifiedVersion = remoteVersion;
				options.onUpdateAvailable(remoteVersion);
				return true;
			}
			return false;
		} finally {
			inFlight = false;
		}
	}

	const onVisibilityChange: Listener = () => {
		if (getVisibilityState() === "visible") {
			void check(false);
		}
	};

	const onOnline: Listener = () => {
		if (getVisibilityState() !== "hidden") {
			void check(false);
		}
	};

	const onInterval = () => {
		if (getVisibilityState() !== "hidden") {
			void check(false);
		}
	};

	return {
		start() {
			if (disposed || !currentVersion) return;
			addDocumentListener("visibilitychange", onVisibilityChange);
			addWindowListener("online", onOnline);
			if (intervalMs > 0) {
				timerId = setIntervalFn(onInterval, intervalMs);
			}
			void check(true);
		},
		check,
		dispose() {
			if (disposed) return;
			disposed = true;
			removeDocumentListener("visibilitychange", onVisibilityChange);
			removeWindowListener("online", onOnline);
			if (timerId !== null) {
				clearIntervalFn(timerId);
				timerId = null;
			}
		},
	};
}

export interface PreloadErrorRecoveryOptions {
	cooldownMs?: number;
	now?: () => number;
	reload?: () => void;
	storage?: StorageLike | null;
	addWindowListener?: (type: string, listener: Listener) => void;
	removeWindowListener?: (type: string, listener: Listener) => void;
}

function readLastReloadTimestamp(storage: StorageLike | null): number | null {
	if (!storage) return null;
	try {
		const raw = storage.getItem(PRELOAD_RELOAD_STORAGE_KEY);
		if (!raw) return null;
		const parsed = Number(raw);
		return Number.isFinite(parsed) ? parsed : null;
	} catch {
		return null;
	}
}

function writeLastReloadTimestamp(storage: StorageLike | null, timestamp: number): void {
	if (!storage) return;
	try {
		storage.setItem(PRELOAD_RELOAD_STORAGE_KEY, String(timestamp));
	} catch {
		// Private browsing or blocked storage still allows a single recovery attempt.
	}
}

export function installPreloadErrorRecovery(options: PreloadErrorRecoveryOptions = {}): () => void {
	const cooldownMs = options.cooldownMs ?? PRELOAD_RELOAD_COOLDOWN_MS;
	const now = options.now ?? (() => Date.now());
	const reload =
		options.reload ??
		(() => {
			if (typeof window !== "undefined") window.location.reload();
		});
	const storage =
		options.storage !== undefined
			? options.storage
			: typeof window !== "undefined"
				? (() => {
						try {
							return window.sessionStorage;
						} catch {
							return null;
						}
					})()
				: null;
	const addWindowListener =
		options.addWindowListener ??
		((type, listener) => {
			if (typeof window !== "undefined") window.addEventListener(type, listener as EventListener);
		});
	const removeWindowListener =
		options.removeWindowListener ??
		((type, listener) => {
			if (typeof window !== "undefined") window.removeEventListener(type, listener as EventListener);
		});

	let lastReloadInMemory: number | null = null;

	const onPreloadError: Listener = (event) => {
		const currentTime = now();
		const lastReloadAt = readLastReloadTimestamp(storage) ?? lastReloadInMemory;
		if (lastReloadAt !== null && currentTime - lastReloadAt < cooldownMs) {
			return;
		}
		event?.preventDefault();
		lastReloadInMemory = currentTime;
		writeLastReloadTimestamp(storage, currentTime);
		reload();
	};

	addWindowListener("vite:preloadError", onPreloadError);
	return () => {
		removeWindowListener("vite:preloadError", onPreloadError);
	};
}
