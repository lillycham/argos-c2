// ARGOS // OS — Flight (wing) management

import { WORLD, FLIGHT_ROES } from '../config.js';
import { clamp } from './util.js';
import { getFlight } from './queries.js';
import { log } from './effects.js';

export function setActiveFlight(sim, flightId) {
  if (sim.flights.some((f) => f.id === flightId)) {
    sim.activeFlightId = flightId;
    sim.audio?.playClick();
  }
}

export function cycleFlightRoe(sim, flightId) {
  const fl = getFlight(sim, flightId);
  if (!fl) return;
  const idx = FLIGHT_ROES.findIndex((r) => r.id === fl.roe);
  const next = FLIGHT_ROES[(idx + 1) % FLIGHT_ROES.length];
  fl.roe = next.id;
  log(sim, 'OPS', `FLIGHT ${fl.id} ROE → ${next.id} (${next.desc})`);
  sim.audio?.playClick();
}

export function moveFlightAnchor(sim, flightId, x, y, radius = null) {
  const fl = getFlight(sim, flightId);
  if (!fl) return;
  fl.x = clamp(x, 65, WORLD.width - 65);
  fl.y = clamp(y, 65, WORLD.height - 65);
  if (radius !== null) {
    fl.radius = clamp(radius, 145, 290);
  }
  sim.impulses.push({ x: fl.x, y: fl.y, r: 10, maxR: 48, life: 0.35, maxLife: 0.35, kind: 'lock' });
}

export function assignDroneFlight(sim, droneId, flightId) {
  const d = sim.drones.find((dr) => dr.id === droneId);
  if (!d || !sim.flights.some((f) => f.id === flightId)) return false;
  d.flightId = flightId;
  d.priorityTargetId = null;
  if (d.state === 'ENG') {
    d.targetId = null;
    d.state = 'CAP';
  }
  log(sim, 'OPS', `${d.id} REASSIGNED → FLIGHT ${flightId}`);
  sim.audio?.playClick();
  return true;
}

export function rebalanceFlights(sim) {
  if (sim.drones.length === 0) return false;
  const flightIds = sim.flights.map((f) => f.id);
  const classOrder = ['spectre', 'hornet', 'vanguard', 'anvil'];
  // Distribute by airframe class so each Flight gets an even mix of ISR, flak, arsenal & interceptors
  const ordered = [...sim.drones].sort(
    (a, b) => classOrder.indexOf(a.airframe) - classOrder.indexOf(b.airframe)
  );

  let moved = 0;
  ordered.forEach((d, idx) => {
    const targetFlight = flightIds[idx % flightIds.length];
    if (d.flightId !== targetFlight) {
      d.flightId = targetFlight;
      d.priorityTargetId = null;
      if (d.state === 'ENG') {
        d.targetId = null;
        d.state = 'CAP';
      }
      moved++;
    }
  });

  for (const fl of sim.flights) {
    sim.impulses.push({ x: fl.x, y: fl.y, r: 8, maxR: 44, life: 0.4, maxLife: 0.4, kind: 'lock' });
  }
  const counts = flightIds
    .map((id) => `${id[0]}:${sim.drones.filter((d) => d.flightId === id).length}`)
    .join(' / ');
  log(sim, 'OPS', `WINGS REBALANCED (${counts}) — ${moved} AIRFRAME${moved === 1 ? '' : 'S'} REASSIGNED`);
  sim.audio?.playLock();
  return true;
}
