// Signal sources and smoothing.
//
// Every source (live SDK via the phone, or the keyboard mock used during development)
// feeds the same PulseTracker, so the game code never knows which one is active.
// The demo build uses LiveSignal; MockSignal exists so the game can be worked on
// without sitting in front of the camera, and is clearly labelled MOCK on screen.

/**
 * Turns noisy, irregular pulse readings into a steady "stress" value.
 *  - rejects readings with low SDK confidence (when the SDK provides one)
 *  - median of the last few readings (kills single outliers)
 *  - exponential smoothing over time (readings arrive at an irregular rate)
 *  - baseline = median of readings collected during calibration
 *  - after calibration the baseline follows you DOWN (never up): many players are a bit
 *    excited while calibrating, and a baseline that is too high would make the game trivially easy
 */
export class PulseTracker {
  constructor({ minConfidence = 0.0, medianWindow = 5, smoothingSeconds = 2.5 } = {}) {
    this.minConfidence = minConfidence;
    this.medianWindow = medianWindow;
    this.smoothingSeconds = smoothingSeconds;
    this.reset();
  }

  reset() {
    this.recent = [];
    this.smoothed = null;
    this.lastRaw = null;
    this.lastConfidence = null;
    this.lastUpdateMs = null;
    this.baseline = null;
    this.calibratedBaseline = null;
    this.calibrationSamples = null;
    this.history = []; // { tMs, raw, smoothed }
    this.breathingRpm = null;
    this.breathingAtMs = null;
    this.breathingHistory = []; // { tMs, rpm }
  }

  /** Records one breathing-rate reading (breaths per minute). */
  pushBreathing(rpm, nowMs) {
    if (!Number.isFinite(rpm) || rpm < 2 || rpm > 60) return false;
    this.breathingRpm = rpm;
    this.breathingAtMs = nowMs;
    this.breathingHistory.push({ tMs: nowMs, rpm });
    if (this.breathingHistory.length > 2000) this.breathingHistory.shift();
    return true;
  }

  /** The latest breathing rate, or null when none arrived in the last 12 seconds. */
  breathing(nowMs) {
    if (this.breathingAtMs == null || nowMs - this.breathingAtMs > 12000) return null;
    return this.breathingRpm;
  }

  /** Adds one SDK reading. Returns true if it was accepted. */
  push(bpm, confidence, nowMs) {
    if (!Number.isFinite(bpm) || bpm < 30 || bpm > 220) return false;
    if (confidence != null && confidence < this.minConfidence) return false;

    this.lastRaw = bpm;
    this.lastConfidence = confidence;
    this.recent.push(bpm);
    if (this.recent.length > this.medianWindow) this.recent.shift();
    const med = median(this.recent);

    if (this.smoothed == null) {
      this.smoothed = med;
    } else {
      const dt = Math.max(0.05, (nowMs - this.lastUpdateMs) / 1000);
      const alpha = 1 - Math.exp(-dt / this.smoothingSeconds);
      this.smoothed += alpha * (med - this.smoothed);
      // Baseline drifts down towards a calmer pulse (20 s time constant), at most 12 bpm below calibration.
      if (this.calibratedBaseline != null && this.baseline != null && !this.calibrationSamples && this.smoothed < this.baseline) {
        const floor = this.calibratedBaseline - 12;
        const beta = 1 - Math.exp(-dt / 20);
        this.baseline = Math.max(floor, this.baseline + beta * (this.smoothed - this.baseline));
      }
    }
    this.lastUpdateMs = nowMs;
    this.history.push({ tMs: nowMs, raw: bpm, smoothed: this.smoothed });
    if (this.calibrationSamples) this.calibrationSamples.push(med);
    return true;
  }

  beginCalibration() {
    this.recent = []; // only readings taken during calibration count towards the baseline
    this.calibrationSamples = [];
  }

  /** Ends calibration. Uses the median of the collected values so a cough or a glance away barely matters. */
  endCalibration() {
    const s = this.calibrationSamples || [];
    this.calibrationSamples = null;
    if (s.length >= 3) this.baseline = median(s);
    else if (this.smoothed != null) this.baseline = this.smoothed;
    this.calibratedBaseline = this.baseline;
    return this.baseline;
  }

