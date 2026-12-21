// Heartbeat Stealth: laptop webcam sensor.
//
// Runs the Presage SmartSpectra SDK (Node.js) on the laptop's own camera and sends each new
// pulse value, breathing rate, each detected blink, when you talk, and the SDK's framing hint
// to the game server, on exactly the same HTTP path the Android phone app uses. Only numbers
// leave this process; camera frames stay inside the SDK on this laptop and are never saved.
//
//   cd laptop-camera && npm install && npm start
//
// The API key is read from SMARTSPECTRA_API_KEY, or from presage.apiKey in
// phone-app/local.properties (git-ignored), so the same key works for both sensors.
// SERVER=http://127.0.0.1:8787 is the default game server address.
// BLINK=0 stops asking the SDK for blinks (a double blink throws a pebble in the game).
// BLINK_LOG=1 prints every blink the SDK reports, to check detection before playing.
// TALK=0 stops asking the SDK for talking (speaking sends a loud voice ring in the game).
// TALK_LOG=1 prints each talk message sent, to check detection before playing.
// HEAD=0 stops asking for face landmarks (body controls: keep your head still to vanish).
// HEAD_LOG=1 prints head movement and how many landmark frames a second arrive.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  SmartSpectraSDK,
  CameraSelection,
  ValidationCode,
  ProcessingStatus,
  MetricType,
  breathingMetrics,
  cardioMetrics,
  decodeMetrics,
} from "@smartspectra/node-sdk";
import { createBlinkReader, createTalkReader, readBlinks, readTalk } from "./blinks.js";
import { createHeadReader, readHead } from "./head.js";

const SERVER = process.env.SERVER || "http://127.0.0.1:8787";
const HERE = path.dirname(fileURLToPath(import.meta.url));

function apiKey() {
  if (process.env.SMARTSPECTRA_API_KEY) return process.env.SMARTSPECTRA_API_KEY.trim();
  try {
    const props = readFileSync(path.join(HERE, "..", "phone-app", "local.properties"), "utf8");
    const line = props.split(/\r?\n/).find((l) => l.trim().startsWith("presage.apiKey="));
    return line ? line.split("=").slice(1).join("=").trim() : "";
  } catch {
    return "";
  }
}

const key = apiKey();
if (!key) {
  console.error("No Presage API key found. Set SMARTSPECTRA_API_KEY, or put presage.apiKey=... in phone-app/local.properties.");
  process.exit(1);
}

let serverWarned = false;
async function send(body) {
  try {
    await fetch(`${SERVER}/api/signal`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, source: "laptop", sentAt: Date.now() }),
    });
    serverWarned = false;
  } catch {
    if (!serverWarned) console.error(`Game server not reachable at ${SERVER}. Start it with: cd game && npm start`);
    serverWarned = true;
  }
}

// Plain-language hints for the SDK's readiness codes, shown in the game.
const HINTS = {
  [ValidationCode.kNoFaceFound]: "No face found: sit in front of the laptop camera",
  [ValidationCode.kMultipleFacesFound]: "More than one face: only one player in view",
  [ValidationCode.kFaceNotCentered]: "Centre your face in the camera",
  [ValidationCode.kFaceSizeOutOfRange]: "Move a little closer or further away",
  [ValidationCode.kTooDark]: "Too dark: add light in front of you",
  [ValidationCode.kTooBright]: "Too bright: avoid light behind or straight into the camera",
  [ValidationCode.kChestNotVisible]: "Chest not in view: sit back about 1 m, or tilt the screen back, so the camera sees you down to mid-chest",
  [ValidationCode.kCameraTuning]: "Camera is adjusting, hold still",
  [ValidationCode.kFrameRateTooLow]: "Camera frame rate too low: close other camera apps",
  [ValidationCode.kExcessiveMotion]: "Hold still for a moment",
  [ValidationCode.kFaceTooClose]: "Lean back a little",
  [ValidationCode.kFaceTooFar]: "Move a little closer",
  [ValidationCode.kFaceTooHigh]: "Face too high in the picture",
  [ValidationCode.kFaceTooLow]: "Face too low in the picture",
  [ValidationCode.kFaceNotForward]: "Look towards the screen",
};

const BLINK = process.env.BLINK !== "0";
const BLINK_LOG = process.env.BLINK_LOG === "1";
const TALK = process.env.TALK !== "0";
const TALK_LOG = process.env.TALK_LOG === "1";
const HEAD = process.env.HEAD !== "0";
const HEAD_LOG = process.env.HEAD_LOG === "1";

const sdk = new SmartSpectraSDK({
  apiKey: key,
  // Pulse and breathing by default (slow breathing charges Shadow faster in the game).
  // BREATHING=0 asks for pulse only. Either way the SDK waits until it sees you down to mid-chest.
  // Blinking (MetricType.BLINKING, from the SDK's face bundle) is added unless BLINK=0,
  // and talking (MetricType.TALKING, same bundle) unless TALK=0.
  requestedMetrics: [
    ...cardioMetrics,
    ...(process.env.BREATHING === "0" ? [] : breathingMetrics),
    ...(BLINK ? [MetricType.BLINKING] : []),
    ...(TALK ? [MetricType.TALKING] : []),
    // Face landmarks for body controls; only one movement number per message leaves this process.
    ...(HEAD ? [MetricType.FACE_LANDMARKS] : []),
  ],
  enableTelemetry: false,
});

