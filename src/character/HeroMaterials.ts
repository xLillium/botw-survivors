import * as THREE from 'three';

export type HeroSurfaceType = 'neutral' | 'cloth' | 'skin' | 'hair' | 'leather' | 'metal';

const SURFACE_TYPE_ID: Record<HeroSurfaceType, number> = {
  neutral: 0.0,
  cloth: 1.0,
  skin: 2.0,
  hair: 3.0,
  leather: 4.0,
  metal: 5.0,
};

export interface HeroCelOptions {
  color: number | string;
  shadowColor?: number | string;
  rimColor?: number | string;
  rimPower?: number;
  rimIntensity?: number;
  specIntensity?: number;
  specShininess?: number;
  emissiveColor?: number | string;
  emissiveIntensity?: number;
  doubleSided?: boolean;
  hairSheen?: boolean;
  bladeGleam?: boolean;
  surfaceType?: HeroSurfaceType;
  detailStrength?: number;
  embroideredTrim?: number;
}

/**
 * Shared lighting & feedback uniforms across all Kael cel-shaded materials.
 * Allows instant hit-flash, level-up golden aura, Blood Moon rim/shadow mood,
 * biome sun/ambient/rim sync, and dynamic combat flash lighting.
 */
export interface HeroSharedUniforms {
  uSunDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uAmbientColor: { value: THREE.Color };
  uBiomeRimColor: { value: THREE.Color };
  uHitFlash: { value: number };
  uGlowAmount: { value: number };
  uBloodMoon: { value: number };
  uTime: { value: number };
  uFlashLightPos: { value: THREE.Vector4[] };
  uFlashLightCol: { value: THREE.Vector4[] };
}

export function createHeroSharedUniforms(): HeroSharedUniforms {
  return {
    uSunDir: { value: new THREE.Vector3(0.55, 0.78, 0.48).normalize() },
    uSunColor: { value: new THREE.Color(0xfff6e0) },
    uAmbientColor: { value: new THREE.Color(0x6b92c4) },
    uBiomeRimColor: { value: new THREE.Color(0xfff0c8) },
    uHitFlash: { value: 0 },
    uGlowAmount: { value: 0 },
    uBloodMoon: { value: 0 },
    uTime: { value: 0 },
    uFlashLightPos: {
      value: [
        new THREE.Vector4(0, 0, 0, 1),
        new THREE.Vector4(0, 0, 0, 1),
        new THREE.Vector4(0, 0, 0, 1),
      ],
    },
    uFlashLightCol: {
      value: [
        new THREE.Vector4(0, 0, 0, 0),
        new THREE.Vector4(0, 0, 0, 0),
        new THREE.Vector4(0, 0, 0, 0),
      ],
    },
  };
}

/**
 * Unified Hero Cel Vertex Shader generator.
 * When `baked` is true, reads per-vertex baked material attributes (`aBaseColor`, `aShadowColor`,
 * `aRimColor`, `aMatParams`, `aMatStyle`) so merged bone batches share 100% identical BotW
 * material craft (twill weave, skin SSS, anisotropic hair ribbon, leather grain, brushed metal).
 */
function buildHeroCelVert(baked: boolean): string {
  const header = baked ? '#define USE_BAKED_ATTRS\n' : '';
  return (
    header +
    /* glsl */ `
  #ifdef USE_BAKED_ATTRS
    attribute vec3 aBaseColor;
    attribute vec3 aShadowColor;
    attribute vec3 aRimColor;
    attribute vec4 aMatParams; // x=rimPower, y=rimIntensity, z=specIntensity, w=specShininess
    attribute vec4 aMatStyle;  // x=surfaceType, y=detailStrength, z=bladeGleam, w=embroideredTrim

    varying vec3 vBaseColor;
    varying vec3 vShadowColor;
    varying vec3 vRimColor;
    varying vec4 vMatParams;
    varying vec4 vMatStyle;
  #endif

  varying vec3 vNormalWorld;
  varying vec3 vLocalPos;
  varying vec3 vLocalNormal;
  varying vec3 vWorldPos;
  varying vec2 vUv;

  void main() {
    vUv = uv;
    vLocalPos = position;
    vLocalNormal = normal;
    #ifdef USE_BAKED_ATTRS
      vBaseColor = aBaseColor;
      vShadowColor = aShadowColor;
      vRimColor = aRimColor;
      vMatParams = aMatParams;
      vMatStyle = aMatStyle;
    #endif

    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vec3 wNorm = mat3(modelMatrix) * normal;
    float wLen = length(wNorm);
    vNormalWorld = wLen > 1e-5 ? (wNorm / wLen) : vec3(0.0, 1.0, 0.0);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`
  );
}

/**
 * Unified Hero Cel Fragment Shader generator (WebGL1/2 compatible: float hash, mod(), zero uint).
 * Features:
 * - Biome-synced sun/ambient/rim lighting + 3 dynamic combat flash lights
 * - Dry-brush painterly cel terminator (adapted from print/lib/10_dry_brush_bristle_skips.glsl)
 * - Champion Tunic 2/2 twill cloth weave (adapted from sculpt/lib/10_weave.glsl) + velvet rim + embroidery
 * - Warm coral-peach skin subsurface scattering along the cel terminator
 * - Anisotropic BotW double-ribbon hair sheen (works on BOTH baked and unbaked meshes)
 * - Procedural pebble leather grain + brushed metallic anisotropic highlight & HDR blade gleam
 * - Strict <= 0.90 linear cap on non-emissives so Bloom only kisses blade gleam & Sheikah cyan
 */
