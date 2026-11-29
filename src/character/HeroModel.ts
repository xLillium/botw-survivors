import * as THREE from 'three';
import { attachOutline, HeroPaletteMaterials } from './HeroMaterials';
import { HeroFaceControls, HeroRig, PELVIS_BASE_Y } from './HeroRig';

/**
 * Helper: creates a tapered curved hair lock using extruded/sculpted vertices along a 3D spline.
 * Gives iconic windswept BotW anime hair spikes instead of blocky primitives!
 */
function createHairLockGeometry(
  points: [number, number, number][],
  baseWidth: number,
  baseThickness: number
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
  const lengthSegs = 10;
  const radialSegs = 6; // diamond-oval cross-section for crisp cel highlight facets

  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  const frames = curve.computeFrenetFrames(lengthSegs, false);

  for (let i = 0; i <= lengthSegs; i++) {
    const t = i / lengthSegs;
    const center = curve.getPointAt(t);
    // Smooth swell near base, graceful taper to sharp windswept tip
    const profile = Math.sin(Math.pow(1 - t, 0.72) * Math.PI * 0.85) * (1 - t * 0.88);
    const w = Math.max(0.002, baseWidth * (i === lengthSegs ? 0.02 : profile + 0.12 * (1 - t)));
    const h = Math.max(0.0015, baseThickness * (i === lengthSegs ? 0.02 : profile + 0.1 * (1 - t)));

    const N = frames.normals[i];
    const B = frames.binormals[i];

    for (let j = 0; j < radialSegs; j++) {
      const a = (j / radialSegs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const nx = N.x * ca * w + B.x * sa * h;
      const ny = N.y * ca * w + B.y * sa * h;
      const nz = N.z * ca * w + B.z * sa * h;

      positions.push(center.x + nx, center.y + ny, center.z + nz);
      const nVec = new THREE.Vector3(
        N.x * ca / Math.max(0.001, w) + B.x * sa / Math.max(0.001, h),
        N.y * ca / Math.max(0.001, w) + B.y * sa / Math.max(0.001, h),
        N.z * ca / Math.max(0.001, w) + B.z * sa / Math.max(0.001, h)
      ).normalize();
      normals.push(nVec.x, nVec.y, nVec.z);
    }
  }

  for (let i = 0; i < lengthSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const nextJ = (j + 1) % radialSegs;
      const a = i * radialSegs + j;
      const b = i * radialSegs + nextJ;
      const c = (i + 1) * radialSegs + j;
      const d = (i + 1) * radialSegs + nextJ;
      // Outward-facing winding: (b - a) x (c - a) = B x T = +N
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates a contoured anime/BotW head mesh: fuller cranium, smooth cheeks, soft stylized chin.
 */
function createSculptedHeadGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.138, 28, 22);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // Normalize vertical -1 (chin) to +1 (crown)
    const ny = v.y / 0.138;
    const nz = v.z / 0.138;

    // Slightly taller oval cranium
    v.y *= 1.07;

    // Gentle anime jaw taper below eye level
    if (ny < 0.05) {
      const t = Math.min(1, (0.05 - ny) / 1.05);
      const jawTaper = 1.0 - t * t * 0.34;
      v.x *= jawTaper;
      // Pull chin gently forward and slightly narrower
      if (nz > -0.1) {
        v.z *= 1.0 - t * 0.12;
        if (ny < -0.55) {
          v.z += (t - 0.55) * 0.018 * Math.max(0, nz);
        }
      } else {
        // Tuck underside of skull smoothly into neck
        v.z *= 1.0 - t * 0.25;
      }
    }

    // Subtle soft cheek fullness around eye/mid-face
    if (ny > -0.45 && ny < 0.1 && nz > 0.2) {
      const cheek = Math.exp(-Math.pow((ny + 0.18) / 0.24, 2)) * Math.max(0, nz - 0.2);
      v.x *= 1.0 + cheek * 0.055;
    }

    // Slight forehead softening
    if (ny > 0.35 && nz > 0.35) {
      v.z *= 0.96;
    }

    pos.setXYZ(i, v.x, v.y, v.z);
  }

  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates a pointed Hylian ear geometry (swept gracefully back and up).
 */
function createHylianEarGeometry(side: 1 | -1): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.022);
  shape.quadraticCurveTo(0.028 * side, -0.026, 0.095 * side, 0.032);
  shape.quadraticCurveTo(0.052 * side, 0.042, 0.012 * side, 0.026);
  shape.quadraticCurveTo(-0.005 * side, 0.008, 0, -0.022);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.016,
    bevelEnabled: true,
    bevelThickness: 0.007,
    bevelSize: 0.006,
    bevelSegments: 2,
    curveSegments: 8,
  });
  geo.translate(0, 0, -0.008);
  // Sweep ear gently backward (-Z)
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const dist = Math.abs(x);
    // Curve backward and taper thickness near tip
    const zOffset = -dist * 0.52 - dist * dist * 1.4;
    const zScale = Math.max(0.25, 1.0 - dist * 6.5);
    pos.setXYZ(i, x, y, z * zScale + zOffset);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Helper to create a curved eye unit (sclera, layered cerulean-emerald iris, pupil,
 * catchlights, animated upper & lower eyelids, and happy crescent arc).
 */
function buildEyeAssembly(
  side: 1 | -1,
  mat: HeroPaletteMaterials
): {
  group: THREE.Group;
  irisGroup: THREE.Group;
  eyelidUpper: THREE.Mesh;
  eyelidLower: THREE.Mesh;
  happyArc: THREE.Mesh;
} {
  const group = new THREE.Group();
  group.name = side > 0 ? 'EyeLeft' : 'EyeRight';

  // Curved almond sclera
  const scleraGeo = new THREE.CircleGeometry(0.028, 18);
  scleraGeo.scale(1.06, 0.94, 1);
  const sclera = new THREE.Mesh(scleraGeo, mat.sclera);
  group.add(sclera);

  // Upper lash rim curve (thick dark expressive anime lash line)
  const lashCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.031 * side, -0.004, 0.003),
    new THREE.Vector3(-0.015 * side, 0.024, 0.004),
    new THREE.Vector3(0.012 * side, 0.026, 0.004),
    new THREE.Vector3(0.033 * side, 0.008, 0.003),
  ]);
  const lashGeo = new THREE.TubeGeometry(lashCurve, 12, 0.0036, 6, false);
  const lash = new THREE.Mesh(lashGeo, mat.eyelash);
  group.add(lash);

  // Layered iris + pupil + bright twin catchlights
  const irisGroup = new THREE.Group();
  const irisOuterGeo = new THREE.CircleGeometry(0.0195, 18);
  irisOuterGeo.scale(0.92, 1.06, 1);
  const irisOuter = new THREE.Mesh(irisOuterGeo, mat.irisOuter);
  irisOuter.position.z = 0.0014;
  irisGroup.add(irisOuter);

  const irisInnerGeo = new THREE.CircleGeometry(0.0152, 16);
  irisInnerGeo.scale(0.9, 1.04, 1);
  const irisInner = new THREE.Mesh(irisInnerGeo, mat.irisInner);
  irisInner.position.set(0, -0.0015, 0.0022);
  irisGroup.add(irisInner);

  // Bright aqua lower crescent shine (classic BotW jewel-like eyes)
  const hiGeo = new THREE.RingGeometry(0.007, 0.013, 12, 1, Math.PI * 1.15, Math.PI * 0.7);
  const hi = new THREE.Mesh(hiGeo, mat.irisHighlight);
  hi.position.set(0, -0.001, 0.0029);
  irisGroup.add(hi);

  // Deep pupil
  const pupilGeo = new THREE.CircleGeometry(0.0082, 14);
  pupilGeo.scale(0.88, 1.05, 1);
  const pupil = new THREE.Mesh(pupilGeo, mat.pupil);
  pupil.position.set(0, 0.001, 0.0034);
  irisGroup.add(pupil);

  // Twin bright white specular catchlights
  const bigCatch = new THREE.Mesh(new THREE.CircleGeometry(0.0052, 10), mat.catchlight);
  bigCatch.position.set(-0.0062, 0.0078, 0.0044);
  irisGroup.add(bigCatch);

  const smallCatch = new THREE.Mesh(new THREE.CircleGeometry(0.0024, 8), mat.catchlight);
  smallCatch.position.set(0.0065, -0.0068, 0.0044);
  irisGroup.add(smallCatch);

  group.add(irisGroup);

  // Upper animated eyelid (skin colored with dark lash bottom edge)
  const lidGeo = new THREE.PlaneGeometry(0.068, 0.056);
  const eyelidUpper = new THREE.Mesh(lidGeo, mat.skin);
  eyelidUpper.position.set(0, 0.025, 0.0052);
  eyelidUpper.scale.y = 0.14;
  group.add(eyelidUpper);

  // Lower animated eyelid (for fierce squint & cheerful cheek push)
  const eyelidLower = new THREE.Mesh(lidGeo, mat.skin);
  eyelidLower.position.set(0, -0.024, 0.0052);
  eyelidLower.scale.y = 0.08;
  group.add(eyelidLower);

  // Happy joyful crescent arc (for levelUp & proud flourish!)
  const happyCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.024, -0.004, 0.0065),
    new THREE.Vector3(0, 0.013, 0.007),
    new THREE.Vector3(0.024, -0.004, 0.0065),
  ]);
  const happyArc = new THREE.Mesh(
    new THREE.TubeGeometry(happyCurve, 10, 0.0036, 6, false),
    mat.eyelash
  );
  happyArc.visible = false;
  group.add(happyArc);

  return { group, irisGroup, eyelidUpper, eyelidLower, happyArc };
}

