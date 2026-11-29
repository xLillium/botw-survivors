import * as THREE from 'three';
import { rng } from '../utils/rng';

interface TransientEffect {
  object: THREE.Object3D;
  age: number;
  maxAge: number;
  update: (t: number, dt: number) => void;
  dispose: () => void;
}

/**
 * Creates a NaN/Inf-safe linear HDR THREE.Color for selective pmndrs Bloom
 * (`luminanceThreshold: 1.05`). Values > 1.25 bloom softly without blowing out.
 */
function createHdrColor(hex: number, boost: number): THREE.Color {
  const safeBoost = Number.isFinite(boost) ? Math.max(0, Math.min(3.2, boost)) : 1.0;
  const c = new THREE.Color(hex).multiplyScalar(safeBoost);
  c.r = Number.isFinite(c.r) ? Math.max(0, Math.min(3.6, c.r)) : 0;
  c.g = Number.isFinite(c.g) ? Math.max(0, Math.min(3.6, c.g)) : 0;
  c.b = Number.isFinite(c.b) ? Math.max(0, Math.min(3.6, c.b)) : 0;
  return c;
}

const SLASH_ARC_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SLASH_ARC_FRAG = /* glsl */ `
  uniform vec3 uFillColor;
  uniform vec3 uEdgeColor;
  uniform float uOpacity;
  varying vec2 vUv;

  void main() {
    // vUv.x: 0..1 along crescent arc, vUv.y: 0=inner edge (near hero) -> 1=outer cutting blade edge
    float tipFade = smoothstep(0.0, 0.14, vUv.x) * (1.0 - smoothstep(0.86, 1.0, vUv.x));
    float innerWash = smoothstep(0.0, 0.62, vUv.y) * 0.22;
    float outerEdge = smoothstep(0.76, 0.94, vUv.y);
    float hotRim = smoothstep(0.88, 0.99, vUv.y);

    // Translucent interior wash stays low-alpha so Link's silhouette reads clearly inside slashes;
    // razor-thin outer blade edge carries crisp HDR punch (> 1.35) for selective bloom.
    vec3 col = mix(uFillColor, uEdgeColor, outerEdge);
    col += uEdgeColor * (0.38 * hotRim);
    col = clamp(col, vec3(0.0), vec3(3.5));

    float alpha = (innerWash + outerEdge * 0.72) * tipFade * clamp(uOpacity, 0.0, 1.0);
    alpha = clamp(alpha, 0.0, 0.92);
    if (alpha < 0.01) discard;

    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function createSlashArcMaterial(
  fillHex: number,
  edgeHex: number,
  edgeBoost: number,
  opacity: number,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uFillColor: { value: createHdrColor(fillHex, 0.78) },
      uEdgeColor: { value: createHdrColor(edgeHex, edgeBoost) },
      uOpacity: { value: opacity },
    },
    vertexShader: SLASH_ARC_VERT,
    fragmentShader: SLASH_ARC_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
}

/**
 * Shared cel-shaded 3D geometry factories and transient VFX controller for all
 * 6 BotW auto-weapons and their evolutions.
 */
export class WeaponVFX {
  private readonly scene: THREE.Scene;
  private effects: TransientEffect[] = [];

  // Shared reusable geometries
  public readonly slashArcGeo: THREE.BufferGeometry;
  public readonly spinRingGeo: THREE.BufferGeometry;
  public readonly waveBladeGeo: THREE.BufferGeometry;
  public readonly waveRimGeo: THREE.BufferGeometry;
  public readonly sphereGeo: THREE.SphereGeometry;
  public readonly ringGeo: THREE.RingGeometry;
  public readonly thinRingGeo: THREE.RingGeometry;
  public readonly octaGeo: THREE.OctahedronGeometry;
  public readonly boxGeo: THREE.BoxGeometry;
  public readonly cylinderGeo: THREE.CylinderGeometry;
  public readonly coneOpenGeo: THREE.CylinderGeometry;
  public readonly leafGeo: THREE.BufferGeometry;
  public readonly orbiterTrailGeo: THREE.BufferGeometry;

  // Shared materials for active projectiles
  public readonly mats: {
    cyanGlow: THREE.MeshBasicMaterial;
    goldGlow: THREE.MeshBasicMaterial;
    emeraldGlow: THREE.MeshBasicMaterial;
    whiteGlow: THREE.MeshBasicMaterial;
    waveFillGold: THREE.MeshBasicMaterial;
    waveFillCyan: THREE.MeshBasicMaterial;
    bombShell: THREE.MeshBasicMaterial;
    bombCage: THREE.MeshBasicMaterial;
    goldCore: THREE.MeshBasicMaterial;
    boomerangEdge: THREE.MeshBasicMaterial;
    boomerangRune: THREE.MeshBasicMaterial;
    chakramEdge: THREE.MeshBasicMaterial;
    orbiterShield: THREE.MeshBasicMaterial;
    orbiterTrim: THREE.MeshBasicMaterial;
    leafGreen: THREE.MeshBasicMaterial;
    leafMint: THREE.MeshBasicMaterial;
  };

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    this.slashArcGeo = createCrescentRibbonGeometry(1.0, 0.48, Math.PI * 0.88, 22);
    this.spinRingGeo = createCrescentRibbonGeometry(1.0, 0.66, Math.PI * 1.98, 36);
    this.waveBladeGeo = createCrescentRibbonGeometry(1.0, 0.56, Math.PI * 0.72, 18);
    this.waveRimGeo = createCrescentRibbonGeometry(1.03, 0.86, Math.PI * 0.72, 18);
    this.orbiterTrailGeo = createCrescentRibbonGeometry(1.0, 0.78, Math.PI * 0.38, 12);

    this.sphereGeo = new THREE.SphereGeometry(1, 14, 10);
    this.ringGeo = new THREE.RingGeometry(0.84, 1.0, 28);
    this.ringGeo.rotateX(-Math.PI / 2);
    this.thinRingGeo = new THREE.RingGeometry(0.90, 1.0, 32);
    this.thinRingGeo.rotateX(-Math.PI / 2);

    this.octaGeo = new THREE.OctahedronGeometry(1, 0);
    this.boxGeo = new THREE.BoxGeometry(1, 1, 1);
    this.cylinderGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
    this.coneOpenGeo = new THREE.CylinderGeometry(1.0, 0.24, 1.0, 16, 1, true);
    this.leafGeo = createKorokLeafGeometry();

    this.mats = {
      cyanGlow: new THREE.MeshBasicMaterial({
        color: createHdrColor(0x3ed8ff, 1.55),
        transparent: true,
        opacity: 0.76,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      }),
      goldGlow: new THREE.MeshBasicMaterial({
        color: createHdrColor(0xffdc4d, 1.65),
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      }),
      emeraldGlow: new THREE.MeshBasicMaterial({
        color: createHdrColor(0x4ef2a6, 1.50),
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      }),
      whiteGlow: new THREE.MeshBasicMaterial({
        color: createHdrColor(0xeefbff, 1.75),
        transparent: true,
        opacity: 0.86,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      }),
      waveFillGold: new THREE.MeshBasicMaterial({
        color: createHdrColor(0xffd24a, 0.82),
        transparent: true,
        opacity: 0.30,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      waveFillCyan: new THREE.MeshBasicMaterial({
        color: createHdrColor(0x36c8ff, 0.82),
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      bombShell: new THREE.MeshBasicMaterial({ color: 0x0f6eb8 }),
      bombCage: new THREE.MeshBasicMaterial({
        color: createHdrColor(0x52ecff, 1.85),
        wireframe: true,
        toneMapped: false,
      }),
      goldCore: new THREE.MeshBasicMaterial({
        color: createHdrColor(0xffd23f, 1.60),
        toneMapped: false,
      }),
      boomerangEdge: new THREE.MeshBasicMaterial({ color: 0x3ad68c }),
      boomerangRune: new THREE.MeshBasicMaterial({
        color: createHdrColor(0x38e4ff, 1.65),
        toneMapped: false,
      }),
      chakramEdge: new THREE.MeshBasicMaterial({
        color: createHdrColor(0x62ffd0, 1.55),
        toneMapped: false,
      }),
      orbiterShield: new THREE.MeshBasicMaterial({
        color: 0x2ec2eb,
        transparent: true,
        opacity: 0.76,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      orbiterTrim: new THREE.MeshBasicMaterial({
        color: createHdrColor(0xffd447, 1.55),
        toneMapped: false,
      }),
      leafGreen: new THREE.MeshBasicMaterial({
        color: 0x4fd469,
        side: THREE.DoubleSide,
      }),
      leafMint: new THREE.MeshBasicMaterial({
        color: 0x7ee8c9,
        side: THREE.DoubleSide,
      }),
    };
  }

  /** Spawns a sweeping cel-shaded Broadsword crescent slash arc with translucent interior and HDR outer edge. */
  public spawnSwordSlash(
    origin: THREE.Vector3,
    angle: number,
    radius: number,
    evolved: boolean,
    isSpin: boolean,
    reverseSweep: boolean,
  ): void {
    const group = new THREE.Group();
    group.position.set(origin.x, origin.y + 1.05, origin.z);
    group.rotation.y = angle;

    const fillHex = evolved ? 0xffe45c : isSpin ? 0x45d8ff : 0x38c2ff;
    const edgeHex = evolved ? 0xfff08a : isSpin ? 0x8ef7ff : 0x74eeff;
    const slashMat = createSlashArcMaterial(fillHex, edgeHex, evolved ? 1.85 : 1.70, 0.92);

    const geo = isSpin ? this.spinRingGeo : this.slashArcGeo;
    const arcMesh = new THREE.Mesh(geo, slashMat);
    arcMesh.scale.set(radius, 1, radius);
    group.add(arcMesh);

    // Slight stylish diagonal slash tilt for directional swings
    if (!isSpin) {
      group.rotation.z = reverseSweep ? -0.18 : 0.18;
    }

    const startYaw = isSpin ? angle : angle + (reverseSweep ? 0.55 : -0.55);
    const sweepDelta = isSpin ? Math.PI * 1.45 : (reverseSweep ? -1.1 : 1.1);

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: isSpin ? 0.30 : 0.22,
      update: (t) => {
        const ease = 1 - (1 - t) * (1 - t);
        group.rotation.y = startYaw + sweepDelta * ease;
        const s = 0.86 + ease * 0.24;
        arcMesh.scale.set(radius * s, 1, radius * s);
        slashMat.uniforms.uOpacity.value = (1 - t) * 0.92;
      },
      dispose: () => {
        slashMat.dispose();
      },
    });
  }

  /** Builds a glowing Skyward Master Blade piercing crescent wave mesh (translucent fill + crisp HDR edge). */
  public createSkywardWaveMesh(scale: number): THREE.Group {
    const group = new THREE.Group();
    const gold = new THREE.Mesh(this.waveBladeGeo, this.mats.waveFillGold);
    gold.scale.set(scale, 1, scale);
    group.add(gold);

    const core = new THREE.Mesh(this.waveBladeGeo, this.mats.waveFillCyan);
    core.scale.set(scale * 0.88, 1, scale * 0.88);
    core.position.y = 0.04;
    group.add(core);

    const rim = new THREE.Mesh(this.waveRimGeo, this.mats.whiteGlow);
    rim.scale.set(scale, 1, scale);
    rim.position.y = 0.01;
    group.add(rim);
    return group;
  }

  /** Builds a spinning Sheikah Boomerang or Evolved Gale Tempest Chakram mesh. */
  public createBoomerangMesh(evolved: boolean, scale: number): THREE.Group {
    const group = new THREE.Group();
    if (!evolved) {
      // Iconic curved dual-wing Sheikah boomerang
      const arm1 = new THREE.Mesh(this.boxGeo, this.mats.boomerangEdge);
      arm1.scale.set(0.95, 0.09, 0.22);
      arm1.position.set(0.36, 0, 0.14);
      arm1.rotation.y = -0.45;
      group.add(arm1);

      const arm2 = new THREE.Mesh(this.boxGeo, this.mats.boomerangEdge);
      arm2.scale.set(0.95, 0.09, 0.22);
      arm2.position.set(-0.36, 0, 0.14);
      arm2.rotation.y = 0.45;
      group.add(arm2);

      const core = new THREE.Mesh(this.octaGeo, this.mats.boomerangRune);
      core.scale.set(0.24, 0.12, 0.24);
      group.add(core);

      const blurRing = new THREE.Mesh(this.thinRingGeo, this.mats.emeraldGlow);
      blurRing.scale.set(0.95, 1, 0.95);
      group.add(blurRing);
    } else {
      // Huge twin-spiral Gale Tempest Plasma Chakram!
      const outer = new THREE.Mesh(this.thinRingGeo, this.mats.chakramEdge);
      outer.scale.set(1.3, 1, 1.3);
      group.add(outer);

      const inner = new THREE.Mesh(this.thinRingGeo, this.mats.cyanGlow);
      inner.scale.set(0.86, 1, 0.86);
      inner.position.y = 0.04;
      group.add(inner);

      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        const fin = new THREE.Mesh(this.boxGeo, this.mats.whiteGlow);
        fin.scale.set(0.68, 0.08, 0.16);
        fin.position.set(Math.cos(a) * 1.12, 0.02, Math.sin(a) * 1.12);
        fin.rotation.y = -a + 0.5;
        group.add(fin);
      }

      const gem = new THREE.Mesh(this.octaGeo, this.mats.goldGlow);
      gem.scale.set(0.32, 0.18, 0.32);
      group.add(gem);
    }
    group.scale.setScalar(scale);
    return group;
  }

  /** Builds a glowing Sheikah Remote Bomb sphere (or Ancient Core Bomb). */
  public createBombMesh(evolved: boolean): THREE.Group {
    const group = new THREE.Group();
    const core = new THREE.Mesh(
      this.sphereGeo,
      evolved ? this.mats.goldCore : this.mats.bombShell,
    );
    core.scale.setScalar(evolved ? 0.56 : 0.46);
    group.add(core);

    const cage = new THREE.Mesh(this.octaGeo, this.mats.bombCage);
    cage.scale.setScalar(evolved ? 0.72 : 0.58);
    group.add(cage);

    const band = new THREE.Mesh(this.ringGeo, evolved ? this.mats.cyanGlow : this.mats.whiteGlow);
    band.scale.set(0.68, 1, 0.68);
    group.add(band);
    return group;
  }

  /** Spawns a crisp cel-shaded expanding cyan/gold Remote Bomb detonation dome (translucent dome + hot HDR core/ring)! */
  public spawnBombExplosion(center: THREE.Vector3, radius: number, evolved: boolean): void {
    const group = new THREE.Group();
    group.position.copy(center);

    const domeMat = new THREE.MeshBasicMaterial({
      color: evolved ? 0xe5b832 : 0x1ba5e8,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const innerMat = new THREE.MeshBasicMaterial({
      color: createHdrColor(evolved ? 0xfff0a0 : 0xd8faff, 2.05),
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      toneMapped: false,
    });
    const ringMat = new THREE.MeshBasicMaterial({
      color: createHdrColor(evolved ? 0x58f8ff : 0x52ecff, 1.85),
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });

    const dome = new THREE.Mesh(this.sphereGeo, domeMat);
    dome.scale.setScalar(0.4);
    group.add(dome);

    const inner = new THREE.Mesh(this.sphereGeo, innerMat);
    inner.scale.setScalar(0.22);
    group.add(inner);

    const ring = new THREE.Mesh(this.thinRingGeo, ringMat);
    ring.position.y = 0.14;
    ring.scale.set(0.5, 1, 0.5);
    group.add(ring);

    // Rising ancient rune sparks
    const sparks: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3 }> = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + rng() * 0.4;
      const sp = new THREE.Mesh(this.octaGeo, ringMat);
      sp.scale.setScalar(0.15);
      group.add(sp);
      sparks.push({
        mesh: sp,
        vel: new THREE.Vector3(Math.cos(a) * radius * 1.4, 3.5 + rng() * 3.0, Math.sin(a) * radius * 1.4),
      });
    }

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: 0.42,
      update: (t, dt) => {
        const ease = 1 - Math.pow(1 - t, 3);
        const r = 0.35 + ease * radius;
        dome.scale.set(r, r * 0.82, r);
        domeMat.opacity = (1 - t) * 0.24;

        const ir = 0.22 + ease * radius * 0.38;
        inner.scale.setScalar(ir);
        innerMat.opacity = Math.max(0, 1 - t * 2.8);

        const rr = 0.5 + ease * radius * 1.22;
        ring.scale.set(rr, 1, rr);
        ringMat.opacity = (1 - t) * 0.88;

        for (let i = 0; i < sparks.length; i++) {
          sparks[i].mesh.position.addScaledVector(sparks[i].vel, dt);
          sparks[i].vel.y -= 8.0 * dt;
          sparks[i].mesh.scale.setScalar(Math.max(0.02, 0.16 * (1 - t)));
        }
      },
      dispose: () => {
        domeMat.dispose();
        innerMat.dispose();
        ringMat.dispose();
      },
    });
  }

  /** Builds a glowing Spirit Orbiter shield + airy curved trailing light ribbon! */
  public createOrbiterMesh(evolved: boolean, index: number): THREE.Group {
    const group = new THREE.Group();
    const championColors = [0x38d9ff, 0xff6242, 0x52f29c, 0xffd740];
    const orbColor = evolved ? championColors[index % 4] : 0x2ec8f0;

    const shieldMat = new THREE.MeshBasicMaterial({
      color: orbColor,
      transparent: true,
      opacity: 0.76,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const trailMat = new THREE.MeshBasicMaterial({
      color: evolved ? 0xffe45c : 0x72ecff,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const diamond = new THREE.Mesh(this.octaGeo, shieldMat);
    diamond.scale.set(evolved ? 0.52 : 0.42, evolved ? 0.68 : 0.54, evolved ? 0.28 : 0.22);
    group.add(diamond);

    const halo = new THREE.Mesh(this.thinRingGeo, evolved ? this.mats.goldGlow : this.mats.whiteGlow);
    halo.rotation.x = Math.PI / 2;
    halo.scale.set(evolved ? 0.66 : 0.5, 1, evolved ? 0.66 : 0.5);
    group.add(halo);

    // Trailing ribbon arc behind the orbiter
    const trail = new THREE.Mesh(this.orbiterTrailGeo, trailMat);
    trail.scale.set(0.95, 1, 0.95);
    trail.rotation.y = Math.PI * 0.5;
    group.add(trail);

    group.userData.ownedMats = [shieldMat, trailMat];
    return group;
  }

  /** Spawns a jagged stylized 3D Thunderhelm lightning bolt with HDR core + sky flash + thin scorch ring! */
  public spawnLightningBolt(targetPos: THREE.Vector3, radius: number, evolved: boolean): void {
    const group = new THREE.Group();

    const coreColor = evolved ? 0x6cffb0 : 0xffe84d;
    const glowColor = evolved ? 0xffd84a : 0x4ae8ff;

    const boltMat = new THREE.MeshBasicMaterial({
      color: createHdrColor(evolved ? 0xd8ffe8 : 0xfff8cc, 2.25),
      transparent: true,
      opacity: 1.0,
      toneMapped: false,
    });
    const glowMat = new THREE.MeshBasicMaterial({
      color: createHdrColor(glowColor, 1.55),
      transparent: true,
      opacity: 0.36,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const scorchMat = new THREE.MeshBasicMaterial({
      color: createHdrColor(coreColor, 1.70),
      transparent: true,
      opacity: 0.86,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });

    // Jagged 3D bolt segments from 14m in the sky down to targetPos
    const segments = 7;
    const skyHeight = 14.0;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= segments; i++) {
      const f = i / segments;
      const jitter = i === 0 || i === segments ? 0 : (1 - f * 0.5) * 0.85;
      pts.push(
        new THREE.Vector3(
          targetPos.x + (rng() - 0.5) * jitter * 2,
          targetPos.y + skyHeight * (1 - f),
          targetPos.z + (rng() - 0.5) * jitter * 2,
        ),
      );
    }

    const up = new THREE.Vector3(0, 1, 0);
    const dir = new THREE.Vector3();
    for (let i = 0; i < segments; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      dir.subVectors(b, a);
      const len = dir.length();
      if (len < 0.01) continue;

      const coreSeg = new THREE.Mesh(this.cylinderGeo, boltMat);
      coreSeg.position.copy(a).addScaledVector(dir, 0.5);
      coreSeg.scale.set(evolved ? 0.18 : 0.13, len, evolved ? 0.18 : 0.13);
      coreSeg.quaternion.setFromUnitVectors(up, dir.clone().normalize());
      group.add(coreSeg);

      const outerSeg = new THREE.Mesh(this.cylinderGeo, glowMat);
      outerSeg.position.copy(coreSeg.position);
      outerSeg.scale.set(evolved ? 0.44 : 0.32, len, evolved ? 0.44 : 0.32);
      outerSeg.quaternion.copy(coreSeg.quaternion);
      group.add(outerSeg);
    }

    // Ground scorch shock ring
    const ring = new THREE.Mesh(this.thinRingGeo, scorchMat);
    ring.position.set(targetPos.x, targetPos.y + 0.14, targetPos.z);
    ring.scale.set(0.4, 1, 0.4);
    group.add(ring);

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: evolved ? 0.40 : 0.32,
      update: (t) => {
        const ease = 1 - (1 - t) * (1 - t);
        boltMat.opacity = Math.max(0, 1 - t * 1.45);
        glowMat.opacity = Math.max(0, (1 - t * 1.2) * 0.36);
        scorchMat.opacity = (1 - t) * 0.86;
        const r = 0.45 + ease * radius;
        ring.scale.set(r, 1, r);
      },
      dispose: () => {
        boltMat.dispose();
        glowMat.dispose();
        scorchMat.dispose();
      },
    });
  }

  /** Spawns a jagged HDR chain-lightning arc between two enemies. */
  public spawnChainArc(fromPos: THREE.Vector3, toPos: THREE.Vector3, evolved: boolean): void {
    const group = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({
      color: createHdrColor(evolved ? 0x6cffb0 : 0x62f0ff, 1.90),
      transparent: true,
      opacity: 0.95,
      toneMapped: false,
    });

    const mid = new THREE.Vector3()
      .addVectors(fromPos, toPos)
      .multiplyScalar(0.5);
    mid.x += (rng() - 0.5) * 0.8;
    mid.y += 0.6 + rng() * 0.5;
    mid.z += (rng() - 0.5) * 0.8;

    const pairs: Array<[THREE.Vector3, THREE.Vector3]> = [
      [fromPos, mid],
      [mid, toPos],
    ];
    const up = new THREE.Vector3(0, 1, 0);
    const dir = new THREE.Vector3();
    for (const [a, b] of pairs) {
      dir.subVectors(b, a);
      const len = dir.length();
      if (len < 0.05) continue;
      const seg = new THREE.Mesh(this.cylinderGeo, mat);
      seg.position.copy(a).addScaledVector(dir, 0.5);
      seg.scale.set(evolved ? 0.12 : 0.08, len, evolved ? 0.12 : 0.08);
      seg.quaternion.setFromUnitVectors(up, dir.normalize());
      group.add(seg);
    }

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: 0.24,
      update: (t) => {
        mat.opacity = (1 - t) * 0.95;
      },
      dispose: () => {
        mat.dispose();
      },
    });
  }

  /** Builds a swirling emerald Korok Leaf Whirlwind (or giant Revali's Hurricane cyclone)! */
  public createWhirlwindMesh(radius: number, evolved: boolean): {
    group: THREE.Group;
    funnelOuter: THREE.Mesh;
    funnelInner: THREE.Mesh;
    leafOrbit: THREE.Group;
    dispose: () => void;
  } {
    const group = new THREE.Group();
    const height = evolved ? 4.4 : 3.0;

    const outerMat = new THREE.MeshBasicMaterial({
      color: evolved ? 0x35d8bc : 0x38c97b,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const innerMat = new THREE.MeshBasicMaterial({
      color: evolved ? 0x8beed8 : 0x7ee8b4,
      transparent: true,
      opacity: 0.13,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const funnelOuter = new THREE.Mesh(this.coneOpenGeo, outerMat);
    funnelOuter.position.y = height * 0.52;
    funnelOuter.scale.set(radius * 0.86, height, radius * 0.86);
    group.add(funnelOuter);

    const funnelInner = new THREE.Mesh(this.coneOpenGeo, innerMat);
    funnelInner.position.y = height * 0.46;
    funnelInner.scale.set(radius * 0.54, height * 0.88, radius * 0.54);
    group.add(funnelInner);

    // Razor-thin HDR glowing wind rings at base & mid-funnel (keeps interior clear for hero/enemy silhouettes)
    const baseRing = new THREE.Mesh(this.thinRingGeo, evolved ? this.mats.emeraldGlow : this.mats.cyanGlow);
    baseRing.position.y = 0.14;
    baseRing.scale.set(radius * 0.92, 1, radius * 0.92);
    group.add(baseRing);

    const midRing = new THREE.Mesh(this.thinRingGeo, this.mats.emeraldGlow);
    midRing.position.y = height * 0.55;
    midRing.scale.set(radius * 0.62, 1, radius * 0.62);
    group.add(midRing);

    // Orbiting fluttering Korok leaves!
    const leafOrbit = new THREE.Group();
    const leafCount = evolved ? 14 : 9;
    for (let i = 0; i < leafCount; i++) {
      const f = i / leafCount;
      const a = f * Math.PI * 4;
      const y = 0.3 + f * (height - 0.3);
      const r = radius * (0.35 + f * 0.62);
      const leaf = new THREE.Mesh(
        this.leafGeo,
        i % 2 === 0 ? this.mats.leafGreen : this.mats.leafMint,
      );
      leaf.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
      leaf.rotation.set(0.5 + f, -a, 0.4);
      leaf.scale.setScalar(evolved ? 0.44 : 0.32);
      leafOrbit.add(leaf);
    }
    group.add(leafOrbit);

    return {
      group,
      funnelOuter,
      funnelInner,
      leafOrbit,
      dispose: () => {
        outerMat.dispose();
        innerMat.dispose();
      },
    };
  }

  /** Spawns a crisp stylized selective-HDR hit-spark burst on weapon impact. */
  public spawnHitSpark(pos: THREE.Vector3, colorHex: number, isCrit: boolean): void {
    if (this.effects.length > 55) return; // Cap transient count tightly so peak swarms never bury Link

    const group = new THREE.Group();
    group.position.copy(pos);
    const mat = new THREE.MeshBasicMaterial({
      color: createHdrColor(isCrit ? 0xffe44d : colorHex, isCrit ? 1.95 : 1.42),
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      toneMapped: false,
    });

    const shards: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3 }> = [];
    const count = isCrit ? 4 : 3;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rng() * 0.8;
      const m = new THREE.Mesh(this.octaGeo, mat);
      const s = isCrit ? 0.14 : 0.09;
      m.scale.set(s, s * 1.65, s);
      group.add(m);
      shards.push({
        mesh: m,
        vel: new THREE.Vector3(Math.cos(a) * 4.2, 2.0 + rng() * 2.2, Math.sin(a) * 4.2),
      });
    }

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: 0.18,
      update: (t, dt) => {
        mat.opacity = (1 - t) * 0.92;
        for (let i = 0; i < shards.length; i++) {
          shards[i].mesh.position.addScaledVector(shards[i].vel, dt);
          shards[i].mesh.scale.multiplyScalar(0.90);
        }
      },
      dispose: () => mat.dispose(),
    });
  }

  /** Spawns a crisp emerald-cyan HDR wind burst ring when hero dashes! */
  public spawnDashBurst(center: THREE.Vector3, radius: number): void {
    const mat = new THREE.MeshBasicMaterial({
      color: createHdrColor(0x52ffd6, 1.65),
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const ring = new THREE.Mesh(this.thinRingGeo, mat);
    ring.position.set(center.x, center.y + 0.16, center.z);
    ring.scale.set(0.5, 1, 0.5);
    this.scene.add(ring);

    this.addEffect({
      object: ring,
      age: 0,
      maxAge: 0.28,
      update: (t) => {
        const ease = 1 - (1 - t) * (1 - t);
        const r = 0.5 + ease * radius;
        ring.scale.set(r, 1, r);
        mat.opacity = (1 - t) * 0.78;
      },
      dispose: () => mat.dispose(),
    });
  }

  private addEffect(fx: TransientEffect): void {
    this.effects.push(fx);
  }

  public update(dt: number): void {
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const fx = this.effects[i];
      fx.age += dt;
      const t = fx.age / fx.maxAge;
      if (t >= 1) {
        this.scene.remove(fx.object);
        fx.dispose();
        this.effects.splice(i, 1);
      } else {
        fx.update(t, dt);
      }
    }
  }

  public clearAll(): void {
    for (const fx of this.effects) {
      this.scene.remove(fx.object);
      fx.dispose();
    }
    this.effects.length = 0;
  }

  public dispose(): void {
    this.clearAll();
    this.slashArcGeo.dispose();
    this.spinRingGeo.dispose();
    this.waveBladeGeo.dispose();
    this.waveRimGeo.dispose();
    this.orbiterTrailGeo.dispose();
    this.sphereGeo.dispose();
    this.ringGeo.dispose();
    this.thinRingGeo.dispose();
    this.octaGeo.dispose();
    this.boxGeo.dispose();
    this.cylinderGeo.dispose();
    this.coneOpenGeo.dispose();
    this.leafGeo.dispose();
    Object.values(this.mats).forEach((m) => m.dispose());
  }
}

/**
 * Builds a tapered flat horizontal crescent blade/ribbon geometry centered on +Z
 * with UVs: u = arc progress [0..1], v = 1 at outer cutting edge, 0 at inner edge.
 */
function createCrescentRibbonGeometry(
  outerR: number,
  innerRatio: number,
  arcRadians: number,
  segments: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const angle = (u - 0.5) * arcRadians;
    // Taper thickness smoothly to sharp crescent tips at both ends
    const taper = Math.sin(u * Math.PI);
    const localOuter = outerR * (0.9 + 0.1 * taper);
    const localInner = outerR * (1 - (1 - innerRatio) * Math.max(0.06, taper));

    const sinA = Math.sin(angle);
    const cosA = Math.cos(angle);

    // Outer vertex (v = 1.0), inner vertex (v = 0.0) in XZ plane facing +Z
    positions.push(sinA * localOuter, 0.02 * taper, cosA * localOuter);
    uvs.push(u, 1.0);
    positions.push(sinA * localInner, -0.02 * taper, cosA * localInner);
    uvs.push(u, 0.0);

    if (i < segments) {
      const base = i * 2;
      indices.push(base, base + 1, base + 2);
      indices.push(base + 1, base + 3, base + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Builds a cute stylized diamond Korok leaf geometry. */
function createKorokLeafGeometry(): THREE.BufferGeometry {
  const positions = new Float32Array([
    0, 0, 0.65,
    0.42, 0.05, 0.05,
    0, 0.08, -0.55,
    -0.42, 0.05, 0.05,
  ]);
  const indices = [0, 1, 2, 0, 2, 3];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
