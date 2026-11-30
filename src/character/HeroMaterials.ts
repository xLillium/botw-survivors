import * as THREE from 'three';

export interface HeroCelOptions {
  color: number | string;
  shadowColor?: number | string;
  rimColor?: number | string;
  rimPower?: number;
  rimIntensity?: number;
  specIntensity?: number;
  specShininess?: number;
  emissiveColor?: number | string;
  emissiveIntensity?: number;
  doubleSided?: boolean;
  hairSheen?: boolean;
  bladeGleam?: boolean;
}

/**
 * Shared lighting & feedback uniforms across all Kael cel-shaded materials.
 * Allows instant hit-flash, level-up golden aura, Blood Moon rim/shadow mood, and biome sun tinting.
 */
export interface HeroSharedUniforms {
  uSunDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uAmbientColor: { value: THREE.Color };
  uHitFlash: { value: number };
  uGlowAmount: { value: number };
  uBloodMoon: { value: number };
  uTime: { value: number };
}

export function createHeroSharedUniforms(): HeroSharedUniforms {
  return {
    uSunDir: { value: new THREE.Vector3(0.55, 0.78, 0.48).normalize() },
    uSunColor: { value: new THREE.Color(0xfff6e0) },
    uAmbientColor: { value: new THREE.Color(0x6b92c4) },
    uHitFlash: { value: 0 },
    uGlowAmount: { value: 0 },
    uBloodMoon: { value: 0 },
    uTime: { value: 0 },
  };
}

