import { groupEventLabels } from "./public/src/chart.js";

// Numbers for the Technical Validation write-up, from session recordings (see session-log.js).
// Pure functions: recordings in, statistics, Markdown and SVG text out. tools/analyze-sessions.mjs
// is the command that reads files and writes the results.

export const CONFIDENCE_OK = 0.4; // the same line the calibration camera check uses for a weak reading
export const LOST_AFTER_S = 8; // the game counts the pulse as lost (and you as tense) after this

const round = (v, d = 1) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
export function quantile(values, q) {
  const s = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  const i = (s.length - 1) * q;
  const lo = Math.floor(i);
  return s[lo] + (s[Math.min(s.length - 1, lo + 1)] - s[lo]) * (i - lo);
}
const summary = (values) => ({
  n: values.filter(Number.isFinite).length,
  median: round(quantile(values, 0.5)),
  p90: round(quantile(values, 0.9)),
  max: round(values.length ? Math.max(...values.filter(Number.isFinite)) : null),
});
function pearson(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
}

/** Everything the report needs from one recording ({ meta, lines }). */
export function analyzeSession({ meta, lines }) {
  const sensor = lines.filter((l) => l.kind === "sensor");
  const game = lines.filter((l) => l.kind === "game").map((l) => ({ ...l.msg, at: l.at }));
  const ev = (name) => game.filter((g) => g.event === name);
  const pulses = sensor.filter((l) => l.msg.type === "pulse");
  const start = lines.length ? Math.min(...lines.map((l) => l.at)) : 0;
  const end = lines.length ? Math.max(...lines.map((l) => l.at)) : 0;

  // --- Latency: SDK frame time -> helper sends -> server receives -> game applies -> next ring.
  const sdkToServer = pulses.filter((l) => l.msg.t > 0).map((l) => l.at - l.msg.t / 1000);
  const helperToServer = pulses.filter((l) => Number.isFinite(l.msg.sentAt)).map((l) => l.at - l.msg.sentAt);
  const applied = ev("pulse").filter((p) => p.kept && Number.isFinite(p.appliedAt));
  const serverToGame = applied.filter((p) => Number.isFinite(p.receivedAt)).map((p) => p.appliedAt - p.receivedAt);
  const rings = ev("ring");
  const firstRing = new Map();
  for (const r of rings) {
    if (!Number.isFinite(r.pulseAppliedAt)) continue;
    if (!firstRing.has(r.pulseAppliedAt) || r.gameAt < firstRing.get(r.pulseAppliedAt).gameAt) firstRing.set(r.pulseAppliedAt, r);
  }
  const reaction = [...firstRing.entries()].map(([appliedAt, r]) => r.gameAt - appliedAt);
  const endToEnd = [...firstRing.values()].filter((r) => r.pulseSdkT > 0).map((r) => r.gameAt - r.pulseSdkT / 1000);

  // --- Reliability: how many readings, how confident, and the gaps between them.
  const conf = pulses.map((l) => l.msg.confidence).filter(Number.isFinite);
  const gaps = pulses.slice(1).map((l, i) => (l.at - pulses[i].at) / 1000);
  const dropouts = gaps.filter((g) => g > LOST_AFTER_S);
  const hints = {};
  for (const l of sensor) if (l.msg.type === "status" && l.msg.hint) hints[l.msg.hint] = (hints[l.msg.hint] ?? 0) + 1;
  const minutes = Math.max(1 / 60, (end - start) / 60000);

  // --- Failure handling: pulse lost and back, and what the game did meanwhile.
  const lostPeriods = [];
  let lostAt = null;
  for (const s of ev("signal")) {
    if (s.state === "lost") lostAt = s.gameAt;
    else if (s.state === "back" && lostAt != null) {
      lostPeriods.push({ from: lostAt, to: s.gameAt });
      lostAt = null;
    }
  }
  if (lostAt != null) lostPeriods.push({ from: lostAt, to: null });
  const inLost = (t) => lostPeriods.some((p) => t >= p.from && (p.to == null || t <= p.to));
  const states = ev("state");
  const lostStates = states.filter((s) => inLost(s.gameAt));
  // Recovery: from the first reading after a gap to the game showing the pulse as back.
  const recoveries = lostPeriods.filter((p) => p.to != null).map((p) => {
    const firstBack = pulses.find((l) => l.at >= p.from);
    return firstBack ? (p.to - firstBack.at) / 1000 : null;
  }).filter(Number.isFinite);

  // --- Heart rate response.
  const baseline = ev("calibrated")[0]?.baseline ?? states.find((s) => Number.isFinite(s.baseline))?.baseline ?? null;
  const playBpm = states.map((s) => s.bpm).filter(Number.isFinite);
  const deltas = states.filter((s) => Number.isFinite(s.bpm) && Number.isFinite(s.baseline)).map((s) => s.bpm - s.baseline);
  const events = ev("event");
  const alarms = events.filter((e) => e.label === "ALARM").map((e) => {
    const at = states.filter((s) => s.gameAt <= e.gameAt).at(-1)?.bpm ?? null;
    const window = states.filter((s) => s.gameAt >= e.gameAt && s.gameAt <= e.gameAt + 20000 && Number.isFinite(s.bpm));
    const peak = window.reduce((b, s) => (s.bpm > (b?.bpm ?? -Infinity) ? s : b), null);
    const back = peak && baseline != null ? states.find((s) => s.gameAt > peak.gameAt && s.bpm <= baseline + 5) : null;
    return {
      atSecond: round((e.gameAt - start) / 1000),
      bpmAtAlarm: round(at),
      peakBpm: round(peak?.bpm),
      rise: round(peak && at != null ? peak.bpm - at : null),
      secondsBackNearBaseline: round(back ? (back.gameAt - e.gameAt) / 1000 : null),
    };
  });

  // --- Detection triggers.
  const heartRings = rings.filter((r) => r.kind === "heartbeat");
  const ringPairs = heartRings.filter((r) => Number.isFinite(r.bpm) && Number.isFinite(r.baseline) && Number.isFinite(r.radiusM));
  const heard = events.filter((e) => e.label === "heard");
  const heardDelta = heard.map((e) => e.detail?.deltaBpm).filter(Number.isFinite);
  const caught = events.filter((e) => e.label === "caught");
  const warned = events.filter((e) => e.label === "warned");
  const cleared = events.filter((e) => e.label === "escaped").length;

  // --- Body controls: head movement from the face landmarks, and vanishing by keeping still.
  const head = sensor.filter((l) => l.msg.type === "head");
  const headGaps = head.slice(1).map((l, i) => (l.at - head[i].at) / 1000);
  const vanishes = ev("vanish").filter((v) => v.state === "on");
  const headInfo = {
    messages: head.length,
    perSecond: round(head.length / Math.max(1, (end - start) / 1000)),
    landmarkFps: round(quantile(head.map((l) => l.msg.fps).filter(Number.isFinite), 0.5)),
    sdkToServer: summary(head.filter((l) => l.msg.t > 0).map((l) => l.at - l.msg.t / 1000)),
    longestGapS: round(headGaps.length ? Math.max(...headGaps) : null, 2),
    stillLine: round(ev("calibrated")[0]?.headStill ?? vanishes.find((v) => Number.isFinite(v.headStill))?.headStill, 3),
    medianMotion: round(quantile(head.map((l) => l.msg.motion), 0.5), 3),
    vanishByHead: vanishes.filter((v) => v.method === "head").length,
    vanishByKey: vanishes.filter((v) => v.method === "key").length,
  };

  return {
    player: meta.player ?? "player",
    synthetic: Boolean(meta.synthetic),
    startedAt: meta.startedAt ?? null,
    minutes: round(minutes, 2),
    latencyMs: {
      sdkToServer: summary(sdkToServer),
      helperToServer: summary(helperToServer),
      serverToGame: summary(serverToGame),
      gameReaction: summary(reaction),
      endToEnd: summary(endToEnd),
    },
    reliability: {
      readings: pulses.length,
      perMinute: round(pulses.length / minutes),
      confidentShare: conf.length ? round(conf.filter((c) => c >= CONFIDENCE_OK).length / conf.length, 3) : null,
      medianConfidence: round(quantile(conf, 0.5), 2),
      medianGapS: round(quantile(gaps, 0.5), 2),
      p95GapS: round(quantile(gaps, 0.95), 2),
      gapsOver3s: gaps.filter((g) => g > 3).length,
      dropouts: dropouts.length,
      longestGapS: round(gaps.length ? Math.max(...gaps) : null),
      hints,
      blinks: sensor.filter((l) => l.msg.type === "blink").length,
      talk: sensor.filter((l) => l.msg.type === "talk").length,
    },
    heartRate: {
      baseline: round(baseline),
      averageBpm: round(mean(playBpm)),
      highestBpm: round(playBpm.length ? Math.max(...playBpm) : null),
      averageDelta: round(mean(deltas)),
      highestDelta: round(deltas.length ? Math.max(...deltas) : null),
      alarms,
    },
    detection: {
      rings: { heartbeat: heartRings.length, voice: rings.filter((r) => r.kind === "voice").length, stun: rings.filter((r) => r.kind === "stun").length },
      medianRingM: round(quantile(heartRings.map((r) => r.radiusM), 0.5)),
      ringVsDeltaR: round(pearson(ringPairs.map((r) => r.bpm - r.baseline), ringPairs.map((r) => r.radiusM)), 2),
      heardHeartbeat: heard.filter((e) => e.detail?.kind === "heartbeat").length,
      heardVoice: heard.filter((e) => e.detail?.kind === "voice").length,
      averageDeltaWhenHeard: round(mean(heardDelta)),
      caught: caught.length,
      practiceWarnings: warned.length,
      chaptersCleared: cleared,
    },
    head: headInfo,
    failure: {
      pulseLost: lostPeriods.length,
      lostSeconds: lostPeriods.map((p) => round(((p.to ?? end) - p.from) / 1000)),
      recoverySeconds: summary(recoveries.map((r) => r * 1000)),
      tenseWhileLost: lostStates.length ? round(lostStates.filter((s) => s.stress >= 0.5).length / lostStates.length, 3) : null,
      vanishedWhileLost: lostStates.filter((s) => s.invisible).length,
    },
    // For the charts.
    series: {
      start,
      states: states.map((s) => ({ t: (s.gameAt - start) / 1000, bpm: s.bpm, baseline: s.baseline })),
      rings: heartRings.concat(rings.filter((r) => r.kind === "voice")).map((r) => ({ t: (r.gameAt - start) / 1000, m: r.radiusM, kind: r.kind, delta: Number.isFinite(r.bpm) && Number.isFinite(r.baseline) ? r.bpm - r.baseline : null })),
      marks: events.filter((e) => ["heard", "caught", "warned", "ALARM"].includes(e.label)).map((e) => ({ t: (e.gameAt - start) / 1000, label: e.label, kind: e.detail?.kind ?? null })),
      lost: lostPeriods.map((p) => ({ from: (p.from - start) / 1000, to: ((p.to ?? end) - start) / 1000 })),
      latency: { sdkToServer, serverToGame, reaction, endToEnd },
    },
  };
}

