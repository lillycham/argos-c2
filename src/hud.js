// ARGOS // OS — Reactive C2 HUD, Flight Command, Airframes & Relay Retrofit Inspector

import {
  TOOLS,
  DOCTRINES,
  SCENARIOS,
  ENEMY_CLASSES,
  AIRFRAME_CLASSES,
  FLIGHT_DEFS,
  FLIGHT_ROES,
  RELAY_RETROFITS,
  WORLD,
} from './config.js';
import { canHijack as canWormTarget, getAirframeDefs, getUpgradeDefs, hasDoctrine } from './rules.js';

const AIRFRAME_ROLES_SHORT = {
  anvil: 'KINETIC',
  hornet: 'AIRBURST',
  spectre: 'HALE ISR',
  vanguard: 'ARSENAL',
};

export class HudController {
  constructor(sim, fx, audio, actions) {
    this.sim = sim;
    this.fx = fx;
    this.audio = audio;
    this.actions = actions;
    this.selectedScenarioId = SCENARIOS[0].id;
    this.lastLogHeadId = -1;
    this.lastEndMode = null;
    this.lastDoctrineKey = null;
    this.lastInspectorKey = null;
    this.airframeEls = new Map();
    this.upgradeEls = new Map();
    this.flightEls = new Map();
    this.fleetEls = new Map();

    this.els = {
      sectorLabel: document.getElementById('sector-label'),
      integrity: document.getElementById('metric-integrity'),
      barIntegrity: document.getElementById('bar-integrity'),
      bw: document.getElementById('metric-bw'),
      barBw: document.getElementById('bar-bw'),
      req: document.getElementById('metric-req'),
      wave: document.getElementById('metric-wave'),
      kills: document.getElementById('metric-kills'),
      threat: document.getElementById('metric-threat'),
      btnSlowmo: document.getElementById('btn-slowmo'),
      slowmoLabel: document.getElementById('slowmo-label'),
      btnPause: document.getElementById('btn-pause'),
      pauseLabel: document.getElementById('pause-label'),
      btnAudio: document.getElementById('btn-audio'),
      audioLabel: document.getElementById('audio-label'),
      btnTheme: document.getElementById('btn-theme'),
      themeLabel: document.getElementById('theme-label'),
      btnHelp: document.getElementById('btn-help'),
      toolList: document.getElementById('tool-list'),
      airframeGrid: document.getElementById('airframe-grid'),
      upgradeList: document.getElementById('upgrade-list'),
      fleetCapTag: document.getElementById('fleet-cap-tag'),
      nextWaveTag: document.getElementById('next-wave-tag'),
      waveFill: document.getElementById('wave-fill'),
      waveStatusText: document.getElementById('wave-status-text'),
      btnNextWave: document.getElementById('btn-next-wave'),
      coordTl: document.getElementById('coord-tl'),
      clockUtc: document.getElementById('clock-utc'),
      cursorReadout: document.getElementById('cursor-readout'),
      modeStrip: document.getElementById('mode-strip'),
      modeName: document.getElementById('mode-name'),
      modeHint: document.getElementById('mode-hint'),
      tacticalAlert: document.getElementById('tactical-alert'),
      alertCode: document.getElementById('alert-code'),
      alertText: document.getElementById('alert-text'),
      inspectorId: document.getElementById('inspector-id'),
      inspectorBody: document.getElementById('inspector-body'),
      meshHealthTag: document.getElementById('mesh-health-tag'),
      spectrumLine: document.getElementById('spectrum-line'),
      spectrumNoise: document.getElementById('spectrum-noise'),
      specLinks: document.getElementById('spec-links'),
      specTracks: document.getElementById('spec-tracks'),
      specJam: document.getElementById('spec-jam'),
      wingReadyTag: document.getElementById('wing-ready-tag'),
      btnRebalance: document.getElementById('btn-rebalance'),
      flightBar: document.getElementById('flight-bar'),
      fleetMatrix: document.getElementById('fleet-matrix'),
      eventLog: document.getElementById('event-log'),
      overlayStart: document.getElementById('overlay-start'),
      scenarioGrid: document.getElementById('scenario-grid'),
      btnLaunch: document.getElementById('btn-launch-mission'),
      startThemeDay: document.getElementById('start-theme-day'),
      startThemeNight: document.getElementById('start-theme-night'),
      overlayEnd: document.getElementById('overlay-end'),
      endEyebrow: document.getElementById('end-eyebrow'),
      endTitle: document.getElementById('end-title'),
      endSummary: document.getElementById('end-summary'),
      aarGrid: document.getElementById('aar-grid'),
      btnEndless: document.getElementById('btn-continue-endless'),
      btnRestart: document.getElementById('btn-restart-mission'),
      overlayHelp: document.getElementById('overlay-help'),
      btnCloseHelp: document.getElementById('btn-close-help'),
      overlayDoctrine: document.getElementById('overlay-doctrine'),
      docEyebrow: document.getElementById('doc-eyebrow'),
      doctrineGrid: document.getElementById('doctrine-grid'),
    };

    this.buildStaticControls();
    this.bindEvents();
  }

