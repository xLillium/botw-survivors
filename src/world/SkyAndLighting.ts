import * as THREE from 'three';
import type { BiomePhase } from '../types';
import type { BotWLightingUniforms } from './ToonShaders';

interface BiomePreset {
  zenith: THREE.Color;
  midSky: THREE.Color;
  horizon: THREE.Color;
  cloudLit: THREE.Color;
  cloudShadow: THREE.Color;
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
  shadowColor: THREE.Color;
  rimColor: THREE.Color;
  fogColor: THREE.Color;
  fogNear: number;
  fogFar: number;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  fillColor: THREE.Color;
  fillIntensity: number;
  mountainNear: THREE.Color;
  mountainFar: THREE.Color;
  bloodMoonBase: number;
}

export interface SkyAtmosphereSnapshot {
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
  horizonColor: THREE.Color;
  fogColor: THREE.Color;
  fogNear: number;
  fogFar: number;
  bloodMoon: number;
}

const BIOME_PRESETS: Record<BiomePhase, BiomePreset> = {
  morning: {
    // Grounded in ref-001 (Great Plateau vista) & ref-002 (meadow): crisp cerulean-azure zenith,
    // luminous robin's-egg mid-sky, warm sunlit cream horizon, cool slate-blue distant peaks
    zenith: new THREE.Color('#3f82b8'),
    midSky: new THREE.Color('#80bdd2'),
    horizon: new THREE.Color('#f2e5c4'),
    cloudLit: new THREE.Color('#fcf7e8'),
    cloudShadow: new THREE.Color('#789cb8'),
    sunDir: new THREE.Vector3(0.58, 0.56, 0.50).normalize(),
    sunColor: new THREE.Color('#fff0c8'),
    shadowColor: new THREE.Color('#52709b'),
    rimColor: new THREE.Color('#ffe6a8'),
    fogColor: new THREE.Color('#82b0be'),
    fogNear: 60,
    fogFar: 215,
    sunIntensity: 2.28,
    hemiSky: new THREE.Color('#96c8dc'),
    hemiGround: new THREE.Color('#6c7a42'),
    hemiIntensity: 1.12,
    fillColor: new THREE.Color('#84a9d4'),
    fillIntensity: 0.50,
    mountainNear: new THREE.Color('#446e8e'),
    mountainFar: new THREE.Color('#749fb8'),
    bloodMoonBase: 0,
  },
  noon: {
    // Grounded in ref-003 (Dueling Peaks Stable): crisp bright high sun, azure-cyan sky,
    // warm ochre ground bounce, lifted cool slate shadows
    zenith: new THREE.Color('#3584c0'),
    midSky: new THREE.Color('#7ec2dc'),
    horizon: new THREE.Color('#f0e8ca'),
    cloudLit: new THREE.Color('#fcfbf4'),
    cloudShadow: new THREE.Color('#7aa4c2'),
    sunDir: new THREE.Vector3(0.36, 0.86, 0.35).normalize(),
    sunColor: new THREE.Color('#fff8e2'),
    shadowColor: new THREE.Color('#4c6e9e'),
    rimColor: new THREE.Color('#e8f6ff'),
    fogColor: new THREE.Color('#8bb6c4'),
    fogNear: 62,
    fogFar: 220,
    sunIntensity: 2.48,
    hemiSky: new THREE.Color('#a4d5ea'),
    hemiGround: new THREE.Color('#8a7a48'),
    hemiIntensity: 1.22,
    fillColor: new THREE.Color('#88bde8'),
    fillIntensity: 0.48,
    mountainNear: new THREE.Color('#4a7496'),
    mountainFar: new THREE.Color('#84aec4'),
    bloodMoonBase: 0,
  },
  dusk: {
    // Akkala amber-apricot low sun, violet-indigo cool shadow fill, peach-lavender haze
    zenith: new THREE.Color('#2f3666'),
    midSky: new THREE.Color('#b66374'),
    horizon: new THREE.Color('#f49e54'),
    cloudLit: new THREE.Color('#ffd096'),
    cloudShadow: new THREE.Color('#644370'),
    sunDir: new THREE.Vector3(-0.68, 0.30, -0.66).normalize(),
    sunColor: new THREE.Color('#ffb264'),
    shadowColor: new THREE.Color('#5a457c'),
    rimColor: new THREE.Color('#ffca82'),
    fogColor: new THREE.Color('#b8827e'),
    fogNear: 46,
    fogFar: 185,
    sunIntensity: 2.15,
    hemiSky: new THREE.Color('#e89d7d'),
    hemiGround: new THREE.Color('#554754'),
    hemiIntensity: 0.96,
    fillColor: new THREE.Color('#9072ba'),
    fillIntensity: 0.56,
    mountainNear: new THREE.Color('#58426a'),
    mountainFar: new THREE.Color('#a6727a'),
    bloodMoonBase: 0,
  },
  bloodmoon: {
    // Grounded in ref-013/14/15: dramatic crimson-charcoal + smoky ember atmosphere
    // (deep obsidian-soot shadows, smoldering crimson-amber horizon, crisp foreground readability —
    // NOT uniform washed-out magenta-purple!)
    zenith: new THREE.Color('#0d070b'),
    midSky: new THREE.Color('#3b0c13'),
    horizon: new THREE.Color('#8b1716'),
    cloudLit: new THREE.Color('#d6261c'),
    cloudShadow: new THREE.Color('#16090e'),
    sunDir: new THREE.Vector3(-0.34, 0.44, -0.83).normalize(),
    sunColor: new THREE.Color('#e8483a'),
    shadowColor: new THREE.Color('#180d11'),
    rimColor: new THREE.Color('#e01e1c'),
    fogColor: new THREE.Color('#3c0e13'),
    fogNear: 34,
    fogFar: 118,
    sunIntensity: 1.72,
    hemiSky: new THREE.Color('#5a1719'),
    hemiGround: new THREE.Color('#160c0e'),
    hemiIntensity: 0.72,
    fillColor: new THREE.Color('#3e161c'),
    fillIntensity: 0.36,
    mountainNear: new THREE.Color('#1e0b10'),
    mountainFar: new THREE.Color('#471115'),
    bloodMoonBase: 1,
  },
};

