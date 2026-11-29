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
  age: number;
  phase: number;
  mesh: THREE.Object3D;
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
    for (const p of this.pickups) {
      if (p.kind !== 'chest' && p.kind !== 'apple') {
        p.magnetized = true;
      }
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
      }

      if (p.magnetized) {
        p.magnetTime += clampedDt;
        const dist = Math.max(0.001, Math.sqrt(distSq));
        // Brief anticipation pull-back then snappy magnetic arc!
        const speed = p.magnetTime < 0.08 ? -4.5 : Math.min(34, 14 + p.magnetTime * 42);
        p.pos.x += (dx / dist) * speed * clampedDt;
        p.pos.z += (dz / dist) * speed * clampedDt;
        const targetY = playerPos.y + 1.05;
        p.pos.y += (targetY - p.pos.y) * Math.min(1, clampedDt * 12);
      }

      // Visual spin & hover
      if (p.kind === 'chest') {
        p.mesh.position.set(p.pos.x, this.getGroundHeight(p.pos.x, p.pos.z), p.pos.z);
        p.mesh.rotation.y = Math.sin(elapsed * 0.8 + p.phase) * 0.15;
      } else {
        const hover = p.magnetized ? 0 : Math.sin(elapsed * 3.8 + p.phase) * 0.14;
        p.mesh.position.set(p.pos.x, p.pos.y + hover, p.pos.z);
        p.mesh.rotation.y += clampedDt * (p.magnetized ? 9.0 : 2.8);
      }

      // Collect check
      const pickupThresholdSq = p.kind === 'chest' ? 1.65 * 1.65 : collectDistSq;
      if (distSq <= pickupThresholdSq) {
        this.group.remove(p.mesh);
        this.pickups.splice(i, 1);

        if (p.kind === 'apple') {
          callbacks.onHealCollected(p.value, p.pos);
        } else if (p.kind === 'magnet') {
          this.triggerGlobalMagnet();
          callbacks.onMagnetCollected(p.pos);
        } else if (p.kind === 'chest') {
          callbacks.onChestCollected(p.pos);
        } else {
          callbacks.onXpCollected(p.value, p.rupees, p.pos);
        }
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
    this.globalMagnetTimer = 0;
    this.propSpawnTimer = 2.0;
  }

  public dispose(): void {
    this.clearAll();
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
