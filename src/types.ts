import type * as THREE from 'three';

export type GamePhase =
  | 'title'
  | 'playing'
  | 'levelup'
  | 'chest'
  | 'paused'
  | 'gameover'
  | 'victory'
  | 'showcase';

export type BiomePhase = 'morning' | 'noon' | 'dusk' | 'bloodmoon';

export type HeroAnimState =
  | 'idle'
  | 'run'
  | 'sprint'
  | 'dash'
  | 'slash1'
  | 'slash2'
  | 'spinAttack'
  | 'bowShot'
  | 'hurt'
  | 'death'
  | 'levelUp';

export const HERO_ANIM_STATES: readonly HeroAnimState[] = [
  'idle',
  'run',
  'sprint',
  'dash',
  'slash1',
  'slash2',
  'spinAttack',
  'bowShot',
  'hurt',
  'death',
  'levelUp',
] as const;

export type WeaponId =
  | 'broadsword'
  | 'boomerang'
  | 'bomb'
  | 'orbiter'
  | 'lightning'
  | 'whirlwind';

export type RelicId =
  | 'heartyElixir'
  | 'hylianBoots'
  | 'staminaVessel'
  | 'barbarianBand'
  | 'magnetRune'
  | 'ancientCore';

export type EnemyKind =
  | 'chuchuBlue'
  | 'chuchuFire'
  | 'chuchuElectric'
  | 'boko'
  | 'keese'
  | 'stalknight'
  | 'wizzrobe'
  | 'hinox'
  | 'guardian';

export type SfxEvent =
  | 'swordSlash'
  | 'spinAttack'
  | 'bowShot'
  | 'boomerang'
  | 'bombThrow'
  | 'bombExplode'
  | 'orbiterHit'
  | 'lightning'
  | 'whirlwind'
  | 'enemyHit'
  | 'critHit'
  | 'chuchuPop'
  | 'enemyDeath'
  | 'heroHurt'
  | 'dash'
  | 'footstep'
  | 'xpPickup'
  | 'rupeePickup'
  | 'heal'
  | 'levelUp'
  | 'chestOpen'
  | 'evolution'
  | 'bossSpawn'
  | 'bloodMoon'
  | 'potBreak'
  | 'uiClick'
  | 'uiHover'
  | 'gameover'
  | 'victory';

export interface PlayerState {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  facingAngle: number;
  hp: number;
  maxHp: number;
  xp: number;
  xpToNext: number;
  level: number;
  stamina: number;
  maxStamina: number;
  isDashing: boolean;
  dashCooldown: number;
  invulnTimer: number;
  moveSpeed: number;
  might: number;
  cooldownMult: number;
  areaMult: number;
  pickupRadius: number;
  bonusProjectiles: number;
  kills: number;
  rupees: number;
}

export interface EnemyInstance {
  id: number;
  kind: EnemyKind;
  isBoss: boolean;
  isElite: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  radius: number;
  hp: number;
  maxHp: number;
  speed: number;
  damage: number;
  xpValue: number;
  knockback: THREE.Vector3;
  hitFlash: number;
  alive: boolean;
  mesh: THREE.Object3D;
}

export interface UpgradeChoice {
  id: string;
  kind: 'weapon' | 'relic' | 'evolution';
  weaponId?: WeaponId;
  relicId?: RelicId;
  name: string;
  subtitle: string;
  description: string;
  nextLevel: number;
  maxLevel: number;
  isNew: boolean;
  isEvolution?: boolean;
  accentColor: string;
}

export interface DamageNumberEvent {
  worldPos: THREE.Vector3;
  amount: number;
  isCrit: boolean;
  isHeal?: boolean;
  color?: string;
}

export interface WeaponSlotState {
  id: WeaponId;
  name: string;
  level: number;
  maxLevel: number;
  evolved: boolean;
  evolvedName?: string;
  cooldownRatio: number;
  accentColor: string;
}

export interface RelicSlotState {
  id: RelicId;
  name: string;
  level: number;
  maxLevel: number;
  accentColor: string;
}

export interface WeaponDamageStat {
  id: WeaponId;
  name: string;
  evolved: boolean;
  totalDamage: number;
  dps: number;
  accentColor: string;
}

export interface WorldObstacle {
  x: number;
  z: number;
  radius: number;
}

