import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getSharedVfxAtlas } from '../vfx/VfxAtlas';

interface TrailSample {
  base: THREE.Vector3;
  tip: THREE.Vector3;
  age: number;
  strength: number;
}

const TRAIL_VERT = /* glsl */ `
  attribute float aAlpha;
  varying vec2 vUv;
  varying float vAlpha;

  void main() {
    vUv = uv;
    vAlpha = aAlpha;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const TRAIL_FRAG = /* glsl */ `
  uniform sampler2D uNoiseTex;
  uniform float uTime;
  uniform float uBloodMoon;

  varying vec2 vUv;
  varying float vAlpha;

  // David Hoskins float hash (WebGL1/2 safe, zero uint)
  float hash21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float vnoise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  // 2-phase triangle-blended seamless flow turbulence (adapted from vfx_palette/lib/01_arcane_slash_arc.glsl)
  float periodicTurb(vec2 p, vec2 flow, float phase) {
    float p0 = fract(phase);
    float p1 = fract(phase + 0.5);
    float w0 = 1.0 - abs(2.0 * p0 - 1.0);
    float n0 = texture2D(uNoiseTex, p + flow * p0).g;
    float n1 = texture2D(uNoiseTex, p + flow * p1 + vec2(0.37, 0.61)).b;
    return mix(n1, n0, w0);
  }

  // Sawtooth graphic comic leading crest (adapted from vfx_stylized/lib/01_crimson_oni_blade_cleave.glsl)
  float jaggedEdgeGraphic(float uArc, float t) {
    float flow = uArc * 8.5 - t * 4.2;
    float s1 = abs(fract(flow) - 0.20);
    float s2 = abs(fract(flow * 1.65 + 0.41) - 0.18);
    float spike = (1.0 - smoothstep(0.0, 0.34, s1)) * 0.14 + (1.0 - smoothstep(0.0, 0.28, s2)) * 0.08;
    float crestD = (uArc - 0.20) / 0.22;
    float crestBoost = 1.0 + 0.65 * exp(-(crestD * crestD));
    float env = smoothstep(0.0, 0.10, uArc) * (1.0 - smoothstep(0.42, 0.96, uArc));
    return spike * crestBoost * env;
  }

  void main() {
    // vUv.y: 0 = hilt edge, 1 = glowing blade tip edge
    // vUv.x: 0 = head (fresh), 1 = tail (old)
    float bm = clamp(uBloodMoon, 0.0, 1.0);
    float flowPhase = uTime * 1.35;

    // Seamless 2-phase painterly dry-brush turbulence along the slash arc
    float turb1 = periodicTurb(vec2(vUv.x * 2.1, vUv.y * 1.5), vec2(-0.55, 0.12), flowPhase);
    float turb2 = periodicTurb(vec2(vUv.x * 4.4 + 0.19, vUv.y * 2.6), vec2(-0.85, -0.18), flowPhase * 1.3);
    float brush = smoothstep(0.18, 0.86, turb1 * 0.62 + turb2 * 0.38);

    // Calligraphic feathery tail erosion: dissolves tail into wispy ink-edged brushstrokes
    float tailLife = clamp(1.0 - vUv.x, 0.0, 1.0);
    float erodeThresh = mix(0.02, 0.72, pow(max(1e-4, vUv.x), 1.25));
    float erodeMask = smoothstep(erodeThresh - 0.12, erodeThresh + 0.16, brush * 0.82 + tailLife * 0.45);
    float inkFringe = smoothstep(erodeThresh - 0.14, erodeThresh + 0.04, brush * 0.82 + tailLife * 0.45)
                    * (1.0 - smoothstep(erodeThresh + 0.04, erodeThresh + 0.18, brush * 0.82 + tailLife * 0.45));

    float edgeFade = smoothstep(0.0, 0.11, vUv.y) * (1.0 - smoothstep(0.91, 1.0, vUv.y));
    float tailFade = pow(max(0.0001, tailLife), 1.15);
    float alpha = vAlpha * tailFade * edgeFade * erodeMask;
    if (alpha < 0.015) discard;

    // Sawtooth white-cyan hot leading crest (tip edge) kept crisp during fast 2-3 frame whips
    float jag = jaggedEdgeGraphic(vUv.x, uTime);
    float hotThresh = clamp(0.73 - jag * 0.78, 0.46, 0.82);
    float isHotEdge = smoothstep(hotThresh - 0.030, hotThresh + 0.020, vUv.y) * (1.0 - smoothstep(0.06, 0.92, vUv.x));
    float isHotCore = smoothstep(hotThresh + 0.045, hotThresh + 0.105, vUv.y) * (1.0 - smoothstep(0.0, 0.74, vUv.x));
    float edgeHairline = (1.0 - smoothstep(0.012, 0.038, abs(vUv.y - (hotThresh - 0.024)))) * (1.0 - smoothstep(0.10, 0.80, vUv.x));

    // Crackling luminous energy spine running along the slash (adapted from 01_arcane_slash_arc.glsl)
    float jx = (vnoise2(vec2(vUv.x * 22.0 - uTime * 7.5, 3.1)) - 0.5) * 0.095
             + (vnoise2(vec2(vUv.x * 48.0 - uTime * 14.0, 9.7)) - 0.5) * 0.042;
    float dVein = vUv.y - (0.62 + jx);
    float veinMask = smoothstep(0.02, 0.12, vUv.x) * (1.0 - smoothstep(0.30, 0.92, vUv.x));
    float vein = exp(-dVein * dVein * 680.0) * veinMask;
    float veinHalo = exp(-dVein * dVein * 110.0) * veinMask * 0.42;

    // 3-value calligraphic BotW slash palette tuned for crisp read in Morning Meadow AND Blood Moon
    vec3 inkCol = mix(vec3(0.04, 0.07, 0.16), vec3(0.05, 0.02, 0.09), bm);
    vec3 goldCol = mix(vec3(1.04, 0.84, 0.36), vec3(1.18, 0.96, 0.58), bm);
    vec3 cyanCol = mix(vec3(0.24, 1.38, 1.92), vec3(0.40, 1.72, 2.38), bm);
    vec3 hotCore = mix(vec3(2.25, 2.42, 2.38), vec3(2.48, 2.58, 2.72), bm);
    vec3 veinCol = mix(vec3(1.55, 2.25, 2.55), vec3(1.85, 2.45, 2.85), bm);

    // Calligraphic ink heel border + body gradient + ink brush edge fringe
    float inkHeel = 1.0 - smoothstep(0.09, 0.25, vUv.y);
    vec3 bodyCol = mix(goldCol, cyanCol, smoothstep(0.22, 0.70, vUv.y));
    vec3 col = mix(bodyCol, inkCol, clamp(inkHeel * 0.88 + inkFringe * 0.72 + edgeHairline * 0.78, 0.0, 0.94));

    // Apply jagged white-cyan crest & crackling energy spine
    vec3 crestCol = mix(cyanCol * 1.25, hotCore, isHotCore);
    col = mix(col, crestCol, isHotEdge * 0.90);
    col += veinCol * (vein * 1.35 + veinHalo * 0.55);

    gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(3.4)), clamp(alpha * 0.92, 0.0, 0.95));
  }
