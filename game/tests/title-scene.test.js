import { test } from "node:test";
import assert from "node:assert/strict";
import { drawTitleBackdrop } from "../public/src/title-scene.js";

// Recording stand-in for a 2D canvas context. Tracks globalAlpha and globalCompositeOperation
// through a real save/restore stack, counts drawImage calls, and no-ops everything else.
function makeFakeCtx() {
  const props = { globalAlpha: 1, globalCompositeOperation: "source-over" };
  const stack = [];
  const counts = { save: 0, restore: 0, restoreUnderflow: 0, drawImage: 0, arc: 0, stroke: 0 };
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
    arc() { counts.arc++; },
    stroke() { counts.stroke++; },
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

test("title art draws without particles or a scrolling ECG", () => {
  const { ctx, counts } = makeFakeCtx();
  drawTitleBackdrop(ctx, W, H, ART);
  assert.equal(counts.drawImage, 1);
  assert.equal(counts.arc, 0);
  assert.equal(counts.stroke, 0);
});

test("draws the key art exactly once per frame over 200 frames without throwing", () => {
  const { ctx, counts } = makeFakeCtx();
  for (let i = 0; i < 200; i++) {
    const before = counts.drawImage;
    drawTitleBackdrop(ctx, W, H, ART);
    assert.equal(counts.drawImage - before, 1, `frame ${i} should draw the art once`);
  }
  assert.equal(counts.drawImage, 200);
});

test("falls back to gradients and draws no image when the art has no width", () => {
  const { ctx, counts } = makeFakeCtx();
  for (let i = 0; i < 200; i++) {
    drawTitleBackdrop(ctx, W, H, { naturalWidth: 0 });
  }
  assert.equal(counts.drawImage, 0);
});

test("falls back when art is missing entirely", () => {
  const { ctx, counts } = makeFakeCtx();
  drawTitleBackdrop(ctx, W, H, undefined);
  drawTitleBackdrop(ctx, W, H, null);
  assert.equal(counts.drawImage, 0);
});

test("leaves globalAlpha at 1 and composite at source-over after drawing", () => {
  for (const art of [ART, { naturalWidth: 0 }]) {
    const { ctx, props } = makeFakeCtx();
    for (let i = 0; i < 30; i++) {
      drawTitleBackdrop(ctx, W, H, art);
      assert.equal(props.globalAlpha, 1);
      assert.equal(props.globalCompositeOperation, "source-over");
    }
  }
});

test("save and restore calls balance and never underflow", () => {
  const { ctx, stack, counts } = makeFakeCtx();
  for (let i = 0; i < 50; i++) {
    drawTitleBackdrop(ctx, W, H, ART);
    drawTitleBackdrop(ctx, W, H, { naturalWidth: 0 });
  }
  assert.equal(counts.save, counts.restore);
  assert.equal(counts.restoreUnderflow, 0);
  assert.equal(stack.length, 0);
});
