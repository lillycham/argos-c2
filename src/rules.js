// ARGOS // OS — Derived Rules: every number that depends on upgrade level, doctrines or fleet size.
// Sim, renderer and HUD read these instead of repeating the formulas.

import { AIRFRAME_CLASSES, ENEMY_CLASSES, RELAY_RETROFITS, TOOLS, WORLD } from './config.js';

const tool = (id) => TOOLS.find((t) => t.id === id);
const TOOL_EW = tool('ew');
const TOOL_CYBER = tool('cyber');
const TOOL_DEW = tool('dew');
const TOOL_SALVO = tool('salvo');

export function hasDoctrine(doctrines, id) {
  if (!doctrines) return false;
  return Array.isArray(doctrines) ? doctrines.includes(id) : doctrines.has(id);
}

export function isDoctrineMilestone(wave) {
  return wave > 0 && wave % 3 === 0;
}

export function maxRelaysFor(scenario) {
  return scenario?.maxRelays ?? WORLD.maxRelays;
}

export function relayMaxHp(retrofits, doctrines) {
  const base = retrofits?.eccm ? 130 : 65;
  return base + (hasDoctrine(doctrines, 'hardened-mesh') ? 40 : 0);
}

export function counterBatteryMult(enemyType, doctrines) {
  if (!hasDoctrine(doctrines, 'counter-battery')) return 1;
  return enemyType === 'jammer' || enemyType === 'carrier' || enemyType === 'sead' ? 1.4 : 1;
}

// ---- Doctrine upgrades ----

export const MAX_UPGRADE_LEVEL = 5;

const UPGRADE_COST = {
  ai: { base: 95, step: 80 },
  cyber: { base: 100, step: 85 },
  dew: { base: 110, step: 90 },
};

export const REPAIR = { cost: 65, hubHp: 28, relayHp: 40 };

export function upgradeCost(id, level) {
  if (id === 'repair') return REPAIR.cost;
  const c = UPGRADE_COST[id];
  return c.base + (level - 1) * c.step;
}

// ---- Airframes & swarm autonomy (upgrades.ai) ----

export function airframeCost(def, fleetSize) {
  return def.baseCost + Math.max(0, fleetSize - 6) * 8;
}

export function droneMaxAmmo(def, aiLvl) {
  if (def.ammo <= 0) return 0;
  const bonus = def.id === 'vanguard' ? aiLvl - 1 : Math.floor((aiLvl - 1) / 2);
  return def.ammo + bonus;
}

export function swarmStats(aiLvl, doctrines) {
  const l = aiLvl - 1;
  const farpFast = hasDoctrine(doctrines, 'farp-overclock');
  const anvilFlak = hasDoctrine(doctrines, 'airburst-retrofit');
  return {
    speedScale: 1 + l * 0.14,
    turnGain: 5.4 + l * 1.05,
    rearmDuration: Math.max(0.55, (2.2 - l * 0.3) * (farpFast ? 0.6 : 1)),
    padFuelRegen: farpFast ? 10.0 : 5.0,
    leadFactor: 0.68 + l * 0.09,
    navN: 3.2 + l * 0.42,
    vanguardFireInterval: Math.max(0.55, AIRFRAME_CLASSES.vanguard.fireInterval - l * 0.08),
    vanguardDamage: AIRFRAME_CLASSES.vanguard.damage + l * 6,
    anvilDamage: AIRFRAME_CLASSES.anvil.damage + l * 7,
    anvilSplashRadius: anvilFlak ? 38 : 0,
    anvilSplashDamage: anvilFlak ? 16 : 0,
    hornetBlastRadius: AIRFRAME_CLASSES.hornet.blastRadius + l * 6,
    hornetDamage: AIRFRAME_CLASSES.hornet.damage + l * 5,
  };
}

// ---- Pulsar EW & Phantom C2 (upgrades.cyber) ----

export function ewStats(cyberLvl) {
  const l = cyberLvl - 1;
  return {
    radius: TOOL_EW.radius + l * 14,
    duration: TOOL_EW.duration + l * 0.65,
  };
}

export function cyberStats(cyberLvl, doctrines) {
  const l = cyberLvl - 1;
  const cascade = hasDoctrine(doctrines, 'cascading-worm');
  const deepSpoof = hasDoctrine(doctrines, 'deep-spoof');
  return {
    radius: TOOL_CYBER.radius + l * 20,
    exploitTime: Math.max(0.6, 1.05 - l * 0.11),
    maxHijackWeight: cyberLvl >= 2 ? 2.5 : 1.2,
    rootsCarriers: cyberLvl >= 3,
    maxTargets: 3 + cyberLvl,
    hijackDuration: 12.5 + l * 1.8,
    hopRange: 128 + l * 20 + (cascade ? 40 : 0),
    hops: 2 + cyberLvl + (cascade ? 2 : 0),
    spoofDuration: deepSpoof ? 8.0 : 4.6,
    spoofsMissiles: deepSpoof,
    exfilDuration: 9.5 + l * 1.5,
    maxBw: 100 + l * 18,
    bwRegen: 6.4 + l * 2.1,
  };
}

