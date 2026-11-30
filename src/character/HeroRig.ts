import * as THREE from 'three';
import { wrapAngleRad } from './SpringPhysics';

export interface JointEuler {
  x: number;
  y: number;
  z: number;
}

export type MouthMode = 'neutral' | 'smile' | 'fierce' | 'shout' | 'wince' | 'joy';

export interface FacePose {
  blink: number;         // 0 = open, 1 = closed
  eyeSquint: number;     // 0 = normal, 1 = fierce/focused narrow, -0.3 = wide surprised
  happyEyes: number;     // 0..1 happy crescent smile eyes
  browLeftTilt: number;  // + = angry furrow inward, - = worried/curious
  browRightTilt: number;
  browHeight: number;    // vertical offset (-0.01..+0.012)
  eyeLookX: number;      // -1..1 horizontal iris glance
  eyeLookY: number;      // -1..1 vertical iris glance
  earPerk: number;       // -1 = drooped (hurt), 0 = neutral, +1 = perked/excited
  mouth: MouthMode;
}

export interface RigPose {
  bodyOffset: { x: number; y: number; z: number };
  bodyRot: JointEuler;
  pelvisOffset: { x: number; y: number; z: number };
  pelvis: JointEuler;
  spineLower: JointEuler;
  spineUpper: JointEuler;
  chest: JointEuler;
  neck: JointEuler;
  head: JointEuler;

  leftShoulder: JointEuler;
  leftUpperArm: JointEuler;
  leftForearm: JointEuler;
  leftHand: JointEuler;

  rightShoulder: JointEuler;
  rightUpperArm: JointEuler;
  rightForearm: JointEuler;
  rightHand: JointEuler;
  swordMount: JointEuler;

  leftHip: JointEuler;
  leftShin: JointEuler;
  leftFoot: JointEuler;
  leftToe: JointEuler;

  rightHip: JointEuler;
  rightShin: JointEuler;
  rightFoot: JointEuler;
  rightToe: JointEuler;

  face: FacePose;

  swordInHand: boolean;
  bowAmount: number;       // 0..1 Ancient Energy Bow visibility/draw
  bowDrawPull: number;     // 0..1 bowstring pull back
  trailStrength: number;   // 0..1 sword ribbon trail emission
  swordGlow: number;       // 0..1 rune glow intensity
  levelUpGlow: number;     // 0..1 golden aura & sparkles
}

export function zeroEuler(): JointEuler {
  return { x: 0, y: 0, z: 0 };
}

export function createNeutralFace(): FacePose {
  return {
    blink: 0,
    eyeSquint: 0,
    happyEyes: 0,
    browLeftTilt: 0,
    browRightTilt: 0,
    browHeight: 0,
    eyeLookX: 0,
    eyeLookY: 0,
    earPerk: 0,
    mouth: 'neutral',
  };
}

export function createNeutralPose(): RigPose {
  return {
    bodyOffset: { x: 0, y: 0, z: 0 },
    bodyRot: zeroEuler(),
    pelvisOffset: { x: 0, y: 0, z: 0 },
    pelvis: zeroEuler(),
    spineLower: zeroEuler(),
    spineUpper: zeroEuler(),
    chest: zeroEuler(),
    neck: zeroEuler(),
    head: zeroEuler(),

    leftShoulder: zeroEuler(),
    leftUpperArm: zeroEuler(),
    leftForearm: zeroEuler(),
    leftHand: zeroEuler(),

    rightShoulder: zeroEuler(),
    rightUpperArm: zeroEuler(),
    rightForearm: zeroEuler(),
    rightHand: zeroEuler(),
    swordMount: zeroEuler(),

    leftHip: zeroEuler(),
    leftShin: zeroEuler(),
    leftFoot: zeroEuler(),
    leftToe: zeroEuler(),

    rightHip: zeroEuler(),
    rightShin: zeroEuler(),
    rightFoot: zeroEuler(),
    rightToe: zeroEuler(),

    face: createNeutralFace(),

    swordInHand: true,
    bowAmount: 0,
    bowDrawPull: 0,
    trailStrength: 0,
    swordGlow: 0.25,
    levelUpGlow: 0,
  };
}

