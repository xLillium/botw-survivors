import * as THREE from 'three';

/**
 * Shared opaque depth pre-pass uniforms sampled by soft particles,
 * volumetric shafts, energy domes, shields, and cyclones.
 */
export interface DepthSharedUniforms {
  tDepth: { value: THREE.Texture | null };
  uResolution: { value: THREE.Vector2 };
  uCameraNear: { value: number };
  uCameraFar: { value: number };
  uHasDepth: { value: number };
}

export function createDepthSharedUniforms(): DepthSharedUniforms {
  return {
    tDepth: { value: null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uCameraNear: { value: 0.15 },
    uCameraFar: { value: 360 },
    uHasDepth: { value: 0 },
  };
}

/**
 * NaN-safe GLSL ES 1.00/3.00 depth linearization & soft scene-intersection helpers.
 * Falls back cleanly to 99.0 when uHasDepth < 0.5 (lowQuality / WebGL1).
 */
export const DEPTH_FADE_GLSL = /* glsl */ `
uniform sampler2D tDepth;
uniform vec2 uResolution;
uniform float uCameraNear;
uniform float uCameraFar;
uniform float uHasDepth;

float linearizeSceneDepth(float z) {
  float ndc = z * 2.0 - 1.0;
  float denom = max(0.0001, uCameraFar + uCameraNear - ndc * (uCameraFar - uCameraNear));
  return (2.0 * uCameraNear * uCameraFar) / denom;
}

float getSceneDepthDiff() {
  if (uHasDepth < 0.5) return 99.0;
  vec2 suv = clamp(gl_FragCoord.xy / max(uResolution, vec2(1.0)), vec2(0.001), vec2(0.999));
  float rawDepth = texture2D(tDepth, suv).r;
  float sceneZ = linearizeSceneDepth(rawDepth);
  float fragZ = linearizeSceneDepth(gl_FragCoord.z);
  return max(0.0, sceneZ - fragZ);
}
`;

/**
 * 2-phase triangle-wave curl-noise flowmap advection GLSL helper.
 * Eliminates rigid texture scrolling and looping pops on domes, shields, and vortices.
 */
export const FLOWMAP_ADVECT_GLSL = /* glsl */ `
vec4 sampleAdvectedNoise(
  sampler2D noiseTex,
  sampler2D flowTex,
  vec2 baseUv,
  vec2 flowUv,
  float timeVal,
  float flowStrength
) {
  vec2 flowVec = (texture2D(flowTex, flowUv).rg * 2.0 - 1.0) * flowStrength;
  float fTime = timeVal * 0.55;
  float p0 = fract(fTime);
  float p1 = fract(fTime + 0.5);
  float blend = abs(p0 * 2.0 - 1.0);
  vec4 s0 = texture2D(noiseTex, baseUv + flowVec * p0);
  vec4 s1 = texture2D(noiseTex, baseUv + flowVec * p1);
  return mix(s0, s1, blend);
}
`;

/**
 * Crisp mathematical SDF Sheikah geometric sigil & reticle primitives (zero texture blur).
 */
export const SHEIKAH_SDF_GLSL = /* glsl */ `
float sdPolygon(vec2 p, float r, float n) {
  float a = atan(p.y, p.x + 1e-5);
  float seg = 6.2831853 / max(n, 3.0);
  return cos(floor(0.5 + a / seg) * seg - a) * length(p) - r;
}

float glowLine(float d, float sharpness) {
  float x = d * sharpness;
  return exp(-(x * x));
}
`;

// ============================================================================
// Deterministic Startup-Baked Seamless Procedural VFX Texture Suite
// ============================================================================

function hash2(ix: number, iy: number, seed: number): number {
  let n = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967295;
}

function periodicNoise(x: number, y: number, px: number, py: number, seed: number): number {
  const fx = Math.floor(x);
  const fy = Math.floor(y);
  const tx = x - fx;
  const ty = y - fy;
  const ux = tx * tx * (3 - 2 * tx);
  const uy = ty * ty * (3 - 2 * ty);

  const x0 = ((fx % px) + px) % px;
  const x1 = (x0 + 1) % px;
  const y0 = ((fy % py) + py) % py;
  const y1 = (y0 + 1) % py;

  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function periodicFbm(
  u: number,
  v: number,
  basePx: number,
  basePy: number,
  octaves: number,
  seed: number,
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = basePx;
  let py = basePy;
  for (let o = 0; o < octaves; o += 1) {
    sum += amp * periodicNoise(u * px, v * py, px, py, seed + o * 31);
    norm += amp;
    amp *= 0.5;
    px *= 2;
    py *= 2;
  }
  return sum / Math.max(0.0001, norm);
}

function periodicVoronoiEdge(u: number, v: number, px: number, py: number, seed: number): number {
  const x = u * px;
  const y = v * py;
  const ix = Math.floor(x);
  const iy = Math.floor(y);

  let d1 = 10;
  let d2 = 10;
  for (let oy = -1; oy <= 1; oy += 1) {
    for (let ox = -1; ox <= 1; ox += 1) {
      const cx = (((ix + ox) % px) + px) % px;
      const cy = (((iy + oy) % py) + py) % py;
      const rx = hash2(cx, cy, seed);
      const ry = hash2(cx, cy, seed + 17);
      const dx = ix + ox + rx - x;
      const dy = iy + oy + ry - y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < d1) {
        d2 = d1;
        d1 = dist;
      } else if (dist < d2) {
        d2 = dist;
      }
    }
  }
  return Math.max(0, Math.min(1, 1.0 - (d2 - d1) * 2.5));
}

function finalizeDataTexture(
  data: Uint8Array<ArrayBuffer>,
  size: number,
  wrap: THREE.Wrapping,
): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Seamless 4-channel stylized VFX noise atlas:
 *  R = Domain-warped organic FBM (erosion, plasma, smoke breakup)
 *  G = 4:1 anisotropic painterly brushstroke streaks
 *  B = 8:1 crisp calligraphy / energy shred streaks
 *  A = Seamless Voronoi caustic ridges (Sheikah domes, shields, cracks)
 */
function createVfxNoiseAtlas(size = 320): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const wx = periodicFbm(u, v, 4, 4, 3, 11) - 0.5;
      const wy = periodicFbm(u, v, 4, 4, 3, 29) - 0.5;

      const rVal = periodicFbm(u + wx * 0.26, v + wy * 0.26, 5, 5, 4, 47);
      const gWarp = (periodicFbm(u, v, 3, 8, 2, 71) - 0.5) * 0.15;
      const gVal = periodicFbm(u + gWarp * 0.4, v + gWarp * 0.15, 3, 14, 4, 103);
      const bRaw = periodicFbm(u, v + wy * 0.08, 4, 24, 3, 157);
      const bVal = Math.max(0, Math.min(1, (bRaw - 0.27) * 2.15));
      const aVal = periodicVoronoiEdge(u + wx * 0.08, v + wy * 0.08, 7, 7, 211);

      const idx = (y * size + x) * 4;
      data[idx] = Math.round(rVal * 255);
      data[idx + 1] = Math.round(gVal * 255);
      data[idx + 2] = Math.round(bVal * 255);
      data[idx + 3] = Math.round(aVal * 255);
    }
  }
  return finalizeDataTexture(data, size, THREE.RepeatWrapping);
}

