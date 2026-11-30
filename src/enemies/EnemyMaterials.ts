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
  sunDirUniform: { value: THREE.Vector3 };
  sunColorUniform: { value: THREE.Color };
  ambientColorUniform: { value: THREE.Color };
  timeUniform: { value: number };
  hinoxHitFlashUniform: { value: number };
  guardianHitFlashUniform: { value: number };
  setBloodMoonIntensity: (intensity: number) => void;
  setLighting: (sunDir: THREE.Vector3, sunColor: THREE.Color, ambientColor: THREE.Color) => void;
  setTime: (elapsed: number) => void;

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
    hinoxBark: THREE.MeshToonMaterial;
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
  /** Preserves weathered ivory-ash bone hue under crimson Blood Moon lighting (prevents flat white or bubble-gum pink). */
  bonePreserve?: number;
  /** RGB Beer-Lambert optical absorption coefficients for gelatinous Chuchus. */
  jellyAbsorb?: [number, number, number];
  /** Deep jewel-toned interior core color for gelatinous Chuchus. */
  jellyCoreColor?: number;
  /** Enables subtle volume-conserving gelatin_bulge(t) vertex wobble on factory Chuchu meshes. */
  chuchuWobble?: boolean;
  /** Procedural surface craft style: 0=standard, 1=guardianBronze, 2=guardianStone, 3=hinoxHide, 4=hinoxBark, 5=hinoxLeaf. */
  surfaceStyle?: number;
  /** Optional shared hit-flash uniform so boss rigs keep ~35% base shading during hit-flash. */
  hitFlashUniform?: { value: number };
}

interface EnemyLightingUniformRefs {
  bloodMoon: { value: number };
  sunDir: { value: THREE.Vector3 };
  sunColor: { value: THREE.Color };
  ambientColor: { value: THREE.Color };
  time: { value: number };
}

/**
 * Shared GLSL ES 1.00/3.00-compatible float hash & value FBM helpers (David Hoskins Hash without Sine).
 * Used for Guardian verdigris patina, carved stone, Hinox hide/bark/moss, and radial slam cracks.
 */
const ENEMY_NOISE_GLSL = /* glsl */ `
float enemyHash12( vec2 p ) {
	vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
	p3 += dot( p3, p3.yzx + 33.33 );
	return fract( ( p3.x + p3.y ) * p3.z );
}

float enemyNoise2( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	float a = enemyHash12( i );
	float b = enemyHash12( i + vec2( 1.0, 0.0 ) );
	float c = enemyHash12( i + vec2( 0.0, 1.0 ) );
	float d = enemyHash12( i + vec2( 1.0, 1.0 ) );
	return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
}

float enemyFbm3( vec2 p ) {
	mat2 m = mat2( 1.68, 1.16, -1.16, 1.68 );
	float v = 0.56 * enemyNoise2( p );
	p = m * p + vec2( 11.3, 7.1 );
	v += 0.28 * enemyNoise2( p );
	p = m * p + vec2( 5.7, 13.9 );
	v += 0.16 * enemyNoise2( p );
	return v;
}

float enemyTriNoise2( vec3 p, vec3 tw ) {
	return enemyNoise2( p.xy ) * tw.z + enemyNoise2( p.zy ) * tw.x + enemyNoise2( p.xz ) * tw.y;
}

float enemyTriFbm3( vec3 p, vec3 tw ) {
	return enemyFbm3( p.xy ) * tw.z + enemyFbm3( p.zy ) * tw.x + enemyFbm3( p.xz ) * tw.y;
}
`;

/**
 * Attaches a Three.js 0.170 MeshToonMaterial onBeforeCompile hook adding:
 * 1) Live sun-synced directional lighting (uSunDir / uSunColor / uAmbientColor).
 * 2) Sharp, grazing-angle-only painterly dark ink silhouette contour (no smudging on flat faces).
 * 3) Analytical Beer-Lambert gelatinous Chuchu shading + Henyey-Greenstein backlit scatter + animated internal caustics.
 * 4) Procedural boss surface craft: Guardian copper verdigris runoff, carved Sheikah/Malice stone,
 *    Hinox matte mottled hide, weathered wood-bark & moss club, and dappled foliage.
 * 5) Tasteful Blood Moon crimson-scarlet silhouette rim (pow(1-ndotv, 3.2), never washing bodies pink)
 *    and weathered ivory-ash Stal-Knight shading (ref-015).
 * 6) Optional boss hit-flash retaining ~35% of base silhouette shading (no white marshmallow blobs).
 */