let status = "STARTING";
let lastPulseTs = 0;
let lastBreathTs = 0;
const blinkReader = createBlinkReader();
const talkReader = createTalkReader();
const headReader = createHeadReader();
let lastHint = "";

sdk.on("processingStatus", (s) => {
  status = Object.keys(ProcessingStatus).find((k) => ProcessingStatus[k] === s)?.slice(1).toUpperCase() ?? String(s);
  console.log(`SDK status: ${status}`);
  send({ type: "status", status, hint: lastHint });
});

sdk.on("validationStatus", (code, _ts, hint) => {
  const text = code === ValidationCode.kOk ? "" : HINTS[code] || hint || "Adjust the camera";
  if (text === lastHint) return;
  lastHint = text;
  if (text) console.log(`Hint: ${text}`);
  send({ type: "status", status, hint: text });
});

const ts = (m) => Number(m.timestamp ?? 0);

sdk.on("metrics", (buf) => {
  let m;
  try {
    m = decodeMetrics(buf);
  } catch {
    return;
  }
  for (const s of m?.cardio?.pulseRate ?? []) {
    if (ts(s) > lastPulseTs && s.value > 0) {
      lastPulseTs = ts(s);
      gotPulse = true;
      process.stdout.write(`\rpulse ${s.value.toFixed(1)} bpm  (SDK confidence ${(s.confidence ?? 0).toFixed(2)})   `);
      send({ type: "pulse", bpm: s.value, confidence: s.confidence ?? null, t: lastPulseTs });
    }
  }
  // A blink is reported once, when it starts; the game pairs two into a deliberate throw.
  for (const t of readBlinks(blinkReader, m?.face?.blinking)) {
    if (BLINK_LOG) console.log(`\nblink at ${t} µs`);
    send({ type: "blink", t });
  }
  // Talking: sent when it starts and about once a second while it lasts.
  for (const t of readTalk(talkReader, m?.face?.talking)) {
    if (TALK_LOG) console.log(`\ntalking at ${t} µs`);
    send({ type: "talk", t });
  }
  // Head movement, at most ten times a second (worked out here from the landmarks).
  for (const h of readHead(headReader, m?.face?.landmarks)) {
    if (HEAD_LOG) console.log(`\nhead motion ${h.motion.toFixed(3)} face widths/s, landmarks ${h.fps} fps`);
    send({ type: "head", t: h.t, motion: h.motion, fps: h.fps });
  }
  for (const s of m?.breathing?.rate ?? []) {
    if (ts(s) > lastBreathTs && s.value > 0) {
      lastBreathTs = ts(s);
      send({ type: "breathing", rpm: s.value, t: lastBreathTs });
    }
  }
});

// While the SDK keeps holding readings back for the same reason, repeat the hint every
// 10 s so the window never looks frozen.
let gotPulse = false;
setInterval(() => {
  if (!gotPulse && lastHint) console.log(`Still waiting: ${lastHint}`);
}, 10000).unref();

sdk.on("error", (code, message, retryable) => {
  console.error(`\nSmartSpectra error ${code}: ${message}${retryable ? " (the SDK will retry)" : ""}`);
  send({ type: "status", status: "ERROR", hint: String(message).slice(0, 100) });
});

async function shutdown() {
  console.log("\nStopping the camera...");
  try {
    await sdk.stopAsync();
    await sdk.destroy();
  } finally {
    process.exit(0);
  }
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

// CAMERA=<number> picks another camera from the list printed below (default: the first).
function startWhenCameraFound() {
  let cameras = [];
  try {
    cameras = SmartSpectraSDK.availableCameras();
  } catch (e) {
    console.error(`Could not list cameras: ${e.message}`);
  }
  if (!cameras.length) {
    console.error("No camera found yet: plug one in, close other apps using it, and check Windows camera privacy. Retrying in 5 s...");
    send({ type: "status", status: "NO CAMERA", hint: "No camera found on the laptop" });
    setTimeout(startWhenCameraFound, 5000);
    return;
  }
  cameras.forEach((c, i) => console.log(`  camera ${i}: ${c.name ?? c.id}`));
  const pick = cameras[Number(process.env.CAMERA) || 0] ?? cameras[0];
  console.log(`Using camera: ${pick.name ?? pick.id}`);
  try {
    sdk.useCamera(CameraSelection.byId(pick.id), { width: 1280, height: 720 });
    sdk.start();
  } catch (e) {
    // e.g. a wrong API key, no credits, or the camera taken by another app.
    console.error(`Could not start measuring: ${e.message}`);
    send({ type: "status", status: "ERROR", hint: String(e.message).slice(0, 100) });
    process.exitCode = 1;
    return;
  }
  console.log(`Measuring from the laptop camera, sending to ${SERVER}. Ctrl+C to stop.`);
  console.log("Sit about an arm's length away with your face and upper chest in view. The first pulse takes about 12 s.");
}
startWhenCameraFound();
