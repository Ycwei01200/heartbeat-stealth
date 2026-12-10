// The three Roman sites, their guards, cameras, intel and scares.
//
// Map legend:  # wall   O marble column   B pool (blocks walking only)
//              . floor  m mosaic          ~ shadow (harder to see you there)
//              P start  C data core (objective)  E exit  I intel (optional collectible)
// Coordinates in the definitions below are tiles: [column, row].

export const TILE = 40;

export const LEVELS = [
  {
    name: "1 · Peristyle Garden",
    tip: "Break sight behind marble columns. Shift shrinks your heartbeat ring.",
    map: [
      "################################",
      "#P.....#~~.......#.............#",
      "#......#~~.......#......C......#",
      "#......#.mm##.mm.#.............#",
      "#........Om##.mO....m..####....#",
      "#......#.mm...mm.#.....#~~#....#",
      "####.###.........###.###~~#....#",
      "#~~....#.........~........#...I#",
      "#~~....#####.#####........###.##",
      "#...........mmmmm..............#",
      "#......#####.#####.....#......~#",
      "###.####...#.#.........#......~#",
      "#......#...#.#...#######..######",
      "#......#.....#...#............I#",
      "#..##..#~~...#...#.............#",
      "#..##..###.###...#.....##......#",
      "#~~.....I........#.....##.....E#",
      "################################",
    ],
    guards: [
      // The start room is left empty, and the garden guard's loop is timed so that walking
      // straight in at a normal pace meets him walking away, not head-on.
      { path: [[3, 9], [13, 9]], wait: 1.2 },
      { path: [[15, 6], [15, 2], [9, 2], [9, 6]], wait: 0.8 },
      { path: [[19, 2], [29, 2], [29, 5], [19, 5]], wait: 1.0 },
      { path: [[26, 9], [29, 9], [29, 11], [24, 11], [16, 9]], wait: 1.0 },
      { path: [[19, 13], [30, 13], [30, 14], [19, 14]], wait: 1.4 },
      { path: [[2, 13], [5, 13], [5, 16], [12, 16], [5, 16]], wait: 1.0 },
    ],
    cameras: [],
    scares: [],
    lockdownSeconds: 10,
    escapeTimer: 0,
  },
  {
    name: "2 · Stabian Baths",
    tip: "Cross the mosaic bridge or circle the pools. Cameras can see over water.",
    map: [
      "################################",
      "#P..#.........................I#",
      "#...#..##.##.#BB#BB##.##.##....#",
      "#...#..##.##.#BB#BB##.##.##....#",
      "#......##.##.#BB#BB##.##.##....#",
      "#...#..##.##.##.##.##.##.##....#",
      "#####.........mmmmm............#",
      "#~~.#..##.##.##.##.##.##.##..###",
      "#~~.#..##.##.#BB#BB##.##.##..#C#",
      "#..I#..##.##.#BB#BB##.##.##..#.#",
      "#...#..##.##.##.##.##.##.##....#",
      "#...............m..............#",
      "#####.##########m#########.#####",
      "#...............m~.............#",
      "#.~~....#.........#.......I~~..#",
      "#.~~....#....##...#...##....~~.#",
      "#E......#.........#............#",
      "################################",
    ],
    guards: [
      { path: [[5, 1], [28, 1]], wait: 1.0 },
      { path: [[12, 2], [12, 10]], wait: 0.8 },
      { path: [[21, 10], [21, 2]], wait: 0.8 },
      { path: [[6, 6], [29, 6]], wait: 0.6 },
      { path: [[9, 13], [17, 13], [17, 16], [9, 16]], wait: 1.0 },
      { path: [[19, 14], [29, 14], [29, 16], [19, 16]], wait: 1.0 },
    ],
    cameras: [
      { at: [28, 11], angle: 180, sweep: 50, period: 6 },
      { at: [5, 13], angle: 0, sweep: 40, period: 5 },
    ],
    scares: [{ trigger: [26, 12], radius: 1.2, spawn: [29, 15], path: [[29, 15], [24, 15]] }],
    lockdownSeconds: 12,
    escapeTimer: 0,
  },
  {
    name: "3 · Temple Treasury",
    tip: "The east sanctuary door stays in shadow. The alarm gives you 40 seconds to escape.",
    map: [
      "################################",
      "#P.....#...............#......I#",
      "#......#...............#.......#",
      "#......#..###########..#.......#",
      "#..........#...mmm.#...........#",
      "####.###...#.O~~~O.........#####",
      "#......#...#...mm..#...#.......#",
      "#.~~...#...####.####...#.......#",
      "#.~~.......#..mCmmm~~mm........#",
      "#......#...#....mm.#...#...~~..#",
      "#......#...#########...#...~~..#",
      "####.###...............###.#####",
      "#..........#.......#...........#",
      "#......#...#...Im..#...#.......#",
      "#......#..###########..#.......#",
      "#.~~...#...............#......E#",
      "#I.....#...............#.......#",
      "################################",
    ],
    guards: [
      { path: [[8, 1], [22, 1], [22, 15], [8, 15]], wait: 0.3 },
      { path: [[22, 15], [8, 15], [8, 1], [22, 1]], wait: 0.3 },
      { path: [[12, 4], [18, 4], [18, 6], [12, 6]], wait: 1.0 },
      { path: [[1, 6], [6, 6], [6, 10], [1, 10]], wait: 1.0 },
      { path: [[24, 6], [30, 6], [30, 10], [24, 10]], wait: 1.0 },
      { path: [[24, 12], [30, 12], [30, 16], [24, 16]], wait: 1.2 },
    ],
    cameras: [
      { at: [12, 9], angle: -25, sweep: 60, period: 5 },
      { at: [4, 11], angle: 90, sweep: 60, period: 4 },
    ],
    scares: [{ trigger: [26, 11], radius: 1.2, spawn: [28, 13], path: [[28, 13], [25, 13]] }],
    lockdownSeconds: 12,
    escapeTimer: 40,
  },
];

