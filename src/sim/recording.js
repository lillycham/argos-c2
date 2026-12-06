// ARGOS // OS — Replays: (scenario, seed, timed player inputs) reproduce a whole operation.
// An input is a Simulation command with the step count at which the player issued it; on
// replay it runs just before that step, as it did live.

import { SCENARIOS } from '../config.js';
import { FIXED_DT, Simulation } from './index.js';
import { stateHash } from './state-hash.js';

export const REPLAY_VERSION = 1;

// Simulation methods that change game state. Selection, hover, pause and dilation do not.
export const INPUT_COMMANDS = [
  'setActiveFlight',
  'cycleFlightRoe',
  'dragFlightAnchor',
  'moveFlightAnchor',
  'assignDroneFlight',
  'rebalanceFlights',
  'retrofitRelay',
  'commissionAirframe',
  'commandTaskTarget',
  'commandDeployEW',
  'commandCyberHijack',
  'commandDeployRelay',
  'commandAegisDEW',
  'commandOrbitalSalvo',
  'chooseDoctrine',
  'purchaseUpgrade',
  'scrambleNextWaveEarly',
  'continueEndless',
];

// Records the inputs of the current operation. startOperation starts a new recording.
export class ReplayRecorder {
  constructor(sim) {
    this.sim = sim;
    this.scenarioId = null;
    this.seed = null;
    this.inputs = [];

    const startOperation = sim.startOperation.bind(sim);
    sim.startOperation = (scenario, seed) => {
      startOperation(scenario, seed);
      this.scenarioId = scenario.id;
      this.seed = sim.seed;
      this.inputs = [];
    };
    for (const cmd of INPUT_COMMANDS) {
      const run = sim[cmd].bind(sim);
      sim[cmd] = (...args) => {
        if (this.scenarioId !== null) this.inputs.push({ step: sim.stepCount, cmd, args });
        return run(...args);
      };
    }
  }

  toJSON() {
    if (this.scenarioId === null) return null;
    return {
      version: REPLAY_VERSION,
      scenario: this.scenarioId,
      seed: this.seed,
      dt: FIXED_DT,
      steps: this.sim.stepCount,
      inputs: this.inputs.map((i) => ({ ...i, args: [...i.args] })),
      stateHash: stateHash(this.sim),
    };
  }
}

// Plays a replay to its end (or to `steps`) and returns the simulation.
export function runReplay(replay, { listeners = [], steps = replay.steps } = {}) {
  if (replay.version !== REPLAY_VERSION) throw new Error(`replay version ${replay.version} is not supported`);
  const scenario = SCENARIOS.find((s) => s.id === replay.scenario);
  if (!scenario) throw new Error(`unknown scenario ${replay.scenario}`);

  const sim = new Simulation({ listeners, seed: replay.seed });
  sim.startOperation(scenario, replay.seed);
  const { inputs } = replay;
  let i = 0;
  for (;;) {
    while (i < inputs.length && inputs[i].step === sim.stepCount) {
      sim[inputs[i].cmd](...inputs[i].args);
      i++;
    }
    if (sim.stepCount >= steps) break;
    sim.step(replay.dt);
  }
  return sim;
}
