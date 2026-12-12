// Thrown pebbles: Iona tosses a stone ahead, it arcs over the floor, and where it lands the
// clack pulls nearby patrols over to look. Pure helpers; the game owns timing and drawing.

export const PEBBLES_PER_LEVEL = 3;
export const THROW_RANGE = 170; // world px
export const FLIGHT_SECONDS = 0.55;
export const ARC_HEIGHT = 28;
export const NOISE_RADIUS = 200; // guards within this distance of the landing hear it

/** Where a pebble thrown from `from` along `angle` lands: short of the first wall. */
export function aimPoint(level, from, angle, range = THROW_RANGE) {
  const reach = Math.max(0, level.castRay(from.x, from.y, angle, range) - 8);
  return { x: from.x + Math.cos(angle) * reach, y: from.y + Math.sin(angle) * reach, reach };
}

export const BRAZIER_HIT = 16; // px: a throw passing this close to a burning brazier knocks into it

/**
 * Where a throw ends up: at the first burning brazier along its line (which it puts out),
 * otherwise where aimPoint lands.
 */
export function throwTarget(level, from, angle, range = THROW_RANGE) {
  const land = aimPoint(level, from, angle, range);
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  let hit = null;
  for (const b of level.braziers ?? []) {
    if (b.out > 0) continue;
    const along = (b.x - from.x) * dx + (b.y - from.y) * dy;
    if (along < 20 || along > land.reach + BRAZIER_HIT) continue;
    const off = Math.abs((b.y - from.y) * dx - (b.x - from.x) * dy);
    if (off <= BRAZIER_HIT && (!hit || along < hit.along)) hit = { brazier: b, along };
  }
  if (!hit) return { ...land, brazier: null };
  return { x: hit.brazier.x, y: hit.brazier.y, reach: hit.along, brazier: hit.brazier };
}

export function launchPebble(from, to) {
  return { fromX: from.x, fromY: from.y, toX: to.x, toY: to.y, age: 0, landed: false, brazier: to.brazier ?? null };
}

/** Position of a pebble in flight: world x, y and height z above the floor. */
export function pebblePosition(pebble) {
  const k = Math.min(1, pebble.age / FLIGHT_SECONDS);
  return {
    x: pebble.fromX + (pebble.toX - pebble.fromX) * k,
    y: pebble.fromY + (pebble.toY - pebble.fromY) * k,
    z: 18 * (1 - k) + ARC_HEIGHT * 4 * k * (1 - k),
    k,
  };
}

/** Guards (not cameras, not asleep or stunned) close enough to hear a landing. */
export function guardsInEarshot(guards, point, radius = NOISE_RADIUS) {
  return guards.filter((g) => typeof g.hearNoise === "function" && !g.dormant && !(g.stunned > 0) &&
    Math.hypot(g.x - point.x, g.y - point.y) <= radius);
}