`;

/**
 * Zero-allocation 3D Catmull-Rom smoothed calligraphic sword ribbon trail for slash1, slash2,
 * and spinAttack. Uses a preallocated fixed ring buffer (0 per-frame heap allocations).
 */
export class SwordTrail {
  public readonly mesh: THREE.Mesh;
  private readonly maxRawSamples = 16;
  private readonly subdivSteps = 3;
  private readonly maxLifetime = 0.24;

  // Preallocated fixed ring buffer (index `head` = newest, `(head + count - 1) % max` = oldest)
  private readonly ring: TrailSample[] = [];
  private head = 0;
  private count = 0;
  private elapsed = 0;

  private readonly maxRibbonVerts: number;
  private readonly positions: Float32Array;
  private readonly uvs: Float32Array;
  private readonly alphas: Float32Array;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;

  private readonly _tmpBase = new THREE.Vector3();
  private readonly _tmpTip = new THREE.Vector3();
  private readonly _stretchedTip = new THREE.Vector3();
  private readonly _bladeSpan = new THREE.Vector3();

  constructor() {
    for (let i = 0; i < this.maxRawSamples; i++) {
      this.ring.push({
        base: new THREE.Vector3(),
        tip: new THREE.Vector3(),
        age: 0,
        strength: 0,
      });
    }

    const maxSegments = (this.maxRawSamples - 1) * this.subdivSteps + 1;
    this.maxRibbonVerts = maxSegments * 2;
    this.positions = new Float32Array(this.maxRibbonVerts * 3);
    this.uvs = new Float32Array(this.maxRibbonVerts * 2);
    this.alphas = new Float32Array(this.maxRibbonVerts);

    const indices: number[] = [];
    for (let i = 0; i < maxSegments - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }

    const posAttr = new THREE.BufferAttribute(this.positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const uvAttr = new THREE.BufferAttribute(this.uvs, 2);
    uvAttr.setUsage(THREE.DynamicDrawUsage);
    const alphaAttr = new THREE.BufferAttribute(this.alphas, 1);
    alphaAttr.setUsage(THREE.DynamicDrawUsage);

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', posAttr);
    this.geometry.setAttribute('uv', uvAttr);
    this.geometry.setAttribute('aAlpha', alphaAttr);
    this.geometry.setIndex(indices);
    this.geometry.setDrawRange(0, 0);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uNoiseTex: { value: getSharedVfxAtlas().noise },
        uTime: { value: 0 },
        uBloodMoon: { value: 0 },
      },
      vertexShader: TRAIL_VERT,
      fragmentShader: TRAIL_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.name = 'HeroSwordTrail';
    this.mesh.renderOrder = 10;
  }

  public setBloodMoonIntensity(intensity: number): void {
    this.material.uniforms.uBloodMoon.value = Number.isFinite(intensity)
      ? Math.max(0, Math.min(1, intensity))
      : 0;
  }

  public clear(): void {
    this.count = 0;
    this.head = 0;
    this.geometry.setDrawRange(0, 0);
  }

  private getSample(logicalIndex: number): TrailSample {
    return this.ring[(this.head + logicalIndex) % this.maxRawSamples];
  }

  public update(
    dt: number,
    baseLocalToTrail: THREE.Vector3,
    tipLocalToTrail: THREE.Vector3,
    emitStrength: number
  ): void {
    this.elapsed += dt;
    this.material.uniforms.uTime.value = this.elapsed;

    // Age active samples in place and drop expired oldest samples from tail (zero alloc)
    for (let i = 0; i < this.count; i++) {
      this.getSample(i).age += dt;
    }
    while (this.count > 0 && this.getSample(this.count - 1).age >= this.maxLifetime) {
      this.count--;
    }

    // Push fresh sample into ring head when sword trail is active (zero Vector3.clone / array mutation)
    if (emitStrength > 0.02) {
      // +18% velocity-stretched outer arc during peak whip strike (emitStrength > 0.85)
      if (emitStrength > 0.85) {
        const stretch = Math.min(1, (emitStrength - 0.85) / 0.15) * 0.18;
        this._bladeSpan.subVectors(tipLocalToTrail, baseLocalToTrail);
        this._stretchedTip.copy(baseLocalToTrail).addScaledVector(this._bladeSpan, 1 + stretch);
      } else {
        this._stretchedTip.copy(tipLocalToTrail);
      }

      const last = this.count > 0 ? this.getSample(0) : null;
      const distThresh = emitStrength > 0.85 ? 0.0005 : 0.0012;
      const ageThresh = emitStrength > 0.85 ? 0.008 : 0.014;
      const movedEnough =
        !last ||
        last.tip.distanceToSquared(this._stretchedTip) > distThresh ||
        last.age > ageThresh;
      if (movedEnough) {
        this.head = (this.head - 1 + this.maxRawSamples) % this.maxRawSamples;
        const slot = this.ring[this.head];
        slot.base.copy(baseLocalToTrail);
        slot.tip.copy(this._stretchedTip);
        slot.age = 0;
        slot.strength = emitStrength;
        if (this.count < this.maxRawSamples) {
          this.count++;
        }
      }
    }

    if (this.count < 2) {
      this.geometry.setDrawRange(0, 0);
      return;
    }

    // Catmull-Rom smooth interpolation across ring samples so rapid slashes form silky arcs
    const count = this.count;
    const totalOut = (count - 1) * this.subdivSteps + 1;
    let vIdx = 0;

    for (let seg = 0; seg < count - 1; seg++) {
      const s0 = this.getSample(Math.max(0, seg - 1));
      const s1 = this.getSample(seg);
      const s2 = this.getSample(seg + 1);
      const s3 = this.getSample(Math.min(count - 1, seg + 2));

      const steps = seg === count - 2 ? this.subdivSteps + 1 : this.subdivSteps;
      for (let k = 0; k < steps; k++) {
        const u = k / this.subdivSteps;
        catmullRomVec3(s0.base, s1.base, s2.base, s3.base, u, this._tmpBase);
        catmullRomVec3(s0.tip, s1.tip, s2.tip, s3.tip, u, this._tmpTip);

        const age = THREE.MathUtils.lerp(s1.age, s2.age, u);
        const strength = THREE.MathUtils.lerp(s1.strength, s2.strength, u);
        const lifeAlpha = Math.max(0, 1 - age / this.maxLifetime) * strength;
        const uAlong = vIdx / Math.max(1, totalOut - 1);

        const baseVert = vIdx * 2;
        const tipVert = baseVert + 1;

        this.positions[baseVert * 3] = this._tmpBase.x;
        this.positions[baseVert * 3 + 1] = this._tmpBase.y;
        this.positions[baseVert * 3 + 2] = this._tmpBase.z;

        this.positions[tipVert * 3] = this._tmpTip.x;
        this.positions[tipVert * 3 + 1] = this._tmpTip.y;
        this.positions[tipVert * 3 + 2] = this._tmpTip.z;

        this.uvs[baseVert * 2] = uAlong;
        this.uvs[baseVert * 2 + 1] = 0;
        this.uvs[tipVert * 2] = uAlong;
        this.uvs[tipVert * 2 + 1] = 1;

        this.alphas[baseVert] = lifeAlpha;
        this.alphas[tipVert] = lifeAlpha;

        vIdx++;
      }
    }

    (this.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute('uv') as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
    this.geometry.setDrawRange(0, (vIdx - 1) * 6);
  }
}

function catmullRomVec3(
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  p3: THREE.Vector3,
  t: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const t2 = t * t;
  const t3 = t2 * t;
  out.x =
    0.5 *
    (2 * p1.x +
      (-p0.x + p2.x) * t +
      (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
      (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
  out.y =
    0.5 *
    (2 * p1.y +
      (-p0.y + p2.y) * t +
      (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
      (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);
  out.z =
    0.5 *
    (2 * p1.z +
      (-p0.z + p2.z) * t +
      (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
      (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3);
  return out;
}

const DASH_GHOST_VERT = /* glsl */ `
  attribute float aInstAlpha;
  attribute float aInstPhase;

  varying vec3 vNormalView;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;
  varying float vAlpha;
  varying float vPhase;

  void main() {
    vLocalPos = position;
    vAlpha = aInstAlpha;
    vPhase = aInstPhase;

    mat4 mvInst = modelViewMatrix * instanceMatrix;
    vec4 mvPos = mvInst * vec4(position, 1.0);
    vec3 nView = mat3(mvInst) * normal;
    float nLen = length(nView);
    vNormalView = nLen > 1e-5 ? (nView / nLen) : vec3(0.0, 0.0, 1.0);
    vViewDir = normalize(-mvPos.xyz + vec3(1e-5));
    gl_Position = projectionMatrix * mvPos;
  }
