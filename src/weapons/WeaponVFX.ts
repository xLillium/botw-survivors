import * as THREE from 'three';
import { rng, rngRange } from '../utils/rng';

export type WeaponTier = 1 | 2 | 3;

export function getWeaponTier(level: number, evolved: boolean): WeaponTier {
  if (evolved) return 3;
  if (level >= 4) return 2;
  return 1;
}

interface TransientEffect {
  object: THREE.Object3D;
  age: number;
  maxAge: number;
  update: (t: number, dt: number) => void;
  dispose: () => void;
}

export interface BoomerangRibbonTrail {
  mesh: THREE.Mesh;
  update: (pos: THREE.Vector3, tangentX: number, tangentZ: number, dt: number) => void;
  dispose: () => void;
}

export interface WhirlwindVisual {
  group: THREE.Group;
  helixOuter: THREE.Mesh;
  helixInner: THREE.Mesh | null;
  leafOrbit: THREE.Group;
  update: (dt: number, elapsed: number, lifeScale: number) => void;
  dispose: () => void;
}

// Module-level scratch vectors to guarantee zero per-frame allocations in hot loops
const TMP_UP = new THREE.Vector3(0, 1, 0);
const TMP_DIR = new THREE.Vector3();
const TMP_NORM = new THREE.Vector3();
const TMP_MID = new THREE.Vector3();

/**
 * Creates a NaN/Inf-safe linear HDR THREE.Color for selective pmndrs Bloom
 * (`luminanceThreshold: 1.05`). Values > 1.25 bloom softly without blowing out.
 */
export function createHdrColor(hex: number, boost: number): THREE.Color {
  const safeBoost = Number.isFinite(boost) ? Math.max(0, Math.min(3.2, boost)) : 1.0;
  const c = new THREE.Color(hex).multiplyScalar(safeBoost);
  c.r = Number.isFinite(c.r) ? Math.max(0, Math.min(3.5, c.r)) : 0;
  c.g = Number.isFinite(c.g) ? Math.max(0, Math.min(3.5, c.g)) : 0;
  c.b = Number.isFinite(c.b) ? Math.max(0, Math.min(3.5, c.b)) : 0;
  return c;
}

// ============================================================================
// NaN-SAFE CUSTOM GLSL SHADERS (Linear HDR <= 3.5 for pmndrs selective Bloom)
// ============================================================================

const COMMON_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SLASH_ARC_FRAG = /* glsl */ `
  uniform sampler2D uNoiseTex;
  uniform vec3 uFillColor;
  uniform vec3 uEdgeColor;
  uniform vec3 uCoreColor;
  uniform float uOpacity;
  uniform float uProgress;
  varying vec2 vUv;

  void main() {
    // vUv.x: 0..1 along crescent arc (tail -> leading tip), vUv.y: 0=inner -> 1=outer cutting edge
    float tipFade = smoothstep(0.0, 0.16, vUv.x) * (1.0 - smoothstep(0.84, 1.0, vUv.x));
    vec2 streakUv = vec2(vUv.x * 1.8 - uProgress * 1.4, vUv.y * 1.3);
    vec4 n = texture2D(uNoiseTex, streakUv);

    // Painterly streak erosion trailing behind the blade sweep
    float dissolveMask = smoothstep(uProgress * 0.65 - 0.15, uProgress * 0.65 + 0.35, vUv.x * 0.72 + n.g * 0.45);
    float innerWash = smoothstep(0.02, 0.68, vUv.y) * (0.14 + 0.12 * n.g);
    float outerEdge = smoothstep(0.74, 0.94, vUv.y);
    float hotRim = smoothstep(0.88, 0.99, vUv.y);
    float streakHighlight = smoothstep(0.58, 0.92, n.g) * smoothstep(0.35, 0.85, vUv.y);

    // Translucent interior keeps hero silhouette clear; razor outer blade carries crisp HDR bloom
    vec3 col = mix(uFillColor, uEdgeColor, clamp(outerEdge + streakHighlight * 0.45, 0.0, 1.0));
    col = mix(col, uCoreColor, hotRim * 0.75);
    col += uCoreColor * (0.35 * hotRim * (0.65 + 0.35 * n.b));
    col = clamp(col, vec3(0.0), vec3(3.5));

    float alpha = (innerWash + outerEdge * 0.78 + streakHighlight * 0.24) * tipFade * mix(0.35, 1.0, dissolveMask) * clamp(uOpacity, 0.0, 1.0);
    alpha = clamp(alpha, 0.0, 0.94);
    if (alpha < 0.01) discard;

    gl_FragColor = vec4(col, alpha);
  }
`;

const SHOCKWAVE_RING_FRAG = /* glsl */ `
  uniform sampler2D uNoiseTex;
  uniform vec3 uOuterColor;
  uniform vec3 uCoreColor;
  uniform float uProgress;
  uniform float uOpacity;
  uniform float uThickness;
  varying vec2 vUv;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 0.99) discard;

    // Guard atan against (0, 0)
    vec2 sp = p + vec2(1e-5, 0.0);
    float ang = atan(sp.y, sp.x) / 6.2831853 + 0.5;
    vec4 n = texture2D(uNoiseTex, vec2(ang * 3.0 + uProgress * 0.35, r * 1.8 - uProgress * 1.1));

    float waveR = clamp(0.14 + uProgress * 0.80, 0.10, 0.94);
    float thick = max(0.03, uThickness * (1.0 - uProgress * 0.42));
    float d = r - waveR;

    // Crisp leading outer crest + eroded wispy inward wake
    float leadBand = exp(-((d / max(0.015, thick * 0.42)) * (d / max(0.015, thick * 0.42))));
    float wakeMask = smoothstep(waveR - thick * 2.3, waveR, r) * (1.0 - smoothstep(waveR, waveR + thick * 0.65, r));
    float wakeNoise = smoothstep(0.28, 0.85, n.r * 0.55 + n.b * 0.45);

    float intensity = clamp(leadBand * 0.95 + wakeMask * wakeNoise * 0.65, 0.0, 1.3);
    float edgeFade = 1.0 - smoothstep(0.86, 0.99, r);

    vec3 col = mix(uOuterColor, uCoreColor, clamp(leadBand * 0.88 + n.b * 0.25, 0.0, 1.0));
    col = clamp(col, vec3(0.0), vec3(3.5));

    float alpha = clamp(intensity * edgeFade * clamp(uOpacity, 0.0, 1.0), 0.0, 0.95);
    if (alpha < 0.01) discard;

    gl_FragColor = vec4(col, alpha);
  }
`;

const VORTEX_RIBBON_FRAG = /* glsl */ `
  uniform sampler2D uNoiseTex;
  uniform vec3 uBaseColor;
  uniform vec3 uCrestColor;
  uniform float uTime;
  uniform float uSpeed;
  uniform float uOpacity;
  varying vec2 vUv;

  void main() {
    // vUv.x: 0..1 along helix height, vUv.y: 0..1 across ribbon width
    float endFade = smoothstep(0.0, 0.14, vUv.x) * (1.0 - smoothstep(0.84, 1.0, vUv.x));
    float crossEdge = sin(clamp(vUv.y, 0.0, 1.0) * 3.14159265);
    float crossShape = pow(max(0.0001, crossEdge), 1.35);

    vec2 uv1 = vec2(vUv.x * 2.6 - uTime * uSpeed, vUv.y * 1.1);
    vec2 uv2 = vec2(vUv.x * 4.2 - uTime * (uSpeed * 1.45), vUv.y * 1.6 + 0.37);
    vec4 n1 = texture2D(uNoiseTex, uv1);
    vec4 n2 = texture2D(uNoiseTex, uv2);

    float streaks = smoothstep(0.22, 0.86, n1.g * 0.65 + n2.g * 0.35);
    float brightSpine = smoothstep(0.62, 0.96, crossEdge) * smoothstep(0.45, 0.92, n1.g);

    vec3 col = mix(uBaseColor, uCrestColor, clamp(brightSpine * 0.85 + streaks * 0.3, 0.0, 1.0));
    col = clamp(col, vec3(0.0), vec3(3.5));

    // Keep low-to-mid opacity so enemies and hero remain clearly readable through the cyclone
    float alpha = (0.18 + streaks * 0.52 + brightSpine * 0.28) * crossShape * endFade * clamp(uOpacity, 0.0, 1.0);
    alpha = clamp(alpha, 0.0, 0.82);
    if (alpha < 0.01) discard;

    gl_FragColor = vec4(col, alpha);
  }
`;

const RIBBON_TRAIL_FRAG = /* glsl */ `
  uniform sampler2D uNoiseTex;
  uniform vec3 uEdgeColor;
  uniform vec3 uCoreColor;
  uniform float uTime;
  uniform float uOpacity;
  varying vec2 vUv;

  void main() {
    // vUv.x: 0 = tail -> 1 = projectile head; vUv.y: 0..1 across width
    float alongFade = pow(max(0.0001, vUv.x), 1.35) * (1.0 - smoothstep(0.92, 1.0, vUv.x));
    float centerDist = abs(vUv.y * 2.0 - 1.0);
    float widthShape = 1.0 - smoothstep(0.12, 1.0, centerDist);
    float coreLine = 1.0 - smoothstep(0.0, 0.34, centerDist);

    vec4 n = texture2D(uNoiseTex, vec2(vUv.x * 2.4 - uTime * 2.6, vUv.y));
    float streaks = 0.55 + 0.45 * n.g;

    vec3 col = mix(uEdgeColor, uCoreColor, clamp(coreLine * 0.82 + n.b * 0.2, 0.0, 1.0));
    col = clamp(col, vec3(0.0), vec3(3.5));

    float alpha = alongFade * widthShape * streaks * clamp(uOpacity, 0.0, 1.0);
    alpha = clamp(alpha, 0.0, 0.88);
    if (alpha < 0.01) discard;

    gl_FragColor = vec4(col, alpha);
  }
`;

// ============================================================================
// PROCEDURAL CANVAS TEXTURE GENERATORS (Baked ONCE at init, deterministic hash)
// ============================================================================

