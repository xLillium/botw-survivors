import * as THREE from 'three';
import {
  BlendFunction,
  BloomEffect,
  Effect,
  EffectComposer,
  EffectPass,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
} from 'postprocessing';
import type { BiomePhase } from '../types';

interface BotWGradePreset {
  exposure: number;
  contrast: number;
  saturation: number;
  highlightTint: THREE.Color;
  gradeColor: THREE.Color;
  hazeColor: THREE.Color;
  hazeStrength: number;
  hazeStartY: number;
  vignetteTint: THREE.Color;
  vignetteStrength: number;
}

const GRADE_PRESETS: Record<BiomePhase, BotWGradePreset> = {
  // ref-001 / ref-002 / ref-006: warm golden sunlit morning, grounded shadows, subtle top-edge blue-grey aerial haze
  morning: {
    exposure: 1.04,
    contrast: 1.03,
    saturation: 1.05,
    highlightTint: new THREE.Color('#fff4db'),
    gradeColor: new THREE.Color('#fffaf0'),
    hazeColor: new THREE.Color('#7faab5'),
    hazeStrength: 0.05,
    hazeStartY: 0.78,
    vignetteTint: new THREE.Color('#6f8091'),
    vignetteStrength: 0.16,
  },
  // ref-003: crisp bright sunlit noon, clean highlights, subtle azure-grey top-edge haze
  noon: {
    exposure: 1.08,
    contrast: 1.04,
    saturation: 1.06,
    highlightTint: new THREE.Color('#fffdf4'),
    gradeColor: new THREE.Color('#ffffff'),
    hazeColor: new THREE.Color('#88b5c2'),
    hazeStrength: 0.04,
    hazeStartY: 0.8,
    vignetteTint: new THREE.Color('#778796'),
    vignetteStrength: 0.14,
  },
  // Akkala Amber Dusk: warm amber-apricot sun, rich contrast, warm peach-lavender top-edge haze
  dusk: {
    exposure: 1.02,
    contrast: 1.04,
    saturation: 1.08,
    highlightTint: new THREE.Color('#ffd39c'),
    gradeColor: new THREE.Color('#ffe8d4'),
    hazeColor: new THREE.Color('#c9858d'),
    hazeStrength: 0.08,
    hazeStartY: 0.74,
    vignetteTint: new THREE.Color('#6b4d70'),
    vignetteStrength: 0.2,
  },
  // ref-013 / ref-014 / ref-015: deep cool plum-crimson Blood Moon with crimson upper haze & darkened plum vignette
  bloodmoon: {
    exposure: 0.96,
    contrast: 1.05,
    saturation: 1.08,
    highlightTint: new THREE.Color('#ffc4cc'),
    gradeColor: new THREE.Color('#e8c4d2'),
    hazeColor: new THREE.Color('#8a162b'),
    hazeStrength: 0.22,
    hazeStartY: 0.62,
    vignetteTint: new THREE.Color('#5a182d'),
    vignetteStrength: 0.32,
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

// Portable GLSL ES 1.00 / 3.00 NaN & Inf guard (NaN fails x >= 0.0; +Inf fails x < 1e20)
vec3 botwSanitizeHdr(const in vec3 col) {
  float r = (col.r >= 0.0 && col.r < 1e20) ? col.r : 0.0;
  float g = (col.g >= 0.0 && col.g < 1e20) ? col.g : 0.0;
  float b = (col.b >= 0.0 && col.b < 1e20) ? col.b : 0.0;
  return clamp(vec3(r, g, b), vec3(0.0), vec3(24.0));
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 c = botwSanitizeHdr(inputColor.rgb);

  // Base exposure in linear HDR space
  c *= uExposure;

  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // Preserve bright HDR emissives (> 1.0) so Sheikah cyan, crits, and glowing eyes stay vivid
  float hdrKeep = 1.0 / (1.0 + max(0.0, luma - 0.9) * 1.45);

  // Gentle biome color balance & warm/crimson highlight tint on lit mid-highs (zero black lift)
  c *= mix(vec3(1.0), uGradeColor, 0.22 * hdrKeep);
  float hiWeight = smoothstep(0.28, 1.05, luma) * hdrKeep;
  c *= mix(vec3(1.0), uHighlightTint, 0.16 * hiWeight);

  // Painterly midtone contrast pivoted around linear 0.18 middle grey (keeps darks grounded)
  vec3 contrasted = max(vec3(0.0), (c - 0.18) * uContrast + 0.18);
  c = mix(c, contrasted, 0.65 * hdrKeep);

  // Saturation control (keeps daylight meadow natural while preserving actor/emissive vibrancy)
  float postLuma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = max(vec3(0.0), mix(vec3(postLuma), c, mix(1.0, uSaturation, 0.75 + 0.25 * hdrKeep)));

  // Top-edge aerial-perspective haze strictly restricted to upper horizon band (zero foreground veil)
  float topMask = smoothstep(uHazeStartY, 1.0, uv.y);
  float hazeFactor = clamp(topMask * topMask * uHazeStrength * hdrKeep, 0.0, 0.30);
  vec3 hazeTarget = uHazeColor * (1.0 + uBloodMoon * 0.18);
  c = mix(c, hazeTarget, hazeFactor);

  // Multiplicative vignette only (subtly darkens outer edges, never lifts shadows to pale grey)
  vec2 centered = (uv - 0.5) * vec2(1.12, 1.0);
  float radial = dot(centered, centered);
  float vigMask = smoothstep(0.22, 0.78, radial);
  float vigAmount = clamp(vigMask * uVignetteStrength, 0.0, 0.55);
  c *= mix(vec3(1.0), uVignetteTint, vigAmount * (0.45 + 0.55 * hdrKeep));

  // Final NaN/Inf safety clamp before ToneMappingEffect
  c = botwSanitizeHdr(c);
  outputColor = vec4(c, clamp(inputColor.a, 0.0, 1.0));
}
`;

interface BotWGradeState {
  exposure: number;
  contrast: number;
  saturation: number;
  highlightTint: THREE.Color;
  gradeColor: THREE.Color;
  hazeColor: THREE.Color;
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
    hazeStrength: m.hazeStrength,
    hazeStartY: m.hazeStartY,
    vignetteTint: m.vignetteTint.clone(),
    vignetteStrength: m.vignetteStrength,
    bloodMoon: 0,
  };
}

export class BotWGradeEffect extends Effect {
  constructor(initialState: BotWGradeState) {
    super('BotWGradeEffect', BOTW_GRADE_FRAGMENT, {
      blendFunction: BlendFunction.SRC,
      uniforms: new Map<string, THREE.Uniform<number | THREE.Color>>([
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
  }
}

export class PostProcessingPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.Camera;
  private readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;

  private effectPass: EffectPass | null = null;
  private bloomEffect: BloomEffect | null = null;
  private gradeEffect: BotWGradeEffect | null = null;
  private smaaEffect: SMAAEffect | null = null;
  private toneMappingEffect: ToneMappingEffect | null = null;

  private lowQuality = false;
  private width = 1;
  private height = 1;

  // Zero-allocation live grade state + scratch color
  private readonly gradeState: BotWGradeState = createInitialGradeState();
  private readonly tmpColor = new THREE.Color();

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    initialLowQuality = false,
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.lowQuality = initialLowQuality;

    // EffectComposer handles tone mapping via ToneMappingEffect; keep renderer linear
    this.renderer.toneMapping = THREE.NoToneMapping;
    // Accumulate true per-frame draw calls & triangles across shadow, scene, and post passes
    this.renderer.info.autoReset = false;

    this.composer = new EffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: 0,
    });

    this.renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(this.renderPass);

    this.width = Math.max(1, window.innerWidth);
    this.height = Math.max(1, window.innerHeight);

    this.rebuildEffectPass();
    this.setSize(this.width, this.height);
  }

  private rebuildEffectPass(): void {
    // Cleanly remove & dispose previous EffectPass and all its owned effects/targets
    if (this.effectPass !== null) {
      this.composer.removePass(this.effectPass);
      this.effectPass.dispose();
      this.effectPass = null;
      this.bloomEffect = null;
      this.gradeEffect = null;
      this.smaaEffect = null;
      this.toneMappingEffect = null;
    }

    const isLow = this.lowQuality;

    // Tight selective HDR bloom: threshold 1.05 ensures daylight meadow (<= 0.95) never blooms,
    // while tight radius/levels give Sheikah cyan, XP gems, weapon cores, and Blood Moon eyes crisp halos
    // without fogging foreground actors.
    const bloom = new BloomEffect({
      blendFunction: BlendFunction.ADD,
      mipmapBlur: true,
      luminanceThreshold: 1.05,
      luminanceSmoothing: 0.14,
      intensity: isLow ? 0.52 : 0.56,
      radius: isLow ? 0.4 : 0.44,
      levels: isLow ? 4 : 5,
      resolutionScale: isLow ? 0.5 : 1.0,
    });
    if (isLow) {
      bloom.luminancePass.resolution.scale = 0.5;
    }

    const grade = new BotWGradeEffect(this.gradeState);
    // Khronos Neutral tone mapping preserves BotW cyan (#5be1ff), fiery orange (#ff5500),
    // and Blood Moon scarlet (#d70012) saturation without AGX highlight desaturation.
    const toneMode =
      ToneMappingMode.NEUTRAL !== undefined
        ? ToneMappingMode.NEUTRAL
        : ToneMappingMode.ACES_FILMIC;
    const toneMapping = new ToneMappingEffect({
      mode: toneMode,
    });

    let effectPass: EffectPass;
    if (isLow) {
      // Low quality: half-res bloom + BotW grade + ToneMappingEffect LAST (no SMAA)
      effectPass = new EffectPass(this.camera, bloom, grade, toneMapping);
      this.smaaEffect = null;
    } else {
      // High quality: SMAA (MEDIUM) + tight selective mipmap Bloom + BotW grade + ToneMappingEffect LAST
      const smaa = new SMAAEffect({
        preset: SMAAPreset.MEDIUM,
      });
      effectPass = new EffectPass(this.camera, smaa, bloom, grade, toneMapping);
      this.smaaEffect = smaa;
    }

    this.bloomEffect = bloom;
    this.gradeEffect = grade;
    this.toneMappingEffect = toneMapping;
    this.effectPass = effectPass;

    this.composer.addPass(effectPass);
  }

  public isLowQuality(): boolean {
    return this.lowQuality;
  }

  public setLowQuality(enabled: boolean): void {
    if (this.lowQuality === enabled) return;
    this.lowQuality = enabled;
    this.rebuildEffectPass();
    this.setSize(this.width, this.height);
  }

  public snapToBiome(biome: BiomePhase, bloodMoonIntensity = 0): void {
    this.applyBiomeBlend(biome, bloodMoonIntensity, 1.0);
  }

  public update(dt: number, biome: BiomePhase, bloodMoonIntensity: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    const rate = 1 - Math.exp(-safeDt * 2.2);
    this.applyBiomeBlend(biome, bloodMoonIntensity, rate);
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

    if (this.gradeEffect !== null) {
      this.gradeEffect.syncFromState(s);
    }

    // Slight bloom lift during Blood Moon so glowing eyes & crimson corona read sharply
    if (this.bloomEffect !== null) {
      const baseIntensity = this.lowQuality ? 0.52 : 0.56;
      this.bloomEffect.intensity = baseIntensity + s.bloodMoon * 0.06;
    }
  }

  public render(dt: number): void {
    // Reset once per frame so renderer.info.render accumulates shadow + scene + post passes
    this.renderer.info.reset();
    this.composer.render(dt);
  }

  public setSize(width: number, height: number): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.composer.setSize(this.width, this.height, false);
  }

  public dispose(): void {
    this.composer.dispose();
    this.effectPass = null;
    this.bloomEffect = null;
    this.gradeEffect = null;
    this.smaaEffect = null;
    this.toneMappingEffect = null;
  }
}
