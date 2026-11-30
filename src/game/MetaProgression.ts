import {
  ENEMY_CODEX_META,
  WEAPON_META,
  type EnemyKind,
  type MetaSaveData,
  type MetaUpgradeDef,
  type MetaUpgradeId,
  type PlayerState,
  type WeaponId,
} from '../types';

export const META_STORAGE_KEY = 'hyrule_survivors_meta_v1';

const SAVE_VERSION = 1;
const DIRTY_FLUSH_INTERVAL_MS = 4000;

export const META_UPGRADE_DEFS: readonly MetaUpgradeDef[] = [
  {
    id: 'heartVessel',
    name: 'Heart Vessel',
    description: 'Spirit Orb vitality from the Goddess Statue. Permanently increases starting Max HP.',
    maxRank: 5,
    baseCost: 45,
    costStep: 40,
    accentColor: '#ff5c7c',
    effectLabel: (rank: number) => `+${rank * 20} Max HP`,
  },
  {
    id: 'championsMight',
    name: "Champion's Might",
    description: 'Ancient combat blessing etched into the Sheikah Slate. Permanently boosts all weapon damage.',
    maxRank: 5,
    baseCost: 60,
    costStep: 55,
    accentColor: '#ff8a4c',
    effectLabel: (rank: number) => `+${rank * 10}% Might`,
  },
  {
    id: 'hasteElixir',
    name: 'Haste Elixir',
    description: 'Fleet-footed blessing of the wild winds. Permanently increases movement speed.',
    maxRank: 5,
    baseCost: 50,
    costStep: 45,
    accentColor: '#56e39f',
    effectLabel: (rank: number) => `+${rank * 6}% Move Speed`,
  },
  {
    id: 'sheikahHaste',
    name: 'Sheikah Haste',
    description: 'Accelerates ancient rune recharge circuits. Permanently reduces all weapon cooldowns.',
    maxRank: 5,
    baseCost: 70,
    costStep: 60,
    accentColor: '#38e8ff',
    effectLabel: (rank: number) => (rank > 0 ? `-${rank * 5}% Cooldown` : '0% Cooldown'),
  },
  {
    id: 'korokMagnet',
    name: 'Korok Magnet',
    description: 'Attunes the Magnesis rune to distant spirit gems and rupees. Widens pickup radius.',
    maxRank: 5,
    baseCost: 40,
    costStep: 35,
    accentColor: '#66d9ff',
    effectLabel: (rank: number) => `+${rank * 18}% Pickup Radius`,
  },
  {
    id: 'rupeeGreed',
    name: 'Rupee Greed',
    description: 'Fortune of the Hyrulean merchants. Multiplies Rupees collected during every run.',
    maxRank: 5,
    baseCost: 55,
    costStep: 50,
    accentColor: '#ffca42',
    effectLabel: (rank: number) => `+${rank * 20}% Rupees`,
  },
  {
    id: 'staminaVessel',
    name: 'Stamina Vessel',
    description: 'Endurance forged in ancient shrines. Expands your Stamina Wheel for extra dashes.',
    maxRank: 5,
    baseCost: 50,
    costStep: 45,
    accentColor: '#a8f04e',
    effectLabel: (rank: number) => `+${rank * 15} Max Stamina`,
  },
] as const;

const UPGRADE_DEF_MAP: Record<MetaUpgradeId, MetaUpgradeDef> = {
  heartVessel: META_UPGRADE_DEFS[0],
  championsMight: META_UPGRADE_DEFS[1],
  hasteElixir: META_UPGRADE_DEFS[2],
  sheikahHaste: META_UPGRADE_DEFS[3],
  korokMagnet: META_UPGRADE_DEFS[4],
  rupeeGreed: META_UPGRADE_DEFS[5],
  staminaVessel: META_UPGRADE_DEFS[6],
};

const VALID_WEAPON_IDS = new Set<string>(Object.keys(WEAPON_META));
const VALID_ENEMY_KINDS = new Set<string>(Object.keys(ENEMY_CODEX_META));

