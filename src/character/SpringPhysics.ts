import * as THREE from 'three';

/**
 * Critically-damped 1D spring for organic secondary motion (ears, bangs, tunic flaps, squash/stretch).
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
    extraTurbulence: number = 0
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

    const speed = Math.hypot(heroVelocity.x, heroVelocity.z);
    const dragFactor = Math.exp(-this.config.drag * safeDt);
    const dtSq = safeDt * safeDt;

    // Pin root point
    this.points[0].copy(anchorWorld);
    this.prevPoints[0].copy(anchorWorld);

    // Base Hyrule breeze: gentle organic drape at idle, dramatic sweep when running/dashing/spinning!
    const speedNorm = Math.min(1, speed / 6.5);
    const gust = 0.65 + 0.35 * Math.sin(this.time * 1.35) + 0.16 * Math.sin(this.time * 2.9 + 1.2);
    const windBase =
      this.config.windStrength * (0.42 + speedNorm * 0.95) * gust + extraTurbulence * 4.2;
    const activeBackBias = this.config.backBias * (0.35 + speedNorm * 1.15);

    for (let i = 1; i < this.points.length; i++) {
      const p = this.points[i];
      const prev = this.prevPoints[i];
      const t = i / (this.points.length - 1);

      // Verlet inertia
      this._vel.subVectors(p, prev).multiplyScalar(dragFactor);
      const maxStep = 0.22;
      if (this._vel.lengthSq() > maxStep * maxStep) {
        this._vel.setLength(maxStep);
      }

      prev.copy(p);
      p.add(this._vel);

      // Traveling wave flutter down the scarf tail
      const wavePhase = this.time * (4.2 + speed * 0.72) - i * 0.78;
      const sideFlutter =
        Math.sin(wavePhase) * (0.32 + speed * 0.22 + extraTurbulence * 1.1) * (0.28 + t * 0.85);
      const liftFlutter =
        Math.cos(wavePhase * 1.25 + 0.5) * (0.18 + speed * 0.14) * t;

      // Natural drape downward at calm idle, sweeping back heroically in motion!
      const gravScale = 1.0 - Math.min(0.62, speedNorm * 0.52 + extraTurbulence * 0.24);
      this._wind.set(
        this._backDir.x * (activeBackBias + windBase * (0.35 + t * 0.65)) +
          this._sideDir.x * (sideFlutter - 0.45 * (1 - speedNorm) + Math.sin(this.time * 0.85) * 0.28) -
          heroVelocity.x * (0.42 + t * 0.34),
        -this.config.gravity * gravScale + liftFlutter,
        this._backDir.z * (activeBackBias + windBase * (0.35 + t * 0.65)) +
          this._sideDir.z * (sideFlutter - 0.45 * (1 - speedNorm) + Math.cos(this.time * 0.7) * 0.28) -
          heroVelocity.z * (0.42 + t * 0.34)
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

        // Push out of torso/head/back collision spheres
        for (let c = 0; c < colliders.length; c++) {
          const col = colliders[c];
          this._delta.subVectors(currP, col.center);
          const dSq = this._delta.lengthSq();
          const minR = col.radius;
          if (dSq < minR * minR && dSq > 0.000001) {
            const d = Math.sqrt(dSq);
            this._delta.multiplyScalar((minR - d) / d);
            currP.add(this._delta);
          }
        }

        // Keep above ground
        if (currP.y < 0.08) {
          currP.y = 0.08;
        }
      }
    }
  }
}
