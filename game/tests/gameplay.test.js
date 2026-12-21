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
  for (const [name, width, height] of [
    ["iona-directions.webp", 1440, 960], ["iona-direction-gaits.webp", 960, 1280], ["iona-rear-quarter.webp", 720, 640],
    ["iona-walk-front.webp", 1920, 960], ["iona-walk-rear.webp", 1920, 640],
    ["iona-night-walk-rear.webp", 2176, 724],
    ["iona-sneak-front.webp", 1920, 960], ["iona-sneak-rear.webp", 2176, 724],
  ]) {
    const image = await readFile(new URL(`../public/assets/${name}`, import.meta.url));
    assert.equal(image.toString("ascii", 8, 16), "WEBPVP8L");
    const dimensions = image.readUInt32LE(21); // VP8L packs width−1, height−1 and alpha flag.
    assert.deepEqual([(dimensions & 0x3fff) + 1, ((dimensions >>> 14) & 0x3fff) + 1], [width, height]);
    assert.ok(dimensions & (1 << 28), "the sprite atlas has transparency");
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
  const canvasEvents = {};
  const canvas = {
    getContext: () => context,
    style: {},
    addEventListener(type, fn) { canvasEvents[type] = fn; },
    // Shown at half size on the page, so mouse positions must be scaled back up.
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 422 }),
  };
  const browser = {};
  const browserEvents = {};
  const documentEvents = {};
  const menuEvents = {};
  const startButton = { addEventListener(type, fn) { menuEvents.start = fn; }, focus() { this.focused = true; } };
  const pauseMenu = {
    addEventListener(type, fn) { menuEvents[type] = fn; },
    showModal() { this.open = true; },
    close() { this.open = false; },
  };
  const menu = {
    "#start-game": startButton,
    "#pause-menu": pauseMenu,
    "#pause-game": { addEventListener(type, fn) { menuEvents.pause = fn; } },
    "#resume-game": { addEventListener(type, fn) { menuEvents.resume = fn; } },
    "#quit-game": { addEventListener(type, fn) { menuEvents.quit = fn; } },
  };
  t.mock.method(Sound.prototype, "unlock", () => {});
  t.mock.method(Sound.prototype, "heartbeat", () => {});
  Object.assign(globalThis, {
    window: browser,
    document: {
      getElementById: () => canvas,
      createElement: () => canvas,
      querySelector: (selector) => menu[selector],
      addEventListener(type, fn) { documentEvents[type] = fn; },
    },
    location: { protocol: "http:", host: "localhost" },
    WebSocket: class {},
    Image: class {
      naturalWidth = 1536;
      naturalHeight = 1024;
    },
    addEventListener(type, fn) { browserEvents[type] = fn; },
    requestAnimationFrame() {},
  });
  await import("../public/src/game.js");
  const { state, tracker, press, step, loadLevel, keys } = browser.__hb;
  tracker.push(72, 0.9, performance.now());
  tracker.baseline = 72;
  loadLevel(0);
  assert.equal(startButton.hidden, true);
  assert.equal(menu["#pause-game"].hidden, false);
  press("enter");
  step(0.02);
  const { tutorial } = browser.__hb;
  assert.equal(tutorial.step?.id, "move", "chapter I opens with the training prompts");
  assert.ok(!stageDraws.some(([image]) => image.src?.endsWith("/assets/iona-field.png")),
    "the gameplay view does not repeat Iona in a footer portrait");
  assert.equal(state.perspective, "third");
  assert.ok(!stageDraws.some(([image]) => image.src?.endsWith("/assets/view-iona.png")),
    "the static column portrait does not appear during gameplay");
  const isRearWalk = ([image]) => image.src?.endsWith("/assets/iona-night-walk-rear.webp");
  assert.ok(artDraws.some((draw) => isRearWalk(draw) && draw[1] === 0),
    "the chase camera shows Iona's standing back pose");
  assert.ok([...artDraws, ...stageDraws].some(([image]) => image.src?.endsWith("/assets/roman-night-materials.webp")),
    "the raycast corridor uses the painted material atlas");
  const playTime = state.cur.time;
  press("h");
  keys.add("w");
  step(0.1);
  keys.delete("w");
  assert.equal(state.controlsOpen, true);
  assert.equal(pauseMenu.open, true);
  assert.equal(state.cur.time, playTime, "opening controls pauses the level");
  assert.equal(state.player.x, 60);
  press("escape");
  assert.equal(state.controlsOpen, false);
  assert.equal(pauseMenu.open, false);
  assert.equal(state.mode, "play");
  press("escape");
  assert.equal(state.controlsOpen, true, "Escape pauses the mission");
  press("escape");
  assert.equal(state.mode, "play");
  keys.add("w");
  state.escape = 12;
  document.hidden = true;
  documentEvents.visibilitychange();
  assert.equal(state.controlsOpen, true, "hiding the tab pauses during an escape");
  assert.equal(keys.size, 0, "pausing clears held movement keys");
  step(0.2);
  assert.equal(state.escape, 12, "the escape clock is frozen while paused");
  document.hidden = false;
  documentEvents.visibilitychange();
  assert.equal(state.controlsOpen, true, "returning to the tab waits for an explicit resume");
  menuEvents.resume();
  browserEvents.keydown({ key: "w", repeat: true });
  assert.equal(keys.has("w"), false, "a held key must be released and pressed again after resume");
  browserEvents.keydown({ key: "Tab", preventDefault() { assert.fail("Tab must retain native focus navigation"); } });
  keys.delete("tab");
  state.escape = 0;
  keys.add("arrowright");
  step(0.1);
  keys.delete("arrowright");
  assert.ok(state.player.heading > 0, "arrow keys turn the chase view");
  assert.equal(state.player.x, 60, "turning does not move Iona");
  keys.add("w");
  step(0.11);
  const walk = artDraws.findLast(isRearWalk);
  assert.ok(state.player.x > 60 && walk && walk[1] >= walk[3] * 2 && walk[2] === 0, "walking moves Iona and selects a walking frame");
  step(0.14);
  const nextFrame = artDraws.findLast(isRearWalk);
  assert.notEqual(nextFrame[1], walk[1], "movement advances the gait animation");
  keys.add("shift");
  step(0.07);
  const sneak = artDraws.at(-1);
  assert.match(sneak[0].src, /\/assets\/iona-sneak-rear\.webp$/);
  assert.ok(sneak[1] >= sneak[3] * 2 && sneak[2] === 0, "sneaking uses the rear cycle");
  keys.delete("w");
  keys.delete("shift");
  step(0.4); // speed eases out over a moment before she stands still
  assert.ok(isRearWalk(artDraws.at(-1)));
  assert.equal(artDraws.at(-1)[1], 0);
  state.player.facingAngle = state.player.facingTarget = state.player.heading + Math.PI / 2;
  step(0.02);
  const profile = artDraws.at(-1);
  assert.ok(profile[0].src.endsWith("/assets/iona-walk-front.webp"), "the chase renderer shows the new profile");
  assert.equal(profile[1], 0, "standing uses the idle column");
  assert.equal(profile[2], profile[4], "right-facing profile uses the second row");
  browser.__hb.updateSettings({ view: "overhead" }); // the view is a setting now, not a key
  assert.equal(state.perspective, "overhead");
  Object.assign(state.player, { facingAngle: Math.PI / 2, facingTarget: Math.PI / 2 });
  step(0.02);
  const south = artDraws.at(-1);
  assert.match(south[0].src, /\/assets\/iona-walk-front\.webp$/);
  assert.equal(south[2], 0, "the overhead character uses the front row when facing south");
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
  // Hovering a card lights it up; the arrow keys keep working from there; a click picks.
  const cardPoint = (index) => ({ clientX: (1280 / 2 + 15 + (index - 1) * 262) / 2, clientY: 200 });
  canvasEvents.mousemove(cardPoint(0));
  assert.equal(state.tarotFocus, 0);
  assert.equal(canvas.style.cursor, "pointer");
  canvasEvents.mousemove({ clientX: 5, clientY: 5 });
  assert.equal(state.tarotFocus, 0, "leaving the cards keeps the last focus");
  press("arrowright");
  press("arrowright");
  assert.equal(state.tarotFocus, 2);
  canvasEvents.click(cardPoint(2));
  assert.equal(state.levelIndex, 1);
  assert.deepEqual(state.tarot, [chosen]);
  assert.equal(tutorial.active, false, "the training stays in chapter I");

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
  menuEvents.pause();
  menuEvents.quit();
  assert.equal(state.mode, "title");
  assert.equal(pauseMenu.open, false);
  assert.equal(startButton.hidden, false);
  assert.equal(startButton.focused, true);
  menuEvents.start();
  assert.equal(state.mode, "calibrate", "the title button starts the same calibration as Enter");
});
