/**
 * Adaptive Procedural BotW-Style Music Engine.
 *
 * Smoothly evolves across three wave-responsive intensity tiers (0..1):
 * - Low  (0.00–0.25): Sparse pastoral BotW felt piano, delicate harp plucks, airy pad swells,
 *   gentle open-air wind bed, and occasional breathy flute echoes.
 * - Mid  (0.25–0.60): Layers rhythmic pizzicato bass pulse, light shaker/woodblock motion,
 *   and richer melodic arpeggios.
 * - High (0.60–1.00 / swarms / Blood Moon / Boss): Drives urgent taiko/tom percussion hits,
 *   tense bowed low strings ostinato, and higher harmonic tension (minor-second/tritone accents
 *   & Guardian-inspired staccato piano arpeggios) — scaling smoothly back down when pressure eases.
 */

export type MusicBiome = 'morning' | 'noon' | 'dusk' | 'bloodmoon';

// Frequencies in Hz
const SCALE_MORNING = [293.66, 329.63, 369.99, 440.0, 493.88, 587.33, 659.25, 739.99, 880.0, 987.77]; // D major pentatonic
const SCALE_NOON = [293.66, 369.99, 440.0, 493.88, 554.37, 587.33, 739.99, 880.0, 1108.73, 1174.66]; // D Lydian bright
const SCALE_DUSK = [246.94, 293.66, 329.63, 369.99, 440.0, 493.88, 587.33, 659.25, 739.99, 880.0]; // B minor pentatonic
const SCALE_BLOOD = [146.83, 155.56, 220.0, 233.08, 293.66, 311.13, 415.3, 587.33, 622.25, 739.99]; // D Phrygian / diminished tension

// Rhythmic pizzicato bass progressions per biome (root / fifth / sixth / passing)
const PIZZ_MORNING = [146.83, 220.0, 164.81, 220.0, 146.83, 185.0, 220.0, 164.81]; // D3-A3-E3-F#3
const PIZZ_NOON = [146.83, 220.0, 185.0, 246.94, 146.83, 220.0, 207.65, 220.0]; // D3 Lydian lift
const PIZZ_DUSK = [123.47, 185.0, 146.83, 164.81, 123.47, 185.0, 146.83, 138.59]; // B2 Dorian/minor
const PIZZ_BLOOD = [146.83, 155.56, 146.83, 110.0, 146.83, 155.56, 130.81, 110.0]; // D3 Phrygian

// Urgent low string ostinato motifs for high-intensity swarms / Blood Moon / Boss
const LOW_STRING_D = [73.42, 73.42, 87.31, 73.42, 77.78, 73.42, 110.0, 77.78]; // D2 / F2 / Eb2 / A2
const LOW_STRING_B = [61.74, 61.74, 73.42, 61.74, 65.41, 61.74, 92.5, 65.41]; // B1 / D2 / C2 / F#2

