import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { EnemyKind } from '../types';
import type { SharedEnemyResources } from './EnemyMaterials';
import { createEnemyRig } from './EnemyFactory';
import {
  createDepthSharedUniforms,
  DEPTH_FADE_GLSL,
  type DepthSharedUniforms,
} from '../vfx/VfxAtlas';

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
  jellyAbsorb?: [number, number, number];
  jellyCoreColor?: number;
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
    opacity: 0.92,
    outlineColor: 0x071e26,
    outlineStrength: 0.84,
    outlineWidth: 0.34,
    rimColor: 0x26d4cb,
    rimStrength: 0.46,
    glossStrength: 0.96,
    jellyAbsorb: [4.6, 0.84, 0.68],
    jellyCoreColor: 0x073c4f,
    useChuchuEyeMap: true,
    bloodMoonEyeColor: [2.8, 0.44, 0.22],
  },
  chuchuFire: {
    enemyKind: 'chuchuFire',
    isEliteVariant: false,
    capacity: 160,
    animKind: 0,
    transparent: true,
    opacity: 0.92,
    outlineColor: 0x240806,
    outlineStrength: 0.84,
    outlineWidth: 0.34,
    rimColor: 0xffb438,
    rimStrength: 0.46,
    glossStrength: 0.94,
    jellyAbsorb: [0.32, 3.25, 6.20],
    jellyCoreColor: 0x660a08,
    useChuchuEyeMap: true,
    bloodMoonEyeColor: [2.9, 0.46, 0.18],
  },
  chuchuElectric: {
    enemyKind: 'chuchuElectric',
    isEliteVariant: false,
    capacity: 160,
    animKind: 0,
    transparent: true,
    opacity: 0.92,
    outlineColor: 0x241c06,
    outlineStrength: 0.84,
    outlineWidth: 0.34,
    rimColor: 0xfff072,
    rimStrength: 0.48,
    glossStrength: 0.94,
    jellyAbsorb: [0.34, 0.92, 5.40],
    jellyCoreColor: 0x764704,
    useChuchuEyeMap: true,
    bloodMoonEyeColor: [2.9, 0.50, 0.18],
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
    outlineWidth: 0.34,
    rimColor: 0xffcca0,
    rimStrength: 0.42,
    glossStrength: 0.0,
    useChuchuEyeMap: false,
    bloodMoonEyeColor: [3.4, 0.40, 0.14],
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
    outlineWidth: 0.34,
    rimColor: 0xb4f0e4,
    rimStrength: 0.44,
    glossStrength: 0.0,
    useChuchuEyeMap: false,
    bloodMoonEyeColor: [3.4, 0.40, 0.14],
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
    outlineWidth: 0.32,
    rimColor: 0xb288f0,
    rimStrength: 0.44,
    glossStrength: 0.0,
    useChuchuEyeMap: false,
    bloodMoonEyeColor: [3.5, 0.42, 0.14],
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
    outlineWidth: 0.34,
    rimColor: 0xfff8e6,
    rimStrength: 0.32,
    glossStrength: 0.0,
    useChuchuEyeMap: false,
    bloodMoonEyeColor: [3.4, 0.36, 0.16],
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
    outlineWidth: 0.32,
    rimColor: 0x9cd2ff,
    rimStrength: 0.42,
    glossStrength: 0.0,
    useChuchuEyeMap: false,
    bloodMoonEyeColor: [3.4, 0.46, 0.14],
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
 * aPartInfo = vec4(partId, bonePreserve, selfEmissiveOrRole, eyeCenterY)
 *   partId: 0=body, 1=head, 2=leftArm, 3=rightArm, 4=leftLeg, 5=rightLeg,
 *           6=orbitDecor / staffOrb, 7=leftWing, 8=rightWing
 * aAnim  = vec4(animT, squashY, extraAmpOrCharge, squashXZ)
 * aAnim2 = vec4(attackPose, staggerTilt, blinkAmount, moveBlend)
 */
const ENEMY_ANIM_GLSL = /* glsl */ `
attribute vec4 aPartInfo;
attribute vec4 aAnim;
attribute vec4 aAnim2;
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
	in vec4 anim2,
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

	float atk = clamp( anim2.x, -1.0, 1.0 );
	float wind = max( 0.0, atk );
	float strike = max( 0.0, -atk );
	float atkWeight = max( wind, strike );
	float stagger = clamp( anim2.y, -1.0, 1.0 );
	float moveBlend = clamp( anim2.w, 0.0, 1.0 );
	float verticalHop = 0.0;
	float scaleCenterY = 0.0;

	if ( uAnimKind < 0.5 ) {
		// 0: Chuchu (Blue, Fire, Electric) — 4-phase elastic hop + windup pancake coil & pounce strike
		float aliveAmp = clamp( extra, 0.0, 1.0 );
		float locoAmp = aliveAmp * moveBlend * ( 1.0 - atkWeight );
		float idleAmp = aliveAmp * ( 1.0 - moveBlend ) * ( 1.0 - atkWeight );

		if ( partId > 5.5 && partId < 6.5 ) {
			float orbAng = t * 4.4;
			p = enemyRotY( p, orbAng );
			n = enemyRotY( n, orbAng );
			p.y += sin( t * 4.5 ) * 0.08 * aliveAmp;
		}

		// Single locked hop cycle u in [0, 1):
		// 0.00..0.18 crouch squash -> 0.18..0.62 stretch launch & parabolic arc
		// -> 0.62..0.76 landing pancake squash -> 0.76..1.00 damped gelatin wobble settle
		float u = fract( t * 0.92 );
		float hopSy = 1.0;
		float hopHeight = 0.0;
		if ( u < 0.18 ) {
			float q = u / 0.18;
			hopSy = mix( 1.0, 0.70, sin( q * 1.5707963 ) );
		} else if ( u < 0.24 ) {
			float q = ( u - 0.18 ) / 0.06;
			hopSy = mix( 0.70, 1.28, smoothstep( 0.0, 1.0, q ) );
			float airT = max( 0.0, ( u - 0.20 ) / 0.42 );
			hopHeight = 4.0 * airT * ( 1.0 - airT ) * 0.66;
		} else if ( u < 0.62 ) {
			float airT = ( u - 0.20 ) / 0.42;
			hopHeight = 4.0 * airT * ( 1.0 - airT ) * 0.66;
			float q = ( u - 0.24 ) / 0.38;
			float apex = sin( q * 3.1415926 );
			hopSy = mix( 1.28, 1.15, q ) - apex * 0.24;
		} else if ( u < 0.76 ) {
			float q = ( u - 0.62 ) / 0.14;
			if ( q < 0.42 ) {
				hopSy = mix( 1.15, 0.66, sin( ( q / 0.42 ) * 1.5707963 ) );
			} else {
				hopSy = mix( 0.66, 1.0, smoothstep( 0.0, 1.0, ( q - 0.42 ) / 0.58 ) );
			}
		} else {
			float q = ( u - 0.76 ) / 0.24;
			hopSy = 1.0 + exp( -q * 4.2 ) * sin( q * 9.424778 ) * 0.15;
		}

		float idleBreathe = sin( t * 3.1 ) * 0.055 * idleAmp;
		float baseSy = mix( 1.0 + idleBreathe, hopSy, locoAmp );
		// Attack pose: windup squashes flat & wide into grass, strike launches into tall stretched pounce
		float atkSy = 1.0 - wind * 0.48 + strike * 0.46;
		float chuchuSy = mix( baseSy, atkSy, atkWeight );
		float chuchuSxz = 1.0 / sqrt( max( 0.35, chuchuSy ) );
		float pounceLift = strike * 0.56;

		if ( partId < 5.5 ) {
			float hT = clamp( p.y / 1.09, 0.0, 1.0 );
			float centerH = 0.40 * smoothstep( 0.0, 0.08, hopHeight * locoAmp + pounceLift );
			p.y -= centerH;
			p.x *= chuchuSxz;
			p.z *= chuchuSxz;
			p.y *= chuchuSy;
			p.y += centerH;
			n.x /= max( chuchuSxz, 0.25 );
			n.z /= max( chuchuSxz, 0.25 );
			n.y /= max( chuchuSy, 0.25 );
			float latShear = sin( 3.1415926 * hT ) * cos( t * 5.8 ) * 0.036 * aliveAmp;
			float windTremble = wind * sin( t * 48.0 ) * 0.048 * hT;
			p.x += latShear + windTremble;
		}

		float roll = cos( t * 2.9 ) * 0.065 * locoAmp + sin( t * 2.1 ) * 0.025 * idleAmp;
		float pouncePitch = -wind * 0.14 + strike * 0.36;
		p = enemyRotZ( enemyRotX( p, pouncePitch ), roll );
		n = enemyRotZ( enemyRotX( n, pouncePitch ), roll );

		if ( abs( stagger ) > 0.01 ) {
			p = enemyRotX( p, -stagger * 0.30 );
			n = enemyRotX( n, -stagger * 0.30 );
			p.z -= stagger * 0.12 * clamp( p.y, 0.0, 1.0 );
		}

		verticalHop = hopHeight * locoAmp + pounceLift;
		scaleCenterY = 0.40 * smoothstep( 0.0, 0.08, verticalHop );
	} else if ( uAnimKind < 1.5 ) {
		// 1: Boko / BokoElite — waddle, idle breathing, overhead club windup & slam strike
		float aliveAmp = clamp( extra, 0.0, 1.0 );
		float locoAmp = aliveAmp * moveBlend * ( 1.0 - atkWeight );
		float idleAmp = aliveAmp * ( 1.0 - moveBlend ) * ( 1.0 - atkWeight );
		float stride = t * 9.5;
		float swing = sin( stride ) * locoAmp;
		float breath = sin( t * 3.0 ) * idleAmp;

		if ( partId > 0.5 && partId < 1.5 ) {
			vec3 piv = vec3( 0.0, 1.2, 0.12 );
			float hz = -swing * 0.12;
			float hx = sin( stride * 2.0 ) * 0.08 * locoAmp + cos( t * 3.0 ) * 0.055 * idleAmp - wind * 0.16 + strike * 0.12 - stagger * 0.26;
			float hy = sin( t * 1.9 ) * 0.15 * idleAmp;
			p -= piv;
			p = enemyRotZ( enemyRotY( enemyRotX( p, hx ), hy ), hz );
			n = enemyRotZ( enemyRotY( enemyRotX( n, hx ), hy ), hz );
			p += piv;
		} else if ( partId > 1.5 && partId < 2.5 ) {
			vec3 piv = vec3( -0.46, 0.95, 0.0 );
			float ax = ( -swing * 0.75 + breath * 0.08 ) * ( 1.0 - atkWeight ) - wind * 1.15 + strike * 0.65;
			float az = -wind * 0.24 - abs( stagger ) * 0.55;
			p -= piv;
			p = enemyRotZ( enemyRotX( p, ax ), az );
			n = enemyRotZ( enemyRotX( n, ax ), az );
			p += piv;
		} else if ( partId > 2.5 && partId < 3.5 ) {
			vec3 piv = vec3( 0.46, 0.95, 0.0 );
			float baseAx = ( -0.55 + sin( stride + 0.6 ) * 0.65 ) * locoAmp + ( -0.35 + breath * 0.10 ) * idleAmp;
			float ax = baseAx * ( 1.0 - atkWeight ) - wind * 2.75 - strike * 0.98;
			float az = wind * 0.18 + abs( stagger ) * 0.55;
			p -= piv;
			p = enemyRotZ( enemyRotX( p, ax ), az );
			n = enemyRotZ( enemyRotX( n, ax ), az );
			p += piv;
		} else if ( partId > 3.5 && partId < 4.5 ) {
			vec3 piv = vec3( -0.2, 0.38, 0.0 );
			float lx = swing * 0.72 + wind * 0.18 - strike * 0.32;
			p -= piv;
			p = enemyRotX( p, lx );
			n = enemyRotX( n, lx );
			p += piv;
		} else if ( partId > 4.5 && partId < 5.5 ) {
			vec3 piv = vec3( 0.2, 0.38, 0.0 );
			float rx = -swing * 0.72 - wind * 0.16 + strike * 0.36;
			p -= piv;
			p = enemyRotX( p, rx );
			n = enemyRotX( n, rx );
			p += piv;
		}

		float bRoll = swing * 0.14 + sin( t * 1.5 ) * 0.045 * idleAmp;
		float bLean = 0.14 * locoAmp + breath * 0.045 - wind * 0.36 + strike * 0.44 - stagger * 0.36;
		float bYaw = -wind * 0.26 + strike * 0.32;
		vec3 waistPiv = vec3( 0.0, 0.32, 0.0 );
		p -= waistPiv;
		p = enemyRotZ( enemyRotY( enemyRotX( p, bLean ), bYaw ), bRoll );
		n = enemyRotZ( enemyRotY( enemyRotX( n, bLean ), bYaw ), bRoll );
		p += waistPiv;
		verticalHop = abs( swing ) * 0.14 + ( breath * 0.5 + 0.5 ) * 0.03 * idleAmp + strike * 0.12 - wind * 0.06;
	} else if ( uAnimKind < 2.5 ) {
		// 2: Keese — hinged bat wing flap, rear-up windup & swooping dive strike
		float aliveAmp = clamp( extra, 0.0, 1.0 );
		float flapAmp = aliveAmp * mix( 0.58, 1.0, moveBlend ) * ( 1.0 - 0.55 * wind );
		float flap = sin( t * 14.5 ) * flapAmp;
		float stagFlare = abs( stagger ) * 0.50;
		float wingAttackOffset = wind * 0.72 - strike * 0.38;
		if ( partId > 6.5 && partId < 7.5 ) {
			vec3 piv = vec3( -0.24, 0.06, -0.02 );
			float ang = -0.1 + flap * 0.72 - wingAttackOffset - stagFlare;
			float wingMask = smoothstep( 0.0, 0.06, max( 0.0, -p.x - 0.18 ) );
			p -= piv;
			p = enemyRotZ( p, ang * wingMask );
			n = enemyRotZ( n, ang * wingMask );
			p += piv;
		} else if ( partId > 7.5 && partId < 8.5 ) {
			vec3 piv = vec3( 0.24, 0.06, -0.02 );
			float ang = 0.1 - flap * 0.72 + wingAttackOffset + stagFlare;
			float wingMask = smoothstep( 0.0, 0.06, max( 0.0, p.x - 0.18 ) );
			p -= piv;
			p = enemyRotZ( p, ang * wingMask );
			n = enemyRotZ( n, ang * wingMask );
			p += piv;
		}
		float roll = sin( t * 3.1 ) * mix( 0.10, 0.20, moveBlend ) * aliveAmp * ( 1.0 - atkWeight );
		float pitch = mix( 0.06, 0.22, moveBlend ) * aliveAmp * ( 1.0 - atkWeight ) - wind * 0.46 + strike * 0.56 - stagger * 0.36;
		p = enemyRotZ( enemyRotX( p, pitch ), roll );
		n = enemyRotZ( enemyRotX( n, pitch ), roll );
		verticalHop = sin( t * 4.2 ) * mix( 0.20, 0.34, moveBlend ) * aliveAmp * ( 1.0 - atkWeight ) + wind * 0.45 - strike * 0.34;
	} else if ( uAnimKind < 3.5 ) {
		// 3: Stal-Knight — skull rattle, sword drawn back + shield up windup & sweeping cleave strike
		float aliveAmp = clamp( extra, 0.0, 1.0 );
		float locoAmp = aliveAmp * moveBlend * ( 1.0 - atkWeight );
		float idleAmp = aliveAmp * ( 1.0 - moveBlend ) * ( 1.0 - atkWeight );
		float march = t * 7.2;
		float swing = sin( march ) * locoAmp;
		float idleBreath = sin( t * 2.5 ) * idleAmp;

		if ( partId > 0.5 && partId < 1.5 ) {
			vec3 piv = vec3( 0.0, 1.4, 0.02 );
			float hy = sin( t * 3.4 ) * 0.16 * locoAmp + sin( t * 2.0 ) * 0.20 * idleAmp + wind * 0.24 - strike * 0.20;
			float hz = sin( march * 2.0 ) * 0.09 * locoAmp + sin( t * 5.0 ) * 0.04 * idleAmp;
			float hx = cos( t * 2.5 ) * 0.05 * idleAmp - stagger * 0.28;
			p -= piv;
			p = enemyRotZ( enemyRotY( enemyRotX( p, hx ), hy ), hz );
			n = enemyRotZ( enemyRotY( enemyRotX( n, hx ), hy ), hz );
			p += piv;
		} else if ( partId > 1.5 && partId < 2.5 ) {
			vec3 piv = vec3( -0.34, 1.12, 0.0 );
			float baseAx = ( -0.25 + swing * 0.22 ) * locoAmp + ( -0.22 + idleBreath * 0.07 ) * idleAmp;
			float ax = baseAx * ( 1.0 - atkWeight ) - wind * 1.32 + strike * 0.42;
			float az = wind * 0.22 - abs( stagger ) * 0.52;
			p -= piv;
			p = enemyRotZ( enemyRotX( p, ax ), az );
			n = enemyRotZ( enemyRotX( n, ax ), az );
			p += piv;
		} else if ( partId > 2.5 && partId < 3.5 ) {
			vec3 piv = vec3( 0.34, 1.12, 0.0 );
			float baseAx = ( -0.28 - swing * 0.55 ) * locoAmp + ( -0.25 - idleBreath * 0.08 ) * idleAmp;
			float ax = baseAx * ( 1.0 - atkWeight ) - wind * 2.15 - strike * 1.12;
			float ay = -wind * 0.45 + strike * 0.72;
			float az = wind * 0.52 - strike * 0.34 + abs( stagger ) * 0.52;
			p -= piv;
			p = enemyRotZ( enemyRotY( enemyRotX( p, ax ), ay ), az );
			n = enemyRotZ( enemyRotY( enemyRotX( n, ax ), ay ), az );
			p += piv;
		} else if ( partId > 3.5 && partId < 4.5 ) {
			vec3 piv = vec3( -0.14, 0.52, 0.0 );
			float lx = swing * 0.62 - wind * 0.14 + strike * 0.28;
			p -= piv;
			p = enemyRotX( p, lx );
			n = enemyRotX( n, lx );
			p += piv;
		} else if ( partId > 4.5 && partId < 5.5 ) {
			vec3 piv = vec3( 0.14, 0.52, 0.0 );
			float rx = -swing * 0.62 + wind * 0.18 - strike * 0.32;
			p -= piv;
			p = enemyRotX( p, rx );
			n = enemyRotX( n, rx );
			p += piv;
		}

		float bRoll = swing * 0.07 + sin( t * 1.25 ) * 0.03 * idleAmp;
		float bLean = 0.05 * locoAmp + idleBreath * 0.035 - wind * 0.22 + strike * 0.36 - stagger * 0.36;
		float bYaw = -wind * 0.48 + strike * 0.44;
		vec3 waistPiv = vec3( 0.0, 0.35, 0.0 );
		p -= waistPiv;
		p = enemyRotZ( enemyRotY( enemyRotX( p, bLean ), bYaw ), bRoll );
		n = enemyRotZ( enemyRotY( enemyRotX( n, bLean ), bYaw ), bRoll );
		p += waistPiv;
		verticalHop = abs( swing ) * 0.08 + ( idleBreath * 0.5 + 0.5 ) * 0.025 * idleAmp;
	} else {
		// 4: Wizzrobe — hovering prance, staff-raise + sleeve-flare cast anticipation & recoil snap
		float aliveAmp = extra < -0.5 ? 0.0 : 1.0;
		float castCharge = clamp( extra, 0.0, 1.0 );
		float pranceScale = mix( 0.55, 1.0, moveBlend );
		float wizzLeftAx = sin( t * 4.2 ) * 0.35 * aliveAmp * ( 1.0 - atkWeight ) - wind * 1.25 + strike * 0.45;
		float wizzLeftAz = -wind * 0.56 - strike * 0.32 - abs( stagger ) * 0.52;
		float wizzRightAx = ( -0.35 + cos( t * 4.2 ) * 0.35 ) * aliveAmp * ( 1.0 - atkWeight ) - wind * 1.78 - strike * 0.88;
		float wizzRightAz = wind * 0.26 + strike * 0.32 + abs( stagger ) * 0.52;

		if ( partId > 0.5 && partId < 1.5 ) {
			vec3 piv = vec3( 0.0, 1.32, 0.02 );
			float hz = -sin( t * 2.8 ) * 0.14 * aliveAmp * pranceScale;
			float hx = -wind * 0.16 + strike * 0.18 - stagger * 0.26;
			p -= piv;
			p = enemyRotZ( enemyRotX( p, hx ), hz );
			n = enemyRotZ( enemyRotX( n, hx ), hz );
			p += piv;
		} else if ( partId > 1.5 && partId < 2.5 ) {
			vec3 piv = vec3( -0.34, 0.96, 0.04 );
			p -= piv;
			p = enemyRotZ( enemyRotX( p, wizzLeftAx ), wizzLeftAz );
			n = enemyRotZ( enemyRotX( n, wizzLeftAx ), wizzLeftAz );
			p += piv;
		} else if ( partId > 2.5 && partId < 3.5 ) {
			vec3 piv = vec3( 0.34, 0.96, 0.04 );
			p -= piv;
			p = enemyRotZ( enemyRotX( p, wizzRightAx ), wizzRightAz );
			n = enemyRotZ( enemyRotX( n, wizzRightAx ), wizzRightAz );
			p += piv;
		} else if ( partId > 5.5 && partId < 6.5 ) {
			// Spinning glowing arcane staff orb with imminent cast-charge swell
			float pulse = 1.0 + sin( t * ( 8.0 + castCharge * 18.0 ) ) * 0.16 + castCharge * 0.58;
			p -= uOrbCenter;
			p = enemyRotY( p, t * 4.8 ) * pulse;
			n = enemyRotY( n, t * 4.8 );
			p += uOrbCenter;
			// Ride along with right arm / staff pivot identically
			vec3 piv = vec3( 0.34, 0.96, 0.04 );
			p -= piv;
			p = enemyRotZ( enemyRotX( p, wizzRightAx ), wizzRightAz );
			n = enemyRotZ( enemyRotX( n, wizzRightAx ), wizzRightAz );
			p += piv;
		}

		float roll = sin( t * 2.8 ) * 0.16 * aliveAmp * pranceScale * ( 1.0 - 0.6 * atkWeight );
		float pitch = ( 0.12 * pranceScale + cos( t * 3.6 ) * 0.06 ) * aliveAmp * ( 1.0 - atkWeight ) - wind * 0.24 + strike * 0.28 - stagger * 0.34;
		p = enemyRotZ( enemyRotX( p, pitch ), roll );
		n = enemyRotZ( enemyRotX( n, pitch ), roll );
		verticalHop = sin( t * 3.6 ) * mix( 0.20, 0.34, moveBlend ) * aliveAmp + wind * 0.22 - strike * 0.10;
	}

	// Elastic impact squash-and-stretch & death anticipation swell around mesh center BEFORE hop offset
	p.y -= scaleCenterY;
	p.x *= sqXZ;
	p.z *= sqXZ;
	p.y *= sqY;
	p.y += scaleCenterY;
	n.x /= sqXZ;
	n.z /= sqXZ;
	n.y /= sqY;

	p.y += verticalHop;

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
  const jellyAbsorb = new THREE.Vector3(
    cfg.jellyAbsorb?.[0] ?? 2.85,
    cfg.jellyAbsorb?.[1] ?? 0.72,
    cfg.jellyAbsorb?.[2] ?? 0.16,
  );
  const jellyCoreColor = new THREE.Color(cfg.jellyCoreColor ?? 0x0b4c72);
  const cacheKey = `instanced-enemy-body-v3-${cfg.transparent ? 't' : 'o'}-${cfg.doubleSide ? 'd' : 'f'}`;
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
    shader.uniforms.uJellyAbsorb = { value: jellyAbsorb };
    shader.uniforms.uJellyCoreColor = { value: jellyCoreColor };
    shader.uniforms.uBloodMoon = res.bloodMoonUniform;
    shader.uniforms.uSunDir = res.sunDirUniform;
    shader.uniforms.uSunColor = res.sunColorUniform;
    shader.uniforms.uAmbientColor = res.ambientColorUniform;
    shader.uniforms.uTime = res.timeUniform;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
#include <common>
${ENEMY_ANIM_GLSL}
varying vec4 vPartInfo;
varying float vFlash;
varying vec3 vObjPos;
`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `
#include <beginnormal_vertex>
vec3 instAnimPos;
vec3 instAnimNorm;
applyInstancedEnemyAnim( position, objectNormal, aPartInfo, aAnim, aAnim2, instAnimPos, instAnimNorm );
objectNormal = instAnimNorm;
vPartInfo = aPartInfo;
vFlash = aFlash;
vObjPos = position;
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
uniform vec3 uJellyAbsorb;
uniform vec3 uJellyCoreColor;
uniform float uBloodMoon;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbientColor;
uniform float uTime;
varying vec4 vPartInfo;
varying float vFlash;
varying vec3 vObjPos;
`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `
#include <emissivemap_fragment>
{
	// Suppress bone self-emissive under Blood Moon so Stal-Knights look weathered ivory-ash, not flat white stickers
	float emScale = vPartInfo.y > 0.5 ? ( 1.0 - clamp( uBloodMoon, 0.0, 1.0 ) * 0.80 ) : 1.0;
	totalEmissiveRadiance += diffuseColor.rgb * vPartInfo.z * emScale;
}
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
		float upperMask = smoothstep( 0.26, 0.86, upFacing );

		vec3 rawKey = ( viewMatrix * vec4( uSunDir, 0.0 ) ).xyz;
		float keyLen = length( rawKey );
		vec3 keyDirView = keyLen > 1e-4 ? rawKey / keyLen : vec3( 0.42, 0.78, 0.46 );

		float directLum = max( 0.0, dot( reflectedLight.directDiffuse, vec3( 0.2126, 0.7152, 0.0722 ) ) );
		float indirectLum = max( 0.0, dot( reflectedLight.indirectDiffuse, vec3( 0.2126, 0.7152, 0.0722 ) ) );
		float litFactor = clamp( directLum / max( directLum + indirectLum, 0.001 ), 0.0, 1.0 );
		float shadowMask = 1.0 - smoothstep( 0.14, 0.56, litFactor );

		float bm = clamp( uBloodMoon, 0.0, 1.0 );
		float bonePreserve = vPartInfo.y;

		// Sharper, grazing-angle-only painterly dark ink silhouette contour (no dark smudging on flat faces)
		float effOutlineW = uOutlineWidth * 0.70;
		float contourMask = ( 1.0 - smoothstep( effOutlineW * 0.48, effOutlineW, ndotv ) ) * uOutlineStrength;

		// Daylight cool sky ambient shadow lift + live sun-tinted upper rim lift
		vec3 skyShadowTint = mix( vec3( 0.88, 0.94, 1.06 ), uAmbientColor * 1.15, 0.35 );
		vec3 dayCoolShadow = mix( outgoingLight, outgoingLight * skyShadowTint + uAmbientColor * 0.025, shadowMask * 0.42 );
		outgoingLight = mix( dayCoolShadow, outgoingLight, bm );

		float rimBand = smoothstep( 0.36, 0.72, fresnel ) * ( 1.0 - contourMask * 0.82 ) * upperMask;
		vec3 sunRimTint = mix( uRimColor, uRimColor * uSunColor, 0.45 );
		outgoingLight += sunRimTint * rimBand * uRimStrength * ( 1.0 - bm * 0.72 );

		// Analytical Beer-Lambert Gelatinous Chuchu Dome Shader (materials/lib/04_jelly.glsl, ref-016)
		// Guarded so Fire/Elec Chuchu orbiting embers/sparks and eyebrows keep their crisp bright accents!
		float wetSpecPin = 0.0;
		if ( uGlossStrength > 0.001 && vPartInfo.x < 5.5 && vPartInfo.z < 0.45 ) {
			// Optically thick jewel core at center (high ndotv), luminous thin translucent rim at grazing edges
			float chord = mix( 0.16, 1.38, pow( max( ndotv, 0.0001 ), 0.80 ) ) * mix( 1.12, 0.82, upFacing );
			vec3 beerTrans = exp( -chord * uJellyAbsorb );

			// Backlit Henyey-Greenstein forward scatter glow (g = 0.52)
			float cosT = dot( vView, -keyDirView );
			float gHG = 0.52;
			float kHG = max( 1.0 + gHG * gHG - 2.0 * gHG * cosT, 0.02 );
			float hgPhase = ( 1.0 - gHG * gHG ) / ( 12.56637 * kHG * sqrt( kHG ) );
			float fwdScatter = clamp( hgPhase * 1.85, 0.0, 1.10 );

			// Subtle animated internal caustic shimmer inside translucent gel
			float cW1 = sin( vObjPos.x * 11.0 + vObjPos.y * 8.5 - uTime * 2.6 + sin( vObjPos.z * 9.0 + uTime * 1.7 ) );
			float cW2 = cos( vObjPos.z * 11.5 - vObjPos.y * 9.2 + uTime * 2.1 + cos( vObjPos.x * 8.2 - uTime * 1.4 ) );
			float caustic = smoothstep( 0.50, 0.96, ( cW1 * cW2 ) * 0.5 + 0.5 ) * ndotv;

			// Deep jewel-toned interior core + luminous thin translucent rim, damped cleanly under Blood Moon
			float bmDamp = mix( 1.0, 0.34, bm );
			vec3 jewelCoreDay = mix( uJellyCoreColor * 0.56, diffuseColor.rgb * 0.54 + uJellyCoreColor * 0.42, litFactor );
			vec3 jewelCoreBM = jewelCoreDay * vec3( 0.44, 0.24, 0.34 ) + vec3( 0.036, 0.009, 0.018 );
			vec3 jewelCore = mix( jewelCoreDay, jewelCoreBM, bm * 0.84 );

			float rimThin = smoothstep( 0.28, 0.84, fresnel ) * ( 1.0 - contourMask * 0.85 );
			vec3 sunTint = mix( vec3( 1.0 ), uSunColor, 0.55 );
			vec3 bmLightTint = mix( sunTint, vec3( 0.88, 0.28, 0.24 ), bm * 0.72 );
			vec3 internalGlow = beerTrans * bmLightTint * ( 0.16 + 0.34 * fwdScatter + 0.46 * rimThin + 0.18 * caustic ) * bmDamp;

			// Wet dielectric Fresnel + crisp two-step wet specular cap
			vec3 halfRaw = keyDirView + vView;
			float halfLen = length( halfRaw );
			vec3 halfVec = halfLen > 1e-4 ? halfRaw / halfLen : vView;
			float specVal = pow( max( dot( nView, halfVec ), 0.0001 ), 24.0 );
			float specCap = smoothstep( 0.66, 0.78, specVal );
			wetSpecPin = smoothstep( 0.88, 0.96, specVal ) * uGlossStrength * ( 1.0 - bm * 0.72 );
			float wetFresnel = pow( max( fresnel, 1e-4 ), 3.8 ) * ( 1.0 - contourMask * 0.85 );

			vec3 jellyCol = mix( jewelCore, beerTrans * bmLightTint * bmDamp, mix( 0.36, 0.22, bm ) ) + internalGlow;
			jellyCol += ( mix( vec3( 1.0 ), uRimColor, 0.48 ) * specCap * 0.40 + uRimColor * wetFresnel * 0.34 ) * bmDamp;
			outgoingLight = mix( outgoingLight, jellyCol, clamp( uGlossStrength, 0.0, 1.0 ) );
		}

		// Blood Moon shadow shift: deep cool plum (#2b0d1f, never pure black) + weathered ivory-ash Stal-Knights (ref-015)
		if ( bm > 0.001 ) {
			vec3 plumShadow = vec3( 0.040, 0.011, 0.026 );
			if ( bonePreserve > 0.01 ) {
				vec3 ashLit = vec3( 0.32, 0.27, 0.26 ) * mix( 0.28, 0.82, litFactor );
				vec3 ashShadow = vec3( 0.055, 0.022, 0.034 );
				vec3 weatheredBone = mix( ashLit, ashShadow, shadowMask * 0.80 );
				outgoingLight = mix( outgoingLight, weatheredBone, bm * bonePreserve * 0.90 );
			}
			vec3 bmShadowed = max( outgoingLight * vec3( 0.50, 0.30, 0.42 ), plumShadow );
			outgoingLight = mix( outgoingLight, bmShadowed, bm * shadowMask * 0.84 );
			outgoingLight = max( outgoingLight, plumShadow * ( 0.52 * bm ) );
		}

		// Keep all non-emissive shaded enemy bodies strictly <= 0.92 linear so Bloom never washes them out
		float bodyMax = max( outgoingLight.r, max( outgoingLight.g, outgoingLight.b ) );
		if ( bodyMax > 0.80 ) {
			float excess = bodyMax - 0.80;
			float compressed = 0.80 + ( excess * 0.12 ) / ( 0.12 + excess );
			outgoingLight *= compressed / max( bodyMax, 1e-4 );
		}
		outgoingLight = min( outgoingLight, vec3( 0.92 ) );

		// Blend crisp dark silhouette contour (deep wine-plum in Blood Moon)
		vec3 activeOutline = mix( uOutlineColor, vec3( 0.040, 0.008, 0.020 ), bm );
		outgoingLight = mix( outgoingLight, activeOutline, contourMask * ( 1.0 - bm * 0.18 ) );

		// Pinpoint wet Chuchu highlight gleam
		if ( wetSpecPin > 0.001 ) {
			outgoingLight += mix( vec3( 1.0 ), uSunColor, 0.35 ) * wetSpecPin * 0.42;
		}

		// Tasteful Blood Moon crimson-scarlet silhouette rim (strictly on rim, NEVER pink blobs; crisp boost on Chuchus & Stal-Knights)
		if ( bm > 0.001 ) {
			float rimBoost = 1.0 + 0.42 * max( bonePreserve, clamp( uGlossStrength, 0.0, 1.0 ) );
			float bmRimPow = fresnel * fresnel * fresnel;
			float backBias = 0.48 + 0.52 * smoothstep( -0.25, 0.65, dot( nView, keyDirView ) );
			float bmRim = smoothstep( 0.24, 0.80, bmRimPow ) * ( 0.36 + 0.64 * upperMask ) * backBias;
			float bmCrest = pow( max( fresnel, 1e-4 ), 5.2 ) * upperMask;
			outgoingLight += ( vec3( 1.65, 0.032, 0.052 ) * bmRim + vec3( 0.78, 0.02, 0.03 ) * bmCrest ) * rimBoost * bm;
		}

		// Punchy warm-white core + bright rim hit-flash retaining ~35% of base silhouette shading (no white marshmallow blobs!)
		float fl = clamp( vFlash, 0.0, 1.0 );
		if ( fl > 0.001 ) {
			float flLit = smoothstep( -0.20, 0.55, dot( nView, keyDirView ) );
			vec3 warmCore = mix( vec3( 0.68, 0.56, 0.46 ), vec3( 0.92, 0.86, 0.74 ), flLit );
			float flRim = pow( max( fresnel, 1e-4 ), 2.2 ) * ( 1.0 - contourMask * 0.85 );
			vec3 flashCol = outgoingLight * 0.36 + warmCore * 0.50 + vec3( 0.95, 0.88, 0.72 ) * flRim * 0.40;
			flashCol = mix( flashCol, activeOutline * 0.85, contourMask * 0.88 );
			flashCol = min( flashCol, vec3( 0.92 ) );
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
  const cacheKey = `instanced-enemy-eyes-v3-${cfg.useChuchuEyeMap ? 'tex' : 'vc'}`;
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
vec3 eyeBlinkPos = position;
float blinkAmt = clamp( aAnim2.z, 0.0, 1.0 );
if ( blinkAmt > 0.01 && aPartInfo.z < 1.5 ) {
	float eyeCY = aPartInfo.w;
	float eyeScaleY = mix( 1.0, 0.06, blinkAmt );
	eyeBlinkPos.y = eyeCY + ( eyeBlinkPos.y - eyeCY ) * eyeScaleY;
}
vec3 instAnimPos;
vec3 instAnimNorm;
applyInstancedEnemyAnim( eyeBlinkPos, normal, aPartInfo, aAnim, aAnim2, instAnimPos, instAnimNorm );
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
			outgoingLight = mix( outgoingLight, vec3( 0.92, 0.88, 0.78 ), fl * 0.35 );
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
  eyeCenterY: number,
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
    partInfo[i4 + 3] = eyeCenterY;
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
        const eyeCenterY = relMat.elements[13];

        if (mat === res.mats.chuchuEye) {
          // Preserve white vertex color so chuchuEyeTexture colors stay exact
          eyeParts.push(bakePartGeometry(obj.geometry, relMat, WHITE_LINEAR, partId, 0, 1.0, eyeCenterY));
        } else if (mat === res.mats.wizzOrb) {
          eyeParts.push(bakePartGeometry(obj.geometry, relMat, matColor, 6, 0, 2.0, eyeCenterY));
        } else if (eyeGlowMaterials.has(mat)) {
          eyeParts.push(bakePartGeometry(obj.geometry, relMat, matColor, partId, 0, 1.0, eyeCenterY));
        } else if (eyePupilMaterials.has(mat)) {
          eyeParts.push(bakePartGeometry(obj.geometry, relMat, matColor, partId, 0, 0.0, eyeCenterY));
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
  bodyAnim2Arr: Float32Array;
  eyesAnim2Arr: Float32Array;
  bodyAnim2Attr: THREE.InstancedBufferAttribute;
  eyesAnim2Attr: THREE.InstancedBufferAttribute;
}

function createDeathPuffBillboardMaterial(
  softPuffTexture: THREE.DataTexture,
  depthUniforms: DepthSharedUniforms = createDepthSharedUniforms(),
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: softPuffTexture },
      tDepth: depthUniforms.tDepth,
      uResolution: depthUniforms.uResolution,
      uCameraNear: depthUniforms.uCameraNear,
      uCameraFar: depthUniforms.uCameraFar,
      uHasDepth: depthUniforms.uHasDepth,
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
      ${DEPTH_FADE_GLSL}
      varying vec2 vUv;
      varying vec4 vTintAlpha;

      void main() {
        vec4 tex = texture2D( uMap, vUv );
        float depthSoft = smoothstep( 0.0, 0.85, getSceneDepthDiff() );
        float a = tex.a * vTintAlpha.a * depthSoft;
        if ( a < 0.01 ) discard;
        vec3 col = clamp( tex.rgb * vTintAlpha.rgb, vec3( 0.0 ), vec3( 0.92 ) );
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
  mat.customProgramCacheKey = () => 'instanced-chuchu-jelly-v2';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uBloodMoon = res.bloodMoonUniform;
    shader.uniforms.uSunDir = res.sunDirUniform;
    shader.uniforms.uSunColor = res.sunColorUniform;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
#include <common>
uniform float uBloodMoon;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `
#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * 0.28 * ( 1.0 - clamp( uBloodMoon, 0.0, 1.0 ) * 0.72 );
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

		vec3 rawUp = ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz;
		float upLen = length( rawUp );
		vec3 upView = upLen > 1e-4 ? rawUp / upLen : vec3( 0.0, 1.0, 0.0 );
		float upFacing = clamp( dot( nView, upView ) * 0.5 + 0.5, 0.0, 1.0 );

		vec3 rawKey = ( viewMatrix * vec4( uSunDir, 0.0 ) ).xyz;
		float keyLen = length( rawKey );
		vec3 keyDirView = keyLen > 1e-4 ? rawKey / keyLen : vec3( 0.42, 0.78, 0.46 );

		// Analytical Beer-Lambert optical absorption derived from per-instance droplet hue
		vec3 absorb = ( vec3( 1.0 ) - clamp( diffuseColor.rgb, vec3( 0.06 ), vec3( 0.96 ) ) ) * 3.4;
		float chord = mix( 0.20, 1.0, ndotv ) * mix( 1.12, 0.48, upFacing );
		vec3 beerTrans = exp( -chord * absorb );

		float cosT = dot( vView, -keyDirView );
		float gHG = 0.50;
		float kHG = max( 1.0 + gHG * gHG - 2.0 * gHG * cosT, 0.02 );
		float fwdScatter = clamp( ( ( 1.0 - gHG * gHG ) / ( 12.56637 * kHG * sqrt( kHG ) ) ) * 2.0, 0.0, 1.2 );

		vec3 halfRaw = keyDirView + vView;
		float halfLen = length( halfRaw );
		vec3 halfVec = halfLen > 1e-4 ? halfRaw / halfLen : vView;
		float specVal = pow( max( dot( nView, halfVec ), 0.0001 ), 20.0 );
		float specCap = smoothstep( 0.64, 0.76, specVal );
		float bmDamp = mix( 1.0, 0.34, bm );
		float specPin = smoothstep( 0.86, 0.95, specVal ) * ( 1.0 - bm * 0.72 );
		float contour = ( 1.0 - smoothstep( 0.10, 0.22, ndotv ) ) * 0.65;

		vec3 dayLightTint = mix( vec3( 0.9 ), uSunColor, 0.45 );
		vec3 bmLightTint = mix( dayLightTint, vec3( 0.88, 0.28, 0.24 ), bm * 0.72 );
		vec3 baseDrop = mix( outgoingLight, outgoingLight * vec3( 0.44, 0.24, 0.34 ) + vec3( 0.036, 0.009, 0.018 ), bm * 0.84 );
		vec3 jellyScatter = beerTrans * bmLightTint * ( 0.68 + 0.42 * fwdScatter + 0.35 * fresnel ) * bmDamp;
		outgoingLight = mix( baseDrop, jellyScatter, 0.65 );
		outgoingLight += mix( vec3( 1.0 ), uSunColor, 0.4 ) * specCap * 0.48 * bmDamp;
		outgoingLight = min( outgoingLight, vec3( 0.92 ) );
		vec3 activeContour = mix( vec3( 0.04, 0.08, 0.10 ), vec3( 0.040, 0.008, 0.020 ), bm );
		outgoingLight = mix( outgoingLight, activeContour, contour );
		outgoingLight += mix( vec3( 1.0 ), uSunColor, 0.35 ) * specPin * 0.42;
		if ( bm > 0.001 ) {
			float bmRim = smoothstep( 0.28, 0.84, pow( max( fresnel, 1e-4 ), 3.2 ) );
			outgoingLight += vec3( 1.35, 0.035, 0.055 ) * bmRim * bm;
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
  private readonly wizzOrbCoreMat: THREE.ShaderMaterial;
  private readonly wizzOrbCoreMesh: THREE.InstancedMesh;
  private readonly wizzOrbHaloGeo: THREE.RingGeometry;
  private readonly wizzOrbHaloMat: THREE.ShaderMaterial;
  private readonly wizzOrbHaloMesh: THREE.InstancedMesh;
  private wizzOrbCount = 0;

  // Pre-allocated scratch math objects (ZERO per-frame allocations)
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpColor = new THREE.Color(1, 1, 1);

  constructor(
    scene: THREE.Scene,
    res: SharedEnemyResources,
    depthUniforms: DepthSharedUniforms = createDepthSharedUniforms(),
  ) {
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

      const bodyAnim2Arr = new Float32Array(cfg.capacity * 4);
      const eyesAnim2Arr = new Float32Array(cfg.capacity * 4);
      const bodyAnim2Attr = new THREE.InstancedBufferAttribute(bodyAnim2Arr, 4);
      const eyesAnim2Attr = new THREE.InstancedBufferAttribute(eyesAnim2Arr, 4);
      bodyAnim2Attr.setUsage(THREE.DynamicDrawUsage);
      eyesAnim2Attr.setUsage(THREE.DynamicDrawUsage);

      proto.bodyGeo.setAttribute('aFlash', bodyFlashAttr);
      proto.bodyGeo.setAttribute('aAnim', bodyAnimAttr);
      proto.bodyGeo.setAttribute('aAnim2', bodyAnim2Attr);
      proto.eyesGeo.setAttribute('aFlash', eyesFlashAttr);
      proto.eyesGeo.setAttribute('aAnim', eyesAnimAttr);
      proto.eyesGeo.setAttribute('aAnim2', eyesAnim2Attr);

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
      eyesMesh.visible = false;
      eyesMesh.frustumCulled = false;
      eyesMesh.castShadow = false;
      eyesMesh.receiveShadow = false;
      eyesMesh.userData.skipDepthPrepass = true;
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
        bodyAnim2Arr,
        eyesAnim2Arr,
        bodyAnim2Attr,
        eyesAnim2Attr,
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
    this.deathPuffMat = createDeathPuffBillboardMaterial(res.softPuffTexture, depthUniforms);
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
    this.jellyMesh.visible = false;
    this.jellyMesh.frustumCulled = false;
    this.jellyMesh.castShadow = false;
    this.jellyMesh.receiveShadow = false;
    this.jellyMesh.userData.skipDepthPrepass = true;
    this.jellyMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Initialize instanceColor buffer once so Three.js binds USE_INSTANCING_COLOR
    for (let i = 0; i < JELLY_DROP_CAP; i++) {
      this.jellyMesh.setColorAt(i, this.tmpColor);
    }
    if (this.jellyMesh.instanceColor) {
      this.jellyMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    scene.add(this.jellyMesh);

    // 6. Shared Wizzrobe cel-shaded Fresnel arcane fire orb + feathered halo InstancedMeshes
    this.wizzOrbCoreGeo = new THREE.OctahedronGeometry(0.32, 2);
    this.wizzOrbCoreMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: res.timeUniform,
        uSunDir: res.sunDirUniform,
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        varying vec3 vLocalPos;
        void main() {
          vLocalPos = position;
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal + vec3(1e-5));
          vViewDir = normalize(cameraPosition - wp.xyz + vec3(1e-5));
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        varying vec3 vLocalPos;
        void main() {
          vec3 N = normalize(vWorldNormal + vec3(1e-5));
          vec3 V = normalize(vViewDir + vec3(1e-5));
          vec3 L = normalize(uSunDir + vec3(1e-5));
          float ndl = dot(N, L);
          float ndotv = clamp(dot(N, V), 0.0, 1.0);
          float fresnel = pow(max(1e-4, 1.0 - ndotv), 2.2);
          float cel = smoothstep(-0.12, 0.24, ndl);
          float swirl = 0.5 + 0.5 * sin(vLocalPos.y * 14.0 - uTime * 7.5 + vLocalPos.x * 9.0);
          vec3 deepCore = vec3(0.42, 0.06, 0.04);
          vec3 midFlame = vec3(1.18, 0.28, 0.06);
          vec3 hotRim = vec3(2.35, 1.32, 0.24);
          vec3 col = mix(deepCore, midFlame, 0.35 + 0.65 * cel);
          col = mix(col, hotRim, clamp(fresnel * 0.85 + swirl * 0.25 * cel, 0.0, 1.0));
          // Crisp dark ink edge contour so arcane orb pops against grass & Travel Gate
          float ink = 1.0 - smoothstep(0.08, 0.22, ndotv);
          col = mix(col, vec3(0.14, 0.02, 0.03), ink * 0.55);
          gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(2.6)), 1.0);
        }
      `,
      toneMapped: false,
    });
    this.wizzOrbCoreMesh = new THREE.InstancedMesh(
      this.wizzOrbCoreGeo,
      this.wizzOrbCoreMat,
      WIZZ_ORB_CAP,
    );
    this.wizzOrbCoreMesh.count = 0;
    this.wizzOrbCoreMesh.visible = false;
    this.wizzOrbCoreMesh.frustumCulled = false;
    this.wizzOrbCoreMesh.userData.skipDepthPrepass = true;
    this.wizzOrbCoreMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.wizzOrbCoreMesh);

    this.wizzOrbHaloGeo = new THREE.RingGeometry(0.76, 1.0, 24);
    this.wizzOrbHaloMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: res.timeUniform,
      },
      vertexShader: /* glsl */ `
        varying vec2 vLocalXY;
        void main() {
          vLocalXY = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vLocalXY;
        void main() {
          float r = length(vLocalXY);
          float band = sin(clamp((r - 0.76) / 0.24, 0.0, 1.0) * 3.14159265);
          float ang = atan(vLocalXY.y, vLocalXY.x + 1e-5);
          float spark = 0.68 + 0.32 * sin(ang * 4.0 - uTime * 8.0);
          float a = clamp(band * band * spark * 0.78, 0.0, 0.85);
          if (a < 0.01) discard;
          vec3 col = mix(vec3(1.45, 0.42, 0.06), vec3(2.35, 1.55, 0.32), band);
          gl_FragColor = vec4(col, a);
        }
      `,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.wizzOrbHaloMesh = new THREE.InstancedMesh(
      this.wizzOrbHaloGeo,
      this.wizzOrbHaloMat,
      WIZZ_ORB_CAP,
    );
    this.wizzOrbHaloMesh.count = 0;
    this.wizzOrbHaloMesh.visible = false;
    this.wizzOrbHaloMesh.frustumCulled = false;
    this.wizzOrbHaloMesh.userData.skipDepthPrepass = true;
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
    attackPose = 0,
    staggerTilt = 0,
    blinkAmount = 0,
    moveBlend = 1,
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

    b.bodyAnim2Arr[i4] = attackPose;
    b.bodyAnim2Arr[i4 + 1] = staggerTilt;
    b.bodyAnim2Arr[i4 + 2] = blinkAmount;
    b.bodyAnim2Arr[i4 + 3] = moveBlend;

    b.eyesAnim2Arr[i4] = attackPose;
    b.eyesAnim2Arr[i4 + 1] = staggerTilt;
    b.eyesAnim2Arr[i4 + 2] = blinkAmount;
    b.eyesAnim2Arr[i4 + 3] = moveBlend;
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

  /**
   * Commit counts & dirty flags ONLY for the single bucket + shadow (+ optional elite ring)
   * touched by an out-of-loop spawn (paused/title/debug) without disturbing other buckets or VFX pools.
   */
  public commitSpawned(bucketId: InstancedEnemyBucketId, includeEliteRing: boolean): void {
    const b = this.buckets[bucketId];
    b.bodyMesh.count = b.count;
    b.eyesMesh.count = b.count;
    const hasAny = b.count > 0;
    b.bodyMesh.visible = hasAny;
    b.eyesMesh.visible = hasAny;
    if (hasAny) {
      b.bodyMesh.instanceMatrix.needsUpdate = true;
      b.eyesMesh.instanceMatrix.needsUpdate = true;
      b.bodyFlashAttr.needsUpdate = true;
      b.eyesFlashAttr.needsUpdate = true;
      b.bodyAnimAttr.needsUpdate = true;
      b.eyesAnimAttr.needsUpdate = true;
      b.bodyAnim2Attr.needsUpdate = true;
      b.eyesAnim2Attr.needsUpdate = true;
    }

    this.shadowMesh.count = this.shadowCount;
    this.shadowMesh.visible = this.shadowCount > 0;
    if (this.shadowCount > 0) {
      this.shadowMesh.instanceMatrix.needsUpdate = true;
    }

    if (includeEliteRing) {
      this.eliteRingMesh.count = this.eliteRingCount;
      this.eliteRingMesh.visible = this.eliteRingCount > 0;
      if (this.eliteRingCount > 0) {
        this.eliteRingMesh.instanceMatrix.needsUpdate = true;
      }
    }
  }

  /** Finalize counts & upload dirty GPU buffers for the current frame. */
  public endFrame(): void {
    for (let i = 0; i < ALL_INSTANCED_BUCKETS.length; i++) {
      const b = this.buckets[ALL_INSTANCED_BUCKETS[i]];
      b.bodyMesh.count = b.count;
      b.eyesMesh.count = b.count;
      const hasAny = b.count > 0;
      b.bodyMesh.visible = hasAny;
      b.eyesMesh.visible = hasAny;
      if (hasAny) {
        b.bodyMesh.instanceMatrix.needsUpdate = true;
        b.eyesMesh.instanceMatrix.needsUpdate = true;
        b.bodyFlashAttr.needsUpdate = true;
        b.eyesFlashAttr.needsUpdate = true;
        b.bodyAnimAttr.needsUpdate = true;
        b.eyesAnimAttr.needsUpdate = true;
        b.bodyAnim2Attr.needsUpdate = true;
        b.eyesAnim2Attr.needsUpdate = true;
      }
    }

    this.shadowMesh.count = this.shadowCount;
    this.shadowMesh.visible = this.shadowCount > 0;
    if (this.shadowCount > 0) {
      this.shadowMesh.instanceMatrix.needsUpdate = true;
    }

    this.eliteRingMesh.count = this.eliteRingCount;
    this.eliteRingMesh.visible = this.eliteRingCount > 0;
    if (this.eliteRingCount > 0) {
      this.eliteRingMesh.instanceMatrix.needsUpdate = true;
    }

    this.deathRingMesh.count = this.deathRingCount;
    this.deathRingMesh.visible = this.deathRingCount > 0;
    if (this.deathRingCount > 0) {
      this.deathRingMesh.instanceMatrix.needsUpdate = true;
      this.deathRingTintAttr.needsUpdate = true;
    }

    this.deathPuffMesh.count = this.deathPuffCount;
    this.deathPuffMesh.visible = this.deathPuffCount > 0;
    if (this.deathPuffCount > 0) {
      this.deathPuffMesh.instanceMatrix.needsUpdate = true;
      this.deathPuffTintAttr.needsUpdate = true;
    }

    this.jellyMesh.count = this.jellyCount;
    this.jellyMesh.visible = this.jellyCount > 0;
    if (this.jellyCount > 0) {
      this.jellyMesh.instanceMatrix.needsUpdate = true;
      if (this.jellyMesh.instanceColor) {
        this.jellyMesh.instanceColor.needsUpdate = true;
      }
    }

    this.wizzOrbCoreMesh.count = this.wizzOrbCount;
    this.wizzOrbHaloMesh.count = this.wizzOrbCount;
    const hasOrb = this.wizzOrbCount > 0;
    this.wizzOrbCoreMesh.visible = hasOrb;
    this.wizzOrbHaloMesh.visible = hasOrb;
    if (hasOrb) {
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
