import { test } from "node:test";
import assert from "node:assert/strict";
import {
  castViewRay, drawThirdPerson, getChaseCamera, nearbyPatrols, playerFraming, playerSpriteFrame, spriteSector, toWorldMovement,
} from "../public/src/first-person.js";
import { Level } from "../public/src/level.js";
import { Guard } from "../public/src/guard.js";

test("first-person movement is relative to the player's heading", () => {
  const result = toWorldMovement(Math.PI / 2, 0, 1);
  assert.ok(Math.abs(result.x) < 0.0001);
  assert.equal(result.y, 1);
  assert.deepEqual(toWorldMovement(0, 1, 0), { x: 0, y: 1 });
});

test("sprite selection follows all eight directions relative to the camera", () => {
  const art = Object.fromEntries(["idle", "gaits", "directions", "directionGaits"].map((name) =>
    [name, { name, naturalWidth: 960 }]));
  const player = { heading: 0.5, moving: true, sneaking: false, stride: Math.PI / 2 };
  const expected = [
    ["gaits", 0, 1, false],
    ["directionGaits", 3, 1, false],
    ["directions", 1, 3, false],
    ["directions", 2, 3, false],
    ["directions", 0, 3, false],
    ["directions", 2, 3, true],
    ["directions", 1, 3, true],
    ["directionGaits", 3, 1, true],
  ];
  const actual = expected.map((_, direction) => {
    const { image, row, col, mirror } = playerSpriteFrame({
      ...player, facingAngle: player.heading + direction * Math.PI / 4,
    }, art);
    return [image.name, row, col, mirror];
  });
  assert.deepEqual(actual, expected);

  const facingAngle = player.heading - Math.PI / 2;
  const crouch = playerSpriteFrame({ ...player, facingAngle, sneaking: true }, art);
  assert.deepEqual([crouch.image.name, crouch.row, crouch.col, crouch.mirror], ["directionGaits", 1, 1, true]);
  const idle = playerSpriteFrame({ ...player, facingAngle, moving: false }, art);
  assert.deepEqual([idle.image.name, idle.row, idle.col, idle.mirror], ["directions", 1, 0, true]);
});

test("small changes around a sprite-sector boundary do not flicker", () => {
  const radians = (degrees) => degrees * Math.PI / 180;
  assert.equal(spriteSector(radians(25), 0), 0);
  assert.equal(spriteSector(radians(29), 0), 1);
  assert.equal(spriteSector(radians(20), 1), 1);
  assert.equal(spriteSector(radians(16), 1), 0);
  assert.equal(spriteSector(radians(-25), 0), 0);
  assert.equal(spriteSector(radians(-29), 0), -1);
  assert.equal(spriteSector(radians(-178), 4), 4);
});

test("the walk atlas has a preparation pose, six gait cells and a planted stop", () => {
  const art = { walkRear: { naturalWidth: 1920 }, walkFront: { naturalWidth: 1920 } };
  const p = { stride: 0, spriteSector: -2, moving: true, sneaking: false };
  for (const [motion, motionTime, col] of [
    ["idle", 0, 0], ["start", 0.02, 1], ["pivot", 0.02, 1], ["settle", 0.02, 2], ["settle", 0.09, 0],
  ]) {
    const actual = playerSpriteFrame({ ...p, motion, motionTime }, art);
    assert.deepEqual([actual.image, actual.col, actual.row, actual.mirror], [art.walkFront, col, 1, true]);
  }
  for (let phase = 0; phase < 6; phase++) {
    const frame = playerSpriteFrame({ ...p, motion: "walk", stride: (phase + 0.25) * Math.PI / 3 }, art);
    assert.equal(frame.col, 2 + phase);
  }
});

