import * as THREE from 'three';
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

export class HyruleProps {
  readonly group = new THREE.Group();
  private readonly scene: THREE.Scene;
  private readonly lighting: BotWLightingUniforms;
  private readonly obstacles: WorldObstacle[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly runeGlowMats: THREE.ShaderMaterial[] = [];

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
    this.buildCentralShrinePlaza(sheikahDaisMat, sheikahBaseMat, darkSlateMat, shrineDiscMat, sheikahCyanMat, lanternFlameMat);

    // 2. Iconic Showcase Backdrop & Ruined Hyrule Archways / Sheikah Pillars
    this.buildRuinedArchwaysAndPillars(
      stoneMat,
      mossyStoneMat,
      sheikahBaseMat,
      darkSlateMat,
      sheikahCyanMat,
      lanternFlameMat,
      mossDrapMat,
    );

    // 3. Hyrule Wooden Trail Signposts & Ancient Stone Lanterns
    this.buildSignpostsAndLanterns(sheikahBaseMat, darkSlateMat, woodMat, lanternFlameMat);

    // 4. BotW Cel-Shaded Trees (Playable meadow + Lush perimeter highland rim)
    this.buildTrees(trunkMat, canopyEmeraldMat, canopyAutumnGoldMat);

    // 5. Weathered Mossy Boulders & Natural Perimeter Standing Stones
    this.buildBouldersAndPerimeter(boulderMat, mossyStoneMat, sheikahCyanMat);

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

  private buildCentralShrinePlaza(
    daisMat: THREE.Material,
    sheikahBaseMat: THREE.Material,
    darkSlateMat: THREE.Material,
    shrineDiscMat: THREE.Material,
    cyanMat: THREE.Material,
    flameMat: THREE.Material,
  ): void {
    const plaza = new THREE.Group();
    plaza.name = 'CentralShrinePlaza';

    // Compact iconic octagonal stone shrine dais flush with y=0 so lush grass frames the hero up close!
    const outerDaisGeo = this.trackGeo(new THREE.CylinderGeometry(3.35, 3.85, 0.22, 16));
    const outerDais = new THREE.Mesh(outerDaisGeo, daisMat);
    outerDais.position.y = -0.095;
    outerDais.receiveShadow = true;
    plaza.add(outerDais);

    // Inner bevel stone trim ring
    const trimGeo = this.trackGeo(new THREE.TorusGeometry(3.15, 0.11, 6, 32));
    trimGeo.rotateX(Math.PI / 2);
    const trim = new THREE.Mesh(trimGeo, daisMat);
    trim.position.y = 0.03;
    plaza.add(trim);

    // Carved Sheikah Rune Medallion flush at center (hero stands cleanly on top!)
    const discGeo = this.trackGeo(new THREE.CylinderGeometry(2.65, 2.75, 0.05, 32));
    const disc = new THREE.Mesh(discGeo, shrineDiscMat);
    disc.position.y = 0.025;
    disc.receiveShadow = true;
    plaza.add(disc);

    // Luminous HDR cyan Sheikah rings encircling the Travel Gate medallion (ref-006)
    const runeRingGeo = this.trackGeo(new THREE.TorusGeometry(2.78, 0.055, 6, 48));
    runeRingGeo.rotateX(Math.PI / 2);
    const runeRing = new THREE.Mesh(runeRingGeo, cyanMat);
    runeRing.position.y = 0.058;
    plaza.add(runeRing);

    const innerRingGeo = this.trackGeo(new THREE.TorusGeometry(2.02, 0.028, 6, 48));
    innerRingGeo.rotateX(Math.PI / 2);
    const innerRing = new THREE.Mesh(innerRingGeo, cyanMat);
    innerRing.position.y = 0.056;
    plaza.add(innerRing);

    // 4 ancient Sheikah Pedestal Monoliths pushed outside the central combat lane (r = 17.0)
    // so early-fight camera framing stays completely unobstructed while preserving plaza landmarks
    const pedBaseGeo = this.trackGeo(new THREE.BoxGeometry(1.45, 0.55, 1.45));
    const pedShaftGeo = this.trackGeo(new THREE.CylinderGeometry(0.46, 0.62, 2.35, 6));
    const pedCapGeo = this.trackGeo(new THREE.CylinderGeometry(0.68, 0.54, 0.34, 6));
    const pedRuneGeo = this.trackGeo(new THREE.BoxGeometry(0.16, 1.65, 1.06));
    const pedOrbGeo = this.trackGeo(new THREE.OctahedronGeometry(0.24, 0));

    const cornerAngles = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];
    for (const a of cornerAngles) {
      const px = Math.cos(a) * 17.0;
      const pz = Math.sin(a) * 17.0;
      const py = sampleGroundHeight(px, pz);

      const ped = new THREE.Group();
      ped.position.set(px, py, pz);
      ped.rotation.y = -a + Math.PI / 4;

      const base = new THREE.Mesh(pedBaseGeo, sheikahBaseMat);
      base.position.y = 0.25;
      base.castShadow = true;
      base.receiveShadow = true;
      ped.add(base);

      const shaft = new THREE.Mesh(pedShaftGeo, darkSlateMat);
      shaft.position.y = 1.62;
      shaft.castShadow = true;
      shaft.receiveShadow = true;
      ped.add(shaft);

      const runeStrip = new THREE.Mesh(pedRuneGeo, cyanMat);
      runeStrip.position.y = 1.68;
      ped.add(runeStrip);

      const cap = new THREE.Mesh(pedCapGeo, sheikahBaseMat);
      cap.position.y = 2.86;
      cap.castShadow = true;
      ped.add(cap);

      const orb = new THREE.Mesh(pedOrbGeo, flameMat);
      orb.position.y = 3.32;
      ped.add(orb);

      plaza.add(ped);
      this.addObstacle(px, pz, 0.95);
    }

    this.group.add(plaza);
  }

