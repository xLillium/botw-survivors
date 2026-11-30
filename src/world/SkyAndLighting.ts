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

const BIOME_PRESETS: Record<BiomePhase, BiomePreset> = {
  morning: {
    // Grounded in ref-001 (Great Plateau vista) & ref-002 (meadow): soft cerulean-teal sky,
    // warm cream-gold sun, cool slate-blue shadows, gentle blue-grey aerial perspective haze
    zenith: new THREE.Color('#5496be'),
    midSky: new THREE.Color('#8ec0d0'),
    horizon: new THREE.Color('#f0e4c2'),
    cloudLit: new THREE.Color('#faf4e4'),
    cloudShadow: new THREE.Color('#86acc0'),
    sunDir: new THREE.Vector3(0.58, 0.56, 0.50).normalize(),
    sunColor: new THREE.Color('#fff0c8'),
    shadowColor: new THREE.Color('#52709b'),
    rimColor: new THREE.Color('#ffe6a8'),
    fogColor: new THREE.Color('#82b0bd'),
    fogNear: 60,
    fogFar: 215,
    sunIntensity: 2.28,
    hemiSky: new THREE.Color('#96c8dc'),
    hemiGround: new THREE.Color('#6c7a42'),
    hemiIntensity: 1.12,
    fillColor: new THREE.Color('#84a9d4'),
    fillIntensity: 0.50,
    mountainNear: new THREE.Color('#4d7892'),
    mountainFar: new THREE.Color('#7aa6b8'),
    bloodMoonBase: 0,
  },
  noon: {
    // Grounded in ref-003 (Dueling Peaks Stable): crisp bright high sun, azure-cyan sky,
    // warm ochre ground bounce, lifted cool slate shadows
    zenith: new THREE.Color('#4b95c6'),
    midSky: new THREE.Color('#88c3d8'),
    horizon: new THREE.Color('#efe6c4'),
    cloudLit: new THREE.Color('#fbfaf2'),
    cloudShadow: new THREE.Color('#84acc4'),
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
    mountainNear: new THREE.Color('#547b96'),
    mountainFar: new THREE.Color('#89b0c2'),
    bloodMoonBase: 0,
  },
  dusk: {
    // Akkala amber-apricot low sun, violet-indigo cool shadow fill, peach-lavender haze
    zenith: new THREE.Color('#3a3d6b'),
    midSky: new THREE.Color('#b06578'),
    horizon: new THREE.Color('#f5a65c'),
    cloudLit: new THREE.Color('#ffd09a'),
    cloudShadow: new THREE.Color('#6f4978'),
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
    mountainNear: new THREE.Color('#624870'),
    mountainFar: new THREE.Color('#a8747c'),
    bloodMoonBase: 0,
  },
  bloodmoon: {
    // Grounded in ref-013/14/15: deep cool wine-plum shadows (#260b1e), cool plum-crimson fog
    // (#64152c pulled close at 20..90 for top-down perimeter mist), saturated scarlet rim (#e60a22)
    zenith: new THREE.Color('#24091b'),
    midSky: new THREE.Color('#5e1d34'),
    horizon: new THREE.Color('#9e1e2c'),
    cloudLit: new THREE.Color('#e62426'),
    cloudShadow: new THREE.Color('#340d20'),
    sunDir: new THREE.Vector3(-0.34, 0.44, -0.83).normalize(),
    sunColor: new THREE.Color('#ff4f62'),
    shadowColor: new THREE.Color('#260b1e'),
    rimColor: new THREE.Color('#e60a22'),
    fogColor: new THREE.Color('#64152c'),
    fogNear: 20,
    fogFar: 90,
    sunIntensity: 1.85,
    hemiSky: new THREE.Color('#941e3c'),
    hemiGround: new THREE.Color('#260b1e'),
    hemiIntensity: 0.90,
    fillColor: new THREE.Color('#8e1b44'),
    fillIntensity: 0.62,
    mountainNear: new THREE.Color('#360d22'),
    mountainFar: new THREE.Color('#62162d'),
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

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += a * noise2(p);
      p = rot * p * 2.05 + vec2(1.7, 9.2);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldDir + vec3(0.0, 0.00001, 0.0));
    float h = clamp(dir.y, -0.25, 1.0);

    // Lush BotW 3-stop sky gradient (kept cleanly sub-bloom <= 0.92 luminance)
    vec3 skyCol = mix(uHorizon, uMidSky, smoothstep(-0.02, 0.28, h));
    skyCol = mix(skyCol, uZenith, smoothstep(0.22, 0.82, h));

    vec3 sunD = normalize(uSunDir + vec3(0.0, 0.00001, 0.0));
    float sunDot = max(dot(dir, sunD), 0.0);
    float sunDay = 1.0 - smoothstep(0.18, 0.82, uBloodMoon);

    // Soft sunlit golden horizon haze on the sun side (ref-001 vista warmth)
    float horizGlow = exp(-abs(h) * 8.0) * 0.14;
    float sunHorizVeil = exp(-abs(h) * 6.0) * pow(sunDot, 2.2) * 0.24 * sunDay;
    skyCol += uHorizon * horizGlow + uSunColor * sunHorizVeil;

    // Painterly Ghibli / BotW stylized multi-layered drifting cumulus clouds
    if (h > 0.01) {
      vec2 cloudUv = dir.xz / (h + 0.24) * 1.15;
      cloudUv += vec2(uTime * 0.014, uTime * 0.008);
      float n1 = fbm(cloudUv * 1.20);
      float n2 = fbm(cloudUv * 2.55 - vec2(uTime * 0.01, -uTime * 0.006));
      float billow = fbm(cloudUv * 4.4 + vec2(0.4, -0.3));
      float shape = n1 * 0.66 + n2 * 0.28 + billow * 0.14;

      // Crisp painterly stepped cloud edges (more ragged scarlet wisps during Blood Moon)
      float edgeLo = mix(0.54, 0.49, uBloodMoon);
      float edgeHi = mix(0.62, 0.64, uBloodMoon);
      float cloudAlpha = smoothstep(edgeLo, edgeHi, shape) * smoothstep(0.02, 0.15, h) * (1.0 - smoothstep(0.65, 0.96, h));

      // Directional sunlit cream-white tops vs soft cool periwinkle undersides
      float litOffset = fbm((cloudUv + sunD.xz * 0.09) * 1.20);
      float cloudLight = smoothstep(0.42, 0.68, litOffset + billow * 0.12 + 0.10);
      vec3 coolUnderside = mix(uCloudShadow, vec3(0.56, 0.70, 0.86), 0.22 * sunDay);
      vec3 cloudCol = mix(coolUnderside, uCloudLit, cloudLight);

      // Warm golden silver-lining rim on clouds near sun (capped sub-bloom)
      cloudCol += uSunColor * pow(sunDot, 4.5) * 0.26 * sunDay;
      skyCol = mix(skyCol, cloudCol, cloudAlpha * mix(0.88, 0.93, uBloodMoon));
    }

    // Subtle Death Mountain volcanic magma-plume shimmer above north-east horizon
    {
      vec3 dmDir = normalize(vec3(0.66, 0.11, -0.74));
      float dmDot = max(dot(dir, dmDir), 0.0);
      float dmAngle = acos(clamp(dmDot, -1.0, 1.0));
      float plumeWave = 0.75 + 0.25 * sin(uTime * 1.8 + dir.x * 18.0);
      float magmaGlow = exp(-dmAngle * 14.0) * 0.34 * plumeWave * smoothstep(-0.04, 0.08, h);
      skyCol += mix(vec3(1.15, 0.34, 0.08), vec3(1.35, 0.16, 0.10), uBloodMoon) * magmaGlow;
    }

    // Clamp base sky + clouds strictly below bloom threshold (1.05)
    skyCol = clamp(skyCol, vec3(0.0), vec3(0.92));

    // Sun disc + soft HDR sunlit bloom (ref-001/03)
    float sunHalo = pow(sunDot, 7.0) * 0.26 + pow(sunDot, 36.0) * 0.48;
    float sunDisc = smoothstep(0.9945, 0.9985, sunDot);
    skyCol += uSunColor * (sunHalo + sunDisc * 2.2) * sunDay;

    // Iconic BotW Blood Moon rising above the northern horizon (ref-013/14, HDR > 2.0 for bloom!)
    if (uBloodMoon > 0.01) {
      float moonElev = mix(-0.06, 0.28, smoothstep(0.0, 1.0, uBloodMoon));
      vec3 moonDir = normalize(vec3(-0.32, moonElev, -0.89));
      float mDot = dot(dir, moonDir);
      float mAngle = acos(clamp(mDot, -1.0, 1.0));
      float bmVis = smoothstep(0.04, 0.42, uBloodMoon);

      // Wide crimson atmospheric scatter + intense HDR blooming inner corona
      float outerGlow = exp(-mAngle * 4.2) * 0.62;
      float innerCorona = exp(-mAngle * 13.5);
      skyCol += vec3(0.92, 0.06, 0.08) * outerGlow * uBloodMoon;
      skyCol += vec3(3.4, 0.62, 0.22) * innerCorona * uBloodMoon;

      // Molten red-orange lunar disc with volcanic crater maria (HDR > 2.0 luminance so AgX blooms it!)
      float moonRadius = 0.078;
      float disc = 1.0 - smoothstep(moonRadius * 0.90, moonRadius, mAngle);
      if (disc > 0.001) {
        vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), moonDir));
        vec3 up = cross(moonDir, right);
        vec2 mUv = vec2(dot(dir, right), dot(dir, up)) / moonRadius;
        float crater = fbm(mUv * 3.6 + vec2(2.1, 1.4));
        float lavaVeins = smoothstep(0.36, 0.72, crater);
        vec3 moonCol = mix(vec3(1.85, 0.12, 0.08), vec3(4.6, 1.55, 0.25), lavaVeins);
        float limb = smoothstep(1.0, 0.28, length(mUv));
        moonCol *= 0.84 + 0.36 * limb;
        skyCol = mix(skyCol, moonCol, disc * bmVis);
      }
    }

    // Subtle twilight stars during Blood Moon
    if (uBloodMoon > 0.25 && h > 0.15) {
      vec2 starGrid = floor(dir.xz / (h + 0.1) * 90.0);
      float star = step(0.994, hash21(starGrid));
      float twinkle = 0.6 + 0.4 * sin(uTime * 3.0 + starGrid.x * 11.0);
      skyCol += vec3(0.95, 0.74, 0.78) * star * twinkle * smoothstep(0.25, 0.85, uBloodMoon) * 0.42;
    }

    // Lower hemisphere smoothly melts into horizon fog
    if (h < 0.0) {
      skyCol = mix(skyCol, min(uHorizon * 0.88, vec3(0.88)), smoothstep(0.0, -0.15, h));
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

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying float vHeightT;

  void main() {
    vec3 N = normalize(vWorldNormal + vec3(0.0, 0.00001, 0.0));
    vec3 L = normalize(uSunDir + vec3(0.0, 0.00001, 0.0));
    vec3 toFrag = normalize(vWorldPos - cameraPosition + vec3(0.0, 0.00001, 0.0));
    float ndl = smoothstep(0.0, 0.48, dot(N, L));
    float sunSide = pow(max(dot(toFrag, L), 0.0), 2.5) * (1.0 - smoothstep(0.2, 0.8, uBloodMoon));

    // Painterly blue-slate shadowed facets vs sunlit ridges (ref-001 aerial perspective)
    vec3 base = mix(uMountainCol * 0.74, uMountainCol * 1.14 + uSunColor * 0.11, ndl);
    float peakGlow = smoothstep(0.70, 0.96, vHeightT) * (0.30 + 0.70 * ndl);
    base = mix(base, mix(uFogCol, uSunColor, 0.36), peakGlow * 0.42);

    // Layered valley mist: cool blue-grey aerial perspective blending into soft sunlit golden horizon
    vec3 hazeTarget = mix(uFogCol, uHorizonCol, clamp(0.28 + sunSide * 0.58, 0.0, 0.88));
    float baseMist = 1.0 - smoothstep(0.0, 0.58, vHeightT);
    float aerialMix = clamp(baseMist * 0.76 + uHazeStrength + sunSide * 0.14, 0.0, 0.94);
    vec3 col = mix(base, hazeTarget, aerialMix);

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

  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpColor = new THREE.Color();
  private readonly showcaseSunDir = new THREE.Vector3(0.56, 0.58, 0.59).normalize();

  constructor(scene: THREE.Scene, lighting: BotWLightingUniforms) {
    this.scene = scene;
    this.lighting = lighting;
    this.group.name = 'SkyAndLighting';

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
    this.group.add(this.skyMesh);

    // 6. Distant 3D Layered Misty Mountain Silhouette Rings (iconic Twin Peaks + Hyrule ridges!)
    this.mountainNearMat = new THREE.ShaderMaterial({
      vertexShader: MOUNTAIN_VERT,
      fragmentShader: MOUNTAIN_FRAG,
      uniforms: {
        uMountainCol: { value: this.curMountainNear },
        uHorizonCol: { value: this.curHorizon },
        uFogCol: { value: this.curFogColor },
        uSunDir: this.lighting.uSunDir,
        uSunColor: this.lighting.uSunColor,
        uHazeStrength: { value: 0.32 },
        uBloodMoon: this.lighting.uBloodMoon,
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
        uHazeStrength: { value: 0.58 },
        uBloodMoon: this.lighting.uBloodMoon,
      },
    });

    this.nearRidgeMesh = new THREE.Mesh(this.buildMountainRingGeometry(152, 192, 20, 44, 1.3), this.mountainNearMat);
    this.nearRidgeMesh.position.y = -3;
    this.group.add(this.nearRidgeMesh);

    this.farRidgeMesh = new THREE.Mesh(this.buildMountainRingGeometry(198, 248, 38, 76, 2.7), this.mountainFarMat);
    this.farRidgeMesh.position.y = -5;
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
    const segments = 96;
    const positions: number[] = [];
    const heightTs: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const angle = t * Math.PI * 2;
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);

      // Dramatic BotW mountain skyline with iconic Dueling Peaks cleft in the north-west
      // and tall Death Mountain volcano silhouette in the north-east
      let profile =
        0.48 +
        0.24 * Math.sin(angle * 3.0 + seedOffset) +
        0.18 * Math.cos(angle * 7.0 - seedOffset * 1.4) +
        0.12 * Math.sin(angle * 13.0 + seedOffset * 2.1) +
        0.07 * Math.cos(angle * 23.0);

      // Dueling Peaks dramatic split peak around angle = -PI*0.62 (visible in North/NW vista!)
      const dpDelta = Math.atan2(Math.sin(angle + 1.85), Math.cos(angle + 1.85));
      const dpMass = Math.exp(-(dpDelta * dpDelta) / 0.055);
      const dpCleft = Math.exp(-(dpDelta * dpDelta) / 0.0022);
      profile += dpMass * 0.65 - dpCleft * 0.55;

      // Volcanic peak around angle = -PI*0.28 (North-East)
      const dmDelta = Math.atan2(Math.sin(angle + 0.85), Math.cos(angle + 0.85));
      profile += Math.exp(-(dmDelta * dmDelta) / 0.04) * 0.58;

      const h = THREE.MathUtils.lerp(minHeight, maxHeight, THREE.MathUtils.clamp(profile, 0.08, 1.35));
      const ridgeRadius = (innerRadius + outerRadius) * 0.5 + Math.sin(angle * 11.0 + seedOffset) * 12;

      // Row 0: inner foot
      positions.push(cosA * innerRadius, -2, sinA * innerRadius);
      heightTs.push(0);

      // Row 1: mid-slope
      const midR = THREE.MathUtils.lerp(innerRadius, ridgeRadius, 0.55);
      positions.push(cosA * midR, h * 0.45, sinA * midR);
      heightTs.push(0.45);

      // Row 2: jagged summit ridge
      positions.push(cosA * ridgeRadius, h, sinA * ridgeRadius);
      heightTs.push(1.0);

      // Row 3: outer back foot
      positions.push(cosA * outerRadius, -4, sinA * outerRadius);
      heightTs.push(0);
    }

    for (let i = 0; i < segments; i++) {
      const a = i * 4;
      const b = (i + 1) * 4;
      // Inner lower face
      indices.push(a + 0, a + 1, b + 0);
      indices.push(b + 0, a + 1, b + 1);
      // Inner upper face
      indices.push(a + 1, a + 2, b + 1);
      indices.push(b + 1, a + 2, b + 2);
      // Outer back face
      indices.push(a + 2, a + 3, b + 2);
      indices.push(b + 2, a + 3, b + 3);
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

  update(dt: number, focusPos: THREE.Vector3): void {
    const basePreset = this.showcaseMode ? BIOME_PRESETS.morning : BIOME_PRESETS[this.targetBiome];
    const bmPreset = BIOME_PRESETS.bloodmoon;
    const bmWeight = this.showcaseMode
      ? 0
      : Math.max(basePreset.bloodMoonBase, this.bloodMoonOverride);

    const rate = 1 - Math.exp(-Math.min(dt, 0.1) * 1.85);

    const blendColor = (cur: THREE.Color, a: THREE.Color, b: THREE.Color) => {
      this.tmpColor.copy(a).lerp(b, bmWeight);
      cur.lerp(this.tmpColor, rate);
    };

    blendColor(this.curZenith, basePreset.zenith, bmPreset.zenith);
    blendColor(this.curMidSky, basePreset.midSky, bmPreset.midSky);
    blendColor(this.curHorizon, basePreset.horizon, bmPreset.horizon);
    blendColor(this.curCloudLit, basePreset.cloudLit, bmPreset.cloudLit);
    blendColor(this.curCloudShadow, basePreset.cloudShadow, bmPreset.cloudShadow);
    blendColor(this.curSunColor, basePreset.sunColor, bmPreset.sunColor);
    blendColor(this.curShadowColor, basePreset.shadowColor, bmPreset.shadowColor);
    blendColor(this.curRimColor, basePreset.rimColor, bmPreset.rimColor);
    blendColor(this.curFogColor, basePreset.fogColor, bmPreset.fogColor);
    blendColor(this.curHemiSky, basePreset.hemiSky, bmPreset.hemiSky);
    blendColor(this.curHemiGround, basePreset.hemiGround, bmPreset.hemiGround);
    blendColor(this.curFillColor, basePreset.fillColor, bmPreset.fillColor);
    blendColor(this.curMountainNear, basePreset.mountainNear, bmPreset.mountainNear);
    blendColor(this.curMountainFar, basePreset.mountainFar, bmPreset.mountainFar);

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
