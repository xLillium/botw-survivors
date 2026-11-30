import * as THREE from 'three';
import { rngRange } from '../utils/rng';
import {
  ARCANE_RUNE_SDF_GLSL,
  BLACKBODY_FIRE_GLSL,
  createDepthSharedUniforms,
  DEPTH_FADE_GLSL,
  FLOWMAP_ADVECT_GLSL,
  GEODESIC_HEX_GLSL,
  getSharedVfxAtlas,
  SHEIKAH_SDF_GLSL,
  type DepthSharedUniforms,
} from '../vfx/VfxAtlas';
import type { VfxLightPool } from '../vfx/VfxLightPool';

export type WeaponTier = 1 | 2 | 3;

export interface WeaponVfxOptions {
  depthUniforms?: DepthSharedUniforms;
  lightPool?: VfxLightPool;
  onShockwave?: (
    worldPos: THREE.Vector3,
    strength?: number,
    duration?: number,
  ) => void;
  onHeatHaze?: (worldPos: THREE.Vector3, strength?: number, duration?: number) => void;
  onImpactFrame?: (
    worldPos: THREE.Vector3,
    mode: 0 | 1 | 2,
    tintHex: number,
    rimHex: number,
    strength?: number,
    duration?: number,
    dirAngle?: number,
  ) => void;
}

export function getWeaponTier(level: number, evolved: boolean): WeaponTier {
  if (evolved) return 3;
  if (level >= 4) return 2;
  return 1;
}

// ============================================================================
// SCRATCH MATH OBJECTS (Zero per-frame allocations)
// ============================================================================
const TMP_UP = new THREE.Vector3(0, 1, 0);
const TMP_DIR = new THREE.Vector3();
const TMP_NORM = new THREE.Vector3();
const TMP_POS = new THREE.Vector3();
const TMP_POS2 = new THREE.Vector3();
const TMP_SCALE = new THREE.Vector3();
const TMP_QUAT = new THREE.Quaternion();
const TMP_EULER = new THREE.Euler();
const TMP_MAT4 = new THREE.Matrix4();
const TMP_COLOR = new THREE.Color();

// Scratch lightning polyline points (max 10 points + 3 fork scratch vectors)
const SCRATCH_BOLT_PTS: THREE.Vector3[] = Array.from({ length: 12 }, () => new THREE.Vector3());
const SCRATCH_FORK_MID = new THREE.Vector3();
const SCRATCH_FORK_END = new THREE.Vector3();
const SCRATCH_ARC_P1 = new THREE.Vector3();
const SCRATCH_ARC_P2 = new THREE.Vector3();
const SCRATCH_ARC_BRANCH = new THREE.Vector3();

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

/** Zero-alloc HDR RGB writer into TMP_COLOR. */
function setHdrRgb(hex: number, boost: number): THREE.Color {
  const safeBoost = Number.isFinite(boost) ? Math.max(0, Math.min(3.2, boost)) : 1.0;
  TMP_COLOR.setHex(hex).multiplyScalar(safeBoost);
  TMP_COLOR.r = Number.isFinite(TMP_COLOR.r) ? Math.max(0, Math.min(3.5, TMP_COLOR.r)) : 0;
  TMP_COLOR.g = Number.isFinite(TMP_COLOR.g) ? Math.max(0, Math.min(3.5, TMP_COLOR.g)) : 0;
  TMP_COLOR.b = Number.isFinite(TMP_COLOR.b) ? Math.max(0, Math.min(3.5, TMP_COLOR.b)) : 0;
  return TMP_COLOR;
}

// ============================================================================
// NaN-SAFE INSTANCED GLSL SHADERS (Linear HDR <= 3.5 for pmndrs selective Bloom)
// ============================================================================

// Cel-shaded Fresnel-rimmed projectile shader (Guardian Sentinels, Boomerangs, Chakrams, Blade Waves)
const INSTANCED_VERT_COLOR_VERT = /* glsl */ `
  attribute vec4 aVertColor;
  varying vec4 vColor;
  varying vec3 vWorldNormal;
  varying vec3 vViewPos;
  void main() {
    vColor = aVertColor;
    vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal + vec3(0.0, 1e-4, 0.0));
    vec4 mvPos = viewMatrix * wp;
    vViewPos = -mvPos.xyz;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const INSTANCED_VERT_COLOR_FRAG = /* glsl */ `
  varying vec4 vColor;
  varying vec3 vWorldNormal;
  varying vec3 vViewPos;
  void main() {
    float a = clamp(vColor.a, 0.0, 1.0);
    if (a < 0.01) discard;
    vec3 N = normalize(vWorldNormal + vec3(0.0, 1e-4, 0.0));
    vec3 V = normalize(vViewPos + vec3(1e-5));
    vec3 L = normalize(vec3(0.46, 0.80, 0.38));
    float ndl = dot(N, L);
    float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
    float fresnel = pow(1.0 - ndotv, 2.4);

    float maxC = max(vColor.r, max(vColor.g, vColor.b));
    vec3 col;
    if (maxC > 1.05) {
      // Glowing HDR energy trim/blade: sleek directional sheen + Fresnel edge sparkle
      float rimSpark = 0.88 + 0.24 * smoothstep(-0.1, 0.45, ndl) + fresnel * 0.42;
      col = vColor.rgb * rimSpark;
    } else {
      // Matte carved stone / forged weapon body: 2-step BotW cel shading + crisp Sheikah rim
      float cel = smoothstep(-0.10, 0.16, ndl);
      vec3 shadowTint = vColor.rgb * vec3(0.56, 0.64, 0.82);
      vec3 litTint = vColor.rgb * vec3(1.24, 1.20, 1.12);
      col = mix(shadowTint, litTint, cel);
      // Warm/cyan Fresnel contour so dark stone sentinels & weapons read cleanly at top-down zoom
      vec3 rimHue = vColor.r > vColor.b ? vec3(1.15, 0.72, 0.32) : vec3(0.28, 1.15, 1.45);
      col += rimHue * fresnel * 0.58;
      // Subtle top bevel highlight
      col += vec3(0.18, 0.24, 0.28) * pow(max(N.y, 0.0), 4.0);
    }
    gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(3.5)), a);
  }
`;

// Carved Sheikah-veined Remote Bomb / Ancient Core orb shader (pulsing cyan/amber geodesic seams)
const BOMB_ORB_VERT = /* glsl */ `
  attribute vec4 aVertColor;
  varying vec4 vColor;
  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vViewPos;
  void main() {
    vColor = aVertColor;
    vLocalPos = position;
    vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal + vec3(0.0, 1e-4, 0.0));
    vec4 mvPos = viewMatrix * wp;
    vViewPos = -mvPos.xyz;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const BOMB_ORB_FRAG = /* glsl */ `
  uniform float uTime;
  ${GEODESIC_HEX_GLSL}
  varying vec4 vColor;
  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vViewPos;

  void main() {
    float a = clamp(vColor.a, 0.0, 1.0);
    if (a < 0.01) discard;

    vec3 N = normalize(vWorldNormal + vec3(0.0, 1e-4, 0.0));
    vec3 V = normalize(vViewPos + vec3(1e-5));
    vec3 L = normalize(vec3(0.46, 0.80, 0.38));
    float ndl = dot(N, L);
    float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
    float fresnel = pow(1.0 - ndotv, 2.3);

    float maxC = max(vColor.r, max(vColor.g, vColor.b));
    if (maxC > 1.05) {
      // Glowing outer cage ribs & rune cap
      float pulse = 0.90 + 0.16 * sin(uTime * 11.0 + vLocalPos.y * 6.0);
      vec3 col = vColor.rgb * (pulse + fresnel * 0.35);
      gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(3.5)), a);
      return;
    }

    // Dark carved Sheikah stone shell with 2-step cel lighting + glowing geodesic vein seams
    float cel = smoothstep(-0.12, 0.18, ndl);
    vec3 baseCol = mix(vColor.rgb * vec3(0.60, 0.68, 0.85), vColor.rgb * vec3(1.30, 1.24, 1.18), cel);

    GeodesicHexInfo geo = evalGeodesicHex(normalize(vLocalPos + vec3(1e-5)));
    float veinLine = smoothstep(0.072, 0.016, geo.edgeDist);
    float veinNode = exp(-geo.nodeDist * 15.0);
    float pulse = 0.72 + 0.28 * sin(uTime * 10.5 + geo.cellHash * 6.28318);

    // T3 Ancient Core bomb uses molten amber-orange seams; T1/T2 Sheikah bomb uses bright cyan seams
    bool isMolten = vColor.r > vColor.b * 1.15;
    vec3 veinCol = isMolten ? vec3(2.45, 0.92, 0.18) : vec3(0.24, 1.85, 2.55);
    vec3 rimCol  = isMolten ? vec3(1.65, 0.62, 0.14) : vec3(0.20, 1.35, 1.95);

    vec3 col = baseCol + veinCol * (veinLine * 1.15 + veinNode * 1.35) * pulse + rimCol * fresnel * 0.75;
    gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(3.5)), a);
  }
`;

// Planck Blackbody cel-combustion fireball core shader (white core -> orange/cyan fire -> dark soot billows)
const FIREBALL_CORE_VERT = /* glsl */ `
  attribute vec4 aColorAlpha;
  attribute float aAge;
  varying vec4 vColorAlpha;
  varying float vAge;
  varying vec3 vLocalPos;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  void main() {
    vColorAlpha = aColorAlpha;
    vAge = aAge;
    vLocalPos = position;
    vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(normalMatrix * mat3(instanceMatrix) * normal + vec3(1e-5));
    gl_Position = projectionMatrix * mvPos;
  }
`;

const FIREBALL_CORE_FRAG = /* glsl */ `
  uniform float uTime;
  ${DEPTH_FADE_GLSL}
  ${BLACKBODY_FIRE_GLSL}
  varying vec4 vColorAlpha;
  varying float vAge;
  varying vec3 vLocalPos;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    float baseA = clamp(vColorAlpha.a, 0.0, 1.0);
    if (baseA < 0.01) discard;

    vec3 N = normalize(vNormalView + vec3(1e-5));
    vec3 V = normalize(vViewPos + vec3(1e-5));
    float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
    float fresnel = pow(1.0 - ndotv, 1.8);

    // Spherical-projected turbulent combustion coordinates (zero pole smear)
    vec3 lp = normalize(vLocalPos + vec3(1e-5));
    vec2 p1 = lp.xz * 2.6 + vec2(lp.y * 1.6, -uTime * 2.4 - vAge * 2.2);
    vec2 p2 = vec2(lp.x + lp.y, lp.z - lp.y) * 2.8 + vec2(uTime * 1.7, vAge * 1.8);
    float ridged = vfxRidgedFbm(p1);
    float billow = vfxBillowFbm(p2);

    // Temperature cools from blazing center outward & over explosion age
    float temp = clamp((1.38 - (1.0 - ndotv) * 0.78 - vAge * 0.88) + ridged * 0.56 - billow * 0.16, 0.0, 1.55);
    bool isFire = vColorAlpha.r >= vColorAlpha.b * 0.95;

    vec3 col;
    if (isFire) {
      // BotW ref-011 combustion: blinding white-gold core -> fiery orange -> cel dark charcoal soot lobes
      vec3 fireCol = vfxBlackbody(temp);
      float sootCel = smoothstep(0.32, 0.54, billow + ndotv * 0.25);
      vec3 sootCol = mix(vec3(0.045, 0.04, 0.055), vec3(0.14, 0.11, 0.13), sootCel);
      sootCol += vec3(0.95, 0.30, 0.05) * fresnel * (1.0 - vAge) * 0.65;
      float flameMask = smoothstep(0.14, 0.36, temp);
      col = mix(sootCol, fireCol, flameMask);
    } else {
      // Sheikah plasma combustion: blinding white-cyan core -> electric cyan -> dark indigo soot lobes
      vec3 cDeep = vec3(0.05, 0.22, 0.85);
      vec3 cMid  = vec3(0.18, 1.65, 2.55);
      vec3 cHot  = vec3(2.95, 3.40, 3.60);
      vec3 plasma = mix(cDeep, cMid, smoothstep(0.18, 0.62, temp));
      plasma = mix(plasma, cHot, smoothstep(0.68, 1.24, temp));
      float sootCel = smoothstep(0.32, 0.54, billow + ndotv * 0.25);
      vec3 sootCol = mix(vec3(0.04, 0.06, 0.11), vec3(0.11, 0.17, 0.26), sootCel);
      sootCol += vec3(0.18, 0.78, 1.15) * fresnel * (1.0 - vAge) * 0.60;
      float flameMask = smoothstep(0.16, 0.38, temp);
      col = mix(sootCol, plasma, flameMask);
    }

    float depthSoft = smoothstep(0.0, 0.55, getSceneDepthDiff());
    float edgeMask = smoothstep(0.02, 0.26, ndotv + billow * 0.22);
    float alpha = clamp(edgeMask * baseA * depthSoft, 0.0, 0.96);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(3.5)), alpha);
  }
`;

const INSTANCED_BILLBOARD_VERT = /* glsl */ `
  attribute vec3 aWorldPos;
  attribute vec3 aScaleRot;
  attribute vec4 aColorAlpha;
  varying vec2 vUv;
  varying vec4 vColorAlpha;
  void main() {
    vUv = uv;
    vColorAlpha = aColorAlpha;
    vec4 mvPos = viewMatrix * vec4(aWorldPos, 1.0);
    float c = cos(aScaleRot.z);
    float s = sin(aScaleRot.z);
    vec2 p = position.xy * aScaleRot.xy;
    mvPos.xy += vec2(p.x * c - p.y * s, p.x * s + p.y * c);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const INSTANCED_BILLBOARD_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uMaxHdr;
  varying vec2 vUv;
  varying vec4 vColorAlpha;
  void main() {
    vec4 tex = texture2D(uMap, vUv);
    float a = clamp(tex.a * vColorAlpha.a, 0.0, 1.0);
    if (a < 0.01) discard;
    vec3 col = clamp(tex.rgb * vColorAlpha.rgb, vec3(0.0), vec3(uMaxHdr));
    gl_FragColor = vec4(col, a);
  }
`;

// Stylized BotW cel-combustion soot & smoke billow puffs (crisp cauliflower lobes, no muddy brown haze)
const INSTANCED_SMOKE_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  ${DEPTH_FADE_GLSL}
  ${BLACKBODY_FIRE_GLSL}
  varying vec2 vUv;
  varying vec4 vColorAlpha;
  void main() {
    vec4 tex = texture2D(uMap, vUv);
    float billow = vfxBillowFbm(vUv * 4.2 + vec2(tex.g * 1.4, tex.b * 1.4));
    float shape = tex.a + (billow - 0.35) * 0.24;
    float alphaBase = smoothstep(0.18, 0.44, shape) * vColorAlpha.a;
    float depthSoft = smoothstep(0.0, 0.72, getSceneDepthDiff());
    float a = clamp(alphaBase * depthSoft, 0.0, 0.90);
    if (a < 0.01) discard;

    // 2-step BotW cel puff lighting + crisp dark soot contour rim + hot core bounce
    float litStep = smoothstep(0.38, 0.56, tex.r * 0.75 + billow * 0.38);
    float inkRim = 1.0 - smoothstep(0.18, 0.30, shape);
    vec3 shadowCol = vColorAlpha.rgb * vec3(0.46, 0.48, 0.60);
    vec3 litCol = vColorAlpha.rgb * vec3(1.12, 1.08, 1.02);
    vec3 celCol = mix(shadowCol, litCol, litStep);

    // Hot orange/cyan combustion puffs get incandescent inner core glow
    float heat = clamp((vColorAlpha.r + vColorAlpha.g + vColorAlpha.b) - 1.15, 0.0, 1.0);
    float coreMask = smoothstep(0.42, 0.85, shape) * heat;
    celCol += vColorAlpha.rgb * coreMask * 0.85;

    vec3 col = mix(celCol, vec3(0.035, 0.04, 0.08), inkRim * 0.68);
    gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(2.4)), a);
  }
`;

// Exact Icosahedral Geodesic Hex Shield / Aura Dome (polar-free 5-fold Coxeter GP(2,0), clear center)
const ETERNAL_DOME_VERT = /* glsl */ `
  attribute vec4 aColorAlpha;
  attribute float aAge;
  varying vec2 vUv;
  varying vec4 vColorAlpha;
  varying float vAge;
  varying vec3 vLocalPos;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  void main() {
    vUv = uv;
    vColorAlpha = aColorAlpha;
    vAge = aAge;
    vLocalPos = position;
    vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(normalMatrix * mat3(instanceMatrix) * normal + vec3(1e-5));
    gl_Position = projectionMatrix * mvPos;
  }
`;

const ETERNAL_DOME_FRAG = /* glsl */ `
  uniform float uTime;
  ${DEPTH_FADE_GLSL}
  ${GEODESIC_HEX_GLSL}
  varying vec2 vUv;
  varying vec4 vColorAlpha;
  varying float vAge;
  varying vec3 vLocalPos;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vec3 V = normalize(vViewPos + vec3(1e-5));
    vec3 N = normalize(vNormalView + vec3(1e-5));
    float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
    float fresnel = pow(1.0 - ndotv, 2.6);
    float rimTight = pow(1.0 - ndotv, 4.8);

    // Polar-free 5-fold Coxeter GP(2,0) geodesic hex lattice (crisp from top-down camera!)
    GeodesicHexInfo geo = evalGeodesicHex(normalize(vLocalPos + vec3(1e-5)));
    float lineSharp = smoothstep(0.048, 0.012, geo.edgeDist);
    float lineHalo = exp(-geo.edgeDist * 16.0);
    float nodeCore = exp(-geo.nodeDist * 22.0);

    // Per-cell quantized shockwave ripple sweeping upward across the shield
    float waveFront = -0.85 + fract(uTime * 0.95 + vAge * 1.15) * 2.0;
    float cellShock = smoothstep(0.28, 0.0, abs(geo.cellCenter.y - waveFront));

    float depthDiff = getSceneDepthDiff();
    float groundSeam = 1.0 - smoothstep(0.0, 0.78, depthDiff);

    // Keep center face subtly transparent so actors inside stay crystal clear
    vec3 baseCol = vColorAlpha.rgb * (0.06 + 0.14 * geo.cellHash);
    vec3 coreWhite = vColorAlpha.rgb * 1.25 + vec3(0.45, 0.58, 0.68);
    vec3 col = baseCol * (0.35 + fresnel * 1.2)
             + coreWhite * (lineSharp * (1.05 + 0.65 * cellShock) + nodeCore * 1.45)
             + vColorAlpha.rgb * (lineHalo * 0.34 + cellShock * 0.24 + rimTight * 1.35 + groundSeam * 0.90);
    col = clamp(col, vec3(0.0), vec3(3.2));

    float alpha = (0.04 + fresnel * 0.42 + lineSharp * 0.48 + nodeCore * 0.30 + groundSeam * 0.34)
                * clamp(vColorAlpha.a, 0.0, 1.0);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.84));
  }
`;

// Crisp fwidth-AA Sheikah hexagonal ward-shield faceplate for Spirit Orbiters
const ORBITER_SDF_VERT = /* glsl */ `
  attribute vec4 aColorAlpha;
  varying vec2 vUv;
  varying vec4 vColorAlpha;
  void main() {
    vUv = uv;
    vColorAlpha = aColorAlpha;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

const ORBITER_SDF_FRAG = /* glsl */ `
  uniform float uTime;
  ${SHEIKAH_SDF_GLSL}
  varying vec2 vUv;
  varying vec4 vColorAlpha;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    float dHex = sdPolygon(p, 0.78, 6.0);
    if (dHex > 0.06) discard;

    float fw = max(length(fwidth(p)) * 1.15, 0.006);
    float dInnerHex = sdPolygon(p, 0.52, 6.0);
    float outerRim = 1.0 - smoothstep(-fw, fw * 1.4, abs(dHex) - 0.022);
    float innerRim = 1.0 - smoothstep(-fw, fw * 1.4, abs(dInnerHex) - 0.014);
    float ring1 = 1.0 - smoothstep(-fw, fw * 1.4, abs(r - 0.33) - 0.012);
    float halo = exp(-abs(dHex) * 18.0) * 0.45 + exp(-abs(dInnerHex) * 20.0) * 0.32;
    float coreDot = smoothstep(0.14, 0.04, r);

    // Glowing 6-way hex corner nodes
    float ang = atan(p.y, p.x + 1e-5);
    float snapA = floor(0.5 + ang / 1.0471975) * 1.0471975;
    vec2 corner = vec2(cos(snapA), sin(snapA)) * 0.86;
    float cornerNode = exp(-length(p - corner) * 18.0);

    float pulse = 0.86 + 0.14 * sin(uTime * 5.2 + p.y * 4.0);
    float lineEnergy = clamp(outerRim * 1.1 + innerRim * 0.85 + ring1 * 0.8 + cornerNode * 1.2 + halo + coreDot * 0.9, 0.0, 1.8);
    vec3 fillCol = vec3(0.04, 0.14, 0.20) * 0.26;
    vec3 col = fillCol + vColorAlpha.rgb * (lineEnergy * pulse);
    float alpha = clamp((0.16 + lineEnergy * 0.58) * smoothstep(0.04, -0.02, dHex) * vColorAlpha.a, 0.0, 0.88);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(3.4)), alpha);
  }
`;

// High-voltage crackling plasma lightning arc shader (hot white core + jagged cyan-gold sheath)
const PLASMA_BOLT_VERT = /* glsl */ `
  attribute vec4 aColorAlpha;
  varying vec2 vUv;
  varying vec4 vColorAlpha;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  void main() {
    vUv = uv;
    vColorAlpha = aColorAlpha;
    vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(normalMatrix * mat3(instanceMatrix) * normal + vec3(1e-5));
    gl_Position = projectionMatrix * mvPos;
  }
`;

const PLASMA_BOLT_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uMaxHdr;
  uniform float uIsGlow;
  varying vec2 vUv;
  varying vec4 vColorAlpha;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    float baseA = clamp(vColorAlpha.a, 0.0, 1.0);
    if (baseA < 0.01) discard;

    vec3 N = normalize(vNormalView + vec3(1e-5));
    vec3 V = normalize(vViewPos + vec3(1e-5));
    float axial = clamp(abs(dot(N, V)), 0.0, 1.0);

    // High-voltage crackling energy pulses racing down the lightning channel
    float wave1 = sin(vUv.y * 24.0 - uTime * 36.0 + vUv.x * 6.28318);
    float wave2 = sin(vUv.y * 52.0 + uTime * 48.0 - vUv.x * 12.56636);
    float crackle = 0.72 + 0.28 * (wave1 * 0.6 + wave2 * 0.4);
    float arcVein = smoothstep(0.55, 0.96, abs(sin(vUv.y * 16.0 - uTime * 28.0 + wave1 * 0.85)));

    float coreMask = pow(axial, mix(1.35, 2.4, uIsGlow));
    float sheathMask = pow(axial, mix(0.65, 1.25, uIsGlow));

    vec3 hotCore = mix(vec3(3.10, 3.00, 2.75), vec3(1.55, 1.50, 1.40), uIsGlow);
    vec3 col = mix(vColorAlpha.rgb * (0.92 + 0.32 * crackle), hotCore, coreMask * mix(0.72, 0.34, uIsGlow));
    col += hotCore * arcVein * coreMask * mix(0.50, 0.22, uIsGlow);

    float alpha = clamp(sheathMask * crackle * baseA, 0.0, mix(1.0, 0.72, uIsGlow));
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(uMaxHdr)), alpha);
  }
`;

// Cel-shaded Fresnel-rimmed crystal shard & leaf/feather projectile shader
const CEL_COLOR_ALPHA_VERT = /* glsl */ `
  attribute vec4 aColorAlpha;
  varying vec4 vColorAlpha;
  varying vec3 vWorldNormal;
  varying vec3 vViewPos;
  void main() {
    vColorAlpha = aColorAlpha;
    vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal + vec3(0.0, 1e-4, 0.0));
    vec4 mvPos = viewMatrix * wp;
    vViewPos = -mvPos.xyz;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const CEL_COLOR_ALPHA_FRAG = /* glsl */ `
  uniform float uMaxHdr;
  varying vec4 vColorAlpha;
  varying vec3 vWorldNormal;
  varying vec3 vViewPos;
  void main() {
    float a = clamp(vColorAlpha.a, 0.0, 1.0);
    if (a < 0.01) discard;
    vec3 N = normalize(vWorldNormal + vec3(0.0, 1e-4, 0.0));
    vec3 V = normalize(vViewPos + vec3(1e-5));
    vec3 L = normalize(vec3(0.46, 0.80, 0.38));
    float ndl = dot(N, L);
    float fresnel = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.4);
    float cel = mix(0.68, 1.20, smoothstep(-0.12, 0.22, ndl));
    vec3 col = vColorAlpha.rgb * (cel + fresnel * 0.48);
    gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(uMaxHdr)), a);
  }
`;

// Softly feathered glowing thin ring shader (eliminates harsh solid geometric hoops)
const THIN_RING_VERT = /* glsl */ `
  attribute vec4 aColorAlpha;
  varying vec4 vColorAlpha;
  varying vec3 vLocalPos;
  void main() {
    vColorAlpha = aColorAlpha;
    vLocalPos = position;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

const THIN_RING_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uMaxHdr;
  varying vec4 vColorAlpha;
  varying vec3 vLocalPos;
  void main() {
    float baseA = clamp(vColorAlpha.a, 0.0, 1.0);
    if (baseA < 0.01) discard;
    float r = length(vLocalPos.xz);
    float radial = sin(clamp((r - 0.90) / 0.10, 0.0, 1.0) * 3.14159265);
    float ang = atan(vLocalPos.z, vLocalPos.x + 1e-5);
    float shimmer = 0.74 + 0.26 * sin(ang * 6.0 - uTime * 5.0);
    float a = clamp(radial * radial * shimmer * baseA, 0.0, 1.0);
    if (a < 0.01) discard;
    vec3 col = vColorAlpha.rgb * (0.85 + 0.35 * radial);
    gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(uMaxHdr)), a);
  }
`;

