// ARGOS // OS — Flight (wing) management

import { WORLD, FLIGHT_ROES } from '../config.js';
import { clamp } from './util.js';
import { getFlight } from './queries.js';
import { emit } from './events.js';

export function setActiveFlight(sim, flightId) {
  if (sim.flights.some((f) => f.id === flightId)) {
    sim.activeFlightId = flightId;
    emit(sim, 'flight-selected', { flightId });
  }
}

export function cycleFlightRoe(sim, flightId) {
  const fl = getFlight(sim, flightId);
  if (!fl) return;
  const idx = FLIGHT_ROES.findIndex((r) => r.id === fl.roe);
  const next = FLIGHT_ROES[(idx + 1) % FLIGHT_ROES.length];
  fl.roe = next.id;
  emit(sim, 'roe-changed', { flight: fl, roe: next });
}

// Moves the pin while the player drags it. No effect; moveFlightAnchor posts it.
export function dragFlightAnchor(sim, flightId, x, y) {
  const fl = getFlight(sim, flightId);
  if (!fl) return null;
  fl.x = clamp(x, 65, WORLD.width - 65);
  fl.y = clamp(y, 65, WORLD.height - 65);
  return fl;
}

export function moveFlightAnchor(sim, flightId, x, y, radius = null) {
  const fl = dragFlightAnchor(sim, flightId, x, y);
  if (!fl) return;
  if (radius !== null) {
    fl.radius = clamp(radius, 145, 290);
  }
  emit(sim, 'anchor-moved', { flight: fl });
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
  emit(sim, 'drone-reassigned', { drone: d, flightId });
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

  const counts = flightIds
    .map((id) => `${id[0]}:${sim.drones.filter((d) => d.flightId === id).length}`)
    .join(' / ');
  emit(sim, 'wings-rebalanced', { counts, moved });
  return true;
}
