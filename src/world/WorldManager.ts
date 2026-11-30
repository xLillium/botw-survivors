import * as THREE from 'three';
import type {
  BiomePhase,
  IWorldManager,
  WorldLightingSnapshot,
  WorldObstacle,
} from '../types';
import { GrassSystem } from './GrassSystem';
import { HyruleProps } from './HyruleProps';
import { WorldParticles } from './Particles';
import { SkyAndLighting } from './SkyAndLighting';
import {
  PLAYABLE_RADIUS,
  TERRAIN_HALF_SIZE,
  sampleDirtPathMask,
  sampleGroundHeight,
  sampleMeadowTone,
  samplePlazaMask,
} from './TerrainMath';
import {
  type BotWLightingUniforms,
  createBotWLightingUniforms,
  createBotWTerrainMaterial,
} from './ToonShaders';
import { createDepthSharedUniforms, type DepthSharedUniforms } from '../vfx/VfxAtlas';
import type { VfxLightPool } from '../vfx/VfxLightPool';

const TERRAIN_SEGMENTS = 160;

export class WorldManager implements IWorldManager {
  readonly group = new THREE.Group();

  private readonly scene: THREE.Scene;
  private readonly lighting: BotWLightingUniforms;
  private readonly skyAndLighting: SkyAndLighting;
  private readonly props: HyruleProps;
  private readonly grass: GrassSystem;
  private readonly particles: WorldParticles;

  private readonly terrainMesh: THREE.Mesh;
  private readonly terrainShadowOverlay: THREE.Mesh;
  private readonly terrainGeo: THREE.BufferGeometry;
  private readonly terrainMat: THREE.ShaderMaterial;
  private readonly shadowOverlayMat: THREE.ShadowMaterial;

  private readonly windDir = new THREE.Vector2(0.84, 0.54).normalize();
  private readonly tmpShadowCol = new THREE.Color();
  private readonly depthExcludedGroups: THREE.Object3D[];
  private readonly lightingSnapshot: WorldLightingSnapshot;

  constructor(
    scene: THREE.Scene,
    options: {
      depthUniforms?: DepthSharedUniforms;
      lightPool?: VfxLightPool;
      onShockwave?: (pos: THREE.Vector3, strength?: number, duration?: number) => void;
    } = {},
  ) {
    this.scene = scene;
    this.group.name = 'HyruleWorld';
    const depthUniforms = options.depthUniforms ?? createDepthSharedUniforms();

    // 1. Shared BotW cel-shading & atmospheric uniforms
    this.lighting = createBotWLightingUniforms();

    // 2. Procedural Sky Dome, Dynamic Biome Lighting & Distant 3D Mountain Rings
    this.skyAndLighting = new SkyAndLighting(scene, this.lighting);
    this.lightingSnapshot = {
      sunDir: this.lighting.uSunDir.value,
      sunColor: this.lighting.uSunColor.value,
      ambientColor: this.skyAndLighting.fillLight.color,
      rimColor: this.lighting.uRimColor.value,
    };

    // 3. Sunlit Rolling Great Plateau Terrain Mesh + Cool Blue-Violet Shadow Receiver
    this.terrainGeo = this.buildTerrainGeometry();
    this.terrainMat = createBotWTerrainMaterial(this.lighting);
    this.terrainMesh = new THREE.Mesh(this.terrainGeo, this.terrainMat);
    this.terrainMesh.name = 'HyruleTerrain';
    this.group.add(this.terrainMesh);

    // Real-time directional shadow receiver overlay tinted with BotW atmospheric shadow hue
    this.shadowOverlayMat = new THREE.ShadowMaterial({
      color: new THREE.Color('#2d4a84'),
      opacity: 0.34,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    });
    this.terrainShadowOverlay = new THREE.Mesh(this.terrainGeo, this.shadowOverlayMat);
    this.terrainShadowOverlay.position.y = 0.012;
    this.terrainShadowOverlay.receiveShadow = true;
    this.terrainShadowOverlay.renderOrder = 1;
    this.terrainShadowOverlay.userData.skipDepthPrepass = true;
    this.group.add(this.terrainShadowOverlay);

    this.scene.add(this.group);

    // 4. Stylized Hyrule Landmarks, Shrine Plaza, Ruined Arches, Painted Trees & Boulders
    this.props = new HyruleProps(scene, this.lighting, depthUniforms);

    // 5. GPU-Instanced Wind-Swept Grass & Wildflowers (aware of plaza, roads & obstacles)
    this.grass = new GrassSystem(scene, this.lighting, this.props.getObstacles());

    // 6. Ambient Dust Motes, Wind Streamlines, Shrine Level-Up Beam, Butterflies & Burst VFX
    this.particles = new WorldParticles(
      scene,
      this.lighting,
      depthUniforms,
      options.lightPool,
      options.onShockwave,
    );

    this.depthExcludedGroups = [
      this.terrainShadowOverlay,
      this.grass.group,
      this.particles.group,
      this.props.vfxGroup,
    ];
  }

