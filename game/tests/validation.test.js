// Session recordings, the validation report and replays.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { openRecording, parseGameMessage, parseRecording, readRecording } from "../session-log.js";
import { analyzeSession, latencySvg, quantile, reportMarkdown, ringScatterSvg, timelineSvg } from "../validation.js";
import { ReplaySignal, replayReadings } from "../public/src/replay.js";
import { PulseTracker } from "../public/src/signals.js";

const EXAMPLE = fileURLToPath(new URL("../public/recordings/example-session.jsonl", import.meta.url));
const SERVER = fileURLToPath(new URL("../server.js", import.meta.url));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("the game's telemetry is checked before it is written", () => {
  assert.equal(parseGameMessage("not json"), null);
  assert.equal(parseGameMessage(JSON.stringify({ type: "game", event: "rm -rf" })), null, "unknown events are refused");
  assert.equal(parseGameMessage(JSON.stringify({ type: "pulse", event: "ring" })), null);
  const m = parseGameMessage(JSON.stringify({
    type: "game", event: "event", gameAt: 5, label: "heard", detail: { kind: "voice", bpm: 90, deep: { no: 1 } },
    "bad key": 1, long: "x".repeat(500), list: [1, 2], nan: null,
  }));
  assert.deepEqual(m, { type: "game", event: "event", gameAt: 5, label: "heard", detail: { kind: "voice", bpm: 90 }, long: "x".repeat(60), nan: null });
});

test("a recording is written as JSON lines and read back", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hb-rec-"));
  const rec = openRecording(dir, { player: "A b/../c", now: new Date("2026-12-21T10:00:00Z") });
  rec.write("sensor", 1000, { type: "pulse", bpm: 70, t: 999000 });
  rec.write("game", 1010, { type: "game", event: "ring", gameAt: 1009, radiusM: 2 });
  await rec.close();
  assert.equal(path.basename(rec.file), "session-2026-12-21-10-00-00-Abc.jsonl", "the player name cannot leave the folder");
  const { meta, lines } = readRecording(rec.file);
  assert.equal(meta.player, "Abc");
  assert.equal(meta.synthetic, false);
  assert.equal(lines.length, 2);
  assert.deepEqual(parseRecording('{"kind":"sensor","at":"x","msg":{}}\nbroken\n').lines, [], "bad lines are skipped");
});

test("the example recording is marked synthetic and gives every section of the report", () => {
  const rec = readRecording(EXAMPLE);
  assert.equal(rec.meta.synthetic, true);
  assert.match(rec.meta.note, /SYNTHETIC/);
  const s = analyzeSession(rec);
  assert.equal(s.synthetic, true);
  assert.ok(s.reliability.readings > 50);
  assert.ok(s.latencyMs.sdkToServer.n > 50 && s.latencyMs.sdkToServer.median > 200 && s.latencyMs.sdkToServer.median < 700);
  assert.ok(s.latencyMs.serverToGame.median < 50, "the game applies a reading within a frame or two");
  assert.ok(s.latencyMs.gameReaction.n > 10);
  assert.equal(s.reliability.dropouts, 1, "the 11 s dropout is found");
  assert.equal(s.failure.pulseLost, 1);
  assert.equal(s.failure.tenseWhileLost, 1, "while the pulse was lost the game counted the player as tense");
  assert.equal(s.failure.vanishedWhileLost, 0);
  assert.ok(s.heartRate.alarms.length === 1 && s.heartRate.alarms[0].rise > 10);
  assert.ok(s.detection.rings.heartbeat > 20 && s.detection.ringVsDeltaR > 0.5, "bigger rings when the pulse is higher");
  assert.equal(s.detection.chaptersCleared, 1);
  assert.ok(s.head.messages > 500 && s.head.perSecond >= 9 && s.head.vanishByHead >= 1, "body controls: head data and a vanish by keeping still");
  assert.ok(s.head.stillLine > 0.05 && s.head.stillLine < 0.15);
  const md = reportMarkdown([s]);
  assert.match(md, /### Body controls/);
  for (const heading of ["Signal latency", "Signal reliability", "Heart rate response", "Detection triggers", "Player testing", "Failure handling"]) {
    assert.ok(md.includes(`## ${heading}`), heading);
  }
  assert.match(md, /This session is a SYNTHETIC example/);
  for (const svg of [timelineSvg(s), latencySvg([s]), ringScatterSvg([s])]) {
    assert.match(svg, /^<svg /);
    assert.ok(!/NaN|undefined|Infinity/.test(svg), "no broken numbers in the chart");
  }
  assert.match(timelineSvg(s), /SYNTHETIC EXAMPLE/);
  assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5);
});