export interface HudSnapshot {
  phase: GamePhase;
  biome: BiomePhase;
  timeSec: number;
  player: {
    hp: number;
    maxHp: number;
    xp: number;
    xpToNext: number;
    level: number;
    stamina: number;
    maxStamina: number;
    isDashing: boolean;
    kills: number;
    rupees: number;
    might: number;
    moveSpeed: number;
    cooldownMult: number;
    areaMult: number;
    pickupRadius: number;
  };
  weapons: WeaponSlotState[];
  relics: RelicSlotState[];
  activeBoss: { name: string; subtitle?: string; hp: number; maxHp: number } | null;
  waveBanner: { title: string; subtitle?: string; accent?: string } | null;
  heroScreenPos: { x: number; y: number; visible: boolean };
  weaponDamageStats: WeaponDamageStat[];
  muted: boolean;
  mouseFollow: boolean;
  lowQuality?: boolean;
  bloodMoonActive: boolean;
  showcaseState?: HeroAnimState;
  showcaseAutoCycle?: boolean;
  showcaseAngleDeg?: number;
}

export interface WeaponMeta {
  id: WeaponId;
  name: string;
  evolvedName: string;
  evolutionRelic: RelicId;
  maxLevel: number;
  accentColor: string;
  description: string;
  evolvedDescription: string;
}

export interface RelicMeta {
  id: RelicId;
  name: string;
  maxLevel: number;
  accentColor: string;
  description: string;
  synergyWeapon: WeaponId;
}

export const WEAPON_META: Record<WeaponId, WeaponMeta> = {
  broadsword: {
    id: 'broadsword',
    name: "Traveler's Broadsword",
    evolvedName: 'Skyward Master Blade',
    evolutionRelic: 'barbarianBand',
    maxLevel: 8,
    accentColor: '#3ec8ff',
    description: 'Sweeping directional crescent blade arcs with periodic spin cleaves.',
    evolvedDescription: 'Piercing golden-cyan skyward crescent waves that cleave entire hordes.',
  },
  boomerang: {
    id: 'boomerang',
    name: 'Ancient Boomerang',
    evolvedName: 'Gale Tempest Chakram',
    evolutionRelic: 'hylianBoots',
    maxLevel: 8,
    accentColor: '#4be39b',
    description: 'Throws spinning Sheikah boomerangs that curve out and whip back.',
    evolvedDescription: 'Twin-spiral plasma chakrams carving emerald vortex paths.',
  },
  bomb: {
    id: 'bomb',
    name: 'Sheikah Remote Bombs',
    evolvedName: 'Ancient Core Barrage',
    evolutionRelic: 'ancientCore',
    maxLevel: 8,
    accentColor: '#29b6f6',
    description: 'Lobs glowing cyan rune spheres onto clusters for heavy blast rings.',
    evolvedDescription: 'Chained cluster ancient plasma novas with massive knockback.',
  },
  orbiter: {
    id: 'orbiter',
    name: 'Spirit Orbiters',
    evolvedName: 'Aegis of the Four Champions',
    evolutionRelic: 'staminaVessel',
    maxLevel: 8,
    accentColor: '#ffca42',
    description: 'Orbiting luminous Sheikah rune shields that slice and push back foes.',
    evolvedDescription: 'Permanent blazing golden champion halos slicing everything nearby.',
  },
  lightning: {
    id: 'lightning',
    name: 'Thunderhelm Conduit',
    evolvedName: "Urbosa's Fury",
    evolutionRelic: 'magnetRune',
    maxLevel: 8,
    accentColor: '#ffe04b',
    description: 'Calls jagged golden-cyan lightning bolts with ground scorch rings.',
    evolvedDescription: 'Relentless emerald-gold tempest chains arcing across the field.',
  },
  whirlwind: {
    id: 'whirlwind',
    name: 'Korok Leaf Whirlwind',
    evolvedName: "Revali's Hurricane",
    evolutionRelic: 'heartyElixir',
    maxLevel: 8,
    accentColor: '#7cf7e4',
    description: 'Conjures roaming emerald leaf tornadoes that shred and toss foes.',
    evolvedDescription: 'Giant twin emerald cyclones sweeping across the battlefield.',
  },
};

