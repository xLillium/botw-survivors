import * as THREE from 'three';
import {
  BlendFunction,
  BloomEffect,
  Effect,
  EffectAttribute,
  EffectComposer,
  EffectPass,
  RenderPass,
  ShaderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
} from 'postprocessing';
import type { BiomePhase } from '../types';
import { createDepthSharedUniforms, type DepthSharedUniforms } from '../vfx/VfxAtlas';
import type { SkyAtmosphereSnapshot } from './SkyAndLighting';

interface BotWGradePreset {
  exposure: number;
  contrast: number;
  saturation: number;
  highlightTint: THREE.Color;
  gradeColor: THREE.Color;
  hazeColor: THREE.Color;
  horizonColor: THREE.Color;
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
  hazeStrength: number;
  hazeStartY: number;
  vignetteTint: THREE.Color;
  vignetteStrength: number;
}

const GRADE_PRESETS: Record<BiomePhase, BotWGradePreset> = {
  // ref-001 / ref-002 / ref-006: warm golden sunlit morning, grounded shadows, crisp blue-grey aerial perspective
  morning: {
    exposure: 1.05,
    contrast: 1.04,
    saturation: 1.06,
    highlightTint: new THREE.Color('#fff3d6'),
    gradeColor: new THREE.Color('#fffaf0'),
    hazeColor: new THREE.Color('#7ca8b8'),
    horizonColor: new THREE.Color('#f2e5c4'),
    sunDir: new THREE.Vector3(0.58, 0.56, 0.50).normalize(),
    sunColor: new THREE.Color('#fff0c8'),
    hazeStrength: 0.14,
    hazeStartY: 0.78,
    vignetteTint: new THREE.Color('#5f7082'),
    vignetteStrength: 0.15,
  },
  // ref-003: crisp bright sunlit noon, clean highlights, azure-grey aerial veil
  noon: {
    exposure: 1.08,
    contrast: 1.05,
    saturation: 1.07,
    highlightTint: new THREE.Color('#fffdf4'),
    gradeColor: new THREE.Color('#ffffff'),
    hazeColor: new THREE.Color('#86b4c4'),
    horizonColor: new THREE.Color('#f0e8ca'),
    sunDir: new THREE.Vector3(0.36, 0.86, 0.35).normalize(),
    sunColor: new THREE.Color('#fff8e2'),
    hazeStrength: 0.12,
    hazeStartY: 0.80,
    vignetteTint: new THREE.Color('#6a7b8c'),
    vignetteStrength: 0.13,
  },
  // Akkala Amber Dusk: warm amber-apricot sun, rich contrast, golden-lavender distance haze
  dusk: {
    exposure: 1.03,
    contrast: 1.06,
    saturation: 1.08,
    highlightTint: new THREE.Color('#ffd096'),
    gradeColor: new THREE.Color('#ffe8d4'),
    hazeColor: new THREE.Color('#b87c84'),
    horizonColor: new THREE.Color('#f49e54'),
    sunDir: new THREE.Vector3(-0.68, 0.30, -0.66).normalize(),
    sunColor: new THREE.Color('#ffb264'),
    hazeStrength: 0.18,
    hazeStartY: 0.73,
    vignetteTint: new THREE.Color('#4c3354'),
    vignetteStrength: 0.20,
  },
  // ref-013 / ref-014 / ref-015: dramatic crimson-charcoal + smoky ember Blood Moon (NOT washed-out magenta!)
  bloodmoon: {
    exposure: 0.96,
    contrast: 1.10,
    saturation: 1.04,
    highlightTint: new THREE.Color('#ffc8b4'),
    gradeColor: new THREE.Color('#dac6c2'),
    hazeColor: new THREE.Color('#3a0d12'),
    horizonColor: new THREE.Color('#8b1716'),
    sunDir: new THREE.Vector3(-0.34, 0.44, -0.83).normalize(),
    sunColor: new THREE.Color('#e8483a'),
    hazeStrength: 0.24,
    hazeStartY: 0.65,
    vignetteTint: new THREE.Color('#14080c'),
    vignetteStrength: 0.34,
  },
};

