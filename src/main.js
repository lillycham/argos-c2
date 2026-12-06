// ARGOS // OS — Entry Point, Game Loop, Flight Anchor Dragging & C2 Bindings

import { SCENARIOS, TOOLS, WORLD } from './config.js';
import { TacticalAudio } from './audio.js';
import { FIXED_DT, Simulation } from './sim/index.js';
import { ReplayRecorder } from './sim/recording.js';
import { EffectsLayer } from './fx.js';
import { TacticalRenderer } from './renderer.js';
import { HudController } from './hud.js';
import { PerfMeter } from './perf.js';

const audio = new TacticalAudio();
const fx = new EffectsLayer();
const sim = new Simulation({ listeners: [fx.handle, (ev) => audio.onSimEvent(ev)] });
// Records each operation; __ARGOS__.replay() returns it as JSON for bug reports and tests.
const recorder = new ReplayRecorder(sim);
const canvas = document.getElementById('tactical-canvas');
const viewport = document.getElementById('viewport');
const renderer = new TacticalRenderer(canvas, document.getElementById('static-canvas'));

const uiState = {
  theme: 'day',
  activeTool: 'task',
  cursorInCanvas: false,
  wx: WORLD.hubX,
  wy: WORLD.hubY,
  dragFlightId: null,
  dragMoved: false,
  helpOpen: false,
};

function setTheme(theme) {
  uiState.theme = theme;
  renderer.setTheme(theme);
  hud.syncThemeUI(theme);
}

function selectTool(toolId) {
  if (!TOOLS.some((t) => t.id === toolId)) return;
  uiState.activeTool = toolId;
  uiState.dragFlightId = null;
  audio.playClick();
}

const hud = new HudController(sim, fx, audio, {
  selectTool,
  commissionAirframe: (airframeId) => {
    if (sim.commissionAirframe(airframeId)) hud.sync(uiState);
  },
  buyUpgrade: (id) => {
    if (sim.purchaseUpgrade(id)) hud.sync(uiState);
  },
  selectFlight: (flightId) => {
    sim.setActiveFlight(flightId);
    hud.sync(uiState);
  },
  cycleFlightRoe: (flightId) => {
    sim.cycleFlightRoe(flightId);
    hud.sync(uiState);
  },
  assignDroneFlight: (droneId, flightId) => {
    if (sim.assignDroneFlight(droneId, flightId)) hud.sync(uiState);
  },
  rebalanceFlights: () => {
    if (sim.rebalanceFlights()) hud.sync(uiState);
  },
  retrofitRelay: (relayId, retrofitId) => {
    if (sim.retrofitRelay(relayId, retrofitId)) hud.sync(uiState);
  },
  chooseDoctrine: (doctrineId) => {
    if (sim.chooseDoctrine(doctrineId)) hud.sync(uiState);
  },
  selectEntity: (id) => {
    sim.selectedId = id;
    audio.playClick();
    hud.sync(uiState);
  },
  inspectorAction: (action, entityId) => {
    const ent = sim.getEntityById(entityId);
    if (!ent) return;
    if (action === 'intercept') {
      sim.commandTaskTarget(ent.x, ent.y);
    } else if (action === 'hijack') {
      sim.commandCyberHijack(ent.x, ent.y);
    }
    hud.sync(uiState);
  },
  previewScenario: (sc) => {
    sim.reset(sc, 'menu');
    audio.playClick();
  },
  startOperation: (sc) => {
    uiState.activeTool = 'task';
    uiState.dragFlightId = null;
    sim.startOperation(sc);
  },
  continueEndless: () => sim.continueEndless(),
  returnToMenu: () => {
    sim.reset(sim.scenario, 'menu');
  },
  toggleSlowMo: () => {
    sim.slowMo = !sim.slowMo;
    audio.playClick();
  },
  togglePause: () => {
    sim.paused = !sim.paused;
    audio.playClick();
  },
  toggleAudio: () => {
    audio.toggle();
    if (audio.enabled) audio.playClick();
  },
  toggleTheme: () => {
    setTheme(uiState.theme === 'day' ? 'night' : 'day');
    audio.playClick();
  },
  setTheme: (theme) => {
    setTheme(theme);
    audio.playClick();
  },
  setHelpOpen: (open) => {
    uiState.helpOpen = open;
    if (sim.mode === 'playing') sim.paused = open;
  },
  scrambleEarly: () => sim.scrambleNextWaveEarly(),
});

