import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { EnemyKind } from '../types';
import type { SharedEnemyResources } from './EnemyMaterials';
import { createEnemyRig } from './EnemyFactory';

/**
 * The 8 regular enemy instanced buckets (bosses Hinox & Guardian stay articulated rigs).
 */
export type InstancedEnemyBucketId =
  | 'chuchuBlue'
  | 'chuchuFire'
  | 'chuchuElectric'
  | 'boko'
  | 'bokoElite'
  | 'keese'
  | 'stalknight'
  | 'wizzrobe';

export const ALL_INSTANCED_BUCKETS: readonly InstancedEnemyBucketId[] = [
  'chuchuBlue',
  'chuchuFire',
  'chuchuElectric',
  'boko',
  'bokoElite',
  'keese',
  'stalknight',
  'wizzrobe',
] as const;

export function getInstancedBucketId(kind: EnemyKind, isElite: boolean): InstancedEnemyBucketId | null {
  switch (kind) {
    case 'chuchuBlue':
      return 'chuchuBlue';
    case 'chuchuFire':
      return 'chuchuFire';
    case 'chuchuElectric':
      return 'chuchuElectric';
    case 'boko':
      return isElite ? 'bokoElite' : 'boko';
    case 'keese':
      return 'keese';
    case 'stalknight':
      return 'stalknight';
    case 'wizzrobe':
      return 'wizzrobe';
    case 'hinox':
    case 'guardian':
      return null;
  }
}

interface BucketConfig {
  enemyKind: EnemyKind;
  isEliteVariant: boolean;
  capacity: number;
  animKind: number; // 0=chuchu, 1=boko, 2=keese, 3=stalknight, 4=wizzrobe
  transparent: boolean;
  opacity: number;
  outlineColor: number;
  outlineStrength: number;
  outlineWidth: number;
  rimColor: number;
  rimStrength: number;
  glossStrength: number;
  useChuchuEyeMap: boolean;
  bloodMoonEyeColor: [number, number, number];
  doubleSide?: boolean;
}

const BUCKET_CONFIGS: Record<InstancedEnemyBucketId, BucketConfig> = {
  chuchuBlue: {
    enemyKind: 'chuchuBlue',
    isEliteVariant: false,
    capacity: 240,
    animKind: 0,
    transparent: true,
    opacity: 0.93,
    outlineColor: 0x09242c,
    outlineStrength: 0.82,
    outlineWidth: 0.35,
    rimColor: 0x72f2f8,
    rimStrength: 0.52,
    glossStrength: 0.95,
    useChuchuEyeMap: true,
    bloodMoonEyeColor: [2.9, 0.38, 0.44],
  },
  chuchuFire: {
    enemyKind: 'chuchuFire',
    isEliteVariant: false,
    capacity: 160,
    animKind: 0,
    transparent: true,
    opacity: 0.94,
    outlineColor: 0x2a0c06,
    outlineStrength: 0.82,
    outlineWidth: 0.35,
    rimColor: 0xffc864,
    rimStrength: 0.50,
    glossStrength: 0.90,
    useChuchuEyeMap: true,
    bloodMoonEyeColor: [2.9, 0.38, 0.44],
  },
  chuchuElectric: {
    enemyKind: 'chuchuElectric',
    isEliteVariant: false,
    capacity: 160,
    animKind: 0,
    transparent: true,
    opacity: 0.94,
    outlineColor: 0x261f08,
    outlineStrength: 0.84,
    outlineWidth: 0.36,
    rimColor: 0xfff8a6,
    rimStrength: 0.52,
    glossStrength: 0.90,
    useChuchuEyeMap: true,
    bloodMoonEyeColor: [2.9, 0.38, 0.44],
  },
  boko: {
    enemyKind: 'boko',
    isEliteVariant: false,
    capacity: 240,
    animKind: 1,
    transparent: false,
    opacity: 1.0,
    outlineColor: 0x240c09,
    outlineStrength: 0.86,
    outlineWidth: 0.35,
    rimColor: 0xffcca0,
    rimStrength: 0.46,
    glossStrength: 0.0,
    useChuchuEyeMap: false,
    bloodMoonEyeColor: [3.4, 0.32, 0.36],
  },
  bokoElite: {
    enemyKind: 'boko',
    isEliteVariant: true,
    capacity: 120,
    animKind: 1,
    transparent: false,
    opacity: 1.0,
    outlineColor: 0x0c1b1d,
    outlineStrength: 0.86,
    outlineWidth: 0.35,
    rimColor: 0xb4f0e4,
    rimStrength: 0.48,
    glossStrength: 0.0,
    useChuchuEyeMap: false,
    bloodMoonEyeColor: [3.4, 0.32, 0.36],
  },
  keese: {
    enemyKind: 'keese',
    isEliteVariant: false,
    capacity: 200,
    animKind: 2,
    transparent: false,
    opacity: 1.0,
    outlineColor: 0x0c0614,
    outlineStrength: 0.78,
    outlineWidth: 0.34,
    rimColor: 0xb288f0,
    rimStrength: 0.48,
    glossStrength: 0.0,
    useChuchuEyeMap: false,
    bloodMoonEyeColor: [3.4, 0.32, 0.36],
    doubleSide: true,
  },
  stalknight: {
    enemyKind: 'stalknight',
    isEliteVariant: false,
    capacity: 160,
    animKind: 3,
    transparent: false,
    opacity: 1.0,
    outlineColor: 0x1a1512,
    outlineStrength: 0.90,
    outlineWidth: 0.38,
    rimColor: 0xfffdf2,
    rimStrength: 0.38,
    glossStrength: 0.0,
    useChuchuEyeMap: false,
    bloodMoonEyeColor: [3.4, 0.30, 0.36],
  },
  wizzrobe: {
    enemyKind: 'wizzrobe',
    isEliteVariant: false,
    capacity: 120,
    animKind: 4,
    transparent: false,
    opacity: 1.0,
    outlineColor: 0x0e1834,
    outlineStrength: 0.84,
    outlineWidth: 0.34,
    rimColor: 0x9cd2ff,
    rimStrength: 0.44,
    glossStrength: 0.0,
    useChuchuEyeMap: false,
    bloodMoonEyeColor: [3.3, 0.38, 0.24],
    doubleSide: true,
  },
};

const SHADOW_POOL_CAP = 1024;
const ELITE_RING_CAP = 256;
const DEATH_RING_CAP = 64;
const DEATH_PUFF_CAP = 512;
const JELLY_DROP_CAP = 96;
const WIZZ_ORB_CAP = 48;

/**
 * Shared GLSL procedural vertex animation function run identically by BOTH
 * Body and Eyes InstancedMeshes so eyes/orbs never detach from bodies.
 *
 * aPartInfo.x = partId (0=body, 1=head, 2=leftArm, 3=rightArm, 4=leftLeg, 5=rightLeg,
 *                       6=orbitDecor / staffOrb, 7=leftWing, 8=rightWing)
 * aAnim = vec4(animT, squashY, extraAmpOrCharge, squashXZ)
 */