function applyEnemySilhouetteShader(
  mat: THREE.MeshToonMaterial,
  opts: EnemyToonOpts,
  lighting: EnemyLightingUniformRefs,
): void {
  const outlineColor = new THREE.Color(opts.outlineColor ?? 0x16121a);
  const outlineStrength = opts.outlineStrength ?? 0.82;
  const outlineWidth = opts.outlineWidth ?? 0.34;
  const rimColor = new THREE.Color(opts.rimColor ?? 0xffe6b8);
  const rimStrength = opts.rimStrength ?? 0.38;
  const glossStrength = opts.glossStrength ?? 0.0;
  const bonePreserve = opts.bonePreserve ?? 0.0;
  const jellyAbsorb = new THREE.Vector3(
    opts.jellyAbsorb?.[0] ?? 2.85,
    opts.jellyAbsorb?.[1] ?? 0.72,
    opts.jellyAbsorb?.[2] ?? 0.16,
  );
  const jellyCoreColor = new THREE.Color(opts.jellyCoreColor ?? 0x0f5c85);
  const surfaceStyle = opts.surfaceStyle ?? 0;
  const chuchuWobble = Boolean(opts.chuchuWobble);
  const hitFlashUniform = opts.hitFlashUniform ?? { value: 0 };

  mat.customProgramCacheKey = () =>
    chuchuWobble ? 'enemy-toon-silhouette-v3-chuchu' : 'enemy-toon-silhouette-v3';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uOutlineColor = { value: outlineColor };
    shader.uniforms.uOutlineStrength = { value: outlineStrength };
    shader.uniforms.uOutlineWidth = { value: outlineWidth };
    shader.uniforms.uRimColor = { value: rimColor };
    shader.uniforms.uRimStrength = { value: rimStrength };
    shader.uniforms.uGlossStrength = { value: glossStrength };
    shader.uniforms.uBonePreserve = { value: bonePreserve };
    shader.uniforms.uJellyAbsorb = { value: jellyAbsorb };
    shader.uniforms.uJellyCoreColor = { value: jellyCoreColor };
    shader.uniforms.uSurfaceStyle = { value: surfaceStyle };
    shader.uniforms.uHitFlash = hitFlashUniform;
    shader.uniforms.uBloodMoon = lighting.bloodMoon;
    shader.uniforms.uSunDir = lighting.sunDir;
    shader.uniforms.uSunColor = lighting.sunColor;
    shader.uniforms.uAmbientColor = lighting.ambientColor;
    shader.uniforms.uTime = lighting.time;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
#include <common>
uniform float uTime;
varying vec3 vObjPos;
varying vec3 vObjNorm;
varying vec3 vWorldNorm;
`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `
#include <beginnormal_vertex>
vObjNorm = objectNormal;
${
  chuchuWobble
    ? /* glsl */ `
{
	float hT = clamp( position.y / 1.09, 0.0, 1.0 );
	float ph = uTime * 5.4;
	float asym = sin( ph - 0.38 * sin( ph ) );
	float slump = clamp( 0.14 + 0.12 * asym, 0.0, 0.28 );
	float c = 1.0 - 0.5 * slump;
	float beta = ( 1.0 / c - 1.0 ) / 1.17;
	float wBulge = ( 1.0 - hT ) * ( 1.0 - hT ) * ( 1.0 + 6.0 * hT ) / 1.42;
	float radScale = 1.0 + beta * wBulge;
	objectNormal = normalize( vec3( objectNormal.x / radScale, objectNormal.y / c, objectNormal.z / radScale ) + vec3( 1e-5 ) );
}
`
    : ''
}
`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
#include <begin_vertex>
vObjPos = position;
${
  chuchuWobble
    ? /* glsl */ `
{
	float hT = clamp( transformed.y / 1.09, 0.0, 1.0 );
	float ph = uTime * 5.4;
	float asym = sin( ph - 0.38 * sin( ph ) );
	float slump = clamp( 0.14 + 0.12 * asym, 0.0, 0.28 );
	float c = 1.0 - 0.5 * slump;
	float beta = ( 1.0 / c - 1.0 ) / 1.17;
	float wBulge = ( 1.0 - hT ) * ( 1.0 - hT ) * ( 1.0 + 6.0 * hT ) / 1.42;
	float radScale = 1.0 + beta * wBulge;
	transformed.xz *= radScale;
	transformed.y *= c;
	transformed.x += sin( 3.1415926 * hT ) * cos( uTime * 6.8 ) * 0.032;
}
`
    : ''
}
`,
      )
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `
#include <worldpos_vertex>
vWorldNorm = normalize( ( vec4( transformedNormal, 0.0 ) * viewMatrix ).xyz + vec3( 1e-5 ) );
`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
#include <common>
${ENEMY_NOISE_GLSL}
uniform vec3 uOutlineColor;
uniform float uOutlineStrength;
uniform float uOutlineWidth;
uniform vec3 uRimColor;
uniform float uRimStrength;
uniform float uGlossStrength;
uniform float uBonePreserve;
uniform vec3 uJellyAbsorb;
uniform vec3 uJellyCoreColor;
uniform float uSurfaceStyle;
uniform float uHitFlash;
uniform float uBloodMoon;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbientColor;
uniform float uTime;
varying vec3 vObjPos;
varying vec3 vObjNorm;
varying vec3 vWorldNorm;
`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
#include <color_fragment>
	float enemyCircuitSeam = 0.0;
	if ( uSurfaceStyle > 0.5 ) {
		vec3 wn = normalize( vWorldNorm + vec3( 1e-5 ) );
		vec3 an = abs( normalize( vObjNorm + vec3( 1e-5 ) ) );
		vec3 tw = an * an;
		tw /= max( tw.x + tw.y + tw.z, 1e-4 );

		if ( uSurfaceStyle < 1.5 ) {
			// 1: Guardian Ancient Bronze Verdigris Runoff (seamless 3D triplanar, zero atan seam)
			float weather = enemyTriFbm3( vObjPos * 3.1, tw );
			float grains = enemyTriFbm3( vObjPos * 13.0 + vec3( 3.1, 1.7, 5.3 ), tw );
			vec3 flowP = vec3( ( vObjPos.x + 0.14 * sin( vObjPos.y * 5.2 ) ) * 5.8, vObjPos.y * 1.45, ( vObjPos.z + 0.14 * cos( vObjPos.y * 5.2 ) ) * 5.8 );
			float flow = enemyTriFbm3( flowP, tw );
			vec3 trickleP = vec3( vObjPos.x * 13.0 + 1.2 * sin( 3.1 * vObjPos.y ), vObjPos.y * 2.4, vObjPos.z * 13.0 + 1.2 * cos( 3.1 * vObjPos.y ) );
			float trickle = enemyTriFbm3( trickleP, tw );
			float gravityBias = 1.0 - smoothstep( -0.42, 0.58, wn.y );
			float streak = smoothstep( 0.42, 0.82, ( 0.24 + 0.44 * flow + 0.36 * trickle + 0.16 * weather ) * ( 0.45 + 0.55 * gravityBias ) + 0.14 * ( grains - 0.5 ) );
			float generalOxide = smoothstep( 0.62, 0.86, weather + 0.16 * grains ) * 0.65;
			float oxide = clamp( max( streak, generalOxide ), 0.0, 0.88 );
			vec3 hammeredBronze = diffuseColor.rgb * ( 0.82 + 0.28 * grains );
			vec3 verdigrisCrust = mix( vec3( 0.09, 0.31, 0.25 ), vec3( 0.44, 0.68, 0.55 ), clamp( 0.5 * flow + 0.5 * grains, 0.0, 1.0 ) );
			diffuseColor.rgb = mix( hammeredBronze, verdigrisCrust, oxide );
			diffuseColor.rgb *= 0.82 + 0.22 * weather + 0.10 * streak;
		} else if ( uSurfaceStyle < 2.5 ) {
			// 2: Guardian Carved Dark-Teal Temple Stone + Sheikah/Malice Glowing Circuit Seams (seamless 3D triplanar)
			float stoneGrain = enemyTriFbm3( vObjPos * 6.2, tw );
			float microChip = enemyTriFbm3( vObjPos * 16.5 + vec3( 7.2, 4.1, 2.9 ), tw );
			float blockH = abs( fract( vObjPos.y * 2.2 + 0.18 * ( stoneGrain - 0.5 ) ) - 0.5 );
			float rowStagger = floor( vObjPos.y * 2.2 ) * 0.5;
			float mortarH = 1.0 - smoothstep( 0.015, 0.055, blockH );
			float mortarVX = 1.0 - smoothstep( 0.015, 0.055, abs( fract( vObjPos.x * 2.1 + rowStagger ) - 0.5 ) );
			float mortarVZ = 1.0 - smoothstep( 0.015, 0.055, abs( fract( vObjPos.z * 2.1 + rowStagger ) - 0.5 ) );
			float mortar = max( mortarH, mortarVX * tw.z + mortarVZ * tw.x + max( mortarVX, mortarVZ ) * tw.y );
			// Carved ancient circuit tracks along horizontal tiers & vertical ribs
			float seamH = 1.0 - smoothstep( 0.008, 0.028, abs( fract( vObjPos.y * 1.65 + 0.25 ) - 0.5 ) );
			float seamVX = 1.0 - smoothstep( 0.008, 0.026, abs( fract( vObjPos.x * 1.05 ) - 0.5 ) );
			float seamVZ = 1.0 - smoothstep( 0.008, 0.026, abs( fract( vObjPos.z * 1.05 ) - 0.5 ) );
			float seamV = seamVX * tw.z + seamVZ * tw.x + max( seamVX, seamVZ ) * tw.y;
			float circuitGate = smoothstep( 0.38, 0.70, enemyTriNoise2( vObjPos * 3.2, tw ) );
			enemyCircuitSeam = max( seamH * circuitGate, seamV * 0.65 ) * ( 0.72 + 0.28 * sin( uTime * 3.6 - vObjPos.y * 4.2 ) );
			// Moss/dust settles gently in upward ledges
			float dust = smoothstep( 0.48, 0.86, wn.y ) * smoothstep( 0.42, 0.78, stoneGrain );
			diffuseColor.rgb *= mix( 0.76, 1.12, stoneGrain * 0.72 + microChip * 0.28 );
			diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * 0.52, mortar * 0.65 );
			diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.18, 0.29, 0.24 ), dust * 0.32 );
		} else if ( uSurfaceStyle < 3.5 ) {
			// 3: Hinox Matte Painterly Mottled Giant Hide (ref-012, seamless 3D triplanar — zero atan seam!)
			vec2 uvXY = vObjPos.xy * 1.9;
			vec2 uvZY = vObjPos.zy * 1.9;
			vec2 uvXZ = vObjPos.xz * 1.9;
			float warp = enemyFbm3( uvXY * 1.2 ) * tw.z + enemyFbm3( uvZY * 1.2 ) * tw.x + enemyFbm3( uvXZ * 1.2 ) * tw.y;
			vec2 wOff = vec2( warp * 1.15, -warp * 0.85 );
			float mottle = enemyFbm3( uvXY * 2.2 + wOff ) * tw.z + enemyFbm3( uvZY * 2.2 + wOff ) * tw.x + enemyFbm3( uvXZ * 2.2 + wOff ) * tw.y;
			float pores = enemyNoise2( uvXY * 7.5 ) * tw.z + enemyNoise2( uvZY * 7.5 ) * tw.x + enemyNoise2( uvXZ * 7.5 ) * tw.y;
			float crease = smoothstep( 0.42, 0.72, abs( sin( vObjPos.y * 7.5 + mottle * 3.0 ) ) );
			vec3 warmMottle = diffuseColor.rgb * vec3( 1.14, 1.07, 0.94 );
			vec3 darkFold = diffuseColor.rgb * vec3( 0.68, 0.62, 0.65 );
			vec3 hideCol = mix( darkFold, warmMottle, smoothstep( 0.28, 0.76, mottle ) );
			hideCol *= 0.90 + 0.12 * pores - 0.07 * ( 1.0 - crease );
			diffuseColor.rgb = hideCol;
		} else if ( uSurfaceStyle < 4.5 ) {
			// 4: Hinox Weathered Tree-Trunk Bark & Moss Club (seamless 3D triplanar, zero atan seam)
			vec3 barkP = vec3( vObjPos.x * 3.4, vObjPos.y * 2.2, vObjPos.z * 3.4 );
			float barkWarp = enemyTriFbm3( barkP * 2.4, tw );
			float ridgeX = sin( vObjPos.x * 16.0 + barkWarp * 5.2 + vObjPos.y * 1.8 );
			float ridgeZ = sin( vObjPos.z * 16.0 + barkWarp * 5.2 + vObjPos.y * 1.8 );
			float ridgeWave = ridgeX * tw.z + ridgeZ * tw.x + sin( ( vObjPos.x + vObjPos.z ) * 11.0 + barkWarp * 5.2 ) * tw.y;
			float furrow = smoothstep( -0.45, 0.55, ridgeWave );
			float fineGrain = enemyTriFbm3( vec3( vObjPos.x * 12.0, vObjPos.y * 7.5, vObjPos.z * 12.0 ), tw );
			vec3 deepFurrow = diffuseColor.rgb * vec3( 0.46, 0.38, 0.32 );
			vec3 weatheredBark = diffuseColor.rgb * vec3( 1.12, 1.04, 0.90 ) * ( 0.85 + 0.24 * fineGrain );
			vec3 barkCol = mix( deepFurrow, weatheredBark, furrow );
			// Upward-facing mossy lichen patches on the gnarled trunk
			float mossNoise = enemyTriFbm3( vec3( vObjPos.x * 3.8 + 4.1, vObjPos.y * 3.8, vObjPos.z * 3.8 + 1.9 ), tw );
			float mossMask = smoothstep( 0.22, 0.72, wn.y + ( mossNoise - 0.5 ) * 0.55 ) * smoothstep( 0.44, 0.72, mossNoise );
			vec3 mossCol = mix( vec3( 0.19, 0.31, 0.13 ), vec3( 0.36, 0.48, 0.18 ), fineGrain );
			diffuseColor.rgb = mix( barkCol, mossCol, mossMask * 0.78 );
		} else {
			// 5: Hinox Painterly Dappled Foliage Club Canopy (matte BotW leaf clusters, seamless 3D triplanar)
			float dapple = enemyTriFbm3( vObjPos * 5.2, tw );
			float leafBit = enemyTriFbm3( vObjPos * 15.0 + vec3( 2.3, 5.1, 3.7 ), tw );
			vec3 deepLeaf = diffuseColor.rgb * vec3( 0.54, 0.68, 0.58 );
			vec3 sunlitLeaf = diffuseColor.rgb * vec3( 1.22, 1.18, 0.78 );
			float canopyLift = smoothstep( -0.25, 0.80, wn.y ) * 0.55 + dapple * 0.45;
			diffuseColor.rgb = mix( deepLeaf, sunlitLeaf, smoothstep( 0.30, 0.78, canopyLift ) ) * ( 0.88 + 0.20 * leafBit );
		}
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

		// World-up and live sun direction transformed into view space
		vec3 rawUp = ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz;
		float upLen = length( rawUp );
		vec3 upView = upLen > 1e-4 ? rawUp / upLen : vec3( 0.0, 1.0, 0.0 );
		float upFacing = clamp( dot( nView, upView ) * 0.5 + 0.5, 0.0, 1.0 );
		float upperMask = smoothstep( 0.26, 0.86, upFacing );

		vec3 rawKey = ( viewMatrix * vec4( uSunDir, 0.0 ) ).xyz;
		float keyLen = length( rawKey );
		vec3 keyDirView = keyLen > 1e-4 ? rawKey / keyLen : vec3( 0.42, 0.78, 0.46 );

		// Separate direct sun/moon band from shadow band for painterly cel shadow tinting
		float directLum = max( 0.0, dot( reflectedLight.directDiffuse, vec3( 0.2126, 0.7152, 0.0722 ) ) );
		float indirectLum = max( 0.0, dot( reflectedLight.indirectDiffuse, vec3( 0.2126, 0.7152, 0.0722 ) ) );
		float litFactor = clamp( directLum / max( directLum + indirectLum, 0.001 ), 0.0, 1.0 );
		float shadowMask = 1.0 - smoothstep( 0.14, 0.56, litFactor );

		float bm = clamp( uBloodMoon, 0.0, 1.0 );

		// Sharper, grazing-angle-only dark ink silhouette contour (avoids smudging flat box/cylinder faces)
		float effOutlineW = uOutlineWidth * 0.70;
		float contourMask = ( 1.0 - smoothstep( effOutlineW * 0.48, effOutlineW, ndotv ) ) * uOutlineStrength;

		// Daylight cool sky ambient shadow lift + live sun-tinted upper rim lift
		vec3 skyShadowTint = mix( vec3( 0.88, 0.94, 1.06 ), uAmbientColor * 1.15, 0.35 );
		vec3 dayCoolShadow = mix( outgoingLight, outgoingLight * skyShadowTint + uAmbientColor * 0.025, shadowMask * 0.42 );
		outgoingLight = mix( dayCoolShadow, outgoingLight, bm );

		// Matte surfaces (Hinox hide/bark/leaf) get softer rim so they never look like shiny plastic
		float matteScale = uSurfaceStyle > 2.5 ? 0.55 : 1.0;
		float rimBand = smoothstep( 0.36, 0.72, fresnel ) * ( 1.0 - contourMask * 0.82 ) * upperMask;
		vec3 sunRimTint = mix( uRimColor, uRimColor * uSunColor, 0.45 );
		outgoingLight += sunRimTint * rimBand * uRimStrength * matteScale * ( 1.0 - bm * 0.72 );

		// Analytical Beer-Lambert Gelatinous Chuchu Shader (adapted from materials/lib/04_jelly.glsl, ref-016)
		float wetSpecPin = 0.0;
		if ( uGlossStrength > 0.001 ) {
			// Optically thick jewel core at center (high ndotv), luminous thin translucent rim at grazing edges
			float chord = mix( 0.16, 1.38, pow( max( ndotv, 0.0001 ), 0.80 ) ) * mix( 1.12, 0.82, upFacing );
			vec3 beerTrans = exp( -chord * uJellyAbsorb );

			// Backlit Henyey-Greenstein forward scatter glow (g = 0.52)
			float cosT = dot( vView, -keyDirView );
			float gHG = 0.52;
			float kHG = max( 1.0 + gHG * gHG - 2.0 * gHG * cosT, 0.02 );
			float hgPhase = ( 1.0 - gHG * gHG ) / ( 12.56637 * kHG * sqrt( kHG ) );
			float fwdScatter = clamp( hgPhase * 1.85, 0.0, 1.10 );

			// Subtle animated internal caustic shimmer inside the translucent gel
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

			// Crisp wet dielectric Fresnel + two-step wet specular cap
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

		// Blood Moon shadow shift: deep cool plum (#2b0d1f, never pure black) + weathered ivory-ash Stal-Knight shading
		if ( bm > 0.001 ) {
			vec3 plumShadow = vec3( 0.040, 0.011, 0.026 );
			if ( uBonePreserve > 0.01 ) {
				// Weathered dark ivory-ash bone under Blood Moon (ref-015: never bright white sticker, never pink)
				vec3 ashLit = vec3( 0.32, 0.27, 0.26 ) * mix( 0.28, 0.82, litFactor );
				vec3 ashShadow = vec3( 0.055, 0.022, 0.034 );
				vec3 weatheredBone = mix( ashLit, ashShadow, shadowMask * 0.80 );
				outgoingLight = mix( outgoingLight, weatheredBone, bm * uBonePreserve * 0.90 );
			}
			vec3 bmShadowed = max( outgoingLight * vec3( 0.50, 0.30, 0.42 ), plumShadow );
			outgoingLight = mix( outgoingLight, bmShadowed, bm * shadowMask * 0.84 );
			outgoingLight = max( outgoingLight, plumShadow * ( 0.52 * bm ) );
		}

		// Keep all non-emissive shaded enemy albedo clamped <= 0.92 linear so Bloom never triggers on bodies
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

		// Pinpoint wet Chuchu highlight gleam (only tiny wet highlight touches bloom)
		if ( wetSpecPin > 0.001 ) {
			outgoingLight += mix( vec3( 1.0 ), uSunColor, 0.35 ) * wetSpecPin * 0.42;
		}

		// Guardian carved Sheikah / Blood Moon Malice glowing circuit seams
		if ( enemyCircuitSeam > 0.01 ) {
			vec3 seamCol = mix( vec3( 0.18, 1.18, 1.45 ), vec3( 1.65, 0.14, 0.22 ), bm );
			outgoingLight += seamCol * enemyCircuitSeam * ( 1.0 - contourMask * 0.7 );
		}

		// Tasteful Blood Moon crimson-scarlet silhouette rim (strictly on rim, NEVER pink body wash; crisp boost on Chuchus & Stal-Knights)
		if ( bm > 0.001 ) {
			float rimBoost = 1.0 + 0.42 * max( uBonePreserve, clamp( uGlossStrength, 0.0, 1.0 ) );
			float bmRimPow = fresnel * fresnel * fresnel;
			float backBias = 0.48 + 0.52 * smoothstep( -0.25, 0.65, dot( nView, keyDirView ) );
			float bmRim = smoothstep( 0.24, 0.80, bmRimPow ) * ( 0.36 + 0.64 * upperMask ) * backBias;
			float bmCrest = pow( max( fresnel, 1e-4 ), 5.2 ) * upperMask;
			outgoingLight += ( vec3( 1.65, 0.032, 0.052 ) * bmRim + vec3( 0.78, 0.02, 0.03 ) * bmCrest ) * rimBoost * bm;
		}

		// Punchy boss hit-flash retaining ~35% of base silhouette shading (zero white marshmallow blobs!)
		float fl = clamp( uHitFlash, 0.0, 1.0 );
		if ( fl > 0.001 ) {
			float flLit = smoothstep( -0.20, 0.55, dot( nView, keyDirView ) );
			vec3 warmCore = mix( vec3( 0.68, 0.56, 0.46 ), vec3( 0.92, 0.86, 0.74 ), flLit );
			float flRim = pow( max( fresnel, 1e-4 ), 2.2 ) * ( 1.0 - contourMask * 0.85 );
			vec3 flashCol = outgoingLight * 0.36 + warmCore * 0.50 + vec3( 0.95, 0.88, 0.72 ) * flRim * 0.40;
			flashCol = mix( flashCol, activeOutline * 0.85, contourMask * 0.88 );
			flashCol = min( flashCol, vec3( 0.92 ) );
			outgoingLight = mix( outgoingLight, flashCol, fl );
		}

		// NaN/Inf-safe HDR clamp
		outgoingLight = clamp( outgoingLight, vec3( 0.0 ), vec3( 3.5 ) );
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
  uniform vec3 uSunDir;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    float nLen = length( vNormalView );
    vec3 n = nLen > 1e-4 ? vNormalView / nLen : vec3( 0.0, 0.0, 1.0 );
    float vLen = length( vViewDir );
    vec3 v = vLen > 1e-4 ? vViewDir / vLen : vec3( 0.0, 0.0, 1.0 );
    float ndotv = clamp( dot( n, v ), 0.0, 1.0 );
    float fresnel = 1.0 - ndotv;

    vec3 rawKey = ( viewMatrix * vec4( uSunDir, 0.0 ) ).xyz;
    float keyLen = length( rawKey );
    vec3 keyDir = keyLen > 1e-4 ? rawKey / keyLen : vec3( 0.42, 0.78, 0.46 );

    // Punchy warm-white core + bright rim retaining strong cel shadow contrast (never flat white marshmallow)
    float lit = smoothstep( -0.18, 0.52, dot( n, keyDir ) );
    vec3 shadedBase = mix( vec3( 0.34, 0.26, 0.22 ), vec3( 0.86, 0.78, 0.66 ), lit );
    float rim = pow( max( fresnel, 1e-4 ), 2.2 );
    vec3 col = shadedBase + vec3( 0.94, 0.88, 0.74 ) * rim * 0.38;

    // Crisp grazing-angle dark umber silhouette contour
    float contour = 1.0 - smoothstep( 0.12, 0.26, ndotv );
    col = mix( col, vec3( 0.08, 0.05, 0.04 ), contour * 0.90 );

    gl_FragColor = vec4( clamp( col, vec3( 0.0 ), vec3( 0.92 ) ), 1.0 );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function createHitFlashMaterial(sunDirUniform: { value: THREE.Vector3 }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: sunDirUniform,
    },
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

/**
 * 6-ray jagged domain-warped radial fracture field adapted from
 * vfx_palette/lib/04_arcane_ground_slam_sigil.glsl (evalFloorCracks L188-232).
 * Input p is unit-disc XZ (|p| <= 1.0). Returns vec2(crackMask, fissureGlow).
 */
const FLOOR_CRACKS_GLSL = /* glsl */ `
vec2 evalFloorCracks( vec2 p, float openAmt ) {
	vec2 xz = p * 2.15;
	float r = length( xz );
	float ang = atan( xz.y, xz.x + 1e-5 );
	const float PI_C = 3.14159265;
	const float TAU_C = 6.28318530;

	float angles[6];
	angles[0] = -2.85;
	angles[1] = -1.92;
	angles[2] = -0.78;
	angles[3] =  0.12;
	angles[4] =  1.28;
	angles[5] =  2.35;

	float minDist = 1e5;
	float crackMask = 0.0;
	float maxReach = mix( 1.25, 2.08, clamp( openAmt, 0.0, 1.0 ) );
	float fw = max( length( fwidth( xz ) ) * 0.9, 0.008 );

	for ( int i = 0; i < 6; i++ ) {
		float fi = float( i );
		float a0 = angles[i];
		float jig = ( enemyNoise2( vec2( r * 4.5 + fi * 7.1, fi * 3.7 ) ) - 0.5 ) * 0.28
		          + ( enemyNoise2( vec2( r * 11.0 + fi * 2.3, 1.9 ) ) - 0.5 ) * 0.11;
		float da = mod( ang - a0 + jig * smoothstep( 0.14, 0.85, r ) + PI_C, TAU_C ) - PI_C;
		float arcD = abs( da ) * max( r, 0.12 );

		float reach = maxReach * ( 0.78 + 0.24 * fract( sin( fi * 19.3 ) * 43758.5 ) );
		float taper = 1.0 - smoothstep( 0.16, reach, r );
		float w = ( 0.048 * taper + 0.008 ) * mix( 0.85, 1.18, openAmt );

		float c = ( 1.0 - smoothstep( w * 0.20, w + fw, arcD ) ) * ( 1.0 - smoothstep( reach - 0.28, reach, r ) );
		crackMask = max( crackMask, c );
		minDist = min( minDist, arcD / max( w, 0.006 ) );
	}

	// Central shattered crater pit
	float crater = ( 1.0 - smoothstep( 0.20, 0.50, r + ( enemyNoise2( xz * 6.5 ) - 0.5 ) * 0.14 ) ) * smoothstep( 0.05, 0.45, openAmt );
	crackMask = max( crackMask, crater );

	// Hot glowing energy seeping along fractured edges
	float edgeGlow = ( 1.0 - smoothstep( 0.30, 2.3, minDist ) ) * ( 1.0 - smoothstep( 0.12, maxReach, r ) );
	edgeGlow = max( edgeGlow, ( 1.0 - smoothstep( 0.16, 0.62, r ) ) * 0.85 * openAmt );

	return vec2( clamp( crackMask, 0.0, 1.0 ), clamp( edgeGlow, 0.0, 1.0 ) );
}
`;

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
  ${ENEMY_NOISE_GLSL}
  ${FLOOR_CRACKS_GLSL}

  varying vec2 vUv;

  void main() {
    float r = vUv.x;
    float angle = vUv.y * 6.2831853;
    vec2 p = vec2( cos( angle ), sin( angle ) ) * r;
    float fw = max( fwidth( r ) * 1.35, 0.004 );
    float prog = clamp( uProgress, 0.0, 1.0 );

    // 1. Crisp fwidth-AA fiery orange-red outer danger perimeter ring + inner timing hairline
    float dOuter = abs( r - 0.945 ) - 0.032;
    float outerRing = 1.0 - smoothstep( -fw * 0.5, fw * 1.4, dOuter );
    float outerHalo = exp( -max( dOuter, 0.0 ) * 22.0 ) * 0.42;
    float outerDash = 0.84 + 0.16 * sin( angle * 16.0 - uTime * 3.8 );

    float dInnerRim = abs( r - 0.865 ) - 0.008;
    float innerRimLine = 1.0 - smoothstep( -fw * 0.5, fw * 1.4, dInnerRim );

    // 2. Pulsing translucent warm amber-red interior fill (never opaque sticker)
    float pulse = 0.82 + 0.18 * sin( uTime * 11.0 );
    float imminent = smoothstep( 0.62, 1.0, prog );
    float imminentFlash = 1.0 + imminent * 0.48 * ( 0.5 + 0.5 * sin( uTime * 28.0 ) );
    float fillGrad = mix( 0.12, 0.30, r * r ) * pulse;

    // 3. Expanding fwidth-AA inner charge ring showing imminent impact timing (0 -> 1)
    float chargeR = mix( 0.08, 0.945, prog );
    float dCharge = abs( r - chargeR ) - 0.016;
    float chargeRing = 1.0 - smoothstep( -fw * 0.5, fw * 1.8, dCharge );
    float chargeHalo = exp( -max( dCharge, 0.0 ) * 18.0 ) * 0.48;
    float chargedWake = ( 1.0 - smoothstep( chargeR - 0.02, chargeR + 0.02, r ) ) * ( 0.12 + 0.20 * prog );

    // 4. 6 jagged domain-warped radial fractures emerging during imminent charge (vfx_palette/04)
    float crackOpen = smoothstep( 0.38, 1.0, prog );
    vec2 cracks = crackOpen > 0.01 ? evalFloorCracks( p, crackOpen ) : vec2( 0.0 );
    float crackLine = cracks.x * crackOpen;
    float crackGlow = cracks.y * crackOpen * ( 0.65 + 0.35 * sin( uTime * 16.0 - r * 10.0 ) );

    // Composite color: fiery orange-red outer + warm amber fill + hot amber/crimson slam cracks
    vec3 col = uFillColor * 0.68;
    col = mix( col, uOuterColor * 1.18, clamp( outerRing * 0.95 + innerRimLine * 0.68 + outerHalo * 0.45, 0.0, 1.0 ) );
    col = mix( col, uChargeColor * 1.28, clamp( chargeRing * 0.94 + chargeHalo * 0.50, 0.0, 1.0 ) );
    // Dark fractured earth rim + incandescent hot amber-crimson fissures
    col = mix( col, vec3( 0.12, 0.03, 0.02 ), crackLine * 0.55 );
    col += vec3( 1.95, 0.68, 0.12 ) * crackGlow * 0.85 * imminentFlash;
    col += vec3( 1.25, 0.52, 0.08 ) * ( chargeRing * 0.50 + outerRing * 0.30 * outerDash ) * imminentFlash;
    col = clamp( col, vec3( 0.0 ), vec3( 2.8 ) );

    float alpha = fillGrad * 0.72 + chargedWake * 0.72
      + ( outerRing * 0.90 + outerHalo * 0.55 ) * outerDash
      + innerRimLine * 0.55
      + chargeRing * 0.90 + chargeHalo * 0.45
      + crackLine * 0.65 + crackGlow * 0.52;
    alpha = clamp( alpha, 0.0, 0.94 ) * clamp( uOpacity, 0.0, 1.0 );

    // Crisp outer anti-aliased clip
    alpha *= ( 1.0 - smoothstep( 0.982, 1.0, r ) );

    if ( alpha < 0.01 ) discard;
    gl_FragColor = vec4( col, alpha );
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
    // Weathered dark-teal carved temple stone base
    ctx.fillStyle = '#aebfc2';
    ctx.fillRect(0, 0, size, size);

    // Subtle chiseled horizontal stone courses
    ctx.strokeStyle = 'rgba(18, 28, 34, 0.44)';
    ctx.lineWidth = 3;
    for (let y = 16; y < size; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }

    // Staggered vertical stone joints
    ctx.strokeStyle = 'rgba(18, 28, 34, 0.28)';
    ctx.lineWidth = 2;
    for (let row = 0; row < 8; row++) {
      const y0 = row * 32;
      const offset = (row % 2) * 32;
      for (let x = offset; x < size; x += 64) {
        ctx.beginPath();
        ctx.moveTo(x, y0);
        ctx.lineTo(x, y0 + 32);
        ctx.stroke();
      }
    }

    // Ancient concentric Sheikah swirl reliefs in tarnished gold-ochre
    ctx.strokeStyle = 'rgba(176, 138, 72, 0.34)';
    ctx.lineWidth = 2.5;
    for (let x = 24; x < size; x += 48) {
      for (let y = 32; y < size; y += 64) {
        ctx.beginPath();
        ctx.arc(x, y, 12, 0, Math.PI * 1.5);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y, 6, Math.PI * 0.4, Math.PI * 1.8);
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

const GUARDIAN_LASER_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4( position, 1.0 );
    vNormalView = normalize( normalMatrix * normal + vec3( 1e-5 ) );
    vViewDir = normalize( -mvPos.xyz + vec3( 1e-5 ) );
    gl_Position = projectionMatrix * mvPos;
  }
`;

