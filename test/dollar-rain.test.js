import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import {
	DOLLAR_BOX_HEIGHT,
	DOLLAR_BOX_WIDTH,
	DOLLAR_RAIN_DURATION_MS,
	DOLLAR_RAIN_RISE_MS,
	buildDollarRainKeyframes,
	createDollarRain,
	dollarMaskComposites,
	dollarMaskImages,
	dollarRainKeyframesCss,
	glyphScale,
	oldLayerOpacity,
	pileLevel,
	stepDollarRain,
	surfaceY,
	coverBoost,
	glyphBox,
} from "../src/client/theme/dollarRain.ts";
import { DOLLAR_SPRITE_SPEC } from "../src/client/theme/dollarRain.ts";
import * as dollarRainModule from "../src/client/theme/dollarRain.ts";
import { createSpriteCache, spriteKey, spriteWidthBucket } from "../src/client/theme/dollarRainSprites.ts";

// The theme switch: every "$" is a window onto the incoming theme. The OLD page layer carries a mask
// with "$"-shaped holes (the signs fall, pile up from the bottom and swell until they overlap), so the
// live page in the new theme shows through the signs and the old theme stays outside them. No
// straight reveal line, never a blank cover. The last gaps close by fading the old layer out.
// About 0.9 s in total.

const seeded = (seed = 7) => () => {
	seed = (seed * 16807) % 2147483647;
	return (seed - 1) / 2147483646;
};

const run = (width, height, frameMs = 16) => {
	const rain = createDollarRain({ width, height, random: seeded() });
	const frames = [];
	for (let t = 0; t <= DOLLAR_RAIN_DURATION_MS; t += frameMs) {
		stepDollarRain(rain, t);
		frames.push({ t, glyphs: rain.glyphs.map((glyph) => ({ ...glyph })) });
	}
	return { rain, frames };
};

test("the whole switch lasts about 0.9 s and the pile reaches the top before it ends", () => {
	assert.equal(DOLLAR_RAIN_DURATION_MS, 900);
	assert.ok(DOLLAR_RAIN_RISE_MS < DOLLAR_RAIN_DURATION_MS);
	assert.equal(pileLevel(0), 0);
	assert.equal(pileLevel(DOLLAR_RAIN_RISE_MS), 1);
	assert.equal(pileLevel(DOLLAR_RAIN_DURATION_MS), 1);
	assert.equal(pileLevel(-50), 0);
	let previous = 0;
	for (let t = 0; t <= DOLLAR_RAIN_DURATION_MS; t += 10) {
		const level = pileLevel(t);
		assert.ok(level >= previous, `the pile never sinks (t=${t})`);
		previous = level;
	}
});

test("a landed sign swells to fill the gaps around it and never shrinks back", () => {
	const falling = { landed: false, landedAt: null };
	assert.equal(glyphScale(falling, 500), 1);
	const landed = { landed: true, landedAt: 300 };
	assert.equal(glyphScale(landed, 300), 1);
	let previous = 1;
	for (let t = 300; t <= DOLLAR_RAIN_DURATION_MS; t += 10) {
		const scale = glyphScale(landed, t);
		assert.ok(scale >= previous, `t=${t}`);
		previous = scale;
	}
	assert.ok(glyphScale(landed, 300 + 400) >= 2.4, "swollen enough to overlap its neighbours");
});

// Share of the screen covered by the signs' bodies (each mask box shrunk to the glyph's core) at the
// moment the pile reaches the top, on a coarse grid, averaged over a few seeds.
const coverageAtRise = (width, height, density = 1) => {
	const step = 10;
	let total = 0;
	const seeds = [3, 7, 11];
	for (const seed of seeds) {
		const rain = createDollarRain({ width, height, random: seeded(seed), density });
		for (let t = 0; t <= DOLLAR_RAIN_RISE_MS; t += 16) stepDollarRain(rain, t);
		const boxes = rain.glyphs.filter((glyph) => glyph.landed).map((glyph) => {
			const box = glyphBox(glyph, DOLLAR_RAIN_RISE_MS);
			const core = 0.6;
			return { x: box.x + (box.width * (1 - core)) / 2, y: box.y + (box.height * (1 - core)) / 2, w: box.width * core, h: box.height * core };
		});
		let covered = 0;
		let cells = 0;
		for (let y = step / 2; y < height; y += step) {
			for (let x = step / 2; x < width; x += step) {
				cells += 1;
				if (boxes.some((box) => x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h)) covered += 1;
			}
		}
		total += covered / cells;
	}
	return total / seeds.length;
};

