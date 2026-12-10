// Animated title-screen backdrop: slow Ken Burns key art, warm god rays, dust motes,
// falling leaves, and a scrolling ECG line. The caller draws the title and menu on top.

const TAU = Math.PI * 2;
const MOTE_COUNT = 60;
const LEAF_COUNT = 14;
const LEAF_COLORS = ["#8c7a2f", "#a8922f", "#6e6b2c", "#c4a548"];
const ART_LOOP_SECONDS = 40;
const ECG_PX_PER_BEAT = 120;
const ECG_Y_OFFSET = 54;
const ECG_AMP = 22;
const DEFAULT_BPM = 72;

// Particle state lives at module level so it persists across frames. Created lazily.
let motes = null;
let leaves = null;
let lastNowMs = null;

export function resetTitleScene() {
  motes = null;
  leaves = null;
  lastNowMs = null;
}

function rand(a, b) {
  return a + Math.random() * (b - a);
}

function ensureParticles(w, h) {
  if (motes && leaves) return;
  motes = Array.from({ length: MOTE_COUNT }, () => ({
    x: rand(0, w),
    y: rand(0, h),
    r: rand(0.6, 2.2),
    vx: rand(-4, 4),
    vy: rand(-10, -3),
    a: rand(0.25, 0.7),
    ph: rand(0, TAU),
  }));
  leaves = Array.from({ length: LEAF_COUNT }, () => ({
    x: rand(0, w),
    y: rand(-0.1 * h, h),
    rx: rand(4, 8),
    ry: rand(2, 4),
    rot: rand(0, TAU),
    spin: rand(-1.5, 1.5),
    fall: rand(28, 55),
    drift: rand(18, 40),
    sway: rand(0.6, 1.4),
    ph: rand(0, TAU),
    a: rand(0.45, 0.8),
    col: LEAF_COLORS[Math.floor(Math.random() * LEAF_COLORS.length)],
  }));
}

// Time since the last frame in seconds, clamped so a tab switch does not teleport particles.
function frameDt(nowMs) {
  let dt = 0;
  if (lastNowMs !== null) {
    dt = Math.min(Math.max((nowMs - lastNowMs) / 1000, 0), 0.05);
  }
  lastNowMs = nowMs;
  return dt;
}

function stepParticles(w, h, dt, t) {
  for (const m of motes) {
    m.x += (m.vx + Math.sin(t * 0.4 + m.ph) * 3) * dt;
    m.y += m.vy * dt;
    if (m.y < -4) {
      m.y = h + 4;
      m.x = rand(0, w);
    }
    if (m.x < -4) m.x += w + 8;
    else if (m.x > w + 4) m.x -= w + 8;
  }
  for (const l of leaves) {
    l.x += (-l.drift + Math.sin(t * l.sway + l.ph) * 15) * dt;
    l.y += l.fall * dt;
    l.rot += l.spin * dt;
    if (l.y > h + 20) {
      l.y = rand(-40, -10);
      l.x = rand(0, w + 80);
    }
    if (l.x < -30) {
      l.x = w + 30;
      l.y = rand(0, h);
    }
  }
}

function drawArt(ctx, w, h, nowMs, art) {
  const iw = art.naturalWidth;
  const ih = art.naturalHeight;
  const cover = Math.max(w / iw, h / ih);
  const phase = (nowMs / 1000 / ART_LOOP_SECONDS) * TAU;
  const ease = (1 - Math.cos(phase)) / 2; // 0..1, smooth loop
  const zoom = 1.2 + 0.05 * ease;
  const dw = iw * cover * zoom;
  const dh = ih * cover * zoom;
  const pan = Math.sin(phase) * 0.015 * w;
  // Shift right by 6% of w so the heroine sits right of centre, then clamp so the art still covers the canvas.
  let x = (w - dw) / 2 + 0.16 * w + pan;
  x = Math.min(0, Math.max(w - dw, x));
  const y = (h - dh) / 2;
  ctx.drawImage(art, x, y, dw, dh);
}

function drawFallback(ctx, w, h) {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "#0d1f1b");
  g.addColorStop(1, "#1d3a33");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "rgba(200,214,196,0.05)";
  for (let i = 0; i < 5; i++) {
    const cx = w * (0.1 + i * 0.2);
    const cw = w * 0.035;
    const top = h * (0.12 + (i % 2) * 0.06);
    ctx.fillRect(cx - cw / 2, top, cw, h - top);
    ctx.fillRect(cx - cw * 0.8, top - h * 0.02, cw * 1.6, h * 0.025);
  }
}

function drawShade(ctx, w, h) {
  const left = ctx.createLinearGradient(0, 0, w, 0);
  left.addColorStop(0, "rgba(6,12,10,0.88)");
  left.addColorStop(0.38, "rgba(6,12,10,0.5)");
  left.addColorStop(0.58, "rgba(6,12,10,0)");
  ctx.fillStyle = left;
  ctx.fillRect(0, 0, w, h);

  const bottom = ctx.createLinearGradient(0, h * 0.7, 0, h);
  bottom.addColorStop(0, "rgba(6,12,10,0)");
  bottom.addColorStop(1, "rgba(6,12,10,0.85)");
  ctx.fillStyle = bottom;
  ctx.fillRect(0, h * 0.7, w, h * 0.3);

  const top = ctx.createLinearGradient(0, 0, 0, h * 0.22);
  top.addColorStop(0, "rgba(6,12,10,0.35)");
  top.addColorStop(1, "rgba(6,12,10,0)");
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, w, h * 0.22);
}