export function clonePose(src: RigPose): RigPose {
  return {
    bodyOffset: { ...src.bodyOffset },
    bodyRot: { ...src.bodyRot },
    pelvisOffset: { ...src.pelvisOffset },
    pelvis: { ...src.pelvis },
    spineLower: { ...src.spineLower },
    spineUpper: { ...src.spineUpper },
    chest: { ...src.chest },
    neck: { ...src.neck },
    head: { ...src.head },
    leftShoulder: { ...src.leftShoulder },
    leftUpperArm: { ...src.leftUpperArm },
    leftForearm: { ...src.leftForearm },
    leftHand: { ...src.leftHand },
    rightShoulder: { ...src.rightShoulder },
    rightUpperArm: { ...src.rightUpperArm },
    rightForearm: { ...src.rightForearm },
    rightHand: { ...src.rightHand },
    swordMount: { ...src.swordMount },
    leftHip: { ...src.leftHip },
    leftShin: { ...src.leftShin },
    leftFoot: { ...src.leftFoot },
    leftToe: { ...src.leftToe },
    rightHip: { ...src.rightHip },
    rightShin: { ...src.rightShin },
    rightFoot: { ...src.rightFoot },
    rightToe: { ...src.rightToe },
    face: { ...src.face },
    swordInHand: src.swordInHand,
    bowAmount: src.bowAmount,
    bowDrawPull: src.bowDrawPull,
    trailStrength: src.trailStrength,
    swordGlow: src.swordGlow,
    levelUpGlow: src.levelUpGlow,
  };
}

function lerpEuler(a: JointEuler, b: JointEuler, t: number, out: JointEuler): void {
  out.x = a.x + (b.x - a.x) * t;
  out.y = a.y + (b.y - a.y) * t;
  out.z = a.z + (b.z - a.z) * t;
}

export interface PoseSpringOmegas {
  body: number;
  spine: number;
  head: number;
  leftArm: number;
  rightArm: number;
  legs: number;
  face: number;
}

export const POSE_SPRING_SCALAR_COUNT = 92;

export interface PoseSpringState {
  readonly vel: Float64Array;
}

export function createPoseSpringState(): PoseSpringState {
  return {
    vel: new Float64Array(POSE_SPRING_SCALAR_COUNT),
  };
}

export function resetPoseSpringState(state: PoseSpringState): void {
  state.vel.fill(0);
}

function stepCritScalar(
  currentVal: number,
  targetVal: number,
  vel: Float64Array,
  idx: number,
  omega: number,
  safeDt: number
): number {
  const w = omega > 0.01 ? omega : 0.01;
  const exp = Math.exp(-w * safeDt);
  const dx = currentVal - targetVal;
  const v = vel[idx];
  const temp = (v + w * dx) * safeDt;
  vel[idx] = (v - w * temp) * exp;
  return targetVal + (dx + temp) * exp;
}

function stepCritAngle(
  currentVal: number,
  targetVal: number,
  vel: Float64Array,
  idx: number,
  omega: number,
  safeDt: number
): number {
  const w = omega > 0.01 ? omega : 0.01;
  const exp = Math.exp(-w * safeDt);
  const dx = wrapAngleRad(currentVal - targetVal);
  const v = vel[idx];
  const temp = (v + w * dx) * safeDt;
  vel[idx] = (v - w * temp) * exp;
  return wrapAngleRad(targetVal + (dx + temp) * exp);
}

function springEuler(
  cur: JointEuler,
  tgt: JointEuler,
  vel: Float64Array,
  baseIdx: number,
  omega: number,
  safeDt: number
): void {
  cur.x = stepCritScalar(cur.x, tgt.x, vel, baseIdx, omega, safeDt);
  cur.y = stepCritScalar(cur.y, tgt.y, vel, baseIdx + 1, omega, safeDt);
  cur.z = stepCritScalar(cur.z, tgt.z, vel, baseIdx + 2, omega, safeDt);
}

/**
 * Zero-allocation critically-damped pose spring (zeta = 1) supporting per-group natural
 * frequencies (omega). Preserves continuous momentum across locomotion & combat transitions.
 */
