// Headless benchmark: times Simulation.step and counts the canvas calls of one render.
// Run with `nix run .#bench`. Canvas timings here are not meaningful (the context is a stub);
// call counts are. Use the in-game readout (` key) for real frame times.

const FRAMES = Number(process.env.FRAMES || 2000);

// Seeded Math.random so runs are comparable.
let seed = 0x9e3779b9;
Math.random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const counts = new Map();
const bump = (k) => counts.set(k, (counts.get(k) || 0) + 1);
const stubCtx = new Proxy(
  {},
  {
    get(target, key) {
      if (key in target) return target[key];
      return (...args) => {
        bump(key);
        if (key === 'createRadialGradient' || key === 'createLinearGradient') return { addColorStop() {} };
        return undefined;
      };
    },
    set(target, key) {
      bump(`=${String(key)}`);
      return true;
    },
  }
);
const stubCanvas = () => ({ width: 0, height: 0, style: {}, getContext: () => stubCtx });
globalThis.window = { devicePixelRatio: 2 };
globalThis.document = { createElement: stubCanvas };

const src = (f) => new URL(`../src/${f}`, import.meta.url).href;
const { Simulation, PHASES } = await import(src('sim/index.js'));
const { TacticalRenderer } = await import(src('renderer.js'));
const { SCENARIOS } = await import(src('config.js'));
const { EffectsLayer } = await import(src('fx.js'));

// ---- Stress scenario: full fleet, 4 relays, ~45 live hostiles ----
// fx listens as in the game: it draws Math.random for debris and the spectrum trace, so
// leaving it out would shift the seeded sequence and the fingerprint.
const fx = new EffectsLayer();
const sim = new Simulation([fx.handle]);
sim.startOperation(SCENARIOS[0]);
sim.req = 1e6;
const kinds = ['anvil', 'hornet', 'vanguard', 'spectre'];
while (sim.drones.length < 20) sim.commissionAirframe(kinds[sim.drones.length % 4]);
for (const [x, y] of [[300, 300], [860, 300], [300, 650], [860, 650]]) {
  sim.toolCooldowns.relay = 0;
  sim.commandDeployRelay(x, y);
}
for (const r of sim.relays) r.retrofits.mirror = true;
sim.wave = 9;

const MIX = ['lm', 'swarm', 'swarm', 'lm', 'swarm', 'missile'];
const topUp = () => {
  let live = 0;
  let jammers = 0;
  for (const e of sim.enemies) {
    if (e.hijacked) continue;
    live++;
    if (e.type === 'jammer') jammers++;
  }
  for (; live < 45; live++) {
    const type = jammers < 4 ? (jammers++, 'jammer') : MIX[Math.floor(Math.random() * MIX.length)];
    sim.spawnEnemy(type, Math.random() * Math.PI * 2);
  }
  sim.hub.hp = sim.hub.maxHp;
  for (const r of sim.relays) r.hp = r.maxHp;
  sim.mode = 'playing';
};
const tick = () => {
  sim.step(1 / 60);
  topUp();
};

topUp();
for (let i = 0; i < 300; i++) tick();

// Deterministic state fingerprint: equal before and after a pure refactor.
const fingerprint = () => {
  let h = 2166136261;
  const mix = (v) => {
    const str = typeof v === 'number' ? v.toFixed(6) : String(v);
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  };
  mix(sim.req.toFixed(3));
  mix(sim.bw.toFixed(3));
  mix(sim.stats.kills);
  for (const e of sim.enemies) [e.id, e.x, e.y, e.hp, e.confidence, e.hijacked].forEach(mix);
  for (const d of sim.drones) [d.id, d.x, d.y, d.state, d.ammo, d.fuel, d.targetId].forEach(mix);
  return (h >>> 0).toString(16).padStart(8, '0');
};
// Exercise the player tools too, so their formulas are covered.
for (let i = 0; i < 600; i++) {
  tick();
  if (i % 120 === 0) {
    for (const k in sim.toolCooldowns) sim.toolCooldowns[k] = 0;
    sim.bw = sim.maxBw;
    const e = sim.enemies[i % sim.enemies.length];
    sim.commandDeployEW(e.x, e.y);
    sim.commandCyberHijack(e.x, e.y);
    sim.commandAegisDEW(e.x, e.y);
    sim.commandTaskTarget(e.x, e.y);
  }
  if (i === 300) ['ai', 'cyber', 'dew', 'repair'].forEach((u) => sim.purchaseUpgrade(u));
}
console.log(`state fingerprint: ${fingerprint()}`);

// ---- Simulation timing ----
const time = (fn) => {
  const t = performance.now();
  for (let i = 0; i < FRAMES; i++) fn();
  return (performance.now() - t) / FRAMES;
};
const stepMs = time(tick);
console.log(`entities: ${sim.enemies.length} enemies, ${sim.drones.length} drones, ${sim.relays.length} relays`);
console.log(`\nsim.step: ${stepMs.toFixed(4)} ms/frame (incl. top-up)`);

for (const phase of PHASES) {
  const [name, orig] = phase;
  let total = 0;
  phase[1] = (...args) => {
    const t = performance.now();
    orig(...args);
    total += performance.now() - t;
  };
  time(tick);
  phase[1] = orig;
  console.log(`  ${name.padEnd(20)} ${(total / FRAMES).toFixed(4)}`);
}

// ---- Renderer call counts ----
const renderer = new TacticalRenderer(stubCanvas(), stubCanvas());
renderer.resize(1400, 900);
const ui = { activeTool: 'task', cursorInCanvas: true, wx: 500, wy: 500, dragFlightId: null };
renderer.render(sim, fx, ui); // warm caches (and the static layer)

const total = () => {
  let t = 0;
  for (const v of counts.values()) t += v;
  return t;
};
const perPass = [];
for (const name of Object.getOwnPropertyNames(Object.getPrototypeOf(renderer))) {
  if (!name.startsWith('draw') || name === 'drawCornerBrackets') continue;
  const orig = renderer[name];
  renderer[name] = function (...args) {
    const before = total();
    const out = orig.apply(this, args);
    perPass.push([name, total() - before]);
    return out;
  };
}
counts.clear();
renderer.render(sim, fx, ui);

console.log(`\ncanvas calls per render: ${total()}`);
const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
console.log('  ' + top.map(([k, v]) => `${k}:${v}`).join('  '));
console.log('\nper draw pass:');
const merged = new Map();
for (const [k, v] of perPass) merged.set(k, (merged.get(k) || 0) + v);
for (const [k, v] of [...merged.entries()].sort((a, b) => b[1] - a[1])) {
  if (v > 0) console.log(`  ${k.padEnd(22)} ${v}`);
}
