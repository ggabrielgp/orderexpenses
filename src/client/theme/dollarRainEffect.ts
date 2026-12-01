import {
	DOLLAR_RAIN_DURATION_MS,
	DOLLAR_SPRITE_SPEC,
	buildDollarRainKeyframes,
	createDollarRain,
	dollarMaskComposites,
	dollarMaskImages,
	dollarRainKeyframesCss,
} from "./dollarRain";
import { createDollarSpriteCache, spriteWidthBucket } from "./dollarRainSprites";
import {
	createJankWatchdog,
	dollarRainDensity,
	effectiveDollarRainTier,
	readDeviceInfo,
	recordDollarRainJank,
	usesDollarRain,
} from "./dollarRainTier";

/**
 * Runs the "$" rain (`dollarRain.ts`) as a View Transition: the browser snapshots the old page and
 * keeps the new one live. While the rain plays, the OLD layer goes on top of the new one and carries
 * a mask with "$"-shaped holes, so each sign is a window onto the live page in the incoming theme and
 * the old theme stays outside it. The signs are animated by ONE CSS `@keyframes` rule precomputed from
 * the simulation (WebKit ignores Web Animations on view-transition pseudo-elements, but runs CSS
 * animations on them): no per-frame JavaScript. The mask images are bitmaps rendered once and cached
 * (`dollarRainSprites.ts`), so a frame only scales them. The device decides how many signs fall, or
 * whether the rain plays at all (`dollarRainTier.ts`), and a watchdog skips a rain that janks.
 *
 * The rules are scoped by a class on <html> (and injected in a <style> per run) because
 * `feedback/motion.ts` uses View Transitions too and `dark-mode.css` gives the new layer `z-index` 9999.
 * Without View Transitions support the switch is instant plus the CSS crossfade of `dark-mode.css`.
 */
export const DOLLAR_RAIN_ACTIVE_CLASS = "theme-dollar-rain-active";
const OLD_LAYER = "::view-transition-old(root)";
/** Above the new layer (9999 in dark-mode.css), only while the rain is active. */
const OLD_LAYER_Z_INDEX = 10000;
let runCounter = 0;
const sprites = createDollarSpriteCache(DOLLAR_SPRITE_SPEC);

function currentTier() {
	return effectiveDollarRainTier(readDeviceInfo(navigator, window.screen, window.devicePixelRatio));
}

const spriteBucket = () => spriteWidthBucket(window.devicePixelRatio, DOLLAR_SPRITE_SPEC.maxBoxCssPx);

/** Everything one run needs, built ahead of the click: the CSS text and the first frame, for a given screen. */
interface BuiltRain {
	/** The screen and tier it was built for; a different one makes it stale. */
	key: string;
	css: string;
}

let prepared: BuiltRain | null = null;

const rainKey = (tier: string) => `${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio}/${tier}`;

function buildRain(tier: ReturnType<typeof currentTier>): BuiltRain {
	const rain = createDollarRain({ width: window.innerWidth, height: window.innerHeight, density: dollarRainDensity(tier) });
	const frames = buildDollarRainKeyframes(rain);
	const images = dollarMaskImages(rain, sprites.urlsFor(spriteBucket()));
	runCounter += 1;
	const name = `theme-dollar-rain-${runCounter}`;
	const css = runStyles(
		name,
		dollarRainKeyframesCss(name, frames),
		images,
		dollarMaskComposites(images.length),
		frames[0].maskPosition,
		frames[0].maskSize,
	);
	return { key: rainKey(tier), css };
}

function whenIdle(task: () => void): void {
	if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(task, { timeout: 2000 });
	else setTimeout(task, 300);
}

/** Builds the next rain while the browser is idle (only once the bitmaps are ready), so a click only has to inject it. */
function prebuildNextRain(): void {
	whenIdle(() => {
		const tier = currentTier();
		if (!usesDollarRain(tier) || prepared?.key === rainKey(tier)) return;
		if (sprites.urlsFor(spriteBucket()).some((url) => url === null)) return;
		prepared = buildRain(tier);
	});
}

/**
 * Renders the bitmap masks and builds the first rain ahead of time, when the browser is idle, so the
 * first switch already has them. Safe to call any number of times, and does nothing on devices that
 * skip the rain.
 */
export function prepareDollarRain(): void {
	if (typeof window === "undefined" || !usesDollarRain(currentTier())) return;
	whenIdle(() => void sprites.warm(spriteBucket()).then(prebuildNextRain));
}

/** Length of the CSS crossfade used when View Transitions are unavailable (dark-mode.css). */
const FALLBACK_CROSSFADE_MS = 560;

type ViewTransitionHandle = { ready: Promise<void>; finished: Promise<void>; skipTransition(): void };

type DocumentWithViewTransition = Document & {
	startViewTransition?: (update: () => void) => ViewTransitionHandle;
};

