import './styles.css';
import {
  ENEMY_CODEX_META,
  HERO_ANIM_STATES,
  RELIC_META,
  WEAPON_META,
  type BiomePhase,
  type DamageNumberEvent,
  type EnemyKind,
  type GamePhase,
  type HeroAnimState,
  type HudSnapshot,
  type IUIManager,
  type MetaSaveData,
  type MetaUpgradeDef,
  type MetaUpgradeId,
  type RunSummaryData,
  type UICallbacks,
  type UpgradeChoice,
  type WeaponId,
} from '../types';
import {
  CHEST_EMBLEM_SVG,
  getUpgradeIcon,
  heartSvg,
  PAUSE_ICON,
  RELIC_ICONS,
  RUPEE_ICON,
  SHEIKAH_CORNERS,
  SKULL_ICON,
  SOUND_OFF_ICON,
  SOUND_ON_ICON,
  TITLE_EMBLEM_SVG,
  WEAPON_ICONS,
} from './icons';
import { rng } from '../utils/rng';

type DamagePopupKind = 'damage' | 'heal' | 'playerHurt';

interface PooledDamageNumber {
  el: HTMLDivElement;
  textEl: HTMLSpanElement;
  active: boolean;
  age: number;
  duration: number;
  lastMergeTime: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  amount: number;
  kind: DamagePopupKind;
  isCrit: boolean;
  isHeal: boolean;
  popToggle: boolean;
  lastOpacityKey: number;
  lastXKey: number;
  lastYKey: number;
}

const BIOME_LABELS: Record<BiomePhase, string> = {
  morning: 'Morning Meadow',
  noon: 'Sunlit Noon',
  dusk: 'Hyrule Dusk',
  bloodmoon: 'Blood Moon',
};

const ANIM_LABELS: Record<HeroAnimState, string> = {
  idle: 'Idle',
  run: 'Run',
  sprint: 'Sprint',
  dash: 'Dash',
  slash1: 'Slash 1',
  slash2: 'Slash 2',
  spinAttack: 'Spin Attack',
  bowShot: 'Bow Shot',
  hurt: 'Hurt',
  death: 'Fallen',
  levelUp: 'Level Up',
};

const SHOWCASE_ANGLES: ReadonlyArray<{ label: string; deg: number }> = [
  { label: 'Front 3/4', deg: 28 },
  { label: 'Front', deg: 0 },
  { label: 'Side Profile', deg: 90 },
  { label: 'Back 3/4', deg: 150 },
];

const STAMINA_CIRCUMFERENCE = 2 * Math.PI * 16; // r=16 in 44x44 viewBox
const DASH_RING_CIRCUMFERENCE = 2 * Math.PI * 36; // r=36 in 80x80 viewBox
const JOYSTICK_MAX_RADIUS = 36;
const DAMAGE_POOL_SIZE = 48;
const DAMAGE_MERGE_RADIUS_SQ = 44 * 44;
const DAMAGE_MERGE_WINDOW_SEC = 0.18;

const WEAPON_IDS = Object.keys(WEAPON_META) as WeaponId[];
const ENEMY_KINDS = Object.keys(ENEMY_CODEX_META) as EnemyKind[];

type CodexTab = 'weapons' | 'evolutions' | 'bestiary';

const RUPEE_EMBLEM_SVG = `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
  <polygon points="24,5 38,15 38,33 24,43 10,33 10,15" fill="rgba(34,197,94,0.28)" stroke="#fde047" stroke-width="2" stroke-linejoin="round"/>
  <polygon points="24,11 32,17 32,31 24,37 16,31 16,17" fill="#22c55e" stroke="#bbf7d0" stroke-width="1.4" stroke-linejoin="round"/>
  <path d="M24 11V37" stroke="#dcfce7" stroke-width="1.2" stroke-opacity="0.7"/>
</svg>`;

const META_UPGRADE_ICONS: Record<MetaUpgradeId, string> = {
  heartVessel: RELIC_ICONS.heartyElixir,
  championsMight: RELIC_ICONS.barbarianBand,
  hasteElixir: RELIC_ICONS.hylianBoots,
  sheikahHaste: RELIC_ICONS.ancientCore,
  korokMagnet: RELIC_ICONS.magnetRune,
  rupeeGreed: RUPEE_EMBLEM_SVG,
  staminaVessel: RELIC_ICONS.staminaVessel,
};

const ENEMY_CODEX_ICONS: Record<EnemyKind, string> = {
  chuchuBlue: `<svg viewBox="0 0 48 48" fill="none"><path d="M24 9C15 16 11 23 11 30C11 36.5 16.8 40 24 40C31.2 40 37 36.5 37 30C37 23 33 16 24 9Z" fill="rgba(62,200,255,0.34)" stroke="#3ec8ff" stroke-width="2"/><circle cx="19" cy="29" r="3" fill="#fef08a"/><circle cx="29" cy="29" r="3" fill="#fef08a"/><circle cx="19" cy="29" r="1.2" fill="#0f172a"/><circle cx="29" cy="29" r="1.2" fill="#0f172a"/></svg>`,
  chuchuFire: `<svg viewBox="0 0 48 48" fill="none"><path d="M24 7C21 13 13 18 12 29C12 36 17 40 24 40C31 40 36 36 36 29C35 18 28 14 24 7Z" fill="rgba(255,112,67,0.36)" stroke="#ff7043" stroke-width="2"/><path d="M24 12L28 19H20L24 12Z" fill="#fde047"/><circle cx="19" cy="29" r="3" fill="#fef08a"/><circle cx="29" cy="29" r="3" fill="#fef08a"/><circle cx="19" cy="29" r="1.2" fill="#1e1102"/><circle cx="29" cy="29" r="1.2" fill="#1e1102"/></svg>`,
  chuchuElectric: `<svg viewBox="0 0 48 48" fill="none"><path d="M24 9C15 16 11 23 11 30C11 36.5 16.8 40 24 40C31.2 40 37 36.5 37 30C37 23 33 16 24 9Z" fill="rgba(255,224,75,0.3)" stroke="#ffe04b" stroke-width="2"/><path d="M26 13L21 21H25L22 27" stroke="#fef9c3" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="18.5" cy="30" r="2.7" fill="#ffffff"/><circle cx="29.5" cy="30" r="2.7" fill="#ffffff"/><circle cx="18.5" cy="30" r="1.2" fill="#0f172a"/><circle cx="29.5" cy="30" r="1.2" fill="#0f172a"/></svg>`,
  boko: `<svg viewBox="0 0 48 48" fill="none"><path d="M24 7L27 15C33 16 37 21 37 28C37 35 31 40 24 40C17 40 11 35 11 28C11 21 15 16 21 15L24 7Z" fill="rgba(255,138,76,0.28)" stroke="#ff8a4c" stroke-width="2"/><path d="M12 22L7 17M36 22L41 17" stroke="#ff8a4c" stroke-width="2.2" stroke-linecap="round"/><circle cx="18.5" cy="27" r="2.8" fill="#fef08a"/><circle cx="29.5" cy="27" r="2.8" fill="#fef08a"/><path d="M20 34H28" stroke="#fed7aa" stroke-width="2" stroke-linecap="round"/></svg>`,
  keese: `<svg viewBox="0 0 48 48" fill="none"><path d="M24 23C19 16 10 13 6 19C10 21 11 25 9 29C14 27 18 28 21 31L24 33L27 31C30 28 34 27 39 29C37 25 38 21 42 19C38 13 29 16 24 23Z" fill="rgba(179,136,255,0.3)" stroke="#b388ff" stroke-width="2" stroke-linejoin="round"/><circle cx="24" cy="25" r="4.5" fill="#fde047" stroke="#fef9c3" stroke-width="1.2"/><circle cx="24" cy="25" r="1.8" fill="#1e1b4b"/></svg>`,
  stalknight: `<svg viewBox="0 0 48 48" fill="none"><path d="M24 8C16.5 8 12 13.5 12 21C12 26 14.5 29.5 17 31.5V37H31V31.5C33.5 29.5 36 26 36 21C36 13.5 31.5 8 24 8Z" fill="rgba(217,210,255,0.2)" stroke="#d9d2ff" stroke-width="2"/><circle cx="19" cy="22" r="3" fill="#38e8ff"/><circle cx="29" cy="22" r="3" fill="#38e8ff"/><path d="M20 33V37M24 33V37M28 33V37" stroke="#d9d2ff" stroke-width="1.6"/></svg>`,
  wizzrobe: `<svg viewBox="0 0 48 48" fill="none"><path d="M24 7L35 20L32 39H16L13 20L24 7Z" fill="rgba(255,171,94,0.24)" stroke="#ffab5e" stroke-width="2" stroke-linejoin="round"/><path d="M18 22H30L24 31L18 22Z" fill="#1e293b" stroke="#fde68a" stroke-width="1.4"/><circle cx="24" cy="25" r="2.2" fill="#38e8ff"/><circle cx="38" cy="14" r="3.5" fill="#ffab5e"/></svg>`,
  hinox: `<svg viewBox="0 0 48 48" fill="none"><path d="M24 7L27 14C34 15 39 21 39 29C39 36 33 41 24 41C15 41 9 36 9 29C9 21 14 15 21 14L24 7Z" fill="rgba(255,92,124,0.28)" stroke="#ff5c7c" stroke-width="2.2"/><ellipse cx="24" cy="25" rx="7.5" ry="5.5" fill="#fff1f2" stroke="#fda4af" stroke-width="1.5"/><circle cx="24" cy="25" r="3" fill="#e11d48"/><path d="M16 35C19 33 29 33 32 35" stroke="#fde68a" stroke-width="2" stroke-linecap="round"/></svg>`,
  guardian: `<svg viewBox="0 0 48 48" fill="none"><path d="M13 28C13 17 18 11 24 11C30 11 35 17 35 28H13Z" fill="rgba(56,232,255,0.22)" stroke="#38e8ff" stroke-width="2"/><circle cx="24" cy="21" r="4.5" fill="#ff3355" stroke="#fecdd3" stroke-width="1.4"/><circle cx="24" cy="21" r="1.8" fill="#ffffff"/><path d="M15 28L9 39M20 28L17 40M28 28L31 40M33 28L39 39" stroke="#e9c46a" stroke-width="2.2" stroke-linecap="round"/></svg>`,
};

const JOYSTICK_RING_SVG = `<svg class="botw-joy-ring-svg" viewBox="0 0 112 112" fill="none">
  <circle cx="56" cy="56" r="46" stroke="rgba(56,232,255,0.28)" stroke-width="1.2" stroke-dasharray="4 5"/>
  <path d="M56 8L60 15H52L56 8Z" fill="rgba(233,196,106,0.72)"/>
  <path d="M56 104L60 97H52L56 104Z" fill="rgba(233,196,106,0.72)"/>
  <path d="M8 56L15 52V60L8 56Z" fill="rgba(233,196,106,0.72)"/>
  <path d="M104 56L97 52V60L104 56Z" fill="rgba(233,196,106,0.72)"/>
</svg>`;