const ENEMY_ANIM_GLSL = /* glsl */ `
attribute vec4 aPartInfo;
attribute vec4 aAnim;
attribute float aFlash;

uniform float uAnimKind;
uniform vec3 uOrbCenter;

vec3 enemyRotX( vec3 v, float a ) {
	float c = cos( a );
	float s = sin( a );
	return vec3( v.x, v.y * c - v.z * s, v.y * s + v.z * c );
}

vec3 enemyRotY( vec3 v, float a ) {
	float c = cos( a );
	float s = sin( a );
	return vec3( v.x * c + v.z * s, v.y, -v.x * s + v.z * c );
}

vec3 enemyRotZ( vec3 v, float a ) {
	float c = cos( a );
	float s = sin( a );
	return vec3( v.x * c - v.y * s, v.x * s + v.y * c, v.z );
}

void applyInstancedEnemyAnim(
	in vec3 inPos,
	in vec3 inNorm,
	in vec4 partInfo,
	in vec4 anim,
	out vec3 outPos,
	out vec3 outNorm
) {
	vec3 p = inPos;
	vec3 n = inNorm;
	float partId = partInfo.x;
	float t = anim.x;
	float sqY = max( 0.05, anim.y );
	float extra = anim.z;
	float sqXZ = max( 0.05, anim.w );

	if ( uAnimKind < 0.5 ) {
		// 0: Chuchu (Blue, Fire, Electric) — jelly bounce + elastic squash + orbiting sparks/embers
		float amp = clamp( extra, 0.0, 1.0 );
		if ( partId > 5.5 && partId < 6.5 ) {
			float orbAng = t * 4.4;
			p = enemyRotY( p, orbAng );
			n = enemyRotY( n, orbAng );
			p.y += sin( t * 4.5 ) * 0.08 * amp;
		}
		float hopWave = sin( t * 5.8 );
		float hopLift = max( 0.0, hopWave ) * amp;
		float jellySq = ( hopWave < 0.0 ? hopWave * 0.20 : hopLift * 0.26 ) * amp;
		float jXZ = 1.0 - jellySq * 0.55;
		float jY = 1.0 + jellySq;
		p.x *= jXZ;
		p.z *= jXZ;
		p.y *= jY;
		float roll = cos( t * 2.9 ) * 0.08 * amp;
		p = enemyRotZ( p, roll );
		n = enemyRotZ( n, roll );
		p.y += hopLift * 0.56;
	} else if ( uAnimKind < 1.5 ) {
		// 1: Boko / BokoElite — energetic waddle, forward charge lean, club shake, leg stride
		float amp = clamp( extra, 0.0, 1.0 );
		float stride = t * 9.5;
		float swing = sin( stride ) * amp;

		if ( partId > 0.5 && partId < 1.5 ) {
			vec3 piv = vec3( 0.0, 1.2, 0.12 );
			float hz = -swing * 0.12;
			float hx = sin( stride * 2.0 ) * 0.08 * amp;
			p -= piv;
			p = enemyRotZ( enemyRotX( p, hx ), hz );
			n = enemyRotZ( enemyRotX( n, hx ), hz );
			p += piv;
		} else if ( partId > 1.5 && partId < 2.5 ) {
			vec3 piv = vec3( -0.46, 0.95, 0.0 );
			float ax = -swing * 0.75;
			p -= piv;
			p = enemyRotX( p, ax );
			n = enemyRotX( n, ax );
			p += piv;
		} else if ( partId > 2.5 && partId < 3.5 ) {
			vec3 piv = vec3( 0.46, 0.95, 0.0 );
			float ax = ( -0.55 + sin( stride + 0.6 ) * 0.65 ) * amp;
			p -= piv;
			p = enemyRotX( p, ax );
			n = enemyRotX( n, ax );
			p += piv;
		} else if ( partId > 3.5 && partId < 4.5 ) {
			vec3 piv = vec3( -0.2, 0.38, 0.0 );
			float lx = swing * 0.72;
			p -= piv;
			p = enemyRotX( p, lx );
			n = enemyRotX( n, lx );
			p += piv;
		} else if ( partId > 4.5 && partId < 5.5 ) {
			vec3 piv = vec3( 0.2, 0.38, 0.0 );
			float rx = -swing * 0.72;
			p -= piv;
			p = enemyRotX( p, rx );
			n = enemyRotX( n, rx );
			p += piv;
		}

		float bRoll = swing * 0.14;
		float bLean = 0.14 * amp;
		p = enemyRotZ( enemyRotX( p, bLean ), bRoll );
		n = enemyRotZ( enemyRotX( n, bLean ), bRoll );
		p.y += abs( swing ) * 0.14;
	} else if ( uAnimKind < 2.5 ) {
		// 2: Keese — hinged bat wing flap (using partId + abs(position.x) hinge) & swooping hover
		float amp = clamp( extra, 0.0, 1.0 );
		float flap = sin( t * 14.5 ) * amp;
		if ( partId > 6.5 && partId < 7.5 ) {
			vec3 piv = vec3( -0.24, 0.06, -0.02 );
			float ang = -0.1 + flap * 0.72;
			float wingMask = smoothstep( 0.0, 0.06, max( 0.0, -p.x - 0.18 ) );
			p -= piv;
			p = enemyRotZ( p, ang * wingMask );
			n = enemyRotZ( n, ang * wingMask );
			p += piv;
		} else if ( partId > 7.5 && partId < 8.5 ) {
			vec3 piv = vec3( 0.24, 0.06, -0.02 );
			float ang = 0.1 - flap * 0.72;
			float wingMask = smoothstep( 0.0, 0.06, max( 0.0, p.x - 0.18 ) );
			p -= piv;
			p = enemyRotZ( p, ang * wingMask );
			n = enemyRotZ( n, ang * wingMask );
			p += piv;
		}
		float roll = sin( t * 3.1 ) * 0.20 * amp;
		float pitch = 0.22 * amp;
		p = enemyRotZ( enemyRotX( p, pitch ), roll );
		n = enemyRotZ( enemyRotX( n, pitch ), roll );
		p.y += sin( t * 4.2 ) * 0.34 * amp;
	} else if ( uAnimKind < 3.5 ) {
		// 3: Stal-Knight — clacky skull rattle, marching bone legs, shield & broadsword swing
		float amp = clamp( extra, 0.0, 1.0 );
		float march = t * 7.2;
		float swing = sin( march ) * amp;

		if ( partId > 0.5 && partId < 1.5 ) {
			vec3 piv = vec3( 0.0, 1.4, 0.02 );
			float hy = sin( t * 3.4 ) * 0.16 * amp;
			float hz = sin( march * 2.0 ) * 0.09 * amp;
			p -= piv;
			p = enemyRotZ( enemyRotY( p, hy ), hz );
			n = enemyRotZ( enemyRotY( n, hy ), hz );
			p += piv;
		} else if ( partId > 1.5 && partId < 2.5 ) {
			vec3 piv = vec3( -0.34, 1.12, 0.0 );
			float ax = ( -0.25 + swing * 0.22 ) * amp;
			p -= piv;
			p = enemyRotX( p, ax );
			n = enemyRotX( n, ax );
			p += piv;
		} else if ( partId > 2.5 && partId < 3.5 ) {
			vec3 piv = vec3( 0.34, 1.12, 0.0 );
			float ax = ( -0.28 - swing * 0.55 ) * amp;
			p -= piv;
			p = enemyRotX( p, ax );
			n = enemyRotX( n, ax );
			p += piv;
		} else if ( partId > 3.5 && partId < 4.5 ) {
			vec3 piv = vec3( -0.14, 0.52, 0.0 );
			float lx = swing * 0.62;
			p -= piv;
			p = enemyRotX( p, lx );
			n = enemyRotX( n, lx );
			p += piv;
		} else if ( partId > 4.5 && partId < 5.5 ) {
			vec3 piv = vec3( 0.14, 0.52, 0.0 );
			float rx = -swing * 0.62;
			p -= piv;
			p = enemyRotX( p, rx );
			n = enemyRotX( n, rx );
			p += piv;
		}

		float bRoll = swing * 0.07;
		p = enemyRotZ( p, bRoll );
		n = enemyRotZ( n, bRoll );
		p.y += abs( swing ) * 0.08;
	} else {
		// 4: Wizzrobe — hovering prance, swaying sleeves, spinning & charging staff orb
		float amp = extra < -0.5 ? 0.0 : 1.0;
		float castCharge = clamp( extra, 0.0, 1.0 );

		if ( partId > 0.5 && partId < 1.5 ) {
			vec3 piv = vec3( 0.0, 1.32, 0.02 );
			float hz = -sin( t * 2.8 ) * 0.14 * amp;
			p -= piv;
			p = enemyRotZ( p, hz );
			n = enemyRotZ( n, hz );
			p += piv;
		} else if ( partId > 1.5 && partId < 2.5 ) {
			vec3 piv = vec3( -0.34, 0.96, 0.04 );
			float ax = sin( t * 4.2 ) * 0.35 * amp;
			p -= piv;
			p = enemyRotX( p, ax );
			n = enemyRotX( n, ax );
			p += piv;
		} else if ( partId > 2.5 && partId < 3.5 ) {
			vec3 piv = vec3( 0.34, 0.96, 0.04 );
			float ax = ( -0.35 + cos( t * 4.2 ) * 0.35 ) * amp;
			p -= piv;
			p = enemyRotX( p, ax );
			n = enemyRotX( n, ax );
			p += piv;
		} else if ( partId > 5.5 && partId < 6.5 ) {
			// Spinning glowing arcane staff orb with imminent cast-charge swell
			float pulse = 1.0 + sin( t * ( 8.0 + castCharge * 18.0 ) ) * 0.16 + castCharge * 0.58;
			p -= uOrbCenter;
			p = enemyRotY( p, t * 4.8 ) * pulse;
			n = enemyRotY( n, t * 4.8 );
			p += uOrbCenter;
			// Ride along with right arm / staff pivot
			vec3 piv = vec3( 0.34, 0.96, 0.04 );
			float ax = ( -0.35 + cos( t * 4.2 ) * 0.35 ) * amp;
			p -= piv;
			p = enemyRotX( p, ax );
			n = enemyRotX( n, ax );
			p += piv;
		}

		float roll = sin( t * 2.8 ) * 0.16 * amp;
		float pitch = ( 0.12 + cos( t * 3.6 ) * 0.06 ) * amp;
		p = enemyRotZ( enemyRotX( p, pitch ), roll );
		n = enemyRotZ( enemyRotX( n, pitch ), roll );
		p.y += sin( t * 3.6 ) * 0.34 * amp;
	}

	// Elastic impact squash-and-stretch & death anticipation swell around local origin
	p.x *= sqXZ;
	p.z *= sqXZ;
	p.y *= sqY;

	float nLen = length( n );
	outNorm = nLen > 1e-4 ? n / nLen : vec3( 0.0, 1.0, 0.0 );
	outPos = p;
}
`;

