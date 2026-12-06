import { SCENARIOS } from '../src/config.js';
import { FIXED_DT, Simulation } from '../src/sim/index.js';
import { ReplayRecorder } from '../src/sim/recording.js';
import { Rng } from '../src/sim/rng.js';
import { botAct } from './bot.mjs';

// Plays one operation with the bot and returns the recorded replay. `onStep(sim)` runs after
// every step (for invariant checks).
export function playOperation({ seed, botSeed = seed, scenario = SCENARIOS[0], steps, every = 45, listeners = [], onStep }) {
  const sim = new Simulation({ listeners, seed });
  const recorder = new ReplayRecorder(sim);
  sim.startOperation(scenario, seed);
  const rng = new Rng(botSeed ^ 0x5bd1e995);
  for (let i = 0; i < steps; i++) {
    if (i % every === 0) botAct(sim, rng);
    sim.step(FIXED_DT);
    onStep?.(sim);
  }
  return { sim, replay: recorder.toJSON() };
}