function buildHeroCelFrag(baked: boolean): string {
  const header = baked ? '#define USE_BAKED_ATTRS\n' : '';
  return (
    header +
    /* glsl */ `
  #ifdef USE_BAKED_ATTRS
    varying vec3 vBaseColor;
    varying vec3 vShadowColor;
    varying vec3 vRimColor;
    varying vec4 vMatParams;
    varying vec4 vMatStyle;
  #else
    uniform vec3 uBaseColor;
    uniform vec3 uShadowColor;
    uniform vec3 uRimColor;
    uniform float uRimPower;
    uniform float uRimIntensity;
    uniform float uSpecIntensity;
    uniform float uSpecShininess;
    uniform vec3 uEmissiveColor;
    uniform float uEmissiveIntensity;
    uniform float uHairSheen;
    uniform float uBladeGleam;
    uniform float uScarfPattern;
    uniform vec3 uScarfStripeColor;
    uniform vec4 uMatStyle;
  #endif

  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uAmbientColor;
  uniform vec3 uBiomeRimColor;
  uniform float uHitFlash;
  uniform float uGlowAmount;
  uniform float uBloodMoon;
  uniform float uTime;
  uniform vec4 uFlashLightPos[3];
  uniform vec4 uFlashLightCol[3];

  varying vec3 vNormalWorld;
  varying vec3 vLocalPos;
  varying vec3 vLocalNormal;
  varying vec3 vWorldPos;
  varying vec2 vUv;

  // David Hoskins float hash (WebGL1/2 safe, zero uint)
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float vnoise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash12(i);
    float b = hash12(i + vec2(1.0, 0.0));
    float c = hash12(i + vec2(0.0, 1.0));
    float d = hash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  // Dry-brush bristle tooth adapted from print/lib/10_dry_brush_bristle_skips.glsl (L47-53)
  float evalDryBrush2(vec2 p) {
    vec2 q = mat2(0.872, 0.488, -0.488, 0.872) * p;
    float strokes = vnoise2(q * vec2(15.0, 34.0));
    float tooth = vnoise2(p * 26.0 + vec2(strokes * 1.35, -strokes * 0.85));
    return strokes * 0.60 + tooth * 0.40;
  }

  // Fast 2/2 twill cloth weave adapted from sculpt/lib/10_weave.glsl: mod(I + J, 4) < 2
  // Returns x = relief (-1..1), y = crossing groove occlusion (0..1)
  vec2 evalTwill2(vec2 p) {
    vec2 cell = floor(p);
    vec2 f = fract(p) - 0.5;
    float lift = mod(cell.x + cell.y, 4.0) < 2.0 ? 1.0 : -1.0;
    float across = lift > 0.0 ? (f.x * 2.0) : (f.y * 2.0);
    float along = lift > 0.0 ? f.y : f.x;
    float tube = sqrt(max(0.0, 1.0 - min(0.94, across * across)));
    float crimp = 0.82 + 0.18 * cos(along * 6.2831853);
    float threadId = lift > 0.0 ? cell.x : cell.y;
    float slub = (hash12(vec2(threadId, lift * 7.13)) - 0.5) * 0.16;
    float h = tube * crimp + slub;
    float groove = 1.0 - smoothstep(0.28, 0.92, tube);
    return vec2((h - 0.56) * 1.45, groove);
  }

  // Procedural pebble leather micro-grain (2-octave ridged cellular noise)
  float evalLeather2(vec2 p) {
    float n1 = vnoise2(p * 44.0);
    float n2 = vnoise2(p * 88.0 + vec2(4.7, 9.3));
    float pebble = 1.0 - abs(n1 * 2.0 - 1.0);
    return mix(pebble * pebble, n2, 0.34);
  }

  void main() {
    float nLen = length(vNormalWorld);
    vec3 N = nLen > 1e-4 ? vNormalWorld / nLen : vec3(0.0, 1.0, 0.0);
    if (!gl_FrontFacing) {
      N = -N;
    }
    float lLen = length(uSunDir);
    vec3 L = lLen > 1e-4 ? uSunDir / lLen : vec3(0.4, 0.8, 0.4);
    vec3 viewRaw = cameraPosition - vWorldPos;
    float camDist = max(length(viewRaw), 0.001);
    vec3 V = viewRaw / camDist;

    float bm = clamp(uBloodMoon, 0.0, 1.0);

    #ifdef USE_BAKED_ATTRS
      vec3 baseCol = vBaseColor;
      vec3 shCol = vShadowColor;
      vec3 rimCol = vRimColor;
      float rimPower = vMatParams.x;
      float rimIntensity = vMatParams.y;
      float specIntensity = vMatParams.z;
      float specShininess = vMatParams.w;
      vec4 matStyle = vMatStyle;
      float isHair = step(2.5, matStyle.x) * step(matStyle.x, 3.5);
      float bladeGleam = matStyle.z;
      float scarfPattern = 0.0;
    #else
      vec3 baseCol = uBaseColor;
      vec3 shCol = uShadowColor;
      vec3 rimCol = uRimColor;
      float rimPower = uRimPower;
      float rimIntensity = uRimIntensity;
      float specIntensity = uSpecIntensity;
      float specShininess = uSpecShininess;
      vec4 matStyle = uMatStyle;
      float isHair = max(step(2.5, matStyle.x) * step(matStyle.x, 3.5), uHairSheen);
      float bladeGleam = max(matStyle.z, uBladeGleam);
      float scarfPattern = uScarfPattern;
    #endif

    float surfType = matStyle.x;
    float detailStr = matStyle.y;
    float embTrim = matStyle.w;

    float isCloth = step(0.5, surfType) * step(surfType, 1.5);
    float isSkin = step(1.5, surfType) * step(surfType, 2.5);
    float isLeather = step(3.5, surfType) * step(surfType, 4.5);
    float isMetal = step(4.5, surfType) * step(surfType, 5.5);

    // Distance & grazing damping: tactile craftsmanship in Showcase, shimmer-free at gameplay zoom
    float closeUp = 1.0 - smoothstep(5.0, 11.5, camDist);
    float gameplayBoost = smoothstep(6.5, 13.5, camDist);
    float ndotv = clamp(dot(N, V), 0.0, 1.0);
    float fresnel = 1.0 - ndotv;
    float detailVis = closeUp * smoothstep(0.14, 0.44, ndotv);

    // Seam-free bone-local triplanar weights (never swims when Kael runs or turns!)
    vec3 ln = abs(normalize(vLocalNormal + vec3(1e-5)));
    vec3 tw = ln * ln;
    tw = tw * tw;
    tw /= max(tw.x + tw.y + tw.z, 1e-4);

    // 1. Optional golden embroidered stripes + woven chevron motif on the flowing scarf tail
    #ifndef USE_BAKED_ATTRS
    if (scarfPattern > 0.5) {
      float stripe1 = smoothstep(0.75, 0.77, vUv.x) * (1.0 - smoothstep(0.81, 0.83, vUv.x));
      float stripe2 = smoothstep(0.89, 0.91, vUv.x) * (1.0 - smoothstep(0.96, 0.98, vUv.x));
      float border = smoothstep(0.41, 0.45, abs(vUv.y - 0.5));
      float diamond = smoothstep(0.84, 0.86, vUv.x) * (1.0 - smoothstep(0.875, 0.89, vUv.x))
                    * smoothstep(0.42, 0.22, abs(fract(vUv.y * 5.0) - 0.5));
      float goldMask = clamp(stripe1 + stripe2 + border * 0.55 + diamond * 0.85, 0.0, 1.0);
      baseCol = mix(baseCol, uScarfStripeColor, goldMask);
      shCol = mix(shCol, uScarfStripeColor * 0.52, goldMask);
      embTrim = max(embTrim, goldMask * 0.9);
    }
    #endif

    // 2. Procedural micro-surface craft (2/2 twill cloth weave, embroidered trim, leather grain, hair strands, brushed metal)
    float ndotlMicro = 0.0;
    float hairStrandVal = 0.5;
    float metalBrushVal = 0.5;

    if (isCloth > 0.5 && detailVis > 0.01) {
      vec2 weave;
      if (scarfPattern > 0.5) {
        weave = evalTwill2(vUv * vec2(86.0, 26.0));
      } else {
        float wFreq = mix(106.0, 88.0, clamp(detailStr, 0.0, 1.0));
        weave = evalTwill2(vLocalPos.xy * wFreq) * tw.z
              + evalTwill2(vLocalPos.zy * wFreq) * tw.x
              + evalTwill2(vLocalPos.xz * wFreq) * tw.y;
      }
      float wAmp = detailVis * detailStr;
      // Subtle warp/weft hue-value interplay + thread crossing micro-occlusion
      float weaveLit = 1.0 + weave.x * 0.11 * wAmp;
      float weaveOcc = 1.0 - weave.y * 0.095 * wAmp;
      baseCol *= weaveLit * weaveOcc;
      shCol *= (0.96 + weave.x * 0.06 * wAmp) * weaveOcc;
      ndotlMicro += weave.x * 0.042 * wAmp;

      // Golden-cream satin stitch relief on embroidered Champion trim & scarf border
      if (embTrim > 0.25) {
        vec2 eCoord = scarfPattern > 0.5 ? vUv * vec2(120.0, 42.0) : (vLocalPos.xy * tw.z + vLocalPos.zy * tw.x + vLocalPos.xz * tw.y) * 145.0;
        float chevron = abs(fract((eCoord.x + eCoord.y) * 0.28) - 0.5) + abs(fract((eCoord.x - eCoord.y) * 0.28) - 0.5);
        float stitch = smoothstep(0.32, 0.72, chevron);
        float eMask = embTrim * detailVis;
        baseCol = mix(baseCol, baseCol * vec3(1.12, 1.09, 0.96), stitch * 0.26 * eMask);
        ndotlMicro += (stitch - 0.5) * 0.055 * eMask;
      }
    } else if (isLeather > 0.5 && detailVis > 0.01) {
      float lGrain = evalLeather2(vLocalPos.xy) * tw.z
                   + evalLeather2(vLocalPos.zy) * tw.x
                   + evalLeather2(vLocalPos.xz) * tw.y;
      float lAmp = detailVis * detailStr;
      baseCol *= 1.0 + (lGrain - 0.45) * 0.16 * lAmp;
      shCol *= 1.0 + (lGrain - 0.45) * 0.10 * lAmp;
      ndotlMicro += (lGrain - 0.45) * 0.065 * lAmp;
    } else if (isHair > 0.5) {
      vec2 hCoord = vec2((vLocalPos.x * 1.15 + vLocalPos.z * 0.85) * 44.0, vLocalPos.y * 8.5);
      hairStrandVal = vnoise2(hCoord) * 0.65 + vnoise2(hCoord * vec2(2.1, 1.3) + vec2(5.2, 1.7)) * 0.35;
      float hAmp = closeUp * detailStr;
      baseCol *= 1.0 + (hairStrandVal - 0.5) * 0.09 * hAmp;
    } else if (isMetal > 0.5) {
      vec2 mCoord = vec2((vLocalPos.x + vLocalPos.z) * 78.0, vLocalPos.y * 12.0);
      metalBrushVal = vnoise2(mCoord);
      float mAmp = detailVis * detailStr;
      baseCol *= 1.0 + (metalBrushVal - 0.5) * 0.085 * mAmp;
    }

    // 3. Dry-brush painterly cel terminator (organic brushstroke breakup right at the cel shadow step)
    float dryBrush = scarfPattern > 0.5
      ? evalDryBrush2(vUv * vec2(1.4, 0.35))
      : (evalDryBrush2(vLocalPos.xy) * tw.z
         + evalDryBrush2(vLocalPos.zy) * tw.x
         + evalDryBrush2(vLocalPos.xz) * tw.y);
    float brushWeight = mix(0.058, 0.024, gameplayBoost) * (isSkin > 0.5 ? 0.42 : (isMetal > 0.5 ? 0.38 : 1.0));
    float ndotl = dot(N, L);
    float ndotlStyled = ndotl + (dryBrush - 0.5) * brushWeight + ndotlMicro;

    // 3-band BotW cel ramp with painterly dry-brush transition
    float litBand = smoothstep(0.12, 0.26, ndotlStyled);
    float midBand = smoothstep(-0.28, -0.12, ndotlStyled);

    // Cool biome-synced sky-tinted shadow in daylight -> cool moonlit plum-indigo shadow in Blood Moon
    vec3 skyShadowTint = mix(vec3(0.68, 0.78, 0.96), clamp(uAmbientColor * 1.18, vec3(0.35), vec3(1.15)), 0.45);
    vec3 dayShadowCol = mix(baseCol * 0.56 * skyShadowTint, shCol * mix(vec3(1.0), skyShadowTint, 0.28), 0.62);
    vec3 bmShadowCol = mix(baseCol * vec3(0.36, 0.30, 0.54) + vec3(0.032, 0.016, 0.048), shCol * vec3(0.72, 0.56, 0.88), 0.45);
    vec3 shadowCol = mix(dayShadowCol, bmShadowCol, bm * 0.78);

    vec3 midCol = baseCol * mix(vec3(0.94, 0.96, 1.0), vec3(0.92, 0.94, 1.02), bm);
    vec3 sunTint = mix(uSunColor * 1.06, vec3(0.92, 0.96, 1.04), bm * 0.65);
    vec3 warmLitCol = baseCol * mix(vec3(1.0), sunTint, 0.48);

    vec3 color = mix(shadowCol, midCol, midBand);
    color = mix(color, warmLitCol, litBand);

    // 4. Warm Skin Subsurface Scattering Terminator (luminous coral-peach shift at cel shadow edge)
    if (isSkin > 0.5) {
      float sssBand = exp(-pow((ndotl - 0.08) / 0.16, 2.0));
      vec3 sssCol = mix(vec3(0.96, 0.38, 0.24), vec3(0.68, 0.20, 0.26), bm * 0.65);
      color += sssCol * sssBand * (0.21 + 0.07 * closeUp);

      // Soft warm backlit scatter on ears / cheeks when sun grazes from behind
      float backScatter = pow(clamp(dot(V, -L), 0.0, 1.0), 2.4) * pow(max(fresnel, 0.0001), 1.65);
      color += vec3(0.96, 0.46, 0.30) * backScatter * 0.15 * (1.0 - bm * 0.72);
    }

    // Upward sky bounce fill so undersides look painterly & sunlit, never muddy
    float hemi = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 activeAmbient = mix(uAmbientColor, vec3(0.28, 0.42, 0.68), bm * 0.75);
    color += activeAmbient * baseCol * (0.12 * hemi);

    // 5. Material-specific specular, hair anisotropic ribbon, cloth velvet, brushed metal & blade gleam
    vec3 halfRaw = L + V;
    float hLen = length(halfRaw);
    vec3 H = hLen > 1e-4 ? halfRaw / hLen : V;
    float ndoth = max(dot(N, H), 0.0001);
    float bladeSpec = 0.0;

    if (isHair > 0.5) {
      // Anisotropic BotW golden-blonde specular hair ribbon band (works on BOTH normal & baked meshes!)
      // Smoothly sweeps tangent across crown so there is zero pole seam in top-down gameplay view
      vec3 hairAxis = mix(vec3(0.0, 1.0, 0.0), vec3(0.0, 0.0, 1.0), smoothstep(0.75, 0.96, abs(N.y)));
      vec3 hairT = hairAxis - N * dot(N, hairAxis);
      float htLen = length(hairT);
      hairT = htLen > 1e-3 ? (hairT / htLen) : vec3(1.0, 0.0, 0.0);

      float shift1 = (hairStrandVal - 0.5) * 0.26 + 0.10;
      float shift2 = shift1 - 0.24;
      vec3 T1 = normalize(hairT + N * shift1);
      vec3 T2 = normalize(hairT + N * shift2);

      float tdoth1 = clamp(dot(T1, H), -1.0, 1.0);
      float sinTH1 = sqrt(max(0.0, 1.0 - tdoth1 * tdoth1));
      float tdoth2 = clamp(dot(T2, H), -1.0, 1.0);
      float sinTH2 = sqrt(max(0.0, 1.0 - tdoth2 * tdoth2));

      float hairVis = smoothstep(-0.10, 0.35, ndotl) * smoothstep(-0.18, 0.45, N.y);
      float band1 = smoothstep(0.76, 0.88, pow(max(sinTH1, 0.0001), 22.0)) * hairVis;
      float band2 = smoothstep(0.70, 0.85, pow(max(sinTH2, 0.0001), 11.0)) * hairVis * 0.42;

      vec3 hairSheenCol = mix(vec3(1.0, 0.96, 0.74), vec3(0.86, 0.95, 1.0), bm * 0.50);
      color += hairSheenCol * (band1 * 0.44 + band2 * 0.22);
    }

    if (isCloth > 0.5) {
      // Soft BotW woven-fabric velvet rim sheen on sunlit grazing folds
      float velvet = pow(max(fresnel, 0.0001), 2.15) * (0.35 + 0.65 * litBand) * (1.0 - bm * 0.70);
      vec3 velvetCol = mix(baseCol * 1.18, vec3(0.88, 0.97, 1.0), 0.44);
      color += velvetCol * velvet * (0.20 + 0.06 * closeUp);
    }

    if (isMetal > 0.5) {
      // Subtle painterly sky-to-horizon brushed metallic reflection bounce
      vec3 R = reflect(-V, N);
      float envUp = smoothstep(-0.22, 0.68, R.y);
      vec3 envCol = mix(activeAmbient * 0.62, sunTint * 1.12, envUp);
      color = mix(color, color * 0.64 + baseCol * envCol * 0.68, 0.32 * detailStr);

      // Brushed longitudinal anisotropic specular highlight
      vec3 mT = vec3(0.0, 1.0, 0.0) - N * N.y;
      float mtLen = length(mT);
      mT = mtLen > 1e-3 ? (mT / mtLen) : vec3(1.0, 0.0, 0.0);
      float mShift = (metalBrushVal - 0.5) * 0.18;
      vec3 mTan = normalize(mT + N * mShift);
      float mDot = clamp(dot(mTan, H), -1.0, 1.0);
      float mSin = sqrt(max(0.0, 1.0 - mDot * mDot));
      float anisoSpec = smoothstep(0.76, 0.90, pow(max(mSin, 0.0001), 16.0)) * smoothstep(-0.08, 0.28, ndotl);
      color += sunTint * anisoSpec * max(specIntensity, 0.35) * 0.46;

      if (specIntensity > 0.001) {
        float spec = smoothstep(0.84, 0.92, pow(ndoth, specShininess));
        color += sunTint * spec * specIntensity * 0.68;
        bladeSpec = max(spec, anisoSpec * 0.65) * bladeGleam;
      }
      if (bladeGleam > 0.5) {
        // Subtle animated gleam traveling along the Champion's blade edge
        float edgeSweep = pow(max(0.0, sin(vLocalPos.y * 5.8 - uTime * 2.6) * 0.5 + 0.5), 14.0);
        float edgeMask = smoothstep(0.18, 0.85, fresnel) * smoothstep(0.14, 0.35, vLocalPos.y);
        bladeSpec = max(bladeSpec, edgeSweep * edgeMask * 0.72);
      }
    } else if (specIntensity > 0.001) {
      float shininess = isLeather > 0.5 ? max(8.0, specShininess * 0.78) : specShininess;
      float specRaw = pow(ndoth, shininess);
      float spec = isLeather > 0.5
        ? smoothstep(0.68, 0.88, specRaw) * (0.85 + 0.25 * detailVis)
        : smoothstep(0.84, 0.92, specRaw);
      vec3 specCol = isLeather > 0.5 ? mix(sunTint, vec3(1.0, 0.88, 0.72), 0.45) : sunTint;
      color += specCol * spec * specIntensity * 0.70;
      bladeSpec = spec * bladeGleam;
    }

    // 6. Dynamic combat flash lights (explosions, lightning, level-up bursts)
    for (int fi = 0; fi < 3; fi++) {
      float fInt = uFlashLightCol[fi].w;
      if (fInt > 0.001) {
        vec3 toF = uFlashLightPos[fi].xyz - vWorldPos;
        float fDist = length(toF);
        float fRad = max(uFlashLightPos[fi].w, 0.5);
        float att = clamp(1.0 - fDist / fRad, 0.0, 1.0);
        att = att * att;
        vec3 fDir = toF / max(fDist, 0.001);
        float fNdl = 0.35 + 0.65 * smoothstep(-0.15, 0.35, dot(N, fDir));
        color += baseCol * uFlashLightCol[fi].rgb * (att * fNdl * min(fInt * 0.08, 0.60));
      }
    }

    // 7. Crisp BotW sunlit gold rim in daylight (biome-synced!) & cool-cyan moonlit separation in Blood Moon
    float rimEdgeLow = mix(0.52, 0.36, gameplayBoost);
    float rimEdgeHigh = mix(0.76, 0.68, gameplayBoost);
    float rimMask = smoothstep(rimEdgeLow, rimEdgeHigh, pow(max(fresnel, 0.0001), max(1.35, rimPower - gameplayBoost * 0.45)));
    float sunRimBias = clamp(dot(N, L) * 0.55 + 0.65, 0.35, 1.0);
    float upperMask = smoothstep(-0.1, 0.75, N.y);
    float topSilhouette = smoothstep(0.15, 0.85, N.y) * gameplayBoost;

    vec3 dayRimCol = mix(mix(rimCol, uBiomeRimColor, 0.42), vec3(1.0, 0.90, 0.62), 0.24);
    color += dayRimCol * rimMask * (rimIntensity * (1.0 + gameplayBoost * 0.38)) * sunRimBias * (1.0 - bm * 0.82);
    color += mix(dayRimCol, vec3(1.0, 0.96, 0.84), 0.45) * topSilhouette * 0.12 * (1.0 - bm * 0.75);

    if (bm > 0.001) {
      float moonRim = smoothstep(0.28, 0.74, fresnel) * (0.45 + 0.55 * upperMask);
      float crimsonBounce = smoothstep(0.34, 0.82, fresnel) * (1.0 - upperMask);
      color += vec3(0.32, 0.86, 1.00) * moonRim * (0.58 + gameplayBoost * 0.26) * bm;
      color += vec3(0.92, 0.14, 0.20) * crimsonBounce * 0.42 * bm;
      color += vec3(0.45, 0.88, 1.00) * topSilhouette * 0.15 * bm;
    }

    // Subtle dark silhouette edge anchor on grazing rims at gameplay distance
    float edgeInk = (1.0 - smoothstep(0.08, 0.24, ndotv)) * gameplayBoost * 0.42;
    color = mix(color, mix(vec3(0.08, 0.06, 0.07), vec3(0.05, 0.02, 0.04), bm), edgeInk);

    // Hurt warm white-coral flash (kept below bloom threshold)
    if (uHitFlash > 0.001) {
      color = mix(color, vec3(0.88, 0.74, 0.64), clamp(uHitFlash * 0.82, 0.0, 0.86));
    }

    // Level-up golden aura: subtle rim-only edge kept below bloom threshold
    if (uGlowAmount > 0.001) {
      float auraRim = pow(max(fresnel, 0.0001), 2.8);
      color += vec3(1.0, 0.84, 0.34) * (auraRim * 0.42) * uGlowAmount;
    }

    // Strict sub-bloom shoulder compression: all non-emissive hero colors stay <= 0.90 linear (<= 0.92 spec)
    float maxCh = max(color.r, max(color.g, color.b));
    if (maxCh > 0.76) {
      float excess = maxCh - 0.76;
      float compressed = 0.76 + (excess / (1.0 + excess * 7.0)) * 0.14;
      color *= compressed / maxCh;
    }

    // Intentional HDR emissives & Champion blade gleam added AFTER non-emissive cap so Bloom only kisses them!
    #ifndef USE_BAKED_ATTRS
      color += uEmissiveColor * uEmissiveIntensity;
    #endif
    if (bladeSpec > 0.001) {
      vec3 gleamCol = mix(vec3(1.18, 1.32, 1.50), vec3(0.68, 1.42, 1.72), bm);
      color += gleamCol * bladeSpec * 0.92;
    }

    gl_FragColor = vec4(clamp(color, vec3(0.0), vec3(4.0)), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`
  );
}

