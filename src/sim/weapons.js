// ARGOS // OS — EW fields, cyber worms, missiles and hub CIWS

import { ciwsStats, cyberStats, isHijackable } from '../rules.js';
import { dist, angleDiff } from './util.js';
import { findDewPath } from './queries.js';
import { log, triggerAlert, addFloater, fireLaserBeam } from './effects.js';
import { spawnEnemy, killEnemy } from './spawn.js';

export function updateEWFields(sim, dt) {
  for (let i = sim.ewFields.length - 1; i >= 0; i--) {
    const f = sim.ewFields[i];
    f.timer -= dt;
    f.pulse = (f.pulse + dt * 2.2) % 1;
    for (const e of [...sim.enemies]) {
      if (!sim.enemies.includes(e) || e.hijacked) continue;
      if (dist(e.x, e.y, f.x, f.y) <= f.r) {
        e.ewSuppressed = Math.max(e.ewSuppressed, 0.8);
        if (e.type === 'jammer') e.jamDisabled = Math.max(e.jamDisabled, 1.5);
        if (e.type === 'swarm') {
          e.hp -= 10 * dt;
          if (e.hp <= 0) killEnemy(sim, e, 'ew');
        }
      }
    }
    if (f.timer <= 0) sim.ewFields.splice(i, 1);
  }
}

export function updateCyberOps(sim, dt) {
  for (let i = sim.cyberOps.length - 1; i >= 0; i--) {
    const op = sim.cyberOps[i];
    op.progress += dt / op.duration;
    if (op.progress < 1) continue;

    const cyber = cyberStats(sim.upgrades.cyber);
    const flipUnit = (e) => {
      e.hijacked = true;
      e.hijackTimer = cyber.hijackDuration;
      e.confidence = 1;
      e.jamDisabled = 99;
      e.ewSuppressed = 0;
      e.spoofTimer = 0;
      e.speed *= 1.32;
      sim.stats.cyberHijacks++;
      addFloater(sim, e.x, e.y - 14, 'IFF FLIPPED', 'hijacked');
    };

    const flippedList = [];
    for (const tid of op.targetIds) {
      const e = sim.enemies.find((en) => en.id === tid);
      if (e && !e.hijacked) {
        flipUnit(e);
        flippedList.push(e);
      }
    }

    // Worm Contagion: hops across nearby OPFOR mesh links!
    const hopRange = cyber.hopRange;
    let hopsLeft = cyber.hops;
    const frontier = [...flippedList];
    while (frontier.length > 0 && hopsLeft > 0) {
      const src = frontier.shift();
      const nextHost = sim.enemies
        .filter(
          (cand) =>
            !cand.hijacked &&
            isHijackable(cand.type, sim.upgrades.cyber) &&
            dist(src.x, src.y, cand.x, cand.y) <= hopRange
        )
        .sort((a, b) => dist(src.x, src.y, a.x, a.y) - dist(src.x, src.y, b.x, b.y))[0];

      if (nextHost) {
        flipUnit(nextHost);
        flippedList.push(nextHost);
        frontier.push(nextHost);
        sim.wormArcs.push({
          x1: src.x,
          y1: src.y,
          x2: nextHost.x,
          y2: nextHost.y,
          life: 1.15,
          maxLife: 1.15,
        });
        hopsLeft--;
      }
    }

    // GPS Spoof Beacon: pulls nearby un-hijacked LM/SWARM off Hub heading
    let spoofedCount = 0;
    for (const comp of flippedList) {
      for (const other of sim.enemies) {
        if (other.hijacked || other.spoofTimer > 0) continue;
        if ((other.type === 'lm' || other.type === 'swarm') && dist(comp.x, comp.y, other.x, other.y) <= 125) {
          other.spoofTimer = 4.6;
          // Veer away from hub along tangential/outward vector
          const away = Math.atan2(other.y - sim.hub.y, other.x - sim.hub.x);
          other.spoofAngle = away + (Math.random() < 0.5 ? 0.55 : -0.55);
          spoofedCount++;
        }
      }
    }

    // Zero-Day Lv.3+ Carrier Bay Disruption
    let carriersRooted = 0;
    for (const cid of op.carrierIds || []) {
      const c = sim.enemies.find((en) => en.id === cid && !en.hijacked);
      if (c) {
        c.podDisabledTimer = 10.5;
        c.hp -= 38;
        carriersRooted++;
        addFloater(sim, c.x, c.y - 20, 'POD BAY ROOTED', 'hijacked');
        // Force carrier to eject 2 compromised friendly drones!
        for (let k = 0; k < 2; k++) {
          const ang = Math.random() * Math.PI * 2;
          spawnEnemy(sim, 'swarm', ang, c.x + Math.cos(ang) * 30, c.y + Math.sin(ang) * 30, true);
        }
        if (c.hp <= 0) killEnemy(sim, c, 'cyber');
      }
    }

    // SIGINT REQ Extraction + Full OPFOR Telemetry Exfiltration
    const sigintReq = flippedList.length * 12 + carriersRooted * 35;
    if (sigintReq > 0) {
      sim.req += sigintReq;
      addFloater(sim, op.x, op.y - 28, `+${sigintReq} REQ SIGINT`, 'hijacked');
    }

    sim.exfilTimer = Math.max(sim.exfilTimer, cyber.exfilDuration);
    sim.impulses.push({ x: op.x, y: op.y, r: 12, maxR: op.r * 1.25, life: 0.65, maxLife: 0.65, kind: 'cyber' });
    log(sim, 
      'CYB',
      `WORM PROPAGATED: ${flippedList.length} FLIPPED${spoofedCount ? `, ${spoofedCount} GPS-SPOOFED` : ''}${carriersRooted ? `, ${carriersRooted} CARRIER ROOTED` : ''} (+${sigintReq} REQ)`
    );
    triggerAlert(sim, 
      'MESH COMPROMISE',
      `${flippedList.length} UNITS HIJACKED · ${spoofedCount} SPOOFED · +${sigintReq} REQ`,
      'cyber',
      3.4
    );
    sim.audio?.playCyberSuccess();
    sim.cyberOps.splice(i, 1);
  }
}

