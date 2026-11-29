import type { SfxEvent } from '../types';

/**
 * Procedural Web Audio API SFX Synthesizer for Hyrule Survivors.
 * 100% synthesized (zero external audio files), voice-throttled, click-free.
 */

// D major pentatonic pitches (Hz) for escalating XP chime combo
const XP_PENTATONIC_HZ = [
  587.33, // D5
  659.25, // E5
  739.99, // F#5
  880.0,  // A5
  987.77, // B5
  1174.66, // D6
  1318.51, // E6
  1479.98, // F#6
  1760.0, // A6
  1975.53, // B6
];

// Minimum interval (seconds) between repeated triggers of the same SFX
const MIN_INTERVAL: Partial<Record<SfxEvent, number>> = {
  enemyHit: 0.045,
  critHit: 0.055,
  orbiterHit: 0.06,
  chuchuPop: 0.05,
  enemyDeath: 0.055,
  xpPickup: 0.045,
  rupeePickup: 0.05,
  footstep: 0.16,
  swordSlash: 0.08,
  boomerang: 0.1,
  whirlwind: 0.12,
  uiHover: 0.04,
};

export class SfxSynth {
  private ctx: AudioContext;
  private out: AudioNode;
  private whiteNoise: AudioBuffer;
  private pinkNoise: AudioBuffer;
  private lastPlayed = new Map<SfxEvent, number>();
  private xpCombo = 0;
  private lastXpAt = -10;

  constructor(ctx: AudioContext, destination: AudioNode) {
    this.ctx = ctx;
    this.out = destination;
    this.whiteNoise = this.createWhiteNoiseBuffer(ctx, 1.8);
    this.pinkNoise = this.createPinkNoiseBuffer(ctx, 1.8);
  }

