// ARGOS // OS — Wave design and spawn scheduling

import { log, triggerAlert, addFloater } from './effects.js';
import { spawnEnemy } from './spawn.js';

export function startNextWave(sim) {
  sim.wave++;
  sim.waveActive = true;
  sim.spawnQueue = [];

  const sc = sim.scenario;
  const w = sim.wave;
  const scale = sc.waveScale * (w > 10 ? 1 + (w - 10) * 0.16 : 1);

  const axisCount = Math.min(4, 1 + Math.ceil(w / 2));
  const baseAngle = Math.random() * Math.PI * 2;
  const axes = [];
  for (let i = 0; i < axisCount; i++) {
    axes.push(baseAngle + (i * Math.PI * 2) / axisCount + (Math.random() - 0.5) * 0.45);
  }

  const pushGroup = (delay, type, count, axisIdx, spread = 48) => {
    const ang = axes[axisIdx % axes.length];
    for (let i = 0; i < count; i++) {
      sim.spawnQueue.push({
        delay: delay + i * (type === 'swarm' ? 0.12 : 0.42),
        type,
        angle: ang + (Math.random() - 0.5) * (spread / 340),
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

  const phaseLabel = String(w).padStart(2, '0');
  log(sim, 'OPS', `PHASE ${phaseLabel} ACTIVE — ${sim.waveTotalEnemies} HOSTILE CONTACTS INBOUND`);
  triggerAlert(sim, `PHASE ${phaseLabel}`, `${sim.waveTotalEnemies} UNIDENTIFIED AIRCRAFT ENTERING SECTOR`, 'info', 3.4);
  sim.audio?.playWaveStart();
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
    log(sim, 'OPS', `PHASE ${String(sim.wave).padStart(2, '0')} CLEARED — +${waveBonus} REQ ALLOCATED`);
    addFloater(sim, sim.hub.x, sim.hub.y - 34, `PHASE CLEARED +${waveBonus} REQ`, 'friendly');
    sim.audio?.playPhaseClear();

    if (!sim.endless && sim.wave >= sim.totalWaves) {
      sim.mode = 'victory';
      log(sim, 'SYS', `OPERATION ${sim.scenario.name} COMPLETE — AIRSPACE SECURED`);
    } else {
      sim.waveCountdown = 7.5;
    }
  }
}
