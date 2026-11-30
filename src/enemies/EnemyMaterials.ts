import * as THREE from 'three';
import {
  createDepthSharedUniforms,
  DEPTH_FADE_GLSL,
  FLOWMAP_ADVECT_GLSL,
  getSharedVfxAtlas,
  SHEIKAH_SDF_GLSL,
  type DepthSharedUniforms,
} from '../vfx/VfxAtlas';

/**
 * Shared cel-shaded materials, toon gradient ramp, procedural eye/shadow textures,
 * terrain-conforming telegraph builders, and reusable primitive geometries
 * for all BotW enemy and boss rigs.
 */
export interface SharedEnemyResources {
  toonGradient: THREE.DataTexture;
  shadowTexture: THREE.DataTexture;
  softPuffTexture: THREE.DataTexture;
  puffRingTexture: THREE.DataTexture;
  chuchuEyeTexture: THREE.DataTexture;
  hinoxEyeTexture: THREE.DataTexture;
  hitFlashMat: THREE.Material;
  shadowMat: THREE.MeshBasicMaterial;
  eliteRingMat: THREE.MeshBasicMaterial;
  bossRingMat: THREE.MeshBasicMaterial;
  bloodMoonUniform: { value: number };
  setBloodMoonIntensity: (intensity: number) => void;

  // Shared materials by role
  mats: {
    // Chuchu Blue
    chuchuBlueBody: THREE.MeshToonMaterial;
    chuchuBlueCore: THREE.MeshBasicMaterial;
    // Chuchu Fire
    chuchuFireBody: THREE.MeshToonMaterial;
    chuchuFireCore: THREE.MeshBasicMaterial;
    chuchuFireEmber: THREE.MeshBasicMaterial;
    // Chuchu Electric
    chuchuElecBody: THREE.MeshToonMaterial;
    chuchuElecCore: THREE.MeshBasicMaterial;
    chuchuElecSpark: THREE.MeshBasicMaterial;

    // Expressive eyes & outlines
    chuchuEye: THREE.MeshBasicMaterial;
    hinoxEye: THREE.MeshBasicMaterial;
    eyeWhite: THREE.MeshBasicMaterial;
    eyePupil: THREE.MeshBasicMaterial;
    eyeGold: THREE.MeshBasicMaterial;
    eyeCyanGlow: THREE.MeshBasicMaterial;
    eyeCrimsonGlow: THREE.MeshBasicMaterial;
    eyeAmberGlow: THREE.MeshBasicMaterial;
    darkShadow: THREE.MeshBasicMaterial;

    // Boko Raider
    bokoSkin: THREE.MeshToonMaterial;
    bokoEliteSkin: THREE.MeshToonMaterial;
    bokoBelly: THREE.MeshToonMaterial;
    bokoCloth: THREE.MeshToonMaterial;
    bokoHorn: THREE.MeshToonMaterial;
    bokoWood: THREE.MeshToonMaterial;
    bokoSpike: THREE.MeshToonMaterial;

    // Keese
    keeseBody: THREE.MeshToonMaterial;
    keeseWing: THREE.MeshToonMaterial;
    keeseWingInner: THREE.MeshToonMaterial;

    // Stal-Knight
    boneIvory: THREE.MeshToonMaterial;
    boneJoint: THREE.MeshToonMaterial;
    rustIron: THREE.MeshToonMaterial;
    shieldWood: THREE.MeshToonMaterial;
    shieldRim: THREE.MeshToonMaterial;

    // Wizzrobe
    wizzRobe: THREE.MeshToonMaterial;
    wizzTrim: THREE.MeshToonMaterial;
    wizzStaff: THREE.MeshToonMaterial;
    wizzOrb: THREE.MeshBasicMaterial;

    // Hinox Boss
    hinoxSkin: THREE.MeshToonMaterial;
    hinoxBelly: THREE.MeshToonMaterial;
    hinoxLoincloth: THREE.MeshToonMaterial;
    hinoxRope: THREE.MeshToonMaterial;
    hinoxHorn: THREE.MeshToonMaterial;
    hinoxLeaf: THREE.MeshToonMaterial;
    hinoxGoldLoot: THREE.MeshToonMaterial;
    hinoxBlueLoot: THREE.MeshToonMaterial;
    hinoxRubyLoot: THREE.MeshBasicMaterial;

    // Guardian Boss
    guardianStone: THREE.MeshToonMaterial;
    guardianStoneDark: THREE.MeshToonMaterial;
    guardianBronze: THREE.MeshToonMaterial;
    guardianLegJoint: THREE.MeshToonMaterial;

    // VFX materials
    malicePuff: THREE.MeshBasicMaterial;
    cyanPuff: THREE.MeshBasicMaterial;
    firePuff: THREE.MeshBasicMaterial;
    elecPuff: THREE.MeshBasicMaterial;
    bonePuff: THREE.MeshBasicMaterial;

    // Glossy translucent Chuchu jelly splat drops
    chuchuBlueJelly: THREE.MeshToonMaterial;
    chuchuFireJelly: THREE.MeshToonMaterial;
    chuchuElecJelly: THREE.MeshToonMaterial;
  };

  // Reusable geometries
  geos: {
    unitSphere: THREE.SphereGeometry;
    lowSphere: THREE.SphereGeometry;
    unitBox: THREE.BoxGeometry;
    unitCylinder: THREE.CylinderGeometry;
    unitCone: THREE.ConeGeometry;
    shadowDisc: THREE.CircleGeometry;
    ringThin: THREE.RingGeometry;
    puffPlane: THREE.PlaneGeometry;
    jellyDrop: THREE.SphereGeometry;
    chuchuDome: THREE.LatheGeometry;
    eyeSphere: THREE.SphereGeometry;
    pupilSphere: THREE.SphereGeometry;
    octahedron: THREE.OctahedronGeometry;
  };

  dispose: () => void;
}

export interface EnemyToonOpts {
  emissive?: number;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
  side?: THREE.Side;
  outlineColor?: number;
  outlineStrength?: number;
  outlineWidth?: number;
  rimColor?: number;
  rimStrength?: number;
  glossStrength?: number;
  /** Preserves cool-warm ivory bone hue under crimson Blood Moon lighting (prevents bubble-gum pink). */
  bonePreserve?: number;
}

/**
 * Attaches a Three.js 0.170 MeshToonMaterial onBeforeCompile hook adding:
 * 1) A crisp view-grazing painterly dark ink silhouette contour (low N·V) for color + grayscale pop.
 * 2) Daylight warm sky/sun rim lift + cool sky shadow tint (normal shaded albedo capped <= 0.94 linear so it never blooms).
 * 3) Optional stylized glossy two-band cel sheen for gelatinous Chuchus.
 * 4) Shared `uBloodMoon` (0..1) uniform driving deep cool plum shadows (#2b0d1f, no pure black),
 *    bone ivory anti-pink preservation on Stal-Knights, and fierce HDR crimson-scarlet silhouette rim light (ref-015).
 *
 * Verified against Three.js 0.170 ShaderLib/meshtoon.glsl.js:
 * - `#include <common>` precedes main()
 * - `reflectedLight`, `geometryNormal` & `geometryViewDir` are defined before `#include <opaque_fragment>`
 * - `viewMatrix` is a built-in fragment uniform in WebGLProgram.js
 * - `outgoingLight` is finalized immediately before `#include <opaque_fragment>`
 */
