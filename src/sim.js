// ARGOS // OS — Autonomous Flights, Specialized Airframes, Optical Relays & Cyber Worm Sim

import {
  WORLD,
  ENEMY_CLASSES,
  AIRFRAME_CLASSES,
  FLIGHT_DEFS,
  FLIGHT_ROES,
  RELAY_RETROFITS,
  SCENARIOS,
  TOOLS,
} from './config.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
const angleDiff = (a, b) => {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
};

const EXPLOIT_CODES = [
  'CVE-2026-4419 // FHSS WORM INJECTION',
  'LINK-16 SPOOF // IFF TABLE OVERWRITE',
  'ZERO-DAY MAVLINK // MESH CONTAGION',
  'CRYPTO-SIDECHANNEL // ROOT PROPAGATION',
  'SATCOM-BURST // GPS WAYPOINT SPOOF',
];

export class Simulation {
  constructor(audio) {
    this.audio = audio;
    this.scenario = SCENARIOS[0];
    this.reset(this.scenario, 'menu');
  }

  reset(scenario = this.scenario, mode = 'playing') {
    this.scenario = scenario;
    this.mode = mode; // 'menu' | 'playing' | 'victory' | 'defeat'
    this.endless = false;
    this.paused = false;
    this.slowMo = false;
    this.simTime = 0;
    this.nextId = 1;
    this.nextOpfNum = 101;
    this.nextRelayNum = 1;
    this.nextDroneNum = 1;

    this.req = scenario.startReq;
    this.bw = 100;
    this.maxBw = 100;
    this.upgrades = { ai: 1, cyber: 1, dew: 1 };

    this.hub = {
      id: 'HUB-01',
      kind: 'hub',
      name: 'ARGOS COMMAND HUB',
      x: WORLD.hubX,
      y: WORLD.hubY,
      hp: 100,
      maxHp: 100,
      sensorRadius: WORLD.baseHubRadius,
      radarAngle: 0,
      dewCooldown: 0,
      dewRange: 185,
    };

    // Persistent Flights (ALPHA, BRAVO, CHARLIE)
    this.flights = FLIGHT_DEFS.map((f) => ({
      id: f.id,
      badge: f.badge,
      hotkey: f.hotkey,
      x: f.defaultX,
      y: f.defaultY,
      radius: f.defaultRadius,
      roe: f.defaultRoe,
    }));
    this.activeFlightId = 'ALPHA';

    this.relays = [];
    for (const pos of scenario.startRelays) {
      this.spawnRelay(pos.x, pos.y, true);
    }

    this.drones = [];
    const startFleet = scenario.startAirframes || ['anvil', 'anvil', 'anvil', 'anvil', 'hornet', 'spectre'];
    startFleet.forEach((af, i) => {
      const flightId = this.flights[i % this.flights.length].id;
      this.spawnDrone(af, flightId, true);
    });

    this.enemies = [];
    this.projectiles = []; // V-04 Vanguard standoff micro-missiles
    this.ewFields = [];
    this.cyberOps = [];
    this.wormArcs = [];
    this.beams = [];
    this.impulses = [];
    this.floaters = [];
    this.debris = [];
    this.meshEdges = [];

    this.toolCooldowns = { task: 0, ew: 0, cyber: 0, relay: 0, dew: 0 };
    this.exfilTimer = 0;
    this.screenShake = 0;

    // Wave / operational phase state
    this.wave = 0;
    this.totalWaves = 10;
    this.waveActive = false;
    this.waveCountdown = 2.0;
    this.spawnQueue = [];
    this.waveTotalEnemies = 0;
    this.waveSpawned = 0;

    // Telemetry & AAR stats
    this.stats = {
      kills: 0,
      interceptKills: 0,
      flakKills: 0,
      ewKills: 0,
      cyberHijacks: 0,
      dewKills: 0,
      hostileBreaches: 0,
      relaysDeployed: 0,
      damageTaken: 0,
      peakTracks: 0,
    };

    this.selectedId = null;
    this.hoveredId = null;
    this.logs = [];
    this.alert = null;
    this.spectrumHistory = new Array(48).fill(0.14);
    this.noiseHistory = new Array(48).fill(0.08);
    this.spectrumSampleAccum = 0;

    this.log('SYS', `ARGOS // OS INITIALIZED — ${scenario.sector}`);
    this.log('SYS', `3 FLIGHTS ONLINE (${this.drones.length} UAS) // ${this.relays.length} SENTRY RELAYS`);
    if (mode === 'playing') {
      this.log('OPS', `OPERATION ${scenario.name} COMMENCING. DRAG A/B/C PINS TO POSITION FLIGHTS.`);
    }
  }

  startOperation(scenario) {
    this.reset(scenario, 'playing');
    this.audio?.playBoot();
  }

  continueEndless() {
    if (this.mode !== 'victory') return;
    this.endless = true;
    this.mode = 'playing';
    this.waveCountdown = 4.5;
    this.log('OPS', 'ENDLESS ESCALATION AUTHORIZED — HOSTILE TEMPO UNBOUNDED.');
  }

  log(level, text) {
    const t = this.simTime;
    const mins = String(Math.floor(t / 60)).padStart(2, '0');
    const secs = String(Math.floor(t % 60)).padStart(2, '0');
    const tenths = Math.floor((t % 1) * 10);
    this.logs.unshift({
      id: this.nextId++,
      time: `${mins}:${secs}.${tenths}`,
      level,
      text,
    });
    if (this.logs.length > 42) this.logs.length = 42;
  }

  triggerAlert(code, text, severity = 'warn', duration = 3.8) {
    this.alert = { code, text, severity, timer: duration, maxTimer: duration };
  }

  getFlight(flightId) {
    return this.flights.find((f) => f.id === flightId) || this.flights[0];
  }

  setActiveFlight(flightId) {
    if (this.flights.some((f) => f.id === flightId)) {
      this.activeFlightId = flightId;
      this.audio?.playClick();
    }
  }

  cycleFlightRoe(flightId) {
    const fl = this.getFlight(flightId);
    if (!fl) return;
    const idx = FLIGHT_ROES.findIndex((r) => r.id === fl.roe);
    const next = FLIGHT_ROES[(idx + 1) % FLIGHT_ROES.length];
    fl.roe = next.id;
    this.log('OPS', `FLIGHT ${fl.id} ROE → ${next.id} (${next.desc})`);
    this.audio?.playClick();
  }

  moveFlightAnchor(flightId, x, y, radius = null) {
    const fl = this.getFlight(flightId);
    if (!fl) return;
    fl.x = clamp(x, 65, WORLD.width - 65);
    fl.y = clamp(y, 65, WORLD.height - 65);
    if (radius !== null) {
      fl.radius = clamp(radius, 145, 290);
    }
    this.impulses.push({ x: fl.x, y: fl.y, r: 10, maxR: 48, life: 0.35, maxLife: 0.35, kind: 'lock' });
  }

  assignDroneFlight(droneId, flightId) {
    const d = this.drones.find((dr) => dr.id === droneId);
    if (!d || !this.flights.some((f) => f.id === flightId)) return false;
    d.flightId = flightId;
    d.priorityTargetId = null;
    if (d.state === 'ENG') {
      d.targetId = null;
      d.state = 'CAP';
    }
    this.log('OPS', `${d.id} REASSIGNED → FLIGHT ${flightId}`);
    this.audio?.playClick();
    return true;
  }

  rebalanceFlights() {
    if (this.drones.length === 0) return false;
    const flightIds = this.flights.map((f) => f.id);
    const classOrder = ['spectre', 'hornet', 'vanguard', 'anvil'];
    // Distribute by airframe class so each Flight gets an even mix of ISR, flak, arsenal & interceptors
    const ordered = [...this.drones].sort(
      (a, b) => classOrder.indexOf(a.airframe) - classOrder.indexOf(b.airframe)
    );

    let moved = 0;
    ordered.forEach((d, idx) => {
      const targetFlight = flightIds[idx % flightIds.length];
      if (d.flightId !== targetFlight) {
        d.flightId = targetFlight;
        d.priorityTargetId = null;
        if (d.state === 'ENG') {
          d.targetId = null;
          d.state = 'CAP';
        }
        moved++;
      }
    });

    for (const fl of this.flights) {
      this.impulses.push({ x: fl.x, y: fl.y, r: 8, maxR: 44, life: 0.4, maxLife: 0.4, kind: 'lock' });
    }
    const counts = flightIds
      .map((id) => `${id[0]}:${this.drones.filter((d) => d.flightId === id).length}`)
      .join(' / ');
    this.log('OPS', `WINGS REBALANCED (${counts}) — ${moved} AIRFRAME${moved === 1 ? '' : 'S'} REASSIGNED`);
    this.audio?.playLock();
    return true;
  }