export const RELIC_META: Record<RelicId, RelicMeta> = {
  heartyElixir: {
    id: 'heartyElixir',
    name: 'Hearty Elixir',
    maxLevel: 5,
    accentColor: '#ff5c7c',
    description: '+25 Max HP and restores 25 HP per rank. Evolves Korok Leaf Whirlwind.',
    synergyWeapon: 'whirlwind',
  },
  hylianBoots: {
    id: 'hylianBoots',
    name: 'Hylian Boots',
    maxLevel: 5,
    accentColor: '#56e39f',
    description: '+10% Move Speed and crisper dash recovery. Evolves Ancient Boomerang.',
    synergyWeapon: 'boomerang',
  },
  staminaVessel: {
    id: 'staminaVessel',
    name: 'Stamina Vessel',
    maxLevel: 5,
    accentColor: '#a8f04e',
    description: '-10% Weapon Cooldowns and faster stamina regen. Evolves Spirit Orbiters.',
    synergyWeapon: 'orbiter',
  },
  barbarianBand: {
    id: 'barbarianBand',
    name: 'Barbarian Armband',
    maxLevel: 5,
    accentColor: '#ff7b47',
    description: '+18% Weapon Might per rank. Evolves Traveler\'s Broadsword.',
    synergyWeapon: 'broadsword',
  },
  magnetRune: {
    id: 'magnetRune',
    name: 'Magnesis Rune',
    maxLevel: 5,
    accentColor: '#58d4ff',
    description: '+35% Pickup Radius and +10% Area. Evolves Thunderhelm Conduit.',
    synergyWeapon: 'lightning',
  },
  ancientCore: {
    id: 'ancientCore',
    name: 'Ancient Core',
    maxLevel: 5,
    accentColor: '#66d9ff',
    description: '+18% Attack Area & bonus projectiles. Evolves Sheikah Remote Bombs.',
    synergyWeapon: 'bomb',
  },
};

export type MetaUpgradeId =
  | 'heartVessel'
  | 'championsMight'
  | 'hasteElixir'
  | 'sheikahHaste'
  | 'korokMagnet'
  | 'rupeeGreed'
  | 'staminaVessel';

export interface MetaUpgradeDef {
  id: MetaUpgradeId;
  name: string;
  description: string;
  maxRank: number;
  baseCost: number;
  costStep: number;
  accentColor: string;
  effectLabel: (rank: number) => string;
}

export interface MetaSaveData {
  version: number;
  rupees: number;
  upgrades: Record<MetaUpgradeId, number>;
  unlockedWeapons: WeaponId[];
  unlockedEvolutions: WeaponId[];
  discoveredEnemies: EnemyKind[];
  enemyKills: Partial<Record<EnemyKind, number>>;
  stats: {
    totalRuns: number;
    victories: number;
    bestTimeSec: number;
    totalKills: number;
    totalRupeesEarned: number;
  };
}

export interface RunSummaryData {
  victory: boolean;
  timeSec: number;
  kills: number;
  level: number;
  rupeesEarned: number;
  totalBankedRupees: number;
  biome: BiomePhase;
  weaponDamageStats: WeaponDamageStat[];
}

export interface CodexEntryMeta {
  kind: EnemyKind;
  name: string;
  category: 'minion' | 'elite' | 'boss';
  description: string;
  accentColor: string;
}

export const ENEMY_CODEX_META: Record<EnemyKind, CodexEntryMeta> = {
  chuchuBlue: {
    kind: 'chuchuBlue',
    name: 'Blue Chuchu',
    category: 'minion',
    description: 'Gelatinous meadow slime that bounds in relentless packs toward lone travelers.',
    accentColor: '#3ec8ff',
  },
  chuchuFire: {
    kind: 'chuchuFire',
    name: 'Fire Chuchu',
    category: 'minion',
    description: 'Volatile crimson-orange jelly infused with ember heat that bursts upon defeat.',
    accentColor: '#ff7043',
  },
  chuchuElectric: {
    kind: 'chuchuElectric',
    name: 'Electric Chuchu',
    category: 'minion',
    description: 'Crackling golden slime charged with storm static that surges swiftly across the grass.',
    accentColor: '#ffe04b',
  },
  boko: {
    kind: 'boko',
    name: 'Bokoblin',
    category: 'minion',
    description: 'Fierce goblin raiders of the Great Plateau armed with crude clubs and shields.',
    accentColor: '#ff8a4c',
  },
  keese: {
    kind: 'keese',
    name: 'Keese',
    category: 'minion',
    description: 'Swift nocturnal winged pests that swoop in V-formations from the ridge.',
    accentColor: '#b388ff',
  },
  stalknight: {
    kind: 'stalknight',
    name: 'Stal-Knight',
    category: 'elite',
    description: 'Cursed skeletal warrior risen from ancient ruins, relentless under dusk and Blood Moon.',
    accentColor: '#d9d2ff',
  },
  wizzrobe: {
    kind: 'wizzrobe',
    name: 'Wizzrobe',
    category: 'elite',
    description: 'Levitation-bound arcane caster that hovers above the fray and fires elemental orbs.',
    accentColor: '#ffab5e',
  },
  hinox: {
    kind: 'hinox',
    name: 'Hinox',
    category: 'boss',
    description: 'Colossal one-eyed tyrant of the Great Plateau that crushes foes with earth-shaking slams and lunges.',
    accentColor: '#ff5c7c',
  },
  guardian: {
    kind: 'guardian',
    name: 'Ancient Stalker Guardian',
    category: 'boss',
    description: 'Six-legged Sheikah war relic corrupted by Calamity, armed with a lock-on laser and plasma shockwave.',
    accentColor: '#38e8ff',
  },
};

