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
  createSharedEnemyResources,
  createTerrainConformingDisc,
  type SharedEnemyResources,
  type TerrainConformingDisc,
} from './EnemyMaterials';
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

interface EnemyRecord {
  instance: EnemyInstance;
  /** Articulated rig used ONLY for bosses (Hinox, Guardian); null for instanced regular enemies. */
  rig: EnemyRig | null;
  /** Instanced render bucket for regular enemies; null for bosses. */
  bucketId: InstancedEnemyBucketId | null;
  baseScale: number;
  animPhase: number;
  hoverHeight: number;
  knockbackResist: number;
  deathColor: number;
  facingAngle: number;
  attackCooldown: number;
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
  // Hinox slam state
  slamState: 'idle' | 'telegraph' | 'recover';
  slamTimer: number;
  slamDisc?: TerrainConformingDisc;
  slamRingMesh?: THREE.Mesh;
  slamRingMat?: THREE.ShaderMaterial;
  // Guardian laser state
  laserState: 'idle' | 'tracking' | 'locked' | 'firing';
  laserTimer: number;
  laserTarget: THREE.Vector3;
  laserBeamMesh?: THREE.Mesh;
  laserBeamMat?: THREE.MeshBasicMaterial;
  laserReticleDisc?: TerrainConformingDisc;
  laserReticleMesh?: THREE.Mesh;
  laserReticleMat?: THREE.ShaderMaterial;
  laserHitApplied: boolean;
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
  disc: TerrainConformingDisc;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  centerX: number;
  centerZ: number;
  age: number;
  maxAge: number;
  maxRadius: number;
}

const CELL_SIZE = 2.4;
const RECORD_POOL_INITIAL = 480;
const WIZZ_PROJ_POOL_SIZE = 48;
const DEATH_PUFF_POOL_SIZE = 48;
const DEATH_PUFF_MAX_PARTICLES = 8;
const JELLY_DROP_POOL_SIZE = 96;
const HIT_RESULT_POOL_SIZE = 256;