`;

const DASH_GHOST_FRAG = /* glsl */ `
  varying vec3 vNormalView;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;
  varying float vAlpha;
  varying float vPhase;

  void main() {
    if (vAlpha < 0.01) discard;
    vec3 N = normalize(vNormalView + vec3(1e-5));
    vec3 V = normalize(vViewDir + vec3(1e-5));
    float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
    float fresnel = pow(max(0.0001, 1.0 - ndotv), 1.65);

    // Crisp cyan-wind slipstream ribbons flowing along the afterimage silhouette
    float streakWave = sin(vLocalPos.y * 19.0 - vPhase * 15.0 + vLocalPos.z * 7.5) * 0.5 + 0.5;
    float windStreak = smoothstep(0.58, 0.92, streakWave) * (0.35 + 0.65 * fresnel);
    float heightFade = smoothstep(0.45, 0.85, vLocalPos.y);

    vec3 deepCyan = vec3(0.14, 0.88, 1.48);
    vec3 windWhite = vec3(1.15, 2.25, 2.55);
    vec3 col = mix(deepCyan, windWhite, clamp(fresnel * 0.85 + windStreak * 0.45, 0.0, 1.0));

    float alpha = clamp((0.20 + 0.72 * fresnel + 0.24 * windStreak) * (0.55 + 0.45 * heightFade) * vAlpha, 0.0, 0.92);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

interface AfterimageSlot {
  pos: THREE.Vector3;
  facingAngle: number;
  age: number;
  maxAge: number;
  active: boolean;
}

function buildMergedDashGhostGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const mat = new THREE.Matrix4();
  const obj = new THREE.Object3D();

  const pushPart = (
    raw: THREE.BufferGeometry,
    px: number,
    py: number,
    pz: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    raw.dispose();
    if (!g.attributes.normal) {
      g.computeVertexNormals();
    }
    for (const attr of Object.keys(g.attributes)) {
      if (attr !== 'position' && attr !== 'normal') {
        g.deleteAttribute(attr);
      }
    }
    obj.position.set(px, py, pz);
    obj.rotation.set(rx, ry, rz);
    obj.scale.set(1, 1, 1);
    obj.updateMatrix();
    mat.copy(obj.matrix);
    g.applyMatrix4(mat);
    parts.push(g);
  };

  pushPart(new THREE.CapsuleGeometry(0.16, 0.42, 6, 10), 0, 0.92, 0.08, 0.52, 0, 0);
  pushPart(new THREE.SphereGeometry(0.135, 10, 8), 0, 1.32, 0.25);

  const scarfGeo = new THREE.ConeGeometry(0.1, 0.62, 6);
  scarfGeo.rotateX(-Math.PI * 0.42);
  pushPart(scarfGeo, 0, 1.15, -0.22);

  const windRingGeo = new THREE.TorusGeometry(0.34, 0.022, 6, 20);
  windRingGeo.rotateX(Math.PI * 0.5);
  pushPart(windRingGeo, 0, 0.85, 0, Math.PI * 0.48, 0, 0);

  const merged = mergeGeometries(parts, false);
  for (let i = 0; i < parts.length; i++) {
    parts[i].dispose();
  }
  if (!merged) {
    throw new Error('DashAfterimageSystem: mergeGeometries failed');
  }
  return merged;
}