  private buildArchway(
    cx: number,
    cz: number,
    rotY: number,
    span: number,
    height: number,
    stoneMat: THREE.Material,
    mossyStoneMat: THREE.Material,
    darkSlateMat: THREE.Material,
    cyanMat: THREE.Material,
    flameMat: THREE.Material,
    mossDrapMat: THREE.Material,
    brokenRight = true,
  ): void {
    const arch = new THREE.Group();
    const baseY = sampleGroundHeight(cx, cz);
    arch.position.set(cx, baseY - 0.15, cz);
    arch.rotation.y = rotY;

    const halfSpan = span * 0.5;
    const colGeo = this.trackGeo(new THREE.BoxGeometry(1.55, height, 1.55));
    const plinthGeo = this.trackGeo(new THREE.BoxGeometry(2.15, 0.85, 2.15));
    const capitalGeo = this.trackGeo(new THREE.BoxGeometry(2.1, 0.65, 2.05));
    const runeBandGeo = this.trackGeo(new THREE.BoxGeometry(1.66, 0.22, 1.66));
    const sconceFrameGeo = this.trackGeo(new THREE.BoxGeometry(0.46, 0.64, 0.42));
    const sconceLampGeo = this.trackGeo(new THREE.OctahedronGeometry(0.18, 0));

    // Left & right massive temple columns
    for (const side of [-1, 1]) {
      const lx = side * halfSpan;
      const plinth = new THREE.Mesh(plinthGeo, mossyStoneMat);
      plinth.position.set(lx, 0.42, 0);
      plinth.castShadow = true;
      plinth.receiveShadow = true;
      arch.add(plinth);

      const colH = side === 1 && brokenRight ? height * 0.92 : height;
      const col = new THREE.Mesh(colGeo, stoneMat);
      col.scale.y = colH / height;
      col.position.set(lx, 0.8 + colH * 0.5, 0);
      col.castShadow = true;
      col.receiveShadow = true;
      arch.add(col);

      // Glowing ancient Sheikah bands
      const band1 = new THREE.Mesh(runeBandGeo, cyanMat);
      band1.position.set(lx, 2.1, 0);
      arch.add(band1);

      const band2 = new THREE.Mesh(runeBandGeo, cyanMat);
      band2.position.set(lx, height * 0.65, 0);
      arch.add(band2);

      // Warm HDR orange Sheikah accent sconces mounted in dark teal stone (ref-004/05)
      for (const faceZ of [-0.88, 0.88]) {
        const sconce = new THREE.Mesh(sconceFrameGeo, darkSlateMat);
        sconce.position.set(lx, 3.35, faceZ);
        arch.add(sconce);

        const lamp = new THREE.Mesh(sconceLampGeo, flameMat);
        lamp.scale.set(0.85, 1.35, 0.85);
        lamp.position.set(lx, 3.38, faceZ + Math.sign(faceZ) * 0.14);
        arch.add(lamp);
      }

      const cap = new THREE.Mesh(capitalGeo, darkSlateMat);
      cap.position.set(lx, 0.8 + colH + 0.28, 0);
      cap.castShadow = true;
      arch.add(cap);

      // Register world-space obstacle for each column foot (leaving the archway passage wide open!)
      const cosR = Math.cos(rotY);
      const sinR = Math.sin(rotY);
      const wx = cx + lx * cosR;
      const wz = cz - lx * sinR;
      this.addObstacle(wx, wz, 1.25);
    }

    // Weathered stone lintel spanning the archway
    const lintelLen = brokenRight ? span * 0.84 : span + 2.5;
    const lintelGeo = this.trackGeo(new THREE.BoxGeometry(lintelLen, 1.18, 1.75));
    const lintel = new THREE.Mesh(lintelGeo, mossyStoneMat);
    lintel.position.set(brokenRight ? -span * 0.08 : 0, height + 1.35, 0);
    lintel.rotation.z = brokenRight ? -0.045 : 0;
    lintel.castShadow = true;
    lintel.receiveShadow = true;
    arch.add(lintel);

    // Decorative ancient slate keystone medallion
    const crestGeo = this.trackGeo(new THREE.OctahedronGeometry(0.65, 0));
    const crest = new THREE.Mesh(crestGeo, darkSlateMat);
    crest.scale.set(1.1, 1.4, 0.55);
    crest.position.set(brokenRight ? -0.5 : 0, height + 2.25, 0);
    crest.castShadow = true;
    arch.add(crest);

    const crestGlowGeo = this.trackGeo(new THREE.OctahedronGeometry(0.32, 0));
    const crestGlow = new THREE.Mesh(crestGlowGeo, cyanMat);
    crestGlow.position.set(brokenRight ? -0.5 : 0, height + 2.25, 0.25);
    arch.add(crestGlow);

    const crestGlowBack = new THREE.Mesh(crestGlowGeo, cyanMat);
    crestGlowBack.position.set(brokenRight ? -0.5 : 0, height + 2.25, -0.25);
    arch.add(crestGlowBack);

    // Stylized hanging moss tufts along the lintel
    const mossGeo = this.trackGeo(new THREE.DodecahedronGeometry(0.65, 0));
    for (let m = 0; m < 4; m++) {
      const moss = new THREE.Mesh(mossGeo, mossDrapMat);
      moss.position.set(-halfSpan * 0.75 + m * (span * 0.44), height + 1.85, (m % 2 === 0 ? 0.55 : -0.55));
      moss.scale.set(1.1, 0.55, 0.8);
      arch.add(moss);
    }

    this.group.add(arch);
  }

