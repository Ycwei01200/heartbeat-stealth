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

import { DOUSE_SECONDS, Level, LEVELS, TILE } from "./level.js";
import { Guard, Camera, wrapAngle } from "./guard.js";
import { PulseTracker, LiveSignal, MockSignal, clamp, freshness, LIGHT_LIMITS } from "./signals.js";
import { Sound } from "./audio.js";
import { drawRunChart } from "./chart.js";
import { paintRomanMap } from "./roman-map.js";
import {
  CHASE_DISTANCE, chaseDistance, drawOffscreenAlerts, drawPlayerSprite, drawTacticalMap, drawThirdPerson,
  getChaseCamera, nearbyPatrols, pitchLimits, DEFAULT_PITCH, playerFraming, playerSpriteFrame, spriteSector, toWorldMovement,
} from "./first-person.js";
import { Collisions } from "../vendor/collisions/Collisions.mjs";
import { rotateTo } from "../vendor/phaser/rotate-to.mjs";
import { Effects } from "./fx.js";
import { drawGrain, drawHeartbeatPulse, drawHiddenGrade } from "./screen-fx.js";
import { drawTitleBackdrop } from "./title-scene.js";
import { Tutorial } from "./tutorial.js";
import { GRADES, PostFx, postSettings, TITLE_GRADE } from "./post.js";
import { Ambient } from "./ambient.js";
import { Breath } from "./breath.js";
import { buildReport, guardLineParts, reportSentences } from "./report.js";
import { BlinkGesture, blinkOptions } from "./blink.js";
import { TalkGesture, talkOptions, TALK_REACH } from "./talk.js";
import { fitCheck } from "./fit-check.js";
import { HeadStillness } from "./head.js";
import { EXAMPLE_RECORDING, ReplaySignal, replayReadings } from "./replay.js";
import { CARD_H, CARD_W, drawMemoryCard, guardSummaryText } from "./memory-card.js";
import { aimPoint, throwTarget, FLIGHT_SECONDS, guardsInEarshot, launchPebble, NOISE_RADIUS, PEBBLES_PER_LEVEL, pebblePosition } from "./distraction.js";
import { advanceBeat, createWave, drawTarot, PULSE_COST, ringReach, TAROT, UNITS_PER_METRE, WALL_REACH, waveRadius, waveReaches, WAVE_LIFE, WAVE_TRAVEL } from "./heartbeat.js";
import { chapterOpen, DIFFICULTIES, loadSettings, loadUnlocked, normalizeSettings, reduceMotion, saveSettings, unlockAfter } from "./settings.js";
import { buildManual } from "./manual.js";

const W = 1280;
const HUD_H = 0; // the world fills the canvas; the HUD floats over its corners
const WORLD_H = 720;
const H = 844;
const VIEW_H = H - HUD_H;
const CALIBRATION_SECONDS = 20;
const SAMPLE_CALIBRATION_SECONDS = 6; // the sample pulse is steady, so a short calibration is enough
const SAMPLE_MIN_READINGS = 4;
const PLAYER_R = 11; // drawing and detection size
const PLAYER_BODY_R = 9; // round collision body: slides around wall corners instead of catching on them
const MOUSE_TURN = 0.0014; // radians per pixel of mouse movement while the pointer is locked
const MOUSE_PITCH = 0.0011;
const TURN_SMOOTH = 24; // mouse turn response per second
const BODY_TURN_SPEED = 24; // radians per second, independent of the orbit camera
const MOVE_ACCEL = 1800; // world units per second squared
const MOVE_BRAKE = 2600;
// 20 world units are one metre and Iona is 36 units tall. A brisk walk of about 4.2 m/s with
// steps of about 1.8 m gives 2.3 steps a second, close to the cadence of open-world action games.
const WALK_SPEED = 84;
const SNEAK_SPEED = 52;
const WALK_STEP_LENGTH = 36;
const SNEAK_STEP_LENGTH = 24;
const CALM = 0.2; // below this stress you charge shadow
const SLOW_BREATH = 12; // breaths per minute at or under which Shadow charges faster
const SLOW_BREATH_BONUS = 1.6;
const SHAKY = 0.6; // above this you can't vanish
// Type: a Roman serif for titles and numbers, a clean sans for everything you read in play.
const SERIF = 'Georgia, "Palatino Linotype", "Book Antiqua", "Times New Roman", serif';
const SANS = '"Segoe UI", "Helvetica Neue", Arial, system-ui, sans-serif';
const MONO = 'ui-monospace, "Cascadia Mono", Consolas, monospace';
const GOLD = "#d9b87a";
const GOLD_LIGHT = "#f4e6c7";
const fx = new Effects();
const CARD_DEAL = 0.16; // seconds between the three tarot cards flying in
const RESPAWN_GRACE = 3; // seconds after a respawn in which nobody can spot you
const RESPAWN_CLEARANCE = 170; // guards are walked on along their patrol until this far away and not looking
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
  voice: "#fb923c", // voice rings: talking in front of the camera
};

const canvas = document.getElementById("game");
const motionPreference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
const store = (() => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
})();
// Difficulty, text size, contrast, motion, mute and blink; see settings.js.
let settings = loadSettings(store);

function prefersReducedMotion() {
  return reduceMotion(settings, motionPreference?.matches === true);
}
const hudCtx = canvas.getContext("2d");
// The world is painted on its own canvas and graded on the GPU into #post, under the HUD.
// Without WebGL both layers are the same canvas, exactly as before.
const postCanvas = document.getElementById("post");
const worldCanvas = document.createElement("canvas");
worldCanvas.width = W;
worldCanvas.height = H;
const worldCtx = worldCanvas.getContext("2d");
const post = postCanvas && postCanvas !== canvas ? PostFx.create(postCanvas, W, H) : null;
let cinematic = Boolean(post) && (() => {
  try {
    return window.localStorage?.getItem("heartbeat-stealth.cinematic") !== "off";
  } catch {
    return true;
  }
})();
// A sleeping laptop or a GPU reset can take the WebGL context away; fall back to the plain 2D
// look for the rest of the visit instead of drawing a black world under the HUD.
let postLost = false;
postCanvas?.addEventListener?.("webglcontextlost", (event) => {
  event.preventDefault?.();
  postLost = true;
  cinematic = false;
});
let ctx = hudCtx;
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
const keyArt = new Image(); // Iona at the column: the title screen's backdrop
keyArt.src = new URL("../assets/iona-field.png", import.meta.url).href;
const tarotStage = new Image();
tarotStage.src = new URL("../assets/tarot-stage.png", import.meta.url).href;
const viewArt = {
  textures: new Image(),
  guard: new Image(),
  canopy: new Image(),
  scenery: new Image(),
  relics: new Image(),
  sentry: new Image(),
  sentryBack: new Image(),
  gardenArch: new Image(),
  cypress: new Image(),
  idle: new Image(),
  gaits: new Image(),
  directions: new Image(),
  directionGaits: new Image(),
  rearQuarter: new Image(),
  walkFront: new Image(),
  walkRear: new Image(),
  sneakFront: new Image(),
  sneakRear: new Image(),
};
viewArt.textures.crossOrigin = "anonymous"; // its pixels are read for the floor; allowed even if a host serves it elsewhere
viewArt.textures.src = new URL("../assets/roman-night-materials.webp", import.meta.url).href;
viewArt.guard.src = new URL("../assets/view-guard.png", import.meta.url).href;
viewArt.canopy.src = new URL("../assets/view-canopy.png", import.meta.url).href;
viewArt.scenery.src = new URL("../assets/roman-night-scenery.webp", import.meta.url).href;
viewArt.relics.src = new URL("../assets/roman-relics.webp", import.meta.url).href;
viewArt.sentry.src = new URL("../assets/roman-sentry.webp", import.meta.url).href;
viewArt.sentryBack.src = new URL("../assets/roman-sentry-back.webp", import.meta.url).href;
viewArt.gardenArch.src = new URL("../assets/garden-lunar-arch.webp", import.meta.url).href;
viewArt.cypress.src = new URL("../assets/garden-cypress.webp", import.meta.url).href;
viewArt.idle.src = new URL("../assets/iona-idle.png", import.meta.url).href;
viewArt.gaits.src = new URL("../assets/iona-gaits.png", import.meta.url).href;
viewArt.directions.src = new URL("../assets/iona-directions.webp", import.meta.url).href;
viewArt.directionGaits.src = new URL("../assets/iona-direction-gaits.webp", import.meta.url).href;
viewArt.rearQuarter.src = new URL("../assets/iona-rear-quarter.webp", import.meta.url).href;
viewArt.walkFront.src = new URL("../assets/iona-walk-front.webp", import.meta.url).href;
viewArt.walkRear.src = new URL("../assets/iona-night-walk-rear.webp", import.meta.url).href;
viewArt.sneakFront.src = new URL("../assets/iona-sneak-front.webp", import.meta.url).href;
viewArt.sneakRear.src = new URL("../assets/iona-sneak-rear.webp", import.meta.url).href;
const floorCanvas = document.createElement("canvas");
floorCanvas.width = 480; // sampled below screen size and scaled up: about half the per-pixel work while walking
floorCanvas.height = 180;
const atlasCanvas = document.createElement("canvas");
atlasCanvas.width = atlasCanvas.height = 512;
viewArt.floorSurface = {
  canvas: floorCanvas,
  context: floorCanvas.getContext("2d"),
  atlasContext: atlasCanvas.getContext("2d", { willReadFrequently: true }),
};

viewArt.ambient = new Ambient(); // embers, fireflies, steam and dust in the chase view

const sound = new Sound();
// Which music plays on each screen.
const SCENE_FOR_MODE = { title: "title", calibrate: "title", intro: "play", play: "play", caught: "play", clear: "clear", win: "win" };
sound.setScene("title");
const tracker = new PulseTracker();
const keys = new Set();
const breath = new Breath(); // C: hold breath to shrink heartbeat rings, then gasp
// Chapter I training prompts; finishing or skipping them once is remembered by the browser.
const tutorial = new Tutorial(store);

// The game starts on the live SDK signal. "T" on the title screen starts a sample run on a
// simulated pulse (hold P to act out panic), so anyone can try the game without the phone.
// "M" still toggles the same simulated pulse for development.
const live = new LiveSignal(tracker);
let mock = null;
let signal = live;

// A deliberate double blink at the camera throws a pebble, the same throw as releasing Q.
// ?blink=off in the page address turns it off; ?blinkgap=900 allows a slower double blink.
const BLINK = blinkOptions(typeof location !== "undefined" ? location.search : "");
const blinkGesture = new BlinkGesture({ maxGapMs: BLINK.maxGapMs });
/** Blink throws are on unless the page address or the settings turn them off. */
function blinkOn() {
  return BLINK.enabled && settings.blink;
}
live.onBlink((m) => onBlinkSignal(m, live));

// Talking in front of the camera sends a voice ring bigger than any calm heartbeat.
// ?talk=off in the page address turns it off; so does the setting.
const TALK = talkOptions(typeof location !== "undefined" ? location.search : "");
const talkGesture = new TalkGesture();
function talkOn() {
  return TALK.enabled && settings.talk;
}
live.onTalk((m) => onTalkSignal(m, live));

// Body controls: a still head vanishes you (head.js). Only the signal in use counts.
const headStill = new HeadStillness();
function onHeadSignal(m, from) {
  // Sample runs and replays stamp the message with their own clock; live ones arrive now.
  if (from === signal) headStill.push(Number(m.motion), Number.isFinite(m.atMs) ? m.atMs : performance.now(), m.fps);
}
live.onHead?.((m) => onHeadSignal(m, live));

/**
 * Whether the head vanishes you. Settings: "body" always (SPACE still works), "keyboard" never,
 * "auto" only while a live camera is sending head movement (so the web demo starts on keys).
 */
function bodyControls(nowMs = performance.now()) {
  if (settings.controls === "body") return true;
  if (settings.controls === "keyboard") return false;
  return signal === live && headStill.arriving(nowMs);
}

// A recorded session played back in the browser (no server, no camera): see replay.js.
let replaySignal = null;

// --- Session recording (Technical validation). While the game server records (--record), the
// game reports what it did with each live reading: when it applied it, the rings it sent, guards
// hearing or seeing you, Shadow, and pulse lost and back. Numbers only; nothing is sent when
// playing on the sample pulse or a replay, and the server ignores it unless it is recording.
let lastApplied = null; // { sdkT, appliedAt } of the newest pulse the tracker kept
function telemetry(event, data = {}) {
  if (signal !== live || !live.connected || live.replay) return;
  live.send({ type: "game", event, gameAt: Date.now(), ...data });
}
live.onReading?.((m, kept) => {
  const appliedAt = Date.now();
  if (kept) lastApplied = { sdkT: m.t, appliedAt };
  telemetry("pulse", {
    sdkT: m.t, sentAt: m.sentAt ?? null, receivedAt: m.receivedAt ?? null, appliedAt, kept,
    bpm: m.bpm, confidence: m.confidence ?? null, smoothed: tracker.smoothed, baseline: tracker.baseline, mode: state.mode,
  });
});
function ringTelemetry(kind, wave, stress) {
  telemetry("ring", {
    kind, radiusM: wave.maxR / UNITS_PER_METRE, stress, bpm: tracker.smoothed, baseline: tracker.baseline,
    pulseSdkT: lastApplied?.sdkT ?? null, pulseAppliedAt: lastApplied?.appliedAt ?? null, level: state.levelIndex + 1,
  });
}

let level = new Level(0);

const state = {
  mode: "title", // title | calibrate | intro | play | caught | clear | win
  modeTime: 0,
  levelIndex: 0,
  player: {
    x: 0, y: 0, heading: 0, facingAngle: 0, facingTarget: 0, spriteSector: 0,
    moving: false, sneaking: false, stride: 0, vx: 0, vy: 0, motion: "idle", motionTime: 0,
    camDist: CHASE_DISTANCE, camZoom: CHASE_DISTANCE, camRest: CHASE_DISTANCE,
    camPitch: DEFAULT_PITCH, camPitchTarget: DEFAULT_PITCH, camLead: 0,
  },
  perspective: "third", // follows settings.view
  controlsOpen: false,
  checkpoint: null,
  hasCore: false,
  guards: [], // guards + cameras ("watchers")
  scares: [], // { def, guard, fired }
  intelLeft: [],
  detection: 0,
  spotted: false,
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
  respawnGrace: 0, // seconds left in which nobody can spot you after a respawn
  hiddenFx: 0, // eased 0..1 strength of the "vanished" colour grade
  pebbles: PEBBLES_PER_LEVEL, // stones left to throw this level
  stones: [], // pebbles in flight
  noises: [], // { x, y, age }: rings where a pebble landed
  caughtReason: "",
  startLevel: 0, // chapter the next run starts on (chapter select)
  practice: false, // next run is practice: being spotted only warns
  run: { difficulty: "normal", practice: false, startLevel: 0 }, // fixed when a run starts
  menu: null, // "settings" | "manual" | "chapters" while one of those dialogs is open
  hearReach: 0, // how far a guard can hear your heartbeat right now, world units
  practiceWarnings: 0,
  seenBy: null, // the watcher who saw you best this frame (guard report)
  voiceRings: 0, // voice rings sent this run (talking in front of the camera, or X in a sample run)
};

const startButton = document.querySelector?.("#start-game");
const startLabel = document.querySelector?.("#start-label");
const startNote = document.querySelector?.("#start-note");
const pauseButton = document.querySelector?.("#pause-game");
const pauseMenu = document.querySelector?.("#pause-menu");
// Results screen buttons: the same as C and L there.
const resultsMenu = document.querySelector?.("#results-menu");
// Title screen: play straight away on the simulated pulse, no camera needed (same as T).
const sampleButton = document.querySelector?.("#start-sample");
// Title screen: play on the example recording (a replayed session, same as R).
const replayButton = document.querySelector?.("#start-replay");
replayButton?.addEventListener("click", () => {
  sound.unlock();
  if (state.mode === "title" && !state.menu) startReplay();
});
sampleButton?.addEventListener("click", () => {
  sound.unlock();
  if (state.mode === "title" && !state.menu) onKey("t");
});
document.querySelector?.("#save-card")?.addEventListener("click", () => downloadMemoryCard());
document.querySelector?.("#save-report")?.addEventListener("click", () => downloadReport());
const saveStatus = document.querySelector?.("#save-status");
let saveStatusTimer = null;
/** A small note beside the save buttons ("Memory card saved"), instead of text over the chart. */
function showSaveStatus(message) {
  state.saveNote = { message, until: performance.now() + 3000 };
  if (!saveStatus) return;
  saveStatus.textContent = message;
  saveStatus.hidden = false;
  clearTimeout(saveStatusTimer);
  saveStatusTimer = setTimeout(() => {
    saveStatus.hidden = true;
  }, 3000);
}
const pauseReason = document.querySelector?.("#pause-reason");
const moveHelp = document.querySelector?.("#move-help");
const turnHelp = document.querySelector?.("#turn-help");
const sampleHelp = document.querySelector?.("#sample-help");
const PAUSABLE_MODES = ["intro", "play", "caught", "clear"];
let pauseViewMs = 0;

addEventListener("keydown", (e) => {
  sound.unlock();
  // Settings, the manual and chapter select are ordinary dialogs: Tab, Enter and Escape work there.
  if (state.menu) return;
  const k = e.key.toLowerCase();
  // A browser-initiated pointer unlock may deliver its Escape key after pointerlockchange.
  if (k === "escape" && performance.now() - pointerReleasedAt < 250) return;
  if (e.target?.closest?.("button") && ["enter", " "].includes(k)) return;
  if (k === "escape" && (state.controlsOpen || PAUSABLE_MODES.includes(state.mode))) e.preventDefault();
  if (state.controlsOpen) {
    if (!e.repeat) onKey(k);
    return;
  }
  if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(k)) e.preventDefault();
  if (e.repeat) return;
  onKey(k);
  if (!state.controlsOpen) keys.add(k);
});
addEventListener("keyup", (e) => onKeyUp(e.key.toLowerCase()));

