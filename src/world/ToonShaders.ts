import * as THREE from 'three';

/**
 * Shared reactive lighting & atmospheric uniforms updated every frame
 * by SkyAndLighting so terrain, cel-shaded props, grass, and foliage
 * stay in tight visual harmony across Morning / Noon / Dusk / Blood Moon.
 */
export interface BotWLightingUniforms {
  uSunDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uShadowColor: { value: THREE.Color };
  uRimColor: { value: THREE.Color };
  uFogColor: { value: THREE.Color };
  uFogNear: { value: number };
  uFogFar: { value: number };
  uTime: { value: number };
  uWindDir: { value: THREE.Vector2 };
  uBloodMoon: { value: number };
  uPlayerPos: { value: THREE.Vector3 };
  /** 3 dynamic combat flash lights: xyz = world pos, w = radius (>=0.5) or invRadiusSq (<0.5). */
  uFlashLightPos: { value: THREE.Vector4[] };
  /** 3 dynamic combat flash lights: rgb = linear color, w = intensity. */
  uFlashLightCol: { value: THREE.Vector4[] };
}

export function createBotWLightingUniforms(): BotWLightingUniforms {
  return {
    uSunDir: { value: new THREE.Vector3(0.58, 0.56, 0.50).normalize() },
    uSunColor: { value: new THREE.Color('#fff0c8') },
    uShadowColor: { value: new THREE.Color('#55729c') },
    uRimColor: { value: new THREE.Color('#ffe6a8') },
    uFogColor: { value: new THREE.Color('#84b2be') },
    uFogNear: { value: 56 },
    uFogFar: { value: 210 },
    uTime: { value: 0 },
    uWindDir: { value: new THREE.Vector2(0.84, 0.54).normalize() },
    uBloodMoon: { value: 0 },
    uPlayerPos: { value: new THREE.Vector3(0, 0, 0) },
    uFlashLightPos: {
      value: [
        new THREE.Vector4(0, 0, 0, 0),
        new THREE.Vector4(0, 0, 0, 0),
        new THREE.Vector4(0, 0, 0, 0),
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

// ============================================================================
// Shared WebGL1/2-Compatible Procedural GLSL Chunks (Zero uint/uvec/int%)
// ============================================================================

/**
 * Float-only David Hoskins hashes + rotated 3-octave FBM for artifact-free painterly noise.
 */
export const BOTW_NOISE_GLSL = /* glsl */ `
  float botwHash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec2 botwHash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  float botwVNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = botwHash12(i);
    float b = botwHash12(i + vec2(1.0, 0.0));
    float c = botwHash12(i + vec2(0.0, 1.0));
    float d = botwHash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float botwFbm3(vec2 p) {
    float s = 0.0;
    float a = 0.54;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 3; i++) {
      s += a * botwVNoise(p);
      p = rot * p * 2.03 + vec2(17.1, 31.7);
      a *= 0.48;
    }
    return s;
  }
`;

/**
 * Smooth domain-warped drifting cumulus cloud shadows shared identically
 * across Terrain, Grass, Wildflowers, and Tree Canopies. Returns [0..1] (0 = cloud shade, 1 = sun).
 * Uses a fast 3-tap warped 2-octave cumulus (40% less fragment ALU across all grass & terrain pixels).
 */
export const BOTW_CLOUD_SHADOW_GLSL = /* glsl */ `
  float sampleBotwCloudSun(vec2 worldXZ, vec2 windDir, float t) {
    vec2 drift = worldXZ * 0.0185 + windDir * (t * 0.165);
    float w = botwVNoise(drift * 0.85 + vec2(4.2, -1.7)) - 0.5;
    vec2 q = drift + vec2(w * 0.65, -w * 0.52);
    float c1 = botwVNoise(q);
    float c2 = botwVNoise(mat2(0.80, -0.60, 0.60, 0.80) * q * 2.03 + vec2(17.1, 31.7));
    float cumulus = c1 * 0.68 + c2 * 0.32;
    return smoothstep(0.32, 0.66, cumulus);
  }
`;

/**
 * 4-harmonic damped-spring wind recoil physics adapted from glsl-studies/common/wind.glsl.
 * Returns vec2(springBend, gustCrestEnvelope).
 */
export const BOTW_SPRING_WIND_GLSL = /* glsl */ `
  float windSpringHarmonic(float phase, float n) {
    float ratio = n / 3.35;
    float rp = 1.0 - ratio * ratio;
    float loss = 0.48 * ratio;
    return (rp * cos(n * phase) + loss * sin(n * phase)) / (rp * rp + loss * loss);
  }

  vec2 evalBotwSpringWind(vec2 worldXZ, vec2 windDir, float t, float phaseJitter) {
    float period = 5.2;
    float cycles = mod(t, 3.0 * period) / period - dot(worldXZ, windDir) * 0.026;
    float env = 0.84 + 0.16 * cos(2.0943951 * cycles);
    float ph = 6.2831853 * fract(cycles - 0.036 * (phaseJitter - 0.5));
    float bend = (35.0
      - 56.0 * windSpringHarmonic(ph, 1.0)
      + 28.0 * windSpringHarmonic(ph, 2.0)
      - 8.0 * windSpringHarmonic(ph, 3.0)
      + windSpringHarmonic(ph, 4.0)) / 128.0;
    float gustPeak = 0.5 - 0.5 * cos(ph);
    gustPeak *= gustPeak;
    return vec2((0.16 + bend * 1.18) * env, clamp(gustPeak * env, 0.0, 1.0));
  }
`;

/**
 * Fast inline 3-slot point flash-light evaluator synced from VfxLightPool via WorldManager.
 * Supports w = radius (>= 0.5) or w = invRadiusSq (< 0.5). Cleanly clamped to avoid blowout.
 */
export const BOTW_FLASH_LIGHTS_GLSL = /* glsl */ `
  uniform vec4 uFlashLightPos[3];
  uniform vec4 uFlashLightCol[3];

  vec3 evalBotwFlashLights(vec3 worldPos, vec3 N) {
    if (uFlashLightCol[0].w + uFlashLightCol[1].w + uFlashLightCol[2].w <= 0.001) {
      return vec3(0.0);
    }
    vec3 acc = vec3(0.0);
    for (int i = 0; i < 3; i++) {
      vec4 lp = uFlashLightPos[i];
      vec4 lc = uFlashLightCol[i];
      if (lc.w > 0.001 && lp.w > 0.00001) {
        vec3 toL = lp.xyz - worldPos;
        float d2 = dot(toL, toL);
        float invR2 = (lp.w < 0.5) ? lp.w : (1.0 / (lp.w * lp.w));
        float atten = clamp(1.0 - d2 * invR2, 0.0, 1.0);
        atten *= atten;
        float invD = inversesqrt(max(d2, 0.0001));
        float ndl = max(dot(N, toL * invD), 0.0);
        float wrap = 0.36 + 0.64 * ndl;
        acc += lc.rgb * (lc.w * 0.082) * atten * wrap;
      }
    }
    return min(acc, vec3(0.85));
  }
`;

// ============================================================================
// Procedural Painterly Canvas Textures (Zero External Assets!)
// ============================================================================

let cachedGrassTex: THREE.CanvasTexture | null = null;
let cachedDirtTex: THREE.CanvasTexture | null = null;
let cachedFoliageTex: THREE.CanvasTexture | null = null;
let cachedStoneTex: THREE.CanvasTexture | null = null;
let cachedBarkTex: THREE.CanvasTexture | null = null;
let cachedShrineRuneTex: THREE.CanvasTexture | null = null;
let cachedShrineRuneEmissiveTex: THREE.CanvasTexture | null = null;
let cachedToonGradient: THREE.DataTexture | null = null;

function createCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function makeTiledTexture(canvas: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Soft BotW painterly Impressionist oil-brushstroke & sunlit clover texture (512x512).
 * Neutral luminance around ~0.88–1.05 so it modulates vertex colors cleanly without darkening.
 */
export function getGrassBrushTexture(): THREE.CanvasTexture {
  if (cachedGrassTex) return cachedGrassTex;
  const size = 512;
  const [canvas, ctx] = createCanvas(size);

  ctx.fillStyle = '#e7e4d3';
  ctx.fillRect(0, 0, size, size);

  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Broad painterly Impressionist ground washes
  for (let i = 0; i < 160; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 16 + rand() * 34;
    const warm = rand() > 0.48;
    ctx.fillStyle = warm
      ? `rgba(255, 250, 224, ${0.06 + rand() * 0.08})`
      : `rgba(176, 178, 134, ${0.06 + rand() * 0.09})`;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        ctx.beginPath();
        ctx.arc(x + ox * size, y + oy * size, rad, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Layered directional oil-brush grass dabs & subtle sunlit clover flecks (wrap-safe)
  for (let i = 0; i < 920; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 12 + rand() * 28;
    const wid = 3.2 + rand() * 6.5;
    const angle = -0.48 + (rand() - 0.5) * 0.52;
    const tone = rand();
    ctx.fillStyle =
      tone > 0.56
        ? `rgba(255, 249, 218, ${0.08 + rand() * 0.12})`
        : tone > 0.14
          ? `rgba(164, 166, 124, ${0.08 + rand() * 0.12})`
          : `rgba(232, 220, 152, ${0.10 + rand() * 0.12})`;

    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        ctx.save();
        ctx.translate(x + ox * size, y + oy * size);
        ctx.rotate(angle);
        ctx.beginPath();
        ctx.ellipse(0, 0, len * 0.5, wid * 0.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  cachedGrassTex = makeTiledTexture(canvas, true);
  return cachedGrassTex;
}

/**
 * Warm ochre Hyrule dirt trail texture with packed earth brush grain,
 * scattered pale limestone pebbles, and subtle wagon/foot ruts (256x256).
 */
export function getDirtTrailTexture(): THREE.CanvasTexture {
  if (cachedDirtTex) return cachedDirtTex;
  const size = 256;
  const [canvas, ctx] = createCanvas(size);

  ctx.fillStyle = '#ddd0bc';
  ctx.fillRect(0, 0, size, size);

  let seed = 6209;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Packed soil painterly smudges
  for (let i = 0; i < 240; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rx = 6 + rand() * 18;
    const ry = 3 + rand() * 8;
    const a = rand() * Math.PI;
    ctx.fillStyle =
      rand() > 0.5
        ? `rgba(255, 244, 222, ${0.08 + rand() * 0.12})`
        : `rgba(156, 124, 88, ${0.09 + rand() * 0.14})`;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        ctx.save();
        ctx.translate(x + ox * size, y + oy * size);
        ctx.rotate(a);
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  // Scattered pale limestone pebbles along dirt roads
  for (let i = 0; i < 85; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 1.6 + rand() * 3.8;
    ctx.fillStyle =
      rand() > 0.35
        ? `rgba(244, 236, 220, ${0.28 + rand() * 0.25})`
        : `rgba(130, 114, 96, ${0.24 + rand() * 0.22})`;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        ctx.beginPath();
        ctx.ellipse(x + ox * size, y + oy * size, r * 1.2, r * 0.85, rand() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  cachedDirtTex = makeTiledTexture(canvas, true);
  return cachedDirtTex;
}

/**
 * Alpha-cutout painted BotW/Ghibli leafy bough cluster texture (256x256)
 * for crossed/cupped tree canopy leaf cards: crisp painted leaf silhouettes,
 * rich dark inner leaf crevices, and sunlit bright outer leaf tips.
 */
export function getFoliageClusterTexture(): THREE.CanvasTexture {
  if (cachedFoliageTex) return cachedFoliageTex;
  const size = 256;
  const [canvas, ctx] = createCanvas(size);
  ctx.clearRect(0, 0, size, size);

  let seed = 9021;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const cx = size * 0.5;
  const cy = size * 0.5;

  // Solid painterly core fill inside r=68 so inner canopy UVs [0.22..0.78] never have alpha holes
  ctx.fillStyle = 'rgb(162, 172, 148)';
  ctx.beginPath();
  ctx.arc(cx, cy, 68, 0, Math.PI * 2);
  ctx.fill();

  // Inner dense shaded leaf silhouette cluster with painterly dappled crevices
  for (let i = 0; i < 54; i++) {
    const a = rand() * Math.PI * 2;
    const dist = Math.pow(rand(), 0.72) * 78;
    const lx = cx + Math.cos(a) * dist;
    const ly = cy + Math.sin(a) * dist;
    const rx = 20 + rand() * 20;
    const ry = 13 + rand() * 12;
    const rot = a + (rand() - 0.5) * 0.75;
    const shade = Math.round(144 + (1 - dist / 86) * 34 + rand() * 28);
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(rot);
    ctx.fillStyle = `rgb(${shade}, ${shade + 10}, ${shade - 10})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Softly overlapping outer painted leaf boughs & sunlit top-lit highlights
  for (let i = 0; i < 76; i++) {
    const a = (i / 76) * Math.PI * 2 + (rand() - 0.5) * 0.24;
    const dist = 28 + rand() * 64;
    const lx = cx + Math.cos(a) * dist;
    const ly = cy + Math.sin(a) * dist;
    const rx = 17 + rand() * 16;
    const ry = 10 + rand() * 9;
    const rot = a + (rand() - 0.5) * 0.55;
    const topBias = Math.max(0, 1 - ly / size);
    const val = Math.round(192 + topBias * 54 + (rand() - 0.5) * 20);
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(rot);
    ctx.fillStyle = `rgb(${Math.min(255, val)}, ${Math.min(255, val + 5)}, ${Math.max(0, val - 14)})`;
    ctx.beginPath();
    ctx.moveTo(-rx, 0);
    ctx.quadraticCurveTo(0, -ry * 1.18, rx, 0);
    ctx.quadraticCurveTo(0, ry * 1.18, -rx, 0);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  cachedFoliageTex = tex;
  return cachedFoliageTex;
}

/**
 * Weathered Great Plateau sandstone / limestone masonry texture with
 * subtle carved seams, painterly stone mottling, and mossy accents.
 */
export function getStoneBlockTexture(): THREE.CanvasTexture {
  if (cachedStoneTex) return cachedStoneTex;
  const size = 256;
  const [canvas, ctx] = createCanvas(size);

  ctx.fillStyle = '#dfd9cc';
  ctx.fillRect(0, 0, size, size);

  let seed = 4201;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Subtle stone block courses
  const rows = 4;
  const rowH = size / rows;
  for (let r = 0; r < rows; r++) {
    const y = r * rowH;
    const cols = 2 + (r % 2);
    const colW = size / cols;
    const offset = (r % 2) * (colW * 0.5);

    for (let c = -1; c <= cols; c++) {
      const x = c * colW + offset;
      const shade = 212 + Math.floor((rand() - 0.5) * 26);
      ctx.fillStyle = `rgb(${shade}, ${shade - 4}, ${shade - 12})`;
      ctx.fillRect(x + 2, y + 2, colW - 4, rowH - 4);
    }

    // Horizontal seam
    ctx.fillStyle = 'rgba(92, 86, 78, 0.35)';
    ctx.fillRect(0, y, size, 2.5);
  }

  // Painterly stone speckles & subtle mossy patches
  for (let i = 0; i < 240; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 2 + rand() * 8;
    const isMoss = rand() < 0.16;
    ctx.fillStyle = isMoss
      ? `rgba(116, 152, 92, ${0.14 + rand() * 0.16})`
      : rand() > 0.5
        ? `rgba(255, 250, 240, ${0.08 + rand() * 0.12})`
        : `rgba(120, 112, 98, ${0.08 + rand() * 0.12})`;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  cachedStoneTex = makeTiledTexture(canvas, true);
  return cachedStoneTex;
}

/**
 * Stylized cel-shaded Hyrule tree bark grain texture.
 */
export function getBarkTexture(): THREE.CanvasTexture {
  if (cachedBarkTex) return cachedBarkTex;
  const size = 256;
  const [canvas, ctx] = createCanvas(size);

  ctx.fillStyle = '#c8b49b';
  ctx.fillRect(0, 0, size, size);

  let seed = 8899;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < 95; i++) {
    const x = rand() * size;
    const w = 3 + rand() * 8;
    const isDark = rand() > 0.4;
    ctx.fillStyle = isDark
      ? `rgba(88, 66, 48, ${0.18 + rand() * 0.22})`
      : `rgba(242, 224, 198, ${0.14 + rand() * 0.16})`;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    for (let y = 0; y <= size; y += 32) {
      ctx.lineTo(x + Math.sin(y * 0.05 + i) * 4, y);
    }
    ctx.lineWidth = w;
    ctx.strokeStyle = ctx.fillStyle;
    ctx.stroke();
  }

  cachedBarkTex = makeTiledTexture(canvas, true);
  return cachedBarkTex;
}

/**
 * Helper drawing the authentic BotW Travel Gate concentric Sheikah mandala & glyph ring
 * (ref-006) onto a 2D canvas context so base albedo and HDR emissive mask stay pixel-aligned.
 */
function drawSheikahTravelGateGlyphs(
  ctx: CanvasRenderingContext2D,
  size: number,
  strokeCol: string,
  coreCol: string,
  glowBlur: number,
): void {
  const cx = size * 0.5;
  const cy = size * 0.5;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = strokeCol;
  ctx.shadowBlur = glowBlur;
  ctx.strokeStyle = strokeCol;
  ctx.fillStyle = coreCol;

  // Outer twin framing circles (matches ref-006 crisp glowing rim)
  ctx.lineWidth = 7.5;
  ctx.beginPath();
  ctx.arc(cx, cy, 232, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 4.2;
  ctx.beginPath();
  ctx.arc(cx, cy, 214, 0, Math.PI * 2);
  ctx.stroke();

  // Inner glyph ring boundary
  ctx.lineWidth = 5.0;
  ctx.beginPath();
  ctx.arc(cx, cy, 174, 0, Math.PI * 2);
  ctx.stroke();

  // Dense ancient Sheikah script band between r=178 and r=210 (32 geometric runes)
  ctx.lineWidth = 3.6;
  const glyphCount = 32;
  for (let i = 0; i < glyphCount; i++) {
    const a = (i / glyphCount) * Math.PI * 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(a);

    const variant = i % 4;
    ctx.beginPath();
    if (variant === 0) {
      // Hooked Sheikah pillar glyph
      ctx.moveTo(182, -7);
      ctx.lineTo(205, -7);
      ctx.lineTo(205, 5);
      ctx.lineTo(192, 5);
      ctx.moveTo(182, 3);
      ctx.lineTo(182, 8);
    } else if (variant === 1) {
      // Concentric eye-dot bracket
      ctx.moveTo(183, -6);
      ctx.lineTo(183, 6);
      ctx.lineTo(204, 6);
      ctx.moveTo(194, -6);
      ctx.lineTo(204, -6);
      ctx.lineTo(204, -1);
    } else if (variant === 2) {
      // Spiral key glyph
      ctx.moveTo(182, 0);
      ctx.lineTo(196, 0);
      ctx.lineTo(196, -7);
      ctx.lineTo(206, -7);
      ctx.lineTo(206, 7);
      ctx.lineTo(188, 7);
    } else {
      // Twin chevron rune
      ctx.moveTo(183, -7);
      ctx.lineTo(195, 0);
      ctx.lineTo(183, 7);
      ctx.moveTo(205, -6);
      ctx.lineTo(205, 6);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Four interlocking BotW Travel Gate spiral scroll lobes inside r=164
  ctx.lineWidth = 10.5;
  for (let k = 0; k < 4; k++) {
    const baseA = (k / 4) * Math.PI * 2 + Math.PI * 0.25;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(baseA);

    // Sweeping outer scroll arc
    ctx.beginPath();
    ctx.arc(0, 0, 148, -0.58, 0.58);
    ctx.stroke();

    // Inner coiled Sheikah swirl lobe
    ctx.beginPath();
    ctx.arc(92, -30, 32, -Math.PI * 0.65, Math.PI * 0.85);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(92, 30, 26, -Math.PI * 0.85, Math.PI * 0.65);
    ctx.stroke();

    // Connecting bridge from central ring to lobe
    ctx.lineWidth = 8.5;
    ctx.beginPath();
    ctx.moveTo(56, 0);
    ctx.quadraticCurveTo(96, -12, 134, 0);
    ctx.stroke();

    // Glowing terminal constellation dots
    ctx.beginPath();
    ctx.arc(124, -46, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(124, 46, 6.0, 0, Math.PI * 2);
    ctx.fill();

    ctx.lineWidth = 10.5;
    ctx.restore();
  }

  // Central ring & iconic Sheikah Eye core
  ctx.lineWidth = 7.5;
  ctx.beginPath();
  ctx.arc(cx, cy, 56, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 5.5;
  ctx.beginPath();
  ctx.ellipse(cx, cy, 36, 21, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, 13, 0, Math.PI * 2);
  ctx.fill();

  // Crisp bright inner core highlight lines (white-cyan core like ref-006)
  ctx.shadowBlur = glowBlur * 0.35;
  ctx.strokeStyle = coreCol;
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ctx.arc(cx, cy, 232, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 174, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 56, 0, Math.PI * 2);
  ctx.stroke();

  ctx.restore();
}

/**
 * Ancient Sheikah concentric rune texture for the central Shrine Dais (albedo).
 * Dark teal carved Sheikah stone (#2a4b59 family) paired with crisp glyph channels.
 */
export function getShrineRuneTexture(): THREE.CanvasTexture {
  if (cachedShrineRuneTex) return cachedShrineRuneTex;
  const size = 512;
  const [canvas, ctx] = createCanvas(size);
  const cx = size * 0.5;
  const cy = size * 0.5;

  // Dark teal Sheikah stone background (#223c48–#2a4b59) for strong cyan rune contrast
  ctx.fillStyle = '#24414e';
  ctx.fillRect(0, 0, size, size);

  // Subtle carved radial masonry slabs & weathering rings
  ctx.strokeStyle = 'rgba(10, 22, 29, 0.72)';
  ctx.lineWidth = 3;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 58, cy + Math.sin(a) * 58);
    ctx.lineTo(cx + Math.cos(a) * 250, cy + Math.sin(a) * 250);
    ctx.stroke();
  }

  for (const r of [64, 118, 168, 222, 246]) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(10, 22, 29, 0.75)';
    ctx.lineWidth = 5;
    ctx.stroke();
  }

  // Painted cyan rune inlay on stone surface (HDR emission handled cleanly by emissiveMap)
  drawSheikahTravelGateGlyphs(ctx, size, '#2ad4ff', '#8cf4ff', 8);

  cachedShrineRuneTex = new THREE.CanvasTexture(canvas);
  cachedShrineRuneTex.colorSpace = THREE.SRGBColorSpace;
  cachedShrineRuneTex.needsUpdate = true;
  return cachedShrineRuneTex;
}

/**
 * Selective HDR emissive mask for the central Sheikah Travel Gate (black stone = 0 bloom,
 * vivid electric cyan glyphs & mandala = selective HDR cyan bloom matching ref-006).
 */
export function getShrineRuneEmissiveTexture(): THREE.CanvasTexture {
  if (cachedShrineRuneEmissiveTex) return cachedShrineRuneEmissiveTex;
  const size = 512;
  const [canvas, ctx] = createCanvas(size);

  // Pure black background keeps surrounding dark teal stone strictly below bloom threshold
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, size, size);

  // Rich electric cyan channels (minimal red so bloom stays vivid #5be1ff, not silvery-white)
  drawSheikahTravelGateGlyphs(ctx, size, '#0ad4ff', '#7cf4ff', 10);

  cachedShrineRuneEmissiveTex = new THREE.CanvasTexture(canvas);
  cachedShrineRuneEmissiveTex.colorSpace = THREE.SRGBColorSpace;
  cachedShrineRuneEmissiveTex.needsUpdate = true;
  return cachedShrineRuneEmissiveTex;
}

/**
 * 3-step NearestFilter toon gradient for any standard MeshToonMaterial usage.
 */
export function getToonGradientMap(): THREE.DataTexture {
  if (cachedToonGradient) return cachedToonGradient;
  const data = new Uint8Array([92, 92, 92, 255, 182, 182, 182, 255, 255, 255, 255, 255]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  cachedToonGradient = tex;
  return tex;
}

// ============================================================================
// BotW Cel / Toon ShaderMaterial Factory
// ============================================================================

export interface BotWToonMaterialOptions {
  color?: THREE.ColorRepresentation;
  shadowTintStrength?: number;
  rimStrength?: number;
  rimPower?: number;
  map?: THREE.Texture | null;
  emissiveMap?: THREE.Texture | null;
  uvScale?: number;
  useVertexColors?: boolean;
  windSway?: number;
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  pulseSpeed?: number;
  side?: THREE.Side;
  flatShading?: boolean;
  playerCutaway?: boolean;
  cutawayRadius?: number;
  toneMapped?: boolean;
  /** Optional procedural surface detail style for Hyrule architecture & natural props. */
  surfaceStyle?: 'default' | 'weatheredStone' | 'sheikahStone' | 'bark';
  /** World-space upward moss/lichen intensity [0..1]. */
  mossAmount?: number;
  /** Use per-vertex `aGroundH` clearance attribute for ground-contact AO. */
  groundAoAttr?: boolean;
  /** Use local `position.y` for ground-contact AO on instanced grounded props (boulders/trunks). */
  groundAoLocal?: boolean;
}

const TOON_VERT = /* glsl */ `
  ${BOTW_SPRING_WIND_GLSL}

  uniform float uTime;
  uniform vec2 uWindDir;
  uniform float uWindSway;
  uniform float uUvScale;

  #ifdef USE_GROUND_AO_ATTR
    attribute float aGroundH;
  #endif

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec2 vUv;
  varying float vGroundH;
  #ifdef USE_VCOLOR
    varying vec3 vVColor;
  #endif

  void main() {
    vUv = uv * uUvScale;
    #ifdef USE_VCOLOR
      vVColor = color;
    #endif

    vec3 pos = position;
    vec4 worldPosition = modelMatrix * vec4(pos, 1.0);

    #ifdef USE_INSTANCING
      worldPosition = modelMatrix * instanceMatrix * vec4(pos, 1.0);
    #endif

    #ifdef USE_GROUND_AO_ATTR
      vGroundH = aGroundH;
    #elif defined(USE_GROUND_AO_LOCAL)
      vGroundH = max(0.0, pos.y);
    #else
      vGroundH = 10.0;
    #endif

    if (uWindSway > 0.001) {
      vec2 windSample = evalBotwSpringWind(worldPosition.xz, uWindDir, uTime, fract(worldPosition.x * 0.17 + worldPosition.z * 0.23));
      float heightFactor = clamp(pos.y * 0.25 + 0.5, 0.0, 1.4);
      float sway = (windSample.x * 1.15 - 0.15) * uWindSway * heightFactor;
      worldPosition.x += uWindDir.x * sway;
      worldPosition.z += uWindDir.y * sway;
      worldPosition.y -= abs(sway) * 0.18;
    }

    mat3 normalMat = mat3(modelMatrix);
    #ifdef USE_INSTANCING
      normalMat = mat3(modelMatrix) * mat3(instanceMatrix);
    #endif
    vWorldNormal = normalize(normalMat * normal);
    vWorldPos = worldPosition.xyz;

    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const TOON_FRAG = /* glsl */ `
  ${BOTW_NOISE_GLSL}
  ${BOTW_FLASH_LIGHTS_GLSL}

  uniform vec3 uBaseColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uShadowColor;
  uniform vec3 uRimColor;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uShadowTintStrength;
  uniform float uRimStrength;
  uniform float uRimPower;
  uniform vec3 uEmissive;
  uniform float uEmissiveIntensity;
  uniform float uPulseSpeed;
  uniform float uTime;
  uniform float uBloodMoon;
  uniform float uMossAmount;

  #ifdef USE_PLAYER_CUTAWAY
    uniform vec3 uPlayerPos;
    uniform float uCutawayRadius;

    float bayer4x4(vec2 fc) {
      vec2 p = mod(floor(fc), 4.0);
      vec2 b0 = mod(p, 2.0);
      vec2 b1 = floor(p * 0.5);
      float d0 = b0.x * 2.0 + mod(b0.x + b0.y, 2.0);
      float d1 = b1.x * 2.0 + mod(b1.x + b1.y, 2.0);
      return (d0 * 4.0 + d1 + 0.5) / 16.0;
    }
  #endif

  #ifdef USE_MAP_TEX
    uniform sampler2D uMap;
  #endif
  #ifdef USE_EMISSIVE_MAP
    uniform sampler2D uEmissiveMap;
  #endif

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec2 vUv;
  varying float vGroundH;
  #ifdef USE_VCOLOR
    varying vec3 vVColor;
  #endif

  #ifdef SURFACE_WEATHERED_STONE
    // Adapted from glsl-studies/wear/lib/13_lichen_growth.glsl (Voronoi areole mosaic)
    vec3 lichenMosaic(vec2 p) {
      vec2 cell = floor(p);
      float first = 8.0;
      float second = 8.0;
      float seed = 0.0;
      for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
          vec2 id = cell + vec2(float(x), float(y));
          vec2 v = id + 0.14 + 0.72 * botwHash22(id) - p;
          float d = dot(v, v);
          if (d < first) {
            second = first;
            first = d;
            seed = botwHash12(id + vec2(6.7, 2.3));
          } else {
            second = min(second, d);
          }
        }
      }
      return vec3(sqrt(second) - sqrt(first), sqrt(first), seed);
    }
  #endif

  #ifdef SURFACE_SHEIKAH_STONE
    // Adapted from glsl-studies/sculpt/lib/23_profile_engrave.glsl (V-groove chisel profile)
    // Evaluates carved orthogonal + 45-deg Sheikah circuitry groove depth & bevel lip.
    vec2 evalSheikahCircuitry(vec2 sp) {
      vec2 g = sp * 1.18;
      vec2 cid = floor(g);
      vec2 f = fract(g) - 0.5;
      float h = botwHash12(cid * 1.37 + vec2(3.1, 7.4));

      // Orthogonal frame + nested inner trace or 45-degree chamfered Sheikah circuit elbow
      float dBorder = abs(max(abs(f.x), abs(f.y)) - 0.44);
      float dInner = 1.0;
      if (h < 0.34) {
        dInner = min(abs(f.x), abs(f.y));
        dInner = max(dInner, max(abs(f.x), abs(f.y)) - 0.34);
      } else if (h < 0.68) {
        float diag = abs(f.x + f.y) * 0.7071;
        dInner = min(abs(max(abs(f.x), abs(f.y)) - 0.24), max(diag, abs(f.x - f.y) - 0.36));
      } else {
        // Concentric Sheikah circuit node & notch
        dInner = min(abs(length(f) - 0.22), max(abs(f.x), abs(f.y) - 0.36));
      }
      float radial = min(dBorder, dInner);

      // V-groove chisel cross-section: radial * cos(halfAngle) - depth * sin(halfAngle)
      float halfW = 0.048;
      float grooveDepth = clamp(1.0 - radial / halfW, 0.0, 1.0);
      float bevelLip = smoothstep(halfW * 2.1, halfW * 0.9, radial) * (1.0 - grooveDepth);
      return vec2(grooveDepth, bevelLip);
    }
  #endif

  void main() {
    #ifdef USE_PLAYER_CUTAWAY
      vec3 heroFocus = uPlayerPos + vec3(0.0, 1.15, 0.0);
      vec3 camToHero = heroFocus - cameraPosition;
      float heroDist = length(camToHero);
      if (heroDist > 5.5) {
        vec3 rayDir = camToHero / max(heroDist, 0.0001);
        vec3 camToFrag = vWorldPos - cameraPosition;
        float along = dot(camToFrag, rayDir);
        if (along > 0.5 && along < heroDist + 0.6) {
          float perpDist = length(camToFrag - rayDir * along);
          float radialCut = 1.0 - smoothstep(uCutawayRadius * 0.45, uCutawayRadius, perpDist);
          float depthFade = smoothstep(heroDist + 0.55, heroDist - 1.1, along);
          float cutAlpha = radialCut * depthFade;
          if (cutAlpha > 0.02 && cutAlpha > bayer4x4(gl_FragCoord.xy) * 0.94) {
            discard;
          }
        }
      }
    #endif

    vec3 N = normalize(vWorldNormal + vec3(0.0, 0.00001, 0.0));
    vec3 L = normalize(uSunDir + vec3(0.0, 0.00001, 0.0));
    vec3 toCam = cameraPosition - vWorldPos;
    float dist = length(toCam);
    vec3 V = toCam / max(dist, 0.0001);
    float detailFade = 1.0 - smoothstep(22.0, 62.0, dist);

    vec3 albedo = uBaseColor;
    #ifdef USE_VCOLOR
      albedo *= vVColor;
    #endif
    #ifdef USE_MAP_TEX
      vec3 texCol = texture2D(uMap, vUv).rgb;
      albedo *= mix(vec3(1.0), texCol * 1.10, 0.68);
    #endif

    float surfaceAo = 1.0;

    #ifdef SURFACE_WEATHERED_STONE
      // 1. World-Y limestone strata & vertical masonry joints (adapted from sculpt/lib/09_strata.glsl)
      float warpY = (botwVNoise(vWorldPos.xz * 0.28) - 0.5) * 0.42;
      float yBed = vWorldPos.y + warpY;
      float strataBand = botwFbm3(vec2(yBed * 1.35, (vWorldPos.x - vWorldPos.z) * 0.22));
      float bedSeam = smoothstep(0.09, 0.0, abs(fract(yBed * 0.92) - 0.5));
      float vertJoint = smoothstep(0.055, 0.0, abs(fract((vWorldPos.x * 0.48 + vWorldPos.z * 0.37) + floor(yBed * 0.92) * 0.41) - 0.5));
      float crack = max(bedSeam * 0.72, vertJoint * 0.55) * (1.0 - smoothstep(0.65, 0.92, N.y)) * detailFade;

      vec3 warmBed = mix(albedo * 0.84, albedo * 1.12, smoothstep(0.25, 0.78, strataBand));
      albedo = mix(albedo, warmBed, 0.65);
      albedo *= (1.0 - crack * 0.34);

      // 2. Chipped bevel edge wear along ridges and exposed corners
      float ridgeHint = clamp(abs(N.x) * abs(N.z) * 2.2 + smoothstep(0.45, 0.95, N.y) * 0.32, 0.0, 1.0);
      float chipNoise = botwVNoise(vWorldPos.xz * 2.4 + vec2(vWorldPos.y * 2.1, 0.0));
      float edgeWear = ridgeHint * smoothstep(0.46, 0.78, chipNoise) * detailFade;
      albedo = mix(albedo, min(albedo * 1.24 + vec3(0.05, 0.045, 0.032), vec3(0.86)), edgeWear * 0.45);

      // 3. World-space top moss & Voronoi areole lichen colonies with dark prothallus rim
      if (uMossAmount > 0.01) {
        float upMask = smoothstep(0.42, 0.86, N.y);
        float mossNoise = botwFbm3(vWorldPos.xz * 0.52 + vec2(1.9, -3.4));
        float topMoss = upMask * smoothstep(0.32, 0.70, mossNoise) * uMossAmount;
        vec3 mossCol = mix(vec3(0.115, 0.165, 0.045), vec3(0.245, 0.305, 0.072), mossNoise);
        albedo = mix(albedo, mossCol, topMoss * 0.78);

        // Subtle Voronoi lichen colonies on near/mid stone faces (wear/lib/13_lichen_growth.glsl)
        if (detailFade > 0.02) {
          vec2 lp = (abs(N.y) > 0.55) ? vWorldPos.xz : vec2(vWorldPos.x + vWorldPos.z, vWorldPos.y);
          float colonyField = botwFbm3(lp * 0.65 + vec2(7.3, -4.1)) - 0.54;
          float colonyMask = smoothstep(-0.08, 0.14, colonyField) * smoothstep(0.10, 0.72, N.y + 0.25) * uMossAmount * detailFade;
          if (colonyMask > 0.01) {
            vec3 cell = lichenMosaic(lp * 3.8 + vec2(mossNoise * 0.7, -mossNoise * 0.5));
            float gap = cell.x - (0.06 + 0.09 * cell.z);
            float thallus = smoothstep(-0.02, 0.05, gap);
            float prothallus = smoothstep(-0.11, -0.02, colonyField) * (1.0 - smoothstep(0.02, 0.12, colonyField));
            vec3 basalDark = vec3(0.075, 0.082, 0.068);
            vec3 areolePlate = mix(vec3(0.28, 0.33, 0.12), vec3(0.46, 0.48, 0.18), cell.z);
            albedo = mix(albedo, basalDark, clamp(prothallus * 1.4 + colonyMask * (1.0 - thallus) * 0.6, 0.0, 0.68));
            albedo = mix(albedo, areolePlate, colonyMask * thallus * 0.62);
          }
        }
      }

      // 4. Ground-contact AO darkening & earthy moss skirt near y = terrainHeight
      float gAo = mix(0.56, 1.0, smoothstep(0.0, 0.95, vGroundH));
      surfaceAo *= gAo;
      float baseDamp = (1.0 - smoothstep(0.0, 0.45, vGroundH)) * uMossAmount;
      albedo = mix(albedo, vec3(0.11, 0.14, 0.055), baseDamp * 0.42);
    #endif

    #ifdef SURFACE_SHEIKAH_STONE
      // Deep carved dark-teal Sheikah basalt stone with V-groove circuitry (ref-004/05)
      vec2 sp = (abs(N.y) > 0.65) ? vWorldPos.xz : vec2(vWorldPos.x * 0.78 + vWorldPos.z * 0.62, vWorldPos.y);
      float basaltGrain = botwFbm3(sp * 3.4 + vec2(2.3, -5.1));
      albedo *= mix(0.84, 1.12, basaltGrain);

      if (detailFade > 0.02) {
        vec2 engrave = evalSheikahCircuitry(sp);
        float groove = engrave.x * detailFade;
        float bevel = engrave.y * detailFade;
        // Carved V-groove interior darkens crisply; sunward chisel lip catches light
        albedo *= (1.0 - groove * 0.62);
        albedo += vec3(0.042, 0.078, 0.092) * bevel * (0.45 + 0.55 * max(dot(N, L), 0.0));
        // Subtle mineral turquoise inlay deep inside engraved channels
        float traceMask = smoothstep(0.62, 0.95, groove) * smoothstep(0.42, 0.72, basaltGrain) * (1.0 - uBloodMoon * 0.7);
        albedo += vec3(0.015, 0.11, 0.15) * traceMask;
      }

      // Light moss/dust settling on upward ledges of ancient Sheikah monoliths
      if (uMossAmount > 0.01) {
        float topLedge = smoothstep(0.62, 0.90, N.y) * smoothstep(0.40, 0.74, botwFbm3(vWorldPos.xz * 0.75)) * uMossAmount;
        albedo = mix(albedo, vec3(0.13, 0.19, 0.075), topLedge * 0.55);
      }

      // Ground-contact AO so monoliths and pedestals sit solidly in the earth
      surfaceAo *= mix(0.58, 1.0, smoothstep(0.0, 0.85, vGroundH));
    #endif

    #ifdef SURFACE_BARK
      // Ground-contact root AO & mossy base collar for BotW tree trunks
      float trunkNoise = botwFbm3(vec2((vWorldPos.x + vWorldPos.z) * 1.8, vWorldPos.y * 0.65));
      albedo *= mix(0.86, 1.12, trunkNoise);
      surfaceAo *= mix(0.64, 1.0, smoothstep(0.0, 0.95, vGroundH));
      float rootMoss = (1.0 - smoothstep(0.0, 0.68, vGroundH)) * smoothstep(0.32, 0.72, trunkNoise);
      albedo = mix(albedo, vec3(0.12, 0.17, 0.052), rootMoss * 0.45);
    #endif

    // Crisp BotW 3-band stepped cel lighting with cool sky / deep plum shadows (never pure black)
    float NdotL = dot(N, L);
    float mainBand = smoothstep(0.02, 0.13, NdotL);
    float bounceBand = smoothstep(-0.55, -0.16, NdotL) * 0.24;

    vec3 shadowLift = mix(vec3(0.14, 0.18, 0.26), vec3(0.055, 0.012, 0.036), uBloodMoon);
    vec3 shadowTint = mix(vec3(0.50, 0.58, 0.72), max(uShadowColor * 1.28, shadowLift), uShadowTintStrength);
    vec3 shadowCol = albedo * shadowTint + shadowLift * (0.09 * uBloodMoon);
    vec3 litCol = albedo * mix(vec3(1.0), uSunColor, 0.52) * 1.04;

    vec3 col = mix(shadowCol, litCol, clamp(mainBand + bounceBand * (1.0 - mainBand), 0.0, 1.0));
    col *= surfaceAo;

    // Gentle upward sky-hemisphere lift for painterly vibrancy (plum-crimson tint in Blood Moon)
    float skyUp = N.y * 0.5 + 0.5;
    vec3 hemiLift = mix(vec3(0.05, 0.088, 0.11), vec3(0.055, 0.010, 0.032), uBloodMoon);
    col += albedo * hemiLift * skyUp * surfaceAo;

    // Sun-aligned Fresnel rim light (warm sunlit edge in day, scarlet rim in Blood Moon)
    float fresnel = pow(max(1.0 - max(dot(N, V), 0.0), 0.0), max(uRimPower, 0.5));
    float sunAlign = smoothstep(-0.22, 0.65, NdotL) * 0.72 + 0.28;
    float rimMult = mix(1.0, 1.25, uBloodMoon);
    col += uRimColor * fresnel * sunAlign * uRimStrength * rimMult * surfaceAo;

    // Blood Moon cool wine-plum shift on non-emissive world props (ref-013/15, no rusty brown)
    if (uBloodMoon > 0.001) {
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      vec3 bmProp = mix(vec3(lum) * vec3(0.52, 0.11, 0.24), col * vec3(0.68, 0.24, 0.40), 0.32);
      col = mix(col, bmProp, uBloodMoon * 0.74);
    }

    // Clamp base surface strictly below bloom threshold (1.08), then add combat flash glow
    col = clamp(col, vec3(0.0), vec3(0.92));
    vec3 flashGlow = evalBotwFlashLights(vWorldPos, N);
    col = min(col + albedo * flashGlow + flashGlow * 0.16, vec3(0.98));

    // Sky-coupled aerial perspective distance haze
    float sunHaze = pow(max(dot(-V, L), 0.0), 3.0) * (1.0 - uBloodMoon);
    vec3 fogTint = mix(uFogColor, mix(uFogColor, uSunColor, 0.35), sunHaze * 0.42);
    float fogFactor = smoothstep(uFogNear, uFogFar, dist);
    col = mix(col, min(fogTint, vec3(0.90)), fogFactor * 0.92);

    // Selective HDR emissive (Sheikah cyan runes, shrine crystal cores, orange lamps)
    if (uEmissiveIntensity > 0.001) {
      float pulse = uPulseSpeed > 0.001 ? (0.82 + 0.18 * sin(uTime * uPulseSpeed + vWorldPos.x * 0.35 + vWorldPos.z * 0.35)) : 1.0;
      vec3 emMask = vec3(1.0);
      #ifdef USE_EMISSIVE_MAP
        emMask = texture2D(uEmissiveMap, vUv).rgb;
      #endif
      float emFog = 1.0 - fogFactor * 0.55;
      col += max(uEmissive, vec3(0.0)) * uEmissiveIntensity * pulse * emMask * emFog;
    }

    // NaN/Inf-safe HDR output clamp
    col = clamp(col, vec3(0.0), vec3(8.0));
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createBotWToonMaterial(
  lighting: BotWLightingUniforms,
  options: BotWToonMaterialOptions = {},
): THREE.ShaderMaterial {
  const defines: Record<string, string> = {};
  if (options.useVertexColors) defines.USE_VCOLOR = '1';
  if (options.map) defines.USE_MAP_TEX = '1';
  if (options.emissiveMap) defines.USE_EMISSIVE_MAP = '1';
  if (options.playerCutaway) defines.USE_PLAYER_CUTAWAY = '1';
  if (options.groundAoAttr) defines.USE_GROUND_AO_ATTR = '1';
  if (options.groundAoLocal) defines.USE_GROUND_AO_LOCAL = '1';
  if (options.surfaceStyle === 'weatheredStone') defines.SURFACE_WEATHERED_STONE = '1';
  if (options.surfaceStyle === 'sheikahStone') defines.SURFACE_SHEIKAH_STONE = '1';
  if (options.surfaceStyle === 'bark') defines.SURFACE_BARK = '1';

  const emissiveVal =
    options.emissive instanceof THREE.Color
      ? options.emissive.clone()
      : new THREE.Color(options.emissive ?? '#000000');

  const mat = new THREE.ShaderMaterial({
    defines,
    vertexShader: TOON_VERT,
    fragmentShader: TOON_FRAG,
    side: options.side ?? THREE.FrontSide,
    vertexColors: Boolean(options.useVertexColors),
    toneMapped: options.toneMapped ?? true,
    uniforms: {
      uBaseColor: { value: new THREE.Color(options.color ?? '#ffffff') },
      uSunDir: lighting.uSunDir,
      uSunColor: lighting.uSunColor,
      uShadowColor: lighting.uShadowColor,
      uRimColor: lighting.uRimColor,
      uFogColor: lighting.uFogColor,
      uFogNear: lighting.uFogNear,
      uFogFar: lighting.uFogFar,
      uTime: lighting.uTime,
      uWindDir: lighting.uWindDir,
      uBloodMoon: lighting.uBloodMoon,
      uPlayerPos: lighting.uPlayerPos,
      uFlashLightPos: lighting.uFlashLightPos,
      uFlashLightCol: lighting.uFlashLightCol,
      uCutawayRadius: { value: options.cutawayRadius ?? 3.1 },
      uShadowTintStrength: { value: options.shadowTintStrength ?? 0.72 },
      uRimStrength: { value: options.rimStrength ?? 0.34 },
      uRimPower: { value: options.rimPower ?? 3.1 },
      uWindSway: { value: options.windSway ?? 0 },
      uUvScale: { value: options.uvScale ?? 1.0 },
      uEmissive: { value: emissiveVal },
      uEmissiveIntensity: { value: options.emissiveIntensity ?? 0 },
      uPulseSpeed: { value: options.pulseSpeed ?? 0 },
      uMossAmount: { value: options.mossAmount ?? 0 },
      uMap: { value: options.map ?? null },
      uEmissiveMap: { value: options.emissiveMap ?? null },
    },
  });

  return mat;
}

// ============================================================================
// Specialized BotW Rolling Terrain ShaderMaterial
// ============================================================================

const TERRAIN_VERT = /* glsl */ `
  attribute vec3 aTerrainMask; // x = rawDirtPathMask, y = plazaMask, z = meadowTone

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec3 vVColor;
  varying vec2 vWorldUv;
  varying vec3 vTerrainMask;

  void main() {
    vVColor = color;
    vTerrainMask = aTerrainMask;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vWorldUv = wp.xz * 0.095;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const TERRAIN_FRAG = /* glsl */ `
  ${BOTW_NOISE_GLSL}
  ${BOTW_CLOUD_SHADOW_GLSL}
  ${BOTW_SPRING_WIND_GLSL}
  ${BOTW_FLASH_LIGHTS_GLSL}

  uniform sampler2D uGrassTex;
  uniform sampler2D uDirtTex;
  uniform sampler2D uStoneTex;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uShadowColor;
  uniform vec3 uRimColor;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uTime;
  uniform vec2 uWindDir;
  uniform float uBloodMoon;

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec3 vVColor;
  varying vec2 vWorldUv;
  varying vec3 vTerrainMask;

  // Lightweight 2x2 Voronoi gravel clasts adapted from terrain/lib/03_bedded_canyon.glsl (L134-139)
  float sampleGravelClasts(vec2 q, float fade) {
    if (fade <= 0.01) return 0.0;
    vec2 g = floor(q);
    vec2 f = fract(q);
    float dMin = 4.0;
    float cId = 0.0;
    for (int y = 0; y <= 1; y++) {
      for (int x = 0; x <= 1; x++) {
        vec2 o = vec2(float(x), float(y));
        vec2 r = o + 0.16 + 0.68 * botwHash22(g + o) - f;
        float d = dot(r, r);
        if (d < dMin) {
          dMin = d;
          cId = botwHash12(g + o + vec2(4.7, 9.2));
        }
      }
    }
    float pebble = 1.0 - smoothstep(0.05, 0.22, sqrt(dMin));
    return (pebble * (0.45 + 0.55 * cId) - 0.14) * fade;
  }

  void main() {
    vec3 geomN = normalize(vWorldNormal + vec3(0.0, 0.00001, 0.0));
    vec3 L = normalize(uSunDir + vec3(0.0, 0.00001, 0.0));
    vec3 toCam = cameraPosition - vWorldPos;
    float dist = length(toCam);
    vec3 V = toCam / max(dist, 0.0001);

    float slope = 1.0 - clamp(geomN.y, 0.0, 1.0);
    float cliffMask = smoothstep(0.15, 0.40, slope);
    float microFade = 1.0 - smoothstep(10.0, 26.0, dist);
    float clastFade = 1.0 - smoothstep(10.0, 32.0, dist);

    // 1. Domain-warped painterly BotW yellow-green meadow (mid-low saturation, ref-002)
    vec2 wp = vWorldPos.xz;
    vec2 domainWarp = vec2(
      botwVNoise(wp * 0.055 + vec2(2.3, -4.1)),
      botwVNoise(wp * 0.055 + vec2(-5.7, 3.2))
    ) - 0.5;
    float paintMacro = botwFbm3(wp * 0.068 + domainWarp * 1.15);
    vec2 strokeP = mat2(0.86, -0.51, 0.51, 0.86) * wp * vec2(0.18, 0.54) + domainWarp * 0.65;
    float paintStroke = botwVNoise(strokeP) * 0.66 + botwVNoise(strokeP * 2.05 + vec2(9.3, 4.7)) * 0.34;

    vec3 brushNear = texture2D(uGrassTex, vWorldUv * 1.45 + domainWarp * 0.16).rgb;
    vec3 brushFar = texture2D(uGrassTex, mat2(0.8, -0.6, 0.6, 0.8) * vWorldUv * 0.36 + vec2(0.37, 0.19)).rgb;

    // Rich painterly yellow-green meadow blending seamlessly with GrassSystem roots
    float meadowMix = clamp(vTerrainMask.z * 0.55 + paintMacro * 0.45, 0.0, 1.0);
    vec3 deepMeadow = vec3(0.102, 0.146, 0.034);
    vec3 midMeadow = vec3(0.205, 0.258, 0.054);
    vec3 sunlitMeadow = vec3(0.308, 0.348, 0.074);
    vec3 painterlyGrass = mix(deepMeadow, midMeadow, smoothstep(0.0, 0.52, meadowMix));
    painterlyGrass = mix(painterlyGrass, sunlitMeadow, smoothstep(0.46, 1.0, meadowMix));
    // Blend with vertex macro highland sage outside playable ring
    vec3 meadowBase = mix(painterlyGrass, vVColor, 0.34);
    meadowBase *= mix(0.88, 1.12, paintStroke);
    meadowBase *= mix(vec3(1.0), brushNear * brushFar * 1.14, 0.46);

    // 2. Warm ochre Hyrule dirt paths + Voronoi gravel clasts + watercolor drying-edge pigment bead
    // Guarded to path/cliff pixels so 85%+ pure meadow skips path FBM, dirt texture & Voronoi clasts!
    float rawPath = vTerrainMask.x;
    float pathNoise = 0.0;
    float fineEdge = 0.0;
    float trailMask = 0.0;
    vec3 baseCol = meadowBase;

    if (rawPath > 0.015 || cliffMask > 0.005) {
      pathNoise = botwFbm3(wp * 0.40 + vec2(3.7, -2.1)) - 0.5;
    }
    if (rawPath > 0.015 || vTerrainMask.y > 0.02) {
      fineEdge = botwVNoise(wp * 1.75) - 0.5;
    }
    if (rawPath > 0.015) {
      float erodedPath = rawPath + pathNoise * 0.32 + fineEdge * 0.11;
      trailMask = smoothstep(0.30, 0.56, erodedPath) * smoothstep(0.04, 0.18, rawPath);

      vec3 dirtDet = texture2D(uDirtTex, wp * 0.22 + domainWarp * 0.12).rgb;
      vec3 ochreCore = mix(vec3(0.32, 0.205, 0.085), vec3(0.47, 0.315, 0.135), paintMacro);
      vec3 dirtBase = mix(ochreCore, vVColor * 1.04, 0.28) * mix(vec3(1.0), dirtDet * 1.10, 0.65);
      float clast = sampleGravelClasts(wp * 1.55, clastFade * trailMask);
      dirtBase += vec3(0.095, 0.088, 0.072) * max(clast, 0.0) - vec3(0.055, 0.042, 0.028) * max(-clast, 0.0);

      baseCol = mix(meadowBase, dirtBase, trailMask);

      // Capillary watercolor pigment darkening along the grass-to-dirt transition (print/lib/07)
      float edgeDist = erodedPath - 0.43;
      float pigmentBead = exp(-abs(edgeDist) / 0.088) * (0.72 + 0.54 * (pathNoise + 0.5)) * smoothstep(0.05, 0.22, rawPath);
      baseCol *= exp(-pigmentBead * vec3(0.26, 0.19, 0.10) * (1.0 - cliffMask));
    }

    // Central weathered dark-teal Sheikah plaza skirt
    float plazaMask = smoothstep(0.18, 0.72, vTerrainMask.y + fineEdge * 0.14);
    if (plazaMask > 0.005) {
      vec3 stoneDet = texture2D(uStoneTex, wp * 0.24).rgb;
      vec3 plazaCol = vec3(0.095, 0.155, 0.182) * mix(vec3(0.88), stoneDet * 1.12, 0.62);
      baseCol = mix(baseCol, plazaCol, plazaMask * 0.92);
    }

    // 3. World-Y bedded limestone cliffs (adapted from terrain/lib/03_bedded_canyon.glsl L76-139)
    float bedBump = 0.0;
    if (cliffMask > 0.005) {
      float bedShift = 0.52 * sin(wp.x * 0.065) + 0.38 * cos(wp.y * 0.058);
      float yBed = vWorldPos.y - bedShift;
      float bedWave = botwFbm3(vec2(yBed * 0.44, (wp.x + wp.y) * 0.045))
                    + 0.16 * sin(yBed * 1.48) + 0.08 * sin(yBed * 3.6);
      vec3 darkLimestone = vec3(0.22, 0.215, 0.195);
      vec3 warmSandstone = vec3(0.41, 0.365, 0.285);
      vec3 paleCaprock = vec3(0.55, 0.505, 0.405);
      vec3 cliffCol = mix(darkLimestone, warmSandstone, smoothstep(0.16, 0.62, bedWave));
      cliffCol = mix(cliffCol, paleCaprock, smoothstep(0.58, 0.94, bedWave));

      // Horizontal bedding ledges, bevel highlights & fracture spall crevices
      float strataPhase = fract(yBed * 0.42 + 0.09 * pathNoise);
      float ledgeCrevice = exp(-abs(strataPhase - 0.48) * 28.0);
      float ledgeBevel = smoothstep(0.48, 0.62, strataPhase) * (1.0 - smoothstep(0.68, 0.85, strataPhase));
      cliffCol *= (1.0 - ledgeCrevice * 0.28);
      cliffCol += vec3(0.058, 0.054, 0.042) * ledgeBevel * (0.45 + 0.55 * max(geomN.y, 0.0));

      // Vertical dark mineral seepage / rain varnish streaks down steep faces
      float steep = smoothstep(0.18, 0.50, slope);
      float seep = smoothstep(0.44, 0.76, botwVNoise(vec2(wp.x * 0.30 - wp.y * 0.24, yBed * 0.07)));
      float varnish = smoothstep(0.36, 0.70, botwFbm3(vec2((wp.x + wp.y) * 0.18, yBed * 0.04)));
      cliffCol = mix(cliffCol, vec3(0.095, 0.092, 0.090), steep * (0.14 + 0.36 * seep) * varnish);

      baseCol = mix(baseCol, cliffCol, cliffMask * 0.88);
      bedBump = (ledgeBevel - ledgeCrevice) * cliffMask;
    }

    // 4. Distance-faded procedural micro-normals on exposed dirt trails & limestone cliffs
    vec3 N = geomN;
    if (microFade > 0.01 && (trailMask > 0.06 || cliffMask > 0.06)) {
      vec2 bp = wp * 0.88;
      float h0 = botwVNoise(bp);
      float hx = botwVNoise(bp + vec2(0.18, 0.0)) - h0;
      float hz = botwVNoise(bp + vec2(0.0, 0.18)) - h0;
      float bumpAmt = mix(0.14, 0.28, max(trailMask, cliffMask)) * microFade;
      N = normalize(geomN + vec3(-hx, bedBump * 0.22 * microFade, -hz) * bumpAmt);
    }

    // 5. Smooth drifting cumulus cloud shadows (identical to GrassSystem!) + spring-wind shimmer
    float cloudSun = sampleBotwCloudSun(wp, uWindDir, uTime);
    vec2 windSample = evalBotwSpringWind(wp, uWindDir, uTime, 0.5);
    float windCrest = windSample.y * (1.0 - trailMask * 0.85) * (1.0 - cliffMask) * (1.0 - plazaMask);

    // Restrained BotW cel terrain shading so actors stay higher-contrast than the floor
    float NdotL = dot(N, L);
    float litStep = smoothstep(-0.04, 0.24, NdotL);
    vec3 shadowFloor = mix(vec3(0.14, 0.19, 0.28), vec3(0.028, 0.014, 0.026), uBloodMoon);
    vec3 shadowTone = baseCol * mix(vec3(0.50, 0.59, 0.72), max(uShadowColor * 1.24, shadowFloor), 0.65) + shadowFloor * (0.04 * uBloodMoon);

    float sunLightMod = mix(0.82, 1.07, cloudSun) + windCrest * 0.065;
    vec3 litTone = baseCol * mix(vec3(1.0), uSunColor, 0.44) * sunLightMod;
    // Cool sky tint inside drifting cloud shadow pockets
    litTone = mix(shadowTone * 1.12, litTone, mix(0.48, 1.0, cloudSun));

    vec3 col = mix(shadowTone, litTone, litStep);

    // Subtle warm hill-crest Fresnel highlight
    float rim = pow(max(1.0 - max(dot(N, V), 0.0), 0.0), 3.6) * smoothstep(0.15, 0.8, NdotL);
    col += uRimColor * rim * 0.065 * cloudSun * (1.0 - uBloodMoon * 0.65);

    // 6. Rich Blood Moon terrain: dark charcoal-plum shadows -> deep crimson-earth (NOT flat purple-magenta)
    if (uBloodMoon > 0.001) {
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      vec3 charcoalPlum = vec3(0.024, 0.013, 0.024) + vec3(lum) * vec3(0.22, 0.075, 0.13);
      vec3 crimsonEarth = vec3(0.048, 0.014, 0.020) + vec3(lum) * vec3(0.48, 0.105, 0.125);
      vec3 bmMeadow = mix(charcoalPlum, crimsonEarth, cloudSun * 0.76 + windCrest * 0.24);
      // Keep dirt roads & limestone cliffs distinct as dark burnt-umber & obsidian slate
      vec3 bmDirt = vec3(0.044, 0.020, 0.022) + vec3(lum) * vec3(0.38, 0.145, 0.11);
      vec3 bmCliff = vec3(0.022, 0.016, 0.025) + vec3(lum) * vec3(0.28, 0.11, 0.14);
      vec3 bmTerrain = mix(bmMeadow, bmDirt, trailMask * 0.85);
      bmTerrain = mix(bmTerrain, bmCliff, cliffMask * 0.85);
      col = mix(col, bmTerrain, uBloodMoon * 0.93);
    }

    // Strictly sub-bloom linear base clamp, then vibrant dynamic combat flash lights
    col = clamp(col, vec3(0.0), vec3(0.92));
    vec3 flashGlow = evalBotwFlashLights(vWorldPos, N);
    col = min(col + baseCol * flashGlow * 1.15 + flashGlow * 0.22, vec3(0.98));

    // Sky-coupled aerial perspective haze into horizon
    float sunHaze = pow(max(dot(-V, L), 0.0), 3.0) * (1.0 - uBloodMoon);
    vec3 fogTint = mix(uFogColor, mix(uFogColor, uSunColor, 0.35), sunHaze * 0.42);
    float fogFactor = smoothstep(uFogNear, uFogFar, dist);
    col = mix(col, min(fogTint, vec3(0.90)), fogFactor * 0.94);

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createBotWTerrainMaterial(lighting: BotWLightingUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: TERRAIN_VERT,
    fragmentShader: TERRAIN_FRAG,
    vertexColors: true,
    uniforms: {
      uGrassTex: { value: getGrassBrushTexture() },
      uDirtTex: { value: getDirtTrailTexture() },
      uStoneTex: { value: getStoneBlockTexture() },
      uSunDir: lighting.uSunDir,
      uSunColor: lighting.uSunColor,
      uShadowColor: lighting.uShadowColor,
      uRimColor: lighting.uRimColor,
      uFogColor: lighting.uFogColor,
      uFogNear: lighting.uFogNear,
      uFogFar: lighting.uFogFar,
      uTime: lighting.uTime,
      uWindDir: lighting.uWindDir,
      uBloodMoon: lighting.uBloodMoon,
      uFlashLightPos: lighting.uFlashLightPos,
      uFlashLightCol: lighting.uFlashLightCol,
    },
  });
}

// ============================================================================
// Alpha-Cutout Painted BotW/Ghibli Tree Canopy Leaf-Card Material
// ============================================================================

const FOLIAGE_VERT = /* glsl */ `
  ${BOTW_SPRING_WIND_GLSL}

  uniform float uTime;
  uniform vec2 uWindDir;
  uniform float uWindSway;

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec2 vUv;
  varying vec3 vVColor;
  varying float vCrownHeight;
  varying float vWindCrest;

  void main() {
    vUv = uv;
    vVColor = color;
    // Tree canopies span local y ~ 3.4..7.2
    vCrownHeight = clamp((position.y - 3.5) / 3.5, 0.0, 1.0);

    vec3 pos = position;
    vec3 instOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
    vec4 worldPosition = modelMatrix * instanceMatrix * vec4(pos, 1.0);

    // Damped-spring wind recoil + outer-bough leaf flutter (common/wind.glsl)
    float jitter = fract(dot(instOrigin.xz, vec2(0.137, 0.293)));
    vec2 windSample = evalBotwSpringWind(instOrigin.xz, uWindDir, uTime, jitter);
    vWindCrest = windSample.y;

    float heightFactor = clamp(0.35 + vCrownHeight * 0.95, 0.0, 1.35);
    float bendAmt = (windSample.x * 1.15 - 0.14) * uWindSway * heightFactor;
    float flutter = sin(uTime * 4.8 + pos.x * 2.7 + pos.z * 3.1 + jitter * 6.283) * (0.032 + 0.055 * windSample.y);

    vec2 dispXZ = uWindDir * bendAmt + vec2(flutter, flutter * 0.72);
    worldPosition.x += dispXZ.x;
    worldPosition.z += dispXZ.y;
    worldPosition.y -= length(dispXZ) * 0.16;

    // Analytical Jacobian normal tilt along wind shear
    mat3 normalMat = mat3(modelMatrix) * mat3(instanceMatrix);
    vec3 wn = normalize(normalMat * normal);
    vec2 shear = uWindDir * (bendAmt * 0.35);
    wn.y -= dot(wn.xz, shear);
    vWorldNormal = normalize(wn);
    vWorldPos = worldPosition.xyz;

    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const FOLIAGE_FRAG = /* glsl */ `
  ${BOTW_NOISE_GLSL}
  ${BOTW_CLOUD_SHADOW_GLSL}
  ${BOTW_FLASH_LIGHTS_GLSL}

  uniform sampler2D uLeafTex;
  uniform vec3 uBaseColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uShadowColor;
  uniform vec3 uRimColor;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uTime;
  uniform vec2 uWindDir;
  uniform float uBloodMoon;
  uniform vec3 uPlayerPos;
  uniform float uCutawayRadius;

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec2 vUv;
  varying vec3 vVColor;
  varying float vCrownHeight;
  varying float vWindCrest;

  float fBayer4x4(vec2 fc) {
    vec2 p = mod(floor(fc), 4.0);
    vec2 b0 = mod(p, 2.0);
    vec2 b1 = floor(p * 0.5);
    float d0 = b0.x * 2.0 + mod(b0.x + b0.y, 2.0);
    float d1 = b1.x * 2.0 + mod(b1.x + b1.y, 2.0);
    return (d0 * 4.0 + d1 + 0.5) / 16.0;
  }

  void main() {
    vec4 leafSample = texture2D(uLeafTex, vUv);
    if (leafSample.a < 0.42) discard;

    // Player cutaway dithering so foreground trees never hide Kael
    vec3 heroFocus = uPlayerPos + vec3(0.0, 1.15, 0.0);
    vec3 camToHero = heroFocus - cameraPosition;
    float heroDist = length(camToHero);
    if (heroDist > 5.5) {
      vec3 rayDir = camToHero / max(heroDist, 0.0001);
      vec3 camToFrag = vWorldPos - cameraPosition;
      float along = dot(camToFrag, rayDir);
      if (along > 0.5 && along < heroDist + 0.6) {
        float perpDist = length(camToFrag - rayDir * along);
        float radialCut = 1.0 - smoothstep(uCutawayRadius * 0.45, uCutawayRadius, perpDist);
        float depthFade = smoothstep(heroDist + 0.55, heroDist - 1.1, along);
        float cutAlpha = radialCut * depthFade;
        if (cutAlpha > 0.02 && cutAlpha > fBayer4x4(gl_FragCoord.xy) * 0.94) {
          discard;
        }
      }
    }

    vec3 N = normalize(vWorldNormal + vec3(0.0, 0.00001, 0.0));
    vec3 L = normalize(uSunDir + vec3(0.0, 0.00001, 0.0));
    vec3 toCam = cameraPosition - vWorldPos;
    float dist = length(toCam);
    vec3 V = toCam / max(dist, 0.0001);

    // Painterly world-space leaf cluster dapple blends inner core & outer cards seamlessly
    float dapple = botwFbm3(vWorldPos.xz * 0.72 + vec2(vWorldPos.y * 0.55, -vWorldPos.y * 0.35));
    vec3 leafTone = mix(vec3(0.84), leafSample.rgb * 1.14, 0.78) * mix(0.88, 1.12, dapple);

    // Sunlit warm golden-green upper crown -> cool blue-green forest shadow underside
    vec3 coolUnderside = vec3(0.11, 0.25, 0.21);
    vec3 warmCrown = vec3(0.54, 0.60, 0.19);
    float crownBias = clamp(vCrownHeight * 0.68 + (N.y * 0.5 + 0.5) * 0.32, 0.0, 1.0);
    vec3 painterTint = mix(coolUnderside, warmCrown, smoothstep(0.12, 0.88, crownBias));
    vec3 albedo = uBaseColor * mix(vVColor, painterTint, 0.36) * leafTone;

    // Shared drifting cumulus cloud shadows
    float cloudSun = sampleBotwCloudSun(vWorldPos.xz, uWindDir, uTime);

    // 3-band BotW cel canopy lighting with cool blue-green underside bounce
    float NdotL = dot(N, L);
    float mainBand = smoothstep(-0.04, 0.18, NdotL) * mix(0.55, 1.0, cloudSun);
    float bounceBand = smoothstep(-0.55, -0.12, NdotL) * 0.26;

    vec3 shadowLift = mix(vec3(0.10, 0.19, 0.24), vec3(0.036, 0.011, 0.028), uBloodMoon);
    vec3 shadowTint = mix(vec3(0.42, 0.56, 0.68), max(uShadowColor * 1.20, shadowLift), 0.74);
    vec3 shadowCol = albedo * shadowTint + shadowLift * (0.07 * uBloodMoon);
    vec3 litCol = albedo * mix(vec3(1.0), uSunColor, 0.54) * (1.06 + vWindCrest * 0.06);

    vec3 col = mix(shadowCol, litCol, clamp(mainBand + bounceBand * (1.0 - mainBand), 0.0, 1.0));

    // Chlorophyll Beer-Lambert backlit edge translucency (leaves/lib/10_grass_blade.glsl)
    float edgeThin = clamp(1.0 - smoothstep(0.42, 0.96, leafSample.a), 0.0, 1.0);
    float backDot = pow(max(0.0, dot(V, -L)), 2.8);
    float backWrap = max(dot(-N, L), 0.0) * 0.55 + backDot * 0.55;
    float leafThick = mix(0.075, 0.022, max(edgeThin, vCrownHeight * 0.6));
    vec3 chloroTrans = exp(-vec3(15.0, 6.5, 42.0) * leafThick);
    col += albedo * chloroTrans * uSunColor * (0.28 * backWrap + 0.16 * edgeThin * cloudSun) * cloudSun * (1.0 - uBloodMoon * 0.85);

    // Soft sunlit crown rim catchlight
    float fresnel = pow(max(1.0 - max(dot(N, V), 0.0), 0.0), 2.8);
    col += uRimColor * fresnel * (0.22 + 0.12 * vCrownHeight) * cloudSun * (1.0 - uBloodMoon * 0.75);

    if (uBloodMoon > 0.001) {
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      vec3 bmCanopy = mix(vec3(lum) * vec3(0.38, 0.08, 0.16), col * vec3(0.56, 0.18, 0.28), 0.28);
      col = mix(col, bmCanopy, uBloodMoon * 0.82);
    }

    col = clamp(col, vec3(0.0), vec3(0.92));
    vec3 flashGlow = evalBotwFlashLights(vWorldPos, N);
    col = min(col + albedo * flashGlow + flashGlow * 0.14, vec3(0.98));

    // Sky-coupled aerial perspective haze
    float sunHaze = pow(max(dot(-V, L), 0.0), 3.0) * (1.0 - uBloodMoon);
    vec3 fogTint = mix(uFogColor, mix(uFogColor, uSunColor, 0.35), sunHaze * 0.42);
    float fogFactor = smoothstep(uFogNear, uFogFar, dist);
    col = mix(col, min(fogTint, vec3(0.90)), fogFactor * 0.92);

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createBotWFoliageMaterial(
  lighting: BotWLightingUniforms,
  options: { color?: THREE.ColorRepresentation; cutawayRadius?: number } = {},
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: FOLIAGE_VERT,
    fragmentShader: FOLIAGE_FRAG,
    vertexColors: true,
    side: THREE.DoubleSide,
    uniforms: {
      uLeafTex: { value: getFoliageClusterTexture() },
      uBaseColor: { value: new THREE.Color(options.color ?? '#ffffff') },
      uSunDir: lighting.uSunDir,
      uSunColor: lighting.uSunColor,
      uShadowColor: lighting.uShadowColor,
      uRimColor: lighting.uRimColor,
      uFogColor: lighting.uFogColor,
      uFogNear: lighting.uFogNear,
      uFogFar: lighting.uFogFar,
      uTime: lighting.uTime,
      uWindDir: lighting.uWindDir,
      uWindSway: { value: 0.24 },
      uBloodMoon: lighting.uBloodMoon,
      uPlayerPos: lighting.uPlayerPos,
      uFlashLightPos: lighting.uFlashLightPos,
      uFlashLightCol: lighting.uFlashLightCol,
      uCutawayRadius: { value: options.cutawayRadius ?? 3.35 },
    },
  });
}
