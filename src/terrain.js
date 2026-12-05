// ARGOS // OS — Procedural Topographic Contour & Tactical Chart Generator

import { WORLD, THEMES } from './config.js';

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

// Marching Squares edge interpolation table
const MS_EDGES = {
  1: [[3, 2]],
  2: [[2, 1]],
  3: [[3, 1]],
  4: [[0, 1]],
  5: [[0, 3], [1, 2]],
  6: [[0, 2]],
  7: [[0, 3]],
  8: [[0, 3]],
  9: [[0, 2]],
  10: [[0, 1], [3, 2]],
  11: [[0, 1]],
  12: [[3, 1]],
  13: [[2, 1]],
  14: [[3, 2]],
};

export class TerrainLayer {
  constructor() {
    this.cache = new Map();
  }

  // Renders the chart at `pxScale` device pixels per world unit, so it blits 1:1 onto a
  // HiDPI canvas instead of being upscaled. Keeps only the most recent few variants.
  getCanvas(seed, themeKey, pxScale = 1) {
    const s = Math.round(pxScale * 1000) / 1000;
    const key = `${seed}:${themeKey}:${s}`;
    const hit = this.cache.get(key);
    if (hit) return hit;

    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(WORLD.width * s);
    canvas.height = Math.ceil(WORLD.height * s);
    const ctx = canvas.getContext('2d');
    ctx.scale(s, s);
    this.renderMap(ctx, seed, THEMES[themeKey]);

    this.cache.set(key, canvas);
    if (this.cache.size > 4) this.cache.delete(this.cache.keys().next().value);
    return canvas;
  }

