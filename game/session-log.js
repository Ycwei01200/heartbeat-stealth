// Session recordings for the Technical Validation write-up: numbers only, never images.
//
// One recording is a JSON Lines file. The first line describes the session; every line after it
// is one thing that happened, stamped with the laptop's clock when the game server saw it:
//
//   {"kind":"meta","format":"heartbeat-stealth-session","version":1,"player":"A","startedAt":"…","synthetic":false}
//   {"kind":"sensor","at":1766300000123,"msg":{"type":"pulse","bpm":74.2,"confidence":0.91,"t":1766300000010000,"sentAt":1766300000101,"source":"laptop"}}
//   {"kind":"game","at":1766300000140,"msg":{"type":"game","event":"ring","gameAt":1766300000139,"radiusM":2.1,…}}
//
// "sensor" lines are what the camera helper sent (SDK timestamp t in µs, the helper's send time,
// SDK confidence). "game" lines are what the game did with them (pulse applied, rings, guards
// hearing or seeing you, Shadow, pulse lost and back). The laptop camera, the server and the
// browser all run on one computer, so their wall clocks agree and latencies can be measured.
// Recordings stay on that computer (game/recordings/ is git-ignored) unless you copy one out.

import { createWriteStream, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

export const FORMAT = "heartbeat-stealth-session";

/** Opens a new recording file in `dir`. Returns { file, write(kind, at, msg), close() }. */
export function openRecording(dir, { player = "", synthetic = false, note = "", now = new Date() } = {}) {
  mkdirSync(dir, { recursive: true });
  const stamp = now.toISOString().slice(0, 19).replace(/[:T]/g, "-");
  const safePlayer = String(player).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24);
  const file = path.join(dir, `session-${stamp}${safePlayer ? `-${safePlayer}` : ""}.jsonl`);
  const out = createWriteStream(file, { flags: "wx" });
  const line = (obj) => out.write(`${JSON.stringify(obj)}\n`);
  line({ kind: "meta", format: FORMAT, version: 1, player: safePlayer || "player", startedAt: now.toISOString(), synthetic: Boolean(synthetic), note: String(note).slice(0, 200) });
  return {
    file,
    write(kind, at, msg) {
      line({ kind, at, msg });
    },
    close() {
      return new Promise((resolve) => out.end(resolve));
    },
  };
}

/** Reads a recording: { meta, lines } with lines in file order. Bad lines are skipped. */
export function parseRecording(text) {
  let meta = null;
  const lines = [];
  for (const raw of String(text).split(/\r?\n/)) {
    if (!raw.trim()) continue;
    let obj;
    try {
      obj = JSON.parse(raw);
    } catch {
      continue;
    }
    if (obj?.kind === "meta" && !meta) meta = obj;
    else if ((obj?.kind === "sensor" || obj?.kind === "game") && Number.isFinite(obj.at) && obj.msg && typeof obj.msg === "object") lines.push(obj);
  }
  return { meta: meta ?? { kind: "meta", format: FORMAT, version: 1, player: "player", synthetic: false }, lines };
}

export function readRecording(file) {
  return parseRecording(readFileSync(file, "utf8"));
}

const GAME_EVENTS = new Set(["pulse", "ring", "event", "state", "signal", "run", "calibrated", "vanish"]);

/**
 * Accepts only the game's own telemetry shapes from the browser: a known event name and flat
 * numbers, booleans and short strings (one level of nesting for a guard report detail).
 */
export function parseGameMessage(text) {
  let m;
  try {
    m = JSON.parse(text);
  } catch {
    return null;
  }
  if (!m || m.type !== "game" || !GAME_EVENTS.has(m.event)) return null;
  const clean = (obj, depth) => {
    const out = {};
    for (const [key, value] of Object.entries(obj).slice(0, 24)) {
      if (!/^[A-Za-z][A-Za-z0-9]{0,23}$/.test(key)) continue;
      if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
      else if (typeof value === "boolean") out[key] = value;
      else if (typeof value === "string") out[key] = value.slice(0, 60);
      else if (value === null) out[key] = null;
      else if (depth === 0 && value && typeof value === "object" && !Array.isArray(value)) out[key] = clean(value, 1);
    }
    return out;
  };
  return clean(m, 0);
}
