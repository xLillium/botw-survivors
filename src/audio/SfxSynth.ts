import type { SfxEvent } from '../types';

/**
 * Procedural Web Audio API SFX Synthesizer for Hyrule Survivors.
 * 100% synthesized (zero external audio files), voice-throttled, click-free.
 */

// 13-step BotW D-major pentatonic / Lydian crystalline chime cascade (chainStep 0..12)
const XP_CHAIN_SEMITONES = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26, 28] as const;
const XP_BASE_HZ = 587.33; // D5

// Minimum interval (seconds) between repeated triggers of the same SFX
const MIN_INTERVAL: Partial<Record<SfxEvent, number>> = {
  enemyHit: 0.038,
  critHit: 0.048,
  orbiterHit: 0.055,
  chuchuPop: 0.045,
  enemyDeath: 0.048,
  xpPickup: 0.036,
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
  private heartbeatGain: GainNode;
  private heartbeatSilenced = true;

  private whiteNoise: AudioBuffer;
  private pinkNoise: AudioBuffer;
  private lastPlayed = new Map<SfxEvent, number>();

  // Rolling combat hit density tracker (zero-allocation dynamic anti-clip scaling)
  private recentHitEnergy = 0;
  private lastCombatAt = -10;

  // Fallback combo tracker when playSfx('xpPickup') is invoked directly
  private xpCombo = 0;
  private lastXpAt = -10;

  constructor(ctx: AudioContext, destination: AudioNode) {
    this.ctx = ctx;
    this.out = destination;
    this.heartbeatGain = ctx.createGain();
    this.heartbeatGain.gain.value = 1.0;
    this.heartbeatGain.connect(this.out);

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

  /**
   * Computes a smooth gain multiplier [0.46..1.0] based on recent rapid combat triggers
   * so dense multi-enemy slashes stay punchy and layered without distorting the compressor.
   */
  private acquireCombatDensityScale(t: number, weight = 1.0): number {
    const elapsed = Math.max(0, t - this.lastCombatAt);
    this.recentHitEnergy *= Math.exp(-elapsed / 0.22);
    const scale = Math.max(0.46, 1 / (1 + this.recentHitEnergy * 0.36));
    this.recentHitEnergy = Math.min(4.5, this.recentHitEnergy + weight);
    this.lastCombatAt = t;
    return scale;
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
    dest: AudioNode = this.out,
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

    const safePeak = Math.max(0.0002, gainPeak);
    const safeAttack = Math.min(attack, duration * 0.45);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(safePeak, startTime + safeAttack);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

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
    dest: AudioNode = this.out,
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

    const safePeak = Math.max(0.0002, gainPeak);
    const safeAttack = Math.min(attack, duration * 0.45);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(safePeak, startTime + safeAttack);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(dest);

    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  /**
   * Pitch-rising BotW pentatonic / Lydian crystalline XP chime cascade (chainStep 0..12).
   */
  public playXpChain(chainStep: number): void {
    if (this.ctx.state !== 'running') return;
    if (!this.canPlay('xpPickup')) return;
    const t = this.ctx.currentTime;
    const step = Math.max(0, Math.min(XP_CHAIN_SEMITONES.length - 1, Math.round(chainStep)));
    this.xpCombo = step;
    this.lastXpAt = t;
    this.triggerXpChime(step, t);
  }

  private triggerXpChime(step: number, t: number): void {
    const semitones = XP_CHAIN_SEMITONES[step];
    const hz = XP_BASE_HZ * Math.pow(2, semitones / 12);
    const ratio = step / (XP_CHAIN_SEMITONES.length - 1);
    // Gentle anti-clip attenuation for fast gem sweeps
    const scale = this.acquireCombatDensityScale(t, 0.35);

    // Primary crystalline chime bell
    this.spawnTone('sine', t, 0.21, hz, hz * 1.003, (0.135 + ratio * 0.02) * scale, 0.0025);
    // Delicate octave harmonic sparkle overtone (gently tamed on upper steps)
    const octaveGain = (step >= 9 ? 0.032 : 0.048) * scale;
    this.spawnTone('triangle', t, 0.13, Math.min(7600, hz * 2), Math.min(7600, hz * 2), octaveGain, 0.002, 5);
    // Shimmering fifth halo that blossoms as the chain climbs
    const fifthHz = Math.min(7400, hz * 1.4983);
    this.spawnTone('sine', t + 0.014, 0.15, fifthHz, fifthHz * 1.002, (0.018 + ratio * 0.028) * scale, 0.003, -4);
    // Peak cascade airy glint on high chain steps
    if (step >= 8) {
      const glintHz = Math.min(8200, hz * 2.0);
      this.spawnTone('sine', t + 0.028, 0.11, glintHz, glintHz, 0.024 * scale, 0.002, 7);
    }
  }

  /**
   * Warm sub-bass double-beat heartbeat ("lub-dub", ~65 Hz + ~52 Hz, 0.18 s apart)
   * paired with a delicate BotW-inspired low-heart gentle pulse ping.
   */
  public playLowHpHeartbeat(urgency = 0.5): void {
    if (this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    const u = Math.max(0, Math.min(1, urgency));

    this.heartbeatSilenced = false;
    this.heartbeatGain.gain.cancelScheduledValues(t);
    this.heartbeatGain.gain.setValueAtTime(1.0, t);

    // Beat 1: "Lub" (~65 Hz -> 36 Hz)
    this.spawnTone('sine', t, 0.16, 65, 36, 0.24 + u * 0.08, 0.012, 0, this.heartbeatGain);
    this.spawnTone('triangle', t, 0.09, 128, 62, 0.06 + u * 0.025, 0.01, 0, this.heartbeatGain);

    // Beat 2: "Dub" (~52 Hz -> 30 Hz, 0.18 s after Lub)
    const dubTime = t + 0.18;
    this.spawnTone('sine', dubTime, 0.2, 52, 30, 0.19 + u * 0.07, 0.014, 0, this.heartbeatGain);
    this.spawnTone('triangle', dubTime, 0.1, 104, 50, 0.045 + u * 0.02, 0.01, 0, this.heartbeatGain);

    // Very subtle BotW-inspired low-heart gentle pulse ping
    this.spawnTone('sine', t + 0.02, 0.14, 880, 876, 0.038 + u * 0.022, 0.012, 0, this.heartbeatGain);
    this.spawnTone('sine', t + 0.022, 0.09, 1760, 1756, 0.012 + u * 0.008, 0.014, 0, this.heartbeatGain);
  }

  /**
   * Immediately fades out any in-flight low-HP heartbeat tail (e.g. healed, muted, paused).
   */
  public stopLowHpHeartbeat(): void {
    if (this.heartbeatSilenced || this.ctx.state === 'closed') return;
    this.heartbeatSilenced = true;
    try {
      const now = this.ctx.currentTime;
      this.heartbeatGain.gain.cancelScheduledValues(now);
      this.heartbeatGain.gain.setTargetAtTime(0.0001, now, 0.015);
    } catch {
      // Ignore if AudioContext is shutting down
    }
  }

  public play(id: SfxEvent, pitchVariance = 0.05): void {
    if (this.ctx.state !== 'running') return;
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
        // Sheikah rune toss whoosh + subtle cyan activation prime tick
        this.spawnTone('sine', t, 0.075, p(1046.5), p(1567.98), 0.12, 0.003);
        this.spawnTone('sine', t + 0.085, 0.032, p(2093.0), p(2093.0), 0.055, 0.002);
        this.spawnNoise(this.pinkNoise, t + 0.01, 0.14, 'bandpass', 900, 1800, 1.5, 0.14, 0.01);
        break;
      }

      case 'bombExplode': {
        const bv = this.jitter(1, 0.06);
        const s = this.acquireCombatDensityScale(t, 1.1);
        // Cyan prime beep-beep anticipation ticks
        this.spawnTone('sine', t, 0.024, 2093.0 * bv, 2217.5 * bv, 0.1 * s, 0.002);
        this.spawnTone('sine', t + 0.03, 0.026, 2637.0 * bv, 2793.8 * bv, 0.12 * s, 0.002);

        // Detonation onset
        const boom = t + 0.052;
        // High-energy shock crack transient
        this.spawnNoise(this.whiteNoise, boom, 0.026, 'highpass', 1800 * bv, 620, 1.0, 0.28 * s, 0.002);
        // Deep sub boom + punchy low-mid slam
        this.spawnTone('sine', boom, 0.48, 145 * bv, 26, 0.42 * s, 0.004);
        this.spawnTone('triangle', boom, 0.22, 210 * bv, 48, 0.22 * s, 0.003);
        // Billowing explosion body
        this.spawnNoise(this.pinkNoise, boom + 0.004, 0.52, 'lowpass', 1650 * bv, 130, 1.25, 0.38 * s, 0.006);
        // Sheikah ancient harmonic shimmer tail
        this.spawnTone('triangle', boom + 0.012, 0.32, 880 * bv, 440 * bv, 0.085 * s, 0.008);
        this.spawnTone('sine', boom + 0.02, 0.46, 1318.5 * bv, 659.25 * bv, 0.058 * s, 0.012);

        // Crackling debris scatter
        for (let i = 0; i < 4; i++) {
          const dtDebris = boom + 0.09 + i * 0.068 + Math.random() * 0.032;
          const debrisFreq = 1750 + Math.random() * 2100;
          this.spawnNoise(
            this.whiteNoise,
            dtDebris,
            0.022 + Math.random() * 0.014,
            'bandpass',
            debrisFreq,
            debrisFreq * 0.52,
            2.6,
            (0.11 - i * 0.018) * s,
            0.002,
          );
        }
        break;
      }

      case 'orbiterHit': {
        // Crystalline Sheikah rune shield strike
        const s = this.acquireCombatDensityScale(t, 0.55);
        const ov = this.jitter(1, 0.09);
        this.spawnTone('triangle', t, 0.14, 1174.66 * ov, 880 * ov, 0.12 * s, 0.003);
        this.spawnTone('sine', t, 0.18, 2349.32 * ov, 1760 * ov, 0.055 * s, 0.003);
        this.spawnNoise(this.whiteNoise, t, 0.018, 'bandpass', 3200 * ov, 1400 * ov, 2.2, 0.12 * s, 0.0015);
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
        // Layered tactile hit with ±8-12% pitch variance & swarm anti-clip scaling
        const hitPv = Math.max(0.08, Math.min(0.12, pv < 0.08 ? 0.10 : pv));
        const hv = this.jitter(1, hitPv);
        const s = this.acquireCombatDensityScale(t, 0.85);

        // Layer 1: Crisp high-frequency impact transient/snap (16 ms filtered noise burst + woody click)
        this.spawnNoise(this.whiteNoise, t, 0.016, 'bandpass', 3600 * hv, 1450 * hv, 1.7, 0.25 * s, 0.0015);
        this.spawnTone('triangle', t, 0.015, 1180 * hv, 420 * hv, 0.09 * s, 0.001);

        // Layer 2: Punchy low-mid body thump (~180 -> 65 Hz triangle + sine sweep)
        this.spawnTone('triangle', t, 0.075, 184 * hv, 65 * hv, 0.23 * s, 0.002);
        this.spawnTone('sine', t, 0.09, 172 * hv, 58 * hv, 0.19 * s, 0.002);
        break;
      }

      case 'critHit': {
        // Layered critical hit with ±8-12% pitch variance & BotW metallic harmonic chime chord
        const critPv = Math.max(0.08, Math.min(0.12, pv < 0.08 ? 0.095 : pv));
        const cv = this.jitter(1, critPv);
        const s = this.acquireCombatDensityScale(t, 1.0);

        // Layer 1: Crisp high-frequency impact snap (18 ms)
        this.spawnNoise(this.whiteNoise, t, 0.018, 'bandpass', 4300 * cv, 1650 * cv, 1.6, 0.28 * s, 0.0015);

        // Layer 2: Punchy low-mid body thump (~190 -> 62 Hz)
        this.spawnTone('triangle', t, 0.095, 192 * cv, 64 * cv, 0.25 * s, 0.002);
        this.spawnTone('sine', t, 0.11, 174 * cv, 55 * cv, 0.22 * s, 0.002);

        // Layer 3: Bright resonant BotW metallic harmonic shimmer / high chime chord (D6 + A6 + D7)
        this.spawnTone('triangle', t, 0.25, 1174.66 * cv, 1180.0 * cv, 0.125 * s, 0.002);
        this.spawnTone('sine', t + 0.006, 0.29, 1760.0 * cv, 1766.0 * cv, 0.095 * s, 0.003, 5);
        this.spawnTone('sine', t + 0.012, 0.34, 2349.32 * cv, 2342.0 * cv, 0.072 * s, 0.003, -6);
        this.spawnTone('sine', t, 0.16, 3520.0 * cv, 3500.0 * cv, 0.036 * s, 0.002, 8);
        break;
      }

      case 'chuchuPop': {
        // Juicy gelatinous Chuchu death pop + sparkling jelly droplet splatters
        const popPv = Math.max(0.08, Math.min(0.12, pv < 0.08 ? 0.10 : pv));
        const jv = this.jitter(1, popPv);
        const s = this.acquireCombatDensityScale(t, 0.75);

        // Elastic upward bubble pop + squishy low-mid wobble
        this.spawnTone('sine', t, 0.068, 178 * jv, 760 * jv, 0.24 * s, 0.0025);
        this.spawnTone('triangle', t, 0.072, 162 * jv, 70 * jv, 0.15 * s, 0.002);
        // Crisp wet surface snap (18 ms)
        this.spawnNoise(this.whiteNoise, t + 0.015, 0.018, 'bandpass', 3200 * jv, 1750 * jv, 3.0, 0.16 * s, 0.0015);
        // Watery jelly splash + bouncing droplet blips
        this.spawnNoise(this.whiteNoise, t + 0.038, 0.06, 'bandpass', 2200 * jv, 4100 * jv, 3.6, 0.12 * s, 0.003);
        this.spawnTone('sine', t + 0.042, 0.045, 920 * jv, 1480 * jv, 0.065 * s, 0.002);
        this.spawnTone('sine', t + 0.082, 0.042, 1180 * jv, 1740 * jv, 0.05 * s, 0.002);
        break;
      }

      case 'enemyDeath': {
        // Layered kill pop: crisp snap + body thump + airy puff + BotW harmonic shimmer
        const deathPv = Math.max(0.08, Math.min(0.12, pv < 0.08 ? 0.10 : pv));
        const dv = this.jitter(1, deathPv);
        const s = this.acquireCombatDensityScale(t, 0.9);

        // Layer 1: Crisp pop transient (18 ms)
        this.spawnNoise(this.whiteNoise, t, 0.018, 'bandpass', 2900 * dv, 1150 * dv, 1.5, 0.18 * s, 0.0015);
        // Layer 2: Body drop thump + dissipating smoke puff
        this.spawnTone('triangle', t, 0.105, 182 * dv, 62 * dv, 0.18 * s, 0.002);
        this.spawnNoise(this.pinkNoise, t + 0.008, 0.21, 'bandpass', 1180 * dv, 260, 1.1, 0.21 * s, 0.006);
        // Layer 3: Bright BotW kill metallic shimmer chord (F#6 + B6/C#7 spirit release)
        this.spawnTone('sine', t + 0.006, 0.22, 1479.98 * dv, 1485.0 * dv, 0.075 * s, 0.003, 4);
        this.spawnTone('sine', t + 0.018, 0.27, 2217.46 * dv, 2212.0 * dv, 0.048 * s, 0.004, -5);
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
        if (t - this.lastXpAt < 0.7) {
          this.xpCombo = Math.min(XP_CHAIN_SEMITONES.length - 1, this.xpCombo + 1);
        } else {
          this.xpCombo = 0;
        }
        this.lastXpAt = t;
        this.triggerXpChime(this.xpCombo, t);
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

  public dispose(): void {
    this.stopLowHpHeartbeat();
    try {
      this.heartbeatGain.disconnect();
    } catch {
      // Already disconnected
    }
  }
}
