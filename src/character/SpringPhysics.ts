import * as THREE from 'three';

const TWO_PI = Math.PI * 2;

/**
 * Wraps an angle in radians cleanly into [-PI, PI].
 */
export function wrapAngleRad(angle: number): number {
  let a = (angle + Math.PI) % TWO_PI;
  if (a < 0) a += TWO_PI;
  return a - Math.PI;
}

/**
 * Analytical critically-damped 1D spring (zeta = 1) for zero-overshoot, frame-rate-independent
 * pose blending and secondary motion.
 */
export class CritSpringValue {
  public value: number;
  public velocity: number = 0;

  constructor(initial: number = 0) {
    this.value = initial;
  }

  public reset(val: number): void {
    this.value = val;
    this.velocity = 0;
  }

  public update(target: number, omega: number, dt: number): number {
    const safeDt = Math.min(Math.max(dt, 0.0001), 0.05);
    const w = Math.max(0.01, omega);
    const exp = Math.exp(-w * safeDt);
    const dx = this.value - target;
    const temp = (this.velocity + w * dx) * safeDt;
    this.velocity = (this.velocity - w * temp) * exp;
    this.value = target + (dx + temp) * exp;
    return this.value;
  }
}

/**
 * Analytical critically-damped 1D angular spring (zeta = 1) wrapping shortest path modulo 2*PI.
 * Prevents 360-degree backward unwinds on yaw spins or weapon twirls.
 */
export class CritSpringAngle {
  public value: number;
  public velocity: number = 0;

  constructor(initial: number = 0) {
    this.value = wrapAngleRad(initial);
  }

  public reset(val: number): void {
    this.value = wrapAngleRad(val);
    this.velocity = 0;
  }

  public update(target: number, omega: number, dt: number): number {
    const safeDt = Math.min(Math.max(dt, 0.0001), 0.05);
    const w = Math.max(0.01, omega);
    const exp = Math.exp(-w * safeDt);
    const dx = wrapAngleRad(this.value - target);
    const temp = (this.velocity + w * dx) * safeDt;
    this.velocity = (this.velocity - w * temp) * exp;
    this.value = wrapAngleRad(target + (dx + temp) * exp);
    return this.value;
  }
}

/**
 * Analytical underdamped 1D spring (0 < zeta < 1) for elastic blade/hair/tunic follow-through
 * with controlled overshoot.
 */
export class ElasticSpringValue {
  public value: number;
  public velocity: number = 0;

  constructor(initial: number = 0) {
    this.value = initial;
  }

  public reset(val: number): void {
    this.value = val;
    this.velocity = 0;
  }

  public update(target: number, omega: number, zeta: number, dt: number): number {
    const safeDt = Math.min(Math.max(dt, 0.0001), 0.05);
    const w = Math.max(0.01, omega);
    const z = Math.min(Math.max(zeta, 0.05), 0.99);
    const wd = w * Math.sqrt(1 - z * z);
    const dx = this.value - target;
    const b = (this.velocity + z * w * dx) / wd;
    const exp = Math.exp(-z * w * safeDt);
    const cos = Math.cos(wd * safeDt);
    const sin = Math.sin(wd * safeDt);
    this.value = target + exp * (dx * cos + b * sin);
    this.velocity = exp * ((-z * w * dx + wd * b) * cos + (-z * w * b - wd * dx) * sin);
    return this.value;
  }
}

/**
 * Damped 1D spring for organic secondary motion (ears, bangs, tunic flaps, squash/stretch).
 */
export class SpringValue {
  public value: number;
  public velocity: number = 0;

  constructor(initial: number = 0) {
    this.value = initial;
  }

  public reset(val: number): void {
    this.value = val;
    this.velocity = 0;
  }

  public update(target: number, stiffness: number, damping: number, dt: number): number {
    const safeDt = Math.min(dt, 0.05);
    const force = (target - this.value) * stiffness;
    this.velocity += force * safeDt;
    this.velocity *= Math.exp(-damping * safeDt);
    this.value += this.velocity * safeDt;
    return this.value;
  }
}

/**
 * Critically-damped 3D spring for hair tuft / ponytail lag and elastic follow-through.
 */
export class SpringVec3 {
  public value: THREE.Vector3;
  public velocity: THREE.Vector3 = new THREE.Vector3();

  constructor(initial?: THREE.Vector3) {
    this.value = initial ? initial.clone() : new THREE.Vector3();
  }

  public reset(val: THREE.Vector3): void {
    this.value.copy(val);
    this.velocity.set(0, 0, 0);
  }

  public update(target: THREE.Vector3, stiffness: number, damping: number, dt: number): THREE.Vector3 {
    const safeDt = Math.min(dt, 0.05);
    const dx = target.x - this.value.x;
    const dy = target.y - this.value.y;
    const dz = target.z - this.value.z;
    this.velocity.x += dx * stiffness * safeDt;
    this.velocity.y += dy * stiffness * safeDt;
    this.velocity.z += dz * stiffness * safeDt;
    const damp = Math.exp(-damping * safeDt);
    this.velocity.multiplyScalar(damp);
    this.value.addScaledVector(this.velocity, safeDt);
    return this.value;
  }
}

