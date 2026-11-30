import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { HeroPaletteMaterials, HeroSharedUniforms } from './HeroMaterials';
import { HeroFaceControls, HeroRig, PELVIS_BASE_Y } from './HeroRig';

// ============================================================================
// Per-Bone Static Geometry Batching Shaders & Helpers
// Preserves 100% identical BotW 3-band cel shading, Blood Moon rims, outlines,
// hit-flash, and level-up aura while collapsing ~134 hero meshes + 38 shadows
// into ~72 meshes + 15 major silhouette shadow casters!
// ============================================================================

const BAKED_CEL_VERT = /* glsl */ `
  attribute vec3 aBaseColor;
  attribute vec3 aShadowColor;
  attribute vec3 aRimColor;
  attribute vec4 aMatParams; // x=rimPower, y=rimIntensity, z=specIntensity, w=specShininess

  varying vec3 vNormalWorld;
  varying vec3 vWorldPos;
  varying vec3 vBaseColor;
  varying vec3 vShadowColor;
  varying vec3 vRimColor;
  varying vec4 vMatParams;

  void main() {
    vBaseColor = aBaseColor;
    vShadowColor = aShadowColor;
    vRimColor = aRimColor;
    vMatParams = aMatParams;

    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const BAKED_CEL_FRAG = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uAmbientColor;
  uniform float uHitFlash;
  uniform float uGlowAmount;
  uniform float uBloodMoon;

  varying vec3 vNormalWorld;
  varying vec3 vWorldPos;
  varying vec3 vBaseColor;
  varying vec3 vShadowColor;
  varying vec3 vRimColor;
  varying vec4 vMatParams;

  void main() {
    float nLen = length(vNormalWorld);
    vec3 N = nLen > 1e-4 ? vNormalWorld / nLen : vec3(0.0, 1.0, 0.0);
    if (!gl_FrontFacing) {
      N = -N;
    }
    float lLen = length(uSunDir);
    vec3 L = lLen > 1e-4 ? uSunDir / lLen : vec3(0.4, 0.8, 0.4);
    vec3 viewRaw = cameraPosition - vWorldPos;
    float camDist = max(length(viewRaw), 0.001);
    vec3 V = viewRaw / camDist;

    float bm = clamp(uBloodMoon, 0.0, 1.0);
    vec3 baseCol = vBaseColor;
    vec3 shCol = vShadowColor;
    float rimPower = vMatParams.x;
    float rimIntensity = vMatParams.y;
    float specIntensity = vMatParams.z;
    float specShininess = vMatParams.w;

    float ndotl = dot(N, L);

    // 3-band BotW cel ramp with smooth anti-aliased transitions (matches HeroMaterials.ts verbatim)
    float litBand = smoothstep(0.10, 0.22, ndotl);
    float midBand = smoothstep(-0.30, -0.14, ndotl);

    vec3 dayShadowCol = mix(baseCol * 0.58, shCol, 0.60);
    vec3 bmShadowCol = mix(baseCol * vec3(0.36, 0.30, 0.54) + vec3(0.032, 0.016, 0.048), shCol * vec3(0.72, 0.56, 0.88), 0.45);
    vec3 shadowCol = mix(dayShadowCol, bmShadowCol, bm * 0.78);

    vec3 midCol = baseCol * mix(vec3(0.94, 0.96, 1.0), vec3(0.92, 0.94, 1.02), bm);
    vec3 sunTint = mix(uSunColor * 1.06, vec3(0.92, 0.96, 1.04), bm * 0.65);
    vec3 warmLitCol = baseCol * mix(vec3(1.0), sunTint, 0.45);

    vec3 color = mix(shadowCol, midCol, midBand);
    color = mix(color, warmLitCol, litBand);

    // Upward sky bounce fill
    float hemi = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 activeAmbient = mix(uAmbientColor, vec3(0.28, 0.42, 0.68), bm * 0.75);
    color += activeAmbient * baseCol * (0.12 * hemi);

    // Crisp cel specular
    vec3 halfRaw = L + V;
    float hLen = length(halfRaw);
    vec3 H = hLen > 1e-4 ? halfRaw / hLen : V;
    float ndoth = max(dot(N, H), 0.0001);
    if (specIntensity > 0.001) {
      float spec = smoothstep(0.84, 0.92, pow(ndoth, specShininess));
      color += sunTint * spec * specIntensity * 0.72;
    }

    // Crisp BotW sunlit gold rim in daylight & cool-cyan moonlit separation + crimson bounce in Blood Moon
    float gameplayBoost = smoothstep(6.5, 13.5, camDist);
    float ndotv = clamp(dot(N, V), 0.0, 1.0);
    float fresnel = 1.0 - ndotv;
    float rimEdgeLow = mix(0.52, 0.36, gameplayBoost);
    float rimEdgeHigh = mix(0.76, 0.68, gameplayBoost);
    float rimMask = smoothstep(rimEdgeLow, rimEdgeHigh, pow(max(fresnel, 0.0001), max(1.35, rimPower - gameplayBoost * 0.45)));
    float sunRimBias = clamp(dot(N, L) * 0.55 + 0.65, 0.35, 1.0);
    float upperMask = smoothstep(-0.1, 0.75, N.y);
    float topSilhouette = smoothstep(0.15, 0.85, N.y) * gameplayBoost;

    vec3 dayRimCol = mix(vRimColor, vec3(1.0, 0.90, 0.62), 0.32);
    color += dayRimCol * rimMask * (rimIntensity * (1.0 + gameplayBoost * 0.38)) * sunRimBias * (1.0 - bm * 0.82);
    color += mix(dayRimCol, vec3(1.0, 0.96, 0.84), 0.45) * topSilhouette * 0.12 * (1.0 - bm * 0.75);

    if (bm > 0.001) {
      float moonRim = smoothstep(0.28, 0.74, fresnel) * (0.45 + 0.55 * upperMask);
      float crimsonBounce = smoothstep(0.34, 0.82, fresnel) * (1.0 - upperMask);
      color += vec3(0.32, 0.86, 1.00) * moonRim * (0.58 + gameplayBoost * 0.26) * bm;
      color += vec3(0.92, 0.14, 0.20) * crimsonBounce * 0.42 * bm;
      color += vec3(0.45, 0.88, 1.00) * topSilhouette * 0.15 * bm;
    }

    float edgeInk = (1.0 - smoothstep(0.08, 0.24, ndotv)) * gameplayBoost * 0.42;
    color = mix(color, mix(vec3(0.08, 0.06, 0.07), vec3(0.05, 0.02, 0.04), bm), edgeInk);

    if (uHitFlash > 0.001) {
      color = mix(color, vec3(0.88, 0.74, 0.64), clamp(uHitFlash * 0.82, 0.0, 0.86));
    }

    if (uGlowAmount > 0.001) {
      float auraRim = pow(max(fresnel, 0.0001), 2.8);
      color += vec3(1.0, 0.84, 0.34) * (auraRim * 0.42) * uGlowAmount;
    }

    // Sub-bloom shoulder compression (matches HeroMaterials.ts verbatim)
    float maxCh = max(color.r, max(color.g, color.b));
    if (maxCh > 0.76) {
      float excess = maxCh - 0.76;
      float compressed = 0.76 + (excess / (1.0 + excess * 7.0)) * 0.14;
      color *= compressed / maxCh;
    }

    gl_FragColor = vec4(clamp(color, vec3(0.0), vec3(4.0)), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const BAKED_OUTLINE_VERT = /* glsl */ `
  attribute float aOutlineWidth;
  attribute vec3 aOutlineColor;

  varying float vGameplayDist;
  varying vec3 vOutlineColor;

  void main() {
    vOutlineColor = aOutlineColor;
    vec4 mvOrigin = modelViewMatrix * vec4(position, 1.0);
    float dist = max(-mvOrigin.z, 1.0);
    vGameplayDist = smoothstep(6.5, 13.5, dist);
    float distScale = mix(1.0, clamp(dist * 0.165, 1.0, 2.85), vGameplayDist);
    vec3 displaced = position + normalize(normal) * (aOutlineWidth * distScale);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
  }
`;

const BAKED_OUTLINE_FRAG = /* glsl */ `
  varying float vGameplayDist;
  varying vec3 vOutlineColor;

  void main() {
    vec3 inkColor = mix(vOutlineColor, vOutlineColor * 0.48, vGameplayDist);
    gl_FragColor = vec4(inkColor, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function createBakedHeroCelMaterial(
  shared: HeroSharedUniforms,
  doubleSided: boolean
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: shared.uSunDir,
      uSunColor: shared.uSunColor,
      uAmbientColor: shared.uAmbientColor,
      uHitFlash: shared.uHitFlash,
      uGlowAmount: shared.uGlowAmount,
      uBloodMoon: shared.uBloodMoon,
    },
    vertexShader: BAKED_CEL_VERT,
    fragmentShader: BAKED_CEL_FRAG,
    side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });
}

function createBakedOutlineMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: BAKED_OUTLINE_VERT,
    fragmentShader: BAKED_OUTLINE_FRAG,
    side: THREE.BackSide,
    depthWrite: true,
  });
}

const _batchObj = new THREE.Object3D();
const _outlineColTmp = new THREE.Color();

function makeTransformMatrix(
  px = 0,
  py = 0,
  pz = 0,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1
): THREE.Matrix4 {
  _batchObj.position.set(px, py, pz);
  _batchObj.rotation.set(rx, ry, rz);
  _batchObj.scale.set(sx, sy, sz);
  _batchObj.updateMatrix();
  return _batchObj.matrix.clone();
}

function bakeCelPart(
  geo: THREE.BufferGeometry,
  srcMat: THREE.ShaderMaterial,
  matrix?: THREE.Matrix4
): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (!g.attributes.normal) {
    g.computeVertexNormals();
  }
  if (matrix) {
    g.applyMatrix4(matrix);
  }
  for (const attr of Object.keys(g.attributes)) {
    if (attr !== 'position' && attr !== 'normal') {
      g.deleteAttribute(attr);
    }
  }
  const count = g.attributes.position.count;
  const baseCol = srcMat.uniforms.uBaseColor.value as THREE.Color;
  const shCol = srcMat.uniforms.uShadowColor.value as THREE.Color;
  const rimCol = srcMat.uniforms.uRimColor.value as THREE.Color;
  const rimPower = srcMat.uniforms.uRimPower.value as number;
  const rimIntensity = srcMat.uniforms.uRimIntensity.value as number;
  const specIntensity = srcMat.uniforms.uSpecIntensity.value as number;
  const specShininess = srcMat.uniforms.uSpecShininess.value as number;

  const baseArr = new Float32Array(count * 3);
  const shArr = new Float32Array(count * 3);
  const rimArr = new Float32Array(count * 3);
  const paramArr = new Float32Array(count * 4);

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    baseArr[i3] = baseCol.r;
    baseArr[i3 + 1] = baseCol.g;
    baseArr[i3 + 2] = baseCol.b;

    shArr[i3] = shCol.r;
    shArr[i3 + 1] = shCol.g;
    shArr[i3 + 2] = shCol.b;

    rimArr[i3] = rimCol.r;
    rimArr[i3 + 1] = rimCol.g;
    rimArr[i3 + 2] = rimCol.b;

    const i4 = i * 4;
    paramArr[i4] = rimPower;
    paramArr[i4 + 1] = rimIntensity;
    paramArr[i4 + 2] = specIntensity;
    paramArr[i4 + 3] = specShininess;
  }

  g.setAttribute('aBaseColor', new THREE.BufferAttribute(baseArr, 3));
  g.setAttribute('aShadowColor', new THREE.BufferAttribute(shArr, 3));
  g.setAttribute('aRimColor', new THREE.BufferAttribute(rimArr, 3));
  g.setAttribute('aMatParams', new THREE.BufferAttribute(paramArr, 4));
  return g;
}

function bakeOutlinePart(
  geo: THREE.BufferGeometry,
  width = 0.0042,
  colorHex = 0x3b2a24,
  matrix?: THREE.Matrix4
): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (!g.attributes.normal) {
    g.computeVertexNormals();
  }
  if (matrix) {
    g.applyMatrix4(matrix);
  }
  for (const attr of Object.keys(g.attributes)) {
    if (attr !== 'position' && attr !== 'normal') {
      g.deleteAttribute(attr);
    }
  }
  const count = g.attributes.position.count;
  _outlineColTmp.setHex(colorHex);
  const widthArr = new Float32Array(count);
  const colArr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    widthArr[i] = width;
    const i3 = i * 3;
    colArr[i3] = _outlineColTmp.r;
    colArr[i3 + 1] = _outlineColTmp.g;
    colArr[i3 + 2] = _outlineColTmp.b;
  }
  g.setAttribute('aOutlineWidth', new THREE.BufferAttribute(widthArr, 1));
  g.setAttribute('aOutlineColor', new THREE.BufferAttribute(colArr, 3));
  return g;
}

function bakeSameMatPart(
  geo: THREE.BufferGeometry,
  matrix?: THREE.Matrix4
): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (!g.attributes.normal) {
    g.computeVertexNormals();
  }
  if (!g.attributes.uv) {
    const count = g.attributes.position.count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  if (matrix) {
    g.applyMatrix4(matrix);
  }
  for (const attr of Object.keys(g.attributes)) {
    if (attr !== 'position' && attr !== 'normal' && attr !== 'uv') {
      g.deleteAttribute(attr);
    }
  }
  return g;
}

function bakeBasicColorPart(
  geo: THREE.BufferGeometry,
  srcMat: THREE.MeshBasicMaterial,
  matrix?: THREE.Matrix4
): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (matrix) {
    g.applyMatrix4(matrix);
  }
  for (const attr of Object.keys(g.attributes)) {
    if (attr !== 'position') {
      g.deleteAttribute(attr);
    }
  }
  const count = g.attributes.position.count;
  const c = srcMat.color;
  const colArr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    colArr[i3] = c.r;
    colArr[i3 + 1] = c.g;
    colArr[i3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  return g;
}

function mergeAndDispose(parts: THREE.BufferGeometry[], label: string): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  for (let i = 0; i < parts.length; i++) {
    parts[i].dispose();
  }
  if (!merged) {
    throw new Error(`HeroModel: mergeGeometries failed for ${label}`);
  }
  return merged;
}

interface BoneBatch {
  celParts: THREE.BufferGeometry[];
  outlineParts: THREE.BufferGeometry[];
}

function createBoneBatch(): BoneBatch {
  return { celParts: [], outlineParts: [] };
}

function pushBonePart(
  batch: BoneBatch,
  rawGeo: THREE.BufferGeometry,
  srcMat: THREE.ShaderMaterial,
  matrix?: THREE.Matrix4,
  outlineWidth?: number,
  outlineColor = 0x3b2a24,
  disposeRaw = true
): void {
  batch.celParts.push(bakeCelPart(rawGeo, srcMat, matrix));
  if (outlineWidth !== undefined) {
    batch.outlineParts.push(bakeOutlinePart(rawGeo, outlineWidth, outlineColor, matrix));
  }
  if (disposeRaw) {
    rawGeo.dispose();
  }
}

function flushBoneBatch(
  parent: THREE.Group,
  batch: BoneBatch,
  celMat: THREE.ShaderMaterial,
  outlineMat: THREE.ShaderMaterial,
  castShadow: boolean,
  name: string
): THREE.Mesh | null {
  let bodyMesh: THREE.Mesh | null = null;
  if (batch.celParts.length > 0) {
    const geo = mergeAndDispose(batch.celParts, `${name}_cel`);
    batch.celParts.length = 0;
    bodyMesh = new THREE.Mesh(geo, celMat);
    bodyMesh.name = name;
    bodyMesh.castShadow = castShadow;
    parent.add(bodyMesh);
  }
  if (batch.outlineParts.length > 0) {
    const outGeo = mergeAndDispose(batch.outlineParts, `${name}_outline`);
    batch.outlineParts.length = 0;
    const outMesh = new THREE.Mesh(outGeo, outlineMat);
    outMesh.name = `${name}_outline`;
    outMesh.renderOrder = -1;
    outMesh.castShadow = false;
    outMesh.receiveShadow = false;
    parent.add(outMesh);
  }
  return bodyMesh;
}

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
    const ny = v.y / 0.138;
    const nz = v.z / 0.138;

    v.y *= 1.07;

    if (ny < 0.05) {
      const t = Math.min(1, (0.05 - ny) / 1.05);
      const jawTaper = 1.0 - t * t * 0.34;
      v.x *= jawTaper;
      if (nz > -0.1) {
        v.z *= 1.0 - t * 0.12;
        if (ny < -0.55) {
          v.z += (t - 0.55) * 0.018 * Math.max(0, nz);
        }
      } else {
        v.z *= 1.0 - t * 0.25;
      }
    }

    if (ny > -0.45 && ny < 0.1 && nz > 0.2) {
      const cheek = Math.exp(-Math.pow((ny + 0.18) / 0.24, 2)) * Math.max(0, nz - 0.2);
      v.x *= 1.0 + cheek * 0.055;
    }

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
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const dist = Math.abs(x);
    const zOffset = -dist * 0.52 - dist * dist * 1.4;
    const zScale = Math.max(0.25, 1.0 - dist * 6.5);
    pos.setXYZ(i, x, y, z * zScale + zOffset);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Helper to create a curved eye unit (static sclera/lash baked into head-level basic mesh,
 * layered iris merged into 1 draw call per iris, plus animated eyelids and happy crescent arc).
 */
