// The guard report, talking out loud, the calibration camera check and the memory card.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TalkGesture, talkOptions, TALK_COOLDOWN_MS, TALK_REACH } from "../public/src/talk.js";
import { fitCheck, hintCategory } from "../public/src/fit-check.js";
import { buildReport, guardLine, guardLineParts, guardSummary, guardTag, reportSentences } from "../public/src/report.js";
import { groupEventLabels } from "../public/src/chart.js";
import { CARD_H, CARD_W, drawMemoryCard, guardSummaryText } from "../public/src/memory-card.js";
import { MockSignal, PulseTracker } from "../public/src/signals.js";
import { ringReach, UNITS_PER_METRE } from "../public/src/heartbeat.js";
import { DEFAULT_SETTINGS, normalizeSettings } from "../public/src/settings.js";
import { MANUAL_PAGES } from "../public/src/manual.js";
import { createTalkReader, readTalk } from "../../laptop-camera/blinks.js";

/** A canvas context that records every piece of text drawn on it. */
function recordingContext(texts = []) {
  const gradient = { addColorStop() {} };
  return new Proxy({
    createRadialGradient: () => gradient,
    createLinearGradient: () => gradient,
    measureText: (str) => ({ width: String(str).length * 7 }),
    fillText: (str) => texts.push(String(str)),
  }, { get: (target, key) => target[key] ?? (() => {}) });
}

test("a voice ring is louder than any calm heartbeat ring", () => {
  assert.equal(TALK_REACH, 12 * UNITS_PER_METRE);
  // Calm (no stress), walking normally: the heartbeat ring is far smaller than a voice.
  assert.ok(TALK_REACH > 4 * ringReach(0, { moving: true }));
  // Even a heart at full stress, standing still, carries less far than a voice.
  assert.ok(TALK_REACH > ringReach(1, { moving: false }));
});

test("talking sends a ring, then waits out the cooldown, and late or repeated messages are dropped", () => {
  const g = new TalkGesture();
  const t0 = 1_000_000_000; // SDK µs
  assert.equal(g.push(t0, 10_000), true, "talking starts: a ring");
  assert.equal(g.push(t0 + 1_000_000, 11_000), false, "one second on, still in the cooldown");
  assert.equal(g.push(t0 + 1_000_000, 11_700), false, "the same message twice is ignored");
  assert.equal(g.push(t0 + 1_600_000, 11_600), true, "after the cooldown, still talking: another ring");
  // A backlog: a message stamped 2 s after the last one arrives 5 s later than the usual delay.
  assert.equal(g.push(t0 + 3_600_000, 18_600), false, "a late message is dropped");
  assert.equal(g.stale, 1);
  assert.equal(TALK_COOLDOWN_MS, 1500);
  assert.equal(talkOptions("?talk=off").enabled, false);
  assert.equal(talkOptions("").enabled, true);
});

test("the laptop camera sends talk when it starts and about once a second while it lasts", () => {
  const reader = createTalkReader();
  const s = (t, detected) => ({ timestamp: t, detected, stable: true });
  // Talking starts at 100 000 µs and goes on: sent at the start and again a second later.
  assert.deepEqual(readTalk(reader, [s(0, false), s(100_000, true), s(600_000, true), s(1_100_000, true)]), [100_000, 1_100_000]);
  assert.deepEqual(readTalk(reader, [s(1_100_000, true), s(1_500_000, true)]), [], "repeats in the next packet are not sent twice");
  assert.deepEqual(readTalk(reader, [s(1_600_000, false), s(1_700_000, true)]), [1_700_000], "a new sentence is sent at once");
  assert.deepEqual(readTalk(reader, undefined), [], "packets without face data are fine");
});

test("X in a sample run sends talk through the same path as the camera", () => {
  const mock = new MockSignal(new PulseTracker(), { keys: new Set() });
  const got = [];
  mock.onTalk((m) => got.push(m));
  mock.talk(5000);
  assert.deepEqual(got, [{ type: "talk", t: 5_000_000 }]);
});

test("talking is a setting, on by default, and the manual says so", () => {
  assert.equal(DEFAULT_SETTINGS.talk, true);
  assert.equal(normalizeSettings({ talk: false }).talk, false);
  assert.equal(normalizeSettings({ talk: "no" }).talk, true);
  const rings = MANUAL_PAGES.find((p) => p.id === "rings");
  assert.ok(rings.body.some((line) => /talking sends an orange voice ring/.test(line)));
  assert.ok(rings.keys.some(([key]) => key === "X"));
});

