// Regenerates the golden replay. Run it only when a change to the game is intended:
//   nix develop -c node tests/make-golden.mjs
import { writeFileSync } from 'node:fs';
import { SCENARIOS } from '../src/config.js';
import { playOperation } from './helpers.mjs';

const { sim, replay } = playOperation({ seed: 20261206, scenario: SCENARIOS[1], steps: 24000 });
const path = new URL('./golden/operation.json', import.meta.url);
writeFileSync(path, JSON.stringify(replay) + '\n');
console.log(`wrote ${path.pathname}: ${replay.inputs.length} inputs, ${replay.steps} steps, wave ${sim.wave}, ` +
  `mode ${sim.mode}, state hash ${replay.stateHash}`);