/**
 * Builds Kael's stylized Traveler's / Champion's Broadsword with glowing cyan runes.
 */
function buildBroadsword(mat: HeroPaletteMaterials): {
  swordGroup: THREE.Group;
  baseMarker: THREE.Object3D;
  tipMarker: THREE.Object3D;
  runeMeshes: THREE.Mesh[];
  masterAura: THREE.Mesh;
} {
  const swordGroup = new THREE.Group();
  swordGroup.name = 'HeroBroadsword';

  // Leather-wrapped grip (origin at grip center so hand holds it ergonomically!)
  const gripGeo = new THREE.CylinderGeometry(0.017, 0.015, 0.17, 10);
  const grip = new THREE.Mesh(gripGeo, mat.leatherDark);
  swordGroup.add(grip);

  // Faceted golden pommel
  const pommel = new THREE.Mesh(new THREE.OctahedronGeometry(0.026, 0), mat.goldMetal);
  pommel.position.y = -0.102;
  pommel.scale.set(1.0, 1.2, 0.85);
  swordGroup.add(pommel);

  // Winged BotW-inspired bronze/gold crossguard
  const guardShape = new THREE.Shape();
  guardShape.moveTo(-0.115, 0.022);
  guardShape.quadraticCurveTo(-0.055, -0.018, 0, -0.012);
  guardShape.quadraticCurveTo(0.055, -0.018, 0.115, 0.022);
  guardShape.quadraticCurveTo(0.065, 0.036, 0, 0.024);
  guardShape.quadraticCurveTo(-0.065, 0.036, -0.115, 0.022);

  const guardGeo = new THREE.ExtrudeGeometry(guardShape, {
    depth: 0.024,
    bevelEnabled: true,
    bevelThickness: 0.006,
    bevelSize: 0.005,
    bevelSegments: 2,
  });
  guardGeo.translate(0, 0, -0.012);
  const guard = new THREE.Mesh(guardGeo, mat.goldMetal);
  guard.position.y = 0.095;
  attachOutline(guard, 0.0035);
  swordGroup.add(guard);

  // Glowing Sheikah gem in crossguard center
  const guardGem = new THREE.Mesh(new THREE.OctahedronGeometry(0.017, 0), mat.sheikahGlow);
  guardGem.position.set(0, 0.102, 0);
  guardGem.scale.set(0.85, 1.15, 1.35);
  swordGroup.add(guardGem);

  // Sculpted diamond-cross-section broadsword blade (heroic length: 0.94 units!)
  const bladeLen = 0.94;
  const bladeVerts = new Float32Array([
    // Base (y = 0.11)
    -0.044, 0.11, 0,      // 0 left edge
    0, 0.11, 0.016,       // 1 front ridge
    0.044, 0.11, 0,       // 2 right edge
    0, 0.11, -0.016,      // 3 back ridge
    // Mid-blade subtle taper (y = 0.80)
    -0.034, 0.80, 0,      // 4 left
    0, 0.80, 0.012,       // 5 front
    0.034, 0.80, 0,       // 6 right
    0, 0.80, -0.012,      // 7 back
    // Sharp tip (y = 0.11 + bladeLen)
    0, 0.11 + bladeLen, 0 // 8 tip
  ]);
  const bladeIndices = [
    // Lower blade faces
    0, 1, 5, 0, 5, 4,
    1, 2, 6, 1, 6, 5,
    2, 3, 7, 2, 7, 6,
    3, 0, 4, 3, 4, 7,
    // Tip pyramid
    4, 5, 8,
    5, 6, 8,
    6, 7, 8,
    7, 4, 8,
  ];
  const bladeGeo = new THREE.BufferGeometry();
  bladeGeo.setAttribute('position', new THREE.BufferAttribute(bladeVerts, 3));
  bladeGeo.setIndex(bladeIndices);
  bladeGeo.computeVertexNormals();

  const blade = new THREE.Mesh(bladeGeo, mat.steelBlade);
  blade.castShadow = true;
  attachOutline(blade, 0.004);
  swordGroup.add(blade);

  // Glowing cyan Sheikah rune strip etched up the center fuller (front & back)
  const runeMeshes: THREE.Mesh[] = [];
  const runeGeo = new THREE.BoxGeometry(0.011, 0.56, 0.024);
  const runeMain = new THREE.Mesh(runeGeo, mat.sheikahGlow);
  runeMain.position.set(0, 0.44, 0);
  swordGroup.add(runeMain);
  runeMeshes.push(runeMain, guardGem);

  // Small chevron rune accents
  for (let i = 0; i < 3; i++) {
    const pip = new THREE.Mesh(new THREE.OctahedronGeometry(0.011, 0), mat.sheikahGlow);
    pip.position.set(0, 0.24 + i * 0.17, 0);
    pip.scale.set(1.3, 0.7, 1.35);
    swordGroup.add(pip);
    runeMeshes.push(pip);
  }

  // Evolved Skyward Master Blade golden-cyan energy edge aura (hidden until evolved!)
  const auraMat = new THREE.MeshBasicMaterial({
    color: 0x5ef7ff,
    transparent: true,
    opacity: 0.42,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const masterAura = new THREE.Mesh(bladeGeo, auraMat);
  masterAura.scale.set(1.42, 1.07, 1.5);
  masterAura.visible = false;
  swordGroup.add(masterAura);

  // Markers for 3D SwordTrail ribbon sampling
  const baseMarker = new THREE.Object3D();
  baseMarker.position.set(0, 0.16, 0);
  swordGroup.add(baseMarker);

  const tipMarker = new THREE.Object3D();
  tipMarker.position.set(0, 0.11 + bladeLen, 0);
  swordGroup.add(tipMarker);

  return { swordGroup, baseMarker, tipMarker, runeMeshes, masterAura };
}

/**
 * Builds the ornate Hylian-inspired Crest Shield mounted cleanly on Kael's back.
 */
function buildHylianShield(mat: HeroPaletteMaterials): THREE.Group {
  const shield = new THREE.Group();
  shield.name = 'HeroCrestShield';

  const shape = new THREE.Shape();
  shape.moveTo(0, -0.27);
  shape.quadraticCurveTo(0.19, -0.17, 0.20, 0.11);
  shape.lineTo(0.17, 0.23);
  shape.quadraticCurveTo(0, 0.28, -0.17, 0.23);
  shape.lineTo(-0.20, 0.11);
  shape.quadraticCurveTo(-0.19, -0.17, 0, -0.27);

  const rimGeo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.028,
    bevelEnabled: true,
    bevelThickness: 0.009,
    bevelSize: 0.008,
    bevelSegments: 2,
  });
  rimGeo.translate(0, 0, -0.014);
  const rim = new THREE.Mesh(rimGeo, mat.goldMetal);
  rim.castShadow = true;
  attachOutline(rim, 0.0045);
  shield.add(rim);

  const faceGeo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.016,
    bevelEnabled: false,
  });
  faceGeo.scale(0.86, 0.87, 1);
  faceGeo.translate(0, 0, -0.025);
  const face = new THREE.Mesh(faceGeo, mat.shieldBlue);
  shield.add(face);

  // Crimson winged crest emblem on the shield back face (-Z is outward facing from Kael's back!)
  const crestWingGeo = new THREE.BoxGeometry(0.19, 0.042, 0.012);
  const crestWing = new THREE.Mesh(crestWingGeo, mat.shieldCrest);
  crestWing.position.set(0, 0.02, -0.026);
  shield.add(crestWing);

  const crestDiamond = new THREE.Mesh(new THREE.OctahedronGeometry(0.052, 0), mat.goldMetal);
  crestDiamond.scale.set(0.95, 1.3, 0.25);
  crestDiamond.position.set(0, 0.08, -0.027);
  shield.add(crestDiamond);

  const crestTri = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.075, 3), mat.shieldCrest);
  crestTri.rotation.x = Math.PI;
  crestTri.position.set(0, -0.07, -0.027);
  crestTri.scale.set(1, 1, 0.25);
  shield.add(crestTri);

  return shield;
}

