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
import {
  WeaponVFX,
  getWeaponTier,
  type BoomerangRibbonTrail,
  type WeaponTier,
  type WhirlwindVisual,
} from './WeaponVFX';
import { rng, rngInt } from '../utils/rng';

interface WeaponRuntime {
  id: WeaponId;
  level: number;
  evolved: boolean;
  cooldownTimer: number;
  maxCooldown: number;
  totalDamage: number;
  order: number;
}

interface PendingSwordStrike {
  delay: number;
  isSpin: boolean;
  reverseSweep: boolean;
  level: number;
  evolved: boolean;
  tier: WeaponTier;
  reach: number;
  baseDmg: number;
  totalCleaves: number;
  knockback: number;
  critChance: number;
  waveSpeed: number;
  waveDuration: number;
  waveDamage: number;
  areaMult: number;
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
  trail: BoomerangRibbonTrail;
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
  tier: WeaponTier;
  age: number;
  maxAge: number;
  returning: boolean;
  hitCooldowns: Map<number, number>;
}

interface BombTargetVisual {
  group: THREE.Group;
  runeRing: THREE.Mesh;
  runeMat: THREE.MeshBasicMaterial;
  chargeRing: THREE.Mesh;
  chargeMat: THREE.MeshBasicMaterial;
  dispose: () => void;
}

interface BombProj {
  mesh: THREE.Group;
  targetVisual: BombTargetVisual;
  startPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  age: number;
  flightTime: number;
  primeTime: number;
  arcHeight: number;
  blastRadius: number;
  damage: number;
  knockback: number;
  critChance: number;
  evolved: boolean;
  tier: WeaponTier;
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
  tier: WeaponTier;
}

interface PendingLightningStrike {
  delay: number;
  strikePos: THREE.Vector3;
  strikeRadius: number;
  damage: number;
  knockback: number;
  critChance: number;
  chainCount: number;
  evolved: boolean;
  tier: WeaponTier;
  playAudio: boolean;
}

interface WhirlwindProj {
  visual: WhirlwindVisual;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  turnRate: number;
  radius: number;
  damage: number;
  knockback: number;
  critChance: number;
  evolved: boolean;
  tier: WeaponTier;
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
const TMP_ARC_TARGET = new THREE.Vector3();

export class WeaponManager implements IWeaponManager {
  private readonly scene: THREE.Scene;
  private readonly getGroundHeight: (x: number, z: number) => number;
  private readonly vfx: WeaponVFX;

  private weapons = new Map<WeaponId, WeaponRuntime>();
  private unlockCounter = 0;

  // Sword combo counter + 0.06s anticipation strike queue
  private swordSwingCount = 0;
  private pendingSwordStrikes: PendingSwordStrike[] = [];

  // Active projectile pools
  private skywardWaves: SkywardWaveProj[] = [];
  private boomerangs: BoomerangProj[] = [];
  private bombs: BombProj[] = [];
  private delayedExplosions: DelayedExplosion[] = [];
  private pendingLightningStrikes: PendingLightningStrike[] = [];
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
  private orbiterLastTier: WeaponTier = 1;
  private guardianArcTimer = 0;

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
    this.guardianArcTimer = 0;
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