  private buildSheikahPillar(
    x: number,
    z: number,
    height: number,
    tiltX: number,
    tiltZ: number,
    stoneMat: THREE.Material,
    darkSlateMat: THREE.Material,
    cyanMat: THREE.Material,
  ): void {
    const y = sampleGroundHeight(x, z);
    const pillar = new THREE.Group();
    pillar.position.set(x, y - 0.15, z);
    pillar.rotation.set(tiltX, hash2D(Math.round(x), Math.round(z)) * Math.PI * 2, tiltZ);

    const baseGeo = this.trackGeo(new THREE.CylinderGeometry(0.85, 1.05, 0.7, 6));
    const base = new THREE.Mesh(baseGeo, stoneMat);
    base.position.y = 0.35;
    base.castShadow = true;
    base.receiveShadow = true;
    pillar.add(base);

    const bodyGeo = this.trackGeo(new THREE.CylinderGeometry(0.56, 0.78, height, 6));
    const body = new THREE.Mesh(bodyGeo, darkSlateMat);
    body.position.y = 0.65 + height * 0.5;
    body.castShadow = true;
    body.receiveShadow = true;
    pillar.add(body);

    const ringGeo = this.trackGeo(new THREE.TorusGeometry(0.68, 0.08, 6, 12));
    ringGeo.rotateX(Math.PI / 2);
    const ring = new THREE.Mesh(ringGeo, cyanMat);
    ring.position.y = height * 0.68;
    pillar.add(ring);

    const slitGeo = this.trackGeo(new THREE.BoxGeometry(0.14, height * 0.58, 1.38));
    const slit = new THREE.Mesh(slitGeo, cyanMat);
    slit.position.y = height * 0.55;
    pillar.add(slit);

    this.group.add(pillar);
    this.addObstacle(x, z, 1.05);
  }

