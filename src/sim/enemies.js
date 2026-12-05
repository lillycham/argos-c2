// ARGOS // OS — Hostile and hijacked track behaviour

import { clamp, dist, angleDiff } from './util.js';
import { log, triggerAlert, addFloater } from './effects.js';
import { spawnEnemy, killEnemy, recordTrail } from './spawn.js';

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
          addFloater(sim, prey.x, prey.y - 12, `ROGUE HIT -${ramDmg}`, 'hijacked');
          sim.impulses.push({ x: prey.x, y: prey.y, r: 4, maxR: 26, life: 0.35, maxLife: 0.35, kind: 'cyber' });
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
      recordTrail(sim, e, dt, 18);
      continue;
    }

    // ---- NORMAL HOSTILE ----
    let targetObj = sim.hub;
    if (e.objectiveKind === 'relay') {
      const found = sim.relays.find((r) => r.id === e.objectiveId);
      if (found) targetObj = found;
      else {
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
          addFloater(sim, e.x, e.y - 18, 'SWARM POD LAUNCHED', 'hostile');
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

    const turnRate = e.type === 'missile' ? 2.4 : e.type === 'swarm' ? 5.6 : 3.2;
    e.heading += angleDiff(e.heading, desiredAngle) * Math.min(1, dt * turnRate);
    e.vx = Math.cos(e.heading) * curSpeed;
    e.vy = Math.sin(e.heading) * curSpeed;
    e.x += e.vx * dt;
    e.y += e.vy * dt;

    // Sensor Fusion: ECCM relays & Spectre ISR drones resist hostile jamming!
    const inEccmSensor =
      sim.relays.some((r) => r.retrofits.eccm && dist(e.x, e.y, r.x, r.y) <= r.sensorRadius) ||
      activeSpectres.some((sp) => dist(e.x, e.y, sp.x, sp.y) <= sp.sensorRadius);

    const inFriendlySensor =
      sim.exfilTimer > 0 ||
      inEccmSensor ||
      dist(e.x, e.y, sim.hub.x, sim.hub.y) <= sim.hub.sensorRadius ||
      sim.relays.some((r) => dist(e.x, e.y, r.x, r.y) <= r.sensorRadius) ||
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
        e.lastKnownX = e.x + (Math.random() - 0.5) * jitter;
        e.lastKnownY = e.y + (Math.random() - 0.5) * jitter;
        e.lastKnownVx = e.vx;
        e.lastKnownVy = e.vy;
      }
    }

    recordTrail(sim, e, dt, e.type === 'missile' ? 28 : 16);

    // Impact check against objective
    const impactDist = targetObj.kind === 'hub' ? 26 : 18;
    if (dToObj <= impactDist && e.type !== 'carrier' && e.type !== 'jammer') {
      targetObj.hp = Math.max(0, targetObj.hp - e.damage);
      sim.stats.hostileBreaches++;
      sim.stats.damageTaken += e.damage;
      sim.screenShake = Math.max(sim.screenShake, e.type === 'missile' ? 10 : 5);
      sim.impulses.push({ x: targetObj.x, y: targetObj.y, r: 8, maxR: 52, life: 0.55, maxLife: 0.55, kind: 'breach' });
      addFloater(sim, targetObj.x, targetObj.y - 20, `IMPACT -${e.damage}`, 'hostile');
      sim.audio?.playBreach();

      if (targetObj.kind === 'relay') {
        if (targetObj.hp <= 0) {
          sim.relays = sim.relays.filter((r) => r.id !== targetObj.id);
          log(sim, 'WARN', `${targetObj.id} DESTROYED — SENSOR MESH DEGRADED`);
          triggerAlert(sim, 'NODE LOST', `${targetObj.id} OFFLINE — RADAR BLIND SPOT CREATED`, 'danger', 3.4);
        } else {
          log(sim, 'WARN', `${targetObj.id} HIT BY ${e.id} (-${e.damage} HP)`);
        }
      } else {
        log(sim, 'WARN', `PERIMETER BREACH: ${e.id} [${e.code}] IMPACTED HUB (-${e.damage}%)`);
        if (sim.hub.hp <= 0 && sim.mode === 'playing') {
          sim.mode = 'defeat';
          log(sim, 'WARN', 'COMMAND HUB INTEGRITY CRITICAL — C2 LINK SEVERED');
        } else if (sim.hub.hp <= 35) {
          triggerAlert(sim, 'HULL CRITICAL', `COMMAND HUB INTEGRITY AT ${Math.round(sim.hub.hp)}%`, 'danger', 3.5);
        }
      }
      const eIdx = sim.enemies.indexOf(e);
      if (eIdx !== -1) sim.enemies.splice(eIdx, 1);
    }
  }
}
