// ARGOS // OS — Seeded random numbers for the simulation (mulberry32).
// The whole generator state is one uint32, so a replay needs only the seed.

export class Rng {
  constructor(seed) {
    this.state = seed >>> 0;
  }

  // Uniform float in [0, 1).
  next() {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}

export function randomSeed() {
  return (Math.random() * 4294967296) >>> 0;
}
