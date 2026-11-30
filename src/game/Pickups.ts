import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng } from '../utils/rng';

export type PickupKind = 'xpGreen' | 'xpBlue' | 'xpRed' | 'xpGold' | 'apple' | 'magnet' | 'chest';

export interface PickupCallbacks {
  onXpCollected: (xp: number, rupees: number, worldPos: THREE.Vector3) => void;
  onHealCollected: (amount: number, worldPos: THREE.Vector3) => void;
  onMagnetCollected: (worldPos: THREE.Vector3) => void;
  onChestCollected: (worldPos: THREE.Vector3) => void;
  onPotBroken: (worldPos: THREE.Vector3) => void;
}

const MAX_XP_GEMS = 256;
const MAX_APPLES = 32;
const MAX_MAGNETS = 16;
const MAX_CHESTS = 6;
const TOTAL_PICKUP_SLOTS = MAX_XP_GEMS + MAX_APPLES + MAX_MAGNETS + MAX_CHESTS;

const MAX_PROPS = 24;
const MAX_SHARDS = 64;

const SPARKLE_POOL_SIZE = 16;
const SPARKLE_SUB_COUNT = 4;
const MAX_SPARKLE_SPRITES = SPARKLE_POOL_SIZE * (1 + SPARKLE_SUB_COUNT);

// Linear HDR sparkle bloom tints (luminance > 1.25 for crisp selective Bloom)
const COLOR_SPARKLE_GREEN = new THREE.Color(0.55, 2.25, 1.15);
const COLOR_SPARKLE_BLUE = new THREE.Color(0.42, 1.9, 2.45);
const COLOR_SPARKLE_RED = new THREE.Color(2.4, 0.55, 0.72);
const COLOR_SPARKLE_GOLD = new THREE.Color(2.45, 2.05, 0.58);
const COLOR_SPARKLE_APPLE = new THREE.Color(1.15, 2.35, 1.1);
const COLOR_SPARKLE_MAGNET = new THREE.Color(0.45, 2.2, 2.55);

// Linear HDR faceted rupee colors per XP tier (preserve vibrant BotW gem bloom!)
const HDR_XP_GREEN: readonly [number, number, number] = [0.14, 1.62, 0.44];
const HDR_XP_BLUE: readonly [number, number, number] = [0.16, 1.32, 2.08];
const HDR_XP_RED: readonly [number, number, number] = [2.85, 0.46, 0.56];
const HDR_XP_GOLD: readonly [number, number, number] = [2.25, 1.56, 0.2];

// Clay & wood shard linear colors
const COLOR_SHARD_CLAY = new THREE.Color(0xc97b50);
const COLOR_SHARD_WOOD = new THREE.Color(0x8a5c36);

// ============================================================================
// Shaders for Instanced HDR Pickups & Billboard Star-Glint Sparkles
// ============================================================================

const INSTANCED_HDR_GEM_VERT = /* glsl */ `
  attribute vec3 aInstColor;

  varying vec3 vNormal;
  varying vec3 vColor;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;

  void main() {
    vColor = aInstColor;
    vLocalPos = position;
    vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal + vec3(0.0, 1e-4, 0.0));
    vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const VCOLOR_HDR_PICKUP_VERT = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vColor;
  varying vec3 vWorldPos;

  void main() {
    vColor = color;
    vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal + vec3(0.0, 1e-4, 0.0));
    vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

// Bragg iridescent faceted crystal rupee shader (adapted from glsl-studies/materials/lib/10_opal.glsl L10-15)
const CRYSTAL_RUPEE_FRAG = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vColor;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;

  void main() {
    vec3 N = normalize(vNormal + vec3(0.0, 1e-4, 0.0));
    vec3 V = normalize(cameraPosition - vWorldPos + vec3(1e-5));
    vec3 L = normalize(vec3(0.54, 0.74, 0.40));
    vec3 hRaw = L + V;
    vec3 H = hRaw * inversesqrt(max(dot(hRaw, hRaw), 1e-6));

    float ndl = dot(N, L);
    float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
    float ndoth = clamp(dot(N, H), 0.0, 1.0);
    float fresnel = pow(max(1.0 - ndotv, 1e-4), 2.9);

    // Crisp 3-band cut-crystal facet shading
    float celMid = smoothstep(-0.18, 0.08, ndl);
    float celHigh = smoothstep(0.42, 0.68, ndl);
    float facetShade = mix(0.60, 1.08, celMid) + celHigh * 0.24;

    // Internal glowing crystal core & backlit transmission through facets
    float innerGlow = (0.28 + 0.34 * max(0.0, -ndl * 0.5 + 0.5)) * (1.0 - fresnel * 0.45);
    float heightSpark = smoothstep(-0.15, 0.38, vLocalPos.y) * 0.20;

    // View-dependent first-order Bragg diffraction iridescence (lambda = 2*n*d*cos(theta))
    float braggPhase = ndotv * 5.2 + ndoth * 4.6 + vLocalPos.y * 3.4;
    vec3 braggSpectrum = 0.5 + 0.5 * cos(braggPhase + vec3(0.0, 2.094, 4.188));
    float h2 = ndoth * ndoth;
    float h4 = h2 * h2;
    float h12 = h4 * h4 * h4;
    float braggMask = h12 * 0.68 + pow(max(1.0 - ndotv, 1e-4), 3.5) * 0.36;

    // Razor-sharp specular facet glint + Fresnel edge sparkle
    float specGlint = (h12 * h12 * h4) * 0.92;
    vec3 crystalBase = vColor * (facetShade + innerGlow * 0.42 + heightSpark);
    vec3 edgeSparkle = (vColor * 0.55 + vec3(0.95, 1.0, 1.05) * 0.65) * fresnel * 0.85;
    vec3 iridFlash = mix(vColor, braggSpectrum * 1.45 + vec3(0.35), 0.52) * braggMask * 0.72;
    vec3 specCol = (vec3(1.15, 1.15, 1.20) + vColor * 0.35) * specGlint;

    vec3 col = crystalBase + edgeSparkle + iridFlash + specCol;
    col = clamp(col, vec3(0.0), vec3(5.0));
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const HDR_PICKUP_FRAG = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vColor;
  varying vec3 vWorldPos;

  void main() {
    vec3 N = normalize(vNormal + vec3(0.0, 0.0001, 0.0));
    vec3 V = normalize(cameraPosition - vWorldPos + vec3(1e-5));
    vec3 L = normalize(vec3(0.54, 0.74, 0.40));
    float ndl = dot(N, L);
    float invNdotV = 1.0 - clamp(abs(dot(N, V)), 0.0, 1.0);
    float fresnel = invNdotV * invNdotV * invNdotV;
    // Crisp 2-step BotW cel facet shading + clean Fresnel rim preserving selective HDR bloom
    float cel = mix(0.70, 1.18, smoothstep(-0.08, 0.22, ndl));
    float topBase = max(N.y * 0.65 + ndl * 0.35, 0.0);
    float top2 = topBase * topBase;
    float topGlint = (top2 * top2 * top2) * 0.24;
    vec3 col = vColor * cel + (vec3(topGlint) + vec3(0.32) * fresnel) * min(vColor + vec3(0.2), vec3(1.5));
    col = clamp(col, vec3(0.0), vec3(5.0));
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const SPARKLE_BILLBOARD_VERT = /* glsl */ `
  attribute vec4 aInstPosScale;
  attribute vec4 aInstColorAlpha;
  attribute float aInstRot;

  varying vec2 vUv;
  varying vec4 vColorAlpha;

  void main() {
    vUv = uv;
    vColorAlpha = aInstColorAlpha;

    vec4 mvCenter = modelViewMatrix * vec4(aInstPosScale.xyz, 1.0);
    float c = cos(aInstRot);
    float s = sin(aInstRot);
    vec2 scaled = position.xy * aInstPosScale.w;
    mvCenter.xy += vec2(scaled.x * c - scaled.y * s, scaled.x * s + scaled.y * c);
    gl_Position = projectionMatrix * mvCenter;
  }