  buildStaticControls() {
    // 1. Tactical tools
    this.els.toolList.innerHTML = TOOLS.map((t) => {
      const costText =
        t.costType === 'free' ? 'FREE' : t.costType === 'bw' ? `${t.cost} BW` : `${t.cost} REQ`;
      return `
        <button class="tool-btn" data-tool="${t.id}">
          <div class="tool-top">
            <span class="tool-name-wrap">
              <span class="kbd">${t.key}</span>
              <span class="tool-name">${t.name}</span>
            </span>
            <span class="tool-cost ${t.costType}" data-role="cost">${costText}</span>
          </div>
          <div class="tool-desc">${t.desc}</div>
          <div class="tool-cd-bar" data-role="cd" style="width:0%"></div>
        </button>
      `;
    }).join('');

    // 2. Persistent 2×2 Airframe Commissioning Grid
    const initAirframes = getAirframeDefs(this.sim);
    this.els.airframeGrid.innerHTML = initAirframes
      .map(
        (af) => `
        <button class="airframe-btn" data-airframe="${af.id}" title="${af.desc}" disabled>
          <div class="af-top">
            <span class="af-name">${af.name}</span>
            <span class="af-count" data-role="count">×${af.count}</span>
          </div>
          <div class="af-bot">
            <span class="af-role">${AIRFRAME_ROLES_SHORT[af.id]}</span>
            <span class="af-cost" data-role="cost">${af.cost}R</span>
          </div>
        </button>`
      )
      .join('');
    this.airframeEls.clear();
    for (const btn of this.els.airframeGrid.querySelectorAll('.airframe-btn')) {
      this.airframeEls.set(btn.dataset.airframe, {
        btn,
        count: btn.querySelector('[data-role="count"]'),
        cost: btn.querySelector('[data-role="cost"]'),
      });
    }

    // 3. Persistent Doctrine Upgrade buttons
    const initialUpgrades = getUpgradeDefs(this.sim);
    this.els.upgradeList.innerHTML = initialUpgrades
      .map(
        (u) => `
        <button class="upgrade-btn" data-upgrade="${u.id}" disabled>
          <div class="upgrade-top">
            <span><span class="upgrade-name">${u.name}</span><span class="upgrade-tag" data-role="tag">${u.tag}</span></span>
            <span class="upgrade-cost" data-role="cost">${u.cost} REQ</span>
          </div>
          <div class="upgrade-desc">${u.desc}</div>
        </button>`
      )
      .join('');
    this.upgradeEls.clear();
    for (const btn of this.els.upgradeList.querySelectorAll('.upgrade-btn')) {
      this.upgradeEls.set(btn.dataset.upgrade, {
        btn,
        tag: btn.querySelector('[data-role="tag"]'),
        cost: btn.querySelector('[data-role="cost"]'),
      });
    }

    // 4. Persistent Flight Command Bar (ALPHA / BRAVO / CHARLIE)
    this.els.flightBar.innerHTML = FLIGHT_DEFS.map(
      (f) => `
      <div class="flight-card" data-flight="${f.id}" title="Select Flight ${f.id} [${f.hotkey}] — new drones commission here">
        <div class="flight-card-top">
          <span class="flight-name">${f.badge} · ${f.id}</span>
          <span class="kbd">${f.hotkey}</span>
        </div>
        <div class="flight-card-bot">
          <span class="flight-cnt" data-role="cnt">0 UAS</span>
          <button class="flight-roe-btn" data-roe-flight="${f.id}" title="Cycle Flight Rules of Engagement">SEC</button>
        </div>
      </div>`
    ).join('');
    this.flightEls.clear();
    for (const card of this.els.flightBar.querySelectorAll('.flight-card')) {
      this.flightEls.set(card.dataset.flight, {
        card,
        cnt: card.querySelector('[data-role="cnt"]'),
        roeBtn: card.querySelector('.flight-roe-btn'),
      });
    }

    // 5. Scenario selector cards
    this.els.scenarioGrid.innerHTML = SCENARIOS.map(
      (sc, idx) => `
      <button class="scenario-card ${idx === 0 ? 'selected' : ''}" data-scenario="${sc.id}">
        <div class="sc-head">
          <span>${sc.code}</span>
          <span class="sc-diff">${sc.difficulty}</span>
        </div>
        <div class="sc-name">${sc.name}</div>
        <div class="sc-desc">${sc.desc}</div>
      </button>
    `
    ).join('');
  }

