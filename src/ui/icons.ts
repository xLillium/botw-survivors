/**
 * Bespoke crisp inline SVG artwork & icons in Breath of the Wild Sheikah Slate aesthetic.
 */

export const WEAPON_ICONS: Record<string, string> = {
  broadsword: `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M36 6L41 7L39 13L21 31L17 27L36 6Z" fill="#bae6fd" stroke="#f8fafc" stroke-width="1.3" stroke-linejoin="round"/>
    <path d="M36 9L20 26" stroke="#38e8ff" stroke-width="1.6" stroke-linecap="round"/>
    <path d="M13 24L24 35L21 37L17 33L11 39L9 37L15 31L11 27L13 24Z" fill="#e9c46a" stroke="#fef3c7" stroke-width="1.2" stroke-linejoin="round"/>
    <circle cx="18.5" cy="29.5" r="2.2" fill="#38e8ff"/>
  </svg>`,

  boomerang: `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M10 14C15 8 28 9 36 17C41 22 41 33 36 39C33 33 33 25 28 21C23 17 15 18 10 14Z" fill="#e9c46a" stroke="#fef3c7" stroke-width="1.5" stroke-linejoin="round"/>
    <path d="M16 13.5C22 12 29 14.5 33.5 20.5" stroke="#38e8ff" stroke-width="2" stroke-linecap="round"/>
    <path d="M29 16L33 13M34 22L38 20" stroke="#7dd3fc" stroke-width="1.4" stroke-linecap="round"/>
  </svg>`,

  bomb: `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
    <circle cx="24" cy="26" r="14" fill="rgba(56,232,255,0.22)" stroke="#38e8ff" stroke-width="2.2"/>
    <circle cx="24" cy="26" r="9.5" stroke="#7dd3fc" stroke-width="1.3" stroke-dasharray="3 2.5"/>
    <circle cx="24" cy="26" r="4.2" fill="#38e8ff"/>
    <path d="M20 12H28L27 8H21L20 12Z" fill="#e9c46a" stroke="#fef3c7" stroke-width="1.2"/>
    <path d="M24 8C25 5 28 4 31 5" stroke="#38e8ff" stroke-width="1.8" stroke-linecap="round"/>
    <circle cx="32" cy="5.5" r="2" fill="#e0f2fe"/>
  </svg>`,

  orbiter: `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
    <ellipse cx="24" cy="24" rx="17" ry="7.5" transform="rotate(-28 24 24)" stroke="#38e8ff" stroke-width="1.6"/>
    <ellipse cx="24" cy="24" rx="17" ry="7.5" transform="rotate(28 24 24)" stroke="#e9c46a" stroke-width="1.5"/>
    <circle cx="24" cy="24" r="6" fill="#0ea5e9" stroke="#e0f2fe" stroke-width="1.5"/>
    <circle cx="11" cy="17" r="3" fill="#38e8ff"/>
    <circle cx="37" cy="31" r="3" fill="#e9c46a"/>
  </svg>`,

  lightning: `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M27 6L12 26H23L19 42L36 21H25L27 6Z" fill="#facc15" stroke="#fef9c3" stroke-width="1.6" stroke-linejoin="round"/>
    <path d="M25 11L16 24H24L22 36" stroke="#38e8ff" stroke-width="1.3" stroke-linecap="round"/>
  </svg>`,

  whirlwind: `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M10 17C14 11 26 10 34 14C39 16.5 39 22 32 23C25 24 14 22 14 27C14 31 23 32 30 30" stroke="#34d399" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M13 22C19 19 29 19.5 34 17.5" stroke="#a7f3d0" stroke-width="1.6" stroke-linecap="round"/>
    <path d="M17 34C22 36 29 36 33 34" stroke="#38e8ff" stroke-width="2" stroke-linecap="round"/>
    <path d="M21 39H27" stroke="#e9c46a" stroke-width="1.8" stroke-linecap="round"/>
  </svg>`,
};