export interface CollisionSphere {
  center: THREE.Vector3;
  radius: number;
}

export interface SpringChainConfig {
  segmentCount: number;
  segmentLength: number;
  gravity: number;
  drag: number;
  windStrength: number;
  stiffness: number;
  backBias: number;
}

/**
 * Real-time Verlet/damped chain physics for Kael's 6-segment flowing adventurer scarf.
 * Simulates in world space with length constraints, organic Hyrule wind gusts,
 * centrifugal spin whip, teleport guards, and torso/head collision push-out so it never clips.
 */
export class SpringChain {
  public readonly points: THREE.Vector3[] = [];
  private readonly prevPoints: THREE.Vector3[] = [];
  private readonly config: SpringChainConfig;
  private initialized: boolean = false;
  private time: number = 0;

  // Scratch vectors to avoid per-frame allocations
  private readonly _delta = new THREE.Vector3();
  private readonly _vel = new THREE.Vector3();
  private readonly _wind = new THREE.Vector3();
  private readonly _backDir = new THREE.Vector3();
  private readonly _prevBackDir = new THREE.Vector3(0, 0, -1);
  private readonly _prevHeroVel = new THREE.Vector3();
  private readonly _accel = new THREE.Vector3();
  private readonly _sideDir = new THREE.Vector3();
  private readonly _up = new THREE.Vector3(0, 1, 0);

  constructor(config: SpringChainConfig) {
    this.config = config;
    const totalPoints = config.segmentCount + 1;
    for (let i = 0; i < totalPoints; i++) {
      this.points.push(new THREE.Vector3(0, 1.3 - i * config.segmentLength * 0.6, -i * config.segmentLength * 0.8));
      this.prevPoints.push(this.points[i].clone());
    }
  }

  public reset(anchorWorld: THREE.Vector3, forwardWorld: THREE.Vector3): void {
    this._backDir.copy(forwardWorld).negate().normalize();
    if (this._backDir.lengthSq() < 0.01) {
      this._backDir.set(0, 0, -1);
    }
    this._prevBackDir.copy(this._backDir);
    this._prevHeroVel.set(0, 0, 0);
    for (let i = 0; i < this.points.length; i++) {
      const dist = i * this.config.segmentLength;
      this.points[i].set(
        anchorWorld.x + this._backDir.x * dist * 0.85,
        anchorWorld.y - dist * 0.45,
        anchorWorld.z + this._backDir.z * dist * 0.85
      );
      this.prevPoints[i].copy(this.points[i]);
    }
    this.initialized = true;
  }