  bindEvents() {
    this.els.toolList.addEventListener('click', (e) => {
      const btn = e.target.closest('.tool-btn');
      if (btn) this.actions.selectTool(btn.dataset.tool);
    });

    this.els.airframeGrid.addEventListener('click', (e) => {
      const btn = e.target.closest('.airframe-btn');
      if (btn && !btn.disabled) this.actions.commissionAirframe(btn.dataset.airframe);
    });

    this.els.upgradeList.addEventListener('click', (e) => {
      const btn = e.target.closest('.upgrade-btn');
      if (btn && !btn.disabled) this.actions.buyUpgrade(btn.dataset.upgrade);
    });

    this.els.flightBar.addEventListener('click', (e) => {
      const roeBtn = e.target.closest('.flight-roe-btn');
      if (roeBtn) {
        this.actions.cycleFlightRoe(roeBtn.dataset.roeFlight);
        return;
      }
      const card = e.target.closest('.flight-card');
      if (card) this.actions.selectFlight(card.dataset.flight);
    });

    this.els.fleetMatrix.addEventListener('click', (e) => {
      const pill = e.target.closest('.drone-pill');
      if (pill) this.actions.selectEntity(pill.dataset.droneId);
    });

    this.els.inspectorBody.addEventListener('click', (e) => {
      const retroBtn = e.target.closest('[data-relay-retro]');
      if (retroBtn && !retroBtn.disabled) {
        this.actions.retrofitRelay(retroBtn.dataset.relayId, retroBtn.dataset.relayRetro);
        return;
      }
      const flBtn = e.target.closest('[data-assign-flight]');
      if (flBtn) {
        this.actions.assignDroneFlight(flBtn.dataset.droneId, flBtn.dataset.assignFlight);
        return;
      }
      const btn = e.target.closest('[data-insp-action]');
      if (!btn) return;
      this.actions.inspectorAction(btn.dataset.inspAction, btn.dataset.entityId);
    });

    this.els.scenarioGrid.addEventListener('click', (e) => {
      const card = e.target.closest('.scenario-card');
      if (!card) return;
      this.selectedScenarioId = card.dataset.scenario;
      for (const el of this.els.scenarioGrid.querySelectorAll('.scenario-card')) {
        el.classList.toggle('selected', el.dataset.scenario === this.selectedScenarioId);
      }
      const sc = SCENARIOS.find((s) => s.id === this.selectedScenarioId);
      if (sc) this.actions.previewScenario(sc);
    });

    this.els.btnLaunch.addEventListener('click', () => {
      const sc = SCENARIOS.find((s) => s.id === this.selectedScenarioId) || SCENARIOS[0];
      this.els.overlayStart.classList.add('hidden');
      this.actions.startOperation(sc);
    });

    this.els.startThemeDay.addEventListener('click', () => this.actions.setTheme('day'));
    this.els.startThemeNight.addEventListener('click', () => this.actions.setTheme('night'));

    this.els.btnSlowmo.addEventListener('click', () => this.actions.toggleSlowMo());
    this.els.btnPause.addEventListener('click', () => this.actions.togglePause());
    this.els.btnAudio.addEventListener('click', () => this.actions.toggleAudio());
    this.els.btnTheme.addEventListener('click', () => this.actions.toggleTheme());
    this.els.btnHelp.addEventListener('click', () => this.toggleHelp(true));
    this.els.btnCloseHelp.addEventListener('click', () => this.toggleHelp(false));
    this.els.doctrineGrid.addEventListener('click', (e) => {
      const card = e.target.closest('.doctrine-card');
      if (card) this.actions.chooseDoctrine(card.dataset.doctrine);
    });
    this.els.btnNextWave.addEventListener('click', () => this.actions.scrambleEarly());
    this.els.btnRebalance.addEventListener('click', () => this.actions.rebalanceFlights());
    this.els.btnEndless.addEventListener('click', () => {
      this.els.overlayEnd.classList.add('hidden');
      this.lastEndMode = null;
      this.actions.continueEndless();
    });
    this.els.btnRestart.addEventListener('click', () => {
      this.els.overlayEnd.classList.add('hidden');
      this.lastEndMode = null;
      this.els.overlayStart.classList.remove('hidden');
      this.actions.returnToMenu();
    });
  }

  toggleHelp(show) {
    this.els.overlayHelp.classList.toggle('hidden', !show);
    this.actions.setHelpOpen(show);
  }

  syncThemeUI(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    this.els.themeLabel.textContent = theme === 'day' ? 'DAY' : 'NIGHT';
    this.els.startThemeDay.classList.toggle('active', theme === 'day');
    this.els.startThemeNight.classList.toggle('active', theme === 'night');
  }

  updateCursor(wx, wy, inCanvas) {
    if (!inCanvas) return;
    const sc = this.sim.scenario.coords;
    const lat = (sc.lat + (WORLD.hubY - wy) * 0.0012).toFixed(3);
    const lon = (sc.lon + (wx - WORLD.hubX) * 0.0018).toFixed(3);
    const ns = lat >= 0 ? 'N' : 'S';
    const ew = lon >= 0 ? 'E' : 'W';
    this.els.cursorReadout.textContent = `PTR ${Math.abs(lat).toFixed(3)}°${ns} ${Math.abs(lon).toFixed(3)}°${ew}`;
  }

