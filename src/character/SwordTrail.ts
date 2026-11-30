import * as THREE from 'three';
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
  varying vec2 vUv;
  varying float vAlpha;

  void main() {
    // vUv.y: 0 = hilt edge, 1 = glowing blade tip edge
    // vUv.x: 0 = head (fresh), 1 = tail (old)
    vec4 n = texture2D(uNoiseTex, vec2(vUv.x * 2.2, vUv.y * 1.4));
    float brush = smoothstep(0.24, 0.84, n.g * 0.65 + n.b * 0.35);

    float edgeFade = smoothstep(0.0, 0.14, vUv.y) * smoothstep(1.0, 0.90, vUv.y);
    float tailFade = pow(max(0.0001, 1.0 - vUv.x), 1.35);
    float alpha = vAlpha * tailFade * edgeFade * (0.45 + 0.55 * brush);
    if (alpha < 0.01) discard;

    // 3-value ink-capped BotW slash ribbon: dark indigo border -> gold/cyan body -> HDR tip
    vec3 inkCol = vec3(0.04, 0.07, 0.16);
    vec3 goldCol = vec3(1.0, 0.84, 0.36);
    vec3 cyanCol = vec3(0.28, 1.35, 1.85);
    vec3 hotCore = vec3(2.2, 2.3, 2.1);

    float inkMask = 1.0 - smoothstep(0.10, 0.28, vUv.y);
    vec3 bodyCol = mix(goldCol, cyanCol, smoothstep(0.22, 0.72, vUv.y));
    vec3 col = mix(bodyCol, inkCol, inkMask * 0.85);
    float tipHot = smoothstep(0.74, 0.96, vUv.y) * smoothstep(0.60, 0.0, vUv.x);
    col = mix(col, hotCore, tipHot * 0.82);

    gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(3.2)), clamp(alpha * 0.90, 0.0, 0.94));
  }
`;

/**
 * 3D Catmull-Rom smoothed glowing ribbon sword trail for slash1, slash2, and spinAttack.
 * Lives in hero-root's parent (world space) or attaches cleanly in world coordinates.
 */
export class SwordTrail {
  public readonly mesh: THREE.Mesh;
  private readonly samples: TrailSample[] = [];
  private readonly maxRawSamples = 14;
  private readonly subdivSteps = 3;
  private readonly maxLifetime = 0.24;

  private readonly maxRibbonVerts: number;
  private readonly positions: Float32Array;
  private readonly uvs: Float32Array;
  private readonly alphas: Float32Array;
  private readonly geometry: THREE.BufferGeometry;

  private readonly _baseCurvePts: THREE.Vector3[] = [];
  private readonly _tipCurvePts: THREE.Vector3[] = [];
  private readonly _tmpBase = new THREE.Vector3();
  private readonly _tmpTip = new THREE.Vector3();

  constructor() {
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

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(this.uvs, 2));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1));
    this.geometry.setIndex(indices);
    this.geometry.setDrawRange(0, 0);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uNoiseTex: { value: getSharedVfxAtlas().noise },
      },
      vertexShader: TRAIL_VERT,
      fragmentShader: TRAIL_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    this.mesh = new THREE.Mesh(this.geometry, mat);
    this.mesh.frustumCulled = false;
    this.mesh.name = 'HeroSwordTrail';
    this.mesh.renderOrder = 10;
  }

  public clear(): void {
    this.samples.length = 0;
    this.geometry.setDrawRange(0, 0);
  }

  public update(
    dt: number,
    baseLocalToTrail: THREE.Vector3,
    tipLocalToTrail: THREE.Vector3,
    emitStrength: number
  ): void {
    // Age existing samples
    for (let i = this.samples.length - 1; i >= 0; i--) {
      this.samples[i].age += dt;
      if (this.samples[i].age >= this.maxLifetime) {
        this.samples.splice(i, 1);
      }
    }

    // Add fresh sample when sword trail is active
    if (emitStrength > 0.02) {
      const last = this.samples[0];
      const movedEnough =
        !last ||
        last.tip.distanceToSquared(tipLocalToTrail) > 0.0012 ||
        last.age > 0.014;
      if (movedEnough) {
        this.samples.unshift({
          base: baseLocalToTrail.clone(),
          tip: tipLocalToTrail.clone(),
          age: 0,
          strength: emitStrength,
        });
        if (this.samples.length > this.maxRawSamples) {
          this.samples.pop();
        }
      }
    }

    if (this.samples.length < 2) {
      this.geometry.setDrawRange(0, 0);
      return;
    }

    // Catmull-Rom smooth interpolation across raw samples so rapid slashes form silky arcs
    this._baseCurvePts.length = 0;
    this._tipCurvePts.length = 0;
    const count = this.samples.length;

    const totalOut = (count - 1) * this.subdivSteps + 1;
    let vIdx = 0;

    for (let seg = 0; seg < count - 1; seg++) {
      const s0 = this.samples[Math.max(0, seg - 1)];
      const s1 = this.samples[seg];
      const s2 = this.samples[seg + 1];
      const s3 = this.samples[Math.min(count - 1, seg + 2)];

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
  varying vec3 vNormalView;
  varying vec3 vViewDir;
  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const DASH_GHOST_FRAG = /* glsl */ `
  uniform float uOpacity;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    vec3 N = normalize(vNormalView + vec3(1e-5));
    vec3 V = normalize(vViewDir + vec3(1e-5));
    float fresnel = pow(max(0.0001, 1.0 - max(dot(N, V), 0.0)), 1.6);
    vec3 col = mix(vec3(0.18, 0.95, 1.45), vec3(0.95, 2.15, 2.45), fresnel);
    float alpha = clamp((0.25 + 0.75 * fresnel) * uOpacity, 0.0, 0.90);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

