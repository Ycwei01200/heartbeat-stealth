import { TILE } from "./level.js";
import { waveRadius } from "./heartbeat.js";
import { wrapAngle } from "./guard.js";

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

/** How far behind Iona the chase camera sits when nothing is in the way. */
export const CHASE_DISTANCE = 84;

/**
 * How far behind Iona the camera can sit without entering a wall. Probes a narrow fan behind
 * her, not one line, so the distance changes gradually while the view swings past a corner.
 */
export function chaseDistance(level, player) {
  let clearance = Infinity;
  for (const spread of [-0.3, 0, 0.3]) {
    const angle = player.heading + Math.PI + spread;
    clearance = Math.min(clearance, castViewRay(level, player, Math.cos(angle), Math.sin(angle)).depth);
  }
  return Math.max(0, Math.min(CHASE_DISTANCE, clearance - 7));
}

/**
 * The chase camera orbits Iona: it always sits on the line straight behind her, so she stays the
 * centre of every turn. A wall behind her pulls it in closer; it never goes inside a wall.
 */
export function getChaseCamera(level, player) {
  const back = toWorldMovement(player.heading, 0, -1);
  // player.camDist is the smoothed distance from the game loop; never further than the wall allows.
  const distance = Math.min(chaseDistance(level, player), player.camDist ?? CHASE_DISTANCE);
  return {
    x: player.x + back.x * distance,
    y: player.y + back.y * distance,
    heading: player.heading,
    distance,
    near: Math.max(8, distance - 2), // guards between the camera and Iona are not drawn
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
  const nowMs = performance.now();
  for (const { object, depth, across } of points.sort((a, b) => b.depth - a.depth)) {
    if (depth < camera.near || Math.abs(across) > depth * VIEW_SPREAD + 20) continue;
    const scale = focal / depth;
    const x = width / 2 + across * scale;
    const foot = horizon + CHASE_HEIGHT * scale;
    const half = 18 * scale;
    const first = Math.max(0, Math.floor((x - half) / column));
    const last = Math.min(RAY_COUNT - 1, Math.floor((x + half) / column));
    let visible = false;
    ctx.save();
    ctx.beginPath();
    for (let i = first; i <= last; i++) {
      if (depth < distances[i]) {
        ctx.rect(i * column, 0, column + 1, height);
        visible = true;
      }
    }
    ctx.clip();
    drawObject(ctx, object, x, foot, scale, art.guard);
    ctx.restore();
    const watcher = object.kind === "guard" || object.kind === "camera";
    if (visible && watcher && (object.aware > 0.01 || object.investigating)) {
      const iconY = foot - (object.kind === "camera" ? 60 : 52) * scale;
      drawAwarenessIcon(ctx, x, iconY, object.aware ?? 0, Boolean(object.investigating), nowMs);
    }
  }
}

const ALERT_YELLOW = [251, 191, 36];
const ALERT_RED = [244, 63, 94];

function mixAlertColor(t) {
  const c = ALERT_YELLOW.map((v, i) => Math.round(v + (ALERT_RED[i] - v) * t));
  return `rgb(${c.join(",")})`;
}

/** Small awareness badge above a guard or camera: a ring that fills with awareness and a ? or ! glyph. */
function drawAwarenessIcon(ctx, x, y, aware, investigating, nowMs) {
  const t = Math.min(1, Math.max(0, aware));
  const radius = 14;
  const cy = y + Math.sin(nowMs / 180) * 2;
  const color = mixAlertColor(t);
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(10,14,12,0.85)";
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = "#d9b87a";
  ctx.stroke();
  if (t > 0) {
    ctx.beginPath();
    ctx.arc(x, cy, radius - 2, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * t);
    ctx.lineWidth = 3;
    ctx.strokeStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 8;
    ctx.stroke();
    ctx.shadowBlur = 0;
  }
  const alarmed = t >= 0.75;
  ctx.fillStyle = alarmed ? "#f43f5e" : "#fbbf24";
  ctx.font = "bold 16px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(alarmed ? "!" : "?", x, cy + 1);
  ctx.restore();
}

/**
 * Chevrons at the screen edge pointing toward watchers that have noticed Iona but are out of view.
 * Returns how many arrows were drawn.
 */
export function drawOffscreenAlerts(ctx, player, watchers, width, height, nowMs) {
  const halfAngle = Math.atan(VIEW_SPREAD);
  let drawn = 0;
  for (const watcher of watchers) {
    if (!(watcher.aware > 0.02)) continue;
    const rel = wrapAngle(Math.atan2(watcher.y - player.y, watcher.x - player.x) - player.heading);
    if (Math.abs(rel) <= halfAngle + 0.05) continue;
    const aware = Math.min(1, watcher.aware);
    const ax = width / 2 + Math.sin(rel) * (width / 2 - 70);
    const ay = height / 2 - Math.cos(rel) * (height / 2 - 70);
    const size = 18 + 14 * aware;
    const alpha = Math.min(1, aware * 2) * (0.55 + 0.45 * Math.sin(nowMs / 120));
    const color = mixAlertColor(aware);
    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate(rel - Math.PI / 2); // chevron points +x locally, so this points it outward toward the watcher
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.moveTo(size, 0);
    ctx.lineTo(-size * 0.5, -size * 0.6);
    ctx.lineTo(-size * 0.15, 0);
    ctx.lineTo(-size * 0.5, size * 0.6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    drawn++;
  }
  return drawn;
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
  // Larger, softer contact shadow: a flattened radial falloff under the feet.
  ctx.save();
  ctx.translate(x, groundY);
  ctx.scale(1, 0.12);
  const contact = ctx.createRadialGradient(0, 0, 0, 0, 0, spriteWidth * 0.5);
  contact.addColorStop(0, "rgba(33,36,27,0.34)");
  contact.addColorStop(0.55, "rgba(33,36,27,0.16)");
  contact.addColorStop(1, "rgba(33,36,27,0)");
  ctx.fillStyle = contact;
  ctx.beginPath();
  ctx.arc(0, 0, spriteWidth * 0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  if (player.moving) drawDustPuffs(ctx, player.stride, x, groundY, spriteWidth, spriteHeight);
  if (invisible) {
    ctx.globalAlpha = 0.38;
    ctx.shadowColor = "rgba(94,234,212,0.9)";
    ctx.shadowBlur = 18 + 4 * Math.sin(performance.now() / 180);
  }
  ctx.drawImage(image, frame * frameWidth, row * frameHeight, frameWidth, frameHeight,
    x - spriteWidth / 2, groundY - spriteHeight * footRow / frameHeight, spriteWidth, spriteHeight);
  ctx.restore();
}

/** Three faint dust puffs at the feet that expand and fade through each stride. */
function drawDustPuffs(ctx, stride, x, groundY, spriteWidth, spriteHeight) {
  for (let i = 0; i < 3; i++) {
    const t = (stride / (Math.PI * 2) + i / 3) % 1;
    const side = i === 0 ? -1 : i === 1 ? 0 : 1;
    const puffX = x + side * spriteWidth * (0.18 + 0.12 * t);
    ctx.fillStyle = `rgba(214,196,160,${(0.3 * (1 - t)).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(puffX, groundY + spriteHeight * 0.01, spriteWidth * (0.07 + 0.14 * t), spriteHeight * (0.015 + 0.03 * t), 0, 0, Math.PI * 2);
    ctx.fill();
  }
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
  const now = performance.now() / 1000;
  ctx.save();
  // Aged brass frame with a soft drop shadow.
  ctx.shadowColor = "rgba(0,0,0,0.45)";
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = "#3a2d1f";
  ctx.beginPath();
  ctx.roundRect(x - 4, y - 4, width + 8, height + 8, 10);
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = "#c9a96a";
  ctx.lineWidth = 1.25;
  ctx.stroke();
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, 7);
  ctx.clip();
  // Warm parchment ground.
  ctx.fillStyle = "#e6d3a3";
  ctx.fillRect(x, y, width, height);
  const left = Math.max(0, Math.floor((x - originX) / tileSize));
  const right = Math.min(level.cols - 1, Math.floor((x + width - originX) / tileSize));
  const top = Math.max(0, Math.floor((y - originY) / tileSize));
  const bottom = Math.min(level.rows - 1, Math.floor((y + height - originY) / tileSize));
  for (let row = top; row <= bottom; row++) {
    for (let col = left; col <= right; col++) {
      const tile = level.grid[row][col];
      const tx = originX + col * tileSize;
      const ty = originY + row * tileSize;
      const size = tileSize + 0.3;
      if (tile === "#") {
        ctx.fillStyle = "#3f352b";
        ctx.fillRect(tx, ty, size, size);
        ctx.fillStyle = "rgba(255,240,210,0.14)";
        ctx.fillRect(tx, ty, size, 1);
      } else if (tile === "O") {
        ctx.fillStyle = "#5b4c3c";
        ctx.beginPath();
        ctx.arc(tx + tileSize / 2, ty + tileSize / 2, tileSize * 0.34, 0, Math.PI * 2);
        ctx.fill();
      } else if (tile === "B") {
        ctx.fillStyle = "#2f7470";
        ctx.fillRect(tx, ty, size, size);
        ctx.fillStyle = "rgba(170,230,220,0.35)";
        ctx.fillRect(tx, ty, size, 0.8);
      } else if (tile === "~") {
        ctx.fillStyle = "#7d8462";
        ctx.fillRect(tx, ty, size, size);
      } else if (tile === "m") {
        ctx.fillStyle = "#c08a4e";
        ctx.fillRect(tx, ty, size, size);
      }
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
      drawObjectiveMark(ctx, px, py, object.color, now);
    } else if (object.kind === "intel") {
      ctx.fillStyle = "#e0b04a";
      ctx.strokeStyle = "#6b4a12";
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.rect(px - 2.2, py - 2.2, 4.4, 4.4);
      ctx.fill();
      ctx.stroke();
    } else if (object.kind === "guard") {
      drawGuardMark(ctx, object, px, py);
    } else {
      ctx.fillStyle = object.color;
      ctx.beginPath();
      ctx.arc(px, py, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.lineWidth = 1;
  for (const wave of waves) {
    ctx.strokeStyle = wave.stun ? "#7dd3fc" : "#f472b6";
    ctx.globalAlpha = Math.max(0, 0.85 * (1 - wave.age / 0.9));
    ctx.beginPath();
    ctx.arc(originX + wave.x * scale, originY + wave.y * scale, waveRadius(wave) * scale, 0, 2 * Math.PI);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  // Subtle vignette toward the parchment edges.
  const cx = x + width / 2;
  const cy = y + height / 2;
  const vignette = ctx.createRadialGradient(cx, cy, Math.min(width, height) * 0.3, cx, cy, Math.max(width, height) * 0.62);
  vignette.addColorStop(0, "rgba(90,60,30,0)");
  vignette.addColorStop(1, "rgba(90,60,30,0.42)");
  ctx.fillStyle = vignette;
  ctx.fillRect(x, y, width, height);
  // Player: a glowing pink arrow that rotates with the heading (the map stays north-up).
  ctx.translate(cx, cy);
  ctx.rotate(player.heading);
  ctx.fillStyle = "rgba(244,114,182,0.26)";
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(22, 10);
  ctx.lineTo(22, -10);
  ctx.closePath();
  ctx.fill();
  ctx.shadowColor = "rgba(244,114,182,0.95)";
  ctx.shadowBlur = 9;
  ctx.fillStyle = "#fbcfe8";
  ctx.strokeStyle = "#be185d";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(7, 0);
  ctx.lineTo(-4, 4);
  ctx.lineTo(-4, -4);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/** Red guard dot, with a translucent view wedge when the guard has a facing angle. */
function drawGuardMark(ctx, object, px, py) {
  if (Number.isFinite(object.angle)) {
    const reach = 16;
    const spread = 0.5;
    ctx.fillStyle = "rgba(248,113,113,0.2)";
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.arc(px, py, reach, object.angle - spread, object.angle + spread);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = object.color || "#dc2626"; // the guard's live colour: stunned, alerted or calm
  ctx.strokeStyle = "#4a1212";
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.arc(px, py, 2.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

/** Pulsing diamond for the objective, glowing in the object's own colour. */
function drawObjectiveMark(ctx, px, py, color, now) {
  const r = 4.6 * (1 + 0.18 * Math.sin(now * 4));
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = 8;
  ctx.fillStyle = color;
  ctx.strokeStyle = "#0f2a2a";
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(px, py - r);
  ctx.lineTo(px + r * 0.75, py);
  ctx.lineTo(px, py + r);
  ctx.lineTo(px - r * 0.75, py);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}