/** Q is held to aim and released to throw. */
function onKeyUp(k) {
  const aiming = keys.has("q");
  keys.delete(k);
  if (k === "q" && aiming && state.mode === "play" && !state.controlsOpen) throwPebble();
}

function throwAngle() {
  const p = state.player;
  return state.perspective === "third" ? p.heading : p.facingAngle;
}

/** Where a click would throw: shown while the mouse is captured for aiming (or Q is held). */
function aimShown() {
  return keys.has("q") || (state.perspective === "third" && document.pointerLockElement === canvas) ||
    (state.perspective !== "third" && state.mouseOverView);
}

function throwPebble() {
  if (state.pebbles <= 0) {
    fx.float("NO PEBBLES LEFT", W / 2, H - 160, "#c9bfa8");
    return false;
  }
  const p = state.player;
  const to = throwTarget(level, p, throwAngle());
  if (to.reach < 24 && !to.brazier) {
    fx.float("TOO CLOSE TO THE WALL", W / 2, H - 160, "#c9bfa8");
    return false;
  }
  state.pebbles -= 1;
  state.stones.push(launchPebble(p, to));
  sound.throwSwish();
  addEvent("pebble");
  return true;
}

/**
 * One blink from the camera (or the B key in a sample run). Only blinks from the signal in
 * use, during play, count; a double blink throws straight ahead, where the player faces.
 */
function onBlinkSignal(m, from) {
  if (!blinkOn() || from !== signal || state.mode !== "play" || state.controlsOpen) return;
  if (!blinkGesture.push(Number(m.t), performance.now())) return;
  state.blinkThrows = (state.blinkThrows || 0) + 1;
  if (throwPebble()) fx.float("BLINK · PEBBLE THROWN", W / 2, H - 160, "#e4d8bd");
}

/**
 * The camera saw you talking (or X in a sample run). During play your voice goes out as a big
 * ring from where you stand, through the same hearing rules as a heartbeat ring. Vanishing
 * silences your heart, not your voice.
 */
function onTalkSignal(m, from) {
  if (!talkOn() || from !== signal || state.mode !== "play" || state.controlsOpen) return;
  if (!talkGesture.push(Number(m.t), performance.now())) return;
  const p = state.player;
  const voiceWave = { ...createWave(p, TALK_REACH), voice: true };
  state.pings.push(voiceWave);
  ringTelemetry("voice", voiceWave, gameStress());
  state.voiceRings = (state.voiceRings || 0) + 1;
  fx.float("YOU SPOKE · GUARDS CAN HEAR YOUR VOICE", W / 2, H - 190, COLORS.voice, 3); // longer: easy to miss mid-sentence
}

function advancePebbles(dt) {
  for (const stone of state.stones) {
    stone.age += dt;
    if (stone.age < FLIGHT_SECONDS || stone.landed) continue;
    stone.landed = true;
    const at = { x: stone.toX, y: stone.toY };
    state.noises.push({ ...at, age: 0 });
    if (stone.brazier && !(stone.brazier.out > 0)) {
      stone.brazier.out = DOUSE_SECONDS;
      sound.douse();
      fx.float("BRAZIER DOUSED · a pool of shade", W / 2, 230, "#9fb8d8");
      addEvent("douse");
    }
    const p = state.player;
    sound.stoneClack(at.x - p.x, at.y - p.y, state.perspective === "third" ? p.heading : 0);
    const drawn = guardsInEarshot(state.guards, at).filter((g) => g.hearNoise(at));
    if (drawn.length) fx.float(drawn.length > 1 ? `${drawn.length} GUARDS LURED` : "GUARD LURED", W / 2, 200, GOLD_LIGHT);
  }
  state.stones = state.stones.filter((stone) => !stone.landed);
  // Doused braziers relight on their own, or at once when a patrol walks past with his lantern.
  for (const b of level.braziers) {
    if (!(b.out > 0)) continue;
    b.out = Math.max(0, b.out - dt);
    // A guard the pebble lured over is looking for whoever threw it, not tending the fire.
    const lighter = state.guards.find((g) => !(g instanceof Camera) && !g.dormant && !(g.stunned > 0) &&
      !(g.lured && g.state === "investigate") && Math.hypot(g.x - b.x, g.y - b.y) < 30);
    if (lighter) b.out = 0;
    if (b.out === 0) sound.relight?.(b.x - state.player.x, b.y - state.player.y, state.player.heading);
  }
  for (const n of state.noises) n.age += dt;
  state.noises = state.noises.filter((n) => n.age < 1.2);
}
addEventListener("blur", () => {
  keys.clear();
  clearMouseTurn();
  pauseRun("The game lost focus. Resume when you're ready.");
});
document.addEventListener?.("visibilitychange", () => {
  if (document.hidden) pauseRun("You switched away. Resume when you're ready.");
});

startButton?.addEventListener("click", () => {
  sound.unlock();
  onKey("enter");
  canvas.focus?.();
});
pauseButton?.addEventListener("click", () => pauseRun());
document.querySelector?.("#resume-game")?.addEventListener("click", resumeRun);
const skipTraining = document.querySelector?.("#skip-training");
skipTraining?.addEventListener("click", () => {
  tutorial.skip();
  skipTraining.hidden = true;
  resumeRun();
});
document.querySelector?.("#quit-game")?.addEventListener("click", () => {
  if (!state.controlsOpen) return;
  state.alarmIn = 0;
  setMode("title");
  startButton?.focus();
});
pauseMenu?.addEventListener("cancel", (e) => {
  e.preventDefault();
  if (performance.now() - pointerReleasedAt >= 250) resumeRun();
});

// ---------------------------------------------------------------- menus: settings, manual, chapters
// Each is a <dialog> in index.html, opened from the title screen or the pause menu. While one is
// open the game's own key handling stands aside, so Tab, Enter, Space and Escape work as usual.
const titleMenu = document.querySelector?.("#title-menu");
const menus = {
  settings: document.querySelector?.("#settings-menu"),
  manual: document.querySelector?.("#manual-menu"),
  chapters: document.querySelector?.("#chapters-menu"),
};
let menuOpener = null;

function openMenu(name, opener) {
  const dialog = menus[name];
  if (!dialog || state.menu) return false;
  menuOpener = opener ?? null;
  if (state.controlsOpen) pauseMenu?.close();
  state.menu = name;
  if (name === "settings") syncSettingsForm();
  if (name === "chapters") refreshChapters();
  dialog.showModal?.();
  return true;
}

function closeMenu() {
  const dialog = menus[state.menu];
  if (!dialog) return;
  state.menu = null;
  dialog.close?.();
  if (state.controlsOpen) {
    pauseMenu?.showModal();
    document.querySelector?.("#resume-game")?.focus?.();
  } else {
    menuOpener?.focus?.();
  }
  menuOpener = null;
}

for (const [name, dialog] of Object.entries(menus)) {
  dialog?.addEventListener("cancel", (e) => {
    e.preventDefault();
    if (state.menu === name) closeMenu();
  });
  // A browser can close a dialog on its own (a second quick Escape); never leave the game's keys waiting.
  dialog?.addEventListener("close", () => {
    if (state.menu === name) closeMenu();
  });
}
for (const name of Object.keys(menus)) {
  const opener = document.querySelector?.(`#open-${name}`);
  opener?.addEventListener("click", () => {
    sound.unlock();
    openMenu(name, opener);
  });
  const fromPause = document.querySelector?.(`#pause-${name}`);
  fromPause?.addEventListener("click", () => openMenu(name, fromPause));
  document.querySelector?.(`#${name}-done`)?.addEventListener("click", closeMenu);
}

/** Saves a change to the settings and applies it at once. */
function updateSettings(change) {
  settings = normalizeSettings({ ...settings, ...change });
  saveSettings(store, settings);
  applySettings();
}

function applySettings() {
  const body = document.body;
  body?.classList?.toggle("large-text", settings.largeText);
  body?.classList?.toggle("high-contrast", settings.highContrast);
  if (sound.muted !== settings.muted) sound.toggleMute();
  if (state.perspective !== settings.view) {
    state.perspective = settings.view;
    if (state.perspective !== "third") releasePointer();
  }
}

const settingsForm = document.querySelector?.("#settings-form");
function syncSettingsForm() {
  if (!settingsForm?.elements) return;
  const f = settingsForm.elements;
  if (f.difficulty) f.difficulty.value = settings.difficulty;
  if (f.motion) f.motion.value = settings.motion;
  if (f.view) f.view.value = settings.view;
  if (f.controls) f.controls.value = settings.controls;
  for (const name of ["largeText", "highContrast", "blink", "talk", "muted"]) if (f[name]) f[name].checked = settings[name];
  if (f.cinematic) {
    f.cinematic.checked = Boolean(cinematic && post);
    f.cinematic.disabled = !post || postLost;
  }
  const note = document.querySelector?.("#difficulty-note");
  if (note) {
    note.textContent = state.controlsOpen
      ? `This run stays on ${difficulty().label}. A change applies from your next run.`
      : "Applies from the next run you start.";
  }
}
settingsForm?.addEventListener("change", () => {
  const f = settingsForm.elements;
  updateSettings({
    difficulty: f.difficulty?.value,
    motion: f.motion?.value,
    view: f.view?.value,
    controls: f.controls?.value,
    largeText: f.largeText?.checked,
    highContrast: f.highContrast?.checked,
    blink: f.blink?.checked,
    talk: f.talk?.checked,
    muted: f.muted?.checked,
  });
  if (f.cinematic && f.cinematic.checked !== Boolean(cinematic && post)) toggleCinematic();
});
settingsForm?.addEventListener("submit", (e) => e.preventDefault());

// The field manual: contents on the left, picture and explanation on the right.
const manual = buildManual(document, {
  nav: document.querySelector?.("#manual-nav"),
  view: document.querySelector?.("#manual-view"),
});
manual?.show(0);

// Chapter select: open chapters are buttons; the web demo (no game server) and sample runs open all three.
const chapterList = document.querySelector?.("#chapter-list");
const practiceBox = document.querySelector?.("#practice-mode");

function chaptersAllOpen() {
  return live.serverMissing || isSample() || isReplay();
}

function refreshChapters() {
  if (!chapterList?.replaceChildren) return;
  const unlocked = loadUnlocked(store, LEVELS.length);
  const allOpen = chaptersAllOpen();
  const note = document.querySelector?.("#chapters-note");
  if (note) note.textContent = allOpen ? "Web demo: every chapter is open." : "Clear a chapter to open the next one.";
  chapterList.replaceChildren();
  LEVELS.forEach((def, index) => {
    const open = chapterOpen(index, { unlocked, allOpen });
    const button = document.createElement("button");
    button.type = "button";
    button.className = "chapter";
    button.disabled = !open;
    const title = document.createElement("strong");
    title.textContent = `${ROMAN[index]} · ${def.name.replace(/^\d+ · /, "")}`;
    const line = document.createElement("span");
    line.textContent = open ? CHAPTER_FLAVOUR[index] : `Locked · clear chapter ${ROMAN[index - 1]} to open it`;
    button.append(title, line);
    button.addEventListener("click", () => startChapter(index, { practice: Boolean(practiceBox?.checked) }));
    const item = document.createElement("li");
    item.append(button);
    chapterList.append(item);
  });
}

/** Starts a run on chapter `index` (calibration first, as always), with no tarot cards. */
function startChapter(index, { practice = false } = {}) {
  if (state.mode !== "title") return false;
  if (!chapterOpen(index, { unlocked: loadUnlocked(store, LEVELS.length), allOpen: chaptersAllOpen() })) return false;
  if (state.menu) {
    menus[state.menu]?.close?.();
    state.menu = null;
    menuOpener = null;
  }
  onKey("enter"); // the same start as the PLAY button: calibrate, or the sample pulse without a camera
  state.startLevel = index;
  state.practice = practice;
  canvas.focus?.();
  return true;
}

// Mouse steering: click the game to lock the pointer, then move the mouse to swing the view around Iona.
let mouseTurn = 0;
let pointerReleasedAt = -Infinity;
let pointerWasLocked = false;
let intentionalPointerRelease = false;
function clearMouseTurn() {
  mouseTurn = 0;
  state.player.camPitchTarget = state.player.camPitch;
}
// Tarot pick: hovering a face-up card lights it up (the same focus the arrow keys move), a click picks it.
function canvasPoint(e) {
  const rect = e && canvas.getBoundingClientRect?.();
  if (!rect?.width) return null;
  return { x: (e.clientX - rect.left) * W / rect.width, y: (e.clientY - rect.top) * H / rect.height };
}
/** The results chart's event group under the mouse: on its label, or near one of its lines. */
function chartMarkAt(point) {
  const a = state.chartArea;
  if (!point || !a || point.x < a.x || point.x > a.x + a.w || point.y < a.y || point.y > a.y + a.h) return null;
  return (state.chartMarks ?? []).find((m) => (point.y <= m.bottom + 4 && point.x >= m.left - 4 && point.x <= m.right + 4) ||
    m.events.some((ev) => Math.abs(ev.x - point.x) <= 5)) ?? null;
}

function tarotCardAt(point) {
  if (!point || state.mode !== "clear") return -1;
  return state.tarotOffer.findIndex((_, index) => {
    const x = W / 2 + 15 + (index - 1) * 262; // matches the card layout in the tarot screen
    const focused = index === state.tarotFocus;
    const half = focused ? 122 : 111;
    const top = focused ? 135 : 182;
    const faceUp = cardDeal(index).reveal >= 1;
    return faceUp && Math.abs(point.x - x) <= half && point.y >= top && point.y <= top + (focused ? 490 : 445);
  });
}
canvas.addEventListener?.("mouseleave", () => {
  state.mouseOverView = false;
});
canvas.addEventListener?.("mousemove", (e) => {
  state.mouseOverView = true;
  if (state.mode === "win") {
    state.chartHover = chartMarkAt(canvasPoint(e));
    if (canvas.style) canvas.style.cursor = state.chartHover ? "help" : "";
    return;
  }
  if (state.mode !== "clear") return;
  const index = tarotCardAt(canvasPoint(e));
  if (canvas.style) canvas.style.cursor = index >= 0 ? "pointer" : "";
  if (index >= 0 && index !== state.tarotFocus) {
    state.tarotFocus = index;
    sound.uiMove();
  }
});
canvas.addEventListener?.("click", (e) => {
  if (state.mode === "clear") {
    const index = tarotCardAt(canvasPoint(e));
    if (index >= 0) {
      if (canvas.style) canvas.style.cursor = "";
      onKey(String(index + 1));
    }
    return;
  }
  // Click to throw a pebble where you look. The first click in the chase view only captures the
  // mouse for looking around; after that each click throws. In the overhead view a click throws
  // the way Iona faces.
  if (state.mode === "play" && !state.controlsOpen) {
    // Where the page can't lock the mouse (some embeds and browsers refuse it), clicks throw anyway.
    if (state.perspective !== "third" || document.pointerLockElement === canvas || pointerLockRefused || !canvas.requestPointerLock) {
      if (throwPebble()) state.clickThrows = (state.clickThrows || 0) + 1;
      return;
    }
    clearMouseTurn();
    canvas.requestPointerLock()?.catch?.(refusePointerLock);
  }
});
let pointerLockRefused = false;
let pointerLockWorked = false; // the mouse has been locked at least once on this page
/**
 * A refused lock means "this page can't lock the mouse" only if it never could. Once it has
 * worked, a refusal is temporary: Chrome turns down a new lock for about a second after the
 * player leaves one with Esc, and the next click should ask again instead of throwing.
 */
function refusePointerLock() {
  if (!pointerLockWorked) pointerLockRefused = true;
  clearMouseTurn();
}
document.addEventListener?.("pointerlockerror", refusePointerLock);
addEventListener("mousemove", (e) => {
  if (document.pointerLockElement !== canvas || state.mode !== "play" || state.controlsOpen) return;
  mouseTurn += (e.movementX || 0) * MOUSE_TURN;
  const p = state.player;
  // Mouse down raises the camera along its orbit and tilts it down onto Iona, and back.
  const limits = pitchLimits(p.camRest);
  p.camPitchTarget = clamp(p.camPitchTarget + (e.movementY || 0) * MOUSE_PITCH, limits.min, limits.max);
});
canvas.addEventListener?.("wheel", (e) => {
  if (state.mode !== "play" || state.perspective !== "third" || state.controlsOpen) return;
  e.preventDefault();
  const units = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 120 : 1;
  state.player.camZoom = clamp(state.player.camZoom + e.deltaY * units * 0.075, 78, 156);
}, { passive: false });
document.addEventListener?.("pointerlockerror", clearMouseTurn);
document.addEventListener?.("pointerlockchange", () => {
  if (document.pointerLockElement === canvas) {
    pointerWasLocked = true;
    pointerLockWorked = true;
    if (state.mode !== "play" || state.controlsOpen) releasePointer();
    return;
  }
  clearMouseTurn();
  if (pointerWasLocked && !intentionalPointerRelease) {
    pointerReleasedAt = performance.now();
    pauseRun();
  }
  pointerWasLocked = false;
  intentionalPointerRelease = false;
});

function onKey(k) {
  // Mute, view, cinematic effects and skipping the training live in Settings and the pause menu
  // now, so a mission only needs W A S D, the mouse and SHIFT (F and C now and then).
  if (state.controlsOpen) {
    if (k === "h" || k === "escape") resumeRun();
    return;
  }
  if ((k === "h" || k === "escape") && PAUSABLE_MODES.includes(state.mode)) {
    pauseRun();
    return;
  }
  if (state.mode === "title") {
    if (k === "m") useSample(signal === live);
    if (k === "r") {
      startReplay();
      return;
    }
    // No camera sending anything (or no server at all): Enter just starts playing on the
    // sample pulse instead of waiting in calibration for readings that will never come.
    if (k === "t" || (k === "enter" && (live.serverMissing || !live.phoneAlive()))) {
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
      sound.uiMove();
    } else if (k === "enter" || /^[1-3]$/.test(k)) {
      const index = k === "enter" ? state.tarotFocus : Number(k) - 1;
      const card = state.tarotOffer[index];
      // A card can only be picked once it has been dealt and turned face up.
      if (card && (!state.cardsRevealed || state.cardsRevealed[index])) {
        state.tarot.push(card);
        sound.uiConfirm();
        state.tarotOffer = [];
        nextLevel();
      }
    }
  } else if (state.mode === "play" && k === "b" && isSample()) {
    mock.doubleBlink(performance.now());
  } else if (state.mode === "play" && k === "x" && isSample()) {
    mock.talk(performance.now());
  } else if (state.mode === "play" && k === "f" && state.charge >= pulseCost()) {
    state.pulseQueued = true;
  } else if (state.mode === "win" && k === "l") {
    downloadReport();
  } else if (state.mode === "win" && k === "c") {
    downloadMemoryCard();
  } else if (state.mode === "win" && (k === "enter" || k === "r")) {
    tracker.reset();
    setMode("title");
  }
}

