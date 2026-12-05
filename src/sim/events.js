// ARGOS // OS — Simulation events. Listeners run synchronously, in order, during the step,
// so they see the world exactly as it is at the moment of the event.

export function emit(sim, type, data) {
  const ev = data ? { type, t: sim.simTime, ...data } : { type, t: sim.simTime };
  for (let i = 0; i < sim.listeners.length; i++) sim.listeners[i](ev, sim);
}
