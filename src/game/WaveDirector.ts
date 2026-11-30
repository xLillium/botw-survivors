import * as THREE from 'three';
import type { BiomePhase, EnemyKind, IEnemyManager } from '../types';
import { rng } from '../utils/rng';

export interface WaveEventCallbacks {
  onBanner: (title: string, subtitle?: string, accent?: string, duration?: number) => void;
  onBiomeChange: (biome: BiomePhase) => void;
  onBloodMoonStart: () => void;
  onBossSpawn: (kind: EnemyKind, name: string, subtitle: string) => void;
}

interface ScheduledEvent {
  timeSec: number;
  fired: boolean;
  trigger: (
    playerPos: THREE.Vector3,
    enemies: IEnemyManager,
    getGroundHeight: (x: number, z: number) => number,
    callbacks: WaveEventCallbacks,
  ) => void;
}

const ARENA_BOUND = 78;

export class WaveDirector {
  private spawnAccum = 0;
  private currentBiome: BiomePhase = 'morning';
  private bloodMoonActive = false;
  private events: ScheduledEvent[] = [];
  private openingSpawned = false;
  private readonly tempPos = new THREE.Vector3();

  constructor() {
    this.reset();
  }

  public reset(): void {
    this.spawnAccum = 0;
    this.currentBiome = 'morning';
    this.bloodMoonActive = false;
    this.openingSpawned = false;

    this.events = [
      {
        timeSec: 35,
        fired: false,
        trigger: (p, e, gh, cb) => {
          cb.onBanner('BOKO RAIDERS APPROACH', 'Watch your flank in the meadow', '#ff9f43', 3.4);
          this.spawnCluster(p, e, gh, 'boko', 6, 22, 26);
          this.spawnCluster(p, e, gh, 'chuchuFire', 5, 20, 25);
        },
      },
      {
        timeSec: 70,
        fired: false,
        trigger: (p, e, gh, cb) => {
          cb.onBanner('KEESE SWARM', 'Dark wings descend from the ridge', '#b388ff', 3.2);
          this.spawnVFormation(p, e, gh, 'keese', 11, 25);
          this.spawnCluster(p, e, gh, 'chuchuElectric', 4, 21, 26);
        },
      },
      {
        timeSec: 105,
        fired: false,
        trigger: (p, e, gh, cb) => {
          this.currentBiome = 'noon';
          cb.onBiomeChange('noon');
          cb.onBanner('KOROK WOODLAND NOON', 'Stal-Knights rise from the ancient stones', '#56e39f', 4.0);
          this.spawnRing(p, e, gh, 'stalknight', 7, 25);
          this.spawnElite(p, e, gh, 'boko', 24, 1.5);
        },
      },
      {
        timeSec: 180,
        fired: false,
        trigger: (p, e, gh, cb) => {
          cb.onBossSpawn('hinox', 'HINOX', 'Tyrant of the Great Plateau');
          this.spawnBoss(p, e, gh, 'hinox', 25, 1.0, 1.0);
          this.spawnCluster(p, e, gh, 'boko', 5, 22, 27);
        },
      },
      {
        timeSec: 225,
        fired: false,
        trigger: (p, e, gh, cb) => {
          this.currentBiome = 'dusk';
          cb.onBiomeChange('dusk');
          cb.onBanner('AKKALA AMBER DUSK', 'Wizzrobe casters weave elemental storms', '#ffab5e', 4.0);
          this.spawnRing(p, e, gh, 'wizzrobe', 5, 24);
          this.spawnElite(p, e, gh, 'stalknight', 25, 1.8);
        },
      },
      {
        timeSec: 285,
        fired: false,
        trigger: (p, e, gh, cb) => {
          this.currentBiome = 'bloodmoon';
          this.bloodMoonActive = true;
          cb.onBiomeChange('bloodmoon');
          cb.onBloodMoonStart();
          cb.onBanner('THE BLOOD MOON RISES ONCE AGAIN', 'Please be careful, Champion...', '#ff3b5c', 5.0);
          this.spawnRing(p, e, gh, 'stalknight', 10, 26);
          this.spawnVFormation(p, e, gh, 'keese', 12, 24);
          this.spawnCluster(p, e, gh, 'chuchuFire', 8, 22, 27);
        },
      },
      {
        timeSec: 360,
        fired: false,
        trigger: (p, e, gh, cb) => {
          this.bloodMoonActive = false;
          this.currentBiome = 'dusk';
          cb.onBiomeChange('dusk');
          cb.onBossSpawn('guardian', 'ANCIENT STALKER GUARDIAN', 'Relic of Calamity');
          this.spawnBoss(p, e, gh, 'guardian', 26, 1.0, 1.0);
          this.spawnRing(p, e, gh, 'wizzrobe', 4, 24);
        },
      },
      {
        timeSec: 450,
        fired: false,
        trigger: (p, e, gh, cb) => {
          this.currentBiome = 'bloodmoon';
          this.bloodMoonActive = true;
          cb.onBiomeChange('bloodmoon');
          cb.onBloodMoonStart();
          cb.onBanner('CRIMSON ECLIPSE', 'The final siege of Hyrule Field begins!', '#ff3b5c', 4.5);
          this.spawnElite(p, e, gh, 'wizzrobe', 25, 2.2);
          this.spawnElite(p, e, gh, 'stalknight', 25, 2.2);
        },
      },
      {
        timeSec: 540,
        fired: false,
        trigger: (p, e, gh, cb) => {
          cb.onBossSpawn('hinox', 'BLACK HINOX', 'Calamity-Touched Giant');
          this.spawnBoss(p, e, gh, 'hinox', 25, 1.65, 1.18);
          this.spawnCluster(p, e, gh, 'stalknight', 6, 22, 27);
        },
      },
    ];
  }

