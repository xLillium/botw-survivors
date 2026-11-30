import * as THREE from 'three';
import { sampleGroundHeight } from './TerrainMath';
import type { BotWLightingUniforms } from './ToonShaders';
import { rng } from '../utils/rng';
import {
  ARCANE_RUNE_SDF_GLSL,
  createDepthSharedUniforms,
  DEPTH_FADE_GLSL,
  type DepthSharedUniforms,
  getSharedVfxAtlas,
  SHEIKAH_SDF_GLSL,
} from '../vfx/VfxAtlas';
import type { VfxLightPool } from '../vfx/VfxLightPool';

// ============================================================================
// Ambient Particles (Dust Motes, Sheikah Spawn Wisps, Blood Moon Ash & Embers)
// ============================================================================

const AMBIENT_MOTE_COUNT = 150;
const BLOOD_ASH_COUNT = 340;
const BLOOD_EMBER_COUNT = 200;
const SHEIKAH_WISP_COUNT = 32;
const BUTTERFLY_COUNT = 12;
const PUFF_POOL_SIZE = 140;
const GLINT_POOL_SIZE = 180;

const MOTE_VERT = /* glsl */ `
  attribute float aScale;
  attribute float aPhase;

  uniform float uTime;
  uniform float uPixelRatio;
  uniform vec3 uFocusPos;
  uniform vec2 uWindScroll;

  varying float vAlpha;

  void main() {
    // Wrap lazily inside a 50x14x50 volume around focusPos
    vec3 boxSize = vec3(50.0, 14.0, 50.0);
    vec3 drift = vec3(
      uWindScroll.x * 1.1 + sin(uTime * 0.7 + aPhase) * 1.4,
      sin(uTime * 0.9 + aPhase * 2.1) * 0.8 + uTime * 0.18,
      uWindScroll.y * 1.1 + cos(uTime * 0.65 + aPhase) * 1.4
    );
    vec3 rel = mod(position + drift - uFocusPos + boxSize * 0.5, boxSize) - boxSize * 0.5;
    vec3 worldPos = uFocusPos + rel;
    worldPos.y = max(worldPos.y, uFocusPos.y + 0.5);

    vec4 mvPos = modelViewMatrix * vec4(worldPos, 1.0);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = clamp((aScale * 120.0) / max(-mvPos.z, 1.0), 2.0, 7.5) * uPixelRatio;

    float twinkle = 0.55 + 0.45 * sin(uTime * 2.4 + aPhase * 5.0);
    float edgeFade = 1.0 - smoothstep(18.0, 25.0, length(rel.xz));
    vAlpha = twinkle * edgeFade * 0.44;
  }
`;

const MOTE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv);
    if (d > 0.5) discard;
    float glow = pow(max(1.0 - d * 2.0, 1e-4), 1.6);
    vec3 col = clamp(uColor, vec3(0.0), vec3(0.85));
    gl_FragColor = vec4(col, clamp(glow * vAlpha * uOpacity, 0.0, 0.85));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// Crisp floating obsidian/charcoal black ash flecks rising during Blood Moon (ref-013/14/15)
const ASH_VERT = /* glsl */ `
  attribute float aScale;
  attribute float aPhase;

  uniform float uTime;
  uniform float uPixelRatio;
  uniform vec3 uFocusPos;
  uniform vec2 uWindScroll;
  uniform float uBloodMoon;

  varying float vAlpha;
  varying float vRot;
  varying float vShapeSeed;

  void main() {
    float bmRamp = smoothstep(0.08, 0.42, uBloodMoon);
    vec3 boxSize = vec3(28.0, 13.0, 28.0);
    float speed = 1.45 + fract(aPhase * 1.37) * 1.45;
    vec3 rise = vec3(
      uWindScroll.x * 1.25 + sin(uTime * 1.6 + aPhase) * 1.35,
      uTime * speed,
      uWindScroll.y * 1.25 + cos(uTime * 1.3 + aPhase * 1.7) * 1.35
    );
    vec3 rel = mod(position + rise - uFocusPos + boxSize * 0.5, boxSize) - boxSize * 0.5;
    vec3 worldPos = uFocusPos + rel;
    worldPos.y = uFocusPos.y + mod(position.y + rise.y, 13.0) - 0.15;

    vec4 mvPos = modelViewMatrix * vec4(worldPos, 1.0);
    gl_Position = projectionMatrix * mvPos;
    // Larger iconic BotW rising black ash flakes (1.6x) clearly readable over Blood Moon ground & sky (ref-013/15)
    float baseSize = clamp((aScale * 490.0) / max(-mvPos.z, 1.0), 10.5, 30.0) * uPixelRatio;
    gl_PointSize = bmRamp > 0.001 ? baseSize : 0.0;

    float h = worldPos.y - uFocusPos.y;
    float hFade = smoothstep(0.0, 0.85, h) * (1.0 - smoothstep(9.5, 12.6, h));
    float edgeFade = 1.0 - smoothstep(11.0, 14.0, length(rel.xz));
    // Keep immediate hero silhouette uncluttered while filling the crimson air around combat
    float heroClear = mix(0.36, 1.0, smoothstep(1.0, 2.4, length(rel.xz)));
    vAlpha = hFade * edgeFade * heroClear * bmRamp;
    vRot = aPhase * 3.1 + uTime * (1.5 + fract(aPhase * 2.3) * 1.9);
    vShapeSeed = fract(aPhase * 4.71);
  }
`;

const ASH_FRAG = /* glsl */ `
  varying float vAlpha;
  varying float vRot;
  varying float vShapeSeed;

  void main() {
    if (vAlpha <= 0.005) discard;
    vec2 p = gl_PointCoord - vec2(0.5);
    float c = cos(vRot);
    float s = sin(vRot);
    vec2 rp = vec2(p.x * c - p.y * s, p.x * s + p.y * c);
    // Torn fluttering papery charred-obsidian ash flake silhouette
    float aspect = mix(1.22, 1.88, vShapeSeed);
    vec2 q = vec2(rp.x * aspect, rp.y + sin(rp.x * 5.4 + vShapeSeed * 6.283) * 0.065);
    float ang = dot(q, q) > 1e-8 ? atan(q.y, q.x) : 0.0;
    float dist = max(abs(q.x) * 0.78 + abs(q.y) * 0.54, length(q));
    float jagged = 0.45 + 0.08 * sin(ang * 3.0 + vShapeSeed * 6.283) + 0.038 * cos(ang * 5.0 - vShapeSeed * 4.1);
    if (dist > jagged) discard;

    float edge = 1.0 - smoothstep(jagged * 0.74, jagged, dist);
    // Razor-thin dark-crimson backlight edge so black ash flakes read unmistakably over dark crimson ground & sky!
    float backlightRim = smoothstep(jagged * 0.64, jagged * 0.94, dist);
    float emberSpark = smoothstep(jagged * 0.70, jagged * 0.96, dist) * step(0.84, vShapeSeed);
    vec3 ashCol = mix(vec3(0.005, 0.002, 0.006), vec3(0.32, 0.04, 0.05), backlightRim * 0.90);
    ashCol = mix(ashCol, vec3(0.92, 0.14, 0.08), emberSpark * 0.68);
    gl_FragColor = vec4(ashCol, clamp(edge * vAlpha * 0.96, 0.0, 0.96));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// Small piercing HDR crimson & white-hot Blood Moon ember sparks (ref-013/14/15)
const EMBER_VERT = /* glsl */ `
  attribute float aScale;
  attribute float aPhase;

  uniform float uTime;
  uniform float uPixelRatio;
  uniform vec3 uFocusPos;
  uniform vec2 uWindScroll;
  uniform float uBloodMoon;

  varying float vHeat;
  varying float vAlpha;

  void main() {
    float bmRamp = smoothstep(0.08, 0.48, uBloodMoon);
    vec3 boxSize = vec3(50.0, 17.0, 50.0);
    vec3 rise = vec3(
      uWindScroll.x * 1.7 + sin(uTime * 2.1 + aPhase) * 1.5,
      uTime * (2.3 + fract(aPhase) * 1.7),
      uWindScroll.y * 1.7 + cos(uTime * 1.8 + aPhase) * 1.5
    );
    vec3 rel = mod(position + rise - uFocusPos + boxSize * 0.5, boxSize) - boxSize * 0.5;
    vec3 worldPos = uFocusPos + rel;
    worldPos.y = uFocusPos.y + mod(position.y + rise.y, 17.0) - 0.4;

    vec4 mvPos = modelViewMatrix * vec4(worldPos, 1.0);
    gl_Position = projectionMatrix * mvPos;
    float baseSize = clamp((aScale * 170.0) / max(-mvPos.z, 1.0), 3.0, 10.5) * uPixelRatio;
    gl_PointSize = bmRamp > 0.001 ? baseSize : 0.0;

    vHeat = 0.5 + 0.5 * sin(uTime * 5.6 + aPhase * 8.0);
    float h = worldPos.y - uFocusPos.y;
    float hFade = smoothstep(0.0, 1.6, h) * (1.0 - smoothstep(12.5, 16.5, h));
    float heroClear = mix(0.42, 1.0, smoothstep(1.4, 4.2, length(rel.xz)));
    vAlpha = hFade * heroClear * (0.72 + 0.28 * vHeat) * bmRamp;
  }
