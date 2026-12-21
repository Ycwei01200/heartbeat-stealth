import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Sound } from "../public/src/audio.js";
import { Guard, Camera } from "../public/src/guard.js";
import { Level } from "../public/src/level.js";
import { createWave, ringReach, waveReaches } from "../public/src/heartbeat.js";
import { freshness, LIGHT_LIMITS } from "../public/src/signals.js";
import { buildManual, MANUAL_PAGES } from "../public/src/manual.js";
import {
  chapterOpen, DEFAULT_SETTINGS, DIFFICULTIES, difficultyOf, loadSettings, loadUnlocked, normalizeSettings,
  reduceMotion, saveSettings, SETTINGS_KEY, unlockAfter, UNLOCK_KEY,
} from "../public/src/settings.js";

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
  };
}

test("Normal difficulty is the game exactly as tuned", () => {
  assert.deepEqual(
    [DIFFICULTIES.normal.ring, DIFFICULTIES.normal.hearing, DIFFICULTIES.normal.sight, DIFFICULTIES.normal.charge], [1, 1, 1, 1]);
  assert.ok(DIFFICULTIES.easy.ring < 1 && DIFFICULTIES.easy.sight < 1 && DIFFICULTIES.easy.charge > 1);
  assert.ok(DIFFICULTIES.hard.ring > 1 && DIFFICULTIES.hard.sight > 1 && DIFFICULTIES.hard.charge < 1);
  assert.equal(difficultyOf({ difficulty: "nonsense" }), DIFFICULTIES.normal);
});

test("the heartbeat ring reach matches the original formula", () => {
  for (const stress of [0, 0.3, 1]) {
    for (const [moving, sneaking, motion] of [[false, false, 0.6], [true, false, 1.15], [true, true, 0.75]]) {
      for (const moon of [false, true]) {
        const old = (45 + 165 * stress) * motion * (moon ? 0.75 : 1) * 0.6;
        assert.ok(Math.abs(ringReach(stress, { moving, sneaking, moon, breathScale: 0.6 }) - old) < 1e-9);
      }
    }
  }
  assert.ok(Math.abs(ringReach(0.5, { moving: true, difficulty: 1.2 }) - (45 + 82.5) * 1.15 * 1.2) < 1e-9);
});

test("guard hearing scales how far into a ring a guard still hears it; stuns ignore it", () => {
  const guard = { x: 100, y: 0 };
  const ring = createWave({ x: 0, y: 0 }, 110);
  ring.age = 1;
  assert.equal(waveReaches(ring, guard, true, 0, 0.85), false, "Easy: 100 is past 110 × 0.85");
  const normal = createWave({ x: 0, y: 0 }, 110);
  normal.age = 1;
  assert.equal(waveReaches(normal, guard, true, 0, 1), true);
  const stun = createWave({ x: 0, y: 0 }, 110, 1.8);
  stun.age = 1;
  assert.equal(waveReaches(stun, guard, true, 0, 0.85), true, "a heart pulse is not weakened by Easy hearing");
});

test("guard and camera sight scale with difficulty, and 1 leaves them unchanged", () => {
  const level = new Level(0);
  const guard = new Guard(level, level.guardDefs[0]);
  const range = guard.range(0.5);
  const fov = guard.fov;
  guard.sightScale = 1.15;
  assert.ok(Math.abs(guard.range(0.5) - range * 1.15) < 1e-9);
  assert.ok(Math.abs(guard.fov - fov * 1.15) < 1e-9);
  if (level.cameraDefs.length) {
    const camera = new Camera(level, level.cameraDefs[0]);
    const r = camera.range(0);
    camera.sightScale = 0.85;
    assert.ok(Math.abs(camera.range(0) - r * 0.85) < 1e-9);
  }
});

test("settings load with defaults, ignore broken values and survive a round trip", () => {
  const storage = memoryStorage();
  assert.deepEqual(loadSettings(storage), DEFAULT_SETTINGS);
  saveSettings(storage, { ...DEFAULT_SETTINGS, difficulty: "hard", largeText: true, motion: "reduce", blink: false });
  assert.deepEqual(loadSettings(storage), { ...DEFAULT_SETTINGS, difficulty: "hard", largeText: true, motion: "reduce", blink: false });
  storage.setItem(SETTINGS_KEY, "{not json");
  assert.deepEqual(loadSettings(storage), DEFAULT_SETTINGS);
  assert.deepEqual(normalizeSettings({ difficulty: "extreme", largeText: "yes", motion: "fast" }), DEFAULT_SETTINGS);
  assert.deepEqual(loadSettings({ getItem() { throw new Error("blocked"); } }), DEFAULT_SETTINGS);
  assert.equal(saveSettings({ setItem() { throw new Error("blocked"); } }, DEFAULT_SETTINGS), false);
});

