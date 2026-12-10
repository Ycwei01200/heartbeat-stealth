// Heartbeat Stealth: main loop, game states, drawing.
//
// How the heart rate drives the game (all relative to YOUR calibrated baseline):
//  - stress 0..1 = (smoothed pulse - baseline) / 25 bpm
//  - guard flashlight cones get longer as stress rises
//  - you make a "heartbeat noise" ring; guards inside it come to investigate
//  - you get spotted faster when stressed
//  - stay calm (stress < 0.15) and you go "ghost": harder to see
//  - picking up the data core trips a loud alarm (the jump-scare) to test your nerve

import { Level, TILE } from "./level.js";
import { Guard } from "./guard.js";
import { PulseTracker, LiveSignal, MockSignal, clamp } from "./signals.js";
import { Sound } from "./audio.js";
import { drawRunChart } from "./chart.js";

const W = 1280;
const HUD_H = 96; // info strip above the map
const FOOT_H = 28; // controls line below the map
const WORLD_H = 720;
const H = HUD_H + WORLD_H + FOOT_H;
const CALIBRATION_SECONDS = 20;
const PLAYER_R = 11;
const COLORS = {
  bg: "#070a12",
  floor: "#0d1424",
  floorLine: "#131c30",
  wall: "#1e2a44",
  wallTop: "#2c3c5e",
  shadow: "#05070d",
  player: "#ff5d73",
  calm: "#5eead4",
  guard: "#fbbf24",
  alert: "#f43f5e",
  core: "#38bdf8",
  exit: "#4ade80",
  text: "#e2e8f0",
  dim: "#7c8aa5",
};

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const darkness = document.createElement("canvas");
darkness.width = W;
darkness.height = WORLD_H;
const dctx = darkness.getContext("2d");

const level = new Level();
const sound = new Sound();
const tracker = new PulseTracker();
const keys = new Set();

// The game starts on the live SDK signal. "M" on the title screen switches to the
// keyboard mock (for development only; the HUD then shows MOCK in large letters).
const live = new LiveSignal(tracker);
let mock = null;
let signal = live;

const state = {
  mode: "title", // title | calibrate | play | caught | win
  modeTime: 0,
  player: { x: level.start.x, y: level.start.y, vx: 0, vy: 0 },
  checkpoint: { ...level.start },
  hasCore: false,
  guards: level.guardDefs.map((d) => new Guard(level, d)),
  detection: 0,
  timesCaught: 0,
  runStartMs: 0,
  runEndMs: 0,
  events: [], // { tMs, label }
  stressSum: 0,
  stressSamples: 0,
  ghostSeconds: 0,
  lockdown: 0,
  shake: 0,
  flash: 0,
  noiseRing: 0,
  footstepPhase: 0,
  heartPhase: 0,
  calibrationOk: false,
  runId: 0, // bumped on every fresh run so delayed callbacks from an old run do nothing
};

addEventListener("keydown", (e) => {
  sound.unlock();
  keys.add(e.key.toLowerCase());
  onKey(e.key.toLowerCase());
  if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(e.key.toLowerCase())) e.preventDefault();
});
addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));

function onKey(k) {
  if (k === "n") sound.toggleMute();
  if (state.mode === "title") {
    if (k === "m") {
      if (!mock) mock = new MockSignal(tracker);
      signal = signal === live ? mock : live;
      live.active = signal === live;
      tracker.reset();
    }
    if (k === "enter" || k === " ") setMode("calibrate");
  } else if (state.mode === "calibrate" && k === "escape") {
    tracker.calibrationSamples = null;
    setMode("title");
  } else if (state.mode === "calibrate" && k === "enter" && state.calibrationOk) {
    tracker.endCalibration();
    startRun();
  } else if (state.mode === "win" && (k === "enter" || k === "r")) {
    tracker.reset();
    resetWorld(true);
    setMode("title");
  } else if (state.mode === "play" && k === "escape") {
    setMode("title");
    resetWorld(true);
  }
}

function setMode(mode) {
  state.mode = mode;
  state.modeTime = 0;
  if (mode === "calibrate") {
    tracker.baseline = null;
    tracker.beginCalibration();
  }
}

