import * as THREE from 'three';
import {
  WEAPON_META,
  type DamageNumberEvent,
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
import { WeaponVFX, getWeaponTier, type WeaponTier, type WeaponVfxOptions } from './WeaponVFX';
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
  active: boolean;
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
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  yaw: number;
  baseScale: number;
  radius: number;
  damage: number;
  knockback: number;
  critChance: number;
  life: number;
  maxLife: number;
  hitIds: Set<number>;
}

const BOOMERANG_TRAIL_SEGS = 14;

interface BoomerangProj {
  active: boolean;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  perp: THREE.Vector3;
  yaw: number;
  scale: number;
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
  // Pre-allocated hit-cooldown parallel arrays (zero Map iterator alloc)
  hitIds: number[];
  hitTimers: number[];
  // Pre-allocated ribbon trail history buffers
  histX: Float32Array;
  histY: Float32Array;
  histZ: Float32Array;
  histPx: Float32Array;
  histPz: Float32Array;
  trailHalfWidth: number;
  trailSampleTimer: number;
  trailTime: number;
}

interface BombProj {
  active: boolean;
  startPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  curPos: THREE.Vector3;
  rotX: number;
  rotY: number;
  runeYaw: number;
  pulseRot: number;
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
  suctionTimer: number;
}

interface DelayedExplosion {
  active: boolean;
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
  active: boolean;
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
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  outerYaw: number;
  innerYaw: number;
  leafOrbitYaw: number;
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
  pos: THREE.Vector3;
  angleOffset: number;
  runeHaloYaw: number;
}

interface NearestCandidate {
  enemy: EnemyInstance;
  dSq: number;
}

interface ClusterScore {
  pos: THREE.Vector3;
  score: number;
}

const ALL_WEAPON_IDS: readonly WeaponId[] = [
  'broadsword',
  'boomerang',
  'bomb',
  'orbiter',
  'lightning',
  'whirlwind',
];

const MAX_PENDING_SWORDS = 16;
const MAX_SKYWARD_WAVES = 16;
const MAX_BOOMERANGS = 20;
const MAX_BOMBS = 16;
const MAX_DELAYED_EXPLOSIONS = 24;
const MAX_PENDING_LIGHTNING = 24;
const MAX_WHIRLWINDS = 16;
const MAX_ORBITERS = 16;

const TMP_DIR = new THREE.Vector3();
const TMP_POS = new THREE.Vector3();
const TMP_ARC_TARGET = new THREE.Vector3();

export class WeaponManager implements IWeaponManager {
  private readonly getGroundHeight: (x: number, z: number) => number;
  private readonly vfx: WeaponVFX;

  private readonly weapons = new Map<WeaponId, WeaponRuntime>();
  private readonly weaponList: WeaponRuntime[] = [];
  private unlockCounter = 0;

  // Cached HUD output arrays & objects (zero per-frame allocations in getWeaponStates/getDamageStats)
  private readonly slotStatePool = new Map<WeaponId, WeaponSlotState>();
  private readonly damageStatPool = new Map<WeaponId, WeaponDamageStat>();
  private readonly cachedWeaponStates: WeaponSlotState[] = [];
  private readonly cachedDamageStats: WeaponDamageStat[] = [];
  private readonly sortScratchRuntimes: WeaponRuntime[] = [];

  // Sword combo counter + pre-allocated anticipation strike pool
  private swordSwingCount = 0;
  private readonly pendingSwordPool: PendingSwordStrike[] = [];

  // Pre-allocated fixed projectile pools (0 runtime object/mesh/vector creation)
  private readonly skywardWavePool: SkywardWaveProj[] = [];
  private readonly boomerangPool: BoomerangProj[] = [];
  private readonly bombPool: BombProj[] = [];
  private readonly delayedExplosionPool: DelayedExplosion[] = [];
  private readonly pendingLightningPool: PendingLightningStrike[] = [];
  private readonly whirlwindPool: WhirlwindProj[] = [];

  // Orbiter persistent pre-allocated pool
  private readonly orbiterNodes: OrbiterNode[] = [];
  private orbiterCount = 0;
  private orbiterAngle = 0;
  private orbiterActiveTimer = 0;
  private orbiterActive = false;
  private orbiterHitIds: number[] = [];
  private orbiterHitTimers: number[] = [];
  private guardianArcTimer = 0;

  // Dash burst queued from triggerDashBurst (zero clone)
  private readonly pendingDashBurstPos = new THREE.Vector3();
  private hasPendingDashBurst = false;
  private pendingDashBurstMight = 1;
  private pendingDashBurstArea = 1;

  // Audio throttle so simultaneous AoE hits sound crisp without distortion
  private hitSfxCooldown = 0;

  // Reusable scratch buffers for zero-alloc combat loops & targeting
  private readonly scratchEnemies: EnemyInstance[] = [];
  private readonly scratchArcAngles: number[] = [];
  private readonly scratchCandidates: NearestCandidate[] = [];
  private readonly scratchTargets: EnemyInstance[] = [];
  private readonly scratchInRange: EnemyInstance[] = [];
  private readonly scratchScored: ClusterScore[] = [];
  private readonly scratchClusters: THREE.Vector3[] = [];
  private readonly scratchPoolEnemies: EnemyInstance[] = [];
  private readonly scratchChainSet = new Set<number>();
  private readonly scratchPrevPos = new THREE.Vector3();
  private readonly scratchNextPos = new THREE.Vector3();
  private readonly scratchDamageEvt: DamageNumberEvent = {
    worldPos: TMP_POS,
    amount: 0,
    isCrit: false,
    color: undefined,
  };

  private readonly vfxOptions: WeaponVfxOptions;