/**
 * Instanced cyan-wind Fresnel afterimages (20 meshes -> 1 InstancedMesh draw call!)
 * that trail behind Kael during dash with zero per-frame allocations.
 */
export class DashAfterimageSystem {
  public readonly group = new THREE.Group();
  private readonly maxSlots = 5;
  private readonly slots: AfterimageSlot[] = [];
  private readonly instancedMesh: THREE.InstancedMesh;
  private readonly alphaAttr: THREE.InstancedBufferAttribute;
  private readonly phaseAttr: THREE.InstancedBufferAttribute;
  private spawnAccum = 0;

  private readonly _quat = new THREE.Quaternion();
  private readonly _scale = new THREE.Vector3();
  private readonly _matrix = new THREE.Matrix4();
  private readonly _yAxis = new THREE.Vector3(0, 1, 0);

  constructor() {
    this.group.name = 'HeroDashAfterimages';

    const ghostGeo = buildMergedDashGhostGeometry();
    const alphaArr = new Float32Array(this.maxSlots);
    const phaseArr = new Float32Array(this.maxSlots);
    this.alphaAttr = new THREE.InstancedBufferAttribute(alphaArr, 1);
    this.alphaAttr.setUsage(THREE.DynamicDrawUsage);
    this.phaseAttr = new THREE.InstancedBufferAttribute(phaseArr, 1);
    this.phaseAttr.setUsage(THREE.DynamicDrawUsage);
    ghostGeo.setAttribute('aInstAlpha', this.alphaAttr);
    ghostGeo.setAttribute('aInstPhase', this.phaseAttr);

    const mat = new THREE.ShaderMaterial({
      vertexShader: DASH_GHOST_VERT,
      fragmentShader: DASH_GHOST_FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });

    this.instancedMesh = new THREE.InstancedMesh(ghostGeo, mat, this.maxSlots);
    this.instancedMesh.name = 'HeroDashAfterimagesInstanced';
    this.instancedMesh.count = 0;
    this.instancedMesh.visible = false;
    this.instancedMesh.frustumCulled = false;
    this.instancedMesh.castShadow = false;
    this.instancedMesh.receiveShadow = false;
    this.group.add(this.instancedMesh);

    for (let i = 0; i < this.maxSlots; i++) {
      this.slots.push({
        pos: new THREE.Vector3(),
        facingAngle: 0,
        age: 0,
        maxAge: 0.26,
        active: false,
      });
    }
  }

