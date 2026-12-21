// In the game: once the mouse lock has worked, a refused lock is temporary. Chrome turns down a
// new lock for about a second after the player leaves one with Esc; that must not switch the
// chase view to "every click throws a pebble" for the rest of the visit.
import { test } from "node:test";
import assert from "node:assert/strict";

test("in the game: a refused mouse lock after Esc does not make every click throw", async () => {
  const gradient = { addColorStop() {} };
  const context = new Proxy({
    createRadialGradient: () => gradient,
    createLinearGradient: () => gradient,
    measureText: (str) => ({ width: String(str).length * 7 }),
  }, { get: (target, key) => target[key] ?? (() => {}) });
  const canvasEvents = {};
  const docEvents = {};
  const fire = (type) => (docEvents[type] ?? []).forEach((fn) => fn({}));
  const doc = {
    pointerLockElement: null,
    getElementById: () => canvas,
    createElement: () => canvas,
    addEventListener(type, fn) { (docEvents[type] ??= []).push(fn); },
    exitPointerLock() { doc.pointerLockElement = null; fire("pointerlockchange"); },
  };
  const canvas = {
    getContext: () => context,
    style: {},
    addEventListener(type, fn) { canvasEvents[type] = fn; },
    requestPointerLock() {
      doc.pointerLockElement = canvas;
      fire("pointerlockchange");
      return Promise.resolve();
    },
  };
  const browser = {};
  Object.assign(globalThis, {
    window: browser,
    document: doc,
    location: { protocol: "http:", host: "localhost", search: "" },
    WebSocket: class {},
    Image: class { naturalWidth = 1536; naturalHeight = 1024; },
    addEventListener() {},
    requestAnimationFrame() {},
  });
  await import("../public/src/game.js");
  const hb = browser.__hb;
  hb.press("t");
  hb.step(9);
  hb.press("enter");
  hb.step(0.5);
  assert.equal(hb.state.mode, "play");
  hb.tutorial.skip();
  const p = hb.state.player;
  let best = 0;
  for (let a = 0; a < Math.PI * 2; a += 0.1) {
    const reach = hb.level.castRay(p.x, p.y, a, 400);
    if (reach > best) [best, p.heading, p.facingAngle] = [reach, a, a];
  }

  canvasEvents.click({});
  assert.equal(doc.pointerLockElement, canvas, "the first click locks the mouse");
  assert.equal(hb.state.pebbles, 3);

  // The player presses Esc: the browser drops the lock, then refuses a quick new one.
  doc.pointerLockElement = null;
  fire("pointerlockchange");
  const lock = canvas.requestPointerLock;
  canvas.requestPointerLock = () => Promise.reject(new Error("exited the lock too recently"));
  hb.press("escape"); // back from the pause menu
  canvasEvents.click({});
  await new Promise((resolve) => setTimeout(resolve, 0));
  canvasEvents.click({});
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(hb.state.pebbles, 3, "clicks keep asking for the lock instead of throwing pebbles");

  // A moment later the lock works again, and clicks throw as before.
  canvas.requestPointerLock = lock;
  canvasEvents.click({});
  assert.equal(doc.pointerLockElement, canvas);
  canvasEvents.click({});
  assert.equal(hb.state.pebbles, 2, "with the mouse locked a click throws");
});
