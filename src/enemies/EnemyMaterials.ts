import * as THREE from 'three';

/**
 * Shared cel-shaded materials, toon gradient ramp, procedural eye/shadow textures,
 * terrain-conforming telegraph builders, and reusable primitive geometries
 * for all BotW enemy and boss rigs.
 */
export interface SharedEnemyResources {
  toonGradient: THREE.DataTexture;
  shadowTexture: THREE.DataTexture;
  chuchuEyeTexture: THREE.DataTexture;
  hinoxEyeTexture: THREE.DataTexture;
  hitFlashMat: THREE.MeshBasicMaterial;
  shadowMat: THREE.MeshBasicMaterial;
  eliteRingMat: THREE.MeshBasicMaterial;
  bossRingMat: THREE.MeshBasicMaterial;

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
}

/**
 * Attaches a Three.js 0.170 MeshToonMaterial onBeforeCompile hook adding:
 * 1) A crisp view-grazing painterly dark ink silhouette contour (low N·V) for color + grayscale pop.
 * 2) A subtle warm sky/sun rim lift on upper-facing silhouettes just inside the contour.
 * 3) Optional stylized glossy two-band cel sheen for gelatinous Chuchus.
 *
 * Verified against Three.js 0.170 ShaderLib/meshtoon.glsl.js:
 * - `#include <common>` precedes main()
 * - `geometryNormal` & `geometryViewDir` are defined in `#include <lights_fragment_begin>`
 * - `viewMatrix` is a built-in fragment uniform in WebGLProgram.js
 * - `outgoingLight` is finalized immediately before `#include <opaque_fragment>`
 */
