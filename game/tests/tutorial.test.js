import { test } from "node:test";
import assert from "node:assert/strict";
import { CLEARED_HOLD, Tutorial, TUTORIAL_KEY, TUTORIAL_STEPS } from "../public/src/tutorial.js";

function memoryStorage() {
  const data = new Map();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)) };
}

const idle = { moved: 0, turned: 0, beat: false, pulsed: false, sneakMoving: false, invisible: false, hasCore: false };
const ids = () => TUTORIAL_STEPS.map((s) => s.id);

test("training walks through every step by doing it, then remembers it is finished", () => {
  const storage = memoryStorage();
  const t = new Tutorial(storage);
  t.start();
  assert.equal(t.step.id, "move");
  const play = (frames, f) => { for (let i = 0; i < frames; i++) t.update(1 / 30, { ...idle, ...f }); };
  const hold = () => play(Math.ceil(CLEARED_HOLD * 30) + 1, {});

  play(30, {});
  assert.equal(t.step.id, "move", "standing still does not clear the walk step");
  play(20, { moved: 5 });
  assert.equal(t.cleared > 0, true, "the walk step shows its tick");
  assert.equal(t.fraction, 1);
  hold();
  assert.equal(t.step.id, "look");
  play(10, { turned: -0.1 });
  hold();
  assert.equal(t.step.id, "ring");
  play(4, { beat: true });
  hold();
  assert.equal(t.step.id, "sneak");
  play(40, { sneakMoving: true });
  hold();
  assert.equal(t.step.id, "shadow");
  play(6 * 30 + 2, {});
  hold();
  assert.equal(t.step.id, "vanish");
  play(20, { invisible: true });
  hold();
  assert.equal(t.step.id, "pulse");
  play(30, { beat: true });
  assert.equal(t.step.id, "pulse", "ordinary beats do not count as a pulse attack");
  assert.equal(t.cleared, 0);
  play(1, { beat: true, pulsed: true });
  hold();
  assert.equal(t.step.id, "core");
  play(1, { hasCore: true });
  assert.equal(t.active, false, "the last step ends at once");
  assert.equal(storage.data.get(TUTORIAL_KEY), "1");

  const again = new Tutorial(storage);
  again.start();
  assert.equal(again.active, false, "a finished training does not come back");
  assert.deepEqual(ids(), ["move", "look", "ring", "sneak", "shadow", "vanish", "pulse", "core"]);
});

test("steps the player cannot do yet move on after their timeout", () => {
  for (const id of ["vanish", "pulse"]) {
    const t = new Tutorial(memoryStorage());
    t.start();
    t.index = ids().indexOf(id);
    for (let i = 0; i < 25 * 30 + 2; i++) t.update(1 / 30, idle);
    assert.equal(t.cleared > 0, true, `${id} cannot hold the training up`);
  }
});

test("skipping ends the training for good; quitting midway does not", () => {
  const storage = memoryStorage();
  const t = new Tutorial(storage);
  t.start();
  t.stop();
  assert.equal(storage.data.has(TUTORIAL_KEY), false);
  t.start();
  assert.equal(t.active, true);
  t.skip();
  assert.equal(t.active, false);
  assert.equal(storage.data.get(TUTORIAL_KEY), "1");
});

test("works without browser storage", () => {
  const t = new Tutorial(undefined);
  t.start();
  assert.equal(t.active, true);
  t.skip();
  const broken = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
  const u = new Tutorial(broken);
  u.start();
  assert.equal(u.active, true);
  u.skip();
  assert.equal(u.active, false);
});
