// ARGOS // OS — Pure Deterministic Terrain Heightfield, Canyon Topology & Radar LOS
// Shared between the static chart renderer (terrain.js) and the simulation (src/sim/*).

import { WORLD } from './config.js';

export const GRID_COLS = 72;
export const GRID_ROWS = 46;
export const RIDGE_ELEV = 0.56;

const GORGE_DEFS = [
  { id: 'GORGE-N', angle: -1.48, bend: 20, phase: 0.4 },
  { id: 'GORGE-E', angle: 0.12, bend: -22, phase: 1.7 },
  { id: 'GORGE-SW', angle: 2.38, bend: 18, phase: 2.8 },
  { id: 'GORGE-NW', angle: -2.55, bend: -18, phase: 0.9 },
];

function hash2d(ix, iy, seed) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothNoise(x, y, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const a = hash2d(ix, iy, seed);
  const b = hash2d(ix + 1, iy, seed);
  const c = hash2d(ix, iy + 1, seed);
  const d = hash2d(ix + 1, iy + 1, seed);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x, y, seed) {
  let sum = 0;
  let amp = 0.55;
  let freq = 1;
  for (let o = 0; o < 4; o++) {
    sum += smoothNoise(x * freq, y * freq, seed + o * 97) * amp;
    freq *= 2.05;
    amp *= 0.48;
  }
  return sum;
}

const smoothstep = (e0, e1, x) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

// Shortest perpendicular distance from (x, y) to a gently meandering ray starting at Hub
function gorgeDist(x, y, g) {
  const dx = x - WORLD.hubX;
  const dy = y - WORLD.hubY;
  const cos = Math.cos(g.angle);
  const sin = Math.sin(g.angle);
  const along = dx * cos + dy * sin;
  if (along < 0) return Infinity;
  const perp = -dx * sin + dy * cos;
  const meander = Math.sin(along * 0.011 + g.phase) * g.bend * smoothstep(80, 260, along);
  return Math.abs(perp - meander);
}

const fieldCache = new Map();

export class TerrainField {
  constructor(seed, topology = 'open') {
    this.seed = seed;
    this.topology = topology;
    this.isCanyon = topology === 'canyon';
    this.cols = GRID_COLS;
    this.rows = GRID_ROWS;
    this.cellW = WORLD.width / this.cols;
    this.cellH = WORLD.height / this.rows;
    this.field = new Float32Array((this.cols + 1) * (this.rows + 1));

    this.gorges = this.isCanyon
      ? GORGE_DEFS.map((g) => ({
          id: g.id,
          angle: g.angle,
          labelX: WORLD.hubX + Math.cos(g.angle) * 330,
          labelY: WORLD.hubY + Math.sin(g.angle) * 330,
        }))
      : [];

    this.build();
  }

  build() {
    const { cols, rows, cellW, cellH, seed, isCanyon, field } = this;
    for (let r = 0; r <= rows; r++) {
      for (let c = 0; c <= cols; c++) {
        const wx = c * cellW;
        const wy = r * cellH;
        const nx = (c / cols) * 3.4;
        const ny = (r / rows) * 2.2;
        const noise = fbm(nx, ny, seed);

        if (!isCanyon) {
          const dx = (wx - WORLD.hubX) / 380;
          const dy = (wy - WORLD.hubY) / 280;
          const radial = Math.min(1, Math.hypot(dx, dy));
          field[r * (cols + 1) + c] = noise * (0.68 + radial * 0.42);
        } else {
          // Sunken central basin + steep mesa ring carved by 4 sinuous approach gorges
          const rHub = Math.hypot(wx - WORLD.hubX, wy - WORLD.hubY);
          const basinMask = smoothstep(138, 225, rHub);
          const rimFade = 1 - smoothstep(490, 620, rHub) * 0.22;

          let minGorge = Infinity;
          for (const g of GORGE_DEFS) {
            const gd = gorgeDist(wx, wy, g);
            if (gd < minGorge) minGorge = gd;
          }
          const gorgeCut = smoothstep(42, 92, minGorge); // 0 in gorge floor, 1 on mesa
          const mesa = basinMask * gorgeCut * rimFade;
          const elev = 0.20 + mesa * 0.64 + (noise - 0.48) * 0.14;
          field[r * (cols + 1) + c] = Math.max(0.12, Math.min(0.95, elev));
        }
      }
    }
  }

  elevationAt(x, y) {
    const gx = Math.max(0, Math.min(this.cols - 0.001, x / this.cellW));
    const gy = Math.max(0, Math.min(this.rows - 0.001, y / this.cellH));
    const ix = gx | 0;
    const iy = gy | 0;
    const fx = gx - ix;
    const fy = gy - iy;
    const stride = this.cols + 1;
    const i0 = iy * stride + ix;
    const v00 = this.field[i0];
    const v10 = this.field[i0 + 1];
    const v01 = this.field[i0 + stride];
    const v11 = this.field[i0 + stride + 1];
    return v00 + (v10 - v00) * fx + (v01 - v00) * fy + (v00 - v10 - v01 + v11) * fx * fy;
  }

  isRidge(x, y) {
    return this.isCanyon && this.elevationAt(x, y) >= RIDGE_ELEV;
  }

  // Smooth downhill repulsion vector keeping low-altitude craft inside canyon corridors.
  wallAvoidance(x, y) {
    if (!this.isCanyon) return null;
    const e = this.elevationAt(x, y);
    if (e < 0.36) return null;
    const step = 18;
    const ex = this.elevationAt(x + step, y) - this.elevationAt(x - step, y);
    const ey = this.elevationAt(x, y + step) - this.elevationAt(x, y - step);
    const mag = Math.hypot(ex, ey);
    if (mag < 1e-4) return null;
    const strength = smoothstep(0.36, 0.68, e) * 2.4;
    return { x: (-ex / mag) * strength, y: (-ey / mag) * strength };
  }

  // Fast 10-step line-of-sight check; O(1) no-op on open maps.
  hasLineOfSight(ax, ay, aElevBonus, bx, by, bElevBonus) {
    if (!this.isCanyon) return true;
    const hA = this.elevationAt(ax, ay) + aElevBonus;
    const hB = this.elevationAt(bx, by) + bElevBonus;
    const steps = 10;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const sx = ax + (bx - ax) * t;
      const sy = ay + (by - ay) * t;
      const rayH = hA + (hB - hA) * t;
      if (this.elevationAt(sx, sy) > rayH + 0.045) return false;
    }
    return true;
  }
}

export function getTerrainField(seed, topology = 'open') {
  const key = `${seed}:${topology}`;
  let tf = fieldCache.get(key);
  if (!tf) {
    tf = new TerrainField(seed, topology);
    fieldCache.set(key, tf);
  }
  return tf;
}
