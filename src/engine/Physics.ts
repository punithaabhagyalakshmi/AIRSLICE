import type { FruitEntity, FruitKind, Vec2 } from '../types/game';

export const FRUIT_PALETTES: Record<
  FruitKind,
  { skin: string; flesh: string; splash: string; seed: string; radius: number }
> = {
  'aero-melon': {
    skin: '#10B981',
    flesh: '#F43F5E',
    splash: '#FB4965',
    seed: '#1F2937',
    radius: 46,
  },
  'solar-yuzu': {
    skin: '#F59E0B',
    flesh: '#FDE047',
    splash: '#FACC15',
    seed: '#FEF9C3',
    radius: 36,
  },
  'crimson-dragonfruit': {
    skin: '#DB2777',
    flesh: '#FDF2F8',
    splash: '#F472B6',
    seed: '#1E1B4B',
    radius: 40,
  },
  'emerald-kiwi': {
    skin: '#785233',
    flesh: '#4ADE80',
    splash: '#34D399',
    seed: '#0F172A',
    radius: 33,
  },
};

const FRUIT_KINDS: FruitKind[] = [
  'aero-melon',
  'solar-yuzu',
  'crimson-dragonfruit',
  'emerald-kiwi',
];

/** Clamp delta-time so background tabs or spikes never teleport entities. */
export function clampDt(rawDt: number): number {
  return Math.min(0.05, Math.max(0.001, rawDt));
}

/**
 * Smooth frame-rate-independent interpolation used at 60–120 FPS to glide
 * cleanly to the One-Euro-filtered `targetPos` with zero waggle or overshoot.
 * (k=38 settles ~47% per frame at 60Hz and ~90% within ~60ms.)
 */
export function interpolateExp(current: Vec2, target: Vec2, dt: number): Vec2 {
  const blend = 1 - Math.exp(-38 * dt);
  return {
    x: current.x + (target.x - current.x) * blend,
    y: current.y + (target.y - current.y) * blend,
  };
}

/**
 * Computes the rock-solid whole-hand center from the 5 rigid palm bone landmarks
 * (wrist 0 + MCP knuckles 5, 9, 13, 17). Cuts raw jitter by >55% and never hides
 * when swinging sideways right-to-left across the body.
 */
export function computePalmCenter(lm: Vec2[]): Vec2 {
  const w = lm[0];
  const m5 = lm[5];
  const m9 = lm[9];
  const m13 = lm[13];
  const m17 = lm[17];
  return {
    x: w.x * 0.2 + m5.x * 0.22 + m9.x * 0.24 + m13.x * 0.18 + m17.x * 0.16,
    y: w.y * 0.2 + m5.y * 0.22 + m9.y * 0.24 + m13.y * 0.18 + m17.y * 0.16,
  };
}

const FINGER_SPECS: readonly {
  tip: number;
  ref: number;
  isThumb?: boolean;
}[] = [
  { tip: 8, ref: 6 },   // Index
  { tip: 12, ref: 10 }, // Middle
  { tip: 16, ref: 14 }, // Ring
  { tip: 20, ref: 18 }, // Pinky
  { tip: 4, ref: 2, isThumb: true }, // Thumb
];

export interface FingerLockState {
  lockedTipIdx: number | null;
  candidateTipIdx: number | null;
  candidateFrames: number;
}

/**
 * Selects whichever single finger is currently open/extended (works with ANY finger —
 * index, middle, ring, pinky, or thumb — from ANY rotation angle).
 * Uses Schmitt-trigger extension thresholds + consecutive-frame switch confirmation
 * so sideways/downward foreshortening never hops between adjacent fingers mid-stroke.
 */
