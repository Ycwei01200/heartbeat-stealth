import { TILE } from "./level.js";

const PALETTES = [
  { paving: ["#8a8066", "#958b72", "#a2977d"], stone: "#b6a686", mortar: "#655a49", mosaic: "#577364", accent: "#d6b784" },
  { paving: ["#697977", "#798887", "#879591"], stone: "#aab3a8", mortar: "#4c5956", mosaic: "#406872", accent: "#c9baa0" },
  { paving: ["#786c72", "#86777b", "#918287"], stone: "#ac9a94", mortar: "#55464e", mosaic: "#755451", accent: "#d5b58d" },
];

const MOSAIC_OCHRE = "#c58a3a";
const MOSAIC_TERRACOTTA = "#a9502e";
const MOSAIC_CREAM = "#efe3c4";

/** Deterministic 0..1 value from a tile position, so the painted map is identical on every load. */
function hash(row, col, salt = 0) {
  const n = Math.sin(row * 127.1 + col * 311.7 + salt * 74.7) * 43758.5453;
  return n - Math.floor(n);
}

const isSolid = (tile) => tile === "#" || tile === "O";

/** Static terrain. The game caches this layer before adding vision, actors and objective markers. */
export function paintRomanMap(ctx, level) {
  const palette = PALETTES[level.index];
  const grid = level.grid;
  for (const [row, tiles] of grid.entries()) {
    for (const [col, tile] of tiles.entries()) {
      const x = col * TILE;
      const y = row * TILE;
      if (tile === "#") {
        paintWall(ctx, x, y, palette, row, col, grid[row + 1]?.[col] !== "#");
        continue;
      }
      paintFloor(ctx, x, y, palette, row, col, grid);
      if (tile === "O") paintColumn(ctx, x, y, palette);
      else if (tile === "B") paintPool(ctx, x, y, grid, row, col);
      else if (tile === "m") paintMosaic(ctx, x, y, palette);
      else if (tile === "~") paintShadow(ctx, x, y, row, col);
    }
  }
}

function paintFloor(ctx, x, y, palette, row, col, grid) {
  ctx.fillStyle = palette.paving[Math.floor(hash(row, col, 1) * palette.paving.length)];
  ctx.fillRect(x, y, TILE, TILE);
  // Per-tile tone: some slabs warmer, some cooler.
  const tone = hash(row, col, 2) - 0.5;
  ctx.fillStyle = tone >= 0
    ? `rgba(255,246,226,${(tone * 0.22).toFixed(3)})`
    : `rgba(40,30,20,${(-tone * 0.22).toFixed(3)})`;
  ctx.fillRect(x + 1, y + 1, TILE - 2, TILE - 2);
  if (hash(row, col, 3) > 0.7) {
    const a = hash(row, col, 4);
    const b = hash(row, col, 5);
    ctx.strokeStyle = "rgba(118,96,66,0.22)";
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(x + 3 + a * 10, y + 2);
    ctx.quadraticCurveTo(x + 18 + b * 6, y + 16 + a * 8, x + 37 - b * 6, y + 38 - a * 4);
    ctx.stroke();
  }
  // Ambient occlusion: solid neighbours darken the floor right next to them.
  if (isSolid(grid[row - 1]?.[col])) occlude(ctx, x, y, "n");
  if (isSolid(grid[row + 1]?.[col])) occlude(ctx, x, y, "s");
  if (isSolid(grid[row]?.[col - 1])) occlude(ctx, x, y, "w");
  if (isSolid(grid[row]?.[col + 1])) occlude(ctx, x, y, "e");
  ctx.strokeStyle = palette.mortar;
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, TILE - 1, TILE - 1);
}

/** Two bands of shade along the edge that faces a solid tile. */
function occlude(ctx, x, y, side) {
  for (const [inset, thickness, alpha] of [[0, 5, 0.22], [5, 5, 0.1]]) {
    ctx.fillStyle = `rgba(28,18,12,${alpha})`;
    if (side === "n") ctx.fillRect(x, y + inset, TILE, thickness);
    else if (side === "s") ctx.fillRect(x, y + TILE - inset - thickness, TILE, thickness);
    else if (side === "w") ctx.fillRect(x + inset, y, thickness, TILE);
    else ctx.fillRect(x + TILE - inset - thickness, y, thickness, TILE);
  }
}

