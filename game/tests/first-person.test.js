import { test } from "node:test";
import assert from "node:assert/strict";
import { castViewRay, getChaseCamera, nearbyPatrols, toWorldMovement } from "../public/src/first-person.js";
import { Level } from "../public/src/level.js";
import { Guard } from "../public/src/guard.js";

test("first-person movement is relative to the player's heading", () => {
  const result = toWorldMovement(Math.PI / 2, 0, 1);
  assert.ok(Math.abs(result.x) < 0.0001);
  assert.equal(result.y, 1);
  assert.deepEqual(toWorldMovement(0, 1, 0), { x: 0, y: 1 });
});

test("view rays hit columns and see over pools to the far wall", () => {
  const column = castViewRay(new Level(0), { x: 340, y: 180 }, 1, 0);
  assert.equal(column.tile, "O");
  assert.equal(column.depth, 20);
  const pool = castViewRay(new Level(1), { x: 620, y: 60 }, 0, 1);
  assert.equal(pool.tile, "#");
  assert.ok(pool.depth > 140);
});

test("the chase camera stays straight behind Iona and never goes inside a wall", () => {
  const level = new Level(0);
  for (const player of [{ x: 60, y: 60 }, { x: 580, y: 380 }]) {
    for (let a = 0; a < 16; a++) {
      const heading = (a / 16) * Math.PI * 2;
      const camera = getChaseCamera(level, { ...player, heading });
      assert.equal(level.isWallAt(camera.x, camera.y), false, `camera in a wall at heading ${heading}`);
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