function startRun() {
  resetWorld(true);
  state.runStartMs = performance.now();
  state.events = [];
  tracker.history = tracker.history.filter((h) => h.tMs >= state.runStartMs - 1000);
  setMode("play");
}

function resetWorld(full) {
  const p = state.player;
  const at = full ? level.start : state.checkpoint;
  p.x = at.x;
  p.y = at.y;
  state.detection = 0;
  if (full) state.lockdown = 0;
  state.guards.forEach((g) => g.reset());
  if (full) {
    state.runId += 1;
    state.hasCore = false;
    state.checkpoint = { ...level.start };
    state.timesCaught = 0;
    state.stressSum = 0;
    state.stressSamples = 0;
    state.ghostSeconds = 0;
  }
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
  state.modeTime += dt;
  state.shake = Math.max(0, state.shake - dt * 3);
  state.flash = Math.max(0, state.flash - dt * 1.2);

  const bpm = tracker.smoothed;
  if (bpm) {
    state.heartPhase += (bpm / 60) * dt;
    if (state.mode !== "title") sound.heartbeat(bpm, tracker.stress);
  }

  if (state.mode === "calibrate") {
    const enough = tracker.calibrationCount >= 6;
    state.calibrationOk = state.modeTime >= CALIBRATION_SECONDS && enough;
    if (state.calibrationOk && state.modeTime >= CALIBRATION_SECONDS + 1.5) {
      tracker.endCalibration();
      startRun();
    }
    return;
  }

  if (state.mode === "caught") {
    if (state.modeTime > 1.6) {
      resetWorld(false);
      state.mode = "play";
    }
    return;
  }

  if (state.mode !== "play") return;

  const signalLost = tracker.staleness(nowMs) > 8;
  const stress = gameStress(nowMs);
  state.stressSum += stress * dt;
  state.stressSamples += dt;
  const ghost = stress < 0.15 && !signalLost;
  if (ghost) state.ghostSeconds += dt;
  state.lockdown = Math.max(0, state.lockdown - dt);

  // Player movement. Shift = sneak (slower, quieter).
  const p = state.player;
  let ix = 0;
  let iy = 0;
  if (keys.has("a") || keys.has("arrowleft")) ix -= 1;
  if (keys.has("d") || keys.has("arrowright")) ix += 1;
  if (keys.has("w") || keys.has("arrowup")) iy -= 1;
  if (keys.has("s") || keys.has("arrowdown")) iy += 1;
  const sneaking = keys.has("shift");
  const len = Math.hypot(ix, iy) || 1;
  const speed = sneaking ? 85 : 150;
  const moving = ix !== 0 || iy !== 0;
  moveWithCollision(p, (ix / len) * speed * dt, (iy / len) * speed * dt);

  // Heartbeat noise: the ring around you, bigger when your pulse is up. Pulses with each beat.
  const beat = Math.pow(Math.max(0, Math.sin(state.heartPhase * Math.PI * 2)), 8);
  const baseNoise = 26 + 150 * stress;
  state.noiseRing = baseNoise * (moving ? (sneaking ? 0.7 : 1) : 0.55) * (0.85 + 0.3 * beat);

  for (const g of state.guards) {
    g.speedBoost = state.lockdown > 0 ? 1.45 : 1;
    g.update(dt);
    const d = Math.hypot(g.x - p.x, g.y - p.y);
    if (d < state.noiseRing && g.state === "patrol") {
      if (g.hear({ x: p.x, y: p.y })) {
        sound.suspicious();
        addEvent("heard");
      }
    }
  }

  // Detection: how many guards see you and how clearly.
  let seen = 0;
  const inShadow = level.isShadowAt(p.x, p.y);
  for (const g of state.guards) {
    const s = g.sees(p.x, p.y, stress);
    if (s > 0) {
      seen = Math.max(seen, s);
      if (g.state === "patrol") g.hear({ x: p.x, y: p.y });
    }
  }
  if (seen > 0) {
    let rate = 0.9 * seen * (1 + 1.6 * stress);
    if (ghost) rate *= 0.45;
    if (inShadow) rate *= 0.5;
    if (state.lockdown > 0) rate *= 1.3;
    state.detection += rate * dt;
  } else {
    state.detection = Math.max(0, state.detection - dt * 0.35);
  }

  if (state.detection >= 1) {
    state.timesCaught += 1;
    addEvent("caught");
    sound.caught();
    state.shake = 1;
    setMode("caught");
    return;
  }

  // Objective: grab the core (trips the alarm), then reach the exit.
  if (!state.hasCore && Math.hypot(p.x - level.core.x, p.y - level.core.y) < 22) {
    state.hasCore = true;
    state.checkpoint = { x: level.core.x, y: level.core.y };
    sound.pickup();
    const runId = state.runId;
    setTimeout(() => {
      if (state.runId !== runId || !state.hasCore || (state.mode !== "play" && state.mode !== "caught")) return;
      sound.alarm(3);
      state.flash = 1;
      state.shake = 1.2;
      state.lockdown = 10;
      addEvent("ALARM");
      if (signal === mock) mock.startle();
    }, 350);
  }
  if (state.hasCore && Math.hypot(p.x - level.exit.x, p.y - level.exit.y) < 24) {
    state.runEndMs = performance.now();
    addEvent("escaped");
    sound.win();
    setMode("win");
  }
}

