// Seeded fuzzing: the bot plays many operations and every step must keep the world sane.
// A failure prints the seed and step; rerun playOperation with that seed to reproduce it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCENARIOS, WORLD } from '../src/config.js';
import { playOperation } from './helpers.mjs';

const finite = (...vs) => vs.every(Number.isFinite);

function checkWorld(sim) {
  const where = `seed ${sim.seed}, step ${sim.stepCount}`;
  assert.ok(['playing', 'victory', 'defeat'].includes(sim.mode), `${where}: mode ${sim.mode}`);
  assert.ok(sim.req >= 0, `${where}: req ${sim.req}`);
  assert.ok(sim.bw >= -1e-9 && sim.bw <= sim.maxBw + 1e-9, `${where}: bw ${sim.bw}/${sim.maxBw}`);
  assert.ok(sim.hub.hp >= 0 && sim.hub.hp <= sim.hub.maxHp, `${where}: hub hp ${sim.hub.hp}`);
  assert.ok(sim.drones.length <= WORLD.maxFleet, `${where}: ${sim.drones.length} drones`);
  assert.ok(sim.relays.length <= WORLD.maxRelays, `${where}: ${sim.relays.length} relays`);
  assert.ok(sim.enemies.length <= 160, `${where}: ${sim.enemies.length} enemies`);

  const ids = new Set();
  for (const e of sim.enemies) {
    assert.ok(finite(e.x, e.y, e.vx, e.vy, e.heading, e.confidence), `${where}: ${e.id} not finite`);
    assert.ok(e.hp > 0, `${where}: dead ${e.id} still in the world (hp ${e.hp})`);
    assert.ok(!ids.has(e.id), `${where}: duplicate id ${e.id}`);
    ids.add(e.id);
  }
  for (const d of sim.drones) {
    assert.ok(finite(d.x, d.y, d.vx, d.vy, d.heading, d.fuel), `${where}: ${d.id} not finite`);
    assert.ok(d.ammo >= 0 && d.ammo <= Math.max(d.maxAmmo, 0), `${where}: ${d.id} ammo ${d.ammo}/${d.maxAmmo}`);
    assert.ok(d.x >= 0 && d.x <= WORLD.width && d.y >= 0 && d.y <= WORLD.height, `${where}: ${d.id} off map`);
    assert.ok(sim.flights.some((f) => f.id === d.flightId), `${where}: ${d.id} in unknown flight`);
  }
  for (const r of sim.relays) assert.ok(r.hp > 0 && r.hp <= r.maxHp, `${where}: ${r.id} hp ${r.hp}`);
  for (const p of sim.projectiles) assert.ok(finite(p.x, p.y), `${where}: projectile not finite`);
}

for (const scenario of SCENARIOS) {
  test(`invariants hold under fuzzing: ${scenario.id}`, () => {
    for (let seed = 1; seed <= 6; seed++) {
      playOperation({ seed: seed * 7919, scenario, steps: 9000, every: 20, onStep: checkWorld });
    }
  });
}
