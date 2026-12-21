export const WAVE_TRAVEL = 0.45;
export const WAVE_LIFE = 0.9;
export const WALL_REACH = 0.6;
export const PULSE_COST = 0.35;

export const TAROT = [
  { id: "tower", name: "The Tower", mark: "XVI", effect: "Pulse stuns 1.2 s longer" },
  { id: "chariot", name: "The Chariot", mark: "VII", effect: "Sneak 25% faster" },
  { id: "moon", name: "The Moon", mark: "XVIII", effect: "Normal rings reach 25% less far" },
  { id: "star", name: "The Star", mark: "XVII", effect: "Vanish spends 30% less Shadow" },
  { id: "magician", name: "The Magician", mark: "I", effect: "Pulse costs 25% Shadow" },
  { id: "hermit", name: "The Hermit", mark: "IX", effect: "Recharge twice as fast in cover" },
];

export function drawTarot(owned, random = Math.random) {
  const pool = TAROT.filter((card) => !owned.includes(card));
  return Array.from({ length: Math.min(3, pool.length) }, () =>
    pool.splice(Math.floor(random() * pool.length), 1)[0]);
}

export function advanceBeat(phase, bpm, dt) {
  const next = phase + (bpm / 60) * dt;
  return { phase: next % 1, beat: next >= 1 };
}

/** World units per metre (Iona is 36 units tall). */
export const UNITS_PER_METRE = 20;

/**
 * How far one normal heartbeat ring travels: tenser is bigger, sneaking or standing still is
 * smaller, and the Moon card, a held breath and the difficulty scale it.
 */
export function ringReach(stress, { moving = false, sneaking = false, moon = false, breathScale = 1, difficulty = 1 } = {}) {
  const motion = moving ? (sneaking ? 0.75 : 1.15) : 0.6;
  return (45 + 165 * stress) * motion * (moon ? 0.75 : 1) * breathScale * difficulty;
}

export function createWave(origin, maxR, stun = 0) {
  return { x: origin.x, y: origin.y, maxR, stun, age: 0, reached: new Set() };
}

export function waveRadius(wave, age = wave.age) {
  return wave.maxR * (1 - (1 - Math.min(1, age / WAVE_TRAVEL)) ** 3);
}

/** `hearing` scales how far into the ring a guard still hears it (difficulty; 1 = as tuned). */
export function waveReaches(wave, watcher, clearPath, previousAge = 0, hearing = 1) {
  if (wave.reached.has(watcher) || (wave.stun && !clearPath)) return false;
  const attenuation = (clearPath ? 1 : WALL_REACH) * (wave.stun ? 1 : hearing);
  const distance = Math.hypot(watcher.x - wave.x, watcher.y - wave.y);
  if (distance > waveRadius(wave) * attenuation) return false;
  if (previousAge > 0 && distance <= waveRadius(wave, previousAge) * attenuation) return false;
  wave.reached.add(watcher);
  return true;
}