test("the new sneak atlases keep the visual phase across all eight directions", () => {
  const art = { sneakRear: { naturalWidth: 1920 }, sneakFront: { naturalWidth: 1920 } };
  const player = { moving: true, sneaking: true, motion: "walk", stride: 0 };
  for (const [sector, row] of [[0, 0], [1, 1], [2, 1], [3, 2], [4, 0], [-3, 2], [-2, 1], [-1, 1]]) {
    const rear = Math.abs(sector) < 2;
    for (let phase = 0; phase < 6; phase++) {
      const stride = (phase + 0.25) * Math.PI / 3;
      const frame = playerSpriteFrame({ ...player, stride }, art, sector);
      assert.deepEqual([frame.image, frame.rows, frame.row, frame.col, frame.mirror],
        [rear ? art.sneakRear : art.sneakFront, rear ? 2 : 3, row, phase + 2, sector < 0]);
    }
  }
  const pick = (motion, motionTime) => playerSpriteFrame({ ...player, motion, motionTime, stride: Math.PI / 2 }, art, 0).col;
  assert.equal(pick("start", 0.03), 1);
  assert.equal(pick("settle", 0.03), 3);
  assert.equal(pick("settle", 0.09), 0);
  assert.equal(pick("idle", 0), 0);
});

test("rear-quarter idle and sneaking stay on the matching directional sprites", () => {
  const art = { rearQuarter: { naturalWidth: 720 }, directionGaits: { naturalWidth: 960 } };
  const p = { spriteSector: -1, stride: 0, moving: false, sneaking: false };
  for (const [moving, sneaking, stride, row, col] of [
    [false, false, 0, 0, 0], [false, true, 0, 0, 1],
    [true, true, 0, 0, 2], [true, true, Math.PI * 1.5, 1, 2],
  ]) {
    const frame = playerSpriteFrame({ ...p, moving, sneaking, stride }, art);
    assert.equal(frame.image, art.rearQuarter);
    assert.deepEqual([frame.row, frame.col, frame.mirror], [row, col, true]);
  }
});

test("view rays hit columns and see over pools to the far wall", () => {
  const column = castViewRay(new Level(0), { x: 340, y: 180 }, 1, 0);
  assert.equal(column.tile, "O");
  assert.equal(column.depth, 20);
  const pool = castViewRay(new Level(1), { x: 620, y: 60 }, 0, 1);
  assert.equal(pool.tile, "#");
  assert.ok(pool.depth > 140);
});

test("the chase camera stays straight behind Iona and cuts away walls it cannot avoid", () => {
  const level = new Level(0);
  for (const player of [{ x: 60, y: 60 }, { x: 580, y: 380 }]) {
    for (let a = 0; a < 16; a++) {
      const heading = (a / 16) * Math.PI * 2;
      const camera = getChaseCamera(level, { ...player, heading });
      // A wall closer than the minimum distance is cut away rather than pulling the camera into her.
      if (camera.clip === 0) assert.equal(level.isWallAt(camera.x, camera.y), false, `camera in a wall at heading ${heading}`);
      else assert.ok(camera.distance - camera.clip > 0, "the cut stops short of Iona");
      // On the line behind her, so she is the pivot of every turn.
      const back = toWorldMovement(heading, 0, -1);
      assert.ok(Math.abs(camera.x - (player.x + back.x * camera.distance)) < 1e-9);
      assert.ok(Math.abs(camera.y - (player.y + back.y * camera.distance)) < 1e-9);
    }
  }
  const backedUp = getChaseCamera(level, { x: 60, y: 60, heading: 0 });
  const open = getChaseCamera(level, { x: 580, y: 380, heading: 0 });
  assert.ok(backedUp.distance < open.distance, "a wall behind her pulls the camera in");
});