const TMP_VEC = new THREE.Vector3();
const TMP_EYE = new THREE.Vector3();
const TMP_DIR = new THREE.Vector3();
const TMP_COLOR = new THREE.Color();
const COLOR_WARM_SMOKE = new THREE.Color(0x3a2c38);
const UP_AXIS = new THREE.Vector3(0, 1, 0);
const COLOR_CYAN = new THREE.Color(0x2be8ff);
const COLOR_CYAN_HDR = new THREE.Color(0.32, 1.65, 2.05);
const COLOR_CRIMSON_HDR = new THREE.Color(3.2, 0.36, 0.56);
const COLOR_WHITE = new THREE.Color(0xffffff);
const COLOR_WHITE_HDR = new THREE.Color(1.9, 2.0, 2.15);
const COLOR_BEAM_WARN_HDR = new THREE.Color(2.4, 0.52, 0.14);
const COLOR_DANGER_OUTER = new THREE.Color(0xff5500);
const COLOR_DANGER_FILL = new THREE.Color(0xff7a00);
const COLOR_DANGER_CHARGE = new THREE.Color(0xffd250);
const COLOR_JELLY_BLUE = new THREE.Color(0x2cd4e2);
const COLOR_JELLY_FIRE = new THREE.Color(0xff6424);
const COLOR_JELLY_ELEC = new THREE.Color(0xffdd2e);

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
  private shockwaves: ShockwaveRing[] = [];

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

  constructor(
    scene: THREE.Scene,
    getGroundHeight: (x: number, z: number) => number,
    getObstacles?: () => readonly WorldObstacle[],
  ) {
    this.scene = scene;
    this.getGroundHeight = getGroundHeight;
    this.getObstacles = getObstacles;
    this.res = createSharedEnemyResources();
    this.instanced = new InstancedEnemyRenderer(scene, this.res);

    // Cylinder of height 1 aligned along +Y so we orient Guardian laser from eye to target cleanly
    this.laserBeamGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);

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
      hoverHeight: 0,
      knockbackResist: 0,
      deathColor: 0x38c9ff,
      facingAngle: 0,
      attackCooldown: 2,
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
      deathDuration: 0.1,
      deathLiftY: 0,
      slamState: 'idle',
      slamTimer: 0,
      laserState: 'idle',
      laserTimer: 0,
      laserTarget: new THREE.Vector3(),
      laserHitApplied: false,
    };
  }

  public setBloodMoonIntensity(intensity: number): void {
    const bm = Number.isFinite(intensity) ? Math.max(0, Math.min(1, intensity)) : 0;
    this.bloodMoonIntensity = bm;
    this.res.setBloodMoonIntensity(bm);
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
    record.hoverHeight = base.hoverHeight;
    record.knockbackResist = isElite ? Math.min(0.65, base.knockbackResist + 0.25) : base.knockbackResist;
    record.deathColor = base.deathColor;
    record.facingAngle = 0;
    record.attackCooldown = kind === 'wizzrobe' ? 1.8 + rng() * 1.4 : kind === 'hinox' ? 3.2 : 3.6;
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
    record.deathDuration = 0.1;
    record.deathLiftY = 0;
    record.slamState = 'idle';
    record.slamTimer = 0;
    record.slamDisc = undefined;
    record.slamRingMesh = undefined;
    record.slamRingMat = undefined;
    record.laserState = 'idle';
    record.laserTimer = 0;
    record.laserTarget.set(0, 0, 0);
    record.laserBeamMesh = undefined;
    record.laserBeamMat = undefined;
    record.laserReticleDisc = undefined;
    record.laserReticleMesh = undefined;
    record.laserReticleMat = undefined;
    record.laserHitApplied = false;

    this.records.push(record);
    this.recordById.set(inst.id, record);
    this.instancesView.push(inst);
    this.aliveCount += 1;

    // Immediately push newly spawned instanced enemy so even spawns while paused render on frame 0
    if (bucketId !== null) {
      this.pushInstancedRecord(record, this.lastElapsed);
      this.instanced.endFrame();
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
      if (record.rig) {
        this.setHitFlash(record.rig, true);
      }
      // Trigger elastic impact squash-and-stretch (scaleY ~0.72, scaleXZ ~1.22 -> springs back over 0.16s)
      record.squashTimer = 0;
      record.squashDuration = 0.16;
      record.squashIntensity = enemy.isBoss ? 0.48 : isCrit ? 1.18 : 1.0;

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
        // Begin death anticipation phase (~0.10-0.12s swell/squash-up + bright flash recoil -> pop!)
        record.dying = true;
        record.deathTimer = 0;
        record.deathDuration = enemy.isBoss ? 0.12 : 0.10;
        record.deathLiftY = 0;
        enemy.hitFlash = 0.16;
        if (record.rig) {
          this.setHitFlash(record.rig, true);
        }
        if (record.slamRingMesh) record.slamRingMesh.visible = false;
        if (record.laserBeamMesh) record.laserBeamMesh.visible = false;
        if (record.laserReticleMesh) record.laserReticleMesh.visible = false;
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

    for (let i = 0; i < this.shockwaves.length; i++) {
      const sw = this.shockwaves[i];
      this.scene.remove(sw.mesh);
      sw.disc.geometry.dispose();
      sw.mat.dispose();
    }
    this.shockwaves.length = 0;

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

      // Death anticipation (~0.10-0.12s swell/squash-up + bright flash recoil) -> POP -> particles + puff ring + Chuchu jelly splat
      if (rec.dying) {
        rec.deathTimer += clampedDt;
        const p = Math.min(1, rec.deathTimer / Math.max(0.01, rec.deathDuration));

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

        if (rec.rig) {
          if (p >= 0.42) {
            rec.rig.bodyGroup.position.y = rec.deathLiftY;
          }
          rec.rig.visualRoot.scale.set(rec.baseScale * sxz, rec.baseScale * sy, rec.baseScale * sxz);
          this.setHitFlash(rec.rig, true);
        }

        if (rec.deathTimer >= rec.deathDuration) {
          TMP_VEC.set(e.pos.x, e.pos.y + Math.max(0.55, e.radius * 0.9), e.pos.z);
          this.spawnDeathPuff(TMP_VEC, rec.deathColor, e.isBoss ? 2.4 : e.isElite ? 1.35 : 1.0, e.kind);
          if (e.kind === 'chuchuBlue' || e.kind === 'chuchuFire' || e.kind === 'chuchuElectric') {
            this.spawnChuchuJellySplat(e.pos, e.kind, e.isElite ? 1.22 : 1.0);
          }
          this.removeRecordAt(i);
          continue;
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
          if (rec.rig) {
            this.setHitFlash(rec.rig, false);
          }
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
          this.fireWizzrobeOrb(rec, playerPos);
        }
      } else if (e.kind === 'keese') {
        // Swooping curved flank bias for Keese swarms
        const swoop = Math.sin(elapsed * 2.8 + rec.animPhase) * 0.45;
        moveX = dirX - dirZ * swoop;
        moveZ = dirZ + dirX * swoop;
        const mLen = Math.hypot(moveX, moveZ) || 1;
        moveX /= mLen;
        moveZ /= mLen;
      } else if (e.kind === 'hinox') {
        moveScale = this.updateHinoxAttack(rec, clampedDt, elapsed, dist, playerPos, playerRadius, callbacks);
      } else if (e.kind === 'guardian') {
        moveScale = this.updateGuardianLaser(rec, clampedDt, elapsed, dist, playerPos, playerRadius, callbacks);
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

      // Integrate velocity + eased knockback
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

      // Clamp to terrain height
      const groundY = this.getGroundHeight(e.pos.x, e.pos.z);
      e.pos.y = groundY;

      // Smoothly face player
      const targetAngle = Math.atan2(dirX, dirZ);
      let angleDiff = targetAngle - rec.facingAngle;
      while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
      while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
      rec.facingAngle += angleDiff * Math.min(1, clampedDt * (e.isBoss ? 4.5 : 9.0));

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

      // Player contact damage check
      const hitDist = e.radius + playerRadius;
      if (distSq <= hitDist * hitDist) {
        callbacks.onPlayerHit(e.damage, e.pos, e.kind);
      }
    }

    // 3. Update pooled Wizzrobe orb projectiles -> push to InstancedEnemyRenderer
    this.updateProjectiles(clampedDt, elapsed, playerPos, playerRadius, callbacks);

    // 4. Update pooled death puffs, Chuchu jelly splats & boss shockwave rings -> push to InstancedEnemyRenderer
    this.updateVfx(clampedDt);

    // 5. Upload dirty instanced buffers & commit exact active instance counts (0 GPU work for unused slots)
    this.instanced.endFrame();
  }

  private pushInstancedRecord(rec: EnemyRecord, elapsed: number): void {
    const bucketId = rec.bucketId;
    if (bucketId === null) return;

    const e = rec.instance;
    const animT = elapsed + rec.animPhase;
    const flash = rec.dying ? 1.0 : e.hitFlash > 0 ? Math.min(1, e.hitFlash / 0.025) : 0.0;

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
    );

    // Contact shadow disc (Keese shadow subtly shrinks as it hovers higher)
    const baseStats = ENEMY_BASE_STATS[e.kind];
    let shadowRadius = baseStats.radius * (e.isElite ? 1.32 : 1.18);
    if (e.kind === 'keese') {
      const hover = rec.hoverHeight + Math.sin(animT * 4.2) * 0.34;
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
    _dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
  ): void {
    const rig = rec.rig;
    if (!rig) return;

    const { animPhase, instance } = rec;
    const t = elapsed + animPhase;

    if (rig.ring) {
      rig.ring.rotation.z = elapsed * 0.9;
    }

    if (instance.kind === 'hinox') {
      const stomp = t * 4.2;
      const swing = Math.sin(stomp);
      rig.bodyGroup.position.y = Math.abs(swing) * 0.16;
      rig.bodyGroup.rotation.z = swing * 0.08;
      if (rig.leftLeg && rig.rightLeg) {
        rig.leftLeg.rotation.x = swing * 0.45;
        rig.rightLeg.rotation.x = -swing * 0.45;
      }
      if (rig.leftArm) {
        rig.leftArm.rotation.x = -swing * 0.38;
      }
      if (rig.rightArm) {
        if (rec.slamState === 'telegraph') {
          const p = Math.min(1, rec.slamTimer / 1.05);
          rig.rightArm.rotation.x = -0.35 - p * 2.25;
          rig.bodyGroup.rotation.x = -p * 0.22;
        } else if (rec.slamState === 'recover') {
          const p = Math.min(1, rec.slamTimer / 0.55);
          rig.rightArm.rotation.x = 0.95 * (1 - p) - 0.35 * p;
          rig.bodyGroup.rotation.x = 0.28 * (1 - p);
        } else {
          rig.rightArm.rotation.x = -0.35 + swing * 0.36;
          rig.bodyGroup.rotation.x = 0.06;
        }
      }
    } else if (instance.kind === 'guardian') {
      const moving = rec.laserState === 'idle';
      const gait = elapsed * (moving ? 6.4 : 1.5);
      rig.bodyGroup.position.y = Math.sin(gait * 2) * (moving ? 0.12 : 0.04);

      if (rig.guardianHead) {
        const dx = playerPos.x - instance.pos.x;
        const dz = playerPos.z - instance.pos.z;
        const worldAngle = Math.atan2(dx, dz);
        rig.guardianHead.rotation.y = worldAngle - rec.facingAngle;
      }

      if (rig.guardianLegs) {
        for (let i = 0; i < rig.guardianLegs.length; i++) {
          const leg = rig.guardianLegs[i];
          const phase = gait + leg.phaseOffset;
          const lift = Math.max(0, Math.sin(phase));
          const sweep = Math.cos(phase);
          const amp = moving ? 1.0 : 0.18;
          leg.hip.rotation.y = -leg.baseAngle + sweep * 0.24 * amp;
          leg.upper.rotation.z = lift * 0.32 * amp;
          leg.lower.rotation.z = -lift * 0.28 * amp;
        }
      }
    }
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
    const SLAM_RADIUS = 6.2;

    if (rec.slamState === 'idle') {
      rec.attackCooldown -= dt;
      if (rec.attackCooldown <= 0 && distToPlayer < 10.5) {
        rec.slamState = 'telegraph';
        rec.slamTimer = 0;

        if (!rec.slamRingMesh) {
          const disc = createTerrainConformingDisc(36, 8, 0.0);
          const mat = createDangerTelegraphMaterial({
            outerColor: 0xff5500,
            fillColor: 0xff7a00,
            chargeColor: 0xffd250,
          });
          const mesh = new THREE.Mesh(disc.geometry, mat);
          mesh.renderOrder = 3;
          mesh.frustumCulled = false;
          this.scene.add(mesh);
          rec.slamDisc = disc;
          rec.slamRingMesh = mesh;
          rec.slamRingMat = mat;
        }
        rec.slamRingMesh.visible = true;
        if (rec.slamDisc && rec.slamRingMat) {
          conformDiscToTerrain(
            rec.slamDisc,
            rec.instance.pos.x,
            rec.instance.pos.z,
            SLAM_RADIUS,
            this.getGroundHeight,
            0.16,
          );
          rec.slamRingMat.uniforms.uProgress.value = 0;
          rec.slamRingMat.uniforms.uTime.value = elapsed;
          rec.slamRingMat.uniforms.uOpacity.value = 0.88;
        }
      }
      return 1.0;
    }

    if (rec.slamState === 'telegraph') {
      rec.slamTimer += dt;
      const t = Math.min(1, rec.slamTimer / 1.05);
      if (rec.slamDisc && rec.slamRingMesh && rec.slamRingMat) {
        conformDiscToTerrain(
          rec.slamDisc,
          rec.instance.pos.x,
          rec.instance.pos.z,
          SLAM_RADIUS,
          this.getGroundHeight,
          0.16,
        );
        rec.slamRingMat.uniforms.uProgress.value = t;
        rec.slamRingMat.uniforms.uTime.value = elapsed;
        rec.slamRingMat.uniforms.uOpacity.value = 0.86 + t * 0.14;
      }

      if (rec.slamTimer >= 1.05) {
        if (rec.slamRingMesh) rec.slamRingMesh.visible = false;
        rec.slamState = 'recover';
        rec.slamTimer = 0;
        rec.attackCooldown = 4.6;

        this.spawnShockwave(rec.instance.pos, SLAM_RADIUS, 0xff7a00);
        callbacks.onCameraShake?.(0.55);

        const dx = playerPos.x - rec.instance.pos.x;
        const dz = playerPos.z - rec.instance.pos.z;
        if (dx * dx + dz * dz <= (SLAM_RADIUS + playerRadius) * (SLAM_RADIUS + playerRadius)) {
          callbacks.onPlayerHit(Math.round(rec.instance.damage * 1.25), rec.instance.pos, 'hinox');
        }
      }
      return 0.15;
    }

    rec.slamTimer += dt;
    if (rec.slamTimer >= 0.55) {
      rec.slamState = 'idle';
      rec.slamTimer = 0;
    }
    return 0.2;
  }

  private updateGuardianLaser(
    rec: EnemyRecord,
    dt: number,
    elapsed: number,
    distToPlayer: number,
    playerPos: THREE.Vector3,
    playerRadius: number,
    callbacks: EnemyUpdateCallbacks,
  ): number {
    if (rec.laserState === 'idle') {
      if (rec.rig?.guardianGlowMat) {
        rec.rig.guardianGlowMat.color
          .copy(COLOR_CYAN_HDR)
          .lerp(COLOR_CRIMSON_HDR, this.bloodMoonIntensity * 0.72);
      }
      rec.attackCooldown -= dt;
      if (rec.attackCooldown <= 0 && distToPlayer < 21) {
        rec.laserState = 'tracking';
        rec.laserTimer = 0;
        rec.laserHitApplied = false;
        rec.laserTarget.copy(playerPos);
        this.ensureGuardianLaserMeshes(rec);
      }
      return 1.0;
    }

    const eyeY = rec.instance.pos.y + 2.45;
    TMP_EYE.set(rec.instance.pos.x, eyeY, rec.instance.pos.z);

    if (rec.laserState === 'tracking') {
      rec.laserTimer += dt;
      rec.laserTarget.lerp(playerPos, Math.min(1, dt * 6.5));
      const p = Math.min(1, rec.laserTimer / 1.3);

      if (rec.rig?.guardianGlowMat) {
        rec.rig.guardianGlowMat.color.copy(COLOR_CYAN_HDR).lerp(COLOR_CRIMSON_HDR, p);
      }
      this.positionLaserVisuals(
        rec,
        TMP_EYE,
        rec.laserTarget,
        0.055 + p * 0.04,
        0.78,
        p > 0.65 ? COLOR_BEAM_WARN_HDR : COLOR_CYAN_HDR,
        p * 0.8,
        elapsed,
      );

      if (rec.laserTimer >= 1.3) {
        rec.laserState = 'locked';
        rec.laserTimer = 0;
      }
      return 0.25;
    }

    if (rec.laserState === 'locked') {
      rec.laserTimer += dt;
      const flash = Math.sin(elapsed * 48) > 0;
      const lockP = Math.min(1, rec.laserTimer / 0.35);
      if (rec.rig?.guardianGlowMat) {
        rec.rig.guardianGlowMat.color.copy(flash ? COLOR_WHITE_HDR : COLOR_CRIMSON_HDR);
      }
      this.positionLaserVisuals(
        rec,
        TMP_EYE,
        rec.laserTarget,
        0.11,
        0.95,
        flash ? COLOR_WHITE_HDR : COLOR_BEAM_WARN_HDR,
        0.82 + lockP * 0.18,
        elapsed,
      );

      if (rec.laserTimer >= 0.35) {
        rec.laserState = 'firing';
        rec.laserTimer = 0;
        callbacks.onCameraShake?.(0.68);
        this.spawnShockwave(rec.laserTarget, 3.6, 0x30eeff);
      }
      return 0.0;
    }

    rec.laserTimer += dt;
    const fade = 1 - Math.min(1, rec.laserTimer / 0.38);
    if (rec.rig?.guardianGlowMat) {
      rec.rig.guardianGlowMat.color.copy(COLOR_CYAN_HDR);
    }
    this.positionLaserVisuals(rec, TMP_EYE, rec.laserTarget, 0.42 * fade + 0.08, fade, COLOR_CYAN_HDR, 1.0, elapsed);

    if (!rec.laserHitApplied) {
      rec.laserHitApplied = true;
      const blastRadius = 2.6 + playerRadius;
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
        (0.85 + playerRadius) * (0.85 + playerRadius);

      if (inBlast || inBeam) {
        callbacks.onPlayerHit(Math.round(rec.instance.damage * 1.35), rec.laserTarget, 'guardian');
      }
    }

    if (rec.laserTimer >= 0.38) {
      rec.laserState = 'idle';
      rec.laserTimer = 0;
      rec.attackCooldown = 5.2;
      if (rec.laserBeamMesh) rec.laserBeamMesh.visible = false;
      if (rec.laserReticleMesh) rec.laserReticleMesh.visible = false;
    }
    return 0.0;
  }

  private ensureGuardianLaserMeshes(rec: EnemyRecord): void {
    if (!rec.laserBeamMesh) {
      const mat = new THREE.MeshBasicMaterial({
        color: COLOR_CYAN_HDR.clone(),
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      });
      const beam = new THREE.Mesh(this.laserBeamGeo, mat);
      this.scene.add(beam);
      rec.laserBeamMesh = beam;
      rec.laserBeamMat = mat;
    }
    if (!rec.laserReticleMesh) {
      const disc = createTerrainConformingDisc(28, 5, 0.0);
      const mat = createDangerTelegraphMaterial({
        outerColor: 0xff5500,
        fillColor: 0xff7a00,
        chargeColor: 0xffd250,
      });
      const reticle = new THREE.Mesh(disc.geometry, mat);
      reticle.renderOrder = 3;
      reticle.frustumCulled = false;
      this.scene.add(reticle);
      rec.laserReticleDisc = disc;
      rec.laserReticleMesh = reticle;
      rec.laserReticleMat = mat;
    }
    rec.laserBeamMesh.visible = true;
    rec.laserReticleMesh.visible = true;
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
    const targetGroundY = this.getGroundHeight(target.x, target.z);
    TMP_VEC.set(target.x, targetGroundY + 0.55, target.z);
    TMP_DIR.subVectors(TMP_VEC, start);
    const len = TMP_DIR.length();

    if (rec.laserBeamMesh && rec.laserBeamMat && len > 0.05) {
      rec.laserBeamMesh.position.copy(start).addScaledVector(TMP_DIR, 0.5);
      rec.laserBeamMesh.scale.set(radius, len, radius);
      TMP_DIR.divideScalar(len);
      rec.laserBeamMesh.quaternion.setFromUnitVectors(UP_AXIS, TMP_DIR);
      rec.laserBeamMat.color.copy(beamColor);
      rec.laserBeamMat.opacity = opacity;
    }

    if (rec.laserReticleDisc && rec.laserReticleMesh && rec.laserReticleMat) {
      const blastR = rec.laserState === 'firing' ? 2.85 : 2.6;
      conformDiscToTerrain(
        rec.laserReticleDisc,
        target.x,
        target.z,
        blastR,
        this.getGroundHeight,
        0.16,
      );
      rec.laserReticleMat.uniforms.uProgress.value = progress;
      rec.laserReticleMat.uniforms.uTime.value = elapsed;
      rec.laserReticleMat.uniforms.uOpacity.value = opacity;
      if (rec.laserState === 'firing') {
        rec.laserReticleMat.uniforms.uOuterColor.value.copy(COLOR_CYAN);
        rec.laserReticleMat.uniforms.uFillColor.value.copy(COLOR_CYAN);
        rec.laserReticleMat.uniforms.uChargeColor.value.copy(COLOR_WHITE);
      } else {
        rec.laserReticleMat.uniforms.uOuterColor.value.copy(COLOR_DANGER_OUTER);
        rec.laserReticleMat.uniforms.uFillColor.value.copy(COLOR_DANGER_FILL);
        rec.laserReticleMat.uniforms.uChargeColor.value.copy(COLOR_DANGER_CHARGE);
      }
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

  private spawnShockwave(center: THREE.Vector3, maxRadius: number, colorHex: number): void {
    const disc = createTerrainConformingDisc(28, 2, 0.78);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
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
    conformDiscToTerrain(disc, center.x, center.z, 0.5, this.getGroundHeight, 0.16);
    this.scene.add(mesh);

    this.shockwaves.push({
      disc,
      mesh,
      mat,
      centerX: center.x,
      centerZ: center.z,
      age: 0,
      maxAge: 0.45,
      maxRadius,
    });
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

    // 3. Boss shockwave rings (at most 1-2 active during boss fights)
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.age += dt;
      const t = sw.age / sw.maxAge;
      if (t >= 1) {
        this.scene.remove(sw.mesh);
        sw.disc.geometry.dispose();
        sw.mat.dispose();
        this.shockwaves.splice(i, 1);
        continue;
      }
      const easeOut = 1 - (1 - t) * (1 - t);
      const r = 0.5 + easeOut * sw.maxRadius;
      conformDiscToTerrain(sw.disc, sw.centerX, sw.centerZ, r, this.getGroundHeight, 0.16);
      sw.mat.opacity = (1 - t) * 0.92;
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
    if (record.slamRingMesh) {
      this.scene.remove(record.slamRingMesh);
      record.slamDisc?.geometry.dispose();
      record.slamRingMat?.dispose();
      record.slamRingMesh = undefined;
      record.slamDisc = undefined;
      record.slamRingMat = undefined;
    }
    if (record.laserBeamMesh) {
      this.scene.remove(record.laserBeamMesh);
      record.laserBeamMat?.dispose();
      record.laserBeamMesh = undefined;
      record.laserBeamMat = undefined;
    }
    if (record.laserReticleMesh) {
      this.scene.remove(record.laserReticleMesh);
      record.laserReticleDisc?.geometry.dispose();
      record.laserReticleMat?.dispose();
      record.laserReticleMesh = undefined;
      record.laserReticleDisc = undefined;
      record.laserReticleMat = undefined;
    }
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
