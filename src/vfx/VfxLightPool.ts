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

    let slot: LightSlot | null = null;
    for (let i = 0; i < this.slots.length; i++) {
      if (!this.slots[i].active) {
        slot = this.slots[i];
        break;
      }
    }
    if (!slot) {
      slot = this.slots[this.cursor];
      this.cursor = (this.cursor + 1) % this.slots.length;
    }

    slot.active = true;
    slot.age = 0;
    slot.duration = Math.max(0.08, duration);
    slot.peakIntensity = peakIntensity;
    slot.light.color.setHex(colorHex);
    slot.light.distance = distance;
    slot.light.position.set(x, y, z);
    slot.light.intensity = peakIntensity * 0.4;
    slot.light.visible = true;
  }

  public update(dt: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s.active) continue;
      s.age += safeDt;
      const t = s.age / s.duration;
      if (t >= 1) {
        s.active = false;
        s.light.intensity = 0;
        s.light.visible = false;
        continue;
      }
      // Fast snap-up in first 12% then asymmetric quadratic cool-down
      const env = t < 0.12 ? t / 0.12 : Math.pow(1 - (t - 0.12) / 0.88, 1.85);
      s.light.intensity = s.peakIntensity * Math.max(0, env);
    }
  }

  public reset(): void {
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      s.active = false;
      s.age = 0;
      s.light.intensity = 0;
      s.light.visible = false;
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