function applyEnemySilhouetteShader(
  mat: THREE.MeshToonMaterial,
  opts: EnemyToonOpts,
  bloodMoonUniform: { value: number },
): void {
  const outlineColor = new THREE.Color(opts.outlineColor ?? 0x16121a);
  const outlineStrength = opts.outlineStrength ?? 0.82;
  const outlineWidth = opts.outlineWidth ?? 0.34;
  const rimColor = new THREE.Color(opts.rimColor ?? 0xffe6b8);
  const rimStrength = opts.rimStrength ?? 0.38;
  const glossStrength = opts.glossStrength ?? 0.0;
  const bonePreserve = opts.bonePreserve ?? 0.0;

  mat.customProgramCacheKey = () => 'enemy-toon-silhouette-v2';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uOutlineColor = { value: outlineColor };
    shader.uniforms.uOutlineStrength = { value: outlineStrength };
    shader.uniforms.uOutlineWidth = { value: outlineWidth };
    shader.uniforms.uRimColor = { value: rimColor };
    shader.uniforms.uRimStrength = { value: rimStrength };
    shader.uniforms.uGlossStrength = { value: glossStrength };
    shader.uniforms.uBonePreserve = { value: bonePreserve };
    shader.uniforms.uBloodMoon = bloodMoonUniform;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      /* glsl */ `
#include <common>
uniform vec3 uOutlineColor;
uniform float uOutlineStrength;
uniform float uOutlineWidth;
uniform vec3 uRimColor;
uniform float uRimStrength;
uniform float uGlossStrength;
uniform float uBonePreserve;
uniform float uBloodMoon;
`,
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `
	{
		float nLen = length( geometryNormal );
		vec3 nView = nLen > 1e-4 ? geometryNormal / nLen : vec3( 0.0, 0.0, 1.0 );
		float vLen = length( geometryViewDir );
		vec3 vView = vLen > 1e-4 ? geometryViewDir / vLen : vec3( 0.0, 0.0, 1.0 );
		float ndotv = clamp( dot( nView, vView ), 0.0, 1.0 );
		float fresnel = 1.0 - ndotv;

		// World-up direction transformed into view space for top/shoulder rim bias
		vec3 rawUp = ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz;
		float upLen = length( rawUp );
		vec3 upView = upLen > 1e-4 ? rawUp / upLen : vec3( 0.0, 1.0, 0.0 );
		float upFacing = clamp( dot( nView, upView ) * 0.5 + 0.5, 0.0, 1.0 );
		float upperMask = smoothstep( 0.24, 0.84, upFacing );

		// Separate direct sun/moon band from shadow band for painterly cel shadow tinting
		float directLum = max( 0.0, dot( reflectedLight.directDiffuse, vec3( 0.2126, 0.7152, 0.0722 ) ) );
		float indirectLum = max( 0.0, dot( reflectedLight.indirectDiffuse, vec3( 0.2126, 0.7152, 0.0722 ) ) );
		float litFactor = clamp( directLum / max( directLum + indirectLum, 0.001 ), 0.0, 1.0 );
		float shadowMask = 1.0 - smoothstep( 0.14, 0.56, litFactor );

		float bm = clamp( uBloodMoon, 0.0, 1.0 );

		// Crisp painterly dark ink silhouette contour at grazing view angles
		float contourMask = ( 1.0 - smoothstep( uOutlineWidth * 0.38, uOutlineWidth, ndotv ) ) * uOutlineStrength;

		// Daylight cool sky shadow lift + warm sunlit upper rim lift
		vec3 dayCoolShadow = mix( outgoingLight, outgoingLight * vec3( 0.90, 0.95, 1.06 ) + vec3( 0.012, 0.020, 0.032 ), shadowMask * 0.45 );
		outgoingLight = mix( dayCoolShadow, outgoingLight, bm );

		float rimBand = smoothstep( 0.28, 0.64, fresnel ) * ( 1.0 - contourMask * 0.78 ) * upperMask;
		outgoingLight += uRimColor * rimBand * uRimStrength * ( 1.0 - bm * 0.65 );

		// Optional glossy gelatinous specular cap + Fresnel sheen (Chuchu ref-016)
		if ( uGlossStrength > 0.001 ) {
			vec3 rawKey = ( viewMatrix * vec4( 0.48, 0.80, 0.36, 0.0 ) ).xyz;
			float keyLen = length( rawKey );
			vec3 keyDirView = keyLen > 1e-4 ? rawKey / keyLen : vec3( 0.0, 1.0, 0.0 );
			vec3 halfRaw = keyDirView + vView;
			float halfLen = length( halfRaw );
			vec3 halfVec = halfLen > 1e-4 ? halfRaw / halfLen : vView;
			float specCap = smoothstep( 0.74, 0.83, pow( max( dot( nView, halfVec ), 0.0001 ), 12.0 ) );
			float jellyEdge = smoothstep( 0.42, 0.80, fresnel ) * ( 1.0 - contourMask * 0.85 );
			vec3 glossTint = mix( vec3( 1.0 ), uRimColor, 0.45 );
			outgoingLight += ( glossTint * specCap * 0.56 + uRimColor * jellyEdge * 0.30 ) * uGlossStrength * ( 1.0 - bm * 0.45 );
		}

		// Blood Moon shadow shift: deep cool plum (#2b0d1f, never pure black) + anti-pink ivory bone preservation
		if ( bm > 0.001 ) {
			vec3 plumShadow = vec3( 0.048, 0.013, 0.034 );
			if ( uBonePreserve > 0.01 ) {
				// Prevent Stal-Knight ivory bone from turning pastel bubble-gum pink under crimson Blood Moon light
				vec3 ivoryLit = vec3( 0.74, 0.68, 0.58 ) * mix( 0.30, 0.84, litFactor );
				vec3 ivoryPlum = mix( ivoryLit, plumShadow + vec3( 0.055, 0.025, 0.045 ), shadowMask * 0.75 );
				outgoingLight = mix( outgoingLight, ivoryPlum, bm * uBonePreserve * 0.80 );
			}
			vec3 bmShadowed = max( outgoingLight * vec3( 0.60, 0.36, 0.52 ), plumShadow );
			outgoingLight = mix( outgoingLight, bmShadowed, bm * shadowMask * 0.84 );
			// Maintain subtle plum floor so shadows never crush to pure black
			outgoingLight = max( outgoingLight, plumShadow * ( 0.62 * bm ) );
		}

		// Keep normal shaded enemy albedo safely below selective bloom threshold (<= 0.93 linear)
		float bodyMax = max( outgoingLight.r, max( outgoingLight.g, outgoingLight.b ) );
		if ( bodyMax > 0.82 ) {
			float excess = bodyMax - 0.82;
			float compressed = 0.82 + ( excess / ( 1.0 + excess * 7.5 ) ) * 0.11;
			outgoingLight *= compressed / bodyMax;
		}

		// Blend crisp dark silhouette contour (deep wine-plum in Blood Moon so scarlet rim still pops cleanly)
		vec3 activeOutline = mix( uOutlineColor, vec3( 0.045, 0.010, 0.024 ), bm );
		outgoingLight = mix( outgoingLight, activeOutline, contourMask * ( 1.0 - bm * 0.22 ) );

		// Dramatic Blood Moon HDR crimson-scarlet silhouette rim light (#d70012, ref-015)
		if ( bm > 0.001 ) {
			float bmRim = smoothstep( 0.26, 0.74, fresnel ) * ( 0.45 + 0.55 * upperMask );
			float bmCrest = smoothstep( 0.62, 0.94, fresnel ) * upperMask;
			outgoingLight += ( vec3( 2.15, 0.06, 0.12 ) * bmRim + vec3( 0.55, 0.02, 0.04 ) * bmCrest ) * bm;
		}

		// NaN/Inf-safe HDR clamp
		outgoingLight = clamp( outgoingLight, vec3( 0.0 ), vec3( 4.0 ) );
	}
	#include <opaque_fragment>
`,
    );
  };
}