setTheme('day');

// ---- PERF READOUT ----
const perf = new PerfMeter(document.getElementById('perf-readout'));

// ---- RESIZE HANDLING ----
function handleResize() {
  const rect = viewport.getBoundingClientRect();
  renderer.resize(rect.width, rect.height);
}
window.addEventListener('resize', handleResize);
handleResize();

// ---- CANVAS POINTER INTERACTIONS ----
function getWorldCoords(ev) {
  const rect = canvas.getBoundingClientRect();
  return renderer.screenToWorld(ev.clientX - rect.left, ev.clientY - rect.top);
}

canvas.addEventListener('pointermove', (ev) => {
  const { x, y } = getWorldCoords(ev);
  uiState.cursorInCanvas = true;
  uiState.wx = x;
  uiState.wy = y;
  hud.updateCursor(x, y, true);

  if (uiState.dragFlightId && sim.mode === 'playing') {
    uiState.dragMoved = true;
    sim.dragFlightAnchor(uiState.dragFlightId, x, y);
    return;
  }

  const hovered = sim.pickEntityAt(x, y);
  sim.hoveredId = hovered ? hovered.id : null;
});

canvas.addEventListener('pointerleave', () => {
  uiState.cursorInCanvas = false;
  sim.hoveredId = null;
});

canvas.addEventListener('contextmenu', (ev) => {
  ev.preventDefault();
  if (uiState.dragFlightId) {
    uiState.dragFlightId = null;
    return;
  }
  const { x, y } = getWorldCoords(ev);
  const picked = sim.pickEntityAt(x, y);
  sim.selectedId = picked ? picked.id : null;
  if (uiState.activeTool !== 'task') {
    selectTool('task');
  } else {
    audio.playClick();
  }
  hud.sync(uiState);
});

canvas.addEventListener('pointerdown', (ev) => {
  if (ev.button !== 0 || sim.mode !== 'playing') return;
  const { x, y } = getWorldCoords(ev);
  uiState.wx = x;
  uiState.wy = y;

  if (uiState.activeTool === 'task') {
    // 1. Grabbing a persistent A/B/C Flight anchor pin starts live dragging
    const fl = sim.pickFlightAnchorAt(x, y);
    if (fl) {
      uiState.dragFlightId = fl.id;
      uiState.dragMoved = false;
      sim.setActiveFlight(fl.id);
      hud.sync(uiState);
      return;
    }

    // 2. Clicking a friendly Relay, Hub, or Drone selects it in the Object Inspector
    const ent = sim.pickEntityAt(x, y);
    if (ent && ent.kind !== 'enemy') {
      sim.selectedId = ent.id;
      audio.playClick();
      hud.sync(uiState);
      return;
    }

    // 3. Clicking a hostile locks intercept; clicking empty space posts active Flight anchor
    sim.commandTaskTarget(x, y);
    hud.sync(uiState);
    return;
  }

  if (uiState.activeTool === 'ew') {
    if (sim.commandDeployEW(x, y)) uiState.activeTool = 'task';
  } else if (uiState.activeTool === 'cyber') {
    if (sim.commandCyberHijack(x, y)) uiState.activeTool = 'task';
  } else if (uiState.activeTool === 'relay') {
    if (sim.commandDeployRelay(x, y)) uiState.activeTool = 'task';
  } else if (uiState.activeTool === 'dew') {
    if (sim.commandAegisDEW(x, y)) uiState.activeTool = 'task';
  } else if (uiState.activeTool === 'salvo') {
    if (sim.commandOrbitalSalvo(x, y)) uiState.activeTool = 'task';
  }
  hud.sync(uiState);
});

window.addEventListener('pointerup', (ev) => {
  if (ev.button !== 0 || !uiState.dragFlightId) return;
  const flId = uiState.dragFlightId;
  const moved = uiState.dragMoved;
  uiState.dragFlightId = null;
  uiState.dragMoved = false;

  if (moved && sim.mode === 'playing') {
    const fl = sim.getFlight(flId);
    sim.moveFlightAnchor(flId, fl.x, fl.y);
    fx.log('OPS', `FLIGHT ${flId} CAP ANCHOR POSTED`, sim.simTime);
    audio.playClick();
    hud.sync(uiState);
  }
});