    // 2. Update anticipation queues & active projectiles
    this.updatePendingSwordStrikes(clampedDt, player, enemies, callbacks);
    this.updateSkywardWaves(clampedDt, enemies, callbacks);
    this.updateBoomerangs(clampedDt, player, enemies, callbacks);
    this.updateBombs(clampedDt, enemies, callbacks);
    this.updateDelayedExplosions(clampedDt, enemies, callbacks);
    this.updatePendingLightningStrikes(clampedDt, enemies, callbacks);
    this.updateWhirlwinds(clampedDt, elapsed, enemies, callbacks);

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
        this.fireBroadsword(rt, spec, player, callbacks);
        break;
      case 'boomerang':
        this.fireBoomerang(rt, spec, player, enemies, callbacks);
        break;
      case 'bomb':
        this.fireBomb(rt, spec, player, enemies, callbacks);
        break;
      case 'lightning':
        this.fireLightning(rt, spec, player, enemies);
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
  //    Anticipation (~0.06s blade-socket glint) -> Impact (tiered crescent slash) -> Aftermath (embers)
  // =========================================================================
  private fireBroadsword(
    rt: WeaponRuntime,
    spec: WeaponLevelSpec,
    player: PlayerState,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    this.swordSwingCount++;
    const spinInterval = rt.evolved || rt.level >= 6 ? 3 : 4;
    const isSpin = this.swordSwingCount % spinInterval === 0;
    const reverseSweep = this.swordSwingCount % 2 === 0;
    const tier = getWeaponTier(rt.level, rt.evolved);

    // Trigger hero animation & crisp 0.06s blade-socket anticipation glint immediately
    if (isSpin) {
      callbacks.onHeroAction('spinAttack', 0.44);
    } else {
      callbacks.onHeroAction(reverseSweep ? 'slash2' : 'slash1', 0.32);
    }
    this.vfx.spawnSwordAnticipation(player.pos, player.facingAngle, tier, isSpin);

    this.pendingSwordStrikes.push({
      delay: 0.06,
      isSpin,
      reverseSweep,
      level: rt.level,
      evolved: rt.evolved,
      tier,
      reach: spec.area * player.areaMult * (isSpin ? 1.15 : 1.0),
      baseDmg: spec.damage * player.might * (isSpin ? 1.32 : 1.0),
      totalCleaves: spec.count + (rt.evolved ? player.bonusProjectiles : 0),
      knockback: spec.knockback,
      critChance: spec.critChance,
      waveSpeed: spec.speed,
      waveDuration: spec.duration,
      waveDamage: spec.damage * player.might * 0.9,
      areaMult: player.areaMult,
    });
  }

  private updatePendingSwordStrikes(
    dt: number,
    player: PlayerState,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    for (let i = this.pendingSwordStrikes.length - 1; i >= 0; i--) {
      const p = this.pendingSwordStrikes[i];
      p.delay -= dt;
      if (p.delay > 0) continue;

      this.pendingSwordStrikes.splice(i, 1);
      this.executeSwordStrike(p, player, enemies, callbacks);
    }
  }