const cell = (v, unit = "") => (v == null ? "–" : `${v}${unit}`);
const pct = (v) => (v == null ? "–" : `${Math.round(v * 1000) / 10}%`);
const lat = (s) => (s.n ? `${s.median} / ${s.p90} / ${s.max} (n=${s.n})` : "–");

/** The Markdown report: one section per Technical Validation heading. */
export function reportMarkdown(sessions, { charts = [] } = {}) {
  const out = [];
  const synthetic = sessions.filter((s) => s.synthetic).length;
  out.push(synthetic === sessions.length ? "# Technical validation (SYNTHETIC example)" : "# Technical validation", "");
  out.push(`${sessions.length} recorded session${sessions.length === 1 ? "" : "s"}, ${new Set(sessions.map((s) => s.player)).size} player(s), ${round(sessions.reduce((a, s) => a + s.minutes, 0))} minutes in all. ${synthetic === sessions.length ? "Synthetic data from a pretend camera: no person was measured." : "Pulse from the Presage SmartSpectra SDK on a laptop webcam; numbers only, no video was recorded."}`);
  if (synthetic) out.push("", `> **${synthetic === sessions.length ? (synthetic === 1 ? "This session is a SYNTHETIC example" : "All these sessions are SYNTHETIC examples") : `${synthetic} of these sessions are SYNTHETIC examples`}** (made by tools/make-example-recording.mjs, not a person's pulse). Replace them with real recordings before quoting any number.`);
  out.push("");
  out.push("## Signal latency", "", "Milliseconds, median / 90th percentile / worst. All clocks are the same laptop's.", "");
  out.push("| Session | SDK frame → server | Helper send → server | Server → game applies | Game applies → next ring | SDK frame → ring |", "|---|---|---|---|---|---|");
  for (const s of sessions) {
    const l = s.latencyMs;
    out.push(`| ${s.player}${s.synthetic ? " (synthetic)" : ""} | ${lat(l.sdkToServer)} | ${lat(l.helperToServer)} | ${lat(l.serverToGame)} | ${lat(l.gameReaction)} | ${lat(l.endToEnd)} |`);
  }
  out.push("", "The next ring waits for the next heartbeat, so that stage is bounded by one beat (about 0.6–0.9 s), by design.", "");
  out.push("## Signal reliability", "");
  out.push(`| Session | Pulse readings | Per minute | Confidence ≥ ${CONFIDENCE_OK} | Median gap | 95th pct gap | Gaps > 3 s | Dropouts > ${LOST_AFTER_S} s |`, "|---|---|---|---|---|---|---|---|");
  for (const s of sessions) {
    const r = s.reliability;
    out.push(`| ${s.player} | ${r.readings} | ${cell(r.perMinute)} | ${pct(r.confidentShare)} | ${cell(r.medianGapS, " s")} | ${cell(r.p95GapS, " s")} | ${r.gapsOver3s} | ${r.dropouts} |`);
  }
  const hints = {};
  for (const s of sessions) for (const [h, n] of Object.entries(s.reliability.hints)) hints[h] = (hints[h] ?? 0) + n;
  const top = Object.entries(hints).sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (top.length) out.push("", "Framing hints the SDK sent most often:", "", ...top.map(([h, n]) => `- ${h} (${n}×)`));
  out.push("", "## Heart rate response", "");
  out.push("| Session | Calibrated baseline | Average in play | Highest | Average above baseline | Highest above baseline |", "|---|---|---|---|---|---|");
  for (const s of sessions) {
    const h = s.heartRate;
    out.push(`| ${s.player} | ${cell(h.baseline, " bpm")} | ${cell(h.averageBpm, " bpm")} | ${cell(h.highestBpm, " bpm")} | ${cell(h.averageDelta, " bpm")} | ${cell(h.highestDelta, " bpm")} |`);
  }
  const alarms = sessions.flatMap((s) => s.heartRate.alarms.map((a) => ({ ...a, player: s.player })));
  if (alarms.length) {
    out.push("", "| Alarm (session, time) | BPM at alarm | Peak within 20 s | Rise | Back within 5 bpm of baseline |", "|---|---|---|---|---|");
    for (const a of alarms) out.push(`| ${a.player}, ${a.atSecond} s | ${cell(a.bpmAtAlarm)} | ${cell(a.peakBpm)} | ${cell(a.rise, " bpm")} | ${cell(a.secondsBackNearBaseline, " s")} |`);
  }
  out.push("", "## Detection triggers", "");
  out.push("| Session | Heartbeat rings | Median ring | Ring size vs BPM above baseline (r) | Heard: heart | Heard: voice | Avg BPM above baseline when heard | Caught | Practice warnings |", "|---|---|---|---|---|---|---|---|---|");
  for (const s of sessions) {
    const d = s.detection;
    out.push(`| ${s.player} | ${d.rings.heartbeat} | ${cell(d.medianRingM, " m")} | ${cell(d.ringVsDeltaR)} | ${d.heardHeartbeat} | ${d.heardVoice} | ${cell(d.averageDeltaWhenHeard, " bpm")} | ${d.caught} | ${d.practiceWarnings} |`);
  }
  out.push("", "## Player testing", "");
  const players = [...new Set(sessions.map((s) => s.player))];
  out.push("| Player | Sessions | Minutes | Chapters cleared | Heard | Caught | Avg BPM above baseline |", "|---|---|---|---|---|---|---|");
  for (const p of players) {
    const mine = sessions.filter((s) => s.player === p);
    const deltas = mine.map((s) => s.heartRate.averageDelta).filter(Number.isFinite);
    out.push(`| ${p}${mine.every((s) => s.synthetic) ? " (synthetic)" : ""} | ${mine.length} | ${round(mine.reduce((a, s) => a + s.minutes, 0))} | ${mine.reduce((a, s) => a + s.detection.chaptersCleared, 0)} | ${mine.reduce((a, s) => a + s.detection.heardHeartbeat + s.detection.heardVoice, 0)} | ${mine.reduce((a, s) => a + s.detection.caught, 0)} | ${cell(round(mean(deltas)), " bpm")} |`);
  }
  if (sessions.some((s) => s.head.messages)) {
    out.push("", "### Body controls (head still = vanish)", "");
    out.push("| Session | Head messages / s | Landmark frames / s | SDK frame → server (ms) | Longest gap | Personal still line | Median movement | Vanished by head | by SPACE |", "|---|---|---|---|---|---|---|---|---|");
    for (const s of sessions) {
      const hd = s.head;
      out.push(`| ${s.player} | ${cell(hd.perSecond)} | ${cell(hd.landmarkFps)} | ${lat(hd.sdkToServer)} | ${cell(hd.longestGapS, " s")} | ${cell(hd.stillLine)} | ${cell(hd.medianMotion)} | ${hd.vanishByHead} | ${hd.vanishByKey} |`);
    }
    out.push("", "Movement and the still line are in face widths per second.");
  }
  out.push("", "## Failure handling", "");
  out.push(`When no pulse reading has arrived for ${LOST_AFTER_S} s the game shows PULSE LOST, counts the player as at least half tense (so covering the camera never makes you silent) and disables vanishing until readings return.`, "");
  out.push("| Session | Pulse lost | Lost for | Back after first new reading | Tense while lost | Vanished while lost |", "|---|---|---|---|---|---|");
  for (const s of sessions) {
    const f = s.failure;
    out.push(`| ${s.player} | ${f.pulseLost}× | ${f.lostSeconds.length ? f.lostSeconds.map((x) => `${x} s`).join(", ") : "–"} | ${f.recoverySeconds.n ? `${round(f.recoverySeconds.median / 1000, 2)} s` : "–"} | ${pct(f.tenseWhileLost)} | ${f.vanishedWhileLost} samples |`);
  }
  if (charts.length) out.push("", "## Charts", "", ...charts.map((c) => `![${c.title}](${c.file})`));
  out.push("");
  return out.join("\n");
}