export interface EnemyHitResult {
  enemy: EnemyInstance;
  actualDamage: number;
  killed: boolean;
  isCrit: boolean;
  hitPos: THREE.Vector3;
}

export interface EnemyUpdateCallbacks {
  onPlayerHit: (damage: number, sourcePos: THREE.Vector3, sourceKind: EnemyKind) => void;
  onEnemyDeath: (enemy: EnemyInstance) => void;
  onDamageNumber?: (evt: DamageNumberEvent) => void;
  onCameraShake?: (intensity: number) => void;
}

export interface WeaponUpdateCallbacks {
  onDamageNumber: (evt: DamageNumberEvent) => void;
  onHeroAction: (action: HeroAnimState, duration?: number) => void;
  onWeaponSfx: (sfx: SfxEvent) => void;
  onCameraShake: (intensity: number) => void;
  onHitStop?: (duration: number) => void;
  onEnemyKilled: (enemy: EnemyInstance) => void;
  onPropAreaHit?: (center: THREE.Vector3, radius: number) => void;
}

export interface UICallbacks {
  onStartGame: () => void;
  onOpenShowcase: () => void;
  onExitShowcase: () => void;
  onSelectUpgrade: (choice: UpgradeChoice) => void;
  onCloseChest: () => void;
  onResume: () => void;
  onRestart: () => void;
  onReturnTitle: () => void;
  onToggleMute: () => void;
  onToggleMouseFollow: () => void;
  onToggleLowQuality?: () => void;
  onShowcaseSetState?: (state: HeroAnimState) => void;
  onShowcaseSetAngle?: (deg: number) => void;
  onShowcaseToggleCycle?: () => void;
  onOpenShrine?: () => void;
  onCloseShrine?: () => void;
  onPurchaseMetaUpgrade?: (id: MetaUpgradeId) => void;
  onRefundMetaUpgrades?: () => void;
  onOpenCodex?: () => void;
  onCloseCodex?: () => void;
  onTouchMove?: (x: number, z: number) => void;
  onTouchDash?: () => void;
}

export interface IHeroController {
  readonly root: THREE.Group;
  setTransform(pos: THREE.Vector3, facingAngle: number): void;
  setMovement(speedNormalized: number, turnRate: number, isSprinting: boolean): void;
  triggerAction(state: HeroAnimState, duration?: number): void;
  forceState(state: HeroAnimState | null): void;
  getCurrentState(): HeroAnimState;
  setHurtFlash(intensity: number): void;
  setBloodMoonIntensity?(intensity: number): void;
  setLighting?(
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    ambientColor: THREE.Color,
    rimColor?: THREE.Color,
  ): void;
  setFlashLights?(positions: readonly THREE.Vector4[], colors: readonly THREE.Vector4[]): void;
  setWeaponVisual(weaponId: WeaponId, evolved: boolean): void;
  getHandWorldPosition(target: THREE.Vector3): THREE.Vector3;
  setFootstepCallback?(cb: (worldPos: THREE.Vector3) => void): void;
  setGroundHeightProvider?(fn: (x: number, z: number) => number): void;
  triggerDirectionalHurt?(localDirX: number, localDirZ: number, duration?: number): void;
  setHitStopActive?(active: boolean): void;
  getDebugAnimState?(): {
    activeState: HeroAnimState;
    leftFootLocked: boolean;
    rightFootLocked: boolean;
    leftFootWorldY: number;
    rightFootWorldY: number;
    stridePhase: number;
    actionTime: number;
    actionDuration: number;
    isContactHold: boolean;
  };
  update(dt: number, elapsed: number, windDir?: THREE.Vector2): void;
  dispose(): void;
}

export interface WorldLightingSnapshot {
  readonly sunDir: THREE.Vector3;
  readonly sunColor: THREE.Color;
  readonly ambientColor: THREE.Color;
  readonly rimColor: THREE.Color;
}

