import * as THREE from 'three';
import { rng } from '../utils/rng';

export type PickupKind = 'xpGreen' | 'xpBlue' | 'xpRed' | 'xpGold' | 'apple' | 'magnet' | 'chest';

export interface PickupCallbacks {
  onXpCollected: (xp: number, rupees: number, worldPos: THREE.Vector3) => void;
  onHealCollected: (amount: number, worldPos: THREE.Vector3) => void;
  onMagnetCollected: (worldPos: THREE.Vector3) => void;
  onChestCollected: (worldPos: THREE.Vector3) => void;
  onPotBroken: (worldPos: THREE.Vector3) => void;
}

interface PickupEntity {
  kind: PickupKind;
  value: number;
  rupees: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  magnetized: boolean;
  magnetTime: number;
  magnetOutX: number;
  magnetOutZ: number;
  age: number;
  phase: number;
  mesh: THREE.Object3D;
}

interface PickupSparkleParticle {
  sprite: THREE.Sprite;
  dirX: number;
  dirY: number;
  dirZ: number;
}

interface PickupSparkleSlot {
  active: boolean;
  group: THREE.Group;
  core: THREE.Sprite;
  sparks: PickupSparkleParticle[];
  mat: THREE.SpriteMaterial;
  age: number;
  maxAge: number;
  baseSpin: number;
}

const SPARKLE_POOL_SIZE = 16;
const SPARKLE_SUB_COUNT = 4;
const COLOR_SPARKLE_GREEN = new THREE.Color(0.55, 2.25, 1.15);
const COLOR_SPARKLE_BLUE = new THREE.Color(0.42, 1.9, 2.45);
const COLOR_SPARKLE_RED = new THREE.Color(2.4, 0.55, 0.72);
const COLOR_SPARKLE_GOLD = new THREE.Color(2.45, 2.05, 0.58);
const COLOR_SPARKLE_APPLE = new THREE.Color(1.15, 2.35, 1.1);
const COLOR_SPARKLE_MAGNET = new THREE.Color(0.45, 2.2, 2.55);

/**
 * Crisp 4-point HDR radial star-glint DataTexture baked once for pickup sparkles.
 */
function createPickupSparkleTexture(): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size) * 2 - 1;
      const ny = ((y + 0.5) / size) * 2 - 1;
      const ax = Math.abs(nx);
      const ay = Math.abs(ny);
      const r = Math.hypot(nx, ny);

      // Sharp 4-point star flare + subtle diagonal glint + soft radial core
      const cross =
        Math.exp(-ax * 13.0) * Math.max(0, 1.0 - ay) +
        Math.exp(-ay * 13.0) * Math.max(0, 1.0 - ax);
      const diagA = Math.abs(nx - ny) * 0.7071;
      const diagB = Math.abs(nx + ny) * 0.7071;
      const diag =
        (Math.exp(-diagA * 16.0) * Math.max(0, 1.0 - diagB * 1.35) +
          Math.exp(-diagB * 16.0) * Math.max(0, 1.0 - diagA * 1.35)) *
        0.42;
      const core = Math.exp(-(r * r) / (2.0 * 0.16 * 0.16));
      const edgeFade = r >= 1.0 ? 0 : Math.max(0, Math.min(1, (1.0 - r) / 0.18));
      const intensity = Math.min(1, (cross * 0.85 + diag + core) * edgeFade);

      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(intensity * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

interface DestructibleProp {
  kind: 'pot' | 'barrel';
  pos: THREE.Vector3;
  radius: number;
  mesh: THREE.Object3D;
}

interface ShardParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  life: number;
  maxLife: number;
}

export class PickupManager {
  private readonly scene: THREE.Scene;
  private readonly group = new THREE.Group();
  private readonly getGroundHeight: (x: number, z: number) => number;

  private readonly pickups: PickupEntity[] = [];
  private readonly props: DestructibleProp[] = [];
  private readonly shards: ShardParticle[] = [];
  private readonly sparklePool: PickupSparkleSlot[] = [];
  private sparkleCursor = 0;
  private readonly sparkleTexture: THREE.DataTexture;

  private propSpawnTimer = 2.0;
  private globalMagnetTimer = 0;

