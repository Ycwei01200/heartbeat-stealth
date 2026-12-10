// Static key art and a readability gradient for the title menu.

function drawArt(ctx, w, h, art) {
  const cover = Math.max(w / art.naturalWidth, h / art.naturalHeight);
  const dw = art.naturalWidth * cover;
  const dh = art.naturalHeight * cover;
  // Keep Iona to the right of the left-aligned title.
  const x = Math.min(0, (w - dw) / 2 + 0.16 * w);
  ctx.drawImage(art, x, (h - dh) / 2, dw, dh);
}

function drawFallback(ctx, w, h) {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "#0d1f1b");
  g.addColorStop(1, "#1d3a33");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "rgba(200,214,196,0.05)";
  for (let i = 0; i < 5; i++) {
    const cx = w * (0.1 + i * 0.2);
    const cw = w * 0.035;
    const top = h * (0.12 + (i % 2) * 0.06);
    ctx.fillRect(cx - cw / 2, top, cw, h - top);
    ctx.fillRect(cx - cw * 0.8, top - h * 0.02, cw * 1.6, h * 0.025);
  }
}

function drawShade(ctx, w, h) {
  const left = ctx.createLinearGradient(0, 0, w, 0);
  left.addColorStop(0, "rgba(6,12,10,0.88)");
  left.addColorStop(0.38, "rgba(6,12,10,0.5)");
  left.addColorStop(0.58, "rgba(6,12,10,0)");
  ctx.fillStyle = left;
  ctx.fillRect(0, 0, w, h);

  const bottom = ctx.createLinearGradient(0, h * 0.7, 0, h);
  bottom.addColorStop(0, "rgba(6,12,10,0)");
  bottom.addColorStop(1, "rgba(6,12,10,0.85)");
  ctx.fillStyle = bottom;
  ctx.fillRect(0, h * 0.7, w, h * 0.3);

  const top = ctx.createLinearGradient(0, 0, 0, h * 0.22);
  top.addColorStop(0, "rgba(6,12,10,0.35)");
  top.addColorStop(1, "rgba(6,12,10,0)");
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, w, h * 0.22);
}

export function drawTitleBackdrop(ctx, w, h, art) {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  if (art?.naturalWidth && art.naturalHeight) drawArt(ctx, w, h, art);
  else drawFallback(ctx, w, h);
  drawShade(ctx, w, h);
  ctx.restore();
}