test("the motion setting can follow the system or override it", () => {
  assert.equal(reduceMotion({ motion: "system" }, true), true);
  assert.equal(reduceMotion({ motion: "system" }, false), false);
  assert.equal(reduceMotion({ motion: "reduce" }, false), true);
  assert.equal(reduceMotion({ motion: "full" }, true), false);
});

test("chapters open one at a time, and all at once in the web demo", () => {
  const storage = memoryStorage();
  assert.equal(loadUnlocked(storage, 3), 1);
  assert.equal(chapterOpen(1, { unlocked: 1, allOpen: false }), false);
  assert.equal(chapterOpen(2, { unlocked: 1, allOpen: true }), true);
  assert.equal(unlockAfter(storage, 0, 3), 2);
  assert.equal(unlockAfter(storage, 0, 3), 2, "clearing chapter I again does not open chapter III");
  assert.equal(unlockAfter(storage, 2, 3), 3, "never more than the number of chapters");
  storage.setItem(UNLOCK_KEY, "99");
  assert.equal(loadUnlocked(storage, 3), 3);
  storage.setItem(UNLOCK_KEY, "junk");
  assert.equal(loadUnlocked(storage, 3), 1);
});

test("signal lights: fresh, late or off for each signal", () => {
  assert.equal(freshness(1, LIGHT_LIMITS.heart), "fresh");
  assert.equal(freshness(5, LIGHT_LIMITS.heart), "late");
  assert.equal(freshness(Infinity, LIGHT_LIMITS.heart), "off");
  assert.equal(freshness(7, LIGHT_LIMITS.breath), "fresh", "breathing arrives every few seconds");
  assert.equal(freshness(20, LIGHT_LIMITS.blink), "late");
  assert.equal(freshness("off", LIGHT_LIMITS.blink), "off");
  assert.equal(freshness("sample", LIGHT_LIMITS.blink), "sample");
});

test("the manual has eight pages, each with a shipped picture of the right size", async () => {
  assert.equal(MANUAL_PAGES.length, 8);
  assert.equal(new Set(MANUAL_PAGES.map((p) => p.id)).size, 8);
  for (const page of MANUAL_PAGES) {
    assert.ok(page.title && page.alt && page.body.length, page.id);
    const image = await readFile(new URL(`../public/${page.image}`, import.meta.url));
    assert.equal(image.toString("ascii", 0, 4), "RIFF", `${page.image} is a WebP`);
    assert.equal(image.toString("ascii", 8, 12), "WEBP");
    assert.ok(image.length < 220_000, `${page.image} is small enough for the web demo (${image.length} bytes)`);
  }
});

/** A very small stand-in for the DOM: enough for the menus to build and be clicked. */
function fakeElement(tag) {
  return {
    tag,
    children: [],
    listeners: {},
    attributes: {},
    dataset: {},
    textContent: "",
    hidden: false,
    disabled: false,
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
    addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
    setAttribute(k, v) { this.attributes[k] = String(v); },
    focus() { this.focused = true; },
    click() { (this.listeners.click ?? []).forEach((fn) => fn({})); },
  };
}

function textOf(node) {
  return [node.textContent, ...(node.children ?? []).map(textOf)].join(" ");
}

test("the manual builds its contents list and switches pages", () => {
  const doc = { createElement: fakeElement };
  const nav = fakeElement("ol");
  const view = fakeElement("article");
  const picked = [];
  const manual = buildManual(doc, { nav, view }, MANUAL_PAGES, (i) => picked.push(i));
  manual.show(0);
  assert.equal(nav.children.length, 8);
  assert.equal(manual.buttons[0].attributes["aria-current"], "page");
  manual.buttons[3].click();
  assert.equal(manual.buttons[3].attributes["aria-current"], "page");
  assert.equal(manual.buttons[0].attributes["aria-current"], "false");
  const [figure, heading] = view.children;
  assert.equal(figure.children[0].src, MANUAL_PAGES[3].image);
  assert.match(figure.children[1].textContent, /simulated sample pulse/);
  assert.equal(heading.textContent, MANUAL_PAGES[3].title);
  let prevented = false;
  manual.buttons[7].listeners.keydown[0]({ key: "ArrowDown", preventDefault() { prevented = true; } });
  assert.ok(prevented);
  assert.deepEqual(picked, [0, 3, 0], "arrow down from the last page wraps to the first");
  assert.equal(buildManual(undefined, { nav, view }), null, "no DOM: no manual, no error");
});

