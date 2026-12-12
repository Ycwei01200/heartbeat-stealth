// Cinematic grade, firelight, ambience and thrown pebbles.
import { test } from "node:test";
import assert from "node:assert/strict";
import { GRADES, PostFx, postSettings } from "../public/src/post.js";
import { flicker, lightAt, packLights, sceneLights, BRAZIER_RADIUS } from "../public/src/lights.js";
import { Ambient } from "../public/src/ambient.js";
import { aimPoint, guardsInEarshot, launchPebble, pebblePosition, FLIGHT_SECONDS, NOISE_RADIUS } from "../public/src/distraction.js";
import { Level, LEVELS, TILE } from "../public/src/level.js";
import { Guard, Camera } from "../public/src/guard.js";

test("the GPU grade gives up quietly without WebGL", () => {
  assert.equal(PostFx.create(null, 1280, 844), null);
  assert.equal(PostFx.create({ getContext: () => null }, 1280, 844), null);
  // A context that pretends to exist but compiles nothing must not be used either.
  const fake = new Proxy({}, { get: () => () => undefined });
  assert.equal(PostFx.create({ getContext: () => fake }, 1280, 844), null);
});

test("stress and detection push the lens effects; reduced motion turns movement off", () => {
  const calm = postSettings({ grade: GRADES[0] });
  const tense = postSettings({ grade: GRADES[0], stress: 1, detection: 1, beat: 1 });
  assert.ok(tense.aberration > calm.aberration);
  assert.ok(tense.vignette > calm.vignette);
  assert.ok(tense.kick > 0 && calm.kick === 0);
  assert.equal(tense.danger, 1);
  const still = postSettings({ stress: 1, beat: 1, reducedMotion: true, time: 5 });
  assert.equal(still.kick, 0);
  assert.equal(still.grain, 0);
  assert.equal(still.time, 0);
});

test("every level has braziers on open floor, and fire flickers within a narrow band", () => {
  LEVELS.forEach((def, i) => {
    const level = new Level(i);
    assert.ok(level.braziers.length >= 3, `${def.name} has braziers`);
    assert.deepEqual(level.problems, []);
  });
  for (let t = 0; t < 10; t += 0.07) {
    const f = flicker(3, t);
    assert.ok(f > 0.7 && f < 1.1, `flicker ${f}`);
  }
});

test("a brazier lights its surroundings and guards carry a moving lantern", () => {
  const level = new Level(0);
  const [b] = level.braziers;
  const lights = sceneLights(level, [{ kind: "guard", x: 100, y: 100, angle: 0 }], 0);
  assert.ok(lightAt(lights, b.x, b.y).amount > 0.5);
  assert.equal(lightAt(lights, b.x + BRAZIER_RADIUS + 1, b.y + 300).amount, 0);
  assert.ok(lightAt(lights, 112, 100).amount > lightAt(lights, 88, 100).amount, "the lantern swings ahead");
  const stunned = sceneLights({}, [{ kind: "guard", x: 100, y: 100, angle: 0, stunned: true }], 0);
  assert.ok(stunned[0].intensity < lights.at(-1).intensity);
  const packed = packLights(lights, b.x, b.y, 10);
  assert.equal(packed.length % 6, 0);
  assert.equal(packed[0], b.x / TILE);
});

test("ambience spawns embers near braziers, fades in and out, and stays bounded", () => {
  const level = new Level(0);
  let seed = 1;
  const ambient = new Ambient(() => ((seed = (seed * 16807) % 2147483647) / 2147483647));
  ambient.reset(level);
  const near = level.braziers[0];
  for (let i = 0; i < 600; i++) ambient.update(1 / 30, near);
  const kinds = new Set(ambient.particles.map((p) => p.kind.replace(/\d+$/, "")));
  assert.ok(kinds.has("ember") && kinds.has("firefly") && kinds.has("mote"), [...kinds].join());
  assert.ok(ambient.particles.length <= 260);
  for (const p of ambient.particles) {
    const a = Ambient.alpha(p);
    assert.ok(a >= 0 && a <= 1);
  }
});

test("a pebble lands short of the wall and arcs above the floor on the way", () => {
  const level = new Level(0);
  const from = { x: 1.5 * TILE, y: 1.5 * TILE };
  const to = aimPoint(level, from, 0); // east along row 1 toward the wall at column 7
  assert.ok(to.x < 7 * TILE && to.x > from.x + 60);
  const pebble = launchPebble(from, to);
  pebble.age = FLIGHT_SECONDS / 2;
  assert.ok(pebblePosition(pebble).z > 20);
  pebble.age = FLIGHT_SECONDS;
  const landed = pebblePosition(pebble);
  assert.equal(landed.z, 0);
  assert.equal(landed.x, to.x);
});

