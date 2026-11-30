/**
 * Bitmap masks for the "$" rain. An SVG `<text>` mask is rasterized again whenever the browser needs
 * it at a new size, and the signs change size on every frame while they swell; a bitmap is rendered
 * ONCE (per tilt and size bucket), exported as an object URL and then only scaled. Rendering is async
 * (`warm`, called early and when idle), reading is sync (`urlsFor`), so the switch itself never waits.
 *
 * Self-contained on purpose (no runtime imports): the sign's geometry comes in as a `DollarSpriteSpec`
 * (`DOLLAR_SPRITE_SPEC` in `dollarRain.ts`), so this module is tested as is.
 */

export interface DollarSpriteSpec {
	rotations: readonly number[];
	/** Box holding one sign, in font sizes. */
	boxWidth: number;
	boxHeight: number;
	baselineFromTop: number;
	fontFamily: string;
	/** Same-color stroke thickening the glyph, in a 100-unit font size. */
	strokeWidth: number;
	/** The biggest a sign gets, in CSS px. */
	maxBoxCssPx: number;
}

const WIDTH_BUCKETS = [192, 256, 384, 512] as const;
/** A sprite may be scaled up by a third at most when the biggest sign is fully swollen. */
const SPRITE_QUALITY = 0.75;

/** Sprite width (device px) for a device pixel ratio: sharp enough for the biggest sign, capped to stay light. */
export function spriteWidthBucket(devicePixelRatio: number, maxBoxCssPx: number): number {
	const ratio = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
	const needed = maxBoxCssPx * ratio * SPRITE_QUALITY;
	return WIDTH_BUCKETS.find((bucket) => bucket >= needed) ?? WIDTH_BUCKETS[WIDTH_BUCKETS.length - 1];
}

export function spriteKey(variant: number, bucket: number): string {
	return `${variant}@${bucket}`;
}

export interface SpriteCacheOptions<B> {
	/** Renders one sprite; null when it cannot (no canvas). */
	render(variant: number, width: number): Promise<B | null>;
	createUrl(blob: B): string;
	revokeUrl(url: string): void;
	variants: number;
}

export interface SpriteCache {
	/** The object URL of a rendered sprite, or null while it is not ready. */
	urlFor(variant: number, bucket: number): string | null;
	/** One entry per variant, null where not ready. */
	urlsFor(bucket: number): Array<string | null>;
	/** Renders every missing variant of the bucket once; concurrent calls share the work. Never rejects. */
	warm(bucket: number): Promise<void>;
	/** Drops the cache and revokes every URL it handed out. */
	clear(): void;
}

export function createSpriteCache<B>({ render, createUrl, revokeUrl, variants }: SpriteCacheOptions<B>): SpriteCache {
	const urls = new Map<string, string>();
	const pending = new Map<string, Promise<void>>();
	/** Bumped by `clear` so a sprite finishing after it is not stored (it would never be revoked). */
	let generation = 0;

	const warmOne = (variant: number, bucket: number): Promise<void> => {
		const key = spriteKey(variant, bucket);
		if (urls.has(key)) return Promise.resolve();
		const existing = pending.get(key);
		if (existing) return existing;
		const started = generation;
		const job = render(variant, bucket)
			.then((blob) => {
				if (blob === null || started !== generation) return;
				urls.set(key, createUrl(blob));
			})
			.catch(() => {})
			.finally(() => {
				if (pending.get(key) === job) pending.delete(key);
			});
		pending.set(key, job);
		return job;
	};

	return {
		urlFor: (variant, bucket) => urls.get(spriteKey(variant, bucket)) ?? null,
		urlsFor: (bucket) => Array.from({ length: variants }, (_, variant) => urls.get(spriteKey(variant, bucket)) ?? null),
		warm: (bucket) => Promise.all(Array.from({ length: variants }, (_, variant) => warmOne(variant, bucket))).then(() => {}),
		clear() {
			generation += 1;
			for (const url of urls.values()) revokeUrl(url);
			urls.clear();
			pending.clear();
		},
	};
}

type SpriteCanvas = OffscreenCanvas | HTMLCanvasElement;

function makeCanvas(width: number, height: number): SpriteCanvas | null {
	if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(width, height);
	if (typeof document !== "undefined") {
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		return canvas;
	}
	return null;
}

function canvasToBlob(canvas: SpriteCanvas): Promise<Blob | null> {
	if ("convertToBlob" in canvas) return canvas.convertToBlob({ type: "image/png" });
	return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

/** One "$" at `width` px: weight 900, thickened by a same-color stroke (no visible border), tilted around the box center. Same shape as the SVG fallback. */
async function renderDollarSprite(spec: DollarSpriteSpec, variant: number, width: number): Promise<Blob | null> {
	const rotation = spec.rotations[variant];
	if (rotation === undefined) return null;
	const height = Math.round((width * spec.boxHeight) / spec.boxWidth);
	const canvas = makeCanvas(width, height);
	const context = canvas?.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null | undefined;
	if (!canvas || !context) return null;
	// Work in the SVG's coordinates (a 100-unit font size, a box of boxWidth x boxHeight hundred units).
	const unit = width / (spec.boxWidth * 100);
	const centerX = (spec.boxWidth * 100) / 2;
	const centerY = (spec.boxHeight * 100) / 2;
	context.scale(unit, unit);
	context.translate(centerX, centerY);
	context.rotate(rotation);
	context.translate(-centerX, -centerY);
	context.font = `900 100px ${spec.fontFamily}`;
	context.textAlign = "center";
	context.fillStyle = "#000";
	context.strokeStyle = "#000";
	context.lineWidth = spec.strokeWidth;
	context.lineJoin = "round";
	context.fillText("$", centerX, spec.baselineFromTop * 100);
	context.strokeText("$", centerX, spec.baselineFromTop * 100);
	return canvasToBlob(canvas);
}

/** The cache of bitmaps the effect uses: rendered once, object URLs kept for the whole session. */
export function createDollarSpriteCache(spec: DollarSpriteSpec): SpriteCache {
	return createSpriteCache<Blob>({
		render: (variant, width) => renderDollarSprite(spec, variant, width),
		createUrl: (blob) => URL.createObjectURL(blob),
		revokeUrl: (url) => URL.revokeObjectURL(url),
		variants: spec.rotations.length,
	});
}
