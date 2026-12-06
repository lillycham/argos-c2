// ARGOS // OS — Presentation layer: turns simulation events into logs, alerts, floaters,
// impulses, beams, debris, screen shake and the RF spectrum trace. Reads the simulation,
// never changes it. The renderer and HUD draw from this object. Its randomness is cosmetic
// (Math.random), separate from the simulation's seeded stream.

import { RELAY_RETROFITS } from './config.js';
import { cyberStats } from './rules.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const pad2 = (n) => String(n).padStart(2, '0');

const DENIAL_ALERTS = {
  'no-uplink': ['NO UPLINK', 'TARGET OUTSIDE SENSOR MESH — DEPLOY RELAY OR V-03 SPECTRE', 2.8],
  'no-exploit': ['NO EXPLOIT', 'NO VULNERABLE DATALINKS IN RETICLE (LV.2=EW, LV.3=CARRIER)', 2.8],
  'too-close': ['TOO CLOSE', 'DEPLOY SENTRY RELAY OUTSIDE INNER HUB PERIMETER', 2.4],
  overlap: ['OVERLAP', 'MAINTAIN SPACING BETWEEN SENTRY RELAY NODES', 2.4],
  'out-of-arc': ['OUT OF ARC', 'NO TRACKS IN HUB OR OPTICAL-MIRROR RELAY RANGE', 2.6],
  'salvo-locked': ['LOCKED', 'AUTHORIZE ORBITAL SALVO DOCTRINE AT PHASE MILESTONE', 2.6],
};

export class EffectsLayer {
  constructor() {
    this.nextLogId = 1;
    this.clear();
    this.handle = this.handle.bind(this);
  }

  clear() {
    this.logs = [];
    this.alert = null;
    this.floaters = [];
    this.impulses = [];
    this.beams = [];
    this.wormArcs = [];
    this.debris = [];
    this.screenShake = 0;
    this.spectrumHistory = new Array(48).fill(0.14);
    this.noiseHistory = new Array(48).fill(0.08);
    this.spectrumSampleAccum = 0;
  }

  // ---- Primitives ----

  log(level, text, t) {
    const mins = pad2(Math.floor(t / 60));
    const secs = pad2(Math.floor(t % 60));
    const tenths = Math.floor((t % 1) * 10);
    this.logs.unshift({ id: this.nextLogId++, time: `${mins}:${secs}.${tenths}`, level, text });
    if (this.logs.length > 42) this.logs.length = 42;
  }

  triggerAlert(code, text, severity = 'warn', duration = 3.8) {
    this.alert = { code, text, severity, timer: duration, maxTimer: duration };
  }

  addFloater(x, y, text, tone = 'neutral') {
    this.floaters.push({ x, y, text, tone, life: 1.45, maxLife: 1.45 });
    if (this.floaters.length > 36) this.floaters.shift();
  }

  impulse(x, y, r, maxR, life, kind) {
    this.impulses.push({ x, y, r, maxR, life, maxLife: life, kind });
  }

  beam(points, heavy) {
    const life = heavy ? 0.36 : 0.24;
    this.beams.push({ points, heavy, life, maxLife: life });
  }

  shake(amount) {
    this.screenShake = Math.max(this.screenShake, amount);
  }

  // ---- Per-frame update ----

  // Called once per rendered frame with real elapsed seconds. Effects age in game time, so
  // they freeze while paused and slow down under tactical dilation.
  update(sim, frameDt) {
    if (sim.paused) return;
    this.ageEffects(frameDt * sim.timeScale());
    if (this.screenShake > 0) this.screenShake = Math.max(0, this.screenShake - frameDt * 22);
    if (this.alert) {
      this.alert.timer -= frameDt;
      if (this.alert.timer <= 0) this.alert = null;
    }
    if (sim.mode !== 'victory' && sim.mode !== 'defeat') this.sampleSpectrum(sim, frameDt);
  }

  ageEffects(dt) {
    const age = (list) => {
      for (let i = list.length - 1; i >= 0; i--) {
        list[i].life -= dt;
        if (list[i].life <= 0) list.splice(i, 1);
      }
    };
    age(this.beams);
    age(this.wormArcs);
    age(this.impulses);
    for (const f of this.floaters) f.y -= dt * 16;
    age(this.floaters);
    age(this.debris);
  }

