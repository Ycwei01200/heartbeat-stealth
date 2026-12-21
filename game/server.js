// Heartbeat Stealth game server.
// - Serves the browser game from ./public
// - Receives live SDK readings from the Android phone (POST /api/signal)
// - Forwards every reading to the game in the browser over a WebSocket (/ws)
// Nothing is stored on disk unless you ask for a recording (--record): readings live only in
// memory while the server runs.
//
// Validation tools (see README, "Technical validation"):
//   node server.js --record [--player A]     also writes this session's numbers to recordings/*.jsonl
//   node server.js --replay FILE [--speed 2] [--loop]   plays a recording back as if the camera sent it

import http from "node:http";
import os from "node:os";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { openRecording, parseGameMessage, readRecording } from "./session-log.js";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";

const PORT = Number(process.env.PORT || 8787);
const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".json": "application/json",
};

let lastPhoneContact = 0;

const ARGS = process.argv.slice(2);
const arg = (name) => {
  const i = ARGS.indexOf(name);
  return i >= 0 ? ARGS[i + 1] : undefined;
};
const RECORD = ARGS.includes("--record") || process.env.RECORD === "1";
const recorder = RECORD
  ? openRecording(process.env.RECORD_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), "recordings"), {
    player: arg("--player") ?? process.env.PLAYER ?? "",
    synthetic: ARGS.includes("--synthetic"),
    note: arg("--note") ?? "",
  })
  : null;
if (recorder) {
  const stop = async () => {
    await recorder.close();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");

  if (req.method === "POST" && url.pathname === "/api/signal") {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 4096) req.destroy();
    });
    req.on("error", () => {});
    req.on("end", () => {
      let msg = null;
      try {
        msg = parseSignal(body);
      } catch {
        msg = null;
      }
      if (!msg) {
        res.writeHead(400).end("bad signal");
        return;
      }
      lastPhoneContact = Date.now();
      recorder?.write("sensor", lastPhoneContact, msg);
      broadcast({ ...msg, receivedAt: lastPhoneContact });
      res.writeHead(204).end();
    });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, phoneSeenMsAgo: lastPhoneContact ? Date.now() - lastPhoneContact : null }));
    return;
  }

  if (req.method !== "GET") {
    res.writeHead(405).end();
    return;
  }

  // Static files. Normalise the path and refuse anything outside PUBLIC_DIR.
  let rel;
  try {
    rel = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname).replace(/^\/+/, "");
  } catch {
    res.writeHead(400).end();
    return;
  }
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      "Content-Type": TYPES[path.extname(file)] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    res.end(data);
  } catch {
    res.writeHead(404).end("not found");
  }
});

/** Accepts only the message shapes the sensors send, with sane numeric ranges. */
function parseSignal(text) {
  let m;
  try {
    m = JSON.parse(text);
  } catch {
    return null;
  }
  if (!m || typeof m !== "object") return null;
  const num = (v, lo, hi) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
  // Which sensor sent it: the laptop webcam helper says "laptop"; the phone app sends nothing.
  const source = m.source === "laptop" ? "laptop" : "phone";
  // When the sensor sent it (its own clock, ms), so recordings can measure the delay on the way.
  const sentAt = num(m.sentAt, 1e12, 1e14) ? { sentAt: m.sentAt } : {};
  if (m.type === "pulse" && num(m.bpm, 25, 240)) {
    return { type: "pulse", bpm: m.bpm, confidence: num(m.confidence, 0, 1) ? m.confidence : null, t: Number(m.t) || 0, source, ...sentAt };
  }
  if (m.type === "breathing" && num(m.rpm, 2, 60)) {
    return { type: "breathing", rpm: m.rpm, t: Number(m.t) || 0, source, ...sentAt };
  }
  // One detected blink, stamped with the SDK's timestamp (µs). The game decides what counts as
  // a deliberate double blink.
  if (m.type === "blink") {
    return { type: "blink", t: num(m.t, 0, Number.MAX_SAFE_INTEGER) ? m.t : 0, source, ...sentAt };
  }
  // The camera saw the player talking (sent when it starts, then about once a second while it
  // lasts), stamped with the SDK's timestamp (µs). The game turns it into a loud voice ring.
  if (m.type === "talk") {
    return { type: "talk", t: num(m.t, 0, Number.MAX_SAFE_INTEGER) ? m.t : 0, source, ...sentAt };
  }
  // How fast the head is moving (face widths per second) and how many landmark frames a second
  // arrive, from the laptop camera's face landmarks. Used by body controls (still head = vanish).
  if (m.type === "head" && num(m.motion, 0, 100)) {
    return { type: "head", motion: m.motion, fps: num(m.fps, 0, 240) ? m.fps : null, t: num(m.t, 0, Number.MAX_SAFE_INTEGER) ? m.t : 0, source, ...sentAt };
  }
  if (m.type === "status") {
    return { type: "status", status: String(m.status || "").slice(0, 40), hint: String(m.hint || "").slice(0, 120), source };
  }
  return null;
}