/** Switch between the phone's live pulse and the simulated sample pulse. */
function useSample(on) {
  if (on && !mock) {
    mock = new MockSignal(tracker, { keys }); // the game's own key state: P, B, X and E reach it
    mock.onBlink((m) => onBlinkSignal(m, mock));
    mock.onTalk((m) => onTalkSignal(m, mock));
    mock.onHead((m) => onHeadSignal(m, mock));
  }
  const next = on ? mock : live;
  if (next === signal) return;
  replaySignal = null;
  signal = next;
  live.active = signal === live;
  tracker.reset();
  forgetGestures();
}

/**
 * Each pulse source stamps blinks and talking on its own clock (the camera's SDK time, or the
 * game clock for the sample pulse and replays), so what the gestures remember from one source
 * would make them drop everything from the next. Called whenever the source changes.
 */
function forgetGestures() {
  blinkGesture.reset();
  talkGesture.reset();
}

function isSample() {
  return signal === mock;
}

function isReplay() {
  return Boolean(replaySignal) && signal === replaySignal;
}

/** { synthetic } while the pulse is a replayed recording (in the browser or from the server). */
function replayInfo() {
  if (isReplay()) return replaySignal.replay;
  return signal === live && live.replay ? live.replay : null;
}

function replayLabel(info = replayInfo()) {
  return info?.synthetic ? "synthetic example recording" : "replayed real session";
}

/**
 * R on the title (or the button): play on the example recording shipped with the game, with its
 * real timing. The badge, the guard report and the memory card all say it is a replay.
 */
async function startReplay(url = new URL(`../${EXAMPLE_RECORDING}`, import.meta.url)) {
  if (state.mode !== "title" || state.replayLoading) return false;
  state.replayLoading = true;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(String(res.status));
    return useReplay(await res.text());
  } catch {
    fx.float("COULD NOT LOAD THE RECORDING", W / 2, H - 200, COLORS.alert);
    return false;
  } finally {
    state.replayLoading = false;
  }
}

/** Switches to a recording's readings (JSONL text) and starts calibration on them. */
function useReplay(text) {
  const data = replayReadings(text);
  if (!data.readings.some((r) => r.msg.type === "pulse")) return false;
  replaySignal = new ReplaySignal(tracker, data);
  replaySignal.onBlink((m) => onBlinkSignal(m, replaySignal));
  replaySignal.onTalk((m) => onTalkSignal(m, replaySignal));
  replaySignal.onHead((m) => onHeadSignal(m, replaySignal));
  signal = replaySignal;
  live.active = false;
  tracker.reset();
  forgetGestures();
  setMode("calibrate");
  return true;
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
  clearMouseTurn();
  if (document.pointerLockElement === canvas) {
    intentionalPointerRelease = true;
    document.exitPointerLock?.();
  }
}

function pauseRun(reason = "The mission and its timers are paused.") {
  if (state.controlsOpen || !PAUSABLE_MODES.includes(state.mode)) return;
  state.controlsOpen = true;
  pauseViewMs = performance.now();
  keys.clear();
  releasePointer();
  sound.setTension();
  if (pauseReason) pauseReason.textContent = reason;
  if (moveHelp) moveHelp.textContent = state.perspective === "third" ? "Move relative to the camera" : "Move Iona";
  if (turnHelp) turnHelp.textContent = state.perspective === "third" ? "Click the view, then move the mouse to look around (or ← →)" : "Move Iona left or right";
  if (sampleHelp) sampleHelp.hidden = !isSample();
  if (skipTraining) skipTraining.hidden = !tutorial.active;
  const vanishHelp = document.querySelector?.("#vanish-help");
  if (vanishHelp) vanishHelp.textContent = bodyControls()
    ? "Keep your head still for a second to vanish (or hold SPACE); turn your head or run out of SHADOW to reappear"
    : "Hold to vanish while calm enough and charged";
  pauseMenu?.showModal();
}

function resumeRun() {
  if (!state.controlsOpen || document.hidden) return;
  state.controlsOpen = false;
  keys.clear();
  lastMs = performance.now();
  pauseMenu?.close();
  canvas.focus?.();
}

function syncMenu() {
  if (startButton) startButton.hidden = state.mode !== "title";
  if (resultsMenu) resultsMenu.hidden = state.mode !== "win";
  if (sampleButton && state.mode !== "title") sampleButton.hidden = true;
  if (replayButton) replayButton.hidden = state.mode !== "title";
  if (titleMenu) titleMenu.hidden = state.mode !== "title";
  if (pauseButton) pauseButton.hidden = !PAUSABLE_MODES.includes(state.mode);
}

function setMode(mode) {
  if (mode !== "play") releasePointer();
  if (mode === "title") {
    state.startLevel = 0;
    state.practice = false;
  }
  if (mode !== "play") mock?.setTension(0);
  // Blinks made before play (calibration, the intro card) never pair with one made during it.
  if (mode === "play" && state.mode !== "play") {
    blinkGesture.pendingUs = null;
    headStill.reset(); // a still head from calibration or the intro card does not count
  }
  state.mode = mode;
  state.modeTime = 0;
  state.chartHover = null;
  if (state.controlsOpen) pauseMenu?.close();
  state.controlsOpen = false;
  if (state.menu) {
    menus[state.menu]?.close?.();
    state.menu = null;
  }
  syncMenu();
  sound.setScene(SCENE_FOR_MODE[mode] ?? "play");
  if (["intro", "clear", "win"].includes(mode)) {
    fx.clear();
    fx.fadeIn(mode === "clear" ? 0.45 : 0.6);
  }
  state.stampBurst = false;
  if (mode === "clear") {
    state.cardsRevealed = [false, false, false];
    state.cardsDealt = [false, false, false];
  }
  if (mode === "calibrate") {
    tracker.baseline = null;
    tracker.beginCalibration();
    headStill.beginCalibration();
  }
}

function finishCalibration() {
  tracker.endCalibration();
  // The sample run's pretend head fidgets on purpose, so it keeps the default still line.
  if (isSample()) headStill.calibrating = null;
  else headStill.endCalibration();
  state.runStartMs = performance.now();
  state.events = [];
  state.levelStats = [];
  state.tarot = [];
  state.tarotOffer = [];
  state.practiceWarnings = 0;
  state.voiceRings = 0;
  // Difficulty and practice are fixed for the whole run; a chapter picked from the menu
  // starts clean, with no tarot cards, so its numbers are the chapter's own.
  state.run = { difficulty: settings.difficulty, practice: state.practice, startLevel: state.startLevel };
  tracker.history = tracker.history.filter((h) => h.tMs >= state.runStartMs - 1000);
  telemetry("calibrated", { baseline: tracker.calibratedBaseline, difficulty: settings.difficulty, practice: state.practice, startLevel: state.startLevel + 1,
    headStill: headStill.calibrated ? headStill.still : null, headFps: headStill.fps, controls: settings.controls });
  loadLevel(state.startLevel);
}

/** The multipliers of the run in progress (Normal = all 1). */
function difficulty() {
  return DIFFICULTIES[state.run.difficulty] ?? DIFFICULTIES.normal;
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
  for (const g of state.guards) g.sightScale = difficulty().sight;
  // Names for the guard report: guard A, B… in patrol order, camera 1, 2…, and the hidden guards.
  let guardN = 0;
  let cameraN = 0;
  for (const g of state.guards) {
    if (g instanceof Camera) g.label = `camera ${++cameraN}`;
    else if (g.startsDormant) g.label = "a hidden guard";
    else g.label = `guard ${String.fromCharCode(65 + guardN++)}`;
  }
  state.intelLeft = level.intel.map((p) => ({ ...p }));
  viewArt.ambient.reset(level);
  state.pebbles = PEBBLES_PER_LEVEL;
  breath.reset();
  state.cur = { index, name: level.name, stressSum: 0, time: 0, caught: 0, intel: 0, intelTotal: level.intel.length, score: 0,
    invisibleTime: 0, slowBreathTime: 0 };
  state.levelStats.push(state.cur);
  state.hasCore = false;
  state.checkpoint = { ...level.start };
  state.charge = 0.5;
  state.lockdown = 0;
  state.alarmIn = 0;
  state.escape = 0;
  respawn();
  addEvent(`L${index + 1}`);
  if (index === 0) tutorial.start();
  else tutorial.stop();
  setMode("intro");
}

function respawn() {
  const p = state.player;
  breath.reset();
  state.stones = [];
  state.noises = [];
  p.x = state.checkpoint.x;
  p.y = state.checkpoint.y;
  // Face the farthest point of the route that is still in view, so the opening
  // shot looks down the corridor instead of into the next corner's wall.
  const route = level.path(p, state.hasCore ? level.exit : level.core);
  const next = route.slice(0, 8).filter((n) => level.lineOfSight(p.x, p.y, n.x, n.y)).pop() ?? route[0];
  const entry = !state.hasCore && level.def.entryLookAt;
  const focus = entry ? { x: (entry[0] + 0.5) * TILE, y: (entry[1] + 0.5) * TILE } : next;
  p.heading = focus ? Math.atan2(focus.y - p.y, focus.x - p.x) : 0;
  p.facingAngle = p.facingTarget = p.heading;
  p.spriteSector = 0;
  p.moving = false;
  p.sneaking = false;
  p.stride = 0;
  p.motion = "idle";
  p.motionTime = 0;
  p.vx = 0;
  p.vy = 0;
  p.camRest = p.camZoom;
  p.camDist = chaseDistance(level, p);
  p.camPitch = p.camPitchTarget = DEFAULT_PITCH;
  p.camLead = 0;
  state.detection = 0;
  state.spotted = false;
  state.pings = [];
  state.pulseQueued = false;
  state.invisible = false;
  state.patrolCue = { ahead: false, behind: false };
  state.footstepIn = 0;
  state.guards.forEach((g) => g.reset());
  // A scare that already fired stays awake; one that didn't stays hidden.
  for (const s of state.scares) if (s.fired) s.guard.dormant = false;
  // A guard whose patrol starts next to the checkpoint (the core room, say) would spot you the
  // moment you reappear. Walk such guards on along their own route until they are clear.
  for (const g of state.guards) {
    if (!(g instanceof Guard) || g.dormant) continue;
    for (let n = 0; n < 600 && respawnThreat(g, p); n++) g.update(0.05);
  }
  state.respawnGrace = 0;
  if (state.hasCore && level.def.escapeTimer) state.escape = level.def.escapeTimer;
}

