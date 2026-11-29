/**
 * Adaptive Procedural BotW-Style Music Engine.
 *
 * - Morning / Noon: Sparse felt piano pentatonic notes with warm stereo-like delay
 *   tail, gentle open-air wind bed, and delicate flute/chime echoes.
 * - Combat Intensity: Smoothly layers earthy hand-drum pulses & plucked rhythmic ostinato.
 * - Dusk: Warm bittersweet Dorian/minor piano phrasing.
 * - Blood Moon / Boss Encounter: Tense dissonant low piano, pulsing heartbeat sub-bass,
 *   and urgent Guardian-inspired staccato piano arpeggios.
 */

export type MusicBiome = 'morning' | 'noon' | 'dusk' | 'bloodmoon';

// Frequencies in Hz
const SCALE_MORNING = [293.66, 329.63, 369.99, 440.0, 493.88, 587.33, 659.25, 739.99, 880.0, 987.77]; // D major pentatonic
const SCALE_NOON = [293.66, 369.99, 440.0, 493.88, 554.37, 587.33, 739.99, 880.0, 1108.73, 1174.66]; // D Lydian bright
const SCALE_DUSK = [246.94, 293.66, 329.63, 369.99, 440.0, 493.88, 587.33, 659.25, 739.99, 880.0]; // B minor pentatonic
const SCALE_BLOOD = [146.83, 155.56, 220.0, 233.08, 293.66, 311.13, 415.3, 587.33, 622.25, 739.99]; // D Phrygian / diminished tension

const GUARDIAN_ARP = [1174.66, 1244.51, 1479.98, 1567.98, 1479.98, 1244.51, 1174.66, 880.0];

export class MusicEngine {
  private ctx: AudioContext;
  private out: GainNode;
  private dryBus: GainNode;
  private wetBus: GainNode;
  private delayLeft: DelayNode;
  private delayRight: DelayNode;
  private windGain: GainNode;
  private windStarted = false;

  private timerId: number | null = null;
  private nextStepTime = 0;
  private stepIndex = 0;
  private running = false;

  private biome: MusicBiome = 'morning';
  private intensity = 0; // 0..1
  private bossActive = false;
  private pausedDucked = false;

  private lastMelodyIdx = 4;
  private restStepsRemaining = 0;

  constructor(ctx: AudioContext, destination: AudioNode) {
    this.ctx = ctx;

    this.out = ctx.createGain();
    this.out.gain.value = 0.78;
    this.out.connect(destination);

    // Warm open-air delay reverb tail (BotW piano space)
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
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.ensureWindBed();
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
    const now = this.ctx.currentTime;
    this.windGain.gain.setTargetAtTime(0.0001, now, 0.35);
  }

  public setMood(biome: MusicBiome, intensity: number, bossActive = false): void {
    this.biome = biome;
    this.intensity = Math.max(0, Math.min(1, intensity));
    this.bossActive = bossActive;

    if (this.running && this.windStarted) {
      const targetWind = this.pausedDucked
        ? 0.015
        : this.biome === 'bloodmoon' || this.bossActive
          ? 0.04
          : 0.055;
      this.windGain.gain.setTargetAtTime(targetWind, this.ctx.currentTime, 0.6);
    }
  }

  public setDucked(ducked: boolean): void {
    this.pausedDucked = ducked;
    const now = this.ctx.currentTime;
    this.out.gain.setTargetAtTime(ducked ? 0.28 : 0.78, now, 0.25);
  }

  private ensureWindBed(): void {
    if (this.windStarted) return;
    this.windStarted = true;

    // Gentle filtered noise breeze (2.5s seamless-ish loop)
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

    this.windGain.gain.setTargetAtTime(0.05, this.ctx.currentTime, 1.2);
  }

