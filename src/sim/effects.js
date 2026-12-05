// ARGOS // OS — Logs, alerts and transient visual effects

export function log(sim, level, text) {
  const t = sim.simTime;
  const mins = String(Math.floor(t / 60)).padStart(2, '0');
  const secs = String(Math.floor(t % 60)).padStart(2, '0');
  const tenths = Math.floor((t % 1) * 10);
  sim.logs.unshift({
    id: sim.nextId++,
    time: `${mins}:${secs}.${tenths}`,
    level,
    text,
  });
  if (sim.logs.length > 42) sim.logs.length = 42;
}

export function triggerAlert(sim, code, text, severity = 'warn', duration = 3.8) {
  sim.alert = { code, text, severity, timer: duration, maxTimer: duration };
}

export function addFloater(sim, x, y, text, tone = 'neutral') {
  sim.floaters.push({ x, y, text, tone, life: 1.45, maxLife: 1.45 });
  if (sim.floaters.length > 36) sim.floaters.shift();
}

export function fireLaserBeam(sim, points, heavy = false) {
  sim.beams.push({
    points,
    heavy,
    life: heavy ? 0.36 : 0.24,
    maxLife: heavy ? 0.36 : 0.24,
  });
}

export function updateEffects(sim, dt) {
  for (let i = sim.beams.length - 1; i >= 0; i--) {
    sim.beams[i].life -= dt;
    if (sim.beams[i].life <= 0) sim.beams.splice(i, 1);
  }
  for (let i = sim.wormArcs.length - 1; i >= 0; i--) {
    sim.wormArcs[i].life -= dt;
    if (sim.wormArcs[i].life <= 0) sim.wormArcs.splice(i, 1);
  }
  for (let i = sim.impulses.length - 1; i >= 0; i--) {
    sim.impulses[i].life -= dt;
    if (sim.impulses[i].life <= 0) sim.impulses.splice(i, 1);
  }
  for (let i = sim.floaters.length - 1; i >= 0; i--) {
    const f = sim.floaters[i];
    f.life -= dt;
    f.y -= dt * 16;
    if (f.life <= 0) sim.floaters.splice(i, 1);
  }
  for (let i = sim.debris.length - 1; i >= 0; i--) {
    sim.debris[i].life -= dt;
    if (sim.debris[i].life <= 0) sim.debris.splice(i, 1);
  }
}