const SKY_VERT = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAG = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uMidSky;
  uniform vec3 uHorizon;
  uniform vec3 uCloudLit;
  uniform vec3 uCloudShadow;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uTime;
  uniform float uBloodMoon;

  varying vec3 vWorldDir;

  // David Hoskins float hash without sine (WebGL1 & WebGL2 compatible)
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash12(i);
    float b = hash12(i + vec2(1.0, 0.0));
    float c = hash12(i + vec2(0.0, 1.0));
    float d = hash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm4(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += a * noise2(p);
      p = rot * p * 2.04 + vec2(1.7, 9.2);
      a *= 0.5;
    }
    return v;
  }

  float fbm3(vec2 p) {
    float v = 0.0;
    float a = 0.54;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 3; i++) {
      v += a * noise2(p);
      p = rot * p * 2.07 + vec2(3.1, 5.7);
      a *= 0.5;
    }
    return v;
  }

  // Henyey-Greenstein forward scattering phase function (volumes/lib/00_common.glsl)
  float phaseHG(float mu, float g) {
    float g2 = g * g;
    float d = max(0.001, 1.0 + g2 - 2.0 * g * clamp(mu, -1.0, 1.0));
    return (1.0 - g2) / (12.5663706 * d * sqrt(d));
  }

  // Analytical Airy diffraction intensity (2*J1(x)/x)^2 (volumes/lib/32_lunar_corona.glsl)
  float airyDiffraction(float x) {
    if (x < 0.001) return 1.0;
    float amp;
    if (x < 6.0) {
      float x2 = -0.25 * x * x;
      float term = 1.0;
      amp = 1.0;
      for (int k = 1; k <= 8; k++) {
        float fk = float(k);
        term *= x2 / (fk * (fk + 1.0));
        amp += term;
      }
    } else {
      float phase = x - 2.3561945;
      float invX = 1.0 / x;
      amp = 2.0 * invX * sqrt(0.63661977 * invX) *
            (cos(phase) * (1.0 + 0.1171875 * invX * invX) - 0.375 * sin(phase) * invX);
    }
    return amp * amp;
  }

  void main() {
    vec3 dir = normalize(vWorldDir + vec3(0.0, 0.00001, 0.0));
    float h = clamp(dir.y, -0.25, 1.0);

    // Lush BotW 3-stop Rayleigh sky gradient (kept cleanly sub-bloom <= 0.92 luminance)
    vec3 skyCol = mix(uHorizon, uMidSky, smoothstep(-0.02, 0.25, h));
    skyCol = mix(skyCol, uZenith, pow(max(1e-4, clamp(smoothstep(0.16, 0.85, h), 0.0, 1.0)), 0.78));

    vec3 sunD = normalize(uSunDir + vec3(0.0, 0.00001, 0.0));
    float sunDot = dot(dir, sunD);
    float sunDotPos = max(sunDot, 0.0);
    float sunDay = 1.0 - smoothstep(0.18, 0.82, uBloodMoon);

    float moonElev = mix(-0.04, 0.28, smoothstep(0.0, 1.0, uBloodMoon));
    vec3 moonDir = normalize(vec3(-0.32, moonElev, -0.89));
    float moonDot = dot(dir, moonDir);
    float moonDotPos = max(moonDot, 0.0);

    // Soft sunlit golden horizon haze on the sun side (ref-001 vista warmth)
    float horizGlow = exp(-abs(h) * 7.5) * 0.15;
    float sunHorizVeil = exp(-abs(h) * 5.2) * pow(max(1e-4, sunDotPos), 2.2) * 0.26 * sunDay;
    skyCol += uHorizon * horizGlow + uSunColor * sunHorizVeil;

    // Blood Moon smoldering crimson-ember horizon belt
    if (uBloodMoon > 0.01) {
      float emberBelt = exp(-abs(h - 0.03) * 8.5) * (0.45 + 0.55 * pow(max(1e-4, moonDotPos), 1.8));
      skyCol += vec3(0.46, 0.06, 0.04) * emberBelt * uBloodMoon;
    }

    float cloudWisp = 0.0;

    if (h > 0.005) {
      // 1. Delicate high-altitude wispy cirrus layer (drawn behind sculpted cumulus)
      vec2 cirrusUv = dir.xz / (h + 0.14) * 0.78;
      mat2 cirrusRot = mat2(0.84, 0.54, -0.54, 0.84);
      vec2 cStr = cirrusRot * cirrusUv * vec2(0.46, 1.95) + vec2(uTime * 0.007, uTime * 0.003);
      float cWarp = fbm3(cStr * 0.85);
      float cNoise = fbm3(cStr * 1.45 + vec2(cWarp * 0.72, -cWarp * 0.35));
      float cirrusFade = smoothstep(0.03, 0.20, h) * (1.0 - smoothstep(0.58, 0.92, h));
      float cirrusAlpha = smoothstep(0.54, 0.80, cNoise) * cirrusFade * 0.42;
      float cirrusHG = phaseHG(sunDot, 0.52);
      vec3 cirrusDay = mix(uCloudLit * 0.96, uSunColor, clamp(cirrusHG * 0.55, 0.0, 0.45));
      vec3 cirrusBM = mix(vec3(0.24, 0.05, 0.06), vec3(0.72, 0.16, 0.10), moonDotPos * moonDotPos);
      vec3 cirrusCol = mix(cirrusDay, cirrusBM, uBloodMoon);
      skyCol = mix(skyCol, cirrusCol, cirrusAlpha);

      // 2. Sculpted volumetric-feel painterly cumulus clouds
      // Adapted from terrain/lib/21_chalk_coombes.glsl (L131-152) + volumes/lib/01_backlit_cumulus.glsl (g=0.64)
      vec2 cloudUv = dir.xz / (h + 0.19) * 0.96;
      mat2 windTilt = mat2(0.92, 0.39, -0.39, 0.92);
      vec2 q = windTilt * cloudUv * vec2(0.84, 1.18) + vec2(uTime * 0.013, uTime * 0.007);

      float n1 = fbm4(q * 1.12);
      float n2 = fbm3(q * 2.45 - vec2(uTime * 0.008, -uTime * 0.005) + vec2(2.3, -1.1));
      float billow = noise2(q * 5.8 + vec2(0.4, -0.3));
      float shape = 0.62 * n1 + 0.26 * n2 + 0.12 * billow;

      // Directional density-derivative sample offset toward sun (or Blood Moon at night)
      vec2 lightDirXZ = normalize(mix(sunD.xz, moonDir.xz, uBloodMoon) + vec2(0.0001, 0.0));
      vec2 qLit = q + (windTilt * lightDirXZ) * 0.13;
      float litOffset = 0.66 * fbm4(qLit * 1.12) + 0.34 * fbm3(qLit * 2.45 - vec2(uTime * 0.008, -uTime * 0.005) + vec2(2.3, -1.1));

      // Crisp painterly cumulus silhouette (more ragged storm wisps during Blood Moon)
      float edgeLo = mix(0.49, 0.45, uBloodMoon);
      float edgeHi = mix(0.62, 0.64, uBloodMoon);
      float horizonFade = smoothstep(0.012, 0.13, h) * (1.0 - smoothstep(0.66, 0.96, h));
      float cloudAlpha = smoothstep(edgeLo, edgeHi, shape) * horizonFade;

      // Volumetric density-derivative directional lighting + Henyey-Greenstein forward scatter (g=0.64)
      float activeLightDot = mix(sunDot, moonDot, uBloodMoon);
      float hg = phaseHG(activeLightDot, 0.64);
      float cloudLight = clamp(0.45 + 2.1 * (shape - litOffset) + 0.35 * hg * 3.0, 0.0, 1.0);

      // Warm sunlit cloud tops vs cool sky-filled undersides
      vec3 skyFillShadow = mix(uCloudShadow, mix(uMidSky, uZenith, 0.35), 0.26 * sunDay);
      vec3 deepShadow = mix(skyFillShadow * 0.84, skyFillShadow, smoothstep(0.0, 0.45, cloudLight));
      vec3 cloudCol = mix(deepShadow, uCloudLit, smoothstep(0.18, 0.92, cloudLight));

      // Luminous golden silver lining on thin backlit cloud rims near sun (crimson rim under Blood Moon)
      float rimBand = smoothstep(edgeLo - 0.03, edgeHi, shape) * (1.0 - smoothstep(edgeHi, edgeHi + 0.14, shape));
      float silverLining = clamp(hg * 2.2, 0.0, 1.2) * (0.35 + 0.65 * rimBand);
      vec3 dayRimCol = uSunColor * 0.46;
      vec3 bmRimCol = vec3(1.15, 0.20, 0.10) * 0.58;
      cloudCol += mix(dayRimCol, bmRimCol, uBloodMoon) * silverLining;

      // Subtle atmospheric perspective fading clouds gracefully toward the horizon
      float horizonBlend = (1.0 - smoothstep(0.01, 0.18, h)) * 0.48;
      cloudCol = mix(cloudCol, mix(uHorizon, uMidSky, 0.35), horizonBlend);

      skyCol = mix(skyCol, cloudCol, cloudAlpha * mix(0.90, 0.92, uBloodMoon));
      cloudWisp = clamp(cloudAlpha * 0.75 + cirrusAlpha * 0.65, 0.0, 1.0);
    }

    // Subtle Death Mountain volcanic magma-plume shimmer above north-east horizon
    {
      vec3 dmDir = normalize(vec3(0.66, 0.11, -0.74));
      float dmDot = max(dot(dir, dmDir), 0.0);
      float dmAngle = acos(clamp(dmDot, -1.0, 1.0));
      float plumeWave = 0.78 + 0.22 * sin(uTime * 1.8 + dir.x * 18.0);
      float magmaGlow = exp(-dmAngle * 14.0) * 0.32 * plumeWave * smoothstep(-0.04, 0.08, h);
      skyCol += mix(vec3(1.12, 0.34, 0.08), vec3(1.30, 0.18, 0.08), uBloodMoon) * magmaGlow;
    }

    // Clamp base sky + clouds strictly below bloom threshold (1.08)
    skyCol = clamp(skyCol, vec3(0.0), vec3(0.92));

    // Sun disc + soft HDR sunlit bloom (ref-001/03)
    float safeSunDot = max(1e-4, sunDotPos);
    float sunHalo = pow(safeSunDot, 8.0) * 0.24 + pow(safeSunDot, 38.0) * 0.46;
    float sunDisc = smoothstep(0.9945, 0.9985, sunDotPos);
    skyCol += uSunColor * (sunHalo + sunDisc * 2.2) * sunDay;

    // Iconic BotW Blood Moon + 3-wavelength analytical Airy diffraction corona (volumes/lib/32_lunar_corona.glsl)
    if (uBloodMoon > 0.01) {
      float mAngle = acos(clamp(moonDot, -1.0, 1.0));
      float bmVis = smoothstep(0.04, 0.42, uBloodMoon);

      // Smoky crimson outer atmospheric glow + crisp HDR inner corona
      float outerGlow = exp(-mAngle * 4.4) * 0.54;
      float innerCorona = exp(-mAngle * 14.5) * 0.92;
      skyCol += vec3(0.84, 0.07, 0.05) * outerGlow * uBloodMoon;
      skyCol += vec3(3.1, 0.56, 0.18) * innerCorona * uBloodMoon;

      // 3-wavelength Airy diffraction rings modulated by drifting cloud wisps (volumes/lib/32_lunar_corona.glsl)
      // First ring (x~5.14) lands cleanly at ~1.4x-2.0x lunar radius with crimson-amber-copper dispersion
      float dropletBreath = 1.0 + 0.05 * sin(uTime * 0.42);
      vec3 xAiry = mAngle * vec3(32.0, 39.5, 48.0) * dropletBreath;
      vec3 airyRgb = vec3(
        airyDiffraction(xAiry.r),
        airyDiffraction(xAiry.g),
        airyDiffraction(xAiry.b)
      );
      float ringEnvelope = smoothstep(0.072, 0.105, mAngle) * exp(-mAngle * 2.6);
      float cloudMod = 0.42 + 0.88 * cloudWisp;
      // Chromatic crimson-amber-copper diffraction aureole (18x physical ring gain matches 32_lunar_corona.glsl)
      vec3 coronaCol = airyRgb * vec3(1.55, 0.56, 0.28) * ringEnvelope * cloudMod * 18.0;
      skyCol += coronaCol * uBloodMoon;

      // Molten crimson-orange lunar disc with volcanic crater maria (HDR > 2.0 for crisp bloom)
      float moonRadius = 0.078;
      float disc = 1.0 - smoothstep(moonRadius * 0.90, moonRadius, mAngle);
      if (disc > 0.001) {
        vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), moonDir));
        vec3 up = cross(moonDir, right);
        vec2 mUv = vec2(dot(dir, right), dot(dir, up)) / moonRadius;
        float crater = fbm4(mUv * 3.6 + vec2(2.1, 1.4));
        float lavaVeins = smoothstep(0.36, 0.72, crater);
        vec3 moonCol = mix(vec3(1.75, 0.11, 0.07), vec3(4.5, 1.48, 0.24), lavaVeins);
        float limb = 1.0 - smoothstep(0.26, 1.0, length(mUv));
        moonCol *= 0.84 + 0.36 * limb;
        skyCol = mix(skyCol, moonCol, disc * bmVis);
      }
    }

    // Subtle twilight stars during Blood Moon (masked softly behind thick clouds)
    if (uBloodMoon > 0.25 && h > 0.15) {
      vec2 starGrid = floor(dir.xz / (h + 0.1) * 90.0);
      float star = step(0.994, hash12(starGrid));
      float twinkle = 0.6 + 0.4 * sin(uTime * 3.0 + starGrid.x * 11.0);
      float clearSky = 1.0 - cloudWisp * 0.82;
      skyCol += vec3(0.96, 0.78, 0.72) * star * twinkle * clearSky * smoothstep(0.25, 0.85, uBloodMoon) * 0.40;
    }

    // Lower hemisphere smoothly melts into horizon fog
    if (h < 0.0) {
      skyCol = mix(skyCol, min(uHorizon * 0.88, vec3(0.88)), 1.0 - smoothstep(-0.15, 0.0, h));
    }

    // NaN/Inf-safe HDR clamp
    skyCol = clamp(skyCol, vec3(0.0), vec3(8.0));
    gl_FragColor = vec4(skyCol, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const MOUNTAIN_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying float vHeightT;
  attribute float aHeightT;

  void main() {
    vHeightT = aHeightT;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const MOUNTAIN_FRAG = /* glsl */ `
  uniform vec3 uMountainCol;
  uniform vec3 uHorizonCol;
  uniform vec3 uFogCol;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uHazeStrength;
  uniform float uBloodMoon;
  uniform float uTime;

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying float vHeightT;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash12(i);
    float b = hash12(i + vec2(1.0, 0.0));
    float c = hash12(i + vec2(0.0, 1.0));
    float d = hash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm3(vec2 p) {
    float v = 0.0;
    float a = 0.54;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 3; i++) {
      v += a * noise2(p);
      p = rot * p * 2.05 + vec2(2.1, 4.7);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 N = normalize(vWorldNormal + vec3(0.0, 0.00001, 0.0));
    vec3 L = normalize(uSunDir + vec3(0.0, 0.00001, 0.0));
    vec3 toFrag = vWorldPos - cameraPosition;
    float dist = length(toFrag);
    vec3 Vdir = toFrag / max(dist, 0.0001);

    float sunDay = 1.0 - smoothstep(0.18, 0.82, uBloodMoon);
    float sunAlign = pow(max(1e-4, dot(Vdir, L)), 2.8) * sunDay;
    float detailFade = 1.0 - smoothstep(140.0, 265.0, dist);

    // 1. World-space bedded limestone strata (adapted from terrain/lib/03_bedded_canyon.glsl)
    float bedTilt = 0.016 * vWorldPos.x + 2.2 * sin(0.011 * vWorldPos.z);
    float yBed = vWorldPos.y - bedTilt;
    float strataNoise = fbm3(vec2(yBed * 0.08, (vWorldPos.x + vWorldPos.z) * 0.014));
    float bedWave = 0.5 + 0.30 * sin(yBed * 0.42 + strataNoise * 2.2) + 0.16 * sin(yBed * 1.05);
    float ledgeBand = smoothstep(0.56, 0.78, bedWave);

    // Subtle vertical rain-seepage & fracture ribs on steep mountain walls
    float steep = 1.0 - smoothstep(0.40, 0.82, max(N.y, 0.0));
    float ribNoise = noise2(vec2((vWorldPos.x * 0.065 + vWorldPos.z * 0.055), yBed * 0.03));
    float varnish = smoothstep(0.42, 0.76, ribNoise) * steep * (0.28 + 0.35 * detailFade);

    // 2. Painterly 2-to-3-band BotW mountain rock & sunlit ridgeline lighting
    float rawNdl = dot(N, L);
    float litMain = smoothstep(-0.08, 0.38, rawNdl);
    float litMid = smoothstep(-0.35, 0.05, rawNdl);

    vec3 deepShadowCol = uMountainCol * mix(vec3(0.64, 0.72, 0.86), vec3(0.55, 0.46, 0.50), uBloodMoon);
    vec3 midFacetCol = uMountainCol * 0.94;
    vec3 sunlitRockCol = mix(uMountainCol * 1.18 + uSunColor * 0.16, uMountainCol * 1.15 + vec3(0.24, 0.05, 0.04), uBloodMoon);

    // Warm limestone bench accents on strata bands & cool dark crevices
    vec3 rockCol = mix(deepShadowCol, midFacetCol, litMid * 0.55);
    rockCol = mix(rockCol, sunlitRockCol, litMain);
    vec3 strataTint = mix(uMountainCol * 1.12 + vec3(0.09, 0.08, 0.05), vec3(0.32, 0.08, 0.06), uBloodMoon);
    rockCol = mix(rockCol, strataTint, ledgeBand * (0.22 + 0.18 * detailFade) * (0.4 + 0.6 * litMain));
    rockCol *= 1.0 - varnish * 0.24;

    // Subtle high-altitude alpine meadow / snow-dusted ridge crest catching the sun (ref-001)
    float crestSun = smoothstep(0.66, 0.98, vHeightT) * (0.28 + 0.72 * litMain);
    vec3 crestCol = mix(mix(uFogCol, uSunColor, 0.44), vec3(0.62, 0.12, 0.08), uBloodMoon);
    rockCol = mix(rockCol, crestCol, crestSun * 0.46);

    // 3. Valley-inversion mist pools hugging lower slopes & canyons (volumes/lib/04_valley_inversion.glsl)
    float mistNoise = fbm3(vec2(vWorldPos.x * 0.012 + uTime * 0.008, vWorldPos.z * 0.012 - uTime * 0.005));
    float mistTop = 0.24 + 0.09 * sin(vWorldPos.x * 0.022 + vWorldPos.z * 0.017) + 0.11 * (mistNoise - 0.5);
    float invDelta = max(0.0, vHeightT - mistTop);
    float invLayer = exp(-5.4 * invDelta) * (1.0 - smoothstep(mistTop + 0.04, mistTop + 0.26, vHeightT) * 0.35);
    float valleyPool = clamp(invLayer * (0.68 + 0.32 * mistNoise), 0.0, 0.92);

    // 4. Directional sun-tinted aerial perspective scattering (warm golden Mie toward sun, cool blue-grey away)
    vec3 warmScatter = mix(uHorizonCol, uSunColor, 0.24);
    vec3 coolVeil = uFogCol;
    vec3 hazeTarget = mix(coolVeil, warmScatter, clamp(0.24 + sunAlign * 0.64, 0.0, 0.88));
    if (uBloodMoon > 0.01) {
      vec3 bmMist = mix(uFogCol, vec3(0.32, 0.07, 0.06), 0.45);
      hazeTarget = mix(hazeTarget, bmMist, uBloodMoon);
    }

    // Valley mist reads slightly brighter/softer than deep aerial shadow veil in daylight
    vec3 mistCol = mix(hazeTarget, mix(uHorizonCol, uFogCol, 0.42), 0.42 * sunDay);
    vec3 col = mix(rockCol, mistCol, valleyPool * mix(0.74, 0.62, uBloodMoon));

    // Overall distance aerial perspective blending far mountain range smoothly into the sky horizon
    float aerialMix = clamp(uHazeStrength + sunAlign * 0.16 * (1.0 - vHeightT * 0.35), 0.0, 0.90);
    col = mix(col, hazeTarget, aerialMix);

    // Keep distant mountains strictly sub-bloom and NaN-safe
    col = clamp(col, vec3(0.0), vec3(0.90));
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class SkyAndLighting {
  readonly group = new THREE.Group();
  readonly sunLight: THREE.DirectionalLight;
  readonly fillLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;

  private readonly scene: THREE.Scene;
  private readonly lighting: BotWLightingUniforms;
  private readonly skyMesh: THREE.Mesh;
  private readonly nearRidgeMesh: THREE.Mesh;
  private readonly farRidgeMesh: THREE.Mesh;
  private readonly skyMat: THREE.ShaderMaterial;
  private readonly mountainNearMat: THREE.ShaderMaterial;
  private readonly mountainFarMat: THREE.ShaderMaterial;
  private readonly fog: THREE.Fog;

  private currentBiome: BiomePhase = 'morning';
  private targetBiome: BiomePhase = 'morning';
  private bloodMoonOverride = 0;
  private showcaseMode = false;
  private lowQuality = false;

  // Live interpolated state
  private curZenith = BIOME_PRESETS.morning.zenith.clone();
  private curMidSky = BIOME_PRESETS.morning.midSky.clone();
  private curHorizon = BIOME_PRESETS.morning.horizon.clone();
  private curCloudLit = BIOME_PRESETS.morning.cloudLit.clone();
  private curCloudShadow = BIOME_PRESETS.morning.cloudShadow.clone();
  private curSunDir = BIOME_PRESETS.morning.sunDir.clone();
  private curSunColor = BIOME_PRESETS.morning.sunColor.clone();
  private curShadowColor = BIOME_PRESETS.morning.shadowColor.clone();
  private curRimColor = BIOME_PRESETS.morning.rimColor.clone();
  private curFogColor = BIOME_PRESETS.morning.fogColor.clone();
  private curFogNear = BIOME_PRESETS.morning.fogNear;
  private curFogFar = BIOME_PRESETS.morning.fogFar;
  private curSunIntensity = BIOME_PRESETS.morning.sunIntensity;
  private curHemiSky = BIOME_PRESETS.morning.hemiSky.clone();
  private curHemiGround = BIOME_PRESETS.morning.hemiGround.clone();
  private curHemiIntensity = BIOME_PRESETS.morning.hemiIntensity;
  private curFillColor = BIOME_PRESETS.morning.fillColor.clone();
  private curFillIntensity = BIOME_PRESETS.morning.fillIntensity;
  private curMountainNear = BIOME_PRESETS.morning.mountainNear.clone();
  private curMountainFar = BIOME_PRESETS.morning.mountainFar.clone();
  private curBloodMoon = 0;

  // Zero-alloc live atmosphere snapshot exposed on group.userData for PostProcessingPipeline
  private readonly atmosphereSnapshot: SkyAtmosphereSnapshot;

  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpColor = new THREE.Color();
  private readonly showcaseSunDir = new THREE.Vector3(0.56, 0.58, 0.59).normalize();

  constructor(scene: THREE.Scene, lighting: BotWLightingUniforms) {
    this.scene = scene;
    this.lighting = lighting;
    this.group.name = 'SkyAndLighting';

    this.atmosphereSnapshot = {
      sunDir: this.curSunDir,
      sunColor: this.curSunColor,
      horizonColor: this.curHorizon,
      fogColor: this.curFogColor,
      fogNear: this.curFogNear,
      fogFar: this.curFogFar,
      bloodMoon: this.curBloodMoon,
    };
    this.group.userData.skyAtmosphere = this.atmosphereSnapshot;

    // 1. Scene Fog
    this.fog = new THREE.Fog(this.curFogColor.clone(), this.curFogNear, this.curFogFar);
    this.scene.fog = this.fog;

    // 2. Main Sun DirectionalLight (with soft shadow map tracking focus)
    this.sunLight = new THREE.DirectionalLight(this.curSunColor, this.curSunIntensity);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 4;
    this.sunLight.shadow.camera.far = 160;
    const shadowExtent = 44;
    this.sunLight.shadow.camera.left = -shadowExtent;
    this.sunLight.shadow.camera.right = shadowExtent;
    this.sunLight.shadow.camera.top = shadowExtent;
    this.sunLight.shadow.camera.bottom = -shadowExtent;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.03;
    this.sunLight.position.copy(this.curSunDir).multiplyScalar(68);
    this.group.add(this.sunLight);
    this.group.add(this.sunLight.target);

    // 3. Hemisphere bounce light (vibrant sky azure -> sunlit meadow green)
    this.hemiLight = new THREE.HemisphereLight(
      this.curHemiSky,
      this.curHemiGround,
      this.curHemiIntensity,
    );
    this.group.add(this.hemiLight);

    // 4. Cool atmospheric opposite rim/fill light so hero & enemies pop with BotW separation
    this.fillLight = new THREE.DirectionalLight(this.curFillColor, this.curFillIntensity);
    this.fillLight.position.set(-40, 26, -38);
    this.group.add(this.fillLight);

    // 5. Procedural BotW Sky Dome
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uZenith: { value: this.curZenith },
        uMidSky: { value: this.curMidSky },
        uHorizon: { value: this.curHorizon },
        uCloudLit: { value: this.curCloudLit },
        uCloudShadow: { value: this.curCloudShadow },
        uSunDir: this.lighting.uSunDir,
        uSunColor: this.lighting.uSunColor,
        uTime: this.lighting.uTime,
        uBloodMoon: this.lighting.uBloodMoon,
      },
    });
    // Keep radius strictly inside camera.far (360) since sky tracks focusPos
    const skyGeo = new THREE.SphereGeometry(290, 32, 20);
    this.skyMesh = new THREE.Mesh(skyGeo, this.skyMat);
    this.skyMesh.renderOrder = -2;
    this.skyMesh.userData.skipDepthPrepass = true;
    this.group.add(this.skyMesh);

    // 6. Distant 3D Stratified Misty Mountain Silhouette Rings (iconic Dueling Peaks + Death Mountain + Hyrule ridges)
    this.mountainNearMat = new THREE.ShaderMaterial({
      vertexShader: MOUNTAIN_VERT,
      fragmentShader: MOUNTAIN_FRAG,
      uniforms: {
        uMountainCol: { value: this.curMountainNear },
        uHorizonCol: { value: this.curHorizon },
        uFogCol: { value: this.curFogColor },
        uSunDir: this.lighting.uSunDir,
        uSunColor: this.lighting.uSunColor,
        uHazeStrength: { value: 0.24 },
        uBloodMoon: this.lighting.uBloodMoon,
        uTime: this.lighting.uTime,
      },
    });
    this.mountainFarMat = new THREE.ShaderMaterial({
      vertexShader: MOUNTAIN_VERT,
      fragmentShader: MOUNTAIN_FRAG,
      uniforms: {
        uMountainCol: { value: this.curMountainFar },
        uHorizonCol: { value: this.curHorizon },
        uFogCol: { value: this.curFogColor },
        uSunDir: this.lighting.uSunDir,
        uSunColor: this.lighting.uSunColor,
        uHazeStrength: { value: 0.50 },
        uBloodMoon: this.lighting.uBloodMoon,
        uTime: this.lighting.uTime,
      },
    });

    this.nearRidgeMesh = new THREE.Mesh(
      this.buildMountainRingGeometry(148, 192, 16, 40, 1.3),
      this.mountainNearMat,
    );
    this.nearRidgeMesh.position.y = -3;
    this.nearRidgeMesh.userData.skipDepthPrepass = true;
    this.group.add(this.nearRidgeMesh);

    this.farRidgeMesh = new THREE.Mesh(
      this.buildMountainRingGeometry(196, 250, 34, 72, 2.7),
      this.mountainFarMat,
    );
    this.farRidgeMesh.position.y = -5;
    this.farRidgeMesh.userData.skipDepthPrepass = true;
    this.group.add(this.farRidgeMesh);

    this.scene.add(this.group);
    this.applyPresetInstant('morning');
  }

  private buildMountainRingGeometry(
    innerRadius: number,
    outerRadius: number,
    minHeight: number,
    maxHeight: number,
    seedOffset: number,
  ): THREE.BufferGeometry {
    const segments = 160;
    const rowsPerSeg = 6;
    const positions: number[] = [];
    const heightTs: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const angle = t * Math.PI * 2;
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);

      // Multi-octave rocky Hyrule alpine skyline with asymmetric ridges & sharp crags
      const ridged1 = 1.0 - Math.abs(Math.sin(angle * 4.0 + seedOffset * 0.9));
      const ridged2 = 1.0 - Math.abs(Math.cos(angle * 9.0 - seedOffset * 1.7));
      let profile =
        0.34 +
        0.24 * Math.sin(angle * 3.0 + seedOffset) +
        0.18 * ridged1 +
        0.13 * ridged2 +
        0.09 * Math.sin(angle * 17.0 + seedOffset * 2.3) +
        0.05 * Math.cos(angle * 31.0 - seedOffset);

      // Iconic Dueling Peaks split twin summits in the North-West vista
      const dpDelta = Math.atan2(Math.sin(angle + 1.85), Math.cos(angle + 1.85));
      const dpMass = Math.exp(-(dpDelta * dpDelta) / 0.052);
      const dpCleft = Math.exp(-(dpDelta * dpDelta) / 0.0020);
      profile += dpMass * 0.72 - dpCleft * 0.64;

      // Death Mountain terraced volcanic cone + subtle summit caldera in the North-East
      const dmDelta = Math.atan2(Math.sin(angle + 0.85), Math.cos(angle + 0.85));
      const dmCone = Math.exp(-(dmDelta * dmDelta) / 0.036);
      const dmCaldera = Math.exp(-(dmDelta * dmDelta) / 0.0018);
      profile += dmCone * 0.66 - dmCaldera * 0.14;

      // Secondary Hebra-like spire in the West
      const hbDelta = Math.atan2(Math.sin(angle + 2.72), Math.cos(angle + 2.72));
      profile += Math.exp(-(hbDelta * hbDelta) / 0.028) * 0.42;

      const h = THREE.MathUtils.lerp(minHeight, maxHeight, THREE.MathUtils.clamp(profile, 0.08, 1.38));

      // Buttress spur undulation creates faceted sunlit & shadowed ridges facing the arena
      const spur = Math.sin(angle * 13.0 + seedOffset * 1.5) * 9.5 + Math.cos(angle * 23.0) * 4.2;
      const ridgeRadius = (innerRadius + outerRadius) * 0.52 + spur;
      const benchJitter = Math.sin(angle * 19.0 - seedOffset) * 0.05;

      // Row 0: inner valley foot
      positions.push(cosA * innerRadius, -3.5, sinA * innerRadius);
      heightTs.push(0.0);

      // Row 1: lower foothill apron
      const r1 = THREE.MathUtils.lerp(innerRadius, ridgeRadius, 0.30) - spur * 0.35;
      positions.push(cosA * r1, h * (0.24 + benchJitter * 0.5), sinA * r1);
      heightTs.push(0.24);

      // Row 2: stratified limestone bench ledge
      const r2 = THREE.MathUtils.lerp(innerRadius, ridgeRadius, 0.56) + spur * 0.20;
      positions.push(cosA * r2, h * (0.50 + benchJitter), sinA * r2);
      heightTs.push(0.50);

      // Row 3: upper craggy shoulder
      const r3 = THREE.MathUtils.lerp(innerRadius, ridgeRadius, 0.82) - spur * 0.18;
      positions.push(cosA * r3, h * (0.78 - benchJitter * 0.6), sinA * r3);
      heightTs.push(0.78);

      // Row 4: sharp jagged summit ridgeline
      positions.push(cosA * ridgeRadius, h, sinA * ridgeRadius);
      heightTs.push(1.0);

      // Row 5: outer back foot
      positions.push(cosA * outerRadius, -5.0, sinA * outerRadius);
      heightTs.push(0.0);
    }

    // Winding order (a+r, b+r, a+r+1) guarantees inward-and-upward front-facing normals toward the arena!
    for (let i = 0; i < segments; i++) {
      const a = i * rowsPerSeg;
      const b = (i + 1) * rowsPerSeg;
      for (let r = 0; r < rowsPerSeg - 1; r++) {
        indices.push(a + r, b + r, a + r + 1);
        indices.push(b + r, b + r + 1, a + r + 1);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('aHeightT', new THREE.Float32BufferAttribute(heightTs, 1));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  getBiomePhase(): BiomePhase {
    return this.targetBiome;
  }

  setBiomePhase(phase: BiomePhase, instant = false): void {
    this.targetBiome = phase;
    if (instant) {
      this.applyPresetInstant(phase);
    }
  }

  setBloodMoonIntensity(intensity: number): void {
    this.bloodMoonOverride = THREE.MathUtils.clamp(intensity, 0, 1);
  }

  setShowcaseLighting(enabled: boolean): void {
    this.showcaseMode = enabled;
  }

  setLowQuality(enabled: boolean): void {
    if (this.lowQuality === enabled) return;
    this.lowQuality = enabled;
    const size = enabled ? 1024 : 2048;
    if (this.sunLight.shadow.mapSize.width !== size || this.sunLight.shadow.mapSize.height !== size) {
      this.sunLight.shadow.mapSize.set(size, size);
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
      this.sunLight.shadow.needsUpdate = true;
    }
  }

  getSunDirection(): THREE.Vector3 {
    return this.curSunDir;
  }

  getBloodMoonIntensity(): number {
    return this.curBloodMoon;
  }

  private applyPresetInstant(phase: BiomePhase): void {
    this.currentBiome = phase;
    const p = BIOME_PRESETS[phase];
    this.curZenith.copy(p.zenith);
    this.curMidSky.copy(p.midSky);
    this.curHorizon.copy(p.horizon);
    this.curCloudLit.copy(p.cloudLit);
    this.curCloudShadow.copy(p.cloudShadow);
    this.curSunDir.copy(p.sunDir);
    this.curSunColor.copy(p.sunColor);
    this.curShadowColor.copy(p.shadowColor);
    this.curRimColor.copy(p.rimColor);
    this.curFogColor.copy(p.fogColor);
    this.curFogNear = p.fogNear;
    this.curFogFar = p.fogFar;
    this.curSunIntensity = p.sunIntensity;
    this.curHemiSky.copy(p.hemiSky);
    this.curHemiGround.copy(p.hemiGround);
    this.curHemiIntensity = p.hemiIntensity;
    this.curFillColor.copy(p.fillColor);
    this.curFillIntensity = p.fillIntensity;
    this.curMountainNear.copy(p.mountainNear);
    this.curMountainFar.copy(p.mountainFar);
    this.curBloodMoon = Math.max(p.bloodMoonBase, this.bloodMoonOverride);
    this.syncUniformsAndLights(new THREE.Vector3(0, 0, 0));
  }

  private blendColor(
    cur: THREE.Color,
    a: THREE.Color,
    b: THREE.Color,
    bmWeight: number,
    rate: number,
  ): void {
    this.tmpColor.copy(a).lerp(b, bmWeight);
    cur.lerp(this.tmpColor, rate);
  }

  update(dt: number, focusPos: THREE.Vector3): void {
    const basePreset = this.showcaseMode ? BIOME_PRESETS.morning : BIOME_PRESETS[this.targetBiome];
    const bmPreset = BIOME_PRESETS.bloodmoon;
    const bmWeight = this.showcaseMode
      ? 0
      : Math.max(basePreset.bloodMoonBase, this.bloodMoonOverride);

    const rate = 1 - Math.exp(-Math.min(dt, 0.1) * 1.85);

    this.blendColor(this.curZenith, basePreset.zenith, bmPreset.zenith, bmWeight, rate);
    this.blendColor(this.curMidSky, basePreset.midSky, bmPreset.midSky, bmWeight, rate);
    this.blendColor(this.curHorizon, basePreset.horizon, bmPreset.horizon, bmWeight, rate);
    this.blendColor(this.curCloudLit, basePreset.cloudLit, bmPreset.cloudLit, bmWeight, rate);
    this.blendColor(this.curCloudShadow, basePreset.cloudShadow, bmPreset.cloudShadow, bmWeight, rate);
    this.blendColor(this.curSunColor, basePreset.sunColor, bmPreset.sunColor, bmWeight, rate);
    this.blendColor(this.curShadowColor, basePreset.shadowColor, bmPreset.shadowColor, bmWeight, rate);
    this.blendColor(this.curRimColor, basePreset.rimColor, bmPreset.rimColor, bmWeight, rate);
    this.blendColor(this.curFogColor, basePreset.fogColor, bmPreset.fogColor, bmWeight, rate);
    this.blendColor(this.curHemiSky, basePreset.hemiSky, bmPreset.hemiSky, bmWeight, rate);
    this.blendColor(this.curHemiGround, basePreset.hemiGround, bmPreset.hemiGround, bmWeight, rate);
    this.blendColor(this.curFillColor, basePreset.fillColor, bmPreset.fillColor, bmWeight, rate);
    this.blendColor(this.curMountainNear, basePreset.mountainNear, bmPreset.mountainNear, bmWeight, rate);
    this.blendColor(this.curMountainFar, basePreset.mountainFar, bmPreset.mountainFar, bmWeight, rate);

    const desiredSunDir = this.showcaseMode
      ? this.showcaseSunDir
      : this.tmpVec.copy(basePreset.sunDir).lerp(bmPreset.sunDir, bmWeight).normalize();
    this.curSunDir.lerp(desiredSunDir, rate).normalize();

    this.curFogNear = THREE.MathUtils.lerp(
      this.curFogNear,
      THREE.MathUtils.lerp(basePreset.fogNear, bmPreset.fogNear, bmWeight),
      rate,
    );
    this.curFogFar = THREE.MathUtils.lerp(
      this.curFogFar,
      THREE.MathUtils.lerp(basePreset.fogFar, bmPreset.fogFar, bmWeight),
      rate,
    );
    this.curSunIntensity = THREE.MathUtils.lerp(
      this.curSunIntensity,
      THREE.MathUtils.lerp(basePreset.sunIntensity, bmPreset.sunIntensity, bmWeight),
      rate,
    );
    this.curHemiIntensity = THREE.MathUtils.lerp(
      this.curHemiIntensity,
      THREE.MathUtils.lerp(basePreset.hemiIntensity, bmPreset.hemiIntensity, bmWeight),
      rate,
    );
    this.curFillIntensity = THREE.MathUtils.lerp(
      this.curFillIntensity,
      THREE.MathUtils.lerp(basePreset.fillIntensity, bmPreset.fillIntensity, bmWeight),
      rate,
    );
    this.curBloodMoon = THREE.MathUtils.lerp(this.curBloodMoon, bmWeight, rate);

    if (this.currentBiome !== this.targetBiome) {
      this.currentBiome = this.targetBiome;
    }

    this.syncUniformsAndLights(focusPos);
  }

  private syncUniformsAndLights(focusPos: THREE.Vector3): void {
    // Keep sky dome centered on camera/player area so horizon never clips camera.far (360)
    this.skyMesh.position.set(focusPos.x, 0, focusPos.z);
    // Subtle mountain parallax while keeping far peaks cleanly inside camera.far
    this.nearRidgeMesh.position.set(focusPos.x * 0.42, -3, focusPos.z * 0.42);
    this.farRidgeMesh.position.set(focusPos.x * 0.65, -5, focusPos.z * 0.65);

    // Sync shared BotW shader uniforms
    this.lighting.uSunDir.value.copy(this.curSunDir);
    this.lighting.uSunColor.value.copy(this.curSunColor);
    this.lighting.uShadowColor.value.copy(this.curShadowColor);
    this.lighting.uRimColor.value.copy(this.curRimColor);
    this.lighting.uFogColor.value.copy(this.curFogColor);
    this.lighting.uFogNear.value = this.curFogNear;
    this.lighting.uFogFar.value = this.curFogFar;
    this.lighting.uBloodMoon.value = this.curBloodMoon;

    // Keep live atmosphere snapshot scalars in sync for PostProcessingPipeline
    this.atmosphereSnapshot.fogNear = this.curFogNear;
    this.atmosphereSnapshot.fogFar = this.curFogFar;
    this.atmosphereSnapshot.bloodMoon = this.curBloodMoon;

    // Sync Three.js scene fog
    this.fog.color.copy(this.curFogColor);
    this.fog.near = this.curFogNear;
    this.fog.far = this.curFogFar;

    // Sync Three.js directional + hemi + fill lights
    this.sunLight.color.copy(this.curSunColor);
    this.sunLight.intensity = this.curSunIntensity;

    // Snap shadow camera target to reduce shadow-edge shimmer as player moves
    const snap = 0.5;
    const sx = Math.round(focusPos.x / snap) * snap;
    const sz = Math.round(focusPos.z / snap) * snap;
    this.sunLight.target.position.set(sx, focusPos.y, sz);
    this.sunLight.position.set(
      sx + this.curSunDir.x * 68,
      focusPos.y + this.curSunDir.y * 68,
      sz + this.curSunDir.z * 68,
    );
    this.sunLight.target.updateMatrixWorld();

    this.hemiLight.color.copy(this.curHemiSky);
    this.hemiLight.groundColor.copy(this.curHemiGround);
    this.hemiLight.intensity = this.curHemiIntensity;

    this.fillLight.color.copy(this.curFillColor);
    this.fillLight.intensity = this.curFillIntensity;
    this.fillLight.position.set(
      focusPos.x - this.curSunDir.x * 42,
      focusPos.y + 24,
      focusPos.z - this.curSunDir.z * 42,
    );
  }

  dispose(): void {
    if (this.sunLight.shadow.map) {
      this.sunLight.shadow.map.dispose();
      this.sunLight.shadow.map = null;
    }
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
    this.scene.remove(this.group);
    if (this.scene.fog === this.fog) {
      this.scene.fog = null;
    }
  }
}