interface AfterimageSlot {
  group: THREE.Group;
  material: THREE.ShaderMaterial;
  age: number;
  maxAge: number;
  active: boolean;
}

/**
 * Glowing Fresnel-rimmed cyan Sheikah wind-step afterimages that trail behind Kael during dash!
 */
export class DashAfterimageSystem {
  public readonly group = new THREE.Group();
  private readonly slots: AfterimageSlot[] = [];
  private spawnAccum = 0;

  constructor() {
    this.group.name = 'HeroDashAfterimages';

    // Build 5 stylized streamlined Fresnel silhouette ghosts
    const torsoGeo = new THREE.CapsuleGeometry(0.16, 0.42, 6, 10);
    const headGeo = new THREE.SphereGeometry(0.135, 10, 8);
    const scarfGeo = new THREE.ConeGeometry(0.1, 0.62, 6);
    scarfGeo.rotateX(-Math.PI * 0.42);
    const windRingGeo = new THREE.TorusGeometry(0.34, 0.022, 6, 20);
    windRingGeo.rotateX(Math.PI * 0.5);

    for (let i = 0; i < 5; i++) {
      const mat = new THREE.ShaderMaterial({
        uniforms: { uOpacity: { value: 0 } },
        vertexShader: DASH_GHOST_VERT,
        fragmentShader: DASH_GHOST_FRAG,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });

      const g = new THREE.Group();
      const torso = new THREE.Mesh(torsoGeo, mat);
      torso.position.set(0, 0.92, 0.08);
      torso.rotation.x = 0.52;
      g.add(torso);

      const head = new THREE.Mesh(headGeo, mat);
      head.position.set(0, 1.32, 0.25);
      g.add(head);

      const scarf = new THREE.Mesh(scarfGeo, mat);
      scarf.position.set(0, 1.15, -0.22);
      g.add(scarf);

      const ring = new THREE.Mesh(windRingGeo, mat);
      ring.position.set(0, 0.85, 0);
      ring.rotation.x = Math.PI * 0.48;
      g.add(ring);

      g.visible = false;
      this.group.add(g);
      this.slots.push({ group: g, material: mat, age: 0, maxAge: 0.26, active: false });
    }
  }

  public update(
    dt: number,
    isDashing: boolean,
    heroLocalOffset: THREE.Vector3,
    heroVelocityLocal: THREE.Vector3,
    facingAngle: number
  ): void {
    for (const slot of this.slots) {
      if (!slot.active) continue;
      slot.age += dt;
      if (slot.age >= slot.maxAge) {
        slot.active = false;
        slot.group.visible = false;
        continue;
      }
      const p = slot.age / slot.maxAge;
      slot.group.position.addScaledVector(heroVelocityLocal, -dt);
      slot.group.position.y += dt * 0.15;
      const scale = 1.0 - p * 0.18;
      slot.group.scale.set(scale, scale, scale + p * 0.38);
      slot.material.uniforms.uOpacity.value = (1.0 - p) * (1.0 - p) * 0.72;
    }

    if (isDashing) {
      this.spawnAccum += dt;
      if (this.spawnAccum >= 0.045) {
        this.spawnAccum = 0;
        const free = this.slots.find((s) => !s.active) ?? this.slots.reduce((a, b) => (a.age > b.age ? a : b));
        free.active = true;
        free.age = 0;
        free.group.visible = true;
        free.group.position.copy(heroLocalOffset);
        free.group.rotation.set(0, facingAngle, 0);
        free.group.scale.set(1, 1, 1);
        free.material.uniforms.uOpacity.value = 0.72;
      }
    } else {
      this.spawnAccum = 0.05;
    }
  }
}

interface SparkleMote {
  mesh: THREE.Mesh;
  angle: number;
  radius: number;
  speedY: number;
  orbitSpeed: number;
  phase: number;
  life: number;
  maxLife: number;
}

/**
 * Rising golden-cyan diamond sparkles for Kael's triumphant levelUp celebration!
 */
export class LevelUpSparkles {
  public readonly group = new THREE.Group();
  private readonly motes: SparkleMote[] = [];

  constructor() {
    this.group.name = 'HeroLevelUpSparkles';
    const geo = new THREE.OctahedronGeometry(0.048, 0);
    geo.scale(0.65, 1.55, 0.65);

    for (let i = 0; i < 18; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 3 === 0 ? 0x62f4ff : 0xffe46b,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.motes.push({
        mesh,
        angle: (i / 18) * Math.PI * 2,
        radius: 0.35 + (i % 5) * 0.14,
        speedY: 1.1 + (i % 4) * 0.35,
        orbitSpeed: 1.8 + (i % 3) * 0.5,
        phase: (i * 0.19) % 1.0,
        life: 0,
        maxLife: 1.0,
      });
    }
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
      m.mesh.visible = true;
      m.mesh.position.set(Math.cos(a) * r, 0.15 + p * 2.15, Math.sin(a) * r);
      m.mesh.rotation.y = a * 2.0;
      const s = Math.sin(p * Math.PI) * (0.65 + (i % 3) * 0.28) * activeIntensity;
      m.mesh.scale.setScalar(Math.max(0.001, s));
      (m.mesh.material as THREE.MeshBasicMaterial).opacity = Math.sin(p * Math.PI) * 0.92 * activeIntensity;
    }
  }
}