  public update(
    dt: number,
    anchorWorld: THREE.Vector3,
    forwardWorld: THREE.Vector3,
    heroVelocity: THREE.Vector3,
    colliders: CollisionSphere[],
    extraTurbulence: number = 0,
    floorY: number = 0.08
  ): void {
    const safeDt = Math.min(Math.max(dt, 0.0001), 0.04);
    this.time += safeDt;

    if (!this.initialized) {
      this.reset(anchorWorld, forwardWorld);
      return;
    }

    // Teleport guard: if anchor moved very far in a single tick (e.g. showcase reset), shift cleanly
    const anchorJump = this.points[0].distanceTo(anchorWorld);
    if (anchorJump > 2.2) {
      this.reset(anchorWorld, forwardWorld);
      return;
    }

    this._backDir.copy(forwardWorld).negate();
    this._backDir.y = 0;
    if (this._backDir.lengthSq() < 0.001) {
      this._backDir.set(0, 0, -1);
    } else {
      this._backDir.normalize();
    }
    this._sideDir.crossVectors(this._up, this._backDir).normalize();

    // Angular turn rate & horizontal acceleration for centrifugal turn whip and stop/start inertia
    const crossY = this._prevBackDir.x * this._backDir.z - this._prevBackDir.z * this._backDir.x;
    const dotBack = THREE.MathUtils.clamp(
      this._prevBackDir.x * this._backDir.x + this._prevBackDir.z * this._backDir.z,
      -1,
      1
    );
    const yawDelta = Math.atan2(crossY, dotBack);
    const turnOmega = THREE.MathUtils.clamp(yawDelta / safeDt, -11, 11);
    this._prevBackDir.copy(this._backDir);

    this._accel
      .set(
        (heroVelocity.x - this._prevHeroVel.x) / safeDt,
        0,
        (heroVelocity.z - this._prevHeroVel.z) / safeDt
      )
      .clampLength(0, 26);
    this._prevHeroVel.copy(heroVelocity);

    const speed = Math.hypot(heroVelocity.x, heroVelocity.z);
    const dragFactor = Math.exp(-this.config.drag * safeDt);
    const dtSq = safeDt * safeDt;

    // Pin root point
    this.points[0].copy(anchorWorld);
    this.prevPoints[0].copy(anchorWorld);

    // Base Hyrule breeze: gentle organic drape at idle, dramatic sweep & centrifugal whip in combat/turns!
    const speedNorm = Math.min(1, speed / 6.5);
    const gust =
      0.72 +
      0.32 * Math.sin(this.time * 1.45) +
      0.18 * Math.sin(this.time * 3.1 + 1.2) +
      0.08 * Math.cos(this.time * 5.2);
    const windBase =
      this.config.windStrength * (0.48 + speedNorm * 1.05) * gust + extraTurbulence * 5.2;
    const activeBackBias = this.config.backBias * (0.42 + speedNorm * 1.22);
    const maxStep = 0.25 + Math.min(0.12, extraTurbulence * 0.05);
    const minY = Math.max(0.08, floorY);

    for (let i = 1; i < this.points.length; i++) {
      const p = this.points[i];
      const prev = this.prevPoints[i];
      const t = i / (this.points.length - 1);

      // Verlet inertia
      this._vel.subVectors(p, prev).multiplyScalar(dragFactor);
      if (this._vel.lengthSq() > maxStep * maxStep) {
        this._vel.setLength(maxStep);
      }

      prev.copy(p);
      p.add(this._vel);

      // Traveling wave flutter down the scarf tail
      const wavePhase = this.time * (4.4 + speed * 0.78) - i * 0.76;
      const sideFlutter =
        Math.sin(wavePhase) * (0.38 + speed * 0.26 + extraTurbulence * 1.25) * (0.28 + t * 0.88);
      const liftFlutter =
        Math.cos(wavePhase * 1.25 + 0.5) * (0.22 + speed * 0.16 + extraTurbulence * 0.35) * t;

      // Centrifugal whip throws tail outward/sideways during rapid turns & spinAttack
      const turnWhipSide = -turnOmega * (0.55 + t * 1.25);
      const turnWhipOut = Math.abs(turnOmega) * (0.38 + t * 0.75);

      // Natural drape downward at calm idle, sweeping back heroically in motion!
      const gravScale = 1.0 - Math.min(0.38, speedNorm * 0.32 + extraTurbulence * 0.14);
      this._wind.set(
        this._backDir.x * (activeBackBias + windBase * (0.38 + t * 0.68) + turnWhipOut) +
          this._sideDir.x *
            (sideFlutter + turnWhipSide - 0.38 * (1 - speedNorm) + Math.sin(this.time * 0.92) * 0.34) -
          heroVelocity.x * (0.46 + t * 0.38) -
          this._accel.x * (0.14 + t * 0.24),
        -this.config.gravity * gravScale + liftFlutter,
        this._backDir.z * (activeBackBias + windBase * (0.38 + t * 0.68) + turnWhipOut) +
          this._sideDir.z *
            (sideFlutter + turnWhipSide - 0.38 * (1 - speedNorm) + Math.cos(this.time * 0.78) * 0.34) -
          heroVelocity.z * (0.46 + t * 0.38) -
          this._accel.z * (0.14 + t * 0.24)
      );

      p.addScaledVector(this._wind, dtSq);
    }

    // Distance constraints + collision resolution (4 iterations for crisp non-stretchy ribbon)
    const segLen = this.config.segmentLength;
    for (let iter = 0; iter < 4; iter++) {
      this.points[0].copy(anchorWorld);

      for (let i = 1; i < this.points.length; i++) {
        const prevP = this.points[i - 1];
        const currP = this.points[i];

        this._delta.subVectors(currP, prevP);
        const dist = this._delta.length();
        if (dist > 0.0001) {
          const diff = (dist - segLen) / dist;
          if (i === 1) {
            currP.addScaledVector(this._delta, -diff);
          } else {
            // Pull mostly child toward parent for snappy silhouette
            prevP.addScaledVector(this._delta, diff * 0.22);
            currP.addScaledVector(this._delta, -diff * 0.78);
          }
        }

        // Push out of torso/head/back collision spheres, biasing backward/outward rather than skyward
        for (let c = 0; c < colliders.length; c++) {
          const col = colliders[c];
          this._delta.subVectors(currP, col.center);
          const dSq = this._delta.lengthSq();
          const minR = col.radius;
          if (dSq < minR * minR) {
            if (this._delta.y > 0) {
              this._delta.y *= 0.22;
            }
            this._delta.x += this._backDir.x * 0.06;
            this._delta.z += this._backDir.z * 0.06;
            const d = this._delta.length();
            if (d > 0.0001) {
              this._delta.multiplyScalar(minR / d);
              currP.copy(col.center).add(this._delta);
            } else {
              currP.set(
                col.center.x + this._backDir.x * minR,
                col.center.y,
                col.center.z + this._backDir.z * minR
              );
            }
          }
        }

        // Cap upward height so scarf billows behind Kael instead of shooting vertically, and keep above ground
        const maxY = anchorWorld.y + 0.14;
        if (currP.y > maxY) {
          currP.y = maxY;
        }
        if (currP.y < minY) {
          currP.y = minY;
        }
      }
    }
  }
}