  // Shared geometries & cel-like vibrant materials
  private readonly rupeeGeo: THREE.OctahedronGeometry;
  private readonly appleGeo: THREE.SphereGeometry;
  private readonly magnetGeo: THREE.OctahedronGeometry;
  private readonly magnetRingGeo: THREE.TorusGeometry;
  private readonly potGeo: THREE.LatheGeometry;
  private readonly barrelGeo: THREE.CylinderGeometry;
  private readonly shardGeo: THREE.TetrahedronGeometry;
  private readonly beamGeo: THREE.CylinderGeometry;

  private readonly matGreen: THREE.MeshToonMaterial;
  private readonly matBlue: THREE.MeshToonMaterial;
  private readonly matRed: THREE.MeshToonMaterial;
  private readonly matGold: THREE.MeshToonMaterial;
  private readonly matApple: THREE.MeshToonMaterial;
  private readonly matStem: THREE.MeshToonMaterial;
  private readonly matMagnet: THREE.MeshToonMaterial;
  private readonly matChestBody: THREE.MeshToonMaterial;
  private readonly matChestGold: THREE.MeshToonMaterial;
  private readonly matPot: THREE.MeshToonMaterial;
  private readonly matPotTrim: THREE.MeshToonMaterial;
  private readonly matBarrel: THREE.MeshToonMaterial;
  private readonly matBeam: THREE.MeshBasicMaterial;
  private readonly matShardClay: THREE.MeshToonMaterial;
  private readonly matShardWood: THREE.MeshToonMaterial;

