// ARGOS // OS — Read-only queries over the world state

import { ENEMY_CLASSES } from '../config.js';
import { dist } from './util.js';

export function getFlight(sim, flightId) {
  return sim.flights.find((f) => f.id === flightId) || sim.flights[0];
}

export function pickFlightAnchorAt(sim, x, y) {
  for (const fl of sim.flights) {
    if (dist(x, y, fl.x, fl.y) <= 22) return fl;
  }
  return null;
}

export function isInCyberRange(sim, x, y) {
  if (sim.exfilTimer > 0) return true;
  if (dist(x, y, sim.hub.x, sim.hub.y) <= sim.hub.sensorRadius * 1.45) return true;
  for (const r of sim.relays) {
    if (dist(x, y, r.x, r.y) <= r.sensorRadius * 1.45) return true;
  }
  for (const d of sim.drones) {
    if (d.state === 'REARM') continue;
    const mult = d.airframe === 'spectre' ? 1.5 : 1.3;
    if (dist(x, y, d.x, d.y) <= d.sensorRadius * mult) return true;
  }
  return false;
}

export function pickEntityAt(sim, x, y) {
  let best = null;
  let bestD = 24;
  for (const e of sim.enemies) {
    const ex = e.confidence > 0.52 ? e.x : e.lastKnownX;
    const ey = e.confidence > 0.52 ? e.y : e.lastKnownY;
    const d = dist(x, y, ex, ey);
    if (d < bestD) {
      bestD = d;
      best = e;
    }
  }
  if (best) return best;

  bestD = 20;
  for (const dr of sim.drones) {
    if (dr.state === 'REARM') continue;
    const d = dist(x, y, dr.x, dr.y);
    if (d < bestD) {
      bestD = d;
      best = dr;
    }
  }
  if (best) return best;

  for (const r of sim.relays) {
    if (dist(x, y, r.x, r.y) < 24) return r;
  }

  if (dist(x, y, sim.hub.x, sim.hub.y) < 32) return sim.hub;
  return null;
}

export function getEntityById(sim, id) {
  if (!id) return null;
  if (id === sim.hub.id) return sim.hub;
  return (
    sim.enemies.find((e) => e.id === id) ||
    sim.drones.find((d) => d.id === id) ||
    sim.relays.find((r) => r.id === id) ||
    null
  );
}

export function getThreatcon(sim) {
  if (sim.mode === 'menu') return { label: 'STANDBY', level: 'low' };
  if (sim.mode === 'defeat') return { label: 'BREACHED', level: 'critical' };
  if (sim.mode === 'victory') return { label: 'SECURED', level: 'low' };
  const hostileCount = sim.enemies.filter((e) => !e.hijacked).length;
  const hasMissile = sim.enemies.some((e) => !e.hijacked && e.type === 'missile');
  if (sim.hub.hp < 35 || (hasMissile && hostileCount > 8)) return { label: 'CRITICAL', level: 'critical' };
  if (hasMissile || hostileCount >= 12) return { label: 'SEVERE', level: 'high' };
  if (hostileCount >= 4 || sim.waveActive) return { label: 'ELEVATED', level: 'med' };
  return { label: 'GUARDED', level: 'low' };
}

export function getNearestRearmNode(sim, x, y) {
  let best = sim.hub;
  let bestD = dist(x, y, sim.hub.x, sim.hub.y);
  for (const r of sim.relays) {
    if (!r.retrofits.farp) continue;
    const d = dist(x, y, r.x, r.y);
    if (d < bestD) {
      bestD = d;
      best = r;
    }
  }
  return best;
}

export function findDewPath(sim, target, maxHubRange, maxMirrorRange) {
  const isHigh = ENEMY_CLASSES[target.type]?.altitude === 'high';
  const tgtElevBonus = isHigh ? 0.72 : 0.1;

  const dHub = dist(sim.hub.x, sim.hub.y, target.x, target.y);
  if (
    dHub <= maxHubRange &&
    sim.terrain.hasLineOfSight(sim.hub.x, sim.hub.y, 0.16, target.x, target.y, tgtElevBonus)
  ) {
    return { points: [{ x: sim.hub.x, y: sim.hub.y }, { x: target.x, y: target.y }], viaRelay: null };
  }
  let bestRelay = null;
  let bestD = maxMirrorRange;
  for (const r of sim.relays) {
    if (!r.retrofits.mirror) continue;
    const dr = dist(r.x, r.y, target.x, target.y);
    if (
      dr <= bestD &&
      sim.terrain.hasLineOfSight(r.x, r.y, 0.16, target.x, target.y, tgtElevBonus)
    ) {
      bestD = dr;
      bestRelay = r;
    }
  }
  if (bestRelay) {
    return {
      points: [
        { x: sim.hub.x, y: sim.hub.y },
        { x: bestRelay.x, y: bestRelay.y },
        { x: target.x, y: target.y },
      ],
      viaRelay: bestRelay,
    };
  }
  return null;
}
