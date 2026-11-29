import {
  RELIC_META,
  WEAPON_META,
  type IWeaponManager,
  type PlayerState,
  type RelicId,
  type RelicSlotState,
  type UpgradeChoice,
  type WeaponId,
} from '../types';

const ALL_WEAPONS: WeaponId[] = [
  'broadsword',
  'boomerang',
  'bomb',
  'orbiter',
  'lightning',
  'whirlwind',
];

const ALL_RELICS: RelicId[] = [
  'heartyElixir',
  'hylianBoots',
  'staminaVessel',
  'barbarianBand',
  'magnetRune',
  'ancientCore',
];

const WEAPON_LEVEL_DESCRIPTIONS: Record<WeaponId, string[]> = {
  broadsword: [
    'Sweeping cyan blade arc in your facing direction.',
    '+25% slash damage and wider crescent reach.',
    'Adds a swift backhand combo cleave.',
    '+20% attack speed and crisp critical chance.',
    'Triggers periodic 360° Hero Spin Attack!',
    '+30% slash damage and stronger knockback.',
    'Faster combo cadence with wider shock-arcs.',
    'Mastery rank! Ready to evolve with Barbarian Armband.',
  ],
  boomerang: [
    'Throws a spinning Sheikah boomerang that returns.',
    'Throws +1 extra boomerang per volley.',
    '+25% boomerang damage and wider flight arc.',
    'Faster cooldown and piercing return momentum.',
    'Throws +1 extra boomerang in fanning spread.',
    '+30% damage and wider spinning blade radius.',
    'Blazing throw cadence with rapid multi-hits.',
    'Mastery rank! Ready to evolve with Hylian Boots.',
  ],
  bomb: [
    'Lobs glowing cyan Sheikah bombs onto enemy clusters.',
    '+25% blast radius and heavy knockback.',
    'Lobs +1 additional remote bomb per volley.',
    '+30% detonation damage and faster recharge.',
    'Wider shockwave ring that shatters crowds.',
    'Lobs +1 additional bomb with crisp cluster spread.',
    '+35% explosion power and rapid cooldown.',
    'Mastery rank! Ready to evolve with Ancient Core.',
  ],
  orbiter: [
    'Summons 2 orbiting glowing Sheikah rune shields.',
    'Adds +1 orbiting shield and faster spin.',
    '+25% orbiter damage and wider orbit radius.',
    'Adds +1 orbiting shield with stronger pushback.',
    'Faster rotation speed and longer active duration.',
    'Adds +1 orbiting shield and +30% damage.',
    'Near-continuous luminous protective ring.',
    'Mastery rank! Ready to evolve with Stamina Vessel.',
  ],
  lightning: [
    'Calls down golden-cyan lightning onto nearby foes.',
    'Strikes +1 extra target with ground scorch ring.',
    '+28% bolt damage and wider impact blast.',
    'Strikes +1 extra target with faster storm cadence.',
    'Chains arcs between adjacent enemies.',
    'Strikes +1 extra target and +32% damage.',
    'Relentless skyward thunder volleys.',
    'Mastery rank! Ready to evolve with Magnesis Rune.',
  ],
  whirlwind: [
    'Conjures a roaming emerald leaf tornado.',
    '+25% whirlwind size and stronger pull.',
    'Summons +1 extra roaming whirlwind.',
    '+30% damage and longer vortex lifetime.',
    'Faster casting and swifter tornado sweep.',
    'Summons +1 extra tornado tearing through hordes.',
    '+35% damage with massive emerald gusts.',
    'Mastery rank! Ready to evolve with Hearty Elixir.',
  ],
};

export class Progression {
  private readonly weaponLevels = new Map<WeaponId, number>();
  private readonly evolvedWeapons = new Set<WeaponId>();
  private readonly relicLevels = new Map<RelicId, number>();

  public reset(weaponManager: IWeaponManager): void {
    this.weaponLevels.clear();
    this.evolvedWeapons.clear();
    this.relicLevels.clear();
    weaponManager.reset();
    this.weaponLevels.set('broadsword', 1);
    weaponManager.setWeaponLevel('broadsword', 1, false);
  }

  public getXpForNextLevel(level: number): number {
    return Math.round(12 + level * 9 + Math.pow(level, 1.32) * 3.2);
  }

  public getRelicSlots(): RelicSlotState[] {
    const out: RelicSlotState[] = [];
    for (const [id, level] of this.relicLevels.entries()) {
      const meta = RELIC_META[id];
      out.push({
        id,
        name: meta.name,
        level,
        maxLevel: meta.maxLevel,
        accentColor: meta.accentColor,
      });
    }
    return out;
  }

  public getWeaponLevel(id: WeaponId): number {
    return this.weaponLevels.get(id) ?? 0;
  }