// Infinite-resolution fwidth-AA procedural SDF Sheikah rune ground decals
const SDF_RUNE_DECAL_VERT = /* glsl */ `
  attribute vec4 aColorAlpha;
  varying vec2 vUv;
  varying vec4 vColorAlpha;
  void main() {
    vUv = uv;
    vColorAlpha = aColorAlpha;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

const SDF_RUNE_DECAL_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uMaxHdr;
  ${ARCANE_RUNE_SDF_GLSL}
  varying vec2 vUv;
  varying vec4 vColorAlpha;

  void main() {
    float baseA = clamp(vColorAlpha.a, 0.0, 1.0);
    if (baseA < 0.01) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 0.99) discard;

    vec2 sigil = vfxEvalSheikahSigil(p, uTime);
    // Gentle inner center relief so Kael's blue tunic & silhouette stay #1 readable when rune decals stack!
    float centerRelief = mix(0.20, 1.0, smoothstep(0.14, 0.44, r));
    float energy = clamp((sigil.x * 1.05 + sigil.y * 0.48) * centerRelief, 0.0, 1.25);
    float alpha = clamp(energy * baseA, 0.0, 0.66);
    if (alpha < 0.01) discard;

    vec3 hotTint = vColorAlpha.rgb + vec3(0.28, 0.36, 0.42) * sigil.x;
    vec3 col = mix(vColorAlpha.rgb, hotTint, sigil.x) * (0.68 + 0.38 * sigil.x);
    gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(uMaxHdr)), alpha);
  }
`;

// Cooling Voronoi blackbody ember & radial crack scorch crater decal
const SCORCH_CRACK_VERT = /* glsl */ `
  attribute vec4 aColorAlpha;
  varying vec2 vUv;
  varying vec4 vColorAlpha;
  void main() {
    vUv = uv;
    vColorAlpha = aColorAlpha;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

const SCORCH_CRACK_FRAG = /* glsl */ `
  ${BLACKBODY_FIRE_GLSL}
  ${ARCANE_RUNE_SDF_GLSL}
  varying vec2 vUv;
  varying vec4 vColorAlpha;

  void main() {
    float lifeA = clamp(vColorAlpha.a, 0.0, 1.0);
    if (lifeA < 0.01) discard;

    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 0.99) discard;

    float edgeNoise = vfxBbNoise2(p * 4.5);
    float charDisc = smoothstep(0.95, 0.34, r + (edgeNoise - 0.5) * 0.24);
    if (charDisc < 0.01) discard;

    vec2 vor = vfxVoronoiCrack(p * 4.8);
    float vorCrack = smoothstep(0.11, 0.015, vor.x) * smoothstep(0.88, 0.22, r);
    vec2 radCracks = vfxEvalRadialCracks(p, 0.65);

    // Cooling thermal temperature driven by remaining decal opacity
    float heat = clamp((vorCrack * 0.85 + radCracks.x * 0.95 + radCracks.y * 0.30) * (lifeA * 2.1), 0.0, 1.45);
    bool isFireCrater = vColorAlpha.r >= vColorAlpha.b;
    vec3 emberCol = isFireCrater
      ? vfxBlackbody(heat)
      : mix(vec3(0.10, 0.65, 1.15), vec3(1.65, 2.45, 2.85), smoothstep(0.35, 1.15, heat)) * smoothstep(0.12, 0.45, heat);

    vec3 charCol = vec3(0.022, 0.020, 0.028);
    vec3 col = charCol + emberCol * (0.85 + 0.35 * vor.y);
    float alpha = clamp(charDisc * (0.48 + (vorCrack + radCracks.x) * 0.36) * min(1.0, lifeA * 2.2), 0.0, 0.88);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(3.2)), alpha);
  }
`;

const INSTANCED_SLASH_ARC_VERT = /* glsl */ `
  attribute vec3 aFillColor;
  attribute vec3 aEdgeColor;
  attribute vec3 aCoreColor;
  attribute vec2 aParams;
  varying vec2 vUv;
  varying vec3 vFillColor;
  varying vec3 vEdgeColor;
  varying vec3 vCoreColor;
  varying vec2 vParams;
  void main() {
    vUv = uv;
    vFillColor = aFillColor;
    vEdgeColor = aEdgeColor;
    vCoreColor = aCoreColor;
    vParams = aParams;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

const INSTANCED_SLASH_ARC_FRAG = /* glsl */ `
  uniform sampler2D uNoiseTex;
  uniform sampler2D uFlowTex;
  ${FLOWMAP_ADVECT_GLSL}
  varying vec2 vUv;
  varying vec3 vFillColor;
  varying vec3 vEdgeColor;
  varying vec3 vCoreColor;
  varying vec2 vParams;

  void main() {
    float uProgress = vParams.x;
    float uOpacity = vParams.y;
    float tipFade = smoothstep(0.0, 0.15, vUv.x) * (1.0 - smoothstep(0.84, 1.0, vUv.x));
    vec2 streakUv = vec2(vUv.x * 1.9 - uProgress * 1.5, vUv.y * 1.35);
    vec4 n = sampleAdvectedNoise(uNoiseTex, uFlowTex, streakUv, vec2(vUv.x * 1.2, vUv.y), uProgress * 2.2, 0.09);

    float dissolveMask = smoothstep(uProgress * 0.62 - 0.16, uProgress * 0.62 + 0.34, vUv.x * 0.72 + n.g * 0.45);
    // Keep inner radius clean so Kael's blue tunic at center of spin attacks stays #1 readable
    float centerClear = smoothstep(0.08, 0.42, vUv.y);
    float inkBand = (1.0 - smoothstep(0.14, 0.28, vUv.y)) * smoothstep(0.02, 0.14, vUv.y);
    float innerWash = centerClear * (0.10 + 0.10 * n.g);
    float outerEdge = smoothstep(0.72, 0.93, vUv.y);
    float hotRim = smoothstep(0.87, 0.99, vUv.y);
    float streakHighlight = smoothstep(0.56, 0.90, n.b) * smoothstep(0.38, 0.88, vUv.y);

    // 3-value ink-capped cel ramp (deep indigo trailing border -> color fill -> blazing HDR core)
    vec3 col = mix(vFillColor, vEdgeColor, clamp(outerEdge + streakHighlight * 0.50, 0.0, 1.0));
    col = mix(col, vCoreColor, hotRim * 0.82);
    col += vCoreColor * (0.36 * hotRim * (0.65 + 0.35 * n.b));
    col = mix(col, vec3(0.04, 0.06, 0.14), inkBand * 0.62 * (1.0 - outerEdge));
    col = clamp(col, vec3(0.0), vec3(3.4));

    float alpha = (innerWash + inkBand * 0.26 + outerEdge * 0.80 + streakHighlight * 0.24) * tipFade * mix(0.38, 1.0, dissolveMask) * clamp(uOpacity, 0.0, 1.0);
    alpha = clamp(alpha, 0.0, 0.92);
    if (alpha < 0.01) discard;

    gl_FragColor = vec4(col, alpha);
  }
`;

const INSTANCED_SHOCKWAVE_VERT = /* glsl */ `
  attribute vec3 aOuterColor;
  attribute vec3 aCoreColor;
  attribute vec3 aParams;
  varying vec2 vUv;
  varying vec3 vOuterColor;
  varying vec3 vCoreColor;
  varying vec3 vParams;
  void main() {
    vUv = uv;
    vOuterColor = aOuterColor;
    vCoreColor = aCoreColor;
    vParams = aParams;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

const INSTANCED_SHOCKWAVE_FRAG = /* glsl */ `
  uniform sampler2D uNoiseTex;
  varying vec2 vUv;
  varying vec3 vOuterColor;
  varying vec3 vCoreColor;
  varying vec3 vParams;

  void main() {
    float uProgress = vParams.x;
    float uOpacity = vParams.y;
    float uThickness = vParams.z;
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 0.99) discard;

    vec2 sp = p + vec2(1e-5, 0.0);
    float ang = atan(sp.y, sp.x) / 6.2831853 + 0.5;
    vec4 n = texture2D(uNoiseTex, vec2(ang * 3.0 + uProgress * 0.35, r * 1.8 - uProgress * 1.1));

    float waveR = clamp(0.14 + uProgress * 0.80, 0.10, 0.94);
    float thick = max(0.03, uThickness * (1.0 - uProgress * 0.42));
    float d = r - waveR;

    float leadBand = exp(-((d / max(0.015, thick * 0.42)) * (d / max(0.015, thick * 0.42))));
    float wakeMask = smoothstep(waveR - thick * 2.3, waveR, r) * (1.0 - smoothstep(waveR, waveR + thick * 0.65, r));
    float wakeNoise = smoothstep(0.28, 0.85, n.r * 0.55 + n.b * 0.45);

    float intensity = clamp(leadBand * 0.95 + wakeMask * wakeNoise * 0.65, 0.0, 1.3);
    float edgeFade = 1.0 - smoothstep(0.86, 0.99, r);

    vec3 col = mix(vOuterColor, vCoreColor, clamp(leadBand * 0.88 + n.b * 0.25, 0.0, 1.0));
    col = clamp(col, vec3(0.0), vec3(3.5));

    float alpha = clamp(intensity * edgeFade * clamp(uOpacity, 0.0, 1.0), 0.0, 0.95);
    if (alpha < 0.01) discard;

    gl_FragColor = vec4(col, alpha);
  }
`;

// Cel-banded jade/cyan wind vortex ribbons (adapted from glsl-studies/vfx_stylized/lib/09_jade_wind_tornado_ribbons.glsl)
const INSTANCED_VORTEX_VERT = /* glsl */ `
  attribute vec3 aBaseColor;
  attribute vec3 aCrestColor;
  attribute vec3 aParams;
  varying vec2 vUv;
  varying vec3 vBaseColor;
  varying vec3 vCrestColor;
  varying vec3 vParams;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  void main() {
    vUv = uv;
    vBaseColor = aBaseColor;
    vCrestColor = aCrestColor;
    vParams = aParams;
    vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(normalMatrix * mat3(instanceMatrix) * normal + vec3(1e-5));
    gl_Position = projectionMatrix * mvPos;
  }
`;

const INSTANCED_VORTEX_FRAG = /* glsl */ `
  uniform sampler2D uNoiseTex;
  uniform sampler2D uFlowTex;
  ${DEPTH_FADE_GLSL}
  ${FLOWMAP_ADVECT_GLSL}
  varying vec2 vUv;
  varying vec3 vBaseColor;
  varying vec3 vCrestColor;
  varying vec3 vParams;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    float uTime = vParams.x;
    float uSpeed = vParams.y;
    float uOpacity = vParams.z;
    float endFade = smoothstep(0.0, 0.14, vUv.x) * (1.0 - smoothstep(0.84, 1.0, vUv.x));
    float crossEdge = sin(clamp(vUv.y, 0.0, 1.0) * 3.14159265);
    float crossShape = pow(max(0.0001, crossEdge), 1.25);

    vec3 N = normalize(vNormalView + vec3(1e-5));
    vec3 V = normalize(vViewPos + vec3(1e-5));
    float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);

    vec2 uv1 = vec2(vUv.x * 2.6 - uTime * uSpeed, vUv.y * 1.15);
    vec4 n1 = sampleAdvectedNoise(uNoiseTex, uFlowTex, uv1, vec2(vUv.x * 1.4, vUv.y), uTime * 1.1, 0.09);

    // 3-band quantized stylized jade/cyan cel wind streaks + calligraphic ink outline
    float streakWave = sin(vUv.x * 26.0 - vUv.y * 6.5 - uTime * uSpeed * 4.5 + n1.g * 2.4);
    float speedStreak = smoothstep(0.54, 0.72, streakWave);
    float darkGroove = smoothstep(0.80, 0.92, -streakWave);

    float celTone = clamp(crossEdge * 0.65 + n1.g * 0.45, 0.0, 1.0);
    vec3 cDeep = vBaseColor * vec3(0.42, 0.56, 0.58);
    vec3 cMid  = vBaseColor * 1.05;
    vec3 cHigh = vCrestColor;
    vec3 celCol = mix(cDeep, cMid, smoothstep(0.28, 0.38, celTone));
    celCol = mix(celCol, cHigh, smoothstep(0.66, 0.76, celTone));
    celCol = mix(celCol, cHigh * 1.18, speedStreak * 0.62);
    celCol = mix(celCol, cDeep * 0.50, darkGroove * 0.45);

    float depthDiff = getSceneDepthDiff();
    float groundCollar = (1.0 - smoothstep(0.0, 0.55, depthDiff)) * 0.45;
    float depthSoft = smoothstep(0.0, 0.30, depthDiff);
    celCol += vCrestColor * groundCollar * 0.65;

    // Calligraphic Fresnel + ribbon edge ink border so wind pops over green meadow
    float fresnelInk = smoothstep(0.62, 0.80, 1.0 - ndv);
    float edgeInk = smoothstep(0.26, 0.08, crossEdge) * smoothstep(0.02, 0.10, crossEdge);
    float inkMask = max(fresnelInk * 0.75, edgeInk * 0.85);
    vec3 col = mix(celCol, vec3(0.03, 0.11, 0.13), inkMask * 0.82);
    col = clamp(col, vec3(0.0), vec3(3.3));

    float alpha = (0.20 + speedStreak * 0.46 + crossEdge * 0.28 + edgeInk * 0.22) * crossShape * endFade * mix(0.65, 1.0, depthSoft) * clamp(uOpacity, 0.0, 1.0);
    alpha = clamp(alpha, 0.0, 0.84);
    if (alpha < 0.01) discard;

    gl_FragColor = vec4(col, alpha);
  }
`;

const BATCHED_RIBBON_TRAIL_VERT = /* glsl */ `
  attribute vec3 aEdgeColor;
  attribute vec3 aCoreColor;
  attribute vec2 aParams;
  varying vec2 vUv;
  varying vec3 vEdgeColor;
  varying vec3 vCoreColor;
  varying vec2 vParams;
  void main() {
    vUv = uv;
    vEdgeColor = aEdgeColor;
    vCoreColor = aCoreColor;
    vParams = aParams;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// 3-band stylized jade/cyan/gold calligraphic cel boomerang/wind ribbon trails
const BATCHED_RIBBON_TRAIL_FRAG = /* glsl */ `
  uniform sampler2D uNoiseTex;
  varying vec2 vUv;
  varying vec3 vEdgeColor;
  varying vec3 vCoreColor;
  varying vec2 vParams;

  void main() {
    float uTime = vParams.x;
    float uOpacity = vParams.y;
    float alongFade = pow(max(0.0001, vUv.x), 1.35) * (1.0 - smoothstep(0.92, 1.0, vUv.x));
    float centerDist = abs(vUv.y * 2.0 - 1.0);
    vec4 n = texture2D(uNoiseTex, vec2(vUv.x * 2.6 - uTime * 3.0, vUv.y * 0.9));

    // Calligraphic tapered edge with slight wind-shred erosion
    float erodedDist = centerDist + (0.48 - n.g) * 0.22 * (1.0 - vUv.x * 0.5);
    float widthShape = 1.0 - smoothstep(0.74, 0.96, erodedDist);
    if (widthShape < 0.01) discard;

    // Crisp 3-band cel ramp: deep outer tint -> vibrant edge -> sharp white-hot core spine
    float bandMid = 1.0 - smoothstep(0.56, 0.66, erodedDist);
    float bandCore = 1.0 - smoothstep(0.18, 0.30, erodedDist);
    float inkBorder = smoothstep(0.68, 0.86, erodedDist) * widthShape;

    vec3 col = mix(vEdgeColor * 0.55, vEdgeColor, bandMid);
    col = mix(col, vCoreColor, clamp(bandCore + smoothstep(0.62, 0.90, n.b) * 0.35, 0.0, 1.0));
    col = mix(col, vec3(0.03, 0.09, 0.14), inkBorder * 0.68);
    col = clamp(col, vec3(0.0), vec3(3.2));

    float alpha = alongFade * (widthShape * 0.78 + bandCore * 0.25) * clamp(uOpacity, 0.0, 1.0);
    alpha = clamp(alpha, 0.0, 0.86);
    if (alpha < 0.01) discard;

    gl_FragColor = vec4(col, alpha);
  }
`;

// ============================================================================
// PROCEDURAL RUNE TEXTURE GENERATOR (Smoke/Star/Noise/Flowmap live in VfxAtlas)
// ============================================================================

/** Crisp BotW Sheikah concentric rune seal / strike reticle / scorch texture (256x256). */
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

    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.43, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.34, 0, Math.PI * 2);
    ctx.stroke();

    const glyphCount = 16;
    for (let i = 0; i < glyphCount; i++) {
      const a0 = (i / glyphCount) * Math.PI * 2 + 0.04;
      const a1 = ((i + 0.62) / glyphCount) * Math.PI * 2;
      ctx.lineWidth = i % 2 === 0 ? 5.5 : 3.2;
      ctx.beginPath();
      ctx.arc(cx, cy, size * 0.385, a0, a1);
      ctx.stroke();

      const am = (a0 + a1) * 0.5;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(am) * size * 0.34, cy + Math.sin(am) * size * 0.34);
      ctx.lineTo(cx + Math.cos(am) * size * 0.43, cy + Math.sin(am) * size * 0.43);
      ctx.stroke();
    }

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
// POOLED TRANSIENT PARTICLE & EFFECT STRUCTS (Fixed capacities, 0 runtime alloc)
// ============================================================================

const MAX_STARS = 256;
const MAX_SMOKES = 160;
const MAX_SHARDS = 192;
const MAX_BOLT_SEGS = 256;
const MAX_RUNE_DECALS = 40;
const MAX_CHAR_DECALS = 24;
const MAX_THIN_RINGS = 64;
const MAX_CORES = 20;
const MAX_SLASH_ARCS = 24;
const MAX_SPIN_RINGS = 12;
const MAX_ORBITER_TRAILS = 16;
const MAX_SHOCKWAVES = 28;
const MAX_SKYWARD_WAVES = 16;
const MAX_BOOMERANGS = 20;
const MAX_BOOMERANG_TRAIL_SEGS = 14;
const MAX_BOMBS = 16;
const MAX_ORBITERS = 16;
const MAX_WHIRLWINDS = 16;
const MAX_LEAVES = 256;
const MAX_FEATHERS = 192;

const CHAMPION_COLORS = [0x38e4ff, 0xff7838, 0x52f2a6, 0xffd740] as const;

interface StarParticle {
  active: boolean;
  age: number;
  maxAge: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  dragY: number;
  r: number;
  g: number;
  b: number;
  baseOpacity: number;
  scaleX0: number;
  scaleY0: number;
  scaleX1: number;
  scaleY1: number;
  rot: number;
  rotSpeed: number;
  // 0 = linear fade; 1 = pulse swell (sword anticipation); 2 = quick flare (1 - t*1.85); 3 = crackle hop; 4 = grow-fade
  mode: number;
  hopBaseX: number;
  hopPhase: number;
}

interface SmokeParticle {
  active: boolean;
  age: number;
  maxAge: number;
  delay: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  dragXZ: number;
  dragY: number;
  liftY: number;
  r: number;
  g: number;
  b: number;
  peakOpacity: number;
  startScale: number;
  endScale: number;
  rot: number;
  rotSpeed: number;
  fadeMode: number; // 0 = bomb puff (fadeIn*fadeOut), 1 = simple (1-t)
}

interface ShardParticle {
  active: boolean;
  age: number;
  maxAge: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  sx: number;
  sy: number;
  sz: number;
  rx: number;
  ry: number;
  rz: number;
  spinX: number;
  spinZ: number;
  r: number;
  g: number;
  b: number;
  baseOpacity: number;
  shrinkRate: number;
  minY: number;
}

interface BoltSegment {
  active: boolean;
  age: number;
  maxAge: number;
  isGlow: boolean; // false -> boltCoreMesh (Normal), true -> boltGlowMesh (Additive)
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  radius0: number;
  radius1: number;
  length: number;
  r: number;
  g: number;
  b: number;
  baseOpacity: number;
  fadeMult: number;
  flickerFreq: number;
  flickerThresh: number;
  flickerLow: number;
}

interface TransientSlash {
  active: boolean;
  isSpin: boolean;
  age: number;
  maxAge: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  startYaw: number;
  sweepDelta: number;
  rollZ: number;
  extraYawDelta: number;
  scaleMult: number;
  scaleStart: number;
  scaleGrow: number;
  progressMult: number;
  fillR: number;
  fillG: number;
  fillB: number;
  edgeR: number;
  edgeG: number;
  edgeB: number;
  coreR: number;
  coreG: number;
  coreB: number;
  baseOpacity: number;
}

interface TransientShockwave {
  active: boolean;
  age: number;
  maxAge: number;
  delay: number;
  x: number;
  y: number;
  z: number;
  scale: number;
  outerR: number;
  outerG: number;
  outerB: number;
  coreR: number;
  coreG: number;
  coreB: number;
  baseOpacity: number;
  thickness: number;
  easePow: number;
}

interface TransientRuneDecal {
  active: boolean;
  age: number;
  maxAge: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  rotSpeed: number;
  scale0: number;
  scale1: number;
  r: number;
  g: number;
  b: number;
  baseOpacity: number;
  mode: number; // 0 = scorch cool-down (pow(1-t,1.4)), 1 = lightning reticle flicker
}

interface TransientCharDecal {
  active: boolean;
  age: number;
  maxAge: number;
  x: number;
  y: number;
  z: number;
  scale: number;
  baseOpacity: number;
  isFire: boolean;
}

interface TransientThinRing {
  active: boolean;
  age: number;
  maxAge: number;
  x: number;
  y: number;
  z: number;
  scale0: number;
  scale1: number;
  r: number;
  g: number;
  b: number;
  baseOpacity: number;
  easeOut: boolean;
}

interface TransientCoreSphere {
  active: boolean;
  isPlasma: boolean;
  age: number;
  maxAge: number;
  x: number;
  y: number;
  z: number;
  r0: number;
  r1: number;
  ySquash: number;
  r: number;
  g: number;
  b: number;
  baseOpacity: number;
  fadeMult: number;
}

interface TransientLeaf {
  active: boolean;
  isFeather: boolean;
  age: number;
  maxAge: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  spin: number;
  baseScale: number;
  r: number;
  g: number;
  b: number;
}

// ============================================================================
// WEAPON VFX CONTROLLER (100% Pooled + InstancedMesh Batched)
// ============================================================================

export class WeaponVFX {
  private readonly scene: THREE.Scene;
  public readonly vfxRootGroup = new THREE.Group();
  private readonly lightPool?: VfxLightPool;
  private readonly onShockwave?: WeaponVfxOptions['onShockwave'];
  private readonly onHeatHaze?: WeaponVfxOptions['onHeatHaze'];
  private readonly depthUniforms: DepthSharedUniforms;
  private readonly timeUniform = { value: 0 };
  private elapsed = 0;

  private readonly ownedGeos: THREE.BufferGeometry[] = [];
  private readonly ownedMats: THREE.Material[] = [];

  // Shared procedural VFX textures (atlas textures live in VfxAtlas and are disposed by Game)
  public readonly smokePuffTex: THREE.Texture;
  public readonly starGlintTex: THREE.Texture;
  public readonly energyNoiseTex: THREE.Texture;
  public readonly flowmapTex: THREE.Texture;
  public readonly sheikahRuneTex: THREE.CanvasTexture;

  // InstancedMesh pools for ALL transient VFX & active projectiles
  private readonly starMesh: THREE.InstancedMesh;
  private readonly starPosAttr: THREE.InstancedBufferAttribute;
  private readonly starScaleRotAttr: THREE.InstancedBufferAttribute;
  private readonly starColorAttr: THREE.InstancedBufferAttribute;
  private starFrameCount = 0;

  private readonly smokeMesh: THREE.InstancedMesh;
  private readonly smokePosAttr: THREE.InstancedBufferAttribute;
  private readonly smokeScaleRotAttr: THREE.InstancedBufferAttribute;
  private readonly smokeColorAttr: THREE.InstancedBufferAttribute;

  private readonly shardMesh: THREE.InstancedMesh;
  private readonly shardColorAttr: THREE.InstancedBufferAttribute;

  private readonly boltCoreMesh: THREE.InstancedMesh;
  private readonly boltCoreColorAttr: THREE.InstancedBufferAttribute;
  private readonly boltGlowMesh: THREE.InstancedMesh;
  private readonly boltGlowColorAttr: THREE.InstancedBufferAttribute;

  private readonly runeDecalMesh: THREE.InstancedMesh;
  private readonly runeDecalColorAttr: THREE.InstancedBufferAttribute;
  private runeDecalFrameCount = 0;

  private readonly charDecalMesh: THREE.InstancedMesh;
  private readonly charDecalColorAttr: THREE.InstancedBufferAttribute;

  private readonly thinRingMesh: THREE.InstancedMesh;
  private readonly thinRingColorAttr: THREE.InstancedBufferAttribute;
  private thinRingFrameCount = 0;

  private readonly coreSphereMesh: THREE.InstancedMesh;
  private readonly coreSphereColorAttr: THREE.InstancedBufferAttribute;
  private readonly coreSphereAgeAttr: THREE.InstancedBufferAttribute;
  private readonly plasmaDomeMesh: THREE.InstancedMesh;
  private readonly plasmaDomeColorAttr: THREE.InstancedBufferAttribute;
  private readonly plasmaDomeAgeAttr: THREE.InstancedBufferAttribute;