  get calibrationCount() {
    return this.calibrationSamples ? this.calibrationSamples.length : 0;
  }

  /** Seconds since the last accepted reading (Infinity if none). */
  staleness(nowMs) {
    return this.lastUpdateMs == null ? Infinity : (nowMs - this.lastUpdateMs) / 1000;
  }

  /** Beats per minute above baseline (can be negative). */
  get delta() {
    if (this.smoothed == null || this.baseline == null) return 0;
    return this.smoothed - this.baseline;
  }

  /**
   * Stress in 0..1. 0 = at or below your own baseline, 1 = 15+ bpm above it.
   * (Camera pulse moves a few bpm when you get tense, so 15 is a full-scale reaction.)
   * The scale is relative to the player, so a naturally fast heart is not punished.
   */
  get stress() {
    return clamp(this.delta / 15, 0, 1);
  }
}

/** Live readings from the Android phone, forwarded by server.js over a WebSocket. */
export class LiveSignal {
  constructor(tracker) {
    this.tracker = tracker;
    this.kind = "LIVE SDK";
    this.active = true; // false while the keyboard mock is selected, so the two never mix
    this.connected = false;
    this.phoneStatus = "";
    this.phoneHint = "";
    this.source = "phone"; // which sensor is sending: "phone" or "laptop" (webcam helper)
    this.lastMessageMs = -Infinity;
    this.listeners = [];
    this.blinkListeners = [];
    this.lastBlinkMs = -Infinity; // when the sensor last reported a blink
    this.talkListeners = [];
    this.lastTalkMs = -Infinity; // when the sensor last reported talking
    this.readingListeners = []; // every pulse reading, kept or not (session recordings)
    this.headListeners = [];
    this.replay = null; // { synthetic } while the server is replaying a recording, not a live camera
    this.lastReplayMs = -Infinity;
    this.failures = 0; // connection attempts that never opened
    this.everConnected = false;
    this.connect();
  }

  /**
   * True once the game server has clearly not been found, e.g. the page is served from a
   * static host for a web demo. The title screen then offers the sample run instead.
   */
  get serverMissing() {
    return !this.everConnected && this.failures >= 2;
  }

  connect() {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    let opened = false;
    const retry = () => {
      if (!opened) this.failures += 1;
      // Back off when there is no server at all, so a static demo page stays quiet.
      setTimeout(() => this.connect(), this.serverMissing ? 10000 : 1000);
    };
    try {
      this.ws = new WebSocket(`${proto}://${location.host}/ws`);
    } catch {
      retry();
      return;
    }
    this.ws.onopen = () => {
      opened = true;
      this.connected = true;
      this.everConnected = true;
    };
    this.ws.onclose = () => {
      this.connected = false;
      retry();
    };
    this.ws.onmessage = (ev) => {
      let m;
      try {
        m = JSON.parse(ev.data);
      } catch {
        return;
      }
      this.lastMessageMs = performance.now();
      if (m.source === "laptop" || m.source === "phone") this.source = m.source;
      if (m.replay) {
        this.replay = { synthetic: Boolean(m.synthetic) };
        this.lastReplayMs = performance.now();
      } else if (performance.now() - this.lastReplayMs > 5000) this.replay = null;
      if (!this.active) return;
      if (m.type === "pulse") {
        const ok = this.tracker.push(m.bpm, m.confidence, performance.now());
        this.readingListeners.forEach((fn) => fn(m, ok));
        if (ok) this.listeners.forEach((fn) => fn(m));
      } else if (m.type === "breathing") {
        this.tracker.pushBreathing(m.rpm, performance.now());
      } else if (m.type === "blink") {
        this.lastBlinkMs = performance.now();
        this.blinkListeners.forEach((fn) => fn(m));
      } else if (m.type === "talk") {
        this.lastTalkMs = performance.now();
        this.talkListeners.forEach((fn) => fn(m));
      } else if (m.type === "head") {
        this.headListeners.forEach((fn) => fn(m));
      } else if (m.type === "status") {
        this.phoneStatus = m.status;
        this.phoneHint = m.hint;
      }
    };
  }

