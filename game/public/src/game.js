// Heartbeat Stealth: main loop, game states, drawing.
//
// How your real heart rate drives the game (everything is relative to YOUR baseline):
//  - stress 0..1 = (smoothed pulse - baseline) / 15 bpm
//  - HEARTBEAT SONAR: a beat paced to measured BPM sends a ring that guards can hear.
//    A faster heart = more rings; a tenser heart = bigger rings.
//  - CALM CHARGE: while calm you store "shadow". Hold SPACE to spend it and vanish.
//    Too stressed (stress > 0.6) and your hands shake: you can't vanish.
//  - guard flashlights and cameras see further, and spot you faster, when you are stressed
//  - three levels; scares (guards bursting out, alarms) are there to push your pulse up
//
// The heart rate comes from the Presage SmartSpectra SDK on the phone (see signals.js).

import { Level, LEVELS, TILE } from "./level.js";
import { Guard, Camera } from "./guard.js";
import { PulseTracker, LiveSignal, MockSignal, clamp } from "./signals.js";
import { Sound } from "./audio.js";
import { drawRunChart } from "./chart.js";
import { paintRomanMap } from "./roman-map.js";
import { drawThirdPerson, drawTacticalMap, nearbyPatrols, toWorldMovement } from "./first-person.js";
import { Collisions } from "../vendor/collisions/Collisions.mjs";
import { advanceBeat, createWave, drawTarot, PULSE_COST, TAROT, WALL_REACH, waveRadius, waveReaches, WAVE_LIFE, WAVE_TRAVEL } from "./heartbeat.js";

const W = 1280;
const HUD_H = 96; // info strip above the map
const WORLD_H = 720;
const H = 844;
const VIEW_H = H - HUD_H;
const CALIBRATION_SECONDS = 20;
const SAMPLE_CALIBRATION_SECONDS = 6; // the sample pulse is steady, so a short calibration is enough
const SAMPLE_MIN_READINGS = 4;
const PLAYER_R = 11; // drawing and detection size
const PLAYER_BODY_R = 9; // round collision body: slides around wall corners instead of catching on them
const MOUSE_TURN = 0.0035; // radians per pixel of mouse movement while the pointer is locked
const ALIGN_SNAP = Math.PI / 6; // walking within 30° of a corridor eases the camera straight along it
const CALM = 0.2; // below this stress you charge shadow
const SHAKY = 0.6; // above this you can't vanish
const COLORS = {
  bg: "#070a12",
  player: "#ff5d73",
  calm: "#5eead4",
  guard: "#fbbf24",
  alert: "#f43f5e",
  camera: "#c084fc",
  core: "#38bdf8",
  exit: "#4ade80",
  intel: "#facc15",
  text: "#e2e8f0",
  dim: "#7c8aa5",
};

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const darkness = document.createElement("canvas");
darkness.width = W;
darkness.height = WORLD_H;
const dctx = darkness.getContext("2d");
const terrain = document.createElement("canvas");
terrain.width = W;
terrain.height = WORLD_H;
const terrainCtx = terrain.getContext("2d");
let paintedLevel;
const tarotArt = new Image();
tarotArt.src = new URL("../assets/tarot-portraits.png", import.meta.url).href;
const tarotStage = new Image();
tarotStage.src = new URL("../assets/tarot-stage.png", import.meta.url).href;
const viewArt = {
  textures: new Image(),
  guard: new Image(),
  canopy: new Image(),
  idle: new Image(),
  gaits: new Image(),
};
viewArt.textures.src = new URL("../assets/view-textures.png", import.meta.url).href;
viewArt.guard.src = new URL("../assets/view-guard.png", import.meta.url).href;
viewArt.canopy.src = new URL("../assets/view-canopy.png", import.meta.url).href;
viewArt.idle.src = new URL("../assets/iona-idle.png", import.meta.url).href;
viewArt.gaits.src = new URL("../assets/iona-gaits.png", import.meta.url).href;
const floorCanvas = document.createElement("canvas");
floorCanvas.width = 384;
floorCanvas.height = 108;
const atlasCanvas = document.createElement("canvas");
atlasCanvas.width = atlasCanvas.height = 256;
viewArt.floorSurface = {
  canvas: floorCanvas,
  context: floorCanvas.getContext("2d"),
  atlasContext: atlasCanvas.getContext("2d", { willReadFrequently: true }),
};

const sound = new Sound();
const tracker = new PulseTracker();
const keys = new Set();

// The game starts on the live SDK signal. "T" on the title screen starts a sample run on a
// simulated pulse (hold P to act out panic), so anyone can try the game without the phone.
// "M" still toggles the same simulated pulse for development.
const live = new LiveSignal(tracker);
let mock = null;
let signal = live;

let level = new Level(0);

const state = {
  mode: "title", // title | calibrate | intro | play | caught | clear | win
  modeTime: 0,
  levelIndex: 0,
  player: { x: 0, y: 0, heading: 0, facing: 1, moving: false, sneaking: false, stride: 0 },
  perspective: "third",
  controlsOpen: false,
  checkpoint: null,
  hasCore: false,
  guards: [], // guards + cameras ("watchers")
  scares: [], // { def, guard, fired }
  intelLeft: [],
  detection: 0,
  charge: 0.5, // shadow charge 0..1
  invisible: false,
  shaky: false,
  pings: [],
  pulseQueued: false,
  tarot: [],
  tarotOffer: [],
  tarotFocus: 0,
  lockdown: 0,
  alarmIn: 0,
  escape: 0, // seconds left before the doors seal (level 3)
  lastTick: 0,
  shake: 0,
  flash: 0,
  heartPhase: 0,
  patrolCue: { ahead: false, behind: false },
  footstepIn: 0,
  calibrationOk: false,
  runStartMs: 0,
  runEndMs: 0,
  events: [], // { tMs, label }
  levelStats: [], // per level: { name, stressSum, time, caught, intel, intelTotal, score }
  cur: null, // stats of the level being played
  radioCooldown: 0,
  caughtReason: "",
};

addEventListener("keydown", (e) => {
  sound.unlock();
  const k = e.key.toLowerCase();
  // The Esc that only released the mouse should not also quit the run.
  if (k === "escape" && performance.now() - pointerReleasedAt < 250) return;
  if (!e.repeat) onKey(k);
  keys.add(k);
  if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(k)) e.preventDefault();
});
addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
addEventListener("blur", () => keys.clear());

// Mouse steering: click the game to lock the pointer, then move the mouse to turn.
// Esc releases the pointer (the browser does that); a second Esc leaves the run as before.
let mouseTurn = 0;
let pointerReleasedAt = -Infinity;
canvas.addEventListener?.("click", () => {
  if (state.mode === "play" && state.perspective === "third" && !state.controlsOpen) canvas.requestPointerLock?.();
});
addEventListener("mousemove", (e) => {
  if (document.pointerLockElement === canvas && state.mode === "play") mouseTurn += e.movementX * MOUSE_TURN;
});
document.addEventListener?.("pointerlockchange", () => {
  if (document.pointerLockElement !== canvas) pointerReleasedAt = performance.now();
});

function onKey(k) {
  if (k === "n") sound.toggleMute();
  if (state.controlsOpen || (k === "h" && ["play", "intro"].includes(state.mode))) {
    if (k === "h" || k === "escape") {
      state.controlsOpen = !state.controlsOpen;
      if (state.controlsOpen) releasePointer();
      keys.clear();
    }
    return;
  }
  if (k === "v" && ["play", "intro"].includes(state.mode)) {
    state.perspective = state.perspective === "third" ? "overhead" : "third";
    if (state.perspective !== "third") releasePointer();
    return;
  }
  if (state.mode === "title") {
    if (k === "m") useSample(signal === live);
    if (k === "t" || (k === "enter" && live.serverMissing)) {
      useSample(true);
      setMode("calibrate");
    } else if (k === "enter") setMode("calibrate");
  } else if (state.mode === "calibrate" && k === "escape") {
    tracker.calibrationSamples = null;
    setMode("title");
  } else if (state.mode === "calibrate" && k === "enter" && state.calibrationOk) {
    finishCalibration();
  } else if (state.mode === "intro" && (k === "enter" || k === " ")) {
    setMode("play");
  } else if (state.mode === "clear" && k !== "escape") {
    const count = state.tarotOffer.length;
    if (count && (k === "arrowleft" || k === "arrowright")) {
      state.tarotFocus = (state.tarotFocus + count + (k === "arrowleft" ? -1 : 1)) % count;
    } else if (k === "enter" || /^[1-3]$/.test(k)) {
      const card = state.tarotOffer[k === "enter" ? state.tarotFocus : Number(k) - 1];
      if (card) {
        state.tarot.push(card);
        state.tarotOffer = [];
        nextLevel();
      }
    }
  } else if (state.mode === "play" && k === "f" && state.charge >= pulseCost()) {
    state.pulseQueued = true;
  } else if (state.mode === "win" && (k === "enter" || k === "r")) {
    tracker.reset();
    setMode("title");
  } else if (["play", "intro", "clear"].includes(state.mode) && k === "escape") {
    state.alarmIn = 0;
    setMode("title");
  }
}

/** Switch between the phone's live pulse and the simulated sample pulse. */
function useSample(on) {
  if (on && !mock) mock = new MockSignal(tracker);
  const next = on ? mock : live;
  if (next === signal) return;
  signal = next;
  live.active = signal === live;
  tracker.reset();
}

