import assert from "node:assert/strict";
import test from "node:test";
import {
	classifyDevice,
	createJankWatchdog,
	currentDegradationSteps,
	degradeTier,
	dollarRainDensity,
	effectiveDollarRainTier,
	readDeviceInfo,
	recordDollarRainJank,
	resetDollarRainDegradation,
	usesDollarRain,
} from "../src/client/theme/dollarRainTier.ts";

// The "$" rain scales itself to the device: normal hardware gets the full rain, weak hardware about
// half the signs, very weak hardware (or "save data") skips it and gets the plain CSS crossfade. A
// watchdog gives up on a rain that visibly janks and remembers it for the rest of the session.

const phone = { hardwareConcurrency: 8, deviceMemory: 8, saveData: false, screenWidth: 390, screenHeight: 844, devicePixelRatio: 3 };

test("a capable device gets the full rain, and unknown hardware is assumed capable", () => {
	assert.equal(classifyDevice(phone), "normal");
	assert.equal(classifyDevice({}), "normal");
	assert.equal(classifyDevice({ hardwareConcurrency: 6 }), "normal");
	assert.equal(classifyDevice({ deviceMemory: 8 }), "normal");
	assert.equal(classifyDevice({ hardwareConcurrency: 4.5 }), "normal");
});

test("up to 4 cores or 4 GB is the low tier", () => {
	assert.equal(classifyDevice({ hardwareConcurrency: 4 }), "low");
	assert.equal(classifyDevice({ hardwareConcurrency: 3 }), "low");
	assert.equal(classifyDevice({ deviceMemory: 4 }), "low");
	assert.equal(classifyDevice({ hardwareConcurrency: 8, deviceMemory: 3 }), "low");
	assert.equal(classifyDevice({ hardwareConcurrency: 4, deviceMemory: 16 }), "low");
});

test("up to 2 cores, up to 2 GB or save-data skips the rain entirely", () => {
	// Few cores alone (Safari/Firefox report no deviceMemory, iPhones may report few cores): keep a
	// lighter rain; the watchdog still protects a device that really struggles.
	assert.equal(classifyDevice({ hardwareConcurrency: 2 }), "low");
	assert.equal(classifyDevice({ hardwareConcurrency: 1 }), "low");
	assert.equal(classifyDevice({ hardwareConcurrency: 2, deviceMemory: 4 }), "very-low");
	assert.equal(classifyDevice({ deviceMemory: 2 }), "very-low");
	assert.equal(classifyDevice({ deviceMemory: 0.5 }), "very-low");
	assert.equal(classifyDevice({ saveData: true }), "very-low");
	assert.equal(classifyDevice({ ...phone, saveData: true }), "very-low");
	assert.equal(classifyDevice({ ...phone, hardwareConcurrency: 2 }), "very-low");
});

test("a huge screen on modest hardware is at least the low tier, and never lowers a weaker verdict", () => {
	const huge = { screenWidth: 3840, screenHeight: 2160, devicePixelRatio: 1 };
	assert.equal(classifyDevice({ ...huge, hardwareConcurrency: 6 }), "low");
	assert.equal(classifyDevice(huge), "low", "unknown cores on a 4K screen");
	assert.equal(classifyDevice({ ...huge, hardwareConcurrency: 16 }), "normal", "plenty of cores copes with it");
	assert.equal(classifyDevice({ ...huge, hardwareConcurrency: 2, deviceMemory: 4 }), "very-low");
	assert.equal(classifyDevice({ screenWidth: 1440, screenHeight: 900, devicePixelRatio: 2, hardwareConcurrency: 6 }), "normal");
});

test("each tier maps to a sign density, and only the very-low tier skips the rain", () => {
	assert.equal(dollarRainDensity("normal"), 1);
	assert.equal(dollarRainDensity("low"), 0.5);
	assert.equal(dollarRainDensity("very-low"), 0);
	assert.equal(usesDollarRain("normal"), true);
	assert.equal(usesDollarRain("low"), true);
	assert.equal(usesDollarRain("very-low"), false);
});

test("degrading steps down one tier at a time and stops at the fallback", () => {
	assert.equal(degradeTier("normal"), "low");
	assert.equal(degradeTier("low"), "very-low");
	assert.equal(degradeTier("very-low"), "very-low");
	assert.equal(degradeTier("normal", 2), "very-low");
	assert.equal(degradeTier("normal", 0), "normal");
});

test("a recorded jank lowers the tier of every later switch of the session", () => {
	resetDollarRainDegradation();
	assert.equal(currentDegradationSteps(), 0);
	assert.equal(effectiveDollarRainTier(phone), "normal");
	recordDollarRainJank();
	assert.equal(currentDegradationSteps(), 1);
	assert.equal(effectiveDollarRainTier(phone), "low");
	recordDollarRainJank();
	assert.equal(effectiveDollarRainTier(phone), "very-low");
	recordDollarRainJank();
	assert.equal(currentDegradationSteps(), 2, "it does not count past the fallback");
	assert.equal(effectiveDollarRainTier({ hardwareConcurrency: 4 }), "very-low");
	resetDollarRainDegradation();
	assert.equal(effectiveDollarRainTier(phone), "normal");
});

test("reading the device info tolerates every missing API", () => {
	assert.deepEqual(readDeviceInfo({}, undefined), {
		hardwareConcurrency: undefined,
		deviceMemory: undefined,
		saveData: false,
		screenWidth: undefined,
		screenHeight: undefined,
		devicePixelRatio: undefined,
	});
	const info = readDeviceInfo(
		{ hardwareConcurrency: 4, deviceMemory: 2, connection: { saveData: true } },
		{ width: 360, height: 780 },
		3,
	);
	assert.deepEqual(info, { hardwareConcurrency: 4, deviceMemory: 2, saveData: true, screenWidth: 360, screenHeight: 780, devicePixelRatio: 3 });
	assert.equal(readDeviceInfo({ hardwareConcurrency: "x", deviceMemory: -1, connection: { saveData: "yes" } }, { width: 0, height: NaN }).saveData, false);
	assert.equal(readDeviceInfo({ hardwareConcurrency: "x" }, undefined).hardwareConcurrency, undefined);
	assert.equal(readDeviceInfo({ deviceMemory: -1 }, undefined).deviceMemory, undefined);
});

test("watchdog: smooth frames never trip it, and the first frame is ignored", () => {
	const watchdog = createJankWatchdog();
	assert.equal(watchdog.observe(900), false, "the very first delta includes the animation start-up");
	for (let index = 0; index < 60; index += 1) assert.equal(watchdog.observe(index % 2 ? 17 : 34), false);
	assert.equal(watchdog.observe(100), false, "exactly 100 ms is not over the limit");
	assert.equal(watchdog.observe(100), false);
});

test("watchdog: two consecutive frames over 100 ms trip it, a single one does not", () => {
	const watchdog = createJankWatchdog();
	watchdog.observe(16);
	assert.equal(watchdog.observe(120), false);
	assert.equal(watchdog.observe(30), false, "a smooth frame in between resets the streak");
	assert.equal(watchdog.observe(120), false);
	assert.equal(watchdog.observe(130), true);
});

test("watchdog: one isolated slow frame (e.g. a GC pause) never trips it, however long", () => {
	const watchdog = createJankWatchdog();
	assert.equal(watchdog.observe(600), false, "the first frame includes the start-up");
	assert.equal(watchdog.observe(16), false);
	assert.equal(watchdog.observe(400), false);
	assert.equal(watchdog.observe(16), false);
	assert.equal(watchdog.observe(300), false);
	assert.equal(watchdog.observe(300), true, "two in a row do");
});