export const RELIC_ICONS: Record<string, string> = {
  heartyElixir: `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M20 9H28V14L35 23C37 26 37 32 34 36C31 39 17 39 14 36C11 32 11 26 13 23L20 14V9Z" fill="rgba(255,59,92,0.28)" stroke="#e9c46a" stroke-width="1.8" stroke-linejoin="round"/>
    <path d="M18 9H30" stroke="#fef3c7" stroke-width="2.2" stroke-linecap="round"/>
    <path d="M24 33C24 33 17.5 28.8 17.5 24.5C17.5 22.3 19.2 20.8 21.1 20.8C22.4 20.8 23.4 21.6 24 22.6C24.6 21.6 25.6 20.8 26.9 20.8C28.8 20.8 30.5 22.3 30.5 24.5C30.5 28.8 24 33 24 33Z" fill="#ff3b5c" stroke="#ffe4e6" stroke-width="1"/>
  </svg>`,

  hylianBoots: `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M16 12H26V26L36 30C38 31 38 35 35 36H14V12H16Z" fill="#b45309" stroke="#e9c46a" stroke-width="1.8" stroke-linejoin="round"/>
    <path d="M14 28H26" stroke="#fde68a" stroke-width="1.5"/>
    <path d="M11 19L19 15L17 21L10 23L11 19Z" fill="#38e8ff" stroke="#e0f2fe" stroke-width="1.1"/>
    <path d="M9 14L17 11" stroke="#7dd3fc" stroke-width="1.6" stroke-linecap="round"/>
  </svg>`,

  staminaVessel: `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
    <circle cx="24" cy="24" r="14" stroke="rgba(56,229,110,0.28)" stroke-width="5"/>
    <circle cx="24" cy="24" r="14" stroke="#38e56e" stroke-width="4.5" stroke-dasharray="68 20" stroke-linecap="round"/>
    <circle cx="24" cy="24" r="7" fill="rgba(56,229,110,0.2)" stroke="#bbf7d0" stroke-width="1.5"/>
    <path d="M24 17V31M17 24H31" stroke="#e9c46a" stroke-width="1.5" stroke-linecap="round"/>
  </svg>`,

  barbarianBand: `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M10 26C10 18 16 13 24 13C32 13 38 18 38 26V31H10V26Z" fill="#991b1b" stroke="#e9c46a" stroke-width="1.8" stroke-linejoin="round"/>
    <path d="M14 17L9 9L17 14M34 17L39 9L31 14" fill="#fef3c7" stroke="#e9c46a" stroke-width="1.3" stroke-linejoin="round"/>
    <path d="M15 24L20 20L24 25L28 20L33 24" stroke="#fde047" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`,

  magnetRune: `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M14 14V25C14 31 18.5 35 24 35C29.5 35 34 31 34 25V14" stroke="#f97316" stroke-width="5.5" stroke-linecap="round"/>
    <rect x="11" y="10" width="6" height="6" rx="1" fill="#e9c46a"/>
    <rect x="31" y="10" width="6" height="6" rx="1" fill="#e9c46a"/>
    <path d="M19 9C21.5 6.5 26.5 6.5 29 9" stroke="#38e8ff" stroke-width="1.8" stroke-linecap="round"/>
    <path d="M21 13C22.5 11.5 25.5 11.5 27 13" stroke="#7dd3fc" stroke-width="1.5" stroke-linecap="round"/>
  </svg>`,

  ancientCore: `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
    <polygon points="24,6 39,15 39,33 24,42 9,33 9,15" fill="rgba(56,232,255,0.16)" stroke="#e9c46a" stroke-width="1.8"/>
    <circle cx="24" cy="24" r="9.5" stroke="#38e8ff" stroke-width="2"/>
    <circle cx="24" cy="24" r="4.5" fill="#38e8ff"/>
    <path d="M24 10V14.5M24 33.5V38M12 17L16 19.5M32 28.5L36 31M36 17L32 19.5M16 28.5L12 31" stroke="#e9c46a" stroke-width="1.4" stroke-linecap="round"/>
  </svg>`,
};

export function getUpgradeIcon(weaponId?: string, relicId?: string): string {
  if (weaponId && WEAPON_ICONS[weaponId]) return WEAPON_ICONS[weaponId];
  if (relicId && RELIC_ICONS[relicId]) return RELIC_ICONS[relicId];
  return RELIC_ICONS.ancientCore;
}

