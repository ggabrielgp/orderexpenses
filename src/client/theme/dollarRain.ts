/**
 * The theme switch as a rain of big "$" signs, each one a WINDOW onto the incoming theme. The signs
 * fall over the page, pile up from the bottom and, once landed, swell until they overlap and fill
 * every gap. They are not painted: they are holes in a mask on the OLD page layer of a View
 * Transition, so inside each sign the live page in the new theme shows through and outside it the
 * old theme stays. The last pin-holes close by fading the old layer out. There is no straight reveal
 * line and never a blank or solid cover.
 *
 * This module only decides where everything is at a given elapsed time (pure, deterministic for a
 * given `random`) and builds the strings the effect hands to CSS / the Web Animations API;
 * `dollarRainEffect.ts` runs it. No DOM here.
 */

/** Total length of the switch, fade-out included. */
export const DOLLAR_RAIN_DURATION_MS = 900;
/** When the pile reaches the top of the screen; from here the old layer fades out. */
export const DOLLAR_RAIN_RISE_MS = 760;
/** A landed sign grows up to this factor, ease-out, so neighbours overlap and the pile becomes solid. */
const SWELL_MAX = 2.6;
const SWELL_MS = 260;

/** Fall acceleration and initial speed, in px/ms² and px/ms: quick, but each sign is readable. */
const GRAVITY = 0.012;
const INITIAL_SPEED = 2.2;
/** Signs are spread over columns so the pile surface can be a little bumpy. */
const COLUMN_WIDTH = 110;
const MAX_SURFACE_JITTER = 50;
/** Big signs, few of them: one per this many px² of screen, within bounds, so phones and desktops
 * feel equally full and the mask stays cheap to composite on every frame. */
const MIN_SIZE = 110;
const MAX_SIZE = 170;
const AREA_PER_GLYPH = 40000;
const MIN_GLYPHS = 14;
const MAX_GLYPHS = 45;
/**
 * The reference phone (390x844 with the minimum of 14 signs) sets how many px² one sign has to cover.
 * Bigger screens get fewer signs per pixel (the count is capped), so each sign is boosted by the square
 * root of the extra area it must cover: half of it as a bigger falling size, half as a bigger swell.
 * Capped so a 4K monitor never gets giant signs.
 */
const REFERENCE_AREA_PER_GLYPH = (390 * 844) / MIN_GLYPHS;
const MAX_COVER_BOOST = 1.5;
/** Signs spawn during the first part of the rise, so the last ones still land before the end. */
const SPAWN_WINDOW = 0.88;

/** The mask is constant over time, so each tilt is baked into one SVG variant and a sign keeps its own. */
export const DOLLAR_ROTATIONS = [-0.3, -0.1, 0.1, 0.3] as const;

/**
 * Size of the box holding one sign, in font sizes. The box is a little wider and taller than the glyph
 * itself (about 0.62 × 1.0) so even the most tilted sign is never clipped by its own mask image.
 */
export const DOLLAR_BOX_WIDTH = 0.9;
export const DOLLAR_BOX_HEIGHT = 1.25;
/** Where the sign's baseline sits inside that box, from its top, in font sizes. */
const BASELINE_FROM_TOP = 1.02;
/** Number of samples the animation is precomputed with (about every 31 ms over 0.9 s). */
const KEYFRAME_SAMPLES = 30;

export interface DollarGlyph {
	char: "$";
	x: number;
	/** Current top-to-bottom position of the glyph's baseline, in CSS px. */
	y: number;
	/** Where it waits before spawning (always above the screen). */
	startY: number;
	size: number;
	/** Index into `DOLLAR_ROTATIONS`: which baked tilt this sign uses. */
	variant: number;
	spawnAt: number;
	column: number;
	landed: boolean;
	/** Elapsed time when it landed (null while falling), for the swell. */
	landedAt: number | null;
	/** How much it grows once landed (2.6 on the reference phone, more on screens with fewer signs per pixel). */
	swellMax: number;
}

