// The sample run: playing without the phone, on a simulated pulse you can push with P.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MockSignal, PulseTracker, PANIC_RISE, TENSION_RISE } from "../public/src/signals.js";

function runMock(mock, seconds, startMs) {
  let now = startMs;
  for (let t = 0; t < seconds; t += 0.1) {
    now += 100;
    mock.update(0.1, now);
  }
  return now;
}

test("holding P pushes the sample pulse up, and letting go settles it back to resting", () => {
  const keys = new Set();
  const mock = new MockSignal(new PulseTracker(), { restingBpm: 70, keys });
  keys.add("p");
  let now = runMock(mock, 4, 0);
  assert.ok(mock.panicking);
  assert.equal(mock.target, 70 + PANIC_RISE);
  assert.ok(mock.current > 90, `pulse only reached ${mock.current}`);
  keys.delete("p");
  now = runMock(mock, 3, now);
  assert.ok(mock.target < 70 + PANIC_RISE && mock.target > 70, "calming down takes a while");
  runMock(mock, 10, now);
  assert.equal(mock.target, 70);
  assert.ok(!mock.panicking);
});

test("scares jolt the sample pulse but it always settles back to resting", () => {
  const mock = new MockSignal(new PulseTracker(), { restingBpm: 70, keys: new Set() });
  let now = 0;
  for (let i = 0; i < 3; i++) {
    mock.startle();
    assert.ok(mock.target > 85, "a scare jolts the pulse");
    now = runMock(mock, 8, now);
  }
  now = runMock(mock, 30, now);
  assert.equal(mock.target, 70, "three scares leave nothing behind");
  assert.ok(Math.abs(mock.current - 70) < 1);
});

test("in-game tension drives the sample pulse up, and easing off brings it down", () => {
  const mock = new MockSignal(new PulseTracker(), { restingBpm: 70, keys: new Set() });
  mock.setTension(1);
  let now = runMock(mock, 2, 0);
  assert.ok(mock.target > 85 && mock.target < 100, `rises over a few seconds, got ${mock.target}`);
  now = runMock(mock, 4, now);
  assert.equal(mock.target, 70 + TENSION_RISE);
  mock.setTension(0);
  now = runMock(mock, 2, now);
  assert.ok(mock.target > 80, "calming down is slower than getting worked up");
  runMock(mock, 10, now);
  assert.equal(mock.target, 70);
});

test("the sample pulse feeds the tracker like the phone does", () => {
  const tracker = new PulseTracker();
  const mock = new MockSignal(tracker, { keys: new Set() });
  runMock(mock, 6, 0);
  assert.ok(tracker.smoothed > 60 && tracker.smoothed < 85);
});

test("with no camera sending, Enter starts a short sample calibration, then the HUD tracks the three level steps", async () => {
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
    location: { protocol: "http:", host: "localhost" },
    WebSocket: class {},
    Image: class { naturalWidth = 1536; naturalHeight = 1024; },
    addEventListener() {},
    requestAnimationFrame() {},
  });
  await import("../public/src/game.js");
  const hb = browser.__hb;
  assert.equal(hb.state.mode, "title");
  hb.press("enter"); // no camera has sent anything, so this is the same as T
  assert.equal(hb.state.mode, "calibrate");
  assert.ok(hb.sample, "the sample pulse is in use");
  hb.step(9);
  assert.equal(hb.state.mode, "intro", "the sample calibration takes seconds, not 20");
  hb.step(5);
  assert.equal(hb.state.mode, "play");
  assert.equal(hb.objectiveStep, 0);
  const { core } = hb.level;
  Object.assign(hb.state.player, { x: core.x, y: core.y });
  hb.step(0.1);
  assert.equal(hb.objectiveStep, 1, "the alarm step lights up as soon as the core is taken");
  hb.state.lockdown = 0;
  hb.state.alarmIn = 0;
  assert.equal(hb.objectiveStep, 2);
});

test("with no game server (a static web demo), the live signal reports it and backs off", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sockets = [];
  globalThis.location = { protocol: "https:", host: "example.test" };
  globalThis.WebSocket = class { constructor() { sockets.push(this); } };
  return import("../public/src/signals.js").then(({ LiveSignal }) => {
    const live = new LiveSignal(new PulseTracker());
    assert.equal(live.serverMissing, false);
    sockets.at(-1).onclose();
    t.mock.timers.tick(1000);
    sockets.at(-1).onclose();
    assert.equal(live.serverMissing, true);
    const before = sockets.length;
    t.mock.timers.tick(1000);
    assert.equal(sockets.length, before, "no retry spam once the server is known to be missing");
    t.mock.timers.tick(9000);
    assert.equal(sockets.length, before + 1);
    sockets.at(-1).onopen();
    assert.equal(live.serverMissing, false, "a server that turns up later is used");
  });
});