const CEL_VERT = buildHeroCelVert(false);
const CEL_FRAG = buildHeroCelFrag(false);
const BAKED_CEL_VERT = buildHeroCelVert(true);
const BAKED_CEL_FRAG = buildHeroCelFrag(true);

export function createCelMaterial(
  shared: HeroSharedUniforms,
  opts: HeroCelOptions
): THREE.ShaderMaterial {
  const baseColor = new THREE.Color(opts.color);
  const shadowColor = opts.shadowColor
    ? new THREE.Color(opts.shadowColor)
    : baseColor.clone().multiply(new THREE.Color(0.58, 0.62, 0.78));
  const rimColor = new THREE.Color(opts.rimColor ?? 0xfff5d6);
  const emissiveColor = new THREE.Color(opts.emissiveColor ?? 0x000000);

  const resolvedSurface: HeroSurfaceType =
    opts.surfaceType ?? (opts.hairSheen ? 'hair' : opts.bladeGleam ? 'metal' : 'neutral');
  const matStyle = new THREE.Vector4(
    SURFACE_TYPE_ID[resolvedSurface],
    opts.detailStrength ?? (resolvedSurface === 'neutral' ? 0.0 : 1.0),
    opts.bladeGleam ? 1.0 : 0.0,
    opts.embroideredTrim ?? 0.0
  );

  return new THREE.ShaderMaterial({
    uniforms: {
      uBaseColor: { value: baseColor },
      uShadowColor: { value: shadowColor },
      uRimColor: { value: rimColor },
      uRimPower: { value: opts.rimPower ?? 2.3 },
      uRimIntensity: { value: opts.rimIntensity ?? 0.52 },
      uSpecIntensity: { value: opts.specIntensity ?? 0.0 },
      uSpecShininess: { value: opts.specShininess ?? 24.0 },
      uEmissiveColor: { value: emissiveColor },
      uEmissiveIntensity: { value: opts.emissiveIntensity ?? 0.0 },
      uHairSheen: { value: opts.hairSheen ? 1.0 : 0.0 },
      uBladeGleam: { value: opts.bladeGleam ? 1.0 : 0.0 },
      uScarfPattern: { value: 0.0 },
      uScarfStripeColor: { value: new THREE.Color(0xf6cf62) },
      uMatStyle: { value: matStyle },
      uSunDir: shared.uSunDir,
      uSunColor: shared.uSunColor,
      uAmbientColor: shared.uAmbientColor,
      uBiomeRimColor: shared.uBiomeRimColor,
      uHitFlash: shared.uHitFlash,
      uGlowAmount: shared.uGlowAmount,
      uBloodMoon: shared.uBloodMoon,
      uTime: shared.uTime,
      uFlashLightPos: shared.uFlashLightPos,
      uFlashLightCol: shared.uFlashLightCol,
    },
    vertexShader: CEL_VERT,
    fragmentShader: CEL_FRAG,
    side: opts.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });
}