test("desktop signs fill about as much of the screen as on a phone when the pile reaches the top", () => {
	const phone = coverageAtRise(390, 844);
	const desktop = coverageAtRise(1440, 900);
	assert.ok(desktop >= phone * 0.9, `desktop ${desktop.toFixed(3)} vs phone ${phone.toFixed(3)}`);
});

test("the cover boost is 1 on the reference phone, grows with pixels per sign and is capped", () => {
	assert.equal(coverBoost(390, 844, 14), 1);
	assert.equal(coverBoost(375, 667, 14), 1, "a denser screen never shrinks the signs");
	const desktop = coverBoost(1440, 900, 32);
	assert.ok(desktop > 1.25 && desktop < 1.4, `desktop ${desktop}`);
	assert.equal(coverBoost(5120, 2880, 45), 1.5);
	assert.equal(coverBoost(390, 844, 7), Math.sqrt(2), "the low tier's fewer signs grow to compensate");
});

test("the rain is deterministic for a seed, scales with the screen and stays bounded", () => {
	const phone = createDollarRain({ width: 390, height: 844, random: seeded() });
	const again = createDollarRain({ width: 390, height: 844, random: seeded() });
	assert.deepEqual(phone.glyphs, again.glyphs);
	const desktop = createDollarRain({ width: 1440, height: 900, random: seeded() });
	const huge = createDollarRain({ width: 5120, height: 2880, random: seeded() });
	// Few, big, thick signs: fewer mask layers is what keeps the switch smooth.
	assert.ok(phone.glyphs.length >= 14 && phone.glyphs.length <= 24, `phone: ${phone.glyphs.length}`);
	assert.ok(desktop.glyphs.length > phone.glyphs.length);
	assert.ok(huge.glyphs.length <= 45, `capped: ${huge.glyphs.length}`);
	for (const glyph of phone.glyphs) {
		assert.ok(glyph.size >= 110 && glyph.size <= 170, `phone size ${glyph.size}`);
		assert.equal(glyph.swellMax, 2.6, "the phone look is the reference and stays as it was");
	}
	for (const glyph of desktop.glyphs) {
		assert.equal(glyph.char, "$");
		// Fewer signs per pixel on a desktop: each one falls ~15% bigger and swells ~15% more.
		assert.ok(glyph.size > 110 * 1.1 && glyph.size <= 170 * Math.sqrt(1.5), `desktop size ${glyph.size}`);
		assert.ok(glyph.swellMax > 2.6 * 1.1 && glyph.swellMax <= 2.6 * Math.sqrt(1.5), `desktop swell ${glyph.swellMax}`);
		assert.ok(glyph.y < 0, "every sign starts above the screen");
		assert.ok(glyph.x >= 0 && glyph.x <= 1440);
		assert.ok(glyph.spawnAt >= 0 && glyph.spawnAt < DOLLAR_RAIN_RISE_MS);
		assert.equal(glyph.landed, false);
	}
});

test("signs fall, land on the pile and stay there; none ever leaves the bottom of the screen", () => {
	const height = 844;
	const { rain, frames } = run(390, height);
	const landedAt = new Map();
	for (const { t, glyphs } of frames) {
		glyphs.forEach((glyph, index) => {
			assert.ok(glyph.y <= height, `glyph ${index} below the screen at t=${t}`);
			if (glyph.landed) {
				const first = landedAt.get(index);
				if (first) assert.equal(glyph.y, first.y, `glyph ${index} moved after landing`);
				else {
					landedAt.set(index, { y: glyph.y, t });
					assert.equal(glyph.landedAt, t, "it remembers when it landed, to swell from there");
					assert.ok(Math.abs(glyph.y - surfaceY(rain, glyph.column, t)) < 0.5, "it lands on the pile surface");
				}
			} else if (t < glyph.spawnAt) {
				assert.ok(glyph.y < 0, "a sign not yet spawned waits above the screen");
			}
		});
	}
	assert.equal(landedAt.size, rain.glyphs.length, "by the end every sign has piled up");
	// The pile accumulates: signs land at every height, not only at the bottom.
	const ys = [...landedAt.values()].map(({ y }) => y);
	assert.ok(Math.min(...ys) < height * 0.25 && Math.max(...ys) > height * 0.75);
});