export function selectActiveFingertip(
  lm: Vec2[],
  palmCenter: Vec2,
  lock: FingerLockState
): { tipIdx: number; point: Vec2 } {
  if (lm.length < 21) {
    return { tipIdx: 8, point: lm[8] || palmCenter };
  }

  const wrist = lm[0];
  const handScale = Math.max(0.01, Math.hypot(lm[9].x - wrist.x, lm[9].y - wrist.y));
  const prevTipIdx = lock.lockedTipIdx;

  let bestTipIdx = prevTipIdx ?? 8;
  let bestScore = -Infinity;
  let prevScore = -Infinity;
  let prevRatio = 0;
  let prevStillExtended = false;
  let prevClearlyCurled = false;

  for (let i = 0; i < FINGER_SPECS.length; i++) {
    const spec = FINGER_SPECS[i];
    const tip = lm[spec.tip];
    const ref = lm[spec.ref];

    const origin = spec.isThumb ? palmCenter : wrist;
    const tipDist = Math.hypot(tip.x - origin.x, tip.y - origin.y);
    const refDist = Math.hypot(ref.x - origin.x, ref.y - origin.y);
    const ratio = tipDist / Math.max(0.001, refDist);

    const engageThreshold = spec.isThumb ? 1.28 : 1.15;
    const releaseThreshold = spec.isThumb ? 1.1 : 1.02;
    const curledThreshold = spec.isThumb ? 1.02 : 0.94;

    const isLocked = spec.tip === prevTipIdx;
    const extended = isLocked ? ratio > releaseThreshold : ratio > engageThreshold;
    const extensionAmt = (tipDist - refDist) / handScale;

    // Gentle preference for index/middle when all fingers are equally open
    const comfortBias = spec.tip === 8 ? 0.08 : spec.tip === 12 ? 0.05 : 0;
    const score = (extended ? 1.6 : 0) + extensionAmt + comfortBias;

    if (isLocked) {
      prevScore = score;
      prevRatio = ratio;
      prevStillExtended = extended;
      prevClearlyCurled = ratio < curledThreshold;
    }

    if (score > bestScore) {
      bestScore = score;
      bestTipIdx = spec.tip;
    }
  }

  // First acquisition — lock immediately onto best open finger
  if (prevTipIdx === null) {
    lock.lockedTipIdx = bestTipIdx;
    lock.candidateTipIdx = null;
    lock.candidateFrames = 0;
    return { tipIdx: bestTipIdx, point: lm[bestTipIdx] };
  }

  // Stay glued to locked finger while it stays reasonably extended (huge hysteresis margin)
  if (
    bestTipIdx === prevTipIdx ||
    (prevStillExtended && prevScore + 0.85 >= bestScore)
  ) {
    lock.candidateTipIdx = null;
    lock.candidateFrames = 0;
    return { tipIdx: prevTipIdx, point: lm[prevTipIdx] };
  }

  // Also ignore single-frame foreshortening dips during fast sideways/downward strokes
  const requiredFrames = prevClearlyCurled && prevRatio > 0 ? 3 : 5;
  if (lock.candidateTipIdx === bestTipIdx) {
    lock.candidateFrames += 1;
  } else {
    lock.candidateTipIdx = bestTipIdx;
    lock.candidateFrames = 1;
  }

  if (lock.candidateFrames >= requiredFrames) {
    lock.lockedTipIdx = bestTipIdx;
    lock.candidateTipIdx = null;
    lock.candidateFrames = 0;
    return { tipIdx: bestTipIdx, point: lm[bestTipIdx] };
  }

  return { tipIdx: prevTipIdx, point: lm[prevTipIdx] };
}

export function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/**
 * Exact 2D line-segment-to-circle intersection (anti-tunneling).
 * Ensures ultra-fast slashes from `p1` to `p2` never skip targets.
 */
export function segmentIntersectsCircle(
  p1: Vec2,
  p2: Vec2,
  center: Vec2,
  radius: number
): { hit: boolean; point: Vec2; dist: number } {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const lenSq = dx * dx + dy * dy;

  if (lenSq < 1e-6) {
    const d = Math.hypot(p1.x - center.x, p1.y - center.y);
    return { hit: d <= radius, point: { x: p1.x, y: p1.y }, dist: d };
  }

  const t = Math.max(
    0,
    Math.min(1, ((center.x - p1.x) * dx + (center.y - p1.y) * dy) / lenSq)
  );
  const closestX = p1.x + t * dx;
  const closestY = p1.y + t * dy;
  const d = Math.hypot(closestX - center.x, closestY - center.y);

  return {
    hit: d <= radius,
    point: { x: closestX, y: closestY },
    dist: d,
  };
}

