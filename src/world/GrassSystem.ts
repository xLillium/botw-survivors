import * as THREE from 'three';
import type { WorldObstacle } from '../types';
import {
  PLAYABLE_RADIUS,
  SHRINE_PLAZA_RADIUS,
  hash2D,
  sampleDirtPathMask,
  sampleGroundHeight,
  sampleMeadowTone,
  valueNoise2D,
} from './TerrainMath';
import {
  BOTW_CLOUD_SHADOW_GLSL,
  BOTW_FLASH_LIGHTS_GLSL,
  BOTW_NOISE_GLSL,
  BOTW_SPRING_WIND_GLSL,
  type BotWLightingUniforms,
} from './ToonShaders';

const GRASS_BLADE_COUNT = 26000;
const WILDFLOWER_COUNT = 640;

const GRASS_VERT = /* glsl */ `
  ${BOTW_SPRING_WIND_GLSL}

  attribute vec3 aBladeMeta;   // x = hueTint, y = phaseOffset, z = bendStiffness
  attribute vec3 aGroundColor; // underlying linear terrain meadow tint for seamless root blending

  uniform float uTime;
  uniform vec2 uWindDir;
  uniform vec3 uPlayerPos;
  uniform float uPushRadius;

  varying float vHeightT;
  varying float vWindCrest;
  varying float vHueTint;
  varying vec3 vGroundColor;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vHeightT = uv.y;
    vHueTint = aBladeMeta.x;
    vGroundColor = aGroundColor;

    vec3 instOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
    vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);

    // Quadratic bend weight so root stays firmly planted while tip arcs gracefully
    float bendW = vHeightT * vHeightT;
    // Derivative of bendW along blade height for analytical Jacobian normal tilt (common/wind.glsl)
    float dBend = 2.0 * vHeightT;

    // 4-harmonic damped-spring travelling wind gusts across Hyrule meadow
    vec2 windSample = evalBotwSpringWind(instOrigin.xz, uWindDir, uTime, aBladeMeta.y * 0.15915494);
    float gustLoad = windSample.y;
    float flutter = sin(uTime * 5.2 + aBladeMeta.y * 6.28318) * (0.045 + 0.14 * gustLoad);
    float totalWind = (windSample.x + flutter) * aBladeMeta.z;

    vWindCrest = clamp(gustLoad * 0.82 + windSample.x * 0.25, 0.0, 1.0);

    // Bend along wind direction and dip slightly as blade leans over
    vec2 windAmp = uWindDir * totalWind * 0.56;
    vec2 dispXZ = windAmp * bendW;
    vec2 shearXZ = windAmp * dBend;

    // Interactive player displacement — blades gracefully part around hero!
    vec2 toBlade = instOrigin.xz - uPlayerPos.xz;
    float distSq = dot(toBlade, toBlade);
    float maxR = uPushRadius;
    if (distSq < maxR * maxR) {
      float dist = sqrt(distSq) + 0.0001;
      float pushT = 1.0 - smoothstep(0.2, maxR, dist);
      float pushStrength = pushT * pushT;
      vec2 pushVec = (toBlade / dist) * (pushStrength * 0.92);
      dispXZ += pushVec * bendW;
      shearXZ += pushVec * dBend;
      worldPos.y -= pushStrength * 0.42 * bendW;
    }

    worldPos.x += dispXZ.x;
    worldPos.z += dispXZ.y;
    worldPos.y -= length(dispXZ) * 0.24;

    // Analytical Jacobian normal deformation (windDeformNormal from common/wind.glsl)
    // Correct for non-uniform instance scale via inverse squared column lengths
    mat3 instMat = mat3(instanceMatrix);
    vec3 c0 = instMat[0];
    vec3 c1 = instMat[1];
    vec3 c2 = instMat[2];
    vec3 invSq = 1.0 / max(vec3(dot(c0, c0), dot(c1, c1), dot(c2, c2)), vec3(1e-6));
    vec3 wn = normalize(mat3(modelMatrix) * (instMat * (normal * invSq)));
    wn.y -= dot(wn.xz, shearXZ * 0.62);
    // Bias grass normal softly skyward so top-down meadows stay velvety & painterly
    wn = normalize(mix(wn, vec3(0.0, 1.0, 0.0), 0.28));

    vWorldNormal = wn;
    vWorldPos = worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const GRASS_FRAG = /* glsl */ `
  ${BOTW_NOISE_GLSL}
  ${BOTW_CLOUD_SHADOW_GLSL}
  ${BOTW_FLASH_LIGHTS_GLSL}

  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uShadowColor;
  uniform vec3 uRimColor;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform vec2 uWindScroll;
  uniform float uBloodMoon;

  varying float vHeightT;
  varying float vWindCrest;
  varying float vHueTint;
  varying vec3 vGroundColor;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec3 N = normalize(vWorldNormal + vec3(0.0, 0.00001, 0.0));
    if (!gl_FrontFacing) {
      N = normalize(vec3(-N.x * 0.5, abs(N.y) + 0.35, -N.z * 0.5));
    }
    vec3 L = normalize(uSunDir + vec3(0.0, 0.00001, 0.0));
    vec3 toCam = cameraPosition - vWorldPos;
    float dist = length(toCam);
    vec3 V = toCam / max(dist, 0.0001);

    // Seamless root-to-terrain blending: blade root starts at exact underlying meadow color
    // with gentle turf-base AO, rising into lush BotW yellow-green & golden-chartreuse tips
    vec3 rootCol = vGroundColor * 0.90;
    vec3 midCol = mix(vec3(0.175, 0.232, 0.044), vec3(0.242, 0.292, 0.056), vHueTint);
    vec3 tipCol = mix(vec3(0.325, 0.382, 0.070), vec3(0.425, 0.458, 0.086), vHueTint);

    vec3 albedo = mix(rootCol, midCol, smoothstep(0.0, 0.44, vHeightT));
    albedo = mix(albedo, tipCol, smoothstep(0.42, 1.0, vHeightT));

    // Shared drifting cumulus cloud shadows (identical to Terrain so grass & ground match!)
    float cloudSun = sampleBotwCloudSun(vWorldPos.xz, uWindScroll);

    // Directional BotW sun shading with soft painterly wrap
    float NdotL = dot(N, L);
    float litStep = smoothstep(-0.22, 0.38, NdotL);
    float sunVis = litStep * mix(0.46, 1.0, cloudSun);

    vec3 shadowFloor = mix(vec3(0.14, 0.19, 0.28), vec3(0.026, 0.013, 0.025), uBloodMoon);
    vec3 shadowTone = albedo * mix(vec3(0.50, 0.59, 0.72), max(uShadowColor * 1.24, shadowFloor), 0.64);
    float waveHighlight = smoothstep(0.28, 0.92, vWindCrest) * smoothstep(0.26, 1.0, vHeightT);
    vec3 litTone = albedo * mix(vec3(1.0), uSunColor, 0.46) * (0.94 + 0.14 * cloudSun + waveHighlight * 0.16);

    vec3 col = mix(shadowTone, litTone, sunVis);

    // Gentle root contact occlusion (subtle so roots melt smoothly into ground, never spiky dark triangles)
    float rootAo = mix(0.84, 1.0, smoothstep(0.0, 0.30, vHeightT));
    col *= rootAo;

    // Chlorophyll Beer-Lambert backlit SSS (adapted from leaves/lib/10_grass_blade.glsl L454-462)
    vec3 sigma = vec3(15.0, 6.5, 42.0);
    float bladeThick = mix(0.088, 0.020, vHeightT);
    float pathLen = bladeThick / max(abs(dot(N, L)), 0.36);
    vec3 chloroTrans = exp(-sigma * pathLen);
    float backBase = max(dot(V, -L), 0.0);
    float backWrap = max(dot(-N, L), 0.0) * 0.65 + 0.35 * (backBase * backBase * backBase);
    float sssAmt = (0.36 * backWrap + 0.24 * waveHighlight) * cloudSun * (1.0 - uBloodMoon * 0.88);
    col += albedo * chloroTrans * uSunColor * sssAmt;

    // Soft catchlight at grass tips along rolling wind crests
    col += uRimColor * pow(max(0.0001, vHeightT), 2.6) * (0.018 + 0.042 * waveHighlight) * cloudSun * (1.0 - uBloodMoon * 0.7);

    // Blood Moon: dark charcoal-plum roots seamlessly rooted in terrain -> deep crimson-burgundy tips
    if (uBloodMoon > 0.001) {
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      vec3 bmRoot = vec3(0.024, 0.012, 0.024);
      vec3 bmTip = vec3(0.18, 0.032, 0.052) * (0.72 + 0.44 * vWindCrest) * mix(0.65, 1.15, cloudSun)
                 + vec3(lum) * vec3(0.24, 0.045, 0.065);
      vec3 bmCol = mix(bmRoot, bmTip, smoothstep(0.06, 0.92, vHeightT));
      col = mix(col, bmCol, uBloodMoon * 0.94);
    }

    // Clamp base grass strictly sub-bloom (<= 0.92), then apply dynamic combat flash lights
    col = clamp(col, vec3(0.0), vec3(0.92));
    vec3 flashGlow = evalBotwFlashLights(vWorldPos, N);
    col = min(col + albedo * flashGlow * 1.2 + flashGlow * 0.20, vec3(0.98));

    // Sky-coupled aerial-perspective fog
    float sunHazeBase = max(dot(-V, L), 0.0);
    float sunHaze = (sunHazeBase * sunHazeBase * sunHazeBase) * (1.0 - uBloodMoon);
    vec3 fogTint = mix(uFogColor, mix(uFogColor, uSunColor, 0.35), sunHaze * 0.42);
    float fogFactor = smoothstep(uFogNear, uFogFar, dist);
    col = mix(col, min(fogTint, vec3(0.90)), fogFactor * 0.94);

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const FLOWER_VERT = /* glsl */ `
  ${BOTW_SPRING_WIND_GLSL}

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
    vec2 windSample = evalBotwSpringWind(instOrigin.xz, uWindDir, uTime, aPhase * 0.15915494);
    float flutter = sin(uTime * 5.0 + aPhase * 6.283) * 0.06;
    vec2 dispXZ = uWindDir * (windSample.x + flutter) * 0.42 * bendW;
    worldPos.x += dispXZ.x;
    worldPos.z += dispXZ.y;
    worldPos.y -= length(dispXZ) * 0.20;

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
  ${BOTW_NOISE_GLSL}
  ${BOTW_CLOUD_SHADOW_GLSL}
  ${BOTW_FLASH_LIGHTS_GLSL}

  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uShadowColor;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform vec2 uWindScroll;
  uniform float uBloodMoon;

  varying vec3 vColor;
  varying float vTip;
  varying vec3 vWorldPos;

  void main() {
    float cloudSun = sampleBotwCloudSun(vWorldPos.xz, uWindScroll);
    vec3 stemCol = vec3(0.16, 0.185, 0.044);
    vec3 petalCol = vColor * mix(vec3(1.0), uSunColor, 0.32) * 0.84;
    vec3 col = mix(stemCol, petalCol, smoothstep(0.45, 0.72, vTip));
    col = mix(col * mix(vec3(0.58), uShadowColor * 1.18, 0.55), col, mix(0.55, 1.0, cloudSun));

    if (uBloodMoon > 0.001) {
      col = mix(col, col * vec3(0.72, 0.26, 0.32), uBloodMoon * 0.78);
    }

    col = clamp(col, vec3(0.0), vec3(0.92));
    vec3 flashGlow = evalBotwFlashLights(vWorldPos, vec3(0.0, 1.0, 0.0));
    col = min(col + col * flashGlow + flashGlow * 0.18, vec3(0.98));

    vec3 toCam = cameraPosition - vWorldPos;
    float dist = length(toCam);
    vec3 V = toCam / max(dist, 0.0001);
    vec3 L = normalize(uSunDir + vec3(0.0, 0.00001, 0.0));
    float sunHazeBase = max(dot(-V, L), 0.0);
    float sunHaze = (sunHazeBase * sunHazeBase * sunHazeBase) * (1.0 - uBloodMoon);
    vec3 fogTint = mix(uFogColor, mix(uFogColor, uSunColor, 0.35), sunHaze * 0.42);
    float fogFactor = smoothstep(uFogNear, uFogFar, dist);
    col = mix(col, min(fogTint, vec3(0.90)), fogFactor * 0.94);

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Builds a gracefully tapered 3-segment curved grass tuft geometry (3 fanned blades
 * per instance with curved V-fold normals for directional sunlit & backlit volume!).
 */
function buildStylizedGrassTuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Three fuller, gracefully fanned painterly blades per tuft -> 26,000 instances = 78,000 blades in 1 draw call
  const bladeConfigs = [
    { rotY: 0.0, lean: 0.16, width: 0.172, height: 1.04, offsetX: -0.055, offsetZ: 0.0 },
    { rotY: 2.08, lean: 0.20, width: 0.160, height: 0.92, offsetX: 0.055, offsetZ: 0.032 },
    { rotY: 4.18, lean: 0.15, width: 0.150, height: 0.78, offsetX: 0.0, offsetZ: -0.052 },
  ];

  let vertOffset = 0;

  for (const cfg of bladeConfigs) {
    const c = Math.cos(cfg.rotY);
    const s = Math.sin(cfg.rotY);

    const pushVert = (
      lx: number,
      ly: number,
      lz: number,
      u: number,
      v: number,
      nxLocal: number,
      nyLocal: number,
      nzLocal: number,
    ) => {
      const rx = lx * c - lz * s + cfg.offsetX;
      const rz = lx * s + lz * c + cfg.offsetZ;
      positions.push(rx, ly, rz);
      uvs.push(u, v);

      const nLen = Math.hypot(nxLocal, nyLocal, nzLocal) || 1;
      const unx = nxLocal / nLen;
      const uny = nyLocal / nLen;
      const unz = nzLocal / nLen;
      normals.push(unx * c - unz * s, uny, unx * s + unz * c);
    };

    const w0 = cfg.width * 0.5;
    const w1 = cfg.width * 0.39;
    const w2 = cfg.width * 0.20;
    const h = cfg.height;

    // Row 0 (root — vertical/skyward normal to match terrain seamlessly)
    pushVert(-w0, 0, 0, 0, 0, -0.22, 0.92, 0.30);
    pushVert(w0, 0, 0, 1, 0, 0.22, 0.92, 0.30);
    // Row 1 (lower-mid — slight V-fold across width)
    pushVert(-w1, h * 0.36, cfg.lean * 0.18, 0, 0.36, -0.32, 0.78, 0.52);
    pushVert(w1, h * 0.36, cfg.lean * 0.18, 1, 0.36, 0.32, 0.78, 0.52);
    // Row 2 (upper-mid)
    pushVert(-w2, h * 0.72, cfg.lean * 0.58, 0, 0.72, -0.28, 0.62, 0.72);
    pushVert(w2, h * 0.72, cfg.lean * 0.58, 1, 0.72, 0.28, 0.62, 0.72);
    // Row 3 (tapered tip)
    pushVert(0, h, cfg.lean, 0.5, 1.0, 0.0, 0.52, 0.85);

    const o = vertOffset;
    indices.push(o + 0, o + 1, o + 2, o + 1, o + 3, o + 2);
    indices.push(o + 2, o + 3, o + 4, o + 3, o + 5, o + 4);
    indices.push(o + 4, o + 5, o + 6);

    vertOffset += 7;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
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
  private fullGrassCount = 0;
  private fullFlowerCount = 0;

  constructor(
    scene: THREE.Scene,
    lighting: BotWLightingUniforms,
    obstacles: readonly WorldObstacle[],
  ) {
    this.scene = scene;
    this.group.name = 'GrassSystem';
    this.group.userData.skipDepthPrepass = true;

    // 1. Grass Material & InstancedMesh
    this.grassMat = new THREE.ShaderMaterial({
      vertexShader: GRASS_VERT,
      fragmentShader: GRASS_FRAG,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: lighting.uTime,
        uWindDir: lighting.uWindDir,
        uWindScroll: lighting.uWindScroll,
        uPlayerPos: this.uPlayerPos,
        uPushRadius: { value: 2.9 },
        uSunDir: lighting.uSunDir,
        uSunColor: lighting.uSunColor,
        uShadowColor: lighting.uShadowColor,
        uRimColor: lighting.uRimColor,
        uFogColor: lighting.uFogColor,
        uFogNear: lighting.uFogNear,
        uFogFar: lighting.uFogFar,
        uBloodMoon: lighting.uBloodMoon,
        uFlashLightPos: lighting.uFlashLightPos,
        uFlashLightCol: lighting.uFlashLightCol,
      },
    });

    const grassGeo = buildStylizedGrassTuftGeometry();
    const bladeMeta = new Float32Array(GRASS_BLADE_COUNT * 3);
    const groundColors = new Float32Array(GRASS_BLADE_COUNT * 3);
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
        uWindScroll: lighting.uWindScroll,
        uPlayerPos: this.uPlayerPos,
        uPushRadius: { value: 2.5 },
        uSunDir: lighting.uSunDir,
        uSunColor: lighting.uSunColor,
        uShadowColor: lighting.uShadowColor,
        uFogColor: lighting.uFogColor,
        uFogNear: lighting.uFogNear,
        uFogFar: lighting.uFogFar,
        uBloodMoon: lighting.uBloodMoon,
        uFlashLightPos: lighting.uFlashLightPos,
        uFlashLightCol: lighting.uFlashLightCol,
      },
    });

    const flowerGeo = buildWildflowerGeometry();
    const flowerColors = new Float32Array(WILDFLOWER_COUNT * 3);
    const flowerPhases = new Float32Array(WILDFLOWER_COUNT);
    this.flowerMesh = new THREE.InstancedMesh(flowerGeo, this.flowerMat, WILDFLOWER_COUNT);
    this.flowerMesh.frustumCulled = false;

    this.populateInstances(bladeMeta, groundColors, flowerColors, flowerPhases, obstacles);

    grassGeo.setAttribute('aBladeMeta', new THREE.InstancedBufferAttribute(bladeMeta, 3));
    grassGeo.setAttribute('aGroundColor', new THREE.InstancedBufferAttribute(groundColors, 3));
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
    groundColors: Float32Array,
    flowerColors: Float32Array,
    flowerPhases: Float32Array,
    obstacles: readonly WorldObstacle[],
  ): void {
    const dummy = new THREE.Object3D();
    const maxRadius = PLAYABLE_RADIUS + 14;

    // Linear meadow colors calibrated to match TERRAIN_FRAG painterly grass for invisible root seam
    const deepMeadow = new THREE.Color(0.102, 0.146, 0.034);
    const midMeadow = new THREE.Color(0.205, 0.258, 0.054);
    const sunlitMeadow = new THREE.Color(0.308, 0.348, 0.074);
    const highlandSage = new THREE.Color('#5a6d43');
    const pathEdgeTint = new THREE.Color(0.24, 0.18, 0.07);
    const tmpGround = new THREE.Color();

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

      // Avoid stone shrine plaza interior & main dirt road center; feather height along path edges
      const pathMask = sampleDirtPathMask(x, z);
      if (pathMask > 0.44) continue;
      if (this.isNearObstacle(x, z, obstacles)) continue;

      // Organic meadow patchiness via value noise
      const patch = valueNoise2D(x * 0.08 + 11.2, z * 0.08 - 4.7);
      if (patch < 0.16 && rand() > 0.35) continue;

      const y = sampleGroundHeight(x, z);
      const pathEdgeTaper = 1.0 - THREE.MathUtils.smoothstep(pathMask, 0.20, 0.44) * 0.45;
      const heightScale = (0.48 + rand() * 0.52) * (0.78 + patch * 0.36) * pathEdgeTaper;
      const widthScale = 0.85 + rand() * 0.50;

      dummy.position.set(x, y - 0.035, z);
      dummy.rotation.set((rand() - 0.5) * 0.14, rand() * Math.PI * 2, (rand() - 0.5) * 0.14);
      dummy.scale.set(widthScale, heightScale, widthScale);
      dummy.updateMatrix();
      this.grassMesh.setMatrixAt(placed, dummy.matrix);

      // Compute exact underlying terrain color so roots blend organically into the meadow
      const meadowTone = sampleMeadowTone(x, z, y);
      if (meadowTone < 0.5) {
        tmpGround.copy(deepMeadow).lerp(midMeadow, meadowTone * 2.0);
      } else {
        tmpGround.copy(midMeadow).lerp(sunlitMeadow, (meadowTone - 0.5) * 2.0);
      }
      const outerT = THREE.MathUtils.smoothstep(r, PLAYABLE_RADIUS - 2, PLAYABLE_RADIUS + 34);
      if (outerT > 0) {
        tmpGround.lerp(highlandSage, outerT * 0.45);
      }
      if (pathMask > 0.15) {
        tmpGround.lerp(pathEdgeTint, THREE.MathUtils.smoothstep(pathMask, 0.15, 0.44) * 0.45);
      }

      groundColors[placed * 3 + 0] = tmpGround.r;
      groundColors[placed * 3 + 1] = tmpGround.g;
      groundColors[placed * 3 + 2] = tmpGround.b;

      const huePatch = valueNoise2D(x * 0.05 - 3.1, z * 0.05 + 7.4);
      bladeMeta[placed * 3 + 0] = THREE.MathUtils.clamp(huePatch * 0.72 + meadowTone * 0.18 + rand() * 0.1, 0, 1);
      bladeMeta[placed * 3 + 1] = rand() * Math.PI * 2;
      bladeMeta[placed * 3 + 2] = 0.72 + rand() * 0.55;

      placed++;
    }
    this.fullGrassCount = placed;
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
    this.fullFlowerCount = fPlaced;
    this.flowerMesh.count = fPlaced;
  }

  setLowQuality(enabled: boolean): void {
    this.grassMesh.count = enabled
      ? Math.max(1, Math.floor(this.fullGrassCount * 0.55))
      : this.fullGrassCount;
    this.flowerMesh.count = enabled
      ? Math.max(1, Math.floor(this.fullFlowerCount * 0.55))
      : this.fullFlowerCount;
  }

  update(playerPos: THREE.Vector3): void {
    this.uPlayerPos.value.copy(playerPos);
  }

  dispose(): void {
    this.grassMesh.dispose();
    this.grassMesh.geometry.dispose();
    this.grassMat.dispose();
    this.flowerMesh.dispose();
    this.flowerMesh.geometry.dispose();
    this.flowerMat.dispose();
    this.scene.remove(this.group);
  }
}
