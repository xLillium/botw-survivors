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
import { rng } from '../utils/rng';

interface EnemyRecord {
  instance: EnemyInstance;
  rig: EnemyRig;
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
  // Impact squash-and-stretch
  squashTimer: number;
  squashDuration: number;
  squashIntensity: number;
  // Death anticipation -> pop state
  dying: boolean;
  deathTimer: number;
  deathDuration: number;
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

interface EnemyProjectile {
  mesh: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  radius: number;
  damage: number;
  life: number;
  sourceKind: EnemyKind;
}

interface DeathPuffParticle {
  sprite: THREE.Sprite;
  vel: THREE.Vector3;
  baseScale: number;
  active: boolean;
}

interface DeathPuffSlot {
  active: boolean;
  group: THREE.Group;
  particles: DeathPuffParticle[];
  ring: THREE.Mesh;
  puffMat: THREE.SpriteMaterial;
  ringMat: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
  scale: number;
}

interface JellyDropSlot {
  active: boolean;
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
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
const DEATH_PUFF_POOL_SIZE = 24;
const DEATH_PUFF_MAX_PARTICLES = 8;
const JELLY_DROP_POOL_SIZE = 64;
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

export class EnemyManager implements IEnemyManager {
  private readonly scene: THREE.Scene;
  private readonly getGroundHeight: (x: number, z: number) => number;
  private readonly getObstacles?: () => readonly WorldObstacle[];
  private readonly res: SharedEnemyResources;

  private nextId = 1;
  private aliveCount = 0;
  private records: EnemyRecord[] = [];
  private recordById = new Map<number, EnemyRecord>();
  private instancesView: EnemyInstance[] = [];

  private projectiles: EnemyProjectile[] = [];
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
  private projectileGeo: THREE.OctahedronGeometry;
  private projectileMat: THREE.MeshBasicMaterial;
  private projectileHaloMat: THREE.MeshBasicMaterial;
  private laserBeamGeo: THREE.CylinderGeometry;
  private bloodMoonIntensity = 0;

