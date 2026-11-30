import * as THREE from 'three';
import type { HeroAnimState } from '../types';
import {
  applyPoseToRig,
  blendPoseToward,
  createNeutralPose,
  HeroRig,
  layerUpperBodyPose,
  RigPose,
} from './HeroRig';
import { CollisionSphere, SpringChain, SpringValue } from './SpringPhysics';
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

const DEFAULT_ACTION_DURATIONS: Record<HeroAnimState, number> = {
  idle: 1.0,
  run: 0.72,
  sprint: 0.56,
  dash: 0.42,
  slash1: 0.44,
  slash2: 0.44,
  spinAttack: 0.72,
  bowShot: 0.62,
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

  // State machine
  private forcedState: HeroAnimState | null = null;
  private forcedCycleTime: number = 0;

  private activeAction: HeroAnimState | null = null;
  private actionTime: number = 0;
  private actionDuration: number = 0.45;
  private actionBlend: number = 0;

  // Locomotion accumulators
  private gaitPhase: number = 0;
  private prevGaitPhase: number = 0;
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

  // Footstep callback
  private onFootstep?: (worldPos: THREE.Vector3) => void;

  // Secondary spring physics (scarf Verlet chain + hair/bangs/tunic springs)
  private readonly scarfChain: SpringChain;
  private readonly hairPitchSpring = new SpringValue(0);
  private readonly hairYawSpring = new SpringValue(0);
  private readonly bangLeftSpring = new SpringValue(0);
  private readonly bangRightSpring = new SpringValue(0);
  private readonly flapSprings = [
    new SpringValue(0),
    new SpringValue(0),
    new SpringValue(0),
    new SpringValue(0),
  ];
  private prevPelvisY: number = 0;

  // Reusable scratch objects (zero per-frame GC churn)
  private readonly _anchorWorld = new THREE.Vector3();
  private readonly _forwardWorld = new THREE.Vector3();
  private readonly _invRootMat = new THREE.Matrix4();
  private readonly _footWorld = new THREE.Vector3();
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

  public triggerAction(state: HeroAnimState, duration?: number): void {
    if (state === 'idle' || state === 'run' || state === 'sprint') {
      return;
    }
    this.activeAction = state;
    this.actionTime = 0;
    this.actionDuration = duration ?? DEFAULT_ACTION_DURATIONS[state];
  }

  public forceState(state: HeroAnimState | null): void {
    if (this.forcedState !== state) {
      this.forcedState = state;
      this.forcedCycleTime = 0;
      if (state && isOneShotAction(state)) {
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
    const elapsed = input.elapsed;

    // Determine effective locomotion inputs (respecting forced showcase state!)
    let targetSpeed = clamp01(input.speedNormalized);
    let targetTurn = input.turnRate;
    let isSprint = input.isSprinting;

    if (this.forcedState !== null) {
      this.forcedCycleTime += dt;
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

    // Smooth locomotion parameters
    const speedLerp = 1 - Math.exp(-11 * dt);
    this.smoothedSpeed += (targetSpeed - this.smoothedSpeed) * speedLerp;
    const turnLerp = 1 - Math.exp(-8.5 * dt);
    this.smoothedTurn += (THREE.MathUtils.clamp(targetTurn, -4.5, 4.5) - this.smoothedTurn) * turnLerp;

    // Advance one-shot action timer cleanly (both live gameplay & ShowcaseMode triggerAction calls!)
    if (this.activeAction !== null) {
      this.actionTime += dt;
      if (this.actionTime >= this.actionDuration) {
        this.activeAction = null;
        this.actionTime = 0;
      }
    }

    // Update blinking & ear twitch autonomy
    const blinkVal = this.updateBlink(dt);
    this.updateEarTwitch(dt);

    // 1. Evaluate base locomotion pose (idle / run / sprint)
    this.resetPoseInPlace(this.basePose);
    if (this.smoothedSpeed < 0.04) {
      this.idleTime += dt;
      this.evaluateIdlePose(this.basePose, elapsed, this.idleTime);
    } else {
      this.idleTime = 0;
      const cadence = THREE.MathUtils.lerp(1.9, isSprint ? 3.25 : 2.55, this.smoothedSpeed);
      this.prevGaitPhase = this.gaitPhase;
      this.gaitPhase = (this.gaitPhase + dt * cadence) % 1.0;

      // Fire footstep callbacks at exact heel-strike phases
      if (this.onFootstep && this.activeAction !== 'dash' && this.activeAction !== 'spinAttack') {
        if (crossedPhase(this.prevGaitPhase, this.gaitPhase, 0.06)) {
          this.rig.leftFoot.getWorldPosition(this._footWorld);
          this.onFootstep(this._footWorld);
        } else if (crossedPhase(this.prevGaitPhase, this.gaitPhase, 0.56)) {
          this.rig.rightFoot.getWorldPosition(this._footWorld);
          this.onFootstep(this._footWorld);
        }
      }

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

    // 2. Evaluate active combat / special action pose & layer smoothly!
    const targetPose = this.basePose;
    let isDashingPose = false;
    let extraScarfTurbulence = 0;

    if (this.activeAction !== null) {
      const normT = clamp01(this.actionTime / Math.max(0.05, this.actionDuration));
      this.resetPoseInPlace(this.actionPose);

      switch (this.activeAction) {
        case 'slash1':
          this.evaluateSlash1Pose(this.actionPose, normT);
          extraScarfTurbulence = normT > 0.2 && normT < 0.65 ? 0.65 : 0.1;
          break;
        case 'slash2':
          this.evaluateSlash2Pose(this.actionPose, normT);
          extraScarfTurbulence = normT > 0.2 && normT < 0.65 ? 0.65 : 0.1;
          break;
        case 'bowShot':
          this.evaluateBowShotPose(this.actionPose, normT);
          break;
        case 'dash':
          this.evaluateDashPose(this.actionPose, normT);
          isDashingPose = normT > 0.08 && normT < 0.78;
          extraScarfTurbulence = 1.45;
          break;
        case 'spinAttack':
          this.evaluateSpinAttackPose(this.actionPose, normT);
          extraScarfTurbulence = normT > 0.22 && normT < 0.78 ? 2.1 : 0.3;
          break;
        case 'hurt':
          this.evaluateHurtPose(this.actionPose, normT);
          extraScarfTurbulence = 0.5;
          break;
        case 'death':
          this.evaluateHurtPose(this.actionPose, Math.min(1, normT * 1.4));
          extraScarfTurbulence = 0.25;
          break;
        case 'levelUp':
          this.evaluateLevelUpPose(this.actionPose, normT, elapsed);
          extraScarfTurbulence = 0.55;
          break;
      }

      if (isUpperBodyAction(this.activeAction)) {
        // Fast attack snap-in (first 12%), full authority through strike, smooth settle out (last 22%)
        const inW = remap(normT, 0, 0.12);
        const outW = 1 - remap(normT, 0.78, 1.0);
        const upperWeight = Math.min(inW, outW);
        layerUpperBodyPose(targetPose, this.actionPose, upperWeight);
      } else {
        // Full-body action: smooth blend in/out with base pose
        const inW = remap(normT, 0, 0.1);
        const outW = 1 - remap(normT, 0.84, 1.0);
        const fullWeight = Math.min(inW, outW);
        blendPoseToward(targetPose, this.actionPose, fullWeight);
      }
      this.actionBlend = Math.min(1, this.actionBlend + dt * 14);
    } else {
      this.actionBlend = Math.max(0, this.actionBlend - dt * 10);
    }

    // 3. Critically-smooth transition into currentPose (snappier during combat strikes!)
    const blendRate =
      this.activeAction === 'slash1' ||
      this.activeAction === 'slash2' ||
      this.activeAction === 'spinAttack' ||
      this.activeAction === 'dash'
        ? 26
        : 15;
    const poseAlpha = 1 - Math.exp(-blendRate * dt);
    blendPoseToward(this.currentPose, targetPose, poseAlpha);

    // Keep spinAttack 360° yaw crisp without smoothing backward across 2π!
    if (this.activeAction === 'spinAttack') {
      this.currentPose.bodyRot.y = targetPose.bodyRot.y;
    }

    // 4. Apply skeletal & facial pose to Three.js rig
    applyPoseToRig(this.rig, this.currentPose);

    // 5. Update world matrices, then drive secondary spring physics (scarf, hair, bangs, ears, tunic flaps!)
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

  // =========================================================================
  // IDLE POSE + CHARMING BOTW PERSONALITY FLOURISHES
  // =========================================================================
  private evaluateIdlePose(p: RigPose, elapsed: number, idleTime: number): void {
    const breath1 = Math.sin(elapsed * 1.85);
    const breath2 = Math.sin(elapsed * 0.72 + 0.8);
    const sway = Math.sin(elapsed * 0.92);

    // Heroic relaxed contrapposto: weight shifted slightly to right leg (-X), left foot forward & angled out
    p.pelvisOffset.x = -0.022 + sway * 0.012;
    p.pelvisOffset.y = -0.018 + breath1 * 0.006;
    p.pelvis.y = -0.14 + sway * 0.02;
    p.pelvis.z = 0.042 - sway * 0.014;

    // Counter-balanced S-curve spine
    p.spineLower.x = 0.02 + breath1 * 0.015;
    p.spineLower.y = 0.05;
    p.spineLower.z = -0.028 + sway * 0.01;

    p.spineUpper.x = 0.025 - breath1 * 0.02;
    p.spineUpper.y = 0.08;
    p.spineUpper.z = -0.02;

    p.chest.x = -0.02 - breath1 * 0.025;
    p.chest.y = 0.14;

    // Natural curious head gaze
    const glance = Math.sin(elapsed * 0.55) * 0.14 + Math.sin(elapsed * 1.15) * 0.05;
    p.neck.x = 0.03 + Math.sin(elapsed * 1.85 - 0.5) * 0.018;
    p.neck.y = -0.05 + glance * 0.35;
    p.head.x = -0.02 + breath2 * 0.025;
    p.head.y = -0.08 + glance * 0.65;
    p.head.z = Math.sin(elapsed * 0.63) * 0.045;

    // Grounded contrapposto legs (ZERO sliding, flat boots on ground!)
    p.leftHip.x = -0.11;
    p.leftHip.y = 0.22;
    p.leftHip.z = 0.055;
    p.leftShin.x = 0.17;
    p.leftFoot.x = -0.06;
    p.leftFoot.z = -0.045;

    p.rightHip.x = 0.05;
    p.rightHip.y = -0.12;
    p.rightHip.z = -0.045;
    p.rightShin.x = 0.06;
    p.rightFoot.x = -0.10;
    p.rightFoot.z = 0.035;

    // Relaxed arms: left arm poised casually, right arm holding Traveler's Broadsword heroically
    p.leftShoulder.z = 0.04 + breath1 * 0.022;
    p.leftUpperArm.x = 0.08 + breath2 * 0.03;
    p.leftUpperArm.z = 0.16 + breath1 * 0.018;
    p.leftForearm.x = -0.34 - breath1 * 0.03;
    p.leftHand.z = -0.08;

    p.rightShoulder.z = -0.04 - breath1 * 0.022;
    p.rightUpperArm.x = 0.06 + breath1 * 0.02;
    p.rightUpperArm.z = -0.26 - breath1 * 0.018;
    p.rightForearm.x = -0.52 + breath2 * 0.03;
    p.rightHand.y = 0.09;
    p.swordMount.x = Math.PI * 0.48;
    p.swordMount.z = -0.18;

    // Warm friendly expression & gentle eye glances
    p.face.mouth = 'neutral';
    p.face.eyeLookX = Math.sin(elapsed * 0.78) * 0.14;
    p.face.eyeLookY = Math.sin(elapsed * 0.45) * 0.08;
    p.face.browHeight = 0.001;
    p.swordGlow = 0.28 + Math.sin(elapsed * 2.2) * 0.08;

    // Charming Idle Personality Flourishes!
    // Triggers every ~5.2s (and first time around idleTime = 1.6s so Showcase always shows soul!)
    const period = 5.4;
    const localT = (idleTime + 3.6) % period;
    const flourishDur = 2.1;
    if (localT < flourishDur) {
      const ft = localT / flourishDur;
      const env = Math.sin(ft * Math.PI); // Smooth bell envelope 0 -> 1 -> 0
      const which = Math.floor((idleTime + 3.6) / period) % 3;
      this.flourishIndex = which;

      if (which === 0) {
        // Flourish A: Playful heroic broadsword wrist-twirl + proud warm smile!
        p.rightUpperArm.x = THREE.MathUtils.lerp(p.rightUpperArm.x, -0.58, env);
        p.rightUpperArm.z = THREE.MathUtils.lerp(p.rightUpperArm.z, -0.36, env);
        p.rightForearm.x = THREE.MathUtils.lerp(p.rightForearm.x, -0.85, env);
        const spinProgress = easeInOutCubic(remap(ft, 0.18, 0.78));
        p.swordMount.x = Math.PI * 0.54 + spinProgress * Math.PI * 2.0;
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
    const crouchBase = -0.055 - sprintMix * 0.045;
    p.pelvisOffset.y = crouchBase + bounceWave * (0.042 + sprintMix * 0.028) * speed;

    // Lateral weight shift over whichever leg is bearing weight!
    const weightSide = Math.sin(strideAngle); // + = left stance, - = right stance
    p.pelvisOffset.x = weightSide * 0.032 * speed;
    // Trendelenburg hip drop + pelvis counter-yaw
    p.pelvis.z = -weightSide * (0.055 + sprintMix * 0.025) * speed;
    p.pelvis.y = Math.cos(strideAngle) * (0.16 + sprintMix * 0.07) * speed;

    // Dynamic athletic forward lean proportional to speed & sprint
    const forwardLean = (0.16 + sprintMix * 0.22) * speed;
    p.pelvis.x = forwardLean * 0.35;
    p.spineLower.x = forwardLean * 0.42;
    p.spineUpper.x = forwardLean * 0.45;
    p.chest.x = forwardLean * 0.28 + bounceWave * 0.025;

    // Shoulder-vs-hip counter-rotation (fluid athletic S-twist!)
    const counterYaw = -Math.cos(strideAngle) * (0.24 + sprintMix * 0.11) * speed;
    p.spineLower.y = counterYaw * 0.25;
    p.spineUpper.y = counterYaw * 0.45;
    p.chest.y = counterYaw * 0.85;

    // Dynamic banking lean into turns!
    // turnRate > 0 = turning LEFT (+X) -> bank top toward +X (bodyRot.z < 0)
    const bankAngle = THREE.MathUtils.clamp(-turnRate * (0.12 + sprintMix * 0.06), -0.34, 0.34) * speed;
    p.bodyRot.z = bankAngle;
    p.spineUpper.z = bankAngle * 0.35;
    p.pelvisOffset.x -= bankAngle * 0.08;

    // Head stabilizes horizon & looks eagerly INTO turns!
    p.neck.x = -forwardLean * 0.55;
    p.head.x = -forwardLean * 0.45;
    p.head.y = THREE.MathUtils.clamp(turnRate * 0.14, -0.35, 0.35) - counterYaw * 0.38;
    p.head.z = -bankAngle * 0.45;

    // Left arm pumps athletically in opposite phase to left leg
    const armPhase = Math.cos(strideAngle); // + when left leg is back (so left arm drives forward!)
    p.leftShoulder.y = armPhase * 0.12 * speed;
    p.leftUpperArm.x = (-armPhase * (0.68 + sprintMix * 0.28) - 0.06) * speed;
    p.leftUpperArm.z = 0.16 + sprintMix * 0.08;
    p.leftForearm.x = -0.95 - sprintMix * 0.35 - Math.max(0, armPhase) * 0.38;
    p.leftHand.x = 0.08;

    // Right arm carries Traveler's Broadsword ergonomically angled out & back (iconic BotW run!)
    const rightSwing = -armPhase;
    p.rightShoulder.y = rightSwing * 0.08 * speed;
    p.rightUpperArm.x = (0.36 + sprintMix * 0.24 - rightSwing * 0.28) * speed;
    p.rightUpperArm.z = -0.28 - sprintMix * 0.12;
    p.rightForearm.x = -0.42 - Math.max(0, rightSwing) * 0.24;
    p.rightHand.y = 0.14;
    // Angle blade backward-outward safely clear of legs & tunic!
    p.swordMount.x = Math.PI * (0.64 + sprintMix * 0.1);
    p.swordMount.z = -0.22;

    // Determined athletic facial expression
    p.face.eyeSquint = 0.14 + sprintMix * 0.22;
    p.face.browLeftTilt = 0.12 + sprintMix * 0.14;
    p.face.browRightTilt = 0.12 + sprintMix * 0.14;
    p.face.eyeLookX = THREE.MathUtils.clamp(turnRate * 0.22, -0.65, 0.65);
    p.face.mouth = sprintMix > 0.4 ? 'fierce' : 'neutral';
    p.face.earPerk = sprintMix * 0.25;
  }

  // =========================================================================
  // SLASH 1 — FOREHAND DIAGONAL CLEAVE (HIGH-RIGHT -> LOW-LEFT)
  // =========================================================================
  private evaluateSlash1Pose(p: RigPose, t: number): void {
    p.swordInHand = true;
    p.swordGlow = 0.92;
    p.face.eyeSquint = 0.45;
    p.face.browLeftTilt = 0.34;
    p.face.browRightTilt = 0.34;
    p.face.browHeight = -0.004;
    p.face.mouth = t > 0.2 && t < 0.65 ? 'shout' : 'fierce';

    if (t < 0.22) {
      // Anticipation coil: wind torso RIGHT, raise sword high-back!
      const u = easeOutCubic(t / 0.22);
      p.spineLower.y = -0.22 * u;
      p.spineUpper.y = -0.34 * u;
      p.chest.y = -0.52 * u;
      p.chest.x = -0.1 * u;
      p.head.y = 0.56 * u;

      p.rightShoulder.z = -0.18 * u;
      p.rightUpperArm.x = -2.25 * u;
      p.rightUpperArm.y = -0.35 * u;
      p.rightUpperArm.z = -0.62 * u;
      p.rightForearm.x = -0.78 * u;
      p.swordMount.x = Math.PI * 0.62;
      p.swordMount.z = -0.18;

      // Left arm guards forward for dramatic balance
      p.leftUpperArm.x = -0.78 * u;
      p.leftUpperArm.z = 0.25 * u;
      p.leftForearm.x = -0.92 * u;
      p.trailStrength = u * 0.3;
    } else if (t < 0.56) {
      // Explosive diagonal forehand snap across body!
      const u = easeOutCubic((t - 0.22) / 0.34);
      p.spineLower.y = THREE.MathUtils.lerp(-0.22, 0.26, u);
      p.spineUpper.y = THREE.MathUtils.lerp(-0.34, 0.42, u);
      p.chest.y = THREE.MathUtils.lerp(-0.52, 0.68, u);
      p.chest.x = THREE.MathUtils.lerp(-0.1, 0.24, u);
      p.head.y = THREE.MathUtils.lerp(0.56, -0.62, u);

      // Sweeping wide forward diagonal arc completely clear of torso & left hip!
      const arcMid = Math.sin(u * Math.PI);
      p.rightShoulder.z = THREE.MathUtils.lerp(-0.18, 0.08, u);
      p.rightUpperArm.x = THREE.MathUtils.lerp(-2.25, -0.68, u) - arcMid * 0.44;
      p.rightUpperArm.y = THREE.MathUtils.lerp(-0.35, 0.36, u);
      p.rightUpperArm.z = THREE.MathUtils.lerp(-0.62, 0.28, u);
      p.rightForearm.x = THREE.MathUtils.lerp(-0.78, -0.18, u);
      p.swordMount.x = Math.PI * (0.62 + 0.24 * u);
      p.swordMount.z = THREE.MathUtils.lerp(-0.18, 0.18, u);

      // Left arm whips back for explosive torque counterweight
      p.leftUpperArm.x = THREE.MathUtils.lerp(-0.78, 0.62, u);
      p.leftUpperArm.z = THREE.MathUtils.lerp(0.25, 0.55, u);
      p.leftForearm.x = THREE.MathUtils.lerp(-0.92, -0.45, u);
      p.trailStrength = 1.0;
    } else {
      // Elastic follow-through & settle
      const u = easeInOutCubic((t - 0.56) / 0.44);
      const bounce = Math.sin(u * Math.PI) * 0.08;
      p.spineLower.y = THREE.MathUtils.lerp(0.26, 0.04, u);
      p.spineUpper.y = THREE.MathUtils.lerp(0.42, 0.06, u);
      p.chest.y = THREE.MathUtils.lerp(0.68, 0.12, u);
      p.chest.x = THREE.MathUtils.lerp(0.24, 0.02, u);
      p.head.y = THREE.MathUtils.lerp(-0.62, -0.08, u);

      p.rightUpperArm.x = THREE.MathUtils.lerp(-0.68, 0.14, u) + bounce;
      p.rightUpperArm.y = THREE.MathUtils.lerp(0.36, 0.0, u);
      p.rightUpperArm.z = THREE.MathUtils.lerp(0.28, -0.22, u);
      p.rightForearm.x = THREE.MathUtils.lerp(-0.18, -0.44, u);
      p.swordMount.x = Math.PI * THREE.MathUtils.lerp(0.86, 0.54, u);
      p.swordMount.z = THREE.MathUtils.lerp(0.18, -0.14, u);

      p.leftUpperArm.x = THREE.MathUtils.lerp(0.62, 0.08, u);
      p.leftUpperArm.z = THREE.MathUtils.lerp(0.55, 0.16, u);
      p.leftForearm.x = THREE.MathUtils.lerp(-0.45, -0.34, u);
      p.trailStrength = Math.max(0, 1 - u * 2.4);
    }
  }

  // =========================================================================
  // SLASH 2 — RISING BACKHAND CROSS-SWEEP (LOW-LEFT -> HIGH-RIGHT)
  // =========================================================================
  private evaluateSlash2Pose(p: RigPose, t: number): void {
    p.swordInHand = true;
    p.swordGlow = 0.96;
    p.face.eyeSquint = 0.5;
    p.face.browLeftTilt = 0.36;
    p.face.browRightTilt = 0.36;
    p.face.browHeight = -0.004;
    p.face.mouth = t > 0.2 && t < 0.62 ? 'shout' : 'fierce';

    if (t < 0.2) {
      // Low-left forward coil anticipation (cleanly clear of torso & hip!)
      const u = easeOutCubic(t / 0.2);
      p.spineLower.y = 0.24 * u;
      p.spineUpper.y = 0.36 * u;
      p.chest.y = 0.56 * u;
      p.chest.x = 0.22 * u;
      p.head.y = -0.52 * u;

      p.rightUpperArm.x = -0.72 * u;
      p.rightUpperArm.y = 0.34 * u;
      p.rightUpperArm.z = 0.28 * u;
      p.rightForearm.x = -0.46 * u;
      p.swordMount.x = Math.PI * 0.72;
      p.swordMount.z = 0.22;

      p.leftUpperArm.x = 0.42 * u;
      p.leftUpperArm.z = 0.45 * u;
      p.leftForearm.x = -0.55 * u;
      p.trailStrength = u * 0.35;
    } else if (t < 0.58) {
      // Rising explosive backhand diagonal sweep!
      const u = easeOutCubic((t - 0.2) / 0.38);
      const arcMid = Math.sin(u * Math.PI);
      p.spineLower.y = THREE.MathUtils.lerp(0.24, -0.26, u);
      p.spineUpper.y = THREE.MathUtils.lerp(0.36, -0.42, u);
      p.chest.y = THREE.MathUtils.lerp(0.56, -0.66, u);
      p.chest.x = THREE.MathUtils.lerp(0.22, -0.14, u);
      p.head.y = THREE.MathUtils.lerp(-0.52, 0.58, u);

      p.rightShoulder.z = THREE.MathUtils.lerp(0.08, -0.22, u);
      p.rightUpperArm.x = THREE.MathUtils.lerp(-0.72, -2.05, u) - arcMid * 0.32;
      p.rightUpperArm.y = THREE.MathUtils.lerp(0.34, -0.48, u);
      p.rightUpperArm.z = THREE.MathUtils.lerp(0.28, -0.82, u);
      p.rightForearm.x = THREE.MathUtils.lerp(-0.46, -0.14, u);
      p.swordMount.x = Math.PI * (0.72 + 0.16 * u);
      p.swordMount.z = THREE.MathUtils.lerp(0.22, -0.28, u);

      p.leftUpperArm.x = THREE.MathUtils.lerp(0.42, -0.55, u);
      p.leftUpperArm.z = THREE.MathUtils.lerp(0.45, 0.32, u);
      p.leftForearm.x = THREE.MathUtils.lerp(-0.55, -0.88, u);
      p.trailStrength = 1.0;
    } else {
      // Graceful settle back to combat guard
      const u = easeInOutCubic((t - 0.58) / 0.42);
      p.spineLower.y = THREE.MathUtils.lerp(-0.26, 0.04, u);
      p.spineUpper.y = THREE.MathUtils.lerp(-0.42, 0.06, u);
      p.chest.y = THREE.MathUtils.lerp(-0.66, 0.12, u);
      p.chest.x = THREE.MathUtils.lerp(-0.14, 0.02, u);
      p.head.y = THREE.MathUtils.lerp(0.58, -0.08, u);

      p.rightUpperArm.x = THREE.MathUtils.lerp(-2.05, 0.14, u);
      p.rightUpperArm.y = THREE.MathUtils.lerp(-0.48, 0, u);
      p.rightUpperArm.z = THREE.MathUtils.lerp(-0.88, -0.22, u);
      p.rightForearm.x = THREE.MathUtils.lerp(-0.14, -0.44, u);
      p.swordMount.x = Math.PI * THREE.MathUtils.lerp(0.88, 0.54, u);
      p.swordMount.z = THREE.MathUtils.lerp(-0.3, -0.14, u);

      p.leftUpperArm.x = THREE.MathUtils.lerp(-0.55, 0.08, u);
      p.leftUpperArm.z = THREE.MathUtils.lerp(0.32, 0.16, u);
      p.leftForearm.x = THREE.MathUtils.lerp(-0.88, -0.34, u);
      p.trailStrength = Math.max(0, 1 - u * 2.5);
    }
  }

  // =========================================================================
  // SPIN ATTACK — ICONIC ZELDA COIL -> 360° CYCLONE HALO SLASH!
  // =========================================================================
  private evaluateSpinAttackPose(p: RigPose, t: number): void {
    p.swordInHand = true;
    p.swordGlow = 1.0;
    p.face.eyeSquint = 0.62;
    p.face.browLeftTilt = 0.42;
    p.face.browRightTilt = 0.42;
    p.face.browHeight = -0.005;
    p.face.mouth = t > 0.18 && t < 0.78 ? 'shout' : 'fierce';

    if (t < 0.24) {
      // Deep coiled Zelda charge crouch!
      const u = easeOutCubic(t / 0.24);
      p.pelvisOffset.y = -0.23 * u;
      p.pelvis.x = 0.24 * u;
      p.pelvis.y = -0.45 * u;
      p.spineLower.x = 0.18 * u;
      p.spineUpper.x = 0.18 * u;
      p.chest.y = -0.68 * u;
      p.head.y = 0.78 * u;
      p.head.x = -0.26 * u;

      // Wide grounded crouch stance
      p.leftHip.x = -0.78 * u;
      p.leftHip.z = 0.18 * u;
      p.leftShin.x = 1.15 * u;
      p.leftFoot.x = -0.38 * u;

      p.rightHip.x = -0.48 * u;
      p.rightHip.z = -0.18 * u;
      p.rightShin.x = 0.92 * u;
      p.rightFoot.x = -0.44 * u;

      // Sword coiled far back-right, blade charged bright cyan!
      p.rightUpperArm.x = 0.55 * u;
      p.rightUpperArm.z = -0.95 * u;
      p.rightForearm.x = -0.65 * u;
      p.swordMount.x = Math.PI * 0.78;
      p.swordMount.z = -0.32;

      // Left arm guards front
      p.leftUpperArm.x = -0.92 * u;
      p.leftUpperArm.z = -0.25 * u;
      p.leftForearm.x = -1.15 * u;
      p.trailStrength = u * 0.4;
    } else if (t < 0.76) {
      // Blazing 360° cyclone spin!
      const u = easeInOutCubic((t - 0.24) / 0.52);
      const lift = Math.sin(u * Math.PI);
      p.bodyRot.y = u * Math.PI * 2.0; // Full 360° counter-clockwise heroic cyclone!
      p.bodyRot.x = 0.16 * lift;
      p.bodyOffset.y = 0.13 * lift;

      p.pelvisOffset.y = THREE.MathUtils.lerp(-0.23, -0.09, lift);
      p.chest.x = 0.16;
      p.chest.y = 0.35;
      p.head.y = -0.22;

      // Dynamic spinning airborne legs
      p.leftHip.x = -0.42 - lift * 0.22;
      p.leftShin.x = 0.72 + lift * 0.28;
      p.leftFoot.x = 0.22 * lift;

      p.rightHip.x = 0.25 * lift - 0.15;
      p.rightShin.x = 0.55 + lift * 0.32;
      p.rightFoot.x = 0.25 * lift;

      // Right sword arm sweeps fully extended horizontally carving full 360° halo!
      p.rightUpperArm.x = -1.48;
      p.rightUpperArm.z = -0.92;
      p.rightForearm.x = -0.12;
      p.swordMount.x = Math.PI * 0.88;
      p.swordMount.z = -0.12;

      // Left arm extends opposite for centrifugal poise
      p.leftUpperArm.x = -0.45;
      p.leftUpperArm.z = 1.18;
      p.leftForearm.x = -0.32;
      p.trailStrength = 1.0;
    } else {
      // Springy knee-absorbing landing settle
      const u = easeOutCubic((t - 0.76) / 0.24);
      const absorb = Math.sin(u * Math.PI);
      p.bodyRot.y = Math.PI * 2.0;
      p.pelvisOffset.y = -0.14 * absorb;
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
      p.trailStrength = Math.max(0, 1 - u * 2.5);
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

    if (t < 0.14) {
      // Crisp squash anticipation crouch
      const u = easeOutCubic(t / 0.14);
      p.pelvisOffset.y = -0.19 * u;
      p.spineLower.x = 0.22 * u;
      p.spineUpper.x = 0.22 * u;
      p.head.x = -0.32 * u;

      p.leftHip.x = -0.72 * u;
      p.leftShin.x = 1.12 * u;
      p.leftFoot.x = -0.38 * u;

      p.rightHip.x = -0.58 * u;
      p.rightShin.x = 0.98 * u;
      p.rightFoot.x = -0.38 * u;

      p.leftUpperArm.x = 0.45 * u;
      p.rightUpperArm.x = 0.55 * u;
      p.rightUpperArm.z = -0.32 * u;
      p.swordMount.x = Math.PI * 0.65;
    } else if (t < 0.74) {
      // Explosive aerodynamic wind-step lunge!
      const u = (t - 0.14) / 0.60;
      const lift = Math.sin(u * Math.PI);
      p.bodyOffset.y = 0.11 * lift;
      p.bodyRot.x = 0.42;
      p.pelvisOffset.y = -0.04;
      p.pelvis.y = 0.18;
      p.spineLower.x = 0.14;
      p.spineUpper.x = 0.16;
      p.chest.y = -0.24;
      p.neck.x = -0.32;
      p.head.x = -0.36;
      p.head.y = 0.12;

      // Dynamic tucked air-stride: left knee drives forward, right leg streaks back!
      p.leftHip.x = -1.05;
      p.leftShin.x = 1.25;
      p.leftFoot.x = 0.35;

      p.rightHip.x = 0.62;
      p.rightShin.x = 0.48;
      p.rightFoot.x = 0.45;

      // Left arm spears forward cutting the wind, right sword arm sweeps sleekly back!
      p.leftUpperArm.x = -1.32;
      p.leftUpperArm.z = 0.18;
      p.leftForearm.x = -0.45;

      p.rightUpperArm.x = 1.05;
      p.rightUpperArm.z = -0.38;
      p.rightForearm.x = -0.24;
      p.swordMount.x = Math.PI * 0.78;
      p.swordMount.z = -0.18;
      p.trailStrength = 0.72;
    } else {
      // Springy knee-absorbing landing recovery
      const u = easeOutCubic((t - 0.74) / 0.26);
      const absorb = Math.sin(u * Math.PI);
      p.bodyRot.x = THREE.MathUtils.lerp(0.42, 0, u);
      p.pelvisOffset.y = -0.14 * absorb;
      p.spineLower.x = THREE.MathUtils.lerp(0.14, 0.04, u);
      p.spineUpper.x = THREE.MathUtils.lerp(0.16, 0.04, u);
      p.head.x = THREE.MathUtils.lerp(-0.36, -0.04, u);

      p.leftHip.x = THREE.MathUtils.lerp(-1.05, -0.14, u);
      p.leftShin.x = THREE.MathUtils.lerp(1.25, 0.25, u) + absorb * 0.35;
      p.leftFoot.x = -0.28 * absorb;

      p.rightHip.x = THREE.MathUtils.lerp(0.62, 0.06, u);
      p.rightShin.x = THREE.MathUtils.lerp(0.48, 0.12, u) + absorb * 0.3;
      p.rightFoot.x = -0.22 * absorb;

      p.leftUpperArm.x = THREE.MathUtils.lerp(-1.32, 0.08, u);
      p.rightUpperArm.x = THREE.MathUtils.lerp(1.05, 0.14, u);
      p.rightUpperArm.z = THREE.MathUtils.lerp(-0.38, -0.22, u);
      p.swordMount.x = Math.PI * THREE.MathUtils.lerp(0.78, 0.54, u);
      p.trailStrength = Math.max(0, 0.5 * (1 - u));
    }
  }

  // =========================================================================
  // BOW SHOT — CRISP ARCHER SIDE-STANCE AIMING DEAD-STRAIGHT FORWARD (+Z)!
  // =========================================================================
  private evaluateBowShotPose(p: RigPose, t: number): void {
    // Dock broadsword coaxially into back scabbard while wielding Ancient Energy Bow!
    p.swordInHand = t > 0.88;
    p.face.eyeSquint = 0.52;
    p.face.browLeftTilt = 0.28;
    p.face.browRightTilt = 0.32;
    p.face.browHeight = -0.003;
    p.face.mouth = 'fierce';

    // Total torso yaw = -1.36 rad (-78° right) so left shoulder (+X) points straight forward (+Z)!
    // leftUpperArm.z = +1.52 raises left arm straight along +X (world +Z forward!),
    // leftUpperArm.y = +0.20 fine-aligns arrow dead-center along +Z, and leftHand.y = +PI/2 keeps bow vertical!
    if (t < 0.28) {
      const u = easeOutCubic(t / 0.28);
      p.spineLower.y = -0.26 * u;
      p.spineUpper.y = -0.45 * u;
      p.chest.y = -0.65 * u;
      p.neck.y = 0.50 * u;
      p.head.y = 0.86 * u;

      p.leftShoulder.z = 0.05 * u;
      p.leftUpperArm.x = 0.0;
      p.leftUpperArm.y = 0.20 * u;
      p.leftUpperArm.z = 1.52 * u;
      p.leftForearm.x = -0.05 * u;
      p.leftHand.y = Math.PI * 0.5 * u;

      // Right drawing elbow raises horizontally to cheek height pulling glowing string straight back!
      p.rightShoulder.z = -0.14 * u;
      p.rightUpperArm.x = -0.22 * u;
      p.rightUpperArm.y = 0.58 * u;
      p.rightUpperArm.z = -1.46 * u;
      p.rightForearm.x = -1.92 * u;

      p.bowAmount = u;
      p.bowDrawPull = easeInOutCubic(remap(t, 0.06, 0.28));
    } else if (t < 0.54) {
      const tremor = Math.sin(t * 75) * 0.012;
      p.spineLower.y = -0.26;
      p.spineUpper.y = -0.45;
      p.chest.y = -0.65;
      p.neck.y = 0.50;
      p.head.y = 0.86;

      p.leftShoulder.z = 0.05;
      p.leftUpperArm.x = tremor;
      p.leftUpperArm.y = 0.20;
      p.leftUpperArm.z = 1.52;
      p.leftForearm.x = -0.05;
      p.leftHand.y = Math.PI * 0.5;

      p.rightShoulder.z = -0.16;
      p.rightUpperArm.x = -0.22;
      p.rightUpperArm.y = 0.52;
      p.rightUpperArm.z = -1.50;
      p.rightForearm.x = -1.98;

      p.bowAmount = 1.0;
      p.bowDrawPull = 1.0;
    } else if (t < 0.74) {
      // Snappy archer release recoil!
      const u = easeOutCubic((t - 0.54) / 0.20);
      p.spineLower.y = -0.26;
      p.spineUpper.y = -0.45;
      p.chest.y = -0.65 - u * 0.1;
      p.neck.y = 0.50;
      p.head.y = 0.88;

      // Left bow arm kicks gently upward from shot impulse
      p.leftShoulder.z = 0.05 + u * 0.08;
      p.leftUpperArm.x = 0;
      p.leftUpperArm.y = 0.20;
      p.leftUpperArm.z = 1.52 + u * 0.16;
      p.leftForearm.x = -0.08;
      p.leftHand.y = Math.PI * 0.5;

      // Right drawing hand snaps cleanly back behind cheek/shoulder!
      p.rightShoulder.z = -0.16;
      p.rightUpperArm.x = -0.22;
      p.rightUpperArm.y = 0.52 - u * 0.58;
      p.rightUpperArm.z = -1.50;
      p.rightForearm.x = -1.98 + u * 0.65;

      p.bowAmount = 1.0;
      p.bowDrawPull = Math.max(0, 1 - u * 4.5);
    } else {
      const u = easeInOutCubic((t - 0.74) / 0.26);
      p.spineLower.y = THREE.MathUtils.lerp(-0.26, 0, u);
      p.spineUpper.y = THREE.MathUtils.lerp(-0.45, 0, u);
      p.chest.y = THREE.MathUtils.lerp(-0.75, 0.12, u);
      p.neck.y = THREE.MathUtils.lerp(0.50, 0, u);
      p.head.y = THREE.MathUtils.lerp(0.88, -0.08, u);

      p.leftUpperArm.x = THREE.MathUtils.lerp(0, 0.08, u);
      p.leftUpperArm.y = THREE.MathUtils.lerp(0.20, 0, u);
      p.leftUpperArm.z = THREE.MathUtils.lerp(1.68, 0.16, u);
      p.leftForearm.x = THREE.MathUtils.lerp(-0.08, -0.34, u);
      p.leftHand.y = THREE.MathUtils.lerp(Math.PI * 0.5, 0, u);

      p.rightUpperArm.x = THREE.MathUtils.lerp(-0.22, 0.14, u);
      p.rightUpperArm.y = THREE.MathUtils.lerp(-0.06, 0, u);
      p.rightUpperArm.z = THREE.MathUtils.lerp(-1.50, -0.22, u);
      p.rightForearm.x = THREE.MathUtils.lerp(-1.33, -0.44, u);
      p.swordMount.x = Math.PI * 0.54;

      p.bowAmount = Math.max(0, 1 - u * 1.4);
      p.bowDrawPull = 0;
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

  // =========================================================================
  // SECONDARY SPRING PHYSICS: SCARF, HAIR PONYTAIL, BANGS, EARS, TUNIC FLAPS
  // =========================================================================
  private updateSecondaryPhysics(
    dt: number,
    elapsed: number,
    input: AnimatorUpdateInput,
    extraTurbulence: number
  ): void {
    const speed = this.smoothedSpeed;

    // 1. World-space 6-segment Verlet scarf simulation with torso/head collision spheres!
    this.rig.scarfAnchor.getWorldPosition(this._anchorWorld);
    this._forwardWorld.set(Math.sin(input.facingAngle), 0, Math.cos(input.facingAngle));

    // Update world-space body + shield colliders so scarf NEVER clips through Kael's torso or Hylian Shield!
    this.rig.chest.getWorldPosition(this._colliders[0].center);
    this._colliders[0].center.y -= 0.02;
    this._colliders[0].radius = 0.23;

    this.rig.pelvis.getWorldPosition(this._colliders[1].center);
    this._colliders[1].radius = 0.22;

    this.rig.head.getWorldPosition(this._colliders[2].center);
    this._colliders[2].center.y += 0.12;
    this._colliders[2].radius = 0.18;

    this.rig.shieldColliderAnchor.getWorldPosition(this._colliders[3].center);
    this._colliders[3].radius = 0.25;

    // Synthesize aerodynamic velocity during showcase run/sprint/dash (even when hero stands at origin!)
    this._simVel.copy(input.worldVelocity);
    if (this._simVel.lengthSq() < 0.15 && (speed > 0.1 || this.activeAction === 'dash')) {
      const virtualSpeed = this.activeAction === 'dash' ? 11.5 : speed * 7.2;
      this._simVel.copy(this._forwardWorld).multiplyScalar(virtualSpeed);
    }
    if (input.windDir) {
      this._simVel.x -= input.windDir.x * 1.4;
      this._simVel.z -= input.windDir.y * 1.4;
    }

    this.scarfChain.update(
      dt,
      this._anchorWorld,
      this._forwardWorld,
      this._simVel,
      this._colliders,
      extraTurbulence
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
      const roll = Math.sin(elapsed * 4.2 - u * 4.2) * (0.14 + speed * 0.18) * u;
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

    // 2. Hair ponytail & front bangs spring lag (bounces with footsteps & flutters in breeze!)
    const pelvisVelY = (this.currentPose.pelvisOffset.y - this.prevPelvisY) / Math.max(0.001, dt);
    this.prevPelvisY = this.currentPose.pelvisOffset.y;

    const breeze = Math.sin(elapsed * 2.6) * 0.08 + Math.sin(elapsed * 5.1) * 0.04;
    const hairTargetPitch =
      0.15 + speed * 0.55 + extraTurbulence * 0.25 - THREE.MathUtils.clamp(pelvisVelY * 0.22, -0.35, 0.35) + breeze;
    const hairTargetYaw =
      THREE.MathUtils.clamp(-this.smoothedTurn * 0.22, -0.45, 0.45) + Math.sin(elapsed * 3.1) * (0.08 + speed * 0.12);

    this.rig.hairTuft.rotation.x = this.hairPitchSpring.update(hairTargetPitch, 85, 9.5, dt);
    this.rig.hairTuft.rotation.y = this.hairYawSpring.update(hairTargetYaw, 75, 9.0, dt);

    const bangBounce = THREE.MathUtils.clamp(-pelvisVelY * 0.12, -0.18, 0.18) + breeze * 0.55;
    this.rig.bangLeft.rotation.z = this.bangLeftSpring.update(0.04 + bangBounce + speed * 0.1, 110, 11, dt);
    this.rig.bangRight.rotation.z = this.bangRightSpring.update(-0.04 - bangBounce - speed * 0.1, 110, 11, dt);

    // 3. Pointed Hylian Ears (emotion perk + adorable random idle twitches!)
    const basePerk = this.currentPose.face.earPerk * 0.24;
    const twitchL = this.earTwitchSide >= 0 ? this.earTwitchAmount : 0;
    const twitchR = this.earTwitchSide <= 0 ? this.earTwitchAmount : 0;
    this.rig.earLeft.rotation.z = basePerk + twitchL * 0.22;
    this.rig.earRight.rotation.z = -basePerk - twitchR * 0.22;
    this.rig.earLeft.rotation.y = -this.currentPose.face.earPerk * 0.12;
    this.rig.earRight.rotation.y = this.currentPose.face.earPerk * 0.12;

    // 4. Dynamic Tunic Skirt Flaps (zero thigh clipping during full sprint/crouch/spin!)
    const frontLegLift = Math.max(0, -this.currentPose.leftHip.x, -this.currentPose.rightHip.x);
    const backLegLift = Math.max(0, this.currentPose.leftHip.x, this.currentPose.rightHip.x);
    const centrifugal = extraTurbulence * 0.28;

    // Flap 0: Front (+Z) -> negative rotation.x swings bottom outward (+Z)
    const f0 = -Math.min(0.85, frontLegLift * 0.72 + 0.08 + centrifugal * 0.5) - breeze * 0.25;
    // Flap 1: Back (rotated Y=PI) -> negative local rotation.x swings bottom outward (-Z)
    const f1 = -Math.min(0.95, backLegLift * 0.75 + speed * 0.34 + 0.1 + centrifugal) + breeze * 0.35;
    // Flap 2 & 3: Left & Right (rotated Y=±PI/2) -> negative local rotation.x flares bottom outward!
    const f2 = -Math.min(0.65, 0.12 + speed * 0.18 + centrifugal * 0.9 + Math.max(0, this.currentPose.leftHip.z) * 0.8) - breeze * 0.2;
    const f3 = -Math.min(0.65, 0.12 + speed * 0.18 + centrifugal * 0.9 + Math.max(0, -this.currentPose.rightHip.z) * 0.8) + breeze * 0.2;

    this.rig.tunicFlaps[0].rotation.x = this.flapSprings[0].update(f0, 120, 12, dt);
    this.rig.tunicFlaps[1].rotation.x = this.flapSprings[1].update(f1, 110, 11, dt);
    this.rig.tunicFlaps[2].rotation.x = this.flapSprings[2].update(f2, 115, 11, dt);
    this.rig.tunicFlaps[3].rotation.x = this.flapSprings[3].update(f3, 115, 11, dt);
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

function crossedPhase(prev: number, curr: number, target: number): boolean {
  if (prev <= curr) {
    return prev < target && curr >= target;
  }
  // Wrapped around 1.0 -> 0.0
  return prev < target || curr >= target;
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