export function heartSvg(state: 'full' | 'half' | 'empty'): string {
  if (state === 'full') {
    return `<svg class="botw-heart-svg is-full" viewBox="0 0 24 24" fill="none">
      <path d="M12 20.6C12 20.6 3.5 15.1 3.5 8.9C3.5 5.8 5.9 3.6 8.6 3.6C10.3 3.6 11.4 4.5 12 5.6C12.6 4.5 13.7 3.6 15.4 3.6C18.1 3.6 20.5 5.8 20.5 8.9C20.5 15.1 12 20.6 12 20.6Z" fill="#ff3355" stroke="#f6d88b" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M7.3 7.2C8 6.2 9 5.9 9.8 6.2" stroke="#ffd1dc" stroke-width="1.4" stroke-linecap="round"/>
    </svg>`;
  }
  if (state === 'half') {
    return `<svg class="botw-heart-svg is-half" viewBox="0 0 24 24" fill="none">
      <path d="M12 20.6C12 20.6 3.5 15.1 3.5 8.9C3.5 5.8 5.9 3.6 8.6 3.6C10.3 3.6 11.4 4.5 12 5.6C12.6 4.5 13.7 3.6 15.4 3.6C18.1 3.6 20.5 5.8 20.5 8.9C20.5 15.1 12 20.6 12 20.6Z" fill="rgba(18,22,26,0.72)" stroke="rgba(233,196,106,0.65)" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M12 20.6C12 20.6 3.5 15.1 3.5 8.9C3.5 5.8 5.9 3.6 8.6 3.6C10.3 3.6 11.4 4.5 12 5.6V20.6Z" fill="#ff3355"/>
    </svg>`;
  }
  return `<svg class="botw-heart-svg is-empty" viewBox="0 0 24 24" fill="none">
    <path d="M12 20.6C12 20.6 3.5 15.1 3.5 8.9C3.5 5.8 5.9 3.6 8.6 3.6C10.3 3.6 11.4 4.5 12 5.6C12.6 4.5 13.7 3.6 15.4 3.6C18.1 3.6 20.5 5.8 20.5 8.9C20.5 15.1 12 20.6 12 20.6Z" fill="rgba(15,19,24,0.68)" stroke="rgba(233,196,106,0.34)" stroke-width="1.3" stroke-linejoin="round"/>
  </svg>`;
}

export const RUPEE_ICON = `<svg viewBox="0 0 20 20" fill="none" class="botw-inline-icon">
  <polygon points="10,1.5 16,6 16,14 10,18.5 4,14 4,6" fill="#22c55e" stroke="#bbf7d0" stroke-width="1.3" stroke-linejoin="round"/>
  <polygon points="10,4.5 13,7 13,13 10,15.5 7,13 7,7" fill="#4ade80"/>
</svg>`;

export const SKULL_ICON = `<svg viewBox="0 0 20 20" fill="none" class="botw-inline-icon">
  <path d="M10 2.5C6.4 2.5 3.8 5.1 3.8 8.4C3.8 10.6 4.9 12.4 6.5 13.4V16H13.5V13.4C15.1 12.4 16.2 10.6 16.2 8.4C16.2 5.1 13.6 2.5 10 2.5Z" fill="#e2e8f0" stroke="#94a3b8" stroke-width="1.1"/>
  <circle cx="7.7" cy="9.2" r="1.4" fill="#111827"/>
  <circle cx="12.3" cy="9.2" r="1.4" fill="#111827"/>
  <path d="M8.5 14V16M11.5 14V16" stroke="#111827" stroke-width="1.1"/>
</svg>`;

export const SOUND_ON_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
  <path d="M11 5L6 9H3V15H6L11 19V5Z" fill="currentColor" fill-opacity="0.22"/>
  <path d="M15.5 8.5C16.8 9.8 16.8 14.2 15.5 15.5"/>
  <path d="M18.6 5.8C21.3 8.8 21.3 15.2 18.6 18.2"/>
</svg>`;

export const SOUND_OFF_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
  <path d="M11 5L6 9H3V15H6L11 19V5Z" fill="currentColor" fill-opacity="0.16"/>
  <path d="M22 9L16 15M16 9L22 15"/>
</svg>`;