  private buildTerrainGeometry(): THREE.BufferGeometry {
    const size = TERRAIN_HALF_SIZE * 2;
    const geo = new THREE.PlaneGeometry(size, size, TERRAIN_SEGMENTS, TERRAIN_SEGMENTS);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const terrainMasks = new Float32Array(pos.count * 3);

    const deepOlive = new THREE.Color('#4e6233');
    const meadowOlive = new THREE.Color('#728137');
    const sunlitMeadow = new THREE.Color('#8f9940');
    const dirtPath = new THREE.Color('#a07c49');
    const dirtEdge = new THREE.Color('#887943');
    const shrineStone = new THREE.Color('#435b62');
    const highlandSage = new THREE.Color('#5a6d43');
    const tmp = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const y = sampleGroundHeight(x, z);
      pos.setY(i, y);

      // Shared painterly macro meadow tone aligned with GrassSystem root blending
      const meadowMix = sampleMeadowTone(x, z, y);

      if (meadowMix < 0.48) {
        tmp.copy(deepOlive).lerp(meadowOlive, meadowMix / 0.48);
      } else {
        tmp.copy(meadowOlive).lerp(sunlitMeadow, (meadowMix - 0.48) / 0.52);
      }

      // Outer valley foothills shift gently toward cooler alpine sage
      const r = Math.hypot(x, z);
      const outerT = THREE.MathUtils.smoothstep(r, PLAYABLE_RADIUS - 2, PLAYABLE_RADIUS + 34);
      if (outerT > 0) {
        tmp.lerp(highlandSage, outerT * 0.6);
      }

      // Winding sandy-ochre Hyrule dirt trails with soft grassy transition border
      const pathMask = sampleDirtPathMask(x, z);
      if (pathMask > 0.01) {
        const edgeMix = THREE.MathUtils.smoothstep(pathMask, 0.02, 0.42);
        const coreMix = THREE.MathUtils.smoothstep(pathMask, 0.35, 0.85);
        tmp.lerp(dirtEdge, edgeMix * 0.55);
        tmp.lerp(dirtPath, coreMix * 0.92);
      }

      // Central weathered sandstone shrine plaza skirt
      const plazaMask = samplePlazaMask(x, z);
      if (plazaMask > 0.01) {
        tmp.lerp(shrineStone, plazaMask * 0.92);
      }

      colors[i * 3 + 0] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;

      terrainMasks[i * 3 + 0] = pathMask;
      terrainMasks[i * 3 + 1] = plazaMask;
      terrainMasks[i * 3 + 2] = meadowMix;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aTerrainMask', new THREE.BufferAttribute(terrainMasks, 3));
    geo.computeVertexNormals();
    return geo;
  }

  getGroundHeight(x: number, z: number): number {
    return sampleGroundHeight(x, z);
  }

  getObstacles(): readonly WorldObstacle[] {
    return this.props.getObstacles();
  }

  getBiomePhase(): BiomePhase {
    return this.skyAndLighting.getBiomePhase();
  }