/**
 * Builds the Ancient Sheikah Energy Bow (manifests in Kael's left hand during bowShot).
 */
function buildAncientBow(mat: HeroPaletteMaterials): {
  bowGroup: THREE.Group;
  bowStringTop: THREE.Mesh;
  bowStringBot: THREE.Mesh;
  arrowGroup: THREE.Group;
} {
  const bowGroup = new THREE.Group();
  bowGroup.name = 'HeroAncientBow';
  bowGroup.visible = false;

  // Curved glowing cyan bow limbs
  const limbCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.44, -0.02),
    new THREE.Vector3(0, -0.26, 0.14),
    new THREE.Vector3(0, 0, 0.17),
    new THREE.Vector3(0, 0.26, 0.14),
    new THREE.Vector3(0, 0.44, -0.02),
  ]);
  const outerLimb = new THREE.Mesh(new THREE.TubeGeometry(limbCurve, 22, 0.022, 8, false), mat.ancientBowGlow);
  bowGroup.add(outerLimb);

  const coreLimb = new THREE.Mesh(new THREE.TubeGeometry(limbCurve, 22, 0.009, 6, false), mat.ancientBowCore);
  bowGroup.add(coreLimb);

  // Dark Ancient Sheikah central riser grip
  const riser = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.18, 8), mat.sheikahBody);
  riser.position.set(0, 0, 0.165);
  bowGroup.add(riser);

  // Glowing bowstring halves (pivot dynamically with draw pull!)
  const strGeo = new THREE.CylinderGeometry(0.0055, 0.0055, 0.42, 6);
  const bowStringTop = new THREE.Mesh(strGeo, mat.ancientBowCore);
  bowStringTop.position.set(0, 0.21, 0.01);
  bowGroup.add(bowStringTop);

  const bowStringBot = new THREE.Mesh(strGeo, mat.ancientBowCore);
  bowStringBot.position.set(0, -0.21, 0.01);
  bowGroup.add(bowStringBot);

  // Glowing Ancient Energy Arrow (mounted in bowGroup aligned along +Z aiming forward)
  const arrowGroup = new THREE.Group();
  arrowGroup.name = 'HeroAncientArrow';
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.62, 6), mat.ancientBowCore);
  shaft.rotation.x = Math.PI * 0.5;
  shaft.position.z = 0.08;
  arrowGroup.add(shaft);

  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.12, 4), mat.ancientBowGlow);
  tip.rotation.x = Math.PI * 0.5;
  tip.position.z = 0.42;
  arrowGroup.add(tip);

  const fletch = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.09, 4), mat.ancientBowGlow);
  fletch.rotation.x = -Math.PI * 0.5;
  fletch.position.z = -0.21;
  arrowGroup.add(fletch);

  bowGroup.add(arrowGroup);

  return { bowGroup, bowStringTop, bowStringBot, arrowGroup };
}

/**
 * Builds Kael — our expressive, sculpted, heroic BotW Wild Champion!
 */
