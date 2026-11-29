import * as THREE from 'three';
import type {
  EnemyInstance,
  EnemyKind,
  EnemyHitResult,
  EnemyUpdateCallbacks,
  IEnemyManager,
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
  animPhase: number;
  hoverHeight: number;
  knockbackResist: number;
  deathColor: number;
  facingAngle: number;
  attackCooldown: number;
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

interface DeathPuff {
  group: THREE.Group;
  particles: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3; baseScale: number }>;
  ring: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  ringMat: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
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
const TMP_VEC = new THREE.Vector3();
const TMP_EYE = new THREE.Vector3();
const TMP_DIR = new THREE.Vector3();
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
  private readonly res: SharedEnemyResources;

  private nextId = 1;
  private records: EnemyRecord[] = [];
  private recordById = new Map<number, EnemyRecord>();
  private instancesView: EnemyInstance[] = [];

  private projectiles: EnemyProjectile[] = [];
  private deathPuffs: DeathPuff[] = [];
  private shockwaves: ShockwaveRing[] = [];

  // Reused spatial hash grid for O(N) separation
  private spatialGrid = new Map<number, EnemyRecord[]>();
  private projectileGeo: THREE.OctahedronGeometry;
  private projectileMat: THREE.MeshBasicMaterial;
  private projectileHaloMat: THREE.MeshBasicMaterial;
  private laserBeamGeo: THREE.CylinderGeometry;
  private bloodMoonIntensity = 0;

  constructor(scene: THREE.Scene, getGroundHeight: (x: number, z: number) => number) {
    this.scene = scene;
    this.getGroundHeight = getGroundHeight;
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
      animPhase: rng() * Math.PI * 2,
      hoverHeight: base.hoverHeight,
      knockbackResist: isElite ? Math.min(0.65, base.knockbackResist + 0.25) : base.knockbackResist,
      deathColor: base.deathColor,
      facingAngle: 0,
      attackCooldown: kind === 'wizzrobe' ? 1.8 + rng() * 1.4 : kind === 'hinox' ? 3.2 : 3.6,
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

    return instance;
  }

  public getEnemies(): readonly EnemyInstance[] {
    return this.instancesView;
  }

  public getActiveCount(): number {
    return this.records.length;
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
    enemy.hitFlash = 0.11;

    if (record) {
      this.setHitFlash(record.rig, true);
      if (knockbackDir && knockbackForce > 0) {
        const effForce = knockbackForce * (1 - record.knockbackResist);
        if (effForce > 0.05) {
          TMP_DIR.copy(knockbackDir);
          TMP_DIR.y = 0;
          const lenSq = TMP_DIR.lengthSq();
          if (lenSq > 0.0001) {
            TMP_DIR.divideScalar(Math.sqrt(lenSq));
            enemy.knockback.x += TMP_DIR.x * effForce;
            enemy.knockback.z += TMP_DIR.z * effForce;
          }
        }
      }
    }

    let killed = false;
    if (enemy.hp <= 0) {
      enemy.hp = 0;
      enemy.alive = false;
      killed = true;
      if (record) {
        this.spawnDeathPuff(hitPos, record.deathColor, enemy.isBoss ? 2.4 : enemy.isElite ? 1.35 : 1.0);
        this.removeRecord(record);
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
    // Snapshot list because killing removes from this.records
    const snapshot = this.records.slice();
    for (let i = 0; i < snapshot.length; i++) {
      const rec = snapshot[i];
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
    return results;
  }

  public clearAll(): void {
    for (let i = this.records.length - 1; i >= 0; i--) {
      this.cleanupRecordVisuals(this.records[i]);
    }
    this.records.length = 0;
    this.recordById.clear();
    this.instancesView.length = 0;

    for (const p of this.projectiles) {
      this.scene.remove(p.mesh);
    }
    this.projectiles.length = 0;

    for (const puff of this.deathPuffs) {
      this.scene.remove(puff.group);
      puff.mat.dispose();
      puff.ringMat.dispose();
    }
    this.deathPuffs.length = 0;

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

    // 1. Rebuild spatial hash grid for O(N) enemy separation
    this.spatialGrid.clear();
    for (let i = 0; i < this.records.length; i++) {
      const rec = this.records[i];
      const cx = Math.floor(rec.instance.pos.x / CELL_SIZE);
      const cz = Math.floor(rec.instance.pos.z / CELL_SIZE);
      const key = ((cx + 32768) << 16) ^ (cz + 32768);
      let bucket = this.spatialGrid.get(key);
      if (!bucket) {
        bucket = [];
        this.spatialGrid.set(key, bucket);
      }
      bucket.push(rec);
    }

    // 2. Update every active enemy
    for (let i = 0; i < this.records.length; i++) {
      const rec = this.records[i];
      const e = rec.instance;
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

      // Integrate velocity + damped knockback
      const vx = moveX * e.speed * moveScale + sepX + e.knockback.x;
      const vz = moveZ * e.speed * moveScale + sepZ + e.knockback.z;
      e.vel.set(vx, 0, vz);
      e.pos.x += vx * clampedDt;
      e.pos.z += vz * clampedDt;

      // Exponential knockback decay
      const kbDecay = Math.exp(-9.5 * clampedDt);
      e.knockback.x *= kbDecay;
      e.knockback.z *= kbDecay;
      if (Math.abs(e.knockback.x) < 0.02) e.knockback.x = 0;
      if (Math.abs(e.knockback.z) < 0.02) e.knockback.z = 0;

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

  private spawnDeathPuff(pos: THREE.Vector3, colorHex: number, scale: number): void {
    // Cap concurrent puffs tightly so rapid multi-kills never bury Link in opaque blobs
    if (this.deathPuffs.length > 22) {
      const oldest = this.deathPuffs.shift();
      if (oldest) {
        this.scene.remove(oldest.group);
        oldest.mat.dispose();
        oldest.ringMat.dispose();
      }
    }

    const group = new THREE.Group();
    group.position.copy(pos);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    const ringMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const particles: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3; baseScale: number }> = [];
    const count = scale > 1.8 ? 6 : 4;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rng() * 0.5;
      const speed = (2.1 + rng() * 2.2) * scale;
      const mesh = new THREE.Mesh(this.res.geos.lowSphere, mat);
      const baseScale = (0.14 + rng() * 0.09) * scale;
      mesh.scale.setScalar(baseScale);
      group.add(mesh);
      particles.push({
        mesh,
        vel: new THREE.Vector3(
          Math.cos(a) * speed,
          (2.0 + rng() * 2.2) * scale,
          Math.sin(a) * speed,
        ),
        baseScale,
      });
    }

    const ring = new THREE.Mesh(this.res.geos.ringThin, ringMat);
    ring.scale.set(0.35 * scale, 1, 0.35 * scale);
    group.add(ring);

    this.scene.add(group);
    this.deathPuffs.push({
      group,
      particles,
      ring,
      mat,
      ringMat,
      age: 0,
      maxAge: 0.34,
    });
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
    for (let i = this.deathPuffs.length - 1; i >= 0; i--) {
      const puff = this.deathPuffs[i];
      puff.age += dt;
      const t = puff.age / puff.maxAge;
      if (t >= 1) {
        this.scene.remove(puff.group);
        puff.mat.dispose();
        puff.ringMat.dispose();
        this.deathPuffs.splice(i, 1);
        continue;
      }

      const easeOut = 1 - (1 - t) * (1 - t);
      puff.mat.opacity = (1 - t) * 0.62;
      puff.ringMat.opacity = (1 - t) * 0.52;
      const ringS = 0.35 + easeOut * 1.45;
      puff.ring.scale.set(ringS, 1, ringS);

      for (let j = 0; j < puff.particles.length; j++) {
        const pt = puff.particles[j];
        pt.mesh.position.addScaledVector(pt.vel, dt);
        pt.vel.y -= 7.2 * dt;
        const s = pt.baseScale * (1 - t * 0.82);
        pt.mesh.scale.setScalar(Math.max(0.015, s));
      }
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
    this.projectileGeo.dispose();
    this.projectileMat.dispose();
    this.projectileHaloMat.dispose();
    this.laserBeamGeo.dispose();
    this.res.dispose();
  }
}
