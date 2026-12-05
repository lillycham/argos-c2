// ARGOS // OS — Player commands and purchases

import { WORLD, AIRFRAME_CLASSES, RELAY_RETROFITS, TOOLS } from '../config.js';
import { MAX_UPGRADE_LEVEL, REPAIR, airframeCost, ciwsStats, cyberStats, dewSweepStats, droneMaxAmmo, ewStats, isHijackable, upgradeCost } from '../rules.js';
import { clamp, dist } from './util.js';
import { isInCyberRange, findDewPath } from './queries.js';
import { log, triggerAlert, addFloater, fireLaserBeam } from './effects.js';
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
    sim.audio?.playDenied();
    return false;
  }
  sim.req -= def.cost;
  relay.retrofits[retrofitId] = true;

  if (retrofitId === 'eccm') {
    relay.maxHp = 130;
    relay.hp = 130;
  }

  sim.impulses.push({
    x: relay.x,
    y: relay.y,
    r: 8,
    maxR: retrofitId === 'mirror' ? def.bounceRange : 78,
    life: 0.6,
    maxLife: 0.6,
    kind: retrofitId === 'mirror' ? 'mirror' : 'relay',
  });
  addFloater(sim, relay.x, relay.y - 20, `${def.tag} INSTALLED`, 'friendly');
  log(sim, 'SYS', `${relay.id} RETROFIT COMPLETE: ${def.name}`);
  sim.audio?.playUpgrade();
  return true;
}

export function commissionAirframe(sim, airframeId) {
  if (sim.mode !== 'playing') return false;
  const def = AIRFRAME_CLASSES[airframeId];
  if (!def || sim.drones.length >= WORLD.maxFleet) {
    sim.audio?.playDenied();
    return false;
  }
  const cost = airframeCost(def, sim.drones.length);
  if (sim.req < cost) {
    sim.audio?.playDenied();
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
    sim.impulses.push({ x: bestEnemy.x, y: bestEnemy.y, r: 28, maxR: 8, life: 0.38, maxLife: 0.38, kind: 'lock' });
    if (picked.length > 0) {
      addFloater(sim, bestEnemy.x, bestEnemy.y - 16, `LOCK [${picked.map((d) => d.id).join(',')}]`, 'friendly');
      log(sim, 'OPS', `SCRAMBLED ${picked.map((d) => d.id).join(', ')} → ${bestEnemy.id} (${bestEnemy.code})`);
    }
    sim.audio?.playLock();
    return true;
  }

  // Clicking empty airspace moves the active Flight's persistent anchor pin cleanly
  moveFlightAnchor(sim, sim.activeFlightId, x, y);
  log(sim, 'OPS', `FLIGHT ${sim.activeFlightId} CAP ANCHOR REPOSITIONED`);
  sim.audio?.playClick();
  return true;
}

export function commandDeployEW(sim, x, y) {
  const tool = TOOLS.find((t) => t.id === 'ew');
  if (sim.toolCooldowns.ew > 0 || sim.bw < tool.cost) {
    sim.audio?.playDenied();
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
  sim.impulses.push({ x: field.x, y: field.y, r: 10, maxR: radius, life: 0.55, maxLife: 0.55, kind: 'ew' });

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
        addFloater(sim, e.x, e.y - 14, 'EW SUPPRESSED', 'ew');
        if (e.hp <= 0) killEnemy(sim, e, 'ew');
      } else if (e.type === 'missile') {
        // Deflect terminal guidance off-axis slightly to buy interceptors critical seconds
        e.heading += (Math.random() < 0.5 ? 1 : -1) * 0.62;
        e.hp -= 8;
        addFloater(sim, e.x, e.y - 14, 'INS DEFLECTED', 'ew');
        if (e.hp <= 0) killEnemy(sim, e, 'ew');
      } else {
        e.hp -= 7;
        if (e.hp <= 0) killEnemy(sim, e, 'ew');
      }
    }
  }

  log(sim, 'EW', `PULSAR HPM BURST — ${stunned} TRACKS DISRUPTED${shredded ? `, ${shredded} FPV SHREDDED` : ''}`);
  sim.audio?.playEW();
  return true;
}

