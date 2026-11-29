import * as THREE from 'three';

interface TransientEffect {
  object: THREE.Object3D;
  age: number;
  maxAge: number;
  update: (t: number, dt: number) => void;
  dispose: () => void;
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
  public readonly sphereGeo: THREE.SphereGeometry;
  public readonly ringGeo: THREE.RingGeometry;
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

    this.slashArcGeo = createCrescentRibbonGeometry(1.0, 0.42, Math.PI * 0.88, 22);
    this.spinRingGeo = createCrescentRibbonGeometry(1.0, 0.56, Math.PI * 1.98, 36);
    this.waveBladeGeo = createCrescentRibbonGeometry(1.0, 0.52, Math.PI * 0.72, 18);
    this.orbiterTrailGeo = createCrescentRibbonGeometry(1.0, 0.74, Math.PI * 0.38, 12);

    this.sphereGeo = new THREE.SphereGeometry(1, 14, 10);
    this.ringGeo = new THREE.RingGeometry(0.76, 1.0, 28);
    this.ringGeo.rotateX(-Math.PI / 2);

    this.octaGeo = new THREE.OctahedronGeometry(1, 0);
    this.boxGeo = new THREE.BoxGeometry(1, 1, 1);
    this.cylinderGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
    this.coneOpenGeo = new THREE.CylinderGeometry(1.0, 0.24, 1.0, 16, 1, true);
    this.leafGeo = createKorokLeafGeometry();

