import type { BiomePhase, GamePhase, IAudioManager, SfxEvent } from '../types';
import { MusicEngine } from './MusicEngine';
import { SfxSynth } from './SfxSynth';

/**
 * Procedural Web Audio Manager implementing IAudioManager.
 * Safely unlocks on first user gesture, provides master/music/sfx gain staging,
 * adaptive BotW-style music, and tactile synthesized SFX with zero external files.
 */
export class AudioManager implements IAudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;

  private music: MusicEngine | null = null;
  private sfx: SfxSynth | null = null;

  private muted = false;
  private masterVolume = 0.82;
  private musicVolume = 0.62;
  private sfxVolume = 0.92;

  private phase: GamePhase = 'title';
  private biome: BiomePhase = 'morning';
  private intensity = 0.1;
  private bossActive = false;
  private bossTimer = 0;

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
    if (this.ctx) return true;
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
    if (!this.ensureContext() || !this.ctx) return;

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().then(() => {
        this.applyMusicState();
      }).catch(() => {
        // Ignore browser autoplay policy rejections until next gesture
      });
    } else {
      this.applyMusicState();
    }
  }

  public playSfx(event: SfxEvent, pitchVariance = 0.05): void {
    if (this.muted) return;
    if (!this.ctx) {
      this.ensureContext();
    }
    if (!this.ctx || !this.sfx) return;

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
    }

    if (this.ctx.state === 'running') {
      this.sfx.play(event, pitchVariance);
    }
  }

  public setPhaseMusic(phase: GamePhase, biome: BiomePhase): void {
    const changed = this.phase !== phase || this.biome !== biome;
    this.phase = phase;
    this.biome = biome;
    if (phase === 'title' || phase === 'gameover' || phase === 'victory' || phase === 'showcase') {
      this.bossActive = false;
      this.bossTimer = 0;
    }
    if (changed) {
      this.applyMusicState();
    }
  }

  public setMusicIntensity(intensity: number): void {
    this.intensity = Math.max(0, Math.min(1, intensity));
    if (this.music) {
      this.music.setMood(this.biome, this.effectiveIntensity(), this.bossActive);
    }
  }

  private effectiveIntensity(): number {
    if (this.phase === 'title' || this.phase === 'showcase') return 0.04;
    if (this.phase === 'gameover' || this.phase === 'victory') return 0.0;
    return this.intensity;
  }

  private applyMusicState(): void {
    if (!this.music || !this.ctx) return;

    const shouldDuck =
      this.phase === 'paused' ||
      this.phase === 'levelup' ||
      this.phase === 'chest' ||
      this.phase === 'gameover';

    const musicBiome: BiomePhase =
      this.phase === 'title' || this.phase === 'showcase' ? 'morning' : this.biome;

    this.music.setMood(musicBiome, this.effectiveIntensity(), this.bossActive && this.phase === 'playing');
    this.music.setDucked(shouldDuck);

    if (this.ctx.state === 'running' && !this.muted) {
      this.music.start();
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(muted ? 0.0001 : this.masterVolume, now, 0.04);
    }
    if (!muted) {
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
    if (this.bossTimer > 0 && this.phase === 'playing') {
      this.bossTimer = Math.max(0, this.bossTimer - dt);
      if (this.bossTimer === 0 && this.bossActive) {
        this.bossActive = false;
        this.applyMusicState();
      }
    }
  }

  public dispose(): void {
    this.unbindGestureUnlock();
    this.music?.stop();
    this.music = null;
    this.sfx = null;
    this.compressor = null;
    this.masterGain = null;
    this.musicGain = null;
    this.sfxGain = null;
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