  public isBloodMoonActive(): boolean {
    return this.bloodMoonActive;
  }

  public getCurrentBiome(): BiomePhase {
    return this.currentBiome;
  }

  public forceBloodMoon(callbacks: WaveEventCallbacks): void {
    this.currentBiome = 'bloodmoon';
    this.bloodMoonActive = true;
    callbacks.onBiomeChange('bloodmoon');
    callbacks.onBloodMoonStart();
    callbacks.onBanner('THE BLOOD MOON RISES ONCE AGAIN', 'Please be careful, Champion...', '#ff3b5c', 4.8);
  }

  public update(
    dt: number,
    elapsedSec: number,
    playerPos: THREE.Vector3,
    enemies: IEnemyManager,
    getGroundHeight: (x: number, z: number) => number,
    callbacks: WaveEventCallbacks,
  ): void {
    // Immediate opening pack so gameplay feels lively right from second 1
    if (!this.openingSpawned) {
      this.openingSpawned = true;
      this.spawnRing(playerPos, enemies, getGroundHeight, 'chuchuBlue', 7, 15);
      this.spawnCluster(playerPos, enemies, getGroundHeight, 'boko', 3, 19, 22);
    }

    // Fire scripted milestones
    for (const evt of this.events) {
      if (!evt.fired && elapsedSec >= evt.timeSec) {
        evt.fired = true;
        evt.trigger(playerPos, enemies, getGroundHeight, callbacks);
      }
    }

    // Continuous escalating spawn pacing (capped for silky 60fps)
    const maxActive = Math.min(110, 26 + Math.floor(elapsedSec * 0.17));
    if (enemies.getActiveCount() >= maxActive) {
      return;
    }

    const minutes = elapsedSec / 60;
    const baseInterval = Math.max(0.42, 1.55 - minutes * 0.13);
    const interval = this.bloodMoonActive ? baseInterval * 0.68 : baseInterval;

    this.spawnAccum += dt;
    if (this.spawnAccum < interval) return;
    this.spawnAccum -= interval;

    const batchSize = Math.min(6, 2 + Math.floor(minutes * 0.55) + (this.bloodMoonActive ? 1 : 0));
    const hpMult = 1 + minutes * 0.24 + (this.bloodMoonActive ? 0.2 : 0);
    const speedMult = 1 + Math.min(0.45, minutes * 0.045) + (this.bloodMoonActive ? 0.08 : 0);
    const damageMult = 1 + minutes * 0.14;

    const kind = this.pickEnemyKind(elapsedSec);
    if (kind === 'keese') {
      this.spawnVFormation(playerPos, enemies, getGroundHeight, 'keese', Math.min(8, batchSize + 2), 24, hpMult, speedMult, damageMult);
    } else {
      this.spawnCluster(playerPos, enemies, getGroundHeight, kind, batchSize, 20, 29, hpMult, speedMult, damageMult);
    }
  }

