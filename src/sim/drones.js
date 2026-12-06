// ARGOS // OS — Friendly airframe autonomy

import { WORLD, AIRFRAME_CLASSES } from '../config.js';
import { counterBatteryMult, swarmStats } from '../rules.js';
import { clamp, dist, angleDiff, recordTrail } from './util.js';
import { getFlight, getEntityById, getNearestRearmNode } from './queries.js';
import { emit } from './events.js';
import { killEnemy } from './spawn.js';

export function updateDrones(sim, dt) {
  const swarm = swarmStats(sim.upgrades.ai, sim.doctrines);
  const { speedScale, turnGain, rearmDuration, padFuelRegen } = swarm;

  const assignmentLoad = new Map();
  for (const d of sim.drones) {
    if (d.targetId) {
      assignmentLoad.set(d.targetId, (assignmentLoad.get(d.targetId) || 0) + 1);
    }
  }

  const activeJammers = sim.enemies.filter(
    (e) => !e.hijacked && e.type === 'jammer' && e.jamDisabled <= 0
  );
  const activeSpectres = sim.drones.filter((d) => d.airframe === 'spectre');

  for (const d of sim.drones) {
    if (d.fireCooldown > 0) d.fireCooldown = Math.max(0, d.fireCooldown - dt);

    const af = AIRFRAME_CLASSES[d.airframe] || AIRFRAME_CLASSES.anvil;
    const flight = getFlight(sim, d.flightId);

    // Mesh & Spectre ISR buff
    const inRelayOrHub =
      dist(d.x, d.y, sim.hub.x, sim.hub.y) <= sim.hub.sensorRadius ||
      sim.relays.some((r) => dist(d.x, d.y, r.x, r.y) <= r.sensorRadius);
    const inSpectreBuff = activeSpectres.some((sp) => sp !== d && dist(d.x, d.y, sp.x, sp.y) <= sp.sensorRadius);
    d.inMeshBuff = inRelayOrHub || inSpectreBuff;

    const jammed =
      !inSpectreBuff &&
      activeJammers.some((j) => dist(d.x, d.y, j.x, j.y) <= j.jamRadius);

    const speedMult = (d.inMeshBuff ? 1.18 : 1.0) * (jammed ? 0.8 : 1.0);
    const maxSpeed = af.speed * speedScale * speedMult;

    // ---- V-03 SPECTRE (PERSISTENT HALE ISR ORBIT) ----
    if (d.airframe === 'spectre') {
      d.state = 'ISR';
      d.pipX = null;
      d.pipY = null;
      d.orbitAngle = (d.orbitAngle + dt * 0.62) % (Math.PI * 2);
      const goalX = flight.x + Math.cos(d.orbitAngle) * 72;
      const goalY = flight.y + Math.sin(d.orbitAngle) * 72;
      const desired = Math.atan2(goalY - d.y, goalX - d.x);
      d.heading += angleDiff(d.heading, desired) * Math.min(1, dt * 3.4);
      d.vx = Math.cos(d.heading) * maxSpeed;
      d.vy = Math.sin(d.heading) * maxSpeed;
      d.x = clamp(d.x + d.vx * dt, 24, WORLD.width - 24);
      d.y = clamp(d.y + d.vy * dt, 24, WORLD.height - 24);
      recordTrail(d, dt, 18);
      continue;
    }

    // ---- REARMING AT HUB OR FARP ----
    if (d.state === 'REARM') {
      const pad = getEntityById(sim, d.rtbNodeId) || sim.hub;
      d.rearmTimer -= dt;
      d.x = pad.x;
      d.y = pad.y;
      d.vx = 0;
      d.vy = 0;
      d.pipX = null;
      d.pipY = null;
      if (d.rearmTimer <= 0) {
        d.ammo = d.maxAmmo;
        d.fuel = d.maxFuel;
        d.state = 'CAP';
        d.rtbNodeId = null;
        const launchAng = Math.atan2(flight.y - pad.y, flight.x - pad.x) + (sim.rng.next() - 0.5) * 0.4;
        d.heading = launchAng;
        d.vx = Math.cos(launchAng) * maxSpeed * 0.85;
        d.vy = Math.sin(launchAng) * maxSpeed * 0.85;
      }
      continue;
    }

    // ---- CHECK RTB ----
    if ((d.ammo <= 0 || d.fuel <= 12) && d.state !== 'RTB') {
      d.state = 'RTB';
      d.targetId = null;
      d.priorityTargetId = null;
      d.pipX = null;
      d.pipY = null;
      const pad = getNearestRearmNode(sim, d.x, d.y);
      d.rtbNodeId = pad.id;
    }

    // ---- RTB FLIGHT (TO HUB OR NEAREST FARP RELAY) ----
    if (d.state === 'RTB') {
      let pad = getEntityById(sim, d.rtbNodeId);
      if (!pad || (pad.kind === 'relay' && !pad.retrofits.farp)) {
        pad = getNearestRearmNode(sim, d.x, d.y);
        d.rtbNodeId = pad.id;
      }
      const toPad = Math.atan2(pad.y - d.y, pad.x - d.x);
      d.heading += angleDiff(d.heading, toPad) * Math.min(1, dt * turnGain * 1.2);
      d.vx = Math.cos(d.heading) * maxSpeed * 1.15;
      d.vy = Math.sin(d.heading) * maxSpeed * 1.15;
      d.x = clamp(d.x + d.vx * dt, 18, WORLD.width - 18);
      d.y = clamp(d.y + d.vy * dt, 18, WORLD.height - 18);
      recordTrail(d, dt, 14);
      if (dist(d.x, d.y, pad.x, pad.y) < 20) {
        d.state = 'REARM';
        d.rearmTimer = pad.kind === 'relay' ? rearmDuration * 0.85 : rearmDuration;
        d.trail = [];
      }
      continue;
    }

    // ---- TARGET SELECTION (FLIGHT-SCOPED + ROE + AIRFRAME AFFINITY) ----
    let target = null;
    if (d.priorityTargetId) {
      const p = sim.enemies.find((e) => e.id === d.priorityTargetId && !e.hijacked);
      if (p) target = p;
      else d.priorityTargetId = null;
    }

    if (!target && d.targetId) {
      const cur = sim.enemies.find((e) => e.id === d.targetId && !e.hijacked);
      // Drop target if holding SECTOR and target wandered far away
      const stillInSector =
        cur &&
        (flight.roe !== 'SECTOR' ||
          dist(cur.x, cur.y, flight.x, flight.y) <= flight.radius + 95 ||
          dist(cur.x, cur.y, sim.hub.x, sim.hub.y) <= 210);
      if (stillInSector) target = cur;
      else d.targetId = null;
    }

    if (!target && sim.mode === 'playing') {
      let bestScore = -Infinity;
      let bestCandidate = null;
      for (const e of sim.enemies) {
        if (e.hijacked) continue;
        const dAnchor = dist(e.x, e.y, flight.x, flight.y);
        const dHub = dist(e.x, e.y, sim.hub.x, sim.hub.y);
        const dDrone = dist(d.x, d.y, e.x, e.y);

        // SECTOR ROE strictly protects its assigned corridor (plus close Hub emergencies)
        if (flight.roe === 'SECTOR' && dAnchor > flight.radius + 55 && dHub > 205) {
          continue;
        }

        const load = assignmentLoad.get(e.id) || 0;
        const maxDesiredLoad = e.type === 'carrier' ? 4 : e.type === 'jammer' || e.type === 'missile' ? 2 : 1;
        const confBonus = e.confidence > 0.55 ? 85 : dHub < 300 ? 30 : -95;

        // Airframe-specific tactical preferences
        let afBonus = 0;
        if (d.airframe === 'hornet' && e.type === 'swarm') afBonus = 165;
        else if (d.airframe === 'anvil' && e.type === 'missile') afBonus = 140;
        else if (d.airframe === 'vanguard' && (e.type === 'carrier' || e.type === 'lm' || e.type === 'jammer')) afBonus = 90;

        // ROE preference
        let roeBonus = 0;
        if (flight.roe === 'MISSILE') {
          if (e.type === 'missile') roeBonus = 340;
          else if (e.type === 'carrier' || e.type === 'jammer' || e.type === 'sead') roeBonus = 190;
          else if (dAnchor > flight.radius + 40 && dHub > 220) roeBonus = -180;
        } else if (flight.roe === 'ROAM') {
          roeBonus = dAnchor <= flight.radius ? 110 : 0;
        } else {
          // SECTOR
          roeBonus = dAnchor <= flight.radius ? 160 : 40;
        }

        const typeUrgency =
          e.type === 'missile' ? 250 : e.type === 'sead' ? 165 : e.type === 'jammer' ? 125 : e.type === 'carrier' ? 115 : 65;
        const overStackPenalty = load >= maxDesiredLoad ? (load - maxDesiredLoad + 1) * 185 : 0;

        const score =
          typeUrgency + afBonus + roeBonus + confBonus - dDrone * 0.42 - dHub * 0.34 - overStackPenalty;
        if (score > bestScore) {
          bestScore = score;
          bestCandidate = e;
        }
      }

      if (bestCandidate && bestScore > -190) {
        target = bestCandidate;
        d.targetId = bestCandidate.id;
        assignmentLoad.set(bestCandidate.id, (assignmentLoad.get(bestCandidate.id) || 0) + 1);
        d.state = 'ENG';
      }
    }

    // ---- ENGAGEMENT BY AIRFRAME DOCTRINE ----
    if (target) {
      d.state = 'ENG';
      d.fuel = Math.max(0, d.fuel - dt * af.fuelDrain);

      const tx = target.confidence > 0.5 ? target.x : target.lastKnownX;
      const ty = target.confidence > 0.5 ? target.y : target.lastKnownY;
      const tvx = target.confidence > 0.5 ? target.vx : target.lastKnownVx;
      const tvy = target.confidence > 0.5 ? target.vy : target.lastKnownVy;
      const range = dist(d.x, d.y, tx, ty);

      // ---- V-04 VANGUARD STANDOFF ARSENAL ----
      if (d.airframe === 'vanguard') {
        const standoff = af.standoffRange;
        d.pipX = tx;
        d.pipY = ty;

        const toTgt = Math.atan2(ty - d.y, tx - d.x);
        let desiredHeading = toTgt;
        if (range < standoff * 0.72) {
          // Orbit smoothly at standoff distance instead of diving into flak/swarms
          desiredHeading = toTgt + Math.PI * 0.55;
        }
        d.heading += angleDiff(d.heading, desiredHeading) * Math.min(1, dt * 3.6);
        d.vx = Math.cos(d.heading) * maxSpeed;
        d.vy = Math.sin(d.heading) * maxSpeed;
        d.x += d.vx * dt;
        d.y += d.vy * dt;

        if (range <= standoff + 22 && d.fireCooldown <= 0 && d.ammo > 0) {
          d.ammo--;
          d.fireCooldown = swarm.vanguardFireInterval;
          const dmg = swarm.vanguardDamage;
          sim.projectiles.push({
            x: d.x,
            y: d.y,
            vx: Math.cos(toTgt) * 285,
            vy: Math.sin(toTgt) * 285,
            heading: toTgt,
            speed: 315,
            targetId: target.id,
            damage: dmg,
            life: 2.2,
            trail: [{ x: d.x, y: d.y }],
          });
          emit(sim, 'missile-launched', { drone: d });
        }
      } else {
        // ---- V-01 ANVIL (KINETIC) & V-02 HORNET (PROXIMITY AIRBURST FLAK) ----
        const rx = tx - d.x;
        const ry = ty - d.y;
        const closingTime = clamp(range / Math.max(60, maxSpeed * 1.05), 0.05, 2.2);
        const leadFactor = swarm.leadFactor;
        const pipX = tx + tvx * closingTime * leadFactor;
        const pipY = ty + tvy * closingTime * leadFactor;
        d.pipX = pipX;
        d.pipY = pipY;

        const rvx = tvx - d.vx;
        const rvy = tvy - d.vy;
        const losRate = range > 1 ? (rx * rvy - ry * rvx) / (range * range) : 0;
        const aimAngle = Math.atan2(pipY - d.y, pipX - d.x);
        const navN = swarm.navN;
        const desiredHeading = aimAngle + clamp(losRate * navN * 0.18, -0.55, 0.55);

        d.heading += angleDiff(d.heading, desiredHeading) * Math.min(1, dt * turnGain);
        d.vx = Math.cos(d.heading) * maxSpeed;
        d.vy = Math.sin(d.heading) * maxSpeed;
        d.x += d.vx * dt;
        d.y += d.vy * dt;

        const triggerDist = d.airframe === 'hornet' ? target.radius + 25 : target.radius + 17;
        if (dist(d.x, d.y, target.x, target.y) <= triggerDist && d.fireCooldown <= 0) {
          d.ammo--;
          d.fireCooldown = 0.52;

          if (d.airframe === 'hornet') {
            // Proximity Airburst Flak AoE!
            const blastR = swarm.hornetBlastRadius;
            const blastDmg = swarm.hornetDamage;
            let hitCount = 0;
            for (const en of [...sim.enemies]) {
              if (!sim.enemies.includes(en) || en.hijacked) continue;
              if (dist(en.x, en.y, target.x, target.y) <= blastR) {
                hitCount++;
                en.hp -= Math.round(blastDmg * counterBatteryMult(en.type, sim.doctrines));
                if (en.hp <= 0) {
                  killEnemy(sim, en, 'flak');
                }
              }
            }
            emit(sim, 'flak-burst', { x: target.x, y: target.y, radius: blastR, hits: hitCount });
            if (!sim.enemies.includes(target)) {
              d.targetId = null;
              d.priorityTargetId = null;
              d.pipX = null;
              d.pipY = null;
            }
          } else {
            // V-01 Anvil Kinetic Strike (+35% vs STRIKE-M, +40% Counter-Battery, optional Airburst Retrofit)
            const rawDmg = swarm.anvilDamage;
            const baseStrike = target.type === 'missile' ? rawDmg * af.missileMult : rawDmg;
            const strikeDmg = Math.round(baseStrike * counterBatteryMult(target.type, sim.doctrines));
            target.hp -= strikeDmg;
            emit(sim, 'strike', { target, damage: strikeDmg, weapon: 'kinetic', lethal: target.hp <= 0 });
            if (target.hp <= 0) {
              const kx = target.x;
              const ky = target.y;
              killEnemy(sim, target, 'intercept');
              if (swarm.anvilSplashRadius > 0) {
                let sHits = 0;
                for (const en of [...sim.enemies]) {
                  if (!sim.enemies.includes(en) || en.hijacked) continue;
                  if (dist(en.x, en.y, kx, ky) <= swarm.anvilSplashRadius) {
                    sHits++;
                    en.hp -= Math.round(swarm.anvilSplashDamage * counterBatteryMult(en.type, sim.doctrines));
                    if (en.hp <= 0) killEnemy(sim, en, 'flak');
                  }
                }
                emit(sim, 'flak-burst', { x: kx, y: ky, radius: swarm.anvilSplashRadius, hits: sHits });
              }
              d.targetId = null;
              d.priorityTargetId = null;
              d.pipX = null;
              d.pipY = null;
            }
          }
        }
      }
    } else {
      // ---- CAP ORBIT AROUND PERSISTENT FLIGHT ANCHOR ----
      d.pipX = null;
      d.pipY = null;
      d.state = 'CAP';
      const orbitR = Math.min(flight.radius * 0.46, d.orbitR);

      d.orbitAngle = (d.orbitAngle + dt * (0.95 + (d.orbitR % 3) * 0.1)) % (Math.PI * 2);
      const goalX = flight.x + Math.cos(d.orbitAngle) * orbitR;
      const goalY = flight.y + Math.sin(d.orbitAngle) * orbitR;

      let sepX = 0;
      let sepY = 0;
      for (const other of sim.drones) {
        if (other === d || other.state === 'REARM') continue;
        const dd = dist(d.x, d.y, other.x, other.y);
        if (dd > 0 && dd < 34) {
          sepX += ((d.x - other.x) / dd) * (34 - dd) * 0.14;
          sepY += ((d.y - other.y) / dd) * (34 - dd) * 0.14;
        }
      }

      const desired = Math.atan2(goalY - d.y + sepY * 14, goalX - d.x + sepX * 14);
      d.heading += angleDiff(d.heading, desired) * Math.min(1, dt * 4.2);
      const cruiseSpeed = maxSpeed * 0.74;
      d.vx = Math.cos(d.heading) * cruiseSpeed;
      d.vy = Math.sin(d.heading) * cruiseSpeed;
      d.x += d.vx * dt;
      d.y += d.vy * dt;

      // Auto top-up fuel when orbiting near Hub or a FARP Relay
      const nearPad =
        dist(d.x, d.y, sim.hub.x, sim.hub.y) < 155 ||
        sim.relays.some((r) => r.retrofits.farp && dist(d.x, d.y, r.x, r.y) < 135);
      if (nearPad) {
        d.fuel = Math.min(d.maxFuel, d.fuel + dt * padFuelRegen);
      }
    }

    d.x = clamp(d.x, 18, WORLD.width - 18);
    d.y = clamp(d.y, 18, WORLD.height - 18);
    recordTrail(d, dt, 16);
  }
}
