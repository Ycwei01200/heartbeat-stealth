// Technical validation from session recordings: a Markdown report (signal latency, signal
// reliability, heart rate response, detection triggers, player testing, failure handling) and
// SVG charts. Reads game/recordings/*.jsonl unless files are given.
//
//   cd game && npm run analyze                         every recording in game/recordings
//   cd game && npm run analyze -- a.jsonl b.jsonl      just these
//   cd game && npm run analyze -- --out ../docs/validation recordings/*.jsonl

import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readRecording } from "../session-log.js";
import { analyzeSession, latencySvg, reportMarkdown, ringScatterSvg, timelineSvg } from "../validation.js";

const GAME = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const outIndex = args.indexOf("--out");
const outDir = path.resolve(outIndex >= 0 ? args[outIndex + 1] : path.join(GAME, "recordings", "analysis"));
let files = args.filter((a, i) => a !== "--out" && i !== outIndex + 1 && a.endsWith(".jsonl"));
if (!files.length) {
  const dir = path.join(GAME, "recordings");
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort().map((f) => path.join(dir, f));
  } catch {
    files = [];
  }
}
if (!files.length) {
  console.error("No recordings found. Record one with:  npm run record -- --player A   (see README, Technical validation)");
  process.exit(1);
}

const sessions = files.map((file) => ({ file: path.basename(file), ...analyzeSession(readRecording(file)) }))
  .filter((s) => s.reliability.readings > 0);
if (!sessions.length) {
  console.error("The recordings have no pulse readings in them.");
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
const charts = [];
writeFileSync(path.join(outDir, "latency.svg"), latencySvg(sessions));
charts.push({ title: "Signal latency", file: "latency.svg" });
writeFileSync(path.join(outDir, "rings.svg"), ringScatterSvg(sessions));
charts.push({ title: "Ring size vs BPM above baseline", file: "rings.svg" });
sessions.forEach((s, i) => {
  const name = `timeline-${i + 1}-${s.player}.svg`;
  writeFileSync(path.join(outDir, name), timelineSvg(s));
  charts.push({ title: `${s.player} over time`, file: name });
});
const report = reportMarkdown(sessions, { charts });
writeFileSync(path.join(outDir, "report.md"), report);
writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(sessions.map(({ series, ...rest }) => rest), null, 2));
console.log(`${sessions.length} session(s) analysed${sessions.some((s) => s.synthetic) ? " (some are SYNTHETIC examples)" : ""}.`);
console.log(`Report: ${path.join(outDir, "report.md")}`);
console.log(`Charts: ${charts.map((c) => c.file).join(", ")}`);