  private readonly slashArcMesh: THREE.InstancedMesh;
  private readonly slashFillAttr: THREE.InstancedBufferAttribute;
  private readonly slashEdgeAttr: THREE.InstancedBufferAttribute;
  private readonly slashCoreAttr: THREE.InstancedBufferAttribute;
  private readonly slashParamsAttr: THREE.InstancedBufferAttribute;

  private readonly spinRingMesh: THREE.InstancedMesh;
  private readonly spinFillAttr: THREE.InstancedBufferAttribute;
  private readonly spinEdgeAttr: THREE.InstancedBufferAttribute;
  private readonly spinCoreAttr: THREE.InstancedBufferAttribute;
  private readonly spinParamsAttr: THREE.InstancedBufferAttribute;

  private readonly orbiterTrailMesh: THREE.InstancedMesh;
  private readonly orbTrailFillAttr: THREE.InstancedBufferAttribute;
  private readonly orbTrailEdgeAttr: THREE.InstancedBufferAttribute;
  private readonly orbTrailCoreAttr: THREE.InstancedBufferAttribute;
  private readonly orbTrailParamsAttr: THREE.InstancedBufferAttribute;
  private orbiterTrailFrameCount = 0;

  private readonly shockwaveMesh: THREE.InstancedMesh;
  private readonly shockOuterAttr: THREE.InstancedBufferAttribute;
  private readonly shockCoreAttr: THREE.InstancedBufferAttribute;
  private readonly shockParamsAttr: THREE.InstancedBufferAttribute;

  // Batched projectile InstancedMeshes (all 6 weapons)
  private readonly skywardWaveMesh: THREE.InstancedMesh;
  private skywardWaveFrameCount = 0;

  private readonly boomerangT1Mesh: THREE.InstancedMesh;
  private readonly boomerangT2Mesh: THREE.InstancedMesh;
  private readonly chakramT3Mesh: THREE.InstancedMesh;
  private boomerangT1Count = 0;
  private boomerangT2Count = 0;
  private chakramT3Count = 0;

  // Single dynamic batched BufferGeometry for ALL active boomerang ribbon trails
  private readonly boomerangTrailMesh: THREE.Mesh;
  private readonly trailPosAttr: THREE.BufferAttribute;
  private readonly trailEdgeAttr: THREE.BufferAttribute;
  private readonly trailCoreAttr: THREE.BufferAttribute;
  private readonly trailParamsAttr: THREE.BufferAttribute;
  private trailFrameCount = 0;

  private readonly bombT1Mesh: THREE.InstancedMesh;
  private readonly bombT2Mesh: THREE.InstancedMesh;
  private readonly bombT3Mesh: THREE.InstancedMesh;
  private bombT1Count = 0;
  private bombT2Count = 0;
  private bombT3Count = 0;

  private readonly orbiterT1Mesh: THREE.InstancedMesh;
  private readonly orbiterT2Mesh: THREE.InstancedMesh;
  private readonly guardianT3Mesh: THREE.InstancedMesh;
  private readonly orbiterSdfFaceMesh: THREE.InstancedMesh;
  private readonly orbiterSdfColorAttr: THREE.InstancedBufferAttribute;
  private orbiterT1Count = 0;
  private orbiterT2Count = 0;
  private guardianT3Count = 0;
  private orbiterSdfFrameCount = 0;

  private readonly whirlwindOuterMesh: THREE.InstancedMesh;
  private readonly wwOuterBaseAttr: THREE.InstancedBufferAttribute;
  private readonly wwOuterCrestAttr: THREE.InstancedBufferAttribute;
  private readonly wwOuterParamsAttr: THREE.InstancedBufferAttribute;
  private wwOuterCount = 0;

  private readonly whirlwindInnerMesh: THREE.InstancedMesh;
  private readonly wwInnerBaseAttr: THREE.InstancedBufferAttribute;
  private readonly wwInnerCrestAttr: THREE.InstancedBufferAttribute;
  private readonly wwInnerParamsAttr: THREE.InstancedBufferAttribute;
  private wwInnerCount = 0;

  private readonly leafMesh: THREE.InstancedMesh;
  private readonly leafColorAttr: THREE.InstancedBufferAttribute;
  private leafFrameCount = 0;

  private readonly featherMesh: THREE.InstancedMesh;
  private readonly featherColorAttr: THREE.InstancedBufferAttribute;
  private featherFrameCount = 0;

  // Pre-allocated transient effect pools
  private readonly stars: StarParticle[] = [];
  private readonly smokes: SmokeParticle[] = [];
  private readonly shards: ShardParticle[] = [];
  private readonly bolts: BoltSegment[] = [];
  private readonly slashes: TransientSlash[] = [];
  private readonly shockwaves: TransientShockwave[] = [];
  private readonly runeDecals: TransientRuneDecal[] = [];
  private readonly charDecals: TransientCharDecal[] = [];
  private readonly thinRings: TransientThinRing[] = [];
  private readonly coreSpheres: TransientCoreSphere[] = [];
  private readonly leaves: TransientLeaf[] = [];

  private starCursor = 0;
  private smokeCursor = 0;
  private shardCursor = 0;
  private boltCursor = 0;
  private slashCursor = 0;
  private shockwaveCursor = 0;
  private runeDecalCursor = 0;
  private charDecalCursor = 0;
  private thinRingCursor = 0;
  private coreSphereCursor = 0;
  private leafCursor = 0;

  // Precomputed linear colors for zero-alloc per-frame submissions
  private readonly colLeafGreen = new THREE.Color(0x4ed46a);
  private readonly colLeafMint = new THREE.Color(0x82f0c8);
  private readonly colFeatherTurq = createHdrColor(0x44f5dd, 1.55);
  private readonly colFeatherWhite = createHdrColor(0xdffff8, 1.75);
  private readonly colCyanGlow = createHdrColor(0x3ee4ff, 1.70);
  private readonly colEmeraldGlow = createHdrColor(0x4ef2a6, 1.58);
  private readonly colOrangeGlow = createHdrColor(0xff7d28, 1.90);
  private readonly colChakramGold = createHdrColor(0xffe060, 1.85);
  private readonly colTrailEdgeT1 = createHdrColor(0x42e092, 1.50);
  private readonly colTrailCoreT1 = createHdrColor(0xc2ffe0, 1.85);
  private readonly colTrailEdgeT2 = createHdrColor(0x38e4ff, 1.50);
  private readonly colTrailCoreT2 = createHdrColor(0x98fbff, 1.85);
  private readonly colTrailEdgeT3 = createHdrColor(0xffe060, 1.85);
  private readonly colTrailCoreT3 = createHdrColor(0x7effd8, 2.25);