  public clear(): void {
    for (let i = 0; i < this.slots.length; i++) {
      this.slots[i].active = false;
      this.slots[i].age = 0;
    }
    this.spawnAccum = 0.05;
    this.instancedMesh.count = 0;
    this.instancedMesh.visible = false;
  }

  public update(
    dt: number,
    isDashing: boolean,
    heroLocalOffset: THREE.Vector3,
    heroVelocityLocal: THREE.Vector3,
    facingAngle: number
  ): void {
    if (isDashing) {
      this.spawnAccum += dt;
      if (this.spawnAccum >= 0.045) {
        this.spawnAccum = 0;
        let free: AfterimageSlot | null = null;
        let oldest: AfterimageSlot = this.slots[0];
        for (let i = 0; i < this.slots.length; i++) {
          const s = this.slots[i];
          if (!s.active) {
            free = s;
            break;
          }
          if (s.age > oldest.age) {
            oldest = s;
          }
        }
        const target = free ?? oldest;
        target.active = true;
        target.age = 0;
        target.pos.copy(heroLocalOffset);
        target.facingAngle = facingAngle;
      }
    } else {
      this.spawnAccum = 0.05;
    }

    let activeCount = 0;
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (!slot.active) continue;
      slot.age += dt;
      if (slot.age >= slot.maxAge) {
        slot.active = false;
        continue;
      }
      const p = slot.age / slot.maxAge;
      slot.pos.addScaledVector(heroVelocityLocal, -dt);
      slot.pos.y += dt * 0.15;
      const scale = 1.0 - p * 0.18;
      this._scale.set(scale, scale, scale + p * 0.38);
      this._quat.setFromAxisAngle(this._yAxis, slot.facingAngle);
      this._matrix.compose(slot.pos, this._quat, this._scale);

      this.instancedMesh.setMatrixAt(activeCount, this._matrix);
      this.alphaAttr.setX(activeCount, (1.0 - p) * (1.0 - p) * 0.78);
      this.phaseAttr.setX(activeCount, p);
      activeCount++;
    }