export function commandCyberHijack(sim, x, y) {
  const tool = TOOLS.find((t) => t.id === 'cyber');
  if (sim.toolCooldowns.cyber > 0 || sim.bw < tool.cost) {
    sim.audio?.playDenied();
    return false;
  }

  if (!isInCyberRange(sim, x, y)) {
    triggerAlert(sim, 'NO UPLINK', 'TARGET OUTSIDE SENSOR MESH — DEPLOY RELAY OR V-03 SPECTRE', 'warn', 2.8);
    sim.audio?.playDenied();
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
    triggerAlert(sim, 'NO EXPLOIT', 'NO VULNERABLE DATALINKS IN RETICLE (LV.2=EW, LV.3=CARRIER)', 'warn', 2.8);
    sim.audio?.playDenied();
    return false;
  }

  sim.bw -= tool.cost;
  sim.toolCooldowns.cyber = tool.cooldown;
  const exploitLabel = EXPLOIT_CODES[Math.floor(Math.random() * EXPLOIT_CODES.length)];

  sim.cyberOps.push({
    id: `CYB-${sim.nextId++}`,
    x,
    y,
    r: radius,
    progress: 0,
    duration: exploitTime,
    targetIds: targets.slice(0, cyber.maxTargets).map((t) => t.id),
    carrierIds: carriersInArc.map((c) => c.id),
    exploitLabel,
  });

  log(sim, 'CYB', `PHANTOM WORM INIT: ${exploitLabel}`);
  sim.audio?.playCyberStart();
  return true;
}

export function commandDeployRelay(sim, x, y) {
  const tool = TOOLS.find((t) => t.id === 'relay');
  if (sim.toolCooldowns.relay > 0 || sim.req < tool.cost) {
    sim.audio?.playDenied();
    return false;
  }
  if (dist(x, y, sim.hub.x, sim.hub.y) < 95) {
    triggerAlert(sim, 'TOO CLOSE', 'DEPLOY SENTRY RELAY OUTSIDE INNER HUB PERIMETER', 'warn', 2.4);
    sim.audio?.playDenied();
    return false;
  }
  if (sim.relays.some((r) => dist(x, y, r.x, r.y) < 105)) {
    triggerAlert(sim, 'OVERLAP', 'MAINTAIN SPACING BETWEEN SENTRY RELAY NODES', 'warn', 2.4);
    sim.audio?.playDenied();
    return false;
  }
  if (sim.relays.length >= WORLD.maxRelays) {
    triggerAlert(sim, 'MESH CAP', `MAXIMUM ${WORLD.maxRelays} SENTRY RELAY NODES ACTIVE IN SECTOR`, 'warn', 2.4);
    sim.audio?.playDenied();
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
    sim.audio?.playDenied();
    return false;
  }
  const sweep = dewSweepStats(sim.upgrades.dew);
  const maxHubRange = sweep.hubRange;
  const maxMirrorRange = sweep.mirrorRange;

  const candidates = [];
  for (const e of sim.enemies) {
    if (e.hijacked) continue;
    const path = findDewPath(sim, e, maxHubRange, maxMirrorRange);
    if (path) {
      const prio =
        dist(e.x, e.y, x, y) -
        (e.type === 'missile' ? 160 : e.type === 'carrier' ? 110 : e.type === 'jammer' ? 70 : 0);
      candidates.push({ enemy: e, path, prio });
    }
  }
  candidates.sort((a, b) => a.prio - b.prio);

  if (candidates.length === 0) {
    triggerAlert(sim, 'OUT OF ARC', 'NO TRACKS IN HUB OR OPTICAL-MIRROR RELAY RANGE', 'warn', 2.6);
    sim.audio?.playDenied();
    return false;
  }

  sim.bw -= tool.cost;
  sim.toolCooldowns.dew = tool.cooldown;
  const maxShots = sweep.maxShots;
  const beamDmg = sweep.damage;
  const picked = candidates.slice(0, maxShots);

  let kills = 0;
  let bounced = 0;
  for (const { enemy, path } of picked) {
    fireLaserBeam(sim, path.points, true);
    if (path.viaRelay) {
      bounced++;
      sim.impulses.push({
        x: path.viaRelay.x,
        y: path.viaRelay.y,
        r: 6,
        maxR: 32,
        life: 0.35,
        maxLife: 0.35,
        kind: 'mirror',
      });
    }
    enemy.hp -= beamDmg;
    if (enemy.hp <= 0) {
      kills++;
      killEnemy(sim, enemy, 'dew');
    } else {
      addFloater(sim, enemy.x, enemy.y - 12, `-${beamDmg} DEW`, 'friendly');
    }
  }

  sim.impulses.push({ x: sim.hub.x, y: sim.hub.y, r: 22, maxR: maxHubRange, life: 0.42, maxLife: 0.42, kind: 'dew' });
  log(sim, 
    'OPS',
    `AEGIS DEW SWEEP — ${picked.length} LOCKS${bounced ? ` (${bounced} MIRROR-BOUNCED)` : ''}${kills ? `, ${kills} SPLASHED` : ''}`
  );
  sim.audio?.playLaser();
  return true;
}