export function springPoseToward(
  current: RigPose,
  target: RigPose,
  springState: PoseSpringState,
  omega: number | PoseSpringOmegas,
  dt: number
): void {
  const safeDt = Math.min(Math.max(dt, 0.0001), 0.05);
  const vel = springState.vel;

  const wBody = typeof omega === 'number' ? omega : omega.body;
  const wSpine = typeof omega === 'number' ? omega : omega.spine;
  const wHead = typeof omega === 'number' ? omega : omega.head;
  const wLeftArm = typeof omega === 'number' ? omega : omega.leftArm;
  const wRightArm = typeof omega === 'number' ? omega : omega.rightArm;
  const wLegs = typeof omega === 'number' ? omega : omega.legs;
  const wFace = typeof omega === 'number' ? omega : omega.face;

  current.bodyOffset.x = stepCritScalar(current.bodyOffset.x, target.bodyOffset.x, vel, 0, wBody, safeDt);
  current.bodyOffset.y = stepCritScalar(current.bodyOffset.y, target.bodyOffset.y, vel, 1, wBody, safeDt);
  current.bodyOffset.z = stepCritScalar(current.bodyOffset.z, target.bodyOffset.z, vel, 2, wBody, safeDt);
  current.bodyRot.x = stepCritScalar(current.bodyRot.x, target.bodyRot.x, vel, 3, wBody, safeDt);
  current.bodyRot.y = stepCritAngle(current.bodyRot.y, target.bodyRot.y, vel, 4, wBody, safeDt);
  current.bodyRot.z = stepCritScalar(current.bodyRot.z, target.bodyRot.z, vel, 5, wBody, safeDt);

  current.pelvisOffset.x = stepCritScalar(current.pelvisOffset.x, target.pelvisOffset.x, vel, 6, wBody, safeDt);
  current.pelvisOffset.y = stepCritScalar(current.pelvisOffset.y, target.pelvisOffset.y, vel, 7, wBody, safeDt);
  current.pelvisOffset.z = stepCritScalar(current.pelvisOffset.z, target.pelvisOffset.z, vel, 8, wBody, safeDt);
  springEuler(current.pelvis, target.pelvis, vel, 9, wBody, safeDt);

  springEuler(current.spineLower, target.spineLower, vel, 12, wSpine, safeDt);
  springEuler(current.spineUpper, target.spineUpper, vel, 15, wSpine, safeDt);
  springEuler(current.chest, target.chest, vel, 18, wSpine, safeDt);

  springEuler(current.neck, target.neck, vel, 21, wHead, safeDt);
  springEuler(current.head, target.head, vel, 24, wHead, safeDt);

  springEuler(current.leftShoulder, target.leftShoulder, vel, 27, wLeftArm, safeDt);
  springEuler(current.leftUpperArm, target.leftUpperArm, vel, 30, wLeftArm, safeDt);
  springEuler(current.leftForearm, target.leftForearm, vel, 33, wLeftArm, safeDt);
  springEuler(current.leftHand, target.leftHand, vel, 36, wLeftArm, safeDt);

  springEuler(current.rightShoulder, target.rightShoulder, vel, 39, wRightArm, safeDt);
  springEuler(current.rightUpperArm, target.rightUpperArm, vel, 42, wRightArm, safeDt);
  springEuler(current.rightForearm, target.rightForearm, vel, 45, wRightArm, safeDt);
  springEuler(current.rightHand, target.rightHand, vel, 48, wRightArm, safeDt);
  current.swordMount.x = stepCritAngle(current.swordMount.x, target.swordMount.x, vel, 51, wRightArm, safeDt);
  current.swordMount.y = stepCritScalar(current.swordMount.y, target.swordMount.y, vel, 52, wRightArm, safeDt);
  current.swordMount.z = stepCritScalar(current.swordMount.z, target.swordMount.z, vel, 53, wRightArm, safeDt);

  springEuler(current.leftHip, target.leftHip, vel, 54, wLegs, safeDt);
  springEuler(current.leftShin, target.leftShin, vel, 57, wLegs, safeDt);
  springEuler(current.leftFoot, target.leftFoot, vel, 60, wLegs, safeDt);
  springEuler(current.leftToe, target.leftToe, vel, 63, wLegs, safeDt);

  springEuler(current.rightHip, target.rightHip, vel, 66, wLegs, safeDt);
  springEuler(current.rightShin, target.rightShin, vel, 69, wLegs, safeDt);
  springEuler(current.rightFoot, target.rightFoot, vel, 72, wLegs, safeDt);
  springEuler(current.rightToe, target.rightToe, vel, 75, wLegs, safeDt);

  current.face.blink = stepCritScalar(current.face.blink, target.face.blink, vel, 78, wFace * 1.6, safeDt);
  current.face.eyeSquint = stepCritScalar(current.face.eyeSquint, target.face.eyeSquint, vel, 79, wFace, safeDt);
  current.face.happyEyes = stepCritScalar(current.face.happyEyes, target.face.happyEyes, vel, 80, wFace, safeDt);
  current.face.browLeftTilt = stepCritScalar(current.face.browLeftTilt, target.face.browLeftTilt, vel, 81, wFace, safeDt);
  current.face.browRightTilt = stepCritScalar(current.face.browRightTilt, target.face.browRightTilt, vel, 82, wFace, safeDt);
  current.face.browHeight = stepCritScalar(current.face.browHeight, target.face.browHeight, vel, 83, wFace, safeDt);
  current.face.eyeLookX = stepCritScalar(current.face.eyeLookX, target.face.eyeLookX, vel, 84, wFace, safeDt);
  current.face.eyeLookY = stepCritScalar(current.face.eyeLookY, target.face.eyeLookY, vel, 85, wFace, safeDt);
  current.face.earPerk = stepCritScalar(current.face.earPerk, target.face.earPerk, vel, 86, wFace, safeDt);
  current.face.mouth = target.face.mouth;

  current.swordInHand = target.swordInHand;
  current.bowAmount = stepCritScalar(current.bowAmount, target.bowAmount, vel, 87, wLeftArm * 1.35, safeDt);
  current.bowDrawPull = stepCritScalar(current.bowDrawPull, target.bowDrawPull, vel, 88, wRightArm * 1.5, safeDt);
  current.trailStrength = target.trailStrength;
  current.swordGlow = stepCritScalar(current.swordGlow, target.swordGlow, vel, 89, wFace, safeDt);
  current.levelUpGlow = stepCritScalar(current.levelUpGlow, target.levelUpGlow, vel, 90, wFace, safeDt);
}

