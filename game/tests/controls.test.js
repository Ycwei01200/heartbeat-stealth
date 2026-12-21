// Fewer keys: settings for view and controls, a still head to vanish, a click to throw, and hints
// that show only when they matter.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, normalizeSettings } from "../public/src/settings.js";
import { HeadStillness, DEFAULT_STILL, BREAK_FACTOR } from "../public/src/head.js";
import { MockSignal, PulseTracker } from "../public/src/signals.js";
import { TUTORIAL_STEPS } from "../public/src/tutorial.js";
import { MANUAL_PAGES } from "../public/src/manual.js";
import { createHeadReader, headPose, readHead } from "../../laptop-camera/head.js";

test("view and controls are settings; the web demo starts on the keyboard", () => {
  assert.equal(DEFAULT_SETTINGS.view, "third");
  assert.equal(DEFAULT_SETTINGS.controls, "auto");
  assert.equal(normalizeSettings({ view: "overhead", controls: "body" }).view, "overhead");
  assert.equal(normalizeSettings({ controls: "telepathy" }).controls, "auto");
  assert.ok(!TUTORIAL_STEPS.some((s) => (s.keys ?? []).includes("K")), "no K to skip: it is a pause menu button");
  assert.ok(!MANUAL_PAGES.some((p) => p.keys.some(([k]) => k === "V" || k === "Q")), "no V or Q in the manual");
});

/** A face of `n` points centred at (cx, cy), `w` wide, optionally turned (points shifted one way). */
function face(cx, cy, w, turn = 0, n = 40) {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    const x = cx + (w / 2) * Math.cos(a);
    return { x: x + turn * w * (x > cx ? 0.3 : 0), y: cy + (w * 0.65) * Math.sin(a) };
  });
}

test("the laptop camera turns face landmarks into one head-movement number", () => {
  assert.equal(headPose([{ x: 1, y: 1 }]), null, "too few points");
  const reader = createHeadReader();
  const frames = (from, count, fn) => Array.from({ length: count }, (_, i) => ({ timestamp: (from + i) * 66_000, value: fn(from + i) }));
  // Two seconds of a still face at 15 frames a second: tiny movement, about ten messages a second.
  const still = readHead(reader, frames(1, 30, () => face(0.5, 0.5, 0.2)));
  assert.ok(still.length >= 13 && still.length <= 16, `${still.length} messages (at most one per 100 ms)`);
  assert.ok(still.at(-1).motion < 0.01, `still: ${still.at(-1).motion}`);
  assert.ok(Math.abs(still.at(-1).fps - 15.2) < 0.5);
  // Turning the head: the points shift inside the face box.
  const turning = readHead(reader, frames(31, 10, (i) => face(0.5, 0.5, 0.2, ((i - 31) % 2) * 0.5)));
  assert.ok(turning.at(-1).motion > 1, `turning: ${turning.at(-1).motion}`);
  // Sliding sideways by half a face width a second counts too, whatever the distance to the camera.
  const near = createHeadReader();
  const far = createHeadReader();
  const slide = (r, w) => readHead(r, frames(1, 20, (i) => face(0.5 + i * 0.066 * 0.5 * w, 0.5, w))).at(-1).motion;
  assert.ok(Math.abs(slide(near, 0.4) - slide(far, 0.1)) < 0.05, "measured in face widths");
  assert.deepEqual(readHead(createHeadReader(), undefined), []);
});

test("a still head for a second vanishes; a clear head turn or losing the vanish ends it", () => {
  const h = new HeadStillness();
  const feed = (from, to, motion) => {
    for (let t = from; t <= to; t += 100) h.push(motion, t, 15);
  };
  feed(0, 2000, 0.4); // fidgeting
  assert.equal(h.update(2000, false), false);
  feed(2100, 2700, 0.03);
  assert.equal(h.update(2700, false), false, "not yet a full second");
  feed(2800, 3200, 0.03);
  assert.equal(h.update(3200, false), true, "still for a second: vanish");
  assert.equal(h.update(3300, true), true);
  feed(3400, 3400, DEFAULT_STILL * 2); // a small shift is not enough to break it
  assert.equal(h.update(3400, true), true);
  feed(3500, 3500, DEFAULT_STILL * (BREAK_FACTOR + 1)); // a clear turn
  assert.equal(h.update(3500, true), false, "turning your head ends it");
  // Still again, vanished, then the game ends the vanish (no SHADOW): you must be still again.
  feed(3600, 4700, 0.03);
  assert.equal(h.update(4700, false), true);
  assert.equal(h.update(4800, true), true);
  assert.equal(h.update(4900, false), false, "SHADOW ran out: the head has to start again");
  // No head data: nothing happens.
  assert.equal(h.update(9000, false), false);
  assert.equal(h.arriving(9000), false);
});

test("calibration sets a personal still line from how much you fidget sitting still", () => {
  const h = new HeadStillness();
  h.beginCalibration();
  for (let i = 0; i < 100; i++) h.push(0.02 + (i % 10) * 0.01, i * 100, 15);
  assert.equal(h.endCalibration(), true);
  assert.ok(h.still > 0.1 && h.still < 0.2, `still line ${h.still}`);
  const short = new HeadStillness();
  short.beginCalibration();
  short.push(0.01, 0, 15);
  assert.equal(short.endCalibration(), false, "too little data keeps the default");
  assert.equal(short.still, DEFAULT_STILL);
});