function buildEyeAssembly(
  side: 1 | -1,
  eyeMatrixInHead: THREE.Matrix4,
  headStaticEyeParts: THREE.BufferGeometry[],
  mat: HeroPaletteMaterials,
  basicVColorMat: THREE.MeshBasicMaterial
): {
  group: THREE.Group;
  irisGroup: THREE.Group;
  eyelidUpper: THREE.Mesh;
  eyelidLower: THREE.Mesh;
  happyArc: THREE.Mesh;
} {
  const group = new THREE.Group();
  group.name = side > 0 ? 'EyeLeft' : 'EyeRight';

  // Static sclera & upper lash rim baked into head's single static-eye mesh
  const scleraGeo = new THREE.CircleGeometry(0.028, 18);
  scleraGeo.scale(1.12, 0.78, 1);
  headStaticEyeParts.push(bakeBasicColorPart(scleraGeo, mat.sclera, eyeMatrixInHead));
  scleraGeo.dispose();

  const lashCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.032 * side, -0.002, 0.003),
    new THREE.Vector3(-0.015 * side, 0.019, 0.004),
    new THREE.Vector3(0.012 * side, 0.021, 0.004),
    new THREE.Vector3(0.034 * side, 0.007, 0.003),
  ]);
  const lashGeo = new THREE.TubeGeometry(lashCurve, 12, 0.0038, 6, false);
  headStaticEyeParts.push(bakeBasicColorPart(lashGeo, mat.eyelash, eyeMatrixInHead));
  lashGeo.dispose();

  // Layered iris + pupil + bright twin catchlights merged into 1 vertex-colored mesh (6 -> 1 draw call!)
  const irisGroup = new THREE.Group();
  const irisParts: THREE.BufferGeometry[] = [];

  const irisOuterGeo = new THREE.CircleGeometry(0.0205, 18);
  irisOuterGeo.scale(0.98, 1.02, 1);
  irisParts.push(bakeBasicColorPart(irisOuterGeo, mat.irisOuter, makeTransformMatrix(0, -0.0020, 0.0014)));
  irisOuterGeo.dispose();

  const irisInnerGeo = new THREE.CircleGeometry(0.0160, 16);
  irisInnerGeo.scale(0.96, 1.0, 1);
  irisParts.push(bakeBasicColorPart(irisInnerGeo, mat.irisInner, makeTransformMatrix(0, -0.0032, 0.0022)));
  irisInnerGeo.dispose();

  const hiGeo = new THREE.RingGeometry(0.0072, 0.0132, 12, 1, Math.PI * 1.15, Math.PI * 0.7);
  irisParts.push(bakeBasicColorPart(hiGeo, mat.irisHighlight, makeTransformMatrix(0, -0.0028, 0.0029)));
  hiGeo.dispose();

  const pupilGeo = new THREE.CircleGeometry(0.0086, 14);
  pupilGeo.scale(0.94, 1.02, 1);
  irisParts.push(bakeBasicColorPart(pupilGeo, mat.pupil, makeTransformMatrix(0, -0.0014, 0.0034)));
  pupilGeo.dispose();

  const bigCatchGeo = new THREE.CircleGeometry(0.0044, 10);
  irisParts.push(bakeBasicColorPart(bigCatchGeo, mat.catchlight, makeTransformMatrix(-0.0058, 0.0050, 0.0044)));
  bigCatchGeo.dispose();

  const smallCatchGeo = new THREE.CircleGeometry(0.0020, 8);
  irisParts.push(bakeBasicColorPart(smallCatchGeo, mat.catchlight, makeTransformMatrix(0.0060, -0.0076, 0.0044)));
  smallCatchGeo.dispose();

  const irisMerged = new THREE.Mesh(
    mergeAndDispose(irisParts, side > 0 ? 'IrisLeft' : 'IrisRight'),
    basicVColorMat
  );
  irisGroup.add(irisMerged);
  group.add(irisGroup);

  // Upper & lower animated eyelids (confident anime half-lid coverage over sclera)
  const eyelidUpper = new THREE.Mesh(new THREE.PlaneGeometry(0.068, 0.056), mat.skin);
  eyelidUpper.position.set(0, 0.0225, 0.0052);
  eyelidUpper.scale.y = 0.20;
  group.add(eyelidUpper);

  const eyelidLower = new THREE.Mesh(new THREE.PlaneGeometry(0.068, 0.056), mat.skin);
  eyelidLower.position.set(0, -0.024, 0.0052);
  eyelidLower.scale.y = 0.08;
  group.add(eyelidLower);

  // Happy joyful crescent arc (visible during levelUp / proud flourish)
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
 * Collapses grip/pommel/guard into 1 baked cel mesh, 5 rune parts into 1 glow mesh,
 * and guard+blade outlines into 1 outline mesh (11 -> 4 visible draw calls!).
 */
