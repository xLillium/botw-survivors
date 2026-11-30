import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { EnemyKind } from '../types';
import type { SharedEnemyResources } from './EnemyMaterials';

export interface EnemyBaseStats {
  name: string;
  subtitle?: string;
  radius: number;
  hp: number;
  speed: number;
  damage: number;
  xpValue: number;
  hoverHeight: number;
  knockbackResist: number;
  deathColor: number;
  isBossDefault?: boolean;
}

export const ENEMY_BASE_STATS: Record<EnemyKind, EnemyBaseStats> = {
  chuchuBlue: {
    name: 'Blue Chuchu',
    radius: 0.62,
    hp: 34,
    speed: 3.1,
    damage: 9,
    xpValue: 5,
    hoverHeight: 0,
    knockbackResist: 0.0,
    deathColor: 0x38c9ff,
  },
  chuchuFire: {
    name: 'Fire Chuchu',
    radius: 0.66,
    hp: 52,
    speed: 3.6,
    damage: 14,
    xpValue: 8,
    hoverHeight: 0,
    knockbackResist: 0.1,
    deathColor: 0xff5e24,
  },
  chuchuElectric: {
    name: 'Electric Chuchu',
    radius: 0.66,
    hp: 58,
    speed: 4.1,
    damage: 15,
    xpValue: 9,
    hoverHeight: 0,
    knockbackResist: 0.1,
    deathColor: 0xffe33b,
  },
  boko: {
    name: 'Boko Raider',
    radius: 0.72,
    hp: 68,
    speed: 4.2,
    damage: 14,
    xpValue: 10,
    hoverHeight: 0,
    knockbackResist: 0.18,
    deathColor: 0xab327e,
  },
  keese: {
    name: 'Keese',
    radius: 0.52,
    hp: 26,
    speed: 5.5,
    damage: 10,
    xpValue: 6,
    hoverHeight: 1.35,
    knockbackResist: 0.0,
    deathColor: 0x8038c4,
  },
  stalknight: {
    name: 'Stal-Knight',
    radius: 0.75,
    hp: 95,
    speed: 3.7,
    damage: 17,
    xpValue: 14,
    hoverHeight: 0,
    knockbackResist: 0.25,
    deathColor: 0xeee5cd,
  },
  wizzrobe: {
    name: 'Wizzrobe Caster',
    radius: 0.72,
    hp: 115,
    speed: 3.4,
    damage: 16,
    xpValue: 18,
    hoverHeight: 0.65,
    knockbackResist: 0.2,
    deathColor: 0xd147ff,
  },
  hinox: {
    name: 'Hinox Brute',
    subtitle: 'Cyclops of Hyrule Field',
    radius: 1.85,
    hp: 1350,
    speed: 2.7,
    damage: 28,
    xpValue: 120,
    hoverHeight: 0,
    knockbackResist: 0.85,
    deathColor: 0xaa2e78,
    isBossDefault: true,
  },
  guardian: {
    name: 'Ancient Stalker Guardian',
    subtitle: 'Relic of the Calamity',
    radius: 2.05,
    hp: 2100,
    speed: 2.85,
    damage: 32,
    xpValue: 200,
    hoverHeight: 0,
    knockbackResist: 0.92,
    deathColor: 0x2be8ff,
    isBossDefault: true,
  },
};

export interface GuardianLegJoints {
  hip: THREE.Group;
  upper: THREE.Group;
  lower: THREE.Group;
  baseAngle: number;
  phaseOffset: number;
}

export interface FlashMeshRef {
  mesh: THREE.Mesh;
  baseMaterial: THREE.Material | THREE.Material[];
}

export interface EnemyRig {
  root: THREE.Group;
  visualRoot: THREE.Group;
  shadow: THREE.Mesh;
  ring?: THREE.Mesh;
  bodyGroup: THREE.Group;
  head?: THREE.Group;
  leftArm?: THREE.Group;
  rightArm?: THREE.Group;
  leftLeg?: THREE.Group;
  rightLeg?: THREE.Group;
  leftWing?: THREE.Group;
  rightWing?: THREE.Group;
  orbitDecor?: THREE.Group;
  staffOrb?: THREE.Mesh;
  guardianHead?: THREE.Group;
  guardianEye?: THREE.Mesh;
  guardianLegs?: GuardianLegJoints[];
  guardianGlowMat?: THREE.MeshBasicMaterial;
  hinoxEye?: THREE.Mesh;
  flashMeshes: FlashMeshRef[];
  ownedMaterials: THREE.Material[];
  ownedGeometries: THREE.BufferGeometry[];
  isFlashing: boolean;
}

interface MergedPartSpec {
  geo: THREE.BufferGeometry;
  pos: [number, number, number];
  scale?: [number, number, number];
  rot?: [number, number, number];
}

const MERGE_TMP_MAT = new THREE.Matrix4();
const MERGE_TMP_POS = new THREE.Vector3();
const MERGE_TMP_SCALE = new THREE.Vector3();
const MERGE_TMP_EULER = new THREE.Euler();
const MERGE_TMP_QUAT = new THREE.Quaternion();

function addMesh(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  pos: [number, number, number],
  scale: [number, number, number] = [1, 1, 1],
  rot: [number, number, number] = [0, 0, 0],
  flashMeshes?: FlashMeshRef[],
  castShadow = false,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(pos[0], pos[1], pos[2]);
  m.scale.set(scale[0], scale[1], scale[2]);
  m.rotation.set(rot[0], rot[1], rot[2]);
  m.castShadow = castShadow;
  if (!castShadow) {
    m.userData.skipDepthPrepass = true;
  }
  parent.add(m);
  if (flashMeshes) {
    flashMeshes.push({ mesh: m, baseMaterial: mat });
  }
  return m;
}

/**
 * Merges multiple static primitives sharing one material inside an articulated boss group
 * into a single draw call while registering the merged BufferGeometry in ownedGeometries.
 */
