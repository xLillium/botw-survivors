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

  private readonly currentPos = new THREE.Vector3(0, 14, 14);
  private readonly currentLookAt = new THREE.Vector3(0, 1, 0);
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
  private initialized = false;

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

  public snapTo(pos: THREE.Vector3, lookAt: THREE.Vector3, fov = 46): void {
    this.currentPos.copy(pos);
    this.currentLookAt.copy(lookAt);
    this.currentFov = fov;
    this.targetFov = fov;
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
  ): void {
    const clampedDt = Math.min(dt, 0.05);
    this.shakeTime += clampedDt * 38;
    this.shakeTrauma = Math.max(0, this.shakeTrauma - clampedDt * 2.4);
    this.fovPulse *= Math.exp(-clampedDt * 6.5);
    this.zoomPulse *= Math.exp(-clampedDt * 5.5);

    if (phase === 'title') {
      // Dramatic sunlit BotW hilltop low-angle orbit framing hero on the left-center
      const orbitAngle = 0.28 + Math.sin(elapsed * 0.22) * 0.42;
      const dist = 4.9 + Math.sin(elapsed * 0.35) * 0.25;
      const height = 1.65 + Math.sin(elapsed * 0.6) * 0.09;

      this.desiredPos.set(
        heroPos.x + Math.sin(orbitAngle) * dist,
        heroPos.y + height,
        heroPos.z + Math.cos(orbitAngle) * dist,
      );
      this.desiredLookAt.set(
        heroPos.x - 0.55,
        heroPos.y + 1.28 + Math.sin(elapsed * 0.8) * 0.03,
        heroPos.z,
      );
      this.targetFov = 40;
    } else if (phase === 'showcase' && showcaseParams) {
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
    } else {
      // Smooth BotW ~48-degree pitch isometric/3rd-person action cam
      const leadX = THREE.MathUtils.clamp(heroVel.x * 0.26, -3.2, 3.2);
      const leadZ = THREE.MathUtils.clamp(heroVel.z * 0.26, -3.2, 3.2);
      const leadSmooth = 1 - Math.exp(-clampedDt * 4.5);
      this.lookAhead.x += (leadX - this.lookAhead.x) * leadSmooth;
      this.lookAhead.z += (leadZ - this.lookAhead.z) * leadSmooth;

      const isModal = phase === 'levelup' || phase === 'chest';
      const zoomFactor = isModal ? 0.84 : 1.0;
      const baseHeight = (15.4 + this.zoomPulse * 0.65) * zoomFactor;
      const baseBack = (13.6 + this.zoomPulse * 0.55) * zoomFactor;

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

      this.targetFov = (isDashing ? 50.5 : isModal ? 43 : 46.5) + this.fovPulse;
    }

    if (!this.initialized) {
      this.currentPos.copy(this.desiredPos);
      this.currentLookAt.copy(this.desiredLookAt);
      this.currentFov = this.targetFov;
      this.initialized = true;
    } else {
      const posAlpha = 1 - Math.exp(-clampedDt * (phase === 'showcase' ? 8.5 : 6.2));
      const lookAlpha = 1 - Math.exp(-clampedDt * (phase === 'showcase' ? 10.0 : 8.5));
      this.currentPos.lerp(this.desiredPos, posAlpha);
      this.currentLookAt.lerp(this.desiredLookAt, lookAlpha);
      this.currentFov += (this.targetFov - this.currentFov) * (1 - Math.exp(-clampedDt * 7.5));
    }

    // Apply decaying smooth micro-screen-shake
    const shakeMag = this.shakeTrauma * this.shakeTrauma * 0.55;
    const shakeX =
      shakeMag > 0.001
        ? (Math.sin(this.shakeTime * 1.7) * 0.6 + Math.cos(this.shakeTime * 2.9) * 0.4) * shakeMag
        : 0;
    const shakeY =
      shakeMag > 0.001
        ? (Math.cos(this.shakeTime * 2.1) * 0.6 + Math.sin(this.shakeTime * 3.3) * 0.4) * shakeMag
        : 0;

    this.camera.position.set(
      this.currentPos.x + shakeX,
      this.currentPos.y + shakeY,
      this.currentPos.z,
    );
    this.camera.lookAt(
      this.currentLookAt.x + shakeX * 0.4,
      this.currentLookAt.y + shakeY * 0.4,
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
