import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCENARIOS } from '../src/config.js';
import { EffectsLayer } from '../src/fx.js';
import { Simulation } from '../src/sim/index.js';

const setup = () => {
  const fx = new EffectsLayer();
  const sim = new Simulation({ listeners: [fx.handle], seed: 5 });
  sim.startOperation(SCENARIOS[0], 5);
  return { fx, sim };
};

test('reset clears effects and logs the operation start', () => {
  const { fx, sim } = setup();
  fx.addFloater(0, 0, 'X');
  sim.startOperation(SCENARIOS[0], 6);
  assert.equal(fx.floaters.length, 0);
  assert.match(fx.logs[0].text, /^OPERATION .* COMMENCING/);
});

test('a refused relay shows the reason', () => {
  const { fx, sim } = setup();
  assert.equal(sim.commandDeployRelay(sim.hub.x, sim.hub.y), false);
  assert.equal(fx.alert.code, 'TOO CLOSE');
});

test('killing a carrier shakes the screen and logs a high-value splash', () => {
  const { fx, sim } = setup();
  const carrier = sim.spawnEnemy('carrier', 0, sim.hub.x + 100, sim.hub.y);
  carrier.hp = 1;
  assert.equal(sim.commandAegisDEW(carrier.x, carrier.y), true);
  assert.ok(!sim.enemies.includes(carrier));
  assert.ok(fx.screenShake >= 7);
  assert.match(fx.logs[1].text, /^HIGH-VALUE SPLASH: .* \[CARRIER-H\]/);
  assert.match(fx.logs[0].text, /^AEGIS DEW SWEEP/);
});

test('effects freeze while paused and age otherwise', () => {
  const { fx, sim } = setup();
  fx.addFloater(0, 0, 'X');
  sim.paused = true;
  fx.update(sim, 1);
  assert.equal(fx.floaters.length, 1);
  sim.paused = false;
  fx.update(sim, 1);
  assert.equal(fx.floaters.length, 1);
  fx.update(sim, 1);
  assert.equal(fx.floaters.length, 0);
});
