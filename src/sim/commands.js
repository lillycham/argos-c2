// ARGOS // OS — Player commands and purchases

import { DOCTRINES, WORLD, AIRFRAME_CLASSES, RELAY_RETROFITS, TOOLS } from '../config.js';
import {
  MAX_UPGRADE_LEVEL,
  REPAIR,
  airframeCost,
  ciwsStats,
  counterBatteryMult,
  cyberStats,
  dewSweepStats,
  droneMaxAmmo,
  ewStats,
  hasDoctrine,
  isHijackable,
  maxRelaysFor,
  relayMaxHp,
  salvoStats,
  upgradeCost,
} from '../rules.js';
import { clamp, dist } from './util.js';
import { isInCyberRange, findDewPath } from './queries.js';
import { emit } from './events.js';
import { moveFlightAnchor } from './flights.js';
import { spawnRelay, spawnDrone, killEnemy } from './spawn.js';

const EXPLOIT_CODES = [
  'CVE-2026-4419 // FHSS WORM INJECTION',
  'LINK-16 SPOOF // IFF TABLE OVERWRITE',
  'ZERO-DAY MAVLINK // MESH CONTAGION',
  'CRYPTO-SIDECHANNEL // ROOT PROPAGATION',
  'SATCOM-BURST // GPS WAYPOINT SPOOF',
];

export function retrofitRelay(sim, relayId, retrofitId) {
  if (sim.mode !== 'playing') return false;
  const relay = sim.relays.find((r) => r.id === relayId);
  const def = RELAY_RETROFITS[retrofitId];
  if (!relay || !def || relay.retrofits[retrofitId] || sim.req < def.cost) {
    emit(sim, 'denied');
    return false;
  }
  sim.req -= def.cost;
  relay.retrofits[retrofitId] = true;

  if (retrofitId === 'eccm') {
    const maxHp = relayMaxHp(relay.retrofits, sim.doctrines);
    relay.maxHp = maxHp;
    relay.hp = maxHp;
  }

  emit(sim, 'relay-retrofit', { relay, retrofitId });
  return true;
}

export function commissionAirframe(sim, airframeId) {
  if (sim.mode !== 'playing') return false;
  const def = AIRFRAME_CLASSES[airframeId];
  if (!def || sim.drones.length >= WORLD.maxFleet) {
    emit(sim, 'denied');
    return false;
  }
  const cost = airframeCost(def, sim.drones.length);
  if (sim.req < cost) {
    emit(sim, 'denied');
    return false;
  }
  sim.req -= cost;
  const drone = spawnDrone(sim, airframeId, sim.activeFlightId, false);
  sim.selectedId = drone.id;
  return true;
}

export function commandTaskTarget(sim, x, y) {
  // Check if clicking directly on a hostile track
  let bestEnemy = null;
  let bestD = 34;
  for (const e of sim.enemies) {
    if (e.hijacked) continue;
    const dx = e.confidence > 0.55 ? e.x : e.lastKnownX;
    const dy = e.confidence > 0.55 ? e.y : e.lastKnownY;
    const d = dist(x, y, dx, dy);
    if (d < bestD) {
      bestD = d;
      bestEnemy = e;
    }
  }

  if (bestEnemy) {
    sim.selectedId = bestEnemy.id;
    // Scramble combat drones from the NEAREST flight first (so other sectors stay protected!)
    const ready = sim.drones.filter(
      (d) => d.airframe !== 'spectre' && d.state !== 'RTB' && d.state !== 'REARM' && d.ammo > 0
    );
    const flightsByDist = [...sim.flights].sort(
      (a, b) => dist(a.x, a.y, bestEnemy.x, bestEnemy.y) - dist(b.x, b.y, bestEnemy.x, bestEnemy.y)
    );
    const assignCount = bestEnemy.type === 'carrier' ? 4 : bestEnemy.type === 'missile' ? 3 : 2;
    const picked = [];
    for (const fl of flightsByDist) {
      const flDrones = ready
        .filter((d) => d.flightId === fl.id)
        .sort((a, b) => dist(a.x, a.y, bestEnemy.x, bestEnemy.y) - dist(b.x, b.y, bestEnemy.x, bestEnemy.y));
      for (const dr of flDrones) {
        picked.push(dr);
        if (picked.length >= assignCount) break;
      }
      if (picked.length >= assignCount) break;
    }

    for (const d of picked) {
      d.priorityTargetId = bestEnemy.id;
      d.targetId = bestEnemy.id;
      d.state = 'ENG';
    }
    emit(sim, 'intercept-tasked', { enemy: bestEnemy, drones: picked });
    return true;
  }

  // Clicking empty airspace moves the active Flight's persistent anchor pin cleanly
  moveFlightAnchor(sim, sim.activeFlightId, x, y);
  emit(sim, 'anchor-repositioned', { flightId: sim.activeFlightId });
  return true;
}