export interface DollarRain {
	width: number;
	height: number;
	glyphs: DollarGlyph[];
	/** Per-column offset of the pile surface below the reveal line. */
	jitter: number[];
}

export interface DollarRainOptions {
	width: number;
	height: number;
	random?: () => number;
	/** Share of the normal sign count (1 = all; 0.5 for weaker devices). The signs keep their size. */
	density?: number;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/**
 * How full the screen is, 0 (empty) to 1 (the pile reached the top). Ease-in: the first signs pile up
 * at the bottom, then it accumulates faster and faster until it covers the screen.
 */
export function pileLevel(elapsedMs: number): number {
	const t = clamp01(elapsedMs / DOLLAR_RAIN_RISE_MS);
	return t * t;
}

/** Size factor of a sign: 1 while falling, then it swells after landing and never shrinks back. */
export function glyphScale(
	glyph: Pick<DollarGlyph, "landed" | "landedAt"> & { swellMax?: number },
	elapsedMs: number,
): number {
	if (!glyph.landed || glyph.landedAt === null) return 1;
	const progress = clamp01((elapsedMs - glyph.landedAt) / SWELL_MS);
	return 1 + ((glyph.swellMax ?? SWELL_MAX) - 1) * (1 - (1 - progress) ** 3);
}

/**
 * How much bigger each sign must be so the pile covers about as much as on the reference phone:
 * sqrt(px² per sign / reference px² per sign), never below 1 and capped at 1.5.
 */
export function coverBoost(width: number, height: number, count: number): number {
	if (count <= 0) return 1;
	const boost = Math.sqrt((width * height) / count / REFERENCE_AREA_PER_GLYPH);
	return Math.min(MAX_COVER_BOOST, Math.max(1, boost));
}

/**
 * Opacity of the old page layer: fully opaque while the pile rises (the holes are the only way in to
 * the new theme), then it fades to nothing so the remaining gaps close without any line.
 */
export function oldLayerOpacity(elapsedMs: number): number {
	if (elapsedMs <= DOLLAR_RAIN_RISE_MS) return 1;
	return clamp01((DOLLAR_RAIN_DURATION_MS - elapsedMs) / (DOLLAR_RAIN_DURATION_MS - DOLLAR_RAIN_RISE_MS));
}

export function createDollarRain({ width, height, random = Math.random, density = 1 }: DollarRainOptions): DollarRain {
	const columns = Math.max(1, Math.ceil(width / COLUMN_WIDTH));
	const jitter = Array.from({ length: columns }, () => random() * MAX_SURFACE_JITTER);
	const count = Math.round(Math.min(MAX_GLYPHS, Math.max(MIN_GLYPHS, (width * height) / AREA_PER_GLYPH)) * Math.max(0, density));
	// Split the boost evenly (in area terms) between falling size and swell.
	const share = Math.sqrt(coverBoost(width, height, count));
	const swellMax = SWELL_MAX * share;
	const glyphs: DollarGlyph[] = [];
	for (let index = 0; index < count; index += 1) {
		const size = (MIN_SIZE + random() * (MAX_SIZE - MIN_SIZE)) * share;
		const x = random() * width;
		const startY = -size - random() * 60;
		const variant = Math.min(DOLLAR_ROTATIONS.length - 1, Math.floor(random() * DOLLAR_ROTATIONS.length));
		glyphs.push({
			char: "$",
			x,
			y: startY,
			startY,
			size,
			variant,
			spawnAt: random() * DOLLAR_RAIN_RISE_MS * SPAWN_WINDOW,
			column: Math.min(columns - 1, Math.floor(x / COLUMN_WIDTH)),
			landed: false,
			landedAt: null,
			swellMax,
		});
	}
	return { width, height, glyphs, jitter };
}

/** Where a sign falling in `column` lands at `elapsedMs`: the reveal line plus that column's bump. */
export function surfaceY(rain: DollarRain, column: number, elapsedMs: number): number {
	const line = rain.height * (1 - pileLevel(elapsedMs));
	return Math.min(rain.height, line + (rain.jitter[column] ?? 0));
}

/**
 * Moves every sign to where it is at `elapsedMs` (absolute time since the switch started). A sign
 * that reaches the pile surface lands on it and never moves again, so the pile accumulates.
 */
export function stepDollarRain(rain: DollarRain, elapsedMs: number): void {
	for (const glyph of rain.glyphs) {
		if (glyph.landed) continue;
		const dt = elapsedMs - glyph.spawnAt;
		if (dt <= 0) {
			glyph.y = glyph.startY;
			continue;
		}
		const y = glyph.startY + INITIAL_SPEED * dt + 0.5 * GRAVITY * dt * dt;
		const surface = surfaceY(rain, glyph.column, elapsedMs);
		if (y >= surface) {
			glyph.y = surface;
			glyph.landed = true;
			glyph.landedAt = elapsedMs;
		} else {
			glyph.y = y;
		}
	}
}

/** The mask layer that is always there: the whole old page, from which the signs are subtracted. */
const FULL_LAYER_IMAGE = "linear-gradient(#000, #000)";
const FULL_LAYER_POSITION = "0px 0px";
const FULL_LAYER_SIZE = "100% 100%";
const EMPTY_SIZE = "0px 0px";

const SVG_WIDTH = DOLLAR_BOX_WIDTH * 100;
const SVG_HEIGHT = DOLLAR_BOX_HEIGHT * 100;

/** The "$" font stack and the stroke that thickens it (in a 100-unit font size), shared by the SVG and the bitmap sprites. */
const DOLLAR_FONT_FAMILY = "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif";
const DOLLAR_STROKE_WIDTH = 7;

/** One "$" in a system sans-serif at weight 900, thickened by a same-color stroke (no visible border), tilted `rotation` radians around the box center. Only the fallback while the bitmap sprites are not ready. */
function dollarSvg(rotation: number): string {
	const degrees = Math.round((rotation * 180) / Math.PI);
	const cx = SVG_WIDTH / 2;
	const cy = SVG_HEIGHT / 2;
	return (
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SVG_WIDTH} ${SVG_HEIGHT}">` +
		`<text x="${cx}" y="${BASELINE_FROM_TOP * 100}" font-size="100" font-weight="900" text-anchor="middle" ` +
		`font-family="${DOLLAR_FONT_FAMILY}" fill="#000" stroke="#000" stroke-width="${DOLLAR_STROKE_WIDTH}" stroke-linejoin="round" ` +
		`transform="rotate(${degrees} ${cx} ${cy})">$</text></svg>`
	);
}

