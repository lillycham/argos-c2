// ARGOS // OS — Geometry helpers

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
export const angleDiff = (a, b) => {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
};

export function recordTrail(entity, dt, maxLen) {
  entity.trailAccum += dt;
  if (entity.trailAccum >= 0.06) {
    entity.trailAccum = 0;
    entity.trail.push({ x: entity.x, y: entity.y });
    if (entity.trail.length > maxLen) entity.trail.shift();
  }
}
