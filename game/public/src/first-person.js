import { TILE } from "./level.js";
import { waveRadius } from "./heartbeat.js";
import { wrapAngle } from "./guard.js";

const VIEW_SPREAD = Math.tan(Math.PI / 5);
const WALL_HEIGHT = 64;
const FLOOR_ATLAS_SIZE = 512;
const SCENE_LIGHT = [
  { sky: "#19294d", mist: [100, 128, 153], stone: [177, 174, 151] },
  { sky: "#102843", mist: [76, 125, 145], stone: [151, 177, 177] },
  { sky: "#251f3d", mist: [110, 96, 132], stone: [180, 151, 134] },
];
// Orbit camera: it circles a point at Iona's chest, and that point always lands on the same
// screen row, so zooming, wall pull-in and looking up or down never make her jump on screen.
const PIVOT_HEIGHT = 30;
const PIVOT_SCREEN = 0.42; // fraction of the view height where her chest sits
const EYE_MIN = 10; // the camera never dips under the floor...
const EYE_MAX = 56; // ...or rises above the walls (the raycaster cannot draw wall tops)
const MIN_CHASE = 72; // closest the camera gets; nearer walls are cut away instead
export const DEFAULT_PITCH = 0.12; // a slight look-down, like an open-world action game
// Sole positions in atlas cells, measured from the top of each 512 px gait frame.
const GAIT_FOOT_ROWS = [[496, 482, 496, 486], [465, 449, 460, 448]];

export function toWorldMovement(heading, strafe, forward) {
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  return { x: cos * forward - sin * strafe, y: sin * forward + cos * strafe };
}

/** Traverse tiles by crossing successive grid boundaries. Direction has a forward component of one. */
export function castViewRay(level, origin, dx, dy, minDepth = 0) {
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
    if (depth >= minDepth && level.blocksSightAt((x + 0.5) * TILE, (y + 0.5) * TILE)) {
      const along = vertical ? origin.y + dy * depth : origin.x + dx * depth;
      return { depth, tile: level.grid[y]?.[x] ?? "#", vertical, seam: along - Math.floor(along / TILE) * TILE };
    }
  }
  return { depth: Infinity, tile: "#", vertical: false, seam: 0 };
}

/** How far behind Iona the chase camera sits when nothing is in the way. */
export const CHASE_DISTANCE = 112;

/** Free space straight behind Iona, probed with a narrow fan so it changes gradually past corners. */
function wallClearance(level, player) {
  let clearance = Infinity;
  for (const spread of [-0.3, 0, 0.3]) {
    const angle = player.heading + Math.PI + spread;
    clearance = Math.min(clearance, castViewRay(level, player, Math.cos(angle), Math.sin(angle)).depth);
  }
  return Math.max(0, clearance - 7);
}

/**
 * How far behind Iona (along the ground) the camera sits. A wall behind her pulls it in, but
 * never nearer than MIN_CHASE: closer than that, the wall between camera and Iona is cut away.
 */
export function chaseDistance(level, player) {
  return Math.max(MIN_CHASE, Math.min(player.camRest ?? CHASE_DISTANCE, wallClearance(level, player)));
}

/** How far the camera may tilt at a given distance and still stay between floor and wall tops. */
export function pitchLimits(distance) {
  const d = Math.max(1, distance);
  return { min: -Math.atan((PIVOT_HEIGHT - EYE_MIN) / d), max: Math.atan((EYE_MAX - PIVOT_HEIGHT) / d) };
}

/**
 * The chase camera orbits Iona: it sits on the line straight behind her and looks at her chest,
 * so she stays the centre of every turn. Tilting raises or lowers the camera along that orbit.
 */
