import * as THREE from 'three';
import { sampleGroundHeight } from './TerrainMath';
import type { BotWLightingUniforms } from './ToonShaders';

// ============================================================================
// Ambient Particles (Golden Sunlit Dust Motes + Blood Moon Malice Embers)
// ============================================================================

const AMBIENT_MOTE_COUNT = 320;
const BLOOD_EMBER_COUNT = 260;
const BUTTERFLY_COUNT = 26;
const BURST_POOL_SIZE = 280;

const MOTE_VERT = /* glsl */ `
  attribute float aScale;
  attribute float aPhase;

  uniform float uTime;
  uniform vec3 uFocusPos;
  uniform vec2 uWindDir;

  varying float vAlpha;

  void main() {
    // Wrap lazily inside a 50x14x50 volume around focusPos
    vec3 boxSize = vec3(50.0, 14.0, 50.0);
    vec3 drift = vec3(
      uWindDir.x * uTime * 1.1 + sin(uTime * 0.7 + aPhase) * 1.4,
      sin(uTime * 0.9 + aPhase * 2.1) * 0.8 + uTime * 0.18,
      uWindDir.y * uTime * 1.1 + cos(uTime * 0.65 + aPhase) * 1.4
    );
    vec3 rel = mod(position + drift - uFocusPos + boxSize * 0.5, boxSize) - boxSize * 0.5;
    vec3 worldPos = uFocusPos + rel;
    worldPos.y = max(worldPos.y, uFocusPos.y + 0.5);

    vec4 mvPos = modelViewMatrix * vec4(worldPos, 1.0);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = clamp((aScale * 185.0) / max(-mvPos.z, 1.0), 2.0, 14.0);

    float twinkle = 0.55 + 0.45 * sin(uTime * 2.4 + aPhase * 5.0);
    float edgeFade = 1.0 - smoothstep(18.0, 25.0, length(rel.xz));
    vAlpha = twinkle * edgeFade * 0.82;
  }
`;

const MOTE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv);
    if (d > 0.5) discard;
    float glow = pow(1.0 - d * 2.0, 1.6);
    gl_FragColor = vec4(uColor, glow * vAlpha * uOpacity);
  }
`;

const EMBER_VERT = /* glsl */ `
  attribute float aScale;
  attribute float aPhase;

  uniform float uTime;
  uniform vec3 uFocusPos;
  uniform vec2 uWindDir;

  varying float vHeat;
  varying float vAlpha;

  void main() {
    vec3 boxSize = vec3(54.0, 18.0, 54.0);
    vec3 rise = vec3(
      uWindDir.x * uTime * 1.8 + sin(uTime * 2.2 + aPhase) * 1.6,
      uTime * (2.6 + fract(aPhase) * 1.8),
      uWindDir.y * uTime * 1.8 + cos(uTime * 1.9 + aPhase) * 1.6
    );
    vec3 rel = mod(position + rise - uFocusPos + boxSize * 0.5, boxSize) - boxSize * 0.5;
    vec3 worldPos = uFocusPos + rel;
    worldPos.y = uFocusPos.y + mod(position.y + rise.y, 18.0) - 0.5;

    vec4 mvPos = modelViewMatrix * vec4(worldPos, 1.0);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = clamp((aScale * 230.0) / max(-mvPos.z, 1.0), 2.5, 18.0);

    vHeat = 0.5 + 0.5 * sin(uTime * 5.2 + aPhase * 8.0);
    float hFade = smoothstep(0.0, 1.8, worldPos.y - uFocusPos.y) * (1.0 - smoothstep(13.0, 17.5, worldPos.y - uFocusPos.y));
    vAlpha = hFade * (0.65 + 0.35 * vHeat);
  }
`;

const EMBER_FRAG = /* glsl */ `
  uniform float uBloodMoon;
  varying float vHeat;
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv);
    if (d > 0.5) discard;
    float core = pow(1.0 - d * 2.0, 1.4);
    vec3 col = mix(vec3(0.88, 0.08, 0.22), vec3(1.0, 0.45, 0.28), vHeat * core);
    gl_FragColor = vec4(col, core * vAlpha * uBloodMoon * 0.95);
  }