function createInstancedBodyMaterial(
  cfg: BucketConfig,
  res: SharedEnemyResources,
  orbCenter: THREE.Vector3,
): THREE.MeshToonMaterial {
  const mat = new THREE.MeshToonMaterial({
    color: 0xffffff,
    vertexColors: true,
    gradientMap: res.toonGradient,
    transparent: cfg.transparent,
    opacity: cfg.opacity,
    side: cfg.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
  });

  const outlineColor = new THREE.Color(cfg.outlineColor);
  const rimColor = new THREE.Color(cfg.rimColor);
  const cacheKey = `instanced-enemy-body-v1-${cfg.transparent ? 't' : 'o'}-${cfg.doubleSide ? 'd' : 'f'}`;
  mat.customProgramCacheKey = () => cacheKey;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uAnimKind = { value: cfg.animKind };
    shader.uniforms.uOrbCenter = { value: orbCenter };
    shader.uniforms.uOutlineColor = { value: outlineColor };
    shader.uniforms.uOutlineStrength = { value: cfg.outlineStrength };
    shader.uniforms.uOutlineWidth = { value: cfg.outlineWidth };
    shader.uniforms.uRimColor = { value: rimColor };
    shader.uniforms.uRimStrength = { value: cfg.rimStrength };
    shader.uniforms.uGlossStrength = { value: cfg.glossStrength };
    shader.uniforms.uBloodMoon = res.bloodMoonUniform;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
#include <common>
${ENEMY_ANIM_GLSL}
varying vec4 vPartInfo;
varying float vFlash;
`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `
#include <beginnormal_vertex>
vec3 instAnimPos;
vec3 instAnimNorm;
applyInstancedEnemyAnim( position, objectNormal, aPartInfo, aAnim, instAnimPos, instAnimNorm );
objectNormal = instAnimNorm;
vPartInfo = aPartInfo;
vFlash = aFlash;
`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
vec3 transformed = instAnimPos;
`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
#include <common>
uniform vec3 uOutlineColor;
uniform float uOutlineStrength;
uniform float uOutlineWidth;
uniform vec3 uRimColor;
uniform float uRimStrength;
uniform float uGlossStrength;
uniform float uBloodMoon;
varying vec4 vPartInfo;
varying float vFlash;
`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `
#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * vPartInfo.z;
`,
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
	{
		float nLen = length( geometryNormal );
		vec3 nView = nLen > 1e-4 ? geometryNormal / nLen : vec3( 0.0, 0.0, 1.0 );
		float vLen = length( geometryViewDir );
		vec3 vView = vLen > 1e-4 ? geometryViewDir / vLen : vec3( 0.0, 0.0, 1.0 );
		float ndotv = clamp( dot( nView, vView ), 0.0, 1.0 );
		float fresnel = 1.0 - ndotv;

		vec3 rawUp = ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz;
		float upLen = length( rawUp );
		vec3 upView = upLen > 1e-4 ? rawUp / upLen : vec3( 0.0, 1.0, 0.0 );
		float upFacing = clamp( dot( nView, upView ) * 0.5 + 0.5, 0.0, 1.0 );
		float upperMask = smoothstep( 0.24, 0.84, upFacing );

		float directLum = max( 0.0, dot( reflectedLight.directDiffuse, vec3( 0.2126, 0.7152, 0.0722 ) ) );
		float indirectLum = max( 0.0, dot( reflectedLight.indirectDiffuse, vec3( 0.2126, 0.7152, 0.0722 ) ) );
		float litFactor = clamp( directLum / max( directLum + indirectLum, 0.001 ), 0.0, 1.0 );
		float shadowMask = 1.0 - smoothstep( 0.14, 0.56, litFactor );

		float bm = clamp( uBloodMoon, 0.0, 1.0 );
		float bonePreserve = vPartInfo.y;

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
			if ( bonePreserve > 0.01 ) {
				vec3 ivoryLit = vec3( 0.74, 0.68, 0.58 ) * mix( 0.30, 0.84, litFactor );
				vec3 ivoryPlum = mix( ivoryLit, plumShadow + vec3( 0.055, 0.025, 0.045 ), shadowMask * 0.75 );
				outgoingLight = mix( outgoingLight, ivoryPlum, bm * bonePreserve * 0.80 );
			}
			vec3 bmShadowed = max( outgoingLight * vec3( 0.60, 0.36, 0.52 ), plumShadow );
			outgoingLight = mix( outgoingLight, bmShadowed, bm * shadowMask * 0.84 );
			outgoingLight = max( outgoingLight, plumShadow * ( 0.62 * bm ) );
		}

		// Keep normal shaded enemy albedo safely below selective bloom threshold (<= 0.93 linear)
		float bodyMax = max( outgoingLight.r, max( outgoingLight.g, outgoingLight.b ) );
		if ( bodyMax > 0.82 ) {
			float excess = bodyMax - 0.82;
			float compressed = 0.82 + ( excess / ( 1.0 + excess * 7.5 ) ) * 0.11;
			outgoingLight *= compressed / max( bodyMax, 1e-4 );
		}

		// Blend crisp dark silhouette contour (deep wine-plum in Blood Moon)
		vec3 activeOutline = mix( uOutlineColor, vec3( 0.045, 0.010, 0.024 ), bm );
		outgoingLight = mix( outgoingLight, activeOutline, contourMask * ( 1.0 - bm * 0.22 ) );

		// Dramatic Blood Moon HDR crimson-scarlet silhouette rim light (#d70012, ref-015)
		if ( bm > 0.001 ) {
			float bmRim = smoothstep( 0.26, 0.74, fresnel ) * ( 0.45 + 0.55 * upperMask );
			float bmCrest = smoothstep( 0.62, 0.94, fresnel ) * upperMask;
			outgoingLight += ( vec3( 2.15, 0.06, 0.12 ) * bmRim + vec3( 0.55, 0.02, 0.04 ) * bmCrest ) * bm;
		}

		// Per-instance warm parchment cel hit-flash (0xfff2dc) preserving dark ink contour!
		float fl = clamp( vFlash, 0.0, 1.0 );
		if ( fl > 0.001 ) {
			float flLit = smoothstep( -0.25, 0.48, dot( nView, vec3( 0.402, 0.754, 0.503 ) ) );
			vec3 creamBase = mix( vec3( 0.76, 0.70, 0.60 ), vec3( 0.96, 0.93, 0.84 ), flLit );
			float flContour = 1.0 - smoothstep( 0.16, 0.38, ndotv );
			vec3 flashCol = mix( creamBase, vec3( 0.10, 0.06, 0.05 ), flContour * 0.90 );
			outgoingLight = mix( outgoingLight, flashCol, fl );
		}

		// NaN/Inf-safe HDR clamp (<= 3.5)
		outgoingLight = clamp( outgoingLight, vec3( 0.0 ), vec3( 3.5 ) );
	}
	#include <opaque_fragment>
`,
      );
  };

  return mat;
}

