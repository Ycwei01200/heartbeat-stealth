// World-space ambience for the chase view: embers rising from braziers, fireflies drifting in
// the garden's shade, steam lifting off the bath pools, and dust motes hanging around Iona.
// Particles live in world pixels with a height z (0 = floor), so the camera projects them like
// any other object and walls hide them.

import { TILE } from "./level.js";

const MAX_PARTICLES = 260;

export class Ambient {
  constructor(random = Math.random) {
    this.random = random;
    this.particles = [];
    this.level = null;
    this.spawnClock = {};
  }

  reset(level) {
    this.level = level;
    this.particles = [];
    this.spawnClock = {};
    // Pre-collect the tiles each effect spawns over.
    this.shadeTiles = [];
    this.poolTiles = [];
    level.grid.forEach((row, ty) => row.forEach((tile, tx) => {
      if (tile === "~") this.shadeTiles.push([tx, ty]);
      if (tile === "B") this.poolTiles.push([tx, ty]);
    }));
  }

  /** Spawns at a steady rate per kind; `count` is particles per second. */
  emit(kind, rate, dt, spawn) {
    this.spawnClock[kind] = (this.spawnClock[kind] ?? this.random()) + rate * dt;
    while (this.spawnClock[kind] >= 1) {
      this.spawnClock[kind] -= 1;
      if (this.particles.length < MAX_PARTICLES) {
        const p = spawn();
        if (p) this.particles.push({ kind, age: 0, ...p });
      }
    }
  }

  /** Advance every particle; `near` is Iona's position, so effects spawn where she can see them. */
  update(dt, near) {
    if (!this.level) return;
    const r = this.random;
    for (const b of this.level.braziers ?? []) {
      if (Math.hypot(b.x - near.x, b.y - near.y) > 520) continue;
      if (b.out > 0) {
        this.emit(`smoke${b.seed}`, 4, dt, () => ({
          x: b.x + (r() - 0.5) * 6, y: b.y + (r() - 0.5) * 6, z: 24,
          vx: (r() - 0.5) * 5, vy: (r() - 0.5) * 5, vz: 10 + r() * 8,
          life: 2 + r() * 1.5, size: 4 + r() * 3, phase: r() * 6.28,
        }));
        continue;
      }
      this.emit(`ember${b.seed}`, 7, dt, () => ({
        x: b.x + (r() - 0.5) * 8, y: b.y + (r() - 0.5) * 8, z: 30,
        vx: (r() - 0.5) * 10, vy: (r() - 0.5) * 10, vz: 18 + r() * 22,
        life: 1.2 + r() * 1.4, size: 0.9 + r() * 0.8, phase: r() * 6.28,
      }));
    }
    const nearby = (tiles) => tiles.filter(([tx, ty]) => Math.hypot((tx + 0.5) * TILE - near.x, (ty + 0.5) * TILE - near.y) < 420);
    if (this.level.index === 0) {
      const shade = nearby(this.shadeTiles);
      // Fireflies keep to the garden's shaded beds and the open court.
      this.emit("firefly", 2.2, dt, () => {
        const [tx, ty] = shade.length && r() < 0.6 ? shade[Math.floor(r() * shade.length)] :
          [near.x / TILE + (r() - 0.5) * 9, near.y / TILE + (r() - 0.5) * 9];
        if (this.level.isWallTile?.(Math.floor(tx), Math.floor(ty))) return null;
        return {
          x: (tx + r()) * TILE, y: (ty + r()) * TILE, z: 8 + r() * 30,
          vx: (r() - 0.5) * 12, vy: (r() - 0.5) * 12, vz: (r() - 0.5) * 4,
          life: 4 + r() * 4, size: 1.4, phase: r() * 6.28,
        };
      });
    }
    if (this.level.index === 1) {
      const pools = nearby(this.poolTiles);
      if (pools.length) {
        this.emit("steam", 5, dt, () => {
          const [tx, ty] = pools[Math.floor(r() * pools.length)];
          return {
            x: (tx + r()) * TILE, y: (ty + r()) * TILE, z: 2,
            vx: (r() - 0.5) * 4, vy: (r() - 0.5) * 4, vz: 6 + r() * 6,
            life: 3 + r() * 2, size: 10 + r() * 8, phase: r() * 6.28,
          };
        });
      }
    }
    this.emit("mote", 6, dt, () => ({
      x: near.x + (r() - 0.5) * 360, y: near.y + (r() - 0.5) * 360, z: 6 + r() * 50,
      vx: (r() - 0.5) * 3, vy: (r() - 0.5) * 3, vz: (r() - 0.5) * 2,
      life: 5 + r() * 4, size: 0.6 + r() * 0.5, phase: r() * 6.28,
    }));

    for (const p of this.particles) {
      p.age += dt;
      if (p.kind.startsWith("ember")) {
        p.vx += Math.sin(p.age * 5 + p.phase) * 18 * dt;
        p.vz *= 1 - 0.3 * dt;
      } else if (p.kind === "firefly") {
        p.vx += Math.sin(p.age * 1.3 + p.phase) * 10 * dt;
        p.vy += Math.cos(p.age * 1.1 + p.phase) * 10 * dt;
        p.vx *= 1 - 0.5 * dt;
        p.vy *= 1 - 0.5 * dt;
      } else if (p.kind === "steam" || p.kind.startsWith("smoke")) {
        p.size += 5 * dt;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z = Math.max(0, p.z + p.vz * dt);
    }
    this.particles = this.particles.filter((p) => p.age < p.life && p.z < 70);
  }

  /** How bright a particle is now, 0..1: fades in, fades out, fireflies blink. */
  static alpha(p) {
    const k = p.age / p.life;
    const envelope = Math.min(1, k * 5) * Math.min(1, (1 - k) * 3);
    if (p.kind === "firefly") return envelope * Math.max(0, Math.sin(p.age * 2.4 + p.phase)) ** 3;
    if (p.kind === "steam") return envelope * 0.24;
    if (p.kind.startsWith("smoke")) return envelope * 0.3;
    if (p.kind === "mote") return envelope * 0.35;
    return envelope;
  }
}

const STYLE = {
  ember: [255, 170, 80],
  firefly: [200, 255, 120],
  steam: [220, 235, 245],
  smoke: [120, 118, 122],
  mote: [235, 225, 200],
};

/**
 * Draws particles through a projection: project(x, y, z) returns {x, y, scale, depth} or null
 * when the point is behind the camera or a wall.
 */
export function drawAmbient(ctx, particles, project) {
  ctx.save();
  for (const p of particles) {
    const a = Ambient.alpha(p);
    if (a < 0.02) continue;
    const at = project(p.x, p.y, p.z);
    if (!at) continue;
    const kind = p.kind.replace(/\d+$/, "");
    const [r, g, b] = STYLE[kind];
    const size = Math.max(0.6, p.size * at.scale);
    if (kind === "steam" || kind === "smoke") {
      ctx.globalCompositeOperation = "source-over";
      const puff = ctx.createRadialGradient(at.x, at.y, 0, at.x, at.y, size);
      puff.addColorStop(0, `rgba(${r},${g},${b},${a.toFixed(3)})`);
      puff.addColorStop(1, `rgba(${r},${g},${b},0)`);
      ctx.fillStyle = puff;
      ctx.fillRect(at.x - size, at.y - size, size * 2, size * 2);
      continue;
    }
    ctx.globalCompositeOperation = "lighter";
    if (kind !== "mote") {
      ctx.fillStyle = `rgba(${r},${g},${b},${(a * 0.25).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(at.x, at.y, size * 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = `rgba(${r},${g},${b},${a.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(at.x, at.y, size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}
