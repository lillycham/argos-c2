// A seeded scripted player. It uses only the public command surface, so whatever it does
// can be recorded and replayed. Called every few steps; `rng` is the bot's own generator.

const AIRFRAMES = ['anvil', 'hornet', 'vanguard', 'spectre'];
const UPGRADES = ['ai', 'cyber', 'dew', 'repair'];
const RETROFITS = ['mirror', 'farp', 'eccm'];
const RELAY_SPOTS = [
  [300, 300],
  [860, 300],
  [300, 650],
  [860, 650],
  [580, 180],
  [580, 760],
];

const pick = (rng, arr) => arr[Math.floor(rng.next() * arr.length)];

export function botAct(sim, rng) {
  if (sim.pendingDoctrine) {
    sim.chooseDoctrine(pick(rng, sim.pendingDoctrine.choices));
    return;
  }
  if (sim.mode === 'victory') {
    sim.continueEndless();
    return;
  }
  if (sim.mode !== 'playing') return;

  const target = sim.enemies.length > 0 ? pick(rng, sim.enemies) : null;
  const roll = rng.next();

  if (roll < 0.18) sim.commissionAirframe(pick(rng, AIRFRAMES));
  else if (roll < 0.26) sim.purchaseUpgrade(pick(rng, UPGRADES));
  else if (roll < 0.33) {
    const [x, y] = pick(rng, RELAY_SPOTS);
    sim.commandDeployRelay(x, y);
  } else if (roll < 0.38 && sim.relays.length > 0) {
    sim.retrofitRelay(pick(rng, sim.relays).id, pick(rng, RETROFITS));
  } else if (roll < 0.42 && target && sim.doctrines.includes('orbital-salvo')) {
    sim.commandOrbitalSalvo(target.x, target.y);
  } else if (roll < 0.5 && target) sim.commandDeployEW(target.x, target.y);
  else if (roll < 0.6 && target) sim.commandCyberHijack(target.x, target.y);
  else if (roll < 0.7 && target) sim.commandAegisDEW(target.x, target.y);
  else if (roll < 0.8 && target) sim.commandTaskTarget(target.x, target.y);
  else if (roll < 0.86) {
    const fl = pick(rng, sim.flights);
    sim.setActiveFlight(fl.id);
    sim.dragFlightAnchor(fl.id, fl.x + (rng.next() - 0.5) * 80, fl.y + (rng.next() - 0.5) * 80);
    sim.moveFlightAnchor(fl.id, fl.x, fl.y);
  } else if (roll < 0.89) sim.cycleFlightRoe(pick(rng, sim.flights).id);
  else if (roll < 0.91) sim.rebalanceFlights();
  else if (roll < 0.93 && sim.drones.length > 0) sim.assignDroneFlight(pick(rng, sim.drones).id, pick(rng, sim.flights).id);
  else if (roll < 0.96) sim.scrambleNextWaveEarly();
}