function createInstancedEyesMaterial(
  cfg: BucketConfig,
  res: SharedEnemyResources,
  orbCenter: THREE.Vector3,
): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    vertexColors: true,
    map: cfg.useChuchuEyeMap ? res.chuchuEyeTexture : null,
    toneMapped: false,
  });

  const bmEyeColor = new THREE.Color(
    cfg.bloodMoonEyeColor[0],
    cfg.bloodMoonEyeColor[1],
    cfg.bloodMoonEyeColor[2],
  );
  const cacheKey = `instanced-enemy-eyes-v1-${cfg.useChuchuEyeMap ? 'tex' : 'vc'}`;
  mat.customProgramCacheKey = () => cacheKey;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uAnimKind = { value: cfg.animKind };
    shader.uniforms.uOrbCenter = { value: orbCenter };
    shader.uniforms.uBloodMoon = res.bloodMoonUniform;
    shader.uniforms.uBloodMoonEyeColor = { value: bmEyeColor };
    shader.uniforms.uUseEyeMap = { value: cfg.useChuchuEyeMap ? 1.0 : 0.0 };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
#include <common>
${ENEMY_ANIM_GLSL}
varying vec4 vPartInfo;
varying float vFlash;
varying float vExtra;
`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
vec3 instAnimPos;
vec3 instAnimNorm;
applyInstancedEnemyAnim( position, normal, aPartInfo, aAnim, instAnimPos, instAnimNorm );
vec3 transformed = instAnimPos;
vPartInfo = aPartInfo;
vFlash = aFlash;
vExtra = aAnim.z;
`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
#include <common>
uniform float uBloodMoon;
uniform vec3 uBloodMoonEyeColor;
uniform float uUseEyeMap;
varying vec4 vPartInfo;
varying float vFlash;
varying float vExtra;
`,
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
	{
		float bm = clamp( uBloodMoon, 0.0, 1.0 );
		float role = vPartInfo.z;
		if ( uUseEyeMap > 0.5 ) {
			// Textured Chuchu ringed eyes: daylight 0.93 -> Blood Moon fiery HDR crimson bloom
			outgoingLight *= mix( vec3( 0.93 ), uBloodMoonEyeColor, bm );
		} else if ( role > 1.5 ) {
			// Wizzrobe arcane staff orb: vibrant HDR fiery orange + cast-charge intensity lift
			float chargeBoost = 1.0 + clamp( vExtra, 0.0, 1.0 ) * 0.55;
			outgoingLight *= chargeBoost;
			outgoingLight = mix( outgoingLight, vec3( 3.1, 0.34, 0.24 ), bm * 0.45 );
		} else if ( role > 0.5 ) {
			// Glowing iris: daylight vertex HDR color -> Blood Moon HDR crimson-magenta bloom
			outgoingLight = mix( outgoingLight, uBloodMoonEyeColor, bm );
		} else {
			// Dark pupil: stays crisp dark ink (shifts subtly to deep wine-plum under Blood Moon)
			outgoingLight = mix( outgoingLight, vec3( 0.025, 0.002, 0.006 ), bm );
		}

		// Subtle hit-flash tint while preserving eye readability
		float fl = clamp( vFlash, 0.0, 1.0 );
		if ( fl > 0.001 ) {
			outgoingLight = mix( outgoingLight, vec3( 0.96, 0.93, 0.84 ), fl * 0.55 );
		}

		outgoingLight = clamp( outgoingLight, vec3( 0.0 ), vec3( 3.5 ) );
	}
	#include <opaque_fragment>
`,
      );
  };

  return mat;
}

/**
 * Normalizes a sub-mesh geometry (baked with matrix + linear RGB vertex color + aPartInfo)
 * so every part has identical non-indexed attributes for mergeGeometries().
 */
function bakePartGeometry(
  sourceGeo: THREE.BufferGeometry,
  relMatrix: THREE.Matrix4,
  linearColor: THREE.Color,
  partId: number,
  bonePreserve: number,
  selfEmissiveOrRole: number,
  flashMask: number,
): THREE.BufferGeometry {
  const g = sourceGeo.index ? sourceGeo.toNonIndexed() : sourceGeo.clone();
  g.applyMatrix4(relMatrix);

  if (!g.getAttribute('normal')) {
    g.computeVertexNormals();
  }

  const posAttr = g.getAttribute('position');
  const vertCount = posAttr.count;

  if (!g.getAttribute('uv')) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(vertCount * 2), 2));
  }

  // Strip any unexpected attributes so all parts have identical attribute keys
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv') {
      g.deleteAttribute(key);
    }
  }

  const colors = new Float32Array(vertCount * 3);
  const r = linearColor.r;
  const gr = linearColor.g;
  const b = linearColor.b;
  for (let i = 0; i < vertCount; i++) {
    const i3 = i * 3;
    colors[i3] = r;
    colors[i3 + 1] = gr;
    colors[i3 + 2] = b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const partInfo = new Float32Array(vertCount * 4);
  for (let i = 0; i < vertCount; i++) {
    const i4 = i * 4;
    partInfo[i4] = partId;
    partInfo[i4 + 1] = bonePreserve;
    partInfo[i4 + 2] = selfEmissiveOrRole;
    partInfo[i4 + 3] = flashMask;
  }
  g.setAttribute('aPartInfo', new THREE.BufferAttribute(partInfo, 4));

  return g;
}

interface BakedPrototype {
  bodyGeo: THREE.BufferGeometry;
  eyesGeo: THREE.BufferGeometry;
  orbCenter: THREE.Vector3;
}

const WHITE_LINEAR = new THREE.Color(1, 1, 1);

