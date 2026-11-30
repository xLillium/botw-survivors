import * as THREE from 'three';
import {
  HERO_ANIM_STATES,
  type HeroAnimState,
  type IHeroController,
  type IWorldManager,
} from '../types';
import type { ShowcaseCameraParams } from '../game/CameraController';

export interface ShowcaseAPI {
  setState: (state: HeroAnimState) => void;
  setAngle: (deg: number) => void;
  setDistance: (dist: number) => void;
  setAutoCycle: (enabled: boolean) => void;
  getStates: () => readonly HeroAnimState[];
  getCurrentState: () => HeroAnimState;
  getAngle: () => number;
  isAutoCycle: () => boolean;
}

declare global {
  interface Window {
    __showcase?: ShowcaseAPI;
  }
}

const STATE_DURATIONS: Record<HeroAnimState, number> = {
  idle: 4.2,
  run: 3.8,
  sprint: 3.8,
  dash: 3.2,
  slash1: 2.8,
  slash2: 2.8,
  spinAttack: 3.0,
  bowShot: 3.0,
  hurt: 2.4,
  death: 3.2,
  levelUp: 3.2,
};

const ACTION_RETRIGGER_INTERVAL: Partial<Record<HeroAnimState, number>> = {
  dash: 1.15,
  slash1: 1.05,
  slash2: 1.05,
  spinAttack: 1.12,
  bowShot: 1.25,
  hurt: 1.1,
  death: 2.4,
  levelUp: 1.75,
};

export class ShowcaseMode {
  private active = false;
  private stateIndex = 0;
  private currentState: HeroAnimState = 'idle';
  private autoCycle = true;
  private stateTimer = 0;
  private actionTimer = 0;
  private trackAngle = 0;
  private angleDeg = 26;
  private customDistance: number | null = null;

  private readonly heroPos = new THREE.Vector3(0, 0, 0);
  private readonly prevPos = new THREE.Vector3(0, 0, 0);
  private facingAngle = 0;
  private prevFacingAngle = 0;

  private readonly cameraParams: ShowcaseCameraParams = {
    target: new THREE.Vector3(0, 0, 0),
    angleDeg: 26,
    distance: 4.3,
    heightOffset: 1.7,
    lookYOffset: 1.15,
  };

  private readonly hero: IHeroController;
  private readonly world: IWorldManager;

  constructor(hero: IHeroController, world: IWorldManager) {
    this.hero = hero;
    this.world = world;
    this.installWindowApi();
  }

  private installWindowApi(): void {
    window.__showcase = {
      setState: (state: HeroAnimState) => this.setState(state),
      setAngle: (deg: number) => this.setAngle(deg),
      setDistance: (dist: number) => this.setDistance(dist),
      setAutoCycle: (enabled: boolean) => this.setAutoCycle(enabled),
      getStates: () => HERO_ANIM_STATES,
      getCurrentState: () => this.currentState,
      getAngle: () => this.angleDeg,
      isAutoCycle: () => this.autoCycle,
    };
  }

  public enter(): void {
    this.active = true;
    this.stateIndex = 0;
    this.currentState = 'idle';
    this.autoCycle = true;
    this.stateTimer = 0;
    this.actionTimer = 0;
    this.trackAngle = 0;
    this.angleDeg = 26;
    this.customDistance = null;

    this.world.setBloodMoonIntensity(0);
    this.world.setBiomePhase('morning', true);
    this.world.setShowcaseLighting(true);

    const gy = this.world.getGroundHeight(0, 0);
    this.heroPos.set(0, gy, 0);
    this.prevPos.copy(this.heroPos);
    this.facingAngle = 0;
    this.prevFacingAngle = 0;

    this.hero.setTransform(this.heroPos, this.facingAngle);
    this.hero.setMovement(0, 0, false);
    this.hero.setHurtFlash(0);
    this.hero.forceState('idle');
  }

  public exit(): void {
    this.active = false;
    this.hero.forceState(null);
    this.hero.setHurtFlash(0);
    this.world.setShowcaseLighting(false);
  }

  public isActive(): boolean {
    return this.active;
  }

  public getCurrentState(): HeroAnimState {
    return this.currentState;
  }