`;

const EMBER_FRAG = /* glsl */ `
  varying float vHeat;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.005) discard;
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv);
    if (d > 0.5) discard;
    float core = pow(max(1.0 - d * 2.0, 1e-4), 1.8);
    // HDR crimson-scarlet outer spark to white-hot rose core (exceeds 1.08 bloom cleanly)
    vec3 col = mix(vec3(2.8, 0.28, 0.18), vec3(3.8, 2.35, 2.05), smoothstep(0.28, 0.92, core * (0.65 + 0.35 * vHeat)));
    col = clamp(col, vec3(0.0), vec3(5.0));
    gl_FragColor = vec4(col, clamp(core * vAlpha * 0.94, 0.0, 1.0));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const WIND_RIBBON_COUNT = 14;
const WIND_RIBBON_SEGS = 14;

const WIND_RIBBON_VERT = /* glsl */ `
  attribute float aRibbonAlpha;
  varying vec2 vUv;
  varying float vRibbonAlpha;

  void main() {
    vUv = uv;
    vRibbonAlpha = aRibbonAlpha;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Graceful painterly BotW wind gusts with flow-eroded alpha, soft depth fade & sub-bloom cream-sage tint
const WIND_RIBBON_FRAG = /* glsl */ `
  ${DEPTH_FADE_GLSL}
  uniform sampler2D uNoiseTex;
  uniform float uTime;
  uniform float uBloodMoon;
  varying vec2 vUv;
  varying float vRibbonAlpha;

  void main() {
    float along = sin(clamp(vUv.x, 0.0, 1.0) * 3.14159265);
    float acrossDist = abs(vUv.y * 2.0 - 1.0);
    vec4 n = texture2D(uNoiseTex, vec2(vUv.x * 1.85 - uTime * 0.42, vUv.y * 0.72 + 0.15));
    // Softly flow-eroded painterly brush edge (never a hard 1px wire!)
    float across = 1.0 - smoothstep(0.18, 0.96, acrossDist + (0.48 - n.g) * 0.34);
    float wispBreakup = smoothstep(0.22, 0.78, n.r * 0.45 + n.g * 0.55);
    float depthSoft = smoothstep(0.0, 0.95, getSceneDepthDiff());

    float alpha = pow(max(0.0001, along), 1.65) * across * mix(0.45, 1.0, wispBreakup) * depthSoft * vRibbonAlpha;
    if (alpha < 0.008) discard;

    // Gentle sub-bloom cream-sage tint in daytime; smoky rose-ash tint under Blood Moon
    vec3 dayCol = mix(vec3(0.74, 0.83, 0.70), vec3(0.88, 0.91, 0.80), across * 0.8);
    vec3 bmCol  = mix(vec3(0.56, 0.12, 0.18), vec3(0.78, 0.22, 0.28), across * 0.8);
    vec3 col = clamp(mix(dayCol, bmCol, uBloodMoon), vec3(0.0), vec3(0.92));

    gl_FragColor = vec4(col, clamp(alpha * mix(0.24, 0.18, uBloodMoon), 0.0, 0.34));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const LEVELUP_BEAM_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

// Volumetric-style 4-tier plasma column + counter-rotating double-helix filaments
// Adapted from glsl-studies/vfx_palette/lib/06_arcane_channeling_beam.glsl (ref-005)
const LEVELUP_BEAM_FRAG = /* glsl */ `
  ${DEPTH_FADE_GLSL}
  uniform float uProgress;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec3 N = normalize(vWorldNormal + vec3(1e-5));
    vec3 V = normalize(cameraPosition - vWorldPos + vec3(1e-5));
    float ndotv = abs(dot(N, V));
    float dAxis = clamp(1.0 - ndotv, 0.0, 1.0);

    // 4-tier analytical plasma falloff across cylinder profile
    float core   = exp(-dAxis * dAxis / 0.035);
    float inner  = exp(-dAxis * dAxis / 0.14);
    float sheath = exp(-dAxis / 0.36);

    // Counter-rotating double-helix light filaments wrapping the blessing column
    float theta = vUv.x * 6.2831853;
    float h1 = abs(sin(theta * 2.0 - vUv.y * 16.0 + uTime * 7.8));
    float h2 = abs(sin(theta * 2.0 + vUv.y * 12.5 - uTime * 6.0 + 1.57));
    float strand1 = exp(-h1 * h1 * 18.0) * smoothstep(0.05, 0.38, ndotv);
    float strand2 = exp(-h2 * h2 * 16.0) * smoothstep(0.05, 0.38, ndotv);

    float flow = 0.84 + 0.16 * sin(vUv.y * 22.0 - uTime * 11.0);
    // Gently relieve lower hero-body overlap so Kael stays cleanly readable inside the blessing column
    float heroClear = mix(0.28, 1.0, smoothstep(0.06, 0.24, vUv.y));
    float vFade = smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(0.48, 1.0, vUv.y));
    float env = sin(clamp(uProgress, 0.0, 1.0) * 3.14159265);
    float depthSoft = smoothstep(0.0, 0.90, getSceneDepthDiff());

    vec3 colCyan = vec3(0.12, 1.05, 1.55);
    vec3 colGold = vec3(1.55, 1.24, 0.42);
    vec3 colWhite = vec3(1.85, 1.80, 1.60);

    vec3 beamCol = colWhite * (core * 0.45 + strand1 * strand2 * 0.85)
                 + colCyan  * (inner * 0.44 + sheath * 0.22 + strand1 * 1.15)
                 + colGold  * (strand2 * 1.20 + inner * smoothstep(0.15, 0.72, vUv.y) * 0.40);
    beamCol *= flow * heroClear;

    float alpha = (sheath * 0.18 + inner * 0.20 + strand1 * 0.34 + strand2 * 0.32) * vFade * env * depthSoft * heroClear;
    if (alpha < 0.01) discard;

    gl_FragColor = vec4(clamp(beamCol, vec3(0.0), vec3(1.65)), clamp(alpha, 0.0, 0.50));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const LEVELUP_RING_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const LEVELUP_RING_FRAG = /* glsl */ `
  ${SHEIKAH_SDF_GLSL}
  ${ARCANE_RUNE_SDF_GLSL}
  uniform float uProgress;
  uniform float uTime;
  uniform float uTintFlip;
  varying vec2 vUv;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    // Evaluate sigil (uses fwidth(p) inside vfxEvalSheikahSigil) BEFORE any spatial discard
    vec2 sigil = vfxEvalSheikahSigil(p, uTime * (1.0 - 2.0 * uTintFlip));
    if (r > 0.99) discard;

    float env = sin(clamp(uProgress, 0.0, 1.0) * 3.14159265);
    // Clear inner center window around hero's feet so stacked rune rings frame Kael cleanly
    float centerRelief = smoothstep(0.20, 0.48, r);
    float hex = glowLine(sdPolygon(p, 0.62, 6.0), 34.0);

    float intensity = clamp((sigil.x * 0.95 + sigil.y * 0.45 + hex * 0.35) * centerRelief, 0.0, 1.2) * env;
    if (intensity < 0.015) discard;

    vec3 cCyan = vec3(0.14, 1.15, 1.65);
    vec3 cGold = vec3(1.65, 1.32, 0.44);
    vec3 col = clamp(mix(cCyan, cGold, uTintFlip) * intensity, vec3(0.0), vec3(1.45));
    gl_FragColor = vec4(col, clamp(intensity * 0.66, 0.0, 0.66));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// Subtle rising cyan Sheikah calligraphic spark streaks around the central spawn pad (ref-006)
const WISP_VERT = /* glsl */ `
  attribute float aScale;
  attribute float aPhase;

  uniform float uTime;
  uniform float uPixelRatio;

  varying float vAlpha;
  varying float vHeightT;
  varying float vTilt;

  void main() {
    float cycle = fract(aPhase * 0.15915 + uTime * (0.26 + fract(aPhase * 1.73) * 0.16));
    float baseAngle = dot(position.xz, position.xz) > 1e-8 ? atan(position.z, position.x) : 0.0;
    float swirlAngle = baseAngle + uTime * 0.42 + cycle * 1.15;
    float radius = length(position.xz) + sin(uTime * 2.1 + aPhase) * 0.15;
    vec3 worldPos = vec3(
      cos(swirlAngle) * radius,
      0.08 + cycle * 3.15,
      sin(swirlAngle) * radius
    );

    vec4 mvPos = modelViewMatrix * vec4(worldPos, 1.0);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = clamp((aScale * 185.0) / max(-mvPos.z, 1.0), 4.0, 12.0) * uPixelRatio;

    vHeightT = cycle;
    vTilt = sin(uTime * 2.4 + aPhase) * 0.35;
    float fadeIn = smoothstep(0.0, 0.16, cycle);
    float fadeOut = 1.0 - smoothstep(0.55, 1.0, cycle);
    float shimmer = 0.72 + 0.28 * sin(uTime * 5.6 + aPhase * 6.0);
    vAlpha = fadeIn * fadeOut * shimmer;
  }
`;

const WISP_FRAG = /* glsl */ `
  uniform float uBloodMoon;
  varying float vAlpha;
  varying float vHeightT;
  varying float vTilt;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    // Curved rising calligraphic Sheikah wisp tail
    float curveX = uv.x - sin((uv.y + 0.5) * 3.14159) * 0.14 * vTilt;
    vec2 st = vec2(curveX * 2.3, uv.y * 0.85);
    float d = length(st);
    if (d > 0.5) discard;
    float core = pow(max(1.0 - d * 2.0, 1e-4), 1.55);

    vec3 dayCyan = mix(vec3(0.04, 1.55, 2.55), vec3(0.72, 2.45, 3.1), smoothstep(0.45, 0.96, core));
    vec3 bmCyan = mix(vec3(0.22, 1.45, 2.45), vec3(0.95, 2.15, 2.9), smoothstep(0.45, 0.96, core));
    vec3 col = clamp(mix(dayCyan, bmCyan, uBloodMoon * 0.45), vec3(0.0), vec3(4.5));
    float alpha = clamp(core * vAlpha * 0.90, 0.0, 1.0);
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// ============================================================================
// Fluttering Stylized Hyrule Butterflies (GPU Wing-Flap InstancedMesh)
// ============================================================================

const BUTTERFLY_VERT = /* glsl */ `
  attribute vec3 aWingColor;
  attribute float aFlapPhase;

  uniform float uTime;

  varying vec3 vColor;
  varying vec2 vWingUv;

  void main() {
    vColor = aWingColor;
    // Normalized wing-local coordinates for subtle painterly spot markings
    vWingUv = vec2(clamp(abs(position.x) / 0.22, 0.0, 1.0), clamp((position.z + 0.20) / 0.34, 0.0, 1.0));
    vec3 pos = position;

    // Hinge left/right wing vertices around x = 0 spine
    float flap = sin(uTime * 14.5 + aFlapPhase) * 0.95;
    float s = sin(flap);
    float c = cos(flap);
    float side = sign(pos.x);
    float ax = abs(pos.x);
    pos.x = side * (ax * c);
    pos.y += ax * s;

    vec4 wp = modelMatrix * instanceMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const BUTTERFLY_FRAG = /* glsl */ `
  uniform float uBloodMoon;
  varying vec3 vColor;
  varying vec2 vWingUv;

  void main() {
    // Subtle low-contrast painterly wingtip margin, forewing/hindwing eye-spots & fine vein
    float tipBorder = smoothstep(0.68, 0.96, vWingUv.x);
    float spotFore = 1.0 - smoothstep(0.09, 0.18, length(vWingUv - vec2(0.58, 0.66)));
    float spotHind = 1.0 - smoothstep(0.07, 0.14, length(vWingUv - vec2(0.40, 0.28)));
    float vein = 1.0 - smoothstep(0.02, 0.06, abs(vWingUv.y - 0.50 - vWingUv.x * 0.12));

    vec3 wingCol = mix(vColor, vColor * vec3(0.58, 0.54, 0.48), tipBorder * 0.58 + vein * 0.16);
    wingCol = mix(wingCol, vColor * vec3(1.18, 1.12, 0.96), clamp(spotFore * 0.55 + spotHind * 0.45, 0.0, 0.65));

    vec3 col = mix(wingCol, wingCol * vec3(0.75, 0.34, 0.42), uBloodMoon * 0.65);
    float alpha = mix(0.62, 0.22, uBloodMoon);
    gl_FragColor = vec4(clamp(col * 0.78, vec3(0.0), vec3(0.85)), alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function buildButterflyGeometry(): THREE.BufferGeometry {
  // Two graceful angled butterfly wings (4 triangles)
  const positions = new Float32Array([
    // Left forewing
    0, 0, -0.02, -0.22, 0.02, 0.14, -0.18, 0.0, -0.10,
    // Left hindwing
    0, 0, -0.02, -0.15, -0.01, -0.12, -0.07, -0.01, -0.20,
    // Right forewing
    0, 0, -0.02, 0.18, 0.0, -0.10, 0.22, 0.02, 0.14,
    // Right hindwing
    0, 0, -0.02, 0.07, -0.01, -0.20, 0.15, -0.01, -0.12,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  return geo;
}

// ============================================================================
// Gameplay Burst Particle Pools (Soft Radial Puffs + 4-Point HDR Star-Glints)
// Baked ONCE at init into crisp CanvasTextures; ZERO chunky flat hex polygons!
// ============================================================================

const BILLBOARD_BURST_VERT = /* glsl */ `
  attribute vec4 aInstPosScale;
  attribute vec4 aInstColorAlpha;
  attribute float aInstRot;

  varying vec2 vUv;
  varying vec4 vColorAlpha;

  void main() {
    vUv = uv;
    vColorAlpha = aInstColorAlpha;

    vec4 mvCenter = modelViewMatrix * vec4(aInstPosScale.xyz, 1.0);
    float c = cos(aInstRot);
    float s = sin(aInstRot);
    vec2 scaled = position.xy * aInstPosScale.w;
    mvCenter.xy += vec2(scaled.x * c - scaled.y * s, scaled.x * s + scaled.y * c);
    gl_Position = projectionMatrix * mvCenter;
  }
`;

const BILLBOARD_PUFF_FRAG = /* glsl */ `
  ${DEPTH_FADE_GLSL}
  uniform sampler2D uMap;

  varying vec2 vUv;
  varying vec4 vColorAlpha;

  void main() {
    vec4 tex = texture2D(uMap, vUv);
    float depthSoft = smoothstep(0.0, 0.72, getSceneDepthDiff());
    float alpha = clamp(tex.a * vColorAlpha.a * depthSoft, 0.0, 0.92);
    if (alpha <= 0.004) discard;
    // Top-lit painterly smoke shading (tex.r) with slightly darker outer rim
    vec3 shaded = vColorAlpha.rgb * mix(0.76, 1.10, tex.r);
    vec3 col = clamp(shaded, vec3(0.0), vec3(0.95));
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const BILLBOARD_GLINT_FRAG = /* glsl */ `
  uniform sampler2D uMap;

  varying vec2 vUv;
  varying vec4 vColorAlpha;

  void main() {
    vec4 tex = texture2D(uMap, vUv);
    float alpha = clamp(tex.a * vColorAlpha.a, 0.0, 1.0);
    if (alpha <= 0.004) discard;
    // Selective HDR luminance boost for crisp star-glint combat sparks under Bloom
    vec3 col = clamp(tex.rgb * vColorAlpha.rgb * 1.65, vec3(0.0), vec3(5.5));
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// Pre-allocated color constants (zero CSS string parsing or allocations in combat spawn paths)
const COL_WHITE = new THREE.Color('#ffffff');
const COL_DUST_A = new THREE.Color('#f4ebd4');
const COL_DUST_B = new THREE.Color('#d5e6b8');
const COL_SMOKE_BASE = new THREE.Color('#3d2557');
const COL_POP_GOLD = new THREE.Color('#fff6a8');
const COL_POP_CYAN = new THREE.Color('#7ef2ff');
const COL_LVL_CYAN = new THREE.Color('#5cf2ff');
const COL_LVL_GOLD = new THREE.Color('#ffe66d');
const COL_LVL_CREAM = new THREE.Color('#fff8d4');

interface BurstParticle {
  active: boolean;
  age: number;
  life: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  gravity: number;
  drag: number;
  startScale: number;
  endScale: number;
  peakAlpha: number;
  rotY: number;
  rotZ: number;
  spin: number;
  color: THREE.Color;
  spiralSpeed: number;
  spiralCenterX: number;
  spiralCenterZ: number;
  spiralRadius: number;
}

interface ButterflyAgent {
  anchorX: number;
  anchorZ: number;
  orbitR: number;
  speed: number;
  phase: number;
  heightOffset: number;
}

interface WindRibbon {
  offsetX: number;
  offsetZ: number;
  baseY: number;
  length: number;
  halfWidth: number;
  speed: number;
  phase: number;
  curlAmp: number;
  alpha: number;
}

export class WorldParticles {
  readonly group = new THREE.Group();
  private readonly scene: THREE.Scene;
  private readonly lighting: BotWLightingUniforms;
  private readonly lightPool?: VfxLightPool;
  private readonly onShockwave?: (pos: THREE.Vector3, strength?: number, duration?: number) => void;

  private readonly motePoints: THREE.Points;
  private readonly moteMat: THREE.ShaderMaterial;
  private readonly ashPoints: THREE.Points;
  private readonly ashMat: THREE.ShaderMaterial;
  private readonly emberPoints: THREE.Points;
  private readonly emberMat: THREE.ShaderMaterial;
  private readonly wispPoints: THREE.Points;
  private readonly wispMat: THREE.ShaderMaterial;

  // Signature Hyrule Wind Streamlines (1 dynamic batched ribbon mesh!)
  private readonly windRibbonGeo: THREE.BufferGeometry;
  private readonly windRibbonMat: THREE.ShaderMaterial;
  private readonly windRibbonMesh: THREE.Mesh;
  private readonly windRibbonPosArr: Float32Array;
  private readonly windRibbonAlphaArr: Float32Array;
  private readonly windRibbonPosAttr: THREE.BufferAttribute;
  private readonly windRibbonAlphaAttr: THREE.BufferAttribute;
  private readonly windRibbons: WindRibbon[] = [];

  // Towering Shrine Blessing Level-Up Pillar + 2 counter-rotating SDF Sheikah rune rings
  private readonly lvlBeamMesh: THREE.Mesh;
  private readonly lvlBeamMat: THREE.ShaderMaterial;
  private readonly lvlRingAMesh: THREE.Mesh;
  private readonly lvlRingAMat: THREE.ShaderMaterial;
  private readonly lvlRingBMesh: THREE.Mesh;
  private readonly lvlRingBMat: THREE.ShaderMaterial;
  private lvlAge = -1;
  private readonly lvlDur = 1.15;
  private readonly lvlPos = new THREE.Vector3();

  private readonly butterflyMesh: THREE.InstancedMesh;
  private readonly butterflyMat: THREE.ShaderMaterial;
  private readonly butterflies: ButterflyAgent[] = [];

  // Soft painterly puff billboard pool (footsteps & monster death clouds)
  private readonly puffMat: THREE.ShaderMaterial;
  private readonly puffMesh: THREE.InstancedMesh;
  private readonly puffPosScale: Float32Array;
  private readonly puffColorAlpha: Float32Array;
  private readonly puffRot: Float32Array;
  private readonly puffPosScaleAttr: THREE.InstancedBufferAttribute;
  private readonly puffColorAlphaAttr: THREE.InstancedBufferAttribute;
  private readonly puffRotAttr: THREE.InstancedBufferAttribute;
  private readonly puffPool: BurstParticle[] = [];
  private puffCursor = 0;

  // Crisp 4-point HDR star-glint billboard pool
  private readonly glintMat: THREE.ShaderMaterial;
  private readonly glintMesh: THREE.InstancedMesh;
  private readonly glintPosScale: Float32Array;
  private readonly glintColorAlpha: Float32Array;
  private readonly glintRot: Float32Array;
  private readonly glintPosScaleAttr: THREE.InstancedBufferAttribute;
  private readonly glintColorAlphaAttr: THREE.InstancedBufferAttribute;
  private readonly glintRotAttr: THREE.InstancedBufferAttribute;
  private readonly glintPool: BurstParticle[] = [];
  private glintCursor = 0;

  private readonly uFocusPos = { value: new THREE.Vector3(0, 0, 0) };
  private readonly uPixelRatio = {
    value: Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2),
  };
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();

  constructor(
    scene: THREE.Scene,
    lighting: BotWLightingUniforms,
    depthUniforms: DepthSharedUniforms = createDepthSharedUniforms(),
    lightPool?: VfxLightPool,
    onShockwave?: (pos: THREE.Vector3, strength?: number, duration?: number) => void,
  ) {
    this.scene = scene;
    this.lighting = lighting;
    this.lightPool = lightPool;
    this.onShockwave = onShockwave;
    this.group.name = 'WorldParticles';
    const atlas = getSharedVfxAtlas();

    // 1. Floating Golden Sunlit Dust Motes
    const moteGeo = new THREE.BufferGeometry();
    const motePos = new Float32Array(AMBIENT_MOTE_COUNT * 3);
    const moteScales = new Float32Array(AMBIENT_MOTE_COUNT);
    const motePhases = new Float32Array(AMBIENT_MOTE_COUNT);
    for (let i = 0; i < AMBIENT_MOTE_COUNT; i++) {
      motePos[i * 3 + 0] = (rng() - 0.5) * 50;
      motePos[i * 3 + 1] = rng() * 14;
      motePos[i * 3 + 2] = (rng() - 0.5) * 50;
      moteScales[i] = 0.45 + rng() * 0.65;
      motePhases[i] = rng() * Math.PI * 2;
    }
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
    moteGeo.setAttribute('aScale', new THREE.BufferAttribute(moteScales, 1));
    moteGeo.setAttribute('aPhase', new THREE.BufferAttribute(motePhases, 1));

    this.moteMat = new THREE.ShaderMaterial({
      vertexShader: MOTE_VERT,
      fragmentShader: MOTE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      uniforms: {
        uTime: lighting.uTime,
        uPixelRatio: this.uPixelRatio,
        uFocusPos: this.uFocusPos,
        uWindScroll: lighting.uWindScroll,
        uColor: { value: new THREE.Color('#d4ceb0') },
        uOpacity: { value: 0.34 },
      },
    });
    this.motePoints = new THREE.Points(moteGeo, this.moteMat);
    this.motePoints.frustumCulled = false;
    this.group.add(this.motePoints);

    // 2. Rising Blood Moon Black Ash Flecks (ref-013/14/15 obsidian ash against crimson haze)
    const ashGeo = new THREE.BufferGeometry();
    const ashPos = new Float32Array(BLOOD_ASH_COUNT * 3);
    const ashScales = new Float32Array(BLOOD_ASH_COUNT);
    const ashPhases = new Float32Array(BLOOD_ASH_COUNT);
    for (let i = 0; i < BLOOD_ASH_COUNT; i++) {
      ashPos[i * 3 + 0] = (rng() - 0.5) * 28;
      ashPos[i * 3 + 1] = rng() * 13;
      ashPos[i * 3 + 2] = (rng() - 0.5) * 28;
      ashScales[i] = 0.72 + rng() * 0.95;
      ashPhases[i] = rng() * Math.PI * 2;
    }
    ashGeo.setAttribute('position', new THREE.BufferAttribute(ashPos, 3));
    ashGeo.setAttribute('aScale', new THREE.BufferAttribute(ashScales, 1));
    ashGeo.setAttribute('aPhase', new THREE.BufferAttribute(ashPhases, 1));

    this.ashMat = new THREE.ShaderMaterial({
      vertexShader: ASH_VERT,
      fragmentShader: ASH_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      uniforms: {
        uTime: lighting.uTime,
        uPixelRatio: this.uPixelRatio,
        uFocusPos: this.uFocusPos,
        uWindScroll: lighting.uWindScroll,
        uBloodMoon: lighting.uBloodMoon,
      },
    });
    this.ashPoints = new THREE.Points(ashGeo, this.ashMat);
    this.ashPoints.frustumCulled = false;
    this.ashPoints.renderOrder = 3;
    this.ashPoints.visible = false;
    this.group.add(this.ashPoints);

    // 3. Rising Blood Moon HDR Crimson & White-Hot Ember Sparks (ref-013/14/15)
    const emberGeo = new THREE.BufferGeometry();
    const emberPos = new Float32Array(BLOOD_EMBER_COUNT * 3);
    const emberScales = new Float32Array(BLOOD_EMBER_COUNT);
    const emberPhases = new Float32Array(BLOOD_EMBER_COUNT);
    for (let i = 0; i < BLOOD_EMBER_COUNT; i++) {
      emberPos[i * 3 + 0] = (rng() - 0.5) * 50;
      emberPos[i * 3 + 1] = rng() * 17;
      emberPos[i * 3 + 2] = (rng() - 0.5) * 50;
      emberScales[i] = 0.55 + rng() * 0.95;
      emberPhases[i] = rng() * Math.PI * 2;
    }
    emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPos, 3));
    emberGeo.setAttribute('aScale', new THREE.BufferAttribute(emberScales, 1));
    emberGeo.setAttribute('aPhase', new THREE.BufferAttribute(emberPhases, 1));

    this.emberMat = new THREE.ShaderMaterial({
      vertexShader: EMBER_VERT,
      fragmentShader: EMBER_FRAG,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: lighting.uTime,
        uPixelRatio: this.uPixelRatio,
        uFocusPos: this.uFocusPos,
        uWindScroll: lighting.uWindScroll,
        uBloodMoon: lighting.uBloodMoon,
      },
    });
    this.emberPoints = new THREE.Points(emberGeo, this.emberMat);
    this.emberPoints.frustumCulled = false;
    this.emberPoints.renderOrder = 4;
    this.emberPoints.visible = false;
    this.group.add(this.emberPoints);

    // 4. Localized Rising Cyan Sheikah Spark Wisps around the Spawn Circle (ref-006)
    const wispGeo = new THREE.BufferGeometry();
    const wispPos = new Float32Array(SHEIKAH_WISP_COUNT * 3);
    const wispScales = new Float32Array(SHEIKAH_WISP_COUNT);
    const wispPhases = new Float32Array(SHEIKAH_WISP_COUNT);
    for (let i = 0; i < SHEIKAH_WISP_COUNT; i++) {
      const a = (i / SHEIKAH_WISP_COUNT) * Math.PI * 2 + rng() * 0.25;
      const r = 2.05 + rng() * 1.18;
      wispPos[i * 3 + 0] = Math.cos(a) * r;
      wispPos[i * 3 + 1] = 0.1;
      wispPos[i * 3 + 2] = Math.sin(a) * r;
      wispScales[i] = 0.55 + rng() * 0.65;
      wispPhases[i] = rng() * Math.PI * 2;
    }
    wispGeo.setAttribute('position', new THREE.BufferAttribute(wispPos, 3));
    wispGeo.setAttribute('aScale', new THREE.BufferAttribute(wispScales, 1));
    wispGeo.setAttribute('aPhase', new THREE.BufferAttribute(wispPhases, 1));

    this.wispMat = new THREE.ShaderMaterial({
      vertexShader: WISP_VERT,
      fragmentShader: WISP_FRAG,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: lighting.uTime,
        uPixelRatio: this.uPixelRatio,
        uBloodMoon: lighting.uBloodMoon,
      },
    });
    this.wispPoints = new THREE.Points(wispGeo, this.wispMat);
    this.wispPoints.frustumCulled = false;
    this.wispPoints.renderOrder = 2;
    this.group.add(this.wispPoints);

    // 3. Soft Muted Hyrule Meadow Moths / Butterflies (strictly low-contrast decor)
    const bGeo = buildButterflyGeometry();
    const bColors = new Float32Array(BUTTERFLY_COUNT * 3);
    const bPhases = new Float32Array(BUTTERFLY_COUNT);
    const bPalette = [
      new THREE.Color('#c8c1a4'), // Soft muted cream
      new THREE.Color('#a4ab86'), // Warm meadow sage
      new THREE.Color('#bfb38e'), // Soft pale parchment
      new THREE.Color('#9ea688'), // Muted olive-cream
    ];

    for (let i = 0; i < BUTTERFLY_COUNT; i++) {
      const a = (i / BUTTERFLY_COUNT) * Math.PI * 2;
      const dist = 10 + (i % 6) * 5.0;
      this.butterflies.push({
        anchorX: Math.cos(a) * dist,
        anchorZ: Math.sin(a) * dist,
        orbitR: 2.2 + (i % 4) * 1.3,
        speed: 0.55 + (i % 5) * 0.14,
        phase: i * 1.37,
        heightOffset: 1.0 + (i % 4) * 0.45,
      });
      const col = bPalette[i % bPalette.length];
      bColors[i * 3 + 0] = col.r;
      bColors[i * 3 + 1] = col.g;
      bColors[i * 3 + 2] = col.b;
      bPhases[i] = i * 2.13;
    }
    bGeo.setAttribute('aWingColor', new THREE.InstancedBufferAttribute(bColors, 3));
    bGeo.setAttribute('aFlapPhase', new THREE.InstancedBufferAttribute(bPhases, 1));

    this.butterflyMat = new THREE.ShaderMaterial({
      vertexShader: BUTTERFLY_VERT,
      fragmentShader: BUTTERFLY_FRAG,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: lighting.uTime,
        uBloodMoon: lighting.uBloodMoon,
      },
    });
    this.butterflyMesh = new THREE.InstancedMesh(bGeo, this.butterflyMat, BUTTERFLY_COUNT);
    this.butterflyMesh.frustumCulled = false;
    this.group.add(this.butterflyMesh);

    // 4a. Soft Painterly Puff Billboard Pool (Depth-softened via VfxAtlas.smokePuff + tDepth)
    const puffGeo = new THREE.PlaneGeometry(1, 1);
    this.puffPosScale = new Float32Array(PUFF_POOL_SIZE * 4);
    this.puffColorAlpha = new Float32Array(PUFF_POOL_SIZE * 4);
    this.puffRot = new Float32Array(PUFF_POOL_SIZE);
    this.puffPosScaleAttr = new THREE.InstancedBufferAttribute(this.puffPosScale, 4);
    this.puffColorAlphaAttr = new THREE.InstancedBufferAttribute(this.puffColorAlpha, 4);
    this.puffRotAttr = new THREE.InstancedBufferAttribute(this.puffRot, 1);
    this.puffPosScaleAttr.setUsage(THREE.DynamicDrawUsage);
    this.puffColorAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    this.puffRotAttr.setUsage(THREE.DynamicDrawUsage);
    puffGeo.setAttribute('aInstPosScale', this.puffPosScaleAttr);
    puffGeo.setAttribute('aInstColorAlpha', this.puffColorAlphaAttr);
    puffGeo.setAttribute('aInstRot', this.puffRotAttr);

    this.puffMat = new THREE.ShaderMaterial({
      vertexShader: BILLBOARD_BURST_VERT,
      fragmentShader: BILLBOARD_PUFF_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      uniforms: {
        uMap: { value: atlas.smokePuff },
        tDepth: depthUniforms.tDepth,
        uResolution: depthUniforms.uResolution,
        uCameraNear: depthUniforms.uCameraNear,
        uCameraFar: depthUniforms.uCameraFar,
        uHasDepth: depthUniforms.uHasDepth,
      },
    });
    this.puffMesh = new THREE.InstancedMesh(puffGeo, this.puffMat, PUFF_POOL_SIZE);
    this.puffMesh.name = 'InstancedBurstPuffs';
    this.puffMesh.frustumCulled = false;
    this.puffMesh.renderOrder = 4;
    this.puffMesh.count = 0;
    this.puffMesh.visible = false;
    this.group.add(this.puffMesh);

    for (let i = 0; i < PUFF_POOL_SIZE; i++) {
      this.puffPool.push(this.createEmptyBurstParticle());
    }

    // 4b. Crisp 4-Point HDR Star-Glint Billboard Pool (shared VfxAtlas.starGlint)
    const glintGeo = new THREE.PlaneGeometry(1, 1);
    this.glintPosScale = new Float32Array(GLINT_POOL_SIZE * 4);
    this.glintColorAlpha = new Float32Array(GLINT_POOL_SIZE * 4);
    this.glintRot = new Float32Array(GLINT_POOL_SIZE);
    this.glintPosScaleAttr = new THREE.InstancedBufferAttribute(this.glintPosScale, 4);
    this.glintColorAlphaAttr = new THREE.InstancedBufferAttribute(this.glintColorAlpha, 4);
    this.glintRotAttr = new THREE.InstancedBufferAttribute(this.glintRot, 1);
    this.glintPosScaleAttr.setUsage(THREE.DynamicDrawUsage);
    this.glintColorAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    this.glintRotAttr.setUsage(THREE.DynamicDrawUsage);
    glintGeo.setAttribute('aInstPosScale', this.glintPosScaleAttr);
    glintGeo.setAttribute('aInstColorAlpha', this.glintColorAlphaAttr);
    glintGeo.setAttribute('aInstRot', this.glintRotAttr);

    this.glintMat = new THREE.ShaderMaterial({
      vertexShader: BILLBOARD_BURST_VERT,
      fragmentShader: BILLBOARD_GLINT_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      uniforms: {
        uMap: { value: atlas.starGlint },
      },
    });
    this.glintMesh = new THREE.InstancedMesh(glintGeo, this.glintMat, GLINT_POOL_SIZE);
    this.glintMesh.name = 'InstancedBurstGlints';
    this.glintMesh.frustumCulled = false;
    this.glintMesh.renderOrder = 5;
    this.glintMesh.count = 0;
    this.glintMesh.visible = false;
    this.group.add(this.glintMesh);

    for (let i = 0; i < GLINT_POOL_SIZE; i++) {
      this.glintPool.push(this.createEmptyBurstParticle());
    }

    // 5. Signature Hyrule Painted Wind Streamlines (14 ribbons in 1 batched BufferGeometry)
    const totalRibbonVerts = WIND_RIBBON_COUNT * WIND_RIBBON_SEGS * 2;
    this.windRibbonPosArr = new Float32Array(totalRibbonVerts * 3);
    this.windRibbonAlphaArr = new Float32Array(totalRibbonVerts);
    const windUvs = new Float32Array(totalRibbonVerts * 2);
    const windIndices: number[] = [];

    for (let r = 0; r < WIND_RIBBON_COUNT; r++) {
      const baseV = r * WIND_RIBBON_SEGS * 2;
      for (let s = 0; s < WIND_RIBBON_SEGS; s++) {
        const u = s / (WIND_RIBBON_SEGS - 1);
        const v0 = baseV + s * 2;
        windUvs[v0 * 2] = u;
        windUvs[v0 * 2 + 1] = 0;
        windUvs[(v0 + 1) * 2] = u;
        windUvs[(v0 + 1) * 2 + 1] = 1;
        if (s < WIND_RIBBON_SEGS - 1) {
          const a = v0;
          const b = v0 + 1;
          const c = v0 + 2;
          const d = v0 + 3;
          windIndices.push(a, b, c, b, d, c);
        }
      }
      this.windRibbons.push({
        offsetX: (rng() - 0.5) * 44,
        offsetZ: (rng() - 0.5) * 44,
        baseY: 0.72 + rng() * 1.45,
        length: 5.6 + rng() * 4.0,
        halfWidth: 0.115 + rng() * 0.065,
        speed: 4.2 + rng() * 2.5,
        phase: rng() * Math.PI * 2,
        curlAmp: 0.42 + rng() * 0.48,
        alpha: 0.58 + rng() * 0.34,
      });
    }

    this.windRibbonPosAttr = new THREE.BufferAttribute(this.windRibbonPosArr, 3);
    this.windRibbonAlphaAttr = new THREE.BufferAttribute(this.windRibbonAlphaArr, 1);
    this.windRibbonPosAttr.setUsage(THREE.DynamicDrawUsage);
    this.windRibbonAlphaAttr.setUsage(THREE.DynamicDrawUsage);

    this.windRibbonGeo = new THREE.BufferGeometry();
    this.windRibbonGeo.setAttribute('position', this.windRibbonPosAttr);
    this.windRibbonGeo.setAttribute('uv', new THREE.BufferAttribute(windUvs, 2));
    this.windRibbonGeo.setAttribute('aRibbonAlpha', this.windRibbonAlphaAttr);
    this.windRibbonGeo.setIndex(windIndices);

    this.windRibbonMat = new THREE.ShaderMaterial({
      vertexShader: WIND_RIBBON_VERT,
      fragmentShader: WIND_RIBBON_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
      toneMapped: false,
      uniforms: {
        uNoiseTex: { value: atlas.noise },
        uTime: lighting.uTime,
        uBloodMoon: lighting.uBloodMoon,
        tDepth: depthUniforms.tDepth,
        uResolution: depthUniforms.uResolution,
        uCameraNear: depthUniforms.uCameraNear,
        uCameraFar: depthUniforms.uCameraFar,
        uHasDepth: depthUniforms.uHasDepth,
      },
    });
    this.windRibbonMesh = new THREE.Mesh(this.windRibbonGeo, this.windRibbonMat);
    this.windRibbonMesh.name = 'HyruleWindStreamlines';
    this.windRibbonMesh.frustumCulled = false;
    this.windRibbonMesh.renderOrder = 3;
    this.group.add(this.windRibbonMesh);

    // 6. Shrine Blessing Level-Up Pillar + Counter-Rotating SDF Rune Rings
    const beamGeo = new THREE.CylinderGeometry(1.1, 1.55, 16.0, 18, 1, true);
    beamGeo.translate(0, 8.0, 0);
    this.lvlBeamMat = new THREE.ShaderMaterial({
      vertexShader: LEVELUP_BEAM_VERT,
      fragmentShader: LEVELUP_BEAM_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        tDepth: depthUniforms.tDepth,
        uResolution: depthUniforms.uResolution,
        uCameraNear: depthUniforms.uCameraNear,
        uCameraFar: depthUniforms.uCameraFar,
        uHasDepth: depthUniforms.uHasDepth,
        uProgress: { value: 0 },
        uTime: lighting.uTime,
      },
    });
    this.lvlBeamMesh = new THREE.Mesh(beamGeo, this.lvlBeamMat);
    this.lvlBeamMesh.visible = false;
    this.lvlBeamMesh.renderOrder = 6;
    this.group.add(this.lvlBeamMesh);

    const ringPlane = new THREE.PlaneGeometry(4.6, 4.6);
    ringPlane.rotateX(-Math.PI / 2);
    this.lvlRingAMat = new THREE.ShaderMaterial({
      vertexShader: LEVELUP_RING_VERT,
      fragmentShader: LEVELUP_RING_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uProgress: { value: 0 },
        uTime: lighting.uTime,
        uTintFlip: { value: 0.0 },
      },
    });
    this.lvlRingBMat = this.lvlRingAMat.clone();
    this.lvlRingBMat.uniforms.uTime = lighting.uTime;
    this.lvlRingBMat.uniforms.uTintFlip.value = 1.0;

    this.lvlRingAMesh = new THREE.Mesh(ringPlane, this.lvlRingAMat);
    this.lvlRingAMesh.visible = false;
    this.lvlRingAMesh.renderOrder = 6;
    this.group.add(this.lvlRingAMesh);

    this.lvlRingBMesh = new THREE.Mesh(ringPlane, this.lvlRingBMat);
    this.lvlRingBMesh.visible = false;
    this.lvlRingBMesh.renderOrder = 6;
    this.group.add(this.lvlRingBMesh);

    this.scene.add(this.group);
  }

  private createEmptyBurstParticle(): BurstParticle {
    return {
      active: false,
      age: 0,
      life: 0.5,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      gravity: 0,
      drag: 0.95,
      startScale: 1,
      endScale: 0,
      peakAlpha: 0.9,
      rotY: 0,
      rotZ: 0,
      spin: 0,
      color: new THREE.Color('#ffffff'),
      spiralSpeed: 0,
      spiralCenterX: 0,
      spiralCenterZ: 0,
      spiralRadius: 0,
    };
  }

  private allocPuff(): BurstParticle {
    const p = this.puffPool[this.puffCursor];
    this.puffCursor = (this.puffCursor + 1) % PUFF_POOL_SIZE;
    p.active = true;
    p.age = 0;
    p.spiralSpeed = 0;
    p.peakAlpha = 0.84;
    return p;
  }

  private allocGlint(): BurstParticle {
    const p = this.glintPool[this.glintCursor];
    this.glintCursor = (this.glintCursor + 1) % GLINT_POOL_SIZE;
    p.active = true;
    p.age = 0;
    p.spiralSpeed = 0;
    p.peakAlpha = 1.0;
    return p;
  }

  spawnFootstepDust(pos: THREE.Vector3): void {
    for (let i = 0; i < 4; i++) {
      const p = this.allocPuff();
      const angle = rng() * Math.PI * 2;
      const spd = 0.6 + rng() * 1.1;
      p.life = 0.34 + rng() * 0.2;
      p.pos.set(pos.x + (rng() - 0.5) * 0.25, pos.y + 0.14, pos.z + (rng() - 0.5) * 0.25);
      p.vel.set(Math.cos(angle) * spd, 0.75 + rng() * 0.6, Math.sin(angle) * spd);
      p.gravity = -0.8;
      p.drag = 0.91;
      p.startScale = 0.36 + rng() * 0.26;
      p.endScale = 0.62;
      p.peakAlpha = 0.64;
      p.rotY = rng() * Math.PI * 2;
      p.rotZ = rng() * Math.PI * 2;
      p.spin = (rng() - 0.5) * 3.5;
      p.color.copy(i % 2 === 0 ? COL_DUST_A : COL_DUST_B);
    }
  }

  spawnHitSparks(pos: THREE.Vector3, color = 0xffe46b): void {
    const baseCol = this.tmpColor.setHex(color);
    for (let i = 0; i < 8; i++) {
      const p = this.allocGlint();
      const theta = rng() * Math.PI * 2;
      const phi = (rng() - 0.25) * Math.PI * 0.6;
      const spd = 3.2 + rng() * 4.4;
      p.life = 0.22 + rng() * 0.16;
      p.pos.set(pos.x, pos.y + 0.42, pos.z);
      p.vel.set(
        Math.cos(theta) * Math.cos(phi) * spd,
        Math.sin(phi) * spd + 1.8,
        Math.sin(theta) * Math.cos(phi) * spd,
      );
      p.gravity = -8.5;
      p.drag = 0.92;
      p.startScale = i < 2 ? 0.74 : 0.38 + rng() * 0.28;
      p.endScale = 0.04;
      p.peakAlpha = 1.0;
      p.rotY = rng() * Math.PI * 2;
      p.rotZ = rng() * Math.PI * 2;
      p.spin = (rng() - 0.5) * 8.5;
      p.color.copy(i % 3 === 0 ? COL_WHITE : baseCol);
    }
  }

  /**
   * Iconic BotW monster death cloud: soft billowing violet-tinted / colored cel smoke puffs
   * accompanied by crisp 4-point HDR star-glint sparks bursting outward!
   */
  spawnDeathPoof(pos: THREE.Vector3, color = 0xa96dff): void {
    const tintCol = this.tmpColor.setHex(color);

    // 7 soft painterly billowing cel smoke puffs
    for (let i = 0; i < 7; i++) {
      const p = this.allocPuff();
      const angle = (i / 7) * Math.PI * 2 + rng() * 0.5;
      const spd = 1.4 + rng() * 2.2;
      p.life = 0.48 + rng() * 0.24;
      p.pos.set(
        pos.x + Math.cos(angle) * 0.25,
        pos.y + 0.5 + rng() * 0.35,
        pos.z + Math.sin(angle) * 0.25,
      );
      p.vel.set(Math.cos(angle) * spd, 1.4 + rng() * 1.8, Math.sin(angle) * spd);
      p.gravity = 0.4;
      p.drag = 0.9;
      p.startScale = 0.78 + rng() * 0.44;
      p.endScale = 1.38 + rng() * 0.45;
      p.peakAlpha = 0.82;
      p.rotY = rng() * Math.PI * 2;
      p.rotZ = rng() * Math.PI * 2;
      p.spin = (rng() - 0.5) * 3.0;
      p.color.copy(COL_SMOKE_BASE).lerp(tintCol, 0.55 + rng() * 0.3);
    }

    // 5 crisp bright 4-point star-glints flying out of the cloud
    for (let i = 0; i < 5; i++) {
      const p = this.allocGlint();
      const angle = (i / 5) * Math.PI * 2 + rng() * 0.4;
      const spd = 3.8 + rng() * 2.8;
      p.life = 0.36 + rng() * 0.16;
      p.pos.set(pos.x, pos.y + 0.65, pos.z);
      p.vel.set(Math.cos(angle) * spd, 3.0 + rng() * 2.2, Math.sin(angle) * spd);
      p.gravity = -6.5;
      p.drag = 0.94;
      p.startScale = 0.62;
      p.endScale = 0.04;
      p.peakAlpha = 1.0;
      p.rotY = rng() * Math.PI * 2;
      p.rotZ = rng() * Math.PI * 2;
      p.spin = 7.5;
      p.color.copy(i % 2 === 0 ? COL_POP_GOLD : COL_POP_CYAN);
    }
  }

  /**
   * Radiant golden-cyan Sheikah ascending star-glint spiral for Hero Level-Up!
   */
  spawnLevelUpBurst(pos: THREE.Vector3): void {
    this.lvlAge = 0;
    this.lvlPos.copy(pos);
    this.lvlBeamMesh.position.copy(pos);
    this.lvlBeamMesh.visible = true;
    this.lvlRingAMesh.position.set(pos.x, pos.y + 0.2, pos.z);
    this.lvlRingBMesh.position.set(pos.x, pos.y + 0.5, pos.z);
    this.lvlRingAMesh.visible = true;
    this.lvlRingBMesh.visible = true;
    this.lightPool?.spawnFlash(pos.x, pos.y + 2.2, pos.z, 0x62f4ff, 14, 15, 0.72);
    this.onShockwave?.(pos, 0.9, 0.52);

    for (let i = 0; i < 24; i++) {
      const p = this.allocGlint();
      const angle = (i / 24) * Math.PI * 2;
      const isCyan = i % 3 === 0;
      p.life = 0.85 + rng() * 0.38;
      p.spiralCenterX = pos.x;
      p.spiralCenterZ = pos.z;
      p.spiralRadius = 1.0 + (i % 4) * 0.45;
      p.spiralSpeed = isCyan ? -5.8 : 5.4;
      p.rotY = angle;
      p.pos.set(
        pos.x + Math.cos(angle) * p.spiralRadius,
        pos.y + 0.25 + (i % 5) * 0.15,
        pos.z + Math.sin(angle) * p.spiralRadius,
      );
      p.vel.set(0, 3.6 + rng() * 2.4, 0);
      p.gravity = 0.6;
      p.drag = 0.98;
      p.startScale = isCyan ? 0.62 : 0.78;
      p.endScale = 0.05;
      p.peakAlpha = 1.0;
      p.rotZ = rng() * Math.PI;
      p.spin = 6.0;
      p.color.copy(isCyan ? COL_LVL_CYAN : i % 2 === 0 ? COL_LVL_GOLD : COL_LVL_CREAM);
    }
  }

  private updateBillboardPool(
    safeDt: number,
    pool: BurstParticle[],
    posScaleArr: Float32Array,
    colorAlphaArr: Float32Array,
    rotArr: Float32Array,
    posScaleAttr: THREE.InstancedBufferAttribute,
    colorAlphaAttr: THREE.InstancedBufferAttribute,
    rotAttr: THREE.InstancedBufferAttribute,
    mesh: THREE.InstancedMesh,
    expandOnFade: boolean,
  ): void {
    let writeIdx = 0;

    for (let i = 0; i < pool.length; i++) {
      const p = pool[i];
      if (!p.active) continue;

      p.age += safeDt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }

      const norm = p.age / p.life;
      const damp = Math.pow(p.drag, safeDt * 60);

      if (p.spiralSpeed !== 0) {
        p.rotY += p.spiralSpeed * safeDt;
        const r = p.spiralRadius * (1.0 - norm * 0.35);
        p.pos.x = p.spiralCenterX + Math.cos(p.rotY) * r;
        p.pos.z = p.spiralCenterZ + Math.sin(p.rotY) * r;
        p.pos.y += p.vel.y * safeDt;
        p.vel.y += p.gravity * safeDt;
      } else {
        p.vel.y += p.gravity * safeDt;
        p.vel.multiplyScalar(damp);
        p.pos.addScaledVector(p.vel, safeDt);
      }

      p.rotZ += p.spin * safeDt;

      let scale: number;
      let alpha: number;
      if (expandOnFade) {
        // Soft smoke/dust: snappy pop-in then gentle billow expansion with smooth alpha dissolve
        const popIn = norm < 0.16 ? norm / 0.16 : 1.0;
        const fadeOut = 1.0 - norm;
        scale = THREE.MathUtils.lerp(p.startScale * 0.65, p.endScale, norm) * (0.45 + 0.55 * popIn);
        alpha = p.peakAlpha * popIn * fadeOut * fadeOut;
      } else {
        // Crisp 4-point star-glint: immediate bright flash then tapered glint shrink + fade
        const pop = norm < 0.14 ? norm / 0.14 : 1.0 - (norm - 0.14) / 0.86;
        scale = THREE.MathUtils.lerp(p.endScale, p.startScale, Math.max(0, pop));
        alpha = p.peakAlpha * (norm < 0.18 ? 1.0 : Math.max(0, (1.0 - norm) / 0.82));
      }

      const p4 = writeIdx * 4;
      posScaleArr[p4] = p.pos.x;
      posScaleArr[p4 + 1] = p.pos.y;
      posScaleArr[p4 + 2] = p.pos.z;
      posScaleArr[p4 + 3] = scale;

      colorAlphaArr[p4] = p.color.r;
      colorAlphaArr[p4 + 1] = p.color.g;
      colorAlphaArr[p4 + 2] = p.color.b;
      colorAlphaArr[p4 + 3] = alpha;

      rotArr[writeIdx] = p.rotZ;
      writeIdx++;
    }

    mesh.count = writeIdx;
    mesh.visible = writeIdx > 0;
    if (writeIdx > 0) {
      posScaleAttr.needsUpdate = true;
      colorAlphaAttr.needsUpdate = true;
      rotAttr.needsUpdate = true;
    }
  }

  setPixelRatio(dpr: number): void {
    this.uPixelRatio.value = Math.min(Math.max(dpr || 1, 1), 2);
  }

  reset(): void {
    this.lvlAge = -1;
    this.lvlBeamMesh.visible = false;
    this.lvlRingAMesh.visible = false;
    this.lvlRingBMesh.visible = false;
    this.lvlBeamMat.uniforms.uProgress.value = 0;
    this.lvlRingAMat.uniforms.uProgress.value = 0;
    this.lvlRingBMat.uniforms.uProgress.value = 0;

    for (let i = 0; i < this.puffPool.length; i++) {
      this.puffPool[i].active = false;
    }
    this.puffCursor = 0;
    this.puffMesh.count = 0;
    this.puffMesh.visible = false;

    for (let i = 0; i < this.glintPool.length; i++) {
      this.glintPool[i].active = false;
    }
    this.glintCursor = 0;
    this.glintMesh.count = 0;
    this.glintMesh.visible = false;
  }

  update(dt: number, elapsed: number, focusPos: THREE.Vector3): void {
    const safeDt = Math.min(dt, 0.05);
    this.uFocusPos.value.copy(focusPos);

    // Dim soft daytime pollen during Blood Moon and hide ash/embers when inactive
    const bm = this.lighting.uBloodMoon.value;
    this.moteMat.uniforms.uOpacity.value = THREE.MathUtils.lerp(0.34, 0.08, bm);
    const bmVisible = bm > 0.08;
    this.ashPoints.visible = bmVisible;
    this.emberPoints.visible = bmVisible;

    // 1. Update Fluttering Hyrule Butterflies smoothly around focus area
    for (let i = 0; i < BUTTERFLY_COUNT; i++) {
      const b = this.butterflies[i];
      // Keep butterflies orbiting lazily within ~32 units of player
      const dx = b.anchorX - focusPos.x;
      const dz = b.anchorZ - focusPos.z;
      if (dx * dx + dz * dz > 36 * 36) {
        const angle = b.phase + elapsed * 0.1;
        b.anchorX = focusPos.x + Math.cos(angle) * 20;
        b.anchorZ = focusPos.z + Math.sin(angle) * 20;
      }

      const t = elapsed * b.speed + b.phase;
      const x = b.anchorX + Math.cos(t) * b.orbitR + Math.sin(t * 2.1) * 0.65;
      const z = b.anchorZ + Math.sin(t * 0.85) * b.orbitR + Math.cos(t * 1.7) * 0.65;
      const groundY = sampleGroundHeight(x, z);
      const y = groundY + b.heightOffset + Math.sin(t * 2.8) * 0.35;

      // Face along instantaneous tangent direction
      const vx = -Math.sin(t) * b.orbitR * b.speed;
      const vz = Math.cos(t * 0.85) * b.orbitR * b.speed * 0.85;
      const yaw = Math.atan2(vx, vz);

      this.dummy.position.set(x, y, z);
      this.dummy.rotation.set(0.18, yaw, Math.sin(t * 3.0) * 0.22);
      this.dummy.scale.setScalar(0.62);
      this.dummy.updateMatrix();
      this.butterflyMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.butterflyMesh.instanceMatrix.needsUpdate = true;

    // 2. Update Signature Hyrule Wind Streamlines (zero allocation)
    const wind = this.lighting.uWindDir.value;
    const wx = wind.x;
    const wz = wind.y;
    const px = -wz;
    const pz = wx;
    const wrapHalf = 22.0;
    const wrapSpan = wrapHalf * 2.0;

    for (let r = 0; r < WIND_RIBBON_COUNT; r++) {
      const rb = this.windRibbons[r];
      const step = safeDt * rb.speed;
      rb.offsetX += wx * step;
      rb.offsetZ += wz * step;
      // Wrap lazily around focusPos and keep offsets bounded over multi-minute runs
      let relX = rb.offsetX - focusPos.x;
      let relZ = rb.offsetZ - focusPos.z;
      relX = (((relX + wrapHalf) % wrapSpan) + wrapSpan) % wrapSpan - wrapHalf;
      relZ = (((relZ + wrapHalf) % wrapSpan) + wrapSpan) % wrapSpan - wrapHalf;
      rb.offsetX = focusPos.x + relX;
      rb.offsetZ = focusPos.z + relZ;
      const cx = rb.offsetX;
      const cz = rb.offsetZ;

      const edgeFade = 1.0 - THREE.MathUtils.smoothstep(Math.hypot(cx - focusPos.x, cz - focusPos.z), 16.0, 23.0);
      const baseV = r * WIND_RIBBON_SEGS * 2;
      for (let s = 0; s < WIND_RIBBON_SEGS; s++) {
        const u = s / (WIND_RIBBON_SEGS - 1);
        const along = (u - 0.5) * rb.length;
        const sway = Math.sin(u * 5.2 + elapsed * 3.4 + rb.phase) * rb.curlAmp;
        const sx = cx + wx * along + px * sway;
        const sz = cz + wz * along + pz * sway;
        const sy = sampleGroundHeight(sx, sz) + rb.baseY + Math.cos(u * 4.0 + elapsed * 2.6 + rb.phase) * 0.25;
        const taper = Math.pow(Math.sin(u * Math.PI), 1.35);
        const hw = rb.halfWidth * (0.12 + 0.88 * taper);
        const tiltY = hw * 0.55;

        const v0 = baseV + s * 2;
        const p3 = v0 * 3;
        this.windRibbonPosArr[p3 + 0] = sx - px * hw * 0.84;
        this.windRibbonPosArr[p3 + 1] = sy - tiltY;
        this.windRibbonPosArr[p3 + 2] = sz - pz * hw * 0.84;
        this.windRibbonPosArr[p3 + 3] = sx + px * hw * 0.84;
        this.windRibbonPosArr[p3 + 4] = sy + tiltY;
        this.windRibbonPosArr[p3 + 5] = sz + pz * hw * 0.84;

        const aVal = rb.alpha * edgeFade;
        this.windRibbonAlphaArr[v0] = aVal;
        this.windRibbonAlphaArr[v0 + 1] = aVal;
      }
    }
    this.windRibbonPosAttr.needsUpdate = true;
    this.windRibbonAlphaAttr.needsUpdate = true;

    // 3. Update Shrine Blessing Level-Up Pillar + Rune Rings
    if (this.lvlAge >= 0) {
      this.lvlAge += safeDt;
      const p = this.lvlAge / this.lvlDur;
      if (p >= 1) {
        this.lvlAge = -1;
        this.lvlBeamMesh.visible = false;
        this.lvlRingAMesh.visible = false;
        this.lvlRingBMesh.visible = false;
      } else {
        this.lvlBeamMat.uniforms.uProgress.value = p;
        const scaleBeam = 0.85 + 0.35 * Math.sin(p * Math.PI);
        this.lvlBeamMesh.scale.set(scaleBeam, 1.0, scaleBeam);

        this.lvlRingAMat.uniforms.uProgress.value = p;
        this.lvlRingBMat.uniforms.uProgress.value = p;
        this.lvlRingAMesh.position.y = this.lvlPos.y + 0.25 + p * 3.8;
        this.lvlRingBMesh.position.y = this.lvlPos.y + 0.55 + p * 5.2;
        this.lvlRingAMesh.rotation.y = elapsed * 2.6;
        this.lvlRingBMesh.rotation.y = -elapsed * 3.4;
        const sA = 0.75 + p * 0.85;
        const sB = 1.15 - p * 0.45;
        this.lvlRingAMesh.scale.set(sA, 1, sA);
        this.lvlRingBMesh.scale.set(sB, 1, sB);
      }
    }

    // 4. Update Pooled Soft Puffs & Crisp 4-Point HDR Star-Glints (zero allocations!)
    this.updateBillboardPool(
      safeDt,
      this.puffPool,
      this.puffPosScale,
      this.puffColorAlpha,
      this.puffRot,
      this.puffPosScaleAttr,
      this.puffColorAlphaAttr,
      this.puffRotAttr,
      this.puffMesh,
      true,
    );
    this.updateBillboardPool(
      safeDt,
      this.glintPool,
      this.glintPosScale,
      this.glintColorAlpha,
      this.glintRot,
      this.glintPosScaleAttr,
      this.glintColorAlphaAttr,
      this.glintRotAttr,
      this.glintMesh,
      false,
    );
  }

  dispose(): void {
    this.motePoints.geometry.dispose();
    this.moteMat.dispose();
    this.ashPoints.geometry.dispose();
    this.ashMat.dispose();
    this.emberPoints.geometry.dispose();
    this.emberMat.dispose();
    this.wispPoints.geometry.dispose();
    this.wispMat.dispose();
    this.butterflyMesh.dispose();
    this.butterflyMesh.geometry.dispose();
    this.butterflyMat.dispose();
    this.puffMesh.dispose();
    this.puffMesh.geometry.dispose();
    this.puffMat.dispose();
    this.glintMesh.dispose();
    this.glintMesh.geometry.dispose();
    this.glintMat.dispose();
    this.windRibbonGeo.dispose();
    this.windRibbonMat.dispose();
    this.lvlBeamMesh.geometry.dispose();
    this.lvlBeamMat.dispose();
    this.lvlRingAMesh.geometry.dispose();
    this.lvlRingAMat.dispose();
    this.lvlRingBMat.dispose();
    this.scene.remove(this.group);
  }
}
