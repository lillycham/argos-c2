// ARGOS // OS — EW fields, cyber worms, missiles and hub CIWS

import { ciwsStats, counterBatteryMult, cyberStats, isHijackable } from '../rules.js';
import { dist, angleDiff } from './util.js';
import { findDewPath } from './queries.js';
import { emit } from './events.js';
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

    const cyber = cyberStats(sim.upgrades.cyber, sim.doctrines);
    const flipUnit = (e) => {
      e.hijacked = true;
      e.hijackTimer = cyber.hijackDuration;
      e.confidence = 1;
      e.jamDisabled = 99;
      e.ewSuppressed = 0;
      e.spoofTimer = 0;
      e.speed *= 1.32;
      sim.stats.cyberHijacks++;
      emit(sim, 'iff-flipped', { enemy: e });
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
        emit(sim, 'worm-hop', { from: src, to: nextHost });
        hopsLeft--;
      }
    }

    // GPS Spoof Beacon: pulls nearby un-hijacked LM/SWARM (and STRIKE-M with Deep Spoof) off Hub heading
    let spoofedCount = 0;
    for (const comp of flippedList) {
      for (const other of sim.enemies) {
        if (other.hijacked || other.spoofTimer > 0) continue;
        const spoofable =
          other.type === 'lm' ||
          other.type === 'swarm' ||
          other.type === 'sead' ||
          (cyber.spoofsMissiles && other.type === 'missile');
        if (spoofable && dist(comp.x, comp.y, other.x, other.y) <= 135) {
          other.spoofTimer = cyber.spoofDuration;
          const away = Math.atan2(other.y - sim.hub.y, other.x - sim.hub.x);
          other.spoofAngle = away + (sim.rng.next() < 0.5 ? 0.55 : -0.55);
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
        emit(sim, 'carrier-rooted', { carrier: c });
        // Force carrier to eject 2 compromised friendly drones!
        for (let k = 0; k < 2; k++) {
          const ang = sim.rng.next() * Math.PI * 2;
          spawnEnemy(sim, 'swarm', ang, c.x + Math.cos(ang) * 30, c.y + Math.sin(ang) * 30, true);
        }
        if (c.hp <= 0) killEnemy(sim, c, 'cyber');
      }
    }

    // SIGINT REQ Extraction + Full OPFOR Telemetry Exfiltration
    const sigintReq = flippedList.length * 12 + carriersRooted * 35;
    if (sigintReq > 0) sim.req += sigintReq;

    sim.exfilTimer = Math.max(sim.exfilTimer, cyber.exfilDuration);
    emit(sim, 'worm-complete', {
      op,
      flipped: flippedList.length,
      spoofed: spoofedCount,
      rooted: carriersRooted,
      sigint: sigintReq,
    });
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
      const hitDmg = Math.round(p.damage * counterBatteryMult(tgt.type, sim.doctrines));
      tgt.hp -= hitDmg;
      emit(sim, 'strike', { target: tgt, damage: hitDmg, weapon: 'missile', lethal: tgt.hp <= 0 });
      if (tgt.hp <= 0) killEnemy(sim, tgt, 'intercept');
      sim.projectiles.splice(i, 1);
    }
  }
}

export function updateHubDEW(sim, dt) {
  if (sim.hub.dewCooldown > 0) {
    sim.hub.dewCooldown = Math.max(0, sim.hub.dewCooldown - dt);
    return;
  }
  const ciws = ciwsStats(sim.upgrades.dew, sim.doctrines);
  const hubRange = ciws.hubRange;
  const mirrorRange = ciws.mirrorRange;

  const candidates = [];
  for (const e of sim.enemies) {
    if (e.hijacked) continue;
    const path = findDewPath(sim, e, hubRange, mirrorRange);
    if (!path) continue;
    const prio =
      dist(e.x, e.y, sim.hub.x, sim.hub.y) -
      (e.type === 'missile' ? 240 : e.type === 'sead' ? 140 : path.viaRelay ? -40 : 0);
    candidates.push({ enemy: e, path, prio });
  }
  candidates.sort((a, b) => a.prio - b.prio);

  if (candidates.length === 0) return;

  const { enemy: target, path } = candidates[0];
  const dmg = Math.round(ciws.damage * counterBatteryMult(target.type, sim.doctrines));
  emit(sim, 'dew-beam', { points: path.points, heavy: false, viaRelay: path.viaRelay, lethal: target.hp - dmg <= 0 });
  target.hp -= dmg;
  sim.hub.dewCooldown = ciws.cooldown;
  if (target.hp <= 0) killEnemy(sim, target, 'dew');

  // Split-Aperture Optics doctrine: mirror bounce splits to hit a second nearby target
  if (ciws.splitOptics && path.viaRelay) {
    const relay = path.viaRelay;
    const secondary = sim.enemies
      .filter((e) => !e.hijacked && e !== target && dist(e.x, e.y, relay.x, relay.y) <= ciws.splitRange)
      .sort((a, b) => dist(a.x, a.y, relay.x, relay.y) - dist(b.x, b.y, relay.x, relay.y))[0];
    if (secondary) {
      const splitDmg = Math.round(ciws.damage * 0.75 * counterBatteryMult(secondary.type, sim.doctrines));
      const pts = [
        { x: sim.hub.x, y: sim.hub.y },
        { x: relay.x, y: relay.y },
        { x: secondary.x, y: secondary.y },
      ];
      emit(sim, 'dew-beam', { points: pts, heavy: false, viaRelay: relay, lethal: secondary.hp - splitDmg <= 0 });
      secondary.hp -= splitDmg;
      if (secondary.hp <= 0) killEnemy(sim, secondary, 'dew');
    }
  }
}
