// The run report: the numbers a write-up needs ("the alarm raised my pulse by 14 bpm and it took
// 23 s to come back"), computed from what the game already records. Pure, so it can be tested.

const round1 = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);

function valueAt(history, tMs) {
  let last = null;
  for (const h of history) {
    if (h.tMs > tMs) break;
    last = h;
  }
  return last?.smoothed ?? null;
}

/**
 * @param {object} run
 * @param {{tMs:number, raw:number, smoothed:number}[]} run.history pulse readings
 * @param {{tMs:number, rpm:number}[]} run.breathing breathing readings
 * @param {{tMs:number, label:string}[]} run.events
 * @param {number} run.startMs
 * @param {number} run.endMs
 * @param {number} run.calibratedBaseline
 * @param {object[]} run.levels per-level stats from the game
 * @param {string} run.source "Live camera", "Sample pulse" or a replay ("Replay of a recorded session")
 */
export function buildReport({ history = [], breathing = [], events = [], startMs, endMs, calibratedBaseline, levels = [], source }) {
  const inRun = (t) => t >= startMs && t <= endMs;
  const pulse = history.filter((h) => inRun(h.tMs));
  const breaths = breathing.filter((b) => inRun(b.tMs));
  const smoothed = pulse.map((h) => h.smoothed).filter(Number.isFinite);
  const gaps = pulse.slice(1).map((h, i) => (h.tMs - pulse[i].tMs) / 1000);
  const baseline = calibratedBaseline ?? null;

  const alarms = events.filter((e) => e.label === "ALARM" && inRun(e.tMs)).map((e) => {
    const at = valueAt(pulse, e.tMs);
    const window = pulse.filter((h) => h.tMs >= e.tMs && h.tMs <= e.tMs + 20000);
    const peak = window.reduce((best, h) => (h.smoothed > (best?.smoothed ?? -Infinity) ? h : best), null);
    let recovered = null;
    if (peak && baseline != null) {
      const back = pulse.find((h) => h.tMs > peak.tMs && h.smoothed <= baseline + 5);
      if (back) recovered = (back.tMs - e.tMs) / 1000;
    }
    return {
      atSecond: round1((e.tMs - startMs) / 1000),
      bpmAtAlarm: round1(at),
      peakBpm: round1(peak?.smoothed),
      riseBpm: round1(peak && at != null ? peak.smoothed - at : null),
      secondsBackToBaseline: round1(recovered),
    };
  });

  const simulated = /sample|synthetic/i.test(String(source ?? "")); // a replayed real session is real data
  const guardReport = events
    .filter((e) => GUARD_EVENTS.includes(e.label) && e.detail && inRun(e.tMs))
    .map((e) => guardEntry(e, startMs, simulated));

  const count = (label) => events.filter((e) => e.label === label && inRun(e.tMs)).length;
  const sum = (key) => levels.reduce((total, l) => total + (Number(l[key]) || 0), 0);
  return {
    source,
    durationSeconds: round1((endMs - startMs) / 1000),
    baselineBpm: round1(baseline),
    pulse: {
      readings: pulse.length,
      averageSecondsBetweenReadings: round1(gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null),
      longestGapSeconds: round1(gaps.length ? Math.max(...gaps) : null),
      averageBpm: round1(smoothed.length ? smoothed.reduce((a, b) => a + b, 0) / smoothed.length : null),
      highestBpm: round1(smoothed.length ? Math.max(...smoothed) : null),
      lowestBpm: round1(smoothed.length ? Math.min(...smoothed) : null),
    },
    breathing: {
      readings: breaths.length,
      averagePerMinute: round1(breaths.length ? breaths.reduce((a, b) => a + b.rpm, 0) / breaths.length : null),
      slowestPerMinute: round1(breaths.length ? Math.min(...breaths.map((b) => b.rpm)) : null),
    },
    alarms,
    timesSpotted: count("caught"),
    guardsHeardYourHeartbeat: count("heard"),
    secondsVanished: round1(sum("invisibleTime")),
    secondsChargingOnSlowBreath: round1(sum("slowBreathTime")),
    levels: levels.map((l) => ({ name: l.name, seconds: round1(l.time), calmScore: l.score, spotted: l.caught })),
    guardReport,
  };
}

/** Events that go in the guard report: a guard heard you, you were caught, or a practice warning. */
export const GUARD_EVENTS = ["heard", "caught", "warned"];

/**
 * One guard report line as numbers. `e.detail` is what the game stored at the moment:
 * { kind: "heartbeat" | "voice" | "spotted" | "doors", level, guard, bpm, deltaBpm, pulseLost,
 *   ringMetres, distanceMetres }. Simulated runs are marked, so a sample run is never mistaken
 * for a real player's pulse.
 */