function addMergedMesh(
  parent: THREE.Object3D,
  parts: readonly MergedPartSpec[],
  mat: THREE.Material,
  ownedGeometries: THREE.BufferGeometry[],
  flashMeshes?: FlashMeshRef[],
  castShadow = false,
): THREE.Mesh {
  const normalized: THREE.BufferGeometry[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
    const s = p.scale ?? [1, 1, 1];
    const r = p.rot ?? [0, 0, 0];
    MERGE_TMP_POS.set(p.pos[0], p.pos[1], p.pos[2]);
    MERGE_TMP_EULER.set(r[0], r[1], r[2]);
    MERGE_TMP_QUAT.setFromEuler(MERGE_TMP_EULER);
    MERGE_TMP_SCALE.set(s[0], s[1], s[2]);
    MERGE_TMP_MAT.compose(MERGE_TMP_POS, MERGE_TMP_QUAT, MERGE_TMP_SCALE);
    g.applyMatrix4(MERGE_TMP_MAT);
    if (!g.getAttribute('normal')) {
      g.computeVertexNormals();
    }
    if (!g.getAttribute('uv')) {
      const count = g.getAttribute('position').count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') {
        g.deleteAttribute(key);
      }
    }
    normalized.push(g);
  }
  const merged = mergeGeometries(normalized, false);
  for (let i = 0; i < normalized.length; i++) {
    normalized[i].dispose();
  }
  if (!merged) {
    throw new Error('EnemyFactory: mergeGeometries failed for boss part batch');
  }
  ownedGeometries.push(merged);
  const m = new THREE.Mesh(merged, mat);
  m.castShadow = castShadow;
  if (!castShadow) {
    m.userData.skipDepthPrepass = true;
  }
  parent.add(m);
  if (flashMeshes) {
    flashMeshes.push({ mesh: m, baseMaterial: mat });
  }
  return m;
}

export function createEnemyRig(
  kind: EnemyKind,
  res: SharedEnemyResources,
  options: { isElite?: boolean; isBoss?: boolean } = {},
): EnemyRig {
  const stats = ENEMY_BASE_STATS[kind];
  const isBoss = Boolean(options.isBoss || stats.isBossDefault);
  const isElite = Boolean(options.isElite && !isBoss);

  const root = new THREE.Group();
  const visualRoot = new THREE.Group();
  root.add(visualRoot);

  const bodyGroup = new THREE.Group();
  visualRoot.add(bodyGroup);

  const flashMeshes: FlashMeshRef[] = [];
  const ownedMaterials: THREE.Material[] = [];
  const ownedGeometries: THREE.BufferGeometry[] = [];

  // Ground-anchored soft radial contact shadow disc
  const shadow = new THREE.Mesh(res.geos.shadowDisc, res.shadowMat);
  const shadowRadius = stats.radius * (isElite ? 1.32 : 1.18);
  shadow.scale.set(shadowRadius, 1, shadowRadius);
  shadow.position.y = 0.045;
  shadow.renderOrder = 1;
  root.add(shadow);

  let ring: THREE.Mesh | undefined;
  if (isElite || isBoss) {
    ring = new THREE.Mesh(
      res.geos.ringThin,
      isBoss ? res.bossRingMat : res.eliteRingMat,
    );
    const ringRadius = stats.radius * (isBoss ? 1.25 : 1.32);
    ring.scale.set(ringRadius, 1, ringRadius);
    ring.position.y = 0.06;
    root.add(ring);
  }

  const rig: EnemyRig = {
    root,
    visualRoot,
    shadow,
    ring,
    bodyGroup,
    flashMeshes,
    ownedMaterials,
    ownedGeometries,
    isFlashing: false,
  };

  switch (kind) {
    case 'chuchuBlue':
    case 'chuchuFire':
    case 'chuchuElectric':
      buildChuchu(rig, kind, res);
      break;
    case 'boko':
      buildBoko(rig, res, isElite);
      break;
    case 'keese':
      buildKeese(rig, res);
      break;
    case 'stalknight':
      buildStalKnight(rig, res);
      break;
    case 'wizzrobe':
      buildWizzrobe(rig, res);
      break;
    case 'hinox':
      buildHinox(rig, res);
      break;
    case 'guardian':
      buildGuardian(rig, res);
      break;
  }

  if (isElite) {
    visualRoot.scale.multiplyScalar(1.24);
  }

  return rig;
}