/** What `dollarRainSprites.ts` needs to draw the same sign as the SVG fallback, as a bitmap. */
export const DOLLAR_SPRITE_SPEC = {
	rotations: DOLLAR_ROTATIONS,
	boxWidth: DOLLAR_BOX_WIDTH,
	boxHeight: DOLLAR_BOX_HEIGHT,
	baselineFromTop: BASELINE_FROM_TOP,
	fontFamily: DOLLAR_FONT_FAMILY,
	strokeWidth: DOLLAR_STROKE_WIDTH,
	/** The biggest a sign gets, in CSS px: the largest sign, fully swollen. */
	maxBoxCssPx: MAX_SIZE * DOLLAR_BOX_WIDTH * SWELL_MAX * MAX_COVER_BOOST,
};

const DOLLAR_IMAGES: string[] = DOLLAR_ROTATIONS.map((rotation) => `url("data:image/svg+xml,${encodeURIComponent(dollarSvg(rotation))}")`);

/**
 * `mask-image` list: the full layer first, then one "$" per sign (in the glyph order). `sprites` holds
 * the object URL of each variant's cached bitmap (see `dollarRainSprites.ts`); a variant without one
 * (not rendered yet, or no canvas) falls back to its SVG data URI.
 */
export function dollarMaskImages(rain: DollarRain, sprites: ReadonlyArray<string | null | undefined> = []): string[] {
	const imageOf = (variant: number): string => {
		const sprite = sprites[variant];
		return sprite ? `url("${sprite}")` : (DOLLAR_IMAGES[variant] ?? DOLLAR_IMAGES[0]);
	};
	return [FULL_LAYER_IMAGE, ...rain.glyphs.map((glyph) => imageOf(glyph.variant))];
}