  onPulse(fn) {
    this.listeners.push(fn);
  }

  /** Calls `fn({ motion, fps, t })` for each head movement message (body controls). */
  onHead(fn) {
    this.headListeners.push(fn);
  }

  /** Calls `fn(message, kept)` for every pulse reading that arrives, kept by the tracker or not. */
  onReading(fn) {
    this.readingListeners.push(fn);
  }

  /** Sends the game's own telemetry back to the server (kept only while it records a session). */
  send(obj) {
    if (this.connected && this.ws?.readyState === 1) {
      try {
        this.ws.send(JSON.stringify(obj));
      } catch {
        // a closing socket: the next message will find it closed
      }
    }
  }

  /** Calls `fn` with each blink the camera reports ({ t } in SDK microseconds). */
  onBlink(fn) {
    this.blinkListeners.push(fn);
  }

  /** True once the camera has reported a blink in the last 30 s, so the HUD can offer it. */
  blinksArriving(nowMs = performance.now()) {
    return nowMs - this.lastBlinkMs < 30000;
  }

  /** Calls `fn` each time the camera reports talking ({ t } in SDK microseconds). */
  onTalk(fn) {
    this.talkListeners.push(fn);
  }

  /** True if the phone has sent anything in the last few seconds. */
  phoneAlive() {
    return performance.now() - this.lastMessageMs < 4000;
  }

  update() {}
}

/**
 * Sample pulse for playing without a phone (the "sample run"), and for development.
 * The game raises it when things get tense (setTension: being spotted, the alarm, a guard
 * close by), like a real player's heart would, and it settles back when they ease off.
 * Hold P to act out extra panic: the pulse climbs while P is held and settles once released.
 * Press B to act out a deliberate double blink (throws a pebble, like blinking twice at the camera).
 * Press X to act out speaking (a voice ring, like talking in front of the camera).
 * Hold E to act out keeping your head still (body controls: still for a second = vanish).
 * Development keys: "]" raise the resting pulse, "[" lower it, "\\" reset it.
 * Produces readings about once a second with a little noise, like the real SDK.
 */
export const PANIC_RISE = 35; // bpm above resting that holding P reaches
export const TENSION_RISE = 30; // bpm above resting that full in-game tension reaches
const RISE_RATE = 10; // bpm per second while tension pulls the pulse up
const CALM_RATE = 6; // bpm per second back down: slower than it went up, like a real heart

export class MockSignal {
  constructor(tracker, { restingBpm = 72, keys } = {}) {
    this.tracker = tracker;
    this.kind = "SAMPLE PULSE";
    this.connected = true;
    this.target = restingBpm;
    this.current = restingBpm;
    this.nextReadingMs = 0;
    this.listeners = [];
    this.blinkListeners = [];
    this.talkListeners = [];
    this.headListeners = [];
    this.nextHeadMs = 0;
    this.keys = keys ?? new Set();
    this.panicking = false;
    this.tension = 0; // 0..1, set by the game every frame
    this.breathRpm = 15;
    this.calmFor = 0; // seconds of low tension, which slows the sample breathing
    this.nextBreathMs = 0;
    if (!keys && typeof addEventListener === "function") {
      addEventListener("keydown", (e) => this.keys.add(e.key.toLowerCase()));
      addEventListener("keyup", (e) => this.keys.delete(e.key.toLowerCase()));
      addEventListener("blur", () => this.keys.clear());
    }
    this.restingBpm = restingBpm;
    this.defaultRestingBpm = restingBpm;
  }

  onPulse(fn) {
    this.listeners.push(fn);
  }

  phoneAlive() {
    return true;
  }

  onBlink(fn) {
    this.blinkListeners.push(fn);
  }

  blinksArriving() {
    return true;
  }

  /** Two blinks 250 ms apart, sent the same way the camera sends them. */
  doubleBlink(nowMs) {
    const t = Math.round(nowMs * 1000);
    for (const blink of [{ type: "blink", t }, { type: "blink", t: t + 250000 }]) {
      this.blinkListeners.forEach((fn) => fn(blink));
    }
  }