  public isAutoCycle(): boolean {
    return this.autoCycle;
  }

  public getAngleDeg(): number {
    return this.angleDeg;
  }

  public setAutoCycle(enabled: boolean): void {
    this.autoCycle = enabled;
  }

  public toggleAutoCycle(): boolean {
    this.autoCycle = !this.autoCycle;
    return this.autoCycle;
  }

  public setAngle(deg: number): void {
    this.angleDeg = ((deg % 360) + 360) % 360;
  }

  public setDistance(dist: number): void {
    this.customDistance = THREE.MathUtils.clamp(dist, 2.2, 12.0);
  }

  public setState(state: HeroAnimState): void {
    const idx = HERO_ANIM_STATES.indexOf(state);
    if (idx === -1) return;
    this.stateIndex = idx;
    this.currentState = state;
    this.stateTimer = 0;
    this.actionTimer = 0;

    if (state !== 'run' && state !== 'sprint' && state !== 'dash') {
      const gy = this.world.getGroundHeight(0, 0);
      this.heroPos.set(0, gy, 0);
      this.facingAngle = 0;
      this.prevFacingAngle = 0;
      this.hero.setTransform(this.heroPos, this.facingAngle);
      this.hero.setMovement(0, 0, false);
    }

    this.hero.forceState(state);
    this.triggerCurrentStateAction();
  }

  private triggerCurrentStateAction(): void {
    switch (this.currentState) {
      case 'dash':
        this.hero.triggerAction('dash', 0.45);
        break;
      case 'slash1':
        this.hero.triggerAction('slash1', 0.55);
        break;
      case 'slash2':
        this.hero.triggerAction('slash2', 0.55);
        break;
      case 'spinAttack':
        this.hero.triggerAction('spinAttack', 0.75);
        break;
      case 'bowShot':
        this.hero.triggerAction('bowShot', 0.72);
        break;
      case 'hurt':
        this.hero.triggerAction('hurt', 0.45);
        this.hero.setHurtFlash(0.95);
        break;
      case 'death':
        this.hero.triggerAction('death', 1.55);
        break;
      case 'levelUp':
        this.hero.triggerAction('levelUp', 1.15);
        this.world.spawnLevelUpBurst?.(this.heroPos);
        break;
      default:
        break;
    }
  }