function isSample() {
  return signal === mock;
}

function calibrationSeconds() {
  return isSample() ? SAMPLE_CALIBRATION_SECONDS : CALIBRATION_SECONDS;
}

function minCalibrationReadings() {
  return isSample() ? SAMPLE_MIN_READINGS : 6;
}

/** Which of the three level steps the player is on: 0 core, 1 alarm, 2 exit. */
function objectiveStep() {
  if (!state.hasCore) return 0;
  return state.alarmIn > 0 || state.lockdown > 0 ? 1 : 2;
}

function releasePointer() {
  if (document.pointerLockElement === canvas) document.exitPointerLock?.();
}

function setMode(mode) {
  if (mode !== "play") releasePointer();
  state.mode = mode;
  state.modeTime = 0;
  state.controlsOpen = false;
  if (mode === "calibrate") {
    tracker.baseline = null;
    tracker.beginCalibration();
  }
}

function finishCalibration() {
  tracker.endCalibration();
  state.runStartMs = performance.now();
  state.events = [];
  state.levelStats = [];
  state.tarot = [];
  state.tarotOffer = [];
  tracker.history = tracker.history.filter((h) => h.tMs >= state.runStartMs - 1000);
  loadLevel(0);
}

function loadLevel(index) {
  state.levelIndex = index;
  level = new Level(index);
  state.guards = [
    ...level.guardDefs.map((d) => new Guard(level, d)),
    ...level.cameraDefs.map((d) => new Camera(level, d)),
  ];
  state.scares = level.scares.map((def) => {
    const guard = new Guard(level, { path: def.path, wait: 1.0 }, { dormant: true });
    state.guards.push(guard);
    return { def, guard, fired: false };
  });
  state.intelLeft = level.intel.map((p) => ({ ...p }));
  state.cur = { name: level.name, stressSum: 0, time: 0, caught: 0, intel: 0, intelTotal: level.intel.length, score: 0 };
  state.levelStats.push(state.cur);
  state.hasCore = false;
  state.checkpoint = { ...level.start };
  state.charge = 0.5;
  state.lockdown = 0;
  state.alarmIn = 0;
  state.escape = 0;
  respawn();
  addEvent(`L${index + 1}`);
  setMode("intro");
}

function respawn() {
  const p = state.player;
  p.x = state.checkpoint.x;
  p.y = state.checkpoint.y;
  // Face the farthest point of the route that is still in view, so the opening
  // shot looks down the corridor instead of into the next corner's wall.
  const route = level.path(p, state.hasCore ? level.exit : level.core);
  const next = route.slice(0, 8).filter((n) => level.lineOfSight(p.x, p.y, n.x, n.y)).pop() ?? route[0];
  p.heading = next ? Math.atan2(next.y - p.y, next.x - p.x) : 0;
  p.facing = 1;
  p.moving = false;
  p.sneaking = false;
  p.stride = 0;
  state.detection = 0;
  state.pings = [];
  state.pulseQueued = false;
  state.invisible = false;
  state.patrolCue = { ahead: false, behind: false };
  state.footstepIn = 0;
  state.guards.forEach((g) => g.reset());
  // A scare that already fired stays awake; one that didn't stays hidden.
  for (const s of state.scares) if (s.fired) s.guard.dormant = false;
  if (state.hasCore && level.def.escapeTimer) state.escape = level.def.escapeTimer;
}

function nextLevel() {
  if (state.levelIndex + 1 < LEVELS.length) loadLevel(state.levelIndex + 1);
}

function hasTarot(id) {
  return state.tarot.some((card) => card.id === id);
}

function pulseCost() {
  return hasTarot("magician") ? 0.25 : PULSE_COST;
}

function addEvent(label) {
  state.events.push({ tMs: performance.now(), label });
}

// ---------------------------------------------------------------- update

