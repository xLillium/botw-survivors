import type { BiomePhase, GamePhase, IAudioManager, SfxEvent } from '../types';
import { MusicEngine } from './MusicEngine';
import { SfxSynth } from './SfxSynth';

/**
 * Procedural Web Audio Manager implementing IAudioManager.
 * Safely unlocks on first user gesture, provides master/music/sfx gain staging,
 * adaptive wave-responsive BotW music, pitch-rising XP chime chains,
 * low-HP heartbeat feedback, and tactile layered synthesized SFX.
 */
export class AudioManager implements IAudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;

  private music: MusicEngine | null = null;
  private sfx: SfxSynth | null = null;

  private disposed = false;
  private muted = false;
  private masterVolume = 0.82;
  private musicVolume = 0.62;
  private sfxVolume = 0.92;

  private phase: GamePhase = 'title';
  private biome: BiomePhase = 'morning';
  private targetIntensity = 0.1;
  private smoothedIntensity = 0.1;
  private bossActive = false;
  private bossTimer = 0;

  // Low-HP heartbeat state (driven inside update(dt))
  private lowHpActive = false;
  private lowHpRatio = 0.25;
  private heartbeatTimer = 0;

  private gestureBound = false;
  private readonly onFirstGesture = () => {
    this.unlock();
  };

  constructor() {
    if (typeof window !== 'undefined') {
      this.bindGestureUnlock();
    }
  }

  private bindGestureUnlock(): void {
    if (this.gestureBound) return;
    this.gestureBound = true;
    const opts: AddEventListenerOptions = { passive: true };
    window.addEventListener('pointerdown', this.onFirstGesture, opts);
    window.addEventListener('keydown', this.onFirstGesture, opts);
  }

  private unbindGestureUnlock(): void {
    if (!this.gestureBound) return;
    this.gestureBound = false;
    window.removeEventListener('pointerdown', this.onFirstGesture);
    window.removeEventListener('keydown', this.onFirstGesture);
  }

  private ensureContext(): boolean {
    if (this.disposed) return false;
    if (this.ctx) return this.ctx.state !== 'closed';
    if (typeof window === 'undefined') return false;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.16;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0.0001 : this.masterVolume;

      const musicGain = ctx.createGain();
      musicGain.gain.value = this.musicVolume;

      const sfxGain = ctx.createGain();
      sfxGain.gain.value = this.sfxVolume;

      musicGain.connect(compressor);
      sfxGain.connect(compressor);
      compressor.connect(master);
      master.connect(ctx.destination);

      this.compressor = compressor;
      this.masterGain = master;
      this.musicGain = musicGain;
      this.sfxGain = sfxGain;

      this.music = new MusicEngine(ctx, musicGain);
      this.sfx = new SfxSynth(ctx, sfxGain);

      this.applyMusicState();
      return true;
    } catch {
      return false;
    }
  }

  public unlock(): void {
    if (this.disposed) return;
    if (!this.ensureContext() || !this.ctx) return;

    if (this.ctx.state === 'suspended') {
      void this.ctx
        .resume()
        .then(() => {
          if (!this.disposed) {
            this.applyMusicState();
          }
        })
        .catch(() => {
          // Ignore browser autoplay policy rejections until next gesture
        });
    } else if (this.ctx.state === 'running') {
      this.applyMusicState();
    }
  }

  public playSfx(event: SfxEvent, pitchVariance = 0.05): void {
    if (this.disposed || this.muted) return;
    if (!this.ctx) {
      this.ensureContext();
    }
    if (!this.ctx || !this.sfx || this.ctx.state === 'closed') return;

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }

    if (event === 'bossSpawn') {
      this.bossActive = true;
      this.bossTimer = 35;
      this.applyMusicState();
    } else if (event === 'gameover' || event === 'victory') {
      this.bossActive = false;
      this.bossTimer = 0;
      this.lowHpActive = false;
      this.heartbeatTimer = 0;
      this.sfx.stopLowHpHeartbeat();
    }

    if (this.ctx.state === 'running') {
      this.sfx.play(event, pitchVariance);
    }
  }

  public playXpChain(chainStep: number): void {
    if (this.disposed || this.muted) return;
    if (!this.ctx) {
      this.ensureContext();
    }
    if (!this.ctx || !this.sfx || this.ctx.state === 'closed') return;

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }

    if (this.ctx.state === 'running') {
      this.sfx.playXpChain(chainStep);
    }
  }

  public setLowHpHeartbeat(active: boolean, hpRatio = 0.25): void {
    if (this.disposed) return;
    const clampedRatio = Number.isFinite(hpRatio) ? Math.max(0, Math.min(1, hpRatio)) : 0.25;
    const wasActive = this.lowHpActive;
    this.lowHpActive = Boolean(active);
    this.lowHpRatio = clampedRatio;

    if (!this.lowHpActive) {
      this.heartbeatTimer = 0;
      this.sfx?.stopLowHpHeartbeat();
    } else if (!wasActive) {
      // Trigger the first beat promptly after dropping to low HP
      this.heartbeatTimer = 0.04;
    }
  }

  public setPhaseMusic(phase: GamePhase, biome: BiomePhase): void {
    if (this.disposed) return;
    const changed = this.phase !== phase || this.biome !== biome;
    this.phase = phase;
    this.biome = biome;
    if (phase === 'title' || phase === 'gameover' || phase === 'victory' || phase === 'showcase') {
      this.bossActive = false;
      this.bossTimer = 0;
      this.lowHpActive = false;
      this.heartbeatTimer = 0;
      this.sfx?.stopLowHpHeartbeat();
    } else if (phase !== 'playing') {
      this.sfx?.stopLowHpHeartbeat();
    } else if (this.lowHpActive) {
      this.heartbeatTimer = Math.max(this.heartbeatTimer, 0.08);
    }
    if (changed) {
      this.applyMusicState();
    }
  }

  public setMusicIntensity(intensity: number): void {
    if (this.disposed) return;
    const clamped = Number.isFinite(intensity) ? Math.max(0, Math.min(1, intensity)) : 0;
    this.targetIntensity = clamped;
  }

  private effectiveTargetIntensity(): number {
    if (this.phase === 'title' || this.phase === 'showcase') return 0.04;
    if (this.phase === 'gameover' || this.phase === 'victory') return 0.0;
    return this.targetIntensity;
  }

  private applyMusicState(): void {
    if (this.disposed || !this.music || !this.ctx || this.ctx.state === 'closed') return;

    const shouldDuck =
      this.phase === 'paused' ||
      this.phase === 'levelup' ||
      this.phase === 'chest' ||
      this.phase === 'gameover';

    const musicBiome: BiomePhase =
      this.phase === 'title' || this.phase === 'showcase' ? 'morning' : this.biome;

    this.music.setMood(
      musicBiome,
      this.smoothedIntensity,
      this.bossActive && this.phase === 'playing',
    );
    this.music.setDucked(shouldDuck);

    if (this.ctx.state === 'running' && !this.muted) {
      this.music.start();
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.sfx?.stopLowHpHeartbeat();
    }
    if (this.masterGain && this.ctx && this.ctx.state !== 'closed') {
      try {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(muted ? 0.0001 : this.masterVolume, now, 0.04);
      } catch {
        // Ignore if context is closing
      }
    }
    if (!muted && !this.disposed) {
      this.unlock();
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    if (!this.muted) {
      this.playSfx('uiClick', 0.02);
    }
    return this.muted;
  }

  public update(dt: number): void {
    if (this.disposed) return;
    const safeDt = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));

    // 1. Boss music timer decay
    if (this.bossTimer > 0 && this.phase === 'playing') {
      this.bossTimer = Math.max(0, this.bossTimer - safeDt);
      if (this.bossTimer === 0 && this.bossActive) {
        this.bossActive = false;
        this.applyMusicState();
      }
    }

    // 2. Smoothly ramp music intensity (faster escalation, musical cooldown)
    const target = this.effectiveTargetIntensity();
    const diff = target - this.smoothedIntensity;
    if (Math.abs(diff) > 0.0015) {
      const rate = diff > 0 ? 2.2 : 1.1;
      const alpha = 1 - Math.exp(-rate * safeDt);
      this.smoothedIntensity += diff * alpha;
      if (Math.abs(target - this.smoothedIntensity) < 0.002) {
        this.smoothedIntensity = target;
      }
      this.music?.setIntensity(this.smoothedIntensity);
    }

    // 3. Low-HP heartbeat cadence (speeding up from 1.05s at 30% HP -> 0.68s at 10% HP)
    const canBeat =
      this.lowHpActive &&
      !this.muted &&
      this.phase === 'playing' &&
      this.ctx !== null &&
      this.ctx.state === 'running' &&
      this.sfx !== null;

    if (canBeat) {
      this.heartbeatTimer -= safeDt;
      if (this.heartbeatTimer <= 0) {
        const urgency = Math.max(0, Math.min(1, (0.3 - this.lowHpRatio) / 0.2));
        const interval = 1.05 - urgency * (1.05 - 0.68);
        this.sfx!.playLowHpHeartbeat(urgency);
        this.heartbeatTimer = interval;
      }
    } else {
      this.sfx?.stopLowHpHeartbeat();
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.lowHpActive = false;
    this.heartbeatTimer = 0;

    this.unbindGestureUnlock();
    this.music?.dispose();
    this.sfx?.dispose();
    this.music = null;
    this.sfx = null;
    this.compressor = null;
    this.masterGain = null;
    this.musicGain = null;
    this.sfxGain = null;
    if (this.ctx) {
      if (this.ctx.state !== 'closed') {
        void this.ctx.close().catch(() => {});
      }
      this.ctx = null;
    }
  }
}