test("the camera check names what to fix and is never green without data", () => {
  assert.equal(hintCategory("Chest not in view: sit back about 1 m, or tilt the screen back, so the camera sees you down to mid-chest"), "chest");
  assert.equal(hintCategory("Too dark: add light in front of you"), "light");
  assert.equal(hintCategory("Too bright: avoid light behind or straight into the camera"), "light");
  assert.equal(hintCategory("No face found: sit in front of the laptop camera"), "face");
  assert.equal(hintCategory("NO FACE FOUND"), "face", "the phone app's code names work too");
  assert.equal(hintCategory("Move a little closer"), "face");
  assert.equal(hintCategory("Hold still for a moment"), null);
  assert.equal(hintCategory(""), null);

  const none = fitCheck({ alive: false });
  assert.deepEqual([none.face.state, none.chest.state, none.light.state], ["unknown", "unknown", "unknown"]);
  const waiting = fitCheck({ alive: true, status: "RUNNING" });
  assert.deepEqual([waiting.face.state, waiting.chest.state, waiting.light.state], ["unknown", "unknown", "unknown"], "no pulse yet: not green");
  const good = fitCheck({ alive: true, status: "RUNNING", pulseFresh: true, confidence: 0.9 });
  assert.deepEqual([good.face.state, good.chest.state, good.light.state], ["ok", "ok", "ok"]);
  const dark = fitCheck({ alive: true, hint: "Too dark: add light in front of you", pulseFresh: true });
  assert.equal(dark.light.state, "bad");
  assert.equal(dark.face.state, "ok");
  assert.equal(dark.message, "Too dark: add light in front of you");
  const chest = fitCheck({ alive: true, hint: "Chest not in view: sit back", pulseFresh: false });
  assert.deepEqual([chest.face.state, chest.chest.state, chest.light.state], ["unknown", "bad", "unknown"]);
  const weak = fitCheck({ alive: true, pulseFresh: true, confidence: 0.2 });
  assert.equal(weak.light.state, "weak");
  assert.match(weak.message, /Weak signal/);
  const error = fitCheck({ alive: true, status: "ERROR", hint: "" });
  assert.equal(error.face.state, "unknown");
  const sample = fitCheck({ sample: true, alive: true, pulseFresh: true });
  assert.deepEqual([sample.face.state, sample.chest.state, sample.light.state], ["sample", "sample", "sample"]);
  assert.match(sample.message, /simulated/);
});

const RUN = {
  history: [0, 5, 10, 15, 20].map((s, i) => ({ tMs: 1000 + s * 1000, raw: 80 + i, smoothed: 80 + i })),
  breathing: [],
  startMs: 1000,
  endMs: 31000,
  calibratedBaseline: 80,
  levels: [{ name: "2 · Stabian Baths", time: 30, score: 70, caught: 1 }],
  events: [
    { tMs: 13400, label: "heard", detail: { kind: "heartbeat", level: "Stabian Baths", guard: "guard B", bpm: 96.04, deltaBpm: 14.02, pulseLost: false, ringMetres: 5.21, distanceMetres: 4.08 } },
    { tMs: 15000, label: "heard", detail: { kind: "voice", level: "Stabian Baths", guard: "guard A", bpm: 90, deltaBpm: 8, pulseLost: false, ringMetres: 12, distanceMetres: 9.5 } },
    { tMs: 20000, label: "caught", detail: { kind: "spotted", level: "Stabian Baths", guard: "camera 1", bpm: null, deltaBpm: null, pulseLost: true, distanceMetres: 3 } },
    { tMs: 25000, label: "warned", detail: { kind: "doors", level: "Temple Treasury", guard: null, bpm: 100, deltaBpm: 20, pulseLost: false, distanceMetres: null } },
    { tMs: 26000, label: "heard" }, // an older event with no detail is left out
    { tMs: 90000, label: "heard", detail: { kind: "heartbeat" } }, // after the run
  ],
};