  constructor(scene: THREE.Scene, options: WeaponVfxOptions = {}) {
    this.scene = scene;
    this.vfxRootGroup.name = 'WeaponVFXGroup';
    this.scene.add(this.vfxRootGroup);
    this.lightPool = options.lightPool;
    this.onShockwave = options.onShockwave;
    this.onHeatHaze = options.onHeatHaze;
    this.depthUniforms = options.depthUniforms ?? createDepthSharedUniforms();

    // 1. Acquire shared procedural VFX atlas ONCE + rune stencil
    const atlas = getSharedVfxAtlas();
    this.smokePuffTex = atlas.smokePuff;
    this.starGlintTex = atlas.starGlint;
    this.energyNoiseTex = atlas.noise;
    this.flowmapTex = atlas.flowmap;
    this.sheikahRuneTex = createSheikahRuneTexture();

    // 2. Build base procedural geometries ONCE (disposed after baking merged meshes if temporary)
    const slashArcGeo = createCrescentRibbonGeometry(1.0, 0.46, Math.PI * 0.94, 26);
    const spinRingGeo = createCrescentRibbonGeometry(1.0, 0.64, Math.PI * 1.98, 36);
    const waveBladeGeo = createCrescentRibbonGeometry(1.0, 0.54, Math.PI * 0.78, 22);
    const waveRimGeo = createCrescentRibbonGeometry(1.04, 0.86, Math.PI * 0.78, 22);
    const orbiterTrailGeo = createCrescentRibbonGeometry(1.0, 0.74, Math.PI * 0.48, 14);

    const boomerangWingGeo = createBoomerangWingGeometry(0.84, 0.18, 0.058);
    const boomerangTrimGeo = createBoomerangWingGeometry(0.89, 0.075, 0.072);
    const chakramGeo = createChakramGeometry(0.54, 0.39, 6);

    const bombCoreGeo = new THREE.IcosahedronGeometry(0.42, 1);
    const bombCageGeo = createFacetedBombCageGeometry(0.52);

    const sheikahPrismGeo = createSheikahPrismGeometry();
    const guardianTurretGeo = createGuardianTurretGeometry();

    const helicalOuterGeo = createHelicalVortexRibbonGeometry(1.75, 1.0, 0.36, 0.96, 0.36, 44, 0);
    const helicalInnerGeo = createHelicalVortexRibbonGeometry(1.95, 0.92, 0.24, 0.66, 0.28, 38, Math.PI);

    const korokLeafGeo = createKorokLeafGeometry();
    const ritoFeatherGeo = createRitoFeatherGeometry();

    const groundQuadBase = new THREE.PlaneGeometry(2, 2);
    groundQuadBase.rotateX(-Math.PI / 2);

    const sphereBase = new THREE.SphereGeometry(1, 14, 10);
    const thinRingBase = new THREE.RingGeometry(0.90, 1.0, 32);
    thinRingBase.rotateX(-Math.PI / 2);
    const octaBase = new THREE.OctahedronGeometry(1, 0);
    const cylinderBase = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
    const billboardQuadBase = new THREE.PlaneGeometry(1, 1);

    // 3. Create InstancedMesh pools for transient VFX
    // 3a. Billboard Star Glints / Motes / Embers / Impact Flares (1 draw call)
    {
      const geo = this.trackGeo(billboardQuadBase.clone());
      this.starPosAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_STARS * 3), 3);
      this.starPosAttr.setUsage(THREE.DynamicDrawUsage);
      this.starScaleRotAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_STARS * 3), 3);
      this.starScaleRotAttr.setUsage(THREE.DynamicDrawUsage);
      this.starColorAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_STARS * 4), 4);
      this.starColorAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aWorldPos', this.starPosAttr);
      geo.setAttribute('aScaleRot', this.starScaleRotAttr);
      geo.setAttribute('aColorAlpha', this.starColorAttr);

      const mat = this.trackMat(
        new THREE.ShaderMaterial({
          uniforms: {
            uMap: { value: this.starGlintTex },
            uMaxHdr: { value: 2.15 },
          },
          vertexShader: INSTANCED_BILLBOARD_VERT,
          fragmentShader: INSTANCED_BILLBOARD_FRAG,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          toneMapped: false,
        }),
      );
      this.starMesh = this.createInstanced(geo, mat, MAX_STARS, 6);
    }

    // 3b. Billboard Soft Painterly Smoke Puffs & Wisps (1 draw call)
    {
      const geo = this.trackGeo(billboardQuadBase.clone());
      this.smokePosAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SMOKES * 3), 3);
      this.smokePosAttr.setUsage(THREE.DynamicDrawUsage);
      this.smokeScaleRotAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SMOKES * 3), 3);
      this.smokeScaleRotAttr.setUsage(THREE.DynamicDrawUsage);
      this.smokeColorAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SMOKES * 4), 4);
      this.smokeColorAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aWorldPos', this.smokePosAttr);
      geo.setAttribute('aScaleRot', this.smokeScaleRotAttr);
      geo.setAttribute('aColorAlpha', this.smokeColorAttr);

      const mat = this.trackMat(
        new THREE.ShaderMaterial({
          uniforms: {
            uMap: { value: this.smokePuffTex },
            tDepth: this.depthUniforms.tDepth,
            uResolution: this.depthUniforms.uResolution,
            uCameraNear: this.depthUniforms.uCameraNear,
            uCameraFar: this.depthUniforms.uCameraFar,
            uHasDepth: this.depthUniforms.uHasDepth,
          },
          vertexShader: INSTANCED_BILLBOARD_VERT,
          fragmentShader: INSTANCED_SMOKE_FRAG,
          transparent: true,
          depthWrite: false,
          blending: THREE.NormalBlending,
          toneMapped: false,
        }),
      );
      this.smokeMesh = this.createInstanced(geo, mat, MAX_SMOKES, 5, true);
    }

    // 3c. Flying Angular HDR Shards (cel-shaded Fresnel crystal shards, 1 draw call)
    {
      const geo = this.trackGeo(octaBase.clone());
      this.shardColorAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SHARDS * 4), 4);
      this.shardColorAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aColorAlpha', this.shardColorAttr);
      const mat = this.trackMat(
        new THREE.ShaderMaterial({
          uniforms: { uMaxHdr: { value: 3.5 } },
          vertexShader: CEL_COLOR_ALPHA_VERT,
          fragmentShader: CEL_COLOR_ALPHA_FRAG,
          transparent: true,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      this.shardMesh = this.createInstanced(geo, mat, MAX_SHARDS, 4);
    }

    // 3d. Crackling Plasma Lightning / Chain Arc / Guardian Arc / Storm Pillar Cylinders (2 draw calls: core + additive sheath)
    {
      const coreGeo = this.trackGeo(cylinderBase.clone());
      this.boltCoreColorAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BOLT_SEGS * 4), 4);
      this.boltCoreColorAttr.setUsage(THREE.DynamicDrawUsage);
      coreGeo.setAttribute('aColorAlpha', this.boltCoreColorAttr);
      const coreMat = this.trackMat(
        new THREE.ShaderMaterial({
          uniforms: {
            uTime: this.timeUniform,
            uMaxHdr: { value: 3.5 },
            uIsGlow: { value: 0.0 },
          },
          vertexShader: PLASMA_BOLT_VERT,
          fragmentShader: PLASMA_BOLT_FRAG,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
        }),
      );
      this.boltCoreMesh = this.createInstanced(coreGeo, coreMat, MAX_BOLT_SEGS, 5);

      const glowGeo = this.trackGeo(cylinderBase.clone());
      this.boltGlowColorAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BOLT_SEGS * 4), 4);
      this.boltGlowColorAttr.setUsage(THREE.DynamicDrawUsage);
      glowGeo.setAttribute('aColorAlpha', this.boltGlowColorAttr);
      const glowMat = this.trackMat(
        new THREE.ShaderMaterial({
          uniforms: {
            uTime: this.timeUniform,
            uMaxHdr: { value: 1.55 },
            uIsGlow: { value: 1.0 },
          },
          vertexShader: PLASMA_BOLT_VERT,
          fragmentShader: PLASMA_BOLT_FRAG,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          toneMapped: false,
        }),
      );
      this.boltGlowMesh = this.createInstanced(glowGeo, glowMat, MAX_BOLT_SEGS, 5);
    }

    // 3e. Analytical fwidth-AA Procedural SDF Sheikah Rune Decals (1 draw call, infinite resolution!)
    {
      const geo = this.trackGeo(groundQuadBase.clone());
      this.runeDecalColorAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_RUNE_DECALS * 4), 4);
      this.runeDecalColorAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aColorAlpha', this.runeDecalColorAttr);
      const mat = this.trackMat(
        new THREE.ShaderMaterial({
          uniforms: {
            uTime: this.timeUniform,
            uMaxHdr: { value: 1.38 },
          },
          vertexShader: SDF_RUNE_DECAL_VERT,
          fragmentShader: SDF_RUNE_DECAL_FRAG,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          toneMapped: false,
        }),
      );
      this.runeDecalMesh = this.createInstanced(geo, mat, MAX_RUNE_DECALS, 2);
    }

    // 3f. Bomb / Lightning Aftermath Cooling Voronoi Blackbody Ember Scorch Decals (1 draw call)
    {
      const geo = this.trackGeo(groundQuadBase.clone());
      this.charDecalColorAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CHAR_DECALS * 4), 4);
      this.charDecalColorAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aColorAlpha', this.charDecalColorAttr);
      const mat = this.trackMat(
        new THREE.ShaderMaterial({
          vertexShader: SCORCH_CRACK_VERT,
          fragmentShader: SCORCH_CRACK_FRAG,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
        }),
      );
      this.charDecalMesh = this.createInstanced(geo, mat, MAX_CHAR_DECALS, 1);
    }

    // 3g. Softly Feathered Additive Energy Rings (1 draw call)
    {
      const geo = this.trackGeo(thinRingBase.clone());
      this.thinRingColorAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_THIN_RINGS * 4), 4);
      this.thinRingColorAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aColorAlpha', this.thinRingColorAttr);
      const mat = this.trackMat(
        new THREE.ShaderMaterial({
          uniforms: {
            uTime: this.timeUniform,
            uMaxHdr: { value: 3.5 },
          },
          vertexShader: THIN_RING_VERT,
          fragmentShader: THIN_RING_FRAG,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          toneMapped: false,
        }),
      );
      this.thinRingMesh = this.createInstanced(geo, mat, MAX_THIN_RINGS, 3);
    }

    // 3h. Planck Blackbody Cel-Combustion Core Sphere + Exact Geodesic Hex Shield Dome (2 draw calls)
    {
      const coreGeo = this.trackGeo(sphereBase.clone());
      this.coreSphereColorAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CORES * 4), 4);
      this.coreSphereColorAttr.setUsage(THREE.DynamicDrawUsage);
      this.coreSphereAgeAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CORES), 1);
      this.coreSphereAgeAttr.setUsage(THREE.DynamicDrawUsage);
      coreGeo.setAttribute('aColorAlpha', this.coreSphereColorAttr);
      coreGeo.setAttribute('aAge', this.coreSphereAgeAttr);
      const coreMat = this.trackMat(
        new THREE.ShaderMaterial({
          uniforms: {
            uTime: this.timeUniform,
            tDepth: this.depthUniforms.tDepth,
            uResolution: this.depthUniforms.uResolution,
            uCameraNear: this.depthUniforms.uCameraNear,
            uCameraFar: this.depthUniforms.uCameraFar,
            uHasDepth: this.depthUniforms.uHasDepth,
          },
          vertexShader: FIREBALL_CORE_VERT,
          fragmentShader: FIREBALL_CORE_FRAG,
          transparent: true,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      this.coreSphereMesh = this.createInstanced(coreGeo, coreMat, MAX_CORES, 4);

      const plasmaGeo = this.trackGeo(sphereBase.clone());
      this.plasmaDomeColorAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CORES * 4), 4);
      this.plasmaDomeColorAttr.setUsage(THREE.DynamicDrawUsage);
      this.plasmaDomeAgeAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CORES), 1);
      this.plasmaDomeAgeAttr.setUsage(THREE.DynamicDrawUsage);
      plasmaGeo.setAttribute('aColorAlpha', this.plasmaDomeColorAttr);
      plasmaGeo.setAttribute('aAge', this.plasmaDomeAgeAttr);
      const plasmaMat = this.trackMat(
        new THREE.ShaderMaterial({
          uniforms: {
            uTime: this.timeUniform,
            tDepth: this.depthUniforms.tDepth,
            uResolution: this.depthUniforms.uResolution,
            uCameraNear: this.depthUniforms.uCameraNear,
            uCameraFar: this.depthUniforms.uCameraFar,
            uHasDepth: this.depthUniforms.uHasDepth,
          },
          vertexShader: ETERNAL_DOME_VERT,
          fragmentShader: ETERNAL_DOME_FRAG,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          toneMapped: false,
        }),
      );
      this.plasmaDomeMesh = this.createInstanced(plasmaGeo, plasmaMat, MAX_CORES, 4, true);
    }

    // 3i. Instanced Slash Arcs, Spin Rings, and Orbiter Trails (3 draw calls max)
    {
      const makeSlashMesh = (baseGeo: THREE.BufferGeometry, cap: number) => {
        const geo = this.trackGeo(baseGeo);
        const fillAttr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
        const edgeAttr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
        const coreAttr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
        const paramsAttr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2);
        fillAttr.setUsage(THREE.DynamicDrawUsage);
        edgeAttr.setUsage(THREE.DynamicDrawUsage);
        coreAttr.setUsage(THREE.DynamicDrawUsage);
        paramsAttr.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('aFillColor', fillAttr);
        geo.setAttribute('aEdgeColor', edgeAttr);
        geo.setAttribute('aCoreColor', coreAttr);
        geo.setAttribute('aParams', paramsAttr);
        const mat = this.trackMat(
          new THREE.ShaderMaterial({
            uniforms: {
              uNoiseTex: { value: this.energyNoiseTex },
              uFlowTex: { value: this.flowmapTex },
            },
            vertexShader: INSTANCED_SLASH_ARC_VERT,
            fragmentShader: INSTANCED_SLASH_ARC_FRAG,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
            toneMapped: false,
          }),
        );
        const mesh = this.createInstanced(geo, mat, cap, 4, true);
        return { mesh, fillAttr, edgeAttr, coreAttr, paramsAttr };
      };

      const s1 = makeSlashMesh(slashArcGeo, MAX_SLASH_ARCS);
      this.slashArcMesh = s1.mesh;
      this.slashFillAttr = s1.fillAttr;
      this.slashEdgeAttr = s1.edgeAttr;
      this.slashCoreAttr = s1.coreAttr;
      this.slashParamsAttr = s1.paramsAttr;

      const s2 = makeSlashMesh(spinRingGeo, MAX_SPIN_RINGS);
      this.spinRingMesh = s2.mesh;
      this.spinFillAttr = s2.fillAttr;
      this.spinEdgeAttr = s2.edgeAttr;
      this.spinCoreAttr = s2.coreAttr;
      this.spinParamsAttr = s2.paramsAttr;

      const s3 = makeSlashMesh(orbiterTrailGeo, MAX_ORBITER_TRAILS);
      this.orbiterTrailMesh = s3.mesh;
      this.orbTrailFillAttr = s3.fillAttr;
      this.orbTrailEdgeAttr = s3.edgeAttr;
      this.orbTrailCoreAttr = s3.coreAttr;
      this.orbTrailParamsAttr = s3.paramsAttr;
    }

    // 3j. Instanced Eroded Ground Shockwaves (1 draw call for all bombs/lightning/whirlwind/dash)
    {
      const geo = this.trackGeo(groundQuadBase.clone());
      this.shockOuterAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SHOCKWAVES * 3), 3);
      this.shockCoreAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SHOCKWAVES * 3), 3);
      this.shockParamsAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SHOCKWAVES * 3), 3);
      this.shockOuterAttr.setUsage(THREE.DynamicDrawUsage);
      this.shockCoreAttr.setUsage(THREE.DynamicDrawUsage);
      this.shockParamsAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aOuterColor', this.shockOuterAttr);
      geo.setAttribute('aCoreColor', this.shockCoreAttr);
      geo.setAttribute('aParams', this.shockParamsAttr);
      const mat = this.trackMat(
        new THREE.ShaderMaterial({
          uniforms: { uNoiseTex: { value: this.energyNoiseTex } },
          vertexShader: INSTANCED_SHOCKWAVE_VERT,
          fragmentShader: INSTANCED_SHOCKWAVE_FRAG,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          toneMapped: false,
        }),
      );
      this.shockwaveMesh = this.createInstanced(geo, mat, MAX_SHOCKWAVES, 3);
    }

    // 4. Baked Multi-Part Vertex-Color Projectile InstancedMeshes (all 6 weapons!)
    const solidVertColorMat = this.trackMat(
      new THREE.ShaderMaterial({
        vertexShader: INSTANCED_VERT_COLOR_VERT,
        fragmentShader: INSTANCED_VERT_COLOR_FRAG,
        transparent: false,
        depthWrite: true,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    );
    const translucentVertColorMat = this.trackMat(
      new THREE.ShaderMaterial({
        vertexShader: INSTANCED_VERT_COLOR_VERT,
        fragmentShader: INSTANCED_VERT_COLOR_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    );
    const orbiterPrismMat = this.trackMat(
      new THREE.ShaderMaterial({
        vertexShader: INSTANCED_VERT_COLOR_VERT,
        fragmentShader: INSTANCED_VERT_COLOR_FRAG,
        transparent: true,
        depthWrite: true,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    );

    // 4a. Skyward Master Blade Wave (4 merged crescent layers -> 1 draw call; toned inner alpha for hero readability)
    {
      const geo = this.trackGeo(
        mergeVertexColorParts([
          { geo: waveBladeGeo, color: createHdrColor(0xffd24a, 0.84), alpha: 0.18 },
          { geo: waveBladeGeo, color: createHdrColor(0x38d8ff, 0.88), alpha: 0.20, pos: [0, 0.06, 0], scale: [0.90, 1, 0.90] },
          { geo: waveRimGeo, color: createHdrColor(0xeefbff, 2.05), alpha: 0.88, pos: [0, 0.02, 0] },
          { geo: waveRimGeo, color: createHdrColor(0x3ee4ff, 1.65), alpha: 0.74, pos: [0, 0.14, -0.18], scale: [0.78, 1, 0.78] },
        ]),
      );
      this.skywardWaveMesh = this.createInstanced(geo, translucentVertColorMat, MAX_SKYWARD_WAVES, 4);
    }

    // 4b. Boomerang T1, Boomerang T2, Chakram T3 (1 draw call for active tier!)
    {
      const cBody = new THREE.Color(0x1b424c);
      const cEdge = new THREE.Color(0x3bd48a);
      const cRune = createHdrColor(0x3ee2ff, 1.45);
      const cChakram = new THREE.Color(0x183c48);
      const cChakramEdge = createHdrColor(0x4cf0d0, 1.15);
      const cWhite = createHdrColor(0xeefbff, 1.55);
      const cGold = createHdrColor(0xf4c244, 1.15);

      const t1Geo = this.trackGeo(
        mergeVertexColorParts([
          { geo: boomerangWingGeo, color: cBody },
          { geo: boomerangTrimGeo, color: cEdge, pos: [0, 0.015, 0] },
          { geo: octaBase, color: cRune, pos: [0, 0.05, 0.20], scale: [0.18, 0.09, 0.18] },
        ]),
      );
      this.boomerangT1Mesh = this.createInstanced(t1Geo, solidVertColorMat, MAX_BOOMERANGS, 0, false);

      const t2Geo = this.trackGeo(
        mergeVertexColorParts([
          { geo: boomerangWingGeo, color: cBody },
          { geo: boomerangTrimGeo, color: cEdge, pos: [0, 0.015, 0] },
          { geo: octaBase, color: cRune, pos: [0, 0.05, 0.20], scale: [0.18, 0.09, 0.18] },
          { geo: boomerangTrimGeo, color: cRune, pos: [0, 0.04, 0], scale: [1.04, 1.18, 1.04] },
        ]),
      );
      this.boomerangT2Mesh = this.createInstanced(t2Geo, solidVertColorMat, MAX_BOOMERANGS, 0, false);

      const chakramParts: MergePartSpec[] = [
        { geo: chakramGeo, color: cChakram },
        { geo: chakramGeo, color: cChakramEdge, pos: [0, 0.014, 0], scale: [1.05, 0.65, 1.05] },
        { geo: chakramGeo, color: cGold, pos: [0, 0.025, 0], scale: [0.68, 0.85, 0.68] },
        { geo: octaBase, color: cGold, scale: [0.22, 0.14, 0.22] },
      ];
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        chakramParts.push({
          geo: ritoFeatherGeo,
          color: cWhite,
          pos: [Math.cos(a) * 0.70, 0.04, Math.sin(a) * 0.70],
          rot: [0, -a + Math.PI * 0.5, 0],
          scale: [0.24, 0.24, 0.34],
        });
      }
      const t3Geo = this.trackGeo(mergeVertexColorParts(chakramParts));
      this.chakramT3Mesh = this.createInstanced(t3Geo, solidVertColorMat, MAX_BOOMERANGS, 0, false);
    }

    // 4c. Batched Dynamic Boomerang Ribbon Trail BufferGeometry (1 draw call for all 20 trails!)
    {
      const vertsPerTrail = MAX_BOOMERANG_TRAIL_SEGS * 2;
      const totalVerts = MAX_BOOMERANGS * vertsPerTrail;
      const positions = new Float32Array(totalVerts * 3);
      const uvs = new Float32Array(totalVerts * 2);
      const edgeColors = new Float32Array(totalVerts * 3);
      const coreColors = new Float32Array(totalVerts * 3);
      const params = new Float32Array(totalVerts * 2);
      const indices: number[] = [];

      for (let t = 0; t < MAX_BOOMERANGS; t++) {
        const vBase = t * vertsPerTrail;
        for (let i = 0; i < MAX_BOOMERANG_TRAIL_SEGS; i++) {
          const u = i / (MAX_BOOMERANG_TRAIL_SEGS - 1);
          const uvIdx = (vBase + i * 2) * 2;
          uvs[uvIdx + 0] = u;
          uvs[uvIdx + 1] = 0;
          uvs[uvIdx + 2] = u;
          uvs[uvIdx + 3] = 1;
          if (i < MAX_BOOMERANG_TRAIL_SEGS - 1) {
            const b = vBase + i * 2;
            indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
          }
        }
      }

      const trailGeo = this.trackGeo(new THREE.BufferGeometry());
      this.trailPosAttr = new THREE.BufferAttribute(positions, 3);
      this.trailPosAttr.setUsage(THREE.DynamicDrawUsage);
      this.trailEdgeAttr = new THREE.BufferAttribute(edgeColors, 3);
      this.trailEdgeAttr.setUsage(THREE.DynamicDrawUsage);
      this.trailCoreAttr = new THREE.BufferAttribute(coreColors, 3);
      this.trailCoreAttr.setUsage(THREE.DynamicDrawUsage);
      this.trailParamsAttr = new THREE.BufferAttribute(params, 2);
      this.trailParamsAttr.setUsage(THREE.DynamicDrawUsage);

      trailGeo.setAttribute('position', this.trailPosAttr);
      trailGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      trailGeo.setAttribute('aEdgeColor', this.trailEdgeAttr);
      trailGeo.setAttribute('aCoreColor', this.trailCoreAttr);
      trailGeo.setAttribute('aParams', this.trailParamsAttr);
      trailGeo.setIndex(indices);
      trailGeo.setDrawRange(0, 0);

      const trailMat = this.trackMat(
        new THREE.ShaderMaterial({
          uniforms: { uNoiseTex: { value: this.energyNoiseTex } },
          vertexShader: BATCHED_RIBBON_TRAIL_VERT,
          fragmentShader: BATCHED_RIBBON_TRAIL_FRAG,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          toneMapped: false,
        }),
      );
      this.boomerangTrailMesh = new THREE.Mesh(trailGeo, trailMat);
      this.boomerangTrailMesh.frustumCulled = false;
      this.boomerangTrailMesh.visible = false;
      this.boomerangTrailMesh.renderOrder = 3;
      this.vfxRootGroup.add(this.boomerangTrailMesh);
    }

    // 4d. Sheikah Bombs T1, T2, T3 (1 draw call for active tier!)
    {
      const cShell = new THREE.Color(0x104d78);
      const cShellEvo = new THREE.Color(0x3a261e);
      const cCageCyan = createHdrColor(0x4cf0ff, 1.95);
      const cCageOrange = createHdrColor(0xff842a, 2.05);
      const cWhite = createHdrColor(0xeefbff, 2.05);
      const cGold = createHdrColor(0xffdc4d, 1.75);

      const buildBombGeo = (tier: WeaponTier): THREE.BufferGeometry => {
        const cs = tier === 3 ? 0.90 : tier === 2 ? 0.78 : 0.72;
        const parts: MergePartSpec[] = [
          { geo: bombCoreGeo, color: tier === 3 ? cShellEvo : cShell, scale: [cs, cs, cs] },
          { geo: bombCageGeo, color: tier === 3 ? cCageOrange : cCageCyan, scale: [cs, cs, cs] },
          {
            geo: octaBase,
            color: tier === 3 ? cGold : cWhite,
            pos: [0, 0.54 * cs, 0],
            scale: [0.14 * cs, 0.22 * cs, 0.14 * cs],
          },
        ];
        if (tier >= 2) {
          parts.push({
            geo: bombCageGeo,
            color: tier === 3 ? cCageCyan : cWhite,
            rot: [Math.PI * 0.25, Math.PI * 0.25, 0],
            scale: [cs * 1.08, cs * 1.08, cs * 1.08],
          });
        }
        return this.trackGeo(mergeVertexColorParts(parts));
      };

      const bombOrbMat = this.trackMat(
        new THREE.ShaderMaterial({
          uniforms: { uTime: this.timeUniform },
          vertexShader: BOMB_ORB_VERT,
          fragmentShader: BOMB_ORB_FRAG,
          transparent: false,
          depthWrite: true,
          side: THREE.DoubleSide,
          toneMapped: false,
        }),
      );

      this.bombT1Mesh = this.createInstanced(buildBombGeo(1), bombOrbMat, MAX_BOMBS, 0, false);
      this.bombT2Mesh = this.createInstanced(buildBombGeo(2), bombOrbMat, MAX_BOMBS, 0, false);
      this.bombT3Mesh = this.createInstanced(buildBombGeo(3), bombOrbMat, MAX_BOMBS, 0, false);
    }

    // 4e. Spirit Orbiters T1, T2 & Guardian Sentinels T3 (1 draw call for active tier!)
    {
      const cStone = new THREE.Color(0x1f303a);
      const cTrim = createHdrColor(0xffd447, 1.68);
      const cAccent = createHdrColor(0xff822e, 1.95);
      const cWhite = createHdrColor(0xeefbff, 2.05);

      const buildPrismGeo = (boost: number): THREE.BufferGeometry =>
        this.trackGeo(
          mergeVertexColorParts([
            { geo: sheikahPrismGeo, color: createHdrColor(0x28d4ff, boost), alpha: 0.92, scale: [0.56, 0.66, 0.24] },
            { geo: sheikahPrismGeo, color: cStone, alpha: 1.0, scale: [0.44, 0.52, 0.30] },
            { geo: octaBase, color: cTrim, alpha: 1.0, pos: [0, 0.48, 0], scale: [0.13, 0.19, 0.13] },
          ]),
        );

      this.orbiterT1Mesh = this.createInstanced(buildPrismGeo(1.22), orbiterPrismMat, MAX_ORBITERS, 0, false);
      this.orbiterT2Mesh = this.createInstanced(buildPrismGeo(1.48), orbiterPrismMat, MAX_ORBITERS, 0, false);

      // Luminous SDF Sheikah Eye/Mandala ward-shield faceplate layered in front of Aegis prism
      const sdfGeo = this.trackGeo(billboardQuadBase.clone());
      this.orbiterSdfColorAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_ORBITERS * 4), 4);
      this.orbiterSdfColorAttr.setUsage(THREE.DynamicDrawUsage);
      sdfGeo.setAttribute('aColorAlpha', this.orbiterSdfColorAttr);
      const sdfMat = this.trackMat(
        new THREE.ShaderMaterial({
          uniforms: { uTime: this.timeUniform },
          vertexShader: ORBITER_SDF_VERT,
          fragmentShader: ORBITER_SDF_FRAG,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          toneMapped: false,
        }),
      );
      this.orbiterSdfFaceMesh = this.createInstanced(sdfGeo, sdfMat, MAX_ORBITERS, 5, true);

      const guardGeo = this.trackGeo(
        mergeVertexColorParts([
          { geo: guardianTurretGeo, color: cStone, scale: [0.56, 0.60, 0.56] },
          { geo: thinRingBase, color: cAccent, pos: [0, -0.14, 0], scale: [0.54, 1, 0.54] },
          { geo: octaBase, color: cWhite, pos: [0, 0.08, 0.34], scale: [0.18, 0.18, 0.22] },
        ]),
      );
      this.guardianT3Mesh = this.createInstanced(guardGeo, solidVertColorMat, MAX_ORBITERS, 0, false);
    }

    // 4f. Whirlwind Helical Vortex Ribbons (outer + inner = 2 draw calls for ALL active cyclones!)
    {
      const makeVortexMesh = (geo: THREE.BufferGeometry) => {
        const tracked = this.trackGeo(geo);
        const baseAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_WHIRLWINDS * 3), 3);
        const crestAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_WHIRLWINDS * 3), 3);
        const paramsAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_WHIRLWINDS * 3), 3);
        baseAttr.setUsage(THREE.DynamicDrawUsage);
        crestAttr.setUsage(THREE.DynamicDrawUsage);
        paramsAttr.setUsage(THREE.DynamicDrawUsage);
        tracked.setAttribute('aBaseColor', baseAttr);
        tracked.setAttribute('aCrestColor', crestAttr);
        tracked.setAttribute('aParams', paramsAttr);
        const mat = this.trackMat(
          new THREE.ShaderMaterial({
            uniforms: {
              uNoiseTex: { value: this.energyNoiseTex },
              uFlowTex: { value: this.flowmapTex },
              tDepth: this.depthUniforms.tDepth,
              uResolution: this.depthUniforms.uResolution,
              uCameraNear: this.depthUniforms.uCameraNear,
              uCameraFar: this.depthUniforms.uCameraFar,
              uHasDepth: this.depthUniforms.uHasDepth,
            },
            vertexShader: INSTANCED_VORTEX_VERT,
            fragmentShader: INSTANCED_VORTEX_FRAG,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
            toneMapped: false,
          }),
        );
        const mesh = this.createInstanced(tracked, mat, MAX_WHIRLWINDS, 4, true);
        return { mesh, baseAttr, crestAttr, paramsAttr };
      };

      const wo = makeVortexMesh(helicalOuterGeo);
      this.whirlwindOuterMesh = wo.mesh;
      this.wwOuterBaseAttr = wo.baseAttr;
      this.wwOuterCrestAttr = wo.crestAttr;
      this.wwOuterParamsAttr = wo.paramsAttr;

      const wi = makeVortexMesh(helicalInnerGeo);
      this.whirlwindInnerMesh = wi.mesh;
      this.wwInnerBaseAttr = wi.baseAttr;
      this.wwInnerCrestAttr = wi.crestAttr;
      this.wwInnerParamsAttr = wi.paramsAttr;
    }

    // 4g. Instanced Korok Leaves & Glowing Rito Feathers (cel-shaded Fresnel: 2 draw calls!)
    {
      const lGeo = this.trackGeo(korokLeafGeo);
      this.leafColorAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_LEAVES * 4), 4);
      this.leafColorAttr.setUsage(THREE.DynamicDrawUsage);
      lGeo.setAttribute('aColorAlpha', this.leafColorAttr);
      const lMat = this.trackMat(
        new THREE.ShaderMaterial({
          uniforms: { uMaxHdr: { value: 1.15 } },
          vertexShader: CEL_COLOR_ALPHA_VERT,
          fragmentShader: CEL_COLOR_ALPHA_FRAG,
          transparent: false,
          depthWrite: true,
          side: THREE.DoubleSide,
          toneMapped: false,
        }),
      );
      this.leafMesh = this.createInstanced(lGeo, lMat, MAX_LEAVES, 0, false);

      const fGeo = this.trackGeo(ritoFeatherGeo);
      this.featherColorAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_FEATHERS * 4), 4);
      this.featherColorAttr.setUsage(THREE.DynamicDrawUsage);
      fGeo.setAttribute('aColorAlpha', this.featherColorAttr);
      const fMat = this.trackMat(
        new THREE.ShaderMaterial({
          uniforms: { uMaxHdr: { value: 3.5 } },
          vertexShader: CEL_COLOR_ALPHA_VERT,
          fragmentShader: CEL_COLOR_ALPHA_FRAG,
          transparent: false,
          depthWrite: true,
          side: THREE.DoubleSide,
          toneMapped: false,
        }),
      );
      this.featherMesh = this.createInstanced(fGeo, fMat, MAX_FEATHERS, 0, false);
    }

    // Dispose temporary source geometries already baked/cloned into instanced pools
    waveBladeGeo.dispose();
    waveRimGeo.dispose();
    boomerangWingGeo.dispose();
    boomerangTrimGeo.dispose();
    chakramGeo.dispose();
    bombCoreGeo.dispose();
    bombCageGeo.dispose();
    sheikahPrismGeo.dispose();
    guardianTurretGeo.dispose();
    groundQuadBase.dispose();
    sphereBase.dispose();
    thinRingBase.dispose();
    octaBase.dispose();
    cylinderBase.dispose();
    billboardQuadBase.dispose();

    // 5. Pre-allocate ALL fixed transient pools (0 runtime allocations during combat!)
    for (let i = 0; i < MAX_STARS; i++) {
      this.stars.push({
        active: false, age: 0, maxAge: 0.2,
        x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, dragY: 0,
        r: 1, g: 1, b: 1, baseOpacity: 1,
        scaleX0: 1, scaleY0: 1, scaleX1: 1, scaleY1: 1,
        rot: 0, rotSpeed: 0, mode: 0, hopBaseX: 0, hopPhase: 0,
      });
    }
    for (let i = 0; i < MAX_SMOKES; i++) {
      this.smokes.push({
        active: false, age: 0, maxAge: 0.6, delay: 0,
        x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
        dragXZ: 0, dragY: 0, liftY: 0,
        r: 1, g: 1, b: 1, peakOpacity: 0.5,
        startScale: 0.5, endScale: 1.0, rot: 0, rotSpeed: 0, fadeMode: 0,
      });
    }
    for (let i = 0; i < MAX_SHARDS; i++) {
      this.shards.push({
        active: false, age: 0, maxAge: 0.3,
        x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, gravity: 9.5,
        sx: 0.1, sy: 0.2, sz: 0.1, rx: 0, ry: 0, rz: 0, spinX: 0, spinZ: 0,
        r: 1, g: 1, b: 1, baseOpacity: 1, shrinkRate: 0, minY: 0,
      });
    }
    for (let i = 0; i < MAX_BOLT_SEGS; i++) {
      this.bolts.push({
        active: false, age: 0, maxAge: 0.3, isGlow: false,
        x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1,
        radius0: 0.1, radius1: 0.1, length: 1,
        r: 1, g: 1, b: 1, baseOpacity: 1, fadeMult: 1,
        flickerFreq: 0, flickerThresh: -2, flickerLow: 1,
      });
    }
    for (let i = 0; i < MAX_SLASH_ARCS; i++) {
      this.slashes.push({
        active: false, isSpin: false, age: 0, maxAge: 0.24,
        x: 0, y: 0, z: 0, radius: 3, startYaw: 0, sweepDelta: 1, rollZ: 0,
        extraYawDelta: 0, scaleMult: 1, scaleStart: 0.86, scaleGrow: 0.24, progressMult: 1,
        fillR: 0, fillG: 0, fillB: 0, edgeR: 0, edgeG: 0, edgeB: 0, coreR: 0, coreG: 0, coreB: 0,
        baseOpacity: 0.9,
      });
    }
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      this.shockwaves.push({
        active: false, age: 0, maxAge: 0.4, delay: 0,
        x: 0, y: 0, z: 0, scale: 3,
        outerR: 0, outerG: 0, outerB: 0, coreR: 0, coreG: 0, coreB: 0,
        baseOpacity: 0.9, thickness: 0.15, easePow: 2.2,
      });
    }
    for (let i = 0; i < MAX_RUNE_DECALS; i++) {
      this.runeDecals.push({
        active: false, age: 0, maxAge: 1,
        x: 0, y: 0, z: 0, yaw: 0, rotSpeed: 0, scale0: 1, scale1: 1,
        r: 1, g: 1, b: 1, baseOpacity: 0.7, mode: 0,
      });
    }
    for (let i = 0; i < MAX_CHAR_DECALS; i++) {
      this.charDecals.push({
        active: false, age: 0, maxAge: 1.35,
        x: 0, y: 0, z: 0, scale: 2, baseOpacity: 0.48, isFire: true,
      });
    }
    for (let i = 0; i < MAX_THIN_RINGS; i++) {
      this.thinRings.push({
        active: false, age: 0, maxAge: 0.2,
        x: 0, y: 0, z: 0, scale0: 0.3, scale1: 1.2,
        r: 1, g: 1, b: 1, baseOpacity: 0.8, easeOut: true,
      });
    }
    for (let i = 0; i < MAX_CORES; i++) {
      this.coreSpheres.push({
        active: false, isPlasma: false, age: 0, maxAge: 0.3,
        x: 0, y: 0, z: 0, r0: 0.35, r1: 2.0, ySquash: 0.88,
        r: 1, g: 1, b: 1, baseOpacity: 1, fadeMult: 1.2,
      });
    }
    for (let i = 0; i < 64; i++) {
      this.leaves.push({
        active: false, isFeather: false, age: 0, maxAge: 0.48,
        x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
        rx: 0, ry: 0, rz: 0, spin: 0, baseScale: 0.35,
        r: 1, g: 1, b: 1,
      });
    }
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.ownedGeos.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.ownedMats.push(m);
    return m;
  }

  private createInstanced(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    capacity: number,
    renderOrder: number,
    inVfxGroup = true,
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geo, mat, capacity);
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    if (renderOrder > 0) mesh.renderOrder = renderOrder;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (inVfxGroup) {
      this.vfxRootGroup.add(mesh);
    } else {
      this.scene.add(mesh);
    }
    return mesh;
  }

  // ===========================================================================
  // PER-FRAME PROJECTILE SUBMISSION API (Called by WeaponManager)
  // ===========================================================================

  public beginFrame(): void {
    this.starFrameCount = 0;
    this.runeDecalFrameCount = 0;
    this.thinRingFrameCount = 0;
    this.orbiterTrailFrameCount = 0;
    this.skywardWaveFrameCount = 0;
    this.boomerangT1Count = 0;
    this.boomerangT2Count = 0;
    this.chakramT3Count = 0;
    this.trailFrameCount = 0;
    this.bombT1Count = 0;
    this.bombT2Count = 0;
    this.bombT3Count = 0;
    this.orbiterT1Count = 0;
    this.orbiterT2Count = 0;
    this.guardianT3Count = 0;
    this.orbiterSdfFrameCount = 0;
    this.wwOuterCount = 0;
    this.wwInnerCount = 0;
    this.leafFrameCount = 0;
    this.featherFrameCount = 0;
  }

  public submitSkywardWave(pos: THREE.Vector3, yaw: number, scale: number): void {
    if (this.skywardWaveFrameCount >= MAX_SKYWARD_WAVES) return;
    TMP_EULER.set(0, yaw, 0);
    TMP_QUAT.setFromEuler(TMP_EULER);
    TMP_SCALE.set(scale, 1, scale);
    TMP_MAT4.compose(pos, TMP_QUAT, TMP_SCALE);
    this.skywardWaveMesh.setMatrixAt(this.skywardWaveFrameCount++, TMP_MAT4);
  }

  public submitBoomerang(tier: WeaponTier, pos: THREE.Vector3, yaw: number, scale: number): void {
    const meshScale = tier === 3 ? Math.min(1.42, scale * 0.62) : Math.min(1.28, scale * 0.86);
    TMP_EULER.set(0, yaw, 0);
    TMP_QUAT.setFromEuler(TMP_EULER);
    TMP_SCALE.set(meshScale, meshScale, meshScale);
    TMP_MAT4.compose(pos, TMP_QUAT, TMP_SCALE);

    if (tier === 1) {
      if (this.boomerangT1Count < MAX_BOOMERANGS) {
        this.boomerangT1Mesh.setMatrixAt(this.boomerangT1Count++, TMP_MAT4);
      }
    } else if (tier === 2) {
      if (this.boomerangT2Count < MAX_BOOMERANGS) {
        this.boomerangT2Mesh.setMatrixAt(this.boomerangT2Count++, TMP_MAT4);
      }
      // Tier 2 glowing cyan spin halo via shared thinRingMesh
      this.pushThinRing(
        pos.x, pos.y, pos.z, 0, 0.92 * scale,
        this.colCyanGlow.r, this.colCyanGlow.g, this.colCyanGlow.b, 0.36,
      );
    } else {
      if (this.chakramT3Count < MAX_BOOMERANGS) {
        this.chakramT3Mesh.setMatrixAt(this.chakramT3Count++, TMP_MAT4);
      }
      // Tier 3 crisp gold halo & inner cyan rune ring via shared thinRingMesh
      this.pushThinRing(
        pos.x, pos.y + 0.02, pos.z, 0, 0.96 * scale,
        this.colChakramGold.r, this.colChakramGold.g, this.colChakramGold.b, 0.32,
      );
      this.pushThinRing(
        pos.x, pos.y + 0.04, pos.z, 0, 0.56 * scale,
        this.colCyanGlow.r, this.colCyanGlow.g, this.colCyanGlow.b, 0.36,
      );
    }
  }

  public submitBoomerangTrail(
    histX: Float32Array,
    histY: Float32Array,
    histZ: Float32Array,
    histPx: Float32Array,
    histPz: Float32Array,
    halfWidth: number,
    tier: WeaponTier,
    time: number,
  ): void {
    if (this.trailFrameCount >= MAX_BOOMERANGS) return;
    const tIdx = this.trailFrameCount++;
    const segCount = MAX_BOOMERANG_TRAIL_SEGS;
    const vBase = tIdx * segCount * 2;

    const posArr = this.trailPosAttr.array as Float32Array;
    const edgeArr = this.trailEdgeAttr.array as Float32Array;
    const coreArr = this.trailCoreAttr.array as Float32Array;
    const paramArr = this.trailParamsAttr.array as Float32Array;

    const eCol = tier === 3 ? this.colTrailEdgeT3 : tier === 2 ? this.colTrailEdgeT2 : this.colTrailEdgeT1;
    const cCol = tier === 3 ? this.colTrailCoreT3 : tier === 2 ? this.colTrailCoreT2 : this.colTrailCoreT1;
    const opacity = tier === 3 ? 0.85 : tier === 2 ? 0.74 : 0.62;

    for (let i = 0; i < segCount; i++) {
      const u = i / (segCount - 1);
      const w = halfWidth * (0.15 + 0.85 * u);
      const px = histPx[i] * w;
      const pz = histPz[i] * w;
      const v0 = vBase + i * 2;
      const p3 = v0 * 3;
      const p2 = v0 * 2;

      posArr[p3 + 0] = histX[i] - px;
      posArr[p3 + 1] = histY[i];
      posArr[p3 + 2] = histZ[i] - pz;
      posArr[p3 + 3] = histX[i] + px;
      posArr[p3 + 4] = histY[i];
      posArr[p3 + 5] = histZ[i] + pz;

      edgeArr[p3 + 0] = eCol.r;
      edgeArr[p3 + 1] = eCol.g;
      edgeArr[p3 + 2] = eCol.b;
      edgeArr[p3 + 3] = eCol.r;
      edgeArr[p3 + 4] = eCol.g;
      edgeArr[p3 + 5] = eCol.b;

      coreArr[p3 + 0] = cCol.r;
      coreArr[p3 + 1] = cCol.g;
      coreArr[p3 + 2] = cCol.b;
      coreArr[p3 + 3] = cCol.r;
      coreArr[p3 + 4] = cCol.g;
      coreArr[p3 + 5] = cCol.b;

      paramArr[p2 + 0] = time;
      paramArr[p2 + 1] = opacity;
      paramArr[p2 + 2] = time;
      paramArr[p2 + 3] = opacity;
    }
  }

  public submitBomb(
    tier: WeaponTier,
    x: number,
    y: number,
    z: number,
    rotX: number,
    rotY: number,
    scaleX: number,
    scaleY: number,
    scaleZ: number,
    pulseScale: number,
    pulseOpacity: number,
    pulseRot: number,
    targetX: number,
    targetY: number,
    targetZ: number,
    runeYaw: number,
    runeScale: number,
    runeOpacity: number,
    chargeScale: number,
    chargeOpacity: number,
  ): void {
    TMP_POS.set(x, y, z);
    TMP_EULER.set(rotX, rotY, 0);
    TMP_QUAT.setFromEuler(TMP_EULER);
    TMP_SCALE.set(scaleX, scaleY, scaleZ);
    TMP_MAT4.compose(TMP_POS, TMP_QUAT, TMP_SCALE);

    if (tier === 1) {
      if (this.bombT1Count < MAX_BOMBS) this.bombT1Mesh.setMatrixAt(this.bombT1Count++, TMP_MAT4);
    } else if (tier === 2) {
      if (this.bombT2Count < MAX_BOMBS) this.bombT2Mesh.setMatrixAt(this.bombT2Count++, TMP_MAT4);
    } else {
      if (this.bombT3Count < MAX_BOMBS) this.bombT3Mesh.setMatrixAt(this.bombT3Count++, TMP_MAT4);
    }

    // Glowing equator energy band around bomb
    const coreScale = tier === 3 ? 0.90 : tier === 2 ? 0.78 : 0.72;
    const bandCol = tier === 3 ? this.colOrangeGlow : this.colCyanGlow;
    if (this.thinRingFrameCount < MAX_THIN_RINGS) {
      const idx = this.thinRingFrameCount++;
      TMP_SCALE.set(0.68 * coreScale * scaleX, scaleY, 0.68 * coreScale * scaleZ);
      TMP_MAT4.compose(TMP_POS, TMP_QUAT, TMP_SCALE);
      this.thinRingMesh.setMatrixAt(idx, TMP_MAT4);
      this.thinRingColorAttr.setXYZW(idx, bandCol.r, bandCol.g, bandCol.b, tier === 3 ? 0.88 : 0.82);
    }

    // Priming flash star pulse on bomb rune core
    if (pulseOpacity > 0.01 && pulseScale > 0.02) {
      const c = setHdrRgb(tier === 3 ? 0xff9838 : 0x62f4ff, 2.6);
      this.pushStar(x, y, z, pulseScale, pulseScale, pulseRot, c.r, c.g, c.b, pulseOpacity);
    }

    // Ground landing Sheikah rune reticle
    if (runeOpacity > 0.01) {
      const rc = setHdrRgb(tier === 3 ? 0xff9436 : 0x38e8ff, 1.55);
      this.pushRuneDecal(targetX, targetY + 0.14, targetZ, 0, runeYaw, runeScale, rc.r, rc.g, rc.b, runeOpacity);
    }

    // Inward-collapsing anticipation charge ring
    if (chargeOpacity > 0.01) {
      const cc = setHdrRgb(tier === 3 ? 0xffe46b : 0x9cf8ff, 2.15);
      this.pushThinRing(targetX, targetY + 0.18, targetZ, 0, chargeScale, cc.r, cc.g, cc.b, chargeOpacity);
    }
  }

  public submitOrbiter(
    tier: WeaponTier,
    index: number,
    x: number,
    y: number,
    z: number,
    yaw: number,
    scale: number,
    runeHaloYaw: number,
    trailProgress: number,
  ): void {
    TMP_POS.set(x, y, z);
    TMP_EULER.set(0, yaw, 0);
    TMP_QUAT.setFromEuler(TMP_EULER);
    TMP_SCALE.set(scale, scale, scale);
    TMP_MAT4.compose(TMP_POS, TMP_QUAT, TMP_SCALE);

    if (tier === 1) {
      if (this.orbiterT1Count < MAX_ORBITERS) this.orbiterT1Mesh.setMatrixAt(this.orbiterT1Count++, TMP_MAT4);
      if (this.orbiterSdfFrameCount < MAX_ORBITERS) {
        const sIdx = this.orbiterSdfFrameCount++;
        TMP_POS2.set(x + Math.sin(yaw) * 0.16 * scale, y, z + Math.cos(yaw) * 0.16 * scale);
        TMP_SCALE.set(0.86 * scale, 0.86 * scale, 0.86 * scale);
        TMP_MAT4.compose(TMP_POS2, TMP_QUAT, TMP_SCALE);
        this.orbiterSdfFaceMesh.setMatrixAt(sIdx, TMP_MAT4);
        const sc = setHdrRgb(0x3ce8ff, 1.55);
        this.orbiterSdfColorAttr.setXYZW(sIdx, sc.r, sc.g, sc.b, 0.88);
      }
    } else if (tier === 2) {
      if (this.orbiterT2Count < MAX_ORBITERS) this.orbiterT2Mesh.setMatrixAt(this.orbiterT2Count++, TMP_MAT4);
      if (this.orbiterSdfFrameCount < MAX_ORBITERS) {
        const sIdx = this.orbiterSdfFrameCount++;
        TMP_POS2.set(x + Math.sin(yaw) * 0.18 * scale, y, z + Math.cos(yaw) * 0.18 * scale);
        TMP_SCALE.set(0.96 * scale, 0.96 * scale, 0.96 * scale);
        TMP_MAT4.compose(TMP_POS2, TMP_QUAT, TMP_SCALE);
        this.orbiterSdfFaceMesh.setMatrixAt(sIdx, TMP_MAT4);
        const sc = setHdrRgb(0x6af4ff, 1.90);
        this.orbiterSdfColorAttr.setXYZW(sIdx, sc.r, sc.g, sc.b, 0.95);
      }
      // Tier 2 rotating vertical cyan Sheikah rune halo (restrained opacity for hero readability)
      const rc = setHdrRgb(0x4cf0ff, 1.65);
      this.pushRuneDecal(x, y, z, Math.PI * 0.5, yaw + runeHaloYaw, 0.54 * scale, rc.r, rc.g, rc.b, 0.50);
    } else {
      if (this.guardianT3Count < MAX_ORBITERS) this.guardianT3Mesh.setMatrixAt(this.guardianT3Count++, TMP_MAT4);
      // Tier 3 rotating horizontal champion-tinted Sheikah halo beneath turret
      const orbColor = CHAMPION_COLORS[index % 4];
      const rc = setHdrRgb(orbColor, 1.72);
      this.pushRuneDecal(x, y - 0.26 * scale, z, 0, yaw + runeHaloYaw, 0.64 * scale, rc.r, rc.g, rc.b, 0.54);
    }

    // Curved trailing light arc behind the orbiter
    if (this.orbiterTrailFrameCount < MAX_ORBITER_TRAILS) {
      const idx = this.orbiterTrailFrameCount++;
      const trailScale = (tier === 3 ? 1.18 : tier === 2 ? 1.04 : 0.92) * scale;
      TMP_POS.set(x, y, z);
      TMP_EULER.set(0, yaw + Math.PI * 0.5, 0);
      TMP_QUAT.setFromEuler(TMP_EULER);
      TMP_SCALE.set(trailScale, scale, trailScale);
      TMP_MAT4.compose(TMP_POS, TMP_QUAT, TMP_SCALE);
      this.orbiterTrailMesh.setMatrixAt(idx, TMP_MAT4);

      const edgeBoost = tier === 3 ? 1.75 : 1.45;
      const fill = setHdrRgb(tier === 3 ? 0xff9838 : 0x2ec8ff, 0.65);
      this.orbTrailFillAttr.setXYZ(idx, fill.r, fill.g, fill.b);
      const edge = setHdrRgb(tier === 3 ? 0x52f2ff : 0x80f8ff, edgeBoost);
      this.orbTrailEdgeAttr.setXYZ(idx, edge.r, edge.g, edge.b);
      const core = setHdrRgb(0xffffff, Math.min(2.9, edgeBoost * 1.25));
      this.orbTrailCoreAttr.setXYZ(idx, core.r, core.g, core.b);
      this.orbTrailParamsAttr.setXY(idx, trailProgress, tier === 3 ? 0.46 : tier === 2 ? 0.38 : 0.32);
    }
  }

  public submitWhirlwind(
    tier: WeaponTier,
    x: number,
    y: number,
    z: number,
    radius: number,
    lifeScale: number,
    outerYaw: number,
    innerYaw: number,
    leafOrbitYaw: number,
    elapsed: number,
  ): void {
    const height = tier === 3 ? 4.5 : tier === 2 ? 3.5 : 2.9;

    // 1. Outer helical vortex ribbon
    if (this.wwOuterCount < MAX_WHIRLWINDS) {
      const idx = this.wwOuterCount++;
      TMP_POS.set(x, y, z);
      TMP_EULER.set(0, outerYaw, 0);
      TMP_QUAT.setFromEuler(TMP_EULER);
      TMP_SCALE.set(radius * 0.92 * lifeScale, height * lifeScale, radius * 0.92 * lifeScale);
      TMP_MAT4.compose(TMP_POS, TMP_QUAT, TMP_SCALE);
      this.whirlwindOuterMesh.setMatrixAt(idx, TMP_MAT4);

      const base = setHdrRgb(tier === 3 ? 0x20d8c8 : tier === 2 ? 0x32d692 : 0x38c978, 0.88);
      this.wwOuterBaseAttr.setXYZ(idx, base.r, base.g, base.b);
      const crest = setHdrRgb(
        tier === 3 ? 0x9cffef : tier === 2 ? 0x8effca : 0x9ef5b8,
        tier === 3 ? 1.95 : 1.55,
      );
      this.wwOuterCrestAttr.setXYZ(idx, crest.r, crest.g, crest.b);
      this.wwOuterParamsAttr.setXYZ(idx, elapsed, tier === 3 ? 2.6 : 1.9, 0.84 * lifeScale);
    }

    // 2. Tier 2/3 inner counter-rotating ribbon helix
    if (tier >= 2 && this.wwInnerCount < MAX_WHIRLWINDS) {
      const idx = this.wwInnerCount++;
      TMP_POS.set(x, y, z);
      TMP_EULER.set(0, innerYaw, 0);
      TMP_QUAT.setFromEuler(TMP_EULER);
      TMP_SCALE.set(radius * 0.86 * lifeScale, height * 0.96 * lifeScale, radius * 0.86 * lifeScale);
      TMP_MAT4.compose(TMP_POS, TMP_QUAT, TMP_SCALE);
      this.whirlwindInnerMesh.setMatrixAt(idx, TMP_MAT4);

      const base = setHdrRgb(tier === 3 ? 0x36f2e2 : 0x52e8b4, 0.88);
      this.wwInnerBaseAttr.setXYZ(idx, base.r, base.g, base.b);
      const crest = setHdrRgb(tier === 3 ? 0xe0fffc : 0xc2ffe6, tier === 3 ? 2.10 : 1.65);
      this.wwInnerCrestAttr.setXYZ(idx, crest.r, crest.g, crest.b);
      this.wwInnerParamsAttr.setXYZ(idx, elapsed, tier === 3 ? -3.1 : -2.3, 0.78 * lifeScale);
    }

    // 3. Crisp ground updraft wind ring
    const ringCol = tier === 3 ? this.colCyanGlow : this.colEmeraldGlow;
    this.pushThinRing(
      x, y + 0.14 * lifeScale, z, 0, radius * 0.94 * lifeScale,
      ringCol.r, ringCol.g, ringCol.b, tier === 3 ? 0.54 : 0.48,
    );

    // 4. Orbiting fluttering Korok leaves & glowing Rito feathers via shared InstancedMeshes!
    const leafCount = tier === 3 ? 14 : tier === 2 ? 12 : 9;
    const leafBaseScale = (tier === 3 ? 0.48 : tier === 2 ? 0.38 : 0.32) * lifeScale;
    const cosO = Math.cos(leafOrbitYaw);
    const sinO = Math.sin(leafOrbitYaw);

    for (let i = 0; i < leafCount; i++) {
      const f = i / leafCount;
      const a = f * Math.PI * 4.2;
      const ly = (0.35 + f * (height - 0.35)) * lifeScale;
      const r = radius * (0.38 + f * 0.64) * lifeScale;
      const lx = Math.cos(a) * r;
      const lz = Math.sin(a) * r;
      // Rotate local (lx, lz) by leafOrbitYaw around Y
      const wx = x + lx * cosO + lz * sinO;
      const wz = z - lx * sinO + lz * cosO;

      TMP_POS.set(wx, y + ly, wz);
      TMP_EULER.set(0.5 + f * 1.1, leafOrbitYaw - a, 0.35);
      TMP_QUAT.setFromEuler(TMP_EULER);
      TMP_SCALE.set(leafBaseScale, leafBaseScale, leafBaseScale);
      TMP_MAT4.compose(TMP_POS, TMP_QUAT, TMP_SCALE);

      const useFeather = tier === 3 && i % 2 === 0;
      if (useFeather) {
        if (this.featherFrameCount < MAX_FEATHERS) {
          const idx = this.featherFrameCount++;
          const col = i % 4 === 0 ? this.colFeatherWhite : this.colFeatherTurq;
          this.featherMesh.setMatrixAt(idx, TMP_MAT4);
          this.featherColorAttr.setXYZW(idx, col.r, col.g, col.b, 1.0);
        }
      } else if (this.leafFrameCount < MAX_LEAVES) {
        const idx = this.leafFrameCount++;
        const col = i % 2 === 0 ? this.colLeafGreen : this.colLeafMint;
        this.leafMesh.setMatrixAt(idx, TMP_MAT4);
        this.leafColorAttr.setXYZW(idx, col.r, col.g, col.b, 1.0);
      }
    }
  }

  // ===========================================================================
  // 1. BROADSWORD / SKYWARD MASTER BLADE TRANSIENT VFX
  // ===========================================================================

  public spawnSwordAnticipation(
    origin: THREE.Vector3,
    angle: number,
    tier: WeaponTier,
    isSpin: boolean,
  ): void {
    const fwdX = Math.sin(angle);
    const fwdZ = Math.cos(angle);
    const offset = isSpin ? 0.25 : 0.72;
    const gx = origin.x + fwdX * offset;
    const gy = origin.y + 1.12;
    const gz = origin.z + fwdZ * offset;

    const glintHex = tier === 3 ? 0xfff088 : tier === 2 ? 0x80f8ff : 0x62eaff;
    const baseScale = (isSpin ? 1.55 : 1.15) * (tier === 3 ? 1.35 : tier === 2 ? 1.15 : 1.0);
    const c = setHdrRgb(glintHex, tier === 3 ? 2.6 : 2.2);

    const st = this.allocStar();
    st.age = 0;
    st.maxAge = 0.085;
    st.x = gx; st.y = gy; st.z = gz;
    st.vx = 0; st.vy = 0; st.vz = 0; st.dragY = 0;
    st.r = c.r; st.g = c.g; st.b = c.b;
    st.baseOpacity = 0.95;
    st.scaleX0 = baseScale; st.scaleY0 = baseScale * 0.72;
    st.scaleX1 = baseScale; st.scaleY1 = baseScale * 0.72;
    st.rot = 0; st.rotSpeed = 1.4 / 0.085;
    st.mode = 1;

    if (isSpin || tier >= 2) {
      const rc = setHdrRgb(tier === 3 ? 0xffe46b : 0x56f0ff, 1.9);
      const tr = this.allocThinRing();
      tr.age = 0; tr.maxAge = 0.085;
      tr.x = gx; tr.y = gy; tr.z = gz;
      tr.scale0 = isSpin ? 1.65 : 0.95;
      tr.scale1 = 0.18;
      tr.r = rc.r; tr.g = rc.g; tr.b = rc.b;
      tr.baseOpacity = 0.78;
      tr.easeOut = false;
    }
  }

  public spawnSwordSlash(
    origin: THREE.Vector3,
    angle: number,
    radius: number,
    evolved: boolean,
    isSpin: boolean,
    reverseSweep: boolean,
    tier: WeaponTier = evolved ? 3 : 1,
  ): void {
    const fillHex = tier === 3 ? 0xffe45c : tier === 2 ? 0x32d6ff : 0x2ec0ff;
    const edgeHex = tier === 3 ? 0xfff08a : tier === 2 ? 0x7df8ff : 0x6ceeff;
    const coreHex = tier === 3 ? 0xffffff : 0xdfffff;
    const edgeBoost = tier === 3 ? 2.15 : tier === 2 ? 1.92 : 1.72;
    const maxAge = isSpin ? 0.32 : 0.24;
    const startYaw = isSpin ? angle : angle + (reverseSweep ? 0.56 : -0.56);
    const sweepDelta = isSpin ? Math.PI * 1.55 : (reverseSweep ? -1.14 : 1.14);
    const rollZ = isSpin ? 0 : (reverseSweep ? -0.18 : 0.18);

    // Primary crescent ribbon
    const s1 = this.allocSlash();
    s1.isSpin = isSpin;
    s1.age = 0; s1.maxAge = maxAge;
    s1.x = origin.x; s1.y = origin.y + 1.05; s1.z = origin.z;
    s1.radius = radius;
    s1.startYaw = startYaw; s1.sweepDelta = sweepDelta; s1.rollZ = rollZ;
    s1.extraYawDelta = 0; s1.scaleMult = 1.0; s1.scaleStart = 0.86; s1.scaleGrow = 0.24;
    s1.progressMult = 1.0; s1.baseOpacity = isSpin ? 0.78 : 0.90;
    const f1 = setHdrRgb(fillHex, 0.74); s1.fillR = f1.r; s1.fillG = f1.g; s1.fillB = f1.b;
    const e1 = setHdrRgb(edgeHex, edgeBoost); s1.edgeR = e1.r; s1.edgeG = e1.g; s1.edgeB = e1.b;
    const c1 = setHdrRgb(coreHex, Math.min(3.1, edgeBoost * 1.25)); s1.coreR = c1.r; s1.coreG = c1.g; s1.coreB = c1.b;

    // Tier 2+: Twin layered crescent shimmer (restrained opacity on spin so hero center stays clear)
    if (tier >= 2) {
      const s2 = this.allocSlash();
      const boost2 = tier === 3 ? 2.15 : 1.80;
      s2.isSpin = isSpin;
      s2.age = 0; s2.maxAge = maxAge;
      s2.x = origin.x; s2.y = origin.y + 1.05 + (tier === 3 ? 0.14 : 0.08); s2.z = origin.z;
      s2.radius = radius;
      s2.startYaw = startYaw; s2.sweepDelta = sweepDelta; s2.rollZ = rollZ;
      s2.extraYawDelta = reverseSweep ? 0.14 : -0.14;
      s2.scaleMult = tier === 3 ? 1.12 : 1.07;
      s2.scaleStart = 0.82; s2.scaleGrow = 0.30;
      s2.progressMult = 1.08;
      s2.baseOpacity = isSpin ? (tier === 3 ? 0.56 : 0.48) : (tier === 3 ? 0.78 : 0.64);
      const f2 = setHdrRgb(tier === 3 ? 0x38e4ff : 0x52f2ff, 0.78); s2.fillR = f2.r; s2.fillG = f2.g; s2.fillB = f2.b;
      const e2 = setHdrRgb(tier === 3 ? 0x8efaff : 0xc0fbff, boost2); s2.edgeR = e2.r; s2.edgeG = e2.g; s2.edgeB = e2.b;
      const c2 = setHdrRgb(0xffffff, Math.min(3.1, boost2 * 1.25)); s2.coreR = c2.r; s2.coreG = c2.g; s2.coreB = c2.b;
    }

    // Crisp directional impact spark streak at leading tip
    const midYaw = startYaw + sweepDelta * 0.45;
    const tipCol = setHdrRgb(tier === 3 ? 0xfff088 : 0x9cf8ff, tier === 3 ? 2.5 : 2.1);
    const tip = this.allocStar();
    tip.age = 0; tip.maxAge = maxAge * 0.65;
    tip.x = origin.x + Math.sin(midYaw) * radius * 0.96;
    tip.y = origin.y + 1.11;
    tip.z = origin.z + Math.cos(midYaw) * radius * 0.96;
    tip.vx = Math.cos(midYaw) * (reverseSweep ? -3.0 : 3.0);
    tip.vy = 0.2;
    tip.vz = -Math.sin(midYaw) * (reverseSweep ? -3.0 : 3.0);
    tip.dragY = 0;
    tip.r = tipCol.r; tip.g = tipCol.g; tip.b = tipCol.b;
    tip.baseOpacity = 0.95;
    tip.scaleX0 = (tier === 3 ? 1.55 : 1.15) * 0.6;
    tip.scaleY0 = tier === 3 ? 0.55 : 0.42;
    tip.scaleX1 = (tier === 3 ? 1.55 : 1.15) * 1.3;
    tip.scaleY1 = (tier === 3 ? 0.55 : 0.42) * 0.5;
    tip.rot = 0; tip.rotSpeed = 0;
    tip.mode = 2;

    // Aftermath: drifting sword-edge embers/motes along the swept arc (1 shared InstancedMesh!)
    const moteCount = isSpin ? 8 : tier === 3 ? 8 : tier === 2 ? 6 : 4;
    const mc = setHdrRgb(tier === 3 ? 0xffe46b : 0x70f4ff, tier === 3 ? 2.1 : 1.7);
    const span = isSpin ? Math.PI * 2 : Math.PI * 0.82;
    for (let i = 0; i < moteCount; i++) {
      const frac = moteCount > 1 ? i / (moteCount - 1) - 0.5 : 0;
      const a = angle + frac * span + rngRange(-0.12, 0.12);
      const r = radius * rngRange(0.72, 1.02);
      const sc = rngRange(0.24, 0.44) * (tier === 3 ? 1.25 : 1.0);
      const m = this.allocStar();
      m.age = 0; m.maxAge = 0.38;
      m.x = origin.x + Math.sin(a) * r;
      m.y = origin.y + 0.9 + rngRange(-0.18, 0.32);
      m.z = origin.z + Math.cos(a) * r;
      m.vx = Math.sin(a) * rngRange(0.5, 1.4);
      m.vy = rngRange(0.7, 1.7);
      m.vz = Math.cos(a) * rngRange(0.5, 1.4);
      m.dragY = 2.2;
      m.r = mc.r; m.g = mc.g; m.b = mc.b;
      m.baseOpacity = 0.85;
      m.scaleX0 = sc; m.scaleY0 = sc;
      m.scaleX1 = sc * 0.35; m.scaleY1 = sc * 0.35;
      m.rot = 0; m.rotSpeed = 0;
      m.mode = 0;
    }

    // Ground-skimming wind dust wisps whipped up along the swept blade arc
    const dustCount = isSpin ? 5 : 3;
    const dustColor = tier === 3 ? 0xe8d9b8 : 0xbdd6d4;
    TMP_COLOR.setHex(dustColor);
    for (let i = 0; i < dustCount; i++) {
      const frac = dustCount > 1 ? i / (dustCount - 1) - 0.5 : 0;
      const a = angle + frac * span * 0.9;
      const r = radius * rngRange(0.76, 1.04);
      const sm = this.allocSmoke();
      sm.age = 0; sm.maxAge = 0.42; sm.delay = 0;
      sm.x = origin.x + Math.sin(a) * r;
      sm.y = origin.y + 0.16;
      sm.z = origin.z + Math.cos(a) * r;
      sm.vx = Math.sin(a) * rngRange(1.4, 2.6);
      sm.vy = rngRange(0.28, 0.72);
      sm.vz = Math.cos(a) * rngRange(1.4, 2.6);
      sm.dragXZ = 3.2; sm.dragY = 2.0; sm.liftY = 0.15;
      sm.r = TMP_COLOR.r; sm.g = TMP_COLOR.g; sm.b = TMP_COLOR.b;
      sm.peakOpacity = 0.38;
      sm.startScale = 0.36; sm.endScale = 0.92;
      sm.rot = rngRange(0, Math.PI * 2);
      sm.rotSpeed = rngRange(-1.8, 1.8);
      sm.fadeMode = 0;
    }
  }

  // ===========================================================================
  // 2. BOOMERANG / GALE CHAKRAM TRANSIENT VFX
  // ===========================================================================

  public spawnBoomerangThrowGlint(origin: THREE.Vector3, angle: number, tier: WeaponTier): void {
    const c = setHdrRgb(tier === 3 ? 0xffe46b : tier === 2 ? 0x62f2ff : 0x68ffb6, 2.2);
    const baseS = tier === 3 ? 1.55 : 1.15;
    const st = this.allocStar();
    st.age = 0; st.maxAge = 0.14;
    st.x = origin.x + Math.sin(angle) * 0.65;
    st.y = origin.y + 1.12;
    st.z = origin.z + Math.cos(angle) * 0.65;
    st.vx = 0; st.vy = 0; st.vz = 0; st.dragY = 0;
    st.r = c.r; st.g = c.g; st.b = c.b;
    st.baseOpacity = 0.92;
    st.scaleX0 = baseS * 0.65; st.scaleY0 = baseS * 0.65;
    st.scaleX1 = baseS * 0.80; st.scaleY1 = baseS * 0.80;
    st.rot = 0; st.rotSpeed = 2.2 / 0.14;
    st.mode = 0;
  }

  public spawnBoomerangCatchFlash(origin: THREE.Vector3, tier: WeaponTier): void {
    const ringHex = tier === 3 ? 0xffe060 : tier === 2 ? 0x52f2ff : 0x58ffb4;
    const rc = setHdrRgb(ringHex, 1.95);
    const tr = this.allocThinRing();
    tr.age = 0; tr.maxAge = 0.20;
    tr.x = origin.x; tr.y = origin.y + 1.05; tr.z = origin.z;
    tr.scale0 = 0.35;
    tr.scale1 = 0.35 + (tier === 3 ? 1.65 : 1.15);
    tr.r = rc.r; tr.g = rc.g; tr.b = rc.b;
    tr.baseOpacity = 0.85;
    tr.easeOut = true;

    const gc = setHdrRgb(ringHex, 2.1);
    const gs = tier === 3 ? 1.3 : 0.95;
    const st = this.allocStar();
    st.age = 0; st.maxAge = 0.20;
    st.x = origin.x; st.y = origin.y + 1.05; st.z = origin.z;
    st.vx = 0; st.vy = 0; st.vz = 0; st.dragY = 0;
    st.r = gc.r; st.g = gc.g; st.b = gc.b;
    st.baseOpacity = 0.90;
    st.scaleX0 = gs; st.scaleY0 = gs;
    st.scaleX1 = gs * 0.3; st.scaleY1 = gs * 0.3;
    st.rot = 0; st.rotSpeed = 0;
    st.mode = 2;
  }

  // ===========================================================================
  // 3. SHEIKAH BOMB / ANCIENT CORE DETONATION & AFTERMATH
  // ===========================================================================

  public spawnBombPrimeSuction(center: THREE.Vector3, radius: number, tier: WeaponTier): void {
    const col = setHdrRgb(tier === 3 ? 0xffb848 : 0x5ef4ff, 2.4);
    for (let i = 0; i < 2; i++) {
      const a = rngRange(0, Math.PI * 2);
      const dist = radius * rngRange(0.65, 1.02);
      const st = this.allocStar();
      st.age = 0; st.maxAge = 0.22;
      st.x = center.x + Math.cos(a) * dist;
      st.y = center.y + rngRange(0.25, 0.75);
      st.z = center.z + Math.sin(a) * dist;
      const spd = dist / 0.22;
      st.vx = -Math.cos(a) * spd;
      st.vy = (center.y + 0.36 - st.y) / 0.22;
      st.vz = -Math.sin(a) * spd;
      st.dragY = 0;
      st.r = col.r; st.g = col.g; st.b = col.b;
      st.baseOpacity = 0.85;
      st.scaleX0 = 0.42; st.scaleY0 = 0.16;
      st.scaleX1 = 0.18; st.scaleY1 = 0.10;
      st.rot = a; st.rotSpeed = 0;
      st.mode = 2;
    }
  }

  public spawnBombExplosion(
    center: THREE.Vector3,
    radius: number,
    evolved: boolean,
    tier: WeaponTier = evolved ? 3 : 1,
  ): void {
    this.lightPool?.spawnFlash(
      center.x, center.y + 1.0, center.z,
      tier === 3 ? 0xff7824 : 0x38e8ff,
      tier === 3 ? 16 : 11,
      tier === 3 ? 16 : 13,
      0.36,
    );
    this.onShockwave?.(center, tier === 3 ? 0.95 : 0.62, 0.36);
    if (tier === 3) {
      this.onHeatHaze?.(center, 0.90, 0.75);
    }
    // 1a. Blazing incandescent core sphere
    {
      const c = setHdrRgb(tier === 3 ? 0xfff6d2 : 0xe4ffff, tier === 3 ? 2.95 : 2.65);
      const cs = this.allocCoreSphere();
      cs.isPlasma = false;
      cs.age = 0; cs.maxAge = 0.25;
      cs.x = center.x; cs.y = center.y + 0.55; cs.z = center.z;
      cs.r0 = 0.35; cs.r1 = 0.35 + radius * 0.56;
      cs.ySquash = 0.88;
      cs.r = c.r; cs.g = c.g; cs.b = c.b;
      cs.baseOpacity = 1.0; cs.fadeMult = 1.22;
    }

    // 1b. Inner plasma mantle dome
    {
      const c = setHdrRgb(tier === 3 ? 0xff6e1a : 0x2ed8ff, tier === 3 ? 2.35 : 1.95);
      const pd = this.allocCoreSphere();
      pd.isPlasma = true;
      pd.age = 0; pd.maxAge = 0.37;
      pd.x = center.x; pd.y = center.y + 0.25; pd.z = center.z;
      pd.r0 = 0.45; pd.r1 = 0.45 + radius * 0.92;
      pd.ySquash = 0.76;
      pd.r = c.r; pd.g = c.g; pd.b = c.b;
      pd.baseOpacity = 0.36; pd.fadeMult = 1.05;
    }

    // 1c. Impact star-glint cross flare
    {
      const c = setHdrRgb(tier === 3 ? 0xffd27a : 0xb8fbff, 2.85);
      const st = this.allocStar();
      st.age = 0; st.maxAge = 0.23;
      st.x = center.x; st.y = center.y + 0.65; st.z = center.z;
      st.vx = 0; st.vy = 0; st.vz = 0; st.dragY = 0;
      st.r = c.r; st.g = c.g; st.b = c.b;
      st.baseOpacity = 1.0;
      st.scaleX0 = radius * 1.2; st.scaleY0 = radius * 1.2;
      st.scaleX1 = radius * 1.35; st.scaleY1 = radius * 1.35;
      st.rot = 0; st.rotSpeed = 1.6;
      st.mode = 4;
    }

    // 2a. Primary eroded expanding ground shockwave ring
    this.emitShockwave(
      center.x, center.y + 0.18, center.z, radius * 1.18, 0.40, 0,
      tier === 3 ? 0xff7020 : 0x26d8ff, tier === 3 ? 2.15 : 1.95,
      tier === 3 ? 0xfff4c2 : 0xe8ffff, 2.85,
      0.96, 0.16, 2.4,
    );

    // 2b. Tier 2+: Secondary staggered outer shockwave ring
    if (tier >= 2) {
      this.emitShockwave(
        center.x, center.y + 0.22, center.z, radius * 1.38, 0.44, 0.08,
        tier === 3 ? 0x38eeff : 0x70f8ff, 2.05,
        0xffffff, 2.60,
        0.88, 0.11, 2.2,
      );
    }

    // 3. Rising stylized BotW cel-combustion soot billows & incandescent inner puffs (ref-011!)
    const puffCount = tier === 3 ? 11 : tier === 2 ? 9 : 7;
    for (let i = 0; i < puffCount; i++) {
      const a = (i / puffCount) * Math.PI * 2 + rngRange(-0.24, 0.24);
      const radialDist = radius * rngRange(0.14, 0.52);
      const isWarmCorePuff = i % 3 === 0;
      const puffHex =
        tier === 3
          ? isWarmCorePuff ? 0xff9230 : 0x2a2934
          : isWarmCorePuff ? 0x6ef4ff : 0x263547;
      TMP_COLOR.setHex(puffHex);

      const sm = this.allocSmoke();
      sm.age = 0; sm.maxAge = 0.82; sm.delay = rngRange(0.0, 0.05);
      sm.x = center.x + Math.cos(a) * radialDist;
      sm.y = center.y + 0.36 + rngRange(0.0, 0.42);
      sm.z = center.z + Math.sin(a) * radialDist;
      sm.vx = Math.cos(a) * radius * rngRange(0.42, 0.88);
      sm.vy = rngRange(1.8, 3.5);
      sm.vz = Math.sin(a) * radius * rngRange(0.42, 0.88);
      sm.dragXZ = 2.7; sm.dragY = 1.5; sm.liftY = 0.45;
      sm.r = TMP_COLOR.r; sm.g = TMP_COLOR.g; sm.b = TMP_COLOR.b;
      sm.peakOpacity = isWarmCorePuff ? 0.62 : 0.56;
      sm.startScale = radius * rngRange(0.26, 0.40);
      sm.endScale = radius * rngRange(0.62, 0.88);
      sm.rot = rngRange(0, Math.PI * 2);
      sm.rotSpeed = rngRange(-1.1, 1.1);
      sm.fadeMode = 0;
    }

    // 4. Flying HDR rune shards (via InstancedMesh!)
    const sc = setHdrRgb(tier === 3 ? 0xffa040 : 0x62f6ff, 2.2);
    const shardCount = tier === 3 ? 10 : 7;
    for (let i = 0; i < shardCount; i++) {
      const a = (i / shardCount) * Math.PI * 2 + rngRange(-0.25, 0.25);
      const s = rngRange(0.12, 0.22);
      const sh = this.allocShard();
      sh.age = 0; sh.maxAge = 0.56;
      sh.x = center.x + Math.cos(a) * 0.3;
      sh.y = center.y + 0.4;
      sh.z = center.z + Math.sin(a) * 0.3;
      sh.vx = Math.cos(a) * radius * rngRange(1.2, 2.1);
      sh.vy = rngRange(4.2, 7.2);
      sh.vz = Math.sin(a) * radius * rngRange(1.2, 2.1);
      sh.gravity = 14.0;
      sh.sx = s * 0.7; sh.sy = s * 1.9; sh.sz = s * 0.7;
      sh.rx = 0; sh.ry = 0; sh.rz = 0;
      sh.spinX = 9.0; sh.spinZ = 7.5;
      sh.r = sc.r; sh.g = sc.g; sh.b = sc.b;
      sh.baseOpacity = 0.95;
      sh.shrinkRate = 0;
      sh.minY = center.y + 0.05;
    }

    // 5. Aftermath: dark char backing + cooling Voronoi ember cracks + Sheikah rune scorch seal
    const ch = this.allocCharDecal();
    ch.age = 0; ch.maxAge = 1.45;
    ch.x = center.x; ch.y = center.y + 0.11; ch.z = center.z;
    ch.scale = radius * 0.84;
    ch.baseOpacity = 0.62;
    ch.isFire = tier === 3;

    const rc = setHdrRgb(tier === 3 ? 0xff7c28 : 0x38e4ff, 1.75);
    const rd = this.allocRuneDecal();
    rd.age = 0; rd.maxAge = 1.35;
    rd.x = center.x; rd.y = center.y + 0.14; rd.z = center.z;
    rd.yaw = rngRange(0, Math.PI * 2);
    rd.rotSpeed = 0;
    rd.scale0 = radius * 0.76; rd.scale1 = radius * 0.76;
    rd.r = rc.r; rd.g = rc.g; rd.b = rc.b;
    rd.baseOpacity = 0.72;
    rd.mode = 0;

    const ec = setHdrRgb(tier === 3 ? 0xffa642 : 0x6ef4ff, 2.0);
    const emberCount = tier === 3 ? 8 : 6;
    for (let i = 0; i < emberCount; i++) {
      const a = rngRange(0, Math.PI * 2);
      const r = radius * rngRange(0.1, 0.58);
      const esc = rngRange(0.20, 0.36);
      const em = this.allocStar();
      em.age = 0; em.maxAge = 1.35;
      em.x = center.x + Math.cos(a) * r;
      em.y = center.y + rngRange(0.23, 0.61);
      em.z = center.z + Math.sin(a) * r;
      em.vx = rngRange(-0.55, 0.55);
      em.vy = rngRange(0.85, 1.85);
      em.vz = rngRange(-0.55, 0.55);
      em.dragY = 0;
      em.r = ec.r; em.g = ec.g; em.b = ec.b;
      em.baseOpacity = 0.88;
      em.scaleX0 = esc; em.scaleY0 = esc;
      em.scaleX1 = esc * 0.45; em.scaleY1 = esc * 0.45;
      em.rot = 0; em.rotSpeed = 0;
      em.mode = 0;
    }
  }

  // ===========================================================================
  // 4. ORBITER / GUARDIAN SENTINEL ARCS & IMPACT SPARKS
  // ===========================================================================

  public spawnGuardianArc(fromPos: THREE.Vector3, toPos: THREE.Vector3): void {
    SCRATCH_ARC_P1.addVectors(fromPos, toPos).multiplyScalar(0.5);
    SCRATCH_ARC_P1.x += rngRange(-0.35, 0.35);
    SCRATCH_ARC_P1.y += rngRange(0.18, 0.45);
    SCRATCH_ARC_P1.z += rngRange(-0.35, 0.35);

    const coreCol = setHdrRgb(0x64f8ff, 2.35);
    const cr = coreCol.r; const cg = coreCol.g; const cb = coreCol.b;
    const outCol = setHdrRgb(0xff7e28, 1.90);
    const or = outCol.r; const og = outCol.g; const ob = outCol.b;

    this.emitBoltPair(fromPos, SCRATCH_ARC_P1, 0.06, 0.14, 0.18, cr, cg, cb, 0.96, or, og, ob, 0.78, 0);
    this.emitBoltPair(SCRATCH_ARC_P1, toPos, 0.06, 0.14, 0.18, cr, cg, cb, 0.96, or, og, ob, 0.78, 0);

    const fc = setHdrRgb(0xffaa44, 2.3);
    const st = this.allocStar();
    st.age = 0; st.maxAge = 0.18;
    st.x = toPos.x; st.y = toPos.y; st.z = toPos.z;
    st.vx = 0; st.vy = 0; st.vz = 0; st.dragY = 0;
    st.r = fc.r; st.g = fc.g; st.b = fc.b;
    st.baseOpacity = 0.95;
    st.scaleX0 = 0.85 * 0.7; st.scaleY0 = 0.85 * 0.7;
    st.scaleX1 = 0.85 * 1.3; st.scaleY1 = 0.85 * 1.3;
    st.rot = 0; st.rotSpeed = 0;
    st.mode = 0;
  }

  public spawnOrbiterImpactSpark(pos: THREE.Vector3, tier: WeaponTier): void {
    const colorHex = tier === 3 ? 0xffaa38 : tier === 2 ? 0x62f4ff : 0x48dcff;
    this.spawnHitSpark(pos, colorHex, tier === 3);
  }

  // ===========================================================================
  // 5. LIGHTNING / URBOSA'S FURY TRANSIENT VFX
  // ===========================================================================

  public spawnLightningAnticipation(
    targetPos: THREE.Vector3,
    radius: number,
    tier: WeaponTier,
    duration = 0.10,
  ): void {
    const dur = Math.max(0.08, duration);
    const rc = setHdrRgb(tier === 3 ? 0xffe052 : 0x56f0ff, 1.95);
    const rd = this.allocRuneDecal();
    rd.age = 0; rd.maxAge = dur;
    rd.x = targetPos.x; rd.y = targetPos.y + 0.14; rd.z = targetPos.z;
    rd.yaw = 0; rd.rotSpeed = 7.5;
    rd.scale0 = radius * 1.05; rd.scale1 = radius * 0.77;
    rd.r = rc.r; rd.g = rc.g; rd.b = rc.b;
    rd.baseOpacity = 1.0;
    rd.mode = 1;

    // Vertical pre-charge pilot leader cylinder
    const lc = setHdrRgb(tier === 3 ? 0xd8a4ff : 0x9cf8ff, 2.15);
    const b = this.allocBolt();
    b.isGlow = true;
    b.age = 0; b.maxAge = dur;
    b.x = targetPos.x; b.y = targetPos.y + 7.14; b.z = targetPos.z;
    b.qx = 0; b.qy = 0; b.qz = 0; b.qw = 1;
    b.radius0 = (tier === 3 ? 0.12 : 0.07) * 0.7;
    b.radius1 = (tier === 3 ? 0.12 : 0.07) * 1.5;
    b.length = 14.0;
    b.r = lc.r; b.g = lc.g; b.b = lc.b;
    b.baseOpacity = 0.9; b.fadeMult = -0.5; // ramps up
    b.flickerFreq = 75; b.flickerThresh = -0.2; b.flickerLow = 0.25;

    // Ground anticipation spark
    const sc = setHdrRgb(tier === 3 ? 0xffe46b : 0x8ef8ff, 2.2);
    const st = this.allocStar();
    st.age = 0; st.maxAge = dur;
    st.x = targetPos.x; st.y = targetPos.y + 0.46; st.z = targetPos.z;
    st.vx = 0; st.vy = 0; st.vz = 0; st.dragY = 0;
    st.r = sc.r; st.g = sc.g; st.b = sc.b;
    st.baseOpacity = 0.95;
    st.scaleX0 = 0.5; st.scaleY0 = 0.5;
    st.scaleX1 = 1.6; st.scaleY1 = 1.6;
    st.rot = 0; st.rotSpeed = 0;
    st.mode = 4;
  }

  public spawnLightningBolt(
    targetPos: THREE.Vector3,
    radius: number,
    evolved: boolean,
    tier: WeaponTier = evolved ? 3 : 1,
  ): void {
    const coreHex = tier === 3 ? 0xfff7cc : 0xfff8d8;
    const outerHex = tier === 3 ? 0xb868ff : tier === 2 ? 0x7c8eff : 0x4ae8ff;
    const ringOuterHex = tier === 3 ? 0xa65eff : 0x3ce2ff;
    const ringCoreHex = tier === 3 ? 0xffe860 : 0xfff4b0;
    const maxAge = tier === 3 ? 0.44 : 0.34;

    const cc = setHdrRgb(coreHex, tier === 3 ? 2.85 : 2.50);
    const cr = cc.r; const cg = cc.g; const cb = cc.b;
    const oc = setHdrRgb(outerHex, tier === 3 ? 2.15 : 1.85);
    const or = oc.r; const og = oc.g; const ob = oc.b;

    const segments = 9;
    const skyHeight = 15.0;
    for (let i = 0; i <= segments; i++) {
      const f = i / segments;
      const jitter = i === 0 || i === segments ? 0 : (1 - f * 0.45) * 1.05;
      SCRATCH_BOLT_PTS[i].set(
        targetPos.x + rngRange(-jitter, jitter),
        targetPos.y + skyHeight * (1 - f),
        targetPos.z + rngRange(-jitter, jitter),
      );
    }

    const coreW = tier === 3 ? 0.24 : tier === 2 ? 0.16 : 0.13;
    const outerW = tier === 3 ? 0.56 : tier === 2 ? 0.38 : 0.30;
    for (let i = 0; i < segments; i++) {
      this.emitBoltPair(
        SCRATCH_BOLT_PTS[i], SCRATCH_BOLT_PTS[i + 1],
        coreW, outerW, maxAge, cr, cg, cb, 1.0, or, og, ob, 0.50, 90,
      );
    }

    // Forked secondary side bolts
    const forkCount = tier === 3 ? 4 : tier === 2 ? 2 : 1;
    for (let f = 0; f < forkCount; f++) {
      const startIdx = Math.min(segments - 2, Math.max(2, Math.floor(rngRange(2, segments - 2))));
      const forkStart = SCRATCH_BOLT_PTS[startIdx];
      const ang = (f / Math.max(1, forkCount)) * Math.PI * 2 + rngRange(-0.4, 0.4);
      const reach = radius * rngRange(0.42, 0.85);
      SCRATCH_FORK_MID.set(
        forkStart.x + Math.cos(ang) * reach * 0.55 + rngRange(-0.4, 0.4),
        (forkStart.y + targetPos.y) * 0.52,
        forkStart.z + Math.sin(ang) * reach * 0.55 + rngRange(-0.4, 0.4),
      );
      SCRATCH_FORK_END.set(
        targetPos.x + Math.cos(ang) * reach,
        targetPos.y + (f === 0 && tier === 1 ? 1.8 : 0.12),
        targetPos.z + Math.sin(ang) * reach,
      );
      this.emitBoltPair(
        forkStart, SCRATCH_FORK_MID,
        coreW * 0.55, outerW * 0.58, maxAge, cr, cg, cb, 1.0, or, og, ob, 0.50, 90,
      );
      this.emitBoltPair(
        SCRATCH_FORK_MID, SCRATCH_FORK_END,
        coreW * 0.42, outerW * 0.48, maxAge, cr, cg, cb, 1.0, or, og, ob, 0.50, 90,
      );
    }

    // Tier 3 (Urbosa's Fury): Royal gold-violet vertical storm pillar shell
    if (tier === 3) {
      const pc = setHdrRgb(0xffd84a, 1.95);
      const pillar = this.allocBolt();
      pillar.isGlow = true;
      pillar.age = 0; pillar.maxAge = maxAge;
      pillar.x = targetPos.x; pillar.y = targetPos.y + 7.5; pillar.z = targetPos.z;
      pillar.qx = 0; pillar.qy = 0; pillar.qz = 0; pillar.qw = 1;
      pillar.radius0 = radius * 0.14;
      pillar.radius1 = radius * 0.25;
      pillar.length = 15.0;
      pillar.r = pc.r; pillar.g = pc.g; pillar.b = pc.b;
      pillar.baseOpacity = 0.26; pillar.fadeMult = 1.35;
      pillar.flickerFreq = 0; pillar.flickerThresh = -2; pillar.flickerLow = 1;
    }

    // Ground impact star-flare (restrained HDR + radius so stacked lightning never white-outs the hero)
    const fc = setHdrRgb(tier === 3 ? 0xffe86b : 0xfff4b0, 1.85);
    const flare = this.allocStar();
    flare.age = 0; flare.maxAge = maxAge * 0.45;
    flare.x = targetPos.x; flare.y = targetPos.y + 0.55; flare.z = targetPos.z;
    flare.vx = 0; flare.vy = 0; flare.vz = 0; flare.dragY = 0;
    flare.r = fc.r; flare.g = fc.g; flare.b = fc.b;
    flare.baseOpacity = 0.78;
    const fBase = radius * (tier === 3 ? 0.96 : 0.78);
    flare.scaleX0 = fBase * 0.65; flare.scaleY0 = fBase * 0.65;
    flare.scaleX1 = fBase * 1.12; flare.scaleY1 = fBase * 1.12;
    flare.rot = 0; flare.rotSpeed = 3.0;
    flare.mode = 4;

    // Expanding electric crackle shockwave ring + ground flash + scorch seal
    this.lightPool?.spawnFlash(
      targetPos.x, targetPos.y + 1.4, targetPos.z,
      tier === 3 ? 0xc070ff : 0x70f0ff,
      tier === 3 ? 17 : 12,
      16,
      0.32,
    );
    this.onShockwave?.(targetPos, tier === 3 ? 0.88 : 0.55, 0.32);

    const scChar = this.allocCharDecal();
    scChar.age = 0; scChar.maxAge = 0.95;
    scChar.x = targetPos.x; scChar.y = targetPos.y + 0.11; scChar.z = targetPos.z;
    scChar.scale = radius * 0.56;
    scChar.baseOpacity = 0.48;
    scChar.isFire = false;

    this.emitShockwave(
      targetPos.x, targetPos.y + 0.16, targetPos.z, radius * 1.15, maxAge, 0,
      ringOuterHex, 2.05, ringCoreHex, 2.75, 0.94, 0.14, 2.2,
    );

    // Aftermath: lingering ground spark crackles & rising ion wisps
    const crackleCol = setHdrRgb(tier === 3 ? 0xffe060 : 0x70f4ff, 2.2);
    const count = tier === 3 ? 6 : 4;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rngRange(-0.3, 0.3);
      const r = radius * rngRange(0.22, 0.72);
      const sc = rngRange(0.32, 0.56);
      const sp = this.allocStar();
      sp.age = 0; sp.maxAge = 0.48;
      sp.hopBaseX = targetPos.x + Math.cos(a) * r;
      sp.x = sp.hopBaseX;
      sp.y = targetPos.y + 0.34;
      sp.z = targetPos.z + Math.sin(a) * r;
      sp.vx = 0; sp.vy = 0; sp.vz = 0; sp.dragY = 0;
      sp.r = crackleCol.r; sp.g = crackleCol.g; sp.b = crackleCol.b;
      sp.baseOpacity = 0.90;
      sp.scaleX0 = sc; sp.scaleY0 = sc; sp.scaleX1 = sc; sp.scaleY1 = sc;
      sp.rot = 0; sp.rotSpeed = 0;
      sp.mode = 3;
      sp.hopPhase = rngRange(0, 12);
    }

    TMP_COLOR.setHex(tier === 3 ? 0x9c78c8 : 0x628ea8);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + rngRange(-0.4, 0.4);
      const r = radius * rngRange(0.08, 0.35);
      const w = this.allocSmoke();
      w.age = 0; w.maxAge = 0.48; w.delay = 0;
      w.x = targetPos.x + Math.cos(a) * r;
      w.y = targetPos.y + 0.40;
      w.z = targetPos.z + Math.sin(a) * r;
      w.vx = 0; w.vy = rngRange(1.2, 2.0); w.vz = 0;
      w.dragXZ = 0; w.dragY = 0; w.liftY = 0;
      w.r = TMP_COLOR.r; w.g = TMP_COLOR.g; w.b = TMP_COLOR.b;
      w.peakOpacity = 0.34;
      w.startScale = radius * 0.32;
      w.endScale = radius * 0.66;
      w.rot = rngRange(0, Math.PI * 2); w.rotSpeed = 0.4;
      w.fadeMode = 1;
    }
  }

  public spawnChainArc(
    fromPos: THREE.Vector3,
    toPos: THREE.Vector3,
    evolved: boolean,
    tier: WeaponTier = evolved ? 3 : 1,
  ): void {
    const cc = setHdrRgb(tier === 3 ? 0xfff08a : 0xdcffff, 2.35);
    const cr = cc.r; const cg = cc.g; const cb = cc.b;
    const oc = setHdrRgb(tier === 3 ? 0xb462ff : 0x52e8ff, 1.95);
    const or = oc.r; const og = oc.g; const ob = oc.b;

    SCRATCH_ARC_P1.lerpVectors(fromPos, toPos, 0.33);
    SCRATCH_ARC_P1.x += rngRange(-0.45, 0.45);
    SCRATCH_ARC_P1.y += rngRange(0.25, 0.65);
    SCRATCH_ARC_P1.z += rngRange(-0.45, 0.45);

    SCRATCH_ARC_P2.lerpVectors(fromPos, toPos, 0.67);
    SCRATCH_ARC_P2.x += rngRange(-0.45, 0.45);
    SCRATCH_ARC_P2.y += rngRange(0.20, 0.60);
    SCRATCH_ARC_P2.z += rngRange(-0.45, 0.45);

    const cw = tier === 3 ? 0.11 : 0.075;
    const ow = tier === 3 ? 0.24 : 0.16;
    this.emitBoltPair(fromPos, SCRATCH_ARC_P1, cw, ow, 0.24, cr, cg, cb, 0.96, or, og, ob, 0.62, 0);
    this.emitBoltPair(SCRATCH_ARC_P1, SCRATCH_ARC_P2, cw, ow, 0.24, cr, cg, cb, 0.96, or, og, ob, 0.62, 0);
    this.emitBoltPair(SCRATCH_ARC_P2, toPos, cw, ow, 0.24, cr, cg, cb, 0.96, or, og, ob, 0.62, 0);

    if (tier === 3) {
      SCRATCH_ARC_BRANCH.set(
        SCRATCH_ARC_P1.x + rngRange(-1.1, 1.1),
        SCRATCH_ARC_P1.y + rngRange(-0.3, 0.8),
        SCRATCH_ARC_P1.z + rngRange(-1.1, 1.1),
      );
      this.emitBoltPair(SCRATCH_ARC_P1, SCRATCH_ARC_BRANCH, cw * 0.55, ow * 0.55, 0.24, cr, cg, cb, 0.96, or, og, ob, 0.62, 0);
    }

    const gc = setHdrRgb(tier === 3 ? 0xffe46b : 0x8ef8ff, 2.3);
    const gs = tier === 3 ? 1.05 : 0.72;
    const st = this.allocStar();
    st.age = 0; st.maxAge = 0.24;
    st.x = toPos.x; st.y = toPos.y; st.z = toPos.z;
    st.vx = 0; st.vy = 0; st.vz = 0; st.dragY = 0;
    st.r = gc.r; st.g = gc.g; st.b = gc.b;
    st.baseOpacity = 0.95;
    st.scaleX0 = gs; st.scaleY0 = gs; st.scaleX1 = gs; st.scaleY1 = gs;
    st.rot = 0; st.rotSpeed = 0;
    st.mode = 0;
  }

  // ===========================================================================
  // 6. WHIRLWIND / REVALI'S TEMPEST TRANSIENT VFX
  // ===========================================================================

  public spawnWhirlwindUpdraft(origin: THREE.Vector3, radius: number, tier: WeaponTier): void {
    this.emitShockwave(
      origin.x, origin.y + 0.14, origin.z, radius * 1.12, 0.28, 0,
      tier === 3 ? 0x26f0d2 : 0x48e08e, 1.75,
      tier === 3 ? 0xc2fff4 : 0xb4ffda, 2.2,
      0.85, 0.16, 1.0,
    );
  }

  public spawnWhirlwindAftermath(center: THREE.Vector3, radius: number, tier: WeaponTier): void {
    TMP_COLOR.setHex(tier === 3 ? 0x8efcf0 : 0x9cf0be);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + rngRange(-0.3, 0.3);
      const w = this.allocSmoke();
      w.age = 0; w.maxAge = 0.48; w.delay = 0;
      w.x = center.x + Math.cos(a) * radius * 0.4;
      w.y = center.y + rngRange(0.4, 1.4);
      w.z = center.z + Math.sin(a) * radius * 0.4;
      w.vx = Math.cos(a) * radius * 0.85;
      w.vy = rngRange(0.8, 1.6);
      w.vz = Math.sin(a) * radius * 0.85;
      w.dragXZ = 0; w.dragY = 0; w.liftY = 0;
      w.r = TMP_COLOR.r; w.g = TMP_COLOR.g; w.b = TMP_COLOR.b;
      w.peakOpacity = 0.36;
      w.startScale = radius * 0.45;
      w.endScale = radius * 1.00;
      w.rot = rngRange(0, Math.PI * 2); w.rotSpeed = 0.5;
      w.fadeMode = 1;
    }

    const leafCount = tier === 3 ? 6 : 4;
    for (let i = 0; i < leafCount; i++) {
      const a = (i / leafCount) * Math.PI * 2 + rngRange(-0.4, 0.4);
      const useFeather = tier === 3 && i % 2 === 0;
      const col = useFeather ? this.colFeatherTurq : this.colLeafMint;
      const lf = this.allocLeaf();
      lf.isFeather = useFeather;
      lf.age = 0; lf.maxAge = 0.48;
      lf.x = center.x + Math.cos(a) * radius * 0.5;
      lf.y = center.y + rngRange(0.5, 2.0);
      lf.z = center.z + Math.sin(a) * radius * 0.5;
      lf.vx = Math.cos(a) * radius * 1.15;
      lf.vy = rngRange(0.4, 1.3);
      lf.vz = Math.sin(a) * radius * 1.15;
      lf.rx = 0; lf.ry = -a; lf.rz = 0;
      lf.spin = rngRange(-6, 6);
      lf.baseScale = tier === 3 ? 0.42 : 0.32;
      lf.r = col.r; lf.g = col.g; lf.b = col.b;
    }
  }

  // ===========================================================================
  // UNIVERSAL IMPACT SPARKS & DASH BURST
  // ===========================================================================

  public spawnHitSpark(pos: THREE.Vector3, colorHex: number, isCrit: boolean): void {
    const flashHex = isCrit ? 0xffe44d : colorHex;
    const fc = setHdrRgb(flashHex, isCrit ? 2.45 : 1.75);
    const starBase = isCrit ? 1.25 : 0.76;
    const maxAge = isCrit ? 0.22 : 0.17;

    const st = this.allocStar();
    st.age = 0; st.maxAge = maxAge;
    st.x = pos.x; st.y = pos.y; st.z = pos.z;
    st.vx = 0; st.vy = 0; st.vz = 0; st.dragY = 0;
    st.r = fc.r; st.g = fc.g; st.b = fc.b;
    st.baseOpacity = 0.96;
    st.scaleX0 = starBase * 0.65; st.scaleY0 = starBase * 0.65;
    st.scaleX1 = starBase * 1.45; st.scaleY1 = starBase * 1.45;
    st.rot = rngRange(0, Math.PI * 0.5); st.rotSpeed = 0;
    st.mode = 2;

    const sc = setHdrRgb(flashHex, isCrit ? 2.1 : 1.55);
    const count = isCrit ? 5 : 3;
    const s = isCrit ? 0.13 : 0.085;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rngRange(0, 0.75);
      const sh = this.allocShard();
      sh.age = 0; sh.maxAge = maxAge;
      sh.x = pos.x; sh.y = pos.y; sh.z = pos.z;
      sh.vx = Math.cos(a) * (isCrit ? 5.2 : 3.9);
      sh.vy = rngRange(1.8, 3.9);
      sh.vz = Math.sin(a) * (isCrit ? 5.2 : 3.9);
      sh.gravity = 9.5;
      sh.sx = s * 0.75; sh.sy = s * 1.9; sh.sz = s * 0.75;
      sh.rx = 0; sh.ry = 0; sh.rz = 0;
      sh.spinX = 0; sh.spinZ = 0;
      sh.r = sc.r; sh.g = sc.g; sh.b = sc.b;
      sh.baseOpacity = 0.92;
      sh.shrinkRate = 5.4;
      sh.minY = -999;
    }
  }

  public spawnDashBurst(center: THREE.Vector3, radius: number): void {
    this.emitShockwave(
      center.x, center.y + 0.16, center.z, radius * 1.08, 0.28, 0,
      0x3ce8c0, 1.75, 0xb8fff0, 2.25, 0.85, 0.14, 2.0,
    );
    this.onShockwave?.(center, 0.42, 0.26);

    // Radial wind-dust puffs
    TMP_COLOR.setHex(0xc8f0dc);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + rngRange(-0.2, 0.2);
      const sm = this.allocSmoke();
      sm.age = 0; sm.maxAge = 0.44; sm.delay = 0;
      sm.x = center.x + Math.cos(a) * 0.35;
      sm.y = center.y + 0.22;
      sm.z = center.z + Math.sin(a) * 0.35;
      sm.vx = Math.cos(a) * rngRange(2.4, 3.8);
      sm.vy = rngRange(0.45, 0.95);
      sm.vz = Math.sin(a) * rngRange(2.4, 3.8);
      sm.dragXZ = 3.6; sm.dragY = 1.8; sm.liftY = 0.25;
      sm.r = TMP_COLOR.r; sm.g = TMP_COLOR.g; sm.b = TMP_COLOR.b;
      sm.peakOpacity = 0.42;
      sm.startScale = 0.38; sm.endScale = 0.96;
      sm.rot = rngRange(0, Math.PI * 2);
      sm.rotSpeed = rngRange(-2.0, 2.0);
      sm.fadeMode = 0;
    }

    // Crisp turquoise speed-streak glints
    const col = setHdrRgb(0x6effdc, 2.1);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + rngRange(-0.18, 0.18);
      const st = this.allocStar();
      st.age = 0; st.maxAge = 0.28;
      st.x = center.x + Math.cos(a) * 0.45;
      st.y = center.y + 0.36;
      st.z = center.z + Math.sin(a) * 0.45;
      st.vx = Math.cos(a) * 4.2;
      st.vy = rngRange(0.3, 0.8);
      st.vz = Math.sin(a) * 4.2;
      st.dragY = 0;
      st.r = col.r; st.g = col.g; st.b = col.b;
      st.baseOpacity = 0.92;
      st.scaleX0 = 0.48; st.scaleY0 = 0.16;
      st.scaleX1 = 0.20; st.scaleY1 = 0.08;
      st.rot = a; st.rotSpeed = 0;
      st.mode = 2;
    }
  }

  // ===========================================================================
  // POOL ALLOCATORS & INTERNAL HELPERS (Ring-buffer recycling, zero allocation)
  // ===========================================================================

  private allocStar(): StarParticle {
    const p = this.stars[this.starCursor];
    this.starCursor = (this.starCursor + 1) % this.stars.length;
    p.active = true;
    return p;
  }

  private allocSmoke(): SmokeParticle {
    const p = this.smokes[this.smokeCursor];
    this.smokeCursor = (this.smokeCursor + 1) % this.smokes.length;
    p.active = true;
    return p;
  }

  private allocShard(): ShardParticle {
    const p = this.shards[this.shardCursor];
    this.shardCursor = (this.shardCursor + 1) % this.shards.length;
    p.active = true;
    return p;
  }

  private allocBolt(): BoltSegment {
    const p = this.bolts[this.boltCursor];
    this.boltCursor = (this.boltCursor + 1) % this.bolts.length;
    p.active = true;
    return p;
  }

  private allocSlash(): TransientSlash {
    const p = this.slashes[this.slashCursor];
    this.slashCursor = (this.slashCursor + 1) % this.slashes.length;
    p.active = true;
    return p;
  }

  private allocShockwave(): TransientShockwave {
    const p = this.shockwaves[this.shockwaveCursor];
    this.shockwaveCursor = (this.shockwaveCursor + 1) % this.shockwaves.length;
    p.active = true;
    return p;
  }

  private allocRuneDecal(): TransientRuneDecal {
    const p = this.runeDecals[this.runeDecalCursor];
    this.runeDecalCursor = (this.runeDecalCursor + 1) % this.runeDecals.length;
    p.active = true;
    return p;
  }

  private allocCharDecal(): TransientCharDecal {
    const p = this.charDecals[this.charDecalCursor];
    this.charDecalCursor = (this.charDecalCursor + 1) % this.charDecals.length;
    p.active = true;
    return p;
  }

  private allocThinRing(): TransientThinRing {
    const p = this.thinRings[this.thinRingCursor];
    this.thinRingCursor = (this.thinRingCursor + 1) % this.thinRings.length;
    p.active = true;
    return p;
  }

  private allocCoreSphere(): TransientCoreSphere {
    const p = this.coreSpheres[this.coreSphereCursor];
    this.coreSphereCursor = (this.coreSphereCursor + 1) % this.coreSpheres.length;
    p.active = true;
    return p;
  }

  private allocLeaf(): TransientLeaf {
    const p = this.leaves[this.leafCursor];
    this.leafCursor = (this.leafCursor + 1) % this.leaves.length;
    p.active = true;
    return p;
  }

  private emitShockwave(
    x: number, y: number, z: number, scale: number, maxAge: number, delay: number,
    outerHex: number, outerBoost: number, coreHex: number, coreBoost: number,
    baseOpacity: number, thickness: number, easePow: number,
  ): void {
    const sw = this.allocShockwave();
    sw.age = 0; sw.maxAge = maxAge; sw.delay = delay;
    sw.x = x; sw.y = y; sw.z = z; sw.scale = scale;
    const oc = setHdrRgb(outerHex, outerBoost);
    sw.outerR = oc.r; sw.outerG = oc.g; sw.outerB = oc.b;
    const cc = setHdrRgb(coreHex, coreBoost);
    sw.coreR = cc.r; sw.coreG = cc.g; sw.coreB = cc.b;
    sw.baseOpacity = baseOpacity; sw.thickness = thickness; sw.easePow = easePow;
  }

  private emitBoltPair(
    a: THREE.Vector3, b: THREE.Vector3,
    coreRadius: number, outerRadius: number, maxAge: number,
    cr: number, cg: number, cb: number, coreOp: number,
    or: number, og: number, ob: number, outerOp: number,
    flickerFreq: number,
  ): void {
    TMP_DIR.subVectors(b, a);
    const len = TMP_DIR.length();
    if (len < 0.04) return;
    TMP_NORM.copy(TMP_DIR).multiplyScalar(1 / len);
    TMP_QUAT.setFromUnitVectors(TMP_UP, TMP_NORM);
    const mx = a.x + TMP_DIR.x * 0.5;
    const my = a.y + TMP_DIR.y * 0.5;
    const mz = a.z + TMP_DIR.z * 0.5;

    const cSeg = this.allocBolt();
    cSeg.isGlow = false;
    cSeg.age = 0; cSeg.maxAge = maxAge;
    cSeg.x = mx; cSeg.y = my; cSeg.z = mz;
    cSeg.qx = TMP_QUAT.x; cSeg.qy = TMP_QUAT.y; cSeg.qz = TMP_QUAT.z; cSeg.qw = TMP_QUAT.w;
    cSeg.radius0 = coreRadius; cSeg.radius1 = coreRadius; cSeg.length = len;
    cSeg.r = cr; cSeg.g = cg; cSeg.b = cb;
    cSeg.baseOpacity = coreOp;
    cSeg.fadeMult = flickerFreq > 0 ? 1.45 : 1.0;
    cSeg.flickerFreq = flickerFreq; cSeg.flickerThresh = -0.35; cSeg.flickerLow = 0.55;

    const oSeg = this.allocBolt();
    oSeg.isGlow = true;
    oSeg.age = 0; oSeg.maxAge = maxAge;
    oSeg.x = mx; oSeg.y = my; oSeg.z = mz;
    oSeg.qx = TMP_QUAT.x; oSeg.qy = TMP_QUAT.y; oSeg.qz = TMP_QUAT.z; oSeg.qw = TMP_QUAT.w;
    oSeg.radius0 = outerRadius; oSeg.radius1 = outerRadius; oSeg.length = len;
    oSeg.r = or; oSeg.g = og; oSeg.b = ob;
    oSeg.baseOpacity = outerOp;
    oSeg.fadeMult = flickerFreq > 0 ? 1.18 : 1.0;
    oSeg.flickerFreq = 0; oSeg.flickerThresh = -2; oSeg.flickerLow = 1;
  }

  private pushStar(
    x: number, y: number, z: number,
    sx: number, sy: number, rot: number,
    r: number, g: number, b: number, alpha: number,
  ): void {
    if (this.starFrameCount >= MAX_STARS) return;
    const idx = this.starFrameCount++;
    this.starPosAttr.setXYZ(idx, x, y, z);
    this.starScaleRotAttr.setXYZ(idx, sx, sy, rot);
    this.starColorAttr.setXYZW(idx, r, g, b, alpha);
  }

  private pushRuneDecal(
    x: number, y: number, z: number,
    rotX: number, yaw: number, scale: number,
    r: number, g: number, b: number, alpha: number,
  ): void {
    if (this.runeDecalFrameCount >= MAX_RUNE_DECALS) return;
    const idx = this.runeDecalFrameCount++;
    TMP_POS.set(x, y, z);
    TMP_EULER.set(rotX, yaw, 0);
    TMP_QUAT.setFromEuler(TMP_EULER);
    TMP_SCALE.set(scale, 1, scale);
    TMP_MAT4.compose(TMP_POS, TMP_QUAT, TMP_SCALE);
    this.runeDecalMesh.setMatrixAt(idx, TMP_MAT4);
    this.runeDecalColorAttr.setXYZW(idx, r, g, b, alpha);
  }

  private pushThinRing(
    x: number, y: number, z: number,
    yaw: number, scale: number,
    r: number, g: number, b: number, alpha: number,
  ): void {
    if (this.thinRingFrameCount >= MAX_THIN_RINGS) return;
    const idx = this.thinRingFrameCount++;
    TMP_POS.set(x, y, z);
    TMP_EULER.set(0, yaw, 0);
    TMP_QUAT.setFromEuler(TMP_EULER);
    TMP_SCALE.set(scale, 1, scale);
    TMP_MAT4.compose(TMP_POS, TMP_QUAT, TMP_SCALE);
    this.thinRingMesh.setMatrixAt(idx, TMP_MAT4);
    this.thinRingColorAttr.setXYZW(idx, r, g, b, alpha);
  }

  // ===========================================================================
  // FRAME UPDATE & INSTANCED BUFFER FLUSH (Zero Allocations)
  // ===========================================================================

  public update(dt: number): void {
    this.elapsed += dt;
    this.timeUniform.value = this.elapsed;

    // 1. Update transient star glints/motes/embers -> append to starMesh
    for (let i = 0; i < this.stars.length; i++) {
      const s = this.stars[i];
      if (!s.active) continue;
      s.age += dt;
      const t = s.age / s.maxAge;
      if (t >= 1) {
        s.active = false;
        continue;
      }

      if (s.mode === 3) {
        const hop = Math.sin(t * 28 + s.hopPhase);
        s.x = s.hopBaseX + hop * 0.14;
        const yOff = Math.abs(hop) * 0.35;
        const alpha = (1 - t) * (0.55 + 0.45 * Math.abs(Math.sin(t * 42))) * s.baseOpacity;
        this.pushStar(s.x, s.y + yOff, s.z, s.scaleX0, s.scaleY0, s.rot, s.r, s.g, s.b, alpha);
        continue;
      }

      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      if (s.dragY > 0) s.vy *= 1 - Math.min(0.9, dt * s.dragY);
      s.rot += s.rotSpeed * dt;

      let sx: number;
      let sy: number;
      let alpha: number;
      if (s.mode === 1) {
        const pulse = Math.sin(t * Math.PI);
        const mult = 0.45 + pulse * 0.95;
        sx = s.scaleX0 * mult;
        sy = s.scaleY0 * mult;
        alpha = Math.min(1, (1 - t * 0.45) * (0.55 + pulse * 0.6)) * s.baseOpacity;
      } else if (s.mode === 2) {
        sx = s.scaleX0 + (s.scaleX1 - s.scaleX0) * t;
        sy = s.scaleY0 + (s.scaleY1 - s.scaleY0) * t;
        alpha = Math.max(0, 1 - t * 1.45) * s.baseOpacity;
      } else if (s.mode === 4) {
        sx = s.scaleX0 + (s.scaleX1 - s.scaleX0) * t;
        sy = s.scaleY0 + (s.scaleY1 - s.scaleY0) * t;
        alpha = Math.max(0, 1 - t * 1.15) * s.baseOpacity;
      } else {
        sx = s.scaleX0 + (s.scaleX1 - s.scaleX0) * t;
        sy = s.scaleY0 + (s.scaleY1 - s.scaleY0) * t;
        alpha = (1 - t) * s.baseOpacity;
      }

      if (alpha > 0.01) {
        this.pushStar(s.x, s.y, s.z, sx, sy, s.rot, s.r, s.g, s.b, alpha);
      }
    }

    // 2. Update billowing smoke puffs & wisps
    let smokeCount = 0;
    for (let i = 0; i < this.smokes.length; i++) {
      const sm = this.smokes[i];
      if (!sm.active) continue;
      sm.age += dt;
      if (sm.age >= sm.maxAge) {
        sm.active = false;
        continue;
      }
      if (sm.age < sm.delay) continue;
      const pt = (sm.age - sm.delay) / Math.max(0.001, sm.maxAge - sm.delay);

      if (sm.dragXZ > 0) {
        const d = Math.exp(-dt * sm.dragXZ);
        sm.vx *= d;
        sm.vz *= d;
      }
      if (sm.dragY > 0) {
        sm.vy = sm.vy * Math.exp(-dt * sm.dragY) + sm.liftY * dt;
      }
      sm.x += sm.vx * dt;
      sm.y += sm.vy * dt;
      sm.z += sm.vz * dt;
      sm.rot += sm.rotSpeed * dt;

      const puffEase = sm.fadeMode === 0 ? 1 - (1 - pt) * (1 - pt) : pt;
      const sc = sm.startScale + (sm.endScale - sm.startScale) * puffEase;
      let alpha: number;
      if (sm.fadeMode === 0) {
        const fadeIn = Math.min(1, pt * 5.0);
        const fadeOut = 1 - Math.pow(pt, 1.5);
        alpha = fadeIn * fadeOut * sm.peakOpacity;
      } else {
        alpha = (1 - pt) * sm.peakOpacity;
      }

      if (alpha > 0.01 && smokeCount < MAX_SMOKES) {
        const idx = smokeCount++;
        this.smokePosAttr.setXYZ(idx, sm.x, sm.y, sm.z);
        this.smokeScaleRotAttr.setXYZ(idx, sc, sc, sm.rot);
        this.smokeColorAttr.setXYZW(idx, sm.r, sm.g, sm.b, alpha);
      }
    }

    // 3. Update flying angular HDR shards
    let shardCount = 0;
    for (let i = 0; i < this.shards.length; i++) {
      const sh = this.shards[i];
      if (!sh.active) continue;
      sh.age += dt;
      const t = sh.age / sh.maxAge;
      if (t >= 1) {
        sh.active = false;
        continue;
      }
      sh.x += sh.vx * dt;
      sh.y += sh.vy * dt;
      sh.z += sh.vz * dt;
      sh.vy -= sh.gravity * dt;
      sh.rx += sh.spinX * dt;
      sh.rz += sh.spinZ * dt;
      if (sh.shrinkRate > 0) {
        const k = Math.exp(-sh.shrinkRate * dt);
        sh.sx *= k; sh.sy *= k; sh.sz *= k;
      }
      const alpha = Math.max(0, 1 - t) * sh.baseOpacity;
      if (sh.y >= sh.minY && alpha > 0.02 && shardCount < MAX_SHARDS) {
        const idx = shardCount++;
        TMP_POS.set(sh.x, sh.y, sh.z);
        TMP_EULER.set(sh.rx, sh.ry, sh.rz);
        TMP_QUAT.setFromEuler(TMP_EULER);
        TMP_SCALE.set(sh.sx, sh.sy, sh.sz);
        TMP_MAT4.compose(TMP_POS, TMP_QUAT, TMP_SCALE);
        this.shardMesh.setMatrixAt(idx, TMP_MAT4);
        this.shardColorAttr.setXYZW(idx, sh.r, sh.g, sh.b, alpha);
      }
    }

    // 4. Update lightning / chain / guardian bolt segments
    let boltCoreCount = 0;
    let boltGlowCount = 0;
    for (let i = 0; i < this.bolts.length; i++) {
      const b = this.bolts[i];
      if (!b.active) continue;
      b.age += dt;
      const t = b.age / b.maxAge;
      if (t >= 1) {
        b.active = false;
        continue;
      }
      const flickerT = Math.floor(b.age * 24.0) / Math.max(0.01, b.maxAge * 24.0);
      const flicker =
        b.flickerFreq > 0 ? (Math.sin(flickerT * b.flickerFreq) > b.flickerThresh ? 1.0 : b.flickerLow) : 1.0;
      const rawFade = b.fadeMult < 0 ? 0.35 + t * 0.65 : Math.max(0, 1 - t * b.fadeMult);
      const alpha = rawFade * b.baseOpacity * flicker;
      if (alpha <= 0.01) continue;

      const rad = b.radius0 + (b.radius1 - b.radius0) * t;
      TMP_POS.set(b.x, b.y, b.z);
      TMP_QUAT.set(b.qx, b.qy, b.qz, b.qw);
      TMP_SCALE.set(rad, b.length, rad);
      TMP_MAT4.compose(TMP_POS, TMP_QUAT, TMP_SCALE);

      if (b.isGlow) {
        if (boltGlowCount < MAX_BOLT_SEGS) {
          const idx = boltGlowCount++;
          this.boltGlowMesh.setMatrixAt(idx, TMP_MAT4);
          this.boltGlowColorAttr.setXYZW(idx, b.r, b.g, b.b, alpha);
        }
      } else if (boltCoreCount < MAX_BOLT_SEGS) {
        const idx = boltCoreCount++;
        this.boltCoreMesh.setMatrixAt(idx, TMP_MAT4);
        this.boltCoreColorAttr.setXYZW(idx, b.r, b.g, b.b, alpha);
      }
    }

    // 5. Update sword slash arcs & spin rings
    let slashCount = 0;
    let spinCount = 0;
    for (let i = 0; i < this.slashes.length; i++) {
      const sl = this.slashes[i];
      if (!sl.active) continue;
      sl.age += dt;
      const t = sl.age / sl.maxAge;
      if (t >= 1) {
        sl.active = false;
        continue;
      }
      const ease = 1 - (1 - t) * (1 - t);
      const yaw = sl.startYaw + sl.sweepDelta * ease + sl.extraYawDelta * t;
      const sc = sl.radius * sl.scaleMult * (sl.scaleStart + ease * sl.scaleGrow);
      const prog = Math.min(1, t * sl.progressMult);
      const alpha = (1 - t) * sl.baseOpacity;

      TMP_POS.set(sl.x, sl.y, sl.z);
      TMP_EULER.set(0, yaw, sl.rollZ);
      TMP_QUAT.setFromEuler(TMP_EULER);
      TMP_SCALE.set(sc, 1, sc);
      TMP_MAT4.compose(TMP_POS, TMP_QUAT, TMP_SCALE);

      if (sl.isSpin) {
        if (spinCount < MAX_SPIN_RINGS) {
          const idx = spinCount++;
          this.spinRingMesh.setMatrixAt(idx, TMP_MAT4);
          this.spinFillAttr.setXYZ(idx, sl.fillR, sl.fillG, sl.fillB);
          this.spinEdgeAttr.setXYZ(idx, sl.edgeR, sl.edgeG, sl.edgeB);
          this.spinCoreAttr.setXYZ(idx, sl.coreR, sl.coreG, sl.coreB);
          this.spinParamsAttr.setXY(idx, prog, alpha);
        }
      } else if (slashCount < MAX_SLASH_ARCS) {
        const idx = slashCount++;
        this.slashArcMesh.setMatrixAt(idx, TMP_MAT4);
        this.slashFillAttr.setXYZ(idx, sl.fillR, sl.fillG, sl.fillB);
        this.slashEdgeAttr.setXYZ(idx, sl.edgeR, sl.edgeG, sl.edgeB);
        this.slashCoreAttr.setXYZ(idx, sl.coreR, sl.coreG, sl.coreB);
        this.slashParamsAttr.setXY(idx, prog, alpha);
      }
    }

    // 6. Update eroded ground shockwaves
    let shockCount = 0;
    for (let i = 0; i < this.shockwaves.length; i++) {
      const sw = this.shockwaves[i];
      if (!sw.active) continue;
      sw.age += dt;
      if (sw.age >= sw.delay + sw.maxAge) {
        sw.active = false;
        continue;
      }
      if (sw.age < sw.delay) continue;
      const t = (sw.age - sw.delay) / sw.maxAge;
      const ease = sw.easePow === 1 ? t : 1 - Math.pow(1 - t, sw.easePow);
      const alpha = Math.max(0, (1 - t) * sw.baseOpacity);

      if (alpha > 0.01 && shockCount < MAX_SHOCKWAVES) {
        const idx = shockCount++;
        TMP_POS.set(sw.x, sw.y, sw.z);
        TMP_QUAT.identity();
        TMP_SCALE.set(sw.scale, 1, sw.scale);
        TMP_MAT4.compose(TMP_POS, TMP_QUAT, TMP_SCALE);
        this.shockwaveMesh.setMatrixAt(idx, TMP_MAT4);
        this.shockOuterAttr.setXYZ(idx, sw.outerR, sw.outerG, sw.outerB);
        this.shockCoreAttr.setXYZ(idx, sw.coreR, sw.coreG, sw.coreB);
        this.shockParamsAttr.setXYZ(idx, ease, alpha, sw.thickness);
      }
    }

    // 7. Update transient Sheikah rune decals & dark char decals
    for (let i = 0; i < this.runeDecals.length; i++) {
      const rd = this.runeDecals[i];
      if (!rd.active) continue;
      rd.age += dt;
      const t = rd.age / rd.maxAge;
      if (t >= 1) {
        rd.active = false;
        continue;
      }
      rd.yaw += rd.rotSpeed * dt;
      const sc = rd.scale0 + (rd.scale1 - rd.scale0) * t;
      let alpha: number;
      if (rd.mode === 0) {
        const cool = Math.pow(Math.max(0.0001, 1 - t), 1.4);
        alpha = rd.baseOpacity * cool * (0.85 + 0.15 * Math.sin(t * 18));
      } else {
        alpha = (0.55 + 0.45 * Math.sin(t * Math.PI * 5)) * rd.baseOpacity;
      }
      if (alpha > 0.01) {
        this.pushRuneDecal(rd.x, rd.y, rd.z, 0, rd.yaw, sc, rd.r, rd.g, rd.b, alpha);
      }
    }

    let charCount = 0;
    for (let i = 0; i < this.charDecals.length; i++) {
      const ch = this.charDecals[i];
      if (!ch.active) continue;
      ch.age += dt;
      const t = ch.age / ch.maxAge;
      if (t >= 1) {
        ch.active = false;
        continue;
      }
      const alpha = ch.baseOpacity * Math.pow(Math.max(0.0001, 1 - t), 1.35);
      if (alpha > 0.01 && charCount < MAX_CHAR_DECALS) {
        const idx = charCount++;
        TMP_POS.set(ch.x, ch.y, ch.z);
        TMP_QUAT.identity();
        TMP_SCALE.set(ch.scale, 1, ch.scale);
        TMP_MAT4.compose(TMP_POS, TMP_QUAT, TMP_SCALE);
        this.charDecalMesh.setMatrixAt(idx, TMP_MAT4);
        if (ch.isFire) {
          this.charDecalColorAttr.setXYZW(idx, 1.0, 0.36, 0.08, alpha);
        } else {
          this.charDecalColorAttr.setXYZW(idx, 0.14, 0.72, 1.0, alpha);
        }
      }
    }

    // 8. Update transient thin rings
    for (let i = 0; i < this.thinRings.length; i++) {
      const tr = this.thinRings[i];
      if (!tr.active) continue;
      tr.age += dt;
      const t = tr.age / tr.maxAge;
      if (t >= 1) {
        tr.active = false;
        continue;
      }
      const k = tr.easeOut ? 1 - (1 - t) * (1 - t) : t;
      const sc = tr.scale0 + (tr.scale1 - tr.scale0) * k;
      const alpha = (1 - t) * tr.baseOpacity;
      if (alpha > 0.01) {
        this.pushThinRing(tr.x, tr.y, tr.z, 0, sc, tr.r, tr.g, tr.b, alpha);
      }
    }

    // 9. Update bomb detonation core spheres & geodesic hex plasma domes
    let coreCount = 0;
    let plasmaCount = 0;
    for (let i = 0; i < this.coreSpheres.length; i++) {
      const cs = this.coreSpheres[i];
      if (!cs.active) continue;
      cs.age += dt;
      const t = cs.age / cs.maxAge;
      if (t >= 1) {
        cs.active = false;
        continue;
      }
      const ease = 1 - Math.pow(1 - t, 3);
      const rad = cs.r0 + (cs.r1 - cs.r0) * ease;
      const alpha = Math.max(0, (1 - t * cs.fadeMult) * cs.baseOpacity);
      if (alpha <= 0.01) continue;

      TMP_POS.set(cs.x, cs.y, cs.z);
      TMP_QUAT.identity();
      TMP_SCALE.set(rad, rad * cs.ySquash, rad);
      TMP_MAT4.compose(TMP_POS, TMP_QUAT, TMP_SCALE);

      if (cs.isPlasma) {
        if (plasmaCount < MAX_CORES) {
          const idx = plasmaCount++;
          this.plasmaDomeMesh.setMatrixAt(idx, TMP_MAT4);
          this.plasmaDomeColorAttr.setXYZW(idx, cs.r, cs.g, cs.b, alpha);
          this.plasmaDomeAgeAttr.setX(idx, t);
        }
      } else if (coreCount < MAX_CORES) {
        const idx = coreCount++;
        this.coreSphereMesh.setMatrixAt(idx, TMP_MAT4);
        this.coreSphereColorAttr.setXYZW(idx, cs.r, cs.g, cs.b, alpha);
        this.coreSphereAgeAttr.setX(idx, t);
      }
    }

    // 10. Update whirlwind aftermath drifting leaves & feathers
    for (let i = 0; i < this.leaves.length; i++) {
      const lf = this.leaves[i];
      if (!lf.active) continue;
      lf.age += dt;
      const t = lf.age / lf.maxAge;
      if (t >= 1) {
        lf.active = false;
        continue;
      }
      lf.x += lf.vx * dt;
      lf.y += lf.vy * dt;
      lf.z += lf.vz * dt;
      lf.vy -= 1.8 * dt;
      lf.ry += lf.spin * dt;
      lf.rx += lf.spin * 0.6 * dt;
      const sc = Math.max(0.02, lf.baseScale * (1 - t));

      TMP_POS.set(lf.x, lf.y, lf.z);
      TMP_EULER.set(lf.rx, lf.ry, lf.rz);
      TMP_QUAT.setFromEuler(TMP_EULER);
      TMP_SCALE.set(sc, sc, sc);
      TMP_MAT4.compose(TMP_POS, TMP_QUAT, TMP_SCALE);

      if (lf.isFeather) {
        if (this.featherFrameCount < MAX_FEATHERS) {
          const idx = this.featherFrameCount++;
          this.featherMesh.setMatrixAt(idx, TMP_MAT4);
          this.featherColorAttr.setXYZW(idx, lf.r, lf.g, lf.b, 1.0);
        }
      } else if (this.leafFrameCount < MAX_LEAVES) {
        const idx = this.leafFrameCount++;
        this.leafMesh.setMatrixAt(idx, TMP_MAT4);
        this.leafColorAttr.setXYZW(idx, lf.r, lf.g, lf.b, 1.0);
      }
    }

    // 11. Flush all counts, visibility, and dirty GPU attributes
    this.flushBillboard(this.starMesh, this.starFrameCount, this.starPosAttr, this.starScaleRotAttr, this.starColorAttr);
    this.flushBillboard(this.smokeMesh, smokeCount, this.smokePosAttr, this.smokeScaleRotAttr, this.smokeColorAttr);
    this.flushInstanced(this.shardMesh, shardCount, this.shardColorAttr);
    this.flushInstanced(this.boltCoreMesh, boltCoreCount, this.boltCoreColorAttr);
    this.flushInstanced(this.boltGlowMesh, boltGlowCount, this.boltGlowColorAttr);
    this.flushInstanced(this.runeDecalMesh, this.runeDecalFrameCount, this.runeDecalColorAttr);
    this.flushInstanced(this.charDecalMesh, charCount, this.charDecalColorAttr);
    this.flushInstanced(this.thinRingMesh, this.thinRingFrameCount, this.thinRingColorAttr);
    this.flushInstanced(this.coreSphereMesh, coreCount, this.coreSphereColorAttr);
    if (coreCount > 0) this.coreSphereAgeAttr.needsUpdate = true;
    this.flushInstanced(this.plasmaDomeMesh, plasmaCount, this.plasmaDomeColorAttr);
    if (plasmaCount > 0) this.plasmaDomeAgeAttr.needsUpdate = true;

    this.flushSlash(this.slashArcMesh, slashCount, this.slashFillAttr, this.slashEdgeAttr, this.slashCoreAttr, this.slashParamsAttr);
    this.flushSlash(this.spinRingMesh, spinCount, this.spinFillAttr, this.spinEdgeAttr, this.spinCoreAttr, this.spinParamsAttr);
    this.flushSlash(this.orbiterTrailMesh, this.orbiterTrailFrameCount, this.orbTrailFillAttr, this.orbTrailEdgeAttr, this.orbTrailCoreAttr, this.orbTrailParamsAttr);

    this.shockwaveMesh.count = shockCount;
    this.shockwaveMesh.visible = shockCount > 0;
    if (shockCount > 0) {
      this.shockwaveMesh.instanceMatrix.needsUpdate = true;
      this.shockOuterAttr.needsUpdate = true;
      this.shockCoreAttr.needsUpdate = true;
      this.shockParamsAttr.needsUpdate = true;
    }

    this.flushMatrixOnly(this.skywardWaveMesh, this.skywardWaveFrameCount);
    this.flushMatrixOnly(this.boomerangT1Mesh, this.boomerangT1Count);
    this.flushMatrixOnly(this.boomerangT2Mesh, this.boomerangT2Count);
    this.flushMatrixOnly(this.chakramT3Mesh, this.chakramT3Count);

    const trailIndices = this.trailFrameCount * (MAX_BOOMERANG_TRAIL_SEGS - 1) * 6;
    this.boomerangTrailMesh.visible = trailIndices > 0;
    this.boomerangTrailMesh.geometry.setDrawRange(0, trailIndices);
    if (trailIndices > 0) {
      this.trailPosAttr.needsUpdate = true;
      this.trailEdgeAttr.needsUpdate = true;
      this.trailCoreAttr.needsUpdate = true;
      this.trailParamsAttr.needsUpdate = true;
    }

    this.flushMatrixOnly(this.bombT1Mesh, this.bombT1Count);
    this.flushMatrixOnly(this.bombT2Mesh, this.bombT2Count);
    this.flushMatrixOnly(this.bombT3Mesh, this.bombT3Count);

    this.flushMatrixOnly(this.orbiterT1Mesh, this.orbiterT1Count);
    this.flushMatrixOnly(this.orbiterT2Mesh, this.orbiterT2Count);
    this.flushMatrixOnly(this.guardianT3Mesh, this.guardianT3Count);
    this.flushInstanced(this.orbiterSdfFaceMesh, this.orbiterSdfFrameCount, this.orbiterSdfColorAttr);

    this.whirlwindOuterMesh.count = this.wwOuterCount;
    this.whirlwindOuterMesh.visible = this.wwOuterCount > 0;
    if (this.wwOuterCount > 0) {
      this.whirlwindOuterMesh.instanceMatrix.needsUpdate = true;
      this.wwOuterBaseAttr.needsUpdate = true;
      this.wwOuterCrestAttr.needsUpdate = true;
      this.wwOuterParamsAttr.needsUpdate = true;
    }

    this.whirlwindInnerMesh.count = this.wwInnerCount;
    this.whirlwindInnerMesh.visible = this.wwInnerCount > 0;
    if (this.wwInnerCount > 0) {
      this.whirlwindInnerMesh.instanceMatrix.needsUpdate = true;
      this.wwInnerBaseAttr.needsUpdate = true;
      this.wwInnerCrestAttr.needsUpdate = true;
      this.wwInnerParamsAttr.needsUpdate = true;
    }

    this.flushInstanced(this.leafMesh, this.leafFrameCount, this.leafColorAttr);
    this.flushInstanced(this.featherMesh, this.featherFrameCount, this.featherColorAttr);
  }

  private flushMatrixOnly(mesh: THREE.InstancedMesh, count: number): void {
    mesh.count = count;
    mesh.visible = count > 0;
    if (count > 0) mesh.instanceMatrix.needsUpdate = true;
  }

  private flushInstanced(
    mesh: THREE.InstancedMesh,
    count: number,
    colorAttr: THREE.InstancedBufferAttribute,
  ): void {
    mesh.count = count;
    mesh.visible = count > 0;
    if (count > 0) {
      mesh.instanceMatrix.needsUpdate = true;
      colorAttr.needsUpdate = true;
    }
  }

  private flushBillboard(
    mesh: THREE.InstancedMesh,
    count: number,
    posAttr: THREE.InstancedBufferAttribute,
    scaleRotAttr: THREE.InstancedBufferAttribute,
    colorAttr: THREE.InstancedBufferAttribute,
  ): void {
    mesh.count = count;
    mesh.visible = count > 0;
    if (count > 0) {
      posAttr.needsUpdate = true;
      scaleRotAttr.needsUpdate = true;
      colorAttr.needsUpdate = true;
    }
  }

  private flushSlash(
    mesh: THREE.InstancedMesh,
    count: number,
    fillAttr: THREE.InstancedBufferAttribute,
    edgeAttr: THREE.InstancedBufferAttribute,
    coreAttr: THREE.InstancedBufferAttribute,
    paramsAttr: THREE.InstancedBufferAttribute,
  ): void {
    mesh.count = count;
    mesh.visible = count > 0;
    if (count > 0) {
      mesh.instanceMatrix.needsUpdate = true;
      fillAttr.needsUpdate = true;
      edgeAttr.needsUpdate = true;
      coreAttr.needsUpdate = true;
      paramsAttr.needsUpdate = true;
    }
  }

  public clearAll(): void {
    for (let i = 0; i < this.stars.length; i++) this.stars[i].active = false;
    for (let i = 0; i < this.smokes.length; i++) this.smokes[i].active = false;
    for (let i = 0; i < this.shards.length; i++) this.shards[i].active = false;
    for (let i = 0; i < this.bolts.length; i++) this.bolts[i].active = false;
    for (let i = 0; i < this.slashes.length; i++) this.slashes[i].active = false;
    for (let i = 0; i < this.shockwaves.length; i++) this.shockwaves[i].active = false;
    for (let i = 0; i < this.runeDecals.length; i++) this.runeDecals[i].active = false;
    for (let i = 0; i < this.charDecals.length; i++) this.charDecals[i].active = false;
    for (let i = 0; i < this.thinRings.length; i++) this.thinRings[i].active = false;
    for (let i = 0; i < this.coreSpheres.length; i++) this.coreSpheres[i].active = false;
    for (let i = 0; i < this.leaves.length; i++) this.leaves[i].active = false;
    this.beginFrame();
    this.update(0);
  }

  public dispose(): void {
    this.clearAll();
    this.scene.remove(this.vfxRootGroup);
    const opaqueMeshes: THREE.Object3D[] = [
      this.boomerangT1Mesh, this.boomerangT2Mesh, this.chakramT3Mesh,
      this.bombT1Mesh, this.bombT2Mesh, this.bombT3Mesh,
      this.orbiterT1Mesh, this.orbiterT2Mesh, this.guardianT3Mesh,
      this.leafMesh, this.featherMesh,
    ];
    for (let i = 0; i < opaqueMeshes.length; i++) {
      this.scene.remove(opaqueMeshes[i]);
    }

    this.sheikahRuneTex.dispose();

    for (let i = 0; i < this.ownedGeos.length; i++) this.ownedGeos[i].dispose();
    for (let i = 0; i < this.ownedMats.length; i++) this.ownedMats[i].dispose();
  }
}

