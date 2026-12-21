// First-level training: one short prompt at a time, each cleared by doing the thing it asks.
// Shown on chapter I until the player finishes or skips it once; the browser remembers that.

export const TUTORIAL_KEY = "heartbeat-stealth.tutorialDone";

/**
 * Each step reads one measure per frame and is cleared when the total reaches `need`.
 * `timeout` (seconds) moves on anyway, for steps the player may not be able to do yet
 * (no pulse reading, too tense to vanish, or not enough SHADOW for a pulse).
 */
export const TUTORIAL_STEPS = [
  { id: "move", title: "Walk", detail: "Press W A S D to move Iona.", keys: ["W", "A", "S", "D"],
    measure: (f) => f.moved, need: 80 },
  { id: "look", title: "Look around", detail: "Click the game, then move the mouse. After that, a click throws a pebble.", keys: ["MOUSE"],
    measure: (f) => Math.abs(f.turned), need: 0.8, timeout: 20 },
  { id: "ring", title: "Your heartbeat is noise", detail: "Each beat sends out a ring. Faster pulse, bigger ring. Guards it touches come looking.",
    measure: (f) => (f.beat ? 1 : 0), need: 4, timeout: 9 },
  { id: "sneak", title: "Sneak", detail: "Hold SHIFT while you walk. Your ring shrinks.", keys: ["SHIFT"],
    measure: (f, dt) => (f.sneakMoving ? dt : 0), need: 1.2 },
  { id: "shadow", title: "Stay calm", detail: "A calm pulse fills the SHADOW bar, bottom right. Dark arches fill it faster.",
    measure: (f, dt) => dt, need: 6 },
  { id: "vanish", title: "Vanish", detail: "Hold SPACE to vanish. It drains SHADOW and fails if you panic.", keys: ["SPACE"],
    measure: (f, dt) => (f.invisible ? dt : 0), need: 0.6, timeout: 25 },
  { id: "pulse", title: "Heart pulse", detail: "Tap F: your next beat sends a strong ring that stuns guards it touches. Costs SHADOW.", keys: ["F"],
    measure: (f) => (f.pulsed ? 1 : 0), need: 1, timeout: 25 },
  { id: "core", title: "Steal the core", detail: "Follow the gold CORE marker. Then get out through the EXIT.",
    measure: (f) => (f.hasCore ? 1 : 0), need: 1 },
];

/** How long a cleared step stays on screen with its tick before the next one. */
export const CLEARED_HOLD = 0.8;

function readDone(storage) {
  try {
    return storage?.getItem(TUTORIAL_KEY) === "1";
  } catch {
    return false;
  }
}

export class Tutorial {
  constructor(storage, steps = TUTORIAL_STEPS) {
    this.storage = storage;
    this.steps = steps;
    this.done = readDone(storage);
    this.active = false;
    this.index = 0;
    this.progress = 0;
    this.elapsed = 0;
    this.cleared = 0; // seconds left showing the tick on a finished step
  }

  /** Called when chapter I loads: runs from the first step unless finished before. */
  start() {
    this.active = !this.done;
    this.index = 0;
    this.progress = 0;
    this.elapsed = 0;
    this.cleared = 0;
  }

  /** Leaving chapter I hides the prompts without marking them finished. */
  stop() {
    this.active = false;
  }

  get step() {
    return this.active ? this.steps[this.index] : null;
  }

  /** 0..1 progress of the current step. */
  get fraction() {
    const step = this.step;
    if (!step) return 0;
    return this.cleared > 0 ? 1 : Math.min(1, this.progress / step.need);
  }

  /**
   * Feed one frame of play. f: { moved, turned, beat, pulsed, sneakMoving, invisible, hasCore }.
   */
  update(dt, f) {
    const step = this.step;
    if (!step) return;
    if (this.cleared > 0) {
      this.cleared -= dt;
      if (this.cleared <= 0) this.advance();
      return;
    }
    this.elapsed += dt;
    this.progress += step.measure(f, dt);
    if (this.progress >= step.need || (step.timeout && this.elapsed >= step.timeout)) {
      // The last step ends at once: the player is already off doing it.
      if (this.index === this.steps.length - 1) this.finish();
      else this.cleared = CLEARED_HOLD;
    }
  }

  advance() {
    this.index += 1;
    this.progress = 0;
    this.elapsed = 0;
    this.cleared = 0;
    if (this.index >= this.steps.length) this.finish();
  }

  skip() {
    if (this.active) this.finish();
  }

  finish() {
    this.active = false;
    this.done = true;
    try {
      this.storage?.setItem(TUTORIAL_KEY, "1");
    } catch {
      // Private mode or no storage: the training simply shows again next time.
    }
  }
}