/**
 * Seamless divergence-free 2D curl-noise flowmap:
 *  RG = velocity (dPsi/dy, -dPsi/dx) mapped into [0..1]
 *  B  = curl magnitude
 *  A  = stream-function scalar
 */
function createFlowmapTexture(size = 256): THREE.DataTexture {
  const psi = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      psi[y * size + x] = periodicFbm(x / size, v, 4, 4, 4, 521);
    }
  }

  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x += 1) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dPsiDx = (psi[y * size + xp] - psi[y * size + xm]) * size * 0.14;
      const dPsiDy = (psi[yp * size + x] - psi[ym * size + x]) * size * 0.14;

      const vx = Math.max(-1, Math.min(1, dPsiDy));
      const vy = Math.max(-1, Math.min(1, -dPsiDx));
      const mag = Math.min(1, Math.sqrt(vx * vx + vy * vy));

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((vx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((vy * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round(mag * 255);
      data[idx + 3] = Math.round(psi[y * size + x] * 255);
    }
  }
  return finalizeDataTexture(data, size, THREE.RepeatWrapping);
}

/**
 * Stylized BotW cel smoke puff texture:
 *  R = Top-lit directional shading
 *  G = Coarse billow FBM
 *  B = Fine erosion detail
 *  A = Scalloped radial silhouette mask
 */
function createSmokePuffTexture(size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const ny = (y / size) * 2 - 1;
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const nx = (x / size) * 2 - 1;
      const r = Math.sqrt(nx * nx + ny * ny);
      const u = x / size;

      const fbm = periodicFbm(u, v, 4, 4, 4, 313);
      const fbmFine = periodicFbm(u, v, 8, 8, 3, 409);

      const angle = Math.atan2(ny, nx);
      const lobe = 1.0 + 0.08 * Math.sin(angle * 3 + 0.4) + 0.06 * Math.cos(angle * 5 - 0.8);
      const adjR = r / lobe;
      const shape = Math.max(0, Math.min(1, (1.0 - adjR) * 1.18 + (fbm - 0.48) * 0.62));
      const topLit = Math.max(
        0,
        Math.min(1, 0.42 + (0.5 - ny * 0.48) * 0.46 + (fbmFine - 0.5) * 0.38),
      );

      const idx = (y * size + x) * 4;
      data[idx] = Math.round(topLit * 255);
      data[idx + 1] = Math.round(fbm * 255);
      data[idx + 2] = Math.round(fbmFine * 255);
      data[idx + 3] = Math.round(shape * 255);
    }
  }
  return finalizeDataTexture(data, size, THREE.ClampToEdgeWrapping);
}