`;

// ============================================================================
// Fluttering Stylized Hyrule Butterflies (GPU Wing-Flap InstancedMesh)
// ============================================================================

const BUTTERFLY_VERT = /* glsl */ `
  attribute vec3 aWingColor;
  attribute float aFlapPhase;

  uniform float uTime;

  varying vec3 vColor;

  void main() {
    vColor = aWingColor;
    vec3 pos = position;

    // Hinge left/right wing vertices around x = 0 spine
    float flap = sin(uTime * 14.5 + aFlapPhase) * 0.95;
    float s = sin(flap);
    float c = cos(flap);
    float side = sign(pos.x);
    float ax = abs(pos.x);
    pos.x = side * (ax * c);
    pos.y += ax * s;

    vec4 wp = modelMatrix * instanceMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const BUTTERFLY_FRAG = /* glsl */ `
  uniform float uBloodMoon;
  varying vec3 vColor;

  void main() {
    vec3 col = mix(vColor, vColor * vec3(0.85, 0.35, 0.45), uBloodMoon * 0.65);
    gl_FragColor = vec4(col * 1.15, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function buildButterflyGeometry(): THREE.BufferGeometry {
  // Two graceful angled butterfly wings (4 triangles)
  const positions = new Float32Array([
    // Left forewing
    0, 0, -0.02, -0.22, 0.02, 0.14, -0.18, 0.0, -0.10,
    // Left hindwing
    0, 0, -0.02, -0.15, -0.01, -0.12, -0.07, -0.01, -0.20,
    // Right forewing
    0, 0, -0.02, 0.18, 0.0, -0.10, 0.22, 0.02, 0.14,
    // Right hindwing
    0, 0, -0.02, 0.07, -0.01, -0.20, 0.15, -0.01, -0.12,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  return geo;
}

// ============================================================================
// Gameplay Burst Particle Pool (BotW Puffs, Comic Sparks, Level-Up Spirals)
// ============================================================================

interface BurstParticle {
  active: boolean;
  age: number;
  life: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  gravity: number;
  drag: number;
  startScale: number;
  endScale: number;
  rotY: number;
  rotZ: number;
  spin: number;
  color: THREE.Color;
  spiralSpeed: number;
  spiralCenterX: number;
  spiralCenterZ: number;
  spiralRadius: number;
}

interface ButterflyAgent {
  anchorX: number;
  anchorZ: number;
  orbitR: number;
  speed: number;
  phase: number;
  heightOffset: number;
}

export class WorldParticles {
  readonly group = new THREE.Group();
  private readonly scene: THREE.Scene;
  private readonly lighting: BotWLightingUniforms;

  private readonly motePoints: THREE.Points;
  private readonly moteMat: THREE.ShaderMaterial;
  private readonly emberPoints: THREE.Points;
  private readonly emberMat: THREE.ShaderMaterial;

  private readonly butterflyMesh: THREE.InstancedMesh;
  private readonly butterflyMat: THREE.ShaderMaterial;
  private readonly butterflies: ButterflyAgent[] = [];

  private readonly burstMesh: THREE.InstancedMesh;
  private readonly burstMat: THREE.MeshBasicMaterial;
  private readonly burstPool: BurstParticle[] = [];
  private burstCursor = 0;

  private readonly uFocusPos = { value: new THREE.Vector3(0, 0, 0) };
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();

  constructor(scene: THREE.Scene, lighting: BotWLightingUniforms) {
    this.scene = scene;
    this.lighting = lighting;
    this.group.name = 'WorldParticles';

    // 1. Floating Golden Sunlit Dust Motes
    const moteGeo = new THREE.BufferGeometry();
    const motePos = new Float32Array(AMBIENT_MOTE_COUNT * 3);
    const moteScales = new Float32Array(AMBIENT_MOTE_COUNT);
    const motePhases = new Float32Array(AMBIENT_MOTE_COUNT);
    for (let i = 0; i < AMBIENT_MOTE_COUNT; i++) {
      motePos[i * 3 + 0] = (Math.random() - 0.5) * 50;
      motePos[i * 3 + 1] = Math.random() * 14;
      motePos[i * 3 + 2] = (Math.random() - 0.5) * 50;
      moteScales[i] = 0.55 + Math.random() * 1.15;
      motePhases[i] = Math.random() * Math.PI * 2;
    }
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
    moteGeo.setAttribute('aScale', new THREE.BufferAttribute(moteScales, 1));
    moteGeo.setAttribute('aPhase', new THREE.BufferAttribute(motePhases, 1));

    this.moteMat = new THREE.ShaderMaterial({
      vertexShader: MOTE_VERT,
      fragmentShader: MOTE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: lighting.uTime,
        uFocusPos: this.uFocusPos,
        uWindDir: lighting.uWindDir,
        uColor: { value: new THREE.Color('#fff1b3') },
        uOpacity: { value: 0.9 },
      },
    });
    this.motePoints = new THREE.Points(moteGeo, this.moteMat);
    this.motePoints.frustumCulled = false;
    this.group.add(this.motePoints);

    // 2. Rising Blood Moon Crimson Ash & Malice Embers
    const emberGeo = new THREE.BufferGeometry();
    const emberPos = new Float32Array(BLOOD_EMBER_COUNT * 3);
    const emberScales = new Float32Array(BLOOD_EMBER_COUNT);
    const emberPhases = new Float32Array(BLOOD_EMBER_COUNT);
    for (let i = 0; i < BLOOD_EMBER_COUNT; i++) {
      emberPos[i * 3 + 0] = (Math.random() - 0.5) * 54;
      emberPos[i * 3 + 1] = Math.random() * 18;
      emberPos[i * 3 + 2] = (Math.random() - 0.5) * 54;
      emberScales[i] = 0.7 + Math.random() * 1.4;
      emberPhases[i] = Math.random() * Math.PI * 2;
    }
    emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPos, 3));
    emberGeo.setAttribute('aScale', new THREE.BufferAttribute(emberScales, 1));
    emberGeo.setAttribute('aPhase', new THREE.BufferAttribute(emberPhases, 1));

    this.emberMat = new THREE.ShaderMaterial({
      vertexShader: EMBER_VERT,
      fragmentShader: EMBER_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: lighting.uTime,
        uFocusPos: this.uFocusPos,
        uWindDir: lighting.uWindDir,
        uBloodMoon: lighting.uBloodMoon,
      },
    });
    this.emberPoints = new THREE.Points(emberGeo, this.emberMat);
    this.emberPoints.frustumCulled = false;
    this.group.add(this.emberPoints);

    // 3. Stylized Hyrule Butterflies
    const bGeo = buildButterflyGeometry();
    const bColors = new Float32Array(BUTTERFLY_COUNT * 3);
    const bPhases = new Float32Array(BUTTERFLY_COUNT);
    const bPalette = [
      new THREE.Color('#ff9d2e'), // Sunset Monarch
      new THREE.Color('#5be0ff'), // Winterwing Cyan
      new THREE.Color('#ffe552'), // Electric Darner Gold
      new THREE.Color('#ff7b9c'), // Meadow Coral
    ];

    for (let i = 0; i < BUTTERFLY_COUNT; i++) {
      const a = (i / BUTTERFLY_COUNT) * Math.PI * 2;
      const dist = 5 + (i % 7) * 4.5;
      this.butterflies.push({
        anchorX: Math.cos(a) * dist,
        anchorZ: Math.sin(a) * dist,
        orbitR: 2.2 + (i % 4) * 1.3,
        speed: 0.65 + (i % 5) * 0.16,
        phase: i * 1.37,
        heightOffset: 1.0 + (i % 4) * 0.45,
      });
      const col = bPalette[i % bPalette.length];
      bColors[i * 3 + 0] = col.r;
      bColors[i * 3 + 1] = col.g;
      bColors[i * 3 + 2] = col.b;
      bPhases[i] = i * 2.13;
    }
    bGeo.setAttribute('aWingColor', new THREE.InstancedBufferAttribute(bColors, 3));
    bGeo.setAttribute('aFlapPhase', new THREE.InstancedBufferAttribute(bPhases, 1));

    this.butterflyMat = new THREE.ShaderMaterial({
      vertexShader: BUTTERFLY_VERT,
      fragmentShader: BUTTERFLY_FRAG,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: lighting.uTime,
        uBloodMoon: lighting.uBloodMoon,
      },
    });
    this.butterflyMesh = new THREE.InstancedMesh(bGeo, this.butterflyMat, BUTTERFLY_COUNT);
    this.butterflyMesh.frustumCulled = false;
    this.group.add(this.butterflyMesh);

    // 4. Gameplay Burst Particle Pool (BotW Puffs, Sparks, Level-Up Spirals)
    const burstGeo = new THREE.IcosahedronGeometry(0.28, 0);
    this.burstMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.94,
    });
    this.burstMesh = new THREE.InstancedMesh(burstGeo, this.burstMat, BURST_POOL_SIZE);
    this.burstMesh.frustumCulled = false;
    this.burstMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < BURST_POOL_SIZE; i++) {
      this.burstPool.push({
        active: false,
        age: 0,
        life: 0.5,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        gravity: 0,
        drag: 0.95,
        startScale: 1,
        endScale: 0,
        rotY: 0,
        rotZ: 0,
        spin: 0,
        color: new THREE.Color('#ffffff'),
        spiralSpeed: 0,
        spiralCenterX: 0,
        spiralCenterZ: 0,
        spiralRadius: 0,
      });
      this.burstMesh.setMatrixAt(i, zeroMat);
      this.burstMesh.setColorAt(i, this.tmpColor.set('#ffffff'));
    }
    this.burstMesh.instanceMatrix.needsUpdate = true;
    if (this.burstMesh.instanceColor) this.burstMesh.instanceColor.needsUpdate = true;
    this.group.add(this.burstMesh);

    this.scene.add(this.group);
  }

  private allocParticle(): BurstParticle {
    const p = this.burstPool[this.burstCursor];
    this.burstCursor = (this.burstCursor + 1) % BURST_POOL_SIZE;
    p.active = true;
    p.age = 0;
    p.spiralSpeed = 0;
    return p;
  }

  spawnFootstepDust(pos: THREE.Vector3): void {
    for (let i = 0; i < 4; i++) {
      const p = this.allocParticle();
      const angle = Math.random() * Math.PI * 2;
      const spd = 0.6 + Math.random() * 1.1;
      p.life = 0.34 + Math.random() * 0.2;
      p.pos.set(pos.x + (Math.random() - 0.5) * 0.25, pos.y + 0.12, pos.z + (Math.random() - 0.5) * 0.25);
      p.vel.set(Math.cos(angle) * spd, 0.75 + Math.random() * 0.6, Math.sin(angle) * spd);
      p.gravity = -0.8;
      p.drag = 0.91;
      p.startScale = 0.45 + Math.random() * 0.35;
      p.endScale = 0.02;
      p.rotY = Math.random() * Math.PI * 2;
      p.rotZ = Math.random() * Math.PI * 2;
      p.spin = (Math.random() - 0.5) * 5;
      p.color.set(i % 2 === 0 ? '#f4ebd4' : '#d5e6b8');
    }
  }

  spawnHitSparks(pos: THREE.Vector3, color = 0xffe46b): void {
    const baseCol = this.tmpColor.setHex(color);
    for (let i = 0; i < 8; i++) {
      const p = this.allocParticle();
      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.25) * Math.PI * 0.6;
      const spd = 3.2 + Math.random() * 4.4;
      p.life = 0.24 + Math.random() * 0.18;
      p.pos.set(pos.x, pos.y + 0.4, pos.z);
      p.vel.set(
        Math.cos(theta) * Math.cos(phi) * spd,
        Math.sin(phi) * spd + 1.8,
        Math.sin(theta) * Math.cos(phi) * spd,
      );
      p.gravity = -8.5;
      p.drag = 0.92;
      p.startScale = i < 2 ? 0.85 : 0.45 + Math.random() * 0.32;
      p.endScale = 0.01;
      p.rotY = Math.random() * Math.PI * 2;
      p.rotZ = Math.random() * Math.PI * 2;
      p.spin = (Math.random() - 0.5) * 12;
      p.color.copy(i % 3 === 0 ? new THREE.Color('#ffffff') : baseCol);
    }
  }

  /**
   * Iconic BotW monster death cloud: billowing violet-tinted / colored cel smoke puffs
   * accompanied by bright comic pop sparks bursting outward!
   */
  spawnDeathPoof(pos: THREE.Vector3, color = 0xa96dff): void {
    const tintCol = this.tmpColor.setHex(color);

    // 7 billowing cel smoke puffs
    for (let i = 0; i < 7; i++) {
      const p = this.allocParticle();
      const angle = (i / 7) * Math.PI * 2 + Math.random() * 0.5;
      const spd = 1.4 + Math.random() * 2.2;
      p.life = 0.48 + Math.random() * 0.24;
      p.pos.set(
        pos.x + Math.cos(angle) * 0.25,
        pos.y + 0.5 + Math.random() * 0.35,
        pos.z + Math.sin(angle) * 0.25,
      );
      p.vel.set(Math.cos(angle) * spd, 1.4 + Math.random() * 1.8, Math.sin(angle) * spd);
      p.gravity = 0.4;
      p.drag = 0.90;
      p.startScale = 1.15 + Math.random() * 0.65;
      p.endScale = 0.02;
      p.rotY = Math.random() * Math.PI * 2;
      p.rotZ = Math.random() * Math.PI * 2;
      p.spin = (Math.random() - 0.5) * 4.5;
      p.color.set('#3d2557').lerp(tintCol, 0.55 + Math.random() * 0.3);
    }

    // 5 crisp bright BotW pop-stars flying out of the cloud
    for (let i = 0; i < 5; i++) {
      const p = this.allocParticle();
      const angle = (i / 5) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 3.8 + Math.random() * 2.8;
      p.life = 0.38 + Math.random() * 0.16;
      p.pos.set(pos.x, pos.y + 0.65, pos.z);
      p.vel.set(Math.cos(angle) * spd, 3.0 + Math.random() * 2.2, Math.sin(angle) * spd);
      p.gravity = -6.5;
      p.drag = 0.94;
      p.startScale = 0.58;
      p.endScale = 0.01;
      p.rotY = Math.random() * Math.PI * 2;
      p.rotZ = Math.random() * Math.PI * 2;
      p.spin = 10;
      p.color.set(i % 2 === 0 ? '#fff6a8' : '#7ef2ff');
    }
  }

  /**
   * Radiant golden-cyan Sheikah ascending light spiral for Hero Level-Up!
   */
  spawnLevelUpBurst(pos: THREE.Vector3): void {
    for (let i = 0; i < 24; i++) {
      const p = this.allocParticle();
      const angle = (i / 24) * Math.PI * 2;
      const isCyan = i % 3 === 0;
      p.life = 0.85 + Math.random() * 0.38;
      p.spiralCenterX = pos.x;
      p.spiralCenterZ = pos.z;
      p.spiralRadius = 1.0 + (i % 4) * 0.45;
      p.spiralSpeed = isCyan ? -5.8 : 5.4;
      p.rotY = angle;
      p.pos.set(
        pos.x + Math.cos(angle) * p.spiralRadius,
        pos.y + 0.25 + (i % 5) * 0.15,
        pos.z + Math.sin(angle) * p.spiralRadius,
      );
      p.vel.set(0, 3.6 + Math.random() * 2.4, 0);
      p.gravity = 0.6;
      p.drag = 0.98;
      p.startScale = isCyan ? 0.72 : 0.92;
      p.endScale = 0.02;
      p.rotZ = Math.random() * Math.PI;
      p.spin = 8;
      p.color.set(isCyan ? '#5cf2ff' : i % 2 === 0 ? '#ffe66d' : '#fff8d4');
    }
  }

  update(dt: number, elapsed: number, focusPos: THREE.Vector3): void {
    const safeDt = Math.min(dt, 0.05);
    this.uFocusPos.value.copy(focusPos);

    // Dim golden daytime pollen slightly during Blood Moon
    const bm = this.lighting.uBloodMoon.value;
    this.moteMat.uniforms.uOpacity.value = THREE.MathUtils.lerp(0.92, 0.22, bm);

    // 1. Update Fluttering Hyrule Butterflies smoothly around focus area
    for (let i = 0; i < BUTTERFLY_COUNT; i++) {
      const b = this.butterflies[i];
      // Keep butterflies orbiting lazily within ~32 units of player
      let dx = b.anchorX - focusPos.x;
      let dz = b.anchorZ - focusPos.z;
      if (dx * dx + dz * dz > 36 * 36) {
        const angle = b.phase + elapsed * 0.1;
        b.anchorX = focusPos.x + Math.cos(angle) * 20;
        b.anchorZ = focusPos.z + Math.sin(angle) * 20;
      }

      const t = elapsed * b.speed + b.phase;
      const x = b.anchorX + Math.cos(t) * b.orbitR + Math.sin(t * 2.1) * 0.65;
      const z = b.anchorZ + Math.sin(t * 0.85) * b.orbitR + Math.cos(t * 1.7) * 0.65;
      const groundY = sampleGroundHeight(x, z);
      const y = groundY + b.heightOffset + Math.sin(t * 2.8) * 0.35;

      // Face along instantaneous tangent direction
      const vx = -Math.sin(t) * b.orbitR * b.speed;
      const vz = Math.cos(t * 0.85) * b.orbitR * b.speed * 0.85;
      const yaw = Math.atan2(vx, vz);

      this.dummy.position.set(x, y, z);
      this.dummy.rotation.set(0.18, yaw, Math.sin(t * 3.0) * 0.22);
      this.dummy.scale.setScalar(1.1);
      this.dummy.updateMatrix();
      this.butterflyMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.butterflyMesh.instanceMatrix.needsUpdate = true;

    // 2. Update Pooled Gameplay Burst Particles
    let anyDirty = false;
    for (let i = 0; i < BURST_POOL_SIZE; i++) {
      const p = this.burstPool[i];
      if (!p.active) continue;

      anyDirty = true;
      p.age += safeDt;
      if (p.age >= p.life) {
        p.active = false;
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.setScalar(0);
        this.dummy.updateMatrix();
        this.burstMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      const norm = p.age / p.life;
      const damp = Math.pow(p.drag, safeDt * 60);

      if (p.spiralSpeed !== 0) {
        p.rotY += p.spiralSpeed * safeDt;
        const r = p.spiralRadius * (1.0 - norm * 0.35);
        p.pos.x = p.spiralCenterX + Math.cos(p.rotY) * r;
        p.pos.z = p.spiralCenterZ + Math.sin(p.rotY) * r;
        p.pos.y += p.vel.y * safeDt;
        p.vel.y += p.gravity * safeDt;
      } else {
        p.vel.y += p.gravity * safeDt;
        p.vel.multiplyScalar(damp);
        p.pos.addScaledVector(p.vel, safeDt);
      }

      p.rotZ += p.spin * safeDt;

      // Snappy BotW pop-in then smooth shrink-out
      const pop = norm < 0.14 ? norm / 0.14 : 1.0 - (norm - 0.14) / 0.86;
      const scale = THREE.MathUtils.lerp(p.endScale, p.startScale, Math.max(0, pop));

      this.dummy.position.copy(p.pos);
      this.dummy.rotation.set(p.rotZ * 0.5, p.rotY, p.rotZ);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      this.burstMesh.setMatrixAt(i, this.dummy.matrix);
      this.burstMesh.setColorAt(i, p.color);
    }

    if (anyDirty) {
      this.burstMesh.instanceMatrix.needsUpdate = true;
      if (this.burstMesh.instanceColor) this.burstMesh.instanceColor.needsUpdate = true;
    }
  }

  dispose(): void {
    this.motePoints.geometry.dispose();
    this.moteMat.dispose();
    this.emberPoints.geometry.dispose();
    this.emberMat.dispose();
    this.butterflyMesh.geometry.dispose();
    this.butterflyMat.dispose();
    this.burstMesh.geometry.dispose();
    this.burstMat.dispose();
    this.scene.remove(this.group);
  }
}
