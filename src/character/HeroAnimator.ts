import * as THREE from 'three';
import type { HeroAnimState } from '../types';
import {
  applyPoseToRig,
  blendPoseToward,
  createNeutralPose,
  createPoseSpringState,
  HeroRig,
  layerUpperBodyPose,
  PELVIS_BASE_Y,
  PoseSpringOmegas,
  PoseSpringState,
  resetPoseSpringState,
  RigPose,
  springPoseToward,
} from './HeroRig';
import {
  CollisionSphere,
  CritSpringValue,
  ElasticSpringValue,
  SpringChain,
  SpringValue,
  wrapAngleRad,
} from './SpringPhysics';
import { rng, rngRange } from '../utils/rng';

// Smooth easing curves for expressive, non-mechanical timing
function easeOutCubic(t: number): number {
  const c = THREE.MathUtils.clamp(t, 0, 1);
  return 1 - Math.pow(1 - c, 3);
}

function easeInOutCubic(t: number): number {
  const c = THREE.MathUtils.clamp(t, 0, 1);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

function easeOutBack(t: number, overshoot: number = 1.45): number {
  const c = THREE.MathUtils.clamp(t, 0, 1) - 1;
  return 1 + (overshoot + 1) * c * c * c + overshoot * c * c;
}

function clamp01(t: number): number {
  return Math.max(0, Math.min(1, t));
}

function remap(val: number, inMin: number, inMax: number): number {
  return clamp01((val - inMin) / Math.max(0.0001, inMax - inMin));
}

function smoothstep01(val: number, inMin: number, inMax: number): number {
  const t = clamp01((val - inMin) / Math.max(0.0001, inMax - inMin));
  return t * t * (3 - 2 * t);
}

const DEFAULT_ACTION_DURATIONS: Record<HeroAnimState, number> = {
  idle: 1.0,
  run: 0.72,
  sprint: 0.56,
  dash: 0.42,
  slash1: 0.44,
  slash2: 0.44,
  spinAttack: 0.68,
  bowShot: 0.58,
  hurt: 0.46,
  death: 1.55,
  levelUp: 1.25,
};

function isUpperBodyAction(state: HeroAnimState): boolean {
  return state === 'slash1' || state === 'slash2' || state === 'bowShot';
}

function isOneShotAction(state: HeroAnimState): boolean {
  return (
    state === 'dash' ||
    state === 'slash1' ||
    state === 'slash2' ||
    state === 'spinAttack' ||
    state === 'bowShot' ||
    state === 'hurt' ||
    state === 'death' ||
    state === 'levelUp'
  );
}

// Exact leg rig dimensions from HeroModel.ts
const HIP_OFFSET_X = 0.106;
const HIP_OFFSET_Y = -0.035;
const THIGH_LEN = 0.39;
const SHIN_LEN = 0.365;
const TOTAL_LEG_LEN = THIGH_LEN + SHIN_LEN; // 0.755
const SOLE_OFFSET = 0.080;
const MAX_LEG_REACH_GUARD = 0.965 * TOTAL_LEG_LEN;
const IK_LEG_MAX = 0.992 * TOTAL_LEG_LEN;
const IK_LEG_MIN = 0.18;
const KNEE_MIN_RAD = 0.06;
const KNEE_MAX_RAD = 2.28;

interface FootLockState {
  locked: boolean;
  wasInStance: boolean;
  lockWeight: number;
  stanceFlatness: number;
  pushOffPitch: number;
  lockWorldPos: THREE.Vector3;
  liftStartWorldPos: THREE.Vector3;
  footWorldPos: THREE.Vector3;
}

function createFootLockState(): FootLockState {
  return {
    locked: false,
    wasInStance: false,
    lockWeight: 0,
    stanceFlatness: 1,
    pushOffPitch: 0,
    lockWorldPos: new THREE.Vector3(),
    liftStartWorldPos: new THREE.Vector3(),
    footWorldPos: new THREE.Vector3(),
  };
}

export interface DebugAnimState {
  activeState: HeroAnimState;
  leftFootLocked: boolean;
  rightFootLocked: boolean;
  leftFootWorldY: number;
  rightFootWorldY: number;
  stridePhase: number;
  actionTime: number;
  actionDuration: number;
  isContactHold: boolean;
}

export interface AnimatorUpdateInput {
  dt: number;
  elapsed: number;
  speedNormalized: number;
  turnRate: number;
  isSprinting: boolean;
  worldVelocity: THREE.Vector3;
  facingAngle: number;
  windDir?: THREE.Vector2;
}

export interface AnimatorOutput {
  trailStrength: number;
  swordGlow: number;
  levelUpGlow: number;
  isDashingPose: boolean;
  activeState: HeroAnimState;
}

/**
 * Soulful, layered procedural animation controller for Kael.
 * Combines asymmetric ergonomic gait curves, pelvis/spine weight transfer, banking into turns,
 * upper-body combat masking, facial expressions, idle flourishes, and real-time scarf/hair/tunic springs.
 */
export class HeroAnimator {
  private readonly rig: HeroRig;
  private readonly currentPose: RigPose = createNeutralPose();
  private readonly basePose: RigPose = createNeutralPose();
  private readonly actionPose: RigPose = createNeutralPose();
  private readonly poseSpringState: PoseSpringState = createPoseSpringState();
  private readonly poseOmegas: PoseSpringOmegas = {
    body: 20,
    spine: 22,
    head: 18,
    leftArm: 22,
    rightArm: 24,
    legs: 22,
    face: 28,
  };

  // State machine
  private forcedState: HeroAnimState | null = null;
  private forcedCycleTime: number = 0;

  private activeAction: HeroAnimState | null = null;
  private actionTime: number = 0;
  private actionDuration: number = 0.45;
  private readonly actionBlendSpring = new CritSpringValue(0);

  // Locomotion accumulators & critically-damped parameter springs
  private gaitPhase: number = 0;
  private prevGaitPhase: number = 0;
  private readonly speedSpring = new CritSpringValue(0);
  private readonly turnSpring = new CritSpringValue(0);
  private readonly stopSettleSpring = new CritSpringValue(0);
  private prevTargetSpeed: number = 0;
  private smoothedSpeed: number = 0;
  private smoothedTurn: number = 0;
  private idleTime: number = 0;
  private flourishIndex: number = 0;

  // Natural blinking & ear twitch state
  private blinkTimer: number = 1.6;
  private blinkProgress: number = -1;
  private pendingDoubleBlink: boolean = false;
  private earTwitchTimer: number = 2.4;
  private earTwitchAmount: number = 0;
  private earTwitchSide: number = 1;

  // Footstep callback & terrain height provider
  private onFootstep?: (worldPos: THREE.Vector3) => void;
  private groundHeightProvider?: (x: number, z: number) => number;
  private isContactHoldActive: boolean = false;
  private hitStopActive: boolean = false;

  // Directional additive hit reaction state (never interrupts stride or activeAction)
  private hurtRecoilTimer: number = 0;
  private hurtRecoilDuration: number = 0.42;
  private hurtDirX: number = 0;
  private hurtDirZ: number = 0;

  // Foot locking & 2-bone leg IK state (zero per-frame allocations)
  private readonly leftFootState: FootLockState = createFootLockState();
  private readonly rightFootState: FootLockState = createFootLockState();
  private readonly ikWeightSpring = new CritSpringValue(1);
  private readonly pelvisSlopeDropSpring = new CritSpringValue(0);
  private ikWeight: number = 1;
  private pelvisSlopeDrop: number = 0;
  private leftLockYaw: number = 0;
  private rightLockYaw: number = 0;
  private readonly debugAnimState: DebugAnimState = {
    activeState: 'idle',
    leftFootLocked: false,
    rightFootLocked: false,
    leftFootWorldY: 0,
    rightFootWorldY: 0,
    stridePhase: 0,
    actionTime: 0,
    actionDuration: 0,
    isContactHold: false,
  };

  // Secondary spring physics (scarf Verlet chain + head/sword/hair/bangs/tunic springs)
  private readonly scarfChain: SpringChain;
  private readonly headLagPitchSpring = new CritSpringValue(0);
  private readonly headLagYawSpring = new CritSpringValue(0);
  private readonly headLagRollSpring = new CritSpringValue(0);
  private readonly swordLagXSpring = new ElasticSpringValue(0);
  private readonly swordLagZSpring = new ElasticSpringValue(0);
  private readonly hairPitchSpring = new SpringValue(0);
  private readonly hairYawSpring = new SpringValue(0);
  private readonly hairRollSpring = new SpringValue(0);
  private readonly bangLeftSpring = new SpringValue(0);
  private readonly bangRightSpring = new SpringValue(0);
  private readonly bangPitchSpring = new SpringValue(0);
  private readonly flapSprings = [
    new SpringValue(0),
    new SpringValue(0),
    new SpringValue(0),
    new SpringValue(0),
  ];
  private prevPelvisY: number = 0;
  private prevFacingAngle: number = 0;
  private prevTorsoYaw: number = 0;
  private prevRightArmPitch: number = 0;
  private prevRightArmRoll: number = 0;
  private hasSecondaryPrev: boolean = false;
  private readonly prevSimVel = new THREE.Vector3();

  // Reusable scratch objects (zero per-frame GC churn)
  private readonly _anchorWorld = new THREE.Vector3();
  private readonly _forwardWorld = new THREE.Vector3();
  private readonly _invRootMat = new THREE.Matrix4();
  private readonly _invPelvisMat = new THREE.Matrix4();
  private readonly _fkLeftFootWorld = new THREE.Vector3();
  private readonly _fkRightFootWorld = new THREE.Vector3();
  private readonly _leftHipWorld = new THREE.Vector3();
  private readonly _rightHipWorld = new THREE.Vector3();
  private readonly _ikTargetLocal = new THREE.Vector3();
  private readonly _ikU0 = new THREE.Vector3();
  private readonly _ikU1 = new THREE.Vector3();
  private readonly _ikPole = new THREE.Vector3();
  private readonly _ikSide0 = new THREE.Vector3(1, 0, 0);
  private readonly _ikFwd0 = new THREE.Vector3();
  private readonly _ikSide1 = new THREE.Vector3();
  private readonly _ikFwd1 = new THREE.Vector3();
  private readonly _ikMat0 = new THREE.Matrix4();
  private readonly _ikMat1 = new THREE.Matrix4();
  private readonly _ikMatRes = new THREE.Matrix4();
  private readonly _ikEuler = new THREE.Euler(0, 0, 0, 'XYZ');
  private readonly _terrainNorm = new THREE.Vector3(0, 1, 0);
  private readonly _upAxis = new THREE.Vector3(0, 1, 0);
  private readonly _xAxis = new THREE.Vector3(1, 0, 0);
  private readonly _pelvisWorldQuat = new THREE.Quaternion();
  private readonly _shinWorldQuat = new THREE.Quaternion();
  private readonly _tmpQuatA = new THREE.Quaternion();
  private readonly _tmpQuatB = new THREE.Quaternion();
  private readonly _tmpQuatC = new THREE.Quaternion();
  private readonly _desiredFootQuat = new THREE.Quaternion();
  private readonly _footLocalQuat = new THREE.Quaternion();
  private readonly _colliders: CollisionSphere[] = [
    { center: new THREE.Vector3(), radius: 0.23 }, // Chest
    { center: new THREE.Vector3(), radius: 0.22 }, // Lower back / pelvis
    { center: new THREE.Vector3(), radius: 0.18 }, // Head
    { center: new THREE.Vector3(), radius: 0.25 }, // Back Hylian Shield (keeps scarf cleanly outside!)
  ];
  private readonly _simVel = new THREE.Vector3();
  private readonly _scarfLocalPts: THREE.Vector3[] = Array.from({ length: 7 }, () => new THREE.Vector3());
  private readonly _ribbonCenter = new THREE.Vector3();
  private readonly _ribbonNext = new THREE.Vector3();
  private readonly _ribbonTangent = new THREE.Vector3();
  private readonly _ribbonSide = new THREE.Vector3();
  private readonly _ribbonNorm = new THREE.Vector3();
  private readonly _upVec = new THREE.Vector3(0, 1, 0);
  private readonly _tasselMat = new THREE.Matrix4();

  constructor(rig: HeroRig) {
    this.rig = rig;
    this.scarfChain = new SpringChain({
      segmentCount: 6,
      segmentLength: 0.155,
      gravity: 9.8,
      drag: 6.2,
      windStrength: 3.4,
      stiffness: 1.0,
      backBias: 1.45,
    });
  }

  public setFootstepCallback(cb: (worldPos: THREE.Vector3) => void): void {
    this.onFootstep = cb;
  }

  public setGroundHeightProvider(fn: (x: number, z: number) => number): void {
    this.groundHeightProvider = fn;
  }

  public setHitStopActive(active: boolean): void {
    this.hitStopActive = active;
  }

  public triggerDirectionalHurt(localDirX: number, localDirZ: number, duration = 0.42): void {
    const len = Math.hypot(localDirX, localDirZ);
    if (len > 1e-4) {
      this.hurtDirX = localDirX / len;
      this.hurtDirZ = localDirZ / len;
    } else {
      this.hurtDirX = 0;
      this.hurtDirZ = -1;
    }
    this.hurtRecoilDuration = Math.max(0.24, duration);
    this.hurtRecoilTimer = this.hurtRecoilDuration;
  }

  public getDebugAnimState(): DebugAnimState {
    const s = this.debugAnimState;
    s.activeState = this.getCurrentState();
    s.leftFootLocked = this.leftFootState.locked;
    s.rightFootLocked = this.rightFootState.locked;
    s.leftFootWorldY = this.leftFootState.footWorldPos.y;
    s.rightFootWorldY = this.rightFootState.footWorldPos.y;
    s.stridePhase = this.gaitPhase;
    s.actionTime = this.actionTime;
    s.actionDuration = this.actionDuration;
    s.isContactHold = this.isContactHoldActive;
    return s;
  }

  public triggerAction(state: HeroAnimState, duration?: number): void {
    if (state === 'idle' || state === 'run' || state === 'sprint') {
      return;
    }
    this.activeAction = state;
    this.actionTime = 0;
    this.actionDuration = duration ?? DEFAULT_ACTION_DURATIONS[state];
    if (state === 'death') {
      this.hurtRecoilTimer = 0;
    }
  }

  public forceState(state: HeroAnimState | null): void {
    if (state === null) {
      this.forcedState = null;
      this.forcedCycleTime = 0;
      this.hasSecondaryPrev = false;
      this.activeAction = null;
      this.actionTime = 0;
      this.hurtRecoilTimer = 0;
      resetPoseSpringState(this.poseSpringState);
      return;
    }
    if (this.forcedState !== state) {
      this.forcedState = state;
      this.forcedCycleTime = 0;
      this.hasSecondaryPrev = false;
      if (isOneShotAction(state)) {
        this.activeAction = state;
        this.actionTime = 0;
        this.actionDuration = DEFAULT_ACTION_DURATIONS[state];
      } else {
        this.activeAction = null;
        this.actionTime = 0;
      }
      if (state === 'idle') {
        this.idleTime = 0.6; // Quickly reach charming flourish in showcase!
      }
    }
  }

  public getCurrentState(): HeroAnimState {
    if (this.forcedState) return this.forcedState;
    if (this.activeAction) return this.activeAction;
    if (this.smoothedSpeed > 0.72) return 'sprint';
    if (this.smoothedSpeed > 0.08) return 'run';
    return 'idle';
  }

  public update(input: AnimatorUpdateInput): AnimatorOutput {
    const dt = Math.min(Math.max(input.dt, 0.0001), 0.05);
    const simDt = this.hitStopActive ? dt * 0.05 : dt;
    const elapsed = input.elapsed;

    // Determine effective locomotion inputs (respecting forced showcase state and death!)
    let targetSpeed = clamp01(input.speedNormalized);
    let targetTurn = input.turnRate;
    let isSprint = input.isSprinting;

    if (this.activeAction === 'death') {
      targetSpeed = 0;
      targetTurn = 0;
      isSprint = false;
    } else if (this.forcedState !== null) {
      this.forcedCycleTime += simDt;
      if (this.forcedState === 'idle') {
        targetSpeed = 0;
        targetTurn = 0;
        isSprint = false;
      } else if (this.forcedState === 'run') {
        targetSpeed = input.speedNormalized > 0.05 ? input.speedNormalized : 0.72;
        targetTurn = Math.abs(input.turnRate) > 0.02 ? input.turnRate : Math.sin(this.forcedCycleTime * 1.4) * 0.45;
        isSprint = false;
      } else if (this.forcedState === 'sprint') {
        targetSpeed = input.speedNormalized > 0.05 ? input.speedNormalized : 1.0;
        targetTurn =
          Math.abs(input.turnRate) > 0.02
            ? input.turnRate
            : Math.sin(this.forcedCycleTime * 2.1) * 2.2;
        isSprint = true;
      }
    }

    // Critically-damped locomotion parameter springs (no abrupt velocity corners!)
    const speedOmega = targetSpeed > this.smoothedSpeed ? 20 : 14;
    this.smoothedSpeed = clamp01(this.speedSpring.update(targetSpeed, speedOmega, simDt));
    this.smoothedTurn = this.turnSpring.update(THREE.MathUtils.clamp(targetTurn, -4.5, 4.5), 18, simDt);

    // Momentum plant-step settle when decelerating cleanly from run/sprint into idle
    const decelGap =
      this.activeAction !== 'death' && targetSpeed < 0.08 && this.smoothedSpeed > 0.10
        ? clamp01((this.smoothedSpeed - targetSpeed) * 1.8)
        : 0;
    const stopSettle = clamp01(
      this.stopSettleSpring.update(decelGap, decelGap > 0.05 ? 20 : 13, simDt)
    );
    this.prevTargetSpeed = targetSpeed;

    // Advance one-shot action timer (holding on contact beat during hitStopActive, and holding fallen pose on death!)
    this.isContactHoldActive = false;
    if (this.activeAction !== null) {
      const isMeleeHoldable =
        this.activeAction === 'slash1' ||
        this.activeAction === 'slash2' ||
        this.activeAction === 'spinAttack';
      if (this.hitStopActive && isMeleeHoldable) {
        const holdPoint =
          (this.activeAction === 'spinAttack' ? 0.49 : 0.39) * this.actionDuration;
        if (this.actionTime < holdPoint) {
          this.actionTime = Math.min(holdPoint, this.actionTime + dt * 1.4);
        }
        this.isContactHoldActive = true;
      } else {
        this.actionTime += dt;
      }

      if (this.activeAction === 'death') {
        // Hold final fallen pose persistently once t >= 1.0 until reset/restart
        this.actionTime = Math.min(this.actionTime, this.actionDuration);
      } else if (this.actionTime >= this.actionDuration) {
        this.activeAction = null;
        this.actionTime = 0;
      }
    }

    // Update blinking & ear twitch autonomy
    const blinkVal = this.updateBlink(dt);
    this.updateEarTwitch(dt);

    // 1. Evaluate base locomotion pose (idle / run / sprint) with speed-matched gait phase
    this.resetPoseInPlace(this.basePose);
    const realHorizSpeed = Math.hypot(input.worldVelocity.x, input.worldVelocity.z);
    const isVirtualTreadmill =
      (this.forcedState === 'run' || this.forcedState === 'sprint') && realHorizSpeed < 0.15;
    const actualSpeed = isVirtualTreadmill
      ? this.forcedState === 'sprint'
        ? 10.6
        : 6.6
      : realHorizSpeed;

    if (this.smoothedSpeed < 0.04) {
      this.idleTime += simDt;
      this.evaluateIdlePose(this.basePose, elapsed, this.idleTime, stopSettle);
    } else {
      this.idleTime = 0;
      const strideCycleLen = THREE.MathUtils.lerp(
        1.42,
        isSprint ? 1.98 : 1.72,
        clamp01(actualSpeed / 9.5)
      );
      this.prevGaitPhase = this.gaitPhase;
      this.gaitPhase = (this.gaitPhase + (actualSpeed * simDt) / strideCycleLen) % 1.0;

      this.evaluateLocomotionPose(
        this.basePose,
        this.gaitPhase,
        this.smoothedSpeed,
        this.smoothedTurn,
        isSprint
      );
    }

    // Apply autonomous blink to base pose
    this.basePose.face.blink = Math.max(this.basePose.face.blink, blinkVal);

    // 2. Evaluate active combat / special action pose & smooth action blend weight via CritSpringValue
    const targetPose = this.basePose;
    let isDashingPose = false;
    let extraScarfTurbulence = 0;
    let actionNormT = 0;

    if (this.activeAction !== null) {
      actionNormT = clamp01(this.actionTime / Math.max(0.05, this.actionDuration));
      this.resetPoseInPlace(this.actionPose);

      switch (this.activeAction) {
        case 'slash1':
          this.evaluateSlash1Pose(this.actionPose, actionNormT, elapsed);
          if (actionNormT >= 0.36 && actionNormT < 0.46) {
            this.isContactHoldActive = true;
          }
          extraScarfTurbulence = actionNormT > 0.20 && actionNormT < 0.68 ? 0.95 : 0.15;
          break;
        case 'slash2':
          this.evaluateSlash2Pose(this.actionPose, actionNormT, elapsed);
          if (actionNormT >= 0.36 && actionNormT < 0.46) {
            this.isContactHoldActive = true;
          }
          extraScarfTurbulence = actionNormT > 0.20 && actionNormT < 0.68 ? 0.95 : 0.15;
          break;
        case 'bowShot':
          this.evaluateBowShotPose(this.actionPose, actionNormT);
          break;
        case 'dash':
          this.evaluateDashPose(this.actionPose, actionNormT);
          isDashingPose = actionNormT > 0.08 && actionNormT < 0.78;
          extraScarfTurbulence = 1.65;
          break;
        case 'spinAttack':
          this.evaluateSpinAttackPose(this.actionPose, actionNormT, elapsed);
          if (actionNormT >= 0.48 && actionNormT < 0.56) {
            this.isContactHoldActive = true;
          }
          extraScarfTurbulence = actionNormT > 0.22 && actionNormT < 0.78 ? 2.5 : 0.35;
          break;
        case 'hurt':
          this.evaluateHurtPose(this.actionPose, actionNormT);
          extraScarfTurbulence = 0.6;
          break;
        case 'death':
          this.evaluateDeathPose(this.actionPose, actionNormT);
          extraScarfTurbulence = actionNormT < 0.75 ? 0.35 : 0.02;
          break;
        case 'levelUp':
          this.evaluateLevelUpPose(this.actionPose, actionNormT, elapsed);
          extraScarfTurbulence = 0.65;
          break;
      }

      if (isUpperBodyAction(this.activeAction)) {
        const inW = smoothstep01(actionNormT, 0, 0.08);
        const outW = 1 - smoothstep01(actionNormT, 0.78, 1.0);
        const rawWeight = inW * outW;
        const blendW = clamp01(
          this.actionBlendSpring.update(rawWeight, actionNormT < 0.55 ? 56 : 22, dt)
        );
        if (this.activeAction === 'slash1' || this.activeAction === 'slash2') {
          const stepScale = this.smoothedSpeed < 0.25 ? 1 - this.smoothedSpeed * 4 : 0;
          this.actionPose.bodyOffset.z *= stepScale;
        }
        layerUpperBodyPose(targetPose, this.actionPose, blendW);
        if (this.activeAction === 'slash1' || this.activeAction === 'slash2') {
          // Subtle lower-body hip torque & grounded lunge weight so legs participate in slashes
          targetPose.pelvis.y += this.actionPose.pelvis.y * blendW;
          targetPose.pelvisOffset.y += this.actionPose.pelvisOffset.y * blendW;
          if (this.smoothedSpeed < 0.25) {
            const groundMix = blendW * (1 - this.smoothedSpeed * 4);
            targetPose.leftHip.x += this.actionPose.leftHip.x * groundMix;
            targetPose.leftShin.x += this.actionPose.leftShin.x * groundMix;
            targetPose.rightHip.x += this.actionPose.rightHip.x * groundMix;
            targetPose.rightShin.x += this.actionPose.rightShin.x * groundMix;
          }
        }
      } else if (this.activeAction === 'death') {
        const inW = smoothstep01(actionNormT, 0, 0.08);
        const blendW = clamp01(this.actionBlendSpring.update(inW, 28, dt));
        blendPoseToward(targetPose, this.actionPose, blendW);
      } else {
        const inW = smoothstep01(actionNormT, 0, 0.12);
        const outW = 1 - smoothstep01(actionNormT, 0.82, 1.0);
        const rawWeight = inW * outW;
        const blendW = clamp01(
          this.actionBlendSpring.update(rawWeight, actionNormT < 0.65 ? 30 : 18, dt)
        );
        blendPoseToward(targetPose, this.actionPose, blendW);
      }
    } else {
      this.actionBlendSpring.update(0, 15, dt);
    }

    // 2b. Additive directional hit recoil layered cleanly over running/sprinting/idle/attacks
    if (this.hurtRecoilTimer > 0 && this.activeAction !== 'death') {
      this.hurtRecoilTimer = Math.max(0, this.hurtRecoilTimer - dt);
      const hurtNormT = clamp01(1 - this.hurtRecoilTimer / this.hurtRecoilDuration);
      this.applyDirectionalHurtAdditive(targetPose, hurtNormT);
      extraScarfTurbulence = Math.max(extraScarfTurbulence, 0.55);
    }

    // 3. Critically-damped per-group pose spring transition into currentPose (zeta = 1)
    this.computePoseOmegas(this.activeAction, actionNormT, this.smoothedSpeed, targetPose.trailStrength);
    springPoseToward(this.currentPose, targetPose, this.poseSpringState, this.poseOmegas, dt);

    // Keep spinAttack 360° yaw crisp without lagging behind weapon arc
    if (this.activeAction === 'spinAttack') {
      this.currentPose.bodyRot.y = targetPose.bodyRot.y;
      this.poseSpringState.vel[4] = 0;
    }

    // 4. Apply skeletal & facial pose to Three.js rig
    applyPoseToRig(this.rig, this.currentPose);

    // 5. Update matrices, solve terrain-aware foot locking & 2-bone leg IK, then secondary physics
    this.rig.root.updateMatrixWorld(true);
    this.updateFootLockingAndLegIK(
      simDt,
      input,
      actionNormT,
      actualSpeed,
      isVirtualTreadmill
    );
    this.rig.root.updateMatrixWorld(true);
    this.updateSecondaryPhysics(dt, elapsed, input, extraScarfTurbulence);

    return {
      trailStrength: this.currentPose.trailStrength,
      swordGlow: this.currentPose.swordGlow,
      levelUpGlow: this.currentPose.levelUpGlow,
      isDashingPose,
      activeState: this.getCurrentState(),
    };
  }

  private computePoseOmegas(
    activeAction: HeroAnimState | null,
    normT: number,
    speed: number,
    trailStrength: number
  ): void {
    const o = this.poseOmegas;
    if (activeAction === 'slash1' || activeAction === 'slash2') {
      if (normT >= 0.18 && normT < 0.48) {
        // Ultra-snappy whip strike & contact hold
        o.body = 38;
        o.spine = 54;
        o.head = 34;
        o.leftArm = 50;
        o.rightArm = 58;
        o.legs = 26;
        o.face = 36;
      } else if (normT < 0.18) {
        // Coiled wind-up
        o.body = 30;
        o.spine = 40;
        o.head = 26;
        o.leftArm = 36;
        o.rightArm = 42;
        o.legs = 24;
        o.face = 30;
      } else {
        // Overshoot & spring settle
        o.body = 15;
        o.spine = 15;
        o.head = 14;
        o.leftArm = 16;
        o.rightArm = 15;
        o.legs = 16;
        o.face = 24;
      }
    } else if (activeAction === 'spinAttack') {
      const inSpin = normT >= 0.24 && normT < 0.58;
      o.body = inSpin ? 38 : 16;
      o.spine = inSpin ? 40 : 16;
      o.head = inSpin ? 28 : 15;
      o.leftArm = inSpin ? 36 : 15;
      o.rightArm = inSpin ? 42 : 15;
      o.legs = inSpin ? 30 : 16;
      o.face = 32;
    } else if (activeAction === 'bowShot') {
      const isRelease = normT >= 0.44 && normT < 0.62;
      o.body = 20;
      o.spine = isRelease ? 35 : 24;
      o.head = 22;
      o.leftArm = isRelease ? 36 : 26;
      o.rightArm = isRelease ? 40 : 28;
      o.legs = 20;
      o.face = 28;
    } else if (activeAction === 'dash') {
      o.body = 30;
      o.spine = 28;
      o.head = 24;
      o.leftArm = 28;
      o.rightArm = 28;
      o.legs = 28;
      o.face = 30;
    } else if (activeAction === 'hurt') {
      o.body = 32;
      o.spine = 35;
      o.head = 28;
      o.leftArm = 32;
      o.rightArm = 30;
      o.legs = 26;
      o.face = 36;
    } else if (activeAction === 'death') {
      o.body = 15;
      o.spine = 16;
      o.head = 15;
      o.leftArm = 16;
      o.rightArm = 16;
      o.legs = 16;
      o.face = 22;
    } else if (activeAction === 'levelUp') {
      const isBurst = normT >= 0.16 && normT < 0.55;
      const w = isBurst ? 26 : 14;
      o.body = w;
      o.spine = w;
      o.head = w;
      o.leftArm = isBurst ? 30 : 14;
      o.rightArm = isBurst ? 34 : 14;
      o.legs = w;
      o.face = 26;
    } else if (speed > 0.04) {
      const w = THREE.MathUtils.lerp(18, 24, clamp01(speed));
      o.body = w;
      o.spine = w + 1;
      o.head = w - 2;
      o.leftArm = w + 2;
      o.rightArm = w + 2;
      o.legs = w + 2;
      o.face = 24;
    } else {
      const idleW = trailStrength > 0.2 ? 22 : 14;
      o.body = idleW;
      o.spine = 14;
      o.head = 13;
      o.leftArm = 14;
      o.rightArm = 15;
      o.legs = 15;
      o.face = 22;
    }

    if (this.hurtRecoilTimer > 0 && activeAction !== 'death') {
      o.spine = Math.max(o.spine, 36);
      o.head = Math.max(o.head, 34);
      o.leftArm = Math.max(o.leftArm, 34);
      o.face = Math.max(o.face, 36);
    }
  }

  // =========================================================================
  // IDLE POSE + CHARMING BOTW PERSONALITY FLOURISHES
  // =========================================================================
  private evaluateIdlePose(
    p: RigPose,
    elapsed: number,
    idleTime: number,
    stopSettle: number = 0
  ): void {
    const breath1 = Math.sin(elapsed * 1.95);
    const breathLag1 = Math.sin(elapsed * 1.95 - 0.35);
    const breathLag2 = Math.sin(elapsed * 1.95 - 0.70);
    const breathLag3 = Math.sin(elapsed * 1.95 - 1.05);
    const breath2 = Math.sin(elapsed * 0.78 + 0.8);
    const sway = Math.sin(elapsed * 0.96);

    // Heroic relaxed contrapposto + momentum plant-step cushion when decelerating from run
    p.pelvisOffset.x = -0.025 + sway * 0.032;
    p.pelvisOffset.y = -0.006 + breath1 * 0.010 - stopSettle * 0.045;
    p.pelvis.y = -0.14 + sway * 0.045;
    p.pelvis.z = 0.055 - sway * 0.042;

    // Cascading S-curve spine breathing wave with natural phase lag
    p.spineLower.x = 0.03 + breath1 * 0.045 + stopSettle * 0.08;
    p.spineLower.y = 0.06 - sway * 0.024;
    p.spineLower.z = -0.034 + sway * 0.028;

    p.spineUpper.x = 0.035 - breathLag1 * 0.055 + stopSettle * 0.05;
    p.spineUpper.y = 0.09 - sway * 0.030;
    p.spineUpper.z = -0.024 + sway * 0.022;

    p.chest.x = -0.025 - breathLag2 * 0.070;
    p.chest.y = 0.14 - sway * 0.025;
    p.chest.z = 0.012 + sway * 0.015;

    // Expressive natural idle head glances with subtle chin pitch/roll follow-through
    const glance = Math.sin(elapsed * 0.58) * 0.21 + Math.sin(elapsed * 1.18) * 0.07;
    p.neck.x = 0.035 + breathLag2 * 0.038;
    p.neck.y = -0.05 + glance * 0.36;
    p.head.x = -0.02 + breathLag3 * 0.045 + breath2 * 0.042 - stopSettle * 0.06;
    p.head.y = -0.08 + glance * 0.64;
    p.head.z = Math.sin(elapsed * 0.66) * 0.075 - sway * 0.03;

    // Grounded contrapposto legs + soft deceleration knee cushion
    p.leftHip.x = -0.11 - stopSettle * 0.12;
    p.leftHip.y = 0.22;
    p.leftHip.z = 0.055;
    p.leftShin.x = 0.17 + stopSettle * 0.24;
    p.leftFoot.x = -0.06 - stopSettle * 0.12;
    p.leftFoot.z = -0.045;

    p.rightHip.x = 0.05 - stopSettle * 0.11;
    p.rightHip.y = -0.12;
    p.rightHip.z = -0.045;
    p.rightShin.x = 0.06 + stopSettle * 0.22;
    p.rightFoot.x = -0.10 - stopSettle * 0.11;
    p.rightFoot.z = 0.035;

    // Relaxed shoulder & arm poise: left arm relaxed bend + counter-sway, right arm broadsword down-and-out
    p.leftShoulder.z = 0.06 + breathLag2 * 0.048;
    p.leftUpperArm.x = 0.12 + breath2 * 0.055 - breathLag2 * 0.035 + stopSettle * 0.14;
    p.leftUpperArm.z = 0.18 + breathLag2 * 0.042;
    p.leftForearm.x = -0.42 - breathLag3 * 0.075;
    p.leftHand.z = -0.08;

    p.rightShoulder.z = -0.06 - breathLag2 * 0.048;
    p.rightUpperArm.x = 0.16 + breath1 * 0.06 + stopSettle * 0.12;
    p.rightUpperArm.z = -0.24 - breath1 * 0.04;
    p.rightForearm.x = -0.34 + breath2 * 0.08;
    p.rightHand.y = 0.09;
    p.swordMount.x = Math.PI * 0.60 + breath1 * 0.05;
    p.swordMount.z = -0.18;

    // Warm friendly expression & gentle eye glances
    p.face.mouth = 'neutral';
    p.face.eyeLookX = Math.sin(elapsed * 0.78) * 0.14;
    p.face.eyeLookY = Math.sin(elapsed * 0.45) * 0.08;
    p.face.browHeight = 0.001;
    p.swordGlow = 0.28 + Math.sin(elapsed * 2.2) * 0.08;

    // Charming Idle Personality Flourishes!
    // Triggers every ~5.4s (and first time around idleTime = 1.6s so Showcase always shows soul!)
    const period = 5.4;
    const localT = (idleTime + 3.6) % period;
    const flourishDur = 2.1;
    if (localT < flourishDur) {
      const ft = localT / flourishDur;
      const env = Math.sin(ft * Math.PI); // Smooth bell envelope 0 -> 1 -> 0
      const which = Math.floor((idleTime + 3.6) / period) % 3;
      this.flourishIndex = which;

      if (which === 0) {
        // Flourish A: Playful heroic broadsword wrist-twirl lifted clearly away from hip/grass!
        p.rightShoulder.z = THREE.MathUtils.lerp(p.rightShoulder.z, -0.14, env);
        p.rightUpperArm.x = THREE.MathUtils.lerp(p.rightUpperArm.x, -0.92, env);
        p.rightUpperArm.z = THREE.MathUtils.lerp(p.rightUpperArm.z, -0.56, env);
        p.rightForearm.x = THREE.MathUtils.lerp(p.rightForearm.x, -1.08, env);
        const spinProgress = easeInOutCubic(remap(ft, 0.18, 0.78));
        p.swordMount.x = Math.PI * 0.54 + spinProgress * Math.PI * 2.0;
        p.swordMount.z = THREE.MathUtils.lerp(-0.18, -0.28, env);
        p.head.z += env * 0.09;
        p.head.y = THREE.MathUtils.lerp(p.head.y, -0.18, env);
        p.face.mouth = env > 0.3 ? 'smile' : 'neutral';
        p.face.earPerk = env * 0.55;
        p.face.browHeight = env * 0.004;
        p.swordGlow = 0.35 + env * 0.45;
      } else if (which === 1) {
        // Flourish B: Curious glance down at the glowing cyan Sheikah Slate on right hip!
        p.head.x = THREE.MathUtils.lerp(p.head.x, 0.32, env);
        p.head.y = THREE.MathUtils.lerp(p.head.y, -0.45, env);
        p.head.z = THREE.MathUtils.lerp(p.head.z, -0.14, env);
        p.chest.y = THREE.MathUtils.lerp(p.chest.y, -0.14, env);
        p.face.eyeLookX = THREE.MathUtils.lerp(p.face.eyeLookX, -0.65, env);
        p.face.eyeLookY = THREE.MathUtils.lerp(p.face.eyeLookY, -0.55, env);
        p.face.earPerk = env * 0.7;
        p.face.browHeight = env * 0.005;
        p.face.mouth = env > 0.35 ? 'smile' : 'neutral';
      } else {
        // Flourish C: Confident gaze across the Hyrule horizon as left hand rests near hip/chest!
        p.chest.x -= env * 0.07;
        p.head.x = THREE.MathUtils.lerp(p.head.x, -0.14, env);
        p.head.y = THREE.MathUtils.lerp(p.head.y, 0.28, env);
        p.leftUpperArm.x = THREE.MathUtils.lerp(p.leftUpperArm.x, -0.42, env);
        p.leftUpperArm.z = THREE.MathUtils.lerp(p.leftUpperArm.z, 0.34, env);
        p.leftForearm.x = THREE.MathUtils.lerp(p.leftForearm.x, -1.15, env);
        p.face.eyeLookX = THREE.MathUtils.lerp(p.face.eyeLookX, 0.5, env);
        p.face.mouth = env > 0.3 ? 'smile' : 'neutral';
        p.face.earPerk = env * 0.4;
      }
    }
  }

  // =========================================================================
  // ASYMMETRIC ERGONOMIC RUN & SPRINT WITH WEIGHT TRANSFER + TURN BANKING
  // =========================================================================
  private evaluateLocomotionPose(
    p: RigPose,
    phase: number,
    speed: number,
    turnRate: number,
    isSprint: boolean
  ): void {
    const sprintMix = isSprint ? clamp01((speed - 0.55) / 0.45) : 0;
    const amp = THREE.MathUtils.lerp(0.68, 1.0 + sprintMix * 0.22, speed);

    // Evaluate asymmetric human running stride for Left (phase) and Right (phase + 0.5)
    const leftLeg = sampleAsymmetricStride(phase, sprintMix);
    const rightLeg = sampleAsymmetricStride((phase + 0.5) % 1.0, sprintMix);

    p.leftHip.x = leftLeg.hipX * amp;
    p.leftShin.x = leftLeg.kneeX * (0.75 + 0.25 * amp);
    p.leftFoot.x = leftLeg.footX;
    p.leftToe.x = leftLeg.toeX;

    p.rightHip.x = rightLeg.hipX * amp;
    p.rightShin.x = rightLeg.kneeX * (0.75 + 0.25 * amp);
    p.rightFoot.x = rightLeg.footX;
    p.rightToe.x = rightLeg.toeX;

    // Slight natural outward toe turn & hip clearance
    p.leftHip.y = 0.06;
    p.rightHip.y = -0.06;

    // Double-frequency asymmetric vertical bounce (low at mid-stance absorb, high at toe-off flight!)
    const strideAngle = phase * Math.PI * 2;
    const bounceWave = -Math.cos(strideAngle * 2 - 0.45);
    const crouchBase = -0.022 - sprintMix * 0.022;
    p.pelvisOffset.y = crouchBase + bounceWave * (0.048 + sprintMix * 0.028) * speed;

    // Lateral weight shift over whichever leg is bearing weight!
    const weightSide = Math.sin(strideAngle); // + = left stance, - = right stance
    p.pelvisOffset.x = weightSide * 0.032 * speed;
    // Trendelenburg hip drop + pelvis counter-yaw
    p.pelvis.z = -weightSide * (0.055 + sprintMix * 0.025) * speed;
    p.pelvis.y = Math.cos(strideAngle) * (0.16 + sprintMix * 0.07) * speed;

    // Dynamic athletic forward lean proportional to speed & sprint
    const forwardLean = (0.28 + sprintMix * 0.26) * speed;
    p.pelvis.x = forwardLean * 0.32;
    p.spineLower.x = forwardLean * 0.42;
    p.spineUpper.x = forwardLean * 0.45;
    p.chest.x = forwardLean * 0.30 + bounceWave * 0.065 * speed;

    // Double shoulder-vs-hip counter-rotation (fluid athletic S-twist!)
    const counterYaw = -Math.cos(strideAngle) * (0.42 + sprintMix * 0.16) * speed;
    p.spineLower.y = counterYaw * 0.28;
    p.spineUpper.y = counterYaw * 0.48;
    p.chest.y = counterYaw * 0.88;

    // Dynamic banking lean into turns + lateral torso sway!
    // turnRate > 0 = turning LEFT (+X) -> bank top toward +X (bodyRot.z < 0)
    const bankAngle = THREE.MathUtils.clamp(-turnRate * (0.12 + sprintMix * 0.06), -0.34, 0.34) * speed;
    p.bodyRot.z = bankAngle;
    p.spineLower.z = -weightSide * 0.035 * speed;
    p.spineUpper.z = bankAngle * 0.38 + weightSide * 0.045 * speed;
    p.chest.z = bankAngle * 0.22 + weightSide * 0.035 * speed;
    p.pelvisOffset.x -= bankAngle * 0.08;

    // Un-frozen athletic head: ~65% pitch stabilization, subtle footfall bob, eager turn look & bank
    p.neck.x = -forwardLean * 0.52;
    p.head.x = -forwardLean * 0.45 + bounceWave * 0.045 * speed;
    p.head.y = THREE.MathUtils.clamp(turnRate * 0.18, -0.44, 0.44) - counterYaw * 0.28;
    p.head.z = -bankAngle * 0.35 + weightSide * 0.03 * speed;

    // Full athletic left arm pump + active clavicle roll/pitch
    const armPhase = Math.cos(strideAngle); // + when left leg is back (so left arm drives forward!)
    const armDrive01 = armPhase * 0.5 + 0.5;
    p.leftShoulder.x = -armPhase * 0.08 * speed;
    p.leftShoulder.y = armPhase * 0.20 * speed;
    p.leftShoulder.z = 0.05 + armPhase * 0.07 * speed + bankAngle * 0.12;
    p.leftUpperArm.x = THREE.MathUtils.lerp(0.82, -1.12, armDrive01) * speed;
    p.leftUpperArm.z = 0.18 + sprintMix * 0.08 + Math.abs(turnRate) * 0.04 * speed + Math.max(0, -bankAngle) * 0.20;
    p.leftForearm.x = THREE.MathUtils.lerp(-0.45, -1.38, armDrive01) - sprintMix * 0.10;
    p.leftHand.x = 0.08;

    // Expressive right sword arm run: broader trailing carry + dynamic elbow flex + blade carry bounce
    const rightSwing = -armPhase;
    const rightDrive01 = rightSwing * 0.5 + 0.5;
    p.rightShoulder.x = rightSwing * 0.07 * speed;
    p.rightShoulder.y = rightSwing * 0.16 * speed;
    p.rightShoulder.z = -0.06 - rightSwing * 0.07 * speed + bankAngle * 0.12;
    p.rightUpperArm.x = THREE.MathUtils.lerp(0.88, 0.24, rightDrive01) * (0.45 + 0.55 * speed);
    p.rightUpperArm.z = -0.34 - sprintMix * 0.14 - Math.abs(bankAngle) * 0.18;
    p.rightForearm.x = THREE.MathUtils.lerp(-0.28, -0.72, rightDrive01);
    p.rightHand.y = 0.14;
    // Angle blade backward-outward safely clear of legs & tunic with rhythmic carry bounce!
    p.swordMount.x = Math.PI * (0.64 + sprintMix * 0.10) + bounceWave * 0.09 * speed - rightSwing * 0.08 * speed;
    p.swordMount.z = -0.24 - rightSwing * 0.06 * speed;

    // Determined athletic facial expression
    p.face.eyeSquint = 0.14 + sprintMix * 0.22;
    p.face.browLeftTilt = 0.12 + sprintMix * 0.14;
    p.face.browRightTilt = 0.12 + sprintMix * 0.14;
    p.face.eyeLookX = THREE.MathUtils.clamp(turnRate * 0.22, -0.65, 0.65);
    p.face.mouth = sprintMix > 0.4 ? 'fierce' : 'neutral';
    p.face.earPerk = sprintMix * 0.25;
  }

  // =========================================================================
  // SLASH 1 — 4-BEAT FOREHAND DIAGONAL CLEAVE (0.44s: COIL -> WHIP -> HOLD -> SETTLE)
  // =========================================================================
  private evaluateSlash1Pose(p: RigPose, t: number, elapsed: number): void {
    p.swordInHand = true;
    p.swordGlow = 0.94;
    p.face.eyeSquint = 0.48;
    p.face.browLeftTilt = 0.36;
    p.face.browRightTilt = 0.36;
    p.face.browHeight = -0.004;
    p.face.mouth = t > 0.22 && t < 0.62 ? 'shout' : 'fierce';

    if (t < 0.22) {
      // Beat 1 (0.00..0.22): Deep coiled anticipation — zero premature windup trail!
      const u = easeOutCubic(t / 0.22);
      p.bodyOffset.z = -0.04 * u;
      p.pelvis.y = -0.26 * u;
      p.pelvisOffset.y = -0.016 * u;
      p.leftHip.x = -0.10 * u;
      p.leftShin.x = 0.14 * u;
      p.rightHip.x = 0.08 * u;
      p.rightShin.x = 0.10 * u;

      p.spineLower.x = -0.08 * u;
      p.spineLower.y = -0.32 * u;
      p.spineUpper.x = -0.14 * u;
      p.spineUpper.y = -0.46 * u;
      p.spineUpper.z = -0.14 * u;
      p.chest.x = -0.22 * u;
      p.chest.y = -0.64 * u;
      p.chest.z = -0.20 * u;
      p.head.x = 0.16 * u;
      p.head.y = 0.99 * u;
      p.head.z = 0.14 * u;

      p.rightShoulder.z = -0.22 * u;
      p.rightUpperArm.x = -2.35 * u;
      p.rightUpperArm.y = -0.38 * u;
      p.rightUpperArm.z = -0.68 * u;
      p.rightForearm.x = -0.84 * u;
      p.swordMount.x = Math.PI * 0.62;
      p.swordMount.z = -0.22;

      p.leftShoulder.y = -0.24 * u;
      p.leftShoulder.z = 0.08 * u;
      p.leftUpperArm.x = -1.05 * u;
      p.leftUpperArm.y = 0.55 * u;
      p.leftUpperArm.z = -0.22 * u;
      p.leftForearm.x = -1.25 * u;
      p.trailStrength = 0;
    } else if (t < 0.36) {
      // Beat 2 (0.22..0.36): Ultra-fast whip strike across body!
      const u = easeOutCubic((t - 0.22) / 0.14);
      const arcMid = Math.sin(u * Math.PI);
      p.bodyOffset.z = THREE.MathUtils.lerp(-0.04, 0.12, u);
      p.pelvis.y = THREE.MathUtils.lerp(-0.26, 0.34, u);
      p.pelvisOffset.y = THREE.MathUtils.lerp(-0.016, -0.028, u);
      p.leftHip.x = THREE.MathUtils.lerp(-0.10, -0.22, u);
      p.leftShin.x = THREE.MathUtils.lerp(0.14, 0.22, u);
      p.rightHip.x = THREE.MathUtils.lerp(0.08, 0.18, u);
      p.rightShin.x = THREE.MathUtils.lerp(0.10, 0.16, u);

      p.spineLower.x = THREE.MathUtils.lerp(-0.08, 0.14, u);
      p.spineLower.y = THREE.MathUtils.lerp(-0.32, 0.34, u);
      p.spineUpper.x = THREE.MathUtils.lerp(-0.14, 0.22, u);
      p.spineUpper.y = THREE.MathUtils.lerp(-0.46, 0.48, u);
      p.spineUpper.z = THREE.MathUtils.lerp(-0.14, 0.14, u);
      p.chest.x = THREE.MathUtils.lerp(-0.22, 0.34, u);
      p.chest.y = THREE.MathUtils.lerp(-0.64, 0.64, u);
      p.chest.z = THREE.MathUtils.lerp(-0.20, 0.20, u);
      p.head.x = THREE.MathUtils.lerp(0.16, -0.26, u);
      p.head.y = THREE.MathUtils.lerp(0.99, -1.02, u);
      p.head.z = THREE.MathUtils.lerp(0.14, -0.18, u);

      p.rightShoulder.z = THREE.MathUtils.lerp(-0.22, 0.10, u);
      p.rightUpperArm.x = THREE.MathUtils.lerp(-2.35, -0.72, u) - arcMid * 0.46;
      p.rightUpperArm.y = THREE.MathUtils.lerp(-0.38, 0.38, u);
      p.rightUpperArm.z = THREE.MathUtils.lerp(-0.68, 0.32, u);
      p.rightForearm.x = THREE.MathUtils.lerp(-0.84, -0.20, u);
      p.swordMount.x = Math.PI * (0.62 + 0.20 * u);
      p.swordMount.z = THREE.MathUtils.lerp(-0.22, 0.24, u);

      p.leftShoulder.y = THREE.MathUtils.lerp(-0.24, 0.32, u);
      p.leftShoulder.z = THREE.MathUtils.lerp(0.08, 0.18, u);
      p.leftUpperArm.x = THREE.MathUtils.lerp(-1.05, 0.88, u);
      p.leftUpperArm.y = THREE.MathUtils.lerp(0.55, -0.35, u);
      p.leftUpperArm.z = THREE.MathUtils.lerp(-0.22, 0.72, u);
      p.leftForearm.x = THREE.MathUtils.lerp(-1.25, -0.32, u);
      p.trailStrength = 1.0;
    } else if (t < 0.46) {
      // Beat 3 (0.36..0.46): Contact hold beat (locked extension + subtle micro-shudder ±0.014 rad)
      const shudder = Math.sin(elapsed * 95) * 0.014;
      p.bodyOffset.z = 0.12;
      p.pelvis.y = 0.34;
      p.pelvisOffset.y = -0.028;
      p.leftHip.x = -0.22;
      p.leftShin.x = 0.22;
      p.rightHip.x = 0.18;
      p.rightShin.x = 0.16;

      p.spineLower.x = 0.14;
      p.spineLower.y = 0.34;
      p.spineUpper.x = 0.22;
      p.spineUpper.y = 0.48;
      p.spineUpper.z = 0.14;
      p.chest.x = 0.34;
      p.chest.y = 0.64 + shudder;
      p.chest.z = 0.20;
      p.head.x = -0.26;
      p.head.y = -1.02;
      p.head.z = -0.18;

      p.rightShoulder.z = 0.10;
      p.rightUpperArm.x = -0.72 + shudder;
      p.rightUpperArm.y = 0.38;
      p.rightUpperArm.z = 0.32;
      p.rightForearm.x = -0.20 - shudder;
      p.swordMount.x = Math.PI * 0.82;
      p.swordMount.z = 0.24 + shudder;

      p.leftShoulder.y = 0.32;
      p.leftShoulder.z = 0.18;
      p.leftUpperArm.x = 0.88;
      p.leftUpperArm.y = -0.35;
      p.leftUpperArm.z = 0.72;
      p.leftForearm.x = -0.32;
      p.trailStrength = 0.92;
    } else {
      // Beat 4 (0.46..1.00): Overshoot past end-angle (+0.16 rad) + clean settle clear of waist!
      const u = easeInOutCubic((t - 0.46) / 0.54);
      const overshoot = Math.sin(clamp01((t - 0.46) / 0.18) * Math.PI) * 0.16;
      p.bodyOffset.z = THREE.MathUtils.lerp(0.12, 0, u);
      p.pelvis.y = THREE.MathUtils.lerp(0.34, 0, u);
      p.pelvisOffset.y = THREE.MathUtils.lerp(-0.028, 0, u);
      p.leftHip.x = THREE.MathUtils.lerp(-0.22, 0, u);
      p.leftShin.x = THREE.MathUtils.lerp(0.22, 0, u);
      p.rightHip.x = THREE.MathUtils.lerp(0.18, 0, u);
      p.rightShin.x = THREE.MathUtils.lerp(0.16, 0, u);

      p.spineLower.x = THREE.MathUtils.lerp(0.14, 0.02, u);
      p.spineLower.y = THREE.MathUtils.lerp(0.34, 0.04, u);
      p.spineUpper.x = THREE.MathUtils.lerp(0.22, 0.03, u);
      p.spineUpper.y = THREE.MathUtils.lerp(0.48, 0.06, u);
      p.spineUpper.z = THREE.MathUtils.lerp(0.14, 0, u);
      p.chest.x = THREE.MathUtils.lerp(0.34, 0.02, u);
      p.chest.y = THREE.MathUtils.lerp(0.64, 0.12, u) + overshoot * 0.5;
      p.chest.z = THREE.MathUtils.lerp(0.20, 0, u);
      p.head.x = THREE.MathUtils.lerp(-0.26, -0.02, u);
      p.head.y = THREE.MathUtils.lerp(-1.02, -0.08, u);
      p.head.z = THREE.MathUtils.lerp(-0.18, 0, u);

      p.rightShoulder.z = THREE.MathUtils.lerp(0.10, -0.04, u);
      p.rightUpperArm.x = THREE.MathUtils.lerp(-0.72, 0.12, u) - overshoot;
      p.rightUpperArm.y = THREE.MathUtils.lerp(0.38, 0.0, u);
      p.rightUpperArm.z = THREE.MathUtils.lerp(0.32, -0.24, u) + overshoot * 0.4;
      p.rightForearm.x = THREE.MathUtils.lerp(-0.20, -0.38, u);
      // Keep blade outward/forward while returning so slash1->slash2 never clips waist/scabbard
      p.swordMount.x = Math.PI * THREE.MathUtils.lerp(0.82, 0.58, u);
      p.swordMount.z = THREE.MathUtils.lerp(0.24, -0.18, u);

      p.leftShoulder.y = THREE.MathUtils.lerp(0.32, 0, u);
      p.leftShoulder.z = THREE.MathUtils.lerp(0.18, 0.06, u);
      p.leftUpperArm.x = THREE.MathUtils.lerp(0.88, 0.12, u);
      p.leftUpperArm.y = THREE.MathUtils.lerp(-0.35, 0, u);
      p.leftUpperArm.z = THREE.MathUtils.lerp(0.72, 0.18, u);
      p.leftForearm.x = THREE.MathUtils.lerp(-0.32, -0.42, u);
      p.trailStrength = Math.max(0, 0.85 * (1 - u * 2.8));
    }
  }

  // =========================================================================
  // SLASH 2 — 4-BEAT RISING BACKHAND CROSS-SWEEP (0.44s: COIL -> WHIP -> HOLD -> SETTLE)
  // =========================================================================
  private evaluateSlash2Pose(p: RigPose, t: number, elapsed: number): void {
    p.swordInHand = true;
    p.swordGlow = 0.96;
    p.face.eyeSquint = 0.52;
    p.face.browLeftTilt = 0.36;
    p.face.browRightTilt = 0.36;
    p.face.browHeight = -0.004;
    p.face.mouth = t > 0.22 && t < 0.62 ? 'shout' : 'fierce';

    if (t < 0.22) {
      // Beat 1 (0.00..0.22): Low-left forward coil clear of waist/hip — zero windup trail!
      const u = easeOutCubic(t / 0.22);
      p.bodyOffset.z = -0.03 * u;
      p.pelvis.y = 0.26 * u;
      p.pelvisOffset.y = -0.020 * u;
      p.leftHip.x = -0.14 * u;
      p.leftShin.x = 0.16 * u;
      p.rightHip.x = 0.10 * u;
      p.rightShin.x = 0.12 * u;

      p.spineLower.x = 0.10 * u;
      p.spineLower.y = 0.32 * u;
      p.spineUpper.x = 0.18 * u;
      p.spineUpper.y = 0.46 * u;
      p.spineUpper.z = 0.14 * u;
      p.chest.x = 0.32 * u;
      p.chest.y = 0.64 * u;
      p.chest.z = 0.20 * u;
      p.head.x = -0.24 * u;
      p.head.y = -0.99 * u;
      p.head.z = -0.16 * u;

      p.rightUpperArm.x = -0.76 * u;
      p.rightUpperArm.y = 0.36 * u;
      p.rightUpperArm.z = 0.34 * u;
      p.rightForearm.x = -0.42 * u;
      p.swordMount.x = Math.PI * 0.74;
      p.swordMount.z = 0.28;

      p.leftShoulder.y = 0.24 * u;
      p.leftShoulder.z = 0.14 * u;
      p.leftUpperArm.x = 0.68 * u;
      p.leftUpperArm.y = -0.24 * u;
      p.leftUpperArm.z = 0.58 * u;
      p.leftForearm.x = -0.45 * u;
      p.trailStrength = 0;
    } else if (t < 0.36) {
      // Beat 2 (0.22..0.36): Rising explosive backhand diagonal sweep clear of head!
      const u = easeOutCubic((t - 0.22) / 0.14);
      const arcMid = Math.sin(u * Math.PI);
      p.bodyOffset.z = THREE.MathUtils.lerp(-0.03, 0.12, u);
      p.pelvis.y = THREE.MathUtils.lerp(0.26, -0.34, u);
      p.pelvisOffset.y = THREE.MathUtils.lerp(-0.020, -0.028, u);
      p.leftHip.x = THREE.MathUtils.lerp(-0.14, 0.12, u);
      p.leftShin.x = THREE.MathUtils.lerp(0.16, 0.12, u);
      p.rightHip.x = THREE.MathUtils.lerp(0.10, -0.20, u);
      p.rightShin.x = THREE.MathUtils.lerp(0.12, 0.20, u);

      p.spineLower.x = THREE.MathUtils.lerp(0.10, -0.10, u);
      p.spineLower.y = THREE.MathUtils.lerp(0.32, -0.34, u);
      p.spineUpper.x = THREE.MathUtils.lerp(0.18, -0.16, u);
      p.spineUpper.y = THREE.MathUtils.lerp(0.46, -0.48, u);
      p.spineUpper.z = THREE.MathUtils.lerp(0.14, -0.14, u);
      p.chest.x = THREE.MathUtils.lerp(0.32, -0.22, u);
      p.chest.y = THREE.MathUtils.lerp(0.64, -0.64, u);
      p.chest.z = THREE.MathUtils.lerp(0.20, -0.20, u);
      p.head.x = THREE.MathUtils.lerp(-0.24, 0.18, u);
      p.head.y = THREE.MathUtils.lerp(-0.99, 1.02, u);
      p.head.z = THREE.MathUtils.lerp(-0.16, 0.18, u);

      p.rightShoulder.z = THREE.MathUtils.lerp(0.08, -0.26, u);
      p.rightUpperArm.x = THREE.MathUtils.lerp(-0.76, -1.96, u) - arcMid * 0.28;
      p.rightUpperArm.y = THREE.MathUtils.lerp(0.36, -0.56, u);
      p.rightUpperArm.z = THREE.MathUtils.lerp(0.34, -1.08, u);
      p.rightForearm.x = THREE.MathUtils.lerp(-0.42, -0.18, u);
      p.swordMount.x = Math.PI * (0.74 + 0.14 * u);
      p.swordMount.z = THREE.MathUtils.lerp(0.28, -0.46, u);

      p.leftShoulder.y = THREE.MathUtils.lerp(0.24, -0.30, u);
      p.leftShoulder.z = THREE.MathUtils.lerp(0.14, 0.08, u);
      p.leftUpperArm.x = THREE.MathUtils.lerp(0.68, -0.92, u);
      p.leftUpperArm.y = THREE.MathUtils.lerp(-0.24, 0.42, u);
      p.leftUpperArm.z = THREE.MathUtils.lerp(0.58, 0.36, u);
      p.leftForearm.x = THREE.MathUtils.lerp(-0.45, -1.05, u);
      p.trailStrength = 1.0;
    } else if (t < 0.46) {
      // Beat 3 (0.36..0.46): Contact hold beat + micro-shudder ±0.014 rad
      const shudder = Math.sin(elapsed * 95) * 0.014;
      p.bodyOffset.z = 0.12;
      p.pelvis.y = -0.34;
      p.pelvisOffset.y = -0.028;
      p.leftHip.x = 0.12;
      p.leftShin.x = 0.12;
      p.rightHip.x = -0.20;
      p.rightShin.x = 0.20;
      p.spineLower.x = -0.10;
      p.spineLower.y = -0.34;
      p.spineUpper.x = -0.16;
      p.spineUpper.y = -0.48;
      p.spineUpper.z = -0.14;
      p.chest.x = -0.22;
      p.chest.y = -0.64 + shudder;
      p.chest.z = -0.20;
      p.head.x = 0.18;
      p.head.y = 1.02;
      p.head.z = 0.18;

      p.rightShoulder.z = -0.26;
      p.rightUpperArm.x = -1.96 + shudder;
      p.rightUpperArm.y = -0.56;
      p.rightUpperArm.z = -1.08;
      p.rightForearm.x = -0.18 - shudder;
      p.swordMount.x = Math.PI * 0.88;
      p.swordMount.z = -0.46 + shudder;

      p.leftShoulder.y = -0.30;
      p.leftShoulder.z = 0.08;
      p.leftUpperArm.x = -0.92;
      p.leftUpperArm.y = 0.42;
      p.leftUpperArm.z = 0.36;
      p.leftForearm.x = -1.05;
      p.trailStrength = 0.92;
    } else {
      // Beat 4 (0.46..1.00): Overshoot past high-right + wide outward settle clear of face/head!
      const u = easeInOutCubic((t - 0.46) / 0.54);
      const overshoot = Math.sin(clamp01((t - 0.46) / 0.18) * Math.PI) * 0.15;
      const wideSweep = Math.sin(u * Math.PI);
      p.bodyOffset.z = THREE.MathUtils.lerp(0.12, 0, u);
      p.pelvis.y = THREE.MathUtils.lerp(-0.34, 0, u);
      p.pelvisOffset.y = THREE.MathUtils.lerp(-0.028, 0, u);
      p.leftHip.x = THREE.MathUtils.lerp(0.12, 0, u);
      p.leftShin.x = THREE.MathUtils.lerp(0.12, 0, u);
      p.rightHip.x = THREE.MathUtils.lerp(-0.20, 0, u);
      p.rightShin.x = THREE.MathUtils.lerp(0.20, 0, u);
      p.spineLower.x = THREE.MathUtils.lerp(-0.10, 0.02, u);
      p.spineLower.y = THREE.MathUtils.lerp(-0.34, 0.04, u);
      p.spineUpper.x = THREE.MathUtils.lerp(-0.16, 0.03, u);
      p.spineUpper.y = THREE.MathUtils.lerp(-0.48, 0.06, u);
      p.spineUpper.z = THREE.MathUtils.lerp(-0.14, 0, u);
      p.chest.x = THREE.MathUtils.lerp(-0.22, 0.02, u);
      p.chest.y = THREE.MathUtils.lerp(-0.64, 0.12, u) - overshoot * 0.45;
      p.chest.z = THREE.MathUtils.lerp(-0.20, 0, u);
      p.head.x = THREE.MathUtils.lerp(0.18, -0.02, u);
      p.head.y = THREE.MathUtils.lerp(1.02, -0.08, u);
      p.head.z = THREE.MathUtils.lerp(0.18, 0, u);

      p.rightShoulder.z = THREE.MathUtils.lerp(-0.26, -0.04, u);
      p.rightUpperArm.x = THREE.MathUtils.lerp(-1.96, 0.12, u) - overshoot;
      p.rightUpperArm.y = THREE.MathUtils.lerp(-0.56, 0, u);
      p.rightUpperArm.z = THREE.MathUtils.lerp(-1.08, -0.24, u) - wideSweep * 0.44;
      p.rightForearm.x = THREE.MathUtils.lerp(-0.18, -0.38, u);
      p.swordMount.x = Math.PI * THREE.MathUtils.lerp(0.88, 0.56, u);
      p.swordMount.z = THREE.MathUtils.lerp(-0.46, -0.20, u) - wideSweep * 0.34;

      p.leftShoulder.y = THREE.MathUtils.lerp(-0.30, 0, u);
      p.leftShoulder.z = THREE.MathUtils.lerp(0.08, 0.06, u);
      p.leftUpperArm.x = THREE.MathUtils.lerp(-0.92, 0.12, u);
      p.leftUpperArm.y = THREE.MathUtils.lerp(0.42, 0, u);
      p.leftUpperArm.z = THREE.MathUtils.lerp(0.36, 0.18, u);
      p.leftForearm.x = THREE.MathUtils.lerp(-1.05, -0.42, u);
      p.trailStrength = Math.max(0, 0.85 * (1 - u * 2.8));
    }
  }

  // =========================================================================
  // SPIN ATTACK — 4-BEAT COIL -> 360° CYCLONE -> OVERSHOOT 380° -> SETTLE (0.68s)
  // =========================================================================
  private evaluateSpinAttackPose(p: RigPose, t: number, elapsed: number): void {
    p.swordInHand = true;
    p.swordGlow = 1.0;
    p.face.eyeSquint = 0.62;
    p.face.browLeftTilt = 0.42;
    p.face.browRightTilt = 0.42;
    p.face.browHeight = -0.005;
    p.face.mouth = t > 0.22 && t < 0.72 ? 'shout' : 'fierce';

    if (t < 0.24) {
      // Beat 1 (0.00..0.24): Deep coiled Zelda charge crouch (zero windup trail!)
      const u = easeOutCubic(t / 0.24);
      p.pelvisOffset.y = -0.24 * u;
      p.pelvis.x = 0.24 * u;
      p.pelvis.y = -0.46 * u;
      p.spineLower.x = 0.18 * u;
      p.spineUpper.x = 0.18 * u;
      p.chest.y = -0.70 * u;
      p.head.y = 0.78 * u;
      p.head.x = -0.26 * u;

      p.leftHip.x = -0.78 * u;
      p.leftHip.z = 0.18 * u;
      p.leftShin.x = 1.15 * u;
      p.leftFoot.x = -0.38 * u;

      p.rightHip.x = -0.48 * u;
      p.rightHip.z = -0.18 * u;
      p.rightShin.x = 0.92 * u;
      p.rightFoot.x = -0.44 * u;

      p.rightUpperArm.x = 0.58 * u;
      p.rightUpperArm.z = -0.98 * u;
      p.rightForearm.x = -0.68 * u;
      p.swordMount.x = Math.PI * 0.78;
      p.swordMount.z = -0.32;

      p.leftUpperArm.x = -0.92 * u;
      p.leftUpperArm.z = -0.25 * u;
      p.leftForearm.x = -1.15 * u;
      p.trailStrength = 0;
    } else if (t < 0.56) {
      // Beat 2 & 3 (0.24..0.56): Explosive 360° cyclone + brief contact hold (0.48..0.56)
      const spinU = clamp01((t - 0.24) / 0.24);
      const easedSpin = easeOutCubic(spinU);
      const lift = Math.sin(clamp01((t - 0.24) / 0.32) * Math.PI);
      const isHold = t >= 0.48;
      const shudder = isHold ? Math.sin(elapsed * 95) * 0.014 : 0;

      p.bodyRot.y = easedSpin * Math.PI * 2.0; // Full 360° cyclone!
      p.bodyRot.x = 0.16 * lift;
      p.bodyOffset.y = 0.12 * lift;

      p.pelvisOffset.y = THREE.MathUtils.lerp(-0.24, -0.09, lift);
      p.chest.x = 0.16;
      p.chest.y = 0.35 + shudder;
      p.head.y = -0.22;

      p.leftHip.x = -0.42 - lift * 0.22;
      p.leftShin.x = 0.72 + lift * 0.28;
      p.leftFoot.x = 0.22 * lift;

      p.rightHip.x = 0.25 * lift - 0.15;
      p.rightShin.x = 0.55 + lift * 0.32;
      p.rightFoot.x = 0.25 * lift;

      p.rightUpperArm.x = -1.48 + shudder;
      p.rightUpperArm.z = -0.92;
      p.rightForearm.x = -0.12 - shudder;
      p.swordMount.x = Math.PI * 0.88;
      p.swordMount.z = -0.12;

      p.leftUpperArm.x = -0.45;
      p.leftUpperArm.z = 1.18;
      p.leftForearm.x = -0.32;
      p.trailStrength = 1.0;
    } else {
      // Beat 4 (0.56..1.00): Overshoot to ~380° damped back to 360° + springy landing absorb
      const u = easeOutCubic((t - 0.56) / 0.44);
      const overYaw = Math.sin(u * Math.PI) * (20 * (Math.PI / 180)) * (1 - u * 0.35);
      const absorb = Math.sin(u * Math.PI);

      p.bodyRot.y = Math.PI * 2.0 + overYaw;
      p.pelvisOffset.y = -0.15 * absorb;
      p.chest.y = THREE.MathUtils.lerp(0.35, 0.12, u);
      p.head.y = THREE.MathUtils.lerp(-0.22, -0.08, u);

      p.leftHip.x = -0.48 * absorb - 0.1 * u;
      p.leftShin.x = 0.85 * absorb + 0.14 * u;
      p.leftFoot.x = -0.34 * absorb;

      p.rightHip.x = -0.35 * absorb + 0.04 * u;
      p.rightShin.x = 0.72 * absorb + 0.06 * u;
      p.rightFoot.x = -0.32 * absorb;

      p.rightUpperArm.x = THREE.MathUtils.lerp(-1.48, 0.14, u);
      p.rightUpperArm.z = THREE.MathUtils.lerp(-0.92, -0.22, u);
      p.rightForearm.x = THREE.MathUtils.lerp(-0.12, -0.44, u);
      p.swordMount.x = Math.PI * THREE.MathUtils.lerp(0.88, 0.54, u);

      p.leftUpperArm.x = THREE.MathUtils.lerp(-0.45, 0.08, u);
      p.leftUpperArm.z = THREE.MathUtils.lerp(1.18, 0.16, u);
      p.leftForearm.x = THREE.MathUtils.lerp(-0.32, -0.34, u);
      p.trailStrength = Math.max(0, 1 - u * 2.6);
    }
  }

  // =========================================================================
  // DASH — ANTICIPATION SQUASH -> AERODYNAMIC WIND-STEP LUNGE -> LANDING
  // =========================================================================
  private evaluateDashPose(p: RigPose, t: number): void {
    p.swordInHand = true;
    p.swordGlow = 0.95;
    p.face.eyeSquint = 0.52;
    p.face.browLeftTilt = 0.34;
    p.face.browRightTilt = 0.34;
    p.face.mouth = 'fierce';

    if (t < 0.15) {
      // Crisp squash anticipation crouch
      const u = easeOutCubic(t / 0.15);
      p.pelvisOffset.y = -0.16 * u;
      p.spineLower.x = 0.22 * u;
      p.spineUpper.x = 0.22 * u;
      p.head.x = -0.28 * u;

      p.leftHip.x = -0.68 * u;
      p.leftShin.x = 1.06 * u;
      p.leftFoot.x = -0.35 * u;

      p.rightHip.x = -0.54 * u;
      p.rightShin.x = 0.92 * u;
      p.rightFoot.x = -0.35 * u;

      p.leftUpperArm.x = 0.38 * u;
      p.rightUpperArm.x = 0.48 * u;
      p.rightUpperArm.z = -0.30 * u;
      p.swordMount.x = Math.PI * 0.64;
    } else if (t < 0.74) {
      // Explosive aerodynamic wind-step lunge (clean forward drive, zero overhead arm spike!)
      const u = (t - 0.15) / 0.59;
      const lungeEnv = Math.sin(u * Math.PI);
      const easeIn = easeOutCubic(Math.min(1, u * 3.2));
      p.bodyOffset.y = 0.065 * lungeEnv;
      p.bodyRot.x = 0.38 * easeIn;
      p.pelvisOffset.y = -0.05;
      p.pelvis.y = 0.16 * easeIn;
      p.spineLower.x = 0.14;
      p.spineUpper.x = 0.16;
      p.chest.y = -0.22 * easeIn;
      p.neck.x = -0.28 * easeIn;
      p.head.x = -0.32 * easeIn;
      p.head.y = 0.10 * easeIn;

      // Dynamic tucked air-stride: left knee drives forward, right leg streaks back
      p.leftHip.x = THREE.MathUtils.lerp(-0.68, -0.96, easeIn);
      p.leftShin.x = THREE.MathUtils.lerp(1.06, 1.18, easeIn);
      p.leftFoot.x = 0.30 * easeIn;

      p.rightHip.x = THREE.MathUtils.lerp(-0.54, 0.58, easeIn);
      p.rightShin.x = 0.46;
      p.rightFoot.x = 0.42 * easeIn;

      // Left arm drives forward at chest height, right sword arm sweeps sleekly back
      p.leftUpperArm.x = THREE.MathUtils.lerp(0.38, -0.84, easeIn);
      p.leftUpperArm.z = 0.22;
      p.leftForearm.x = -0.78;

      p.rightUpperArm.x = THREE.MathUtils.lerp(0.48, 0.98, easeIn);
      p.rightUpperArm.z = -0.38;
      p.rightForearm.x = -0.26;
      p.swordMount.x = Math.PI * 0.76;
      p.swordMount.z = -0.18;
      p.trailStrength = 0.72;
    } else {
      // Springy knee-absorbing landing recovery
      const u = easeOutCubic((t - 0.74) / 0.26);
      const absorb = Math.sin(u * Math.PI);
      p.bodyRot.x = THREE.MathUtils.lerp(0.38, 0, u);
      p.pelvisOffset.y = -0.13 * absorb;
      p.spineLower.x = THREE.MathUtils.lerp(0.14, 0.04, u);
      p.spineUpper.x = THREE.MathUtils.lerp(0.16, 0.04, u);
      p.head.x = THREE.MathUtils.lerp(-0.32, -0.04, u);

      p.leftHip.x = THREE.MathUtils.lerp(-0.96, -0.14, u);
      p.leftShin.x = THREE.MathUtils.lerp(1.18, 0.25, u) + absorb * 0.35;
      p.leftFoot.x = -0.28 * absorb;

      p.rightHip.x = THREE.MathUtils.lerp(0.58, 0.06, u);
      p.rightShin.x = THREE.MathUtils.lerp(0.46, 0.12, u) + absorb * 0.3;
      p.rightFoot.x = -0.22 * absorb;

      p.leftUpperArm.x = THREE.MathUtils.lerp(-0.84, 0.08, u);
      p.leftForearm.x = THREE.MathUtils.lerp(-0.78, -0.34, u);
      p.rightUpperArm.x = THREE.MathUtils.lerp(0.98, 0.14, u);
      p.rightUpperArm.z = THREE.MathUtils.lerp(-0.38, -0.22, u);
      p.swordMount.x = Math.PI * THREE.MathUtils.lerp(0.76, 0.54, u);
      p.trailStrength = Math.max(0, 0.5 * (1 - u));
    }
  }

  // =========================================================================
  // BOW SHOT — 4-BEAT ARCHER STANCE (0.58s: DRAW -> HOLD -> RELEASE -> SETTLE)
  // =========================================================================
  private evaluateBowShotPose(p: RigPose, t: number): void {
    p.swordInHand = t > 0.86;
    p.face.eyeSquint = 0.52;
    p.face.browLeftTilt = 0.28;
    p.face.browRightTilt = 0.32;
    p.face.browHeight = -0.003;
    p.face.mouth = 'fierce';

    if (t < 0.30) {
      // Beat 1 (0.00..0.30): Smooth draw anticipation with open side-stance clear of face
      const u = easeOutCubic(t / 0.30);
      p.spineLower.y = -0.20 * u;
      p.spineUpper.y = -0.34 * u;
      p.chest.y = -0.48 * u;
      p.neck.y = 0.36 * u;
      p.head.y = 0.66 * u;
      p.head.z = -0.06 * u;

      p.leftShoulder.z = 0.08 * u;
      p.leftUpperArm.x = 0.08 * u;
      p.leftUpperArm.y = 0.06 * u;
      p.leftUpperArm.z = 1.40 * u;
      p.leftForearm.x = -0.08 * u;
      p.leftHand.y = Math.PI * 0.5 * u;

      p.rightShoulder.z = -0.14 * u;
      p.rightUpperArm.x = -0.20 * u;
      p.rightUpperArm.y = 0.44 * u;
      p.rightUpperArm.z = -1.42 * u;
      p.rightForearm.x = -1.88 * u;

      p.bowAmount = smoothstep01(t, 0.0, 0.16);
      p.bowDrawPull = easeInOutCubic(remap(t, 0.06, 0.30));
    } else if (t < 0.46) {
      // Beat 2 (0.30..0.46): Taut aim hold
      const tremor = Math.sin(t * 75) * 0.010;
      p.spineLower.y = -0.20;
      p.spineUpper.y = -0.34;
      p.chest.y = -0.48;
      p.neck.y = 0.36;
      p.head.y = 0.66;
      p.head.z = -0.06;

      p.leftShoulder.z = 0.08;
      p.leftUpperArm.x = 0.08 + tremor;
      p.leftUpperArm.y = 0.06;
      p.leftUpperArm.z = 1.40;
      p.leftForearm.x = -0.08;
      p.leftHand.y = Math.PI * 0.5;

      p.rightShoulder.z = -0.16;
      p.rightUpperArm.x = -0.20;
      p.rightUpperArm.y = 0.42;
      p.rightUpperArm.z = -1.46;
      p.rightForearm.x = -1.94;

      p.bowAmount = 1.0;
      p.bowDrawPull = 1.0;
    } else if (t < 0.60) {
      // Beat 3 (0.46..0.60): Crisp release kick
      const u = easeOutCubic((t - 0.46) / 0.14);
      p.spineLower.y = -0.20;
      p.spineUpper.y = -0.34;
      p.chest.y = -0.48 - u * 0.12;
      p.neck.y = 0.36;
      p.head.y = 0.68;
      p.head.z = -0.06;

      p.leftShoulder.z = 0.08 + u * 0.09;
      p.leftUpperArm.x = 0.08 - u * 0.08;
      p.leftUpperArm.y = 0.06;
      p.leftUpperArm.z = 1.40 + u * 0.18;
      p.leftForearm.x = -0.10;
      p.leftHand.y = Math.PI * 0.5;

      p.rightShoulder.z = -0.16;
      p.rightUpperArm.x = -0.20;
      p.rightUpperArm.y = 0.42 - u * 0.58;
      p.rightUpperArm.z = -1.46;
      p.rightForearm.x = -1.94 + u * 0.68;

      p.bowAmount = 1.0;
      p.bowDrawPull = Math.max(0, 1 - u * 5.0);
    } else {
      // Beat 4 (0.60..1.00): Overshoot & settle back to broadsword guard
      const u = easeInOutCubic((t - 0.60) / 0.40);
      p.spineLower.y = THREE.MathUtils.lerp(-0.20, 0, u);
      p.spineUpper.y = THREE.MathUtils.lerp(-0.34, 0, u);
      p.chest.y = THREE.MathUtils.lerp(-0.60, 0.12, u);
      p.neck.y = THREE.MathUtils.lerp(0.36, 0, u);
      p.head.y = THREE.MathUtils.lerp(0.68, -0.08, u);
      p.head.z = THREE.MathUtils.lerp(-0.06, 0, u);

      p.leftUpperArm.x = THREE.MathUtils.lerp(0.0, 0.08, u);
      p.leftUpperArm.y = THREE.MathUtils.lerp(0.06, 0, u);
      p.leftUpperArm.z = THREE.MathUtils.lerp(1.58, 0.16, u);
      p.leftForearm.x = THREE.MathUtils.lerp(-0.10, -0.34, u);
      p.leftHand.y = THREE.MathUtils.lerp(Math.PI * 0.5, 0, u);

      p.rightUpperArm.x = THREE.MathUtils.lerp(-0.20, 0.14, u);
      p.rightUpperArm.y = THREE.MathUtils.lerp(-0.16, 0, u);
      p.rightUpperArm.z = THREE.MathUtils.lerp(-1.46, -0.22, u);
      p.rightForearm.x = THREE.MathUtils.lerp(-1.26, -0.44, u);
      p.swordMount.x = Math.PI * 0.54;

      p.bowAmount = Math.max(0, 1 - u * 1.5);
      p.bowDrawPull = 0;
    }
  }

  // =========================================================================
  // DIRECTIONAL ADDITIVE HIT RECOIL (LAYERS OVER STRIDE / IDLE / ATTACKS)
  // =========================================================================
  private applyDirectionalHurtAdditive(p: RigPose, t: number): void {
    // Fast snap-in (0..0.18), springy recovery (0.18..1.0)
    const w = t < 0.18 ? easeOutCubic(t / 0.18) : 1 - easeInOutCubic((t - 0.18) / 0.82);
    if (w <= 0.002) return;

    const dx = this.hurtDirX; // + = pushed left (hit from right), - = pushed right (hit from left)
    const dz = this.hurtDirZ; // + = pushed forward (hit from back), - = pushed back (hit from front)
    const frontHit = Math.max(0, -dz);

    p.bodyOffset.x += dx * 0.10 * w;
    p.bodyOffset.z += dz * 0.12 * w;
    p.pelvisOffset.y -= 0.07 * w;

    // Front hit snaps chest/spine/head back + left guard arm up; back hit pitches forward
    p.spineLower.x += dz * 0.24 * w;
    p.spineUpper.x += dz * 0.34 * w;
    p.chest.x += dz * 0.30 * w;
    p.head.x += dz * 0.36 * w;

    // Left/right hit whips torso roll & yaw + head sideways
    p.bodyRot.z += -dx * 0.16 * w;
    p.spineLower.z += -dx * 0.14 * w;
    p.spineUpper.z += -dx * 0.22 * w;
    p.chest.z += -dx * 0.24 * w;
    p.chest.y += -dx * 0.42 * w;
    p.spineUpper.y += -dx * 0.22 * w;
    p.head.z += -dx * 0.32 * w;
    p.head.y += dx * 0.28 * w;

    // Guard arm reacts strongly on front/side hits
    const guardAmt = Math.max(frontHit, Math.abs(dx) * 0.65) * w;
    p.leftShoulder.z += 0.16 * guardAmt;
    p.leftUpperArm.x += -1.05 * guardAmt;
    p.leftUpperArm.z += 0.28 * guardAmt;
    p.leftForearm.x += -1.15 * guardAmt;

    p.rightUpperArm.z += -0.32 * w;

    // Expressive wince & flattened Hylian ears
    p.face.blink = Math.max(p.face.blink, w * 0.92);
    p.face.eyeSquint = Math.max(p.face.eyeSquint, w);
    p.face.browLeftTilt = THREE.MathUtils.lerp(p.face.browLeftTilt, -0.44, w);
    p.face.browRightTilt = THREE.MathUtils.lerp(p.face.browRightTilt, -0.44, w);
    p.face.browHeight = Math.min(p.face.browHeight, -0.006 * w);
    p.face.earPerk = THREE.MathUtils.lerp(p.face.earPerk, -1.0, w);
    if (w > 0.24) {
      p.face.mouth = 'wince';
    }
  }

  // =========================================================================
  // DEATH — STAGGER -> DROP TO KNEES -> COLLAPSE & HOLD ON GRASS (1.55s)
  // =========================================================================
  private evaluateDeathPose(p: RigPose, t: number): void {
    p.swordInHand = true;
    p.swordGlow = Math.max(0.05, 0.35 * (1 - t));
    p.face.blink = smoothstep01(t, 0.12, 0.72);
    p.face.eyeSquint = 0.85;
    p.face.browLeftTilt = -0.38;
    p.face.browRightTilt = -0.38;
    p.face.browHeight = -0.006;
    p.face.earPerk = -1.0;
    p.face.mouth = t < 0.72 ? 'wince' : 'neutral';

    if (t < 0.28) {
      // Stage 1 (0.00..0.28): Fatal hit stagger
      const u = easeOutCubic(t / 0.28);
      p.bodyOffset.z = -0.18 * u;
      p.pelvisOffset.y = -0.14 * u;
      p.pelvis.x = -0.16 * u;
      p.spineLower.x = -0.22 * u;
      p.spineUpper.x = -0.28 * u;
      p.chest.x = -0.22 * u;
      p.chest.y = 0.32 * u;
      p.head.x = -0.32 * u;
      p.head.z = 0.20 * u;

      p.leftHip.x = -0.48 * u;
      p.leftShin.x = 0.82 * u;
      p.leftFoot.x = -0.26 * u;
      p.rightHip.x = 0.32 * u;
      p.rightShin.x = 0.54 * u;
      p.rightFoot.x = -0.28 * u;

      p.leftUpperArm.x = -1.05 * u;
      p.leftUpperArm.z = 0.35 * u;
      p.leftForearm.x = -1.25 * u;

      p.rightUpperArm.x = -0.22 * u;
      p.rightUpperArm.z = -0.92 * u;
      p.rightForearm.x = -0.62 * u;
      p.swordMount.x = Math.PI * 0.56;
    } else if (t < 0.62) {
      // Stage 2 (0.28..0.62): Drop to knees, sword tip plants/slips toward ground
      const u = easeInOutCubic((t - 0.28) / 0.34);
      p.bodyOffset.z = THREE.MathUtils.lerp(-0.18, -0.05, u);
      p.bodyOffset.y = 0.02 * u;
      p.bodyRot.x = 0.18 * u;
      p.bodyRot.z = 0.08 * u;
      p.pelvisOffset.y = THREE.MathUtils.lerp(-0.14, -0.48, u);
      p.pelvis.x = THREE.MathUtils.lerp(-0.16, 0.14, u);

      p.spineLower.x = THREE.MathUtils.lerp(-0.22, 0.22, u);
      p.spineUpper.x = THREE.MathUtils.lerp(-0.28, 0.28, u);
      p.chest.x = THREE.MathUtils.lerp(-0.22, 0.24, u);
      p.chest.y = THREE.MathUtils.lerp(0.32, -0.10, u);
      p.head.x = THREE.MathUtils.lerp(-0.32, 0.36, u);
      p.head.z = THREE.MathUtils.lerp(0.20, 0.14, u);

      p.leftHip.x = THREE.MathUtils.lerp(-0.48, -0.28, u);
      p.leftShin.x = THREE.MathUtils.lerp(0.82, 1.82, u);
      p.leftFoot.x = THREE.MathUtils.lerp(-0.26, 0.32, u);

      p.rightHip.x = THREE.MathUtils.lerp(0.32, 0.10, u);
      p.rightShin.x = THREE.MathUtils.lerp(0.54, 1.56, u);
      p.rightFoot.x = THREE.MathUtils.lerp(-0.28, 0.28, u);

      p.leftUpperArm.x = THREE.MathUtils.lerp(-1.05, -0.35, u);
      p.leftUpperArm.z = THREE.MathUtils.lerp(0.35, 0.28, u);
      p.leftForearm.x = THREE.MathUtils.lerp(-1.25, -0.68, u);

      p.rightUpperArm.x = THREE.MathUtils.lerp(-0.22, 0.18, u);
      p.rightUpperArm.z = THREE.MathUtils.lerp(-0.92, -0.38, u);
      p.rightForearm.x = THREE.MathUtils.lerp(-0.62, -0.42, u);
      p.swordMount.x = Math.PI * THREE.MathUtils.lerp(0.56, 0.84, u);
    } else {
      // Stage 3 (0.62..1.00): Forward-sideways collapse onto grass & hold persistently
      const u = easeOutCubic((t - 0.62) / 0.38);
      const settleBounce = Math.sin(u * Math.PI) * 0.04 * (1 - u * 0.5);
      p.bodyOffset.z = THREE.MathUtils.lerp(-0.05, 0.08, u);
      p.bodyOffset.y = THREE.MathUtils.lerp(0.02, 0.11, u) + settleBounce;
      p.bodyRot.x = THREE.MathUtils.lerp(0.18, 1.40, u);
      p.bodyRot.z = THREE.MathUtils.lerp(0.08, 0.26, u);

      p.pelvisOffset.y = THREE.MathUtils.lerp(-0.48, -0.56, u);
      p.pelvis.x = THREE.MathUtils.lerp(0.14, 0.06, u);

      p.spineLower.x = THREE.MathUtils.lerp(0.22, 0.08, u);
      p.spineUpper.x = THREE.MathUtils.lerp(0.28, 0.06, u);
      p.chest.x = THREE.MathUtils.lerp(0.24, 0.04, u);
      p.chest.y = THREE.MathUtils.lerp(-0.10, -0.14, u);
      p.head.x = THREE.MathUtils.lerp(0.36, -0.18, u);
      p.head.y = THREE.MathUtils.lerp(0, 0.34, u);
      p.head.z = THREE.MathUtils.lerp(0.14, 0.18, u);

      p.leftHip.x = THREE.MathUtils.lerp(-0.28, -0.14, u);
      p.leftShin.x = THREE.MathUtils.lerp(1.82, 0.36, u);
      p.leftFoot.x = THREE.MathUtils.lerp(0.32, 0.42, u);

      p.rightHip.x = THREE.MathUtils.lerp(0.10, 0.05, u);
      p.rightShin.x = THREE.MathUtils.lerp(1.56, 0.24, u);
      p.rightFoot.x = THREE.MathUtils.lerp(0.28, 0.36, u);

      p.leftUpperArm.x = THREE.MathUtils.lerp(-0.35, -0.56, u);
      p.leftUpperArm.z = THREE.MathUtils.lerp(0.28, 0.58, u);
      p.leftForearm.x = THREE.MathUtils.lerp(-0.68, -0.42, u);

      p.rightUpperArm.x = THREE.MathUtils.lerp(0.18, -0.44, u);
      p.rightUpperArm.z = THREE.MathUtils.lerp(-0.38, -0.48, u);
      p.rightForearm.x = THREE.MathUtils.lerp(-0.42, -0.35, u);
      p.swordMount.x = Math.PI * THREE.MathUtils.lerp(0.84, 0.48, u);
      p.swordMount.z = THREE.MathUtils.lerp(0, -0.24, u);
    }
  }

  // =========================================================================
  // HURT — PUNCHY STUMBLE RECOIL, HIGH GUARD & EXPRESSIVE WINCE
  // =========================================================================
  private evaluateHurtPose(p: RigPose, t: number): void {
    p.swordInHand = true;
    const hitEnv = t < 0.24 ? easeOutCubic(t / 0.24) : 1 - easeInOutCubic((t - 0.24) / 0.76);

    p.bodyOffset.z = -0.24 * hitEnv;
    p.pelvisOffset.y = -0.15 * hitEnv;
    p.pelvis.x = -0.20 * hitEnv;
    p.spineLower.x = -0.24 * hitEnv;
    p.spineUpper.x = -0.32 * hitEnv;
    p.chest.x = -0.26 * hitEnv;
    p.chest.y = 0.42 * hitEnv;
    p.head.x = -0.38 * hitEnv;
    p.head.z = 0.24 * hitEnv;

    // Clear protective stagger stance
    p.leftHip.x = -0.54 * hitEnv;
    p.leftShin.x = 0.86 * hitEnv;
    p.leftFoot.x = -0.28 * hitEnv;

    p.rightHip.x = 0.40 * hitEnv;
    p.rightShin.x = 0.56 * hitEnv;
    p.rightFoot.x = -0.32 * hitEnv;

    // Left forearm whips up high in instinctive defensive guard, sword arm recoils wide!
    p.leftShoulder.z = 0.18 * hitEnv;
    p.leftUpperArm.x = -1.25 * hitEnv;
    p.leftUpperArm.z = 0.35 * hitEnv;
    p.leftForearm.x = -1.55 * hitEnv;

    p.rightShoulder.z = -0.22 * hitEnv;
    p.rightUpperArm.x = -0.28 * hitEnv;
    p.rightUpperArm.z = -1.05 * hitEnv;
    p.rightForearm.x = -0.72 * hitEnv;
    p.swordMount.x = Math.PI * 0.54;

    // Expressive tight wince & flattened Hylian ears!
    p.face.blink = hitEnv * 0.92;
    p.face.eyeSquint = hitEnv;
    p.face.browLeftTilt = -0.44 * hitEnv;
    p.face.browRightTilt = -0.44 * hitEnv;
    p.face.browHeight = -0.006 * hitEnv;
    p.face.mouth = hitEnv > 0.22 ? 'wince' : 'fierce';
    p.face.earPerk = -1.0 * hitEnv;
  }

  // =========================================================================
  // LEVEL UP — TRIUMPHANT SKYWARD SWORD FLOURISH & JOYFUL GOLDEN GLOW!
  // =========================================================================
  private evaluateLevelUpPose(p: RigPose, t: number, elapsed: number): void {
    p.swordInHand = true;
    p.swordGlow = 1.0;

    if (t < 0.18) {
      // Excited anticipation dip
      const u = easeOutCubic(t / 0.18);
      p.pelvisOffset.y = -0.16 * u;
      p.spineLower.x = 0.14 * u;
      p.spineUpper.x = 0.12 * u;
      p.leftHip.x = -0.58 * u;
      p.leftShin.x = 0.96 * u;
      p.leftFoot.x = -0.36 * u;
      p.rightHip.x = -0.52 * u;
      p.rightShin.x = 0.88 * u;
      p.rightFoot.x = -0.34 * u;
      p.rightUpperArm.x = -0.45 * u;
      p.rightForearm.x = -0.95 * u;
      p.swordMount.x = Math.PI * 0.65;
      p.face.mouth = 'smile';
      p.levelUpGlow = u * 0.5;
    } else if (t < 0.82) {
      // Triumphant leap + skyward sword thrust!
      const u = easeOutBack(remap(t, 0.18, 0.42), 1.35);
      const jumpArc = Math.sin(remap(t, 0.18, 0.54) * Math.PI);
      const breathe = Math.sin(elapsed * 5.0) * 0.025;

      p.bodyOffset.y = 0.21 * jumpArc;
      p.pelvisOffset.y = -0.02;
      p.pelvis.y = -0.14;
      p.chest.x = -0.14 * u;
      p.chest.y = 0.16 * u;
      p.neck.x = -0.08 * u;
      p.head.x = -0.16 * u;
      p.head.y = -0.05;
      p.head.z = 0.06 * u;

      // Heroic wide planted victory legs (tucked slightly during apex of hop!)
      p.leftHip.x = -0.18 - jumpArc * 0.28;
      p.leftHip.y = 0.24;
      p.leftHip.z = 0.12;
      p.leftShin.x = 0.24 + jumpArc * 0.48;
      p.leftFoot.x = -0.06 + jumpArc * 0.25;

      p.rightHip.x = 0.08 + jumpArc * 0.12;
      p.rightHip.y = -0.18;
      p.rightHip.z = -0.12;
      p.rightShin.x = 0.10 + jumpArc * 0.35;
      p.rightFoot.x = -0.12 + jumpArc * 0.25;

      // Right arm thrusts gleaming broadsword STRAIGHT TO THE HYRULE SKY!
      p.rightShoulder.z = -0.22 * u;
      p.rightUpperArm.x = -2.84 * u + breathe;
      p.rightUpperArm.z = -0.20 * u;
      p.rightForearm.x = -0.12 * u;
      p.swordMount.x = Math.PI * 0.88; // Blade points skyward straight out of fist!
      p.swordMount.z = 0;

      // Left arm pumps proudly at side/chest!
      p.leftShoulder.z = 0.14 * u;
      p.leftUpperArm.x = -0.45 * u;
      p.leftUpperArm.z = 0.52 * u;
      p.leftForearm.x = -1.32 * u;

      // Joyful beaming expression & perked Hylian ears!
      p.face.happyEyes = 1.0;
      p.face.browHeight = 0.008;
      p.face.mouth = 'joy';
      p.face.earPerk = 1.0;
      p.levelUpGlow = 1.0;
      p.trailStrength = t < 0.45 ? 0.85 : 0;
    } else {
      // Smooth victorious settle back to ready
      const u = easeInOutCubic((t - 0.82) / 0.18);
      p.chest.x = THREE.MathUtils.lerp(-0.14, -0.02, u);
      p.head.x = THREE.MathUtils.lerp(-0.16, -0.02, u);
      p.rightUpperArm.x = THREE.MathUtils.lerp(-2.84, 0.14, u);
      p.rightUpperArm.z = THREE.MathUtils.lerp(-0.2, -0.22, u);
      p.rightForearm.x = THREE.MathUtils.lerp(-0.12, -0.44, u);
      p.swordMount.x = Math.PI * THREE.MathUtils.lerp(0.88, 0.54, u);
      p.leftUpperArm.x = THREE.MathUtils.lerp(-0.45, 0.08, u);
      p.leftUpperArm.z = THREE.MathUtils.lerp(0.52, 0.16, u);
      p.leftForearm.x = THREE.MathUtils.lerp(-1.32, -0.34, u);
      p.face.happyEyes = 1 - u;
      p.face.mouth = u < 0.6 ? 'joy' : 'smile';
      p.face.earPerk = 1 - u;
      p.levelUpGlow = 1 - u;
    }
  }

  private sampleGroundY(x: number, z: number): number {
    return this.groundHeightProvider ? this.groundHeightProvider(x, z) : this.rig.root.position.y;
  }

  private updateFootLockingAndLegIK(
    dt: number,
    input: AnimatorUpdateInput,
    actionNormT: number,
    actualSpeed: number,
    isVirtualTreadmill: boolean
  ): void {
    // Determine target IK weight (fade smoothly to 0 during airborne apexes and death)
    let targetIkWeight = 1.0;
    if (this.activeAction === 'death') {
      targetIkWeight = 0.0;
    } else if (this.activeAction === 'dash' && actionNormT > 0.14 && actionNormT < 0.78) {
      targetIkWeight = 0.0;
    } else if (this.activeAction === 'spinAttack' && actionNormT > 0.22 && actionNormT < 0.72) {
      targetIkWeight = 0.0;
    } else if (this.activeAction === 'levelUp' && actionNormT > 0.16 && actionNormT < 0.56) {
      targetIkWeight = 0.0;
    }
    this.ikWeight = clamp01(this.ikWeightSpring.update(targetIkWeight, 22, dt));

    // Read current FK foot & hip world positions before IK modifies legs
    this.rig.leftFoot.getWorldPosition(this._fkLeftFootWorld);
    this.rig.rightFoot.getWorldPosition(this._fkRightFootWorld);
    this.rig.leftHip.getWorldPosition(this._leftHipWorld);
    this.rig.rightHip.getWorldPosition(this._rightHipWorld);

    this._forwardWorld.set(Math.sin(input.facingAngle), 0, Math.cos(input.facingAngle));

    const isIdle = this.smoothedSpeed < 0.04;
    const isAirborneOrDead = targetIkWeight < 0.5;
    const allowFootstep =
      this.onFootstep !== undefined &&
      this.activeAction !== 'dash' &&
      this.activeAction !== 'spinAttack' &&
      this.activeAction !== 'death' &&
      this.activeAction !== 'levelUp';

    if (isAirborneOrDead) {
      this.leftFootState.locked = false;
      this.leftFootState.wasInStance = false;
      this.leftFootState.lockWeight = 0;
      this.leftFootState.stanceFlatness = 0;
      this.leftFootState.pushOffPitch = 0;
      this.leftFootState.footWorldPos.copy(this._fkLeftFootWorld);

      this.rightFootState.locked = false;
      this.rightFootState.wasInStance = false;
      this.rightFootState.lockWeight = 0;
      this.rightFootState.stanceFlatness = 0;
      this.rightFootState.pushOffPitch = 0;
      this.rightFootState.footWorldPos.copy(this._fkRightFootWorld);
    } else if (isIdle) {
      const isCombatLunge =
        this.activeAction === 'slash1' || this.activeAction === 'slash2';
      this.updateIdleFootLock(
        this.leftFootState,
        this._fkLeftFootWorld,
        input.facingAngle + this.currentPose.leftHip.y,
        dt,
        isCombatLunge,
        true
      );
      this.updateIdleFootLock(
        this.rightFootState,
        this._fkRightFootWorld,
        input.facingAngle + this.currentPose.rightHip.y,
        dt,
        isCombatLunge,
        false
      );
    } else {
      const stanceFrac = THREE.MathUtils.lerp(0.42, 0.28, clamp01(actualSpeed / 9.5));
      const swingFrac = 1.0 - stanceFrac;
      const rightEnd = 0.5 + stanceFrac;
      const p = this.gaitPhase;
      const leftInStance = p >= 0.0 && p <= stanceFrac;
      const rightInStance = p >= 0.5 && p <= rightEnd;
      const leftStanceU = leftInStance ? p / stanceFrac : 0;
      const rightStanceU = rightInStance ? (p - 0.5) / stanceFrac : 0;
      const leftSwingU = leftInStance ? 0 : (p - stanceFrac) / swingFrac;
      const rightSwingU = rightInStance
        ? 0
        : (p >= rightEnd ? p - rightEnd : p + (1.0 - rightEnd)) / swingFrac;

      this.updateLocomotionFoot(
        this.leftFootState,
        this._fkLeftFootWorld,
        this._leftHipWorld,
        leftInStance,
        leftStanceU,
        leftSwingU,
        actualSpeed,
        input.facingAngle + this.currentPose.leftHip.y,
        dt,
        isVirtualTreadmill,
        allowFootstep,
        true
      );
      this.updateLocomotionFoot(
        this.rightFootState,
        this._fkRightFootWorld,
        this._rightHipWorld,
        rightInStance,
        rightStanceU,
        rightSwingU,
        actualSpeed,
        input.facingAngle + this.currentPose.rightHip.y,
        dt,
        isVirtualTreadmill,
        allowFootstep,
        false
      );
    }

    // Drop pelvis slightly on sloped terrain so downhill leg never over-stretches
    const minFootGroundY =
      Math.min(this.leftFootState.footWorldPos.y, this.rightFootState.footWorldPos.y) - SOLE_OFFSET;
    const rootGroundY = this.rig.root.position.y;
    let targetSlopeDrop = THREE.MathUtils.clamp(rootGroundY - minFootGroundY, 0, 0.22);

    // Ensure neither hip-to-ankle distance exceeds comfortable IK reach on steep slopes
    const leftDist = this._leftHipWorld.distanceTo(this.leftFootState.footWorldPos);
    const rightDist = this._rightHipWorld.distanceTo(this.rightFootState.footWorldPos);
    const maxDist = Math.max(leftDist, rightDist);
    const safeReach = 0.992 * TOTAL_LEG_LEN;
    if (maxDist > safeReach) {
      targetSlopeDrop = Math.min(0.26, targetSlopeDrop + (maxDist - safeReach));
    }

    this.pelvisSlopeDrop = this.pelvisSlopeDropSpring.update(
      targetSlopeDrop * this.ikWeight,
      18,
      dt
    );
    this.rig.pelvis.position.y =
      PELVIS_BASE_Y + this.currentPose.pelvisOffset.y - this.pelvisSlopeDrop;
    this.rig.pelvis.updateMatrixWorld(true);

    if (this.ikWeight > 0.005) {
      this._invPelvisMat.copy(this.rig.pelvis.matrixWorld).invert();
      this.solveSingleLegIK(
        1,
        this.leftFootState,
        this.rig.leftHip,
        this.rig.leftShin,
        this.rig.leftFoot,
        this.rig.leftToe,
        this.currentPose.leftHip,
        this.currentPose.leftShin,
        this.currentPose.leftFoot,
        this.currentPose.leftToe,
        this.leftLockYaw,
        input.facingAngle
      );
      this.solveSingleLegIK(
        -1,
        this.rightFootState,
        this.rig.rightHip,
        this.rig.rightShin,
        this.rig.rightFoot,
        this.rig.rightToe,
        this.currentPose.rightHip,
        this.currentPose.rightShin,
        this.currentPose.rightFoot,
        this.currentPose.rightToe,
        this.rightLockYaw,
        input.facingAngle
      );
    }
  }

  private updateIdleFootLock(
    foot: FootLockState,
    fkAnkleWorld: THREE.Vector3,
    targetYaw: number,
    dt: number,
    isCombatLunge: boolean,
    isLeft: boolean
  ): void {
    const dx = foot.lockWorldPos.x - fkAnkleWorld.x;
    const dz = foot.lockWorldPos.z - fkAnkleWorld.z;
    const drifted = dx * dx + dz * dz > 0.28 * 0.28;

    if (!foot.locked || drifted) {
      const groundY = this.sampleGroundY(fkAnkleWorld.x, fkAnkleWorld.z);
      foot.lockWorldPos.set(fkAnkleWorld.x, groundY + SOLE_OFFSET, fkAnkleWorld.z);
      foot.locked = true;
      foot.lockWeight = 1;
      if (isLeft) {
        this.leftLockYaw = targetYaw;
      } else {
        this.rightLockYaw = targetYaw;
      }
    } else if (isCombatLunge) {
      // Allow front/rear feet to re-plant smoothly during grounded slash lunges
      const follow = 1 - Math.exp(-14 * dt);
      foot.lockWorldPos.x = THREE.MathUtils.lerp(foot.lockWorldPos.x, fkAnkleWorld.x, follow);
      foot.lockWorldPos.z = THREE.MathUtils.lerp(foot.lockWorldPos.z, fkAnkleWorld.z, follow);
      const groundY = this.sampleGroundY(foot.lockWorldPos.x, foot.lockWorldPos.z);
      foot.lockWorldPos.y = groundY + SOLE_OFFSET;
      if (isLeft) {
        this.leftLockYaw = targetYaw;
      } else {
        this.rightLockYaw = targetYaw;
      }
    } else {
      // Keep Y snapped to ground even if terrain provider changes
      const groundY = this.sampleGroundY(foot.lockWorldPos.x, foot.lockWorldPos.z);
      foot.lockWorldPos.y = groundY + SOLE_OFFSET;
      if (isLeft) {
        this.leftLockYaw = targetYaw;
      } else {
        this.rightLockYaw = targetYaw;
      }
    }

    foot.wasInStance = true;
    foot.stanceFlatness = 1.0;
    foot.pushOffPitch = 0;
    foot.footWorldPos.copy(foot.lockWorldPos);
  }

  private updateLocomotionFoot(
    foot: FootLockState,
    fkAnkleWorld: THREE.Vector3,
    hipWorld: THREE.Vector3,
    inStance: boolean,
    stanceU: number,
    swingU: number,
    actualSpeed: number,
    currentFootYaw: number,
    dt: number,
    isVirtualTreadmill: boolean,
    allowFootstep: boolean,
    isLeft: boolean
  ): void {
    if (isVirtualTreadmill) {
      foot.lockWorldPos.addScaledVector(this._forwardWorld, -actualSpeed * dt);
      foot.lockWorldPos.y =
        this.sampleGroundY(foot.lockWorldPos.x, foot.lockWorldPos.z) + SOLE_OFFSET;
      foot.liftStartWorldPos.addScaledVector(this._forwardWorld, -actualSpeed * dt);
      foot.liftStartWorldPos.y =
        this.sampleGroundY(foot.liftStartWorldPos.x, foot.liftStartWorldPos.z) + SOLE_OFFSET;
    }

    if (inStance) {
      if (!foot.wasInStance) {
        // Exact heel-strike lock moment!
        const gy = this.sampleGroundY(fkAnkleWorld.x, fkAnkleWorld.z);
        foot.lockWorldPos.set(fkAnkleWorld.x, gy + SOLE_OFFSET, fkAnkleWorld.z);
        foot.locked = true;
        foot.lockWeight = 1;
        if (isLeft) {
          this.leftLockYaw = currentFootYaw;
        } else {
          this.rightLockYaw = currentFootYaw;
        }
        if (allowFootstep) {
          this.onFootstep?.(foot.lockWorldPos);
        }
      }

      // Early release guard if hip moves beyond 0.965 * (L1 + L2)
      if (foot.locked && hipWorld.distanceTo(foot.lockWorldPos) > MAX_LEG_REACH_GUARD) {
        foot.locked = false;
      }

      if (!foot.locked || stanceU > 0.78) {
        foot.lockWeight = Math.max(0, foot.lockWeight - dt * 14);
      } else {
        foot.lockWeight = 1;
      }

      const gy = this.sampleGroundY(fkAnkleWorld.x, fkAnkleWorld.z);
      const fkGroundY = Math.max(fkAnkleWorld.y, gy + SOLE_OFFSET);
      if (foot.lockWeight > 0.001) {
        foot.footWorldPos.set(
          THREE.MathUtils.lerp(fkAnkleWorld.x, foot.lockWorldPos.x, foot.lockWeight),
          THREE.MathUtils.lerp(fkGroundY, foot.lockWorldPos.y, foot.lockWeight),
          THREE.MathUtils.lerp(fkAnkleWorld.z, foot.lockWorldPos.z, foot.lockWeight)
        );
      } else {
        foot.footWorldPos.set(fkAnkleWorld.x, fkGroundY, fkAnkleWorld.z);
      }

      // Stance ankle roll: slight heel-strike settle -> flat midstance -> push-off onto toes
      if (stanceU < 0.14) {
        const u = stanceU / 0.14;
        foot.pushOffPitch = -0.14 * (1 - u);
      } else if (stanceU > 0.68) {
        const u = smoothstep01(stanceU, 0.68, 1.0);
        foot.pushOffPitch = 0.44 * u;
      } else {
        foot.pushOffPitch = 0;
      }
      foot.stanceFlatness = 1.0;
    } else {
      if (foot.wasInStance || foot.locked) {
        foot.locked = false;
        foot.liftStartWorldPos.copy(foot.footWorldPos);
      }
      foot.lockWeight = 0;
      foot.stanceFlatness = 0;
      foot.pushOffPitch = 0;

      // Parabolic swing arc from liftStartWorldPos to predicted next heel-strike XZ
      const horizU = easeInOutCubic(swingU);
      const tx = THREE.MathUtils.lerp(foot.liftStartWorldPos.x, fkAnkleWorld.x, horizU);
      const tz = THREE.MathUtils.lerp(foot.liftStartWorldPos.z, fkAnkleWorld.z, horizU);
      const liftPeak = THREE.MathUtils.lerp(0.12, 0.20, clamp01(actualSpeed / 9.5));
      const parabolicLift = 4 * swingU * (1 - swingU) * liftPeak;
      const localTerrainY = this.sampleGroundY(tx, tz) + SOLE_OFFSET;
      const baseSweepY = THREE.MathUtils.lerp(foot.liftStartWorldPos.y, localTerrainY, swingU);
      const ty = Math.max(localTerrainY + parabolicLift, baseSweepY + parabolicLift);

      foot.footWorldPos.set(tx, ty, tz);
      if (isLeft) {
        this.leftLockYaw = currentFootYaw;
      } else {
        this.rightLockYaw = currentFootYaw;
      }
    }

    foot.wasInStance = inStance;
  }

  private solveSingleLegIK(
    side: 1 | -1,
    footState: FootLockState,
    hip: THREE.Group,
    shin: THREE.Group,
    foot: THREE.Group,
    toe: THREE.Group,
    fkHip: { x: number; y: number; z: number },
    fkShin: { x: number; y: number; z: number },
    fkFoot: { x: number; y: number; z: number },
    fkToe: { x: number; y: number; z: number },
    footYaw: number,
    facingAngle: number
  ): void {
    this._ikTargetLocal.copy(footState.footWorldPos).applyMatrix4(this._invPelvisMat);
    const tx = this._ikTargetLocal.x - side * HIP_OFFSET_X;
    const ty = this._ikTargetLocal.y - HIP_OFFSET_Y;
    const tz = this._ikTargetLocal.z;

    const rawDist = Math.hypot(tx, ty, tz);
    const d = THREE.MathUtils.clamp(rawDist, IK_LEG_MIN, IK_LEG_MAX);
    const cosKnee = THREE.MathUtils.clamp(
      (d * d - THIGH_LEN * THIGH_LEN - SHIN_LEN * SHIN_LEN) / (2 * THIGH_LEN * SHIN_LEN),
      -1,
      1
    );
    const ikKneeX = THREE.MathUtils.clamp(Math.acos(cosKnee), KNEE_MIN_RAD, KNEE_MAX_RAD);

    // Unrotated thigh-to-ankle direction for bent knee
    const p0y = -THIGH_LEN - SHIN_LEN * Math.cos(ikKneeX);
    const p0z = -SHIN_LEN * Math.sin(ikKneeX);
    const p0Len = Math.hypot(p0y, p0z) || 1;
    this._ikU0.set(0, p0y / p0Len, p0z / p0Len);
    this._ikFwd0.set(0, -this._ikU0.z, this._ikU0.y);
    this._ikMat0.makeBasis(this._ikSide0, this._ikU0, this._ikFwd0);

    if (rawDist > 0.0001) {
      this._ikU1.set(tx / rawDist, ty / rawDist, tz / rawDist);
    } else {
      this._ikU1.set(0, -1, 0);
    }
    const poleYaw = -this.currentPose.pelvis.y + side * 0.08;
    this._ikPole.set(Math.sin(poleYaw), 0, Math.cos(poleYaw));
    this._ikSide1.crossVectors(this._ikPole, this._ikU1);
    if (this._ikSide1.lengthSq() < 1e-5) {
      this._ikSide1.set(Math.cos(poleYaw), 0, -Math.sin(poleYaw));
    } else {
      this._ikSide1.normalize();
    }
    this._ikFwd1.crossVectors(this._ikSide1, this._ikU1).normalize();
    this._ikMat1.makeBasis(this._ikSide1, this._ikU1, this._ikFwd1);

    this._ikMat0.transpose();
    this._ikMatRes.multiplyMatrices(this._ikMat1, this._ikMat0);
    this._ikEuler.setFromRotationMatrix(this._ikMatRes, 'XYZ');

    const w = this.ikWeight;
    hip.rotation.set(
      fkHip.x + wrapAngleRad(this._ikEuler.x - fkHip.x) * w,
      fkHip.y + wrapAngleRad(this._ikEuler.y - fkHip.y) * w,
      fkHip.z + wrapAngleRad(this._ikEuler.z - fkHip.z) * w,
      'XYZ'
    );
    shin.rotation.set(
      fkShin.x + (ikKneeX - fkShin.x) * w,
      fkShin.y * (1 - w),
      fkShin.z * (1 - w),
      'XYZ'
    );
    hip.updateMatrixWorld(true);

    // Terrain normal alignment + push-off toe counter-rotation during stance
    const footAlignW = w * footState.stanceFlatness;
    if (footAlignW > 0.005) {
      const wx = footState.footWorldPos.x;
      const wz = footState.footWorldPos.z;
      const hL = this.sampleGroundY(wx - 0.15, wz);
      const hR = this.sampleGroundY(wx + 0.15, wz);
      const hD = this.sampleGroundY(wx, wz - 0.15);
      const hU = this.sampleGroundY(wx, wz + 0.15);
      this._terrainNorm.set((hL - hR) / 0.30, 1.0, (hD - hU) / 0.30).normalize();

      const clampedFootYaw =
        facingAngle + THREE.MathUtils.clamp(wrapAngleRad(footYaw - facingAngle), -0.28, 0.28);
      this._tmpQuatA.setFromUnitVectors(this._upAxis, this._terrainNorm);
      this._tmpQuatB.setFromAxisAngle(this._upAxis, clampedFootYaw);
      this._tmpQuatC.setFromAxisAngle(this._xAxis, footState.pushOffPitch);
      this._desiredFootQuat
        .copy(this._tmpQuatA)
        .multiply(this._tmpQuatB)
        .multiply(this._tmpQuatC);

      shin.getWorldQuaternion(this._shinWorldQuat);
      this._footLocalQuat.copy(this._shinWorldQuat).invert().multiply(this._desiredFootQuat);
      this._ikEuler.setFromQuaternion(this._footLocalQuat, 'XYZ');

      foot.rotation.set(
        fkFoot.x + wrapAngleRad(this._ikEuler.x - fkFoot.x) * footAlignW,
        fkFoot.y + wrapAngleRad(this._ikEuler.y - fkFoot.y) * footAlignW,
        fkFoot.z + wrapAngleRad(this._ikEuler.z - fkFoot.z) * footAlignW,
        'XYZ'
      );

      if (footState.pushOffPitch > 0.001) {
        const ikToeX = -footState.pushOffPitch * 0.92;
        toe.rotation.x = fkToe.x + (ikToeX - fkToe.x) * footAlignW;
      } else {
        toe.rotation.x = fkToe.x * (1 - footAlignW);
      }
    }
  }

  // =========================================================================
  // SECONDARY SPRING PHYSICS: HEAD/SWORD LAG, SCARF, HAIR, BANGS, EARS, TUNIC
  // =========================================================================
  private updateSecondaryPhysics(
    dt: number,
    elapsed: number,
    input: AnimatorUpdateInput,
    extraTurbulence: number
  ): void {
    const safeDt = Math.max(0.001, dt);
    const speed = this.smoothedSpeed;

    // 1. World-space 6-segment Verlet scarf simulation with all 4 torso/head/shield collision spheres
    this.rig.scarfAnchor.getWorldPosition(this._anchorWorld);
    this._forwardWorld.set(Math.sin(input.facingAngle), 0, Math.cos(input.facingAngle));

    const turnGuardBoost = Math.min(0.045, Math.abs(this.smoothedTurn) * 0.015);
    this.rig.chest.getWorldPosition(this._colliders[0].center);
    this._colliders[0].center.y -= 0.02;
    this._colliders[0].radius = 0.23 + turnGuardBoost * 0.6;

    this.rig.pelvis.getWorldPosition(this._colliders[1].center);
    this._colliders[1].radius = 0.22;

    this.rig.head.getWorldPosition(this._colliders[2].center);
    this._colliders[2].center.y += 0.12;
    this._colliders[2].radius = 0.18;

    this.rig.shieldColliderAnchor.getWorldPosition(this._colliders[3].center);
    this._colliders[3].radius = 0.25 + turnGuardBoost;

    // Synthesize aerodynamic velocity during showcase run/sprint/dash (even when hero stands at origin)
    this._simVel.copy(input.worldVelocity);
    if (this._simVel.lengthSq() < 0.15 && (speed > 0.1 || this.activeAction === 'dash')) {
      const virtualSpeed = this.activeAction === 'dash' ? 11.5 : speed * 7.2;
      this._simVel.copy(this._forwardWorld).multiplyScalar(virtualSpeed);
    }
    if (input.windDir) {
      this._simVel.x -= input.windDir.x * 1.65;
      this._simVel.z -= input.windDir.y * 1.65;
    }

    const scarfFloorY = this.rig.root.position.y + 0.08;
    this.scarfChain.update(
      dt,
      this._anchorWorld,
      this._forwardWorld,
      this._simVel,
      this._colliders,
      extraTurbulence,
      scarfFloorY
    );

    // Transform world-space Verlet chain into root-local space & tessellate into a silky 24-step Catmull-Rom ribbon!
    this._invRootMat.copy(this.rig.root.matrixWorld).invert();
    const pts = this.scarfChain.points;
    for (let i = 0; i < pts.length; i++) {
      this._scarfLocalPts[i].copy(pts[i]).applyMatrix4(this._invRootMat);
    }

    const ribbonSteps = 24;
    const posAttr = this.rig.scarfRibbonGeo.getAttribute('position') as THREE.BufferAttribute;
    const normAttr = this.rig.scarfRibbonGeo.getAttribute('normal') as THREE.BufferAttribute;
    const posArr = posAttr.array as Float32Array;
    const normArr = normAttr.array as Float32Array;

    for (let i = 0; i <= ribbonSteps; i++) {
      const u = i / ribbonSteps;
      sampleCatmullChain(this._scarfLocalPts, u, this._ribbonCenter);
      const uNext = Math.min(1, u + 0.025);
      const uPrev = Math.max(0, u - 0.025);
      sampleCatmullChain(this._scarfLocalPts, uNext, this._ribbonNext);
      sampleCatmullChain(this._scarfLocalPts, uPrev, this._ribbonTangent);
      this._ribbonTangent.subVectors(this._ribbonNext, this._ribbonTangent).normalize();

      // Compute ribbon width axis perpendicular to tangent (gracefully horizontal even when hanging vertically!)
      this._ribbonSide.crossVectors(this._ribbonTangent, this._upVec);
      if (this._ribbonSide.lengthSq() < 0.04) {
        this._ribbonSide.set(1, 0, 0);
      } else {
        this._ribbonSide.normalize();
      }
      this._ribbonNorm.crossVectors(this._ribbonSide, this._ribbonTangent).normalize();

      // Gentle cloth flutter roll ripple traveling smoothly down the scarf
      const roll = Math.sin(elapsed * 4.4 - u * 4.2) * (0.16 + speed * 0.22 + extraTurbulence * 0.08) * u;
      const cr = Math.cos(roll);
      const sr = Math.sin(roll);
      const sx = this._ribbonSide.x * cr + this._ribbonNorm.x * sr;
      const sy = this._ribbonSide.y * cr + this._ribbonNorm.y * sr;
      const sz = this._ribbonSide.z * cr + this._ribbonNorm.z * sr;

      const nx = -this._ribbonSide.x * sr + this._ribbonNorm.x * cr;
      const ny = -this._ribbonSide.y * sr + this._ribbonNorm.y * cr;
      const nz = -this._ribbonSide.z * sr + this._ribbonNorm.z * cr;

      const halfW = 0.062 + u * 0.028;
      const v0 = i * 2;
      const v1 = v0 + 1;

      posArr[v0 * 3] = this._ribbonCenter.x - sx * halfW;
      posArr[v0 * 3 + 1] = this._ribbonCenter.y - sy * halfW;
      posArr[v0 * 3 + 2] = this._ribbonCenter.z - sz * halfW;

      posArr[v1 * 3] = this._ribbonCenter.x + sx * halfW;
      posArr[v1 * 3 + 1] = this._ribbonCenter.y + sy * halfW;
      posArr[v1 * 3 + 2] = this._ribbonCenter.z + sz * halfW;

      normArr[v0 * 3] = nx;
      normArr[v0 * 3 + 1] = ny;
      normArr[v0 * 3 + 2] = nz;
      normArr[v1 * 3] = nx;
      normArr[v1 * 3 + 1] = ny;
      normArr[v1 * 3 + 2] = nz;

      if (i === ribbonSteps) {
        this.rig.scarfTasselGroup.position.copy(this._ribbonCenter);
        this._ribbonSide.set(sx, sy, sz).normalize();
        this._ribbonNorm.set(nx, ny, nz).normalize();
        this._tasselMat.makeBasis(this._ribbonSide, this._ribbonNorm, this._ribbonTangent);
        this.rig.scarfTasselGroup.quaternion.setFromRotationMatrix(this._tasselMat);
      }
    }
    posAttr.needsUpdate = true;
    normAttr.needsUpdate = true;

    // 2. Derivatives for head/neck overlap & sword wrist/blade lag springs
    const torsoYaw =
      this.currentPose.bodyRot.y +
      this.currentPose.pelvis.y +
      this.currentPose.spineUpper.y +
      this.currentPose.chest.y;
    const rightArmPitch = this.currentPose.rightUpperArm.x + this.currentPose.rightForearm.x;
    const rightArmRoll = this.currentPose.rightUpperArm.z;

    let torsoYawVel = 0;
    let rightArmPitchVel = 0;
    let rightArmRollVel = 0;
    let localAccelX = 0;
    let localAccelZ = 0;

    if (this.hasSecondaryPrev) {
      const facingDelta = wrapAngleRad(input.facingAngle - this.prevFacingAngle);
      const torsoDelta = wrapAngleRad(torsoYaw - this.prevTorsoYaw);
      torsoYawVel = THREE.MathUtils.clamp((facingDelta + torsoDelta) / safeDt, -18, 18);
      rightArmPitchVel = THREE.MathUtils.clamp((rightArmPitch - this.prevRightArmPitch) / safeDt, -24, 24);
      rightArmRollVel = THREE.MathUtils.clamp((rightArmRoll - this.prevRightArmRoll) / safeDt, -24, 24);

      const ax = THREE.MathUtils.clamp((this._simVel.x - this.prevSimVel.x) / safeDt, -35, 35);
      const az = THREE.MathUtils.clamp((this._simVel.z - this.prevSimVel.z) / safeDt, -35, 35);
      const fwdX = this._forwardWorld.x;
      const fwdZ = this._forwardWorld.z;
      const rightX = fwdZ;
      const rightZ = -fwdX;
      localAccelZ = ax * fwdX + az * fwdZ;
      localAccelX = ax * rightX + az * rightZ;
    }

    this.prevFacingAngle = input.facingAngle;
    this.prevTorsoYaw = torsoYaw;
    this.prevRightArmPitch = rightArmPitch;
    this.prevRightArmRoll = rightArmRoll;
    this.prevSimVel.copy(this._simVel);
    this.hasSecondaryPrev = true;

    const pelvisVelY = (this.currentPose.pelvisOffset.y - this.prevPelvisY) / safeDt;
    this.prevPelvisY = this.currentPose.pelvisOffset.y;

    // 2a. Head / neck critically-damped lag springs (reacting to torso angular vel & horizontal accel)
    const headPitchTgt = THREE.MathUtils.clamp(-localAccelZ * 0.011 - pelvisVelY * 0.08, -0.26, 0.26);
    const headYawTgt = THREE.MathUtils.clamp(-torsoYawVel * 0.022, -0.34, 0.34);
    const headRollTgt = THREE.MathUtils.clamp(-localAccelX * 0.010 - this.smoothedTurn * 0.028, -0.22, 0.22);

    const headLagPitch = this.headLagPitchSpring.update(headPitchTgt, 18, dt);
    const headLagYaw = this.headLagYawSpring.update(headYawTgt, 17, dt);
    const headLagRoll = this.headLagRollSpring.update(headRollTgt, 18, dt);

    this.rig.neck.rotation.x += headLagPitch * 0.32;
    this.rig.neck.rotation.y += headLagYaw * 0.30;
    this.rig.neck.rotation.z += headLagRoll * 0.30;
    this.rig.head.rotation.x += headLagPitch * 0.68;
    this.rig.head.rotation.y += headLagYaw * 0.70;
    this.rig.head.rotation.z += headLagRoll * 0.70;

    // 2b. Sword wrist/blade elastic lag springs (drags on wind-up, whips past with overshoot on follow-through)
    const swordPitchTarget = this.currentPose.swordInHand
      ? THREE.MathUtils.clamp(-rightArmPitchVel * 0.026 - torsoYawVel * 0.010, -0.42, 0.42)
      : 0;
    const swordRollTarget = this.currentPose.swordInHand
      ? THREE.MathUtils.clamp(-rightArmRollVel * 0.024 - torsoYawVel * 0.018, -0.38, 0.38)
      : 0;
    const swordLagX = THREE.MathUtils.clamp(
      this.swordLagXSpring.update(swordPitchTarget, 24, 0.56, dt),
      -0.46,
      0.46
    );
    const swordLagZ = THREE.MathUtils.clamp(
      this.swordLagZSpring.update(swordRollTarget, 23, 0.56, dt),
      -0.42,
      0.42
    );

    if (this.currentPose.swordInHand) {
      this.rig.swordMount.rotation.x += swordLagX * 0.78;
      this.rig.swordMount.rotation.z += swordLagZ * 0.78;
      this.rig.rightHand.rotation.x += swordLagX * 0.22;
      this.rig.rightHand.rotation.z += swordLagZ * 0.22;
    }

    // 3. Expanded hair ponytail (pitch [-0.65, 1.05], yaw [-0.85, 0.85], roll lag) & bangs
    const isDead = this.activeAction === 'death';
    const breeze = isDead
      ? Math.sin(elapsed * 1.4) * 0.03
      : Math.sin(elapsed * 2.7) * 0.10 + Math.sin(elapsed * 5.3) * 0.05;
    const hairTargetPitch = isDead
      ? -0.32 + breeze
      : THREE.MathUtils.clamp(
          0.16 +
            speed * 0.68 +
            extraTurbulence * 0.30 -
            THREE.MathUtils.clamp(pelvisVelY * 0.28 + localAccelZ * 0.014, -0.52, 0.52) +
            breeze,
          -0.65,
          1.05
        );
    const hairTargetYaw = THREE.MathUtils.clamp(
      -this.smoothedTurn * 0.28 - torsoYawVel * 0.045 + Math.sin(elapsed * 3.1) * (0.10 + speed * 0.15),
      -0.85,
      0.85
    );
    const hairTargetRoll = THREE.MathUtils.clamp(
      -localAccelX * 0.015 - this.smoothedTurn * 0.14 + headLagRoll * 0.45 + Math.cos(elapsed * 2.4) * 0.06,
      -0.55,
      0.55
    );

    this.rig.hairTuft.rotation.x = THREE.MathUtils.clamp(
      this.hairPitchSpring.update(hairTargetPitch, 88, 9.2, dt),
      -0.65,
      1.05
    );
    this.rig.hairTuft.rotation.y = THREE.MathUtils.clamp(
      this.hairYawSpring.update(hairTargetYaw, 78, 8.8, dt),
      -0.85,
      0.85
    );
    this.rig.hairTuft.rotation.z = THREE.MathUtils.clamp(
      this.hairRollSpring.update(hairTargetRoll, 82, 9.0, dt),
      -0.55,
      0.55
    );

    const bangBounce =
      THREE.MathUtils.clamp(-pelvisVelY * 0.16 + localAccelX * 0.008, -0.26, 0.26) + breeze * 0.72;
    const bangPitch = THREE.MathUtils.clamp(
      -localAccelZ * 0.009 + speed * 0.12 + breeze * 0.45,
      -0.22,
      0.25
    );
    this.rig.bangLeft.rotation.z = THREE.MathUtils.clamp(
      this.bangLeftSpring.update(0.05 + bangBounce + speed * 0.14 + extraTurbulence * 0.08, 115, 10.5, dt),
      -0.38,
      0.42
    );
    this.rig.bangRight.rotation.z = THREE.MathUtils.clamp(
      this.bangRightSpring.update(-0.05 - bangBounce - speed * 0.14 - extraTurbulence * 0.08, 115, 10.5, dt),
      -0.42,
      0.38
    );
    const bangX = THREE.MathUtils.clamp(this.bangPitchSpring.update(bangPitch, 105, 10.5, dt), -0.22, 0.25);
    this.rig.bangLeft.rotation.x = bangX;
    this.rig.bangRight.rotation.x = bangX;

    // 4. Pointed Hylian Ears (emotion perk + adorable random idle twitches!)
    const basePerk = this.currentPose.face.earPerk * 0.24;
    const twitchL = this.earTwitchSide >= 0 ? this.earTwitchAmount : 0;
    const twitchR = this.earTwitchSide <= 0 ? this.earTwitchAmount : 0;
    this.rig.earLeft.rotation.z = basePerk + twitchL * 0.22;
    this.rig.earRight.rotation.z = -basePerk - twitchR * 0.22;
    this.rig.earLeft.rotation.y = -this.currentPose.face.earPerk * 0.12;
    this.rig.earRight.rotation.y = this.currentPose.face.earPerk * 0.12;

    // 5. Expanded Dynamic Tunic Skirt Flaps (zero thigh clipping during full sprint/crouch/spin!)
    const frontLegLift = Math.max(0, -this.currentPose.leftHip.x, -this.currentPose.rightHip.x);
    const backLegLift = Math.max(0, this.currentPose.leftHip.x, this.currentPose.rightHip.x);
    const centrifugal = extraTurbulence * 0.34 + Math.min(0.24, Math.abs(torsoYawVel) * 0.022);
    const stopFlare = THREE.MathUtils.clamp(localAccelZ * 0.010, -0.14, 0.14);

    // Flap 0: Front (+Z) -> negative rotation.x swings bottom outward (+Z)
    const f0 = THREE.MathUtils.clamp(
      -Math.min(1.06, frontLegLift * 0.78 + 0.09 + centrifugal * 0.55) - breeze * 0.32 + stopFlare,
      -1.08,
      0.16
    );
    // Flap 1: Back (rotated Y=PI) -> negative local rotation.x swings bottom outward (-Z)
    const f1 = THREE.MathUtils.clamp(
      -Math.min(1.18, backLegLift * 0.82 + speed * 0.40 + 0.12 + centrifugal) + breeze * 0.42 - stopFlare,
      -1.20,
      0.16
    );
    // Flap 2 & 3: Left & Right (rotated Y=±PI/2) -> negative local rotation.x flares bottom outward!
    const latFlare = THREE.MathUtils.clamp(localAccelX * 0.008, -0.14, 0.14);
    const f2 = THREE.MathUtils.clamp(
      -Math.min(0.84, 0.12 + speed * 0.22 + centrifugal * 0.95 + Math.max(0, this.currentPose.leftHip.z) * 0.85) -
        breeze * 0.24 +
        latFlare,
      -0.85,
      0.16
    );
    const f3 = THREE.MathUtils.clamp(
      -Math.min(0.84, 0.12 + speed * 0.22 + centrifugal * 0.95 + Math.max(0, -this.currentPose.rightHip.z) * 0.85) +
        breeze * 0.24 -
        latFlare,
      -0.85,
      0.16
    );

    this.rig.tunicFlaps[0].rotation.x = THREE.MathUtils.clamp(this.flapSprings[0].update(f0, 125, 11.5, dt), -1.08, 0.16);
    this.rig.tunicFlaps[1].rotation.x = THREE.MathUtils.clamp(this.flapSprings[1].update(f1, 115, 10.5, dt), -1.20, 0.16);
    this.rig.tunicFlaps[2].rotation.x = THREE.MathUtils.clamp(this.flapSprings[2].update(f2, 120, 11.0, dt), -0.85, 0.16);
    this.rig.tunicFlaps[3].rotation.x = THREE.MathUtils.clamp(this.flapSprings[3].update(f3, 120, 11.0, dt), -0.85, 0.16);
  }

  private updateBlink(dt: number): number {
    if (this.blinkProgress >= 0) {
      this.blinkProgress += dt / 0.14;
      if (this.blinkProgress >= 1) {
        this.blinkProgress = -1;
        if (this.pendingDoubleBlink) {
          this.pendingDoubleBlink = false;
          this.blinkTimer = 0.12;
        } else {
          this.blinkTimer = rngRange(2.6, 5.4);
        }
        return 0;
      }
      // Fast close (0..0.38), softer natural open (0.38..1.0)
      return this.blinkProgress < 0.38
        ? easeOutCubic(this.blinkProgress / 0.38)
        : 1 - easeInOutCubic((this.blinkProgress - 0.38) / 0.62);
    }

    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0) {
      this.blinkProgress = 0;
      this.pendingDoubleBlink = rng() < 0.24;
    }
    return 0;
  }

  private updateEarTwitch(dt: number): void {
    this.earTwitchTimer -= dt;
    if (this.earTwitchTimer <= 0) {
      this.earTwitchTimer = rngRange(2.8, 6.6);
      this.earTwitchAmount = 1.0;
      this.earTwitchSide = rng() < 0.35 ? 0 : rng() < 0.5 ? 1 : -1;
    }
    if (this.earTwitchAmount > 0) {
      this.earTwitchAmount = Math.max(0, this.earTwitchAmount - dt * 5.2);
    }
  }

  private resetPoseInPlace(p: RigPose): void {
    p.bodyOffset.x = 0;
    p.bodyOffset.y = 0;
    p.bodyOffset.z = 0;
    p.bodyRot.x = 0;
    p.bodyRot.y = 0;
    p.bodyRot.z = 0;
    p.pelvisOffset.x = 0;
    p.pelvisOffset.y = 0;
    p.pelvisOffset.z = 0;
    p.pelvis.x = 0;
    p.pelvis.y = 0;
    p.pelvis.z = 0;
    p.spineLower.x = 0;
    p.spineLower.y = 0;
    p.spineLower.z = 0;
    p.spineUpper.x = 0;
    p.spineUpper.y = 0;
    p.spineUpper.z = 0;
    p.chest.x = 0;
    p.chest.y = 0;
    p.chest.z = 0;
    p.neck.x = 0;
    p.neck.y = 0;
    p.neck.z = 0;
    p.head.x = 0;
    p.head.y = 0;
    p.head.z = 0;

    p.leftShoulder.x = 0;
    p.leftShoulder.y = 0;
    p.leftShoulder.z = 0;
    p.leftUpperArm.x = 0;
    p.leftUpperArm.y = 0;
    p.leftUpperArm.z = 0;
    p.leftForearm.x = 0;
    p.leftForearm.y = 0;
    p.leftForearm.z = 0;
    p.leftHand.x = 0;
    p.leftHand.y = 0;
    p.leftHand.z = 0;

    p.rightShoulder.x = 0;
    p.rightShoulder.y = 0;
    p.rightShoulder.z = 0;
    p.rightUpperArm.x = 0;
    p.rightUpperArm.y = 0;
    p.rightUpperArm.z = 0;
    p.rightForearm.x = 0;
    p.rightForearm.y = 0;
    p.rightForearm.z = 0;
    p.rightHand.x = 0;
    p.rightHand.y = 0;
    p.rightHand.z = 0;
    p.swordMount.x = Math.PI * 0.52;
    p.swordMount.y = 0;
    p.swordMount.z = 0;

    p.leftHip.x = 0;
    p.leftHip.y = 0;
    p.leftHip.z = 0;
    p.leftShin.x = 0;
    p.leftShin.y = 0;
    p.leftShin.z = 0;
    p.leftFoot.x = 0;
    p.leftFoot.y = 0;
    p.leftFoot.z = 0;
    p.leftToe.x = 0;
    p.leftToe.y = 0;
    p.leftToe.z = 0;

    p.rightHip.x = 0;
    p.rightHip.y = 0;
    p.rightHip.z = 0;
    p.rightShin.x = 0;
    p.rightShin.y = 0;
    p.rightShin.z = 0;
    p.rightFoot.x = 0;
    p.rightFoot.y = 0;
    p.rightFoot.z = 0;
    p.rightToe.x = 0;
    p.rightToe.y = 0;
    p.rightToe.z = 0;

    p.face.blink = 0;
    p.face.eyeSquint = 0;
    p.face.happyEyes = 0;
    p.face.browLeftTilt = 0;
    p.face.browRightTilt = 0;
    p.face.browHeight = 0;
    p.face.eyeLookX = 0;
    p.face.eyeLookY = 0;
    p.face.earPerk = 0;
    p.face.mouth = 'neutral';

    p.swordInHand = true;
    p.bowAmount = 0;
    p.bowDrawPull = 0;
    p.trailStrength = 0;
    p.swordGlow = 0.3;
    p.levelUpGlow = 0;
  }
}