// ============================================================================
// MULTI-PART VERTEX-COLOR GEOMETRY MERGER (Run ONCE at init)
// ============================================================================

interface MergePartSpec {
  geo: THREE.BufferGeometry;
  color: THREE.Color;
  alpha?: number;
  pos?: [number, number, number];
  rot?: [number, number, number];
  scale?: [number, number, number];
}

function mergeVertexColorParts(parts: MergePartSpec[]): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIndices = 0;
  for (let p = 0; p < parts.length; p++) {
    const posAttr = parts[p].geo.getAttribute('position');
    const idx = parts[p].geo.getIndex();
    totalVerts += posAttr.count;
    totalIndices += idx ? idx.count : posAttr.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 4);
  const indices = new Uint32Array(totalIndices);

  let vOffset = 0;
  let iOffset = 0;

  for (let p = 0; p < parts.length; p++) {
    const part = parts[p];
    if (!part.geo.getAttribute('normal')) {
      part.geo.computeVertexNormals();
    }
    const srcPos = part.geo.getAttribute('position');
    const srcNorm = part.geo.getAttribute('normal');
    const srcIdx = part.geo.getIndex();
    const alpha = part.alpha ?? 1.0;

    if (part.pos) TMP_POS.set(part.pos[0], part.pos[1], part.pos[2]);
    else TMP_POS.set(0, 0, 0);

    if (part.rot) TMP_EULER.set(part.rot[0], part.rot[1], part.rot[2]);
    else TMP_EULER.set(0, 0, 0);
    TMP_QUAT.setFromEuler(TMP_EULER);

    if (part.scale) TMP_SCALE.set(part.scale[0], part.scale[1], part.scale[2]);
    else TMP_SCALE.set(1, 1, 1);

    TMP_MAT4.compose(TMP_POS, TMP_QUAT, TMP_SCALE);
    const invSx = Math.abs(TMP_SCALE.x) > 1e-4 ? 1 / TMP_SCALE.x : 1;
    const invSy = Math.abs(TMP_SCALE.y) > 1e-4 ? 1 / TMP_SCALE.y : 1;
    const invSz = Math.abs(TMP_SCALE.z) > 1e-4 ? 1 / TMP_SCALE.z : 1;

    for (let i = 0; i < srcPos.count; i++) {
      TMP_POS2.set(srcPos.getX(i), srcPos.getY(i), srcPos.getZ(i)).applyMatrix4(TMP_MAT4);
      const o3 = (vOffset + i) * 3;
      const o4 = (vOffset + i) * 4;
      positions[o3 + 0] = TMP_POS2.x;
      positions[o3 + 1] = TMP_POS2.y;
      positions[o3 + 2] = TMP_POS2.z;

      if (srcNorm) {
        TMP_NORM.set(srcNorm.getX(i) * invSx, srcNorm.getY(i) * invSy, srcNorm.getZ(i) * invSz)
          .applyQuaternion(TMP_QUAT)
          .normalize();
      } else {
        TMP_NORM.set(0, 1, 0);
      }
      normals[o3 + 0] = TMP_NORM.x;
      normals[o3 + 1] = TMP_NORM.y;
      normals[o3 + 2] = TMP_NORM.z;

      colors[o4 + 0] = part.color.r;
      colors[o4 + 1] = part.color.g;
      colors[o4 + 2] = part.color.b;
      colors[o4 + 3] = alpha;
    }

    if (srcIdx) {
      for (let i = 0; i < srcIdx.count; i++) {
        indices[iOffset++] = vOffset + srcIdx.getX(i);
      }
    } else {
      for (let i = 0; i < srcPos.count; i++) {
        indices[iOffset++] = vOffset + i;
      }
    }
    vOffset += srcPos.count;
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('aVertColor', new THREE.BufferAttribute(colors, 4));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  return merged;
}

