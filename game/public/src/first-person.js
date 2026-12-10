import { TILE } from "./level.js";
import { waveRadius } from "./heartbeat.js";

const VIEW_SPREAD = Math.tan(Math.PI / 5);
const RAY_COUNT = 640;
const WALL_HEIGHT = 64;
const CHASE_HEIGHT = 37;
// Sole positions in atlas cells, measured from the top of each 512 px gait frame.
const GAIT_FOOT_ROWS = [[496, 482, 496, 486], [465, 449, 460, 448]];

export function toWorldMovement(heading, strafe, forward) {
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  return { x: cos * forward - sin * strafe, y: sin * forward + cos * strafe };
}

/** Traverse tiles by crossing successive grid boundaries. Direction has a forward component of one. */
export function castViewRay(level, origin, dx, dy) {
  let x = Math.floor(origin.x / TILE);
  let y = Math.floor(origin.y / TILE);
  const sx = Math.sign(dx);
  const sy = Math.sign(dy);
  const stepX = dx ? TILE / Math.abs(dx) : Infinity;
  const stepY = dy ? TILE / Math.abs(dy) : Infinity;
  let nextX = dx ? ((x + (sx > 0 ? 1 : 0)) * TILE - origin.x) / dx : Infinity;
  let nextY = dy ? ((y + (sy > 0 ? 1 : 0)) * TILE - origin.y) / dy : Infinity;
  for (let step = 0; step <= level.cols + level.rows; step++) {
    const vertical = nextX < nextY;
    const depth = vertical ? nextX : nextY;
    if (vertical) {
      x += sx;
      nextX += stepX;
    } else {
      y += sy;
      nextY += stepY;
    }
    if (level.blocksSightAt((x + 0.5) * TILE, (y + 0.5) * TILE)) {
      const along = vertical ? origin.y + dy * depth : origin.x + dx * depth;
      return { depth, tile: level.grid[y]?.[x] ?? "#", vertical, seam: along - Math.floor(along / TILE) * TILE };
    }
  }
  return { depth: Infinity, tile: "#", vertical: false, seam: 0 };
}

export function getChaseCamera(level, player) {
  const back = toWorldMovement(player.heading, 0, -1);
  const clearance = castViewRay(level, player, back.x, back.y).depth;
  const distance = Math.max(0, Math.min(84, clearance - 7));
  return {
    x: player.x + back.x * distance,
    y: player.y + back.y * distance,
    heading: player.heading,
    distance,
  };
}

function relativeToCamera(point, player, cos, sin) {
  const x = point.x - player.x;
  const y = point.y - player.y;
  return { depth: x * cos + y * sin, across: y * cos - x * sin };
}

export function nearbyPatrols(level, player, watchers) {
  const cos = Math.cos(player.heading);
  const sin = Math.sin(player.heading);
  let ahead = false;
  let behind = false;
  for (const guard of watchers) {
    if (guard.dormant || guard.stunned > 0 || guard.state === "camera" || !guard.route.length || guard.wait > 0) continue;
    const { depth, across } = relativeToCamera(guard, player, cos, sin);
    const clear = level.lineOfSight(player.x, player.y, guard.x, guard.y);
    if (Math.hypot(depth, across) > (clear ? 170 : 95)) continue;
    if (depth < 0) behind = true;
    else ahead = true;
  }
  return { ahead, behind };
}

export function drawThirdPerson(ctx, level, player, objects, width, height, art, invisible) {
  const camera = getChaseCamera(level, player);
  const horizon = height * 0.43 + (player.moving ? Math.cos(player.stride * 2) * 1.8 : 0);
  drawPerspective(ctx, level, camera, objects, width, height, horizon, art);
  drawPlayerAnimation(ctx, player, camera.distance, width, height, horizon, art, invisible);
  return horizon;
}

