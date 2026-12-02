import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const channel = (value) => {
	const c = value / 255;
	return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const expand = (hex) => (hex.length === 4 ? `#${[...hex.slice(1)].map((c) => c + c).join("")}` : hex);
const luminance = (value) => {
	const hex = expand(value);
	const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(hex.slice(i, i + 2), 16)));
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
};

test("S3: the dark-mode Descartar button meets WCAG AA text contrast", async () => {
	const css = await read("src/client/modal-sheet.css");
	const rule = css.match(/:root\[data-theme="dark"\] \.sheet-discard-confirm\s*\{([^}]*)\}/)?.[1];
	assert.ok(rule, "dark mode overrides .sheet-discard-confirm");
	const background = rule.match(/background:\s*(#[0-9a-fA-F]{3,6})\s*;/)?.[1];
	const color = rule.match(/(?:^|[\s;])color:\s*(#[0-9a-fA-F]{3,6})\s*;/)?.[1];
	assert.ok(background && color, "dark Descartar sets an explicit background and text colour");
	assert.ok(contrast(background, color) >= 4.5, `contrast ${contrast(background, color).toFixed(2)}:1 must be at least 4.5:1`);
	assert.equal(background.toLowerCase(), "#c4483a");
	assert.equal(expand(color).toLowerCase(), "#ffffff");
});