/**
 * Creates a unified per-bone baked cel ShaderMaterial sharing 100% of the same BotW shader code
 * (twill weave, skin SSS, anisotropic hair ribbon, leather grain, brushed metal, biome & flash lights).
 */
export function createBakedHeroCelMaterial(
  shared: HeroSharedUniforms,
  doubleSided: boolean
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: shared.uSunDir,
      uSunColor: shared.uSunColor,
      uAmbientColor: shared.uAmbientColor,
      uBiomeRimColor: shared.uBiomeRimColor,
      uHitFlash: shared.uHitFlash,
      uGlowAmount: shared.uGlowAmount,
      uBloodMoon: shared.uBloodMoon,
      uTime: shared.uTime,
      uFlashLightPos: shared.uFlashLightPos,
      uFlashLightCol: shared.uFlashLightCol,
    },
    vertexShader: BAKED_CEL_VERT,
    fragmentShader: BAKED_CEL_FRAG,
    side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });
}

function buildOutlineVert(baked: boolean): string {
  const header = baked ? '#define USE_BAKED_OUTLINE\n' : '';
  return (
    header +
    /* glsl */ `
  #ifdef USE_BAKED_OUTLINE
    attribute float aOutlineWidth;
    attribute vec3 aOutlineColor;
    varying vec3 vOutlineColor;
  #else
    uniform float uOutlineWidth;
  #endif
  varying float vGameplayDist;

  void main() {
    #ifdef USE_BAKED_OUTLINE
      vOutlineColor = aOutlineColor;
      float w = aOutlineWidth;
    #else
      float w = uOutlineWidth;
    #endif
    vec4 mvOrigin = modelViewMatrix * vec4(position, 1.0);
    float dist = max(-mvOrigin.z, 1.0);
    // Keep delicate ink lines in title/showcase close-up, expand smoothly at top-down gameplay distance
    vGameplayDist = smoothstep(6.5, 13.5, dist);
    float distScale = mix(1.0, clamp(dist * 0.165, 1.0, 2.85), vGameplayDist);
    vec3 nrm = length(normal) > 1e-5 ? normalize(normal) : vec3(0.0, 1.0, 0.0);
    vec3 displaced = position + nrm * (w * distScale);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
  }
`
  );
}