export function purchaseUpgrade(sim, id) {
  if (sim.mode !== 'playing') return false;

  if (id === 'repair') {
    const needsRepair = sim.hub.hp < sim.hub.maxHp || sim.relays.some((r) => r.hp < r.maxHp);
    if (!needsRepair || sim.req < REPAIR.cost) {
      sim.audio?.playDenied();
      return false;
    }
    sim.req -= REPAIR.cost;
    sim.hub.hp = Math.min(sim.hub.maxHp, sim.hub.hp + REPAIR.hubHp);
    for (const r of sim.relays) {
      r.hp = Math.min(r.maxHp, r.hp + REPAIR.relayHp);
    }
    addFloater(sim, sim.hub.x, sim.hub.y - 26, `+${REPAIR.hubHp}% INTEGRITY`, 'friendly');
    log(sim, 'SYS', 'PERIMETER STRUCTURAL REPAIR COMPLETE — HUB & RELAYS REINFORCED');
    sim.audio?.playUpgrade();
    return true;
  }

  if (!(id in sim.upgrades)) return false;
  const level = sim.upgrades[id];
  const cost = upgradeCost(id, level);
  if (level >= MAX_UPGRADE_LEVEL || sim.req < cost) {
    sim.audio?.playDenied();
    return false;
  }
  sim.req -= cost;
  const lvl = ++sim.upgrades[id];

  if (id === 'ai') {
    for (const d of sim.drones) {
      if (AIRFRAME_CLASSES[d.airframe].ammo > 0) d.maxAmmo = droneMaxAmmo(AIRFRAME_CLASSES[d.airframe], lvl);
    }
    log(sim, 'SYS', `SWARM AUTONOMY → LV.${lvl} (PN KINEMATICS & MAGAZINES ENHANCED)`);
  } else if (id === 'cyber') {
    sim.maxBw = cyberStats(lvl).maxBw;
    sim.bw = Math.min(sim.maxBw, sim.bw + 24);
    const note =
      lvl === 2
        ? 'DECOY-EW CIPHER BREAK ENABLED'
        : lvl === 3
          ? 'CARRIER-H BAY DISRUPTION ENABLED'
          : `+${cyberStats(lvl).hops} WORM HOPS`;
    log(sim, 'CYB', `ZERO-DAY SUITE → LV.${lvl} (${note})`);
  } else if (id === 'dew') {
    sim.hub.dewRange = ciwsStats(lvl).hubRange;
    log(sim, 'SYS', `AEGIS DEW ARRAY → LV.${lvl} (CIWS & OPTICAL MIRROR OUTPUT BOOSTED)`);
  }
  sim.audio?.playUpgrade();
  return true;
}

export function scrambleNextWaveEarly(sim) {
  if (sim.mode !== 'playing' || sim.waveActive || sim.waveCountdown <= 0.2) return false;
  const bonus = Math.max(10, Math.round(sim.waveCountdown * 4));
  sim.req += bonus;
  sim.waveCountdown = 0.05;
  addFloater(sim, sim.hub.x, sim.hub.y - 30, `+${bonus} REQ EARLY`, 'friendly');
  log(sim, 'OPS', `EARLY SCRAMBLE AUTHORIZED (+${bonus} REQ BONUS)`);
  sim.audio?.playClick();
  return true;
}