// True if a worm flips this enemy type outright (not counting carrier bay rooting).
export function isHijackable(type, cyberLvl) {
  return ENEMY_CLASSES[type].hijackWeight <= cyberStats(cyberLvl).maxHijackWeight;
}

// True if Phantom C2 can affect this enemy type at all (flip, or root a carrier's bay).
export function canHijack(type, cyberLvl) {
  return isHijackable(type, cyberLvl) || (type === 'carrier' && cyberStats(cyberLvl).rootsCarriers);
}

// ---- Aegis DEW (upgrades.dew) ----

// How far past an Optical-Mirror relay a beam reaches. The sweep and the CIWS share it.
export function mirrorBounceRange(dewLvl) {
  return RELAY_RETROFITS.mirror.bounceRange + (dewLvl - 1) * 24;
}

// Player-fired sweep (tool 5).
export function dewSweepStats(dewLvl, doctrines) {
  const l = dewLvl - 1;
  return {
    hubRange: TOOL_DEW.radius + l * 32,
    mirrorRange: mirrorBounceRange(dewLvl),
    maxShots: 3 + dewLvl,
    damage: 36 + l * 14,
    splitOptics: hasDoctrine(doctrines, 'split-optics'),
    splitRange: 130,
  };
}

// Passive hub CIWS.
export function ciwsStats(dewLvl, doctrines) {
  const l = dewLvl - 1;
  return {
    hubRange: 185 + l * 26,
    mirrorRange: mirrorBounceRange(dewLvl),
    damage: 20 + l * 9,
    cooldown: Math.max(0.58, 1.9 - l * 0.34),
    splitOptics: hasDoctrine(doctrines, 'split-optics'),
    splitRange: 130,
  };
}

// Orbital Kinetic Salvo (tool 6, unlocked via doctrine).
export function salvoStats() {
  return {
    cost: TOOL_SALVO.cost,
    radius: TOOL_SALVO.radius,
    damage: 78,
    cooldown: TOOL_SALVO.cooldown,
  };
}

// ---- HUD shop views ----

export function getAirframeDefs(state) {
  const fleetFull = state.drones.length >= WORLD.maxFleet;
  return Object.values(AIRFRAME_CLASSES).map((af) => {
    const count = state.drones.filter((d) => d.airframe === af.id).length;
    return {
      id: af.id,
      code: af.code,
      short: af.short,
      name: af.name,
      count,
      cost: airframeCost(af, state.drones.length),
      disabled: fleetFull,
      desc: af.role,
    };
  });
}

export function getUpgradeDefs(state) {
  const up = state.upgrades;
  const needsRepair = state.hub.hp < state.hub.maxHp || state.relays.some((r) => r.hp < r.maxHp);

  return [
    {
      id: 'ai',
      name: 'SWARM AUTONOMY',
      tag: `LV.${up.ai}`,
      cost: upgradeCost('ai', up.ai),
      disabled: up.ai >= MAX_UPGRADE_LEVEL,
      desc: '+14% speed, sharper PN lead, +ordnance & faster FARP/Hub rearm.',
    },
    {
      id: 'cyber',
      name: 'ZERO-DAY SUITE',
      tag: `LV.${up.cyber}`,
      cost: upgradeCost('cyber', up.cyber),
      disabled: up.cyber >= MAX_UPGRADE_LEVEL,
      desc: '+contagion hops, BW regen, DECOY-EW flip (Lv.2) & CARRIER disrupt (Lv.3).',
    },
    {
      id: 'dew',
      name: 'AEGIS DEW ARRAY',
      tag: `LV.${up.dew}`,
      cost: upgradeCost('dew', up.dew),
      disabled: up.dew >= MAX_UPGRADE_LEVEL,
      desc: 'Boosts hub CIWS & Optical-Mirror Relay beam range, cadence & lethality.',
    },
    {
      id: 'repair',
      name: 'PERIMETER REPAIR',
      tag: `${Math.round((state.hub.hp / state.hub.maxHp) * 100)}%`,
      cost: REPAIR.cost,
      disabled: !needsRepair,
      desc: `Restore +${REPAIR.hubHp}% Hub integrity and repair all damaged Relay Nodes.`,
    },
  ];
}