  sync(uiState) {
    const sim = this.sim;

    // Topbar metrics
    this.els.sectorLabel.textContent = sim.scenario.sector;
    const hpPct = Math.max(0, Math.round((sim.hub.hp / sim.hub.maxHp) * 100));
    this.els.integrity.textContent = `${hpPct}%`;
    this.els.barIntegrity.style.width = `${hpPct}%`;
    this.els.barIntegrity.classList.toggle('low', hpPct < 40);

    const bwPct = Math.round((sim.bw / sim.maxBw) * 100);
    this.els.bw.textContent = `${Math.floor(sim.bw)} / ${sim.maxBw}`;
    this.els.barBw.style.width = `${bwPct}%`;

    this.els.req.textContent = `${Math.floor(sim.req)} REQ`;
    const phaseStr = sim.endless
      ? `${String(sim.wave).padStart(2, '0')} // ∞`
      : `${String(Math.max(1, sim.wave)).padStart(2, '0')} / ${String(sim.totalWaves).padStart(2, '0')}`;
    this.els.wave.textContent = phaseStr;
    this.els.kills.textContent = String(sim.stats.kills).padStart(3, '0');

    const tc = sim.getThreatcon();
    this.els.threat.textContent = tc.label;
    this.els.threat.className = `threat-badge ${tc.level}`;

    // Control button states
    this.els.btnSlowmo.classList.toggle('active', sim.slowMo);
    this.els.slowmoLabel.textContent = sim.slowMo ? '0.2×' : '1.0×';
    this.els.btnPause.classList.toggle('active', sim.paused);
    this.els.pauseLabel.textContent = sim.paused ? 'PAUSED' : 'LIVE';
    this.els.audioLabel.textContent = !this.audio?.enabled
      ? 'MUTED'
      : this.audio.ambientEnabled
        ? 'AUD ON'
        : 'SFX';

    const mins = String(Math.floor(sim.simTime / 60)).padStart(2, '0');
    const secs = String(Math.floor(sim.simTime % 60)).padStart(2, '0');
    const tenths = Math.floor((sim.simTime % 1) * 10);
    this.els.clockUtc.textContent = `MET ${mins}:${secs}.${tenths}`;

    // Active tool strip & left tool buttons
    const activeToolObj = TOOLS.find((t) => t.id === uiState.activeTool) || TOOLS[0];
    this.els.modeStrip.dataset.tool = activeToolObj.id;
    this.els.modeName.textContent =
      activeToolObj.id === 'task'
        ? `FLIGHT ${sim.activeFlightId} [CAP]`
        : `${activeToolObj.name} [${activeToolObj.code}]`;
    this.els.modeHint.textContent = activeToolObj.hint;

    for (const btn of this.els.toolList.querySelectorAll('.tool-btn')) {
      const tid = btn.dataset.tool;
      const tdef = TOOLS.find((t) => t.id === tid);
      const locked = Boolean(tdef.requiresDoctrine && !hasDoctrine(sim.doctrines, tdef.requiresDoctrine));
      btn.classList.toggle('hidden', locked);
      if (locked) continue;

      const cd = sim.toolCooldowns[tid] || 0;
      const canAfford =
        tdef.costType === 'free' ||
        (tdef.costType === 'bw' && sim.bw >= tdef.cost) ||
        (tdef.costType === 'req' && sim.req >= tdef.cost);
      btn.classList.toggle('active', uiState.activeTool === tid);
      btn.classList.toggle('unavailable', cd > 0 || !canAfford);

      const costEl = btn.querySelector('[data-role="cost"]');
      const cdEl = btn.querySelector('[data-role="cd"]');
      if (cd > 0) {
        costEl.textContent = `CD ${cd.toFixed(1)}S`;
        costEl.className = 'tool-cost cd';
        cdEl.style.width = `${Math.min(100, (cd / (tdef.cooldown || 1)) * 100)}%`;
      } else {
        costEl.textContent =
          tdef.costType === 'free' ? 'FREE' : tdef.costType === 'bw' ? `${tdef.cost} BW` : `${tdef.cost} REQ`;
        costEl.className = `tool-cost ${tdef.costType}`;
        cdEl.style.width = '0%';
      }
    }

    // Airframes 2×2 grid (in-place patch)
    this.els.fleetCapTag.textContent = `${String(sim.drones.length).padStart(2, '0')} / ${WORLD.maxFleet} → ${sim.activeFlightId[0]}`;
    const afDefs = getAirframeDefs(sim);
    for (const af of afDefs) {
      const refs = this.airframeEls.get(af.id);
      if (!refs) continue;
      const cantBuy = af.disabled || sim.req < af.cost || sim.mode !== 'playing';
      if (refs.btn.disabled !== cantBuy) refs.btn.disabled = cantBuy;
      const cText = `×${af.count}`;
      if (refs.count.textContent !== cText) refs.count.textContent = cText;
      const costText = af.disabled ? 'CAP' : `${af.cost}R`;
      if (refs.cost.textContent !== costText) refs.cost.textContent = costText;
    }

    // Doctrine Upgrades (in-place patch)
    const upgs = getUpgradeDefs(sim);
    for (const u of upgs) {
      const refs = this.upgradeEls.get(u.id);
      if (!refs) continue;
      const cantBuy = u.disabled || sim.req < u.cost || sim.mode !== 'playing';
      if (refs.btn.disabled !== cantBuy) refs.btn.disabled = cantBuy;
      if (refs.tag.textContent !== u.tag) refs.tag.textContent = u.tag;
      const costText = u.disabled ? 'MAX' : `${u.cost} REQ`;
      if (refs.cost.textContent !== costText) refs.cost.textContent = costText;
    }

    // Phase schedule progress
    if (sim.mode === 'menu') {
      this.els.nextWaveTag.textContent = 'STANDBY';
      this.els.waveFill.style.width = '0%';
      this.els.waveStatusText.textContent = 'Select scenario to deploy';
      this.els.btnNextWave.disabled = true;
    } else if (sim.waveActive) {
      const remHostiles = sim.enemies.filter((e) => !e.hijacked).length + sim.spawnQueue.length;
      const donePct =
        sim.waveTotalEnemies > 0
          ? Math.max(0, Math.min(100, ((sim.waveTotalEnemies - remHostiles) / sim.waveTotalEnemies) * 100))
          : 0;
      this.els.nextWaveTag.textContent = 'ACTIVE';
      this.els.waveFill.style.width = `${donePct}%`;
      this.els.waveStatusText.textContent = `${remHostiles} hostile tracks remaining`;
      this.els.btnNextWave.disabled = true;
    } else {
      const cd = Math.max(0, sim.waveCountdown);
      this.els.nextWaveTag.textContent = `T-${cd.toFixed(1)}S`;
      this.els.waveFill.style.width = `${Math.max(0, (1 - cd / 7.5) * 100)}%`;
      this.els.waveStatusText.textContent = `Next sortie in ${cd.toFixed(1)}s`;
      this.els.btnNextWave.disabled = sim.mode !== 'playing' || cd <= 0.4;
    }

    // Tactical alert toast
    const alert = this.fx.alert;
    if (alert) {
      this.els.tacticalAlert.classList.remove('hidden');
      this.els.tacticalAlert.className = `tactical-alert ${alert.severity}`;
      this.els.alertCode.textContent = alert.code;
      this.els.alertText.textContent = alert.text;
    } else {
      this.els.tacticalAlert.classList.add('hidden');
    }

    this.syncInspector();
    this.syncSpectrum();
    this.syncFlightBar();
    this.syncFleetMatrix();
    this.syncEventLog();

    if ((sim.mode === 'victory' || sim.mode === 'defeat') && this.lastEndMode !== sim.mode) {
      this.lastEndMode = sim.mode;
      this.showEndModal(sim.mode);
    }

    // Milestone Doctrine modal (rebuild cards only when pendingDoctrine changes)
    const pd = sim.pendingDoctrine;
    const docKey = pd ? `${pd.wave}:${pd.choices.join(',')}` : 'none';
    if (this.lastDoctrineKey !== docKey) {
      this.lastDoctrineKey = docKey;
      if (pd) {
        this.els.docEyebrow.textContent = `MILESTONE PHASE ${String(pd.wave).padStart(2, '0')} // DOCTRINE AUTHORIZATION`;
        this.els.doctrineGrid.innerHTML = pd.choices
          .map((id) => {
            const d = DOCTRINES.find((x) => x.id === id);
            if (!d) return '';
            return `
              <button class="doctrine-card" data-doctrine="${d.id}">
                <div class="doc-head"><span>${d.code}</span><span class="doc-tag">${d.tag}</span></div>
                <div class="doc-name">${d.name}</div>
                <div class="doc-desc">${d.desc}</div>
              </button>`;
          })
          .join('');
        this.els.overlayDoctrine.classList.remove('hidden');
      } else {
        this.els.overlayDoctrine.classList.add('hidden');
      }
    }
  }

