// ARGOS // OS — Procedural WebAudio Tactical Foley & Adaptive Eerie -> Tech-Industrial OST

const PHRYGIAN_FREQS = [
  146.83, // D3
  155.56, // Eb3 (Phrygian b2)
  174.61, // F3
  220.00, // A3
  233.08, // Bb3
  293.66, // D4
  311.13, // Eb4
  349.23, // F4
  440.00, // A4
  466.16, // Bb4
  523.25, // C5
];

const SHIMMER_FREQS = [880.0, 932.33, 1174.66, 1318.51]; // A5, Bb5, D6, E6

// 4-bar rotating 16-step dark D-Phrygian industrial bassline (Hz; 0 = rest)
const BASS_BARS = [
  [73.42, 0, 73.42, 73.42, 0, 73.42, 77.78, 0, 73.42, 0, 73.42, 87.31, 0, 77.78, 65.41, 0],
  [73.42, 0, 73.42, 0, 73.42, 77.78, 73.42, 0, 58.27, 0, 73.42, 73.42, 77.78, 0, 65.41, 73.42],
  [73.42, 73.42, 0, 77.78, 73.42, 0, 87.31, 0, 73.42, 0, 77.78, 73.42, 0, 65.41, 55.00, 65.41],
  [73.42, 0, 73.42, 77.78, 0, 87.31, 77.78, 73.42, 110.0, 0, 77.78, 73.42, 65.41, 0, 77.78, 65.41],
];

// Urgent 16-step high-intensity Phrygian tech-arp lead (Hz; 0 = rest)
const ARP_BARS = [
  [293.66, 0, 311.13, 0, 440.00, 0, 311.13, 293.66, 0, 349.23, 0, 466.16, 440.00, 0, 311.13, 0],
  [293.66, 440.00, 0, 466.16, 0, 587.33, 466.16, 0, 440.00, 0, 349.23, 311.13, 0, 293.66, 311.13, 0],
];

function makeSaturationCurve(drive = 12) {
  const n = 512;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((Math.PI + drive) * x) / (Math.PI + drive * Math.abs(x));
  }
  return curve;
}

// Simulation event -> sound. Only events that make a sound appear here.
const SIM_SOUNDS = {
  boot: (a) => a.playBoot(),
  denied: (a) => a.playDenied(),
  'flight-selected': (a) => a.playClick(),
  'roe-changed': (a) => a.playClick(),
  'anchor-repositioned': (a) => a.playClick(),
  'drone-reassigned': (a) => a.playClick(),
  'early-scramble': (a) => a.playClick(),
  'wings-rebalanced': (a) => a.playLock(),
  'intercept-tasked': (a) => a.playLock(),
  'relay-deployed': (a) => a.playDeploy(),
  'drone-commissioned': (a) => a.playDeploy(),
  'relay-retrofit': (a) => a.playUpgrade(),
  upgrade: (a) => a.playUpgrade(),
  repair: (a) => a.playUpgrade(),
  'ew-burst-done': (a) => a.playEW(),
  'worm-launched': (a) => a.playCyberStart(),
  'worm-complete': (a) => a.playCyberSuccess(),
  'dew-sweep': (a) => a.playLaser(),
  'dew-beam': (a, ev) => {
    if (!ev.heavy && !ev.lethal) a.playLaserSoft();
  },
  'missile-launched': (a) => a.playHit(),
  'flak-burst': (a, ev) => {
    if (ev.hits > 0) a.playSplash();
  },
  strike: (a, ev) => {
    if (ev.weapon === 'kinetic' && !ev.lethal) a.playHit();
  },
  kill: (a, ev) => {
    const t = ev.enemy.type;
    if (t === 'carrier' || t === 'missile') a.playHeavySplash();
    else if (ev.cause !== 'ew' && ev.cause !== 'flak') a.playSplash();
  },
  impact: (a) => a.playBreach(),
  contact: (a, ev) => {
    if (ev.enemy.type === 'missile' || ev.enemy.type === 'carrier' || ev.enemy.type === 'sead') a.playAlert();
  },
  'phase-start': (a) => a.playWaveStart(),
  'phase-clear': (a) => a.playPhaseClear(),
  'doctrine-offer': (a) => a.playBoot(),
  'doctrine-chosen': (a) => a.playUpgrade(),
  'orbital-salvo': (a) => a.playHeavySplash(),
};

