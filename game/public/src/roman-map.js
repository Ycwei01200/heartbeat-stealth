import { TILE } from "./level.js";

const PALETTES = [
  { paving: ["#8a8066", "#958b72", "#a2977d"], stone: "#b6a686", mortar: "#655a49", mosaic: "#577364", accent: "#d6b784" },
  { paving: ["#697977", "#798887", "#879591"], stone: "#aab3a8", mortar: "#4c5956", mosaic: "#406872", accent: "#c9baa0" },
  { paving: ["#786c72", "#86777b", "#918287"], stone: "#ac9a94", mortar: "#55464e", mosaic: "#755451", accent: "#d5b58d" },
];

/** Static terrain. The game caches this layer before adding vision, actors and objective markers. */
export function paintRomanMap(ctx, level) {
  const palette = PALETTES[level.index];
  for (const [row, tiles] of level.grid.entries()) {
    for (const [col, tile] of tiles.entries()) {
      const x = col * TILE;
      const y = row * TILE;
      ctx.fillStyle = palette.paving[(row * 11 + col * 7 + row * col) % palette.paving.length];
      ctx.fillRect(x, y, TILE, TILE);
      ctx.strokeStyle = palette.mortar;
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, TILE - 1, TILE - 1);
      if (tile === "#") {
        paintWall(ctx, x, y, palette, level.grid[row + 1]?.[col] !== "#");
      } else if (tile === "O") {
        paintColumn(ctx, x, y, palette);
      } else if (tile === "B") {
        paintPool(ctx, x, y, level.grid, row, col);
      } else if (tile === "m") {
        paintMosaic(ctx, x, y, palette);
      } else if (tile === "~") {
        paintShadow(ctx, x, y);
      }
    }
  }
}

function paintWall(ctx, x, y, palette, exposed) {
  ctx.fillStyle = palette.mortar;
  ctx.fillRect(x, y, TILE, TILE);
  ctx.fillStyle = palette.stone;
  ctx.fillRect(x + 2, y + 2, TILE - 4, TILE - 7);
  ctx.fillStyle = "rgba(255,240,212,0.20)";
  ctx.fillRect(x + 2, y + 2, TILE - 4, 3);
  ctx.fillStyle = "rgba(33,24,27,0.2)";
  ctx.fillRect(x + 2, y + 17, TILE - 4, 1);
  ctx.fillRect(x + 23, y + 4, 1, 13);
  ctx.fillRect(x + 12, y + 18, 1, 17);
  if (exposed) {
    ctx.fillStyle = "#796552";
    ctx.fillRect(x, y + TILE - 7, TILE, 7);
    ctx.fillStyle = palette.accent;
    ctx.fillRect(x, y + TILE - 8, TILE, 2);
  }
}

function paintColumn(ctx, x, y, palette) {
  ctx.fillStyle = "#4c4c45";
  ctx.fillRect(x + 1, y + 2, TILE - 2, TILE - 3);
  ctx.fillStyle = palette.stone;
  ctx.fillRect(x + 4, y + 4, TILE - 8, TILE - 8);
  for (const [radius, color] of [[15, "#6f6555"], [12, "#d9c8a6"], [8, "#eee0bf"]]) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x + 20, y + 19, radius, 0, Math.PI * 2);
    ctx.fill();
  }
}

function paintPool(ctx, x, y, grid, row, col) {
  ctx.fillStyle = "#315e69";
  ctx.fillRect(x, y, TILE, TILE);
  ctx.fillStyle = "#e1cc9d";
  if (grid[row - 1]?.[col] !== "B") ctx.fillRect(x, y, TILE, 4);
  if (grid[row + 1]?.[col] !== "B") ctx.fillRect(x, y + 36, TILE, 4);
  if (grid[row][col - 1] !== "B") ctx.fillRect(x, y, 4, TILE);
  if (grid[row][col + 1] !== "B") ctx.fillRect(x + 36, y, 4, TILE);
  ctx.strokeStyle = "#79a6a1";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(x + 8, y + 13);
  ctx.quadraticCurveTo(x + 15, y + 7, x + 26, y + 13);
  ctx.moveTo(x + 13, y + 27);
  ctx.quadraticCurveTo(x + 23, y + 22, x + 31, y + 27);
  ctx.stroke();
}

function paintMosaic(ctx, x, y, palette) {
  ctx.fillStyle = palette.mosaic;
  ctx.fillRect(x + 1, y + 1, TILE - 2, TILE - 2);
  ctx.strokeStyle = palette.accent;
  ctx.strokeRect(x + 3.5, y + 3.5, TILE - 7, TILE - 7);
  ctx.beginPath();
  ctx.moveTo(x + 20, y + 9);
  ctx.lineTo(x + 31, y + 20);
  ctx.lineTo(x + 20, y + 31);
  ctx.lineTo(x + 9, y + 20);
  ctx.closePath();
  ctx.stroke();
  ctx.fillStyle = palette.accent;
  ctx.fillRect(x + 18, y + 18, 4, 4);
}

function paintShadow(ctx, x, y) {
  ctx.fillStyle = "#263d37";
  ctx.fillRect(x + 1, y + 1, TILE - 2, TILE - 2);
  ctx.strokeStyle = "#6d8971";
  ctx.beginPath();
  ctx.moveTo(x + 7, y + 31);
  ctx.lineTo(x + 7, y + 18);
  ctx.quadraticCurveTo(x + 20, y + 3, x + 33, y + 18);
  ctx.lineTo(x + 33, y + 31);
  ctx.stroke();
}