const CEL_VERT = /* glsl */ `
  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vWorldPos;
  varying vec2 vUv;

  void main() {
    vUv = uv;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    vec4 mvPos = viewMatrix * worldPos;
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const CEL_FRAG = /* glsl */ `
  uniform vec3 uBaseColor;
  uniform vec3 uShadowColor;
  uniform vec3 uRimColor;
  uniform float uRimPower;
  uniform float uRimIntensity;
  uniform float uSpecIntensity;
  uniform float uSpecShininess;
  uniform vec3 uEmissiveColor;
  uniform float uEmissiveIntensity;
  uniform float uHairSheen;
  uniform float uBladeGleam;
  uniform float uScarfPattern;
  uniform vec3 uScarfStripeColor;

  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uAmbientColor;
  uniform float uHitFlash;
  uniform float uGlowAmount;
  uniform float uBloodMoon;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vWorldPos;
  varying vec2 vUv;

  void main() {
    float nLen = length(vNormalWorld);
    vec3 N = nLen > 1e-4 ? vNormalWorld / nLen : vec3(0.0, 1.0, 0.0);
    if (!gl_FrontFacing) {
      N = -N;
    }
    float lLen = length(uSunDir);
    vec3 L = lLen > 1e-4 ? uSunDir / lLen : vec3(0.4, 0.8, 0.4);
    vec3 viewRaw = cameraPosition - vWorldPos;
    float camDist = max(length(viewRaw), 0.001);
    vec3 V = viewRaw / camDist;

    float bm = clamp(uBloodMoon, 0.0, 1.0);

    vec3 baseCol = uBaseColor;
    vec3 shCol = uShadowColor;

    // Optional golden embroidered stripes near the flowing scarf tail (vUv.x: 0=neck -> 1=tip)
    if (uScarfPattern > 0.5) {
      float stripe1 = smoothstep(0.75, 0.77, vUv.x) * (1.0 - smoothstep(0.81, 0.83, vUv.x));
      float stripe2 = smoothstep(0.89, 0.91, vUv.x) * (1.0 - smoothstep(0.96, 0.98, vUv.x));
      float border = smoothstep(0.41, 0.45, abs(vUv.y - 0.5));
      float goldMask = clamp(stripe1 + stripe2 + border * 0.55, 0.0, 1.0);
      baseCol = mix(baseCol, uScarfStripeColor, goldMask);
      shCol = mix(shCol, uScarfStripeColor * 0.52, goldMask);
    }

    float ndotl = dot(N, L);

    // 3-band BotW cel ramp with smooth anti-aliased transitions
    float litBand = smoothstep(0.10, 0.22, ndotl);
    float midBand = smoothstep(-0.30, -0.14, ndotl);

    // Cool sky-tinted shadow in daylight -> cool moonlit plum-indigo shadow in Blood Moon (never pure black)
    vec3 dayShadowCol = mix(baseCol * 0.58, shCol, 0.60);
    vec3 bmShadowCol = mix(baseCol * vec3(0.36, 0.30, 0.54) + vec3(0.032, 0.016, 0.048), shCol * vec3(0.72, 0.56, 0.88), 0.45);
    vec3 shadowCol = mix(dayShadowCol, bmShadowCol, bm * 0.78);

    vec3 midCol = baseCol * mix(vec3(0.94, 0.96, 1.0), vec3(0.92, 0.94, 1.02), bm);
    vec3 sunTint = mix(uSunColor * 1.06, vec3(0.92, 0.96, 1.04), bm * 0.65);
    vec3 warmLitCol = baseCol * mix(vec3(1.0), sunTint, 0.45);

    vec3 color = mix(shadowCol, midCol, midBand);
    color = mix(color, warmLitCol, litBand);

    // Upward sky bounce fill so undersides look painterly & sunlit, never muddy
    float hemi = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 activeAmbient = mix(uAmbientColor, vec3(0.28, 0.42, 0.68), bm * 0.75);
    color += activeAmbient * baseCol * (0.12 * hemi);

    // Crisp cel specular (metallic / leather / hair halo sheen)
    vec3 halfRaw = L + V;
    float hLen = length(halfRaw);
    vec3 H = hLen > 1e-4 ? halfRaw / hLen : V;
    float ndoth = max(dot(N, H), 0.0001);
    float bladeSpec = 0.0;
    if (uSpecIntensity > 0.001) {
      float spec = smoothstep(0.84, 0.92, pow(ndoth, uSpecShininess));
      color += sunTint * spec * uSpecIntensity * 0.72;
      bladeSpec = spec * uBladeGleam;
    }
    if (uHairSheen > 0.5) {
      // Stylized BotW sunlit anime hair halo band (warm gold in daylight, pale moonlit gold in Blood Moon)
      float band = smoothstep(0.58, 0.80, pow(ndoth, 10.0)) * smoothstep(-0.05, 0.45, N.y);
      vec3 hairSheenCol = mix(vec3(1.0, 0.94, 0.68), vec3(0.90, 0.96, 1.0), bm * 0.45);
      color += hairSheenCol * band * 0.28;
    }

    // Crisp BotW sunlit gold rim in daylight (ref-010) & cool-cyan moonlit separation + subtle crimson bounce in Blood Moon
    float gameplayBoost = smoothstep(6.5, 13.5, camDist);
    float ndotv = clamp(dot(N, V), 0.0, 1.0);
    float fresnel = 1.0 - ndotv;
    float rimEdgeLow = mix(0.52, 0.36, gameplayBoost);
    float rimEdgeHigh = mix(0.76, 0.68, gameplayBoost);
    float rimMask = smoothstep(rimEdgeLow, rimEdgeHigh, pow(max(fresnel, 0.0001), max(1.35, uRimPower - gameplayBoost * 0.45)));
    float sunRimBias = clamp(dot(N, L) * 0.55 + 0.65, 0.35, 1.0);
    float upperMask = smoothstep(-0.1, 0.75, N.y);
    float topSilhouette = smoothstep(0.15, 0.85, N.y) * gameplayBoost;

    // Daylight warm sunlit gold rim
    vec3 dayRimCol = mix(uRimColor, vec3(1.0, 0.90, 0.62), 0.32);
    color += dayRimCol * rimMask * (uRimIntensity * (1.0 + gameplayBoost * 0.38)) * sunRimBias * (1.0 - bm * 0.82);
    color += mix(dayRimCol, vec3(1.0, 0.96, 0.84), 0.45) * topSilhouette * 0.12 * (1.0 - bm * 0.75);

    // Blood Moon: crisp cool-cyan moonlit upper separation + subtle crimson ground/rim bounce so Link stays #1 readable actor
    if (bm > 0.001) {
      float moonRim = smoothstep(0.28, 0.74, fresnel) * (0.45 + 0.55 * upperMask);
      float crimsonBounce = smoothstep(0.34, 0.82, fresnel) * (1.0 - upperMask);
      color += vec3(0.32, 0.86, 1.00) * moonRim * (0.58 + gameplayBoost * 0.26) * bm;
      color += vec3(0.92, 0.14, 0.20) * crimsonBounce * 0.42 * bm;
      color += vec3(0.45, 0.88, 1.00) * topSilhouette * 0.15 * bm;
    }

    // Subtle dark silhouette edge anchor on grazing rims (especially double-sided cloth) at gameplay distance
    float edgeInk = (1.0 - smoothstep(0.08, 0.24, ndotv)) * gameplayBoost * 0.42;
    color = mix(color, mix(vec3(0.08, 0.06, 0.07), vec3(0.05, 0.02, 0.04), bm), edgeInk);

    // Hurt warm white-coral flash (kept below bloom threshold)
    if (uHitFlash > 0.001) {
      color = mix(color, vec3(0.88, 0.74, 0.64), clamp(uHitFlash * 0.82, 0.0, 0.86));
    }

    // Level-up golden aura: subtle rim-only edge (zero flat body wash) kept below bloom threshold
    if (uGlowAmount > 0.001) {
      float auraRim = pow(max(fresnel, 0.0001), 2.8);
      color += vec3(1.0, 0.84, 0.34) * (auraRim * 0.42) * uGlowAmount;
    }

    // Soft shoulder compression so normal shaded tunic/skin/hair/cloth stay strictly <= 0.90 linear and NEVER bloom
    float maxCh = max(color.r, max(color.g, color.b));
    if (maxCh > 0.76) {
      float excess = maxCh - 0.76;
      float compressed = 0.76 + (excess / (1.0 + excess * 7.0)) * 0.14;
      color *= compressed / maxCh;
    }

    // Intentional HDR emissives & sword gleam added AFTER non-emissive cap so only blade/Sheikah accents bloom (> 1.25)
    color += uEmissiveColor * uEmissiveIntensity;
    if (bladeSpec > 0.001) {
      vec3 gleamCol = mix(vec3(1.15, 1.28, 1.45), vec3(0.65, 1.38, 1.65), bm);
      color += gleamCol * bladeSpec * 0.88;
    }

    gl_FragColor = vec4(clamp(color, vec3(0.0), vec3(4.0)), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createCelMaterial(
  shared: HeroSharedUniforms,
  opts: HeroCelOptions
): THREE.ShaderMaterial {
  const baseColor = new THREE.Color(opts.color);
  const shadowColor = opts.shadowColor
    ? new THREE.Color(opts.shadowColor)
    : baseColor.clone().multiply(new THREE.Color(0.58, 0.62, 0.78));
  const rimColor = new THREE.Color(opts.rimColor ?? 0xfff5d6);
  const emissiveColor = new THREE.Color(opts.emissiveColor ?? 0x000000);

  return new THREE.ShaderMaterial({
    uniforms: {
      uBaseColor: { value: baseColor },
      uShadowColor: { value: shadowColor },
      uRimColor: { value: rimColor },
      uRimPower: { value: opts.rimPower ?? 2.3 },
      uRimIntensity: { value: opts.rimIntensity ?? 0.52 },
      uSpecIntensity: { value: opts.specIntensity ?? 0.0 },
      uSpecShininess: { value: opts.specShininess ?? 24.0 },
      uEmissiveColor: { value: emissiveColor },
      uEmissiveIntensity: { value: opts.emissiveIntensity ?? 0.0 },
      uHairSheen: { value: opts.hairSheen ? 1.0 : 0.0 },
      uBladeGleam: { value: opts.bladeGleam ? 1.0 : 0.0 },
      uScarfPattern: { value: 0.0 },
      uScarfStripeColor: { value: new THREE.Color(0xf6cf62) },
      uSunDir: shared.uSunDir,
      uSunColor: shared.uSunColor,
      uAmbientColor: shared.uAmbientColor,
      uHitFlash: shared.uHitFlash,
      uGlowAmount: shared.uGlowAmount,
      uBloodMoon: shared.uBloodMoon,
    },
    vertexShader: CEL_VERT,
    fragmentShader: CEL_FRAG,
    side: opts.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });
}

const OUTLINE_VERT = /* glsl */ `
  uniform float uOutlineWidth;
  varying float vGameplayDist;

  void main() {
    vec4 mvOrigin = modelViewMatrix * vec4(position, 1.0);
    float dist = max(-mvOrigin.z, 1.0);
    // Keep delicate ink lines in title/showcase close-up, expand smoothly at top-down gameplay distance
    vGameplayDist = smoothstep(6.5, 13.5, dist);
    float distScale = mix(1.0, clamp(dist * 0.165, 1.0, 2.85), vGameplayDist);
    vec3 displaced = position + normalize(normal) * (uOutlineWidth * distScale);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
  }
`;

const OUTLINE_FRAG = /* glsl */ `
  uniform vec3 uOutlineColor;
  varying float vGameplayDist;

  void main() {
    // Deepen outline to crisp charcoal ink at gameplay distance for clear grayscale silhouette pop
    vec3 inkColor = mix(uOutlineColor, uOutlineColor * 0.48, vGameplayDist);
    gl_FragColor = vec4(inkColor, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createOutlineMaterial(
  width: number = 0.0045,
  color: number = 0x3b2a24
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uOutlineWidth: { value: width },
      uOutlineColor: { value: new THREE.Color(color) },
    },
    vertexShader: OUTLINE_VERT,
    fragmentShader: OUTLINE_FRAG,
    side: THREE.BackSide,
    depthWrite: true,
  });
}

/**
 * Adds a clean, subtle inverted-hull ink contour child mesh for crisp BotW silhouette readability.
 */
export function attachOutline(
  mesh: THREE.Mesh,
  width: number = 0.0042,
  color: number = 0x3b2a24
): THREE.Mesh {
  const outlineMat = createOutlineMaterial(width, color);
  const outlineMesh = new THREE.Mesh(mesh.geometry, outlineMat);
  outlineMesh.name = `${mesh.name}_outline`;
  outlineMesh.renderOrder = -1;
  outlineMesh.castShadow = false;
  outlineMesh.receiveShadow = false;
  mesh.add(outlineMesh);
  return outlineMesh;
}

export interface HeroPaletteMaterials {
  shared: HeroSharedUniforms;
  skin: THREE.ShaderMaterial;
  skinEarInner: THREE.ShaderMaterial;
  cheekBlush: THREE.MeshBasicMaterial;
  hair: THREE.ShaderMaterial;
  hairTie: THREE.ShaderMaterial;
  tunic: THREE.ShaderMaterial;
  tunicTrim: THREE.ShaderMaterial;
  undershirt: THREE.ShaderMaterial;
  trousers: THREE.ShaderMaterial;
  leatherDark: THREE.ShaderMaterial;
  leatherWarm: THREE.ShaderMaterial;
  pauldronBronze: THREE.ShaderMaterial;
  goldMetal: THREE.ShaderMaterial;
  scarfMain: THREE.ShaderMaterial;
  scarfRibbon: THREE.ShaderMaterial;
  scarfAccent: THREE.ShaderMaterial;
  steelBlade: THREE.ShaderMaterial;
  sheikahBody: THREE.ShaderMaterial;
  sheikahGlow: THREE.MeshBasicMaterial;
  shieldBlue: THREE.ShaderMaterial;
  shieldCrest: THREE.ShaderMaterial;
  sclera: THREE.MeshBasicMaterial;
  irisOuter: THREE.MeshBasicMaterial;
  irisInner: THREE.MeshBasicMaterial;
  irisHighlight: THREE.MeshBasicMaterial;
  pupil: THREE.MeshBasicMaterial;
  catchlight: THREE.MeshBasicMaterial;
  eyelash: THREE.MeshBasicMaterial;
  brow: THREE.ShaderMaterial;
  mouthLine: THREE.MeshBasicMaterial;
  mouthInner: THREE.MeshBasicMaterial;
  ancientBowGlow: THREE.MeshBasicMaterial;
  ancientBowCore: THREE.MeshBasicMaterial;
}

export function createHeroPalette(): HeroPaletteMaterials {
  const shared = createHeroSharedUniforms();

  const scarfRibbon = createCelMaterial(shared, {
    color: 0xd94632,
    shadowColor: 0x80252a,
    rimColor: 0xffb085,
    rimPower: 2.0,
    rimIntensity: 0.58,
    doubleSided: true,
  });
  scarfRibbon.uniforms.uScarfPattern.value = 1.0;

  return {
    shared,
    skin: createCelMaterial(shared, {
      color: 0xffdbc0,
      shadowColor: 0xdba088,
      rimColor: 0xfff7e6,
      rimPower: 2.6,
      rimIntensity: 0.36,
    }),
    skinEarInner: createCelMaterial(shared, {
      color: 0xf2b594,
      shadowColor: 0xc9836d,
      rimIntensity: 0.2,
    }),
    cheekBlush: new THREE.MeshBasicMaterial({
      color: 0xf58a7a,
      transparent: true,
      opacity: 0.15,
      depthWrite: false,
    }),
    hair: createCelMaterial(shared, {
      color: 0xf4d26a,
      shadowColor: 0xa8782d,
      rimColor: 0xfffce0,
      rimPower: 1.9,
      rimIntensity: 0.68,
      hairSheen: true,
    }),
    hairTie: createCelMaterial(shared, {
      color: 0x2b75bf,
      shadowColor: 0x1a4475,
      rimIntensity: 0.35,
    }),
    tunic: createCelMaterial(shared, {
      color: 0x1b96d6,
      shadowColor: 0x114c82,
      rimColor: 0xdcf7ff,
      rimPower: 1.9,
      rimIntensity: 0.74,
      doubleSided: true,
    }),
    tunicTrim: createCelMaterial(shared, {
      color: 0xfae08e,
      shadowColor: 0xb58632,
      rimColor: 0xfffbe0,
      specIntensity: 0.40,
      specShininess: 22,
      rimIntensity: 0.54,
      doubleSided: true,
    }),
    undershirt: createCelMaterial(shared, {
      color: 0xf7f1e1,
      shadowColor: 0xb2bccf,
      rimColor: 0xffffff,
      rimIntensity: 0.38,
    }),
    trousers: createCelMaterial(shared, {
      color: 0xe6d8bc,
      shadowColor: 0x9e917e,
      rimColor: 0xfff8e8,
      rimIntensity: 0.32,
    }),
    leatherDark: createCelMaterial(shared, {
      color: 0x66422e,
      shadowColor: 0x38221e,
      rimColor: 0xdeb08a,
      specIntensity: 0.2,
      specShininess: 16,
      rimIntensity: 0.42,
    }),
    leatherWarm: createCelMaterial(shared, {
      color: 0x965e3a,
      shadowColor: 0x573324,
      rimColor: 0xf5caa0,
      specIntensity: 0.22,
      specShininess: 16,
      rimIntensity: 0.42,
    }),
    pauldronBronze: createCelMaterial(shared, {
      color: 0xc9964e,
      shadowColor: 0x754e27,
      rimColor: 0xffe9ad,
      specIntensity: 0.52,
      specShininess: 26,
      rimIntensity: 0.55,
    }),
    goldMetal: createCelMaterial(shared, {
      color: 0xf5c851,
      shadowColor: 0xa37422,
      rimColor: 0xfff9c9,
      specIntensity: 0.62,
      specShininess: 32,
      rimIntensity: 0.62,
    }),
    scarfMain: createCelMaterial(shared, {
      color: 0xd94632,
      shadowColor: 0x80252a,
      rimColor: 0xffb085,
      rimPower: 2.0,
      rimIntensity: 0.58,
      doubleSided: true,
    }),
    scarfRibbon,
    scarfAccent: createCelMaterial(shared, {
      color: 0xf6cf62,
      shadowColor: 0xad7c26,
      rimColor: 0xfff5c4,
      rimIntensity: 0.5,
      doubleSided: true,
    }),
    steelBlade: createCelMaterial(shared, {
      color: 0xdcebf7,
      shadowColor: 0x6b89b0,
      rimColor: 0xffffff,
      specIntensity: 0.82,
      specShininess: 36,
      rimIntensity: 0.72,
      bladeGleam: true,
    }),
    sheikahBody: createCelMaterial(shared, {
      color: 0x424c59,
      shadowColor: 0x222933,
      rimColor: 0x6beeff,
      specIntensity: 0.35,
      specShininess: 22,
      rimIntensity: 0.52,
    }),
    sheikahGlow: new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.32, 1.55, 2.02),
      toneMapped: false,
    }),
    shieldBlue: createCelMaterial(shared, {
      color: 0x2665b5,
      shadowColor: 0x173669,
      rimColor: 0x99d6ff,
      specIntensity: 0.42,
      specShininess: 24,
      rimIntensity: 0.52,
    }),
    shieldCrest: createCelMaterial(shared, {
      color: 0xe34b3b,
      shadowColor: 0x872323,
      rimColor: 0xffb899,
      rimIntensity: 0.4,
    }),
    sclera: new THREE.MeshBasicMaterial({ color: 0xe6e2d8 }),
    irisOuter: new THREE.MeshBasicMaterial({ color: 0x145d9e }),
    irisInner: new THREE.MeshBasicMaterial({ color: 0x22b3cc }),
    irisHighlight: new THREE.MeshBasicMaterial({ color: 0x8af7eb }),
    pupil: new THREE.MeshBasicMaterial({ color: 0x131d30 }),
    catchlight: new THREE.MeshBasicMaterial({ color: 0xf4f2eb }),
    eyelash: new THREE.MeshBasicMaterial({ color: 0x3b261c }),
    brow: createCelMaterial(shared, {
      color: 0xa6742e,
      shadowColor: 0x6b471b,
      rimIntensity: 0.25,
    }),
    mouthLine: new THREE.MeshBasicMaterial({ color: 0x8c4e3e }),
    mouthInner: new THREE.MeshBasicMaterial({ color: 0x8a3034 }),
    ancientBowGlow: new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.36, 1.58, 2.05),
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
    ancientBowCore: new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.48, 1.88, 2.05),
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  };
}