  constructor(
    scene: THREE.Scene,
    getGroundHeight: (x: number, z: number) => number,
    getObstacles?: () => readonly WorldObstacle[],
  ) {
    this.scene = scene;
    this.getGroundHeight = getGroundHeight;
    this.getObstacles = getObstacles;
    this.res = createSharedEnemyResources();

    this.projectileGeo = new THREE.OctahedronGeometry(0.32, 1);
    // Warm saturated BotW danger palette for enemy projectiles with crisp selective HDR bloom
    this.projectileMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.9, 0.55, 0.08),
      toneMapped: false,
    });
    this.projectileHaloMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.45, 0.72, 0.12),
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    // Cylinder of height 1 aligned along +Y so we orient from eye to target cleanly
    this.laserBeamGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);

    // Pre-allocate feathered death puff + ring pool (zero per-frame allocations)
    for (let i = 0; i < DEATH_PUFF_POOL_SIZE; i++) {
      const group = new THREE.Group();
      group.visible = false;

      const puffMat = new THREE.SpriteMaterial({
        map: this.res.softPuffTexture,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });

      const particles: DeathPuffParticle[] = [];
      for (let j = 0; j < DEATH_PUFF_MAX_PARTICLES; j++) {
        const sprite = new THREE.Sprite(puffMat);
        sprite.visible = false;
        group.add(sprite);
        particles.push({
          sprite,
          vel: new THREE.Vector3(),
          baseScale: 0.45,
          active: false,
        });
      }

      const ringMat = new THREE.MeshBasicMaterial({
        map: this.res.puffRingTexture,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(this.res.geos.puffPlane, ringMat);
      ring.position.y = 0.08;
      ring.renderOrder = 3;
      group.add(ring);

      this.scene.add(group);
      this.deathPuffPool.push({
        active: false,
        group,
        particles,
        ring,
        puffMat,
        ringMat,
        age: 0,
        maxAge: 0.42,
        scale: 1,
      });
    }

    // Pre-allocate glossy translucent Chuchu jelly splat drop pool (zero per-frame allocations)
    for (let i = 0; i < JELLY_DROP_POOL_SIZE; i++) {
      const mesh = new THREE.Mesh(this.res.geos.jellyDrop, this.res.mats.chuchuBlueJelly);
      mesh.visible = false;
      mesh.castShadow = false;
      this.scene.add(mesh);
      this.jellyDropPool.push({
        active: false,
        mesh,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 0.8,
        baseScale: 1,
        bounced: false,
        settled: false,
        squashTimer: -1,
      });
    }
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

    const rig = createEnemyRig(kind, this.res, { isElite, isBoss });
    const groundY = this.getGroundHeight(pos.x, pos.z);
    const spawnPos = new THREE.Vector3(pos.x, groundY, pos.z);
    rig.root.position.copy(spawnPos);
    this.scene.add(rig.root);

    const maxHp = Math.round(base.hp * hpMult);
    const instance: EnemyInstance = {
      id: this.nextId++,
      kind,
      isBoss,
      isElite,
      pos: spawnPos,
      vel: new THREE.Vector3(),
      radius: base.radius * (isElite ? 1.2 : 1),
      hp: maxHp,
      maxHp,
      speed: base.speed * speedMult,
      damage: Math.round(base.damage * damageMult),
      xpValue: Math.round(base.xpValue * (isElite ? 2.5 : 1)),
      knockback: new THREE.Vector3(),
      hitFlash: 0,
      alive: true,
      mesh: rig.root,
    };

    const record: EnemyRecord = {
      instance,
      rig,
      baseScale: rig.visualRoot.scale.x,
      animPhase: rng() * Math.PI * 2,
      hoverHeight: base.hoverHeight,
      knockbackResist: isElite ? Math.min(0.65, base.knockbackResist + 0.25) : base.knockbackResist,
      deathColor: base.deathColor,
      facingAngle: 0,
      attackCooldown: kind === 'wizzrobe' ? 1.8 + rng() * 1.4 : kind === 'hinox' ? 3.2 : 3.6,
      kbVelX: 0,
      kbVelZ: 0,
      kbTimer: 1,
      kbDuration: 0.2,
      squashTimer: -1,
      squashDuration: 0.16,
      squashIntensity: 1,
      dying: false,
      deathTimer: 0,
      deathDuration: 0.1,
      slamState: 'idle',
      slamTimer: 0,
      laserState: 'idle',
      laserTimer: 0,
      laserTarget: new THREE.Vector3(),
      laserHitApplied: false,
    };

    this.records.push(record);
    this.recordById.set(instance.id, record);
    this.instancesView.push(instance);
    this.aliveCount += 1;

    return instance;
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

  public damageEnemy(
    enemy: EnemyInstance,
    amount: number,
    knockbackDir?: THREE.Vector3,
    knockbackForce = 0,
    isCrit = false,
  ): EnemyHitResult {
    const hitPos = new THREE.Vector3(
      enemy.pos.x,
      enemy.pos.y + Math.max(0.8, enemy.radius * 1.15),
      enemy.pos.z,
    );

    if (!enemy.alive || amount <= 0) {
      return {
        enemy,
        actualDamage: 0,
        killed: false,
        isCrit,
        hitPos,
      };
    }

    const record = this.recordById.get(enemy.id);
    const actualDamage = Math.min(enemy.hp, Math.max(1, Math.round(amount)));
    enemy.hp -= actualDamage;
    // Crisp white/parchment hit flash (~0.095-0.11s) with silhouette contour preserved
    enemy.hitFlash = isCrit ? 0.11 : 0.098;

    if (record) {
      this.setHitFlash(record.rig, true);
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
        // Begin death anticipation phase (~0.095-0.12s swell/squash-up + bright flash recoil -> pop!)
        record.dying = true;
        record.deathTimer = 0;
        record.deathDuration = enemy.isBoss ? 0.12 : 0.10;
        enemy.hitFlash = 0.16;
        this.setHitFlash(record.rig, true);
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

    return {
      enemy,
      actualDamage,
      killed,
      isCrit,
      hitPos,
    };
  }

  public damageArea(
    center: THREE.Vector3,
    radius: number,
    amount: number,
    knockbackForce = 0,
    isCrit = false,
  ): EnemyHitResult[] {
    const results: EnemyHitResult[] = [];
    // Reuse pre-allocated snapshot array (zero per-call slice allocation)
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
        results.push(this.damageEnemy(e, amount, TMP_VEC, knockbackForce, isCrit));
      }
    }
    this.damageSnapshot.length = 0;
    return results;
  }

  public clearAll(): void {
    for (let i = this.records.length - 1; i >= 0; i--) {
      this.cleanupRecordVisuals(this.records[i]);
    }
    this.records.length = 0;
    this.recordById.clear();
    this.instancesView.length = 0;
    this.aliveCount = 0;

    for (const p of this.projectiles) {
      this.scene.remove(p.mesh);
    }
    this.projectiles.length = 0;

    for (let i = 0; i < this.deathPuffPool.length; i++) {
      const puff = this.deathPuffPool[i];
      puff.active = false;
      puff.group.visible = false;
    }

    for (let i = 0; i < this.jellyDropPool.length; i++) {
      const drop = this.jellyDropPool[i];
      drop.active = false;
      drop.mesh.visible = false;
    }

    for (const sw of this.shockwaves) {
      this.scene.remove(sw.mesh);
      sw.disc.geometry.dispose();
      sw.mat.dispose();
    }
    this.shockwaves.length = 0;
  }

  public update(
    dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    playerRadius: number,
    callbacks: EnemyUpdateCallbacks,
  ): void {
    const clampedDt = Math.min(dt, 0.05);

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
          rec.rig.root.position.set(e.pos.x, e.pos.y, e.pos.z);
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
          rec.rig.bodyGroup.position.y += q * 0.18 * clampedDt * 8.0;
        }
        rec.rig.visualRoot.scale.set(rec.baseScale * sxz, rec.baseScale * sy, rec.baseScale * sxz);
        this.setHitFlash(rec.rig, true);

        if (rec.deathTimer >= rec.deathDuration) {
          TMP_VEC.set(e.pos.x, e.pos.y + Math.max(0.55, e.radius * 0.9), e.pos.z);
          this.spawnDeathPuff(TMP_VEC, rec.deathColor, e.isBoss ? 2.4 : e.isElite ? 1.35 : 1.0, e.kind);
          if (e.kind === 'chuchuBlue' || e.kind === 'chuchuFire' || e.kind === 'chuchuElectric') {
            this.spawnChuchuJellySplat(e.pos, e.kind, e.isElite ? 1.22 : 1.0);
          }
          this.removeRecord(rec);
        }
        continue;
      }

      if (!e.alive) continue;

      // Hit-flash countdown
      if (e.hitFlash > 0) {
        e.hitFlash -= clampedDt;
        if (e.hitFlash <= 0) {
          e.hitFlash = 0;
          this.setHitFlash(rec.rig, false);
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
      rec.rig.root.position.set(e.pos.x, groundY, e.pos.z);

      // Smoothly face player (or velocity direction)
      const targetAngle = Math.atan2(dirX, dirZ);
      let angleDiff = targetAngle - rec.facingAngle;
      while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
      while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
      rec.facingAngle += angleDiff * Math.min(1, clampedDt * (e.isBoss ? 4.5 : 9.0));
      rec.rig.visualRoot.rotation.y = rec.facingAngle;

      // Elastic impact squash-and-stretch (scaleY ~0.72, scaleXZ ~1.22 -> easeOutBack spring over 0.16s)
      if (rec.squashTimer >= 0) {
        rec.squashTimer += clampedDt;
        const u = Math.min(1, rec.squashTimer / Math.max(0.01, rec.squashDuration));
        const c1 = 1.70158;
        const c3 = c1 + 1;
        const um1 = u - 1;
        const easeOutBack = 1 + c3 * um1 * um1 * um1 + c1 * um1 * um1;
        const remain = 1 - easeOutBack;
        const sy = 1 - 0.28 * rec.squashIntensity * remain;
        const sxz = 1 + 0.22 * rec.squashIntensity * remain;
        rec.rig.visualRoot.scale.set(rec.baseScale * sxz, rec.baseScale * sy, rec.baseScale * sxz);
        if (u >= 1) {
          rec.squashTimer = -1;
          rec.rig.visualRoot.scale.setScalar(rec.baseScale);
        }
      }

      // Animate character rig with personality!
      this.animateRig(rec, clampedDt, elapsed, playerPos);

      // Player contact damage check
      const hitDist = e.radius + playerRadius;
      if (distSq <= hitDist * hitDist) {
        callbacks.onPlayerHit(e.damage, e.pos, e.kind);
      }
    }

    // 3. Update enemy projectiles (Wizzrobe orbs)
    this.updateProjectiles(clampedDt, elapsed, playerPos, playerRadius, callbacks);

    // 4. Update transient death puffs & boss shockwave rings
    this.updateVfx(clampedDt);
  }

  private animateRig(
    rec: EnemyRecord,
    _dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
  ): void {
    const { rig, animPhase, instance } = rec;
    const t = elapsed + animPhase;

    if (rig.ring) {
      rig.ring.rotation.z = elapsed * (instance.isBoss ? 0.9 : 1.4);
    }

    switch (instance.kind) {
      case 'chuchuBlue':
      case 'chuchuFire':
      case 'chuchuElectric': {
        const hopWave = Math.sin(t * 5.8);
        const hopLift = Math.max(0, hopWave);
        const squash = hopWave < 0 ? hopWave * 0.2 : hopLift * 0.26;
        rig.bodyGroup.position.y = hopLift * 0.56;
        rig.bodyGroup.scale.set(1 - squash * 0.55, 1 + squash, 1 - squash * 0.55);
        rig.bodyGroup.rotation.z = Math.cos(t * 2.9) * 0.08;
        if (rig.orbitDecor) {
          rig.orbitDecor.rotation.y = elapsed * (instance.kind === 'chuchuElectric' ? 6.5 : 3.2);
          rig.orbitDecor.position.y = 0.56 + Math.sin(t * 4.5) * 0.08;
        }
        break;
      }

      case 'boko': {
        const stride = t * 9.5;
        const swing = Math.sin(stride);
        rig.bodyGroup.position.y = Math.abs(swing) * 0.14;
        rig.bodyGroup.rotation.z = swing * 0.14;
        rig.bodyGroup.rotation.x = 0.14; // Eager forward charge lean!
        if (rig.head) {
          rig.head.rotation.z = -swing * 0.12;
          rig.head.rotation.x = Math.sin(stride * 2) * 0.08;
        }
        if (rig.leftLeg && rig.rightLeg) {
          rig.leftLeg.rotation.x = swing * 0.72;
          rig.rightLeg.rotation.x = -swing * 0.72;
        }
        if (rig.leftArm && rig.rightArm) {
          rig.leftArm.rotation.x = -swing * 0.75;
          // Club arm shakes overhead energetically!
          rig.rightArm.rotation.x = -0.55 + Math.sin(stride + 0.6) * 0.65;
        }
        break;
      }

      case 'keese': {
        const flap = Math.sin(t * 14.5);
        const hover = rec.hoverHeight + Math.sin(t * 4.2) * 0.34;
        rig.bodyGroup.position.y = hover;
        rig.bodyGroup.rotation.x = 0.22;
        rig.bodyGroup.rotation.z = Math.sin(t * 3.1) * 0.2;
        if (rig.leftWing && rig.rightWing) {
          rig.leftWing.rotation.z = -0.1 + flap * 0.72;
          rig.rightWing.rotation.z = 0.1 - flap * 0.72;
        }
        // Subtle shadow shrink when higher up
        const shadowScale = Math.max(0.38, (instance.radius * 1.18) * (1.2 - hover * 0.22));
        rig.shadow.scale.set(shadowScale, 1, shadowScale);
        break;
      }

      case 'stalknight': {
        const march = t * 7.2;
        const swing = Math.sin(march);
        rig.bodyGroup.position.y = Math.abs(swing) * 0.08;
        rig.bodyGroup.rotation.z = swing * 0.07;
        if (rig.head) {
          // Clacky skeleton head rattle
          rig.head.rotation.y = Math.sin(t * 3.4) * 0.16;
          rig.head.rotation.z = Math.sin(march * 2) * 0.09;
        }
        if (rig.leftLeg && rig.rightLeg) {
          rig.leftLeg.rotation.x = swing * 0.62;
          rig.rightLeg.rotation.x = -swing * 0.62;
        }
        if (rig.leftArm && rig.rightArm) {
          rig.leftArm.rotation.x = -0.25 + swing * 0.22;
          rig.rightArm.rotation.x = -0.28 - swing * 0.55;
        }
        break;
      }

      case 'wizzrobe': {
        const hover = rec.hoverHeight + Math.sin(t * 3.6) * 0.34;
        rig.bodyGroup.position.y = hover;
        rig.bodyGroup.rotation.z = Math.sin(t * 2.8) * 0.16;
        rig.bodyGroup.rotation.x = 0.12 + Math.cos(t * 3.6) * 0.06;
        if (rig.head) {
          rig.head.rotation.z = -Math.sin(t * 2.8) * 0.14;
        }
        if (rig.leftArm && rig.rightArm) {
          rig.leftArm.rotation.x = Math.sin(t * 4.2) * 0.35;
          rig.rightArm.rotation.x = -0.35 + Math.cos(t * 4.2) * 0.35;
        }
        if (rig.staffOrb) {
          rig.staffOrb.rotation.y = elapsed * 4.8;
          // Imminent cast telegraph: swell staff orb brightly in final 0.55s before firing
          const castCharge = rec.attackCooldown < 0.55 ? 1 - Math.max(0, rec.attackCooldown) / 0.55 : 0;
          const pulse = 1 + Math.sin(elapsed * (8 + castCharge * 18)) * 0.16 + castCharge * 0.58;
          rig.staffOrb.scale.set(0.18 * pulse, 0.22 * pulse, 0.18 * pulse);
        }
        break;
      }

      case 'hinox': {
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
            // Raise giant tree club dramatically overhead!
            const p = Math.min(1, rec.slamTimer / 1.05);
            rig.rightArm.rotation.x = -0.35 - p * 2.25;
            rig.bodyGroup.rotation.x = -p * 0.22;
          } else if (rec.slamState === 'recover') {
            // Club smashed into ground, recovering
            const p = Math.min(1, rec.slamTimer / 0.55);
            rig.rightArm.rotation.x = 0.95 * (1 - p) - 0.35 * p;
            rig.bodyGroup.rotation.x = 0.28 * (1 - p);
          } else {
            rig.rightArm.rotation.x = -0.35 + swing * 0.36;
            rig.bodyGroup.rotation.x = 0.06;
          }
        }
        break;
      }

      case 'guardian': {
        const moving = rec.laserState === 'idle';
        const gait = elapsed * (moving ? 6.4 : 1.5);
        rig.bodyGroup.position.y = Math.sin(gait * 2) * (moving ? 0.12 : 0.04);

        // Rotate Guardian dome head to track player directly!
        if (rig.guardianHead) {
          const dx = playerPos.x - instance.pos.x;
          const dz = playerPos.z - instance.pos.z;
          const worldAngle = Math.atan2(dx, dz);
          rig.guardianHead.rotation.y = worldAngle - rec.facingAngle;
        }

        // 6 articulated spider legs stepping in alternating tripod gait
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
        break;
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

        // Create terrain-conforming multi-ring warm danger telegraph on ground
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
        // SLAM IMPACT!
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

    // recover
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
      if (rec.rig.guardianGlowMat) {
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

    // Compute eye world position
    const eyeY = rec.instance.pos.y + 2.45;
    TMP_EYE.set(rec.instance.pos.x, eyeY, rec.instance.pos.z);

    if (rec.laserState === 'tracking') {
      rec.laserTimer += dt;
      // Smoothly track player during cyan->crimson telegraph
      rec.laserTarget.lerp(playerPos, Math.min(1, dt * 6.5));
      const p = Math.min(1, rec.laserTimer / 1.3);

      if (rec.rig.guardianGlowMat) {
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
      // Brief 0.35s freeze on target with frantic crimson/orange flash so player can dodge-dash!
      rec.laserTimer += dt;
      const flash = Math.sin(elapsed * 48) > 0;
      const lockP = Math.min(1, rec.laserTimer / 0.35);
      if (rec.rig.guardianGlowMat) {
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

    // Firing high-energy beam burst (0.38s)
    rec.laserTimer += dt;
    const fade = 1 - Math.min(1, rec.laserTimer / 0.38);
    if (rec.rig.guardianGlowMat) {
      rec.rig.guardianGlowMat.color.copy(COLOR_CYAN_HDR);
    }
    this.positionLaserVisuals(rec, TMP_EYE, rec.laserTarget, 0.42 * fade + 0.08, fade, COLOR_CYAN_HDR, 1.0, elapsed);

    if (!rec.laserHitApplied) {
      rec.laserHitApplied = true;
      // Check impact zone + beam corridor
      const blastRadius = 2.6 + playerRadius;
      const dx = playerPos.x - rec.laserTarget.x;
      const dz = playerPos.z - rec.laserTarget.z;
      const inBlast = dx * dx + dz * dz <= blastRadius * blastRadius;
      const inBeam = this.pointToSegmentDistSqXZ(
        playerPos.x,
        playerPos.z,
        rec.instance.pos.x,
        rec.instance.pos.z,
        rec.laserTarget.x,
        rec.laserTarget.z,
      ) <= (0.85 + playerRadius) * (0.85 + playerRadius);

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
    const startPos = new THREE.Vector3(
      rec.instance.pos.x,
      rec.instance.pos.y + 1.5,
      rec.instance.pos.z,
    );
    const dir = new THREE.Vector3(
      playerPos.x - startPos.x,
      0,
      playerPos.z - startPos.z,
    );
    if (dir.lengthSq() < 0.001) dir.set(0, 0, 1);
    dir.normalize();

    const orbGroup = new THREE.Group();
    const core = new THREE.Mesh(this.projectileGeo, this.projectileMat);
    orbGroup.add(core);
    const halo = new THREE.Mesh(this.res.geos.ringThin, this.projectileHaloMat);
    halo.scale.set(0.58, 1, 0.58);
    halo.rotation.x = Math.PI / 2;
    orbGroup.add(halo);
    orbGroup.position.copy(startPos);
    this.scene.add(orbGroup);

    this.projectiles.push({
      mesh: orbGroup,
      pos: startPos,
      vel: dir.multiplyScalar(9.6),
      radius: 0.42,
      damage: rec.instance.damage,
      life: 3.4,
      sourceKind: 'wizzrobe',
    });
  }

  private updateProjectiles(
    dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    playerRadius: number,
    callbacks: EnemyUpdateCallbacks,
  ): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      p.pos.x += p.vel.x * dt;
      p.pos.z += p.vel.z * dt;
      p.pos.y = this.getGroundHeight(p.pos.x, p.pos.z) + 1.05 + Math.sin(elapsed * 9 + i) * 0.12;
      p.mesh.position.copy(p.pos);
      p.mesh.rotation.y += dt * 6;
      p.mesh.rotation.x += dt * 4;

      const dx = p.pos.x - playerPos.x;
      const dz = p.pos.z - playerPos.z;
      const hitR = p.radius + playerRadius;
      if (dx * dx + dz * dz <= hitR * hitR) {
        callbacks.onPlayerHit(p.damage, p.pos, p.sourceKind);
        this.scene.remove(p.mesh);
        this.projectiles.splice(i, 1);
        continue;
      }

      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        this.projectiles.splice(i, 1);
      }
    }
  }

  private spawnDeathPuff(pos: THREE.Vector3, colorHex: number, scale: number, kind: EnemyKind): void {
    const slot = this.deathPuffPool[this.deathPuffCursor];
    this.deathPuffCursor = (this.deathPuffCursor + 1) % this.deathPuffPool.length;

    slot.active = true;
    slot.age = 0;
    slot.maxAge = scale > 1.8 ? 0.56 : 0.42;
    slot.scale = scale;
    slot.group.visible = true;
    const groundY = this.getGroundHeight(pos.x, pos.z);
    slot.group.position.set(pos.x, groundY, pos.z);

    // Painterly BotW smoke/malice tint (softened so puffs never read as harsh opaque blobs)
    const isChuchu = kind === 'chuchuBlue' || kind === 'chuchuFire' || kind === 'chuchuElectric';
    TMP_COLOR.setHex(colorHex);
    if (!isChuchu && kind !== 'stalknight' && kind !== 'guardian') {
      TMP_COLOR.lerp(COLOR_WARM_SMOKE, 0.34);
    }
    slot.puffMat.color.copy(TMP_COLOR);
    slot.puffMat.opacity = 0.72;

    slot.ringMat.color.setHex(colorHex);
    slot.ringMat.opacity = 0.78;
    slot.ring.position.y = 0.14;
    slot.ring.scale.set(0.35 * scale, 1, 0.35 * scale);

    const count = scale > 1.8 ? DEATH_PUFF_MAX_PARTICLES : 6;
    const localStartY = Math.max(0.35, pos.y - groundY);
    for (let i = 0; i < slot.particles.length; i++) {
      const pt = slot.particles[i];
      if (i < count) {
        pt.active = true;
        pt.sprite.visible = true;
        const a = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.55;
        const speed = (1.8 + rng() * 2.1) * scale;
        pt.baseScale = (0.58 + rng() * 0.34) * scale;
        pt.sprite.position.set(Math.cos(a) * 0.18 * scale, localStartY, Math.sin(a) * 0.18 * scale);
        pt.sprite.scale.set(pt.baseScale * 0.65, pt.baseScale * 0.65, 1);
        pt.vel.set(Math.cos(a) * speed, (1.9 + rng() * 1.9) * scale, Math.sin(a) * speed);
      } else {
        pt.active = false;
        pt.sprite.visible = false;
      }
    }
  }

  private spawnChuchuJellySplat(
    pos: THREE.Vector3,
    kind: 'chuchuBlue' | 'chuchuFire' | 'chuchuElectric',
    scale: number,
  ): void {
    const jellyMat =
      kind === 'chuchuFire'
        ? this.res.mats.chuchuFireJelly
        : kind === 'chuchuElectric'
          ? this.res.mats.chuchuElecJelly
          : this.res.mats.chuchuBlueJelly;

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

      drop.pos.set(
        pos.x + Math.cos(angle) * 0.22 * scale,
        pos.y + 0.48 * scale,
        pos.z + Math.sin(angle) * 0.22 * scale,
      );
      drop.vel.set(Math.cos(angle) * horizSpeed, upSpeed, Math.sin(angle) * horizSpeed);

      drop.mesh.material = jellyMat;
      drop.mesh.position.copy(drop.pos);
      drop.mesh.scale.setScalar(drop.baseScale);
      drop.mesh.visible = true;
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
    // Update pooled feathered radial death puff rings & smoke clouds
    const drag = Math.exp(-3.6 * dt);
    for (let i = 0; i < this.deathPuffPool.length; i++) {
      const puff = this.deathPuffPool[i];
      if (!puff.active) continue;
      puff.age += dt;
      const t = puff.age / puff.maxAge;
      if (t >= 1) {
        puff.active = false;
        puff.group.visible = false;
        continue;
      }

      const invT = 1 - t;
      const easeOutCubic = 1 - invT * invT * invT;
      puff.puffMat.opacity = 0.72 * invT * Math.sqrt(invT);
      puff.ringMat.opacity = 0.78 * invT * invT;
      const ringS = (0.35 + easeOutCubic * 1.55) * puff.scale;
      puff.ring.scale.set(ringS, 1, ringS);

      for (let j = 0; j < puff.particles.length; j++) {
        const pt = puff.particles[j];
        if (!pt.active) continue;
        pt.sprite.position.addScaledVector(pt.vel, dt);
        pt.vel.x *= drag;
        pt.vel.z *= drag;
        pt.vel.y = pt.vel.y * drag + 0.65 * dt; // soft billowing lift
        // Swell smoothly in first 35%, then softly taper as smoke fades
        const billow = t < 0.35 ? 0.65 + (t / 0.35) * 0.6 : 1.25 - ((t - 0.35) / 0.65) * 0.45;
        const s = Math.max(0.05, pt.baseScale * billow);
        pt.sprite.scale.set(s, s, 1);
      }
    }

    // Update pooled bouncing glossy Chuchu jelly splat drops
    for (let i = 0; i < this.jellyDropPool.length; i++) {
      const drop = this.jellyDropPool[i];
      if (!drop.active) continue;
      drop.age += dt;
      if (drop.age >= drop.maxAge) {
        drop.active = false;
        drop.mesh.visible = false;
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
            // Bounce cleanly once with glossy splat squash!
            drop.bounced = true;
            drop.vel.y = Math.max(1.8, Math.abs(drop.vel.y) * 0.44);
            drop.vel.x *= 0.62;
            drop.vel.z *= 0.62;
            drop.squashTimer = 0;
          } else {
            // Settle into a glossy puddle drop before shrinking away
            drop.settled = true;
            drop.vel.set(0, 0, 0);
            drop.squashTimer = 0;
          }
        }
      }

      drop.mesh.position.copy(drop.pos);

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
        // Subtle airborne velocity stretch
        const stretch = Math.min(0.32, Math.abs(drop.vel.y) * 0.045);
        sy = 1.0 + stretch;
        sxz = 1.0 - stretch * 0.42;
      }

      const s = drop.baseScale * shrink;
      drop.mesh.scale.set(s * sxz, s * sy, s * sxz);
    }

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

  private removeRecord(record: EnemyRecord): void {
    this.cleanupRecordVisuals(record);
    this.recordById.delete(record.instance.id);
    const idx = this.records.indexOf(record);
    if (idx !== -1) {
      const last = this.records.length - 1;
      if (idx !== last) {
        this.records[idx] = this.records[last];
        this.instancesView[idx] = this.instancesView[last];
      }
      this.records.pop();
      this.instancesView.pop();
    }
  }

  private cleanupRecordVisuals(record: EnemyRecord): void {
    this.scene.remove(record.rig.root);
    if (record.slamRingMesh) {
      this.scene.remove(record.slamRingMesh);
      record.slamDisc?.geometry.dispose();
      record.slamRingMat?.dispose();
    }
    if (record.laserBeamMesh) {
      this.scene.remove(record.laserBeamMesh);
      record.laserBeamMat?.dispose();
    }
    if (record.laserReticleMesh) {
      this.scene.remove(record.laserReticleMesh);
      record.laserReticleDisc?.geometry.dispose();
      record.laserReticleMat?.dispose();
    }
    for (const mat of record.rig.ownedMaterials) {
      mat.dispose();
    }
    for (const geo of record.rig.ownedGeometries) {
      geo.dispose();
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
    for (let i = 0; i < this.deathPuffPool.length; i++) {
      const puff = this.deathPuffPool[i];
      this.scene.remove(puff.group);
      puff.puffMat.dispose();
      puff.ringMat.dispose();
    }
    this.deathPuffPool.length = 0;

    for (let i = 0; i < this.jellyDropPool.length; i++) {
      this.scene.remove(this.jellyDropPool[i].mesh);
    }
    this.jellyDropPool.length = 0;

    this.projectileGeo.dispose();
    this.projectileMat.dispose();
    this.projectileHaloMat.dispose();
    this.laserBeamGeo.dispose();
    this.res.dispose();
  }
}