const BOTW_GRADE_FRAGMENT = /* glsl */ `
uniform float uExposure;
uniform float uContrast;
uniform float uSaturation;
uniform vec3 uHighlightTint;
uniform vec3 uGradeColor;
uniform vec3 uHazeColor;
uniform float uHazeStrength;
uniform float uHazeStartY;
uniform vec3 uVignetteTint;
uniform float uVignetteStrength;
uniform float uBloodMoon;

// Real depth-aware aerial perspective uniforms
#ifdef GL_FRAGMENT_PRECISION_HIGH
uniform highp sampler2D tSceneDepth;
#else
uniform mediump sampler2D tSceneDepth;
#endif
uniform float uHasDepth;
uniform mat4 uInvProjectionMatrix;
uniform mat4 uCameraMatrixWorld;
uniform vec3 uCameraPos;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uHorizonColor;
uniform float uAtmosphereTime;

// Portable GLSL ES 1.00 / 3.00 NaN & Inf guard
vec3 botwSanitizeHdr(const in vec3 col) {
  float r = (col.r >= 0.0 && col.r < 1e20) ? col.r : 0.0;
  float g = (col.g >= 0.0 && col.g < 1e20) ? col.g : 0.0;
  float b = (col.b >= 0.0 && col.b < 1e20) ? col.b : 0.0;
  return clamp(vec3(r, g, b), vec3(0.0), vec3(24.0));
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 c = botwSanitizeHdr(inputColor.rgb);

  c *= uExposure;

  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float hdrKeep = 1.0 / (1.0 + max(0.0, luma - 0.92) * 1.45);

  // Subtle BotW color grade & sunlit highlight warmth
  c *= mix(vec3(1.0), uGradeColor, 0.20 * hdrKeep);
  float hiWeight = smoothstep(0.28, 1.05, luma) * hdrKeep;
  c *= mix(vec3(1.0), uHighlightTint, 0.15 * hiWeight);

  vec3 contrasted = max(vec3(0.0), (c - 0.18) * uContrast + 0.18);
  c = mix(c, contrasted, 0.65 * hdrKeep);

  float postLuma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = max(vec3(0.0), mix(vec3(postLuma), c, mix(1.0, uSaturation, 0.75 + 0.25 * hdrKeep)));

  // Real depth-aware aerial perspective haze coupled to sun direction & world elevation
  if (uHasDepth > 0.5) {
    float rawDepth = texture2D(tSceneDepth, uv).r;
    // Skip cleared background (sky dome & distant mountain rings have their own full atmospheric scatter)
    if (rawDepth < 0.99985) {
      vec4 ndc = vec4(uv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
      vec4 viewPos = uInvProjectionMatrix * ndc;
      float wSafe = abs(viewPos.w) < 0.0001 ? 0.0001 : viewPos.w;
      viewPos.xyz /= wSafe;
      float viewDist = length(viewPos.xyz);

      vec3 worldPos = (uCameraMatrixWorld * vec4(viewPos.xyz, 1.0)).xyz;
      vec3 toWorld = worldPos - uCameraPos;
      vec3 rayDir = toWorld / max(length(toWorld), 0.0001);

      // Keep foreground gameplay arena razor crisp (zero haze within 19..22m of camera)
      float hazeNear = mix(22.0, 19.0, uBloodMoon);
      float hazeFar = mix(118.0, 68.0, uBloodMoon);
      float distT = smoothstep(hazeNear, hazeFar, viewDist);
      float aerialCurve = 1.0 - exp(-distT * distT * mix(1.45, 1.85, uBloodMoon));

      // Soft low-lying valley mist pooling in outer terrain hollows (volumes/lib/04_valley_inversion.glsl)
      float mistDrift = 0.85 + 0.15 * sin(worldPos.x * 0.07 + uAtmosphereTime * 0.35 + worldPos.z * 0.05);
      float valleyMist = exp(-max(worldPos.y + 1.0, 0.0) * 0.24) * smoothstep(20.0, 64.0, viewDist) * mistDrift;

      // Sun-coupled Mie forward scatter: warm sunlit golden haze toward sun, cool blue-grey veil away
      vec3 sunD = normalize(uSunDir + vec3(0.0, 0.00001, 0.0));
      float sunDay = 1.0 - smoothstep(0.18, 0.82, uBloodMoon);
      float s = max(dot(rayDir, sunD), 0.0);
      float sunAlign = s * s * s * sunDay;

      vec3 warmMie = mix(uHorizonColor, uSunColor, 0.32);
      vec3 dayHaze = mix(uHazeColor, warmMie, clamp(0.18 + sunAlign * 0.65, 0.0, 0.82));
      // Valley mist carries slightly softer sunlit sky bounce in daylight
      dayHaze = mix(dayHaze, mix(uHorizonColor, uHazeColor, 0.48), valleyMist * 0.35 * sunDay);

      // Blood Moon smoky crimson-charcoal ember mist (no magenta wash)
      vec3 bmEmber = mix(uHazeColor, vec3(0.28, 0.05, 0.04), clamp(valleyMist * 0.55, 0.0, 0.65));
      vec3 hazeTarget = mix(dayHaze, bmEmber, uBloodMoon);

      float rawMix = (aerialCurve * 0.88 + valleyMist * 0.24) * uHazeStrength * 2.4;
      float hazeFactor = clamp(rawMix * (0.25 + 0.75 * hdrKeep), 0.0, mix(0.38, 0.48, uBloodMoon));
      c = mix(c, hazeTarget, hazeFactor);
    }
  } else {
    // Low-quality / WebGL1 fallback: gentle top-of-screen atmospheric veil
    float topMask = smoothstep(uHazeStartY, 1.0, uv.y);
    float hazeFactor = clamp(topMask * topMask * uHazeStrength * 0.5 * hdrKeep, 0.0, 0.22);
    c = mix(c, uHazeColor, hazeFactor);
  }

  vec2 centered = (uv - 0.5) * vec2(1.12, 1.0);
  float radial = dot(centered, centered);
  float vigMask = smoothstep(0.24, 0.80, radial);
  float vigAmount = clamp(vigMask * uVignetteStrength, 0.0, 0.54);
  c *= mix(vec3(1.0), uVignetteTint, vigAmount * (0.45 + 0.55 * hdrKeep));

  c = botwSanitizeHdr(c);
  outputColor = vec4(c, clamp(inputColor.a, 0.0, 1.0));
}
`;

// ============================================================================
// Unified Optical ImpactPostPass (Shockwave Refraction + Heat-Haze + Impact Frame)
// Runs as an interior linear-LDR pass AFTER ToneMappingEffect and BEFORE SMAAEffect.
// Completely disabled (`pass.enabled = false`) whenever dormant -> ZERO extra blit/draw!
// ============================================================================

