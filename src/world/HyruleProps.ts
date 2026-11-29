import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { WorldObstacle } from '../types';
import {
  PLAYABLE_RADIUS,
  SHRINE_PLAZA_RADIUS,
  hash2D,
  sampleDirtPathMask,
  sampleGroundHeight,
} from './TerrainMath';
import {
  type BotWLightingUniforms,
  createBotWToonMaterial,
  getBarkTexture,
  getGrassBrushTexture,
  getShrineRuneEmissiveTexture,
  getShrineRuneTexture,
  getStoneBlockTexture,
} from './ToonShaders';

interface TreePlacement {
  x: number;
  z: number;
  scale: number;
  rotY: number;
  variant: number;
  isPerimeter: boolean;
}

/**
 * Applies warm-top to cool-bottom painterly vertex coloring onto a geometry
 * for signature BotW billowy foliage canopies and moss-capped boulders.
 */
function paintVerticalVertexColors(
  geo: THREE.BufferGeometry,
  bottomCol: THREE.Color,
  midCol: THREE.Color,
  topCol: THREE.Color,
  jitter = 0.05,
): THREE.BufferGeometry {
  const pos = geo.attributes.position;
  geo.computeBoundingBox();
  const minY = geo.boundingBox ? geo.boundingBox.min.y : -1;
  const maxY = geo.boundingBox ? geo.boundingBox.max.y : 1;
  const span = Math.max(0.001, maxY - minY);

  const colors = new Float32Array(pos.count * 3);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const t = THREE.MathUtils.clamp((y - minY) / span, 0, 1);

    if (t < 0.5) {
      tmp.copy(bottomCol).lerp(midCol, t * 2);
    } else {
      tmp.copy(midCol).lerp(topCol, (t - 0.5) * 2);
    }

    const n = (hash2D(Math.round(x * 13 + y * 7), Math.round(z * 13 - y * 5)) - 0.5) * jitter;
    colors[i * 3 + 0] = THREE.MathUtils.clamp(tmp.r + n, 0, 1);
    colors[i * 3 + 1] = THREE.MathUtils.clamp(tmp.g + n * 1.1, 0, 1);
    colors[i * 3 + 2] = THREE.MathUtils.clamp(tmp.b + n * 0.7, 0, 1);
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/**
 * Sculpts an organic low-poly faceted boulder geometry with flat mossy top tendency.
 */
function buildSculptedBoulderGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1.0, 1);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const bump =
      0.86 +
      0.16 * Math.sin(x * 3.1 + y * 2.4) +
      0.12 * Math.cos(z * 2.9 - x * 1.7);
    const squashY = y > 0 ? y * 0.72 : y * 0.55;
    pos.setXYZ(i, x * bump * 1.12, squashY * bump + 0.36, z * bump * 0.96);
  }
  geo.computeVertexNormals();
  return paintVerticalVertexColors(
    geo,
    new THREE.Color('#646862'),
    new THREE.Color('#84857a'),
    new THREE.Color('#6e7d40'), // Warm olive moss cap harmonizing with meadow
    0.06,
  );
}

/**
 * Sculpts a charming curving tapered BotW tree trunk with gentle root flare.
 */
function buildTreeTrunkGeometry(): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.28, 0.62, 4.4, 8, 6);
  geo.translate(0, 2.2, 0);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const t = y / 4.4;

    // Gentle artistic S-curve lean
    const bendX = Math.sin(t * Math.PI * 0.95) * 0.34;
    const bendZ = Math.cos(t * Math.PI * 0.7) * 0.14 - 0.14;

    // Root flare at base
    const flare = t < 0.22 ? 1.0 + (1.0 - t / 0.22) * 0.36 * (0.7 + 0.3 * Math.sin(Math.atan2(z, x) * 4)) : 1.0;

    pos.setXYZ(i, x * flare + bendX, y, z * flare + bendZ);
  }

  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a billowy clustered BotW cel-shaded tree foliage crown (merged multi-puff geometry
 * with rich warm-chartreuse top highlights and deep emerald undersides).
 */
function buildTreeCanopyGeometry(): THREE.BufferGeometry {
  const puffs = [
    { x: 0.25, y: 5.35, z: 0.0, rx: 2.15, ry: 1.55, rz: 2.08 },
    { x: -1.25, y: 4.78, z: 0.7, rx: 1.5, ry: 1.18, rz: 1.48 },
    { x: 1.42, y: 4.86, z: -0.5, rx: 1.58, ry: 1.22, rz: 1.52 },
    { x: 0.1, y: 4.68, z: -1.28, rx: 1.48, ry: 1.14, rz: 1.44 },
    { x: -0.26, y: 4.76, z: 1.32, rx: 1.44, ry: 1.12, rz: 1.4 },
    { x: 0.32, y: 6.38, z: -0.08, rx: 1.42, ry: 1.08, rz: 1.38 },
  ];

  const base = new THREE.IcosahedronGeometry(1.0, 1);
  const nonIndexed = base.index ? base.toNonIndexed() : base.clone();
  const basePos = nonIndexed.attributes.position;
  const totalVerts = basePos.count * puffs.length;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  let writeIdx = 0;
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (let p = 0; p < puffs.length; p++) {
    const puff = puffs[p];
    for (let i = 0; i < basePos.count; i++) {
      v.fromBufferAttribute(basePos, i);
      // Organic billowy lumpiness
      const lump =
        0.92 +
        0.12 * Math.sin(v.x * 3.7 + p * 1.9) +
        0.09 * Math.cos(v.z * 4.1 - p * 1.3);

      const wx = v.x * puff.rx * lump + puff.x;
      const wy = v.y * puff.ry * lump + puff.y;
      const wz = v.z * puff.rz * lump + puff.z;

      positions[writeIdx * 3 + 0] = wx;
      positions[writeIdx * 3 + 1] = wy;
      positions[writeIdx * 3 + 2] = wz;

      // Soft outward spherical normal relative to canopy center gives classic BotW painterly shading!
      n.set(wx - 0.15, (wy - 4.1) * 1.15, wz).normalize();
      normals[writeIdx * 3 + 0] = n.x;
      normals[writeIdx * 3 + 1] = n.y;
      normals[writeIdx * 3 + 2] = n.z;

      uvs[writeIdx * 2 + 0] = wx * 0.25;
      uvs[writeIdx * 2 + 1] = wz * 0.25;
      writeIdx++;
    }
  }

  base.dispose();
  nonIndexed.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));

  return paintVerticalVertexColors(
    merged,
    new THREE.Color('#294d38'), // Deep painted forest green underside
    new THREE.Color('#447849'), // BotW canopy foliage green (#458557 family)
    new THREE.Color('#7e9143'), // Warm sunlit olive-green crown
    0.05,
  );
}

