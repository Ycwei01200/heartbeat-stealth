// End-of-run chart: smoothed pulse over time, your baseline, and what happened when.

export function drawRunChart(ctx, { x, y, w, h, history, baseline, startMs, endMs, events }) {
  ctx.save();
  ctx.fillStyle = "rgba(13,20,36,0.9)";
  ctx.fillRect(x, y, w, h);

  const pad = { l: 48, r: 16, t: 16, b: 30 };
  const cx = x + pad.l;
  const cy = y + pad.t;
  const cw = w - pad.l - pad.r;
  const ch = h - pad.t - pad.b;
  const span = Math.max(1000, endMs - startMs);

  if (!history.length) {
    ctx.fillStyle = "#7c8aa5";
    ctx.font = "14px ui-monospace, Consolas, monospace";
    ctx.textAlign = "center";
    ctx.fillText("No pulse readings were received during the run.", x + w / 2, y + h / 2);
    ctx.restore();
    return;
  }

  const values = history.map((s) => s.smoothed).concat(baseline ? [baseline] : []);
  const lo = Math.floor((Math.min(...values) - 5) / 5) * 5;
  const hi = Math.ceil((Math.max(...values) + 5) / 5) * 5;
  const toX = (t) => cx + ((t - startMs) / span) * cw;
  const toY = (v) => cy + ch - ((v - lo) / (hi - lo)) * ch;

  // grid + axis labels
  ctx.font = "11px ui-monospace, Consolas, monospace";
  ctx.fillStyle = "#7c8aa5";
  ctx.strokeStyle = "rgba(124,138,165,0.15)";
  ctx.textAlign = "right";
  const step = hi - lo > 40 ? 10 : 5;
  for (let v = lo; v <= hi; v += step) {
    ctx.beginPath();
    ctx.moveTo(cx, toY(v));
    ctx.lineTo(cx + cw, toY(v));
    ctx.stroke();
    ctx.fillText(String(v), cx - 8, toY(v) + 4);
  }
  ctx.textAlign = "center";
  const secs = span / 1000;
  const tStep = secs > 120 ? 30 : secs > 40 ? 10 : 5;
  for (let s = 0; s <= secs; s += tStep) ctx.fillText(`${s}s`, toX(startMs + s * 1000), cy + ch + 20);
  ctx.save();
  ctx.translate(x + 14, cy + ch / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText("bpm", 0, 0);
  ctx.restore();

  // baseline
  if (baseline) {
    ctx.strokeStyle = "#5eead4";
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(cx, toY(baseline));
    ctx.lineTo(cx + cw, toY(baseline));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#5eead4";
    ctx.textAlign = "left";
    ctx.fillText(`your baseline ${Math.round(baseline)}`, cx + 6, toY(baseline) - 6);
  }

  // pulse line (clipped to the plot area)
  ctx.save();
  ctx.beginPath();
  ctx.rect(cx, cy, cw, ch);
  ctx.clip();
  ctx.beginPath();
  history.forEach((s, i) => (i ? ctx.lineTo(toX(s.tMs), toY(s.smoothed)) : ctx.moveTo(toX(s.tMs), toY(s.smoothed))));
  ctx.strokeStyle = "#ff5d73";
  ctx.lineWidth = 2.5;
  ctx.shadowColor = "#ff5d73";
  ctx.shadowBlur = 8;
  ctx.stroke();
  ctx.shadowBlur = 0;

  // raw readings as faint dots
  ctx.fillStyle = "rgba(255,93,115,0.35)";
  for (const s of history) ctx.fillRect(toX(s.tMs) - 1.5, toY(Math.min(hi, Math.max(lo, s.raw))) - 1.5, 3, 3);
  ctx.restore();

  // events
  ctx.textAlign = "center";
  for (const e of events) {
    const ex = toX(e.tMs);
    if (ex < cx || ex > cx + cw) continue;
    const col = e.label === "ALARM" ? "#f43f5e" : e.label === "caught" ? "#fbbf24" : "#4ade80";
    ctx.strokeStyle = col;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(ex, cy);
    ctx.lineTo(ex, cy + ch);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = col;
    ctx.fillText(e.label, ex, cy + 12);
  }
  ctx.restore();
}