/**
 * Stress as the game uses it. If no reading arrived for 8 s (face covered, out of frame),
 * treat the player as tense instead of freezing the last value, so hiding from the camera never helps.
 */
function gameStress(nowMs = performance.now()) {
  return tracker.staleness(nowMs) > 8 ? Math.max(0.5, tracker.stress) : tracker.stress;
}

function moveWithCollision(p, dx, dy) {
  const blocked = (x, y) =>
    level.isWallAt(x - PLAYER_R, y - PLAYER_R) ||
    level.isWallAt(x + PLAYER_R, y - PLAYER_R) ||
    level.isWallAt(x - PLAYER_R, y + PLAYER_R) ||
    level.isWallAt(x + PLAYER_R, y + PLAYER_R);
  if (!blocked(p.x + dx, p.y)) p.x += dx;
  if (!blocked(p.x, p.y + dy)) p.y += dy;
}

// ---------------------------------------------------------------- scoring

function calmScore() {
  const avgStress = state.stressSamples ? state.stressSum / state.stressSamples : 0;
  const ghostShare = state.stressSamples ? state.ghostSeconds / state.stressSamples : 0;
  const score = 90 - avgStress * 60 - state.timesCaught * 8 + ghostShare * 10;
  return Math.round(clamp(score, 0, 100));
}

function calmRank(score) {
  if (score >= 90) return "Ghost";
  if (score >= 75) return "Shadow";
  if (score >= 55) return "Footsteps";
  if (score >= 35) return "Pounding";
  return "Drumline";
}

// ---------------------------------------------------------------- drawing

function draw(nowMs) {
  ctx.save();
  if (state.shake > 0) ctx.translate((Math.random() - 0.5) * 14 * state.shake, (Math.random() - 0.5) * 14 * state.shake);
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(-20, -20, W + 40, H + 40);
  ctx.translate(0, HUD_H);

  drawMap(nowMs);
  if (state.mode === "play" || state.mode === "caught" || state.mode === "win") {
    drawObjectives(nowMs);
    drawGuardsAndLight(nowMs);
    drawPlayer(nowMs);
  } else {
    drawGuardsAndLight(nowMs, true);
  }
  ctx.restore();

  if (state.flash > 0) {
    ctx.fillStyle = `rgba(244,63,94,${0.45 * state.flash})`;
    ctx.fillRect(0, 0, W, H);
  }
  if (state.lockdown > 0 && state.mode === "play") {
    const a = 0.12 + 0.1 * Math.sin(nowMs / 120);
    ctx.fillStyle = `rgba(244,63,94,${a})`;
    ctx.fillRect(0, 0, W, H);
  }
  drawVignette();

  if (state.mode === "title") centered(() => drawTitle(nowMs));
  else if (state.mode === "calibrate") centered(() => drawCalibration(nowMs));
  else drawHud(nowMs);
  if (state.mode === "caught") drawBanner("SPOTTED", "Back to the last checkpoint. Breathe.", COLORS.alert);
  if (state.mode === "win") centered(drawWin);
}

