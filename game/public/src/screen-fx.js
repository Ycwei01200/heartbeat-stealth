// Full-screen canvas post effects: heartbeat vignette and detection glow, the hidden/vanished desaturation grade, and animated film grain.
// Every function saves and restores the context state it touches.

const clamp01 = (v) => Math.min(1, Math.max(0, Number(v) || 0));
const rgba = (r, g, b, a) => `rgba(${r},${g},${b},${clamp01(a).toFixed(3)})`;

/**
 * Edge vignette that thumps with the heartbeat, plus a red edge glow while detected.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w canvas width
 * @param {number} h canvas height
 * @param {{beat?: number, stress?: number, detection?: number, nowMs?: number}} [opts]
 *   beat: heartbeat envelope 0..1 (1 exactly on a beat). stress: 0..1. detection: 0..1. nowMs: animation clock.
 */
export function drawHeartbeatPulse(ctx, w, h, { beat = 0, stress = 0, detection = 0, nowMs = 0 } = {}) {
  const b = clamp01(beat);
  const s = clamp01(stress);
  const d = clamp01(detection);
  const cx = w / 2;
  const cy = h / 2;
  const innerR = h * 0.38 * (1 - 0.04 * b);
  const outerR = h * 0.9;
  const a = 0.12 + 0.33 * s + 0.25 * b * (0.3 + s);

  ctx.save();
  const vignette = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR);
  vignette.addColorStop(0, rgba(70, 0, 12, 0));
  vignette.addColorStop(1, rgba(70, 0, 12, a));
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);

  if (d > 0) {
    const glowA = 0.55 * d * (0.75 + 0.25 * Math.sin(nowMs / 90));
    const edge = 90;
    const strong = rgba(244, 63, 94, glowA);
    const clear = rgba(244, 63, 94, 0);

    const top = ctx.createLinearGradient(0, 0, 0, edge);
    top.addColorStop(0, strong);
    top.addColorStop(1, clear);
    ctx.fillStyle = top;
    ctx.fillRect(0, 0, w, edge);

    const bottom = ctx.createLinearGradient(0, h, 0, h - edge);
    bottom.addColorStop(0, strong);
    bottom.addColorStop(1, clear);
    ctx.fillStyle = bottom;
    ctx.fillRect(0, h - edge, w, edge);

    const left = ctx.createLinearGradient(0, 0, edge, 0);
    left.addColorStop(0, strong);
    left.addColorStop(1, clear);
    ctx.fillStyle = left;
    ctx.fillRect(0, 0, edge, h);

    const right = ctx.createLinearGradient(w, 0, w - edge, 0);
    right.addColorStop(0, strong);
    right.addColorStop(1, clear);
    ctx.fillStyle = right;
    ctx.fillRect(w - edge, 0, edge, h);
  }
  ctx.restore();
}

/**
 * Desaturate and cool-tint the screen while the player is hidden or vanished.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w
 * @param {number} h
 * @param {number} amount 0..1 (0 draws nothing)
 * @param {number} [nowMs] animation clock for the shimmer drift
 */
export function drawHiddenGrade(ctx, w, h, amount, nowMs = 0) {
  if (!(amount > 0.001)) return;
  const k = clamp01(amount);

  ctx.save();

  // Desaturate: saturation blend with a neutral grey fill.
  ctx.globalCompositeOperation = "saturation";
  ctx.globalAlpha = 0.85 * k;
  ctx.fillStyle = "hsl(0,0%,50%)";
  ctx.fillRect(0, 0, w, h);

  // Cool teal tint.
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
  ctx.fillStyle = rgba(60, 150, 160, 0.11 * k);
  ctx.fillRect(0, 0, w, h);

  // Faint horizontal shimmer lines every 4 px, drifting with time.
  const drift = (Number(nowMs) / 40) % 4;
  ctx.fillStyle = rgba(190, 245, 245, 1);
  ctx.globalAlpha = 0.04 * k;
  for (let y = drift; y < h; y += 4) {
    ctx.fillRect(0, y, w, 1);
  }

  // Soft teal edge glow.
  ctx.globalAlpha = 1;
  const edge = 120;
  const glow = rgba(60, 150, 160, 0.22 * k);
  const clear = rgba(60, 150, 160, 0);
  const sides = [
    [ctx.createLinearGradient(0, 0, 0, edge), 0, 0, w, edge],
    [ctx.createLinearGradient(0, h, 0, h - edge), 0, h - edge, w, edge],
    [ctx.createLinearGradient(0, 0, edge, 0), 0, 0, edge, h],
    [ctx.createLinearGradient(w, 0, w - edge, 0), w - edge, 0, edge, h],
  ];
  for (const [gradient, x, y, rw, rh] of sides) {
    gradient.addColorStop(0, glow);
    gradient.addColorStop(1, clear);
    ctx.fillStyle = gradient;
    ctx.fillRect(x, y, rw, rh);
  }

  ctx.restore();
}

const GRAIN_SIZE = 128;
const GRAIN_REFRESH_MS = 1000 / 12;
let grainCanvas = null;
let grainCtx = null;
let grainLastMs = -Infinity;
let grainOffset = { x: 0, y: 0 };

// Lazily create the 128x128 noise canvas. Returns its 2D context, or null when no DOM canvas is available.
function ensureGrainCanvas() {
  if (grainCtx) return grainCtx;
  const canvas = globalThis.document?.createElement?.("canvas");
  if (!canvas) return null;
  canvas.width = GRAIN_SIZE;
  canvas.height = GRAIN_SIZE;
  const c = canvas.getContext?.("2d");
  if (!c || typeof c.createImageData !== "function") return null;
  grainCanvas = canvas;
  grainCtx = c;
  return c;
}

function regenerateGrain(c) {
  const img = c.createImageData(GRAIN_SIZE, GRAIN_SIZE);
  if (!img?.data) return false; // a stub or limited canvas: skip the grain instead of failing
  const data = img.data;
  for (let i = 0; i < data.length; i += 4) {
    const v = (Math.random() * 255) | 0;
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
    data[i + 3] = 255;
  }
  c.putImageData(img, 0, 0);
  return true;
}

/**
 * Subtle animated film grain over the whole screen.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w
 * @param {number} h
 * @param {number} [nowMs] animation clock; noise refreshes at most about 12 times per second
 * @param {number} [strength=0.05] globalAlpha of the grain layer
 */
export function drawGrain(ctx, w, h, nowMs = 0, strength = 0.05) {
  const alpha = clamp01(strength);
  if (alpha <= 0) return;
  const c = ensureGrainCanvas();
  if (!c) return;

  if (nowMs - grainLastMs >= GRAIN_REFRESH_MS) {
    grainLastMs = nowMs;
    if (!regenerateGrain(c)) return;
    grainOffset = { x: Math.random() * GRAIN_SIZE, y: Math.random() * GRAIN_SIZE };
  }

  const pattern = ctx.createPattern(grainCanvas, "repeat");
  if (!pattern) return;

  ctx.save();
  ctx.globalCompositeOperation = "overlay";
  ctx.globalAlpha = alpha;
  ctx.translate(grainOffset.x, grainOffset.y);
  ctx.fillStyle = pattern;
  ctx.fillRect(-GRAIN_SIZE, -GRAIN_SIZE, w + 2 * GRAIN_SIZE, h + 2 * GRAIN_SIZE);
  ctx.restore();
}
