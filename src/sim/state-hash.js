// ARGOS // OS — Game-state hash (FNV-1a over the state that matters for play).
// Two runs with the same scenario, seed and inputs give the same hash.

export function stateHash(sim) {
  let h = 2166136261;
  const mix = (v) => {
    const str = typeof v === 'number' ? v.toFixed(6) : String(v);
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  };
  [sim.stepCount, sim.mode, sim.wave, sim.req, sim.bw, sim.hub.hp, sim.rng.state].forEach(mix);
  for (const d of sim.doctrines) mix(d);
  if (sim.pendingDoctrine) mix(sim.pendingDoctrine.choices.join(','));
  for (const k of Object.keys(sim.stats)) mix(sim.stats[k]);
  for (const e of sim.enemies) [e.id, e.x, e.y, e.hp, e.confidence, e.hijacked].forEach(mix);
  for (const d of sim.drones) [d.id, d.x, d.y, d.state, d.ammo, d.fuel, d.targetId, d.flightId].forEach(mix);
  for (const r of sim.relays) [r.id, r.hp, r.retrofits.mirror, r.retrofits.farp, r.retrofits.eccm].forEach(mix);
  for (const f of sim.flights) [f.id, f.x, f.y, f.roe].forEach(mix);
  return (h >>> 0).toString(16).padStart(8, '0');
}
