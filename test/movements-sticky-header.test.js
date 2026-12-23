import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("desktop movements table headers stick beneath the top navbar", async () => {
	const css = await read("src/client/apple-bubble.css");
	assert.match(css, /--sticky-table-top:\s*calc\(var\(--layout-header-height\) \+ 1px\)/);
	assert.match(css, /body:has\(\.react-shell\)\s*\{[^}]*overflow-x:\s*clip/);
	assert.match(
		css,
		/\.react-movements-page \.react-movements-view \.react-movements-table-card\s*\{[^}]*overflow:\s*clip/,
	);
	const desktop = css.slice(css.indexOf("@media (min-width: 761px)"));
	assert.match(desktop, /\.react-movements-table-wrapper\s*\{[^}]*overflow:\s*visible/);
	assert.match(
		desktop,
		/\.react-movements-table thead th\s*\{[^}]*position:\s*sticky;[^}]*top:\s*var\(--sticky-table-top\);[^}]*z-index:\s*4;[^}]*background:\s*var\(--color-surface\)/,
	);
	assert.match(desktop, /border-bottom:\s*1px solid var\(--color-line-strong\)/);
	assert.match(css, /@media \(min-width: 761px\) and \(max-width: 800px\)[\s\S]*--sticky-table-top:\s*calc\(var\(--layout-header-height\) \+ 48px\)/);
});

test("sticky movements headers keep an opaque dark surface and hairline", async () => {
	const css = await read("src/client/dark-mode.css");
	assert.match(
		css,
		/:root\[data-theme="dark"\] \.react-movements-page \.react-movements-view \.react-movements-table thead th\s*\{[^}]*background:\s*var\(--color-surface\);[^}]*border-bottom-color:\s*var\(--color-line-strong\)/,
	);
	const main = await read("src/client/main.tsx");
	assert.ok(main.indexOf("./apple-bubble.css") > main.indexOf("./identity-b.css"));
	assert.ok(main.indexOf("./dark-mode.css") > main.indexOf("./apple-bubble.css"));
});

test("mobile movements keep the card list and do not depend on the desktop table header", async () => {
	const css = await read("src/client/dashboard-mobile-content.css");
	assert.match(css, /@media \(max-width: 760px\)[\s\S]*\.react-movements-table-wrapper\s*\{\s*display:\s*none/);
	assert.match(css, /\.react-mobile-movements\s*\{\s*display:\s*grid/);
});
