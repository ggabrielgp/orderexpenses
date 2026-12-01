/**
 * Keeps the browser's top bar in step with a runtime theme switch.
 *
 * Safari 26 (iOS, iPadOS, macOS) ignores <meta name="theme-color"> and tints its bars from the page: the
 * background of a fixed or sticky element at the top edge, otherwise the page background. It latches the
 * colour it first read, so switching theme without a reload left the status bar in the old theme. Two
 * measures re-tint it: a thin fixed strip whose declared background follows the theme (WebKit re-reads an
 * ordinary fixed candidate when it repaints), and a same-URL replaceState round trip that nudges a re-read.
 *
 * Every browser tab gets it: iOS Chrome and Firefox share WebKit, and elsewhere the 12% strip over a page of
 * the same colour is invisible while theme-color (kept by applyThemeToDocument) drives Android. Installed
 * web apps are skipped; their status bar follows apple-mobile-web-app-status-bar-style.
 */

const STRIP_ID = "safari-chrome-tint";
const STRIP_ALPHA = 0.12;

interface TintElement {
	id: string;
	style: Record<string, string>;
	setAttribute(name: string, value: string): void;
}

interface TintDocument {
	body: { appendChild(node: TintElement): unknown } | null;
	getElementById(id: string): TintElement | null;
	createElement(tag: string): TintElement;
}

interface TintWindow {
	navigator: { userAgent: string; standalone?: boolean };
	matchMedia?: (query: string) => { matches: boolean };
	location: { href: string };
	history: { state: unknown; replaceState(state: unknown, title: string, url: string): void };
}

export interface SyncChromeTintOptions {
	/** Re-read nudge: on for runtime switches, off for the first paint. */
	nudge: boolean;
	doc?: TintDocument | null;
	win?: TintWindow | null;
}

/** A regular browser tab, not a web app installed to the home screen. */
export function isBrowserTab(win: TintWindow): boolean {
	if (win.navigator.standalone === true) return false;
	return !win.matchMedia?.("(display-mode: standalone)").matches;
}

/** `#rrggbb` to `rgb(r g b / alpha)`. */
function withAlpha(hex: string, alpha: number): string {
	const value = Number.parseInt(hex.replace("#", ""), 16);
	return `rgb(${(value >> 16) & 255} ${(value >> 8) & 255} ${value & 255} / ${alpha})`;
}

export function syncSafariChromeTint(
	color: string,
	{
		nudge,
		doc = typeof document !== "undefined" ? (document as unknown as TintDocument) : null,
		win = typeof window !== "undefined" ? (window as unknown as TintWindow) : null,
	}: SyncChromeTintOptions,
): void {
	if (!doc || !win || !doc.body || !isBrowserTab(win)) return;

	let strip = doc.getElementById(STRIP_ID);
	if (!strip) {
		strip = doc.createElement("div");
		strip.id = STRIP_ID;
		strip.setAttribute("aria-hidden", "true");
		Object.assign(strip.style, {
			position: "fixed",
			top: "0",
			left: "0",
			right: "0",
			height: "12px",
			pointerEvents: "none",
			zIndex: "2147483647",
		});
		doc.body.appendChild(strip);
	}
	strip.style.backgroundColor = withAlpha(color, STRIP_ALPHA);

	if (!nudge) return;
	try {
		const { href } = win.location;
		const state = win.history.state;
		const base = href.split("#")[0];
		win.history.replaceState(state, "", `${base}#theme`);
		win.history.replaceState(state, "", href);
	} catch {
		// History can be locked down (sandboxed frames); the strip alone still applies.
	}
}