function isValidWeaponId(value: unknown): value is WeaponId {
  return typeof value === 'string' && VALID_WEAPON_IDS.has(value);
}

function isValidEnemyKind(value: unknown): value is EnemyKind {
  return typeof value === 'string' && VALID_ENEMY_KINDS.has(value);
}

function sanitizeNonNegInt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

function sanitizeNonNegNumber(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return value;
}

function createDefaultSaveData(): MetaSaveData {
  return {
    version: SAVE_VERSION,
    rupees: 0,
    upgrades: {
      heartVessel: 0,
      championsMight: 0,
      hasteElixir: 0,
      sheikahHaste: 0,
      korokMagnet: 0,
      rupeeGreed: 0,
      staminaVessel: 0,
    },
    unlockedWeapons: ['broadsword'],
    unlockedEvolutions: [],
    discoveredEnemies: [],
    enemyKills: {},
    stats: {
      totalRuns: 0,
      victories: 0,
      bestTimeSec: 0,
      totalKills: 0,
      totalRupeesEarned: 0,
    },
  };
}

function cloneSaveData(save: MetaSaveData): MetaSaveData {
  return {
    version: save.version,
    rupees: save.rupees,
    upgrades: { ...save.upgrades },
    unlockedWeapons: [...save.unlockedWeapons],
    unlockedEvolutions: [...save.unlockedEvolutions],
    discoveredEnemies: [...save.discoveredEnemies],
    enemyKills: { ...save.enemyKills },
    stats: { ...save.stats },
  };
}

function validateAndNormalizeSave(raw: unknown): MetaSaveData {
  const base = createDefaultSaveData();
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return base;
  }

  const obj = raw as Record<string, unknown>;
  base.rupees = sanitizeNonNegInt(obj.rupees);

  if (typeof obj.upgrades === 'object' && obj.upgrades !== null && !Array.isArray(obj.upgrades)) {
    const rawUpgrades = obj.upgrades as Record<string, unknown>;
    for (const def of META_UPGRADE_DEFS) {
      const rank = sanitizeNonNegInt(rawUpgrades[def.id]);
      base.upgrades[def.id] = Math.min(def.maxRank, rank);
    }
  }

  const weaponSet = new Set<WeaponId>(['broadsword']);
  if (Array.isArray(obj.unlockedWeapons)) {
    for (const item of obj.unlockedWeapons) {
      if (isValidWeaponId(item)) {
        weaponSet.add(item);
      }
    }
  }

  const evoSet = new Set<WeaponId>();
  if (Array.isArray(obj.unlockedEvolutions)) {
    for (const item of obj.unlockedEvolutions) {
      if (isValidWeaponId(item)) {
        evoSet.add(item);
        weaponSet.add(item);
      }
    }
  }

  base.unlockedWeapons = Array.from(weaponSet);
  base.unlockedEvolutions = Array.from(evoSet);

  const enemySet = new Set<EnemyKind>();
  if (Array.isArray(obj.discoveredEnemies)) {
    for (const item of obj.discoveredEnemies) {
      if (isValidEnemyKind(item)) {
        enemySet.add(item);
      }
    }
  }

  const enemyKills: Partial<Record<EnemyKind, number>> = {};
  if (typeof obj.enemyKills === 'object' && obj.enemyKills !== null && !Array.isArray(obj.enemyKills)) {
    const rawKills = obj.enemyKills as Record<string, unknown>;
    for (const [key, val] of Object.entries(rawKills)) {
      if (isValidEnemyKind(key)) {
        const count = sanitizeNonNegInt(val);
        if (count > 0) {
          enemyKills[key] = count;
          enemySet.add(key);
        }
      }
    }
  }

  base.discoveredEnemies = Array.from(enemySet);
  base.enemyKills = enemyKills;

  if (typeof obj.stats === 'object' && obj.stats !== null && !Array.isArray(obj.stats)) {
    const rawStats = obj.stats as Record<string, unknown>;
    base.stats.totalRuns = sanitizeNonNegInt(rawStats.totalRuns);
    base.stats.victories = sanitizeNonNegInt(rawStats.victories);
    base.stats.bestTimeSec = sanitizeNonNegNumber(rawStats.bestTimeSec);
    base.stats.totalKills = sanitizeNonNegInt(rawStats.totalKills);
    base.stats.totalRupeesEarned = sanitizeNonNegInt(rawStats.totalRupeesEarned);
  }

  return base;
}

