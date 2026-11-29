import './styles.css';
import {
  HERO_ANIM_STATES,
  type BiomePhase,
  type DamageNumberEvent,
  type GamePhase,
  type HeroAnimState,
  type HudSnapshot,
  type IUIManager,
  type UICallbacks,
  type UpgradeChoice,
} from '../types';
import {
  CHEST_EMBLEM_SVG,
  getUpgradeIcon,
  heartSvg,
  PAUSE_ICON,
  RUPEE_ICON,
  SHEIKAH_CORNERS,
  SKULL_ICON,
  SOUND_OFF_ICON,
  SOUND_ON_ICON,
  TITLE_EMBLEM_SVG,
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
  levelUp: 'Level Up',
};

const SHOWCASE_ANGLES: ReadonlyArray<{ label: string; deg: number }> = [
  { label: 'Front 3/4', deg: 28 },
  { label: 'Front', deg: 0 },
  { label: 'Side Profile', deg: 90 },
  { label: 'Back 3/4', deg: 150 },
];

const STAMINA_CIRCUMFERENCE = 2 * Math.PI * 16; // r=16 in 44x44 viewBox
const DAMAGE_POOL_SIZE = 48;
const DAMAGE_MERGE_RADIUS_SQ = 44 * 44;
const DAMAGE_MERGE_WINDOW_SEC = 0.18;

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
  private summaryKickerEl: HTMLDivElement;
  private summaryTitleEl: HTMLHeadingElement;
  private summaryStatsEl: HTMLDivElement;
  private summaryBreakdownEl: HTMLDivElement;
  private showcaseOverlay: HTMLDivElement;
  private showcaseStateBtns = new Map<HeroAnimState, HTMLButtonElement>();
  private showcaseAngleBtns = new Map<number, HTMLButtonElement>();
  private showcaseCycleBtn: HTMLButtonElement;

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
          <button type="button" class="botw-btn botw-btn-primary" data-act="start">Begin Journey</button>
          <button type="button" class="botw-btn botw-btn-cyan" data-act="showcase">Hero Showcase</button>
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
    this.summaryBackdrop.innerHTML = `
      <div class="botw-panel botw-summary-box">
        ${SHEIKAH_CORNERS}
        <div class="botw-modal-kicker" data-el="sumKicker">CHRONICLE OF HYRULE</div>
        <h2 class="botw-modal-title" data-el="sumTitle">Fallen in the Wild</h2>
        <div class="botw-summary-stats" data-el="sumStats"></div>
        <div class="botw-dmg-breakdown" data-el="sumBreakdown"></div>
        <div class="botw-title-actions">
          <button type="button" class="botw-btn botw-btn-primary" data-act="playAgain">Play Again</button>
          <button type="button" class="botw-btn" data-act="returnTitle">Title Screen</button>
        </div>
      </div>
    `;
    this.summaryKickerEl = this.summaryBackdrop.querySelector('[data-el="sumKicker"]') as HTMLDivElement;
    this.summaryTitleEl = this.summaryBackdrop.querySelector('[data-el="sumTitle"]') as HTMLHeadingElement;
    this.summaryStatsEl = this.summaryBackdrop.querySelector('[data-el="sumStats"]') as HTMLDivElement;
    this.summaryBreakdownEl = this.summaryBackdrop.querySelector('[data-el="sumBreakdown"]') as HTMLDivElement;
    (this.summaryBackdrop.querySelector('[data-act="playAgain"]') as HTMLButtonElement).addEventListener('click', () => {
      this.callbacks.onRestart();
    });
    (this.summaryBackdrop.querySelector('[data-act="returnTitle"]') as HTMLButtonElement).addEventListener('click', () => {
      this.callbacks.onReturnTitle();
    });
    this.root.appendChild(this.summaryBackdrop);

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
        this.renderSummary(snapshot);
      }
    } else {
      this.lastSummaryPhase = null;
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

    const inModal =
      phase === 'levelup' ||
      phase === 'chest' ||
      phase === 'paused' ||
      phase === 'gameover' ||
      phase === 'victory';

    this.titleEl.classList.toggle('botw-hidden', phase !== 'title');
    this.hudEl.classList.toggle('botw-hidden', !inRun);
    this.xpTrackEl.classList.toggle('botw-hidden', !inRun);
    // Hide top-right mute/pause controls while modals are open so they never overlap modal cards on mobile
    this.topRightEl.classList.toggle('botw-hidden', inModal);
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
          html += '<div class="botw-slot"></div>';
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
      let html = '<span class="botw-slot-tag">Relics</span>';
      for (let i = 0; i < 6; i++) {
        const r = snapshot.relics[i];
        if (!r) {
          html += '<div class="botw-slot"></div>';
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
    const isVictory = snapshot.phase === 'victory';
    this.summaryKickerEl.textContent = isVictory
      ? 'DAWN BREAKS OVER HYRULE'
      : 'CHRONICLE OF THE WILD';
    this.summaryTitleEl.textContent = isVictory ? 'Victory Achieved' : 'Fallen in the Wild';

    const p = snapshot.player;
    this.summaryStatsEl.innerHTML = `
      <div class="botw-summary-cell">
        <div class="botw-summary-label">Survived</div>
        <div class="botw-summary-value">${formatTime(snapshot.timeSec)}</div>
      </div>
      <div class="botw-summary-cell">
        <div class="botw-summary-label">Level</div>
        <div class="botw-summary-value">${p.level}</div>
      </div>
      <div class="botw-summary-cell">
        <div class="botw-summary-label">Foes Felled</div>
        <div class="botw-summary-value">${formatNumber(p.kills)}</div>
      </div>
      <div class="botw-summary-cell">
        <div class="botw-summary-label">Rupees</div>
        <div class="botw-summary-value">${formatNumber(p.rupees)}</div>
      </div>
    `;

    const stats = [...snapshot.weaponDamageStats].sort((a, b) => b.totalDamage - a.totalDamage);
    const maxDmg = Math.max(1, ...stats.map((s) => s.totalDamage));

    if (stats.length === 0) {
      this.summaryBreakdownEl.innerHTML = '';
      return;
    }

    let html = '<div class="botw-dmg-breakdown-title">Damage Breakdown by Weapon</div>';
    for (const s of stats) {
      const pct = Math.max(4, Math.min(100, (s.totalDamage / maxDmg) * 100));
      const barBg = s.evolved
        ? 'linear-gradient(90deg, #f59e0b, #fde047)'
        : `linear-gradient(90deg, #0ea5e9, ${esc(s.accentColor || '#38e8ff')})`;
      html += `
        <div class="botw-dmg-row">
          <span>${s.evolved ? '★ ' : ''}${esc(s.name)}</span>
          <div class="botw-dmg-bar-track">
            <div class="botw-dmg-bar-fill" style="width:${pct.toFixed(1)}%;background:${barBg};"></div>
          </div>
          <span class="botw-dmg-val">${formatNumber(s.totalDamage)} <small>(${formatNumber(s.dps)}/s)</small></span>
        </div>
      `;
    }
    this.summaryBreakdownEl.innerHTML = html;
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
    this.root.remove();
  }
}