/**
 * `mask-composite` list for `layers` mask layers: the first (full) layer minus the union of all the
 * others. Each value composites its layer with everything below it, so `subtract` once and then `add`.
 */
export function dollarMaskComposites(layers: number): string[] {
	return Array.from({ length: Math.max(1, layers) }, (_, index) => (index === 0 ? "subtract" : "add"));
}

export interface DollarBox {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** Where a sign's mask box is at `elapsedMs`; the swell grows it around the sign's own center. */
export function glyphBox(glyph: DollarGlyph, elapsedMs: number): DollarBox {
	const unit = glyph.size / 100;
	const centerX = glyph.x;
	const centerY = glyph.y - (BASELINE_FROM_TOP - DOLLAR_BOX_HEIGHT / 2) * glyph.size;
	const scale = glyphScale(glyph, elapsedMs);
	const width = SVG_WIDTH * unit * scale;
	const height = SVG_HEIGHT * unit * scale;
	return { x: centerX - width / 2, y: centerY - height / 2, width, height };
}

export interface DollarRainKeyframe {
	offset: number;
	maskPosition: string;
	maskSize: string;
	opacity: number;
}

const round = (value: number) => Math.round(value * 100) / 100;

/**
 * The whole animation precomputed from the simulation: `samples` frames from 0 to 1, each with the
 * `mask-position` and `mask-size` lists (the full layer first, then every sign; one not yet spawned is
 * `0px 0px`) and the old layer's opacity. Linear easing between frames. The given rain is not mutated.
 */
export function buildDollarRainKeyframes(rain: DollarRain, samples = KEYFRAME_SAMPLES): DollarRainKeyframe[] {
	const sim: DollarRain = { ...rain, glyphs: rain.glyphs.map((glyph) => ({ ...glyph })) };
	const count = Math.max(2, samples);
	const frames: DollarRainKeyframe[] = [];
	for (let index = 0; index < count; index += 1) {
		const offset = index / (count - 1);
		const elapsed = offset * DOLLAR_RAIN_DURATION_MS;
		stepDollarRain(sim, elapsed);
		const positions = [FULL_LAYER_POSITION];
		const sizes = [FULL_LAYER_SIZE];
		for (const glyph of sim.glyphs) {
			const box = glyphBox(glyph, elapsed);
			if (elapsed <= glyph.spawnAt) {
				// Waiting above the screen with no size: the position is its own center, so it grows from there.
				positions.push(`${round(box.x + box.width / 2)}px ${round(box.y + box.height / 2)}px`);
				sizes.push(EMPTY_SIZE);
				continue;
			}
			positions.push(`${round(box.x)}px ${round(box.y)}px`);
			sizes.push(`${round(box.width)}px ${round(box.height)}px`);
		}
		frames.push({ offset, maskPosition: positions.join(", "), maskSize: sizes.join(", "), opacity: oldLayerOpacity(elapsed) });
	}
	return frames;
}

/**
 * The animation as one CSS `@keyframes` rule. WebKit ignores Web Animations targeting view-transition
 * pseudo-elements, but runs CSS animations on them, so this is what the effect applies. The first
 * frame has every sign at `0px 0px`, so nothing is a hole before the rain starts.
 */
export function dollarRainKeyframesCss(name: string, frames: DollarRainKeyframe[]): string {
	if (!/^[A-Za-z_][\w-]*$/.test(name)) throw new Error(`Invalid keyframes name: ${name}`);
	const blocks = frames.map(
		({ offset, maskPosition, maskSize, opacity }) =>
			`${round(offset * 100)}% { mask-position: ${maskPosition}; mask-size: ${maskSize}; opacity: ${round(opacity)}; }`,
	);
	return `@keyframes ${name} { ${blocks.join(" ")} }`;
}