function drawGodRays(ctx, w, h, t) {
  ctx.globalCompositeOperation = "lighter";
  for (let i = 0; i < 3; i++) {
    const sway = Math.sin(t * 0.12 + i * 1.7) * w * 0.025;
    const topX = w * (0.88 - i * 0.14) + sway;
    const spread = w * (0.03 + i * 0.012);
    const bottomSpread = spread * 5;
    const skew = -h * 0.42;
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, "rgba(255,236,190,0.10)");
    g.addColorStop(1, "rgba(255,236,190,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(topX - spread, 0);
    ctx.lineTo(topX + spread, 0);
    ctx.lineTo(topX + skew + bottomSpread, h);
    ctx.lineTo(topX + skew - bottomSpread, h);
    ctx.closePath();
    ctx.fill();
  }
}

function drawMotes(ctx, t) {
  ctx.globalCompositeOperation = "lighter";
  for (const m of motes) {
    const flicker = 0.7 + 0.3 * Math.sin(t * 1.5 + m.ph);
    ctx.fillStyle = "#ffd9a0";
    ctx.globalAlpha = m.a * flicker * 0.25;
    ctx.beginPath();
    ctx.arc(m.x, m.y, m.r * 3, 0, TAU);
    ctx.fill();
    ctx.globalAlpha = m.a * flicker;
    ctx.beginPath();
    ctx.arc(m.x, m.y, m.r, 0, TAU);
    ctx.fill();
  }
}

function drawLeaves(ctx) {
  ctx.globalCompositeOperation = "source-over";
  for (const l of leaves) {
    ctx.globalAlpha = l.a;
    ctx.fillStyle = l.col;
    ctx.beginPath();
    ctx.ellipse(l.x, l.y, l.rx, l.ry, l.rot, 0, TAU);
    ctx.fill();
  }
}

function gauss(u, mean, sigma) {
  const d = u - mean;
  return Math.exp(-(d * d) / (2 * sigma * sigma));
}

// One heartbeat as a shape over u in [0, 1): small P wave, sharp QRS spike, T wave.
function ecgShape(u) {
  return (
    0.12 * gauss(u, 0.18, 0.035) -
    0.14 * gauss(u, 0.39, 0.012) +
    1.0 * gauss(u, 0.43, 0.011) -
    0.28 * gauss(u, 0.47, 0.012) +
    0.24 * gauss(u, 0.66, 0.06)
  );
}

function drawEcg(ctx, w, h, nowMs, bpm) {
  const yBase = h - ECG_Y_OFFSET;
  const pxPerSec = ECG_PX_PER_BEAT * (bpm / 60); // one beat = 60 / bpm seconds
  const scroll = (nowMs / 1000) * pxPerSec;
  const phaseAt = (x) => {
    const v = (x + scroll) / ECG_PX_PER_BEAT;
    return ((v % 1) + 1) % 1;
  };
  const yAt = (x) => yBase - ECG_AMP * ecgShape(phaseAt(x));

  ctx.globalCompositeOperation = "source-over";
  ctx.lineJoin = "round";
  ctx.beginPath();
  for (let x = 0; x <= w + 2; x += 2) {
    if (x === 0) ctx.moveTo(x, yAt(x));
    else ctx.lineTo(x, yAt(x));
  }
  ctx.strokeStyle = "rgba(255,93,115,0.18)";
  ctx.lineWidth = 6;
  ctx.stroke();
  ctx.strokeStyle = "rgba(255,93,115,0.55)";
  ctx.lineWidth = 2;
  ctx.stroke();

  // Bright head dot with glow.
  const hx = w * 0.62;
  const hy = yAt(hx);
  const glow = ctx.createRadialGradient(hx, hy, 0, hx, hy, 28);
  glow.addColorStop(0, "rgba(255,93,115,0.55)");
  glow.addColorStop(1, "rgba(255,93,115,0)");
  ctx.globalCompositeOperation = "lighter";
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(hx, hy, 28, 0, TAU);
  ctx.fill();
  ctx.fillStyle = "#ffe3e8";
  ctx.beginPath();
  ctx.arc(hx, hy, 3, 0, TAU);
  ctx.fill();
}

export function drawTitleBackdrop(ctx, w, h, nowMs, art, { bpm = DEFAULT_BPM } = {}) {
  const beatsPerMinute = bpm > 0 ? bpm : DEFAULT_BPM;
  const t = nowMs / 1000;
  const dt = frameDt(nowMs);
  ensureParticles(w, h);
  stepParticles(w, h, dt, t);

  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  if (art && art.naturalWidth) {
    drawArt(ctx, w, h, nowMs, art);
  } else {
    drawFallback(ctx, w, h);
  }
  drawShade(ctx, w, h);
  drawGodRays(ctx, w, h, t);
  drawMotes(ctx, t);
  drawLeaves(ctx);
  drawEcg(ctx, w, h, nowMs, beatsPerMinute);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.restore();
}
