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

/**
 * WebGL1/2-safe Planck Blackbody fire emission (800K->4500K), cauliflower soot billow fBM,
 * ridged flame crevices, and Voronoi cooling ember crack helpers.
 * Adapted from glsl-studies/vfx_realistic/lib/01_fuel_air_fireball_explosion.glsl
 * and glsl-studies/thermal/lib/06_cooling_blackbody_ember_cracks.glsl.
 */
export const BLACKBODY_FIRE_GLSL = /* glsl */ `
float vfxBbHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec2 vfxBbHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float vfxBbNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = vfxBbHash12(i);
  float b = vfxBbHash12(i + vec2(1.0, 0.0));
  float c = vfxBbHash12(i + vec2(0.0, 1.0));
  float d = vfxBbHash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// 6-stop HDR Planck blackbody ramp (temp in 0.0..1.65: 800K ember -> 4500K white-gold)
vec3 vfxBlackbody(float temp) {
  float t = clamp(temp, 0.0, 1.65);
  vec3 c0 = vec3(0.015, 0.003, 0.001); // 800K dark ember
  vec3 c1 = vec3(0.68,  0.070, 0.005); // 1200K deep red-orange
  vec3 c2 = vec3(2.05,  0.48,  0.030); // 1800K fiery orange
  vec3 c3 = vec3(3.25,  1.45,  0.22);  // 2400K golden amber
  vec3 c4 = vec3(4.10,  2.85,  1.05);  // 3400K hot yellow-white
  vec3 c5 = vec3(4.85,  4.45,  3.75);  // 4500K blinding white-gold

  vec3 col = mix(c0, c1, smoothstep(0.06, 0.24, t));
  col = mix(col, c2, smoothstep(0.24, 0.48, t));
  col = mix(col, c3, smoothstep(0.48, 0.76, t));
  col = mix(col, c4, smoothstep(0.76, 1.06, t));
  col = mix(col, c5, smoothstep(1.06, 1.48, t));
  return col * smoothstep(0.05, 0.16, t);
}

// 3-octave cauliflower billow fBM for crisp stylized soot lobes
float vfxBillowFbm(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 3; i++) {
    float n = vfxBbNoise2(p);
    float b = 1.0 - abs(2.0 * n - 1.0);
    v += a * (b * b);
    p = rot * p * 2.08 + vec2(-5.4, 7.2);
    a *= 0.48;
  }
  return v;
}

// 3-octave ridged flame filament fBM for incandescent combustion crevices
float vfxRidgedFbm(vec2 p) {
  float v = 0.0;
  float a = 0.54;
  float w = 1.0;
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 3; i++) {
    float n = 1.0 - abs(2.0 * vfxBbNoise2(p) - 1.0);
    n = n * n * w;
    w = clamp(n * 1.55, 0.25, 1.0);
    v += a * n;
    p = rot * p * 2.12 + vec2(9.3, -6.4);
    a *= 0.48;
  }
  return v;
}

// Fast 2D Voronoi border crack distance (returns vec2(edgeDist, cellId))
vec2 vfxVoronoiCrack(vec2 p) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  float cellId = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 cell = n + g;
      vec2 o = 0.18 + 0.64 * vfxBbHash22(cell);
      vec2 r = g + o - f;
      float d = length(r);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        cellId = vfxBbHash12(cell + 17.31);
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return vec2(max(0.0, d2 - d1), cellId);
}
`;

/**
 * Exact 5-fold Icosahedral [5, 3] Coxeter GP(2,0) polar-free geodesic hex shield.
 * Zero polar pinching at top-down angles; 100% WebGL1/2 safe (no uint, no transpose()).
 * Adapted from glsl-studies/vfx_palette/lib/02_arcane_shield_hex_barrier.glsl.
 */