  private getStepDuration(): number {
    if (this.bossActive) return 0.165; // ~91 BPM sixteenth-note urgency
    if (this.biome === 'bloodmoon') return 0.22;
    if (this.biome === 'dusk') return 0.34;
    // Calm morning/noon speeds up slightly with combat intensity
    return 0.31 - this.intensity * 0.065;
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
    const intense = this.biome === 'bloodmoon' || this.bossActive;

    if (intense) {
      this.scheduleTensionStep(step, t);
      return;
    }

    const scale =
      this.biome === 'noon'
        ? SCALE_NOON
        : this.biome === 'dusk'
          ? SCALE_DUSK
          : SCALE_MORNING;

    // 1. Sparse BotW-style pentatonic felt piano
    if (this.restStepsRemaining > 0) {
      this.restStepsRemaining--;
    } else {
      const playChance = 0.42 + this.intensity * 0.22;
      if (Math.random() < playChance) {
        const delta = Math.floor(Math.random() * 5) - 2; // gentle stepwise motion
        this.lastMelodyIdx = Math.max(2, Math.min(scale.length - 1, this.lastMelodyIdx + delta));
        const freq = scale[this.lastMelodyIdx];
        const vel = 0.12 + Math.random() * 0.08;
        this.playPianoNote(t, freq, 1.85, vel);

        // Occasional delicate 2-note grace flourish (signature BotW piano)
        if (Math.random() < 0.28) {
          const graceIdx = Math.min(scale.length - 1, this.lastMelodyIdx + 1);
          this.playPianoNote(t + 0.14, scale[graceIdx], 1.4, vel * 0.72);
          this.restStepsRemaining = 2 + Math.floor(Math.random() * 4);
        } else {
          this.restStepsRemaining = 1 + Math.floor(Math.random() * 3);
        }
      }
    }

    // 2. Warm root bass piano pad on downbeats (every 16 steps)
    if (step % 16 === 0) {
      const rootHz = this.biome === 'dusk' ? 123.47 : 146.83; // B2 or D3
      const fifthHz = this.biome === 'dusk' ? 185.0 : 220.0;
      this.playPianoNote(t, rootHz, 3.6, 0.13);
      if (Math.random() < 0.7) {
        this.playPianoNote(t + 0.06, fifthHz, 3.2, 0.075);
      }
    }

    // 3. Occasional airy flute / chime echo in calm exploration
    if (step % 24 === 8 && this.intensity < 0.65 && Math.random() < 0.65) {
      const fluteHz = scale[Math.min(scale.length - 1, 5 + Math.floor(Math.random() * 4))];
      this.playFluteNote(t, fluteHz, 1.35, 0.055);
      if (Math.random() < 0.5) {
        const nextHz = scale[Math.max(4, Math.min(scale.length - 1, 5 + Math.floor(Math.random() * 3)))];
        this.playFluteNote(t + 0.42, nextHz, 1.5, 0.045);
      }
    }

    // 4. Adaptive combat layer: earthy hand-drums & plucked strings
    if (this.intensity > 0.18) {
      const layerGain = Math.min(1, (this.intensity - 0.18) / 0.65);

      // Hand drum groove
      const beatPos = step % 8;
      if (beatPos === 0 || beatPos === 5) {
        this.playHandDrum(t, 92, 0.22 * layerGain);
      } else if (beatPos === 3 || (beatPos === 7 && this.intensity > 0.55)) {
        this.playHandDrum(t, 152, 0.13 * layerGain);
      }

      // Driving plucked string ostinato
      if (this.intensity > 0.35 && (step % 2 === 0)) {
        const ostNotes = this.biome === 'dusk'
          ? [246.94, 293.66, 369.99, 293.66]
          : [293.66, 440.0, 369.99, 440.0];
        const hz = ostNotes[(step >> 1) % ostNotes.length];
        this.playPluck(t, hz, 0.075 * layerGain);
      }
    }
  }

  private scheduleTensionStep(step: number, t: number): void {
    // Heartbeat sub-bass pulse
    const beat = step % 8;
    if (beat === 0) {
      this.playHeartbeat(t, 58, 0.26);
    } else if (beat === 2) {
      this.playHeartbeat(t, 52, 0.17);
    }

    // Driving drums
    if (beat === 0 || beat === 4) {
      this.playHandDrum(t, 84, 0.22);
    } else if (beat === 6) {
      this.playHandDrum(t, 138, 0.14);
    }

    // Guardian frantic high piano arpeggio when boss is active
    if (this.bossActive) {
      const arpHz = GUARDIAN_ARP[step % GUARDIAN_ARP.length];
      const accent = step % 4 === 0 ? 0.12 : 0.075;
      this.playPianoNote(t, arpHz, 0.28, accent, true);
    }

    // Dissonant low Blood Moon piano strikes
    if (step % 8 === 0 || (step % 8 === 5 && Math.random() < 0.55)) {
      const idx = Math.floor(Math.random() * SCALE_BLOOD.length);
      const hz = SCALE_BLOOD[idx];
      this.playPianoNote(t, hz, 1.5, 0.14, true);
      // Minor-second eerie cluster overtone
      if (Math.random() < 0.45) {
        this.playPianoNote(t + 0.03, hz * 1.0595, 1.2, 0.08, true);
      }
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
    gain.gain.linearRampToValueAtTime(vol, t + (sharp ? 0.005 : 0.014));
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
    gain.gain.linearRampToValueAtTime(vol, t + 0.16);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc.connect(gain);
    gain.connect(this.dryBus);
    gain.connect(this.wetBus);

    osc.start(t);
    vib.start(t);
    osc.stop(t + dur + 0.04);
    vib.stop(t + dur + 0.04);
  }

  private playHandDrum(t: number, pitchHz: number, vol: number): void {
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(pitchHz * 1.45, t);
    osc.frequency.exponentialRampToValueAtTime(pitchHz * 0.65, t + 0.14);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(vol, t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);

    osc.connect(gain);
    gain.connect(this.dryBus);

    osc.start(t);
    osc.stop(t + 0.2);
  }

  private playPluck(t: number, freq: number, vol: number): void {
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(freq * 4, t);
    filter.frequency.exponentialRampToValueAtTime(freq * 1.2, t + 0.16);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(vol, t + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.dryBus);

    osc.start(t);
    osc.stop(t + 0.2);
  }

  private playHeartbeat(t: number, freq: number, vol: number): void {
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(30, t + 0.24);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(vol, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);

    osc.connect(gain);
    gain.connect(this.dryBus);

    osc.start(t);
    osc.stop(t + 0.3);
  }
}
