// Movement: the round collision body, corner assist, corridor centring and mouse orbit turning, driven through the real game loop.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chaseDistance } from "../public/src/first-person.js";

const listeners = {};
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
  document: { getElementById: () => canvas, createElement: () => canvas, pointerLockElement: null },
  location: { protocol: "http:", host: "localhost" },
  WebSocket: class {},
  Image: class { naturalWidth = 1536; naturalHeight = 1024; },
  addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
  requestAnimationFrame() {},
});
await import("../public/src/game.js");
const hb = browser.__hb;
hb.press("t");
hb.step(9);

function startLevel(index) {
  hb.loadLevel(index);
  hb.step(4.5);
  for (const g of hb.state.guards) g.dormant = true; // movement only: no one to get caught by
  for (const g of hb.state.guards) g.sees = () => 0;
}

function walk(seconds, ...ks) {
  ks.forEach((k) => hb.keys.add(k));
  hb.step(seconds);
  ks.forEach((k) => hb.keys.delete(k));
}

for (const level of [0, 1, 2]) {
  test(`level ${level + 1}: walking the route with a sloppy aim never gets stuck on a wall`, () => {
    startLevel(level);
    const p = hb.state.player;
    const route = hb.level.path(p, hb.level.core);
    let i = 0;
    let stuck = 0;
    for (let n = 0; n < 600 && i < route.length; n++) {
      const w = route[i];
      if (Math.hypot(w.x - p.x, w.y - p.y) < 14) {
        i++;
        continue;
      }
      // Aim up to 26° off the waypoint, alternating sides, like a player correcting by hand.
      p.heading = Math.atan2(w.y - p.y, w.x - p.x) + (n % 2 ? 0.45 : -0.45);
      const before = { x: p.x, y: p.y };
      walk(0.1, "w");
      if (Math.hypot(p.x - before.x, p.y - before.y) < 2) stuck++;
    }
    assert.equal(i, route.length, `stopped at waypoint ${i} of ${route.length}`);
    assert.equal(stuck, 0);
  });
}

test("the player never ends up inside a wall, even pushing straight into corners", () => {
  startLevel(1);
  const p = hb.state.player;
  for (let a = 0; a < 16; a++) {
    p.heading = (a / 16) * Math.PI * 2;
    walk(0.6, "w");
    const r = 8.5;
    for (const [ox, oy] of [[r, 0], [-r, 0], [0, r], [0, -r]]) {
      assert.ok(!hb.level.isWallAt(p.x + ox, p.y + oy), `inside a wall at ${p.x.toFixed(1)},${p.y.toFixed(1)}`);
    }
  }
});

test("with the pointer locked, moving the mouse swings the view smoothly around Iona", () => {
  startLevel(0);
  const p = hb.state.player;
  p.heading = 0;
  const at = { x: p.x, y: p.y };
  document.pointerLockElement = canvas;
  for (const fn of listeners.mousemove ?? []) fn({ movementX: 100 });
  hb.step(1 / 30);
  assert.ok(p.heading > 0.01 && p.heading < 0.1, `the turn is spread over frames, not one jump (${p.heading})`);
  hb.step(0.5);
  document.pointerLockElement = null;
  assert.ok(Math.abs(p.heading - 0.14) < 0.01, `heading ${p.heading}`);
  assert.deepEqual({ x: p.x, y: p.y }, at, "turning does not move her: she is the pivot");
});

test("nothing but the player turns the view: walking never rotates it back", () => {
  startLevel(0);
  const p = hb.state.player;
  p.heading = 0.3;
  walk(2, "w");
  assert.equal(p.heading, 0.3);
});

test("the chase camera eases back out after a wall behind Iona, instead of jumping", () => {
  startLevel(0);
  const p = hb.state.player;
  p.heading = [0, 1, 2, 3].map((q) => (q * Math.PI) / 2)
    .sort((a, b) => chaseDistance(hb.level, { ...p, heading: b }) - chaseDistance(hb.level, { ...p, heading: a }))[0];
  const room = chaseDistance(hb.level, p);
  assert.ok(room > 40, `test needs room behind (${room})`);
  p.camDist = 10;
  hb.step(1 / 30);
  assert.ok(p.camDist < 25, `moved out gradually (${p.camDist})`);
  hb.step(2);
  assert.ok(p.camDist > room - 5, `and gets there (${p.camDist} of ${room})`);
});

test("level 1 opens calmly: walking straight to the core at a normal pace is not spotted", () => {
  hb.loadLevel(0);
  hb.step(4.5);
  hb.press("enter");
  const p = hb.state.player;
  const start = { x: p.x, y: p.y };
  for (const g of hb.state.guards) {
    assert.ok(Math.hypot(g.x - start.x, g.y - start.y) > 200, "no guard in the start room");
  }
  const route = hb.level.path(p, hb.level.core);
  let i = 0;
  let worst = 0;
  for (let n = 0; n < 300 && i < route.length && hb.state.mode === "play"; n++) {
    const w = route[i];
    if (Math.hypot(w.x - p.x, w.y - p.y) < 14) {
      i++;
      continue;
    }
    p.heading = Math.atan2(w.y - p.y, w.x - p.x);
    walk(0.1, "w");
    worst = Math.max(worst, hb.state.detection);
  }
  assert.equal(hb.state.mode, "play");
  assert.ok(worst < 0.1, `detection reached ${worst.toFixed(2)}`);
});

for (const level of [0, 1, 2]) {
  test(`level ${level + 1}: respawning at the core is not an instant second catch`, () => {
    hb.loadLevel(level);
    hb.step(4.5);
    hb.press("enter");
    const p = hb.state.player;
    Object.assign(p, { x: hb.level.core.x, y: hb.level.core.y });
    hb.step(0.5);
    assert.equal(hb.state.hasCore, true);
    hb.state.respawnGrace = 0;
    hb.state.detection = 2; // force a catch right here
    hb.step(0.05);
    assert.equal(hb.state.mode, "caught");
    hb.step(1.9);
    assert.equal(hb.state.mode, "play");
    for (const g of hb.state.guards) {
      if (g.dormant || !("loop" in g)) continue;
      assert.ok(Math.hypot(g.x - p.x, g.y - p.y) >= 170 || g.sees(p.x, p.y, 1) === 0, "no guard waiting at the checkpoint");
    }
    hb.step(2.7); // still inside the grace period (fixed cameras may see you once it ends)
    assert.equal(hb.state.mode, "play", "standing still through the grace period is safe");
    assert.equal(hb.state.detection, 0);
  });
}
