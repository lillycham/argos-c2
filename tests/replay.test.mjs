import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SCENARIOS } from '../src/config.js';
import { EffectsLayer } from '../src/fx.js';
import { stateHash } from '../src/sim/state-hash.js';
import { runReplay } from '../src/sim/recording.js';
import { playOperation } from './helpers.mjs';

const golden = JSON.parse(readFileSync(new URL('./golden/operation.json', import.meta.url)));

test('golden replay reproduces its state hash', () => {
  const sim = runReplay(golden);
  assert.equal(
    stateHash(sim),
    golden.stateHash,
    'Game behaviour changed. If that is intended, run: node tests/make-golden.mjs'
  );
});

test('presentation listeners do not change the game', () => {
  const fx = new EffectsLayer();
  const sounds = [];
  const sim = runReplay(golden, { listeners: [fx.handle, (ev) => sounds.push(ev.type)] });
  assert.equal(stateHash(sim), golden.stateHash);
  assert.ok(fx.logs.length > 0 && sounds.length > 0);
});

test('a recorded operation replays to the same state', () => {
  const { sim, replay } = playOperation({ seed: 7, steps: 6000 });
  const roundTripped = JSON.parse(JSON.stringify(replay));
  assert.equal(stateHash(runReplay(roundTripped)), stateHash(sim));
});

test('a replay can stop part-way and matches the live game at that step', () => {
  const marks = new Map();
  const { replay } = playOperation({
    seed: 11,
    steps: 3000,
    onStep: (sim) => {
      if (sim.stepCount % 1000 === 0) marks.set(sim.stepCount, stateHash(sim));
    },
  });
  for (const [step, fp] of marks) assert.equal(stateHash(runReplay(replay, { steps: step })), fp, `step ${step}`);
});

test('the seed drives the game', () => {
  const a = playOperation({ seed: 1, botSeed: 99, steps: 3000 }).sim;
  const b = playOperation({ seed: 1, botSeed: 99, steps: 3000 }).sim;
  const c = playOperation({ seed: 2, botSeed: 99, steps: 3000 }).sim;
  assert.equal(stateHash(a), stateHash(b));
  assert.notEqual(stateHash(a), stateHash(c));
});

test('every scenario survives a scripted operation', () => {
  for (const scenario of SCENARIOS) {
    const { sim } = playOperation({ seed: 3, scenario, steps: 4000 });
    assert.ok(sim.stepCount === 4000, scenario.id);
  }
});
