import { useEffect, useSyncExternalStore } from "react";
import {
	THEME_COLORS,
	THEME_STORAGE_KEY,
	applyThemeToDocument,
	getNextTheme,
	readStoredThemePreference,
	resolveTheme,
	writeStoredThemePreference,
	type ResolvedTheme,
	type ThemePreference,
} from "./theme";
import { prepareDollarRain, switchThemeWithDollarRain } from "./dollarRainEffect";
import { syncSafariChromeTint } from "./safariChromeTint";

interface ThemeSnapshot {
	preference: ThemePreference;
	resolvedTheme: ResolvedTheme;
}

const DARK_MEDIA_QUERY = "(prefers-color-scheme: dark)";
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

let initialized = false;
let currentSnapshot: ThemeSnapshot = {
	preference: "system",
	resolvedTheme: "light",
};
const listeners = new Set<() => void>();

function getSystemPrefersDark(): boolean {
	if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
		return false;
	}
	return window.matchMedia(DARK_MEDIA_QUERY).matches;
}

function prefersReducedMotion(): boolean {
	if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
		return false;
	}
	return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

function emit(): void {
	for (const listener of listeners) {
		listener();
	}
}

function updateSnapshot(preference: ThemePreference, systemPrefersDark: boolean): void {
	const resolvedTheme = resolveTheme(preference, systemPrefersDark);
	if (
		currentSnapshot.preference === preference &&
		currentSnapshot.resolvedTheme === resolvedTheme
	) {
		applyThemeToDocument(resolvedTheme, preference);
		return;
	}
	currentSnapshot = { preference, resolvedTheme };
	applyThemeToDocument(resolvedTheme, preference);
	// Safari 26 latches its top-bar tint; repaint the strip and nudge a re-read on every runtime change.
	syncSafariChromeTint(THEME_COLORS[resolvedTheme], { nudge: true });
	emit();
}

function ensureInitialized(): void {
	if (initialized || typeof window === "undefined") return;
	initialized = true;
	prepareDollarRain();

	const preference = readStoredThemePreference();
	const systemPrefersDark = getSystemPrefersDark();
	currentSnapshot = {
		preference,
		resolvedTheme: resolveTheme(preference, systemPrefersDark),
	};
	applyThemeToDocument(currentSnapshot.resolvedTheme, currentSnapshot.preference);
	syncSafariChromeTint(THEME_COLORS[currentSnapshot.resolvedTheme], { nudge: false });

	if (typeof window.matchMedia === "function") {
		const mediaQuery = window.matchMedia(DARK_MEDIA_QUERY);
		const onMediaChange = (event: MediaQueryListEvent) => {
			if (currentSnapshot.preference === "system") {
				updateSnapshot("system", event.matches);
			}
		};
		if (typeof mediaQuery.addEventListener === "function") {
			mediaQuery.addEventListener("change", onMediaChange);
		}
	}

	window.addEventListener("storage", (event) => {
		if (event.key !== THEME_STORAGE_KEY && event.key !== null) return;
		const nextPreference = readStoredThemePreference();
		updateSnapshot(nextPreference, getSystemPrefersDark());
	});
}

function subscribe(listener: () => void): () => void {
	ensureInitialized();
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

function getSnapshot(): ThemeSnapshot {
	ensureInitialized();
	return currentSnapshot;
}

function getServerSnapshot(): ThemeSnapshot {
	return { preference: "system", resolvedTheme: "light" };
}

export function setThemePreference(preference: ThemePreference): void {
	ensureInitialized();
	writeStoredThemePreference(preference);
	updateSnapshot(preference, getSystemPrefersDark());
}

/**
 * Toggles light/dark with a rain of big "$" signs: each one is a window onto the incoming theme, they
 * pile up and swell until the new theme fills the screen (about 0.9 s). With reduced motion the switch
 * is instant; without View Transitions it is instant plus a CSS crossfade.
 */
export function toggleThemeMode(): void {
	ensureInitialized();
	const next = getNextTheme(currentSnapshot.resolvedTheme);
	if (typeof window === "undefined" || typeof document === "undefined" || prefersReducedMotion()) {
		setThemePreference(next);
		return;
	}
	switchThemeWithDollarRain(() => setThemePreference(next), resyncChromeTint);
}

/** Inside the view transition Safari samples the old snapshot; tint again once the new theme is on screen. */
function resyncChromeTint(): void {
	syncSafariChromeTint(THEME_COLORS[currentSnapshot.resolvedTheme], { nudge: true });
}

export function useTheme() {
	const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

	useEffect(() => {
		applyThemeToDocument(snapshot.resolvedTheme, snapshot.preference);
	}, [snapshot.resolvedTheme, snapshot.preference]);

	return {
		preference: snapshot.preference,
		resolvedTheme: snapshot.resolvedTheme,
		setPreference: setThemePreference,
		toggleTheme: toggleThemeMode,
	};
}
