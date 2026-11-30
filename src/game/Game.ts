import * as THREE from 'three';
import {
  type BiomePhase,
  type DamageNumberEvent,
  type EnemyInstance,
  type EnemyKind,
  type EnemyUpdateCallbacks,
  type GamePhase,
  type HeroAnimState,
  type HudSnapshot,
  type IAudioManager,
  type IEnemyManager,
  type IHeroController,
  type IUIManager,
  type IWeaponManager,
  type IWorldManager,
  type MetaSaveData,
  type MetaUpgradeId,
  type PlayerState,
  type RelicSlotState,
  type RunSummaryData,
  type UpgradeChoice,
  type WeaponDamageStat,
  type WeaponId,
  type WeaponUpdateCallbacks,
  WEAPON_META,
} from '../types';
import { HeroController } from '../character';
import { WorldManager } from '../world';
import { PostProcessingPipeline } from '../world/PostProcessing';
import { VfxLightPool } from '../vfx/VfxLightPool';
import { disposeSharedVfxAtlas } from '../vfx/VfxAtlas';
import { EnemyManager } from '../enemies';
import { WeaponManager } from '../weapons';
import { UIManager } from '../ui';
import { AudioManager } from '../audio';
import { InputManager } from './InputManager';
import { CameraController } from './CameraController';
import { WaveDirector, type WaveEventCallbacks } from './WaveDirector';
import { Progression } from './Progression';
import { MetaProgression } from './MetaProgression';
import { PickupManager, type PickupCallbacks } from './Pickups';
import { ShowcaseMode } from '../showcase/ShowcaseMode';
import { getSeed, resetSeed, rng, setSeed } from '../utils/rng';

export interface GameDebugAPI {
  startGame: () => void;
  openShowcase: () => void;
  exitShowcase: () => void;
  openShrine: () => void;
  openCodex: () => void;
  closeOverlays: () => void;
  grantRupees: (amount: number) => number;
  purchaseUpgrade: (id: MetaUpgradeId) => boolean;
  getMetaState: () => MetaSaveData;
  spawnMiniBoss: (kind?: 'hinox' | 'guardian') => void;
  triggerVictory: () => void;
  triggerGameOver: () => void;
  triggerLevelUp: () => void;
  selectUpgrade: (index?: number) => void;
  openChest: () => void;
  spawnWave: (kind: EnemyKind) => void;
  spawnSwarmCount: (targetCount: number) => number;
  triggerBloodMoon: () => void;
  setPlayerInvulnerable: (enabled: boolean) => void;
  setSeed: (seed: number) => void;
  setLowQuality: (enabled: boolean) => void;
  setBiome: (biome: BiomePhase) => void;
  equipShowcaseKit: (evolved?: boolean) => void;
  triggerVfxBurst: () => void;
  setReducedMotion: (enabled: boolean) => void;
  setAnimQaCamera: (enabled: boolean, dist?: number, height?: number, angleDeg?: number) => void;
  setAutoWeaponsEnabled: (enabled: boolean) => void;
  setWavesEnabled: (enabled: boolean) => void;
  clearEnemies: () => void;
  spawnAnimTarget: (kind: EnemyKind, offsetX: number, offsetZ: number) => void;
  triggerHeroAction: (state: HeroAnimState, duration?: number) => void;
  triggerHeroHit: (worldDirX: number, worldDirZ: number) => void;
  triggerHeroDeath: () => void;
  spawnAnimSwarm: () => number;
  getAnimState: () => ReturnType<NonNullable<IHeroController['getDebugAnimState']>> | null;
  getState: () => {
    phase: GamePhase;
    biome: BiomePhase;
    timeSec: number;
    player: {
      x: number;
      y: number;
      z: number;
      hp: number;
      maxHp: number;
      level: number;
      xp: number;
      xpToNext: number;
      stamina: number;
      kills: number;
      rupees: number;
    };
    enemyCount: number;
    activeBoss: { name: string; hp: number; maxHp: number } | null;
    weapons: { id: string; level: number; evolved: boolean }[];
    relics: { id: string; level: number }[];
    bloodMoonActive: boolean;
    lowQuality: boolean;
    seed: number;
    fps: number;
    drawCalls: number;
    triangles: number;
    geometries: number;
    textures: number;
  };
}

declare global {
  interface Window {
    __game?: GameDebugAPI;
  }
}

const VICTORY_TIME_SEC = 600;
const ARENA_RADIUS = 80;
const PLAYER_RADIUS = 0.62;
const DASH_COST = 30;
const DASH_DURATION = 0.34;
const DASH_COOLDOWN = 0.55;
const GOLDEN_ANGLE = 2.399963229728653;

const SWARM_BENCHMARK_ROSTER: ReadonlyArray<{ kind: EnemyKind; isElite?: boolean }> = [
  { kind: 'chuchuBlue' },
  { kind: 'boko' },
  { kind: 'keese' },
  { kind: 'stalknight' },
  { kind: 'chuchuFire' },
  { kind: 'chuchuBlue' },
  { kind: 'boko' },
  { kind: 'keese' },
  { kind: 'stalknight' },
  { kind: 'boko', isElite: true },
];

export class Game {
  private readonly canvas: HTMLCanvasElement;
  private readonly uiRoot: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;

  private readonly cameraController: CameraController;
  private readonly input: InputManager;
  private readonly world: IWorldManager;
  private readonly hero: IHeroController;
  private readonly enemies: IEnemyManager;
  private readonly weapons: IWeaponManager;
  private readonly pickups: PickupManager;
  private readonly waveDirector: WaveDirector;
  private readonly progression: Progression;
  private readonly meta: MetaProgression;
  private readonly audio: IAudioManager;
  private readonly ui: IUIManager;
  private readonly showcase: ShowcaseMode;
  private readonly postProcessing: PostProcessingPipeline;
  private readonly vfxLightPool: VfxLightPool;
  private readonly depthExcludedNodes: THREE.Object3D[] = [];
  private readonly depthPrevVisible: boolean[] = [];

  private phase: GamePhase = 'title';
  private activeOverlay: 'none' | 'shrine' | 'codex' = 'none';
  private runCompleted = false;
  private enemySeenScanAccum = 0;
  private elapsedTotal = 0;
  private runTimeSec = 0;
  private lastFrameTime = 0;
  private rafId = 0;
  private hitStopTimer = 0;
  private hitStopCooldown = 0;
  private deathSequenceTimer = 0;
  private xpChainCount = 0;
  private xpChainTimer = 0;
  private dashTimer = 0;
  private staminaRegenDelay = 0;
  private hurtFlash = 0;
  private bloodMoonIntensity = 0;
  private lowQuality = false;
  private debugInvulnerable = false;
  private autoWeaponsEnabled = true;
  private wavesEnabled = true;
  private fps = 60;
  private fpsWindowMs = 0;
  private fpsWindowFrames = 0;
  private fpsHasWindow = false;

  private currentChoices: UpgradeChoice[] = [];
  private activeBossMeta: { name: string; subtitle?: string } | null = null;
  private activeBanner: { title: string; subtitle?: string; accent?: string; timer: number } | null = null;

  private readonly player: PlayerState;
  private readonly moveInput = new THREE.Vector2();
  private readonly dashDir = new THREE.Vector3(0, 0, 1);
  private readonly tempVec3 = new THREE.Vector3();
  private readonly tempDmgPos = new THREE.Vector3();
  private readonly tempProjVec3 = new THREE.Vector3();
  private readonly tempSwarmPos = new THREE.Vector3();
  private readonly scratchScreenPos = { x: 0, y: 0, visible: false };
  private readonly scratchHeroScreenPos = { x: 0, y: 0, visible: false };
  private readonly scratchDmgEvt: DamageNumberEvent = {
    worldPos: this.tempDmgPos,
    amount: 0,
    isCrit: false,
    isHeal: false,
    color: undefined,
  };

  // Pre-allocated HUD snapshot buffers (zero per-frame allocations)
  private cachedRelics: RelicSlotState[] = [];
  private readonly emptyDamageStats: WeaponDamageStat[] = [];
  private readonly hudBossBuf: { name: string; subtitle?: string; hp: number; maxHp: number } = {
    name: '',
    subtitle: undefined,
    hp: 0,
    maxHp: 0,
  };
  private readonly hudBannerBuf: { title: string; subtitle?: string; accent?: string } = {
    title: '',
    subtitle: undefined,
    accent: undefined,
  };
  private readonly hudSnapshot: HudSnapshot;

  // Hoisted zero-alloc hot-loop callbacks
  private readonly onResizeBound: () => void;
  private readonly onRafBound: (now: number) => void;
  private readonly getGroundHeightBound: (x: number, z: number) => number;
  private readonly waveCallbacks: WaveEventCallbacks;
  private readonly weaponCallbacks: WeaponUpdateCallbacks;
  private readonly enemyCallbacks: EnemyUpdateCallbacks;
  private readonly pickupCallbacks: PickupCallbacks;
  private readonly propHitPickupCallbacks: PickupCallbacks;