export class TacticalAudio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.ambientEnabled = true;
    this.ambientStarted = false;

    this.masterLimiter = null;
    this.sfxBus = null;
    this.amb = null;
    this.percNoiseBuf = null;

    // Ambient generative timers
    this.motifTimer = 1.6;
    this.shimmerTimer = 7.5;

    // Sample-accurate 124 BPM tech-industrial step sequencer state
    this.bpm = 124;
    this.nextStepTime = 0;
    this.stepIndex = 0;
    this.lastIntensity = 0.05;
  }

  // Listener for Simulation events.
  onSimEvent(ev) {
    const play = SIM_SOUNDS[ev.type];
    if (play) play(this, ev);
  }

  ensureContext() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();

      // Master safety compressor so driving industrial OST + foley stay punchy & clean
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -13;
      comp.knee.value = 16;
      comp.ratio.value = 4.5;
      comp.attack.value = 0.005;
      comp.release.value = 0.14;
      comp.connect(this.ctx.destination);
      this.masterLimiter = comp;

      const sfx = this.ctx.createGain();
      sfx.gain.value = 0.92;
      sfx.connect(comp);
      this.sfxBus = sfx;

      // Pre-allocate short reusable noise buffer for tight industrial hats/clangs
      const nLen = Math.floor(this.ctx.sampleRate * 0.22);
      const nBuf = this.ctx.createBuffer(1, nLen, this.ctx.sampleRate);
      const nd = nBuf.getChannelData(0);
      for (let i = 0; i < nLen; i++) nd[i] = Math.random() * 2 - 1;
      this.percNoiseBuf = nBuf;
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (this.ambientEnabled && !this.ambientStarted) {
      this.initAmbientBed();
    }
    return this.ctx;
  }

  unlock() {
    if (!this.enabled) return;
    this.ensureContext();
  }

  toggle() {
    this.enabled = !this.enabled;
    this.syncAmbientGain();
    return this.enabled;
  }

  toggleAmbient() {
    this.ambientEnabled = !this.ambientEnabled;
    if (this.ambientEnabled && this.enabled) {
      this.ensureContext();
    }
    this.syncAmbientGain();
    return this.ambientEnabled;
  }

  syncAmbientGain() {
    if (!this.ctx || !this.amb) return;
    const now = this.ctx.currentTime;
    const active = this.enabled && this.ambientEnabled;
    const target = active ? 0.8 : 0.0001;
    this.amb.masterGain.gain.cancelScheduledValues(now);
    this.amb.masterGain.gain.setTargetAtTime(target, now, active ? 0.4 : 0.12);
  }

  // ---- ADAPTIVE AMBIENT + TECH-INDUSTRIAL ENGINE ----

  createDarkReverbIR(ctx, duration = 4.0) {
    const length = Math.floor(ctx.sampleRate * duration);
    const ir = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const env = Math.pow(1 - t, 2.8);
        const white = Math.random() * 2 - 1;
        lp = lp * 0.78 + white * 0.22;
        data[i] = lp * env * 0.6;
      }
    }
    return ir;
  }

  createLoopingNoiseBuffer(ctx, duration = 5.0) {
    const length = Math.floor(ctx.sampleRate * duration);
    const xfade = Math.floor(ctx.sampleRate * 0.35);
    const buf = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const raw = new Float32Array(length + xfade);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < raw.length; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.029;
        b1 = 0.985 * b1 + w * 0.032;
        b2 = 0.950 * b2 + w * 0.048;
        raw[i] = (b0 + b1 + b2 + w * 0.018) * 0.45;
      }
      const data = buf.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        if (i < xfade) {
          const a = i / xfade;
          data[i] = raw[i] * a + raw[length + i] * (1 - a);
        } else {
          data[i] = raw[i];
        }
      }
    }
    return buf;
  }

  initAmbientBed() {
    if (!this.ctx || this.ambientStarted) return;
    this.ambientStarted = true;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    this.nextStepTime = now + 0.08;

    // Master OST gain -> tone-dilation lowpass filter (plunges to 320Hz on Space 0.22x!)
    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.0001, now);
    masterGain.gain.setTargetAtTime(this.enabled && this.ambientEnabled ? 0.8 : 0.0001, now, 1.2);

    const toneFilter = ctx.createBiquadFilter();
    toneFilter.type = 'lowpass';
    toneFilter.frequency.setValueAtTime(7200, now);
    toneFilter.Q.value = 0.7;

    masterGain.connect(toneFilter);
    toneFilter.connect(this.masterLimiter);

    // Subtle analog-industrial drive bus for kick, bass & metallic percussion
    const driveBus = ctx.createWaveShaper();
    driveBus.curve = makeSaturationCurve(9);
    driveBus.oversample = '2x';
    const driveGain = ctx.createGain();
    driveGain.gain.value = 0.88;
    driveBus.connect(driveGain);
    driveGain.connect(masterGain);

    // Cold Hall Convolver Reverb
    const reverb = ctx.createConvolver();
    reverb.buffer = this.createDarkReverbIR(ctx, 4.0);
    const reverbGain = ctx.createGain();
    reverbGain.gain.value = 0.56;
    reverb.connect(reverbGain);
    reverbGain.connect(masterGain);

    // Cross-coupled stereo delay (16th-dotted / quarter feel at 124 BPM)
    const delayL = ctx.createDelay(1.2);
    const delayR = ctx.createDelay(1.2);
    delayL.delayTime.value = 0.363; // dotted 8th at 124 BPM!
    delayR.delayTime.value = 0.484; // quarter note at 124 BPM!

    const fbL = ctx.createGain();
    const fbR = ctx.createGain();
    fbL.gain.value = 0.34;
    fbR.gain.value = 0.34;

    const delayFilter = ctx.createBiquadFilter();
    delayFilter.type = 'lowpass';
    delayFilter.frequency.value = 1850;

    const delayWet = ctx.createGain();
    delayWet.gain.value = 0.4;

    delayL.connect(fbL);
    fbL.connect(delayR);
    delayR.connect(fbR);
    fbR.connect(delayFilter);
    delayFilter.connect(delayL);

    delayL.connect(delayWet);
    delayR.connect(delayWet);
    delayWet.connect(reverb);
    delayWet.connect(masterGain);

    // ---- LAYER 1: SUBTERRANEAN DRONE (D1 + detuned D2 + A2 + shadowy Eb2) ----
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.setValueAtTime(195, now);
    padFilter.Q.value = 1.65;

    const padDry = ctx.createGain();
    padDry.gain.value = 0.5;
    const padWet = ctx.createGain();
    padWet.gain.value = 0.44;
    padFilter.connect(padDry);
    padDry.connect(masterGain);
    padFilter.connect(padWet);
    padWet.connect(reverb);

    const filterLfo = ctx.createOscillator();
    filterLfo.type = 'sine';
    filterLfo.frequency.value = 0.043;
    const filterLfoGain = ctx.createGain();
    filterLfoGain.gain.value = 68;
    filterLfo.connect(filterLfoGain);
    filterLfoGain.connect(padFilter.frequency);
    filterLfo.start(now);

    const makeDroneOsc = (type, freq, detune, level) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      osc.detune.value = detune;
      g.gain.value = level;
      osc.connect(g);
      g.connect(padFilter);
      osc.start(now);
      return { osc, gain: g };
    };

    makeDroneOsc('sine', 36.71, 0, 0.135);
    makeDroneOsc('triangle', 73.42, -5.0, 0.062);
    makeDroneOsc('sawtooth', 73.42, 5.5, 0.03);
    makeDroneOsc('sine', 110.0, -2.5, 0.042);
    const tensionVoice = makeDroneOsc('triangle', 77.78, 3.0, 0.0001);

    // ---- LAYER 2: HIGH-ALTITUDE IONOSPHERIC STATIC / RF AIRFLOW ----
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this.createLoopingNoiseBuffer(ctx, 5.0);
    noiseSrc.loop = true;

    const rfFilter = ctx.createBiquadFilter();
    rfFilter.type = 'bandpass';
    rfFilter.frequency.setValueAtTime(680, now);
    rfFilter.Q.value = 3.6;

    const rfLfo = ctx.createOscillator();
    rfLfo.type = 'sine';
    rfLfo.frequency.value = 0.067;
    const rfLfoGain = ctx.createGain();
    rfLfoGain.gain.value = 240;
    rfLfo.connect(rfLfoGain);
    rfLfoGain.connect(rfFilter.frequency);
    rfLfo.start(now);

    const rfGain = ctx.createGain();
    rfGain.gain.setValueAtTime(0.02, now);

    noiseSrc.connect(rfFilter);
    rfFilter.connect(rfGain);
    rfGain.connect(reverb);
    rfGain.connect(masterGain);
    noiseSrc.start(now);

    this.amb = {
      masterGain,
      toneFilter,
      driveBus,
      reverb,
      delayL,
      delayR,
      padFilter,
      tensionVoice,
      rfFilter,
      rfGain,
    };
  }

  // ---- TECH-INDUSTRIAL SEQUENCER VOICES (SAMPLE-ACCURATE AT `time`) ----

  schedIndustrialKick(time, intensity, ghost = false) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();

    const startHz = ghost ? 112 : 148 + intensity * 24;
    const bodyHz = 44;
    const dur = ghost ? 0.14 : 0.24;
    const amp = Math.max(0.001, (0.14 + intensity * 0.16) * (ghost ? 0.52 : 1.0));

    osc.type = 'sine';
    osc.frequency.setValueAtTime(startHz, time);
    osc.frequency.exponentialRampToValueAtTime(bodyHz, time + 0.042);
    osc.frequency.exponentialRampToValueAtTime(34, time + dur);

    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(amp, time + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    osc.connect(env);
    env.connect(this.amb.driveBus);
    osc.start(time);
    osc.stop(time + dur + 0.02);

    // Crisp transient click punch on non-ghost kicks
    if (!ghost && this.percNoiseBuf) {
      const click = ctx.createBufferSource();
      click.buffer = this.percNoiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1750;
      bp.Q.value = 1.6;
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(amp * 0.34, time);
      cg.gain.exponentialRampToValueAtTime(0.0001, time + 0.016);
      click.connect(bp);
      bp.connect(cg);
      cg.connect(this.amb.driveBus);
      click.start(time);
      click.stop(time + 0.022);
    }
  }

  schedIndustrialBass(time, freq, intensity, accented) {
    const ctx = this.ctx;
    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    const filt = ctx.createBiquadFilter();
    const env = ctx.createGain();

    oscA.type = 'sawtooth';
    oscB.type = 'square';
    oscA.frequency.setValueAtTime(freq, time);
    oscB.frequency.setValueAtTime(freq * 0.5, time); // sub octave weight
    oscA.detune.value = 6;
    oscB.detune.value = -5;

    // Filter opens aggressively from muted dark pulse -> snarling industrial acid bite
    const peakCut = 240 + intensity * 780 + (accented ? 240 : 0);
    const tailCut = 115 + intensity * 140;
    const dur = accented ? 0.165 : 0.12;

    filt.type = 'lowpass';
    filt.Q.value = 2.6 + intensity * 3.2;
    filt.frequency.setValueAtTime(peakCut, time);
    filt.frequency.exponentialRampToValueAtTime(Math.max(60, tailCut), time + dur);

    const amp = Math.max(0.001, (0.042 + intensity * 0.072) * (accented ? 1.18 : 0.85));
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(amp, time + 0.007);
    env.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    oscA.connect(filt);
    oscB.connect(filt);
    filt.connect(env);
    env.connect(this.amb.driveBus);

    oscA.start(time);
    oscB.start(time);
    oscA.stop(time + dur + 0.02);
    oscB.stop(time + dur + 0.02);
  }

  schedMetallicHat(time, intensity, open = false) {
    if (!this.percNoiseBuf) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.percNoiseBuf;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = open ? 5600 : 7400;

    const dur = open ? 0.095 : 0.032;
    const amp = Math.max(0.0005, (0.014 + intensity * 0.026) * (open ? 1.25 : 0.78));

    const env = ctx.createGain();
    env.gain.setValueAtTime(amp, time);
    env.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    src.connect(hp);
    hp.connect(env);
    env.connect(this.amb.masterGain);
    if (open) env.connect(this.amb.reverb);

    src.start(time);
    src.stop(time + dur + 0.01);
  }

  schedIndustrialClang(time, intensity) {
    const ctx = this.ctx;
    const amp = Math.max(0.001, 0.036 + intensity * 0.048);

    // Filtered industrial noise snap
    if (this.percNoiseBuf) {
      const src = ctx.createBufferSource();
      src.buffer = this.percNoiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1650;
      bp.Q.value = 1.2;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(amp * 1.15, time);
      ng.gain.exponentialRampToValueAtTime(0.0001, time + 0.13);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.amb.driveBus);
      ng.connect(this.amb.reverb);
      src.start(time);
      src.stop(time + 0.15);
    }

    // Dissonant cold metallic ring
    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    const mg = ctx.createGain();
    o1.type = 'triangle';
    o2.type = 'square';
    o1.frequency.setValueAtTime(311.13, time);
    o2.frequency.setValueAtTime(487.0, time);
    mg.gain.setValueAtTime(amp * 0.36, time);
    mg.gain.exponentialRampToValueAtTime(0.0001, time + 0.11);
    o1.connect(mg);
    o2.connect(mg);
    mg.connect(this.amb.reverb);
    mg.connect(this.amb.masterGain);
    o1.start(time);
    o2.start(time);
    o1.stop(time + 0.13);
    o2.stop(time + 0.13);
  }

  schedTechArp(time, freq, intensity) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const filt = ctx.createBiquadFilter();
    const env = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);

    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(freq * (1.8 + intensity * 1.4), time);
    filt.Q.value = 2.8;

    const amp = Math.max(0.0005, (intensity - 0.56) * 0.068);
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(amp, time + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.14);

    osc.connect(filt);
    filt.connect(env);
    env.connect(this.amb.delayL);
    env.connect(this.amb.reverb);
    env.connect(this.amb.masterGain);

    osc.start(time);
    osc.stop(time + 0.16);
  }

  scheduleSequencerStep(time, stepIdx, intensity, exfilActive) {
    const step = stepIdx % 16;
    const bar = Math.floor(stepIdx / 16) % 4;

    // 1. Rolling D-Phrygian industrial bassline (emerges gently from Wave 1-2 upward)
    if (intensity >= 0.16) {
      const bassHz = BASS_BARS[bar][step];
      if (bassHz > 0) {
        const bassIntensity = Math.min(1, (intensity - 0.14) / 0.86);
        const accented = step % 4 === 0 || step === 6 || step === 14;
        this.schedIndustrialBass(time, bassHz, bassIntensity, accented);
      }
    }

    // 2. Thumping industrial kick: syncopated stalker pulse -> full 4x4 drive under swarms!
    if (intensity >= 0.28) {
      const kInt = Math.min(1, (intensity - 0.26) / 0.74);
      if (intensity < 0.52) {
        if (step === 0 || step === 8) this.schedIndustrialKick(time, kInt, false);
        else if (step === 10 && bar % 2 === 1) this.schedIndustrialKick(time, kInt, true);
      } else {
        if (step % 4 === 0) this.schedIndustrialKick(time, kInt, false);
        else if (step === 14 && bar === 3 && intensity >= 0.7) this.schedIndustrialKick(time, kInt, true);
      }
    }

    // 3. Crisp metallic radar hi-hats
    if (intensity >= 0.4) {
      const hInt = Math.min(1, (intensity - 0.38) / 0.62);
      if (step % 4 === 2) {
        this.schedMetallicHat(time, hInt, intensity >= 0.65 && step === 14);
      } else if (intensity >= 0.62 && step % 2 === 1) {
        this.schedMetallicHat(time, hInt * 0.6, false);
      }
    }

    // 4. Cold industrial snare-clang on beats 2 & 4 (steps 4 and 12)
    if (intensity >= 0.54 && (step === 4 || step === 12)) {
      const sInt = Math.min(1, (intensity - 0.52) / 0.48);
      this.schedIndustrialClang(time, sInt);
    }

    // 5. Urgent high-intensity dark Phrygian tech-arp lead
    if (intensity >= 0.64 || (exfilActive && intensity >= 0.36)) {
      const arpHz = ARP_BARS[bar % 2][step];
      if (arpHz > 0) {
        const effInt = exfilActive ? Math.max(intensity, 0.76) : intensity;
        this.schedTechArp(time, exfilActive && step % 4 === 0 ? arpHz * 2 : arpHz, effInt);
      }
    }
  }

  // ---- EERIE GENERATIVE GLASS MOTIFS & SHIMMERS ----

  triggerEerieNote(freq, delayOffset = 0, level = 0.036, dur = 3.1) {
    if (!this.ctx || !this.amb || !this.enabled || !this.ambientEnabled) return;
    const ctx = this.ctx;
    const start = ctx.currentTime + delayOffset;

    const carrier = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    const env = ctx.createGain();

    carrier.type = 'sine';
    carrier.frequency.setValueAtTime(freq, start);

    mod.type = 'sine';
    mod.frequency.setValueAtTime(freq * 2.004, start);
    modGain.gain.setValueAtTime(freq * 0.32, start);
    modGain.gain.exponentialRampToValueAtTime(0.01, start + dur * 0.45);

    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(Math.max(0.0005, level), start + 0.055);
    env.gain.exponentialRampToValueAtTime(0.0001, start + dur);

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(env);

    if (ctx.createStereoPanner) {
      const pan = ctx.createStereoPanner();
      pan.pan.value = (Math.random() - 0.5) * 0.65;
      env.connect(pan);
      pan.connect(this.amb.delayL);
      pan.connect(this.amb.reverb);
    } else {
      env.connect(this.amb.delayL);
      env.connect(this.amb.reverb);
    }

    carrier.start(start);
    mod.start(start);
    carrier.stop(start + dur + 0.05);
    mod.stop(start + dur + 0.05);
  }

  triggerHarmonicShimmer() {
    if (!this.ctx || !this.amb || !this.enabled || !this.ambientEnabled) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const base = SHIMMER_FREQS[Math.floor(Math.random() * SHIMMER_FREQS.length)];

    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    const env = ctx.createGain();
    oscA.type = 'sine';
    oscB.type = 'sine';
    oscA.frequency.setValueAtTime(base, now);
    oscB.frequency.setValueAtTime(base * 1.003, now);

    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.011, now + 1.5);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 4.8);

    oscA.connect(env);
    oscB.connect(env);
    env.connect(this.amb.reverb);

    oscA.start(now);
    oscB.start(now);
    oscA.stop(now + 4.9);
    oscB.stop(now + 4.9);
  }

  // Called smoothly each frame from main.js to morph eerie ambient -> driving tech-industrial OST
  updateAmbient(sim, rawDt) {
    if (!this.ctx || !this.amb || !this.enabled || !this.ambientEnabled) return;
    if (this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const activeHostiles = sim.enemies.filter((e) => !e.hijacked).length;
    const hasMissile = sim.enemies.some((e) => !e.hijacked && e.type === 'missile');
    const hasCarrier = sim.enemies.some((e) => !e.hijacked && e.type === 'carrier');
    const activeJammers = sim.enemies.filter((e) => !e.hijacked && e.type === 'jammer' && e.jamDisabled <= 0).length;
    const lowHull = Math.max(0, (60 - sim.hub.hp) / 60);

    // Progression curve: Wave 1-2 eerie surveillance -> Wave 4-6 driving groove -> Wave 7-10+ full industrial swarm climax
    const waveProg = sim.mode === 'playing' ? Math.min(1, Math.max(0, (sim.wave - 1) / 8.0)) : 0;
    const swarmLoad = Math.min(1, activeHostiles / 22);
    const activeWaveMult = sim.waveActive || activeHostiles > 0 ? 1.0 : 0.28;

    const rawIntensity =
      sim.mode !== 'playing'
        ? 0.05
        : Math.max(
            0.05,
            Math.min(
              1.0,
              (waveProg * 0.56 +
                swarmLoad * 0.44 +
                (hasMissile ? 0.24 : 0) +
                (hasCarrier ? 0.18 : 0) +
                activeJammers * 0.08 +
                lowHull * 0.22) *
                activeWaveMult
            )
          );

    // Smooth intensity inertia (rises swiftly under assault, breathes down gently when wave clears)
    const inertia = rawIntensity > this.lastIntensity ? 1.8 : 0.75;
    this.lastIntensity += (rawIntensity - this.lastIntensity) * Math.min(1, rawDt * inertia);
    const t = this.lastIntensity;

    // 1. Master gain ducks gently on Pause
    const targetGain = sim.paused ? 0.3 : 0.8;
    this.amb.masterGain.gain.setTargetAtTime(targetGain, now, 0.25);

    // 2. Time-dilation underwater lowpass sweep when Space 0.22x is engaged
    const targetToneHz = sim.slowMo && sim.mode === 'playing' ? 320 : 7200;
    this.amb.toneFilter.frequency.setTargetAtTime(targetToneHz, now, 0.16);

    // 3. Drone pad filter opens & Phrygian Eb2 shadow voice rises with intensity
    this.amb.padFilter.frequency.setTargetAtTime(180 + t * 320, now, 0.45);
    this.amb.tensionVoice.gain.gain.setTargetAtTime(0.0001 + t * 0.044, now, 0.55);

    // 4. RF airflow static responds to hostile EW jammers
    this.amb.rfGain.gain.setTargetAtTime(0.018 + activeJammers * 0.015 + (sim.exfilTimer > 0 ? 0.009 : 0), now, 0.35);
    this.amb.rfFilter.frequency.setTargetAtTime(640 + activeJammers * 260, now, 0.4);

    if (sim.paused) {
      this.nextStepTime = now + 0.08;
      return;
    }

    // 5. Sample-accurate 16th-note Tech-Industrial OST Sequencer
    if (this.nextStepTime < now - 0.2) {
      this.nextStepTime = now + 0.04;
    }
    const baseStepDur = 60 / this.bpm / 4; // ~0.121s at 124 BPM
    const stepDur = sim.slowMo && sim.mode === 'playing' ? baseStepDur * 1.55 : baseStepDur;

    let guard = 0;
    while (this.nextStepTime < now + 0.12 && guard < 6) {
      this.scheduleSequencerStep(this.nextStepTime, this.stepIndex, t, sim.exfilTimer > 0);
      this.nextStepTime += stepDur;
      this.stepIndex = (this.stepIndex + 1) % 64;
      guard++;
    }

    // 6. Sparse eerie Phrygian glass motifs (more prominent during calm/early phases, subtle glint under combat)
    this.motifTimer -= rawDt;
    if (this.motifTimer <= 0) {
      const idx = Math.floor(Math.random() * PHRYGIAN_FREQS.length);
      const baseFreq = PHRYGIAN_FREQS[idx];
      const level = 0.032 * (1 - t * 0.35);
      this.triggerEerieNote(baseFreq, 0, level, 3.3);

      if (Math.random() < 0.48) {
        const stepChoices = [-1, 1, 3, 5];
        const nextIdx = Math.max(
          0,
          Math.min(PHRYGIAN_FREQS.length - 1, idx + stepChoices[Math.floor(Math.random() * stepChoices.length)])
        );
        this.triggerEerieNote(PHRYGIAN_FREQS[nextIdx], 0.42 + Math.random() * 0.3, level * 0.72, 2.9);
      }

      if (sim.exfilTimer > 0) {
        this.triggerEerieNote(baseFreq * 2, 0.18, 0.015, 2.1);
      }

      this.motifTimer = 3.2 + Math.random() * 2.8;
    }

    // 7. Occasional distant orbital harmonic shimmer
    this.shimmerTimer -= rawDt;
    if (this.shimmerTimer <= 0) {
      this.triggerHarmonicShimmer();
      this.shimmerTimer = 9.5 + Math.random() * 9.0;
    }
  }

  // ---- TACTICAL FOLEY SFX ----

  tone(freq, dur, type = 'sine', gainVal = 0.06, slideTo = null, delay = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), now + dur);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(Math.max(0.0005, gainVal), now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain);
    gain.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  noise(dur, filterFreq = 1200, gainVal = 0.05) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const sampleCount = Math.floor(ctx.sampleRate * dur);
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / sampleCount);
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = filterFreq;
    filter.Q.value = 1.4;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(Math.max(0.0005, gainVal), ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxBus);
    src.start();
  }

  playClick() {
    this.tone(860, 0.035, 'triangle', 0.04, 620);
  }

  playLock() {
    this.tone(1120, 0.04, 'square', 0.024);
    this.tone(1480, 0.06, 'sine', 0.045, null, 0.045);
  }

  playDenied() {
    this.tone(240, 0.08, 'sawtooth', 0.04, 180);
    this.tone(180, 0.09, 'sawtooth', 0.035, 150, 0.09);
  }

  playBoot() {
    this.tone(293.66, 0.11, 'sine', 0.045);
    this.tone(440.0, 0.12, 'sine', 0.045, null, 0.09);
    this.tone(587.33, 0.18, 'triangle', 0.048, null, 0.18);
  }

  playWaveStart() {
    this.tone(146.83, 0.45, 'sine', 0.075, 73.42);
    this.tone(587.33, 0.16, 'triangle', 0.032, 587.33, 0.06);
  }

  playPhaseClear() {
    this.tone(440.0, 0.10, 'triangle', 0.042);
    this.tone(587.33, 0.10, 'triangle', 0.042, null, 0.095);
    this.tone(659.25, 0.22, 'sine', 0.05, null, 0.19);
  }

  playDeploy() {
    this.tone(420, 0.08, 'triangle', 0.042, 760);
    this.tone(760, 0.09, 'sine', 0.038, 980, 0.07);
  }

  playUpgrade() {
    this.tone(440, 0.07, 'sine', 0.04);
    this.tone(660, 0.08, 'sine', 0.042, null, 0.065);
    this.tone(880, 0.14, 'triangle', 0.048, null, 0.13);
  }

  playEW() {
    this.tone(260, 0.36, 'sawtooth', 0.052, 68);
    this.noise(0.28, 720, 0.052);
  }

  playCyberStart() {
    this.tone(920, 0.05, 'square', 0.022, 1400);
    this.tone(1320, 0.05, 'square', 0.02, 1080, 0.06);
    this.tone(1560, 0.07, 'sine', 0.028, 1820, 0.12);
  }

  playCyberSuccess() {
    this.tone(740, 0.06, 'triangle', 0.042);
    this.tone(988, 0.06, 'triangle', 0.042, null, 0.055);
    this.tone(1480, 0.18, 'sine', 0.052, null, 0.11);
  }

  playHit() {
    this.tone(520, 0.04, 'triangle', 0.032, 220);
  }

  playSplash() {
    this.noise(0.11, 1850, 0.042);
    this.tone(360, 0.08, 'triangle', 0.038, 140);
  }

  playHeavySplash() {
    this.noise(0.26, 540, 0.075);
    this.tone(140, 0.28, 'sawtooth', 0.058, 42);
  }

  playLaser() {
    this.tone(1680, 0.16, 'sawtooth', 0.038, 340);
    this.noise(0.12, 2600, 0.032);
  }

  playLaserSoft() {
    this.tone(1420, 0.09, 'triangle', 0.024, 480);
  }

  playAlert() {
    this.tone(880, 0.09, 'square', 0.028);
    this.tone(660, 0.12, 'square', 0.028, null, 0.11);
  }

  playBreach() {
    this.noise(0.32, 320, 0.09);
    this.tone(110, 0.34, 'sawtooth', 0.075, 38);
  }
}