test("chapter select, practice mode, difficulty and settings in the running game", async (t) => {
  const gradient = { addColorStop() {} };
  const context = new Proxy({
    createRadialGradient: () => gradient,
    createLinearGradient: () => gradient,
    measureText: (str) => ({ width: String(str).length * 7 }),
  }, { get(target, key) { return target[key] ?? (() => {}); } });
  const canvas = { getContext: () => context, style: {}, addEventListener() {}, focus() {} };
  const storage = memoryStorage({
    "heartbeat-stealth.tutorialDone": "1",
    [SETTINGS_KEY]: JSON.stringify({ difficulty: "hard" }),
  });
  const browser = { localStorage: storage };
  const dialog = () => Object.assign(fakeElement("dialog"), {
    showModal() { this.open = true; },
    close() { this.open = false; },
  });
  const formElements = {
    difficulty: { value: "" }, motion: { value: "" },
    largeText: { checked: false }, highContrast: { checked: false }, blink: { checked: false }, muted: { checked: false },
  };
  const els = {
    "#pause-menu": dialog(),
    "#settings-menu": dialog(),
    "#manual-menu": dialog(),
    "#chapters-menu": dialog(),
    "#chapter-list": fakeElement("ol"),
    "#practice-mode": { checked: false },
    "#settings-form": Object.assign(fakeElement("form"), { elements: formElements }),
    "#manual-nav": fakeElement("ol"),
    "#manual-view": fakeElement("article"),
    "#title-menu": fakeElement("nav"),
    "#open-chapters": fakeElement("button"),
    "#open-settings": fakeElement("button"),
    "#start-game": fakeElement("button"),
  };
  const body = { classList: { set: new Set(), toggle(name, on) { on ? this.set.add(name) : this.set.delete(name); } } };
  t.mock.method(Sound.prototype, "unlock", () => {});
  t.mock.method(Sound.prototype, "heartbeat", () => {});
  Object.assign(globalThis, {
    window: browser,
    document: {
      body,
      getElementById: () => canvas,
      createElement: (tag) => (tag === "canvas" ? canvas : fakeElement(tag)),
      querySelector: (selector) => els[selector],
      addEventListener() {},
    },
    location: { protocol: "http:", host: "localhost", search: "" },
    WebSocket: class {},
    Image: class {},
    addEventListener() {},
    requestAnimationFrame() {},
  });
  await import("../public/src/game.js");
  const hb = browser.__hb;
  const { state, tracker, step } = hb;
  assert.equal(els["#title-menu"].hidden, false, "the title shows Chapters, Manual and Settings");
  assert.equal(els["#manual-nav"].children.length, 8, "the manual is built at start");

  // Settings: opening fills the form; a change is saved and applied at once.
  els["#open-settings"].click();
  assert.equal(state.menu, "settings");
  assert.equal(els["#settings-menu"].open, true);
  assert.equal(formElements.difficulty.value, "hard");
  Object.assign(formElements, { largeText: { checked: true }, highContrast: { checked: true }, blink: { checked: true }, muted: { checked: true } });
  formElements.motion.value = "reduce";
  els["#settings-form"].listeners.change[0]();
  assert.equal(JSON.parse(storage.data[SETTINGS_KEY]).largeText, true);
  assert.ok(body.classList.set.has("large-text") && body.classList.set.has("high-contrast"));
  assert.equal(hb.settings.muted, true);
  hb.closeMenu();
  assert.equal(state.menu, null);
  assert.equal(els["#settings-menu"].open, false);
  assert.equal(els["#open-settings"].focused, true, "focus returns to the button that opened the dialog");
  hb.updateSettings({ muted: false, largeText: false, highContrast: false, motion: "system" });

  // Chapter select: locked chapters stay shut on a laptop with a game server.
  els["#open-chapters"].click();
  const buttons = els["#chapter-list"].children.map((li) => li.children[0]);
  assert.equal(buttons.length, 3);
  assert.deepEqual(buttons.map((b) => b.disabled), [false, true, true]);
  assert.match(textOf(buttons[1]), /Locked/);
  assert.equal(hb.startChapter(2), false, "a locked chapter cannot be started");
  hb.closeMenu();

  // The web demo has no game server: every chapter is open, and the sample pulse starts.
  hb.press("t");
  hb.press("escape");
  assert.equal(state.mode, "title");
  els["#open-chapters"].click();
  assert.ok(els["#chapter-list"].children.every((li) => !li.children[0].disabled), "sample runs open every chapter");
  els["#practice-mode"].checked = true;
  els["#chapter-list"].children[2].children[0].click();
  assert.equal(state.menu, null);
  assert.equal(els["#chapters-menu"].open, false);
  assert.equal(state.mode, "calibrate", "a picked chapter calibrates first");
  step(9);
  assert.equal(state.mode, "intro");
  assert.equal(state.levelIndex, 2, "the run starts on chapter III");
  assert.deepEqual(state.tarot, [], "a picked chapter starts without tarot cards");
  assert.deepEqual(state.run, { difficulty: "hard", practice: true, startLevel: 2 });
  assert.equal(hb.difficulty.id, "hard");
  for (const g of state.guards) assert.equal(g.sightScale, DIFFICULTIES.hard.sight);

  // Settings changed mid-run apply to the next run only.
  hb.updateSettings({ difficulty: "easy" });
  assert.equal(hb.difficulty.id, "hard");

  // Practice: being spotted only warns, the run carries on from where you are.
  hb.press("enter");
  assert.equal(state.mode, "play");
  const before = { x: state.player.x, y: state.player.y };
  state.detection = 1.5;
  step(0.05);
  assert.equal(state.mode, "play", "practice never shows the caught screen");
  assert.equal(state.cur.caught, 0);
  assert.equal(state.practiceWarnings, 1);
  assert.ok(state.respawnGrace > 0, "a moment of grace after the warning");
  assert.ok(Math.hypot(state.player.x - before.x, state.player.y - before.y) < 20, "no respawn");
  state.escape = 0.01;
  step(0.05);
  assert.equal(state.mode, "play");
  assert.ok(state.escape > hb.level.def.escapeTimer - 0.1, "the doors timer starts again");

  // Clearing the last chapter: no best score from a practice run, but the chapter counts as cleared.
  state.guards = [];
  Object.assign(state.player, hb.level.core);
  step(0.02);
  Object.assign(state.player, hb.level.exit);
  step(0.5);
  Object.assign(state.player, hb.level.exit);
  step(0.02);
  assert.equal(state.mode, "win");
  assert.equal(storage.data["hb-best"], undefined, "practice is not scored");
  assert.equal(storage.data[UNLOCK_KEY], "3");
  assert.equal(state.levelStats[0].index, 2, "the results card is numbered by its own chapter");
  hb.press("enter");
  assert.equal(state.mode, "title");
  assert.equal(state.startLevel, 0, "back on the title, PLAY starts at chapter I again");
  assert.equal(state.practice, false);

  // A normal run from chapter I on Easy: guards see less far and the run is scored.
  tracker.reset();
  hb.press("t");
  step(9);
  assert.equal(state.levelIndex, 0);
  assert.deepEqual(state.run, { difficulty: "easy", practice: false, startLevel: 0 });
  for (const g of state.guards) assert.equal(g.sightScale, DIFFICULTIES.easy.sight);
  hb.press("enter");
  state.detection = 1.5;
  step(0.05);
  assert.equal(state.mode, "caught", "outside practice, being spotted still sends you back");

  // If the browser closes a dialog by itself, the game takes its keys back.
  hb.openMenu("settings");
  els["#settings-menu"].open = false;
  els["#settings-menu"].listeners.close[0]();
  assert.equal(state.menu, null);

  // While a menu is open from the pause screen, the game's keys stand aside and the run stays paused.
  step(2);
  hb.press("h");
  assert.equal(state.controlsOpen, true);
  hb.openMenu("manual");
  assert.equal(els["#pause-menu"].open, false);
  assert.equal(els["#manual-menu"].open, true);
  const time = state.cur.time;
  step(0.5);
  assert.equal(state.cur.time, time, "the run stays paused under the manual");
  hb.closeMenu();
  assert.equal(els["#pause-menu"].open, true, "closing the manual goes back to the pause menu");
  assert.equal(state.controlsOpen, true);
});
