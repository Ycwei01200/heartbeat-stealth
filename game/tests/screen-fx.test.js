// Screen post effects: save/restore balance, state restored after drawing, and the zero/glow/no-document edge cases, using a recording fake canvas context.
import { test } from "node:test";
import assert from "node:assert/strict";
import { drawHeartbeatPulse, drawHiddenGrade, drawGrain } from "../public/src/screen-fx.js";

// Fake 2D context: properties are stored, save/restore keep a real state stack, and call counts are recorded.
function makeFakeCtx() {
  const state = { globalAlpha: 1, globalCompositeOperation: "source-over", fillStyle: "#000000" };
  const stack = [];
  const calls = { save: 0, restore: 0, fillRect: 0, rectangles: [] };
  const gradient = () => ({ addColorStop() {} });
  const methods = {
    save() { calls.save++; stack.push({ ...state }); },
    restore() { calls.restore++; const s = stack.pop(); if (s) Object.assign(state, s); },
    fillRect(...rect) { calls.fillRect++; calls.rectangles.push(rect); },
    createRadialGradient: gradient,
    createLinearGradient: gradient,
    createPattern: () => null,
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData() {},
    translate() {},
  };
  const ctx = new Proxy({}, {
    get(_, key) {
      if (key === "__calls") return calls;
      if (key === "__stack") return stack;
      if (key in state) return state[key];
      if (key in methods) return methods[key];
      return () => {};
    },
    set(_, key, value) { state[key] = value; return true; },
  });
  return ctx;
}

const W = 1280;
const H = 844;

function assertBalancedAndRestored(ctx) {
  const { calls } = { calls: ctx.__calls };
  assert.equal(calls.save, calls.restore, "save/restore must balance");
  assert.equal(ctx.__stack.length, 0, "no unpopped state");
  assert.equal(ctx.globalCompositeOperation, "source-over");
  assert.equal(ctx.globalAlpha, 1);
}

test("drawHeartbeatPulse keeps save/restore balanced and restores state", () => {
  const ctx = makeFakeCtx();
  drawHeartbeatPulse(ctx, W, H, { beat: 1, stress: 1, detection: 1, nowMs: 500 });
  assertBalancedAndRestored(ctx);
});

test("drawHeartbeatPulse with detection 1 draws more than with detection 0", () => {
  const calm = makeFakeCtx();
  drawHeartbeatPulse(calm, W, H, { beat: 0.5, stress: 0.2, detection: 0 });
  const alarmed = makeFakeCtx();
  drawHeartbeatPulse(alarmed, W, H, { beat: 0.5, stress: 0.2, detection: 1 });
  assert.ok(alarmed.__calls.fillRect > calm.__calls.fillRect);
  assert.equal(calm.__calls.fillRect, 1, "base vignette only");
});

test("drawHeartbeatPulse with no inputs draws only the base vignette", () => {
  const ctx = makeFakeCtx();
  drawHeartbeatPulse(ctx, W, H);
  assert.equal(ctx.__calls.fillRect, 1);
  assertBalancedAndRestored(ctx);
});

test("strong detection stays at the edges of a compact view", () => {
  const ctx = makeFakeCtx();
  drawHeartbeatPulse(ctx, 120, 160, { detection: 1 });
  for (const [, , width, height] of ctx.__calls.rectangles.slice(1)) {
    assert.ok(width < 30 || height < 30, "keep the center clear");
  }
});

test("hidden grading does not draw scanlines across the scene", () => {
  const ctx = makeFakeCtx();
  drawHiddenGrade(ctx, W, H, 1, 1000);
  assert.ok(ctx.__calls.fillRect <= 6, "draw a small number of layers at any view height");
});

test("drawHiddenGrade keeps save/restore balanced and restores state", () => {
  const ctx = makeFakeCtx();
  drawHiddenGrade(ctx, W, H, 0.7, 1234);
  assertBalancedAndRestored(ctx);
});

test("drawHiddenGrade with amount 0 makes no fillRect calls", () => {
  const ctx = makeFakeCtx();
  drawHiddenGrade(ctx, W, H, 0, 1000);
  assert.equal(ctx.__calls.fillRect, 0);
  assert.equal(ctx.__calls.save, 0);
});

test("drawGrain keeps save/restore balanced and restores state", () => {
  const ctx = makeFakeCtx();
  const saved = globalThis.document;
  globalThis.document = undefined;
  try {
    drawGrain(ctx, W, H, 100, 0.05);
  } finally {
    globalThis.document = saved;
  }
  assertBalancedAndRestored(ctx);
});

test("drawGrain does not throw when document is undefined", () => {
  const saved = globalThis.document;
  globalThis.document = undefined;
  try {
    assert.doesNotThrow(() => drawGrain(makeFakeCtx(), W, H, 0, 0.05));
    assert.doesNotThrow(() => drawGrain(makeFakeCtx(), W, H));
  } finally {
    globalThis.document = saved;
  }
});
