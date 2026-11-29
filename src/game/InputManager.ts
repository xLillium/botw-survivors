import * as THREE from 'three';

export interface InputCallbacks {
  onFirstGesture?: () => void;
  onPausePressed?: () => void;
  onUpgradeKey?: (index: number) => void;
  onToggleMouseFollow?: () => void;
}

export class InputManager {
  private readonly keys = new Set<string>();
  private dashQueued = false;
  private mouseFollow = false;
  private pointerX = 0;
  private pointerY = 0;
  private pointerActive = false;
  private hasGestured = false;
  private readonly callbacks: InputCallbacks;
  private readonly canvas: HTMLCanvasElement;

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onBlurBound: () => void;

  constructor(canvas: HTMLCanvasElement, callbacks: InputCallbacks = {}) {
    this.canvas = canvas;
    this.callbacks = callbacks;

    this.onKeyDownBound = (e) => this.handleKeyDown(e);
    this.onKeyUpBound = (e) => this.handleKeyUp(e);
    this.onPointerMoveBound = (e) => this.handlePointerMove(e);
    this.onPointerDownBound = (e) => this.handlePointerDown(e);
    this.onBlurBound = () => this.keys.clear();

    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('pointermove', this.onPointerMoveBound);
    window.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('blur', this.onBlurBound);
  }

  private markGesture(): void {
    if (!this.hasGestured) {
      this.hasGestured = true;
      this.callbacks.onFirstGesture?.();
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    this.markGesture();

    if (
      e.code === 'Space' ||
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight'
    ) {
      e.preventDefault();
    }

    const wasDown = this.keys.has(e.code);
    this.keys.add(e.code);

    if (!wasDown) {
      if (e.code === 'Space' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        this.dashQueued = true;
      } else if (e.code === 'Escape' || e.code === 'KeyP') {
        this.callbacks.onPausePressed?.();
      } else if (e.code === 'Digit1' || e.code === 'Numpad1') {
        this.callbacks.onUpgradeKey?.(0);
      } else if (e.code === 'Digit2' || e.code === 'Numpad2') {
        this.callbacks.onUpgradeKey?.(1);
      } else if (e.code === 'Digit3' || e.code === 'Numpad3') {
        this.callbacks.onUpgradeKey?.(2);
      } else if (e.code === 'KeyM') {
        this.toggleMouseFollow();
        this.callbacks.onToggleMouseFollow?.();
      }
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  private handlePointerMove(e: PointerEvent): void {
    this.pointerX = e.clientX;
    this.pointerY = e.clientY;
    this.pointerActive = true;
  }

  private handlePointerDown(e: PointerEvent): void {
    this.markGesture();
    this.pointerX = e.clientX;
    this.pointerY = e.clientY;
    this.pointerActive = true;
  }

  public getMoveVector(out: THREE.Vector2, heroScreenX?: number, heroScreenY?: number): THREE.Vector2 {
    let x = 0;
    let z = 0;

    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) z -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) z += 1;

    if (x === 0 && z === 0 && this.mouseFollow && this.pointerActive) {
      const cx = heroScreenX ?? this.canvas.clientWidth * 0.5;
      const cy = heroScreenY ?? this.canvas.clientHeight * 0.5;
      const dx = this.pointerX - cx;
      const dy = this.pointerY - cy;
      const distSq = dx * dx + dy * dy;
      if (distSq > 36 * 36) {
        const dist = Math.sqrt(distSq);
        x = dx / dist;
        z = dy / dist;
      }
    }

    const len = Math.hypot(x, z);
    if (len > 1e-4) {
      out.set(x / len, z / len);
    } else {
      out.set(0, 0);
    }
    return out;
  }

  public isSprintHeld(): boolean {
    return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
  }

  public consumeDashPressed(): boolean {
    if (this.dashQueued) {
      this.dashQueued = false;
      return true;
    }
    return false;
  }

  public clearTransient(): void {
    this.dashQueued = false;
  }

  public isMouseFollowEnabled(): boolean {
    return this.mouseFollow;
  }

  public toggleMouseFollow(): boolean {
    this.mouseFollow = !this.mouseFollow;
    return this.mouseFollow;
  }

  public setMouseFollow(enabled: boolean): void {
    this.mouseFollow = enabled;
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('pointermove', this.onPointerMoveBound);
    window.removeEventListener('pointerdown', this.onPointerDownBound);
    window.removeEventListener('blur', this.onBlurBound);
    this.keys.clear();
  }
}
