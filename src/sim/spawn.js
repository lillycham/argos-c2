// ARGOS // OS — Spawning and removing entities

import { WORLD, ENEMY_CLASSES, AIRFRAME_CLASSES } from '../config.js';
import { droneMaxAmmo } from '../rules.js';
import { clamp, dist } from './util.js';
import { getFlight } from './queries.js';
import { log, triggerAlert, addFloater } from './effects.js';

export function spawnRelay(sim, x, y, initial = false) {
  const num = String(sim.nextRelayNum++).padStart(2, '0');
  const relay = {
    id: `RLY-${num}`,
    kind: 'relay',
    name: `SENTRY-NODE ${num}`,
    x: clamp(x, 70, WORLD.width - 70),
    y: clamp(y, 70, WORLD.height - 70),
    hp: 65,
    maxHp: 65,
    sensorRadius: WORLD.baseRelayRadius,
    radarAngle: Math.random() * Math.PI * 2,
    deployAnim: initial ? 1 : 0,
    retrofits: { mirror: false, farp: false, eccm: false },
  };
  sim.relays.push(relay);
  if (!initial) {
    sim.stats.relaysDeployed++;
    sim.impulses.push({ x: relay.x, y: relay.y, r: 8, maxR: relay.sensorRadius, life: 0.75, maxLife: 0.75, kind: 'relay' });
    addFloater(sim, relay.x, relay.y - 16, `${relay.id} ONLINE`, 'friendly');
    log(sim, 'SYS', `${relay.id} DEPLOYED — CLICK NODE TO FIT OPTICAL / FARP / ECCM`);
    sim.audio?.playDeploy();
  }
  return relay;
}

export function spawnDrone(sim, airframe = 'anvil', flightId = null, initial = false) {
  const def = AIRFRAME_CLASSES[airframe] || AIRFRAME_CLASSES.anvil;
  const num = String(sim.nextDroneNum++).padStart(2, '0');
  const assignedFlight = flightId || sim.activeFlightId || 'ALPHA';
  const fl = getFlight(sim, assignedFlight);

  const angle = (sim.drones.length * 1.37) % (Math.PI * 2);
  const orbitR = airframe === 'spectre' ? 68 : airframe === 'vanguard' ? 54 : 58 + (sim.drones.length % 3) * 18;
  const x = initial ? fl.x + Math.cos(angle) * orbitR : sim.hub.x;
  const y = initial ? fl.y + Math.sin(angle) * orbitR : sim.hub.y;
  const baseAmmo = droneMaxAmmo(def, sim.upgrades.ai);

  const drone = {
    id: `${def.short}-${num}`,
    kind: 'drone',
    airframe: def.id,
    code: def.code,
    short: def.short,
    name: `${def.name} [${num}]`,
    flightId: fl.id,
    x,
    y,
    vx: Math.cos(angle + Math.PI / 2) * def.speed * 0.7,
    vy: Math.sin(angle + Math.PI / 2) * def.speed * 0.7,
    heading: angle + Math.PI / 2,
    state: def.id === 'spectre' ? 'ISR' : 'CAP', // 'CAP' | 'ISR' | 'ENG' | 'RTB' | 'REARM'
    targetId: null,
    priorityTargetId: null,
    rtbNodeId: null,
    pipX: null,
    pipY: null,
    ammo: baseAmmo,
    maxAmmo: baseAmmo,
    fuel: 100,
    maxFuel: 100,
    rearmTimer: 0,
    orbitAngle: angle,
    orbitR,
    sensorRadius: def.sensor,
    inMeshBuff: true,
    trail: [],
    trailAccum: 0,
    fireCooldown: 0,
  };
  sim.drones.push(drone);
  if (!initial) {
    addFloater(sim, sim.hub.x, sim.hub.y - 24, `${drone.id} → ${fl.id}`, 'friendly');
    log(sim, 'OPS', `COMMISSIONED ${drone.id} (${def.name}) ASSIGNED TO FLIGHT ${fl.id}`);
    sim.audio?.playDeploy();
  }
  return drone;
}

