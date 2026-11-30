import * as THREE from 'three';
import type {
  EnemyInstance,
  EnemyKind,
  EnemyHitResult,
  EnemyUpdateCallbacks,
  IEnemyManager,
  WorldObstacle,
} from '../types';
import {
  conformDiscToTerrain,
  createDangerTelegraphMaterial,
  createEtchedPulseDomeMaterial,
  createGuardianLaserMaterial,
  createGuardianReticleMaterial,
  createSeismicCrackMaterial,
  createSharedEnemyResources,
  createTerrainConformingDisc,
  type SharedEnemyResources,
  type TerrainConformingDisc,
} from './EnemyMaterials';
import type { DepthSharedUniforms } from '../vfx/VfxAtlas';
import type { VfxLightPool } from '../vfx/VfxLightPool';

export interface EnemyVfxOptions {
  depthUniforms?: DepthSharedUniforms;
  lightPool?: VfxLightPool;
  onShockwave?: (
    worldPos: THREE.Vector3,
    strength?: number,
    duration?: number,
  ) => void;
  onHeatHaze?: (worldPos: THREE.Vector3, strength?: number, duration?: number) => void;
}
import {
  createEnemyRig,
  ENEMY_BASE_STATS,
  type EnemyRig,
} from './EnemyFactory';
import {
  getInstancedBucketId,
  InstancedEnemyRenderer,
  type InstancedEnemyBucketId,
} from './InstancedEnemies';
import { rng } from '../utils/rng';

interface TerrainConformingLane {
  geometry: THREE.BufferGeometry;
  baseUV: Float32Array;
  vertexCount: number;
}

interface BossDiscSlot {
  inUse: boolean;
  disc: TerrainConformingDisc;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
}

interface BossLaneSlot {
  inUse: boolean;
  lane: TerrainConformingLane;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
}

interface BossLaserSlot {
  inUse: boolean;
  beamMesh: THREE.Mesh;
  beamMat: THREE.ShaderMaterial;
  reticleDisc: TerrainConformingDisc;
  reticleMesh: THREE.Mesh;
  reticleMat: THREE.ShaderMaterial;
}

type HinoxAttackState =
  | 'idle'
  | 'slam_telegraph'
  | 'slam_recover'
  | 'charge_windup'
  | 'charge_lunge'
  | 'charge_recover';

type GuardianAttackState =
  | 'idle'
  | 'laser_tracking'
  | 'laser_locked'
  | 'laser_firing'
  | 'pulse_telegraph'
  | 'pulse_recover';

type MeleeAttackState = 'chase' | 'windup' | 'strike' | 'recover';

// Zero-allocation scratch output for stepCritSpring()
let _spVal = 0;
let _spVel = 0;
function stepCritSpring(
  val: number,
  vel: number,
  target: number,
  omega: number,
  dt: number,
): void {
  const force = omega * omega * (target - val) - 2 * omega * vel;
  const nextVel = vel + force * dt;
  _spVel = nextVel;
  _spVal = val + nextVel * dt;
}

interface EnemyRecord {
  instance: EnemyInstance;
  /** Articulated rig used ONLY for bosses (Hinox, Guardian); null for instanced regular enemies. */
  rig: EnemyRig | null;
  /** Instanced render bucket for regular enemies; null for bosses. */
  bucketId: InstancedEnemyBucketId | null;
  baseScale: number;
  animPhase: number;
  animSpeedScale: number;
  animClock: number;
  blinkTimer: number;
  blinkProgress: number;
  blinkVal: number;
  staggerVal: number;
  staggerVel: number;
  staggerSlowTimer: number;
  moveBlend: number;
  hoverHeight: number;
  knockbackResist: number;
  deathColor: number;
  facingAngle: number;
  attackCooldown: number;
  // Close-range melee attack state machine (boko, stalknight, chuchu*, keese) & Wizzrobe cast recoil
  meleeState: MeleeAttackState;
  meleeTimer: number;
  meleeCooldown: number;
  strikeHitApplied: boolean;
  strikeDirX: number;
  strikeDirZ: number;
  attackPose: number;
  castRecoilTimer: number;
  // Ease-out knockback impulse
  kbVelX: number;
  kbVelZ: number;
  kbTimer: number;
  kbDuration: number;
  // Impact squash-and-stretch (drives visualRoot.scale for bosses and aAnim for instanced enemies)
  squashTimer: number;
  squashDuration: number;
  squashIntensity: number;
  squashY: number;
  squashXZ: number;
  // Death anticipation -> pop state
  dying: boolean;
  deathTimer: number;
  deathDuration: number;
  deathLiftY: number;
  // Hinox multi-attack state (Ground Slam + Telegraphed Charge Lunge)
  hinoxState: HinoxAttackState;
  hinoxNextAttack: 'slam' | 'charge';
  hinoxTimer: number;
  chargeDirX: number;
  chargeDirZ: number;
  chargeHitApplied: boolean;
  discSlot: BossDiscSlot | null;
  laneSlot: BossLaneSlot | null;
  // Guardian multi-attack state (Targeting Laser Lock-On + Radial Plasma Shockwave)
  guardianState: GuardianAttackState;
  guardianNextAttack: 'laser' | 'pulse';
  guardianTimer: number;
  laserTarget: THREE.Vector3;
  laserSlot: BossLaserSlot | null;
  laserHitApplied: boolean;
  // Critically-damped boss animation spring states (Hinox & Guardian)
  bossStompPhase: number;
  bossLeftArmX: number;
  bossLeftArmXVel: number;
  bossRightArmX: number;
  bossRightArmXVel: number;
  bossLeftLegX: number;
  bossLeftLegXVel: number;
  bossRightLegX: number;
  bossRightLegXVel: number;
  bossBodyPitch: number;
  bossBodyPitchVel: number;
  bossBodyRoll: number;
  bossBodyRollVel: number;
  bossBodyY: number;
  bossBodyYVel: number;
  bossHeadYaw: number;
  bossHeadYawVel: number;
  bossLegAmp: number;
  bossLegAmpVel: number;
  bossStaggerPitch: number;
  bossStaggerPitchVel: number;
}

interface PooledProjectile {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rotX: number;
  rotY: number;
  radius: number;
  damage: number;
  life: number;
  sourceKind: EnemyKind;
}

interface DeathPuffParticleData {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  baseScale: number;
}

interface DeathPuffSlot {
  active: boolean;
  particles: DeathPuffParticleData[];
  ringX: number;
  ringGroundY: number;
  ringZ: number;
  puffR: number;
  puffG: number;
  puffB: number;
  ringR: number;
  ringG: number;
  ringB: number;
  age: number;
  maxAge: number;
  scale: number;
}

interface JellyDropSlot {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  color: THREE.Color;
  age: number;
  maxAge: number;
  baseScale: number;
  bounced: boolean;
  settled: boolean;
  squashTimer: number;
}

interface ShockwaveRing {
  active: boolean;
  disc: TerrainConformingDisc;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  centerX: number;
  centerZ: number;
  age: number;
  maxAge: number;
  maxRadius: number;
}

interface PulseDomeSlot {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  centerX: number;
  centerY: number;
  centerZ: number;
  age: number;
  maxAge: number;
  maxRadius: number;
}

interface CrackDecalSlot {
  active: boolean;
  disc: TerrainConformingDisc;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  age: number;
  maxAge: number;
}

const CELL_SIZE = 2.4;
const RECORD_POOL_INITIAL = 480;
const WIZZ_PROJ_POOL_SIZE = 48;
const DEATH_PUFF_POOL_SIZE = 48;
const DEATH_PUFF_MAX_PARTICLES = 8;
const JELLY_DROP_POOL_SIZE = 96;
const HIT_RESULT_POOL_SIZE = 256;
const BOSS_DISC_POOL_SIZE = 3;
const BOSS_LANE_POOL_SIZE = 2;
const BOSS_LASER_POOL_SIZE = 2;
const BOSS_SHOCKWAVE_POOL_SIZE = 8;

const TMP_VEC = new THREE.Vector3();
const TMP_EYE = new THREE.Vector3();
const TMP_DIR = new THREE.Vector3();
const TMP_COLOR = new THREE.Color();
const COLOR_WARM_SMOKE = new THREE.Color(0x3a2c38);
const UP_AXIS = new THREE.Vector3(0, 1, 0);
const COLOR_CYAN = new THREE.Color(0x2be8ff);
const COLOR_CYAN_HDR = new THREE.Color(0.38, 1.85, 2.25);
const COLOR_CRIMSON_HDR = new THREE.Color(3.2, 0.32, 0.42);
const COLOR_WHITE = new THREE.Color(0xffffff);
const COLOR_WHITE_HDR = new THREE.Color(2.0, 2.15, 2.3);
const COLOR_BEAM_TRACK_HDR = new THREE.Color(2.35, 0.72, 0.14);
const COLOR_BEAM_WARN_HDR = new THREE.Color(2.85, 0.28, 0.16);
const COLOR_BEAM_CORE_WARN = new THREE.Color(2.55, 1.65, 0.78);
const COLOR_DANGER_OUTER = new THREE.Color(0xff5a00);
const COLOR_DANGER_FILL = new THREE.Color(0xff7a00);
const COLOR_DANGER_CHARGE = new THREE.Color(0xffaa22);
const COLOR_JELLY_BLUE = new THREE.Color(0x2cd4e2);
const COLOR_JELLY_FIRE = new THREE.Color(0xff6424);
const COLOR_JELLY_ELEC = new THREE.Color(0xffdd2e);