function guardEntry(e, startMs, simulated) {
  const d = e.detail;
  return {
    atSecond: round1((e.tMs - startMs) / 1000),
    what: e.label === "heard" ? (d.kind === "voice" ? "heard you speak" : "heard your heartbeat")
      : d.kind === "doors" ? "doors sealed" : "spotted you",
    practice: e.label === "warned",
    level: d.level ?? null,
    guard: d.guard ?? null,
    bpm: round1(d.bpm),
    deltaBpm: round1(d.deltaBpm),
    pulseLost: Boolean(d.pulseLost),
    ringMetres: round1(d.ringMetres),
    distanceMetres: round1(d.distanceMetres),
    simulated,
  };
}

const signed = (v) => (v > 0 ? `+${v}` : v === 0 ? "±0" : `${v}`);

/**
 * A guard report entry in two halves: what happened, and the numbers.
 * { when: "12.4 s · Stabian Baths", who: "guard B heard your heartbeat", numbers: "96 bpm (+14) · ring 5.2 m · 4.1 m away" }
 */
export function guardLineParts(g) {
  const who = g.what === "doors sealed" ? "the doors sealed" : `${g.guard ?? "a guard"} ${g.what}`;
  const when = [`${g.atSecond} s`, g.level].filter(Boolean).join(" · ");
  const numbers = [];
  if (g.pulseLost) numbers.push("pulse lost, counted as tense");
  else if (g.bpm != null) numbers.push(`${g.bpm} bpm${g.deltaBpm != null ? ` (${signed(g.deltaBpm)})` : ""}`);
  if (g.ringMetres != null) numbers.push(`ring ${g.ringMetres} m`);
  if (g.distanceMetres != null) numbers.push(`${g.distanceMetres} m away`);
  return { when, who: g.practice ? `practice: ${who}` : who, numbers: numbers.join(" · "), tag: guardTag(g) };
}

/** A one-word kind label, so entries can be told apart without relying on colour. */
export function guardTag(g) {
  if (g.practice) return "PRACTICE";
  return { "heard your heartbeat": "HEART", "heard you speak": "VOICE", "spotted you": "SEEN", "doors sealed": "DOORS" }[g.what] ?? "GUARD";
}

/**
 * One readable line for a guard report entry, e.g.
 * "12.4 s · Stabian Baths · guard B heard your heartbeat · 96 bpm (+14) · ring 5.2 m · 4.1 m away"
 */
export function guardLine(g) {
  const { when, who, numbers } = guardLineParts(g);
  return [when, who, numbers].filter(Boolean).join(" · ") + (g.simulated ? " · simulated" : "");
}

/** Counts for a one-line summary: how often guards heard your heart, your voice, and saw you. */
export function guardSummary(report = []) {
  const real = report.filter((g) => !g.practice);
  return {
    heartbeat: real.filter((g) => g.what === "heard your heartbeat").length,
    voice: real.filter((g) => g.what === "heard you speak").length,
    spotted: real.filter((g) => g.what === "spotted you").length,
    doors: real.filter((g) => g.what === "doors sealed").length,
    practice: report.length - real.length,
  };
}

/** A few plain sentences for the write-up. */
export function reportSentences(r) {
  const lines = [`${r.source} run, ${r.durationSeconds} s, calm baseline ${r.baselineBpm ?? "--"} bpm.`];
  lines.push(`${r.pulse.readings} pulse readings, one every ${r.pulse.averageSecondsBetweenReadings ?? "--"} s on average (longest gap ${r.pulse.longestGapSeconds ?? "--"} s).`);
  for (const a of r.alarms) {
    lines.push(`Alarm at ${a.atSecond} s: ${a.bpmAtAlarm} → ${a.peakBpm} bpm (${a.riseBpm > 0 ? "+" : ""}${a.riseBpm}), back near baseline after ${a.secondsBackToBaseline ?? "--"} s.`);
  }
  lines.push(`Spotted ${r.timesSpotted}×, guards heard the heartbeat ${r.guardsHeardYourHeartbeat}×, vanished for ${r.secondsVanished} s.`);
  for (const g of r.guardReport ?? []) lines.push(`Guard report: ${guardLine(g)}.`);
  if (r.breathing.readings) lines.push(`Breathing averaged ${r.breathing.averagePerMinute}/min (slowest ${r.breathing.slowestPerMinute}); slow breathing sped up charging for ${r.secondsChargingOnSlowBreath} s.`);
  return lines;
}