/**
 * Volumetric-style 4-tier HDR Guardian plasma beam with counter-rotating UV double-helix
 * filaments and analytical view-angle core pinch (1.0 - abs(dot(N, V))), adapted from
 * vfx_palette/lib/06_arcane_channeling_beam.glsl (L459-565).
 */
const GUARDIAN_LASER_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uBeamColor;
  uniform vec3 uCoreColor;
  uniform float uBeamLength;
  uniform float uFireMode;
  ${DEPTH_FADE_GLSL}

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    vec3 N = normalize( vNormalView + vec3( 1e-5 ) );
    vec3 V = normalize( vViewDir + vec3( 1e-5 ) );

    // Analytical radial distance from beam center axis via view-angle pinch (0 at axis, 1 at silhouette edge)
    float dAxis = clamp( 1.0 - abs( dot( N, V ) ), 0.0, 1.0 );
    float theta = vUv.x * 6.2831853;
    float yMeters = vUv.y * max( uBeamLength, 1.0 );

    // Seamless high-speed axial plasma surge flow along the beam
    float flow1 = sin( yMeters * 3.8 - uTime * 22.0 ) * 0.5 + 0.5;
    float flow2 = sin( yMeters * 8.6 - uTime * 34.0 + 1.4 ) * 0.5 + 0.5;
    float flowMod = 0.84 + 0.16 * ( flow1 * 0.65 + flow2 * 0.35 );

    // Subtle beam width breathing with fire mode
    float fire = clamp( uFireMode, 0.0, 1.0 );
    float beamW = mix( 0.72, 1.05, fire );

    // 4-tier plasma density profile: core / inner / sheath / aura (vfx_palette/06 L471-474)
    float core   = exp( -( dAxis * dAxis ) / max( 0.020 * beamW * beamW, 0.004 ) );
    float inner  = exp( -( dAxis * dAxis ) / max( 0.105 * beamW * beamW, 0.015 ) );
    float sheath = exp( -dAxis / max( 0.28 * beamW, 0.05 ) );
    float edgeTaper = 1.0 - smoothstep( 0.80, 0.995, dAxis );
    float aura   = exp( -dAxis / max( 0.60 * beamW, 0.08 ) ) * edgeTaper;

    // Counter-rotating UV double-helix energy filaments spiraling around the core (L549-563)
    float phase1 = theta - yMeters * 2.3 + uTime * 15.0;
    float phase2 = theta + yMeters * 1.65 - uTime * 11.0 + 1.8;
    float h1 = abs( sin( phase1 ) );
    float h2 = abs( sin( phase2 * 1.5 ) );
    float radialHelixMask = ( 1.0 - smoothstep( 0.28, 0.96, dAxis ) ) * smoothstep( 0.04, 0.34, dAxis );
    float strand1 = exp( -( h1 * h1 ) * 14.0 ) * radialHelixMask;
    float strand2 = exp( -( h2 * h2 ) * 11.0 ) * ( 1.0 - smoothstep( 0.38, 0.98, dAxis ) );

    // Bright emitter & target impact end-flares (vUv.y = 0 at start, 1 at target)
    float endFade = smoothstep( 0.0, 0.035, vUv.y ) * ( 1.0 - smoothstep( 0.965, 1.0, vUv.y ) );
    float emitFlare = exp( -vUv.y * 14.0 ) * ( 0.65 + 0.75 * fire );
    float hitFlare  = exp( -( 1.0 - vUv.y ) * 12.0 ) * ( 0.45 + 0.85 * fire );

    // Compose 4-tier HDR color: white-hot core -> vivid beam plasma -> cobalt/crimson helix aura
    vec3 colOuter = uBeamColor * vec3( 0.72, 0.88, 1.18 );
    vec3 beamCol = uCoreColor * ( core * ( 2.2 + 1.3 * fire ) + inner * 0.55 + ( emitFlare + hitFlare ) * core * 0.9 )
                 + uBeamColor * ( inner * 1.45 + sheath * 0.88 )
                 + colOuter   * ( aura * ( 0.35 + 0.25 * fire ) );

    // Add counter-rotating helical filaments (strongest during lock-on & full blast)
    float helixStrength = mix( 0.45, 1.25, fire );
    beamCol += uBeamColor * strand1 * 1.35 * helixStrength
             + colOuter   * strand2 * 1.10 * helixStrength
             + uCoreColor * strand1 * strand1 * 0.55 * helixStrength;

    beamCol *= flowMod;

    // Soft depth fade where the laser intersects terrain
    float depthFade = smoothstep( 0.0, 0.65, getSceneDepthDiff() );
    float alpha = clamp( ( core * 0.96 + inner * 0.75 + sheath * 0.48 + aura * 0.32 + ( strand1 + strand2 ) * 0.42 ) * endFade * edgeTaper, 0.0, 1.0 );
    alpha *= clamp( uOpacity, 0.0, 1.0 ) * mix( 0.35, 1.0, depthFade );

    if ( alpha < 0.01 ) discard;
    gl_FragColor = vec4( clamp( beamCol, vec3( 0.0 ), vec3( 4.0 ) ), alpha );
  }