  syncInspector() {
    const sim = this.sim;
    const entity = sim.getEntityById(sim.hoveredId || sim.selectedId);
    if (!entity) {
      if (this.lastInspectorKey !== 'empty') {
        this.lastInspectorKey = 'empty';
        this.els.inspectorId.textContent = 'NO LOCK';
        this.els.inspectorBody.innerHTML = `<div class="inspector-empty">Hover or click any track, drone, or Relay Node (click a Relay to fit Optical Mirror, FARP, or ECCM retrofits).</div>`;
      }
      return;
    }

    this.els.inspectorId.textContent = entity.id;

    const patchVals = (map) => {
      for (const [k, v] of Object.entries(map)) {
        const el = this.els.inspectorBody.querySelector(`[data-insp-val="${k}"]`);
        if (el && el.textContent !== v) el.textContent = v;
      }
    };

    if (entity.kind === 'enemy') {
      const def = ENEMY_CLASSES[entity.type];
      const kts = Math.round(Math.hypot(entity.vx, entity.vy) * 2.6);
      const dHub = Math.round(Math.hypot(sim.hub.x - entity.x, sim.hub.y - entity.y));
      const tti = (dHub / Math.max(1, Math.hypot(entity.vx, entity.vy))).toFixed(1);
      const unconf = entity.confidence < 0.55 && !entity.hijacked;
      const badgeCls = entity.hijacked ? 'hijacked' : 'hostile';
      const badgeTxt = entity.hijacked ? 'COMPROMISED' : unconf ? 'UNCONFIRMED' : def.code;
      const canHijack = !entity.hijacked && canWormTarget(entity.type, sim.upgrades.cyber);
      const key = `enemy:${entity.id}:${entity.hijacked}:${canHijack}:${unconf}`;

      if (this.lastInspectorKey !== key) {
        this.lastInspectorKey = key;
        this.els.inspectorBody.innerHTML = `
          <div class="insp-title-row">
            <span class="insp-name">${unconf ? 'UNKNOWN CONTACT' : entity.name}</span>
            <span class="insp-badge ${badgeCls}">${badgeTxt}</span>
          </div>
          <div class="insp-role">${entity.hijacked ? 'IFF flipped — hunting OPFOR formation' : def.role}</div>
          <div class="insp-grid">
            <div class="insp-kv"><span class="insp-k">AIRSPEED</span><span class="insp-v" data-insp-val="kts"></span></div>
            <div class="insp-kv"><span class="insp-k">INTEGRITY</span><span class="insp-v" data-insp-val="hp"></span></div>
            <div class="insp-kv"><span class="insp-k">CONFIDENCE</span><span class="insp-v" data-insp-val="conf"></span></div>
            <div class="insp-kv"><span class="insp-k">HUB TTI</span><span class="insp-v" data-insp-val="tti"></span></div>
            <div class="insp-kv"><span class="insp-k">DATALINK</span><span class="insp-v">${def.cipher}</span></div>
            <div class="insp-kv"><span class="insp-k">RCS SIG</span><span class="insp-v">${def.rcs}</span></div>
          </div>
          ${
            !entity.hijacked
              ? `<div class="insp-actions">
                  <button class="insp-action-btn" data-insp-action="intercept" data-entity-id="${entity.id}">TASK INTERCEPT</button>
                  ${canHijack ? `<button class="insp-action-btn" data-insp-action="hijack" data-entity-id="${entity.id}">PHANTOM WORM</button>` : ''}
                </div>`
              : ''
          }
        `;
      }
      patchVals({
        kts: `${kts} KTS`,
        hp: `${Math.max(0, Math.round(entity.hp))} / ${entity.maxHp}`,
        conf: `${Math.round(entity.confidence * 100)}%`,
        tti: `${tti} S`,
      });
    } else if (entity.kind === 'drone') {
      const af = AIRFRAME_CLASSES[entity.airframe] || AIRFRAME_CLASSES.anvil;
      const kts = Math.round(Math.hypot(entity.vx, entity.vy) * 2.6);
      const key = `drone:${entity.id}:${entity.flightId}`;
      if (this.lastInspectorKey !== key) {
        this.lastInspectorKey = key;
        this.els.inspectorBody.innerHTML = `
          <div class="insp-title-row">
            <span class="insp-name">${entity.name}</span>
            <span class="insp-badge friendly" data-insp-val="state"></span>
          </div>
          <div class="insp-role">${af.role}</div>
          <div class="insp-grid">
            <div class="insp-kv"><span class="insp-k">AIRSPEED</span><span class="insp-v" data-insp-val="kts"></span></div>
            <div class="insp-kv"><span class="insp-k">ORDNANCE</span><span class="insp-v" data-insp-val="ord"></span></div>
            <div class="insp-kv"><span class="insp-k">ENDURANCE</span><span class="insp-v" data-insp-val="fuel"></span></div>
            <div class="insp-kv"><span class="insp-k">MESH LINK</span><span class="insp-v" data-insp-val="mesh"></span></div>
          </div>
          <div class="insp-actions">
            ${FLIGHT_DEFS.map(
              (f) => `<button class="insp-action-btn ${entity.flightId === f.id ? 'active-fl' : ''}" data-drone-id="${entity.id}" data-assign-flight="${f.id}">${f.id}</button>`
            ).join('')}
          </div>
        `;
      }
      patchVals({
        state: entity.state,
        kts: `${kts} KTS`,
        ord: entity.airframe === 'spectre' ? 'ISR PASSIVE' : `${entity.ammo} / ${entity.maxAmmo} CHG`,
        fuel: entity.airframe === 'spectre' ? 'HALE ∞' : `${Math.round(entity.fuel)}%`,
        mesh: entity.inMeshBuff ? 'BOOST +18%' : 'NOMINAL',
      });
    } else if (entity.kind === 'relay') {
      const r = entity.retrofits;
      const key = `relay:${entity.id}:${r.mirror}:${r.farp}:${r.eccm}`;
      if (this.lastInspectorKey !== key) {
        this.lastInspectorKey = key;
        this.els.inspectorBody.innerHTML = `
          <div class="insp-title-row">
            <span class="insp-name">${entity.name}</span>
            <span class="insp-badge friendly">ONLINE</span>
          </div>
          <div class="insp-grid">
            <div class="insp-kv"><span class="insp-k">INTEGRITY</span><span class="insp-v" data-insp-val="hp"></span></div>
            <div class="insp-kv"><span class="insp-k">RADAR ARC</span><span class="insp-v">${entity.sensorRadius} M</span></div>
          </div>
          <div class="insp-retrofits">
            ${Object.values(RELAY_RETROFITS)
              .map((rf) => {
                const done = entity.retrofits[rf.id];
                return `<button class="insp-retro-btn ${done ? 'installed' : ''}" data-relay-id="${entity.id}" data-relay-retro="${rf.id}" title="${rf.desc}" ${done ? 'disabled' : ''}>
                  <span>${rf.name}</span>
                  <span data-retro-cost="${rf.id}">${done ? 'FITTED ✓' : `${rf.cost} REQ`}</span>
                </button>`;
              })
              .join('')}
          </div>
        `;
      }
      patchVals({ hp: `${Math.round(entity.hp)} / ${entity.maxHp}` });
      for (const rf of Object.values(RELAY_RETROFITS)) {
        const btn = this.els.inspectorBody.querySelector(`[data-relay-retro="${rf.id}"]`);
        if (!btn) continue;
        const done = entity.retrofits[rf.id];
        const cantBuy = done || sim.req < rf.cost || sim.mode !== 'playing';
        if (btn.disabled !== cantBuy) btn.disabled = cantBuy;
      }
    } else {
      const key = 'hub:HUB-01';
      if (this.lastInspectorKey !== key) {
        this.lastInspectorKey = key;
        this.els.inspectorBody.innerHTML = `
          <div class="insp-title-row">
            <span class="insp-name">${entity.name}</span>
            <span class="insp-badge friendly">COMMAND</span>
          </div>
          <div class="insp-role">Central C2 Launch Complex &amp; Aegis Directed-Energy Core</div>
          <div class="insp-grid">
            <div class="insp-kv"><span class="insp-k">INTEGRITY</span><span class="insp-v" data-insp-val="hp"></span></div>
            <div class="insp-kv"><span class="insp-k">CIWS DEW</span><span class="insp-v" data-insp-val="dew"></span></div>
            <div class="insp-kv"><span class="insp-k">ACTIVE WING</span><span class="insp-v" data-insp-val="wing"></span></div>
            <div class="insp-kv"><span class="insp-k">OPT MIRRORS</span><span class="insp-v" data-insp-val="mirrors"></span></div>
          </div>
        `;
      }
      const mirrors = sim.relays.filter((rl) => rl.retrofits.mirror).length;
      patchVals({
        hp: `${Math.round(entity.hp)}%`,
        dew: `LV.${sim.upgrades.dew} (${entity.dewRange}M)`,
        wing: `${sim.drones.length} / ${WORLD.maxFleet} UAS`,
        mirrors: `${mirrors} ACTIVE`,
      });
    }
  }