test("two players' recordings each get a row in the player table", () => {
  const rec = readRecording(EXAMPLE);
  const a = analyzeSession({ ...rec, meta: { ...rec.meta, player: "A", synthetic: false } });
  const b = analyzeSession({ ...rec, meta: { ...rec.meta, player: "B", synthetic: false } });
  const md = reportMarkdown([a, a, b]);
  assert.match(md, /\| A \| 2 \|/);
  assert.match(md, /\| B \| 1 \|/);
  assert.ok(!/SYNTHETIC/.test(md));
});

test("the browser replay feeds a recording's readings with their timing, labelled as a replay", () => {
  const data = replayReadings(readFileSync(EXAMPLE, "utf8"));
  assert.equal(data.meta.synthetic, true);
  assert.equal(data.readings[0].offsetMs, 0);
  const tracker = new PulseTracker();
  const replay = new ReplaySignal(tracker, data, { loop: false });
  assert.deepEqual(replay.replay, { synthetic: true });
  const pulses = [];
  replay.onPulse((m) => pulses.push(m));
  replay.update(0, 10000);
  replay.update(0, 11500);
  assert.match(replay.phoneHint, /Chest not in view/, "the recorded framing hint comes first");
  assert.equal(pulses.length, 0);
  const heads = [];
  replay.onHead((m) => heads.push(m));
  replay.update(0, 11800);
  assert.ok(heads.length > 0 && heads.every((m) => m.atMs === 11800), "head movement is replayed too");
  replay.update(0, 10000 + 10000);
  assert.ok(pulses.length >= 3, "about a pulse a second once readings start");
  assert.ok(replay.phoneAlive(20000));
  const firstPulse = data.readings.find((r) => r.msg.type === "pulse");
  assert.equal(tracker.history[0].raw, firstPulse.msg.bpm, "the recorded value, unchanged");
  replay.update(0, 10000 + 10 * 60 * 1000);
  assert.equal(replay.progress, 1);
});

async function startServer(t, args, env = {}) {
  const port = 19000 + Math.floor(Math.random() * 900);
  const child = spawn(process.execPath, [SERVER, ...args], { env: { ...process.env, PORT: String(port), ...env }, stdio: "pipe" });
  t.after(() => child.kill());
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`http://127.0.0.1:${port}/api/health`);
      return { port, child };
    } catch {
      await wait(100);
    }
  }
  throw new Error("server did not start");
}

test("--record writes the camera's readings and the game's telemetry, numbers only", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "hb-server-rec-"));
  const { port, child } = await startServer(t, ["--record", "--player", "P1"], { RECORD_DIR: dir });
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  await new Promise((resolve, reject) => socket.once("open", resolve).once("error", reject));
  await fetch(`http://127.0.0.1:${port}/api/signal`, { method: "POST", body: JSON.stringify({ type: "pulse", bpm: 77, confidence: 0.9, t: 1766300000000000, sentAt: 1766300000100, source: "laptop" }) });
  socket.send(JSON.stringify({ type: "game", event: "ring", gameAt: 1766300000200, radiusM: 2.2, kind: "heartbeat" }));
  socket.send(JSON.stringify({ type: "game", event: "nonsense" }));
  await wait(200);
  socket.close();
  child.kill("SIGINT");
  await new Promise((r) => child.once("exit", r));
  const file = readdirSync(dir).find((f) => f.endsWith("-P1.jsonl"));
  const { meta, lines } = readRecording(path.join(dir, file));
  assert.equal(meta.player, "P1");
  assert.deepEqual(lines.map((l) => [l.kind, l.msg.type, l.msg.event ?? null]), [["sensor", "pulse", null], ["game", "game", "ring"]]);
  assert.equal(lines[0].msg.sentAt, 1766300000100, "the helper's send time is kept for latency");
  assert.ok(!readFileSync(path.join(dir, file), "utf8").includes("data:image"), "no images");
});

test("--replay plays a recording back over the WebSocket, marked as a replay", async (t) => {
  const { port } = await startServer(t, ["--replay", EXAMPLE, "--speed", "20"]);
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  t.after(() => socket.close());
  const got = [];
  socket.on("message", (d) => got.push(JSON.parse(d)));
  await new Promise((resolve, reject) => socket.once("open", resolve).once("error", reject));
  await wait(1500);
  const pulses = got.filter((m) => m.type === "pulse");
  assert.ok(pulses.length > 0, "replayed pulses arrive");
  assert.ok(got.every((m) => m.replay === true && m.synthetic === true), "every message says replay (and synthetic for the example)");
  assert.ok(Math.abs(pulses[0].t / 1000 - Date.now()) < 5000, "SDK times are moved to now");
});

test("--replay with a file that does not exist says so and keeps serving the game", async (t) => {
  const { port, child } = await startServer(t, ["--replay", path.join(tmpdir(), "no-such-recording.jsonl")]);
  let errors = "";
  child.stderr.on("data", (d) => { errors += d; });
  await wait(300);
  const res = await fetch(`http://127.0.0.1:${port}/api/health`);
  assert.equal(res.ok, true, "the server is still up");
  assert.equal(child.exitCode, null);
  assert.match(errors, /Could not read the recording/);
});
