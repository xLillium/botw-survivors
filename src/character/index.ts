import * as THREE from 'three';
import type { HeroAnimState, IHeroController, WeaponId } from '../types';
import { HeroAnimator } from './HeroAnimator';
import { createHeroPalette, HeroPaletteMaterials } from './HeroMaterials';
import { buildHeroModel } from './HeroModel';
import { HeroRig } from './HeroRig';
import { DashAfterimageSystem, LevelUpSparkles, SwordTrail } from './SwordTrail';

export { HeroAnimator } from './HeroAnimator';
export { buildHeroModel } from './HeroModel';
export {
  createHeroPalette,
  createBakedHeroCelMaterial,
  createBakedOutlineMaterial,
} from './HeroMaterials';
export type {
  HeroCelOptions,
  HeroPaletteMaterials,
  HeroSharedUniforms,
  HeroSurfaceType,
} from './HeroMaterials';
export type { HeroRig, RigPose, FacePose } from './HeroRig';
export { SpringChain, SpringValue, SpringVec3 } from './SpringPhysics';
export { SwordTrail, DashAfterimageSystem, LevelUpSparkles } from './SwordTrail';

/**
 * Full BotW Wild Champion ("Kael") Character Controller implementing IHeroController.
 * Owns sculpted cel-shaded hero rig, layered soulful animations, Verlet scarf physics,
 * 3D Catmull-Rom glowing sword ribbon trail, cyan dash afterimages, and level-up sparkles.
 */
export class HeroController implements IHeroController {
  public readonly root: THREE.Group;

  private readonly scene: THREE.Scene;
  private readonly palette: HeroPaletteMaterials;
  private readonly rig: HeroRig;
  private readonly animator: HeroAnimator;
  private readonly swordTrail: SwordTrail;
  private readonly dashAfterimages: DashAfterimageSystem;
  private readonly levelUpSparkles: LevelUpSparkles;

  // Movement & transform state
  private readonly pos = new THREE.Vector3();
  private readonly prevPos = new THREE.Vector3();
  private readonly worldVel = new THREE.Vector3();
  private readonly localVel = new THREE.Vector3();
  private facingAngle: number = 0;
  private speedNormalized: number = 0;
  private turnRate: number = 0;
  private isSprinting: boolean = false;
  private hurtFlash: number = 0;
  private isMasterBladeEvolved: boolean = false;
  private hasInitialTransform: boolean = false;

  // Scratch vectors
  private readonly _swordBaseWorld = new THREE.Vector3();
  private readonly _swordTipWorld = new THREE.Vector3();
  private readonly _localZero = new THREE.Vector3(0, 0, 0);
  private readonly _cyanColor = new THREE.Color(0x45f0ff);
  private readonly _goldCyanColor = new THREE.Color(0xfff1a8);
  private readonly _warmRimFallback = new THREE.Color(0xfff4d4);
  private readonly _tmpColor = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.palette = createHeroPalette();
    this.rig = buildHeroModel(this.palette);
    this.root = this.rig.root;
    this.animator = new HeroAnimator(this.rig);

    // World-space glowing 3D sword ribbon trail (stays behind hero cleanly when slashing while moving!)
    this.swordTrail = new SwordTrail();
    this.scene.add(this.swordTrail.mesh);

    // Dash wind-step ghost afterimages (attached under root and drifted backward along local velocity)
    this.dashAfterimages = new DashAfterimageSystem();
    this.root.add(this.dashAfterimages.group);

    // Level-up golden-cyan sparkles
    this.levelUpSparkles = new LevelUpSparkles();
    this.root.add(this.levelUpSparkles.group);