  public getRelicLevel(id: RelicId): number {
    return this.relicLevels.get(id) ?? 0;
  }

  public isWeaponEvolved(id: WeaponId): boolean {
    return this.evolvedWeapons.has(id);
  }

  public getAvailableEvolutions(): UpgradeChoice[] {
    const evos: UpgradeChoice[] = [];
    for (const id of ALL_WEAPONS) {
      const meta = WEAPON_META[id];
      const level = this.weaponLevels.get(id) ?? 0;
      const relicLvl = this.relicLevels.get(meta.evolutionRelic) ?? 0;
      if (level >= meta.maxLevel && relicLvl >= 1 && !this.evolvedWeapons.has(id)) {
        evos.push({
          id: `evo:${id}`,
          kind: 'evolution',
          weaponId: id,
          name: meta.evolvedName,
          subtitle: `EVOLUTION • ${meta.name} + ${RELIC_META[meta.evolutionRelic].name}`,
          description: meta.evolvedDescription,
          nextLevel: meta.maxLevel + 1,
          maxLevel: meta.maxLevel + 1,
          isNew: false,
          isEvolution: true,
          accentColor: '#ffd966',
        });
      }
    }
    return evos;
  }

  public generateChoices(count = 3): UpgradeChoice[] {
    const pool: UpgradeChoice[] = [];

    // 1. Always surface evolutions first!
    const evolutions = this.getAvailableEvolutions();
    for (const evo of evolutions) {
      pool.push(evo);
    }

    // 2. Candidate weapons
    const weaponCandidates: UpgradeChoice[] = [];
    for (const id of ALL_WEAPONS) {
      const meta = WEAPON_META[id];
      const cur = this.weaponLevels.get(id) ?? 0;
      if (cur >= meta.maxLevel) continue;
      if (cur === 0 && this.weaponLevels.size >= 6) continue;
      const next = cur + 1;
      const descs = WEAPON_LEVEL_DESCRIPTIONS[id];
      weaponCandidates.push({
        id: `weapon:${id}:${next}`,
        kind: 'weapon',
        weaponId: id,
        name: meta.name,
        subtitle: cur === 0 ? 'NEW WEAPON' : `WEAPON • LV ${cur} → ${next}`,
        description: descs[Math.min(next - 1, descs.length - 1)] ?? meta.description,
        nextLevel: next,
        maxLevel: meta.maxLevel,
        isNew: cur === 0,
        accentColor: meta.accentColor,
      });
    }

    // 3. Candidate relics
    const relicCandidates: UpgradeChoice[] = [];
    for (const id of ALL_RELICS) {
      const meta = RELIC_META[id];
      const cur = this.relicLevels.get(id) ?? 0;
      if (cur >= meta.maxLevel) continue;
      if (cur === 0 && this.relicLevels.size >= 6) continue;
      const next = cur + 1;
      const ownsSynergy = (this.weaponLevels.get(meta.synergyWeapon) ?? 0) > 0;
      relicCandidates.push({
        id: `relic:${id}:${next}`,
        kind: 'relic',
        relicId: id,
        name: meta.name,
        subtitle:
          cur === 0
            ? ownsSynergy
              ? `NEW RELIC • SYNERGY`
              : 'NEW RELIC'
            : `RELIC • LV ${cur} → ${next}`,
        description: meta.description,
        nextLevel: next,
        maxLevel: meta.maxLevel,
        isNew: cur === 0,
        accentColor: meta.accentColor,
      });
    }

    // Shuffle and build a lively, varied hand of 3 choices
    this.shuffle(weaponCandidates);
    this.shuffle(relicCandidates);

    const result: UpgradeChoice[] = [];
    for (const evo of pool) {
      if (result.length < count) result.push(evo);
    }

    // Prefer at least 1 weapon & 1 relic if both available
    if (result.length < count && weaponCandidates.length > 0) {
      result.push(weaponCandidates.shift()!);
    }
    if (result.length < count && relicCandidates.length > 0) {
      result.push(relicCandidates.shift()!);
    }

    const rest = [...weaponCandidates, ...relicCandidates];
    this.shuffle(rest);
    while (result.length < count && rest.length > 0) {
      result.push(rest.shift()!);
    }

    // Fallback blessing if everything is maxed out
    while (result.length < count) {
      result.push({
        id: `blessing:${result.length}`,
        kind: 'relic',
        relicId: 'heartyElixir',
        name: 'Goddess Blessing',
        subtitle: 'ROYAL BOON',
        description: 'Restores 40 HP and grants +50 Rupees for your legend.',
        nextLevel: 5,
        maxLevel: 5,
        isNew: false,
        accentColor: '#ffe066',
      });
    }

    return result;
  }