/**
 * Exponentially blends `current` toward `target` for butter-smooth pose transitions.
 */
export function blendPoseToward(current: RigPose, target: RigPose, alpha: number): void {
  const t = THREE.MathUtils.clamp(alpha, 0, 1);

  current.bodyOffset.x += (target.bodyOffset.x - current.bodyOffset.x) * t;
  current.bodyOffset.y += (target.bodyOffset.y - current.bodyOffset.y) * t;
  current.bodyOffset.z += (target.bodyOffset.z - current.bodyOffset.z) * t;
  lerpEuler(current.bodyRot, target.bodyRot, t, current.bodyRot);

  current.pelvisOffset.x += (target.pelvisOffset.x - current.pelvisOffset.x) * t;
  current.pelvisOffset.y += (target.pelvisOffset.y - current.pelvisOffset.y) * t;
  current.pelvisOffset.z += (target.pelvisOffset.z - current.pelvisOffset.z) * t;
  lerpEuler(current.pelvis, target.pelvis, t, current.pelvis);
  lerpEuler(current.spineLower, target.spineLower, t, current.spineLower);
  lerpEuler(current.spineUpper, target.spineUpper, t, current.spineUpper);
  lerpEuler(current.chest, target.chest, t, current.chest);
  lerpEuler(current.neck, target.neck, t, current.neck);
  lerpEuler(current.head, target.head, t, current.head);

  lerpEuler(current.leftShoulder, target.leftShoulder, t, current.leftShoulder);
  lerpEuler(current.leftUpperArm, target.leftUpperArm, t, current.leftUpperArm);
  lerpEuler(current.leftForearm, target.leftForearm, t, current.leftForearm);
  lerpEuler(current.leftHand, target.leftHand, t, current.leftHand);

  lerpEuler(current.rightShoulder, target.rightShoulder, t, current.rightShoulder);
  lerpEuler(current.rightUpperArm, target.rightUpperArm, t, current.rightUpperArm);
  lerpEuler(current.rightForearm, target.rightForearm, t, current.rightForearm);
  lerpEuler(current.rightHand, target.rightHand, t, current.rightHand);
  lerpEuler(current.swordMount, target.swordMount, t, current.swordMount);

  lerpEuler(current.leftHip, target.leftHip, t, current.leftHip);
  lerpEuler(current.leftShin, target.leftShin, t, current.leftShin);
  lerpEuler(current.leftFoot, target.leftFoot, t, current.leftFoot);
  lerpEuler(current.leftToe, target.leftToe, t, current.leftToe);

  lerpEuler(current.rightHip, target.rightHip, t, current.rightHip);
  lerpEuler(current.rightShin, target.rightShin, t, current.rightShin);
  lerpEuler(current.rightFoot, target.rightFoot, t, current.rightFoot);
  lerpEuler(current.rightToe, target.rightToe, t, current.rightToe);

  current.face.blink += (target.face.blink - current.face.blink) * Math.min(1, t * 1.8);
  current.face.eyeSquint += (target.face.eyeSquint - current.face.eyeSquint) * t;
  current.face.happyEyes += (target.face.happyEyes - current.face.happyEyes) * t;
  current.face.browLeftTilt += (target.face.browLeftTilt - current.face.browLeftTilt) * t;
  current.face.browRightTilt += (target.face.browRightTilt - current.face.browRightTilt) * t;
  current.face.browHeight += (target.face.browHeight - current.face.browHeight) * t;
  current.face.eyeLookX += (target.face.eyeLookX - current.face.eyeLookX) * t;
  current.face.eyeLookY += (target.face.eyeLookY - current.face.eyeLookY) * t;
  current.face.earPerk += (target.face.earPerk - current.face.earPerk) * t;
  current.face.mouth = target.face.mouth;

  current.swordInHand = target.swordInHand;
  current.bowAmount += (target.bowAmount - current.bowAmount) * Math.min(1, t * 1.6);
  current.bowDrawPull += (target.bowDrawPull - current.bowDrawPull) * Math.min(1, t * 1.8);
  current.trailStrength = target.trailStrength;
  current.swordGlow += (target.swordGlow - current.swordGlow) * t;
  current.levelUpGlow += (target.levelUpGlow - current.levelUpGlow) * t;
}

