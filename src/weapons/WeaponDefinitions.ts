import type { WeaponId } from '../types';

export interface WeaponLevelSpec {
  cooldown: number;
  damage: number;
  area: number;       // Reach / radius in meters
  count: number;      // Projectiles / strikes / orbs
  speed: number;      // Projectile speed or angular speed
  duration: number;   // Active lifetime in seconds
  knockback: number;
  critChance: number;
  chainCount?: number; // Lightning chain jumps or bomb sub-clusters
}

export interface WeaponConfig {
  id: WeaponId;
  levels: readonly WeaponLevelSpec[]; // index 0 = Lv 1 .. index 7 = Lv 8
  evolved: WeaponLevelSpec;
}

export const WEAPON_CONFIGS: Record<WeaponId, WeaponConfig> = {
  broadsword: {
    id: 'broadsword',
    levels: [
      { cooldown: 1.05, damage: 24, area: 3.7, count: 1, speed: 12, duration: 0.24, knockback: 6.5, critChance: 0.14 },
      { cooldown: 0.98, damage: 30, area: 4.0, count: 1, speed: 12, duration: 0.24, knockback: 7.0, critChance: 0.16 },
      { cooldown: 0.92, damage: 36, area: 4.3, count: 2, speed: 13, duration: 0.26, knockback: 7.5, critChance: 0.18 },
      { cooldown: 0.86, damage: 44, area: 4.6, count: 2, speed: 13, duration: 0.26, knockback: 8.0, critChance: 0.20 },
      { cooldown: 0.80, damage: 52, area: 4.9, count: 2, speed: 14, duration: 0.28, knockback: 8.5, critChance: 0.22 },
      { cooldown: 0.74, damage: 62, area: 5.2, count: 2, speed: 14, duration: 0.28, knockback: 9.0, critChance: 0.25 },
      { cooldown: 0.68, damage: 74, area: 5.5, count: 3, speed: 15, duration: 0.30, knockback: 9.5, critChance: 0.28 },
      { cooldown: 0.62, damage: 88, area: 5.8, count: 3, speed: 16, duration: 0.30, knockback: 10.5, critChance: 0.32 },
    ],
    evolved: {
      cooldown: 0.54,
      damage: 125,
      area: 6.4,
      count: 3,
      speed: 24,
      duration: 0.95,
      knockback: 12.0,
      critChance: 0.38,
    },
  },

  boomerang: {
    id: 'boomerang',
    levels: [
      { cooldown: 1.55, damage: 22, area: 1.05, count: 1, speed: 15.5, duration: 1.9, knockback: 4.5, critChance: 0.15 },
      { cooldown: 1.48, damage: 28, area: 1.12, count: 1, speed: 16.5, duration: 2.0, knockback: 4.8, critChance: 0.17 },
      { cooldown: 1.40, damage: 34, area: 1.18, count: 2, speed: 17.0, duration: 2.0, knockback: 5.2, critChance: 0.19 },
      { cooldown: 1.32, damage: 41, area: 1.25, count: 2, speed: 18.0, duration: 2.1, knockback: 5.6, critChance: 0.21 },
      { cooldown: 1.24, damage: 49, area: 1.32, count: 3, speed: 18.5, duration: 2.1, knockback: 6.0, critChance: 0.24 },
      { cooldown: 1.16, damage: 58, area: 1.40, count: 3, speed: 19.5, duration: 2.2, knockback: 6.4, critChance: 0.26 },
      { cooldown: 1.08, damage: 68, area: 1.48, count: 4, speed: 20.5, duration: 2.2, knockback: 6.8, critChance: 0.28 },
      { cooldown: 1.00, damage: 80, area: 1.56, count: 4, speed: 21.5, duration: 2.3, knockback: 7.4, critChance: 0.32 },
    ],
    evolved: {
      cooldown: 0.85,
      damage: 118,
      area: 2.15,
      count: 4,
      speed: 24.0,
      duration: 2.6,
      knockback: 9.0,
      critChance: 0.36,
    },
  },

  bomb: {
    id: 'bomb',
    levels: [
      { cooldown: 2.35, damage: 42, area: 3.4, count: 1, speed: 11.0, duration: 0.72, knockback: 11.5, critChance: 0.12, chainCount: 0 },
      { cooldown: 2.20, damage: 52, area: 3.7, count: 1, speed: 11.5, duration: 0.70, knockback: 12.2, critChance: 0.14, chainCount: 0 },
      { cooldown: 2.05, damage: 64, area: 4.0, count: 2, speed: 12.0, duration: 0.68, knockback: 13.0, critChance: 0.16, chainCount: 0 },
      { cooldown: 1.92, damage: 76, area: 4.3, count: 2, speed: 12.5, duration: 0.66, knockback: 13.6, critChance: 0.18, chainCount: 0 },
      { cooldown: 1.80, damage: 90, area: 4.6, count: 2, speed: 13.0, duration: 0.64, knockback: 14.2, critChance: 0.20, chainCount: 0 },
      { cooldown: 1.68, damage: 106, area: 4.9, count: 3, speed: 13.5, duration: 0.62, knockback: 15.0, critChance: 0.22, chainCount: 0 },
      { cooldown: 1.55, damage: 124, area: 5.2, count: 3, speed: 14.0, duration: 0.60, knockback: 15.8, critChance: 0.25, chainCount: 0 },
      { cooldown: 1.42, damage: 145, area: 5.6, count: 4, speed: 14.5, duration: 0.58, knockback: 16.5, critChance: 0.28, chainCount: 0 },
    ],
    evolved: {
      cooldown: 1.25,
      damage: 195,
      area: 6.4,
      count: 3,
      speed: 15.5,
      duration: 0.55,
      knockback: 19.0,
      critChance: 0.34,
      chainCount: 3, // 3 chained secondary plasma clusters!
    },
  },

  orbiter: {
    id: 'orbiter',
    levels: [
      { cooldown: 4.4, damage: 18, area: 2.85, count: 2, speed: 2.9, duration: 3.1, knockback: 5.5, critChance: 0.12 },
      { cooldown: 4.2, damage: 23, area: 3.0, count: 2, speed: 3.2, duration: 3.3, knockback: 5.8, critChance: 0.14 },
      { cooldown: 4.0, damage: 28, area: 3.15, count: 3, speed: 3.5, duration: 3.5, knockback: 6.2, critChance: 0.16 },
      { cooldown: 3.8, damage: 34, area: 3.3, count: 3, speed: 3.8, duration: 3.7, knockback: 6.6, critChance: 0.18 },
      { cooldown: 3.6, damage: 41, area: 3.45, count: 4, speed: 4.1, duration: 3.9, knockback: 7.0, critChance: 0.20 },
      { cooldown: 3.4, damage: 49, area: 3.6, count: 4, speed: 4.4, duration: 4.1, knockback: 7.5, critChance: 0.22 },
      { cooldown: 3.2, damage: 58, area: 3.75, count: 5, speed: 4.7, duration: 4.3, knockback: 8.0, critChance: 0.24 },
      { cooldown: 3.0, damage: 68, area: 3.9, count: 6, speed: 5.1, duration: 4.5, knockback: 8.5, critChance: 0.28 },
    ],
    evolved: {
      cooldown: 0.1, // Permanent blazing spin!
      damage: 94,
      area: 4.35,
      count: 6,
      speed: 7.2,
      duration: 999,
      knockback: 10.5,
      critChance: 0.34,
    },
  },

  lightning: {
    id: 'lightning',
    levels: [
      { cooldown: 2.1, damage: 38, area: 2.3, count: 1, speed: 1, duration: 0.34, knockback: 5.0, critChance: 0.20, chainCount: 1 },
      { cooldown: 1.98, damage: 48, area: 2.5, count: 2, speed: 1, duration: 0.34, knockback: 5.4, critChance: 0.22, chainCount: 1 },
      { cooldown: 1.85, damage: 58, area: 2.7, count: 2, speed: 1, duration: 0.36, knockback: 5.8, critChance: 0.24, chainCount: 2 },
      { cooldown: 1.72, damage: 70, area: 2.9, count: 3, speed: 1, duration: 0.36, knockback: 6.2, critChance: 0.26, chainCount: 2 },
      { cooldown: 1.60, damage: 84, area: 3.1, count: 3, speed: 1, duration: 0.38, knockback: 6.6, critChance: 0.28, chainCount: 2 },
      { cooldown: 1.48, damage: 98, area: 3.3, count: 4, speed: 1, duration: 0.38, knockback: 7.0, critChance: 0.30, chainCount: 3 },
      { cooldown: 1.36, damage: 116, area: 3.5, count: 4, speed: 1, duration: 0.40, knockback: 7.5, critChance: 0.33, chainCount: 3 },
      { cooldown: 1.24, damage: 136, area: 3.8, count: 5, speed: 1, duration: 0.40, knockback: 8.0, critChance: 0.36, chainCount: 3 },
    ],
    evolved: {
      cooldown: 0.96,
      damage: 190,
      area: 4.8,
      count: 6,
      speed: 1,
      duration: 0.46,
      knockback: 10.0,
      critChance: 0.44,
      chainCount: 5,
    },
  },

  whirlwind: {
    id: 'whirlwind',
    levels: [
      { cooldown: 2.8, damage: 16, area: 1.8, count: 1, speed: 5.8, duration: 3.6, knockback: 5.0, critChance: 0.12 },
      { cooldown: 2.65, damage: 21, area: 1.95, count: 1, speed: 6.1, duration: 3.9, knockback: 5.4, critChance: 0.14 },
      { cooldown: 2.5, damage: 26, area: 2.1, count: 2, speed: 6.4, duration: 4.1, knockback: 5.8, critChance: 0.16 },
      { cooldown: 2.35, damage: 32, area: 2.25, count: 2, speed: 6.7, duration: 4.3, knockback: 6.2, critChance: 0.18 },
      { cooldown: 2.2, damage: 39, area: 2.4, count: 2, speed: 7.0, duration: 4.6, knockback: 6.6, critChance: 0.20 },
      { cooldown: 2.05, damage: 47, area: 2.55, count: 3, speed: 7.3, duration: 4.8, knockback: 7.0, critChance: 0.22 },
      { cooldown: 1.9, damage: 56, area: 2.7, count: 3, speed: 7.6, duration: 5.0, knockback: 7.4, critChance: 0.25 },
      { cooldown: 1.75, damage: 66, area: 2.9, count: 4, speed: 8.0, duration: 5.3, knockback: 8.0, critChance: 0.28 },
    ],
    evolved: {
      cooldown: 1.55,
      damage: 98,
      area: 4.0,
      count: 2, // Giant twin emerald cyclones!
      speed: 8.6,
      duration: 6.4,
      knockback: 11.5,
      critChance: 0.34,
    },
  },
};

export function getWeaponSpec(id: WeaponId, level: number, evolved: boolean): WeaponLevelSpec {
  const cfg = WEAPON_CONFIGS[id];
  if (evolved) return cfg.evolved;
  const idx = Math.max(0, Math.min(cfg.levels.length - 1, level - 1));
  return cfg.levels[idx];
}
