export type GameState = 'MENU' | 'PLAYING' | 'GAME_OVER';

export type BackdropMode = 'GHOST_MIRROR' | 'FULL_CAM' | 'CYBER_GRID';

export type TrailMode = 'blade' | 'calligraphy';

export type TrackTarget = 'palm' | 'index';

export type HandCountMode = 1 | 2;

export type CameraStatus =
  | 'IDLE'
  | 'LOADING'
  | 'ACTIVE'
  | 'MOUSE_ONLY'
  | 'DENIED'
  | 'ERROR';

export type FruitKind =
  | 'aero-melon'
  | 'solar-yuzu'
  | 'crimson-dragonfruit'
  | 'emerald-kiwi';

export interface Vec2 {
  x: number;
  y: number;
}

export interface BladePoint {
  x: number;
  y: number;
  t: number;
  speed: number;
}

export interface CalligraphyStroke {
  slot: 0 | 1;
  points: BladePoint[];
}

export interface HandSkeletonGuide {
  /** All 21 mirrored & smoothed MediaPipe hand landmarks in canvas space */
  landmarks: Vec2[];
  /** Solid weighted palm centroid (average of wrist + 4 knuckles) */
  palmCenter: Vec2;
  /** Currently active blade/pen anchor (extended fingertip or palmCenter) */
  anchor: Vec2;
  /** MediaPipe landmark index of the active finger tip (4, 8, 12, 16, or 20), or null in palm mode */
  activeFingerIndex: number | null;
}

export interface BladeTrack {
  id: string;
  slot: 0 | 1;
  points: BladePoint[];
  /** Latest One-Euro-filtered target coordinate from CV or pointer event */
  targetPos: Vec2 | null;
  /** Frame-rate-independent interpolated coordinate rendered at 60–120 FPS */
  currentPos: Vec2 | null;
  /** Estimated velocity vector (px/sec) for micro latency compensation */
  velocity: Vec2;
  /** Optional minimalist landmark guide for exact hand-to-blade alignment */
  handSkeleton: HandSkeletonGuide | null;
  /** Timestamp (sec) when the hand/pointer was last genuinely observed */
  lastDetectedAt: number;
  lastWhoosh: number;
  isSlicing: boolean;
  speed: number;
  /** Active persistent stroke in calligraphy mode */
  activeStroke: CalligraphyStroke | null;
  /** True while within handLostGraceMs without a fresh detection */
  inGrace: boolean;
  source: 'hand' | 'pointer';
}

export interface FruitEntity {
  id: number;
  isMine: boolean;
  kind: FruitKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  angle: number;
  angularVel: number;
  sliced: boolean;
  missed: boolean;
  enteredViewport: boolean;
  accentColor: string;
  spawnTime: number;
}

export interface SlicedHalf {
  kind: FruitKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  angle: number;
  angularVel: number;
  cutAngle: number;
  side: -1 | 1;
  life: number;
  maxLife: number;
}

export interface Particle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
  gravityScale: number;
  kind: 'pulp' | 'spark' | 'seed' | 'debris';
}

export interface SplatterLobe {
  x: number;
  y: number;
  rx: number;
  ry: number;
  rot: number;
  alpha: number;
}

export interface JuiceSplatter {
  x: number;
  y: number;
  color: string;
  cutAngle: number;
  scale: number;
  life: number;
  maxLife: number;
  lobes: SplatterLobe[];
}

export interface Ripple {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  life: number;
  maxLife: number;
  lineWidth: number;
}

export interface SlashLine {
  x: number;
  y: number;
  angle: number;
  length: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface FloatingText {
  x: number;
  y: number;
  vy: number;
  text: string;
  subtext?: string;
  color: string;
  scale: number;
  life: number;
  maxLife: number;
}

export interface AmbientParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  length: number;
  alpha: number;
  width: number;
}

export interface MenuOrb {
  id: 'start' | 'restart';
  label: string;
  sublabel: string;
  x: number;
  y: number;
  baseY: number;
  radius: number;
  phase: number;
  accentColor: string;
  cooldown: number;
}

export interface ComboEvent {
  count: number;
  bonus: number;
  timestamp: number;
}

export interface EndStats {
  score: number;
  bestScore: number;
  slicedCount: number;
  bestCombo: number;
  reason: 'mine' | 'lives';
  isNewBest: boolean;
}

export interface EngineCallbacks {
  onScoreChange: (score: number, bestScore: number) => void;
  onLivesChange: (lives: number, maxLives: number) => void;
  onStateChange: (state: GameState, stats?: EndStats) => void;
  onCombo: (event: ComboEvent) => void;
  onFpsUpdate: (fps: number) => void;
  onCameraStatusChange: (status: CameraStatus, message?: string) => void;
  onHandsDetectedChange: (count: number) => void;
  onBackdropChange: (mode: BackdropMode) => void;
  onTrailModeChange: (mode: TrailMode) => void;
  onTrackTargetChange: (target: TrackTarget) => void;
  onHandCountModeChange: (count: HandCountMode) => void;
  onCalligraphyInkChange: (hasInk: boolean) => void;
}