test("pitch and lateral composition leave the orbit position intact", () => {
  const level = new Level(0);
  const player = { x: 580, y: 380, heading: 0, camDist: 112, camPitch: 0 };
  const straight = getChaseCamera(level, player);
  const pitched = getChaseCamera(level, { ...player, camPitch: 0.12, camLead: 0.05 });
  assert.deepEqual([pitched.x, pitched.y, pitched.distance], [straight.x, straight.y, straight.distance]);
  const base = playerFraming(straight, 1280, 844);
  const lookingDown = playerFraming(pitched, 1280, 844);
  assert.ok(lookingDown.horizon < base.horizon);
  assert.ok(lookingDown.x < base.x);
  assert.ok(lookingDown.spriteHeight <= 844 * 0.55, "even a pulled-in camera keeps her under about half the view");
  // Looking down raises the camera instead of only sliding the picture, so her feet stay on the
  // floor (eye height below the horizon) and her chest stays on the same screen row.
  assert.ok(pitched.eye > straight.eye);
  for (const [camera, frame] of [[straight, base], [pitched, lookingDown]]) {
    const focal = 1280 / (2 * Math.tan(Math.PI / 5));
    assert.ok(Math.abs(frame.groundY - (frame.horizon + camera.eye * focal / camera.distance)) < 1e-9);
    assert.ok(Math.abs(frame.groundY - frame.spriteHeight * 30 / 36 - base.groundY + base.spriteHeight * 30 / 36) < 1e-9);
  }
});

test("an idle camera reuses the floor and rotation or a new level redraws it", () => {
  const gradient = { addColorStop() {} };
  const ctx = new Proxy({ createLinearGradient: () => gradient, createRadialGradient: () => gradient }, {
    get: (target, key) => target[key] ?? (() => {}),
  });
  let uploads = 0;
  const art = {
    textures: { naturalWidth: 256, naturalHeight: 256 }, canopy: {}, idle: {},
    floorSurface: {
      canvas: { width: 8, height: 6 },
      context: { putImageData() { uploads++; } },
      tiles: new Uint8ClampedArray(256 * 256 * 4),
      frame: { data: new Uint8ClampedArray(8 * 6 * 4) },
    },
  };
  const player = { x: 580, y: 380, heading: 0, stride: 0 };
  const level = new Level(0);
  // Firelight flickers in 24 steps a second; hold the clock so both draws see the same flame.
  const realNow = performance.now;
  performance.now = () => 1000;
  try {
    drawThirdPerson(ctx, level, player, [], 1280, 844, art, false);
    drawThirdPerson(ctx, level, player, [], 1280, 844, art, false);
  } finally {
    performance.now = realNow;
  }
  assert.equal(uploads, 1);
  player.heading = 0.2;
  drawThirdPerson(ctx, level, player, [], 1280, 844, art, false);
  assert.equal(uploads, 2);
  drawThirdPerson(ctx, new Level(1), player, [], 1280, 844, art, false);
  assert.equal(uploads, 3);
});

test("perspective draws each level backdrop and selects separate core and intel sprites", () => {
  const calls = [];
  const scenery = { naturalWidth: 1500, naturalHeight: 900 };
  const relics = { naturalWidth: 1200, naturalHeight: 600 };
  const gradient = { addColorStop() {} };
  const ctx = new Proxy({
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    drawImage: (...args) => calls.push(args),
  }, { get: (target, key) => target[key] ?? (() => {}) });
  const level = new Level(1);
  const player = { x: 60, y: 60, heading: 0, stride: 0 };
  const objects = [
    { x: 114, y: 64, kind: "objective", prop: "core" },
    { x: 126, y: 56, kind: "intel" },
    { x: 144, y: 60, kind: "objective", prop: "exit" },
  ];
  drawThirdPerson(ctx, level, player, objects, 1280, 720, {
    textures: {}, canopy: {}, scenery, relics, idle: {}, guard: {},
  }, false);
  assert.equal(calls.find(([image]) => image === scenery)?.[2], 300);
  assert.deepEqual(calls.filter(([image]) => image === relics).map(([, sx]) => sx), [600, 0]);
});