`;

const SPARKLE_BILLBOARD_FRAG = /* glsl */ `
  uniform sampler2D uMap;

  varying vec2 vUv;
  varying vec4 vColorAlpha;

  void main() {
    vec4 tex = texture2D(uMap, vUv);
    float alpha = clamp(tex.a * vColorAlpha.a, 0.0, 1.0);
    if (alpha <= 0.004) discard;
    vec3 col = clamp(tex.rgb * vColorAlpha.rgb, vec3(0.0), vec3(6.0));
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Crisp 4-point HDR radial star-glint DataTexture baked once for pickup sparkles.
 */
function createPickupSparkleTexture(): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size) * 2 - 1;
      const ny = ((y + 0.5) / size) * 2 - 1;
      const ax = Math.abs(nx);
      const ay = Math.abs(ny);
      const r = Math.hypot(nx, ny);

      // Sharp 4-point star flare + subtle diagonal glint + soft radial core
      const cross =
        Math.exp(-ax * 13.0) * Math.max(0, 1.0 - ay) +
        Math.exp(-ay * 13.0) * Math.max(0, 1.0 - ax);
      const diagA = Math.abs(nx - ny) * 0.7071;
      const diagB = Math.abs(nx + ny) * 0.7071;
      const diag =
        (Math.exp(-diagA * 16.0) * Math.max(0, 1.0 - diagB * 1.35) +
          Math.exp(-diagB * 16.0) * Math.max(0, 1.0 - diagA * 1.35)) *
        0.42;
      const core = Math.exp(-(r * r) / (2.0 * 0.16 * 0.16));
      const edgeFade = r >= 1.0 ? 0 : Math.max(0, Math.min(1, (1.0 - r) / 0.18));
      const intensity = Math.min(1, (cross * 0.85 + diag + core) * edgeFade);

      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(intensity * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Prepares a geometry piece with uniform vertex color (linear RGB) and optional transform
 * for clean non-indexed merging via BufferGeometryUtils.mergeGeometries.
 */
function buildColoredPart(
  geo: THREE.BufferGeometry,
  r: number,
  g: number,
  b: number,
  matrix?: THREE.Matrix4,
): THREE.BufferGeometry {
  const out = geo.index ? geo.toNonIndexed() : geo.clone();
  if (!out.attributes.normal) {
    out.computeVertexNormals();
  }
  if (matrix) {
    out.applyMatrix4(matrix);
  }
  for (const attr of Object.keys(out.attributes)) {
    if (attr !== 'position' && attr !== 'normal') {
      out.deleteAttribute(attr);
    }
  }
  const count = out.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3 + 0] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }
  out.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return out;
}

function mergeColoredParts(parts: THREE.BufferGeometry[], label: string): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  for (let i = 0; i < parts.length; i++) {
    parts[i].dispose();
  }
  if (!merged) {
    throw new Error(`PickupManager: mergeGeometries failed for ${label}`);
  }
  return merged;
}

interface PickupSlot {
  active: boolean;
  kind: PickupKind;
  value: number;
  rupees: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  magnetized: boolean;
  magnetTime: number;
  magnetOutX: number;
  magnetOutZ: number;
  age: number;
  phase: number;
  rotY: number;
  chestIdx: number; // >= 0 only for kind === 'chest'
}

interface DestructiblePropSlot {
  active: boolean;
  kind: 'pot' | 'barrel';
  pos: THREE.Vector3;
  radius: number;
}

interface ShardSlot {
  active: boolean;
  isClay: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rotX: number;
  rotY: number;
  rotVelX: number;
  rotVelY: number;
  life: number;
  maxLife: number;
}

interface SparkleSubDir {
  dirX: number;
  dirY: number;
  dirZ: number;
}

interface PickupSparkleSlot {
  active: boolean;
  originX: number;
  originY: number;
  originZ: number;
  colorR: number;
  colorG: number;
  colorB: number;
  age: number;
  maxAge: number;
  baseSpin: number;
  subs: SparkleSubDir[];
}

export class PickupManager {
  private readonly scene: THREE.Scene;
  private readonly group = new THREE.Group();
  private readonly getGroundHeight: (x: number, z: number) => number;

  // Pre-allocated pickup entity pool (zero per-frame allocations)
  private readonly pickupPool: PickupSlot[] = [];
  private readonly activePickups: PickupSlot[] = [];
  private readonly freePickups: PickupSlot[] = [];
  private activeXpCount = 0;
  private activeAppleCount = 0;
  private activeMagnetCount = 0;

  // Pre-allocated destructible pots & barrels
  private readonly propSlots: DestructiblePropSlot[] = [];
  private activePropCount = 0;
  private propsDirty = false;

  // Pre-allocated pottery/wood break shards
  private readonly shardSlots: ShardSlot[] = [];
  private shardCursor = 0;

  // Pre-allocated HDR sparkle bursts rendered via 1 billboard InstancedMesh
  private readonly sparkleSlots: PickupSparkleSlot[] = [];
  private sparkleCursor = 0;

  // Pre-allocated tiny pooled chest groups (only 1-3 exist at once)
  private readonly chestGroups: THREE.Group[] = [];
  private readonly chestUsed: boolean[] = [];

  private propSpawnTimer = 2.0;
  private globalMagnetTimer = 0;

  // InstancedMesh pools (total ~6 draw calls for hundreds of pickups, props, shards & sparkles!)
  private readonly xpMesh: THREE.InstancedMesh;
  private readonly xpColorArray: Float32Array;
  private readonly xpColorAttr: THREE.InstancedBufferAttribute;

  private readonly appleMesh: THREE.InstancedMesh;
  private readonly magnetMesh: THREE.InstancedMesh;
  private readonly potMesh: THREE.InstancedMesh;
  private readonly barrelMesh: THREE.InstancedMesh;
  private readonly shardMesh: THREE.InstancedMesh;

  private readonly sparkleMesh: THREE.InstancedMesh;
  private readonly sparklePosScaleArray: Float32Array;
  private readonly sparkleColorAlphaArray: Float32Array;
  private readonly sparkleRotArray: Float32Array;
  private readonly sparklePosScaleAttr: THREE.InstancedBufferAttribute;
  private readonly sparkleColorAlphaAttr: THREE.InstancedBufferAttribute;
  private readonly sparkleRotAttr: THREE.InstancedBufferAttribute;