function bakeBucketPrototype(
  bucketId: InstancedEnemyBucketId,
  cfg: BucketConfig,
  res: SharedEnemyResources,
): BakedPrototype {
  const rig = createEnemyRig(cfg.enemyKind, res, { isElite: cfg.isEliteVariant });
  // Reset visualRoot scale to unit so prototype is baked at unscaled bodyGroup space
  rig.visualRoot.scale.set(1, 1, 1);
  rig.root.updateMatrixWorld(true);

  const invBodyWorld = new THREE.Matrix4().copy(rig.bodyGroup.matrixWorld).invert();
  const relMat = new THREE.Matrix4();
  const orbCenter = new THREE.Vector3(0.69, 1.80, 0.45);

  const bodyParts: THREE.BufferGeometry[] = [];
  const eyeParts: THREE.BufferGeometry[] = [];

  const boneMaterials = new Set<THREE.Material>([res.mats.boneIvory]);
  const hornMaterials = new Set<THREE.Material>([res.mats.bokoHorn, res.mats.bokoSpike]);
  const eyeGlowMaterials = new Set<THREE.Material>([
    res.mats.chuchuEye,
    res.mats.eyeGold,
    res.mats.eyeCyanGlow,
    res.mats.eyeCrimsonGlow,
    res.mats.eyeAmberGlow,
  ]);
  const eyePupilMaterials = new Set<THREE.Material>([res.mats.eyePupil]);

  const walk = (obj: THREE.Object3D, currentPartId: number): void => {
    let partId = currentPartId;
    if (obj === rig.head) partId = 1;
    else if (obj === rig.leftArm) partId = 2;
    else if (obj === rig.rightArm) partId = 3;
    else if (obj === rig.leftLeg) partId = 4;
    else if (obj === rig.rightLeg) partId = 5;
    else if (obj === rig.orbitDecor || obj === rig.staffOrb) partId = 6;
    else if (obj === rig.leftWing) partId = 7;
    else if (obj === rig.rightWing) partId = 8;

    if (obj instanceof THREE.Mesh) {
      const mat = obj.material as THREE.Material;
      relMat.multiplyMatrices(invBodyWorld, obj.matrixWorld);

      if (obj === rig.staffOrb) {
        orbCenter.set(0, 0, 0).applyMatrix4(relMat);
      }

      // Skip occluded inner Chuchu core sphere (keep Fire Chuchu eyebrows which are unitBox!)
      const isHiddenChuchuCore =
        (mat === res.mats.chuchuBlueCore ||
          mat === res.mats.chuchuFireCore ||
          mat === res.mats.chuchuElecCore) &&
        obj.geometry === res.geos.lowSphere;

      if (!isHiddenChuchuCore) {
        const matColor =
          'color' in mat && mat.color instanceof THREE.Color ? mat.color : WHITE_LINEAR;

        if (mat === res.mats.chuchuEye) {
          // Preserve white vertex color so chuchuEyeTexture colors stay exact
          eyeParts.push(bakePartGeometry(obj.geometry, relMat, WHITE_LINEAR, partId, 0, 1.0, 1.0));
        } else if (mat === res.mats.wizzOrb) {
          eyeParts.push(bakePartGeometry(obj.geometry, relMat, matColor, 6, 0, 2.0, 1.0));
        } else if (eyeGlowMaterials.has(mat)) {
          eyeParts.push(bakePartGeometry(obj.geometry, relMat, matColor, partId, 0, 1.0, 1.0));
        } else if (eyePupilMaterials.has(mat)) {
          eyeParts.push(bakePartGeometry(obj.geometry, relMat, matColor, partId, 0, 0.0, 1.0));
        } else {
          // Body / armor / weapon / horns / embers / sparks
          let bonePreserve = 0.0;
          if (boneMaterials.has(mat)) bonePreserve = 1.0;
          else if (hornMaterials.has(mat)) bonePreserve = 0.72;

          let selfEmissive = 0.0;
          if (mat === res.mats.chuchuFireEmber || mat === res.mats.chuchuElecSpark) {
            selfEmissive = 0.85;
          } else if (mat === res.mats.chuchuFireCore) {
            // Fire Chuchu fierce eyebrows
            selfEmissive = 0.65;
          } else if (
            mat === res.mats.chuchuBlueBody ||
            mat === res.mats.chuchuFireBody ||
            mat === res.mats.chuchuElecBody
          ) {
            selfEmissive = 0.16;
          } else if (mat === res.mats.boneIvory || mat === res.mats.wizzTrim) {
            selfEmissive = 0.16;
          } else if (mat === res.mats.bokoSkin || mat === res.mats.bokoEliteSkin || mat === res.mats.wizzRobe || mat === res.mats.keeseBody) {
            selfEmissive = 0.10;
          }

          bodyParts.push(
            bakePartGeometry(obj.geometry, relMat, matColor, partId, bonePreserve, selfEmissive, 1.0),
          );
        }
      }
    }

    for (let i = 0; i < obj.children.length; i++) {
      walk(obj.children[i], partId);
    }
  };

  walk(rig.bodyGroup, 0);

  // Clean up any owned prototype rig assets
  for (const m of rig.ownedMaterials) m.dispose();
  for (const g of rig.ownedGeometries) g.dispose();

  const bodyGeo = mergeGeometries(bodyParts, false);
  for (let i = 0; i < bodyParts.length; i++) bodyParts[i].dispose();
  if (!bodyGeo) {
    throw new Error(`InstancedEnemies: mergeGeometries failed for body of ${bucketId}`);
  }

  const eyesGeo =
    eyeParts.length > 0
      ? mergeGeometries(eyeParts, false)
      : bakePartGeometry(res.geos.lowSphere, new THREE.Matrix4().makeScale(0, 0, 0), WHITE_LINEAR, 0, 0, 0, 0);
  for (let i = 0; i < eyeParts.length; i++) eyeParts[i].dispose();
  if (!eyesGeo) {
    throw new Error(`InstancedEnemies: mergeGeometries failed for eyes of ${bucketId}`);
  }

  return { bodyGeo, eyesGeo, orbCenter };
}

interface EnemyBucket {
  id: InstancedEnemyBucketId;
  capacity: number;
  count: number;
  bodyMesh: THREE.InstancedMesh;
  eyesMesh: THREE.InstancedMesh;
  bodyMat: THREE.MeshToonMaterial;
  eyesMat: THREE.MeshBasicMaterial;
  bodyGeo: THREE.BufferGeometry;
  eyesGeo: THREE.BufferGeometry;
  bodyFlashArr: Float32Array;
  eyesFlashArr: Float32Array;
  bodyFlashAttr: THREE.InstancedBufferAttribute;
  eyesFlashAttr: THREE.InstancedBufferAttribute;
  bodyAnimArr: Float32Array;
  eyesAnimArr: Float32Array;
  bodyAnimAttr: THREE.InstancedBufferAttribute;
  eyesAnimAttr: THREE.InstancedBufferAttribute;
}

