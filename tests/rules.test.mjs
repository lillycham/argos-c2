import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIRFRAME_CLASSES, SCENARIOS, WORLD } from '../src/config.js';
import {
  airframeCost,
  canHijack,
  ciwsStats,
  counterBatteryMult,
  cyberStats,
  dewSweepStats,
  droneMaxAmmo,
  isHijackable,
  maxRelaysFor,
  relayMaxHp,
  swarmStats,
  upgradeCost,
} from '../src/rules.js';
import { getTerrainField } from '../src/terrain-field.js';
import { Simulation } from '../src/sim/index.js';

test('upgrade costs', () => {
  assert.deepEqual([1, 2, 3, 4].map((l) => upgradeCost('ai', l)), [95, 175, 255, 335]);
  assert.deepEqual([1, 2, 3, 4].map((l) => upgradeCost('cyber', l)), [100, 185, 270, 355]);
  assert.deepEqual([1, 2, 3, 4].map((l) => upgradeCost('dew', l)), [110, 200, 290, 380]);
  assert.equal(upgradeCost('repair', 3), 65);
});

test('airframe cost grows past six drones', () => {
  const anvil = AIRFRAME_CLASSES.anvil;
  assert.equal(airframeCost(anvil, 0), 70);
  assert.equal(airframeCost(anvil, 6), 70);
  assert.equal(airframeCost(anvil, 9), 70 + 3 * 8);
});

test('magazines: vanguard gains every level, others every second level, spectre none', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map((l) => droneMaxAmmo(AIRFRAME_CLASSES.vanguard, l)), [8, 9, 10, 11, 12]);
  assert.deepEqual([1, 2, 3, 4, 5].map((l) => droneMaxAmmo(AIRFRAME_CLASSES.anvil, l)), [3, 3, 4, 4, 5]);
  assert.equal(droneMaxAmmo(AIRFRAME_CLASSES.spectre, 5), 0);
});

test('worm targets by zero-day level', () => {
  const at = (lvl) => ['swarm', 'lm', 'jammer', 'missile', 'carrier'].filter((t) => canHijack(t, lvl));
  assert.deepEqual(at(1), ['swarm', 'lm']);
  assert.deepEqual(at(2), ['swarm', 'lm', 'jammer']);
  assert.deepEqual(at(3), ['swarm', 'lm', 'jammer', 'carrier']);
  assert.equal(isHijackable('carrier', 5), false, 'carriers are rooted, never flipped');
  assert.equal(cyberStats(2).maxBw, 118);
});

test('DEW ranges', () => {
  assert.equal(dewSweepStats(1).hubRange, 260);
  for (const lvl of [1, 3, 5]) {
    assert.equal(dewSweepStats(lvl).mirrorRange, ciwsStats(lvl).mirrorRange, 'sweep and CIWS share the mirror range');
  }
  assert.equal(dewSweepStats(1).mirrorRange, 180);
  assert.equal(dewSweepStats(5).mirrorRange, 180 + 4 * 24);
  assert.equal(ciwsStats(1).hubRange, 185);
  assert.equal(ciwsStats(1).mirrorRange, 180);
});

test('doctrine modifiers in rules.js', () => {
  assert.equal(cyberStats(2, ['cascading-worm']).hops, cyberStats(2).hops + 2);
  assert.equal(cyberStats(2, ['cascading-worm']).hopRange, cyberStats(2).hopRange + 40);
  assert.equal(cyberStats(1, ['deep-spoof']).spoofsMissiles, true);
  assert.equal(dewSweepStats(1, ['split-optics']).splitOptics, true);
  assert.ok(swarmStats(1, ['farp-overclock']).rearmDuration < swarmStats(1).rearmDuration);
  assert.equal(swarmStats(1, ['airburst-retrofit']).anvilSplashRadius, 38);
  assert.equal(counterBatteryMult('sead', ['counter-battery']), 1.4);
  assert.equal(counterBatteryMult('lm', ['counter-battery']), 1);
  assert.equal(relayMaxHp({ eccm: false }, ['hardened-mesh']), 105);
  assert.equal(relayMaxHp({ eccm: true }, ['hardened-mesh']), 170);
});

test('canyon terrain heightfield: sunken basin, mesas, LOS shadows and 4-relay cap', () => {
  const gorge = SCENARIOS.find((s) => s.id === 'iron-gorge');
  assert.ok(gorge);
  assert.equal(maxRelaysFor(gorge), 4);
  const tf = getTerrainField(gorge.seed, gorge.topology);
  assert.equal(tf.isCanyon, true);
  assert.equal(tf.gorges.length, 4);
  assert.equal(tf.isRidge(WORLD.hubX, WORLD.hubY), false, 'hub sits in sunken valley');
  // A mesa sits between the gorges (e.g. due south of hub at r=280)
  const mesaX = WORLD.hubX;
  const mesaY = WORLD.hubY + 280;
  assert.equal(tf.isRidge(mesaX, mesaY), true, 'mesa ring rises above ridge threshold');
  // Low-altitude target behind mesa is radar-shadowed from sunken hub, but visible from ridge crest
  assert.equal(tf.hasLineOfSight(WORLD.hubX, WORLD.hubY, 0.14, WORLD.hubX, WORLD.hubY + 410, 0.08), false);
  assert.equal(tf.hasLineOfSight(mesaX, mesaY, 0.14, WORLD.hubX, WORLD.hubY + 410, 0.08), true);
});

test('SEAD-R prioritizes highest-value upgraded relay', () => {
  const sim = new Simulation({ seed: 42 });
  sim.startOperation(SCENARIOS[0], 42);
  sim.req = 500;
  sim.retrofitRelay('RLY-02', 'mirror');
  sim.retrofitRelay('RLY-02', 'farp');
  const hunter = sim.spawnEnemy('sead', 0, 120, 120);
  assert.equal(hunter.objectiveKind, 'relay');
  assert.equal(hunter.objectiveId, 'RLY-02');
});
