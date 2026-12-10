// Unit tests for the pulse smoothing / baseline logic (no browser needed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { PulseTracker, median } from "../public/src/signals.js";

test("median handles odd and even lengths", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
});

test("rejects impossible readings", () => {
  const t = new PulseTracker();
  assert.equal(t.push(10, 0.9, 0), false);
  assert.equal(t.push(300, 0.9, 0), false);
  assert.equal(t.push(NaN, 0.9, 0), false);
  assert.equal(t.smoothed, null);
});

test("baseline is the median of calibration readings, so one outlier barely matters", () => {
  const t = new PulseTracker({ medianWindow: 1 });
  t.beginCalibration();
  [70, 71, 69, 70, 140, 70, 71].forEach((b, i) => t.push(b, 0.9, i * 1000));
  assert.equal(t.endCalibration(), 70);
});

test("a single spike is filtered out by the median window", () => {
  const t = new PulseTracker();
  [70, 70, 70, 70, 140].forEach((b, i) => t.push(b, 0.9, i * 1000));
  assert.ok(t.smoothed < 72, `smoothed was ${t.smoothed}`);
});

test("stress is 0 at baseline and 1 at +15 bpm, relative to the player", () => {
  const t = new PulseTracker({ medianWindow: 1, smoothingSeconds: 0.01 });
  t.baseline = 90; // a naturally fast resting heart is not punished
  t.push(90, 0.9, 0);
  assert.equal(t.stress, 0);
  t.push(105, 0.9, 5000);
  assert.ok(Math.abs(t.stress - 1) < 1e-6);
  t.push(80, 0.9, 10000);
  assert.equal(t.stress, 0);
});

test("after calibration the baseline follows a calmer pulse down, never up, and not below calibration - 12", () => {
  const t = new PulseTracker({ medianWindow: 1, smoothingSeconds: 0.01 });
  t.beginCalibration();
  [86, 87, 86, 85, 86].forEach((b, i) => t.push(b, 0.9, i * 1000));
  assert.equal(t.endCalibration(), 86);
  for (let i = 0; i < 120; i++) t.push(78, 0.9, 5000 + i * 1000); // two calm minutes
  assert.ok(t.baseline < 79 && t.baseline >= 74, `baseline ${t.baseline}`);
  const low = t.baseline;
  for (let i = 0; i < 60; i++) t.push(95, 0.9, 200000 + i * 1000); // a scare
  assert.equal(t.baseline, low, "baseline never rises");
  assert.equal(t.stress, 1);
  for (let i = 0; i < 600; i++) t.push(50, 0.9, 300000 + i * 1000);
  assert.equal(t.baseline, 74, "floor is calibration - 12");
});

test("staleness reports seconds since the last accepted reading", () => {
  const t = new PulseTracker();
  assert.equal(t.staleness(0), Infinity);
  t.push(70, 0.9, 1000);
  assert.equal(t.staleness(4000), 3);
});