export interface IWorldManager {
  getGroundHeight(x: number, z: number): number;
  getObstacles(): readonly WorldObstacle[];
  getBiomePhase(): BiomePhase;
  setBiomePhase(phase: BiomePhase, instant?: boolean): void;
  setBloodMoonIntensity(intensity: number): void;
  setLowQuality?(enabled: boolean): void;
  setPixelRatio?(dpr: number): void;
  reset?(): void;
  getWindDirection(): THREE.Vector2;
  getSunDirection(): THREE.Vector3;
  getLightingSnapshot?(): WorldLightingSnapshot;
  setFlashLights?(positions: readonly THREE.Vector4[], colors: readonly THREE.Vector4[]): void;
  setShowcaseLighting(enabled: boolean): void;
  spawnFootstepDust?(pos: THREE.Vector3): void;
  spawnHitSparks?(pos: THREE.Vector3, color?: number): void;
  spawnDeathPoof?(pos: THREE.Vector3, color?: number): void;
  spawnLevelUpBurst?(pos: THREE.Vector3): void;
  getDepthExcludedGroups?(): THREE.Object3D[];
  update(dt: number, elapsed: number, focusPos: THREE.Vector3): void;
  dispose(): void;
}

export interface IEnemyManager {
  spawnEnemy(
    kind: EnemyKind,
    pos: THREE.Vector3,
    options?: {
      isElite?: boolean;
      isBoss?: boolean;
      hpMult?: number;
      speedMult?: number;
      damageMult?: number;
    },
  ): EnemyInstance;
  getEnemies(): readonly EnemyInstance[];
  getActiveCount(): number;
  getActiveBoss(): EnemyInstance | null;
  damageEnemy(
    enemy: EnemyInstance,
    amount: number,
    knockbackDir?: THREE.Vector3,
    knockbackForce?: number,
    isCrit?: boolean,
  ): EnemyHitResult;
  damageArea(
    center: THREE.Vector3,
    radius: number,
    amount: number,
    knockbackForce?: number,
    isCrit?: boolean,
  ): EnemyHitResult[];
  clearAll(): void;
  setBloodMoonIntensity?(intensity: number): void;
  setLighting?(
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    ambientColor: THREE.Color,
  ): void;
  getVfxGroup?(): THREE.Group;
  update(
    dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    playerRadius: number,
    callbacks: EnemyUpdateCallbacks,
  ): void;
  dispose(): void;
}

export interface IWeaponManager {
  setWeaponLevel(id: WeaponId, level: number, evolved?: boolean): void;
  getWeaponLevel(id: WeaponId): number;
  isEvolved(id: WeaponId): boolean;
  getWeaponStates(): WeaponSlotState[];
  getDamageStats(elapsedSec: number): WeaponDamageStat[];
  triggerDashBurst(player: PlayerState): void;
  getVfxRootGroup?(): THREE.Group;
  reset(): void;
  update(
    dt: number,
    elapsed: number,
    player: PlayerState,
    enemies: IEnemyManager,
    callbacks: WeaponUpdateCallbacks,
  ): void;
  dispose(): void;
}

export interface IAudioManager {
  unlock(): void;
  playSfx(event: SfxEvent, pitchVariance?: number): void;
  playXpChain?(chainStep: number): void;
  setLowHpHeartbeat?(active: boolean, hpRatio?: number): void;
  setPhaseMusic(phase: GamePhase, biome: BiomePhase): void;
  setMusicIntensity?(intensity: number): void;
  setMuted(muted: boolean): void;
  isMuted(): boolean;
  toggleMute(): boolean;
  update(dt: number): void;
  dispose(): void;
}

export interface IUIManager {
  update(snapshot: HudSnapshot, dt: number): void;
  showLevelUp(choices: UpgradeChoice[], level: number): void;
  hideLevelUp(): void;
  showChest(reward: UpgradeChoice, bonusRupees: number): void;
  hideChest(): void;
  showShrine?(save: MetaSaveData, defs: readonly MetaUpgradeDef[]): void;
  hideShrine?(): void;
  showCodex?(save: MetaSaveData): void;
  hideCodex?(): void;
  showRunSummary?(summary: RunSummaryData): void;
  spawnDamageNumber(evt: DamageNumberEvent, screenPos: { x: number; y: number }): void;
  showBanner(title: string, subtitle?: string, accent?: string, duration?: number): void;
  triggerScreenFlash(color: string, opacity?: number, duration?: number): void;
  dispose(): void;
}