test("E in a sample run acts out a still head through the same path as the camera", () => {
  const keys = new Set();
  const mock = new MockSignal(new PulseTracker(), { keys });
  const got = [];
  mock.onHead((m) => got.push(m.motion));
  mock.update(0.1, 0);
  keys.add("e");
  mock.update(0.1, 200);
  assert.ok(got[0] > 0.2 && got[1] < 0.05);
});

test("in the game: a click throws, the view and controls are settings, hints only when they matter, a still head vanishes", async () => {
  const gradient = { addColorStop() {} };
  const context = new Proxy({
    createRadialGradient: () => gradient,
    createLinearGradient: () => gradient,
    measureText: (str) => ({ width: String(str).length * 7 }),
  }, { get: (target, key) => target[key] ?? (() => {}) });
  const canvasEvents = {};
  const canvas = { getContext: () => context, style: {}, addEventListener(type, fn) { canvasEvents[type] = fn; }, requestPointerLock() { doc.pointerLockElement = canvas; } };
  const browser = {};
  const doc = { getElementById: () => canvas, createElement: () => canvas, pointerLockElement: null, exitPointerLock() { doc.pointerLockElement = null; } };
  Object.assign(globalThis, {
    window: browser,
    document: doc,
    location: { protocol: "http:", host: "localhost", search: "" },
    WebSocket: class {},
    Image: class { naturalWidth = 1536; naturalHeight = 1024; },
    addEventListener() {},
    requestAnimationFrame() {},
  });
  await import("../public/src/game.js");
  const hb = browser.__hb;
  hb.press("t");
  hb.step(9);
  hb.press("enter");
  hb.step(0.5);
  assert.equal(hb.state.mode, "play");
  hb.tutorial.skip();
  for (const k of ["v", "g", "n", "k"]) hb.press(k);
  assert.equal(hb.state.perspective, "third", "V no longer switches the view");
  assert.equal(hb.settings.muted, false, "N no longer mutes");
  hb.updateSettings({ view: "overhead" });
  assert.equal(hb.state.perspective, "overhead");
  hb.updateSettings({ view: "third" });

  // Click: the first captures the mouse, the next throws where Iona looks.
  const p = hb.state.player;
  let best = 0;
  for (let a = 0; a < Math.PI * 2; a += 0.1) {
    const reach = hb.level.castRay(p.x, p.y, a, 400);
    if (reach > best) [best, p.heading, p.facingAngle] = [reach, a, a];
  }
  canvasEvents.click({});
  assert.equal(doc.pointerLockElement, canvas, "first click captures the mouse");
  assert.equal(hb.state.pebbles, 3);
  canvasEvents.click({});
  assert.equal(hb.state.pebbles, 2, "a click throws a pebble");
  assert.equal(hb.state.stones.length, 1);
  // Where the browser refuses to lock the mouse, clicks still throw.
  doc.pointerLockElement = null;
  const lock = canvas.requestPointerLock;
  canvas.requestPointerLock = () => Promise.reject(new Error("refused"));
  canvasEvents.click({});
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(hb.state.pebbles, 2, "the click that asked for the lock throws nothing");
  canvasEvents.click({});
  assert.equal(hb.state.pebbles, 1, "after a refused lock a click throws");
  canvas.requestPointerLock = lock;
  hb.state.pebbles = 2;

  // Hints: nothing when the coast is clear; a patrol close by asks you to sneak.
  for (const g of hb.state.guards) [g.x, g.y] = [p.x + 3000, p.y + 3000];
  for (const b of hb.level.braziers) b.out = 99;
  hb.step(0.1);
  assert.equal(hb.hint, null, "no hint when nothing is near");
  const guard = hb.state.guards.find((g) => g.label?.startsWith("guard"));
  [guard.x, guard.y, guard.wait] = [p.x + Math.cos(p.heading) * 150, p.y + Math.sin(p.heading) * 150, 99];
  p.moving = true;
  assert.equal(hb.hint?.text, "Hold SHIFT to sneak past");
  hb.keys.add("shift");
  assert.equal(hb.hint?.text, "Hold C to hold your breath");
  hb.keys.delete("shift");
  p.moving = false;
  [guard.x, guard.y] = [p.x + 3000, p.y + 3000];
  // A lit brazier in reach: a hint to throw.
  const brazier = hb.level.braziers[0];
  brazier.out = 0;
  [p.x, p.y] = [brazier.x + 60, brazier.y];
  if (hb.level.lineOfSight(p.x, p.y, brazier.x, brazier.y)) assert.equal(hb.hint?.text, "Click to throw a pebble at the brazier");

  // Body controls in a sample run: hold E (a still head) for a second and Iona vanishes.
  hb.updateSettings({ controls: "body" });
  assert.equal(hb.bodyControls, true);
  hb.state.charge = 1;
  hb.state.detection = 0;
  for (const g of hb.state.guards) [g.x, g.y] = [p.x + 3000, p.y + 3000];
  hb.step(0.5);
  assert.equal(hb.state.invisible, false);
  hb.keys.add("e");
  hb.step(1.4);
  assert.equal(hb.state.invisible, true, "a still head vanishes you");
  hb.keys.add("d");
  hb.step(0.5);
  assert.equal(hb.state.invisible, true, "walking does not break it");
  hb.keys.delete("d");
  hb.keys.delete("e");
  hb.step(0.3);
  assert.equal(hb.state.invisible, false, "moving your head again brings you back");
  hb.updateSettings({ controls: "keyboard" });
  hb.keys.add("e");
  hb.step(1.5);
  assert.equal(hb.state.invisible, false, "keyboard controls ignore the head");
  hb.keys.add(" ");
  hb.step(0.1);
  assert.equal(hb.state.invisible, true, "SPACE still works");
});