test("a landing pulls nearby patrols over to look, even off an investigation, but not cameras", () => {
  const level = new Level(0);
  const near = new Guard(level, { path: [[3, 9], [13, 9]], wait: 1 });
  const far = new Guard(level, { path: [[29, 16], [25, 16]], wait: 1 });
  const camera = new Camera(level, { at: [4, 9], angle: 0, sweep: 40, period: 5 });
  const point = { x: 5.5 * TILE, y: 9.5 * TILE };
  const heard = guardsInEarshot([near, far, camera], point);
  assert.deepEqual(heard, [near]);
  assert.ok(Math.hypot(far.x - point.x, far.y - point.y) > NOISE_RADIUS);
  near.state = "investigate";
  near.investigateTimer = 1;
  assert.ok(near.hearNoise(point));
  assert.equal(near.state, "investigate");
  assert.ok(near.listenTime > 0 && near.lured);
  near.stun(2);
  assert.equal(near.hearNoise(point), false);
});

import { throwTarget } from "../public/src/distraction.js";
import { searchSpots } from "../public/src/guard.js";
import { Breath, HOLD_MAX, HOLD_RING, GASP_RING } from "../public/src/breath.js";
import { DARK_POOL } from "../public/src/level.js";

test("a throw toward a burning brazier stops there; a doused one makes shade and no light", () => {
  const level = new Level(0);
  const b = level.braziers[0]; // tile [21, 1]
  const from = { x: b.x - 100, y: b.y };
  const target = throwTarget(level, from, 0);
  assert.equal(target.brazier, b);
  assert.equal(target.x, b.x);
  assert.ok(level.inFirelight(b.x + 30, b.y));
  assert.ok(!level.isShadowAt(b.x + 30, b.y));
  b.out = 20;
  assert.ok(level.isShadowAt(b.x + 30, b.y), "the doused brazier leaves a pool of shade");
  assert.ok(!level.isShadowAt(b.x + DARK_POOL + 30, b.y + 40), "open floor beyond the pool stays lit");
  assert.ok(!level.inFirelight(b.x + 30, b.y));
  assert.ok(!sceneLights(level, [], 0).some((l) => l.x === b.x && l.y === b.y));
  assert.equal(throwTarget(level, from, 0).brazier, null, "an unlit brazier is not a target");
});

test("a guard who saw you sweeps nearby spots before going back to his round", () => {
  const level = new Level(0);
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const point = { x: 12.5 * TILE, y: 9.5 * TILE };
  const spots = searchSpots(level, point, 3, random);
  assert.ok(spots.length >= 2 && spots.length <= 3);
  for (const s of spots) assert.ok(!level.isWallAt(s.x, s.y));
  const guard = new Guard(level, { path: [[3, 9], [13, 9]], wait: 1 });
  assert.ok(guard.hear(point, { search: 3, random }));
  const planned = guard.searchPoints.length;
  assert.ok(planned >= 2);
  let visits = 0;
  let last = guard.searchPoints.length;
  for (let t = 0; t < 40 && guard.state === "investigate"; t += 1 / 30) {
    guard.update(1 / 30);
    if (guard.searchPoints.length < last) {
      visits++;
      last = guard.searchPoints.length;
    }
  }
  assert.equal(visits, planned, "every search spot is visited");
  assert.equal(guard.state, "patrol", "then he returns to his loop");
});

test("holding your breath shrinks rings for up to three seconds, then a gasp makes them bigger", () => {
  const breath = new Breath();
  assert.equal(breath.ringScale, 1);
  let gasp = null;
  for (let t = 0; t < HOLD_MAX - 0.1; t += 0.1) gasp = breath.update(0.1, true) ?? gasp;
  assert.equal(breath.ringScale, HOLD_RING);
  assert.equal(gasp, null);
  for (let t = 0; t < 0.3 && !gasp; t += 0.1) gasp = breath.update(0.1, true);
  assert.equal(gasp, "gasp", "empty lungs force the breath out");
  assert.equal(breath.ringScale, GASP_RING);
  for (let t = 0; t < 3; t += 0.1) breath.update(0.1, true);
  assert.equal(breath.ringScale, 1, "after the gasp, keeping the key down does not start a new hold");
  breath.update(0.1, false);
  breath.update(0.1, true);
  assert.equal(breath.ringScale, HOLD_RING, "a fresh press holds again");
  // A quick tap costs only a short gasp.
  const tap = new Breath();
  tap.update(0.2, true);
  tap.update(0.1, false);
  assert.ok(tap.gasp < 1);
});

import { buildReport, reportSentences } from "../public/src/report.js";
import { MockSignal, PulseTracker } from "../public/src/signals.js";