// --- SVG charts (no dependencies; they open in any browser and in GitHub's Markdown view).
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const FONT = "font-family=\"system-ui, sans-serif\" font-size=\"12\"";

/** One session over time: smoothed BPM, baseline, ring sizes, guards hearing or catching you, pulse lost. */
export function timelineSvg(s, { width = 900, height = 380 } = {}) {
  const pad = { l: 50, r: 50, t: 50, b: 52 };
  const w = width - pad.l - pad.r;
  const h = height - pad.t - pad.b;
  const pts = s.series.states.filter((p) => Number.isFinite(p.bpm));
  const span = Math.max(1, ...pts.map((p) => p.t), ...s.series.rings.map((r) => r.t));
  const bpms = pts.map((p) => p.bpm).concat(pts.map((p) => p.baseline).filter(Number.isFinite));
  const lo = Math.floor((Math.min(...bpms, 60) - 3) / 5) * 5;
  const hi = Math.ceil((Math.max(...bpms, 90) + 3) / 5) * 5;
  const maxM = Math.max(5, ...s.series.rings.map((r) => r.m).filter(Number.isFinite));
  const x = (t) => pad.l + (t / span) * w;
  const y = (v) => pad.t + h - ((v - lo) / (hi - lo)) * h;
  const ym = (m) => pad.t + h - (m / maxM) * h;
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" ${FONT}>`,
    `<rect width="${width}" height="${height}" fill="#0b1210"/>`,
    `<text x="${pad.l}" y="20" fill="#f4e6c7" font-weight="bold">${esc(s.player)}${s.synthetic ? " · SYNTHETIC EXAMPLE" : ""} · pulse, rings and guards over time</text>`];
  for (const p of s.series.lost) parts.push(`<rect x="${x(p.from)}" y="${pad.t}" width="${Math.max(1, x(p.to) - x(p.from))}" height="${h}" fill="#f97316" opacity="0.18"/><text x="${x(p.from) + 3}" y="${pad.t + 12}" fill="#f97316">pulse lost</text>`);
  for (let v = lo; v <= hi; v += 10) parts.push(`<line x1="${pad.l}" x2="${pad.l + w}" y1="${y(v)}" y2="${y(v)}" stroke="#7c8aa5" stroke-opacity="0.2"/><text x="${pad.l - 6}" y="${y(v) + 4}" fill="#9aa7a0" text-anchor="end">${v}</text>`);
  for (let m = 0; m <= maxM; m += Math.max(1, Math.round(maxM / 5))) parts.push(`<text x="${pad.l + w + 6}" y="${ym(m) + 4}" fill="#fb7185">${m} m</text>`);
  const step = span > 120 ? 30 : 10;
  for (let t = 0; t <= span; t += step) parts.push(`<text x="${x(t)}" y="${pad.t + h + 18}" fill="#9aa7a0" text-anchor="middle">${t}s</text>`);
  parts.push(`<text x="14" y="${pad.t + h / 2}" fill="#9aa7a0" transform="rotate(-90 14 ${pad.t + h / 2})" text-anchor="middle">bpm</text>`);
  for (const r of s.series.rings) parts.push(`<circle cx="${x(r.t)}" cy="${ym(r.m)}" r="2.2" fill="${r.kind === "voice" ? "#fb923c" : "#fb7185"}" opacity="0.55"/>`);
  const base = pts.filter((p) => Number.isFinite(p.baseline));
  if (base.length) parts.push(`<polyline fill="none" stroke="#5eead4" stroke-dasharray="5 5" points="${base.map((p) => `${x(p.t)},${y(p.baseline)}`).join(" ")}"/>`);
  if (pts.length) parts.push(`<polyline fill="none" stroke="#ff5d73" stroke-width="2.5" points="${pts.map((p) => `${x(p.t)},${y(p.bpm)}`).join(" ")}"/>`);
  const tagOf = (mk) => (mk.label === "heard" ? (mk.kind === "voice" ? "VOICE" : "HEART") : mk.label === "ALARM" ? "ALARM" : mk.label === "warned" ? "PRACTICE" : "SEEN");
  const colOf = (label) => (label === "ALARM" ? "#f43f5e" : label === "heard" ? "#fb7185" : "#fbbf24");
  for (const mk of s.series.marks) parts.push(`<line x1="${x(mk.t)}" x2="${x(mk.t)}" y1="${pad.t}" y2="${pad.t + h}" stroke="${colOf(mk.label)}" stroke-dasharray="2 3"/>`);
  // Tags that would touch are grouped ("PRACTICE ×4", "3 events"), the same rule as the results chart.
  const groups = groupEventLabels(s.series.marks.map((mk) => ({ x: x(mk.t), label: tagOf(mk), kind: mk.label })),
    (str) => str.length * 6.2, { left: pad.l, right: pad.l + w });
  for (const g of groups) parts.push(`<text x="${g.x}" y="${pad.t - 6}" fill="${colOf(g.events[0].kind)}" text-anchor="middle" font-size="10">${esc(g.label)}</text>`);
  parts.push(`<text x="${pad.l}" y="${height - 22}" fill="#9aa7a0">Red line: smoothed BPM. Dashed: calibrated baseline. Dots: heartbeat ring size (right axis; orange = voice).</text>`);
  parts.push(`<text x="${pad.l}" y="${height - 7}" fill="#9aa7a0">Tags: a guard heard you (HEART, VOICE) or saw you (SEEN; PRACTICE = practice mode warning). Orange band: pulse lost.</text>`);
  parts.push("</svg>");
  return parts.join("\n");
}