export function commandDeployEW(sim, x, y) {
  const tool = TOOLS.find((t) => t.id === 'ew');
  if (sim.toolCooldowns.ew > 0 || sim.bw < tool.cost) {
    emit(sim, 'denied');
    return false;
  }
  sim.bw -= tool.cost;
  sim.toolCooldowns.ew = tool.cooldown;
  const { radius, duration } = ewStats(sim.upgrades.cyber);
  const field = {
    id: `EW-${sim.nextId++}`,
    x: clamp(x, 40, WORLD.width - 40),
    y: clamp(y, 40, WORLD.height - 40),
    r: radius,
    timer: duration,
    maxTimer: duration,
    pulse: 0,
  };
  sim.ewFields.push(field);
  emit(sim, 'ew-burst', { field });

  let stunned = 0;
  let shredded = 0;
  for (const e of [...sim.enemies]) {
    if (!sim.enemies.includes(e) || e.hijacked) continue;
    if (dist(e.x, e.y, field.x, field.y) <= radius) {
      e.ewSuppressed = Math.max(e.ewSuppressed, 4.6);
      stunned++;
      if (e.type === 'swarm') {
        e.hp -= 14;
        if (e.hp <= 0) {
          shredded++;
          killEnemy(sim, e, 'ew');
        }
      } else if (e.type === 'jammer') {
        e.jamDisabled = 8.0;
        e.hp -= 18;
        emit(sim, 'ew-hit', { enemy: e, effect: 'suppressed' });
        if (e.hp <= 0) killEnemy(sim, e, 'ew');
      } else if (e.type === 'missile') {
        // Deflect terminal guidance off-axis slightly to buy interceptors critical seconds
        e.heading += (sim.rng.next() < 0.5 ? 1 : -1) * 0.62;
        e.hp -= 8;
        emit(sim, 'ew-hit', { enemy: e, effect: 'deflected' });
        if (e.hp <= 0) killEnemy(sim, e, 'ew');
      } else {
        e.hp -= 7;
        if (e.hp <= 0) killEnemy(sim, e, 'ew');
      }
    }
  }

  emit(sim, 'ew-burst-done', { stunned, shredded });
  return true;
}

export function commandCyberHijack(sim, x, y) {
  const tool = TOOLS.find((t) => t.id === 'cyber');
  if (sim.toolCooldowns.cyber > 0 || sim.bw < tool.cost) {
    emit(sim, 'denied');
    return false;
  }

  if (!isInCyberRange(sim, x, y)) {
    emit(sim, 'denied', { reason: 'no-uplink' });
    return false;
  }

  const cyber = cyberStats(sim.upgrades.cyber);
  const radius = cyber.radius;
  const exploitTime = cyber.exploitTime;

  const targets = sim.enemies.filter(
    (e) => !e.hijacked && dist(e.x, e.y, x, y) <= radius && isHijackable(e.type, sim.upgrades.cyber)
  );
  const carriersInArc = cyber.rootsCarriers
    ? sim.enemies.filter((e) => !e.hijacked && e.type === 'carrier' && dist(e.x, e.y, x, y) <= radius)
    : [];

  if (targets.length === 0 && carriersInArc.length === 0) {
    emit(sim, 'denied', { reason: 'no-exploit' });
    return false;
  }

  sim.bw -= tool.cost;
  sim.toolCooldowns.cyber = tool.cooldown;
  const exploitLabel = EXPLOIT_CODES[Math.floor(sim.rng.next() * EXPLOIT_CODES.length)];

  const op = {
    id: `CYB-${sim.nextId++}`,
    x,
    y,
    r: radius,
    progress: 0,
    duration: exploitTime,
    targetIds: targets.slice(0, cyber.maxTargets).map((t) => t.id),
    carrierIds: carriersInArc.map((c) => c.id),
    exploitLabel,
  };
  sim.cyberOps.push(op);
  emit(sim, 'worm-launched', { op });
  return true;
}

