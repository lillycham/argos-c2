import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIRFRAME_CLASSES } from '../src/config.js';
import {
  airframeCost,
  canHijack,
  ciwsStats,
  cyberStats,
  dewSweepStats,
  droneMaxAmmo,
  isHijackable,
  upgradeCost,
} from '../src/rules.js';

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