type StaticBucketKey =
  | 'dais'
  | 'stone'
  | 'mossyStone'
  | 'darkSlate'
  | 'sheikahBase'
  | 'cyan'
  | 'flame'
  | 'wood';

function normalizeForBatch(
  geo: THREE.BufferGeometry,
  matrix: THREE.Matrix4,
): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (!g.attributes.normal) {
    g.computeVertexNormals();
  }
  if (!g.attributes.uv) {
    const count = g.attributes.position.count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  for (const attrName of Object.keys(g.attributes)) {
    if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
      g.deleteAttribute(attrName);
    }
  }
  g.applyMatrix4(matrix);
  return g;
}

export class HyruleProps {
  readonly group = new THREE.Group();
  private readonly scene: THREE.Scene;
  private readonly lighting: BotWLightingUniforms;
  private readonly obstacles: WorldObstacle[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly runeGlowMats: THREE.ShaderMaterial[] = [];

  // Build-time static geometry buckets flushed into 1 merged Mesh per shared material
  private readonly staticBuckets: Record<StaticBucketKey, THREE.BufferGeometry[]> = {
    dais: [],
    stone: [],
    mossyStone: [],
    darkSlate: [],
    sheikahBase: [],
    cyan: [],
    flame: [],
    wood: [],
  };
  private readonly mossMatrices: THREE.Matrix4[] = [];
  private readonly parentObj = new THREE.Object3D();
  private readonly childObj = new THREE.Object3D();
  private readonly worldMat = new THREE.Matrix4();

  constructor(scene: THREE.Scene, lighting: BotWLightingUniforms) {
    this.scene = scene;
    this.lighting = lighting;
    this.group.name = 'HyruleProps';

    const stoneTex = getStoneBlockTexture();
    const barkTex = getBarkTexture();
    const grassTex = getGrassBrushTexture();
    const shrineTex = getShrineRuneTexture();
    const shrineEmissiveTex = getShrineRuneEmissiveTexture();

    // Shared BotW cel-shaded materials
    const stoneMat = this.trackMat(
      createBotWToonMaterial(lighting, {
        color: '#a48556', // Weathered BotW ruin sandstone (#b77e37 family)
        map: stoneTex,
        uvScale: 1.5,
        rimStrength: 0.24,
        playerCutaway: true,
        cutawayRadius: 2.35,
      }),
    );

    const mossyStoneMat = this.trackMat(
      createBotWToonMaterial(lighting, {
        color: '#8e805a',
        map: stoneTex,
        uvScale: 1.2,
        rimStrength: 0.24,
        playerCutaway: true,
        cutawayRadius: 2.35,
      }),
    );

    const darkSlateMat = this.trackMat(
      createBotWToonMaterial(lighting, {
        color: '#2a4b59', // BotW dark teal Sheikah stone (ref-004/05)
        map: stoneTex,
        uvScale: 1.0,
        rimStrength: 0.26,
        playerCutaway: true,
        cutawayRadius: 2.2,
      }),
    );

    const sheikahBaseMat = this.trackMat(
      createBotWToonMaterial(lighting, {
        color: '#2f4c58', // Dark teal-slate Sheikah base/pedestal stone
        map: stoneTex,
        uvScale: 1.2,
        rimStrength: 0.24,
        playerCutaway: true,
        cutawayRadius: 2.2,
      }),
    );

    const sheikahDaisMat = this.trackMat(
      createBotWToonMaterial(lighting, {
        color: '#2d4b58', // Flush dark-teal ground dais stone (no cutaway under hero)
        map: stoneTex,
        uvScale: 1.2,
        rimStrength: 0.22,
      }),
    );

    const sheikahCyanMat = this.trackMat(
      createBotWToonMaterial(lighting, {
        color: '#22d8ff',
        emissive: new THREE.Color(0.04, 1.48, 2.35), // Vivid electric BotW cyan (#5be1ff, low red so bloom never turns silvery)
        emissiveIntensity: 1.0,
        pulseSpeed: 2.2,
        rimStrength: 0.4,
        toneMapped: false,
      }),
    );
    this.runeGlowMats.push(sheikahCyanMat);

    const lanternFlameMat = this.trackMat(
      createBotWToonMaterial(lighting, {
        color: '#ff9c10', // Warm Sheikah amber-orange accent lamp (ref-004/05)
        emissive: new THREE.Color(2.9, 1.15, 0.1), // HDR warm orange > 1.4 luminance for bloom
        emissiveIntensity: 1.0,
        pulseSpeed: 3.8,
        rimStrength: 0.35,
        toneMapped: false,
      }),
    );
    this.runeGlowMats.push(lanternFlameMat);

    const shrineDiscMat = this.trackMat(
      createBotWToonMaterial(lighting, {
        color: '#ffffff',
        map: shrineTex,
        emissiveMap: shrineEmissiveTex,
        uvScale: 1.0,
        emissive: new THREE.Color(0.05, 1.55, 2.4), // Electric HDR cyan glyphs only; dark stone stays non-blooming
        emissiveIntensity: 1.05,
        pulseSpeed: 1.8,
        rimStrength: 0.14,
        toneMapped: false,
      }),
    );
    this.runeGlowMats.push(shrineDiscMat);

    const woodMat = this.trackMat(
      createBotWToonMaterial(lighting, {
        color: '#8c6644',
        map: barkTex,
        uvScale: 1.2,
        rimStrength: 0.22,
      }),
    );

    const trunkMat = this.trackMat(
      createBotWToonMaterial(lighting, {
        color: '#826146',
        map: barkTex,
        uvScale: 1.6,
        rimStrength: 0.22,
        playerCutaway: true,
        cutawayRadius: 1.85,
      }),
    );

    const canopyEmeraldMat = this.trackMat(
      createBotWToonMaterial(lighting, {
        color: '#ffffff',
        useVertexColors: true,
        map: grassTex,
        uvScale: 1.0,
        windSway: 0.24,
        rimStrength: 0.36,
        rimPower: 2.8,
        playerCutaway: true,
        cutawayRadius: 3.35,
      }),
    );

    const canopyAutumnGoldMat = this.trackMat(
      createBotWToonMaterial(lighting, {
        color: '#d9b062', // Soft Akkala golden-amber accent tree
        useVertexColors: true,
        map: grassTex,
        uvScale: 1.0,
        windSway: 0.24,
        rimStrength: 0.36,
        rimPower: 2.8,
        playerCutaway: true,
        cutawayRadius: 3.35,
      }),
    );

    const boulderMat = this.trackMat(
      createBotWToonMaterial(lighting, {
        color: '#ffffff',
        useVertexColors: true,
        map: stoneTex,
        uvScale: 1.4,
        rimStrength: 0.24,
      }),
    );

    const mossDrapMat = this.trackMat(
      createBotWToonMaterial(lighting, {
        color: '#5a6e3a',
        windSway: 0.14,
        rimStrength: 0.28,
      }),
    );

    // 1. Central Ancient Sheikah Shrine Plaza (0, 0)
    this.buildCentralShrinePlaza(shrineDiscMat);

    // 2. Iconic Showcase Backdrop & Ruined Hyrule Archways / Sheikah Pillars
    this.buildRuinedArchwaysAndPillars();

    // 3. Hyrule Wooden Trail Signposts & Ancient Stone Lanterns
    this.buildSignpostsAndLanterns();

    // 4. BotW Cel-Shaded Trees (Playable meadow + Lush perimeter highland rim)
    this.buildTrees(trunkMat, canopyEmeraldMat, canopyAutumnGoldMat);

    // 5. Weathered Mossy Boulders & Natural Perimeter Standing Stones
    this.buildBouldersAndPerimeter(boulderMat);

    // 6. Flush all batched static prop geometry into 1 merged Mesh per shared material
    //    + 1 InstancedMesh for wind-swaying archway moss tufts (reduces ~245 static meshes to 10 draw calls!)
    this.flushStaticBatch('dais', sheikahDaisMat, false, true, 'BatchedSheikahDais');
    this.flushStaticBatch('stone', stoneMat, true, true, 'BatchedRuinSandstone');
    this.flushStaticBatch('mossyStone', mossyStoneMat, true, true, 'BatchedMossyRuinsAndWalls');
    this.flushStaticBatch('darkSlate', darkSlateMat, true, true, 'BatchedDarkSlateSheikah');
    this.flushStaticBatch('sheikahBase', sheikahBaseMat, true, true, 'BatchedSheikahStoneBase');
    this.flushStaticBatch('cyan', sheikahCyanMat, false, false, 'BatchedSheikahCyanRunes');
    this.flushStaticBatch('flame', lanternFlameMat, false, false, 'BatchedSheikahLanternFlames');
    this.flushStaticBatch('wood', woodMat, true, false, 'BatchedWoodenSignposts');
    this.flushInstancedMoss(mossDrapMat);

    this.scene.add(this.group);
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  private addObstacle(x: number, z: number, radius: number): void {
    this.obstacles.push({ x, z, radius });
  }

  private pushStatic(bucket: StaticBucketKey, geo: THREE.BufferGeometry, matrix: THREE.Matrix4): void {
    this.staticBuckets[bucket].push(normalizeForBatch(geo, matrix));
  }

  private composeChild(
    parentMat: THREE.Matrix4,
    px: number,
    py: number,
    pz: number,
    rx = 0,
    ry = 0,
    rz = 0,
    sx = 1,
    sy = 1,
    sz = 1,
  ): THREE.Matrix4 {
    this.childObj.position.set(px, py, pz);
    this.childObj.rotation.set(rx, ry, rz);
    this.childObj.scale.set(sx, sy, sz);
    this.childObj.updateMatrix();
    this.worldMat.multiplyMatrices(parentMat, this.childObj.matrix);
    return this.worldMat;
  }

  private flushStaticBatch(
    bucket: StaticBucketKey,
    material: THREE.Material,
    castShadow: boolean,
    receiveShadow: boolean,
    name: string,
  ): void {
    const pieces = this.staticBuckets[bucket];
    if (pieces.length === 0) return;
    const merged = mergeGeometries(pieces, false);
    for (let i = 0; i < pieces.length; i++) {
      pieces[i].dispose();
    }
    pieces.length = 0;
    if (!merged) {
      throw new Error(`HyruleProps: mergeGeometries failed for bucket "${bucket}"`);
    }
    this.trackGeo(merged);
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    this.group.add(mesh);
  }

  private flushInstancedMoss(mossDrapMat: THREE.Material): void {
    const count = this.mossMatrices.length;
    if (count === 0) return;
    const mossGeo = this.trackGeo(new THREE.DodecahedronGeometry(0.65, 0));
    const mossMesh = new THREE.InstancedMesh(mossGeo, mossDrapMat, count);
    mossMesh.name = 'InstancedArchwayMoss';
    for (let i = 0; i < count; i++) {
      mossMesh.setMatrixAt(i, this.mossMatrices[i]);
    }
    mossMesh.instanceMatrix.needsUpdate = true;
    this.mossMatrices.length = 0;
    this.group.add(mossMesh);
  }

  private buildCentralShrinePlaza(shrineDiscMat: THREE.Material): void {
    const identity = this.parentObj.matrix.identity();

    // Compact iconic octagonal stone shrine dais flush with y=0 so lush grass frames the hero up close!
    const outerDaisGeo = new THREE.CylinderGeometry(3.35, 3.85, 0.22, 16);
    this.pushStatic('dais', outerDaisGeo, this.composeChild(identity, 0, -0.095, 0));
    outerDaisGeo.dispose();

    // Inner bevel stone trim ring
    const trimGeo = new THREE.TorusGeometry(3.15, 0.11, 6, 32);
    trimGeo.rotateX(Math.PI / 2);
    this.pushStatic('dais', trimGeo, this.composeChild(identity, 0, 0.03, 0));
    trimGeo.dispose();

    // Carved Sheikah Rune Medallion flush at center (hero stands cleanly on top — iconic Travel Gate!)
    const discGeo = this.trackGeo(new THREE.CylinderGeometry(2.65, 2.75, 0.05, 32));
    const disc = new THREE.Mesh(discGeo, shrineDiscMat);
    disc.name = 'SheikahTravelGateDisc';
    disc.position.y = 0.025;
    disc.receiveShadow = true;
    this.group.add(disc);

    // Luminous HDR cyan Sheikah rings encircling the Travel Gate medallion (ref-006)
    const runeRingGeo = new THREE.TorusGeometry(2.78, 0.055, 6, 48);
    runeRingGeo.rotateX(Math.PI / 2);
    this.pushStatic('cyan', runeRingGeo, this.composeChild(identity, 0, 0.058, 0));
    runeRingGeo.dispose();

    const innerRingGeo = new THREE.TorusGeometry(2.02, 0.028, 6, 48);
    innerRingGeo.rotateX(Math.PI / 2);
    this.pushStatic('cyan', innerRingGeo, this.composeChild(identity, 0, 0.056, 0));
    innerRingGeo.dispose();

    // 4 ancient Sheikah Pedestal Monoliths pushed outside the central combat lane (r = 17.0)
    // so early-fight camera framing stays completely unobstructed while preserving plaza landmarks
    const pedBaseGeo = new THREE.BoxGeometry(1.45, 0.55, 1.45);
    const pedShaftGeo = new THREE.CylinderGeometry(0.46, 0.62, 2.35, 6);
    const pedCapGeo = new THREE.CylinderGeometry(0.68, 0.54, 0.34, 6);
    const pedRuneGeo = new THREE.BoxGeometry(0.16, 1.65, 1.06);
    const pedOrbGeo = new THREE.OctahedronGeometry(0.24, 0);

    const cornerAngles = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];
    for (const a of cornerAngles) {
      const px = Math.cos(a) * 17.0;
      const pz = Math.sin(a) * 17.0;
      const py = sampleGroundHeight(px, pz);

      this.parentObj.position.set(px, py, pz);
      this.parentObj.rotation.set(0, -a + Math.PI / 4, 0);
      this.parentObj.scale.set(1, 1, 1);
      this.parentObj.updateMatrix();
      const pedMat = this.parentObj.matrix;

      this.pushStatic('sheikahBase', pedBaseGeo, this.composeChild(pedMat, 0, 0.25, 0));
      this.pushStatic('darkSlate', pedShaftGeo, this.composeChild(pedMat, 0, 1.62, 0));
      this.pushStatic('cyan', pedRuneGeo, this.composeChild(pedMat, 0, 1.68, 0));
      this.pushStatic('sheikahBase', pedCapGeo, this.composeChild(pedMat, 0, 2.86, 0));
      this.pushStatic('flame', pedOrbGeo, this.composeChild(pedMat, 0, 3.32, 0));

      this.addObstacle(px, pz, 0.95);
    }

    pedBaseGeo.dispose();
    pedShaftGeo.dispose();
    pedCapGeo.dispose();
    pedRuneGeo.dispose();
    pedOrbGeo.dispose();
  }

  private buildArchway(
    cx: number,
    cz: number,
    rotY: number,
    span: number,
    height: number,
    brokenRight = true,
  ): void {
    const baseY = sampleGroundHeight(cx, cz);
    this.parentObj.position.set(cx, baseY - 0.15, cz);
    this.parentObj.rotation.set(0, rotY, 0);
    this.parentObj.scale.set(1, 1, 1);
    this.parentObj.updateMatrix();
    const archMat = this.parentObj.matrix;

    const halfSpan = span * 0.5;
    const colGeo = new THREE.BoxGeometry(1.55, height, 1.55);
    const plinthGeo = new THREE.BoxGeometry(2.15, 0.85, 2.15);
    const capitalGeo = new THREE.BoxGeometry(2.1, 0.65, 2.05);
    const runeBandGeo = new THREE.BoxGeometry(1.66, 0.22, 1.66);
    const sconceFrameGeo = new THREE.BoxGeometry(0.46, 0.64, 0.42);
    const sconceLampGeo = new THREE.OctahedronGeometry(0.18, 0);

    // Left & right massive temple columns
    for (const side of [-1, 1]) {
      const lx = side * halfSpan;
      this.pushStatic('mossyStone', plinthGeo, this.composeChild(archMat, lx, 0.42, 0));

      const colH = side === 1 && brokenRight ? height * 0.92 : height;
      this.pushStatic('stone', colGeo, this.composeChild(archMat, lx, 0.8 + colH * 0.5, 0, 0, 0, 0, 1, colH / height, 1));

      // Glowing ancient Sheikah bands
      this.pushStatic('cyan', runeBandGeo, this.composeChild(archMat, lx, 2.1, 0));
      this.pushStatic('cyan', runeBandGeo, this.composeChild(archMat, lx, height * 0.65, 0));

      // Warm HDR orange Sheikah accent sconces mounted in dark teal stone (ref-004/05)
      for (const faceZ of [-0.88, 0.88]) {
        this.pushStatic('darkSlate', sconceFrameGeo, this.composeChild(archMat, lx, 3.35, faceZ));
        this.pushStatic(
          'flame',
          sconceLampGeo,
          this.composeChild(archMat, lx, 3.38, faceZ + Math.sign(faceZ) * 0.14, 0, 0, 0, 0.85, 1.35, 0.85),
        );
      }

      this.pushStatic('darkSlate', capitalGeo, this.composeChild(archMat, lx, 0.8 + colH + 0.28, 0));

      // Register world-space obstacle for each column foot (leaving the archway passage wide open!)
      const cosR = Math.cos(rotY);
      const sinR = Math.sin(rotY);
      const wx = cx + lx * cosR;
      const wz = cz - lx * sinR;
      this.addObstacle(wx, wz, 1.25);
    }

    // Weathered stone lintel spanning the archway
    const lintelLen = brokenRight ? span * 0.84 : span + 2.5;
    const lintelGeo = new THREE.BoxGeometry(lintelLen, 1.18, 1.75);
    this.pushStatic(
      'mossyStone',
      lintelGeo,
      this.composeChild(archMat, brokenRight ? -span * 0.08 : 0, height + 1.35, 0, 0, 0, brokenRight ? -0.045 : 0),
    );

    // Decorative ancient slate keystone medallion
    const crestGeo = new THREE.OctahedronGeometry(0.65, 0);
    this.pushStatic(
      'darkSlate',
      crestGeo,
      this.composeChild(archMat, brokenRight ? -0.5 : 0, height + 2.25, 0, 0, 0, 0, 1.1, 1.4, 0.55),
    );

    const crestGlowGeo = new THREE.OctahedronGeometry(0.32, 0);
    this.pushStatic('cyan', crestGlowGeo, this.composeChild(archMat, brokenRight ? -0.5 : 0, height + 2.25, 0.25));
    this.pushStatic('cyan', crestGlowGeo, this.composeChild(archMat, brokenRight ? -0.5 : 0, height + 2.25, -0.25));

    // Stylized hanging moss tufts along the lintel (instanced so local pos.y preserves windSway!)
    for (let m = 0; m < 4; m++) {
      const mWorld = this.composeChild(
        archMat,
        -halfSpan * 0.75 + m * (span * 0.44),
        height + 1.85,
        m % 2 === 0 ? 0.55 : -0.55,
        0,
        0,
        0,
        1.1,
        0.55,
        0.8,
      );
      this.mossMatrices.push(mWorld.clone());
    }

    colGeo.dispose();
    plinthGeo.dispose();
    capitalGeo.dispose();
    runeBandGeo.dispose();
    sconceFrameGeo.dispose();
    sconceLampGeo.dispose();
    lintelGeo.dispose();
    crestGeo.dispose();
    crestGlowGeo.dispose();
  }

  private buildSheikahPillar(
    x: number,
    z: number,
    height: number,
    tiltX: number,
    tiltZ: number,
  ): void {
    const y = sampleGroundHeight(x, z);
    this.parentObj.position.set(x, y - 0.15, z);
    this.parentObj.rotation.set(tiltX, hash2D(Math.round(x), Math.round(z)) * Math.PI * 2, tiltZ);
    this.parentObj.scale.set(1, 1, 1);
    this.parentObj.updateMatrix();
    const pillarMat = this.parentObj.matrix;

    const baseGeo = new THREE.CylinderGeometry(0.85, 1.05, 0.7, 6);
    const bodyGeo = new THREE.CylinderGeometry(0.56, 0.78, height, 6);
    const ringGeo = new THREE.TorusGeometry(0.68, 0.08, 6, 12);
    ringGeo.rotateX(Math.PI / 2);
    const slitGeo = new THREE.BoxGeometry(0.14, height * 0.58, 1.38);

    this.pushStatic('sheikahBase', baseGeo, this.composeChild(pillarMat, 0, 0.35, 0));
    this.pushStatic('darkSlate', bodyGeo, this.composeChild(pillarMat, 0, 0.65 + height * 0.5, 0));
    this.pushStatic('cyan', ringGeo, this.composeChild(pillarMat, 0, height * 0.68, 0));
    this.pushStatic('cyan', slitGeo, this.composeChild(pillarMat, 0, height * 0.55, 0));

    baseGeo.dispose();
    bodyGeo.dispose();
    ringGeo.dispose();
    slitGeo.dispose();

    this.addObstacle(x, z, 1.05);
  }

  private buildRuinedArchwaysAndPillars(): void {
    // 1. ICONIC SHOWCASE VISTA ARCHWAY (north of central shrine plaza, clear of early combat lane)
    this.buildArchway(0, -22.5, 0.04, 9.8, 6.8, true);

    // 2. Cardinal & Quadrant Landmark Ruined Arches across Hyrule Field
    this.buildArchway(44, -26, -0.58, 10.2, 6.2, true);
    this.buildArchway(-46, -24, 0.52, 10.2, 6.4, false);
    this.buildArchway(38, 42, 0.72, 10.0, 5.8, true);
    this.buildArchway(-40, 44, -0.68, 10.0, 6.0, true);

    // 3. Sculpted Ancient Dark-Teal Sheikah Pillars flanking the showcase vista & outer trails
    const pillars: Array<[number, number, number, number, number]> = [
      [-14.0, -21.5, 4.6, 0.04, -0.05],
      [14.5, -23.5, 5.2, -0.03, 0.04],
      [-23.0, -34.0, 5.8, 0.05, 0.03],
      [25.5, -35.0, 4.9, -0.04, -0.03],
      [26.0, 14.0, 4.4, 0.03, -0.05],
      [-28.0, 16.0, 4.8, -0.05, 0.04],
      [4.0, 32.0, 5.1, 0.04, 0.02],
      [-58.0, 6.0, 5.4, -0.06, 0.03],
      [60.0, -4.0, 5.2, 0.05, -0.04],
      [2.0, -56.0, 6.0, -0.03, 0.05],
      [-14.0, 58.0, 4.7, 0.06, -0.04],
    ];

    for (const [x, z, h, tx, tz] of pillars) {
      this.buildSheikahPillar(x, z, h, tx, tz);
    }
  }

  private buildSignpostsAndLanterns(): void {
    // Charming Hyrule Wooden Trail Signposts along the outer winding dirt paths (clear of central fight ring)
    const postGeo = new THREE.CylinderGeometry(0.11, 0.14, 2.35, 6);
    const boardGeo = new THREE.BoxGeometry(1.45, 0.36, 0.12);
    const arrowTipGeo = new THREE.ConeGeometry(0.22, 0.34, 4);
    arrowTipGeo.rotateZ(-Math.PI / 2);

    const signCoords: Array<[number, number, number]> = [
      [7.8, -19.5, 0.35],
      [-22.5, 4.6, -1.2],
      [23.0, -4.4, 1.85],
      [-8.4, 23.5, 2.75],
    ];

    for (const [x, z, rotY] of signCoords) {
      const y = sampleGroundHeight(x, z);
      this.parentObj.position.set(x, y, z);
      this.parentObj.rotation.set(0, rotY, 0);
      this.parentObj.scale.set(1, 1, 1);
      this.parentObj.updateMatrix();
      const signMat = this.parentObj.matrix;

      this.pushStatic('wood', postGeo, this.composeChild(signMat, 0, 1.15, 0, 0, 0, 0.04));
      this.pushStatic('wood', boardGeo, this.composeChild(signMat, 0.28, 1.92, 0.05, 0, 0, -0.05));
      this.pushStatic('wood', arrowTipGeo, this.composeChild(signMat, 1.12, 1.88, 0.05));
      this.pushStatic('wood', boardGeo, this.composeChild(signMat, -0.22, 1.44, -0.04, 0, 0.42, 0.04));

      this.addObstacle(x, z, 0.42);
    }

    postGeo.dispose();
    boardGeo.dispose();
    arrowTipGeo.dispose();

    // Ancient Dark-Teal Sheikah Stone Lanterns framing outer road approaches (r >= 22, zero central camera occlusion)
    const lBaseGeo = new THREE.CylinderGeometry(0.42, 0.55, 0.4, 6);
    const lShaftGeo = new THREE.CylinderGeometry(0.2, 0.26, 1.35, 6);
    const lFireboxGeo = new THREE.BoxGeometry(0.46, 0.46, 0.46);
    const lRoofGeo = new THREE.ConeGeometry(0.68, 0.48, 6);

    const lanternCoords: Array<[number, number]> = [
      [-8.6, -24.0],
      [8.6, -24.0],
      [21.5, 5.2],
      [-21.5, -5.2],
      [10.5, 22.5],
      [-10.5, 22.5],
    ];

    for (const [x, z] of lanternCoords) {
      const y = sampleGroundHeight(x, z);
      this.parentObj.position.set(x, y, z);
      this.parentObj.rotation.set(0, 0, 0);
      this.parentObj.scale.set(1, 1, 1);
      this.parentObj.updateMatrix();
      const lanternMat = this.parentObj.matrix;

      this.pushStatic('sheikahBase', lBaseGeo, this.composeChild(lanternMat, 0, 0.2, 0));
      this.pushStatic('darkSlate', lShaftGeo, this.composeChild(lanternMat, 0, 1.05, 0));
      this.pushStatic('flame', lFireboxGeo, this.composeChild(lanternMat, 0, 1.92, 0));
      this.pushStatic('sheikahBase', lRoofGeo, this.composeChild(lanternMat, 0, 2.38, 0));

      this.addObstacle(x, z, 0.62);
    }

    lBaseGeo.dispose();
    lShaftGeo.dispose();
    lFireboxGeo.dispose();
    lRoofGeo.dispose();
  }

  private buildTrees(
    trunkMat: THREE.Material,
    canopyEmeraldMat: THREE.Material,
    canopyAutumnGoldMat: THREE.Material,
  ): void {
    const placements: TreePlacement[] = [];

    // 1. Hand-composed hero showcase vista trees framing the ruined north archway!
    const showcaseTrees: Array<[number, number, number, number]> = [
      [-16.5, -24.5, 1.24, 0],
      [17.8, -25.2, 1.32, 0],
      [-26.5, -15.0, 1.15, 0],
      [25.2, -16.5, 1.18, 1], // Golden Akkala accent tree in right mid-ground!
      [-9.5, -34.0, 1.36, 0],
      [11.0, -36.5, 1.28, 0],
    ];
    for (const [x, z, scale, variant] of showcaseTrees) {
      placements.push({
        x,
        z,
        scale,
        rotY: hash2D(Math.round(x), Math.round(z)) * Math.PI * 2,
        variant,
        isPerimeter: false,
      });
    }

    // 2. Spaciously distributed playable-field trees (always leaving generous room to kite!)
    let seed = 445566;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const targetPlayableTrees = 30;
    let attempts = 0;
    while (placements.length < targetPlayableTrees && attempts < 600) {
      attempts++;
      const r = 21 + Math.sqrt(rand()) * (PLAYABLE_RADIUS - 27);
      const a = rand() * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;

      // Stay off dirt trails & clear of central showcase corridor
      if (sampleDirtPathMask(x, z) > 0.25) continue;
      if (Math.abs(x) < 11 && z < -8 && z > -32) continue;

      // Keep generous spacing from existing trees and obstacles
      let tooClose = false;
      for (const p of placements) {
        if (Math.hypot(x - p.x, z - p.z) < 13.5) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;
      for (const o of this.obstacles) {
        if (Math.hypot(x - o.x, z - o.z) < o.radius + 5.2) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      placements.push({
        x,
        z,
        scale: 0.92 + rand() * 0.56,
        rotY: rand() * Math.PI * 2,
        variant: rand() < 0.16 ? 1 : 0, // ~16% sunlit golden Akkala foliage trees!
        isPerimeter: false,
      });
    }

    // 3. Lush Valley Perimeter Rim Trees beyond playable radius (r = 89..124)
    const perimeterCount = 46;
    for (let i = 0; i < perimeterCount; i++) {
      const angle = (i / perimeterCount) * Math.PI * 2 + (rand() - 0.5) * 0.11;
      const r = PLAYABLE_RADIUS + 4 + rand() * 34;
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;
      placements.push({
        x,
        z,
        scale: 1.25 + rand() * 0.95,
        rotY: rand() * Math.PI * 2,
        variant: rand() < 0.2 ? 1 : 0,
        isPerimeter: true,
      });
    }

    // Build GPU-instanced trunks + emerald/gold canopies (only 3 draw calls for 76 lush trees!)
    const trunkGeo = this.trackGeo(buildTreeTrunkGeometry());
    const canopyGeo = this.trackGeo(buildTreeCanopyGeometry());

    const emeraldList = placements.filter((p) => p.variant === 0);
    const goldList = placements.filter((p) => p.variant === 1);

    const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, placements.length);
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;

    const emeraldMesh = new THREE.InstancedMesh(canopyGeo, canopyEmeraldMat, emeraldList.length);
    emeraldMesh.castShadow = true;
    emeraldMesh.receiveShadow = true;

    const goldMesh = new THREE.InstancedMesh(canopyGeo, canopyAutumnGoldMat, Math.max(1, goldList.length));
    goldMesh.castShadow = true;
    goldMesh.receiveShadow = true;

    const dummy = new THREE.Object3D();
    let eIdx = 0;
    let gIdx = 0;

    for (let i = 0; i < placements.length; i++) {
      const t = placements[i];
      const y = sampleGroundHeight(t.x, t.z);
      dummy.position.set(t.x, y - 0.12, t.z);
      dummy.rotation.set(0, t.rotY, 0);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();

      trunkMesh.setMatrixAt(i, dummy.matrix);
      if (t.variant === 0) {
        emeraldMesh.setMatrixAt(eIdx++, dummy.matrix);
      } else {
        goldMesh.setMatrixAt(gIdx++, dummy.matrix);
      }

      if (!t.isPerimeter) {
        this.addObstacle(t.x, t.z, 0.78 * t.scale + 0.35);
      }
    }

    trunkMesh.instanceMatrix.needsUpdate = true;
    emeraldMesh.instanceMatrix.needsUpdate = true;
    goldMesh.count = gIdx;
    goldMesh.instanceMatrix.needsUpdate = true;

    this.group.add(trunkMesh);
    this.group.add(emeraldMesh);
    if (gIdx > 0) this.group.add(goldMesh);
  }

  private buildBouldersAndPerimeter(boulderMat: THREE.Material): void {
    const boulderGeo = this.trackGeo(buildSculptedBoulderGeometry());
    const boulderPlacements: Array<{ x: number; z: number; sx: number; sy: number; sz: number; rotY: number }> = [];

    let seed = 776611;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    // Scenic mossy boulders across playable Hyrule Field (clear of r < 18 central combat arena)
    let attempts = 0;
    while (boulderPlacements.length < 30 && attempts < 400) {
      attempts++;
      const r = SHRINE_PLAZA_RADIUS + 14.5 + Math.sqrt(rand()) * (PLAYABLE_RADIUS - SHRINE_PLAZA_RADIUS - 18.5);
      const a = rand() * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;

      if (sampleDirtPathMask(x, z) > 0.22) continue;
      if (Math.abs(x) < 9 && z < -4 && z > -26) continue;

      let clash = false;
      for (const o of this.obstacles) {
        if (Math.hypot(x - o.x, z - o.z) < o.radius + 3.2) {
          clash = true;
          break;
        }
      }
      if (clash) continue;

      const s = 0.85 + rand() * 1.15;
      boulderPlacements.push({
        x,
        z,
        sx: s * (0.9 + rand() * 0.35),
        sy: s * (0.75 + rand() * 0.4),
        sz: s * (0.9 + rand() * 0.35),
        rotY: rand() * Math.PI * 2,
      });
      this.addObstacle(x, z, s * 0.98);
    }

    // Perimeter rocky valley outcrops around r = 87..108
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2 + (rand() - 0.5) * 0.08;
      const r = PLAYABLE_RADIUS + 2.5 + rand() * 16;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const s = 2.2 + rand() * 2.8;
      boulderPlacements.push({
        x,
        z,
        sx: s * (1.0 + rand() * 0.5),
        sy: s * (0.8 + rand() * 0.6),
        sz: s * (1.0 + rand() * 0.4),
        rotY: rand() * Math.PI * 2,
      });
    }

    const boulderMesh = new THREE.InstancedMesh(boulderGeo, boulderMat, boulderPlacements.length);
    boulderMesh.castShadow = true;
    boulderMesh.receiveShadow = true;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < boulderPlacements.length; i++) {
      const b = boulderPlacements[i];
      const y = sampleGroundHeight(b.x, b.z);
      dummy.position.set(b.x, y - 0.25, b.z);
      dummy.rotation.set(0, b.rotY, 0);
      dummy.scale.set(b.sx, b.sy, b.sz);
      dummy.updateMatrix();
      boulderMesh.setMatrixAt(i, dummy.matrix);
    }
    boulderMesh.instanceMatrix.needsUpdate = true;
    this.group.add(boulderMesh);

    // Ancient broken perimeter stone boundary wall & standing monoliths around r = PLAYABLE_RADIUS + 1.5
    // Merged directly into the shared mossyStone and cyan static batches (zero extra draw calls!)
    const wallGeo = new THREE.BoxGeometry(7.2, 2.2, 1.35);
    const beaconGeo = new THREE.BoxGeometry(0.45, 3.6, 0.45);
    const boundaryCount = 24;

    let bIdx = 0;
    for (let i = 0; i < boundaryCount; i++) {
      const a = (i / boundaryCount) * Math.PI * 2;
      const r = PLAYABLE_RADIUS + 2.2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const y = sampleGroundHeight(x, z);

      dummy.position.set(x, y + 0.75, z);
      dummy.rotation.set(0, -a + Math.PI / 2, (hash2D(i, 3) - 0.5) * 0.08);
      dummy.scale.set(0.85 + hash2D(i, 7) * 0.45, 0.7 + hash2D(i, 11) * 0.75, 1.0);
      dummy.updateMatrix();
      this.pushStatic('mossyStone', wallGeo, dummy.matrix);

      if (i % 2 === 0 && bIdx < 12) {
        dummy.position.set(
          Math.cos(a + 0.13) * (r - 0.4),
          sampleGroundHeight(Math.cos(a + 0.13) * r, Math.sin(a + 0.13) * r) + 1.5,
          Math.sin(a + 0.13) * (r - 0.4),
        );
        dummy.rotation.set(0, -a, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        this.pushStatic('cyan', beaconGeo, dummy.matrix);
        bIdx++;
      }
    }
    wallGeo.dispose();
    beaconGeo.dispose();
  }

  getObstacles(): readonly WorldObstacle[] {
    return this.obstacles;
  }

  update(_dt: number, _elapsed: number): void {
    // Shift outer Sheikah pillar/ring HDR glow toward saturated crimson in Blood Moon
    // while keeping the central Travel Gate medallion vivid electric HDR cyan!
    const bm = this.lighting.uBloodMoon.value;
    if (this.runeGlowMats.length > 0) {
      const mainRune = this.runeGlowMats[0];
      const emissive = mainRune.uniforms.uEmissive.value as THREE.Color;
      emissive.setRGB(
        THREE.MathUtils.lerp(0.04, 2.35, bm * 0.78),
        THREE.MathUtils.lerp(1.48, 0.22, bm * 0.78),
        THREE.MathUtils.lerp(2.35, 0.42, bm * 0.78),
      );
    }
    if (this.runeGlowMats.length > 2) {
      const gateDisc = this.runeGlowMats[2];
      const discEmissive = gateDisc.uniforms.uEmissive.value as THREE.Color;
      discEmissive.setRGB(
        THREE.MathUtils.lerp(0.05, 0.12, bm * 0.45),
        THREE.MathUtils.lerp(1.55, 1.42, bm * 0.45),
        THREE.MathUtils.lerp(2.4, 2.32, bm * 0.45),
      );
    }
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.scene.remove(this.group);
  }
}