interface LegStrideSample {
  hipX: number;
  kneeX: number;
  footX: number;
  toeX: number;
}

/**
 * Asymmetric athletic human running gait curve (NO robotic sine-wave peg legs!).
 * Phase 0.00 = heel-strike, 0.00..0.46 = stance drive & toe-off, 0.46..1.00 = folded high-knee swing.
 */
function sampleAsymmetricStride(p: number, sprintMix: number): LegStrideSample {
  const maxForwardHip = -0.68 - sprintMix * 0.24;
  const maxBackHip = 0.56 + sprintMix * 0.22;
  const maxFoldKnee = 1.24 + sprintMix * 0.38;

  if (p < 0.14) {
    // Heel-strike -> impact knee cushion
    const u = easeOutCubic(p / 0.14);
    return {
      hipX: THREE.MathUtils.lerp(maxForwardHip, maxForwardHip * 0.52, u),
      kneeX: THREE.MathUtils.lerp(0.18, 0.44 + sprintMix * 0.08, u),
      footX: THREE.MathUtils.lerp(-0.26, 0.04, u),
      toeX: THREE.MathUtils.lerp(-0.08, 0.0, u),
    };
  }
  if (p < 0.46) {
    // Stance drive -> powerful plantarflexed toe-off!
    const u = easeInOutCubic((p - 0.14) / 0.32);
    const pushPhase = remap(u, 0.55, 1.0);
    return {
      hipX: THREE.MathUtils.lerp(maxForwardHip * 0.52, maxBackHip, u),
      kneeX: THREE.MathUtils.lerp(0.44, 0.14, u) + pushPhase * 0.14,
      footX: THREE.MathUtils.lerp(0.04, 0.48 + sprintMix * 0.12, pushPhase),
      toeX: -0.58 * Math.sin(pushPhase * Math.PI * 0.85),
    };
  }
  if (p < 0.76) {
    // Explosive recovery swing: knee folds sharply under hip!
    const u = easeInOutCubic((p - 0.46) / 0.30);
    const foldCurve = Math.sin(u * Math.PI * 0.85);
    return {
      hipX: THREE.MathUtils.lerp(maxBackHip, maxForwardHip * 0.88, u),
      kneeX: THREE.MathUtils.lerp(0.28, maxFoldKnee, foldCurve),
      footX: THREE.MathUtils.lerp(0.48, 0.08, u),
      toeX: THREE.MathUtils.lerp(-0.22, 0.0, u),
    };
  }
  // Terminal swing reach: shin extends smoothly preparing crisp heel-strike!
  const u = easeOutCubic((p - 0.76) / 0.24);
  return {
    hipX: THREE.MathUtils.lerp(maxForwardHip * 0.88, maxForwardHip, u),
    kneeX: THREE.MathUtils.lerp(maxFoldKnee * 0.76, 0.18, u),
    footX: THREE.MathUtils.lerp(0.08, -0.26, u),
    toeX: -0.08 * u,
  };
}

function sampleCatmullChain(pts: THREE.Vector3[], u: number, out: THREE.Vector3): THREE.Vector3 {
  const n = pts.length - 1;
  const scaled = Math.max(0, Math.min(n, u * n));
  const seg = Math.min(n - 1, Math.floor(scaled));
  const t = scaled - seg;
  const p0 = pts[Math.max(0, seg - 1)];
  const p1 = pts[seg];
  const p2 = pts[seg + 1];
  const p3 = pts[Math.min(n, seg + 2)];

  const t2 = t * t;
  const t3 = t2 * t;
  out.x =
    0.5 *
    (2 * p1.x +
      (-p0.x + p2.x) * t +
      (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
      (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
  out.y =
    0.5 *
    (2 * p1.y +
      (-p0.y + p2.y) * t +
      (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
      (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);
  out.z =
    0.5 *
    (2 * p1.z +
      (-p0.z + p2.z) * t +
      (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
      (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3);
  return out;
}