const IMPACT_POST_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}
`;

const IMPACT_POST_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uTime;
uniform float uAspect;
uniform vec2 uTargetUV;
uniform vec2 uHeatUV;
uniform float uShockwaveProgress;
uniform float uShockwaveStrength;
uniform float uHeatHaze;
uniform float uImpactFrame;
uniform float uImpactMode;
uniform float uImpactAngle;
uniform float uFlash;
uniform vec3 uWashColorA;
uniform vec3 uWashColorB;

varying vec2 vUv;

float sq(float x) {
  return x * x;
}

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float angularNoise(float ang, float freq, float seed) {
  float x = (ang / 6.2831853 + 0.5) * freq;
  float i = floor(x);
  float f = fract(x);
  float u = f * f * (3.0 - 2.0 * f);
  float a = hash11(mod(i, freq) + seed * 37.0);
  float b = hash11(mod(i + 1.0, freq) + seed * 37.0);
  return mix(a, b, u);
}

float voronoiCrack(vec2 x) {
  vec2 n = floor(x);
  vec2 f = fract(x);
  float md = 8.0;
  vec2 mr = vec2(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 r = g + hash22(n + g) - f;
      float d = dot(r, r);
      if (d < md) {
        md = d;
        mr = r;
      }
    }
  }
  md = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 r = g + hash22(n + g) - f;
      vec2 diff = r - mr;
      if (dot(diff, diff) > 0.0001) {
        md = min(md, dot(0.5 * (mr + r), normalize(diff + vec2(1e-5))));
      }
    }
  }
  return md;
}

float speedLines(float ang, float r, float seed) {
  float l1 = angularNoise(ang, 140.0, 2.0 + seed);
  float l2 = angularNoise(ang, 280.0, 8.0 + seed);
  float base = clamp(l1 * 0.5 + l2 * 0.65, 0.0, 1.0);
  return base * base * base * smoothstep(0.14, 0.42, r);
}

void main() {
  vec2 uv = vUv;
  vec2 toTarget = uv - uTargetUV;
  vec2 toAspect = vec2(toTarget.x * uAspect, toTarget.y);
  float r = length(toAspect);
  float ang = atan(toAspect.y, toAspect.x + 1e-5);
  vec2 radDir = (r > 1e-4) ? (toTarget / max(length(toTarget), 1e-4)) : vec2(0.0);

  // 1. Expanding radial optical shockwave refraction + chromatic ring fringe
  float shockCa = 0.0;
  if (uShockwaveStrength > 0.001 && uShockwaveProgress > 0.001 && uShockwaveProgress < 0.999) {
    float waveR = uShockwaveProgress * 0.92;
    float distWave = r - waveR;
    float bandArg = distWave / 0.058;
    float waveBand = exp(-(bandArg * bandArg));
    float fadeWave = (1.0 - uShockwaveProgress) * uShockwaveStrength;
    uv += radDir * sin(distWave * 44.0) * waveBand * 0.018 * fadeWave;
    shockCa = waveBand * fadeWave * 0.011;
  }

  // 2. Localized thermal heat-haze shimmer
  if (uHeatHaze > 0.001) {
    vec2 toHeat = uv - uHeatUV;
    vec2 heatAspect = vec2(toHeat.x * uAspect, toHeat.y);
    float hr = length(heatAspect);
    float heatMask = exp(-hr * hr * 7.5) * uHeatHaze;
    float hX = sin(uv.y * 64.0 - uTime * 15.0 + uv.x * 16.0);
    float hY = cos(uv.x * 52.0 - uTime * 12.0);
    uv += vec2(hX, hY) * 0.0036 * heatMask;
  }

  vec3 col;
  if (shockCa > 0.0004) {
    vec2 caOff = radDir * shockCa;
    col.r = texture2D(tDiffuse, clamp(uv + caOff, 0.001, 0.999)).r;
    col.g = texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).g;
    col.b = texture2D(tDiffuse, clamp(uv - caOff, 0.001, 0.999)).b;
  } else {
    col = texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).rgb;
  }

  // 3. Soft radial impact bloom-wash
  if (uFlash > 0.001) {
    float radialFlash = exp(-r * r * 3.2) * uFlash;
    col += mix(uWashColorA, uWashColorB, 0.5) * radialFlash * 0.22;
  }

  // 4. Brief calligraphic BotW impact frame (mode 0: Sheikah dial, 1: blade cut, 2: Voronoi electric)
  if (uImpactFrame > 0.001) {
    float lines = speedLines(ang, r, floor(uImpactMode + 0.5));
    vec3 impactCol = col * 0.72;

    if (uImpactMode < 0.5) {
      // Mode 0: Sheikah concentric rune dial pulse
      float dial = exp(-sq((r - 0.30) * 44.0)) + exp(-sq((r - 0.40) * 36.0));
      float ticks = smoothstep(0.93, 0.99, cos(ang * 12.0)) * smoothstep(0.28, 0.32, r) * (1.0 - smoothstep(0.38, 0.42, r));
      impactCol += uWashColorA * (dial * 0.65 + ticks * 0.7 + lines * 0.45);
    } else if (uImpactMode < 1.5) {
      // Mode 1: Crisp diagonal Skyward blade cut + speed lines
      float ca = cos(uImpactAngle), sa = sin(uImpactAngle);
      vec2 rot = vec2(toAspect.x * ca - toAspect.y * sa, toAspect.x * sa + toAspect.y * ca);
      float cut = exp(-abs(rot.y) * 64.0);
      impactCol += uWashColorB * cut * 1.15 + uWashColorA * lines * 0.48;
    } else {
      // Mode 2: Urbosa electric Voronoi arc lines
      float crack = 1.0 - smoothstep(0.012, 0.055, voronoiCrack(toAspect * 6.8));
      impactCol += mix(uWashColorB, vec3(1.0), 0.55) * (crack * 0.85 + lines * 0.42);
    }

    col = mix(col, impactCol, clamp(uImpactFrame, 0.0, 0.44));
  }

  // Renders to linear HalfFloat ping-pong buffer before SMAA pass; final sRGB encode happens in smaaPass
  col = clamp(col, vec3(0.0), vec3(4.0));
  gl_FragColor = vec4(col, 1.0);
}
`;

interface BotWGradeState {
  exposure: number;
  contrast: number;
  saturation: number;
  highlightTint: THREE.Color;
  gradeColor: THREE.Color;
  hazeColor: THREE.Color;
  horizonColor: THREE.Color;
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
  hazeStrength: number;
  hazeStartY: number;
  vignetteTint: THREE.Color;
  vignetteStrength: number;
  bloodMoon: number;
}

