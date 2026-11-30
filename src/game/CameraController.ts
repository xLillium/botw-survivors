import * as THREE from 'three';
import type { GamePhase } from '../types';

export interface ShowcaseCameraParams {
  target: THREE.Vector3;
  angleDeg: number;
  distance: number;
  heightOffset: number;
  lookYOffset: number;
}

export class CameraController {
  public readonly camera: THREE.PerspectiveCamera;

  private readonly currentPos = new THREE.Vector3(0, 9.3, 9.9);
  private readonly currentLookAt = new THREE.Vector3(0, 0.9, 0);
  private readonly desiredPos = new THREE.Vector3();
  private readonly desiredLookAt = new THREE.Vector3();
  private readonly lookAhead = new THREE.Vector3();
  private readonly tempProj = new THREE.Vector3();

  private shakeTrauma = 0;
  private shakeTime = 0;
  private currentFov = 46;
  private targetFov = 46;
  private fovPulse = 0;
  private zoomPulse = 0;
  private swarmZoom = 1.0;
  private initialized = false;
  private animQaEnabled = false;
  private animQaDist = 4.6;
  private animQaHeight = 1.95;
  private animQaAngleDeg = 28;
  private deathZoom = false;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(46, aspect, 0.15, 360);
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLookAt);
  }

  public resize(width: number, height: number): void {
    this.camera.aspect = Math.max(width, 1) / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
  }

  public addShake(intensity: number): void {
    this.shakeTrauma = Math.min(1.0, this.shakeTrauma + intensity);
  }

  public pulseFov(deltaFov: number, zoomDelta = 0): void {
    this.fovPulse = Math.max(-8, Math.min(10, this.fovPulse + deltaFov));
    this.zoomPulse = Math.max(-2.5, Math.min(2.5, this.zoomPulse + zoomDelta));
  }

  public setAnimQaCamera(
    enabled: boolean,
    dist = 4.6,
    height = 1.95,
    angleDeg = 28,
  ): void {
    this.animQaEnabled = enabled;
    this.animQaDist = dist;
    this.animQaHeight = height;
    this.animQaAngleDeg = angleDeg;
  }

  public setDeathZoom(enabled: boolean): void {
    this.deathZoom = enabled;
  }

  public snapTo(pos: THREE.Vector3, lookAt: THREE.Vector3, fov = 46): void {
    this.currentPos.copy(pos);
    this.currentLookAt.copy(lookAt);
    this.currentFov = fov;
    this.targetFov = fov;
    this.swarmZoom = 1.0;
    this.lookAhead.set(0, 0, 0);
    this.camera.fov = fov;
    this.camera.position.copy(pos);
    this.camera.lookAt(lookAt);
    this.camera.updateProjectionMatrix();
    this.initialized = true;
  }

  public update(
    dt: number,
    elapsed: number,
    phase: GamePhase,
    heroPos: THREE.Vector3,
    heroVel: THREE.Vector3,
    isDashing: boolean,
    showcaseParams?: ShowcaseCameraParams,
    enemyCount = 0,
  ): void {
    const clampedDt = Math.min(dt, 0.05);
    this.shakeTime += clampedDt * 58;
    // Fast exponential trauma decay (~90% decayed within ~0.18s for a crisp tactile punch)
    this.shakeTrauma *= Math.exp(-clampedDt * 12.5);
    if (this.shakeTrauma < 0.004) this.shakeTrauma = 0;
    this.fovPulse *= Math.exp(-clampedDt * 6.5);
    this.zoomPulse *= Math.exp(-clampedDt * 5.5);

    const aspect = this.camera.aspect;
    // 0 on landscape/desktop (aspect >= 0.85), ramps smoothly toward 1 on portrait mobile (e.g. 390x844 -> ~0.86)
    const portraitFactor = THREE.MathUtils.clamp((0.85 - aspect) / 0.45, 0, 1);

    if (phase === 'title') {
      // Dramatic sunlit BotW hilltop low-angle orbit; center hero on narrow portrait screens so Link is never clipped
      this.swarmZoom = 1.0;
      this.lookAhead.set(0, 0, 0);
      const orbitAmp = THREE.MathUtils.lerp(0.42, 0.24, portraitFactor);
      const orbitAngle = 0.28 + Math.sin(elapsed * 0.22) * orbitAmp;
      const dist = 4.9 + portraitFactor * 0.7 + Math.sin(elapsed * 0.35) * 0.25;
      const height = 1.65 - portraitFactor * 0.08 + Math.sin(elapsed * 0.6) * 0.09;
      const landscapeBlend = THREE.MathUtils.clamp((aspect - 0.85) / 0.35, 0, 1);
      const titleLookOffsetX = -0.55 * landscapeBlend;

      this.desiredPos.set(
        heroPos.x + Math.sin(orbitAngle) * dist,
        heroPos.y + height,
        heroPos.z + Math.cos(orbitAngle) * dist,
      );
      this.desiredLookAt.set(
        heroPos.x + titleLookOffsetX,
        heroPos.y + (1.28 - portraitFactor * 0.08) + Math.sin(elapsed * 0.8) * 0.03,
        heroPos.z,
      );
      this.targetFov = 40 + portraitFactor * 2.0;
    } else if (phase === 'showcase' && showcaseParams) {
      this.swarmZoom = 1.0;
      this.lookAhead.set(0, 0, 0);
      const rad = THREE.MathUtils.degToRad(showcaseParams.angleDeg);
      const dist = showcaseParams.distance;
      this.desiredPos.set(
        showcaseParams.target.x + Math.sin(rad) * dist,
        showcaseParams.target.y + showcaseParams.heightOffset,
        showcaseParams.target.z + Math.cos(rad) * dist,
      );
      this.desiredLookAt.set(
        showcaseParams.target.x,
        showcaseParams.target.y + showcaseParams.lookYOffset,
        showcaseParams.target.z,
      );
      this.targetFov = 38;
    } else if (this.animQaEnabled) {
      this.swarmZoom = 1.0;
      this.lookAhead.set(0, 0, 0);
      const isDeath = phase === 'gameover' || this.deathZoom;
      const deathZoomMult = isDeath ? 0.86 : 1.0;
      const rad = THREE.MathUtils.degToRad(this.animQaAngleDeg);
      const dist = this.animQaDist * deathZoomMult;
      const height = this.animQaHeight * (isDeath ? 0.88 : 1.0);
      this.desiredLookAt.set(heroPos.x, heroPos.y + 0.92, heroPos.z);
      this.desiredPos.set(
        heroPos.x + Math.sin(rad) * dist,
        heroPos.y + height,
        heroPos.z + Math.cos(rad) * dist,
      );
      this.targetFov = isDeath ? 35 : 38;
    } else {
      // Closer ~43-degree pitch BotW survivors follow camera (~34% closer than legacy 15.4/13.6)
      const isModal = phase === 'levelup' || phase === 'chest';
      const isDeath = phase === 'gameover' || this.deathZoom;

      // Smooth velocity look-ahead clamped radially with deadzone to eliminate jitter
      const speedSq = heroVel.x * heroVel.x + heroVel.z * heroVel.z;
      const maxLead = THREE.MathUtils.lerp(2.4, 1.4, portraitFactor);
      let leadX = 0;
      let leadZ = 0;
      if (!isModal && !isDeath && speedSq > 0.04) {
        leadX = heroVel.x * 0.22;
        leadZ = heroVel.z * 0.22;
        const leadMagSq = leadX * leadX + leadZ * leadZ;
        if (leadMagSq > maxLead * maxLead) {
          const inv = maxLead / Math.sqrt(leadMagSq);
          leadX *= inv;
          leadZ *= inv;
        }
      }
      const isAccelerating = leadX * leadX + leadZ * leadZ > 0.01;
      const leadSmooth = 1 - Math.exp(-clampedDt * (isAccelerating ? 5.0 : 3.4));
      this.lookAhead.x += (leadX - this.lookAhead.x) * leadSmooth;
      this.lookAhead.z += (leadZ - this.lookAhead.z) * leadSmooth;

      // Subtle dynamic zoom-out (+0% to +25%) as active enemy count scales from 8 to 90+
      const swarmT = THREE.MathUtils.clamp((enemyCount - 8) / 82, 0, 1);
      const targetSwarmZoom = 1.0 + Math.pow(swarmT, 0.85) * 0.25;
      const swarmRate = targetSwarmZoom > this.swarmZoom ? 1.8 : 1.1;
      this.swarmZoom += (targetSwarmZoom - this.swarmZoom) * (1 - Math.exp(-clampedDt * swarmRate));

      const zoomFactor = isDeath ? 0.78 : isModal ? 0.88 : 1.0;
      const portraitDistMult = 1.0 + portraitFactor * 0.04;
      const distScale = zoomFactor * this.swarmZoom * portraitDistMult;
      const baseHeight = (9.3 + this.zoomPulse * 0.5) * distScale;
      const baseBack = (9.9 + this.zoomPulse * 0.45) * distScale;

      this.desiredLookAt.set(
        heroPos.x + this.lookAhead.x,
        heroPos.y + 0.9,
        heroPos.z + this.lookAhead.z,
      );
      this.desiredPos.set(
        this.desiredLookAt.x,
        heroPos.y + baseHeight,
        this.desiredLookAt.z + baseBack,
      );

      const portraitFovBoost = portraitFactor * 2.5;
      this.targetFov =
        (isDashing ? 50.5 : isDeath ? 42 : isModal ? 43 : 46.5) + portraitFovBoost + this.fovPulse;
    }

    if (!this.initialized) {
      this.currentPos.copy(this.desiredPos);
      this.currentLookAt.copy(this.desiredLookAt);
      this.currentFov = this.targetFov;
      this.initialized = true;
    } else {
      const fastFollow = phase === 'showcase' || this.animQaEnabled;
      const posAlpha = 1 - Math.exp(-clampedDt * (fastFollow ? 8.5 : 6.2));
      const lookAlpha = 1 - Math.exp(-clampedDt * (fastFollow ? 10.0 : 8.5));
      this.currentPos.lerp(this.desiredPos, posAlpha);
      this.currentLookAt.lerp(this.desiredLookAt, lookAlpha);
      this.currentFov += (this.targetFov - this.currentFov) * (1 - Math.exp(-clampedDt * 7.5));
    }

    // Calibrated crisp small camera-only punch (~5-7 px screen-equivalent at 1080p, 7.6 px hard cap)
    // Applied strictly to the 3D camera transform — DOM HUD never shakes
    const isGameplayShake = phase === 'playing';
    const shakeMag = isGameplayShake
      ? Math.pow(this.shakeTrauma, 1.45) * 0.082 * this.swarmZoom
      : 0;
    const shakeX =
      shakeMag > 0.0005
        ? (Math.sin(this.shakeTime * 1.7) * 0.62 + Math.cos(this.shakeTime * 2.9) * 0.38) * shakeMag
        : 0;
    const shakeY =
      shakeMag > 0.0005
        ? (Math.cos(this.shakeTime * 2.1) * 0.62 + Math.sin(this.shakeTime * 3.3) * 0.38) * shakeMag
        : 0;

    this.camera.position.set(
      this.currentPos.x + shakeX,
      this.currentPos.y + shakeY,
      this.currentPos.z,
    );
    this.camera.lookAt(
      this.currentLookAt.x + shakeX,
      this.currentLookAt.y + shakeY,
      this.currentLookAt.z,
    );

    if (Math.abs(this.camera.fov - this.currentFov) > 0.02) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }
  }

  public projectToScreen(
    worldPos: THREE.Vector3,
    viewportWidth: number,
    viewportHeight: number,
  ): { x: number; y: number; visible: boolean } {
    this.tempProj.copy(worldPos).project(this.camera);
    const visible = this.tempProj.z >= -1 && this.tempProj.z <= 1;
    return {
      x: (this.tempProj.x * 0.5 + 0.5) * viewportWidth,
      y: (-this.tempProj.y * 0.5 + 0.5) * viewportHeight,
      visible,
    };
  }
}
