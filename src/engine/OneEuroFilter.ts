import type { Vec2 } from '../types/game';

class LowPassFilter {
  private y: number | null = null;
  private s: number | null = null;

  public filter(value: number, alpha: number): number {
    if (this.s === null) {
      this.s = value;
    } else {
      this.s = alpha * value + (1 - alpha) * this.s;
    }
    this.y = value;
    return this.s;
  }

  public lastRaw(): number {
    return this.y ?? 0;
  }

  public lastFiltered(): number {
    return this.s ?? 0;
  }

  public hasValue(): boolean {
    return this.s !== null;
  }

  public reset(): void {
    this.y = null;
    this.s = null;
  }
}

function smoothingFactor(dt: number, cutoff: number): number {
  const r = 2 * Math.PI * cutoff * dt;
  return r / (r + 1);
}

/**
 * Directional Anisotropic One Euro Filter for razor-straight webcam hand tracking.
 *
 * Why standard One Euro filters still waggle on straight lines:
 *   Moving fast right-to-left (`vx = -1500, vy = 0`) makes isotropic `speed = 1500`,
 *   which cranks up the cutoff on BOTH X and Y — letting vertical landmark jitter
 *   straight through as up/down waggle (and left/right waggle when moving straight down).
 *
 * How this filter eliminates straight-line waggle without hurting curves or corners:
 *   1. Zero-lag sign-reversal spike damper suppresses tiny single-frame bounces per axis.
 *   2. Decomposes motion into stroke-direction (tangent) and perpendicular (normal) axes.
 *   3. Tangent stays crisp & responsive so slashes feel immediate.
 *   4. Normal uses a signed-drift estimator: random +/- wobble averages near zero and
 *      stays heavily damped (iron-straight lines), while real curves & 90° turns push
 *      consistently in one direction and smoothly open the normal cutoff.
 */
export class OneEuroFilter2D {
  private minCutoff: number;
  private beta: number;
  private dCutoff: number;
  private deadbandPx: number;
  private normalDeadbandPx: number;

  private filtX: number | null = null;
  private filtY: number | null = null;
  private lastRawX: number | null = null;
  private lastRawY: number | null = null;
  private prevStepX = 0;
  private prevStepY = 0;

  private dxFilter = new LowPassFilter();
  private dyFilter = new LowPassFilter();
  private lastTimeSec: number | null = null;

  // Smoothed unit stroke direction & signed perpendicular drift accumulator
  private dirX = 1;
  private dirY = 0;
  private hasDir = false;
  private normalDrift = 0;