function createInitialGradeState(): BotWGradeState {
  const m = GRADE_PRESETS.morning;
  return {
    exposure: m.exposure,
    contrast: m.contrast,
    saturation: m.saturation,
    highlightTint: m.highlightTint.clone(),
    gradeColor: m.gradeColor.clone(),
    hazeColor: m.hazeColor.clone(),
    horizonColor: m.horizonColor.clone(),
    sunDir: m.sunDir.clone(),
    sunColor: m.sunColor.clone(),
    hazeStrength: m.hazeStrength,
    hazeStartY: m.hazeStartY,
    vignetteTint: m.vignetteTint.clone(),
    vignetteStrength: m.vignetteStrength,
    bloodMoon: 0,
  };
}

type GradeUniformValue =
  | number
  | THREE.Color
  | THREE.Vector3
  | THREE.Matrix4
  | THREE.Texture
  | null;

export class BotWGradeEffect extends Effect {
  constructor(initialState: BotWGradeState, depthUniforms?: DepthSharedUniforms) {
    super('BotWGradeEffect', BOTW_GRADE_FRAGMENT, {
      blendFunction: BlendFunction.SRC,
      uniforms: new Map<string, THREE.Uniform<GradeUniformValue>>([
        ['uExposure', new THREE.Uniform(initialState.exposure)],
        ['uContrast', new THREE.Uniform(initialState.contrast)],
        ['uSaturation', new THREE.Uniform(initialState.saturation)],
        ['uHighlightTint', new THREE.Uniform(initialState.highlightTint.clone())],
        ['uGradeColor', new THREE.Uniform(initialState.gradeColor.clone())],
        ['uHazeColor', new THREE.Uniform(initialState.hazeColor.clone())],
        ['uHazeStrength', new THREE.Uniform(initialState.hazeStrength)],
        ['uHazeStartY', new THREE.Uniform(initialState.hazeStartY)],
        ['uVignetteTint', new THREE.Uniform(initialState.vignetteTint.clone())],
        ['uVignetteStrength', new THREE.Uniform(initialState.vignetteStrength)],
        ['uBloodMoon', new THREE.Uniform(initialState.bloodMoon)],
        ['tSceneDepth', new THREE.Uniform<GradeUniformValue>(depthUniforms?.tDepth.value ?? null)],
        ['uHasDepth', new THREE.Uniform(depthUniforms?.uHasDepth.value ?? 0)],
        ['uInvProjectionMatrix', new THREE.Uniform(new THREE.Matrix4())],
        ['uCameraMatrixWorld', new THREE.Uniform(new THREE.Matrix4())],
        ['uCameraPos', new THREE.Uniform(new THREE.Vector3())],
        ['uSunDir', new THREE.Uniform(initialState.sunDir.clone())],
        ['uSunColor', new THREE.Uniform(initialState.sunColor.clone())],
        ['uHorizonColor', new THREE.Uniform(initialState.horizonColor.clone())],
        ['uAtmosphereTime', new THREE.Uniform(0)],
      ]),
    });
  }

  public syncFromState(state: BotWGradeState): void {
    (this.uniforms.get('uExposure') as THREE.Uniform<number>).value = state.exposure;
    (this.uniforms.get('uContrast') as THREE.Uniform<number>).value = state.contrast;
    (this.uniforms.get('uSaturation') as THREE.Uniform<number>).value = state.saturation;
    (this.uniforms.get('uHighlightTint') as THREE.Uniform<THREE.Color>).value.copy(state.highlightTint);
    (this.uniforms.get('uGradeColor') as THREE.Uniform<THREE.Color>).value.copy(state.gradeColor);
    (this.uniforms.get('uHazeColor') as THREE.Uniform<THREE.Color>).value.copy(state.hazeColor);
    (this.uniforms.get('uHazeStrength') as THREE.Uniform<number>).value = state.hazeStrength;
    (this.uniforms.get('uHazeStartY') as THREE.Uniform<number>).value = state.hazeStartY;
    (this.uniforms.get('uVignetteTint') as THREE.Uniform<THREE.Color>).value.copy(state.vignetteTint);
    (this.uniforms.get('uVignetteStrength') as THREE.Uniform<number>).value = state.vignetteStrength;
    (this.uniforms.get('uBloodMoon') as THREE.Uniform<number>).value = state.bloodMoon;
    (this.uniforms.get('uSunDir') as THREE.Uniform<THREE.Vector3>).value.copy(state.sunDir);
    (this.uniforms.get('uSunColor') as THREE.Uniform<THREE.Color>).value.copy(state.sunColor);
    (this.uniforms.get('uHorizonColor') as THREE.Uniform<THREE.Color>).value.copy(state.horizonColor);
  }

  public syncDepthAndCamera(
    camera: THREE.PerspectiveCamera,
    depthUniforms: DepthSharedUniforms,
    atmosphereTime: number,
  ): void {
    (this.uniforms.get('tSceneDepth') as THREE.Uniform<THREE.Texture | null>).value =
      depthUniforms.tDepth.value;
    (this.uniforms.get('uHasDepth') as THREE.Uniform<number>).value = depthUniforms.uHasDepth.value;
    (this.uniforms.get('uInvProjectionMatrix') as THREE.Uniform<THREE.Matrix4>).value.copy(
      camera.projectionMatrixInverse,
    );
    (this.uniforms.get('uCameraMatrixWorld') as THREE.Uniform<THREE.Matrix4>).value.copy(
      camera.matrixWorld,
    );
    (this.uniforms.get('uCameraPos') as THREE.Uniform<THREE.Vector3>).value.setFromMatrixPosition(
      camera.matrixWorld,
    );
    (this.uniforms.get('uAtmosphereTime') as THREE.Uniform<number>).value = atmosphereTime;
  }
}

function isNonDepthWriteMaterial(material: THREE.Material | THREE.Material[]): boolean {
  if (Array.isArray(material)) {
    if (material.length === 0) return false;
    for (let i = 0; i < material.length; i++) {
      const m = material[i];
      if (m.depthWrite !== false && m.type !== 'ShadowMaterial') {
        return false;
      }
    }
    return true;
  }
  return material.depthWrite === false || material.type === 'ShadowMaterial';
}