test("the old layer stays fully opaque while the pile rises, then fades to nothing without a line", () => {
	assert.equal(oldLayerOpacity(0), 1);
	assert.equal(oldLayerOpacity(DOLLAR_RAIN_RISE_MS / 2), 1);
	assert.equal(oldLayerOpacity(DOLLAR_RAIN_RISE_MS), 1);
	const middle = oldLayerOpacity((DOLLAR_RAIN_RISE_MS + DOLLAR_RAIN_DURATION_MS) / 2);
	assert.ok(middle > 0 && middle < 1, `fading: ${middle}`);
	assert.equal(oldLayerOpacity(DOLLAR_RAIN_DURATION_MS), 0);
	assert.equal(oldLayerOpacity(DOLLAR_RAIN_DURATION_MS + 100), 0);
	let previous = 1;
	for (let t = 0; t <= DOLLAR_RAIN_DURATION_MS; t += 10) {
		assert.ok(oldLayerOpacity(t) <= previous, `never gets more opaque (t=${t})`);
		previous = oldLayerOpacity(t);
	}
});

test("what no longer applies is gone: no solid flood, no canvas cover alpha", () => {
	assert.equal(dollarRainModule.floodAlpha, undefined);
	assert.equal(dollarRainModule.dollarRainAlpha, undefined);
	assert.equal(dollarRainModule.DOLLAR_RAIN_SWITCH_AT_MS, undefined);
});