  // Shared geometries, textures & materials tracked for clean dispose()
  private readonly rupeeGeo: THREE.BufferGeometry;
  private readonly appleMergedGeo: THREE.BufferGeometry;
  private readonly magnetMergedGeo: THREE.BufferGeometry;
  private readonly potMergedGeo: THREE.BufferGeometry;
  private readonly barrelMergedGeo: THREE.BufferGeometry;
  private readonly shardGeo: THREE.BufferGeometry;
  private readonly sparkleGeo: THREE.PlaneGeometry;
  private readonly chestBaseGeo: THREE.BoxGeometry;
  private readonly chestLidGeo: THREE.CylinderGeometry;
  private readonly chestTrimGeo: THREE.BoxGeometry;
  private readonly chestClaspGeo: THREE.BoxGeometry;
  private readonly beamGeo: THREE.CylinderGeometry;

  private readonly sparkleTexture: THREE.DataTexture;

  private readonly matXpInstanced: THREE.ShaderMaterial;
  private readonly matVColorHdrPickup: THREE.ShaderMaterial;
  private readonly matSparkleBillboard: THREE.ShaderMaterial;
  private readonly matPropVColor: THREE.MeshToonMaterial;
  private readonly matShardInstanced: THREE.MeshToonMaterial;
  private readonly matChestBody: THREE.MeshToonMaterial;
  private readonly matChestGold: THREE.MeshToonMaterial;
  private readonly matBeam: THREE.MeshBasicMaterial;

  // Reusable scratch objects (ZERO per-frame allocations!)
  private readonly dummy = new THREE.Object3D();
  private readonly callbackPos = new THREE.Vector3();