export class MetaProgression {
  private save: MetaSaveData;
  private readonly unlockedWeaponSet = new Set<WeaponId>();
  private readonly unlockedEvolutionSet = new Set<WeaponId>();
  private readonly discoveredEnemySet = new Set<EnemyKind>();
  private dirty = false;
  private lastPersistMs = 0;

  constructor() {
    this.save = this.loadFromStorage();
    this.syncSetsFromSave();
  }

  public getSave(): MetaSaveData {
    return cloneSaveData(this.save);
  }

  public getUpgradeDefs(): readonly MetaUpgradeDef[] {
    return META_UPGRADE_DEFS;
  }

  public getUpgradeRank(id: MetaUpgradeId): number {
    return this.save.upgrades[id] ?? 0;
  }

  public getUpgradeCost(id: MetaUpgradeId): number {
    const def = UPGRADE_DEF_MAP[id];
    const rank = this.save.upgrades[id] ?? 0;
    if (rank >= def.maxRank) return 0;
    return def.baseCost + rank * def.costStep;
  }

  public canPurchase(id: MetaUpgradeId): boolean {
    const def = UPGRADE_DEF_MAP[id];
    const rank = this.save.upgrades[id] ?? 0;
    if (rank >= def.maxRank) return false;
    const cost = def.baseCost + rank * def.costStep;
    return this.save.rupees >= cost;
  }

  public purchaseUpgrade(id: MetaUpgradeId): boolean {
    if (!this.canPurchase(id)) return false;
    const cost = this.getUpgradeCost(id);
    this.save.rupees -= cost;
    this.save.upgrades[id] += 1;
    this.persistNow();
    return true;
  }

  public refundAll(): void {
    let refunded = 0;
    for (const def of META_UPGRADE_DEFS) {
      const rank = this.save.upgrades[def.id];
      for (let r = 0; r < rank; r++) {
        refunded += def.baseCost + r * def.costStep;
      }
      this.save.upgrades[def.id] = 0;
    }
    if (refunded > 0) {
      this.save.rupees += refunded;
    }
    this.persistNow();
  }

  public grantRupees(amount: number): number {
    const delta = sanitizeNonNegInt(amount);
    if (delta > 0) {
      this.save.rupees += delta;
      this.save.stats.totalRupeesEarned += delta;
      this.persistNow();
    }
    return this.save.rupees;
  }

  public getRupeeMultiplier(): number {
    const rank = this.save.upgrades.rupeeGreed ?? 0;
    return 1 + rank * 0.2;
  }

  public applyToPlayer(player: PlayerState): void {
    const heartRank = this.save.upgrades.heartVessel ?? 0;
    if (heartRank > 0) {
      const bonusHp = heartRank * 20;
      player.maxHp += bonusHp;
      player.hp = Math.min(player.maxHp, player.hp + bonusHp);
    }

    const mightRank = this.save.upgrades.championsMight ?? 0;
    if (mightRank > 0) {
      player.might *= 1 + mightRank * 0.1;
    }

    const hasteRank = this.save.upgrades.hasteElixir ?? 0;
    if (hasteRank > 0) {
      player.moveSpeed *= 1 + hasteRank * 0.06;
    }

    const cdRank = this.save.upgrades.sheikahHaste ?? 0;
    if (cdRank > 0) {
      player.cooldownMult = Math.max(0.35, player.cooldownMult * (1 - cdRank * 0.05));
    }

    const magnetRank = this.save.upgrades.korokMagnet ?? 0;
    if (magnetRank > 0) {
      player.pickupRadius *= 1 + magnetRank * 0.18;
    }

    const staminaRank = this.save.upgrades.staminaVessel ?? 0;
    if (staminaRank > 0) {
      const bonusStamina = staminaRank * 15;
      player.maxStamina += bonusStamina;
      player.stamina = Math.min(player.maxStamina, player.stamina + bonusStamina);
    }
  }

