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
    zenith: new THREE.Color('#1d80e6'),
    midSky: new THREE.Color('#5ec4f2'),
    horizon: new THREE.Color('#f7e8c4'),
    cloudLit: new THREE.Color('#fffaf0'),
    cloudShadow: new THREE.Color('#95b9dc'),
    sunDir: new THREE.Vector3(0.58, 0.66, 0.48).normalize(),
    sunColor: new THREE.Color('#fff1cc'),
    shadowColor: new THREE.Color('#4c6ba3'),
    rimColor: new THREE.Color('#ffe8a6'),
    fogColor: new THREE.Color('#9fd9ec'),
    fogNear: 68,
    fogFar: 235,
    sunIntensity: 2.35,
    hemiSky: new THREE.Color('#8cd7ff'),
    hemiGround: new THREE.Color('#5a8f49'),
    hemiIntensity: 1.05,
    fillColor: new THREE.Color('#8fb6ff'),
    fillIntensity: 0.48,
    mountainNear: new THREE.Color('#4a7fa3'),
    mountainFar: new THREE.Color('#7db4d2'),
    bloodMoonBase: 0,
  },
  noon: {
    zenith: new THREE.Color('#1474e0'),
    midSky: new THREE.Color('#52bef4'),
    horizon: new THREE.Color('#d8f3f8'),
    cloudLit: new THREE.Color('#ffffff'),
    cloudShadow: new THREE.Color('#8cb6df'),
    sunDir: new THREE.Vector3(0.38, 0.86, 0.34).normalize(),
    sunColor: new THREE.Color('#fff9e8'),
    shadowColor: new THREE.Color('#4468a8'),
    rimColor: new THREE.Color('#e6f8ff'),
    fogColor: new THREE.Color('#97dcf2'),
    fogNear: 74,
    fogFar: 245,
    sunIntensity: 2.55,
    hemiSky: new THREE.Color('#9be0ff'),
    hemiGround: new THREE.Color('#5b9a48'),
    hemiIntensity: 1.15,
    fillColor: new THREE.Color('#8cc5ff'),
    fillIntensity: 0.45,
    mountainNear: new THREE.Color('#447ba6'),
    mountainFar: new THREE.Color('#7bbad9'),
    bloodMoonBase: 0,
  },
  dusk: {
    zenith: new THREE.Color('#2d377a'),
    midSky: new THREE.Color('#c86878'),
    horizon: new THREE.Color('#ffae62'),
    cloudLit: new THREE.Color('#ffd49e'),
    cloudShadow: new THREE.Color('#774c7d'),
    sunDir: new THREE.Vector3(-0.68, 0.34, -0.65).normalize(),
    sunColor: new THREE.Color('#ffb76b'),
    shadowColor: new THREE.Color('#563e7c'),
    rimColor: new THREE.Color('#ffd18c'),
    fogColor: new THREE.Color('#de967c'),
    fogNear: 58,
    fogFar: 210,
    sunIntensity: 2.25,
    hemiSky: new THREE.Color('#f7a27e'),
    hemiGround: new THREE.Color('#4e475c'),
    hemiIntensity: 0.92,
    fillColor: new THREE.Color('#9a73c9'),
    fillIntensity: 0.52,
    mountainNear: new THREE.Color('#6a4a78'),
    mountainFar: new THREE.Color('#b6787e'),
    bloodMoonBase: 0,
  },
  bloodmoon: {
    zenith: new THREE.Color('#190614'),
    midSky: new THREE.Color('#6b1129'),
    horizon: new THREE.Color('#c92635'),
    cloudLit: new THREE.Color('#e3545c'),
    cloudShadow: new THREE.Color('#340d20'),
    sunDir: new THREE.Vector3(-0.34, 0.48, -0.81).normalize(),
    sunColor: new THREE.Color('#ff727c'),
    shadowColor: new THREE.Color('#3c1738'),
    rimColor: new THREE.Color('#ff4059'),
    fogColor: new THREE.Color('#6f1d30'),
    fogNear: 46,
    fogFar: 185,
    sunIntensity: 1.95,
    hemiSky: new THREE.Color('#c73e55'),
    hemiGround: new THREE.Color('#2a1524'),
    hemiIntensity: 0.85,
    fillColor: new THREE.Color('#b03568'),
    fillIntensity: 0.58,
    mountainNear: new THREE.Color('#3d1225'),
    mountainFar: new THREE.Color('#6e1d30'),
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
    vec3 dir = normalize(vWorldDir);
    float h = clamp(dir.y, -0.25, 1.0);

    // Lush BotW 3-stop sky gradient
    vec3 skyCol = mix(uHorizon, uMidSky, smoothstep(-0.02, 0.28, h));
    skyCol = mix(skyCol, uZenith, smoothstep(0.22, 0.82, h));

    // Warm horizon glow band
    float horizGlow = exp(-abs(h) * 8.5) * 0.28;
    skyCol += uHorizon * horizGlow;

    // Sun disc + golden halo (dims during blood moon)
    vec3 sunD = normalize(uSunDir);
    float sunDot = max(dot(dir, sunD), 0.0);
    float sunDay = 1.0 - smoothstep(0.2, 0.85, uBloodMoon);
    float sunHalo = pow(sunDot, 7.0) * 0.42 + pow(sunDot, 48.0) * 0.55;
    float sunDisc = smoothstep(0.9965, 0.9985, sunDot);
    skyCol += uSunColor * (sunHalo + sunDisc * 1.6) * sunDay;

    // Iconic BotW Blood Moon rising above the northern horizon
    if (uBloodMoon > 0.01) {
      float moonElev = mix(-0.08, 0.30, smoothstep(0.0, 1.0, uBloodMoon));
      vec3 moonDir = normalize(vec3(-0.34, moonElev, -0.88));
      float mDot = dot(dir, moonDir);
      float mAngle = acos(clamp(mDot, -1.0, 1.0));

      // Crimson outer aura
      float corona = exp(-mAngle * 5.8) * 0.72 + exp(-mAngle * 18.0) * 0.65;
      skyCol += vec3(1.0, 0.14, 0.18) * corona * uBloodMoon;

      // Crisp blood-red moon disc with subtle craters
      float moonRadius = 0.072;
      float disc = 1.0 - smoothstep(moonRadius * 0.92, moonRadius, mAngle);
      if (disc > 0.001) {
        vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), moonDir));
        vec3 up = cross(moonDir, right);
        vec2 mUv = vec2(dot(dir, right), dot(dir, up)) / moonRadius;
        float crater = fbm(mUv * 3.4 + vec2(2.1, 1.4));
        vec3 moonCol = mix(vec3(0.62, 0.05, 0.09), vec3(1.0, 0.25, 0.22), smoothstep(0.32, 0.72, crater));
        float limb = smoothstep(1.0, 0.4, length(mUv));
        moonCol *= 0.82 + 0.35 * limb;
        skyCol = mix(skyCol, moonCol, disc * smoothstep(0.05, 0.4, uBloodMoon));
      }
    }

    // Painterly Ghibli / BotW stylized drifting clouds in upper hemisphere
    if (h > 0.01) {
      vec2 cloudUv = dir.xz / (h + 0.24) * 1.15;
      cloudUv += vec2(uTime * 0.014, uTime * 0.008);
      float n1 = fbm(cloudUv * 1.25);
      float n2 = fbm(cloudUv * 2.6 - vec2(uTime * 0.01, -uTime * 0.006));
      float shape = n1 * 0.72 + n2 * 0.35;

      // Crisp painterly stepped cloud edges
      float cloudAlpha = smoothstep(0.54, 0.64, shape) * smoothstep(0.02, 0.16, h) * (1.0 - smoothstep(0.65, 0.96, h));

      // Directional sunlit tops vs soft cool undersides
      float litOffset = fbm((cloudUv + sunD.xz * 0.08) * 1.25);
      float cloudLight = smoothstep(0.45, 0.68, litOffset + 0.14);
      vec3 cloudCol = mix(uCloudShadow, uCloudLit, cloudLight);

      // Subtle sun silver-lining on clouds near sun
      cloudCol += uSunColor * pow(sunDot, 5.0) * 0.32 * sunDay;
      skyCol = mix(skyCol, cloudCol, cloudAlpha * 0.88);
    }

    // Subtle twilight stars during Blood Moon
    if (uBloodMoon > 0.25 && h > 0.15) {
      vec2 starGrid = floor(dir.xz / (h + 0.1) * 90.0);
      float star = step(0.994, hash21(starGrid));
      float twinkle = 0.6 + 0.4 * sin(uTime * 3.0 + starGrid.x * 11.0);
      skyCol += vec3(1.0, 0.78, 0.82) * star * twinkle * smoothstep(0.25, 0.85, uBloodMoon) * 0.5;
    }

    // Lower hemisphere smoothly melts into horizon fog
    if (h < 0.0) {
      skyCol = mix(skyCol, uHorizon * 0.88, smoothstep(0.0, -0.15, h));
    }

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
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uHazeStrength;

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying float vHeightT;

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uSunDir);
    float ndl = smoothstep(0.0, 0.45, dot(N, L));

    vec3 base = mix(uMountainCol * 0.78, uMountainCol * 1.18 + uSunColor * 0.12, ndl);
    // Snow/sunlit peak highlights on highest distant peaks
    float peakGlow = smoothstep(0.72, 0.96, vHeightT) * (0.35 + 0.65 * ndl);
    base = mix(base, mix(uHorizonCol, uSunColor, 0.35), peakGlow * 0.45);

    // Base mist blending mountains gracefully into valley fog
    float baseMist = 1.0 - smoothstep(0.0, 0.45, vHeightT);
    vec3 col = mix(base, uHorizonCol, clamp(baseMist * 0.68 + uHazeStrength, 0.0, 0.92));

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
        uHorizonCol: { value: this.curFogColor },
        uSunDir: this.lighting.uSunDir,
        uSunColor: this.lighting.uSunColor,
        uHazeStrength: { value: 0.24 },
      },
    });
    this.mountainFarMat = new THREE.ShaderMaterial({
      vertexShader: MOUNTAIN_VERT,
      fragmentShader: MOUNTAIN_FRAG,
      uniforms: {
        uMountainCol: { value: this.curMountainFar },
        uHorizonCol: { value: this.curHorizon },
        uSunDir: this.lighting.uSunDir,
        uSunColor: this.lighting.uSunColor,
        uHazeStrength: { value: 0.52 },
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
