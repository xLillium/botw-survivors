import * as THREE from 'three';

interface LightSlot {
  light: THREE.PointLight;
  active: boolean;
  age: number;
  duration: number;
  peakIntensity: number;
}

const POOL_SIZE = 3;

/**
 * Zero-allocation pool of 3 dynamic PointLights for ability explosions,
 * lightning strikes, level-up beams, and boss laser impacts.
 * Dormant lights stay visible=false with intensity=0.
 */
export class VfxLightPool {
  private readonly scene: THREE.Scene;
  private readonly slots: LightSlot[] = [];
  private cursor = 0;
  private lowQuality = false;

  /**
   * Zero-allocation preallocated uniform buffers (length 3) updated every frame
   * so custom world/terrain/grass/prop/hero ShaderMaterials can sample dynamic
   * explosion, lightning, and level-up flashes without extra PointLight loops.
   * - shaderLightPos[i]: (x, y, z, radius)
   * - shaderLightCol[i]: (r, g, b, intensity) in linear space
   */
  public readonly shaderLightPos: THREE.Vector4[] = [];
  public readonly shaderLightCol: THREE.Vector4[] = [];

  constructor(scene: THREE.Scene, lowQuality = false) {
    this.scene = scene;
    this.lowQuality = lowQuality;

    for (let i = 0; i < POOL_SIZE; i++) {
      const light = new THREE.PointLight(0x38e8ff, 0, 12, 1.8);
      light.castShadow = false;
      light.visible = false;
      this.scene.add(light);
      this.slots.push({
        light,
        active: false,
        age: 0,
        duration: 0.35,
        peakIntensity: 0,
      });
      this.shaderLightPos.push(new THREE.Vector4(0, -1000, 0, 1));
      this.shaderLightCol.push(new THREE.Vector4(0, 0, 0, 0));
    }
  }

  public setLowQuality(enabled: boolean): void {
    this.lowQuality = enabled;
    if (enabled) {
      this.reset();
    }
  }

  public spawnFlash(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    peakIntensity = 12,
    distance = 13,
    duration = 0.34,
  ): void {
    if (this.lowQuality) return;

    let slotIdx = -1;
    for (let i = 0; i < this.slots.length; i++) {
      if (!this.slots[i].active) {
        slotIdx = i;
        break;
      }
    }
    if (slotIdx < 0) {
      slotIdx = this.cursor;
      this.cursor = (this.cursor + 1) % this.slots.length;
    }

    const slot = this.slots[slotIdx];
    const safeDist = Math.max(0.5, distance);
    const startIntensity = peakIntensity * 0.4;

    slot.active = true;
    slot.age = 0;
    slot.duration = Math.max(0.08, duration);
    slot.peakIntensity = peakIntensity;
    slot.light.color.setHex(colorHex);
    slot.light.distance = safeDist;
    slot.light.position.set(x, y, z);
    slot.light.intensity = startIntensity;
    slot.light.visible = true;

    this.shaderLightPos[slotIdx].set(x, y, z, safeDist);
    this.shaderLightCol[slotIdx].set(
      slot.light.color.r,
      slot.light.color.g,
      slot.light.color.b,
      startIntensity,
    );
  }

  public update(dt: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s.active) {
        this.shaderLightCol[i].w = 0;
        continue;
      }
      s.age += safeDt;
      const t = s.age / s.duration;
      if (t >= 1) {
        s.active = false;
        s.light.intensity = 0;
        s.light.visible = false;
        this.shaderLightPos[i].set(0, -1000, 0, 1);
        this.shaderLightCol[i].set(0, 0, 0, 0);
        continue;
      }
      // Fast snap-up in first 12% (from initial 0.4x peak) then asymmetric quadratic cool-down
      const env =
        t < 0.12 ? 0.4 + 0.6 * (t / 0.12) : Math.pow(1 - (t - 0.12) / 0.88, 1.85);
      const intensity = s.peakIntensity * Math.max(0, env);
      s.light.intensity = intensity;
      this.shaderLightPos[i].set(
        s.light.position.x,
        s.light.position.y,
        s.light.position.z,
        Math.max(0.5, s.light.distance),
      );
      this.shaderLightCol[i].set(s.light.color.r, s.light.color.g, s.light.color.b, intensity);
    }
  }

  public reset(): void {
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      s.active = false;
      s.age = 0;
      s.light.intensity = 0;
      s.light.visible = false;
      this.shaderLightPos[i].set(0, -1000, 0, 1);
      this.shaderLightCol[i].set(0, 0, 0, 0);
    }
  }

  public dispose(): void {
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      this.scene.remove(s.light);
      s.light.dispose();
    }
    this.slots.length = 0;
  }
}