  constructor(scene: THREE.Scene, getGroundHeight: (x: number, z: number) => number) {
    this.scene = scene;
    this.getGroundHeight = getGroundHeight;
    this.group.name = 'PickupsAndProps';
    this.scene.add(this.group);

    // 1. Build geometries (merged per composite pickup/prop for 1 draw call per type!)
    this.rupeeGeo = new THREE.OctahedronGeometry(0.28, 0);
    this.rupeeGeo.scale(0.68, 1.38, 0.45);

    const tmpMat = new THREE.Matrix4();
    const tmpObj = new THREE.Object3D();

    // Apple: HDR red body + crisp green leaf merged into 1 vertex-colored geometry
    const appleBodyRaw = new THREE.SphereGeometry(0.32, 12, 10);
    appleBodyRaw.scale(1.05, 0.92, 1.05);
    const appleLeafRaw = new THREE.ConeGeometry(0.11, 0.24, 5);
    tmpObj.position.set(0.08, 0.34, 0);
    tmpObj.rotation.set(0, 0, -0.55);
    tmpObj.scale.set(1, 1, 1);
    tmpObj.updateMatrix();
    this.appleMergedGeo = mergeColoredParts(
      [
        buildColoredPart(appleBodyRaw, 2.55, 0.34, 0.38),
        buildColoredPart(appleLeafRaw, 0.14, 0.56, 0.18, tmpObj.matrix),
      ],
      'apple',
    );
    appleBodyRaw.dispose();
    appleLeafRaw.dispose();

    // Magnet: HDR cyan core + HDR gold tilted ring merged into 1 vertex-colored geometry
    const magnetCoreRaw = new THREE.OctahedronGeometry(0.36, 0);
    const magnetRingRaw = new THREE.TorusGeometry(0.52, 0.055, 8, 20);
    tmpObj.position.set(0, 0, 0);
    tmpObj.rotation.set(Math.PI * 0.35, 0, 0);
    tmpObj.scale.set(1, 1, 1);
    tmpObj.updateMatrix();
    this.magnetMergedGeo = mergeColoredParts(
      [
        buildColoredPart(magnetCoreRaw, 0.16, 1.78, 2.3),
        buildColoredPart(magnetRingRaw, 2.2, 1.5, 0.22, tmpObj.matrix),
      ],
      'magnet',
    );
    magnetCoreRaw.dispose();
    magnetRingRaw.dispose();

    // Sculpted terracotta Hyrule amphora pot + gold trim band merged into 1 vertex-colored geometry
    const potPts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.28, 0.02),
      new THREE.Vector2(0.46, 0.28),
      new THREE.Vector2(0.48, 0.56),
      new THREE.Vector2(0.34, 0.78),
      new THREE.Vector2(0.24, 0.92),
      new THREE.Vector2(0.33, 1.04),
      new THREE.Vector2(0.28, 1.06),
    ];
    const potRaw = new THREE.LatheGeometry(potPts, 14);
    const potBandRaw = new THREE.TorusGeometry(0.45, 0.045, 6, 14);
    const potCol = new THREE.Color(0xb96c45);
    const potTrimCol = new THREE.Color(0xc99a44);
    tmpObj.position.set(0, 0.58, 0);
    tmpObj.rotation.set(Math.PI * 0.5, 0, 0);
    tmpObj.scale.set(1, 1, 1);
    tmpObj.updateMatrix();
    this.potMergedGeo = mergeColoredParts(
      [
        buildColoredPart(potRaw, potCol.r, potCol.g, potCol.b),
        buildColoredPart(potBandRaw, potTrimCol.r, potTrimCol.g, potTrimCol.b, tmpObj.matrix),
      ],
      'pot',
    );
    potRaw.dispose();
    potBandRaw.dispose();

    // Wooden Hyrule barrel + dual iron/dark-wood hoops merged into 1 vertex-colored geometry
    const barrelRaw = new THREE.CylinderGeometry(0.42, 0.4, 1.02, 12);
    const hoopRaw = new THREE.TorusGeometry(0.42, 0.035, 6, 14);
    const barrelCol = new THREE.Color(0x7a5230);
    const hoopCol = new THREE.Color(0x5c3c24);
    tmpMat.makeTranslation(0, 0.51, 0);
    const barrelBodyPart = buildColoredPart(barrelRaw, barrelCol.r, barrelCol.g, barrelCol.b, tmpMat);
    tmpObj.position.set(0, 0.26, 0);
    tmpObj.rotation.set(Math.PI * 0.5, 0, 0);
    tmpObj.scale.set(1, 1, 1);
    tmpObj.updateMatrix();
    const hoop1Part = buildColoredPart(hoopRaw, hoopCol.r, hoopCol.g, hoopCol.b, tmpObj.matrix);
    tmpObj.position.set(0, 0.78, 0);
    tmpObj.updateMatrix();
    const hoop2Part = buildColoredPart(hoopRaw, hoopCol.r, hoopCol.g, hoopCol.b, tmpObj.matrix);
    this.barrelMergedGeo = mergeColoredParts([barrelBodyPart, hoop1Part, hoop2Part], 'barrel');
    barrelRaw.dispose();
    hoopRaw.dispose();

    this.shardGeo = new THREE.TetrahedronGeometry(0.16, 0);
    this.sparkleGeo = new THREE.PlaneGeometry(1, 1);

    // Shared Shrine Chest geometries (no runtime leaks!)
    this.chestBaseGeo = new THREE.BoxGeometry(1.15, 0.68, 0.78);
    this.chestLidGeo = new THREE.CylinderGeometry(0.39, 0.39, 1.15, 10, 1, false, 0, Math.PI);
    this.chestTrimGeo = new THREE.BoxGeometry(1.2, 0.14, 0.84);
    this.chestClaspGeo = new THREE.BoxGeometry(0.24, 0.28, 0.86);
    this.beamGeo = new THREE.CylinderGeometry(0.35, 0.65, 8.5, 12, 1, true);

    // 2. Materials
    this.matXpInstanced = new THREE.ShaderMaterial({
      vertexShader: INSTANCED_HDR_GEM_VERT,
      fragmentShader: CRYSTAL_RUPEE_FRAG,
      toneMapped: false,
    });

    this.matVColorHdrPickup = new THREE.ShaderMaterial({
      vertexShader: VCOLOR_HDR_PICKUP_VERT,
      fragmentShader: HDR_PICKUP_FRAG,
      vertexColors: true,
      toneMapped: false,
    });

    this.sparkleTexture = createPickupSparkleTexture();
    this.matSparkleBillboard = new THREE.ShaderMaterial({
      vertexShader: SPARKLE_BILLBOARD_VERT,
      fragmentShader: SPARKLE_BILLBOARD_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      uniforms: {
        uMap: { value: this.sparkleTexture },
      },
    });

    this.matPropVColor = new THREE.MeshToonMaterial({
      color: 0xffffff,
      vertexColors: true,
    });

    this.matShardInstanced = new THREE.MeshToonMaterial({
      color: 0xffffff,
    });

    this.matChestBody = new THREE.MeshToonMaterial({ color: 0x5c3c24 });
    this.matChestGold = new THREE.MeshToonMaterial({
      color: 0xffca4a,
      emissive: 0xffae24,
      emissiveIntensity: 1.65,
      toneMapped: false,
    });
    this.matBeam = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.75, 1.35, 0.55),
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
      blending: THREE.AdditiveBlending,
    });

    // 3. Pre-allocated InstancedMesh pools
    // 3a. XP Gems / Rupees (256 slots, 1 draw call for all 4 tiers via per-instance HDR color!)
    this.xpColorArray = new Float32Array(MAX_XP_GEMS * 3);
    this.xpColorAttr = new THREE.InstancedBufferAttribute(this.xpColorArray, 3);
    this.xpColorAttr.setUsage(THREE.DynamicDrawUsage);
    this.rupeeGeo.setAttribute('aInstColor', this.xpColorAttr);
    this.xpMesh = new THREE.InstancedMesh(this.rupeeGeo, this.matXpInstanced, MAX_XP_GEMS);
    this.xpMesh.name = 'InstancedXpGems';
    this.xpMesh.frustumCulled = false;
    this.xpMesh.count = 0;
    this.xpMesh.visible = false;
    this.xpMesh.userData.skipDepthPrepass = true;
    this.xpMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.xpMesh);

    // 3b. Apples / Hearts (32 slots, 1 draw call)
    this.appleMesh = new THREE.InstancedMesh(this.appleMergedGeo, this.matVColorHdrPickup, MAX_APPLES);
    this.appleMesh.name = 'InstancedApples';
    this.appleMesh.frustumCulled = false;
    this.appleMesh.count = 0;
    this.appleMesh.visible = false;
    this.appleMesh.userData.skipDepthPrepass = true;
    this.appleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.appleMesh);

    // 3c. Magnets (16 slots, 1 draw call)
    this.magnetMesh = new THREE.InstancedMesh(this.magnetMergedGeo, this.matVColorHdrPickup, MAX_MAGNETS);
    this.magnetMesh.name = 'InstancedMagnets';
    this.magnetMesh.frustumCulled = false;
    this.magnetMesh.count = 0;
    this.magnetMesh.visible = false;
    this.magnetMesh.userData.skipDepthPrepass = true;
    this.magnetMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.magnetMesh);

    // 3d. Destructible Pots & Barrels (24 slots each, 2 draw calls)
    this.potMesh = new THREE.InstancedMesh(this.potMergedGeo, this.matPropVColor, MAX_PROPS);
    this.potMesh.name = 'InstancedClayPots';
    this.potMesh.castShadow = true;
    this.potMesh.receiveShadow = true;
    this.potMesh.frustumCulled = false;
    this.potMesh.count = 0;
    this.potMesh.visible = false;
    this.potMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.potMesh);

    this.barrelMesh = new THREE.InstancedMesh(this.barrelMergedGeo, this.matPropVColor, MAX_PROPS);
    this.barrelMesh.name = 'InstancedWoodBarrels';
    this.barrelMesh.castShadow = true;
    this.barrelMesh.receiveShadow = true;
    this.barrelMesh.frustumCulled = false;
    this.barrelMesh.count = 0;
    this.barrelMesh.visible = false;
    this.barrelMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.barrelMesh);

    // 3e. Pottery/Wood Break Shards (64 slots, 1 draw call)
    this.shardMesh = new THREE.InstancedMesh(this.shardGeo, this.matShardInstanced, MAX_SHARDS);
    this.shardMesh.name = 'InstancedBreakShards';
    this.shardMesh.frustumCulled = false;
    this.shardMesh.count = 0;
    this.shardMesh.visible = false;
    this.shardMesh.userData.skipDepthPrepass = true;
    this.shardMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < MAX_SHARDS; i++) {
      this.shardMesh.setColorAt(i, COLOR_SHARD_CLAY);
    }
    if (this.shardMesh.instanceColor) {
      this.shardMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      this.shardMesh.instanceColor.needsUpdate = true;
    }
    this.group.add(this.shardMesh);

    // 3f. HDR Pickup Sparkle Billboards (80 sprites in 1 single InstancedMesh draw call!)
    this.sparklePosScaleArray = new Float32Array(MAX_SPARKLE_SPRITES * 4);
    this.sparkleColorAlphaArray = new Float32Array(MAX_SPARKLE_SPRITES * 4);
    this.sparkleRotArray = new Float32Array(MAX_SPARKLE_SPRITES);
    this.sparklePosScaleAttr = new THREE.InstancedBufferAttribute(this.sparklePosScaleArray, 4);
    this.sparkleColorAlphaAttr = new THREE.InstancedBufferAttribute(this.sparkleColorAlphaArray, 4);
    this.sparkleRotAttr = new THREE.InstancedBufferAttribute(this.sparkleRotArray, 1);
    this.sparklePosScaleAttr.setUsage(THREE.DynamicDrawUsage);
    this.sparkleColorAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    this.sparkleRotAttr.setUsage(THREE.DynamicDrawUsage);
    this.sparkleGeo.setAttribute('aInstPosScale', this.sparklePosScaleAttr);
    this.sparkleGeo.setAttribute('aInstColorAlpha', this.sparkleColorAlphaAttr);
    this.sparkleGeo.setAttribute('aInstRot', this.sparkleRotAttr);

    this.sparkleMesh = new THREE.InstancedMesh(
      this.sparkleGeo,
      this.matSparkleBillboard,
      MAX_SPARKLE_SPRITES,
    );
    this.sparkleMesh.name = 'InstancedPickupSparkles';
    this.sparkleMesh.frustumCulled = false;
    this.sparkleMesh.renderOrder = 6;
    this.sparkleMesh.count = 0;
    this.sparkleMesh.visible = false;
    this.group.add(this.sparkleMesh);

    // 3g. Pre-allocate 6 reusable Shrine Chest groups (tiny pool, 0 draw calls when hidden)
    for (let i = 0; i < MAX_CHESTS; i++) {
      const g = new THREE.Group();
      const base = new THREE.Mesh(this.chestBaseGeo, this.matChestBody);
      base.position.y = 0.34;
      base.castShadow = true;
      const lid = new THREE.Mesh(this.chestLidGeo, this.matChestBody);
      lid.rotation.z = Math.PI * 0.5;
      lid.position.y = 0.68;
      const trim = new THREE.Mesh(this.chestTrimGeo, this.matChestGold);
      trim.position.y = 0.66;
      const clasp = new THREE.Mesh(this.chestClaspGeo, this.matChestGold);
      clasp.position.y = 0.58;
      const beam = new THREE.Mesh(this.beamGeo, this.matBeam);
      beam.position.y = 4.4;
      g.add(base, lid, trim, clasp, beam);
      g.visible = false;
      this.group.add(g);
      this.chestGroups.push(g);
      this.chestUsed.push(false);
    }

    // 4. Pre-allocate entity / prop / shard / sparkle data slots
    for (let i = 0; i < TOTAL_PICKUP_SLOTS; i++) {
      const slot: PickupSlot = {
        active: false,
        kind: 'xpGreen',
        value: 0,
        rupees: 0,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        magnetized: false,
        magnetTime: 0,
        magnetOutX: 0,
        magnetOutZ: 0,
        age: 0,
        phase: 0,
        rotY: 0,
        chestIdx: -1,
      };
      this.pickupPool.push(slot);
      this.freePickups.push(slot);
    }

    for (let i = 0; i < MAX_PROPS; i++) {
      this.propSlots.push({
        active: false,
        kind: 'pot',
        pos: new THREE.Vector3(),
        radius: 0.72,
      });
    }

    for (let i = 0; i < MAX_SHARDS; i++) {
      this.shardSlots.push({
        active: false,
        isClay: true,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rotX: 0,
        rotY: 0,
        rotVelX: 0,
        rotVelY: 0,
        life: 0,
        maxLife: 0.6,
      });
    }

    for (let i = 0; i < SPARKLE_POOL_SIZE; i++) {
      const subs: SparkleSubDir[] = [];
      for (let j = 0; j < SPARKLE_SUB_COUNT; j++) {
        subs.push({ dirX: 1, dirY: 0.4, dirZ: 0 });
      }
      this.sparkleSlots.push({
        active: false,
        originX: 0,
        originY: 0,
        originZ: 0,
        colorR: COLOR_SPARKLE_GREEN.r,
        colorG: COLOR_SPARKLE_GREEN.g,
        colorB: COLOR_SPARKLE_GREEN.b,
        age: 0,
        maxAge: 0.26,
        baseSpin: 0,
        subs,
      });
    }
  }

  private isXpKind(kind: PickupKind): boolean {
    return kind === 'xpGreen' || kind === 'xpBlue' || kind === 'xpRed' || kind === 'xpGold';
  }

  public spawnXpForEnemy(pos: THREE.Vector3, xpValue: number): void {
    let kind: PickupKind = 'xpGreen';
    let rupees = 1;
    if (xpValue >= 40) {
      kind = 'xpGold';
      rupees = 20;
    } else if (xpValue >= 15) {
      kind = 'xpRed';
      rupees = 10;
    } else if (xpValue >= 5) {
      kind = 'xpBlue';
      rupees = 5;
    }
    this.spawnPickup(kind, pos, xpValue, rupees);
  }

  public spawnPickup(kind: PickupKind, pos: THREE.Vector3, value = 1, rupees = 1): void {
    const isXp = this.isXpKind(kind);

    // Keep total loose XP shards bounded by merging into oldest unmagnetized shard when pool approaches capacity
    if (isXp && (this.activeXpCount >= MAX_XP_GEMS || (this.activeXpCount > 220 && kind === 'xpGreen'))) {
      let target: PickupSlot | null = null;
      for (let i = 0; i < this.activePickups.length; i++) {
        const p = this.activePickups[i];
        if (p.kind === 'xpGreen' && !p.magnetized) {
          target = p;
          break;
        }
      }
      if (!target && this.activeXpCount >= MAX_XP_GEMS) {
        for (let i = 0; i < this.activePickups.length; i++) {
          const p = this.activePickups[i];
          if (this.isXpKind(p.kind)) {
            target = p;
            break;
          }
        }
      }
      if (target) {
        target.value += value;
        target.rupees += rupees;
        return;
      }
    }

    if (kind === 'apple' && this.activeAppleCount >= MAX_APPLES) return;
    if (kind === 'magnet' && this.activeMagnetCount >= MAX_MAGNETS) return;

    let chestIdx = -1;
    if (kind === 'chest') {
      for (let i = 0; i < MAX_CHESTS; i++) {
        if (!this.chestUsed[i]) {
          chestIdx = i;
          break;
        }
      }
      if (chestIdx < 0) return;
    }

    const slot = this.freePickups.pop();
    if (!slot) return;

    const sx = pos.x + (rng() - 0.5) * 0.7;
    const sz = pos.z + (rng() - 0.5) * 0.7;
    const gy = this.getGroundHeight(sx, sz);

    slot.active = true;
    slot.kind = kind;
    slot.value = value;
    slot.rupees = rupees;
    slot.pos.set(sx, gy + 0.55, sz);
    slot.vel.set((rng() - 0.5) * 2.4, 3.2 + rng() * 1.4, (rng() - 0.5) * 2.4);
    slot.magnetized = false;
    slot.magnetTime = 0;
    slot.magnetOutX = 0;
    slot.magnetOutZ = 0;
    slot.age = 0;
    slot.phase = rng() * Math.PI * 2;
    slot.rotY = 0;
    slot.chestIdx = chestIdx;

    if (isXp) {
      this.activeXpCount++;
    } else if (kind === 'apple') {
      this.activeAppleCount++;
    } else if (kind === 'magnet') {
      this.activeMagnetCount++;
    } else if (kind === 'chest' && chestIdx >= 0) {
      this.chestUsed[chestIdx] = true;
      const g = this.chestGroups[chestIdx];
      g.position.set(sx, gy, sz);
      g.rotation.set(0, 0, 0);
      g.visible = true;
    }

    this.activePickups.push(slot);
  }

  public spawnInitialProps(around: THREE.Vector3): void {
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2 + rng() * 0.4;
      const dist = 10 + rng() * 20;
      this.spawnPropAt(around.x + Math.cos(angle) * dist, around.z + Math.sin(angle) * dist);
    }
    this.syncPropInstances();
  }

  private spawnPropAt(x: number, z: number): void {
    const distFromOrigin = Math.hypot(x, z);
    if (distFromOrigin > 74) return;
    if (this.activePropCount >= MAX_PROPS) return;

    let slot: DestructiblePropSlot | null = null;
    for (let i = 0; i < MAX_PROPS; i++) {
      if (!this.propSlots[i].active) {
        slot = this.propSlots[i];
        break;
      }
    }
    if (!slot) return;

    const gy = this.getGroundHeight(x, z);
    slot.active = true;
    slot.kind = rng() < 0.65 ? 'pot' : 'barrel';
    slot.pos.set(x, gy, z);
    slot.radius = 0.72;
    this.activePropCount++;
    this.propsDirty = true;
  }

  private syncPropInstances(): void {
    if (!this.propsDirty) return;
    this.propsDirty = false;

    let potIdx = 0;
    let barrelIdx = 0;
    this.dummy.rotation.set(0, 0, 0);
    this.dummy.scale.set(1, 1, 1);

    for (let i = 0; i < MAX_PROPS; i++) {
      const prop = this.propSlots[i];
      if (!prop.active) continue;
      this.dummy.position.copy(prop.pos);
      this.dummy.updateMatrix();
      if (prop.kind === 'pot') {
        this.potMesh.setMatrixAt(potIdx++, this.dummy.matrix);
      } else {
        this.barrelMesh.setMatrixAt(barrelIdx++, this.dummy.matrix);
      }
    }

    this.potMesh.count = potIdx;
    this.potMesh.visible = potIdx > 0;
    if (potIdx > 0) this.potMesh.instanceMatrix.needsUpdate = true;

    this.barrelMesh.count = barrelIdx;
    this.barrelMesh.visible = barrelIdx > 0;
    if (barrelIdx > 0) this.barrelMesh.instanceMatrix.needsUpdate = true;
  }

  public hitPropsInArea(center: THREE.Vector3, radius: number, callbacks: PickupCallbacks): void {
    for (let i = 0; i < MAX_PROPS; i++) {
      const prop = this.propSlots[i];
      if (!prop.active) continue;
      const dx = prop.pos.x - center.x;
      const dz = prop.pos.z - center.z;
      const hitDist = radius + prop.radius;
      if (dx * dx + dz * dz <= hitDist * hitDist) {
        this.breakPropSlot(prop, callbacks);
      }
    }
    if (this.propsDirty) {
      this.syncPropInstances();
    }
  }

  private breakPropSlot(prop: DestructiblePropSlot, callbacks: PickupCallbacks): void {
    prop.active = false;
    this.activePropCount = Math.max(0, this.activePropCount - 1);
    this.propsDirty = true;

    const px = prop.pos.x;
    const py = prop.pos.y;
    const pz = prop.pos.z;
    const isClay = prop.kind === 'pot';

    // Spawn pooled clay/wood burst shards (zero allocations!)
    for (let s = 0; s < 7; s++) {
      const shard = this.shardSlots[this.shardCursor];
      this.shardCursor = (this.shardCursor + 1) % MAX_SHARDS;
      const a = rng() * Math.PI * 2;
      const spd = 2.5 + rng() * 4.0;
      shard.active = true;
      shard.isClay = isClay;
      shard.pos.set(px, py + 0.5, pz);
      shard.vel.set(Math.cos(a) * spd, 3.2 + rng() * 3.0, Math.sin(a) * spd);
      shard.rotX = rng() * Math.PI * 2;
      shard.rotY = rng() * Math.PI * 2;
      shard.rotVelX = rng() * 10;
      shard.rotVelY = rng() * 10;
      shard.life = 0;
      shard.maxLife = 0.55 + rng() * 0.25;
    }

    this.callbackPos.set(px, py, pz);
    callbacks.onPotBroken(this.callbackPos);

    // Reward drops!
    const roll = rng();
    if (roll < 0.34) {
      this.spawnPickup('apple', this.callbackPos, 30, 0);
    } else if (roll < 0.52) {
      this.spawnPickup('magnet', this.callbackPos, 0, 0);
    } else {
      // Rupee burst!
      this.spawnPickup('xpBlue', this.callbackPos, 8, 5);
      this.spawnPickup('xpBlue', this.callbackPos, 8, 5);
      if (roll > 0.85) {
        this.spawnPickup('xpRed', this.callbackPos, 20, 20);
      }
    }
  }

  public triggerGlobalMagnet(): void {
    this.globalMagnetTimer = 4.5;
    for (let i = 0; i < this.activePickups.length; i++) {
      const p = this.activePickups[i];
      if (p.kind !== 'chest' && p.kind !== 'apple' && !p.magnetized) {
        p.magnetized = true;
        p.magnetTime = 0;
        const a = rng() * Math.PI * 2;
        p.magnetOutX = Math.cos(a);
        p.magnetOutZ = Math.sin(a);
      }
    }
  }

  private spawnPickupSparkle(playerPos: THREE.Vector3, kind: PickupKind): void {
    const slot = this.sparkleSlots[this.sparkleCursor];
    this.sparkleCursor = (this.sparkleCursor + 1) % SPARKLE_POOL_SIZE;

    const tint =
      kind === 'xpGold'
        ? COLOR_SPARKLE_GOLD
        : kind === 'xpRed'
          ? COLOR_SPARKLE_RED
          : kind === 'xpBlue'
            ? COLOR_SPARKLE_BLUE
            : kind === 'apple'
              ? COLOR_SPARKLE_APPLE
              : kind === 'magnet'
                ? COLOR_SPARKLE_MAGNET
                : COLOR_SPARKLE_GREEN;

    slot.active = true;
    slot.age = 0;
    slot.maxAge = kind === 'xpGold' || kind === 'magnet' ? 0.34 : 0.25;
    slot.baseSpin = rng() * Math.PI;
    slot.colorR = tint.r;
    slot.colorG = tint.g;
    slot.colorB = tint.b;

    slot.originX = playerPos.x + (rng() - 0.5) * 0.28;
    slot.originY = playerPos.y + 1.08 + (rng() - 0.5) * 0.2;
    slot.originZ = playerPos.z + (rng() - 0.5) * 0.28;

    for (let i = 0; i < SPARKLE_SUB_COUNT; i++) {
      const sp = slot.subs[i];
      const ang = (i / SPARKLE_SUB_COUNT) * Math.PI * 2 + (rng() - 0.5) * 0.5;
      sp.dirX = Math.cos(ang) * (0.75 + rng() * 0.45);
      sp.dirY = 0.25 + rng() * 0.65;
      sp.dirZ = Math.sin(ang) * (0.75 + rng() * 0.45);
    }
  }

  private recyclePickupAt(activeIndex: number): void {
    const slot = this.activePickups[activeIndex];
    const lastIdx = this.activePickups.length - 1;
    if (activeIndex !== lastIdx) {
      this.activePickups[activeIndex] = this.activePickups[lastIdx];
    }
    this.activePickups.pop();

    if (this.isXpKind(slot.kind)) {
      this.activeXpCount = Math.max(0, this.activeXpCount - 1);
    } else if (slot.kind === 'apple') {
      this.activeAppleCount = Math.max(0, this.activeAppleCount - 1);
    } else if (slot.kind === 'magnet') {
      this.activeMagnetCount = Math.max(0, this.activeMagnetCount - 1);
    } else if (slot.kind === 'chest' && slot.chestIdx >= 0) {
      this.chestGroups[slot.chestIdx].visible = false;
      this.chestUsed[slot.chestIdx] = false;
      slot.chestIdx = -1;
    }

    slot.active = false;
    this.freePickups.push(slot);
  }

  public update(
    dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    pickupRadius: number,
    isDashing: boolean,
    callbacks: PickupCallbacks,
  ): void {
    const clampedDt = Math.min(dt, 0.05);

    if (this.globalMagnetTimer > 0) {
      this.globalMagnetTimer = Math.max(0, this.globalMagnetTimer - clampedDt);
    }

    // Periodically replenish Hyrule clay pots/barrels around the player
    this.propSpawnTimer -= clampedDt;
    if (this.propSpawnTimer <= 0) {
      this.propSpawnTimer = 5.5;
      if (this.activePropCount < 14) {
        const a = rng() * Math.PI * 2;
        const d = 16 + rng() * 16;
        this.spawnPropAt(playerPos.x + Math.cos(a) * d, playerPos.z + Math.sin(a) * d);
      }
    }

    // Hero dashing through pots smashes them cleanly!
    if (isDashing) {
      this.hitPropsInArea(playerPos, 1.35, callbacks);
    }

    if (this.propsDirty) {
      this.syncPropInstances();
    }

    // 1. Update pickups & write active transforms into InstancedMesh pools
    const collectDistSq = 1.05 * 1.05;
    const magnetRadiusSq = pickupRadius * pickupRadius;

    let xpWrite = 0;
    let appleWrite = 0;
    let magnetWrite = 0;

    for (let i = this.activePickups.length - 1; i >= 0; i--) {
      const p = this.activePickups[i];
      p.age += clampedDt;

      // Initial hop physics when dropped
      if (p.age < 0.45 && !p.magnetized) {
        p.vel.y -= 14.5 * clampedDt;
        p.pos.addScaledVector(p.vel, clampedDt);
        const gy = this.getGroundHeight(p.pos.x, p.pos.z) + (p.kind === 'chest' ? 0.0 : 0.48);
        if (p.pos.y < gy) {
          p.pos.y = gy;
          p.vel.set(0, 0, 0);
        }
      }

      const dx = playerPos.x - p.pos.x;
      const dz = playerPos.z - p.pos.z;
      const distSq = dx * dx + dz * dz;

      const canMagnet = p.kind !== 'chest';
      if (canMagnet && !p.magnetized && (distSq <= magnetRadiusSq || this.globalMagnetTimer > 0)) {
        p.magnetized = true;
        p.magnetTime = 0;
        if (distSq > 0.0004) {
          const invD = 1 / Math.sqrt(distSq);
          p.magnetOutX = -dx * invD;
          p.magnetOutZ = -dz * invD;
        } else {
          const a = rng() * Math.PI * 2;
          p.magnetOutX = Math.cos(a);
          p.magnetOutZ = Math.sin(a);
        }
      }

      let postDistSq = distSq;
      if (p.magnetized) {
        p.magnetTime += clampedDt;
        const targetY = playerPos.y + 1.05;
        if (p.magnetTime < 0.08) {
          // Brief ~0.08s outward hop anticipation before accelerating into Link
          const hopEase = 1 - p.magnetTime / 0.08;
          p.pos.x += p.magnetOutX * 5.6 * hopEase * clampedDt;
          p.pos.z += p.magnetOutZ * 5.6 * hopEase * clampedDt;
          p.pos.y += 3.6 * hopEase * clampedDt;
        } else {
          // Accelerating ease-in quadratic/cubic curve toward player chest (snaps cleanly even while dashing)
          const t = p.magnetTime - 0.08;
          const dist = Math.max(0.001, Math.sqrt(distSq));
          const speed = Math.min(56, 10 + t * 28 + t * t * 115 + t * t * t * 160);
          const step = speed * clampedDt;
          if (step >= dist) {
            p.pos.x = playerPos.x;
            p.pos.z = playerPos.z;
            p.pos.y = targetY;
          } else {
            p.pos.x += (dx / dist) * step;
            p.pos.z += (dz / dist) * step;
            p.pos.y += (targetY - p.pos.y) * Math.min(1, clampedDt * (10 + t * 26));
          }
        }
        const ndx = playerPos.x - p.pos.x;
        const ndz = playerPos.z - p.pos.z;
        postDistSq = ndx * ndx + ndz * ndz;
      }

      // Collect check
      const pickupThresholdSq = p.kind === 'chest' ? 1.65 * 1.65 : collectDistSq;
      if (postDistSq <= pickupThresholdSq) {
        const collectedKind = p.kind;
        const collectedVal = p.value;
        const collectedRupees = p.rupees;
        this.callbackPos.copy(p.pos);
        this.recyclePickupAt(i);

        if (collectedKind === 'apple') {
          this.spawnPickupSparkle(playerPos, collectedKind);
          callbacks.onHealCollected(collectedVal, this.callbackPos);
        } else if (collectedKind === 'magnet') {
          this.spawnPickupSparkle(playerPos, collectedKind);
          this.triggerGlobalMagnet();
          callbacks.onMagnetCollected(this.callbackPos);
        } else if (collectedKind === 'chest') {
          callbacks.onChestCollected(this.callbackPos);
        } else {
          this.spawnPickupSparkle(playerPos, collectedKind);
          callbacks.onXpCollected(collectedVal, collectedRupees, this.callbackPos);
        }
        continue;
      }

      // Visual spin, hover & write into InstancedMesh buffer
      if (p.kind === 'chest') {
        if (p.chestIdx >= 0) {
          const g = this.chestGroups[p.chestIdx];
          g.position.set(p.pos.x, this.getGroundHeight(p.pos.x, p.pos.z), p.pos.z);
          g.rotation.y = Math.sin(elapsed * 0.8 + p.phase) * 0.15;
        }
      } else {
        const hover = p.magnetized ? 0 : Math.sin(elapsed * 3.8 + p.phase) * 0.14;
        p.rotY += clampedDt * (p.magnetized ? 11.0 + p.magnetTime * 14.0 : 2.8);

        this.dummy.position.set(p.pos.x, p.pos.y + hover, p.pos.z);
        this.dummy.rotation.set(0, p.rotY, 0);

        if (p.kind === 'apple') {
          if (appleWrite < MAX_APPLES) {
            this.dummy.scale.setScalar(1);
            this.dummy.updateMatrix();
            this.appleMesh.setMatrixAt(appleWrite++, this.dummy.matrix);
          }
        } else if (p.kind === 'magnet') {
          if (magnetWrite < MAX_MAGNETS) {
            this.dummy.scale.setScalar(1);
            this.dummy.updateMatrix();
            this.magnetMesh.setMatrixAt(magnetWrite++, this.dummy.matrix);
          }
        } else if (xpWrite < MAX_XP_GEMS) {
          const scale =
            p.kind === 'xpGold' ? 1.42 : p.kind === 'xpRed' ? 1.24 : p.kind === 'xpBlue' ? 1.1 : 0.96;
          this.dummy.scale.setScalar(scale);
          this.dummy.updateMatrix();
          this.xpMesh.setMatrixAt(xpWrite, this.dummy.matrix);

          const col =
            p.kind === 'xpGold'
              ? HDR_XP_GOLD
              : p.kind === 'xpRed'
                ? HDR_XP_RED
                : p.kind === 'xpBlue'
                  ? HDR_XP_BLUE
                  : HDR_XP_GREEN;
          const ci = xpWrite * 3;
          this.xpColorArray[ci] = col[0];
          this.xpColorArray[ci + 1] = col[1];
          this.xpColorArray[ci + 2] = col[2];
          xpWrite++;
        }
      }
    }

    this.xpMesh.count = xpWrite;
    this.xpMesh.visible = xpWrite > 0;
    if (xpWrite > 0) {
      this.xpMesh.instanceMatrix.needsUpdate = true;
      this.xpColorAttr.needsUpdate = true;
    }

    this.appleMesh.count = appleWrite;
    this.appleMesh.visible = appleWrite > 0;
    if (appleWrite > 0) {
      this.appleMesh.instanceMatrix.needsUpdate = true;
    }

    this.magnetMesh.count = magnetWrite;
    this.magnetMesh.visible = magnetWrite > 0;
    if (magnetWrite > 0) {
      this.magnetMesh.instanceMatrix.needsUpdate = true;
    }

    // 2. Update pooled HDR pickup sparkle bursts -> 1 single billboard InstancedMesh (zero allocations!)
    let sparkleWrite = 0;
    for (let i = 0; i < SPARKLE_POOL_SIZE; i++) {
      const slot = this.sparkleSlots[i];
      if (!slot.active) continue;

      slot.age += clampedDt;
      const t = slot.age / slot.maxAge;
      if (t >= 1) {
        slot.active = false;
        continue;
      }

      const invT = 1 - t;
      const easeOut = 1 - invT * invT * invT;
      const coreScale =
        t < 0.24 ? 0.42 + (t / 0.24) * 0.88 : 1.3 * (1 - ((t - 0.24) / 0.76) * 0.65);
      const rot = slot.baseSpin + t * 1.15;
      const alpha = Math.min(1, t < 0.18 ? 1.0 : invT * invT * 1.2);

      // Core 4-point star glint
      if (sparkleWrite < MAX_SPARKLE_SPRITES) {
        const p4 = sparkleWrite * 4;
        this.sparklePosScaleArray[p4] = slot.originX;
        this.sparklePosScaleArray[p4 + 1] = slot.originY;
        this.sparklePosScaleArray[p4 + 2] = slot.originZ;
        this.sparklePosScaleArray[p4 + 3] = coreScale;
        this.sparkleColorAlphaArray[p4] = slot.colorR;
        this.sparkleColorAlphaArray[p4 + 1] = slot.colorG;
        this.sparkleColorAlphaArray[p4 + 2] = slot.colorB;
        this.sparkleColorAlphaArray[p4 + 3] = alpha;
        this.sparkleRotArray[sparkleWrite] = rot;
        sparkleWrite++;
      }

      // 4 directional bursting sub-sparkles
      const spread = easeOut * 0.92;
      const sparkScale = Math.max(0.04, 0.34 * invT);
      for (let j = 0; j < SPARKLE_SUB_COUNT && sparkleWrite < MAX_SPARKLE_SPRITES; j++) {
        const sp = slot.subs[j];
        const p4 = sparkleWrite * 4;
        this.sparklePosScaleArray[p4] = slot.originX + sp.dirX * spread;
        this.sparklePosScaleArray[p4 + 1] = slot.originY + sp.dirY * spread;
        this.sparklePosScaleArray[p4 + 2] = slot.originZ + sp.dirZ * spread;
        this.sparklePosScaleArray[p4 + 3] = sparkScale;
        this.sparkleColorAlphaArray[p4] = slot.colorR;
        this.sparkleColorAlphaArray[p4 + 1] = slot.colorG;
        this.sparkleColorAlphaArray[p4 + 2] = slot.colorB;
        this.sparkleColorAlphaArray[p4 + 3] = alpha;
        this.sparkleRotArray[sparkleWrite] = rot + j * 0.785;
        sparkleWrite++;
      }
    }

    this.sparkleMesh.count = sparkleWrite;
    this.sparkleMesh.visible = sparkleWrite > 0;
    if (sparkleWrite > 0) {
      this.sparklePosScaleAttr.needsUpdate = true;
      this.sparkleColorAlphaAttr.needsUpdate = true;
      this.sparkleRotAttr.needsUpdate = true;
    }

    // 3. Update pooled pottery/wood break shards -> 1 InstancedMesh (zero allocations!)
    let shardWrite = 0;
    for (let i = 0; i < MAX_SHARDS; i++) {
      const s = this.shardSlots[i];
      if (!s.active) continue;
      s.life += clampedDt;
      if (s.life >= s.maxLife) {
        s.active = false;
        continue;
      }
      s.vel.y -= 16 * clampedDt;
      s.pos.addScaledVector(s.vel, clampedDt);
      s.rotX += s.rotVelX * clampedDt;
      s.rotY += s.rotVelY * clampedDt;
      const scale = Math.max(0.01, 1 - s.life / s.maxLife);

      this.dummy.position.copy(s.pos);
      this.dummy.rotation.set(s.rotX, s.rotY, 0);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      this.shardMesh.setMatrixAt(shardWrite, this.dummy.matrix);
      this.shardMesh.setColorAt(shardWrite, s.isClay ? COLOR_SHARD_CLAY : COLOR_SHARD_WOOD);
      shardWrite++;
    }

    this.shardMesh.count = shardWrite;
    this.shardMesh.visible = shardWrite > 0;
    if (shardWrite > 0) {
      this.shardMesh.instanceMatrix.needsUpdate = true;
      if (this.shardMesh.instanceColor) this.shardMesh.instanceColor.needsUpdate = true;
    }
  }

  public clearAll(): void {
    while (this.activePickups.length > 0) {
      this.recyclePickupAt(this.activePickups.length - 1);
    }
    this.xpMesh.count = 0;
    this.xpMesh.visible = false;
    this.appleMesh.count = 0;
    this.appleMesh.visible = false;
    this.magnetMesh.count = 0;
    this.magnetMesh.visible = false;

    for (let i = 0; i < MAX_PROPS; i++) {
      this.propSlots[i].active = false;
    }
    this.activePropCount = 0;
    this.propsDirty = false;
    this.potMesh.count = 0;
    this.potMesh.visible = false;
    this.barrelMesh.count = 0;
    this.barrelMesh.visible = false;

    for (let i = 0; i < MAX_SHARDS; i++) {
      this.shardSlots[i].active = false;
    }
    this.shardMesh.count = 0;
    this.shardMesh.visible = false;

    for (let i = 0; i < SPARKLE_POOL_SIZE; i++) {
      this.sparkleSlots[i].active = false;
    }
    this.sparkleMesh.count = 0;
    this.sparkleMesh.visible = false;

    for (let i = 0; i < MAX_CHESTS; i++) {
      this.chestGroups[i].visible = false;
      this.chestUsed[i] = false;
    }

    this.globalMagnetTimer = 0;
    this.propSpawnTimer = 2.0;
  }

  public dispose(): void {
    this.clearAll();
    this.scene.remove(this.group);

    this.xpMesh.dispose();
    this.appleMesh.dispose();
    this.magnetMesh.dispose();
    this.potMesh.dispose();
    this.barrelMesh.dispose();
    this.shardMesh.dispose();
    this.sparkleMesh.dispose();

    this.rupeeGeo.dispose();
    this.appleMergedGeo.dispose();
    this.magnetMergedGeo.dispose();
    this.potMergedGeo.dispose();
    this.barrelMergedGeo.dispose();
    this.shardGeo.dispose();
    this.sparkleGeo.dispose();
    this.chestBaseGeo.dispose();
    this.chestLidGeo.dispose();
    this.chestTrimGeo.dispose();
    this.chestClaspGeo.dispose();
    this.beamGeo.dispose();

    this.sparkleTexture.dispose();

    this.matXpInstanced.dispose();
    this.matVColorHdrPickup.dispose();
    this.matSparkleBillboard.dispose();
    this.matPropVColor.dispose();
    this.matShardInstanced.dispose();
    this.matChestBody.dispose();
    this.matChestGold.dispose();
    this.matBeam.dispose();
  }
}