export function buildHeroModel(mat: HeroPaletteMaterials): HeroRig {
  const root = new THREE.Group();
  root.name = 'HeroRoot';

  const bodyPivot = new THREE.Group();
  bodyPivot.name = 'HeroBodyPivot';
  root.add(bodyPivot);

  // =========================================================================
  // PELVIS, WAIST BELT, SHEIKAH SLATE & DYNAMIC TUNIC FLAPS
  // =========================================================================
  const pelvis = new THREE.Group();
  pelvis.name = 'Pelvis';
  pelvis.position.set(0, PELVIS_BASE_Y, 0);
  bodyPivot.add(pelvis);

  // Sculpted pelvis core (tunic lower waist transitioning cleanly into trousers)
  const pelvisLathe = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.095, -0.075),
      new THREE.Vector2(0.148, -0.02),
      new THREE.Vector2(0.152, 0.03),
      new THREE.Vector2(0.132, 0.075),
    ],
    18
  );
  pelvisLathe.scale(1.12, 1.0, 0.84);
  const pelvisMesh = new THREE.Mesh(pelvisLathe, mat.tunic);
  pelvisMesh.castShadow = true;
  attachOutline(pelvisMesh, 0.005);
  pelvis.add(pelvisMesh);

  // Thick leather waist belt
  const beltGeo = new THREE.TorusGeometry(0.152, 0.028, 10, 22);
  beltGeo.rotateX(Math.PI * 0.5);
  beltGeo.scale(1.14, 1.15, 0.86);
  const belt = new THREE.Mesh(beltGeo, mat.leatherDark);
  belt.position.y = 0.035;
  belt.castShadow = true;
  attachOutline(belt, 0.004);
  pelvis.add(belt);

  // Golden belt buckle at front (+Z)
  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.064, 0.032), mat.goldMetal);
  buckle.position.set(0, 0.036, 0.145);
  attachOutline(buckle, 0.003);
  pelvis.add(buckle);

  const buckleCenter = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.034, 0.036), mat.leatherDark);
  buckleCenter.position.set(0, 0.036, 0.147);
  pelvis.add(buckleCenter);

  // Adventurer leather pouch on left hip (+X)
  const pouch = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.088, 0.092), mat.leatherWarm);
  pouch.position.set(0.175, -0.005, 0.02);
  pouch.rotation.z = -0.14;
  attachOutline(pouch, 0.0035);
  pelvis.add(pouch);

  // Glowing Sheikah Slate mounted on right hip (-X, slightly rear-side)
  const slateGroup = new THREE.Group();
  slateGroup.position.set(-0.182, -0.012, -0.015);
  slateGroup.rotation.set(0.08, -0.32, 0.16);
  const slateBody = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.125, 0.082), mat.sheikahBody);
  attachOutline(slateBody, 0.0035);
  slateGroup.add(slateBody);

  const slateRim = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.005, 6, 14), mat.goldMetal);
  slateRim.rotation.y = Math.PI * 0.5;
  slateRim.position.set(-0.017, 0.005, 0);
  slateGroup.add(slateRim);

  const sheikahSlateGlow = new THREE.Mesh(new THREE.CircleGeometry(0.023, 14), mat.sheikahGlow);
  sheikahSlateGlow.rotation.y = -Math.PI * 0.5;
  sheikahSlateGlow.position.set(-0.0185, 0.005, 0);
  slateGroup.add(sheikahSlateGlow);
  pelvis.add(slateGroup);

  // 4 Articulated Flared Tunic Skirt Flaps (front, back, left, right) with golden hem trim!
  const makeTunicFlap = (
    name: string,
    widthTop: number,
    widthBot: number,
    length: number,
    curveOut: number
  ): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.name = name;

    const flapShape = new THREE.Shape();
    flapShape.moveTo(-widthTop * 0.5, 0);
    flapShape.lineTo(widthTop * 0.5, 0);
    flapShape.lineTo(widthBot * 0.5, -length);
    flapShape.quadraticCurveTo(0, -length - 0.035, -widthBot * 0.5, -length);
    flapShape.closePath();

    const geo = new THREE.ExtrudeGeometry(flapShape, {
      depth: 0.016,
      bevelEnabled: true,
      bevelThickness: 0.004,
      bevelSize: 0.003,
      bevelSegments: 1,
    });
    geo.translate(0, 0, -0.008);
    // Curve flap gently outward as it descends so thighs never clip
    const p = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      const z = p.getZ(i);
      const t = Math.min(1, Math.max(0, -y / length));
      p.setZ(i, z + t * t * curveOut);
    }
    geo.computeVertexNormals();

    const mesh = new THREE.Mesh(geo, mat.tunic);
    mesh.castShadow = true;
    attachOutline(mesh, 0.0035);
    pivot.add(mesh);

    // Golden embroidered hem border along bottom edge
    const trim = new THREE.Mesh(
      new THREE.BoxGeometry(widthBot * 0.94, 0.024, 0.022),
      mat.tunicTrim
    );
    trim.position.set(0, -length + 0.004, curveOut * 0.95);
    pivot.add(trim);

    return pivot;
  };

  const flapFront = makeTunicFlap('TunicFlapFront', 0.29, 0.36, 0.26, 0.052);
  flapFront.position.set(0, 0.015, 0.128);
  pelvis.add(flapFront);

  const flapBack = makeTunicFlap('TunicFlapBack', 0.30, 0.38, 0.31, 0.058);
  flapBack.position.set(0, 0.015, -0.128);
  flapBack.rotation.y = Math.PI;
  pelvis.add(flapBack);

  const flapLeft = makeTunicFlap('TunicFlapLeft', 0.21, 0.27, 0.25, 0.048);
  flapLeft.position.set(0.162, 0.012, 0);
  flapLeft.rotation.y = Math.PI * 0.5;
  pelvis.add(flapLeft);

  const flapRight = makeTunicFlap('TunicFlapRight', 0.21, 0.27, 0.25, 0.048);
  flapRight.position.set(-0.162, 0.012, 0);
  flapRight.rotation.y = -Math.PI * 0.5;
  pelvis.add(flapRight);

  const tunicFlaps: [THREE.Group, THREE.Group, THREE.Group, THREE.Group] = [
    flapFront,
    flapBack,
    flapLeft,
    flapRight,
  ];

  // =========================================================================
  // SPINE, CONToured CHAMPION'S TUNIC CHEST, BALDRIC & NECK
  // =========================================================================
  const spineLower = new THREE.Group();
  spineLower.name = 'SpineLower';
  spineLower.position.set(0, 0.06, 0);
  pelvis.add(spineLower);

  // Tapered athletic waist midsection
  const waistGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.134, -0.02),
      new THREE.Vector2(0.128, 0.06),
      new THREE.Vector2(0.146, 0.155),
    ],
    18
  );
  waistGeo.scale(1.12, 1.0, 0.84);
  const waistMesh = new THREE.Mesh(waistGeo, mat.tunic);
  waistMesh.castShadow = true;
  attachOutline(waistMesh, 0.0045);
  spineLower.add(waistMesh);

  const spineUpper = new THREE.Group();
  spineUpper.name = 'SpineUpper';
  spineUpper.position.set(0, 0.14, 0);
  spineLower.add(spineUpper);

  const chest = new THREE.Group();
  chest.name = 'Chest';
  chest.position.set(0, 0.14, 0);
  spineUpper.add(chest);

  // Broad athletic sculpted upper torso / Champion's Tunic chest
  const chestGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.142, -0.14),
      new THREE.Vector2(0.168, -0.04),
      new THREE.Vector2(0.184, 0.045),
      new THREE.Vector2(0.158, 0.095),
      new THREE.Vector2(0.088, 0.125),
    ],
    20
  );
  chestGeo.scale(1.14, 1.0, 0.82);
  const chestMesh = new THREE.Mesh(chestGeo, mat.tunic);
  chestMesh.castShadow = true;
  attachOutline(chestMesh, 0.005);
  chest.add(chestMesh);

  // Golden V-collar embroidery + ivory undershirt peek at chest front
  const vNeckUndershirt = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.12, 4), mat.undershirt);
  vNeckUndershirt.rotation.set(Math.PI, Math.PI * 0.25, 0);
  vNeckUndershirt.scale.set(1.1, 1.0, 0.4);
  vNeckUndershirt.position.set(0, 0.065, 0.135);
  chest.add(vNeckUndershirt);

  for (const side of [-1, 1] as const) {
    const trimBar = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.135, 0.022), mat.tunicTrim);
    trimBar.position.set(side * 0.046, 0.062, 0.145);
    trimBar.rotation.z = side * 0.44;
    trimBar.rotation.x = -0.18;
    chest.add(trimBar);
  }

  // Champion's Emblem on center chest (crisp golden-ivory diamond crest)
  const emblem = new THREE.Mesh(new THREE.OctahedronGeometry(0.042, 0), mat.tunicTrim);
  emblem.scale.set(1.15, 0.85, 0.25);
  emblem.position.set(0, -0.025, 0.146);
  chest.add(emblem);

  // Diagonal leather sword baldric strap across chest (from left shoulder to right hip)
  const strapCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.145, 0.095, 0.06),
    new THREE.Vector3(0.04, 0.015, 0.152),
    new THREE.Vector3(-0.135, -0.145, 0.122),
    new THREE.Vector3(-0.155, -0.155, -0.08),
    new THREE.Vector3(0.0, -0.02, -0.152),
    new THREE.Vector3(0.145, 0.095, -0.06),
  ], true);
  const strapGeo = new THREE.TubeGeometry(strapCurve, 28, 0.019, 6, true);
  const baldric = new THREE.Mesh(strapGeo, mat.leatherWarm);
  attachOutline(baldric, 0.003);
  chest.add(baldric);

  // Brass baldric buckle on upper-left chest
  const strapBuckle = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.036, 0.026), mat.goldMetal);
  strapBuckle.position.set(0.075, 0.042, 0.145);
  strapBuckle.rotation.z = -0.68;
  chest.add(strapBuckle);

  // Snug Crimson Scarf Collar Wrap around upper chest / neck base
  const scarfCollarGeo = new THREE.TorusGeometry(0.118, 0.044, 10, 22);
  scarfCollarGeo.rotateX(Math.PI * 0.5);
  scarfCollarGeo.scale(1.16, 0.92, 1.06);
  const scarfCollar = new THREE.Mesh(scarfCollarGeo, mat.scarfMain);
  scarfCollar.position.set(0, 0.112, 0.008);
  scarfCollar.rotation.x = 0.12;
  scarfCollar.castShadow = true;
  attachOutline(scarfCollar, 0.0045);
  chest.add(scarfCollar);

  // Golden stripe band hugging front-right of scarf collar
  const scarfCollarAccentGeo = new THREE.TorusGeometry(0.122, 0.015, 8, 18);
  scarfCollarAccentGeo.rotateX(Math.PI * 0.5);
  scarfCollarAccentGeo.scale(1.16, 0.92, 1.06);
  const scarfCollarAccent = new THREE.Mesh(scarfCollarAccentGeo, mat.scarfAccent);
  scarfCollarAccent.position.set(0, 0.094, 0.012);
  scarfCollarAccent.rotation.x = 0.14;
  chest.add(scarfCollarAccent);

  // Scarf anchor routed cleanly over Kael's right-back shoulder so it flows OUTSIDE the shield!
  const scarfAnchor = new THREE.Object3D();
  scarfAnchor.position.set(-0.112, 0.112, -0.112);
  chest.add(scarfAnchor);

  // Back Scabbard + Hylian Shield + Docked Sword Slot
  const backScabbard = new THREE.Group();
  backScabbard.name = 'BackScabbard';
  backScabbard.position.set(0, 0.015, -0.158);
  chest.add(backScabbard);

  // Stylized leather & bronze scabbard angled diagonally across back
  const scabbardMeshGroup = new THREE.Group();
  scabbardMeshGroup.position.set(0.03, 0.02, -0.025);
  scabbardMeshGroup.rotation.z = -0.52;

  const scabbardBody = new THREE.Mesh(
    new THREE.CylinderGeometry(0.036, 0.022, 0.78, 8),
    mat.leatherDark
  );
  scabbardBody.scale.set(1.25, 1, 0.52);
  scabbardBody.position.y = -0.15;
  attachOutline(scabbardBody, 0.0032);
  scabbardMeshGroup.add(scabbardBody);

  const scabbardCollar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.042, 0.04, 0.06, 8),
    mat.goldMetal
  );
  scabbardCollar.scale.set(1.28, 1, 0.58);
  scabbardCollar.position.y = 0.24;
  scabbardMeshGroup.add(scabbardCollar);

  const scabbardTip = new THREE.Mesh(
    new THREE.ConeGeometry(0.028, 0.09, 6),
    mat.goldMetal
  );
  scabbardTip.rotation.x = Math.PI;
  scabbardTip.scale.set(1.2, 1, 0.55);
  scabbardTip.position.y = -0.56;
  scabbardMeshGroup.add(scabbardTip);

  // Docked sword slot coaxially inside scabbard mouth (zero clipping during bowShot!)
  const backSwordSlot = new THREE.Group();
  backSwordSlot.position.set(0, 0.35, 0);
  backSwordSlot.rotation.set(0, 0, Math.PI);
  scabbardMeshGroup.add(backSwordSlot);

  backScabbard.add(scabbardMeshGroup);

  // Hylian-inspired Crest Shield strapped neatly on Kael's left-center back
  const shield = buildHylianShield(mat);
  shield.position.set(0.042, -0.025, -0.068);
  shield.rotation.set(0.06, 0.06, 0.14);
  shield.scale.setScalar(0.84);
  backScabbard.add(shield);

  const shieldColliderAnchor = new THREE.Object3D();
  shieldColliderAnchor.position.set(0.042, -0.025, -0.095);
  backScabbard.add(shieldColliderAnchor);

  // =========================================================================
  // NECK, SCULPTED HEAD, EXPRESSIVE FACE, HYLIAN EARS & WINDSWEPT HAIR
  // =========================================================================
  const neck = new THREE.Group();
  neck.name = 'Neck';
  neck.position.set(0, 0.125, 0.005);
  chest.add(neck);

  const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.066, 0.115, 14), mat.skin);
  neckMesh.position.y = 0.04;
  neck.add(neckMesh);

  const head = new THREE.Group();
  head.name = 'Head';
  head.position.set(0, 0.075, 0);
  neck.add(head);

  const headGeo = createSculptedHeadGeometry();
  const headMesh = new THREE.Mesh(headGeo, mat.skin);
  headMesh.position.set(0, 0.138, 0.006);
  headMesh.castShadow = true;
  attachOutline(headMesh, 0.0055);
  head.add(headMesh);

  // Subtle cute sculpted nose
  const noseGeo = new THREE.ConeGeometry(0.015, 0.032, 6);
  noseGeo.rotateX(Math.PI * 0.44);
  const nose = new THREE.Mesh(noseGeo, mat.skin);
  nose.position.set(0, 0.108, 0.141);
  nose.scale.set(0.85, 0.9, 0.72);
  head.add(nose);

  // Rosy cheek blushes for warmth & charm
  for (const side of [-1, 1] as const) {
    const blushGeo = new THREE.CircleGeometry(0.024, 12);
    blushGeo.scale(1.25, 0.65, 1);
    const blush = new THREE.Mesh(blushGeo, mat.cheekBlush);
    blush.position.set(side * 0.076, 0.098, 0.116);
    blush.rotation.y = side * 0.48;
    blush.rotation.x = 0.14;
    head.add(blush);
  }

  // Expressive Eyes (Left = +X, Right = -X)
  const eyeLeft = buildEyeAssembly(1, mat);
  eyeLeft.group.position.set(0.052, 0.136, 0.132);
  eyeLeft.group.rotation.y = 0.26;
  eyeLeft.group.rotation.x = -0.04;
  head.add(eyeLeft.group);

  const eyeRight = buildEyeAssembly(-1, mat);
  eyeRight.group.position.set(-0.052, 0.136, 0.132);
  eyeRight.group.rotation.y = -0.26;
  eyeRight.group.rotation.x = -0.04;
  head.add(eyeRight.group);

  // Articulated Eyebrows
  const buildBrow = (side: 1 | -1): THREE.Group => {
    const browGroup = new THREE.Group();
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.024 * side, -0.002, 0),
      new THREE.Vector3(0, 0.005, 0.003),
      new THREE.Vector3(0.026 * side, -0.004, -0.003),
    ]);
    const browMesh = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 8, 0.0052, 6, false),
      mat.brow
    );
    browGroup.add(browMesh);
    return browGroup;
  };

  const browLeft = buildBrow(1);
  browLeft.position.set(0.053, 0.181, 0.133);
  browLeft.rotation.y = 0.25;
  head.add(browLeft);

  const browRight = buildBrow(-1);
  browRight.position.set(-0.053, 0.181, 0.133);
  browRight.rotation.y = -0.25;
  head.add(browRight);

  // Expressive Mouths (switched cleanly per emotion!)
  const mouthAnchor = new THREE.Group();
  mouthAnchor.position.set(0, 0.062, 0.128);
  head.add(mouthAnchor);

  const makeMouthCurve = (pts: [number, number, number][], r: number): THREE.Mesh => {
    const c = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
    return new THREE.Mesh(new THREE.TubeGeometry(c, 10, r, 6, false), mat.mouthLine);
  };

  // Confident gentle closed smile (default idle!)
  const mouthNeutral = makeMouthCurve(
    [
      [-0.022, 0.003, -0.004],
      [0, -0.002, 0.002],
      [0.022, 0.004, -0.004],
    ],
    0.0032
  );
  mouthAnchor.add(mouthNeutral);

  // Warm cheerful smile
  const mouthSmile = makeMouthCurve(
    [
      [-0.028, 0.008, -0.006],
      [0, -0.005, 0.003],
      [0.028, 0.008, -0.006],
    ],
    0.0035
  );
  mouthSmile.visible = false;
  mouthAnchor.add(mouthSmile);

  // Focused combat grit
  const mouthFierce = makeMouthCurve(
    [
      [-0.023, -0.003, -0.004],
      [0, 0.002, 0.002],
      [0.023, -0.003, -0.004],
    ],
    0.0036
  );
  mouthFierce.visible = false;
  mouthAnchor.add(mouthFierce);

  // Heroic athletic battle-cry mouth (wide fierce D-shape with crisp upper teeth edge!)
  const mouthShout = new THREE.Group();
  const shoutShape = new THREE.Shape();
  shoutShape.moveTo(-0.026, 0.006);
  shoutShape.quadraticCurveTo(0, 0.011, 0.026, 0.006);
  shoutShape.quadraticCurveTo(0.022, -0.015, 0, -0.015);
  shoutShape.quadraticCurveTo(-0.022, -0.015, -0.026, 0.006);
  const shoutInner = new THREE.Mesh(new THREE.ShapeGeometry(shoutShape), mat.mouthInner);
  shoutInner.position.z = 0.002;
  mouthShout.add(shoutInner);
  const shoutTeeth = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.0055, 0.002), mat.sclera);
  shoutTeeth.position.set(0, 0.0045, 0.003);
  mouthShout.add(shoutTeeth);
  mouthShout.visible = false;
  mouthAnchor.add(mouthShout);

  // Hurt wince zigzag
  const mouthWince = makeMouthCurve(
    [
      [-0.024, -0.005, -0.004],
      [-0.008, 0.004, 0.002],
      [0.008, -0.004, 0.002],
      [0.024, 0.004, -0.004],
    ],
    0.0036
  );
  mouthWince.visible = false;
  mouthAnchor.add(mouthWince);

  // Triumphant beaming open grin (levelUp!)
  const mouthJoy = new THREE.Group();
  const joyGeo = new THREE.CircleGeometry(0.023, 14, Math.PI, Math.PI);
  joyGeo.scale(1.15, 0.88, 1);
  const joyInner = new THREE.Mesh(joyGeo, mat.mouthInner);
  joyInner.position.set(0, 0.008, 0.002);
  mouthJoy.add(joyInner);
  const joyTeeth = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.006, 0.003), mat.sclera);
  joyTeeth.position.set(0, 0.005, 0.003);
  mouthJoy.add(joyTeeth);
  mouthJoy.visible = false;
  mouthAnchor.add(mouthJoy);

  const face: HeroFaceControls = {
    irisLeft: eyeLeft.irisGroup,
    irisRight: eyeRight.irisGroup,
    eyelidUpperLeft: eyeLeft.eyelidUpper,
    eyelidUpperRight: eyeRight.eyelidUpper,
    eyelidLowerLeft: eyeLeft.eyelidLower,
    eyelidLowerRight: eyeRight.eyelidLower,
    happyArcLeft: eyeLeft.happyArc,
    happyArcRight: eyeRight.happyArc,
    browLeft,
    browRight,
    mouthNeutral,
    mouthSmile,
    mouthFierce,
    mouthShout,
    mouthWince,
    mouthJoy,
  };

  // Pointed Hylian Ears
  const earLeft = new THREE.Group();
  earLeft.name = 'EarLeft';
  earLeft.position.set(0.128, 0.128, -0.006);
  const earLeftMesh = new THREE.Mesh(createHylianEarGeometry(1), mat.skin);
  attachOutline(earLeftMesh, 0.0035);
  earLeft.add(earLeftMesh);
  head.add(earLeft);

  const earRight = new THREE.Group();
  earRight.name = 'EarRight';
  earRight.position.set(-0.128, 0.128, -0.006);
  const earRightMesh = new THREE.Mesh(createHylianEarGeometry(-1), mat.skin);
  attachOutline(earRightMesh, 0.0035);
  earRight.add(earRightMesh);
  head.add(earRight);

  // Sculpted Windswept BotW Hair (clean high forehead hairline -> 100% unobstructed eyes & brows!)
  const hairCapGeo = new THREE.SphereGeometry(0.146, 24, 18, 0, Math.PI * 2, 0, Math.PI * 0.49);
  const hairCap = new THREE.Mesh(hairCapGeo, mat.hair);
  hairCap.position.set(0, 0.172, -0.018);
  hairCap.rotation.x = -0.36; // Lifts front hairline to y≈0.224 (well above brows at 0.181!)
  hairCap.scale.set(1.03, 1.02, 1.02);
  hairCap.castShadow = true;
  attachOutline(hairCap, 0.0024, 0x6b4722);
  head.add(hairCap);

  // Back hair volume dome (covers nape & back of cranium strictly behind ears)
  const backHairCap = new THREE.Mesh(
    new THREE.SphereGeometry(0.142, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.52),
    mat.hair
  );
  backHairCap.position.set(0, 0.140, -0.034);
  backHairCap.rotation.x = -Math.PI * 0.56;
  backHairCap.scale.set(1.02, 1.04, 0.95);
  attachOutline(backHairCap, 0.0024, 0x6b4722);
  head.add(backHairCap);

  const addLock = (
    parent: THREE.Group,
    pts: [number, number, number][],
    w: number,
    h: number,
    withSilhouetteOutline: boolean = false
  ) => {
    const m = new THREE.Mesh(createHairLockGeometry(pts, w, h), mat.hair);
    m.castShadow = true;
    if (withSilhouetteOutline) {
      attachOutline(m, 0.0022, 0x6b4722);
    }
    parent.add(m);
  };

  // Crown cowlick & parted wispy BotW forehead bangs (framing forehead ABOVE brows, never hiding eyes!)
  addLock(
    head,
    [
      [-0.01, 0.292, 0.005],
      [0.032, 0.340, 0.015],
      [0.095, 0.348, -0.025],
    ],
    0.026,
    0.018
  );
  // Subtle center wispy lock dipping only to upper forehead between brows (y=0.194)
  addLock(
    head,
    [
      [-0.012, 0.292, 0.035],
      [0.0, 0.258, 0.128],
      [0.014, 0.196, 0.144],
    ],
    0.028,
    0.017
  );
  // Swept right-forehead parting lock curving cleanly toward right temple
  addLock(
    head,
    [
      [-0.022, 0.292, 0.038],
      [-0.068, 0.258, 0.125],
      [-0.112, 0.198, 0.118],
    ],
    0.036,
    0.020
  );
  // Swept left-forehead parting lock curving cleanly toward left temple
  addLock(
    head,
    [
      [0.020, 0.292, 0.038],
      [0.072, 0.258, 0.125],
      [0.114, 0.198, 0.116],
    ],
    0.036,
    0.020
  );
  // Upper crown layered feather locks for rich BotW volume
  for (const side of [-1, 1] as const) {
    addLock(
      head,
      [
        [side * 0.03, 0.30, 0.005],
        [side * 0.105, 0.275, 0.048],
        [side * 0.145, 0.215, 0.042],
      ],
      0.036,
      0.022
    );
  }

  // Side swept temple locks framing cheeks (outside eye line, animated with spring physics!)
  const bangLeft = new THREE.Group();
  bangLeft.position.set(0.116, 0.228, 0.066);
  addLock(
    bangLeft,
    [
      [0, 0, 0],
      [0.030, -0.064, 0.020],
      [0.016, -0.145, 0.008],
    ],
    0.032,
    0.018
  );
  addLock(
    bangLeft,
    [
      [0.008, -0.012, -0.028],
      [0.046, -0.075, -0.020],
      [0.034, -0.138, -0.050],
    ],
    0.028,
    0.016
  );
  head.add(bangLeft);

  const bangRight = new THREE.Group();
  bangRight.position.set(-0.116, 0.228, 0.066);
  addLock(
    bangRight,
    [
      [0, 0, 0],
      [-0.030, -0.064, 0.020],
      [-0.016, -0.145, 0.008],
    ],
    0.032,
    0.018
  );
  addLock(
    bangRight,
    [
      [-0.008, -0.012, -0.028],
      [-0.046, -0.075, -0.020],
      [-0.034, -0.138, -0.050],
    ],
    0.028,
    0.016
  );
  head.add(bangRight);

  // Swept side-back feathered spikes behind the ears
  for (const side of [-1, 1] as const) {
    addLock(
      head,
      [
        [side * 0.095, 0.23, -0.055],
        [side * 0.148, 0.185, -0.105],
        [side * 0.135, 0.105, -0.145],
      ],
      0.036,
      0.022
    );
    addLock(
      head,
      [
        [side * 0.055, 0.255, -0.085],
        [side * 0.092, 0.21, -0.158],
        [side * 0.072, 0.135, -0.188],
      ],
      0.038,
      0.022
    );
  }

  // Tied BotW Champion Low Ponytail / Back Hair Tuft (spring-animated!)
  const hairTuft = new THREE.Group();
  hairTuft.name = 'HairPonytail';
  hairTuft.position.set(0, 0.102, -0.135);
  const tie = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.01, 6, 12), mat.hairTie);
  tie.rotation.x = Math.PI * 0.35;
  hairTuft.add(tie);

  addLock(
    hairTuft,
    [
      [0, 0, 0],
      [0, -0.055, -0.075],
      [0.012, -0.165, -0.115],
    ],
    0.042,
    0.03,
    true
  );
  addLock(
    hairTuft,
    [
      [0.014, -0.005, -0.005],
      [0.042, -0.058, -0.068],
      [0.058, -0.135, -0.095],
    ],
    0.028,
    0.02
  );
  addLock(
    hairTuft,
    [
      [-0.014, -0.005, -0.005],
      [-0.042, -0.058, -0.068],
      [-0.052, -0.135, -0.098],
    ],
    0.028,
    0.02
  );
  head.add(hairTuft);

  // =========================================================================
  // ARMS, ASYMMETRIC PAULDRON, GAUNTLETS, HANDS & WEAPONS
  // =========================================================================
  const buildArm = (side: 1 | -1) => {
    const isLeft = side > 0;
    const shoulder = new THREE.Group();
    shoulder.name = isLeft ? 'LeftShoulder' : 'RightShoulder';
    shoulder.position.set(side * 0.165, 0.072, 0);
    chest.add(shoulder);

    // Sculpted cerulean shoulder cap (closes joint gap seamlessly!)
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.078, 14, 12), mat.tunic);
    cap.scale.set(1.06, 0.94, 0.96);
    cap.position.set(side * 0.045, -0.01, 0);
    cap.castShadow = true;
    attachOutline(cap, 0.0045);
    shoulder.add(cap);

    // Asymmetric layered bronze/leather pauldron on LEFT shoulder (+X)
    if (isLeft) {
      const pauldron = new THREE.Mesh(
        new THREE.SphereGeometry(0.098, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56),
        mat.pauldronBronze
      );
      pauldron.position.set(0.055, 0.012, 0);
      pauldron.rotation.z = -0.35;
      pauldron.scale.set(1.12, 0.85, 1.06);
      pauldron.castShadow = true;
      attachOutline(pauldron, 0.0045);
      shoulder.add(pauldron);

      const pauldronRim = new THREE.Mesh(
        new THREE.TorusGeometry(0.092, 0.011, 6, 16),
        mat.goldMetal
      );
      pauldronRim.rotation.x = Math.PI * 0.5;
      pauldronRim.rotation.y = 0.35;
      pauldronRim.position.set(0.068, -0.008, 0);
      shoulder.add(pauldronRim);
    }

    const upperArm = new THREE.Group();
    upperArm.name = isLeft ? 'LeftUpperArm' : 'RightUpperArm';
    upperArm.position.set(side * 0.052, -0.015, 0);
    shoulder.add(upperArm);

    // Cerulean short tunic sleeve + ivory undershirt sleeve
    const sleeveUpper = new THREE.Mesh(
      new THREE.CylinderGeometry(0.062, 0.056, 0.145, 12),
      mat.tunic
    );
    sleeveUpper.position.y = -0.068;
    sleeveUpper.castShadow = true;
    attachOutline(sleeveUpper, 0.004);
    upperArm.add(sleeveUpper);

    const sleeveTrim = new THREE.Mesh(
      new THREE.CylinderGeometry(0.061, 0.061, 0.02, 12),
      mat.tunicTrim
    );
    sleeveTrim.position.y = -0.132;
    upperArm.add(sleeveTrim);

    const sleeveLower = new THREE.Mesh(
      new THREE.CylinderGeometry(0.050, 0.044, 0.13, 12),
      mat.undershirt
    );
    sleeveLower.position.y = -0.185;
    sleeveLower.castShadow = true;
    attachOutline(sleeveLower, 0.0038);
    upperArm.add(sleeveLower);

    // Smooth elbow cap sphere (zero gaps at extreme bend!)
    const elbowCap = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 10), mat.undershirt);
    elbowCap.position.y = -0.245;
    upperArm.add(elbowCap);

    const forearm = new THREE.Group();
    forearm.name = isLeft ? 'LeftForearm' : 'RightForearm';
    forearm.position.set(0, -0.245, 0);
    upperArm.add(forearm);

    // Sculpted leather gauntlet vambrace with flared cuff & brass bands
    const gauntletGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.036, -0.22),
        new THREE.Vector2(0.044, -0.12),
        new THREE.Vector2(0.054, -0.035),
        new THREE.Vector2(0.059, -0.01),
        new THREE.Vector2(0.046, 0.015),
      ],
      14
    );
    const gauntlet = new THREE.Mesh(gauntletGeo, mat.leatherWarm);
    gauntlet.castShadow = true;
    attachOutline(gauntlet, 0.004);
    forearm.add(gauntlet);

    const cuffBand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.058, 0.056, 0.022, 12),
      mat.leatherDark
    );
    cuffBand.position.y = -0.03;
    forearm.add(cuffBand);

    const wristBand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.042, 0.040, 0.022, 10),
      mat.goldMetal
    );
    wristBand.position.y = -0.205;
    forearm.add(wristBand);

    const hand = new THREE.Group();
    hand.name = isLeft ? 'LeftHand' : 'RightHand';
    hand.position.set(0, -0.225, 0);
    forearm.add(hand);

    // Stylized sculpted glove-mitten hand with thumb (expressive silhouette, not a cube!)
    const palm = new THREE.Mesh(new THREE.SphereGeometry(0.042, 10, 10), mat.leatherDark);
    palm.scale.set(0.78, 1.15, 0.95);
    palm.position.set(0, -0.032, 0.005);
    attachOutline(palm, 0.003);
    hand.add(palm);

    const fingers = new THREE.Mesh(new THREE.CapsuleGeometry(0.026, 0.042, 5, 8), mat.skin);
    fingers.scale.set(0.85, 0.95, 1.05);
    fingers.position.set(-side * 0.006, -0.068, 0.015);
    fingers.rotation.x = -0.22;
    hand.add(fingers);

    const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.014, 0.028, 4, 6), mat.skin);
    thumb.position.set(-side * 0.024, -0.042, 0.032);
    thumb.rotation.set(0.45, 0, side * 0.4);
    hand.add(thumb);

    return { shoulder, upperArm, forearm, hand };
  };

  const leftArm = buildArm(1);
  const rightArm = buildArm(-1);

  // Sword mount in Kael's right hand (grip sits naturally inside palm)
  const swordMount = new THREE.Group();
  swordMount.name = 'SwordMount';
  swordMount.position.set(0, -0.055, 0.028);
  // Default ergonomic grip orientation: blade points forward-outward from hand
  swordMount.rotation.set(Math.PI * 0.48, 0, 0);
  rightArm.hand.add(swordMount);

  const swordBuilt = buildBroadsword(mat);
  swordMount.add(swordBuilt.swordGroup);

  // Ancient Energy Bow mounted on Kael's left hand
  const bowBuilt = buildAncientBow(mat);
  bowBuilt.bowGroup.position.set(0, -0.055, 0.035);
  // Align bow vertical (+Y -> world +Y) and arrow aiming forward (+Z -> world +Z) when left arm extends forward
  bowBuilt.bowGroup.rotation.set(Math.PI * 0.5, 0, 0);
  leftArm.hand.add(bowBuilt.bowGroup);

  // =========================================================================
  // LEGS, SCULPTED KNEE GUARDS & ARTICULATED CUFFED ADVENTURER BOOTS
  // =========================================================================
  const buildLeg = (side: 1 | -1) => {
    const isLeft = side > 0;
    const hip = new THREE.Group();
    hip.name = isLeft ? 'LeftHip' : 'RightHip';
    hip.position.set(side * 0.106, -0.035, 0);
    pelvis.add(hip);

    const thigh = new THREE.Group();
    thigh.name = isLeft ? 'LeftThigh' : 'RightThigh';
    hip.add(thigh);

    // Rounded hip socket (ensures zero seam inside tunic flaps)
    const hipCap = new THREE.Mesh(new THREE.SphereGeometry(0.082, 12, 10), mat.trousers);
    thigh.add(hipCap);

    // Tapered athletic adventurer trousers
    const thighGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.058, -0.39),
        new THREE.Vector2(0.068, -0.25),
        new THREE.Vector2(0.082, -0.08),
        new THREE.Vector2(0.080, 0.0),
      ],
      14
    );
    const thighMesh = new THREE.Mesh(thighGeo, mat.trousers);
    thighMesh.castShadow = true;
    attachOutline(thighMesh, 0.0045);
    thigh.add(thighMesh);

    // Sculpted knee joint & leather knee cap (hides bend cleanly!)
    const kneeCap = new THREE.Mesh(new THREE.SphereGeometry(0.061, 12, 10), mat.trousers);
    kneeCap.position.y = -0.39;
    thigh.add(kneeCap);

    const shin = new THREE.Group();
    shin.name = isLeft ? 'LeftShin' : 'RightShin';
    shin.position.set(0, -0.39, 0);
    thigh.add(shin);

    // Tall cuffed leather adventurer boot shaft
    const bootShaftGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.048, -0.365),
        new THREE.Vector2(0.056, -0.24),
        new THREE.Vector2(0.068, -0.10),
        new THREE.Vector2(0.075, -0.035),
        new THREE.Vector2(0.064, 0.0),
      ],
      14
    );
    const bootShaft = new THREE.Mesh(bootShaftGeo, mat.leatherDark);
    bootShaft.castShadow = true;
    attachOutline(bootShaft, 0.0045);
    shin.add(bootShaft);

    // Folded warm-leather boot cuff right below knee
    const bootCuffGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.074, -0.11),
        new THREE.Vector2(0.084, -0.055),
        new THREE.Vector2(0.082, -0.015),
        new THREE.Vector2(0.065, -0.01),
      ],
      14
    );
    const bootCuff = new THREE.Mesh(bootCuffGeo, mat.leatherWarm);
    attachOutline(bootCuff, 0.004);
    shin.add(bootCuff);

    // Boot instep leather strap + small brass buckle
    const bootStrap = new THREE.Mesh(
      new THREE.TorusGeometry(0.057, 0.009, 6, 14),
      mat.leatherWarm
    );
    bootStrap.rotation.x = Math.PI * 0.5;
    bootStrap.position.y = -0.28;
    shin.add(bootStrap);

    // Ankle socket
    const ankleCap = new THREE.Mesh(new THREE.SphereGeometry(0.050, 10, 8), mat.leatherDark);
    ankleCap.position.y = -0.365;
    shin.add(ankleCap);

    // Articulated Foot & Heel (sole sits at y = -0.08 relative to ankle -> world Y = 0.000!)
    const foot = new THREE.Group();
    foot.name = isLeft ? 'LeftFoot' : 'RightFoot';
    foot.position.set(0, -0.365, 0);
    shin.add(foot);

    const heelMesh = new THREE.Mesh(new THREE.BoxGeometry(0.096, 0.074, 0.135), mat.leatherDark);
    heelMesh.position.set(0, -0.042, 0.025);
    heelMesh.castShadow = true;
    attachOutline(heelMesh, 0.004);
    foot.add(heelMesh);

    const soleHeel = new THREE.Mesh(new THREE.BoxGeometry(0.102, 0.022, 0.142), mat.sheikahBody);
    soleHeel.position.set(0, -0.069, 0.025);
    foot.add(soleHeel);

    // Articulated Toe Box (pivots cleanly at ball of foot for ergonomic toe-off!)
    const toe = new THREE.Group();
    toe.name = isLeft ? 'LeftToe' : 'RightToe';
    toe.position.set(0, -0.055, 0.095);
    foot.add(toe);

    const toeUpper = new THREE.Mesh(new THREE.SphereGeometry(0.052, 12, 10), mat.leatherDark);
    toeUpper.scale.set(0.95, 0.62, 1.38);
    toeUpper.position.set(0, 0.004, 0.036);
    toeUpper.castShadow = true;
    attachOutline(toeUpper, 0.0038);
    toe.add(toeUpper);

    const toeSole = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.02, 0.095), mat.sheikahBody);
    toeSole.position.set(0, -0.015, 0.038);
    toe.add(toeSole);

    return { hip, thigh, shin, foot, toe };
  };

  const leftLeg = buildLeg(1);
  const rightLeg = buildLeg(-1);

  // =========================================================================
  // SMOOTH CONTINUOUS 24-SUBDIVISION FLOWING ADVENTURER'S SCARF (ZERO KINKS!)
  // =========================================================================
  const scarfGroup = new THREE.Group();
  scarfGroup.name = 'HeroFlowingScarf';
  root.add(scarfGroup);

  const ribbonSteps = 24;
  const vertCount = (ribbonSteps + 1) * 2;
  const scarfPositions = new Float32Array(vertCount * 3);
  const scarfNormals = new Float32Array(vertCount * 3);
  const scarfUvs = new Float32Array(vertCount * 2);
  const scarfIndices: number[] = [];

  for (let i = 0; i <= ribbonSteps; i++) {
    const u = i / ribbonSteps;
    const v0 = i * 2;
    const v1 = v0 + 1;
    scarfUvs[v0 * 2] = u;
    scarfUvs[v0 * 2 + 1] = 0;
    scarfUvs[v1 * 2] = u;
    scarfUvs[v1 * 2 + 1] = 1;
    // Initialize safe upward normals
    scarfNormals[v0 * 3 + 1] = 1;
    scarfNormals[v1 * 3 + 1] = 1;
  }
  for (let i = 0; i < ribbonSteps; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    scarfIndices.push(a, c, b, b, c, d);
  }

  const scarfRibbonGeo = new THREE.BufferGeometry();
  scarfRibbonGeo.setAttribute('position', new THREE.BufferAttribute(scarfPositions, 3));
  scarfRibbonGeo.setAttribute('normal', new THREE.BufferAttribute(scarfNormals, 3));
  scarfRibbonGeo.setAttribute('uv', new THREE.BufferAttribute(scarfUvs, 2));
  scarfRibbonGeo.setIndex(scarfIndices);

  const scarfMesh = new THREE.Mesh(scarfRibbonGeo, mat.scarfRibbon);
  scarfMesh.name = 'HeroScarfRibbonMesh';
  scarfMesh.castShadow = true;
  scarfMesh.frustumCulled = false;
  scarfGroup.add(scarfMesh);

  // 3 sculpted golden fringe tassels attached cleanly to the smooth ribbon tip!
  const scarfTasselGroup = new THREE.Group();
  scarfTasselGroup.name = 'HeroScarfTassels';
  for (let f = -1; f <= 1; f++) {
    const tassel = new THREE.Mesh(
      new THREE.ConeGeometry(0.016, 0.072, 5),
      mat.scarfAccent
    );
    tassel.rotation.x = Math.PI * 0.5;
    tassel.position.set(f * 0.055, 0, 0.032);
    scarfTasselGroup.add(tassel);
  }
  scarfGroup.add(scarfTasselGroup);

  return {
    root,
    bodyPivot,
    pelvis,
    spineLower,
    spineUpper,
    chest,
    neck,
    head,

    leftShoulder: leftArm.shoulder,
    leftUpperArm: leftArm.upperArm,
    leftForearm: leftArm.forearm,
    leftHand: leftArm.hand,

    rightShoulder: rightArm.shoulder,
    rightUpperArm: rightArm.upperArm,
    rightForearm: rightArm.forearm,
    rightHand: rightArm.hand,
    swordMount,
    swordGroup: swordBuilt.swordGroup,
    swordBaseMarker: swordBuilt.baseMarker,
    swordTipMarker: swordBuilt.tipMarker,
    swordRuneMeshes: swordBuilt.runeMeshes,
    swordMasterAura: swordBuilt.masterAura,

    backScabbard,
    backSwordSlot,
    shieldColliderAnchor,
    sheikahSlateGlow,

    bowGroup: bowBuilt.bowGroup,
    bowStringTop: bowBuilt.bowStringTop,
    bowStringBot: bowBuilt.bowStringBot,
    arrowGroup: bowBuilt.arrowGroup,

    leftHip: leftLeg.hip,
    leftThigh: leftLeg.thigh,
    leftShin: leftLeg.shin,
    leftFoot: leftLeg.foot,
    leftToe: leftLeg.toe,

    rightHip: rightLeg.hip,
    rightThigh: rightLeg.thigh,
    rightShin: rightLeg.shin,
    rightFoot: rightLeg.foot,
    rightToe: rightLeg.toe,

    earLeft,
    earRight,
    hairTuft,
    bangLeft,
    bangRight,

    tunicFlaps,
    scarfAnchor,
    scarfGroup,
    scarfRibbonGeo,
    scarfTasselGroup,

    face,
  };
}
