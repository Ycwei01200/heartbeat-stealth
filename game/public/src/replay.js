// Replay a recorded session in the browser, with no server and no camera: the camera readings
// from a recording (game/recordings/*.jsonl, or the example shipped in public/recordings) are fed
// to the game with their original timing, so the pulse, breathing, blinks, talking and framing
// hints are a real player's (or, for the shipped example until it is replaced, clearly marked
// synthetic data). The game always labels this as a replay, never as a live camera.

export const EXAMPLE_RECORDING = "recordings/example-session.jsonl";

/** The camera readings of a recording, as { meta, readings: [{ offsetMs, msg }] } from its text. */
export function replayReadings(text) {
  let meta = { player: "player", synthetic: false };
  const rows = [];
  for (const raw of String(text).split(/\r?\n/)) {
    if (!raw.trim()) continue;
    let obj;
    try {
      obj = JSON.parse(raw);
    } catch {
      continue;
    }
    if (obj?.kind === "meta") meta = { ...meta, ...obj };
    else if (obj?.kind === "sensor" && Number.isFinite(obj.at) && obj.msg?.type) rows.push(obj);
  }
  rows.sort((a, b) => a.at - b.at);
  const first = rows[0]?.at ?? 0;
  return { meta, readings: rows.map((r) => ({ offsetMs: r.at - first, msg: r.msg })) };
}

/** A pulse source with the same shape as the live and sample ones, fed from a recording. */
export class ReplaySignal {
  constructor(tracker, { meta, readings }, { loop = true } = {}) {
    this.tracker = tracker;
    this.meta = meta;
    this.readings = readings;
    this.loop = loop;
    this.kind = "REPLAY";
    this.connected = true;
    this.replay = { synthetic: Boolean(meta?.synthetic) };
    this.source = "laptop";
    this.phoneStatus = "";
    this.phoneHint = "";
    this.listeners = [];
    this.blinkListeners = [];
    this.talkListeners = [];
    this.headListeners = [];
    this.lastBlinkMs = -Infinity;
    this.lastMessageMs = -Infinity;
    this.startMs = null;
    this.next = 0;
    this.loops = 0;
  }

  onPulse(fn) {
    this.listeners.push(fn);
  }

  onBlink(fn) {
    this.blinkListeners.push(fn);
  }

  onTalk(fn) {
    this.talkListeners.push(fn);
  }

  onHead(fn) {
    this.headListeners.push(fn);
  }

  blinksArriving(nowMs = performance.now()) {
    return nowMs - this.lastBlinkMs < 30000;
  }

  phoneAlive(nowMs = performance.now()) {
    return nowMs - this.lastMessageMs < 4000;
  }

  /** Where the replay is, 0..1, for the badge. */
  get progress() {
    return this.readings.length ? this.next / this.readings.length : 0;
  }

  update(dt, nowMs) {
    if (!this.readings.length) return;
    if (this.startMs == null) this.startMs = nowMs;
    const elapsed = nowMs - this.startMs;
    while (this.next < this.readings.length && this.readings[this.next].offsetMs <= elapsed) {
      this.deliver(this.readings[this.next].msg, nowMs);
      this.next += 1;
    }
    if (this.next >= this.readings.length && this.loop) {
      this.startMs = nowMs + 1000;
      this.next = 0;
      this.loops += 1;
    }
  }

  deliver(msg, nowMs) {
    this.lastMessageMs = nowMs;
    // SDK times are replaced by the game clock, so blink and talk pairing work as they did live.
    const t = Math.round(nowMs * 1000);
    if (msg.type === "pulse") {
      if (this.tracker.push(msg.bpm, msg.confidence ?? null, nowMs)) this.listeners.forEach((fn) => fn({ ...msg, t }));
    } else if (msg.type === "breathing") {
      this.tracker.pushBreathing(msg.rpm, nowMs);
    } else if (msg.type === "blink") {
      this.lastBlinkMs = nowMs;
      this.blinkListeners.forEach((fn) => fn({ type: "blink", t }));
    } else if (msg.type === "talk") {
      this.talkListeners.forEach((fn) => fn({ type: "talk", t }));
    } else if (msg.type === "head") {
      this.headListeners.forEach((fn) => fn({ type: "head", motion: msg.motion, fps: msg.fps ?? null, t, atMs: nowMs }));
    } else if (msg.type === "status") {
      this.phoneStatus = msg.status ?? "";
      this.phoneHint = msg.hint ?? "";
    }
  }

  setTension() {}
}
