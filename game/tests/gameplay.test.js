import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Sound } from "../public/src/audio.js";
import { TAROT } from "../public/src/heartbeat.js";

test("the tarot and field illustrations are shipped with the game", async () => {
  const [atlas, stage, field] = await Promise.all(["tarot-portraits.png", "tarot-stage.png", "iona-field.png"].map((file) =>
    readFile(new URL(`../public/assets/${file}`, import.meta.url))));
  for (const image of [atlas, stage, field]) assert.equal(image.toString("ascii", 1, 4), "PNG");
  for (const name of ["view-textures.png", "view-guard.png", "iona-idle.png", "iona-gaits.png", "view-canopy.png"]) {
    const image = await readFile(new URL(`../public/assets/${name}`, import.meta.url));
    assert.equal(image.toString("ascii", 1, 4), "PNG");
  }
  const tileWidth = atlas.readUInt32BE(16) / 3;
  const tileHeight = atlas.readUInt32BE(20) / 2;
  assert.ok(Math.abs(tileWidth - tileHeight) <= 1, "the atlas has six square cells within a pixel of rounding");
});

test("a queued attack plays on the wave's beat, renders a stunned guard, and leads to a tarot reward", async (t) => {
  const gradient = { addColorStop() {} };
  const artDraws = [];
  const stageDraws = [];
  const context = new Proxy({
    createRadialGradient: () => gradient,
    createLinearGradient: () => gradient,
    measureText: (str) => ({ width: String(str).length * 7 }),
    drawImage(...args) {
      if (args.length === 9) artDraws.push(args);
      if (args.length === 5) stageDraws.push(args);
    },
  }, {
    get(target, key) { return target[key] ?? (() => {}); },
  });
  const canvas = { getContext: () => context };
  const browser = {};
  t.mock.method(Sound.prototype, "heartbeat", () => {});
  Object.assign(globalThis, {
    window: browser,
    document: { getElementById: () => canvas, createElement: () => canvas },
    location: { protocol: "http:", host: "localhost" },
    WebSocket: class {},
    Image: class {
      naturalWidth = 1536;
      naturalHeight = 1024;
    },
    addEventListener() {},
    requestAnimationFrame() {},
  });
  await import("../public/src/game.js");
  const { state, tracker, press, step, loadLevel, keys } = browser.__hb;
  tracker.push(72, 0.9, performance.now());
  tracker.baseline = 72;
  loadLevel(0);
  press("enter");
  step(0.02);
  assert.ok(!stageDraws.some(([image]) => image.src?.endsWith("/assets/iona-field.png")),
    "the gameplay view does not repeat Iona in a footer portrait");
  assert.equal(state.perspective, "third");
  assert.ok(!stageDraws.some(([image]) => image.src?.endsWith("/assets/view-iona.png")),
    "the static column portrait does not appear during gameplay");
  assert.ok(artDraws.some(([image]) => image.src?.endsWith("/assets/iona-idle.png")),
    "the chase camera shows Iona's standing back pose");
  assert.ok(artDraws.some(([image]) => image.src?.endsWith("/assets/view-textures.png")),
    "the raycast corridor uses the painted material atlas");
  const playTime = state.cur.time;
  press("h");
  keys.add("w");
  step(0.1);
  keys.delete("w");
  assert.equal(state.controlsOpen, true);
  assert.equal(state.cur.time, playTime, "opening controls pauses the level");
  assert.equal(state.player.x, 60);
  press("escape");
  assert.equal(state.controlsOpen, false);
  assert.equal(state.mode, "play");
  keys.add("arrowright");
  step(0.1);
  keys.delete("arrowright");
  assert.ok(state.player.heading > 0, "arrow keys turn the chase view");
  assert.equal(state.player.x, 60, "turning does not move Iona");
  keys.add("w");
  step(0.11);
  const walk = artDraws.filter(([image]) => image.src?.endsWith("/assets/iona-gaits.png")).at(-1);
  assert.ok(state.player.x > 60 && walk && walk[2] === 0, "walking moves Iona and selects a walking frame");
  step(0.21);
  const nextFrame = artDraws.filter(([image]) => image.src?.endsWith("/assets/iona-gaits.png")).at(-1);
  assert.notEqual(nextFrame[1], walk[1], "movement advances the gait animation");
  keys.add("shift");
  step(0.07);
  assert.ok(artDraws.filter(([image]) => image.src?.endsWith("/assets/iona-gaits.png")).at(-1)[2] > 0,
    "sneaking uses its own animation row");
  keys.delete("w");
  keys.delete("shift");
  step(0.4); // speed eases out over a moment before she stands still
  assert.ok(artDraws.at(-1)[0].src.endsWith("/assets/iona-idle.png"));
  press("v");
  assert.equal(state.perspective, "overhead");
  artDraws.length = 0;
  Object.assign(state.player, browser.__hb.level.start);
  state.charge = 0.5;
  const guard = state.guards[0];
  Object.assign(guard, { x: 120, y: 60, wait: 10 });

  press("f");
  state.heartPhase = 0;
  step(0.1);
  assert.equal(state.pulseQueued, true);
  assert.equal(guard.stunned, 0);
  state.heartPhase = 0.99;
  step(0.02);
  assert.equal(state.pulseQueued, false);
  assert.equal(guard.stunned, 0, "a fresh wave has not reached the guard");
  assert.deepEqual(Sound.prototype.heartbeat.mock.calls.at(-1).arguments, [0, true]);
  assert.ok(state.charge < 0.2);
  step(0.4);
  assert.ok(guard.stunned > 0);
  assert.ok(state.events.some(({ label }) => label === "stun"));

  Object.assign(state.player, browser.__hb.level.core);
  step(0.02);
  press("h");
  step(0.6);
  assert.equal(state.lockdown, 0, "the alarm waits while the controls are open");
  press("h");
  step(0.36);
  assert.ok(state.lockdown > 0, "the alarm starts after active play resumes");
  Object.assign(state.player, browser.__hb.level.exit);
  step(0.02);
  assert.equal(state.mode, "clear");
  assert.equal(state.tarotOffer.length, 3);
  assert.equal(state.tarotFocus, 1);
  assert.match(stageDraws.at(-1)[0].src, /\/assets\/tarot-stage\.png$/);
  assert.deepEqual(stageDraws.at(-1).slice(1), [0, 0, 1280, 844]);
  artDraws.length = 0;
  step(0.02);
  assert.equal(artDraws.length, 0, "the cards are dealt in, not shown all at once");
  step(1.5);
  assert.equal(artDraws.length, 3, "after the deal all three cards are face up");
  state.tarotOffer.forEach((card, index) => {
    const cell = TAROT.indexOf(card);
    const [image, x, y, width, height, , , cardWidth, cardHeight] = artDraws[index];
    assert.match(image.src, /\/assets\/tarot-portraits\.png$/);
    assert.equal(height, 512);
    assert.equal(y, Math.floor(cell / 3) * 512);
    assert.ok(cardHeight > cardWidth, "main art fills a portrait opening");
    assert.ok(Math.abs(width / height - cardWidth / cardHeight) < 0.001, "the art retains its proportions");
    assert.ok(Math.abs(x + width / 2 - ((cell % 3) * 512 + 256)) < 0.001, "the crop stays centered in its atlas cell");
  });
  assert.ok(artDraws[1][6] < artDraws[0][6], "the centered selection is raised");
  const chosen = state.tarotOffer[2];
  step(7, 0.1);
  assert.equal(state.mode, "clear");
  press("arrowright");
  assert.equal(state.tarotFocus, 2);
  press("enter");
  assert.equal(state.levelIndex, 1);
  assert.deepEqual(state.tarot, [chosen]);

  press("enter");
  state.guards = [];
  Object.assign(state.player, browser.__hb.level.core);
  step(0.02);
  Object.assign(state.player, browser.__hb.level.exit);
  step(0.02);
  assert.equal(state.mode, "clear");
  assert.equal(state.tarotFocus, 1);
  assert.equal(artDraws.at(-1)[7], 54, "the previous pick is drawn as a run thumbnail");
  press("arrowleft");
  press("arrowleft");
  assert.equal(state.tarotFocus, 2);
  const quickPick = state.tarotOffer[0];
  press("1");
  assert.equal(state.levelIndex, 1, "a face-down card cannot be picked yet");
  step(1.5); // let the three cards deal in and turn over
  press("1");
  assert.equal(state.levelIndex, 2);
  assert.deepEqual(state.tarot, [chosen, quickPick]);
});