export const GEODESIC_HEX_GLSL = /* glsl */ `
struct GeodesicHexInfo {
  float edgeDist;
  float nodeDist;
  float cellHash;
  vec3 cellCenter;
  float isPentagon;
};

float vfxGeoHash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

GeodesicHexInfo evalGeodesicHex(vec3 dir) {
  const vec3 n3 = vec3(-0.5, -0.80901699, 0.30901699);
  const vec3 v2 = vec3(0.0, 0.0, 1.0);
  const vec3 v5 = vec3(0.52573111, 0.0, 0.85065081);
  const vec3 v3 = vec3(0.0, 0.35682209, 0.93417236);
  const vec3 s2 = vec3(0.30901699, 0.50000000, 0.80901699);
  const vec3 s3 = vec3(-0.30901699, 0.50000000, 0.80901699);
  const vec3 V0 = vec3(0.26800150, 0.19471450, 0.94354834);

  vec3 p = normalize(dir + vec3(1e-5));
  mat3 M = mat3(1.0);

  for (int i = 0; i < 5; i++) {
    if (p.x < 0.0) {
      p.x = -p.x;
      M[0].x = -M[0].x;
      M[1].x = -M[1].x;
      M[2].x = -M[2].x;
    }
    if (p.y < 0.0) {
      p.y = -p.y;
      M[0].y = -M[0].y;
      M[1].y = -M[1].y;
      M[2].y = -M[2].y;
    }
    float t = dot(p, n3);
    if (t < 0.0) {
      p -= 2.0 * t * n3;
      M[0] -= 2.0 * dot(M[0], n3) * n3;
      M[1] -= 2.0 * dot(M[1], n3) * n3;
      M[2] -= 2.0 * dot(M[2], n3) * n3;
    }
  }

  float d0 = dot(p, v2);
  float d1 = dot(p, v5);
  float d2 = dot(p, s2);
  float d3 = dot(p, s3);

  vec3 site1 = v2;
  float m1 = d0;
  float isPent = 0.0;
  vec3 site2 = v5;
  float m2 = d1;

  if (d1 > m1) {
    site2 = site1; m2 = m1;
    site1 = v5;    m1 = d1;
    isPent = 1.0;
  }
  if (d2 > m1) {
    site2 = site1; m2 = m1;
    site1 = s2;    m1 = d2;
    isPent = 0.0;
  } else if (d2 > m2) {
    site2 = s2;    m2 = d2;
  }
  if (d3 > m1) {
    site2 = site1; m2 = m1;
    site1 = s3;    m1 = d3;
    isPent = 0.0;
  } else if (d3 > m2) {
    site2 = s3;    m2 = d3;
  }

  float denom = max(length(site1 - site2), 1e-4);
  float edgeDist = max(0.0, (m1 - m2) / denom);
  float nodeDist = min(length(p - V0), length(p - v3));

  // GLSL ES 1.00-safe M^T * site1 (since M is orthogonal)
  vec3 worldCenter = normalize(vec3(
    dot(M[0], site1),
    dot(M[1], site1),
    dot(M[2], site1)
  ) + vec3(1e-5));
  float cHash = vfxGeoHash13(floor(worldCenter * 100.0 + 0.5));

  GeodesicHexInfo info;
  info.edgeDist = edgeDist;
  info.nodeDist = nodeDist;
  info.cellHash = cHash;
  info.cellCenter = worldCenter;
  info.isPentagon = isPent;
  return info;
}
`;

/**
 * Infinite-resolution fwidth-antialiased procedural Sheikah/arcane rune sigil
 * and radial ground-slam fracture helpers (WebGL2 / Three.js 0.170, float mod()).
 * Adapted from glsl-studies/vfx_palette/lib/04_arcane_ground_slam_sigil.glsl.
 */