function respawnThreat(g, p) {
  return Math.hypot(g.x - p.x, g.y - p.y) < RESPAWN_CLEARANCE || g.sees(p.x, p.y, 1) > 0;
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

/** Once a second during play: Shadow, stress and pulse; and the moment the pulse is lost or back. */
function recordPlayState(dt, nowMs) {
  const lost = tracker.staleness(nowMs) > 8;
  if (lost !== Boolean(state.pulseLost)) {
    state.pulseLost = lost;
    telemetry("signal", { state: lost ? "lost" : "back", ageS: Math.min(999, tracker.staleness(nowMs)) });
  }
  state.stateClock = (state.stateClock ?? 0) + dt;
  if (state.stateClock < 1) return;
  state.stateClock = 0;
  telemetry("state", {
    level: state.levelIndex + 1, shadow: state.charge, stress: gameStress(nowMs), bpm: tracker.smoothed, baseline: tracker.baseline,
    invisible: state.invisible, hearReachM: state.hearReach / UNITS_PER_METRE, detection: clamp(state.detection, 0, 1),
    lockdown: state.lockdown > 0 || state.escape > 0, practice: state.run.practice, difficulty: state.run.difficulty,
  });
}

/** The numbers of the last finished run, for the write-up. */
function runReport() {
  return buildReport({
    history: tracker.history,
    breathing: tracker.breathingHistory,
    events: state.events,
    startMs: state.runStartMs,
    endMs: state.runEndMs || performance.now(),
    calibratedBaseline: tracker.calibratedBaseline,
    levels: state.levelStats,
    source: isSample() ? "Sample pulse" : replayInfo() ? (replayInfo().synthetic ? "Replay of a synthetic example recording" : "Replay of a recorded session") : "Live camera",
  });
}

/** L on the results screen saves the report as a file (JSON numbers plus plain sentences). */
function downloadReport() {
  const report = runReport();
  const body = JSON.stringify({ sentences: reportSentences(report), ...report }, null, 2);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([body], { type: "application/json" }));
  link.download = `heartbeat-run-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  showSaveStatus("Run report saved (JSON)");
}

function addEvent(label, detail) {
  state.events.push(detail ? { tMs: performance.now(), label, detail } : { tMs: performance.now(), label });
  telemetry("event", detail ? { label, detail } : { label });
}

/**
 * What the guard report keeps for one moment: where, which guard, your pulse against the
 * baseline the game was using, and how far away the guard was (metres). If the pulse was lost
 * the game counts you as tense, so the report says that instead of a stale number.
 */
function guardDetail(kind, g, extra = {}) {
  const nowMs = performance.now();
  const p = state.player;
  const lost = tracker.staleness(nowMs) > 8;
  const bpm = tracker.smoothed;
  return {
    kind,
    level: level.name.replace(/^\d+ · /, ""),
    guard: g?.label ?? null,
    bpm: lost || bpm == null ? null : bpm,
    deltaBpm: lost || bpm == null || tracker.baseline == null ? null : bpm - tracker.baseline,
    pulseLost: lost,
    distanceMetres: g ? Math.hypot(g.x - p.x, g.y - p.y) / UNITS_PER_METRE : null,
    ...extra,
  };
}

/**
 * How tense the moment is for the sample pulse (0..1), standing in for a real player's heart:
 * being spotted, a guard searching close by and the alarm push it up; walking adds a little;
 * keeping still in the dark halves it. Weighted so the alarm alone leaves you able to vanish.
 */
/** True while the SDK (or the sample run) reports slow, calm breathing. */
function slowBreathing(nowMs = performance.now()) {
  const rpm = tracker.breathing(nowMs);
  return rpm != null && rpm <= SLOW_BREATH;
}

function sampleTension(p, inShadow, walking, sneaking) {
  let near = 0;
  for (const g of state.guards) {
    if (g instanceof Camera || g.dormant || g.stunned > 0 || g.state !== "investigate") continue;
    near = Math.max(near, clamp(1 - Math.hypot(g.x - p.x, g.y - p.y) / 220, 0, 1));
  }
  let tension = 0.6 * clamp(state.detection, 0, 1) + 0.25 * near;
  if (state.lockdown > 0 || state.escape > 0) tension += 0.2;
  if (walking && !sneaking) tension += 0.05;
  if (inShadow && !walking) tension *= 0.5;
  return clamp(tension, 0, 1);
}

function approach(value, target, rate, dt, tolerance) {
  const gap = target - value;
  return Math.abs(gap) <= tolerance ? target : value + gap * -Math.expm1(-rate * dt);
}

function updatePlayerPose(player, dt, hasInput, pivoting) {
  const current = player.motion;
  let next = current;
  if (!hasInput || !player.moving) {
    if (current !== "idle" && current !== "settle") next = "settle";
    else if (current === "settle" && player.motionTime >= 0.13) next = "idle";
  } else if (pivoting) {
    next = "pivot";
  } else if (current === "walk" || (current === "start" && player.motionTime >= 0.08)) {
    next = "walk";
  } else {
    next = "start";
  }
  player.motion = next;
  player.motionTime = next === current ? player.motionTime + dt : dt;
}

// ---------------------------------------------------------------- update

let lastMs = performance.now();
applySettings();
syncMenu();
function frame(nowMs) {
  const dt = clamp((nowMs - lastMs) / 1000, 0, 0.05);
  lastMs = nowMs;
  signal.update(dt, nowMs);
  update(dt, nowMs);
  draw(state.controlsOpen ? pauseViewMs : nowMs);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

function update(dt, nowMs) {
  if (state.controlsOpen) return;
  state.modeTime += dt;
  fx.update(dt);
  if (["intro", "play", "caught"].includes(state.mode) && state.perspective === "third") {
    viewArt.ambient.update(dt, state.player);
  }
  sound.setTension({
    stress: state.mode === "play" ? gameStress(nowMs) : 0,
    detection: state.mode === "play" ? clamp(state.detection, 0, 1) : 0,
    alarm: state.mode === "play" && (state.lockdown > 0 || state.escape > 0),
  });
  const hiddenTarget = state.mode === "play" && state.invisible ? 1 : 0;
  state.hiddenFx += (hiddenTarget - state.hiddenFx) * Math.min(1, dt * 6);
  if (state.mode === "clear") updateCardSparkle(dt);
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
  if (state.alarmIn > 0 && state.mode === "play") { // held while the caught screen is up
    state.alarmIn = Math.max(0, state.alarmIn - dt);
    if (state.alarmIn === 0) startLockdown();
  }
  if (state.mode === "play") recordPlayState(dt, nowMs);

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
      state.respawnGrace = RESPAWN_GRACE; // a moment to slip away before anyone can spot you again
      state.mode = "play";
      state.modeTime = 0;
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
  const headingBefore = p.heading;
  let ix = 0;
  let iy = 0;
  if (keys.has("a")) ix -= 1;
  if (keys.has("d")) ix += 1;
  if (keys.has("w") || keys.has("arrowup")) iy -= 1;
  if (keys.has("s") || keys.has("arrowdown")) iy += 1;
  const turn = Number(keys.has("arrowright")) - Number(keys.has("arrowleft"));
  if (state.perspective === "third") {
    // Mouse turning is queued and applied smoothly over a few frames.
    const mouseStep = Math.abs(mouseTurn) < 1e-4 ? mouseTurn : mouseTurn * -Math.expm1(-dt * TURN_SMOOTH);
    mouseTurn -= mouseStep;
    p.heading = (p.heading + turn * 2.25 * dt + mouseStep) % (Math.PI * 2);
    p.camPitch = approach(p.camPitch, p.camPitchTarget, 18, dt, 0.0001);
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
  const inputLength = Math.hypot(ix, iy);
  const inputHeading = Math.atan2(iy, ix);
  const turnError = inputLength ? Math.abs(wrapAngle(inputHeading - p.facingAngle)) : 0;
  const pivoting = turnError > Math.PI / 3;
  const turnSpeed = 1 - 0.35 * clamp((turnError - Math.PI / 3) / (2 * Math.PI / 3), 0, 1);
  const walkSpeed = sneaking ? SNEAK_SPEED * (hasTarot("chariot") ? 1.25 : 1) : WALK_SPEED;
  const targetSpeed = inputLength ? walkSpeed * turnSpeed : 0;
  const oldX = p.x;
  const oldY = p.y;
  if (state.perspective !== "third") mouseTurn = 0;
  // Input picks direction immediately. Without input, brake along the last direction of travel.
  const previousSpeed = Math.hypot(p.vx, p.vy);
  const speedDelta = targetSpeed - previousSpeed;
  const rate = speedDelta < 0 ? MOVE_BRAKE : MOVE_ACCEL;
  const timeToTarget = Math.abs(speedDelta) / rate;
  const rampTime = Math.min(dt, timeToTarget);
  const speed = timeToTarget <= dt ? targetSpeed : previousSpeed + Math.sign(speedDelta) * rate * dt;
  // Integrate the ramp and any remaining time at target speed exactly.
  const distance = (previousSpeed + speed) * 0.5 * rampTime + speed * (dt - rampTime);
  const unitX = inputLength ? ix / inputLength : p.vx / (previousSpeed || 1);
  const unitY = inputLength ? iy / inputLength : p.vy / (previousSpeed || 1);
  const assisted = moveWithCollision(p, unitX * distance, unitY * distance, inputLength > 0);
  // Chase camera: pulls in at once when a wall is behind Iona (it never enters a wall),
  // and eases back out afterwards, so turning near walls does not make the view jump.
  p.camRest = approach(p.camRest, p.camZoom, 8, dt, 0.1);
  const camTarget = chaseDistance(level, p);
  p.camDist = camTarget < p.camDist ? camTarget : approach(p.camDist, camTarget, 5, dt, 0.1);
  const dx = p.x - oldX;
  const dy = p.y - oldY;
  const travelled = Math.hypot(dx, dy);
  // Carry momentum along the resolved path. Doorway nudges are steering corrections
  // and should not replace the intended direction through the door.
  if (travelled < 0.0001) {
    p.vx = 0;
    p.vy = 0;
  } else {
    p.vx = speed * (assisted ? unitX : dx / travelled);
    p.vy = speed * (assisted ? unitY : dy / travelled);
  }
  p.moving = travelled > 8 * dt;
  const lateral = dy * Math.cos(p.heading) - dx * Math.sin(p.heading);
  const lead = dt > 0 ? clamp(lateral / (dt * WALK_SPEED), -1, 1) * 0.055 : 0;
  p.camLead = prefersReducedMotion() ? 0 : approach(p.camLead, lead, 8, dt, 0.0002);
  const stepLength = sneaking ? SNEAK_STEP_LENGTH : WALK_STEP_LENGTH;
  if (p.moving) p.stride = (p.stride + travelled * Math.PI / stepLength) % (2 * Math.PI);
  // Natural wall slides face along travel. The opening assist is a brief lateral correction.
  if (inputLength) p.facingTarget = p.moving && !assisted ? Math.atan2(dy, dx) : inputHeading;
  p.facingAngle = wrapAngle(rotateTo(p.facingAngle, p.facingTarget, BODY_TURN_SPEED * dt));
  p.spriteSector = spriteSector(p.facingAngle - p.heading, p.spriteSector);
  updatePlayerPose(p, dt, inputLength > 0, pivoting);
  const inShadow = level.isShadowAt(p.x, p.y);
  const inFirelight = !inShadow && level.inFirelight(p.x, p.y);

  // --- calm charge and vanishing.
  state.shaky = stress >= SHAKY || signalLost;
  // A head vanish needs a little SHADOW to start, so a still head on an empty bar does not
  // flicker in and out as it refills.
  const headVanish = bodyControls(nowMs) && headStill.update(nowMs, state.invisible) && (state.invisible || state.charge > 0.15);
  const wantVanish = keys.has(" ") || headVanish;
  const wasInvisible = state.invisible;
  state.invisible = wantVanish && !state.pulseQueued && state.charge > 0.02 && !state.shaky;
  if (state.invisible !== wasInvisible) {
    telemetry("vanish", { state: state.invisible ? "on" : "off", method: keys.has(" ") ? "key" : headVanish ? "head" : "none",
      headMotion: headStill.samples.at(-1)?.motion ?? null, headStill: headStill.still, headFps: headStill.fps, charge: state.charge });
  }
  if (state.invisible) cur.invisibleTime += dt;
  if (state.invisible) state.charge = Math.max(0, state.charge - dt * 0.28 * (hasTarot("star") ? 0.7 : 1));
  else if (stress < CALM && !signalLost) {
    const recharge = inShadow ? (hasTarot("hermit") ? 0.28 : 0.14) : 0.07;
    const slow = slowBreathing(nowMs);
    if (slow && state.charge < 1) cur.slowBreathTime += dt;
    state.charge = Math.min(1, state.charge + dt * recharge * (slow ? SLOW_BREATH_BONUS : 1) * difficulty().charge);
  }
  if (state.invisible && !wasInvisible) sound.vanish();

  // --- guards and cameras.
  for (const g of state.guards) {
    g.speedBoost = state.lockdown > 0 ? 1.45 : 1;
    g.update(dt);
    if (g.calledAt > 0) g.calledAt = Math.max(0, g.calledAt - dt);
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
  advancePebbles(dt);
  if (breath.update(dt, keys.has("c")) === "gasp") sound.gasp();
  const reach = ringReach(stress, {
    moving: inputLength > 0, sneaking, moon: hasTarot("moon"), breathScale: breath.ringScale, difficulty: difficulty().ring,
  });
  state.hearReach = state.invisible ? 0 : reach * difficulty().hearing;
  let pulsed = false;
  if (beat) {
    const attack = state.pulseQueued;
    pulsed = attack;
    state.pulseQueued = false;
    sound.heartbeat(stress, attack);
    if (attack) {
      state.charge = Math.max(0, state.charge - pulseCost());
      const wave = createWave(p, 110, hasTarot("tower") ? 3 : 1.8);
      state.pings.push(wave);
      ringTelemetry("stun", wave, stress);
    } else if (!state.invisible) {
      const wave = createWave(p, reach);
      state.pings.push(wave);
      ringTelemetry("heartbeat", wave, stress);
    }
  }
  tutorial.update(dt, {
    moved: travelled,
    turned: wrapAngle(p.heading - headingBefore),
    beat: Boolean(beat),
    pulsed,
    sneakMoving: sneaking && p.moving,
    invisible: state.invisible,
    hasCore: state.hasCore,
  });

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
  state.seenBy = null;
  state.respawnGrace = Math.max(0, state.respawnGrace - dt);
  const canBeSeen = !state.invisible && state.respawnGrace === 0;
  const sightings = state.guards.map((g) => (canBeSeen ? g.sees(p.x, p.y, stress) : 0));
  state.guards.forEach((g, i) => {
    // Each watcher's own awareness drives the ? / ! above its head; it rises at the same rate
    // as the shared detection meter, so a full ring means that watcher is about to catch you.
    const s = sightings[i];
    const rate = 0.9 * s * (1 + 1.6 * stress) * (inShadow ? 0.5 : inFirelight ? 1.3 : 1) * (state.lockdown > 0 ? 1.3 : 1) * (g instanceof Camera ? 1.2 : 1);
    g.noticeStep?.(s, rate, dt);
  });
  if (canBeSeen) {
    for (const [i, g] of state.guards.entries()) {
      const s = sightings[i];
      if (s <= 0) continue;
      if (s > seen) state.seenBy = g; // the watcher who sees you best, for the guard report
      seen = Math.max(seen, s);
      if (g instanceof Camera) {
        seenByCamera = true;
        g.alertFlash = 1;
      } else if (g.state === "patrol" && g.hear({ x: p.x, y: p.y }, { search: 3 })) {
        callForHelp(g, { x: p.x, y: p.y });
      }
    }
  }
  if (seenByCamera && state.radioCooldown === 0) {
    radioNearestGuard(p);
    state.radioCooldown = 2.5;
  }
  state.spotted = seen > 0;
  if (state.spotted) {
    let rate = 0.9 * seen * (1 + 1.6 * stress);
    if (inShadow) rate *= 0.5;
    else if (inFirelight) rate *= 1.3;
    if (state.lockdown > 0) rate *= 1.3;
    if (seenByCamera) rate *= 1.2;
    state.detection += rate * dt;
  } else {
    state.detection = Math.max(0, state.detection - dt * 0.35);
  }
  if (state.detection >= 1) return getCaught("SPOTTED");
  if (signal === mock) mock.setTension(sampleTension(p, inShadow, inputLength > 0, sneaking));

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
      const at = playerScreen();
      fx.burst(at.x, at.y - 40, COLORS.intel, 28, { speed: 170, size: 2.6 });
      fx.float(`+1 INTEL  ${cur.intel}/${cur.intelTotal}`, at.x, at.y - 110, COLORS.intel);
    }
  }
  if (!state.hasCore && Math.hypot(p.x - level.core.x, p.y - level.core.y) < 22) grabCore();
  if (state.hasCore && Math.hypot(p.x - level.exit.x, p.y - level.exit.y) < 24) clearLevel();
}

function advanceWaves(dt) {
  for (const g of state.guards) if (g.heardFlash) g.heardFlash = Math.max(0, g.heardFlash - dt);
  for (const wave of state.pings) {
    const previousAge = wave.age;
    wave.age += dt;
    if (previousAge >= WAVE_TRAVEL) continue;
    for (const g of state.guards) {
      if (!(g instanceof Guard) || g.dormant || (!wave.stun && g.state !== "patrol")) continue;
      const hearing = wave.stun ? 1 : difficulty().hearing;
      if (Math.hypot(g.x - wave.x, g.y - wave.y) > waveRadius(wave) * hearing) continue;
      const clear = level.lineOfSight(wave.x, wave.y, g.x, g.y);
      if (!waveReaches(wave, g, clear, previousAge, hearing)) continue;
      if (wave.stun) {
        g.stun(wave.stun);
        sound.blip(260, 0.15);
        addEvent("stun");
      } else if (g.hearHeartbeat(wave)) {
        const listener = state.player;
        const heading = state.perspective === "third" ? listener.heading : -Math.PI / 2;
        sound.lanternCatch(g.x - listener.x, g.y - listener.y, heading);
        g.heardVoice = Boolean(wave.voice);
        addEvent("heard", guardDetail(wave.voice ? "voice" : "heartbeat", g, {
          ringMetres: wave.maxR / UNITS_PER_METRE,
          // From where the ring started, which is where the guard will come to look.
          distanceMetres: Math.hypot(g.x - wave.x, g.y - wave.y) / UNITS_PER_METRE,
        }));
      }
    }
  }
  state.pings = state.pings.filter((wave) => wave.age < WAVE_LIFE);
}

/** A guard who saw you shouts for the nearest free patrol, who comes to help sweep the area. */
function callForHelp(caller, point) {
  if (caller.calledAt > 0) return;
  caller.calledAt = 6; // seconds before this guard can shout again
  let best = null;
  let bestD = 340;
  for (const g of state.guards) {
    if (g === caller || g instanceof Camera || g.dormant || g.stunned > 0 || g.state !== "patrol") continue;
    const d = Math.hypot(g.x - caller.x, g.y - caller.y);
    if (d < bestD) {
      best = g;
      bestD = d;
    }
  }
  if (!best || !best.hear(point, { search: 2 })) return;
  best.alertFlash = 1.2;
  sound.suspicious();
  fx.float("A GUARD CALLS FOR HELP", W / 2, 250, "#ffb37c");
  addEvent("help");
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
  if (best && best.hear({ x: p.x, y: p.y }, { search: 2 })) sound.suspicious();
}

function grabCore() {
  state.hasCore = true;
  state.checkpoint = { x: level.core.x, y: level.core.y };
  sound.coreStolen();
  state.alarmIn = 0.35;
  // Make it obvious this is the planned alarm, not being caught.
  const at = playerScreen();
  fx.burst(at.x, at.y - 50, COLORS.core, 70, { speed: 300, size: 3.4 });
  fx.ring(at.x, at.y - 50, COLORS.core, { radius: 260, life: 0.8 });
  fx.showBanner("CORE STOLEN", `Alarm! You are NOT spotted. Stay out of sight for ${level.def.lockdownSeconds} s, then head for the exit.`, COLORS.core, 3.4);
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
  const detail = reason === "DOORS SEALED" ? guardDetail("doors", null) : guardDetail("spotted", state.seenBy);
  if (state.run.practice) return practiceWarning(reason, detail);
  state.cur.caught += 1;
  state.caughtReason = reason;
  state.player.moving = false;
  addEvent("caught", detail);
  sound.caught();
  state.shake = 1;
  setMode("caught");
}

/** Practice mode: being spotted or running out of time only warns you; play carries on. */
function practiceWarning(reason, detail) {
  state.practiceWarnings += 1;
  state.detection = 0;
  state.spotted = false;
  state.respawnGrace = 2;
  if (reason === "DOORS SEALED" && level.def.escapeTimer) state.escape = level.def.escapeTimer;
  for (const g of state.guards) if (g.aware) g.aware = 0;
  sound.suspicious();
  addEvent("warned", detail);
  fx.showBanner(`PRACTICE · ${reason}`, reason === "DOORS SEALED" ? "The doors would have sealed. The timer starts again." :
    "This would have sent you back to the checkpoint. Keep going.", COLORS.guard, 2.2);
}

function clearLevel() {
  const cur = state.cur;
  cur.score = levelScore(cur);
  addEvent("escaped");
  sound.win();
  state.escape = 0;
  state.lockdown = 0;
  state.alarmIn = 0;
  unlockAfter(store, state.levelIndex, LEVELS.length);
  if (state.levelIndex + 1 >= LEVELS.length) {
    state.runEndMs = performance.now();
    // Only a full, scored run from chapter I can set the best score.
    if (runScored()) saveBest(totalScore());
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
// round corners. A nudge helps when you hit the edge of an opening almost head-on.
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

function moveWithCollision(p, dx, dy, allowAssist) {
  const want = Math.hypot(dx, dy);
  if (!want) return false;
  const phys = physicsFor(level);
  // Sub-steps keep a fast step from skipping through a wall corner.
  const steps = Math.max(1, Math.ceil(want / 4));
  let x = p.x;
  let y = p.y;
  for (let i = 0; i < steps; i++) ({ x, y } = resolveWalls(phys, x + dx / steps, y + dy / steps));
  const moved = Math.hypot(x - p.x, y - p.y);

  // Corner assist: blocked almost head-on, but the way ahead is open a few pixels to one
  // side? Slide that way instead of standing still against the corner.
  if (allowAssist && moved < want * 0.35) {
    const ux = dx / want;
    const uy = dy / want;
    const probe = TILE * 0.6;
    for (const off of [6, 10, 14]) {
      for (const side of [1, -1]) {
        const sx = -uy * side * off;
        const sy = ux * side * off;
        if (!level.isWallAt(p.x + sx + ux * probe, p.y + sy + uy * probe) &&
            !level.isWallAt(p.x + sx + ux * (probe - PLAYER_BODY_R), p.y + sy + uy * (probe - PLAYER_BODY_R))) {
          const nudge = Math.min(want, off);
          ({ x, y } = resolveWalls(phys, p.x - uy * side * nudge, p.y + ux * side * nudge));
          p.x = x;
          p.y = y;
          return true;
        }
      }
    }
  }

  p.x = x;
  p.y = y;
  return false;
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

function runScored() {
  return !state.run.practice && state.run.startLevel === 0;
}

function rankLetter(score) {
  return score >= 90 ? "S" : score >= 75 ? "A" : score >= 55 ? "B" : score >= 35 ? "C" : "D";
}
const RANK_COLORS = { S: "#fde68a", A: "#5eead4", B: "#93c5fd", C: "#fdba74", D: "#fca5a5" };

/** A wax-seal style rank stamp that thumps in at `appearAt` seconds into the screen. */
function drawRankStamp(letter, x, y, r, appearAt) {
  const t = state.modeTime - appearAt;
  if (t < 0) return;
  const k = clamp(t / 0.28, 0, 1);
  const scale = 1 + (1 - easeOut(k)) * 1.4;
  const color = RANK_COLORS[letter] ?? GOLD_LIGHT;
  ctx.save();
  ctx.globalAlpha = k;
  ctx.translate(x, y);
  ctx.rotate(-0.12);
  ctx.scale(scale, scale);
  const seal = ctx.createRadialGradient(0, -r * 0.3, r * 0.2, 0, 0, r);
  seal.addColorStop(0, "#7a1f2b");
  seal.addColorStop(1, "#3b0b13");
  ctx.shadowColor = "rgba(0,0,0,0.6)";
  ctx.shadowBlur = 12;
  ctx.fillStyle = seal;
  ctx.beginPath();
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const rr = r * (i % 2 ? 0.93 : 1);
    ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2);
  ctx.stroke();
  ctx.shadowColor = color;
  ctx.shadowBlur = 14;
  text(letter, 0, r * 0.36, { size: r * 1.05, bold: true, serif: true, align: "center", color });
  ctx.restore();
  if (!state.stampBurst && k >= 1) {
    state.stampBurst = true;
    fx.burst(x, y, color, 34, { speed: 220, gravity: 80, size: 2.6 });
    fx.ring(x, y, color, { radius: r * 2.6, life: 0.5, width: 3 });
  }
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
  const graded = cinematic && post;
  if (postCanvas?.style) postCanvas.style.visibility = graded ? "visible" : "hidden";
  if (graded) hudCtx.clearRect(0, 0, W, H);
  ctx = graded ? worldCtx : hudCtx;
  if (state.mode === "clear") drawClear();
  else drawScene(nowMs);
  ctx = hudCtx;
  if (graded) {
    const playing = state.mode === "play";
    post.render(worldCanvas, postSettings({
      grade: ["title", "calibrate"].includes(state.mode) ? TITLE_GRADE : GRADES[state.levelIndex] ?? GRADES[0],
      stress: playing ? gameStress(nowMs) : 0,
      // Getting caught drains the frame to a red-on-grey still.
      detection: state.mode === "caught" ? 1 : playing ? clamp(state.detection, 0, 1) : 0,
      beat: playing ? Math.exp(-state.heartPhase * 14) : 0,
      reducedMotion: prefersReducedMotion(),
      focus: playing && breath.holding ? 1 : 0,
      time: nowMs / 1000,
    }));
  }
  if (state.mode !== "clear") drawSceneOverlay(nowMs);
  fx.draw(ctx, W, H, text);
}

/** Switch the GPU grade on or off; remembered by the browser. */
function toggleCinematic() {
  if (!post || postLost) return;
  cinematic = !cinematic;
  try {
    window.localStorage?.setItem("heartbeat-stealth.cinematic", cinematic ? "on" : "off");
  } catch {
    // private mode: the choice lasts for this visit only
  }
  fx.float(cinematic ? "CINEMATIC ON" : "CINEMATIC OFF", W / 2, 120, GOLD_LIGHT);
}

/** Where Iona is on the canvas, for effects that burst from her. */
function playerScreen() {
  const p = state.player;
  if (state.perspective === "third") {
    const { x, groundY } = playerFraming(getChaseCamera(level, p), W, VIEW_H);
    return { x, y: groundY + HUD_H };
  }
  return { x: p.x, y: HUD_H + p.y * VIEW_H / WORLD_H };
}

function drawScene(nowMs) {
  const reducedMotion = prefersReducedMotion();
  ctx.save();
  if (!reducedMotion && state.shake > 0) {
    ctx.translate((Math.random() - 0.5) * 14 * state.shake, (Math.random() - 0.5) * 14 * state.shake);
  }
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
    drawPebblesOverhead();
    drawPlayer();
  } else if (state.mode === "title") {
    drawTitleBackdrop(ctx, W, H, keyArt);
  } else {
    ctx.scale(1, VIEW_H / WORLD_H);
    ctx.drawImage(terrain, 0, 0);
    drawWatchersAndLight(true);
  }
  ctx.restore();

  if (!reducedMotion && state.flash > 0) {
    ctx.fillStyle = `rgba(244,63,94,${0.45 * state.flash})`;
    ctx.fillRect(0, 0, W, H);
  }
  if ((state.lockdown > 0 || state.escape > 0) && state.mode === "play") {
    const a = reducedMotion ? 0.08 : 0.08 + 0.08 * Math.sin(nowMs / 120);
    ctx.fillStyle = `rgba(244,63,94,${a})`;
    ctx.fillRect(0, 0, W, H);
  }
  if (state.mode !== "title") drawVignette(nowMs);
}

/** Everything that sits above the graded world: HUD, prompts and screens. */
function drawSceneOverlay(nowMs) {
  if (state.mode === "title") drawTitle();
  else if (state.mode === "calibrate") centered(() => drawCalibration());
  else if (state.mode !== "intro") drawHud(nowMs);
  if (isSample() && state.mode === "intro" && !state.controlsOpen) drawSampleChip();
  if (state.mode === "intro") drawIntro();
  if (state.mode === "caught") drawBanner(state.caughtReason, "Back to the last checkpoint. Breathe.", COLORS.alert);
  if (state.mode === "play" && tutorial.active && !state.controlsOpen) drawTutorial();
  if (state.mode === "play" && state.respawnGrace > 0 && !state.controlsOpen) {
    text(`UNSEEN ${state.respawnGrace.toFixed(1)} s · slip away`, W / 2, H - 120,
      { size: 18, bold: true, align: "center", color: COLORS.text });
  }
  if (state.mode === "win") centered(drawWin);
}

const VIEW_HALF_TAN = Math.tan(Math.PI / 5); // matches the third-person view's spread

/** Objective marker floating over the world: diamond, label and distance; pinned to the screen edge when out of view. */
function drawWaypoint(target, color, label, horizon) {
  const cam = getChaseCamera(level, state.player);
  const fwd = toWorldMovement(cam.heading, 0, 1);
  const right = toWorldMovement(cam.heading, 1, 0);
  const dx = target.x - cam.x;
  const dy = target.y - cam.y;
  const z = dx * fwd.x + dy * fwd.y;
  const side = dx * right.x + dy * right.y;
  const metres = Math.round(Math.hypot(target.x - state.player.x, target.y - state.player.y) / 20);
  const horizonY = Number.isFinite(horizon) ? horizon : VIEW_H * 0.45;
  let x;
  let pinned = false;
  if (z > 1) {
    x = W * cam.center + (side / z / VIEW_HALF_TAN) * (W / 2);
  } else {
    x = side >= 0 ? W : 0;
  }
  if (x < 60 || x > W - 60) {
    pinned = true;
    x = clamp(x, 60, W - 60);
  }
  const y = pinned ? VIEW_H * 0.5 : horizonY - 30;
  const bob = prefersReducedMotion() ? 0 : Math.sin(performance.now() / 300) * 3;
  const near = metres < 4;
  ctx.save();
  ctx.globalAlpha = near ? 0.35 : 0.92;
  ctx.translate(x, y + bob);
  ctx.shadowColor = color;
  ctx.shadowBlur = 14;
  ctx.fillStyle = "rgba(10,18,16,0.75)";
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, -11);
  ctx.lineTo(9, 0);
  ctx.lineTo(0, 11);
  ctx.lineTo(-9, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(0, 0, 3, 0, Math.PI * 2);
  ctx.fill();
  if (pinned) {
    // a chevron pointing off-screen
    const dir = x < W / 2 ? -1 : 1;
    ctx.beginPath();
    ctx.moveTo(dir * 16, -7);
    ctx.lineTo(dir * 24, 0);
    ctx.lineTo(dir * 16, 7);
    ctx.stroke();
  }
  text(label, 0, -18, { size: 11, bold: true, serif: true, align: "center", color });
  text(`${metres} m`, 0, 26, { size: 11, bold: true, align: "center", color: GOLD_LIGHT });
  ctx.restore();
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
    angle: guard.angle,
    listening: guard.listenTime > 0,
    stunned: guard.stunned > 0,
    aware: state.mode === "play" ? guard.aware ?? 0 : 0,
    investigating: state.mode === "play" && guard.state === "investigate",
    heard: state.mode === "play" ? guard.heardFlash ?? 0 : 0,
    lured: Boolean(guard.lured),
    kind: guard instanceof Camera ? "camera" : "guard",
    alert: guard.stunned > 0 || guard.alertFlash > 0,
    color: guard.stunned > 0 ? COLORS.core : guard.alertFlash > 0 ?
      COLORS.alert : guard instanceof Camera ? COLORS.camera : COLORS.guard,
  }));
  for (const it of state.intelLeft) {
    if (!it.taken) objects.push({ ...it, kind: "intel", color: COLORS.intel });
  }
  const objective = state.hasCore ? level.exit : level.core;
  objects.push({
    ...objective, kind: "objective", prop: state.hasCore ? "exit" : "core",
    color: state.hasCore ? COLORS.exit : COLORS.core,
  });

  const horizon = drawThirdPerson(ctx, level, state.player, objects, W, VIEW_H, viewArt, state.invisible, drawFloorRings);
  // The map, markers and cues belong to the HUD layer, above the graded world.
  const worldLayer = ctx;
  ctx = hudCtx;
  try {
    drawThirdPersonHud(objects, objective, horizon);
  } finally {
    ctx = worldLayer;
  }
}

function drawThirdPersonHud(objects, objective, horizon) {
  if (!openingLesson()) {
    const mapX = W - 213;
    panel(mapX - 10, 14, 207, 158, 0.7);
    drawTacticalMap(ctx, level, state.player, objects, state.pings, mapX, 38, 187, 126);
    text("LOCAL MAP", mapX + 93, 31, { size: 11, bold: true, serif: true, align: "center", color: GOLD });
  }
  if (state.mode !== "play") return;
  drawWaypoint(objective, state.hasCore ? COLORS.exit : COLORS.core, state.hasCore ? "EXIT" : "CORE", horizon);
  drawOffscreenAlerts(ctx, state.player, state.guards.filter((g) => !g.dormant), W, VIEW_H);
  const { ahead, behind } = state.patrolCue;
  if (ahead || behind) {
    const cue = ahead && behind ? "FOOTSTEPS AHEAD AND BEHIND" : ahead ? "FOOTSTEPS AHEAD" : "FOOTSTEPS BEHIND";
    panel(W / 2 - 174, 136, 348, 32);
    text(cue, W / 2, 157, { size: 13, bold: true, align: "center", color: ahead && behind ? "#ffb37c" : GOLD_LIGHT });
  }
  const beatGlow = Math.exp(-state.heartPhase * 14);
  ctx.save();
  ctx.globalAlpha = 0.33 + beatGlow * 0.55;
  ctx.strokeStyle = state.invisible ? COLORS.calm : state.pulseQueued ? COLORS.core : COLORS.player;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(W * (0.5 - state.player.camLead), horizon, 5 + beatGlow * 5, 0, Math.PI * 2);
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
/** Pebble aim, flight and landing rings on the chase-view floor. */
function drawPebbleFloor(project) {
  const ring = (x, y, r, color, alpha, width) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = width;
    ctx.beginPath();
    let open = false;
    for (let i = 0; i <= 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      const pt = project(x + Math.cos(a) * r, y + Math.sin(a) * r);
      if (!pt) {
        open = false;
        continue;
      }
      if (open) ctx.lineTo(pt.x, pt.y);
      else ctx.moveTo(pt.x, pt.y);
      open = true;
    }
    ctx.stroke();
    ctx.restore();
  };
  for (const n of state.noises) {
    const k = n.age / 1.2;
    ring(n.x, n.y, NOISE_RADIUS * easeOut(Math.min(1, k * 1.4)), GOLD_LIGHT, 0.7 * (1 - k), 2.5);
  }
  if (state.mode === "play" && aimShown() && state.pebbles > 0) {
    const p = state.player;
    const to = throwTarget(level, p, throwAngle());
    if (to.reach < 24 && !to.brazier) return; // facing a wall: nothing to aim at
    const pulse = 0.6 + 0.4 * Math.sin(performance.now() / 140);
    ring(to.x, to.y, to.brazier ? 16 : 10, to.brazier ? "#9fd3ff" : GOLD_LIGHT, 0.95, 2.5);
    if (to.brazier) {
      const tag = project(to.x, to.y);
      if (tag) text("DOUSE THE FIRE", tag.x, tag.y + 24, { size: 12, bold: true, align: "center", color: "#9fd3ff" });
    }
    ring(to.x, to.y, NOISE_RADIUS, GOLD, 0.22 * pulse, 1.5);
    // Dotted arc from her hand to the landing spot (fewer dots unless Q, the backup, is held).
    ctx.save();
    ctx.fillStyle = GOLD_LIGHT;
    const preview = launchPebble(p, to);
    const dots = keys.has("q") ? 14 : 7;
    for (let i = 2; i <= dots; i++) {
      preview.age = (i / dots) * FLIGHT_SECONDS;
      const at = pebblePosition(preview);
      const pt = project(at.x, at.y);
      if (!pt) continue;
      ctx.globalAlpha = (keys.has("q") ? 0.35 : 0.2) + 0.5 * (i / dots);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y - at.z * pt.scale, Math.min(5, Math.max(1.5, 0.9 * pt.scale)), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  for (const stone of state.stones) {
    const at = pebblePosition(stone);
    const pt = project(at.x, at.y);
    if (!pt) continue;
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.35)";
    ctx.beginPath();
    ctx.ellipse(pt.x, pt.y, 2.5 * pt.scale, 0.8 * pt.scale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#d8cdb6";
    ctx.beginPath();
    ctx.arc(pt.x, pt.y - at.z * pt.scale, Math.min(9, Math.max(2, 1.6 * pt.scale)), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

/** The same pebble cues on the overhead map. */
function drawPebblesOverhead() {
  ctx.save();
  for (const n of state.noises) {
    const k = n.age / 1.2;
    ctx.strokeStyle = GOLD_LIGHT;
    ctx.globalAlpha = 0.7 * (1 - k);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(n.x, n.y, NOISE_RADIUS * easeOut(Math.min(1, k * 1.4)), 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  if (state.mode === "play" && aimShown() && state.pebbles > 0) {
    const to = throwTarget(level, state.player, throwAngle());
    ctx.strokeStyle = to.brazier ? "#9fd3ff" : GOLD_LIGHT;
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.moveTo(state.player.x, state.player.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(to.x, to.y, 8, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = "#d8cdb6";
  for (const stone of state.stones) {
    const at = pebblePosition(stone);
    ctx.beginPath();
    ctx.arc(at.x, at.y - at.z * 0.3, 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawPings() {
  for (const wave of state.pings) {
    const r = waveRadius(wave);
    ctx.save();
    ctx.globalAlpha = 0.85 * (1 - wave.age / WAVE_LIFE);
    ctx.strokeStyle = wave.stun ? COLORS.core : wave.voice ? COLORS.voice : COLORS.player;
    ctx.lineWidth = wave.stun || wave.voice ? 3 : 2;
    ctx.beginPath();
    waveOutline(wave, r).forEach(([x, y], ray) => (ray === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }
}

/** The same wall-clipped ring outline as the map, as world points around the wave's centre. */
function waveOutline(wave, r) {
  const points = [];
  for (let ray = 0; ray < 64; ray++) {
    const angle = (ray / 64) * Math.PI * 2;
    const wall = level.castRay(wave.x, wave.y, angle, r);
    const reach = wave.stun ? wall : Math.max(wall, r * WALL_REACH);
    points.push([wave.x + Math.cos(angle) * reach, wave.y + Math.sin(angle) * reach]);
  }
  return points;
}

/** Heartbeat rings laid on the floor of the chase view, so you can see how far your pulse carries. */
function drawFloorRings(project) {
  drawPebbleFloor(project);
  for (const wave of state.pings) {
    const r = waveRadius(wave);
    if (r < 2) continue;
    const fade = 1 - wave.age / WAVE_LIFE;
    ctx.save();
    ctx.strokeStyle = wave.stun ? COLORS.core : wave.voice ? COLORS.voice : COLORS.player;
    ctx.shadowColor = ctx.strokeStyle;
    ctx.shadowBlur = 10;
    ctx.globalAlpha = 0.9 * fade;
    ctx.lineWidth = wave.stun || wave.voice ? 4 : 3;
    ctx.beginPath();
    let open = false;
    const outline = waveOutline(wave, r);
    for (let i = 0; i <= outline.length; i++) {
      const point = project(...outline[i % outline.length]);
      if (!point) {
        open = false;
        continue;
      }
      if (open) ctx.lineTo(point.x, point.y);
      else ctx.moveTo(point.x, point.y);
      open = true;
    }
    ctx.stroke();
    ctx.restore();
  }
}

function drawPlayer() {
  const p = state.player;
  const stress = gameStress();
  const calm = stress < CALM && tracker.staleness(performance.now()) <= 8;
  const col = calm || state.invisible ? COLORS.calm : COLORS.player;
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
  // The map is north-up, so its sprite view looks north regardless of the chase camera.
  const sprite = playerSpriteFrame(p, viewArt, spriteSector(p.facingAngle + Math.PI / 2));
  if (sprite.image.naturalWidth) drawPlayerSprite(ctx, sprite, 0, 10, 32);
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.arc(0, -4, 2 + Math.exp(-state.heartPhase * 14), 0, Math.PI * 2);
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
function centered(fn, dim = true) {
  if (dim) {
    ctx.fillStyle = "rgba(4,6,12,0.75)";
    ctx.fillRect(0, 0, W, H);
  }
  ctx.save();
  ctx.translate(0, (H - WORLD_H) / 2);
  fn();
  ctx.restore();
}

function drawVignette(nowMs = performance.now()) {
  const reducedMotion = prefersReducedMotion();
  const inGame = ["intro", "play", "caught"].includes(state.mode);
  const playing = state.mode === "play";
  const stress = playing ? gameStress() : 0;
  const graded = cinematic && post; // the GPU pass adds its own lens vignette and grain
  if (!graded) {
    const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.4, W / 2, H / 2, H * 0.88);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(1, `rgba(0,0,0,${inGame ? 0.42 : 0.55})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  if (inGame) {
    // The screen edge thumps with the real heartbeat, harder when tense; red glow while seen.
    drawHeartbeatPulse(ctx, W, H, { beat: reducedMotion ? 0 : Math.exp(-state.heartPhase * 14), stress,
      detection: playing ? clamp(state.detection, 0, 1) : 0 });
    drawHiddenGrade(ctx, W, H, state.hiddenFx); // vanished: cold, drained colour
  }
  if (!reducedMotion && !graded) drawGrain(ctx, W, H, nowMs, 0.035);
}

