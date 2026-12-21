import { TILE } from "./level.js";

const FOV = (70 * Math.PI) / 180; // flashlight cone width
const BASE_RANGE = 210; // px, when the player is perfectly calm

/**
 * A patrolling guard. States:
 *  patrol      - walks its waypoint loop
 *  investigate - walks to a noise or a glimpse, looks around, then returns
 */
export class Guard {
  constructor(level, def, { dormant = false } = {}) {
    this.level = level;
    this.startsDormant = dormant; // scare guards wait hidden until the player walks into their trigger
    this.loop = def.path.map(([x, y]) => ({ x: (x + 0.5) * TILE, y: (y + 0.5) * TILE }));
    this.waitTime = def.wait;
    this.entryHold = def.entryHold ?? 0;
    this.entryAngle = (def.heading ?? 0) * Math.PI / 180;
    this.sightScale = 1; // difficulty: scales cone length and width (1 = as tuned)
    this.reset();
  }

  reset() {
    this.x = this.loop[0].x;
    this.y = this.loop[0].y;
    this.angle = this.entryAngle;
    this.loopIndex = 0;
    this.route = [];
    this.wait = this.entryHold;
    this.state = "patrol";
    this.investigateTimer = 0;
    this.searchPoints = []; // after reaching a noise or sighting, nearby spots still to check
    this.alertFlash = 0;
    this.heardFlash = 0;
    this.lured = false;
    this.listenTime = 0;
    this.listenAngle = this.angle;
    this.speedBoost = 1;
    this.stunned = 0;
    this.aware = 0;
    this.dormant = this.startsDormant;
  }

  /** Awareness 0..1 rises while the player is seen and decays after; investigating keeps a floor. */
  noticeStep(seen, rate, dt) {
    if (seen > 0) {
      this.aware = Math.min(1, this.aware + rate * dt);
    } else {
      const floor = this.state === "investigate" ? 0.3 : 0;
      this.aware = Math.max(floor, this.aware - 0.35 * dt);
    }
  }

  stun(seconds) {
    this.stunned = Math.max(this.stunned, seconds);
    this.alertFlash = 0;
    this.listenTime = 0;
    this.heardFlash = 0;
  }

  /** Scare guard bursts out and heads straight for where the player is. */
  wake(target) {
    this.dormant = false;
    this.hear(target, { search: 2 });
    this.alertFlash = 1.5;
  }

  /** Cone length grows with the player's stress: a racing heart makes you easier to spot. */
  range(stress) {
    return BASE_RANGE * (1 + 0.55 * stress) * this.sightScale;
  }

  get fov() {
    return FOV * this.sightScale;
  }

  /**
   * Go and look at a point. `search` extra spots around it are checked afterwards, so a guard
   * who actually saw you sweeps the area instead of glancing once and leaving.
   */
  hear(point, { search = 0, random = Math.random } = {}) {
    if (this.stunned > 0) return false;
    if (this.state === "investigate" && this.investigateTimer > 0) return false;
    const route = this.level.path(this, point);
    const sameTile = Math.floor(this.x / TILE) === Math.floor(point.x / TILE) &&
      Math.floor(this.y / TILE) === Math.floor(point.y / TILE);
    if (!route.length && !sameTile) return false;
    this.state = "investigate";
    this.route = route;
    this.searchPoints = searchSpots(this.level, point, search, random);
    this.investigateTimer = 0;
    this.wait = 0;
    this.alertFlash = 1;
    return true;
  }

  /** Commit to the first audible wave. Additional beats cannot pin the sentry in place. */
  hearHeartbeat(point) {
    if (this.dormant || this.state !== "patrol" || !this.hear(point)) return false;
    this.listenTime = 0.58;
    this.lured = false;
    this.listenAngle = Math.atan2(point.y - this.y, point.x - this.x);
    this.heardFlash = 1.6;
    return true;
  }

  /**
   * A thrown pebble clacked nearby: stop, turn toward it, then walk over to look. Unlike a
   * heartbeat it can pull a guard off an investigation, which is what makes it a tool.
   */
  hearNoise(point) {
    if (this.dormant || this.stunned > 0) return false;
    const before = { state: this.state, investigateTimer: this.investigateTimer };
    this.state = "patrol";
    this.investigateTimer = 0;
    if (!this.hear(point)) {
      this.state = before.state;
      this.investigateTimer = before.investigateTimer;
      return false;
    }
    this.listenTime = 0.45;
    this.lured = true; // the HUD explains a pebble differently from a heartbeat
    this.listenAngle = Math.atan2(point.y - this.y, point.x - this.x);
    this.heardFlash = 1.6;
    return true;
  }

