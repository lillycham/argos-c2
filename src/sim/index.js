// ARGOS // OS — Simulation: world state, the step pipeline and the public command surface

import { FLIGHT_DEFS, SCENARIOS, WORLD } from '../config.js';
import { ciwsStats, cyberStats } from '../rules.js';
import { clamp } from './util.js';
import { commandAegisDEW, commandCyberHijack, commandDeployEW, commandDeployRelay, commandTaskTarget, commissionAirframe, purchaseUpgrade, retrofitRelay, scrambleNextWaveEarly } from './commands.js';
import { log, updateEffects } from './effects.js';
import { assignDroneFlight, cycleFlightRoe, moveFlightAnchor, rebalanceFlights, setActiveFlight } from './flights.js';
import { getEntityById, getFlight, getThreatcon, isInCyberRange, pickEntityAt, pickFlightAnchorAt } from './queries.js';
import { spawnDrone, spawnEnemy, spawnRelay } from './spawn.js';
import { updateWaves } from './waves.js';
import { updateEnemies } from './enemies.js';
import { updateDrones } from './drones.js';
import { updateEWFields, updateCyberOps, updateProjectiles, updateHubDEW } from './weapons.js';
import { updateMeshGraph } from './mesh.js';

// Clocks, regeneration and cooldowns that run before the world systems.
function tickClocks(sim, dt, rawDt) {
  sim.simTime += dt;

  sim.hub.radarAngle = (sim.hub.radarAngle + dt * 0.85) % (Math.PI * 2);
  for (const r of sim.relays) {
    r.radarAngle = (r.radarAngle + dt * 1.15) % (Math.PI * 2);
    if (r.deployAnim < 1) r.deployAnim = Math.min(1, r.deployAnim + dt * 2.5);
  }

  sim.bw = Math.min(sim.maxBw, sim.bw + cyberStats(sim.upgrades.cyber).bwRegen * dt);
  for (const k of Object.keys(sim.toolCooldowns)) {
    if (sim.toolCooldowns[k] > 0) sim.toolCooldowns[k] = Math.max(0, sim.toolCooldowns[k] - dt);
  }
  if (sim.exfilTimer > 0) sim.exfilTimer = Math.max(0, sim.exfilTimer - dt);
  if (sim.screenShake > 0) sim.screenShake = Math.max(0, sim.screenShake - rawDt * 22);
  if (sim.alert) {
    sim.alert.timer -= rawDt;
    if (sim.alert.timer <= 0) sim.alert = null;
  }
}

function sampleSpectrum(sim, dt, rawDt) {
  sim.spectrumSampleAccum += rawDt;
  if (sim.spectrumSampleAccum < 0.18) return;
  sim.spectrumSampleAccum = 0;
  const activeHostiles = sim.enemies.filter((e) => !e.hijacked).length;
  const activeJammers = sim.enemies.filter((e) => !e.hijacked && e.type === 'jammer' && e.jamDisabled <= 0).length;
  const sig = clamp(
    0.16 +
      activeHostiles * 0.032 +
      sim.ewFields.length * 0.22 +
      sim.cyberOps.length * 0.25 +
      (Math.random() - 0.5) * 0.14,
    0.08,
    0.96
  );
  const noise = clamp(
    0.08 + activeJammers * 0.26 + sim.ewFields.length * 0.12 + Math.random() * 0.08,
    0.05,
    0.92
  );
  sim.spectrumHistory.push(sig);
  sim.spectrumHistory.shift();
  sim.noiseHistory.push(noise);
  sim.noiseHistory.shift();
}

const whilePlaying = (fn) => (sim, dt) => {
  if (sim.mode === 'playing') fn(sim, dt);
};

// One simulation step, in order. Each phase is (sim, dt, rawDt) => void, where dt includes
// time dilation and rawDt does not. Exported so tools (the bench) can wrap phases.
export const PHASES = [
  ['clocks', tickClocks],
  ['waves', whilePlaying(updateWaves)],
  ['ewFields', updateEWFields],
  ['cyberOps', updateCyberOps],
  ['enemies', updateEnemies],
  ['drones', updateDrones],
  ['projectiles', updateProjectiles],
  ['hubDew', whilePlaying(updateHubDEW)],
  ['mesh', updateMeshGraph],
  ['effects', updateEffects],
  ['spectrum', sampleSpectrum],
];

export class Simulation {
  constructor(audio) {
    this.audio = audio;
    this.scenario = SCENARIOS[0];
    this.reset(this.scenario, 'menu');
  }