  pickFlightAnchorAt(x, y) {
    for (const fl of this.flights) {
      if (dist(x, y, fl.x, fl.y) <= 22) return fl;
    }
    return null;
  }

  spawnRelay(x, y, initial = false) {
    const num = String(this.nextRelayNum++).padStart(2, '0');
    const relay = {
      id: `RLY-${num}`,
      kind: 'relay',
      name: `SENTRY-NODE ${num}`,
      x: clamp(x, 70, WORLD.width - 70),
      y: clamp(y, 70, WORLD.height - 70),
      hp: 65,
      maxHp: 65,
      sensorRadius: WORLD.baseRelayRadius,
      radarAngle: Math.random() * Math.PI * 2,
      deployAnim: initial ? 1 : 0,
      retrofits: { mirror: false, farp: false, eccm: false },
    };
    this.relays.push(relay);
    if (!initial) {
      this.stats.relaysDeployed++;
      this.impulses.push({ x: relay.x, y: relay.y, r: 8, maxR: relay.sensorRadius, life: 0.75, maxLife: 0.75, kind: 'relay' });
      this.addFloater(relay.x, relay.y - 16, `${relay.id} ONLINE`, 'friendly');
      this.log('SYS', `${relay.id} DEPLOYED — CLICK NODE TO FIT OPTICAL / FARP / ECCM`);
      this.audio?.playDeploy();
    }
    return relay;
  }

  retrofitRelay(relayId, retrofitId) {
    if (this.mode !== 'playing') return false;
    const relay = this.relays.find((r) => r.id === relayId);
    const def = RELAY_RETROFITS[retrofitId];
    if (!relay || !def || relay.retrofits[retrofitId] || this.req < def.cost) {
      this.audio?.playDenied();
      return false;
    }
    this.req -= def.cost;
    relay.retrofits[retrofitId] = true;

    if (retrofitId === 'eccm') {
      relay.maxHp = 130;
      relay.hp = 130;
    }

    this.impulses.push({
      x: relay.x,
      y: relay.y,
      r: 8,
      maxR: retrofitId === 'mirror' ? def.bounceRange : 78,
      life: 0.6,
      maxLife: 0.6,
      kind: retrofitId === 'mirror' ? 'mirror' : 'relay',
    });
    this.addFloater(relay.x, relay.y - 20, `${def.tag} INSTALLED`, 'friendly');
    this.log('SYS', `${relay.id} RETROFIT COMPLETE: ${def.name}`);
    this.audio?.playUpgrade();
    return true;
  }

  spawnDrone(airframe = 'anvil', flightId = null, initial = false) {
    const def = AIRFRAME_CLASSES[airframe] || AIRFRAME_CLASSES.anvil;
    const num = String(this.nextDroneNum++).padStart(2, '0');
    const assignedFlight = flightId || this.activeFlightId || 'ALPHA';
    const fl = this.getFlight(assignedFlight);

    const angle = (this.drones.length * 1.37) % (Math.PI * 2);
    const orbitR = airframe === 'spectre' ? 68 : airframe === 'vanguard' ? 54 : 58 + (this.drones.length % 3) * 18;
    const x = initial ? fl.x + Math.cos(angle) * orbitR : this.hub.x;
    const y = initial ? fl.y + Math.sin(angle) * orbitR : this.hub.y;
    const baseAmmo = def.ammo > 0 ? def.ammo + (airframe === 'vanguard' ? (this.upgrades.ai - 1) : Math.floor((this.upgrades.ai - 1) / 2)) : 0;

    const drone = {
      id: `${def.short}-${num}`,
      kind: 'drone',
      airframe: def.id,
      code: def.code,
      short: def.short,
      name: `${def.name} [${num}]`,
      flightId: fl.id,
      x,
      y,
      vx: Math.cos(angle + Math.PI / 2) * def.speed * 0.7,
      vy: Math.sin(angle + Math.PI / 2) * def.speed * 0.7,
      heading: angle + Math.PI / 2,
      state: def.id === 'spectre' ? 'ISR' : 'CAP', // 'CAP' | 'ISR' | 'ENG' | 'RTB' | 'REARM'
      targetId: null,
      priorityTargetId: null,
      rtbNodeId: null,
      pipX: null,
      pipY: null,
      ammo: baseAmmo,
      maxAmmo: baseAmmo,
      fuel: 100,
      maxFuel: 100,
      rearmTimer: 0,
      orbitAngle: angle,
      orbitR,
      sensorRadius: def.sensor,
      inMeshBuff: true,
      trail: [],
      trailAccum: 0,
      fireCooldown: 0,
    };
    this.drones.push(drone);
    if (!initial) {
      this.addFloater(this.hub.x, this.hub.y - 24, `${drone.id} → ${fl.id}`, 'friendly');
      this.log('OPS', `COMMISSIONED ${drone.id} (${def.name}) ASSIGNED TO FLIGHT ${fl.id}`);
      this.audio?.playDeploy();
    }
    return drone;
  }

  commissionAirframe(airframeId) {
    if (this.mode !== 'playing') return false;
    const def = AIRFRAME_CLASSES[airframeId];
    if (!def || this.drones.length >= WORLD.maxFleet) {
      this.audio?.playDenied();
      return false;
    }
    const cost = def.baseCost + Math.max(0, this.drones.length - 6) * 8;
    if (this.req < cost) {
      this.audio?.playDenied();
      return false;
    }
    this.req -= cost;
    const drone = this.spawnDrone(airframeId, this.activeFlightId, false);
    this.selectedId = drone.id;
    return true;
  }

  // ---- PLAYER COMMANDS ----

