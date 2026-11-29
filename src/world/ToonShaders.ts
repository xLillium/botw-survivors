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
}

export function createBotWLightingUniforms(): BotWLightingUniforms {
  return {
    uSunDir: { value: new THREE.Vector3(0.55, 0.72, 0.42).normalize() },
    uSunColor: { value: new THREE.Color('#fff4d6') },
    uShadowColor: { value: new THREE.Color('#4a669a') },
    uRimColor: { value: new THREE.Color('#ffe8a8') },
    uFogColor: { value: new THREE.Color('#9cd7ea') },
    uFogNear: { value: 64 },
    uFogFar: { value: 235 },
    uTime: { value: 0 },
    uWindDir: { value: new THREE.Vector2(0.84, 0.54).normalize() },
    uBloodMoon: { value: 0 },
    uPlayerPos: { value: new THREE.Vector3(0, 0, 0) },
  };
}

// ============================================================================
// Procedural Painterly Canvas Textures (Zero External Assets!)
// ============================================================================

let cachedGrassTex: THREE.CanvasTexture | null = null;
let cachedStoneTex: THREE.CanvasTexture | null = null;
let cachedBarkTex: THREE.CanvasTexture | null = null;
let cachedShrineRuneTex: THREE.CanvasTexture | null = null;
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
 * Soft BotW painterly brushstroke & dappled moss texture (tiled on terrain & canopies).
 * Neutral luminance around ~0.88–1.05 so it modulates vertex colors cleanly without darkening.
 */
export function getGrassBrushTexture(): THREE.CanvasTexture {
  if (cachedGrassTex) return cachedGrassTex;
  const size = 256;
  const [canvas, ctx] = createCanvas(size);

  ctx.fillStyle = '#eae6d8';
  ctx.fillRect(0, 0, size, size);

  // Soft painterly diagonal grass dabs (wrap-safe)
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < 420; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 10 + rand() * 22;
    const wid = 3 + rand() * 6;
    const angle = -0.45 + (rand() - 0.5) * 0.55;
    const light = rand() > 0.45;
    ctx.fillStyle = light
      ? `rgba(255, 248, 224, ${0.07 + rand() * 0.11})`
      : `rgba(166, 162, 128, ${0.08 + rand() * 0.13})`;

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
 * Ancient Sheikah concentric rune texture for the central Shrine Dais.
 * Draws crisp geometric constellation rings & glowing cyan accent lines.
 */
export function getShrineRuneTexture(): THREE.CanvasTexture {
  if (cachedShrineRuneTex) return cachedShrineRuneTex;
  const size = 512;
  const [canvas, ctx] = createCanvas(size);
  const cx = size * 0.5;
  const cy = size * 0.5;

  // Dark teal Sheikah stone background (#2c5b6d family) for crisp cyan rune contrast
  ctx.fillStyle = '#25434f';
  ctx.fillRect(0, 0, size, size);

  // Radial masonry slabs
  ctx.strokeStyle = 'rgba(14, 28, 36, 0.72)';
  ctx.lineWidth = 3;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 58, cy + Math.sin(a) * 58);
    ctx.lineTo(cx + Math.cos(a) * 248, cy + Math.sin(a) * 248);
    ctx.stroke();
  }

  // Concentric carved rings
  const ringRadii = [64, 118, 174, 218, 244];
  for (const r of ringRadii) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(12, 24, 32, 0.78)';
    ctx.lineWidth = 6;
    ctx.stroke();
  }

  // Luminous Sheikah cyan rune channels
  ctx.shadowColor = '#38e8ff';
  ctx.shadowBlur = 12;
  ctx.strokeStyle = '#6cf4ff';
  ctx.lineWidth = 3.5;

  for (const r of [88, 146, 200]) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Geometric Sheikah ticks & diamond nodes
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const x1 = cx + Math.cos(a) * 88;
    const y1 = cy + Math.sin(a) * 88;
    const x2 = cx + Math.cos(a) * 146;
    const y2 = cy + Math.sin(a) * 146;

    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    // Diamond emblem on outer ring
    const nx = cx + Math.cos(a + Math.PI / 12) * 200;
    const ny = cy + Math.sin(a + Math.PI / 12) * 200;
    ctx.save();
    ctx.translate(nx, ny);
    ctx.rotate(a + Math.PI / 12);
    ctx.fillStyle = '#9efcff';
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(6, 0);
    ctx.lineTo(0, 8);
    ctx.lineTo(-6, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Central stylized Sheikah Eye motif
  ctx.beginPath();
  ctx.ellipse(cx, cy, 38, 22, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 12, 0, Math.PI * 2);
  ctx.fillStyle = '#8ef8ff';
  ctx.fill();

  cachedShrineRuneTex = new THREE.CanvasTexture(canvas);
  cachedShrineRuneTex.colorSpace = THREE.SRGBColorSpace;
  cachedShrineRuneTex.needsUpdate = true;
  return cachedShrineRuneTex;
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
}

