// In the game itself (sample run): X sends a voice ring that guards hear, being caught and heard
// lands in the guard report, the calibration screen shows the camera check, and the results
// screen shows the guard report and saves the memory card.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TALK_REACH } from "../public/src/talk.js";

test("in the game: talking, the guard report, the camera check and the memory card", async () => {
  const gradient = { addColorStop() {} };
  const texts = [];
  const fontLog = [];
  const context = new Proxy({
    createRadialGradient: () => gradient,
    createLinearGradient: () => gradient,
    measureText: (str) => ({ width: String(str).length * 7 }),
    fillText(str) {
      texts.push(String(str));
      fontLog.push([String(str), this.font]);
    },
  }, { get: (target, key) => target[key] ?? (() => {}) });
  const blobs = [];
  const downloads = [];
  const makeCanvas = () => ({
    getContext: () => context,
    toBlob(fn, type) {
      blobs.push(type);
      fn(new Blob(["png"], { type }));
    },
  });
  const canvas = makeCanvas();
  const resultsMenu = { hidden: true };
  const saveStatus = { hidden: true, textContent: "" };
  const classes = new Set();
  const sampleButton = {
    hidden: true,
    classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) },
    addEventListener(type, fn) { buttons["#start-sample"] = fn; },
  };
  const buttons = {};
  const browser = {};
  Object.assign(globalThis, {
    window: browser,
    document: {
      getElementById: () => canvas,
      createElement: (tag) => (tag === "a" ? { click() { downloads.push(this.download); } } : makeCanvas()),
      querySelector: (selector) => (selector === "#results-menu" ? resultsMenu
        : selector === "#save-status" ? saveStatus
        : selector === "#start-sample" ? sampleButton
        : ["#save-card", "#save-report"].includes(selector)
          ? { addEventListener(type, fn) { buttons[selector] = fn; } } : undefined),
    },
    location: { protocol: "http:", host: "localhost", search: "" },
    WebSocket: class {},
    Image: class { naturalWidth = 1536; naturalHeight = 1024; },
    addEventListener() {},
    requestAnimationFrame() {},
  });
  await import("../public/src/game.js");
  const hb = browser.__hb;

  // Title: with no camera, the "play on a simulated pulse" button shows, in gold, and starts the run.
  hb.step(0.05);
  assert.equal(sampleButton.hidden, false, "the no-camera button shows on the title screen");
  assert.ok(classes.has("primary"), "with no camera it is the gold, main button");
  buttons["#start-sample"]();
  hb.step(0.5);
  assert.equal(hb.sample, true, "the button starts the simulated pulse");
  assert.equal(sampleButton.hidden, true, "and hides once the run starts");
  assert.equal(hb.state.mode, "calibrate");
  const check = hb.cameraCheck();
  assert.deepEqual([check.face.state, check.chest.state, check.light.state], ["sample", "sample", "sample"]);
  assert.ok(texts.includes("CAMERA CHECK · SIMULATED"), "the calibration screen draws the camera check");
  assert.ok(texts.includes("FACE") && texts.includes("CHEST") && texts.includes("LIGHT"));
  hb.step(9);
  hb.step(5);
  assert.equal(hb.state.mode, "play");
  assert.equal(hb.difficulty.label, "Normal", "difficulty untouched");

  // Guards get names for the report.
  const guards = hb.state.guards.filter((g) => g.label?.startsWith("guard "));
  assert.equal(guards[0].label, "guard A");
  assert.ok(guards.length >= 2);

  // X before play is over the title is ignored; in play it sends one voice ring.
  const p = hb.state.player;
  const g = guards[0];
  // Put guard A 6 m away down the longest open line from the player, facing away, on patrol.
  let best = 0;
  let angle = 0;
  for (let a = 0; a < Math.PI * 2; a += 0.05) {
    const reach = hb.level.castRay(p.x, p.y, a, 400);
    if (reach > best) [best, angle] = [reach, a];
  }
  assert.ok(best > 140, "an open line from the start");
  const metres = 6;
  for (const other of hb.state.guards) if (other !== g) [other.x, other.y] = [p.x + 4000, p.y + 4000];
  g.x = p.x + Math.cos(angle) * metres * 20;
  g.y = p.y + Math.sin(angle) * metres * 20;
  g.angle = angle;
  g.state = "patrol";
  g.wait = 99; // stand still at this spot
  hb.state.pings = [];
  hb.press("x");
  const voice = hb.state.pings.filter((w) => w.voice);
  assert.equal(voice.length, 1, "X sends one voice ring");
  assert.equal(voice[0].maxR, TALK_REACH);
  hb.press("x");
  assert.equal(hb.state.pings.filter((w) => w.voice).length, 1, "a second X inside the cooldown sends nothing");
  hb.step(0.6);
  const heard = hb.state.events.filter((e) => e.label === "heard" && e.detail?.kind === "voice");
  assert.equal(heard.length, 1, "guard A heard the voice ring");
  const d = heard[0].detail;
  assert.equal(d.guard, "guard A");
  assert.equal(d.level, "Peristyle Garden");
  assert.equal(d.ringMetres, 12);
  assert.ok(Math.abs(d.distanceMetres - metres) < 0.3, `distance ${d.distanceMetres} m`);
  assert.ok(d.bpm > 40 && d.bpm < 140);
  assert.ok(Number.isFinite(d.deltaBpm));
  assert.ok(g.heardFlash > 0 || g.state === "investigate", "he turns to listen, then comes to look");

  // Talking is a setting: off means no ring.
  hb.updateSettings({ talk: false });
  hb.talkGesture.cooldownUntilMs = -Infinity;
  hb.state.pings = [];
  hb.press("x");
  assert.equal(hb.state.pings.filter((w) => w.voice).length, 0, "turned off in settings: no voice ring");
  hb.updateSettings({ talk: true });
  // Paused: no ring either.
  hb.press("h");
  hb.talkGesture.cooldownUntilMs = -Infinity;
  hb.press("x");
  hb.talk({ type: "talk", t: 0 });
  assert.equal(hb.state.pings.filter((w) => w.voice).length, 0, "no voice ring while paused");
  hb.press("h");

  // The HUD's key hints are drawn at 14 px (17 px with large text), not 11.
  fontLog.length = 0;
  hb.step(0.05);
  const hint = fontLog.find(([str]) => str === "hold C to hold your breath");
  assert.ok(hint && /\b14px/.test(hint[1]), `breath hint font ${hint?.[1]}`);
  hb.updateSettings({ largeText: true });
  fontLog.length = 0;
  hb.step(0.05);
  assert.ok(/\b17px/.test(fontLog.find(([str]) => str === "hold C to hold your breath")?.[1]), "large text enlarges it");
  hb.updateSettings({ largeText: false });
  // Caught: guard A turns to face the player close by in the open and the meter is full.
  g.x = p.x + Math.cos(angle) * 50;
  g.y = p.y + Math.sin(angle) * 50;
  g.angle = angle + Math.PI;
  g.wait = 99;
  hb.state.respawnGrace = 0;
  hb.state.invisible = false;
  hb.state.detection = 0.999;
  hb.step(0.1);
  const caught = hb.state.events.filter((e) => e.label === "caught");
  assert.equal(caught.length, 1, "spotted");
  assert.equal(caught[0].detail.kind, "spotted");
  assert.equal(caught[0].detail.guard, "guard A");
  assert.ok(caught[0].detail.distanceMetres < 3.5);

  // The run report carries the guard report, marked simulated.
  const report = hb.report();
  const voiceLine = report.guardReport.find((r) => r.what === "heard you speak");
  assert.ok(voiceLine && voiceLine.simulated && voiceLine.guard === "guard A");
  assert.ok(report.guardReport.some((r) => r.what === "spotted you"));

  // Results screen: the guard report is drawn, the buttons show, and the memory card saves a PNG.
  hb.state.runEndMs = performance.now();
  hb.state.mode = "win";
  texts.length = 0;
  hb.step(0.05);
  assert.ok(texts.includes("GUARD REPORT"));
  assert.ok(texts.includes("guard A heard you speak"));
  assert.ok(texts.includes("simulated pulse"));
  assert.ok(texts.includes("SAVE MEMORY CARD"));
  texts.length = 0;
  const card = hb.memoryCardCanvas();
  assert.equal(card.width, 1200);
  assert.equal(card.height, 630);
  assert.ok(texts.includes("HEARTBEAT STEALTH"));
  assert.ok(texts.some((t) => t.startsWith("I got out · overall calm")));
  assert.ok(texts.includes("Simulated sample pulse, not a real player's heart."));
  hb.press("c");
  assert.deepEqual(blobs, ["image/png"], "C makes one PNG, only when asked");
  assert.equal(saveStatus.hidden, false);
  assert.equal(saveStatus.textContent, "Memory card saved (PNG)", "the note sits beside the buttons");
  assert.ok(!texts.includes("MEMORY CARD SAVED"), "no text over the chart");
  assert.match(downloads.at(-1), /^heartbeat-card-.*\.png$/);
  buttons["#save-card"]();
  assert.equal(blobs.length, 2, "the button saves the card too");
});
