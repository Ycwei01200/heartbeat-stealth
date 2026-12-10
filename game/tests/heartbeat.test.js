import { test } from "node:test";
import assert from "node:assert/strict";
import { advanceBeat, createWave, waveReaches, waveRadius, drawTarot, TAROT } from "../public/src/heartbeat.js";
import { Guard, Camera } from "../public/src/guard.js";
import { Level } from "../public/src/level.js";

test("pulse advances at the supplied BPM and emits on a shared beat boundary", () => {
  assert.deepEqual(advanceBeat(0.5, 120, 0.125), { phase: 0.75, beat: false });
  assert.deepEqual(advanceBeat(0.75, 120, 0.125), { phase: 0, beat: true });
});

test("the sound wave reaches a watcher on arrival and only once per beat", () => {
  const wave = createWave({ x: 10, y: 20 }, 100);
  const guard = { x: 90, y: 20 };
  assert.equal(waveReaches(wave, guard, true), false);
  wave.age = 0.45;
  assert.equal(waveRadius(wave), 100);
  assert.equal(waveReaches(wave, guard, true), true);
  assert.equal(waveReaches(wave, guard, true), false);
  assert.equal(waveReaches(wave, { x: 90, y: 20 }, false), false);
  assert.equal(waveReaches(wave, { x: 65, y: 20 }, false), true);
});

test("a pulse attack hits only with line of sight and temporarily disables guard vision", () => {
  const wave = createWave({ x: 0, y: 0 }, 100, 2);
  wave.age = 0.45;
  assert.equal(waveReaches(wave, { x: 10, y: 0 }, false), false);
  const level = new Level(0);
  const guard = new Guard(level, level.guardDefs[0]);
  const target = [guard.x + 15, guard.y, 0];
  assert.ok(guard.sees(...target) > 0);
  guard.stun(wave.stun);
  assert.equal(guard.sees(...target), 0);
  assert.equal(guard.hear({ x: guard.x + 40, y: guard.y }), false);
  guard.update(2);
  assert.ok(guard.sees(...target) > 0);
  guard.stun(2);
  guard.reset();
  assert.equal(guard.stunned, 0);
  assert.equal(typeof Camera.prototype.stun, "undefined");
});

test("a guard can investigate a sound originating in its own tile", () => {
  const level = new Level(0);
  const guard = new Guard(level, level.guardDefs[0]);
  assert.equal(guard.hear({ x: guard.x + 4, y: guard.y }), true);
  assert.equal(guard.state, "investigate");
  guard.update(1 / 60);
  assert.ok(guard.wait > 0);
});

test("three different tarot cards are dealt and owned cards do not return", () => {
  const owned = TAROT.slice(0, 2);
  const cards = drawTarot(owned, () => 0.6);
  assert.equal(cards.length, 3);
  assert.equal(new Set(cards).size, 3);
  assert.ok(cards.every((card) => TAROT.includes(card) && !owned.includes(card)));
});
