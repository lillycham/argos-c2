// ARGOS // OS — Wave design, canyon approach alignment, SEAD-R spawns & Doctrine milestones

import { DOCTRINES } from '../config.js';
import { hasDoctrine, isDoctrineMilestone } from '../rules.js';
import { emit } from './events.js';
import { spawnEnemy } from './spawn.js';

function offerDoctrine(sim) {
  const available = DOCTRINES.filter((d) => !sim.doctrines.includes(d.id));
  if (available.length === 0) return;

  // Deterministic Fisher-Yates partial shuffle via sim.rng
  const pool = [...available];
  const count = Math.min(3, pool.length);
  const choices = [];
  for (let i = 0; i < count; i++) {
    const pickIdx = Math.floor(sim.rng.next() * pool.length);
    choices.push(pool.splice(pickIdx, 1)[0].id);
  }
  sim.pendingDoctrine = { wave: sim.wave, choices };
  emit(sim, 'doctrine-offer', { wave: sim.wave, choices });
}

export function startNextWave(sim) {
  sim.wave++;
  sim.waveActive = true;
  sim.spawnQueue = [];

  const sc = sim.scenario;
  const w = sim.wave;
  const scale = sc.waveScale * (w > 10 ? 1 + (w - 10) * 0.16 : 1);

  let axes;
  if (sim.terrain.isCanyon && sim.terrain.gorges.length > 0) {
    // Align approach vectors with the carved canyon gorges so low-altitude threats funnel in cleanly
    const gorges = [...sim.terrain.gorges];
    const startIdx = Math.floor(sim.rng.next() * gorges.length);
    const axisCount = Math.min(gorges.length, 1 + Math.ceil(w / 2));
    axes = [];
    for (let i = 0; i < axisCount; i++) {
      axes.push(gorges[(startIdx + i) % gorges.length].angle);
    }
  } else {
    const axisCount = Math.min(4, 1 + Math.ceil(w / 2));
    const baseAngle = sim.rng.next() * Math.PI * 2;
    axes = [];
    for (let i = 0; i < axisCount; i++) {
      axes.push(baseAngle + (i * Math.PI * 2) / axisCount + (sim.rng.next() - 0.5) * 0.45);
    }
  }

  const pushGroup = (delay, type, count, axisIdx, spread = 48) => {
    const ang = axes[axisIdx % axes.length];
    const effSpread = sim.terrain.isCanyon && type !== 'jammer' && type !== 'carrier' ? Math.min(spread, 22) : spread;
    for (let i = 0; i < count; i++) {
      sim.spawnQueue.push({
        delay: delay + i * (type === 'swarm' ? 0.12 : 0.42),
        type,
        angle: ang + (sim.rng.next() - 0.5) * (effSpread / 340),
      });
    }
  };

  const lmCount = Math.round((3 + w * 1.45) * scale);
  const lmGroups = Math.min(3, Math.ceil(w / 2));
  for (let g = 0; g < lmGroups; g++) {
    pushGroup(0.6 + g * 4.2, 'lm', Math.max(2, Math.round(lmCount / lmGroups)), g);
  }

  if (w >= 2) {
    const clusters = Math.round((1 + Math.floor(w / 3)) * sc.swarmBias);
    for (let c = 0; c < clusters; c++) {
      const size = Math.round((5 + Math.min(6, w * 0.65)) * scale);
      pushGroup(2.5 + c * 5.2, 'swarm', size, c + 1, 68);
    }
  }

  if (w >= 3 || (sc.id === 'blackout-corridor' && w >= 2)) {
    const jammers = Math.max(1, Math.round(Math.floor((w + 1) / 3) * sc.jammerBias));
    for (let j = 0; j < jammers; j++) {
      pushGroup(1.8 + j * 4.8, 'jammer', 1, j + 2, 20);
    }
  }

  if (w >= 4) {
    const missiles = Math.max(1, Math.round((1 + Math.floor((w - 3) / 2)) * scale));
    for (let m = 0; m < missiles; m++) {
      pushGroup(5.5 + m * 3.6, 'missile', 1, m, 15);
    }
  }

  // Late-game SEAD-R anti-radiation relay hunters (Phase 6+, or Phase 4+ in EW/Canyon ops)
  const seadStart = sc.id === 'blackout-corridor' || sc.id === 'iron-gorge' ? 4 : 6;
  if (w >= seadStart) {
    const seadBias = sc.seadBias || 1.0;
    const seadCount = Math.max(1, Math.round((1 + Math.floor((w - seadStart) / 2)) * seadBias));
    for (let s = 0; s < seadCount; s++) {
      pushGroup(4.0 + s * 3.2, 'sead', 1, s + 1, 18);
    }
  }

  if (w === 5 || w === 8 || w === 10 || (w > 10 && w % 2 === 0)) {
    const carriers = w >= 10 ? 2 : 1;
    for (let c = 0; c < carriers; c++) {
      pushGroup(3.2 + c * 6.0, 'carrier', 1, c + 1, 12);
    }
  }

  sim.spawnQueue.sort((a, b) => a.delay - b.delay);
  sim.waveTotalEnemies = sim.spawnQueue.length;
  sim.waveSpawned = 0;
  sim.waveTimer = 0;

  emit(sim, 'phase-start', { wave: w, count: sim.waveTotalEnemies });
}

export function updateWaves(sim, dt) {
  if (!sim.waveActive) {
    sim.waveCountdown -= dt;
    if (sim.waveCountdown <= 0) {
      startNextWave(sim);
    }
    return;
  }

  sim.waveTimer += dt;
  while (sim.spawnQueue.length > 0 && sim.spawnQueue[0].delay <= sim.waveTimer) {
    const next = sim.spawnQueue.shift();
    spawnEnemy(sim, next.type, next.angle);
    sim.waveSpawned++;
  }

  const hostilesRemaining = sim.enemies.filter((e) => !e.hijacked).length;
  if (sim.spawnQueue.length === 0 && hostilesRemaining === 0) {
    sim.waveActive = false;
    const waveBonus = 50 + sim.wave * 12;
    sim.req += waveBonus;

    // Hardened Mesh doctrine repairs living relays between phases
    if (hasDoctrine(sim.doctrines, 'hardened-mesh')) {
      for (const r of sim.relays) {
        r.hp = Math.min(r.maxHp, r.hp + 25);
      }
    }

    emit(sim, 'phase-clear', { wave: sim.wave, bonus: waveBonus });

    if (!sim.endless && sim.wave >= sim.totalWaves) {
      sim.mode = 'victory';
      emit(sim, 'victory');
    } else {
      sim.waveCountdown = 7.5;
      if (isDoctrineMilestone(sim.wave)) {
        offerDoctrine(sim);
      }
    }
  }
}