function buildBroadsword(
  mat: HeroPaletteMaterials,
  bakedCelFront: THREE.ShaderMaterial,
  bakedOutlineMat: THREE.ShaderMaterial
): {
  swordGroup: THREE.Group;
  baseMarker: THREE.Object3D;
  tipMarker: THREE.Object3D;
  runeMeshes: THREE.Mesh[];
  masterAura: THREE.Mesh;
} {
  const swordGroup = new THREE.Group();
  swordGroup.name = 'HeroBroadsword';

  const hiltBatch = createBoneBatch();

  // Leather-wrapped grip
  const gripGeo = new THREE.CylinderGeometry(0.017, 0.015, 0.17, 10);
  pushBonePart(hiltBatch, gripGeo, mat.leatherDark);

  // Faceted golden pommel
  const pommelGeo = new THREE.OctahedronGeometry(0.026, 0);
  pushBonePart(hiltBatch, pommelGeo, mat.goldMetal, makeTransformMatrix(0, -0.102, 0, 0, 0, 0, 1.0, 1.2, 0.85));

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
  pushBonePart(hiltBatch, guardGeo, mat.goldMetal, makeTransformMatrix(0, 0.095, 0), 0.0035);

  // Sculpted diamond-cross-section broadsword blade (heroic length: 0.94 units!)
  // Kept on mat.steelBlade directly so Master Blade evolution uniforms animate seamlessly.
  const bladeLen = 0.94;
  const bladeVerts = new Float32Array([
    -0.044, 0.11, 0,
    0, 0.11, 0.016,
    0.044, 0.11, 0,
    0, 0.11, -0.016,
    -0.034, 0.80, 0,
    0, 0.80, 0.012,
    0.034, 0.80, 0,
    0, 0.80, -0.012,
    0, 0.11 + bladeLen, 0,
  ]);
  const bladeIndices = [
    0, 1, 5, 0, 5, 4,
    1, 2, 6, 1, 6, 5,
    2, 3, 7, 2, 7, 6,
    3, 0, 4, 3, 4, 7,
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
  swordGroup.add(blade);

  // Merge blade outline into the single sword outline mesh
  hiltBatch.outlineParts.push(bakeOutlinePart(bladeGeo, 0.004));
  flushBoneBatch(swordGroup, hiltBatch, bakedCelFront, bakedOutlineMat, false, 'SwordHilt');

  // Merge all 5 glowing Sheikah runes (guardGem + runeMain + 3 chevron pips) into 1 draw call!
  const runeParts: THREE.BufferGeometry[] = [];
  const guardGemGeo = new THREE.OctahedronGeometry(0.017, 0);
  runeParts.push(bakeSameMatPart(guardGemGeo, makeTransformMatrix(0, 0.102, 0, 0, 0, 0, 0.85, 1.15, 1.35)));
  guardGemGeo.dispose();

  const runeGeo = new THREE.BoxGeometry(0.011, 0.56, 0.024);
  runeParts.push(bakeSameMatPart(runeGeo, makeTransformMatrix(0, 0.44, 0)));
  runeGeo.dispose();

  const pipGeo = new THREE.OctahedronGeometry(0.011, 0);
  for (let i = 0; i < 3; i++) {
    runeParts.push(bakeSameMatPart(pipGeo, makeTransformMatrix(0, 0.24 + i * 0.17, 0, 0, 0, 0, 1.3, 0.7, 1.35)));
  }
  pipGeo.dispose();

  const mergedRunes = new THREE.Mesh(mergeAndDispose(runeParts, 'SwordRunes'), mat.sheikahGlow);
  mergedRunes.name = 'SwordRunes';
  swordGroup.add(mergedRunes);
  const runeMeshes: THREE.Mesh[] = [mergedRunes];

  // Evolved Skyward Master Blade golden-cyan energy edge aura (hidden until evolved!)
  const auraMat = new THREE.MeshBasicMaterial({
    color: 0x5ef7ff,
    transparent: true,
    opacity: 0.42,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const masterAura = new THREE.Mesh(bladeGeo.clone(), auraMat);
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
 * Bakes the ornate Hylian-inspired Crest Shield directly into the Chest static batch
 * (at its exact back-mounted transform) so the entire torso + scabbard + shield = 1 draw call!
 */
function bakeHylianShieldIntoBatch(
  chestBatch: BoneBatch,
  shieldWorldInChest: THREE.Matrix4,
  mat: HeroPaletteMaterials
): void {
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.27);
  shape.quadraticCurveTo(0.19, -0.17, 0.20, 0.11);
  shape.lineTo(0.17, 0.23);
  shape.quadraticCurveTo(0, 0.28, -0.17, 0.23);
  shape.lineTo(-0.20, 0.11);
  shape.quadraticCurveTo(-0.19, -0.17, 0, -0.27);

  const partMat = new THREE.Matrix4();

  const rimGeo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.028,
    bevelEnabled: true,
    bevelThickness: 0.009,
    bevelSize: 0.008,
    bevelSegments: 2,
  });
  rimGeo.translate(0, 0, -0.014);
  pushBonePart(chestBatch, rimGeo, mat.goldMetal, shieldWorldInChest, 0.0045);

  const faceGeo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.016,
    bevelEnabled: false,
  });
  faceGeo.scale(0.86, 0.87, 1);
  faceGeo.translate(0, 0, -0.025);
  pushBonePart(chestBatch, faceGeo, mat.shieldBlue, shieldWorldInChest);

  // Crimson winged crest emblem on the shield back face (-Z is outward facing from Kael's back!)
  const crestWingGeo = new THREE.BoxGeometry(0.19, 0.042, 0.012);
  partMat.multiplyMatrices(shieldWorldInChest, makeTransformMatrix(0, 0.02, -0.026));
  pushBonePart(chestBatch, crestWingGeo, mat.shieldCrest, partMat);

  const crestDiamondGeo = new THREE.OctahedronGeometry(0.052, 0);
  partMat.multiplyMatrices(shieldWorldInChest, makeTransformMatrix(0, 0.08, -0.027, 0, 0, 0, 0.95, 1.3, 0.25));
  pushBonePart(chestBatch, crestDiamondGeo, mat.goldMetal, partMat);

  const crestTriGeo = new THREE.ConeGeometry(0.042, 0.075, 3);
  partMat.multiplyMatrices(shieldWorldInChest, makeTransformMatrix(0, -0.07, -0.027, Math.PI, 0, 0, 1, 1, 0.25));
  pushBonePart(chestBatch, crestTriGeo, mat.shieldCrest, partMat);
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

  const riser = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.18, 8), mat.sheikahBody);
  riser.position.set(0, 0, 0.165);
  bowGroup.add(riser);

  // Glowing bowstring halves (pivot dynamically with draw pull!)
  const bowStringTop = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.42, 6), mat.ancientBowCore);
  bowStringTop.position.set(0, 0.21, 0.01);
  bowGroup.add(bowStringTop);

  const bowStringBot = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.42, 6), mat.ancientBowCore);
  bowStringBot.position.set(0, -0.21, 0.01);
  bowGroup.add(bowStringBot);

  // Glowing Ancient Energy Arrow (merge tip + fletch into 1 glow mesh)
  const arrowGroup = new THREE.Group();
  arrowGroup.name = 'HeroAncientArrow';
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.62, 6), mat.ancientBowCore);
  shaft.rotation.x = Math.PI * 0.5;
  shaft.position.z = 0.08;
  arrowGroup.add(shaft);

  const arrowGlowParts: THREE.BufferGeometry[] = [];
  const tipGeo = new THREE.ConeGeometry(0.032, 0.12, 4);
  arrowGlowParts.push(bakeSameMatPart(tipGeo, makeTransformMatrix(0, 0, 0.42, Math.PI * 0.5, 0, 0)));
  tipGeo.dispose();

  const fletchGeo = new THREE.ConeGeometry(0.028, 0.09, 4);
  arrowGlowParts.push(bakeSameMatPart(fletchGeo, makeTransformMatrix(0, 0, -0.21, -Math.PI * 0.5, 0, 0)));
  fletchGeo.dispose();

  const arrowGlow = new THREE.Mesh(mergeAndDispose(arrowGlowParts, 'ArrowGlow'), mat.ancientBowGlow);
  arrowGroup.add(arrowGlow);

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

  // Shared per-bone baked cel, outline & vertex-colored basic materials
  const bakedCelFront = createBakedHeroCelMaterial(mat.shared, false);
  const bakedCelDouble = createBakedHeroCelMaterial(mat.shared, true);
  const bakedOutlineMat = createBakedOutlineMaterial();
  const basicVColorMat = new THREE.MeshBasicMaterial({ vertexColors: true });

  // =========================================================================
  // PELVIS, WAIST BELT, SHEIKAH SLATE & DYNAMIC TUNIC FLAPS
  // =========================================================================
  const pelvis = new THREE.Group();
  pelvis.name = 'Pelvis';
  pelvis.position.set(0, PELVIS_BASE_Y, 0);
  bodyPivot.add(pelvis);

  const pelvisBatch = createBoneBatch();

  // Sculpted pelvis core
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
  pushBonePart(pelvisBatch, pelvisLathe, mat.tunic, undefined, 0.005);

  // Thick leather waist belt
  const beltGeo = new THREE.TorusGeometry(0.152, 0.028, 10, 22);
  beltGeo.rotateX(Math.PI * 0.5);
  beltGeo.scale(1.14, 1.15, 0.86);
  pushBonePart(pelvisBatch, beltGeo, mat.leatherDark, makeTransformMatrix(0, 0.035, 0), 0.004);

  // Golden belt buckle + center at front (+Z)
  pushBonePart(
    pelvisBatch,
    new THREE.BoxGeometry(0.078, 0.064, 0.032),
    mat.goldMetal,
    makeTransformMatrix(0, 0.036, 0.145),
    0.003
  );
  pushBonePart(
    pelvisBatch,
    new THREE.BoxGeometry(0.044, 0.034, 0.036),
    mat.leatherDark,
    makeTransformMatrix(0, 0.036, 0.147)
  );

  // Adventurer leather pouch on left hip (+X)
  pushBonePart(
    pelvisBatch,
    new THREE.BoxGeometry(0.068, 0.088, 0.092),
    mat.leatherWarm,
    makeTransformMatrix(0.175, -0.005, 0.02, 0, 0, -0.14),
    0.0035
  );

  // Glowing Sheikah Slate mounted on right hip (-X, slightly rear-side)
  const slateMatInPelvis = makeTransformMatrix(-0.182, -0.012, -0.015, 0.08, -0.32, 0.16);
  pushBonePart(
    pelvisBatch,
    new THREE.BoxGeometry(0.032, 0.125, 0.082),
    mat.sheikahBody,
    slateMatInPelvis,
    0.0035
  );

  const slateRimWorld = new THREE.Matrix4().multiplyMatrices(
    slateMatInPelvis,
    makeTransformMatrix(-0.017, 0.005, 0, 0, Math.PI * 0.5, 0)
  );
  pushBonePart(pelvisBatch, new THREE.TorusGeometry(0.028, 0.005, 6, 14), mat.goldMetal, slateRimWorld);

  flushBoneBatch(pelvis, pelvisBatch, bakedCelDouble, bakedOutlineMat, true, 'PelvisMerged');

  // Keep glowing Sheikah Slate lens on mat.sheikahGlow (pulsed HDR bloom!)
  const slateGlowGroup = new THREE.Group();
  slateGlowGroup.position.set(-0.182, -0.012, -0.015);
  slateGlowGroup.rotation.set(0.08, -0.32, 0.16);
  const sheikahSlateGlow = new THREE.Mesh(new THREE.CircleGeometry(0.023, 14), mat.sheikahGlow);
  sheikahSlateGlow.rotation.y = -Math.PI * 0.5;
  sheikahSlateGlow.position.set(-0.0185, 0.005, 0);
  slateGlowGroup.add(sheikahSlateGlow);
  pelvis.add(slateGlowGroup);

  // 4 Articulated Flared Tunic Skirt Flaps (each merges tunic flap + gold hem trim into 1 draw call!)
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
    const p = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      const z = p.getZ(i);
      const t = Math.min(1, Math.max(0, -y / length));
      p.setZ(i, z + t * t * curveOut);
    }
    geo.computeVertexNormals();

    const flapBatch = createBoneBatch();
    pushBonePart(flapBatch, geo, mat.tunic, undefined, 0.0035);
    pushBonePart(
      flapBatch,
      new THREE.BoxGeometry(widthBot * 0.94, 0.024, 0.022),
      mat.tunicTrim,
      makeTransformMatrix(0, -length + 0.004, curveOut * 0.95)
    );
    // Crisp Champion filigree chevrons along hem of front/back tunic flaps
    if (name === 'TunicFlapFront' || name === 'TunicFlapBack') {
      pushBonePart(
        flapBatch,
        new THREE.BoxGeometry(widthBot * 0.86, 0.011, 0.024),
        mat.undershirt,
        makeTransformMatrix(0, -length + 0.032, curveOut * 0.86)
      );
      for (const s of [-1, 1] as const) {
        pushBonePart(
          flapBatch,
          new THREE.BoxGeometry(0.056, 0.012, 0.024),
          mat.undershirt,
          makeTransformMatrix(s * 0.048, -length + 0.056, curveOut * 0.76, 0, 0, s * 0.42)
        );
      }
    }
    // Tunic flaps sit right around pelvis & thighs which already cast shadows (saves 4 shadow draw calls!)
    flushBoneBatch(pivot, flapBatch, bakedCelDouble, bakedOutlineMat, false, name);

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
  // SPINE, CONTOURED CHAMPION'S TUNIC CHEST, BALDRIC, SCABBARD & SHIELD
  // =========================================================================
  const spineLower = new THREE.Group();
  spineLower.name = 'SpineLower';
  spineLower.position.set(0, 0.06, 0);
  pelvis.add(spineLower);

  const waistBatch = createBoneBatch();
  const waistGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.134, -0.02),
      new THREE.Vector2(0.128, 0.06),
      new THREE.Vector2(0.146, 0.155),
    ],
    18
  );
  waistGeo.scale(1.12, 1.0, 0.84);
  pushBonePart(waistBatch, waistGeo, mat.tunic, undefined, 0.0045);
  flushBoneBatch(spineLower, waistBatch, bakedCelDouble, bakedOutlineMat, true, 'SpineLowerMerged');

  const spineUpper = new THREE.Group();
  spineUpper.name = 'SpineUpper';
  spineUpper.position.set(0, 0.14, 0);
  spineLower.add(spineUpper);

  const chest = new THREE.Group();
  chest.name = 'Chest';
  chest.position.set(0, 0.14, 0);
  spineUpper.add(chest);

  const chestBatch = createBoneBatch();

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
  pushBonePart(chestBatch, chestGeo, mat.tunic, undefined, 0.005);

  // Golden V-collar embroidery + ivory undershirt peek at chest front
  pushBonePart(
    chestBatch,
    new THREE.ConeGeometry(0.065, 0.12, 4),
    mat.undershirt,
    makeTransformMatrix(0, 0.065, 0.135, Math.PI, Math.PI * 0.25, 0, 1.1, 1.0, 0.4)
  );

  for (const side of [-1, 1] as const) {
    pushBonePart(
      chestBatch,
      new THREE.BoxGeometry(0.022, 0.135, 0.022),
      mat.tunicTrim,
      makeTransformMatrix(side * 0.046, 0.062, 0.145, -0.18, 0, side * 0.44)
    );
  }

  // Champion's Master-Sword & Filigree Crest across center chest (BotW tunic detail!)
  pushBonePart(
    chestBatch,
    new THREE.BoxGeometry(0.016, 0.138, 0.016),
    mat.undershirt,
    makeTransformMatrix(0, -0.048, 0.149, 0.08, 0, 0)
  );
  pushBonePart(
    chestBatch,
    new THREE.BoxGeometry(0.086, 0.016, 0.016),
    mat.tunicTrim,
    makeTransformMatrix(0, -0.016, 0.151, 0.05, 0, 0)
  );
  for (const side of [-1, 1] as const) {
    pushBonePart(
      chestBatch,
      new THREE.BoxGeometry(0.068, 0.014, 0.015),
      mat.undershirt,
      makeTransformMatrix(side * 0.052, 0.002, 0.146, 0.06, -side * 0.18, side * 0.48)
    );
    pushBonePart(
      chestBatch,
      new THREE.BoxGeometry(0.052, 0.012, 0.015),
      mat.tunicTrim,
      makeTransformMatrix(side * 0.044, -0.028, 0.148, 0.08, -side * 0.16, -side * 0.42)
    );
  }
  pushBonePart(
    chestBatch,
    new THREE.OctahedronGeometry(0.036, 0),
    mat.tunicTrim,
    makeTransformMatrix(0, -0.018, 0.154, 0, 0, 0, 1.12, 0.90, 0.28)
  );

  // Diagonal leather sword baldric strap across chest
  const strapCurve = new THREE.CatmullRomCurve3(
    [
      new THREE.Vector3(0.145, 0.095, 0.06),
      new THREE.Vector3(0.04, 0.015, 0.152),
      new THREE.Vector3(-0.135, -0.145, 0.122),
      new THREE.Vector3(-0.155, -0.155, -0.08),
      new THREE.Vector3(0.0, -0.02, -0.152),
      new THREE.Vector3(0.145, 0.095, -0.06),
    ],
    true
  );
  pushBonePart(chestBatch, new THREE.TubeGeometry(strapCurve, 28, 0.019, 6, true), mat.leatherWarm, undefined, 0.003);

  // Brass baldric buckle
  pushBonePart(
    chestBatch,
    new THREE.BoxGeometry(0.045, 0.036, 0.026),
    mat.goldMetal,
    makeTransformMatrix(0.075, 0.042, 0.145, 0, 0, -0.68)
  );

  // Snug Crimson Scarf Collar Wrap + golden accent band
  const scarfCollarGeo = new THREE.TorusGeometry(0.118, 0.044, 10, 22);
  scarfCollarGeo.rotateX(Math.PI * 0.5);
  scarfCollarGeo.scale(1.16, 0.92, 1.06);
  pushBonePart(
    chestBatch,
    scarfCollarGeo,
    mat.scarfMain,
    makeTransformMatrix(0, 0.112, 0.008, 0.12, 0, 0),
    0.0045
  );

  const scarfCollarAccentGeo = new THREE.TorusGeometry(0.122, 0.015, 8, 18);
  scarfCollarAccentGeo.rotateX(Math.PI * 0.5);
  scarfCollarAccentGeo.scale(1.16, 0.92, 1.06);
  pushBonePart(
    chestBatch,
    scarfCollarAccentGeo,
    mat.scarfAccent,
    makeTransformMatrix(0, 0.094, 0.012, 0.14, 0, 0)
  );

  // Scarf anchor routed cleanly over Kael's right-back shoulder
  const scarfAnchor = new THREE.Object3D();
  scarfAnchor.position.set(-0.112, 0.112, -0.112);
  chest.add(scarfAnchor);

  // Back Scabbard + Hylian Shield + Docked Sword Slot (anchors kept intact; static meshes baked into Chest!)
  const backScabbard = new THREE.Group();
  backScabbard.name = 'BackScabbard';
  backScabbard.position.set(0, 0.015, -0.158);
  chest.add(backScabbard);

  const scabbardMeshGroup = new THREE.Group();
  scabbardMeshGroup.position.set(0.03, 0.02, -0.025);
  scabbardMeshGroup.rotation.z = -0.52;

  const backScabbardMat = makeTransformMatrix(0, 0.015, -0.158);
  const scabbardInChest = new THREE.Matrix4().multiplyMatrices(
    backScabbardMat,
    makeTransformMatrix(0.03, 0.02, -0.025, 0, 0, -0.52)
  );
  const partMat = new THREE.Matrix4();

  partMat.multiplyMatrices(scabbardInChest, makeTransformMatrix(0, -0.15, 0, 0, 0, 0, 1.25, 1, 0.52));
  pushBonePart(chestBatch, new THREE.CylinderGeometry(0.036, 0.022, 0.78, 8), mat.leatherDark, partMat, 0.0032);

  partMat.multiplyMatrices(scabbardInChest, makeTransformMatrix(0, 0.24, 0, 0, 0, 0, 1.28, 1, 0.58));
  pushBonePart(chestBatch, new THREE.CylinderGeometry(0.042, 0.04, 0.06, 8), mat.goldMetal, partMat);

  partMat.multiplyMatrices(scabbardInChest, makeTransformMatrix(0, -0.56, 0, Math.PI, 0, 0, 1.2, 1, 0.55));
  pushBonePart(chestBatch, new THREE.ConeGeometry(0.028, 0.09, 6), mat.goldMetal, partMat);

  // Docked sword slot coaxially inside scabbard mouth
  const backSwordSlot = new THREE.Group();
  backSwordSlot.position.set(0, 0.35, 0);
  backSwordSlot.rotation.set(0, 0, Math.PI);
  scabbardMeshGroup.add(backSwordSlot);
  backScabbard.add(scabbardMeshGroup);

  // Hylian-inspired Crest Shield baked directly into Chest batch (casts shadow with chest!)
  const shieldInChest = new THREE.Matrix4().multiplyMatrices(
    backScabbardMat,
    makeTransformMatrix(0.042, -0.025, -0.068, 0.06, 0.06, 0.14, 0.84, 0.84, 0.84)
  );
  bakeHylianShieldIntoBatch(chestBatch, shieldInChest, mat);

  const shieldColliderAnchor = new THREE.Object3D();
  shieldColliderAnchor.position.set(0.042, -0.025, -0.095);
  backScabbard.add(shieldColliderAnchor);

  // Flush entire chest + baldric + scarf collar + scabbard + Hylian shield into 1 cel + 1 outline!
  flushBoneBatch(chest, chestBatch, bakedCelDouble, bakedOutlineMat, true, 'ChestMerged');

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

  const headBatch = createBoneBatch();

  const headGeo = createSculptedHeadGeometry();
  pushBonePart(headBatch, headGeo, mat.skin, makeTransformMatrix(0, 0.138, 0.006), 0.0055);

  // Subtle cute sculpted nose
  const noseGeo = new THREE.ConeGeometry(0.015, 0.032, 6);
  noseGeo.rotateX(Math.PI * 0.44);
  pushBonePart(headBatch, noseGeo, mat.skin, makeTransformMatrix(0, 0.108, 0.141, 0, 0, 0, 0.85, 0.9, 0.72));

  // Rosy cheek blushes merged into 1 draw call
  const blushParts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1] as const) {
    const blushGeo = new THREE.CircleGeometry(0.024, 12);
    blushGeo.scale(1.25, 0.65, 1);
    blushParts.push(
      bakeSameMatPart(blushGeo, makeTransformMatrix(side * 0.076, 0.098, 0.116, 0.14, side * 0.48, 0))
    );
    blushGeo.dispose();
  }
  const blushMesh = new THREE.Mesh(mergeAndDispose(blushParts, 'CheekBlush'), mat.cheekBlush);
  head.add(blushMesh);

  // Expressive Eyes (static sclera & lashes merged into 1 head mesh; each iris = 1 merged mesh)
  const headStaticEyeParts: THREE.BufferGeometry[] = [];

  const eyeLeftMat = makeTransformMatrix(0.052, 0.136, 0.132, -0.04, 0.26, 0);
  const eyeLeft = buildEyeAssembly(1, eyeLeftMat, headStaticEyeParts, mat, basicVColorMat);
  eyeLeft.group.position.set(0.052, 0.136, 0.132);
  eyeLeft.group.rotation.y = 0.26;
  eyeLeft.group.rotation.x = -0.04;
  head.add(eyeLeft.group);

  const eyeRightMat = makeTransformMatrix(-0.052, 0.136, 0.132, -0.04, -0.26, 0);
  const eyeRight = buildEyeAssembly(-1, eyeRightMat, headStaticEyeParts, mat, basicVColorMat);
  eyeRight.group.position.set(-0.052, 0.136, 0.132);
  eyeRight.group.rotation.y = -0.26;
  eyeRight.group.rotation.x = -0.04;
  head.add(eyeRight.group);

  const staticEyesMesh = new THREE.Mesh(mergeAndDispose(headStaticEyeParts, 'HeadStaticEyes'), basicVColorMat);
  head.add(staticEyesMesh);

  // Articulated Eyebrows
  const buildBrow = (side: 1 | -1): THREE.Group => {
    const browGroup = new THREE.Group();
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.024 * side, -0.002, 0),
      new THREE.Vector3(0, 0.005, 0.003),
      new THREE.Vector3(0.026 * side, -0.004, -0.003),
    ]);
    const browMesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 8, 0.0052, 6, false), mat.brow);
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

  const mouthNeutral = makeMouthCurve(
    [
      [-0.022, 0.003, -0.004],
      [0, -0.002, 0.002],
      [0.022, 0.004, -0.004],
    ],
    0.0032
  );
  mouthAnchor.add(mouthNeutral);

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

  // Battle-cry mouth merged into 1 vertex-colored mesh inside mouthShout Group
  const mouthShout = new THREE.Group();
  const shoutShape = new THREE.Shape();
  shoutShape.moveTo(-0.026, 0.006);
  shoutShape.quadraticCurveTo(0, 0.011, 0.026, 0.006);
  shoutShape.quadraticCurveTo(0.022, -0.015, 0, -0.015);
  shoutShape.quadraticCurveTo(-0.022, -0.015, -0.026, 0.006);
  const shoutInnerGeo = new THREE.ShapeGeometry(shoutShape);
  const shoutTeethGeo = new THREE.BoxGeometry(0.036, 0.0055, 0.002);
  const shoutMerged = new THREE.Mesh(
    mergeAndDispose(
      [
        bakeBasicColorPart(shoutInnerGeo, mat.mouthInner, makeTransformMatrix(0, 0, 0.002)),
        bakeBasicColorPart(shoutTeethGeo, mat.sclera, makeTransformMatrix(0, 0.0045, 0.003)),
      ],
      'MouthShout'
    ),
    basicVColorMat
  );
  shoutInnerGeo.dispose();
  shoutTeethGeo.dispose();
  mouthShout.add(shoutMerged);
  mouthShout.visible = false;
  mouthAnchor.add(mouthShout);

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

  // Joy grin merged into 1 vertex-colored mesh inside mouthJoy Group
  const mouthJoy = new THREE.Group();
  const joyGeo = new THREE.CircleGeometry(0.023, 14, Math.PI, Math.PI);
  joyGeo.scale(1.15, 0.88, 1);
  const joyTeethGeo = new THREE.BoxGeometry(0.036, 0.006, 0.003);
  const joyMerged = new THREE.Mesh(
    mergeAndDispose(
      [
        bakeBasicColorPart(joyGeo, mat.mouthInner, makeTransformMatrix(0, 0.008, 0.002)),
        bakeBasicColorPart(joyTeethGeo, mat.sclera, makeTransformMatrix(0, 0.005, 0.003)),
      ],
      'MouthJoy'
    ),
    basicVColorMat
  );
  joyGeo.dispose();
  joyTeethGeo.dispose();
  mouthJoy.add(joyMerged);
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

  // Pointed Hylian Ears (independently perked/twitched by HeroAnimator)
  const earLeft = new THREE.Group();
  earLeft.name = 'EarLeft';
  earLeft.position.set(0.128, 0.128, -0.006);
  const earLeftBatch = createBoneBatch();
  pushBonePart(earLeftBatch, createHylianEarGeometry(1), mat.skin, undefined, 0.0035);
  flushBoneBatch(earLeft, earLeftBatch, bakedCelFront, bakedOutlineMat, false, 'EarLeftMesh');
  head.add(earLeft);

  const earRight = new THREE.Group();
  earRight.name = 'EarRight';
  earRight.position.set(-0.128, 0.128, -0.006);
  const earRightBatch = createBoneBatch();
  pushBonePart(earRightBatch, createHylianEarGeometry(-1), mat.skin, undefined, 0.0035);
  flushBoneBatch(earRight, earRightBatch, bakedCelFront, bakedOutlineMat, false, 'EarRightMesh');
  head.add(earRight);

  // Sculpted Windswept BotW Hair — ALL 12 static head hair parts merged into 1 single mat.hair mesh!
  // (Preserves mat.hair halo sheen; drops 12 draw calls + 12 shadows -> 1 draw call + 1 shadow!)
  const headHairParts: THREE.BufferGeometry[] = [];

  const hairCapGeo = new THREE.SphereGeometry(0.146, 24, 18, 0, Math.PI * 2, 0, Math.PI * 0.49);
  const hairCapMat = makeTransformMatrix(0, 0.172, -0.018, -0.36, 0, 0, 1.03, 1.02, 1.02);
  headHairParts.push(bakeSameMatPart(hairCapGeo, hairCapMat));
  headBatch.outlineParts.push(bakeOutlinePart(hairCapGeo, 0.0024, 0x6b4722, hairCapMat));
  hairCapGeo.dispose();

  const backHairCapGeo = new THREE.SphereGeometry(0.142, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.52);
  const backHairCapMat = makeTransformMatrix(0, 0.140, -0.034, -Math.PI * 0.56, 0, 0, 1.02, 1.04, 0.95);
  headHairParts.push(bakeSameMatPart(backHairCapGeo, backHairCapMat));
  headBatch.outlineParts.push(bakeOutlinePart(backHairCapGeo, 0.0024, 0x6b4722, backHairCapMat));
  backHairCapGeo.dispose();

  const pushHairLock = (
    list: THREE.BufferGeometry[],
    pts: [number, number, number][],
    w: number,
    h: number,
    outlineList?: THREE.BufferGeometry[]
  ) => {
    const lockGeo = createHairLockGeometry(pts, w, h);
    list.push(bakeSameMatPart(lockGeo));
    if (outlineList) {
      outlineList.push(bakeOutlinePart(lockGeo, 0.0022, 0x6b4722));
    }
    lockGeo.dispose();
  };

  // Crown cowlick & parted wispy BotW forehead bangs
  pushHairLock(
    headHairParts,
    [
      [-0.01, 0.292, 0.005],
      [0.032, 0.340, 0.015],
      [0.095, 0.348, -0.025],
    ],
    0.026,
    0.018
  );
  pushHairLock(
    headHairParts,
    [
      [-0.012, 0.292, 0.035],
      [0.0, 0.258, 0.128],
      [0.014, 0.196, 0.144],
    ],
    0.028,
    0.017
  );
  pushHairLock(
    headHairParts,
    [
      [-0.022, 0.292, 0.038],
      [-0.068, 0.258, 0.125],
      [-0.112, 0.198, 0.118],
    ],
    0.036,
    0.020
  );
  pushHairLock(
    headHairParts,
    [
      [0.020, 0.292, 0.038],
      [0.072, 0.258, 0.125],
      [0.114, 0.198, 0.116],
    ],
    0.036,
    0.020
  );
  for (const side of [-1, 1] as const) {
    pushHairLock(
      headHairParts,
      [
        [side * 0.03, 0.30, 0.005],
        [side * 0.105, 0.275, 0.048],
        [side * 0.145, 0.215, 0.042],
      ],
      0.036,
      0.022
    );
    pushHairLock(
      headHairParts,
      [
        [side * 0.095, 0.23, -0.055],
        [side * 0.148, 0.185, -0.105],
        [side * 0.135, 0.105, -0.145],
      ],
      0.036,
      0.022
    );
    pushHairLock(
      headHairParts,
      [
        [side * 0.055, 0.255, -0.085],
        [side * 0.092, 0.21, -0.158],
        [side * 0.072, 0.135, -0.188],
      ],
      0.038,
      0.022
    );
  }

  const headHairMesh = new THREE.Mesh(mergeAndDispose(headHairParts, 'HeadHairMerged'), mat.hair);
  headHairMesh.name = 'HeadHairMerged';
  headHairMesh.castShadow = true;
  head.add(headHairMesh);

  // Flush head skin + merged head/haircap outline
  flushBoneBatch(head, headBatch, bakedCelFront, bakedOutlineMat, true, 'HeadMerged');

  // Side swept temple locks (spring-animated; each merges 2 locks into 1 mat.hair mesh!)
  const bangLeft = new THREE.Group();
  bangLeft.position.set(0.116, 0.228, 0.066);
  const bangLeftParts: THREE.BufferGeometry[] = [];
  pushHairLock(
    bangLeftParts,
    [
      [0, 0, 0],
      [0.030, -0.064, 0.020],
      [0.016, -0.145, 0.008],
    ],
    0.032,
    0.018
  );
  pushHairLock(
    bangLeftParts,
    [
      [0.008, -0.012, -0.028],
      [0.046, -0.075, -0.020],
      [0.034, -0.138, -0.050],
    ],
    0.028,
    0.016
  );
  bangLeft.add(new THREE.Mesh(mergeAndDispose(bangLeftParts, 'BangLeft'), mat.hair));
  head.add(bangLeft);

  const bangRight = new THREE.Group();
  bangRight.position.set(-0.116, 0.228, 0.066);
  const bangRightParts: THREE.BufferGeometry[] = [];
  pushHairLock(
    bangRightParts,
    [
      [0, 0, 0],
      [-0.030, -0.064, 0.020],
      [-0.016, -0.145, 0.008],
    ],
    0.032,
    0.018
  );
  pushHairLock(
    bangRightParts,
    [
      [-0.008, -0.012, -0.028],
      [-0.046, -0.075, -0.020],
      [-0.034, -0.138, -0.050],
    ],
    0.028,
    0.016
  );
  bangRight.add(new THREE.Mesh(mergeAndDispose(bangRightParts, 'BangRight'), mat.hair));
  head.add(bangRight);

  // Tied BotW Champion Low Ponytail (spring-animated; 3 locks merged into 1 mat.hair mesh!)
  const hairTuft = new THREE.Group();
  hairTuft.name = 'HairPonytail';
  hairTuft.position.set(0, 0.102, -0.135);
  const tie = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.01, 6, 12), mat.hairTie);
  tie.rotation.x = Math.PI * 0.35;
  hairTuft.add(tie);

  const tuftParts: THREE.BufferGeometry[] = [];
  const tuftOutlines: THREE.BufferGeometry[] = [];
  pushHairLock(
    tuftParts,
    [
      [0, 0, 0],
      [0, -0.055, -0.075],
      [0.012, -0.165, -0.115],
    ],
    0.042,
    0.03,
    tuftOutlines
  );
  pushHairLock(
    tuftParts,
    [
      [0.014, -0.005, -0.005],
      [0.042, -0.058, -0.068],
      [0.058, -0.135, -0.095],
    ],
    0.028,
    0.02
  );
  pushHairLock(
    tuftParts,
    [
      [-0.014, -0.005, -0.005],
      [-0.042, -0.058, -0.068],
      [-0.052, -0.135, -0.098],
    ],
    0.028,
    0.02
  );
  hairTuft.add(new THREE.Mesh(mergeAndDispose(tuftParts, 'HairPonytail'), mat.hair));
  const tuftOutline = new THREE.Mesh(mergeAndDispose(tuftOutlines, 'HairPonytail_outline'), bakedOutlineMat);
  tuftOutline.renderOrder = -1;
  hairTuft.add(tuftOutline);
  head.add(hairTuft);

  // =========================================================================
  // ARMS, ASYMMETRIC PAULDRON, GAUNTLETS, HANDS & WEAPONS
  // =========================================================================
  const buildArm = (side: 1 | -1) => {
    const isLeft = side > 0;
    const prefix = isLeft ? 'Left' : 'Right';

    const shoulder = new THREE.Group();
    shoulder.name = `${prefix}Shoulder`;
    shoulder.position.set(side * 0.165, 0.072, 0);
    chest.add(shoulder);

    const shoulderBatch = createBoneBatch();
    pushBonePart(
      shoulderBatch,
      new THREE.SphereGeometry(0.078, 14, 12),
      mat.tunic,
      makeTransformMatrix(side * 0.045, -0.01, 0, 0, 0, 0, 1.06, 0.94, 0.96),
      0.0045
    );

    if (isLeft) {
      pushBonePart(
        shoulderBatch,
        new THREE.SphereGeometry(0.098, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56),
        mat.pauldronBronze,
        makeTransformMatrix(0.055, 0.012, 0, 0, 0, -0.35, 1.12, 0.85, 1.06),
        0.0045
      );
      pushBonePart(
        shoulderBatch,
        new THREE.TorusGeometry(0.092, 0.011, 6, 16),
        mat.goldMetal,
        makeTransformMatrix(0.068, -0.008, 0, Math.PI * 0.5, 0.35, 0)
      );
    }
    flushBoneBatch(shoulder, shoulderBatch, bakedCelDouble, bakedOutlineMat, false, `${prefix}ShoulderMerged`);

    const upperArm = new THREE.Group();
    upperArm.name = `${prefix}UpperArm`;
    upperArm.position.set(side * 0.052, -0.015, 0);
    shoulder.add(upperArm);

    const upperArmBatch = createBoneBatch();
    pushBonePart(
      upperArmBatch,
      new THREE.CylinderGeometry(0.062, 0.056, 0.145, 12),
      mat.tunic,
      makeTransformMatrix(0, -0.068, 0),
      0.004
    );
    pushBonePart(
      upperArmBatch,
      new THREE.CylinderGeometry(0.061, 0.061, 0.02, 12),
      mat.tunicTrim,
      makeTransformMatrix(0, -0.132, 0)
    );
    pushBonePart(
      upperArmBatch,
      new THREE.CylinderGeometry(0.050, 0.044, 0.13, 12),
      mat.undershirt,
      makeTransformMatrix(0, -0.185, 0),
      0.0038
    );
    pushBonePart(
      upperArmBatch,
      new THREE.SphereGeometry(0.045, 10, 10),
      mat.undershirt,
      makeTransformMatrix(0, -0.245, 0)
    );
    flushBoneBatch(upperArm, upperArmBatch, bakedCelDouble, bakedOutlineMat, true, `${prefix}UpperArmMerged`);

    const forearm = new THREE.Group();
    forearm.name = `${prefix}Forearm`;
    forearm.position.set(0, -0.245, 0);
    upperArm.add(forearm);

    const forearmBatch = createBoneBatch();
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
    pushBonePart(forearmBatch, gauntletGeo, mat.leatherWarm, undefined, 0.004);
    pushBonePart(
      forearmBatch,
      new THREE.CylinderGeometry(0.058, 0.056, 0.022, 12),
      mat.leatherDark,
      makeTransformMatrix(0, -0.03, 0)
    );
    pushBonePart(
      forearmBatch,
      new THREE.CylinderGeometry(0.042, 0.040, 0.022, 10),
      mat.goldMetal,
      makeTransformMatrix(0, -0.205, 0)
    );
    flushBoneBatch(forearm, forearmBatch, bakedCelFront, bakedOutlineMat, true, `${prefix}ForearmMerged`);

    const hand = new THREE.Group();
    hand.name = `${prefix}Hand`;
    hand.position.set(0, -0.225, 0);
    forearm.add(hand);

    const handBatch = createBoneBatch();
    pushBonePart(
      handBatch,
      new THREE.SphereGeometry(0.042, 10, 10),
      mat.leatherDark,
      makeTransformMatrix(0, -0.032, 0.005, 0, 0, 0, 0.78, 1.15, 0.95),
      0.003
    );
    pushBonePart(
      handBatch,
      new THREE.CapsuleGeometry(0.026, 0.042, 5, 8),
      mat.skin,
      makeTransformMatrix(-side * 0.006, -0.068, 0.015, -0.22, 0, 0, 0.85, 0.95, 1.05)
    );
    pushBonePart(
      handBatch,
      new THREE.CapsuleGeometry(0.014, 0.028, 4, 6),
      mat.skin,
      makeTransformMatrix(-side * 0.024, -0.042, 0.032, 0.45, 0, side * 0.4)
    );
    flushBoneBatch(hand, handBatch, bakedCelFront, bakedOutlineMat, false, `${prefix}HandMerged`);

    return { shoulder, upperArm, forearm, hand };
  };

  const leftArm = buildArm(1);
  const rightArm = buildArm(-1);

  // Sword mount in Kael's right hand
  const swordMount = new THREE.Group();
  swordMount.name = 'SwordMount';
  swordMount.position.set(0, -0.055, 0.028);
  swordMount.rotation.set(Math.PI * 0.48, 0, 0);
  rightArm.hand.add(swordMount);

  const swordBuilt = buildBroadsword(mat, bakedCelFront, bakedOutlineMat);
  swordMount.add(swordBuilt.swordGroup);

  // Ancient Energy Bow mounted on Kael's left hand
  const bowBuilt = buildAncientBow(mat);
  bowBuilt.bowGroup.position.set(0, -0.055, 0.035);
  bowBuilt.bowGroup.rotation.set(Math.PI * 0.5, 0, 0);
  leftArm.hand.add(bowBuilt.bowGroup);

  // =========================================================================
  // LEGS, SCULPTED KNEE GUARDS & ARTICULATED CUFFED ADVENTURER BOOTS
  // =========================================================================
  const buildLeg = (side: 1 | -1) => {
    const isLeft = side > 0;
    const prefix = isLeft ? 'Left' : 'Right';

    const hip = new THREE.Group();
    hip.name = `${prefix}Hip`;
    hip.position.set(side * 0.106, -0.035, 0);
    pelvis.add(hip);

    const thigh = new THREE.Group();
    thigh.name = `${prefix}Thigh`;
    hip.add(thigh);

    const thighBatch = createBoneBatch();
    pushBonePart(thighBatch, new THREE.SphereGeometry(0.082, 12, 10), mat.trousers);
    const thighGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.058, -0.39),
        new THREE.Vector2(0.068, -0.25),
        new THREE.Vector2(0.082, -0.08),
        new THREE.Vector2(0.080, 0.0),
      ],
      14
    );
    pushBonePart(thighBatch, thighGeo, mat.trousers, undefined, 0.0045);
    pushBonePart(
      thighBatch,
      new THREE.SphereGeometry(0.061, 12, 10),
      mat.trousers,
      makeTransformMatrix(0, -0.39, 0)
    );
    flushBoneBatch(thigh, thighBatch, bakedCelFront, bakedOutlineMat, true, `${prefix}ThighMerged`);

    const shin = new THREE.Group();
    shin.name = `${prefix}Shin`;
    shin.position.set(0, -0.39, 0);
    thigh.add(shin);

    const shinBatch = createBoneBatch();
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
    pushBonePart(shinBatch, bootShaftGeo, mat.leatherDark, undefined, 0.0045);

    const bootCuffGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.074, -0.11),
        new THREE.Vector2(0.084, -0.055),
        new THREE.Vector2(0.082, -0.015),
        new THREE.Vector2(0.065, -0.01),
      ],
      14
    );
    pushBonePart(shinBatch, bootCuffGeo, mat.leatherWarm, undefined, 0.004);

    pushBonePart(
      shinBatch,
      new THREE.TorusGeometry(0.057, 0.009, 6, 14),
      mat.leatherWarm,
      makeTransformMatrix(0, -0.28, 0, Math.PI * 0.5, 0, 0)
    );
    pushBonePart(
      shinBatch,
      new THREE.SphereGeometry(0.050, 10, 8),
      mat.leatherDark,
      makeTransformMatrix(0, -0.365, 0)
    );
    flushBoneBatch(shin, shinBatch, bakedCelFront, bakedOutlineMat, true, `${prefix}ShinMerged`);

    const foot = new THREE.Group();
    foot.name = `${prefix}Foot`;
    foot.position.set(0, -0.365, 0);
    shin.add(foot);

    const footBatch = createBoneBatch();
    pushBonePart(
      footBatch,
      new THREE.BoxGeometry(0.096, 0.074, 0.135),
      mat.leatherDark,
      makeTransformMatrix(0, -0.042, 0.025),
      0.004
    );
    pushBonePart(
      footBatch,
      new THREE.BoxGeometry(0.102, 0.022, 0.142),
      mat.sheikahBody,
      makeTransformMatrix(0, -0.069, 0.025)
    );
    flushBoneBatch(foot, footBatch, bakedCelFront, bakedOutlineMat, false, `${prefix}FootMerged`);

    const toe = new THREE.Group();
    toe.name = `${prefix}Toe`;
    toe.position.set(0, -0.055, 0.095);
    foot.add(toe);

    const toeBatch = createBoneBatch();
    pushBonePart(
      toeBatch,
      new THREE.SphereGeometry(0.052, 12, 10),
      mat.leatherDark,
      makeTransformMatrix(0, 0.004, 0.036, 0, 0, 0, 0.95, 0.62, 1.38),
      0.0038
    );
    pushBonePart(
      toeBatch,
      new THREE.BoxGeometry(0.092, 0.02, 0.095),
      mat.sheikahBody,
      makeTransformMatrix(0, -0.015, 0.038)
    );
    flushBoneBatch(toe, toeBatch, bakedCelFront, bakedOutlineMat, false, `${prefix}ToeMerged`);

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

  // 3 sculpted golden fringe tassels merged into 1 single mesh!
  const scarfTasselGroup = new THREE.Group();
  scarfTasselGroup.name = 'HeroScarfTassels';
  const tasselParts: THREE.BufferGeometry[] = [];
  const tasselGeo = new THREE.ConeGeometry(0.016, 0.072, 5);
  for (let f = -1; f <= 1; f++) {
    tasselParts.push(bakeSameMatPart(tasselGeo, makeTransformMatrix(f * 0.055, 0, 0.032, Math.PI * 0.5, 0, 0)));
  }
  tasselGeo.dispose();
  scarfTasselGroup.add(new THREE.Mesh(mergeAndDispose(tasselParts, 'ScarfTassels'), mat.scarfAccent));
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
