import * as THREE from 'three';
import type { WorldObstacle } from '../types';
import {
  PLAYABLE_RADIUS,
  SHRINE_PLAZA_RADIUS,
  hash2D,
  sampleDirtPathMask,
  sampleGroundHeight,
  valueNoise2D,
} from './TerrainMath';
import type { BotWLightingUniforms } from './ToonShaders';

const GRASS_BLADE_COUNT = 26000;
const WILDFLOWER_COUNT = 640;

const GRASS_VERT = /* glsl */ `
  attribute vec3 aBladeMeta; // x = hueTint, y = phaseOffset, z = bendStiffness

  uniform float uTime;
  uniform vec2 uWindDir;
  uniform vec3 uPlayerPos;
  uniform float uPushRadius;

  varying float vHeightT;
  varying float vWindCrest;
  varying float vHueTint;
  varying vec3 vWorldPos;

  void main() {
    vHeightT = uv.y;
    vHueTint = aBladeMeta.x;

    // Extract blade world origin from instance matrix
    vec3 instOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);

    // Base transformed local vertex
    vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);

    // Quadratic bend weight so root stays firmly planted while tip arcs gracefully
    float bendW = vHeightT * vHeightT;

    // Traveling diagonal Hyrule wind waves visibly sweeping across the meadow
    float waveCoord = dot(instOrigin.xz, uWindDir) * 0.135 - uTime * 2.25;
    float gust = sin(waveCoord) * 0.65 + sin(waveCoord * 2.15 + aBladeMeta.y) * 0.35;
    float microFlutter = sin(uTime * 4.4 + aBladeMeta.y * 6.283) * 0.14;
    float totalWind = (gust * 0.55 + 0.38 + microFlutter) * aBladeMeta.z;

    vWindCrest = clamp(gust * 0.5 + 0.5, 0.0, 1.0);

    // Bend along wind direction and dip slightly as blade leans over
    vec2 windDisp = uWindDir * totalWind * 0.58 * bendW;
    worldPos.x += windDisp.x;
    worldPos.z += windDisp.y;
    worldPos.y -= length(windDisp) * 0.24;

    // Interactive player displacement — blades gracefully part around hero!
    vec2 toBlade = instOrigin.xz - uPlayerPos.xz;
    float distSq = dot(toBlade, toBlade);
    float maxR = uPushRadius;
    if (distSq < maxR * maxR) {
      float dist = sqrt(distSq) + 0.0001;
      float pushT = 1.0 - smoothstep(0.2, maxR, dist);
      float pushStrength = pushT * pushT;
      vec2 pushDir = toBlade / dist;
      worldPos.x += pushDir.x * pushStrength * 0.92 * bendW;
      worldPos.z += pushDir.y * pushStrength * 0.92 * bendW;
      worldPos.y -= pushStrength * 0.42 * bendW;
    }

    vWorldPos = worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const GRASS_FRAG = /* glsl */ `
  uniform vec3 uSunColor;
  uniform vec3 uShadowColor;
  uniform vec3 uRimColor;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uBloodMoon;

  varying float vHeightT;
  varying float vWindCrest;
  varying float vHueTint;
  varying vec3 vWorldPos;

  void main() {
    // Sunlit BotW meadow gradient (#3f5024 shadowed root -> #738534 body -> #a8b24c sunlit chartreuse tip)
    // Linear-space values calibrated to match TerrainMath meadow while catching golden wind-wave crests
    vec3 rootCol = vec3(0.056, 0.082, 0.020);
    vec3 midCol = mix(vec3(0.165, 0.220, 0.042), vec3(0.225, 0.275, 0.052), vHueTint);
    vec3 tipCol = mix(vec3(0.320, 0.380, 0.068), vec3(0.420, 0.455, 0.084), vHueTint);

    vec3 col = mix(rootCol, midCol, smoothstep(0.0, 0.50, vHeightT));
    col = mix(col, tipCol, smoothstep(0.42, 1.0, vHeightT));

    // Rolling golden-chartreuse sunlit wind-wave crests across blade tips
    float waveHighlight = smoothstep(0.35, 0.95, vWindCrest) * smoothstep(0.36, 1.0, vHeightT);
    col = mix(col, col * uSunColor * 1.12, 0.22 + waveHighlight * 0.34);

    // Cool root ambient occlusion tinted with BotW atmospheric shadow
    col = mix(col * mix(vec3(0.68), uShadowColor * 1.15, 0.38), col, smoothstep(0.0, 0.36, vHeightT));

    // Soft catchlight at grass tips
    col += uRimColor * pow(max(0.0001, vHeightT), 2.8) * (0.022 + 0.045 * waveHighlight);

    // Blood Moon: shift cleanly into deep obsidian-plum roots + dark burgundy-crimson moonlit tips
    if (uBloodMoon > 0.001) {
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      vec3 bmRoot = vec3(0.022, 0.008, 0.026);
      vec3 bmTip = vec3(0.24, 0.036, 0.086) * (0.78 + 0.48 * vWindCrest) + vec3(lum) * vec3(0.26, 0.04, 0.09);
      vec3 bmCol = mix(bmRoot, bmTip, smoothstep(0.08, 0.92, vHeightT));
      col = mix(col, bmCol, uBloodMoon * 0.94);
    }

    // Smooth aerial-perspective fog
    float dist = length(cameraPosition - vWorldPos);
    float fogFactor = smoothstep(uFogNear, uFogFar, dist);
    col = mix(col, min(uFogColor, vec3(0.90)), fogFactor * 0.94);

    col = clamp(col, vec3(0.0), vec3(0.92));
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const FLOWER_VERT = /* glsl */ `
  attribute vec3 aFlowerColor;
  attribute float aPhase;

  uniform float uTime;
  uniform vec2 uWindDir;
  uniform vec3 uPlayerPos;
  uniform float uPushRadius;

  varying vec3 vColor;
  varying float vTip;
  varying vec3 vWorldPos;

  void main() {
    vColor = aFlowerColor;
    vTip = uv.y;

    vec3 instOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
    vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);

    float bendW = vTip * vTip;
    float wave = sin(dot(instOrigin.xz, uWindDir) * 0.135 - uTime * 2.25 + aPhase) * 0.5 + 0.35;
    worldPos.x += uWindDir.x * wave * 0.36 * bendW;
    worldPos.z += uWindDir.y * wave * 0.36 * bendW;

    vec2 toF = instOrigin.xz - uPlayerPos.xz;
    float d2 = dot(toF, toF);
    if (d2 < uPushRadius * uPushRadius) {
      float d = sqrt(d2) + 0.0001;
      float pushT = 1.0 - smoothstep(0.2, uPushRadius, d);
      float push = pushT * pushT;
      worldPos.x += (toF.x / d) * push * 0.78 * bendW;
      worldPos.z += (toF.y / d) * push * 0.78 * bendW;
      worldPos.y -= push * 0.32 * bendW;
    }

    vWorldPos = worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const FLOWER_FRAG = /* glsl */ `
  uniform vec3 uSunColor;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uBloodMoon;

  varying vec3 vColor;
  varying float vTip;
  varying vec3 vWorldPos;

  void main() {
    vec3 stemCol = vec3(0.16, 0.175, 0.042);
    vec3 col = mix(stemCol, vColor * mix(vec3(1.0), uSunColor, 0.30) * 0.82, smoothstep(0.45, 0.72, vTip));

    if (uBloodMoon > 0.001) {
      col = mix(col, col * vec3(0.80, 0.36, 0.46), uBloodMoon * 0.72);
    }

    float dist = length(cameraPosition - vWorldPos);
    float fogFactor = smoothstep(uFogNear, uFogFar, dist);
    col = mix(col, uFogColor, fogFactor * 0.94);

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Builds a gracefully tapered 3-segment curved grass tuft geometry (2 crossed/fanned blades
 * per instance for rich volume from both low showcase camera and 48° gameplay cam!).
 */
function buildStylizedGrassTuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Three gracefully fanned, wider painterly blades per tuft -> 26,000 instances = 78,000 blades in 1 draw call!
  const bladeConfigs = [
    { rotY: 0.0, lean: 0.15, width: 0.155, height: 1.04, offsetX: -0.06, offsetZ: 0.0 },
    { rotY: 2.08, lean: 0.19, width: 0.145, height: 0.92, offsetX: 0.06, offsetZ: 0.035 },
    { rotY: 4.18, lean: 0.14, width: 0.135, height: 0.78, offsetX: 0.0, offsetZ: -0.055 },
  ];

  let vertOffset = 0;

  for (const cfg of bladeConfigs) {
    const c = Math.cos(cfg.rotY);
    const s = Math.sin(cfg.rotY);

    const pushVert = (lx: number, ly: number, lz: number, u: number, v: number) => {
      const rx = lx * c - lz * s + cfg.offsetX;
      const rz = lx * s + lz * c + cfg.offsetZ;
      positions.push(rx, ly, rz);
      uvs.push(u, v);
    };

    const w0 = cfg.width * 0.5;
    const w1 = cfg.width * 0.38;
    const w2 = cfg.width * 0.19;
    const h = cfg.height;

    // Row 0 (root)
    pushVert(-w0, 0, 0, 0, 0);
    pushVert(w0, 0, 0, 1, 0);
    // Row 1 (lower-mid)
    pushVert(-w1, h * 0.36, cfg.lean * 0.18, 0, 0.36);
    pushVert(w1, h * 0.36, cfg.lean * 0.18, 1, 0.36);
    // Row 2 (upper-mid)
    pushVert(-w2, h * 0.72, cfg.lean * 0.58, 0, 0.72);
    pushVert(w2, h * 0.72, cfg.lean * 0.58, 1, 0.72);
    // Row 3 (tapered tip)
    pushVert(0, h, cfg.lean, 0.5, 1.0);

    const o = vertOffset;
    indices.push(o + 0, o + 1, o + 2, o + 1, o + 3, o + 2);
    indices.push(o + 2, o + 3, o + 4, o + 3, o + 5, o + 4);
    indices.push(o + 4, o + 5, o + 6);

    vertOffset += 7;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Tiny stylized wildflower stem + 4-petal blossom cap for meadows.
 */
function buildWildflowerGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Thin stem quad
  positions.push(-0.022, 0, 0, 0.022, 0, 0, -0.018, 0.44, 0.03, 0.018, 0.44, 0.03);
  uvs.push(0, 0, 1, 0, 0, 0.55, 1, 0.55);
  indices.push(0, 1, 2, 1, 3, 2);

  // Delicate low-profile meadow blossom crown (5 triangles fan)
  const cx = 0;
  const cy = 0.46;
  const cz = 0.03;
  const centerIdx = 4;
  positions.push(cx, cy + 0.02, cz);
  uvs.push(0.5, 1.0);

  const petals = 5;
  const r = 0.095;
  for (let i = 0; i < petals; i++) {
    const a = (i / petals) * Math.PI * 2;
    positions.push(cx + Math.cos(a) * r, cy + (i % 2 === 0 ? 0.01 : -0.015), cz + Math.sin(a) * r);
    uvs.push(0.5, 0.92);
  }
  for (let i = 0; i < petals; i++) {
    const next = (i + 1) % petals;
    indices.push(centerIdx, centerIdx + 1 + i, centerIdx + 1 + next);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

export class GrassSystem {
  readonly group = new THREE.Group();
  private readonly scene: THREE.Scene;
  private readonly grassMesh: THREE.InstancedMesh;
  private readonly flowerMesh: THREE.InstancedMesh;
  private readonly grassMat: THREE.ShaderMaterial;
  private readonly flowerMat: THREE.ShaderMaterial;
  private readonly uPlayerPos = { value: new THREE.Vector3(0, 0, 0) };

  constructor(
    scene: THREE.Scene,
    lighting: BotWLightingUniforms,
    obstacles: readonly WorldObstacle[],
  ) {
    this.scene = scene;
    this.group.name = 'GrassSystem';

    // 1. Grass Material & InstancedMesh
    this.grassMat = new THREE.ShaderMaterial({
      vertexShader: GRASS_VERT,
      fragmentShader: GRASS_FRAG,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: lighting.uTime,
        uWindDir: lighting.uWindDir,
        uPlayerPos: this.uPlayerPos,
        uPushRadius: { value: 2.9 },
        uSunColor: lighting.uSunColor,
        uShadowColor: lighting.uShadowColor,
        uRimColor: lighting.uRimColor,
        uFogColor: lighting.uFogColor,
        uFogNear: lighting.uFogNear,
        uFogFar: lighting.uFogFar,
        uBloodMoon: lighting.uBloodMoon,
      },
    });

    const grassGeo = buildStylizedGrassTuftGeometry();
    const bladeMeta = new Float32Array(GRASS_BLADE_COUNT * 3);
    this.grassMesh = new THREE.InstancedMesh(grassGeo, this.grassMat, GRASS_BLADE_COUNT);
    this.grassMesh.frustumCulled = false;

    // 2. Wildflower Material & InstancedMesh
    this.flowerMat = new THREE.ShaderMaterial({
      vertexShader: FLOWER_VERT,
      fragmentShader: FLOWER_FRAG,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: lighting.uTime,
        uWindDir: lighting.uWindDir,
        uPlayerPos: this.uPlayerPos,
        uPushRadius: { value: 2.5 },
        uSunColor: lighting.uSunColor,
        uFogColor: lighting.uFogColor,
        uFogNear: lighting.uFogNear,
        uFogFar: lighting.uFogFar,
        uBloodMoon: lighting.uBloodMoon,
      },
    });

    const flowerGeo = buildWildflowerGeometry();
    const flowerColors = new Float32Array(WILDFLOWER_COUNT * 3);
    const flowerPhases = new Float32Array(WILDFLOWER_COUNT);
    this.flowerMesh = new THREE.InstancedMesh(flowerGeo, this.flowerMat, WILDFLOWER_COUNT);
    this.flowerMesh.frustumCulled = false;

    this.populateInstances(bladeMeta, flowerColors, flowerPhases, obstacles);

    grassGeo.setAttribute('aBladeMeta', new THREE.InstancedBufferAttribute(bladeMeta, 3));
    flowerGeo.setAttribute('aFlowerColor', new THREE.InstancedBufferAttribute(flowerColors, 3));
    flowerGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(flowerPhases, 1));

    this.grassMesh.instanceMatrix.needsUpdate = true;
    this.flowerMesh.instanceMatrix.needsUpdate = true;

    this.group.add(this.grassMesh);
    this.group.add(this.flowerMesh);
    this.scene.add(this.group);
  }

  private isNearObstacle(x: number, z: number, obstacles: readonly WorldObstacle[]): boolean {
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      const dx = x - o.x;
      const dz = z - o.z;
      const rr = o.radius + 0.35;
      if (dx * dx + dz * dz < rr * rr) return true;
    }
    return false;
  }

  private populateInstances(
    bladeMeta: Float32Array,
    flowerColors: Float32Array,
    flowerPhases: Float32Array,
    obstacles: readonly WorldObstacle[],
  ): void {
    const dummy = new THREE.Object3D();
    const maxRadius = PLAYABLE_RADIUS + 14;

    // Deterministic LCG for consistent lush meadow composition
    let seed = 918273;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    let placed = 0;
    let attempts = 0;
    const maxAttempts = GRASS_BLADE_COUNT * 4;

    while (placed < GRASS_BLADE_COUNT && attempts < maxAttempts) {
      attempts++;

      // Concentrate 10,000 lush tufts inside central/mid playable ring so both showcase & combat feel rich
      const isHeroRing = placed < 10000;
      const r = isHeroRing
        ? SHRINE_PLAZA_RADIUS + 0.15 + Math.pow(rand(), 0.78) * 34
        : SHRINE_PLAZA_RADIUS + 0.3 + Math.sqrt(rand()) * (maxRadius - SHRINE_PLAZA_RADIUS);
      const angle = rand() * Math.PI * 2;
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;

      // Avoid stone shrine plaza interior & main dirt road center
      if (sampleDirtPathMask(x, z) > 0.48) continue;
      if (this.isNearObstacle(x, z, obstacles)) continue;

      // Organic meadow patchiness via value noise
      const patch = valueNoise2D(x * 0.08 + 11.2, z * 0.08 - 4.7);
      if (patch < 0.16 && rand() > 0.35) continue;

      const y = sampleGroundHeight(x, z);
      const heightScale = (0.48 + rand() * 0.52) * (0.78 + patch * 0.36);
      const widthScale = 0.85 + rand() * 0.50;

      dummy.position.set(x, y - 0.03, z);
      dummy.rotation.set((rand() - 0.5) * 0.14, rand() * Math.PI * 2, (rand() - 0.5) * 0.14);
      dummy.scale.set(widthScale, heightScale, widthScale);
      dummy.updateMatrix();
      this.grassMesh.setMatrixAt(placed, dummy.matrix);

      const huePatch = valueNoise2D(x * 0.05 - 3.1, z * 0.05 + 7.4);
      bladeMeta[placed * 3 + 0] = THREE.MathUtils.clamp(huePatch * 0.8 + rand() * 0.2, 0, 1);
      bladeMeta[placed * 3 + 1] = rand() * Math.PI * 2;
      bladeMeta[placed * 3 + 2] = 0.72 + rand() * 0.55;

      placed++;
    }
    this.grassMesh.count = placed;

    // Soft, muted meadow wildflowers (no cyan/coral dots that compete with XP gems or enemies)
    const palette = [
      new THREE.Color('#b8b08a'), // Soft meadow cream
      new THREE.Color('#b5a468'), // Muted dry-gold buttercup
      new THREE.Color('#a89d72'), // Warm pale oat
      new THREE.Color('#9ea36c'), // Soft sage-olive bud
      new THREE.Color('#b89c78'), // Warm muted chamomile
    ];

    let fPlaced = 0;
    let fAttempts = 0;
    while (fPlaced < WILDFLOWER_COUNT && fAttempts < WILDFLOWER_COUNT * 6) {
      fAttempts++;
      const r = SHRINE_PLAZA_RADIUS + 0.8 + Math.sqrt(rand()) * (PLAYABLE_RADIUS - SHRINE_PLAZA_RADIUS);
      const a = rand() * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;

      if (sampleDirtPathMask(x, z) > 0.35) continue;
      if (this.isNearObstacle(x, z, obstacles)) continue;

      // Cluster wildflowers into charming meadow bouquets
      const cluster = valueNoise2D(x * 0.11 + 2.5, z * 0.11 + 8.1);
      if (cluster < 0.42 && rand() > 0.2) continue;

      const y = sampleGroundHeight(x, z);
      const scale = 0.72 + rand() * 0.65;
      dummy.position.set(x, y - 0.02, z);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      this.flowerMesh.setMatrixAt(fPlaced, dummy.matrix);

      const pIdx = Math.floor(hash2D(Math.floor(x * 0.25), Math.floor(z * 0.25)) * palette.length) % palette.length;
      const c = palette[pIdx];
      flowerColors[fPlaced * 3 + 0] = c.r;
      flowerColors[fPlaced * 3 + 1] = c.g;
      flowerColors[fPlaced * 3 + 2] = c.b;
      flowerPhases[fPlaced] = rand() * Math.PI * 2;

      fPlaced++;
    }
    this.flowerMesh.count = fPlaced;
  }

  update(playerPos: THREE.Vector3): void {
    this.uPlayerPos.value.copy(playerPos);
  }

  dispose(): void {
    this.grassMesh.geometry.dispose();
    this.grassMat.dispose();
    this.flowerMesh.geometry.dispose();
    this.flowerMat.dispose();
    this.scene.remove(this.group);
  }
}
