import * as THREE from 'three';
import {
  WEAPON_META,
  type EnemyHitResult,
  type EnemyInstance,
  type IEnemyManager,
  type IWeaponManager,
  type PlayerState,
  type WeaponDamageStat,
  type WeaponId,
  type WeaponSlotState,
  type WeaponUpdateCallbacks,
} from '../types';
import { getWeaponSpec, type WeaponLevelSpec } from './WeaponDefinitions';
import { WeaponVFX } from './WeaponVFX';

interface WeaponRuntime {
  id: WeaponId;
  level: number;
  evolved: boolean;
  cooldownTimer: number;
  maxCooldown: number;
  totalDamage: number;
  order: number;
}

interface SkywardWaveProj {
  mesh: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  radius: number;
  damage: number;
  knockback: number;
  critChance: number;
  life: number;
  maxLife: number;
  hitIds: Set<number>;
}

interface BoomerangProj {
  mesh: THREE.Group;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  perp: THREE.Vector3;
  speed: number;
  curveSign: number;
  radius: number;
  damage: number;
  knockback: number;
  critChance: number;
  evolved: boolean;
  age: number;
  maxAge: number;
  returning: boolean;
  hitCooldowns: Map<number, number>;
}

interface BombProj {
  mesh: THREE.Group;
  targetRing: THREE.Mesh;
  targetRingMat: THREE.MeshBasicMaterial;
  startPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  age: number;
  flightTime: number;
  arcHeight: number;
  blastRadius: number;
  damage: number;
  knockback: number;
  critChance: number;
  evolved: boolean;
  chainCount: number;
}

interface DelayedExplosion {
  pos: THREE.Vector3;
  delay: number;
  radius: number;
  damage: number;
  knockback: number;
  critChance: number;
  evolved: boolean;
}

interface WhirlwindProj {
  group: THREE.Group;
  funnelOuter: THREE.Mesh;
  funnelInner: THREE.Mesh;
  leafOrbit: THREE.Group;
  disposeVisual: () => void;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  turnRate: number;
  radius: number;
  damage: number;
  knockback: number;
  critChance: number;
  evolved: boolean;
  age: number;
  maxAge: number;
  tickTimer: number;
}

interface OrbiterNode {
  mesh: THREE.Group;
  angleOffset: number;
}

const ALL_WEAPON_IDS: readonly WeaponId[] = [
  'broadsword',
  'boomerang',
  'bomb',
  'orbiter',
  'lightning',
  'whirlwind',
];

const TMP_DIR = new THREE.Vector3();
const TMP_POS = new THREE.Vector3();

export class WeaponManager implements IWeaponManager {
  private readonly scene: THREE.Scene;
  private readonly getGroundHeight: (x: number, z: number) => number;
  private readonly vfx: WeaponVFX;

  private weapons = new Map<WeaponId, WeaponRuntime>();
  private unlockCounter = 0;

  // Sword combo counter
  private swordSwingCount = 0;

  // Active projectile pools
  private skywardWaves: SkywardWaveProj[] = [];
  private boomerangs: BoomerangProj[] = [];
  private bombs: BombProj[] = [];
  private delayedExplosions: DelayedExplosion[] = [];
  private whirlwinds: WhirlwindProj[] = [];

  // Orbiter persistent system
  private orbiterNodes: OrbiterNode[] = [];
  private orbiterAngle = 0;
  private orbiterActiveTimer = 0;
  private orbiterActive = false;
  private orbiterDirty = true;
  private orbiterHitCooldowns = new Map<number, number>();
  private orbiterLastCount = 0;
  private orbiterLastEvolved = false;

  // Dash burst queued from triggerDashBurst
  private pendingDashBurstPos: THREE.Vector3 | null = null;
  private pendingDashBurstMight = 1;
  private pendingDashBurstArea = 1;

  // Audio throttle so simultaneous AoE hits sound crisp without distortion
  private hitSfxCooldown = 0;

  constructor(scene: THREE.Scene, getGroundHeight: (x: number, z: number) => number) {
    this.scene = scene;
    this.getGroundHeight = getGroundHeight;
    this.vfx = new WeaponVFX(scene);
    this.initWeaponMap();
  }

  private initWeaponMap(): void {
    this.weapons.clear();
    this.unlockCounter = 0;
    for (const id of ALL_WEAPON_IDS) {
      this.weapons.set(id, {
        id,
        level: 0,
        evolved: false,
        cooldownTimer: 0,
        maxCooldown: 1,
        totalDamage: 0,
        order: 999,
      });
    }
  }

  public setWeaponLevel(id: WeaponId, level: number, evolved = false): void {
    const rt = this.weapons.get(id);
    if (!rt) return;

    const clamped = Math.max(0, Math.min(WEAPON_META[id].maxLevel, level));
    const wasLocked = rt.level === 0;
    rt.level = clamped;
    rt.evolved = evolved && clamped > 0;

    if (wasLocked && clamped > 0) {
      rt.order = ++this.unlockCounter;
      rt.cooldownTimer = 0.1; // Fire almost immediately upon unlocking!
    }

    if (id === 'orbiter') {
      this.orbiterDirty = true;
      if (clamped > 0 && (wasLocked || rt.evolved)) {
        this.orbiterActive = true;
        const spec = getWeaponSpec('orbiter', clamped, rt.evolved);
        this.orbiterActiveTimer = spec.duration;
        rt.cooldownTimer = 0;
      }
    }
  }

  public getWeaponLevel(id: WeaponId): number {
    return this.weapons.get(id)?.level ?? 0;
  }

  public isEvolved(id: WeaponId): boolean {
    return this.weapons.get(id)?.evolved ?? false;
  }