function buildOutlineFrag(baked: boolean): string {
  const header = baked ? '#define USE_BAKED_OUTLINE\n' : '';
  return (
    header +
    /* glsl */ `
  #ifdef USE_BAKED_OUTLINE
    varying vec3 vOutlineColor;
  #else
    uniform vec3 uOutlineColor;
  #endif
  varying float vGameplayDist;

  void main() {
    #ifdef USE_BAKED_OUTLINE
      vec3 baseInk = vOutlineColor;
    #else
      vec3 baseInk = uOutlineColor;
    #endif
    // Deepen outline to crisp charcoal ink at gameplay distance for clear grayscale silhouette pop
    vec3 inkColor = mix(baseInk, baseInk * 0.48, vGameplayDist);
    gl_FragColor = vec4(inkColor, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`
  );
}

const OUTLINE_VERT = buildOutlineVert(false);
const OUTLINE_FRAG = buildOutlineFrag(false);
const BAKED_OUTLINE_VERT = buildOutlineVert(true);
const BAKED_OUTLINE_FRAG = buildOutlineFrag(true);

export function createOutlineMaterial(
  width: number = 0.0045,
  color: number = 0x3b2a24
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uOutlineWidth: { value: width },
      uOutlineColor: { value: new THREE.Color(color) },
    },
    vertexShader: OUTLINE_VERT,
    fragmentShader: OUTLINE_FRAG,
    side: THREE.BackSide,
    depthWrite: true,
  });
}