const TOON_VERT = /* glsl */ `
  uniform float uTime;
  uniform vec2 uWindDir;
  uniform float uWindSway;
  uniform float uUvScale;

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec2 vUv;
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

    if (uWindSway > 0.001) {
      float phase = dot(worldPosition.xz, uWindDir) * 0.22 - uTime * 2.1;
      float sway = sin(phase) * 0.65 + sin(phase * 2.3 + worldPosition.x * 0.4) * 0.35;
      float heightFactor = clamp(pos.y * 0.25 + 0.5, 0.0, 1.4);
      worldPosition.x += uWindDir.x * sway * uWindSway * heightFactor;
      worldPosition.z += uWindDir.y * sway * uWindSway * heightFactor;
      worldPosition.y += cos(phase * 1.4) * uWindSway * 0.22 * heightFactor;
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

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec2 vUv;
  #ifdef USE_VCOLOR
    varying vec3 vVColor;
  #endif

  void main() {
    #ifdef USE_PLAYER_CUTAWAY
      vec3 heroFocus = uPlayerPos + vec3(0.0, 1.15, 0.0);
      vec3 camToHero = heroFocus - cameraPosition;
      float heroDist = length(camToHero);
      if (heroDist > 5.5) {
        vec3 rayDir = camToHero / heroDist;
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

    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(cameraPosition - vWorldPos);

    vec3 albedo = uBaseColor;
    #ifdef USE_VCOLOR
      albedo *= vVColor;
    #endif
    #ifdef USE_MAP_TEX
      vec3 texCol = texture2D(uMap, vUv).rgb;
      albedo *= mix(vec3(1.0), texCol * 1.12, 0.72);
    #endif

    // Crisp BotW 3-band stepped cel lighting with cool atmospheric shadows
    float NdotL = dot(N, L);
    float mainBand = smoothstep(0.02, 0.11, NdotL);
    float bounceBand = smoothstep(-0.55, -0.18, NdotL) * 0.22;

    // Warm sunlit diffuse vs cool blue-violet shadow (never muddy black!)
    vec3 shadowCol = albedo * mix(vec3(0.56, 0.62, 0.76), uShadowColor * 1.25, uShadowTintStrength);
    vec3 litCol = albedo * mix(vec3(1.0), uSunColor, 0.52) * 1.08;

    vec3 col = mix(shadowCol, litCol, clamp(mainBand + bounceBand * (1.0 - mainBand), 0.0, 1.0));

    // Gentle upward sky-hemisphere lift for painterly vibrancy
    float skyUp = N.y * 0.5 + 0.5;
    col += albedo * vec3(0.06, 0.10, 0.12) * skyUp * (1.0 - uBloodMoon * 0.7);

    // Sun-aligned Fresnel rim light (signature BotW edge pop!)
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), uRimPower);
    float sunAlign = smoothstep(-0.2, 0.65, NdotL) * 0.75 + 0.25;
    col += uRimColor * fresnel * sunAlign * uRimStrength;

    // Emissive (Sheikah cyan runes, lanterns)
    if (uEmissiveIntensity > 0.001) {
      float pulse = uPulseSpeed > 0.001 ? (0.76 + 0.24 * sin(uTime * uPulseSpeed + vWorldPos.x * 0.4 + vWorldPos.z * 0.4)) : 1.0;
      col += uEmissive * uEmissiveIntensity * pulse;
    }

    // Aerial perspective distance haze blending into sky horizon
    float dist = length(cameraPosition - vWorldPos);
    float fogFactor = smoothstep(uFogNear, uFogFar, dist);
    col = mix(col, uFogColor, fogFactor * 0.92);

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
  if (options.playerCutaway) defines.USE_PLAYER_CUTAWAY = '1';

  const mat = new THREE.ShaderMaterial({
    defines,
    vertexShader: TOON_VERT,
    fragmentShader: TOON_FRAG,
    side: options.side ?? THREE.FrontSide,
    vertexColors: Boolean(options.useVertexColors),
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
      uCutawayRadius: { value: options.cutawayRadius ?? 3.1 },
      uShadowTintStrength: { value: options.shadowTintStrength ?? 0.72 },
      uRimStrength: { value: options.rimStrength ?? 0.34 },
      uRimPower: { value: options.rimPower ?? 3.1 },
      uWindSway: { value: options.windSway ?? 0 },
      uUvScale: { value: options.uvScale ?? 1.0 },
      uEmissive: { value: new THREE.Color(options.emissive ?? '#000000') },
      uEmissiveIntensity: { value: options.emissiveIntensity ?? 0 },
      uPulseSpeed: { value: options.pulseSpeed ?? 0 },
      uMap: { value: options.map ?? null },
    },
  });

  return mat;
}

// ============================================================================
// Specialized BotW Rolling Terrain ShaderMaterial
// ============================================================================

const TERRAIN_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec3 vVColor;
  varying vec2 vWorldUv;

  void main() {
    vVColor = color;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vWorldUv = wp.xz * 0.095;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const TERRAIN_FRAG = /* glsl */ `
  uniform sampler2D uGrassTex;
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

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(cameraPosition - vWorldPos);

    // Painterly multi-scale brush texture so hills never look flat plastic
    vec3 brushNear = texture2D(uGrassTex, vWorldUv * 1.4).rgb;
    vec3 brushFar = texture2D(uGrassTex, vWorldUv * 0.34 + vec2(0.37, 0.19)).rgb;
    vec3 stoneDet = texture2D(uStoneTex, vWorldPos.xz * 0.18).rgb;

    float slope = 1.0 - clamp(N.y, 0.0, 1.0);
    float cliffMask = smoothstep(0.18, 0.42, slope);

    vec3 baseCol = vVColor * mix(vec3(1.0), brushNear * brushFar * 1.14, 0.52);

    // Steep valley perimeter slopes expose warm Hyrule limestone cliff faces
    vec3 cliffColor = vec3(0.46, 0.42, 0.35) * stoneDet * 1.1;
    baseCol = mix(baseCol, cliffColor, cliffMask * 0.78);

    // Subtle traveling cloud & Hyrule wind dappled sunlight across the rolling meadow
    float windWave = sin(dot(vWorldPos.xz, uWindDir) * 0.16 - uTime * 1.35);
    float cloudShadow = sin(vWorldPos.x * 0.032 + uTime * 0.18) * cos(vWorldPos.z * 0.028 - uTime * 0.12);
    float dapple = smoothstep(-0.2, 0.65, cloudShadow) * 0.065 + windWave * 0.018;

    // Restrained BotW cel terrain shading so actors stay higher-contrast than the floor
    float NdotL = dot(N, L);
    float litStep = smoothstep(-0.04, 0.24, NdotL);
    vec3 shadowTone = baseCol * mix(vec3(0.54, 0.62, 0.74), uShadowColor * 1.15, 0.62);
    vec3 litTone = baseCol * mix(vec3(1.0), uSunColor, 0.40) * (0.98 + dapple);

    vec3 col = mix(shadowTone, litTone, litStep);

    // Subtle warm hill-crest Fresnel highlight
    float rim = pow(1.0 - max(dot(N, V), 0.0), 3.6) * smoothstep(0.15, 0.8, NdotL);
    col += uRimColor * rim * 0.07;

    // Blood moon ground desaturation & eerie crimson-plum tint
    if (uBloodMoon > 0.001) {
      float lum = dot(col, vec3(0.299, 0.587, 0.114));
      vec3 bmTone = mix(vec3(lum) * vec3(0.62, 0.24, 0.34), col * vec3(0.76, 0.40, 0.48), 0.50);
      col = mix(col, bmTone, uBloodMoon * 0.78);
    }

    // Smooth atmospheric perspective haze into horizon
    float dist = length(cameraPosition - vWorldPos);
    float fogFactor = smoothstep(uFogNear, uFogFar, dist);
    col = mix(col, uFogColor, fogFactor * 0.94);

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
    },
  });
}