const GUARDIAN_ARP = [1174.66, 1244.51, 1479.98, 1567.98, 1479.98, 1244.51, 1174.66, 880.0];

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export class MusicEngine {
  private ctx: AudioContext;
  private out: GainNode;
  private dryBus: GainNode;
  private wetBus: GainNode;
  private delayLeft: DelayNode;
  private delayRight: DelayNode;
  private windGain: GainNode;
  private windStarted = false;
  private windSrc: AudioBufferSourceNode | null = null;
  private windLfo: OscillatorNode | null = null;
  private percNoiseBuffer: AudioBuffer;

  private timerId: number | null = null;
  private nextStepTime = 0;
  private stepIndex = 0;
  private running = false;

  private biome: MusicBiome = 'morning';
  private intensity = 0; // 0..1 smoothly driven by AudioManager.update(dt)
  private bossActive = false;
  private pausedDucked = false;

  private lastMelodyIdx = 4;
  private restStepsRemaining = 0;
  private arpPhase = 0;

  constructor(ctx: AudioContext, destination: AudioNode) {
    this.ctx = ctx;

    this.out = ctx.createGain();
    this.out.gain.value = 0.78;
    this.out.connect(destination);

    // Warm open-air delay reverb tail (BotW piano & harp space)
    this.dryBus = ctx.createGain();
    this.dryBus.gain.value = 0.85;
    this.dryBus.connect(this.out);

    this.wetBus = ctx.createGain();
    this.wetBus.gain.value = 0.42;

    this.delayLeft = ctx.createDelay(1.2);
    this.delayLeft.delayTime.value = 0.34;
    this.delayRight = ctx.createDelay(1.2);
    this.delayRight.delayTime.value = 0.51;

    const fbLeft = ctx.createGain();
    fbLeft.gain.value = 0.38;
    const fbRight = ctx.createGain();
    fbRight.gain.value = 0.34;

    const damp = ctx.createBiquadFilter();
    damp.type = 'lowpass';
    damp.frequency.value = 2100;

    this.wetBus.connect(this.delayLeft);
    this.wetBus.connect(this.delayRight);

    this.delayLeft.connect(damp);
    this.delayRight.connect(damp);
    damp.connect(this.out);

    this.delayLeft.connect(fbLeft);
    fbLeft.connect(this.delayRight);
    this.delayRight.connect(fbRight);
    fbRight.connect(this.delayLeft);

    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.0001;
    this.windGain.connect(this.out);

    // Pre-baked short noise buffer for shaker & taiko rim/stick transients (zero runtime allocs)
    this.percNoiseBuffer = this.createPercNoiseBuffer(ctx, 0.5);
  }

  private createPercNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buf = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  public start(): void {
    if (this.running || this.ctx.state === 'closed') return;
    this.running = true;
    this.ensureWindBed();
    this.updateWindLevel();
    this.nextStepTime = this.ctx.currentTime + 0.08;

    this.timerId = window.setInterval(() => {
      this.scheduleAhead();
    }, 90);
  }

  public stop(): void {
    this.running = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.ctx.state !== 'closed') {
      try {
        const now = this.ctx.currentTime;
        this.windGain.gain.setTargetAtTime(0.0001, now, 0.35);
      } catch {
        // Ignore while closing
      }
    }
  }

  public dispose(): void {
    this.stop();
    try {
      this.windSrc?.stop();
      this.windSrc?.disconnect();
    } catch {
      // Already stopped
    }
    try {
      this.windLfo?.stop();
      this.windLfo?.disconnect();
    } catch {
      // Already stopped
    }
    this.windSrc = null;
    this.windLfo = null;
    this.windStarted = false;
  }

  public setMood(biome: MusicBiome, intensity: number, bossActive = false): void {
    this.biome = biome;
    this.intensity = clamp01(intensity);
    this.bossActive = bossActive;
    this.updateWindLevel();
  }

  public setIntensity(intensity: number): void {
    this.intensity = clamp01(intensity);
    this.updateWindLevel();
  }

  private updateWindLevel(): void {
    if (!this.running || !this.windStarted || this.ctx.state === 'closed') return;
    try {
      const baseWind = this.biome === 'bloodmoon' || this.bossActive ? 0.038 : 0.055;
      // Gently tuck wind back when dense high-intensity percussion/strings fill the mix
      const targetWind = this.pausedDucked ? 0.015 : baseWind * (1 - this.intensity * 0.25);
      this.windGain.gain.setTargetAtTime(targetWind, this.ctx.currentTime, 0.5);
    } catch {
      // Ignore while closing
    }
  }

  public setDucked(ducked: boolean): void {
    this.pausedDucked = ducked;
    if (this.ctx.state === 'closed') return;
    try {
      const now = this.ctx.currentTime;
      this.out.gain.setTargetAtTime(ducked ? 0.28 : 0.78, now, 0.25);
    } catch {
      // Ignore while closing
    }
    this.updateWindLevel();
  }

  private ensureWindBed(): void {
    if (this.windStarted || this.ctx.state === 'closed') return;
    this.windStarted = true;

    // Gentle filtered noise breeze (3.0s loop)
    const len = Math.floor(this.ctx.sampleRate * 3.0);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.025 * white) / 1.025;
      ch[i] = last * 3.2;
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 460;
    filter.Q.value = 1.4;

    // Slow LFO gently sweeping the wind resonance
    const lfo = this.ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.09;
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.value = 180;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);

    src.connect(filter);
    filter.connect(this.windGain);

    src.start();
    lfo.start();
    this.windSrc = src;
    this.windLfo = lfo;

    this.windGain.gain.setTargetAtTime(0.05, this.ctx.currentTime, 1.2);
  }

  private getEffectiveIntensity(): number {
    let eff = this.intensity;
    if (this.biome === 'bloodmoon') eff = Math.max(eff, 0.72);
    if (this.bossActive) eff = Math.max(eff, 0.88);
    return clamp01(eff);
  }

  private getStepDuration(): number {
    const eff = this.getEffectiveIntensity();
    if (this.bossActive) return 0.165; // ~91 BPM sixteenth-note urgency
    if (this.biome === 'bloodmoon') return 0.22 - eff * 0.025;
    const base = this.biome === 'dusk' ? 0.34 : 0.315;
    // Smoothly accelerates from pastoral ~0.315s down toward urgent ~0.195s at peak wave intensity
    return base - eff * 0.12;
  }

  private scheduleAhead(): void {
    if (!this.running || this.ctx.state !== 'running') return;
    const lookahead = 0.25;
    const now = this.ctx.currentTime;
    if (this.nextStepTime < now - 0.5) {
      this.nextStepTime = now + 0.05;
    }

    while (this.nextStepTime < now + lookahead) {
      this.scheduleStep(this.stepIndex, this.nextStepTime);
      this.nextStepTime += this.getStepDuration();
      this.stepIndex++;
    }
  }

  private scheduleStep(step: number, t: number): void {
    const eff = this.getEffectiveIntensity();
    const isBlood = this.biome === 'bloodmoon';

    // Smooth layer weights across Low (0.0-0.25), Mid (0.25-0.60), High (0.60-1.0)
    const pastoralWeight = 1 - smoothstep(0.52, 0.88, eff);
    const midWeight = smoothstep(0.22, 0.52, eff);
    const highWeight = smoothstep(0.56, 0.86, eff);

    const scale = isBlood
      ? SCALE_BLOOD
      : this.biome === 'noon'
        ? SCALE_NOON
        : this.biome === 'dusk'
          ? SCALE_DUSK
          : SCALE_MORNING;

    const beatPos = step % 8;

    // =========================================================================
    // TIER 1 — LOW (0.00–0.25): Sparse pastoral BotW piano/harp & airy pad
    // =========================================================================

    // 1a. Warm airy pastoral pad swell on phrase downbeats (every 16 steps)
    if (step % 16 === 0 && pastoralWeight > 0.06 && !isBlood) {
      const rootHz = this.biome === 'dusk' ? 123.47 : 146.83; // B2 or D3
      const fifthHz = this.biome === 'dusk' ? 185.0 : 220.0;
      const ninthHz = this.biome === 'dusk' ? 277.18 : 329.63;
      this.playAiryPad(t, rootHz, fifthHz, ninthHz, 3.8, 0.065 * (0.45 + 0.55 * pastoralWeight));

      // Grounding warm felt root piano note
      this.playPianoNote(t, rootHz, 3.4, 0.115 * (0.4 + 0.6 * pastoralWeight));
      if (Math.random() < 0.7) {
        this.playPianoNote(t + 0.06, fifthHz, 3.0, 0.068 * pastoralWeight);
      }
    }

    // 1b. Sparse BotW felt piano melody + signature grace notes
    if (!isBlood && !this.bossActive) {
      if (this.restStepsRemaining > 0) {
        this.restStepsRemaining--;
      } else {
        const playChance = 0.36 + eff * 0.24;
        if (Math.random() < playChance) {
          const delta = Math.floor(Math.random() * 5) - 2;
          this.lastMelodyIdx = Math.max(2, Math.min(scale.length - 1, this.lastMelodyIdx + delta));
          const freq = scale[this.lastMelodyIdx];
          const vel = (0.11 + Math.random() * 0.07) * (0.65 + 0.35 * pastoralWeight);
          this.playPianoNote(t, freq, 1.85, vel, highWeight > 0.5);

          if (Math.random() < 0.3) {
            const graceIdx = Math.min(scale.length - 1, this.lastMelodyIdx + 1);
            this.playPianoNote(t + 0.13, scale[graceIdx], 1.35, vel * 0.7);
            this.restStepsRemaining = 2 + Math.floor(Math.random() * 3);
          } else {
            this.restStepsRemaining = 1 + Math.floor(Math.random() * 3);
          }
        }
      }

      // 1c. Delicate pastoral harp plucks / gentle rolled chord (especially audible in Low 0.0-0.25)
      if (step % 8 === 4 && pastoralWeight > 0.15 && Math.random() < 0.68) {
        const baseIdx = 2 + Math.floor(Math.random() * 4);
        const h1 = scale[baseIdx];
        const h2 = scale[Math.min(scale.length - 1, baseIdx + 2)];
        const harpVol = 0.072 * pastoralWeight;
        this.playHarpNote(t, h1, 1.45, harpVol);
        this.playHarpNote(t + 0.11, h2, 1.55, harpVol * 0.82);
        if (Math.random() < 0.45) {
          const h3 = scale[Math.min(scale.length - 1, baseIdx + 4)];
          this.playHarpNote(t + 0.22, h3, 1.65, harpVol * 0.65);
        }
      }

      // 1d. Occasional airy flute echo in calm exploration
      if (step % 24 === 8 && eff < 0.48 && Math.random() < 0.62) {
        const fluteHz = scale[Math.min(scale.length - 1, 5 + Math.floor(Math.random() * 4))];
        this.playFluteNote(t, fluteHz, 1.35, 0.052 * pastoralWeight);
        if (Math.random() < 0.5) {
          const nextHz = scale[Math.max(4, Math.min(scale.length - 1, 5 + Math.floor(Math.random() * 3)))];
          this.playFluteNote(t + 0.42, nextHz, 1.5, 0.042 * pastoralWeight);
        }
      }
    }

    // =========================================================================
    // TIER 2 — MID (0.25–0.60): Pizzicato bass, shaker/woodblock, melodic arpeggios
    // =========================================================================
    if (midWeight > 0.02) {
      // 2a. Rhythmic pizzicato bass pulse
      const pizzSeq = isBlood
        ? PIZZ_BLOOD
        : this.biome === 'noon'
          ? PIZZ_NOON
          : this.biome === 'dusk'
            ? PIZZ_DUSK
            : PIZZ_MORNING;
      if (beatPos === 0 || beatPos === 3 || beatPos === 4 || beatPos === 6) {
        const pizzHz = pizzSeq[(step >> 1) % pizzSeq.length];
        const accent = beatPos === 0 ? 1.0 : beatPos === 4 ? 0.85 : 0.68;
        this.playPizzicatoBass(t, pizzHz, 0.135 * midWeight * accent);
      }

      // 2b. Light shaker motion on off-beats
      if (step % 2 === 1) {
        const shakerAccent = step % 4 === 3 ? 1.0 : 0.62;
        this.playShaker(t, 0.042 * midWeight * shakerAccent);
      }

      // 2c. Syncopated wooden woodblock ticks (signature BotW skirmish groove)
      if (beatPos === 2 || beatPos === 6 || (beatPos === 5 && eff > 0.42)) {
        const wbFreq = beatPos === 2 ? 960 : beatPos === 6 ? 780 : 1120;
        this.playWoodblock(t, wbFreq, 0.068 * midWeight * (1 - highWeight * 0.35));
      }

      // 2d. Richer melodic harp/piano arpeggios weaving through the scale
      if (!this.bossActive && step % 2 === 0 && (beatPos === 0 || beatPos === 2 || beatPos === 4 || beatPos === 6)) {
        const arpPattern = [2, 4, 5, 7, 6, 4, 5, 8];
        const scaleIdx = arpPattern[this.arpPhase % arpPattern.length];
        this.arpPhase++;
        const arpHz = scale[Math.min(scale.length - 1, scaleIdx)];
        const arpVol = 0.058 * midWeight * (isBlood ? 0.7 : 1.0);
        this.playHarpNote(t, arpHz, 0.62, arpVol);
      }

      // Supportive earthy hand-drum pulse bridging Mid -> High
      if (beatPos === 0 || beatPos === 5) {
        this.playHandDrum(t, 92, 0.16 * midWeight * (1 - highWeight * 0.4));
      } else if (beatPos === 3) {
        this.playHandDrum(t, 148, 0.1 * midWeight * (1 - highWeight * 0.4));
      }
    }

    // =========================================================================
    // TIER 3 — HIGH (0.60–1.00 / Swarms / Blood Moon / Boss):
    // Urgent taiko/toms, tense bowed low strings ostinato, harmonic tension
    // =========================================================================
    if (highWeight > 0.02) {
      // 3a. Urgent taiko & tom war-percussion hits
      if (beatPos === 0 || beatPos === 4) {
        this.playTaikoHit(t, 98, 0.28 * highWeight);
      } else if (beatPos === 3 || (beatPos === 6 && highWeight > 0.45)) {
        this.playTaikoHit(t, 114, 0.2 * highWeight);
      }

      if (beatPos === 2 || beatPos === 5 || (beatPos === 7 && highWeight > 0.55)) {
        const tomHz = beatPos === 2 ? 175 : beatPos === 5 ? 148 : 210;
        this.playTomHit(t, tomHz, 0.15 * highWeight);
      }

      // 3b. Tense bowed low strings driving ostinato
      const lowSeq = this.biome === 'dusk' ? LOW_STRING_B : LOW_STRING_D;
      const stringHz = lowSeq[step % lowSeq.length];
      const stringAccent = beatPos === 0 || beatPos === 4 ? 1.0 : 0.74;
      this.playLowStringOstinato(t, stringHz, this.getStepDuration() * 1.15, 0.105 * highWeight * stringAccent);

      // 3c. Higher harmonic tension: sharp dissonant minor-second / tritone piano stabs
      if (isBlood || this.bossActive || highWeight > 0.45) {
        if (beatPos === 0 || (beatPos === 5 && Math.random() < 0.6)) {
          const tensionIdx = Math.floor(Math.random() * SCALE_BLOOD.length);
          const hz = isBlood || this.bossActive ? SCALE_BLOOD[tensionIdx] : scale[Math.min(scale.length - 1, 4 + (step % 5))];
          this.playPianoNote(t, hz, 1.1, 0.115 * highWeight, true);
          // Minor-second eerie cluster overtone for peak harmonic tension
          if (isBlood || this.bossActive || highWeight > 0.68) {
            this.playPianoNote(t + 0.025, hz * 1.05946, 0.85, 0.068 * highWeight, true);
          }
        }
      }

      // 3d. Boss / Peak Swarm Guardian staccato piano arpeggio
      if (this.bossActive || (isBlood && highWeight > 0.65) || highWeight > 0.82) {
        const arpHz = GUARDIAN_ARP[step % GUARDIAN_ARP.length];
        const accent = step % 4 === 0 ? 0.11 : 0.068;
        const guardScale = this.bossActive ? 1.0 : (highWeight - 0.6) / 0.4;
        this.playPianoNote(t, arpHz, 0.24, accent * clamp01(guardScale), true);
      }

      // 3e. Deep sub-bass pulse accent on Blood Moon / Boss downbeats
      if ((isBlood || this.bossActive) && (beatPos === 0 || beatPos === 2)) {
        this.playSubPulse(t, beatPos === 0 ? 58 : 50, (beatPos === 0 ? 0.22 : 0.14) * highWeight);
      }
    }
  }

  private playAiryPad(
    t: number,
    rootHz: number,
    fifthHz: number,
    ninthHz: number,
    dur: number,
    vol: number,
  ): void {
    const voices = [
      { hz: rootHz, gain: vol },
      { hz: fifthHz, gain: vol * 0.68 },
      { hz: ninthHz, gain: vol * 0.42 },
    ];

    for (const v of voices) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(v.hz, t);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(Math.max(400, v.hz * 3.2), t);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(Math.max(0.0002, v.gain), t + 0.7);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.wetBus);
      gain.connect(this.dryBus);

      osc.start(t);
      osc.stop(t + dur + 0.05);
    }
  }

  private playPianoNote(t: number, freq: number, dur: number, vol: number, sharp = false): void {
    const osc1 = this.ctx.createOscillator();
    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, t);

    const osc2 = this.ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2, t);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(sharp ? Math.min(6200, freq * 7) : Math.min(3600, freq * 4.5), t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(320, freq * 1.4), t + dur);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, vol), t + (sharp ? 0.005 : 0.014));
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    const overGain = this.ctx.createGain();
    overGain.gain.value = sharp ? 0.35 : 0.22;

    osc1.connect(filter);
    osc2.connect(overGain);
    overGain.connect(filter);
    filter.connect(gain);

    gain.connect(this.dryBus);
    gain.connect(this.wetBus);

    osc1.start(t);
    osc2.start(t);
    osc1.stop(t + dur + 0.03);
    osc2.stop(t + dur + 0.03);
  }

  private playHarpNote(t: number, freq: number, dur: number, vol: number): void {
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t);

    const over = this.ctx.createOscillator();
    over.type = 'sine';
    over.frequency.setValueAtTime(freq * 2, t);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(5400, freq * 6), t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(400, freq * 1.5), t + dur);

    const overGain = this.ctx.createGain();
    overGain.gain.value = 0.28;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, vol), t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc.connect(filter);
    over.connect(overGain);
    overGain.connect(filter);
    filter.connect(gain);

    gain.connect(this.dryBus);
    gain.connect(this.wetBus);

    osc.start(t);
    over.start(t);
    osc.stop(t + dur + 0.03);
    over.stop(t + dur + 0.03);
  }

  private playFluteNote(t: number, freq: number, dur: number, vol: number): void {
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);

    // Subtle breath vibrato
    const vib = this.ctx.createOscillator();
    vib.type = 'sine';
    vib.frequency.value = 5.2;
    const vibGain = this.ctx.createGain();
    vibGain.gain.value = freq * 0.007;
    vib.connect(vibGain);
    vibGain.connect(osc.frequency);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, vol), t + 0.16);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc.connect(gain);
    gain.connect(this.dryBus);
    gain.connect(this.wetBus);

    osc.start(t);
    vib.start(t);
    osc.stop(t + dur + 0.04);
    vib.stop(t + dur + 0.04);
  }

  private playPizzicatoBass(t: number, freq: number, vol: number): void {
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq * 1.01, t);
    osc.frequency.exponentialRampToValueAtTime(freq, t + 0.035);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(freq * 4.5, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(140, freq * 1.3), t + 0.22);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, vol), t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.dryBus);

    osc.start(t);
    osc.stop(t + 0.28);
  }

  private playShaker(t: number, vol: number): void {
    const src = this.ctx.createBufferSource();
    src.buffer = this.percNoiseBuffer;
    const offset = Math.random() * 0.35;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(5200 + Math.random() * 1400, t);
    filter.Q.value = 1.4;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, vol), t + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.048);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.dryBus);

    src.start(t, offset, 0.06);
    src.stop(t + 0.065);
  }

  private playWoodblock(t: number, freq: number, vol: number): void {
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * 1.08, t);
    osc.frequency.exponentialRampToValueAtTime(freq, t + 0.04);

    const osc2 = this.ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(freq * 2.38, t);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, vol), t + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);

    const overGain = this.ctx.createGain();
    overGain.gain.value = 0.25;

    osc.connect(gain);
    osc2.connect(overGain);
    overGain.connect(gain);
    gain.connect(this.dryBus);

    osc.start(t);
    osc2.start(t);
    osc.stop(t + 0.065);
    osc2.stop(t + 0.065);
  }

  private playHandDrum(t: number, pitchHz: number, vol: number): void {
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(pitchHz * 1.45, t);
    osc.frequency.exponentialRampToValueAtTime(pitchHz * 0.65, t + 0.14);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, vol), t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);

    osc.connect(gain);
    gain.connect(this.dryBus);

    osc.start(t);
    osc.stop(t + 0.2);
  }

  private playTaikoHit(t: number, pitchHz: number, vol: number): void {
    // Deep resonant taiko body
    const body = this.ctx.createOscillator();
    body.type = 'sine';
    body.frequency.setValueAtTime(pitchHz * 1.45, t);
    body.frequency.exponentialRampToValueAtTime(Math.max(38, pitchHz * 0.46), t + 0.22);

    const bodyGain = this.ctx.createGain();
    bodyGain.gain.setValueAtTime(0.0001, t);
    bodyGain.gain.linearRampToValueAtTime(Math.max(0.0002, vol), t + 0.004);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);

    body.connect(bodyGain);
    bodyGain.connect(this.dryBus);
    body.start(t);
    body.stop(t + 0.3);

    // Crisp bachi stick-skin transient
    const slap = this.ctx.createBufferSource();
    slap.buffer = this.percNoiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1600, t);
    filter.Q.value = 1.6;

    const slapGain = this.ctx.createGain();
    slapGain.gain.setValueAtTime(0.0001, t);
    slapGain.gain.linearRampToValueAtTime(Math.max(0.0002, vol * 0.42), t + 0.002);
    slapGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.032);

    slap.connect(filter);
    filter.connect(slapGain);
    slapGain.connect(this.dryBus);
    slap.start(t, Math.random() * 0.35, 0.045);
    slap.stop(t + 0.05);
  }

  private playTomHit(t: number, pitchHz: number, vol: number): void {
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(pitchHz * 1.35, t);
    osc.frequency.exponentialRampToValueAtTime(pitchHz * 0.62, t + 0.14);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, vol), t + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);

    osc.connect(gain);
    gain.connect(this.dryBus);
    osc.start(t);
    osc.stop(t + 0.19);
  }

  private playLowStringOstinato(t: number, freq: number, dur: number, vol: number): void {
    const osc1 = this.ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(freq, t);
    osc1.detune.setValueAtTime(-6, t);

    const osc2 = this.ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(freq * 2, t);
    osc2.detune.setValueAtTime(5, t);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 1.8;
    filter.frequency.setValueAtTime(Math.max(260, freq * 5.2), t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(180, freq * 2.2), t + dur);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, vol), t + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    const overGain = this.ctx.createGain();
    overGain.gain.value = 0.45;

    osc1.connect(filter);
    osc2.connect(overGain);
    overGain.connect(filter);
    filter.connect(gain);
    gain.connect(this.dryBus);

    osc1.start(t);
    osc2.start(t);
    osc1.stop(t + dur + 0.03);
    osc2.stop(t + dur + 0.03);
  }

  private playSubPulse(t: number, freq: number, vol: number): void {
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(30, t + 0.24);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, vol), t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);

    osc.connect(gain);
    gain.connect(this.dryBus);

    osc.start(t);
    osc.stop(t + 0.3);
  }
}