  public getWeaponStates(): WeaponSlotState[] {
    const owned = Array.from(this.weapons.values())
      .filter((w) => w.level > 0)
      .sort((a, b) => a.order - b.order);

    return owned.map((w) => {
      const meta = WEAPON_META[w.id];
      const ratio =
        w.id === 'orbiter' && (w.evolved || this.orbiterActive)
          ? 0
          : w.maxCooldown > 0
            ? Math.max(0, Math.min(1, w.cooldownTimer / w.maxCooldown))
            : 0;
      return {
        id: w.id,
        name: w.evolved ? meta.evolvedName : meta.name,
        level: w.level,
        maxLevel: meta.maxLevel,
        evolved: w.evolved,
        evolvedName: meta.evolvedName,
        cooldownRatio: ratio,
        accentColor: meta.accentColor,
      };
    });
  }

  public getDamageStats(elapsedSec: number): WeaponDamageStat[] {
    const denom = Math.max(1, elapsedSec);
    return Array.from(this.weapons.values())
      .filter((w) => w.level > 0 || w.totalDamage > 0)
      .sort((a, b) => b.totalDamage - a.totalDamage)
      .map((w) => {
        const meta = WEAPON_META[w.id];
        return {
          id: w.id,
          name: w.evolved ? meta.evolvedName : meta.name,
          evolved: w.evolved,
          totalDamage: Math.round(w.totalDamage),
          dps: Math.round(w.totalDamage / denom),
          accentColor: meta.accentColor,
        };
      });
  }

  public triggerDashBurst(player: PlayerState): void {
    const radius = 3.5 * player.areaMult;
    this.vfx.spawnDashBurst(player.pos, radius);
    this.pendingDashBurstPos = player.pos.clone();
    this.pendingDashBurstMight = player.might;
    this.pendingDashBurstArea = player.areaMult;
  }

  public reset(): void {
    this.clearProjectiles();
    this.vfx.clearAll();
    this.initWeaponMap();
    this.swordSwingCount = 0;
    this.orbiterAngle = 0;
    this.orbiterActiveTimer = 0;
    this.orbiterActive = false;
    this.orbiterDirty = true;
    this.orbiterHitCooldowns.clear();
    this.pendingDashBurstPos = null;
  }

  public update(
    dt: number,
    elapsed: number,
    player: PlayerState,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    const clampedDt = Math.min(dt, 0.05);
    this.hitSfxCooldown = Math.max(0, this.hitSfxCooldown - clampedDt);

    // Handle queued dash wind-burst knockback
    if (this.pendingDashBurstPos) {
      const center = this.pendingDashBurstPos;
      this.pendingDashBurstPos = null;
      const radius = 3.5 * this.pendingDashBurstArea;
      const dmg = Math.round(16 * this.pendingDashBurstMight);
      callbacks.onPropAreaHit?.(center, radius);
      const hits = enemies.damageArea(center, radius, dmg, 10.5, false);
      for (const hit of hits) {
        this.processHitResult('broadsword', hit, 0x62ffd9, callbacks);
      }
    }

    // 1. Update weapon cooldowns & auto-fire
    for (const id of ALL_WEAPON_IDS) {
      const rt = this.weapons.get(id);
      if (!rt || rt.level <= 0) continue;

      const spec = getWeaponSpec(id, rt.level, rt.evolved);
      if (id === 'orbiter') {
        this.updateOrbiterSystem(clampedDt, elapsed, rt, spec, player, enemies, callbacks);
        continue;
      }

      const effCd = Math.max(0.18, spec.cooldown * player.cooldownMult);
      rt.maxCooldown = effCd;
      rt.cooldownTimer -= clampedDt;
      if (rt.cooldownTimer <= 0) {
        rt.cooldownTimer = effCd;
        this.fireWeapon(rt, spec, player, enemies, callbacks);
      }
    }

    // 2. Update active projectiles
    this.updateSkywardWaves(clampedDt, enemies, callbacks);
    this.updateBoomerangs(clampedDt, player, enemies, callbacks);
    this.updateBombs(clampedDt, enemies, callbacks);
    this.updateDelayedExplosions(clampedDt, enemies, callbacks);
    this.updateWhirlwinds(clampedDt, enemies, callbacks);

    // 3. Update transient weapon VFX
    this.vfx.update(clampedDt);
  }

  private fireWeapon(
    rt: WeaponRuntime,
    spec: WeaponLevelSpec,
    player: PlayerState,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    switch (rt.id) {
      case 'broadsword':
        this.fireBroadsword(rt, spec, player, enemies, callbacks);
        break;
      case 'boomerang':
        this.fireBoomerang(rt, spec, player, enemies, callbacks);
        break;
      case 'bomb':
        this.fireBomb(rt, spec, player, enemies, callbacks);
        break;
      case 'lightning':
        this.fireLightning(rt, spec, player, enemies, callbacks);
        break;
      case 'whirlwind':
        this.fireWhirlwind(rt, spec, player, enemies, callbacks);
        break;
      case 'orbiter':
        break;
    }
  }

