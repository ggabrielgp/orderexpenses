import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createServer } from "vite";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

let vite;
let cache;
let prompt;

test.before(async () => {
	cache = await mkdtemp(join(process.env.TMPDIR || tmpdir(), "discard-prompt-focus-"));
	vite = await createServer({
		configFile: false,
		envFile: false,
		cacheDir: cache,
		optimizeDeps: { noDiscovery: true, include: [] },
		server: { middlewareMode: true, hmr: false, ws: false, watch: null },
	});
	prompt = await vite.ssrLoadModule("/src/client/components/dialog/DiscardChangesPrompt.tsx");
});

test.after(async () => {
	await vite?.close();
	if (cache) await rm(cache, { recursive: true, force: true });
});

const button = (name) => ({ name });

test("S3: Tab and Shift+Tab cycle between Seguir editando and Descartar and never leave the prompt", () => {
	const keep = button("keep");
	const discard = button("discard");
	const target = (shiftKey, active) => prompt.resolvePromptTabTarget({ shiftKey, active, first: keep, last: discard });

	// Moving inside the pair is left to the browser.
	assert.equal(target(false, keep), null);
	assert.equal(target(true, discard), null);
	// Leaving either end wraps around.
	assert.equal(target(false, discard), keep);
	assert.equal(target(true, keep), discard);
	// Focus that already escaped the prompt is pulled back in the direction of travel.
	assert.equal(target(false, button("field")), keep);
	assert.equal(target(true, button("field")), discard);
	assert.equal(target(false, null), keep);
});

test("S3: focus returns to the element focused before the prompt, falling back to the dialog title", () => {
	const body = { name: "body" };
	const title = button("title");
	const input = { name: "input", isConnected: true, ownerDocument: { body } };
	const restore = (previous) => prompt.resolvePromptFocusRestore({ previous, fallback: title });

	assert.equal(restore(input), input);
	assert.equal(restore({ ...input, isConnected: false }), title, "a removed element cannot take focus");
	const documentBody = { isConnected: true, ownerDocument: {} };
	documentBody.ownerDocument.body = documentBody;
	assert.equal(restore(documentBody), title, "the document body is not a useful place");
	assert.equal(restore(null), title);
});

test("S3: the prompt wires the Tab trap and the focus memory", async () => {
	const src = await read("src/client/components/dialog/DiscardChangesPrompt.tsx");
	assert.match(src, /onKeyDown=\{/);
	assert.match(src, /resolvePromptTabTarget\(/);
	assert.match(src, /resolvePromptFocusRestore\(/);
});