  public unlockWeapon(id: WeaponId): void {
    if (this.unlockedWeaponSet.has(id)) return;
    this.unlockedWeaponSet.add(id);
    this.save.unlockedWeapons.push(id);
    this.persistNow();
  }

  public unlockEvolution(id: WeaponId): void {
    let changed = false;
    if (!this.unlockedWeaponSet.has(id)) {
      this.unlockedWeaponSet.add(id);
      this.save.unlockedWeapons.push(id);
      changed = true;
    }
    if (!this.unlockedEvolutionSet.has(id)) {
      this.unlockedEvolutionSet.add(id);
      this.save.unlockedEvolutions.push(id);
      changed = true;
    }
    if (changed) {
      this.persistNow();
    }
  }

  public recordEnemySeen(kind: EnemyKind): void {
    if (this.discoveredEnemySet.has(kind)) return;
    this.discoveredEnemySet.add(kind);
    this.save.discoveredEnemies.push(kind);
    this.markDirtyAndMaybeFlush();
  }

  public recordEnemyKill(kind: EnemyKind): void {
    if (!this.discoveredEnemySet.has(kind)) {
      this.discoveredEnemySet.add(kind);
      this.save.discoveredEnemies.push(kind);
    }
    this.save.enemyKills[kind] = (this.save.enemyKills[kind] ?? 0) + 1;
    this.markDirtyAndMaybeFlush();
  }

  public completeRun(summary: {
    victory: boolean;
    timeSec: number;
    kills: number;
    rupeesEarned: number;
  }): MetaSaveData {
    const rupeesEarned = sanitizeNonNegInt(summary.rupeesEarned);
    const kills = sanitizeNonNegInt(summary.kills);
    const timeSec = sanitizeNonNegNumber(summary.timeSec);

    this.save.rupees += rupeesEarned;
    this.save.stats.totalRuns += 1;
    if (summary.victory) {
      this.save.stats.victories += 1;
    }
    if (timeSec > this.save.stats.bestTimeSec) {
      this.save.stats.bestTimeSec = timeSec;
    }
    this.save.stats.totalKills += kills;
    this.save.stats.totalRupeesEarned += rupeesEarned;

    this.persistNow();
    return this.getSave();
  }

  public flush(): void {
    if (!this.dirty) return;
    this.persistNow();
  }

  public resetSave(): void {
    this.save = createDefaultSaveData();
    this.syncSetsFromSave();
    this.persistNow();
  }

  private syncSetsFromSave(): void {
    this.unlockedWeaponSet.clear();
    for (const id of this.save.unlockedWeapons) {
      this.unlockedWeaponSet.add(id);
    }
    this.unlockedEvolutionSet.clear();
    for (const id of this.save.unlockedEvolutions) {
      this.unlockedEvolutionSet.add(id);
    }
    this.discoveredEnemySet.clear();
    for (const kind of this.save.discoveredEnemies) {
      this.discoveredEnemySet.add(kind);
    }
  }

  private markDirtyAndMaybeFlush(): void {
    this.dirty = true;
    const now = Date.now();
    if (now - this.lastPersistMs >= DIRTY_FLUSH_INTERVAL_MS) {
      this.persistNow();
    }
  }

  private loadFromStorage(): MetaSaveData {
    try {
      if (typeof localStorage === 'undefined') {
        return createDefaultSaveData();
      }
      const raw = localStorage.getItem(META_STORAGE_KEY);
      if (!raw) {
        return createDefaultSaveData();
      }
      const parsed: unknown = JSON.parse(raw);
      return validateAndNormalizeSave(parsed);
    } catch {
      return createDefaultSaveData();
    }
  }

  private persistNow(): void {
    this.dirty = false;
    this.lastPersistMs = Date.now();
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(META_STORAGE_KEY, JSON.stringify(this.save));
    } catch {
      // Ignore storage quota / privacy mode failures safely
    }
  }
}