/**
 * Crisp 4-point concave diamond/star glint texture for sparks, embers, and motes.
 */
function createStarGlintTexture(size = 128): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const ny = ((y + 0.5) / size) * 2 - 1;
    for (let x = 0; x < size; x += 1) {
      const nx = ((x + 0.5) / size) * 2 - 1;
      const r = Math.sqrt(nx * nx + ny * ny);
      const ax = Math.abs(nx);
      const ay = Math.abs(ny);

      const core = Math.exp(-r * r * 26.0);
      const spikeX = Math.exp(-ay * 18.0) * Math.max(0, 1.0 - ax * 1.04);
      const spikeY = Math.exp(-ax * 18.0) * Math.max(0, 1.0 - ay * 1.04);
      const spikes = Math.pow(Math.max(0.0001, Math.max(spikeX, spikeY)), 1.35) * 0.94;
      const diagA = Math.abs(nx - ny) * 0.7071;
      const diagB = Math.abs(nx + ny) * 0.7071;
      const diag =
        (Math.exp(-diagA * 22.0) * Math.max(0, 1.0 - diagB * 1.45) +
          Math.exp(-diagB * 22.0) * Math.max(0, 1.0 - diagA * 1.45)) *
        0.38;
      const halo = Math.exp(-r * r * 6.0) * 0.34 * Math.max(0, 1.0 - r);
      const edgeFade = Math.max(0, Math.min(1, (1.0 - r) * 4.5));

      const intensity = Math.max(0, Math.min(1, (core + spikes + diag + halo) * edgeFade));
      const val = Math.round(intensity * 255);

      const idx = (y * size + x) * 4;
      data[idx] = val;
      data[idx + 1] = val;
      data[idx + 2] = val;
      data[idx + 3] = val;
    }
  }
  return finalizeDataTexture(data, size, THREE.ClampToEdgeWrapping);
}

export interface VfxTextureAtlas {
  noise: THREE.DataTexture;
  flowmap: THREE.DataTexture;
  smokePuff: THREE.DataTexture;
  starGlint: THREE.DataTexture;
  dispose: () => void;
}

let sharedAtlas: VfxTextureAtlas | null = null;

export function getSharedVfxAtlas(): VfxTextureAtlas {
  if (!sharedAtlas) {
    const noise = createVfxNoiseAtlas(320);
    const flowmap = createFlowmapTexture(256);
    const smokePuff = createSmokePuffTexture(256);
    const starGlint = createStarGlintTexture(128);
    sharedAtlas = {
      noise,
      flowmap,
      smokePuff,
      starGlint,
      dispose() {
        noise.dispose();
        flowmap.dispose();
        smokePuff.dispose();
        starGlint.dispose();
        if (sharedAtlas === this) {
          sharedAtlas = null;
        }
      },
    };
  }
  return sharedAtlas;
}

export function disposeSharedVfxAtlas(): void {
  if (sharedAtlas) {
    sharedAtlas.dispose();
    sharedAtlas = null;
  }
}
