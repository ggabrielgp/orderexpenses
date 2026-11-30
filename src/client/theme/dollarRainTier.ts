/**
 * How much "$" rain a device can afford, and when to give up on it. Pure: the device info is passed
 * in (`readDeviceInfo` collects it from the browser), so every rule is testable.
 *
 *  - normal   : the full rain.
 *  - low      : about half the signs (<= 4 cores or <= 4 GB, or a huge screen on modest hardware).
 *  - very-low : no rain at all, the plain CSS crossfade (<= 2 GB, "save data", or <= 2 cores on a
 *               browser that also reports its memory). Few cores alone only lower to "low": Safari
 *               and Firefox report no memory and iPhones may report few cores, and the watchdog
 *               still protects a device that really struggles.
 *
 * A watchdog watches the frames of a running rain; when it visibly janks the rain is skipped and the
 * session remembers it, so later switches use a lighter tier.
 */
export type DollarRainTier = "normal" | "low" | "very-low";

export interface DollarRainDeviceInfo {
	hardwareConcurrency?: number;
	/** `navigator.deviceMemory`, in GB (Chromium only). */
	deviceMemory?: number;
	saveData?: boolean;
	screenWidth?: number;
	screenHeight?: number;
	devicePixelRatio?: number;
}

const LOW_CORES = 4;
const VERY_LOW_CORES = 2;
const LOW_MEMORY_GB = 4;
const VERY_LOW_MEMORY_GB = 2;
/** A 4K screen at 1x (or a 1920x1080 one at 2.5x): masking that many pixels is costly without many cores. */
const HUGE_SCREEN_PIXELS = 8_000_000;
const ENOUGH_CORES_FOR_HUGE_SCREEN = 8;

const TIERS: DollarRainTier[] = ["normal", "low", "very-low"];

export function classifyDevice(info: DollarRainDeviceInfo): DollarRainTier {
	const { hardwareConcurrency: cores, deviceMemory: memory } = info;
	if (info.saveData === true) return "very-low";
	if (cores !== undefined && cores <= VERY_LOW_CORES && memory !== undefined) return "very-low";
	if (memory !== undefined && memory <= VERY_LOW_MEMORY_GB) return "very-low";
	if (cores !== undefined && cores <= LOW_CORES) return "low";
	if (memory !== undefined && memory <= LOW_MEMORY_GB) return "low";
	const { screenWidth, screenHeight } = info;
	if (screenWidth !== undefined && screenHeight !== undefined) {
		const pixels = screenWidth * screenHeight * (info.devicePixelRatio ?? 1) ** 2;
		if (pixels > HUGE_SCREEN_PIXELS && (cores === undefined || cores < ENOUGH_CORES_FOR_HUGE_SCREEN)) return "low";
	}
	return "normal";
}

/** Share of the normal sign count a tier uses. */
export function dollarRainDensity(tier: DollarRainTier): number {
	return tier === "normal" ? 1 : tier === "low" ? 0.5 : 0;
}

export function usesDollarRain(tier: DollarRainTier): boolean {
	return tier !== "very-low";
}

/** `steps` tiers lighter than `tier` (never past the fallback). */
export function degradeTier(tier: DollarRainTier, steps = 1): DollarRainTier {
	const index = TIERS.indexOf(tier) + Math.max(0, steps);
	return TIERS[Math.min(TIERS.length - 1, index)];
}

let degradationSteps = 0;

/** How many tiers this session has been pushed down by janky rains. */
export function currentDegradationSteps(): number {
	return degradationSteps;
}

/** A rain janked: every later switch of the session uses a lighter tier. */
export function recordDollarRainJank(): void {
	degradationSteps = Math.min(TIERS.length - 1, degradationSteps + 1);
}

export function resetDollarRainDegradation(): void {
	degradationSteps = 0;
}

export function effectiveDollarRainTier(info: DollarRainDeviceInfo): DollarRainTier {
	return degradeTier(classifyDevice(info), degradationSteps);
}

const positive = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined);

/** Collects the device info from the browser objects (all optional: every API may be missing). */
export function readDeviceInfo(
	nav: { hardwareConcurrency?: unknown; deviceMemory?: unknown; connection?: { saveData?: unknown } },
	screenSize: { width?: unknown; height?: unknown } | undefined,
	pixelRatio?: unknown,
): DollarRainDeviceInfo {
	return {
		hardwareConcurrency: positive(nav.hardwareConcurrency),
		deviceMemory: positive(nav.deviceMemory),
		saveData: nav.connection?.saveData === true,
		screenWidth: positive(screenSize?.width),
		screenHeight: positive(screenSize?.height),
		devicePixelRatio: positive(pixelRatio),
	};
}

const JANK_FRAME_MS = 100;
const JANK_CONSECUTIVE_FRAMES = 2;

export interface JankWatchdog {
	/** Feeds the time since the previous frame; returns true once the rain is clearly janking. */
	observe(deltaMs: number): boolean;
}

/**
 * Two consecutive frames over 100 ms, after the first frame (whose delta includes the start-up of the
 * animation and says nothing about its smoothness). One isolated slow frame, such as a garbage
 * collection pause, never trips it: degrading lasts the whole session.
 */
export function createJankWatchdog(): JankWatchdog {
	let seenFirst = false;
	let slowStreak = 0;
	return {
		observe(deltaMs) {
			if (!seenFirst) {
				seenFirst = true;
				return false;
			}
			slowStreak = deltaMs > JANK_FRAME_MS ? slowStreak + 1 : 0;
			return slowStreak >= JANK_CONSECUTIVE_FRAMES;
		},
	};
}