    this.mats = {
      cyanGlow: new THREE.MeshBasicMaterial({
        color: 0x3ed8ff,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      goldGlow: new THREE.MeshBasicMaterial({
        color: 0xffdc4d,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      emeraldGlow: new THREE.MeshBasicMaterial({
        color: 0x4ef2a6,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      whiteGlow: new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      bombShell: new THREE.MeshBasicMaterial({ color: 0x16a8ff }),
      bombCage: new THREE.MeshBasicMaterial({
        color: 0x9ef5ff,
        wireframe: true,
      }),
      goldCore: new THREE.MeshBasicMaterial({ color: 0xffd23f }),
      boomerangEdge: new THREE.MeshBasicMaterial({ color: 0x4ef2a6 }),
      boomerangRune: new THREE.MeshBasicMaterial({ color: 0x34d8ff }),
      chakramEdge: new THREE.MeshBasicMaterial({ color: 0x84ffda }),
      orbiterShield: new THREE.MeshBasicMaterial({
        color: 0x3ad6ff,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
      }),
      orbiterTrim: new THREE.MeshBasicMaterial({ color: 0xffd447 }),
      leafGreen: new THREE.MeshBasicMaterial({
        color: 0x5ae675,
        side: THREE.DoubleSide,
      }),
      leafMint: new THREE.MeshBasicMaterial({
        color: 0x99ffe6,
        side: THREE.DoubleSide,
      }),
    };
  }

  /** Spawns a sweeping cel-shaded Broadsword crescent slash arc. */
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

    const outerMat = new THREE.MeshBasicMaterial({
      color: evolved ? 0xffe45c : isSpin ? 0x5ff0ff : 0x3ec8ff,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const innerMat = new THREE.MeshBasicMaterial({
      color: evolved ? 0x62f2ff : 0xffffff,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const geo = isSpin ? this.spinRingGeo : this.slashArcGeo;
    const outerMesh = new THREE.Mesh(geo, outerMat);
    outerMesh.scale.set(radius, 1, radius);
    group.add(outerMesh);

    const innerMesh = new THREE.Mesh(geo, innerMat);
    innerMesh.scale.set(radius * 0.92, 1, radius * 0.92);
    innerMesh.position.y = 0.04;
    group.add(innerMesh);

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
      maxAge: isSpin ? 0.34 : 0.24,
      update: (t) => {
        const ease = 1 - (1 - t) * (1 - t);
        group.rotation.y = startYaw + sweepDelta * ease;
        const s = 0.84 + ease * 0.28;
        outerMesh.scale.set(radius * s, 1, radius * s);
        innerMesh.scale.set(radius * 0.9 * s, 1, radius * 0.9 * s);
        outerMat.opacity = (1 - t) * 0.92;
        innerMat.opacity = (1 - t) * 0.9;
      },
      dispose: () => {
        outerMat.dispose();
        innerMat.dispose();
      },
    });
  }

  /** Builds a glowing Skyward Master Blade piercing crescent wave mesh. */
  public createSkywardWaveMesh(scale: number): THREE.Group {
    const group = new THREE.Group();
    const gold = new THREE.Mesh(this.waveBladeGeo, this.mats.goldGlow);
    gold.scale.set(scale, 1, scale);
    group.add(gold);

    const core = new THREE.Mesh(this.waveBladeGeo, this.mats.cyanGlow);
    core.scale.set(scale * 0.88, 1, scale * 0.88);
    core.position.y = 0.05;
    group.add(core);

    const rim = new THREE.Mesh(this.waveBladeGeo, this.mats.whiteGlow);
    rim.scale.set(scale * 1.03, 1, scale * 1.03);
    rim.position.y = -0.02;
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

      const blurRing = new THREE.Mesh(this.ringGeo, this.mats.emeraldGlow);
      blurRing.scale.set(0.95, 1, 0.95);
      group.add(blurRing);
    } else {
      // Huge twin-spiral Gale Tempest Plasma Chakram!
      const outer = new THREE.Mesh(this.ringGeo, this.mats.chakramEdge);
      outer.scale.set(1.3, 1, 1.3);
      group.add(outer);

      const inner = new THREE.Mesh(this.ringGeo, this.mats.cyanGlow);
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

  /** Spawns a crisp cel-shaded expanding cyan/gold Remote Bomb detonation dome! */
  public spawnBombExplosion(center: THREE.Vector3, radius: number, evolved: boolean): void {
    const group = new THREE.Group();
    group.position.copy(center);

    const domeMat = new THREE.MeshBasicMaterial({
      color: evolved ? 0xffe04a : 0x26c6ff,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const ringMat = new THREE.MeshBasicMaterial({
      color: evolved ? 0x4ef5ff : 0x9cf4ff,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const dome = new THREE.Mesh(this.sphereGeo, domeMat);
    dome.scale.setScalar(0.4);
    group.add(dome);

    const inner = new THREE.Mesh(this.sphereGeo, innerMat);
    inner.scale.setScalar(0.25);
    group.add(inner);

    const ring = new THREE.Mesh(this.ringGeo, ringMat);
    ring.position.y = 0.14;
    ring.scale.set(0.5, 1, 0.5);
    group.add(ring);

    // Rising ancient rune sparks
    const sparks: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3 }> = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.random() * 0.4;
      const sp = new THREE.Mesh(this.octaGeo, ringMat);
      sp.scale.setScalar(0.22);
      group.add(sp);
      sparks.push({
        mesh: sp,
        vel: new THREE.Vector3(Math.cos(a) * radius * 1.4, 3.5 + Math.random() * 3.0, Math.sin(a) * radius * 1.4),
      });
    }

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: 0.46,
      update: (t, dt) => {
        const ease = 1 - Math.pow(1 - t, 3);
        const r = 0.35 + ease * radius;
        dome.scale.set(r, r * 0.85, r);
        domeMat.opacity = (1 - t) * 0.68;

        const ir = 0.25 + ease * radius * 0.65;
        inner.scale.setScalar(ir);
        innerMat.opacity = Math.max(0, 1 - t * 2.1);

        const rr = 0.5 + ease * radius * 1.22;
        ring.scale.set(rr, 1, rr);
        ringMat.opacity = (1 - t) * 0.95;

        for (let i = 0; i < sparks.length; i++) {
          sparks[i].mesh.position.addScaledVector(sparks[i].vel, dt);
          sparks[i].vel.y -= 8.0 * dt;
          sparks[i].mesh.scale.setScalar(Math.max(0.02, 0.24 * (1 - t)));
        }
      },
      dispose: () => {
        domeMat.dispose();
        innerMat.dispose();
        ringMat.dispose();
      },
    });
  }

  /** Builds a glowing Spirit Orbiter shield + curved trailing light ribbon! */
  public createOrbiterMesh(evolved: boolean, index: number): THREE.Group {
    const group = new THREE.Group();
    const championColors = [0x38d9ff, 0xff6242, 0x52f29c, 0xffd740];
    const orbColor = evolved ? championColors[index % 4] : 0x3ad6ff;

    const shieldMat = new THREE.MeshBasicMaterial({
      color: orbColor,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
    });
    const trailMat = new THREE.MeshBasicMaterial({
      color: evolved ? 0xffe45c : 0x72ecff,
      transparent: true,
      opacity: 0.58,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const diamond = new THREE.Mesh(this.octaGeo, shieldMat);
    diamond.scale.set(evolved ? 0.52 : 0.42, evolved ? 0.68 : 0.54, evolved ? 0.28 : 0.22);
    group.add(diamond);

    const halo = new THREE.Mesh(this.ringGeo, evolved ? this.mats.goldGlow : this.mats.whiteGlow);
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

  /** Spawns a jagged stylized 3D Thunderhelm lightning bolt + sky flash + scorch ring! */
  public spawnLightningBolt(targetPos: THREE.Vector3, radius: number, evolved: boolean): void {
    const group = new THREE.Group();

    const coreColor = evolved ? 0x6cffb0 : 0xffe84d;
    const glowColor = evolved ? 0xffd84a : 0x4ae8ff;

    const boltMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 1.0,
    });
    const glowMat = new THREE.MeshBasicMaterial({
      color: glowColor,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const scorchMat = new THREE.MeshBasicMaterial({
      color: coreColor,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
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
          targetPos.x + (Math.random() - 0.5) * jitter * 2,
          targetPos.y + skyHeight * (1 - f),
          targetPos.z + (Math.random() - 0.5) * jitter * 2,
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
      coreSeg.scale.set(evolved ? 0.2 : 0.14, len, evolved ? 0.2 : 0.14);
      coreSeg.quaternion.setFromUnitVectors(up, dir.clone().normalize());
      group.add(coreSeg);

      const outerSeg = new THREE.Mesh(this.cylinderGeo, glowMat);
      outerSeg.position.copy(coreSeg.position);
      outerSeg.scale.set(evolved ? 0.52 : 0.36, len, evolved ? 0.52 : 0.36);
      outerSeg.quaternion.copy(coreSeg.quaternion);
      group.add(outerSeg);
    }

    // Ground scorch shock ring
    const ring = new THREE.Mesh(this.ringGeo, scorchMat);
    ring.position.set(targetPos.x, targetPos.y + 0.14, targetPos.z);
    ring.scale.set(0.4, 1, 0.4);
    group.add(ring);

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: evolved ? 0.42 : 0.34,
      update: (t) => {
        const ease = 1 - (1 - t) * (1 - t);
        boltMat.opacity = Math.max(0, 1 - t * 1.45);
        glowMat.opacity = Math.max(0, (1 - t * 1.2) * 0.72);
        scorchMat.opacity = (1 - t) * 0.92;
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

  /** Spawns a jagged chain-lightning arc between two enemies. */
  public spawnChainArc(fromPos: THREE.Vector3, toPos: THREE.Vector3, evolved: boolean): void {
    const group = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({
      color: evolved ? 0x6cffb0 : 0x70f0ff,
      transparent: true,
      opacity: 0.95,
    });

    const mid = new THREE.Vector3()
      .addVectors(fromPos, toPos)
      .multiplyScalar(0.5);
    mid.x += (Math.random() - 0.5) * 0.8;
    mid.y += 0.6 + Math.random() * 0.5;
    mid.z += (Math.random() - 0.5) * 0.8;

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
      color: evolved ? 0x4fffe0 : 0x5df29b,
      transparent: true,
      opacity: 0.36,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const innerMat = new THREE.MeshBasicMaterial({
      color: evolved ? 0xc2fff5 : 0xb3ffd1,
      transparent: true,
      opacity: 0.48,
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

    // Swirling wind rings at base & mid-funnel
    const baseRing = new THREE.Mesh(this.ringGeo, evolved ? this.mats.emeraldGlow : this.mats.cyanGlow);
    baseRing.position.y = 0.14;
    baseRing.scale.set(radius * 0.9, 1, radius * 0.9);
    group.add(baseRing);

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

  /** Spawns a crisp stylized hit-spark burst on weapon impact. */
  public spawnHitSpark(pos: THREE.Vector3, colorHex: number, isCrit: boolean): void {
    if (this.effects.length > 75) return; // Cap transient count under intense horde combat

    const group = new THREE.Group();
    group.position.copy(pos);
    const mat = new THREE.MeshBasicMaterial({
      color: isCrit ? 0xffe44d : colorHex,
      transparent: true,
      opacity: 1.0,
    });

    const shards: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3 }> = [];
    const count = isCrit ? 5 : 3;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.8;
      const m = new THREE.Mesh(this.octaGeo, mat);
      const s = isCrit ? 0.2 : 0.13;
      m.scale.set(s, s * 1.6, s);
      group.add(m);
      shards.push({
        mesh: m,
        vel: new THREE.Vector3(Math.cos(a) * 4.2, 2.0 + Math.random() * 2.2, Math.sin(a) * 4.2),
      });
    }

    this.scene.add(group);
    this.addEffect({
      object: group,
      age: 0,
      maxAge: 0.22,
      update: (t, dt) => {
        mat.opacity = 1 - t;
        for (let i = 0; i < shards.length; i++) {
          shards[i].mesh.position.addScaledVector(shards[i].vel, dt);
          shards[i].mesh.scale.multiplyScalar(0.92);
        }
      },
      dispose: () => mat.dispose(),
    });
  }

  /** Spawns a crisp emerald-cyan wind burst ring when hero dashes! */
  public spawnDashBurst(center: THREE.Vector3, radius: number): void {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x62ffd9,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.ringGeo, mat);
    ring.position.set(center.x, center.y + 0.16, center.z);
    ring.scale.set(0.5, 1, 0.5);
    this.scene.add(ring);

    this.addEffect({
      object: ring,
      age: 0,
      maxAge: 0.3,
      update: (t) => {
        const ease = 1 - (1 - t) * (1 - t);
        const r = 0.5 + ease * radius;
        ring.scale.set(r, 1, r);
        mat.opacity = (1 - t) * 0.88;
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
    this.orbiterTrailGeo.dispose();
    this.sphereGeo.dispose();
    this.ringGeo.dispose();
    this.octaGeo.dispose();
    this.boxGeo.dispose();
    this.cylinderGeo.dispose();
    this.coneOpenGeo.dispose();
    this.leafGeo.dispose();
    Object.values(this.mats).forEach((m) => m.dispose());
  }
}

/**
 * Builds a tapered flat horizontal crescent blade/ribbon geometry centered on +Z.
 */
function createCrescentRibbonGeometry(
  outerR: number,
  innerRatio: number,
  arcRadians: number,
  segments: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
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

    // Outer vertex, inner vertex (flat in XZ plane facing +Z)
    positions.push(sinA * localOuter, 0.02 * taper, cosA * localOuter);
    positions.push(sinA * localInner, -0.02 * taper, cosA * localInner);

    if (i < segments) {
      const base = i * 2;
      indices.push(base, base + 1, base + 2);
      indices.push(base + 1, base + 3, base + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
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