  // =========================================================================
  // 1. TRAVELER'S BROADSWORD -> SKYWARD MASTER BLADE
  // =========================================================================
  private fireBroadsword(
    rt: WeaponRuntime,
    spec: WeaponLevelSpec,
    player: PlayerState,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    this.swordSwingCount++;
    const spinInterval = rt.evolved || rt.level >= 6 ? 3 : 4;
    const isSpin = this.swordSwingCount % spinInterval === 0;
    const reverseSweep = this.swordSwingCount % 2 === 0;

    const reach = spec.area * player.areaMult * (isSpin ? 1.15 : 1.0);
    const baseDmg = spec.damage * player.might * (isSpin ? 1.32 : 1.0);
    const totalCleaves = spec.count + (rt.evolved ? player.bonusProjectiles : 0);
    const aimAngle = player.facingAngle;

    // Trigger expressive hero sword animation!
    if (isSpin) {
      callbacks.onHeroAction('spinAttack', 0.44);
      callbacks.onWeaponSfx('spinAttack');
      callbacks.onCameraShake(rt.evolved ? 0.24 : 0.16);
    } else {
      callbacks.onHeroAction(reverseSweep ? 'slash2' : 'slash1', 0.3);
      callbacks.onWeaponSfx('swordSlash');
    }

    callbacks.onPropAreaHit?.(player.pos, reach * 0.95);

    if (isSpin) {
      // Full 360-degree spin cleave
      this.vfx.spawnSwordSlash(player.pos, aimAngle, reach, rt.evolved, true, false);
      const isCrit = Math.random() < spec.critChance + 0.12;
      const dmg = baseDmg * (isCrit ? 1.75 : 1.0);
      const hits = enemies.damageArea(player.pos, reach, dmg, spec.knockback * 1.25, isCrit);
      for (const hit of hits) {
        this.processHitResult('broadsword', hit, rt.evolved ? 0xffe45c : 0x5ff0ff, callbacks);
      }
    } else {
      // Directional sweeping crescent arcs (front, plus back cleave at Lv 3+, plus side at Lv 7+)
      const arcAngles: number[] = [aimAngle];
      if (totalCleaves >= 2) arcAngles.push(aimAngle + Math.PI);
      if (totalCleaves >= 3) arcAngles.push(aimAngle + Math.PI * 0.5, aimAngle - Math.PI * 0.5);

      const list = enemies.getEnemies().slice();
      for (let aIdx = 0; aIdx < arcAngles.length; aIdx++) {
        const ang = arcAngles[aIdx];
        const rev = aIdx % 2 === 0 ? reverseSweep : !reverseSweep;
        this.vfx.spawnSwordSlash(player.pos, ang, reach, rt.evolved, false, rev);

        const fwdX = Math.sin(ang);
        const fwdZ = Math.cos(ang);
        const halfCos = Math.cos((rt.level >= 4 ? 0.52 : 0.44) * Math.PI); // wide ~160-185° sweep

        for (let i = 0; i < list.length; i++) {
          const e = list[i];
          if (!e.alive) continue;
          const dx = e.pos.x - player.pos.x;
          const dz = e.pos.z - player.pos.z;
          const maxR = reach + e.radius;
          const dSq = dx * dx + dz * dz;
          if (dSq > maxR * maxR) continue;

          const dist = Math.sqrt(dSq) || 0.001;
          const dot = (dx / dist) * fwdX + (dz / dist) * fwdZ;
          // Hit enemies inside cone OR right on top of hero
          if (dot >= halfCos || dist < 1.35 + e.radius) {
            const isCrit = Math.random() < spec.critChance;
            const dmg = baseDmg * (isCrit ? 1.75 : 1.0);
            TMP_DIR.set(dx, 0, dz);
            const hit = enemies.damageEnemy(e, dmg, TMP_DIR, spec.knockback, isCrit);
            this.processHitResult('broadsword', hit, rt.evolved ? 0xffe45c : 0x3ec8ff, callbacks);
          }
        }
      }
    }

    // Evolved: Skyward Master Blade launches piercing golden-cyan skyward crescent waves!
    if (rt.evolved) {
      const waveCount = isSpin ? 4 : Math.min(3, 1 + Math.floor(totalCleaves / 2));
      for (let w = 0; w < waveCount; w++) {
        const spread =
          isSpin
            ? (w / waveCount) * Math.PI * 2
            : waveCount === 1
              ? 0
              : (w - (waveCount - 1) / 2) * 0.28;
        const ang = aimAngle + spread;
        const scale = 2.4 * player.areaMult;
        const mesh = this.vfx.createSkywardWaveMesh(scale);
        const startPos = new THREE.Vector3(player.pos.x, player.pos.y + 1.05, player.pos.z);
        mesh.position.copy(startPos);
        mesh.rotation.y = ang;
        this.scene.add(mesh);

        this.skywardWaves.push({
          mesh,
          pos: startPos,
          vel: new THREE.Vector3(Math.sin(ang) * spec.speed, 0, Math.cos(ang) * spec.speed),
          radius: scale * 0.85,
          damage: spec.damage * player.might * 0.9,
          knockback: spec.knockback * 0.8,
          critChance: spec.critChance,
          life: spec.duration,
          maxLife: spec.duration,
          hitIds: new Set<number>(),
        });
      }
    }
  }

  private updateSkywardWaves(
    dt: number,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    for (let i = this.skywardWaves.length - 1; i >= 0; i--) {
      const w = this.skywardWaves[i];
      w.life -= dt;
      if (w.life <= 0) {
        this.scene.remove(w.mesh);
        this.skywardWaves.splice(i, 1);
        continue;
      }

      w.pos.x += w.vel.x * dt;
      w.pos.z += w.vel.z * dt;
      w.pos.y = this.getGroundHeight(w.pos.x, w.pos.z) + 1.05;
      w.mesh.position.copy(w.pos);

      const fade = Math.min(1, w.life / 0.25);
      w.mesh.scale.setScalar(0.85 + 0.35 * (1 - w.life / w.maxLife) * fade);

      const list = enemies.getEnemies().slice();
      for (let j = 0; j < list.length; j++) {
        const e = list[j];
        if (!e.alive || w.hitIds.has(e.id)) continue;
        const dx = e.pos.x - w.pos.x;
        const dz = e.pos.z - w.pos.z;
        const hitR = w.radius + e.radius;
        if (dx * dx + dz * dz <= hitR * hitR) {
          w.hitIds.add(e.id);
          const isCrit = Math.random() < w.critChance;
          const dmg = w.damage * (isCrit ? 1.75 : 1.0);
          const hit = enemies.damageEnemy(e, dmg, w.vel, w.knockback, isCrit);
          this.processHitResult('broadsword', hit, 0xffe45c, callbacks);
        }
      }
    }
  }