function buildChuchu(
  rig: EnemyRig,
  kind: 'chuchuBlue' | 'chuchuFire' | 'chuchuElectric',
  res: SharedEnemyResources,
): void {
  const { bodyGroup, flashMeshes } = rig;
  // Crisp, bouncy Chuchu scale relative to Kael
  bodyGroup.scale.setScalar(0.84);
  const bodyMat =
    kind === 'chuchuBlue'
      ? res.mats.chuchuBlueBody
      : kind === 'chuchuFire'
        ? res.mats.chuchuFireBody
        : res.mats.chuchuElecBody;
  const coreMat =
    kind === 'chuchuBlue'
      ? res.mats.chuchuBlueCore
      : kind === 'chuchuFire'
        ? res.mats.chuchuFireCore
        : res.mats.chuchuElecCore;

  // Plump glossy tear-drop jelly dome
  const dome = addMesh(
    bodyGroup,
    res.geos.chuchuDome,
    bodyMat,
    [0, 0, 0],
    [1.08, 1.05, 1.08],
    [0, 0, 0],
    flashMeshes,
  );
  dome.renderOrder = 2;

  // Inner luminous translucent core blob
  addMesh(bodyGroup, res.geos.lowSphere, coreMat, [0, 0.38, 0], [0.34, 0.3, 0.34]);

  // BotW yellow-magenta-violet ringed eyes (ref-016), rotated -PI/2 around Y so texture center faces +Z
  // Note: scale[0] becomes Z depth after -PI/2 Y rotation, scale[1] is Y height, scale[2] is X width
  for (const side of [-1, 1]) {
    addMesh(
      bodyGroup,
      res.geos.eyeSphere,
      res.mats.chuchuEye,
      [side * 0.22, 0.46, 0.49],
      [0.78, 1.26, 1.2],
      [0, -Math.PI / 2 + side * 0.22, 0],
    );
  }

  // Elemental personality accents
  if (kind === 'chuchuFire') {
    // Cheeky fierce eyebrows + orbiting glowing embers
    for (const side of [-1, 1]) {
      addMesh(
        bodyGroup,
        res.geos.unitBox,
        res.mats.chuchuFireCore,
        [side * 0.22, 0.62, 0.51],
        [0.24, 0.055, 0.06],
        [0, 0, -side * 0.35],
      );
    }
    const orbit = new THREE.Group();
    orbit.position.y = 0.58;
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      addMesh(
        orbit,
        res.geos.octahedron,
        res.mats.chuchuFireEmber,
        [Math.cos(a) * 0.72, (i % 2) * 0.26, Math.sin(a) * 0.72],
        [0.09, 0.14, 0.09],
      );
    }
    bodyGroup.add(orbit);
    rig.orbitDecor = orbit;
  } else if (kind === 'chuchuElectric') {
    // Crackling lightning ear-sparks / orbiting electric shards
    const orbit = new THREE.Group();
    orbit.position.y = 0.56;
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      addMesh(
        orbit,
        res.geos.octahedron,
        res.mats.chuchuElecSpark,
        [Math.cos(a) * 0.74, (i % 2 === 0 ? 0.18 : -0.05), Math.sin(a) * 0.74],
        [0.07, 0.18, 0.07],
        [0.2, a, 0.5],
      );
    }
    bodyGroup.add(orbit);
    rig.orbitDecor = orbit;
  }
}

function buildBoko(rig: EnemyRig, res: SharedEnemyResources, isElite: boolean): void {
  const { bodyGroup, flashMeshes } = rig;
  const skinMat = isElite ? res.mats.bokoEliteSkin : res.mats.bokoSkin;

  // Plump stylized goblin torso
  addMesh(bodyGroup, res.geos.unitSphere, skinMat, [0, 0.76, 0], [0.42, 0.44, 0.36], [0, 0, 0], flashMeshes);
  // Warm cream belly patch
  addMesh(bodyGroup, res.geos.lowSphere, res.mats.bokoBelly, [0, 0.72, 0.22], [0.27, 0.29, 0.2], [0, 0, 0], flashMeshes);
  // Ragged cloth loincloth wrap
  addMesh(bodyGroup, res.geos.unitCylinder, res.mats.bokoCloth, [0, 0.45, 0], [0.43, 0.24, 0.37], [0, 0, 0], flashMeshes);

  // Head group (hunched forward goblin posture matching ref-007)
  const head = new THREE.Group();
  head.position.set(0, 1.2, 0.12);
  bodyGroup.add(head);
  rig.head = head;

  // Cranium
  addMesh(head, res.geos.unitSphere, skinMat, [0, 0, 0], [0.35, 0.3, 0.33], [0, 0, 0], flashMeshes);
  // Wide goblin snout
  addMesh(head, res.geos.unitSphere, res.mats.bokoBelly, [0, -0.06, 0.28], [0.25, 0.15, 0.19], [0, 0, 0], flashMeshes);
  // Cute fierce tusks
  for (const side of [-1, 1]) {
    addMesh(head, res.geos.unitCone, res.mats.bokoHorn, [side * 0.13, 0.02, 0.36], [0.045, 0.14, 0.045], [0.35, 0, -side * 0.2]);
  }
  // Single iconic curved horn on forehead
  addMesh(head, res.geos.unitCone, res.mats.bokoHorn, [0, 0.32, 0.06], [0.095, 0.34, 0.095], [0.35, 0, 0]);
  // Wide sweeping pointed goblin ears (strong overhead silhouette landmark, ref-007)
  for (const side of [-1, 1]) {
    addMesh(
      head,
      res.geos.unitCone,
      skinMat,
      [side * 0.48, 0.08, -0.02],
      [0.15, 0.48, 0.09],
      [0, 0, -side * 1.28],
      flashMeshes,
    );
  }
  // High-contrast goblin eyes
  for (const side of [-1, 1]) {
    addMesh(head, res.geos.eyeSphere, res.mats.eyeGold, [side * 0.14, 0.06, 0.28], [0.85, 0.85, 0.58]);
    addMesh(head, res.geos.pupilSphere, res.mats.eyePupil, [side * 0.14, 0.06, 0.35], [0.78, 0.88, 0.5]);
  }

  // Articulated arms
  const leftArm = new THREE.Group();
  leftArm.position.set(-0.46, 0.95, 0);
  bodyGroup.add(leftArm);
  addMesh(leftArm, res.geos.unitCylinder, skinMat, [0, -0.22, 0.04], [0.11, 0.46, 0.11], [0.2, 0, 0.18], flashMeshes);
  addMesh(leftArm, res.geos.lowSphere, skinMat, [-0.04, -0.44, 0.08], [0.12, 0.12, 0.12], [0, 0, 0], flashMeshes);
  rig.leftArm = leftArm;

  const rightArm = new THREE.Group();
  rightArm.position.set(0.46, 0.95, 0);
  bodyGroup.add(rightArm);
  addMesh(rightArm, res.geos.unitCylinder, skinMat, [0, -0.22, 0.08], [0.11, 0.46, 0.11], [-0.45, 0, -0.18], flashMeshes);
  // Spiked Boko wooden club!
  const club = new THREE.Group();
  club.position.set(0.06, -0.38, 0.24);
  club.rotation.set(0.65, 0, -0.1);
  rightArm.add(club);
  addMesh(club, res.geos.unitCylinder, res.mats.bokoWood, [0, 0.25, 0], [0.06, 0.5, 0.06]);
  addMesh(club, res.geos.unitSphere, res.mats.bokoWood, [0, 0.54, 0], [0.16, 0.22, 0.16]);
  // Bone spikes on club head
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    addMesh(
      club,
      res.geos.unitCone,
      res.mats.bokoSpike,
      [Math.cos(a) * 0.17, 0.56, Math.sin(a) * 0.17],
      [0.045, 0.15, 0.045],
      [Math.sin(a) * 1.4, 0, -Math.cos(a) * 1.4],
    );
  }
  rig.rightArm = rightArm;

  // Stubby energetic legs
  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.2, 0.38, 0);
  bodyGroup.add(leftLeg);
  addMesh(leftLeg, res.geos.unitCylinder, skinMat, [0, -0.18, 0], [0.12, 0.36, 0.12], [0, 0, 0], flashMeshes);
  rig.leftLeg = leftLeg;

  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.2, 0.38, 0);
  bodyGroup.add(rightLeg);
  addMesh(rightLeg, res.geos.unitCylinder, skinMat, [0, -0.18, 0], [0.12, 0.36, 0.12], [0, 0, 0], flashMeshes);
  rig.rightLeg = rightLeg;
}