function hash2D(ix: number, iy: number, px: number, py: number): number {
  const x = ((ix % px) + px) % px;
  const y = ((iy % py) + py) % py;
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function periodicValueNoise(u: number, v: number, px: number, py: number): number {
  const gx = u * px;
  const gy = v * py;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const a = hash2D(ix, iy, px, py);
  const b = hash2D(ix + 1, iy, px, py);
  const c = hash2D(ix, iy + 1, px, py);
  const d = hash2D(ix + 1, iy + 1, px, py);

  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}

function periodicFbm(u: number, v: number, basePx: number, basePy: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = basePx;
  let py = basePy;
  for (let o = 0; o < octaves; o++) {
    sum += periodicValueNoise(u, v, px, py) * amp;
    norm += amp;
    amp *= 0.5;
    px *= 2;
    py *= 2;
  }
  return sum / Math.max(0.0001, norm);
}

/** Soft feathered multi-lobe BotW painterly smoke/cloud puff texture (128x128). */
function createSmokePuffTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(size, size);
    const data = img.data;

    // 5 painterly cloud lobes creating a billowing asymmetric silhouette (never a flat disc)
    const lobes = [
      { cx: 0.0, cy: -0.06, rad: 0.46, w: 1.0 },
      { cx: -0.22, cy: 0.06, rad: 0.34, w: 0.82 },
      { cx: 0.23, cy: 0.05, rad: 0.33, w: 0.80 },
      { cx: -0.10, cy: -0.22, rad: 0.30, w: 0.78 },
      { cx: 0.14, cy: -0.18, rad: 0.28, w: 0.72 },
    ];

    for (let y = 0; y < size; y++) {
      const ny = (y / (size - 1)) * 2 - 1;
      for (let x = 0; x < size; x++) {
        const nx = (x / (size - 1)) * 2 - 1;
        const radial = Math.hypot(nx, ny);

        let puff = 0;
        for (let l = 0; l < lobes.length; l++) {
          const lb = lobes[l];
          const d = Math.hypot(nx - lb.cx, ny - lb.cy) / lb.rad;
          const g = Math.exp(-d * d * 2.15) * lb.w;
          if (g > puff) puff = g;
          else puff += g * 0.22;
        }

        const n = periodicFbm(x / size, y / size, 4, 4, 3);
        const edgeFade = Math.max(0, 1 - Math.max(0, (radial - 0.38) / 0.60));
        const smoothEdge = edgeFade * edgeFade * (3 - 2 * edgeFade);
        const alpha = Math.max(0, Math.min(1, (puff * (0.76 + 0.34 * n) - 0.10) * smoothEdge * 1.15));

        // Top-lit BotW painterly shading: brighter sunlit top crest, slightly warmer-dark underside
        const topLight = Math.max(0, Math.min(1, 0.72 - ny * 0.28 + (n - 0.5) * 0.18));
        const shadeR = Math.round((0.80 + 0.20 * topLight) * 255);
        const shadeG = Math.round((0.78 + 0.22 * topLight) * 255);
        const shadeB = Math.round((0.82 + 0.18 * topLight) * 255);

        const idx = (y * size + x) * 4;
        data[idx] = shadeR;
        data[idx + 1] = shadeG;
        data[idx + 2] = shadeB;
        data[idx + 3] = Math.round(alpha * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Crisp BotW 4+4 star-glint & impact spark texture (128x128, ref-009 inspired). */
function createStarGlintTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(size, size);
    const data = img.data;
    const invSqrt2 = Math.SQRT1_2;

    for (let y = 0; y < size; y++) {
      const ny = (y / (size - 1)) * 2 - 1;
      for (let x = 0; x < size; x++) {
        const nx = (x / (size - 1)) * 2 - 1;
        const r = Math.hypot(nx, ny);
        const ax = Math.abs(nx);
        const ay = Math.abs(ny);

        // Hot incandescent core + sharp primary cross needles + subtle 45-deg secondary spikes
        const core = Math.exp(-r * r * 24.0);
        const halo = Math.exp(-r * r * 4.5) * 0.42;
        const spikeH = Math.exp(-ay * 18.0 - ax * 2.8);
        const spikeV = Math.exp(-ax * 18.0 - ay * 2.8);

        const dx = Math.abs((nx + ny) * invSqrt2);
        const dy = Math.abs((nx - ny) * invSqrt2);
        const diagA = Math.exp(-dy * 24.0 - dx * 5.4) * 0.48;
        const diagB = Math.exp(-dx * 24.0 - dy * 5.4) * 0.48;

        const borderFade = Math.max(0, 1 - Math.max(0, (r - 0.72) / 0.28));
        const val = Math.min(1, (core + halo + (spikeH + spikeV) * 0.92 + diagA + diagB) * borderFade);

        const idx = (y * size + x) * 4;
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
        data[idx + 3] = Math.round(val * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Seamless tileable 3-channel energy erosion, streak, and filament texture (256x256). */
function createEnergyNoiseTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        // R: organic domain-warped FBM erosion
        const warpU = u + (periodicFbm(u, v, 4, 4, 2) - 0.5) * 0.14;
        const warpV = v + (periodicFbm(u + 0.37, v + 0.61, 4, 4, 2) - 0.5) * 0.14;
        const organic = periodicFbm(warpU, warpV, 6, 6, 3);

        // G: 4:1 anisotropic painterly brush streaks along U (slashes, trails, vortexes)
        const streak = periodicFbm(u, v, 3, 12, 3);

        // B: crisp electric/energy caustic ridges
        const ridgeRaw = periodicFbm(u, v, 8, 8, 3);
        const ridge = Math.max(0, 1 - Math.abs(ridgeRaw * 2 - 1) * 2.1);

        const idx = (y * size + x) * 4;
        data[idx] = Math.round(Math.max(0, Math.min(1, organic)) * 255);
        data[idx + 1] = Math.round(Math.max(0, Math.min(1, streak)) * 255);
        data[idx + 2] = Math.round(Math.max(0, Math.min(1, ridge)) * 255);
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Crisp BotW Sheikah concentric rune seal / strike reticle / scorch texture (256x256, ref-006 inspired). */
function createSheikahRuneTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const cx = size * 0.5;
    const cy = size * 0.5;
    ctx.clearRect(0, 0, size, size);

    // Subtle soft glow ring backing
    const grad = ctx.createRadialGradient(cx, cy, size * 0.24, cx, cy, size * 0.48);
    grad.addColorStop(0.0, 'rgba(255,255,255,0.0)');
    grad.addColorStop(0.68, 'rgba(255,255,255,0.12)');
    grad.addColorStop(0.84, 'rgba(255,255,255,0.28)');
    grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.48, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255,255,255,0.96)';
    ctx.lineCap = 'butt';

    // Outer sharp ring
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.43, 0, Math.PI * 2);
    ctx.stroke();

    // Inner rune track ring
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.34, 0, Math.PI * 2);
    ctx.stroke();

    // 16 Sheikah geometric glyph notches between outer and inner ring
    const glyphCount = 16;
    for (let i = 0; i < glyphCount; i++) {
      const a0 = (i / glyphCount) * Math.PI * 2 + 0.04;
      const a1 = ((i + 0.62) / glyphCount) * Math.PI * 2;
      ctx.lineWidth = i % 2 === 0 ? 5.5 : 3.2;
      ctx.beginPath();
      ctx.arc(cx, cy, size * 0.385, a0, a1);
      ctx.stroke();

      // Radial tick strut
      const am = (a0 + a1) * 0.5;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(am) * size * 0.34, cy + Math.sin(am) * size * 0.34);
      ctx.lineTo(cx + Math.cos(am) * size * 0.43, cy + Math.sin(am) * size * 0.43);
      ctx.stroke();
    }

    // 4 cardinal diamond arrowheads (BotW Sheikah eye / compass motif)
    ctx.fillStyle = 'rgba(255,255,255,0.98)';
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      ctx.save();
      ctx.translate(cx + Math.cos(a) * size * 0.25, cy + Math.sin(a) * size * 0.25);
      ctx.rotate(a);
      ctx.beginPath();
      ctx.moveTo(11, 0);
      ctx.lineTo(0, 6);
      ctx.lineTo(-9, 0);
      ctx.lineTo(0, -6);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Inner delicate Sheikah octagon crest
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const px = cx + Math.cos(a) * size * 0.16;
      const py = cy + Math.sin(a) * size * 0.16;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

// ============================================================================
// WEAPON VFX CONTROLLER
// ============================================================================

/**
 * Shared procedural VFX textures, anti-circle 3D weapon geometries, NaN-safe HDR shaders,
 * and anticipation -> impact -> aftermath transient choreography for all 6 weapons + evolutions.
 */
export class WeaponVFX {
  private readonly scene: THREE.Scene;
  private effects: TransientEffect[] = [];

  // Shared procedural VFX textures (baked ONCE at init, disposed in dispose())
  public readonly smokePuffTex: THREE.CanvasTexture;
  public readonly starGlintTex: THREE.CanvasTexture;
  public readonly energyNoiseTex: THREE.CanvasTexture;
  public readonly sheikahRuneTex: THREE.CanvasTexture;

  // Shared reusable 3D geometries (anti-circle topology diversity)
  public readonly slashArcGeo: THREE.BufferGeometry;
  public readonly spinRingGeo: THREE.BufferGeometry;
  public readonly waveBladeGeo: THREE.BufferGeometry;
  public readonly waveRimGeo: THREE.BufferGeometry;
  public readonly orbiterTrailGeo: THREE.BufferGeometry;
  public readonly boomerangWingGeo: THREE.BufferGeometry;
  public readonly boomerangTrimGeo: THREE.BufferGeometry;
  public readonly chakramGeo: THREE.BufferGeometry;
  public readonly bombCoreGeo: THREE.IcosahedronGeometry;
  public readonly bombCageGeo: THREE.BufferGeometry;
  public readonly sheikahPrismGeo: THREE.BufferGeometry;
  public readonly guardianTurretGeo: THREE.BufferGeometry;
  public readonly helicalOuterGeo: THREE.BufferGeometry;
  public readonly helicalInnerGeo: THREE.BufferGeometry;
  public readonly korokLeafGeo: THREE.BufferGeometry;
  public readonly ritoFeatherGeo: THREE.BufferGeometry;
  public readonly groundQuadGeo: THREE.PlaneGeometry;
  public readonly sphereGeo: THREE.SphereGeometry;
  public readonly ringGeo: THREE.RingGeometry;
  public readonly thinRingGeo: THREE.RingGeometry;
  public readonly octaGeo: THREE.OctahedronGeometry;
  public readonly boxGeo: THREE.BoxGeometry;
  public readonly cylinderGeo: THREE.CylinderGeometry;

  // Shared materials for active projectiles & reusable accent layers
  public readonly mats: {
    cyanGlow: THREE.MeshBasicMaterial;
    goldGlow: THREE.MeshBasicMaterial;
    emeraldGlow: THREE.MeshBasicMaterial;
    orangeGlow: THREE.MeshBasicMaterial;
    violetGlow: THREE.MeshBasicMaterial;
    whiteGlow: THREE.MeshBasicMaterial;
    waveFillGold: THREE.MeshBasicMaterial;
    waveFillCyan: THREE.MeshBasicMaterial;
    bombShell: THREE.MeshBasicMaterial;
    bombShellEvolved: THREE.MeshBasicMaterial;
    bombCageCyan: THREE.MeshBasicMaterial;
    bombCageOrange: THREE.MeshBasicMaterial;
    boomerangBody: THREE.MeshBasicMaterial;
    boomerangEdge: THREE.MeshBasicMaterial;
    boomerangRune: THREE.MeshBasicMaterial;
    chakramEdge: THREE.MeshBasicMaterial;
    chakramGoldHalo: THREE.MeshBasicMaterial;
    guardianStone: THREE.MeshBasicMaterial;
    guardianAccent: THREE.MeshBasicMaterial;
    orbiterTrim: THREE.MeshBasicMaterial;
    leafGreen: THREE.MeshBasicMaterial;
    leafMint: THREE.MeshBasicMaterial;
    featherTurquoise: THREE.MeshBasicMaterial;
    featherWhite: THREE.MeshBasicMaterial;
  };

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    // 1. Bake shared procedural VFX textures ONCE
    this.smokePuffTex = createSmokePuffTexture();
    this.starGlintTex = createStarGlintTexture();
    this.energyNoiseTex = createEnergyNoiseTexture();
    this.sheikahRuneTex = createSheikahRuneTexture();

    // 2. Build shared distinct 3D geometries ONCE
    this.slashArcGeo = createCrescentRibbonGeometry(1.0, 0.44, Math.PI * 0.90, 24);
    this.spinRingGeo = createCrescentRibbonGeometry(1.0, 0.62, Math.PI * 1.98, 36);
    this.waveBladeGeo = createCrescentRibbonGeometry(1.0, 0.52, Math.PI * 0.74, 20);
    this.waveRimGeo = createCrescentRibbonGeometry(1.04, 0.85, Math.PI * 0.74, 20);
    this.orbiterTrailGeo = createCrescentRibbonGeometry(1.0, 0.74, Math.PI * 0.46, 14);

    this.boomerangWingGeo = createBoomerangWingGeometry(1.0, 0.24, 0.08);
    this.boomerangTrimGeo = createBoomerangWingGeometry(1.06, 0.10, 0.095);
    this.chakramGeo = createChakramGeometry(1.12, 0.74, 6);

    this.bombCoreGeo = new THREE.IcosahedronGeometry(0.46, 1);
    this.bombCageGeo = createFacetedBombCageGeometry(0.58);

    this.sheikahPrismGeo = createSheikahPrismGeometry();
    this.guardianTurretGeo = createGuardianTurretGeometry();

    this.helicalOuterGeo = createHelicalVortexRibbonGeometry(1.75, 1.0, 0.36, 0.96, 0.36, 44, 0);
    this.helicalInnerGeo = createHelicalVortexRibbonGeometry(1.95, 0.92, 0.24, 0.66, 0.28, 38, Math.PI);

    this.korokLeafGeo = createKorokLeafGeometry();
    this.ritoFeatherGeo = createRitoFeatherGeometry();

    this.groundQuadGeo = new THREE.PlaneGeometry(2, 2);
    this.groundQuadGeo.rotateX(-Math.PI / 2);

    this.sphereGeo = new THREE.SphereGeometry(1, 14, 10);
    this.ringGeo = new THREE.RingGeometry(0.84, 1.0, 28);
    this.ringGeo.rotateX(-Math.PI / 2);
    this.thinRingGeo = new THREE.RingGeometry(0.90, 1.0, 32);
    this.thinRingGeo.rotateX(-Math.PI / 2);

    this.octaGeo = new THREE.OctahedronGeometry(1, 0);
    this.boxGeo = new THREE.BoxGeometry(1, 1, 1);
    this.cylinderGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);

    // 3. Shared materials
    this.mats = {
      cyanGlow: new THREE.MeshBasicMaterial({
        color: createHdrColor(0x3ee4ff, 1.70),
        transparent: true,
        opacity: 0.82,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      }),
      goldGlow: new THREE.MeshBasicMaterial({
        color: createHdrColor(0xffdc4d, 1.75),
        transparent: true,
        opacity: 0.84,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      }),
      emeraldGlow: new THREE.MeshBasicMaterial({
        color: createHdrColor(0x4ef2a6, 1.58),
        transparent: true,
        opacity: 0.76,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      }),
      orangeGlow: new THREE.MeshBasicMaterial({
        color: createHdrColor(0xff7d28, 1.90),
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      }),
      violetGlow: new THREE.MeshBasicMaterial({
        color: createHdrColor(0xb46cff, 1.75),
        transparent: true,
        opacity: 0.80,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      }),
      whiteGlow: new THREE.MeshBasicMaterial({
        color: createHdrColor(0xeefbff, 2.05),
        transparent: true,
        opacity: 0.90,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      }),
      waveFillGold: new THREE.MeshBasicMaterial({
        color: createHdrColor(0xffd24a, 0.86),
        transparent: true,
        opacity: 0.30,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      waveFillCyan: new THREE.MeshBasicMaterial({
        color: createHdrColor(0x38d8ff, 0.90),
        transparent: true,
        opacity: 0.32,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      bombShell: new THREE.MeshBasicMaterial({ color: 0x104d78 }),
      bombShellEvolved: new THREE.MeshBasicMaterial({ color: 0x3a261e }),
      bombCageCyan: new THREE.MeshBasicMaterial({
        color: createHdrColor(0x4cf0ff, 1.95),
        toneMapped: false,
      }),
      bombCageOrange: new THREE.MeshBasicMaterial({
        color: createHdrColor(0xff842a, 2.05),
        toneMapped: false,
      }),
      boomerangBody: new THREE.MeshBasicMaterial({ color: 0x1e4a52 }),
      boomerangEdge: new THREE.MeshBasicMaterial({ color: 0x42e092 }),
      boomerangRune: new THREE.MeshBasicMaterial({
        color: createHdrColor(0x46eaff, 1.85),
        toneMapped: false,
      }),
      chakramEdge: new THREE.MeshBasicMaterial({
        color: createHdrColor(0x5effc8, 1.75),
        toneMapped: false,
      }),
      chakramGoldHalo: new THREE.MeshBasicMaterial({
        color: createHdrColor(0xffe060, 1.85),
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      }),
      guardianStone: new THREE.MeshBasicMaterial({ color: 0x263842 }),
      guardianAccent: new THREE.MeshBasicMaterial({
        color: createHdrColor(0xff822e, 1.95),
        toneMapped: false,
      }),
      orbiterTrim: new THREE.MeshBasicMaterial({
        color: createHdrColor(0xffd447, 1.68),
        toneMapped: false,
      }),
      leafGreen: new THREE.MeshBasicMaterial({
        color: 0x4ed46a,
        side: THREE.DoubleSide,
      }),
      leafMint: new THREE.MeshBasicMaterial({
        color: 0x82f0c8,
        side: THREE.DoubleSide,
      }),
      featherTurquoise: new THREE.MeshBasicMaterial({
        color: createHdrColor(0x44f5dd, 1.55),
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
      featherWhite: new THREE.MeshBasicMaterial({
        color: createHdrColor(0xdffff8, 1.75),
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    };
  }

  // ===========================================================================
  // SHARED MATERIAL FACTORIES
  // ===========================================================================

  private createSlashArcMaterial(
    fillHex: number,
    edgeHex: number,
    coreHex: number,
    edgeBoost: number,
    opacity: number,
  ): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: {
        uNoiseTex: { value: this.energyNoiseTex },
        uFillColor: { value: createHdrColor(fillHex, 0.78) },
        uEdgeColor: { value: createHdrColor(edgeHex, edgeBoost) },
        uCoreColor: { value: createHdrColor(coreHex, Math.min(3.1, edgeBoost * 1.25)) },
        uOpacity: { value: opacity },
        uProgress: { value: 0 },
      },
      vertexShader: COMMON_VERT,
      fragmentShader: SLASH_ARC_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
  }

  private createShockwaveMaterial(
    outerHex: number,
    coreHex: number,
    outerBoost: number,
    coreBoost: number,
    thickness: number,
  ): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: {
        uNoiseTex: { value: this.energyNoiseTex },
        uOuterColor: { value: createHdrColor(outerHex, outerBoost) },
        uCoreColor: { value: createHdrColor(coreHex, coreBoost) },
        uProgress: { value: 0 },
        uOpacity: { value: 0.95 },
        uThickness: { value: thickness },
      },
      vertexShader: COMMON_VERT,
      fragmentShader: SHOCKWAVE_RING_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
  }

  private createVortexRibbonMaterial(
    baseHex: number,
    crestHex: number,
    crestBoost: number,
    speed: number,
  ): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: {
        uNoiseTex: { value: this.energyNoiseTex },
        uBaseColor: { value: createHdrColor(baseHex, 0.88) },
        uCrestColor: { value: createHdrColor(crestHex, crestBoost) },
        uTime: { value: 0 },
        uSpeed: { value: speed },
        uOpacity: { value: 0.85 },
      },
      vertexShader: COMMON_VERT,
      fragmentShader: VORTEX_RIBBON_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
  }

  private createStarSprite(colorHex: number, boost: number, scale: number, opacity = 0.95): {
    sprite: THREE.Sprite;
    mat: THREE.SpriteMaterial;
  } {
    const mat = new THREE.SpriteMaterial({
      map: this.starGlintTex,
      color: createHdrColor(colorHex, boost),
      transparent: true,
      opacity,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(scale, scale, 1);
    return { sprite, mat };
  }

  public createSheikahRuneDecal(colorHex: number, boost: number, opacity: number): {
    mesh: THREE.Mesh;
    mat: THREE.MeshBasicMaterial;
  } {
    const mat = new THREE.MeshBasicMaterial({
      map: this.sheikahRuneTex,
      color: createHdrColor(colorHex, boost),
      transparent: true,
      opacity,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(this.groundQuadGeo, mat);
    return { mesh, mat };
  }

  // ===========================================================================
  // 1. BROADSWORD / SKYWARD MASTER BLADE
  //    Anticipation: blade-socket glint flash (~0.06s)
  //    Impact: razor-sharp crescent slash ribbon + directional impact spark streak
  //    Aftermath: drifting sword-edge embers/motes along the arc
  //    Tiers: Lv 1-3 single cyan arc | Lv 4-7 twin layered crescent shimmer | Evo golden-cyan Master Blade + beam wave
  // ===========================================================================

  /** Anticipation (~0.06s): bright blade-socket star glint right before the crescent sweeps. */
  public spawnSwordAnticipation(
    origin: THREE.Vector3,
    angle: number,
    tier: WeaponTier,
    isSpin: boolean,
  ): void {
    const group = new THREE.Group();
    const fwdX = Math.sin(angle);
    const fwdZ = Math.cos(angle);
    const offset = isSpin ? 0.25 : 0.72;
    group.position.set(origin.x + fwdX * offset, origin.y + 1.12, origin.z + fwdZ * offset);

    const glintHex = tier === 3 ? 0xfff088 : tier === 2 ? 0x80f8ff : 0x62eaff;
    const baseScale = (isSpin ? 1.55 : 1.15) * (tier === 3 ? 1.35 : tier === 2 ? 1.15 : 1.0);
    const { sprite, mat } = this.createStarSprite(glintHex, tier === 3 ? 2.6 : 2.2, baseScale * 0.4, 0.95);
    group.add(sprite);

    let ringMat: THREE.MeshBasicMaterial | null = null;
    let ring: THREE.Mesh | null = null;
    if (isSpin || tier >= 2) {
      ringMat = new THREE.MeshBasicMaterial({
        color: createHdrColor(tier === 3 ? 0xffe46b : 0x56f0ff, 1.9),
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      ring = new THREE.Mesh(this.thinRingGeo, ringMat);
      ring.scale.set(1.2, 1, 1.2);
      group.add(ring);
    }

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: 0.085,
      update: (t) => {
        // Quick snap swell then crisp flash peak right as swing connects
        const pulse = Math.sin(t * Math.PI);
        const s = baseScale * (0.45 + pulse * 0.95);
        sprite.scale.set(s, s * 0.72, 1);
        mat.rotation = t * 1.4;
        mat.opacity = Math.min(1, (1 - t * 0.45) * (0.55 + pulse * 0.6));
        if (ring && ringMat) {
          const rr = Math.max(0.18, (1 - t) * (isSpin ? 1.65 : 0.95));
          ring.scale.set(rr, 1, rr);
          ringMat.opacity = (1 - t) * 0.78;
        }
      },
      dispose: () => {
        mat.dispose();
        ringMat?.dispose();
      },
    });
  }

  /** Impact + Aftermath: sweeping crescent ribbon (tiered) + directional spark streak + drifting embers. */
  public spawnSwordSlash(
    origin: THREE.Vector3,
    angle: number,
    radius: number,
    evolved: boolean,
    isSpin: boolean,
    reverseSweep: boolean,
    tier: WeaponTier = evolved ? 3 : 1,
  ): void {
    const group = new THREE.Group();
    group.position.set(origin.x, origin.y + 1.05, origin.z);
    group.rotation.y = angle;

    const fillHex = tier === 3 ? 0xffe45c : tier === 2 ? 0x32d6ff : 0x2ec0ff;
    const edgeHex = tier === 3 ? 0xfff08a : tier === 2 ? 0x7df8ff : 0x6ceeff;
    const coreHex = tier === 3 ? 0xffffff : 0xdfffff;
    const slashMat = this.createSlashArcMaterial(
      fillHex,
      edgeHex,
      coreHex,
      tier === 3 ? 2.15 : tier === 2 ? 1.92 : 1.72,
      0.94,
    );

    const geo = isSpin ? this.spinRingGeo : this.slashArcGeo;
    const arcMesh = new THREE.Mesh(geo, slashMat);
    arcMesh.scale.set(radius, 1, radius);
    group.add(arcMesh);

    // Tier 2 (Lv 4+): twin layered crescent shimmer; Tier 3 (Evolved): double golden-cyan Master Blade crest arcs!
    let secondMat: THREE.ShaderMaterial | null = null;
    let secondArc: THREE.Mesh | null = null;
    if (tier >= 2) {
      const fill2 = tier === 3 ? 0x38e4ff : 0x52f2ff;
      const edge2 = tier === 3 ? 0x8efaff : 0xc0fbff;
      secondMat = this.createSlashArcMaterial(fill2, edge2, 0xffffff, tier === 3 ? 2.25 : 1.85, 0.85);
      secondArc = new THREE.Mesh(geo, secondMat);
      secondArc.position.y = tier === 3 ? 0.14 : 0.08;
      secondArc.scale.set(radius * (tier === 3 ? 1.12 : 1.07), 1, radius * (tier === 3 ? 1.12 : 1.07));
      group.add(secondArc);
    }

    // Crisp directional impact spark streak riding the cutting tip
    const { sprite: tipGlint, mat: tipGlintMat } = this.createStarSprite(
      tier === 3 ? 0xfff088 : 0x9cf8ff,
      tier === 3 ? 2.5 : 2.1,
      tier === 3 ? 1.45 : 1.05,
      0.95,
    );
    tipGlint.position.set(0, 0.06, radius * 0.96);
    group.add(tipGlint);

    if (!isSpin) {
      group.rotation.z = reverseSweep ? -0.18 : 0.18;
    }

    const startYaw = isSpin ? angle : angle + (reverseSweep ? 0.56 : -0.56);
    const sweepDelta = isSpin ? Math.PI * 1.55 : (reverseSweep ? -1.14 : 1.14);

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: isSpin ? 0.32 : 0.24,
      update: (t) => {
        const ease = 1 - (1 - t) * (1 - t);
        group.rotation.y = startYaw + sweepDelta * ease;
        const s = 0.86 + ease * 0.24;
        arcMesh.scale.set(radius * s, 1, radius * s);
        slashMat.uniforms.uProgress.value = t;
        slashMat.uniforms.uOpacity.value = (1 - t) * 0.94;

        if (secondArc && secondMat) {
          const s2 = (tier === 3 ? 1.12 : 1.07) * (0.82 + ease * 0.30);
          secondArc.scale.set(radius * s2, 1, radius * s2);
          secondArc.rotation.y = (reverseSweep ? 0.14 : -0.14) * t;
          secondMat.uniforms.uProgress.value = Math.min(1, t * 1.08);
          secondMat.uniforms.uOpacity.value = (1 - t) * (tier === 3 ? 0.90 : 0.72);
        }

        const glintAlpha = Math.max(0, 1 - t * 1.85);
        tipGlintMat.opacity = glintAlpha;
        tipGlint.scale.set(
          (tier === 3 ? 1.55 : 1.15) * (0.6 + ease * 0.7),
          (tier === 3 ? 0.55 : 0.42) * (1 - t * 0.5),
          1,
        );
      },
      dispose: () => {
        slashMat.dispose();
        secondMat?.dispose();
        tipGlintMat.dispose();
      },
    });

    // Aftermath: drifting sword-edge embers/motes along the swept arc
    this.spawnSwordAftermathMotes(origin, angle, radius, tier, isSpin);
  }

  private spawnSwordAftermathMotes(
    origin: THREE.Vector3,
    angle: number,
    radius: number,
    tier: WeaponTier,
    isSpin: boolean,
  ): void {
    if (this.effects.length > 68) return;
    const group = new THREE.Group();
    const moteCount = isSpin ? 8 : tier === 3 ? 8 : tier === 2 ? 6 : 4;
    const moteHex = tier === 3 ? 0xffe46b : 0x70f4ff;
    const moteMat = new THREE.SpriteMaterial({
      map: this.starGlintTex,
      color: createHdrColor(moteHex, tier === 3 ? 2.1 : 1.7),
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });

    const motes: Array<{ sprite: THREE.Sprite; vx: number; vy: number; vz: number; baseScale: number }> = [];
    const span = isSpin ? Math.PI * 2 : Math.PI * 0.82;
    for (let i = 0; i < moteCount; i++) {
      const frac = moteCount > 1 ? i / (moteCount - 1) - 0.5 : 0;
      const a = angle + frac * span + rngRange(-0.12, 0.12);
      const r = radius * rngRange(0.72, 1.02);
      const sp = new THREE.Sprite(moteMat);
      sp.position.set(
        origin.x + Math.sin(a) * r,
        origin.y + 0.9 + rngRange(-0.18, 0.32),
        origin.z + Math.cos(a) * r,
      );
      const sc = rngRange(0.24, 0.44) * (tier === 3 ? 1.25 : 1.0);
      sp.scale.set(sc, sc, 1);
      group.add(sp);
      motes.push({
        sprite: sp,
        vx: Math.sin(a) * rngRange(0.5, 1.4),
        vy: rngRange(0.7, 1.7),
        vz: Math.cos(a) * rngRange(0.5, 1.4),
        baseScale: sc,
      });
    }

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: 0.38,
      update: (t, dt) => {
        moteMat.opacity = (1 - t) * 0.85;
        for (let i = 0; i < motes.length; i++) {
          const m = motes[i];
          m.sprite.position.x += m.vx * dt;
          m.sprite.position.y += m.vy * dt;
          m.sprite.position.z += m.vz * dt;
          m.vy *= 1 - Math.min(0.9, dt * 2.2);
          const s = m.baseScale * (1 - t * 0.65);
          m.sprite.scale.set(s, s, 1);
        }
      },
      dispose: () => {
        moteMat.dispose();
      },
    });
  }

  /** Evolved Skyward Master Blade piercing golden-cyan crescent beam wave mesh. */
  public createSkywardWaveMesh(scale: number): THREE.Group {
    const group = new THREE.Group();
    const gold = new THREE.Mesh(this.waveBladeGeo, this.mats.waveFillGold);
    gold.scale.set(scale, 1, scale);
    group.add(gold);

    const cyan = new THREE.Mesh(this.waveBladeGeo, this.mats.waveFillCyan);
    cyan.scale.set(scale * 0.90, 1, scale * 0.90);
    cyan.position.y = 0.06;
    group.add(cyan);

    const rim = new THREE.Mesh(this.waveRimGeo, this.mats.whiteGlow);
    rim.scale.set(scale, 1, scale);
    rim.position.y = 0.02;
    group.add(rim);

    // Secondary trailing Master Sword crest arc
    const upperRim = new THREE.Mesh(this.waveRimGeo, this.mats.cyanGlow);
    upperRim.scale.set(scale * 0.78, 1, scale * 0.78);
    upperRim.position.set(0, 0.14, -0.18 * scale);
    group.add(upperRim);

    return group;
  }

  // ===========================================================================
  // 2. BOOMERANG / GALE CHAKRAM
  //    Silhouette: sculpted curved V-wing boomerang (Lv 1-7) / notched spinning rune chakram (Evo)
  //    Choreography: throw glint -> curved flight with continuous ribbon trail + hit sparks -> catch flash
  //    Tiers: Lv 4+ glowing cyan rune edges & wider trail | Evo blazing emerald-gold chakram halo & wind shards
  // ===========================================================================

  public createBoomerangMesh(evolved: boolean, scale: number, tier: WeaponTier = evolved ? 3 : 1): THREE.Group {
    const group = new THREE.Group();
    if (tier < 3) {
      // Sculpted curved V-wing airfoil boomerang silhouette (distinct from circles/boxes)
      const body = new THREE.Mesh(this.boomerangWingGeo, this.mats.boomerangBody);
      group.add(body);

      const cuttingEdge = new THREE.Mesh(this.boomerangTrimGeo, this.mats.boomerangEdge);
      cuttingEdge.position.y = 0.015;
      group.add(cuttingEdge);

      const core = new THREE.Mesh(this.octaGeo, this.mats.boomerangRune);
      core.scale.set(0.22, 0.10, 0.22);
      core.position.set(0, 0.05, 0.22);
      group.add(core);

      // Tier 2 (Lv 4+): glowing HDR cyan Sheikah rune edges along the V-wings
      if (tier === 2) {
        const runeTrim = new THREE.Mesh(this.boomerangTrimGeo, this.mats.boomerangRune);
        runeTrim.scale.set(1.04, 1.18, 1.04);
        runeTrim.position.y = 0.04;
        group.add(runeTrim);

        const spinHalo = new THREE.Mesh(this.thinRingGeo, this.mats.cyanGlow);
        spinHalo.scale.set(1.06, 1, 1.06);
        group.add(spinHalo);
      }
    } else {
      // Tier 3 (Evolved): Notched 6-tooth Gale Tempest Rune Chakram + blazing emerald-gold halo + wind shards!
      const chakram = new THREE.Mesh(this.chakramGeo, this.mats.chakramEdge);
      group.add(chakram);

      const goldHalo = new THREE.Mesh(this.thinRingGeo, this.mats.chakramGoldHalo);
      goldHalo.scale.set(1.36, 1, 1.36);
      goldHalo.position.y = 0.02;
      group.add(goldHalo);

      const innerRune = new THREE.Mesh(this.thinRingGeo, this.mats.cyanGlow);
      innerRune.scale.set(0.72, 1, 0.72);
      innerRune.position.y = 0.04;
      group.add(innerRune);

      // 3 orbiting wind-slice shards around the chakram perimeter
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const shard = new THREE.Mesh(this.ritoFeatherGeo, this.mats.whiteGlow);
        shard.scale.set(0.42, 0.42, 0.56);
        shard.position.set(Math.cos(a) * 1.48, 0.06, Math.sin(a) * 1.48);
        shard.rotation.y = -a + Math.PI * 0.5;
        group.add(shard);
      }

      const gem = new THREE.Mesh(this.octaGeo, this.mats.goldGlow);
      gem.scale.set(0.30, 0.18, 0.30);
      group.add(gem);
    }

    group.scale.setScalar(scale);
    return group;
  }

  /** Pre-allocated zero-alloc continuous curved ribbon trail for an active boomerang/chakram. */
  public createBoomerangRibbonTrail(startPos: THREE.Vector3, tier: WeaponTier, scale: number): BoomerangRibbonTrail {
    const segCount = 14;
    const vertCount = segCount * 2;
    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices: number[] = [];

    for (let i = 0; i < segCount; i++) {
      const u = i / (segCount - 1);
      uvs[i * 4 + 0] = u;
      uvs[i * 4 + 1] = 0;
      uvs[i * 4 + 2] = u;
      uvs[i * 4 + 3] = 1;
      if (i < segCount - 1) {
        const b = i * 2;
        indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      }
    }

    // Ring buffer of trail center points + perpendiculars (pre-allocated)
    const histX = new Float32Array(segCount).fill(startPos.x);
    const histY = new Float32Array(segCount).fill(startPos.y);
    const histZ = new Float32Array(segCount).fill(startPos.z);
    const histPx = new Float32Array(segCount).fill(1);
    const histPz = new Float32Array(segCount).fill(0);

    const halfWidth = (tier === 3 ? 0.58 : tier === 2 ? 0.42 : 0.28) * Math.max(0.85, scale * 0.72);

    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);

    const edgeHex = tier === 3 ? 0xffe060 : tier === 2 ? 0x38e4ff : 0x42e092;
    const coreHex = tier === 3 ? 0x7effd8 : tier === 2 ? 0x98fbff : 0xc2ffe0;
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uNoiseTex: { value: this.energyNoiseTex },
        uEdgeColor: { value: createHdrColor(edgeHex, tier === 3 ? 1.85 : 1.50) },
        uCoreColor: { value: createHdrColor(coreHex, tier === 3 ? 2.25 : 1.85) },
        uTime: { value: 0 },
        uOpacity: { value: tier === 3 ? 0.85 : tier === 2 ? 0.74 : 0.62 },
      },
      vertexShader: COMMON_VERT,
      fragmentShader: RIBBON_TRAIL_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;

    let sampleTimer = 0;

    const rebuildVerts = (): void => {
      for (let i = 0; i < segCount; i++) {
        const u = i / (segCount - 1);
        const w = halfWidth * (0.15 + 0.85 * u);
        const px = histPx[i] * w;
        const pz = histPz[i] * w;
        const vi = i * 6;
        positions[vi + 0] = histX[i] - px;
        positions[vi + 1] = histY[i];
        positions[vi + 2] = histZ[i] - pz;
        positions[vi + 3] = histX[i] + px;
        positions[vi + 4] = histY[i];
        positions[vi + 5] = histZ[i] + pz;
      }
      posAttr.needsUpdate = true;
    };
    rebuildVerts();

    return {
      mesh,
      update: (pos: THREE.Vector3, tangentX: number, tangentZ: number, dt: number) => {
        mat.uniforms.uTime.value += dt;
        const len = Math.hypot(tangentX, tangentZ);
        const perpX = len > 0.001 ? -tangentZ / len : histPx[segCount - 1];
        const perpZ = len > 0.001 ? tangentX / len : histPz[segCount - 1];

        sampleTimer += dt;
        if (sampleTimer >= 0.018) {
          sampleTimer = 0;
          for (let i = 0; i < segCount - 1; i++) {
            histX[i] = histX[i + 1];
            histY[i] = histY[i + 1];
            histZ[i] = histZ[i + 1];
            histPx[i] = histPx[i + 1];
            histPz[i] = histPz[i + 1];
          }
        }
        histX[segCount - 1] = pos.x;
        histY[segCount - 1] = pos.y;
        histZ[segCount - 1] = pos.z;
        histPx[segCount - 1] = perpX;
        histPz[segCount - 1] = perpZ;
        rebuildVerts();
      },
      dispose: () => {
        geo.dispose();
        mat.dispose();
      },
    };
  }

  /** Boomerang anticipation: crisp throw glint & launch wind arc. */
  public spawnBoomerangThrowGlint(origin: THREE.Vector3, angle: number, tier: WeaponTier): void {
    const group = new THREE.Group();
    group.position.set(origin.x + Math.sin(angle) * 0.65, origin.y + 1.12, origin.z + Math.cos(angle) * 0.65);

    const glintHex = tier === 3 ? 0xffe46b : tier === 2 ? 0x62f2ff : 0x68ffb6;
    const { sprite, mat } = this.createStarSprite(glintHex, 2.2, tier === 3 ? 1.45 : 1.05, 0.92);
    group.add(sprite);

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: 0.14,
      update: (t) => {
        const s = (tier === 3 ? 1.55 : 1.15) * (0.65 + t * 0.65) * (1 - t * 0.4);
        sprite.scale.set(s, s, 1);
        mat.rotation = t * 2.2;
        mat.opacity = (1 - t) * 0.92;
      },
      dispose: () => mat.dispose(),
    });
  }

  /** Boomerang aftermath: crisp catch-flash ring + glint when returning to hero. */
  public spawnBoomerangCatchFlash(origin: THREE.Vector3, tier: WeaponTier): void {
    const group = new THREE.Group();
    group.position.set(origin.x, origin.y + 1.05, origin.z);

    const ringHex = tier === 3 ? 0xffe060 : tier === 2 ? 0x52f2ff : 0x58ffb4;
    const ringMat = new THREE.MeshBasicMaterial({
      color: createHdrColor(ringHex, 1.95),
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const ring = new THREE.Mesh(this.thinRingGeo, ringMat);
    ring.scale.set(0.35, 1, 0.35);
    group.add(ring);

    const { sprite, mat: glintMat } = this.createStarSprite(ringHex, 2.1, tier === 3 ? 1.25 : 0.92, 0.90);
    group.add(sprite);

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: 0.20,
      update: (t) => {
        const ease = 1 - (1 - t) * (1 - t);
        const r = 0.35 + ease * (tier === 3 ? 1.65 : 1.15);
        ring.scale.set(r, 1, r);
        ringMat.opacity = (1 - t) * 0.85;
        const gs = (tier === 3 ? 1.3 : 0.95) * (1 - t * 0.7);
        sprite.scale.set(gs, gs, 1);
        glintMat.opacity = Math.max(0, 1 - t * 1.4);
      },
      dispose: () => {
        ringMat.dispose();
        glintMat.dispose();
      },
    });
  }

  // ===========================================================================
  // 3. SHEIKAH BOMB / ANCIENT CORE (CRITICAL!)
  //    Silhouette: faceted Sheikah rune-cage orb
  //    Anticipation: landing/priming pulse with accelerating cyan rune flashes + inward charge ring
  //    Impact: blazing hot white-cyan core (>2.2 HDR, ref-011) + crisp ground shockwave ring + rising soft billowing smoke puffs
  //    Aftermath: fading glowing Sheikah rune scorch mark + drifting embers
  //    Tiers: Lv 4+ intensified rune cage & secondary outer shockwave | Evo fiery ancient-orange/cyan plasma core + double shockwave
  // ===========================================================================

  public createBombMesh(evolved: boolean, tier: WeaponTier = evolved ? 3 : 1): THREE.Group {
    const group = new THREE.Group();
    const coreScale = tier === 3 ? 1.22 : tier === 2 ? 1.08 : 1.0;

    // Faceted dark Sheikah core orb
    const core = new THREE.Mesh(
      this.bombCoreGeo,
      tier === 3 ? this.mats.bombShellEvolved : this.mats.bombShell,
    );
    core.scale.setScalar(coreScale);
    group.add(core);

    // Distinct 3D faceted Sheikah rune-cage bars around the core
    const cage = new THREE.Mesh(
      this.bombCageGeo,
      tier === 3 ? this.mats.bombCageOrange : this.mats.bombCageCyan,
    );
    cage.scale.setScalar(coreScale);
    group.add(cage);

    // Tier 2+: intensified counter-rotated secondary rune cage axis
    if (tier >= 2) {
      const cage2 = new THREE.Mesh(
        this.bombCageGeo,
        tier === 3 ? this.mats.bombCageCyan : this.mats.whiteGlow,
      );
      cage2.scale.setScalar(coreScale * 1.08);
      cage2.rotation.set(Math.PI * 0.25, Math.PI * 0.25, 0);
      group.add(cage2);
    }

    // Glowing equator energy band + top detonator crystal node
    const band = new THREE.Mesh(
      this.thinRingGeo,
      tier === 3 ? this.mats.orangeGlow : this.mats.cyanGlow,
    );
    band.scale.set(0.68 * coreScale, 1, 0.68 * coreScale);
    group.add(band);

    const node = new THREE.Mesh(
      this.octaGeo,
      tier === 3 ? this.mats.goldGlow : this.mats.whiteGlow,
    );
    node.position.y = 0.56 * coreScale;
    node.scale.set(0.14 * coreScale, 0.22 * coreScale, 0.14 * coreScale);
    group.add(node);

    // Inner priming flash sprite (kept dim in flight, pulsed rapidly by WeaponManager during priming!)
    const { sprite: pulseSprite, mat: pulseMat } = this.createStarSprite(
      tier === 3 ? 0xff9838 : 0x62f4ff,
      2.6,
      0.01,
      0,
    );
    group.add(pulseSprite);
    group.userData.pulseSprite = pulseSprite;
    group.userData.pulseMat = pulseMat;
    group.userData.ownedMats = [pulseMat];

    return group;
  }

  /**
   * Creates the Bomb landing reticle + inward-contracting anticipation charge ring.
   */
  public createBombTargetVisual(
    targetPos: THREE.Vector3,
    blastRadius: number,
    tier: WeaponTier,
  ): {
    group: THREE.Group;
    runeRing: THREE.Mesh;
    runeMat: THREE.MeshBasicMaterial;
    chargeRing: THREE.Mesh;
    chargeMat: THREE.MeshBasicMaterial;
    dispose: () => void;
  } {
    const group = new THREE.Group();
    group.position.set(targetPos.x, targetPos.y + 0.14, targetPos.z);

    const runeHex = tier === 3 ? 0xff9436 : 0x38e8ff;
    const { mesh: runeRing, mat: runeMat } = this.createSheikahRuneDecal(runeHex, 1.55, 0.45);
    runeRing.scale.set(blastRadius * 0.55, 1, blastRadius * 0.55);
    group.add(runeRing);

    const chargeMat = new THREE.MeshBasicMaterial({
      color: createHdrColor(tier === 3 ? 0xffe46b : 0x9cf8ff, 2.15),
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const chargeRing = new THREE.Mesh(this.thinRingGeo, chargeMat);
    chargeRing.position.y = 0.04;
    chargeRing.scale.set(blastRadius, 1, blastRadius);
    group.add(chargeRing);

    return {
      group,
      runeRing,
      runeMat,
      chargeRing,
      chargeMat,
      dispose: () => {
        runeMat.dispose();
        chargeMat.dispose();
      },
    };
  }

  /**
   * CRITICAL: Sheikah Bomb / Ancient Core Detonation!
   * Impact: Blazing hot white-cyan (or ancient-orange/cyan) HDR core (>2.2) + star cross-flare
   *       + crisp eroded expanding ground shockwave ring (double shockwave at Tier 2+)
   *       + rising soft billowing smoke puffs (feathered radial CanvasTexture, never flat discs!)
   * Aftermath: fading glowing Sheikah rune scorch mark + drifting embers.
   */
  public spawnBombExplosion(
    center: THREE.Vector3,
    radius: number,
    evolved: boolean,
    tier: WeaponTier = evolved ? 3 : 1,
  ): void {
    const group = new THREE.Group();
    group.position.copy(center);

    // 1. Blazing incandescent core sphere (HDR > 2.4 -> crisp selective bloom flash)
    const coreMat = new THREE.MeshBasicMaterial({
      color: createHdrColor(tier === 3 ? 0xfff6d2 : 0xe4ffff, tier === 3 ? 2.95 : 2.65),
      transparent: true,
      opacity: 1.0,
      depthWrite: false,
      toneMapped: false,
    });
    const coreSphere = new THREE.Mesh(this.sphereGeo, coreMat);
    coreSphere.position.y = 0.55;
    coreSphere.scale.setScalar(0.35);
    group.add(coreSphere);

    // Inner plasma mantle (cyan for Sheikah Bomb, fiery ancient-orange for Evolved Ancient Core!)
    const plasmaMat = new THREE.MeshBasicMaterial({
      color: createHdrColor(tier === 3 ? 0xff6e1a : 0x2ed8ff, tier === 3 ? 2.35 : 1.95),
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const plasmaDome = new THREE.Mesh(this.sphereGeo, plasmaMat);
    plasmaDome.position.y = 0.25;
    plasmaDome.scale.setScalar(0.45);
    group.add(plasmaDome);

    // Impact star-glint cross flare (ref-009 / ref-011 sharp luminous burst on impact frames)
    const { sprite: coreFlare, mat: coreFlareMat } = this.createStarSprite(
      tier === 3 ? 0xffd27a : 0xb8fbff,
      2.85,
      radius * 1.45,
      1.0,
    );
    coreFlare.position.y = 0.65;
    group.add(coreFlare);

    // 2. Primary crisp expanding eroded ground shockwave ring
    const shockMat1 = this.createShockwaveMaterial(
      tier === 3 ? 0xff7020 : 0x26d8ff,
      tier === 3 ? 0xfff4c2 : 0xe8ffff,
      tier === 3 ? 2.15 : 1.95,
      2.85,
      0.16,
    );
    const shock1 = new THREE.Mesh(this.groundQuadGeo, shockMat1);
    shock1.position.y = 0.18;
    shock1.scale.set(radius * 1.18, 1, radius * 1.18);
    group.add(shock1);

    // Tier 2 (Lv 4+) & Tier 3 (Evolved): Secondary outer staggered shockwave ring!
    let shockMat2: THREE.ShaderMaterial | null = null;
    let shock2: THREE.Mesh | null = null;
    if (tier >= 2) {
      shockMat2 = this.createShockwaveMaterial(
        tier === 3 ? 0x38eeff : 0x70f8ff,
        0xffffff,
        2.05,
        2.60,
        0.11,
      );
      shock2 = new THREE.Mesh(this.groundQuadGeo, shockMat2);
      shock2.position.y = 0.22;
      shock2.scale.set(radius * 1.38, 1, radius * 1.38);
      group.add(shock2);
    }

    // 3. Rising soft billowing smoke puffs (feathered radial smokePuffTex, warm-dark edges, NEVER opaque discs!)
    const puffCount = tier === 3 ? 12 : tier === 2 ? 10 : 8;
    const puffs: Array<{
      sprite: THREE.Sprite;
      mat: THREE.SpriteMaterial;
      vx: number;
      vy: number;
      vz: number;
      startScale: number;
      endScale: number;
      rotSpeed: number;
      delay: number;
      warmTint: boolean;
    }> = [];

    for (let i = 0; i < puffCount; i++) {
      const a = (i / puffCount) * Math.PI * 2 + rngRange(-0.24, 0.24);
      const radialDist = radius * rngRange(0.16, 0.56);
      const isWarmCorePuff = i % 3 === 0;
      const puffHex =
        tier === 3
          ? isWarmCorePuff
            ? 0xffb36c
            : 0x5c5358
          : isWarmCorePuff
            ? 0xa8e8f8
            : 0x4b5c6e;
      const puffMat = new THREE.SpriteMaterial({
        map: this.smokePuffTex,
        color: new THREE.Color(puffHex),
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(puffMat);
      sp.position.set(
        Math.cos(a) * radialDist,
        0.35 + rngRange(0.0, 0.45),
        Math.sin(a) * radialDist,
      );
      const startScale = radius * rngRange(0.28, 0.44);
      const endScale = radius * rngRange(0.68, 0.98);
      sp.scale.set(startScale, startScale, 1);
      puffMat.rotation = rngRange(0, Math.PI * 2);
      group.add(sp);

      puffs.push({
        sprite: sp,
        mat: puffMat,
        vx: Math.cos(a) * radius * rngRange(0.45, 0.95),
        vy: rngRange(1.8, 3.6),
        vz: Math.sin(a) * radius * rngRange(0.45, 0.95),
        startScale,
        endScale,
        rotSpeed: rngRange(-1.1, 1.1),
        delay: rngRange(0.0, 0.07),
        warmTint: isWarmCorePuff,
      });
    }

    // 4. Flying HDR rune shards
    const shardMat = new THREE.MeshBasicMaterial({
      color: createHdrColor(tier === 3 ? 0xffa040 : 0x62f6ff, 2.2),
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      toneMapped: false,
    });
    const shardCount = tier === 3 ? 10 : 7;
    const shards: Array<{ mesh: THREE.Mesh; vx: number; vy: number; vz: number }> = [];
    for (let i = 0; i < shardCount; i++) {
      const a = (i / shardCount) * Math.PI * 2 + rngRange(-0.25, 0.25);
      const m = new THREE.Mesh(this.octaGeo, shardMat);
      const s = rngRange(0.12, 0.22);
      m.scale.set(s * 0.7, s * 1.9, s * 0.7);
      m.position.set(Math.cos(a) * 0.3, 0.4, Math.sin(a) * 0.3);
      group.add(m);
      shards.push({
        mesh: m,
        vx: Math.cos(a) * radius * rngRange(1.2, 2.1),
        vy: rngRange(4.2, 7.2),
        vz: Math.sin(a) * radius * rngRange(1.2, 2.1),
      });
    }

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: 0.88,
      update: (t, dt) => {
        // Core blaze flashes hard in first 0.24s then collapses cleanly
        const coreT = Math.min(1, t / 0.28);
        const coreEase = 1 - Math.pow(1 - coreT, 3);
        const coreR = 0.35 + coreEase * radius * 0.56;
        coreSphere.scale.set(coreR, coreR * 0.88, coreR);
        coreMat.opacity = Math.max(0, 1 - coreT * 1.22);

        const domeT = Math.min(1, t / 0.42);
        const domeEase = 1 - Math.pow(1 - domeT, 3);
        const domeR = 0.45 + domeEase * radius * 0.92;
        plasmaDome.scale.set(domeR, domeR * 0.76, domeR);
        plasmaMat.opacity = Math.max(0, (1 - domeT) * 0.52);

        // Star flare snaps bright then dissolves quickly
        const flareT = Math.min(1, t / 0.26);
        const flareS = radius * (1.2 + flareT * 0.85) * (1 - flareT * 0.35);
        coreFlare.scale.set(flareS, flareS, 1);
        coreFlareMat.rotation += dt * 1.6;
        coreFlareMat.opacity = Math.max(0, 1 - flareT * 1.15);

        // Shockwave 1 expands briskly across full blast radius
        const s1T = Math.min(1, t / 0.46);
        const s1Ease = 1 - Math.pow(1 - s1T, 2.4);
        shockMat1.uniforms.uProgress.value = s1Ease;
        shockMat1.uniforms.uOpacity.value = Math.max(0, (1 - s1T) * 0.96);

        // Secondary outer shockwave staggered by 0.08s
        if (shock2 && shockMat2) {
          const s2Raw = Math.max(0, (t - 0.09) / 0.50);
          const s2T = Math.min(1, s2Raw);
          const s2Ease = 1 - Math.pow(1 - s2T, 2.2);
          shockMat2.uniforms.uProgress.value = s2Ease;
          shockMat2.uniforms.uOpacity.value = s2Raw > 0 ? Math.max(0, (1 - s2T) * 0.88) : 0;
        }

        // Soft billowing smoke puffs rise, decelerate, expand, and cool cleanly
        for (let i = 0; i < puffs.length; i++) {
          const p = puffs[i];
          const pt = Math.max(0, Math.min(1, (t - p.delay) / (1 - p.delay)));
          if (pt <= 0) continue;
          const drag = Math.exp(-dt * 2.6);
          p.vx *= drag;
          p.vz *= drag;
          p.vy = p.vy * Math.exp(-dt * 1.5) + 0.45 * dt;
          p.sprite.position.x += p.vx * dt;
          p.sprite.position.y += p.vy * dt;
          p.sprite.position.z += p.vz * dt;
          p.mat.rotation += p.rotSpeed * dt;

          const puffEase = 1 - Math.pow(1 - pt, 2);
          const sc = p.startScale + (p.endScale - p.startScale) * puffEase;
          p.sprite.scale.set(sc, sc, 1);

          const fadeIn = Math.min(1, pt * 5.0);
          const fadeOut = 1 - Math.pow(pt, 1.5);
          p.mat.opacity = fadeIn * fadeOut * (p.warmTint ? 0.62 : 0.54);
        }

        // Flying shards arc with gravity
        const shardFade = Math.max(0, 1 - t * 1.55);
        shardMat.opacity = shardFade;
        for (let i = 0; i < shards.length; i++) {
          const sh = shards[i];
          sh.mesh.position.x += sh.vx * dt;
          sh.mesh.position.y += sh.vy * dt;
          sh.mesh.position.z += sh.vz * dt;
          sh.vy -= 14.0 * dt;
          sh.mesh.rotation.x += dt * 9.0;
          sh.mesh.rotation.z += dt * 7.5;
          sh.mesh.visible = sh.mesh.position.y >= 0.05 && shardFade > 0.02;
        }
      },
      dispose: () => {
        coreMat.dispose();
        plasmaMat.dispose();
        coreFlareMat.dispose();
        shockMat1.dispose();
        shockMat2?.dispose();
        shardMat.dispose();
        for (let i = 0; i < puffs.length; i++) puffs[i].mat.dispose();
      },
    });

    // 5. Aftermath: Fading glowing Sheikah rune scorch mark + drifting embers
    this.spawnBombAftermath(center, radius, tier);
  }

  private spawnBombAftermath(center: THREE.Vector3, radius: number, tier: WeaponTier): void {
    const group = new THREE.Group();
    group.position.set(center.x, center.y + 0.11, center.z);

    // Dark soft char backing using smokePuffTex (never a hard circle)
    const charMat = new THREE.MeshBasicMaterial({
      map: this.smokePuffTex,
      color: 0x161b22,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });
    const charMark = new THREE.Mesh(this.groundQuadGeo, charMat);
    charMark.scale.set(radius * 0.72, 1, radius * 0.72);
    group.add(charMark);

    // Glowing Sheikah rune scorch seal cooling down
    const { mesh: runeScorch, mat: runeMat } = this.createSheikahRuneDecal(
      tier === 3 ? 0xff7c28 : 0x38e4ff,
      1.75,
      0.72,
    );
    runeScorch.position.y = 0.03;
    runeScorch.scale.set(radius * 0.76, 1, radius * 0.76);
    runeScorch.rotation.y = rngRange(0, Math.PI * 2);
    group.add(runeScorch);

    // Drifting aftermath embers rising slowly from scorch crater
    const emberMat = new THREE.SpriteMaterial({
      map: this.starGlintTex,
      color: createHdrColor(tier === 3 ? 0xffa642 : 0x6ef4ff, 2.0),
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const emberCount = tier === 3 ? 8 : 6;
    const embers: Array<{ sprite: THREE.Sprite; vx: number; vy: number; vz: number; baseS: number }> = [];
    for (let i = 0; i < emberCount; i++) {
      const a = rngRange(0, Math.PI * 2);
      const r = radius * rngRange(0.1, 0.58);
      const sp = new THREE.Sprite(emberMat);
      sp.position.set(Math.cos(a) * r, rngRange(0.12, 0.5), Math.sin(a) * r);
      const sc = rngRange(0.20, 0.36);
      sp.scale.set(sc, sc, 1);
      group.add(sp);
      embers.push({
        sprite: sp,
        vx: rngRange(-0.55, 0.55),
        vy: rngRange(0.85, 1.85),
        vz: rngRange(-0.55, 0.55),
        baseS: sc,
      });
    }

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: 1.35,
      update: (t, dt) => {
        const cool = Math.pow(Math.max(0.0001, 1 - t), 1.4);
        charMat.opacity = 0.48 * cool;
        runeMat.opacity = 0.72 * cool * (0.85 + 0.15 * Math.sin(t * 18));
        emberMat.opacity = 0.88 * (1 - t);
        for (let i = 0; i < embers.length; i++) {
          const e = embers[i];
          e.sprite.position.x += e.vx * dt;
          e.sprite.position.y += e.vy * dt;
          e.sprite.position.z += e.vz * dt;
          const sc = e.baseS * (1 - t * 0.55);
          e.sprite.scale.set(sc, sc, 1);
        }
      },
      dispose: () => {
        charMat.dispose();
        runeMat.dispose();
        emberMat.dispose();
      },
    });
  }

  // ===========================================================================
  // 4. ORBITER / GUARDIAN SENTINELS
  //    Silhouette: floating angular Sheikah prism/shield (NOT plain spheres!)
  //    Tiers: Lv 4+ rotating inner cyan rune halo | Evo Ancient Guardian mini-turret prisms + cyan-orange energy arcs
  //    Impact: crisp spark-burst impact on every enemy contact
  // ===========================================================================

  public createOrbiterMesh(evolved: boolean, index: number, tier: WeaponTier = evolved ? 3 : 1): THREE.Group {
    const group = new THREE.Group();
    const ownedMats: THREE.Material[] = [];

    const championColors = [0x38e4ff, 0xff7838, 0x52f2a6, 0xffd740];
    const orbColor = tier === 3 ? championColors[index % 4] : 0x2ec8f0;

    if (tier < 3) {
      // Distinct angular beveled Sheikah shield-prism silhouette (NOT a sphere)
      const shieldMat = new THREE.MeshBasicMaterial({
        color: createHdrColor(orbColor, tier === 2 ? 1.45 : 1.20),
        transparent: true,
        opacity: 0.86,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      ownedMats.push(shieldMat);

      const prism = new THREE.Mesh(this.sheikahPrismGeo, shieldMat);
      prism.scale.set(0.46, 0.62, 0.28);
      group.add(prism);

      // Dark teal ancient backing frame + gold apex trim
      const frame = new THREE.Mesh(this.sheikahPrismGeo, this.mats.guardianStone);
      frame.scale.set(0.32, 0.44, 0.34);
      group.add(frame);

      const crest = new THREE.Mesh(this.octaGeo, this.mats.orbiterTrim);
      crest.scale.set(0.14, 0.20, 0.14);
      crest.position.y = 0.44;
      group.add(crest);

      // Tier 2 (Lv 4+): Rotating inner cyan Sheikah rune halo!
      if (tier === 2) {
        const { mesh: runeHalo, mat: runeHaloMat } = this.createSheikahRuneDecal(0x4cf0ff, 1.85, 0.82);
        ownedMats.push(runeHaloMat);
        runeHalo.rotation.x = Math.PI * 0.5;
        runeHalo.scale.set(0.56, 1, 0.56);
        group.add(runeHalo);
        group.userData.runeHalo = runeHalo;
      }
    } else {
      // Tier 3 (Evolved): Ancient Guardian Mini-Turret Prism Silhouette!
      const turret = new THREE.Mesh(this.guardianTurretGeo, this.mats.guardianStone);
      turret.scale.set(0.56, 0.60, 0.56);
      group.add(turret);

      // Glowing ancient-orange turret crown/collar accents (ref-011 Guardian colors)
      const collar = new THREE.Mesh(this.thinRingGeo, this.mats.guardianAccent);
      collar.scale.set(0.54, 1, 0.54);
      collar.position.y = -0.14;
      group.add(collar);

      // Luminous cyan-white Guardian eye lens facing forward along tangent
      const eyeLens = new THREE.Mesh(this.octaGeo, this.mats.whiteGlow);
      eyeLens.scale.set(0.18, 0.18, 0.22);
      eyeLens.position.set(0, 0.08, 0.34);
      group.add(eyeLens);

      // Rotating cyan-gold Sheikah halo beneath turret
      const { mesh: runeHalo, mat: runeHaloMat } = this.createSheikahRuneDecal(orbColor, 1.95, 0.85);
      ownedMats.push(runeHaloMat);
      runeHalo.scale.set(0.68, 1, 0.68);
      runeHalo.position.y = -0.26;
      group.add(runeHalo);
      group.userData.runeHalo = runeHalo;
    }

    // Curved trailing light arc behind the orbiter (eroded streak shader)
    const trailMat = this.createSlashArcMaterial(
      tier === 3 ? 0xff9838 : 0x2ec8ff,
      tier === 3 ? 0x52f2ff : 0x80f8ff,
      0xffffff,
      tier === 3 ? 1.95 : 1.55,
      tier === 3 ? 0.72 : tier === 2 ? 0.60 : 0.48,
    );
    ownedMats.push(trailMat);
    const trail = new THREE.Mesh(this.orbiterTrailGeo, trailMat);
    const trailScale = tier === 3 ? 1.18 : tier === 2 ? 1.04 : 0.92;
    trail.scale.set(trailScale, 1, trailScale);
    trail.rotation.y = Math.PI * 0.5;
    group.add(trail);
    group.userData.trailMat = trailMat;
    group.userData.ownedMats = ownedMats;
    return group;
  }

  /** Guardian Sentinel periodic cyan-orange energy arc zapping from turret prism to target! */
  public spawnGuardianArc(fromPos: THREE.Vector3, toPos: THREE.Vector3): void {
    if (this.effects.length > 70) return;
    const group = new THREE.Group();

    const coreMat = new THREE.MeshBasicMaterial({
      color: createHdrColor(0x64f8ff, 2.35),
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const outerMat = new THREE.MeshBasicMaterial({
      color: createHdrColor(0xff7e28, 1.90),
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });

    TMP_MID.addVectors(fromPos, toPos).multiplyScalar(0.5);
    TMP_MID.x += rngRange(-0.35, 0.35);
    TMP_MID.y += rngRange(0.18, 0.45);
    TMP_MID.z += rngRange(-0.35, 0.35);
    const midCopy = TMP_MID.clone();

    this.addBoltSegment(group, fromPos, midCopy, 0.06, 0.14, coreMat, outerMat);
    this.addBoltSegment(group, midCopy, toPos, 0.06, 0.14, coreMat, outerMat);

    const { sprite: flare, mat: flareMat } = this.createStarSprite(0xffaa44, 2.3, 0.85, 0.95);
    flare.position.copy(toPos);
    group.add(flare);

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: 0.18,
      update: (t) => {
        const f = 1 - t;
        coreMat.opacity = f * 0.96;
        outerMat.opacity = f * 0.78;
        flareMat.opacity = f * 0.95;
        const s = 0.85 * (0.7 + t * 0.6);
        flare.scale.set(s, s, 1);
      },
      dispose: () => {
        coreMat.dispose();
        outerMat.dispose();
        flareMat.dispose();
      },
    });
  }

  /** Crisp spark-burst impact on Orbiter contact. */
  public spawnOrbiterImpactSpark(pos: THREE.Vector3, tier: WeaponTier): void {
    const colorHex = tier === 3 ? 0xffaa38 : tier === 2 ? 0x62f4ff : 0x48dcff;
    this.spawnHitSpark(pos, colorHex, tier === 3);
  }

  // ===========================================================================
  // 5. LIGHTNING / URBOSA'S FURY
  //    Anticipation: crisp glowing Sheikah ground strike reticle + 0.10s vertical pre-charge flicker
  //    Impact: jagged multi-segment 3D fractal bolt (white-gold HDR core + violet/cyan forks) + ground flare & crackle ring
  //    Aftermath: lingering ground spark crackles & wisps
  //    Tiers: Lv 4+ forked secondary side bolts | Evo majestic royal gold-violet pillar + branching chain arcs
  // ===========================================================================

  /** Anticipation (0.10s): Sheikah strike reticle + vertical pre-charge flicker before bolt hits. */
  public spawnLightningAnticipation(
    targetPos: THREE.Vector3,
    radius: number,
    tier: WeaponTier,
    duration = 0.10,
  ): void {
    const group = new THREE.Group();
    group.position.set(targetPos.x, targetPos.y + 0.14, targetPos.z);

    const reticleHex = tier === 3 ? 0xffe052 : 0x56f0ff;
    const { mesh: reticle, mat: reticleMat } = this.createSheikahRuneDecal(reticleHex, 1.95, 0.85);
    reticle.scale.set(radius * 0.95, 1, radius * 0.95);
    group.add(reticle);

    // Vertical pre-charge pilot leader flickering from sky to target
    const leaderMat = new THREE.MeshBasicMaterial({
      color: createHdrColor(tier === 3 ? 0xd8a4ff : 0x9cf8ff, 2.15),
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const leader = new THREE.Mesh(this.cylinderGeo, leaderMat);
    leader.position.y = 7.0;
    leader.scale.set(tier === 3 ? 0.10 : 0.06, 14.0, tier === 3 ? 0.10 : 0.06);
    group.add(leader);

    const { sprite: groundSpark, mat: sparkMat } = this.createStarSprite(
      tier === 3 ? 0xffe46b : 0x8ef8ff,
      2.2,
      0.85,
      0.9,
    );
    groundSpark.position.y = 0.32;
    group.add(groundSpark);

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: Math.max(0.08, duration),
      update: (t, dt) => {
        reticle.rotation.y += dt * 7.5;
        const tighten = 1.05 - t * 0.28;
        reticle.scale.set(radius * tighten, 1, radius * tighten);
        reticleMat.opacity = 0.55 + 0.45 * Math.sin(t * Math.PI * 5);

        const flicker = Math.sin(t * 75) > -0.2 ? 1.0 : 0.25;
        leaderMat.opacity = (0.35 + t * 0.65) * flicker;
        leader.scale.x = (tier === 3 ? 0.12 : 0.07) * (0.7 + t * 0.8);
        leader.scale.z = leader.scale.x;

        const gs = 0.5 + t * 1.1;
        groundSpark.scale.set(gs, gs, 1);
        sparkMat.opacity = 0.5 + t * 0.5;
      },
      dispose: () => {
        reticleMat.dispose();
        leaderMat.dispose();
        sparkMat.dispose();
      },
    });
  }

  /** Impact + Aftermath: jagged 3D fractal lightning bolt + fork branches + ground flare + crackle ring + wisps. */
  public spawnLightningBolt(
    targetPos: THREE.Vector3,
    radius: number,
    evolved: boolean,
    tier: WeaponTier = evolved ? 3 : 1,
  ): void {
    const group = new THREE.Group();

    const coreHex = tier === 3 ? 0xfff7cc : 0xfff8d8;
    const outerHex = tier === 3 ? 0xb868ff : tier === 2 ? 0x7c8eff : 0x4ae8ff;
    const ringOuterHex = tier === 3 ? 0xa65eff : 0x3ce2ff;
    const ringCoreHex = tier === 3 ? 0xffe860 : 0xfff4b0;

    const boltMat = new THREE.MeshBasicMaterial({
      color: createHdrColor(coreHex, tier === 3 ? 2.85 : 2.50),
      transparent: true,
      opacity: 1.0,
      depthWrite: false,
      toneMapped: false,
    });
    const glowMat = new THREE.MeshBasicMaterial({
      color: createHdrColor(outerHex, tier === 3 ? 2.15 : 1.85),
      transparent: true,
      opacity: 0.48,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });

    // Main jagged 3D fractal bolt from 15m sky down to targetPos
    const segments = 9;
    const skyHeight = 15.0;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= segments; i++) {
      const f = i / segments;
      const jitter = i === 0 || i === segments ? 0 : (1 - f * 0.45) * 1.05;
      pts.push(
        new THREE.Vector3(
          targetPos.x + rngRange(-jitter, jitter),
          targetPos.y + skyHeight * (1 - f),
          targetPos.z + rngRange(-jitter, jitter),
        ),
      );
    }

    const coreW = tier === 3 ? 0.24 : tier === 2 ? 0.16 : 0.13;
    const outerW = tier === 3 ? 0.56 : tier === 2 ? 0.38 : 0.30;
    for (let i = 0; i < segments; i++) {
      this.addBoltSegment(group, pts[i], pts[i + 1], coreW, outerW, boltMat, glowMat);
    }

    // Tier 2 (Lv 4+): Forked secondary side bolts; Tier 3 (Evolved): Majestic royal gold-violet pillar + 4 forks!
    const forkCount = tier === 3 ? 4 : tier === 2 ? 2 : 1;
    for (let f = 0; f < forkCount; f++) {
      const startIdx = Math.min(segments - 2, Math.max(2, Math.floor(rngRange(2, segments - 2))));
      const forkStart = pts[startIdx];
      const ang = (f / Math.max(1, forkCount)) * Math.PI * 2 + rngRange(-0.4, 0.4);
      const reach = radius * rngRange(0.42, 0.85);
      const midPt = new THREE.Vector3(
        forkStart.x + Math.cos(ang) * reach * 0.55 + rngRange(-0.4, 0.4),
        (forkStart.y + targetPos.y) * 0.52,
        forkStart.z + Math.sin(ang) * reach * 0.55 + rngRange(-0.4, 0.4),
      );
      const endPt = new THREE.Vector3(
        targetPos.x + Math.cos(ang) * reach,
        targetPos.y + (f === 0 && tier === 1 ? 1.8 : 0.12),
        targetPos.z + Math.sin(ang) * reach,
      );
      this.addBoltSegment(group, forkStart, midPt, coreW * 0.55, outerW * 0.58, boltMat, glowMat);
      this.addBoltSegment(group, midPt, endPt, coreW * 0.42, outerW * 0.48, boltMat, glowMat);
    }

    // Tier 3 (Urbosa's Fury): Royal gold-violet vertical storm pillar shell around the strike core
    let pillarMat: THREE.MeshBasicMaterial | null = null;
    let pillarMesh: THREE.Mesh | null = null;
    if (tier === 3) {
      pillarMat = new THREE.MeshBasicMaterial({
        color: createHdrColor(0xffd84a, 1.95),
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      pillarMesh = new THREE.Mesh(this.cylinderGeo, pillarMat);
      pillarMesh.position.set(targetPos.x, targetPos.y + 7.5, targetPos.z);
      pillarMesh.scale.set(radius * 0.32, 15.0, radius * 0.32);
      group.add(pillarMesh);
    }

    // Sharp ground impact star-flare (HDR burst)
    const { sprite: impactFlare, mat: flareMat } = this.createStarSprite(
      tier === 3 ? 0xffe86b : 0xfff4b0,
      2.9,
      radius * (tier === 3 ? 1.55 : 1.15),
      1.0,
    );
    impactFlare.position.set(targetPos.x, targetPos.y + 0.55, targetPos.z);
    group.add(impactFlare);

    // Expanding electric crackle shockwave ring
    const crackleMat = this.createShockwaveMaterial(ringOuterHex, ringCoreHex, 2.05, 2.75, 0.14);
    const crackleRing = new THREE.Mesh(this.groundQuadGeo, crackleMat);
    crackleRing.position.set(targetPos.x, targetPos.y + 0.16, targetPos.z);
    crackleRing.scale.set(radius * 1.15, 1, radius * 1.15);
    group.add(crackleRing);

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: tier === 3 ? 0.44 : 0.34,
      update: (t, dt) => {
        const flicker = Math.sin(t * 90) > -0.35 ? 1.0 : 0.55;
        boltMat.opacity = Math.max(0, 1 - t * 1.45) * flicker;
        glowMat.opacity = Math.max(0, (1 - t * 1.18) * 0.50);

        if (pillarMesh && pillarMat) {
          const ps = radius * (0.28 + t * 0.22);
          pillarMesh.scale.set(ps, 15.0, ps);
          pillarMat.opacity = Math.max(0, (1 - t * 1.25) * 0.42);
        }

        const flareFade = Math.max(0, 1 - t * 2.2);
        flareMat.opacity = flareFade;
        flareMat.rotation += dt * 3.0;
        const fs = radius * (tier === 3 ? 1.6 : 1.18) * (0.7 + t * 0.6);
        impactFlare.scale.set(fs, fs, 1);

        const ease = 1 - Math.pow(1 - t, 2.2);
        crackleMat.uniforms.uProgress.value = ease;
        crackleMat.uniforms.uOpacity.value = Math.max(0, (1 - t) * 0.94);
      },
      dispose: () => {
        boltMat.dispose();
        glowMat.dispose();
        pillarMat?.dispose();
        flareMat.dispose();
        crackleMat.dispose();
      },
    });

    // Aftermath: lingering ground spark crackles & rising ion wisps
    this.spawnLightningAftermath(targetPos, radius, tier);
  }

  private spawnLightningAftermath(targetPos: THREE.Vector3, radius: number, tier: WeaponTier): void {
    if (this.effects.length > 70) return;
    const group = new THREE.Group();
    group.position.set(targetPos.x, targetPos.y + 0.12, targetPos.z);

    const sparkMat = new THREE.SpriteMaterial({
      map: this.starGlintTex,
      color: createHdrColor(tier === 3 ? 0xffe060 : 0x70f4ff, 2.2),
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const wispMat = new THREE.SpriteMaterial({
      map: this.smokePuffTex,
      color: new THREE.Color(tier === 3 ? 0x9c78c8 : 0x628ea8),
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
    });

    const crackles: Array<{ sprite: THREE.Sprite; baseX: number; baseZ: number; phase: number }> = [];
    const count = tier === 3 ? 6 : 4;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rngRange(-0.3, 0.3);
      const r = radius * rngRange(0.22, 0.72);
      const sp = new THREE.Sprite(sparkMat);
      sp.position.set(Math.cos(a) * r, rngRange(0.16, 0.45), Math.sin(a) * r);
      const sc = rngRange(0.32, 0.56);
      sp.scale.set(sc, sc, 1);
      group.add(sp);
      crackles.push({ sprite: sp, baseX: Math.cos(a) * r, baseZ: Math.sin(a) * r, phase: rngRange(0, 12) });
    }

    const wisps: Array<{ sprite: THREE.Sprite; vy: number }> = [];
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + rngRange(-0.4, 0.4);
      const r = radius * rngRange(0.08, 0.35);
      const wp = new THREE.Sprite(wispMat);
      wp.position.set(Math.cos(a) * r, 0.28, Math.sin(a) * r);
      const sc = radius * rngRange(0.26, 0.40);
      wp.scale.set(sc, sc, 1);
      group.add(wp);
      wisps.push({ sprite: wp, vy: rngRange(1.2, 2.0) });
    }

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: 0.48,
      update: (t, dt) => {
        const fade = 1 - t;
        sparkMat.opacity = fade * (0.55 + 0.45 * Math.abs(Math.sin(t * 42)));
        wispMat.opacity = fade * 0.34;
        for (let i = 0; i < crackles.length; i++) {
          const c = crackles[i];
          const hop = Math.sin(t * 28 + c.phase);
          c.sprite.position.x = c.baseX + hop * 0.14;
          c.sprite.position.y = 0.22 + Math.abs(hop) * 0.35;
        }
        for (let i = 0; i < wisps.length; i++) {
          const w = wisps[i];
          w.sprite.position.y += w.vy * dt;
          const sc = radius * (0.32 + t * 0.34);
          w.sprite.scale.set(sc, sc, 1);
        }
      },
      dispose: () => {
        sparkMat.dispose();
        wispMat.dispose();
      },
    });
  }

  /** Jagged HDR chain-lightning arc with branching sub-sparks between enemies. */
  public spawnChainArc(
    fromPos: THREE.Vector3,
    toPos: THREE.Vector3,
    evolved: boolean,
    tier: WeaponTier = evolved ? 3 : 1,
  ): void {
    const group = new THREE.Group();
    const coreMat = new THREE.MeshBasicMaterial({
      color: createHdrColor(tier === 3 ? 0xfff08a : 0xdcffff, 2.35),
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
      toneMapped: false,
    });
    const outerMat = new THREE.MeshBasicMaterial({
      color: createHdrColor(tier === 3 ? 0xb462ff : 0x52e8ff, 1.95),
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });

    // 3-segment jagged arc
    const p1 = new THREE.Vector3().lerpVectors(fromPos, toPos, 0.33);
    p1.x += rngRange(-0.45, 0.45);
    p1.y += rngRange(0.25, 0.65);
    p1.z += rngRange(-0.45, 0.45);

    const p2 = new THREE.Vector3().lerpVectors(fromPos, toPos, 0.67);
    p2.x += rngRange(-0.45, 0.45);
    p2.y += rngRange(0.20, 0.60);
    p2.z += rngRange(-0.45, 0.45);

    const cw = tier === 3 ? 0.11 : 0.075;
    const ow = tier === 3 ? 0.24 : 0.16;
    this.addBoltSegment(group, fromPos, p1, cw, ow, coreMat, outerMat);
    this.addBoltSegment(group, p1, p2, cw, ow, coreMat, outerMat);
    this.addBoltSegment(group, p2, toPos, cw, ow, coreMat, outerMat);

    // Evolved Urbosa's Fury: small branching electric fork off the midpoint
    if (tier === 3) {
      const branchEnd = p1.clone().add(new THREE.Vector3(rngRange(-1.1, 1.1), rngRange(-0.3, 0.8), rngRange(-1.1, 1.1)));
      this.addBoltSegment(group, p1, branchEnd, cw * 0.55, ow * 0.55, coreMat, outerMat);
    }

    const { sprite: hitGlint, mat: glintMat } = this.createStarSprite(
      tier === 3 ? 0xffe46b : 0x8ef8ff,
      2.3,
      tier === 3 ? 1.05 : 0.72,
      0.95,
    );
    hitGlint.position.copy(toPos);
    group.add(hitGlint);

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: 0.24,
      update: (t) => {
        const f = 1 - t;
        coreMat.opacity = f * 0.96;
        outerMat.opacity = f * 0.62;
        glintMat.opacity = f * 0.95;
      },
      dispose: () => {
        coreMat.dispose();
        outerMat.dispose();
        glintMat.dispose();
      },
    });
  }

  private addBoltSegment(
    parent: THREE.Group,
    a: THREE.Vector3,
    b: THREE.Vector3,
    coreRadius: number,
    outerRadius: number,
    coreMat: THREE.Material,
    outerMat: THREE.Material,
  ): void {
    TMP_DIR.subVectors(b, a);
    const len = TMP_DIR.length();
    if (len < 0.04) return;
    TMP_NORM.copy(TMP_DIR).multiplyScalar(1 / len);

    const coreSeg = new THREE.Mesh(this.cylinderGeo, coreMat);
    coreSeg.position.copy(a).addScaledVector(TMP_DIR, 0.5);
    coreSeg.scale.set(coreRadius, len, coreRadius);
    coreSeg.quaternion.setFromUnitVectors(TMP_UP, TMP_NORM);
    parent.add(coreSeg);

    const outerSeg = new THREE.Mesh(this.cylinderGeo, outerMat);
    outerSeg.position.copy(coreSeg.position);
    outerSeg.scale.set(outerRadius, len, outerRadius);
    outerSeg.quaternion.copy(coreSeg.quaternion);
    parent.add(outerSeg);
  }

  // ===========================================================================
  // 6. WHIRLWIND / REVALI'S TEMPEST
  //    Silhouette: multi-tier tapered helical vortex ribbons + fluttering leaf/feather silhouettes (low center opacity!)
  //    Anticipation: ground updraft ring -> Sustain: swirling helices + lifting wind streaks -> Aftermath: dissipating breeze wisps
  //    Tiers: Lv 4+ second counter-rotating ribbon helix | Evo radiant turquoise-emerald gale arcs + glowing feather streaks
  // ===========================================================================

  /** Anticipation: crisp ground updraft ring & lifting wind streaks when a cyclone forms. */
  public spawnWhirlwindUpdraft(origin: THREE.Vector3, radius: number, tier: WeaponTier): void {
    const group = new THREE.Group();
    group.position.set(origin.x, origin.y + 0.14, origin.z);

    const ringMat = this.createShockwaveMaterial(
      tier === 3 ? 0x26f0d2 : 0x48e08e,
      tier === 3 ? 0xc2fff4 : 0xb4ffda,
      1.75,
      2.2,
      0.16,
    );
    const ring = new THREE.Mesh(this.groundQuadGeo, ringMat);
    ring.scale.set(radius * 1.12, 1, radius * 1.12);
    group.add(ring);

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: 0.28,
      update: (t) => {
        ringMat.uniforms.uProgress.value = t;
        ringMat.uniforms.uOpacity.value = (1 - t) * 0.85;
      },
      dispose: () => ringMat.dispose(),
    });
  }

  /** Multi-tier tapered helical vortex ribbons + fluttering Korok leaves / glowing Rito feathers. */
  public createWhirlwindMesh(
    radius: number,
    evolved: boolean,
    tier: WeaponTier = evolved ? 3 : 1,
  ): WhirlwindVisual {
    const group = new THREE.Group();
    const height = tier === 3 ? 4.5 : tier === 2 ? 3.5 : 2.9;

    const baseHex = tier === 3 ? 0x20d8c8 : tier === 2 ? 0x32d692 : 0x38c978;
    const crestHex = tier === 3 ? 0x9cffef : tier === 2 ? 0x8effca : 0x9ef5b8;
    const outerMat = this.createVortexRibbonMaterial(baseHex, crestHex, tier === 3 ? 1.95 : 1.55, tier === 3 ? 2.6 : 1.9);

    const helixOuter = new THREE.Mesh(this.helicalOuterGeo, outerMat);
    helixOuter.scale.set(radius * 0.92, height, radius * 0.92);
    group.add(helixOuter);

    // Tier 2 (Lv 4+) & Tier 3 (Evolved): Second counter-rotating ribbon helix!
    let innerMat: THREE.ShaderMaterial | null = null;
    let helixInner: THREE.Mesh | null = null;
    if (tier >= 2) {
      innerMat = this.createVortexRibbonMaterial(
        tier === 3 ? 0x36f2e2 : 0x52e8b4,
        tier === 3 ? 0xe0fffc : 0xc2ffe6,
        tier === 3 ? 2.10 : 1.65,
        tier === 3 ? -3.1 : -2.3,
      );
      helixInner = new THREE.Mesh(this.helicalInnerGeo, innerMat);
      helixInner.scale.set(radius * 0.86, height * 0.96, radius * 0.86);
      group.add(helixInner);
    }

    // Crisp ground updraft wind ring (thin open ring so ground & enemies inside stay clear)
    const baseRing = new THREE.Mesh(
      this.thinRingGeo,
      tier === 3 ? this.mats.cyanGlow : this.mats.emeraldGlow,
    );
    baseRing.position.y = 0.14;
    baseRing.scale.set(radius * 0.94, 1, radius * 0.94);
    group.add(baseRing);

    // Orbiting fluttering Korok leaf silhouettes (and glowing Rito feathers on Tier 3 Evolved!)
    const leafOrbit = new THREE.Group();
    const leafCount = tier === 3 ? 14 : tier === 2 ? 12 : 9;
    for (let i = 0; i < leafCount; i++) {
      const f = i / leafCount;
      const a = f * Math.PI * 4.2;
      const y = 0.35 + f * (height - 0.35);
      const r = radius * (0.38 + f * 0.64);
      const useFeather = tier === 3 && i % 2 === 0;
      const geo = useFeather ? this.ritoFeatherGeo : this.korokLeafGeo;
      const mat = useFeather
        ? i % 4 === 0
          ? this.mats.featherWhite
          : this.mats.featherTurquoise
        : i % 2 === 0
          ? this.mats.leafGreen
          : this.mats.leafMint;
      const leaf = new THREE.Mesh(geo, mat);
      leaf.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
      leaf.rotation.set(0.5 + f * 1.1, -a, 0.35);
      leaf.scale.setScalar(tier === 3 ? 0.48 : tier === 2 ? 0.38 : 0.32);
      leafOrbit.add(leaf);
    }
    group.add(leafOrbit);

    return {
      group,
      helixOuter,
      helixInner,
      leafOrbit,
      update: (dt: number, elapsed: number, lifeScale: number) => {
        helixOuter.rotation.y += dt * (tier === 3 ? 9.5 : 7.0);
        outerMat.uniforms.uTime.value = elapsed;
        outerMat.uniforms.uOpacity.value = 0.84 * lifeScale;
        if (helixInner && innerMat) {
          helixInner.rotation.y -= dt * (tier === 3 ? 12.2 : 9.2);
          innerMat.uniforms.uTime.value = elapsed;
          innerMat.uniforms.uOpacity.value = 0.78 * lifeScale;
        }
        leafOrbit.rotation.y += dt * (tier === 3 ? 8.8 : 6.8);
        baseRing.rotation.z += dt * 4.5;
      },
      dispose: () => {
        outerMat.dispose();
        innerMat?.dispose();
      },
    };
  }

  /** Aftermath: dissipating breeze wisps & drifting fluttering leaves when cyclone fades. */
  public spawnWhirlwindAftermath(center: THREE.Vector3, radius: number, tier: WeaponTier): void {
    if (this.effects.length > 68) return;
    const group = new THREE.Group();
    group.position.copy(center);

    const puffMat = new THREE.SpriteMaterial({
      map: this.smokePuffTex,
      color: new THREE.Color(tier === 3 ? 0x8efcf0 : 0x9cf0be),
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });

    const wisps: Array<{ sprite: THREE.Sprite; vx: number; vy: number; vz: number }> = [];
    const leaves: Array<{ mesh: THREE.Mesh; vx: number; vy: number; vz: number; spin: number }> = [];

    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + rngRange(-0.3, 0.3);
      const sp = new THREE.Sprite(puffMat);
      sp.position.set(Math.cos(a) * radius * 0.4, rngRange(0.4, 1.4), Math.sin(a) * radius * 0.4);
      const sc = radius * 0.45;
      sp.scale.set(sc, sc, 1);
      group.add(sp);
      wisps.push({
        sprite: sp,
        vx: Math.cos(a) * radius * 0.85,
        vy: rngRange(0.8, 1.6),
        vz: Math.sin(a) * radius * 0.85,
      });
    }

    const leafCount = tier === 3 ? 6 : 4;
    for (let i = 0; i < leafCount; i++) {
      const a = (i / leafCount) * Math.PI * 2 + rngRange(-0.4, 0.4);
      const useFeather = tier === 3 && i % 2 === 0;
      const m = new THREE.Mesh(
        useFeather ? this.ritoFeatherGeo : this.korokLeafGeo,
        useFeather ? this.mats.featherTurquoise : this.mats.leafMint,
      );
      m.position.set(Math.cos(a) * radius * 0.5, rngRange(0.5, 2.0), Math.sin(a) * radius * 0.5);
      m.scale.setScalar(tier === 3 ? 0.42 : 0.32);
      group.add(m);
      leaves.push({
        mesh: m,
        vx: Math.cos(a) * radius * 1.15,
        vy: rngRange(0.4, 1.3),
        vz: Math.sin(a) * radius * 1.15,
        spin: rngRange(-6, 6),
      });
    }

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: 0.48,
      update: (t, dt) => {
        puffMat.opacity = (1 - t) * 0.36;
        for (let i = 0; i < wisps.length; i++) {
          const w = wisps[i];
          w.sprite.position.x += w.vx * dt;
          w.sprite.position.y += w.vy * dt;
          w.sprite.position.z += w.vz * dt;
          const sc = radius * (0.45 + t * 0.55);
          w.sprite.scale.set(sc, sc, 1);
        }
        for (let i = 0; i < leaves.length; i++) {
          const l = leaves[i];
          l.mesh.position.x += l.vx * dt;
          l.mesh.position.y += l.vy * dt;
          l.mesh.position.z += l.vz * dt;
          l.vy -= 1.8 * dt;
          l.mesh.rotation.y += l.spin * dt;
          l.mesh.rotation.x += l.spin * 0.6 * dt;
          l.mesh.scale.setScalar(Math.max(0.02, (tier === 3 ? 0.42 : 0.32) * (1 - t)));
        }
      },
      dispose: () => puffMat.dispose(),
    });
  }

  // ===========================================================================
  // UNIVERSAL IMPACT SPARKS & DASH BURST
  // ===========================================================================

  /** Spawns a crisp BotW star-glint + angular shard hit-spark burst (ref-009 inspired). */
  public spawnHitSpark(pos: THREE.Vector3, colorHex: number, isCrit: boolean): void {
    if (this.effects.length > 58) return;

    const group = new THREE.Group();
    group.position.copy(pos);

    const flashHex = isCrit ? 0xffe44d : colorHex;
    const { sprite: star, mat: starMat } = this.createStarSprite(
      flashHex,
      isCrit ? 2.45 : 1.75,
      isCrit ? 1.15 : 0.68,
      0.96,
    );
    starMat.rotation = rngRange(0, Math.PI * 0.5);
    group.add(star);

    const shardMat = new THREE.MeshBasicMaterial({
      color: createHdrColor(flashHex, isCrit ? 2.1 : 1.55),
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      toneMapped: false,
    });

    const shards: Array<{ mesh: THREE.Mesh; vx: number; vy: number; vz: number }> = [];
    const count = isCrit ? 5 : 3;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rngRange(0, 0.75);
      const m = new THREE.Mesh(this.octaGeo, shardMat);
      const s = isCrit ? 0.13 : 0.085;
      m.scale.set(s * 0.75, s * 1.9, s * 0.75);
      group.add(m);
      shards.push({
        mesh: m,
        vx: Math.cos(a) * (isCrit ? 5.2 : 3.9),
        vy: rngRange(1.8, 3.9),
        vz: Math.sin(a) * (isCrit ? 5.2 : 3.9),
      });
    }

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: isCrit ? 0.22 : 0.17,
      update: (t, dt) => {
        const inv = 1 - t;
        starMat.opacity = Math.max(0, 1 - t * 1.45);
        const starS = (isCrit ? 1.25 : 0.76) * (0.65 + t * 0.8);
        star.scale.set(starS, starS, 1);

        shardMat.opacity = inv * 0.92;
        for (let i = 0; i < shards.length; i++) {
          const sh = shards[i];
          sh.mesh.position.x += sh.vx * dt;
          sh.mesh.position.y += sh.vy * dt;
          sh.mesh.position.z += sh.vz * dt;
          sh.vy -= 9.5 * dt;
          sh.mesh.scale.multiplyScalar(0.91);
        }
      },
      dispose: () => {
        starMat.dispose();
        shardMat.dispose();
      },
    });
  }

  /** Spawns a crisp emerald-cyan HDR wind burst ring when hero dashes. */
  public spawnDashBurst(center: THREE.Vector3, radius: number): void {
    const shockMat = this.createShockwaveMaterial(0x3ce8c0, 0xb8fff0, 1.75, 2.25, 0.14);
    const ring = new THREE.Mesh(this.groundQuadGeo, shockMat);
    ring.position.set(center.x, center.y + 0.16, center.z);
    ring.scale.set(radius * 1.08, 1, radius * 1.08);
    this.scene.add(ring);

    this.addEffect({
      object: ring,
      age: 0,
      maxAge: 0.28,
      update: (t) => {
        const ease = 1 - (1 - t) * (1 - t);
        shockMat.uniforms.uProgress.value = ease;
        shockMat.uniforms.uOpacity.value = (1 - t) * 0.85;
      },
      dispose: () => shockMat.dispose(),
    });
  }

  // ===========================================================================
  // LIFECYCLE
  // ===========================================================================

  private addEffect(fx: TransientEffect): void {
    this.effects.push(fx);
  }

  public update(dt: number): void {
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const fx = this.effects[i];
      fx.age += dt;
      const t = fx.age / fx.maxAge;
      if (t >= 1) {
        this.scene.remove(fx.object);
        fx.dispose();
        this.effects.splice(i, 1);
      } else {
        fx.update(t, dt);
      }
    }
  }

  public clearAll(): void {
    for (const fx of this.effects) {
      this.scene.remove(fx.object);
      fx.dispose();
    }
    this.effects.length = 0;
  }

  public dispose(): void {
    this.clearAll();
    this.smokePuffTex.dispose();
    this.starGlintTex.dispose();
    this.energyNoiseTex.dispose();
    this.sheikahRuneTex.dispose();

    this.slashArcGeo.dispose();
    this.spinRingGeo.dispose();
    this.waveBladeGeo.dispose();
    this.waveRimGeo.dispose();
    this.orbiterTrailGeo.dispose();
    this.boomerangWingGeo.dispose();
    this.boomerangTrimGeo.dispose();
    this.chakramGeo.dispose();
    this.bombCoreGeo.dispose();
    this.bombCageGeo.dispose();
    this.sheikahPrismGeo.dispose();
    this.guardianTurretGeo.dispose();
    this.helicalOuterGeo.dispose();
    this.helicalInnerGeo.dispose();
    this.korokLeafGeo.dispose();
    this.ritoFeatherGeo.dispose();
    this.groundQuadGeo.dispose();
    this.sphereGeo.dispose();
    this.ringGeo.dispose();
    this.thinRingGeo.dispose();
    this.octaGeo.dispose();
    this.boxGeo.dispose();
    this.cylinderGeo.dispose();

    Object.values(this.mats).forEach((m) => m.dispose());
  }
}