  public update(dt: number, elapsed: number): {
    heroPos: THREE.Vector3;
    cameraParams: ShowcaseCameraParams;
  } {
    const clampedDt = Math.min(dt, 0.05);
    this.stateTimer += clampedDt;
    this.actionTimer += clampedDt;

    if (this.autoCycle) {
      const dur = STATE_DURATIONS[this.currentState];
      if (this.stateTimer >= dur) {
        const nextIdx = (this.stateIndex + 1) % HERO_ANIM_STATES.length;
        this.setState(HERO_ANIM_STATES[nextIdx]);
      }
    }

    this.prevPos.copy(this.heroPos);
    this.prevFacingAngle = this.facingAngle;

    if (this.currentState === 'run' || this.currentState === 'sprint') {
      // Smooth curved figure-8 track across the sunlit meadow so banking turns,
      // footstep dust, grass bending, and scarf trailing physics really shine!
      const isSprint = this.currentState === 'sprint';
      const omega = isSprint ? 0.92 : 0.62;
      this.trackAngle += clampedDt * omega;

      const rx = 5.6;
      const rz = 3.2;
      const nextX = Math.sin(this.trackAngle) * rx;
      const nextZ = Math.sin(this.trackAngle * 2) * rz;
      const dx = nextX - this.heroPos.x;
      const dz = nextZ - this.heroPos.z;
      const dist = Math.hypot(dx, dz);

      if (dist > 1e-4) {
        this.facingAngle = Math.atan2(dx, dz);
      }

      // Compute signed turn rate for genuine banking lean!
      let deltaAngle = this.facingAngle - this.prevFacingAngle;
      while (deltaAngle > Math.PI) deltaAngle -= Math.PI * 2;
      while (deltaAngle < -Math.PI) deltaAngle += Math.PI * 2;
      const turnRate = THREE.MathUtils.clamp(deltaAngle / Math.max(clampedDt, 0.008), -3.5, 3.5);

      const gy = this.world.getGroundHeight(nextX, nextZ);
      this.heroPos.set(nextX, gy, nextZ);

      this.hero.setTransform(this.heroPos, this.facingAngle);
      this.hero.setMovement(isSprint ? 1.0 : 0.72, turnRate, isSprint);
    } else if (this.currentState === 'dash') {
      // Periodic crisp wind-dash blended smoothly out of an athletic sprint along a circular meadow track
      const interval = ACTION_RETRIGGER_INTERVAL.dash ?? 1.15;
      if (this.actionTimer >= interval) {
        this.actionTimer -= interval;
        this.triggerCurrentStateAction();
      }
      const dashPhase = this.actionTimer / interval;
      // Smooth bell-like surge out of athletic sprint (no stiff upright pause between dashes!)
      const surgeBlend = dashPhase < 0.42 ? Math.sin((dashPhase / 0.42) * Math.PI) : 0;
      const surgeSpeed = 1.05 + surgeBlend * 1.35;
      this.trackAngle += clampedDt * surgeSpeed;

      const radius = 4.2;
      const nextX = Math.cos(this.trackAngle) * radius;
      const nextZ = Math.sin(this.trackAngle) * radius;
      const dx = nextX - this.heroPos.x;
      const dz = nextZ - this.heroPos.z;
      if (Math.hypot(dx, dz) > 1e-4) {
        this.facingAngle = Math.atan2(dx, dz);
      }

      let deltaAngle = this.facingAngle - this.prevFacingAngle;
      while (deltaAngle > Math.PI) deltaAngle -= Math.PI * 2;
      while (deltaAngle < -Math.PI) deltaAngle += Math.PI * 2;
      const turnRate = THREE.MathUtils.clamp(deltaAngle / Math.max(clampedDt, 0.008), -3.5, 3.5);

      const gy = this.world.getGroundHeight(nextX, nextZ);
      this.heroPos.set(nextX, gy, nextZ);
      this.hero.setTransform(this.heroPos, this.facingAngle);
      this.hero.setMovement(0.9 + surgeBlend * 0.15, turnRate, true);
    } else {
      // Centered showcase podium for idle, slashes, spinAttack, bowShot, hurt, levelUp
      const gy = this.world.getGroundHeight(0, 0);
      this.heroPos.set(0, gy, 0);
      this.facingAngle = 0;
      this.hero.setTransform(this.heroPos, this.facingAngle);
      this.hero.setMovement(0, 0, false);

      const retrigger = ACTION_RETRIGGER_INTERVAL[this.currentState];
      if (retrigger && this.actionTimer >= retrigger) {
        this.actionTimer -= retrigger;
        this.triggerCurrentStateAction();
      }

      if (this.currentState === 'hurt') {
        const flash = Math.max(0, 1 - this.actionTimer * 3.5);
        this.hero.setHurtFlash(flash);
      } else {
        this.hero.setHurtFlash(0);
      }
    }

    // Update hero animation & spring physics
    this.hero.update(clampedDt, elapsed, this.world.getWindDirection());

    // Compute clean framing camera parameters
    const isMoving =
      this.currentState === 'run' ||
      this.currentState === 'sprint' ||
      this.currentState === 'dash';
    const isWideAction = this.currentState === 'spinAttack' || this.currentState === 'levelUp';

    const autoAngleOffset = this.autoCycle ? Math.sin(elapsed * 0.45) * 18 : 0;
    const defaultDist = isMoving ? 5.6 : isWideAction ? 4.8 : 4.15;
    const dist = this.customDistance ?? defaultDist;

    this.cameraParams.target.copy(this.heroPos);
    this.cameraParams.angleDeg = this.angleDeg + autoAngleOffset;
    this.cameraParams.distance = dist;
    this.cameraParams.heightOffset = isMoving ? 2.25 : 1.58;
    this.cameraParams.lookYOffset = isMoving ? 1.05 : 1.12;

    return {
      heroPos: this.heroPos,
      cameraParams: this.cameraParams,
    };
  }
}