    this.scene.add(this.root);
  }

  public setTransform(pos: THREE.Vector3, facingAngle: number): void {
    this.pos.copy(pos);
    this.facingAngle = facingAngle;
    this.root.position.copy(pos);
    this.root.rotation.set(0, facingAngle, 0);

    if (!this.hasInitialTransform) {
      this.prevPos.copy(pos);
      this.hasInitialTransform = true;
    }
  }

  public setMovement(speedNormalized: number, turnRate: number, isSprinting: boolean): void {
    this.speedNormalized = speedNormalized;
    this.turnRate = turnRate;
    this.isSprinting = isSprinting;
  }

  public triggerAction(state: HeroAnimState, duration?: number): void {
    this.animator.triggerAction(state, duration);
  }

  public forceState(state: HeroAnimState | null): void {
    this.animator.forceState(state);
    if (state === null || state === 'idle' || state === 'run' || state === 'sprint') {
      this.swordTrail.clear();
      this.dashAfterimages.clear();
    }
  }

  public getCurrentState(): HeroAnimState {
    return this.animator.getCurrentState();
  }

  public setHurtFlash(intensity: number): void {
    this.hurtFlash = Math.max(this.hurtFlash, Math.min(1, intensity));
  }

  public setBloodMoonIntensity(intensity: number): void {
    const bm = Number.isFinite(intensity) ? Math.max(0, Math.min(1, intensity)) : 0;
    this.palette.shared.uBloodMoon.value = bm;
    this.swordTrail.setBloodMoonIntensity(bm);
  }

  /**
   * Syncs hero cel shading with the active SkyAndLighting biome (Morning / Noon / Dusk / Blood Moon).
   * Safe to omit — HeroSharedUniforms initializes with Morning Meadow defaults.
   */
  public setLighting(
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    ambientColor: THREE.Color,
    rimColor?: THREE.Color
  ): void {
    const shared = this.palette.shared;
    if (sunDir.lengthSq() > 1e-6) {
      shared.uSunDir.value.copy(sunDir).normalize();
    }
    shared.uSunColor.value.copy(sunColor);
    shared.uAmbientColor.value.copy(ambientColor);
    if (rimColor) {
      shared.uBiomeRimColor.value.copy(rimColor);
    } else {
      shared.uBiomeRimColor.value.copy(sunColor).lerp(this._warmRimFallback, 0.35);
    }
  }

  /**
   * Feeds up to 3 active combat flash lights (bombs, lightning, level-up) from VfxLightPool
   * directly into hero cel shaders with zero per-frame allocations.
   */
  public setFlashLights(
    positions: readonly THREE.Vector4[],
    colors: readonly THREE.Vector4[]
  ): void {
    const posBuf = this.palette.shared.uFlashLightPos.value;
    const colBuf = this.palette.shared.uFlashLightCol.value;
    const activeLen = Math.min(positions.length, colors.length);
    for (let i = 0; i < posBuf.length; i++) {
      if (i < activeLen) {
        posBuf[i].copy(positions[i]);
        colBuf[i].copy(colors[i]);
      } else {
        colBuf[i].set(0, 0, 0, 0);
      }
    }
  }

  public setWeaponVisual(weaponId: WeaponId, evolved: boolean): void {
    if (weaponId === 'broadsword') {
      this.isMasterBladeEvolved = evolved;
      this.rig.swordMasterAura.visible = evolved;
      if (evolved) {
        this.palette.steelBlade.uniforms.uBaseColor.value.setHex(0xe8f6ff);
        this.palette.steelBlade.uniforms.uEmissiveColor.value.setHex(0x4ae8ff);
        this.palette.steelBlade.uniforms.uEmissiveIntensity.value = 0.92;
      } else {
        this.palette.steelBlade.uniforms.uBaseColor.value.setHex(0xd8e8f5);
        this.palette.steelBlade.uniforms.uEmissiveColor.value.setHex(0x000000);
        this.palette.steelBlade.uniforms.uEmissiveIntensity.value = 0.0;
      }
    }
  }

  public getHandWorldPosition(target: THREE.Vector3): THREE.Vector3 {
    this.rig.rightHand.updateWorldMatrix(true, false);
    return this.rig.rightHand.getWorldPosition(target);
  }

  public setFootstepCallback(cb: (worldPos: THREE.Vector3) => void): void {
    this.animator.setFootstepCallback(cb);
  }

  public setGroundHeightProvider(fn: (x: number, z: number) => number): void {
    this.animator.setGroundHeightProvider(fn);
  }

  public setHitStopActive(active: boolean): void {
    this.animator.setHitStopActive(active);
  }

  public triggerDirectionalHurt(localDirX: number, localDirZ: number, duration?: number): void {
    this.animator.triggerDirectionalHurt(localDirX, localDirZ, duration);
  }

  public getDebugAnimState(): ReturnType<NonNullable<IHeroController['getDebugAnimState']>> {
    return this.animator.getDebugAnimState();
  }

  public update(dt: number, elapsed: number, windDir?: THREE.Vector2): void {
    const safeDt = Math.min(Math.max(dt, 0.0001), 0.05);

    // Estimate real world velocity from transform updates (guarding against teleports)
    this.worldVel.subVectors(this.pos, this.prevPos).divideScalar(safeDt);
    if (this.worldVel.lengthSq() > 400) {
      this.worldVel.set(0, 0, 0);
      this.swordTrail.clear();
      this.dashAfterimages.clear();
    }
    this.prevPos.copy(this.pos);

    // Update animator & secondary physics
    const out = this.animator.update({
      dt: safeDt,
      elapsed,
      speedNormalized: this.speedNormalized,
      turnRate: this.turnRate,
      isSprinting: this.isSprinting,
      worldVelocity: this.worldVel,
      facingAngle: this.facingAngle,
      windDir,
    });

    // Decay hurt flash smoothly & update shared BotW cel shader uniforms
    if (this.hurtFlash > 0) {
      this.hurtFlash = Math.max(0, this.hurtFlash - safeDt * 4.5);
    }
    this.palette.shared.uTime.value = elapsed;
    this.palette.shared.uHitFlash.value = this.hurtFlash;
    this.palette.shared.uGlowAmount.value = out.levelUpGlow;

    // Pulse Sheikah Slate & sword rune glow cleanly above selective bloom threshold (> 1.25 linear)
    const slatePulse = 0.88 + 0.12 * Math.sin(elapsed * 3.4);
    this._tmpColor.copy(this._cyanColor).lerp(this._goldCyanColor, out.levelUpGlow * 0.65);
    this.palette.sheikahGlow.color.copy(this._tmpColor).multiplyScalar(
      this.isMasterBladeEvolved ? 2.15 : 1.65 + out.swordGlow * 0.45 * slatePulse
    );

    if (this.isMasterBladeEvolved) {
      const auraMat = this.rig.swordMasterAura.material as THREE.MeshBasicMaterial;
      auraMat.opacity = 0.28 + 0.16 * Math.sin(elapsed * 6.5) + out.trailStrength * 0.22;
    }

    // Update 3D Catmull-Rom glowing sword trail ribbon in world space!
    this.rig.swordBaseMarker.getWorldPosition(this._swordBaseWorld);
    this.rig.swordTipMarker.getWorldPosition(this._swordTipWorld);
    this.swordTrail.update(
      safeDt,
      this._swordBaseWorld,
      this._swordTipWorld,
      out.trailStrength
    );

    // Update cyan dash ghost afterimages
    const dashSpeed = Math.max(6.5, Math.hypot(this.worldVel.x, this.worldVel.z));
    this.localVel.set(0, 0, dashSpeed);
    this.dashAfterimages.update(safeDt, out.isDashingPose, this._localZero, this.localVel, 0);

    // Update triumphant level-up sparkles
    this.levelUpSparkles.update(safeDt, out.levelUpGlow);
  }

  public dispose(): void {
    this.scene.remove(this.root);
    this.scene.remove(this.swordTrail.mesh);

    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();

    const disposeObject = (obj: THREE.Object3D) => {
      obj.traverse((child) => {
        if (child instanceof THREE.InstancedMesh) {
          child.dispose();
        }
        if (child instanceof THREE.Mesh) {
          if (!disposedGeos.has(child.geometry)) {
            disposedGeos.add(child.geometry);
            child.geometry.dispose();
          }
          if (Array.isArray(child.material)) {
            for (let i = 0; i < child.material.length; i++) {
              const m = child.material[i];
              if (!disposedMats.has(m)) {
                disposedMats.add(m);
                m.dispose();
              }
            }
          } else if (!disposedMats.has(child.material)) {
            disposedMats.add(child.material);
            child.material.dispose();
          }
        }
      });
    };

    disposeObject(this.root);
    disposeObject(this.swordTrail.mesh);

    // Also dispose baked-only source materials from this.palette (e.g. hairTie, tunic, trousers)
    for (const val of Object.values(this.palette)) {
      if (val instanceof THREE.Material && !disposedMats.has(val)) {
        disposedMats.add(val);
        val.dispose();
      }
    }
  }
}