function drawPerspective(ctx, level, camera, objects, width, height, horizon, art) {
  const cos = Math.cos(camera.heading);
  const sin = Math.sin(camera.heading);
  const focal = width / (2 * VIEW_SPREAD);
  const column = width / RAY_COUNT;
  const distances = new Float64Array(RAY_COUNT);
  drawGround(ctx, level, camera, cos, sin, width, height, horizon, focal, art);
  for (let i = 0; i < RAY_COUNT; i++) {
    const plane = (2 * (i + 0.5) / RAY_COUNT - 1) * VIEW_SPREAD;
    const hit = castViewRay(level, camera, cos - sin * plane, sin + cos * plane);
    distances[i] = hit.depth;
    const depth = Math.max(3, hit.depth);
    const top = horizon - (WALL_HEIGHT - CHASE_HEIGHT) * focal / depth;
    const size = WALL_HEIGHT * focal / depth;
    const light = Math.max(0.18, 1 / (1 + depth / 210)) * (hit.vertical ? 0.82 : 1);
    const groove = hit.tile === "O" && hit.seam % 8 < 2;
    const colors = groove ? [144, 130, 106] : hit.tile === "O" ? [217, 201, 163] : [182, 160, 127];
    ctx.fillStyle = `rgb(${colors.map((color) => Math.round(color * light)).join(",")})`;
    const x = Math.floor(i * column);
    const w = Math.floor((i + 1) * column) - x;
    if (art.textures.naturalWidth) {
      const halfWidth = Math.floor(art.textures.naturalWidth / 2);
      const halfHeight = Math.floor(art.textures.naturalHeight / 2);
      const srcX = (hit.tile === "O" ? halfWidth : 0) + Math.min(halfWidth - 1, Math.floor(hit.seam / TILE * halfWidth));
      const topVisible = Math.max(0, top);
      const bottomVisible = Math.min(height, top + size);
      if (bottomVisible > topVisible) {
        ctx.drawImage(art.textures, srcX, (topVisible - top) / size * halfHeight, 1,
          (bottomVisible - topVisible) / size * halfHeight, x, topVisible, w, bottomVisible - topVisible);
        ctx.fillStyle = `rgba(34,48,42,${0.13 + (1 - light) * 0.62})`;
        ctx.fillRect(x, topVisible, w, bottomVisible - topVisible);
      }
      continue;
    }
    ctx.fillRect(x, top, w, size);
    ctx.fillStyle = "rgba(40,29,22,0.36)";
    ctx.fillRect(x, top + size * 0.91, w, size * 0.09);
    ctx.fillStyle = "rgba(255,229,175,0.21)";
    ctx.fillRect(x, top + size * 0.11, w, size * 0.037);
    if (hit.tile !== "O" && hit.seam < 1.2) {
      ctx.fillStyle = "rgba(31,28,24,0.25)";
      ctx.fillRect(x, top, w, size);
    }
  }
  const points = objects.map((object) => ({ object, ...relativeToCamera(object, camera, cos, sin) }));
  for (const { object, depth, across } of points.sort((a, b) => b.depth - a.depth)) {
    if (depth < 8 || Math.abs(across) > depth * VIEW_SPREAD + 20) continue;
    const scale = focal / depth;
    const x = width / 2 + across * scale;
    const foot = horizon + CHASE_HEIGHT * scale;
    const half = 18 * scale;
    const first = Math.max(0, Math.floor((x - half) / column));
    const last = Math.min(RAY_COUNT - 1, Math.floor((x + half) / column));
    ctx.save();
    ctx.beginPath();
    for (let i = first; i <= last; i++) {
      if (depth < distances[i]) ctx.rect(i * column, 0, column + 1, height);
    }
    ctx.clip();
    drawObject(ctx, object, x, foot, scale, art.guard);
    ctx.restore();
  }
}

