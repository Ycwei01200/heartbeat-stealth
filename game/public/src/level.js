// The facility map and its guards. One level, hand-made.
//
// Legend:  # wall   . floor   P player start   C data core (objective)   E exit
//          ~ shadow (dark floor: you are harder to see while standing in it)

export const TILE = 40;

const MAP = [
  "################################",
  "#P.....#~~.......#.............#",
  "#......#~~.......#......C......#",
  "#......#...##....#.............#",
  "#..........##..........####....#",
  "#......#.........#.....#~~#....#",
  "####.###.........###.###~~#....#",
  "#~~....#.........#........#....#",
  "#~~....#####.#####........###.##",
  "#..............................#",
  "#......#####.#####.....#......~#",
  "###.####...#.#.........#......~#",
  "#......#...#.#...#######..######",
  "#......#.....#...#.............#",
  "#..##..#~~...#...#.............#",
  "#..##..###.###...#.....##......#",
  "#~~..............#.....##.....E#",
  "################################",
];

/**
 * Guards walk a loop of waypoints (tile coordinates).
 * `wait` is how long they stand and look around at each point.
 */
const GUARDS = [
  { path: [[3, 3], [3, 9], [10, 9], [3, 9]], wait: 1.2 },
  { path: [[9, 2], [15, 2], [15, 6], [9, 6]], wait: 0.8 },
  { path: [[19, 2], [29, 2], [29, 5], [19, 5]], wait: 1.0 },
  { path: [[18, 9], [29, 9], [29, 11], [24, 11], [18, 9]], wait: 1.0 },
  { path: [[19, 13], [30, 13], [30, 14], [19, 14]], wait: 1.4 },
  { path: [[2, 13], [5, 13], [5, 16], [12, 16], [5, 16]], wait: 1.0 },
];

export class Level {
  constructor() {
    this.rows = MAP.length;
    this.cols = MAP[0].length;
    this.grid = MAP.map((row) => row.split(""));
    for (const [i, row] of MAP.entries()) {
      if (row.length !== this.cols) console.warn(`map row ${i} has ${row.length} columns, expected ${this.cols}`);
    }
    this.start = this.find("P");
    this.core = this.find("C");
    this.exit = this.find("E");
    this.guardDefs = GUARDS;
    for (const g of GUARDS) {
      for (const [x, y] of g.path) if (this.isWallTile(x, y)) console.warn(`guard waypoint ${x},${y} is inside a wall`);
    }
  }

  find(ch) {
    for (let y = 0; y < this.rows; y++) {
      const x = this.grid[y].indexOf(ch);
      if (x >= 0) return { x: (x + 0.5) * TILE, y: (y + 0.5) * TILE };
    }
    return null;
  }

  isWallTile(tx, ty) {
    if (tx < 0 || ty < 0 || tx >= this.cols || ty >= this.rows) return true;
    return this.grid[ty][tx] === "#";
  }

  isWallAt(px, py) {
    return this.isWallTile(Math.floor(px / TILE), Math.floor(py / TILE));
  }

  isShadowAt(px, py) {
    const tx = Math.floor(px / TILE);
    const ty = Math.floor(py / TILE);
    return this.grid[ty]?.[tx] === "~";
  }

  /** Clear line of sight between two points (sampled every 6 px). */
  lineOfSight(ax, ay, bx, by) {
    const dist = Math.hypot(bx - ax, by - ay);
    const steps = Math.ceil(dist / 6);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (this.isWallAt(ax + (bx - ax) * t, ay + (by - ay) * t)) return false;
    }
    return true;
  }

  /** Distance a ray travels before hitting a wall, up to maxDist. */
  castRay(x, y, angle, maxDist) {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    for (let d = 0; d < maxDist; d += 5) {
      if (this.isWallAt(x + dx * d, y + dy * d)) return d;
    }
    return maxDist;
  }

  /** Shortest tile path (breadth-first search). Returns pixel-centre waypoints, excluding the start. */
  path(fromPx, toPx) {
    const sx = Math.floor(fromPx.x / TILE);
    const sy = Math.floor(fromPx.y / TILE);
    const gx = Math.floor(toPx.x / TILE);
    const gy = Math.floor(toPx.y / TILE);
    if (this.isWallTile(gx, gy)) return [];
    const key = (x, y) => y * this.cols + x;
    const prev = new Map([[key(sx, sy), null]]);
    const queue = [[sx, sy]];
    while (queue.length) {
      const [x, y] = queue.shift();
      if (x === gx && y === gy) break;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        const k = key(nx, ny);
        if (!this.isWallTile(nx, ny) && !prev.has(k)) {
          prev.set(k, [x, y]);
          queue.push([nx, ny]);
        }
      }
    }
    if (!prev.has(key(gx, gy))) return [];
    const out = [];
    let cur = [gx, gy];
    while (cur && !(cur[0] === sx && cur[1] === sy)) {
      out.unshift({ x: (cur[0] + 0.5) * TILE, y: (cur[1] + 0.5) * TILE });
      cur = prev.get(key(cur[0], cur[1]));
    }
    return out;
  }
}