  update(dt) {
    if (this.dormant) return;
    if (this.stunned > 0) {
      this.stunned = Math.max(0, this.stunned - dt);
      return;
    }
    this.alertFlash = Math.max(0, this.alertFlash - dt * 1.5);
    if (this.listenTime > 0) {
      const held = Math.min(dt, this.listenTime);
      this.angle = turnTowards(this.angle, this.listenAngle, held * 6);
      this.listenTime -= held;
      dt -= held;
      if (dt <= 0) return;
    }
    // Scaled with the player's walk (84) so a chase keeps the same balance as before.
    const speed = (this.state === "investigate" ? 69 : 45) * this.speedBoost;

    if (this.wait > 0) {
      const before = this.wait;
      this.wait = Math.max(0, before - dt);
      // Advance a small scan on simulation time, including after a paused tab resumes.
      this.angle += (Math.sin(before * 3) - Math.sin(this.wait * 3)) * 0.26;
      return;
    }

    if (!this.route.length) {
      if (this.state === "investigate") {
        if (this.investigateTimer === 0) {
          this.investigateTimer = 1;
          this.wait = this.searchPoints.length ? 1.1 : 2.2; // look around where the noise was
          return;
        }
        while (this.searchPoints.length) {
          const next = this.searchPoints.shift();
          const route = this.level.path(this, next);
          if (route.length) {
            this.route = route;
            this.investigateTimer = 0;
            return;
          }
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
    if (this.dormant || this.stunned > 0) return 0;
    const dx = px - this.x;
    const dy = py - this.y;
    const d = Math.hypot(dx, dy);
    const r = this.range(stress);
    if (d > r) return 0;
    const diff = Math.abs(wrapAngle(Math.atan2(dy, dx) - this.angle));
    if (diff > this.fov / 2 && d > 26) return 0; // very close counts even outside the cone
    if (!this.level.lineOfSight(this.x, this.y, px, py)) return 0;
    return 1 - (d / r) * 0.6; // nearer = clearer
  }
}

/**
 * A fixed security camera that sweeps back and forth. It cannot move, but it sees further
 * than a guard, never blinks, and radios the nearest guard when it spots you.
 */
export class Camera {
  constructor(level, def) {
    this.level = level;
    this.x = (def.at[0] + 0.5) * TILE;
    this.y = (def.at[1] + 0.5) * TILE;
    this.base = (def.angle * Math.PI) / 180;
    this.sweep = (def.sweep * Math.PI) / 180;
    this.period = def.period;
    this.t = 0;
    this.angle = this.base;
    this.state = "camera";
    this.sightScale = 1;
    this.alertFlash = 0;
    this.aware = 0;
    this.dormant = false;
  }

  reset() {
    this.t = 0;
    this.alertFlash = 0;
    this.aware = 0;
  }

  /** Awareness 0..1 rises while the player is seen and decays after; a camera has no floor. */
  noticeStep(seen, rate, dt) {
    if (seen > 0) {
      this.aware = Math.min(1, this.aware + rate * dt);
    } else {
      this.aware = Math.max(0, this.aware - 0.35 * dt);
    }
  }

  get fov() {
    return (48 * Math.PI) / 180 * this.sightScale;
  }

  range(stress) {
    return 250 * (1 + 0.4 * stress) * this.sightScale;
  }

  update(dt) {
    this.t += dt;
    this.alertFlash = Math.max(0, this.alertFlash - dt * 1.5);
    this.angle = this.base + Math.sin((this.t / this.period) * Math.PI * 2) * (this.sweep / 2);
  }

  hear() {
    return false;
  }

  sees(px, py, stress) {
    const dx = px - this.x;
    const dy = py - this.y;
    const d = Math.hypot(dx, dy);
    const r = this.range(stress);
    if (d > r) return 0;
    if (Math.abs(wrapAngle(Math.atan2(dy, dx) - this.angle)) > this.fov / 2) return 0;
    if (!this.level.lineOfSight(this.x, this.y, px, py)) return 0;
    return 1 - (d / r) * 0.5;
  }
}

/** Up to `count` open, reachable tiles 1–3 tiles from a point, spread around it. */
export function searchSpots(level, point, count, random = Math.random) {
  if (!count) return [];
  const cx = Math.floor(point.x / TILE);
  const cy = Math.floor(point.y / TILE);
  const spots = [];
  const start = random() * Math.PI * 2;
  for (let i = 0; i < count * 3 && spots.length < count; i++) {
    const angle = start + (i * Math.PI * 2) / (count + 0.5) + random() * 0.6;
    const reach = 1.5 + random() * 1.5;
    const tx = Math.round(cx + Math.cos(angle) * reach);
    const ty = Math.round(cy + Math.sin(angle) * reach);
    if (level.isWallTile(tx, ty) || spots.some((s) => s.tx === tx && s.ty === ty)) continue;
    const spot = { x: (tx + 0.5) * TILE, y: (ty + 0.5) * TILE, tx, ty };
    if (level.path(point, spot).length > 5) continue; // around the corner of a long wall: skip
    spots.push(spot);
  }
  return spots.map(({ x, y }) => ({ x, y }));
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