export function createBakedOutlineMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: BAKED_OUTLINE_VERT,
    fragmentShader: BAKED_OUTLINE_FRAG,
    side: THREE.BackSide,
    depthWrite: true,
  });
}

/**
 * Adds a clean, subtle inverted-hull ink contour child mesh for crisp BotW silhouette readability.
 */
export function attachOutline(
  mesh: THREE.Mesh,
  width: number = 0.0042,
  color: number = 0x3b2a24
): THREE.Mesh {
  const outlineMat = createOutlineMaterial(width, color);
  const outlineMesh = new THREE.Mesh(mesh.geometry, outlineMat);
  outlineMesh.name = `${mesh.name}_outline`;
  outlineMesh.renderOrder = -1;
  outlineMesh.castShadow = false;
  outlineMesh.receiveShadow = false;
  mesh.add(outlineMesh);
  return outlineMesh;
}

export interface HeroPaletteMaterials {
  shared: HeroSharedUniforms;
  skin: THREE.ShaderMaterial;
  skinEarInner: THREE.ShaderMaterial;
  cheekBlush: THREE.MeshBasicMaterial;
  hair: THREE.ShaderMaterial;
  hairTie: THREE.ShaderMaterial;
  tunic: THREE.ShaderMaterial;
  tunicTrim: THREE.ShaderMaterial;
  undershirt: THREE.ShaderMaterial;
  trousers: THREE.ShaderMaterial;
  leatherDark: THREE.ShaderMaterial;
  leatherWarm: THREE.ShaderMaterial;
  pauldronBronze: THREE.ShaderMaterial;
  goldMetal: THREE.ShaderMaterial;
  scarfMain: THREE.ShaderMaterial;
  scarfRibbon: THREE.ShaderMaterial;
  scarfAccent: THREE.ShaderMaterial;
  steelBlade: THREE.ShaderMaterial;
  sheikahBody: THREE.ShaderMaterial;
  sheikahGlow: THREE.MeshBasicMaterial;
  shieldBlue: THREE.ShaderMaterial;
  shieldCrest: THREE.ShaderMaterial;
  sclera: THREE.MeshBasicMaterial;
  irisOuter: THREE.MeshBasicMaterial;
  irisInner: THREE.MeshBasicMaterial;
  irisHighlight: THREE.MeshBasicMaterial;
  pupil: THREE.MeshBasicMaterial;
  catchlight: THREE.MeshBasicMaterial;
  eyelash: THREE.MeshBasicMaterial;
  brow: THREE.ShaderMaterial;
  mouthLine: THREE.MeshBasicMaterial;
  mouthInner: THREE.MeshBasicMaterial;
  ancientBowGlow: THREE.MeshBasicMaterial;
  ancientBowCore: THREE.MeshBasicMaterial;
}