test("third-person terrain makes stealth shadows darker than the same lit stone", () => {
  const gradient = { addColorStop() {} };
  const ctx = new Proxy({ createLinearGradient: () => gradient }, {
    get: (target, key) => target[key] ?? (() => {}),
  });
  const pixels = new Uint8ClampedArray(8 * 6 * 4);
  const art = {
    textures: { naturalWidth: 256, naturalHeight: 256 }, canopy: {}, idle: {},
    floorSurface: {
      canvas: { width: 8, height: 6 },
      context: { putImageData() {} },
      tiles: new Uint8ClampedArray(256 * 256 * 4).fill(170),
      frame: { data: pixels },
    },
  };
  const player = { x: 580, y: 380, heading: 0, stride: 0 };
  const outdoor = new Level(0);
  const shadow = new Level(0);
  for (const [y, row] of outdoor.grid.entries()) {
    for (const [x, tile] of row.entries()) {
      if (tile === "." || tile === "~" || tile === "m") {
        row[x] = ".";
        shadow.grid[y][x] = "~";
      }
    }
  }
  drawThirdPerson(ctx, outdoor, player, [], 1280, 844, art, false);
  const lit = pixels.slice();
  drawThirdPerson(ctx, shadow, player, [], 1280, 844, art, false);
  const nearest = 4 * (5 * 8 + 4);
  assert.ok(lit[nearest] - pixels[nearest] >= 35);
  assert.ok(pixels[nearest + 2] - pixels[nearest] >= 5, "shadows read as cool");
});

test("patrol cues distinguish two moving guards from a stopped or stunned guard", () => {
  const level = new Level(0);
  const player = { x: 580, y: 380, heading: 0 };
  const ahead = { x: 665, y: 380, route: [{}], state: "patrol", wait: 0 };
  const behind = { x: 495, y: 380, route: [{}], state: "patrol", wait: 0 };
  assert.deepEqual(nearbyPatrols(level, player, [ahead, behind]), { ahead: true, behind: true });
  ahead.stunned = 1;
  behind.wait = 1;
  assert.deepEqual(nearbyPatrols(level, player, [ahead, behind]), { ahead: false, behind: false });
  ahead.stunned = 0;
  assert.deepEqual(nearbyPatrols(level, { ...player, heading: Math.PI }, [ahead]), { ahead: false, behind: true });
});

test("the garden's central passage can put moving patrols on both sides", () => {
  const level = new Level(0);
  const guards = level.guardDefs.map((def) => new Guard(level, def));
  const player = { x: 580, y: 380, heading: 0 };
  let overlappingFrames = 0;
  for (let frame = 0; frame < 3600; frame++) {
    for (const guard of guards) guard.update(1 / 60);
    const { ahead, behind } = nearbyPatrols(level, player, guards);
    if (ahead && behind) overlappingFrames++;
  }
  assert.ok(overlappingFrames >= 30, "the two directions overlap for at least half a second");
});

test("floor points project like the floor itself: centred ahead, lower when nearer, hidden behind", async () => {
  const { projectGround } = await import("../public/src/first-person.js");
  const project = projectGround({ x: 0, y: 0, heading: 0, center: 0.5, eye: 30 }, 1280, 300);
  const far = project(400, 0);
  const near = project(100, 0);
  assert.equal(far.x, 640);
  assert.ok(near.y > far.y && far.y > 300, "nearer floor sits lower on screen, all below the horizon");
  assert.ok(project(100, 40).x > 640, "+y is to the right when facing +x, as on the floor");
  assert.equal(project(-50, 0), null);
});

test("floor points behind a wall are hidden", async () => {
  const { projectGround } = await import("../public/src/first-person.js");
  const walls = new Float64Array(1280).fill(200);
  const project = projectGround({ x: 0, y: 0, heading: 0, center: 0.5, eye: 30 }, 1280, 300, walls);
  assert.ok(project(150, 0), "in front of the wall");
  assert.equal(project(260, 0), null, "past the wall in that column");
});