function drawMap() {
  for (let y = 0; y < level.rows; y++) {
    for (let x = 0; x < level.cols; x++) {
      const c = level.grid[y][x];
      const px = x * TILE;
      const py = y * TILE;
      if (c === "#") {
        ctx.fillStyle = COLORS.wall;
        ctx.fillRect(px, py, TILE, TILE);
        if (!level.isWallTile(x, y + 1)) {
          ctx.fillStyle = COLORS.wallTop;
          ctx.fillRect(px, py + TILE - 6, TILE, 6);
        }
      } else {
        ctx.fillStyle = c === "~" ? COLORS.shadow : COLORS.floor;
        ctx.fillRect(px, py, TILE, TILE);
        ctx.strokeStyle = COLORS.floorLine;
        ctx.lineWidth = 1;
        ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);
      }
    }
  }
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
    ctx.beginPath();
    ctx.moveTo(0, -12);
    ctx.lineTo(10, 0);
    ctx.lineTo(0, 12);
    ctx.lineTo(-10, 0);
    ctx.closePath();
    ctx.fill();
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

/** Darkness overlay with the guards' flashlight cones and the player's glow cut out of it. */
function drawGuardsAndLight(nowMs, idle = false) {
  const stress = idle ? 0 : gameStress();
  dctx.globalCompositeOperation = "source-over";
  dctx.clearRect(0, 0, W, WORLD_H);
  dctx.fillStyle = "rgba(2,4,10,0.72)";
  dctx.fillRect(0, 0, W, WORLD_H);
  dctx.globalCompositeOperation = "destination-out";

  const cones = state.guards.map((g) => conePolygon(g, stress));
  for (const [i, g] of state.guards.entries()) {
    const r = g.range(stress);
    const grad = dctx.createRadialGradient(g.x, g.y, 4, g.x, g.y, r);
    grad.addColorStop(0, "rgba(0,0,0,1)");
    grad.addColorStop(1, "rgba(0,0,0,0.15)");
    dctx.fillStyle = grad;
    fillPoly(dctx, cones[i]);
  }
  if (!idle) {
    const p = state.player;
    const glow = dctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 90);
    glow.addColorStop(0, "rgba(0,0,0,0.9)");
    glow.addColorStop(1, "rgba(0,0,0,0)");
    dctx.fillStyle = glow;
    dctx.fillRect(p.x - 90, p.y - 90, 180, 180);
    for (const o of [level.exit, state.hasCore ? null : level.core]) {
      if (!o) continue;
      const og = dctx.createRadialGradient(o.x, o.y, 0, o.x, o.y, 60);
      og.addColorStop(0, "rgba(0,0,0,0.8)");
      og.addColorStop(1, "rgba(0,0,0,0)");
      dctx.fillStyle = og;
      dctx.fillRect(o.x - 60, o.y - 60, 120, 120);
    }
  }
  ctx.drawImage(darkness, 0, 0);

  // Cone tint and guard bodies on top of the darkness.
  for (const [i, g] of state.guards.entries()) {
    const alertish = g.state === "investigate";
    ctx.fillStyle = alertish ? "rgba(244,63,94,0.16)" : "rgba(251,191,36,0.11)";
    fillPoly(ctx, cones[i]);
    ctx.save();
    ctx.translate(g.x, g.y);
    ctx.rotate(g.angle);
    ctx.shadowColor = alertish ? COLORS.alert : COLORS.guard;
    ctx.shadowBlur = 16;
    ctx.fillStyle = alertish ? COLORS.alert : COLORS.guard;
    ctx.beginPath();
    ctx.moveTo(14, 0);
    ctx.lineTo(-9, -10);
    ctx.lineTo(-5, 0);
    ctx.lineTo(-9, 10);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    if (g.alertFlash > 0) {
      ctx.fillStyle = `rgba(244,63,94,${g.alertFlash})`;
      ctx.font = "bold 22px ui-monospace, Consolas, monospace";
      ctx.textAlign = "center";
      ctx.fillText("?", g.x, g.y - 20);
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
  c.beginPath();
  c.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
  c.closePath();
  c.fill();
}

function drawPlayer() {
  const p = state.player;
  const stress = gameStress();
  const beat = Math.pow(Math.max(0, Math.sin(state.heartPhase * Math.PI * 2)), 8);
  const ghost = stress < 0.15 && tracker.staleness(performance.now()) <= 8;

  // noise ring
  ctx.strokeStyle = `rgba(255,93,115,${0.15 + 0.35 * stress})`;
  ctx.lineWidth = 2;
  ctx.setLineDash([4, 6]);
  ctx.beginPath();
  ctx.arc(p.x, p.y, state.noiseRing, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  const col = ghost ? COLORS.calm : COLORS.player;
  ctx.save();
  ctx.globalAlpha = ghost ? 0.55 : 1;
  ctx.shadowColor = col;
  ctx.shadowBlur = 18 + 20 * beat;
  ctx.fillStyle = col;
  drawHeart(p.x, p.y, PLAYER_R * (1 + 0.25 * beat));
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
  ctx.fillStyle = "rgba(7,10,18,0.82)";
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

function text(str, x, y, { size = 14, color = COLORS.text, align = "left", bold = false } = {}) {
  ctx.font = `${bold ? "bold " : ""}${size}px ui-monospace, "Cascadia Mono", Consolas, monospace`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(str, x, y);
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
  const lo = (tracker.baseline ?? 70) - 20;
  const hi = (tracker.baseline ?? 70) + 35;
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
  for (const s of pts) {
    const px = x + w - ((nowMs - s.tMs) / span) * w;
    ctx.fillRect(px - 1.5, toY(s.raw) - 1.5, 3, 3);
  }
  ctx.restore();
}

function drawSignalBadge(x, y) {
  const isMock = signal !== live;
  const alive = signal.phoneAlive();
  const label = isMock ? "MOCK SIGNAL (dev only)" : alive ? "LIVE · Presage SmartSpectra" : "WAITING FOR PHONE";
  const col = isMock ? "#f97316" : alive ? COLORS.exit : COLORS.dim;
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.arc(x + 6, y - 4, 5, 0, Math.PI * 2);
  ctx.fill();
  text(label, x + 18, y, { size: 12, color: col, bold: true });
}

function drawHud(nowMs) {
  const bpm = tracker.smoothed;
  ctx.fillStyle = "rgba(7,10,18,0.96)";
  ctx.fillRect(0, 0, W, HUD_H);
  ctx.fillRect(0, H - FOOT_H, W, FOOT_H);
  ctx.fillStyle = "rgba(124,138,165,0.25)";
  ctx.fillRect(0, HUD_H - 1, W, 1);

  // Left: the live signal.
  drawSignalBadge(20, 26);
  text(bpm ? `${Math.round(bpm)}` : "--", 20, 78, { size: 46, bold: true, color: COLORS.player });
  text("bpm", bpm && bpm >= 100 ? 108 : 82, 78, { size: 14, color: COLORS.dim });
  const d = tracker.delta;
  text(`baseline ${tracker.baseline ? Math.round(tracker.baseline) : "--"}`, 150, 50, { size: 13, color: COLORS.calm });
  text(`delta ${d >= 0 ? "+" : ""}${d.toFixed(0)} bpm`, 150, 69, { size: 13, color: d > 8 ? COLORS.alert : COLORS.text });
  const conf = tracker.lastConfidence;
  text(`SDK confidence ${conf == null ? "n/a" : conf.toFixed(2)}`, 150, 87, { size: 11, color: COLORS.dim });
  drawPulseStrip(300, 14, 240, 68, nowMs);
  text("last 30 s", 544, 26, { size: 10, color: COLORS.dim });

  const stale = tracker.staleness(nowMs);
  // Right: nerves, detection, objective.
  const stress = gameStress();
  const ghost = stress < 0.15 && stale <= 8;
  const rx = W - 420;
  text("NERVES", rx, 26, { size: 12, color: COLORS.dim, bold: true });
  text(ghost ? "GHOST · calm" : stress > 0.6 ? "PANIC" : stress > 0.3 ? "TENSE" : "steady", W - 20, 26, {
    size: 12,
    align: "right",
    bold: true,
    color: ghost ? COLORS.calm : stress > 0.6 ? COLORS.alert : COLORS.text,
  });
  bar(rx, 33, 400, 9, stress, ghost ? COLORS.calm : COLORS.player);
  text("DETECTION", rx, 62, { size: 12, color: COLORS.dim, bold: true });
  bar(rx, 69, 400, 9, clamp(state.detection, 0, 1), COLORS.alert);
  text(state.hasCore ? "reach the EXIT" : "steal the data core", W - 20, 62, { size: 12, align: "right" });

  // Centre: the most urgent message.
  let msg = "";
  let col = COLORS.dim;
  if (state.lockdown > 0) {
    msg = `LOCKDOWN ${state.lockdown.toFixed(1)}s · guards faster`;
    col = COLORS.alert;
  } else if (signal === live && stale > 8 && state.mode === "play") {
    msg = signal.phoneHint ? `Phone: ${signal.phoneHint}` : "No pulse: keep face and chest in frame";
    col = "#fbbf24";
  } else if (ghost) {
    msg = "calm · you fade into the dark";
    col = COLORS.calm;
  }
  if (msg) text(msg, 705, 56, { size: msg.length > 34 ? 11 : 14, color: col, align: "center", bold: true });

  text("WASD move · Shift sneak · stay calm to stay unseen · N mute · Esc quit", W / 2, H - 9, {
    size: 12,
    color: COLORS.dim,
    align: "center",
  });
  if (signal === mock) text("MOCK: ] raise pulse · [ lower · \ reset", 14, H - 9, { size: 12, color: "#f97316" });
}

function bar(x, y, w, h, v, color) {
  ctx.fillStyle = "rgba(124,138,165,0.2)";
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w * v, h);
}

function drawTitle(nowMs) {
  ctx.fillStyle = "rgba(4,6,12,0.7)";
  ctx.fillRect(0, 0, W, H);
  const beat = Math.pow(Math.max(0, Math.sin((nowMs / 1000) * 1.2 * Math.PI * 2)), 8);
  ctx.save();
  ctx.shadowColor = COLORS.player;
  ctx.shadowBlur = 30 + 30 * beat;
  ctx.fillStyle = COLORS.player;
  drawHeart(W / 2, 170, 34 * (1 + 0.15 * beat));
  ctx.restore();
  text("HEARTBEAT STEALTH", W / 2, 270, { size: 52, bold: true, align: "center" });
  text("The guards can't hear your footsteps. They can hear your heart.", W / 2, 310, {
    size: 18,
    color: COLORS.dim,
    align: "center",
  });

  panel(W / 2 - 330, 350, 660, 210);
  const lines = [
    "1. Put the phone on a stand ~1 m away, facing you. Face AND chest in frame,",
    "   even light, no flicker. Press Start in the phone app.",
    "2. 20 s calibration learns YOUR resting pulse (nothing is saved).",
    "3. Sneak in, steal the data core, get out.",
    "   Pulse above your baseline = longer flashlights and a louder heartbeat.",
    "   Stay calm and you turn into a ghost.",
  ];
  lines.forEach((l, i) => text(l, W / 2 - 310, 382 + i * 26, { size: 14 }));
  drawSignalBadge(W / 2 - 310, 545);
  const bpm = tracker.smoothed;
  text(bpm ? `pulse ${Math.round(bpm)} bpm` : "no pulse yet", W / 2 + 310, 545, { size: 13, align: "right", color: COLORS.dim });

  const blink = Math.sin(nowMs / 300) > 0;
  if (blink) text("Press ENTER to calibrate", W / 2, 615, { size: 22, bold: true, align: "center", color: COLORS.calm });
  text("Entertainment and wellness only. Not a medical device. Camera video stays on the phone.", W / 2, 660, {
    size: 12,
    align: "center",
    color: COLORS.dim,
  });
  text("M: toggle keyboard mock signal (development)   N: mute", W / 2, 690, { size: 11, align: "center", color: "#475569" });
}

function drawCalibration(nowMs) {
  ctx.fillStyle = "rgba(4,6,12,0.82)";
  ctx.fillRect(0, 0, W, H);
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
  text("Sit still, face and chest in view of the phone. The first reading takes about 12 s.", W / 2, 124, {
    size: 15,
    align: "center",
    color: COLORS.dim,
  });

  const prog = clamp(t / CALIBRATION_SECONDS, 0, 1);
  bar(W / 2 - 250, 470, 500, 10, prog, COLORS.calm);
  const n = tracker.calibrationCount;
  text(`${Math.min(CALIBRATION_SECONDS, Math.floor(t))} / ${CALIBRATION_SECONDS} s   ·   ${n} readings`, W / 2, 505, {
    size: 14,
    align: "center",
  });
  const bpm = tracker.smoothed;
  text(bpm ? `${Math.round(bpm)} bpm` : "-- bpm", W / 2, 560, { size: 36, bold: true, align: "center", color: COLORS.player });
  drawSignalBadge(W / 2 - 110, 610);
  if (t > CALIBRATION_SECONDS && n < 6) {
    const hint = signal.phoneHint ? `Phone says: ${signal.phoneHint}` : "Still waiting for steady readings. Check framing and light.";
    text(hint, W / 2, 650, { size: 14, align: "center", color: "#fbbf24" });
  }
  if (state.calibrationOk) text("Baseline locked. Starting...", W / 2, 680, { size: 16, align: "center", color: COLORS.calm });
}

function drawBanner(title, sub, color) {
  ctx.fillStyle = "rgba(4,6,12,0.6)";
  ctx.fillRect(0, H / 2 - 70, W, 140);
  text(title, W / 2, H / 2, { size: 54, bold: true, align: "center", color });
  text(sub, W / 2, H / 2 + 40, { size: 16, align: "center", color: COLORS.text });
}

function drawWin() {
  ctx.fillStyle = "rgba(4,6,12,0.88)";
  ctx.fillRect(0, 0, W, H);
  const score = calmScore();
  const secs = (state.runEndMs - state.runStartMs) / 1000;
  text("ESCAPED", W / 2, 80, { size: 44, bold: true, align: "center", color: COLORS.exit });
  text(`CALM SCORE ${score}`, W / 2, 140, { size: 34, bold: true, align: "center", color: COLORS.calm });
  text(`rank: ${calmRank(score)}`, W / 2, 172, { size: 16, align: "center", color: COLORS.dim });
  const avg = state.stressSamples ? state.stressSum / state.stressSamples : 0;
  const ghostShare = state.stressSamples ? state.ghostSeconds / state.stressSamples : 0;
  const stats = [
    `time ${secs.toFixed(0)} s`,
    `spotted ${state.timesCaught}x`,
    `ghost ${(ghostShare * 100).toFixed(0)}% of the run`,
    `avg nerves ${(avg * 100).toFixed(0)}%`,
    `baseline ${tracker.baseline ? Math.round(tracker.baseline) : "--"} bpm`,
  ];
  text(stats.join("   ·   "), W / 2, 210, { size: 14, align: "center" });

  drawRunChart(ctx, {
    x: 120,
    y: 240,
    w: W - 240,
    h: 380,
    history: tracker.history.filter((h) => h.tMs >= state.runStartMs - 500 && h.tMs <= state.runEndMs + 500),
    baseline: tracker.baseline,
    startMs: state.runStartMs,
    endMs: state.runEndMs,
    events: state.events.filter((e) => e.label !== "heard"),
  });
  text("Your pulse during the run (SDK readings, smoothed). Press ENTER to play again.", W / 2, 670, {
    size: 14,
    align: "center",
    color: COLORS.dim,
  });
}

function easeInOut(k) {
  return k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
}

// Expose a tiny debug handle for testing in the browser console.
// step(seconds) advances the simulation by hand (used for automated testing when the tab is in the background).
window.__hb = {
  state,
  tracker,
  level,
  keys,
  press: onKey,
  step(seconds, dt = 1 / 30) {
    for (let t = 0; t < seconds; t += dt) {
      signal.update(dt, performance.now());
      update(dt, performance.now());
    }
    draw(performance.now());
  },
};