export function updateProjectiles(sim, dt) {
  for (let i = sim.projectiles.length - 1; i >= 0; i--) {
    const p = sim.projectiles[i];
    p.life -= dt;
    if (p.life <= 0) {
      sim.projectiles.splice(i, 1);
      continue;
    }

    let tgt = sim.enemies.find((e) => e.id === p.targetId && !e.hijacked);
    if (!tgt) {
      // Re-acquire closest nearby enemy within 95px
      tgt = sim.enemies
        .filter((e) => !e.hijacked && dist(p.x, p.y, e.x, e.y) <= 95)
        .sort((a, b) => dist(p.x, p.y, a.x, a.y) - dist(p.x, p.y, b.x, b.y))[0];
      if (tgt) p.targetId = tgt.id;
    }

    if (tgt) {
      const desired = Math.atan2(tgt.y - p.y, tgt.x - p.x);
      p.heading += angleDiff(p.heading, desired) * Math.min(1, dt * 11);
    }

    p.vx = Math.cos(p.heading) * p.speed;
    p.vy = Math.sin(p.heading) * p.speed;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.trail.push({ x: p.x, y: p.y });
    if (p.trail.length > 9) p.trail.shift();

    if (tgt && dist(p.x, p.y, tgt.x, tgt.y) <= tgt.radius + 9) {
      tgt.hp -= p.damage;
      sim.impulses.push({ x: tgt.x, y: tgt.y, r: 3, maxR: 16, life: 0.22, maxLife: 0.22, kind: 'lock' });
      if (tgt.hp <= 0) {
        killEnemy(sim, tgt, 'intercept');
      } else {
        addFloater(sim, tgt.x, tgt.y - 10, `-${p.damage}`, 'friendly');
      }
      sim.projectiles.splice(i, 1);
    }
  }
}

export function updateHubDEW(sim, dt) {
  if (sim.hub.dewCooldown > 0) {
    sim.hub.dewCooldown = Math.max(0, sim.hub.dewCooldown - dt);
    return;
  }
  const ciws = ciwsStats(sim.upgrades.dew);
  const hubRange = ciws.hubRange;
  const mirrorRange = ciws.mirrorRange;

  const candidates = [];
  for (const e of sim.enemies) {
    if (e.hijacked) continue;
    const path = findDewPath(sim, e, hubRange, mirrorRange);
    if (!path) continue;
    const prio =
      dist(e.x, e.y, sim.hub.x, sim.hub.y) -
      (e.type === 'missile' ? 240 : path.viaRelay ? -40 : 0);
    candidates.push({ enemy: e, path, prio });
  }
  candidates.sort((a, b) => a.prio - b.prio);

  if (candidates.length === 0) return;

  const { enemy: target, path } = candidates[0];
  const dmg = ciws.damage;
  fireLaserBeam(sim, path.points, false);
  if (path.viaRelay) {
    sim.impulses.push({
      x: path.viaRelay.x,
      y: path.viaRelay.y,
      r: 4,
      maxR: 22,
      life: 0.25,
      maxLife: 0.25,
      kind: 'mirror',
    });
  }
  target.hp -= dmg;
  sim.hub.dewCooldown = ciws.cooldown;
  if (target.hp <= 0) {
    killEnemy(sim, target, 'dew');
  } else {
    sim.audio?.playLaserSoft();
  }
}
