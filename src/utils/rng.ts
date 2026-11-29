/**
 * Fast, zero-allocation deterministic PRNG (Mulberry32) for gameplay, spawning,
 * progression, pickups, enemies, weapons, character micro-motion, and world VFX.
 */

const DEFAULT_SEED = 1337;

let baseSeed: number = DEFAULT_SEED >>> 0;
let state: number = baseSeed;

/**
 * Normalizes a numeric seed to an unsigned 32-bit integer, stores it as the
 * active baseSeed, and resets the generator state to that seed.
 */
export function setSeed(seed: number): void {
  const normalized = Number.isFinite(seed) ? (seed >>> 0) : DEFAULT_SEED;
  baseSeed = normalized;
  state = normalized;
}

/**
 * Resets the active PRNG state back to baseSeed without changing baseSeed.
 */
export function resetSeed(): void {
  state = baseSeed;
}

/**
 * Returns the current normalized uint32 baseSeed.
 */
export function getSeed(): number {
  return baseSeed;
}

/**
 * Returns a deterministic floating-point number in [0, 1) using Mulberry32.
 */
export function rng(): number {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/**
 * Returns a deterministic floating-point number in [min, max).
 */
export function rngRange(min: number, max: number): number {
  return min + rng() * (max - min);
}

/**
 * Returns a deterministic integer in the inclusive range [min, max].
 * If min > max, the bounds are swapped.
 */
export function rngInt(min: number, max: number): number {
  let lo = Math.ceil(min);
  let hi = Math.floor(max);
  if (lo > hi) {
    const tmp = lo;
    lo = hi;
    hi = tmp;
  }
  return lo + Math.floor(rng() * (hi - lo + 1));
}