interface DollarRainRun {
	cleanup(): void;
}

let activeRun: DollarRainRun | null = null;
let fallbackTimer: ReturnType<typeof setTimeout> | undefined;

function endFallbackCrossfade(): void {
	if (fallbackTimer === undefined) return;
	clearTimeout(fallbackTimer);
	fallbackTimer = undefined;
	delete document.documentElement.dataset.themeTransition;
}

/** Cleans a rain still playing (a second toggle before the first one ended). Its theme switch is not undone. */
export function finishActiveDollarRain(): void {
	activeRun?.cleanup();
	endFallbackCrossfade();
}

function instantWithCrossfade(update: () => void, onSettled?: () => void): void {
	const root = document.documentElement;
	root.dataset.themeTransition = "true";
	update();
	fallbackTimer = setTimeout(() => {
		fallbackTimer = undefined;
		delete root.dataset.themeTransition;
		onSettled?.();
	}, FALLBACK_CROSSFADE_MS);
}

/**
 * Rules of one run: the old layer above the new one, with the holes' mask layers, and the animation
 * of their motion (`keyframes` is the `@keyframes` rule named `name`; `fill-mode: both` applies its
 * first frame, every sign collapsed, from the very first painted frame).
 */
function runStyles(name: string, keyframes: string, images: string[], composites: string[], position: string, size: string): string {
	return (
		`${keyframes} ` +
		`:root.${DOLLAR_RAIN_ACTIVE_CLASS}${OLD_LAYER} {` +
		` z-index: ${OLD_LAYER_Z_INDEX}; animation: ${name} ${DOLLAR_RAIN_DURATION_MS}ms linear both; opacity: 1;` +
		` mask-image: ${images.join(", ")};` +
		` mask-repeat: no-repeat;` +
		` mask-composite: ${composites.join(", ")};` +
		` mask-mode: alpha;` +
		` mask-position: ${position};` +
		` mask-size: ${size}; }`
	);
}

/**
 * Switches the theme with the rain: `update` (the synchronous theme change) runs exactly once, inside
 * the view transition, or immediately with a crossfade when the browser cannot do view transitions.
 * Reduced motion is the caller's decision (it should not call this at all). `onSettled` runs once the
 * new theme is really on screen (rain finished or skipped, crossfade over): work that must read the final
 * pixels, such as Safari's top-bar tint, belongs there rather than inside the transition's snapshot.
 */
export function switchThemeWithDollarRain(update: () => void, onSettled?: () => void): void {
	finishActiveDollarRain();
	const doc = document as DocumentWithViewTransition;
	const tier = currentTier();
	if (typeof doc.startViewTransition !== "function" || !usesDollarRain(tier)) {
		instantWithCrossfade(update, onSettled);
		return;
	}

	// Everything heavy is built BEFORE the transition starts, so the update callback stays minimal.
	const root = doc.documentElement;
	const ready = prepared?.key === rainKey(tier) ? prepared : null;
	prepared = null;
	const built = ready ?? buildRain(tier);
	if (!ready) void sprites.warm(spriteBucket()).then(prebuildNextRain);
	const style = doc.createElement("style");
	style.textContent = built.css;

	let frameRequest = 0;
	const run: DollarRainRun = {
		cleanup() {
			// A stale cleanup (of a run already replaced) must never remove a newer run's class or style.
			if (activeRun === run) activeRun = null;
			else if (!style.isConnected) return;
			if (frameRequest) cancelAnimationFrame(frameRequest);
			frameRequest = 0;
			style.remove();
			if (activeRun === null) {
				root.classList.remove(DOLLAR_RAIN_ACTIVE_CLASS);
				prebuildNextRain();
			}
		},
	};
	activeRun = run;
	doc.head.append(style);
	root.classList.add(DOLLAR_RAIN_ACTIVE_CLASS);

	let transition: ViewTransitionHandle;
	try {
		transition = doc.startViewTransition.call(doc, update);
	} catch {
		run.cleanup();
		update();
		onSettled?.();
		return;
	}
	transition.ready.then(
		() => {
			if (activeRun !== run) return;
			// Watchdog: the theme is already switched underneath, so a rain that visibly janks is simply
			// skipped, and later switches of the session use a lighter tier.
			const watchdog = createJankWatchdog();
			let previous = performance.now();
			const onFrame = (now: number) => {
				if (activeRun !== run) return;
				if (watchdog.observe(now - previous)) {
					frameRequest = 0;
					recordDollarRainJank();
					transition.skipTransition();
					return;
				}
				previous = now;
				frameRequest = requestAnimationFrame(onFrame);
			};
			frameRequest = requestAnimationFrame(onFrame);
		},
		() => {},
	);
	const settle = () => {
		run.cleanup();
		onSettled?.();
	};
	transition.finished.then(settle, settle);
}
