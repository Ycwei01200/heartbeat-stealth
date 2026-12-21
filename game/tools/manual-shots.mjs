// Renders the field manual's pictures (public/assets/manual/*.webp) from the real game code.
//
// The game runs headless on @napi-rs/canvas with the simulated sample pulse; each scene is set
// up through the same debug handle the tests use (window.__hb) and saved as one frame. The
// cinematic WebGL grade is not available headless, so these frames show the plain 2D look.
// Two pages reuse browser captures from docs/screenshots (also taken on the sample pulse).
//
//   cd game && npm i --no-save @napi-rs/canvas sharp && node tools/manual-shots.mjs
//
// The two packages are only needed to make the pictures, not to play or test the game.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const GAME = new URL("../", import.meta.url);
const OUT = new URL("../public/assets/manual/", import.meta.url);
const SCREENSHOTS = new URL("../../docs/screenshots/", import.meta.url);
const SIZE = { width: 960, height: 633 }; // the 1280 × 844 game frame at three quarters
const FROM_SCREENSHOTS = { move: "garden-first-look.jpg", rings: "gameplay.jpg" };
const SCENES = ["sneak", "vanish", "pulse", "pebbles", "alarm", "signals"];

async function boot() {
  const { createCanvas, Image: CanvasImage } = await import("@napi-rs/canvas");
  const hud = createCanvas(1280, 844);
  Object.assign(hud, { style: {}, addEventListener() {}, focus() {} });
  class Img extends CanvasImage {
    set src(url) {
      this._src = url;
      super.src = readFileSync(fileURLToPath(url));
    }
    get src() {
      return this._src;
    }
  }
  const memory = { "heartbeat-stealth.tutorialDone": "1" };
  const localStorage = { getItem: (k) => memory[k] ?? null, setItem: (k, v) => { memory[k] = String(v); } };
  const browser = { localStorage, matchMedia: () => ({ matches: false }) };
  Object.assign(globalThis, {
    window: browser,
    localStorage,
    document: {
      getElementById: (id) => (id === "game" ? hud : null), // no #post canvas: no WebGL grade
      createElement: () => Object.assign(createCanvas(1280, 844), { style: {} }),
      querySelector: () => undefined,
      addEventListener() {},
    },
    location: { protocol: "http:", host: "localhost", search: "" },
    WebSocket: class { constructor() { setTimeout(() => this.onerror?.(), 0); } close() {} },
    Image: Img,
    addEventListener() {},
    requestAnimationFrame() {},
  });
  await import(new URL("public/src/game.js", GAME));
  await new Promise((resolve) => setTimeout(resolve, 400)); // let the art decode
  return { hb: browser.__hb, hud };
}

/** Sets up one scene in a fresh game and returns the frame as PNG. */
async function render(scene) {
  const { hb, hud } = await boot();
  const { state } = hb;
  const p = state.player;
  const ahead = (d, side = 0) => ({
    x: p.x + Math.cos(p.heading) * d - Math.sin(p.heading) * side,
    y: p.y + Math.sin(p.heading) * d + Math.cos(p.heading) * side,
  });
  hb.press("t"); // sample run
  hb.step(8); // calibration
  hb.press("enter"); // skip the chapter card
  hb.step(0.3);
  if (scene === "sneak") {
    hb.keys.add("w");
    hb.keys.add("shift");
    hb.step(1.2);
    state.pings = []; // wait for a ring sent while sneaking
    for (let t = 0; t < 4 && !state.pings.some((w) => w.age >= 0.3); t += 1 / 30) hb.step(1 / 30);
  } else if (scene === "vanish") {
    hb.keys.add("w");
    hb.step(1.2);
    hb.keys.delete("w");
    state.charge = 0.85;
    hb.keys.add(" ");
    hb.step(1);
  } else if (scene === "pulse") {
    hb.keys.add("w");
    hb.step(1);
    hb.keys.delete("w");
    hb.step(0.5);
    const guard = state.guards.find((g) => g.constructor.name === "Guard" && !g.dormant);
    for (const other of state.guards) if (other !== guard && other.constructor.name === "Guard") other.x = -999;
    Object.assign(guard, ahead(75, 12), { angle: p.heading, wait: 10 });
    state.charge = 0.9;
    hb.press("f");
    for (let i = 0; i < 90 && !(guard.stunned > 0); i++) hb.step(1 / 30);
    hb.step(0.15);
  } else if (scene === "pebbles") {
    hb.keys.add("w");
    hb.step(1.5);
    hb.keys.delete("w");
    hb.step(0.4);
    hb.keys.add("q");
    hb.step(0.4);
    hb.release("q");
    hb.step(0.95);
  } else if (scene === "alarm") {
    Object.assign(p, hb.level.core);
    hb.step(0.65);
  } else if (scene === "signals") {
    hb.keys.add("w");
    hb.step(2);
  }
  return hud.toBuffer("image/png");
}

const scene = process.argv[2];
if (scene) {
  process.stdout.write((await render(scene)).toString("base64"));
} else {
  const sharp = (await import("sharp")).default;
  mkdirSync(OUT, { recursive: true });
  const save = async (name, input, crop) => {
    let image = sharp(input);
    if (crop) image = image.extract(crop);
    const webp = await image.resize(SIZE.width, SIZE.height, { fit: "cover" }).webp({ quality: 78 }).toBuffer();
    writeFileSync(new URL(`${name}.webp`, OUT), webp);
    console.log(`${name}.webp  ${webp.length} bytes`);
  };
  for (const [name, file] of Object.entries(FROM_SCREENSHOTS)) await save(name, fileURLToPath(new URL(file, SCREENSHOTS)));
  for (const name of SCENES) {
    // A fresh process per scene: game.js keeps its state at module level.
    const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), name], { maxBuffer: 64 << 20, encoding: "utf8" });
    if (run.status !== 0) throw new Error(`${name}: ${run.stderr}`);
    const png = Buffer.from(run.stdout, "base64");
    // The signals page shows the top-left corner of the HUD, enlarged.
    await save(name, png, name === "signals" ? { left: 0, top: 0, width: 640, height: 422 } : undefined);
  }
}