function paintWall(ctx, x, y, palette, row, col, exposed) {
  ctx.fillStyle = "#2b231c";
  ctx.fillRect(x, y, TILE, TILE);
  const faceHeight = exposed ? 7 : 0;
  const top = y + 1;
  const bottom = y + TILE - faceHeight - 1;
  const split = y + 18;
  ctx.fillStyle = palette.stone;
  ctx.fillRect(x + 1, top, TILE - 2, bottom - top);
  // Staggered block joints: the upper and lower courses are offset.
  const upperJoint = hash(row, col, 4) < 0.5 ? 14 : 27;
  const lowerJoint = upperJoint === 14 ? 27 : 14;
  ctx.fillStyle = "rgba(58,44,32,0.5)";
  ctx.fillRect(x + 1, split, TILE - 2, 1);
  ctx.fillRect(x + upperJoint, top, 1, split - top);
  ctx.fillRect(x + lowerJoint, split, 1, bottom - split);
  // Lit top edge, shaded lower edge.
  ctx.fillStyle = "rgba(255,244,220,0.38)";
  ctx.fillRect(x + 1, top, TILE - 2, 3);
  ctx.fillStyle = "rgba(30,22,16,0.22)";
  ctx.fillRect(x + 1, bottom - 3, TILE - 2, 3);
  if (exposed) {
    ctx.fillStyle = "#5c4a37";
    ctx.fillRect(x, y + TILE - faceHeight, TILE, faceHeight);
    ctx.fillStyle = "rgba(230,206,160,0.5)";
    ctx.fillRect(x, y + TILE - faceHeight - 1, TILE, 1);
    ctx.fillStyle = "rgba(30,20,12,0.4)";
    ctx.fillRect(x + upperJoint, y + TILE - faceHeight + 1, 1, faceHeight - 2);
    ctx.fillRect(x, y + TILE - 1, TILE, 1);
  }
  if (hash(row, col, 6) > 0.6) paintIvy(ctx, x, y, row, col, exposed);
}

