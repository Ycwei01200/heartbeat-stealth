// Head movement from the SDK's face landmarks, worked out here on the laptop so the game gets one
// small number instead of hundreds of points per frame.
//
// The landmark set is a list of 2D points (the SDK does not say which point is which, so nothing
// here depends on an index). From each frame it takes the centre of the points, the size of the
// box around them, and how far the centre sits from the middle of that box (it shifts when the
// head turns or nods). Movement is how fast those change, in face widths per second, so it does
// not depend on how close the player sits. Kept free of the SDK so it can be tested.

export const HEAD_SEND_MS = 100; // send at most ten head messages a second

export function createHeadReader() {
  return { last: null, motion: 0, lastSentUs: 0, frames: 0, lastTs: 0 };
}

/** Pose numbers for one frame's points, or null when there are too few to trust. */
export function headPose(points) {
  const pts = (points ?? []).filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y));
  if (pts.length < 5) return null;
  let sx = 0;
  let sy = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    sx += p.x;
    sy += p.y;
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  const w = maxX - minX;
  const h = maxY - minY;
  if (!(w > 0 && h > 0)) return null;
  const cx = sx / pts.length;
  const cy = sy / pts.length;
  return { cx, cy, w, h, turn: (cx - (minX + maxX) / 2) / w, nod: (cy - (minY + maxY) / 2) / h };
}

/**
 * Feeds the landmark series of one metrics packet ([{ value: points, timestamp, reset }]).
 * Returns the messages to send: [{ t, motion, fps }] at most every HEAD_SEND_MS, where motion is
 * the smoothed head movement (face widths per second) and fps how often landmarks arrive.
 */
export function readHead(reader, series, { sendEveryMs = HEAD_SEND_MS } = {}) {
  const sends = [];
  const items = [...(series ?? [])]
    .map((s) => ({ t: Number(s?.timestamp ?? 0), pose: headPose(s?.value), reset: Boolean(s?.reset) }))
    .filter((s) => s.pose && s.t > 0)
    .sort((a, b) => a.t - b.t);
  for (const s of items) {
    if (!(s.t > reader.lastTs)) continue;
    reader.lastTs = s.t;
    reader.frames += 1;
    const prev = reader.last;
    reader.last = s;
    if (!prev || s.reset) continue;
    const dt = (s.t - prev.t) / 1e6;
    if (!(dt > 0) || dt > 1) continue;
    const a = prev.pose;
    const b = s.pose;
    const size = (a.w + b.w) / 2;
    const move = Math.hypot(b.cx - a.cx, b.cy - a.cy) / size // sliding
      + 2 * Math.hypot(b.turn - a.turn, b.nod - a.nod) // turning or nodding
      + Math.abs(b.w - a.w) / size; // leaning in or out
    const rate = move / dt;
    reader.motion += (rate - reader.motion) * Math.min(1, dt / 0.25); // about a quarter-second average
    reader.fps = reader.fps == null ? 1 / dt : reader.fps + (1 / dt - reader.fps) * 0.1;
    if ((s.t - reader.lastSentUs) / 1000 >= sendEveryMs) {
      reader.lastSentUs = s.t;
      sends.push({ t: s.t, motion: Math.round(reader.motion * 1000) / 1000, fps: Math.round(reader.fps * 10) / 10 });
    }
  }
  return sends;
}