test("the run report lists each time a guard heard or saw you, with the numbers", () => {
  const live = buildReport({ ...RUN, source: "Live camera" });
  assert.equal(live.guardReport.length, 4);
  const [heart, voice, spotted, doors] = live.guardReport;
  assert.deepEqual(heart, {
    atSecond: 12.4, what: "heard your heartbeat", practice: false, level: "Stabian Baths", guard: "guard B",
    bpm: 96, deltaBpm: 14, pulseLost: false, ringMetres: 5.2, distanceMetres: 4.1, simulated: false,
  });
  assert.equal(guardLine(heart), "12.4 s · Stabian Baths · guard B heard your heartbeat · 96 bpm (+14) · ring 5.2 m · 4.1 m away");
  assert.equal(voice.what, "heard you speak");
  assert.equal(guardLine(spotted), "19 s · Stabian Baths · camera 1 spotted you · pulse lost, counted as tense · 3 m away");
  assert.equal(doors.practice, true);
  assert.equal(guardLine(doors), "24 s · Temple Treasury · practice: the doors sealed · 100 bpm (+20)");
  assert.deepEqual(guardSummary(live.guardReport), { heartbeat: 1, voice: 1, spotted: 1, doors: 0, practice: 1 });
  assert.equal(guardSummaryText(live.guardReport), "Heard: heart 1×, voice 1× · Spotted 1× · Practice 1×");
  assert.ok(reportSentences(live).includes(`Guard report: ${guardLine(heart)}.`));

  const sample = buildReport({ ...RUN, source: "Sample pulse" });
  assert.ok(sample.guardReport.every((g) => g.simulated), "a sample run is marked simulated");
  assert.match(guardLine(sample.guardReport[0]), / · simulated$/);
  // The saved JSON carries the guard report too.
  assert.deepEqual(JSON.parse(JSON.stringify(sample)).guardReport, sample.guardReport);
});

test("the memory card draws the run, the chapters and the guard report", () => {
  const texts = [];
  const ctx = recordingContext(texts);
  const report = buildReport({ ...RUN, source: "Sample pulse" });
  drawMemoryCard(ctx, {
    score: 72, rank: "B", rankName: "Footsteps", difficulty: "Hard", note: "", date: "2026-12-21",
    report, levels: RUN.levels,
    chart: { history: RUN.history, baseline: 80, startMs: RUN.startMs, endMs: RUN.endMs, events: [] },
  });
  const all = texts.join("\n");
  for (const want of ["HEARTBEAT STEALTH", "I got out · overall calm 72 · Footsteps", "Hard · 2026-12-21", "Stabian Baths",
    "calm 70 · spotted 1× · 30 s", "GUARD REPORT", guardSummaryText(report.guardReport), "Simulated sample pulse, not a real player's heart.",
    "your baseline 80"]) {
    assert.ok(all.includes(want), `card shows "${want}"`);
  }
  assert.equal(CARD_W, 1200);
  assert.equal(CARD_H, 630);
});

test("chart labels never overlap, however many events land close together", () => {
  const measure = (str) => str.length * 7;
  // A practice run: 40 events within a few pixels of each other, plus a few far apart.
  const events = [
    ...Array.from({ length: 40 }, (_, i) => ({ x: 300 + i * 3, label: ["stun", "help", "pebble", "douse"][i % 4], tMs: i })),
    { x: 120, label: "L3", tMs: 0 }, { x: 125, label: "help", tMs: 1 }, { x: 650, label: "ALARM", tMs: 2 }, { x: 700, label: "escaped", tMs: 3 },
  ];
  const marks = groupEventLabels(events, measure, { left: 100, right: 720 });
  for (let i = 1; i < marks.length; i++) assert.ok(marks[i].left >= marks[i - 1].right + 6, `${marks[i - 1].label} / ${marks[i].label}`);
  for (const m of marks) assert.ok(m.left >= 100 && m.right <= 720, `${m.label} stays inside the chart`);
  assert.equal(marks.reduce((n, m) => n + m.events.length, 0), events.length, "every event is in exactly one label");
  assert.ok(marks.some((m) => /^\d+ events$/.test(m.label)), "a crowd becomes one '<n> events' label");
  const same = groupEventLabels([{ x: 10, label: "pebble" }, { x: 12, label: "pebble" }], measure, {});
  assert.deepEqual(same.map((m) => m.label), ["pebble ×2"]);
  const apart = groupEventLabels([{ x: 10, label: "help" }, { x: 200, label: "stun" }], measure, {});
  assert.deepEqual(apart.map((m) => m.label), ["help", "stun"], "events far apart keep their own labels");
});

test("each guard report kind has its own word tag, not only a colour", () => {
  const tags = ["heard your heartbeat", "heard you speak", "spotted you", "doors sealed"].map((what) => guardTag({ what }));
  assert.deepEqual(tags, ["HEART", "VOICE", "SEEN", "DOORS"]);
  assert.equal(guardTag({ what: "spotted you", practice: true }), "PRACTICE");
  assert.equal(guardLineParts({ atSecond: 1, what: "heard you speak", guard: "guard A" }).tag, "VOICE");
});