  public spawnCustomWave(
    kind: EnemyKind,
    playerPos: THREE.Vector3,
    enemies: IEnemyManager,
    getGroundHeight: (x: number, z: number) => number,
    callbacks: WaveEventCallbacks,
  ): void {
    if (kind === 'hinox') {
      callbacks.onBossSpawn('hinox', 'HINOX', 'Tyrant of the Great Plateau');
      this.spawnBoss(playerPos, enemies, getGroundHeight, 'hinox', 22, 1.0, 1.0);
    } else if (kind === 'guardian') {
      callbacks.onBossSpawn('guardian', 'ANCIENT STALKER GUARDIAN', 'Relic of Calamity');
      this.spawnBoss(playerPos, enemies, getGroundHeight, 'guardian', 23, 1.0, 1.0);
    } else if (kind === 'keese') {
      this.spawnVFormation(playerPos, enemies, getGroundHeight, 'keese', 9, 20);
    } else {
      this.spawnCluster(playerPos, enemies, getGroundHeight, kind, 7, 15, 22);
    }
  }

  public spawnMiniBoss(
    kind: 'hinox' | 'guardian',
    playerPos: THREE.Vector3,
    enemies: IEnemyManager,
    getGroundHeight: (x: number, z: number) => number,
    callbacks: WaveEventCallbacks,
  ): void {
    if (kind === 'guardian') {
      callbacks.onBossSpawn('guardian', 'ANCIENT STALKER GUARDIAN', 'Relic of Calamity');
      this.spawnBoss(playerPos, enemies, getGroundHeight, 'guardian', 14.5, 1.0, 1.0);
    } else {
      callbacks.onBossSpawn('hinox', 'HINOX', 'Tyrant of the Great Plateau');
      this.spawnBoss(playerPos, enemies, getGroundHeight, 'hinox', 13.5, 1.0, 1.0);
    }
  }

  private pickEnemyKind(elapsedSec: number): EnemyKind {
    const r = rng();
    if (elapsedSec < 30) {
      return r < 0.72 ? 'chuchuBlue' : 'boko';
    }
    if (elapsedSec < 75) {
      if (r < 0.34) return 'chuchuBlue';
      if (r < 0.56) return 'chuchuFire';
      if (r < 0.85) return 'boko';
      return 'keese';
    }
    if (elapsedSec < 145) {
      if (r < 0.2) return 'chuchuBlue';
      if (r < 0.35) return 'chuchuFire';
      if (r < 0.48) return 'chuchuElectric';
      if (r < 0.7) return 'boko';
      if (r < 0.86) return 'keese';
      return 'stalknight';
    }
    if (elapsedSec < 240) {
      if (r < 0.15) return 'chuchuFire';
      if (r < 0.28) return 'chuchuElectric';
      if (r < 0.48) return 'boko';
      if (r < 0.64) return 'keese';
      if (r < 0.86) return 'stalknight';
      return 'wizzrobe';
    }
    // Late game / Blood Moon
    if (r < 0.14) return 'chuchuFire';
    if (r < 0.28) return 'chuchuElectric';
    if (r < 0.44) return 'boko';
    if (r < 0.6) return 'keese';
    if (r < 0.82) return 'stalknight';
    return 'wizzrobe';
  }

  private clampToArena(pos: THREE.Vector3): THREE.Vector3 {
    const dist = Math.hypot(pos.x, pos.z);
    if (dist > ARENA_BOUND) {
      const scale = ARENA_BOUND / dist;
      pos.x *= scale;
      pos.z *= scale;
    }
    return pos;
  }

