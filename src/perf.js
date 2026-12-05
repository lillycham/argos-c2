// ARGOS // OS — Frame-time readout (toggle with `)

const WINDOW = 60;

export class PerfMeter {
  constructor(el) {
    this.el = el;
    this.visible = false;
    this.samples = { frame: [], sim: [], audio: [], render: [], hud: [] };
    this.hudSyncs = 0;
    this.lastPaint = 0;
  }

  toggle() {
    this.visible = !this.visible;
    this.el.classList.toggle('hidden', !this.visible);
  }

  record(frame, sim, audio, render, hud) {
    if (!this.visible) return;
    const s = this.samples;
    push(s.frame, frame);
    push(s.sim, sim);
    push(s.audio, audio);
    push(s.render, render);
    if (hud > 0) push(s.hud, hud);

    const now = performance.now();
    if (now - this.lastPaint < 250) return;
    this.lastPaint = now;

    const ft = mean(s.frame);
    this.el.textContent = [
      `FRAME ${ft.toFixed(1)} MS  ${Math.round(1000 / Math.max(1, ft))} FPS`,
      `SIM   ${fmt(s.sim)}`,
      `RNDR  ${fmt(s.render)}`,
      `HUD   ${fmt(s.hud)}`,
      `AUD   ${fmt(s.audio)}`,
    ].join('\n');
  }
}

function push(arr, v) {
  arr.push(v);
  if (arr.length > WINDOW) arr.shift();
}

function mean(arr) {
  if (arr.length === 0) return 0;
  let t = 0;
  for (const v of arr) t += v;
  return t / arr.length;
}

function fmt(arr) {
  let max = 0;
  for (const v of arr) if (v > max) max = v;
  return `${mean(arr).toFixed(2)} / ${max.toFixed(2)} MS`;
}