const tileCentre = ([x, y]) => ({ x: (x + 0.5) * TILE, y: (y + 0.5) * TILE });

export class Level {
  constructor(index = 0) {
    const def = LEVELS[index];
    this.index = index;
    this.def = def;
    this.name = def.name;
    this.tip = def.tip;
    this.rows = def.map.length;
    this.cols = def.map[0].length;
    this.grid = def.map.map((row) => row.split(""));
    this.problems = [];
    for (const [i, row] of def.map.entries()) {
      if (row.length !== this.cols) this.problems.push(`row ${i} has ${row.length} columns, expected ${this.cols}`);
    }
    this.start = this.find("P");
    this.core = this.find("C");
    this.exit = this.find("E");
    this.intel = [];
    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.cols; x++) if (this.grid[y][x] === "I") this.intel.push(tileCentre([x, y]));
    }
    this.guardDefs = def.guards;
    this.cameraDefs = def.cameras;
    this.scares = def.scares.map((s) => ({ ...s, centre: tileCentre(s.trigger) }));
    for (const g of def.guards) for (const p of g.path) if (this.isWallTile(...p)) this.problems.push(`guard waypoint ${p} is a wall`);
    for (const c of def.cameras) if (this.isWallTile(...c.at)) this.problems.push(`camera ${c.at} is a wall`);
    for (const s of def.scares) for (const p of [s.trigger, s.spawn, ...s.path]) if (this.isWallTile(...p)) this.problems.push(`scare tile ${p} is a wall`);
    if (this.problems.length) console.warn(`level ${def.name}:`, this.problems);
  }

  find(ch) {
    for (let y = 0; y < this.rows; y++) {
      const x = this.grid[y].indexOf(ch);
      if (x >= 0) return tileCentre([x, y]);
    }
    return null;
  }

  isWallTile(tx, ty) {
    const tile = this.grid[ty]?.[tx];
    return tile === undefined || tile === "#" || tile === "O" || tile === "B";
  }

  isWallAt(px, py) {
    return this.isWallTile(Math.floor(px / TILE), Math.floor(py / TILE));
  }

  isShadowAt(px, py) {
    return this.grid[Math.floor(py / TILE)]?.[Math.floor(px / TILE)] === "~";
  }

  blocksSightAt(px, py) {
    const tile = this.grid[Math.floor(py / TILE)]?.[Math.floor(px / TILE)];
    return tile === undefined || tile === "#" || tile === "O";
  }

  /** Clear line of sight between two points (sampled every 6 px). */
  lineOfSight(ax, ay, bx, by) {
    const dist = Math.hypot(bx - ax, by - ay);
    const steps = Math.ceil(dist / 6);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (this.blocksSightAt(ax + (bx - ax) * t, ay + (by - ay) * t)) return false;
    }
    return true;
  }

  /** Distance a ray travels before hitting a wall, up to maxDist. */
  castRay(x, y, angle, maxDist) {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    for (let d = 0; d < maxDist; d += 5) {
      if (this.blocksSightAt(x + dx * d, y + dy * d)) return d;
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
    for (let head = 0; head < queue.length; head++) {
      const [x, y] = queue[head];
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
      out.unshift(tileCentre(cur));
      cur = prev.get(key(cur[0], cur[1]));
    }
    return out;
  }
}
