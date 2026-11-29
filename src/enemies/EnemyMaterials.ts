import * as THREE from 'three';

/**
 * Shared cel-shaded materials, toon gradient ramp, and reusable primitive geometries
 * for all BotW enemy and boss rigs. Sharing these keeps draw/memory overhead low
 * even with 100+ active enemies on screen.
 */
export interface SharedEnemyResources {
  toonGradient: THREE.DataTexture;
  hitFlashMat: THREE.MeshBasicMaterial;
  shadowMat: THREE.MeshBasicMaterial;
  eliteRingMat: THREE.MeshBasicMaterial;
  bossRingMat: THREE.MeshBasicMaterial;

  // Shared materials by role
  mats: {
    // Chuchu Blue
    chuchuBlueBody: THREE.MeshToonMaterial;
    chuchuBlueCore: THREE.MeshBasicMaterial;
    // Chuchu Fire
    chuchuFireBody: THREE.MeshToonMaterial;
    chuchuFireCore: THREE.MeshBasicMaterial;
    chuchuFireEmber: THREE.MeshBasicMaterial;
    // Chuchu Electric
    chuchuElecBody: THREE.MeshToonMaterial;
    chuchuElecCore: THREE.MeshBasicMaterial;
    chuchuElecSpark: THREE.MeshBasicMaterial;

    // Expressive eyes & outlines
    eyeWhite: THREE.MeshBasicMaterial;
    eyePupil: THREE.MeshBasicMaterial;
    eyeGold: THREE.MeshBasicMaterial;
    eyeCyanGlow: THREE.MeshBasicMaterial;
    eyeCrimsonGlow: THREE.MeshBasicMaterial;
    eyeAmberGlow: THREE.MeshBasicMaterial;
    darkShadow: THREE.MeshBasicMaterial;

    // Boko Raider
    bokoSkin: THREE.MeshToonMaterial;
    bokoEliteSkin: THREE.MeshToonMaterial;
    bokoBelly: THREE.MeshToonMaterial;
    bokoCloth: THREE.MeshToonMaterial;
    bokoHorn: THREE.MeshToonMaterial;
    bokoWood: THREE.MeshToonMaterial;
    bokoSpike: THREE.MeshToonMaterial;

    // Keese
    keeseBody: THREE.MeshToonMaterial;
    keeseWing: THREE.MeshToonMaterial;
    keeseWingInner: THREE.MeshToonMaterial;

    // Stal-Knight
    boneIvory: THREE.MeshToonMaterial;
    rustIron: THREE.MeshToonMaterial;
    shieldWood: THREE.MeshToonMaterial;
    shieldRim: THREE.MeshToonMaterial;

    // Wizzrobe
    wizzRobe: THREE.MeshToonMaterial;
    wizzTrim: THREE.MeshToonMaterial;
    wizzStaff: THREE.MeshToonMaterial;
    wizzOrb: THREE.MeshBasicMaterial;

    // Hinox Boss
    hinoxSkin: THREE.MeshToonMaterial;
    hinoxBelly: THREE.MeshToonMaterial;
    hinoxLoincloth: THREE.MeshToonMaterial;
    hinoxHorn: THREE.MeshToonMaterial;
    hinoxLeaf: THREE.MeshToonMaterial;
    hinoxGoldLoot: THREE.MeshToonMaterial;
    hinoxBlueLoot: THREE.MeshToonMaterial;
    hinoxRubyLoot: THREE.MeshBasicMaterial;

    // Guardian Boss
    guardianStone: THREE.MeshToonMaterial;
    guardianStoneDark: THREE.MeshToonMaterial;
    guardianBronze: THREE.MeshToonMaterial;
    guardianLegJoint: THREE.MeshToonMaterial;

    // VFX materials
    malicePuff: THREE.MeshBasicMaterial;
    cyanPuff: THREE.MeshBasicMaterial;
    firePuff: THREE.MeshBasicMaterial;
    elecPuff: THREE.MeshBasicMaterial;
    bonePuff: THREE.MeshBasicMaterial;
  };

  // Reusable geometries
  geos: {
    unitSphere: THREE.SphereGeometry;
    lowSphere: THREE.SphereGeometry;
    unitBox: THREE.BoxGeometry;
    unitCylinder: THREE.CylinderGeometry;
    unitCone: THREE.ConeGeometry;
    shadowDisc: THREE.CircleGeometry;
    ringThin: THREE.RingGeometry;
    chuchuDome: THREE.LatheGeometry;
    eyeSphere: THREE.SphereGeometry;
    pupilSphere: THREE.SphereGeometry;
    octahedron: THREE.OctahedronGeometry;
  };