test("mask images: the full layer first, then one SVG \"$\" data URI per sign", () => {
	const rain = createDollarRain({ width: 1440, height: 900, random: seeded() });
	const images = dollarMaskImages(rain);
	assert.equal(images.length, rain.glyphs.length + 1);
	assert.equal(images[0], "linear-gradient(#000, #000)");
	for (const image of images.slice(1)) {
		assert.match(image, /^url\("data:image\/svg\+xml,[^"]+"\)$/);
		const svg = decodeURIComponent(image.slice('url("data:image/svg+xml,'.length, -2));
		assert.match(svg, /<svg[^>]*viewBox="[^"]+"/);
		assert.match(svg, /<text[^>]*font-weight="900"/, "thick signs");
		assert.match(svg, /<text[^>]*text-anchor="middle"/);
		assert.match(svg, /sans-serif/);
		assert.match(svg, />\$<\/text>/);
		// Thicker, still without a visible border: the stroke is the same opaque mask color as the fill,
		// so it only fattens the window's shape.
		assert.match(svg, /<text[^>]*fill="#000"/);
		assert.match(svg, /<text[^>]*stroke="#000"[^>]*stroke-width="(\d+)"/);
		assert.ok(Number(svg.match(/stroke-width="(\d+)"/)[1]) >= 6);
	}
	// A few baked tilts (constant over time), not one per sign.
	const distinct = new Set(images.slice(1));
	assert.ok(distinct.size >= 3 && distinct.size <= 4, `rotation variants: ${distinct.size}`);
	assert.deepEqual(dollarMaskImages(rain), images, "deterministic");
});

test("mask composites: the full layer minus the union of the signs", () => {
	assert.deepEqual(dollarMaskComposites(1), ["subtract"]);
	const composites = dollarMaskComposites(5);
	assert.equal(composites.length, 5);
	assert.deepEqual(composites, ["subtract", "add", "add", "add", "add"]);
	const rain = createDollarRain({ width: 390, height: 844, random: seeded() });
	assert.equal(dollarMaskComposites(rain.glyphs.length + 1).length, dollarMaskImages(rain).length);
});

const parsePairs = (value) => value.split(",").map((pair) => pair.trim().split(/\s+/));
const px = (token) => {
	assert.match(token, /^-?\d+(\.\d+)?px$/, token);
	return Number.parseFloat(token);
};

test("keyframes: precomputed from the simulation, one layer per sign plus the full layer", () => {
	const rain = createDollarRain({ width: 1440, height: 900, random: seeded() });
	const before = JSON.stringify(rain);
	const frames = buildDollarRainKeyframes(rain);
	assert.equal(JSON.stringify(rain), before, "the rain it is given is not mutated");
	assert.ok(frames.length >= 24 && frames.length <= 30, `samples: ${frames.length}`);
	assert.equal(frames[0].offset, 0);
	assert.equal(frames.at(-1).offset, 1);
	for (let index = 1; index < frames.length; index += 1) {
		assert.ok(frames[index].offset > frames[index - 1].offset, "offsets strictly increase");
	}
	const layers = rain.glyphs.length + 1;
	for (const frame of frames) {
		const positions = parsePairs(frame.maskPosition);
		const sizes = parsePairs(frame.maskSize);
		assert.equal(positions.length, layers);
		assert.equal(sizes.length, layers);
		assert.deepEqual(positions[0], ["0px", "0px"], "the first layer is always the full one");
		assert.deepEqual(sizes[0], ["100%", "100%"], "the first layer is always the full one");
		positions.slice(1).forEach(([x, y]) => (px(x), px(y)));
	}
	assert.deepEqual(buildDollarRainKeyframes(rain), frames, "deterministic");
});

test("keyframes: nothing is a hole at the start, every sign swells past its base size by the end", () => {
	const rain = createDollarRain({ width: 1440, height: 900, random: seeded() });
	const frames = buildDollarRainKeyframes(rain);
	for (const [width, height] of parsePairs(frames[0].maskSize).slice(1)) {
		assert.equal(width, "0px");
		assert.equal(height, "0px");
	}
	const last = parsePairs(frames.at(-1).maskSize).slice(1);
	rain.glyphs.forEach((glyph, index) => {
		const baseWidth = glyph.size * DOLLAR_BOX_WIDTH;
		const baseHeight = glyph.size * DOLLAR_BOX_HEIGHT;
		assert.ok(px(last[index][0]) > baseWidth, `sign ${index} wider than its base`);
		assert.ok(px(last[index][1]) > baseHeight, `sign ${index} taller than its base`);
	});
});

test("keyframes: a spawned sign never shrinks, and its size matches the simulation", () => {
	const rain = createDollarRain({ width: 390, height: 844, random: seeded() });
	const frames = buildDollarRainKeyframes(rain);
	const widths = frames.map((frame) => parsePairs(frame.maskSize).slice(1).map(([w]) => px(w)));
	rain.glyphs.forEach((glyph, index) => {
		let previous = 0;
		for (const row of widths) {
			assert.ok(row[index] >= previous - 1e-6, `sign ${index} shrank`);
			previous = row[index];
		}
	});
	// Mid-way, a sign that already fell is bigger than one still falling.
	const mid = frames.find((frame) => frame.offset >= 0.5);
	assert.ok(mid, "there is a mid sample");
	const replay = createDollarRain({ width: 390, height: 844, random: seeded() });
	for (const frame of frames) {
		stepDollarRain(replay, frame.offset * DOLLAR_RAIN_DURATION_MS);
		if (frame === mid) break;
	}
	const midSizes = parsePairs(mid.maskSize).slice(1).map(([w]) => px(w));
	replay.glyphs.forEach((glyph, index) => {
		const expected = glyph.size * DOLLAR_BOX_WIDTH * glyphScale(glyph, mid.offset * DOLLAR_RAIN_DURATION_MS);
		if (glyph.spawnAt < mid.offset * DOLLAR_RAIN_DURATION_MS) {
			assert.ok(Math.abs(midSizes[index] - expected) < 0.05, `sign ${index}: ${midSizes[index]} vs ${expected}`);
		}
	});
});

test("keyframes: the opacity of every frame is the old-layer opacity function", () => {
	const rain = createDollarRain({ width: 1440, height: 900, random: seeded() });
	for (const frame of buildDollarRainKeyframes(rain)) {
		assert.equal(frame.opacity, oldLayerOpacity(frame.offset * DOLLAR_RAIN_DURATION_MS));
	}
	const frames = buildDollarRainKeyframes(rain);
	assert.equal(frames[0].opacity, 1);
	assert.equal(frames.at(-1).opacity, 0);
});

test("the effect is a View Transition with a mask, scoped by a class, with no canvas", async () => {
	const effect = await readFile(new URL("../src/client/theme/dollarRainEffect.ts", import.meta.url), "utf8");
	const css = await readFile(new URL("../src/client/dark-mode.css", import.meta.url), "utf8");
	assert.match(effect, /startViewTransition/);
	assert.match(effect, /OLD_LAYER = "::view-transition-old\(root\)"/);
	// The motion is a CSS @keyframes rule (WebKit ignores WAAPI animations on view-transition pseudo-elements).
	assert.doesNotMatch(effect, /pseudoElement|\.animate\(/);
	assert.match(effect, /@keyframes|dollarRainKeyframesCss/);
	assert.match(effect, /theme-dollar-rain-active/);
	assert.match(effect, /mask-composite/);
	assert.doesNotMatch(effect, /createElement\("canvas"\)|getContext\(/);
	assert.doesNotMatch(css, /\.theme-dollar-rain\s*\{/, "the canvas rule is gone");
	const theme = await readFile(new URL("../src/client/theme/theme.ts", import.meta.url), "utf8");
	assert.doesNotMatch(theme, /THEME_CANVAS_COLORS/);
});

test("density thins the rain for weaker devices, and the fewer signs grow to keep filling the gaps", () => {
	const full = createDollarRain({ width: 390, height: 844, random: seeded() });
	const same = createDollarRain({ width: 390, height: 844, random: seeded(), density: 1 });
	assert.deepEqual(same.glyphs, full.glyphs, "density 1 is the default");
	const half = createDollarRain({ width: 390, height: 844, random: seeded(), density: 0.5 });
	assert.equal(half.glyphs.length, Math.round(full.glyphs.length / 2));
	assert.ok(half.glyphs.length >= 7);
	const share = Math.sqrt(coverBoost(390, 844, half.glyphs.length));
	assert.ok(share > 1.1, `half the signs, each one bigger: ${share}`);
	for (const glyph of half.glyphs) {
		assert.ok(glyph.size >= 110 * share - 1e-9 && glyph.size <= 170 * share + 1e-9, `size ${glyph.size}`);
		assert.ok(Math.abs(glyph.swellMax - 2.6 * share) < 1e-9);
	}
	const bigHalf = createDollarRain({ width: 5120, height: 2880, random: seeded(), density: 0.5 });
	assert.equal(bigHalf.glyphs.length, 23, "half of the 45 cap");
	assert.equal(createDollarRain({ width: 390, height: 844, density: 0 }).glyphs.length, 0);
});

test("mask images use the cached bitmap sprites of each variant when they are ready", () => {
	const rain = createDollarRain({ width: 1440, height: 900, random: seeded() });
	const sprites = ["blob:a", "blob:b", "blob:c", "blob:d"];
	const images = dollarMaskImages(rain, sprites);
	assert.equal(images.length, rain.glyphs.length + 1, "the full layer plus one per sign");
	assert.equal(images[0], "linear-gradient(#000, #000)");
	rain.glyphs.forEach((glyph, index) => assert.equal(images[index + 1], `url("${sprites[glyph.variant]}")`));
	assert.ok(images.slice(1).every((image) => !image.includes("data:image/svg+xml")), "no SVG text left to re-rasterize");
	// A missing sprite (not rendered yet) falls back to the SVG data URI of that variant only.
	const partial = dollarMaskImages(rain, ["blob:a", null, undefined, "blob:d"]);
	rain.glyphs.forEach((glyph, index) => {
		if (glyph.variant === 0 || glyph.variant === 3) assert.equal(partial[index + 1], `url("${sprites[glyph.variant]}")`);
		else assert.match(partial[index + 1], /^url\("data:image\/svg\+xml,/);
	});
	assert.deepEqual(dollarMaskImages(rain, []), dollarMaskImages(rain), "no sprites is the SVG look");
});

const MAX_BOX = DOLLAR_SPRITE_SPEC.maxBoxCssPx;

test("sprite width buckets follow the device pixel ratio and stay bounded", () => {
	// Sharp enough for the biggest boosted sign (a desktop at 1x), still capped at 512.
	assert.equal(spriteWidthBucket(1, MAX_BOX), 512);
	assert.equal(spriteWidthBucket(2, MAX_BOX), 512);
	assert.equal(spriteWidthBucket(3, MAX_BOX), 512, "capped");
	assert.equal(spriteWidthBucket(0.5, MAX_BOX), 256);
	assert.equal(spriteWidthBucket(Number.NaN, MAX_BOX), spriteWidthBucket(1, MAX_BOX));
	assert.equal(spriteWidthBucket(0, MAX_BOX), spriteWidthBucket(1, MAX_BOX));
	assert.notEqual(spriteKey(0, 512), spriteKey(1, 512));
	assert.notEqual(spriteKey(0, 512), spriteKey(0, 384));
});

test("the sprite cache renders each variant once per bucket and hands out object URLs", async () => {
	const rendered = [];
	const urls = [];
	const revoked = [];
	const cache = createSpriteCache({
		render: async (variant, width) => {
			rendered.push(`${variant}@${width}`);
			return { variant, width };
		},
		createUrl: (blob) => {
			const url = `blob:fake/${blob.variant}-${blob.width}`;
			urls.push(url);
			return url;
		},
		revokeUrl: (url) => revoked.push(url),
		variants: 4,
	});
	assert.deepEqual(cache.urlsFor(512), [null, null, null, null], "nothing is ready before warming");
	await Promise.all([cache.warm(512), cache.warm(512)]);
	assert.equal(rendered.length, 4, "concurrent warm-ups share the same work");
	assert.deepEqual(cache.urlsFor(512), ["blob:fake/0-512", "blob:fake/1-512", "blob:fake/2-512", "blob:fake/3-512"]);
	await cache.warm(512);
	assert.equal(rendered.length, 4, "a warm cache renders nothing");
	assert.deepEqual(cache.urlsFor(384), [null, null, null, null], "another bucket is a different entry");
	await cache.warm(384);
	assert.equal(rendered.length, 8);
	assert.equal(cache.urlFor(2, 384), "blob:fake/2-384");
	assert.deepEqual(revoked, [], "URLs live as long as the cache");
	cache.clear();
	assert.deepEqual(revoked.sort(), urls.sort(), "dropping the cache revokes every URL");
	assert.deepEqual(cache.urlsFor(512), [null, null, null, null]);
});

test("a sprite that cannot be rendered stays null and does not break the others", async () => {
	const cache = createSpriteCache({
		render: async (variant) => (variant === 1 ? null : { variant }),
		createUrl: (blob) => `blob:ok/${blob.variant}`,
		revokeUrl: () => {},
		variants: 3,
	});
	await cache.warm(256);
	assert.deepEqual(cache.urlsFor(256), ["blob:ok/0", null, "blob:ok/2"]);
	const throwing = createSpriteCache({
		render: async () => {
			throw new Error("no canvas");
		},
		createUrl: () => "blob:never",
		revokeUrl: () => {},
		variants: 2,
	});
	await throwing.warm(256);
	assert.deepEqual(throwing.urlsFor(256), [null, null]);
});

test("keyframes CSS: one @keyframes rule with every sample, signs collapsed in the first frame", () => {
	const rain = createDollarRain({ width: 390, height: 844, random: seeded() });
	const frames = buildDollarRainKeyframes(rain);
	const css = dollarRainKeyframesCss("theme-dollar-rain-1", frames);
	assert.match(css, /^@keyframes theme-dollar-rain-1 \{/);
	const blocks = [...css.matchAll(/(\d+(?:\.\d+)?)% \{ mask-position: ([^;]+); mask-size: ([^;]+); opacity: ([\d.]+); \}/g)];
	assert.equal(blocks.length, frames.length);
	assert.equal(Number(blocks[0][1]), 0);
	assert.equal(Number(blocks.at(-1)[1]), 100);
	blocks.forEach((block, index) => {
		assert.equal(block[2], frames[index].maskPosition);
		assert.equal(block[3], frames[index].maskSize);
		assert.ok(Math.abs(Number(block[4]) - frames[index].opacity) <= 0.005, "opacity rounded to 2 decimals");
		if (index) assert.ok(Number(block[1]) > Number(blocks[index - 1][1]), "percentages strictly increase");
	});
	for (const [width, height] of parsePairs(blocks[0][3]).slice(1)) assert.deepEqual([width, height], ["0px", "0px"]);
	assert.equal(css.split("{").length - 1, frames.length + 1, "balanced braces");
	assert.equal(css.split("}").length - 1, frames.length + 1, "balanced braces");
	assert.deepEqual(dollarRainKeyframesCss("theme-dollar-rain-1", frames), css, "deterministic");
	assert.throws(() => dollarRainKeyframesCss("bad name{}", frames), /name/);
});