    this.instancedMesh.count = activeCount;
    this.instancedMesh.visible = activeCount > 0;
    if (activeCount > 0) {
      this.instancedMesh.instanceMatrix.needsUpdate = true;
      this.alphaAttr.needsUpdate = true;
      this.phaseAttr.needsUpdate = true;
    }
  }
}

const SPARKLE_VERT = /* glsl */ `
  attribute float aInstOpacity;
  attribute vec3 aInstColor;

  varying vec3 vColor;
  varying float vOpacity;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    vColor = aInstColor;
    vOpacity = aInstOpacity;
    mat4 mvInst = modelViewMatrix * instanceMatrix;
    vec4 mvPos = mvInst * vec4(position, 1.0);
    vec3 nView = mat3(mvInst) * normal;
    float nLen = length(nView);
    vNormalView = nLen > 1e-5 ? (nView / nLen) : vec3(0.0, 0.0, 1.0);
    vViewDir = normalize(-mvPos.xyz + vec3(1e-5));
    gl_Position = projectionMatrix * mvPos;
  }
`;

const SPARKLE_FRAG = /* glsl */ `
  varying vec3 vColor;
  varying float vOpacity;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    if (vOpacity < 0.01) discard;
    float ndotv = clamp(abs(dot(normalize(vNormalView + vec3(1e-5)), normalize(vViewDir + vec3(1e-5)))), 0.0, 1.0);
    // Crisp crystalline diamond sparkle core + bright HDR center glint
    vec3 col = mix(vColor * 1.15, vec3(1.85, 1.95, 2.05), pow(max(1e-4, ndotv), 2.2) * 0.65);
    gl_FragColor = vec4(col, clamp(vOpacity, 0.0, 0.95));
  }
`;

