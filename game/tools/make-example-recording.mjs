// Makes the SYNTHETIC example recording shipped in public/recordings/example-session.jsonl, so the
// replay mode and the analysis have something to show before a real session is recorded.
//
// It starts the real game server with --record --synthetic, runs the real game headless (no
// canvas output) connected to it, plays chapter III in practice mode along a fixed route, and
// pretends to be the laptop camera: a made-up pulse that rises with the alarm and with being
// seen, made-up SDK confidence, breathing, head movement (body controls: a still stretch vanishes
// Iona), a double blink, two moments of talking and one
// 11-second dropout. None of it is a person's heart. Replace the file with a real recording
// (game/recordings/*.jsonl) once you have one.
//
//   cd game && node tools/make-example-recording.mjs            (takes about 3 minutes, real time)

import { spawn } from "node:child_process";
import { copyFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { WebSocket } from "ws";

const GAME = fileURLToPath(new URL("../", import.meta.url));
const PORT = 18900 + Math.floor(Math.random() * 90);
const OUT = path.join(GAME, "public", "recordings", "example-session.jsonl");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

const server = spawn(process.execPath, ["server.js", "--record", "--synthetic", "--player", "example",
  "--note", "SYNTHETIC: made by tools/make-example-recording.mjs, not a real person's pulse"], {
  cwd: GAME, env: { ...process.env, PORT: String(PORT) }, stdio: "ignore",
});
const started = Date.now();
for (let i = 0; i < 60; i++) {
  try {
    await fetch(`http://127.0.0.1:${PORT}/api/health`);
    break;
  } catch {
    await wait(100);
  }
}
const post = (body) => fetch(`http://127.0.0.1:${PORT}/api/signal`, {
  method: "POST", body: JSON.stringify({ ...body, source: "laptop", sentAt: Date.now() }),
}).catch(() => {});

// --- The game, headless.
const gradient = { addColorStop() {} };
const context = new Proxy({ createRadialGradient: () => gradient, createLinearGradient: () => gradient, measureText: (s) => ({ width: String(s).length * 7 }) },
  { get: (t, k) => t[k] ?? (() => {}) });
const canvas = { getContext: () => context, style: {}, addEventListener() {}, focus() {} };
const memory = { "heartbeat-stealth.tutorialDone": "1", "heartbeat-stealth.unlocked": "3" };
const localStorage = { getItem: (k) => memory[k] ?? null, setItem: (k, v) => { memory[k] = String(v); } };
const browser = { localStorage, matchMedia: () => ({ matches: false }) };
Object.assign(globalThis, {
  window: browser, localStorage,
  document: { getElementById: () => canvas, createElement: () => canvas, querySelector: () => undefined, addEventListener() {} },
  location: { protocol: "http:", host: `127.0.0.1:${PORT}`, search: "" },
  WebSocket, Image: class {}, addEventListener() {}, requestAnimationFrame() {},
});
await import(new URL("../public/src/game.js", import.meta.url));
const hb = browser.__hb;
const ticker = setInterval(() => hb.step(1 / 30), 1000 / 30);

// --- The pretend camera.
let bpm = 74;
let tSec = 0;
let dropout = false; // the script turns this on for one stretch: no pulse, a "hold still" hint
let headStill = false; // the script holds the pretend head still for a while
const head = setInterval(() => {
  const motion = headStill ? 0.02 + rand() * 0.03 : 0.25 + rand() * 0.35;
  post({ type: "head", motion: Math.round(motion * 1000) / 1000, fps: 14 + Math.round(rand() * 2), t: Math.round((Date.now() - 120 - rand() * 60) * 1000) });
}, 100);
const camera = setInterval(async () => {
  tSec = (Date.now() - started) / 1000;
  const s = hb.state;
  const tense = (s.lockdown > 0 || s.escape > 0 ? 22 : 0) + 14 * Math.min(1, s.detection) + (s.hasCore ? 6 : 0);
  bpm += (74 + tense - bpm) * 0.18 + (rand() - 0.5) * 1.6;
  if (tSec < 3) post({ type: "status", status: "RUNNING", hint: "Chest not in view: sit back about 1 m, or tilt the screen back, so the camera sees you down to mid-chest" });
  else if (dropout) post({ type: "status", status: "RUNNING", hint: "Hold still for a moment" });
  else post({ type: "status", status: "RUNNING", hint: "" });
  if (tSec < 3 || dropout) return;
  const frameLagMs = 280 + rand() * 320; // the SDK reports a pulse for frames a little in the past
  const confidence = rand() < 0.1 ? 0.2 + rand() * 0.2 : 0.75 + rand() * 0.2;
  post({ type: "pulse", bpm: Math.round(bpm * 10) / 10, confidence: Math.round(confidence * 100) / 100, t: Math.round((Date.now() - frameLagMs) * 1000) });
  if (Math.floor(tSec) % 3 === 0) post({ type: "breathing", rpm: Math.round((13 + tense / 6 + rand()) * 10) / 10, t: Math.round((Date.now() - 500) * 1000) });
}, 950);

const hold = async (key, seconds) => {
  hb.keys.add(key);
  await wait(seconds * 1000);
  hb.keys.delete(key);
  await wait(250);
};
const until = async (test, ms = 60000) => {
  for (let t = 0; t < ms && !test(); t += 200) await wait(200);
  return test();
};

await until(() => hb.state.mode === "title" && hb.tracker.smoothed != null, 15000);
headStill = true; // sitting still for calibration, which sets the personal still line
hb.startChapter(2, { practice: true }); // chapter III, practice: being seen only warns
await until(() => hb.state.mode === "intro", 40000);
headStill = false;
hb.press("enter");
await wait(500);
hb.updateSettings({ view: "overhead", controls: "body" }); // map directions; vanish by keeping still
headStill = true; // keep the head still: Iona vanishes after a second
await wait(4000);
headStill = false; // move again: she reappears
await wait(6000); // a calm stretch
// A double blink (throws a pebble) and talking twice, like a player would.
const t0 = Date.now() * 1000;
post({ type: "blink", t: t0 });
post({ type: "blink", t: t0 + 260000 });
for (const [key, secs] of [["d", 2.5], ["s", 1.55], ["d", 2.02], ["s", 3.45], ["d", 4.88], ["w", 1.55], ["a", 2.5]]) await hold(key, secs);
post({ type: "talk", t: Date.now() * 1000 });
await wait(4000);
post({ type: "talk", t: Date.now() * 1000 });
dropout = true; // the camera loses the pulse for 11 s (the player moved), then finds it again
await wait(11000);
dropout = false;
await wait(5000);
for (const [key, secs] of [["d", 5.36], ["s", 2.02], ["d", 2.02], ["s", 1.8], ["d", 1], ["s", 1]]) await hold(key, secs);
const won = await until(() => hb.state.mode === "win", 30000);
await wait(2000);
clearInterval(camera);
clearInterval(head);
clearInterval(ticker);
server.kill("SIGINT");
await wait(800);
const dir = path.join(GAME, "recordings");
const newest = readdirSync(dir).filter((f) => f.endsWith("-example.jsonl"))
  .map((f) => path.join(dir, f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
copyFileSync(newest, OUT);
console.log(`${won ? "Reached the results screen" : "Did not reach the results screen"}; synthetic example written to ${OUT}`);
process.exit(0);