  constructor(
    scene: THREE.Scene,
    getGroundHeight: (x: number, z: number) => number,
    options: WeaponVfxOptions = {},
  ) {
    this.getGroundHeight = getGroundHeight;
    this.vfxOptions = options;
    this.vfx = new WeaponVFX(scene, options);

    // Pre-allocate weapon runtime map + cached HUD slot/stat objects
    for (let i = 0; i < ALL_WEAPON_IDS.length; i++) {
      const id = ALL_WEAPON_IDS[i];
      const meta = WEAPON_META[id];
      const rt: WeaponRuntime = {
        id,
        level: 0,
        evolved: false,
        cooldownTimer: 0,
        maxCooldown: 1,
        totalDamage: 0,
        order: 999,
      };
      this.weapons.set(id, rt);
      this.weaponList.push(rt);

      this.slotStatePool.set(id, {
        id,
        name: meta.name,
        level: 0,
        maxLevel: meta.maxLevel,
        evolved: false,
        evolvedName: meta.evolvedName,
        cooldownRatio: 0,
        accentColor: meta.accentColor,
      });
      this.damageStatPool.set(id, {
        id,
        name: meta.name,
        evolved: false,
        totalDamage: 0,
        dps: 0,
        accentColor: meta.accentColor,
      });
    }

    // Pre-allocate all projectile & pending strike pools
    for (let i = 0; i < MAX_PENDING_SWORDS; i++) {
      this.pendingSwordPool.push({
        active: false, delay: 0, isSpin: false, reverseSweep: false,
        level: 1, evolved: false, tier: 1, reach: 3, baseDmg: 20,
        totalCleaves: 1, knockback: 6, critChance: 0.1,
        waveSpeed: 20, waveDuration: 0.9, waveDamage: 50, areaMult: 1,
      });
    }
    for (let i = 0; i < MAX_SKYWARD_WAVES; i++) {
      this.skywardWavePool.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        yaw: 0, baseScale: 2.4, radius: 2, damage: 50, knockback: 8, critChance: 0.2,
        life: 0, maxLife: 1, hitIds: new Set<number>(),
      });
    }
    for (let i = 0; i < MAX_BOOMERANGS; i++) {
      this.boomerangPool.push({
        active: false,
        pos: new THREE.Vector3(),
        dir: new THREE.Vector3(),
        perp: new THREE.Vector3(),
        yaw: 0, scale: 1, speed: 15, curveSign: 1, radius: 1,
        damage: 20, knockback: 4, critChance: 0.15, evolved: false, tier: 1,
        age: 0, maxAge: 2, returning: false,
        hitIds: [], hitTimers: [],
        histX: new Float32Array(BOOMERANG_TRAIL_SEGS),
        histY: new Float32Array(BOOMERANG_TRAIL_SEGS),
        histZ: new Float32Array(BOOMERANG_TRAIL_SEGS),
        histPx: new Float32Array(BOOMERANG_TRAIL_SEGS),
        histPz: new Float32Array(BOOMERANG_TRAIL_SEGS),
        trailHalfWidth: 0.3, trailSampleTimer: 0, trailTime: 0,
      });
    }
    for (let i = 0; i < MAX_BOMBS; i++) {
      this.bombPool.push({
        active: false,
        startPos: new THREE.Vector3(),
        targetPos: new THREE.Vector3(),
        curPos: new THREE.Vector3(),
        rotX: 0, rotY: 0, runeYaw: 0, pulseRot: 0,
        age: 0, flightTime: 0.4, primeTime: 0.25, arcHeight: 4,
        blastRadius: 3.4, damage: 40, knockback: 11, critChance: 0.12,
        evolved: false, tier: 1, chainCount: 0, suctionTimer: 0,
      });
    }
    for (let i = 0; i < MAX_DELAYED_EXPLOSIONS; i++) {
      this.delayedExplosionPool.push({
        active: false, pos: new THREE.Vector3(),
        delay: 0, radius: 3, damage: 50, knockback: 10, critChance: 0.2, evolved: true, tier: 3,
      });
    }
    for (let i = 0; i < MAX_PENDING_LIGHTNING; i++) {
      this.pendingLightningPool.push({
        active: false, delay: 0, strikePos: new THREE.Vector3(),
        strikeRadius: 2.5, damage: 40, knockback: 5, critChance: 0.2,
        chainCount: 1, evolved: false, tier: 1, playAudio: false,
      });
    }
    for (let i = 0; i < MAX_WHIRLWINDS; i++) {
      this.whirlwindPool.push({
        active: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(),
        outerYaw: 0, innerYaw: 0, leafOrbitYaw: 0, turnRate: 0.4,
        radius: 2, damage: 20, knockback: 5, critChance: 0.12,
        evolved: false, tier: 1, age: 0, maxAge: 4, tickTimer: 0.05,
      });
    }
    for (let i = 0; i < MAX_ORBITERS; i++) {
      this.orbiterNodes.push({ pos: new THREE.Vector3(), angleOffset: 0, runeHaloYaw: 0 });
    }
  }

  private resetWeaponMap(): void {
    this.unlockCounter = 0;
    for (let i = 0; i < this.weaponList.length; i++) {
      const rt = this.weaponList[i];
      rt.level = 0;
      rt.evolved = false;
      rt.cooldownTimer = 0;
      rt.maxCooldown = 1;
      rt.totalDamage = 0;
      rt.order = 999;
    }
  }

  public getVfxRootGroup(): THREE.Group {
    return this.vfx.vfxRootGroup;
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
      rt.cooldownTimer = 0.1;
    }

    if (id === 'orbiter') {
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
    this.sortScratchRuntimes.length = 0;
    for (let i = 0; i < this.weaponList.length; i++) {
      const w = this.weaponList[i];
      if (w.level > 0) this.sortScratchRuntimes.push(w);
    }
    // Insertion sort on <= 6 items (zero allocation)
    for (let i = 1; i < this.sortScratchRuntimes.length; i++) {
      const key = this.sortScratchRuntimes[i];
      let j = i - 1;
      while (j >= 0 && this.sortScratchRuntimes[j].order > key.order) {
        this.sortScratchRuntimes[j + 1] = this.sortScratchRuntimes[j];
        j--;
      }
      this.sortScratchRuntimes[j + 1] = key;
    }

    this.cachedWeaponStates.length = 0;
    for (let i = 0; i < this.sortScratchRuntimes.length; i++) {
      const w = this.sortScratchRuntimes[i];
      const meta = WEAPON_META[w.id];
      const slot = this.slotStatePool.get(w.id)!;
      slot.name = w.evolved ? meta.evolvedName : meta.name;
      slot.level = w.level;
      slot.evolved = w.evolved;
      slot.cooldownRatio =
        w.id === 'orbiter' && (w.evolved || this.orbiterActive)
          ? 0
          : w.maxCooldown > 0
            ? Math.max(0, Math.min(1, w.cooldownTimer / w.maxCooldown))
            : 0;
      this.cachedWeaponStates.push(slot);
    }
    return this.cachedWeaponStates;
  }

  public getDamageStats(elapsedSec: number): WeaponDamageStat[] {
    const denom = Math.max(1, elapsedSec);
    this.sortScratchRuntimes.length = 0;
    for (let i = 0; i < this.weaponList.length; i++) {
      const w = this.weaponList[i];
      if (w.level > 0 || w.totalDamage > 0) this.sortScratchRuntimes.push(w);
    }
    for (let i = 1; i < this.sortScratchRuntimes.length; i++) {
      const key = this.sortScratchRuntimes[i];
      let j = i - 1;
      while (j >= 0 && this.sortScratchRuntimes[j].totalDamage < key.totalDamage) {
        this.sortScratchRuntimes[j + 1] = this.sortScratchRuntimes[j];
        j--;
      }
      this.sortScratchRuntimes[j + 1] = key;
    }

    this.cachedDamageStats.length = 0;
    for (let i = 0; i < this.sortScratchRuntimes.length; i++) {
      const w = this.sortScratchRuntimes[i];
      const meta = WEAPON_META[w.id];
      const stat = this.damageStatPool.get(w.id)!;
      stat.name = w.evolved ? meta.evolvedName : meta.name;
      stat.evolved = w.evolved;
      stat.totalDamage = Math.round(w.totalDamage);
      stat.dps = Math.round(w.totalDamage / denom);
      this.cachedDamageStats.push(stat);
    }
    return this.cachedDamageStats;
  }

  public triggerDashBurst(player: PlayerState): void {
    const radius = 3.5 * player.areaMult;
    this.vfx.spawnDashBurst(player.pos, radius);
    this.pendingDashBurstPos.copy(player.pos);
    this.hasPendingDashBurst = true;
    this.pendingDashBurstMight = player.might;
    this.pendingDashBurstArea = player.areaMult;
  }

  public reset(): void {
    this.clearProjectiles();
    this.vfx.clearAll();
    this.resetWeaponMap();
    this.swordSwingCount = 0;
    this.orbiterCount = 0;
    this.orbiterAngle = 0;
    this.orbiterActiveTimer = 0;
    this.orbiterActive = false;
    this.orbiterHitIds.length = 0;
    this.orbiterHitTimers.length = 0;
    this.guardianArcTimer = 0;
    this.hasPendingDashBurst = false;
  }

  private snapshotEnemies(enemies: IEnemyManager): EnemyInstance[] {
    const src = enemies.getEnemies();
    this.scratchEnemies.length = 0;
    for (let i = 0; i < src.length; i++) {
      this.scratchEnemies.push(src[i]);
    }
    return this.scratchEnemies;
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

    // Begin VFX immediate projectile submission frame
    this.vfx.beginFrame();

    // Handle queued dash wind-burst knockback
    if (this.hasPendingDashBurst) {
      this.hasPendingDashBurst = false;
      const radius = 3.5 * this.pendingDashBurstArea;
      const dmg = Math.round(16 * this.pendingDashBurstMight);
      callbacks.onPropAreaHit?.(this.pendingDashBurstPos, radius);
      const hits = enemies.damageArea(this.pendingDashBurstPos, radius, dmg, 10.5, false);
      for (let i = 0; i < hits.length; i++) {
        this.processHitResult('broadsword', hits[i], 0x62ffd9, callbacks);
      }
    }

    // 1. Update weapon cooldowns & auto-fire
    for (let i = 0; i < this.weaponList.length; i++) {
      const rt = this.weaponList[i];
      if (rt.level <= 0) continue;

      const spec = getWeaponSpec(rt.id, rt.level, rt.evolved);
      if (rt.id === 'orbiter') {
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

    // 2. Update anticipation queues & pooled active projectiles
    this.updatePendingSwordStrikes(clampedDt, player, enemies, callbacks);
    this.updateSkywardWaves(clampedDt, enemies, callbacks);
    this.updateBoomerangs(clampedDt, player, enemies, callbacks);
    this.updateBombs(clampedDt, enemies, callbacks);
    this.updateDelayedExplosions(clampedDt, enemies, callbacks);
    this.updatePendingLightningStrikes(clampedDt, enemies, callbacks);
    this.updateWhirlwinds(clampedDt, elapsed, enemies, callbacks);

    // 3. Advance & flush all instanced VFX buffers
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

    if (isSpin) {
      callbacks.onHeroAction('spinAttack', 0.68);
    } else {
      callbacks.onHeroAction(reverseSweep ? 'slash2' : 'slash1', 0.44);
    }
    this.vfx.spawnSwordAnticipation(player.pos, player.facingAngle, tier, isSpin);

    let slot: PendingSwordStrike | null = null;
    for (let i = 0; i < this.pendingSwordPool.length; i++) {
      if (!this.pendingSwordPool[i].active) {
        slot = this.pendingSwordPool[i];
        break;
      }
    }
    if (!slot) return;

    slot.active = true;
    slot.delay = isSpin ? 0.19 : 0.115;
    slot.isSpin = isSpin;
    slot.reverseSweep = reverseSweep;
    slot.level = rt.level;
    slot.evolved = rt.evolved;
    slot.tier = tier;
    slot.reach = spec.area * player.areaMult * (isSpin ? 1.15 : 1.0);
    slot.baseDmg = spec.damage * player.might * (isSpin ? 1.32 : 1.0);
    slot.totalCleaves = spec.count + (rt.evolved ? player.bonusProjectiles : 0);
    slot.knockback = spec.knockback;
    slot.critChance = spec.critChance;
    slot.waveSpeed = spec.speed;
    slot.waveDuration = spec.duration;
    slot.waveDamage = spec.damage * player.might * 0.9;
    slot.areaMult = player.areaMult;
  }

  private updatePendingSwordStrikes(
    dt: number,
    player: PlayerState,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    for (let i = 0; i < this.pendingSwordPool.length; i++) {
      const p = this.pendingSwordPool[i];
      if (!p.active) continue;
      p.delay -= dt;
      if (p.delay > 0) continue;
      p.active = false;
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
      if (p.evolved) {
        this.vfxOptions.onImpactFrame?.(player.pos, 1, 0x38e8ff, 0xffe45c, 0.55, 0.055, aimAngle);
      }
      const isCrit = rng() < p.critChance + 0.12;
      const dmg = p.baseDmg * (isCrit ? 1.75 : 1.0);
      const hits = enemies.damageArea(player.pos, p.reach, dmg, p.knockback * 1.25, isCrit);
      for (let i = 0; i < hits.length; i++) {
        this.processHitResult('broadsword', hits[i], p.evolved ? 0xffe45c : 0x5ff0ff, callbacks);
      }
    } else {
      this.scratchArcAngles.length = 0;
      this.scratchArcAngles.push(aimAngle);
      if (p.totalCleaves >= 2) this.scratchArcAngles.push(aimAngle + Math.PI);
      if (p.totalCleaves >= 3) {
        this.scratchArcAngles.push(aimAngle + Math.PI * 0.5, aimAngle - Math.PI * 0.5);
      }

      const list = this.snapshotEnemies(enemies);
      const halfCos = Math.cos((p.level >= 4 ? 0.52 : 0.44) * Math.PI);

      for (let aIdx = 0; aIdx < this.scratchArcAngles.length; aIdx++) {
        const ang = this.scratchArcAngles[aIdx];
        const rev = aIdx % 2 === 0 ? p.reverseSweep : !p.reverseSweep;
        this.vfx.spawnSwordSlash(player.pos, ang, p.reach, p.evolved, false, rev, p.tier);

        const fwdX = Math.sin(ang);
        const fwdZ = Math.cos(ang);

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

    // Evolved: Skyward Master Blade piercing golden-cyan beam waves
    if (p.evolved) {
      const waveCount = p.isSpin ? 4 : Math.min(3, 1 + Math.floor(p.totalCleaves / 2));
      for (let w = 0; w < waveCount; w++) {
        const slot = this.allocSkywardWave();
        if (!slot) break;
        const spread =
          p.isSpin
            ? (w / waveCount) * Math.PI * 2
            : waveCount === 1
              ? 0
              : (w - (waveCount - 1) / 2) * 0.28;
        const ang = aimAngle + spread;
        const scale = 2.4 * p.areaMult;
        slot.active = true;
        slot.pos.set(player.pos.x, player.pos.y + 1.05, player.pos.z);
        slot.vel.set(Math.sin(ang) * p.waveSpeed, 0, Math.cos(ang) * p.waveSpeed);
        slot.yaw = ang;
        slot.baseScale = scale;
        slot.radius = scale * 0.85;
        slot.damage = p.waveDamage;
        slot.knockback = p.knockback * 0.8;
        slot.critChance = p.critChance;
        slot.life = p.waveDuration;
        slot.maxLife = p.waveDuration;
        slot.hitIds.clear();
      }
    }
  }

  private allocSkywardWave(): SkywardWaveProj | null {
    for (let i = 0; i < this.skywardWavePool.length; i++) {
      if (!this.skywardWavePool[i].active) return this.skywardWavePool[i];
    }
    return null;
  }

  private updateSkywardWaves(
    dt: number,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    let anyActive = false;
    for (let i = 0; i < this.skywardWavePool.length; i++) {
      if (this.skywardWavePool[i].active) {
        anyActive = true;
        break;
      }
    }
    if (!anyActive) return;

    const list = this.snapshotEnemies(enemies);
    for (let i = 0; i < this.skywardWavePool.length; i++) {
      const w = this.skywardWavePool[i];
      if (!w.active) continue;

      w.life -= dt;
      if (w.life <= 0) {
        w.active = false;
        continue;
      }

      w.pos.x += w.vel.x * dt;
      w.pos.z += w.vel.z * dt;
      w.pos.y = this.getGroundHeight(w.pos.x, w.pos.z) + 1.05;

      const fade = Math.min(1, w.life / 0.25);
      const effScale = w.baseScale * (0.85 + 0.35 * (1 - w.life / w.maxLife) * fade);
      this.vfx.submitSkywardWave(w.pos, w.yaw, effScale);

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
      const slot = this.allocBoomerang();
      if (!slot) break;

      let ang: number;
      if (i < targets.length) {
        ang = Math.atan2(targets[i].pos.x - player.pos.x, targets[i].pos.z - player.pos.z);
      } else {
        ang = player.facingAngle + (i - (count - 1) / 2) * 0.45;
      }

      if (i === 0) {
        this.vfx.spawnBoomerangThrowGlint(player.pos, ang, tier);
      }

      const scale = spec.area * player.areaMult;
      const sx = player.pos.x;
      const sy = player.pos.y + 1.1;
      const sz = player.pos.z;
      const dx = Math.sin(ang);
      const dz = Math.cos(ang);

      slot.active = true;
      slot.pos.set(sx, sy, sz);
      slot.dir.set(dx, 0, dz);
      slot.perp.set(-dz, 0, dx);
      slot.yaw = ang;
      slot.scale = scale;
      slot.speed = spec.speed;
      slot.curveSign = i % 2 === 0 ? 1 : -1;
      slot.radius = 0.92 * scale;
      slot.damage = spec.damage * player.might;
      slot.knockback = spec.knockback;
      slot.critChance = spec.critChance;
      slot.evolved = rt.evolved;
      slot.tier = tier;
      slot.age = 0;
      slot.maxAge = spec.duration;
      slot.returning = false;
      slot.hitIds.length = 0;
      slot.hitTimers.length = 0;

      slot.trailHalfWidth = (tier === 3 ? 0.58 : tier === 2 ? 0.42 : 0.28) * Math.max(0.85, scale * 0.72);
      slot.trailSampleTimer = 0;
      slot.trailTime = 0;
      for (let s = 0; s < BOOMERANG_TRAIL_SEGS; s++) {
        slot.histX[s] = sx;
        slot.histY[s] = sy;
        slot.histZ[s] = sz;
        slot.histPx[s] = -dz;
        slot.histPz[s] = dx;
      }
    }
  }

  private allocBoomerang(): BoomerangProj | null {
    for (let i = 0; i < this.boomerangPool.length; i++) {
      if (!this.boomerangPool[i].active) return this.boomerangPool[i];
    }
    return null;
  }

  private updateBoomerangs(
    dt: number,
    player: PlayerState,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    let anyActive = false;
    for (let i = 0; i < this.boomerangPool.length; i++) {
      if (this.boomerangPool[i].active) {
        anyActive = true;
        break;
      }
    }
    if (!anyActive) return;

    const list = this.snapshotEnemies(enemies);
    for (let i = 0; i < this.boomerangPool.length; i++) {
      const b = this.boomerangPool[i];
      if (!b.active) continue;

      b.age += dt;
      if (b.age >= b.maxAge) {
        this.vfx.spawnBoomerangCatchFlash(b.pos, b.tier);
        b.active = false;
        continue;
      }

      // Tick hit cooldowns in-place (zero allocation)
      for (let k = b.hitIds.length - 1; k >= 0; k--) {
        b.hitTimers[k] -= dt;
        if (b.hitTimers[k] <= 0) {
          const last = b.hitIds.length - 1;
          b.hitIds[k] = b.hitIds[last];
          b.hitTimers[k] = b.hitTimers[last];
          b.hitIds.pop();
          b.hitTimers.pop();
        }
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
        if (!b.returning) b.returning = true;

        const toHeroX = player.pos.x - b.pos.x;
        const toHeroZ = player.pos.z - b.pos.z;
        const dist = Math.hypot(toHeroX, toHeroZ) || 0.001;
        const returnSpeed = b.speed * (0.65 + rt * 0.95);
        const spiral = b.evolved ? Math.sin(rt * Math.PI) * 5.2 * b.curveSign : 0;
        const nx = toHeroX / dist;
        const nz = toHeroZ / dist;
        vx = nx * returnSpeed - nz * spiral;
        vz = nz * returnSpeed + nx * spiral;

        if (rt > 0.45 && dist < 1.2) {
          this.vfx.spawnBoomerangCatchFlash(player.pos, b.tier);
          b.active = false;
          continue;
        }
      }

      b.pos.x += vx * dt;
      b.pos.z += vz * dt;
      b.pos.y = this.getGroundHeight(b.pos.x, b.pos.z) + 1.1;
      b.yaw += dt * (b.evolved ? 22 : 16);

      // Advance ribbon trail history
      b.trailTime += dt;
      const tLen = Math.hypot(vx, vz);
      const perpX = tLen > 0.001 ? -vz / tLen : b.histPx[BOOMERANG_TRAIL_SEGS - 1];
      const perpZ = tLen > 0.001 ? vx / tLen : b.histPz[BOOMERANG_TRAIL_SEGS - 1];
      b.trailSampleTimer += dt;
      if (b.trailSampleTimer >= 0.018) {
        b.trailSampleTimer = 0;
        for (let s = 0; s < BOOMERANG_TRAIL_SEGS - 1; s++) {
          b.histX[s] = b.histX[s + 1];
          b.histY[s] = b.histY[s + 1];
          b.histZ[s] = b.histZ[s + 1];
          b.histPx[s] = b.histPx[s + 1];
          b.histPz[s] = b.histPz[s + 1];
        }
      }
      b.histX[BOOMERANG_TRAIL_SEGS - 1] = b.pos.x;
      b.histY[BOOMERANG_TRAIL_SEGS - 1] = b.pos.y;
      b.histZ[BOOMERANG_TRAIL_SEGS - 1] = b.pos.z;
      b.histPx[BOOMERANG_TRAIL_SEGS - 1] = perpX;
      b.histPz[BOOMERANG_TRAIL_SEGS - 1] = perpZ;

      this.vfx.submitBoomerang(b.tier, b.pos, b.yaw, b.scale);
      this.vfx.submitBoomerangTrail(
        b.histX, b.histY, b.histZ, b.histPx, b.histPz,
        b.trailHalfWidth, b.tier, b.trailTime,
      );

      for (let j = 0; j < list.length; j++) {
        const e = list[j];
        if (!e.alive || this.hasCooldownId(b.hitIds, e.id)) continue;
        const dx = e.pos.x - b.pos.x;
        const dz = e.pos.z - b.pos.z;
        const hitR = b.radius + e.radius;
        if (dx * dx + dz * dz <= hitR * hitR) {
          b.hitIds.push(e.id);
          b.hitTimers.push(0.28);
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
      const slot = this.allocBomb();
      if (!slot) break;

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
      const blastRadius = spec.area * player.areaMult;
      const totalDur = spec.duration + i * 0.08;
      const primeTime = Math.max(0.22, totalDur * 0.32);
      const flightTime = Math.max(0.28, totalDur - primeTime);

      slot.active = true;
      slot.startPos.set(player.pos.x, player.pos.y + 1.35, player.pos.z);
      slot.targetPos.set(targetX, targetY, targetZ);
      slot.curPos.copy(slot.startPos);
      slot.rotX = 0;
      slot.rotY = 0;
      slot.runeYaw = 0;
      slot.pulseRot = 0;
      slot.age = 0;
      slot.flightTime = flightTime;
      slot.primeTime = primeTime;
      slot.arcHeight = 3.8 + rng() * 1.1;
      slot.blastRadius = blastRadius;
      slot.damage = spec.damage * player.might;
      slot.knockback = spec.knockback;
      slot.critChance = spec.critChance;
      slot.evolved = rt.evolved;
      slot.tier = tier;
      slot.chainCount = spec.chainCount ?? 0;
      slot.suctionTimer = 0;
    }
  }

  private allocBomb(): BombProj | null {
    for (let i = 0; i < this.bombPool.length; i++) {
      if (!this.bombPool[i].active) return this.bombPool[i];
    }
    return null;
  }

  private allocDelayedExplosion(): DelayedExplosion | null {
    for (let i = 0; i < this.delayedExplosionPool.length; i++) {
      if (!this.delayedExplosionPool[i].active) return this.delayedExplosionPool[i];
    }
    return null;
  }

  private updateBombs(
    dt: number,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    for (let i = 0; i < this.bombPool.length; i++) {
      const b = this.bombPool[i];
      if (!b.active) continue;

      b.age += dt;
      const totalTime = b.flightTime + b.primeTime;

      if (b.age < b.flightTime) {
        const t = b.age / b.flightTime;
        b.curPos.lerpVectors(b.startPos, b.targetPos, t);
        b.curPos.y += 4 * b.arcHeight * t * (1 - t) + 0.42 * t;
        b.rotX += dt * 7.5;
        b.rotY += dt * 6.0;
        b.runeYaw += dt * 2.2;

        this.vfx.submitBomb(
          b.tier,
          b.curPos.x, b.curPos.y, b.curPos.z,
          b.rotX, b.rotY, 1, 1, 1,
          0, 0, 0,
          b.targetPos.x, b.targetPos.y, b.targetPos.z,
          b.runeYaw, b.blastRadius * (0.42 + t * 0.52), 0.25 + t * 0.35,
          b.blastRadius, 0,
        );
      } else if (b.age < totalTime) {
        const p = (b.age - b.flightTime) / b.primeTime;
        const accelFlash = 0.5 + 0.5 * Math.sin(p * p * 38.0);

        b.curPos.set(b.targetPos.x, b.targetPos.y + 0.44 + accelFlash * 0.08, b.targetPos.z);
        b.rotY += dt * (8.0 + p * 18.0);
        b.runeYaw += dt * (4.5 + p * 9.0);
        b.pulseRot += dt * 6.0;

        const squash = 1.0 + accelFlash * (0.20 + p * 0.16);
        const sy = 1.0 + (1 - accelFlash) * 0.12;
        const ps = (0.75 + p * 1.45) * (0.55 + accelFlash * 0.85);
        const pulseOp = Math.min(1, 0.45 + accelFlash * 0.55);
        const inward = b.blastRadius * Math.max(0.12, 1.04 - p * 0.92);

        if (p > 0.55) {
          b.suctionTimer -= dt;
          if (b.suctionTimer <= 0) {
            b.suctionTimer = 0.06;
            this.vfx.spawnBombPrimeSuction(b.curPos, b.blastRadius, b.tier);
          }
        }

        this.vfx.submitBomb(
          b.tier,
          b.curPos.x, b.curPos.y, b.curPos.z,
          0, b.rotY, squash, sy, squash,
          ps, pulseOp, b.pulseRot,
          b.targetPos.x, b.targetPos.y, b.targetPos.z,
          b.runeYaw, b.blastRadius * 0.96, 0.58 + accelFlash * 0.42,
          inward, 0.45 + p * 0.55,
        );
      } else {
        b.active = false;
        this.detonateBomb(
          b.targetPos, b.blastRadius, b.damage, b.knockback,
          b.critChance, b.evolved, b.tier, enemies, callbacks,
        );

        if (b.evolved && b.chainCount > 0) {
          for (let c = 0; c < b.chainCount; c++) {
            const ex = this.allocDelayedExplosion();
            if (!ex) break;
            const ang = (c / b.chainCount) * Math.PI * 2 + rng() * 0.5;
            const dist = b.blastRadius * 0.68;
            const cx = b.targetPos.x + Math.cos(ang) * dist;
            const cz = b.targetPos.z + Math.sin(ang) * dist;
            ex.active = true;
            ex.pos.set(cx, this.getGroundHeight(cx, cz), cz);
            ex.delay = 0.2 + c * 0.08;
            ex.radius = b.blastRadius * 0.66;
            ex.damage = b.damage * 0.65;
            ex.knockback = b.knockback * 0.78;
            ex.critChance = b.critChance;
            ex.evolved = true;
            ex.tier = 3;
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
    for (let i = 0; i < this.delayedExplosionPool.length; i++) {
      const ex = this.delayedExplosionPool[i];
      if (!ex.active) continue;
      ex.delay -= dt;
      if (ex.delay <= 0) {
        ex.active = false;
        this.detonateBomb(
          ex.pos, ex.radius, ex.damage, ex.knockback,
          ex.critChance, ex.evolved, ex.tier, enemies, callbacks,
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
    for (let i = 0; i < hits.length; i++) {
      this.processHitResult('bomb', hits[i], evolved ? 0xffa438 : 0x48e8ff, callbacks);
    }
  }

  // =========================================================================
  // 4. SPIRIT ORBITERS -> GUARDIAN SENTINELS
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
    for (let k = this.orbiterHitIds.length - 1; k >= 0; k--) {
      this.orbiterHitTimers[k] -= dt;
      if (this.orbiterHitTimers[k] <= 0) {
        const last = this.orbiterHitIds.length - 1;
        this.orbiterHitIds[k] = this.orbiterHitIds[last];
        this.orbiterHitTimers[k] = this.orbiterHitTimers[last];
        this.orbiterHitIds.pop();
        this.orbiterHitTimers.pop();
      }
    }

    const totalOrbs = Math.min(MAX_ORBITERS, spec.count + player.bonusProjectiles);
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

    if (totalOrbs !== this.orbiterCount) {
      this.orbiterCount = totalOrbs;
      for (let i = 0; i < totalOrbs; i++) {
        this.orbiterNodes[i].angleOffset = (i / Math.max(1, totalOrbs)) * Math.PI * 2;
      }
    }

    if (!this.orbiterActive || this.orbiterCount <= 0) return;

    this.orbiterAngle += spec.speed * dt;
    this.guardianArcTimer = Math.max(0, this.guardianArcTimer - dt);
    const orbitRadius = spec.area * player.areaMult;
    const orbHitRadius = (rt.evolved ? 0.88 : 0.68) * Math.max(1, player.areaMult * 0.85);

    let scaleAnim = 1.0;
    if (!rt.evolved && this.orbiterActiveTimer < 0.25) {
      scaleAnim = Math.max(0.1, this.orbiterActiveTimer / 0.25);
    }

    const list = this.snapshotEnemies(enemies);

    for (let i = 0; i < this.orbiterCount; i++) {
      const node = this.orbiterNodes[i];
      const ang = this.orbiterAngle + node.angleOffset;
      const ox = player.pos.x + Math.cos(ang) * orbitRadius;
      const oz = player.pos.z + Math.sin(ang) * orbitRadius;
      const oy = this.getGroundHeight(ox, oz) + 1.15 + Math.sin(elapsed * 5 + i) * 0.16;
      const yaw = -ang + Math.PI * 0.5;
      node.pos.set(ox, oy, oz);
      node.runeHaloYaw += dt * (tier === 3 ? 5.2 : 3.8);

      const trailProgress = (elapsed * 1.4 + i * 0.25) % 1.0;
      this.vfx.submitOrbiter(tier, i, ox, oy, oz, yaw, scaleAnim, node.runeHaloYaw, trailProgress);

      for (let j = 0; j < list.length; j++) {
        const e = list[j];
        if (!e.alive || this.hasCooldownId(this.orbiterHitIds, e.id)) continue;
        const dx = e.pos.x - ox;
        const dz = e.pos.z - oz;
        const hitR = orbHitRadius + e.radius;
        if (dx * dx + dz * dz <= hitR * hitR) {
          this.orbiterHitIds.push(e.id);
          this.orbiterHitTimers.push(rt.evolved ? 0.24 : 0.34);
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
            this.vfx.spawnGuardianArc(node.pos, hit.hitPos);
            this.guardianArcTimer = 0.16;
          }
          this.processHitResult('orbiter', hit, tier === 3 ? 0xffaa38 : 0x3ad6ff, callbacks, true);
        }
      }
    }

    // Evolved Guardian Sentinels: periodic cyan-orange energy arcs zapping nearby enemies
    if (tier === 3 && this.guardianArcTimer <= 0 && this.orbiterCount > 0 && list.length > 0) {
      const node = this.orbiterNodes[Math.floor(elapsed * 4) % this.orbiterCount];
      let nearest: EnemyInstance | null = null;
      let bestSq = 4.6 * 4.6;
      for (let j = 0; j < list.length; j++) {
        const e = list[j];
        if (!e.alive) continue;
        const dx = e.pos.x - node.pos.x;
        const dz = e.pos.z - node.pos.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestSq) {
          bestSq = dSq;
          nearest = e;
        }
      }
      if (nearest) {
        TMP_ARC_TARGET.set(nearest.pos.x, nearest.pos.y + 0.9, nearest.pos.z);
        this.vfx.spawnGuardianArc(node.pos, TMP_ARC_TARGET);
        this.guardianArcTimer = 0.32;
      }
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
      const slot = this.allocPendingLightning();
      if (!slot) break;

      const delay = 0.10 + s * 0.025;
      slot.active = true;
      slot.delay = delay;
      slot.strikePos.copy(primary.pos);
      slot.strikeRadius = strikeRadius;
      slot.damage = spec.damage * player.might;
      slot.knockback = spec.knockback;
      slot.critChance = spec.critChance;
      slot.chainCount = chainCount;
      slot.evolved = rt.evolved;
      slot.tier = tier;
      slot.playAudio = s === 0;

      this.vfx.spawnLightningAnticipation(slot.strikePos, strikeRadius, tier, delay);
    }
  }

  private allocPendingLightning(): PendingLightningStrike | null {
    for (let i = 0; i < this.pendingLightningPool.length; i++) {
      if (!this.pendingLightningPool[i].active) return this.pendingLightningPool[i];
    }
    return null;
  }

  private updatePendingLightningStrikes(
    dt: number,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    for (let i = 0; i < this.pendingLightningPool.length; i++) {
      const s = this.pendingLightningPool[i];
      if (!s.active) continue;
      s.delay -= dt;
      if (s.delay > 0) continue;

      s.active = false;

      if (s.playAudio) {
        callbacks.onWeaponSfx('lightning');
        callbacks.onCameraShake(s.evolved ? 0.28 : 0.16);
        if (s.evolved) {
          this.vfxOptions.onImpactFrame?.(s.strikePos, 2, 0x9b5de5, 0xffe860, 0.52, 0.05);
        }
      }

      this.vfx.spawnLightningBolt(s.strikePos, s.strikeRadius, s.evolved, s.tier);
      callbacks.onPropAreaHit?.(s.strikePos, s.strikeRadius);

      const isCrit = rng() < s.critChance;
      const dmg = s.damage * (isCrit ? 1.85 : 1.0);
      const hits = enemies.damageArea(s.strikePos, s.strikeRadius, dmg, s.knockback, isCrit);
      this.scratchChainSet.clear();

      for (let h = 0; h < hits.length; h++) {
        this.scratchChainSet.add(hits[h].enemy.id);
        this.processHitResult('lightning', hits[h], s.evolved ? 0xffe45c : 0x70f4ff, callbacks);
      }

      // Chain lightning arcs leaping to nearby unhit enemies
      this.scratchPrevPos.set(s.strikePos.x, s.strikePos.y + 1.1, s.strikePos.z);
      const allEnemies = enemies.getEnemies();
      for (let c = 0; c < s.chainCount; c++) {
        const nextEnemy = this.findNearestUnvisited(this.scratchPrevPos, allEnemies, this.scratchChainSet, 7.5);
        if (!nextEnemy) break;

        this.scratchChainSet.add(nextEnemy.id);
        this.scratchNextPos.set(nextEnemy.pos.x, nextEnemy.pos.y + 1.1, nextEnemy.pos.z);
        this.vfx.spawnChainArc(this.scratchPrevPos, this.scratchNextPos, s.evolved, s.tier);

        const chainCrit = rng() < s.critChance * 0.8;
        const chainDmg = s.damage * (s.evolved ? 0.85 : 0.68) * (chainCrit ? 1.75 : 1.0);
        TMP_DIR.subVectors(this.scratchNextPos, this.scratchPrevPos);
        const chainHit = enemies.damageEnemy(nextEnemy, chainDmg, TMP_DIR, s.knockback * 0.6, chainCrit);
        this.processHitResult('lightning', chainHit, s.evolved ? 0xc080ff : 0x70f0ff, callbacks);
        this.scratchPrevPos.copy(this.scratchNextPos);
      }
    }
  }

  // =========================================================================
  // 6. KOROK LEAF WHIRLWIND -> REVALI'S TEMPEST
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
      const slot = this.allocWhirlwind();
      if (!slot) break;

      let ang: number;
      if (i < targets.length) {
        ang = Math.atan2(targets[i].pos.x - player.pos.x, targets[i].pos.z - player.pos.z);
      } else {
        ang = player.facingAngle + (i / Math.max(1, count)) * Math.PI * 2;
      }

      const sx = player.pos.x + Math.sin(ang) * 1.4;
      const sz = player.pos.z + Math.cos(ang) * 1.4;
      const sy = this.getGroundHeight(sx, sz);

      slot.active = true;
      slot.pos.set(sx, sy, sz);
      slot.vel.set(Math.sin(ang) * spec.speed, 0, Math.cos(ang) * spec.speed);
      slot.outerYaw = 0;
      slot.innerYaw = 0;
      slot.leafOrbitYaw = 0;
      slot.turnRate = (i % 2 === 0 ? 1 : -1) * (rt.evolved ? 0.52 : 0.36);
      slot.radius = radius;
      slot.damage = spec.damage * player.might;
      slot.knockback = spec.knockback;
      slot.critChance = spec.critChance;
      slot.evolved = rt.evolved;
      slot.tier = tier;
      slot.age = 0;
      slot.maxAge = spec.duration;
      slot.tickTimer = 0.05;

      this.vfx.spawnWhirlwindUpdraft(slot.pos, radius, tier);
    }
  }

  private allocWhirlwind(): WhirlwindProj | null {
    for (let i = 0; i < this.whirlwindPool.length; i++) {
      if (!this.whirlwindPool[i].active) return this.whirlwindPool[i];
    }
    return null;
  }

  private updateWhirlwinds(
    dt: number,
    elapsed: number,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void {
    let anyActive = false;
    for (let i = 0; i < this.whirlwindPool.length; i++) {
      if (this.whirlwindPool[i].active) {
        anyActive = true;
        break;
      }
    }
    if (!anyActive) return;

    let list: EnemyInstance[] | null = null;
    for (let i = 0; i < this.whirlwindPool.length; i++) {
      const w = this.whirlwindPool[i];
      if (!w.active) continue;

      w.age += dt;
      if (w.age >= w.maxAge) {
        this.vfx.spawnWhirlwindAftermath(w.pos, w.radius, w.tier);
        w.active = false;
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

      const rem = w.maxAge - w.age;
      const lifeScale = rem < 0.45 ? Math.max(0.05, rem / 0.45) : Math.min(1, w.age / 0.22);
      w.outerYaw += dt * (w.tier === 3 ? 9.5 : 7.0);
      w.innerYaw -= dt * (w.tier === 3 ? 12.2 : 9.2);
      w.leafOrbitYaw += dt * (w.tier === 3 ? 8.8 : 6.8);

      this.vfx.submitWhirlwind(
        w.tier, w.pos.x, w.pos.y, w.pos.z,
        w.radius, lifeScale, w.outerYaw, w.innerYaw, w.leafOrbitYaw, elapsed,
      );

      w.tickTimer -= dt;
      if (w.tickTimer <= 0) {
        w.tickTimer = w.evolved ? 0.2 : 0.25;
        callbacks.onPropAreaHit?.(w.pos, w.radius);

        if (!list) list = this.snapshotEnemies(enemies);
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
  // HIT PROCESSING & ZERO-ALLOC TARGETING HELPERS
  // =========================================================================
  private hasCooldownId(ids: number[], id: number): boolean {
    for (let i = 0; i < ids.length; i++) {
      if (ids[i] === id) return true;
    }
    return false;
  }

  private processHitResult(
    weaponId: WeaponId,
    result: EnemyHitResult,
    sparkColor: number,
    callbacks: WeaponUpdateCallbacks,
    skipSpark = false,
  ): void {
    if (result.actualDamage <= 0) return;

    const rt = this.weapons.get(weaponId);
    if (rt) rt.totalDamage += result.actualDamage;

    if (!skipSpark) {
      this.vfx.spawnHitSpark(result.hitPos, sparkColor, result.isCrit);
    }

    this.scratchDamageEvt.worldPos = result.hitPos;
    this.scratchDamageEvt.amount = result.actualDamage;
    this.scratchDamageEvt.isCrit = result.isCrit;
    this.scratchDamageEvt.isHeal = false;
    this.scratchDamageEvt.color = result.isCrit ? '#ffe14d' : undefined;
    callbacks.onDamageNumber(this.scratchDamageEvt);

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
    let candCount = 0;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e.alive) continue;
      const dx = e.pos.x - origin.x;
      const dz = e.pos.z - origin.z;
      const dSq = dx * dx + dz * dz;
      if (dSq <= maxSq) {
        if (candCount < this.scratchCandidates.length) {
          this.scratchCandidates[candCount].enemy = e;
          this.scratchCandidates[candCount].dSq = dSq;
        } else {
          this.scratchCandidates.push({ enemy: e, dSq });
        }
        candCount++;
      }
    }

    // Partial selection sort for top `count` nearest (O(N * count), zero allocations!)
    const take = Math.min(count, candCount);
    this.scratchTargets.length = 0;
    for (let k = 0; k < take; k++) {
      let bestIdx = k;
      let bestSq = this.scratchCandidates[k].dSq;
      for (let j = k + 1; j < candCount; j++) {
        if (this.scratchCandidates[j].dSq < bestSq) {
          bestSq = this.scratchCandidates[j].dSq;
          bestIdx = j;
        }
      }
      if (bestIdx !== k) {
        const tmp = this.scratchCandidates[k];
        this.scratchCandidates[k] = this.scratchCandidates[bestIdx];
        this.scratchCandidates[bestIdx] = tmp;
      }
      this.scratchTargets.push(this.scratchCandidates[k].enemy);
    }
    return this.scratchTargets;
  }

  private findDenseClusters(
    origin: THREE.Vector3,
    list: readonly EnemyInstance[],
    count: number,
    maxRange: number,
  ): THREE.Vector3[] {
    const maxSq = maxRange * maxRange;
    this.scratchInRange.length = 0;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e.alive) continue;
      const dx = e.pos.x - origin.x;
      const dz = e.pos.z - origin.z;
      if (dx * dx + dz * dz <= maxSq) this.scratchInRange.push(e);
    }
    this.scratchClusters.length = 0;
    if (this.scratchInRange.length === 0) return this.scratchClusters;

    const sampleStep = Math.max(1, Math.floor(this.scratchInRange.length / 24));
    let scoredCount = 0;
    for (let i = 0; i < this.scratchInRange.length; i += sampleStep) {
      const e = this.scratchInRange[i];
      let score = e.isBoss ? 5 : e.isElite ? 3 : 1;
      for (let j = 0; j < this.scratchInRange.length; j++) {
        if (i === j) continue;
        const dx = this.scratchInRange[j].pos.x - e.pos.x;
        const dz = this.scratchInRange[j].pos.z - e.pos.z;
        if (dx * dx + dz * dz <= 14.4) score++;
      }
      if (scoredCount < this.scratchScored.length) {
        this.scratchScored[scoredCount].pos = e.pos;
        this.scratchScored[scoredCount].score = score;
      } else {
        this.scratchScored.push({ pos: e.pos, score });
      }
      scoredCount++;
    }

    // Insertion sort descending on <= 24 scored candidates (zero alloc)
    for (let i = 1; i < scoredCount; i++) {
      const cur = this.scratchScored[i];
      let j = i - 1;
      while (j >= 0 && this.scratchScored[j].score < cur.score) {
        this.scratchScored[j + 1] = this.scratchScored[j];
        j--;
      }
      this.scratchScored[j + 1] = cur;
    }

    for (let i = 0; i < scoredCount; i++) {
      if (this.scratchClusters.length >= count) break;
      const candPos = this.scratchScored[i].pos;
      let tooClose = false;
      for (let c = 0; c < this.scratchClusters.length; c++) {
        TMP_POS.subVectors(this.scratchClusters[c], candPos);
        if (TMP_POS.x * TMP_POS.x + TMP_POS.z * TMP_POS.z < 9.0) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) this.scratchClusters.push(candPos);
    }
    return this.scratchClusters;
  }

  private findRandomTargetsInRange(
    origin: THREE.Vector3,
    list: readonly EnemyInstance[],
    count: number,
    maxRange: number,
  ): EnemyInstance[] {
    const maxSq = maxRange * maxRange;
    this.scratchPoolEnemies.length = 0;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e.alive) continue;
      const dx = e.pos.x - origin.x;
      const dz = e.pos.z - origin.z;
      if (dx * dx + dz * dz <= maxSq) this.scratchPoolEnemies.push(e);
    }
    this.scratchTargets.length = 0;
    if (this.scratchPoolEnemies.length === 0) return this.scratchTargets;

    const n = Math.min(count, this.scratchPoolEnemies.length);
    for (let i = 0; i < n; i++) {
      const swapIdx = rngInt(i, this.scratchPoolEnemies.length - 1);
      const tmp = this.scratchPoolEnemies[i];
      this.scratchPoolEnemies[i] = this.scratchPoolEnemies[swapIdx];
      this.scratchPoolEnemies[swapIdx] = tmp;
      this.scratchTargets.push(this.scratchPoolEnemies[i]);
    }
    return this.scratchTargets;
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
    for (let i = 0; i < this.pendingSwordPool.length; i++) this.pendingSwordPool[i].active = false;
    for (let i = 0; i < this.pendingLightningPool.length; i++) this.pendingLightningPool[i].active = false;
    for (let i = 0; i < this.skywardWavePool.length; i++) this.skywardWavePool[i].active = false;
    for (let i = 0; i < this.boomerangPool.length; i++) this.boomerangPool[i].active = false;
    for (let i = 0; i < this.bombPool.length; i++) this.bombPool[i].active = false;
    for (let i = 0; i < this.delayedExplosionPool.length; i++) this.delayedExplosionPool[i].active = false;
    for (let i = 0; i < this.whirlwindPool.length; i++) this.whirlwindPool[i].active = false;
    this.orbiterCount = 0;
  }

  public dispose(): void {
    this.clearProjectiles();
    this.vfx.dispose();
  }
}