export function commandDeployRelay(sim, x, y) {
  const tool = TOOLS.find((t) => t.id === 'relay');
  if (sim.toolCooldowns.relay > 0 || sim.req < tool.cost) {
    emit(sim, 'denied');
    return false;
  }
  if (dist(x, y, sim.hub.x, sim.hub.y) < 95) {
    emit(sim, 'denied', { reason: 'too-close' });
    return false;
  }
  if (sim.relays.some((r) => dist(x, y, r.x, r.y) < 105)) {
    emit(sim, 'denied', { reason: 'overlap' });
    return false;
  }
  const maxRelays = maxRelaysFor(sim.scenario);
  if (sim.relays.length >= maxRelays) {
    emit(sim, 'denied', { reason: 'mesh-cap', max: maxRelays });
    return false;
  }
  sim.req -= tool.cost;
  sim.toolCooldowns.relay = tool.cooldown;
  const relay = spawnRelay(sim, x, y, false);
  sim.selectedId = relay.id;
  return true;
}

export function commandAegisDEW(sim, x, y) {
  const tool = TOOLS.find((t) => t.id === 'dew');
  if (sim.toolCooldowns.dew > 0 || sim.bw < tool.cost) {
    emit(sim, 'denied');
    return false;
  }
  const sweep = dewSweepStats(sim.upgrades.dew, sim.doctrines);
  const maxHubRange = sweep.hubRange;
  const maxMirrorRange = sweep.mirrorRange;

  const candidates = [];
  for (const e of sim.enemies) {
    if (e.hijacked) continue;
    const path = findDewPath(sim, e, maxHubRange, maxMirrorRange);
    if (path) {
      const prio =
        dist(e.x, e.y, x, y) -
        (e.type === 'missile' ? 160 : e.type === 'carrier' ? 110 : e.type === 'sead' ? 105 : e.type === 'jammer' ? 70 : 0);
      candidates.push({ enemy: e, path, prio });
    }
  }
  candidates.sort((a, b) => a.prio - b.prio);

  if (candidates.length === 0) {
    emit(sim, 'denied', { reason: 'out-of-arc' });
    return false;
  }

  sim.bw -= tool.cost;
  sim.toolCooldowns.dew = tool.cooldown;
  const maxShots = sweep.maxShots;
  const baseDmg = sweep.damage;
  const picked = candidates.slice(0, maxShots);

  let kills = 0;
  let bounced = 0;
  const struck = new Set();
  for (const { enemy, path } of picked) {
    if (!sim.enemies.includes(enemy)) continue;
    struck.add(enemy);
    if (path.viaRelay) bounced++;
    const beamDmg = Math.round(baseDmg * counterBatteryMult(enemy.type, sim.doctrines));
    emit(sim, 'dew-beam', { points: path.points, heavy: true, viaRelay: path.viaRelay, lethal: enemy.hp - beamDmg <= 0 });
    enemy.hp -= beamDmg;
    if (enemy.hp <= 0) {
      kills++;
      killEnemy(sim, enemy, 'dew');
    } else {
      emit(sim, 'dew-damage', { enemy, damage: beamDmg });
    }

    // Split-Aperture Optics doctrine: mirror bounce splits to strike a second nearby track
    if (sweep.splitOptics && path.viaRelay) {
      const relay = path.viaRelay;
      const secondary = sim.enemies
        .filter((e) => !e.hijacked && !struck.has(e) && dist(e.x, e.y, relay.x, relay.y) <= sweep.splitRange)
        .sort((a, b) => dist(a.x, a.y, relay.x, relay.y) - dist(b.x, b.y, relay.x, relay.y))[0];
      if (secondary) {
        struck.add(secondary);
        const splitDmg = Math.round(baseDmg * 0.75 * counterBatteryMult(secondary.type, sim.doctrines));
        const pts = [
          { x: sim.hub.x, y: sim.hub.y },
          { x: relay.x, y: relay.y },
          { x: secondary.x, y: secondary.y },
        ];
        emit(sim, 'dew-beam', { points: pts, heavy: true, viaRelay: relay, lethal: secondary.hp - splitDmg <= 0 });
        secondary.hp -= splitDmg;
        if (secondary.hp <= 0) {
          kills++;
          killEnemy(sim, secondary, 'dew');
        } else {
          emit(sim, 'dew-damage', { enemy: secondary, damage: splitDmg });
        }
      }
    }
  }

  emit(sim, 'dew-sweep', { hubRange: maxHubRange, locks: picked.length, bounced, kills });
  return true;
}