function buildKeese(rig: EnemyRig, res: SharedEnemyResources): void {
  const { bodyGroup, flashMeshes } = rig;

  // Cute-spooky plump violet bat body
  addMesh(bodyGroup, res.geos.unitSphere, res.mats.keeseBody, [0, 0, 0], [0.3, 0.32, 0.32], [0, 0, 0], flashMeshes);
  // Tufted pointy bat ears
  for (const side of [-1, 1]) {
    addMesh(bodyGroup, res.geos.unitCone, res.mats.keeseBody, [side * 0.18, 0.31, -0.02], [0.09, 0.24, 0.07], [0, 0, -side * 0.35], flashMeshes);
  }
  // Iconic single HUGE glowing golden-amber eye with vertical slit pupil!
  addMesh(bodyGroup, res.geos.eyeSphere, res.mats.eyeGold, [0, 0.03, 0.27], [1.52, 1.52, 0.75]);
  addMesh(bodyGroup, res.geos.unitBox, res.mats.eyePupil, [0, 0.03, 0.37], [0.06, 0.23, 0.04]);
  // Tiny fangs under eye
  for (const side of [-1, 1]) {
    addMesh(bodyGroup, res.geos.unitCone, res.mats.eyeWhite, [side * 0.08, -0.18, 0.26], [0.03, 0.09, 0.03], [Math.PI, 0, 0]);
  }

  // Articulated flapping bat wings (left & right)
  const makeWing = (side: -1 | 1): THREE.Group => {
    const wing = new THREE.Group();
    wing.position.set(side * 0.24, 0.06, -0.02);
    // Inner wing membrane panel
    addMesh(wing, res.geos.unitBox, res.mats.keeseWing, [side * 0.32, 0.06, -0.02], [0.58, 0.36, 0.035], [0, 0, side * 0.12], flashMeshes);
    // Outer pointed wing tip
    addMesh(wing, res.geos.unitCone, res.mats.keeseWingInner, [side * 0.76, 0.14, -0.02], [0.22, 0.44, 0.035], [0, 0, -side * 1.38], flashMeshes);
    // Wing top bone ridge
    addMesh(wing, res.geos.unitBox, res.mats.keeseBody, [side * 0.36, 0.24, 0], [0.68, 0.06, 0.06], [0, 0, side * 0.16]);
    bodyGroup.add(wing);
    return wing;
  };

  rig.leftWing = makeWing(-1);
  rig.rightWing = makeWing(1);
}

