/**
 * Deterministic terrain elevation, dirt-path masking, and plaza masks
 * shared across WorldManager, GrassSystem, and HyruleProps so terrain,
 * grass blades, trees, ruins, hero, enemies, and pickups align seamlessly.
 */

export const PLAYABLE_RADIUS = 86;
export const TERRAIN_HALF_SIZE = 185;
export const SHRINE_PLAZA_RADIUS = 3.4;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Smooth continuous heightfield for Hyrule Field / Great Plateau.
 * - Flat level shrine plaza around (0, 0) for crisp spawns and showcase framing.
 * - Gentle rolling sunlit hills across the playable meadow (r = 10..84).
 * - Rising terraced valley perimeter ridges beyond r > 86 so the world feels
 *   naturally enclosed in a picturesque highland basin.
 */
export function sampleGroundHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);

  // Smooth plateau flattening around central shrine dais & showcase run meadow
  const plazaBlend = smoothstep(7.2, 16.5, r);

  // Rolling Great Plateau meadow undulation (broad, gentle, fun to kite on)
  const rolling =
    Math.sin(x * 0.042 + 0.4) * Math.cos(z * 0.038 - 0.3) * 1.45 +
    Math.sin(x * 0.085 - z * 0.062 + 1.1) * 0.55 +
    Math.cos((x + z) * 0.025 - 0.7) * 0.85 +
    Math.sin(x * 0.14 + z * 0.13) * 0.16;

  // Keep the immediate north-west showcase vista corridor gentle & picturesque
  const vistaDist = Math.hypot(x * 0.75, (z + 22) * 0.55);
  const vistaCalm = 0.55 + 0.45 * smoothstep(6, 22, vistaDist);

  // Outer perimeter natural highland hills (r > 82)
  const rimT = smoothstep(PLAYABLE_RADIUS - 4, PLAYABLE_RADIUS + 42, r);
  const rimAngle = Math.atan2(z, x);
  const rimVariation =
    1.0 +
    0.38 * Math.sin(rimAngle * 5.0 + 0.7) +
    0.26 * Math.cos(rimAngle * 8.0 - 1.2) +
    0.18 * Math.sin(rimAngle * 13.0 + 2.1);
  const perimeterRise = rimT * rimT * 17.5 * rimVariation;

  // Distant scenic hill mounds outside playable boundary
  const outerRidges =
    smoothstep(PLAYABLE_RADIUS + 10, PLAYABLE_RADIUS + 65, r) *
    (Math.sin(x * 0.048) * Math.cos(z * 0.044) * 5.5 + 3.2);

  return rolling * plazaBlend * vistaCalm + perimeterRise + outerRidges;
}

/**
 * Returns [0..1] indicating whether (x, z) lies on one of the winding
 * sandy-ochre Hyrule dirt trails radiating from the central shrine plaza.
 */
export function sampleDirtPathMask(x: number, z: number): number {
  const r = Math.hypot(x, z);
  if (r < 7.5 || r > PLAYABLE_RADIUS + 18) return 0;

  // Four gracefully curving radial paths (North-ish shrine road, East, South, West)
  const pathHalfWidth = 2.65;
  let best = 0;

  // Path 1: South-North winding road emerging beyond the inner shrine meadow
  const curveX1 = Math.sin(z * 0.045) * 6.5 + Math.cos(z * 0.022) * 2.5 - 2.5;
  const dist1 = Math.abs(x - curveX1 * smoothstep(8, 22, Math.abs(z)));
  best = Math.max(best, 1 - smoothstep(pathHalfWidth * 0.45, pathHalfWidth, dist1));

  // Path 2: West-East winding road
  const curveZ2 = Math.sin(x * 0.041 + 0.8) * 7.0 - Math.sin(0.8) * 7.0;
  const dist2 = Math.abs(z - curveZ2 * smoothstep(8, 22, Math.abs(x)));
  best = Math.max(best, 1 - smoothstep(pathHalfWidth * 0.45, pathHalfWidth, dist2));

  // Path 3: Gentle scenic ring trail around r ~ 36
  const ringR = 36 + Math.sin(Math.atan2(z, x) * 3.0 + 0.5) * 4.2;
  const distRing = Math.abs(r - ringR);
  best = Math.max(best, 0.82 * (1 - smoothstep(1.1, 2.35, distRing)));

  const fadeIn = smoothstep(7.5, 11.5, r);
  const fadeOut = 1 - smoothstep(PLAYABLE_RADIUS - 8, PLAYABLE_RADIUS + 10, r);
  return best * fadeIn * fadeOut;
}

/**
 * Returns [0..1] for the central ancient Sheikah stone plaza.
 */
export function samplePlazaMask(x: number, z: number): number {
  const r = Math.hypot(x, z);
  return 1 - smoothstep(SHRINE_PLAZA_RADIUS - 1.1, SHRINE_PLAZA_RADIUS + 0.7, r);
}

/**
 * Fast 2D deterministic value hash in [0..1] for procedural scattering.
 */
export function hash2D(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

/**
 * Smooth 2D value noise in [0..1].
 */
export function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2D(ix, iz);
  const b = hash2D(ix + 1, iz);
  const c = hash2D(ix, iz + 1);
  const d = hash2D(ix + 1, iz + 1);

  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

/**
 * Shared macro meadow tone [0..1] used by both WorldManager terrain vertex coloring
 * and GrassSystem root-to-terrain blending so grass blades root seamlessly into the meadow.
 */
export function sampleMeadowTone(x: number, z: number, y: number): number {
  const nMacro = valueNoise2D(x * 0.032 + 4.1, z * 0.032 - 2.3);
  const nMid = valueNoise2D(x * 0.085 - 7.5, z * 0.085 + 5.2);
  const elevGlow = Math.max(0, Math.min(1, (y + 1.2) * 0.28));
  return Math.max(0, Math.min(1, nMacro * 0.60 + nMid * 0.22 + elevGlow * 0.28));
}