  private spawnCluster(
    playerPos: THREE.Vector3,
    enemies: IEnemyManager,
    getGroundHeight: (x: number, z: number) => number,
    kind: EnemyKind,
    count: number,
    minDist: number,
    maxDist: number,
    hpMult = 1,
    speedMult = 1,
    damageMult = 1,
  ): void {
    const baseAngle = rng() * Math.PI * 2;
    const baseDist = minDist + rng() * (maxDist - minDist);

    for (let i = 0; i < count; i++) {
      const a = baseAngle + (rng() - 0.5) * 0.65;
      const d = baseDist + (rng() - 0.5) * 4.5;
      this.tempPos.set(playerPos.x + Math.cos(a) * d, 0, playerPos.z + Math.sin(a) * d);
      this.clampToArena(this.tempPos);
      this.tempPos.y = getGroundHeight(this.tempPos.x, this.tempPos.z);
      enemies.spawnEnemy(kind, this.tempPos, { hpMult, speedMult, damageMult });
    }
  }

  private spawnRing(
    playerPos: THREE.Vector3,
    enemies: IEnemyManager,
    getGroundHeight: (x: number, z: number) => number,
    kind: EnemyKind,
    count: number,
    radius: number,
  ): void {
    const offset = rng() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const a = offset + (i / count) * Math.PI * 2;
      this.tempPos.set(playerPos.x + Math.cos(a) * radius, 0, playerPos.z + Math.sin(a) * radius);
      this.clampToArena(this.tempPos);
      this.tempPos.y = getGroundHeight(this.tempPos.x, this.tempPos.z);
      enemies.spawnEnemy(kind, this.tempPos);
    }
  }

  private spawnVFormation(
    playerPos: THREE.Vector3,
    enemies: IEnemyManager,
    getGroundHeight: (x: number, z: number) => number,
    kind: EnemyKind,
    count: number,
    dist: number,
    hpMult = 1,
    speedMult = 1,
    damageMult = 1,
  ): void {
    const dirAngle = rng() * Math.PI * 2;
    const forwardX = Math.cos(dirAngle);
    const forwardZ = Math.sin(dirAngle);
    const rightX = -forwardZ;
    const rightZ = forwardX;
    const leadX = playerPos.x + forwardX * dist;
    const leadZ = playerPos.z + forwardZ * dist;

    for (let i = 0; i < count; i++) {
      const rank = Math.ceil(i / 2);
      const side = i === 0 ? 0 : i % 2 === 1 ? -1 : 1;
      this.tempPos.set(
        leadX + forwardX * rank * 1.45 + rightX * side * rank * 1.55,
        0,
        leadZ + forwardZ * rank * 1.45 + rightZ * side * rank * 1.55,
      );
      this.clampToArena(this.tempPos);
      this.tempPos.y = getGroundHeight(this.tempPos.x, this.tempPos.z);
      enemies.spawnEnemy(kind, this.tempPos, { hpMult, speedMult, damageMult });
    }
  }

  private spawnElite(
    playerPos: THREE.Vector3,
    enemies: IEnemyManager,
    getGroundHeight: (x: number, z: number) => number,
    kind: EnemyKind,
    dist: number,
    hpMult: number,
  ): void {
    const angle = rng() * Math.PI * 2;
    this.tempPos.set(playerPos.x + Math.cos(angle) * dist, 0, playerPos.z + Math.sin(angle) * dist);
    this.clampToArena(this.tempPos);
    this.tempPos.y = getGroundHeight(this.tempPos.x, this.tempPos.z);
    enemies.spawnEnemy(kind, this.tempPos, {
      isElite: true,
      hpMult: hpMult * 2.4,
      speedMult: 1.08,
      damageMult: 1.35,
    });
  }

  private spawnBoss(
    playerPos: THREE.Vector3,
    enemies: IEnemyManager,
    getGroundHeight: (x: number, z: number) => number,
    kind: EnemyKind,
    dist: number,
    hpMult: number,
    speedMult = 1.0,
  ): void {
    // Spawn slightly north-ish of player so it enters dramatic camera view cleanly
    const angle = -Math.PI * 0.5 + (rng() - 0.5) * 1.2;
    this.tempPos.set(playerPos.x + Math.cos(angle) * dist, 0, playerPos.z + Math.sin(angle) * dist);
    this.clampToArena(this.tempPos);
    this.tempPos.y = getGroundHeight(this.tempPos.x, this.tempPos.z);
    enemies.spawnEnemy(kind, this.tempPos, {
      isBoss: true,
      hpMult,
      speedMult,
    });
  }
}