`;

export function createGuardianLaserMaterial(
  depthUniforms: DepthSharedUniforms = createDepthSharedUniforms(),
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0.85 },
      uBeamColor: { value: new THREE.Color(2.35, 0.72, 0.14) },
      uCoreColor: { value: new THREE.Color(2.4, 2.35, 2.15) },
      uBeamLength: { value: 10.0 },
      uFireMode: { value: 0.0 },
      tDepth: depthUniforms.tDepth,
      uResolution: depthUniforms.uResolution,
      uCameraNear: depthUniforms.uCameraNear,
      uCameraFar: depthUniforms.uCameraFar,
      uHasDepth: depthUniforms.uHasDepth,
    },
    vertexShader: GUARDIAN_LASER_VERT,
    fragmentShader: GUARDIAN_LASER_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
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
    float crossTick = pow(max(1e-4, abs(cos(rotAng * 2.0))), 28.0) * smoothstep(0.28, 0.42, rNorm) * (1.0 - smoothstep(0.84, 0.94, rNorm));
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
  ${ENEMY_NOISE_GLSL}
  ${FLOOR_CRACKS_GLSL}
  varying vec2 vUv;

  void main() {
    float r = vUv.x;
    float a = vUv.y * 6.2831853;
    vec2 p = vec2( cos( a ), sin( a ) ) * r;

    // 6 domain-warped jagged fractures + central shattered crater pit (vfx_palette/04)
    vec2 cracks = evalFloorCracks( p, 1.0 );
    float crackMask = cracks.x;
    float edgeGlow = cracks.y;

    float pulse = 0.62 + 0.38 * sin( uTime * 9.5 - r * 7.5 );
    float fissureHeat = edgeGlow * pulse;

    // Dark fractured chasm core ringed by incandescent hot amber-crimson magma glow
    vec3 chasmCol = vec3( 0.06, 0.025, 0.02 );
    vec3 magmaCol = mix( vec3( 1.95, 0.24, 0.06 ), vec3( 2.85, 1.25, 0.26 ), smoothstep( 0.25, 0.92, fissureHeat ) );
    vec3 col = mix( chasmCol, magmaCol, clamp( fissureHeat * 1.15, 0.0, 1.0 ) );
    col = mix( col, chasmCol, crackMask * 0.48 * ( 1.0 - fissureHeat * 0.5 ) );

    float outerFade = 1.0 - smoothstep( 0.88, 1.0, r );
    float alpha = clamp( ( crackMask * 0.92 + edgeGlow * 0.68 ) * outerFade * clamp( uOpacity, 0.0, 1.0 ), 0.0, 0.94 );
    if ( alpha < 0.01 ) discard;
    gl_FragColor = vec4( clamp( col, vec3( 0.0 ), vec3( 3.2 ) ), alpha );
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

  // Shared live uniforms (defaulting to Morning Meadow preset until Game.ts syncs biome lighting)
  const bloodMoonUniform = { value: 0 };
  const sunDirUniform = { value: new THREE.Vector3(0.58, 0.56, 0.50).normalize() };
  const sunColorUniform = { value: new THREE.Color('#fff0c8') };
  const ambientColorUniform = { value: new THREE.Color('#96c8dc') };
  const timeUniform = { value: 0 };
  const hinoxHitFlashUniform = { value: 0 };
  const guardianHitFlashUniform = { value: 0 };

  const lightingRefs: EnemyLightingUniformRefs = {
    bloodMoon: bloodMoonUniform,
    sunDir: sunDirUniform,
    sunColor: sunColorUniform,
    ambientColor: ambientColorUniform,
    time: timeUniform,
  };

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
    applyEnemySilhouetteShader(mat, opts ?? {}, lightingRefs);
    return mat;
  };

  // Warm shaded core+rim cel hit-flash with dark contour (fallback for non-boss rigs)
  const hitFlashMat = createHitFlashMaterial(sunDirUniform);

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
    // Chuchus — analytical Beer-Lambert gelatinous BotW jelly (ref-016)
    chuchuBlueBody: toon(0x14828c, {
      emissive: 0x052830,
      emissiveIntensity: 0.18,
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
      chuchuWobble: true,
    }),
    chuchuBlueCore: new THREE.MeshBasicMaterial({
      color: 0x1ca4ad,
      transparent: true,
      opacity: 0.46,
    }),

    chuchuFireBody: toon(0xc42010, {
      emissive: 0x5c1004,
      emissiveIntensity: 0.24,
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
      chuchuWobble: true,
    }),
    chuchuFireCore: new THREE.MeshBasicMaterial({
      color: 0xffa838,
      transparent: true,
      opacity: 0.62,
    }),
    chuchuFireEmber: new THREE.MeshBasicMaterial({
      color: 0xffb703,
    }),

    chuchuElecBody: toon(0xdcb418, {
      emissive: 0x543c00,
      emissiveIntensity: 0.24,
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
      chuchuWobble: true,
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
      outlineWidth: 0.34,
      rimColor: 0xffcca0,
      rimStrength: 0.42,
    }),
    bokoEliteSkin: toon(0x3f7a72, {
      emissive: 0x0b2220,
      emissiveIntensity: 0.18,
      outlineColor: 0x0c1b1d,
      outlineStrength: 0.86,
      outlineWidth: 0.34,
      rimColor: 0xb4f0e4,
      rimStrength: 0.44,
    }),
    bokoBelly: toon(0xebb89a, {
      outlineColor: 0x2c1610,
      outlineStrength: 0.78,
      outlineWidth: 0.30,
      rimColor: 0xfff0d4,
      rimStrength: 0.28,
    }),
    bokoCloth: toon(0x463426, {
      outlineColor: 0x18110c,
      outlineStrength: 0.82,
      outlineWidth: 0.32,
      rimColor: 0xb89c7e,
      rimStrength: 0.24,
    }),
    bokoHorn: toon(0xf2e6c9, {
      outlineColor: 0x241d14,
      outlineStrength: 0.84,
      outlineWidth: 0.32,
      rimColor: 0xfffaf0,
      rimStrength: 0.32,
      bonePreserve: 0.72,
    }),
    bokoWood: toon(0x6e4322, {
      outlineColor: 0x1e1108,
      outlineStrength: 0.8,
      outlineWidth: 0.30,
      rimColor: 0xd4a474,
      rimStrength: 0.24,
    }),
    bokoSpike: toon(0xe6dec6, {
      outlineColor: 0x241d14,
      outlineStrength: 0.8,
      outlineWidth: 0.30,
      bonePreserve: 0.72,
    }),

    // Keese — deep dark-plum silhouette + high-contrast luminous yellow eye
    keeseBody: toon(0x2a143f, {
      emissive: 0x120721,
      emissiveIntensity: 0.24,
      outlineColor: 0x0c0614,
      outlineStrength: 0.78,
      outlineWidth: 0.32,
      rimColor: 0xb288f0,
      rimStrength: 0.44,
    }),
    keeseWing: toon(0x1e0e30, {
      side: THREE.DoubleSide,
      outlineColor: 0x0b0512,
      outlineStrength: 0.72,
      outlineWidth: 0.28,
      rimColor: 0x9b70de,
      rimStrength: 0.38,
    }),
    keeseWingInner: toon(0x452269, {
      side: THREE.DoubleSide,
      outlineColor: 0x11071c,
      outlineStrength: 0.76,
      outlineWidth: 0.28,
      rimColor: 0xc29eff,
      rimStrength: 0.40,
    }),

    // Stal-Knight — weathered ivory bone (aged ivory-ash under Blood Moon, ref-015)
    boneIvory: toon(0xece2c8, {
      emissive: 0x282218,
      emissiveIntensity: 0.14,
      outlineColor: 0x1a1512,
      outlineStrength: 0.9,
      outlineWidth: 0.34,
      rimColor: 0xfff8e6,
      rimStrength: 0.32,
      bonePreserve: 1.0,
    }),
    boneJoint: toon(0x2e2621, {
      outlineColor: 0x120e0c,
      outlineStrength: 0.85,
      outlineWidth: 0.32,
      rimColor: 0x9e9082,
      rimStrength: 0.2,
    }),
    rustIron: toon(0x5b5552, {
      outlineColor: 0x171413,
      outlineStrength: 0.86,
      outlineWidth: 0.32,
      rimColor: 0xd8d0c8,
      rimStrength: 0.34,
    }),
    shieldWood: toon(0x784c2b, {
      outlineColor: 0x1c1109,
      outlineStrength: 0.84,
      outlineWidth: 0.32,
      rimColor: 0xd9a87a,
      rimStrength: 0.28,
    }),
    shieldRim: toon(0x3f3c3a, {
      outlineColor: 0x141212,
      outlineStrength: 0.86,
      outlineWidth: 0.32,
      rimColor: 0xc4beb8,
      rimStrength: 0.32,
    }),

    // Wizzrobe
    wizzRobe: toon(0x2b62c9, {
      emissive: 0x0d2252,
      emissiveIntensity: 0.24,
      side: THREE.DoubleSide,
      outlineColor: 0x0e1834,
      outlineStrength: 0.84,
      outlineWidth: 0.32,
      rimColor: 0x9cd2ff,
      rimStrength: 0.42,
    }),
    wizzTrim: toon(0xf5c842, {
      emissive: 0x5c3e00,
      emissiveIntensity: 0.22,
      outlineColor: 0x261b08,
      outlineStrength: 0.82,
      outlineWidth: 0.30,
      rimColor: 0xfff5b8,
      rimStrength: 0.38,
    }),
    wizzStaff: toon(0x6e4322, {
      outlineColor: 0x1c1008,
      outlineStrength: 0.8,
      outlineWidth: 0.30,
    }),
    wizzOrb: new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.55, 0.42, 0.06),
      toneMapped: false,
    }),

    // Hinox Boss (ref-012: matte painterly mottled burgundy-umber hide, weathered bark & moss club)
    hinoxSkin: toon(0x784f48, {
      emissive: 0x160a09,
      emissiveIntensity: 0.10,
      outlineColor: 0x1a0e10,
      outlineStrength: 0.86,
      outlineWidth: 0.32,
      rimColor: 0xdcb298,
      rimStrength: 0.26,
      surfaceStyle: 3,
      hitFlashUniform: hinoxHitFlashUniform,
    }),
    hinoxBelly: toon(0xcda984, {
      outlineColor: 0x261612,
      outlineStrength: 0.78,
      outlineWidth: 0.28,
      rimColor: 0xf0dcb8,
      rimStrength: 0.22,
      surfaceStyle: 3,
      hitFlashUniform: hinoxHitFlashUniform,
    }),
    hinoxLoincloth: toon(0x4f563d, {
      outlineColor: 0x161a12,
      outlineStrength: 0.84,
      outlineWidth: 0.32,
      rimColor: 0xaeb690,
      rimStrength: 0.22,
      surfaceStyle: 3,
      hitFlashUniform: hinoxHitFlashUniform,
    }),
    hinoxRope: toon(0x9a783a, {
      outlineColor: 0x241a0a,
      outlineStrength: 0.82,
      outlineWidth: 0.30,
      rimColor: 0xe6cb82,
      rimStrength: 0.26,
      hitFlashUniform: hinoxHitFlashUniform,
    }),
    hinoxHorn: toon(0xe6d9bc, {
      outlineColor: 0x221b14,
      outlineStrength: 0.84,
      outlineWidth: 0.32,
      rimColor: 0xf7f0e0,
      rimStrength: 0.30,
      bonePreserve: 0.75,
      hitFlashUniform: hinoxHitFlashUniform,
    }),
    hinoxBark: toon(0x633e22, {
      outlineColor: 0x1a1008,
      outlineStrength: 0.84,
      outlineWidth: 0.30,
      rimColor: 0xb89062,
      rimStrength: 0.20,
      surfaceStyle: 4,
      hitFlashUniform: hinoxHitFlashUniform,
    }),
    hinoxLeaf: toon(0x467c44, {
      outlineColor: 0x122214,
      outlineStrength: 0.82,
      outlineWidth: 0.30,
      rimColor: 0xa6cc7c,
      rimStrength: 0.22,
      surfaceStyle: 5,
      hitFlashUniform: hinoxHitFlashUniform,
    }),
    hinoxGoldLoot: toon(0xe8b932, {
      emissive: 0x422b00,
      emissiveIntensity: 0.20,
      outlineColor: 0x241806,
      outlineStrength: 0.82,
      outlineWidth: 0.30,
      rimColor: 0xfff0b2,
      rimStrength: 0.40,
      hitFlashUniform: hinoxHitFlashUniform,
    }),
    hinoxBlueLoot: toon(0x2974c4, {
      emissive: 0x0a1e3c,
      emissiveIntensity: 0.18,
      outlineColor: 0x0d1b30,
      outlineStrength: 0.82,
      outlineWidth: 0.30,
      rimColor: 0x9cd2f8,
      rimStrength: 0.38,
      hitFlashUniform: hinoxHitFlashUniform,
    }),
    hinoxRubyLoot: new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.65, 0.16, 0.28),
      toneMapped: false,
    }),

    // Guardian Boss (ref-004/ref-011: carved dark-teal temple stone + gravity-streaked bronze verdigris)
    guardianStone: toon(0x32505a, {
      map: guardianCeramicTexture,
      emissive: 0x0a1418,
      emissiveIntensity: 0.14,
      outlineColor: 0x0c151a,
      outlineStrength: 0.86,
      outlineWidth: 0.32,
      rimColor: 0x94e0ee,
      rimStrength: 0.38,
      surfaceStyle: 2,
      hitFlashUniform: guardianHitFlashUniform,
    }),
    guardianStoneDark: toon(0x1f3038, {
      outlineColor: 0x090f13,
      outlineStrength: 0.86,
      outlineWidth: 0.32,
      rimColor: 0x74bcc8,
      rimStrength: 0.32,
      surfaceStyle: 2,
      hitFlashUniform: guardianHitFlashUniform,
    }),
    guardianBronze: toon(0x8c6438, {
      emissive: 0x201406,
      emissiveIntensity: 0.14,
      outlineColor: 0x1a1108,
      outlineStrength: 0.84,
      outlineWidth: 0.32,
      rimColor: 0xe8cc94,
      rimStrength: 0.38,
      surfaceStyle: 1,
      hitFlashUniform: guardianHitFlashUniform,
    }),
    guardianLegJoint: toon(0x283a42, {
      outlineColor: 0x0a1115,
      outlineStrength: 0.84,
      outlineWidth: 0.32,
      rimColor: 0x82c6d4,
      rimStrength: 0.34,
      surfaceStyle: 1,
      hitFlashUniform: guardianHitFlashUniform,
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

    // Glossy Beer-Lambert translucent Chuchu jelly splat drops (matched to element colors)
    chuchuBlueJelly: toon(0x2cd4e2, {
      emissive: 0x0d5c68,
      emissiveIntensity: 0.32,
      transparent: true,
      opacity: 0.86,
      outlineColor: 0x0a2c36,
      outlineStrength: 0.65,
      outlineWidth: 0.28,
      rimColor: 0x9cfcff,
      rimStrength: 0.56,
      glossStrength: 1.0,
      jellyAbsorb: [2.85, 0.72, 0.16],
      jellyCoreColor: 0x0b4c72,
    }),
    chuchuFireJelly: toon(0xff6424, {
      emissive: 0x8c2200,
      emissiveIntensity: 0.42,
      transparent: true,
      opacity: 0.88,
      outlineColor: 0x361006,
      outlineStrength: 0.65,
      outlineWidth: 0.28,
      rimColor: 0xffd275,
      rimStrength: 0.58,
      glossStrength: 1.0,
      jellyAbsorb: [0.18, 2.25, 4.90],
      jellyCoreColor: 0x9e1808,
    }),
    chuchuElecJelly: toon(0xffdd2e, {
      emissive: 0x7c6200,
      emissiveIntensity: 0.38,
      transparent: true,
      opacity: 0.88,
      outlineColor: 0x2e2408,
      outlineStrength: 0.65,
      outlineWidth: 0.28,
      rimColor: 0xfffcc2,
      rimStrength: 0.60,
      glossStrength: 1.0,
      jellyAbsorb: [0.22, 0.52, 4.30],
      jellyCoreColor: 0x9c6a04,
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

  // Pre-allocated daylight vs Blood Moon HDR ominous amber-crimson eye colors (ref-015)
  const eyeGoldDay = new THREE.Color(0.95, 0.72, 0.06);
  const eyeGoldBm = new THREE.Color(3.5, 0.42, 0.14);
  const eyeCyanDay = new THREE.Color(0.24, 0.96, 1.15);
  const eyeCyanBm = new THREE.Color(3.4, 0.36, 0.16);
  const eyeAmberDay = new THREE.Color(1.05, 0.44, 0.05);
  const eyeAmberBm = new THREE.Color(3.4, 0.46, 0.14);
  const eyeCrimsonDay = new THREE.Color(2.4, 0.24, 0.32);
  const eyeCrimsonBm = new THREE.Color(3.6, 0.34, 0.18);
  const eyeTexDay = new THREE.Color(0.93, 0.93, 0.93);
  const chuchuEyeBm = new THREE.Color(2.8, 0.44, 0.22);
  const hinoxEyeBm = new THREE.Color(2.7, 0.42, 0.24);
  const pupilDay = new THREE.Color(0x161824);
  const pupilBm = new THREE.Color(0x28050d);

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

  const setLighting = (
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    ambientColor: THREE.Color,
  ): void => {
    if (sunDir.lengthSq() > 1e-6) {
      sunDirUniform.value.copy(sunDir).normalize();
    }
    sunColorUniform.value.copy(sunColor);
    ambientColorUniform.value.copy(ambientColor);
  };

  const setTime = (elapsed: number): void => {
    timeUniform.value = elapsed;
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
    sunDirUniform,
    sunColorUniform,
    ambientColorUniform,
    timeUniform,
    hinoxHitFlashUniform,
    guardianHitFlashUniform,
    setBloodMoonIntensity,
    setLighting,
    setTime,
    mats,
    geos,
    dispose,
  };
}