  dispose: () => void;
}

function createToonGradientTexture(): THREE.DataTexture {
  // 4 crisp BotW-style cel bands: cool shadow -> mid-shadow -> warm midtone -> bright lit
  const data = new Uint8Array([
    82, 82, 82, 255,
    146, 146, 146, 255,
    212, 212, 212, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function createChuchuDomeGeometry(): THREE.LatheGeometry {
  // Iconic tear-drop / plump jelly blob silhouette with flat bottom & cute pinched tip
  const points: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.46, 0.0),
    new THREE.Vector2(0.56, 0.14),
    new THREE.Vector2(0.57, 0.34),
    new THREE.Vector2(0.50, 0.56),
    new THREE.Vector2(0.36, 0.76),
    new THREE.Vector2(0.18, 0.92),
    new THREE.Vector2(0.06, 1.04),
    new THREE.Vector2(0.0, 1.09),
  ];
  const geo = new THREE.LatheGeometry(points, 14);
  geo.computeVertexNormals();
  return geo;
}

export function createSharedEnemyResources(): SharedEnemyResources {
  const toonGradient = createToonGradientTexture();

  const toon = (
    color: number,
    opts?: {
      emissive?: number;
      emissiveIntensity?: number;
      transparent?: boolean;
      opacity?: number;
      side?: THREE.Side;
    },
  ): THREE.MeshToonMaterial =>
    new THREE.MeshToonMaterial({
      color,
      gradientMap: toonGradient,
      emissive: opts?.emissive ?? 0x000000,
      emissiveIntensity: opts?.emissiveIntensity ?? 0,
      transparent: opts?.transparent ?? false,
      opacity: opts?.opacity ?? 1,
      side: opts?.side ?? THREE.FrontSide,
    });

  const hitFlashMat = new THREE.MeshBasicMaterial({
    color: 0xfff8ec,
  });

  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x102016,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
  });

  const eliteRingMat = new THREE.MeshBasicMaterial({
    color: 0xffc83d,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const bossRingMat = new THREE.MeshBasicMaterial({
    color: 0xff3b5c,
    transparent: true,
    opacity: 0.82,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const mats = {
    // Chuchus — vibrant translucent-feeling cel jelly with luminous core
    chuchuBlueBody: toon(0x22b8ff, {
      emissive: 0x0c4e8c,
      emissiveIntensity: 0.5,
      transparent: true,
      opacity: 0.88,
    }),
    chuchuBlueCore: new THREE.MeshBasicMaterial({
      color: 0x9cf0ff,
      transparent: true,
      opacity: 0.65,
    }),

    chuchuFireBody: toon(0xff4a1c, {
      emissive: 0xb82400,
      emissiveIntensity: 0.65,
      transparent: true,
      opacity: 0.9,
    }),
    chuchuFireCore: new THREE.MeshBasicMaterial({
      color: 0xffe066,
      transparent: true,
      opacity: 0.8,
    }),
    chuchuFireEmber: new THREE.MeshBasicMaterial({
      color: 0xffb703,
    }),

    chuchuElecBody: toon(0xffe12c, {
      emissive: 0x947600,
      emissiveIntensity: 0.55,
      transparent: true,
      opacity: 0.9,
    }),
    chuchuElecCore: new THREE.MeshBasicMaterial({
      color: 0xfffbe0,
      transparent: true,
      opacity: 0.8,
    }),
    chuchuElecSpark: new THREE.MeshBasicMaterial({
      color: 0x7ef9ff,
    }),

    // Eyes & Accents
    eyeWhite: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    eyePupil: new THREE.MeshBasicMaterial({ color: 0x161824 }),
    eyeGold: new THREE.MeshBasicMaterial({ color: 0xffd02b }),
    eyeCyanGlow: new THREE.MeshBasicMaterial({ color: 0x5df2ff }),
    eyeCrimsonGlow: new THREE.MeshBasicMaterial({ color: 0xff2957 }),
    eyeAmberGlow: new THREE.MeshBasicMaterial({ color: 0xff9e1b }),
    darkShadow: new THREE.MeshBasicMaterial({ color: 0x181322 }),

    // Boko Raiders
    bokoSkin: toon(0xd9483b, { emissive: 0x380c08, emissiveIntensity: 0.18 }),
    bokoEliteSkin: toon(0x3a3f7a, { emissive: 0x17183b, emissiveIntensity: 0.25 }),
    bokoBelly: toon(0xf0b297),
    bokoCloth: toon(0x523e2e),
    bokoHorn: toon(0xf2e6c9),
    bokoWood: toon(0x7c4e29),
    bokoSpike: toon(0xded6c0),

    // Keese
    keeseBody: toon(0x412363, { emissive: 0x1d0b33, emissiveIntensity: 0.3 }),
    keeseWing: toon(0x2c1745, { side: THREE.DoubleSide }),
    keeseWingInner: toon(0x6d3b9e, { side: THREE.DoubleSide }),

    // Stal-Knight
    boneIvory: toon(0xf2ebd7, { emissive: 0x2b261c, emissiveIntensity: 0.14 }),
    rustIron: toon(0x6a6360),
    shieldWood: toon(0x825431),
    shieldRim: toon(0x4f4b49),

    // Wizzrobe
    wizzRobe: toon(0x3170de, {
      emissive: 0x10285e,
      emissiveIntensity: 0.3,
      side: THREE.DoubleSide,
    }),
    wizzTrim: toon(0xf5c842, { emissive: 0x5c3e00, emissiveIntensity: 0.25 }),
    wizzStaff: toon(0x7a4b2a),
    wizzOrb: new THREE.MeshBasicMaterial({ color: 0xff62c8 }),

    // Hinox Boss
    hinoxSkin: toon(0xc9624c, { emissive: 0x2e0e08, emissiveIntensity: 0.15 }),
    hinoxBelly: toon(0xebb998),
    hinoxLoincloth: toon(0x473352),
    hinoxHorn: toon(0xece0c5),
    hinoxLeaf: toon(0x58c443),
    hinoxGoldLoot: toon(0xffcf3d, { emissive: 0x523700, emissiveIntensity: 0.25 }),
    hinoxBlueLoot: toon(0x2f8be6, { emissive: 0x0b2547, emissiveIntensity: 0.2 }),
    hinoxRubyLoot: new THREE.MeshBasicMaterial({ color: 0xff305a }),

    // Guardian Boss
    guardianStone: toon(0x52515c, { emissive: 0x15141a, emissiveIntensity: 0.2 }),
    guardianStoneDark: toon(0x32313b),
    guardianBronze: toon(0x9a7545, { emissive: 0x291a08, emissiveIntensity: 0.2 }),
    guardianLegJoint: toon(0x3d3b47),

    // VFX puffs
    malicePuff: new THREE.MeshBasicMaterial({
      color: 0x9b2c7c,
      transparent: true,
      opacity: 0.9,
    }),
    cyanPuff: new THREE.MeshBasicMaterial({
      color: 0x54d8ff,
      transparent: true,
      opacity: 0.9,
    }),
    firePuff: new THREE.MeshBasicMaterial({
      color: 0xff6d24,
      transparent: true,
      opacity: 0.9,
    }),
    elecPuff: new THREE.MeshBasicMaterial({
      color: 0xffe44d,
      transparent: true,
      opacity: 0.9,
    }),
    bonePuff: new THREE.MeshBasicMaterial({
      color: 0xf4ecd8,
      transparent: true,
      opacity: 0.9,
    }),
  };

  const geos = {
    unitSphere: new THREE.SphereGeometry(1, 14, 10),
    lowSphere: new THREE.SphereGeometry(1, 10, 8),
    unitBox: new THREE.BoxGeometry(1, 1, 1),
    unitCylinder: new THREE.CylinderGeometry(1, 1, 1, 10),
    unitCone: new THREE.ConeGeometry(1, 1, 10),
    shadowDisc: new THREE.CircleGeometry(1, 16),
    ringThin: new THREE.RingGeometry(0.82, 1.0, 24),
    chuchuDome: createChuchuDomeGeometry(),
    eyeSphere: new THREE.SphereGeometry(0.14, 10, 8),
    pupilSphere: new THREE.SphereGeometry(0.068, 8, 6),
    octahedron: new THREE.OctahedronGeometry(1, 0),
  };

  geos.shadowDisc.rotateX(-Math.PI / 2);
  geos.ringThin.rotateX(-Math.PI / 2);

  const dispose = () => {
    toonGradient.dispose();
    hitFlashMat.dispose();
    shadowMat.dispose();
    eliteRingMat.dispose();
    bossRingMat.dispose();
    Object.values(mats).forEach((m) => m.dispose());
    Object.values(geos).forEach((g) => g.dispose());
  };

  return {
    toonGradient,
    hitFlashMat,
    shadowMat,
    eliteRingMat,
    bossRingMat,
    mats,
    geos,
    dispose,
  };
}