function applyEnemySilhouetteShader(
  mat: THREE.MeshToonMaterial,
  opts: EnemyToonOpts,
): void {
  const outlineColor = new THREE.Color(opts.outlineColor ?? 0x16121a);
  const outlineStrength = opts.outlineStrength ?? 0.82;
  const outlineWidth = opts.outlineWidth ?? 0.34;
  const rimColor = new THREE.Color(opts.rimColor ?? 0xffe6b8);
  const rimStrength = opts.rimStrength ?? 0.38;
  const glossStrength = opts.glossStrength ?? 0.0;

  mat.customProgramCacheKey = () => 'enemy-toon-silhouette-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uOutlineColor = { value: outlineColor };
    shader.uniforms.uOutlineStrength = { value: outlineStrength };
    shader.uniforms.uOutlineWidth = { value: outlineWidth };
    shader.uniforms.uRimColor = { value: rimColor };
    shader.uniforms.uRimStrength = { value: rimStrength };
    shader.uniforms.uGlossStrength = { value: glossStrength };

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
`,
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `
	{
		vec3 nView = normalize( geometryNormal );
		vec3 vView = normalize( geometryViewDir );
		float ndotv = clamp( dot( nView, vView ), 0.0, 1.0 );
		float fresnel = 1.0 - ndotv;

		// World-up direction transformed into view space for top/shoulder rim bias
		vec3 upView = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
		float upFacing = clamp( dot( nView, upView ) * 0.5 + 0.5, 0.0, 1.0 );
		float upperMask = smoothstep( 0.28, 0.86, upFacing );

		// Crisp painterly dark ink silhouette contour at grazing view angles
		float contourMask = ( 1.0 - smoothstep( uOutlineWidth * 0.38, uOutlineWidth, ndotv ) ) * uOutlineStrength;

		// Subtle bright warm sky/sun rim lift on upper-facing silhouettes just inside the dark contour
		float rimBand = smoothstep( 0.28, 0.64, fresnel ) * ( 1.0 - contourMask * 0.78 ) * upperMask;
		outgoingLight += uRimColor * rimBand * uRimStrength;

		// Optional glossy gelatinous specular cap + Fresnel sheen (Chuchu ref-016)
		if ( uGlossStrength > 0.001 ) {
			vec3 keyDirView = normalize( ( viewMatrix * vec4( 0.48, 0.80, 0.36, 0.0 ) ).xyz );
			vec3 halfVec = normalize( keyDirView + vView );
			float specCap = smoothstep( 0.74, 0.83, pow( max( dot( nView, halfVec ), 0.0 ), 12.0 ) );
			float jellyEdge = smoothstep( 0.42, 0.80, fresnel ) * ( 1.0 - contourMask * 0.85 );
			vec3 glossTint = mix( vec3( 1.0 ), uRimColor, 0.45 );
			outgoingLight += ( glossTint * specCap * 0.62 + uRimColor * jellyEdge * 0.34 ) * uGlossStrength;
		}

		// Blend crisp dark silhouette contour last so every actor reads clearly in color and grayscale
		outgoingLight = mix( outgoingLight, uOutlineColor, contourMask );
	}
	#include <opaque_fragment>
`,
    );
  };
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
    vec3 col = uFillColor;
    col = mix(col, uOuterColor, clamp(outerRing * 0.95 + innerRimLine * 0.65, 0.0, 1.0));
    col = mix(col, uChargeColor, clamp(chargeRing * 0.92 + spoke, 0.0, 1.0));
    // Hot bright highlight crest on outer border & imminent charge wave for grayscale clarity
    col += vec3(1.0, 0.88, 0.52) * (chargeRing * 0.45 + outerRing * 0.18 * outerDash) * imminentFlash;

    float alpha = fillGrad + chargedWake + outerRing * 0.86 * outerDash + innerRimLine * 0.5 + chargeRing * 0.85;
    alpha = clamp(alpha, 0.0, 0.94) * uOpacity;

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

export function createSharedEnemyResources(): SharedEnemyResources {
  const toonGradient = createToonGradientTexture();
  const shadowTexture = createContactShadowTexture();
  const chuchuEyeTexture = createChuchuEyeTexture();
  const hinoxEyeTexture = createHinoxEyeTexture();

  const toon = (color: number, opts?: EnemyToonOpts): THREE.MeshToonMaterial => {
    const mat = new THREE.MeshToonMaterial({
      color,
      gradientMap: toonGradient,
      emissive: opts?.emissive ?? 0x000000,
      emissiveIntensity: opts?.emissiveIntensity ?? 0,
      transparent: opts?.transparent ?? false,
      opacity: opts?.opacity ?? 1,
      side: opts?.side ?? THREE.FrontSide,
    });
    applyEnemySilhouetteShader(mat, opts ?? {});
    return mat;
  };

  const hitFlashMat = new THREE.MeshBasicMaterial({
    color: 0xfff8ec,
  });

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

    // Eyes & Accents
    chuchuEye: new THREE.MeshBasicMaterial({ map: chuchuEyeTexture }),
    hinoxEye: new THREE.MeshBasicMaterial({ map: hinoxEyeTexture }),
    eyeWhite: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    eyePupil: new THREE.MeshBasicMaterial({ color: 0x161824 }),
    eyeGold: new THREE.MeshBasicMaterial({ color: 0xffe438 }),
    eyeCyanGlow: new THREE.MeshBasicMaterial({ color: 0x5df2ff }),
    eyeCrimsonGlow: new THREE.MeshBasicMaterial({ color: 0xff2957 }),
    eyeAmberGlow: new THREE.MeshBasicMaterial({ color: 0xff9e1b }),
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

    // Stal-Knight — crisp high-value warm ivory bone with darker outline & joints
    boneIvory: toon(0xf5eed8, {
      emissive: 0x383226,
      emissiveIntensity: 0.24,
      outlineColor: 0x1a1512,
      outlineStrength: 0.9,
      outlineWidth: 0.38,
      rimColor: 0xfffdf2,
      rimStrength: 0.4,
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
    wizzOrb: new THREE.MeshBasicMaterial({ color: 0xff6e1a }),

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
    hinoxRubyLoot: new THREE.MeshBasicMaterial({ color: 0xff3b52 }),

    // Guardian Boss (ref-004/ref-011: dark teal Sheikah stone + warm bronze trim)
    guardianStone: toon(0x325059, {
      emissive: 0x0c191e,
      emissiveIntensity: 0.18,
      outlineColor: 0x0d171c,
      outlineStrength: 0.86,
      outlineWidth: 0.34,
      rimColor: 0x9ce8f5,
      rimStrength: 0.42,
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
  };

  const geos = {
    unitSphere: new THREE.SphereGeometry(1, 14, 10),
    lowSphere: new THREE.SphereGeometry(1, 10, 8),
    unitBox: new THREE.BoxGeometry(1, 1, 1),
    unitCylinder: new THREE.CylinderGeometry(1, 1, 1, 10),
    unitCone: new THREE.ConeGeometry(1, 1, 10),
    shadowDisc: new THREE.CircleGeometry(1, 16),
    ringThin: new THREE.RingGeometry(0.82, 1.0, 24),
    chuchuDome: createChuchuDomeGeometry(),
    eyeSphere: new THREE.SphereGeometry(0.14, 12, 10),
    pupilSphere: new THREE.SphereGeometry(0.068, 8, 6),
    octahedron: new THREE.OctahedronGeometry(1, 0),
  };

  geos.shadowDisc.rotateX(-Math.PI / 2);
  geos.ringThin.rotateX(-Math.PI / 2);

  const dispose = () => {
    toonGradient.dispose();
    shadowTexture.dispose();
    chuchuEyeTexture.dispose();
    hinoxEyeTexture.dispose();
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
    chuchuEyeTexture,
    hinoxEyeTexture,
    hitFlashMat,
    shadowMat,
    eliteRingMat,
    bossRingMat,
    mats,
    geos,
    dispose,
  };
}