function buildStalKnight(rig: EnemyRig, res: SharedEnemyResources): void {
  const { bodyGroup, flashMeshes } = rig;
  const bone = res.mats.boneIvory;

  // Spine + pelvis
  addMesh(bodyGroup, res.geos.unitCylinder, bone, [0, 0.85, 0], [0.08, 0.62, 0.08], [0, 0, 0], flashMeshes);
  addMesh(bodyGroup, res.geos.unitBox, bone, [0, 0.56, 0], [0.34, 0.14, 0.2], [0, 0, 0], flashMeshes);

  // Ribcage bars (3 clean iconic horizontal bone arcs)
  for (let i = 0; i < 3; i++) {
    const y = 0.78 + i * 0.13;
    const w = 0.38 - i * 0.02;
    addMesh(bodyGroup, res.geos.unitBox, bone, [0, y, 0.04], [w, 0.055, 0.24], [0, 0, 0], flashMeshes);
  }
  // Collarbone shoulders + darker articulated joint accents for crisp tonal separation
  addMesh(bodyGroup, res.geos.unitBox, bone, [0, 1.14, 0], [0.56, 0.07, 0.12], [0, 0, 0], flashMeshes);
  addMesh(bodyGroup, res.geos.unitCylinder, res.mats.boneJoint, [0, 1.24, 0], [0.075, 0.14, 0.075]);
  for (const side of [-1, 1]) {
    addMesh(bodyGroup, res.geos.lowSphere, res.mats.boneJoint, [side * 0.31, 1.12, 0], [0.095, 0.095, 0.095]);
  }

  // Expressive Ivory Skull Head
  const head = new THREE.Group();
  head.position.set(0, 1.4, 0.02);
  bodyGroup.add(head);
  rig.head = head;

  addMesh(head, res.geos.unitSphere, bone, [0, 0.05, 0], [0.27, 0.26, 0.26], [0, 0, 0], flashMeshes);
  // Clacky jawbone
  addMesh(head, res.geos.unitBox, bone, [0, -0.15, 0.08], [0.22, 0.13, 0.2], [0, 0, 0], flashMeshes);
  // Dark recessed sockets + glowing cyan-violet eye flames
  for (const side of [-1, 1]) {
    addMesh(head, res.geos.lowSphere, res.mats.darkShadow, [side * 0.1, 0.05, 0.21], [0.085, 0.085, 0.06]);
    addMesh(head, res.geos.pupilSphere, res.mats.eyeCyanGlow, [side * 0.1, 0.05, 0.26], [0.75, 0.75, 0.65]);
  }
  // Nose notch
  addMesh(head, res.geos.unitCone, res.mats.darkShadow, [0, -0.04, 0.24], [0.04, 0.08, 0.04]);

  // Left arm + Buckler shield
  const leftArm = new THREE.Group();
  leftArm.position.set(-0.34, 1.12, 0);
  bodyGroup.add(leftArm);
  addMesh(leftArm, res.geos.unitCylinder, bone, [0, -0.24, 0.06], [0.055, 0.48, 0.055], [-0.45, 0, 0.15], flashMeshes);
  // Round wooden/iron buckler shield
  const shield = new THREE.Group();
  shield.position.set(-0.14, -0.34, 0.22);
  shield.rotation.set(0.15, -0.45, 0);
  leftArm.add(shield);
  addMesh(shield, res.geos.unitCylinder, res.mats.shieldWood, [0, 0, 0], [0.34, 0.06, 0.34], [Math.PI / 2, 0, 0]);
  addMesh(shield, res.geos.unitSphere, res.mats.shieldRim, [0, 0, 0.05], [0.1, 0.1, 0.06]);
  rig.leftArm = leftArm;

  // Right arm + Rusty broadsword
  const rightArm = new THREE.Group();
  rightArm.position.set(0.34, 1.12, 0);
  bodyGroup.add(rightArm);
  addMesh(rightArm, res.geos.unitCylinder, bone, [0, -0.24, 0.08], [0.055, 0.48, 0.055], [-0.55, 0, -0.15], flashMeshes);
  const sword = new THREE.Group();
  sword.position.set(0.06, -0.38, 0.26);
  sword.rotation.set(0.75, 0, -0.08);
  rightArm.add(sword);
  addMesh(sword, res.geos.unitBox, res.mats.shieldRim, [0, 0.04, 0], [0.22, 0.05, 0.05]);
  addMesh(sword, res.geos.unitBox, res.mats.rustIron, [0, 0.44, 0], [0.09, 0.72, 0.03]);
  addMesh(sword, res.geos.unitCone, res.mats.rustIron, [0, 0.86, 0], [0.065, 0.14, 0.03]);
  rig.rightArm = rightArm;

  // Bone legs
  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.14, 0.52, 0);
  bodyGroup.add(leftLeg);
  addMesh(leftLeg, res.geos.unitCylinder, bone, [0, -0.26, 0], [0.06, 0.52, 0.06], [0, 0, 0], flashMeshes);
  rig.leftLeg = leftLeg;

  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.14, 0.52, 0);
  bodyGroup.add(rightLeg);
  addMesh(rightLeg, res.geos.unitCylinder, bone, [0, -0.26, 0], [0.06, 0.52, 0.06], [0, 0, 0], flashMeshes);
  rig.rightLeg = rightLeg;
}

function buildWizzrobe(rig: EnemyRig, res: SharedEnemyResources): void {
  const { bodyGroup, flashMeshes } = rig;

  // Flowing draped mage robe
  addMesh(bodyGroup, res.geos.unitCone, res.mats.wizzRobe, [0, 0.62, 0], [0.54, 1.24, 0.54], [0, 0, 0], flashMeshes);
  // Bright gold hem trim ring
  addMesh(bodyGroup, res.geos.unitCylinder, res.mats.wizzTrim, [0, 0.07, 0], [0.54, 0.11, 0.54], [0, 0, 0], flashMeshes);
  // Golden shoulder mantle
  addMesh(bodyGroup, res.geos.unitCone, res.mats.wizzTrim, [0, 1.05, 0], [0.42, 0.34, 0.42], [0, 0, 0], flashMeshes);

  // Hooded whimsical head
  const head = new THREE.Group();
  head.position.set(0, 1.32, 0.02);
  bodyGroup.add(head);
  rig.head = head;

  // Pointed curved wizard hood
  addMesh(head, res.geos.unitCone, res.mats.wizzRobe, [0, 0.2, -0.05], [0.36, 0.64, 0.38], [-0.24, 0, 0], flashMeshes);
  // Shadowed hood face opening
  addMesh(head, res.geos.lowSphere, res.mats.darkShadow, [0, 0.02, 0.13], [0.22, 0.22, 0.18]);
  // Two mischievous glowing golden-amber eyes peering from shadow
  for (const side of [-1, 1]) {
    addMesh(head, res.geos.pupilSphere, res.mats.eyeAmberGlow, [side * 0.09, 0.04, 0.29], [0.95, 0.72, 0.6]);
  }

  // Wide flowing left sleeve
  const leftArm = new THREE.Group();
  leftArm.position.set(-0.34, 0.96, 0.04);
  bodyGroup.add(leftArm);
  addMesh(leftArm, res.geos.unitCone, res.mats.wizzRobe, [-0.14, -0.18, 0.1], [0.18, 0.5, 0.18], [0.5, 0, 0.45], flashMeshes);
  rig.leftArm = leftArm;

  // Right sleeve + glowing Rune Staff!
  const rightArm = new THREE.Group();
  rightArm.position.set(0.34, 0.96, 0.04);
  bodyGroup.add(rightArm);
  addMesh(rightArm, res.geos.unitCone, res.mats.wizzRobe, [0.14, -0.18, 0.1], [0.18, 0.5, 0.18], [0.5, 0, -0.45], flashMeshes);

  // Staff shaft & spinning glowing arcane orb
  const staff = new THREE.Group();
  staff.position.set(0.24, -0.14, 0.26);
  staff.rotation.set(0.22, 0, -0.12);
  rightArm.add(staff);
  addMesh(staff, res.geos.unitCylinder, res.mats.wizzStaff, [0, 0.1, 0], [0.045, 1.45, 0.045]);
  addMesh(staff, res.geos.unitCylinder, res.mats.wizzTrim, [0, 0.82, 0], [0.12, 0.1, 0.12]);
  const orb = addMesh(staff, res.geos.octahedron, res.mats.wizzOrb, [0, 1.0, 0], [0.18, 0.22, 0.18]);
  rig.staffOrb = orb;
  rig.rightArm = rightArm;
}

