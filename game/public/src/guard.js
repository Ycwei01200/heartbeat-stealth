import { TILE } from "./level.js";

const FOV = (70 * Math.PI) / 180; // flashlight cone width
const BASE_RANGE = 210; // px, when the player is perfectly calm

/**
 * A patrolling guard. States:
 *  patrol      - walks its waypoint loop
 *  investigate - walks to a noise or a glimpse, looks around, then returns
 */
export class Guard {
  constructor(level, def) {
    this.level = level;
    this.loop = def.path.map(([x, y]) => ({ x: (x + 0.5) * TILE, y: (y + 0.5) * TILE }));
    this.waitTime = def.wait;
    this.reset();
  }

  reset() {
    this.x = this.loop[0].x;
    this.y = this.loop[0].y;
    this.angle = 0;
    this.loopIndex = 0;
    this.route = [];
    this.wait = 0;
    this.state = "patrol";
    this.investigateTimer = 0;
    this.alertFlash = 0;
    this.speedBoost = 1;
  }

  /** Cone length grows with the player's stress: a racing heart makes you easier to spot. */
  range(stress) {
    return BASE_RANGE * (1 + 0.55 * stress);
  }

  get fov() {
    return FOV;
  }

  hear(point) {
    if (this.state === "investigate" && this.investigateTimer > 0) return false;
    const route = this.level.path(this, point);
    if (!route.length) return false;
    this.state = "investigate";
    this.route = route;
    this.investigateTimer = 0;
    this.wait = 0;
    this.alertFlash = 1;
    return true;
  }

  update(dt) {
    this.alertFlash = Math.max(0, this.alertFlash - dt * 1.5);
    const speed = (this.state === "investigate" ? 95 : 62) * this.speedBoost;

    if (this.wait > 0) {
      this.wait -= dt;
      this.angle += Math.sin(performance.now() / 400) * dt * 1.6; // look around
      return;
    }

    if (!this.route.length) {
      if (this.state === "investigate") {
        if (this.investigateTimer === 0) {
          this.investigateTimer = 1;
          this.wait = 2.2; // look around where the noise was
          return;
        }
        this.state = "patrol";
        this.investigateTimer = 0;
      }
      this.loopIndex = (this.loopIndex + 1) % this.loop.length;
      this.route = this.level.path(this, this.loop[this.loopIndex]);
      if (!this.route.length) this.wait = this.waitTime;
      return;
    }

    const target = this.route[0];
    const dx = target.x - this.x;
    const dy = target.y - this.y;
    const d = Math.hypot(dx, dy);
    if (d < 2) {
      this.x = target.x;
      this.y = target.y;
      this.route.shift();
      if (!this.route.length && this.state === "patrol") this.wait = this.waitTime;
      return;
    }
    const step = Math.min(d, speed * dt);
    this.x += (dx / d) * step;
    this.y += (dy / d) * step;
    this.angle = turnTowards(this.angle, Math.atan2(dy, dx), dt * 6);
  }

  /** Returns 0..1: how clearly this guard sees the point (0 = not at all). */
  sees(px, py, stress) {
    const dx = px - this.x;
    const dy = py - this.y;
    const d = Math.hypot(dx, dy);
    const r = this.range(stress);
    if (d > r) return 0;
    const diff = Math.abs(wrapAngle(Math.atan2(dy, dx) - this.angle));
    if (diff > FOV / 2 && d > 26) return 0; // very close counts even outside the cone
    if (!this.level.lineOfSight(this.x, this.y, px, py)) return 0;
    return 1 - (d / r) * 0.6; // nearer = clearer
  }
}

export function wrapAngle(a) {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

function turnTowards(a, target, maxStep) {
  const diff = wrapAngle(target - a);
  return a + Math.max(-maxStep, Math.min(maxStep, diff));
}