export function createHeroPalette(): HeroPaletteMaterials {
  const shared = createHeroSharedUniforms();

  const scarfRibbon = createCelMaterial(shared, {
    color: 0xd94632,
    shadowColor: 0x80252a,
    rimColor: 0xffb085,
    rimPower: 2.0,
    rimIntensity: 0.58,
    doubleSided: true,
    surfaceType: 'cloth',
    detailStrength: 1.0,
  });
  scarfRibbon.uniforms.uScarfPattern.value = 1.0;

  return {
    shared,
    skin: createCelMaterial(shared, {
      color: 0xffdbc0,
      shadowColor: 0xdba088,
      rimColor: 0xfff7e6,
      rimPower: 2.6,
      rimIntensity: 0.36,
      surfaceType: 'skin',
      detailStrength: 1.0,
    }),
    skinEarInner: createCelMaterial(shared, {
      color: 0xf2b594,
      shadowColor: 0xc9836d,
      rimIntensity: 0.2,
      surfaceType: 'skin',
      detailStrength: 0.8,
    }),
    cheekBlush: new THREE.MeshBasicMaterial({
      color: 0xf58a7a,
      transparent: true,
      opacity: 0.15,
      depthWrite: false,
    }),
    hair: createCelMaterial(shared, {
      color: 0xf4d26a,
      shadowColor: 0xa8782d,
      rimColor: 0xfffce0,
      rimPower: 1.9,
      rimIntensity: 0.68,
      hairSheen: true,
      surfaceType: 'hair',
      detailStrength: 1.0,
    }),
    hairTie: createCelMaterial(shared, {
      color: 0x2b75bf,
      shadowColor: 0x1a4475,
      rimIntensity: 0.35,
      surfaceType: 'cloth',
      detailStrength: 0.65,
    }),
    tunic: createCelMaterial(shared, {
      color: 0x1b96d6,
      shadowColor: 0x114c82,
      rimColor: 0xdcf7ff,
      rimPower: 1.9,
      rimIntensity: 0.74,
      doubleSided: true,
      surfaceType: 'cloth',
      detailStrength: 1.0,
    }),
    tunicTrim: createCelMaterial(shared, {
      color: 0xfae08e,
      shadowColor: 0xb58632,
      rimColor: 0xfffbe0,
      specIntensity: 0.40,
      specShininess: 22,
      rimIntensity: 0.54,
      doubleSided: true,
      surfaceType: 'cloth',
      detailStrength: 0.95,
      embroideredTrim: 1.0,
    }),
    undershirt: createCelMaterial(shared, {
      color: 0xf7f1e1,
      shadowColor: 0xb2bccf,
      rimColor: 0xffffff,
      rimIntensity: 0.38,
      surfaceType: 'cloth',
      detailStrength: 0.65,
    }),
    trousers: createCelMaterial(shared, {
      color: 0xe6d8bc,
      shadowColor: 0x9e917e,
      rimColor: 0xfff8e8,
      rimIntensity: 0.32,
      surfaceType: 'cloth',
      detailStrength: 0.72,
    }),
    leatherDark: createCelMaterial(shared, {
      color: 0x66422e,
      shadowColor: 0x38221e,
      rimColor: 0xdeb08a,
      specIntensity: 0.24,
      specShininess: 16,
      rimIntensity: 0.42,
      surfaceType: 'leather',
      detailStrength: 1.0,
    }),
    leatherWarm: createCelMaterial(shared, {
      color: 0x965e3a,
      shadowColor: 0x573324,
      rimColor: 0xf5caa0,
      specIntensity: 0.26,
      specShininess: 16,
      rimIntensity: 0.42,
      surfaceType: 'leather',
      detailStrength: 1.0,
    }),
    pauldronBronze: createCelMaterial(shared, {
      color: 0xc9964e,
      shadowColor: 0x754e27,
      rimColor: 0xffe9ad,
      specIntensity: 0.52,
      specShininess: 26,
      rimIntensity: 0.55,
      surfaceType: 'metal',
      detailStrength: 0.85,
    }),
    goldMetal: createCelMaterial(shared, {
      color: 0xf5c851,
      shadowColor: 0xa37422,
      rimColor: 0xfff9c9,
      specIntensity: 0.62,
      specShininess: 32,
      rimIntensity: 0.62,
      surfaceType: 'metal',
      detailStrength: 0.9,
    }),
    scarfMain: createCelMaterial(shared, {
      color: 0xd94632,
      shadowColor: 0x80252a,
      rimColor: 0xffb085,
      rimPower: 2.0,
      rimIntensity: 0.58,
      doubleSided: true,
      surfaceType: 'cloth',
      detailStrength: 1.0,
    }),
    scarfRibbon,
    scarfAccent: createCelMaterial(shared, {
      color: 0xf6cf62,
      shadowColor: 0xad7c26,
      rimColor: 0xfff5c4,
      rimIntensity: 0.5,
      doubleSided: true,
      surfaceType: 'cloth',
      detailStrength: 0.9,
      embroideredTrim: 1.0,
    }),
    steelBlade: createCelMaterial(shared, {
      color: 0xdcebf7,
      shadowColor: 0x6b89b0,
      rimColor: 0xffffff,
      specIntensity: 0.84,
      specShininess: 36,
      rimIntensity: 0.72,
      bladeGleam: true,
      surfaceType: 'metal',
      detailStrength: 1.0,
    }),
    sheikahBody: createCelMaterial(shared, {
      color: 0x424c59,
      shadowColor: 0x222933,
      rimColor: 0x6beeff,
      specIntensity: 0.35,
      specShininess: 22,
      rimIntensity: 0.52,
      surfaceType: 'metal',
      detailStrength: 0.65,
    }),
    sheikahGlow: new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.32, 1.55, 2.02),
      toneMapped: false,
    }),
    shieldBlue: createCelMaterial(shared, {
      color: 0x2665b5,
      shadowColor: 0x173669,
      rimColor: 0x99d6ff,
      specIntensity: 0.42,
      specShininess: 24,
      rimIntensity: 0.52,
      surfaceType: 'metal',
      detailStrength: 0.75,
    }),
    shieldCrest: createCelMaterial(shared, {
      color: 0xe34b3b,
      shadowColor: 0x872323,
      rimColor: 0xffb899,
      rimIntensity: 0.4,
      surfaceType: 'metal',
      detailStrength: 0.45,
    }),
    sclera: new THREE.MeshBasicMaterial({ color: 0xe6e2d8 }),
    irisOuter: new THREE.MeshBasicMaterial({ color: 0x145d9e }),
    irisInner: new THREE.MeshBasicMaterial({ color: 0x22b3cc }),
    irisHighlight: new THREE.MeshBasicMaterial({ color: 0x8af7eb }),
    pupil: new THREE.MeshBasicMaterial({ color: 0x131d30 }),
    catchlight: new THREE.MeshBasicMaterial({ color: 0xf4f2eb }),
    eyelash: new THREE.MeshBasicMaterial({ color: 0x3b261c }),
    brow: createCelMaterial(shared, {
      color: 0xa6742e,
      shadowColor: 0x6b471b,
      rimIntensity: 0.25,
      surfaceType: 'hair',
      detailStrength: 0.35,
    }),
    mouthLine: new THREE.MeshBasicMaterial({ color: 0x8c4e3e }),
    mouthInner: new THREE.MeshBasicMaterial({ color: 0x8a3034 }),
    ancientBowGlow: new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.36, 1.58, 2.05),
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
    ancientBowCore: new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.48, 1.88, 2.05),
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  };
}
