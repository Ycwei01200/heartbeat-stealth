import { test } from "node:test";
import assert from "node:assert/strict";
import { drawOffscreenAlerts } from "../public/src/first-person.js";
import { Level } from "../public/src/level.js";
import { Guard, Camera } from "../public/src/guard.js";

test("the gate sentry holds his mark, turns to an audible beat once and follows its origin", () => {
  const level = new Level(0);
  const guard = new Guard(level, level.guardDefs.find((def) => def.entryHold));
  assert.ok(level.lineOfSight(level.start.x, level.start.y, guard.x, guard.y));
  assert.equal(guard.sees(level.start.x, level.start.y, 1), 0);
  const start = [guard.x, guard.y];
  guard.update(0.4);
  assert.deepEqual([guard.x, guard.y], start);
  const sound = { x: guard.x - 40, y: guard.y };
  const angle = guard.angle;
  assert.ok(guard.hearHeartbeat(sound));
  guard.update(0.22);
  assert.notEqual(guard.angle, angle);
  const remaining = guard.listenTime;
  assert.equal(guard.hearHeartbeat(sound), false);
  assert.equal(guard.listenTime, remaining);
  assert.deepEqual([guard.x, guard.y], start);
  guard.update(0.55);
  assert.ok(guard.x < start[0]);
  guard.stun(1);
  assert.equal(guard.listenTime, 0);
  assert.equal(guard.hearHeartbeat(sound), false);
});

test("guard awareness rises while seen and clamps at 1", () => {
  const guard = new Guard(new Level(0), new Level(0).guardDefs[0]);
  assert.equal(guard.aware, 0);
  guard.noticeStep(1, 0.5, 0.1);
  assert.ok(Math.abs(guard.aware - 0.05) < 1e-9);
  guard.noticeStep(1, 5, 1);
  assert.equal(guard.aware, 1);
});

test("guard awareness decays when not seen and holds a floor while investigating", () => {
  const guard = new Guard(new Level(0), new Level(0).guardDefs[0]);
  guard.aware = 0.8;
  guard.noticeStep(0, 0, 0.5);
  assert.ok(Math.abs(guard.aware - 0.625) < 1e-9);
  guard.state = "investigate";
  guard.noticeStep(0, 0, 10);
  assert.equal(guard.aware, 0.3);
});

test("camera awareness rises, decays to zero with no floor, and resets", () => {
  const level = new Level(1); // level 0 has no cameras
  const camera = new Camera(level, level.cameraDefs[0]);
  assert.equal(camera.aware, 0);
  camera.noticeStep(1, 1, 0.5);
  assert.equal(camera.aware, 0.5);
  camera.noticeStep(0, 0, 10);
  assert.equal(camera.aware, 0);
  camera.aware = 0.7;
  camera.reset();
  assert.equal(camera.aware, 0);
});

test("guard reset() zeroes awareness", () => {
  const guard = new Guard(new Level(0), new Level(0).guardDefs[0]);
  guard.aware = 0.7;
  guard.reset();
  assert.equal(guard.aware, 0);
});

/** Canvas stand-in: counts fill/stroke calls and ignores everything else. */
function recordingContext() {
  const counts = { fill: 0, stroke: 0 };
  const ctx = new Proxy({}, {
    get(target, name) {
      if (name === "counts") return counts;
      if (name === "fill") return () => { counts.fill++; };
      if (name === "stroke") return () => { counts.stroke++; };
      if (name === "createRadialGradient" || name === "createLinearGradient") {
        return () => ({ addColorStop() {} });
      }
      if (name in target) return target[name];
      return () => {};
    },
    set(target, name, value) {
      target[name] = value;
      return true;
    },
  });
  return ctx;
}

test("an off-screen watcher that has noticed the player gets an edge arrow", () => {
  const player = { x: 580, y: 380, heading: 0 };
  const width = 800;
  const height = 450;

  const ctx = recordingContext();
  const ahead = [{ x: 780, y: 380, aware: 0.5 }];
  assert.equal(drawOffscreenAlerts(ctx, player, ahead, width, height, 0), 0);
  assert.equal(ctx.counts.fill, 0);

  const ctxBehind = recordingContext();
  const behind = [{ x: 380, y: 380, aware: 0.5 }];
  assert.equal(drawOffscreenAlerts(ctxBehind, player, behind, width, height, 0), 1);
  assert.equal(ctxBehind.counts.fill, 1);

  const ctxUnaware = recordingContext();
  const unaware = [{ x: 380, y: 380, aware: 0 }];
  assert.equal(drawOffscreenAlerts(ctxUnaware, player, unaware, width, height, 0), 0);
  assert.equal(ctxUnaware.counts.fill, 0);
});