// ============================================================================
// DISTINCT 3D WEAPON GEOMETRY FACTORIES (Anti-Circle Topology Diversity)
// ============================================================================

/**
 * Builds a tapered flat horizontal crescent blade/ribbon geometry centered on +Z
 * with UVs: u = arc progress [0..1], v = 1 at outer cutting edge, 0 at inner edge.
 */
function createCrescentRibbonGeometry(
  outerR: number,
  innerRatio: number,
  arcRadians: number,
  segments: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const angle = (u - 0.5) * arcRadians;
    const taper = Math.sin(u * Math.PI);
    const localOuter = outerR * (0.9 + 0.1 * taper);
    const localInner = outerR * (1 - (1 - innerRatio) * Math.max(0.06, taper));

    const sinA = Math.sin(angle);
    const cosA = Math.cos(angle);

    positions.push(sinA * localOuter, 0.025 * taper, cosA * localOuter);
    uvs.push(u, 1.0);
    positions.push(sinA * localInner, -0.025 * taper, cosA * localInner);
    uvs.push(u, 0.0);

    if (i < segments) {
      const base = i * 2;
      indices.push(base, base + 1, base + 2);
      indices.push(base + 1, base + 3, base + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Sculpted curved 3D V-wing Sheikah Boomerang geometry with beveled airfoil spine
 * and swept tapered blade tips.
 */
function createBoomerangWingGeometry(
  span: number,
  chord: number,
  thickness: number,
): THREE.BufferGeometry {
  const segs = 18;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const u = i / segs; // 0..1 from left tip -> apex -> right tip
    const s = u * 2 - 1; // -1..+1
    const absS = Math.abs(s);
    const taper = Math.max(0.16, 1 - absS * absS * 0.82);

    // Curved V-wing centerline in XZ
    const cx = s * span * 0.96;
    const cz = (0.36 - absS * 0.62 - absS * absS * 0.16) * span;

    // Tangent approximate normal in XZ for chord width
    const dzds = (-0.62 - 0.32 * absS) * (s >= 0 ? 1 : -1);
    const tLen = Math.hypot(0.96, dzds) || 1;
    const nx = -dzds / tLen;
    const nz = 0.96 / tLen;

    const halfC = chord * 0.5 * taper;
    const hThick = thickness * 0.5 * taper;

    // 4-vertex diamond airfoil cross section: leading, top spine, trailing, bottom spine
    positions.push(cx + nx * halfC, 0, cz + nz * halfC); // 0: leading
    positions.push(cx, hThick, cz); // 1: top ridge
    positions.push(cx - nx * halfC, 0, cz - nz * halfC); // 2: trailing
    positions.push(cx, -hThick, cz); // 3: bottom ridge

    if (i < segs) {
      const a = i * 4;
      const b = (i + 1) * 4;
      for (let k = 0; k < 4; k++) {
        const kn = (k + 1) % 4;
        indices.push(a + k, b + k, a + kn);
        indices.push(a + kn, b + k, b + kn);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Sculpted notched 6-blade Gale Chakram ring geometry with angled wind-slicer teeth.
 */
function createChakramGeometry(outerR: number, innerR: number, teeth: number): THREE.BufferGeometry {
  const segsPerTooth = 4;
  const totalSegs = teeth * segsPerTooth;
  const positions: number[] = [];
  const indices: number[] = [];
  const thick = 0.065;

  for (let i = 0; i <= totalSegs; i++) {
    const u = i / totalSegs;
    const a = u * Math.PI * 2;
    const local = i % segsPerTooth;
    // Asymmetric swept notch tooth profile
    const toothBoost = local === 1 ? 0.34 : local === 2 ? 0.14 : 0.0;
    const rOut = outerR + toothBoost;
    const cosA = Math.cos(a);
    const sinA = Math.sin(a);

    positions.push(cosA * rOut, 0, sinA * rOut); // 0: sharp outer edge
    positions.push(cosA * innerR, thick, sinA * innerR); // 1: top inner rim
    positions.push(cosA * innerR, -thick, sinA * innerR); // 2: bottom inner rim

    if (i < totalSegs) {
      const p = i * 3;
      const q = (i + 1) * 3;
      // Top bevel face
      indices.push(p, q, p + 1, p + 1, q, q + 1);
      // Bottom bevel face
      indices.push(p, p + 2, q, p + 2, q + 2, q);
      // Inner rim wall
      indices.push(p + 1, q + 1, p + 2, p + 2, q + 1, q + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Faceted 3D orthogonal Sheikah rune-cage ribs wrapping the Remote Bomb core.
 */
function createFacetedBombCageGeometry(radius: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const halfThick = 0.038;

  // Build 3 orthogonal 8-sided beveled rune rings (XY, YZ, XZ)
  const axes: Array<[number, number, number]> = [
    [0, 1, 2],
    [1, 2, 0],
    [2, 0, 1],
  ];
  const sides = 8;

  for (let ax = 0; ax < 3; ax++) {
    const [c0, c1, c2] = axes[ax];
    const baseVert = positions.length / 3;
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const rIn = radius - halfThick;
      const rOut = radius + halfThick;

      const pts = [
        [ca * rOut, sa * rOut, 0],
        [ca * radius, sa * radius, halfThick],
        [ca * rIn, sa * rIn, 0],
        [ca * radius, sa * radius, -halfThick],
      ];
      for (let k = 0; k < 4; k++) {
        const v = [0, 0, 0];
        v[c0] = pts[k][0];
        v[c1] = pts[k][1];
        v[c2] = pts[k][2];
        positions.push(v[0], v[1], v[2]);
      }

      if (i < sides) {
        const p = baseVert + i * 4;
        const q = baseVert + (i + 1) * 4;
        for (let k = 0; k < 4; k++) {
          const kn = (k + 1) % 4;
          indices.push(p + k, q + k, p + kn);
          indices.push(p + kn, q + k, q + kn);
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Angular floating Sheikah kite-shield / faceted prism geometry for Spirit Orbiters.
 */
function createSheikahPrismGeometry(): THREE.BufferGeometry {
  // Elongated hexagonal kite-shield prism with sharp top/bottom spires and beveled front/back face
  const positions = new Float32Array([
    0, 0.95, 0,       // 0: top spire
    0, -0.95, 0,      // 1: bottom spire
    0.58, 0.24, 0,    // 2: right-upper wing
    0.46, -0.34, 0,   // 3: right-lower wing
    -0.46, -0.34, 0,  // 4: left-lower wing
    -0.58, 0.24, 0,   // 5: left-upper wing
    0, 0.08, 0.44,    // 6: front apex ridge
    0, 0.08, -0.44,   // 7: back apex ridge
  ]);
  const indices = [
    // Front facets
    6, 0, 2, 6, 2, 3, 6, 3, 1, 6, 1, 4, 6, 4, 5, 6, 5, 0,
    // Back facets
    7, 2, 0, 7, 3, 2, 7, 1, 3, 7, 4, 1, 7, 5, 4, 7, 0, 5,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Sculpted Ancient Guardian mini-turret prism geometry (Evolved Orbiter / Guardian Sentinels).
 */
function createGuardianTurretGeometry(): THREE.BufferGeometry {
  // Stepped 6-sided Guardian turret silhouette: wider lower skirt -> tapered neck -> flat crown cap
  const sides = 6;
  const rings: Array<[number, number]> = [
    [-0.42, 0.62], // base skirt
    [-0.12, 0.72], // armored flange
    [0.24, 0.56],  // eye housing
    [0.54, 0.40],  // upper crown
  ];
  const positions: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r < rings.length; r++) {
    const [y, rad] = rings[r];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2 + Math.PI / 6;
      positions.push(Math.cos(a) * rad, y, Math.sin(a) * rad);
    }
  }
  const topCenter = positions.length / 3;
  positions.push(0, 0.62, 0);
  const botCenter = positions.length / 3;
  positions.push(0, -0.48, 0);

  for (let r = 0; r < rings.length - 1; r++) {
    const a0 = r * sides;
    const b0 = (r + 1) * sides;
    for (let i = 0; i < sides; i++) {
      const inx = (i + 1) % sides;
      indices.push(a0 + i, b0 + i, a0 + inx);
      indices.push(a0 + inx, b0 + i, b0 + inx);
    }
  }
  const topRing = (rings.length - 1) * sides;
  for (let i = 0; i < sides; i++) {
    const inx = (i + 1) % sides;
    indices.push(topCenter, topRing + inx, topRing + i);
    indices.push(botCenter, i, inx);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Tapered 3D helical vortex ribbon spiraling upward around Y axis for Whirlwind / Revali's Tempest.
 * Hollow interior guarantees hero and enemies remain clearly readable!
 */
function createHelicalVortexRibbonGeometry(
  turns: number,
  height: number,
  bottomR: number,
  topR: number,
  ribbonWidth: number,
  segments: number,
  phaseOffset: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const u = i / segments; // 0 bottom -> 1 top
    const angle = u * turns * Math.PI * 2 + phaseOffset;
    const r = bottomR + (topR - bottomR) * Math.pow(u, 0.85);
    const y = 0.08 + u * (height - 0.08);
    const taper = Math.sin(u * Math.PI);
    const halfH = ribbonWidth * 0.5 * (0.28 + 0.72 * taper);

    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const flare = 0.14 * halfH;

    positions.push(cosA * (r + flare), y + halfH, sinA * (r + flare));
    uvs.push(u, 1.0);
    positions.push(cosA * (r - flare), y - halfH, sinA * (r - flare));
    uvs.push(u, 0.0);

    if (i < segments) {
      const b = i * 2;
      indices.push(b, b + 1, b + 2);
      indices.push(b + 1, b + 3, b + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Stylized lobed 3-point Korok leaf geometry with gentle 3D cup curve. */
function createKorokLeafGeometry(): THREE.BufferGeometry {
  const positions = new Float32Array([
    0, 0.02, 0.0,       // 0: center hub
    0, 0.0, 0.78,       // 1: top lobe tip
    0.26, 0.06, 0.34,   // 2: right upper notch
    0.62, 0.08, 0.16,   // 3: right lobe tip
    0.28, 0.05, -0.24,  // 4: right base
    0, -0.02, -0.62,    // 5: stem tail
    -0.28, 0.05, -0.24, // 6: left base
    -0.62, 0.08, 0.16,  // 7: left lobe tip
    -0.26, 0.06, 0.34,  // 8: left upper notch
  ]);
  const indices = [
    0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5, 0, 5, 6, 0, 6, 7, 0, 7, 8, 0, 8, 1,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Sleek curved Rito wind-feather blade geometry (Evolved Revali's Tempest & Gale Chakram). */
function createRitoFeatherGeometry(): THREE.BufferGeometry {
  const positions = new Float32Array([
    0, 0.0, 0.92,       // 0: pointed feather tip
    0.24, 0.05, 0.28,   // 1: right mid vane
    0.16, 0.03, -0.42,  // 2: right lower vane
    0, -0.02, -0.78,    // 3: quill base
    -0.16, 0.03, -0.42, // 4: left lower vane
    -0.24, 0.05, 0.28,  // 5: left mid vane
    0, 0.06, 0.05,      // 6: central shaft ridge
  ]);
  const indices = [
    6, 0, 1, 6, 1, 2, 6, 2, 3, 6, 3, 4, 6, 4, 5, 6, 5, 0,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