function drawGround(ctx, level, camera, cos, sin, width, height, horizon, focal, art) {
  const floorHeight = height - horizon;
  const sky = ctx.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, "#4c675a");
  sky.addColorStop(1, "#87917a");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, horizon);
  if (art.canopy.naturalWidth) ctx.drawImage(art.canopy, 0, 0, width, horizon + 3);
  ctx.fillStyle = "#526659";
  ctx.fillRect(0, horizon, width, floorHeight);
  const surface = art.floorSurface;
  if (!surface || !art.textures.naturalWidth) return;
  if (!surface.tiles) {
    surface.atlasContext.drawImage(art.textures, 0, 0, 256, 256);
    surface.tiles = surface.atlasContext.getImageData(0, 0, 256, 256)?.data;
    surface.frame = surface.context.createImageData(surface.canvas.width, surface.canvas.height);
  }
  if (!surface.tiles || !surface.frame) return;
  const { canvas, context, tiles, frame } = surface;
  for (let y = 0, index = 0; y < canvas.height; y++) {
    const forward = CHASE_HEIGHT * focal / ((y + 0.5) / canvas.height * floorHeight);
    const visibility = Math.max(0, 1 - forward / 680);
    for (let x = 0; x < canvas.width; x++, index += 4) {
      const side = ((x + 0.5) / canvas.width - 0.5) * width * forward / focal;
      const wx = (camera.x + forward * cos - side * sin) / TILE;
      const wy = (camera.y + forward * sin + side * cos) / TILE;
      const col = Math.floor(wx);
      const row = Math.floor(wy);
      const tile = level.grid[row]?.[col];
      const texX = wx * 0.5;
      const texY = wy * 0.5;
      const tileX = Math.floor((texX - Math.floor(texX)) * 128) + (tile === "B" ? 128 : 0);
      const tileY = Math.floor((texY - Math.floor(texY)) * 128) + 128;
      const sample = (tileY * 256 + tileX) * 4;
      const shade = tile === "~" ? 0.6 : 0.92;
      const material = tile === "B" || tile === "m" ? 1 : 0.46;
      frame.data[index] = 82 + ((tiles[sample] * material + 181 * (1 - material)) * shade - 82) * visibility;
      frame.data[index + 1] = 102 + ((tiles[sample + 1] * material + 173 * (1 - material)) * shade - 102) * visibility;
      frame.data[index + 2] = 89 + ((tiles[sample + 2] * material + 151 * (1 - material)) * shade - 89) * visibility;
      frame.data[index + 3] = 255;
    }
  }
  context.putImageData(frame, 0, 0);
  ctx.drawImage(canvas, 0, horizon, width, floorHeight);
}

function drawPlayerAnimation(ctx, player, distance, width, height, horizon, art, invisible) {
  const image = player.moving ? art.gaits : art.idle;
  if (!image.naturalWidth) return;
  const columns = player.moving ? 4 : 2;
  const rows = player.moving ? 2 : 1;
  const frame = player.moving ? Math.floor(player.stride / (Math.PI / 2)) % columns : Number(player.sneaking);
  const row = player.moving && player.sneaking ? 1 : 0;
  const frameWidth = image.naturalWidth / columns;
  const frameHeight = image.naturalHeight / rows;
  const footRow = player.moving ? GAIT_FOOT_ROWS[row][frame] : 960;
  const focal = width / (2 * VIEW_SPREAD);
  const scale = focal / Math.max(26, distance);
  const spriteHeight = Math.min(height * 0.45, 36 * scale);
  const spriteWidth = spriteHeight * frameWidth / frameHeight;
  const groundY = Math.min(height - 4, horizon + CHASE_HEIGHT * scale) - spriteHeight * 0.035;
  const x = width / 2;
  ctx.save();
  ctx.fillStyle = "rgba(33,36,27,0.24)";
  ctx.beginPath();
  ctx.ellipse(x, groundY, spriteWidth * 0.23, spriteHeight * 0.028, 0, 0, Math.PI * 2);
  ctx.fill();
  if (invisible) ctx.globalAlpha = 0.38;
  ctx.drawImage(image, frame * frameWidth, row * frameHeight, frameWidth, frameHeight,
    x - spriteWidth / 2, groundY - spriteHeight * footRow / frameHeight, spriteWidth, spriteHeight);
  ctx.restore();
}