// ---------------------------------------------------------------- HUD and screens

function panel(x, y, w, h, alpha = 0.84) {
  if (settings.highContrast) alpha = Math.max(alpha, 0.95);
  ctx.save();
  const body = ctx.createLinearGradient(x, y, x, y + h);
  body.addColorStop(0, `rgba(27,43,38,${alpha})`);
  body.addColorStop(1, `rgba(11,19,17,${alpha})`);
  ctx.shadowColor = "rgba(0,0,0,0.45)";
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = body;
  roundRect(x, y, w, h, 6);
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.strokeStyle = "rgba(217,184,122,0.85)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.strokeStyle = "rgba(217,184,122,0.28)";
  roundRect(x + 3.5, y + 3.5, w - 7, h - 7, 4);
  ctx.stroke();
  ctx.fillStyle = GOLD;
  for (const [cx, cy] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) {
    ctx.beginPath();
    ctx.moveTo(cx, cy - 3.5);
    ctx.lineTo(cx + 3.5, cy);
    ctx.lineTo(cx, cy + 3.5);
    ctx.lineTo(cx - 3.5, cy);
    ctx.fill();
  }
  ctx.restore();
}

/** A rounded meter with a soft glow on its filled part. */
function meter(x, y, w, h, v, color) {
  ctx.save();
  ctx.fillStyle = "rgba(244,230,199,0.12)";
  roundRect(x, y, w, h, h / 2);
  ctx.fill();
  const fill = w * clamp(v, 0, 1);
  if (fill > 1) {
    ctx.shadowColor = color;
    ctx.shadowBlur = 8;
    const g = ctx.createLinearGradient(x, 0, x + w, 0);
    g.addColorStop(0, color);
    g.addColorStop(1, "#ffffff");
    ctx.fillStyle = color;
    roundRect(x, y, Math.max(h, fill), h, h / 2);
    ctx.fill();
  }
  ctx.restore();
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

/** Large text (settings) enlarges the small HUD and menu text by a fifth; titles stay as drawn. */
function px(size) {
  return settings.largeText && size <= 15 ? Math.round(size * 1.2) : size;
}

function text(str, x, y, { size = 14, color = COLORS.text, align = "left", bold = false, serif = false, mono = false, italic = false, maxWidth } = {}) {
  const face = serif ? SERIF : mono ? MONO : SANS;
  ctx.font = `${italic ? "italic " : ""}${bold ? "bold " : ""}${px(size)}px ${face}`;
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

/** Serif title in pale gold with a soft dark (or coloured) shadow. Centred on x. */
function titleText(str, x, y, size, glow = "rgba(0,0,0,0.7)", blur = 12) {
  ctx.save();
  ctx.shadowColor = glow;
  ctx.shadowBlur = blur;
  ctx.shadowOffsetY = 3;
  text(str, x, y, { size, bold: true, serif: true, align: "center", color: GOLD_LIGHT });
  ctx.restore();
}

/** Entrance for a screen's content: fades in and slides up 16 px over 0.35 s (ease-out cubic), counted from state.modeTime. Call between ctx.save() and ctx.restore(). */
function enterScreen(alpha = 1) {
  const k = clamp(state.modeTime / 0.35, 0, 1);
  const e = 1 - Math.pow(1 - k, 3);
  ctx.globalAlpha = clamp(alpha * e, 0, 1);
  ctx.translate(0, (1 - e) * 16);
}

/** A small gold-bordered key cap such as ENTER. (x, y) is its top-left corner. Returns its width. */
function keyCap(label, x, y) {
  const w = keyCapWidth(label);
  ctx.save();
  ctx.fillStyle = "rgba(9,17,14,0.9)";
  roundRect(x, y, w, 22, 5);
  ctx.fill();
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 1;
  ctx.stroke();
  text(label, x + w / 2, y + 15, { size: 12, bold: true, align: "center", color: GOLD_LIGHT });
  ctx.restore();
  return w;
}

function keyCapWidth(label) {
  ctx.save();
  ctx.font = `bold ${px(12)}px ${SANS}`;
  const w = Math.max(26, ctx.measureText(label).width + 16);
  ctx.restore();
  return w;
}

/** A centred row mixing key caps ({ key }) and plain labels ({ text }). y is the text baseline. */
function keyLine(parts, cx, y) {
  const gap = 8;
  ctx.save();
  ctx.font = `bold ${px(12)}px ${SANS}`;
  const widths = parts.map((p) => (p.key ? keyCapWidth(p.key) : ctx.measureText(p.text).width));
  ctx.restore();
  let x = cx - (widths.reduce((a, b) => a + b, 0) + gap * (parts.length - 1)) / 2;
  parts.forEach((p, i) => {
    if (p.key) keyCap(p.key, x, y - 15);
    else text(p.text, x, y, { size: 12, bold: true, color: GOLD_LIGHT });
    x += widths[i] + gap;
  });
}

function drawSignalBadge(x, y, stale = false) {
  const sample = isSample();
  const alive = signal.phoneAlive();
  const replay = replayInfo();
  const label = replay ? `REPLAY · ${replayLabel(replay)}` : sample ? (state.mode === "play"
    ? (mock.panicking ? "SAMPLE PULSE · release P to calm down" : "SAMPLE PULSE · hold P to raise")
    : "SAMPLE PULSE · no camera")
    : stale ? "PULSE LOST · LAST BPM"
    : alive ? `LIVE · SmartSpectra · ${live.source === "laptop" ? "laptop camera" : "phone"}`
    : live.serverMissing ? "NO GAME SERVER · sample run only"
    : "WAITING FOR CAMERA";
  const col = replay ? COLORS.core : sample ? COLORS.camera : stale ? "#f97316" : alive ? COLORS.exit : COLORS.dim;
  ctx.save();
  ctx.font = `bold ${px(12)}px ${SANS}`;
  const w = ctx.measureText(label).width + 34;
  ctx.restore();
  // A small dark pill behind the status, so it reads over the scene.
  ctx.fillStyle = "rgba(9,17,14,0.6)";
  roundRect(x - 8, y - 15, w, 22, 11);
  ctx.fill();
  ctx.save();
  ctx.shadowColor = col;
  ctx.shadowBlur = 8;
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.arc(x + 6, y - 4, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  text(label, x + 18, y, { size: 12, color: col, bold: true });
}

/** Seconds since each signal last arrived, and whether the blink gesture is in use. */
function signalAges(nowMs) {
  const blink = !blinkOn() ? "off" : isSample() ? "sample" : (nowMs - (signal.lastBlinkMs ?? -Infinity)) / 1000;
  return {
    heart: tracker.staleness(nowMs),
    breath: tracker.breathingAtMs == null ? Infinity : (nowMs - tracker.breathingAtMs) / 1000,
    blink,
  };
}

const LIGHT_COLORS = { fresh: COLORS.exit, late: "#fbbf24", off: "#5b6472", sample: COLORS.camera };

/**
 * Under the signal badge: one light each for the pulse, breathing and blinks (green fresh,
 * amber late, grey off), and how far a guard can hear your heartbeat in the open right now.
 */
function drawSignalLights(x, y, nowMs) {
  const ages = signalAges(nowMs);
  const items = [["HEART", "heart"], ["BREATH", "breath"], ["BLINK", "blink"]].map(([label, id]) =>
    ({ label, state: freshness(ages[id], LIGHT_LIMITS[id]) }));
  const metres = state.hearReach / UNITS_PER_METRE;
  const reachLabel = state.invisible ? "Vanished · your heart is silent"
    : tracker.staleness(nowMs) > 8 ? "Pulse lost · guards hear you as tense"
    : `Guards hear your heart within ${metres.toFixed(1)} m`;
  ctx.save();
  ctx.font = `bold ${px(11)}px ${SANS}`;
  const widths = items.map((it) => ctx.measureText(it.label).width + 18);
  const rowW = widths.reduce((a, b) => a + b, 0) + 10 * (items.length - 1);
  const reachW = ctx.measureText(reachLabel).width;
  ctx.restore();
  const w = Math.max(rowW, reachW) + 20;
  const lineH = px(11) + 7;
  ctx.fillStyle = settings.highContrast ? "rgba(9,17,14,0.92)" : "rgba(9,17,14,0.6)";
  roundRect(x - 8, y - 14, w, lineH * 2 + 8, 9);
  ctx.fill();
  let lx = x;
  items.forEach((it, i) => {
    const col = LIGHT_COLORS[it.state];
    ctx.save();
    ctx.fillStyle = col;
    if (it.state === "fresh") {
      ctx.shadowColor = col;
      ctx.shadowBlur = 8;
    }
    ctx.beginPath();
    ctx.arc(lx + 5, y - 4, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    text(it.label, lx + 14, y, { size: 11, bold: true, color: it.state === "off" ? "#8a94a3" : "#e6dcc4" });
    lx += widths[i] + 10;
  });
  const reachColor = state.invisible ? COLORS.calm : state.hearReach > 150 ? "#ffb4a8" : GOLD_LIGHT;
  text(reachLabel, x, y + lineH, { size: 11, bold: true, color: reachColor });
}

function openingLesson() {
  return state.mode === "play" && tutorial.active && tutorial.index < 2 &&
    !state.hasCore && !state.invisible && !state.pulseQueued && !state.spotted && state.detection < 0.05;
}

function drawHud(nowMs) {
  // A soft dark scrim along the top keeps the HUD readable over a bright sky.
  const scrim = ctx.createLinearGradient(0, 0, 0, 220);
  scrim.addColorStop(0, settings.highContrast ? "rgba(5,9,8,0.85)" : "rgba(5,9,8,0.62)");
  scrim.addColorStop(1, "rgba(5,9,8,0)");
  ctx.fillStyle = scrim;
  ctx.fillRect(0, 0, W, 220);
  const bpm = tracker.smoothed;
  const stale = tracker.staleness(nowMs);
  const stress = gameStress(nowMs);
  const calm = stress < CALM && stale <= 8;

  // Top left: the heart medallion, the number that drives the whole game.
  drawHeartMedallion(74, 78, bpm, stale > 8, stress);
  const d = Math.round(tracker.delta);
  text(bpm ? `${Math.round(bpm)}` : "--", 134, 86, { size: 48, bold: true, serif: true, color: stale > 8 ? COLORS.dim : COLORS.player });
  text("BPM", bpm && bpm >= 100 ? 222 : 194, 86, { size: 12, bold: true, color: GOLD });
  const baselineLabel = tracker.baseline ? `Calm baseline ${Math.round(tracker.baseline)}${d === 0 ? " · at baseline" : ` · ${d > 0 ? "+" : ""}${d} BPM`}` : "Calm baseline pending";
  text(baselineLabel, 136, 108,
    { size: 13, color: d > 5 ? "#ffb4a8" : GOLD_LIGHT });
  const quietOpening = openingLesson() && stale <= 8 && stress < SHAKY;
  if (!quietOpening) {
    panel(22, 132, 268, 52, 0.7);
    drawPulseStrip(32, 138, 248, 40, nowMs);
  }
  drawSignalBadge(26, quietOpening ? 140 : 204, stale > 8);
  if (!quietOpening) drawSignalLights(26, 232, nowMs);

  // Top centre: where you are and what to do next.
  const cx = W / 2;
  const cur = state.cur;
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.8)";
  ctx.shadowBlur = 8;
  text(level.name.replace(/^\d+ · /, "").toUpperCase(), cx, 36, { size: 22, bold: true, serif: true, align: "center", color: GOLD_LIGHT });
  ctx.restore();
  drawLaurel(cx, 46, 150);
  if (quietOpening) return;
  text(`INTEL ${cur ? cur.intel : 0}/${cur ? cur.intelTotal : 0}`, cx, 64, { size: 11, bold: true, align: "center", color: COLORS.intel });
  drawObjectiveSteps(cx, 88, 380);
  if (state.mode === "play") {
    const inCover = level.isShadowAt(state.player.x, state.player.y);
    let msg = state.hasCore ? "Follow the exit marker" : "Follow the core marker · hold Shift near patrols";
    let col = GOLD_LIGHT;
    if (state.escape > 0) {
      msg = `Doors seal in ${Math.ceil(state.escape)}s · move to the exit`;
      col = COLORS.alert;
    } else if (state.spotted) {
      msg = "Break line of sight · move behind a wall or column";
      col = COLORS.alert;
    } else if (state.lockdown > 0) {
      msg = `Lockdown ${Math.ceil(state.lockdown)}s · use cover to reach the exit`;
      col = COLORS.alert;
    } else if (state.alarmIn > 0) {
      msg = "Alarm incoming · look for cover";
      col = COLORS.alert;
    } else if (!isSample() && stale > 8) {
      msg = signal.phoneHint ? `Camera: ${signal.phoneHint}` : "Pulse missing · bring your face and chest into frame";
      col = "#fbbf24";
    } else if (state.guards.some((guard) => guard.heardFlash > 0 && guard.lured && !guard.stunned)) {
      msg = "He's checking the pebble · slip past while he looks away";
      col = GOLD_LIGHT;
    } else if (state.guards.some((guard) => guard.heardFlash > 0 && !guard.stunned)) {
      const voice = state.guards.some((guard) => guard.heardFlash > 0 && !guard.stunned && guard.heardVoice);
      msg = voice ? "He heard your voice · slip away from where you stood" : "He heard that beat · slip away from where you stood";
      col = COLORS.guard;
    } else if (!inCover && level.inFirelight(state.player.x, state.player.y)) {
      msg = "In firelight · watchers spot you sooner · a pebble can douse it";
      col = "#ffb37c";
    } else if (inCover) {
      msg = state.hasCore ? "In cover · follow the exit marker" : "In cover · follow the core marker";
      col = COLORS.calm;
    }
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.9)";
    ctx.shadowBlur = 6;
    text(msg, cx, 118, { size: 15, bold: true, color: col, align: "center", maxWidth: 420 });
    ctx.restore();
    if (state.run.practice) text("PRACTICE · spotted only warns · not scored", cx, 142, { size: 11, bold: true, align: "center", color: COLORS.guard });
  }

  // Bottom right: nerves, shadow and the keys that use them.
  const px = W - 334;
  const py = H - 124;
  panel(px, py, 314, 104);
  const breathingRpm = tracker.breathing(nowMs);
  const mood = stale > 8 ? "SIGNAL LOST" : state.invisible ? "VANISHED" :
    calm && slowBreathing(nowMs) ? "slow breath · charging ×1.6" : calm ? "calm · charging" : stress >= SHAKY ? "PANIC · can't vanish" : stress > 0.35 ? "tense" : "steady";
  text("NERVES", px + 16, py + 24, { size: 11, bold: true, color: GOLD });
  text(mood, px + 298, py + 24, { size: 12, bold: true, align: "right", color: calm || state.invisible ? COLORS.calm : stress >= SHAKY ? COLORS.alert : GOLD_LIGHT });
  meter(px + 16, py + 31, 282, 8, stress, calm ? COLORS.calm : COLORS.player);
  ctx.fillStyle = "rgba(244,63,94,0.9)";
  ctx.fillRect(px + 16 + 282 * SHAKY, py + 28, 2, 14);
  text("SHADOW", px + 16, py + 60, { size: 11, bold: true, color: GOLD });
  if (breathingRpm != null) {
    text(`BREATH ${Math.round(breathingRpm)}/min`, px + (settings.largeText ? 94 : 80), py + 60,
      { size: 11, bold: true, color: breathingRpm <= SLOW_BREATH ? COLORS.calm : "#9aa8b5" });
  }
  text(`${Math.round(state.charge * 100)}%`, px + 298, py + 60, { size: 12, bold: true, align: "right", color: COLORS.calm });
  meter(px + 16, py + 67, 282, 8, state.charge, state.shaky ? "#64748b" : COLORS.calm);
  const vanishLabel = state.invisible ? "VANISHED" : stale > 8 ? "Vanish needs pulse" : state.shaky ? "Breathe to vanish" : state.charge <= 0.02 ? "Recharge to vanish" : "Vanish ready";
  const pulsePercent = Math.round(pulseCost() * 100);
  const pulseLabel = state.pulseQueued ? "PULSE ON NEXT BEAT" : state.charge < pulseCost() ? `Pulse needs ${pulsePercent}%` : `Pulse ready (${pulsePercent}%)`;
  text(`${vanishLabel}  ·  ${pulseLabel}`, px + 16, py + 94, { size: 11, color: state.pulseQueued ? COLORS.core : "#c9bfa8", maxWidth: 282 });
  // Above the panel: pebbles left, the breath gauge while it is in use, and one hint, only when
  // the moment calls for it (a brazier in reach, a patrol close by), instead of a list of keys.
  const hintRow = settings.largeText ? 26 : 22;
  const hint = contextHint(nowMs);
  const breathShown = breath.holding || breath.gasp > 0 || breath.air < 1;
  const rows = 1 + (breathShown ? 1 : 0) + (hint ? 1 : 0);
  ctx.save();
  ctx.fillStyle = settings.highContrast ? "rgba(5,9,8,0.92)" : "rgba(5,9,8,0.68)";
  roundRect(px, py - 10 - hintRow * rows, 314, hintRow * rows + 4, 6);
  ctx.fill();
  ctx.restore();
  drawPebbleCount(px + 12, py - 14);
  if (breathShown) drawBreathGauge(px + 12, py - 14 - hintRow);
  if (hint) text(hint.text, px + 12, py - 14 - hintRow * (rows - 1), { size: 14, bold: true, color: hint.color ?? GOLD_LIGHT, maxWidth: 290 });
  state.hudHint = hint?.text ?? null;
  if (state.tarot.length) {
    text(state.tarot.map((card) => card.name).join(" · "), px + 298, py - 18 - hintRow * rows, { size: 12, serif: true, align: "right", color: "#e9d5ff" });
  }
}

/**
 * The one hint worth showing right now, or null. Danger first: vanishing when a watcher is
 * noticing you, a stun when a searching guard is close, sneaking or holding your breath near a
 * patrol, and a pebble when a lit brazier is in reach. Nothing when the coast is clear.
 */
function contextHint(nowMs = performance.now()) {
  if (state.mode !== "play" || tutorial.active) return null;
  const p = state.player;
  const stress = gameStress(nowMs);
  const guards = state.guards.filter((g) => !(g instanceof Camera) && !g.dormant && !(g.stunned > 0));
  const dist = (g) => Math.hypot(g.x - p.x, g.y - p.y);
  const near = guards.filter((g) => dist(g) < 230);
  const canVanish = !state.invisible && state.charge > 0.02 && stress < SHAKY && tracker.staleness(nowMs) <= 8;
  if (canVanish && bodyControls(nowMs)) {
    const hold = headStill.holdProgress(nowMs);
    if (hold > 0.3) return { text: `Keep still… ${Math.round(hold * 100)}%`, color: COLORS.calm };
  }
  if (canVanish && state.detection > 0.2) {
    return { text: bodyControls() ? "Keep your head still to vanish" : "Hold SPACE to vanish", color: COLORS.calm };
  }
  if (!state.invisible && !state.pulseQueued && state.charge >= pulseCost() &&
    near.some((g) => g.state === "investigate" && dist(g) < 110 && level.lineOfSight(p.x, p.y, g.x, g.y))) {
    return { text: "Tap F: your next beat stuns him", color: COLORS.core };
  }
  if (near.length && !state.invisible) {
    if (p.moving && !keys.has("shift")) return { text: "Hold SHIFT to sneak past", color: GOLD_LIGHT };
    if (!breath.holding && breath.air >= 1 && breath.gasp <= 0) return { text: "Hold C to hold your breath", color: "#9fd3ff" };
  }
  if (state.pebbles > 0) {
    const lit = level.braziers.filter((b) => !(b.out > 0));
    const target = lit.find((b) => Math.hypot(b.x - p.x, b.y - p.y) < 260 && level.lineOfSight(p.x, p.y, b.x, b.y));
    if (target) return { text: state.perspective === "third" ? "Click to throw a pebble at the brazier" : "Click to throw: aim with your facing", color: "#9fd3ff" };
  }
  return null;
}

/** Lungs: a thin bar that drains while you hold your breath and shows the gasp after. */
function drawBreathGauge(x, y) {
  const w = 44;
  ctx.save();
  ctx.fillStyle = "rgba(0,0,0,0.45)";
  ctx.fillRect(x, y - 7, w, 6);
  ctx.fillStyle = breath.gasp > 0 ? COLORS.alert : breath.holding ? "#9fd3ff" : "rgba(159,211,255,0.7)";
  ctx.fillRect(x, y - 7, w * (breath.gasp > 0 ? 1 : breath.air), 6);
  ctx.restore();
  const label = breath.gasp > 0 ? "gasping · louder heartbeat" : breath.holding ? "holding breath · quieter heartbeat" : "catching breath";
  text(label, x + w + 10, y, { size: 14, color: breath.gasp > 0 ? COLORS.alert : breath.holding ? "#9fd3ff" : "#e4d8bd", maxWidth: 290 - w - 10 });
}

/** Three stone pips and the throw key, just above the nerves panel. */
function drawPebbleCount(x, y) {
  ctx.save();
  for (let i = 0; i < PEBBLES_PER_LEVEL; i++) {
    const full = i < state.pebbles;
    ctx.fillStyle = full ? "#e4d8bd" : "rgba(228,216,189,0.18)";
    ctx.strokeStyle = full ? "#8a7a5a" : "rgba(228,216,189,0.3)";
    ctx.beginPath();
    ctx.ellipse(x + 6 + i * 16, y - 4, 6, 4.5, -0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
  text(state.pebbles ? `${state.pebbles} pebble${state.pebbles === 1 ? "" : "s"}` : "no pebbles left", x + PEBBLES_PER_LEVEL * 16 + 6, y,
    { size: 14, color: state.pebbles ? "#e4d8bd" : "#9a9080", maxWidth: 290 - PEBBLES_PER_LEVEL * 16 - 6 });
}

/** A gold sundial ring with the heart in it, pulsing on every real beat. */
function drawHeartMedallion(x, y, bpm, lost, stress) {
  const beat = Math.exp(-state.heartPhase * 14);
  ctx.save();
  const face = ctx.createRadialGradient(x, y - 10, 6, x, y, 48);
  face.addColorStop(0, "rgba(58,28,32,0.95)");
  face.addColorStop(1, "rgba(14,20,18,0.92)");
  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 16;
  ctx.fillStyle = face;
  ctx.beginPath();
  ctx.arc(x, y, 46, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.strokeStyle = "rgba(217,184,122,0.4)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(x, y, 39, 0, Math.PI * 2);
  ctx.stroke();
  // twelve hour marks, like a Roman sundial
  ctx.strokeStyle = GOLD;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const r1 = i % 3 ? 41 : 39;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1);
    ctx.lineTo(x + Math.cos(a) * 45, y + Math.sin(a) * 45);
    ctx.stroke();
  }
  // a stress arc around the rim
  ctx.strokeStyle = stress >= SHAKY ? COLORS.alert : stress < CALM ? COLORS.calm : COLORS.player;
  ctx.lineWidth = 3;
  ctx.shadowColor = ctx.strokeStyle;
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.arc(x, y, 52, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(stress, 0.02, 1));
  ctx.stroke();
  // the heart
  ctx.shadowColor = COLORS.player;
  ctx.shadowBlur = 12 + 22 * beat;
  ctx.fillStyle = lost ? COLORS.dim : COLORS.player;
  drawHeart(x, y + 4, 15 * (1 + 0.28 * beat));
  ctx.restore();
}

/** Two thin gold lines with a diamond: a small Roman divider. */
function drawLaurel(cx, y, w) {
  ctx.save();
  const g = ctx.createLinearGradient(cx - w / 2, 0, cx + w / 2, 0);
  g.addColorStop(0, "rgba(217,184,122,0)");
  g.addColorStop(0.5, "rgba(217,184,122,0.9)");
  g.addColorStop(1, "rgba(217,184,122,0)");
  ctx.fillStyle = g;
  ctx.fillRect(cx - w / 2, y, w, 1);
  ctx.fillStyle = GOLD;
  ctx.beginPath();
  ctx.moveTo(cx, y - 3);
  ctx.lineTo(cx + 3, y + 0.5);
  ctx.lineTo(cx, y + 4);
  ctx.lineTo(cx - 3, y + 0.5);
  ctx.fill();
  ctx.restore();
}

/** Always-visible "1 core > 2 alarm > 3 exit" track, with the current step lit. */
function drawObjectiveSteps(cx, y, maxWidth) {
  const steps = ["STEAL THE CORE", "SURVIVE THE ALARM", "REACH THE EXIT"];
  const now = objectiveStep();
  ctx.font = `bold ${px(11)}px ${SANS}`;
  const widths = steps.map((s) => ctx.measureText(s).width + 34);
  const gap = 14;
  const total = widths.reduce((a, b) => a + b, 0) + gap * (steps.length - 1);
  const scale = Math.min(1, maxWidth / total);
  ctx.save();
  ctx.translate(cx - (total * scale) / 2, y);
  ctx.scale(scale, scale);
  let x = 0;
  steps.forEach((label, i) => {
    const active = i === now;
    const done = i < now;
    const accent = i === 1 ? COLORS.alert : COLORS.calm;
    ctx.fillStyle = active ? (i === 1 ? "rgba(120,20,36,0.82)" : "rgba(16,64,56,0.86)") : "rgba(11,19,17,0.62)";
    roundRect(x, -13, widths[i], 22, 11);
    ctx.fill();
    ctx.strokeStyle = active ? accent : done ? "rgba(217,184,122,0.35)" : "rgba(217,184,122,0.55)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = active ? accent : done ? "#6b7f73" : GOLD;
    ctx.beginPath();
    ctx.arc(x + 13, -2, 7, 0, Math.PI * 2);
    ctx.fill();
    text(done ? "✓" : `${["I", "II", "III"][i]}`, x + 13, 1.5, { size: done ? 10 : 8, bold: true, serif: !done, align: "center", color: "#0b1311" });
    text(label, x + 25, 2, { size: 11, bold: true, color: active ? "#ffffff" : done ? "#7d8a80" : GOLD_LIGHT });
    if (i < steps.length - 1) {
      ctx.fillStyle = "rgba(217,184,122,0.6)";
      ctx.fillRect(x + widths[i] + 3, -2, gap - 6, 1);
    }
    x += widths[i] + gap;
  });
  ctx.restore();
}

/** Chapter I training card, bottom centre: step count, what to do, its keys, a progress line. */
function drawTutorial() {
  const step = tutorial.step;
  if (!step) return;
  const w = 600;
  const h = 76;
  const x = W / 2 - w / 2;
  const y = H - 108;
  const cleared = tutorial.cleared > 0;
  panel(x, y, w, h, 0.9);
  text(`TRAINING ${tutorial.index + 1}/${tutorial.steps.length}`, x + 18, y + 22, { size: 11, bold: true, color: GOLD });
  text(cleared ? `✓ ${step.title}` : step.title, x + 18 + 96, y + 22, { size: 15, bold: true, serif: true, color: cleared ? COLORS.calm : GOLD_LIGHT });
  let kx = x + w - 18;
  for (const key of [...(step.keys ?? [])].reverse()) {
    kx -= keyCapWidth(key);
    keyCap(key, kx, y + 7);
    kx -= 6;
  }
  const detail = step.id === "vanish" && bodyControls() ? "Keep your head still for a second to vanish (SPACE works too). It drains SHADOW and fails if you panic." : step.detail;
  text(detail, x + 18, y + 47, { size: 13, color: "#e7dcc4", maxWidth: w - 36 });
  meter(x + 18, y + 58, w - 36, 5, tutorial.fraction, COLORS.calm);
}

/** Reminder for sample runs: the one key that shows off the whole mechanic. */
function drawSampleChip() {
  const label = mock.panicking ? "PANIC · let go of P to calm down" : "SAMPLE RUN · hold P to act out panic";
  ctx.font = `bold ${px(13)}px ${SANS}`;
  const w = ctx.measureText(label).width + 28;
  panel(20, H - 50, w, 30, 0.84);
  if (mock.panicking) {
    ctx.save();
    ctx.strokeStyle = COLORS.alert;
    ctx.lineWidth = 1.5;
    roundRect(20, H - 50, w, 30, 6);
    ctx.stroke();
    ctx.restore();
  }
  text(label, 34, H - 30, { size: 13, bold: true, color: mock.panicking ? COLORS.alert : COLORS.camera });
}

function bar(x, y, w, h, v, color) {
  ctx.fillStyle = "rgba(124,138,165,0.2)";
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w * clamp(v, 0, 1), h);
}

function drawTitle() {
  const x = 110;
  const by = 454;
  const hasLivePulse = !live.serverMissing && !isSample() && live.phoneAlive();
  const actionLabel = hasLivePulse ? "CALIBRATE & PLAY" : "PLAY";
  if (startLabel && startLabel.textContent !== actionLabel) startLabel.textContent = actionLabel;
  // Without a camera, PLAY itself starts the simulated pulse, and says so on the button.
  if (startNote) startNote.hidden = hasLivePulse;

  text("HEARTBEAT", x - 4, 230, { size: 84, bold: true, serif: true, color: GOLD_LIGHT });
  text("STEALTH", x - 2, 312, { size: 84, bold: true, serif: true, color: "#e9cf94" });
  text("The guards can hear your heart.", x, 376, { size: 22, serif: true, color: "#efe4cc" });

  // With a camera sending, a second button under PLAY offers the simulated pulse instead.
  if (sampleButton) sampleButton.hidden = !hasLivePulse || state.mode !== "title";
  if (hasLivePulse) text("Keep your face and chest in view of the camera.", x, 712, { size: 13, color: "#d6dfd5" });

  drawSignalBadge(x, 738);
  text("Entertainment and wellness only. Not a medical device. Camera video never leaves the SDK.", W - 40, H - 22,
    { size: 11, align: "right", color: "#8a978d" });
}

function drawCalibration() {
  const t = state.modeTime;
  // Breathing guide: 4 s in, 6 s out.
  const cyc = t % 10;
  const inhale = cyc < 4;
  const k = inhale ? cyc / 4 : 1 - (cyc - 4) / 6;
  const r = 60 + 70 * easeInOut(k);
  ctx.save();
  enterScreen();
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
  titleText("CALIBRATING YOUR BASELINE", W / 2, 90, 30);
  drawLaurel(W / 2, 104, 220);
  text("Sit still, face and chest in view of the camera. The first reading takes about 12 s.", W / 2, 124, { size: 15, align: "center", color: COLORS.dim });
  const secs = calibrationSeconds();
  bar(W / 2 - 250, 470, 500, 10, t / secs, COLORS.calm);
  const n = tracker.calibrationCount;
  text(`${Math.min(secs, Math.floor(t))} / ${secs} s   ·   ${n} readings`, W / 2, 505, { size: 14, align: "center" });
  const bpm = tracker.smoothed;
  text(bpm ? `${Math.round(bpm)} bpm` : "-- bpm", W / 2, 560, { size: 36, bold: true, align: "center", color: COLORS.player });
  drawSignalBadge(W / 2 - 110, 610);
  drawCameraCheck(W / 2 + 200, 196, 300, nowMsSafe());
  if (t > secs && n < minCalibrationReadings()) {
    const hint = signal.phoneHint ? `Camera says: ${signal.phoneHint}` : "Still waiting for steady readings. Check framing and light.";
    text(hint, W / 2, 650, { size: 14, align: "center", color: "#fbbf24" });
  }
  if (state.calibrationOk) text("Baseline locked. Starting...", W / 2, 680, { size: 16, align: "center", color: COLORS.calm });
  text("Esc: back", W / 2, 705, { size: 11, align: "center", color: "#475569" });
  ctx.restore();
}

function nowMsSafe() {
  return typeof performance !== "undefined" ? performance.now() : 0;
}

/** The camera's view of you, from what it already sends (status, framing hint, pulse confidence). */
function cameraCheck(nowMs = nowMsSafe()) {
  return fitCheck({
    sample: isSample(),
    alive: signal.phoneAlive(),
    hint: signal.phoneHint ?? "",
    status: signal.phoneStatus ?? "",
    pulseFresh: tracker.staleness(nowMs) < 4,
    confidence: tracker.lastConfidence,
  });
}

const FIT_COLORS = { ok: "#4ade80", bad: "#f43f5e", weak: "#fbbf24", unknown: "#64748b", sample: "#c084fc" };

/** Calibration: three lights (face, chest, light) and the camera's own words, right of the breathing guide. */
function drawCameraCheck(x, y, w, nowMs) {
  const check = cameraCheck(nowMs);
  panel(x, y, w, 196, 0.72);
  text(isSample() ? "CAMERA CHECK · SIMULATED" : replayInfo() ? "CAMERA CHECK · REPLAY" : "CAMERA CHECK", x + 18, y + 28, { size: 13, bold: true, color: GOLD_LIGHT });
  [["FACE", check.face], ["CHEST", check.chest], ["LIGHT", check.light]].forEach(([name, light], i) => {
    const ly = y + 62 + i * 34;
    const col = FIT_COLORS[light.state] ?? FIT_COLORS.unknown;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x + 30, ly - 5, 8, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.globalAlpha = light.state === "unknown" ? 0.55 : 1;
    ctx.shadowColor = col;
    ctx.shadowBlur = light.state === "ok" || light.state === "bad" ? 10 : 0;
    ctx.fill();
    ctx.restore();
    text(name, x + 50, ly, { size: 14, bold: true, color: COLORS.text });
    text(light.word, x + w - 18, ly, { size: 13, align: "right", color: col });
  });
  wrapText(check.message, x + 18, y + 160, w - 36, 2).forEach((line, i) =>
    text(line, x + 18, y + 160 + i * 17, { size: 12, color: check.face.state === "bad" || check.chest.state === "bad" || check.light.state === "bad" ? "#fbbf24" : COLORS.dim }));
}

/** Splits `str` into at most `maxLines` lines that fit `width` at 12 px. */
function wrapText(str, x, y, width, maxLines) {
  ctx.save();
  ctx.font = `${px(12)}px ${SANS}`;
  const lines = [];
  let line = "";
  for (const word of String(str).split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > width && line) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  ctx.restore();
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] += "…";
  }
  return lines;
}