  constructor(
    minCutoff = 1.1,
    beta = 0.005,
    dCutoff = 0.9,
    deadbandPx = 2.6,
    normalDeadbandPx = 3.2
  ) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.deadbandPx = deadbandPx;
    this.normalDeadbandPx = normalDeadbandPx;
  }

  public filter(point: Vec2, timestampSec: number): Vec2 {
    if (
      this.lastTimeSec === null ||
      this.filtX === null ||
      this.filtY === null ||
      timestampSec - this.lastTimeSec > 0.35
    ) {
      this.lastTimeSec = timestampSec;
      this.filtX = point.x;
      this.filtY = point.y;
      this.lastRawX = point.x;
      this.lastRawY = point.y;
      this.prevStepX = 0;
      this.prevStepY = 0;
      this.dxFilter.reset();
      this.dyFilter.reset();
      this.hasDir = false;
      this.normalDrift = 0;
      return { x: point.x, y: point.y };
    }

    const dt = Math.max(0.004, Math.min(0.1, timestampSec - this.lastTimeSec));
    this.lastTimeSec = timestampSec;

    // 1. Per-axis small sign-reversal spike damper (zero extra lag on monotonic moves)
    let cleanX = point.x;
    let cleanY = point.y;
    const rawStepX = point.x - (this.lastRawX ?? point.x);
    const rawStepY = point.y - (this.lastRawY ?? point.y);

    if (
      this.prevStepX * rawStepX < 0 &&
      Math.abs(rawStepX) < 28 &&
      Math.abs(this.prevStepX) < 32
    ) {
      cleanX = (this.lastRawX ?? point.x) + rawStepX * 0.25;
    }
    if (
      this.prevStepY * rawStepY < 0 &&
      Math.abs(rawStepY) < 28 &&
      Math.abs(this.prevStepY) < 32
    ) {
      cleanY = (this.lastRawY ?? point.y) + rawStepY * 0.25;
    }

    this.prevStepX = rawStepX;
    this.prevStepY = rawStepY;
    this.lastRawX = point.x;
    this.lastRawY = point.y;

    // 2. Resting deadband freezes micro-jitter completely when holding still
    const errX = cleanX - this.filtX;
    const errY = cleanY - this.filtY;
    const errDist = Math.hypot(errX, errY);
    if (errDist < this.deadbandPx) {
      this.normalDrift *= 0.85;
      return { x: this.filtX, y: this.filtY };
    }

    // 3. Smoothed velocity vector (computed from filtered error for stability)
    const aDeriv = smoothingFactor(dt, this.dCutoff);
    const edx = this.dxFilter.filter(errX / dt, aDeriv);
    const edy = this.dyFilter.filter(errY / dt, aDeriv);
    const speed = Math.hypot(edx, edy);

    // 4. Slow/stationary mode: crisp isotropic low-pass
    if (speed < 75) {
      const cutoff = this.minCutoff;
      const alpha = smoothingFactor(dt, cutoff);
      this.filtX += errX * alpha;
      this.filtY += errY * alpha;
      this.normalDrift *= 0.82;
      return { x: this.filtX, y: this.filtY };
    }

    // 5. Update smoothed stroke tangent vector (tx, ty)
    const instX = edx / speed;
    const instY = edy / speed;
    if (!this.hasDir) {
      this.dirX = instX;
      this.dirY = instY;
      this.hasDir = true;
    } else {
      const align = this.dirX * instX + this.dirY * instY;
      // Rotate faster on sharp intentional turns (like right-to-left then down),
      // slower during steady straight movement so perpendicular jitter can't wiggle the heading.
      const turnRate = align < 0.45 ? 16 : 6.5;
      const dirBlend = 1 - Math.exp(-turnRate * dt);
      const bx = this.dirX + (instX - this.dirX) * dirBlend;
      const by = this.dirY + (instY - this.dirY) * dirBlend;
      const bLen = Math.hypot(bx, by);
      if (bLen > 1e-4) {
        this.dirX = bx / bLen;
        this.dirY = by / bLen;
      }
    }

    const tx = this.dirX;
    const ty = this.dirY;
    const nx = -ty;
    const ny = tx;

    // 6. Decompose error into forward (tangent) and sideways wobble (normal)
    const errT = errX * tx + errY * ty;
    const errN = errX * nx + errY * ny;
    const absErrN = Math.abs(errN);

    // Signed drift averages alternating +/- webcam wobble to ~0,
    // while real curves and 90° corners build up consistently in one direction.
    this.normalDrift = this.normalDrift * 0.65 + errN * 0.35;
    const absDrift = Math.abs(this.normalDrift);

    // Tangent stays crisp (capped at 8.5 Hz so extreme swings still stay clean)
    const cutoffT = Math.min(8.5, this.minCutoff + this.beta * speed);
    const alphaT = smoothingFactor(dt, cutoffT);

    // Normal stays locked at 0.45 Hz for straight lines; smoothly unlocks for curves/corners
    const driftFactor = Math.max(0, Math.min(1, (absDrift - 7.5) / 14));
    const cornerFactor = Math.max(0, Math.min(1, (absErrN - 22) / 26));
    const curveOpen = Math.max(driftFactor, cornerFactor);
    const cutoffN = 0.45 + curveOpen * (cutoffT - 0.45);
    const alphaN = smoothingFactor(dt, cutoffN);

    // Apply small sideways deadband only when on a straight run (curveOpen near 0)
    const effectiveDeadband = this.normalDeadbandPx * (1 - curveOpen);
    let activeErrN = 0;
    if (absErrN > effectiveDeadband) {
      activeErrN = errN - Math.sign(errN) * effectiveDeadband;
    }

    const stepT = errT * alphaT;
    const stepN = activeErrN * alphaN;

    this.filtX += stepT * tx + stepN * nx;
    this.filtY += stepT * ty + stepN * ny;

    return { x: this.filtX, y: this.filtY };
  }

  /** Resets velocity derivative when switching tracked fingers so no jump spike occurs. */
  public resetVelocity(): void {
    this.dxFilter.reset();
    this.dyFilter.reset();
    this.prevStepX = 0;
    this.prevStepY = 0;
    this.lastRawX = this.filtX;
    this.lastRawY = this.filtY;
    this.hasDir = false;
    this.normalDrift = 0;
  }

  public reset(): void {
    this.filtX = null;
    this.filtY = null;
    this.lastRawX = null;
    this.lastRawY = null;
    this.prevStepX = 0;
    this.prevStepY = 0;
    this.dxFilter.reset();
    this.dyFilter.reset();
    this.lastTimeSec = null;
    this.hasDir = false;
    this.normalDrift = 0;
  }
}