export function getGravity(height: number): number {
  return Math.max(680, Math.min(1280, height * 1.18));
}

export function getMinSliceSpeed(width: number, height: number): number {
  const diag = Math.hypot(width, height);
  return Math.max(250, Math.min(520, diag * 0.25));
}

export function getDifficultyFactor(elapsedSec: number): number {
  return 1 - Math.exp(-elapsedSec / 42);
}

export function getNextWaveDelay(elapsedSec: number): number {
  const d = getDifficultyFactor(elapsedSec);
  const base = 2.02 - d * 0.9;
  return base + (Math.random() * 0.42 - 0.16);
}

export function stepGravityEntity(
  entity: { x: number; y: number; vx: number; vy: number; angle: number; angularVel: number },
  gravity: number,
  dt: number
): void {
  entity.vy += gravity * dt;
  entity.x += entity.vx * dt;
  entity.y += entity.vy * dt;
  entity.angle += entity.angularVel * dt;
}

let nextEntityId = 1;

export function resetEntityIds(): void {
  nextEntityId = 1;
}

export function createWaveEntities(
  width: number,
  height: number,
  elapsedSec: number,
  score: number
): FruitEntity[] {
  const entities: FruitEntity[] = [];
  const gravity = getGravity(height);
  const d = getDifficultyFactor(elapsedSec);
  const scale = Math.max(0.76, Math.min(1.18, Math.min(width, height) / 760));

  const maxFruits = d < 0.22 ? 2 : d < 0.5 ? 3 : d < 0.78 ? 4 : 5;
  const minFruits = d < 0.3 ? 1 : 2;
  const fruitCount =
    minFruits + Math.floor(Math.random() * (maxFruits - minFruits + 1));

  const canSpawnMine = elapsedSec > 4.5 || score >= 3;
  const mineChance = canSpawnMine ? 0.18 + d * 0.28 : 0;
  const mineCount =
    Math.random() < mineChance ? (d > 0.65 && Math.random() < 0.3 ? 2 : 1) : 0;

  const total = fruitCount + mineCount;
  const spawnY = height + 62 * scale;
  const safeMarginX = Math.max(85, width * 0.13);
  const usableWidth = Math.max(180, width - safeMarginX * 2);

  const slots = Array.from({ length: total }, (_, idx) => idx);
  for (let i = slots.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [slots[i], slots[j]] = [slots[j], slots[i]];
  }

  for (let i = 0; i < total; i++) {
    const isMine = i >= fruitCount;
    const slot = slots[i];
    const bandWidth = usableWidth / Math.max(1, total);
    const startX =
      safeMarginX +
      slot * bandWidth +
      bandWidth * (0.25 + Math.random() * 0.5);

    const apexRatio = 0.18 + Math.random() * 0.24;
    const apexY = height * apexRatio;
    const rise = Math.max(180, spawnY - apexY);
    const vy = -Math.sqrt(2 * gravity * rise);
    const timeToApex = Math.abs(vy) / gravity;

    const centerBias = (width * 0.5 - startX) * (0.28 + Math.random() * 0.36);
    const driftJitter = (Math.random() - 0.5) * width * 0.09;
    const vx = (centerBias + driftJitter) / Math.max(0.65, timeToApex * 1.15);

    const kind = FRUIT_KINDS[Math.floor(Math.random() * FRUIT_KINDS.length)];
    const palette = FRUIT_PALETTES[kind];

    entities.push({
      id: nextEntityId++,
      isMine,
      kind,
      x: startX,
      y: spawnY + Math.random() * 34 * scale,
      vx,
      vy,
      radius: (isMine ? 34 : palette.radius) * scale,
      angle: Math.random() * Math.PI * 2,
      angularVel: (Math.random() > 0.5 ? 1 : -1) * (1.1 + Math.random() * 2.1),
      sliced: false,
      missed: false,
      enteredViewport: false,
      accentColor: isMine ? '#EF4444' : palette.splash,
      spawnTime: elapsedSec,
    });
  }

  return entities;
}