class ColorOnlySMAAEffect extends SMAAEffect {
  constructor(options?: ConstructorParameters<typeof SMAAEffect>[0]) {
    super(options);
    // Color-mode SMAA does not sample depth; clearing EffectAttribute.DEPTH avoids
    // EffectComposer allocating unused FloatType DepthTextures and per-frame depth blits.
    this.setAttributes(EffectAttribute.CONVOLUTION);
  }
}

export class PostProcessingPipeline {
  public readonly depthUniforms: DepthSharedUniforms;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private readonly depthTarget: THREE.WebGLRenderTarget;
  private readonly impactMat: THREE.ShaderMaterial;
  private readonly impactPass: ShaderPass;

  private effectPass: EffectPass | null = null;
  private smaaPass: EffectPass | null = null;
  private bloomEffect: BloomEffect | null = null;
  private gradeEffect: BotWGradeEffect | null = null;

  private beforeDepthPass: (() => void) | null = null;
  private afterDepthPass: (() => void) | null = null;

  // Cached live reference to SkyAndLighting atmosphere snapshot (zero-alloc lookup)
  private cachedSkyAtmosphere: SkyAtmosphereSnapshot | null = null;

  // Pre-allocated scratch buffers for zero-alloc depth pre-pass culling
  private readonly depthTraverseStack: THREE.Object3D[] = [];
  private readonly depthHiddenObjects: THREE.Object3D[] = [];

  private lowQuality = false;
  private reducedMotion = false;
  private width = 1;
  private height = 1;
  private elapsedTime = 0;

  // Active optical impact state timers (zero-alloc)
  private shockAge = 0;
  private shockDur = 0;
  private shockPeakStrength = 0;
  private heatAge = 0;
  private heatDur = 0;
  private heatPeakStrength = 0;
  private impactAge = 0;
  private impactDur = 0;
  private impactPeakStrength = 0;
  private flashAge = 0;
  private flashDur = 0;
  private flashPeakStrength = 0;

  private readonly gradeState: BotWGradeState = createInitialGradeState();
  private readonly tmpColor = new THREE.Color();
  private readonly tmpVec3 = new THREE.Vector3();
  private readonly tmpDrawBuf = new THREE.Vector2();
  private readonly tmpProj = new THREE.Vector3();

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    initialLowQuality = false,
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.lowQuality = initialLowQuality;

    // EffectComposer handles tone mapping via ToneMappingEffect; keep renderer linear
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.info.autoReset = false;