interface SparkleMote {
  angle: number;
  radius: number;
  speedY: number;
  orbitSpeed: number;
  phase: number;
}

/**
 * Rising golden-cyan diamond sparkles for Kael's triumphant levelUp celebration!
 * Batched into 1 single InstancedMesh (18 draw calls -> 1 draw call, zero per-frame allocs).
 */
export class LevelUpSparkles {
  public readonly group = new THREE.Group();
  private readonly moteCount = 18;
  private readonly motes: SparkleMote[] = [];
  private readonly instancedMesh: THREE.InstancedMesh;
  private readonly opacityAttr: THREE.InstancedBufferAttribute;

  private readonly _pos = new THREE.Vector3();
  private readonly _quat = new THREE.Quaternion();
  private readonly _scale = new THREE.Vector3();
  private readonly _matrix = new THREE.Matrix4();
  private readonly _yAxis = new THREE.Vector3(0, 1, 0);

  constructor() {
    this.group.name = 'HeroLevelUpSparkles';
    const geo = new THREE.OctahedronGeometry(0.048, 0);
    geo.scale(0.65, 1.55, 0.65);

    const opacityArr = new Float32Array(this.moteCount);
    const colorArr = new Float32Array(this.moteCount * 3);
    const cyan = new THREE.Color(0x62f4ff);
    const gold = new THREE.Color(0xffe46b);

    for (let i = 0; i < this.moteCount; i++) {
      const c = i % 3 === 0 ? cyan : gold;
      colorArr[i * 3] = c.r;
      colorArr[i * 3 + 1] = c.g;
      colorArr[i * 3 + 2] = c.b;
      this.motes.push({
        angle: (i / this.moteCount) * Math.PI * 2,
        radius: 0.35 + (i % 5) * 0.14,
        speedY: 1.1 + (i % 4) * 0.35,
        orbitSpeed: 1.8 + (i % 3) * 0.5,
        phase: (i * 0.19) % 1.0,
      });
    }

    this.opacityAttr = new THREE.InstancedBufferAttribute(opacityArr, 1);
    this.opacityAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aInstOpacity', this.opacityAttr);
    geo.setAttribute('aInstColor', new THREE.InstancedBufferAttribute(colorArr, 3));

    const mat = new THREE.ShaderMaterial({
      vertexShader: SPARKLE_VERT,
      fragmentShader: SPARKLE_FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });

    this.instancedMesh = new THREE.InstancedMesh(geo, mat, this.moteCount);
    this.instancedMesh.name = 'HeroLevelUpSparklesInstanced';
    this.instancedMesh.frustumCulled = false;
    this.instancedMesh.castShadow = false;
    this.instancedMesh.receiveShadow = false;
    this.group.visible = false;
    this.group.add(this.instancedMesh);
  }

  public update(dt: number, activeIntensity: number): void {
    const show = activeIntensity > 0.01;
    this.group.visible = show;
    if (!show) return;

    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i];
      m.phase = (m.phase + dt * (0.75 + (i % 3) * 0.15)) % 1.0;
      const p = m.phase;
      const a = m.angle + p * m.orbitSpeed * Math.PI;
      const r = m.radius * (0.85 + Math.sin(p * Math.PI) * 0.35);
      const s = Math.max(0.001, Math.sin(p * Math.PI) * (0.65 + (i % 3) * 0.28) * activeIntensity);

      this._pos.set(Math.cos(a) * r, 0.15 + p * 2.15, Math.sin(a) * r);
      this._quat.setFromAxisAngle(this._yAxis, a * 2.0);
      this._scale.set(s, s, s);
      this._matrix.compose(this._pos, this._quat, this._scale);

      this.instancedMesh.setMatrixAt(i, this._matrix);
      this.opacityAttr.setX(i, Math.sin(p * Math.PI) * 0.92 * activeIntensity);
    }

    this.instancedMesh.instanceMatrix.needsUpdate = true;
    this.opacityAttr.needsUpdate = true;
  }
}