// ============================================================================
// DISTINCT 3D WEAPON GEOMETRY FACTORIES (Anti-Circle Topology Diversity)
// ============================================================================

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

function createBoomerangWingGeometry(
  span: number,
  chord: number,
  thickness: number,
): THREE.BufferGeometry {
  const segs = 18;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const s = u * 2 - 1;
    const absS = Math.abs(s);
    const taper = Math.max(0.16, 1 - absS * absS * 0.82);

    const cx = s * span * 0.96;
    const cz = (0.36 - absS * 0.62 - absS * absS * 0.16) * span;

    const dzds = (-0.62 - 0.32 * absS) * (s >= 0 ? 1 : -1);
    const tLen = Math.hypot(0.96, dzds) || 1;
    const nx = -dzds / tLen;
    const nz = 0.96 / tLen;

    const halfC = chord * 0.5 * taper;
    const hThick = thickness * 0.5 * taper;

    positions.push(cx + nx * halfC, 0, cz + nz * halfC);
    positions.push(cx, hThick, cz);
    positions.push(cx - nx * halfC, 0, cz - nz * halfC);
    positions.push(cx, -hThick, cz);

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
    const toothBoost = local === 1 ? 0.34 : local === 2 ? 0.14 : 0.0;
    const rOut = outerR + toothBoost;
    const cosA = Math.cos(a);
    const sinA = Math.sin(a);

    positions.push(cosA * rOut, 0, sinA * rOut);
    positions.push(cosA * innerR, thick, sinA * innerR);
    positions.push(cosA * innerR, -thick, sinA * innerR);

    if (i < totalSegs) {
      const p = i * 3;
      const q = (i + 1) * 3;
      indices.push(p, q, p + 1, p + 1, q, q + 1);
      indices.push(p, p + 2, q, p + 2, q + 2, q);
      indices.push(p + 1, q + 1, p + 2, p + 2, q + 1, q + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createFacetedBombCageGeometry(radius: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const halfThick = 0.038;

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

function createSheikahPrismGeometry(): THREE.BufferGeometry {
  // Curved hexagonal Sheikah Aegis ward-shield silhouette (wider, armored profile)
  const positions = new Float32Array([
    0, 0.92, 0.04,
    0, -0.92, 0.04,
    0.78, 0.44, -0.02,
    0.72, -0.44, -0.02,
    -0.72, -0.44, -0.02,
    -0.78, 0.44, -0.02,
    0, 0.04, 0.34,
    0, 0.04, -0.34,
  ]);
  const indices = [
    6, 0, 2, 6, 2, 3, 6, 3, 1, 6, 1, 4, 6, 4, 5, 6, 5, 0,
    7, 2, 0, 7, 3, 2, 7, 1, 3, 7, 4, 1, 7, 5, 4, 7, 0, 5,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createGuardianTurretGeometry(): THREE.BufferGeometry {
  const sides = 6;
  const rings: Array<[number, number]> = [
    [-0.42, 0.62],
    [-0.12, 0.72],
    [0.24, 0.56],
    [0.54, 0.40],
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
    const u = i / segments;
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

function createKorokLeafGeometry(): THREE.BufferGeometry {
  const positions = new Float32Array([
    0, 0.02, 0.0,
    0, 0.0, 0.78,
    0.26, 0.06, 0.34,
    0.62, 0.08, 0.16,
    0.28, 0.05, -0.24,
    0, -0.02, -0.62,
    -0.28, 0.05, -0.24,
    -0.62, 0.08, 0.16,
    -0.26, 0.06, 0.34,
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

function createRitoFeatherGeometry(): THREE.BufferGeometry {
  const positions = new Float32Array([
    0, 0.0, 0.92,
    0.24, 0.05, 0.28,
    0.16, 0.03, -0.42,
    0, -0.02, -0.78,
    -0.16, 0.03, -0.42,
    -0.24, 0.05, 0.28,
    0, 0.06, 0.05,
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