function buildHinox(rig: EnemyRig, res: SharedEnemyResources): void {
  const { bodyGroup, flashMeshes, ownedGeometries } = rig;
  const skin = res.mats.hinoxSkin;

  // Massive towering rotund cyclops torso (ref-012 matte mottled burgundy-umber hide, casts grounded shadow)
  addMesh(bodyGroup, res.geos.unitSphere, skin, [0, 1.72, 0], [1.22, 1.24, 1.04], [0, 0, 0], flashMeshes, true);
  // Distinct lighter dusty-ochre belly patch
  addMesh(bodyGroup, res.geos.unitSphere, res.mats.hinoxBelly, [0, 1.54, 0.56], [0.86, 0.88, 0.58], [0, 0, 0], flashMeshes, true);
  // Weathered olive-grey tattered loincloth & draped shoulder rags merged into 1 draw call
  addMergedMesh(
    bodyGroup,
    [
      { geo: res.geos.unitCylinder, pos: [0, 0.96, 0], scale: [1.18, 0.58, 1.02] },
      { geo: res.geos.unitBox, pos: [-0.92, 2.38, -0.04], scale: [0.44, 0.62, 0.54], rot: [0.08, 0, 0.24] },
      { geo: res.geos.unitBox, pos: [0.92, 2.38, -0.04], scale: [0.44, 0.62, 0.54], rot: [0.08, 0, -0.24] },
    ],
    res.mats.hinoxLoincloth,
    ownedGeometries,
    flashMeshes,
    true,
  );

  // Iconic BotW Hinox Loot Necklace across chest (braided rope tucked cleanly below chin)
  const necklace = new THREE.Group();
  necklace.position.set(0, 2.2, 0.68);
  bodyGroup.add(necklace);
  addMesh(necklace, res.geos.unitCylinder, res.mats.hinoxRope, [0, 0.12, -0.1], [0.76, 0.055, 0.48]);
  // Hanging mini golden blade
  addMesh(necklace, res.geos.unitBox, res.mats.hinoxGoldLoot, [-0.44, -0.18, 0.14], [0.12, 0.52, 0.06], [0, 0, 0.25]);
  // Hanging blue shield charm
  addMesh(necklace, res.geos.unitBox, res.mats.hinoxBlueLoot, [0.44, -0.16, 0.14], [0.32, 0.36, 0.08], [0, 0, -0.22]);
  // Center glowing ruby amulet
  addMesh(necklace, res.geos.octahedron, res.mats.hinoxRubyLoot, [0, -0.2, 0.24], [0.17, 0.23, 0.14]);

  // Cyclops Head + Horned Brow + Single Vivid Gold-Violet Cyclops Eye (ref-012)
  const head = new THREE.Group();
  head.position.set(0, 2.84, 0.18);
  bodyGroup.add(head);
  rig.head = head;

  // Cranium + furrowed brow ridge + giant ears merged into 1 draw call
  addMergedMesh(
    head,
    [
      { geo: res.geos.unitSphere, pos: [0, 0, 0], scale: [0.74, 0.64, 0.68] },
      { geo: res.geos.unitBox, pos: [0, 0.34, 0.5], scale: [0.9, 0.18, 0.32], rot: [0.14, 0, 0] },
      { geo: res.geos.unitCone, pos: [-0.84, 0.04, -0.04], scale: [0.22, 0.58, 0.14], rot: [0, 0, 1.3] },
      { geo: res.geos.unitCone, pos: [0.84, 0.04, -0.04], scale: [0.22, 0.58, 0.14], rot: [0, 0, -1.3] },
    ],
    skin,
    ownedGeometries,
    flashMeshes,
    true,
  );
  // Center horn + twin side brow horns + lower tusk fangs merged into 1 draw call
  addMergedMesh(
    head,
    [
      { geo: res.geos.unitCone, pos: [0, 0.68, 0.16], scale: [0.22, 0.56, 0.22], rot: [0.25, 0, 0] },
      { geo: res.geos.unitCone, pos: [-0.52, 0.42, 0.24], scale: [0.13, 0.34, 0.13], rot: [0.2, 0, 0.65] },
      { geo: res.geos.unitCone, pos: [0.52, 0.42, 0.24], scale: [0.13, 0.34, 0.13], rot: [0.2, 0, -0.65] },
      { geo: res.geos.unitCone, pos: [-0.22, -0.18, 0.54], scale: [0.075, 0.2, 0.075], rot: [0.2, 0, 0] },
      { geo: res.geos.unitCone, pos: [0.22, -0.18, 0.54], scale: [0.075, 0.2, 0.075], rot: [0.2, 0, 0] },
    ],
    res.mats.hinoxHorn,
    ownedGeometries,
    undefined,
    false,
  );
  // HUGE Single Vivid Gold-Violet Cyclops Eye (rotated -PI/2 around Y so texture center faces +Z)
  rig.hinoxEye = addMesh(
    head,
    res.geos.unitSphere,
    res.mats.hinoxEye,
    [0, 0.08, 0.55],
    [0.24, 0.34, 0.37],
    [0, -Math.PI / 2, 0],
  );
  // Big lower jaw
  addMesh(head, res.geos.unitBox, res.mats.hinoxBelly, [0, -0.34, 0.4], [0.56, 0.22, 0.32], [0, 0, 0], flashMeshes, false);

  // Massive muscular left arm (merged bicep + fist)
  const leftArm = new THREE.Group();
  leftArm.position.set(-1.26, 2.24, 0);
  bodyGroup.add(leftArm);
  addMergedMesh(
    leftArm,
    [
      { geo: res.geos.unitCylinder, pos: [0, -0.62, 0.08], scale: [0.34, 1.32, 0.34], rot: [0.18, 0, 0.18] },
      { geo: res.geos.unitSphere, pos: [-0.14, -1.26, 0.2], scale: [0.38, 0.36, 0.38] },
    ],
    skin,
    ownedGeometries,
    flashMeshes,
    true,
  );
  rig.leftArm = leftArm;

  // Massive right arm gripping a GIANT Weathered Bark & Moss Tree-Trunk Club!
  const rightArm = new THREE.Group();
  rightArm.position.set(1.26, 2.24, 0);
  bodyGroup.add(rightArm);
  addMergedMesh(
    rightArm,
    [
      { geo: res.geos.unitCylinder, pos: [0, -0.62, 0.18], scale: [0.34, 1.32, 0.34], rot: [-0.4, 0, -0.18] },
      { geo: res.geos.unitSphere, pos: [0.14, -1.22, 0.44], scale: [0.38, 0.36, 0.38] },
    ],
    skin,
    ownedGeometries,
    flashMeshes,
    true,
  );

  const treeClub = new THREE.Group();
  treeClub.position.set(0.18, -1.18, 0.56);
  treeClub.rotation.set(0.88, 0, -0.12);
  rightArm.add(treeClub);
  // Gnarled weathered bark & moss tree trunk + side branch merged into 1 draw call
  addMergedMesh(
    treeClub,
    [
      { geo: res.geos.unitCylinder, pos: [0, 0.9, 0], scale: [0.26, 2.4, 0.26] },
      { geo: res.geos.unitCylinder, pos: [0.22, 1.55, 0], scale: [0.12, 0.72, 0.12], rot: [0, 0, -0.7] },
    ],
    res.mats.hinoxBark,
    ownedGeometries,
    undefined,
    true,
  );
  // Clustered matte dappled emerald-moss leaf tufts atop Hinox's tree club merged into 1 draw call
  addMergedMesh(
    treeClub,
    [
      { geo: res.geos.unitSphere, pos: [0, 2.26, 0], scale: [0.54, 0.42, 0.54] },
      { geo: res.geos.unitSphere, pos: [0.42, 1.98, 0.14], scale: [0.36, 0.30, 0.34] },
      { geo: res.geos.unitSphere, pos: [-0.36, 2.08, -0.18], scale: [0.34, 0.28, 0.34] },
      { geo: res.geos.unitSphere, pos: [0.10, 2.46, -0.22], scale: [0.32, 0.28, 0.32] },
      { geo: res.geos.unitSphere, pos: [-0.14, 2.12, 0.36], scale: [0.30, 0.26, 0.30] },
    ],
    res.mats.hinoxLeaf,
    ownedGeometries,
    undefined,
    true,
  );
  rig.rightArm = rightArm;

  // Heavy stomping legs (each merged shin + foot)
  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.56, 0.88, 0);
  bodyGroup.add(leftLeg);
  addMergedMesh(
    leftLeg,
    [
      { geo: res.geos.unitCylinder, pos: [0, -0.44, 0], scale: [0.36, 0.92, 0.36] },
      { geo: res.geos.unitBox, pos: [0, -0.84, 0.14], scale: [0.46, 0.22, 0.62] },
    ],
    skin,
    ownedGeometries,
    flashMeshes,
    true,
  );
  rig.leftLeg = leftLeg;

  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.56, 0.88, 0);
  bodyGroup.add(rightLeg);
  addMergedMesh(
    rightLeg,
    [
      { geo: res.geos.unitCylinder, pos: [0, -0.44, 0], scale: [0.36, 0.92, 0.36] },
      { geo: res.geos.unitBox, pos: [0, -0.84, 0.14], scale: [0.46, 0.22, 0.62] },
    ],
    skin,
    ownedGeometries,
    flashMeshes,
    true,
  );
  rig.rightLeg = rightLeg;
}