  reset(scenario = this.scenario, mode = 'playing') {
    this.scenario = scenario;
    this.mode = mode; // 'menu' | 'playing' | 'victory' | 'defeat'
    this.endless = false;
    this.paused = false;
    this.slowMo = false;
    this.simTime = 0;
    this.nextId = 1;
    this.nextOpfNum = 101;
    this.nextRelayNum = 1;
    this.nextDroneNum = 1;

    this.req = scenario.startReq;
    this.bw = 100;
    this.maxBw = 100;
    this.upgrades = { ai: 1, cyber: 1, dew: 1 };

    this.hub = {
      id: 'HUB-01',
      kind: 'hub',
      name: 'ARGOS COMMAND HUB',
      x: WORLD.hubX,
      y: WORLD.hubY,
      hp: 100,
      maxHp: 100,
      sensorRadius: WORLD.baseHubRadius,
      radarAngle: 0,
      dewCooldown: 0,
      dewRange: ciwsStats(1).hubRange,
    };

    // Persistent Flights (ALPHA, BRAVO, CHARLIE)
    this.flights = FLIGHT_DEFS.map((f) => ({
      id: f.id,
      badge: f.badge,
      hotkey: f.hotkey,
      x: f.defaultX,
      y: f.defaultY,
      radius: f.defaultRadius,
      roe: f.defaultRoe,
    }));
    this.activeFlightId = 'ALPHA';

    this.relays = [];
    for (const pos of scenario.startRelays) {
      spawnRelay(this, pos.x, pos.y, true);
    }

    this.drones = [];
    const startFleet = scenario.startAirframes || ['anvil', 'anvil', 'anvil', 'anvil', 'hornet', 'spectre'];
    startFleet.forEach((af, i) => {
      const flightId = this.flights[i % this.flights.length].id;
      spawnDrone(this, af, flightId, true);
    });

    this.enemies = [];
    this.projectiles = []; // V-04 Vanguard standoff micro-missiles
    this.ewFields = [];
    this.cyberOps = [];
    this.wormArcs = [];
    this.beams = [];
    this.impulses = [];
    this.floaters = [];
    this.debris = [];
    this.meshEdges = [];

    this.toolCooldowns = { task: 0, ew: 0, cyber: 0, relay: 0, dew: 0 };
    this.exfilTimer = 0;
    this.screenShake = 0;

    // Wave / operational phase state
    this.wave = 0;
    this.totalWaves = 10;
    this.waveActive = false;
    this.waveCountdown = 2.0;
    this.spawnQueue = [];
    this.waveTotalEnemies = 0;
    this.waveSpawned = 0;

    // Telemetry & AAR stats
    this.stats = {
      kills: 0,
      interceptKills: 0,
      flakKills: 0,
      ewKills: 0,
      cyberHijacks: 0,
      dewKills: 0,
      hostileBreaches: 0,
      relaysDeployed: 0,
      damageTaken: 0,
      peakTracks: 0,
    };

    this.selectedId = null;
    this.hoveredId = null;
    this.logs = [];
    this.alert = null;
    this.spectrumHistory = new Array(48).fill(0.14);
    this.noiseHistory = new Array(48).fill(0.08);
    this.spectrumSampleAccum = 0;

    log(this, 'SYS', `ARGOS // OS INITIALIZED — ${scenario.sector}`);
    log(this, 'SYS', `3 FLIGHTS ONLINE (${this.drones.length} UAS) // ${this.relays.length} SENTRY RELAYS`);
    if (mode === 'playing') {
      log(this, 'OPS', `OPERATION ${scenario.name} COMMENCING. DRAG A/B/C PINS TO POSITION FLIGHTS.`);
    }
  }

  startOperation(scenario) {
    this.reset(scenario, 'playing');
    this.audio?.playBoot();
  }

  continueEndless() {
    if (this.mode !== 'victory') return;
    this.endless = true;
    this.mode = 'playing';
    this.waveCountdown = 4.5;
    log(this, 'OPS', 'ENDLESS ESCALATION AUTHORIZED — HOSTILE TEMPO UNBOUNDED.');
  }

  step(rawDt) {
    if (this.paused) return;
    const dt = rawDt * (this.slowMo && this.mode === 'playing' ? 0.22 : 1.0);

    if (this.mode === 'victory' || this.mode === 'defeat') {
      this.hub.radarAngle = (this.hub.radarAngle + rawDt * 0.55) % (Math.PI * 2);
      for (const r of this.relays) {
        r.radarAngle = (r.radarAngle + rawDt * 0.75) % (Math.PI * 2);
      }
      updateEffects(this, rawDt);
      return;
    }

    for (let i = 0; i < PHASES.length; i++) PHASES[i][1](this, dt, rawDt);
  }

  // ---- Public surface used by the UI (thin wrappers over the system modules) ----

  log(...args) {
    return log(this, ...args);
  }

  getFlight(...args) {
    return getFlight(this, ...args);
  }

  setActiveFlight(...args) {
    return setActiveFlight(this, ...args);
  }

  cycleFlightRoe(...args) {
    return cycleFlightRoe(this, ...args);
  }

  moveFlightAnchor(...args) {
    return moveFlightAnchor(this, ...args);
  }

  assignDroneFlight(...args) {
    return assignDroneFlight(this, ...args);
  }

  rebalanceFlights(...args) {
    return rebalanceFlights(this, ...args);
  }

  pickFlightAnchorAt(...args) {
    return pickFlightAnchorAt(this, ...args);
  }

  retrofitRelay(...args) {
    return retrofitRelay(this, ...args);
  }

  commissionAirframe(...args) {
    return commissionAirframe(this, ...args);
  }

  commandTaskTarget(...args) {
    return commandTaskTarget(this, ...args);
  }

  commandDeployEW(...args) {
    return commandDeployEW(this, ...args);
  }

  commandCyberHijack(...args) {
    return commandCyberHijack(this, ...args);
  }

  commandDeployRelay(...args) {
    return commandDeployRelay(this, ...args);
  }

  commandAegisDEW(...args) {
    return commandAegisDEW(this, ...args);
  }

  purchaseUpgrade(...args) {
    return purchaseUpgrade(this, ...args);
  }

  scrambleNextWaveEarly(...args) {
    return scrambleNextWaveEarly(this, ...args);
  }

  isInCyberRange(...args) {
    return isInCyberRange(this, ...args);
  }

  pickEntityAt(...args) {
    return pickEntityAt(this, ...args);
  }

  getEntityById(...args) {
    return getEntityById(this, ...args);
  }

  getThreatcon(...args) {
    return getThreatcon(this, ...args);
  }

  spawnEnemy(...args) {
    return spawnEnemy(this, ...args);
  }
}