let lastMs = performance.now();
function frame(nowMs) {
  const dt = clamp((nowMs - lastMs) / 1000, 0, 0.05);
  lastMs = nowMs;
  signal.update(dt, nowMs);
  update(dt, nowMs);
  draw(nowMs);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

function update(dt, nowMs) {
  if (state.controlsOpen) return;
  state.modeTime += dt;
  state.shake = Math.max(0, state.shake - dt * 3);
  state.flash = Math.max(0, state.flash - dt * 1.2);
  if (state.mode !== "play") {
    for (const wave of state.pings) wave.age += dt;
    state.pings = state.pings.filter((wave) => wave.age < WAVE_LIFE);
  }

  const bpm = tracker.smoothed;
  const { phase, beat } = advanceBeat(state.heartPhase, bpm || 0, dt);
  state.heartPhase = phase;
  if (beat && !["title", "play"].includes(state.mode)) sound.heartbeat(tracker.stress);
  if (state.alarmIn > 0) {
    state.alarmIn = Math.max(0, state.alarmIn - dt);
    if (state.alarmIn === 0) startLockdown();
  }

  if (state.mode === "calibrate") {
    const secs = calibrationSeconds();
    state.calibrationOk = state.modeTime >= secs && tracker.calibrationCount >= minCalibrationReadings();
    if (state.calibrationOk && state.modeTime >= secs + 1.5) finishCalibration();
    return;
  }
  if (state.mode === "intro") {
    if (state.modeTime > 4) setMode("play");
    return;
  }
  if (state.mode === "caught") {
    if (state.modeTime > 1.8) {
      respawn();
      state.mode = "play";
    }
    return;
  }
  if (state.mode !== "play") return;

  const stress = gameStress(nowMs);
  const signalLost = tracker.staleness(nowMs) > 8;
  const cur = state.cur;
  cur.stressSum += stress * dt;
  cur.time += dt;
  state.lockdown = Math.max(0, state.lockdown - dt);
  state.radioCooldown = Math.max(0, state.radioCooldown - dt);

  // --- player movement. Shift = sneak (slower, smaller heartbeat rings).
  const p = state.player;
  let ix = 0;
  let iy = 0;
  if (keys.has("a")) ix -= 1;
  if (keys.has("d")) ix += 1;
  if (keys.has("w") || keys.has("arrowup")) iy -= 1;
  if (keys.has("s") || keys.has("arrowdown")) iy += 1;
  const turn = Number(keys.has("arrowright")) - Number(keys.has("arrowleft"));
  if (state.perspective === "third") {
    p.heading = (p.heading + turn * 2.25 * dt + mouseTurn) % (Math.PI * 2);
    // Walking straight on without steering: settle the camera along the corridor.
    if (!turn && !mouseTurn && iy < 0 && !ix) p.heading = alignHeading(p.heading, dt);
    const world = toWorldMovement(p.heading, ix, -iy);
    ix = world.x;
    iy = world.y;
  } else {
    ix += turn;
    ix = clamp(ix, -1, 1);
    if (ix || iy) p.heading = Math.atan2(iy, ix);
  }
  const sneaking = keys.has("shift");
  p.sneaking = sneaking;
  const moving = ix !== 0 || iy !== 0;
  const len = Math.hypot(ix, iy) || 1;
  const speed = sneaking ? 85 * (hasTarot("chariot") ? 1.25 : 1) : 150;
  const oldX = p.x;
  const oldY = p.y;
  mouseTurn = 0;
  moveWithCollision(p, (ix / len) * speed * dt, (iy / len) * speed * dt, dt);
  p.moving = p.x !== oldX || p.y !== oldY;
  if (p.x !== oldX) p.facing = Math.sign(p.x - oldX);
  if (p.moving) p.stride += Math.hypot(p.x - oldX, p.y - oldY) * Math.PI / 32;
  const inShadow = level.isShadowAt(p.x, p.y);

  // --- calm charge and vanishing.
  state.shaky = stress >= SHAKY || signalLost;
  const wantVanish = keys.has(" ");
  const wasInvisible = state.invisible;
  state.invisible = wantVanish && !state.pulseQueued && state.charge > 0.02 && !state.shaky;
  if (state.invisible) state.charge = Math.max(0, state.charge - dt * 0.28 * (hasTarot("star") ? 0.7 : 1));
  else if (stress < CALM && !signalLost) {
    const recharge = inShadow ? (hasTarot("hermit") ? 0.28 : 0.14) : 0.07;
    state.charge = Math.min(1, state.charge + dt * recharge);
  }
  if (state.invisible && !wasInvisible) sound.vanish();

  // --- guards and cameras.
  for (const g of state.guards) {
    g.speedBoost = state.lockdown > 0 ? 1.45 : 1;
    g.update(dt);
  }
  if (state.perspective === "third") {
    state.patrolCue = nearbyPatrols(level, p, state.guards);
    state.footstepIn = Math.max(0, state.footstepIn - dt);
    if (!state.footstepIn && (state.patrolCue.ahead || state.patrolCue.behind)) {
      if (state.patrolCue.ahead) sound.footstep(false);
      if (state.patrolCue.behind) sound.footstep(true, state.patrolCue.ahead ? 0.14 : 0);
      state.footstepIn = 0.42;
    }
  }

  advanceWaves(dt);
  if (beat) {
    const attack = state.pulseQueued;
    state.pulseQueued = false;
    sound.heartbeat(stress, attack);
    if (attack) {
      state.charge = Math.max(0, state.charge - pulseCost());
      state.pings.push(createWave(p, 110, hasTarot("tower") ? 3 : 1.8));
    } else if (!state.invisible) {
      const motion = moving ? (sneaking ? 0.75 : 1.15) : 0.6;
      const reach = (45 + 165 * stress) * motion * (hasTarot("moon") ? 0.75 : 1);
      state.pings.push(createWave(p, reach));
    }
  }

  // --- scares: hidden guards burst out when you walk past.
  for (const s of state.scares) {
    if (s.fired) continue;
    if (Math.hypot(p.x - s.def.centre.x, p.y - s.def.centre.y) < s.def.radius * TILE) {
      s.fired = true;
      s.guard.wake({ x: p.x, y: p.y });
      sound.sting();
      state.shake = 1;
      state.flash = 0.5;
      addEvent("scare");
      if (signal === mock) mock.startle();
    }
  }

  // --- detection.
  let seen = 0;
  let seenByCamera = false;
  if (!state.invisible) {
    for (const g of state.guards) {
      const s = g.sees(p.x, p.y, stress);
      if (s <= 0) continue;
      seen = Math.max(seen, s);
      if (g instanceof Camera) {
        seenByCamera = true;
        g.alertFlash = 1;
      } else if (g.state === "patrol") g.hear({ x: p.x, y: p.y });
    }
  }
  if (seenByCamera && state.radioCooldown === 0) {
    radioNearestGuard(p);
    state.radioCooldown = 2.5;
  }
  if (seen > 0) {
    let rate = 0.9 * seen * (1 + 1.6 * stress);
    if (inShadow) rate *= 0.5;
    if (state.lockdown > 0) rate *= 1.3;
    if (seenByCamera) rate *= 1.2;
    state.detection += rate * dt;
  } else {
    state.detection = Math.max(0, state.detection - dt * 0.35);
  }
  if (state.detection >= 1) return getCaught("SPOTTED");

  // --- escape timer (level 3).
  if (state.escape > 0) {
    state.escape -= dt;
    if (state.escape < 10 && Math.ceil(state.escape) !== state.lastTick) {
      state.lastTick = Math.ceil(state.escape);
      sound.tick();
    }
    if (state.escape <= 0) {
      state.escape = 0;
      return getCaught("DOORS SEALED");
    }
  }

  // --- pickups.
  for (const it of state.intelLeft) {
    if (!it.taken && Math.hypot(p.x - it.x, p.y - it.y) < 20) {
      it.taken = true;
      cur.intel += 1;
      sound.intel();
    }
  }
  if (!state.hasCore && Math.hypot(p.x - level.core.x, p.y - level.core.y) < 22) grabCore();
  if (state.hasCore && Math.hypot(p.x - level.exit.x, p.y - level.exit.y) < 24) clearLevel();
}

function advanceWaves(dt) {
  for (const wave of state.pings) {
    const previousAge = wave.age;
    wave.age += dt;
    if (previousAge >= WAVE_TRAVEL) continue;
    for (const g of state.guards) {
      if (!(g instanceof Guard) || g.dormant || (!wave.stun && g.state !== "patrol")) continue;
      if (Math.hypot(g.x - wave.x, g.y - wave.y) > waveRadius(wave)) continue;
      const clear = level.lineOfSight(wave.x, wave.y, g.x, g.y);
      if (!waveReaches(wave, g, clear, previousAge)) continue;
      if (wave.stun) {
        g.stun(wave.stun);
        sound.blip(260, 0.15);
        addEvent("stun");
      } else if (g.hear(wave)) {
        sound.suspicious();
        addEvent("heard");
      }
    }
  }
  state.pings = state.pings.filter((wave) => wave.age < WAVE_LIFE);
}

function radioNearestGuard(p) {
  let best = null;
  let bestD = Infinity;
  for (const g of state.guards) {
    if (g instanceof Camera || g.dormant || g.stunned > 0) continue;
    const d = Math.hypot(g.x - p.x, g.y - p.y);
    if (d < bestD) {
      best = g;
      bestD = d;
    }
  }
  if (best && best.hear({ x: p.x, y: p.y })) sound.suspicious();
}

function grabCore() {
  state.hasCore = true;
  state.checkpoint = { x: level.core.x, y: level.core.y };
  sound.pickup();
  state.alarmIn = 0.35;
}

function startLockdown() {
  sound.alarm(3);
  state.flash = 1;
  state.shake = 1.2;
  state.lockdown = level.def.lockdownSeconds;
  if (level.def.escapeTimer) state.escape = level.def.escapeTimer;
  addEvent("ALARM");
  if (signal === mock) mock.startle();
}

function getCaught(reason) {
  state.cur.caught += 1;
  state.caughtReason = reason;
  state.player.moving = false;
  addEvent("caught");
  sound.caught();
  state.shake = 1;
  setMode("caught");
}

function clearLevel() {
  const cur = state.cur;
  cur.score = levelScore(cur);
  addEvent("escaped");
  sound.win();
  state.escape = 0;
  state.lockdown = 0;
  state.alarmIn = 0;
  if (state.levelIndex + 1 >= LEVELS.length) {
    state.runEndMs = performance.now();
    saveBest(totalScore());
    setMode("win");
  } else {
    state.tarotOffer = drawTarot(state.tarot);
    state.tarotFocus = Math.floor(state.tarotOffer.length / 2);
    setMode("clear");
  }
}

/**
 * Stress as the game uses it. If no reading arrived for 8 s (face covered, out of frame),
 * treat the player as tense instead of freezing the last value, so hiding from the camera never helps.
 */
function gameStress(nowMs = performance.now()) {
  return tracker.staleness(nowMs) > 8 ? Math.max(0.5, tracker.stress) : tracker.stress;
}

// --- Movement physics, built on the open-source "collisions" library (MIT, vendored in
// public/vendor/collisions). Every wall tile is a box, the player is a circle, and the
// library's overlap vector pushes the circle back out, so it slides along walls and
// round corners. Two small assists sit on top: a nudge round a corner you hit almost
// head-on, and a gentle pull towards the middle of one-tile corridors.
let physics = null;

function physicsFor(lvl) {
  if (physics?.level === lvl) return physics;
  const system = new Collisions();
  for (let ty = 0; ty < lvl.rows; ty++) {
    for (let tx = 0; tx < lvl.cols; tx++) {
      if (lvl.isWallTile(tx, ty)) {
        system.createPolygon(tx * TILE, ty * TILE, [[0, 0], [TILE, 0], [TILE, TILE], [0, TILE]]);
      }
    }
  }
  const body = system.createCircle(0, 0, PLAYER_BODY_R);
  physics = { level: lvl, system, body, result: system.createResult() };
  return physics;
}

/** Push the circle at (x, y) out of every wall it overlaps; returns the resolved position. */
function resolveWalls(phys, x, y) {
  const { system, body, result } = phys;
  body.x = x;
  body.y = y;
  for (let pass = 0; pass < 3; pass++) {
    system.update();
    let hit = false;
    for (const wall of body.potentials()) {
      if (body.collides(wall, result) && result.overlap > 0) {
        body.x -= result.overlap * result.overlap_x;
        body.y -= result.overlap * result.overlap_y;
        hit = true;
      }
    }
    if (!hit) break;
  }
  return { x: body.x, y: body.y };
}

function moveWithCollision(p, dx, dy, dt = 1 / 60) {
  const phys = physicsFor(level);
  const want = Math.hypot(dx, dy);
  if (!want) return;
  // Sub-steps keep a fast step from skipping through a wall corner.
  const steps = Math.max(1, Math.ceil(want / 4));
  let x = p.x;
  let y = p.y;
  for (let i = 0; i < steps; i++) ({ x, y } = resolveWalls(phys, x + dx / steps, y + dy / steps));
  const moved = Math.hypot(x - p.x, y - p.y);

  // Corner assist: blocked almost head-on, but the way ahead is open a few pixels to one
  // side? Slide that way instead of standing still against the corner.
  if (moved < want * 0.35) {
    const ux = dx / want;
    const uy = dy / want;
    const probe = TILE * 0.6;
    for (const side of [1, -1]) {
      for (const off of [6, 10, 14]) {
        const sx = -uy * side * off;
        const sy = ux * side * off;
        if (!level.isWallAt(p.x + sx + ux * probe, p.y + sy + uy * probe) &&
            !level.isWallAt(p.x + sx + ux * (probe - PLAYER_BODY_R), p.y + sy + uy * (probe - PLAYER_BODY_R))) {
          const nudge = Math.min(want, off);
          ({ x, y } = resolveWalls(phys, p.x - uy * side * nudge, p.y + ux * side * nudge));
          p.x = x;
          p.y = y;
          return;
        }
      }
    }
  }

  // Corridor centring: in a one-tile corridor, ease towards its middle line.
  const tx = Math.floor(x / TILE);
  const ty = Math.floor(y / TILE);
  const pull = Math.min(1, dt * 6);
  if (Math.abs(dx) > Math.abs(dy) && level.isWallTile(tx, ty - 1) && level.isWallTile(tx, ty + 1)) {
    ({ x, y } = resolveWalls(phys, x, y + ((ty + 0.5) * TILE - y) * pull));
  } else if (Math.abs(dy) > Math.abs(dx) && level.isWallTile(tx - 1, ty) && level.isWallTile(tx + 1, ty)) {
    ({ x, y } = resolveWalls(phys, x + ((tx + 0.5) * TILE - x) * pull, y));
  }
  p.x = x;
  p.y = y;
}

/** Ease a heading that is nearly along a corridor axis onto that axis. */
function alignHeading(heading, dt) {
  const quarter = Math.PI / 2;
  const target = Math.round(heading / quarter) * quarter;
  const diff = target - heading;
  if (Math.abs(diff) > ALIGN_SNAP || Math.abs(diff) < 1e-4) return heading;
  return heading + diff * Math.min(1, dt * 2.5);
}

// ---------------------------------------------------------------- scoring

function levelScore(s) {
  const avgStress = s.time ? s.stressSum / s.time : 0;
  const score = 90 - avgStress * 60 - s.caught * 8 + s.intel * 4;
  return Math.round(clamp(score, 0, 100));
}

function totalScore() {
  const done = state.levelStats.filter((s) => s.score > 0 || s.time > 0);
  if (!done.length) return 0;
  return Math.round(done.reduce((a, s) => a + s.score, 0) / done.length);
}

function calmRank(score) {
  if (score >= 90) return "Ghost";
  if (score >= 75) return "Shadow";
  if (score >= 55) return "Footsteps";
  if (score >= 35) return "Pounding";
  return "Drumline";
}

function loadBest() {
  try {
    return Number(localStorage.getItem("hb-best")) || 0;
  } catch {
    return 0;
  }
}

function saveBest(score) {
  try {
    if (score > loadBest()) localStorage.setItem("hb-best", String(score));
  } catch {
    // storage blocked: the best score just isn't remembered
  }
}

// ---------------------------------------------------------------- drawing

function draw(nowMs) {
  if (state.mode === "clear") {
    drawClear();
    return;
  }
  ctx.save();
  if (state.shake > 0) ctx.translate((Math.random() - 0.5) * 14 * state.shake, (Math.random() - 0.5) * 14 * state.shake);
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(-20, -20, W + 40, H + 40);
  ctx.translate(0, HUD_H);

  const inGame = ["intro", "play", "caught", "win"].includes(state.mode);
  prepareTerrain();
  if (inGame && state.perspective === "third") {
    drawThirdPersonScene();
  } else if (inGame) {
    ctx.scale(1, VIEW_H / WORLD_H);
    ctx.drawImage(terrain, 0, 0);
    drawObjectives(nowMs);
    drawWatchersAndLight(false);
    drawPings();
    drawPlayer();
  } else {
    ctx.scale(1, VIEW_H / WORLD_H);
    ctx.drawImage(terrain, 0, 0);
    drawWatchersAndLight(true);
  }
  ctx.restore();

  if (state.flash > 0) {
    ctx.fillStyle = `rgba(244,63,94,${0.45 * state.flash})`;
    ctx.fillRect(0, 0, W, H);
  }
  if ((state.lockdown > 0 || state.escape > 0) && state.mode === "play") {
    const a = 0.08 + 0.08 * Math.sin(nowMs / 120);
    ctx.fillStyle = `rgba(244,63,94,${a})`;
    ctx.fillRect(0, 0, W, H);
  }
  drawVignette();

  if (state.mode === "title") centered(() => drawTitle(nowMs));
  else if (state.mode === "calibrate") centered(() => drawCalibration());
  else drawHud(nowMs);
  if (isSample() && (state.mode === "play" || state.mode === "intro") && !state.controlsOpen) drawSampleChip();
  if (state.mode === "intro") drawIntro();
  if (state.mode === "caught") drawBanner(state.caughtReason, "Back to the last checkpoint. Breathe.", COLORS.alert);
  if (state.mode === "win") centered(drawWin);
  if (state.controlsOpen) drawControls();
}

function prepareTerrain() {
  if (paintedLevel !== level) {
    terrainCtx.clearRect(0, 0, W, WORLD_H);
    paintRomanMap(terrainCtx, level);
    paintedLevel = level;
  }
}

function drawThirdPersonScene() {
  const objects = state.guards.filter((guard) => !guard.dormant).map((guard) => ({
    x: guard.x,
    y: guard.y,
    kind: guard instanceof Camera ? "camera" : "guard",
    alert: guard.stunned > 0 || guard.alertFlash > 0,
    color: guard.stunned > 0 ? COLORS.core : guard.alertFlash > 0 ?
      COLORS.alert : guard instanceof Camera ? COLORS.camera : COLORS.guard,
  }));
  for (const it of state.intelLeft) {
    if (!it.taken) objects.push({ ...it, kind: "intel", color: COLORS.intel });
  }
  const objective = state.hasCore ? level.exit : level.core;
  objects.push({ ...objective, kind: "objective", color: state.hasCore ? COLORS.exit : COLORS.core });

  const horizon = drawThirdPerson(ctx, level, state.player, objects, W, VIEW_H, viewArt, state.invisible);
  const mapX = W - 213;
  drawTacticalMap(ctx, level, state.player, objects, state.pings, mapX, 26, 187, 126);
  text("LOCAL MAP", mapX + 2, 16, { size: 11, bold: true, color: "#f4e6c7" });
  if (state.mode !== "play") return;
  const { ahead, behind } = state.patrolCue;
  if (ahead || behind) {
    const cue = ahead && behind ? "FOOTSTEPS AHEAD AND BEHIND" : ahead ? "FOOTSTEPS AHEAD" : "FOOTSTEPS BEHIND";
    panel(W / 2 - 174, 20, 348, 34);
    text(cue, W / 2, 42, { size: 14, bold: true, align: "center", color: ahead && behind ? "#ffb37c" : "#f4e6c7" });
  }
  const beatGlow = Math.exp(-state.heartPhase * 14);
  ctx.save();
  ctx.globalAlpha = 0.33 + beatGlow * 0.55;
  ctx.strokeStyle = state.invisible ? COLORS.calm : state.pulseQueued ? COLORS.core : COLORS.player;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(W / 2, horizon, 5 + beatGlow * 5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawObjectives(nowMs) {
  const t = nowMs / 1000;
  if (!state.hasCore) {
    const c = level.core;
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(t);
    ctx.shadowColor = COLORS.core;
    ctx.shadowBlur = 24;
    ctx.fillStyle = COLORS.core;
    diamond(12, 10);
    ctx.restore();
  }
  for (const it of state.intelLeft) {
    if (it.taken) continue;
    ctx.save();
    ctx.translate(it.x, it.y + Math.sin(t * 3 + it.x) * 2);
    ctx.shadowColor = COLORS.intel;
    ctx.shadowBlur = 14;
    ctx.fillStyle = COLORS.intel;
    ctx.fillRect(-7, -5, 14, 10);
    ctx.fillStyle = "#0d1424";
    ctx.fillRect(-4, -2, 8, 1.5);
    ctx.fillRect(-4, 1, 6, 1.5);
    ctx.restore();
  }
  const e = level.exit;
  ctx.save();
  ctx.globalAlpha = state.hasCore ? 0.6 + 0.4 * Math.sin(t * 4) : 0.25;
  ctx.strokeStyle = COLORS.exit;
  ctx.shadowColor = COLORS.exit;
  ctx.shadowBlur = state.hasCore ? 20 : 0;
  ctx.lineWidth = 3;
  ctx.strokeRect(e.x - 16, e.y - 16, 32, 32);
  ctx.fillStyle = COLORS.exit;
  ctx.font = "bold 10px ui-monospace, Consolas, monospace";
  ctx.textAlign = "center";
  ctx.fillText("EXIT", e.x, e.y + 4);
  ctx.restore();
}

function diamond(h, w) {
  ctx.beginPath();
  ctx.moveTo(0, -h);
  ctx.lineTo(w, 0);
  ctx.lineTo(0, h);
  ctx.lineTo(-w, 0);
  ctx.closePath();
  ctx.fill();
}

/** Darkness overlay with flashlight/camera cones and the player's glow cut out of it. */
function drawWatchersAndLight(idle) {
  const stress = idle ? 0 : gameStress();
  const watchers = state.guards.filter((g) => !g.dormant);
  dctx.globalCompositeOperation = "source-over";
  dctx.clearRect(0, 0, W, WORLD_H);
  dctx.fillStyle = "rgba(2,4,10,0.72)";
  dctx.fillRect(0, 0, W, WORLD_H);
  dctx.globalCompositeOperation = "destination-out";

  const cones = watchers.map((g) => g.stunned > 0 ? [] : conePolygon(g, stress));
  for (const [i, g] of watchers.entries()) {
    const r = g.range(stress);
    const grad = dctx.createRadialGradient(g.x, g.y, 4, g.x, g.y, r);
    grad.addColorStop(0, "rgba(0,0,0,1)");
    grad.addColorStop(1, "rgba(0,0,0,0.15)");
    dctx.fillStyle = grad;
    fillPoly(dctx, cones[i]);
  }
  if (!idle) {
    const glows = [[state.player, 90, 0.9], [level.exit, 60, 0.8]];
    if (!state.hasCore) glows.push([level.core, 60, 0.8]);
    for (const it of state.intelLeft) if (!it.taken) glows.push([it, 36, 0.6]);
    for (const [o, r, a] of glows) {
      const og = dctx.createRadialGradient(o.x, o.y, 0, o.x, o.y, r);
      og.addColorStop(0, `rgba(0,0,0,${a})`);
      og.addColorStop(1, "rgba(0,0,0,0)");
      dctx.fillStyle = og;
      dctx.fillRect(o.x - r, o.y - r, r * 2, r * 2);
    }
  }
  ctx.drawImage(darkness, 0, 0);

  for (const [i, g] of watchers.entries()) {
    const isCam = g instanceof Camera;
    const hot = isCam ? g.alertFlash > 0 : g.state === "investigate";
    ctx.fillStyle = hot ? "rgba(244,63,94,0.16)" : isCam ? "rgba(192,132,252,0.10)" : "rgba(251,191,36,0.11)";
    fillPoly(ctx, cones[i]);
    const col = g.stunned > 0 ? COLORS.core : hot ? COLORS.alert : isCam ? COLORS.camera : COLORS.guard;
    ctx.save();
    ctx.translate(g.x, g.y);
    ctx.rotate(g.angle);
    ctx.shadowColor = col;
    ctx.shadowBlur = 16;
    ctx.fillStyle = col;
    if (isCam) {
      ctx.fillRect(-8, -6, 14, 12);
      ctx.fillRect(6, -3, 6, 6);
    } else {
      ctx.beginPath();
      ctx.moveTo(14, 0);
      ctx.lineTo(-9, -10);
      ctx.lineTo(-5, 0);
      ctx.lineTo(-9, 10);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    if (!isCam && (g.stunned > 0 || g.alertFlash > 0)) {
      ctx.fillStyle = g.stunned > 0 ? COLORS.core : `rgba(244,63,94,${Math.min(1, g.alertFlash)})`;
      ctx.font = "bold 22px ui-monospace, Consolas, monospace";
      ctx.textAlign = "center";
      ctx.fillText(g.stunned > 0 ? "×" : g.alertFlash > 1 ? "!" : "?", g.x, g.y - 20);
    }
  }
}

function conePolygon(g, stress) {
  const r = g.range(stress);
  const pts = [[g.x, g.y]];
  const n = 36;
  for (let i = 0; i <= n; i++) {
    const a = g.angle - g.fov / 2 + (g.fov * i) / n;
    const d = level.castRay(g.x, g.y, a, r);
    pts.push([g.x + Math.cos(a) * d, g.y + Math.sin(a) * d]);
  }
  return pts;
}

function fillPoly(c, pts) {
  if (!pts.length) return;
  c.beginPath();
  c.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
  c.closePath();
  c.fill();
}

/** The heartbeat rings: expand fast, fade out. */
function drawPings() {
  for (const wave of state.pings) {
    const r = waveRadius(wave);
    ctx.save();
    ctx.globalAlpha = 0.85 * (1 - wave.age / WAVE_LIFE);
    ctx.strokeStyle = wave.stun ? COLORS.core : COLORS.player;
    ctx.lineWidth = wave.stun ? 3 : 2;
    ctx.beginPath();
    for (let ray = 0; ray < 64; ray++) {
      const angle = (ray / 64) * Math.PI * 2;
      const wall = level.castRay(wave.x, wave.y, angle, r);
      const reach = wave.stun ? wall : Math.max(wall, r * WALL_REACH);
      const x = wave.x + Math.cos(angle) * reach;
      const y = wave.y + Math.sin(angle) * reach;
      if (ray === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }
}

function drawPlayer() {
  const p = state.player;
  const stress = gameStress();
  const calm = stress < CALM && tracker.staleness(performance.now()) <= 8;
  const col = calm || state.invisible ? COLORS.calm : COLORS.player;
  const step = p.moving ? Math.sin(p.stride) * 2.4 : 0;
  ctx.save();
  ctx.translate(p.x, p.y);
  if (state.invisible) {
    ctx.globalAlpha = 0.35 + 0.15 * Math.sin(performance.now() / 90);
    ctx.strokeStyle = col;
    ctx.setLineDash([3, 4]);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 17, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  // The feet stay centered on the gameplay position. The cloak and head extend above it.
  ctx.fillStyle = "rgba(8,14,17,0.7)";
  ctx.beginPath();
  ctx.ellipse(0, 8, 11, 4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.scale(p.facing, 1);
  ctx.strokeStyle = "#292526";
  ctx.lineWidth = 3.4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-4, 4);
  ctx.lineTo(-4 - step, 12);
  ctx.moveTo(4, 4);
  ctx.lineTo(4 + step, 12);
  ctx.stroke();
  ctx.fillStyle = "#688876";
  ctx.beginPath();
  ctx.moveTo(-7, -7);
  ctx.quadraticCurveTo(1, -13, 7, -6);
  ctx.lineTo(10, 6);
  ctx.quadraticCurveTo(-1, 13, -10 - step * 0.5, 8);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "#243f37";
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.strokeStyle = "#e9dcbd";
  ctx.beginPath();
  ctx.moveTo(4, -8);
  ctx.lineTo(-3, 7);
  ctx.stroke();
  ctx.fillStyle = "#493d39";
  ctx.beginPath();
  ctx.ellipse(1, -12, 6, 7, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#eed5b5";
  ctx.beginPath();
  ctx.ellipse(3, -11, 4, 4.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.arc(3, -4, 2 + Math.exp(-state.heartPhase * 14), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawHeart(x, y, r) {
  ctx.beginPath();
  ctx.moveTo(x, y + r * 0.9);
  ctx.bezierCurveTo(x - r * 1.6, y - r * 0.2, x - r * 0.7, y - r * 1.4, x, y - r * 0.45);
  ctx.bezierCurveTo(x + r * 0.7, y - r * 1.4, x + r * 1.6, y - r * 0.2, x, y + r * 0.9);
  ctx.fill();
}

/** Full-screen overlays are laid out for 720 px of height; this centres them on the taller canvas. */
function centered(fn) {
  ctx.fillStyle = "rgba(4,6,12,0.75)";
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.translate(0, (H - WORLD_H) / 2);
  fn();
  ctx.restore();
}

function drawVignette() {
  const stress = state.mode === "play" ? gameStress() : 0;
  const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 0.85);
  g.addColorStop(0, "rgba(0,0,0,0)");
  g.addColorStop(1, `rgba(${Math.round(80 * stress)},0,${Math.round(10 * stress)},${0.55 + 0.3 * stress})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

// ---------------------------------------------------------------- HUD and screens

function panel(x, y, w, h) {
  ctx.fillStyle = "rgba(7,10,18,0.86)";
  ctx.strokeStyle = "rgba(124,138,165,0.35)";
  ctx.lineWidth = 1;
  roundRect(x, y, w, h, 10);
  ctx.fill();
  ctx.stroke();
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function text(str, x, y, { size = 14, color = COLORS.text, align = "left", bold = false, serif = false, maxWidth } = {}) {
  const face = serif ? 'Georgia, "Times New Roman", serif' : 'ui-monospace, "Cascadia Mono", Consolas, monospace';
  ctx.font = `${bold ? "bold " : ""}${size}px ${face}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  if (maxWidth) ctx.fillText(str, x, y, maxWidth);
  else ctx.fillText(str, x, y);
}

/** Scrolling trace of the last 30 s of pulse readings, drawn like a monitor strip. */
function drawPulseStrip(x, y, w, h, nowMs) {
  const span = 30000;
  const pts = tracker.history.filter((s) => s.tMs > nowMs - span);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.strokeStyle = "rgba(124,138,165,0.15)";
  for (let i = 1; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(x, y + (h * i) / 4);
    ctx.lineTo(x + w, y + (h * i) / 4);
    ctx.stroke();
  }
  const mid = tracker.baseline ?? 75;
  const lo = mid - 12;
  const hi = mid + 20;
  const toY = (v) => y + h - ((v - lo) / (hi - lo)) * h;
  if (tracker.baseline) {
    ctx.strokeStyle = "rgba(94,234,212,0.6)";
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(x, toY(tracker.baseline));
    ctx.lineTo(x + w, toY(tracker.baseline));
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.strokeStyle = COLORS.player;
  ctx.lineWidth = 2;
  ctx.beginPath();
  pts.forEach((s, i) => {
    const px = x + w - ((nowMs - s.tMs) / span) * w;
    const py = toY(s.smoothed);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.stroke();
  ctx.fillStyle = "rgba(255,93,115,0.5)";
  for (const s of pts) ctx.fillRect(x + w - ((nowMs - s.tMs) / span) * w - 1.5, toY(s.raw) - 1.5, 3, 3);
  ctx.restore();
}

function drawSignalBadge(x, y, stale = false) {
  const sample = isSample();
  const alive = signal.phoneAlive();
  const label = sample ? "SAMPLE PULSE · no camera"
    : stale ? "PULSE LOST · LAST BPM"
    : alive ? `LIVE · SmartSpectra · ${live.source === "laptop" ? "laptop camera" : "phone"}`
    : live.serverMissing ? "NO GAME SERVER · sample run only"
    : "WAITING FOR CAMERA";
  const col = sample ? COLORS.camera : stale ? "#f97316" : alive ? COLORS.exit : COLORS.dim;
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.arc(x + 6, y - 4, 5, 0, Math.PI * 2);
  ctx.fill();
  text(label, x + 18, y, { size: 12, color: col, bold: true });
}

function drawHud(nowMs) {
  const bpm = tracker.smoothed;
  const stale = tracker.staleness(nowMs);
  ctx.fillStyle = "#152621";
  ctx.fillRect(0, 0, W, HUD_H);
  ctx.fillStyle = "#71664c";
  ctx.fillRect(0, HUD_H - 1, W, 1);

  // Left: the live signal.
  drawSignalBadge(20, 26, stale > 8);
  const beat = Math.exp(-state.heartPhase * 14);
  ctx.save();
  ctx.shadowColor = COLORS.player;
  ctx.shadowBlur = 10 + 14 * beat;
  ctx.fillStyle = COLORS.player;
  drawHeart(34, 62, 9 * (1 + 0.3 * beat));
  ctx.restore();
  text(bpm ? `${Math.round(bpm)}` : "--", 54, 78, { size: 42, bold: true, color: COLORS.player });
  text("bpm", bpm && bpm >= 100 ? 134 : 110, 78, { size: 13, color: COLORS.dim });
  const d = tracker.delta;
  text(`baseline ${tracker.baseline ? Math.round(tracker.baseline) : "--"}`, 160, 50, { size: 13, color: COLORS.calm });
  text(`${d >= 0 ? "+" : ""}${d.toFixed(0)} bpm`, 160, 69, { size: 13, color: d > 5 ? COLORS.alert : COLORS.text });
  const conf = tracker.lastConfidence;
  text(`SDK confidence ${conf == null ? "n/a" : conf.toFixed(2)}`, 160, 87, { size: 11, color: COLORS.dim });
  drawPulseStrip(330, 14, 220, 68, nowMs);
  text("last 30 s", 330, 92, { size: 10, color: COLORS.dim });

  // Right: nerves, shadow charge, detection.
  const stress = gameStress(nowMs);
  const calm = stress < CALM && stale <= 8;
  const rx = W - 420;
  const mood = stale > 8 ? "SIGNAL LOST" : state.invisible ? "VANISHED" : calm ? "calm · charging" : stress >= SHAKY ? "PANIC · can't vanish" : stress > 0.35 ? "TENSE" : "steady";
  text("NERVES", rx, 22, { size: 11, color: COLORS.dim, bold: true });
  text(mood, W - 20, 22, { size: 11, align: "right", bold: true, color: calm || state.invisible ? COLORS.calm : stress >= SHAKY ? COLORS.alert : COLORS.text });
  bar(rx, 27, 400, 7, stress, calm ? COLORS.calm : COLORS.player);
  ctx.fillStyle = "rgba(244,63,94,0.8)";
  ctx.fillRect(rx + 400 * SHAKY, 25, 2, 11);
  const pulseLabel = state.pulseQueued ? "PULSE ON NEXT BEAT" : `F PULSE · ${Math.round(pulseCost() * 100)}%`;
  text(`SHADOW  hold SPACE  ·  ${pulseLabel}`, rx, 50, { size: 11, color: state.pulseQueued ? COLORS.core : COLORS.dim, bold: true });
  text(`${Math.round(state.charge * 100)}%`, W - 20, 50, { size: 11, align: "right", color: COLORS.calm, bold: true });
  bar(rx, 55, 400, 7, state.charge, state.shaky ? "#475569" : COLORS.calm);
  text("DETECTION", rx, 78, { size: 11, color: COLORS.dim, bold: true });
  if (state.mode === "play" || state.mode === "intro") {
    text("H  HELP", W - 20, 78, { size: 10, color: "#b4bfaa", align: "right" });
  }
  bar(rx, 83, 400, 7, clamp(state.detection, 0, 1), COLORS.alert);

  // Centre: level, objective, the most urgent message.
  const cx = 715;
  const CENTRE_W = 270; // room between the pulse strip and the right-hand bars
  const cur = state.cur;
  text(`${level.name.toUpperCase()}  ·  intel ${cur ? cur.intel : 0}/${cur ? cur.intelTotal : 0}`, cx, 24,
    { size: 13, bold: true, align: "center", color: COLORS.text, maxWidth: CENTRE_W });
  drawObjectiveSteps(cx, 46, CENTRE_W);
  let msg = "";
  let col = COLORS.dim;
  if (state.escape > 0) {
    msg = `DOORS SEAL IN ${state.escape.toFixed(1)}s`;
    col = COLORS.alert;
  } else if (state.lockdown > 0) {
    msg = `LOCKDOWN ${state.lockdown.toFixed(1)}s`;
    col = COLORS.alert;
  } else if (signal === live && stale > 8 && state.mode === "play") {
    msg = signal.phoneHint ? `Camera: ${signal.phoneHint}` : "No pulse: face + chest in frame";
    col = "#fbbf24";
  } else if (state.shaky && keys.has(" ")) {
    msg = "too tense to vanish: breathe out slowly";
    col = "#fbbf24";
  }
  if (msg) text(msg, cx, 76, { size: msg.length > 32 ? 12 : 18, color: col, align: "center", bold: true, maxWidth: CENTRE_W });
  else if (state.mode === "play" && level.isShadowAt(state.player.x, state.player.y)) {
    text("IN COVER", cx, 76, { size: 12, color: COLORS.calm, align: "center", maxWidth: CENTRE_W });
  } else if (state.tarot.length && state.mode === "play") {
    text(state.tarot.map((card) => card.name).join(" · "), cx, 76, { size: 12, color: COLORS.camera, align: "center", maxWidth: CENTRE_W });
  } else if (state.mode === "play" && state.levelIndex === 0 &&
    Math.hypot(state.player.x - level.start.x, state.player.y - level.start.y) < 100) {
    text("Walk, sneak, stop: watch the ring shrink.", cx, 76, { size: 12, color: COLORS.calm, align: "center", maxWidth: CENTRE_W });
  }
}

/** Always-visible "1 core > 2 alarm > 3 exit" track, with the current step lit. */
function drawObjectiveSteps(cx, y, maxWidth) {
  const steps = ["1 STEAL CORE", "2 SURVIVE ALARM", "3 EXIT"];
  const sep = "  ›  ";
  const now = objectiveStep();
  ctx.font = "bold 11px ui-monospace, \"Cascadia Mono\", Consolas, monospace";
  const widths = steps.map((s) => ctx.measureText(s).width);
  const sepW = ctx.measureText(sep).width;
  const total = widths.reduce((a, b) => a + b, 0) + sepW * (steps.length - 1);
  const scale = Math.min(1, maxWidth / total);
  ctx.save();
  ctx.translate(cx - (total * scale) / 2, y);
  ctx.scale(scale, 1);
  let x = 0;
  steps.forEach((label, i) => {
    const color = i === now ? (i === 1 ? COLORS.alert : COLORS.calm) : i < now ? "#5b6b62" : COLORS.dim;
    if (i === now) {
      ctx.fillStyle = i === 1 ? "rgba(244,63,94,0.16)" : "rgba(94,234,212,0.14)";
      roundRect(x - 5, -12, widths[i] + 10, 17, 4);
      ctx.fill();
    }
    text(label, x, 0, { size: 11, bold: true, color });
    x += widths[i];
    if (i < steps.length - 1) {
      text(sep, x, 0, { size: 11, bold: true, color: "#475569" });
      x += sepW;
    }
  });
  ctx.restore();
}

/** Reminder for sample runs: the one key that shows off the whole mechanic. */
function drawSampleChip() {
  const label = mock.panicking ? "PANIC · let go of P to calm down" : "SAMPLE RUN · hold P to act out panic";
  ctx.font = "bold 13px ui-monospace, \"Cascadia Mono\", Consolas, monospace";
  const w = ctx.measureText(label).width + 28;
  ctx.fillStyle = "rgba(9,17,14,0.72)";
  roundRect(20, H - 50, w, 30, 6);
  ctx.fill();
  ctx.strokeStyle = mock.panicking ? COLORS.alert : COLORS.camera;
  ctx.lineWidth = 1;
  ctx.stroke();
  text(label, 34, H - 30, { size: 13, bold: true, color: mock.panicking ? COLORS.alert : COLORS.camera });
}

function drawControls() {
  ctx.fillStyle = "rgba(9,17,14,0.58)";
  ctx.fillRect(0, 0, W, H);
  const x = W / 2 - 248;
  const y = H / 2 - 158;
  const chaseView = state.perspective === "third";
  panel(x, y, 496, signal === mock ? 347 : 321);
  text("Controls", W / 2, y + 47, { size: 32, bold: true, serif: true, align: "center", color: "#f4e6c7" });
  const rows = [
    ["WASD", chaseView ? "Move relative to your view" : "Move"],
    ["MOUSE / ← →", chaseView ? "Turn (click the game first)" : "Move left / right"],
    ["SHIFT", "Sneak"],
    ["SPACE / F", "Vanish / pulse attack"],
    ["V", "Switch view"],
    ["N / ESC", "Mute / leave the run after closing help"],
  ];
  rows.forEach(([key, action], index) => {
    const line = y + 83 + index * 28;
    text(key, x + 42, line, { size: 13, bold: true, color: "#d4af75" });
    text(action, x + 174, line, { size: 13 });
  });
  text("Dark arches give cover. Marble columns block sight.", W / 2, y + 249,
    { size: 12, align: "center", color: "#b4bfaa" });
  if (signal === mock) {
    text("Sample pulse   hold P panic   [ lower   ] raise", W / 2, y + 273,
      { size: 12, align: "center", color: "#e8a477" });
  }
  text("H / ESC  RESUME", W / 2, y + (signal === mock ? 310 : 284),
    { size: 13, align: "center", bold: true, color: "#f4e6c7" });
}

function bar(x, y, w, h, v, color) {
  ctx.fillStyle = "rgba(124,138,165,0.2)";
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w * clamp(v, 0, 1), h);
}

function drawTitle(nowMs) {
  const beat = Math.pow(Math.max(0, Math.sin((nowMs / 1000) * 1.2 * Math.PI * 2)), 8);
  ctx.save();
  ctx.shadowColor = COLORS.player;
  ctx.shadowBlur = 30 + 30 * beat;
  ctx.fillStyle = COLORS.player;
  drawHeart(W / 2, 120, 34 * (1 + 0.15 * beat));
  ctx.restore();
  text("HEARTBEAT STEALTH", W / 2, 215, { size: 52, bold: true, align: "center" });
  text("The guards can't hear your footsteps. They can hear your heart.", W / 2, 252, { size: 18, color: COLORS.dim, align: "center" });

  panel(W / 2 - 360, 285, 720, 270);
  const lines = [
    ["Your REAL pulse runs this game (phone camera, Presage SmartSpectra SDK).", COLORS.text],
    ["", COLORS.text],
    ["♥  Guards investigate when a heartbeat ring reaches them.", COLORS.player],
    ["   Faster heart = more rings. Tenser heart = bigger rings.", COLORS.dim],
    ["◆  Stay calm to charge SHADOW. Hold SPACE to spend it and vanish.", COLORS.calm],
    ["◆  Tap F to spend Shadow and stun guards on the next beat.", COLORS.core],
    ["◇  Choose a tarot upgrade after each of the first two levels.", COLORS.camera],
    ["", COLORS.text],
    ["Setup: laptop camera (or phone) ~1 m away, face AND chest in view, even light.", COLORS.dim],
  ];
  lines.forEach(([l, c], i) => text(l, W / 2 - 335, 315 + i * 26, { size: 14, color: c }));
  drawSignalBadge(W / 2 - 335, 580);
  const bpm = tracker.smoothed;
  text(bpm ? `pulse ${Math.round(bpm)} bpm` : "no pulse yet", W / 2 + 335, 580, { size: 13, align: "right", color: COLORS.dim });
  const best = loadBest();
  if (best) text(`best calm score: ${best}`, W / 2, 580, { size: 13, align: "center", color: COLORS.calm });

  const blink = Math.sin(nowMs / 300) > 0;
  if (live.serverMissing || isSample()) {
    // Static web demo, or the sample pulse already chosen: no game server, so no phone. The sample run is the whole offer.
    if (blink) text("Press ENTER for a sample run", W / 2, 624, { size: 22, bold: true, align: "center", color: COLORS.calm });
    text("No camera needed. Hold P in game to act out panic and watch the guards react.", W / 2, 652, { size: 14, align: "center", color: COLORS.camera });
  } else {
    if (blink) text("Press ENTER to calibrate with your camera", W / 2, 624, { size: 22, bold: true, align: "center", color: COLORS.calm });
    text("No camera? Press T for a sample run. Hold P in game to act out panic.", W / 2, 652, { size: 14, align: "center", color: COLORS.camera });
  }
  text("Entertainment and wellness only. Not a medical device. Camera video never leaves the SDK.", W / 2, 682, { size: 12, align: "center", color: COLORS.dim });
  text("N: mute   M: switch to the sample pulse without starting", W / 2, 704, { size: 11, align: "center", color: "#475569" });
}

function drawCalibration() {
  const t = state.modeTime;
  // Breathing guide: 4 s in, 6 s out.
  const cyc = t % 10;
  const inhale = cyc < 4;
  const k = inhale ? cyc / 4 : 1 - (cyc - 4) / 6;
  const r = 60 + 70 * easeInOut(k);
  ctx.save();
  ctx.shadowColor = COLORS.calm;
  ctx.shadowBlur = 40;
  ctx.strokeStyle = COLORS.calm;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(W / 2, 290, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
  text(inhale ? "breathe in" : "breathe out", W / 2, 298, { size: 20, align: "center", color: COLORS.calm });
  text("CALIBRATING YOUR BASELINE", W / 2, 90, { size: 30, bold: true, align: "center" });
  text("Sit still, face and chest in view of the camera. The first reading takes about 12 s.", W / 2, 124, { size: 15, align: "center", color: COLORS.dim });
  const secs = calibrationSeconds();
  bar(W / 2 - 250, 470, 500, 10, t / secs, COLORS.calm);
  const n = tracker.calibrationCount;
  text(`${Math.min(secs, Math.floor(t))} / ${secs} s   ·   ${n} readings`, W / 2, 505, { size: 14, align: "center" });
  const bpm = tracker.smoothed;
  text(bpm ? `${Math.round(bpm)} bpm` : "-- bpm", W / 2, 560, { size: 36, bold: true, align: "center", color: COLORS.player });
  drawSignalBadge(W / 2 - 110, 610);
  if (t > secs && n < minCalibrationReadings()) {
    const hint = signal.phoneHint ? `Camera says: ${signal.phoneHint}` : "Still waiting for steady readings. Check framing and light.";
    text(hint, W / 2, 650, { size: 14, align: "center", color: "#fbbf24" });
  }
  if (state.calibrationOk) text("Baseline locked. Starting...", W / 2, 680, { size: 16, align: "center", color: COLORS.calm });
  text("Esc: back", W / 2, 705, { size: 11, align: "center", color: "#475569" });
}

function drawIntro() {
  const a = Math.min(1, state.modeTime * 3) * Math.min(1, (4 - state.modeTime) * 3);
  ctx.save();
  ctx.globalAlpha = Math.max(0, a);
  ctx.fillStyle = "rgba(4,6,12,0.75)";
  ctx.fillRect(0, H / 2 - 90, W, 180);
  text(level.name.toUpperCase(), W / 2, H / 2 - 20, { size: 46, bold: true, align: "center" });
  text(level.tip, W / 2, H / 2 + 22, { size: 18, align: "center", color: COLORS.calm });
  text("ENTER  START    ·    H  HELP", W / 2, H / 2 + 60, { size: 12, align: "center", color: COLORS.dim });
  ctx.restore();
}

function drawBanner(title, sub, color) {
  ctx.fillStyle = "rgba(4,6,12,0.6)";
  ctx.fillRect(0, H / 2 - 70, W, 140);
  text(title, W / 2, H / 2, { size: 54, bold: true, align: "center", color });
  text(sub, W / 2, H / 2 + 40, { size: 16, align: "center", color: COLORS.text });
}

function drawClear() {
  ctx.fillStyle = "#162e2b";
  ctx.fillRect(0, 0, W, H);
  if (tarotStage.naturalWidth) ctx.drawImage(tarotStage, 0, 0, W, H);
  const shade = ctx.createLinearGradient(0, 0, 0, H);
  shade.addColorStop(0, "rgba(22,46,43,0.56)");
  shade.addColorStop(0.23, "rgba(22,46,43,0.02)");
  shade.addColorStop(0.66, "rgba(22,46,43,0.02)");
  shade.addColorStop(0.81, "rgba(22,46,43,0.83)");
  shade.addColorStop(1, "#162e2b");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, H);
  const cardsCenter = W / 2 + 15;
  const focusX = cardsCenter + (state.tarotFocus - 1) * 262;
  const glow = ctx.createRadialGradient(focusX, 390, 105, focusX, 390, 265);
  glow.addColorStop(0, "rgba(218,237,181,0.35)");
  glow.addColorStop(1, "rgba(218,237,181,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(focusX - 265, 125, 530, 530);

  ctx.save();
  ctx.shadowColor = "#16352e";
  ctx.shadowBlur = 14;
  text("Choose Your Tarot", W / 2, 58, { size: 42, serif: true, bold: true, align: "center", color: "#fff1d0" });
  ctx.restore();
  const cur = state.cur;
  ctx.fillStyle = "rgba(26,55,47,0.87)";
  roundRect(W / 2 - 156, 92, 312, 32, 7);
  ctx.fill();
  text(`CALM ${cur.score}   ·   SPOTTED ${cur.caught}×   ·   INTEL ${cur.intel}/${cur.intelTotal}`,
    W / 2, 112, { size: 12, align: "center", color: "#fff0d4" });
  state.tarotOffer.forEach((card, index) => {
    const focused = index === state.tarotFocus;
    drawTarotCard(card, index, cardsCenter + (index - 1) * 262, focused ? 135 : 182, focused);
  });

  ctx.fillStyle = "rgba(26,55,47,0.87)";
  ctx.strokeStyle = "#c9a167";
  roundRect(49, 610, 176, 47, 8);
  ctx.fill();
  ctx.stroke();
  text("Iona Vale", 137, 641, { size: 23, bold: true, serif: true, align: "center", color: "#fff0d4" });
  drawTarotDivider(W / 2, 669, 440);
  const trayX = 76;
  text("CURRENT RUN", trayX, 705, { size: 12, bold: true, color: "#d9b87a" });
  if (!state.tarot.length) text("No upgrades yet", trayX, 739, { size: 16, serif: true, color: "#d2c9b7" });
  state.tarot.forEach((card, i) => {
    const x = trayX + i * 184;
    drawTarotArt(card, x, 720, 54);
    ctx.strokeStyle = "#a98754";
    ctx.strokeRect(x, 720, 54, 54);
    text(card.name, x + 64, 753, { size: 16, serif: true, color: "#fff1d0" });
  });
  text("← →  FOCUS     ENTER  CHOOSE     1–3  QUICK PICK", W - 76, 735,
    { size: 14, align: "right", color: COLORS.text });
  text(`NEXT  /  ${LEVELS[state.levelIndex + 1].name}`, W - 76, 765,
    { size: 13, align: "right", color: "#d9b87a" });
}

function drawTarotCard(card, index, x, y, focused) {
  const half = focused ? 122 : 111;
  const height = focused ? 490 : 445;
  const edge = focused ? "#fff0b8" : "#b7bb95";
  const metal = ctx.createLinearGradient(x - half, y, x + half, y + height);
  metal.addColorStop(0, focused ? "#ffedbb" : "#d7c6a9");
  metal.addColorStop(0.34, "#9b8a60");
  metal.addColorStop(0.63, focused ? "#fff1c5" : "#d4d2ad");
  metal.addColorStop(1, "#658272");
  ctx.save();
  ctx.shadowColor = focused ? "#f6e8a6" : "#18352f";
  ctx.shadowBlur = focused ? 34 : 12;
  ctx.fillStyle = metal;
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1;
  tarotFrame(x, y, half, height);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  const inset = 7;
  const artX = x - half + inset;
  const artY = y + inset;
  const artW = (half - inset) * 2;
  const artH = height - inset * 2;
  ctx.save();
  tarotFrame(x, artY, half - inset, artH);
  ctx.clip();
  ctx.fillStyle = "#2f5a50";
  ctx.fillRect(artX, artY, artW, artH);
  drawTarotArt(card, artX, artY, artW, artH);
  const fade = ctx.createLinearGradient(x, y + height - 180, x, y + height - 10);
  fade.addColorStop(0, "rgba(18,45,40,0)");
  fade.addColorStop(1, "rgba(18,45,40,0.53)");
  ctx.fillStyle = fade;
  ctx.fillRect(artX, y + height - 180, artW, 180);
  drawTarotVines(x, artY + 25, half - 16, edge);
  ctx.restore();

  tarotFrame(x, artY, half - inset, artH);
  ctx.strokeStyle = "#3e5647";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y + 32, 16, 0, Math.PI * 2);
  ctx.fillStyle = "#f6e7b9";
  ctx.fill();
  ctx.strokeStyle = "#99825c";
  ctx.stroke();
  text(card.mark, x, y + 37, { size: 13, bold: true, serif: true, align: "center", color: "#3e5547" });

  const plateY = y + height - 129;
  const plate = ctx.createLinearGradient(0, plateY, 0, plateY + 96);
  plate.addColorStop(0, "#fff7e3");
  plate.addColorStop(1, "#dedcb8");
  ctx.fillStyle = plate;
  ctx.strokeStyle = edge;
  ctx.lineWidth = 2;
  roundRect(x - half + 13, plateY, (half - 13) * 2, 97, 13);
  ctx.fill();
  ctx.stroke();
  text(card.name, x, plateY + 33, { size: focused ? 27 : 24, serif: true, bold: true, align: "center", color: "#2e4b42" });
  drawTarotDivider(x, plateY + 50, half - 40);
  text(card.effect, x, plateY + 76, { size: focused ? 14 : 13, serif: true, align: "center", color: "#2e4b42" });
  ctx.fillStyle = focused ? "#f4dda0" : "#d7cbaa";
  ctx.strokeStyle = "#99825c";
  ctx.beginPath();
  ctx.arc(x, y + height - 21, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  text(String(index + 1), x, y + height - 16, { size: 14, bold: true, serif: true, align: "center", color: "#30483e" });
}

function tarotFrame(x, y, half, height) {
  const bottom = y + height;
  const shoulder = y + 33;
  const arch = half * 0.58;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.bezierCurveTo(x + arch * 0.48, y, x + arch * 0.82, y + 9, x + arch, shoulder);
  ctx.lineTo(x + half - 15, shoulder);
  ctx.quadraticCurveTo(x + half, shoulder, x + half, shoulder + 15);
  ctx.lineTo(x + half, bottom - 16);
  ctx.quadraticCurveTo(x + half, bottom, x + half - 16, bottom);
  ctx.lineTo(x - half + 16, bottom);
  ctx.quadraticCurveTo(x - half, bottom, x - half, bottom - 16);
  ctx.lineTo(x - half, shoulder + 15);
  ctx.quadraticCurveTo(x - half, shoulder, x - half + 15, shoulder);
  ctx.lineTo(x - arch, shoulder);
  ctx.bezierCurveTo(x - arch * 0.82, y + 9, x - arch * 0.48, y, x, y);
  ctx.closePath();
}

function drawTarotVines(x, y, half, color) {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.5;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(x + side * 18, y + 5);
    ctx.bezierCurveTo(x + side * half, y + 35, x + side * (half - 40), y + 88, x + side * half, y + 139);
    ctx.stroke();
    for (const [offset, down, flip] of [[0.38, 23, 1], [0.57, 42, -1], [0.61, 60, 1], [0.72, 96, 1]]) {
      const stemX = x + side * half * offset;
      const stemY = y + down;
      const tipX = stemX + side * flip * 19;
      ctx.beginPath();
      ctx.moveTo(stemX, stemY);
      ctx.quadraticCurveTo(tipX, stemY - 2, tipX, stemY - 15);
      ctx.quadraticCurveTo(stemX, stemY - 12, stemX, stemY);
      ctx.fill();
    }
  }
}

function drawTarotDivider(x, y, half) {
  ctx.strokeStyle = "#bf9963";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x - half, y);
  ctx.quadraticCurveTo(x - half * 0.45, y, x - 19, y - 9);
  ctx.lineTo(x - 8, y);
  ctx.lineTo(x, y - 8);
  ctx.lineTo(x + 8, y);
  ctx.lineTo(x, y + 8);
  ctx.lineTo(x - 8, y);
  ctx.moveTo(x + 8, y);
  ctx.lineTo(x + 19, y - 9);
  ctx.quadraticCurveTo(x + half * 0.45, y, x + half, y);
  ctx.stroke();
}

function drawTarotArt(card, x, y, width, height = width) {
  if (tarotArt.naturalWidth && tarotArt.naturalHeight) {
    const tile = TAROT.indexOf(card);
    const tileW = tarotArt.naturalWidth / 3;
    const tileH = tarotArt.naturalHeight / 2;
    const cropWidth = Math.min(tileW, tileH * width / height);
    const cropHeight = Math.min(tileH, tileW * height / width);
    const sourceX = (tile % 3) * tileW + (tileW - cropWidth) / 2;
    const sourceY = Math.floor(tile / 3) * tileH + (tileH - cropHeight) / 2;
    ctx.drawImage(tarotArt, sourceX, sourceY, cropWidth, cropHeight, x, y, width, height);
  } else {
    text(card.mark, x + width / 2, y + height / 2, { size: Math.min(42, width / 3), bold: true, align: "center", color: COLORS.camera });
  }
}

function drawWin() {
  ctx.fillStyle = "rgba(4,6,12,0.88)";
  ctx.fillRect(-20, -100, W + 40, H + 200);
  const score = totalScore();
  text("YOU GOT OUT", W / 2, 60, { size: 40, bold: true, align: "center", color: COLORS.exit });
  text(`CALM SCORE ${score}  ·  ${calmRank(score)}`, W / 2, 110, { size: 30, bold: true, align: "center", color: COLORS.calm });
  const rows = state.levelStats.map((s) => `${s.name}: ${s.score}  (spotted ${s.caught}x, intel ${s.intel}/${s.intelTotal}, ${s.time.toFixed(0)} s)`);
  rows.forEach((r, i) => text(r, W / 2, 146 + i * 22, { size: 14, align: "center" }));
  text(`baseline ${tracker.calibratedBaseline ? Math.round(tracker.calibratedBaseline) : "--"} bpm at calibration, ${tracker.baseline ? Math.round(tracker.baseline) : "--"} at the end   ·   best ever ${loadBest()}`, W / 2, 222, { size: 12, align: "center", color: COLORS.dim });

  drawRunChart(ctx, {
    x: 100,
    y: 240,
    w: W - 200,
    h: 400,
    history: tracker.history.filter((h) => h.tMs >= state.runStartMs - 500 && h.tMs <= state.runEndMs + 500),
    baseline: tracker.calibratedBaseline,
    startMs: state.runStartMs,
    endMs: state.runEndMs,
    events: state.events.filter((e) => e.label !== "heard"),
  });
  text("Your pulse through the whole run (SDK readings, smoothed). ENTER to play again.", W / 2, 670, { size: 14, align: "center", color: COLORS.dim });
}

function easeInOut(k) {
  k = clamp(k, 0, 1);
  return k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
}

let stepClock = 0; // simulated clock for step(), never behind real time
// Debug handle for testing in the browser console.
// step(seconds) advances the simulation by hand (used for automated testing when the tab is in the background).
window.__hb = {
  state,
  tracker,
  get level() {
    return level;
  },
  keys,
  get sample() {
    return isSample();
  },
  get objectiveStep() {
    return objectiveStep();
  },
  press: onKey,
  loadLevel,
  step(seconds, dt = 1 / 30) {
    // Simulated time moves with the steps, so readings and timers advance together.
    const t0 = (stepClock = Math.max(stepClock, performance.now()));
    let now = t0;
    for (let t = 0; t < seconds; t += dt) {
      now = t0 + (t + dt) * 1000;
      signal.update(dt, now);
      update(dt, now);
    }
    stepClock = now;
    draw(now);
  },
};