export const PAUSE_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
  <rect x="6.5" y="5" width="3.8" height="14" rx="1" fill="currentColor" fill-opacity="0.35"/>
  <rect x="13.7" y="5" width="3.8" height="14" rx="1" fill="currentColor" fill-opacity="0.35"/>
</svg>`;

export const SHEIKAH_CORNERS = `
  <svg class="botw-corner tl" viewBox="0 0 20 20" fill="none"><path d="M1 19V5L5 1H19" stroke="#e9c46a" stroke-width="1.4"/><circle cx="5.5" cy="5.5" r="1.5" fill="#38e8ff"/></svg>
  <svg class="botw-corner tr" viewBox="0 0 20 20" fill="none"><path d="M19 19V5L15 1H1" stroke="#e9c46a" stroke-width="1.4"/><circle cx="14.5" cy="5.5" r="1.5" fill="#38e8ff"/></svg>
  <svg class="botw-corner bl" viewBox="0 0 20 20" fill="none"><path d="M1 1V15L5 19H19" stroke="#e9c46a" stroke-width="1.4"/><circle cx="5.5" cy="14.5" r="1.5" fill="#38e8ff"/></svg>
  <svg class="botw-corner br" viewBox="0 0 20 20" fill="none"><path d="M19 1V15L15 19H1" stroke="#e9c46a" stroke-width="1.4"/><circle cx="14.5" cy="14.5" r="1.5" fill="#38e8ff"/></svg>
`;

export const TITLE_EMBLEM_SVG = `<svg class="botw-title-emblem" viewBox="0 0 180 62" fill="none" xmlns="http://www.w3.org/2000/svg">
  <path d="M12 31H66M114 31H168" stroke="url(#em-line)" stroke-width="1.4" stroke-linecap="round"/>
  <path d="M62 24L74 31L62 38M118 24L106 31L118 38" stroke="#e9c46a" stroke-width="1.2" stroke-opacity="0.8"/>
  <polygon points="90,8 109,31 90,54 71,31" fill="rgba(18,22,26,0.7)" stroke="#e9c46a" stroke-width="1.6"/>
  <polygon points="90,14 103,31 90,48 77,31" stroke="#38e8ff" stroke-width="1.1" stroke-opacity="0.85"/>
  <path d="M90 3L93 26H98L94 31L91.5 58L90 60L88.5 58L86 31L82 26H87L90 3Z" fill="url(#em-sword)" stroke="#fef9c3" stroke-width="0.9"/>
  <circle cx="90" cy="31" r="3.4" fill="#38e8ff"/>
  <defs>
    <linearGradient id="em-line" x1="12" y1="31" x2="168" y2="31" gradientUnits="userSpaceOnUse">
      <stop stop-color="#e9c46a" stop-opacity="0"/>
      <stop offset="0.35" stop-color="#e9c46a"/>
      <stop offset="0.65" stop-color="#e9c46a"/>
      <stop offset="1" stop-color="#e9c46a" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="em-sword" x1="90" y1="3" x2="90" y2="60" gradientUnits="userSpaceOnUse">
      <stop stop-color="#e0f2fe"/>
      <stop offset="0.55" stop-color="#e9c46a"/>
      <stop offset="1" stop-color="#38e8ff"/>
    </linearGradient>
  </defs>
</svg>`;

export const CHEST_EMBLEM_SVG = `<svg class="botw-chest-svg" viewBox="0 0 80 68" fill="none" xmlns="http://www.w3.org/2000/svg">
  <rect x="10" y="24" width="60" height="36" rx="4" fill="#1e293b" stroke="#e9c46a" stroke-width="2.2"/>
  <path d="M8 25L15 11H65L72 25H8Z" fill="#283548" stroke="#e9c46a" stroke-width="2.2" stroke-linejoin="round"/>
  <path d="M10 32H70" stroke="#38e8ff" stroke-width="1.6"/>
  <rect x="34" y="24" width="12" height="15" rx="2" fill="#e9c46a" stroke="#fef9c3" stroke-width="1.2"/>
  <circle cx="40" cy="31.5" r="2.8" fill="#38e8ff"/>
  <path d="M40 3V9M24 6L27 10M56 6L53 10" stroke="#fde047" stroke-width="2" stroke-linecap="round"/>
</svg>`;