const WIND_DASH_ICON = `<svg class="botw-dash-icon" viewBox="0 0 28 28" fill="none">
  <path d="M5 10H17C19.5 10 21 8.5 21 6.8C21 5.2 19.6 4 18 4C16.6 4 15.5 4.9 15.2 6" stroke="#38e8ff" stroke-width="2.2" stroke-linecap="round"/>
  <path d="M4 15H21.5C23.5 15 25 16.5 25 18.2C25 20 23.6 21.5 21.8 21.5C20.2 21.5 19.1 20.5 18.8 19.3" stroke="#e0f2fe" stroke-width="2.2" stroke-linecap="round"/>
  <path d="M7 20H14.5" stroke="#e9c46a" stroke-width="2" stroke-linecap="round"/>
</svg>`;

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function formatNumber(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

export class UIManager implements IUIManager {
  private container: HTMLElement;
  private callbacks: UICallbacks;

  private root: HTMLDivElement;
  private bloodVignette: HTMLDivElement;
  private screenFlashEl: HTMLDivElement;
  private xpTrackEl: HTMLDivElement;
  private xpFillEl: HTMLDivElement;

  // Gameplay HUD elements
  private hudEl: HTMLDivElement;
  private levelNumEl: HTMLSpanElement;
  private heartsRowEl: HTMLDivElement;
  private hpCaptionEl: HTMLDivElement;
  private timerEl: HTMLSpanElement;
  private biomeBadgeEl: HTMLSpanElement;
  private killsValEl: HTMLSpanElement;
  private rupeesValEl: HTMLSpanElement;
  private bossBarEl: HTMLDivElement;
  private bossNameEl: HTMLSpanElement;
  private bossSubEl: HTMLSpanElement;
  private bossHpTextEl: HTMLSpanElement;
  private bossFillEl: HTMLDivElement;
  private weaponsRowEl: HTMLDivElement;
  private relicsRowEl: HTMLDivElement;

  // World-anchored stamina wheel
  private staminaEl: HTMLDivElement;
  private staminaFillCircle: SVGCircleElement;

  // Mobile touch controls (virtual joystick + wind-dash button)
  private touchLayerEl: HTMLDivElement;
  private joyEl: HTMLDivElement;
  private joyKnobEl: HTMLDivElement;
  private dashBtnEl: HTMLButtonElement;
  private dashRingCircle: SVGCircleElement;
  private touchCapable = false;
  private lastTouchShown: boolean | null = null;
  private joyActive = false;
  private joyPointerId: number | null = null;
  private lastDashOffsetKey = -1;
  private lastDashExhausted: boolean | null = null;

  // Top-right persistent controls
  private topRightEl: HTMLDivElement;
  private qualityBtn: HTMLButtonElement;
  private muteBtn: HTMLButtonElement;
  private pauseBtn: HTMLButtonElement;

  // Banner
  private bannerEl: HTMLDivElement;
  private bannerTitleEl: HTMLDivElement;
  private bannerSubEl: HTMLDivElement;

  // Floating damage number pool
  private dmgLayerEl: HTMLDivElement;
  private dmgPool: PooledDamageNumber[] = [];
  private uiClock = 0;

  // Screens & modals
  private titleEl: HTMLDivElement;
  private levelUpBackdrop: HTMLDivElement;
  private levelUpKickerEl: HTMLDivElement;
  private levelUpGridEl: HTMLDivElement;
  private chestBackdrop: HTMLDivElement;
  private chestListEl: HTMLDivElement;
  private chestRupeesEl: HTMLDivElement;
  private pauseBackdrop: HTMLDivElement;
  private pauseMouseBtn: HTMLButtonElement;
  private pauseMuteBtn: HTMLButtonElement;
  private pauseQualityBtn: HTMLButtonElement;
  private summaryBackdrop: HTMLDivElement;
  private summaryBoxEl: HTMLDivElement;
  private summaryKickerEl: HTMLDivElement;
  private summaryTitleEl: HTMLHeadingElement;
  private summaryStatsEl: HTMLDivElement;
  private summaryBreakdownEl: HTMLDivElement;
  private shrineBackdrop: HTMLDivElement;
  private shrineRupeesEl: HTMLSpanElement;
  private shrineGridEl: HTMLDivElement;
  private shrineRefundBtn: HTMLButtonElement;
  private shrineOpen = false;
  private codexBackdrop: HTMLDivElement;
  private codexProgressEl: HTMLDivElement;
  private codexTabsEl: HTMLDivElement;
  private codexGridEl: HTMLDivElement;
  private codexLifetimeEl: HTMLDivElement;
  private codexTab: CodexTab = 'weapons';
  private codexOpen = false;
  private lastCodexSave: MetaSaveData | null = null;
  private activeRunSummary: RunSummaryData | null = null;
  private showcaseOverlay: HTMLDivElement;
  private showcaseStateBtns = new Map<HeroAnimState, HTMLButtonElement>();
  private showcaseAngleBtns = new Map<number, HTMLButtonElement>();
  private showcaseCycleBtn: HTMLButtonElement;

  // Window/document listener references for clean disposal
  private handleResizeBound: () => void;
  private handleBlurOrHideBound: () => void;

  // Diff-check caches to avoid redundant DOM writes
  private lastPhase: GamePhase | null = null;
  private lastBiome: BiomePhase | null = null;
  private lastLevel = -1;
  private lastXpTenths = -1;
  private lastHeartSig = '__init__';
  private lastWeaponsLayoutSig = '__init__';
  private weaponSlotCdEls: Array<HTMLDivElement | null> = [null, null, null, null, null, null];
  private lastWeaponCdSteps: number[] = [-1, -1, -1, -1, -1, -1];
  private lastRelicsSig = '__init__';
  private lastTimeText = '';
  private lastKills = -1;
  private lastRupees = -1;
  private lastMuted: boolean | null = null;
  private lastMouseFollow: boolean | null = null;
  private lastLowQuality: boolean | null = null;
  private lastBloodVignetteActive: boolean | null = null;
  private lastBossBarShown: boolean | null = null;
  private lastBossName = '';
  private lastBossSub = '';
  private lastBossHp = -1;
  private lastBossMaxHp = -1;
  private lastStaminaVisible: boolean | null = null;
  private lastStaminaExhausted: boolean | null = null;
  private lastStaminaXKey = -99999;
  private lastStaminaYKey = -99999;
  private lastStaminaOffsetKey = -1;
  private lastBannerHasBoss: boolean | null = null;
  private lastBannerVisible: boolean | null = null;
  private currentBannerTitle = '';
  private lastSummaryPhase: GamePhase | null = null;
  private lastShowcaseState: HeroAnimState | undefined;
  private lastShowcaseCycle: boolean | undefined;
  private lastShowcaseAngle: number | undefined;

  // Timed banner & flash states
  private manualBannerTimer = 0;
  private lastSnapshotBannerKey = '';
  private lastBossVisible = false;
  private flashDuration = 0;
  private flashAge = 0;
  private flashMaxOpacity = 0;
  private staminaHoldTimer = 0;

  constructor(container: HTMLElement, callbacks: UICallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    this.root = document.createElement('div');
    this.root.className = 'botw-ui-root';

    // Blood Moon vignette
    this.bloodVignette = document.createElement('div');
    this.bloodVignette.className = 'botw-bloodmoon-vignette';
    this.root.appendChild(this.bloodVignette);

    // Screen flash overlay
    this.screenFlashEl = document.createElement('div');
    this.screenFlashEl.className = 'botw-screen-flash';
    this.root.appendChild(this.screenFlashEl);

    // Top Spirit XP bar
    this.xpTrackEl = document.createElement('div');
    this.xpTrackEl.className = 'botw-xp-track botw-hidden';
    this.xpFillEl = document.createElement('div');
    this.xpFillEl.className = 'botw-xp-fill';
    this.xpTrackEl.appendChild(this.xpFillEl);
    this.root.appendChild(this.xpTrackEl);

    // Floating Damage Number Layer (pre-allocated fixed pool of reusable HTMLDivElements)
    this.dmgLayerEl = document.createElement('div');
    this.dmgLayerEl.className = 'botw-dmg-layer';
    for (let i = 0; i < DAMAGE_POOL_SIZE; i++) {
      const div = document.createElement('div');
      div.className = 'botw-dmg-num';
      div.style.display = 'none';
      const textEl = document.createElement('span');
      textEl.className = 'botw-dmg-text';
      div.appendChild(textEl);
      this.dmgLayerEl.appendChild(div);
      this.dmgPool.push({
        el: div,
        textEl,
        active: false,
        age: 0,
        duration: 0.78,
        lastMergeTime: -10,
        x: 0,
        y: 0,
        vx: 0,
        vy: -55,
        amount: 0,
        kind: 'damage',
        isCrit: false,
        isHeal: false,
        popToggle: false,
        lastOpacityKey: 0,
        lastXKey: -99999,
        lastYKey: -99999,
      });
    }
    this.root.appendChild(this.dmgLayerEl);

    // Gameplay HUD
    this.hudEl = document.createElement('div');
    this.hudEl.className = 'botw-hud botw-hidden';
    this.hudEl.innerHTML = `
      <div class="botw-hud-tl">
        <div class="botw-level-medallion">
          <span class="botw-level-label">LV</span>
          <span class="botw-level-num" data-el="level">1</span>
        </div>
        <div class="botw-hearts-wrap">
          <div class="botw-hearts-row" data-el="hearts"></div>
          <div class="botw-hp-caption" data-el="hpCaption">100 / 100</div>
        </div>
      </div>

      <div class="botw-hud-tc">
        <div class="botw-top-pill">
          <span class="botw-timer" data-el="timer">00:00</span>
          <span class="botw-divider"></span>
          <span class="botw-biome-badge is-morning" data-el="biome">Morning Meadow</span>
          <span class="botw-divider"></span>
          <span class="botw-stat-chip">${SKULL_ICON}<span data-el="kills">0</span></span>
          <span class="botw-stat-chip">${RUPEE_ICON}<span data-el="rupees">0</span></span>
        </div>
        <div class="botw-boss-bar botw-hidden" data-el="bossBar">
          <div class="botw-boss-header">
            <div>
              <span class="botw-boss-name" data-el="bossName">BOSS</span>
              <span class="botw-boss-sub" data-el="bossSub"></span>
            </div>
            <span class="botw-boss-hp-text" data-el="bossHpText">0 / 0</span>
          </div>
          <div class="botw-boss-track">
            <div class="botw-boss-fill" data-el="bossFill"></div>
          </div>
        </div>
      </div>

      <div class="botw-hud-bl">
        <div class="botw-slot-row" data-el="weaponsRow"></div>
        <div class="botw-slot-row" data-el="relicsRow"></div>
      </div>
    `;
    this.levelNumEl = this.hudEl.querySelector('[data-el="level"]') as HTMLSpanElement;
    this.heartsRowEl = this.hudEl.querySelector('[data-el="hearts"]') as HTMLDivElement;
    this.hpCaptionEl = this.hudEl.querySelector('[data-el="hpCaption"]') as HTMLDivElement;
    this.timerEl = this.hudEl.querySelector('[data-el="timer"]') as HTMLSpanElement;
    this.biomeBadgeEl = this.hudEl.querySelector('[data-el="biome"]') as HTMLSpanElement;
    this.killsValEl = this.hudEl.querySelector('[data-el="kills"]') as HTMLSpanElement;
    this.rupeesValEl = this.hudEl.querySelector('[data-el="rupees"]') as HTMLSpanElement;
    this.bossBarEl = this.hudEl.querySelector('[data-el="bossBar"]') as HTMLDivElement;
    this.bossNameEl = this.hudEl.querySelector('[data-el="bossName"]') as HTMLSpanElement;
    this.bossSubEl = this.hudEl.querySelector('[data-el="bossSub"]') as HTMLSpanElement;
    this.bossHpTextEl = this.hudEl.querySelector('[data-el="bossHpText"]') as HTMLSpanElement;
    this.bossFillEl = this.hudEl.querySelector('[data-el="bossFill"]') as HTMLDivElement;
    this.weaponsRowEl = this.hudEl.querySelector('[data-el="weaponsRow"]') as HTMLDivElement;
    this.relicsRowEl = this.hudEl.querySelector('[data-el="relicsRow"]') as HTMLDivElement;
    this.root.appendChild(this.hudEl);

    // World-Anchored Stamina Wheel
    this.staminaEl = document.createElement('div');
    this.staminaEl.className = 'botw-stamina-wheel';
    this.staminaEl.innerHTML = `
      <svg viewBox="0 0 44 44" width="44" height="44">
        <circle class="botw-stamina-ring-bg" cx="22" cy="22" r="16"></circle>
        <circle class="botw-stamina-ring-fill" cx="22" cy="22" r="16"
          stroke-dasharray="${STAMINA_CIRCUMFERENCE.toFixed(2)}"
          stroke-dashoffset="0"></circle>
      </svg>
    `;
    this.staminaFillCircle = this.staminaEl.querySelector('.botw-stamina-ring-fill') as SVGCircleElement;
    this.root.appendChild(this.staminaEl);

    // Mobile Touch Controls (Virtual Joystick + Wind-Dash Button)
    this.touchLayerEl = document.createElement('div');
    this.touchLayerEl.className = 'botw-touch-layer botw-hidden';
    this.touchLayerEl.innerHTML = `
      <div class="botw-touch-joystick" data-el="touchJoystick" role="application" aria-label="Movement Joystick">
        <div class="botw-joy-base">
          ${JOYSTICK_RING_SVG}
          <div class="botw-joy-knob" data-el="touchKnob"></div>
        </div>
      </div>
      <button type="button" class="botw-touch-dash is-ready" data-el="touchDash" aria-label="Wind Dash">
        <svg class="botw-dash-ring-svg" viewBox="0 0 80 80">
          <circle class="botw-dash-ring-bg" cx="40" cy="40" r="36"></circle>
          <circle class="botw-dash-ring-fill" cx="40" cy="40" r="36"
            stroke-dasharray="${DASH_RING_CIRCUMFERENCE.toFixed(2)}"
            stroke-dashoffset="0"></circle>
        </svg>
        ${WIND_DASH_ICON}
        <span class="botw-dash-label">Dash</span>
      </button>
    `;
    this.joyEl = this.touchLayerEl.querySelector('[data-el="touchJoystick"]') as HTMLDivElement;
    this.joyKnobEl = this.touchLayerEl.querySelector('[data-el="touchKnob"]') as HTMLDivElement;
    this.dashBtnEl = this.touchLayerEl.querySelector('[data-el="touchDash"]') as HTMLButtonElement;
    this.dashRingCircle = this.touchLayerEl.querySelector('.botw-dash-ring-fill') as SVGCircleElement;
    this.bindTouchControls();
    this.root.appendChild(this.touchLayerEl);

    // Dramatic Event Banner
    this.bannerEl = document.createElement('div');
    this.bannerEl.className = 'botw-banner';
    this.bannerEl.innerHTML = `
      <div class="botw-banner-title" data-el="bannerTitle"></div>
      <div class="botw-banner-sub" data-el="bannerSub"></div>
    `;
    this.bannerTitleEl = this.bannerEl.querySelector('[data-el="bannerTitle"]') as HTMLDivElement;
    this.bannerSubEl = this.bannerEl.querySelector('[data-el="bannerSub"]') as HTMLDivElement;
    this.root.appendChild(this.bannerEl);

    // Persistent Top-Right Quality, Audio & Pause Controls
    this.topRightEl = document.createElement('div');
    this.topRightEl.className = 'botw-hud-tr';

    this.qualityBtn = document.createElement('button');
    this.qualityBtn.type = 'button';
    this.qualityBtn.className = 'botw-icon-btn botw-quality-btn';
    this.qualityBtn.title = 'Graphics Quality: High (click to switch to Low)';
    this.qualityBtn.textContent = 'HQ';
    this.qualityBtn.addEventListener('click', () => this.callbacks.onToggleLowQuality?.());

    this.muteBtn = document.createElement('button');
    this.muteBtn.type = 'button';
    this.muteBtn.className = 'botw-icon-btn';
    this.muteBtn.title = 'Toggle Audio';
    this.muteBtn.innerHTML = SOUND_ON_ICON;
    this.muteBtn.addEventListener('click', () => this.callbacks.onToggleMute());

    this.pauseBtn = document.createElement('button');
    this.pauseBtn.type = 'button';
    this.pauseBtn.className = 'botw-icon-btn botw-hidden';
    this.pauseBtn.title = 'Pause (Esc)';
    this.pauseBtn.innerHTML = PAUSE_ICON;
    this.pauseBtn.addEventListener('click', () => {
      if (this.lastPhase === 'paused') {
        this.callbacks.onResume();
      } else {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape' }));
        window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', code: 'Escape' }));
      }
    });

    this.topRightEl.appendChild(this.qualityBtn);
    this.topRightEl.appendChild(this.muteBtn);
    this.topRightEl.appendChild(this.pauseBtn);
    this.root.appendChild(this.topRightEl);

    // Title Screen
    this.titleEl = document.createElement('div');
    this.titleEl.className = 'botw-title-screen';
    this.titleEl.innerHTML = `
      <div class="botw-title-header">
        ${TITLE_EMBLEM_SVG}
        <h1 class="botw-title-main">HYRULE SURVIVORS</h1>
        <p class="botw-title-sub">Echoes of the Wild</p>
      </div>
      <div class="botw-title-footer">
        <div class="botw-title-actions">
          <div class="botw-title-actions-primary">
            <button type="button" class="botw-btn botw-btn-primary" data-act="start">Begin Journey</button>
          </div>
          <div class="botw-title-actions-secondary">
            <button type="button" class="botw-btn botw-btn-sm botw-btn-gold-outline" data-act="shrine">Shrine of Blessings</button>
            <button type="button" class="botw-btn botw-btn-sm botw-btn-cyan" data-act="codex">Codex</button>
            <button type="button" class="botw-btn botw-btn-sm" data-act="showcase">Hero Showcase</button>
          </div>
        </div>
        <div class="botw-controls-legend">
          <span><span class="botw-keycap">WASD / Arrows</span>Move</span>
          <span><span class="botw-keycap">Space / Shift</span>Wind Dash</span>
          <span><span class="botw-keycap">Esc</span>Pause</span>
          <span>Auto-Weapons Active</span>
        </div>
      </div>
    `;
    (this.titleEl.querySelector('[data-act="start"]') as HTMLButtonElement).addEventListener('click', () => {
      this.callbacks.onStartGame();
    });
    (this.titleEl.querySelector('[data-act="shrine"]') as HTMLButtonElement).addEventListener('click', () => {
      this.callbacks.onOpenShrine?.();
    });
    (this.titleEl.querySelector('[data-act="codex"]') as HTMLButtonElement).addEventListener('click', () => {
      this.callbacks.onOpenCodex?.();
    });
    (this.titleEl.querySelector('[data-act="showcase"]') as HTMLButtonElement).addEventListener('click', () => {
      this.callbacks.onOpenShowcase();
    });
    this.root.appendChild(this.titleEl);

    // Level-Up Modal
    this.levelUpBackdrop = document.createElement('div');
    this.levelUpBackdrop.className = 'botw-modal-backdrop botw-hidden';
    this.levelUpBackdrop.innerHTML = `
      <div class="botw-panel botw-levelup-box">
        ${SHEIKAH_CORNERS}
        <div class="botw-modal-kicker" data-el="luKicker">SPIRIT AWAKENING • LEVEL 2</div>
        <h2 class="botw-modal-title">Choose Your Blessing</h2>
        <div class="botw-cards-grid" data-el="luGrid"></div>
      </div>
    `;
    this.levelUpKickerEl = this.levelUpBackdrop.querySelector('[data-el="luKicker"]') as HTMLDivElement;
    this.levelUpGridEl = this.levelUpBackdrop.querySelector('[data-el="luGrid"]') as HTMLDivElement;
    this.root.appendChild(this.levelUpBackdrop);

    // Shrine Treasure Chest Modal
    this.chestBackdrop = document.createElement('div');
    this.chestBackdrop.className = 'botw-modal-backdrop botw-hidden';
    this.chestBackdrop.innerHTML = `
      <div class="botw-panel botw-chest-box">
        ${SHEIKAH_CORNERS}
        ${CHEST_EMBLEM_SVG}
        <div class="botw-modal-kicker">ANCIENT SHRINE TREASURE</div>
        <h2 class="botw-modal-title">Relic Discovered</h2>
        <div class="botw-chest-rupees botw-hidden" data-el="chestRupees"></div>
        <div class="botw-chest-list" data-el="chestList"></div>
        <button type="button" class="botw-btn botw-btn-primary" data-act="closeChest">Claim Treasure</button>
      </div>
    `;
    this.chestListEl = this.chestBackdrop.querySelector('[data-el="chestList"]') as HTMLDivElement;
    this.chestRupeesEl = this.chestBackdrop.querySelector('[data-el="chestRupees"]') as HTMLDivElement;
    (this.chestBackdrop.querySelector('[data-act="closeChest"]') as HTMLButtonElement).addEventListener('click', () => {
      this.callbacks.onCloseChest();
    });
    this.root.appendChild(this.chestBackdrop);

    // Pause Modal
    this.pauseBackdrop = document.createElement('div');
    this.pauseBackdrop.className = 'botw-modal-backdrop botw-hidden';
    this.pauseBackdrop.innerHTML = `
      <div class="botw-panel botw-pause-box">
        ${SHEIKAH_CORNERS}
        <div class="botw-modal-kicker">SHEIKAH SLATE</div>
        <h2 class="botw-modal-title">Journey Paused</h2>
        <div class="botw-stack-actions">
          <button type="button" class="botw-btn botw-btn-primary" data-act="resume">Resume</button>
          <button type="button" class="botw-btn" data-act="mouseFollow">Mouse Follow: Off</button>
          <button type="button" class="botw-btn" data-act="mute">Audio: On</button>
          <button type="button" class="botw-btn" data-act="quality">Graphics: High</button>
          <button type="button" class="botw-btn botw-btn-cyan" data-act="showcase">Hero Showcase</button>
          <button type="button" class="botw-btn" data-act="restart">Restart Run</button>
          <button type="button" class="botw-btn" data-act="title">Return to Title</button>
        </div>
      </div>
    `;
    (this.pauseBackdrop.querySelector('[data-act="resume"]') as HTMLButtonElement).addEventListener('click', () => {
      this.callbacks.onResume();
    });
    this.pauseMouseBtn = this.pauseBackdrop.querySelector('[data-act="mouseFollow"]') as HTMLButtonElement;
    this.pauseMouseBtn.addEventListener('click', () => this.callbacks.onToggleMouseFollow());
    this.pauseMuteBtn = this.pauseBackdrop.querySelector('[data-act="mute"]') as HTMLButtonElement;
    this.pauseMuteBtn.addEventListener('click', () => this.callbacks.onToggleMute());
    this.pauseQualityBtn = this.pauseBackdrop.querySelector('[data-act="quality"]') as HTMLButtonElement;
    this.pauseQualityBtn.addEventListener('click', () => this.callbacks.onToggleLowQuality?.());
    (this.pauseBackdrop.querySelector('[data-act="showcase"]') as HTMLButtonElement).addEventListener('click', () => {
      this.callbacks.onOpenShowcase();
    });
    (this.pauseBackdrop.querySelector('[data-act="restart"]') as HTMLButtonElement).addEventListener('click', () => {
      this.callbacks.onRestart();
    });
    (this.pauseBackdrop.querySelector('[data-act="title"]') as HTMLButtonElement).addEventListener('click', () => {
      this.callbacks.onReturnTitle();
    });
    this.root.appendChild(this.pauseBackdrop);

    // Victory / Game Over Summary Modal
    this.summaryBackdrop = document.createElement('div');
    this.summaryBackdrop.className = 'botw-modal-backdrop botw-hidden';
    this.summaryBackdrop.setAttribute('data-modal', 'summary');
    this.summaryBackdrop.innerHTML = `
      <div class="botw-panel botw-summary-box" data-el="sumBox">
        ${SHEIKAH_CORNERS}
        <div class="botw-modal-kicker" data-el="sumKicker">CHRONICLE OF THE WILD</div>
        <h2 class="botw-modal-title" data-el="sumTitle">Fallen Champion</h2>
        <div class="botw-rune-divider"><span class="botw-rune-diamond"></span></div>
        <div class="botw-summary-stats" data-el="sumStats"></div>
        <div class="botw-dmg-breakdown" data-el="sumBreakdown"></div>
        <div class="botw-summary-actions">
          <button type="button" class="botw-btn botw-btn-primary" data-act="playAgain">Play Again</button>
          <button type="button" class="botw-btn botw-btn-gold-outline" data-act="summaryShrine">Shrine of Blessings</button>
          <button type="button" class="botw-btn botw-btn-subtle" data-act="returnTitle">Title</button>
        </div>
      </div>
    `;
    this.summaryBoxEl = this.summaryBackdrop.querySelector('[data-el="sumBox"]') as HTMLDivElement;
    this.summaryKickerEl = this.summaryBackdrop.querySelector('[data-el="sumKicker"]') as HTMLDivElement;
    this.summaryTitleEl = this.summaryBackdrop.querySelector('[data-el="sumTitle"]') as HTMLHeadingElement;
    this.summaryStatsEl = this.summaryBackdrop.querySelector('[data-el="sumStats"]') as HTMLDivElement;
    this.summaryBreakdownEl = this.summaryBackdrop.querySelector('[data-el="sumBreakdown"]') as HTMLDivElement;
    (this.summaryBackdrop.querySelector('[data-act="playAgain"]') as HTMLButtonElement).addEventListener('click', () => {
      this.callbacks.onRestart();
    });
    (this.summaryBackdrop.querySelector('[data-act="summaryShrine"]') as HTMLButtonElement).addEventListener('click', () => {
      this.callbacks.onOpenShrine?.();
    });
    (this.summaryBackdrop.querySelector('[data-act="returnTitle"]') as HTMLButtonElement).addEventListener('click', () => {
      this.callbacks.onReturnTitle();
    });
    this.root.appendChild(this.summaryBackdrop);

    // Shrine of Blessings Modal
    this.shrineBackdrop = document.createElement('div');
    this.shrineBackdrop.className = 'botw-modal-backdrop botw-hidden';
    this.shrineBackdrop.setAttribute('data-modal', 'shrine');
    this.shrineBackdrop.innerHTML = `
      <div class="botw-panel botw-shrine-box">
        ${SHEIKAH_CORNERS}
        <div class="botw-modal-header-row">
          <div class="botw-modal-header-text">
            <div class="botw-modal-kicker">ANCIENT SPIRIT ALTAR</div>
            <h2 class="botw-modal-title">Shrine of Blessings</h2>
          </div>
          <div class="botw-rupee-bank-pill" aria-label="Rupee Bank">
            ${RUPEE_ICON}
            <span class="botw-rupee-bank-val" data-el="shrineRupees">0</span>
            <span class="botw-rupee-bank-label">Rupees</span>
          </div>
        </div>
        <div class="botw-rune-divider"><span class="botw-rune-diamond"></span></div>
        <div class="botw-shrine-scroll">
          <div class="botw-shrine-grid" data-el="shrineGrid"></div>
        </div>
        <div class="botw-modal-footer-row">
          <button type="button" class="botw-btn botw-btn-subtle" data-act="refundShrine">Refund All</button>
          <button type="button" class="botw-btn botw-btn-primary botw-btn-sm" data-act="closeShrine">Close</button>
        </div>
      </div>
    `;
    this.shrineRupeesEl = this.shrineBackdrop.querySelector('[data-el="shrineRupees"]') as HTMLSpanElement;
    this.shrineGridEl = this.shrineBackdrop.querySelector('[data-el="shrineGrid"]') as HTMLDivElement;
    this.shrineRefundBtn = this.shrineBackdrop.querySelector('[data-act="refundShrine"]') as HTMLButtonElement;
    this.shrineGridEl.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-shrine-buy]');
      if (!target || target.disabled) return;
      const id = target.getAttribute('data-shrine-buy') as MetaUpgradeId | null;
      if (id) {
        this.callbacks.onPurchaseMetaUpgrade?.(id);
      }
    });
    this.shrineRefundBtn.addEventListener('click', () => {
      this.callbacks.onRefundMetaUpgrades?.();
    });
    (this.shrineBackdrop.querySelector('[data-act="closeShrine"]') as HTMLButtonElement).addEventListener('click', () => {
      if (this.callbacks.onCloseShrine) {
        this.callbacks.onCloseShrine();
      } else {
        this.hideShrine();
      }
    });
    this.shrineBackdrop.addEventListener('click', (e) => {
      if (e.target === this.shrineBackdrop) {
        if (this.callbacks.onCloseShrine) this.callbacks.onCloseShrine();
        else this.hideShrine();
      }
    });
    this.root.appendChild(this.shrineBackdrop);

    // Unlock Codex (Sheikah Compendium) Modal
    this.codexBackdrop = document.createElement('div');
    this.codexBackdrop.className = 'botw-modal-backdrop botw-hidden';
    this.codexBackdrop.setAttribute('data-modal', 'codex');
    this.codexBackdrop.innerHTML = `
      <div class="botw-panel botw-codex-box">
        ${SHEIKAH_CORNERS}
        <div class="botw-modal-header-row">
          <div class="botw-modal-header-text">
            <div class="botw-modal-kicker">SHEIKAH COMPENDIUM</div>
            <h2 class="botw-modal-title">Codex of Hyrule</h2>
          </div>
          <div class="botw-codex-progress-pill" data-el="codexProgress">0 / 21 Discovered</div>
        </div>
        <div class="botw-codex-tabs" data-el="codexTabs"></div>
        <div class="botw-codex-scroll">
          <div class="botw-codex-grid" data-el="codexGrid"></div>
        </div>
        <div class="botw-modal-footer-row">
          <div class="botw-codex-lifetime" data-el="codexLifetime"></div>
          <button type="button" class="botw-btn botw-btn-primary botw-btn-sm" data-act="closeCodex">Close</button>
        </div>
      </div>
    `;
    this.codexProgressEl = this.codexBackdrop.querySelector('[data-el="codexProgress"]') as HTMLDivElement;
    this.codexTabsEl = this.codexBackdrop.querySelector('[data-el="codexTabs"]') as HTMLDivElement;
    this.codexGridEl = this.codexBackdrop.querySelector('[data-el="codexGrid"]') as HTMLDivElement;
    this.codexLifetimeEl = this.codexBackdrop.querySelector('[data-el="codexLifetime"]') as HTMLDivElement;
    this.codexTabsEl.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-codex-tab]');
      if (!btn) return;
      const tab = btn.getAttribute('data-codex-tab') as CodexTab | null;
      if (tab && tab !== this.codexTab) {
        this.codexTab = tab;
        if (this.lastCodexSave) {
          this.renderCodexContent(this.lastCodexSave);
        }
      }
    });
    (this.codexBackdrop.querySelector('[data-act="closeCodex"]') as HTMLButtonElement).addEventListener('click', () => {
      if (this.callbacks.onCloseCodex) {
        this.callbacks.onCloseCodex();
      } else {
        this.hideCodex();
      }
    });
    this.codexBackdrop.addEventListener('click', (e) => {
      if (e.target === this.codexBackdrop) {
        if (this.callbacks.onCloseCodex) this.callbacks.onCloseCodex();
        else this.hideCodex();
      }
    });
    this.root.appendChild(this.codexBackdrop);

    // Showcase Mode Studio Overlay
    this.showcaseOverlay = document.createElement('div');
    this.showcaseOverlay.className = 'botw-showcase-overlay botw-hidden';
    this.showcaseOverlay.innerHTML = `
      <div class="botw-panel botw-showcase-badge">
        ${SHEIKAH_CORNERS}
        <span class="botw-showcase-badge-kicker">HERO RIG &amp; ANIMATION STUDIO</span>
        <span class="botw-showcase-badge-title">Champion Inspection Deck</span>
      </div>
      <div class="botw-panel botw-showcase-bar">
        ${SHEIKAH_CORNERS}
        <div class="botw-showcase-row" data-el="stateRow"></div>
        <div class="botw-showcase-row" data-el="cameraRow"></div>
      </div>
    `;
    const stateRow = this.showcaseOverlay.querySelector('[data-el="stateRow"]') as HTMLDivElement;
    for (const st of HERO_ANIM_STATES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'botw-pill-btn';
      btn.textContent = ANIM_LABELS[st];
      btn.addEventListener('click', () => this.callbacks.onShowcaseSetState?.(st));
      stateRow.appendChild(btn);
      this.showcaseStateBtns.set(st, btn);
    }

    const cameraRow = this.showcaseOverlay.querySelector('[data-el="cameraRow"]') as HTMLDivElement;
    for (const preset of SHOWCASE_ANGLES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'botw-pill-btn';
      btn.textContent = preset.label;
      btn.addEventListener('click', () => this.callbacks.onShowcaseSetAngle?.(preset.deg));
      cameraRow.appendChild(btn);
      this.showcaseAngleBtns.set(preset.deg, btn);
    }

    const sep = document.createElement('span');
    sep.className = 'botw-showcase-sep';
    cameraRow.appendChild(sep);

    this.showcaseCycleBtn = document.createElement('button');
    this.showcaseCycleBtn.type = 'button';
    this.showcaseCycleBtn.className = 'botw-pill-btn';
    this.showcaseCycleBtn.textContent = 'Auto-Cycle: Off';
    this.showcaseCycleBtn.addEventListener('click', () => this.callbacks.onShowcaseToggleCycle?.());
    cameraRow.appendChild(this.showcaseCycleBtn);

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'botw-pill-btn is-gold-active';
    playBtn.textContent = 'Play Game';
    playBtn.addEventListener('click', () => this.callbacks.onStartGame());
    cameraRow.appendChild(playBtn);

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'botw-pill-btn';
    backBtn.textContent = 'Title';
    backBtn.addEventListener('click', () => this.callbacks.onExitShowcase());
    cameraRow.appendChild(backBtn);

    this.root.appendChild(this.showcaseOverlay);
    this.container.appendChild(this.root);

    this.touchCapable = this.detectTouchCapable();
    this.handleResizeBound = () => {
      const next = this.detectTouchCapable();
      if (next !== this.touchCapable) {
        this.touchCapable = next;
        this.syncTouchControlsVisibility();
      }
    };
    this.handleBlurOrHideBound = () => {
      this.resetTouchJoystick();
    };
    window.addEventListener('resize', this.handleResizeBound, { passive: true });
    window.addEventListener('blur', this.handleBlurOrHideBound);
    document.addEventListener('visibilitychange', this.handleBlurOrHideBound);
  }

  private detectTouchCapable(): boolean {
    if (typeof window === 'undefined') return false;
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('touch') === '1') return true;
    } catch {
      // ignore malformed URL search
    }
    if (window.innerWidth <= 768) return true;
    return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  }

  private bindTouchControls(): void {
    const updateFromPointer = (clientX: number, clientY: number): void => {
      const rect = this.joyEl.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > JOYSTICK_MAX_RADIUS) {
        const scale = JOYSTICK_MAX_RADIUS / dist;
        dx *= scale;
        dy *= scale;
      }
      this.joyKnobEl.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
      const nx = Math.max(-1, Math.min(1, dx / JOYSTICK_MAX_RADIUS));
      const nz = Math.max(-1, Math.min(1, dy / JOYSTICK_MAX_RADIUS));
      this.callbacks.onTouchMove?.(nx, nz);
    };

    this.joyEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.joyActive = true;
      this.joyPointerId = e.pointerId;
      try {
        this.joyEl.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic pointer events in tests may not support capture
      }
      this.joyEl.classList.add('is-active');
      updateFromPointer(e.clientX, e.clientY);
    });

    this.joyEl.addEventListener('pointermove', (e) => {
      if (!this.joyActive) return;
      if (this.joyPointerId !== null && e.pointerId !== this.joyPointerId) return;
      e.preventDefault();
      updateFromPointer(e.clientX, e.clientY);
    });

    const endJoy = (e: PointerEvent): void => {
      if (!this.joyActive) return;
      if (this.joyPointerId !== null && e.pointerId !== this.joyPointerId) return;
      this.resetTouchJoystick();
    };
    this.joyEl.addEventListener('pointerup', endJoy);
    this.joyEl.addEventListener('pointercancel', endJoy);
    this.joyEl.addEventListener('lostpointercapture', () => {
      if (this.joyActive) this.resetTouchJoystick();
    });

    this.dashBtnEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.dashBtnEl.classList.add('is-pressed');
      this.callbacks.onTouchDash?.();
    });
    const clearDashPress = (): void => {
      this.dashBtnEl.classList.remove('is-pressed');
    };
    this.dashBtnEl.addEventListener('pointerup', clearDashPress);
    this.dashBtnEl.addEventListener('pointercancel', clearDashPress);
    this.dashBtnEl.addEventListener('pointerleave', clearDashPress);
    this.dashBtnEl.addEventListener('click', (e) => {
      if (e.detail === 0) {
        this.callbacks.onTouchDash?.();
      }
    });
  }

  private resetTouchJoystick(): void {
    if (this.joyPointerId !== null) {
      try {
        if (this.joyEl.hasPointerCapture(this.joyPointerId)) {
          this.joyEl.releasePointerCapture(this.joyPointerId);
        }
      } catch {
        // ignore if already released
      }
    }
    const wasActive = this.joyActive;
    this.joyActive = false;
    this.joyPointerId = null;
    this.joyEl.classList.remove('is-active');
    this.joyKnobEl.style.transform = 'translate3d(0px, 0px, 0)';
    if (wasActive) {
      this.callbacks.onTouchMove?.(0, 0);
    }
  }

  private syncTopRightVisibility(): void {
    const phase = this.lastPhase;
    const inModal =
      phase === 'levelup' ||
      phase === 'chest' ||
      phase === 'paused' ||
      phase === 'gameover' ||
      phase === 'victory' ||
      this.shrineOpen ||
      this.codexOpen;
    this.topRightEl.classList.toggle('botw-hidden', inModal);
  }

  private syncTouchControlsVisibility(): void {
    this.touchCapable = this.detectTouchCapable();
    const show =
      this.touchCapable &&
      this.lastPhase === 'playing' &&
      !this.shrineOpen &&
      !this.codexOpen;
    if (this.lastTouchShown === show) return;
    this.lastTouchShown = show;
    this.touchLayerEl.classList.toggle('botw-hidden', !show);
    this.hudEl.classList.toggle('has-touch-controls', show);
    if (!show) {
      this.resetTouchJoystick();
    }
  }

  public update(snapshot: HudSnapshot, dt: number): void {
    const safeDt = Math.min(0.1, Math.max(0, dt));
    this.uiClock += safeDt;

    this.updatePhaseVisibility(snapshot);
    this.updateControlsState(snapshot);
    this.updateBloodMoonAndFlash(snapshot, safeDt);
    this.updateBanner(snapshot, safeDt);
    this.updateDamageNumbers(safeDt);

    if (
      snapshot.phase === 'playing' ||
      snapshot.phase === 'levelup' ||
      snapshot.phase === 'chest' ||
      snapshot.phase === 'paused'
    ) {
      this.updateCombatHud(snapshot, safeDt);
    } else if (this.lastStaminaVisible !== false) {
      this.lastStaminaVisible = false;
      this.staminaEl.classList.remove('is-visible');
    }

    if (snapshot.phase === 'showcase') {
      this.updateShowcaseOverlay(snapshot);
    }

    if (snapshot.phase === 'gameover' || snapshot.phase === 'victory') {
      if (this.lastSummaryPhase !== snapshot.phase) {
        this.lastSummaryPhase = snapshot.phase;
        if (!this.activeRunSummary || this.activeRunSummary.victory !== (snapshot.phase === 'victory')) {
          this.renderSummary(snapshot);
        }
      }
    } else {
      this.lastSummaryPhase = null;
      this.activeRunSummary = null;
    }
  }

  private updatePhaseVisibility(snapshot: HudSnapshot): void {
    const phase = snapshot.phase;
    if (phase === this.lastPhase) return;
    this.lastPhase = phase;

    const inRun =
      phase === 'playing' ||
      phase === 'levelup' ||
      phase === 'chest' ||
      phase === 'paused';

    this.titleEl.classList.toggle('botw-hidden', phase !== 'title');
    this.hudEl.classList.toggle('botw-hidden', !inRun);
    this.xpTrackEl.classList.toggle('botw-hidden', !inRun);
    this.pauseBtn.classList.toggle('botw-hidden', phase !== 'playing');
    this.pauseBackdrop.classList.toggle('botw-hidden', phase !== 'paused');
    this.summaryBackdrop.classList.toggle(
      'botw-hidden',
      phase !== 'gameover' && phase !== 'victory',
    );
    this.showcaseOverlay.classList.toggle('botw-hidden', phase !== 'showcase');

    if (phase !== 'levelup') {
      this.levelUpBackdrop.classList.add('botw-hidden');
    }
    if (phase !== 'chest') {
      this.chestBackdrop.classList.add('botw-hidden');
    }
    if (phase === 'playing') {
      this.hideShrine();
      this.hideCodex();
    }
    this.syncTopRightVisibility();
    this.syncTouchControlsVisibility();

    if (phase === 'title' || phase === 'showcase') {
      for (let i = 0; i < this.dmgPool.length; i++) {
        const d = this.dmgPool[i];
        if (d.active) {
          d.active = false;
          d.lastOpacityKey = 0;
          d.el.style.opacity = '0';
          d.el.style.display = 'none';
        }
      }
    }
  }

  private updateControlsState(snapshot: HudSnapshot): void {
    if (this.lastMuted !== snapshot.muted) {
      this.lastMuted = snapshot.muted;
      this.muteBtn.innerHTML = snapshot.muted ? SOUND_OFF_ICON : SOUND_ON_ICON;
      this.muteBtn.classList.toggle('is-muted', snapshot.muted);
      this.pauseMuteBtn.textContent = snapshot.muted ? 'Audio: Muted' : 'Audio: On';
    }
    if (this.lastMouseFollow !== snapshot.mouseFollow) {
      this.lastMouseFollow = snapshot.mouseFollow;
      this.pauseMouseBtn.textContent = snapshot.mouseFollow
        ? 'Mouse Follow: On'
        : 'Mouse Follow: Off';
    }
    const lowQ = Boolean(snapshot.lowQuality);
    if (this.lastLowQuality !== lowQ) {
      this.lastLowQuality = lowQ;
      this.qualityBtn.textContent = lowQ ? 'LQ' : 'HQ';
      this.qualityBtn.classList.toggle('is-low-quality', lowQ);
      this.qualityBtn.title = lowQ
        ? 'Graphics Quality: Low (click to switch to High)'
        : 'Graphics Quality: High (click to switch to Low)';
      this.pauseQualityBtn.textContent = lowQ ? 'Graphics: Low' : 'Graphics: High';
    }
  }

  private updateBloodMoonAndFlash(snapshot: HudSnapshot, dt: number): void {
    const isBlood =
      snapshot.bloodMoonActive &&
      snapshot.phase !== 'title' &&
      snapshot.phase !== 'showcase';
    if (this.lastBloodVignetteActive !== isBlood) {
      this.lastBloodVignetteActive = isBlood;
      this.bloodVignette.classList.toggle('is-active', isBlood);
    }

    if (this.flashDuration > 0) {
      this.flashAge += dt;
      const progress = Math.min(1, this.flashAge / this.flashDuration);
      const opacity = this.flashMaxOpacity * (1 - progress) * (1 - progress);
      this.screenFlashEl.style.opacity = opacity.toFixed(3);
      if (progress >= 1) {
        this.flashDuration = 0;
        this.screenFlashEl.style.opacity = '0';
      }
    }
  }

  private updateCombatHud(snapshot: HudSnapshot, dt: number): void {
    const p = snapshot.player;

    // XP Bar (skip DOM style write when quantized 0.1% value is unchanged)
    const xpPct = p.xpToNext > 0 ? Math.max(0, Math.min(100, (p.xp / p.xpToNext) * 100)) : 0;
    const xpTenths = Math.round(xpPct * 10);
    if (xpTenths !== this.lastXpTenths) {
      this.lastXpTenths = xpTenths;
      this.xpFillEl.style.width = `${(xpTenths * 0.1).toFixed(1)}%`;
    }

    // Level medallion
    if (this.lastLevel !== p.level) {
      this.lastLevel = p.level;
      this.levelNumEl.textContent = String(p.level);
    }

    // Heart Containers (each heart = 20 HP, capped nicely at 15 hearts)
    const hpPerHeart = 20;
    const totalHearts = Math.max(3, Math.min(15, Math.ceil(p.maxHp / hpPerHeart)));
    const scaledHp = (Math.max(0, p.hp) / Math.max(1, p.maxHp)) * totalHearts;
    const halfUnits = Math.round(scaledHp * 2);
    const lowHp = p.hp / Math.max(1, p.maxHp) <= 0.3;
    const heartSig = `${totalHearts}:${halfUnits}:${lowHp ? 1 : 0}:${Math.ceil(p.hp)}:${Math.ceil(p.maxHp)}`;

    if (heartSig !== this.lastHeartSig) {
      this.lastHeartSig = heartSig;
      let html = '';
      for (let i = 0; i < totalHearts; i++) {
        const rem = halfUnits - i * 2;
        if (rem >= 2) html += heartSvg('full');
        else if (rem === 1) html += heartSvg('half');
        else html += heartSvg('empty');
      }
      this.heartsRowEl.innerHTML = html;
      this.heartsRowEl.classList.toggle('is-low-hp', lowHp);
      this.hpCaptionEl.textContent = `${Math.max(0, Math.ceil(p.hp))} / ${Math.ceil(p.maxHp)} HP`;
    }

    // Survival timer
    const timeText = formatTime(snapshot.timeSec);
    if (timeText !== this.lastTimeText) {
      this.lastTimeText = timeText;
      this.timerEl.textContent = timeText;
    }

    // Biome pill
    if (snapshot.biome !== this.lastBiome) {
      this.lastBiome = snapshot.biome;
      this.biomeBadgeEl.textContent = BIOME_LABELS[snapshot.biome];
      this.biomeBadgeEl.className = `botw-biome-badge is-${snapshot.biome}`;
    }

    // Kills & Rupees
    if (this.lastKills !== p.kills) {
      this.lastKills = p.kills;
      this.killsValEl.textContent = formatNumber(p.kills);
    }
    if (this.lastRupees !== p.rupees) {
      this.lastRupees = p.rupees;
      this.rupeesValEl.textContent = formatNumber(p.rupees);
    }

    // Boss Health Bar (cache-guarded DOM writes)
    const showBoss = Boolean(snapshot.activeBoss && snapshot.activeBoss.hp > 0);
    if (showBoss !== this.lastBossBarShown) {
      this.lastBossBarShown = showBoss;
      this.bossBarEl.classList.toggle('botw-hidden', !showBoss);
    }
    if (showBoss && snapshot.activeBoss) {
      const b = snapshot.activeBoss;
      if (this.lastBossName !== b.name) {
        this.lastBossName = b.name;
        this.bossNameEl.textContent = b.name;
      }
      const sub = b.subtitle ?? '';
      if (this.lastBossSub !== sub) {
        this.lastBossSub = sub;
        this.bossSubEl.textContent = sub;
      }
      const bhp = Math.max(0, b.hp);
      if (this.lastBossHp !== bhp || this.lastBossMaxHp !== b.maxHp) {
        this.lastBossHp = bhp;
        this.lastBossMaxHp = b.maxHp;
        this.bossHpTextEl.textContent = `${formatNumber(bhp)} / ${formatNumber(b.maxHp)}`;
        const pct = Math.max(0, Math.min(100, (bhp / Math.max(1, b.maxHp)) * 100));
        this.bossFillEl.style.width = `${pct.toFixed(1)}%`;
      }
    }

    // Active Weapons (6 slots): rebuild static SVG DOM ONLY when loadout/levels change;
    // update cooldown overlay transforms independently without innerHTML churn!
    let weaponsLayoutSig = '';
    for (let i = 0; i < snapshot.weapons.length; i++) {
      const w = snapshot.weapons[i];
      if (i > 0) weaponsLayoutSig += '|';
      weaponsLayoutSig += `${w.id}:${w.level}:${w.evolved ? 1 : 0}`;
    }
    if (weaponsLayoutSig !== this.lastWeaponsLayoutSig) {
      this.lastWeaponsLayoutSig = weaponsLayoutSig;
      let html = '<span class="botw-slot-tag">Arms</span>';
      for (let i = 0; i < 6; i++) {
        const w = snapshot.weapons[i];
        if (!w) {
          html += '<div class="botw-slot is-empty"></div>';
        } else {
          html += `
            <div class="botw-slot is-filled ${w.evolved ? 'is-evolved' : ''}" title="${esc(w.evolved && w.evolvedName ? w.evolvedName : w.name)}">
              <div class="botw-slot-icon">${getUpgradeIcon(w.id)}</div>
              <div class="botw-slot-cd" data-cd-idx="${i}" style="transform:scaleY(0)"></div>
              <span class="botw-slot-lvl">${w.evolved ? '★' : `L${w.level}`}</span>
            </div>
          `;
        }
      }
      this.weaponsRowEl.innerHTML = html;
      for (let i = 0; i < 6; i++) {
        this.weaponSlotCdEls[i] = this.weaponsRowEl.querySelector(
          `[data-cd-idx="${i}"]`,
        ) as HTMLDivElement | null;
        this.lastWeaponCdSteps[i] = -1;
      }
    }

    for (let i = 0; i < 6; i++) {
      const cdEl = this.weaponSlotCdEls[i];
      const w = snapshot.weapons[i];
      if (!cdEl || !w) continue;
      const cdPct = Math.max(0, Math.min(1, w.cooldownRatio));
      const step = cdPct > 0.04 ? Math.round(cdPct * 25) : 0;
      if (step !== this.lastWeaponCdSteps[i]) {
        this.lastWeaponCdSteps[i] = step;
        cdEl.style.transform = step > 0 ? `scaleY(${(step / 25).toFixed(2)})` : 'scaleY(0)';
      }
    }

    // Active Relics (6 slots)
    let relicsSig = '';
    for (let i = 0; i < snapshot.relics.length; i++) {
      const r = snapshot.relics[i];
      if (i > 0) relicsSig += '|';
      relicsSig += `${r.id}:${r.level}`;
    }
    if (relicsSig !== this.lastRelicsSig) {
      this.lastRelicsSig = relicsSig;
      this.relicsRowEl.classList.toggle('is-empty-row', snapshot.relics.length === 0);
      let html = '<span class="botw-slot-tag">Relics</span>';
      for (let i = 0; i < 6; i++) {
        const r = snapshot.relics[i];
        if (!r) {
          html += '<div class="botw-slot is-empty"></div>';
        } else {
          html += `
            <div class="botw-slot is-filled" title="${esc(r.name)}">
              <div class="botw-slot-icon">${getUpgradeIcon(undefined, r.id)}</div>
              <span class="botw-slot-lvl">L${r.level}</span>
            </div>
          `;
        }
      }
      this.relicsRowEl.innerHTML = html;
    }

    // World-Anchored Circular Stamina Wheel (cache-guarded writes)
    const ratio = p.maxStamina > 0 ? Math.max(0, Math.min(1, p.stamina / p.maxStamina)) : 1;
    const activeUse = ratio < 0.995 || p.isDashing;
    if (activeUse) {
      this.staminaHoldTimer = 0.55;
    } else if (this.staminaHoldTimer > 0) {
      this.staminaHoldTimer = Math.max(0, this.staminaHoldTimer - dt);
    }

    const showWheel =
      snapshot.phase === 'playing' &&
      snapshot.heroScreenPos.visible &&
      (activeUse || this.staminaHoldTimer > 0);
    const exhausted = ratio < 0.25;

    if (this.lastStaminaVisible !== showWheel) {
      this.lastStaminaVisible = showWheel;
      this.staminaEl.classList.toggle('is-visible', showWheel);
    }
    if (this.lastStaminaExhausted !== exhausted) {
      this.lastStaminaExhausted = exhausted;
      this.staminaEl.classList.toggle('is-exhausted', exhausted);
    }

    if (showWheel) {
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 720;
      const sx = Math.max(24, Math.min(vw - 68, snapshot.heroScreenPos.x + 34));
      const sy = Math.max(24, Math.min(vh - 68, snapshot.heroScreenPos.y - 44));
      const xKey = Math.round(sx * 10);
      const yKey = Math.round(sy * 10);
      if (xKey !== this.lastStaminaXKey || yKey !== this.lastStaminaYKey) {
        this.lastStaminaXKey = xKey;
        this.lastStaminaYKey = yKey;
        this.staminaEl.style.transform = `translate3d(${(xKey * 0.1).toFixed(1)}px, ${(yKey * 0.1).toFixed(1)}px, 0)`;
      }
      const offset = STAMINA_CIRCUMFERENCE * (1 - ratio);
      const offsetKey = Math.round(offset * 100);
      if (offsetKey !== this.lastStaminaOffsetKey) {
        this.lastStaminaOffsetKey = offsetKey;
        this.staminaFillCircle.setAttribute('stroke-dashoffset', (offsetKey * 0.01).toFixed(2));
      }
    }

    // Touch Dash Button Stamina Ring (cache-guarded writes)
    if (this.lastTouchShown) {
      const dashOffset = DASH_RING_CIRCUMFERENCE * (1 - ratio);
      const dashOffsetKey = Math.round(dashOffset * 100);
      if (dashOffsetKey !== this.lastDashOffsetKey) {
        this.lastDashOffsetKey = dashOffsetKey;
        this.dashRingCircle.setAttribute('stroke-dashoffset', (dashOffsetKey * 0.01).toFixed(2));
      }
      if (this.lastDashExhausted !== exhausted) {
        this.lastDashExhausted = exhausted;
        this.dashBtnEl.classList.toggle('is-exhausted', exhausted);
        this.dashBtnEl.classList.toggle('is-ready', !exhausted);
      }
    }
  }

  private setBannerVisible(visible: boolean): void {
    if (this.lastBannerVisible === visible) return;
    this.lastBannerVisible = visible;
    this.bannerEl.classList.toggle('is-visible', visible);
  }

  private updateBanner(snapshot: HudSnapshot, dt: number): void {
    const bossVisible = Boolean(snapshot.activeBoss && snapshot.activeBoss.hp > 0);
    const bossJustAppeared = bossVisible && !this.lastBossVisible;
    this.lastBossVisible = bossVisible;
    if (this.lastBannerHasBoss !== bossVisible) {
      this.lastBannerHasBoss = bossVisible;
      this.bannerEl.classList.toggle('has-boss', bossVisible);
    }

    // Never show transient banners outside active gameplay (e.g. during level-up, pause, chest, or summary)
    if (snapshot.phase !== 'playing') {
      this.manualBannerTimer = 0;
      this.lastSnapshotBannerKey = '';
      this.setBannerVisible(false);
      return;
    }

    // Clear stale pre-boss banners when a boss enters so the Boss HP bar owns the top strip cleanly
    if (bossJustAppeared && !snapshot.waveBanner) {
      this.manualBannerTimer = 0;
      this.lastSnapshotBannerKey = '';
      this.setBannerVisible(false);
    }

    const bossNameLower = bossVisible && snapshot.activeBoss ? snapshot.activeBoss.name.trim().toLowerCase() : '';

    if (this.manualBannerTimer > 0) {
      this.manualBannerTimer = Math.max(0, this.manualBannerTimer - dt);
      if (bossVisible && bossNameLower.length > 0 && this.currentBannerTitle.trim().toLowerCase() === bossNameLower) {
        this.manualBannerTimer = 0;
        this.setBannerVisible(false);
        return;
      }
      if (this.manualBannerTimer === 0 && !snapshot.waveBanner) {
        this.setBannerVisible(false);
      }
      return;
    }

    const wb = snapshot.waveBanner;
    const isDupBoss =
      wb !== null &&
      bossVisible &&
      bossNameLower.length > 0 &&
      wb.title.trim().toLowerCase() === bossNameLower;

    if (wb && !isDupBoss) {
      const key = `${wb.title}|${wb.subtitle ?? ''}|${wb.accent ?? ''}`;
      if (key !== this.lastSnapshotBannerKey) {
        this.lastSnapshotBannerKey = key;
        this.applyBannerContent(wb.title, wb.subtitle, wb.accent);
      }
      this.setBannerVisible(true);
    } else {
      this.lastSnapshotBannerKey = '';
      this.setBannerVisible(false);
    }
  }

  private applyBannerContent(title: string, subtitle?: string, accent?: string): void {
    this.currentBannerTitle = title;
    this.bannerTitleEl.textContent = title;
    this.bannerSubEl.textContent = subtitle ?? '';
    this.bannerSubEl.classList.toggle('botw-hidden', !subtitle);
    const isBlood =
      /blood\s*moon/i.test(title) ||
      (accent !== undefined && /#ff|#e1|#dc|#b9|crimson|red/i.test(accent));
    this.bannerEl.classList.toggle('is-bloodmoon', isBlood);
  }

  private updateShowcaseOverlay(snapshot: HudSnapshot): void {
    if (snapshot.showcaseState !== this.lastShowcaseState) {
      this.lastShowcaseState = snapshot.showcaseState;
      for (const [st, btn] of this.showcaseStateBtns) {
        btn.classList.toggle('is-active', st === snapshot.showcaseState);
      }
    }

    if (snapshot.showcaseAutoCycle !== this.lastShowcaseCycle) {
      this.lastShowcaseCycle = snapshot.showcaseAutoCycle;
      const on = Boolean(snapshot.showcaseAutoCycle);
      this.showcaseCycleBtn.textContent = on ? 'Auto-Cycle: On' : 'Auto-Cycle: Off';
      this.showcaseCycleBtn.classList.toggle('is-active', on);
    }

    if (snapshot.showcaseAngleDeg !== this.lastShowcaseAngle) {
      this.lastShowcaseAngle = snapshot.showcaseAngleDeg;
      for (const [deg, btn] of this.showcaseAngleBtns) {
        const match =
          snapshot.showcaseAngleDeg !== undefined &&
          Math.abs(((snapshot.showcaseAngleDeg - deg + 540) % 360) - 180) < 12;
        btn.classList.toggle('is-active', match);
      }
    }
  }

  private renderSummary(snapshot: HudSnapshot): void {
    const p = snapshot.player;
    const fallbackSummary: RunSummaryData = {
      victory: snapshot.phase === 'victory',
      timeSec: snapshot.timeSec,
      kills: p.kills,
      level: p.level,
      rupeesEarned: p.rupees,
      totalBankedRupees: p.rupees,
      biome: snapshot.biome,
      weaponDamageStats: snapshot.weaponDamageStats,
    };
    this.renderSummaryData(fallbackSummary);
  }

  private renderSummaryData(summary: RunSummaryData): void {
    const isVictory = summary.victory;
    this.summaryBoxEl.classList.toggle('is-victory', isVictory);
    this.summaryBoxEl.classList.toggle('is-defeat', !isVictory);
    this.summaryKickerEl.textContent = isVictory
      ? 'DAWN BREAKS OVER HYRULE'
      : 'CHRONICLE OF THE WILD';
    this.summaryTitleEl.textContent = isVictory ? 'Hyrule Endures' : 'Fallen Champion';

    this.summaryStatsEl.innerHTML = `
      <div class="botw-summary-cell">
        <div class="botw-summary-label">Time Survived</div>
        <div class="botw-summary-value">${formatTime(summary.timeSec)}</div>
        <div class="botw-summary-sub">${esc(BIOME_LABELS[summary.biome])}</div>
      </div>
      <div class="botw-summary-cell">
        <div class="botw-summary-label">Enemies Slain</div>
        <div class="botw-summary-value">${formatNumber(summary.kills)}</div>
        <div class="botw-summary-sub">Foes Vanquished</div>
      </div>
      <div class="botw-summary-cell">
        <div class="botw-summary-label">Level</div>
        <div class="botw-summary-value">LV ${summary.level}</div>
        <div class="botw-summary-sub">Spirit Rank</div>
      </div>
      <div class="botw-summary-cell">
        <div class="botw-summary-label">Rupees Banked</div>
        <div class="botw-summary-value is-rupee">+${formatNumber(summary.rupeesEarned)}</div>
        <div class="botw-summary-sub">${formatNumber(summary.totalBankedRupees)} total</div>
      </div>
    `;

    const stats = [...summary.weaponDamageStats].sort((a, b) => b.totalDamage - a.totalDamage);
    const maxDmg = Math.max(1, ...stats.map((s) => s.totalDamage));

    if (stats.length === 0) {
      this.summaryBreakdownEl.innerHTML = `
        <div class="botw-dmg-breakdown-title">Damage Per Weapon</div>
        <div class="botw-summary-label" style="margin:4px 0 0;">No weapon damage dealt this run.</div>
      `;
      return;
    }

    let html = '<div class="botw-dmg-breakdown-title">Damage Per Weapon</div>';
    for (const s of stats) {
      const pct = Math.max(4, Math.min(100, (s.totalDamage / maxDmg) * 100));
      const barBg = s.evolved
        ? 'linear-gradient(90deg, #f59e0b, #fde047)'
        : `linear-gradient(90deg, #0ea5e9, ${esc(s.accentColor || '#38e8ff')})`;
      html += `
        <div class="botw-dmg-row">
          <div class="botw-dmg-weapon" title="${esc(s.name)}">
            <span class="botw-dmg-icon">${getUpgradeIcon(s.id)}</span>
            <span class="botw-dmg-name">${s.evolved ? '<span class="botw-dmg-evolved-star">★</span>' : ''}${esc(s.name)}</span>
          </div>
          <div class="botw-dmg-bar-track">
            <div class="botw-dmg-bar-fill" style="width:${pct.toFixed(1)}%;background:${barBg};"></div>
          </div>
          <span class="botw-dmg-val">${formatNumber(s.totalDamage)} <small>(${formatNumber(s.dps)}/s)</small></span>
        </div>
      `;
    }
    this.summaryBreakdownEl.innerHTML = html;
  }

  public showRunSummary(summary: RunSummaryData): void {
    this.activeRunSummary = summary;
    this.hideShrine();
    this.hideCodex();
    this.renderSummaryData(summary);
    this.summaryBackdrop.classList.remove('botw-hidden');
    this.syncTopRightVisibility();
    this.syncTouchControlsVisibility();
  }

  public showShrine(save: MetaSaveData, defs: readonly MetaUpgradeDef[]): void {
    this.hideCodex();
    this.shrineOpen = true;
    this.shrineRupeesEl.textContent = formatNumber(save.rupees);

    let totalOwnedRanks = 0;
    let html = '';
    for (const def of defs) {
      const rank = Math.max(0, Math.min(def.maxRank, save.upgrades[def.id] ?? 0));
      totalOwnedRanks += rank;
      const maxed = rank >= def.maxRank;
      const cost = def.baseCost + rank * def.costStep;
      const affordable = !maxed && save.rupees >= cost;

      let pipsHtml = '';
      for (let i = 0; i < def.maxRank; i++) {
        pipsHtml += `<span class="botw-rank-pip${i < rank ? ' is-owned' : ''}"></span>`;
      }

      const effectText = maxed
        ? `Maxed: ${def.effectLabel(rank)}`
        : rank > 0
          ? `${def.effectLabel(rank)} → ${def.effectLabel(rank + 1)}`
          : `Next: ${def.effectLabel(1)}`;

      const actionHtml = maxed
        ? '<div class="botw-shrine-max-badge">Maxed</div>'
        : `<button type="button" class="botw-shrine-buy-btn" data-shrine-buy="${def.id}"${affordable ? '' : ' disabled'}>${RUPEE_ICON}<span>${formatNumber(cost)}</span></button>`;

      html += `
        <div class="botw-shrine-card${maxed ? ' is-maxed' : ''}">
          <div class="botw-shrine-card-top">
            <div class="botw-shrine-icon" style="border-color:${esc(def.accentColor)}">
              ${META_UPGRADE_ICONS[def.id]}
            </div>
            <div class="botw-shrine-title-wrap">
              <div class="botw-shrine-name">${esc(def.name)}</div>
              <div class="botw-shrine-rank-text">Rank ${rank} / ${def.maxRank}</div>
            </div>
          </div>
          <p class="botw-shrine-desc">${esc(def.description)}</p>
          <div class="botw-shrine-effect">${esc(effectText)}</div>
          <div class="botw-rank-pips">${pipsHtml}</div>
          ${actionHtml}
        </div>
      `;
    }

    this.shrineGridEl.innerHTML = html;
    this.shrineRefundBtn.disabled = totalOwnedRanks === 0;
    this.shrineBackdrop.classList.remove('botw-hidden');
    this.syncTopRightVisibility();
    this.syncTouchControlsVisibility();
  }

  public hideShrine(): void {
    if (!this.shrineOpen && this.shrineBackdrop.classList.contains('botw-hidden')) return;
    this.shrineOpen = false;
    this.shrineBackdrop.classList.add('botw-hidden');
    this.syncTopRightVisibility();
    this.syncTouchControlsVisibility();
  }

  public showCodex(save: MetaSaveData): void {
    this.hideShrine();
    this.codexOpen = true;
    this.lastCodexSave = save;
    this.renderCodexContent(save);
    this.codexBackdrop.classList.remove('botw-hidden');
    this.syncTopRightVisibility();
    this.syncTouchControlsVisibility();
  }

  public hideCodex(): void {
    if (!this.codexOpen && this.codexBackdrop.classList.contains('botw-hidden')) return;
    this.codexOpen = false;
    this.codexBackdrop.classList.add('botw-hidden');
    this.syncTopRightVisibility();
    this.syncTouchControlsVisibility();
  }

  private renderCodexContent(save: MetaSaveData): void {
    const unlockedWeaponSet = new Set<WeaponId>(save.unlockedWeapons);
    const unlockedEvoSet = new Set<WeaponId>(save.unlockedEvolutions);
    const discoveredEnemySet = new Set<EnemyKind>(save.discoveredEnemies);
    for (const kind of ENEMY_KINDS) {
      if ((save.enemyKills[kind] ?? 0) > 0) {
        discoveredEnemySet.add(kind);
      }
    }

    const weaponsCount = WEAPON_IDS.filter((id) => unlockedWeaponSet.has(id)).length;
    const evosCount = WEAPON_IDS.filter((id) => unlockedEvoSet.has(id)).length;
    const enemiesCount = ENEMY_KINDS.filter((k) => discoveredEnemySet.has(k)).length;
    const totalEntries = WEAPON_IDS.length * 2 + ENEMY_KINDS.length;
    const totalDiscovered = weaponsCount + evosCount + enemiesCount;

    this.codexProgressEl.textContent = `${totalDiscovered} / ${totalEntries} Discovered`;

    this.codexTabsEl.innerHTML = `
      <button type="button" class="botw-codex-tab${this.codexTab === 'weapons' ? ' is-active' : ''}" data-codex-tab="weapons">
        <span>Weapons</span>
        <span class="botw-codex-tab-count">${weaponsCount} / ${WEAPON_IDS.length}</span>
      </button>
      <button type="button" class="botw-codex-tab${this.codexTab === 'evolutions' ? ' is-active' : ''}" data-codex-tab="evolutions">
        <span>Evolutions</span>
        <span class="botw-codex-tab-count">${evosCount} / ${WEAPON_IDS.length}</span>
      </button>
      <button type="button" class="botw-codex-tab${this.codexTab === 'bestiary' ? ' is-active' : ''}" data-codex-tab="bestiary">
        <span>Bestiary</span>
        <span class="botw-codex-tab-count">${enemiesCount} / ${ENEMY_KINDS.length}</span>
      </button>
    `;

    let gridHtml = '';
    if (this.codexTab === 'weapons') {
      for (const id of WEAPON_IDS) {
        const meta = WEAPON_META[id];
        const relic = RELIC_META[meta.evolutionRelic];
        const unlocked = unlockedWeaponSet.has(id);
        gridHtml += `
          <div class="botw-codex-card${unlocked ? '' : ' is-locked'}">
            <div class="botw-codex-card-head">
              <div class="botw-codex-icon" style="${unlocked ? `border-color:${esc(meta.accentColor)}` : ''}">
                ${WEAPON_ICONS[id] ?? getUpgradeIcon(id)}
              </div>
              <div class="botw-codex-head-meta">
                <div class="botw-codex-name">${unlocked ? esc(meta.name) : '???'}</div>
                <div class="botw-codex-badges">
                  <span class="botw-codex-tag">${unlocked ? `Max Lv ${meta.maxLevel}` : 'Locked'}</span>
                </div>
              </div>
            </div>
            <p class="botw-codex-desc">${unlocked ? esc(meta.description) : 'Acquire this weapon via Level-Up or Shrine Chest to record it in the Sheikah Compendium.'}</p>
            <div class="botw-codex-foot">
              <span class="botw-codex-recipe">${unlocked ? `Synergy: ${esc(relic.name)}` : 'Synergy: ???'}</span>
            </div>
          </div>
        `;
      }
    } else if (this.codexTab === 'evolutions') {
      for (const id of WEAPON_IDS) {
        const meta = WEAPON_META[id];
        const relic = RELIC_META[meta.evolutionRelic];
        const unlocked = unlockedEvoSet.has(id);
        const baseKnown = unlockedWeaponSet.has(id);
        const recipeText = unlocked || baseKnown
          ? `${meta.name} (Lv ${meta.maxLevel}) + ${relic.name}`
          : 'Max Weapon + Matching Synergy Relic';
        gridHtml += `
          <div class="botw-codex-card${unlocked ? ' is-evolved' : ' is-locked'}">
            <div class="botw-codex-card-head">
              <div class="botw-codex-icon" style="${unlocked ? 'border-color:#fde047' : ''}">
                ${WEAPON_ICONS[id] ?? getUpgradeIcon(id)}
              </div>
              <div class="botw-codex-head-meta">
                <div class="botw-codex-name">${unlocked ? `★ ${esc(meta.evolvedName)}` : '???'}</div>
                <div class="botw-codex-badges">
                  <span class="botw-codex-tag${unlocked ? ' is-evolved' : ''}">${unlocked ? 'Awakened' : 'Sealed'}</span>
                </div>
              </div>
            </div>
            <p class="botw-codex-desc">${unlocked ? esc(meta.evolvedDescription) : 'Claim a Shrine Chest or Level-Up evolution after pairing a Max Level weapon with its synergy relic.'}</p>
            <div class="botw-codex-foot">
              <span class="botw-codex-recipe">${esc(recipeText)}</span>
            </div>
          </div>
        `;
      }
    } else {
      for (const kind of ENEMY_KINDS) {
        const entry = ENEMY_CODEX_META[kind];
        const unlocked = discoveredEnemySet.has(kind);
        const kills = save.enemyKills[kind] ?? 0;
        const catLabel = entry.category === 'boss' ? 'Boss' : entry.category === 'elite' ? 'Elite' : 'Minion';
        gridHtml += `
          <div class="botw-codex-card${unlocked ? '' : ' is-locked'}">
            <div class="botw-codex-card-head">
              <div class="botw-codex-icon" style="${unlocked ? `border-color:${esc(entry.accentColor)}` : ''}">
                ${ENEMY_CODEX_ICONS[kind]}
              </div>
              <div class="botw-codex-head-meta">
                <div class="botw-codex-name">${unlocked ? esc(entry.name) : '???'}</div>
                <div class="botw-codex-badges">
                  <span class="botw-codex-tag is-${entry.category}">${catLabel}</span>
                </div>
              </div>
            </div>
            <p class="botw-codex-desc">${unlocked ? esc(entry.description) : 'Encounter this foe in Hyrule to log its combat profile.'}</p>
            <div class="botw-codex-foot">
              <span class="botw-stat-chip">${SKULL_ICON}<span>${formatNumber(kills)} Slain</span></span>
              <span>${unlocked ? 'Logged' : 'Undiscovered'}</span>
            </div>
          </div>
        `;
      }
    }

    this.codexGridEl.innerHTML = gridHtml;
    const st = save.stats;
    this.codexLifetimeEl.innerHTML = `
      <span>Runs<strong>${formatNumber(st.totalRuns)}</strong></span>
      <span>Victories<strong>${formatNumber(st.victories)}</strong></span>
      <span>Best<strong>${formatTime(st.bestTimeSec)}</strong></span>
      <span>Slain<strong>${formatNumber(st.totalKills)}</strong></span>
    `;
  }

  public showLevelUp(choices: UpgradeChoice[], level: number): void {
    this.levelUpKickerEl.textContent = `SPIRIT AWAKENING • LEVEL ${level}`;
    this.levelUpGridEl.innerHTML = '';

    choices.forEach((choice, idx) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `botw-upgrade-card${choice.isEvolution ? ' is-evolution' : ''}`;

      const badgeClass = choice.isEvolution
        ? 'is-evolution'
        : choice.isNew
          ? 'is-new'
          : '';
      const badgeLabel = choice.isEvolution
        ? 'EVOLUTION!'
        : choice.isNew
          ? 'NEW!'
          : `LV ${Math.max(1, choice.nextLevel - 1)} → ${choice.nextLevel}`;

      card.innerHTML = `
        <span class="botw-card-key">${idx + 1}</span>
        <span class="botw-card-badge ${badgeClass}">${badgeLabel}</span>
        <div class="botw-card-icon-wrap" style="border-color:${esc(choice.accentColor || '#e9c46a')}">
          ${getUpgradeIcon(choice.weaponId, choice.relicId)}
        </div>
        <div class="botw-card-name">${esc(choice.name)}</div>
        <div class="botw-card-sub">${esc(choice.subtitle)}</div>
        <p class="botw-card-desc">${esc(choice.description)}</p>
      `;

      card.addEventListener('click', () => {
        this.callbacks.onSelectUpgrade(choice);
      });
      this.levelUpGridEl.appendChild(card);
    });

    this.levelUpBackdrop.classList.remove('botw-hidden');
  }

  public hideLevelUp(): void {
    this.levelUpBackdrop.classList.add('botw-hidden');
  }

  public showChest(reward: UpgradeChoice, bonusRupees: number): void {
    if (bonusRupees > 0) {
      this.chestRupeesEl.innerHTML = `${RUPEE_ICON} +${formatNumber(bonusRupees)} Rupees`;
      this.chestRupeesEl.classList.remove('botw-hidden');
    } else {
      this.chestRupeesEl.classList.add('botw-hidden');
    }

    const badge = reward.isEvolution
      ? 'EVOLUTION!'
      : reward.isNew
        ? 'NEW!'
        : `LV ${reward.nextLevel}`;

    this.chestListEl.innerHTML = `
      <div class="botw-chest-item">
        <div class="botw-chest-item-icon">${getUpgradeIcon(reward.weaponId, reward.relicId)}</div>
        <div>
          <div class="botw-card-name">${esc(reward.name)} <span style="color:#fde047;font-size:12px;">(${badge})</span></div>
          <div class="botw-card-desc">${esc(reward.description)}</div>
        </div>
      </div>
    `;

    this.chestBackdrop.classList.remove('botw-hidden');
  }

  public hideChest(): void {
    this.chestBackdrop.classList.add('botw-hidden');
  }

  public spawnDamageNumber(evt: DamageNumberEvent, screenPos: { x: number; y: number }): void {
    const amount = Math.max(1, Math.round(evt.amount));
    const isHeal = Boolean(evt.isHeal);
    const kind: DamagePopupKind = isHeal
      ? 'heal'
      : evt.color === '#ff4d6d'
        ? 'playerHurt'
        : 'damage';

    // Spam merging: coalesce nearby hits within ~44 px & ~180 ms into one clean popping total
    let mergeTarget: PooledDamageNumber | null = null;
    let bestDistSq = DAMAGE_MERGE_RADIUS_SQ;
    for (let i = 0; i < this.dmgPool.length; i++) {
      const cand = this.dmgPool[i];
      if (!cand.active || cand.kind !== kind) continue;
      if (this.uiClock - cand.lastMergeTime > DAMAGE_MERGE_WINDOW_SEC) continue;
      const dx = cand.x - screenPos.x;
      const dy = cand.y - (screenPos.y - 10);
      const distSq = dx * dx + dy * dy;
      if (distSq <= bestDistSq) {
        bestDistSq = distSq;
        mergeTarget = cand;
      }
    }

    if (mergeTarget) {
      mergeTarget.amount += amount;
      mergeTarget.lastMergeTime = this.uiClock;
      mergeTarget.age = Math.min(mergeTarget.age, 0.06);
      if (evt.isCrit && !mergeTarget.isCrit) {
        mergeTarget.isCrit = true;
        mergeTarget.duration = 0.98;
      }
      mergeTarget.x = mergeTarget.x * 0.65 + screenPos.x * 0.35;
      mergeTarget.y = Math.min(mergeTarget.y, screenPos.y - 10);
      mergeTarget.vy = mergeTarget.isCrit ? -72 : -54;
      mergeTarget.popToggle = !mergeTarget.popToggle;

      mergeTarget.textEl.textContent = mergeTarget.isHeal
        ? `+${mergeTarget.amount}`
        : mergeTarget.isCrit
          ? `${mergeTarget.amount}!`
          : String(mergeTarget.amount);
      mergeTarget.el.className = `botw-dmg-num${mergeTarget.isCrit ? ' is-crit' : ''}${mergeTarget.isHeal ? ' is-heal' : ''}`;
      mergeTarget.el.style.color = mergeTarget.isCrit ? '' : (evt.color ?? mergeTarget.el.style.color);
      mergeTarget.textEl.className = `botw-dmg-text ${mergeTarget.popToggle ? 'is-pop-a' : 'is-pop-b'}`;
      if (mergeTarget.lastOpacityKey !== 1000) {
        mergeTarget.lastOpacityKey = 1000;
        mergeTarget.el.style.opacity = '1';
      }
      mergeTarget.lastXKey = Math.round(mergeTarget.x * 10);
      mergeTarget.lastYKey = Math.round(mergeTarget.y * 10);
      mergeTarget.el.style.transform = `translate3d(${(mergeTarget.lastXKey * 0.1).toFixed(1)}px, ${(mergeTarget.lastYKey * 0.1).toFixed(1)}px, 0)`;
      return;
    }

    // Find an inactive slot or recycle the oldest active one
    let slot: PooledDamageNumber | null = null;
    let oldest = this.dmgPool[0];
    for (let i = 0; i < this.dmgPool.length; i++) {
      const d = this.dmgPool[i];
      if (!d.active) {
        slot = d;
        break;
      }
      if (d.age > oldest.age) {
        oldest = d;
      }
    }
    if (!slot) slot = oldest;

    const wasInactive = !slot.active;
    slot.active = true;
    slot.age = 0;
    slot.lastMergeTime = this.uiClock;
    slot.duration = evt.isCrit ? 0.96 : isHeal ? 0.9 : 0.76;
    slot.x = screenPos.x + (rng() * 18 - 9);
    slot.y = screenPos.y - 10 + (rng() * 8 - 4);
    slot.vx = (rng() - 0.5) * 24;
    slot.vy = evt.isCrit ? -74 : -56;
    slot.amount = amount;
    slot.kind = kind;
    slot.isCrit = evt.isCrit;
    slot.isHeal = isHeal;
    slot.popToggle = !slot.popToggle;

    slot.textEl.textContent = isHeal ? `+${amount}` : evt.isCrit ? `${amount}!` : String(amount);
    slot.el.className = `botw-dmg-num${evt.isCrit ? ' is-crit' : ''}${isHeal ? ' is-heal' : ''}`;
    slot.el.style.color = evt.isCrit ? '' : (evt.color ?? '');
    slot.textEl.className = `botw-dmg-text ${slot.popToggle ? 'is-pop-a' : 'is-pop-b'}`;
    if (wasInactive) {
      slot.el.style.display = 'block';
    }
    slot.lastOpacityKey = 1000;
    slot.el.style.opacity = '1';
    slot.lastXKey = Math.round(slot.x * 10);
    slot.lastYKey = Math.round(slot.y * 10);
    slot.el.style.transform = `translate3d(${(slot.lastXKey * 0.1).toFixed(1)}px, ${(slot.lastYKey * 0.1).toFixed(1)}px, 0)`;
  }

  private updateDamageNumbers(dt: number): void {
    for (let i = 0; i < this.dmgPool.length; i++) {
      const d = this.dmgPool[i];
      if (!d.active) continue;

      d.age += dt;
      if (d.age >= d.duration) {
        d.active = false;
        d.lastOpacityKey = 0;
        d.el.style.opacity = '0';
        d.el.style.display = 'none';
        continue;
      }

      const t = d.age / d.duration;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      // Smooth upward deceleration into crisp hold, then gentle float-fade out
      const drag = Math.exp(-3.4 * dt);
      d.vx *= drag;
      d.vy *= drag;

      // Hold cleanly at full opacity through ~66%, then ease out cleanly
      const opacity = t > 0.66 ? Math.max(0, 1 - (t - 0.66) / 0.34) : 1;
      const opKey = Math.round(opacity * 1000);
      if (opKey !== d.lastOpacityKey) {
        d.lastOpacityKey = opKey;
        d.el.style.opacity = opKey === 1000 ? '1' : (opKey * 0.001).toFixed(3);
      }

      const xKey = Math.round(d.x * 10);
      const yKey = Math.round(d.y * 10);
      if (xKey !== d.lastXKey || yKey !== d.lastYKey) {
        d.lastXKey = xKey;
        d.lastYKey = yKey;
        d.el.style.transform = `translate3d(${(xKey * 0.1).toFixed(1)}px, ${(yKey * 0.1).toFixed(1)}px, 0)`;
      }
    }
  }

  public showBanner(title: string, subtitle?: string, accent?: string, duration = 2.0): void {
    this.applyBannerContent(title, subtitle, accent);
    this.manualBannerTimer = Math.min(2.2, Math.max(1.4, duration));
    this.setBannerVisible(true);
  }

  public triggerScreenFlash(color: string, opacity = 0.38, duration = 0.32): void {
    this.screenFlashEl.style.background = color;
    this.flashMaxOpacity = Math.max(0, Math.min(0.85, opacity));
    this.flashDuration = Math.max(0.05, duration);
    this.flashAge = 0;
    this.screenFlashEl.style.opacity = this.flashMaxOpacity.toFixed(3);
  }

  public dispose(): void {
    this.resetTouchJoystick();
    window.removeEventListener('resize', this.handleResizeBound);
    window.removeEventListener('blur', this.handleBlurOrHideBound);
    document.removeEventListener('visibilitychange', this.handleBlurOrHideBound);
    this.root.remove();
  }
}