/**
 * Overlays an upper-body combat pose (slash1, slash2, bowShot) cleanly onto a locomotion base pose!
 * Lower body keeps running/striding fluidly while torso, arms, head, and weapon perform the attack.
 */
export function layerUpperBodyPose(base: RigPose, upper: RigPose, weight: number): void {
  const w = THREE.MathUtils.clamp(weight, 0, 1);
  if (w <= 0.001) return;

  base.bodyOffset.z += (upper.bodyOffset.z - base.bodyOffset.z) * (w * 0.8);

  // Spine blends progressively more from lower spine -> chest -> arms
  lerpEuler(base.spineLower, upper.spineLower, w * 0.78, base.spineLower);
  lerpEuler(base.spineUpper, upper.spineUpper, w * 0.95, base.spineUpper);
  lerpEuler(base.chest, upper.chest, w, base.chest);
  lerpEuler(base.neck, upper.neck, w * 0.85, base.neck);
  lerpEuler(base.head, upper.head, w * 0.85, base.head);

  lerpEuler(base.leftShoulder, upper.leftShoulder, w, base.leftShoulder);
  lerpEuler(base.leftUpperArm, upper.leftUpperArm, w, base.leftUpperArm);
  lerpEuler(base.leftForearm, upper.leftForearm, w, base.leftForearm);
  lerpEuler(base.leftHand, upper.leftHand, w, base.leftHand);

  lerpEuler(base.rightShoulder, upper.rightShoulder, w, base.rightShoulder);
  lerpEuler(base.rightUpperArm, upper.rightUpperArm, w, base.rightUpperArm);
  lerpEuler(base.rightForearm, upper.rightForearm, w, base.rightForearm);
  lerpEuler(base.rightHand, upper.rightHand, w, base.rightHand);
  lerpEuler(base.swordMount, upper.swordMount, w, base.swordMount);

  if (w > 0.35) {
    base.face.eyeSquint = THREE.MathUtils.lerp(base.face.eyeSquint, upper.face.eyeSquint, w);
    base.face.browLeftTilt = THREE.MathUtils.lerp(base.face.browLeftTilt, upper.face.browLeftTilt, w);
    base.face.browRightTilt = THREE.MathUtils.lerp(base.face.browRightTilt, upper.face.browRightTilt, w);
    base.face.browHeight = THREE.MathUtils.lerp(base.face.browHeight, upper.face.browHeight, w);
    base.face.earPerk = THREE.MathUtils.lerp(base.face.earPerk, upper.face.earPerk, w);
    base.face.mouth = upper.face.mouth;
  }

  if (w > 0.5) {
    base.swordInHand = upper.swordInHand;
  }
  base.bowAmount = Math.max(base.bowAmount, upper.bowAmount * w);
  base.bowDrawPull = Math.max(base.bowDrawPull, upper.bowDrawPull * w);
  base.trailStrength = Math.max(base.trailStrength, upper.trailStrength * w);
  base.swordGlow = Math.max(base.swordGlow, upper.swordGlow * w);
}