  // =========================================================================
  // 2. ANCIENT BOOMERANG -> GALE TEMPEST CHAKRAM
  // =========================================================================
  private fireBoomerang(
    rt: WeaponRuntime,
    spec: WeaponLevelSpec,
    player: PlayerState,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    const count = spec.count + player.bonusProjectiles;
    const targets = this.findNearestEnemies(player.pos, enemies.getEnemies(), count, 20);
    callbacks.onWeaponSfx('boomerang');

    for (let i = 0; i < count; i++) {
      let ang: number;
      if (i < targets.length) {
        ang = Math.atan2(targets[i].pos.x - player.pos.x, targets[i].pos.z - player.pos.z);
      } else {
        ang = player.facingAngle + ((i - (count - 1) / 2) * 0.45);
      }

      const dir = new THREE.Vector3(Math.sin(ang), 0, Math.cos(ang));
      const perp = new THREE.Vector3(-dir.z, 0, dir.x);
      const curveSign = i % 2 === 0 ? 1 : -1;
      const scale = spec.area * player.areaMult;
      const mesh = this.vfx.createBoomerangMesh(rt.evolved, scale);
      const startPos = new THREE.Vector3(player.pos.x, player.pos.y + 1.1, player.pos.z);
      mesh.position.copy(startPos);
      this.scene.add(mesh);

      this.boomerangs.push({
        mesh,
        pos: startPos,
        dir,
        perp,
        speed: spec.speed,
        curveSign,
        radius: 0.92 * scale,
        damage: spec.damage * player.might,
        knockback: spec.knockback,
        critChance: spec.critChance,
        evolved: rt.evolved,
        age: 0,
        maxAge: spec.duration,
        returning: false,
        hitCooldowns: new Map<number, number>(),
      });
    }
  }

  private updateBoomerangs(
    dt: number,
    player: PlayerState,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    for (let i = this.boomerangs.length - 1; i >= 0; i--) {
      const b = this.boomerangs[i];
      b.age += dt;
      if (b.age >= b.maxAge) {
        this.scene.remove(b.mesh);
        this.boomerangs.splice(i, 1);
        continue;
      }

      // Tick per-enemy hit cooldowns
      for (const [id, cd] of b.hitCooldowns) {
        if (cd <= dt) b.hitCooldowns.delete(id);
        else b.hitCooldowns.set(id, cd - dt);
      }

      const outTime = b.maxAge * 0.44;
      let vx = 0;
      let vz = 0;

      if (b.age < outTime) {
        // Outbound curving sweep with smooth deceleration at apex
        const t = b.age / outTime;
        const forwardSpeed = b.speed * (1 - t * 0.92);
        const curveSpeed = b.speed * (b.evolved ? 0.56 : 0.34) * Math.sin(t * Math.PI) * b.curveSign;
        vx = b.dir.x * forwardSpeed + b.perp.x * curveSpeed;
        vz = b.dir.z * forwardSpeed + b.perp.z * curveSpeed;
      } else {
        // Whip back swiftly toward & through the player!
        const rt = (b.age - outTime) / (b.maxAge - outTime);
        if (!b.returning) {
          b.returning = true;
        }
        const toHeroX = player.pos.x - b.pos.x;
        const toHeroZ = player.pos.z - b.pos.z;
        const dist = Math.hypot(toHeroX, toHeroZ) || 0.001;
        const returnSpeed = b.speed * (0.65 + rt * 0.95);
        const spiral = b.evolved ? Math.sin(rt * Math.PI) * 5.2 * b.curveSign : 0;
        const nx = toHeroX / dist;
        const nz = toHeroZ / dist;
        vx = nx * returnSpeed - nz * spiral;
        vz = nz * returnSpeed + nx * spiral;

        // Catch boomerang cleanly if back near hero late in return
        if (rt > 0.45 && dist < 1.15) {
          this.scene.remove(b.mesh);
          this.boomerangs.splice(i, 1);
          continue;
        }
      }

      b.pos.x += vx * dt;
      b.pos.z += vz * dt;
      b.pos.y = this.getGroundHeight(b.pos.x, b.pos.z) + 1.1;
      b.mesh.position.copy(b.pos);
      b.mesh.rotation.y += dt * (b.evolved ? 22 : 16);

      // Slice enemies along path
      const list = enemies.getEnemies().slice();
      for (let j = 0; j < list.length; j++) {
        const e = list[j];
        if (!e.alive || b.hitCooldowns.has(e.id)) continue;
        const dx = e.pos.x - b.pos.x;
        const dz = e.pos.z - b.pos.z;
        const hitR = b.radius + e.radius;
        if (dx * dx + dz * dz <= hitR * hitR) {
          b.hitCooldowns.set(e.id, 0.28);
          const isCrit = Math.random() < b.critChance;
          const dmg = b.damage * (isCrit ? 1.75 : 1.0);
          TMP_DIR.set(vx, 0, vz);
          const hit = enemies.damageEnemy(e, dmg, TMP_DIR, b.knockback, isCrit);
          this.processHitResult('boomerang', hit, b.evolved ? 0x84ffda : 0x4be39b, callbacks);
        }
      }
    }
  }

