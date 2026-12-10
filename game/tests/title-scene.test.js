import { test } from "node:test";
import assert from "node:assert/strict";
import { drawTitleBackdrop, resetTitleScene } from "../public/src/title-scene.js";

// Recording stand-in for a 2D canvas context. Tracks globalAlpha and globalCompositeOperation
// through a real save/restore stack, counts drawImage calls, and no-ops everything else.
function makeFakeCtx() {
  const props = { globalAlpha: 1, globalCompositeOperation: "source-over" };
  const stack = [];
  const counts = { save: 0, restore: 0, restoreUnderflow: 0, drawImage: 0 };
  const methods = {
    save() {
      counts.save++;
      stack.push({
        globalAlpha: props.globalAlpha,
        globalCompositeOperation: props.globalCompositeOperation,
      });
    },
    restore() {
      counts.restore++;
      if (stack.length === 0) {
        counts.restoreUnderflow++;
        return;
      }
      Object.assign(props, stack.pop());
    },
    drawImage() {
      counts.drawImage++;
    },
    createLinearGradient() {
      return { addColorStop() {} };
    },
    createRadialGradient() {
      return { addColorStop() {} };
    },
  };
  const ctx = new Proxy(
    {},
    {
      get(_, key) {
        if (key in methods) return methods[key];
        if (key in props) return props[key];
        return () => {};
      },
      set(_, key, value) {
        props[key] = value;
        return true;
      },
    },
  );
  return { ctx, props, stack, counts };
}

const W = 1280;
const H = 844;
const ART = { naturalWidth: 1536, naturalHeight: 1024 };

test("draws the key art exactly once per frame over 200 frames without throwing", () => {
  resetTitleScene();
  const { ctx, counts } = makeFakeCtx();
  let nowMs = 5000;
  for (let i = 0; i < 200; i++) {
    const before = counts.drawImage;
    drawTitleBackdrop(ctx, W, H, nowMs, ART);
    assert.equal(counts.drawImage - before, 1, `frame ${i} should draw the art once`);
    nowMs += 16.7;
  }
  assert.equal(counts.drawImage, 200);
});

test("falls back to gradients and draws no image when the art has no width", () => {
  resetTitleScene();
  const { ctx, counts } = makeFakeCtx();
  let nowMs = 0;
  for (let i = 0; i < 200; i++) {
    drawTitleBackdrop(ctx, W, H, nowMs, { naturalWidth: 0 });
    nowMs += 16.7;
  }
  assert.equal(counts.drawImage, 0);
});

test("falls back when art is missing entirely", () => {
  resetTitleScene();
  const { ctx, counts } = makeFakeCtx();
  drawTitleBackdrop(ctx, W, H, 1000, undefined);
  drawTitleBackdrop(ctx, W, H, 1016, null);
  assert.equal(counts.drawImage, 0);
});

test("leaves globalAlpha at 1 and composite at source-over after drawing", () => {
  for (const art of [ART, { naturalWidth: 0 }]) {
    resetTitleScene();
    const { ctx, props } = makeFakeCtx();
    for (let i = 0; i < 30; i++) {
      drawTitleBackdrop(ctx, W, H, 2000 + i * 16.7, art);
      assert.equal(props.globalAlpha, 1);
      assert.equal(props.globalCompositeOperation, "source-over");
    }
  }
});

test("save and restore calls balance and never underflow", () => {
  resetTitleScene();
  const { ctx, stack, counts } = makeFakeCtx();
  for (let i = 0; i < 50; i++) {
    drawTitleBackdrop(ctx, W, H, 3000 + i * 16.7, ART);
    drawTitleBackdrop(ctx, W, H, 3000 + i * 16.7, { naturalWidth: 0 });
  }
  assert.equal(counts.save, counts.restore);
  assert.equal(counts.restoreUnderflow, 0);
  assert.equal(stack.length, 0);
});

test("handles large time jumps and custom bpm without throwing", () => {
  resetTitleScene();
  const { ctx, counts } = makeFakeCtx();
  drawTitleBackdrop(ctx, W, H, 0, ART, { bpm: 120 });
  drawTitleBackdrop(ctx, W, H, 600000, ART, { bpm: 60 });
  drawTitleBackdrop(ctx, W, H, 600016, ART, { bpm: 0 });
  assert.equal(counts.drawImage, 3);
});

test("resetTitleScene clears particle state so drawing restarts cleanly", () => {
  resetTitleScene();
  const { ctx, counts } = makeFakeCtx();
  drawTitleBackdrop(ctx, W, H, 10000, ART);
  resetTitleScene();
  drawTitleBackdrop(ctx, W, H, 10000, ART);
  assert.equal(counts.drawImage, 2);
  assert.equal(counts.save, counts.restore);
});