  syncSpectrum() {
    const sim = this.sim;
    const toPoints = (arr) =>
      arr
        .map((v, i) => {
          const x = (i / (arr.length - 1)) * 240;
          const y = 48 - v * 42;
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(' ');

    this.els.spectrumLine.setAttribute('points', toPoints(this.fx.spectrumHistory));
    this.els.spectrumNoise.setAttribute('points', toPoints(this.fx.noiseHistory));

    const activeJammers = sim.enemies.filter((e) => !e.hijacked && e.type === 'jammer' && e.jamDisabled <= 0).length;
    const linkPct = Math.max(38, 100 - activeJammers * 18);
    this.els.meshHealthTag.textContent = sim.exfilTimer > 0 ? 'OPFOR EXFIL' : `LINK ${linkPct}%`;
    this.els.specLinks.textContent = `LINKS: ${String(sim.meshEdges.length).padStart(2, '0')}`;
    this.els.specTracks.textContent = `TRACKS: ${String(sim.enemies.length).padStart(2, '0')}`;
    const dbm = -94 + activeJammers * 17 + sim.ewFields.length * 8;
    this.els.specJam.textContent = `RF: ${dbm} dBm`;
  }

  syncFlightBar() {
    const sim = this.sim;
    for (const fl of sim.flights) {
      const refs = this.flightEls.get(fl.id);
      if (!refs) continue;
      refs.card.classList.toggle('active', sim.activeFlightId === fl.id);
      const cnt = sim.drones.filter((d) => d.flightId === fl.id).length;
      const cntText = `${cnt} UAS`;
      if (refs.cnt.textContent !== cntText) refs.cnt.textContent = cntText;
      const roeObj = FLIGHT_ROES.find((r) => r.id === fl.roe) || FLIGHT_ROES[0];
      if (refs.roeBtn.textContent !== roeObj.short) refs.roeBtn.textContent = roeObj.short;
      if (refs.roeBtn.title !== `ROE: ${roeObj.id} — ${roeObj.desc}`) {
        refs.roeBtn.title = `ROE: ${roeObj.id} — ${roeObj.desc}`;
      }
    }
  }

  syncFleetMatrix() {
    const sim = this.sim;
    const ready = sim.drones.filter((d) => d.state !== 'RTB' && d.state !== 'REARM').length;
    this.els.wingReadyTag.textContent = `${String(ready).padStart(2, '0')} AIR`;

    const idsMatch =
      this.fleetEls.size === sim.drones.length &&
      sim.drones.every((d) => this.fleetEls.has(d.id));

    if (!idsMatch) {
      this.els.fleetMatrix.innerHTML = sim.drones
        .map(
          (d) => `
          <button class="drone-pill" data-drone-id="${d.id}">
            <div class="drone-pill-top">
              <span class="drone-pill-id">${d.id}</span>
              <span class="drone-pill-fl" data-role="fl"></span>
            </div>
            <span class="drone-pill-st" data-role="st"></span>
          </button>`
        )
        .join('');
      this.fleetEls.clear();
      for (const pill of this.els.fleetMatrix.querySelectorAll('.drone-pill')) {
        this.fleetEls.set(pill.dataset.droneId, {
          pill,
          fl: pill.querySelector('[data-role="fl"]'),
          st: pill.querySelector('[data-role="st"]'),
        });
      }
    }

    for (const d of sim.drones) {
      const refs = this.fleetEls.get(d.id);
      if (!refs) continue;
      const cls = `drone-pill ${d.state.toLowerCase()}${sim.selectedId === d.id ? ' selected' : ''}`;
      if (refs.pill.className !== cls) refs.pill.className = cls;
      const flBadge = d.flightId[0];
      if (refs.fl.textContent !== flBadge) refs.fl.textContent = flBadge;
      const stText = d.airframe === 'spectre' ? 'ISR' : `${d.state}·${d.ammo}`;
      if (refs.st.textContent !== stText) refs.st.textContent = stText;
    }
  }

  syncEventLog() {
    const logs = this.fx.logs;
    const headId = logs[0]?.id ?? -1;
    if (headId === this.lastLogHeadId) return;
    this.lastLogHeadId = headId;

    this.els.eventLog.innerHTML = logs
      .map(
        (l) => `
      <div class="log-entry">
        <span class="log-time">${l.time}</span>
        <span class="log-lvl ${l.level}">${l.level}</span>
        <span class="log-msg">${l.text}</span>
      </div>`
      )
      .join('');
  }

  showEndModal(mode) {
    const sim = this.sim;
    const isWin = mode === 'victory';
    this.els.endEyebrow.textContent = `AFTER-ACTION REPORT // ${sim.scenario.sector}`;
    this.els.endTitle.textContent = isWin ? 'AIRSPACE SECURED.' : 'PERIMETER BREACHED.';
    this.els.endSummary.textContent = isWin
      ? `All ${sim.totalWaves} hostile operational phases neutralized under ${sim.scenario.name}. Command Hub retained ${Math.round(sim.hub.hp)}% structural integrity.`
      : `Command Hub overwhelmed during Phase ${String(sim.wave).padStart(2, '0')}. Review kill-chain telemetry below before re-initializing defense doctrine.`;

    this.els.btnEndless.classList.toggle('hidden', !isWin);

    const s = sim.stats;
    this.els.aarGrid.innerHTML = `
      <div class="aar-stat"><span class="aar-k">TOTAL SPLASHES</span><span class="aar-v">${s.kills}</span></div>
      <div class="aar-stat"><span class="aar-k">KINETIC / FLAK</span><span class="aar-v">${s.interceptKills}</span></div>
      <div class="aar-stat"><span class="aar-k">CYBER HIJACKS</span><span class="aar-v">${s.cyberHijacks}</span></div>
      <div class="aar-stat"><span class="aar-k">EW / DEW KILLS</span><span class="aar-v">${s.ewKills + s.dewKills}</span></div>
      <div class="aar-stat"><span class="aar-k">HUB INTEGRITY</span><span class="aar-v">${Math.round(sim.hub.hp)}%</span></div>
      <div class="aar-stat"><span class="aar-k">PHASES SURVIVED</span><span class="aar-v">${sim.wave}</span></div>
    `;

    this.els.overlayEnd.classList.remove('hidden');
  }
}