export const ARCANE_RUNE_SDF_GLSL = /* glsl */ `
float vfxRuneHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vfxRuneNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = vfxRuneHash12(i);
  float b = vfxRuneHash12(i + vec2(1.0, 0.0));
  float c = vfxRuneHash12(i + vec2(0.0, 1.0));
  float d = vfxRuneHash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float vfxSdSeg2(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h);
}

float vfxSdEqTri2(vec2 p, float r) {
  const float k = 1.7320508;
  p.x = abs(p.x) - r;
  p.y = p.y + r / k;
  if (p.x + k * p.y > 0.0) p = vec2(p.x - k * p.y, -k * p.x - p.y) * 0.5;
  p.x -= clamp(p.x, -2.0 * r, 0.0);
  return -length(p) * sign(p.y);
}

// 12 procedural geometric Sheikah/arcane glyphs in [-0.5, 0.5]^2 (float mod, WebGL2 / Three.js 0.170)
float vfxSdArcaneRune(vec2 p, float idFloat) {
  float d = 1e5;
  float m = mod(floor(idFloat + 0.5), 12.0);
  if (m < 0.5) {
    d = min(d, vfxSdSeg2(p, vec2(-0.30, -0.34), vec2(0.30, 0.34)));
    d = min(d, vfxSdSeg2(p, vec2(-0.30, 0.34), vec2(0.30, -0.34)));
    d = min(d, vfxSdSeg2(p, vec2(-0.30, -0.34), vec2(0.30, -0.34)));
    d = min(d, vfxSdSeg2(p, vec2(-0.30, 0.34), vec2(0.30, 0.34)));
  } else if (m < 1.5) {
    d = min(d, abs(length(p) - 0.27));
    d = min(d, length(p) - 0.055);
    d = min(d, vfxSdSeg2(p, vec2(-0.36, 0.0), vec2(-0.27, 0.0)));
    d = min(d, vfxSdSeg2(p, vec2(0.27, 0.0), vec2(0.36, 0.0)));
  } else if (m < 2.5) {
    vec2 q = vec2(abs(p.x), p.y);
    d = min(d, vfxSdSeg2(q, vec2(0.0, 0.35), vec2(0.28, 0.06)));
    d = min(d, vfxSdSeg2(q, vec2(0.28, 0.06), vec2(0.0, -0.18)));
    d = min(d, vfxSdSeg2(q, vec2(0.0, -0.18), vec2(0.28, -0.35)));
  } else if (m < 3.5) {
    vec2 q = vec2(abs(p.x), p.y);
    d = min(d, vfxSdSeg2(q, vec2(0.0, 0.35), vec2(0.29, -0.35)));
    d = min(d, vfxSdSeg2(p, vec2(-0.22, -0.06), vec2(0.22, -0.06)));
    d = min(d, vfxSdSeg2(p, vec2(-0.18, 0.20), vec2(0.18, 0.20)));
  } else if (m < 4.5) {
    d = min(d, vfxSdSeg2(p, vec2(-0.22, -0.35), vec2(-0.22, 0.35)));
    d = min(d, vfxSdSeg2(p, vec2(-0.22, 0.02), vec2(0.28, 0.32)));
    d = min(d, vfxSdSeg2(p, vec2(-0.22, -0.02), vec2(0.28, -0.32)));
    d = min(d, vfxSdSeg2(p, vec2(0.06, -0.15), vec2(0.30, 0.0)));
  } else if (m < 5.5) {
    d = min(d, vfxSdSeg2(p, vec2(-0.24, -0.35), vec2(-0.24, 0.35)));
    d = min(d, vfxSdSeg2(p, vec2(-0.24, 0.35), vec2(0.22, 0.18)));
    d = min(d, vfxSdSeg2(p, vec2(0.22, 0.18), vec2(-0.24, 0.0)));
    d = min(d, vfxSdSeg2(p, vec2(-0.24, 0.0), vec2(0.26, -0.18)));
    d = min(d, vfxSdSeg2(p, vec2(0.26, -0.18), vec2(-0.24, -0.35)));
  } else if (m < 6.5) {
    vec2 q = vec2(abs(p.x), p.y);
    d = min(d, vfxSdSeg2(p, vec2(0.0, -0.35), vec2(0.0, 0.35)));
    d = min(d, vfxSdSeg2(q, vec2(0.0, 0.02), vec2(0.28, 0.32)));
    d = min(d, vfxSdSeg2(q, vec2(0.0, -0.12), vec2(0.24, -0.32)));
  } else if (m < 7.5) {
    d = min(d, vfxSdSeg2(p, vec2(-0.22, -0.35), vec2(-0.22, 0.35)));
    d = min(d, vfxSdSeg2(p, vec2(-0.22, 0.35), vec2(0.28, 0.10)));
    d = min(d, vfxSdSeg2(p, vec2(-0.22, 0.06), vec2(0.28, -0.20)));
    d = min(d, vfxSdSeg2(p, vec2(-0.32, -0.35), vec2(0.08, -0.35)));
  } else if (m < 8.5) {
    d = min(d, abs(length(p) - 0.28));
    d = min(d, vfxSdSeg2(p, vec2(-0.28, 0.0), vec2(0.28, 0.0)));
    d = min(d, vfxSdSeg2(p, vec2(-0.14, -0.24), vec2(0.14, 0.24)));
    d = min(d, vfxSdSeg2(p, vec2(-0.14, 0.24), vec2(0.14, -0.24)));
  } else if (m < 9.5) {
    d = min(d, vfxSdSeg2(p, vec2(-0.32, 0.30), vec2(0.32, 0.30)));
    d = min(d, vfxSdSeg2(p, vec2(-0.18, 0.30), vec2(-0.18, -0.34)));
    d = min(d, vfxSdSeg2(p, vec2(0.18, 0.30), vec2(0.18, -0.34)));
    d = min(d, vfxSdSeg2(p, vec2(-0.32, -0.34), vec2(0.32, -0.34)));
  } else if (m < 10.5) {
    d = min(d, vfxSdSeg2(p, vec2(-0.28, -0.32), vec2(0.28, 0.32)));
    d = min(d, vfxSdSeg2(p, vec2(-0.28, 0.32), vec2(0.28, -0.32)));
    d = min(d, vfxSdSeg2(p, vec2(-0.32, 0.0), vec2(0.32, 0.0)));
  } else {
    d = min(d, vfxSdSeg2(p, vec2(0.0, -0.34), vec2(0.0, 0.34)));
    d = min(d, abs(length(p - vec2(0.0, 0.14)) - 0.19));
    d = min(d, vfxSdSeg2(p, vec2(-0.26, -0.18), vec2(0.26, -0.18)));
  }
  return d;
}

// Evaluates crisp fwidth-AA Sheikah rune circle in unit disc p in [-1, 1]^2
// Returns vec2(crispLine, softBloomHalo)
vec2 vfxEvalSheikahSigil(vec2 p, float timeVal) {
  float r = length(p);
  float ang = atan(p.y, p.x + 1e-5);
  float fw = clamp(length(fwidth(p)) * 1.15, 0.004, 0.25);

  // Concentric carved rings
  float dRingOut1 = abs(r - 0.90) - 0.018;
  float dRingOut2 = abs(r - 0.84) - 0.007;
  float dRingIn1  = abs(r - 0.64) - 0.013;
  float dRingIn2  = abs(r - 0.59) - 0.006;
  float dRingCore = abs(r - 0.34) - 0.009;

  // 12-sector procedural rune band between r = 0.64 and r = 0.84
  float dRunes = 1e5;
  float dDividers = 1e5;
  if (r > 0.60 && r < 0.90) {
    float secAng = 6.2831853 / 12.0;
    float aRot = ang + timeVal * 0.25;
    float wrapped = mod(aRot + 3.14159265, 6.2831853);
    float idF = floor(wrapped / secAng);
    float localA = mod(wrapped, secAng) - 0.5 * secAng;

    float divA = abs(abs(localA) - 0.5 * secAng) * r;
    float divR = max(0.65 - r, r - 0.83);
    dDividers = max(divA - 0.007, divR);

    vec2 runeUV = vec2(localA * 0.74 / 0.28, (r - 0.74) / 0.145);
    if (abs(runeUV.x) < 0.60 && abs(runeUV.y) < 0.60) {
      dRunes = (vfxSdArcaneRune(runeUV, idF) - 0.042) * 0.145;
    }
  }

  // Opposing equilateral triangles (hexagram) inside inner ring
  float ca = cos(-timeVal * 0.18);
  float sa = sin(-timeVal * 0.18);
  vec2 pStar = vec2(p.x * ca - p.y * sa, p.x * sa + p.y * ca);
  float tri1 = abs(vfxSdEqTri2(pStar, 0.51)) - 0.011;
  float tri2 = abs(vfxSdEqTri2(-pStar, 0.51)) - 0.011;
  float dHex = min(tri1, tri2);

  // 4 cardinal diamond markers
  vec2 ap = abs(p);
  float dCardA = abs(ap.x - 0.46) + ap.y - 0.045;
  float dCardB = ap.x + abs(ap.y - 0.46) - 0.045;
  float dCard = min(dCardA, dCardB);

  float dSigil = min(min(dRingOut1, dRingOut2), min(dRingIn1, dRingIn2));
  dSigil = min(dSigil, min(dRingCore, min(dDividers, dRunes)));
  dSigil = min(dSigil, min(dHex, dCard));

  float crisp = 1.0 - smoothstep(-fw * 0.5, fw * 1.2, dSigil);
  float pulse = 0.88 + 0.12 * sin(timeVal * 3.8 + r * 5.0);
  float bloom = (exp(-max(dSigil, 0.0) * 18.0) * 0.58 + exp(-max(dSigil, 0.0) * 6.0) * 0.20)
              * (1.0 - smoothstep(0.84, 1.0, r));

  return vec2(crisp * pulse, bloom * pulse);
}

// 6 irregular domain-warped radial fractures in unit disc p in [-1, 1]^2
// Returns vec2(crackMask, edgeGlow)
vec2 vfxEvalRadialCracks(vec2 p, float openAmt) {
  float r = length(p);
  float ang = atan(p.y, p.x + 1e-5);
  float angles[6];
  angles[0] = -2.85;
  angles[1] = -1.92;
  angles[2] = -0.78;
  angles[3] =  0.12;
  angles[4] =  1.28;
  angles[5] =  2.35;

  float minDist = 1e5;
  float crackMask = 0.0;
  float maxReach = mix(0.68, 0.94, openAmt);

  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float a0 = angles[i];
    float jig = (vfxRuneNoise2(vec2(r * 5.5 + fi * 7.1, fi * 3.7)) - 0.5) * 0.30
              + (vfxRuneNoise2(vec2(r * 13.0 + fi * 2.3, 1.9)) - 0.5) * 0.11;
    float da = mod(ang - a0 + jig * smoothstep(0.10, 0.55, r) + 3.14159265, 6.2831853) - 3.14159265;
    float arcD = abs(da) * max(r, 0.08);
    float reach = maxReach * (0.78 + 0.24 * fract(sin(fi * 19.3) * 43758.5));
    float taper = 1.0 - smoothstep(0.10, max(reach, 0.12), r);
    float w = (0.036 * taper + 0.005) * mix(0.85, 1.18, openAmt);
    float c = (1.0 - smoothstep(w * 0.18, w, arcD)) * (1.0 - smoothstep(reach - 0.18, reach, r));
    crackMask = max(crackMask, c);
    minDist = min(minDist, arcD / max(w, 0.004));
  }

  float crater = 1.0 - smoothstep(0.12, 0.32, r + (vfxRuneNoise2(p * 7.0) - 0.5) * 0.10);
  crackMask = max(crackMask, crater);

  float edgeGlow = (1.0 - smoothstep(0.30, 2.2, minDist)) * (1.0 - smoothstep(0.10, max(maxReach, 0.12), r));
  edgeGlow = max(edgeGlow, 1.0 - smoothstep(0.10, 0.42, r));
  return vec2(clamp(crackMask, 0.0, 1.0), clamp(edgeGlow, 0.0, 1.0));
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
