// Movement: the round collision body, corner assist, corridor centring, camera auto-align
// and mouse steering, driven through the real game loop.
import { test } from "node:test";
import assert from "node:assert/strict";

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

test("walking straight on a slightly crooked heading settles the camera along the corridor", () => {
  startLevel(0);
  const p = hb.state.player;
  p.heading = 0.3; // 17° off the corridor
  walk(2, "w");
  assert.ok(Math.abs(p.heading) < 0.05, `heading still ${p.heading.toFixed(3)}`);
  p.heading = 0.9; // a deliberate diagonal look is left alone
  hb.step(0.1);
  assert.equal(p.heading, 0.9);
});

test("with the pointer locked, moving the mouse turns the camera", () => {
  startLevel(0);
  const p = hb.state.player;
  p.heading = 0;
  document.pointerLockElement = canvas;
  for (const fn of listeners.mousemove ?? []) fn({ movementX: 100 });
  hb.step(1 / 30);
  document.pointerLockElement = null;
  assert.ok(Math.abs(p.heading - 0.35) < 0.02, `heading ${p.heading}`);
});