function drawObject(ctx, object, x, foot, s, guardArt) {
  ctx.save();
  ctx.translate(x, foot);
  ctx.scale(s, s);
  ctx.fillStyle = object.color;
  if (object.kind === "guard" && guardArt.naturalWidth) {
    ctx.fillStyle = "rgba(35,35,25,0.34)";
    ctx.beginPath();
    ctx.ellipse(0, -1, 10, 3, 0, 0, Math.PI * 2);
    ctx.fill();
    const height = 44;
    const width = height * guardArt.naturalWidth / guardArt.naturalHeight;
    ctx.drawImage(guardArt, -width / 2, -height, width, height);
    if (object.alert) {
      const radius = Math.min(1.5, 6 / s);
      ctx.fillStyle = object.color;
      ctx.beginPath();
      ctx.moveTo(0, -45 - radius);
      ctx.lineTo(radius, -45);
      ctx.lineTo(0, -45 + radius);
      ctx.lineTo(-radius, -45);
      ctx.closePath();
      ctx.fill();
    }
  } else if (object.kind === "guard") {
    ctx.fillRect(-5, -16, 4, 16);
    ctx.fillRect(2, -16, 4, 16);
    ctx.beginPath();
    ctx.moveTo(-7, -30);
    ctx.lineTo(7, -30);
    ctx.lineTo(10, -12);
    ctx.lineTo(-10, -12);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#c0ab86";
    ctx.beginPath();
    ctx.arc(0, -35, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#443d32";
    ctx.fillRect(-7, -25, 14, 3);
  } else {
    const y = object.kind === "camera" ? -44 : -15;
    ctx.beginPath();
    ctx.moveTo(0, y - 7);
    ctx.lineTo(8, y);
    ctx.lineTo(0, y + 7);
    ctx.lineTo(-8, y);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

export function drawTacticalMap(ctx, level, player, objects, waves, x, y, width, height) {
  const scale = 0.36;
  const originX = x + width / 2 - player.x * scale;
  const originY = y + height / 2 - player.y * scale;
  const tileSize = TILE * scale;
  const cos = Math.cos(player.heading);
  const sin = Math.sin(player.heading);
  ctx.save();
  ctx.fillStyle = "rgba(24,40,33,0.93)";
  ctx.strokeStyle = "#bea77b";
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.roundRect(x - 4, y - 4, width + 8, height + 8, 10);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, 7);
  ctx.clip();
  const left = Math.max(0, Math.floor((x - originX) / tileSize));
  const right = Math.min(level.cols - 1, Math.floor((x + width - originX) / tileSize));
  const top = Math.max(0, Math.floor((y - originY) / tileSize));
  const bottom = Math.min(level.rows - 1, Math.floor((y + height - originY) / tileSize));
  for (let row = top; row <= bottom; row++) {
    for (let col = left; col <= right; col++) {
      const tile = level.grid[row][col];
      if (tile === "#" || tile === "O") continue;
      ctx.fillStyle = tile === "B" ? "#4b7777" : tile === "~" ? "#688970" : "#9eaa91";
      ctx.fillRect(originX + col * tileSize, originY + row * tileSize, tileSize + 0.3, tileSize + 0.3);
    }
  }
  for (const object of objects) {
    const { depth, across } = relativeToCamera(object, player, cos, sin);
    const isWatcher = object.kind === "guard" || object.kind === "camera";
    if (isWatcher && (depth <= 0 || Math.abs(across) > depth * VIEW_SPREAD ||
      !level.lineOfSight(player.x, player.y, object.x, object.y))) continue;
    let px = originX + object.x * scale;
    let py = originY + object.y * scale;
    if (object.kind === "objective") {
      px = Math.max(x + 9, Math.min(x + width - 9, px));
      py = Math.max(y + 9, Math.min(y + height - 9, py));
    }
    ctx.fillStyle = object.color;
    ctx.beginPath();
    ctx.arc(px, py, object.kind === "objective" ? 3.5 : 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const wave of waves) {
    ctx.strokeStyle = wave.stun ? "#38bdf8" : "#ff5d73";
    ctx.globalAlpha = Math.max(0, 0.85 * (1 - wave.age / 0.9));
    ctx.beginPath();
    ctx.arc(originX + wave.x * scale, originY + wave.y * scale, waveRadius(wave) * scale, 0, 2 * Math.PI);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.translate(x + width / 2, y + height / 2);
  ctx.rotate(player.heading);
  ctx.fillStyle = "rgba(255,247,218,0.30)";
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(22, 10);
  ctx.lineTo(22, -10);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#fff6df";
  ctx.strokeStyle = "#495c50";
  ctx.beginPath();
  ctx.moveTo(7, 0);
  ctx.lineTo(-4, 4);
  ctx.lineTo(-4, -4);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}