/** Every session's latency stages as box-and-whisker rows (10th, 50th, 90th percentile). */
export function latencySvg(sessions, { width = 900 } = {}) {
  const stages = [["sdkToServer", "SDK frame → server"], ["serverToGame", "server → game applies"], ["reaction", "game applies → next ring"], ["endToEnd", "SDK frame → ring"]];
  const rows = [];
  for (const s of sessions) for (const [key, label] of stages) {
    const v = s.series.latency[key];
    if (v.length) rows.push({ label: `${s.player}${s.synthetic ? " (synthetic)" : ""} · ${label}`, q: [0.1, 0.5, 0.9].map((q) => quantile(v, q)) });
  }
  const rowH = 26;
  const height = 60 + rows.length * rowH;
  const pad = { l: 300, r: 30 };
  const maxV = Math.max(100, ...rows.map((r) => r.q[2]));
  const x = (v) => pad.l + (v / maxV) * (width - pad.l - pad.r);
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" ${FONT}>`,
    `<rect width="${width}" height="${height}" fill="#0b1210"/>`,
    `<text x="14" y="22" fill="#f4e6c7" font-weight="bold">Signal latency, ms (bar: 10th–90th percentile, tick: median)</text>`];
  rows.forEach((r, i) => {
    const cy = 46 + i * rowH;
    parts.push(`<text x="${pad.l - 8}" y="${cy + 4}" fill="#d8cdb4" text-anchor="end">${esc(r.label)}</text>`);
    parts.push(`<rect x="${x(r.q[0])}" y="${cy - 6}" width="${Math.max(2, x(r.q[2]) - x(r.q[0]))}" height="12" fill="#5eead4" opacity="0.45"/>`);
    parts.push(`<line x1="${x(r.q[1])}" x2="${x(r.q[1])}" y1="${cy - 8}" y2="${cy + 8}" stroke="#f4e6c7" stroke-width="2"/><text x="${x(r.q[2]) + 6}" y="${cy + 4}" fill="#9aa7a0">${Math.round(r.q[1])}</text>`);
  });
  parts.push("</svg>");
  return parts.join("\n");
}