  commandTaskTarget(x, y) {
    // Check if clicking directly on a hostile track
    let bestEnemy = null;
    let bestD = 34;
    for (const e of this.enemies) {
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
      this.selectedId = bestEnemy.id;
      // Scramble combat drones from the NEAREST flight first (so other sectors stay protected!)
      const ready = this.drones.filter(
        (d) => d.airframe !== 'spectre' && d.state !== 'RTB' && d.state !== 'REARM' && d.ammo > 0
      );
      const flightsByDist = [...this.flights].sort(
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
      this.impulses.push({ x: bestEnemy.x, y: bestEnemy.y, r: 28, maxR: 8, life: 0.38, maxLife: 0.38, kind: 'lock' });
      if (picked.length > 0) {
        this.addFloater(bestEnemy.x, bestEnemy.y - 16, `LOCK [${picked.map((d) => d.id).join(',')}]`, 'friendly');
        this.log('OPS', `SCRAMBLED ${picked.map((d) => d.id).join(', ')} → ${bestEnemy.id} (${bestEnemy.code})`);
      }
      this.audio?.playLock();
      return true;
    }

    // Clicking empty airspace moves the active Flight's persistent anchor pin cleanly
    this.moveFlightAnchor(this.activeFlightId, x, y);
    this.log('OPS', `FLIGHT ${this.activeFlightId} CAP ANCHOR REPOSITIONED`);
    this.audio?.playClick();
    return true;
  }

  commandDeployEW(x, y) {
    const tool = TOOLS.find((t) => t.id === 'ew');
    if (this.toolCooldowns.ew > 0 || this.bw < tool.cost) {
      this.audio?.playDenied();
      return false;
    }
    this.bw -= tool.cost;
    this.toolCooldowns.ew = tool.cooldown;
    const radius = tool.radius + (this.upgrades.cyber - 1) * 14;
    const field = {
      id: `EW-${this.nextId++}`,
      x: clamp(x, 40, WORLD.width - 40),
      y: clamp(y, 40, WORLD.height - 40),
      r: radius,
      timer: tool.duration + (this.upgrades.cyber - 1) * 0.65,
      maxTimer: tool.duration + (this.upgrades.cyber - 1) * 0.65,
      pulse: 0,
    };
    this.ewFields.push(field);
    this.impulses.push({ x: field.x, y: field.y, r: 10, maxR: radius, life: 0.55, maxLife: 0.55, kind: 'ew' });

    let stunned = 0;
    let shredded = 0;
    for (const e of [...this.enemies]) {
      if (!this.enemies.includes(e) || e.hijacked) continue;
      if (dist(e.x, e.y, field.x, field.y) <= radius) {
        e.ewSuppressed = Math.max(e.ewSuppressed, 4.6);
        stunned++;
        if (e.type === 'swarm') {
          e.hp -= 14;
          if (e.hp <= 0) {
            shredded++;
            this.killEnemy(e, 'ew');
          }
        } else if (e.type === 'jammer') {
          e.jamDisabled = 8.0;
          e.hp -= 18;
          this.addFloater(e.x, e.y - 14, 'EW SUPPRESSED', 'ew');
          if (e.hp <= 0) this.killEnemy(e, 'ew');
        } else if (e.type === 'missile') {
          // Deflect terminal guidance off-axis slightly to buy interceptors critical seconds
          e.heading += (Math.random() < 0.5 ? 1 : -1) * 0.62;
          e.hp -= 8;
          this.addFloater(e.x, e.y - 14, 'INS DEFLECTED', 'ew');
          if (e.hp <= 0) this.killEnemy(e, 'ew');
        } else {
          e.hp -= 7;
          if (e.hp <= 0) this.killEnemy(e, 'ew');
        }
      }
    }

    this.log('EW', `PULSAR HPM BURST — ${stunned} TRACKS DISRUPTED${shredded ? `, ${shredded} FPV SHREDDED` : ''}`);
    this.audio?.playEW();
    return true;
  }

  commandCyberHijack(x, y) {
    const tool = TOOLS.find((t) => t.id === 'cyber');
    if (this.toolCooldowns.cyber > 0 || this.bw < tool.cost) {
      this.audio?.playDenied();
      return false;
    }

    if (!this.isInCyberRange(x, y)) {
      this.triggerAlert('NO UPLINK', 'TARGET OUTSIDE SENSOR MESH — DEPLOY RELAY OR V-03 SPECTRE', 'warn', 2.8);
      this.audio?.playDenied();
      return false;
    }

    const radius = tool.radius + (this.upgrades.cyber - 1) * 20;
    const exploitTime = Math.max(0.6, 1.05 - (this.upgrades.cyber - 1) * 0.11);

    const maxWeight = this.upgrades.cyber >= 2 ? 2.5 : 1.2;
    const targets = this.enemies.filter(
      (e) => !e.hijacked && dist(e.x, e.y, x, y) <= radius && ENEMY_CLASSES[e.type].hijackWeight <= maxWeight
    );
    const carriersInArc =
      this.upgrades.cyber >= 3
        ? this.enemies.filter((e) => !e.hijacked && e.type === 'carrier' && dist(e.x, e.y, x, y) <= radius)
        : [];

    if (targets.length === 0 && carriersInArc.length === 0) {
      this.triggerAlert('NO EXPLOIT', 'NO VULNERABLE DATALINKS IN RETICLE (LV.2=EW, LV.3=CARRIER)', 'warn', 2.8);
      this.audio?.playDenied();
      return false;
    }

    this.bw -= tool.cost;
    this.toolCooldowns.cyber = tool.cooldown;
    const exploitLabel = EXPLOIT_CODES[Math.floor(Math.random() * EXPLOIT_CODES.length)];

    this.cyberOps.push({
      id: `CYB-${this.nextId++}`,
      x,
      y,
      r: radius,
      progress: 0,
      duration: exploitTime,
      targetIds: targets.slice(0, 3 + this.upgrades.cyber).map((t) => t.id),
      carrierIds: carriersInArc.map((c) => c.id),
      exploitLabel,
    });

    this.log('CYB', `PHANTOM WORM INIT: ${exploitLabel}`);
    this.audio?.playCyberStart();
    return true;
  }

  commandDeployRelay(x, y) {
    const tool = TOOLS.find((t) => t.id === 'relay');
    if (this.toolCooldowns.relay > 0 || this.req < tool.cost) {
      this.audio?.playDenied();
      return false;
    }
    if (dist(x, y, this.hub.x, this.hub.y) < 95) {
      this.triggerAlert('TOO CLOSE', 'DEPLOY SENTRY RELAY OUTSIDE INNER HUB PERIMETER', 'warn', 2.4);
      this.audio?.playDenied();
      return false;
    }
    if (this.relays.some((r) => dist(x, y, r.x, r.y) < 105)) {
      this.triggerAlert('OVERLAP', 'MAINTAIN SPACING BETWEEN SENTRY RELAY NODES', 'warn', 2.4);
      this.audio?.playDenied();
      return false;
    }
    if (this.relays.length >= WORLD.maxRelays) {
      this.triggerAlert('MESH CAP', `MAXIMUM ${WORLD.maxRelays} SENTRY RELAY NODES ACTIVE IN SECTOR`, 'warn', 2.4);
      this.audio?.playDenied();
      return false;
    }
    this.req -= tool.cost;
    this.toolCooldowns.relay = tool.cooldown;
    const relay = this.spawnRelay(x, y, false);
    this.selectedId = relay.id;
    return true;
  }

  // Computes either a direct HUB -> target beam or a HUB -> MirrorRelay -> target bounce!
  findDewPath(target, maxHubRange, maxMirrorRange) {
    const dHub = dist(this.hub.x, this.hub.y, target.x, target.y);
    if (dHub <= maxHubRange) {
      return { points: [{ x: this.hub.x, y: this.hub.y }, { x: target.x, y: target.y }], viaRelay: null };
    }
    let bestRelay = null;
    let bestD = maxMirrorRange;
    for (const r of this.relays) {
      if (!r.retrofits.mirror) continue;
      const dr = dist(r.x, r.y, target.x, target.y);
      if (dr <= bestD) {
        bestD = dr;
        bestRelay = r;
      }
    }
    if (bestRelay) {
      return {
        points: [
          { x: this.hub.x, y: this.hub.y },
          { x: bestRelay.x, y: bestRelay.y },
          { x: target.x, y: target.y },
        ],
        viaRelay: bestRelay,
      };
    }
    return null;
  }

  commandAegisDEW(x, y) {
    const tool = TOOLS.find((t) => t.id === 'dew');
    if (this.toolCooldowns.dew > 0 || this.bw < tool.cost) {
      this.audio?.playDenied();
      return false;
    }
    const maxHubRange = tool.radius + (this.upgrades.dew - 1) * 32;
    const maxMirrorRange = RELAY_RETROFITS.mirror.bounceRange + (this.upgrades.dew - 1) * 26;

    const candidates = [];
    for (const e of this.enemies) {
      if (e.hijacked) continue;
      const path = this.findDewPath(e, maxHubRange, maxMirrorRange);
      if (path) {
        const prio =
          dist(e.x, e.y, x, y) -
          (e.type === 'missile' ? 160 : e.type === 'carrier' ? 110 : e.type === 'jammer' ? 70 : 0);
        candidates.push({ enemy: e, path, prio });
      }
    }
    candidates.sort((a, b) => a.prio - b.prio);

    if (candidates.length === 0) {
      this.triggerAlert('OUT OF ARC', 'NO TRACKS IN HUB OR OPTICAL-MIRROR RELAY RANGE', 'warn', 2.6);
      this.audio?.playDenied();
      return false;
    }

    this.bw -= tool.cost;
    this.toolCooldowns.dew = tool.cooldown;
    const maxShots = 3 + this.upgrades.dew;
    const beamDmg = 36 + (this.upgrades.dew - 1) * 14;
    const picked = candidates.slice(0, maxShots);

    let kills = 0;
    let bounced = 0;
    for (const { enemy, path } of picked) {
      this.fireLaserBeam(path.points, true);
      if (path.viaRelay) {
        bounced++;
        this.impulses.push({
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
        this.killEnemy(enemy, 'dew');
      } else {
        this.addFloater(enemy.x, enemy.y - 12, `-${beamDmg} DEW`, 'friendly');
      }
    }

    this.impulses.push({ x: this.hub.x, y: this.hub.y, r: 22, maxR: maxHubRange, life: 0.42, maxLife: 0.42, kind: 'dew' });
    this.log(
      'OPS',
      `AEGIS DEW SWEEP — ${picked.length} LOCKS${bounced ? ` (${bounced} MIRROR-BOUNCED)` : ''}${kills ? `, ${kills} SPLASHED` : ''}`
    );
    this.audio?.playLaser();
    return true;
  }

  purchaseUpgrade(id) {
    if (this.mode !== 'playing') return false;
    if (id === 'ai') {
      const cost = 95 + (this.upgrades.ai - 1) * 80;
      if (this.upgrades.ai >= 5 || this.req < cost) {
        this.audio?.playDenied();
        return false;
      }
      this.req -= cost;
      this.upgrades.ai++;
      for (const d of this.drones) {
        const def = AIRFRAME_CLASSES[d.airframe];
        if (def.ammo > 0) {
          d.maxAmmo = def.ammo + (d.airframe === 'vanguard' ? (this.upgrades.ai - 1) : Math.floor((this.upgrades.ai - 1) / 2));
        }
      }
      this.log('SYS', `SWARM AUTONOMY → LV.${this.upgrades.ai} (PN KINEMATICS & MAGAZINES ENHANCED)`);
      this.audio?.playUpgrade();
      return true;
    }
    if (id === 'cyber') {
      const cost = 100 + (this.upgrades.cyber - 1) * 85;
      if (this.upgrades.cyber >= 5 || this.req < cost) {
        this.audio?.playDenied();
        return false;
      }
      this.req -= cost;
      this.upgrades.cyber++;
      this.maxBw = 100 + (this.upgrades.cyber - 1) * 18;
      this.bw = Math.min(this.maxBw, this.bw + 24);
      const note =
        this.upgrades.cyber === 2
          ? 'DECOY-EW CIPHER BREAK ENABLED'
          : this.upgrades.cyber === 3
            ? 'CARRIER-H BAY DISRUPTION ENABLED'
            : `+${2 + this.upgrades.cyber} WORM HOPS`;
      this.log('CYB', `ZERO-DAY SUITE → LV.${this.upgrades.cyber} (${note})`);
      this.audio?.playUpgrade();
      return true;
    }
    if (id === 'dew') {
      const cost = 110 + (this.upgrades.dew - 1) * 90;
      if (this.upgrades.dew >= 5 || this.req < cost) {
        this.audio?.playDenied();
        return false;
      }
      this.req -= cost;
      this.upgrades.dew++;
      this.hub.dewRange = 185 + (this.upgrades.dew - 1) * 26;
      this.log('SYS', `AEGIS DEW ARRAY → LV.${this.upgrades.dew} (CIWS & OPTICAL MIRROR OUTPUT BOOSTED)`);
      this.audio?.playUpgrade();
      return true;
    }
    if (id === 'repair') {
      const cost = 65;
      const needsRepair =
        this.hub.hp < this.hub.maxHp || this.relays.some((r) => r.hp < r.maxHp);
      if (!needsRepair || this.req < cost) {
        this.audio?.playDenied();
        return false;
      }
      this.req -= cost;
      this.hub.hp = Math.min(this.hub.maxHp, this.hub.hp + 28);
      for (const r of this.relays) {
        r.hp = Math.min(r.maxHp, r.hp + 40);
      }
      this.addFloater(this.hub.x, this.hub.y - 26, '+28% INTEGRITY', 'friendly');
      this.log('SYS', 'PERIMETER STRUCTURAL REPAIR COMPLETE — HUB & RELAYS REINFORCED');
      this.audio?.playUpgrade();
      return true;
    }
    return false;
  }

  scrambleNextWaveEarly() {
    if (this.mode !== 'playing' || this.waveActive || this.waveCountdown <= 0.2) return false;
    const bonus = Math.max(10, Math.round(this.waveCountdown * 4));
    this.req += bonus;
    this.waveCountdown = 0.05;
    this.addFloater(this.hub.x, this.hub.y - 30, `+${bonus} REQ EARLY`, 'friendly');
    this.log('OPS', `EARLY SCRAMBLE AUTHORIZED (+${bonus} REQ BONUS)`);
    this.audio?.playClick();
    return true;
  }

  // ---- HELPER QUERIES ----

  isInCyberRange(x, y) {
    if (this.exfilTimer > 0) return true;
    if (dist(x, y, this.hub.x, this.hub.y) <= this.hub.sensorRadius * 1.45) return true;
    for (const r of this.relays) {
      if (dist(x, y, r.x, r.y) <= r.sensorRadius * 1.45) return true;
    }
    for (const d of this.drones) {
      if (d.state === 'REARM') continue;
      const mult = d.airframe === 'spectre' ? 1.5 : 1.3;
      if (dist(x, y, d.x, d.y) <= d.sensorRadius * mult) return true;
    }
    return false;
  }

  pickEntityAt(x, y) {
    let best = null;
    let bestD = 24;
    for (const e of this.enemies) {
      const ex = e.confidence > 0.52 ? e.x : e.lastKnownX;
      const ey = e.confidence > 0.52 ? e.y : e.lastKnownY;
      const d = dist(x, y, ex, ey);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    if (best) return best;

    bestD = 20;
    for (const dr of this.drones) {
      if (dr.state === 'REARM') continue;
      const d = dist(x, y, dr.x, dr.y);
      if (d < bestD) {
        bestD = d;
        best = dr;
      }
    }
    if (best) return best;

    for (const r of this.relays) {
      if (dist(x, y, r.x, r.y) < 24) return r;
    }

    if (dist(x, y, this.hub.x, this.hub.y) < 32) return this.hub;
    return null;
  }

  getEntityById(id) {
    if (!id) return null;
    if (id === this.hub.id) return this.hub;
    return (
      this.enemies.find((e) => e.id === id) ||
      this.drones.find((d) => d.id === id) ||
      this.relays.find((r) => r.id === id) ||
      null
    );
  }

  getThreatcon() {
    if (this.mode === 'menu') return { label: 'STANDBY', level: 'low' };
    if (this.mode === 'defeat') return { label: 'BREACHED', level: 'critical' };
    if (this.mode === 'victory') return { label: 'SECURED', level: 'low' };
    const hostileCount = this.enemies.filter((e) => !e.hijacked).length;
    const hasMissile = this.enemies.some((e) => !e.hijacked && e.type === 'missile');
    if (this.hub.hp < 35 || (hasMissile && hostileCount > 8)) return { label: 'CRITICAL', level: 'critical' };
    if (hasMissile || hostileCount >= 12) return { label: 'SEVERE', level: 'high' };
    if (hostileCount >= 4 || this.waveActive) return { label: 'ELEVATED', level: 'med' };
    return { label: 'GUARDED', level: 'low' };
  }

  // ---- WAVE DESIGN ----

  startNextWave() {
    this.wave++;
    this.waveActive = true;
    this.spawnQueue = [];

    const sc = this.scenario;
    const w = this.wave;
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
        this.spawnQueue.push({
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

    this.spawnQueue.sort((a, b) => a.delay - b.delay);
    this.waveTotalEnemies = this.spawnQueue.length;
    this.waveSpawned = 0;
    this.waveTimer = 0;

    const phaseLabel = String(w).padStart(2, '0');
    this.log('OPS', `PHASE ${phaseLabel} ACTIVE — ${this.waveTotalEnemies} HOSTILE CONTACTS INBOUND`);
    this.triggerAlert(`PHASE ${phaseLabel}`, `${this.waveTotalEnemies} UNIDENTIFIED AIRCRAFT ENTERING SECTOR`, 'info', 3.4);
    this.audio?.playWaveStart();
  }

  spawnEnemy(type, angle, overrideX = null, overrideY = null, hijacked = false) {
    const def = ENEMY_CLASSES[type];
    let x = overrideX;
    let y = overrideY;
    if (x === null || y === null) {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const tx = cos !== 0 ? (cos > 0 ? WORLD.width - this.hub.x : -this.hub.x) / cos : 99999;
      const ty = sin !== 0 ? (sin > 0 ? WORLD.height - this.hub.y : -this.hub.y) / sin : 99999;
      const edgeT = Math.min(Math.abs(tx), Math.abs(ty)) + 16;
      x = this.hub.x + cos * edgeT;
      y = this.hub.y + sin * edgeT;
    }

    const hpScale = 1 + Math.max(0, this.wave - 1) * 0.06;
    const speedScale = 1 + Math.max(0, this.wave - 1) * 0.025;
    const id = `OPF-${this.nextOpfNum++}`;

    let objectiveKind = 'hub';
    let objectiveId = this.hub.id;
    if (this.relays.length > 0 && Math.random() < def.prefersRelay) {
      const nearestRelay = [...this.relays].sort((a, b) => dist(x, y, a.x, a.y) - dist(x, y, b.x, b.y))[0];
      if (nearestRelay) {
        objectiveKind = 'relay';
        objectiveId = nearestRelay.id;
      }
    }

    const toHub = Math.atan2(this.hub.y - y, this.hub.x - x);
    const speed = def.speed * speedScale * (hijacked ? 1.32 : 1.0);
    const enemy = {
      id,
      kind: 'enemy',
      type,
      code: def.code,
      name: def.name,
      role: def.role,
      x,
      y,
      vx: Math.cos(toHub) * speed,
      vy: Math.sin(toHub) * speed,
      heading: toHub,
      speed,
      hp: Math.round(def.hp * hpScale),
      maxHp: Math.round(def.hp * hpScale),
      damage: def.damage,
      reward: def.reward,
      radius: def.radius,
      jamRadius: def.jamRadius || 0,
      jamDisabled: 0,
      ewSuppressed: 0,
      spoofTimer: 0,
      spoofAngle: 0,
      hijacked,
      hijackTimer: hijacked ? 12 : 0,
      confidence: hijacked ? 1.0 : 0.36,
      lastKnownX: x,
      lastKnownY: y,
      lastKnownVx: Math.cos(toHub) * speed,
      lastKnownVy: Math.sin(toHub) * speed,
      staleTimer: 0,
      objectiveKind,
      objectiveId,
      orbitDir: Math.random() < 0.5 ? 1 : -1,
      spawnPodTimer: 5.5,
      podDisabledTimer: 0,
      trail: [],
      trailAccum: 0,
      wobblePhase: Math.random() * Math.PI * 2,
    };

    this.enemies.push(enemy);
    this.stats.peakTracks = Math.max(this.stats.peakTracks, this.enemies.length);

    if (!hijacked) {
      if (type === 'missile') {
        this.triggerAlert('TERMINAL VECTOR', `${id} SUPERSONIC CRUISE DETECTED — INTERCEPT IMMEDIATELY`, 'danger', 4.2);
        this.log('WARN', `HIGH-SPEED TRACK ${id} [STRIKE-M] LOCKED ON COMMAND HUB`);
        this.audio?.playAlert();
      } else if (type === 'carrier') {
        this.triggerAlert('HALE CONTACT', `${id} STEALTH MOTHERSHIP ENTERING PERIMETER`, 'danger', 4.2);
        this.log('WARN', `HEAVY CONTACT ${id} [CARRIER-H] DEPLOYING SWARM PODS`);
        this.audio?.playAlert();
      } else if (type === 'jammer') {
        this.log('EW', `RF DENIAL EMITTER ${id} [DECOY-EW] DETECTED IN SECTOR`);
      }
    }
    return enemy;
  }

  killEnemy(enemy, cause = 'intercept') {
    const idx = this.enemies.indexOf(enemy);
    if (idx === -1) return;
    this.enemies.splice(idx, 1);

    if (this.selectedId === enemy.id) this.selectedId = null;

    if (!enemy.hijacked) {
      this.req += enemy.reward;
      this.stats.kills++;
      if (cause === 'intercept') this.stats.interceptKills++;
      else if (cause === 'flak') {
        this.stats.interceptKills++;
        this.stats.flakKills++;
      } else if (cause === 'ew') this.stats.ewKills++;
      else if (cause === 'dew') this.stats.dewKills++;
    }

    const colorKind = cause === 'ew' ? 'ew' : cause === 'cyber' ? 'hijacked' : cause === 'flak' ? 'flak' : 'kill';
    this.impulses.push({
      x: enemy.x,
      y: enemy.y,
      r: 4,
      maxR: enemy.type === 'carrier' ? 56 : enemy.type === 'missile' ? 40 : 24,
      life: 0.48,
      maxLife: 0.48,
      kind: colorKind,
    });

    this.debris.push({
      x: enemy.x,
      y: enemy.y,
      rot: Math.random() * Math.PI * 2,
      life: 14,
      maxLife: 14,
      size: enemy.radius * 1.4,
    });
    if (this.debris.length > 48) this.debris.shift();

    if (!enemy.hijacked) {
      const label =
        cause === 'ew'
          ? `EW KILL +${enemy.reward}`
          : cause === 'flak'
            ? `FLAK +${enemy.reward}`
            : `SPLASH +${enemy.reward}`;
      this.addFloater(enemy.x, enemy.y - 10, label, cause === 'ew' || cause === 'flak' ? 'ew' : 'friendly');
    }

    if (enemy.type === 'carrier' || enemy.type === 'missile') {
      this.screenShake = Math.max(this.screenShake, enemy.type === 'carrier' ? 7 : 4.5);
      this.log('OPS', `HIGH-VALUE SPLASH: ${enemy.id} [${enemy.code}] NEUTRALIZED (+${enemy.reward} REQ)`);
      this.audio?.playHeavySplash();
    } else if (cause !== 'ew' && cause !== 'flak') {
      this.audio?.playSplash();
    }
  }

  fireLaserBeam(points, heavy = false) {
    this.beams.push({
      points,
      heavy,
      life: heavy ? 0.36 : 0.24,
      maxLife: heavy ? 0.36 : 0.24,
    });
  }

  addFloater(x, y, text, tone = 'neutral') {
    this.floaters.push({ x, y, text, tone, life: 1.45, maxLife: 1.45 });
    if (this.floaters.length > 36) this.floaters.shift();
  }

  // ---- MAIN SIMULATION STEP ----

  step(rawDt) {
    if (this.paused) return;
    const dt = rawDt * (this.slowMo && this.mode === 'playing' ? 0.22 : 1.0);

    if (this.mode === 'victory' || this.mode === 'defeat') {
      this.hub.radarAngle = (this.hub.radarAngle + rawDt * 0.55) % (Math.PI * 2);
      for (const r of this.relays) {
        r.radarAngle = (r.radarAngle + rawDt * 0.75) % (Math.PI * 2);
      }
      this.updateEffects(rawDt);
      return;
    }

    this.simTime += dt;

    this.hub.radarAngle = (this.hub.radarAngle + dt * 0.85) % (Math.PI * 2);
    for (const r of this.relays) {
      r.radarAngle = (r.radarAngle + dt * 1.15) % (Math.PI * 2);
      if (r.deployAnim < 1) r.deployAnim = Math.min(1, r.deployAnim + dt * 2.5);
    }

    const bwRegen = 6.4 + (this.upgrades.cyber - 1) * 2.1;
    this.bw = Math.min(this.maxBw, this.bw + bwRegen * dt);
    for (const k of Object.keys(this.toolCooldowns)) {
      if (this.toolCooldowns[k] > 0) this.toolCooldowns[k] = Math.max(0, this.toolCooldowns[k] - dt);
    }
    if (this.exfilTimer > 0) this.exfilTimer = Math.max(0, this.exfilTimer - dt);
    if (this.screenShake > 0) this.screenShake = Math.max(0, this.screenShake - rawDt * 22);
    if (this.alert) {
      this.alert.timer -= rawDt;
      if (this.alert.timer <= 0) this.alert = null;
    }

    if (this.mode === 'playing') {
      this.updateWaves(dt);
    }

    this.updateEWFields(dt);
    this.updateCyberOps(dt);
    this.updateEnemies(dt);
    this.updateDrones(dt);
    this.updateProjectiles(dt);

    if (this.mode === 'playing') {
      this.updateHubDEW(dt);
    }

    this.updateMeshGraph();
    this.updateEffects(dt);

    this.spectrumSampleAccum += rawDt;
    if (this.spectrumSampleAccum >= 0.18) {
      this.spectrumSampleAccum = 0;
      const activeHostiles = this.enemies.filter((e) => !e.hijacked).length;
      const activeJammers = this.enemies.filter((e) => !e.hijacked && e.type === 'jammer' && e.jamDisabled <= 0).length;
      const sig = clamp(
        0.16 +
          activeHostiles * 0.032 +
          this.ewFields.length * 0.22 +
          this.cyberOps.length * 0.25 +
          (Math.random() - 0.5) * 0.14,
        0.08,
        0.96
      );
      const noise = clamp(
        0.08 + activeJammers * 0.26 + this.ewFields.length * 0.12 + Math.random() * 0.08,
        0.05,
        0.92
      );
      this.spectrumHistory.push(sig);
      this.spectrumHistory.shift();
      this.noiseHistory.push(noise);
      this.noiseHistory.shift();
    }
  }

  updateWaves(dt) {
    if (!this.waveActive) {
      this.waveCountdown -= dt;
      if (this.waveCountdown <= 0) {
        this.startNextWave();
      }
      return;
    }

    this.waveTimer += dt;
    while (this.spawnQueue.length > 0 && this.spawnQueue[0].delay <= this.waveTimer) {
      const next = this.spawnQueue.shift();
      this.spawnEnemy(next.type, next.angle);
      this.waveSpawned++;
    }

    const hostilesRemaining = this.enemies.filter((e) => !e.hijacked).length;
    if (this.spawnQueue.length === 0 && hostilesRemaining === 0) {
      this.waveActive = false;
      const waveBonus = 50 + this.wave * 12;
      this.req += waveBonus;
      this.log('OPS', `PHASE ${String(this.wave).padStart(2, '0')} CLEARED — +${waveBonus} REQ ALLOCATED`);
      this.addFloater(this.hub.x, this.hub.y - 34, `PHASE CLEARED +${waveBonus} REQ`, 'friendly');
      this.audio?.playPhaseClear();

      if (!this.endless && this.wave >= this.totalWaves) {
        this.mode = 'victory';
        this.log('SYS', `OPERATION ${this.scenario.name} COMPLETE — AIRSPACE SECURED`);
      } else {
        this.waveCountdown = 7.5;
      }
    }
  }

  updateEWFields(dt) {
    for (let i = this.ewFields.length - 1; i >= 0; i--) {
      const f = this.ewFields[i];
      f.timer -= dt;
      f.pulse = (f.pulse + dt * 2.2) % 1;
      for (const e of [...this.enemies]) {
        if (!this.enemies.includes(e) || e.hijacked) continue;
        if (dist(e.x, e.y, f.x, f.y) <= f.r) {
          e.ewSuppressed = Math.max(e.ewSuppressed, 0.8);
          if (e.type === 'jammer') e.jamDisabled = Math.max(e.jamDisabled, 1.5);
          if (e.type === 'swarm') {
            e.hp -= 10 * dt;
            if (e.hp <= 0) this.killEnemy(e, 'ew');
          }
        }
      }
      if (f.timer <= 0) this.ewFields.splice(i, 1);
    }
  }

  // Reworked PHANTOM C2: Worm Contagion + GPS Spoof + SIGINT REQ + Carrier Bay Disruption
  updateCyberOps(dt) {
    for (let i = this.cyberOps.length - 1; i >= 0; i--) {
      const op = this.cyberOps[i];
      op.progress += dt / op.duration;
      if (op.progress < 1) continue;

      const maxWeight = this.upgrades.cyber >= 2 ? 2.5 : 1.2;
      const flipUnit = (e) => {
        e.hijacked = true;
        e.hijackTimer = 12.5 + (this.upgrades.cyber - 1) * 1.8;
        e.confidence = 1;
        e.jamDisabled = 99;
        e.ewSuppressed = 0;
        e.spoofTimer = 0;
        e.speed *= 1.32;
        this.stats.cyberHijacks++;
        this.addFloater(e.x, e.y - 14, 'IFF FLIPPED', 'hijacked');
      };

      const flippedList = [];
      for (const tid of op.targetIds) {
        const e = this.enemies.find((en) => en.id === tid);
        if (e && !e.hijacked) {
          flipUnit(e);
          flippedList.push(e);
        }
      }

      // Worm Contagion: hops across nearby OPFOR mesh links!
      const hopRange = 128 + (this.upgrades.cyber - 1) * 20;
      let hopsLeft = 2 + this.upgrades.cyber;
      const frontier = [...flippedList];
      while (frontier.length > 0 && hopsLeft > 0) {
        const src = frontier.shift();
        const nextHost = this.enemies
          .filter(
            (cand) =>
              !cand.hijacked &&
              ENEMY_CLASSES[cand.type].hijackWeight <= maxWeight &&
              dist(src.x, src.y, cand.x, cand.y) <= hopRange
          )
          .sort((a, b) => dist(src.x, src.y, a.x, a.y) - dist(src.x, src.y, b.x, b.y))[0];

        if (nextHost) {
          flipUnit(nextHost);
          flippedList.push(nextHost);
          frontier.push(nextHost);
          this.wormArcs.push({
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
        for (const other of this.enemies) {
          if (other.hijacked || other.spoofTimer > 0) continue;
          if ((other.type === 'lm' || other.type === 'swarm') && dist(comp.x, comp.y, other.x, other.y) <= 125) {
            other.spoofTimer = 4.6;
            // Veer away from hub along tangential/outward vector
            const away = Math.atan2(other.y - this.hub.y, other.x - this.hub.x);
            other.spoofAngle = away + (Math.random() < 0.5 ? 0.55 : -0.55);
            spoofedCount++;
          }
        }
      }

      // Zero-Day Lv.3+ Carrier Bay Disruption
      let carriersRooted = 0;
      for (const cid of op.carrierIds || []) {
        const c = this.enemies.find((en) => en.id === cid && !en.hijacked);
        if (c) {
          c.podDisabledTimer = 10.5;
          c.hp -= 38;
          carriersRooted++;
          this.addFloater(c.x, c.y - 20, 'POD BAY ROOTED', 'hijacked');
          // Force carrier to eject 2 compromised friendly drones!
          for (let k = 0; k < 2; k++) {
            const ang = Math.random() * Math.PI * 2;
            this.spawnEnemy('swarm', ang, c.x + Math.cos(ang) * 30, c.y + Math.sin(ang) * 30, true);
          }
          if (c.hp <= 0) this.killEnemy(c, 'cyber');
        }
      }

      // SIGINT REQ Extraction + Full OPFOR Telemetry Exfiltration
      const sigintReq = flippedList.length * 12 + carriersRooted * 35;
      if (sigintReq > 0) {
        this.req += sigintReq;
        this.addFloater(op.x, op.y - 28, `+${sigintReq} REQ SIGINT`, 'hijacked');
      }

      this.exfilTimer = Math.max(this.exfilTimer, 9.5 + (this.upgrades.cyber - 1) * 1.5);
      this.impulses.push({ x: op.x, y: op.y, r: 12, maxR: op.r * 1.25, life: 0.65, maxLife: 0.65, kind: 'cyber' });
      this.log(
        'CYB',
        `WORM PROPAGATED: ${flippedList.length} FLIPPED${spoofedCount ? `, ${spoofedCount} GPS-SPOOFED` : ''}${carriersRooted ? `, ${carriersRooted} CARRIER ROOTED` : ''} (+${sigintReq} REQ)`
      );
      this.triggerAlert(
        'MESH COMPROMISE',
        `${flippedList.length} UNITS HIJACKED · ${spoofedCount} SPOOFED · +${sigintReq} REQ`,
        'cyber',
        3.4
      );
      this.audio?.playCyberSuccess();
      this.cyberOps.splice(i, 1);
    }
  }

  updateEnemies(dt) {
    const activeJammers = this.enemies.filter(
      (e) => !e.hijacked && e.type === 'jammer' && e.jamDisabled <= 0
    );
    const activeSpectres = this.drones.filter((d) => d.airframe === 'spectre');

    // Snapshot iteration so multi-kills (e.g. hijacked ram killing prey + self) or pod spawns can never skip or go out of bounds
    for (const e of [...this.enemies]) {
      if (!this.enemies.includes(e)) continue;
      if (e.ewSuppressed > 0) e.ewSuppressed = Math.max(0, e.ewSuppressed - dt);
      if (e.jamDisabled > 0) e.jamDisabled = Math.max(0, e.jamDisabled - dt);
      if (e.spoofTimer > 0) e.spoofTimer = Math.max(0, e.spoofTimer - dt);
      if (e.podDisabledTimer > 0) e.podDisabledTimer = Math.max(0, e.podDisabledTimer - dt);

      // ---- HIJACKED DRONE (HUNTS OPFOR) ----
      if (e.hijacked) {
        e.hijackTimer -= dt;
        if (e.hijackTimer <= 0) {
          this.killEnemy(e, 'cyber');
          continue;
        }
        let prey = null;
        let bestD = Infinity;
        for (const other of this.enemies) {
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
            this.addFloater(prey.x, prey.y - 12, `ROGUE HIT -${ramDmg}`, 'hijacked');
            this.impulses.push({ x: prey.x, y: prey.y, r: 4, maxR: 26, life: 0.35, maxLife: 0.35, kind: 'cyber' });
            if (prey.hp <= 0) this.killEnemy(prey, 'cyber');
            this.killEnemy(e, 'cyber');
            continue;
          }
        } else {
          e.heading += dt * 1.4;
          e.vx = Math.cos(e.heading) * e.speed * 0.7;
          e.vy = Math.sin(e.heading) * e.speed * 0.7;
          e.x += e.vx * dt;
          e.y += e.vy * dt;
        }
        this.recordTrail(e, dt, 18);
        continue;
      }

      // ---- NORMAL HOSTILE ----
      let targetObj = this.hub;
      if (e.objectiveKind === 'relay') {
        const found = this.relays.find((r) => r.id === e.objectiveId);
        if (found) targetObj = found;
        else {
          e.objectiveKind = 'hub';
          e.objectiveId = this.hub.id;
        }
      }

      const dToObj = dist(e.x, e.y, targetObj.x, targetObj.y);
      let desiredAngle = Math.atan2(targetObj.y - e.y, targetObj.x - e.x);
      let curSpeed = e.speed * (e.ewSuppressed > 0 ? 0.44 : 1.0);

      if (e.spoofTimer > 0) {
        // GPS-spoofed units veer away from Hub into confused drift!
        desiredAngle = e.spoofAngle + Math.sin(this.simTime * 3 + e.wobblePhase) * 0.45;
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
          if (e.spawnPodTimer <= 0 && this.enemies.length < 48) {
            e.spawnPodTimer = 6.2;
            for (let p = 0; p < 3; p++) {
              const podAng = e.heading + (p - 1) * 0.6;
              this.spawnEnemy('swarm', podAng, e.x + Math.cos(podAng) * 14, e.y + Math.sin(podAng) * 14);
            }
            this.addFloater(e.x, e.y - 18, 'SWARM POD LAUNCHED', 'hostile');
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
        for (const other of this.enemies) {
          if (other === e || other.hijacked || other.type !== 'swarm') continue;
          const d = dist(e.x, e.y, other.x, other.y);
          if (d > 0 && d < 26) {
            sepX += ((e.x - other.x) / d) * (26 - d) * 0.09;
            sepY += ((e.y - other.y) / d) * (26 - d) * 0.09;
          }
        }
        const weave = Math.sin(this.simTime * 4.5 + e.wobblePhase) * 0.34;
        const aimX = Math.cos(desiredAngle + weave) + sepX;
        const aimY = Math.sin(desiredAngle + weave) + sepY;
        desiredAngle = Math.atan2(aimY, aimX);
      }

      if (e.ewSuppressed > 0) {
        desiredAngle += Math.sin(this.simTime * 15 + e.wobblePhase) * 0.72;
      }

      const turnRate = e.type === 'missile' ? 2.4 : e.type === 'swarm' ? 5.6 : 3.2;
      e.heading += angleDiff(e.heading, desiredAngle) * Math.min(1, dt * turnRate);
      e.vx = Math.cos(e.heading) * curSpeed;
      e.vy = Math.sin(e.heading) * curSpeed;
      e.x += e.vx * dt;
      e.y += e.vy * dt;

      // Sensor Fusion: ECCM relays & Spectre ISR drones resist hostile jamming!
      const inEccmSensor =
        this.relays.some((r) => r.retrofits.eccm && dist(e.x, e.y, r.x, r.y) <= r.sensorRadius) ||
        activeSpectres.some((sp) => dist(e.x, e.y, sp.x, sp.y) <= sp.sensorRadius);

      const inFriendlySensor =
        this.exfilTimer > 0 ||
        inEccmSensor ||
        dist(e.x, e.y, this.hub.x, this.hub.y) <= this.hub.sensorRadius ||
        this.relays.some((r) => dist(e.x, e.y, r.x, r.y) <= r.sensorRadius) ||
        this.drones.some((d) => d.state !== 'REARM' && dist(e.x, e.y, d.x, d.y) <= d.sensorRadius);

      const inHostileJam =
        this.exfilTimer <= 0 &&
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

      this.recordTrail(e, dt, e.type === 'missile' ? 28 : 16);

      // Impact check against objective
      const impactDist = targetObj.kind === 'hub' ? 26 : 18;
      if (dToObj <= impactDist && e.type !== 'carrier' && e.type !== 'jammer') {
        targetObj.hp = Math.max(0, targetObj.hp - e.damage);
        this.stats.hostileBreaches++;
        this.stats.damageTaken += e.damage;
        this.screenShake = Math.max(this.screenShake, e.type === 'missile' ? 10 : 5);
        this.impulses.push({ x: targetObj.x, y: targetObj.y, r: 8, maxR: 52, life: 0.55, maxLife: 0.55, kind: 'breach' });
        this.addFloater(targetObj.x, targetObj.y - 20, `IMPACT -${e.damage}`, 'hostile');
        this.audio?.playBreach();

        if (targetObj.kind === 'relay') {
          if (targetObj.hp <= 0) {
            this.relays = this.relays.filter((r) => r.id !== targetObj.id);
            this.log('WARN', `${targetObj.id} DESTROYED — SENSOR MESH DEGRADED`);
            this.triggerAlert('NODE LOST', `${targetObj.id} OFFLINE — RADAR BLIND SPOT CREATED`, 'danger', 3.4);
          } else {
            this.log('WARN', `${targetObj.id} HIT BY ${e.id} (-${e.damage} HP)`);
          }
        } else {
          this.log('WARN', `PERIMETER BREACH: ${e.id} [${e.code}] IMPACTED HUB (-${e.damage}%)`);
          if (this.hub.hp <= 0 && this.mode === 'playing') {
            this.mode = 'defeat';
            this.log('WARN', 'COMMAND HUB INTEGRITY CRITICAL — C2 LINK SEVERED');
          } else if (this.hub.hp <= 35) {
            this.triggerAlert('HULL CRITICAL', `COMMAND HUB INTEGRITY AT ${Math.round(this.hub.hp)}%`, 'danger', 3.5);
          }
        }
        const eIdx = this.enemies.indexOf(e);
        if (eIdx !== -1) this.enemies.splice(eIdx, 1);
      }
    }
  }

  getNearestRearmNode(x, y) {
    let best = this.hub;
    let bestD = dist(x, y, this.hub.x, this.hub.y);
    for (const r of this.relays) {
      if (!r.retrofits.farp) continue;
      const d = dist(x, y, r.x, r.y);
      if (d < bestD) {
        bestD = d;
        best = r;
      }
    }
    return best;
  }

  updateDrones(dt) {
    const aiLvl = this.upgrades.ai;
    const speedScale = 1 + (aiLvl - 1) * 0.14;
    const turnGain = 5.4 + (aiLvl - 1) * 1.05;
    const rearmDuration = Math.max(0.95, 2.2 - (aiLvl - 1) * 0.3);

    const assignmentLoad = new Map();
    for (const d of this.drones) {
      if (d.targetId) {
        assignmentLoad.set(d.targetId, (assignmentLoad.get(d.targetId) || 0) + 1);
      }
    }

    const activeJammers = this.enemies.filter(
      (e) => !e.hijacked && e.type === 'jammer' && e.jamDisabled <= 0
    );
    const activeSpectres = this.drones.filter((d) => d.airframe === 'spectre');

    for (const d of this.drones) {
      if (d.fireCooldown > 0) d.fireCooldown = Math.max(0, d.fireCooldown - dt);

      const af = AIRFRAME_CLASSES[d.airframe] || AIRFRAME_CLASSES.anvil;
      const flight = this.getFlight(d.flightId);

      // Mesh & Spectre ISR buff
      const inRelayOrHub =
        dist(d.x, d.y, this.hub.x, this.hub.y) <= this.hub.sensorRadius ||
        this.relays.some((r) => dist(d.x, d.y, r.x, r.y) <= r.sensorRadius);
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
        this.recordTrail(d, dt, 18);
        continue;
      }

      // ---- REARMING AT HUB OR FARP ----
      if (d.state === 'REARM') {
        const pad = this.getEntityById(d.rtbNodeId) || this.hub;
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
          const launchAng = Math.atan2(flight.y - pad.y, flight.x - pad.x) + (Math.random() - 0.5) * 0.4;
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
        const pad = this.getNearestRearmNode(d.x, d.y);
        d.rtbNodeId = pad.id;
      }

      // ---- RTB FLIGHT (TO HUB OR NEAREST FARP RELAY) ----
      if (d.state === 'RTB') {
        let pad = this.getEntityById(d.rtbNodeId);
        if (!pad || (pad.kind === 'relay' && !pad.retrofits.farp)) {
          pad = this.getNearestRearmNode(d.x, d.y);
          d.rtbNodeId = pad.id;
        }
        const toPad = Math.atan2(pad.y - d.y, pad.x - d.x);
        d.heading += angleDiff(d.heading, toPad) * Math.min(1, dt * turnGain * 1.2);
        d.vx = Math.cos(d.heading) * maxSpeed * 1.15;
        d.vy = Math.sin(d.heading) * maxSpeed * 1.15;
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        this.recordTrail(d, dt, 14);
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
        const p = this.enemies.find((e) => e.id === d.priorityTargetId && !e.hijacked);
        if (p) target = p;
        else d.priorityTargetId = null;
      }

      if (!target && d.targetId) {
        const cur = this.enemies.find((e) => e.id === d.targetId && !e.hijacked);
        // Drop target if holding SECTOR and target wandered far away
        const stillInSector =
          cur &&
          (flight.roe !== 'SECTOR' ||
            dist(cur.x, cur.y, flight.x, flight.y) <= flight.radius + 95 ||
            dist(cur.x, cur.y, this.hub.x, this.hub.y) <= 210);
        if (stillInSector) target = cur;
        else d.targetId = null;
      }

      if (!target && this.mode === 'playing') {
        let bestScore = -Infinity;
        let bestCandidate = null;
        for (const e of this.enemies) {
          if (e.hijacked) continue;
          const dAnchor = dist(e.x, e.y, flight.x, flight.y);
          const dHub = dist(e.x, e.y, this.hub.x, this.hub.y);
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
            else if (e.type === 'carrier' || e.type === 'jammer') roeBonus = 180;
            else if (dAnchor > flight.radius + 40 && dHub > 220) roeBonus = -180;
          } else if (flight.roe === 'ROAM') {
            roeBonus = dAnchor <= flight.radius ? 110 : 0;
          } else {
            // SECTOR
            roeBonus = dAnchor <= flight.radius ? 160 : 40;
          }

          const typeUrgency =
            e.type === 'missile' ? 250 : e.type === 'jammer' ? 125 : e.type === 'carrier' ? 115 : 65;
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
            d.fireCooldown = Math.max(0.55, af.fireInterval - (aiLvl - 1) * 0.08);
            const dmg = af.damage + (aiLvl - 1) * 6;
            this.projectiles.push({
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
            this.audio?.playHit();
          }
        } else {
          // ---- V-01 ANVIL (KINETIC) & V-02 HORNET (PROXIMITY AIRBURST FLAK) ----
          const rx = tx - d.x;
          const ry = ty - d.y;
          const closingTime = clamp(range / Math.max(60, maxSpeed * 1.05), 0.05, 2.2);
          const leadFactor = 0.68 + (aiLvl - 1) * 0.09;
          const pipX = tx + tvx * closingTime * leadFactor;
          const pipY = ty + tvy * closingTime * leadFactor;
          d.pipX = pipX;
          d.pipY = pipY;

          const rvx = tvx - d.vx;
          const rvy = tvy - d.vy;
          const losRate = range > 1 ? (rx * rvy - ry * rvx) / (range * range) : 0;
          const aimAngle = Math.atan2(pipY - d.y, pipX - d.x);
          const navN = 3.2 + (aiLvl - 1) * 0.42;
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
              const blastR = af.blastRadius + (aiLvl - 1) * 6;
              const blastDmg = af.damage + (aiLvl - 1) * 5;
              this.impulses.push({ x: target.x, y: target.y, r: 6, maxR: blastR, life: 0.36, maxLife: 0.36, kind: 'flak' });
              let hitCount = 0;
              for (const en of [...this.enemies]) {
                if (!this.enemies.includes(en) || en.hijacked) continue;
                if (dist(en.x, en.y, target.x, target.y) <= blastR) {
                  hitCount++;
                  en.hp -= blastDmg;
                  if (en.hp <= 0) {
                    this.killEnemy(en, 'flak');
                  }
                }
              }
              if (hitCount > 0) this.audio?.playSplash();
              if (!this.enemies.includes(target)) {
                d.targetId = null;
                d.priorityTargetId = null;
                d.pipX = null;
                d.pipY = null;
              }
            } else {
              // V-01 Anvil Kinetic Strike (+35% bonus vs STRIKE-M supersonic cruise)
              const rawDmg = af.damage + (aiLvl - 1) * 7;
              const strikeDmg = target.type === 'missile' ? Math.round(rawDmg * af.missileMult) : rawDmg;
              target.hp -= strikeDmg;
              this.impulses.push({ x: target.x, y: target.y, r: 3, maxR: 18, life: 0.25, maxLife: 0.25, kind: 'lock' });
              if (target.hp <= 0) {
                this.killEnemy(target, 'intercept');
                d.targetId = null;
                d.priorityTargetId = null;
                d.pipX = null;
                d.pipY = null;
              } else {
                this.addFloater(target.x, target.y - 11, `-${strikeDmg}`, 'friendly');
                this.audio?.playHit();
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
        for (const other of this.drones) {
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
          dist(d.x, d.y, this.hub.x, this.hub.y) < 155 ||
          this.relays.some((r) => r.retrofits.farp && dist(d.x, d.y, r.x, r.y) < 135);
        if (nearPad) {
          d.fuel = Math.min(d.maxFuel, d.fuel + dt * 5.0);
        }
      }

      d.x = clamp(d.x, 18, WORLD.width - 18);
      d.y = clamp(d.y, 18, WORLD.height - 18);
      this.recordTrail(d, dt, 16);
    }
  }

  updateProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.projectiles.splice(i, 1);
        continue;
      }

      let tgt = this.enemies.find((e) => e.id === p.targetId && !e.hijacked);
      if (!tgt) {
        // Re-acquire closest nearby enemy within 95px
        tgt = this.enemies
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
        this.impulses.push({ x: tgt.x, y: tgt.y, r: 3, maxR: 16, life: 0.22, maxLife: 0.22, kind: 'lock' });
        if (tgt.hp <= 0) {
          this.killEnemy(tgt, 'intercept');
        } else {
          this.addFloater(tgt.x, tgt.y - 10, `-${p.damage}`, 'friendly');
        }
        this.projectiles.splice(i, 1);
      }
    }
  }

  updateHubDEW(dt) {
    if (this.hub.dewCooldown > 0) {
      this.hub.dewCooldown = Math.max(0, this.hub.dewCooldown - dt);
      return;
    }
    const dewLvl = this.upgrades.dew;
    const hubRange = this.hub.dewRange;
    const mirrorRange = 180 + (dewLvl - 1) * 24;

    const candidates = [];
    for (const e of this.enemies) {
      if (e.hijacked) continue;
      const path = this.findDewPath(e, hubRange, mirrorRange);
      if (!path) continue;
      const prio =
        dist(e.x, e.y, this.hub.x, this.hub.y) -
        (e.type === 'missile' ? 240 : path.viaRelay ? -40 : 0);
      candidates.push({ enemy: e, path, prio });
    }
    candidates.sort((a, b) => a.prio - b.prio);

    if (candidates.length === 0) return;

    const { enemy: target, path } = candidates[0];
    const dmg = 20 + (dewLvl - 1) * 9;
    this.fireLaserBeam(path.points, false);
    if (path.viaRelay) {
      this.impulses.push({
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
    this.hub.dewCooldown = Math.max(0.58, 1.9 - (dewLvl - 1) * 0.34);
    if (target.hp <= 0) {
      this.killEnemy(target, 'dew');
    } else {
      this.audio?.playLaserSoft();
    }
  }

  updateMeshGraph() {
    const nodes = [
      { id: this.hub.id, x: this.hub.x, y: this.hub.y, kind: 'hub' },
      ...this.relays.map((r) => ({ id: r.id, x: r.x, y: r.y, kind: 'relay' })),
      ...this.drones
        .filter((d) => d.state !== 'REARM')
        .map((d) => ({ id: d.id, x: d.x, y: d.y, kind: 'drone', airframe: d.airframe })),
    ];

    const edges = [];
    for (const r of this.relays) {
      edges.push({
        ax: this.hub.x,
        ay: this.hub.y,
        bx: r.x,
        by: r.y,
        kind: r.retrofits.mirror ? 'optical' : 'backbone',
      });
    }
    for (let i = 0; i < this.relays.length; i++) {
      for (let j = i + 1; j < this.relays.length; j++) {
        if (dist(this.relays[i].x, this.relays[i].y, this.relays[j].x, this.relays[j].y) <= 460) {
          edges.push({
            ax: this.relays[i].x,
            ay: this.relays[i].y,
            bx: this.relays[j].x,
            by: this.relays[j].y,
            kind: 'backbone',
          });
        }
      }
    }
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      if (a.kind !== 'drone') continue;
      let links = 0;
      for (let j = 0; j < nodes.length && links < 2; j++) {
        if (i === j) continue;
        const b = nodes[j];
        const maxD = b.kind === 'drone' ? (a.airframe === 'spectre' ? 210 : 165) : 260;
        if (dist(a.x, a.y, b.x, b.y) <= maxD) {
          edges.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y, kind: 'tactical' });
          links++;
        }
      }
    }
    this.meshEdges = edges;
  }

  recordTrail(entity, dt, maxLen) {
    entity.trailAccum += dt;
    if (entity.trailAccum >= 0.06) {
      entity.trailAccum = 0;
      entity.trail.push({ x: entity.x, y: entity.y });
      if (entity.trail.length > maxLen) entity.trail.shift();
    }
  }

  updateEffects(dt) {
    for (let i = this.beams.length - 1; i >= 0; i--) {
      this.beams[i].life -= dt;
      if (this.beams[i].life <= 0) this.beams.splice(i, 1);
    }
    for (let i = this.wormArcs.length - 1; i >= 0; i--) {
      this.wormArcs[i].life -= dt;
      if (this.wormArcs[i].life <= 0) this.wormArcs.splice(i, 1);
    }
    for (let i = this.impulses.length - 1; i >= 0; i--) {
      this.impulses[i].life -= dt;
      if (this.impulses[i].life <= 0) this.impulses.splice(i, 1);
    }
    for (let i = this.floaters.length - 1; i >= 0; i--) {
      const f = this.floaters[i];
      f.life -= dt;
      f.y -= dt * 16;
      if (f.life <= 0) this.floaters.splice(i, 1);
    }
    for (let i = this.debris.length - 1; i >= 0; i--) {
      this.debris[i].life -= dt;
      if (this.debris[i].life <= 0) this.debris.splice(i, 1);
    }
  }
}