function createDeathPuffBillboardMaterial(softPuffTexture: THREE.DataTexture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: softPuffTexture },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aTintAlpha;
      varying vec2 vUv;
      varying vec4 vTintAlpha;

      void main() {
        vUv = uv;
        vTintAlpha = aTintAlpha;
        vec3 centerWorld = ( instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
        float size = length( instanceMatrix[ 0 ].xyz );
        vec3 camRight = vec3( viewMatrix[ 0 ][ 0 ], viewMatrix[ 1 ][ 0 ], viewMatrix[ 2 ][ 0 ] );
        vec3 camUp = vec3( viewMatrix[ 0 ][ 1 ], viewMatrix[ 1 ][ 1 ], viewMatrix[ 2 ][ 1 ] );
        vec3 worldPos = centerWorld + ( camRight * position.x + camUp * position.y ) * size;
        gl_Position = projectionMatrix * viewMatrix * vec4( worldPos, 1.0 );
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying vec2 vUv;
      varying vec4 vTintAlpha;

      void main() {
        vec4 tex = texture2D( uMap, vUv );
        float a = tex.a * vTintAlpha.a;
        if ( a < 0.01 ) discard;
        vec3 col = clamp( tex.rgb * vTintAlpha.rgb, vec3( 0.0 ), vec3( 2.0 ) );
        gl_FragColor = vec4( col, a );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

function createDeathRingMaterial(puffRingTexture: THREE.DataTexture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: puffRingTexture },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aTintAlpha;
      varying vec2 vUv;
      varying vec4 vTintAlpha;

      void main() {
        vUv = uv;
        vTintAlpha = aTintAlpha;
        vec4 mvPos = modelViewMatrix * instanceMatrix * vec4( position, 1.0 );
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying vec2 vUv;
      varying vec4 vTintAlpha;

      void main() {
        vec4 tex = texture2D( uMap, vUv );
        float a = tex.a * vTintAlpha.a;
        if ( a < 0.01 ) discard;
        vec3 col = clamp( tex.rgb * vTintAlpha.rgb, vec3( 0.0 ), vec3( 2.0 ) );
        gl_FragColor = vec4( col, a );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
}

function createInstancedJellyMaterial(res: SharedEnemyResources): THREE.MeshToonMaterial {
  const mat = new THREE.MeshToonMaterial({
    color: 0xffffff,
    gradientMap: res.toonGradient,
    transparent: true,
    opacity: 0.87,
  });
  mat.customProgramCacheKey = () => 'instanced-chuchu-jelly-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uBloodMoon = res.bloodMoonUniform;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
#include <common>
uniform float uBloodMoon;
`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `
#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * 0.36;
`,
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
	{
		float nLen = length( geometryNormal );
		vec3 nView = nLen > 1e-4 ? geometryNormal / nLen : vec3( 0.0, 0.0, 1.0 );
		float vLen = length( geometryViewDir );
		vec3 vView = vLen > 1e-4 ? geometryViewDir / vLen : vec3( 0.0, 0.0, 1.0 );
		float ndotv = clamp( dot( nView, vView ), 0.0, 1.0 );
		float fresnel = 1.0 - ndotv;
		float bm = clamp( uBloodMoon, 0.0, 1.0 );

		vec3 rawKey = ( viewMatrix * vec4( 0.48, 0.80, 0.36, 0.0 ) ).xyz;
		float keyLen = length( rawKey );
		vec3 keyDirView = keyLen > 1e-4 ? rawKey / keyLen : vec3( 0.0, 1.0, 0.0 );
		vec3 halfRaw = keyDirView + vView;
		float halfLen = length( halfRaw );
		vec3 halfVec = halfLen > 1e-4 ? halfRaw / halfLen : vView;
		float specCap = smoothstep( 0.72, 0.84, pow( max( dot( nView, halfVec ), 0.0001 ), 10.0 ) );
		float contour = ( 1.0 - smoothstep( 0.12, 0.30, ndotv ) ) * 0.65;

		outgoingLight += vec3( 0.72 ) * specCap * ( 1.0 - bm * 0.4 ) + diffuseColor.rgb * fresnel * 0.48;
		outgoingLight = mix( outgoingLight, vec3( 0.04, 0.08, 0.10 ), contour );
		if ( bm > 0.001 ) {
			outgoingLight += vec3( 1.4, 0.05, 0.10 ) * smoothstep( 0.35, 0.85, fresnel ) * bm;
		}
		outgoingLight = clamp( outgoingLight, vec3( 0.0 ), vec3( 3.5 ) );
	}
	#include <opaque_fragment>
`,
      );
  };
  return mat;
}

/**
 * Manages ALL instanced regular enemies (8 kinds × 2 InstancedMeshes = 16 draw calls max)
 * plus shared InstancedMeshes for contact shadows, elite rings, death puff rings,
 * death puff smoke billboards, Chuchu jelly splat drops, and Wizzrobe orbs.
 * Zero per-frame allocations!
 */
export class InstancedEnemyRenderer {
  private readonly scene: THREE.Scene;
  private readonly buckets: Record<InstancedEnemyBucketId, EnemyBucket>;

  // Shared auxiliary InstancedMeshes
  private readonly shadowMesh: THREE.InstancedMesh;
  private shadowCount = 0;

  private readonly eliteRingMesh: THREE.InstancedMesh;
  private eliteRingCount = 0;

  private readonly deathRingGeo: THREE.PlaneGeometry;
  private readonly deathRingMat: THREE.ShaderMaterial;
  private readonly deathRingMesh: THREE.InstancedMesh;
  private readonly deathRingTintArr: Float32Array;
  private readonly deathRingTintAttr: THREE.InstancedBufferAttribute;
  private deathRingCount = 0;

  private readonly deathPuffGeo: THREE.PlaneGeometry;
  private readonly deathPuffMat: THREE.ShaderMaterial;
  private readonly deathPuffMesh: THREE.InstancedMesh;
  private readonly deathPuffTintArr: Float32Array;
  private readonly deathPuffTintAttr: THREE.InstancedBufferAttribute;
  private deathPuffCount = 0;

  private readonly jellyGeo: THREE.SphereGeometry;
  private readonly jellyMat: THREE.MeshToonMaterial;
  private readonly jellyMesh: THREE.InstancedMesh;
  private jellyCount = 0;

  private readonly wizzOrbCoreGeo: THREE.OctahedronGeometry;
  private readonly wizzOrbCoreMat: THREE.MeshBasicMaterial;
  private readonly wizzOrbCoreMesh: THREE.InstancedMesh;
  private readonly wizzOrbHaloGeo: THREE.RingGeometry;
  private readonly wizzOrbHaloMat: THREE.MeshBasicMaterial;
  private readonly wizzOrbHaloMesh: THREE.InstancedMesh;
  private wizzOrbCount = 0;

  // Pre-allocated scratch math objects (ZERO per-frame allocations)
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpColor = new THREE.Color(1, 1, 1);

  constructor(scene: THREE.Scene, res: SharedEnemyResources) {
    this.scene = scene;

    const bucketMap = {} as Record<InstancedEnemyBucketId, EnemyBucket>;
    for (let i = 0; i < ALL_INSTANCED_BUCKETS.length; i++) {
      const id = ALL_INSTANCED_BUCKETS[i];
      const cfg = BUCKET_CONFIGS[id];
      const proto = bakeBucketPrototype(id, cfg, res);

      const bodyFlashArr = new Float32Array(cfg.capacity);
      const eyesFlashArr = new Float32Array(cfg.capacity);
      const bodyFlashAttr = new THREE.InstancedBufferAttribute(bodyFlashArr, 1);
      const eyesFlashAttr = new THREE.InstancedBufferAttribute(eyesFlashArr, 1);
      bodyFlashAttr.setUsage(THREE.DynamicDrawUsage);
      eyesFlashAttr.setUsage(THREE.DynamicDrawUsage);

      const bodyAnimArr = new Float32Array(cfg.capacity * 4);
      const eyesAnimArr = new Float32Array(cfg.capacity * 4);
      const bodyAnimAttr = new THREE.InstancedBufferAttribute(bodyAnimArr, 4);
      const eyesAnimAttr = new THREE.InstancedBufferAttribute(eyesAnimArr, 4);
      bodyAnimAttr.setUsage(THREE.DynamicDrawUsage);
      eyesAnimAttr.setUsage(THREE.DynamicDrawUsage);

      proto.bodyGeo.setAttribute('aFlash', bodyFlashAttr);
      proto.bodyGeo.setAttribute('aAnim', bodyAnimAttr);
      proto.eyesGeo.setAttribute('aFlash', eyesFlashAttr);
      proto.eyesGeo.setAttribute('aAnim', eyesAnimAttr);

      const bodyMat = createInstancedBodyMaterial(cfg, res, proto.orbCenter);
      const eyesMat = createInstancedEyesMaterial(cfg, res, proto.orbCenter);

      const bodyMesh = new THREE.InstancedMesh(proto.bodyGeo, bodyMat, cfg.capacity);
      bodyMesh.count = 0;
      bodyMesh.frustumCulled = false;
      bodyMesh.castShadow = false;
      bodyMesh.receiveShadow = false;
      bodyMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (cfg.transparent) {
        bodyMesh.renderOrder = 2;
      }

      const eyesMesh = new THREE.InstancedMesh(proto.eyesGeo, eyesMat, cfg.capacity);
      eyesMesh.count = 0;
      eyesMesh.frustumCulled = false;
      eyesMesh.castShadow = false;
      eyesMesh.receiveShadow = false;
      eyesMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (cfg.transparent) {
        eyesMesh.renderOrder = 3;
      }

      scene.add(bodyMesh);
      scene.add(eyesMesh);

      bucketMap[id] = {
        id,
        capacity: cfg.capacity,
        count: 0,
        bodyMesh,
        eyesMesh,
        bodyMat,
        eyesMat,
        bodyGeo: proto.bodyGeo,
        eyesGeo: proto.eyesGeo,
        bodyFlashArr,
        eyesFlashArr,
        bodyFlashAttr,
        eyesFlashAttr,
        bodyAnimArr,
        eyesAnimArr,
        bodyAnimAttr,
        eyesAnimAttr,
      };
    }
    this.buckets = bucketMap;

    // 1. Shared contact shadow disc InstancedMesh
    this.shadowMesh = new THREE.InstancedMesh(res.geos.shadowDisc, res.shadowMat, SHADOW_POOL_CAP);
    this.shadowMesh.count = 0;
    this.shadowMesh.frustumCulled = false;
    this.shadowMesh.castShadow = false;
    this.shadowMesh.receiveShadow = false;
    this.shadowMesh.renderOrder = 1;
    this.shadowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.shadowMesh);

    // 2. Shared elite ring InstancedMesh
    this.eliteRingMesh = new THREE.InstancedMesh(res.geos.ringThin, res.eliteRingMat, ELITE_RING_CAP);
    this.eliteRingMesh.count = 0;
    this.eliteRingMesh.frustumCulled = false;
    this.eliteRingMesh.castShadow = false;
    this.eliteRingMesh.receiveShadow = false;
    this.eliteRingMesh.renderOrder = 2;
    this.eliteRingMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.eliteRingMesh);

    // 3. Shared death puff ring InstancedMesh
    this.deathRingGeo = new THREE.PlaneGeometry(2, 2);
    this.deathRingGeo.rotateX(-Math.PI / 2);
    this.deathRingTintArr = new Float32Array(DEATH_RING_CAP * 4);
    this.deathRingTintAttr = new THREE.InstancedBufferAttribute(this.deathRingTintArr, 4);
    this.deathRingTintAttr.setUsage(THREE.DynamicDrawUsage);
    this.deathRingGeo.setAttribute('aTintAlpha', this.deathRingTintAttr);
    this.deathRingMat = createDeathRingMaterial(res.puffRingTexture);
    this.deathRingMesh = new THREE.InstancedMesh(this.deathRingGeo, this.deathRingMat, DEATH_RING_CAP);
    this.deathRingMesh.count = 0;
    this.deathRingMesh.frustumCulled = false;
    this.deathRingMesh.renderOrder = 3;
    this.deathRingMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.deathRingMesh);

    // 4. Shared death puff smoke billboard InstancedMesh
    this.deathPuffGeo = new THREE.PlaneGeometry(1, 1);
    this.deathPuffTintArr = new Float32Array(DEATH_PUFF_CAP * 4);
    this.deathPuffTintAttr = new THREE.InstancedBufferAttribute(this.deathPuffTintArr, 4);
    this.deathPuffTintAttr.setUsage(THREE.DynamicDrawUsage);
    this.deathPuffGeo.setAttribute('aTintAlpha', this.deathPuffTintAttr);
    this.deathPuffMat = createDeathPuffBillboardMaterial(res.softPuffTexture);
    this.deathPuffMesh = new THREE.InstancedMesh(this.deathPuffGeo, this.deathPuffMat, DEATH_PUFF_CAP);
    this.deathPuffMesh.count = 0;
    this.deathPuffMesh.frustumCulled = false;
    this.deathPuffMesh.renderOrder = 4;
    this.deathPuffMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.deathPuffMesh);

    // 5. Shared glossy Chuchu jelly splat droplet InstancedMesh
    this.jellyGeo = new THREE.SphereGeometry(0.2, 10, 8);
    this.jellyMat = createInstancedJellyMaterial(res);
    this.jellyMesh = new THREE.InstancedMesh(this.jellyGeo, this.jellyMat, JELLY_DROP_CAP);
    this.jellyMesh.count = 0;
    this.jellyMesh.frustumCulled = false;
    this.jellyMesh.castShadow = false;
    this.jellyMesh.receiveShadow = false;
    this.jellyMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Initialize instanceColor buffer once so Three.js binds USE_INSTANCING_COLOR
    for (let i = 0; i < JELLY_DROP_CAP; i++) {
      this.jellyMesh.setColorAt(i, this.tmpColor);
    }
    if (this.jellyMesh.instanceColor) {
      this.jellyMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    scene.add(this.jellyMesh);

    // 6. Shared Wizzrobe orb core + halo InstancedMeshes
    this.wizzOrbCoreGeo = new THREE.OctahedronGeometry(0.32, 1);
    this.wizzOrbCoreMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.9, 0.55, 0.08),
      toneMapped: false,
    });
    this.wizzOrbCoreMesh = new THREE.InstancedMesh(
      this.wizzOrbCoreGeo,
      this.wizzOrbCoreMat,
      WIZZ_ORB_CAP,
    );
    this.wizzOrbCoreMesh.count = 0;
    this.wizzOrbCoreMesh.frustumCulled = false;
    this.wizzOrbCoreMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.wizzOrbCoreMesh);

    this.wizzOrbHaloGeo = new THREE.RingGeometry(0.82, 1.0, 20);
    this.wizzOrbHaloMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.45, 0.72, 0.12),
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.wizzOrbHaloMesh = new THREE.InstancedMesh(
      this.wizzOrbHaloGeo,
      this.wizzOrbHaloMat,
      WIZZ_ORB_CAP,
    );
    this.wizzOrbHaloMesh.count = 0;
    this.wizzOrbHaloMesh.frustumCulled = false;
    this.wizzOrbHaloMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.wizzOrbHaloMesh);
  }

  public getBodyMesh(bucketId: InstancedEnemyBucketId): THREE.InstancedMesh {
    return this.buckets[bucketId].bodyMesh;
  }

  /** Reset frame write cursors before populating active instances. */
  public beginFrame(): void {
    for (let i = 0; i < ALL_INSTANCED_BUCKETS.length; i++) {
      this.buckets[ALL_INSTANCED_BUCKETS[i]].count = 0;
    }
    this.shadowCount = 0;
    this.eliteRingCount = 0;
    this.deathRingCount = 0;
    this.deathPuffCount = 0;
    this.jellyCount = 0;
    this.wizzOrbCount = 0;
  }

  /** Push one active regular enemy instance into its bucket's Body + Eyes InstancedMeshes. */
  public pushEnemy(
    bucketId: InstancedEnemyBucketId,
    x: number,
    y: number,
    z: number,
    facingAngle: number,
    baseScale: number,
    flash: number,
    animT: number,
    squashY: number,
    extraAnim: number,
    squashXZ: number,
  ): void {
    const b = this.buckets[bucketId];
    const idx = b.count;
    if (idx >= b.capacity) return;
    b.count = idx + 1;

    this.tmpPos.set(x, y, z);
    this.tmpEuler.set(0, facingAngle, 0);
    this.tmpQuat.setFromEuler(this.tmpEuler);
    this.tmpScale.set(baseScale, baseScale, baseScale);
    this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);

    b.bodyMesh.setMatrixAt(idx, this.tmpMat);
    b.eyesMesh.setMatrixAt(idx, this.tmpMat);

    b.bodyFlashArr[idx] = flash;
    b.eyesFlashArr[idx] = flash;

    const i4 = idx * 4;
    b.bodyAnimArr[i4] = animT;
    b.bodyAnimArr[i4 + 1] = squashY;
    b.bodyAnimArr[i4 + 2] = extraAnim;
    b.bodyAnimArr[i4 + 3] = squashXZ;

    b.eyesAnimArr[i4] = animT;
    b.eyesAnimArr[i4 + 1] = squashY;
    b.eyesAnimArr[i4 + 2] = extraAnim;
    b.eyesAnimArr[i4 + 3] = squashXZ;
  }

  /** Push a ground-anchored contact shadow disc. */
  public pushShadow(x: number, groundY: number, z: number, radius: number): void {
    const idx = this.shadowCount;
    if (idx >= SHADOW_POOL_CAP) return;
    this.shadowCount = idx + 1;

    this.tmpPos.set(x, groundY + 0.045, z);
    this.tmpQuat.identity();
    this.tmpScale.set(radius, 1, radius);
    this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
    this.shadowMesh.setMatrixAt(idx, this.tmpMat);
  }

  /** Push an elite golden ground ring. */
  public pushEliteRing(x: number, groundY: number, z: number, radius: number, spinAngle: number): void {
    const idx = this.eliteRingCount;
    if (idx >= ELITE_RING_CAP) return;
    this.eliteRingCount = idx + 1;

    this.tmpPos.set(x, groundY + 0.06, z);
    this.tmpEuler.set(0, spinAngle, 0);
    this.tmpQuat.setFromEuler(this.tmpEuler);
    this.tmpScale.set(radius, 1, radius);
    this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
    this.eliteRingMesh.setMatrixAt(idx, this.tmpMat);
  }

  /** Push a ground expanding death puff ring. */
  public pushDeathRing(
    x: number,
    groundY: number,
    z: number,
    scale: number,
    r: number,
    g: number,
    b: number,
    alpha: number,
  ): void {
    const idx = this.deathRingCount;
    if (idx >= DEATH_RING_CAP) return;
    this.deathRingCount = idx + 1;

    this.tmpPos.set(x, groundY + 0.14, z);
    this.tmpQuat.identity();
    this.tmpScale.set(scale, 1, scale);
    this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
    this.deathRingMesh.setMatrixAt(idx, this.tmpMat);

    const i4 = idx * 4;
    this.deathRingTintArr[i4] = r;
    this.deathRingTintArr[i4 + 1] = g;
    this.deathRingTintArr[i4 + 2] = b;
    this.deathRingTintArr[i4 + 3] = alpha;
  }

  /** Push a billowing smoke cloud billboard particle. */
  public pushDeathPuffParticle(
    x: number,
    y: number,
    z: number,
    scale: number,
    r: number,
    g: number,
    b: number,
    alpha: number,
  ): void {
    const idx = this.deathPuffCount;
    if (idx >= DEATH_PUFF_CAP) return;
    this.deathPuffCount = idx + 1;

    this.tmpPos.set(x, y, z);
    this.tmpQuat.identity();
    this.tmpScale.set(scale, scale, scale);
    this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
    this.deathPuffMesh.setMatrixAt(idx, this.tmpMat);

    const i4 = idx * 4;
    this.deathPuffTintArr[i4] = r;
    this.deathPuffTintArr[i4 + 1] = g;
    this.deathPuffTintArr[i4 + 2] = b;
    this.deathPuffTintArr[i4 + 3] = alpha;
  }

  /** Push a bouncing glossy Chuchu jelly droplet. */
  public pushJellyDrop(
    x: number,
    y: number,
    z: number,
    scaleXZ: number,
    scaleY: number,
    color: THREE.Color,
  ): void {
    const idx = this.jellyCount;
    if (idx >= JELLY_DROP_CAP) return;
    this.jellyCount = idx + 1;

    this.tmpPos.set(x, y, z);
    this.tmpQuat.identity();
    this.tmpScale.set(scaleXZ, scaleY, scaleXZ);
    this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
    this.jellyMesh.setMatrixAt(idx, this.tmpMat);
    this.jellyMesh.setColorAt(idx, color);
  }

  /** Push an active Wizzrobe arcane orb projectile (core + halo). */
  public pushWizzrobeOrb(x: number, y: number, z: number, rotX: number, rotY: number): void {
    const idx = this.wizzOrbCount;
    if (idx >= WIZZ_ORB_CAP) return;
    this.wizzOrbCount = idx + 1;

    this.tmpPos.set(x, y, z);
    this.tmpEuler.set(rotX, rotY, 0);
    this.tmpQuat.setFromEuler(this.tmpEuler);
    this.tmpScale.set(1, 1, 1);
    this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
    this.wizzOrbCoreMesh.setMatrixAt(idx, this.tmpMat);

    this.tmpEuler.set(rotX + Math.PI * 0.5, rotY, 0);
    this.tmpQuat.setFromEuler(this.tmpEuler);
    this.tmpScale.set(0.58, 0.58, 0.58);
    this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
    this.wizzOrbHaloMesh.setMatrixAt(idx, this.tmpMat);
  }

  /** Finalize counts & upload dirty GPU buffers for the current frame. */
  public endFrame(): void {
    for (let i = 0; i < ALL_INSTANCED_BUCKETS.length; i++) {
      const b = this.buckets[ALL_INSTANCED_BUCKETS[i]];
      b.bodyMesh.count = b.count;
      b.eyesMesh.count = b.count;
      if (b.count > 0) {
        b.bodyMesh.instanceMatrix.needsUpdate = true;
        b.eyesMesh.instanceMatrix.needsUpdate = true;
        b.bodyFlashAttr.needsUpdate = true;
        b.eyesFlashAttr.needsUpdate = true;
        b.bodyAnimAttr.needsUpdate = true;
        b.eyesAnimAttr.needsUpdate = true;
      }
    }

    this.shadowMesh.count = this.shadowCount;
    if (this.shadowCount > 0) {
      this.shadowMesh.instanceMatrix.needsUpdate = true;
    }

    this.eliteRingMesh.count = this.eliteRingCount;
    if (this.eliteRingCount > 0) {
      this.eliteRingMesh.instanceMatrix.needsUpdate = true;
    }

    this.deathRingMesh.count = this.deathRingCount;
    if (this.deathRingCount > 0) {
      this.deathRingMesh.instanceMatrix.needsUpdate = true;
      this.deathRingTintAttr.needsUpdate = true;
    }

    this.deathPuffMesh.count = this.deathPuffCount;
    if (this.deathPuffCount > 0) {
      this.deathPuffMesh.instanceMatrix.needsUpdate = true;
      this.deathPuffTintAttr.needsUpdate = true;
    }

    this.jellyMesh.count = this.jellyCount;
    if (this.jellyCount > 0) {
      this.jellyMesh.instanceMatrix.needsUpdate = true;
      if (this.jellyMesh.instanceColor) {
        this.jellyMesh.instanceColor.needsUpdate = true;
      }
    }

    this.wizzOrbCoreMesh.count = this.wizzOrbCount;
    this.wizzOrbHaloMesh.count = this.wizzOrbCount;
    if (this.wizzOrbCount > 0) {
      this.wizzOrbCoreMesh.instanceMatrix.needsUpdate = true;
      this.wizzOrbHaloMesh.instanceMatrix.needsUpdate = true;
    }
  }

  /** Hide all instances immediately (called on clearAll). */
  public clearAll(): void {
    this.beginFrame();
    this.endFrame();
  }

  public dispose(): void {
    for (let i = 0; i < ALL_INSTANCED_BUCKETS.length; i++) {
      const b = this.buckets[ALL_INSTANCED_BUCKETS[i]];
      this.scene.remove(b.bodyMesh);
      this.scene.remove(b.eyesMesh);
      b.bodyMesh.dispose();
      b.eyesMesh.dispose();
      b.bodyGeo.dispose();
      b.eyesGeo.dispose();
      b.bodyMat.dispose();
      b.eyesMat.dispose();
    }

    this.scene.remove(this.shadowMesh);
    this.shadowMesh.dispose();

    this.scene.remove(this.eliteRingMesh);
    this.eliteRingMesh.dispose();

    this.scene.remove(this.deathRingMesh);
    this.deathRingMesh.dispose();
    this.deathRingGeo.dispose();
    this.deathRingMat.dispose();

    this.scene.remove(this.deathPuffMesh);
    this.deathPuffMesh.dispose();
    this.deathPuffGeo.dispose();
    this.deathPuffMat.dispose();

    this.scene.remove(this.jellyMesh);
    this.jellyMesh.dispose();
    this.jellyGeo.dispose();
    this.jellyMat.dispose();

    this.scene.remove(this.wizzOrbCoreMesh);
    this.wizzOrbCoreMesh.dispose();
    this.wizzOrbCoreGeo.dispose();
    this.wizzOrbCoreMat.dispose();

    this.scene.remove(this.wizzOrbHaloMesh);
    this.wizzOrbHaloMesh.dispose();
    this.wizzOrbHaloGeo.dispose();
    this.wizzOrbHaloMat.dispose();
  }
}