/** Heartbeat ring size against BPM above baseline, every ring of every session. */
export function ringScatterSvg(sessions, { width = 520, height = 360 } = {}) {
  const pts = sessions.flatMap((s) => s.series.rings.filter((r) => r.kind === "heartbeat" && Number.isFinite(r.delta) && Number.isFinite(r.m)));
  const pad = { l: 50, r: 20, t: 34, b: 40 };
  const w = width - pad.l - pad.r;
  const h = height - pad.t - pad.b;
  const dLo = Math.min(-5, ...pts.map((p) => p.delta));
  const dHi = Math.max(20, ...pts.map((p) => p.delta));
  const mHi = Math.max(5, ...pts.map((p) => p.m));
  const x = (d) => pad.l + ((d - dLo) / (dHi - dLo)) * w;
  const y = (m) => pad.t + h - (m / mHi) * h;
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" ${FONT}>`,
    `<rect width="${width}" height="${height}" fill="#0b1210"/>`,
    `<text x="14" y="22" fill="#f4e6c7" font-weight="bold">Heartbeat ring size vs BPM above baseline</text>`,
    `<line x1="${pad.l}" x2="${pad.l + w}" y1="${pad.t + h}" y2="${pad.t + h}" stroke="#7c8aa5"/><line x1="${pad.l}" x2="${pad.l}" y1="${pad.t}" y2="${pad.t + h}" stroke="#7c8aa5"/>`,
    `<text x="${pad.l + w / 2}" y="${height - 8}" fill="#9aa7a0" text-anchor="middle">BPM above calibrated baseline</text>`,
    `<text x="14" y="${pad.t + h / 2}" fill="#9aa7a0" transform="rotate(-90 14 ${pad.t + h / 2})" text-anchor="middle">ring radius (m)</text>`];
  for (let d = Math.ceil(dLo / 5) * 5; d <= dHi; d += 5) parts.push(`<text x="${x(d)}" y="${pad.t + h + 16}" fill="#9aa7a0" text-anchor="middle">${d}</text>`);
  for (let m = 0; m <= mHi; m += Math.max(1, Math.round(mHi / 5))) parts.push(`<text x="${pad.l - 6}" y="${y(m) + 4}" fill="#9aa7a0" text-anchor="end">${m}</text>`);
  for (const p of pts) parts.push(`<circle cx="${x(p.delta)}" cy="${y(p.m)}" r="2.5" fill="#fb7185" opacity="0.6"/>`);
  parts.push("</svg>");
  return parts.join("\n");
}
