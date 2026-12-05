// ARGOS // OS — Simulation: world state, the step pipeline and the public command surface.
// The simulation changes only game state. It reports what happens as events (see events.js);
// presentation (fx.js) and audio listen to them.

import { FLIGHT_DEFS, SCENARIOS, WORLD } from '../config.js';
import { ciwsStats, cyberStats } from '../rules.js';
import { commandAegisDEW, commandCyberHijack, commandDeployEW, commandDeployRelay, commandTaskTarget, commissionAirframe, purchaseUpgrade, retrofitRelay, scrambleNextWaveEarly } from './commands.js';
import { emit } from './events.js';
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
}

const whilePlaying = (fn) => (sim, dt) => {
  if (sim.mode === 'playing') fn(sim, dt);
};

// One simulation step, in order. Each phase is (sim, dt, rawDt) => void, where dt includes
// time dilation and rawDt does not. Exported so tools (the bench) can wrap phases.
// Listeners get 'step-begin' before the first phase and 'step-end' after the last.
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
];

export class Simulation {
  // listeners: functions (event, sim) => void, called synchronously for every event.
  constructor(listeners = []) {
    this.listeners = [...listeners];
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
    this.meshEdges = [];

    this.toolCooldowns = { task: 0, ew: 0, cyber: 0, relay: 0, dew: 0 };
    this.exfilTimer = 0;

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

    emit(this, 'reset');
  }

  on(listener) {
    this.listeners.push(listener);
  }

  startOperation(scenario) {
    this.reset(scenario, 'playing');
    emit(this, 'boot');
  }

  continueEndless() {
    if (this.mode !== 'victory') return;
    this.endless = true;
    this.mode = 'playing';
    this.waveCountdown = 4.5;
    emit(this, 'endless');
  }

  step(rawDt) {
    if (this.paused) return;
    const dt = rawDt * (this.slowMo && this.mode === 'playing' ? 0.22 : 1.0);

    if (this.mode === 'victory' || this.mode === 'defeat') {
      this.hub.radarAngle = (this.hub.radarAngle + rawDt * 0.55) % (Math.PI * 2);
      for (const r of this.relays) {
        r.radarAngle = (r.radarAngle + rawDt * 0.75) % (Math.PI * 2);
      }
      emit(this, 'step-end', { dt: rawDt, rawDt, frozen: true });
      return;
    }

    emit(this, 'step-begin', { dt, rawDt });
    for (let i = 0; i < PHASES.length; i++) PHASES[i][1](this, dt, rawDt);
    emit(this, 'step-end', { dt, rawDt, frozen: false });
  }

  // ---- Public surface used by the UI (thin wrappers over the system modules) ----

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
