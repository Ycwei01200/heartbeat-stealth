// In the game: a replayed recording drives calibration and play, and is labelled as a replay.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("in the game: the example recording replays, labelled synthetic, never as a live camera", async () => {
  const gradient = { addColorStop() {} };
  const texts = [];
  const context = new Proxy({
    createRadialGradient: () => gradient,
    createLinearGradient: () => gradient,
    measureText: (str) => ({ width: String(str).length * 7 }),
    fillText: (str) => texts.push(String(str)),
  }, { get: (target, key) => target[key] ?? (() => {}) });
  const canvas = { getContext: () => context };
  const browser = {};
  const sent = [];
  Object.assign(globalThis, {
    window: browser,
    document: { getElementById: () => canvas, createElement: () => canvas },
    location: { protocol: "http:", host: "localhost", search: "" },
    WebSocket: class { send(m) { sent.push(m); } },
    Image: class { naturalWidth = 1536; naturalHeight = 1024; },
    addEventListener() {},
    requestAnimationFrame() {},
  });
  await import("../public/src/game.js");
  const hb = browser.__hb;
  const text = readFileSync(new URL("../public/recordings/example-session.jsonl", import.meta.url), "utf8");
  assert.equal(hb.useReplay(text), true);
  assert.equal(hb.state.mode, "calibrate");
  assert.deepEqual(hb.replay, { synthetic: true });
  assert.equal(hb.sample, false);
  hb.step(1);
  assert.ok(texts.includes("CAMERA CHECK · REPLAY"));
  assert.ok(texts.some((t) => t.startsWith("REPLAY · synthetic example recording")), "the badge says what it is");
  assert.equal(hb.cameraCheck().chest.state, "bad", "the recorded 'chest not in view' hint shows on the camera check");
  hb.step(30);
  assert.notEqual(hb.state.mode, "calibrate", "calibration finishes on the recorded pulse");
  assert.ok(hb.tracker.calibratedBaseline > 60 && hb.tracker.calibratedBaseline < 90);
  hb.press("enter");
  hb.step(2);
  assert.equal(hb.state.mode, "play");
  const report = hb.report();
  assert.equal(report.source, "Replay of a synthetic example recording");
  assert.equal(sent.length, 0, "nothing is sent to a server while replaying");
});