  renderMap(ctx, seed, P) {
    const W = WORLD.width;
    const H = WORLD.height;

    // 1. Matte background ground
    ctx.fillStyle = P.bg;
    ctx.fillRect(0, 0, W, H);

    // 2. Sample elevation field on a coarse grid (70 x 45)
    const cols = 72;
    const rows = 46;
    const cellW = W / cols;
    const cellH = H / rows;
    const field = new Float32Array((cols + 1) * (rows + 1));

    for (let r = 0; r <= rows; r++) {
      for (let c = 0; c <= cols; c++) {
        const nx = (c / cols) * 3.4;
        const ny = (r / rows) * 2.2;
        // Gently flatten center basin around Command Hub so the base sits on a plateau
        const dx = (c * cellW - WORLD.hubX) / 380;
        const dy = (r * cellH - WORLD.hubY) / 280;
        const radial = Math.min(1, Math.hypot(dx, dy));
        const val = fbm(nx, ny, seed) * (0.68 + radial * 0.42);
        field[r * (cols + 1) + c] = val;
      }
    }

    // 3. Draw Marching Squares topographic iso-contours
    const levels = [0.24, 0.30, 0.36, 0.42, 0.48, 0.54, 0.60, 0.66, 0.72, 0.78, 0.84];
    const labelSpots = [];

    for (let li = 0; li < levels.length; li++) {
      const thresh = levels[li];
      const isMajor = li % 3 === 1;
      ctx.beginPath();
      ctx.strokeStyle = isMajor ? P.contourMajor : P.contourMinor;
      ctx.lineWidth = isMajor ? 1.15 : 0.75;

      let segCount = 0;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const i0 = r * (cols + 1) + c;
          const v0 = field[i0]; // TL
          const v1 = field[i0 + 1]; // TR
          const v2 = field[i0 + cols + 2]; // BR
          const v3 = field[i0 + cols + 1]; // BL

          let idx = 0;
          if (v0 >= thresh) idx |= 8;
          if (v1 >= thresh) idx |= 4;
          if (v2 >= thresh) idx |= 2;
          if (v3 >= thresh) idx |= 1;

          const segs = MS_EDGES[idx];
          if (!segs) continue;

          const x0 = c * cellW;
          const y0 = r * cellH;
          const interp = (va, vb) => {
            const d = vb - va;
            return Math.abs(d) < 1e-5 ? 0.5 : (thresh - va) / d;
          };
          const pt = (edge) => {
            if (edge === 0) return [x0 + interp(v0, v1) * cellW, y0];
            if (edge === 1) return [x0 + cellW, y0 + interp(v1, v2) * cellH];
            if (edge === 2) return [x0 + interp(v3, v2) * cellW, y0 + cellH];
            return [x0, y0 + interp(v0, v3) * cellH];
          };

          for (const [ea, eb] of segs) {
            const [ax, ay] = pt(ea);
            const [bx, by] = pt(eb);
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            segCount++;
            if (isMajor && segCount % 47 === 19 && ax > 90 && ax < W - 90 && ay > 70 && ay < H - 70) {
              labelSpots.push({ x: ax, y: ay, elev: Math.round(thresh * 640) });
            }
          }
        }
      }
      ctx.stroke();
    }

    // 4. Elevation tags on major index contours
    ctx.font = '500 9px "SF Mono", "JetBrains Mono", Menlo, monospace';
    ctx.fillStyle = P.contourLabel;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const s of labelSpots.slice(0, 14)) {
      ctx.fillStyle = P.bg;
      ctx.fillRect(s.x - 16, s.y - 5.5, 32, 11);
      ctx.fillStyle = P.contourLabel;
      ctx.fillText(`${s.elev}M`, s.x, s.y);
    }

    // 5. Coordinate Graticule Grid & Crosshair Ticks
    const majorStep = 140;
    ctx.strokeStyle = P.gridMinor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = majorStep; x < W; x += majorStep) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, H);
    }
    for (let y = majorStep; y < H; y += majorStep) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(W, y + 0.5);
    }
    ctx.stroke();

    // Crisp Swiss crosshairs at grid intersections
    ctx.strokeStyle = P.gridMajor;
    ctx.beginPath();
    for (let x = majorStep; x < W; x += majorStep) {
      for (let y = majorStep; y < H; y += majorStep) {
        ctx.moveTo(x - 4, y + 0.5);
        ctx.lineTo(x + 5, y + 0.5);
        ctx.moveTo(x + 0.5, y - 4);
        ctx.lineTo(x + 0.5, y + 5);
      }
    }
    ctx.stroke();

    // 6. Restricted Operating Zones (ROZ polygons) — adds genuine military chart depth
    const rozDefs = [
      {
        label: 'ROZ-01 // CORRIDOR N',
        pts: [
          [115, 108],
          [282, 92],
          [312, 196],
          [156, 222],
        ],
      },
      {
        label: 'ROZ-04 // MARITIME',
        pts: [
          [855, 670],
          [1040, 644],
          [1062, 782],
          [886, 816],
        ],
      },
    ];

    for (const roz of rozDefs) {
      ctx.save();
      ctx.beginPath();
      roz.pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
      ctx.closePath();
      ctx.fillStyle = P.rozFill;
      ctx.fill();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = P.rozStroke;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = '600 9px "SF Mono", "JetBrains Mono", Menlo, monospace';
      ctx.fillStyle = P.contourLabel;
      ctx.textAlign = 'left';
      ctx.fillText(roz.label, roz.pts[0][0] + 6, roz.pts[0][1] + 13);
      ctx.restore();
    }

    // 7. Concentric tactical range rings around Command Hub
    const ringRadii = [160, 320, 480];
    ctx.save();
    ctx.strokeStyle = P.gridMajor;
    ctx.lineWidth = 0.85;
    ctx.setLineDash([2, 6]);
    for (let i = 0; i < ringRadii.length; i++) {
      const rr = ringRadii[i];
      ctx.beginPath();
      ctx.arc(WORLD.hubX, WORLD.hubY, rr, 0, Math.PI * 2);
      ctx.stroke();
      ctx.font = '500 9px "SF Mono", Menlo, monospace';
      ctx.fillStyle = P.contourLabel;
      ctx.textAlign = 'left';
      ctx.fillText(`${(i + 1) * 15} KM`, WORLD.hubX + 6, WORLD.hubY - rr + 11);
    }
    ctx.setLineDash([]);

    // Cardinal azimuth ticks on outer ring
    ctx.font = '600 9px "Helvetica Neue", Helvetica, sans-serif';
    ctx.fillStyle = P.contourLabel;
    ctx.textAlign = 'center';
    ctx.fillText('000° N', WORLD.hubX, 24);
    ctx.fillText('180° S', WORLD.hubX, H - 14);
    ctx.textAlign = 'left';
    ctx.fillText('270° W', 14, WORLD.hubY + 3);
    ctx.textAlign = 'right';
    ctx.fillText('090° E', W - 14, WORLD.hubY + 3);
    ctx.restore();
  }
}