// The game only listens on this socket, so tiny messages are plenty. Every socket gets an error
// handler: without one, a single malformed frame from any client would crash the whole server.
const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 1024 });
wss.on("connection", (socket) => {
  socket.on("error", () => socket.terminate());
  // The game reports what it did with each reading (rings, guards hearing you, Shadow…). Only
  // kept while recording; otherwise ignored.
  socket.on("message", (data) => {
    if (!recorder) return;
    const msg = parseGameMessage(String(data));
    if (msg) recorder.write("game", Date.now(), msg);
  });
});
wss.on("error", (err) => console.error("WebSocket server error:", err.message));
// A broken HTTP request (bad headers, a dropped socket) closes that connection, not the server.
server.on("clientError", (_err, socket) => socket.destroy());
function broadcast(msg) {
  const text = JSON.stringify(msg);
  for (const client of wss.clients) if (client.readyState === 1) client.send(text);
}

server.listen(PORT, "0.0.0.0", () => {
  console.log(`\nHeartbeat Stealth is running.`);
  if (recorder) console.log(`  Recording this session's numbers (no images) to ${recorder.file}. Ctrl+C to stop.`);
  const replayFile = arg("--replay");
  if (replayFile) startReplay(replayFile, { speed: Number(arg("--speed")) || 1, loop: ARGS.includes("--loop") });
  console.log(`  Game (open on this laptop):  http://localhost:${PORT}`);
  console.log(`  Phone over USB:  run  adb reverse tcp:${PORT} tcp:${PORT}  and keep http://127.0.0.1:${PORT} in the phone app`);
  for (const ip of lanAddresses()) console.log(`  Phone over Wi-Fi: type  http://${ip}:${PORT}  in the phone app`);
  console.log("");
});

function lanAddresses() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((a) => a && a.family === "IPv4" && !a.internal)
    .map((a) => a.address);
}

/**
 * Plays a recording's camera readings back through the WebSocket with their original timing, as
 * if the camera were sending them now. Every replayed message carries replay: true (and the
 * recording's synthetic flag) so the game labels it as a replay, never as a live camera.
 */
function startReplay(file, { speed = 1, loop = false } = {}) {
  let recording;
  try {
    recording = readRecording(file);
  } catch (err) {
    // A wrong path should not take the game down: say so and keep serving it.
    console.error(`  Could not read the recording ${file} (${err.code || err.message}). The game still runs, without the replay.`);
    return;
  }
  const { meta, lines } = recording;
  const sensor = lines.filter((l) => l.kind === "sensor").sort((a, b) => a.at - b.at);
  if (!sensor.length) {
    console.error(`Nothing to replay in ${file}`);
    return;
  }
  console.log(`  Replaying ${sensor.length} camera readings from ${file}${meta.synthetic ? " (synthetic example)" : ""}${loop ? ", looping" : ""}.`);
  const play = () => {
    const first = sensor[0].at;
    const startedAt = Date.now();
    const shiftMs = startedAt - first;
    sensor.forEach((line, i) => {
      setTimeout(() => {
        const msg = { ...line.msg, replay: true, synthetic: Boolean(meta.synthetic) };
        if (Number.isFinite(msg.t) && msg.t > 0) msg.t += shiftMs * 1000; // keep SDK times in step with now
        if (Number.isFinite(msg.sentAt)) msg.sentAt += shiftMs;
        lastPhoneContact = Date.now();
        broadcast({ ...msg, receivedAt: lastPhoneContact });
        if (i === sensor.length - 1 && loop) setTimeout(play, 2000);
      }, (line.at - first) / speed);
    });
  };
  play();
}