  private executeSwordStrike(
    p: PendingSwordStrike,
    player: PlayerState,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    const aimAngle = player.facingAngle;

    if (p.isSpin) {
      callbacks.onWeaponSfx('spinAttack');
      callbacks.onCameraShake(p.evolved ? 0.24 : 0.16);
    } else {
      callbacks.onWeaponSfx('swordSlash');
    }

    callbacks.onPropAreaHit?.(player.pos, p.reach * 0.95);

    if (p.isSpin) {
      this.vfx.spawnSwordSlash(player.pos, aimAngle, p.reach, p.evolved, true, false, p.tier);
      const isCrit = rng() < p.critChance + 0.12;
      const dmg = p.baseDmg * (isCrit ? 1.75 : 1.0);
      const hits = enemies.damageArea(player.pos, p.reach, dmg, p.knockback * 1.25, isCrit);
      for (const hit of hits) {
        this.processHitResult('broadsword', hit, p.evolved ? 0xffe45c : 0x5ff0ff, callbacks);
      }
    } else {
      const arcAngles: number[] = [aimAngle];
      if (p.totalCleaves >= 2) arcAngles.push(aimAngle + Math.PI);
      if (p.totalCleaves >= 3) arcAngles.push(aimAngle + Math.PI * 0.5, aimAngle - Math.PI * 0.5);

      const list = enemies.getEnemies().slice();
      for (let aIdx = 0; aIdx < arcAngles.length; aIdx++) {
        const ang = arcAngles[aIdx];
        const rev = aIdx % 2 === 0 ? p.reverseSweep : !p.reverseSweep;
        this.vfx.spawnSwordSlash(player.pos, ang, p.reach, p.evolved, false, rev, p.tier);

        const fwdX = Math.sin(ang);
        const fwdZ = Math.cos(ang);
        const halfCos = Math.cos((p.level >= 4 ? 0.52 : 0.44) * Math.PI);

        for (let i = 0; i < list.length; i++) {
          const e = list[i];
          if (!e.alive) continue;
          const dx = e.pos.x - player.pos.x;
          const dz = e.pos.z - player.pos.z;
          const maxR = p.reach + e.radius;
          const dSq = dx * dx + dz * dz;
          if (dSq > maxR * maxR) continue;

          const dist = Math.sqrt(dSq) || 0.001;
          const dot = (dx / dist) * fwdX + (dz / dist) * fwdZ;
          if (dot >= halfCos || dist < 1.35 + e.radius) {
            const isCrit = rng() < p.critChance;
            const dmg = p.baseDmg * (isCrit ? 1.75 : 1.0);
            TMP_DIR.set(dx, 0, dz);
            const hit = enemies.damageEnemy(e, dmg, TMP_DIR, p.knockback, isCrit);
            this.processHitResult('broadsword', hit, p.evolved ? 0xffe45c : 0x3ec8ff, callbacks);
          }
        }
      }
    }

    // Evolved: Skyward Master Blade launches piercing golden-cyan Master Sword beam waves!
    if (p.evolved) {
      const waveCount = p.isSpin ? 4 : Math.min(3, 1 + Math.floor(p.totalCleaves / 2));
      for (let w = 0; w < waveCount; w++) {
        const spread =
          p.isSpin
            ? (w / waveCount) * Math.PI * 2
            : waveCount === 1
              ? 0
              : (w - (waveCount - 1) / 2) * 0.28;
        const ang = aimAngle + spread;
        const scale = 2.4 * p.areaMult;
        const mesh = this.vfx.createSkywardWaveMesh(scale);
        const startPos = new THREE.Vector3(player.pos.x, player.pos.y + 1.05, player.pos.z);
        mesh.position.copy(startPos);
        mesh.rotation.y = ang;
        this.scene.add(mesh);

        this.skywardWaves.push({
          mesh,
          pos: startPos,
          vel: new THREE.Vector3(Math.sin(ang) * p.waveSpeed, 0, Math.cos(ang) * p.waveSpeed),
          radius: scale * 0.85,
          damage: p.waveDamage,
          knockback: p.knockback * 0.8,
          critChance: p.critChance,
          life: p.waveDuration,
          maxLife: p.waveDuration,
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
          const isCrit = rng() < w.critChance;
          const dmg = w.damage * (isCrit ? 1.75 : 1.0);
          const hit = enemies.damageEnemy(e, dmg, w.vel, w.knockback, isCrit);
          this.processHitResult('broadsword', hit, 0xffe45c, callbacks);
        }
      }
    }
  }

  // =========================================================================
  // 2. ANCIENT BOOMERANG -> GALE TEMPEST CHAKRAM
  //    Anticipation (throw glint) -> Impact (curved flight + continuous ribbon trail + hit sparks) -> Aftermath (catch flash)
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
    const tier = getWeaponTier(rt.level, rt.evolved);
    callbacks.onWeaponSfx('boomerang');

    for (let i = 0; i < count; i++) {
      let ang: number;
      if (i < targets.length) {
        ang = Math.atan2(targets[i].pos.x - player.pos.x, targets[i].pos.z - player.pos.z);
      } else {
        ang = player.facingAngle + (i - (count - 1) / 2) * 0.45;
      }

      if (i === 0) {
        this.vfx.spawnBoomerangThrowGlint(player.pos, ang, tier);
      }

      const dir = new THREE.Vector3(Math.sin(ang), 0, Math.cos(ang));
      const perp = new THREE.Vector3(-dir.z, 0, dir.x);
      const curveSign = i % 2 === 0 ? 1 : -1;
      const scale = spec.area * player.areaMult;
      const mesh = this.vfx.createBoomerangMesh(rt.evolved, scale, tier);
      const startPos = new THREE.Vector3(player.pos.x, player.pos.y + 1.1, player.pos.z);
      mesh.position.copy(startPos);
      this.scene.add(mesh);

      const trail = this.vfx.createBoomerangRibbonTrail(startPos, tier, scale);
      this.scene.add(trail.mesh);

      this.boomerangs.push({
        mesh,
        trail,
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
        tier,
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
        this.vfx.spawnBoomerangCatchFlash(b.pos, b.tier);
        this.scene.remove(b.mesh);
        this.scene.remove(b.trail.mesh);
        b.trail.dispose();
        this.boomerangs.splice(i, 1);
        continue;
      }

      for (const [id, cd] of b.hitCooldowns) {
        if (cd <= dt) b.hitCooldowns.delete(id);
        else b.hitCooldowns.set(id, cd - dt);
      }

      const outTime = b.maxAge * 0.44;
      let vx = 0;
      let vz = 0;

      if (b.age < outTime) {
        const t = b.age / outTime;
        const forwardSpeed = b.speed * (1 - t * 0.92);
        const curveSpeed = b.speed * (b.evolved ? 0.56 : 0.34) * Math.sin(t * Math.PI) * b.curveSign;
        vx = b.dir.x * forwardSpeed + b.perp.x * curveSpeed;
        vz = b.dir.z * forwardSpeed + b.perp.z * curveSpeed;
      } else {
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

        // Catch boomerang cleanly near hero with catch-flash aftermath ring!
        if (rt > 0.45 && dist < 1.2) {
          this.vfx.spawnBoomerangCatchFlash(player.pos, b.tier);
          this.scene.remove(b.mesh);
          this.scene.remove(b.trail.mesh);
          b.trail.dispose();
          this.boomerangs.splice(i, 1);
          continue;
        }
      }

      b.pos.x += vx * dt;
      b.pos.z += vz * dt;
      b.pos.y = this.getGroundHeight(b.pos.x, b.pos.z) + 1.1;
      b.mesh.position.copy(b.pos);
      b.mesh.rotation.y += dt * (b.evolved ? 22 : 16);
      b.trail.update(b.pos, vx, vz, dt);

      const list = enemies.getEnemies().slice();
      for (let j = 0; j < list.length; j++) {
        const e = list[j];
        if (!e.alive || b.hitCooldowns.has(e.id)) continue;
        const dx = e.pos.x - b.pos.x;
        const dz = e.pos.z - b.pos.z;
        const hitR = b.radius + e.radius;
        if (dx * dx + dz * dz <= hitR * hitR) {
          b.hitCooldowns.set(e.id, 0.28);
          const isCrit = rng() < b.critChance;
          const dmg = b.damage * (isCrit ? 1.75 : 1.0);
          TMP_DIR.set(vx, 0, vz);
          const hit = enemies.damageEnemy(e, dmg, TMP_DIR, b.knockback, isCrit);
          const sparkHex = b.tier === 3 ? 0xffe060 : b.tier === 2 ? 0x56f0ff : 0x4be39b;
          this.processHitResult('boomerang', hit, sparkHex, callbacks);
        }
      }
    }
  }

  // =========================================================================
  // 3. SHEIKAH REMOTE BOMBS -> ANCIENT CORE BARRAGE
  //    Lob -> Anticipation priming pulse (accelerating cyan rune flashes + inward charge ring)
  //        -> Impact (hot HDR core + ground shockwave + billowing soft smoke puffs) -> Aftermath (scorch + embers)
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
    const tier = getWeaponTier(rt.level, rt.evolved);
    callbacks.onWeaponSfx('bombThrow');

    for (let i = 0; i < count; i++) {
      let targetX: number;
      let targetZ: number;
      if (i < clusters.length) {
        targetX = clusters[i].x + (rng() - 0.5) * 1.1;
        targetZ = clusters[i].z + (rng() - 0.5) * 1.1;
      } else {
        const ang = player.facingAngle + (rng() - 0.5) * 1.6;
        const dist = 5.5 + rng() * 5.0;
        targetX = player.pos.x + Math.sin(ang) * dist;
        targetZ = player.pos.z + Math.cos(ang) * dist;
      }

      const targetY = this.getGroundHeight(targetX, targetZ);
      const startPos = new THREE.Vector3(player.pos.x, player.pos.y + 1.35, player.pos.z);
      const targetPos = new THREE.Vector3(targetX, targetY, targetZ);

      const mesh = this.vfx.createBombMesh(rt.evolved, tier);
      mesh.position.copy(startPos);
      this.scene.add(mesh);

      const blastRadius = spec.area * player.areaMult;
      const targetVisual = this.vfx.createBombTargetVisual(targetPos, blastRadius, tier);
      this.scene.add(targetVisual.group);

      // Split total duration cleanly into lob flight + unmistakable ground priming pulse
      const totalDur = spec.duration + i * 0.08;
      const primeTime = Math.max(0.22, totalDur * 0.32);
      const flightTime = Math.max(0.28, totalDur - primeTime);

      this.bombs.push({
        mesh,
        targetVisual,
        startPos,
        targetPos,
        age: 0,
        flightTime,
        primeTime,
        arcHeight: 3.8 + rng() * 1.1,
        blastRadius,
        damage: spec.damage * player.might,
        knockback: spec.knockback,
        critChance: spec.critChance,
        evolved: rt.evolved,
        tier,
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
      const totalTime = b.flightTime + b.primeTime;

      if (b.age < b.flightTime) {
        // Phase A: Parabolic lob arc to target
        const t = b.age / b.flightTime;
        b.mesh.position.lerpVectors(b.startPos, b.targetPos, t);
        b.mesh.position.y += 4 * b.arcHeight * t * (1 - t) + 0.42 * t;
        b.mesh.rotation.x += dt * 7.5;
        b.mesh.rotation.y += dt * 6.0;

        const runeScale = b.blastRadius * (0.42 + t * 0.52);
        b.targetVisual.runeRing.scale.set(runeScale, 1, runeScale);
        b.targetVisual.runeRing.rotation.y += dt * 2.2;
        b.targetVisual.runeMat.opacity = 0.25 + t * 0.35;
        b.targetVisual.chargeMat.opacity = 0;
      } else if (b.age < totalTime) {
        // Phase B (Anticipation): Landed priming pulse with accelerating cyan rune flashes + inward charge ring!
        const p = (b.age - b.flightTime) / b.primeTime;
        const accelFlash = 0.5 + 0.5 * Math.sin(p * p * 38.0);

        b.mesh.position.set(b.targetPos.x, b.targetPos.y + 0.44 + accelFlash * 0.08, b.targetPos.z);
        b.mesh.rotation.y += dt * (8.0 + p * 18.0);
        const squash = 1.0 + accelFlash * (0.20 + p * 0.16);
        b.mesh.scale.set(squash, 1.0 + (1 - accelFlash) * 0.12, squash);

        // Bright accelerating star-flash pulse on bomb rune core
        const pulseSprite = b.mesh.userData.pulseSprite as THREE.Sprite | undefined;
        const pulseMat = b.mesh.userData.pulseMat as THREE.SpriteMaterial | undefined;
        if (pulseSprite && pulseMat) {
          const ps = (0.75 + p * 1.45) * (0.55 + accelFlash * 0.85);
          pulseSprite.scale.set(ps, ps, 1);
          pulseMat.opacity = Math.min(1, 0.45 + accelFlash * 0.55);
          pulseMat.rotation += dt * 6.0;
        }

        // Ground rune reticle pulses brighter and spins faster
        b.targetVisual.runeRing.scale.set(b.blastRadius * 0.96, 1, b.blastRadius * 0.96);
        b.targetVisual.runeRing.rotation.y += dt * (4.5 + p * 9.0);
        b.targetVisual.runeMat.opacity = 0.58 + accelFlash * 0.42;

        // Inward-collapsing anticipation charge ring converging into bomb core
        const inward = b.blastRadius * Math.max(0.12, 1.04 - p * 0.92);
        b.targetVisual.chargeRing.scale.set(inward, 1, inward);
        b.targetVisual.chargeMat.opacity = 0.45 + p * 0.55;
      } else {
        // Phase C (Impact): Detonate!
        this.disposeOwnedMeshMats(b.mesh);
        this.scene.remove(b.mesh);
        this.scene.remove(b.targetVisual.group);
        b.targetVisual.dispose();
        this.bombs.splice(i, 1);

        this.detonateBomb(
          b.targetPos,
          b.blastRadius,
          b.damage,
          b.knockback,
          b.critChance,
          b.evolved,
          b.tier,
          enemies,
          callbacks,
        );

        // Evolved Ancient Core Barrage: chained cluster secondary detonations!
        if (b.evolved && b.chainCount > 0) {
          for (let c = 0; c < b.chainCount; c++) {
            const ang = (c / b.chainCount) * Math.PI * 2 + rng() * 0.5;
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
              tier: 3,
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
          ex.tier,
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
    tier: WeaponTier,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    this.vfx.spawnBombExplosion(center, radius, evolved, tier);
    callbacks.onWeaponSfx('bombExplode');
    callbacks.onCameraShake(evolved ? 0.34 : 0.22);
    callbacks.onPropAreaHit?.(center, radius);

    const isCrit = rng() < critChance;
    const effDmg = damage * (isCrit ? 1.75 : 1.0);
    const hits = enemies.damageArea(center, radius, effDmg, knockback, isCrit);
    for (const hit of hits) {
      this.processHitResult('bomb', hit, evolved ? 0xffa438 : 0x48e8ff, callbacks);
    }
  }

  // =========================================================================
  // 4. SPIRIT ORBITERS -> GUARDIAN SENTINELS (AEGIS OF THE FOUR CHAMPIONS)
  //    Angular Sheikah prism/shield silhouettes -> Tier 2 rotating cyan rune halo -> Tier 3 Guardian mini-turrets + energy arcs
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
    for (const [id, cd] of this.orbiterHitCooldowns) {
      if (cd <= dt) this.orbiterHitCooldowns.delete(id);
      else this.orbiterHitCooldowns.set(id, cd - dt);
    }

    const totalOrbs = spec.count + player.bonusProjectiles;
    const tier = getWeaponTier(rt.level, rt.evolved);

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

    // Rebuild orbiter meshes if count, evolved state, OR visual tier (Lv 4+ upgrade) changed!
    if (
      this.orbiterDirty ||
      totalOrbs !== this.orbiterLastCount ||
      rt.evolved !== this.orbiterLastEvolved ||
      tier !== this.orbiterLastTier
    ) {
      this.rebuildOrbiters(totalOrbs, rt.evolved, tier);
      this.orbiterDirty = false;
      this.orbiterLastCount = totalOrbs;
      this.orbiterLastEvolved = rt.evolved;
      this.orbiterLastTier = tier;
    }

    if (!this.orbiterActive) {
      for (const node of this.orbiterNodes) {
        node.mesh.visible = false;
      }
      return;
    }

    this.orbiterAngle += spec.speed * dt;
    this.guardianArcTimer = Math.max(0, this.guardianArcTimer - dt);
    const orbitRadius = spec.area * player.areaMult;
    const orbHitRadius = (rt.evolved ? 0.88 : 0.68) * Math.max(1, player.areaMult * 0.85);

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

      // Animate Tier 2+ inner rotating Sheikah rune halo & trail shimmer
      const runeHalo = node.mesh.userData.runeHalo as THREE.Mesh | undefined;
      if (runeHalo) {
        runeHalo.rotation.y += dt * (tier === 3 ? 5.2 : 3.8);
      }
      const trailMat = node.mesh.userData.trailMat as THREE.ShaderMaterial | undefined;
      if (trailMat) {
        trailMat.uniforms.uProgress.value = (elapsed * 1.4 + i * 0.25) % 1.0;
      }

      // Hit enemies touching this orbiter
      for (let j = 0; j < list.length; j++) {
        const e = list[j];
        if (!e.alive || this.orbiterHitCooldowns.has(e.id)) continue;
        const dx = e.pos.x - ox;
        const dz = e.pos.z - oz;
        const hitR = orbHitRadius + e.radius;
        if (dx * dx + dz * dz <= hitR * hitR) {
          this.orbiterHitCooldowns.set(e.id, rt.evolved ? 0.24 : 0.34);
          const isCrit = rng() < spec.critChance;
          const dmg = spec.damage * player.might * (isCrit ? 1.75 : 1.0);
          TMP_DIR.set(e.pos.x - player.pos.x, 0, e.pos.z - player.pos.z);
          const hit = enemies.damageEnemy(e, dmg, TMP_DIR, spec.knockback, isCrit);
          if (this.hitSfxCooldown <= 0) {
            callbacks.onWeaponSfx('orbiterHit');
            this.hitSfxCooldown = 0.08;
          }
          this.vfx.spawnOrbiterImpactSpark(hit.hitPos, tier);
          if (tier === 3 && this.guardianArcTimer <= 0) {
            this.vfx.spawnGuardianArc(node.mesh.position, hit.hitPos);
            this.guardianArcTimer = 0.16;
          }
          this.processHitResult('orbiter', hit, tier === 3 ? 0xffaa38 : 0x3ad6ff, callbacks, true);
        }
      }
    }

    // Evolved Guardian Sentinels: periodic cyan-orange energy arcs zapping nearby enemies!
    if (tier === 3 && this.guardianArcTimer <= 0 && this.orbiterNodes.length > 0 && list.length > 0) {
      const node = this.orbiterNodes[Math.floor(elapsed * 4) % this.orbiterNodes.length];
      let nearest: EnemyInstance | null = null;
      let bestSq = 4.6 * 4.6;
      for (let j = 0; j < list.length; j++) {
        const e = list[j];
        if (!e.alive) continue;
        const dx = e.pos.x - node.mesh.position.x;
        const dz = e.pos.z - node.mesh.position.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestSq) {
          bestSq = dSq;
          nearest = e;
        }
      }
      if (nearest) {
        TMP_ARC_TARGET.set(nearest.pos.x, nearest.pos.y + 0.9, nearest.pos.z);
        this.vfx.spawnGuardianArc(node.mesh.position, TMP_ARC_TARGET);
        this.guardianArcTimer = 0.32;
      }
    }
  }

  private rebuildOrbiters(count: number, evolved: boolean, tier: WeaponTier): void {
    for (const node of this.orbiterNodes) {
      this.scene.remove(node.mesh);
      this.disposeOwnedMeshMats(node.mesh);
    }
    this.orbiterNodes.length = 0;

    for (let i = 0; i < count; i++) {
      const mesh = this.vfx.createOrbiterMesh(evolved, i, tier);
      this.scene.add(mesh);
      this.orbiterNodes.push({
        mesh,
        angleOffset: (i / count) * Math.PI * 2,
      });
    }
  }

  // =========================================================================
  // 5. THUNDERHELM CONDUIT -> URBOSA'S FURY
  //    Anticipation (0.10s Sheikah strike reticle + vertical pre-charge flicker)
  //    -> Impact (3D fractal bolt + side forks / royal gold-violet pillar + ground flare + crackle ring)
  //    -> Aftermath (lingering ground crackles & wisps)
  // =========================================================================
  private fireLightning(
    rt: WeaponRuntime,
    spec: WeaponLevelSpec,
    player: PlayerState,
    enemies: IEnemyManager,
  ): void {
    const strikes = spec.count + player.bonusProjectiles;
    const nearby = this.findRandomTargetsInRange(player.pos, enemies.getEnemies(), strikes, 18.5);
    if (nearby.length === 0) return;

    const strikeRadius = spec.area * player.areaMult;
    const chainCount = spec.chainCount ?? 1;
    const tier = getWeaponTier(rt.level, rt.evolved);

    for (let s = 0; s < nearby.length; s++) {
      const primary = nearby[s];
      if (!primary.alive) continue;

      const strikePos = primary.pos.clone();
      const delay = 0.10 + s * 0.025;
      this.vfx.spawnLightningAnticipation(strikePos, strikeRadius, tier, delay);

      this.pendingLightningStrikes.push({
        delay,
        strikePos,
        strikeRadius,
        damage: spec.damage * player.might,
        knockback: spec.knockback,
        critChance: spec.critChance,
        chainCount,
        evolved: rt.evolved,
        tier,
        playAudio: s === 0,
      });
    }
  }

  private updatePendingLightningStrikes(
    dt: number,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    for (let i = this.pendingLightningStrikes.length - 1; i >= 0; i--) {
      const s = this.pendingLightningStrikes[i];
      s.delay -= dt;
      if (s.delay > 0) continue;

      this.pendingLightningStrikes.splice(i, 1);

      if (s.playAudio) {
        callbacks.onWeaponSfx('lightning');
        callbacks.onCameraShake(s.evolved ? 0.28 : 0.16);
      }

      this.vfx.spawnLightningBolt(s.strikePos, s.strikeRadius, s.evolved, s.tier);
      callbacks.onPropAreaHit?.(s.strikePos, s.strikeRadius);

      const isCrit = rng() < s.critChance;
      const dmg = s.damage * (isCrit ? 1.85 : 1.0);
      const hits = enemies.damageArea(s.strikePos, s.strikeRadius, dmg, s.knockback, isCrit);
      const chainedSet = new Set<number>();

      for (const hit of hits) {
        chainedSet.add(hit.enemy.id);
        this.processHitResult('lightning', hit, s.evolved ? 0xffe45c : 0x70f4ff, callbacks);
      }

      // Chain lightning arcs leaping to nearby unhit enemies!
      let prevPos = new THREE.Vector3(s.strikePos.x, s.strikePos.y + 1.1, s.strikePos.z);
      for (let c = 0; c < s.chainCount; c++) {
        const nextEnemy = this.findNearestUnvisited(prevPos, enemies.getEnemies(), chainedSet, 7.5);
        if (!nextEnemy) break;

        chainedSet.add(nextEnemy.id);
        const nextPos = new THREE.Vector3(nextEnemy.pos.x, nextEnemy.pos.y + 1.1, nextEnemy.pos.z);
        this.vfx.spawnChainArc(prevPos, nextPos, s.evolved, s.tier);

        const chainCrit = rng() < s.critChance * 0.8;
        const chainDmg = s.damage * (s.evolved ? 0.85 : 0.68) * (chainCrit ? 1.75 : 1.0);
        TMP_DIR.subVectors(nextPos, prevPos);
        const chainHit = enemies.damageEnemy(nextEnemy, chainDmg, TMP_DIR, s.knockback * 0.6, chainCrit);
        this.processHitResult('lightning', chainHit, s.evolved ? 0xc080ff : 0x70f0ff, callbacks);
        prevPos = nextPos;
      }
    }
  }

  // =========================================================================
  // 6. KOROK LEAF WHIRLWIND -> REVALI'S TEMPEST (HURRICANE)
  //    Anticipation (ground updraft ring) -> Sustain (multi-tier helical ribbons + leaves/feathers)
  //    -> Aftermath (dissipating breeze wisps)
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
    const tier = getWeaponTier(rt.level, rt.evolved);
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

      // Anticipation ground updraft ring
      this.vfx.spawnWhirlwindUpdraft(startPos, radius, tier);

      const visual = this.vfx.createWhirlwindMesh(radius, rt.evolved, tier);
      visual.group.position.copy(startPos);
      this.scene.add(visual.group);

      this.whirlwinds.push({
        visual,
        pos: startPos,
        vel: new THREE.Vector3(Math.sin(ang) * spec.speed, 0, Math.cos(ang) * spec.speed),
        turnRate: (i % 2 === 0 ? 1 : -1) * (rt.evolved ? 0.52 : 0.36),
        radius,
        damage: spec.damage * player.might,
        knockback: spec.knockback,
        critChance: spec.critChance,
        evolved: rt.evolved,
        tier,
        age: 0,
        maxAge: spec.duration,
        tickTimer: 0.05,
      });
    }
  }

  private updateWhirlwinds(
    dt: number,
    elapsed: number,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    for (let i = this.whirlwinds.length - 1; i >= 0; i--) {
      const w = this.whirlwinds[i];
      w.age += dt;
      if (w.age >= w.maxAge) {
        this.vfx.spawnWhirlwindAftermath(w.pos, w.radius, w.tier);
        this.scene.remove(w.visual.group);
        w.visual.dispose();
        this.whirlwinds.splice(i, 1);
        continue;
      }

      const cosR = Math.cos(w.turnRate * dt);
      const sinR = Math.sin(w.turnRate * dt);
      const nvx = w.vel.x * cosR - w.vel.z * sinR;
      const nvz = w.vel.x * sinR + w.vel.z * cosR;
      w.vel.set(nvx, 0, nvz);

      w.pos.x += w.vel.x * dt;
      w.pos.z += w.vel.z * dt;
      w.pos.y = this.getGroundHeight(w.pos.x, w.pos.z);
      w.visual.group.position.copy(w.pos);

      const rem = w.maxAge - w.age;
      const lifeScale = rem < 0.45 ? Math.max(0.05, rem / 0.45) : Math.min(1, w.age / 0.22);
      w.visual.group.scale.setScalar(lifeScale);
      w.visual.update(dt, elapsed, lifeScale);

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
            const dist = Math.hypot(dx, dz) || 0.001;
            const nx = dx / dist;
            const nz = dz / dist;
            TMP_DIR.set(-nz * 0.8 + nx * 0.4, 0, nx * 0.8 + nz * 0.4);
            const isCrit = rng() < w.critChance;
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
    skipSpark = false,
  ): void {
    if (result.actualDamage <= 0) return;

    const rt = this.weapons.get(weaponId);
    if (rt) {
      rt.totalDamage += result.actualDamage;
    }

    if (!skipSpark) {
      this.vfx.spawnHitSpark(result.hitPos, sparkColor, result.isCrit);
    }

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

  private disposeOwnedMeshMats(obj: THREE.Object3D): void {
    const mats = obj.userData.ownedMats as THREE.Material[] | undefined;
    mats?.forEach((m) => m.dispose());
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

    const picked: EnemyInstance[] = [];
    const n = Math.min(count, pool.length);
    for (let i = 0; i < n; i++) {
      const swapIdx = rngInt(i, pool.length - 1);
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
    this.pendingSwordStrikes.length = 0;
    this.pendingLightningStrikes.length = 0;

    for (const w of this.skywardWaves) this.scene.remove(w.mesh);
    this.skywardWaves.length = 0;

    for (const b of this.boomerangs) {
      this.scene.remove(b.mesh);
      this.scene.remove(b.trail.mesh);
      b.trail.dispose();
    }
    this.boomerangs.length = 0;

    for (const b of this.bombs) {
      this.disposeOwnedMeshMats(b.mesh);
      this.scene.remove(b.mesh);
      this.scene.remove(b.targetVisual.group);
      b.targetVisual.dispose();
    }
    this.bombs.length = 0;
    this.delayedExplosions.length = 0;

    for (const w of this.whirlwinds) {
      this.scene.remove(w.visual.group);
      w.visual.dispose();
    }
    this.whirlwinds.length = 0;

    for (const node of this.orbiterNodes) {
      this.scene.remove(node.mesh);
      this.disposeOwnedMeshMats(node.mesh);
    }
    this.orbiterNodes.length = 0;
    this.orbiterDirty = true;
  }

  public dispose(): void {
    this.clearProjectiles();
    this.vfx.dispose();
  }
}
