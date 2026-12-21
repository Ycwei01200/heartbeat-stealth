// In the game: blinks and talking still work after switching from the live camera to the
// sample pulse or a replay. The camera stamps them with SDK time (a large number); the sample
// pulse and replays stamp them with the game clock (a much smaller one), so the gestures must
// forget the camera's times when the source changes, or every later blink looks like a repeat.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const CAMERA_US = 1766300000000000; // an SDK timestamp from the laptop camera, µs

function cameraWasUsed(hb) {
  const now = performance.now();
  assert.equal(hb.blinkGesture.push(CAMERA_US, now), false);
  assert.equal(hb.blinkGesture.push(CAMERA_US + 300000, now + 300), true, "the camera's double blink throws");
  assert.equal(hb.talkGesture.push(CAMERA_US, now), true, "the camera's talking sends a voice ring");
}

function gameClockGesturesWork(hb) {
  const now = performance.now() + 5000;
  const t = Math.round(now * 1000);
  assert.equal(hb.blinkGesture.push(t, now), false);
  assert.equal(hb.blinkGesture.push(t + 250000, now), true, "a double blink on the game clock still throws");
  assert.equal(hb.talkGesture.push(t, now), true, "talking on the game clock still sends a voice ring");
}

test("in the game: blink and talk work after leaving the live camera for the sample pulse or a replay", async () => {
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
    WebSocket: class { send() {} },
    Image: class { naturalWidth = 1536; naturalHeight = 1024; },
    addEventListener() {},
    requestAnimationFrame() {},
  });
  await import("../public/src/game.js");
  const hb = browser.__hb;
  assert.equal(hb.state.mode, "title");

  // Live camera, then M on the title: the sample pulse.
  cameraWasUsed(hb);
  hb.press("m");
  assert.equal(hb.sample, true);
  gameClockGesturesWork(hb);

  // Back to the live camera, used again, then a replay.
  hb.press("m");
  assert.equal(hb.sample, false);
  cameraWasUsed(hb);
  const text = readFileSync(new URL("../public/recordings/example-session.jsonl", import.meta.url), "utf8");
  assert.equal(hb.useReplay(text), true);
  gameClockGesturesWork(hb);
});
