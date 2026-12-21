// Blink to throw: the camera's blinks, the double-blink gesture, and the sample-run B key.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BlinkGesture, blinkOptions, BLINK_COOLDOWN_MS } from "../public/src/blink.js";
import { MockSignal, PulseTracker } from "../public/src/signals.js";
import { createBlinkReader, readBlinks } from "../../laptop-camera/blinks.js";

const us = (ms) => ms * 1000;

test("a single ordinary blink throws nothing; two blinks close together do", () => {
  const g = new BlinkGesture();
  assert.equal(g.push(us(1000), 1000), false);
  assert.equal(g.push(us(4000), 4000), false, "3 s apart: two everyday blinks");
  assert.equal(g.push(us(4300), 4300), true, "300 ms apart: a deliberate double blink");
});

test("the same blink reported twice, or out of order, never counts as a second blink", () => {
  const g = new BlinkGesture();
  g.push(us(1000), 1000);
  assert.equal(g.push(us(1000), 1001), false, "repeat");
  assert.equal(g.push(us(900), 1002), false, "older than the last one");
  assert.equal(g.push(us(1050), 1050), false, "50 ms later is still the same blink");
  assert.equal(g.push(us(1350), 1350), true);
});

test("after a throw, blinks are ignored for the cooldown, then work again", () => {
  const g = new BlinkGesture();
  g.push(us(0), 0);
  assert.equal(g.push(us(300), 300), true);
  assert.equal(g.push(us(600), 600), false);
  assert.equal(g.push(us(900), 900), false, "a flurry of blinks cannot empty the pouch");
  const after = 300 + BLINK_COOLDOWN_MS + 100;
  g.push(us(after), after);
  assert.equal(g.push(us(after + 300), after + 300), true);
});

test("a blink that arrives much later than usual (a backlog after a stall) is dropped", () => {
  const g = new BlinkGesture();
  // The SDK clock runs 5 s ahead of the game clock with ~40 ms of delay: that is normal.
  const sdk = (ms) => us(ms + 5000);
  g.push(sdk(1000), 1040);
  g.push(sdk(5000), 5040);
  // Both blinks of this pair happened at 8.0 s but reach the game 3 s late.
  assert.equal(g.push(sdk(8000), 11000), false);
  assert.equal(g.push(sdk(8300), 11010), false);
  assert.equal(g.stale, 2);
  // Back to normal delay: works again.
  g.push(sdk(12000), 12040);
  assert.equal(g.push(sdk(12300), 12340), true);
});

test("blink settings from the page address", () => {
  assert.deepEqual(blinkOptions(""), { enabled: true, maxGapMs: 700 });
  assert.equal(blinkOptions("?blink=off").enabled, false);
  assert.equal(blinkOptions("?blinkgap=900").maxGapMs, 900);
  assert.equal(blinkOptions("?blinkgap=99999").maxGapMs, 700, "silly values are ignored");
  const slow = new BlinkGesture({ maxGapMs: 900 });
  slow.push(us(0), 0);
  assert.equal(slow.push(us(850), 850), true);
});

test("the laptop camera turns the SDK's blinking series into one event per blink", () => {
  const reader = createBlinkReader();
  const state = (t, detected) => ({ timestamp: t, detected, stable: true });
  // open, closed, closed, open, closed: two blinks start (at 200 and 500).
  assert.deepEqual(readBlinks(reader, [state(100, false), state(200, true), state(300, true), state(400, false), state(500, true)]), [200, 500]);
  // The next packet repeats the last state and then carries on: nothing is sent twice.
  assert.deepEqual(readBlinks(reader, [state(500, true), state(600, true), state(700, false)]), []);
  assert.deepEqual(readBlinks(reader, [state(800, true)]), [800]);
  assert.deepEqual(readBlinks(reader, undefined), [], "packets without face data are fine");
});

test("B in a sample run sends a double blink through the same path as the camera", () => {
  const mock = new MockSignal(new PulseTracker(), { keys: new Set() });
  const g = new BlinkGesture();
  const results = [];
  mock.onBlink((m) => results.push(g.push(m.t, 5000)));
  mock.doubleBlink(5000);
  assert.deepEqual(results, [false, true]);
});

test("in the game: B throws a pebble in a sample run, the cooldown holds, and Q still throws", async () => {
  const gradient = { addColorStop() {} };
  const context = new Proxy({
    createRadialGradient: () => gradient,
    createLinearGradient: () => gradient,
    measureText: (str) => ({ width: String(str).length * 7 }),
  }, { get: (target, key) => target[key] ?? (() => {}) });
  const canvas = { getContext: () => context };
  const browser = {};
  Object.assign(globalThis, {
    window: browser,
    document: { getElementById: () => canvas, createElement: () => canvas },
    location: { protocol: "http:", host: "localhost", search: "" },
    WebSocket: class {},
    Image: class { naturalWidth = 1536; naturalHeight = 1024; },
    addEventListener() {},
    requestAnimationFrame() {},
  });
  await import("../public/src/game.js");
  const hb = browser.__hb;
  hb.press("b");
  assert.equal(hb.state.pebbles, 3, "blinks on the title screen do nothing");
  hb.press("t");
  hb.step(9);
  hb.step(5);
  assert.equal(hb.state.mode, "play");
  // Face down the longest open line from the start, so the throw is not blocked by a wall.
  const p = hb.state.player;
  let best = 0;
  for (let a = 0; a < Math.PI * 2; a += 0.1) {
    const reach = hb.level.castRay(p.x, p.y, a, 400);
    if (reach > best) [best, p.heading, p.facingAngle] = [reach, a, a];
  }
  hb.press("b");
  assert.equal(hb.state.pebbles, 2, "a double blink throws one pebble");
  assert.equal(hb.state.stones.length, 1);
  hb.press("b");
  assert.equal(hb.state.pebbles, 2, "a second double blink inside the cooldown does nothing");
  hb.press("q");
  hb.keys.add("q");
  hb.release("q");
  assert.equal(hb.state.pebbles, 1, "the Q key throws as before");
  hb.press("h");
  assert.ok(hb.state.controlsOpen, "paused");
  hb.blink({ type: "blink", t: 1 });
  hb.blink({ type: "blink", t: 300000 });
  assert.equal(hb.state.pebbles, 1, "no blink throws while the game is paused");
});