export function commandOrbitalSalvo(sim, x, y) {
  if (sim.mode !== 'playing') return false;
  if (!hasDoctrine(sim.doctrines, 'orbital-salvo')) {
    emit(sim, 'denied', { reason: 'salvo-locked' });
    return false;
  }
  const salvo = salvoStats();
  if (sim.toolCooldowns.salvo > 0 || sim.req < salvo.cost) {
    emit(sim, 'denied');
    return false;
  }
  sim.req -= salvo.cost;
  sim.toolCooldowns.salvo = salvo.cooldown;

  const tx = clamp(x, 40, WORLD.width - 40);
  const ty = clamp(y, 40, WORLD.height - 40);
  let hits = 0;
  let kills = 0;
  for (const e of [...sim.enemies]) {
    if (!sim.enemies.includes(e) || e.hijacked) continue;
    if (dist(e.x, e.y, tx, ty) <= salvo.radius) {
      hits++;
      const dmg = Math.round(salvo.damage * counterBatteryMult(e.type, sim.doctrines));
      e.hp -= dmg;
      if (e.hp <= 0) {
        kills++;
        killEnemy(sim, e, 'dew');
      }
    }
  }
  emit(sim, 'orbital-salvo', { x: tx, y: ty, radius: salvo.radius, hits, kills });
  return true;
}

export function chooseDoctrine(sim, doctrineId) {
  if (!sim.pendingDoctrine || !sim.pendingDoctrine.choices.includes(doctrineId)) {
    emit(sim, 'denied');
    return false;
  }
  const def = DOCTRINES.find((d) => d.id === doctrineId);
  if (!def) return false;

  sim.doctrines.push(doctrineId);
  sim.pendingDoctrine = null;

  // Immediate side effects for doctrines that modify existing entities
  if (doctrineId === 'hardened-mesh') {
    for (const r of sim.relays) {
      r.maxHp = relayMaxHp(r.retrofits, sim.doctrines);
      r.hp = Math.min(r.maxHp, r.hp + 40);
    }
  }

  emit(sim, 'doctrine-chosen', { doctrine: def });
  return true;
}

export function purchaseUpgrade(sim, id) {
  if (sim.mode !== 'playing') return false;

  if (id === 'repair') {
    const needsRepair = sim.hub.hp < sim.hub.maxHp || sim.relays.some((r) => r.hp < r.maxHp);
    if (!needsRepair || sim.req < REPAIR.cost) {
      emit(sim, 'denied');
      return false;
    }
    sim.req -= REPAIR.cost;
    sim.hub.hp = Math.min(sim.hub.maxHp, sim.hub.hp + REPAIR.hubHp);
    for (const r of sim.relays) {
      r.hp = Math.min(r.maxHp, r.hp + REPAIR.relayHp);
    }
    emit(sim, 'repair', { hubHp: REPAIR.hubHp });
    return true;
  }

  if (!(id in sim.upgrades)) return false;
  const level = sim.upgrades[id];
  const cost = upgradeCost(id, level);
  if (level >= MAX_UPGRADE_LEVEL || sim.req < cost) {
    emit(sim, 'denied');
    return false;
  }
  sim.req -= cost;
  const lvl = ++sim.upgrades[id];

  if (id === 'ai') {
    for (const d of sim.drones) {
      if (AIRFRAME_CLASSES[d.airframe].ammo > 0) d.maxAmmo = droneMaxAmmo(AIRFRAME_CLASSES[d.airframe], lvl);
    }
  } else if (id === 'cyber') {
    sim.maxBw = cyberStats(lvl).maxBw;
    sim.bw = Math.min(sim.maxBw, sim.bw + 24);
  } else if (id === 'dew') {
    sim.hub.dewRange = ciwsStats(lvl).hubRange;
  }
  emit(sim, 'upgrade', { id, level: lvl });
  return true;
}

export function scrambleNextWaveEarly(sim) {
  if (sim.mode !== 'playing' || sim.waveActive || sim.waveCountdown <= 0.2) return false;
  const bonus = Math.max(10, Math.round(sim.waveCountdown * 4));
  sim.req += bonus;
  sim.waveCountdown = 0.05;
  emit(sim, 'early-scramble', { bonus });
  return true;
}