test("breathing readings go stale after 12 s, and the sample breathing slows once you stay calm", () => {
  const tracker = new PulseTracker();
  assert.equal(tracker.breathing(0), null);
  assert.ok(tracker.pushBreathing(11, 1000));
  assert.equal(tracker.breathing(5000), 11);
  assert.equal(tracker.breathing(14000), null);
  assert.equal(tracker.pushBreathing(90, 2000), false, "impossible rates are ignored");
  const mock = new MockSignal(new PulseTracker(), { keys: new Set() });
  let now = 0;
  for (let t = 0; t < 20; t += 0.1) mock.update(0.1, (now += 100));
  assert.ok(mock.tracker.breathing(now) <= 12, `calm sample breathing ${mock.tracker.breathing(now)}`);
  mock.setTension(1);
  for (let t = 0; t < 15; t += 0.1) mock.update(0.1, (now += 100));
  assert.ok(mock.tracker.breathing(now) > 16, "tension quickens it");
});

test("the run report measures the alarm's pulse rise and the time back to baseline", () => {
  const history = [];
  for (let s = 0; s <= 60; s++) {
    const bpm = s < 20 ? 70 : s < 30 ? 70 + (s - 20) * 2 : Math.max(70, 90 - (s - 30));
    history.push({ tMs: s * 1000, raw: bpm, smoothed: bpm });
  }
  const report = buildReport({
    history,
    breathing: [{ tMs: 5000, rpm: 10 }, { tMs: 25000, rpm: 18 }],
    events: [{ tMs: 20000, label: "ALARM" }, { tMs: 22000, label: "caught" }, { tMs: 23000, label: "heard" }],
    startMs: 0,
    endMs: 60000,
    calibratedBaseline: 70,
    levels: [{ name: "1 · Garden", time: 60, score: 80, caught: 1, invisibleTime: 4.2, slowBreathTime: 3 }],
    source: "Sample pulse",
  });
  const [alarm] = report.alarms;
  assert.equal(alarm.bpmAtAlarm, 70);
  assert.equal(alarm.peakBpm, 90);
  assert.equal(alarm.riseBpm, 20);
  assert.equal(alarm.secondsBackToBaseline, 25); // 75 bpm (baseline + 5) at 45 s, 25 s after the alarm
  assert.equal(report.timesSpotted, 1);
  assert.equal(report.secondsVanished, 4.2);
  assert.equal(report.pulse.averageSecondsBetweenReadings, 1);
  assert.equal(report.breathing.slowestPerMinute, 10);
  const sentences = reportSentences(report);
  assert.ok(sentences.some((line) => line.includes("+20")));
});

test("firelight and the doused pool stop at walls", () => {
  const level = new Level(1);
  const b = level.braziers[0];
  // Find a nearby floor point with a wall between it and the brazier.
  let hidden = null;
  for (let dy = -60; dy <= 60 && !hidden; dy += 4) {
    for (let dx = -60; dx <= 60 && !hidden; dx += 4) {
      const x = b.x + dx, y = b.y + dy;
      if (Math.hypot(dx, dy) < 70 && !level.blocksSightAt(x, y) && !level.lineOfSight(x, y, b.x, b.y)) hidden = { x, y };
    }
  }
  assert.ok(hidden, "the bath house has a wall next to its first brazier");
  assert.equal(level.inFirelight(hidden.x, hidden.y), false);
  b.out = 10;
  assert.equal(level.braziers.some((o) => o !== b && o.out > 0), false);
  if (level.grid[Math.floor(hidden.y / TILE)][Math.floor(hidden.x / TILE)] !== "~") {
    assert.equal(level.isShadowAt(hidden.x, hidden.y), false);
  }
});

test("a pebble a guard cannot reach leaves his current search untouched", () => {
  const level = new Level(0);
  const g = new Guard(level, { path: [[3, 9], [13, 9]], wait: 1 });
  g.state = "investigate";
  g.investigateTimer = 1.3;
  const wall = { x: -500, y: -500 };
  assert.equal(g.hearNoise(wall), false);
  assert.equal(g.state, "investigate");
  assert.equal(g.investigateTimer, 1.3);
});

test("a pulse that falls after the alarm is written without a plus sign", () => {
  const lines = reportSentences({ source: "camera", durationSeconds: 60, baselineBpm: 70,
    pulse: { readings: 10 }, breathing: { readings: 0 }, timesSpotted: 0, guardsHeardYourHeartbeat: 0, secondsVanished: 0,
    alarms: [{ atSecond: 10, bpmAtAlarm: 80, peakBpm: 77, riseBpm: -3, secondsBackToBaseline: 12 }] });
  assert.ok(lines.some((l) => l.includes("(-3)")));
  assert.ok(!lines.some((l) => l.includes("+-")));
});