function buildGuardian(rig: EnemyRig, res: SharedEnemyResources): void {
  const { bodyGroup, flashMeshes, ownedMaterials, ownedGeometries } = rig;

  // Dedicated HDR glow material per Guardian so its runes & eye bloom and shift cyan -> crimson during laser lock-on!
  const guardianGlowMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.32, 1.65, 2.05),
    toneMapped: false,
  });
  ownedMaterials.push(guardianGlowMat);
  rig.guardianGlowMat = guardianGlowMat;

  // Iconic BotW octagonal tapered ancient temple-stone chassis (hovering on 6 mechanical legs)
  const hull = new THREE.Group();
  hull.position.y = 1.45;
  bodyGroup.add(hull);

  // Lower tapered urn base + upper sloped stone body merged into 1 shadow-casting mesh
  addMergedMesh(
    hull,
    [
      { geo: res.geos.unitCylinder, pos: [0, -0.34, 0], scale: [1.05, 0.72, 1.05] },
      { geo: res.geos.unitCylinder, pos: [0, 0.34, 0], scale: [0.84, 0.72, 0.84] },
    ],
    res.mats.guardianStone,
    ownedGeometries,
    flashMeshes,
    true,
  );
  // Ornate ancient verdigris bronze shoulder & waist trim rings + 6 static hip sockets merged into 1 mesh
  const hullBronzeParts: MergedPartSpec[] = [
    { geo: res.geos.unitCylinder, pos: [0, 0.02, 0], scale: [1.14, 0.16, 1.14] },
    { geo: res.geos.unitCylinder, pos: [0, 0.66, 0], scale: [0.92, 0.12, 0.92] },
  ];
  for (let i = 0; i < 6; i++) {
    const baseAngle = (i / 6) * Math.PI * 2 + Math.PI / 6;
    hullBronzeParts.push({
      geo: res.geos.unitSphere,
      pos: [Math.cos(baseAngle) * 0.96, -0.26, Math.sin(baseAngle) * 0.96],
      scale: [0.24, 0.24, 0.24],
    });
  }
  addMergedMesh(
    hull,
    hullBronzeParts,
    res.mats.guardianBronze,
    ownedGeometries,
    undefined,
    true,
  );
  // Glowing carved ancient conduit rings merged into 1 mesh
  addMergedMesh(
    hull,
    [
      { geo: res.geos.unitCylinder, pos: [0, -0.1, 0], scale: [1.1, 0.07, 1.1] },
      { geo: res.geos.unitCylinder, pos: [0, 0.42, 0], scale: [0.9, 0.06, 0.9] },
    ],
    guardianGlowMat,
    ownedGeometries,
  );

  // 6 carved stone ribs around body merged into 1 shadow-casting mesh
  const ribParts: MergedPartSpec[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    ribParts.push({
      geo: res.geos.unitBox,
      pos: [Math.cos(a) * 0.96, 0.05, Math.sin(a) * 0.96],
      scale: [0.2, 1.1, 0.18],
      rot: [0, -a, 0],
    });
  }
  addMergedMesh(hull, ribParts, res.mats.guardianStoneDark, ownedGeometries, undefined, true);

  // Rotating Domed Head with Iconic Targeting Eye!
  const guardianHead = new THREE.Group();
  guardianHead.position.set(0, 0.92, 0);
  hull.add(guardianHead);
  rig.guardianHead = guardianHead;

  addMesh(guardianHead, res.geos.unitSphere, res.mats.guardianStone, [0, 0.05, 0], [0.76, 0.62, 0.76], [0, 0, 0], flashMeshes, true);
  // Ornate top crown finial (ancient verdigris temple spire motif)
  addMesh(guardianHead, res.geos.unitCone, res.mats.guardianBronze, [0, 0.76, 0], [0.28, 0.46, 0.28], [0, 0, 0], undefined, true);
  addMesh(guardianHead, res.geos.unitCylinder, guardianGlowMat, [0, 0.52, 0], [0.42, 0.07, 0.42]);
  // Recessed dark eye visor slot facing +Z
  addMesh(guardianHead, res.geos.unitBox, res.mats.darkShadow, [0, 0.08, 0.64], [0.56, 0.34, 0.24]);
  // Iconic glowing targeting eye lens!
  const eye = addMesh(guardianHead, res.geos.unitSphere, guardianGlowMat, [0, 0.08, 0.74], [0.22, 0.22, 0.14]);
  rig.guardianEye = eye;

  // 6 Articulated Multi-Jointed Mechanical Spider Legs!
  const legs: GuardianLegJoints[] = [];
  for (let i = 0; i < 6; i++) {
    const baseAngle = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const hip = new THREE.Group();
    hip.position.set(Math.cos(baseAngle) * 0.96, -0.26, Math.sin(baseAngle) * 0.96);
    hip.rotation.y = -baseAngle;
    hull.add(hip);

    // Upper arched femur segment with corrugated ancient glowing rings (merged glow rings)
    // (Static hip socket sphere is merged into hullBronzeParts to save 18 draw calls per Guardian)
    const upper = new THREE.Group();
    hip.add(upper);
    addMesh(upper, res.geos.unitCylinder, res.mats.guardianLegJoint, [0.56, 0.28, 0], [0.14, 1.18, 0.14], [0, 0, -1.12], flashMeshes, true);
    addMergedMesh(
      upper,
      [
        { geo: res.geos.unitCylinder, pos: [0.36, 0.18, 0], scale: [0.165, 0.10, 0.165], rot: [0, 0, -1.12] },
        { geo: res.geos.unitCylinder, pos: [0.76, 0.38, 0], scale: [0.165, 0.10, 0.165], rot: [0, 0, -1.12] },
        { geo: res.geos.unitSphere, pos: [0.56, 0.28, 0], scale: [0.16, 0.16, 0.16] },
      ],
      guardianGlowMat,
      ownedGeometries,
    );

    // Knee joint + lower corrugated tibia claw (merged bronze joint+claw without shadow/depth prepass, merged glow rings)
    const lower = new THREE.Group();
    lower.position.set(1.08, 0.52, 0);
    upper.add(lower);
    addMergedMesh(
      lower,
      [
        { geo: res.geos.unitSphere, pos: [0, 0, 0], scale: [0.19, 0.19, 0.19] },
        { geo: res.geos.unitCone, pos: [0.66, -1.66, 0], scale: [0.14, 0.26, 0.14], rot: [0, 0, Math.PI + 0.2] },
      ],
      res.mats.guardianBronze,
      ownedGeometries,
      undefined,
      false,
    );
    addMesh(lower, res.geos.unitCylinder, res.mats.guardianStoneDark, [0.34, -0.82, 0], [0.12, 1.78, 0.12], [0, 0, 0.36], flashMeshes, true);
    addMergedMesh(
      lower,
      [
        { geo: res.geos.unitCylinder, pos: [0.22, -0.52, 0], scale: [0.145, 0.10, 0.145], rot: [0, 0, 0.36] },
        { geo: res.geos.unitCylinder, pos: [0.46, -1.12, 0], scale: [0.145, 0.10, 0.145], rot: [0, 0, 0.36] },
      ],
      guardianGlowMat,
      ownedGeometries,
    );

    legs.push({
      hip,
      upper,
      lower,
      baseAngle,
      phaseOffset: i % 2 === 0 ? 0 : Math.PI, // Alternating tripod spider gait!
    });
  }
  rig.guardianLegs = legs;
}