  sampleSpectrum(sim, rawDt) {
    this.spectrumSampleAccum += rawDt;
    if (this.spectrumSampleAccum < 0.18) return;
    this.spectrumSampleAccum = 0;
    const activeHostiles = sim.enemies.filter((e) => !e.hijacked).length;
    const activeJammers = sim.enemies.filter((e) => !e.hijacked && e.type === 'jammer' && e.jamDisabled <= 0).length;
    const sig = clamp(
      0.16 +
        activeHostiles * 0.032 +
        sim.ewFields.length * 0.22 +
        sim.cyberOps.length * 0.25 +
        (Math.random() - 0.5) * 0.14,
      0.08,
      0.96
    );
    const noise = clamp(
      0.08 + activeJammers * 0.26 + sim.ewFields.length * 0.12 + Math.random() * 0.08,
      0.05,
      0.92
    );
    this.spectrumHistory.push(sig);
    this.spectrumHistory.shift();
    this.noiseHistory.push(noise);
    this.noiseHistory.shift();
  }

  // ---- Event dispatch ----

  handle(ev, sim) {
    const h = HANDLERS[ev.type];
    if (h) h(this, ev, sim);
  }
}

const HANDLERS = {
  // Lifecycle
  reset: (fx, ev, sim) => {
    fx.clear();
    fx.log('SYS', `ARGOS // OS INITIALIZED — ${sim.scenario.sector}`, ev.t);
    fx.log('SYS', `3 FLIGHTS ONLINE (${sim.drones.length} UAS) // ${sim.relays.length} SENTRY RELAYS`, ev.t);
    if (sim.mode === 'playing') {
      fx.log('OPS', `OPERATION ${sim.scenario.name} COMMENCING. DRAG A/B/C PINS TO POSITION FLIGHTS.`, ev.t);
    }
  },
  endless: (fx, ev) => fx.log('OPS', 'ENDLESS ESCALATION AUTHORIZED — HOSTILE TEMPO UNBOUNDED.', ev.t),
  denied: (fx, ev) => {
    const a = DENIAL_ALERTS[ev.reason];
    if (a) fx.triggerAlert(a[0], a[1], 'warn', a[2]);
    else if (ev.reason === 'mesh-cap') {
      fx.triggerAlert('MESH CAP', `MAXIMUM ${ev.max} SENTRY RELAY NODES ACTIVE IN SECTOR`, 'warn', 2.4);
    }
  },

  // Flights
  'roe-changed': (fx, ev) => fx.log('OPS', `FLIGHT ${ev.flight.id} ROE → ${ev.roe.id} (${ev.roe.desc})`, ev.t),
  'anchor-moved': (fx, ev) => fx.impulse(ev.flight.x, ev.flight.y, 10, 48, 0.35, 'lock'),
  'anchor-repositioned': (fx, ev) => fx.log('OPS', `FLIGHT ${ev.flightId} CAP ANCHOR REPOSITIONED`, ev.t),
  'drone-reassigned': (fx, ev) => fx.log('OPS', `${ev.drone.id} REASSIGNED → FLIGHT ${ev.flightId}`, ev.t),
  'wings-rebalanced': (fx, ev, sim) => {
    for (const fl of sim.flights) fx.impulse(fl.x, fl.y, 8, 44, 0.4, 'lock');
    const m = ev.moved;
    fx.log('OPS', `WINGS REBALANCED (${ev.counts}) — ${m} AIRFRAME${m === 1 ? '' : 'S'} REASSIGNED`, ev.t);
  },

  // Assets
  'relay-deployed': (fx, ev) => {
    const r = ev.relay;
    fx.impulse(r.x, r.y, 8, r.sensorRadius, 0.75, 'relay');
    fx.addFloater(r.x, r.y - 16, `${r.id} ONLINE`, 'friendly');
    fx.log('SYS', `${r.id} DEPLOYED — CLICK NODE TO FIT OPTICAL / FARP / ECCM`, ev.t);
  },
  'relay-retrofit': (fx, ev) => {
    const { relay, retrofitId } = ev;
    const def = RELAY_RETROFITS[retrofitId];
    const mirror = retrofitId === 'mirror';
    fx.impulse(relay.x, relay.y, 8, mirror ? def.bounceRange : 78, 0.6, mirror ? 'mirror' : 'relay');
    fx.addFloater(relay.x, relay.y - 20, `${def.tag} INSTALLED`, 'friendly');
    fx.log('SYS', `${relay.id} RETROFIT COMPLETE: ${def.name}`, ev.t);
  },
  'drone-commissioned': (fx, ev, sim) => {
    const d = ev.drone;
    fx.addFloater(sim.hub.x, sim.hub.y - 24, `${d.id} → ${d.flightId}`, 'friendly');
    fx.log('OPS', `COMMISSIONED ${d.id} (${ev.def.name}) ASSIGNED TO FLIGHT ${d.flightId}`, ev.t);
  },
  upgrade: (fx, ev) => {
    const lvl = ev.level;
    if (ev.id === 'ai') {
      fx.log('SYS', `SWARM AUTONOMY → LV.${lvl} (PN KINEMATICS & MAGAZINES ENHANCED)`, ev.t);
    } else if (ev.id === 'cyber') {
      const note =
        lvl === 2
          ? 'DECOY-EW CIPHER BREAK ENABLED'
          : lvl === 3
            ? 'CARRIER-H BAY DISRUPTION ENABLED'
            : `+${cyberStats(lvl).hops} WORM HOPS`;
      fx.log('CYB', `ZERO-DAY SUITE → LV.${lvl} (${note})`, ev.t);
    } else if (ev.id === 'dew') {
      fx.log('SYS', `AEGIS DEW ARRAY → LV.${lvl} (CIWS & OPTICAL MIRROR OUTPUT BOOSTED)`, ev.t);
    }
  },
  repair: (fx, ev, sim) => {
    fx.addFloater(sim.hub.x, sim.hub.y - 26, `+${ev.hubHp}% INTEGRITY`, 'friendly');
    fx.log('SYS', 'PERIMETER STRUCTURAL REPAIR COMPLETE — HUB & RELAYS REINFORCED', ev.t);
  },
  'early-scramble': (fx, ev, sim) => {
    fx.addFloater(sim.hub.x, sim.hub.y - 30, `+${ev.bonus} REQ EARLY`, 'friendly');
    fx.log('OPS', `EARLY SCRAMBLE AUTHORIZED (+${ev.bonus} REQ BONUS)`, ev.t);
  },

  // Player weapons
  'intercept-tasked': (fx, ev) => {
    const { enemy, drones } = ev;
    fx.impulse(enemy.x, enemy.y, 28, 8, 0.38, 'lock');
    if (drones.length > 0) {
      fx.addFloater(enemy.x, enemy.y - 16, `LOCK [${drones.map((d) => d.id).join(',')}]`, 'friendly');
      fx.log('OPS', `SCRAMBLED ${drones.map((d) => d.id).join(', ')} → ${enemy.id} (${enemy.code})`, ev.t);
    }
  },
  'ew-burst': (fx, ev) => fx.impulse(ev.field.x, ev.field.y, 10, ev.field.r, 0.55, 'ew'),
  'ew-hit': (fx, ev) => {
    const label = ev.effect === 'suppressed' ? 'EW SUPPRESSED' : 'INS DEFLECTED';
    fx.addFloater(ev.enemy.x, ev.enemy.y - 14, label, 'ew');
  },
  'ew-burst-done': (fx, ev) => {
    const tail = ev.shredded ? `, ${ev.shredded} FPV SHREDDED` : '';
    fx.log('EW', `PULSAR HPM BURST — ${ev.stunned} TRACKS DISRUPTED${tail}`, ev.t);
  },
  'worm-launched': (fx, ev) => fx.log('CYB', `PHANTOM WORM INIT: ${ev.op.exploitLabel}`, ev.t),
  'iff-flipped': (fx, ev) => fx.addFloater(ev.enemy.x, ev.enemy.y - 14, 'IFF FLIPPED', 'hijacked'),
  'worm-hop': (fx, ev) => {
    fx.wormArcs.push({ x1: ev.from.x, y1: ev.from.y, x2: ev.to.x, y2: ev.to.y, life: 1.15, maxLife: 1.15 });
  },
  'carrier-rooted': (fx, ev) => fx.addFloater(ev.carrier.x, ev.carrier.y - 20, 'POD BAY ROOTED', 'hijacked'),
  'worm-complete': (fx, ev) => {
    const { op, flipped, spoofed, rooted, sigint } = ev;
    if (sigint > 0) fx.addFloater(op.x, op.y - 28, `+${sigint} REQ SIGINT`, 'hijacked');
    fx.impulse(op.x, op.y, 12, op.r * 1.25, 0.65, 'cyber');
    fx.log(
      'CYB',
      `WORM PROPAGATED: ${flipped} FLIPPED${spoofed ? `, ${spoofed} GPS-SPOOFED` : ''}${rooted ? `, ${rooted} CARRIER ROOTED` : ''} (+${sigint} REQ)`,
      ev.t
    );
    fx.triggerAlert('MESH COMPROMISE', `${flipped} UNITS HIJACKED · ${spoofed} SPOOFED · +${sigint} REQ`, 'cyber', 3.4);
  },
  'dew-beam': (fx, ev) => {
    fx.beam(ev.points, ev.heavy);
    if (ev.viaRelay) {
      const r = ev.viaRelay;
      if (ev.heavy) fx.impulse(r.x, r.y, 6, 32, 0.35, 'mirror');
      else fx.impulse(r.x, r.y, 4, 22, 0.25, 'mirror');
    }
  },
  'dew-damage': (fx, ev) => fx.addFloater(ev.enemy.x, ev.enemy.y - 12, `-${ev.damage} DEW`, 'friendly'),
  'dew-sweep': (fx, ev, sim) => {
    fx.impulse(sim.hub.x, sim.hub.y, 22, ev.hubRange, 0.42, 'dew');
    fx.log(
      'OPS',
      `AEGIS DEW SWEEP — ${ev.locks} LOCKS${ev.bounced ? ` (${ev.bounced} MIRROR-BOUNCED)` : ''}${ev.kills ? `, ${ev.kills} SPLASHED` : ''}`,
      ev.t
    );
  },

  // Drone & missile strikes
  'flak-burst': (fx, ev) => fx.impulse(ev.x, ev.y, 6, ev.radius, 0.36, 'flak'),
  strike: (fx, ev) => {
    const { target } = ev;
    if (ev.weapon === 'missile') fx.impulse(target.x, target.y, 3, 16, 0.22, 'lock');
    else fx.impulse(target.x, target.y, 3, 18, 0.25, 'lock');
    if (!ev.lethal) {
      const yOff = ev.weapon === 'missile' ? 10 : 11;
      fx.addFloater(target.x, target.y - yOff, `-${ev.damage}`, 'friendly');
    }
  },

  // Hostiles
  contact: (fx, ev) => {
    const { enemy } = ev;
    if (enemy.type === 'missile') {
      fx.triggerAlert('TERMINAL VECTOR', `${enemy.id} SUPERSONIC CRUISE DETECTED — INTERCEPT IMMEDIATELY`, 'danger', 4.2);
      fx.log('WARN', `HIGH-SPEED TRACK ${enemy.id} [STRIKE-M] LOCKED ON COMMAND HUB`, ev.t);
    } else if (enemy.type === 'carrier') {
      fx.triggerAlert('HALE CONTACT', `${enemy.id} STEALTH MOTHERSHIP ENTERING PERIMETER`, 'danger', 4.2);
      fx.log('WARN', `HEAVY CONTACT ${enemy.id} [CARRIER-H] DEPLOYING SWARM PODS`, ev.t);
    } else if (enemy.type === 'jammer') {
      fx.log('EW', `RF DENIAL EMITTER ${enemy.id} [DECOY-EW] DETECTED IN SECTOR`, ev.t);
    } else if (enemy.type === 'sead') {
      fx.triggerAlert('SEAD HUNTER', `${enemy.id} [SEAD-R] LOCKING ONTO FORWARD RELAY NODES`, 'danger', 3.6);
      fx.log('WARN', `ANTI-RADIATION TRACK ${enemy.id} [SEAD-R] HUNTING RELAY MESH`, ev.t);
    }
  },
  'pod-launch': (fx, ev) => fx.addFloater(ev.carrier.x, ev.carrier.y - 18, 'SWARM POD LAUNCHED', 'hostile'),
  'rogue-hit': (fx, ev) => {
    fx.addFloater(ev.prey.x, ev.prey.y - 12, `ROGUE HIT -${ev.damage}`, 'hijacked');
    fx.impulse(ev.prey.x, ev.prey.y, 4, 26, 0.35, 'cyber');
  },
  kill: (fx, ev) => {
    const { enemy, cause } = ev;
    const colorKind = cause === 'ew' ? 'ew' : cause === 'cyber' ? 'hijacked' : cause === 'flak' ? 'flak' : 'kill';
    const maxR = enemy.type === 'carrier' ? 56 : enemy.type === 'missile' ? 40 : 24;
    fx.impulse(enemy.x, enemy.y, 4, maxR, 0.48, colorKind);

    fx.debris.push({
      x: enemy.x,
      y: enemy.y,
      rot: Math.random() * Math.PI * 2,
      life: 14,
      maxLife: 14,
      size: enemy.radius * 1.4,
    });
    if (fx.debris.length > 48) fx.debris.shift();

    if (!enemy.hijacked) {
      const label =
        cause === 'ew' ? `EW KILL +${enemy.reward}` : cause === 'flak' ? `FLAK +${enemy.reward}` : `SPLASH +${enemy.reward}`;
      fx.addFloater(enemy.x, enemy.y - 10, label, cause === 'ew' || cause === 'flak' ? 'ew' : 'friendly');
    }

    if (enemy.type === 'carrier' || enemy.type === 'missile') {
      fx.shake(enemy.type === 'carrier' ? 7 : 4.5);
      fx.log('OPS', `HIGH-VALUE SPLASH: ${enemy.id} [${enemy.code}] NEUTRALIZED (+${enemy.reward} REQ)`, ev.t);
    }
  },
  impact: (fx, ev) => {
    const { enemy: e, target } = ev;
    fx.shake(e.type === 'missile' ? 10 : 5);
    fx.impulse(target.x, target.y, 8, 52, 0.55, 'breach');
    fx.addFloater(target.x, target.y - 20, `IMPACT -${e.damage}`, 'hostile');
    if (target.kind === 'relay') {
      if (ev.destroyed) {
        fx.log('WARN', `${target.id} DESTROYED — SENSOR MESH DEGRADED`, ev.t);
        fx.triggerAlert('NODE LOST', `${target.id} OFFLINE — RADAR BLIND SPOT CREATED`, 'danger', 3.4);
      } else {
        fx.log('WARN', `${target.id} HIT BY ${e.id} (-${e.damage} HP)`, ev.t);
      }
    } else {
      fx.log('WARN', `PERIMETER BREACH: ${e.id} [${e.code}] IMPACTED HUB (-${e.damage}%)`, ev.t);
    }
  },
  defeat: (fx, ev) => fx.log('WARN', 'COMMAND HUB INTEGRITY CRITICAL — C2 LINK SEVERED', ev.t),
  'hull-critical': (fx, ev) =>
    fx.triggerAlert('HULL CRITICAL', `COMMAND HUB INTEGRITY AT ${Math.round(ev.hp)}%`, 'danger', 3.5),

  // Waves
  'phase-start': (fx, ev) => {
    const label = pad2(ev.wave);
    fx.log('OPS', `PHASE ${label} ACTIVE — ${ev.count} HOSTILE CONTACTS INBOUND`, ev.t);
    fx.triggerAlert(`PHASE ${label}`, `${ev.count} UNIDENTIFIED AIRCRAFT ENTERING SECTOR`, 'info', 3.4);
  },
  'phase-clear': (fx, ev, sim) => {
    fx.log('OPS', `PHASE ${pad2(ev.wave)} CLEARED — +${ev.bonus} REQ ALLOCATED`, ev.t);
    fx.addFloater(sim.hub.x, sim.hub.y - 34, `PHASE CLEARED +${ev.bonus} REQ`, 'friendly');
  },
  'doctrine-offer': (fx, ev) => {
    fx.log('SYS', `MILESTONE PHASE ${pad2(ev.wave)} — DOCTRINE AUTHORIZATION AVAILABLE`, ev.t);
  },
  'doctrine-chosen': (fx, ev) => {
    fx.log('SYS', `DOCTRINE AUTHORIZED: ${ev.doctrine.name} (${ev.doctrine.tag})`, ev.t);
    fx.triggerAlert('DOCTRINE ACTIVE', `${ev.doctrine.name} — ${ev.doctrine.desc}`, 'info', 3.8);
  },
  'orbital-salvo': (fx, ev) => {
    fx.shake(7.5);
    fx.impulse(ev.x, ev.y, 14, ev.radius, 0.58, 'flak');
    fx.impulse(ev.x, ev.y, 6, ev.radius * 0.65, 0.42, 'dew');
    fx.addFloater(ev.x, ev.y - 18, `ORBITAL SALVO (${ev.kills} SPLASH)`, 'friendly');
    fx.log('OPS', `ORBITAL KINETIC SALVO IMPACT — ${ev.hits} HITS, ${ev.kills} SPLASHED`, ev.t);
  },
  victory: (fx, ev, sim) => fx.log('SYS', `OPERATION ${sim.scenario.name} COMPLETE — AIRSPACE SECURED`, ev.t),
};