export function spawnEnemy(sim, type, angle, overrideX = null, overrideY = null, hijacked = false) {
  const def = ENEMY_CLASSES[type];
  let x = overrideX;
  let y = overrideY;
  if (x === null || y === null) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const tx = cos !== 0 ? (cos > 0 ? WORLD.width - sim.hub.x : -sim.hub.x) / cos : 99999;
    const ty = sin !== 0 ? (sin > 0 ? WORLD.height - sim.hub.y : -sim.hub.y) / sin : 99999;
    const edgeT = Math.min(Math.abs(tx), Math.abs(ty)) + 16;
    x = sim.hub.x + cos * edgeT;
    y = sim.hub.y + sin * edgeT;
  }

  const hpScale = 1 + Math.max(0, sim.wave - 1) * 0.06;
  const speedScale = 1 + Math.max(0, sim.wave - 1) * 0.025;
  const id = `OPF-${sim.nextOpfNum++}`;

  let objectiveKind = 'hub';
  let objectiveId = sim.hub.id;
  if (sim.relays.length > 0 && Math.random() < def.prefersRelay) {
    const nearestRelay = [...sim.relays].sort((a, b) => dist(x, y, a.x, a.y) - dist(x, y, b.x, b.y))[0];
    if (nearestRelay) {
      objectiveKind = 'relay';
      objectiveId = nearestRelay.id;
    }
  }

  const toHub = Math.atan2(sim.hub.y - y, sim.hub.x - x);
  const speed = def.speed * speedScale * (hijacked ? 1.32 : 1.0);
  const enemy = {
    id,
    kind: 'enemy',
    type,
    code: def.code,
    name: def.name,
    role: def.role,
    x,
    y,
    vx: Math.cos(toHub) * speed,
    vy: Math.sin(toHub) * speed,
    heading: toHub,
    speed,
    hp: Math.round(def.hp * hpScale),
    maxHp: Math.round(def.hp * hpScale),
    damage: def.damage,
    reward: def.reward,
    radius: def.radius,
    jamRadius: def.jamRadius || 0,
    jamDisabled: 0,
    ewSuppressed: 0,
    spoofTimer: 0,
    spoofAngle: 0,
    hijacked,
    hijackTimer: hijacked ? 12 : 0,
    confidence: hijacked ? 1.0 : 0.36,
    lastKnownX: x,
    lastKnownY: y,
    lastKnownVx: Math.cos(toHub) * speed,
    lastKnownVy: Math.sin(toHub) * speed,
    staleTimer: 0,
    objectiveKind,
    objectiveId,
    orbitDir: Math.random() < 0.5 ? 1 : -1,
    spawnPodTimer: 5.5,
    podDisabledTimer: 0,
    trail: [],
    trailAccum: 0,
    wobblePhase: Math.random() * Math.PI * 2,
  };

  sim.enemies.push(enemy);
  sim.stats.peakTracks = Math.max(sim.stats.peakTracks, sim.enemies.length);

  if (!hijacked) {
    if (type === 'missile') {
      triggerAlert(sim, 'TERMINAL VECTOR', `${id} SUPERSONIC CRUISE DETECTED — INTERCEPT IMMEDIATELY`, 'danger', 4.2);
      log(sim, 'WARN', `HIGH-SPEED TRACK ${id} [STRIKE-M] LOCKED ON COMMAND HUB`);
      sim.audio?.playAlert();
    } else if (type === 'carrier') {
      triggerAlert(sim, 'HALE CONTACT', `${id} STEALTH MOTHERSHIP ENTERING PERIMETER`, 'danger', 4.2);
      log(sim, 'WARN', `HEAVY CONTACT ${id} [CARRIER-H] DEPLOYING SWARM PODS`);
      sim.audio?.playAlert();
    } else if (type === 'jammer') {
      log(sim, 'EW', `RF DENIAL EMITTER ${id} [DECOY-EW] DETECTED IN SECTOR`);
    }
  }
  return enemy;
}

export function killEnemy(sim, enemy, cause = 'intercept') {
  const idx = sim.enemies.indexOf(enemy);
  if (idx === -1) return;
  sim.enemies.splice(idx, 1);

  if (sim.selectedId === enemy.id) sim.selectedId = null;

  if (!enemy.hijacked) {
    sim.req += enemy.reward;
    sim.stats.kills++;
    if (cause === 'intercept') sim.stats.interceptKills++;
    else if (cause === 'flak') {
      sim.stats.interceptKills++;
      sim.stats.flakKills++;
    } else if (cause === 'ew') sim.stats.ewKills++;
    else if (cause === 'dew') sim.stats.dewKills++;
  }

  const colorKind = cause === 'ew' ? 'ew' : cause === 'cyber' ? 'hijacked' : cause === 'flak' ? 'flak' : 'kill';
  sim.impulses.push({
    x: enemy.x,
    y: enemy.y,
    r: 4,
    maxR: enemy.type === 'carrier' ? 56 : enemy.type === 'missile' ? 40 : 24,
    life: 0.48,
    maxLife: 0.48,
    kind: colorKind,
  });

  sim.debris.push({
    x: enemy.x,
    y: enemy.y,
    rot: Math.random() * Math.PI * 2,
    life: 14,
    maxLife: 14,
    size: enemy.radius * 1.4,
  });
  if (sim.debris.length > 48) sim.debris.shift();

  if (!enemy.hijacked) {
    const label =
      cause === 'ew'
        ? `EW KILL +${enemy.reward}`
        : cause === 'flak'
          ? `FLAK +${enemy.reward}`
          : `SPLASH +${enemy.reward}`;
    addFloater(sim, enemy.x, enemy.y - 10, label, cause === 'ew' || cause === 'flak' ? 'ew' : 'friendly');
  }

  if (enemy.type === 'carrier' || enemy.type === 'missile') {
    sim.screenShake = Math.max(sim.screenShake, enemy.type === 'carrier' ? 7 : 4.5);
    log(sim, 'OPS', `HIGH-VALUE SPLASH: ${enemy.id} [${enemy.code}] NEUTRALIZED (+${enemy.reward} REQ)`);
    sim.audio?.playHeavySplash();
  } else if (cause !== 'ew' && cause !== 'flak') {
    sim.audio?.playSplash();
  }
}

export function recordTrail(sim, entity, dt, maxLen) {
  entity.trailAccum += dt;
  if (entity.trailAccum >= 0.06) {
    entity.trailAccum = 0;
    entity.trail.push({ x: entity.x, y: entity.y });
    if (entity.trail.length > maxLen) entity.trail.shift();
  }
}