export interface HeroFaceControls {
  irisLeft: THREE.Group;
  irisRight: THREE.Group;
  eyelidUpperLeft: THREE.Mesh;
  eyelidUpperRight: THREE.Mesh;
  eyelidLowerLeft: THREE.Mesh;
  eyelidLowerRight: THREE.Mesh;
  happyArcLeft: THREE.Mesh;
  happyArcRight: THREE.Mesh;
  browLeft: THREE.Group;
  browRight: THREE.Group;
  mouthNeutral: THREE.Mesh;
  mouthSmile: THREE.Mesh;
  mouthFierce: THREE.Mesh;
  mouthShout: THREE.Group;
  mouthWince: THREE.Mesh;
  mouthJoy: THREE.Group;
}

export interface HeroRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  pelvis: THREE.Group;
  spineLower: THREE.Group;
  spineUpper: THREE.Group;
  chest: THREE.Group;
  neck: THREE.Group;
  head: THREE.Group;

  leftShoulder: THREE.Group;
  leftUpperArm: THREE.Group;
  leftForearm: THREE.Group;
  leftHand: THREE.Group;

  rightShoulder: THREE.Group;
  rightUpperArm: THREE.Group;
  rightForearm: THREE.Group;
  rightHand: THREE.Group;
  swordMount: THREE.Group;
  swordGroup: THREE.Group;
  swordBaseMarker: THREE.Object3D;
  swordTipMarker: THREE.Object3D;
  swordRuneMeshes: THREE.Mesh[];
  swordMasterAura: THREE.Mesh;

  backScabbard: THREE.Group;
  backSwordSlot: THREE.Group;
  shieldColliderAnchor: THREE.Object3D;
  sheikahSlateGlow: THREE.Mesh;

  bowGroup: THREE.Group;
  bowStringTop: THREE.Mesh;
  bowStringBot: THREE.Mesh;
  arrowGroup: THREE.Group;

  leftHip: THREE.Group;
  leftThigh: THREE.Group;
  leftShin: THREE.Group;
  leftFoot: THREE.Group;
  leftToe: THREE.Group;

  rightHip: THREE.Group;
  rightThigh: THREE.Group;
  rightShin: THREE.Group;
  rightFoot: THREE.Group;
  rightToe: THREE.Group;

  earLeft: THREE.Group;
  earRight: THREE.Group;
  hairTuft: THREE.Group;
  bangLeft: THREE.Group;
  bangRight: THREE.Group;

  tunicFlaps: [THREE.Group, THREE.Group, THREE.Group, THREE.Group]; // front, back, left, right
  scarfAnchor: THREE.Object3D;
  scarfGroup: THREE.Group;
  scarfRibbonGeo: THREE.BufferGeometry;
  scarfTasselGroup: THREE.Group;

  face: HeroFaceControls;
}

export const PELVIS_BASE_Y = 0.87;

