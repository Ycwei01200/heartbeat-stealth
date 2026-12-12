// Camera-relative movement and collision, driven through the main game loop.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chaseDistance } from "../public/src/first-person.js";

const listeners = {};
const motionPreference = { matches: false };
let drawCalls;
const gradient = { addColorStop() {} };
const context = new Proxy({
  createRadialGradient: () => gradient,
  createLinearGradient: () => gradient,
  measureText: (str) => ({ width: String(str).length * 7 }),
  translate(x, y) { drawCalls?.push(["translate", x, y]); },
  fillRect(x, y, w, h) { drawCalls?.push(["fillRect", this.fillStyle, x, y, w, h]); },
}, { get: (target, key) => target[key] ?? (() => {}) });
const canvas = {
  getContext: () => context,
  addEventListener(type, fn) { listeners[`canvas:${type}`] = fn; },
};
const browser = { matchMedia: () => motionPreference };
Object.assign(globalThis, {
  window: browser,
  document: {
    getElementById: () => canvas,
    createElement: () => canvas,
    addEventListener(type, fn) { listeners[`document:${type}`] = fn; },
    pointerLockElement: null,
  },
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

test("movement changes direction on the first frame without turning the orbit camera", () => {
  startLevel(0);
  const p = hb.state.player;
  const heading = p.heading;
  walk(0.12, "w");
  const before = { x: p.x, y: p.y };
  walk(1 / 60, "s");
  const forward = (p.x - before.x) * Math.cos(heading) + (p.y - before.y) * Math.sin(heading);
  assert.ok(forward < -0.5, `first reverse step must go backward, got ${forward}`);
  assert.equal(p.heading, heading);
});

test("releasing movement brakes within five pixels and settles exactly", () => {
  startLevel(0);
  const p = hb.state.player;
  walk(0.15, "w");
  const before = { x: p.x, y: p.y };
  hb.step(0.15);
  assert.ok(Math.hypot(p.x - before.x, p.y - before.y) < 5);
  const stopped = { x: p.x, y: p.y };
  hb.step(0.25);
  assert.deepEqual({ x: p.x, y: p.y }, stopped);
  assert.equal(p.moving, false);
});

test("pressing into a solid wall sheds speed before moving sideways", () => {
  startLevel(0);
  const p = hb.state.player;
  const heading = -Math.PI / 2;
  Object.assign(p, { x: 160, y: 49, heading, facingAngle: heading, facingTarget: heading });
  walk(0.25, "w");
  assert.ok(Math.abs(p.y - 49) < 0.001);
  assert.ok(Math.hypot(p.vx, p.vy) < 0.001, "a stationary character has no retained wall pressure");
  hb.keys.add("d");
  hb.step(1 / 60, 1 / 60);
  hb.keys.delete("d");
  assert.ok(p.x > 160 && p.x < 161, "the first lateral step accelerates from rest");
});

test("releasing diagonal input on a wall brakes along the slide direction", () => {
  startLevel(0);
  const p = hb.state.player;
  const heading = -Math.PI / 2;
  Object.assign(p, { x: 160, y: 49, heading, facingAngle: heading, facingTarget: heading });
  walk(0.2, "w", "d");
  assert.ok(p.x > 165 && Math.abs(p.y - 49) < 0.001);
  assert.ok(p.vx > 0 && Math.abs(p.vy) < 0.001, "retained velocity follows the realized slide");
  const before = p.x;
  hb.step(1 / 60, 1 / 60);
  assert.ok(p.x > before && Math.abs(p.y - 49) < 0.001);
});

test("changing the OS motion preference suppresses shake and flash while retaining alarm tint", () => {
  startLevel(0);
  Object.assign(hb.state, { shake: 1, flash: 1, lockdown: 2 });
  function frame(reduced) {
    motionPreference.matches = reduced;
    drawCalls = [];
    hb.step(0);
    const calls = drawCalls;
    drawCalls = undefined;
    return calls;
  }
  try {
    const standard = frame(false);
    const reduced = frame(true);
    assert.equal(standard[0][0], "translate");
    assert.equal(reduced[0][0], "fillRect");
    const hasFill = (calls, style) => calls.some(([op, applied]) => op === "fillRect" && applied === style);
    assert.ok(hasFill(standard, "rgba(244,63,94,0.45)"));
    assert.ok(!hasFill(reduced, "rgba(244,63,94,0.45)"));
    assert.ok(hasFill(reduced, "rgba(244,63,94,0.08)"));
    walk(0.1, "d");
    assert.equal(hb.state.player.camLead, 0);
  } finally {
    motionPreference.matches = false;
  }
});

test("acceleration and braking cover the same ground at 30, 60 and 120 Hz", () => {
  const distances = [30, 60, 120].map((hz) => {
    startLevel(0);
    const p = hb.state.player;
    Object.assign(p, { x: 160, y: 90, heading: 0 });
    hb.keys.add("w");
    for (let i = 0; i < hz / 5; i++) hb.step(1 / hz, 1 / hz);
    hb.keys.delete("w");
    const release = p.x;
    for (let i = 0; i < hz / 5; i++) hb.step(1 / hz, 1 / hz);
    return [release - 160, p.x - release];
  });
  for (const [travel, brake] of distances) {
    assert.ok(Math.abs(travel - distances[1][0]) < 0.001, JSON.stringify(distances));
    assert.ok(Math.abs(brake - distances[1][1]) < 0.001, JSON.stringify(distances));
  }
});

test("a walk and a crouch advance their stride to the next contact over their own step length", () => {
  for (const [sneaking, speed, length] of [[false, 84, 36], [true, 52, 24]]) {
    startLevel(0);
    const p = hb.state.player;
    Object.assign(p, { x: 160, y: 90, heading: 0 });
    p.vx = speed;
    hb.keys.add("w");
    if (sneaking) hb.keys.add("shift");
    const dt = length / speed / 16;
    for (let i = 0; i < 16; i++) hb.step(dt, dt);
    hb.keys.clear();
    assert.ok(Math.abs(p.x - 160 - length) < 0.001);
    assert.ok(Math.abs(p.stride - Math.PI) < 0.001);
  }
});

test("the doorway nudge preserves forward facing instead of playing a sideways step", () => {
  startLevel(0);
  const p = hb.state.player;
  const direction = Math.PI / 2;
  Object.assign(p, { x: 154, y: 231, heading: direction, facingAngle: direction, facingTarget: direction, vy: 150 });
  walk(1 / 30, "w");
  assert.ok(p.x > 154, "collision assist moves toward the opening");
  assert.ok(Math.abs(p.facingAngle - direction) < 0.01, "the body keeps facing through the doorway");
});

test("diagonal input moves at normal speed and turns Iona toward travel", () => {
  startLevel(0);
  const p = hb.state.player;
  const heading = p.heading;
  const before = { x: p.x, y: p.y };
  walk(0.1, "w", "d");
  const dx = p.x - before.x;
  const dy = p.y - before.y;
  const forward = dx * Math.cos(heading) + dy * Math.sin(heading);
  const side = dy * Math.cos(heading) - dx * Math.sin(heading);
  assert.ok(forward > 0 && Math.abs(forward - side) < 0.1);
  assert.ok(Math.abs(Math.hypot(p.vx, p.vy) - 84) < 0.001);
  assert.ok(Math.abs(p.facingAngle - (heading + Math.PI / 4)) < 0.01);
  assert.equal(p.heading, heading);
});

test("Iona turns through a profile when reversing and keeps her facing after release", () => {
  startLevel(0);
  const p = hb.state.player;
  Object.assign(p, { x: 160, y: 90 }); // use open ground so a wall slide cannot redirect this turn
  const heading = p.heading;
  walk(0.12, "w");
  hb.keys.add("s");
  hb.step(1 / 15);
  assert.ok(Math.abs(Math.sin(p.facingAngle - heading)) > 0.8, "reversal passes through a visible profile");
  hb.step(0.11);
  hb.keys.delete("s");
  hb.step(0.15);
  const facing = p.facingAngle;
  assert.ok(Math.cos(facing - heading) < -0.999, "Iona faces back toward the camera");
  walk(0.18, "arrowright");
  assert.notEqual(p.heading, heading);
  assert.equal(p.facingAngle, facing, "the idle pose stays pointed in the same world direction");
});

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

test("vertical mouse orbit preserves the world position and planar WASD direction", () => {
  startLevel(0);
  const p = hb.state.player;
  Object.assign(p, { x: 160, y: 90, heading: 0 });
  document.pointerLockElement = canvas;
  try {
    for (const fn of listeners.mousemove) fn({ movementX: 0, movementY: 5000 });
    hb.step(0.25);
    assert.ok(p.camPitch > 0.1 && p.camPitch < 0.25);
    assert.deepEqual([p.x, p.y, p.heading], [160, 90, 0]);
    walk(0.1, "w");
    assert.ok(p.x > 166);
    assert.equal(p.y, 90);
  } finally {
    document.pointerLockElement = null;
    listeners["document:pointerlockchange"]();
  }
});

test("wheel zoom changes the desired orbit slowly and is still capped by the wall", () => {
  startLevel(0);
  const p = hb.state.player;
  const initial = p.camRest;
  let prevented = false;
  listeners["canvas:wheel"]({ deltaY: -500, deltaMode: 0, preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.ok(p.camZoom < initial);
  assert.equal(p.camRest, initial);
  hb.step(0.3);
  assert.ok(p.camRest < initial && p.camRest >= p.camZoom);
  assert.ok(p.camDist <= chaseDistance(hb.level, p) + 0.01);
});

test("short input starts and settles, while holding input reaches the full gait", () => {
  startLevel(0);
  const p = hb.state.player;
  Object.assign(p, { x: 160, y: 90, heading: 0, facingAngle: 0, facingTarget: 0 });
  assert.equal(p.motion, "idle");
  hb.keys.add("w");
  hb.step(1 / 60, 1 / 60);
  assert.equal(p.motion, "start");
  hb.keys.delete("w");
  hb.step(1 / 60, 1 / 60);
  assert.equal(p.motion, "settle");
  hb.step(0.25);
  assert.equal(p.motion, "idle");
  hb.keys.add("w");
  hb.step(0.22);
  assert.equal(p.motion, "walk");
  hb.keys.delete("w");
  hb.keys.add("s");
  const before = p.x;
  hb.step(1 / 60, 1 / 60);
  hb.keys.delete("s");
  assert.equal(p.motion, "pivot");
  assert.ok(p.x < before, "the pivot never delays the new movement input");
});

test("a rejected pointer lock leaves no stale mouse turn and keyboard steering still works", async () => {
  startLevel(0);
  const p = hb.state.player;
  const before = p.heading;
  document.pointerLockElement = canvas;
  for (const fn of listeners.mousemove) fn({ movementX: 200 });
  document.pointerLockElement = null;
  canvas.requestPointerLock = () => Promise.reject(new Error("pointer lock unavailable"));
  try {
    listeners["canvas:click"]();
    await Promise.resolve();
    hb.step(0.1);
    assert.equal(p.heading, before);
    walk(0.1, "arrowright");
    assert.ok(p.heading > before);
  } finally {
    delete canvas.requestPointerLock;
  }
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

test("the treasury escape route remains feasible at the revised walking speed", () => {
  startLevel(2);
  const p = hb.state.player;
  Object.assign(p, hb.level.core);
  hb.step(1 / 30);
  assert.equal(hb.state.hasCore, true);
  const route = hb.level.path(p, hb.level.exit);
  let index = 0;
  for (let n = 0; n < 320 && index < route.length && hb.state.mode === "play"; n++) {
    const point = route[index];
    if (Math.hypot(point.x - p.x, point.y - p.y) < 12) {
      index++;
      continue;
    }
    p.heading = Math.atan2(point.y - p.y, point.x - p.x);
    walk(0.1, "w");
  }
  assert.ok(hb.state.mode === "win" || index === route.length, `trace stopped at waypoint ${index} of ${route.length}`);
  if (hb.state.mode === "play") hb.step(1);
  assert.equal(hb.state.mode, "win", "the normal route reaches the exit before time expires");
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
