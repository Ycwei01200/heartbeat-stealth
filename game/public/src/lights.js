// Point lights for the chase view: flickering braziers placed in each level, and the lantern
// every guard carries. The floor and walls of the third-person view add this light on top of
// their colour, so fire pools read on the stone and a patrol's lantern shows where it walks.
// Pure functions only: positions are world pixels, colours are 0..255 channels.

import { TILE } from "./level.js";

const FIRE = [255, 156, 72];
const LANTERN = [255, 186, 104];
const CAMERA_RED = [255, 70, 80];
export const BRAZIER_RADIUS = 150;
export const LANTERN_RADIUS = 96;

/** Fire never burns steady: two out-of-step waves plus a fast shimmer, 0.78..1.06. */
export function flicker(seed, t) {
  return 0.92 + 0.08 * Math.sin(t * 9.3 + seed * 1.7) + 0.05 * Math.sin(t * 23.1 + seed * 4.1) +
    0.03 * Math.sin(t * 41.7 + seed * 7.3);
}

/**
 * Every light in the scene right now.
 * @param {{braziers?: {x:number,y:number,seed:number}[]}} level
 * @param {{kind:string,x:number,y:number,angle?:number,stunned?:boolean,alert?:boolean}[]} objects
 * @param {number} t seconds
 */
export function sceneLights(level, objects, t) {
  const lights = [];
  for (const b of level.braziers ?? []) {
    if (b.out > 0) continue;
    lights.push({ x: b.x, y: b.y, radius: BRAZIER_RADIUS, intensity: 0.95 * flicker(b.seed, t), color: FIRE });
  }
  objects.forEach((o, index) => {
    if (o.kind === "guard") {
      // The lantern swings ahead of the guard; a stunned guard's lantern hangs low and dim.
      const ahead = o.stunned ? 2 : 12;
      const angle = o.angle ?? 0;
      lights.push({
        x: o.x + Math.cos(angle) * ahead,
        y: o.y + Math.sin(angle) * ahead,
        radius: LANTERN_RADIUS,
        intensity: (o.stunned ? 0.25 : 0.7) * flicker(index + 11, t),
        color: LANTERN,
      });
    } else if (o.kind === "camera") {
      lights.push({ x: o.x, y: o.y, radius: 46, intensity: o.alert ? 0.7 : 0.3, color: CAMERA_RED });
    }
  });
  return lights;
}

/** Summed light at a world point: {amount, r, g, b}; amount is unclamped. */
export function lightAt(lights, x, y) {
  let amount = 0;
  let r = 0;
  let g = 0;
  let b = 0;
  for (const light of lights) {
    const dx = x - light.x;
    const dy = y - light.y;
    const d2 = dx * dx + dy * dy;
    const r2 = light.radius * light.radius;
    if (d2 >= r2) continue;
    const f = 1 - d2 / r2;
    const a = f * f * light.intensity;
    amount += a;
    r += a * light.color[0];
    g += a * light.color[1];
    b += a * light.color[2];
  }
  return { amount, r, g, b };
}

/**
 * Lights near a point, converted to tile units for the floor's inner loop.
 * Returns flat Float32Array records: [x, y, radius², intensity·r, intensity·g, intensity·b].
 */
export function packLights(lights, cx, cy, reach) {
  const near = lights.filter((l) => Math.hypot(l.x - cx, l.y - cy) < reach + l.radius);
  const out = new Float32Array(near.length * 6);
  near.forEach((l, i) => {
    const o = i * 6;
    out[o] = l.x / TILE;
    out[o + 1] = l.y / TILE;
    out[o + 2] = (l.radius / TILE) ** 2;
    out[o + 3] = l.intensity * l.color[0];
    out[o + 4] = l.intensity * l.color[1];
    out[o + 5] = l.intensity * l.color[2];
  });
  return out;
}