    // 1. Opaque Depth Pre-Pass RenderTarget (WebGL2 FloatType DepthTexture)
    this.renderer.getDrawingBufferSize(this.tmpDrawBuf);
    const dw = Math.max(1, this.tmpDrawBuf.x);
    const dh = Math.max(1, this.tmpDrawBuf.y);
    this.depthTarget = new THREE.WebGLRenderTarget(dw, dh, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      stencilBuffer: false,
    });
    this.depthTarget.depthTexture = new THREE.DepthTexture(dw, dh, THREE.FloatType);
    this.depthTarget.depthTexture.format = THREE.DepthFormat;

    this.depthUniforms = createDepthSharedUniforms();
    this.depthUniforms.tDepth.value = this.depthTarget.depthTexture;
    this.depthUniforms.uResolution.value.set(dw, dh);
    this.depthUniforms.uCameraNear.value = this.camera.near;
    this.depthUniforms.uCameraFar.value = this.camera.far;
    this.depthUniforms.uHasDepth.value =
      !this.lowQuality && this.renderer.capabilities.isWebGL2 ? 1.0 : 0.0;

    // 2. HalfFloatType EffectComposer
    this.composer = new EffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: 0,
    });

    this.renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(this.renderPass);

    // 3. Unified Optical ImpactPostPass (interior linear-LDR pass; disabled when dormant!)
    this.impactMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        uTime: { value: 0 },
        uAspect: { value: 16 / 9 },
        uTargetUV: { value: new THREE.Vector2(0.5, 0.5) },
        uHeatUV: { value: new THREE.Vector2(0.5, 0.5) },
        uShockwaveProgress: { value: 0 },
        uShockwaveStrength: { value: 0 },
        uHeatHaze: { value: 0 },
        uImpactFrame: { value: 0 },
        uImpactMode: { value: 0 },
        uImpactAngle: { value: -0.45 },
        uFlash: { value: 0 },
        uWashColorA: { value: new THREE.Color('#38e8ff') },
        uWashColorB: { value: new THREE.Color('#fff2a6') },
      },
      vertexShader: IMPACT_POST_VERT,
      fragmentShader: IMPACT_POST_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.impactPass = new ShaderPass(this.impactMat, 'tDiffuse');
    this.impactPass.enabled = false;

    this.width = Math.max(1, window.innerWidth);
    this.height = Math.max(1, window.innerHeight);

    this.rebuildEffectPass();
    this.setSize(this.width, this.height);
  }

  public setDepthPrePassHooks(onBefore: () => void, onAfter: () => void): void {
    this.beforeDepthPass = onBefore;
    this.afterDepthPass = onAfter;
  }

  public setReducedMotion(enabled: boolean): void {
    this.reducedMotion = Boolean(enabled);
    if (this.reducedMotion) {
      this.impactAge = 0;
      this.impactDur = 0;
      this.impactPeakStrength = 0;
      this.impactMat.uniforms.uImpactFrame.value = 0;
      this.syncImpactPassEnabled();
    }
  }

  private syncImpactPassEnabled(): void {
    if (this.lowQuality) {
      this.impactPass.enabled = false;
      return;
    }
    const u = this.impactMat.uniforms;
    const activeSum =
      (u.uShockwaveStrength.value as number) +
      (u.uHeatHaze.value as number) +
      (u.uImpactFrame.value as number) +
      (u.uFlash.value as number);
    this.impactPass.enabled = activeSum > 0.001;
  }

  private projectToImpactUv(
    worldPos: THREE.Vector3,
    targetUniform: THREE.Vector2,
  ): boolean {
    this.tmpProj.copy(worldPos).project(this.camera);
    if (this.tmpProj.z > 1.0 || this.tmpProj.z < -1.0) return false;
    targetUniform.set(
      THREE.MathUtils.clamp(this.tmpProj.x * 0.5 + 0.5, 0.02, 0.98),
      THREE.MathUtils.clamp(this.tmpProj.y * 0.5 + 0.5, 0.02, 0.98),
    );
    return true;
  }

  public triggerShockwave(
    worldPos: THREE.Vector3,
    strength = 0.85,
    duration = 0.42,
  ): void {
    if (this.lowQuality || this.reducedMotion) return;
    const targetUv = this.impactMat.uniforms.uTargetUV.value as THREE.Vector2;
    if (!this.projectToImpactUv(worldPos, targetUv)) return;
    this.shockAge = 0;
    this.shockDur = Math.max(0.16, duration);
    this.shockPeakStrength = THREE.MathUtils.clamp(strength, 0, 1.35);
    this.flashAge = 0;
    this.flashDur = Math.min(0.22, duration * 0.55);
    this.flashPeakStrength = Math.min(0.65, strength * 0.45);
    this.impactMat.uniforms.uShockwaveStrength.value = this.shockPeakStrength;
    this.impactMat.uniforms.uFlash.value = this.flashPeakStrength;
    this.syncImpactPassEnabled();
  }

  public triggerHeatHaze(
    worldPos: THREE.Vector3,
    strength = 0.8,
    duration = 0.75,
  ): void {
    if (this.lowQuality || this.reducedMotion) return;
    const heatUv = this.impactMat.uniforms.uHeatUV.value as THREE.Vector2;
    if (!this.projectToImpactUv(worldPos, heatUv)) return;
    this.heatAge = 0;
    this.heatDur = Math.max(0.2, duration);
    this.heatPeakStrength = THREE.MathUtils.clamp(strength, 0, 1.2);
    this.impactMat.uniforms.uHeatHaze.value = this.heatPeakStrength;
    this.syncImpactPassEnabled();
  }

  public triggerImpactFrame(
    worldPos: THREE.Vector3,
    mode: 0 | 1 | 2,
    colorA: number,
    colorB: number,
    strength = 0.65,
    duration = 0.065,
    angle = -0.45,
  ): void {
    if (this.lowQuality || this.reducedMotion) return;
    const targetUv = this.impactMat.uniforms.uTargetUV.value as THREE.Vector2;
    this.projectToImpactUv(worldPos, targetUv);
    this.impactAge = 0;
    this.impactDur = Math.max(0.032, Math.min(0.11, duration));
    this.impactPeakStrength = THREE.MathUtils.clamp(strength, 0, 0.85);
    this.impactMat.uniforms.uImpactMode.value = mode;
    this.impactMat.uniforms.uImpactAngle.value = angle;
    this.impactMat.uniforms.uImpactFrame.value = this.impactPeakStrength;
    (this.impactMat.uniforms.uWashColorA.value as THREE.Color).setHex(colorA);
    (this.impactMat.uniforms.uWashColorB.value as THREE.Color).setHex(colorB);
    this.syncImpactPassEnabled();
  }

  private rebuildEffectPass(): void {
    this.composer.removePass(this.impactPass);
    if (this.smaaPass !== null) {
      this.composer.removePass(this.smaaPass);
      this.smaaPass.dispose();
      this.smaaPass = null;
    }
    if (this.effectPass !== null) {
      this.composer.removePass(this.effectPass);
      this.effectPass.dispose();
      this.effectPass = null;
      this.bloomEffect = null;
      this.gradeEffect = null;
    }

    const isLow = this.lowQuality;

    // Disciplined selective HDR bloom: threshold 1.08 keeps sunlit cel world & meadow razor crisp
    // while Sheikah cyan (>1.5), sun/Blood Moon (>2.0), blade gleam, and VFX cores bloom cleanly.
    const bloom = new BloomEffect({
      blendFunction: BlendFunction.ADD,
      mipmapBlur: true,
      luminanceThreshold: 1.08,
      luminanceSmoothing: 0.14,
      intensity: isLow ? 0.42 : 0.48,
      radius: isLow ? 0.34 : 0.40,
      levels: isLow ? 4 : 5,
      resolutionScale: isLow ? 0.5 : 1.0,
    });
    if (isLow) {
      bloom.luminancePass.resolution.scale = 0.5;
    }

    const grade = new BotWGradeEffect(this.gradeState, this.depthUniforms);
    const toneMode =
      ToneMappingMode.NEUTRAL !== undefined
        ? ToneMappingMode.NEUTRAL
        : ToneMappingMode.ACES_FILMIC;
    const toneMapping = new ToneMappingEffect({
      mode: toneMode,
    });

    // Pass 1: HDR Bloom -> Depth-Aware Aerial Haze & BotW Grade -> ToneMapping (HDR -> linear LDR)
    const effectPass = new EffectPass(this.camera, bloom, grade, toneMapping);

    this.bloomEffect = bloom;
    this.gradeEffect = grade;
    this.effectPass = effectPass;

    this.composer.addPass(effectPass);

    if (!isLow) {
      // Pass 2: Conditional interior optical impact pass (bypassed completely when dormant!)
      this.composer.addPass(this.impactPass);

      // Pass 3: SMAA runs STRICTLY AFTER ToneMapping in post-tonemapped LDR space,
      // and owns the final sRGB encode (renderToScreen = true permanently -> zero shader recompiles!)
      const smaa = new ColorOnlySMAAEffect({
        preset: SMAAPreset.MEDIUM,
      });
      const smaaPass = new EffectPass(this.camera, smaa);
      this.smaaPass = smaaPass;
      this.composer.addPass(smaaPass);
    }

    this.syncImpactPassEnabled();
  }

  public isLowQuality(): boolean {
    return this.lowQuality;
  }

  public setLowQuality(enabled: boolean): void {
    if (this.lowQuality === enabled) return;
    this.lowQuality = enabled;
    this.depthUniforms.uHasDepth.value =
      !this.lowQuality && this.renderer.capabilities.isWebGL2 ? 1.0 : 0.0;
    if (this.lowQuality) {
      this.resetOpticalEffects();
    }
    this.rebuildEffectPass();
    this.setSize(this.width, this.height);
  }

  public resetOpticalEffects(): void {
    this.shockAge = 0;
    this.shockDur = 0;
    this.shockPeakStrength = 0;
    this.heatAge = 0;
    this.heatDur = 0;
    this.heatPeakStrength = 0;
    this.impactAge = 0;
    this.impactDur = 0;
    this.impactPeakStrength = 0;
    this.flashAge = 0;
    this.flashDur = 0;
    this.flashPeakStrength = 0;
    const u = this.impactMat.uniforms;
    u.uShockwaveProgress.value = 0;
    u.uShockwaveStrength.value = 0;
    u.uHeatHaze.value = 0;
    u.uImpactFrame.value = 0;
    u.uFlash.value = 0;
    this.impactPass.enabled = false;
  }

  public snapToBiome(biome: BiomePhase, bloodMoonIntensity = 0): void {
    this.applyBiomeBlend(biome, bloodMoonIntensity, 1.0);
  }

  public update(dt: number, biome: BiomePhase, bloodMoonIntensity: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    this.elapsedTime += safeDt;
    const rate = 1 - Math.exp(-safeDt * 2.2);
    this.applyBiomeBlend(biome, bloodMoonIntensity, rate);

    const u = this.impactMat.uniforms;
    u.uTime.value = (u.uTime.value as number) + safeDt;

    if (this.shockDur > 0) {
      this.shockAge += safeDt;
      const p = this.shockAge / this.shockDur;
      if (p >= 1) {
        this.shockDur = 0;
        u.uShockwaveProgress.value = 0;
        u.uShockwaveStrength.value = 0;
      } else {
        const eased = 1 - Math.pow(1 - p, 2.0);
        u.uShockwaveProgress.value = eased;
        u.uShockwaveStrength.value = this.shockPeakStrength * (1 - p);
      }
    }

    if (this.heatDur > 0) {
      this.heatAge += safeDt;
      const p = this.heatAge / this.heatDur;
      if (p >= 1) {
        this.heatDur = 0;
        u.uHeatHaze.value = 0;
      } else {
        u.uHeatHaze.value = this.heatPeakStrength * (1 - p) * (1 - p);
      }
    }

    if (this.impactDur > 0) {
      this.impactAge += safeDt;
      const p = this.impactAge / this.impactDur;
      if (p >= 1) {
        this.impactDur = 0;
        u.uImpactFrame.value = 0;
      } else {
        u.uImpactFrame.value = this.impactPeakStrength * (1 - p);
      }
    }

    if (this.flashDur > 0) {
      this.flashAge += safeDt;
      const p = this.flashAge / this.flashDur;
      if (p >= 1) {
        this.flashDur = 0;
        u.uFlash.value = 0;
      } else {
        u.uFlash.value = this.flashPeakStrength * (1 - p);
      }
    }

    this.syncImpactPassEnabled();
  }

  private resolveSkyAtmosphere(): SkyAtmosphereSnapshot | null {
    if (this.cachedSkyAtmosphere !== null) return this.cachedSkyAtmosphere;
    const skyGroup = this.scene.getObjectByName('SkyAndLighting');
    const snap = skyGroup?.userData?.skyAtmosphere as SkyAtmosphereSnapshot | undefined;
    if (snap) {
      this.cachedSkyAtmosphere = snap;
      return snap;
    }
    return null;
  }

  private lerpScalar(cur: number, a: number, b: number, bmWeight: number, rate: number): number {
    return THREE.MathUtils.lerp(cur, THREE.MathUtils.lerp(a, b, bmWeight), rate);
  }

  private lerpColor(
    cur: THREE.Color,
    a: THREE.Color,
    b: THREE.Color,
    bmWeight: number,
    rate: number,
  ): void {
    this.tmpColor.copy(a).lerp(b, bmWeight);
    cur.lerp(this.tmpColor, rate);
  }

  private applyBiomeBlend(biome: BiomePhase, bloodMoonIntensity: number, rate: number): void {
    const base = GRADE_PRESETS[biome];
    const bmPreset = GRADE_PRESETS.bloodmoon;
    const bmWeight =
      biome === 'bloodmoon' ? 1.0 : THREE.MathUtils.clamp(bloodMoonIntensity, 0, 1);

    const s = this.gradeState;
    s.exposure = this.lerpScalar(s.exposure, base.exposure, bmPreset.exposure, bmWeight, rate);
    s.contrast = this.lerpScalar(s.contrast, base.contrast, bmPreset.contrast, bmWeight, rate);
    s.saturation = this.lerpScalar(
      s.saturation,
      base.saturation,
      bmPreset.saturation,
      bmWeight,
      rate,
    );
    s.hazeStrength = this.lerpScalar(
      s.hazeStrength,
      base.hazeStrength,
      bmPreset.hazeStrength,
      bmWeight,
      rate,
    );
    s.hazeStartY = this.lerpScalar(
      s.hazeStartY,
      base.hazeStartY,
      bmPreset.hazeStartY,
      bmWeight,
      rate,
    );
    s.vignetteStrength = this.lerpScalar(
      s.vignetteStrength,
      base.vignetteStrength,
      bmPreset.vignetteStrength,
      bmWeight,
      rate,
    );
    s.bloodMoon = THREE.MathUtils.lerp(s.bloodMoon, bmWeight, rate);

    this.lerpColor(s.highlightTint, base.highlightTint, bmPreset.highlightTint, bmWeight, rate);
    this.lerpColor(s.gradeColor, base.gradeColor, bmPreset.gradeColor, bmWeight, rate);
    this.lerpColor(s.hazeColor, base.hazeColor, bmPreset.hazeColor, bmWeight, rate);
    this.lerpColor(s.vignetteTint, base.vignetteTint, bmPreset.vignetteTint, bmWeight, rate);

    const skySnap = this.resolveSkyAtmosphere();
    if (skySnap !== null) {
      s.sunDir.copy(skySnap.sunDir);
      s.sunColor.copy(skySnap.sunColor);
      s.horizonColor.copy(skySnap.horizonColor);
    } else {
      this.tmpVec3.copy(base.sunDir).lerp(bmPreset.sunDir, bmWeight).normalize();
      s.sunDir.lerp(this.tmpVec3, rate).normalize();
      this.lerpColor(s.sunColor, base.sunColor, bmPreset.sunColor, bmWeight, rate);
      this.lerpColor(s.horizonColor, base.horizonColor, bmPreset.horizonColor, bmWeight, rate);
    }

    if (this.gradeEffect !== null) {
      this.gradeEffect.syncFromState(s);
    }

    if (this.bloomEffect !== null) {
      const baseIntensity = this.lowQuality ? 0.42 : 0.48;
      const climaxLift = Math.max(
        this.impactMat.uniforms.uFlash.value as number,
        this.impactMat.uniforms.uShockwaveStrength.value as number,
      );
      this.bloomEffect.intensity = baseIntensity + s.bloodMoon * 0.06 + climaxLift * 0.08;
    }
  }

  /**
   * Zero-alloc iterative hide of non-depth-prepass objects:
   * skips any object with `userData.skipDepthPrepass === true` (sky dome, distant mountains, etc.),
   * plus leaf renderables with `material.depthWrite === false` or `ShadowMaterial` (51k-tri overlay).
   */
  private hideNonDepthPassObjects(): void {
    const stack = this.depthTraverseStack;
    const hidden = this.depthHiddenObjects;
    stack.length = 0;
    hidden.length = 0;

    const rootChildren = this.scene.children;
    for (let i = 0; i < rootChildren.length; i++) {
      const child = rootChildren[i];
      if (child.visible) {
        stack.push(child);
      }
    }

    while (stack.length > 0) {
      const obj = stack.pop()!;
      if (!obj.visible) continue;

      if (obj.userData && obj.userData.skipDepthPrepass === true) {
        obj.visible = false;
        hidden.push(obj);
        continue;
      }

      const renderable = obj as THREE.Mesh | THREE.Points | THREE.Line;
      if (
        ((renderable as THREE.Mesh).isMesh ||
          (renderable as THREE.Points).isPoints ||
          (renderable as THREE.Line).isLine) &&
        renderable.material &&
        obj.children.length === 0 &&
        isNonDepthWriteMaterial(renderable.material)
      ) {
        obj.visible = false;
        hidden.push(obj);
        continue;
      }

      const children = obj.children;
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child.visible) {
          stack.push(child);
        }
      }
    }
  }

  private restoreNonDepthPassObjects(): void {
    const hidden = this.depthHiddenObjects;
    for (let i = 0; i < hidden.length; i++) {
      hidden[i].visible = true;
    }
    hidden.length = 0;
  }

  public render(dt: number): void {
    this.renderer.info.reset();
    this.camera.updateMatrixWorld();

    // Opaque depth pre-pass (skipped on lowQuality; excludes VFX, grass, sky, distant ridges & shadow overlay)
    if (this.depthUniforms.uHasDepth.value > 0.5 && this.beforeDepthPass && this.afterDepthPass) {
      const prevShadowAuto = this.renderer.shadowMap.autoUpdate;
      const prevDepthTex = this.depthUniforms.tDepth.value;
      const prevHasDepth = this.depthUniforms.uHasDepth.value;
      let beforeCalled = false;
      this.renderer.shadowMap.autoUpdate = false;
      this.depthUniforms.tDepth.value = null;
      this.depthUniforms.uHasDepth.value = 0;
      try {
        this.beforeDepthPass();
        beforeCalled = true;
        this.hideNonDepthPassObjects();
        this.renderer.setRenderTarget(this.depthTarget);
        this.renderer.state.buffers.color.setMask(false);
        this.renderer.state.buffers.color.setLocked(true);
        this.renderer.clear(false, true, false);
        this.renderer.render(this.scene, this.camera);
      } finally {
        this.renderer.state.buffers.color.setLocked(false);
        this.renderer.state.buffers.color.setMask(true);
        this.renderer.setRenderTarget(null);
        this.restoreNonDepthPassObjects();
        if (beforeCalled) {
          this.afterDepthPass();
        }
        this.depthUniforms.tDepth.value = prevDepthTex;
        this.depthUniforms.uHasDepth.value = prevHasDepth;
        this.renderer.shadowMap.autoUpdate = prevShadowAuto;
      }
    }

    if (this.gradeEffect !== null) {
      this.gradeEffect.syncDepthAndCamera(this.camera, this.depthUniforms, this.elapsedTime);
    }

    this.composer.render(dt);
  }

  public setSize(width: number, height: number): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.composer.setSize(this.width, this.height, false);

    this.renderer.getDrawingBufferSize(this.tmpDrawBuf);
    const dw = Math.max(1, this.tmpDrawBuf.x);
    const dh = Math.max(1, this.tmpDrawBuf.y);
    this.depthTarget.setSize(dw, dh);
    this.depthUniforms.uResolution.value.set(dw, dh);
    this.depthUniforms.uCameraNear.value = this.camera.near;
    this.depthUniforms.uCameraFar.value = this.camera.far;
    this.impactMat.uniforms.uAspect.value = this.width / Math.max(1, this.height);
  }

  public dispose(): void {
    this.composer.dispose();
    this.depthTarget.dispose();
    this.impactMat.dispose();
    this.effectPass = null;
    this.smaaPass = null;
    this.bloomEffect = null;
    this.gradeEffect = null;
    this.cachedSkyAtmosphere = null;
    this.depthTraverseStack.length = 0;
    this.depthHiddenObjects.length = 0;
  }
}