const CHAPTER_FLAVOUR = [
  "A villa garden of colonnades, hedges and shade.",
  "Steam, mosaics and still water under watching eyes.",
  "Gold, torchlight and only one way out.",
];
const ROMAN = ["I", "II", "III", "IV", "V"];

/** Between levels: letterbox bars, a chapter title on the left and a framed map preview on the right. */
function drawIntro() {
  const t = state.modeTime;
  const inK = easeOut(clamp(t / 0.45, 0, 1));
  const outK = easeOut(clamp((4 - t) / 0.35, 0, 1));
  const k = Math.min(inK, outK);
  // darken the world and slide in cinema bars
  ctx.fillStyle = `rgba(4,8,7,${0.62 * k})`;
  ctx.fillRect(0, 0, W, H);
  const bar = 78 * k;
  ctx.fillStyle = "#020403";
  ctx.fillRect(0, 0, W, bar);
  ctx.fillRect(0, H - bar, W, bar);
  ctx.fillStyle = `rgba(217,184,122,${0.6 * k})`;
  ctx.fillRect(0, bar, W, 1);
  ctx.fillRect(0, H - bar - 1, W, 1);

  ctx.save();
  ctx.globalAlpha = k;
  const slide = (1 - inK) * 40;
  // left: chapter title
  const lx = 120 - slide;
  text(`CHAPTER ${ROMAN[state.levelIndex] ?? state.levelIndex + 1}`, lx, 250, { size: 15, bold: true, color: GOLD });
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.8)";
  ctx.shadowBlur = 14;
  text(level.name.replace(/^\d+ · /, ""), lx, 312, { size: 54, bold: true, serif: true, color: GOLD_LIGHT });
  ctx.restore();
  ctx.fillStyle = GOLD;
  ctx.fillRect(lx, 332, 260 * inK, 2);
  text(CHAPTER_FLAVOUR[state.levelIndex] ?? "", lx, 366, { size: 18, serif: true, color: "#e7dcc4" });
  const steps = ["Steal the core", "Survive the alarm", "Reach the exit"];
  steps.forEach((label, i) => {
    const y = 420 + i * 34;
    const appear = clamp((t - 0.35 - i * 0.12) / 0.3, 0, 1);
    ctx.save();
    ctx.globalAlpha = k * appear;
    ctx.fillStyle = i === 1 ? "rgba(120,20,36,0.9)" : "rgba(16,64,56,0.9)";
    ctx.beginPath();
    ctx.arc(lx + 12, y - 5, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 1;
    ctx.stroke();
    text(ROMAN[i], lx + 12, y - 1, { size: 11, bold: true, serif: true, align: "center", color: GOLD_LIGHT });
    text(label, lx + 36, y, { size: 17, color: GOLD_LIGHT });
    ctx.restore();
  });
  text(`Tip: ${level.tip}`, lx, 548, { size: 14, color: COLORS.calm, maxWidth: 520 });
  keyLineLeft([{ key: "ENTER" }, { text: "BEGIN" }], lx, 600);

  // right: framed map preview with the route markers
  const mw = 470;
  const mh = mw * WORLD_H / W;
  const mx = W - mw - 110 + slide;
  const my = H / 2 - mh / 2 - 10;
  panel(mx - 14, my - 14, mw + 28, mh + 28, 0.9);
  ctx.save();
  roundRect(mx, my, mw, mh, 4);
  ctx.clip();
  ctx.drawImage(terrain, mx, my, mw, mh);
  const sx = mw / W;
  const sy = mh / WORLD_H;
  const pulse = 0.5 + 0.5 * Math.sin(t * 5);
  for (const [pt, color, label] of [[level.start, COLORS.player, "YOU"], [level.core, COLORS.core, "CORE"], [level.exit, COLORS.exit, "EXIT"]]) {
    const px = mx + pt.x * sx;
    const py = my + pt.y * sy;
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 10 + 8 * pulse;
    ctx.beginPath();
    ctx.arc(px, py, 5 + 2 * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    text(label, px, py - 11, { size: 10, bold: true, align: "center", color });
  }
  ctx.restore();
  text("THE SITE", mx + mw / 2, my - 24, { size: 12, bold: true, serif: true, align: "center", color: GOLD });
  ctx.restore();
}

function easeOut(k) {
  return 1 - (1 - k) ** 3;
}

/** keyLine, but starting at x instead of centred. */
function keyLineLeft(parts, x, y) {
  ctx.save();
  ctx.font = `bold ${px(12)}px ${SANS}`;
  const widths = parts.map((p) => (p.key ? keyCapWidth(p.key) : ctx.measureText(p.text).width));
  ctx.restore();
  keyLine(parts, x + (widths.reduce((a, b) => a + b, 0) + 8 * (parts.length - 1)) / 2, y);
}

/** The "SPOTTED" banner: a crimson band with gold edge lines and a big serif title. */
function drawBanner(title, sub, color) {
  const top = H / 2 - 80;
  const bottom = H / 2 + 80;
  ctx.save();
  enterScreen();
  const band = ctx.createLinearGradient(0, top, 0, bottom);
  band.addColorStop(0, "rgba(150,26,44,0.94)");
  band.addColorStop(1, "rgba(92,12,28,0.94)");
  ctx.fillStyle = band;
  ctx.fillRect(0, top, W, bottom - top);
  const edge = ctx.createLinearGradient(0, 0, W, 0);
  edge.addColorStop(0, "rgba(217,184,122,0)");
  edge.addColorStop(0.5, GOLD);
  edge.addColorStop(1, "rgba(217,184,122,0)");
  ctx.fillStyle = edge;
  ctx.fillRect(0, top, W, 2);
  ctx.fillRect(0, bottom - 2, W, 2);
  titleText(title, W / 2, H / 2 - 2, 60, color, 18);
  text(sub, W / 2, H / 2 + 42, { size: 16, align: "center", color: COLORS.text });
  ctx.restore();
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
  glow.addColorStop(0, `rgba(218,237,181,${0.35 * cardDeal(state.tarotFocus).reveal})`);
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
  roundRect(W / 2 - 200, 92, 400, 32, 7);
  ctx.fill();
  const tally = easeOut(clamp(state.modeTime / 0.9, 0, 1));
  text(`CALM ${Math.round(cur.score * tally)}   ·   SPOTTED ${cur.caught}×   ·   INTEL ${cur.intel}/${cur.intelTotal}   ·   ${Math.round(cur.time * tally)} s`,
    W / 2, 112, { size: 12, align: "center", color: "#fff0d4" });
  drawRankStamp(rankLetter(cur.score), W / 2 + 268, 92, 34, 0.95);
  state.tarotOffer.forEach((card, index) => {
    const focused = index === state.tarotFocus;
    const { rise, reveal } = cardDeal(index);
    if (rise <= 0) return;
    if (state.cardsDealt && !state.cardsDealt[index]) {
      state.cardsDealt[index] = true;
      sound.cardDeal();
    }
    const x = cardsCenter + (index - 1) * 262;
    const height = focused ? 490 : 445;
    const bob = Math.sin(state.modeTime * 1.8 + index * 1.3) * 4 * reveal;
    const y = (focused ? 135 : 182) + (1 - rise) * 640 + bob;
    // Flip: the back narrows to an edge, then the face widens out of it.
    const squeeze = Math.max(0.02, Math.abs(Math.cos(reveal * Math.PI)));
    const tilt = (1 - rise) * (index - 1) * 0.35;
    ctx.save();
    ctx.translate(x, y + height / 2);
    ctx.rotate(tilt);
    ctx.scale(squeeze, 1);
    ctx.translate(-x, -(y + height / 2));
    if (reveal < 0.5) drawTarotBack(x, y, focused ? 122 : 111, height);
    else drawTarotCard(card, index, x, y, focused);
    ctx.restore();
    if (reveal >= 0.5 && !state.cardsRevealed?.[index]) {
      if (state.cardsRevealed) state.cardsRevealed[index] = true;
      sound.cardFlip();
      fx.burst(x, y + height / 2, "#fff0b8", 36, { speed: 260, gravity: 120, size: 2.8, life: 1.1 });
      fx.ring(x, y + height / 2, "#f6e8a6", { radius: 200, life: 0.6, width: 4 });
    }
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

/** How far card `index` has flown in (rise) and turned face up (reveal), both 0..1. */
function cardDeal(index) {
  const t = state.modeTime - 0.15 - index * CARD_DEAL;
  const lift = clamp(t / 0.55, 0, 1);
  const back = 1.70158; // ease-out-back: overshoots a little, then settles
  const rise = lift === 0 ? 0 : 1 + (back + 1) * (lift - 1) ** 3 + back * (lift - 1) ** 2;
  return { rise, reveal: clamp((t - 0.45) / 0.35, 0, 1) };
}

/** Gold motes drifting up around the focused card once the deal has finished. */
function updateCardSparkle(dt) {
  if (!state.tarotOffer.length || cardDeal(state.tarotFocus).reveal < 1) return;
  const x = W / 2 + 15 + (state.tarotFocus - 1) * 262;
  if (Math.random() < dt * 18) fx.mote(x + (Math.random() - 0.5) * 260, 140 + Math.random() * 480, "#f6e8a6");
}

/** The face-down side of a tarot card: deep green, gold border, a sun mark. */
function drawTarotBack(x, y, half, height) {
  ctx.save();
  const body = ctx.createLinearGradient(x - half, y, x + half, y + height);
  body.addColorStop(0, "#2d5a4d");
  body.addColorStop(0.5, "#173a32");
  body.addColorStop(1, "#24493f");
  ctx.shadowColor = "#0d201b";
  ctx.shadowBlur = 16;
  ctx.fillStyle = body;
  tarotFrame(x, y, half, height);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = "#d9b87a";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.strokeStyle = "rgba(217,184,122,0.55)";
  ctx.lineWidth = 1;
  tarotFrame(x, y + 14, half - 14, height - 28);
  ctx.stroke();
  const cy = y + height / 2;
  ctx.strokeStyle = "#e9cf94";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x, cy, 34, 0, Math.PI * 2);
  ctx.stroke();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * 42, cy + Math.sin(a) * 42);
    ctx.lineTo(x + Math.cos(a) * (i % 2 ? 54 : 64), cy + Math.sin(a) * (i % 2 ? 54 : 64));
    ctx.stroke();
  }
  ctx.fillStyle = "#e9cf94";
  ctx.beginPath();
  ctx.arc(x, cy, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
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
  ctx.fillStyle = "rgba(4,8,7,0.9)";
  ctx.fillRect(-20, -100, W + 40, H + 200);
  const score = totalScore();
  ctx.save();
  enterScreen();
  titleText("YOU GOT OUT", W / 2, 62, 44);
  drawLaurel(W / 2, 80, 300);
  text(`Overall calm ${score}  ·  ${calmRank(score)}`, W / 2, 110, { size: 20, serif: true, align: "center", color: COLORS.calm });
  drawRankStamp(rankLetter(score), W / 2 + 300, 70, 38, 0.6);
  const cardW = 330;
  const gap = 26;
  const startX = W / 2 - (cardW * 3 + gap * 2) / 2;
  state.levelStats.slice(0, 3).forEach((st, i) => {
    const x = startX + i * (cardW + gap);
    const y = 136;
    const appear = easeOut(clamp((state.modeTime - 0.2 - i * 0.15) / 0.35, 0, 1));
    ctx.save();
    ctx.globalAlpha *= appear;
    ctx.translate(0, (1 - appear) * 20);
    panel(x, y, cardW, 96, 0.88);
    text(`${ROMAN[st.index ?? i]} · ${st.name.replace(/^\d+ · /, "")}`, x + 18, y + 28, { size: 16, bold: true, serif: true, color: GOLD_LIGHT });
    text(`calm ${st.score}   spotted ${st.caught}×   intel ${st.intel}/${st.intelTotal}   ${st.time.toFixed(0)} s`, x + 18, y + 56, { size: 12, color: "#d8cdb4" });
    const letter = rankLetter(st.score);
    text(letter, x + cardW - 26, y + 66, { size: 44, bold: true, serif: true, align: "right", color: RANK_COLORS[letter] });
    ctx.restore();
  });
  const runNote = state.run.practice ? `practice · ${state.practiceWarnings} warnings · not scored`
    : state.run.startLevel ? "started from a chapter · best not recorded" : `best ever ${loadBest()}`;
  text(`${difficulty().label} · baseline ${tracker.calibratedBaseline ? Math.round(tracker.calibratedBaseline) : "--"} bpm at calibration, ${tracker.baseline ? Math.round(tracker.baseline) : "--"} at the end   ·   ${runNote}`, W / 2, 262, { size: 12, align: "center", color: COLORS.dim });
  panel(80, 278, W - 160, 400, 0.6);
  const chart = drawRunChart(ctx, {
    x: 100,
    y: 290,
    w: 720,
    h: 376,
    history: tracker.history.filter((h) => h.tMs >= state.runStartMs - 500 && h.tMs <= state.runEndMs + 500),
    baseline: tracker.calibratedBaseline,
    startMs: state.runStartMs,
    endMs: state.runEndMs,
    events: chartEvents(),
  });
  state.chartMarks = chart?.marks ?? [];
  state.chartArea = { x: 100, y: 290, w: 720, h: 376 };
  drawGuardReport(836, 290, W - 80 - 836 - 12, 376);
  const pulseSource = isSample() ? "simulated sample pulse" : replayInfo() ? replayLabel() : "live camera pulse";
  text(`Your run · ${pulseSource}, smoothed over time.`, W / 2, 706, { size: 13, align: "center", color: COLORS.dim });
  keyLine([{ key: "ENTER" }, { text: "PLAY AGAIN" }, { text: "   " }, { key: "L" }, { text: "SAVE RUN REPORT" },
    { text: "   " }, { key: "C" }, { text: "SAVE MEMORY CARD" }], W / 2, 744);
  if (state.chartHover) drawChartTooltip(state.chartHover);
  ctx.restore();
}

const EVENT_NAMES = {
  ALARM: "alarm", caught: "caught", escaped: "escaped", help: "a guard called for help", scare: "a hidden guard jumped out",
  stun: "guard stunned", douse: "brazier doused", pebble: "pebble thrown",
};

/** What a grouped chart label stands for: each event and its time, under the label. */
function drawChartTooltip(mark) {
  const lines = mark.events.slice(0, 8).map((e) => {
    const name = /^L\d$/.test(e.label) ? `chapter ${e.label.slice(1)} starts` : EVENT_NAMES[e.label] ?? e.label;
    return `${((e.tMs - state.runStartMs) / 1000).toFixed(1)} s  ${name}`;
  });
  if (mark.events.length > 8) lines.push(`+${mark.events.length - 8} more`);
  const w = 240;
  const h = 14 + lines.length * 18;
  const x = clamp(mark.x - w / 2, 104, 100 + 720 - w - 4);
  const y = mark.bottom + 6;
  ctx.save();
  ctx.fillStyle = "rgba(5,9,8,0.94)";
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 1;
  ctx.fillRect(x, y, w, h);
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  ctx.restore();
  lines.forEach((line, i) => text(line, x + 10, y + 20 + i * 18, { size: 12, color: GOLD_LIGHT, maxWidth: w - 20 }));
}

/** Chart markers: guard hearings and practice warnings are in the guard report beside it, so a
 * long practice run does not bury the chart's top edge in labels. */
function chartEvents() {
  return state.events.filter((e) => e.label !== "heard" && e.label !== "warned");
}

/**
 * Results screen: every moment a guard heard or saw you, with your pulse at the time, the ring
 * size and how far away the guard was. The full list is in the saved run report.
 */
function drawGuardReport(x, y, w, h) {
  const entries = runReport().guardReport;
  ctx.save();
  ctx.fillStyle = "rgba(13,20,36,0.9)";
  ctx.fillRect(x, y, w, h);
  ctx.restore();
  text("GUARD REPORT", x + 14, y + 24, { size: 13, bold: true, color: GOLD_LIGHT });
  if (isSample() || replayInfo()) {
    text(isSample() ? "simulated pulse" : replayInfo().synthetic ? "synthetic replay" : "replayed session", x + w - 14, y + 24,
      { size: 11, align: "right", color: isSample() ? COLORS.camera : COLORS.core });
  }
  text(guardSummaryText(entries), x + 14, y + 44, { size: 11, color: COLORS.dim, maxWidth: w - 28 });
  if (!entries.length) {
    text("No guard heard or saw you. A clean run.", x + 14, y + 76, { size: 13, color: COLORS.calm, maxWidth: w - 28 });
    return;
  }
  const rows = 5;
  entries.slice(0, rows).forEach((g, i) => {
    const ry = y + 76 + i * 56;
    const col = g.what === "heard you speak" ? COLORS.voice : g.what === "heard your heartbeat" ? COLORS.player : COLORS.guard;
    const { when, who, numbers, tag } = guardLineParts(g);
    text(when, x + 14, ry, { size: 11, color: COLORS.dim, maxWidth: w - 28 });
    // A word tag as well as the colour, so the kinds stay apart without telling red from yellow.
    const tagW = drawTag(tag, x + 14, ry + 16, col);
    text(who.replace(/^practice: /, ""), x + 14 + tagW + 6, ry + 16, { size: 13, bold: true, color: col, maxWidth: w - 34 - tagW });
    text(numbers, x + 14, ry + (settings.largeText ? 35 : 33), { size: 11, color: "#d8cdb4", maxWidth: w - 28 });
  });
  if (entries.length > rows) text(`+${entries.length - rows} more in the run report (L)`, x + 14, y + h - 10, { size: 11, color: COLORS.dim });
}

/** A small outlined word tag (HEART, VOICE, SEEN…) whose text sits on `baseline`. Returns its width. */
function drawTag(label, x, baseline, color) {
  ctx.save();
  const size = px(10);
  ctx.font = `bold ${size}px ${SANS}`;
  const w = Math.ceil(ctx.measureText(label).width) + 10;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  roundRect(x + 0.5, baseline - Math.round(size * 0.8) - 3.5, w, Math.round(size * 0.8) + 7, 3);
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.textAlign = "left";
  ctx.fillText(label, x + 5.5, baseline);
  ctx.restore();
  return w + 1;
}

/** C on the results screen (or the button): the run as one PNG picture, made here and downloaded. */
function memoryCardCanvas() {
  const card = document.createElement("canvas");
  card.width = CARD_W;
  card.height = CARD_H;
  const cctx = card.getContext?.("2d");
  if (!cctx) return null;
  const score = totalScore();
  const note = state.run.practice ? "practice run, not scored" : state.run.startLevel ? "started from a chapter" : "";
  drawMemoryCard(cctx, {
    score,
    rank: rankLetter(score),
    rankName: calmRank(score),
    difficulty: difficulty().label,
    note,
    date: new Date().toISOString().slice(0, 10),
    report: runReport(),
    levels: state.levelStats,
    chart: {
      history: tracker.history.filter((h) => h.tMs >= state.runStartMs - 500 && h.tMs <= state.runEndMs + 500),
      baseline: tracker.calibratedBaseline,
      startMs: state.runStartMs,
      endMs: state.runEndMs,
      events: chartEvents(),
    },
  });
  return card;
}

function downloadMemoryCard() {
  const card = memoryCardCanvas();
  if (!card?.toBlob) return false;
  card.toBlob((blob) => {
    if (!blob) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `heartbeat-card-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.png`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }, "image/png");
  showSaveStatus("Memory card saved (PNG)");
  return true;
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
  get replay() {
    return replayInfo();
  },
  useReplay,
  startReplay,
  telemetry,
  get objectiveStep() {
    return objectiveStep();
  },
  tutorial,
  headStill,
  get bodyControls() {
    return bodyControls();
  },
  get hint() {
    return contextHint();
  },
  report: runReport,
  press: onKey,
  release: onKeyUp,
  blink: (m) => onBlinkSignal(m, signal),
  blinkGesture,
  talk: (m) => onTalkSignal(m, signal),
  talkGesture,
  cameraCheck,
  memoryCardCanvas,
  downloadMemoryCard,
  loadLevel,
  get settings() {
    return settings;
  },
  updateSettings,
  openMenu,
  closeMenu,
  startChapter,
  get difficulty() {
    return difficulty();
  },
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