  constructor(scene: THREE.Scene, getGroundHeight: (x: number, z: number) => number) {
    this.scene = scene;
    this.getGroundHeight = getGroundHeight;
    this.group.name = 'PickupsAndProps';
    this.scene.add(this.group);

    this.rupeeGeo = new THREE.OctahedronGeometry(0.28, 0);
    this.rupeeGeo.scale(0.68, 1.38, 0.45);

    this.appleGeo = new THREE.SphereGeometry(0.32, 12, 10);
    this.appleGeo.scale(1.05, 0.92, 1.05);

    this.magnetGeo = new THREE.OctahedronGeometry(0.36, 0);
    this.magnetRingGeo = new THREE.TorusGeometry(0.52, 0.055, 8, 20);

    // Sculpted terracotta Hyrule amphora pot profile
    const potPts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.28, 0.02),
      new THREE.Vector2(0.46, 0.28),
      new THREE.Vector2(0.48, 0.56),
      new THREE.Vector2(0.34, 0.78),
      new THREE.Vector2(0.24, 0.92),
      new THREE.Vector2(0.33, 1.04),
      new THREE.Vector2(0.28, 1.06),
    ];
    this.potGeo = new THREE.LatheGeometry(potPts, 14);
    this.barrelGeo = new THREE.CylinderGeometry(0.42, 0.4, 1.02, 12);
    this.shardGeo = new THREE.TetrahedronGeometry(0.16, 0);
    this.beamGeo = new THREE.CylinderGeometry(0.35, 0.65, 8.5, 12, 1, true);

    // Selective HDR emissive pickups (luminance > 1.25 so XP gems, hearts/apples, rupees & chests
    // sparkle cleanly with soft pmndrs Bloom against the muted olive meadow)
    this.matGreen = new THREE.MeshToonMaterial({
      color: 0x35e67a,
      emissive: 0x22e870,
      emissiveIntensity: 1.55,
      toneMapped: false,
    });
    this.matBlue = new THREE.MeshToonMaterial({
      color: 0x3bc4ff,
      emissive: 0x2cd4ff,
      emissiveIntensity: 1.7,
      toneMapped: false,
    });
    this.matRed = new THREE.MeshToonMaterial({
      color: 0xff4b66,
      emissive: 0xff6b70,
      emissiveIntensity: 2.35,
      toneMapped: false,
    });
    this.matGold = new THREE.MeshToonMaterial({
      color: 0xffd54f,
      emissive: 0xffbf30,
      emissiveIntensity: 1.85,
      toneMapped: false,
    });
    this.matApple = new THREE.MeshToonMaterial({
      color: 0xff3b47,
      emissive: 0xff545a,
      emissiveIntensity: 1.85,
      toneMapped: false,
    });
    this.matStem = new THREE.MeshToonMaterial({ color: 0x56c568 });
    this.matMagnet = new THREE.MeshToonMaterial({
      color: 0x38e8ff,
      emissive: 0x38e8ff,
      emissiveIntensity: 1.95,
      toneMapped: false,
    });
    this.matChestBody = new THREE.MeshToonMaterial({ color: 0x5c3c24 });
    this.matChestGold = new THREE.MeshToonMaterial({
      color: 0xffca4a,
      emissive: 0xffae24,
      emissiveIntensity: 1.65,
      toneMapped: false,
    });
    this.matPot = new THREE.MeshToonMaterial({ color: 0xb96c45 });
    this.matPotTrim = new THREE.MeshToonMaterial({ color: 0xc99a44 });
    this.matBarrel = new THREE.MeshToonMaterial({ color: 0x7a5230 });
    this.matBeam = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.75, 1.35, 0.55),
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
      blending: THREE.AdditiveBlending,
    });
    this.matShardClay = new THREE.MeshToonMaterial({ color: 0xc97b50 });
    this.matShardWood = new THREE.MeshToonMaterial({ color: 0x8a5c36 });

    // Pre-allocate pooled HDR radial sparkle/star glint bursts (zero per-frame allocations)
    this.sparkleTexture = createPickupSparkleTexture();
    for (let i = 0; i < SPARKLE_POOL_SIZE; i++) {
      const group = new THREE.Group();
      group.visible = false;

      const mat = new THREE.SpriteMaterial({
        map: this.sparkleTexture,
        color: COLOR_SPARKLE_GREEN.clone(),
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });

      const core = new THREE.Sprite(mat);
      core.renderOrder = 6;
      group.add(core);

      const sparks: PickupSparkleParticle[] = [];
      for (let j = 0; j < SPARKLE_SUB_COUNT; j++) {
        const sp = new THREE.Sprite(mat);
        sp.renderOrder = 6;
        group.add(sp);
        sparks.push({ sprite: sp, dirX: 1, dirY: 0.4, dirZ: 0 });
      }

      this.group.add(group);
      this.sparklePool.push({
        active: false,
        group,
        core,
        sparks,
        mat,
        age: 0,
        maxAge: 0.26,
        baseSpin: 0,
      });
    }
  }

  public spawnXpForEnemy(pos: THREE.Vector3, xpValue: number): void {
    let kind: PickupKind = 'xpGreen';
    let rupees = 1;
    if (xpValue >= 40) {
      kind = 'xpGold';
      rupees = 20;
    } else if (xpValue >= 15) {
      kind = 'xpRed';
      rupees = 10;
    } else if (xpValue >= 5) {
      kind = 'xpBlue';
      rupees = 5;
    }
    this.spawnPickup(kind, pos, xpValue, rupees);
  }

  public spawnPickup(kind: PickupKind, pos: THREE.Vector3, value = 1, rupees = 1): void {
    // Keep total loose XP shards bounded by merging oldest far green shards if needed
    if (this.pickups.length > 220 && kind === 'xpGreen') {
      const oldest = this.pickups.find((p) => p.kind === 'xpGreen' && !p.magnetized);
      if (oldest) {
        oldest.value += value;
        oldest.rupees += rupees;
        return;
      }
    }

    const mesh = this.createPickupMesh(kind);
    const spawnPos = pos.clone();
    spawnPos.x += (rng() - 0.5) * 0.7;
    spawnPos.z += (rng() - 0.5) * 0.7;
    const gy = this.getGroundHeight(spawnPos.x, spawnPos.z);
    spawnPos.y = gy + 0.55;
    mesh.position.copy(spawnPos);
    this.group.add(mesh);

    this.pickups.push({
      kind,
      value,
      rupees,
      pos: spawnPos,
      vel: new THREE.Vector3((rng() - 0.5) * 2.4, 3.2 + rng() * 1.4, (rng() - 0.5) * 2.4),
      magnetized: false,
      magnetTime: 0,
      magnetOutX: 0,
      magnetOutZ: 0,
      age: 0,
      phase: rng() * Math.PI * 2,
      mesh,
    });
  }

  private createPickupMesh(kind: PickupKind): THREE.Object3D {
    if (kind === 'xpGreen' || kind === 'xpBlue' || kind === 'xpRed' || kind === 'xpGold') {
      const mat =
        kind === 'xpGold'
          ? this.matGold
          : kind === 'xpRed'
            ? this.matRed
            : kind === 'xpBlue'
              ? this.matBlue
              : this.matGreen;
      const m = new THREE.Mesh(this.rupeeGeo, mat);
      const scale = kind === 'xpGold' ? 1.42 : kind === 'xpRed' ? 1.24 : kind === 'xpBlue' ? 1.1 : 0.96;
      m.scale.setScalar(scale);
      m.castShadow = true;
      return m;
    }

    if (kind === 'apple') {
      const g = new THREE.Group();
      const body = new THREE.Mesh(this.appleGeo, this.matApple);
      body.castShadow = true;
      const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.24, 5), this.matStem);
      leaf.position.set(0.08, 0.34, 0);
      leaf.rotation.z = -0.55;
      g.add(body, leaf);
      return g;
    }

    if (kind === 'magnet') {
      const g = new THREE.Group();
      const core = new THREE.Mesh(this.magnetGeo, this.matMagnet);
      const ring = new THREE.Mesh(this.magnetRingGeo, this.matGold);
      ring.rotation.x = Math.PI * 0.35;
      g.add(core, ring);
      return g;
    }

    // Ornate Hyrule Shrine Chest with glowing golden beacon beam
    const g = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.68, 0.78), this.matChestBody);
    base.position.y = 0.34;
    base.castShadow = true;
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.39, 0.39, 1.15, 10, 1, false, 0, Math.PI), this.matChestBody);
    lid.rotation.z = Math.PI * 0.5;
    lid.position.y = 0.68;
    const trim = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.14, 0.84), this.matChestGold);
    trim.position.y = 0.66;
    const clasp = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.28, 0.86), this.matChestGold);
    clasp.position.y = 0.58;
    const beam = new THREE.Mesh(this.beamGeo, this.matBeam);
    beam.position.y = 4.4;
    g.add(base, lid, trim, clasp, beam);
    return g;
  }

  public spawnInitialProps(around: THREE.Vector3): void {
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2 + rng() * 0.4;
      const dist = 10 + rng() * 20;
      this.spawnPropAt(around.x + Math.cos(angle) * dist, around.z + Math.sin(angle) * dist);
    }
  }

  private spawnPropAt(x: number, z: number): void {
    const distFromOrigin = Math.hypot(x, z);
    if (distFromOrigin > 74) return;
    const gy = this.getGroundHeight(x, z);
    const kind: 'pot' | 'barrel' = rng() < 0.65 ? 'pot' : 'barrel';

    const g = new THREE.Group();
    if (kind === 'pot') {
      const mesh = new THREE.Mesh(this.potGeo, this.matPot);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.045, 6, 14), this.matPotTrim);
      band.rotation.x = Math.PI * 0.5;
      band.position.y = 0.58;
      g.add(mesh, band);
    } else {
      const mesh = new THREE.Mesh(this.barrelGeo, this.matBarrel);
      mesh.position.y = 0.51;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const hoop1 = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.035, 6, 14), this.matChestBody);
      hoop1.rotation.x = Math.PI * 0.5;
      hoop1.position.y = 0.26;
      const hoop2 = hoop1.clone();
      hoop2.position.y = 0.78;
      g.add(mesh, hoop1, hoop2);
    }

    const pos = new THREE.Vector3(x, gy, z);
    g.position.copy(pos);
    this.group.add(g);

    this.props.push({
      kind,
      pos,
      radius: 0.72,
      mesh: g,
    });
  }

  public hitPropsInArea(center: THREE.Vector3, radius: number, callbacks: PickupCallbacks): void {
    for (let i = this.props.length - 1; i >= 0; i--) {
      const prop = this.props[i];
      const dx = prop.pos.x - center.x;
      const dz = prop.pos.z - center.z;
      const hitDist = radius + prop.radius;
      if (dx * dx + dz * dz <= hitDist * hitDist) {
        this.breakProp(i, callbacks);
      }
    }
  }

  private breakProp(index: number, callbacks: PickupCallbacks): void {
    const prop = this.props[index];
    this.group.remove(prop.mesh);
    this.props.splice(index, 1);

    // Spawn clay/wood burst shards
    const shardMat = prop.kind === 'pot' ? this.matShardClay : this.matShardWood;
    for (let s = 0; s < 7; s++) {
      const shard = new THREE.Mesh(this.shardGeo, shardMat);
      shard.position.set(prop.pos.x, prop.pos.y + 0.5, prop.pos.z);
      this.group.add(shard);
      const a = rng() * Math.PI * 2;
      const spd = 2.5 + rng() * 4.0;
      this.shards.push({
        mesh: shard,
        vel: new THREE.Vector3(Math.cos(a) * spd, 3.2 + rng() * 3.0, Math.sin(a) * spd),
        rotVel: new THREE.Vector3(rng() * 10, rng() * 10, rng() * 10),
        life: 0,
        maxLife: 0.55 + rng() * 0.25,
      });
    }

    callbacks.onPotBroken(prop.pos);

    // Reward drops!
    const roll = rng();
    if (roll < 0.34) {
      this.spawnPickup('apple', prop.pos, 30, 0);
    } else if (roll < 0.52) {
      this.spawnPickup('magnet', prop.pos, 0, 0);
    } else {
      // Rupee burst!
      this.spawnPickup('xpBlue', prop.pos, 8, 5);
      this.spawnPickup('xpBlue', prop.pos, 8, 5);
      if (roll > 0.85) {
        this.spawnPickup('xpRed', prop.pos, 20, 20);
      }
    }
  }

  public triggerGlobalMagnet(): void {
    this.globalMagnetTimer = 4.5;
    for (let i = 0; i < this.pickups.length; i++) {
      const p = this.pickups[i];
      if (p.kind !== 'chest' && p.kind !== 'apple' && !p.magnetized) {
        p.magnetized = true;
        p.magnetTime = 0;
        const a = rng() * Math.PI * 2;
        p.magnetOutX = Math.cos(a);
        p.magnetOutZ = Math.sin(a);
      }
    }
  }

  private spawnPickupSparkle(playerPos: THREE.Vector3, kind: PickupKind): void {
    const slot = this.sparklePool[this.sparkleCursor];
    this.sparkleCursor = (this.sparkleCursor + 1) % this.sparklePool.length;

    const tint =
      kind === 'xpGold'
        ? COLOR_SPARKLE_GOLD
        : kind === 'xpRed'
          ? COLOR_SPARKLE_RED
          : kind === 'xpBlue'
            ? COLOR_SPARKLE_BLUE
            : kind === 'apple'
              ? COLOR_SPARKLE_APPLE
              : kind === 'magnet'
                ? COLOR_SPARKLE_MAGNET
                : COLOR_SPARKLE_GREEN;

    slot.active = true;
    slot.age = 0;
    slot.maxAge = kind === 'xpGold' || kind === 'magnet' ? 0.34 : 0.25;
    slot.baseSpin = rng() * Math.PI;
    slot.mat.color.copy(tint);
    slot.mat.opacity = 1.0;

    slot.group.visible = true;
    slot.group.position.set(
      playerPos.x + (rng() - 0.5) * 0.28,
      playerPos.y + 1.08 + (rng() - 0.5) * 0.2,
      playerPos.z + (rng() - 0.5) * 0.28,
    );
    slot.core.position.set(0, 0, 0);
    slot.core.scale.set(0.42, 0.42, 1);
    slot.core.material.rotation = slot.baseSpin;

    for (let i = 0; i < slot.sparks.length; i++) {
      const sp = slot.sparks[i];
      const ang = (i / slot.sparks.length) * Math.PI * 2 + (rng() - 0.5) * 0.5;
      sp.dirX = Math.cos(ang) * (0.75 + rng() * 0.45);
      sp.dirY = 0.25 + rng() * 0.65;
      sp.dirZ = Math.sin(ang) * (0.75 + rng() * 0.45);
      sp.sprite.position.set(0, 0, 0);
      sp.sprite.scale.set(0.26, 0.26, 1);
    }
  }

  public update(
    dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    pickupRadius: number,
    isDashing: boolean,
    callbacks: PickupCallbacks,
  ): void {
    const clampedDt = Math.min(dt, 0.05);

    if (this.globalMagnetTimer > 0) {
      this.globalMagnetTimer = Math.max(0, this.globalMagnetTimer - clampedDt);
    }

    // Periodically replenish Hyrule clay pots/barrels around the player
    this.propSpawnTimer -= clampedDt;
    if (this.propSpawnTimer <= 0) {
      this.propSpawnTimer = 5.5;
      if (this.props.length < 14) {
        const a = rng() * Math.PI * 2;
        const d = 16 + rng() * 16;
        this.spawnPropAt(playerPos.x + Math.cos(a) * d, playerPos.z + Math.sin(a) * d);
      }
    }

    // Hero dashing through pots smashes them cleanly!
    if (isDashing) {
      this.hitPropsInArea(playerPos, 1.35, callbacks);
    }

    // Update pickups
    const collectDistSq = 1.05 * 1.05;
    const magnetRadiusSq = pickupRadius * pickupRadius;

    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const p = this.pickups[i];
      p.age += clampedDt;

      // Initial hop physics when dropped
      if (p.age < 0.45 && !p.magnetized) {
        p.vel.y -= 14.5 * clampedDt;
        p.pos.addScaledVector(p.vel, clampedDt);
        const gy = this.getGroundHeight(p.pos.x, p.pos.z) + (p.kind === 'chest' ? 0.0 : 0.48);
        if (p.pos.y < gy) {
          p.pos.y = gy;
          p.vel.set(0, 0, 0);
        }
      }

      const dx = playerPos.x - p.pos.x;
      const dz = playerPos.z - p.pos.z;
      const distSq = dx * dx + dz * dz;

      const canMagnet = p.kind !== 'chest';
      if (canMagnet && !p.magnetized && (distSq <= magnetRadiusSq || this.globalMagnetTimer > 0)) {
        p.magnetized = true;
        p.magnetTime = 0;
        if (distSq > 0.0004) {
          const invD = 1 / Math.sqrt(distSq);
          p.magnetOutX = -dx * invD;
          p.magnetOutZ = -dz * invD;
        } else {
          const a = rng() * Math.PI * 2;
          p.magnetOutX = Math.cos(a);
          p.magnetOutZ = Math.sin(a);
        }
      }

      let postDistSq = distSq;
      if (p.magnetized) {
        p.magnetTime += clampedDt;
        const targetY = playerPos.y + 1.05;
        if (p.magnetTime < 0.08) {
          // Brief ~0.08s outward hop anticipation before accelerating into Link
          const hopEase = 1 - p.magnetTime / 0.08;
          p.pos.x += p.magnetOutX * 5.6 * hopEase * clampedDt;
          p.pos.z += p.magnetOutZ * 5.6 * hopEase * clampedDt;
          p.pos.y += 3.6 * hopEase * clampedDt;
        } else {
          // Accelerating ease-in quadratic/cubic curve toward player chest (snaps cleanly even while dashing)
          const t = p.magnetTime - 0.08;
          const dist = Math.max(0.001, Math.sqrt(distSq));
          const speed = Math.min(56, 10 + t * 28 + t * t * 115 + t * t * t * 160);
          const step = speed * clampedDt;
          if (step >= dist) {
            p.pos.x = playerPos.x;
            p.pos.z = playerPos.z;
            p.pos.y = targetY;
          } else {
            p.pos.x += (dx / dist) * step;
            p.pos.z += (dz / dist) * step;
            p.pos.y += (targetY - p.pos.y) * Math.min(1, clampedDt * (10 + t * 26));
          }
        }
        const ndx = playerPos.x - p.pos.x;
        const ndz = playerPos.z - p.pos.z;
        postDistSq = ndx * ndx + ndz * ndz;
      }

      // Visual spin & hover
      if (p.kind === 'chest') {
        p.mesh.position.set(p.pos.x, this.getGroundHeight(p.pos.x, p.pos.z), p.pos.z);
        p.mesh.rotation.y = Math.sin(elapsed * 0.8 + p.phase) * 0.15;
      } else {
        const hover = p.magnetized ? 0 : Math.sin(elapsed * 3.8 + p.phase) * 0.14;
        p.mesh.position.set(p.pos.x, p.pos.y + hover, p.pos.z);
        p.mesh.rotation.y += clampedDt * (p.magnetized ? 11.0 + p.magnetTime * 14.0 : 2.8);
      }

      // Collect check
      const pickupThresholdSq = p.kind === 'chest' ? 1.65 * 1.65 : collectDistSq;
      if (postDistSq <= pickupThresholdSq) {
        this.group.remove(p.mesh);
        this.pickups.splice(i, 1);

        if (p.kind === 'apple') {
          this.spawnPickupSparkle(playerPos, p.kind);
          callbacks.onHealCollected(p.value, p.pos);
        } else if (p.kind === 'magnet') {
          this.spawnPickupSparkle(playerPos, p.kind);
          this.triggerGlobalMagnet();
          callbacks.onMagnetCollected(p.pos);
        } else if (p.kind === 'chest') {
          callbacks.onChestCollected(p.pos);
        } else {
          this.spawnPickupSparkle(playerPos, p.kind);
          callbacks.onXpCollected(p.value, p.rupees, p.pos);
        }
      }
    }

    // Update pooled HDR pickup sparkle bursts (zero allocations)
    for (let i = 0; i < this.sparklePool.length; i++) {
      const slot = this.sparklePool[i];
      if (!slot.active) continue;
      slot.age += clampedDt;
      const t = slot.age / slot.maxAge;
      if (t >= 1) {
        slot.active = false;
        slot.group.visible = false;
        continue;
      }
      const invT = 1 - t;
      const easeOut = 1 - invT * invT * invT;
      // Crisp pop-in star glint -> quick dissolve
      const coreScale = t < 0.24 ? 0.42 + (t / 0.24) * 0.88 : 1.3 * (1 - ((t - 0.24) / 0.76) * 0.65);
      slot.core.scale.set(coreScale, coreScale, 1);
      slot.mat.rotation = slot.baseSpin + t * 1.15;
      slot.mat.opacity = t < 0.18 ? 1.0 : invT * invT * 1.2;

      const spread = easeOut * 0.92;
      const sparkScale = Math.max(0.04, 0.34 * invT);
      for (let j = 0; j < slot.sparks.length; j++) {
        const sp = slot.sparks[j];
        sp.sprite.position.set(sp.dirX * spread, sp.dirY * spread, sp.dirZ * spread);
        sp.sprite.scale.set(sparkScale, sparkScale, 1);
      }
    }

    // Update pottery/wood shards
    for (let i = this.shards.length - 1; i >= 0; i--) {
      const s = this.shards[i];
      s.life += clampedDt;
      if (s.life >= s.maxLife) {
        this.group.remove(s.mesh);
        this.shards.splice(i, 1);
        continue;
      }
      s.vel.y -= 16 * clampedDt;
      s.mesh.position.addScaledVector(s.vel, clampedDt);
      s.mesh.rotation.x += s.rotVel.x * clampedDt;
      s.mesh.rotation.y += s.rotVel.y * clampedDt;
      const scale = Math.max(0.01, 1 - s.life / s.maxLife);
      s.mesh.scale.setScalar(scale);
    }
  }

  public clearAll(): void {
    for (const p of this.pickups) this.group.remove(p.mesh);
    this.pickups.length = 0;
    for (const prop of this.props) this.group.remove(prop.mesh);
    this.props.length = 0;
    for (const s of this.shards) this.group.remove(s.mesh);
    this.shards.length = 0;
    for (let i = 0; i < this.sparklePool.length; i++) {
      this.sparklePool[i].active = false;
      this.sparklePool[i].group.visible = false;
    }
    this.globalMagnetTimer = 0;
    this.propSpawnTimer = 2.0;
  }

  public dispose(): void {
    this.clearAll();
    for (let i = 0; i < this.sparklePool.length; i++) {
      this.group.remove(this.sparklePool[i].group);
      this.sparklePool[i].mat.dispose();
    }
    this.sparklePool.length = 0;
    this.sparkleTexture.dispose();
    this.scene.remove(this.group);
    this.rupeeGeo.dispose();
    this.appleGeo.dispose();
    this.magnetGeo.dispose();
    this.magnetRingGeo.dispose();
    this.potGeo.dispose();
    this.barrelGeo.dispose();
    this.shardGeo.dispose();
    this.beamGeo.dispose();
    this.matGreen.dispose();
    this.matBlue.dispose();
    this.matRed.dispose();
    this.matGold.dispose();
    this.matApple.dispose();
    this.matStem.dispose();
    this.matMagnet.dispose();
    this.matChestBody.dispose();
    this.matChestGold.dispose();
    this.matPot.dispose();
    this.matPotTrim.dispose();
    this.matBarrel.dispose();
    this.matBeam.dispose();
    this.matShardClay.dispose();
    this.matShardWood.dispose();
  }
}