  setBiomePhase(phase: BiomePhase, instant = false): void {
    this.skyAndLighting.setBiomePhase(phase, instant);
  }

  setBloodMoonIntensity(intensity: number): void {
    this.skyAndLighting.setBloodMoonIntensity(intensity);
  }

  getWindDirection(): THREE.Vector2 {
    return this.windDir;
  }

  getSunDirection(): THREE.Vector3 {
    return this.skyAndLighting.getSunDirection();
  }

  getLightingSnapshot(): WorldLightingSnapshot {
    return this.lightingSnapshot;
  }

  setShowcaseLighting(enabled: boolean): void {
    this.skyAndLighting.setShowcaseLighting(enabled);
  }

  setLowQuality(enabled: boolean): void {
    this.skyAndLighting.setLowQuality(enabled);
    this.grass.setLowQuality(enabled);
  }

  setPixelRatio(dpr: number): void {
    this.particles.setPixelRatio(dpr);
  }

  reset(): void {
    this.particles.reset();
  }

  /**
   * Syncs up to 3 dynamic combat flash point lights (e.g. from VfxLightPool) into
   * Terrain, Grass, Wildflowers, Foliage Canopies, and Hyrule Props with zero allocations.
   * Each position Vector4 holds (x, y, z, radius); each color holds (r, g, b, intensity).
   */
  setFlashLights(positions: readonly THREE.Vector4[], colors: readonly THREE.Vector4[]): void {
    const dstPos = this.lighting.uFlashLightPos.value;
    const dstCol = this.lighting.uFlashLightCol.value;
    const count = Math.min(3, positions.length, colors.length);
    for (let i = 0; i < count; i++) {
      dstPos[i].copy(positions[i]);
      dstCol[i].copy(colors[i]);
    }
    for (let i = count; i < 3; i++) {
      dstPos[i].set(0, 0, 0, 0);
      dstCol[i].set(0, 0, 0, 0);
    }
  }

  spawnFootstepDust(pos: THREE.Vector3): void {
    this.particles.spawnFootstepDust(pos);
  }

  spawnHitSparks(pos: THREE.Vector3, color?: number): void {
    this.particles.spawnHitSparks(pos, color);
  }

  spawnDeathPoof(pos: THREE.Vector3, color?: number): void {
    this.particles.spawnDeathPoof(pos, color);
  }

  spawnLevelUpBurst(pos: THREE.Vector3): void {
    this.particles.spawnLevelUpBurst(pos);
  }

  getDepthExcludedGroups(): THREE.Object3D[] {
    return this.depthExcludedGroups;
  }

  update(dt: number, elapsed: number, focusPos: THREE.Vector3): void {
    const safeDt = Math.min(dt, 0.05);
    this.lighting.uTime.value = elapsed;
    this.lighting.uPlayerPos.value.copy(focusPos);

    // Gentle organic Hyrule breeze drift so grass, trees, butterflies & hero scarf sway together
    const windAngle = 0.56 + Math.sin(elapsed * 0.24) * 0.22 + Math.cos(elapsed * 0.11) * 0.1;
    this.windDir.set(Math.cos(windAngle), Math.sin(windAngle));
    this.lighting.uWindDir.value.copy(this.windDir);
    this.lighting.uWindScroll.value.addScaledVector(this.windDir, safeDt);

    this.skyAndLighting.update(dt, focusPos);

    // Keep real-time cast shadow tint aligned with BotW atmospheric shadow hue
    this.tmpShadowCol.copy(this.lighting.uShadowColor.value).multiplyScalar(0.62);
    this.shadowOverlayMat.color.copy(this.tmpShadowCol);

    this.props.update(dt, elapsed);
    this.grass.update(focusPos);
    this.particles.update(dt, elapsed, focusPos);
  }

  dispose(): void {
    this.terrainGeo.dispose();
    this.terrainMat.dispose();
    this.shadowOverlayMat.dispose();
    this.scene.remove(this.group);

    this.grass.dispose();
    this.props.dispose();
    this.particles.dispose();
    this.skyAndLighting.dispose();
  }
}