  private buildRuinedArchwaysAndPillars(
    stoneMat: THREE.Material,
    mossyStoneMat: THREE.Material,
    sheikahBaseMat: THREE.Material,
    darkSlateMat: THREE.Material,
    cyanMat: THREE.Material,
    flameMat: THREE.Material,
    mossDrapMat: THREE.Material,
  ): void {
    // 1. ICONIC SHOWCASE VISTA ARCHWAY (north of central shrine plaza, clear of early combat lane)
    this.buildArchway(0, -22.5, 0.04, 9.8, 6.8, stoneMat, mossyStoneMat, darkSlateMat, cyanMat, flameMat, mossDrapMat, true);

    // 2. Cardinal & Quadrant Landmark Ruined Arches across Hyrule Field
    this.buildArchway(44, -26, -0.58, 10.2, 6.2, stoneMat, mossyStoneMat, darkSlateMat, cyanMat, flameMat, mossDrapMat, true);
    this.buildArchway(-46, -24, 0.52, 10.2, 6.4, stoneMat, mossyStoneMat, darkSlateMat, cyanMat, flameMat, mossDrapMat, false);
    this.buildArchway(38, 42, 0.72, 10.0, 5.8, stoneMat, mossyStoneMat, darkSlateMat, cyanMat, flameMat, mossDrapMat, true);
    this.buildArchway(-40, 44, -0.68, 10.0, 6.0, stoneMat, mossyStoneMat, darkSlateMat, cyanMat, flameMat, mossDrapMat, true);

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
      this.buildSheikahPillar(x, z, h, tx, tz, sheikahBaseMat, darkSlateMat, cyanMat);
    }
  }

  private buildSignpostsAndLanterns(
    sheikahBaseMat: THREE.Material,
    darkSlateMat: THREE.Material,
    woodMat: THREE.Material,
    flameMat: THREE.Material,
  ): void {
    // Charming Hyrule Wooden Trail Signposts along the outer winding dirt paths (clear of central fight ring)
    const postGeo = this.trackGeo(new THREE.CylinderGeometry(0.11, 0.14, 2.35, 6));
    const boardGeo = this.trackGeo(new THREE.BoxGeometry(1.45, 0.36, 0.12));
    const arrowTipGeo = this.trackGeo(new THREE.ConeGeometry(0.22, 0.34, 4));
    arrowTipGeo.rotateZ(-Math.PI / 2);

    const signCoords: Array<[number, number, number]> = [
      [7.8, -19.5, 0.35],
      [-22.5, 4.6, -1.2],
      [23.0, -4.4, 1.85],
      [-8.4, 23.5, 2.75],
    ];

    for (const [x, z, rotY] of signCoords) {
      const y = sampleGroundHeight(x, z);
      const sign = new THREE.Group();
      sign.position.set(x, y, z);
      sign.rotation.y = rotY;

      const post = new THREE.Mesh(postGeo, woodMat);
      post.position.y = 1.15;
      post.rotation.z = 0.04;
      post.castShadow = true;
      sign.add(post);

      const board1 = new THREE.Mesh(boardGeo, woodMat);
      board1.position.set(0.28, 1.92, 0.05);
      board1.rotation.z = -0.05;
      board1.castShadow = true;
      sign.add(board1);

      const tip1 = new THREE.Mesh(arrowTipGeo, woodMat);
      tip1.position.set(1.12, 1.88, 0.05);
      sign.add(tip1);

      const board2 = new THREE.Mesh(boardGeo, woodMat);
      board2.position.set(-0.22, 1.44, -0.04);
      board2.rotation.y = 0.42;
      board2.rotation.z = 0.04;
      board2.castShadow = true;
      sign.add(board2);

      this.group.add(sign);
      this.addObstacle(x, z, 0.42);
    }

    // Ancient Dark-Teal Sheikah Stone Lanterns framing outer road approaches (r >= 22, zero central camera occlusion)
    const lBaseGeo = this.trackGeo(new THREE.CylinderGeometry(0.42, 0.55, 0.4, 6));
    const lShaftGeo = this.trackGeo(new THREE.CylinderGeometry(0.2, 0.26, 1.35, 6));
    const lFireboxGeo = this.trackGeo(new THREE.BoxGeometry(0.46, 0.46, 0.46));
    const lRoofGeo = this.trackGeo(new THREE.ConeGeometry(0.68, 0.48, 6));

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
      const lantern = new THREE.Group();
      lantern.position.set(x, y, z);

      const base = new THREE.Mesh(lBaseGeo, sheikahBaseMat);
      base.position.y = 0.2;
      base.castShadow = true;
      lantern.add(base);

      const shaft = new THREE.Mesh(lShaftGeo, darkSlateMat);
      shaft.position.y = 1.05;
      shaft.castShadow = true;
      lantern.add(shaft);

      const firebox = new THREE.Mesh(lFireboxGeo, flameMat);
      firebox.position.y = 1.92;
      lantern.add(firebox);

      const roof = new THREE.Mesh(lRoofGeo, sheikahBaseMat);
      roof.position.y = 2.38;
      roof.castShadow = true;
      lantern.add(roof);

      this.group.add(lantern);
      this.addObstacle(x, z, 0.62);
    }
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

  private buildBouldersAndPerimeter(
    boulderMat: THREE.Material,
    mossyStoneMat: THREE.Material,
    cyanMat: THREE.Material,
  ): void {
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
    const wallGeo = this.trackGeo(new THREE.BoxGeometry(7.2, 2.2, 1.35));
    const boundaryCount = 24;
    const wallMesh = new THREE.InstancedMesh(wallGeo, mossyStoneMat, boundaryCount);
    wallMesh.castShadow = true;
    wallMesh.receiveShadow = true;

    const beaconGeo = this.trackGeo(new THREE.BoxGeometry(0.45, 3.6, 0.45));
    const beaconMesh = new THREE.InstancedMesh(beaconGeo, cyanMat, 12);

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
      wallMesh.setMatrixAt(i, dummy.matrix);

      if (i % 2 === 0 && bIdx < 12) {
        dummy.position.set(Math.cos(a + 0.13) * (r - 0.4), sampleGroundHeight(Math.cos(a + 0.13) * r, Math.sin(a + 0.13) * r) + 1.5, Math.sin(a + 0.13) * (r - 0.4));
        dummy.rotation.set(0, -a, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        beaconMesh.setMatrixAt(bIdx++, dummy.matrix);
      }
    }
    wallMesh.instanceMatrix.needsUpdate = true;
    beaconMesh.instanceMatrix.needsUpdate = true;
    this.group.add(wallMesh);
    this.group.add(beaconMesh);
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
