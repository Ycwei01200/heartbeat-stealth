// The memory card: a single picture of a finished run (pulse chart, calm score, the three
// chapters, difficulty and the guard report in brief), saved as a PNG for sharing. It is drawn
// only when the player asks for it, in the browser, and never uploaded anywhere.

import { drawRunChart } from "./chart.js";
import { guardLineParts, guardSummary } from "./report.js";

export const CARD_W = 1200;
export const CARD_H = 630; // the usual size for a shared link picture

const GOLD = "#d9b87a";
const GOLD_LIGHT = "#f4e6c7";
const DIM = "#9aa7a0";
const SERIF = "Georgia, 'Times New Roman', serif";
const SANS = "system-ui, -apple-system, 'Segoe UI', sans-serif";
const RANK_COLORS = { S: "#fde68a", A: "#5eead4", B: "#93c5fd", C: "#fdba74", D: "#fca5a5" };

/** The one-line guard summary shown on the card and the results screen. */
export function guardSummaryText(report = []) {
  const s = guardSummary(report);
  const parts = [`Heard: heart ${s.heartbeat}×, voice ${s.voice}×`, `Spotted ${s.spotted}×`];
  if (s.doors) parts.push(`Doors ${s.doors}×`);
  if (s.practice) parts.push(`Practice ${s.practice}×`);
  return parts.join(" · ");
}

/** Cuts `str` with an ellipsis so it fits in `maxWidth` at the context's current font. */
function fit(ctx, str, maxWidth) {
  let s = String(str);
  if (ctx.measureText(s).width <= maxWidth) return s;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > maxWidth) s = s.slice(0, -1);
  return `${s}…`;
}

function label(ctx, str, x, y, { size = 16, color = GOLD_LIGHT, font = SANS, bold = false, align = "left", maxWidth } = {}) {
  ctx.font = `${bold ? "bold " : ""}${size}px ${font}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(maxWidth ? fit(ctx, str, maxWidth) : String(str), x, y);
}

/**
 * Draws the card on `ctx` (CARD_W × CARD_H).
 * @param {object} d
 * @param {number} d.score overall calm score
 * @param {string} d.rank rank letter (S, A, B, C, D)
 * @param {string} d.rankName "Ghost", "Shadow", …
 * @param {string} d.difficulty "Easy" | "Normal" | "Hard"
 * @param {string} d.note practice or chapter-start note, or ""
 * @param {string} d.date the day of the run
 * @param {object} d.report buildReport() result, with guardReport
 * @param {object[]} d.levels per-level stats from the game ({ name, score, caught, time })
 * @param {object} d.chart drawRunChart() arguments without position (history, baseline, startMs, endMs, events)
 */
export function drawMemoryCard(ctx, d) {
  const W = CARD_W;
  const H = CARD_H;
  ctx.save();
  // Background: night stone with a warm vignette.
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#0d1714");
  bg.addColorStop(1, "#05090a");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 2;
  ctx.strokeRect(14, 14, W - 28, H - 28);
  ctx.strokeStyle = "rgba(217,184,122,0.35)";
  ctx.lineWidth = 1;
  ctx.strokeRect(22, 22, W - 44, H - 44);

  // Header.
  label(ctx, "HEARTBEAT STEALTH", 48, 70, { size: 34, bold: true, font: SERIF, color: GOLD_LIGHT });
  label(ctx, `I got out · overall calm ${d.score} · ${d.rankName}`, 48, 104, { size: 20, font: SERIF, color: "#5eead4" });
  const meta = [d.difficulty, d.note, d.date].filter(Boolean).join(" · ");
  label(ctx, meta, 48, 132, { size: 15, color: DIM, maxWidth: 820 });
  // Rank seal.
  const rx = W - 110;
  const ry = 92;
  ctx.beginPath();
  ctx.arc(rx, ry, 52, 0, Math.PI * 2);
  ctx.fillStyle = "#5c1220";
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = GOLD;
  ctx.stroke();
  label(ctx, d.rank, rx, ry + 22, { size: 62, bold: true, font: SERIF, color: RANK_COLORS[d.rank] ?? GOLD_LIGHT, align: "center" });

  // Pulse chart, left.
  drawRunChart(ctx, { x: 48, y: 156, w: 690, h: 300, ...d.chart });

  // Chapters, right.
  const px = 764;
  label(ctx, "CHAPTERS", px, 176, { size: 14, bold: true, color: GOLD });
  (d.levels ?? []).slice(0, 3).forEach((l, i) => {
    const y = 206 + i * 50;
    const name = String(l.name ?? "").replace(/^\d+ · /, "");
    label(ctx, name, px, y, { size: 18, bold: true, font: SERIF, color: GOLD_LIGHT, maxWidth: 300 });
    label(ctx, `calm ${l.score} · spotted ${l.caught}× · ${Math.round(l.time ?? 0)} s`, px, y + 22, { size: 14, color: "#d8cdb4", maxWidth: 380 });
  });

  // Guard report in brief, right below the chapters.
  const report = d.report?.guardReport ?? [];
  label(ctx, "GUARD REPORT", px, 372, { size: 14, bold: true, color: GOLD });
  label(ctx, guardSummaryText(report), px, 394, { size: 14, color: "#d8cdb4", maxWidth: 400 });
  const firsts = report.slice(0, 2);
  if (!firsts.length) label(ctx, "No guard heard or saw you.", px, 420, { size: 14, color: "#5eead4" });
  firsts.forEach((g, i) => {
    const { when, who, numbers, tag } = guardLineParts(g);
    label(ctx, `${tag} · ${when} · ${who.replace(/^practice: /, "")}`, px, 418 + i * 38, { size: 13, color: GOLD_LIGHT, maxWidth: 400 });
    label(ctx, numbers, px, 434 + i * 38, { size: 12, color: DIM, maxWidth: 400 });
  });

  // Footer: where the pulse came from, and the usual disclaimer.
  const source = String(d.report?.source ?? "");
  const sim = /sample|synthetic/i.test(source);
  const r = d.report ?? {};
  const facts = [
    `baseline ${r.baselineBpm ?? "--"} bpm`,
    `average ${r.pulse?.averageBpm ?? "--"} bpm`,
    `highest ${r.pulse?.highestBpm ?? "--"} bpm`,
    `${r.durationSeconds ?? "--"} s`,
  ].join(" · ");
  label(ctx, facts, 48, 500, { size: 18, bold: true, color: GOLD_LIGHT, maxWidth: 1100 });
  const sourceLine = /synthetic/i.test(source) ? "Synthetic example recording, not a real player's heart."
    : /sample/i.test(source) ? "Simulated sample pulse, not a real player's heart."
    : /replay/i.test(source) ? "Replayed from a recorded camera session (Presage SmartSpectra SDK)."
    : "Pulse read from my face by the camera with the Presage SmartSpectra SDK.";
  label(ctx, sourceLine, 48, 532, { size: 15, color: sim ? "#c084fc" : "#5eead4", maxWidth: 1100 });
  label(ctx, "For fun and wellness only, not a medical device.", 48, 588, { size: 13, color: DIM });
  ctx.restore();
}