  onTalk(fn) {
    this.talkListeners.push(fn);
  }

  onHead(fn) {
    this.headListeners.push(fn);
  }

  /** One "talk" message, sent the same way the camera sends one when you start speaking. */
  talk(nowMs) {
    const m = { type: "talk", t: Math.round(nowMs * 1000) };
    this.talkListeners.forEach((fn) => fn(m));
  }

  /** How tense the situation is, 0..1. The pulse drifts towards resting + 30 bpm × tension. */
  setTension(value) {
    this.tension = Math.max(0, Math.min(1, Number(value) || 0));
  }

  update(dt, nowMs) {
    if (this.keys.has("]")) this.restingBpm = Math.min(120, this.restingBpm + 30 * dt);
    if (this.keys.has("[")) this.restingBpm = Math.max(50, this.restingBpm - 30 * dt);
    if (this.keys.has("\\")) this.restingBpm = this.defaultRestingBpm;
    const rest = this.restingBpm;
    const settle = rest + TENSION_RISE * this.tension;
    if (this.keys.has("p")) {
      this.panicking = true;
      this.target = Math.min(Math.max(rest + PANIC_RISE, settle), Math.max(this.target, settle) + 30 * dt);
    } else if (this.target < settle) {
      this.target = Math.min(settle, this.target + RISE_RATE * dt);
    } else if (this.target > settle) {
      // Calming down (after P, a scare or the danger passing) is slower than getting worked up.
      this.target = Math.max(settle, this.target - CALM_RATE * dt);
    }
    if (this.panicking && !this.keys.has("p") && this.target <= settle) this.panicking = false;
    this.current += (this.target - this.current) * Math.min(1, dt * 0.8);
    // Sample breathing: settles slow (about 10/min) after a few calm seconds, quickens with tension.
    this.calmFor = this.tension < 0.12 && !this.panicking ? this.calmFor + dt : 0;
    const breathTarget = this.panicking ? 24 : this.calmFor > 4 ? 10 : 14 + 8 * this.tension;
    this.breathRpm += (breathTarget - this.breathRpm) * Math.min(1, dt * 0.35);
    if (nowMs >= this.nextBreathMs) {
      this.nextBreathMs = nowMs + 2500 + Math.random() * 1000;
      this.tracker.pushBreathing(this.breathRpm + (Math.random() - 0.5), nowMs);
    }
    // Head movement ten times a second: everyday fidgeting, or nearly none while E is held.
    if (nowMs >= this.nextHeadMs) {
      this.nextHeadMs = nowMs + 100;
      const motion = this.keys.has("e") ? 0.02 + Math.random() * 0.02 : 0.25 + Math.random() * 0.25;
      this.headListeners.forEach((fn) => fn({ type: "head", motion, fps: 15, t: Math.round(nowMs * 1000), atMs: nowMs }));
    }
    if (nowMs >= this.nextReadingMs) {
      this.nextReadingMs = nowMs + 800 + Math.random() * 600;
      const bpm = this.current + (Math.random() - 0.5) * 4;
      if (this.tracker.push(bpm, 0.9, nowMs)) this.listeners.forEach((fn) => fn({ bpm, confidence: 0.9 }));
    }
  }

  /** Called by the jump-scare and the alarm: a jolt that then settles back like any other rise. */
  startle() {
    this.target = Math.min(150, this.target + 22);
  }
}

/**
 * Signal lights: how long (seconds) a reading may be old and still count as fresh or late.
 * Breathing and blinks arrive less often than the pulse, so they get longer limits.
 */
export const LIGHT_LIMITS = { heart: { fresh: 3, late: 8 }, breath: { fresh: 8, late: 15 }, blink: { fresh: 10, late: 30 } };

/** "fresh" | "late" | "off" for an age in seconds; "off" and "sample" pass straight through. */
export function freshness(age, { fresh, late }) {
  if (age === "off" || age === "sample") return age;
  return age <= fresh ? "fresh" : age <= late ? "late" : "off";
}

export function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  if (n === 0) return NaN;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}
