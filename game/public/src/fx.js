// Screen-space effects drawn on top of everything: spark bursts, shock rings, floating words,
// a sliding banner and a fade between screens. Positions are canvas pixels, not world units.

export class Effects {
  constructor() {
    this.sparks = [];
    this.rings = [];
    this.floats = [];
    this.banner = null;
    this.fade = 0;
  }

  /** A spray of glowing sparks from one point. */
  burst(x, y, color, count = 30, { speed = 220, gravity = 260, size = 3.2, life = 0.9 } = {}) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const v = speed * (0.35 + Math.random() * 0.65);
      const max = life * (0.6 + Math.random() * 0.6);
      this.sparks.push({ x, y, vx: Math.cos(angle) * v, vy: Math.sin(angle) * v - speed * 0.25,
        gravity, size: size * (0.5 + Math.random()), color, life: max, max });
    }
  }

  /** One slow drifting mote (used for the sparkle around a focused card). */
  mote(x, y, color) {
    const max = 0.9 + Math.random() * 0.8;
    this.sparks.push({ x, y, vx: (Math.random() - 0.5) * 24, vy: -30 - Math.random() * 40,
      gravity: 0, size: 1.5 + Math.random() * 2.2, color, life: max, max });
  }

  ring(x, y, color, { radius = 160, life = 0.7, width = 6 } = {}) {
    this.rings.push({ x, y, color, radius, width, life, max: life });
  }

  float(text, x, y, color, life = 1.3) {
    this.floats.push({ text, x, y, color, life, max: life });
  }

  /** A banner that slides in near the top of the view, holds, then fades. */
  showBanner(title, sub, color, life = 2.6) {
    this.banner = { title, sub, color, life, max: life };
  }

  fadeIn(seconds = 0.5) {
    this.fade = seconds;
    this.fadeMax = seconds;
  }

  update(dt) {
    for (const s of this.sparks) {
      s.life -= dt;
      s.vy += s.gravity * dt;
      s.vx *= 1 - Math.min(1, dt * 1.5);
      s.x += s.vx * dt;
      s.y += s.vy * dt;
    }
    this.sparks = this.sparks.filter((s) => s.life > 0);
    for (const r of this.rings) r.life -= dt;
    this.rings = this.rings.filter((r) => r.life > 0);
    for (const f of this.floats) {
      f.life -= dt;
      f.y -= 38 * dt;
    }
    this.floats = this.floats.filter((f) => f.life > 0);
    if (this.banner && (this.banner.life -= dt) <= 0) this.banner = null;
    this.fade = Math.max(0, this.fade - dt);
  }

  clear() {
    this.sparks = [];
    this.rings = [];
    this.floats = [];
    this.banner = null;
  }

  draw(ctx, width, height, text) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const r of this.rings) {
      const t = 1 - r.life / r.max;
      ctx.globalAlpha = (1 - t) * 0.85;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = r.width * (1 - t) + 1;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.radius * (1 - (1 - t) ** 3), 0, Math.PI * 2);
      ctx.stroke();
    }
    for (const s of this.sparks) {
      const a = s.life / s.max;
      ctx.globalAlpha = a;
      ctx.fillStyle = s.color;
      ctx.shadowColor = s.color;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.size * (0.4 + 0.6 * a), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    for (const f of this.floats) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, f.life / f.max * 1.6);
      ctx.shadowColor = f.color;
      ctx.shadowBlur = 12;
      text(f.text, f.x, f.y, { size: 20, bold: true, align: "center", color: f.color });
      ctx.restore();
    }

    if (this.banner) {
      const b = this.banner;
      const age = b.max - b.life;
      const slide = Math.min(1, age / 0.25);
      const alpha = Math.min(1, b.life / 0.5) * slide;
      const y = 150 + (1 - slide) * -40;
      ctx.save();
      ctx.globalAlpha = alpha;
      const band = ctx.createLinearGradient(0, 0, width, 0);
      band.addColorStop(0, "rgba(4,8,14,0)");
      band.addColorStop(0.25, "rgba(4,8,14,0.78)");
      band.addColorStop(0.75, "rgba(4,8,14,0.78)");
      band.addColorStop(1, "rgba(4,8,14,0)");
      ctx.fillStyle = band;
      ctx.fillRect(0, y - 44, width, 88);
      ctx.fillStyle = b.color;
      ctx.fillRect(width / 2 - 180 * slide, y - 44, 360 * slide, 2);
      ctx.fillRect(width / 2 - 180 * slide, y + 42, 360 * slide, 2);
      ctx.shadowColor = b.color;
      ctx.shadowBlur = 18;
      text(b.title, width / 2, y + 4, { size: 34, bold: true, serif: true, align: "center", color: b.color });
      ctx.shadowBlur = 0;
      text(b.sub, width / 2, y + 30, { size: 14, align: "center", color: "#f4ead2" });
      ctx.restore();
    }

    if (this.fade > 0) {
      ctx.save();
      ctx.globalAlpha = (this.fade / this.fadeMax) ** 1.5;
      ctx.fillStyle = "#04060b";
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }
  }
}