  public generateChestReward(): { choice: UpgradeChoice; bonusRupees: number } {
    const bonusRupees = 25 + Math.floor(Math.random() * 35);
    const evos = this.getAvailableEvolutions();
    if (evos.length > 0) {
      return { choice: evos[0], bonusRupees: bonusRupees + 50 };
    }

    // Prefer upgrading an existing weapon or relic from chests
    const ownedUpgrades: UpgradeChoice[] = [];
    for (const [id, cur] of this.weaponLevels.entries()) {
      const meta = WEAPON_META[id];
      if (cur < meta.maxLevel) {
        const next = cur + 1;
        ownedUpgrades.push({
          id: `chest:weapon:${id}:${next}`,
          kind: 'weapon',
          weaponId: id,
          name: meta.name,
          subtitle: `SHRINE UPGRADE • LV ${cur} → ${next}`,
          description: WEAPON_LEVEL_DESCRIPTIONS[id][next - 1] ?? meta.description,
          nextLevel: next,
          maxLevel: meta.maxLevel,
          isNew: false,
          accentColor: meta.accentColor,
        });
      }
    }
    for (const [id, cur] of this.relicLevels.entries()) {
      const meta = RELIC_META[id];
      if (cur < meta.maxLevel) {
        const next = cur + 1;
        ownedUpgrades.push({
          id: `chest:relic:${id}:${next}`,
          kind: 'relic',
          relicId: id,
          name: meta.name,
          subtitle: `SHRINE RELIC • LV ${cur} → ${next}`,
          description: meta.description,
          nextLevel: next,
          maxLevel: meta.maxLevel,
          isNew: false,
          accentColor: meta.accentColor,
        });
      }
    }

    if (ownedUpgrades.length > 0) {
      this.shuffle(ownedUpgrades);
      return { choice: ownedUpgrades[0], bonusRupees };
    }

    const fallback = this.generateChoices(1)[0];
    return { choice: fallback, bonusRupees };
  }

  public applyChoice(
    choice: UpgradeChoice,
    player: PlayerState,
    weaponManager: IWeaponManager,
  ): { isEvolution: boolean; healed: number } {
    let healed = 0;

    if (choice.id.startsWith('blessing:')) {
      healed = Math.min(40, player.maxHp - player.hp);
      player.hp = Math.min(player.maxHp, player.hp + 40);
      player.rupees += 50;
      return { isEvolution: false, healed };
    }

    if (choice.kind === 'evolution' && choice.weaponId) {
      const meta = WEAPON_META[choice.weaponId];
      this.evolvedWeapons.add(choice.weaponId);
      this.weaponLevels.set(choice.weaponId, meta.maxLevel);
      weaponManager.setWeaponLevel(choice.weaponId, meta.maxLevel, true);
      return { isEvolution: true, healed: 0 };
    }

    if (choice.kind === 'weapon' && choice.weaponId) {
      const meta = WEAPON_META[choice.weaponId];
      const next = Math.min(meta.maxLevel, (this.weaponLevels.get(choice.weaponId) ?? 0) + 1);
      this.weaponLevels.set(choice.weaponId, next);
      weaponManager.setWeaponLevel(choice.weaponId, next, this.evolvedWeapons.has(choice.weaponId));
      return { isEvolution: false, healed: 0 };
    }

    if (choice.kind === 'relic' && choice.relicId) {
      const meta = RELIC_META[choice.relicId];
      const prev = this.relicLevels.get(choice.relicId) ?? 0;
      const next = Math.min(meta.maxLevel, prev + 1);
      this.relicLevels.set(choice.relicId, next);

      switch (choice.relicId) {
        case 'heartyElixir':
          player.maxHp += 25;
          healed = Math.min(25, player.maxHp - player.hp);
          player.hp = Math.min(player.maxHp, player.hp + 25);
          break;
        case 'hylianBoots':
          player.moveSpeed = +(player.moveSpeed * 1.1).toFixed(3);
          break;
        case 'staminaVessel':
          player.cooldownMult = Math.max(0.42, +(player.cooldownMult * 0.9).toFixed(3));
          player.maxStamina += 15;
          player.stamina = player.maxStamina;
          break;
        case 'barbarianBand':
          player.might = +(player.might + 0.18).toFixed(3);
          break;
        case 'magnetRune':
          player.pickupRadius = +(player.pickupRadius * 1.35).toFixed(2);
          player.areaMult = +(player.areaMult + 0.1).toFixed(3);
          break;
        case 'ancientCore':
          player.areaMult = +(player.areaMult + 0.18).toFixed(3);
          if (next === 2 || next === 5) {
            player.bonusProjectiles += 1;
          }
          break;
      }
      return { isEvolution: false, healed };
    }

    return { isEvolution: false, healed: 0 };
  }

  private shuffle<T>(arr: T[]): void {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
  }
}