  // =========================================================================
  // 3. SHEIKAH REMOTE BOMBS -> ANCIENT CORE BARRAGE
  // =========================================================================
  private fireBomb(
    rt: WeaponRuntime,
    spec: WeaponLevelSpec,
    player: PlayerState,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    const count = spec.count + player.bonusProjectiles;
    const clusters = this.findDenseClusters(player.pos, enemies.getEnemies(), count, 15.5);
    callbacks.onWeaponSfx('bombThrow');

    for (let i = 0; i < count; i++) {
      let targetX: number;
      let targetZ: number;
      if (i < clusters.length) {
        targetX = clusters[i].x + (Math.random() - 0.5) * 1.1;
        targetZ = clusters[i].z + (Math.random() - 0.5) * 1.1;
      } else {
        const ang = player.facingAngle + (Math.random() - 0.5) * 1.6;
        const dist = 5.5 + Math.random() * 5.0;
        targetX = player.pos.x + Math.sin(ang) * dist;
        targetZ = player.pos.z + Math.cos(ang) * dist;
      }

      const targetY = this.getGroundHeight(targetX, targetZ);
      const startPos = new THREE.Vector3(player.pos.x, player.pos.y + 1.35, player.pos.z);
      const targetPos = new THREE.Vector3(targetX, targetY, targetZ);

      const mesh = this.vfx.createBombMesh(rt.evolved);
      mesh.position.copy(startPos);
      this.scene.add(mesh);

      const blastRadius = spec.area * player.areaMult;
      const ringMat = new THREE.MeshBasicMaterial({
        color: rt.evolved ? 0xffdc4d : 0x36d6ff,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const targetRing = new THREE.Mesh(this.vfx.ringGeo, ringMat);
      targetRing.position.set(targetX, targetY + 0.1, targetZ);
      targetRing.scale.set(blastRadius * 0.4, 1, blastRadius * 0.4);
      this.scene.add(targetRing);

      this.bombs.push({
        mesh,
        targetRing,
        targetRingMat: ringMat,
        startPos,
        targetPos,
        age: 0,
        flightTime: spec.duration + i * 0.08,
        arcHeight: 4.0 + Math.random() * 1.1,
        blastRadius,
        damage: spec.damage * player.might,
        knockback: spec.knockback,
        critChance: spec.critChance,
        evolved: rt.evolved,
        chainCount: spec.chainCount ?? 0,
      });
    }
  }

  private updateBombs(
    dt: number,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    for (let i = this.bombs.length - 1; i >= 0; i--) {
      const b = this.bombs[i];
      b.age += dt;
      const t = Math.min(1, b.age / b.flightTime);

      // Crisp parabolic lob arc
      b.mesh.position.lerpVectors(b.startPos, b.targetPos, t);
      b.mesh.position.y += 4 * b.arcHeight * t * (1 - t);
      b.mesh.rotation.x += dt * 7.5;
      b.mesh.rotation.y += dt * 6.0;

      // Ground target ring expands smoothly toward blast radius
      const ringScale = b.blastRadius * (0.35 + t * 0.65);
      b.targetRing.scale.set(ringScale, 1, ringScale);
      b.targetRing.rotation.z += dt * 3.5;

      if (t >= 1) {
        this.scene.remove(b.mesh);
        this.scene.remove(b.targetRing);
        b.targetRingMat.dispose();
        this.bombs.splice(i, 1);

        this.detonateBomb(
          b.targetPos,
          b.blastRadius,
          b.damage,
          b.knockback,
          b.critChance,
          b.evolved,
          enemies,
          callbacks,
        );

        // Evolved Ancient Core Barrage: chained cluster secondary detonations!
        if (b.evolved && b.chainCount > 0) {
          for (let c = 0; c < b.chainCount; c++) {
            const ang = (c / b.chainCount) * Math.PI * 2 + Math.random() * 0.5;
            const dist = b.blastRadius * 0.68;
            const cx = b.targetPos.x + Math.cos(ang) * dist;
            const cz = b.targetPos.z + Math.sin(ang) * dist;
            const cy = this.getGroundHeight(cx, cz);
            this.delayedExplosions.push({
              pos: new THREE.Vector3(cx, cy, cz),
              delay: 0.2 + c * 0.08,
              radius: b.blastRadius * 0.66,
              damage: b.damage * 0.65,
              knockback: b.knockback * 0.78,
              critChance: b.critChance,
              evolved: true,
            });
          }
        }
      }
    }
  }

  private updateDelayedExplosions(
    dt: number,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    for (let i = this.delayedExplosions.length - 1; i >= 0; i--) {
      const ex = this.delayedExplosions[i];
      ex.delay -= dt;
      if (ex.delay <= 0) {
        this.delayedExplosions.splice(i, 1);
        this.detonateBomb(
          ex.pos,
          ex.radius,
          ex.damage,
          ex.knockback,
          ex.critChance,
          ex.evolved,
          enemies,
          callbacks,
        );
      }
    }
  }

  private detonateBomb(
    center: THREE.Vector3,
    radius: number,
    damage: number,
    knockback: number,
    critChance: number,
    evolved: boolean,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    this.vfx.spawnBombExplosion(center, radius, evolved);
    callbacks.onWeaponSfx('bombExplode');
    callbacks.onCameraShake(evolved ? 0.34 : 0.22);
    callbacks.onPropAreaHit?.(center, radius);

    const isCrit = Math.random() < critChance;
    const effDmg = damage * (isCrit ? 1.75 : 1.0);
    const hits = enemies.damageArea(center, radius, effDmg, knockback, isCrit);
    for (const hit of hits) {
      this.processHitResult('bomb', hit, evolved ? 0xffe04a : 0x29b6f6, callbacks);
    }
  }

  // =========================================================================
  // 4. SPIRIT ORBITERS -> AEGIS OF THE FOUR CHAMPIONS
  // =========================================================================
  private updateOrbiterSystem(
    dt: number,
    elapsed: number,
    rt: WeaponRuntime,
    spec: WeaponLevelSpec,
    player: PlayerState,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    // Tick per-enemy hit cooldowns
    for (const [id, cd] of this.orbiterHitCooldowns) {
      if (cd <= dt) this.orbiterHitCooldowns.delete(id);
      else this.orbiterHitCooldowns.set(id, cd - dt);
    }

    const totalOrbs = spec.count + player.bonusProjectiles;

    // Manage active vs cooldown phase (Evolved is 100% permanent!)
    if (rt.evolved) {
      this.orbiterActive = true;
      rt.cooldownTimer = 0;
    } else if (this.orbiterActive) {
      this.orbiterActiveTimer -= dt;
      if (this.orbiterActiveTimer <= 0) {
        this.orbiterActive = false;
        rt.maxCooldown = Math.max(0.6, spec.cooldown * player.cooldownMult);
        rt.cooldownTimer = rt.maxCooldown;
      }
    } else {
      rt.cooldownTimer -= dt;
      if (rt.cooldownTimer <= 0) {
        this.orbiterActive = true;
        this.orbiterActiveTimer = spec.duration;
        rt.cooldownTimer = 0;
      }
    }

    // Rebuild orbiter meshes if count or evolved state changed
    if (
      this.orbiterDirty ||
      totalOrbs !== this.orbiterLastCount ||
      rt.evolved !== this.orbiterLastEvolved
    ) {
      this.rebuildOrbiters(totalOrbs, rt.evolved);
      this.orbiterDirty = false;
      this.orbiterLastCount = totalOrbs;
      this.orbiterLastEvolved = rt.evolved;
    }

    if (!this.orbiterActive) {
      for (const node of this.orbiterNodes) {
        node.mesh.visible = false;
      }
      return;
    }

    // Spin orbiters gracefully around hero!
    this.orbiterAngle += spec.speed * dt;
    const orbitRadius = spec.area * player.areaMult;
    const orbHitRadius = (rt.evolved ? 0.85 : 0.68) * Math.max(1, player.areaMult * 0.85);

    // Smooth fade-in/out scale near start/end of active window
    let scaleAnim = 1.0;
    if (!rt.evolved && this.orbiterActiveTimer < 0.25) {
      scaleAnim = Math.max(0.1, this.orbiterActiveTimer / 0.25);
    }

    const list = enemies.getEnemies().slice();

    for (let i = 0; i < this.orbiterNodes.length; i++) {
      const node = this.orbiterNodes[i];
      node.mesh.visible = true;
      const ang = this.orbiterAngle + node.angleOffset;
      const ox = player.pos.x + Math.cos(ang) * orbitRadius;
      const oz = player.pos.z + Math.sin(ang) * orbitRadius;
      const oy = this.getGroundHeight(ox, oz) + 1.15 + Math.sin(elapsed * 5 + i) * 0.16;

      node.mesh.position.set(ox, oy, oz);
      node.mesh.rotation.y = -ang + Math.PI * 0.5;
      node.mesh.scale.setScalar(scaleAnim);

      // Hit enemies touching this orbiter
      for (let j = 0; j < list.length; j++) {
        const e = list[j];
        if (!e.alive || this.orbiterHitCooldowns.has(e.id)) continue;
        const dx = e.pos.x - ox;
        const dz = e.pos.z - oz;
        const hitR = orbHitRadius + e.radius;
        if (dx * dx + dz * dz <= hitR * hitR) {
          this.orbiterHitCooldowns.set(e.id, rt.evolved ? 0.24 : 0.34);
          const isCrit = Math.random() < spec.critChance;
          const dmg = spec.damage * player.might * (isCrit ? 1.75 : 1.0);
          TMP_DIR.set(e.pos.x - player.pos.x, 0, e.pos.z - player.pos.z);
          const hit = enemies.damageEnemy(e, dmg, TMP_DIR, spec.knockback, isCrit);
          if (this.hitSfxCooldown <= 0) {
            callbacks.onWeaponSfx('orbiterHit');
            this.hitSfxCooldown = 0.08;
          }
          this.processHitResult('orbiter', hit, rt.evolved ? 0xffd740 : 0x3ad6ff, callbacks);
        }
      }
    }
  }

  private rebuildOrbiters(count: number, evolved: boolean): void {
    for (const node of this.orbiterNodes) {
      this.scene.remove(node.mesh);
      const mats = node.mesh.userData.ownedMats as THREE.Material[] | undefined;
      mats?.forEach((m) => m.dispose());
    }
    this.orbiterNodes.length = 0;

    for (let i = 0; i < count; i++) {
      const mesh = this.vfx.createOrbiterMesh(evolved, i);
      this.scene.add(mesh);
      this.orbiterNodes.push({
        mesh,
        angleOffset: (i / count) * Math.PI * 2,
      });
    }
  }

  // =========================================================================
  // 5. THUNDERHELM CONDUIT -> URBOSA'S FURY
  // =========================================================================
  private fireLightning(
    rt: WeaponRuntime,
    spec: WeaponLevelSpec,
    player: PlayerState,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    const strikes = spec.count + player.bonusProjectiles;
    const nearby = this.findRandomTargetsInRange(player.pos, enemies.getEnemies(), strikes, 18.5);
    if (nearby.length === 0) return;

    callbacks.onWeaponSfx('lightning');
    callbacks.onCameraShake(rt.evolved ? 0.28 : 0.16);

    const strikeRadius = spec.area * player.areaMult;
    const chainCount = spec.chainCount ?? 1;

    for (let s = 0; s < nearby.length; s++) {
      const primary = nearby[s];
      if (!primary.alive) continue;

      const strikePos = primary.pos.clone();
      this.vfx.spawnLightningBolt(strikePos, strikeRadius, rt.evolved);
      callbacks.onPropAreaHit?.(strikePos, strikeRadius);

      const isCrit = Math.random() < spec.critChance;
      const dmg = spec.damage * player.might * (isCrit ? 1.85 : 1.0);
      const hits = enemies.damageArea(strikePos, strikeRadius, dmg, spec.knockback, isCrit);
      const chainedSet = new Set<number>();

      for (const hit of hits) {
        chainedSet.add(hit.enemy.id);
        this.processHitResult('lightning', hit, rt.evolved ? 0x6cffb0 : 0xffe04b, callbacks);
      }

      // Chain lightning arcs leaping to nearby unhit enemies!
      let prevPos = new THREE.Vector3(strikePos.x, strikePos.y + 1.1, strikePos.z);
      for (let c = 0; c < chainCount; c++) {
        const nextEnemy = this.findNearestUnvisited(prevPos, enemies.getEnemies(), chainedSet, 7.5);
        if (!nextEnemy) break;

        chainedSet.add(nextEnemy.id);
        const nextPos = new THREE.Vector3(nextEnemy.pos.x, nextEnemy.pos.y + 1.1, nextEnemy.pos.z);
        this.vfx.spawnChainArc(prevPos, nextPos, rt.evolved);

        const chainCrit = Math.random() < spec.critChance * 0.8;
        const chainDmg = spec.damage * player.might * (rt.evolved ? 0.85 : 0.68) * (chainCrit ? 1.75 : 1.0);
        TMP_DIR.subVectors(nextPos, prevPos);
        const chainHit = enemies.damageEnemy(nextEnemy, chainDmg, TMP_DIR, spec.knockback * 0.6, chainCrit);
        this.processHitResult('lightning', chainHit, rt.evolved ? 0x6cffb0 : 0x70f0ff, callbacks);
        prevPos = nextPos;
      }
    }
  }

  // =========================================================================
  // 6. KOROK LEAF WHIRLWIND -> REVALI'S HURRICANE
  // =========================================================================
  private fireWhirlwind(
    rt: WeaponRuntime,
    spec: WeaponLevelSpec,
    player: PlayerState,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    const count = spec.count + (rt.evolved ? Math.min(2, player.bonusProjectiles) : player.bonusProjectiles);
    const targets = this.findNearestEnemies(player.pos, enemies.getEnemies(), count, 18);
    callbacks.onWeaponSfx('whirlwind');

    const radius = spec.area * player.areaMult;
    for (let i = 0; i < count; i++) {
      let ang: number;
      if (i < targets.length) {
        ang = Math.atan2(targets[i].pos.x - player.pos.x, targets[i].pos.z - player.pos.z);
      } else {
        ang = player.facingAngle + (i / Math.max(1, count)) * Math.PI * 2;
      }

      const startPos = new THREE.Vector3(
        player.pos.x + Math.sin(ang) * 1.4,
        this.getGroundHeight(player.pos.x, player.pos.z),
        player.pos.z + Math.cos(ang) * 1.4,
      );
      const visual = this.vfx.createWhirlwindMesh(radius, rt.evolved);
      visual.group.position.copy(startPos);
      this.scene.add(visual.group);

      this.whirlwinds.push({
        group: visual.group,
        funnelOuter: visual.funnelOuter,
        funnelInner: visual.funnelInner,
        leafOrbit: visual.leafOrbit,
        disposeVisual: visual.dispose,
        pos: startPos,
        vel: new THREE.Vector3(Math.sin(ang) * spec.speed, 0, Math.cos(ang) * spec.speed),
        turnRate: (i % 2 === 0 ? 1 : -1) * (rt.evolved ? 0.52 : 0.36),
        radius,
        damage: spec.damage * player.might,
        knockback: spec.knockback,
        critChance: spec.critChance,
        evolved: rt.evolved,
        age: 0,
        maxAge: spec.duration,
        tickTimer: 0.05,
      });
    }
  }

  private updateWhirlwinds(
    dt: number,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    for (let i = this.whirlwinds.length - 1; i >= 0; i--) {
      const w = this.whirlwinds[i];
      w.age += dt;
      if (w.age >= w.maxAge) {
        this.scene.remove(w.group);
        w.disposeVisual();
        this.whirlwinds.splice(i, 1);
        continue;
      }

      // Gentle curved roaming trajectory
      const cosR = Math.cos(w.turnRate * dt);
      const sinR = Math.sin(w.turnRate * dt);
      const nvx = w.vel.x * cosR - w.vel.z * sinR;
      const nvz = w.vel.x * sinR + w.vel.z * cosR;
      w.vel.set(nvx, 0, nvz);

      w.pos.x += w.vel.x * dt;
      w.pos.z += w.vel.z * dt;
      w.pos.y = this.getGroundHeight(w.pos.x, w.pos.z);
      w.group.position.copy(w.pos);

      // Animate spinning cyclone funnel & fluttering Korok leaves!
      w.funnelOuter.rotation.y += dt * (w.evolved ? 11.5 : 8.5);
      w.funnelInner.rotation.y -= dt * (w.evolved ? 15.0 : 11.5);
      w.leafOrbit.rotation.y += dt * (w.evolved ? 10.0 : 7.5);

      // Smooth fade-out scale in final 0.45s
      const rem = w.maxAge - w.age;
      const lifeScale = rem < 0.45 ? Math.max(0.05, rem / 0.45) : Math.min(1, w.age / 0.22);
      w.group.scale.setScalar(lifeScale);

      // Periodic shredding ticks + swirling vortex pull/toss!
      w.tickTimer -= dt;
      if (w.tickTimer <= 0) {
        w.tickTimer = w.evolved ? 0.2 : 0.25;
        callbacks.onPropAreaHit?.(w.pos, w.radius);

        const list = enemies.getEnemies().slice();
        for (let j = 0; j < list.length; j++) {
          const e = list[j];
          if (!e.alive) continue;
          const dx = e.pos.x - w.pos.x;
          const dz = e.pos.z - w.pos.z;
          const hitR = w.radius + e.radius;
          if (dx * dx + dz * dz <= hitR * hitR) {
            // Tangential swirl + slight toss knockback!
            const dist = Math.hypot(dx, dz) || 0.001;
            const nx = dx / dist;
            const nz = dz / dist;
            TMP_DIR.set(-nz * 0.8 + nx * 0.4, 0, nx * 0.8 + nz * 0.4);
            const isCrit = Math.random() < w.critChance;
            const dmg = w.damage * (isCrit ? 1.75 : 1.0);
            const hit = enemies.damageEnemy(e, dmg, TMP_DIR, w.knockback * 0.65, isCrit);
            this.processHitResult('whirlwind', hit, w.evolved ? 0x4fffe0 : 0x7cf7e4, callbacks);
          }
        }
      }
    }
  }

  // =========================================================================
  // HIT PROCESSING, DAMAGE STATS & TARGETING HELPERS
  // =========================================================================
  private processHitResult(
    weaponId: WeaponId,
    result: EnemyHitResult,
    sparkColor: number,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    if (result.actualDamage <= 0) return;

    const rt = this.weapons.get(weaponId);
    if (rt) {
      rt.totalDamage += result.actualDamage;
    }

    this.vfx.spawnHitSpark(result.hitPos, sparkColor, result.isCrit);

    callbacks.onDamageNumber({
      worldPos: result.hitPos,
      amount: result.actualDamage,
      isCrit: result.isCrit,
      color: result.isCrit ? '#ffe14d' : undefined,
    });

    if (this.hitSfxCooldown <= 0) {
      callbacks.onWeaponSfx(result.isCrit ? 'critHit' : 'enemyHit');
      this.hitSfxCooldown = 0.055;
    }

    if (result.killed) {
      callbacks.onEnemyKilled(result.enemy);
      if (result.enemy.isBoss) {
        callbacks.onCameraShake(0.65);
        callbacks.onHitStop?.(0.08);
      } else if (result.enemy.isElite) {
        callbacks.onCameraShake(0.25);
        callbacks.onHitStop?.(0.035);
      }
    }
  }

  private findNearestEnemies(
    origin: THREE.Vector3,
    list: readonly EnemyInstance[],
    count: number,
    maxRange: number,
  ): EnemyInstance[] {
    const maxSq = maxRange * maxRange;
    const candidates: Array<{ enemy: EnemyInstance; dSq: number }> = [];
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e.alive) continue;
      const dx = e.pos.x - origin.x;
      const dz = e.pos.z - origin.z;
      const dSq = dx * dx + dz * dz;
      if (dSq <= maxSq) {
        candidates.push({ enemy: e, dSq });
      }
    }
    candidates.sort((a, b) => a.dSq - b.dSq);
    return candidates.slice(0, count).map((c) => c.enemy);
  }