  constructor(canvas: HTMLCanvasElement, uiRoot: HTMLElement) {
    this.canvas = canvas;
    this.uiRoot = uiRoot;

    // Optional `?seed=<n>` query param seeds PRNG before world initialization
    const params = new URLSearchParams(window.location.search);
    const seedParam = params.get('seed');
    if (seedParam !== null && seedParam.trim() !== '') {
      const parsedSeed = Number(seedParam);
      if (Number.isFinite(parsedSeed)) {
        setSeed(parsedSeed);
      }
    }

    // Optional `?lowQuality=1` query param boots in half-res bloom / no-SMAA mode
    const lowQualityParam = params.get('lowQuality');
    this.lowQuality = lowQualityParam === '1' || lowQualityParam === 'true';

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      powerPreference: 'high-performance',
    });
    const initialDpr = Math.min(window.devicePixelRatio || 1, this.lowQuality ? 1.25 : 2);
    this.renderer.setPixelRatio(initialDpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.info.autoReset = false;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.cameraController = new CameraController(window.innerWidth / Math.max(window.innerHeight, 1));
    this.postProcessing = new PostProcessingPipeline(
      this.renderer,
      this.scene,
      this.cameraController.camera,
      this.lowQuality,
    );
    this.vfxLightPool = new VfxLightPool(this.scene);
    this.vfxLightPool.setLowQuality(this.lowQuality);

    const onShockwave = (
      worldPos: THREE.Vector3,
      strength?: number,
      duration?: number,
    ) => this.postProcessing.triggerShockwave(worldPos, strength, duration);
    const onHeatHaze = (worldPos: THREE.Vector3, strength?: number, duration?: number) =>
      this.postProcessing.triggerHeatHaze(worldPos, strength, duration);
    const onImpactFrame = (
      worldPos: THREE.Vector3,
      mode: 0 | 1 | 2,
      tintHex: number,
      rimHex: number,
      strength?: number,
      duration?: number,
      dirAngle?: number,
    ) =>
      this.postProcessing.triggerImpactFrame(
        worldPos,
        mode,
        tintHex,
        rimHex,
        strength,
        duration,
        dirAngle,
      );

    // Subsystems
    this.world = new WorldManager(this.scene, {
      depthUniforms: this.postProcessing.depthUniforms,
      lightPool: this.vfxLightPool,
      onShockwave,
    });
    this.world.setPixelRatio?.(initialDpr);
    if (this.lowQuality) {
      this.world.setLowQuality?.(true);
    }
    this.hero = new HeroController(this.scene);
    this.getGroundHeightBound = (x: number, z: number) => this.world.getGroundHeight(x, z);
    this.hero.setGroundHeightProvider?.(this.getGroundHeightBound);
    const getObstacles = () => this.world.getObstacles();
    this.enemies = new EnemyManager(this.scene, this.getGroundHeightBound, getObstacles, {
      depthUniforms: this.postProcessing.depthUniforms,
      lightPool: this.vfxLightPool,
      onShockwave,
      onHeatHaze,
    });
    this.weapons = new WeaponManager(this.scene, this.getGroundHeightBound, {
      depthUniforms: this.postProcessing.depthUniforms,
      lightPool: this.vfxLightPool,
      onShockwave,
      onHeatHaze,
      onImpactFrame,
    });

    const worldExcluded = this.world.getDepthExcludedGroups?.() ?? [];
    for (let i = 0; i < worldExcluded.length; i++) {
      this.depthExcludedNodes.push(worldExcluded[i]);
      this.depthPrevVisible.push(true);
    }
    const weaponVfxGroup = this.weapons.getVfxRootGroup?.();
    if (weaponVfxGroup) {
      this.depthExcludedNodes.push(weaponVfxGroup);
      this.depthPrevVisible.push(true);
    }
    const enemyVfxGroup = this.enemies.getVfxGroup?.();
    if (enemyVfxGroup) {
      this.depthExcludedNodes.push(enemyVfxGroup);
      this.depthPrevVisible.push(true);
    }
    this.postProcessing.setDepthPrePassHooks(
      () => {
        for (let i = 0; i < this.depthExcludedNodes.length; i++) {
          this.depthPrevVisible[i] = this.depthExcludedNodes[i].visible;
          this.depthExcludedNodes[i].visible = false;
        }
      },
      () => {
        for (let i = 0; i < this.depthExcludedNodes.length; i++) {
          this.depthExcludedNodes[i].visible = this.depthPrevVisible[i];
        }
      },
    );
    this.pickups = new PickupManager(this.scene, this.getGroundHeightBound);
    this.waveDirector = new WaveDirector();
    this.progression = new Progression();
    this.meta = new MetaProgression();
    this.audio = new AudioManager();
    this.showcase = new ShowcaseMode(this.hero, this.world);

    this.player = this.createInitialPlayerState();
    this.cachedRelics = this.progression.getRelicSlots();

    this.hudSnapshot = {
      phase: this.phase,
      biome: 'morning',
      timeSec: 0,
      player: {
        hp: this.player.hp,
        maxHp: this.player.maxHp,
        xp: 0,
        xpToNext: this.player.xpToNext,
        level: 1,
        stamina: this.player.stamina,
        maxStamina: this.player.maxStamina,
        isDashing: false,
        kills: 0,
        rupees: 0,
        might: this.player.might,
        moveSpeed: this.player.moveSpeed,
        cooldownMult: this.player.cooldownMult,
        areaMult: this.player.areaMult,
        pickupRadius: this.player.pickupRadius,
      },
      weapons: [],
      relics: this.cachedRelics,
      activeBoss: null,
      waveBanner: null,
      heroScreenPos: this.scratchHeroScreenPos,
      weaponDamageStats: this.emptyDamageStats,
      muted: false,
      mouseFollow: false,
      lowQuality: this.lowQuality,
      bloodMoonActive: false,
      showcaseState: undefined,
      showcaseAutoCycle: undefined,
      showcaseAngleDeg: undefined,
    };

    // Hoist hot-loop callbacks ONCE so loop() allocates zero objects/closures per frame
    this.propHitPickupCallbacks = {
      onXpCollected: () => {},
      onHealCollected: () => {},
      onMagnetCollected: () => {},
      onChestCollected: () => {},
      onPotBroken: (p) => {
        this.audio.playSfx('potBreak', 0.12);
        this.world.spawnHitSparks?.(p, 0xe9c46a);
      },
    };

    this.waveCallbacks = {
      onBanner: (title, subtitle, accent, dur) => this.showBanner(title, subtitle, accent, dur),
      onBiomeChange: (biome) => {
        this.world.setBloodMoonIntensity(biome === 'bloodmoon' ? 1.0 : 0.0);
        this.world.setBiomePhase(biome);
        this.audio.setPhaseMusic('playing', biome);
      },
      onBloodMoonStart: () => {
        this.audio.playSfx('bloodMoon');
        this.cameraController.addShake(0.42);
        this.ui.triggerScreenFlash('#c9184a', 0.35, 0.6);
      },
      onBossSpawn: (kind, name, subtitle) => {
        this.meta.recordEnemySeen(kind);
        this.activeBossMeta = { name, subtitle };
        // Suppress duplicate transient boss banner; the Boss HP bar displays name + subtitle
        this.activeBanner = null;
        this.audio.playSfx('bossSpawn');
        this.cameraController.addShake(0.5);
      },
    };

    this.weaponCallbacks = {
      onDamageNumber: (evt) => {
        // Hit-stop strictly on crits (and kills via handleEnemyKilled) — never on ordinary non-crit hits
        if (evt.isCrit && !evt.isHeal) {
          this.triggerHitStop(0.056);
          this.cameraController.addShake(0.42);
        }
        this.emitDamageNumber(evt);
      },
      onHeroAction: (action, duration) => {
        this.hero.triggerAction(action, duration);
        if (action === 'spinAttack') {
          this.cameraController.pulseFov(2.2, -0.35);
        }
        if (action === 'slash1' || action === 'slash2' || action === 'spinAttack') {
          this.pickups.hitPropsInArea(
            this.player.pos,
            action === 'spinAttack' ? 3.6 : 2.9,
            this.propHitPickupCallbacks,
          );
        }
      },
      onWeaponSfx: (sfx) => this.audio.playSfx(sfx, 0.08),
      onCameraShake: (shake) => this.cameraController.addShake(shake),
      onHitStop: (dur) => {
        this.triggerHitStop(dur);
      },
      onEnemyKilled: (enemy) => this.handleEnemyKilled(enemy),
      onPropAreaHit: (center, radius) => {
        this.pickups.hitPropsInArea(center, radius, this.propHitPickupCallbacks);
      },
    };

    this.enemyCallbacks = {
      onPlayerHit: (damage, sourcePos, sourceKind) => {
        if (
          this.deathSequenceTimer > 0 ||
          this.debugInvulnerable ||
          this.player.invulnTimer > 0 ||
          this.player.isDashing
        ) {
          return;
        }
        this.player.hp = Math.max(0, this.player.hp - damage);
        this.player.invulnTimer = 0.72;
        this.hurtFlash = 1.0;

        // Crisp knockback push from heavy boss attacks (Hinox slam/charge, Guardian shockwave)
        const kx = this.player.pos.x - sourcePos.x;
        const kz = this.player.pos.z - sourcePos.z;
        const kLen = Math.hypot(kx, kz);
        if (sourceKind === 'hinox' || sourceKind === 'guardian') {
          const pushSpeed = sourceKind === 'hinox' ? 14.5 : 11.5;
          if (kLen > 0.05) {
            this.player.vel.x = (kx / kLen) * pushSpeed;
            this.player.vel.z = (kz / kLen) * pushSpeed;
          }
        }

        // Rotate incoming hit vector (sourcePos -> player.pos) into hero-local X/Z via -facingAngle
        const wx = kLen > 1e-5 ? kx / kLen : 0;
        const wz = kLen > 1e-5 ? kz / kLen : -1;
        const cosF = Math.cos(-this.player.facingAngle);
        const sinF = Math.sin(-this.player.facingAngle);
        const localX = wx * cosF + wz * sinF;
        const localZ = -wx * sinF + wz * cosF;
        if (this.hero.triggerDirectionalHurt) {
          this.hero.triggerDirectionalHurt(localX, localZ, 0.42);
        } else {
          this.hero.triggerAction('hurt', 0.38);
        }

        this.cameraController.addShake(0.68);
        this.ui.triggerScreenFlash('#ff3b5c', 0.28, 0.25);
        this.audio.playSfx('heroHurt');
        this.tempDmgPos.copy(this.player.pos);
        this.tempDmgPos.y += 1.85;
        this.scratchDmgEvt.worldPos = this.tempDmgPos;
        this.scratchDmgEvt.amount = Math.round(damage);
        this.scratchDmgEvt.isCrit = false;
        this.scratchDmgEvt.isHeal = false;
        this.scratchDmgEvt.color = '#ff4d6d';
        this.emitDamageNumber(this.scratchDmgEvt);

        if (this.player.hp <= 0) {
          this.beginDeathSequence();
        }
      },
      onEnemyDeath: (enemy) => this.handleEnemyKilled(enemy),
      onDamageNumber: (evt) => this.emitDamageNumber(evt),
      onCameraShake: (shake) => this.cameraController.addShake(shake),
    };

    this.pickupCallbacks = {
      onXpCollected: (xp, rupees) => {
        this.player.xp += xp;
        const scaledRupees =
          rupees > 0 ? Math.max(1, Math.round(rupees * this.meta.getRupeeMultiplier())) : 0;
        this.player.rupees += scaledRupees;
        // Pitch-rising XP pickup chain (0..12 across D5 pentatonic; increments within 0.60s, resets when gap > 0.60s)
        if (this.xpChainTimer > 0) {
          this.xpChainCount = Math.min(12, this.xpChainCount + 1);
        } else {
          this.xpChainCount = 0;
        }
        this.xpChainTimer = 0.6;
        if (this.audio.playXpChain) {
          this.audio.playXpChain(this.xpChainCount);
        } else {
          this.audio.playSfx(rupees >= 10 ? 'rupeePickup' : 'xpPickup', 0.08);
        }
        if (this.phase === 'playing' && this.player.xp >= this.player.xpToNext) {
          this.player.xp -= this.player.xpToNext;
          this.triggerLevelUpFlow();
        }
      },
      onHealCollected: (amount, worldPos) => {
        this.player.hp = Math.min(this.player.maxHp, this.player.hp + amount);
        this.audio.playSfx('heal');
        this.tempDmgPos.copy(worldPos);
        this.tempDmgPos.y += 1.2;
        this.scratchDmgEvt.worldPos = this.tempDmgPos;
        this.scratchDmgEvt.amount = Math.round(amount);
        this.scratchDmgEvt.isCrit = false;
        this.scratchDmgEvt.isHeal = true;
        this.scratchDmgEvt.color = '#56e39f';
        this.emitDamageNumber(this.scratchDmgEvt);
      },
      onMagnetCollected: (worldPos) => {
        this.audio.playSfx('rupeePickup');
        this.world.spawnHitSparks?.(worldPos, 0x38e8ff);
        this.showBanner('MAGNESIS SURGE', 'All Spirit Shards drawn to you!', '#38e8ff', 1.9);
      },
      onChestCollected: () => {
        if (this.phase === 'playing') {
          this.openShrineChest();
        }
      },
      onPotBroken: (p) => {
        this.audio.playSfx('potBreak', 0.12);
        this.world.spawnHitSparks?.(p, 0xe9c46a);
      },
    };

    this.hero.setFootstepCallback?.((worldPos) => {
      this.world.spawnFootstepDust?.(worldPos);
      if (this.phase === 'playing') {
        this.audio.playSfx('footstep', 0.14);
      }
    });

    this.input = new InputManager(this.canvas, {
      onFirstGesture: () => this.audio.unlock(),
      onPausePressed: () => this.handlePauseToggle(),
      onUpgradeKey: (idx) => this.handleUpgradeHotkey(idx),
      onToggleMouseFollow: () => this.audio.playSfx('uiClick'),
    });

    this.ui = new UIManager(this.uiRoot, {
      onStartGame: () => this.startGame(),
      onOpenShowcase: () => this.openShowcase(),
      onExitShowcase: () => this.exitShowcase(),
      onSelectUpgrade: (choice: UpgradeChoice) => this.applyUpgradeChoice(choice),
      onCloseChest: () => this.closeChestModal(),
      onResume: () => this.resumeGame(),
      onRestart: () => this.startGame(),
      onReturnTitle: () => this.enterTitleScreen(),
      onToggleMute: () => {
        this.audio.unlock();
        this.audio.toggleMute();
      },
      onToggleMouseFollow: () => {
        this.input.toggleMouseFollow();
        this.audio.playSfx('uiClick');
      },
      onToggleLowQuality: () => {
        this.setLowQuality(!this.lowQuality);
        this.audio.playSfx('uiClick');
      },
      onShowcaseSetState: (state: HeroAnimState) => {
        this.showcase.setAutoCycle(false);
        this.showcase.setState(state);
        this.audio.playSfx('uiClick');
      },
      onShowcaseSetAngle: (deg: number) => {
        this.showcase.setAngle(deg);
        this.audio.playSfx('uiClick');
      },
      onShowcaseToggleCycle: () => {
        this.showcase.toggleAutoCycle();
        this.audio.playSfx('uiClick');
      },
      onOpenShrine: () => this.openShrine(),
      onCloseShrine: () => this.closeShrine(),
      onPurchaseMetaUpgrade: (id: MetaUpgradeId) => {
        if (this.purchaseMetaUpgrade(id)) {
          this.audio.playSfx('levelUp');
        } else {
          this.audio.playSfx('uiClick');
        }
      },
      onRefundMetaUpgrades: () => {
        this.meta.refundAll();
        if (this.phase === 'title') {
          this.resetPlayerState();
        }
        this.audio.playSfx('uiClick');
        if (this.activeOverlay === 'shrine') {
          this.ui.showShrine?.(this.meta.getSave(), this.meta.getUpgradeDefs());
        }
      },
      onOpenCodex: () => this.openCodex(),
      onCloseCodex: () => this.closeCodex(),
      onTouchMove: (x: number, z: number) => this.input.setTouchMove(x, z),
      onTouchDash: () => this.input.triggerTouchDash(),
    });

    this.onResizeBound = () => this.handleResize();
    this.onRafBound = (now: number) => this.loop(now);
    window.addEventListener('resize', this.onResizeBound);

    this.installDebugApi();

    // Check URL query param for immediate Hero Showcase mode (`?showcase=1`)
    if (params.get('showcase') === '1' || params.get('showcase') === 'true') {
      this.openShowcase();
    } else {
      this.enterTitleScreen();
    }

    this.lastFrameTime = performance.now();
    this.rafId = requestAnimationFrame(this.onRafBound);
  }

  private createInitialPlayerState(): PlayerState {
    const gy = this.world.getGroundHeight(0, 0);
    const state: PlayerState = {
      pos: new THREE.Vector3(0, gy, 0),
      vel: new THREE.Vector3(0, 0, 0),
      facingAngle: 0.25,
      hp: 100,
      maxHp: 100,
      xp: 0,
      xpToNext: this.progression.getXpForNextLevel(1),
      level: 1,
      stamina: 100,
      maxStamina: 100,
      isDashing: false,
      dashCooldown: 0,
      invulnTimer: 0,
      moveSpeed: 8.6,
      might: 1.0,
      cooldownMult: 1.0,
      areaMult: 1.0,
      pickupRadius: 4.2,
      bonusProjectiles: 0,
      kills: 0,
      rupees: 0,
    };
    this.meta.applyToPlayer(state);
    return state;
  }

  private resetPlayerState(): void {
    const gy = this.world.getGroundHeight(0, 0);
    this.player.pos.set(0, gy, 0);
    this.player.vel.set(0, 0, 0);
    this.player.facingAngle = 0.25;
    this.player.hp = 100;
    this.player.maxHp = 100;
    this.player.xp = 0;
    this.player.xpToNext = this.progression.getXpForNextLevel(1);
    this.player.level = 1;
    this.player.stamina = 100;
    this.player.maxStamina = 100;
    this.player.isDashing = false;
    this.player.dashCooldown = 0;
    this.player.invulnTimer = 0;
    this.player.moveSpeed = 8.6;
    this.player.might = 1.0;
    this.player.cooldownMult = 1.0;
    this.player.areaMult = 1.0;
    this.player.pickupRadius = 4.2;
    this.player.bonusProjectiles = 0;
    this.player.kills = 0;
    this.player.rupees = 0;
    this.meta.applyToPlayer(this.player);
  }

  public openShrine(): void {
    this.audio.unlock();
    this.audio.playSfx('uiClick');
    if (this.activeOverlay === 'codex') {
      this.ui.hideCodex?.();
    }
    this.meta.flush();
    this.activeOverlay = 'shrine';
    this.ui.showShrine?.(this.meta.getSave(), this.meta.getUpgradeDefs());
  }

  public closeShrine(): void {
    if (this.activeOverlay === 'shrine') {
      this.activeOverlay = 'none';
    }
    this.audio.playSfx('uiClick');
    this.ui.hideShrine?.();
    if (this.phase === 'title') {
      this.resetPlayerState();
    }
  }

  public openCodex(): void {
    this.audio.unlock();
    this.audio.playSfx('uiClick');
    if (this.activeOverlay === 'shrine') {
      this.ui.hideShrine?.();
    }
    this.meta.flush();
    this.activeOverlay = 'codex';
    this.ui.showCodex?.(this.meta.getSave());
  }

  public closeCodex(): void {
    if (this.activeOverlay === 'codex') {
      this.activeOverlay = 'none';
    }
    this.audio.playSfx('uiClick');
    this.ui.hideCodex?.();
  }

  public closeOverlays(): void {
    this.activeOverlay = 'none';
    this.ui.hideShrine?.();
    this.ui.hideCodex?.();
  }

  private purchaseMetaUpgrade(id: MetaUpgradeId): boolean {
    const purchased = this.meta.purchaseUpgrade(id);
    if (purchased) {
      if (this.phase === 'title') {
        this.resetPlayerState();
      }
      if (this.activeOverlay === 'shrine') {
        this.ui.showShrine?.(this.meta.getSave(), this.meta.getUpgradeDefs());
      }
    }
    return purchased;
  }

  private beginDeathSequence(): void {
    if (this.deathSequenceTimer > 0 || this.phase !== 'playing') {
      return;
    }
    this.deathSequenceTimer = 1.45;
    this.hitStopTimer = 0;
    this.hero.setHitStopActive?.(false);
    this.player.isDashing = false;
    this.player.vel.set(0, 0, 0);
    this.input.clearTransient();
    this.input.clearTouchInput();
    this.cameraController.setDeathZoom(true);
    this.hero.triggerAction('death', 1.55);
  }

  private finishRun(victory: boolean): void {
    this.deathSequenceTimer = 0;
    this.closeOverlays();
    this.ui.hideLevelUp();
    this.ui.hideChest();
    this.input.clearTouchInput();
    this.activeBanner = null;
    this.phase = victory ? 'victory' : 'gameover';

    if (victory) {
      this.hero.triggerAction('levelUp', 1.4);
      this.world.spawnLevelUpBurst?.(this.player.pos);
      this.audio.playSfx('victory');
      this.audio.setPhaseMusic('victory', 'morning');
    } else {
      if (this.hero.getCurrentState() !== 'death') {
        this.hero.triggerAction('death', 1.55);
      }
      this.audio.playSfx('gameover');
      this.audio.setPhaseMusic('gameover', this.world.getBiomePhase());
    }

    const saved = this.runCompleted
      ? this.meta.getSave()
      : this.meta.completeRun({
          victory,
          timeSec: this.runTimeSec,
          kills: this.player.kills,
          rupeesEarned: this.player.rupees,
        });
    this.runCompleted = true;

    const summary: RunSummaryData = {
      victory,
      timeSec: this.runTimeSec,
      kills: this.player.kills,
      level: this.player.level,
      rupeesEarned: this.player.rupees,
      totalBankedRupees: saved.rupees,
      biome: this.world.getBiomePhase(),
      weaponDamageStats: this.weapons.getDamageStats(Math.max(1, this.runTimeSec)),
    };
    this.ui.showRunSummary?.(summary);
  }

  public enterTitleScreen(): void {
    if (this.showcase.isActive()) {
      this.showcase.exit();
    }
    this.phase = 'title';
    this.runTimeSec = 0;
    this.hitStopTimer = 0;
    this.hitStopCooldown = 0;
    this.deathSequenceTimer = 0;
    this.xpChainCount = 0;
    this.xpChainTimer = 0;
    this.activeBossMeta = null;
    this.activeBanner = null;
    this.currentChoices = [];

    this.enemies.clearAll();
    this.pickups.clearAll();
    this.weapons.reset();
    this.world.reset?.();
    this.vfxLightPool.reset();
    this.postProcessing.resetOpticalEffects();
    this.waveDirector.reset();
    this.resetPlayerState();
    this.cachedRelics = this.progression.getRelicSlots();

    this.world.setBloodMoonIntensity(0);
    this.world.setBiomePhase('morning', true);
    this.world.setShowcaseLighting(false);
    this.bloodMoonIntensity = 0;
    this.enemies.setBloodMoonIntensity?.(0);
    this.hero.setBloodMoonIntensity?.(0);
    this.postProcessing.snapToBiome('morning', 0);
    this.syncSceneLightingAndFlashes();

    const gy = this.world.getGroundHeight(0, 0);
    this.player.pos.set(0, gy, 0);
    this.player.facingAngle = 0.25;
    this.hero.forceState(null);
    this.hero.setHitStopActive?.(false);
    this.cameraController.setDeathZoom(false);
    this.autoWeaponsEnabled = true;
    this.wavesEnabled = true;
    this.hero.setWeaponVisual('broadsword', false);
    this.hero.setTransform(this.player.pos, this.player.facingAngle);
    this.hero.setMovement(0, 0, false);
    this.hero.setHurtFlash(0);

    this.ui.hideLevelUp();
    this.ui.hideChest();
    this.closeOverlays();
    this.audio.setPhaseMusic('title', 'morning');
  }

  public startGame(): void {
    this.audio.unlock();
    this.audio.playSfx('uiClick');

    if (this.showcase.isActive()) {
      this.showcase.exit();
    }

    resetSeed();

    this.phase = 'playing';
    this.runCompleted = false;
    this.enemySeenScanAccum = 0;
    this.runTimeSec = 0;
    this.hitStopTimer = 0;
    this.hitStopCooldown = 0;
    this.deathSequenceTimer = 0;
    this.xpChainCount = 0;
    this.xpChainTimer = 0;
    this.dashTimer = 0;
    this.staminaRegenDelay = 0;
    this.hurtFlash = 0;
    this.activeBossMeta = null;
    this.activeBanner = null;
    this.currentChoices = [];

    this.enemies.clearAll();
    this.pickups.clearAll();
    this.world.reset?.();
    this.vfxLightPool.reset();
    this.postProcessing.resetOpticalEffects();
    this.waveDirector.reset();
    this.resetPlayerState();
    this.progression.reset(this.weapons);
    this.meta.unlockWeapon('broadsword');
    this.cachedRelics = this.progression.getRelicSlots();
    this.input.clearTransient();

    this.world.setBloodMoonIntensity(0);
    this.world.setBiomePhase('morning', true);
    this.world.setShowcaseLighting(false);
    this.bloodMoonIntensity = 0;
    this.enemies.setBloodMoonIntensity?.(0);
    this.hero.setBloodMoonIntensity?.(0);
    this.postProcessing.snapToBiome('morning', 0);
    this.syncSceneLightingAndFlashes();

    this.hero.forceState(null);
    this.hero.setHitStopActive?.(false);
    this.cameraController.setDeathZoom(false);
    this.autoWeaponsEnabled = true;
    this.wavesEnabled = true;
    this.hero.setWeaponVisual('broadsword', false);
    this.hero.setTransform(this.player.pos, this.player.facingAngle);
    this.hero.setMovement(0, 0, false);
    this.hero.setHurtFlash(0);

    this.pickups.spawnInitialProps(this.player.pos);

    this.ui.hideLevelUp();
    this.ui.hideChest();
    this.closeOverlays();
    this.showBanner('GREAT PLATEAU MORNING', 'Survive the wild echoes of Hyrule', '#e9c46a', 2.0);
    this.audio.setPhaseMusic('playing', 'morning');
  }

  public openShowcase(): void {
    this.audio.unlock();
    this.enemies.clearAll();
    this.pickups.clearAll();
    this.weapons.reset();
    this.vfxLightPool.reset();
    this.postProcessing.resetOpticalEffects();
    this.ui.hideLevelUp();
    this.ui.hideChest();
    this.closeOverlays();

    this.phase = 'showcase';
    this.deathSequenceTimer = 0;
    this.bloodMoonIntensity = 0;
    this.enemies.setBloodMoonIntensity?.(0);
    this.hero.setBloodMoonIntensity?.(0);
    this.postProcessing.snapToBiome('morning', 0);
    this.showcase.enter();
    this.syncSceneLightingAndFlashes();
    this.audio.setPhaseMusic('showcase', 'morning');
  }

  public setLowQuality(enabled: boolean): void {
    const next = Boolean(enabled);
    if (this.lowQuality === next) return;
    this.lowQuality = next;
    const dpr = Math.min(window.devicePixelRatio || 1, next ? 1.25 : 2);
    this.renderer.setPixelRatio(dpr);
    this.postProcessing.setLowQuality(next);
    this.vfxLightPool.setLowQuality(next);
    this.world.setPixelRatio?.(dpr);
    this.world.setLowQuality?.(next);
  }

  public setBiome(biome: BiomePhase, instant = true): void {
    const bm = biome === 'bloodmoon' ? 1.0 : 0.0;
    this.world.setBloodMoonIntensity(bm);
    this.world.setBiomePhase(biome, instant);
    if (instant) {
      this.bloodMoonIntensity = bm;
      this.enemies.setBloodMoonIntensity?.(bm);
      this.hero.setBloodMoonIntensity?.(bm);
      this.postProcessing.snapToBiome(biome, bm);
      this.syncSceneLightingAndFlashes();
    }
  }

  private syncSceneLightingAndFlashes(): void {
    const lit = this.world.getLightingSnapshot?.();
    if (lit) {
      this.hero.setLighting?.(lit.sunDir, lit.sunColor, lit.ambientColor, lit.rimColor);
      this.enemies.setLighting?.(lit.sunDir, lit.sunColor, lit.ambientColor);
    }
    this.world.setFlashLights?.(
      this.vfxLightPool.shaderLightPos,
      this.vfxLightPool.shaderLightCol,
    );
    this.hero.setFlashLights?.(
      this.vfxLightPool.shaderLightPos,
      this.vfxLightPool.shaderLightCol,
    );
  }

  public exitShowcase(): void {
    this.audio.playSfx('uiClick');
    this.showcase.exit();
    this.enterTitleScreen();
  }

  private handlePauseToggle(): void {
    if (this.activeOverlay === 'shrine') {
      this.closeShrine();
      return;
    }
    if (this.activeOverlay === 'codex') {
      this.closeCodex();
      return;
    }
    if (this.phase === 'playing') {
      this.phase = 'paused';
      this.input.clearTouchInput();
      this.audio.playSfx('uiClick');
    } else if (this.phase === 'paused') {
      this.resumeGame();
    }
  }

  public resumeGame(): void {
    if (this.phase === 'paused') {
      this.phase = 'playing';
      this.audio.playSfx('uiClick');
    }
  }

  private handleUpgradeHotkey(index: number): void {
    if (this.phase === 'levelup' && index >= 0 && index < this.currentChoices.length) {
      this.applyUpgradeChoice(this.currentChoices[index]);
    } else if (this.phase === 'chest') {
      this.closeChestModal();
    }
  }

  private showBanner(title: string, subtitle?: string, accent?: string, duration = 2.0): void {
    const clampedDuration = Math.min(2.2, Math.max(1.6, duration));
    this.activeBanner = { title, subtitle, accent, timer: clampedDuration };
    this.ui.showBanner(title, subtitle, accent, clampedDuration);
  }

  private triggerLevelUpFlow(): void {
    this.player.level += 1;
    this.player.xpToNext = this.progression.getXpForNextLevel(this.player.level);
    this.player.hp = Math.min(this.player.maxHp, this.player.hp + 10);

    this.currentChoices = this.progression.generateChoices(3);
    this.phase = 'levelup';

    this.hero.triggerAction('levelUp', 0.9);
    this.world.spawnLevelUpBurst?.(this.player.pos);
    this.cameraController.pulseFov(-3.5, -1.2);
    this.audio.playSfx('levelUp');
    this.ui.triggerScreenFlash('#ffd966', 0.22, 0.35);
    this.ui.showLevelUp(this.currentChoices, this.player.level);
  }

  private applyUpgradeChoice(choice: UpgradeChoice): void {
    if (this.phase !== 'levelup') return;
    const { isEvolution, healed } = this.progression.applyChoice(choice, this.player, this.weapons);
    this.cachedRelics = this.progression.getRelicSlots();

    if (choice.weaponId) {
      this.meta.unlockWeapon(choice.weaponId);
      if (isEvolution) {
        this.meta.unlockEvolution(choice.weaponId);
      }
    }

    if (choice.weaponId && isEvolution) {
      this.hero.setWeaponVisual(choice.weaponId, true);
      this.audio.playSfx('evolution');
      this.showBanner(
        `WEAPON EVOLVED: ${WEAPON_META[choice.weaponId].evolvedName.toUpperCase()}`,
        'Ancient Champion power awakens!',
        '#ffd966',
        2.2,
      );
      this.ui.triggerScreenFlash('#ffe066', 0.38, 0.45);
    } else {
      this.audio.playSfx('uiClick');
    }

    if (healed > 0) {
      this.tempDmgPos.copy(this.player.pos);
      this.tempDmgPos.y += 1.9;
      this.scratchDmgEvt.worldPos = this.tempDmgPos;
      this.scratchDmgEvt.amount = Math.round(healed);
      this.scratchDmgEvt.isCrit = false;
      this.scratchDmgEvt.isHeal = true;
      this.scratchDmgEvt.color = '#56e39f';
      this.emitDamageNumber(this.scratchDmgEvt);
    }

    this.currentChoices = [];
    this.ui.hideLevelUp();
    this.phase = 'playing';

    // Handle multi-level XP overflow cleanly
    if (this.player.xp >= this.player.xpToNext) {
      this.player.xp -= this.player.xpToNext;
      this.triggerLevelUpFlow();
    }
  }

  private openShrineChest(): void {
    const { choice, bonusRupees } = this.progression.generateChestReward();
    const { isEvolution } = this.progression.applyChoice(choice, this.player, this.weapons);
    this.cachedRelics = this.progression.getRelicSlots();
    const scaledBonusRupees = Math.round(bonusRupees * this.meta.getRupeeMultiplier());
    this.player.rupees += scaledBonusRupees;

    if (choice.weaponId) {
      this.meta.unlockWeapon(choice.weaponId);
      if (isEvolution) {
        this.meta.unlockEvolution(choice.weaponId);
        this.hero.setWeaponVisual(choice.weaponId, true);
      }
    }

    this.phase = 'chest';
    this.audio.playSfx(isEvolution ? 'evolution' : 'chestOpen');
    this.hero.triggerAction('levelUp', 0.9);
    this.world.spawnLevelUpBurst?.(this.player.pos);
    this.ui.triggerScreenFlash('#ffd966', 0.32, 0.4);
    this.ui.showChest(choice, scaledBonusRupees);
  }

  private closeChestModal(): void {
    if (this.phase !== 'chest') return;
    this.audio.playSfx('uiClick');
    this.ui.hideChest();
    this.phase = 'playing';
  }

  private projectWorldToScreen(
    worldPos: THREE.Vector3,
    out: { x: number; y: number; visible: boolean },
  ): void {
    this.tempProjVec3.copy(worldPos).project(this.cameraController.camera);
    out.visible = this.tempProjVec3.z >= -1 && this.tempProjVec3.z <= 1;
    out.x = (this.tempProjVec3.x * 0.5 + 0.5) * window.innerWidth;
    out.y = (-this.tempProjVec3.y * 0.5 + 0.5) * window.innerHeight;
  }

  private emitDamageNumber(evt: DamageNumberEvent): void {
    this.projectWorldToScreen(evt.worldPos, this.scratchScreenPos);
    if (this.scratchScreenPos.visible) {
      this.ui.spawnDamageNumber(evt, this.scratchScreenPos);
    }
  }

  private triggerHitStop(durationSec: number, bypassCooldown = false): void {
    if (!bypassCooldown && this.hitStopCooldown > 0) return;
    // 3-5 frames at 60fps (0.050-0.083 s), gated by 0.22 s re-trigger cooldown so swarms stay snappy
    const clamped = Math.max(0.05, Math.min(0.083, durationSec));
    this.hitStopTimer = Math.max(this.hitStopTimer, clamped);
    this.hitStopCooldown = 0.22;
  }

  private handleEnemyKilled(enemy: EnemyInstance): void {
    this.player.kills += 1;
    this.meta.recordEnemyKill(enemy.kind);
    this.pickups.spawnXpForEnemy(enemy.pos, enemy.xpValue);

    const isChuchu =
      enemy.kind === 'chuchuBlue' ||
      enemy.kind === 'chuchuFire' ||
      enemy.kind === 'chuchuElectric';

    // Hit-stop on kills (3-5 frames) + crisp calibrated camera punch
    this.triggerHitStop(enemy.isBoss ? 0.082 : enemy.isElite ? 0.068 : 0.054, enemy.isBoss);
    this.cameraController.addShake(enemy.isBoss ? 0.92 : enemy.isElite ? 0.62 : 0.34);

    // EnemyManager owns anticipation -> pop -> feathered radial puff ring + Chuchu jelly splat
    this.audio.playSfx(isChuchu ? 'chuchuPop' : 'enemyDeath', 0.14);

    if (enemy.isElite || enemy.isBoss) {
      this.pickups.spawnPickup('chest', enemy.pos, 0, 0);
      if (enemy.isBoss) {
        this.activeBossMeta = null;
        this.showBanner('ANCIENT FOE VANQUISHED!', 'Claim the Shrine Treasure Chest!', '#ffd966', 2.2);
      }
    }
  }

  private updatePlayerMovement(dt: number): void {
    if (this.input.isMouseFollowEnabled()) {
      this.projectWorldToScreen(this.player.pos, this.scratchScreenPos);
      this.input.getMoveVector(this.moveInput, this.scratchScreenPos.x, this.scratchScreenPos.y);
    } else {
      this.input.getMoveVector(this.moveInput);
    }

    // Cooldowns & timers
    this.player.dashCooldown = Math.max(0, this.player.dashCooldown - dt);
    this.player.invulnTimer = Math.max(0, this.player.invulnTimer - dt);
    this.hurtFlash = Math.max(0, this.hurtFlash - dt * 3.8);
    this.hero.setHurtFlash(this.hurtFlash);

    // Trigger Wind Dash
    if (this.input.consumeDashPressed()) {
      if (!this.player.isDashing && this.player.dashCooldown <= 0 && this.player.stamina >= DASH_COST) {
        this.player.isDashing = true;
        this.dashTimer = DASH_DURATION;
        this.player.dashCooldown = DASH_COOLDOWN;
        this.player.invulnTimer = Math.max(this.player.invulnTimer, DASH_DURATION + 0.08);
        this.player.stamina = Math.max(0, this.player.stamina - DASH_COST);
        this.staminaRegenDelay = 0.45;

        if (this.moveInput.lengthSq() > 0.01) {
          this.dashDir.set(this.moveInput.x, 0, this.moveInput.y).normalize();
        } else {
          this.dashDir.set(Math.sin(this.player.facingAngle), 0, Math.cos(this.player.facingAngle)).normalize();
        }

        this.hero.triggerAction('dash', DASH_DURATION);
        this.weapons.triggerDashBurst(this.player);
        this.world.spawnFootstepDust?.(this.player.pos);
        this.cameraController.pulseFov(4.6, -0.7);
        this.audio.playSfx('dash');
      }
    }

    // Stamina regeneration
    if (this.staminaRegenDelay > 0) {
      this.staminaRegenDelay = Math.max(0, this.staminaRegenDelay - dt);
    } else if (!this.player.isDashing) {
      const staminaVesselLvl = this.progression.getRelicLevel('staminaVessel');
      const regenRate = 30 * (1 + staminaVesselLvl * 0.22);
      this.player.stamina = Math.min(this.player.maxStamina, this.player.stamina + regenRate * dt);
    }

    const prevFacing = this.player.facingAngle;
    const isMoving = this.moveInput.lengthSq() > 0.002;
    const isSprinting = isMoving && this.input.isSprintHeld() && this.player.stamina > 8;

    if (this.player.isDashing) {
      this.dashTimer -= dt;
      const dashSpeed = this.player.moveSpeed * 2.55;
      this.player.vel.set(this.dashDir.x * dashSpeed, 0, this.dashDir.z * dashSpeed);
      this.player.facingAngle = Math.atan2(this.dashDir.x, this.dashDir.z);
      if (this.dashTimer <= 0) {
        this.player.isDashing = false;
      }
    } else {
      const sprintMult = isSprinting ? 1.24 : 1.0;
      if (isSprinting) {
        this.player.stamina = Math.max(0, this.player.stamina - 14 * dt);
        this.staminaRegenDelay = 0.35;
      }
      const targetVx = this.moveInput.x * this.player.moveSpeed * sprintMult;
      const targetVz = this.moveInput.y * this.player.moveSpeed * sprintMult;
      const accel = isMoving ? 15.0 : 12.5;
      const blend = 1 - Math.exp(-dt * accel);
      this.player.vel.x += (targetVx - this.player.vel.x) * blend;
      this.player.vel.z += (targetVz - this.player.vel.z) * blend;

      if (isMoving) {
        const desiredAngle = Math.atan2(this.moveInput.x, this.moveInput.y);
        let diff = desiredAngle - this.player.facingAngle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.player.facingAngle += diff * (1 - Math.exp(-dt * 14));
      }
    }

    // Integrate position
    this.player.pos.x += this.player.vel.x * dt;
    this.player.pos.z += this.player.vel.z * dt;

    // Resolve smooth obstacle collisions
    const obstacles = this.world.getObstacles();
    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      const dx = this.player.pos.x - obs.x;
      const dz = this.player.pos.z - obs.z;
      const minDist = obs.radius + PLAYER_RADIUS;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist && distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        const push = minDist - dist;
        this.player.pos.x += (dx / dist) * push;
        this.player.pos.z += (dz / dist) * push;
      }
    }

    // Soft circular Hyrule Field boundary
    const radialDist = Math.hypot(this.player.pos.x, this.player.pos.z);
    if (radialDist > ARENA_RADIUS) {
      const s = ARENA_RADIUS / radialDist;
      this.player.pos.x *= s;
      this.player.pos.z *= s;
    }

    // Ground to rolling terrain
    this.player.pos.y = this.world.getGroundHeight(this.player.pos.x, this.player.pos.z);

    // Compute normalized speed & turnRate for expressive banking & gait blending
    const horizSpeed = Math.hypot(this.player.vel.x, this.player.vel.z);
    const speedNorm = THREE.MathUtils.clamp(horizSpeed / Math.max(this.player.moveSpeed, 1), 0, 1.35);

    let dAngle = this.player.facingAngle - prevFacing;
    while (dAngle > Math.PI) dAngle -= Math.PI * 2;
    while (dAngle < -Math.PI) dAngle += Math.PI * 2;
    const turnRate = THREE.MathUtils.clamp(dAngle / Math.max(dt, 0.008), -4.0, 4.0);

    this.hero.setTransform(this.player.pos, this.player.facingAngle);
    this.hero.setMovement(speedNorm, turnRate, isSprinting || this.player.isDashing);
  }

  private buildHudSnapshot(): HudSnapshot {
    const boss = this.enemies.getActiveBoss();
    if (boss) {
      this.hudBossBuf.name =
        this.activeBossMeta?.name ??
        (boss.kind === 'guardian' ? 'ANCIENT STALKER GUARDIAN' : 'HINOX');
      this.hudBossBuf.subtitle = this.activeBossMeta?.subtitle;
      this.hudBossBuf.hp = Math.max(0, Math.ceil(boss.hp));
      this.hudBossBuf.maxHp = Math.ceil(boss.maxHp);
      this.hudSnapshot.activeBoss = this.hudBossBuf;
    } else {
      this.hudSnapshot.activeBoss = null;
    }

    this.tempVec3.copy(this.player.pos);
    this.tempVec3.y += 1.55;
    this.projectWorldToScreen(this.tempVec3, this.scratchHeroScreenPos);

    const pOut = this.hudSnapshot.player;
    pOut.hp = Math.max(0, Math.ceil(this.player.hp));
    pOut.maxHp = Math.ceil(this.player.maxHp);
    pOut.xp = Math.floor(this.player.xp);
    pOut.xpToNext = Math.ceil(this.player.xpToNext);
    pOut.level = this.player.level;
    pOut.stamina = this.player.stamina;
    pOut.maxStamina = this.player.maxStamina;
    pOut.isDashing = this.player.isDashing;
    pOut.kills = this.player.kills;
    pOut.rupees = this.player.rupees;
    pOut.might = this.player.might;
    pOut.moveSpeed = this.player.moveSpeed;
    pOut.cooldownMult = this.player.cooldownMult;
    pOut.areaMult = this.player.areaMult;
    pOut.pickupRadius = this.player.pickupRadius;

    this.hudSnapshot.phase = this.phase;
    this.hudSnapshot.biome = this.world.getBiomePhase();
    this.hudSnapshot.timeSec = this.runTimeSec;
    this.hudSnapshot.weapons = this.weapons.getWeaponStates();
    this.hudSnapshot.relics = this.cachedRelics;

    if (this.activeBanner) {
      this.hudBannerBuf.title = this.activeBanner.title;
      this.hudBannerBuf.subtitle = this.activeBanner.subtitle;
      this.hudBannerBuf.accent = this.activeBanner.accent;
      this.hudSnapshot.waveBanner = this.hudBannerBuf;
    } else {
      this.hudSnapshot.waveBanner = null;
    }

    this.hudSnapshot.weaponDamageStats =
      this.phase === 'gameover' || this.phase === 'victory'
        ? this.weapons.getDamageStats(Math.max(1, this.runTimeSec))
        : this.emptyDamageStats;
    this.hudSnapshot.muted = this.audio.isMuted();
    this.hudSnapshot.mouseFollow = this.input.isMouseFollowEnabled();
    this.hudSnapshot.lowQuality = this.lowQuality;
    this.hudSnapshot.bloodMoonActive =
      this.waveDirector.isBloodMoonActive() || this.world.getBiomePhase() === 'bloodmoon';
    this.hudSnapshot.showcaseState =
      this.phase === 'showcase' ? this.showcase.getCurrentState() : undefined;
    this.hudSnapshot.showcaseAutoCycle =
      this.phase === 'showcase' ? this.showcase.isAutoCycle() : undefined;
    this.hudSnapshot.showcaseAngleDeg =
      this.phase === 'showcase' ? this.showcase.getAngleDeg() : undefined;

    return this.hudSnapshot;
  }

  private loop(now: number): void {
    this.rafId = requestAnimationFrame(this.onRafBound);

    const frameDeltaMs = now - this.lastFrameTime;
    const rawDt = Math.min(frameDeltaMs / 1000, 0.05);
    this.lastFrameTime = now;
    this.elapsedTotal += rawDt;

    if (frameDeltaMs > 0 && frameDeltaMs < 5000) {
      this.fpsWindowFrames += 1;
      this.fpsWindowMs += frameDeltaMs;
      if (this.fpsWindowMs >= 500) {
        const measured = (this.fpsWindowFrames * 1000) / this.fpsWindowMs;
        this.fps = this.fpsHasWindow ? this.fps * 0.3 + measured * 0.7 : measured;
        this.fpsHasWindow = true;
        this.fpsWindowFrames = 0;
        this.fpsWindowMs = 0;
      } else if (!this.fpsHasWindow) {
        this.fps = (this.fpsWindowFrames * 1000) / this.fpsWindowMs;
      }
    }

    // Active banner decay
    if (this.activeBanner) {
      this.activeBanner.timer -= rawDt;
      if (this.activeBanner.timer <= 0) {
        this.activeBanner = null;
      }
    }

    if (this.phase === 'showcase') {
      const { heroPos, cameraParams } = this.showcase.update(rawDt, this.elapsedTotal);
      this.world.update(rawDt, this.elapsedTotal, heroPos);
      this.cameraController.update(
        rawDt,
        this.elapsedTotal,
        'showcase',
        heroPos,
        this.player.vel,
        false,
        cameraParams,
      );
    } else if (this.phase === 'title') {
      const gy = this.world.getGroundHeight(0, 0);
      this.player.pos.set(0, gy, 0);
      this.hero.setTransform(this.player.pos, 0.25);
      this.hero.setMovement(0, 0, false);
      this.hero.update(rawDt, this.elapsedTotal, this.world.getWindDirection());
      this.world.update(rawDt, this.elapsedTotal, this.player.pos);
      this.cameraController.update(
        rawDt,
        this.elapsedTotal,
        'title',
        this.player.pos,
        this.player.vel,
        false,
      );
    } else if (this.phase === 'playing') {
      // Tick hit-stop re-trigger cooldown and XP pickup chain timeout in real time
      if (this.hitStopCooldown > 0) {
        this.hitStopCooldown = Math.max(0, this.hitStopCooldown - rawDt);
      }
      if (this.xpChainTimer > 0) {
        this.xpChainTimer -= rawDt;
        if (this.xpChainTimer <= 0) {
          this.xpChainTimer = 0;
          this.xpChainCount = 0;
        }
      }

      // Death sequence beat: 1.45s dramatic collapse before GameOver modal
      if (this.deathSequenceTimer > 0) {
        this.deathSequenceTimer = Math.max(0, this.deathSequenceTimer - rawDt);
        this.hero.setHitStopActive?.(false);
        this.hurtFlash = Math.max(0, this.hurtFlash - rawDt * 2.2);
        this.hero.setHurtFlash(this.hurtFlash);
        this.hero.setMovement(0, 0, false);

        const deathWorldDt = rawDt * 0.15;
        this.enemies.update(
          deathWorldDt,
          this.elapsedTotal,
          this.player.pos,
          PLAYER_RADIUS,
          this.enemyCallbacks,
        );
        this.hero.update(rawDt, this.elapsedTotal, this.world.getWindDirection());
        this.world.update(deathWorldDt, this.elapsedTotal, this.player.pos);
        this.cameraController.update(
          rawDt,
          this.elapsedTotal,
          'playing',
          this.player.pos,
          this.player.vel,
          false,
          undefined,
          this.enemies.getActiveCount(),
        );

        if (this.deathSequenceTimer <= 0) {
          this.finishRun(false);
        }
      } else {
        // Micro hit-stop freeze for impactful crits & kills (3-5 frames):
        // Scale simulation delta to 0.05x while keeping secondary springs, camera shake, and VFX live.
        const inHitStop = this.hitStopTimer > 0;
        if (inHitStop) {
          this.hitStopTimer = Math.max(0, this.hitStopTimer - rawDt);
        }
        this.hero.setHitStopActive?.(inHitStop);
        const simDt = inHitStop ? rawDt * 0.05 : rawDt;

        this.runTimeSec += simDt;

        // Victory check at 10:00
        if (this.runTimeSec >= VICTORY_TIME_SEC) {
          this.finishRun(true);
        } else {
          this.updatePlayerMovement(simDt);

          // Wave pacing & biome progression
          if (this.wavesEnabled) {
            this.waveDirector.update(
              simDt,
              this.runTimeSec,
              this.player.pos,
              this.enemies,
              this.getGroundHeightBound,
              this.waveCallbacks,
            );
          }

          // Periodically record encountered enemy species in the Codex (zero-alloc, throttled)
          this.enemySeenScanAccum += simDt;
          if (this.enemySeenScanAccum >= 0.5) {
            this.enemySeenScanAccum = 0;
            const activeEnemies = this.enemies.getEnemies();
            for (let i = 0; i < activeEnemies.length; i++) {
              if (activeEnemies[i].alive) {
                this.meta.recordEnemySeen(activeEnemies[i].kind);
              }
            }
          }

          // Adaptive music intensity based on enemy count, wave time, Blood Moon & active boss
          const activeCount = this.enemies.getActiveCount();
          const hasBoss = this.enemies.getActiveBoss() !== null;
          const isBloodMoon =
            this.waveDirector.isBloodMoonActive() || this.world.getBiomePhase() === 'bloodmoon';
          const swarmPressure = THREE.MathUtils.clamp(activeCount / 55, 0, 0.65);
          const timePressure = THREE.MathUtils.clamp(this.runTimeSec / 360, 0, 0.25);
          const intensity = THREE.MathUtils.clamp(
            swarmPressure + timePressure + (hasBoss ? 0.35 : 0) + (isBloodMoon ? 0.28 : 0),
            0,
            1,
          );
          this.audio.setMusicIntensity?.(intensity);

          // Auto-weapons update (zero-alloc hoisted callbacks)
          if (this.autoWeaponsEnabled) {
            this.weapons.update(
              simDt,
              this.elapsedTotal,
              this.player,
              this.enemies,
              this.weaponCallbacks,
            );
          }

          // Enemies update (zero-alloc hoisted callbacks)
          this.enemies.update(
            simDt,
            this.elapsedTotal,
            this.player.pos,
            PLAYER_RADIUS,
            this.enemyCallbacks,
          );

          // Pickups & destructible Hyrule clay pots/barrels (zero-alloc hoisted callbacks)
          this.pickups.update(
            simDt,
            this.elapsedTotal,
            this.player.pos,
            this.player.pickupRadius,
            this.player.isDashing,
            this.pickupCallbacks,
          );

          // Update hero rig/animator (full rawDt keeps secondary springs & contact hold live during hit-stop),
          // world grass/sky/particles (simDt), and camera (full rawDt)
          this.hero.update(rawDt, this.elapsedTotal, this.world.getWindDirection());
          this.world.update(simDt, this.elapsedTotal, this.player.pos);
          this.cameraController.update(
            rawDt,
            this.elapsedTotal,
            this.phase,
            this.player.pos,
            this.player.vel,
            this.player.isDashing,
            undefined,
            this.enemies.getActiveCount(),
          );
        }
      }
    } else {
      // Paused, Level-Up, Chest, GameOver, Victory: keep living world subtle & camera poised
      this.hero.setHitStopActive?.(false);
      const heroDt = this.phase === 'gameover' || this.phase === 'victory' ? rawDt : rawDt * 0.35;
      this.hero.update(heroDt, this.elapsedTotal, this.world.getWindDirection());
      this.world.update(rawDt * 0.25, this.elapsedTotal, this.player.pos);
      this.cameraController.update(
        rawDt,
        this.elapsedTotal,
        this.phase,
        this.player.pos,
        this.player.vel,
        false,
        undefined,
        this.enemies.getActiveCount(),
      );
    }

    const activeBiome = this.world.getBiomePhase();
    const targetBloodMoon =
      this.phase === 'showcase'
        ? 0
        : this.waveDirector.isBloodMoonActive() || activeBiome === 'bloodmoon'
          ? 1
          : 0;
    const bmRate = 1 - Math.exp(-Math.min(rawDt, 0.1) * 2.2);
    this.bloodMoonIntensity += (targetBloodMoon - this.bloodMoonIntensity) * bmRate;

    this.enemies.setBloodMoonIntensity?.(this.bloodMoonIntensity);
    this.hero.setBloodMoonIntensity?.(this.bloodMoonIntensity);
    this.vfxLightPool.update(rawDt);
    this.syncSceneLightingAndFlashes();
    this.postProcessing.update(rawDt, activeBiome, this.bloodMoonIntensity);

    // Low-HP audio heartbeat state (active strictly when hp/maxHp <= 0.30 during active gameplay)
    const hpRatio = this.player.maxHp > 0 ? this.player.hp / this.player.maxHp : 1;
    const lowHpActive = this.phase === 'playing' && this.player.hp > 0 && hpRatio <= 0.3;
    this.audio.setLowHpHeartbeat?.(lowHpActive, hpRatio);

    this.audio.update(rawDt);
    this.ui.update(this.buildHudSnapshot(), rawDt);
    this.postProcessing.render(rawDt);
  }

  private handleResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, this.lowQuality ? 1.25 : 2);
    this.renderer.setPixelRatio(dpr);
    this.world.setPixelRatio?.(dpr);
    this.postProcessing.setSize(w, h);
    this.cameraController.resize(w, h);
  }

  private installDebugApi(): void {
    window.__game = {
      startGame: () => this.startGame(),
      openShowcase: () => this.openShowcase(),
      exitShowcase: () => this.exitShowcase(),
      openShrine: () => this.openShrine(),
      openCodex: () => this.openCodex(),
      closeOverlays: () => this.closeOverlays(),
      grantRupees: (amount: number) => {
        const total = this.meta.grantRupees(amount);
        if (this.activeOverlay === 'shrine') {
          this.ui.showShrine?.(this.meta.getSave(), this.meta.getUpgradeDefs());
        }
        return total;
      },
      purchaseUpgrade: (id: MetaUpgradeId) => this.purchaseMetaUpgrade(id),
      getMetaState: () => this.meta.getSave(),
      spawnMiniBoss: (kind: 'hinox' | 'guardian' = 'hinox') => {
        if (this.phase !== 'playing') return;
        this.meta.recordEnemySeen(kind);
        this.waveDirector.spawnMiniBoss(
          kind,
          this.player.pos,
          this.enemies,
          this.getGroundHeightBound,
          this.waveCallbacks,
        );
      },
      triggerVictory: () => {
        this.finishRun(true);
      },
      triggerGameOver: () => {
        this.finishRun(false);
      },
      triggerLevelUp: () => {
        if (this.phase === 'playing') {
          this.triggerLevelUpFlow();
        }
      },
      selectUpgrade: (index = 0) => {
        if (this.phase === 'levelup' && this.currentChoices[index]) {
          this.applyUpgradeChoice(this.currentChoices[index]);
        }
      },
      openChest: () => {
        if (this.phase === 'playing') {
          this.openShrineChest();
        }
      },
      spawnWave: (kind: EnemyKind) => {
        if (this.phase !== 'playing') return;
        this.meta.recordEnemySeen(kind);
        this.waveDirector.spawnCustomWave(
          kind,
          this.player.pos,
          this.enemies,
          this.getGroundHeightBound,
          this.waveCallbacks,
        );
      },
      spawnSwarmCount: (targetCount: number): number => {
        const goal = Math.max(0, Math.floor(targetCount));
        if (this.phase !== 'playing' || goal <= 0) {
          return this.enemies.getActiveCount();
        }
        const maxArena = ARENA_RADIUS - 3;
        const maxAttempts = goal * 2 + 64;
        let idx = 0;
        while (this.enemies.getActiveCount() < goal && idx < maxAttempts) {
          const entry = SWARM_BENCHMARK_ROSTER[idx % SWARM_BENCHMARK_ROSTER.length];
          const ringFrac = ((idx % 60) + 0.5) / 60;
          const dist = 8.5 + Math.sqrt(ringFrac) * 19.5 + (rng() - 0.5) * 1.4;
          const angle = idx * GOLDEN_ANGLE + (rng() - 0.5) * 0.22;
          let sx = this.player.pos.x + Math.cos(angle) * dist;
          let sz = this.player.pos.z + Math.sin(angle) * dist;
          const rSq = sx * sx + sz * sz;
          if (rSq > maxArena * maxArena) {
            const scale = maxArena / Math.sqrt(rSq);
            sx *= scale;
            sz *= scale;
          }
          const sy = this.world.getGroundHeight(sx, sz);
          this.tempSwarmPos.set(sx, sy, sz);
          const before = this.enemies.getActiveCount();
          this.enemies.spawnEnemy(
            entry.kind,
            this.tempSwarmPos,
            entry.isElite ? { isElite: true, hpMult: 1.4 } : undefined,
          );
          idx++;
          if (this.enemies.getActiveCount() === before && idx > goal + 16) {
            break;
          }
        }
        return this.enemies.getActiveCount();
      },
      triggerBloodMoon: () => {
        if (this.phase !== 'playing') return;
        this.waveDirector.forceBloodMoon({
          onBanner: (t, s, a, d) => this.showBanner(t, s, a, d),
          onBiomeChange: (b) => {
            this.world.setBloodMoonIntensity(b === 'bloodmoon' ? 1.0 : 0);
            this.world.setBiomePhase(b);
            this.audio.setPhaseMusic('playing', b);
          },
          onBloodMoonStart: () => {
            this.audio.playSfx('bloodMoon');
            this.ui.triggerScreenFlash('#c9184a', 0.35, 0.6);
          },
          onBossSpawn: () => {},
        });
      },
      setPlayerInvulnerable: (enabled: boolean) => {
        this.debugInvulnerable = enabled;
      },
      setSeed: (seed: number) => {
        setSeed(seed);
      },
      setLowQuality: (enabled: boolean) => {
        this.setLowQuality(enabled);
      },
      setBiome: (biome: BiomePhase) => {
        this.setBiome(biome, true);
      },
      equipShowcaseKit: (evolved = true) => {
        const ids = Object.keys(WEAPON_META) as WeaponId[];
        for (let i = 0; i < ids.length; i++) {
          const id = ids[i];
          this.weapons.setWeaponLevel(id, WEAPON_META[id].maxLevel, evolved);
        }
        this.player.areaMult = Math.max(this.player.areaMult, 1.15);
        this.player.cooldownMult = Math.min(this.player.cooldownMult, 0.72);
        this.player.might = Math.max(this.player.might, 1.6);
      },
      triggerVfxBurst: () => {
        this.weapons.triggerDashBurst(this.player);
        this.world.spawnLevelUpBurst?.(this.player.pos);
        this.vfxLightPool.spawnFlash(
          this.player.pos.x,
          this.player.pos.y + 1.5,
          this.player.pos.z,
          0x38e8ff,
          15,
          15,
          0.36,
        );
        this.postProcessing.triggerShockwave(this.player.pos, 0.92, 0.38);
      },
      setReducedMotion: (enabled: boolean) => {
        this.postProcessing.setReducedMotion(enabled);
      },
      setAnimQaCamera: (enabled: boolean, dist?: number, height?: number, angleDeg?: number) => {
        this.cameraController.setAnimQaCamera(enabled, dist, height, angleDeg);
      },
      setAutoWeaponsEnabled: (enabled: boolean) => {
        this.autoWeaponsEnabled = Boolean(enabled);
      },
      setWavesEnabled: (enabled: boolean) => {
        this.wavesEnabled = Boolean(enabled);
      },
      clearEnemies: () => {
        this.enemies.clearAll();
      },
      spawnAnimTarget: (kind: EnemyKind, offsetX: number, offsetZ: number) => {
        if (this.phase !== 'playing') return;
        const sx = this.player.pos.x + offsetX;
        const sz = this.player.pos.z + offsetZ;
        const sy = this.world.getGroundHeight(sx, sz);
        this.tempSwarmPos.set(sx, sy, sz);
        this.enemies.spawnEnemy(kind, this.tempSwarmPos);
      },
      triggerHeroAction: (state: HeroAnimState, duration?: number) => {
        this.hero.triggerAction(state, duration);
      },
      triggerHeroHit: (worldDirX: number, worldDirZ: number) => {
        const len = Math.hypot(worldDirX, worldDirZ);
        const wx = len > 1e-5 ? worldDirX / len : 0;
        const wz = len > 1e-5 ? worldDirZ / len : 1;
        const c = Math.cos(-this.player.facingAngle);
        const s = Math.sin(-this.player.facingAngle);
        const localX = wx * c + wz * s;
        const localZ = -wx * s + wz * c;
        this.hurtFlash = 1.0;
        this.hero.setHurtFlash(1.0);
        if (this.hero.triggerDirectionalHurt) {
          this.hero.triggerDirectionalHurt(localX, localZ, 0.42);
        } else {
          this.hero.triggerAction('hurt', 0.42);
        }
      },
      triggerHeroDeath: () => {
        if (this.phase === 'playing') {
          this.player.hp = 0;
          this.beginDeathSequence();
        } else {
          this.cameraController.setDeathZoom(true);
          this.hero.triggerAction('death', 1.55);
        }
      },
      spawnAnimSwarm: (): number => {
        if (this.phase !== 'playing') return 0;
        this.enemies.clearAll();
        const roster: EnemyKind[] = [
          'chuchuBlue', 'boko', 'keese', 'stalknight',
          'chuchuBlue', 'boko', 'keese', 'stalknight',
          'chuchuFire', 'boko', 'keese', 'stalknight',
          'chuchuBlue', 'boko', 'keese', 'stalknight',
          'chuchuBlue', 'boko', 'keese', 'stalknight',
          'chuchuFire', 'boko', 'keese', 'chuchuBlue',
        ];
        const maxArena = ARENA_RADIUS - 3;
        for (let i = 0; i < roster.length; i++) {
          const dist = 5.5 + (((i * 7) % 12) / 11) * 5.5;
          const angle = i * GOLDEN_ANGLE;
          let sx = this.player.pos.x + Math.cos(angle) * dist;
          let sz = this.player.pos.z + Math.sin(angle) * dist;
          const rSq = sx * sx + sz * sz;
          if (rSq > maxArena * maxArena) {
            const scale = maxArena / Math.sqrt(rSq);
            sx *= scale;
            sz *= scale;
          }
          const sy = this.world.getGroundHeight(sx, sz);
          this.tempSwarmPos.set(sx, sy, sz);
          this.enemies.spawnEnemy(roster[i], this.tempSwarmPos);
        }
        return this.enemies.getActiveCount();
      },
      getAnimState: () => this.hero.getDebugAnimState?.() ?? null,
      getState: () => {
        const boss = this.enemies.getActiveBoss();
        return {
          phase: this.phase,
          biome: this.world.getBiomePhase(),
          timeSec: +this.runTimeSec.toFixed(2),
          player: {
            x: +this.player.pos.x.toFixed(2),
            y: +this.player.pos.y.toFixed(2),
            z: +this.player.pos.z.toFixed(2),
            hp: Math.ceil(this.player.hp),
            maxHp: Math.ceil(this.player.maxHp),
            level: this.player.level,
            xp: Math.floor(this.player.xp),
            xpToNext: Math.ceil(this.player.xpToNext),
            stamina: Math.round(this.player.stamina),
            kills: this.player.kills,
            rupees: this.player.rupees,
          },
          enemyCount: this.enemies.getActiveCount(),
          activeBoss: boss
            ? {
                name: this.activeBossMeta?.name ?? boss.kind,
                hp: Math.ceil(boss.hp),
                maxHp: Math.ceil(boss.maxHp),
              }
            : null,
          weapons: this.weapons.getWeaponStates().map((w) => ({
            id: w.id,
            level: w.level,
            evolved: w.evolved,
          })),
          relics: this.progression.getRelicSlots().map((r) => ({
            id: r.id,
            level: r.level,
          })),
          bloodMoonActive:
            this.waveDirector.isBloodMoonActive() || this.world.getBiomePhase() === 'bloodmoon',
          lowQuality: this.lowQuality,
          seed: getSeed(),
          fps: +this.fps.toFixed(1),
          drawCalls: this.renderer.info.render.calls,
          triangles: this.renderer.info.render.triangles,
          geometries: this.renderer.info.memory.geometries,
          textures: this.renderer.info.memory.textures,
        };
      },
    };
  }

  public dispose(): void {
    this.meta.flush();
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResizeBound);
    this.input.dispose();
    this.pickups.dispose();
    this.weapons.dispose();
    this.enemies.dispose();
    this.hero.dispose();
    this.world.dispose();
    this.audio.dispose();
    this.ui.dispose();
    this.vfxLightPool.dispose();
    disposeSharedVfxAtlas();
    this.postProcessing.dispose();
    this.renderer.dispose();
  }
}