  private createWhiteNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private createPinkNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    }
    return buffer;
  }

  private canPlay(id: SfxEvent): boolean {
    const now = this.ctx.currentTime;
    const minGap = MIN_INTERVAL[id] ?? 0.025;
    const prev = this.lastPlayed.get(id) ?? -10;
    if (now - prev < minGap) return false;
    this.lastPlayed.set(id, now);
    return true;
  }

  private jitter(base: number, pct = 0.05): number {
    return base * (1 + (Math.random() * 2 - 1) * pct);
  }

  private spawnNoise(
    buffer: AudioBuffer,
    startTime: number,
    duration: number,
    filterType: BiquadFilterType,
    freqStart: number,
    freqEnd: number,
    q: number,
    gainPeak: number,
    attack = 0.008,
  ): void {
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const maxOffset = Math.max(0, buffer.duration - duration - 0.05);
    const offset = maxOffset > 0 ? Math.random() * maxOffset : 0;

    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.setValueAtTime(q, startTime);
    filter.frequency.setValueAtTime(Math.max(20, freqStart), startTime);
    if (freqEnd !== freqStart) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), startTime + duration);
    }

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(gainPeak, startTime + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.out);

    src.start(startTime, offset, duration + 0.02);
    src.stop(startTime + duration + 0.03);
  }

  private spawnTone(
    type: OscillatorType,
    startTime: number,
    duration: number,
    freqStart: number,
    freqEnd: number,
    gainPeak: number,
    attack = 0.006,
    detuneCents = 0,
  ): void {
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freqStart), startTime);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), startTime + duration);
    }
    if (detuneCents !== 0) {
      osc.detune.setValueAtTime(detuneCents, startTime);
    }

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(gainPeak, startTime + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(this.out);

    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  public play(id: SfxEvent, pitchVariance = 0.05): void {
    if (!this.canPlay(id)) return;
    const t = this.ctx.currentTime;
    const pv = Math.max(0, Math.min(0.25, pitchVariance));
    const p = (hz: number) => this.jitter(hz, pv);

    switch (id) {
      case 'swordSlash': {
        this.spawnNoise(this.pinkNoise, t, 0.16, 'bandpass', p(2200), p(520), 1.6, 0.34, 0.012);
        this.spawnNoise(this.whiteNoise, t, 0.09, 'highpass', 3200, 1400, 0.8, 0.12, 0.006);
        this.spawnTone('triangle', t, 0.15, p(1680), p(980), 0.09, 0.004);
        this.spawnTone('sine', t + 0.01, 0.2, p(2520), p(1880), 0.055, 0.005);
        break;
      }

      case 'spinAttack': {
        this.spawnNoise(this.pinkNoise, t, 0.42, 'bandpass', 600, 2600, 2.2, 0.32, 0.04);
        this.spawnNoise(this.pinkNoise, t + 0.12, 0.38, 'bandpass', 2400, 480, 1.8, 0.28, 0.03);
        const notes = [587.33, 880.0, 1479.98];
        notes.forEach((hz, idx) => {
          this.spawnTone('triangle', t + idx * 0.028, 0.45, hz, hz * 1.01, 0.075, 0.015);
          this.spawnTone('sine', t + idx * 0.028, 0.55, hz * 2, hz * 1.99, 0.035, 0.02);
        });
        break;
      }

      case 'bowShot': {
        this.spawnTone('triangle', t, 0.14, p(290), p(92), 0.22, 0.003);
        this.spawnTone('sine', t, 0.09, p(580), p(240), 0.11, 0.002);
        this.spawnNoise(this.whiteNoise, t + 0.015, 0.18, 'bandpass', p(3400), p(1600), 4.2, 0.16, 0.01);
        break;
      }

      case 'boomerang': {
        for (let i = 0; i < 3; i++) {
          const offset = i * 0.075;
          this.spawnNoise(this.pinkNoise, t + offset, 0.085, 'bandpass', p(780 + i * 160), 1400 - i * 100, 3.0, 0.18, 0.015);
          this.spawnTone('sine', t + offset, 0.06, p(420 + i * 35), 310, 0.055, 0.008);
        }
        break;
      }

      case 'bombThrow': {
        this.spawnTone('sine', t, 0.08, p(987.77), p(1479.98), 0.12, 0.004);
        this.spawnNoise(this.pinkNoise, t + 0.01, 0.14, 'bandpass', 900, 1800, 1.5, 0.14, 0.01);
        break;
      }

      case 'bombExplode': {
        this.spawnTone('sine', t, 0.05, 1760, 2349.3, 0.1, 0.002);
        this.spawnTone('sine', t + 0.02, 0.42, 130, 28, 0.42, 0.005);
        this.spawnNoise(this.pinkNoise, t + 0.02, 0.48, 'lowpass', 1500, 140, 1.2, 0.44, 0.006);
        this.spawnTone('triangle', t + 0.03, 0.32, 880, 440, 0.09, 0.01);
        this.spawnTone('sine', t + 0.04, 0.46, 1318.5, 659.25, 0.06, 0.015);
        break;
      }

      case 'orbiterHit': {
        // Crystalline Sheikah rune shield strike
        this.spawnTone('triangle', t, 0.14, p(1174.66), p(880), 0.13, 0.003);
        this.spawnTone('sine', t, 0.18, p(2349.32), p(1760), 0.06, 0.003);
        this.spawnNoise(this.whiteNoise, t, 0.05, 'bandpass', 2800, 1200, 2.4, 0.1, 0.002);
        break;
      }

      case 'lightning': {
        this.spawnNoise(this.whiteNoise, t, 0.09, 'highpass', 2400, 900, 1.0, 0.34, 0.002);
        this.spawnTone('sawtooth', t, 0.14, p(1180), 190, 0.11, 0.002);
        this.spawnTone('square', t + 0.02, 0.08, p(2200), 640, 0.06, 0.002);
        this.spawnNoise(this.pinkNoise, t + 0.05, 0.55, 'lowpass', 620, 95, 1.4, 0.38, 0.025);
        this.spawnTone('sine', t + 0.05, 0.48, 96, 34, 0.24, 0.02);
        break;
      }

      case 'whirlwind': {
        this.spawnNoise(this.pinkNoise, t, 0.38, 'bandpass', p(520), p(1680), 2.4, 0.25, 0.06);
        this.spawnTone('sine', t + 0.03, 0.34, p(520), p(780), 0.055, 0.05);
        break;
      }

      case 'enemyHit': {
        this.spawnTone('sine', t, 0.085, p(195), p(62), 0.24, 0.002);
        this.spawnNoise(this.whiteNoise, t, 0.05, 'bandpass', p(1900), 600, 1.4, 0.18, 0.002);
        break;
      }

      case 'critHit': {
        this.spawnTone('sine', t, 0.1, p(230), 68, 0.28, 0.002);
        this.spawnNoise(this.whiteNoise, t, 0.06, 'bandpass', 2600, 900, 1.3, 0.2, 0.002);
        this.spawnTone('triangle', t, 0.26, 1318.51, 1318.51, 0.14, 0.003);
        this.spawnTone('sine', t, 0.32, 2637.02, 2637.02, 0.09, 0.003);
        break;
      }

      case 'chuchuPop': {
        this.spawnTone('sine', t, 0.09, p(210), p(680), 0.22, 0.003);
        this.spawnNoise(this.whiteNoise, t + 0.04, 0.06, 'bandpass', 1400, 2600, 3.5, 0.14, 0.003);
        break;
      }

      case 'enemyDeath': {
        this.spawnNoise(this.pinkNoise, t, 0.22, 'bandpass', p(1150), 260, 1.1, 0.24, 0.008);
        this.spawnTone('sine', t, 0.14, p(360), 120, 0.13, 0.005);
        break;
      }

      case 'heroHurt': {
        this.spawnTone('sine', t, 0.2, 155, 42, 0.36, 0.004);
        this.spawnNoise(this.pinkNoise, t, 0.16, 'lowpass', 900, 180, 1.0, 0.25, 0.004);
        this.spawnTone('sawtooth', t, 0.18, 220, 185, 0.09, 0.005);
        this.spawnTone('triangle', t + 0.01, 0.22, 233.08, 196, 0.08, 0.005);
        break;
      }

      case 'xpPickup': {
        if (t - this.lastXpAt < 0.65) {
          this.xpCombo = Math.min(XP_PENTATONIC_HZ.length - 1, this.xpCombo + 1);
        } else {
          this.xpCombo = 0;
        }
        this.lastXpAt = t;
        const hz = XP_PENTATONIC_HZ[this.xpCombo];
        this.spawnTone('sine', t, 0.22, hz, hz * 1.003, 0.14, 0.003);
        this.spawnTone('triangle', t, 0.14, hz * 2, hz * 2, 0.045, 0.003);
        break;
      }

      case 'rupeePickup': {
        this.spawnTone('triangle', t, 0.16, 987.77, 987.77, 0.15, 0.003);
        this.spawnTone('sine', t, 0.18, 1975.53, 1975.53, 0.06, 0.003);
        this.spawnTone('triangle', t + 0.075, 0.28, 1318.51, 1318.51, 0.17, 0.003);
        this.spawnTone('sine', t + 0.075, 0.3, 2637.02, 2637.02, 0.07, 0.003);
        break;
      }

      case 'heal': {
        const notes = [739.99, 932.33, 1108.73, 1479.98];
        notes.forEach((hz, idx) => {
          const st = t + idx * 0.055;
          this.spawnTone('sine', st, 0.32, hz, hz, 0.12, 0.006);
          this.spawnTone('triangle', st, 0.22, hz * 2, hz * 2, 0.035, 0.006);
        });
        break;
      }

      case 'dash': {
        this.spawnNoise(this.pinkNoise, t, 0.24, 'bandpass', 650, 2400, 1.8, 0.3, 0.015);
        this.spawnNoise(this.whiteNoise, t + 0.04, 0.2, 'highpass', 2200, 900, 0.9, 0.11, 0.01);
        this.spawnTone('sine', t, 0.16, 320, 640, 0.08, 0.01);
        break;
      }

      case 'footstep': {
        this.spawnNoise(this.pinkNoise, t, 0.055, 'bandpass', this.jitter(1400, 0.15), 700, 1.5, 0.075, 0.005);
        break;
      }

      case 'levelUp': {
        const arp = [587.33, 739.99, 880.0, 1174.66, 1318.51, 1479.98];
        arp.forEach((hz, idx) => {
          const st = t + idx * 0.068;
          this.spawnTone('triangle', st, 0.52, hz, hz, 0.13, 0.006);
          this.spawnTone('sine', st, 0.65, hz * 2, hz * 2, 0.055, 0.008);
        });
        this.spawnTone('sine', t + 0.34, 0.9, 293.66, 293.66, 0.12, 0.02);
        this.spawnTone('sine', t + 0.34, 0.9, 440.0, 440.0, 0.09, 0.02);
        break;
      }

      case 'chestOpen': {
        const rise = [440.0, 493.88, 554.37, 587.33];
        rise.forEach((hz, idx) => {
          this.spawnTone('triangle', t + idx * 0.085, 0.14, hz, hz * 1.01, 0.1, 0.008);
        });
        const fanfareStart = t + 0.36;
        const chord = [587.33, 739.99, 880.0, 1174.66, 1479.98];
        chord.forEach((hz, idx) => {
          this.spawnTone('triangle', fanfareStart + idx * 0.02, 0.85, hz, hz, 0.11, 0.01);
          this.spawnTone('sine', fanfareStart + idx * 0.02, 0.95, hz * 2, hz * 2, 0.045, 0.012);
        });
        break;
      }

      case 'evolution': {
        // Grand radiant ancient weapon awakening fanfare
        const notes = [440.0, 587.33, 739.99, 880.0, 1174.66, 1479.98, 1760.0];
        notes.forEach((hz, idx) => {
          const st = t + idx * 0.072;
          this.spawnTone('triangle', st, 0.72, hz, hz, 0.13, 0.008);
          this.spawnTone('sine', st, 0.88, hz * 2, hz * 2, 0.05, 0.01);
        });
        this.spawnNoise(this.pinkNoise, t + 0.25, 0.7, 'bandpass', 900, 3200, 2.0, 0.16, 0.08);
        break;
      }

      case 'bossSpawn': {
        this.spawnTone('sawtooth', t, 1.35, 73.42, 69.3, 0.16, 0.08);
        this.spawnTone('sine', t, 1.45, 73.42, 65.41, 0.25, 0.05);
        this.spawnNoise(this.pinkNoise, t, 1.1, 'lowpass', 380, 110, 2.0, 0.22, 0.06);
        const stinger = [1479.98, 1567.98, 1479.98, 1567.98, 1174.66, 1244.51];
        stinger.forEach((hz, idx) => {
          const st = t + 0.12 + idx * 0.095;
          this.spawnTone('triangle', st, 0.24, hz, hz, 0.13, 0.003);
          this.spawnTone('sine', st, 0.28, hz * 0.5, hz * 0.5, 0.09, 0.003);
        });
        break;
      }

      case 'bloodMoon': {
        // Eerie rising Blood Moon swell + low dissonant chime
        this.spawnTone('sine', t, 1.6, 55.0, 49.0, 0.28, 0.18);
        this.spawnTone('sawtooth', t + 0.05, 1.4, 146.83, 138.59, 0.09, 0.2);
        this.spawnNoise(this.pinkNoise, t, 1.5, 'bandpass', 240, 880, 2.6, 0.22, 0.22);
        this.spawnTone('triangle', t + 0.45, 0.9, 622.25, 587.33, 0.09, 0.02);
        break;
      }

      case 'potBreak': {
        // Ceramic shatter crunch + hollow pop
        this.spawnNoise(this.whiteNoise, t, 0.14, 'highpass', 1800, 700, 1.1, 0.26, 0.002);
        this.spawnTone('triangle', t, 0.08, p(640), 210, 0.16, 0.002);
        this.spawnTone('sine', t + 0.03, 0.09, p(1180), 480, 0.1, 0.002);
        break;
      }

      case 'uiHover': {
        this.spawnTone('sine', t, 0.045, 1318.51, 1479.98, 0.065, 0.002);
        break;
      }

      case 'uiClick': {
        this.spawnTone('sine', t, 0.09, 880.0, 1318.51, 0.12, 0.002);
        this.spawnTone('triangle', t + 0.02, 0.11, 1760.0, 1760.0, 0.055, 0.002);
        break;
      }

      case 'gameover': {
        // Wistful descending minor piano cadence
        const notes = [440.0, 392.0, 349.23, 293.66];
        notes.forEach((hz, idx) => {
          const st = t + idx * 0.26;
          this.spawnTone('triangle', st, 0.9, hz, hz, 0.12, 0.015);
          this.spawnTone('sine', st, 1.1, hz * 0.5, hz * 0.5, 0.09, 0.02);
        });
        break;
      }

      case 'victory': {
        // Triumphant radiant Hyrule dawn fanfare
        const melody = [587.33, 739.99, 880.0, 1174.66, 987.77, 1174.66, 1479.98];
        const times = [0, 0.12, 0.24, 0.36, 0.56, 0.68, 0.82];
        melody.forEach((hz, idx) => {
          const st = t + times[idx];
          const dur = idx === melody.length - 1 ? 1.4 : 0.36;
          this.spawnTone('triangle', st, dur, hz, hz, 0.14, 0.008);
          this.spawnTone('sine', st, dur + 0.15, hz * 2, hz * 2, 0.055, 0.01);
        });
        this.spawnTone('sine', t + 0.82, 1.5, 293.66, 293.66, 0.14, 0.02);
        this.spawnTone('sine', t + 0.82, 1.5, 440.0, 440.0, 0.1, 0.02);
        break;
      }
    }
  }
}
