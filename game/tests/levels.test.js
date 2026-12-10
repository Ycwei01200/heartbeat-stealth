// Every level must be well-formed and completable.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LEVELS, Level } from "../public/src/level.js";

test("Roman colonnades block sight and mosaics link alternate paths", () => {
  const court = new Level(0);
  const baths = new Level(1);
  const treasury = new Level(2);
  assert.equal(court.isWallTile(9, 4), true, "a column occupies the courtyard");
  assert.equal(court.lineOfSight(340, 180, 420, 180), false, "marble columns occlude sight");
  assert.equal(court.isShadowAt(700, 300), true, "the portico opening doubles as shadow");
  assert.equal(baths.grid[12][16], "m", "the bath hall has a middle crossing");
  assert.equal(baths.isWallTile(16, 12), false);
  assert.equal(baths.isWallTile(15, 4), true, "the cold pool is a solid obstacle");
  assert.equal(baths.blocksSightAt(620, 180), false, "guards can see across the pool");
  assert.equal(treasury.isShadowAt(780, 340), true, "the sanctuary side door is shaded");
});

for (const [i, def] of LEVELS.entries()) {
  test(`level ${def.name} is well-formed and completable`, () => {
    const lv = new Level(i);
    assert.deepEqual(lv.problems, []);
    assert.ok(lv.start && lv.core && lv.exit, "needs P, C and E");
    assert.ok(lv.path(lv.start, lv.core).length > 0, "core reachable from start");
    assert.ok(lv.path(lv.core, lv.exit).length > 0, "exit reachable from core");
    for (const it of lv.intel) assert.ok(lv.path(lv.start, it).length > 0, `intel at ${it.x},${it.y} reachable`);
    for (const g of def.guards) {
      for (let k = 0; k < g.path.length; k++) {
        const a = g.path[k];
        const b = g.path[(k + 1) % g.path.length];
        const pa = { x: (a[0] + 0.5) * 40, y: (a[1] + 0.5) * 40 };
        const pb = { x: (b[0] + 0.5) * 40, y: (b[1] + 0.5) * 40 };
        assert.ok(a[0] === b[0] && a[1] === b[1] ? true : lv.path(pa, pb).length > 0, `guard can walk ${a} -> ${b}`);
      }
    }
  });
}
