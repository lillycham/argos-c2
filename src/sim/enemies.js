// ARGOS // OS — Hostile and hijacked track behaviour

import { ENEMY_CLASSES } from '../config.js';
import { clamp, dist, angleDiff, recordTrail } from './util.js';
import { emit } from './events.js';
import { spawnEnemy, killEnemy } from './spawn.js';

export function updateEnemies(sim, dt) {
  const activeJammers = sim.enemies.filter(
    (e) => !e.hijacked && e.type === 'jammer' && e.jamDisabled <= 0
  );
  const activeSpectres = sim.drones.filter((d) => d.airframe === 'spectre');

  // Snapshot iteration so multi-kills (e.g. hijacked ram killing prey + self) or pod spawns can never skip or go out of bounds
  for (const e of [...sim.enemies]) {
    if (!sim.enemies.includes(e)) continue;
    if (e.ewSuppressed > 0) e.ewSuppressed = Math.max(0, e.ewSuppressed - dt);
    if (e.jamDisabled > 0) e.jamDisabled = Math.max(0, e.jamDisabled - dt);
    if (e.spoofTimer > 0) e.spoofTimer = Math.max(0, e.spoofTimer - dt);
    if (e.podDisabledTimer > 0) e.podDisabledTimer = Math.max(0, e.podDisabledTimer - dt);

    // ---- HIJACKED DRONE (HUNTS OPFOR) ----
    if (e.hijacked) {
      e.hijackTimer -= dt;
      if (e.hijackTimer <= 0) {
        killEnemy(sim, e, 'cyber');
        continue;
      }
      let prey = null;
      let bestD = Infinity;
      for (const other of sim.enemies) {
        if (other.hijacked || other === e) continue;
        const d = dist(e.x, e.y, other.x, other.y);
        if (d < bestD) {
          bestD = d;
          prey = other;
        }
      }
      if (prey) {
        const desired = Math.atan2(prey.y - e.y, prey.x - e.x);
        e.heading += angleDiff(e.heading, desired) * Math.min(1, dt * 6.5);
        e.vx = Math.cos(e.heading) * e.speed;
        e.vy = Math.sin(e.heading) * e.speed;
        e.x += e.vx * dt;
        e.y += e.vy * dt;
        if (bestD < e.radius + prey.radius + 9) {
          const ramDmg = e.type === 'jammer' ? 62 : e.type === 'lm' ? 40 : 24;
          prey.hp -= ramDmg;
          emit(sim, 'rogue-hit', { prey, damage: ramDmg });
          if (prey.hp <= 0) killEnemy(sim, prey, 'cyber');
          killEnemy(sim, e, 'cyber');
          continue;
        }
      } else {
        e.heading += dt * 1.4;
        e.vx = Math.cos(e.heading) * e.speed * 0.7;
        e.vy = Math.sin(e.heading) * e.speed * 0.7;
        e.x += e.vx * dt;
        e.y += e.vy * dt;
      }
      recordTrail(e, dt, 18);
      continue;
    }

    // ---- NORMAL HOSTILE ----
    let targetObj = sim.hub;
    if (e.objectiveKind === 'relay') {
      const found = sim.relays.find((r) => r.id === e.objectiveId);
      if (found) targetObj = found;
      else if (e.type === 'sead' && sim.relays.length > 0) {
        // SEAD-R dynamically re-locks onto the next highest-value relay
        const relayValue = (r) =>
          (r.retrofits.mirror ? 3 : 0) + (r.retrofits.farp ? 2.5 : 0) + (r.retrofits.eccm ? 1 : 0);
        const nextRelay = [...sim.relays].sort(
          (a, b) => relayValue(b) - relayValue(a) || dist(e.x, e.y, a.x, a.y) - dist(e.x, e.y, b.x, b.y)
        )[0];
        targetObj = nextRelay;
        e.objectiveId = nextRelay.id;
      } else {
        e.objectiveKind = 'hub';
        e.objectiveId = sim.hub.id;
      }
    }

    const dToObj = dist(e.x, e.y, targetObj.x, targetObj.y);
    let desiredAngle = Math.atan2(targetObj.y - e.y, targetObj.x - e.x);
    let curSpeed = e.speed * (e.ewSuppressed > 0 ? 0.44 : 1.0);

    if (e.spoofTimer > 0) {
      // GPS-spoofed units veer away from Hub into confused drift!
      desiredAngle = e.spoofAngle + Math.sin(sim.simTime * 3 + e.wobblePhase) * 0.45;
      curSpeed *= 0.85;
    } else if (e.type === 'carrier') {
      const standoff = 320;
      const radialErr = clamp((dToObj - standoff) / 90, -1, 1);
      const tangent = desiredAngle + (Math.PI / 2) * e.orbitDir;
      desiredAngle = Math.atan2(
        Math.sin(tangent) + Math.sin(desiredAngle) * radialErr * 0.9,
        Math.cos(tangent) + Math.cos(desiredAngle) * radialErr * 0.9
      );
      if (e.podDisabledTimer <= 0) {
        e.spawnPodTimer -= dt * (e.ewSuppressed > 0 ? 0.35 : 1.0);
        if (e.spawnPodTimer <= 0 && sim.enemies.length < 48) {
          e.spawnPodTimer = 6.2;
          for (let p = 0; p < 3; p++) {
            const podAng = e.heading + (p - 1) * 0.6;
            spawnEnemy(sim, 'swarm', podAng, e.x + Math.cos(podAng) * 14, e.y + Math.sin(podAng) * 14);
          }
          emit(sim, 'pod-launch', { carrier: e });
        }
      }
    } else if (e.type === 'jammer') {
      const standoff = 225;
      if (dToObj < standoff + 35) {
        const radialErr = clamp((dToObj - standoff) / 70, -1, 1);
        const tangent = desiredAngle + (Math.PI / 2) * e.orbitDir;
        desiredAngle = Math.atan2(
          Math.sin(tangent) + Math.sin(desiredAngle) * radialErr,
          Math.cos(tangent) + Math.cos(desiredAngle) * radialErr
        );
      }
    } else if (e.type === 'swarm') {
      let sepX = 0;
      let sepY = 0;
      for (const other of sim.enemies) {
        if (other === e || other.hijacked || other.type !== 'swarm') continue;
        const d = dist(e.x, e.y, other.x, other.y);
        if (d > 0 && d < 26) {
          sepX += ((e.x - other.x) / d) * (26 - d) * 0.09;
          sepY += ((e.y - other.y) / d) * (26 - d) * 0.09;
        }
      }
      const weave = Math.sin(sim.simTime * 4.5 + e.wobblePhase) * 0.34;
      const aimX = Math.cos(desiredAngle + weave) + sepX;
      const aimY = Math.sin(desiredAngle + weave) + sepY;
      desiredAngle = Math.atan2(aimY, aimX);
    }

    if (e.ewSuppressed > 0) {
      desiredAngle += Math.sin(sim.simTime * 15 + e.wobblePhase) * 0.72;
    }

    // Canyon funnel steering: low-altitude aircraft follow carved gorges around mesa walls
    const isLowAlt = ENEMY_CLASSES[e.type]?.altitude === 'low';
    if (isLowAlt && sim.terrain.isCanyon && e.spoofTimer <= 0) {
      const avoid = sim.terrain.wallAvoidance(e.x, e.y);
      if (avoid) {
        desiredAngle = Math.atan2(Math.sin(desiredAngle) + avoid.y, Math.cos(desiredAngle) + avoid.x);
      }
    }

    const turnRate = e.type === 'missile' ? 2.8 : e.type === 'swarm' ? 5.6 : e.type === 'sead' ? 4.4 : 3.2;
    e.heading += angleDiff(e.heading, desiredAngle) * Math.min(1, dt * turnRate);
    e.vx = Math.cos(e.heading) * curSpeed;
    e.vy = Math.sin(e.heading) * curSpeed;
    e.x += e.vx * dt;
    e.y += e.vy * dt;

    // Sensor Fusion + Terrain Radar LOS: mesas shadow low-altitude tracks from valley sensors;
    // ridge-top relays & high-flying V-03 SPECTRE drones see straight over the mesas.
    const tgtElevBonus = isLowAlt ? 0.08 : 0.72;
    const canSeeFrom = (sx, sy, sElevBonus) =>
      sim.terrain.hasLineOfSight(sx, sy, sElevBonus, e.x, e.y, tgtElevBonus);

    const inEccmSensor =
      sim.relays.some(
        (r) => r.retrofits.eccm && dist(e.x, e.y, r.x, r.y) <= r.sensorRadius && canSeeFrom(r.x, r.y, 0.14)
      ) ||
      activeSpectres.some((sp) => dist(e.x, e.y, sp.x, sp.y) <= sp.sensorRadius);

    const inFriendlySensor =
      sim.exfilTimer > 0 ||
      inEccmSensor ||
      (dist(e.x, e.y, sim.hub.x, sim.hub.y) <= sim.hub.sensorRadius && canSeeFrom(sim.hub.x, sim.hub.y, 0.14)) ||
      sim.relays.some((r) => dist(e.x, e.y, r.x, r.y) <= r.sensorRadius && canSeeFrom(r.x, r.y, 0.14)) ||
      sim.drones.some((d) => d.state !== 'REARM' && dist(e.x, e.y, d.x, d.y) <= d.sensorRadius);

    const inHostileJam =
      sim.exfilTimer <= 0 &&
      !inEccmSensor &&
      e.ewSuppressed <= 0 &&
      activeJammers.some((j) => {
        const effR = activeSpectres.some((sp) => dist(sp.x, sp.y, j.x, j.y) <= 185)
          ? j.jamRadius * 0.65
          : j.jamRadius;
        return j !== e && dist(e.x, e.y, j.x, j.y) <= effR;
      });

    const targetConf = inHostileJam ? 0.34 : inFriendlySensor ? 1.0 : 0.36;
    e.confidence += (targetConf - e.confidence) * Math.min(1, dt * 4.2);

    if (e.confidence >= 0.55) {
      e.lastKnownX = e.x;
      e.lastKnownY = e.y;
      e.lastKnownVx = e.vx;
      e.lastKnownVy = e.vy;
      e.staleTimer = 0;
    } else {
      e.staleTimer += dt;
      if (e.staleTimer >= 0.95) {
        e.staleTimer = 0;
        const jitter = inHostileJam ? 28 : 16;
        e.lastKnownX = e.x + (sim.rng.next() - 0.5) * jitter;
        e.lastKnownY = e.y + (sim.rng.next() - 0.5) * jitter;
        e.lastKnownVx = e.vx;
        e.lastKnownVy = e.vy;
      }
    }

    recordTrail(e, dt, e.type === 'missile' ? 28 : 16);

    // Impact check against objective
    const impactDist = targetObj.kind === 'hub' ? 26 : 18;
    if (dToObj <= impactDist && e.type !== 'carrier' && e.type !== 'jammer') {
      targetObj.hp = Math.max(0, targetObj.hp - e.damage);
      sim.stats.hostileBreaches++;
      sim.stats.damageTaken += e.damage;
      const destroyed = targetObj.kind === 'relay' && targetObj.hp <= 0;
      emit(sim, 'impact', { enemy: e, target: targetObj, destroyed });

      if (destroyed) {
        sim.relays = sim.relays.filter((r) => r.id !== targetObj.id);
      } else if (targetObj.kind === 'hub') {
        if (sim.hub.hp <= 0 && sim.mode === 'playing') {
          sim.mode = 'defeat';
          emit(sim, 'defeat');
        } else if (sim.hub.hp <= 35) {
          emit(sim, 'hull-critical', { hp: sim.hub.hp });
        }
      }
      const eIdx = sim.enemies.indexOf(e);
      if (eIdx !== -1) sim.enemies.splice(eIdx, 1);
    }
  }
}