export function getChaseCamera(level, player) {
  const back = toWorldMovement(player.heading, 0, -1);
  // player.camDist is the smoothed distance from the game loop; never further than the wall allows.
  const clearance = wallClearance(level, player);
  const distance = Math.max(MIN_CHASE, Math.min(chaseDistance(level, player), player.camDist ?? Infinity));
  const limits = pitchLimits(distance);
  const pitch = Math.max(limits.min, Math.min(limits.max, player.camPitch ?? DEFAULT_PITCH));
  return {
    x: player.x + back.x * distance,
    y: player.y + back.y * distance,
    heading: player.heading,
    pitch,
    eye: PIVOT_HEIGHT + distance * Math.tan(pitch),
    center: 0.5 - (player.camLead ?? 0),
    distance,
    clip: Math.max(0, distance - clearance), // walls nearer than this are cut away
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

export function drawThirdPerson(ctx, level, player, objects, width, height, art, invisible, drawOnFloor) {
  const camera = getChaseCamera(level, player);
  const framing = playerFraming(camera, width, height);
  const { horizon } = framing;
  drawPerspective(ctx, level, camera, objects, width, height, horizon, art);
  // Ground effects (heartbeat rings) go on the floor under Iona, not over her.
  drawOnFloor?.(projectGround(camera, width, horizon, art.wallDepths));
  drawPlayerAnimation(ctx, player, framing, art, invisible);
  return horizon;
}

/**
 * Maps a point on the floor to the screen for this camera, or null when it is behind the
 * camera, too close to draw, or (given the wall depth of each screen column) behind a wall.
 * Same projection as the floor and the sprites.
 */
export function projectGround(camera, width, horizon, wallDepths) {
  const focal = width / (2 * VIEW_SPREAD);
  const cos = Math.cos(camera.heading);
  const sin = Math.sin(camera.heading);
  const eye = camera.eye ?? PIVOT_HEIGHT;
  return (wx, wy) => {
    const dx = wx - camera.x;
    const dy = wy - camera.y;
    const depth = dx * cos + dy * sin;
    if (depth < 12) return null;
    const across = dy * cos - dx * sin;
    const x = width * camera.center + across * focal / depth;
    if (wallDepths?.length) {
      const column = Math.floor(x / (width / wallDepths.length));
      if (column >= 0 && column < wallDepths.length && depth > wallDepths[column] + 2) return null;
    }
    return { x, y: horizon + eye * focal / depth };
  };
}

export function playerFraming(camera, width, height) {
  const focal = width / (2 * VIEW_SPREAD);
  const pivotY = height * PIVOT_SCREEN;
  // Looking down tips the horizon up by the same angle, which keeps her chest on pivotY.
  const horizon = pivotY - Math.tan(camera.pitch) * focal;
  const scale = focal / camera.distance;
  const spriteHeight = 36 * scale;
  // Her feet are on the floor exactly where the floor is drawn: eye height below the horizon.
  const groundY = horizon + (camera.eye ?? PIVOT_HEIGHT) * scale;
  return { x: width * camera.center, groundY, horizon, spriteHeight };
}

function drawPerspective(ctx, level, camera, objects, width, height, horizon, art) {
  const cos = Math.cos(camera.heading);
  const sin = Math.sin(camera.heading);
  const focal = width / (2 * VIEW_SPREAD);
  const rayCount = Math.ceil(width);
  const column = width / rayCount;
  if (art.wallDepths?.length !== rayCount) art.wallDepths = new Float64Array(rayCount);
  const distances = art.wallDepths;
  const centerX = width * camera.center;
  const wallArt = art.textures.naturalWidth ? art.textures : null;
  const halfWidth = wallArt ? Math.floor(wallArt.naturalWidth / 2) : 0;
  const halfHeight = wallArt ? Math.floor(wallArt.naturalHeight / 2) : 0;
  const eye = camera.eye ?? PIVOT_HEIGHT;
  const lightScheme = SCENE_LIGHT[level.index] ?? SCENE_LIGHT[0];
  drawGround(ctx, level, camera, cos, sin, width, height, horizon, focal, art, lightScheme);
  // Quantize the distance fog so neighboring columns can share their paint state.
  const fog = lightScheme.wallFog ??= Array.from({ length: 48 }, (_, i) =>
    `rgba(${lightScheme.mist.join(",")},${i / 64})`);
  for (let i = 0; i < rayCount; i++) {
    const plane = ((i + 0.5) * column - centerX) / focal;
    const hit = castViewRay(level, camera, cos - sin * plane, sin + cos * plane, camera.clip ?? 0);
    distances[i] = hit.depth;
    const depth = Math.max(3, hit.depth);
    const top = horizon - (WALL_HEIGHT - eye) * focal / depth;
    const size = WALL_HEIGHT * focal / depth;
    const light = Math.max(0.18, 1 / (1 + depth / 210)) * (hit.vertical ? 0.82 : 1);
    const x = Math.floor(i * column);
    const w = Math.floor((i + 1) * column) - x;
    if (wallArt) {
      const srcX = (hit.tile === "O" ? halfWidth : 0) + Math.min(halfWidth - 1, hit.seam / TILE * halfWidth);
      const topVisible = Math.max(0, top);
      const bottomVisible = Math.min(height, top + size);
      if (bottomVisible > topVisible) {
        ctx.drawImage(wallArt, srcX, (topVisible - top) / size * halfHeight, 1,
          (bottomVisible - topVisible) / size * halfHeight, x, topVisible, w, bottomVisible - topVisible);
        ctx.fillStyle = fog[Math.round((1 - light) * 42)];
        ctx.fillRect(x, topVisible, w, bottomVisible - topVisible);
      }
      continue;
    }
    const groove = hit.tile === "O" && hit.seam % 8 < 2;
    const colors = groove ? [144, 130, 106] : hit.tile === "O" ? [217, 201, 163] : [182, 160, 127];
    ctx.fillStyle = `rgb(${colors.map((color) => Math.round(color * light)).join(",")})`;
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
    if (depth < camera.near) continue;
    const scale = focal / depth;
    const x = centerX + across * scale;
    const foot = horizon + eye * scale;
    const half = 18 * scale;
    if (x + half < 0 || x - half > width) continue;
    const first = Math.max(0, Math.floor((x - half) / column));
    const last = Math.min(rayCount - 1, Math.floor((x + half) / column));
    let visible = false;
    let span = -1;
    ctx.save();
    ctx.beginPath();
    for (let i = first; i <= last + 1; i++) {
      if (i <= last && depth < distances[i]) {
        if (span < 0) span = i;
      } else if (span >= 0) {
        ctx.rect(span * column, 0, (i - span) * column, height);
        span = -1;
        visible = true;
      }
    }
    if (visible) {
      ctx.clip();
      drawObject(ctx, object, x, foot, scale, art, nowMs);
    }
    ctx.restore();
    const watcher = object.kind === "guard" || object.kind === "camera";
    if (visible && watcher && (object.aware > 0.01 || object.investigating)) {
      const iconY = foot - (object.kind === "camera" ? 60 : 52) * scale;
      drawAwarenessIcon(ctx, x, iconY, object.aware ?? 0, Boolean(object.investigating), nowMs);
    }
    if (visible && object.heard > 0) {
      // Just above the awareness badge, kept on screen when the guard is close.
      const badgeY = foot - (object.kind === "camera" ? 60 : 52) * scale;
      drawHeardTag(ctx, x, Math.max(14, badgeY - 30), object.heard);
    }
  }
}

/** "HEARD" over a guard your heartbeat ring just reached, fading out over its last half second. */
function drawHeardTag(ctx, x, y, life) {
  ctx.save();
  ctx.globalAlpha = Math.min(1, life * 2);
  ctx.font = "bold 13px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const w = ctx.measureText("HEARD").width + 14;
  ctx.fillStyle = "rgba(10,14,12,0.85)";
  ctx.fillRect(x - w / 2, y - 10, w, 20);
  ctx.strokeStyle = "#ff7a9c";
  ctx.lineWidth = 1;
  ctx.strokeRect(x - w / 2, y - 10, w, 20);
  ctx.fillStyle = "#ff7a9c";
  ctx.fillText("HEARD", x, y + 1);
  ctx.restore();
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
    const lead = player.camLead ?? 0;
    const edge = lead === 0 ? halfAngle : Math.atan(VIEW_SPREAD * (1 + Math.sign(rel) * 2 * lead));
    if (Math.abs(rel) <= edge + 0.05) continue;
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

function drawGround(ctx, level, camera, cos, sin, width, height, horizon, focal, art, { sky: zenith, mist, stone }) {
  const floorHeight = height - horizon;
  const sky = ctx.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, zenith);
  sky.addColorStop(1, `rgb(${mist.join(",")})`);
  ctx.fillStyle = sky;
  if (horizon > 0) {
    ctx.fillRect(0, 0, width, horizon);
    if (art.scenery?.naturalWidth) {
      const { naturalWidth, naturalHeight } = art.scenery;
      const band = Math.floor(naturalHeight / 3);
      const backdropWidth = width * 1.16;
      const backdropHeight = Math.max(horizon, backdropWidth * band / naturalWidth);
      const offset = (width - backdropWidth) * (0.5 + sin * 0.45);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, width, horizon + 1);
      ctx.clip();
      ctx.drawImage(art.scenery, 0, (level.index ?? 0) * band, naturalWidth, band,
        offset, horizon - backdropHeight, backdropWidth, backdropHeight);
      ctx.restore();
    } else if (art.canopy.naturalWidth) {
      ctx.drawImage(art.canopy, 0, 0, width, horizon + 3);
    }
  }
  ctx.fillStyle = `rgb(${mist.join(",")})`;
  ctx.fillRect(0, horizon, width, floorHeight);
  const surface = art.floorSurface;
  if (!surface || !art.textures.naturalWidth) return;
  if (!surface.tiles) {
    surface.atlasContext.drawImage(art.textures, 0, 0, FLOOR_ATLAS_SIZE, FLOOR_ATLAS_SIZE);
    surface.tiles = surface.atlasContext.getImageData(0, 0, FLOOR_ATLAS_SIZE, FLOOR_ATLAS_SIZE)?.data;
    surface.frame = surface.context.createImageData(surface.canvas.width, surface.canvas.height);
  }
  if (!surface.tiles || !surface.frame) return;
  const { canvas, context, tiles, frame } = surface;
  const cached = surface.floorPose;
  const eye = camera.eye ?? PIVOT_HEIGHT;
  if (cached?.level === level && cached.x === camera.x && cached.y === camera.y &&
      cached.heading === camera.heading && cached.center === camera.center &&
      cached.width === width && cached.floorHeight === floorHeight && cached.eye === eye) {
    ctx.drawImage(canvas, 0, horizon, width, floorHeight);
    return;
  }
  const grid = level.grid;
  const samplesPerRow = canvas.width;
  const pixelStep = width / (samplesPerRow * focal * TILE);
  const startOffset = 0.5 - samplesPerRow * camera.center;
  const data = frame.data;
  const atlasSize = Math.sqrt(tiles.length / 4);
  const halfAtlas = atlasSize / 2;
  const texelsPerTile = halfAtlas / 2;
  const [mistR, mistG, mistB] = mist;
  const [stoneR, stoneG, stoneB] = stone;
  for (let y = 0, index = 0; y < canvas.height; y++) {
    const forward = eye * focal / ((y + 0.5) / canvas.height * floorHeight);
    const visibility = Math.max(0, 1 - forward / 680);
    const dx = -sin * forward * pixelStep;
    const dy = cos * forward * pixelStep;
    const startX = (camera.x + forward * cos) / TILE + dx * startOffset;
    const startY = (camera.y + forward * sin) / TILE + dy * startOffset;
    for (let x = 0; x < samplesPerRow; x++, index += 4) {
      const wx = startX + dx * x;
      const wy = startY + dy * x;
      const tile = grid[Math.floor(wy)]?.[Math.floor(wx)];
      // The atlas repeats every two world tiles. Masking keeps negative coordinates wrapped.
      const tileX = (Math.floor(wx * texelsPerTile) & (halfAtlas - 1)) + (tile === "B" ? halfAtlas : 0);
      const tileY = (Math.floor(wy * texelsPerTile) & (halfAtlas - 1)) + halfAtlas;
      const sample = (tileY * atlasSize + tileX) * 4;
      const shade = tile === "~" ? 0.56 : 0.95;
      // At grazing angles the texture would shimmer. Blend it into the local stone color.
      const material = (tile === "B" || tile === "m" ? 1 : 0.7) * Math.min(1, 330 / forward);
      data[index] = mistR + ((tiles[sample] * material + stoneR * (1 - material)) * shade - mistR) * visibility;
      data[index + 1] = mistG + ((tiles[sample + 1] * material + stoneG * (1 - material)) * shade - mistG) * visibility;
      data[index + 2] = mistB + ((tiles[sample + 2] * material + stoneB * (1 - material)) * shade - mistB) * visibility;
      data[index + 3] = 255;
    }
  }
  context.putImageData(frame, 0, 0);
  surface.floorPose = { level, x: camera.x, y: camera.y, heading: camera.heading, center: camera.center, width, floorHeight, eye };
  ctx.drawImage(canvas, 0, horizon, width, floorHeight);
}

const DIRECTION_ROWS = [null, 3, 1, 2, 0]; // back, rear quarter, side, front quarter, front
const DIRECTION_SOLE = 304 / 320; // packed atlases share a foot baseline
const SECTOR_ANGLE = Math.PI / 4;
const SECTOR_HYSTERESIS = Math.PI / 36;

export function spriteSector(angle, previous) {
  const relative = wrapAngle(angle);
  if (previous !== undefined &&
      Math.abs(wrapAngle(relative - previous * SECTOR_ANGLE)) <= SECTOR_ANGLE / 2 + SECTOR_HYSTERESIS) {
    return previous;
  }
  const nearest = Math.round(relative / SECTOR_ANGLE);
  return nearest === -4 ? 4 : nearest || 0;
}

export function playerSpriteFrame(player, art, sector = player.spriteSector ?? spriteSector((player.facingAngle ?? player.heading) - player.heading)) {
  const direction = Math.abs(sector);
  const row = DIRECTION_ROWS[direction];
  const phase = Math.floor(player.stride / (Math.PI / 2)) % 4;
  const mirror = sector < 0;
  const rear = direction < 2;
  const gaitAtlas = player.sneaking
    ? (rear ? art.sneakRear : art.sneakFront)
    : (rear ? art.walkRear : art.walkFront);

  if (gaitAtlas?.naturalWidth) {
    const gaitPhase = Math.floor(player.stride / (Math.PI / 3)) % 6;
    const pose = player.motion ?? (player.moving ? "walk" : "idle");
    let col = 0;
    if (pose === "walk" || (pose === "settle" && player.motionTime < 0.055)) col = gaitPhase + 2;
    else if (pose === "start" || pose === "pivot") col = 1;
    return {
      image: gaitAtlas, columns: 8, rows: rear ? 2 : 3, col, row: rear ? direction : row,
      sole: DIRECTION_SOLE, mirror,
    };
  }

  if (direction === 1 && (!player.moving || player.sneaking) && art.rearQuarter?.naturalWidth) {
    const cell = player.moving ? phase + 2 : Number(player.sneaking);
    return { image: art.rearQuarter, columns: 3, rows: 2, col: cell % 3, row: Math.floor(cell / 3), sole: DIRECTION_SOLE, mirror };
  }

  if (direction === 1 && !player.sneaking && art.directionGaits?.naturalWidth) {
    return { image: art.directionGaits, columns: 4, rows: 4, col: player.moving ? phase : 0, row, sole: DIRECTION_SOLE, mirror };
  }
  if (direction >= 2 && player.sneaking && player.moving && art.directionGaits?.naturalWidth) {
    return { image: art.directionGaits, columns: 4, rows: 4, col: phase, row, sole: DIRECTION_SOLE, mirror };
  }
  if (direction >= 2 && art.directions?.naturalWidth) {
    const col = player.moving ? phase + 2 : Number(player.sneaking);
    return { image: art.directions, columns: 6, rows: 3, col, row, sole: DIRECTION_SOLE, mirror };
  }

  if (player.moving) {
    const row = Number(player.sneaking);
    return { image: art.gaits, columns: 4, rows: 2, col: phase, row, sole: GAIT_FOOT_ROWS[row][phase] / 512, mirror };
  }
  return { image: art.idle, columns: 2, rows: 1, col: Number(player.sneaking), row: 0, sole: 960 / 1024, mirror };
}

export function drawPlayerSprite(ctx, sprite, x, groundY, spriteHeight) {
  const { image, columns, rows, col, row, sole, mirror } = sprite;
  const frameWidth = image.naturalWidth / columns;
  const frameHeight = image.naturalHeight / rows;
  const spriteWidth = spriteHeight * frameWidth / frameHeight;
  ctx.save();
  ctx.translate(x, groundY);
  if (mirror) ctx.scale(-1, 1);
  ctx.drawImage(image, col * frameWidth, row * frameHeight, frameWidth, frameHeight,
    -spriteWidth / 2, -spriteHeight * sole, spriteWidth, spriteHeight);
  ctx.restore();
}

function drawPlayerAnimation(ctx, player, { x, groundY, spriteHeight }, art, invisible) {
  const sprite = playerSpriteFrame(player, art);
  const { image, columns, rows } = sprite;
  if (!image.naturalWidth) return;
  const spriteWidth = spriteHeight * (image.naturalWidth / columns) / (image.naturalHeight / rows);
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
  drawPlayerSprite(ctx, sprite, x, groundY, spriteHeight);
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

function drawObject(ctx, object, x, foot, s, art, nowMs) {
  ctx.save();
  ctx.translate(x, foot);
  ctx.scale(s, s);
  ctx.fillStyle = object.color;
  const guardArt = art.sentry?.naturalWidth ? art.sentry : art.guard;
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
  } else if (object.kind === "camera") drawSecurityCamera(ctx, object.color);
  else if (object.prop === "exit") drawExit(ctx, object.color);
  else drawRelic(ctx, object, art.relics, nowMs);
  ctx.restore();
}

function drawRelic(ctx, object, atlas, nowMs) {
  const intel = object.kind === "intel";
  const glow = ctx.createRadialGradient(0, -12, 0, 0, -12, 18);
  glow.addColorStop(0, intel ? "rgba(250,199,111,0.35)" : "rgba(116,248,255,0.7)");
  glow.addColorStop(1, "transparent");
  ctx.fillStyle = glow;
  ctx.globalAlpha = 0.78 + 0.22 * Math.sin(nowMs / 400);
  ctx.fillRect(-18, -30, 36, 36);
  ctx.globalAlpha = 1;
  ctx.fillStyle = "rgba(12,17,28,0.48)";
  ctx.beginPath();
  ctx.ellipse(0, -1, 11, 2.4, 0, 0, Math.PI * 2);
  ctx.fill();
  if (atlas?.naturalWidth) {
    const cellWidth = Math.floor(atlas.naturalWidth / 2);
    const width = intel ? 28 : 33;
    const height = width * atlas.naturalHeight / cellWidth;
    const base = intel ? 0.89 : 0.995;
    ctx.drawImage(atlas, intel ? cellWidth : 0, 0, cellWidth, atlas.naturalHeight,
      -width / 2, -height * base, width, height);
    return;
  }
  ctx.fillStyle = "#bda16d";
  ctx.fillRect(-6, -5, 12, 5);
  ctx.fillStyle = object.color;
  ctx.beginPath();
  ctx.moveTo(0, -23);
  ctx.lineTo(6, -15);
  ctx.lineTo(4, -7);
  ctx.lineTo(-4, -7);
  ctx.lineTo(-6, -15);
  ctx.closePath();
  ctx.fill();
}

function drawSecurityCamera(ctx, lampColor) {
  ctx.fillStyle = "#485564";
  ctx.fillRect(-0.8, -42, 1.6, 42);
  ctx.fillStyle = "#9eaeb7";
  ctx.fillRect(-1.2, -42, 0.7, 42);
  ctx.fillStyle = "#233145";
  ctx.fillRect(-6, -48, 12, 7);
  ctx.fillStyle = "#668296";
  ctx.fillRect(-6, -48, 12, 1.4);
  ctx.fillStyle = lampColor;
  ctx.beginPath();
  ctx.arc(2.5, -44.5, 2.1, 0, Math.PI * 2);
  ctx.fill();
}

function drawExit(ctx, color) {
  ctx.strokeStyle = color;
  ctx.fillStyle = "rgba(66,255,204,0.12)";
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  ctx.ellipse(0, -1, 15, 4.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-7, -1);
  ctx.lineTo(-7, -22);
  ctx.quadraticCurveTo(0, -31, 7, -22);
  ctx.lineTo(7, -1);
  ctx.stroke();
}

export function drawTacticalMap(ctx, level, player, objects, waves, x, y, width, height) {
  const scale = 0.26; // about 18 m across, so nearby patrols fit on the map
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
    // Every guard is on the map, like enemies on an open-world minimap. The ones Iona cannot
    // see right now are drawn faded, so the map still tells you who is watching.
    const seen = !isWatcher || (depth > 0 && Math.abs(across) <= depth * VIEW_SPREAD &&
      level.lineOfSight(player.x, player.y, object.x, object.y));
    ctx.globalAlpha = seen ? 1 : 0.6;
    if (object.kind === "guard") {
      // A guard beyond the map's edge is pinned to the rim, in the direction it stands.
      const inset = 6;
      const ex = Math.max(x + inset, Math.min(x + width - inset, originX + object.x * scale));
      const ey = Math.max(y + inset, Math.min(y + height - inset, originY + object.y * scale));
      drawGuardMark(ctx, object, ex, ey);
      continue;
    }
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
    } else {
      ctx.fillStyle = object.color;
      ctx.beginPath();
      ctx.arc(px, py, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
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
  ctx.arc(px, py, 3.4, 0, Math.PI * 2);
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