// ---- KEYBOARD HOTKEYS ----
window.addEventListener('keydown', (ev) => {
  if (ev.target.tagName === 'INPUT' || ev.target.tagName === 'TEXTAREA') return;

  if (ev.key === '1') selectTool('task');
  else if (ev.key === '2') selectTool('ew');
  else if (ev.key === '3') selectTool('cyber');
  else if (ev.key === '4') selectTool('relay');
  else if (ev.key === '5') selectTool('dew');
  else if (ev.key === '6' && sim.doctrines.includes('orbital-salvo')) selectTool('salvo');
  else if (ev.key === 'q' || ev.key === 'Q') sim.setActiveFlight('ALPHA');
  else if (ev.key === 'w' || ev.key === 'W') sim.setActiveFlight('BRAVO');
  else if (ev.key === 'e' || ev.key === 'E') sim.setActiveFlight('CHARLIE');
  else if (ev.key === 'r' || ev.key === 'R') sim.rebalanceFlights();
  else if (ev.key === 'Escape') {
    if (uiState.helpOpen) hud.toggleHelp(false);
    else {
      uiState.dragFlightId = null;
      selectTool('task');
    }
  } else if (ev.code === 'Space') {
    ev.preventDefault();
    if (sim.mode === 'playing') {
      sim.slowMo = !sim.slowMo;
      audio.playClick();
    }
  } else if (ev.key === 'p' || ev.key === 'P') {
    if (sim.mode === 'playing') {
      sim.paused = !sim.paused;
      audio.playClick();
    }
  } else if (ev.key === 't' || ev.key === 'T') {
    setTheme(uiState.theme === 'day' ? 'night' : 'day');
    audio.playClick();
  } else if (ev.key === 'm' || ev.key === 'M') {
    audio.toggle();
    if (audio.enabled) audio.playClick();
  } else if (ev.key === 'b' || ev.key === 'B') {
    audio.toggleAmbient();
    if (audio.enabled) audio.playClick();
  } else if (ev.key === '`') {
    perf.toggle();
  } else if (ev.key === '?' || (ev.key === '/' && ev.shiftKey)) {
    hud.toggleHelp(!uiState.helpOpen);
  }
  hud.sync(uiState);
});

// Start ambient bed smoothly on the first user interaction
const unlockAudioOnce = () => {
  audio.unlock();
  window.removeEventListener('pointerdown', unlockAudioOnce);
  window.removeEventListener('keydown', unlockAudioOnce);
};
window.addEventListener('pointerdown', unlockAudioOnce);
window.addEventListener('keydown', unlockAudioOnce);

// ---- MAIN RAF LOOP ----
// The simulation runs in fixed FIXED_DT steps of game time. Each frame adds real time,
// scaled by sim.timeScale() (pause, tactical dilation), and runs the steps that fit.
let lastTs = performance.now();
let simAccum = 0;
let hudSyncAccum = 0;

function frame(now) {
  requestAnimationFrame(frame);

  const frameMs = now - lastTs;
  const rawDt = Math.min(0.05, Math.max(0, frameMs / 1000));
  lastTs = now;

  try {
    const t0 = performance.now();
    simAccum += rawDt * sim.timeScale();
    while (simAccum >= FIXED_DT) {
      sim.step(FIXED_DT);
      simAccum -= FIXED_DT;
    }
    fx.update(sim, rawDt);
    const t1 = performance.now();
    audio.updateAmbient(sim, rawDt);
    const t2 = performance.now();
    renderer.render(sim, fx, uiState);
    const t3 = performance.now();

    let hudMs = 0;
    hudSyncAccum += rawDt;
    if (hudSyncAccum >= 0.065) {
      hudSyncAccum = 0;
      hud.sync(uiState);
      hudMs = performance.now() - t3;
    }
    perf.record(frameMs, t1 - t0, t2 - t1, t3 - t2, hudMs);
  } catch (err) {
    console.error('[ARGOS] frame error:', err);
  }
}

hud.sync(uiState);
requestAnimationFrame(frame);

window.__ARGOS__ = { sim, fx, renderer, hud, perf, setTheme, SCENARIOS, replay: () => recorder.toJSON() };