function paintIvy(ctx, x, y, row, col, exposed) {
  const cx = x + 6 + hash(row, col, 7) * 26;
  const cy = exposed ? y + TILE - 9 : y + 6 + hash(row, col, 8) * 4;
  ctx.fillStyle = "rgba(52,94,50,0.85)";
  for (let k = 0; k < 6; k++) {
    const dx = (hash(row, col, 10 + k) - 0.5) * 14;
    const dy = (hash(row, col, 20 + k) - 0.5) * 5;
    ctx.beginPath();
    ctx.ellipse(cx + dx, cy + dy, 2.6, 1.7, hash(row, col, 30 + k) * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = "rgba(128,176,98,0.75)";
  for (let k = 0; k < 3; k++) {
    ctx.beginPath();
    ctx.arc(cx + (hash(row, col, 40 + k) - 0.5) * 12, cy + (hash(row, col, 50 + k) - 0.5) * 4, 0.9, 0, Math.PI * 2);
    ctx.fill();
  }
}

function disc(ctx, x, y, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function paintColumn(ctx, x, y, palette) {
  // Soft shadow cast down and to the right.
  ctx.fillStyle = "rgba(28,18,12,0.3)";
  ctx.beginPath();
  ctx.ellipse(x + 22, y + 23, 15, 13, 0, 0, Math.PI * 2);
  ctx.fill();
  // Square plinth with a lit top edge and a shaded bottom edge.
  ctx.fillStyle = palette.stone;
  ctx.fillRect(x + 3, y + 3, TILE - 6, TILE - 6);
  ctx.fillStyle = "rgba(255,244,220,0.35)";
  ctx.fillRect(x + 3, y + 3, TILE - 6, 2);
  ctx.fillStyle = "rgba(40,30,20,0.3)";
  ctx.fillRect(x + 3, y + TILE - 5, TILE - 6, 2);
  // Round capital: shaft rim, marble top, abacus.
  disc(ctx, x + 20, y + 19, 14.5, "#7b6d5a");
  disc(ctx, x + 20, y + 18.5, 13, "#e8dab9");
  disc(ctx, x + 20, y + 18.5, 9, "#f7f0de");
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = "rgba(255,255,255,0.85)";
  ctx.beginPath();
  ctx.arc(x + 20, y + 18.5, 11.5, Math.PI * 1.1, Math.PI * 1.9);
  ctx.stroke();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = "rgba(70,56,40,0.45)";
  ctx.beginPath();
  ctx.arc(x + 20, y + 18.5, 11.5, Math.PI * 0.1, Math.PI * 0.9);
  ctx.stroke();
  disc(ctx, x + 16, y + 14, 2.2, "rgba(255,255,255,0.8)");
}

function paintPool(ctx, x, y, grid, row, col) {
  ctx.fillStyle = "#1f5f6a";
  ctx.fillRect(x, y, TILE, TILE);
  ctx.fillStyle = hash(row, col, 9) < 0.5 ? "#1a5461" : "#21606b";
  ctx.fillRect(x + 2, y + 2, TILE - 4, TILE - 4);
  // Coping stone on open sides, with a thin lighter water line just inside it.
  const open = [
    grid[row - 1]?.[col] !== "B",
    grid[row + 1]?.[col] !== "B",
    grid[row]?.[col - 1] !== "B",
    grid[row]?.[col + 1] !== "B",
  ];
  ctx.fillStyle = "#e1cc9d";
  if (open[0]) ctx.fillRect(x, y, TILE, 4);
  if (open[1]) ctx.fillRect(x, y + 36, TILE, 4);
  if (open[2]) ctx.fillRect(x, y, 4, TILE);
  if (open[3]) ctx.fillRect(x + 36, y, 4, TILE);
  ctx.fillStyle = "rgba(170,230,220,0.45)";
  if (open[0]) ctx.fillRect(x, y + 4, TILE, 1);
  if (open[1]) ctx.fillRect(x, y + 35, TILE, 1);
  if (open[2]) ctx.fillRect(x + 4, y, 1, TILE);
  if (open[3]) ctx.fillRect(x + 35, y, 1, TILE);
  // Ripple arcs.
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(170,222,214,0.55)";
  ctx.beginPath();
  ctx.moveTo(x + 8, y + 13);
  ctx.quadraticCurveTo(x + 15, y + 7, x + 26, y + 13);
  ctx.moveTo(x + 13, y + 27);
  ctx.quadraticCurveTo(x + 23, y + 22, x + 31, y + 27);
  ctx.stroke();
  ctx.strokeStyle = "rgba(170,222,214,0.3)";
  ctx.beginPath();
  ctx.moveTo(x + 5, y + 22);
  ctx.quadraticCurveTo(x + 10, y + 19, x + 16, y + 21);
  ctx.stroke();
  // Sky reflection highlight.
  ctx.fillStyle = "rgba(230,248,242,0.25)";
  ctx.beginPath();
  ctx.ellipse(x + 11, y + 10, 5, 1.8, -0.25, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(230,248,242,0.14)";
  ctx.beginPath();
  ctx.ellipse(x + 29, y + 30, 4, 1.4, -0.2, 0, Math.PI * 2);
  ctx.fill();
}

/** A 6 by 6 tessellated panel: terracotta and ochre checker outside, cream band, teal diamond core. */
function paintMosaic(ctx, x, y, palette) {
  ctx.fillStyle = MOSAIC_CREAM;
  ctx.fillRect(x, y, TILE, TILE);
  const cell = TILE / 6;
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 6; j++) {
      const ring = Math.min(i, 5 - i, j, 5 - j);
      ctx.fillStyle = ring === 0
        ? ((i + j) % 2 ? MOSAIC_TERRACOTTA : MOSAIC_OCHRE)
        : ring === 1 ? MOSAIC_CREAM : palette.mosaic;
      ctx.fillRect(x + i * cell + 0.4, y + j * cell + 0.4, cell - 0.8, cell - 0.8);
    }
  }
  ctx.fillStyle = MOSAIC_CREAM;
  ctx.beginPath();
  ctx.moveTo(x + 20, y + 12);
  ctx.lineTo(x + 28, y + 20);
  ctx.lineTo(x + 20, y + 28);
  ctx.lineTo(x + 12, y + 20);
  ctx.closePath();
  ctx.fill();
  disc(ctx, x + 20, y + 20, 2.2, MOSAIC_TERRACOTTA);
  ctx.strokeStyle = "#4a3a2c";
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, TILE - 1, TILE - 1);
}

/** Shade under a canopy: a darker floor with leafy, dappled edges. */
function paintShadow(ctx, x, y, row, col) {
  ctx.fillStyle = "#26392f";
  ctx.fillRect(x, y, TILE, TILE);
  ctx.fillStyle = "rgba(10,20,16,0.35)";
  ctx.fillRect(x, y, TILE, TILE);
  for (let k = 0; k < 5; k++) {
    disc(ctx, x + 6 + hash(row, col, 60 + k) * 28, y + 6 + hash(row, col, 70 + k) * 28, 2.5, "rgba(170,196,128,0.12)");
  }
  // Leaves along the four edges.
  for (let k = 0; k < 5; k++) {
    const t = (k + hash(row, col, 80 + k) * 0.5) / 5;
    const along = 3 + t * 34;
    const shade = hash(row, col, 90 + k) < 0.5 ? "#3f6240" : "#55774f";
    ctx.fillStyle = shade;
    const leaves = [
      [along, 3, 0.2],
      [along, TILE - 3, -0.2],
      [3, along, 1.37],
      [TILE - 3, along, -1.37],
    ];
    for (const [lx, ly, rot] of leaves) {
      ctx.beginPath();
      ctx.ellipse(x + lx, y + ly, 3.4, 1.8, rot, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.fillStyle = "rgba(109,137,113,0.5)";
  for (let k = 0; k < 4; k++) {
    disc(ctx, x + 4 + hash(row, col, 100 + k) * 32, y + 4 + hash(row, col, 110 + k) * 32, 0.9, "rgba(109,137,113,0.5)");
  }
}