  private findDenseClusters(
    origin: THREE.Vector3,
    list: readonly EnemyInstance[],
    count: number,
    maxRange: number,
  ): THREE.Vector3[] {
    const maxSq = maxRange * maxRange;
    const inRange: EnemyInstance[] = [];
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e.alive) continue;
      const dx = e.pos.x - origin.x;
      const dz = e.pos.z - origin.z;
      if (dx * dx + dz * dz <= maxSq) inRange.push(e);
    }
    if (inRange.length === 0) return [];

    // Score up to 24 sampled candidates by neighbor density within 3.8m
    const sampleStep = Math.max(1, Math.floor(inRange.length / 24));
    const scored: Array<{ pos: THREE.Vector3; score: number }> = [];
    for (let i = 0; i < inRange.length; i += sampleStep) {
      const e = inRange[i];
      let score = e.isBoss ? 5 : e.isElite ? 3 : 1;
      for (let j = 0; j < inRange.length; j++) {
        if (i === j) continue;
        const dx = inRange[j].pos.x - e.pos.x;
        const dz = inRange[j].pos.z - e.pos.z;
        if (dx * dx + dz * dz <= 14.4) score++;
      }
      scored.push({ pos: e.pos, score });
    }
    scored.sort((a, b) => b.score - a.score);

    const chosen: THREE.Vector3[] = [];
    for (const s of scored) {
      if (chosen.length >= count) break;
      const tooClose = chosen.some((p) => {
        TMP_POS.subVectors(p, s.pos);
        return TMP_POS.x * TMP_POS.x + TMP_POS.z * TMP_POS.z < 9.0;
      });
      if (!tooClose) chosen.push(s.pos.clone());
    }
    return chosen;
  }

  private findRandomTargetsInRange(
    origin: THREE.Vector3,
    list: readonly EnemyInstance[],
    count: number,
    maxRange: number,
  ): EnemyInstance[] {
    const maxSq = maxRange * maxRange;
    const pool: EnemyInstance[] = [];
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e.alive) continue;
      const dx = e.pos.x - origin.x;
      const dz = e.pos.z - origin.z;
      if (dx * dx + dz * dz <= maxSq) pool.push(e);
    }
    if (pool.length === 0) return [];

    // Fisher-Yates partial shuffle prioritizing random targets across the screen
    const picked: EnemyInstance[] = [];
    const n = Math.min(count, pool.length);
    for (let i = 0; i < n; i++) {
      const swapIdx = i + Math.floor(Math.random() * (pool.length - i));
      const tmp = pool[i];
      pool[i] = pool[swapIdx];
      pool[swapIdx] = tmp;
      picked.push(pool[i]);
    }
    return picked;
  }

  private findNearestUnvisited(
    origin: THREE.Vector3,
    list: readonly EnemyInstance[],
    visited: Set<number>,
    maxRange: number,
  ): EnemyInstance | null {
    let best: EnemyInstance | null = null;
    let bestSq = maxRange * maxRange;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e.alive || visited.has(e.id)) continue;
      const dx = e.pos.x - origin.x;
      const dz = e.pos.z - origin.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestSq) {
        bestSq = dSq;
        best = e;
      }
    }
    return best;
  }

  private clearProjectiles(): void {
    for (const w of this.skywardWaves) this.scene.remove(w.mesh);
    this.skywardWaves.length = 0;

    for (const b of this.boomerangs) this.scene.remove(b.mesh);
    this.boomerangs.length = 0;

    for (const b of this.bombs) {
      this.scene.remove(b.mesh);
      this.scene.remove(b.targetRing);
      b.targetRingMat.dispose();
    }
    this.bombs.length = 0;
    this.delayedExplosions.length = 0;

    for (const w of this.whirlwinds) {
      this.scene.remove(w.group);
      w.disposeVisual();
    }
    this.whirlwinds.length = 0;

    for (const node of this.orbiterNodes) {
      this.scene.remove(node.mesh);
      const mats = node.mesh.userData.ownedMats as THREE.Material[] | undefined;
      mats?.forEach((m) => m.dispose());
    }
    this.orbiterNodes.length = 0;
    this.orbiterDirty = true;
  }

  public dispose(): void {
    this.clearProjectiles();
    this.vfx.dispose();
  }
}