const LANE_TELEGRAPH_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const LANE_TELEGRAPH_FRAG = /* glsl */ `
  uniform float uProgress;
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uOuterColor;
  uniform vec3 uFillColor;
  uniform vec3 uChargeColor;

  varying vec2 vUv;

  void main() {
    float xDist = abs(vUv.x - 0.5) * 2.0;
    float yPos = vUv.y;

    // 1. Crisp fiery orange-red lane rails & front/back endcaps (#ff5a00)
    float sideRail = smoothstep(0.84, 0.92, xDist) * (1.0 - smoothstep(0.98, 1.0, xDist));
    float innerRail = smoothstep(0.76, 0.80, xDist) * (1.0 - smoothstep(0.82, 0.85, xDist));
    float frontCap = smoothstep(0.92, 0.96, yPos) * (1.0 - smoothstep(0.985, 1.0, yPos));
    float backCap = (1.0 - smoothstep(0.03, 0.06, yPos)) * smoothstep(0.0, 0.015, yPos);
    float border = clamp(sideRail + frontCap + backCap * 0.75, 0.0, 1.0);

    // 2. Advancing amber-orange charge wave sweeping down the lunge lane
    float prog = clamp(uProgress, 0.0, 1.0);
    float waveFront = 1.0 - smoothstep(0.015, 0.085, abs(yPos - prog));
    float chargedBody = (1.0 - smoothstep(prog - 0.02, prog + 0.02, yPos)) * (0.20 + 0.26 * prog);

    // 3. Forward directional warning chevrons pointing along the lunge direction
    float chevronCoord = yPos * 5.2 - uTime * 4.4 - xDist * 0.62;
    float chevronPhase = fract(chevronCoord);
    float chevron = smoothstep(0.62, 0.76, chevronPhase) * (1.0 - smoothstep(0.84, 0.94, chevronPhase));
    chevron *= (1.0 - smoothstep(0.78, 0.88, xDist));

    // Urgent amber-orange flash in final 0.35s of wind-up
    float imminent = smoothstep(0.60, 1.0, prog);
    float flashPulse = 0.85 + 0.15 * sin(uTime * 14.0) + imminent * 0.55 * (0.5 + 0.5 * sin(uTime * 34.0));

    vec3 col = uFillColor * 0.75;
    col = mix(col, uOuterColor * 1.2, clamp(border * 0.95 + innerRail * 0.6, 0.0, 1.0));
    col = mix(col, uChargeColor * 1.32, clamp(waveFront * 0.92 + chevron * 0.72, 0.0, 1.0));
    col += vec3(1.25, 0.62, 0.08) * (waveFront * 0.55 + border * 0.34 + chevron * 0.28) * flashPulse;
    col = clamp(col, vec3(0.0), vec3(2.4));

    float baseFill = 0.18 * (0.85 + 0.15 * sin(uTime * 10.0));
    float alpha = baseFill + chargedBody + border * 0.90 + innerRail * 0.45 + waveFront * 0.88 + chevron * 0.42;
    alpha = clamp(alpha, 0.0, 0.92) * clamp(uOpacity, 0.0, 1.0);

    // Anti-aliased soft outer edge
    float edgeFade = (1.0 - smoothstep(0.97, 1.0, xDist)) * (1.0 - smoothstep(0.985, 1.0, yPos)) * smoothstep(0.0, 0.015, yPos);
    alpha *= edgeFade;

    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function createTerrainConformingLane(widthSegs = 4, lengthSegs = 12): TerrainConformingLane {
  const vertexCount = (lengthSegs + 1) * (widthSegs + 1);
  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const baseUV = new Float32Array(vertexCount * 2);
  const indices: number[] = [];

  let ptr = 0;
  for (let li = 0; li <= lengthSegs; li++) {
    const v = li / lengthSegs;
    for (let wi = 0; wi <= widthSegs; wi++) {
      const u = wi / widthSegs;
      positions[ptr * 3] = 0;
      positions[ptr * 3 + 1] = 0;
      positions[ptr * 3 + 2] = 0;
      uvs[ptr * 2] = u;
      uvs[ptr * 2 + 1] = v;
      baseUV[ptr * 2] = u;
      baseUV[ptr * 2 + 1] = v;
      ptr++;
    }
  }

  const stride = widthSegs + 1;
  for (let li = 0; li < lengthSegs; li++) {
    for (let wi = 0; wi < widthSegs; wi++) {
      const a = li * stride + wi;
      const b = a + 1;
      const c = (li + 1) * stride + wi;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);

  return { geometry, baseUV, vertexCount };
}

function conformLaneToTerrain(
  lane: TerrainConformingLane,
  originX: number,
  originZ: number,
  dirX: number,
  dirZ: number,
  width: number,
  length: number,
  getGroundHeight: (x: number, z: number) => number,
  heightOffset = 0.16,
): void {
  const posAttr = lane.geometry.attributes.position as THREE.BufferAttribute;
  const arr = posAttr.array as Float32Array;
  const base = lane.baseUV;
  const count = lane.vertexCount;
  const rightX = -dirZ;
  const rightZ = dirX;

  for (let i = 0; i < count; i++) {
    const u = base[i * 2] - 0.5;
    const v = base[i * 2 + 1];
    const wx = originX + dirX * (v * length) + rightX * (u * width);
    const wz = originZ + dirZ * (v * length) + rightZ * (u * width);
    const wy = getGroundHeight(wx, wz) + heightOffset;
    const p3 = i * 3;
    arr[p3] = wx;
    arr[p3 + 1] = wy;
    arr[p3 + 2] = wz;
  }
  posAttr.needsUpdate = true;
}

function createLaneTelegraphMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uProgress: { value: 0 },
      uTime: { value: 0 },
      uOpacity: { value: 1 },
      uOuterColor: { value: COLOR_DANGER_OUTER.clone() },
      uFillColor: { value: COLOR_DANGER_FILL.clone() },
      uChargeColor: { value: COLOR_DANGER_CHARGE.clone() },
    },
    vertexShader: LANE_TELEGRAPH_VERT,
    fragmentShader: LANE_TELEGRAPH_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

export class EnemyManager implements IEnemyManager {
  private readonly scene: THREE.Scene;
  private readonly getGroundHeight: (x: number, z: number) => number;
  private readonly getObstacles?: () => readonly WorldObstacle[];
  private readonly res: SharedEnemyResources;
  private readonly instanced: InstancedEnemyRenderer;

  private nextId = 1;
  private aliveCount = 0;
  private records: EnemyRecord[] = [];
  private recordById = new Map<number, EnemyRecord>();
  private instancesView: EnemyInstance[] = [];
  private recordPool: EnemyRecord[] = [];

  private projectilePool: PooledProjectile[] = [];
  private projectileCursor = 0;
  private deathPuffPool: DeathPuffSlot[] = [];
  private deathPuffCursor = 0;
  private jellyDropPool: JellyDropSlot[] = [];
  private jellyDropCursor = 0;
  private shockwavePool: ShockwaveRing[] = [];
  private shockwaveCursor = 0;

  // Pre-allocated zero-allocation boss telegraph pools (disposed cleanly in dispose())
  private bossDiscPool: BossDiscSlot[] = [];
  private bossLanePool: BossLaneSlot[] = [];
  private bossLaserPool: BossLaserSlot[] = [];
  private pulseDomePool: PulseDomeSlot[] = [];
  private crackDecalPool: CrackDecalSlot[] = [];
  private pulseDomeGeo!: THREE.SphereGeometry;
  private readonly vfxGroup = new THREE.Group();
  private readonly vfxOptions: EnemyVfxOptions;

  // Reused spatial hash grid & bucket pool for zero-alloc O(N) separation
  private spatialGrid = new Map<number, EnemyRecord[]>();
  private spatialBucketPool: EnemyRecord[][] = [];
  private spatialBucketUsed = 0;
  private damageSnapshot: EnemyRecord[] = [];

  // Pre-allocated hit-result ring buffer & area result list (zero per-hit allocations)
  private hitResultPool: EnemyHitResult[] = [];
  private hitResultCursor = 0;
  private damageAreaResults: EnemyHitResult[] = [];

  private laserBeamGeo: THREE.CylinderGeometry;
  private bloodMoonIntensity = 0;
  private lastElapsed = 0;
  private isUpdating = false;

  constructor(
    scene: THREE.Scene,
    getGroundHeight: (x: number, z: number) => number,
    getObstacles?: () => readonly WorldObstacle[],
    vfxOptions: EnemyVfxOptions = {},
  ) {
    this.scene = scene;
    this.getGroundHeight = getGroundHeight;
    this.getObstacles = getObstacles;
    this.vfxOptions = vfxOptions;
    this.vfxGroup.name = 'EnemyVFXGroup';
    this.scene.add(this.vfxGroup);
    this.res = createSharedEnemyResources();
    this.instanced = new InstancedEnemyRenderer(scene, this.res, vfxOptions.depthUniforms);

    // 16-segment open cylinder aligned along +Y for smooth analytical view-angle pinch & double-helix Guardian laser
    this.laserBeamGeo = new THREE.CylinderGeometry(1, 1, 1, 16, 1, true);
    this.pulseDomeGeo = new THREE.SphereGeometry(1, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.56);

    const defaultMesh = this.instanced.getBodyMesh('chuchuBlue');

    // Pre-allocate EnemyRecord + EnemyInstance pool for zero-alloc spawning in 300+ swarms
    for (let i = 0; i < RECORD_POOL_INITIAL; i++) {
      this.recordPool.push(this.createBlankRecord(defaultMesh));
    }

    // Pre-allocate Wizzrobe projectile pool (rendered via InstancedEnemyRenderer)
    for (let i = 0; i < WIZZ_PROJ_POOL_SIZE; i++) {
      this.projectilePool.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rotX: 0,
        rotY: 0,
        radius: 0.42,
        damage: 16,
        life: 0,
        sourceKind: 'wizzrobe',
      });
    }

    // Pre-allocate pure-data death puff pool (rendered via 2 shared InstancedMeshes)
    for (let i = 0; i < DEATH_PUFF_POOL_SIZE; i++) {
      const particles: DeathPuffParticleData[] = [];
      for (let j = 0; j < DEATH_PUFF_MAX_PARTICLES; j++) {
        particles.push({
          active: false,
          x: 0,
          y: 0,
          z: 0,
          vx: 0,
          vy: 0,
          vz: 0,
          baseScale: 0.45,
        });
      }
      this.deathPuffPool.push({
        active: false,
        particles,
        ringX: 0,
        ringGroundY: 0,
        ringZ: 0,
        puffR: 1,
        puffG: 1,
        puffB: 1,
        ringR: 1,
        ringG: 1,
        ringB: 1,
        age: 0,
        maxAge: 0.42,
        scale: 1,
      });
    }

    // Pre-allocate pure-data Chuchu jelly splat pool (rendered via 1 shared InstancedMesh)
    for (let i = 0; i < JELLY_DROP_POOL_SIZE; i++) {
      this.jellyDropPool.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        color: COLOR_JELLY_BLUE.clone(),
        age: 0,
        maxAge: 0.8,
        baseScale: 1,
        bounced: false,
        settled: false,
        squashTimer: -1,
      });
    }

    // Pre-allocate hit-result pool (zero allocations on hit/AoE)
    const dummyInst = this.recordPool[0].instance;
    for (let i = 0; i < HIT_RESULT_POOL_SIZE; i++) {
      this.hitResultPool.push({
        enemy: dummyInst,
        actualDamage: 0,
        killed: false,
        isCrit: false,
        hitPos: new THREE.Vector3(),
      });
    }

    // Pre-allocate zero-allocation boss telegraph & shockwave pools
    for (let i = 0; i < BOSS_DISC_POOL_SIZE; i++) {
      const disc = createTerrainConformingDisc(36, 8, 0.0);
      const mat = createDangerTelegraphMaterial({
        outerColor: 0xff5a00,
        fillColor: 0xff7a00,
        chargeColor: 0xffaa22,
      });
      const mesh = new THREE.Mesh(disc.geometry, mat);
      mesh.renderOrder = 3;
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.vfxGroup.add(mesh);
      this.bossDiscPool.push({ inUse: false, disc, mesh, mat });
    }

    for (let i = 0; i < BOSS_LANE_POOL_SIZE; i++) {
      const lane = createTerrainConformingLane(4, 12);
      const mat = createLaneTelegraphMaterial();
      const mesh = new THREE.Mesh(lane.geometry, mat);
      mesh.renderOrder = 3;
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.vfxGroup.add(mesh);
      this.bossLanePool.push({ inUse: false, lane, mesh, mat });
    }

    for (let i = 0; i < BOSS_LASER_POOL_SIZE; i++) {
      const beamMat = createGuardianLaserMaterial(vfxOptions.depthUniforms);
      const beamMesh = new THREE.Mesh(this.laserBeamGeo, beamMat);
      beamMesh.renderOrder = 4;
      beamMesh.frustumCulled = false;
      beamMesh.visible = false;
      this.vfxGroup.add(beamMesh);

      const reticleDisc = createTerrainConformingDisc(28, 5, 0.0);
      const reticleMat = createGuardianReticleMaterial();
      const reticleMesh = new THREE.Mesh(reticleDisc.geometry, reticleMat);
      reticleMesh.renderOrder = 3;
      reticleMesh.frustumCulled = false;
      reticleMesh.visible = false;
      this.vfxGroup.add(reticleMesh);

      this.bossLaserPool.push({
        inUse: false,
        beamMesh,
        beamMat,
        reticleDisc,
        reticleMesh,
        reticleMat,
      });
    }

    for (let i = 0; i < BOSS_SHOCKWAVE_POOL_SIZE; i++) {
      const disc = createTerrainConformingDisc(28, 2, 0.78);
      const mat = new THREE.MeshBasicMaterial({
        color: 0xff7a00,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const mesh = new THREE.Mesh(disc.geometry, mat);
      mesh.renderOrder = 4;
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.vfxGroup.add(mesh);
      this.shockwavePool.push({
        active: false,
        disc,
        mesh,
        mat,
        centerX: 0,
        centerZ: 0,
        age: 0,
        maxAge: 0.45,
        maxRadius: 4,
      });
    }

    for (let i = 0; i < 2; i++) {
      const mat = createEtchedPulseDomeMaterial(vfxOptions.depthUniforms);
      const mesh = new THREE.Mesh(this.pulseDomeGeo, mat);
      mesh.renderOrder = 4;
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.vfxGroup.add(mesh);
      this.pulseDomePool.push({
        active: false,
        mesh,
        mat,
        centerX: 0,
        centerY: 0,
        centerZ: 0,
        age: 0,
        maxAge: 0.56,
        maxRadius: 8.6,
      });

      const crackDisc = createTerrainConformingDisc(32, 6, 0.0);
      const crackMat = createSeismicCrackMaterial();
      const crackMesh = new THREE.Mesh(crackDisc.geometry, crackMat);
      crackMesh.renderOrder = 2;
      crackMesh.frustumCulled = false;
      crackMesh.visible = false;
      this.vfxGroup.add(crackMesh);
      this.crackDecalPool.push({
        active: false,
        disc: crackDisc,
        mesh: crackMesh,
        mat: crackMat,
        age: 0,
        maxAge: 1.65,
      });
    }
  }

  public getVfxGroup(): THREE.Group {
    return this.vfxGroup;
  }

  private createBlankRecord(placeholderMesh: THREE.Object3D): EnemyRecord {
    const instance: EnemyInstance = {
      id: 0,
      kind: 'chuchuBlue',
      isBoss: false,
      isElite: false,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      radius: 0.62,
      hp: 0,
      maxHp: 0,
      speed: 3,
      damage: 10,
      xpValue: 5,
      knockback: new THREE.Vector3(),
      hitFlash: 0,
      alive: false,
      mesh: placeholderMesh,
    };
    return {
      instance,
      rig: null,
      bucketId: null,
      baseScale: 1,
      animPhase: 0,
      animSpeedScale: 1,
      animClock: 0,
      blinkTimer: 2.5,
      blinkProgress: -1,
      blinkVal: 0,
      staggerVal: 0,
      staggerVel: 0,
      staggerSlowTimer: 0,
      moveBlend: 1,
      hoverHeight: 0,
      knockbackResist: 0,
      deathColor: 0x38c9ff,
      facingAngle: 0,
      attackCooldown: 2,
      meleeState: 'chase',
      meleeTimer: 0,
      meleeCooldown: 0,
      strikeHitApplied: false,
      strikeDirX: 0,
      strikeDirZ: 1,
      attackPose: 0,
      castRecoilTimer: 0,
      kbVelX: 0,
      kbVelZ: 0,
      kbTimer: 1,
      kbDuration: 0.2,
      squashTimer: -1,
      squashDuration: 0.16,
      squashIntensity: 1,
      squashY: 1,
      squashXZ: 1,
      dying: false,
      deathTimer: 0,
      deathDuration: 0.17,
      deathLiftY: 0,
      hinoxState: 'idle',
      hinoxNextAttack: 'slam',
      hinoxTimer: 0,
      chargeDirX: 0,
      chargeDirZ: 1,
      chargeHitApplied: false,
      discSlot: null,
      laneSlot: null,
      guardianState: 'idle',
      guardianNextAttack: 'laser',
      guardianTimer: 0,
      laserTarget: new THREE.Vector3(),
      laserSlot: null,
      laserHitApplied: false,
      bossStompPhase: 0,
      bossLeftArmX: 0,
      bossLeftArmXVel: 0,
      bossRightArmX: -0.35,
      bossRightArmXVel: 0,
      bossLeftLegX: 0,
      bossLeftLegXVel: 0,
      bossRightLegX: 0,
      bossRightLegXVel: 0,
      bossBodyPitch: 0.06,
      bossBodyPitchVel: 0,
      bossBodyRoll: 0,
      bossBodyRollVel: 0,
      bossBodyY: 0,
      bossBodyYVel: 0,
      bossHeadYaw: 0,
      bossHeadYawVel: 0,
      bossLegAmp: 1,
      bossLegAmpVel: 0,
      bossStaggerPitch: 0,
      bossStaggerPitchVel: 0,
    };
  }

  public setBloodMoonIntensity(intensity: number): void {
    const bm = Number.isFinite(intensity) ? Math.max(0, Math.min(1, intensity)) : 0;
    this.bloodMoonIntensity = bm;
    this.res.setBloodMoonIntensity(bm);
  }

  public setLighting(
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    ambientColor: THREE.Color,
  ): void {
    this.res.setLighting(sunDir, sunColor, ambientColor);
  }

  public spawnEnemy(
    kind: EnemyKind,
    pos: THREE.Vector3,
    options?: {
      isElite?: boolean;
      isBoss?: boolean;
      hpMult?: number;
      speedMult?: number;
      damageMult?: number;
    },
  ): EnemyInstance {
    const base = ENEMY_BASE_STATS[kind];
    const isBoss = Boolean(options?.isBoss || base.isBossDefault);
    const isElite = Boolean(options?.isElite && !isBoss);

    const hpMult = (options?.hpMult ?? 1) * (isElite ? 2.4 : 1);
    const speedMult = (options?.speedMult ?? 1) * (isElite ? 1.12 : 1);
    const damageMult = (options?.damageMult ?? 1) * (isElite ? 1.35 : 1);

    const groundY = this.getGroundHeight(pos.x, pos.z);
    const bucketId = isBoss ? null : getInstancedBucketId(kind, isElite);

    let rig: EnemyRig | null = null;
    let meshRef: THREE.Object3D;
    let baseScale = isElite ? 1.24 : 1.0;

    if (bucketId !== null) {
      meshRef = this.instanced.getBodyMesh(bucketId);
    } else {
      rig = createEnemyRig(kind, this.res, { isElite, isBoss });
      rig.root.position.set(pos.x, groundY, pos.z);
      this.scene.add(rig.root);
      meshRef = rig.root;
      baseScale = rig.visualRoot.scale.x;
    }

    const record =
      this.recordPool.length > 0
        ? this.recordPool.pop()!
        : this.createBlankRecord(meshRef);

    const maxHp = Math.round(base.hp * hpMult);
    const inst = record.instance;
    inst.id = this.nextId++;
    inst.kind = kind;
    inst.isBoss = isBoss;
    inst.isElite = isElite;
    inst.pos.set(pos.x, groundY, pos.z);
    inst.vel.set(0, 0, 0);
    inst.radius = base.radius * (isElite ? 1.2 : 1);
    inst.hp = maxHp;
    inst.maxHp = maxHp;
    inst.speed = base.speed * speedMult;
    inst.damage = Math.round(base.damage * damageMult);
    inst.xpValue = Math.round(base.xpValue * (isElite ? 2.5 : 1));
    inst.knockback.set(0, 0, 0);
    inst.hitFlash = 0;
    inst.alive = true;
    inst.mesh = meshRef;

    record.rig = rig;
    record.bucketId = bucketId;
    record.baseScale = baseScale;
    record.animPhase = rng() * Math.PI * 2;
    record.animSpeedScale = 0.86 + rng() * 0.30;
    record.animClock = rng() * 37.0;
    record.blinkTimer = 0.8 + rng() * 4.0;
    record.blinkProgress = -1;
    record.blinkVal = 0;
    record.staggerVal = 0;
    record.staggerVel = 0;
    record.staggerSlowTimer = 0;
    record.moveBlend = 1;
    record.hoverHeight = base.hoverHeight;
    record.knockbackResist = isElite ? Math.min(0.65, base.knockbackResist + 0.25) : base.knockbackResist;
    record.deathColor = base.deathColor;
    record.facingAngle = 0;
    record.attackCooldown = kind === 'wizzrobe' ? 1.8 + rng() * 1.4 : kind === 'hinox' ? 1.4 : 1.5;
    record.meleeState = 'chase';
    record.meleeTimer = 0;
    record.meleeCooldown = 0.25 + rng() * 0.4;
    record.strikeHitApplied = false;
    record.strikeDirX = 0;
    record.strikeDirZ = 1;
    record.attackPose = 0;
    record.castRecoilTimer = 0;
    record.kbVelX = 0;
    record.kbVelZ = 0;
    record.kbTimer = 1;
    record.kbDuration = 0.2;
    record.squashTimer = -1;
    record.squashDuration = 0.16;
    record.squashIntensity = 1;
    record.squashY = 1;
    record.squashXZ = 1;
    record.dying = false;
    record.deathTimer = 0;
    record.deathDuration = isBoss ? 0.22 : 0.17;
    record.deathLiftY = 0;
    record.hinoxState = 'idle';
    record.hinoxNextAttack = 'slam';
    record.hinoxTimer = 0;
    record.chargeDirX = 0;
    record.chargeDirZ = 1;
    record.chargeHitApplied = false;
    record.discSlot = null;
    record.laneSlot = null;
    record.guardianState = 'idle';
    record.guardianNextAttack = 'laser';
    record.guardianTimer = 0;
    record.laserTarget.set(0, 0, 0);
    record.laserSlot = null;
    record.laserHitApplied = false;
    record.bossStompPhase = rng() * Math.PI * 2;
    record.bossLeftArmX = 0;
    record.bossLeftArmXVel = 0;
    record.bossRightArmX = -0.35;
    record.bossRightArmXVel = 0;
    record.bossLeftLegX = 0;
    record.bossLeftLegXVel = 0;
    record.bossRightLegX = 0;
    record.bossRightLegXVel = 0;
    record.bossBodyPitch = 0.06;
    record.bossBodyPitchVel = 0;
    record.bossBodyRoll = 0;
    record.bossBodyRollVel = 0;
    record.bossBodyY = 0;
    record.bossBodyYVel = 0;
    record.bossHeadYaw = 0;
    record.bossHeadYawVel = 0;
    record.bossLegAmp = 1;
    record.bossLegAmpVel = 0;
    record.bossStaggerPitch = 0;
    record.bossStaggerPitchVel = 0;

    this.records.push(record);
    this.recordById.set(inst.id, record);
    this.instancesView.push(inst);
    this.aliveCount += 1;

    // Immediately push & commit only the spawned bucket when spawning outside update() (paused/title/debug)
    if (bucketId !== null && !this.isUpdating) {
      this.pushInstancedRecord(record, this.lastElapsed);
      this.instanced.commitSpawned(bucketId, isElite);
    }

    return inst;
  }

  public getEnemies(): readonly EnemyInstance[] {
    return this.instancesView;
  }

  public getActiveCount(): number {
    return this.aliveCount;
  }

  public getActiveBoss(): EnemyInstance | null {
    for (let i = 0; i < this.records.length; i++) {
      const inst = this.records[i].instance;
      if (inst.alive && inst.isBoss) return inst;
    }
    return null;
  }

  private acquireHitResult(
    enemy: EnemyInstance,
    actualDamage: number,
    killed: boolean,
    isCrit: boolean,
  ): EnemyHitResult {
    const slot = this.hitResultPool[this.hitResultCursor];
    this.hitResultCursor = (this.hitResultCursor + 1) % this.hitResultPool.length;
    slot.enemy = enemy;
    slot.actualDamage = actualDamage;
    slot.killed = killed;
    slot.isCrit = isCrit;
    slot.hitPos.set(
      enemy.pos.x,
      enemy.pos.y + Math.max(0.8, enemy.radius * 1.15),
      enemy.pos.z,
    );
    return slot;
  }

  public damageEnemy(
    enemy: EnemyInstance,
    amount: number,
    knockbackDir?: THREE.Vector3,
    knockbackForce = 0,
    isCrit = false,
  ): EnemyHitResult {
    if (!enemy.alive || amount <= 0) {
      return this.acquireHitResult(enemy, 0, false, isCrit);
    }

    const record = this.recordById.get(enemy.id);
    const actualDamage = Math.min(enemy.hp, Math.max(1, Math.round(amount)));
    enemy.hp -= actualDamage;
    // Crisp warm-parchment hit flash (~0.098-0.11s) with dark silhouette contour preserved
    enemy.hitFlash = isCrit ? 0.11 : 0.098;

    if (record) {
      if (enemy.kind === 'hinox') {
        this.res.hinoxHitFlashUniform.value = 1.0;
      } else if (enemy.kind === 'guardian') {
        this.res.guardianHitFlashUniform.value = 1.0;
      } else if (record.rig) {
        this.setHitFlash(record.rig, true);
      }
      // Trigger elastic impact squash-and-stretch (scaleY ~0.72, scaleXZ ~1.22 -> springs back over 0.16s)
      record.squashTimer = 0;
      record.squashDuration = 0.16;
      record.squashIntensity = enemy.isBoss ? 0.48 : isCrit ? 1.18 : 1.0;

      // Directional stagger spring kick + brief 0.14s movement stagger slowdown
      const fwdX = Math.sin(record.facingAngle);
      const fwdZ = Math.cos(record.facingAngle);
      let dirSign = 0.85;
      if (knockbackDir) {
        const kLenSq = knockbackDir.x * knockbackDir.x + knockbackDir.z * knockbackDir.z;
        if (kLenSq > 0.0001) {
          const dot = (knockbackDir.x * fwdX + knockbackDir.z * fwdZ) / Math.sqrt(kLenSq);
          dirSign = -dot;
        }
      }
      const kick = enemy.isBoss ? 7.5 : isCrit ? 17.5 : 13.5;
      record.staggerVel = Math.max(-24, Math.min(24, record.staggerVel + dirSign * kick));
      if (enemy.isBoss) {
        record.bossStaggerPitchVel = Math.max(
          -9.5,
          Math.min(9.5, record.bossStaggerPitchVel + dirSign * (isCrit ? 5.8 : 4.2)),
        );
      } else {
        record.staggerSlowTimer = 0.14;
      }

      // Ease-out knockback impulse respecting boss/elite knockback resistance
      if (knockbackDir && knockbackForce > 0) {
        const effForce = knockbackForce * (1 - record.knockbackResist);
        if (effForce > 0.05) {
          TMP_DIR.copy(knockbackDir);
          TMP_DIR.y = 0;
          const lenSq = TMP_DIR.lengthSq();
          if (lenSq > 0.0001) {
            TMP_DIR.divideScalar(Math.sqrt(lenSq));
            const maxKb = 19.0 * (1 - record.knockbackResist);
            const curX = enemy.knockback.x + TMP_DIR.x * effForce;
            const curZ = enemy.knockback.z + TMP_DIR.z * effForce;
            const mag = Math.hypot(curX, curZ);
            if (mag > maxKb && mag > 0.001) {
              const s = maxKb / mag;
              record.kbVelX = curX * s;
              record.kbVelZ = curZ * s;
            } else {
              record.kbVelX = curX;
              record.kbVelZ = curZ;
            }
            record.kbTimer = 0;
            record.kbDuration = enemy.isBoss ? 0.14 : 0.21;
            enemy.knockback.set(record.kbVelX, 0, record.kbVelZ);
          }
        }
      }
    }

    let killed = false;
    if (enemy.hp <= 0) {
      enemy.hp = 0;
      enemy.alive = false;
      this.aliveCount = Math.max(0, this.aliveCount - 1);
      killed = true;
      if (record && !record.dying) {
        // Begin death anticipation phase (~0.17s swell/squash-up + bright flash recoil -> pop!)
        record.dying = true;
        record.deathTimer = 0;
        record.deathDuration = enemy.isBoss ? 0.22 : 0.17;
        record.deathLiftY = 0;
        enemy.hitFlash = 0.16;
        if (enemy.kind === 'hinox') {
          this.res.hinoxHitFlashUniform.value = 0.85;
        } else if (enemy.kind === 'guardian') {
          this.res.guardianHitFlashUniform.value = 0.85;
        } else if (record.rig) {
          this.setHitFlash(record.rig, true);
        }
        this.releaseBossTelegraphs(record);
        // Guarantee crisp slight recoil on death even if hit had minimal knockback
        const curKb = Math.hypot(record.kbVelX, record.kbVelZ);
        if (curKb < 2.2 && !enemy.isBoss) {
          record.kbVelX = -Math.sin(record.facingAngle) * 3.8;
          record.kbVelZ = -Math.cos(record.facingAngle) * 3.8;
          record.kbTimer = 0;
          record.kbDuration = 0.14;
        }
      }
    }

    return this.acquireHitResult(enemy, actualDamage, killed, isCrit);
  }

  public damageArea(
    center: THREE.Vector3,
    radius: number,
    amount: number,
    knockbackForce = 0,
    isCrit = false,
  ): EnemyHitResult[] {
    this.damageAreaResults.length = 0;
    this.damageSnapshot.length = 0;
    for (let i = 0; i < this.records.length; i++) {
      this.damageSnapshot.push(this.records[i]);
    }
    for (let i = 0; i < this.damageSnapshot.length; i++) {
      const rec = this.damageSnapshot[i];
      const e = rec.instance;
      if (!e.alive) continue;
      const dx = e.pos.x - center.x;
      const dz = e.pos.z - center.z;
      const hitDist = radius + e.radius;
      if (dx * dx + dz * dz <= hitDist * hitDist) {
        TMP_VEC.set(dx, 0, dz);
        this.damageAreaResults.push(this.damageEnemy(e, amount, TMP_VEC, knockbackForce, isCrit));
      }
    }
    this.damageSnapshot.length = 0;
    return this.damageAreaResults;
  }

  public clearAll(): void {
    for (let i = this.records.length - 1; i >= 0; i--) {
      const rec = this.records[i];
      this.cleanupRecordVisuals(rec);
      rec.instance.alive = false;
      this.recordPool.push(rec);
    }
    this.records.length = 0;
    this.recordById.clear();
    this.instancesView.length = 0;
    this.aliveCount = 0;

    for (let i = 0; i < this.projectilePool.length; i++) {
      this.projectilePool[i].active = false;
    }

    for (let i = 0; i < this.deathPuffPool.length; i++) {
      this.deathPuffPool[i].active = false;
    }

    for (let i = 0; i < this.jellyDropPool.length; i++) {
      this.jellyDropPool[i].active = false;
    }

    for (let i = 0; i < this.shockwavePool.length; i++) {
      this.shockwavePool[i].active = false;
      this.shockwavePool[i].mesh.visible = false;
    }

    for (let i = 0; i < this.bossDiscPool.length; i++) {
      this.bossDiscPool[i].inUse = false;
      this.bossDiscPool[i].mesh.visible = false;
    }
    for (let i = 0; i < this.bossLanePool.length; i++) {
      this.bossLanePool[i].inUse = false;
      this.bossLanePool[i].mesh.visible = false;
    }
    for (let i = 0; i < this.bossLaserPool.length; i++) {
      this.bossLaserPool[i].inUse = false;
      this.bossLaserPool[i].beamMesh.visible = false;
      this.bossLaserPool[i].reticleMesh.visible = false;
    }
    for (let i = 0; i < this.pulseDomePool.length; i++) {
      this.pulseDomePool[i].active = false;
      this.pulseDomePool[i].mesh.visible = false;
    }
    for (let i = 0; i < this.crackDecalPool.length; i++) {
      this.crackDecalPool[i].active = false;
      this.crackDecalPool[i].mesh.visible = false;
    }

    this.res.hinoxHitFlashUniform.value = 0;
    this.res.guardianHitFlashUniform.value = 0;
    this.instanced.clearAll();
  }

  public update(
    dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    playerRadius: number,
    callbacks: EnemyUpdateCallbacks,
  ): void {
    const clampedDt = Math.min(dt, 0.05);
    this.lastElapsed = elapsed;
    this.res.setTime(elapsed);

    let maxHinoxFlash = 0;
    let maxGuardianFlash = 0;

    this.isUpdating = true;
    try {
    this.instanced.beginFrame();

    // 1. Rebuild spatial hash grid for O(N) enemy separation using pooled bucket arrays
    this.spatialGrid.clear();
    this.spatialBucketUsed = 0;
    for (let i = 0; i < this.records.length; i++) {
      const rec = this.records[i];
      if (!rec.instance.alive) continue;
      const cx = Math.floor(rec.instance.pos.x / CELL_SIZE);
      const cz = Math.floor(rec.instance.pos.z / CELL_SIZE);
      const key = ((cx + 32768) << 16) ^ (cz + 32768);
      let bucket = this.spatialGrid.get(key);
      if (!bucket) {
        if (this.spatialBucketUsed < this.spatialBucketPool.length) {
          bucket = this.spatialBucketPool[this.spatialBucketUsed++];
          bucket.length = 0;
        } else {
          bucket = [];
          this.spatialBucketPool.push(bucket);
          this.spatialBucketUsed++;
        }
        this.spatialGrid.set(key, bucket);
      }
      bucket.push(rec);
    }

    const obstacles = this.getObstacles ? this.getObstacles() : null;

    // 2. Update every active & dying enemy (iterate backwards so popping dying enemies is swap-pop safe)
    for (let i = this.records.length - 1; i >= 0; i--) {
      const rec = this.records[i];
      const e = rec.instance;

      // Death anticipation (~0.17s swell/squash-up + bright flash recoil) -> POP -> particles + puff ring + Chuchu jelly splat
      if (rec.dying) {
        rec.deathTimer += clampedDt;
        const p = Math.min(1, rec.deathTimer / Math.max(0.01, rec.deathDuration));
        rec.moveBlend = 0;
        rec.attackPose *= Math.exp(-12 * clampedDt);
        const omega = 18.0;
        const stagForce = -omega * omega * rec.staggerVal - 2.0 * omega * rec.staggerVel;
        rec.staggerVel += stagForce * clampedDt;
        rec.staggerVal = Math.max(-1.1, Math.min(1.1, rec.staggerVal + rec.staggerVel * clampedDt));

        // Gentle recoil slide during anticipation
        if (rec.kbTimer < rec.kbDuration) {
          rec.kbTimer += clampedDt;
          const u = Math.min(1, rec.kbTimer / Math.max(0.01, rec.kbDuration));
          const rem = 1 - u;
          const easeOut = rem * rem * (0.35 + 0.65 * rem);
          e.pos.x += rec.kbVelX * easeOut * clampedDt;
          e.pos.z += rec.kbVelZ * easeOut * clampedDt;
          e.pos.y = this.getGroundHeight(e.pos.x, e.pos.z);
          if (rec.rig) {
            rec.rig.root.position.set(e.pos.x, e.pos.y, e.pos.z);
          }
        }

        // Crisp squash-down recoil (0..0.42) -> explosive swell-up right before popping (0.42..1.0)
        let sy: number;
        let sxz: number;
        if (p < 0.42) {
          const q = p / 0.42;
          sy = 1.0 - 0.24 * q;
          sxz = 1.0 + 0.22 * q;
        } else {
          const q = (p - 0.42) / 0.58;
          sy = 0.76 + 0.64 * q;
          sxz = 1.22 + 0.16 * q;
          rec.deathLiftY += q * 0.18 * clampedDt * 8.0;
        }
        rec.squashY = sy;
        rec.squashXZ = sxz;

        if (rec.deathTimer >= rec.deathDuration) {
          TMP_VEC.set(e.pos.x, e.pos.y + Math.max(0.55, e.radius * 0.9), e.pos.z);
          this.spawnDeathPuff(TMP_VEC, rec.deathColor, e.isBoss ? 2.4 : e.isElite ? 1.35 : 1.0, e.kind);
          if (e.kind === 'chuchuBlue' || e.kind === 'chuchuFire' || e.kind === 'chuchuElectric') {
            this.spawnChuchuJellySplat(e.pos, e.kind, e.isElite ? 1.22 : 1.0);
          }
          this.removeRecordAt(i);
          continue;
        }

        if (rec.rig) {
          if (p >= 0.42) {
            rec.rig.bodyGroup.position.y = rec.deathLiftY;
          }
          rec.rig.visualRoot.scale.set(rec.baseScale * sxz, rec.baseScale * sy, rec.baseScale * sxz);
          if (e.kind === 'hinox') {
            maxHinoxFlash = Math.max(maxHinoxFlash, 0.85);
          } else if (e.kind === 'guardian') {
            maxGuardianFlash = Math.max(maxGuardianFlash, 0.85);
          } else {
            this.setHitFlash(rec.rig, true);
          }
        }

        if (rec.bucketId !== null) {
          this.pushInstancedRecord(rec, elapsed);
        }
        continue;
      }

      if (!e.alive) continue;

      // Hit-flash countdown
      if (e.hitFlash > 0) {
        e.hitFlash -= clampedDt;
        if (e.hitFlash <= 0) {
          e.hitFlash = 0;
          if (rec.rig && e.kind !== 'hinox' && e.kind !== 'guardian') {
            this.setHitFlash(rec.rig, false);
          }
        }
      }
      if (e.kind === 'hinox' && e.hitFlash > 0) {
        maxHinoxFlash = Math.max(maxHinoxFlash, Math.min(1, e.hitFlash / 0.08));
      } else if (e.kind === 'guardian' && e.hitFlash > 0) {
        maxGuardianFlash = Math.max(maxGuardianFlash, Math.min(1, e.hitFlash / 0.08));
      }

      // Per-enemy independent eye blink (every 2.0..5.2s, 0.13s duration)
      if (rec.blinkProgress >= 0) {
        rec.blinkProgress += clampedDt / 0.13;
        if (rec.blinkProgress >= 1) {
          rec.blinkProgress = -1;
          rec.blinkVal = 0;
          rec.blinkTimer = 2.0 + rng() * 3.2;
        } else {
          const bp = rec.blinkProgress;
          rec.blinkVal = bp < 0.38 ? bp / 0.38 : 1 - (bp - 0.38) / 0.62;
        }
      } else {
        rec.blinkTimer -= clampedDt;
        if (rec.blinkTimer <= 0) {
          rec.blinkProgress = 0;
        }
      }

      // Critically-damped directional hit-stagger spring (omega = 18.0)
      if (rec.staggerVal !== 0 || rec.staggerVel !== 0) {
        const omega = 18.0;
        const force = -omega * omega * rec.staggerVal - 2.0 * omega * rec.staggerVel;
        rec.staggerVel += force * clampedDt;
        rec.staggerVal = Math.max(-1.1, Math.min(1.1, rec.staggerVal + rec.staggerVel * clampedDt));
        if (Math.abs(rec.staggerVal) < 0.002 && Math.abs(rec.staggerVel) < 0.01) {
          rec.staggerVal = 0;
          rec.staggerVel = 0;
        }
      }

      const toPlayerX = playerPos.x - e.pos.x;
      const toPlayerZ = playerPos.z - e.pos.z;
      const distSq = toPlayerX * toPlayerX + toPlayerZ * toPlayerZ;
      const dist = Math.sqrt(distSq) || 0.001;
      const dirX = toPlayerX / dist;
      const dirZ = toPlayerZ / dist;

      // Determine movement speed modifier by AI behavior
      let moveScale = 1.0;
      let moveX = dirX;
      let moveZ = dirZ;

      if (e.kind === 'wizzrobe') {
        // Wizzrobes orbit/prance at medium range (6..11m) while firing elemental orbs
        if (dist < 6.2) {
          moveX = -dirX * 0.45 + -dirZ * 0.7;
          moveZ = -dirZ * 0.45 + dirX * 0.7;
        } else if (dist < 10.5) {
          moveX = -dirZ * 0.75 + dirX * 0.2;
          moveZ = dirX * 0.75 + dirZ * 0.2;
        }
        rec.attackCooldown -= clampedDt;
        if (rec.attackCooldown <= 0 && dist < 19) {
          rec.attackCooldown = 2.6 + rng() * 0.9;
          rec.castRecoilTimer = 0.24;
          rec.attackPose = -0.95;
          this.fireWizzrobeOrb(rec, playerPos);
        }
        let targetPose = 0;
        if (rec.castRecoilTimer > 0) {
          rec.castRecoilTimer = Math.max(0, rec.castRecoilTimer - clampedDt);
          targetPose = -(rec.castRecoilTimer / 0.24);
        } else if (rec.attackCooldown < 0.55 && dist < 19) {
          targetPose = 1 - Math.max(0, rec.attackCooldown) / 0.55;
        }
        rec.attackPose += (targetPose - rec.attackPose) * Math.min(1, clampedDt * 18.0);
      } else if (e.kind === 'keese') {
        moveScale = this.updateMeleeAttack(rec, clampedDt, dist, dirX, dirZ, playerRadius, callbacks);
        if (rec.meleeState === 'strike') {
          moveX = rec.strikeDirX;
          moveZ = rec.strikeDirZ;
        } else {
          // Swooping curved flank bias for Keese swarms
          const swoop = Math.sin(elapsed * 2.8 + rec.animPhase) * 0.45;
          moveX = dirX - dirZ * swoop;
          moveZ = dirZ + dirX * swoop;
          const mLen = Math.hypot(moveX, moveZ) || 1;
          moveX /= mLen;
          moveZ /= mLen;
        }
      } else if (e.kind === 'hinox') {
        moveScale = this.updateHinoxAttack(rec, clampedDt, elapsed, dist, playerPos, playerRadius, callbacks);
        if (rec.hinoxState === 'charge_lunge') {
          moveX = rec.chargeDirX;
          moveZ = rec.chargeDirZ;
        }
      } else if (e.kind === 'guardian') {
        moveScale = this.updateGuardianAttack(rec, clampedDt, elapsed, dist, playerPos, playerRadius, callbacks);
      } else {
        // Boko, Stal-Knight, and Chuchus execute telegraphed melee windup -> strike lunge -> recover
        moveScale = this.updateMeleeAttack(rec, clampedDt, dist, dirX, dirZ, playerRadius, callbacks);
        if (rec.meleeState === 'strike') {
          moveX = rec.strikeDirX;
          moveZ = rec.strikeDirZ;
        }
      }

      // Soft separation from neighbors in spatial hash
      let sepX = 0;
      let sepZ = 0;
      const cx = Math.floor(e.pos.x / CELL_SIZE);
      const cz = Math.floor(e.pos.z / CELL_SIZE);
      for (let gx = cx - 1; gx <= cx + 1; gx++) {
        for (let gz = cz - 1; gz <= cz + 1; gz++) {
          const key = ((gx + 32768) << 16) ^ (gz + 32768);
          const bucket = this.spatialGrid.get(key);
          if (!bucket) continue;
          for (let j = 0; j < bucket.length; j++) {
            const other = bucket[j].instance;
            if (other.id === e.id || !other.alive) continue;
            const ox = e.pos.x - other.pos.x;
            const oz = e.pos.z - other.pos.z;
            const minSep = e.radius + other.radius;
            const oDistSq = ox * ox + oz * oz;
            if (oDistSq > 0.0001 && oDistSq < minSep * minSep) {
              const oDist = Math.sqrt(oDistSq);
              const push = ((minSep - oDist) / minSep) * (e.isBoss ? 1.5 : 4.2);
              sepX += (ox / oDist) * push;
              sepZ += (oz / oDist) * push;
            }
          }
        }
      }

      // Ease-out knockback velocity curve (snappy initial pop -> smooth deceleration)
      if (rec.kbTimer < rec.kbDuration) {
        rec.kbTimer += clampedDt;
        const u = Math.min(1, rec.kbTimer / Math.max(0.01, rec.kbDuration));
        const rem = 1 - u;
        const easeOut = rem * rem * (0.35 + 0.65 * rem);
        e.knockback.x = rec.kbVelX * easeOut;
        e.knockback.z = rec.kbVelZ * easeOut;
      } else {
        e.knockback.x = 0;
        e.knockback.z = 0;
        rec.kbVelX = 0;
        rec.kbVelZ = 0;
      }

      if (rec.staggerSlowTimer > 0) {
        rec.staggerSlowTimer = Math.max(0, rec.staggerSlowTimer - clampedDt);
        moveScale *= 0.28;
      }

      // Integrate velocity + eased knockback
      const prevX = e.pos.x;
      const prevZ = e.pos.z;
      const vx = moveX * e.speed * moveScale + sepX + e.knockback.x;
      const vz = moveZ * e.speed * moveScale + sepZ + e.knockback.z;
      e.vel.set(vx, 0, vz);
      e.pos.x += vx * clampedDt;
      e.pos.z += vz * clampedDt;

      // Resolve world obstacle separation (keeps Hinox & swarm from clipping through stone archway pillars)
      if (obstacles) {
        for (let oi = 0; oi < obstacles.length; oi++) {
          const obs = obstacles[oi];
          const ox = e.pos.x - obs.x;
          const oz = e.pos.z - obs.z;
          const minDist = obs.radius + e.radius * 0.92;
          const oDistSq = ox * ox + oz * oz;
          if (oDistSq < minDist * minDist && oDistSq > 1e-6) {
            const oDist = Math.sqrt(oDistSq);
            const push = minDist - oDist;
            e.pos.x += (ox / oDist) * push;
            e.pos.z += (oz / oDist) * push;
          }
        }
      }

      // Smooth moveBlend from actual obstacle-resolved movement speed (excluding knockback slide)
      // and advance per-enemy animClock (0.35 idle breathing -> 1.0 full stride) so clumped enemies never treadmill
      const moveDispX = e.pos.x - prevX - e.knockback.x * clampedDt;
      const moveDispZ = e.pos.z - prevZ - e.knockback.z * clampedDt;
      const actualMoveSpeed = clampedDt > 1e-5 ? Math.hypot(moveDispX, moveDispZ) / clampedDt : 0;
      const targetMoveBlend = e.speed > 0.05 ? Math.min(1, actualMoveSpeed / (e.speed * 0.85)) : 0;
      rec.moveBlend += (targetMoveBlend - rec.moveBlend) * Math.min(1, clampedDt * 12.0);
      rec.animClock += clampedDt * rec.animSpeedScale * (0.35 + 0.65 * rec.moveBlend);

      // Clamp to terrain height
      const groundY = this.getGroundHeight(e.pos.x, e.pos.z);
      e.pos.y = groundY;

      // Smoothly face player (or locked charge lane during Hinox lunge / melee strike direction)
      const useMeleeStrikeDir =
        rec.meleeState === 'windup' || rec.meleeState === 'strike';
      const faceDirX =
        e.kind === 'hinox' && (rec.hinoxState === 'charge_windup' || rec.hinoxState === 'charge_lunge')
          ? rec.chargeDirX
          : useMeleeStrikeDir
            ? rec.strikeDirX
            : dirX;
      const faceDirZ =
        e.kind === 'hinox' && (rec.hinoxState === 'charge_windup' || rec.hinoxState === 'charge_lunge')
          ? rec.chargeDirZ
          : useMeleeStrikeDir
            ? rec.strikeDirZ
            : dirZ;
      const targetAngle = Math.atan2(faceDirX, faceDirZ);
      let angleDiff = targetAngle - rec.facingAngle;
      while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
      while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
      rec.facingAngle += angleDiff * Math.min(1, clampedDt * (e.isBoss ? 5.5 : 9.0));

      // Elastic impact squash-and-stretch (scaleY ~0.72, scaleXZ ~1.22 -> easeOutBack spring over 0.16s)
      if (rec.squashTimer >= 0) {
        rec.squashTimer += clampedDt;
        const u = Math.min(1, rec.squashTimer / Math.max(0.01, rec.squashDuration));
        const c1 = 1.70158;
        const c3 = c1 + 1;
        const um1 = u - 1;
        const easeOutBack = 1 + c3 * um1 * um1 * um1 + c1 * um1 * um1;
        const remain = 1 - easeOutBack;
        rec.squashY = 1 - 0.28 * rec.squashIntensity * remain;
        rec.squashXZ = 1 + 0.22 * rec.squashIntensity * remain;
        if (u >= 1) {
          rec.squashTimer = -1;
          rec.squashY = 1;
          rec.squashXZ = 1;
        }
      } else {
        rec.squashY = 1;
        rec.squashXZ = 1;
      }

      if (rec.bucketId !== null) {
        // Push instanced enemy + contact shadow + optional elite ring directly into GPU buffers!
        this.pushInstancedRecord(rec, elapsed);
      } else if (rec.rig) {
        // Articulated Boss rig update (Hinox / Guardian)
        rec.rig.root.position.set(e.pos.x, groundY, e.pos.z);
        rec.rig.visualRoot.rotation.y = rec.facingAngle;
        rec.rig.visualRoot.scale.set(
          rec.baseScale * rec.squashXZ,
          rec.baseScale * rec.squashY,
          rec.baseScale * rec.squashXZ,
        );
        this.animateBossRig(rec, clampedDt, elapsed, playerPos);
      }

      // Core body contact damage fallback (0.65 * hitDist for regular enemies so telegraphed melee strikes are dodgeable,
      // while walking straight through a dense swarm still deals contact damage)
      const hitDist = (e.radius + playerRadius) * (e.isBoss ? 1.0 : 0.65);
      if (distSq <= hitDist * hitDist) {
        callbacks.onPlayerHit(e.damage, e.pos, e.kind);
      }
    }

    // Commit smooth boss shader hit-flash uniforms (retains ~35% mottled hide / bronze verdigris shading)
    this.res.hinoxHitFlashUniform.value = maxHinoxFlash;
    this.res.guardianHitFlashUniform.value = maxGuardianFlash;

    // 3. Update pooled Wizzrobe orb projectiles -> push to InstancedEnemyRenderer
    this.updateProjectiles(clampedDt, elapsed, playerPos, playerRadius, callbacks);

    // 4. Update pooled death puffs, Chuchu jelly splats & boss shockwave rings -> push to InstancedEnemyRenderer
    this.updateVfx(clampedDt);

    // 5. Upload dirty instanced buffers & commit exact active instance counts (0 GPU work for unused slots)
    this.instanced.endFrame();
    } finally {
      this.isUpdating = false;
    }
  }

  private pushInstancedRecord(rec: EnemyRecord, elapsed: number): void {
    const bucketId = rec.bucketId;
    if (bucketId === null) return;

    const e = rec.instance;
    const animT = rec.animClock;
    const flash = rec.dying ? 0.82 : e.hitFlash > 0 ? Math.min(1, e.hitFlash / 0.075) : 0.0;

    let extraAnim: number;
    if (e.kind === 'wizzrobe') {
      if (rec.dying) {
        extraAnim = -1.0;
      } else {
        // Imminent cast telegraph: swell staff orb brightly in final 0.55s before firing
        extraAnim = rec.attackCooldown < 0.55 ? 1 - Math.max(0, rec.attackCooldown) / 0.55 : 0.0;
      }
    } else {
      extraAnim = rec.dying ? 0.0 : 1.0;
    }

    const posY = e.pos.y + rec.hoverHeight + rec.deathLiftY;
    this.instanced.pushEnemy(
      bucketId,
      e.pos.x,
      posY,
      e.pos.z,
      rec.facingAngle,
      rec.baseScale,
      flash,
      animT,
      rec.squashY,
      extraAnim,
      rec.squashXZ,
      rec.attackPose,
      rec.staggerVal,
      rec.blinkVal,
      rec.moveBlend,
    );

    // Contact shadow disc (Keese shadow subtly shrinks as it hovers higher)
    const baseStats = ENEMY_BASE_STATS[e.kind];
    let shadowRadius = baseStats.radius * (e.isElite ? 1.32 : 1.18);
    if (e.kind === 'keese') {
      const hover = rec.hoverHeight + Math.sin(animT * 4.2) * (0.20 + 0.14 * rec.moveBlend);
      shadowRadius = Math.max(0.38, e.radius * 1.18 * (1.2 - hover * 0.22));
    }
    this.instanced.pushShadow(e.pos.x, e.pos.y, e.pos.z, shadowRadius);

    // Elite gold ground ring
    if (e.isElite && !rec.dying) {
      this.instanced.pushEliteRing(e.pos.x, e.pos.y, e.pos.z, baseStats.radius * 1.32, elapsed * 1.4);
    }
  }

  private animateBossRig(
    rec: EnemyRecord,
    dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
  ): void {
    const rig = rec.rig;
    if (!rig) return;

    const { animPhase, instance } = rec;

    if (rig.ring) {
      rig.ring.rotation.z = elapsed * 0.9;
    }

    // Update boss hit-stagger pitch spring (shared for Hinox & Guardian)
    stepCritSpring(rec.bossStaggerPitch, rec.bossStaggerPitchVel, 0, 14.0, dt);
    rec.bossStaggerPitch = Math.max(-0.42, Math.min(0.42, _spVal));
    rec.bossStaggerPitchVel = _spVel;

    if (instance.kind === 'hinox') {
      const stompSpeed =
        rec.hinoxState === 'charge_lunge'
          ? 11.5
          : rec.hinoxState === 'charge_windup'
            ? 2.0
            : rec.hinoxState === 'slam_telegraph'
              ? 2.8
              : 4.2;
      rec.bossStompPhase += dt * stompSpeed;
      const swing = Math.sin(rec.bossStompPhase);
      const breathe = Math.sin(elapsed * 2.1 + animPhase);

      let targetBodyY = Math.abs(swing) * 0.16 + breathe * 0.055;
      let targetBodyRoll = swing * 0.08;
      let targetBodyPitch = 0.06 + breathe * 0.03;
      let targetLegAmp = 0.45;
      let targetLeftArmX = -swing * 0.38;
      let targetRightArmX = -0.35 + swing * 0.36;

      if (rec.hinoxState === 'slam_telegraph') {
        const p = Math.min(1, rec.hinoxTimer / 1.05);
        targetLegAmp = 0.16;
        targetBodyY = -0.10 * p + breathe * 0.04;
        targetBodyRoll = swing * 0.03;
        targetLeftArmX = -0.25 - p * 0.55;
        targetRightArmX = -0.35 - p * 2.25;
        targetBodyPitch = -p * 0.24;
      } else if (rec.hinoxState === 'slam_recover') {
        const p = Math.min(1, rec.hinoxTimer / 0.55);
        targetLegAmp = 0.20;
        targetBodyY = (p < 0.35 ? -0.14 : 0.04) + breathe * 0.04;
        targetRightArmX = p < 0.40 ? -0.98 : -0.35;
        targetBodyPitch = p < 0.40 ? 0.32 : 0.06;
      } else if (rec.hinoxState === 'charge_windup') {
        const p = Math.min(1, rec.hinoxTimer / 0.9);
        targetLegAmp = 0.12;
        targetBodyY = -0.14 * p + breathe * 0.03;
        targetBodyRoll = swing * 0.03;
        targetLeftArmX = -0.3 - p * 1.45;
        targetRightArmX = -0.3 - p * 1.45;
        targetBodyPitch = -0.20 * p;
      } else if (rec.hinoxState === 'charge_lunge') {
        targetLegAmp = 0.72;
        targetBodyY = Math.abs(swing) * 0.24;
        targetBodyRoll = swing * 0.09;
        targetLeftArmX = -1.65;
        targetRightArmX = -1.65;
        targetBodyPitch = 0.34;
      } else if (rec.hinoxState === 'charge_recover') {
        const p = Math.min(1, rec.hinoxTimer / 0.52);
        targetLegAmp = 0.22;
        targetRightArmX = -1.15 * (1 - p) - 0.35 * p;
        targetLeftArmX = -0.85 * (1 - p) - swing * 0.38 * p;
        targetBodyPitch = 0.24 * (1 - p) + 0.06 * p;
      }

      stepCritSpring(rec.bossBodyY, rec.bossBodyYVel, targetBodyY, 13.0, dt);
      rec.bossBodyY = _spVal;
      rec.bossBodyYVel = _spVel;

      stepCritSpring(rec.bossBodyRoll, rec.bossBodyRollVel, targetBodyRoll, 13.0, dt);
      rec.bossBodyRoll = _spVal;
      rec.bossBodyRollVel = _spVel;

      stepCritSpring(rec.bossBodyPitch, rec.bossBodyPitchVel, targetBodyPitch, 14.0, dt);
      rec.bossBodyPitch = _spVal;
      rec.bossBodyPitchVel = _spVel;

      stepCritSpring(rec.bossLeftArmX, rec.bossLeftArmXVel, targetLeftArmX, 15.0, dt);
      rec.bossLeftArmX = _spVal;
      rec.bossLeftArmXVel = _spVel;

      stepCritSpring(rec.bossRightArmX, rec.bossRightArmXVel, targetRightArmX, 16.5, dt);
      rec.bossRightArmX = _spVal;
      rec.bossRightArmXVel = _spVel;

      stepCritSpring(rec.bossLeftLegX, rec.bossLeftLegXVel, swing * targetLegAmp, 14.0, dt);
      rec.bossLeftLegX = _spVal;
      rec.bossLeftLegXVel = _spVel;

      stepCritSpring(rec.bossRightLegX, rec.bossRightLegXVel, -swing * targetLegAmp, 14.0, dt);
      rec.bossRightLegX = _spVal;
      rec.bossRightLegXVel = _spVel;

      rig.bodyGroup.position.y = rec.bossBodyY;
      rig.bodyGroup.rotation.z = rec.bossBodyRoll;
      rig.bodyGroup.rotation.x = rec.bossBodyPitch - rec.bossStaggerPitch;
      if (rig.leftLeg && rig.rightLeg) {
        rig.leftLeg.rotation.x = rec.bossLeftLegX;
        rig.rightLeg.rotation.x = rec.bossRightLegX;
      }
      if (rig.leftArm) {
        rig.leftArm.rotation.x = rec.bossLeftArmX;
      }
      if (rig.rightArm) {
        rig.rightArm.rotation.x = rec.bossRightArmX;
      }
      if (rig.hinoxEye) {
        rig.hinoxEye.scale.y = 0.34 * (1 - 0.92 * rec.blinkVal);
      }
    } else if (instance.kind === 'guardian') {
      const moving = rec.guardianState === 'idle';
      const targetLegAmp = moving ? 1.0 : 0.14;
      stepCritSpring(rec.bossLegAmp, rec.bossLegAmpVel, targetLegAmp, 8.5, dt);
      rec.bossLegAmp = Math.max(0.08, _spVal);
      rec.bossLegAmpVel = _spVel;

      rec.bossStompPhase += dt * (1.5 + 4.9 * rec.bossLegAmp);
      const gait = rec.bossStompPhase;

      let targetBodyY = Math.sin(gait * 2) * (0.04 + 0.08 * rec.bossLegAmp);
      if (rec.guardianState === 'pulse_telegraph') {
        const p = Math.min(1, rec.guardianTimer / 1.05);
        targetBodyY = -0.34 * p + Math.sin(elapsed * 26) * 0.03 * p;
      } else if (rec.guardianState === 'pulse_recover') {
        const p = Math.min(1, rec.guardianTimer / 0.55);
        targetBodyY = 0.12 * (1 - p);
      } else if (rec.guardianState === 'laser_firing') {
        const p = Math.min(1, rec.guardianTimer / 0.42);
        targetBodyY = -0.10 * (1 - p);
      }

      stepCritSpring(rec.bossBodyY, rec.bossBodyYVel, targetBodyY, 12.0, dt);
      rec.bossBodyY = _spVal;
      rec.bossBodyYVel = _spVel;

      rig.bodyGroup.position.y = rec.bossBodyY;
      rig.bodyGroup.rotation.x = -rec.bossStaggerPitch * 0.55;

      if (rig.guardianHead) {
        const dx = playerPos.x - instance.pos.x;
        const dz = playerPos.z - instance.pos.z;
        const worldAngle = Math.atan2(dx, dz);
        let desiredHeadYaw = worldAngle - rec.facingAngle;
        let diff = desiredHeadYaw - rec.bossHeadYaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        desiredHeadYaw = rec.bossHeadYaw + diff;

        stepCritSpring(rec.bossHeadYaw, rec.bossHeadYawVel, desiredHeadYaw, 10.5, dt);
        rec.bossHeadYaw = _spVal;
        rec.bossHeadYawVel = _spVel;
        rig.guardianHead.rotation.y = rec.bossHeadYaw;
      }

      if (rig.guardianLegs) {
        const amp = rec.bossLegAmp;
        for (let i = 0; i < rig.guardianLegs.length; i++) {
          const leg = rig.guardianLegs[i];
          const phase = gait + leg.phaseOffset;
          const lift = Math.max(0, Math.sin(phase));
          const sweep = Math.cos(phase);
          leg.hip.rotation.y = -leg.baseAngle + sweep * 0.24 * amp;
          leg.upper.rotation.z = lift * 0.32 * amp;
          leg.lower.rotation.z = -lift * 0.28 * amp;
        }
      }
    }
  }

  private updateMeleeAttack(
    rec: EnemyRecord,
    dt: number,
    dist: number,
    dirX: number,
    dirZ: number,
    playerRadius: number,
    callbacks: EnemyUpdateCallbacks,
  ): number {
    const kind = rec.instance.kind;
    let triggerRange = 2.3;
    let windupDur = 0.34;
    let strikeDur = 0.18;
    let recoverDur = 0.30;
    let lungeSpeedMult = 2.6;

    if (kind === 'stalknight') {
      triggerRange = 2.5;
      windupDur = 0.38;
      strikeDur = 0.18;
      recoverDur = 0.32;
      lungeSpeedMult = 2.8;
    } else if (kind === 'chuchuBlue' || kind === 'chuchuFire' || kind === 'chuchuElectric') {
      triggerRange = 2.4;
      windupDur = 0.32;
      strikeDur = 0.22;
      recoverDur = 0.30;
      lungeSpeedMult = 3.2;
    } else if (kind === 'keese') {
      triggerRange = 2.8;
      windupDur = 0.30;
      strikeDur = 0.20;
      recoverDur = 0.28;
      lungeSpeedMult = 3.1;
    }

    if (rec.meleeState === 'chase') {
      rec.meleeCooldown = Math.max(0, rec.meleeCooldown - dt);
      rec.attackPose += (0 - rec.attackPose) * Math.min(1, dt * 16.0);
      if (rec.meleeCooldown <= 0 && dist < triggerRange) {
        rec.meleeState = 'windup';
        rec.meleeTimer = 0;
        rec.strikeHitApplied = false;
        rec.strikeDirX = dirX;
        rec.strikeDirZ = dirZ;
        return kind === 'keese' ? 0.12 : 0.08;
      }
      return 1.0;
    }

    if (rec.meleeState === 'windup') {
      rec.meleeTimer += dt;
      // Track player gently during first 0.08s, then lock strike direction so attacks are dodgeable
      if (rec.meleeTimer < 0.08) {
        const blend = Math.min(1, dt * 10.0);
        const nx = rec.strikeDirX + (dirX - rec.strikeDirX) * blend;
        const nz = rec.strikeDirZ + (dirZ - rec.strikeDirZ) * blend;
        const len = Math.hypot(nx, nz) || 1;
        rec.strikeDirX = nx / len;
        rec.strikeDirZ = nz / len;
      }
      const p = Math.min(1, rec.meleeTimer / windupDur);
      const targetPose = Math.sin(p * Math.PI * 0.5);
      rec.attackPose += (targetPose - rec.attackPose) * Math.min(1, dt * 24.0);
      if (rec.meleeTimer >= windupDur) {
        rec.meleeState = 'strike';
        rec.meleeTimer = 0;
        rec.strikeHitApplied = false;
      }
      return kind === 'keese' ? 0.12 : 0.08;
    }

    if (rec.meleeState === 'strike') {
      rec.meleeTimer += dt;
      const p = Math.min(1, rec.meleeTimer / strikeDur);
      const targetPose = p < 0.45 ? 1 - 2 * (p / 0.45) : -1.0;
      rec.attackPose += (targetPose - rec.attackPose) * Math.min(1, dt * 36.0);

      if (!rec.strikeHitApplied && p >= 0.18) {
        const strikeReach = rec.instance.radius + playerRadius + 0.72;
        if (dist <= strikeReach) {
          rec.strikeHitApplied = true;
          callbacks.onPlayerHit(rec.instance.damage, rec.instance.pos, kind);
        }
      }

      if (rec.meleeTimer >= strikeDur) {
        rec.meleeState = 'recover';
        rec.meleeTimer = 0;
      }
      return lungeSpeedMult * (1 - p * 0.45);
    }

    // recover
    rec.meleeTimer += dt;
    const p = Math.min(1, rec.meleeTimer / recoverDur);
    const targetPose = -(1 - p);
    rec.attackPose += (targetPose - rec.attackPose) * Math.min(1, dt * 20.0);
    if (rec.meleeTimer >= recoverDur) {
      rec.meleeState = 'chase';
      rec.meleeTimer = 0;
      rec.meleeCooldown = 0.55 + rng() * 0.45;
    }
    return 0.18 + 0.35 * p;
  }

  private acquireBossDiscSlot(): BossDiscSlot | null {
    for (let i = 0; i < this.bossDiscPool.length; i++) {
      if (!this.bossDiscPool[i].inUse) {
        this.bossDiscPool[i].inUse = true;
        return this.bossDiscPool[i];
      }
    }
    return null;
  }

  private releaseBossDiscSlot(rec: EnemyRecord): void {
    if (rec.discSlot) {
      rec.discSlot.inUse = false;
      rec.discSlot.mesh.visible = false;
      rec.discSlot = null;
    }
  }

  private acquireBossLaneSlot(): BossLaneSlot | null {
    for (let i = 0; i < this.bossLanePool.length; i++) {
      if (!this.bossLanePool[i].inUse) {
        this.bossLanePool[i].inUse = true;
        return this.bossLanePool[i];
      }
    }
    return null;
  }

  private releaseBossLaneSlot(rec: EnemyRecord): void {
    if (rec.laneSlot) {
      rec.laneSlot.inUse = false;
      rec.laneSlot.mesh.visible = false;
      rec.laneSlot = null;
    }
  }

  private acquireBossLaserSlot(): BossLaserSlot | null {
    for (let i = 0; i < this.bossLaserPool.length; i++) {
      if (!this.bossLaserPool[i].inUse) {
        this.bossLaserPool[i].inUse = true;
        return this.bossLaserPool[i];
      }
    }
    return null;
  }

  private releaseBossLaserSlot(rec: EnemyRecord): void {
    if (rec.laserSlot) {
      rec.laserSlot.inUse = false;
      rec.laserSlot.beamMesh.visible = false;
      rec.laserSlot.reticleMesh.visible = false;
      rec.laserSlot = null;
    }
  }

  private releaseBossTelegraphs(rec: EnemyRecord): void {
    this.releaseBossDiscSlot(rec);
    this.releaseBossLaneSlot(rec);
    this.releaseBossLaserSlot(rec);
  }

  private updateHinoxAttack(
    rec: EnemyRecord,
    dt: number,
    elapsed: number,
    distToPlayer: number,
    playerPos: THREE.Vector3,
    playerRadius: number,
    callbacks: EnemyUpdateCallbacks,
  ): number {
    const SLAM_RADIUS = 6.4;
    const SLAM_WINDUP = 1.05;
    const CHARGE_WINDUP = 0.9;
    const CHARGE_LUNGE_DUR = 0.46;
    const CHARGE_LANE_WIDTH = 3.4;
    const CHARGE_LANE_LENGTH = 11.5;

    if (rec.hinoxState === 'idle') {
      rec.attackCooldown -= dt;
      if (rec.attackCooldown <= 0) {
        const wantSlam = rec.hinoxNextAttack === 'slam';
        if (wantSlam && distToPlayer < 10.5) {
          // (a) Ground Slam: terrain-conforming expanding fiery double-ring telegraph
          rec.hinoxState = 'slam_telegraph';
          rec.hinoxTimer = 0;
          const slot = rec.discSlot ?? this.acquireBossDiscSlot();
          rec.discSlot = slot;
          if (slot) {
            slot.mesh.visible = true;
            slot.mat.uniforms.uOuterColor.value.copy(COLOR_DANGER_OUTER);
            slot.mat.uniforms.uFillColor.value.copy(COLOR_DANGER_FILL);
            slot.mat.uniforms.uChargeColor.value.copy(COLOR_DANGER_CHARGE);
            conformDiscToTerrain(
              slot.disc,
              rec.instance.pos.x,
              rec.instance.pos.z,
              SLAM_RADIUS,
              this.getGroundHeight,
              0.16,
            );
            slot.mat.uniforms.uProgress.value = 0;
            slot.mat.uniforms.uTime.value = elapsed;
            slot.mat.uniforms.uOpacity.value = 0.9;
          }
          return 0.15;
        }

        // (b) Telegraphed Charge / Sweeping Lunge: trigger when queued or when player kites at mid-range
        if ((!wantSlam && distToPlayer < 18.0) || (wantSlam && distToPlayer >= 10.5 && distToPlayer < 18.0 && rec.attackCooldown <= -0.9)) {
          rec.hinoxState = 'charge_windup';
          rec.hinoxTimer = 0;
          rec.chargeHitApplied = false;
          const dx = playerPos.x - rec.instance.pos.x;
          const dz = playerPos.z - rec.instance.pos.z;
          const d = Math.hypot(dx, dz) || 1;
          rec.chargeDirX = dx / d;
          rec.chargeDirZ = dz / d;

          const laneSlot = rec.laneSlot ?? this.acquireBossLaneSlot();
          rec.laneSlot = laneSlot;
          if (laneSlot) {
            laneSlot.mesh.visible = true;
            conformLaneToTerrain(
              laneSlot.lane,
              rec.instance.pos.x,
              rec.instance.pos.z,
              rec.chargeDirX,
              rec.chargeDirZ,
              CHARGE_LANE_WIDTH,
              CHARGE_LANE_LENGTH,
              this.getGroundHeight,
              0.16,
            );
            laneSlot.mat.uniforms.uProgress.value = 0;
            laneSlot.mat.uniforms.uTime.value = elapsed;
            laneSlot.mat.uniforms.uOpacity.value = 0.92;
          }
          return 0.0;
        }
      }
      return 1.0;
    }

    if (rec.hinoxState === 'slam_telegraph') {
      rec.hinoxTimer += dt;
      const t = Math.min(1, rec.hinoxTimer / SLAM_WINDUP);
      const slot = rec.discSlot;
      if (slot) {
        conformDiscToTerrain(
          slot.disc,
          rec.instance.pos.x,
          rec.instance.pos.z,
          SLAM_RADIUS,
          this.getGroundHeight,
          0.16,
        );
        slot.mat.uniforms.uProgress.value = t;
        slot.mat.uniforms.uTime.value = elapsed;
        slot.mat.uniforms.uOpacity.value = 0.88 + t * 0.12;
      }

      if (rec.hinoxTimer >= SLAM_WINDUP) {
        this.releaseBossDiscSlot(rec);
        rec.hinoxState = 'slam_recover';
        rec.hinoxTimer = 0;
        rec.hinoxNextAttack = 'charge';
        rec.attackCooldown = 3.6;

        this.spawnShockwave(rec.instance.pos, SLAM_RADIUS, 0xff5a00, 0.48);
        this.spawnShockwave(rec.instance.pos, SLAM_RADIUS * 0.72, 0xffaa22, 0.34);
        this.spawnSeismicCrack(rec.instance.pos, SLAM_RADIUS * 0.92, 1.65);
        this.vfxOptions.lightPool?.spawnFlash(
          rec.instance.pos.x, rec.instance.pos.y + 1.2, rec.instance.pos.z,
          0xff8830, 15, 16, 0.36,
        );
        this.vfxOptions.onShockwave?.(rec.instance.pos, 0.92, 0.40);
        callbacks.onCameraShake?.(0.62);

        const dx = playerPos.x - rec.instance.pos.x;
        const dz = playerPos.z - rec.instance.pos.z;
        if (dx * dx + dz * dz <= (SLAM_RADIUS + playerRadius) * (SLAM_RADIUS + playerRadius)) {
          callbacks.onPlayerHit(Math.round(rec.instance.damage * 1.25), rec.instance.pos, 'hinox');
        }
      }
      return 0.12;
    }

    if (rec.hinoxState === 'slam_recover') {
      rec.hinoxTimer += dt;
      if (rec.hinoxTimer >= 0.55) {
        rec.hinoxState = 'idle';
        rec.hinoxTimer = 0;
      }
      return 0.2;
    }

    if (rec.hinoxState === 'charge_windup') {
      rec.hinoxTimer += dt;
      const t = Math.min(1, rec.hinoxTimer / CHARGE_WINDUP);

      // Track player gently during first 0.25s, then lock aim cleanly so player can dodge sideways
      if (rec.hinoxTimer < 0.25) {
        const dx = playerPos.x - rec.instance.pos.x;
        const dz = playerPos.z - rec.instance.pos.z;
        const d = Math.hypot(dx, dz) || 1;
        const blend = Math.min(1, dt * 8.0);
        const nx = rec.chargeDirX + (dx / d - rec.chargeDirX) * blend;
        const nz = rec.chargeDirZ + (dz / d - rec.chargeDirZ) * blend;
        const nl = Math.hypot(nx, nz) || 1;
        rec.chargeDirX = nx / nl;
        rec.chargeDirZ = nz / nl;
      }

      const laneSlot = rec.laneSlot;
      if (laneSlot) {
        conformLaneToTerrain(
          laneSlot.lane,
          rec.instance.pos.x,
          rec.instance.pos.z,
          rec.chargeDirX,
          rec.chargeDirZ,
          CHARGE_LANE_WIDTH,
          CHARGE_LANE_LENGTH,
          this.getGroundHeight,
          0.16,
        );
        laneSlot.mat.uniforms.uProgress.value = t;
        laneSlot.mat.uniforms.uTime.value = elapsed;
        laneSlot.mat.uniforms.uOpacity.value = 0.88 + t * 0.12;
      }

      if (rec.hinoxTimer >= CHARGE_WINDUP) {
        this.releaseBossLaneSlot(rec);
        rec.hinoxState = 'charge_lunge';
        rec.hinoxTimer = 0;
        rec.chargeHitApplied = false;
        callbacks.onCameraShake?.(0.32);
      }
      return 0.0;
    }

    if (rec.hinoxState === 'charge_lunge') {
      rec.hinoxTimer += dt;

      if (!rec.chargeHitApplied) {
        const hitR = rec.instance.radius + 0.72 + playerRadius;
        if (distToPlayer <= hitR) {
          rec.chargeHitApplied = true;
          callbacks.onPlayerHit(Math.round(rec.instance.damage * 1.35), rec.instance.pos, 'hinox');
          callbacks.onCameraShake?.(0.64);
        }
      }

      if (rec.hinoxTimer >= CHARGE_LUNGE_DUR) {
        rec.hinoxState = 'charge_recover';
        rec.hinoxTimer = 0;
        rec.hinoxNextAttack = 'slam';
        rec.attackCooldown = 3.8;
        this.spawnShockwave(rec.instance.pos, 4.4, 0xff5a00, 0.42);
        callbacks.onCameraShake?.(0.48);
        return 0.15;
      }

      // Rapid lunging smash (~22.5 m/s along locked charge lane)
      return 22.5 / Math.max(rec.instance.speed, 0.5);
    }

    // charge_recover
    rec.hinoxTimer += dt;
    if (rec.hinoxTimer >= 0.52) {
      rec.hinoxState = 'idle';
      rec.hinoxTimer = 0;
    }
    return 0.18;
  }

  private updateGuardianAttack(
    rec: EnemyRecord,
    dt: number,
    elapsed: number,
    distToPlayer: number,
    playerPos: THREE.Vector3,
    playerRadius: number,
    callbacks: EnemyUpdateCallbacks,
  ): number {
    const LASER_TRACK_DUR = 1.15;
    const LASER_LOCK_DUR = 0.55;
    const LASER_FIRE_DUR = 0.42;
    const PULSE_RADIUS = 8.6;
    const PULSE_WINDUP = 1.05;

    if (rec.guardianState === 'idle') {
      if (rec.rig?.guardianGlowMat) {
        rec.rig.guardianGlowMat.color
          .copy(COLOR_CYAN_HDR)
          .lerp(COLOR_CRIMSON_HDR, this.bloodMoonIntensity * 0.72);
      }
      rec.attackCooldown -= dt;
      if (rec.attackCooldown <= 0) {
        const wantPulse = rec.guardianNextAttack === 'pulse';
        if (wantPulse && distToPlayer < 13.5) {
          // (b) Radial Plasma Shockwave: terrain-conforming expanding danger ring -> pulsing blast
          rec.guardianState = 'pulse_telegraph';
          rec.guardianTimer = 0;
          const slot = rec.discSlot ?? this.acquireBossDiscSlot();
          rec.discSlot = slot;
          if (slot) {
            slot.mesh.visible = true;
            slot.mat.uniforms.uOuterColor.value.copy(COLOR_DANGER_OUTER);
            slot.mat.uniforms.uFillColor.value.copy(COLOR_DANGER_FILL);
            slot.mat.uniforms.uChargeColor.value.copy(COLOR_DANGER_CHARGE);
            conformDiscToTerrain(
              slot.disc,
              rec.instance.pos.x,
              rec.instance.pos.z,
              PULSE_RADIUS,
              this.getGroundHeight,
              0.16,
            );
            slot.mat.uniforms.uProgress.value = 0;
            slot.mat.uniforms.uTime.value = elapsed;
            slot.mat.uniforms.uOpacity.value = 0.9;
          }
          return 0.05;
        }

        if (distToPlayer < 22.5) {
          // (a) Targeting Laser Lock-On: tracking red-orange sightline -> 0.55s crimson flash -> HDR cyan-white beam
          rec.guardianState = 'laser_tracking';
          rec.guardianTimer = 0;
          rec.laserHitApplied = false;
          rec.laserTarget.copy(playerPos);
          const laserSlot = rec.laserSlot ?? this.acquireBossLaserSlot();
          rec.laserSlot = laserSlot;
          if (laserSlot) {
            laserSlot.beamMesh.visible = true;
            laserSlot.reticleMesh.visible = true;
            TMP_EYE.set(rec.instance.pos.x, rec.instance.pos.y + 2.45, rec.instance.pos.z);
            this.positionLaserVisuals(
              rec,
              TMP_EYE,
              rec.laserTarget,
              0.105,
              0.88,
              COLOR_BEAM_TRACK_HDR,
              0.0,
              elapsed,
            );
          }
          if (rec.rig?.guardianGlowMat) {
            rec.rig.guardianGlowMat.color.copy(COLOR_BEAM_TRACK_HDR);
          }
          return 0.25;
        }
      }
      return 1.0;
    }

    if (rec.guardianState === 'pulse_telegraph') {
      rec.guardianTimer += dt;
      const t = Math.min(1, rec.guardianTimer / PULSE_WINDUP);
      const slot = rec.discSlot;
      if (slot) {
        conformDiscToTerrain(
          slot.disc,
          rec.instance.pos.x,
          rec.instance.pos.z,
          PULSE_RADIUS,
          this.getGroundHeight,
          0.16,
        );
        slot.mat.uniforms.uProgress.value = t;
        slot.mat.uniforms.uTime.value = elapsed;
        slot.mat.uniforms.uOpacity.value = 0.88 + t * 0.12;
      }
      if (rec.rig?.guardianGlowMat) {
        const pulseFlash = Math.sin(elapsed * 32) > 0 && t > 0.65;
        rec.rig.guardianGlowMat.color
          .copy(pulseFlash ? COLOR_WHITE_HDR : COLOR_BEAM_TRACK_HDR)
          .lerp(COLOR_CRIMSON_HDR, t * 0.65);
      }

      if (rec.guardianTimer >= PULSE_WINDUP) {
        this.releaseBossDiscSlot(rec);
        rec.guardianState = 'pulse_recover';
        rec.guardianTimer = 0;
        rec.guardianNextAttack = 'laser';
        rec.attackCooldown = 3.9;

        // Pulsing dual plasma shockwave blast + etched Sheikah energy dome + optical shockwave
        this.spawnShockwave(rec.instance.pos, PULSE_RADIUS, 0xff5a00, 0.5);
        this.spawnShockwave(rec.instance.pos, PULSE_RADIUS * 0.78, 0x30eeff, 0.36);
        this.spawnPulseDome(rec.instance.pos, PULSE_RADIUS, 0x38e8ff, 0.56);
        this.vfxOptions.lightPool?.spawnFlash(
          rec.instance.pos.x, rec.instance.pos.y + 1.8, rec.instance.pos.z,
          0x38e8ff, 18, 18, 0.45,
        );
        this.vfxOptions.onShockwave?.(rec.instance.pos, 1.05, 0.45);
        callbacks.onCameraShake?.(0.72);

        const dx = playerPos.x - rec.instance.pos.x;
        const dz = playerPos.z - rec.instance.pos.z;
        if (dx * dx + dz * dz <= (PULSE_RADIUS + playerRadius) * (PULSE_RADIUS + playerRadius)) {
          callbacks.onPlayerHit(Math.round(rec.instance.damage * 1.25), rec.instance.pos, 'guardian');
        }
      }
      return 0.04;
    }

    if (rec.guardianState === 'pulse_recover') {
      rec.guardianTimer += dt;
      if (rec.rig?.guardianGlowMat) {
        TMP_COLOR.copy(COLOR_CYAN_HDR).lerp(COLOR_CRIMSON_HDR, this.bloodMoonIntensity * 0.72);
        rec.rig.guardianGlowMat.color.copy(TMP_COLOR);
      }
      if (rec.guardianTimer >= 0.55) {
        rec.guardianState = 'idle';
        rec.guardianTimer = 0;
      }
      return 0.15;
    }

    const eyeY = rec.instance.pos.y + 2.45;
    TMP_EYE.set(rec.instance.pos.x, eyeY, rec.instance.pos.z);

    if (rec.guardianState === 'laser_tracking') {
      rec.guardianTimer += dt;
      rec.laserTarget.lerp(playerPos, Math.min(1, dt * 6.5));
      const p = Math.min(1, rec.guardianTimer / LASER_TRACK_DUR);

      if (rec.rig?.guardianGlowMat) {
        rec.rig.guardianGlowMat.color.copy(COLOR_BEAM_TRACK_HDR).lerp(COLOR_CRIMSON_HDR, p);
      }
      this.positionLaserVisuals(
        rec,
        TMP_EYE,
        rec.laserTarget,
        0.105 + p * 0.055,
        0.88,
        p > 0.65 ? COLOR_BEAM_WARN_HDR : COLOR_BEAM_TRACK_HDR,
        p * 0.78,
        elapsed,
      );

      if (rec.guardianTimer >= LASER_TRACK_DUR) {
        rec.guardianState = 'laser_locked';
        rec.guardianTimer = 0;
      }
      return 0.22;
    }

    if (rec.guardianState === 'laser_locked') {
      rec.guardianTimer += dt;
      const flash = Math.sin(elapsed * 46) > 0;
      const lockP = Math.min(1, rec.guardianTimer / LASER_LOCK_DUR);
      if (rec.rig?.guardianGlowMat) {
        rec.rig.guardianGlowMat.color.copy(flash ? COLOR_WHITE_HDR : COLOR_CRIMSON_HDR);
      }
      this.positionLaserVisuals(
        rec,
        TMP_EYE,
        rec.laserTarget,
        0.175,
        0.96,
        flash ? COLOR_CRIMSON_HDR : COLOR_BEAM_WARN_HDR,
        0.78 + lockP * 0.22,
        elapsed,
      );

      if (rec.guardianTimer >= LASER_LOCK_DUR) {
        rec.guardianState = 'laser_firing';
        rec.guardianTimer = 0;
        callbacks.onCameraShake?.(0.72);
        this.spawnShockwave(rec.laserTarget, 3.8, 0x30eeff, 0.44);
        this.spawnShockwave(rec.laserTarget, 2.5, 0xffffff, 0.28);
        this.spawnPulseDome(rec.laserTarget, 3.8, 0xff5a20, 0.44);
        this.vfxOptions.lightPool?.spawnFlash(
          rec.laserTarget.x, rec.laserTarget.y + 1.2, rec.laserTarget.z,
          0xff5a20, 18, 17, 0.42,
        );
        this.vfxOptions.onShockwave?.(rec.laserTarget, 1.0, 0.42);
        this.vfxOptions.onHeatHaze?.(rec.laserTarget, 1.0, 0.85);
      }
      return 0.0;
    }

    // laser_firing: blazing 4-tier HDR cyan-white double-helix plasma beam burst
    rec.guardianTimer += dt;
    const fade = 1 - Math.min(1, rec.guardianTimer / LASER_FIRE_DUR);
    if (rec.rig?.guardianGlowMat) {
      rec.rig.guardianGlowMat.color.copy(COLOR_WHITE_HDR).lerp(COLOR_CYAN_HDR, 1 - fade);
    }
    TMP_COLOR.copy(COLOR_WHITE_HDR).lerp(COLOR_CYAN_HDR, Math.min(1, (1 - fade) * 1.4));
    this.positionLaserVisuals(
      rec,
      TMP_EYE,
      rec.laserTarget,
      0.62 * fade + 0.14,
      fade,
      TMP_COLOR,
      1.0,
      elapsed,
    );

    if (!rec.laserHitApplied) {
      rec.laserHitApplied = true;
      const blastRadius = 2.65 + playerRadius;
      const dx = playerPos.x - rec.laserTarget.x;
      const dz = playerPos.z - rec.laserTarget.z;
      const inBlast = dx * dx + dz * dz <= blastRadius * blastRadius;
      const inBeam =
        this.pointToSegmentDistSqXZ(
          playerPos.x,
          playerPos.z,
          rec.instance.pos.x,
          rec.instance.pos.z,
          rec.laserTarget.x,
          rec.laserTarget.z,
        ) <=
        (0.88 + playerRadius) * (0.88 + playerRadius);

      if (inBlast || inBeam) {
        callbacks.onPlayerHit(Math.round(rec.instance.damage * 1.35), rec.laserTarget, 'guardian');
      }
    }

    if (rec.guardianTimer >= LASER_FIRE_DUR) {
      rec.guardianState = 'idle';
      rec.guardianTimer = 0;
      rec.guardianNextAttack = 'pulse';
      rec.attackCooldown = 3.8;
      this.releaseBossLaserSlot(rec);
    }
    return 0.0;
  }

  private positionLaserVisuals(
    rec: EnemyRecord,
    start: THREE.Vector3,
    target: THREE.Vector3,
    radius: number,
    opacity: number,
    beamColor: THREE.Color,
    progress: number,
    elapsed: number,
  ): void {
    const slot = rec.laserSlot;
    if (!slot) return;

    const targetGroundY = this.getGroundHeight(target.x, target.z);
    TMP_VEC.set(target.x, targetGroundY + 0.55, target.z);
    TMP_DIR.subVectors(TMP_VEC, start);
    const len = TMP_DIR.length();

    if (len > 0.05) {
      slot.beamMesh.position.copy(start).addScaledVector(TMP_DIR, 0.5);
      slot.beamMesh.scale.set(radius, len, radius);
      TMP_DIR.divideScalar(len);
      slot.beamMesh.quaternion.setFromUnitVectors(UP_AXIS, TMP_DIR);
      const u = slot.beamMat.uniforms;
      u.uTime.value = elapsed;
      u.uOpacity.value = opacity;
      u.uBeamColor.value.copy(beamColor);
      u.uCoreColor.value.copy(
        rec.guardianState === 'laser_firing' ? COLOR_WHITE_HDR : COLOR_BEAM_CORE_WARN,
      );
      u.uBeamLength.value = len;
      u.uFireMode.value =
        rec.guardianState === 'laser_firing'
          ? 1.0
          : rec.guardianState === 'laser_locked'
            ? 0.55
            : 0.15;
    }

    const blastR = rec.guardianState === 'laser_firing' ? 2.95 : 2.65;
    conformDiscToTerrain(
      slot.reticleDisc,
      target.x,
      target.z,
      blastR,
      this.getGroundHeight,
      0.16,
    );
    slot.reticleMat.uniforms.uProgress.value = progress;
    slot.reticleMat.uniforms.uTime.value = elapsed;
    slot.reticleMat.uniforms.uOpacity.value = opacity;
    if (rec.guardianState === 'laser_firing') {
      slot.reticleMat.uniforms.uOuterColor.value.copy(COLOR_CYAN);
      slot.reticleMat.uniforms.uFillColor.value.copy(COLOR_CYAN);
      slot.reticleMat.uniforms.uChargeColor.value.copy(COLOR_WHITE);
    } else {
      slot.reticleMat.uniforms.uOuterColor.value.copy(COLOR_DANGER_OUTER);
      slot.reticleMat.uniforms.uFillColor.value.copy(COLOR_DANGER_FILL);
      slot.reticleMat.uniforms.uChargeColor.value.copy(COLOR_DANGER_CHARGE);
    }
  }

  private fireWizzrobeOrb(rec: EnemyRecord, playerPos: THREE.Vector3): void {
    // Zero-allocation pooled projectile acquisition
    let slot: PooledProjectile | null = null;
    for (let i = 0; i < this.projectilePool.length; i++) {
      const idx = (this.projectileCursor + i) % this.projectilePool.length;
      if (!this.projectilePool[idx].active) {
        slot = this.projectilePool[idx];
        this.projectileCursor = (idx + 1) % this.projectilePool.length;
        break;
      }
    }
    if (!slot) {
      slot = this.projectilePool[this.projectileCursor];
      this.projectileCursor = (this.projectileCursor + 1) % this.projectilePool.length;
    }

    const sx = rec.instance.pos.x;
    const sy = rec.instance.pos.y + 1.5;
    const sz = rec.instance.pos.z;

    let dx = playerPos.x - sx;
    let dz = playerPos.z - sz;
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 0.001) {
      dx = 0;
      dz = 1;
    } else {
      const invLen = 1 / Math.sqrt(lenSq);
      dx *= invLen;
      dz *= invLen;
    }

    slot.active = true;
    slot.pos.set(sx, sy, sz);
    slot.vel.set(dx * 9.6, 0, dz * 9.6);
    slot.rotX = 0;
    slot.rotY = 0;
    slot.radius = 0.42;
    slot.damage = rec.instance.damage;
    slot.life = 3.4;
    slot.sourceKind = 'wizzrobe';
  }

  private updateProjectiles(
    dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    playerRadius: number,
    callbacks: EnemyUpdateCallbacks,
  ): void {
    for (let i = 0; i < this.projectilePool.length; i++) {
      const p = this.projectilePool[i];
      if (!p.active) continue;

      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }

      p.pos.x += p.vel.x * dt;
      p.pos.z += p.vel.z * dt;
      p.pos.y = this.getGroundHeight(p.pos.x, p.pos.z) + 1.05 + Math.sin(elapsed * 9 + i) * 0.12;
      p.rotY += dt * 6;
      p.rotX += dt * 4;

      const dx = p.pos.x - playerPos.x;
      const dz = p.pos.z - playerPos.z;
      const hitR = p.radius + playerRadius;
      if (dx * dx + dz * dz <= hitR * hitR) {
        callbacks.onPlayerHit(p.damage, p.pos, p.sourceKind);
        p.active = false;
        continue;
      }

      this.instanced.pushWizzrobeOrb(p.pos.x, p.pos.y, p.pos.z, p.rotX, p.rotY);
    }
  }

  private spawnDeathPuff(pos: THREE.Vector3, colorHex: number, scale: number, kind: EnemyKind): void {
    const slot = this.deathPuffPool[this.deathPuffCursor];
    this.deathPuffCursor = (this.deathPuffCursor + 1) % this.deathPuffPool.length;

    slot.active = true;
    slot.age = 0;
    slot.maxAge = scale > 1.8 ? 0.56 : 0.42;
    slot.scale = scale;

    const groundY = this.getGroundHeight(pos.x, pos.z);
    slot.ringX = pos.x;
    slot.ringGroundY = groundY;
    slot.ringZ = pos.z;

    // Ring tint (linear RGB)
    TMP_COLOR.setHex(colorHex);
    slot.ringR = TMP_COLOR.r;
    slot.ringG = TMP_COLOR.g;
    slot.ringB = TMP_COLOR.b;

    // Painterly BotW smoke/malice tint (softened so puffs never read as harsh opaque blobs)
    const isChuchu = kind === 'chuchuBlue' || kind === 'chuchuFire' || kind === 'chuchuElectric';
    if (!isChuchu && kind !== 'stalknight' && kind !== 'guardian') {
      TMP_COLOR.lerp(COLOR_WARM_SMOKE, 0.34);
    }
    slot.puffR = TMP_COLOR.r;
    slot.puffG = TMP_COLOR.g;
    slot.puffB = TMP_COLOR.b;

    const count = scale > 1.8 ? DEATH_PUFF_MAX_PARTICLES : 6;
    const startY = Math.max(groundY + 0.35, pos.y);
    for (let i = 0; i < slot.particles.length; i++) {
      const pt = slot.particles[i];
      if (i < count) {
        pt.active = true;
        const a = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.55;
        const speed = (1.8 + rng() * 2.1) * scale;
        pt.baseScale = (0.58 + rng() * 0.34) * scale;
        pt.x = pos.x + Math.cos(a) * 0.18 * scale;
        pt.y = startY;
        pt.z = pos.z + Math.sin(a) * 0.18 * scale;
        pt.vx = Math.cos(a) * speed;
        pt.vy = (1.9 + rng() * 1.9) * scale;
        pt.vz = Math.sin(a) * speed;
      } else {
        pt.active = false;
      }
    }
  }

  private spawnChuchuJellySplat(
    pos: THREE.Vector3,
    kind: 'chuchuBlue' | 'chuchuFire' | 'chuchuElectric',
    scale: number,
  ): void {
    const jellyColor =
      kind === 'chuchuFire'
        ? COLOR_JELLY_FIRE
        : kind === 'chuchuElectric'
          ? COLOR_JELLY_ELEC
          : COLOR_JELLY_BLUE;

    // 5 to 8 bouncing glossy translucent jelly drops arcing outward
    const dropCount = 5 + Math.floor(rng() * 4);
    for (let i = 0; i < dropCount; i++) {
      const drop = this.jellyDropPool[this.jellyDropCursor];
      this.jellyDropCursor = (this.jellyDropCursor + 1) % this.jellyDropPool.length;

      const angle = (i / dropCount) * Math.PI * 2 + (rng() - 0.5) * 0.65;
      const horizSpeed = (2.4 + rng() * 2.8) * scale;
      const upSpeed = (3.8 + rng() * 2.5) * scale;

      drop.active = true;
      drop.bounced = false;
      drop.settled = false;
      drop.squashTimer = -1;
      drop.age = 0;
      drop.maxAge = 0.68 + rng() * 0.24;
      drop.baseScale = (0.72 + rng() * 0.48) * scale;
      drop.color.copy(jellyColor);

      drop.pos.set(
        pos.x + Math.cos(angle) * 0.22 * scale,
        pos.y + 0.48 * scale,
        pos.z + Math.sin(angle) * 0.22 * scale,
      );
      drop.vel.set(Math.cos(angle) * horizSpeed, upSpeed, Math.sin(angle) * horizSpeed);
    }
  }

  private spawnShockwave(center: THREE.Vector3, maxRadius: number, colorHex: number, maxAge = 0.45): void {
    let slot: ShockwaveRing | null = null;
    for (let i = 0; i < this.shockwavePool.length; i++) {
      const idx = (this.shockwaveCursor + i) % this.shockwavePool.length;
      if (!this.shockwavePool[idx].active) {
        slot = this.shockwavePool[idx];
        this.shockwaveCursor = (idx + 1) % this.shockwavePool.length;
        break;
      }
    }
    if (!slot) {
      slot = this.shockwavePool[this.shockwaveCursor];
      this.shockwaveCursor = (this.shockwaveCursor + 1) % this.shockwavePool.length;
    }

    slot.active = true;
    slot.centerX = center.x;
    slot.centerZ = center.z;
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.maxRadius = maxRadius;
    slot.mat.color.setHex(colorHex);
    slot.mat.opacity = 0.92;
    conformDiscToTerrain(slot.disc, center.x, center.z, 0.5, this.getGroundHeight, 0.16);
    slot.mesh.visible = true;
  }

  private spawnPulseDome(center: THREE.Vector3, maxRadius: number, colorHex: number, maxAge = 0.56): void {
    let slot = this.pulseDomePool[0];
    for (let i = 0; i < this.pulseDomePool.length; i++) {
      if (!this.pulseDomePool[i].active) {
        slot = this.pulseDomePool[i];
        break;
      }
    }
    if (!slot) return;
    slot.active = true;
    slot.centerX = center.x;
    slot.centerY = center.y;
    slot.centerZ = center.z;
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.maxRadius = maxRadius;
    slot.mat.uniforms.uColor.value.setHex(colorHex);
    slot.mat.uniforms.uOpacity.value = 0.95;
    slot.mesh.position.set(center.x, center.y - 0.15, center.z);
    slot.mesh.scale.setScalar(0.8);
    slot.mesh.visible = true;
  }

  private spawnSeismicCrack(center: THREE.Vector3, radius: number, maxAge = 1.65): void {
    let slot = this.crackDecalPool[0];
    for (let i = 0; i < this.crackDecalPool.length; i++) {
      if (!this.crackDecalPool[i].active) {
        slot = this.crackDecalPool[i];
        break;
      }
    }
    if (!slot) return;
    slot.active = true;
    slot.age = 0;
    slot.maxAge = maxAge;
    conformDiscToTerrain(slot.disc, center.x, center.z, radius, this.getGroundHeight, 0.13);
    slot.mat.uniforms.uOpacity.value = 1.0;
    slot.mesh.visible = true;
  }

  private updateVfx(dt: number): void {
    // 1. Update pooled feathered radial death puff rings & smoke cloud billboards (2 draw calls total!)
    const drag = Math.exp(-3.6 * dt);
    for (let i = 0; i < this.deathPuffPool.length; i++) {
      const puff = this.deathPuffPool[i];
      if (!puff.active) continue;
      puff.age += dt;
      const t = puff.age / puff.maxAge;
      if (t >= 1) {
        puff.active = false;
        continue;
      }

      const invT = 1 - t;
      const easeOutCubic = 1 - invT * invT * invT;
      const puffAlpha = 0.72 * invT * Math.sqrt(invT);
      const ringAlpha = 0.78 * invT * invT;
      const ringS = (0.35 + easeOutCubic * 1.55) * puff.scale;

      this.instanced.pushDeathRing(
        puff.ringX,
        puff.ringGroundY,
        puff.ringZ,
        ringS,
        puff.ringR,
        puff.ringG,
        puff.ringB,
        ringAlpha,
      );

      const billow = t < 0.35 ? 0.65 + (t / 0.35) * 0.6 : 1.25 - ((t - 0.35) / 0.65) * 0.45;
      for (let j = 0; j < puff.particles.length; j++) {
        const pt = puff.particles[j];
        if (!pt.active) continue;
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.z += pt.vz * dt;
        pt.vx *= drag;
        pt.vz *= drag;
        pt.vy = pt.vy * drag + 0.65 * dt;
        const s = Math.max(0.05, pt.baseScale * billow);
        this.instanced.pushDeathPuffParticle(
          pt.x,
          pt.y,
          pt.z,
          s,
          puff.puffR,
          puff.puffG,
          puff.puffB,
          puffAlpha,
        );
      }
    }

    // 2. Update pooled bouncing glossy Chuchu jelly splat drops (1 draw call total!)
    for (let i = 0; i < this.jellyDropPool.length; i++) {
      const drop = this.jellyDropPool[i];
      if (!drop.active) continue;
      drop.age += dt;
      if (drop.age >= drop.maxAge) {
        drop.active = false;
        continue;
      }

      const lifeT = drop.age / drop.maxAge;
      const shrink = lifeT > 0.62 ? Math.max(0.02, 1 - (lifeT - 0.62) / 0.38) : 1.0;

      if (!drop.settled) {
        drop.vel.y -= 15.8 * dt;
        drop.pos.x += drop.vel.x * dt;
        drop.pos.y += drop.vel.y * dt;
        drop.pos.z += drop.vel.z * dt;

        const dropRadius = 0.16 * drop.baseScale;
        const groundY = this.getGroundHeight(drop.pos.x, drop.pos.z) + dropRadius;
        if (drop.pos.y <= groundY) {
          drop.pos.y = groundY;
          if (!drop.bounced) {
            drop.bounced = true;
            drop.vel.y = Math.max(1.8, Math.abs(drop.vel.y) * 0.44);
            drop.vel.x *= 0.62;
            drop.vel.z *= 0.62;
            drop.squashTimer = 0;
          } else {
            drop.settled = true;
            drop.vel.set(0, 0, 0);
            drop.squashTimer = 0;
          }
        }
      }

      let sy = 1.0;
      let sxz = 1.0;
      if (drop.settled) {
        sy = 0.48;
        sxz = 1.34;
      } else if (drop.squashTimer >= 0) {
        drop.squashTimer += dt;
        const sqT = Math.min(1, drop.squashTimer / 0.14);
        const rem = 1 - sqT;
        sy = 1.0 - 0.48 * rem;
        sxz = 1.0 + 0.44 * rem;
        if (sqT >= 1) drop.squashTimer = -1;
      } else {
        const stretch = Math.min(0.32, Math.abs(drop.vel.y) * 0.045);
        sy = 1.0 + stretch;
        sxz = 1.0 - stretch * 0.42;
      }

      const s = drop.baseScale * shrink;
      this.instanced.pushJellyDrop(drop.pos.x, drop.pos.y, drop.pos.z, s * sxz, s * sy, drop.color);
    }

    // 3. Pooled boss shockwave rings (zero allocations)
    for (let i = 0; i < this.shockwavePool.length; i++) {
      const sw = this.shockwavePool[i];
      if (!sw.active) continue;
      sw.age += dt;
      const t = sw.age / sw.maxAge;
      if (t >= 1) {
        sw.active = false;
        sw.mesh.visible = false;
        continue;
      }
      const easeOut = 1 - (1 - t) * (1 - t);
      const r = 0.5 + easeOut * sw.maxRadius;
      conformDiscToTerrain(sw.disc, sw.centerX, sw.centerZ, r, this.getGroundHeight, 0.16);
      sw.mat.opacity = (1 - t) * 0.92;
    }

    // 4. Pooled etched Sheikah energy pulse domes & Hinox seismic crack decals
    for (let i = 0; i < this.pulseDomePool.length; i++) {
      const pd = this.pulseDomePool[i];
      if (!pd.active) continue;
      pd.age += dt;
      const t = pd.age / pd.maxAge;
      if (t >= 1) {
        pd.active = false;
        pd.mesh.visible = false;
        continue;
      }
      const easeOut = 1 - Math.pow(1 - t, 3);
      const rad = 0.7 + easeOut * pd.maxRadius;
      pd.mesh.scale.set(rad, rad * 0.72, rad);
      pd.mat.uniforms.uTime.value = this.lastElapsed;
      pd.mat.uniforms.uOpacity.value = (1 - t) * 0.95;
    }

    for (let i = 0; i < this.crackDecalPool.length; i++) {
      const cd = this.crackDecalPool[i];
      if (!cd.active) continue;
      cd.age += dt;
      const t = cd.age / cd.maxAge;
      if (t >= 1) {
        cd.active = false;
        cd.mesh.visible = false;
        continue;
      }
      cd.mat.uniforms.uTime.value = this.lastElapsed;
      cd.mat.uniforms.uOpacity.value = Math.pow(Math.max(0.0001, 1 - t), 1.4);
    }
  }

  private setHitFlash(rig: EnemyRig, active: boolean): void {
    if (rig.isFlashing === active) return;
    rig.isFlashing = active;
    for (let i = 0; i < rig.flashMeshes.length; i++) {
      const entry = rig.flashMeshes[i];
      entry.mesh.material = active ? this.res.hitFlashMat : entry.baseMaterial;
    }
  }

  private removeRecordAt(idx: number): void {
    const record = this.records[idx];
    this.cleanupRecordVisuals(record);
    this.recordById.delete(record.instance.id);
    const last = this.records.length - 1;
    if (idx !== last) {
      this.records[idx] = this.records[last];
      this.instancesView[idx] = this.instancesView[last];
    }
    this.records.pop();
    this.instancesView.pop();
    record.instance.alive = false;
    this.recordPool.push(record);
  }

  private cleanupRecordVisuals(record: EnemyRecord): void {
    if (record.rig) {
      this.scene.remove(record.rig.root);
      for (const mat of record.rig.ownedMaterials) {
        mat.dispose();
      }
      for (const geo of record.rig.ownedGeometries) {
        geo.dispose();
      }
      record.rig = null;
    }
    this.releaseBossTelegraphs(record);
  }

  private pointToSegmentDistSqXZ(
    px: number,
    pz: number,
    ax: number,
    az: number,
    bx: number,
    bz: number,
  ): number {
    const abx = bx - ax;
    const abz = bz - az;
    const lenSq = abx * abx + abz * abz;
    if (lenSq < 0.0001) {
      const dx = px - ax;
      const dz = pz - az;
      return dx * dx + dz * dz;
    }
    let t = ((px - ax) * abx + (pz - az) * abz) / lenSq;
    t = Math.max(0, Math.min(1, t));
    const cx = ax + t * abx;
    const cz = az + t * abz;
    const dx = px - cx;
    const dz = pz - cz;
    return dx * dx + dz * dz;
  }

  public dispose(): void {
    this.clearAll();
    for (let i = 0; i < this.bossDiscPool.length; i++) {
      const slot = this.bossDiscPool[i];
      this.vfxGroup.remove(slot.mesh);
      slot.disc.geometry.dispose();
      slot.mat.dispose();
    }
    this.bossDiscPool.length = 0;

    for (let i = 0; i < this.bossLanePool.length; i++) {
      const slot = this.bossLanePool[i];
      this.vfxGroup.remove(slot.mesh);
      slot.lane.geometry.dispose();
      slot.mat.dispose();
    }
    this.bossLanePool.length = 0;

    for (let i = 0; i < this.bossLaserPool.length; i++) {
      const slot = this.bossLaserPool[i];
      this.vfxGroup.remove(slot.beamMesh);
      this.vfxGroup.remove(slot.reticleMesh);
      slot.beamMat.dispose();
      slot.reticleDisc.geometry.dispose();
      slot.reticleMat.dispose();
    }
    this.bossLaserPool.length = 0;

    for (let i = 0; i < this.shockwavePool.length; i++) {
      const sw = this.shockwavePool[i];
      this.vfxGroup.remove(sw.mesh);
      sw.disc.geometry.dispose();
      sw.mat.dispose();
    }
    this.shockwavePool.length = 0;

    for (let i = 0; i < this.pulseDomePool.length; i++) {
      const pd = this.pulseDomePool[i];
      this.vfxGroup.remove(pd.mesh);
      pd.mat.dispose();
    }
    this.pulseDomePool.length = 0;

    for (let i = 0; i < this.crackDecalPool.length; i++) {
      const cd = this.crackDecalPool[i];
      this.vfxGroup.remove(cd.mesh);
      cd.disc.geometry.dispose();
      cd.mat.dispose();
    }
    this.crackDecalPool.length = 0;

    this.scene.remove(this.vfxGroup);
    this.pulseDomeGeo.dispose();

    this.recordPool.length = 0;
    this.projectilePool.length = 0;
    this.deathPuffPool.length = 0;
    this.jellyDropPool.length = 0;
    this.hitResultPool.length = 0;
    this.damageAreaResults.length = 0;
    this.instanced.dispose();
    this.laserBeamGeo.dispose();
    this.res.dispose();
  }
}