export function applyPoseToRig(rig: HeroRig, pose: RigPose): void {
  rig.bodyPivot.position.set(pose.bodyOffset.x, pose.bodyOffset.y, pose.bodyOffset.z);
  rig.bodyPivot.rotation.set(pose.bodyRot.x, pose.bodyRot.y, pose.bodyRot.z, 'YXZ');

  rig.pelvis.position.set(
    pose.pelvisOffset.x,
    PELVIS_BASE_Y + pose.pelvisOffset.y,
    pose.pelvisOffset.z
  );
  rig.pelvis.rotation.set(pose.pelvis.x, pose.pelvis.y, pose.pelvis.z, 'YXZ');

  rig.spineLower.rotation.set(pose.spineLower.x, pose.spineLower.y, pose.spineLower.z, 'YXZ');
  rig.spineUpper.rotation.set(pose.spineUpper.x, pose.spineUpper.y, pose.spineUpper.z, 'YXZ');
  rig.chest.rotation.set(pose.chest.x, pose.chest.y, pose.chest.z, 'YXZ');
  rig.neck.rotation.set(pose.neck.x, pose.neck.y, pose.neck.z, 'YXZ');
  rig.head.rotation.set(pose.head.x, pose.head.y, pose.head.z, 'YXZ');

  rig.leftShoulder.rotation.set(pose.leftShoulder.x, pose.leftShoulder.y, pose.leftShoulder.z, 'YXZ');
  rig.leftUpperArm.rotation.set(pose.leftUpperArm.x, pose.leftUpperArm.y, pose.leftUpperArm.z, 'YXZ');
  rig.leftForearm.rotation.set(pose.leftForearm.x, pose.leftForearm.y, pose.leftForearm.z, 'XYZ');
  rig.leftHand.rotation.set(pose.leftHand.x, pose.leftHand.y, pose.leftHand.z, 'YXZ');

  rig.rightShoulder.rotation.set(pose.rightShoulder.x, pose.rightShoulder.y, pose.rightShoulder.z, 'YXZ');
  rig.rightUpperArm.rotation.set(pose.rightUpperArm.x, pose.rightUpperArm.y, pose.rightUpperArm.z, 'YXZ');
  rig.rightForearm.rotation.set(pose.rightForearm.x, pose.rightForearm.y, pose.rightForearm.z, 'XYZ');
  rig.rightHand.rotation.set(pose.rightHand.x, pose.rightHand.y, pose.rightHand.z, 'YXZ');
  rig.swordMount.rotation.set(pose.swordMount.x, pose.swordMount.y, pose.swordMount.z, 'YXZ');

  rig.leftHip.rotation.set(pose.leftHip.x, pose.leftHip.y, pose.leftHip.z, 'XYZ');
  rig.leftShin.rotation.set(pose.leftShin.x, pose.leftShin.y, pose.leftShin.z, 'XYZ');
  rig.leftFoot.rotation.set(pose.leftFoot.x, pose.leftFoot.y, pose.leftFoot.z, 'XYZ');
  rig.leftToe.rotation.set(pose.leftToe.x, pose.leftToe.y, pose.leftToe.z, 'XYZ');

  rig.rightHip.rotation.set(pose.rightHip.x, pose.rightHip.y, pose.rightHip.z, 'XYZ');
  rig.rightShin.rotation.set(pose.rightShin.x, pose.rightShin.y, pose.rightShin.z, 'XYZ');
  rig.rightFoot.rotation.set(pose.rightFoot.x, pose.rightFoot.y, pose.rightFoot.z, 'XYZ');
  rig.rightToe.rotation.set(pose.rightToe.x, pose.rightToe.y, pose.rightToe.z, 'XYZ');

  // Facial expressions
  const f = pose.face;
  const happy = THREE.MathUtils.clamp(f.happyEyes, 0, 1);
  const blink = THREE.MathUtils.clamp(f.blink, 0, 1);
  const squint = THREE.MathUtils.clamp(f.eyeSquint, -0.25, 1);

  const showHappyArcs = happy > 0.55;
  rig.face.happyArcLeft.visible = showHappyArcs;
  rig.face.happyArcRight.visible = showHappyArcs;

  // Iris glance offset
  const lookX = THREE.MathUtils.clamp(f.eyeLookX, -1, 1) * 0.0085;
  const lookY = THREE.MathUtils.clamp(f.eyeLookY, -1, 1) * 0.006;
  rig.face.irisLeft.position.set(lookX, lookY, 0);
  rig.face.irisRight.position.set(lookX, lookY, 0);
  rig.face.irisLeft.visible = !showHappyArcs && blink < 0.88;
  rig.face.irisRight.visible = !showHappyArcs && blink < 0.88;

  // Upper eyelid lowers on blink or fierce squint (hidden cleanly when wide open!)
  const upperClose = Math.max(blink, Math.max(0, squint) * 0.42, happy > 0.55 ? 1 : 0);
  rig.face.eyelidUpperLeft.visible = upperClose > 0.06;
  rig.face.eyelidUpperRight.visible = upperClose > 0.06;
  rig.face.eyelidUpperLeft.scale.y = 0.05 + upperClose * 0.98;
  rig.face.eyelidUpperRight.scale.y = 0.05 + upperClose * 0.98;
  rig.face.eyelidUpperLeft.position.y = 0.028 - upperClose * 0.017;
  rig.face.eyelidUpperRight.position.y = 0.028 - upperClose * 0.017;

  // Lower eyelid rises slightly on fierce focus or wince/blink
  const lowerRise = Math.max(blink * 0.32, Math.max(0, squint) * 0.42, happy * 0.65);
  rig.face.eyelidLowerLeft.visible = lowerRise > 0.06;
  rig.face.eyelidLowerRight.visible = lowerRise > 0.06;
  rig.face.eyelidLowerLeft.scale.y = 0.05 + lowerRise * 0.56;
  rig.face.eyelidLowerRight.scale.y = 0.05 + lowerRise * 0.56;
  rig.face.eyelidLowerLeft.position.y = -0.027 + lowerRise * 0.012;
  rig.face.eyelidLowerRight.position.y = -0.027 + lowerRise * 0.012;

  // Eyebrows
  rig.face.browLeft.position.y = 0.181 + f.browHeight;
  rig.face.browRight.position.y = 0.181 + f.browHeight;
  rig.face.browLeft.rotation.z = -0.06 + f.browLeftTilt;
  rig.face.browRight.rotation.z = 0.06 - f.browRightTilt;

  // Mouth expression toggle
  rig.face.mouthNeutral.visible = f.mouth === 'neutral';
  rig.face.mouthSmile.visible = f.mouth === 'smile';
  rig.face.mouthFierce.visible = f.mouth === 'fierce';
  rig.face.mouthShout.visible = f.mouth === 'shout';
  rig.face.mouthWince.visible = f.mouth === 'wince';
  rig.face.mouthJoy.visible = f.mouth === 'joy';

  // Equipment switching (sword in hand vs docked on back scabbard for bowShot)
  const wantParent = pose.swordInHand ? rig.swordMount : rig.backSwordSlot;
  if (rig.swordGroup.parent !== wantParent) {
    wantParent.add(rig.swordGroup);
  }

  // Ancient Energy Bow visibility & string draw
  const bowVis = pose.bowAmount > 0.03;
  rig.bowGroup.visible = bowVis;
  rig.arrowGroup.visible = bowVis && pose.bowDrawPull > 0.05;
  if (bowVis) {
    const s = THREE.MathUtils.clamp(pose.bowAmount, 0.01, 1);
    rig.bowGroup.scale.set(s, s, s);
    // Pull bowstring halves back cleanly as arrow draws
    const pull = THREE.MathUtils.clamp(pose.bowDrawPull, 0, 1);
    const pullZ = -0.02 - pull * 0.34;
    const midY = 0;
    const topY = 0.42;
    const len = Math.hypot(topY - midY, pullZ - 0.04);
    const ang = Math.atan2(pullZ - 0.04, topY);
    rig.bowStringTop.position.set(0, topY * 0.5, (0.04 + pullZ) * 0.5);
    rig.bowStringTop.rotation.x = ang;
    rig.bowStringTop.scale.set(1, len / 0.42, 1);

    rig.bowStringBot.position.set(0, -topY * 0.5, (0.04 + pullZ) * 0.5);
    rig.bowStringBot.rotation.x = -ang;
    rig.bowStringBot.scale.set(1, len / 0.42, 1);
  }
}