const HIT_FLASH_VERT = /* glsl */ `
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    vec4 mvPos = modelViewMatrix * vec4( position, 1.0 );
    vNormalView = normalize( normalMatrix * normal );
    vViewDir = normalize( -mvPos.xyz );
    gl_Position = projectionMatrix * mvPos;
  }
`;

const HIT_FLASH_FRAG = /* glsl */ `
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    float nLen = length( vNormalView );
    vec3 n = nLen > 1e-4 ? vNormalView / nLen : vec3( 0.0, 0.0, 1.0 );
    float vLen = length( vViewDir );
    vec3 v = vLen > 1e-4 ? vViewDir / vLen : vec3( 0.0, 0.0, 1.0 );
    float ndotv = clamp( dot( n, v ), 0.0, 1.0 );

    // Crisp bright white-parchment cel hit flash (peak <= 0.96 linear so it pops clearly without blooming into a white smudge)
    float lit = smoothstep( -0.25, 0.48, dot( n, normalize( vec3( 0.4, 0.75, 0.5 ) ) ) );
    vec3 creamBase = mix( vec3( 0.76, 0.70, 0.60 ), vec3( 0.96, 0.93, 0.84 ), lit );

    // Preserve dark umber silhouette contour so adjacent flashing enemies never merge into a smudge
    float contour = 1.0 - smoothstep( 0.16, 0.38, ndotv );
    vec3 col = mix( creamBase, vec3( 0.10, 0.06, 0.05 ), contour * 0.90 );

    gl_FragColor = vec4( clamp( col, vec3( 0.0 ), vec3( 0.96 ) ), 1.0 );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function createHitFlashMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: HIT_FLASH_VERT,
    fragmentShader: HIT_FLASH_FRAG,
    side: THREE.FrontSide,
  });
}

function createToonGradientTexture(): THREE.DataTexture {
  // 4 crisp BotW-style cel bands with clear shadow-to-lit tonal separation (never pure black)
  const data = new Uint8Array([
    68, 68, 68, 255,
    134, 134, 134, 255,
    206, 206, 206, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Soft radial contact-shadow DataTexture: strong grounded core under feet/base
 * tapering smoothly to 0 at edge so enemies stay firmly planted in color and grayscale.
 */
function createContactShadowTexture(): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size) * 2 - 1;
      const ny = ((y + 0.5) / size) * 2 - 1;
      const r = Math.hypot(nx, ny);
      // Firm dark core up to r=0.45, smooth painterly feather to r=1.0
      const t = Math.max(0, Math.min(1, (1.0 - r) / 0.58));
      const alpha = r >= 1.0 ? 0 : t * t * (3 - 2 * t);
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Feathered radial smoke/malice cloud puff DataTexture:
 * organic softly scalloped cloud silhouette fading smoothly to alpha 0 at the edge
 * (eliminates harsh flat opaque polygonal death spheres).
 */
function createSoftPuffTexture(): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size) * 2 - 1;
      const ny = ((y + 0.5) / size) * 2 - 1;
      const r = Math.hypot(nx, ny);
      const angle = Math.atan2(ny, nx);
      const lobe = 1.0 + 0.11 * Math.sin(angle * 3.0 + 0.5) + 0.07 * Math.cos(angle * 5.0 - 0.9);
      const adjR = r / lobe;
      const feather = Math.max(0, Math.min(1, 1.0 - adjR));
      const smooth = feather * feather * (3.0 - 2.0 * feather);
      const alpha = adjR >= 1.0 ? 0 : Math.pow(smooth, 1.25);
      // Painterly cel-soft inner highlight tapering to richer tinted edge
      const shade = Math.round((0.76 + 0.24 * Math.max(0, 1.0 - r * 0.9)) * 255);
      const idx = (y * size + x) * 4;
      data[idx] = shade;
      data[idx + 1] = shade;
      data[idx + 2] = shade;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Feathered expanding death puff ring DataTexture:
 * crisp soft-edged radial ring crest with delicate inner wisp and zero hard polygon rim.
 */
function createPuffRingTexture(): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size) * 2 - 1;
      const ny = ((y + 0.5) / size) * 2 - 1;
      const r = Math.hypot(nx, ny);
      const angle = Math.atan2(ny, nx);
      const rimDist = Math.abs(r - 0.72);
      const ringBand = Math.exp(-(rimDist * rimDist) / (2.0 * 0.11 * 0.11));
      const wispMod = 0.86 + 0.14 * Math.sin(angle * 6.0 + 0.4);
      const outerClip = r >= 0.98 ? 0 : Math.max(0, Math.min(1, (0.98 - r) / 0.14));
      const innerWash = Math.max(0, 1.0 - Math.abs(r - 0.52) / 0.34) * 0.22;
      const alpha = Math.min(1, (ringBand * wispMod + innerWash) * outerClip);
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural BotW Chuchu eye texture (ref-016):
 * dark pupil + crisp catchlight -> vivid golden-yellow iris (#febe19)
 * -> hot magenta-red ring (#e61968) -> deep plum socket rim (#5c2266).
 * Mapped onto SphereGeometry rotated -PI/2 around Y so (u=0.5, v=0.5) faces +Z.
 */
function createChuchuEyeTexture(): THREE.DataTexture {
  const w = 128;
  const h = 64;
  const data = new Uint8Array(w * h * 4);
  const eyeRadiusRad = 1.08;

  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const nx = ((u - 0.5) * 2.0 * Math.PI) / eyeRadiusRad;
      const ny = ((v - 0.5) * Math.PI) / eyeRadiusRad;
      const r = Math.hypot(nx, ny);

      let cr = 34;
      let cg = 22;
      let cb = 44;

      if (r < 0.34) {
        // Dark ink pupil
        cr = 26;
        cg = 18;
        cb = 24;
      } else if (r < 0.72) {
        // Bright BotW yellow-gold iris (#febe19 -> #ffde4a near pupil)
        const t = (r - 0.34) / 0.38;
        cr = Math.round(255 - t * 8);
        cg = Math.round(226 - t * 44);
        cb = Math.round(68 - t * 46);
      } else if (r < 0.94) {
        // Vivid magenta-red outer iris ring (ref-016)
        const t = (r - 0.72) / 0.22;
        cr = Math.round(238 - t * 32);
        cg = Math.round(24 + t * 8);
        cb = Math.round(108 + t * 24);
      } else if (r < 1.16) {
        // Plum-violet lid/socket shading
        const t = (r - 0.94) / 0.22;
        cr = Math.round(112 - t * 62);
        cg = Math.round(44 - t * 22);
        cb = Math.round(122 - t * 64);
      }

      // Crisp bright catchlight on upper-right pupil/iris edge
      const cd = Math.hypot(nx - 0.14, ny - 0.15);
      if (cd < 0.13) {
        cr = 255;
        cg = 254;
        cb = 245;
      }

      const idx = (y * w + x) * 4;
      data[idx] = cr;
      data[idx + 1] = cg;
      data[idx + 2] = cb;
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural BotW Hinox cyclops eye texture (ref-012):
 * vertical dark slit pupil -> glowing cyan inner core -> vivid violet iris ring
 * -> luminous golden-yellow sclera -> dark weathered eyelid border.
 */
function createHinoxEyeTexture(): THREE.DataTexture {
  const w = 128;
  const h = 64;
  const data = new Uint8Array(w * h * 4);
  const eyeRadiusRad = 1.15;

  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const nx = ((u - 0.5) * 2.0 * Math.PI) / eyeRadiusRad;
      const ny = ((v - 0.5) * Math.PI) / eyeRadiusRad;
      const r = Math.hypot(nx, ny);

      let cr = 46;
      let cg = 26;
      let cb = 30;

      if (Math.abs(nx) < 0.085 && Math.abs(ny) < 0.34 && r < 0.36) {
        // Sharp vertical cyclops pupil slit
        cr = 18;
        cg = 12;
        cb = 26;
      } else if (r < 0.34) {
        // Luminous cyan-blue inner iris glow
        const t = r / 0.34;
        cr = Math.round(78 + t * 38);
        cg = Math.round(238 - t * 65);
        cb = 255;
      } else if (r < 0.62) {
        // Vivid violet-purple iris ring (ref-012)
        const t = (r - 0.34) / 0.28;
        cr = Math.round(142 - t * 34);
        cg = Math.round(52 - t * 18);
        cb = Math.round(224 - t * 38);
      } else if (r < 0.98) {
        // Bright warm golden-yellow sclera
        const t = (r - 0.62) / 0.36;
        cr = Math.round(244 - t * 38);
        cg = Math.round(222 - t * 52);
        cb = Math.round(92 - t * 34);
      } else if (r < 1.15) {
        // Dark burgundy-charcoal lid rim
        cr = 44;
        cg = 22;
        cb = 26;
      }

      // Specular glint on upper-left iris
      const cd = Math.hypot(nx + 0.16, ny - 0.22);
      if (cd < 0.11) {
        cr = 255;
        cg = 252;
        cb = 232;
      }

      const idx = (y * w + x) * 4;
      data[idx] = cr;
      data[idx + 1] = cg;
      data[idx + 2] = cb;
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function createChuchuDomeGeometry(): THREE.LatheGeometry {
  // Iconic tear-drop / plump jelly blob silhouette with flat bottom & cute pinched tip
  const points: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.46, 0.0),
    new THREE.Vector2(0.56, 0.14),
    new THREE.Vector2(0.57, 0.34),
    new THREE.Vector2(0.50, 0.56),
    new THREE.Vector2(0.36, 0.76),
    new THREE.Vector2(0.18, 0.92),
    new THREE.Vector2(0.06, 1.04),
    new THREE.Vector2(0.0, 1.09),
  ];
  const geo = new THREE.LatheGeometry(points, 14);
  geo.computeVertexNormals();
  return geo;
}

export interface TerrainConformingDisc {
  geometry: THREE.BufferGeometry;
  baseXZ: Float32Array;
  vertexCount: number;
}

/**
 * Builds a subdivided polar radial disc geometry (unit radius in XZ) with UV=(r, angleNorm)
 * and precomputed unit (x, z) coordinates so vertices can be conformed to terrain height
 * with zero per-frame allocations.
 */
export function createTerrainConformingDisc(
  radialSegs = 36,
  ringSegs = 8,
  innerRadiusRatio = 0.0,
): TerrainConformingDisc {
  const vertexCount = (ringSegs + 1) * (radialSegs + 1);
  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const baseXZ = new Float32Array(vertexCount * 2);
  const indices: number[] = [];

  let ptr = 0;
  for (let ri = 0; ri <= ringSegs; ri++) {
    const rFrac = ri / ringSegs;
    const r = innerRadiusRatio + rFrac * (1.0 - innerRadiusRatio);
    for (let ai = 0; ai <= radialSegs; ai++) {
      const aFrac = ai / radialSegs;
      const angle = aFrac * Math.PI * 2;
      const ux = Math.cos(angle) * r;
      const uz = Math.sin(angle) * r;

      positions[ptr * 3] = ux;
      positions[ptr * 3 + 1] = 0;
      positions[ptr * 3 + 2] = uz;

      baseXZ[ptr * 2] = ux;
      baseXZ[ptr * 2 + 1] = uz;

      uvs[ptr * 2] = rFrac;
      uvs[ptr * 2 + 1] = aFrac;
      ptr++;
    }
  }

  const stride = radialSegs + 1;
  for (let ri = 0; ri < ringSegs; ri++) {
    for (let ai = 0; ai < radialSegs; ai++) {
      const a = ri * stride + ai;
      const b = a + 1;
      const c = (ri + 1) * stride + ai;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);

  return { geometry, baseXZ, vertexCount };
}

/**
 * Conforms a TerrainConformingDisc's vertices directly to world-space terrain height
 * (+ heightOffset) with zero allocations.
 */
export function conformDiscToTerrain(
  disc: TerrainConformingDisc,
  centerX: number,
  centerZ: number,
  radius: number,
  getGroundHeight: (x: number, z: number) => number,
  heightOffset = 0.16,
): void {
  const posAttr = disc.geometry.attributes.position as THREE.BufferAttribute;
  const arr = posAttr.array as Float32Array;
  const base = disc.baseXZ;
  const count = disc.vertexCount;

  for (let i = 0; i < count; i++) {
    const wx = centerX + base[i * 2] * radius;
    const wz = centerZ + base[i * 2 + 1] * radius;
    const wy = getGroundHeight(wx, wz) + heightOffset;
    const p3 = i * 3;
    arr[p3] = wx;
    arr[p3 + 1] = wy;
    arr[p3 + 2] = wz;
  }
  posAttr.needsUpdate = true;
}

const DANGER_TELEGRAPH_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const DANGER_TELEGRAPH_FRAG = /* glsl */ `
  uniform float uProgress;
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uOuterColor;
  uniform vec3 uFillColor;
  uniform vec3 uChargeColor;

  varying vec2 vUv;

  void main() {
    float r = vUv.x;
    float angle = vUv.y * 6.2831853;

    // 1. Crisp fiery orange-red outer danger perimeter ring (#ff5500 / #ff7a00)
    float outerRing = smoothstep(0.88, 0.935, r) * (1.0 - smoothstep(0.985, 1.0, r));
    float outerDash = 0.82 + 0.18 * sin(angle * 16.0 - uTime * 3.8);
    float innerRimLine = smoothstep(0.845, 0.875, r) * (1.0 - smoothstep(0.885, 0.905, r));

    // 2. Pulsing translucent warm amber-red interior fill (never opaque sticker)
    float pulse = 0.82 + 0.18 * sin(uTime * 11.0);
    float imminent = smoothstep(0.72, 1.0, uProgress);
    float imminentFlash = 1.0 + imminent * 0.45 * (0.5 + 0.5 * sin(uTime * 28.0));
    float fillGrad = mix(0.14, 0.34, r * r) * pulse;

    // 3. Expanding inner charge ring showing imminent impact timing (0 -> 1)
    float chargeR = mix(0.08, 0.96, clamp(uProgress, 0.0, 1.0));
    float chargeDist = abs(r - chargeR);
    float chargeRing = 1.0 - smoothstep(0.018, 0.072, chargeDist);
    float chargedWake = (1.0 - smoothstep(chargeR - 0.02, chargeR + 0.02, r)) * (0.14 + 0.22 * uProgress);

    // Subtle radial warning spokes inside charged zone
    float spoke = pow(0.5 + 0.5 * sin(angle * 8.0 + uTime * 2.2), 6.0) * chargedWake * 0.45;

    // Composite color: fiery orange-red outer + warm amber fill + hot amber-gold charge wave
    vec3 col = uFillColor * 0.72;
    col = mix(col, uOuterColor * 1.15, clamp(outerRing * 0.95 + innerRimLine * 0.65, 0.0, 1.0));
    col = mix(col, uChargeColor * 1.25, clamp(chargeRing * 0.92 + spoke, 0.0, 1.0));
    // Hot bright highlight crest on outer border & imminent charge wave (vibrant fiery orange-gold, not pastel peach)
    col += vec3(1.25, 0.56, 0.08) * (chargeRing * 0.52 + outerRing * 0.28 * outerDash) * imminentFlash;
    col = clamp(col, vec3(0.0), vec3(2.4));

    float alpha = fillGrad * 0.78 + chargedWake * 0.75 + outerRing * 0.88 * outerDash + innerRimLine * 0.52 + chargeRing * 0.88;
    alpha = clamp(alpha, 0.0, 0.92) * clamp(uOpacity, 0.0, 1.0);

    // Soft outer anti-aliased edge
    alpha *= (1.0 - smoothstep(0.985, 1.0, r));

    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createDangerTelegraphMaterial(opts?: {
  outerColor?: number;
  fillColor?: number;
  chargeColor?: number;
}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uProgress: { value: 0 },
      uTime: { value: 0 },
      uOpacity: { value: 1 },
      uOuterColor: { value: new THREE.Color(opts?.outerColor ?? 0xff5500) },
      uFillColor: { value: new THREE.Color(opts?.fillColor ?? 0xff7a00) },
      uChargeColor: { value: new THREE.Color(opts?.chargeColor ?? 0xffc438) },
    },
    vertexShader: DANGER_TELEGRAPH_VERT,
    fragmentShader: DANGER_TELEGRAPH_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

function createGuardianCeramicTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#c8d6d8';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(22, 34, 40, 0.34)';
    ctx.lineWidth = 3;
    for (let y = 16; y < size; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(182, 140, 74, 0.36)';
    for (let x = 24; x < size; x += 48) {
      for (let y = 32; y < size; y += 64) {
        ctx.beginPath();
        ctx.arc(x, y, 12, 0, Math.PI * 1.5);
        ctx.stroke();
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const GUARDIAN_RETICLE_FRAG = /* glsl */ `
  uniform float uProgress;
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uOuterColor;
  uniform vec3 uFillColor;
  uniform vec3 uChargeColor;
  ${SHEIKAH_SDF_GLSL}

  varying vec2 vUv;

  void main() {
    float rNorm = vUv.x;
    float angle = vUv.y * 6.2831853;
    vec2 p = vec2(cos(angle), sin(angle)) * rNorm;

    float dOct = sdPolygon(p, 0.88, 8.0);
    float dInnerHex = sdPolygon(p, mix(0.25, 0.68, clamp(uProgress, 0.0, 1.0)), 6.0);
    float outerRing = glowLine(dOct, 16.0);
    float innerHexLine = glowLine(dInnerHex, 18.0);
    float centerRing = glowLine(rNorm - 0.16, 20.0);

    // 4 rotating crosshair ticks
    float rotAng = angle + uTime * 2.2;
    float crossTick = pow(max(0.0, abs(cos(rotAng * 2.0))), 28.0) * smoothstep(0.28, 0.42, rNorm) * (1.0 - smoothstep(0.84, 0.94, rNorm));
    float fillWash = (1.0 - smoothstep(0.10, 0.96, rNorm)) * (0.14 + 0.16 * uProgress);

    vec3 col = uFillColor * 0.55;
    col = mix(col, uOuterColor * 1.2, clamp(outerRing + crossTick * 0.85, 0.0, 1.0));
    col = mix(col, uChargeColor * 1.35, clamp(innerHexLine + centerRing, 0.0, 1.0));
    col += uChargeColor * (0.45 * (innerHexLine + crossTick * 0.5) * step(0.65, uProgress));
    col = clamp(col, vec3(0.0), vec3(2.8));

    float alpha = (fillWash + outerRing * 0.92 + innerHexLine * 0.88 + centerRing * 0.85 + crossTick * 0.75) * clamp(uOpacity, 0.0, 1.0);
    alpha *= (1.0 - smoothstep(0.985, 1.0, rNorm));
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.94));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createGuardianReticleMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uProgress: { value: 0 },
      uTime: { value: 0 },
      uOpacity: { value: 1 },
      uOuterColor: { value: new THREE.Color(0xff5500) },
      uFillColor: { value: new THREE.Color(0xff7a00) },
      uChargeColor: { value: new THREE.Color(0xffc438) },
    },
    vertexShader: DANGER_TELEGRAPH_VERT,
    fragmentShader: GUARDIAN_RETICLE_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

const ETCHED_DOME_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal + vec3(1e-5));
    gl_Position = projectionMatrix * mvPos;
  }
`;

const ETCHED_DOME_FRAG = /* glsl */ `
  uniform sampler2D uNoiseTex;
  uniform sampler2D uFlowTex;
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uOpacity;
  ${DEPTH_FADE_GLSL}
  ${FLOWMAP_ADVECT_GLSL}

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vec3 V = normalize(vViewPos + vec3(1e-5));
    vec3 N = normalize(vNormalView + vec3(1e-5));
    float fresnel = pow(max(0.0001, 1.0 - abs(dot(N, V))), 1.75);

    vec4 adv = sampleAdvectedNoise(
      uNoiseTex, uFlowTex,
      vUv * vec2(4.0, 2.5) + vec2(uTime * 0.24, -uTime * 0.30),
      vUv * 1.8,
      uTime * 1.5,
      0.16
    );
    float caustic = smoothstep(0.50, 0.90, adv.a);
    float depthDiff = getSceneDepthDiff();
    float groundSeam = 1.0 - smoothstep(0.0, 0.95, depthDiff);

    vec3 col = uColor * (0.28 + adv.r * 0.42) + (uColor * 1.55 + vec3(0.35, 0.55, 0.65)) * (fresnel * 0.9 + caustic * 0.72 + groundSeam * 0.95);
    col = clamp(col, vec3(0.0), vec3(3.4));
    float alpha = (0.14 + fresnel * 0.68 + caustic * 0.32 + groundSeam * 0.44) * clamp(uOpacity, 0.0, 1.0);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
  }
`;

export function createEtchedPulseDomeMaterial(
  depthUniforms: DepthSharedUniforms = createDepthSharedUniforms(),
): THREE.ShaderMaterial {
  const atlas = getSharedVfxAtlas();
  return new THREE.ShaderMaterial({
    uniforms: {
      uNoiseTex: { value: atlas.noise },
      uFlowTex: { value: atlas.flowmap },
      uColor: { value: new THREE.Color(0x38e8ff) },
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      tDepth: depthUniforms.tDepth,
      uResolution: depthUniforms.uResolution,
      uCameraNear: depthUniforms.uCameraNear,
      uCameraFar: depthUniforms.uCameraFar,
      uHasDepth: depthUniforms.uHasDepth,
    },
    vertexShader: ETCHED_DOME_VERT,
    fragmentShader: ETCHED_DOME_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
}

const SEISMIC_CRACK_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  varying vec2 vUv;

  void main() {
    float r = vUv.x;
    float a = vUv.y * 6.2831853;
    float spokeWave = abs(sin(a * 4.5 + sin(r * 9.0) * 0.85));
    float crackMask = (1.0 - smoothstep(0.01, 0.09, spokeWave)) * smoothstep(0.04, 0.14, r) * (1.0 - smoothstep(0.76, 0.99, r));
    float crater = smoothstep(0.24, 0.02, r) * 0.72;
    float glow = crackMask * (0.45 + 0.55 * (0.5 + 0.5 * sin(uTime * 10.0 - r * 8.0)));
    vec3 col = mix(vec3(0.08, 0.04, 0.03), vec3(2.2, 0.92, 0.22), glow);
    float alpha = clamp((crackMask * 0.88 + crater) * clamp(uOpacity, 0.0, 1.0), 0.0, 0.92);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

export function createSeismicCrackMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 1 },
    },
    vertexShader: DANGER_TELEGRAPH_VERT,
    fragmentShader: SEISMIC_CRACK_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    toneMapped: false,
  });
}

export function createSharedEnemyResources(): SharedEnemyResources {
  const toonGradient = createToonGradientTexture();
  const shadowTexture = createContactShadowTexture();
  const softPuffTexture = createSoftPuffTexture();
  const puffRingTexture = createPuffRingTexture();
  const chuchuEyeTexture = createChuchuEyeTexture();
  const hinoxEyeTexture = createHinoxEyeTexture();
  const guardianCeramicTexture = createGuardianCeramicTexture();
  const bloodMoonUniform = { value: 0 };

  const toon = (color: number, opts?: EnemyToonOpts & { map?: THREE.Texture }): THREE.MeshToonMaterial => {
    const mat = new THREE.MeshToonMaterial({
      color,
      gradientMap: toonGradient,
      map: opts?.map ?? null,
      emissive: opts?.emissive ?? 0x000000,
      emissiveIntensity: opts?.emissiveIntensity ?? 0,
      transparent: opts?.transparent ?? false,
      opacity: opts?.opacity ?? 1,
      side: opts?.side ?? THREE.FrontSide,
    });
    applyEnemySilhouetteShader(mat, opts ?? {}, bloodMoonUniform);
    return mat;
  };

  // Warm parchment-cream cel hit-flash with dark contour so adjacent flashing enemies stay distinct
  const hitFlashMat = createHitFlashMaterial();

  // Stronger soft-feathered contact shadow disc anchoring every enemy firmly to terrain
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x0c1410,
    alphaMap: shadowTexture,
    transparent: true,
    opacity: 0.68,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const eliteRingMat = new THREE.MeshBasicMaterial({
    color: 0xffc83d,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const bossRingMat = new THREE.MeshBasicMaterial({
    color: 0xff5500,
    transparent: true,
    opacity: 0.82,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const mats = {
    // Chuchus — glossy BotW gelatinous cel jelly (ref-016)
    chuchuBlueBody: toon(0x1f929b, {
      emissive: 0x07363e,
      emissiveIntensity: 0.3,
      transparent: true,
      opacity: 0.93,
      outlineColor: 0x09242c,
      outlineStrength: 0.82,
      outlineWidth: 0.35,
      rimColor: 0x72f2f8,
      rimStrength: 0.52,
      glossStrength: 0.95,
    }),
    chuchuBlueCore: new THREE.MeshBasicMaterial({
      color: 0x56dce6,
      transparent: true,
      opacity: 0.5,
    }),

    chuchuFireBody: toon(0xe64317, {
      emissive: 0x8f1e00,
      emissiveIntensity: 0.45,
      transparent: true,
      opacity: 0.94,
      outlineColor: 0x2a0c06,
      outlineStrength: 0.82,
      outlineWidth: 0.35,
      rimColor: 0xffc864,
      rimStrength: 0.5,
      glossStrength: 0.9,
    }),
    chuchuFireCore: new THREE.MeshBasicMaterial({
      color: 0xffe066,
      transparent: true,
      opacity: 0.72,
    }),
    chuchuFireEmber: new THREE.MeshBasicMaterial({
      color: 0xffb703,
    }),

    chuchuElecBody: toon(0xf2cf24, {
      emissive: 0x7a6200,
      emissiveIntensity: 0.4,
      transparent: true,
      opacity: 0.94,
      outlineColor: 0x261f08,
      outlineStrength: 0.84,
      outlineWidth: 0.36,
      rimColor: 0xfff8a6,
      rimStrength: 0.52,
      glossStrength: 0.9,
    }),
    chuchuElecCore: new THREE.MeshBasicMaterial({
      color: 0xfffbe0,
      transparent: true,
      opacity: 0.72,
    }),
    chuchuElecSpark: new THREE.MeshBasicMaterial({
      color: 0x7ef9ff,
    }),

    // Eyes & Accents (toneMapped: false on dynamic Blood Moon HDR eyes so they bloom against crimson gloom!)
    chuchuEye: new THREE.MeshBasicMaterial({ map: chuchuEyeTexture, color: new THREE.Color(0.92, 0.92, 0.92), toneMapped: false }),
    hinoxEye: new THREE.MeshBasicMaterial({ map: hinoxEyeTexture, color: new THREE.Color(0.94, 0.94, 0.94), toneMapped: false }),
    eyeWhite: new THREE.MeshBasicMaterial({ color: 0xebe6dc }),
    eyePupil: new THREE.MeshBasicMaterial({ color: 0x161824 }),
    eyeGold: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.95, 0.72, 0.06), toneMapped: false }),
    eyeCyanGlow: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.24, 0.96, 1.15), toneMapped: false }),
    eyeCrimsonGlow: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.8, 0.36, 0.54), toneMapped: false }),
    eyeAmberGlow: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.05, 0.44, 0.05), toneMapped: false }),
    darkShadow: new THREE.MeshBasicMaterial({ color: 0x181322 }),

    // Boko Raiders (ref-007: terracotta red #c84e27 / elite deep blue-teal #3f7a72)
    bokoSkin: toon(0xc84e27, {
      emissive: 0x2c0a04,
      emissiveIntensity: 0.16,
      outlineColor: 0x240c09,
      outlineStrength: 0.86,
      outlineWidth: 0.35,
      rimColor: 0xffcca0,
      rimStrength: 0.46,
    }),
    bokoEliteSkin: toon(0x3f7a72, {
      emissive: 0x0b2220,
      emissiveIntensity: 0.18,
      outlineColor: 0x0c1b1d,
      outlineStrength: 0.86,
      outlineWidth: 0.35,
      rimColor: 0xb4f0e4,
      rimStrength: 0.48,
    }),
    bokoBelly: toon(0xebb89a, {
      outlineColor: 0x2c1610,
      outlineStrength: 0.78,
      outlineWidth: 0.32,
      rimColor: 0xfff0d4,
      rimStrength: 0.3,
    }),
    bokoCloth: toon(0x463426, {
      outlineColor: 0x18110c,
      outlineStrength: 0.82,
      outlineWidth: 0.34,
      rimColor: 0xb89c7e,
      rimStrength: 0.25,
    }),
    bokoHorn: toon(0xf2e6c9, {
      outlineColor: 0x241d14,
      outlineStrength: 0.84,
      outlineWidth: 0.34,
      rimColor: 0xfffaf0,
      rimStrength: 0.35,
      bonePreserve: 0.72,
    }),
    bokoWood: toon(0x6e4322, {
      outlineColor: 0x1e1108,
      outlineStrength: 0.8,
      outlineWidth: 0.32,
      rimColor: 0xd4a474,
      rimStrength: 0.28,
    }),
    bokoSpike: toon(0xe6dec6, {
      outlineColor: 0x241d14,
      outlineStrength: 0.8,
      outlineWidth: 0.32,
      bonePreserve: 0.72,
    }),

    // Keese — deep dark-plum silhouette + high-contrast luminous yellow eye
    keeseBody: toon(0x2a143f, {
      emissive: 0x120721,
      emissiveIntensity: 0.24,
      outlineColor: 0x0c0614,
      outlineStrength: 0.78,
      outlineWidth: 0.34,
      rimColor: 0xb288f0,
      rimStrength: 0.48,
    }),
    keeseWing: toon(0x1e0e30, {
      side: THREE.DoubleSide,
      outlineColor: 0x0b0512,
      outlineStrength: 0.72,
      outlineWidth: 0.3,
      rimColor: 0x9b70de,
      rimStrength: 0.42,
    }),
    keeseWingInner: toon(0x452269, {
      side: THREE.DoubleSide,
      outlineColor: 0x11071c,
      outlineStrength: 0.76,
      outlineWidth: 0.3,
      rimColor: 0xc29eff,
      rimStrength: 0.44,
    }),

    // Stal-Knight — crisp high-value warm ivory bone with darker outline & joints (protected from turning pink in Blood Moon)
    boneIvory: toon(0xf5eed8, {
      emissive: 0x383226,
      emissiveIntensity: 0.20,
      outlineColor: 0x1a1512,
      outlineStrength: 0.9,
      outlineWidth: 0.38,
      rimColor: 0xfffdf2,
      rimStrength: 0.38,
      bonePreserve: 1.0,
    }),
    boneJoint: toon(0x2e2621, {
      outlineColor: 0x120e0c,
      outlineStrength: 0.85,
      outlineWidth: 0.34,
      rimColor: 0x9e9082,
      rimStrength: 0.2,
    }),
    rustIron: toon(0x5b5552, {
      outlineColor: 0x171413,
      outlineStrength: 0.86,
      outlineWidth: 0.34,
      rimColor: 0xd8d0c8,
      rimStrength: 0.36,
    }),
    shieldWood: toon(0x784c2b, {
      outlineColor: 0x1c1109,
      outlineStrength: 0.84,
      outlineWidth: 0.34,
      rimColor: 0xd9a87a,
      rimStrength: 0.3,
    }),
    shieldRim: toon(0x3f3c3a, {
      outlineColor: 0x141212,
      outlineStrength: 0.86,
      outlineWidth: 0.34,
      rimColor: 0xc4beb8,
      rimStrength: 0.34,
    }),

    // Wizzrobe
    wizzRobe: toon(0x2b62c9, {
      emissive: 0x0d2252,
      emissiveIntensity: 0.26,
      side: THREE.DoubleSide,
      outlineColor: 0x0e1834,
      outlineStrength: 0.84,
      outlineWidth: 0.34,
      rimColor: 0x9cd2ff,
      rimStrength: 0.44,
    }),
    wizzTrim: toon(0xf5c842, {
      emissive: 0x5c3e00,
      emissiveIntensity: 0.24,
      outlineColor: 0x261b08,
      outlineStrength: 0.82,
      outlineWidth: 0.32,
      rimColor: 0xfff5b8,
      rimStrength: 0.42,
    }),
    wizzStaff: toon(0x6e4322, {
      outlineColor: 0x1c1008,
      outlineStrength: 0.8,
      outlineWidth: 0.32,
    }),
    wizzOrb: new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.55, 0.42, 0.06),
      toneMapped: false,
    }),

    // Hinox Boss (ref-012: weathered burgundy-umber #7a524b, lighter belly & tattered olive rags)
    hinoxSkin: toon(0x7a524b, {
      emissive: 0x1d0e0d,
      emissiveIntensity: 0.14,
      outlineColor: 0x1c0f12,
      outlineStrength: 0.86,
      outlineWidth: 0.34,
      rimColor: 0xe8baa0,
      rimStrength: 0.44,
    }),
    hinoxBelly: toon(0xd4b28e, {
      outlineColor: 0x281814,
      outlineStrength: 0.78,
      outlineWidth: 0.3,
      rimColor: 0xfff0d6,
      rimStrength: 0.32,
    }),
    hinoxLoincloth: toon(0x555c42, {
      outlineColor: 0x181c14,
      outlineStrength: 0.84,
      outlineWidth: 0.34,
      rimColor: 0xbcc49c,
      rimStrength: 0.3,
    }),
    hinoxRope: toon(0x9e7d3c, {
      outlineColor: 0x241a0a,
      outlineStrength: 0.82,
      outlineWidth: 0.32,
      rimColor: 0xf0d68a,
      rimStrength: 0.32,
    }),
    hinoxHorn: toon(0xece0c5, {
      outlineColor: 0x221b14,
      outlineStrength: 0.84,
      outlineWidth: 0.34,
      rimColor: 0xfffaf0,
      rimStrength: 0.38,
      bonePreserve: 0.72,
    }),
    hinoxLeaf: toon(0x4a8c50, {
      outlineColor: 0x142616,
      outlineStrength: 0.82,
      outlineWidth: 0.34,
      rimColor: 0xbce69c,
      rimStrength: 0.38,
    }),
    hinoxGoldLoot: toon(0xf2c238, {
      emissive: 0x4a3100,
      emissiveIntensity: 0.24,
      outlineColor: 0x241806,
      outlineStrength: 0.82,
      outlineWidth: 0.32,
      rimColor: 0xfff6bd,
      rimStrength: 0.45,
    }),
    hinoxBlueLoot: toon(0x2b7fd4, {
      emissive: 0x0a2142,
      emissiveIntensity: 0.2,
      outlineColor: 0x0d1b30,
      outlineStrength: 0.82,
      outlineWidth: 0.32,
      rimColor: 0xa6dcff,
      rimStrength: 0.42,
    }),
    hinoxRubyLoot: new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.65, 0.16, 0.28),
      toneMapped: false,
    }),

    // Guardian Boss (ref-004/ref-011: dark teal Sheikah stone ceramic relief + warm bronze trim)
    guardianStone: toon(0x375862, {
      map: guardianCeramicTexture,
      emissive: 0x0c191e,
      emissiveIntensity: 0.18,
      outlineColor: 0x0d171c,
      outlineStrength: 0.86,
      outlineWidth: 0.34,
      rimColor: 0x9ce8f5,
      rimStrength: 0.44,
    }),
    guardianStoneDark: toon(0x21323a, {
      outlineColor: 0x0a1014,
      outlineStrength: 0.86,
      outlineWidth: 0.34,
      rimColor: 0x7ac2cf,
      rimStrength: 0.34,
    }),
    guardianBronze: toon(0x967142, {
      emissive: 0x261808,
      emissiveIntensity: 0.18,
      outlineColor: 0x1e140a,
      outlineStrength: 0.84,
      outlineWidth: 0.34,
      rimColor: 0xf7d89c,
      rimStrength: 0.42,
    }),
    guardianLegJoint: toon(0x2b3e46, {
      outlineColor: 0x0b1216,
      outlineStrength: 0.84,
      outlineWidth: 0.34,
      rimColor: 0x8ad0de,
      rimStrength: 0.36,
    }),

    // VFX puffs
    malicePuff: new THREE.MeshBasicMaterial({
      color: 0x9b2c7c,
      transparent: true,
      opacity: 0.9,
    }),
    cyanPuff: new THREE.MeshBasicMaterial({
      color: 0x54d8ff,
      transparent: true,
      opacity: 0.9,
    }),
    firePuff: new THREE.MeshBasicMaterial({
      color: 0xff6d24,
      transparent: true,
      opacity: 0.9,
    }),
    elecPuff: new THREE.MeshBasicMaterial({
      color: 0xffe44d,
      transparent: true,
      opacity: 0.9,
    }),
    bonePuff: new THREE.MeshBasicMaterial({
      color: 0xf4ecd8,
      transparent: true,
      opacity: 0.9,
    }),

    // Glossy translucent Chuchu jelly splat drops (matched to element colors)
    chuchuBlueJelly: toon(0x2cd4e2, {
      emissive: 0x0d5c68,
      emissiveIntensity: 0.42,
      transparent: true,
      opacity: 0.86,
      outlineColor: 0x0a2c36,
      outlineStrength: 0.65,
      outlineWidth: 0.30,
      rimColor: 0x9cfcff,
      rimStrength: 0.62,
      glossStrength: 1.0,
    }),
    chuchuFireJelly: toon(0xff6424, {
      emissive: 0x9e2800,
      emissiveIntensity: 0.55,
      transparent: true,
      opacity: 0.88,
      outlineColor: 0x361006,
      outlineStrength: 0.65,
      outlineWidth: 0.30,
      rimColor: 0xffd275,
      rimStrength: 0.64,
      glossStrength: 1.0,
    }),
    chuchuElecJelly: toon(0xffdd2e, {
      emissive: 0x8f7200,
      emissiveIntensity: 0.52,
      transparent: true,
      opacity: 0.88,
      outlineColor: 0x2e2408,
      outlineStrength: 0.65,
      outlineWidth: 0.30,
      rimColor: 0xfffcc2,
      rimStrength: 0.66,
      glossStrength: 1.0,
    }),
  };

  const geos = {
    unitSphere: new THREE.SphereGeometry(1, 14, 10),
    lowSphere: new THREE.SphereGeometry(1, 10, 8),
    unitBox: new THREE.BoxGeometry(1, 1, 1),
    unitCylinder: new THREE.CylinderGeometry(1, 1, 1, 10),
    unitCone: new THREE.ConeGeometry(1, 1, 10),
    shadowDisc: new THREE.CircleGeometry(1, 16),
    ringThin: new THREE.RingGeometry(0.82, 1.0, 24),
    puffPlane: new THREE.PlaneGeometry(2, 2),
    jellyDrop: new THREE.SphereGeometry(0.2, 10, 8),
    chuchuDome: createChuchuDomeGeometry(),
    eyeSphere: new THREE.SphereGeometry(0.14, 12, 10),
    pupilSphere: new THREE.SphereGeometry(0.068, 8, 6),
    octahedron: new THREE.OctahedronGeometry(1, 0),
  };

  geos.shadowDisc.rotateX(-Math.PI / 2);
  geos.ringThin.rotateX(-Math.PI / 2);
  geos.puffPlane.rotateX(-Math.PI / 2);

  // Pre-allocated daylight vs Blood Moon HDR eye colors for zero-allocation intensity updates
  const eyeGoldDay = new THREE.Color(0.95, 0.72, 0.06);
  const eyeGoldBm = new THREE.Color(3.8, 0.34, 0.38); // Saturated fiery crimson-red HDR bloom (ref-015)
  const eyeCyanDay = new THREE.Color(0.24, 0.96, 1.15);
  const eyeCyanBm = new THREE.Color(3.7, 0.30, 0.36); // Stal-Knight eyes shift to fiery Blood Moon scarlet
  const eyeAmberDay = new THREE.Color(1.05, 0.44, 0.05);
  const eyeAmberBm = new THREE.Color(3.5, 0.40, 0.24); // Wizzrobe eyes glow hot scarlet-amber
  const eyeCrimsonDay = new THREE.Color(2.4, 0.24, 0.32);
  const eyeCrimsonBm = new THREE.Color(4.0, 0.36, 0.42);
  const eyeTexDay = new THREE.Color(0.93, 0.93, 0.93);
  const chuchuEyeBm = new THREE.Color(2.9, 0.38, 0.44); // Illuminates iris + magenta ring with fiery crimson bloom
  const hinoxEyeBm = new THREE.Color(2.7, 0.40, 0.48); // Cyclops eye radiates ominous crimson glow
  const pupilDay = new THREE.Color(0x161824);
  const pupilBm = new THREE.Color(0x2c0512);

  const setBloodMoonIntensity = (intensity: number): void => {
    const bm = Number.isFinite(intensity) ? Math.max(0, Math.min(1, intensity)) : 0;
    bloodMoonUniform.value = bm;

    mats.eyeGold.color.copy(eyeGoldDay).lerp(eyeGoldBm, bm);
    mats.eyeCyanGlow.color.copy(eyeCyanDay).lerp(eyeCyanBm, bm);
    mats.eyeAmberGlow.color.copy(eyeAmberDay).lerp(eyeAmberBm, bm);
    mats.eyeCrimsonGlow.color.copy(eyeCrimsonDay).lerp(eyeCrimsonBm, bm);
    mats.chuchuEye.color.copy(eyeTexDay).lerp(chuchuEyeBm, bm);
    mats.hinoxEye.color.copy(eyeTexDay).lerp(hinoxEyeBm, bm);
    mats.eyePupil.color.copy(pupilDay).lerp(pupilBm, bm);
  };

  const dispose = () => {
    toonGradient.dispose();
    shadowTexture.dispose();
    softPuffTexture.dispose();
    puffRingTexture.dispose();
    chuchuEyeTexture.dispose();
    hinoxEyeTexture.dispose();
    guardianCeramicTexture.dispose();
    hitFlashMat.dispose();
    shadowMat.dispose();
    eliteRingMat.dispose();
    bossRingMat.dispose();
    Object.values(mats).forEach((m) => m.dispose());
    Object.values(geos).forEach((g) => g.dispose());
  };

  return {
    toonGradient,
    shadowTexture,
    softPuffTexture,
    puffRingTexture,
    chuchuEyeTexture,
    hinoxEyeTexture,
    hitFlashMat,
    shadowMat,
    eliteRingMat,
    bossRingMat,
    bloodMoonUniform,
    setBloodMoonIntensity,
    mats,
    geos,
    dispose,
  };
}
