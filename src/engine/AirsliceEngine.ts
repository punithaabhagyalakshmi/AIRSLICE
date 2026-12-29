import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import type {
  AmbientParticle,
  BackdropMode,
  BladeTrack,
  CalligraphyStroke,
  CameraStatus,
  EndStats,
  EngineCallbacks,
  FloatingText,
  FruitEntity,
  GameState,
  HandCountMode,
  JuiceSplatter,
  MenuOrb,
  Particle,
  Ripple,
  SlashLine,
  SlicedHalf,
  SplatterLobe,
  TrackTarget,
  TrailMode,
  Vec2,
} from '../types/game';
import type {
  WorkerHandData,
  WorkerInMessage,
  WorkerOutMessage,
} from './handTrackerWorker';
import { OneEuroFilter2D } from './OneEuroFilter';
import {
  FRUIT_PALETTES,
  type FingerLockState,
  clampDt,
  computePalmCenter,
  createWaveEntities,
  distance,
  getGravity,
  getMinSliceSpeed,
  getNextWaveDelay,
  interpolateExp,
  resetEntityIds,
  segmentIntersectsCircle,
  selectActiveFingertip,
  stepGravityEntity,
} from './Physics';
import { Renderer } from './Renderer';
import { SoundSynth } from './SoundSynth';

const WASM_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm';
const HAND_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

// Max edge sent to MediaPipe (preserves exact native webcam aspect ratio for zero distortion!)
const CV_MAX_EDGE = 480;

const MIN_HAND_LOST_GRACE_SEC = 0.14;
const MAX_HAND_LOST_GRACE_SEC = 0.45;
const MAX_BLADE_POINTS = 18;
const MAX_CALLIGRAPHY_POINTS = 1800;
const MAX_PARTICLES = 80;
const MAX_SPLATTERS = 15;
const MAX_DPR = 1.5;
const MAX_LIVES = 3;
const COMBO_WINDOW_SEC = 0.46;
const BEST_SCORE_KEY = 'airslice_best_score_v1';

export class AirsliceEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private video: HTMLVideoElement;
  private callbacks: EngineCallbacks;
  private renderer = new Renderer();
  public sound = new SoundSynth();

  // Viewport
  private width = 1280;
  private height = 720;
  private dpr = 1;

  // Game loop & FPS telemetry
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private elapsedTotal = 0;
  private playElapsed = 0;
  private waveTimer = 0.65;
  private demoTimer = 0.45;
  private hitstopTimer = 0;
  private destroyed = false;
  private fpsFrameCount = 0;
  private fpsWindowStartMs = 0;
  private lastReportedFps = 0;

  // State machine & modes
  private state: GameState = 'MENU';
  private backdropMode: BackdropMode = 'GHOST_MIRROR';
  private trailMode: TrailMode = 'blade';
  private trackTarget: TrackTarget = 'index';
  private handCountMode: HandCountMode = 1;
  private cameraStatus: CameraStatus = 'IDLE';
  private score = 0;
  private bestScore = 0;
  private lives = MAX_LIVES;
  private slicedCount = 0;
  private bestCombo = 0;
  private lastEndReason: 'mine' | 'lives' = 'lives';

  // Combo tracking
  private recentSliceTimestamps: { t: number; x: number; y: number }[] = [];
  private lastComboTriggerAt = -10;
  private comboTint = 0;

  // Screen feedback
  private shakeIntensity = 0;
  private flashAlpha = 0;
  private flashColor = '#22D3EE';

  // World entities (pooled particles + bounded splatters)
  private fruits: FruitEntity[] = [];
  private halves: SlicedHalf[] = [];
  private particlePool: Particle[] = [];
  private particleCursor = 0;
  private splatters: JuiceSplatter[] = [];
  private ripples: Ripple[] = [];
  private slashLines: SlashLine[] = [];
  private floatingTexts: FloatingText[] = [];
  private ambient: AmbientParticle[] = [];
  private orbs: MenuOrb[] = [];

  // Persistent mid-air light-writing strokes
  private calligraphyStrokes: CalligraphyStroke[] = [];
  private calligraphyPointCount = 0;
  private hasReportedInk = false;

  // Background Web Worker CV pipeline (keeps main thread locked at 60–120 FPS!)
  private trackerWorker: Worker | null = null;
  private workerReady = false;
  private workerBusy = false;
  private workerFailed = false;
  private workerInitResolve: (() => void) | null = null;

  // Main-thread fallback CV (only used if Worker fails in a restricted browser)
  private fallbackLandmarker: HandLandmarker | null = null;
  private fallbackLastDetectMs = 0;
  private fallbackLastTsMs = 0;

  // Shared 320x180 capture canvas (reused zero-alloc)
  private captureCanvas: HTMLCanvasElement;
  private captureCtx: CanvasRenderingContext2D | null;
  private supportsResizeBitmap = true;
  private captureInProgress = false;

  // Stream & tracking filters
  private mediaStream: MediaStream | null = null;
  private lastVideoTime = -1;
  private avgInferMs = 16;
  private handsDetectedCount = 0;
  private tipFilters: [OneEuroFilter2D, OneEuroFilter2D] = [
    new OneEuroFilter2D(1.1, 0.005, 0.9, 2.6, 3.2),
    new OneEuroFilter2D(1.1, 0.005, 0.9, 2.6, 3.2),
  ];
  private pendingOutlierJump: [number, number] = [0, 0];
  private fingerLocks: [FingerLockState, FingerLockState] = [
    { lockedTipIdx: null, candidateTipIdx: null, candidateFrames: 0 },
    { lockedTipIdx: null, candidateTipIdx: null, candidateFrames: 0 },
  ];
  private blades: BladeTrack[] = [
    this.createBladeTrack('hand-0', 0, 'hand'),
    this.createBladeTrack('hand-1', 1, 'hand'),
  ];
  private pointerBlade: BladeTrack = this.createBladeTrack('pointer-0', 0, 'pointer');
  private pointerActive = false;
  private pointerDown = false;
  private lastPointerEventTime = 0;

  constructor(
    canvas: HTMLCanvasElement,
    video: HTMLVideoElement,
    callbacks: EngineCallbacks
  ) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas context');
    }
    this.ctx = ctx;
    this.video = video;
    this.callbacks = callbacks;

    this.captureCanvas = document.createElement('canvas');
    this.captureCanvas.width = 480;
    this.captureCanvas.height = 270;
    this.captureCtx = this.captureCanvas.getContext('2d', { willReadFrequently: false });

    this.initParticlePool();
    this.bestScore = this.loadBestScore();
    this.handleResize();
    this.initAmbientWind();
    this.syncOrbsForState();

    this.callbacks.onScoreChange(this.score, this.bestScore);
    this.callbacks.onLivesChange(this.lives, MAX_LIVES);
    this.callbacks.onStateChange(this.state);
    this.callbacks.onBackdropChange(this.backdropMode);
    this.callbacks.onTrailModeChange(this.trailMode);
    this.callbacks.onTrackTargetChange(this.trackTarget);
    this.callbacks.onHandCountModeChange(this.handCountMode);
    this.callbacks.onCameraStatusChange(this.cameraStatus);
    this.callbacks.onHandsDetectedChange(0);
    this.callbacks.onCalligraphyInkChange(false);

    window.addEventListener('resize', this.handleResize);
    this.canvas.addEventListener('pointermove', this.handlePointerMove);
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('pointerleave', this.handlePointerLeave);

    this.lastFrameMs = performance.now();
    this.fpsWindowStartMs = this.lastFrameMs;
    this.rafId = requestAnimationFrame(this.loop);
  }

  private initParticlePool(): void {
    this.particlePool = Array.from({ length: MAX_PARTICLES }, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      size: 3,
      color: '#FFFFFF',
      alpha: 1,
      life: 0,
      maxLife: 1,
      gravityScale: 0,
      kind: 'spark',
    }));
    this.particleCursor = 0;
  }

  private spawnParticle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    size: number,
    color: string,
    alpha: number,
    maxLife: number,
    gravityScale: number,
    kind: Particle['kind']
  ): void {
    const p = this.particlePool[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
    p.active = true;
    p.x = x;
    p.y = y;
    p.vx = vx;
    p.vy = vy;
    p.size = size;
    p.color = color;
    p.alpha = alpha;
    p.life = maxLife;
    p.maxLife = maxLife;
    p.gravityScale = gravityScale;
    p.kind = kind;
  }

  private stampSplatter(
    x: number,
    y: number,
    color: string,
    cutAngle: number,
    scale: number
  ): void {
    const lobes: SplatterLobe[] = [];
    const baseR = (26 + Math.random() * 12) * scale;
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.random() * 0.5;
      lobes.push({
        x: Math.cos(a) * baseR * 0.25,
        y: Math.sin(a) * baseR * 0.2,
        rx: baseR * (0.7 + Math.random() * 0.45),
        ry: baseR * (0.48 + Math.random() * 0.35),
        rot: a,
        alpha: 0.24,
      });
    }
    for (let i = 0; i < 8; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const a = (side > 0 ? 0 : Math.PI) + (Math.random() - 0.5) * 1.2;
      const dist = (24 + Math.random() * 68) * scale;
      const r = (2.4 + Math.random() * 6.5) * scale;
      lobes.push({
        x: Math.cos(a) * dist,
        y: Math.sin(a) * dist,
        rx: r * 1.35,
        ry: r,
        rot: a,
        alpha: 0.2 + Math.random() * 0.16,
      });
    }

    if (this.splatters.length >= MAX_SPLATTERS) {
      this.splatters.shift();
    }
    this.splatters.push({
      x,
      y,
      color,
      cutAngle,
      scale,
      life: 9.0,
      maxLife: 9.0,
      lobes,
    });
  }

  private createBladeTrack(
    id: string,
    slot: 0 | 1,
    source: 'hand' | 'pointer'
  ): BladeTrack {
    return {
      id,
      slot,
      points: [],
      targetPos: null,
      currentPos: null,
      velocity: { x: 0, y: 0 },
      handSkeleton: null,
      lastDetectedAt: -10,
      lastWhoosh: -10,
      isSlicing: false,
      speed: 0,
      activeStroke: null,
      inGrace: false,
      source,
    };
  }

  private loadBestScore(): number {
    try {
      const saved = window.localStorage.getItem(BEST_SCORE_KEY);
      const parsed = saved ? parseInt(saved, 10) : 0;
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    } catch {
      return 0;
    }
  }

  private saveBestScore(value: number): void {
    try {
      window.localStorage.setItem(BEST_SCORE_KEY, String(value));
    } catch {
      // Ignore storage errors
    }
  }

  private initAmbientWind(): void {
    this.ambient = Array.from({ length: 22 }, () => ({
      x: Math.random() * this.width,
      y: Math.random() * this.height,
      vx: 38 + Math.random() * 82,
      vy: 6 + Math.random() * 20,
      length: 18 + Math.random() * 42,
      alpha: 0.04 + Math.random() * 0.1,
      width: 0.8 + Math.random() * 1.1,
    }));
  }

  private syncOrbsForState(): void {
    // Show floating sliceable orbs only when hand tracking is active;
    // mouse/touch users get crisp direct click-to-play buttons.
    if (this.cameraStatus !== 'ACTIVE') {
      this.orbs = [];
      return;
    }

    if (this.state === 'MENU') {
      const orbR = Math.max(48, Math.min(62, Math.min(this.width, this.height) * 0.088));
      this.orbs = [
        {
          id: 'start',
          label: 'SLICE TO START',
          sublabel: 'Swipe through orb or press Space',
          x: this.width * 0.5,
          y: this.height * 0.66,
          baseY: this.height * 0.66,
          radius: orbR,
          phase: 0,
          accentColor: '#22D3EE',
          cooldown: 0.35,
        },
      ];
    } else if (this.state === 'GAME_OVER') {
      const orbR = Math.max(46, Math.min(58, Math.min(this.width, this.height) * 0.082));
      this.orbs = [
        {
          id: 'restart',
          label: 'PLAY AGAIN',
          sublabel: 'Slice orb to begin a new run',
          x: this.width * 0.5,
          y: this.height * 0.72,
          baseY: this.height * 0.72,
          radius: orbR,
          phase: 1.2,
          accentColor: '#22D3EE',
          cooldown: 0.55,
        },
      ];
    } else {
      this.orbs = [];
    }
  }

  public setBackdropMode(mode: BackdropMode): void {
    if (this.backdropMode === mode) return;
    this.backdropMode = mode;
    this.callbacks.onBackdropChange(mode);
  }

  public setTrailMode(mode: TrailMode): void {
    if (this.trailMode === mode) return;
    this.trailMode = mode;
    for (const b of [...this.blades, this.pointerBlade]) {
      b.activeStroke = null;
    }
    this.callbacks.onTrailModeChange(mode);
  }

  public setTrackTarget(target: TrackTarget): void {
    if (this.trackTarget === target) return;
    this.trackTarget = target;
    for (let s = 0; s < 2; s++) {
      this.tipFilters[s].reset();
      this.resetFingerLock(s);
      this.blades[s].activeStroke = null;
    }
    this.callbacks.onTrackTargetChange(target);
  }

  private resetFingerLock(slot: number): void {
    const lock = this.fingerLocks[slot];
    lock.lockedTipIdx = null;
    lock.candidateTipIdx = null;
    lock.candidateFrames = 0;
  }

  public clearCalligraphy(): void {
    this.calligraphyStrokes = [];
    this.calligraphyPointCount = 0;
    for (const b of [...this.blades, this.pointerBlade]) {
      b.activeStroke = null;
    }
    this.reportInkState(false);
  }

  private reportInkState(hasInk: boolean): void {
    if (this.hasReportedInk !== hasInk) {
      this.hasReportedInk = hasInk;
      this.callbacks.onCalligraphyInkChange(hasInk);
    }
  }

  public async setHandCountMode(mode: HandCountMode): Promise<void> {
    if (this.handCountMode === mode) return;
    this.handCountMode = mode;
    this.callbacks.onHandCountModeChange(mode);

    if (mode === 1) {
      const b1 = this.blades[1];
      b1.points = [];
      b1.targetPos = null;
      b1.currentPos = null;
      b1.velocity = { x: 0, y: 0 };
      b1.handSkeleton = null;
      b1.activeStroke = null;
      b1.inGrace = false;
      this.tipFilters[1].reset();
      this.pendingOutlierJump[1] = 0;
      this.resetFingerLock(1);
    }

    if (this.trackerWorker && this.workerReady) {
      const msg: WorkerInMessage = { type: 'SET_NUM_HANDS', numHands: mode };
      this.trackerWorker.postMessage(msg);
    } else if (this.fallbackLandmarker) {
      try {
        await this.fallbackLandmarker.setOptions({ numHands: mode });
      } catch {
        // Ignore transient errors
      }
    }
  }

  public toggleMute(): boolean {
    const muted = this.sound.toggleMute();
    if (!muted) this.sound.unlock();
    return muted;
  }

  public useMouseOnly(): void {
    this.sound.unlock();
    this.stopCameraStream();
    this.cameraStatus = 'MOUSE_ONLY';
    this.backdropMode = 'CYBER_GRID';
    this.syncOrbsForState();
    this.callbacks.onBackdropChange(this.backdropMode);
    this.callbacks.onCameraStatusChange('MOUSE_ONLY');
    this.callbacks.onHandsDetectedChange(0);
  }

  private initWorkerTracker(): Promise<boolean> {
    if (
      typeof Worker === 'undefined' ||
      typeof OffscreenCanvas === 'undefined' ||
      typeof createImageBitmap === 'undefined'
    ) {
      this.workerFailed = true;
      return Promise.resolve(false);
    }

    if (this.workerReady && this.trackerWorker) {
      return Promise.resolve(true);
    }

    return new Promise((resolve) => {
      try {
        const worker = new Worker(
          new URL('./handTrackerWorker.ts', import.meta.url),
          { type: 'module' }
        );
        this.trackerWorker = worker;
        this.workerBusy = false;

        let settled = false;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          this.workerInitResolve = null;
          resolve(ok);
        };
        this.workerInitResolve = () => finish(true);

        worker.onmessage = (event: MessageEvent<WorkerOutMessage>) => {
          const msg = event.data;
          if (this.destroyed) return;

          if (msg.type === 'READY') {
            this.workerReady = true;
            this.workerFailed = false;
            finish(true);
            return;
          }

          if (msg.type === 'ERROR') {
            this.workerReady = false;
            this.workerFailed = true;
            worker.terminate();
            this.trackerWorker = null;
            finish(false);
            return;
          }

          if (msg.type === 'RESULT') {
            this.workerBusy = false;
            if (msg.inferMs > 0) {
              this.avgInferMs = this.avgInferMs * 0.78 + msg.inferMs * 0.22;
            }
            this.processDetectedHands(msg.hands, msg.timestampMs);
          }
        };

        worker.onerror = () => {
          if (this.destroyed) return;
          this.workerReady = false;
          this.workerFailed = true;
          this.workerBusy = false;
          worker.terminate();
          this.trackerWorker = null;
          finish(false);
        };

        const initMsg: WorkerInMessage = {
          type: 'INIT',
          numHands: this.handCountMode,
        };
        worker.postMessage(initMsg);
      } catch {
        this.workerFailed = true;
        resolve(false);
      }
    });
  }

  private async initFallbackLandmarker(): Promise<void> {
    if (this.fallbackLandmarker) return;
    const vision = await FilesetResolver.forVisionTasks(WASM_CDN);
    try {
      this.fallbackLandmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numHands: this.handCountMode,
        minHandDetectionConfidence: 0.52,
        minHandPresenceConfidence: 0.52,
        minTrackingConfidence: 0.52,
      });
    } catch {
      this.fallbackLandmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate: 'CPU' },
        runningMode: 'VIDEO',
        numHands: this.handCountMode,
        minHandDetectionConfidence: 0.52,
        minHandPresenceConfidence: 0.52,
        minTrackingConfidence: 0.52,
      });
    }
  }

  public async enableCamera(): Promise<void> {
    this.sound.unlock();
    if (this.cameraStatus === 'LOADING') return;

    this.cameraStatus = 'LOADING';
    this.callbacks.onCameraStatusChange('LOADING', 'Requesting camera access...');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.cameraStatus = 'ERROR';
      this.backdropMode = 'CYBER_GRID';
      this.callbacks.onBackdropChange(this.backdropMode);
      this.callbacks.onCameraStatusChange(
        'ERROR',
        'Camera API is unavailable in this browser. You can play with mouse or touch.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 360 },
          frameRate: { ideal: 60, min: 30 },
        },
        audio: false,
      });

      if (this.destroyed) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      this.mediaStream = stream;
      this.video.srcObject = stream;
      await this.video.play();

      this.callbacks.onCameraStatusChange(
        'LOADING',
        'Starting background hand tracker...'
      );

      // Primary path: dedicated off-thread Web Worker (keeps main loop locked at 60 FPS!)
      const workerOk = await this.initWorkerTracker();
      if (!workerOk && !this.destroyed) {
        await this.initFallbackLandmarker();
      }

      if (this.destroyed) return;

      this.cameraStatus = 'ACTIVE';
      if (this.backdropMode === 'CYBER_GRID') {
        this.backdropMode = 'GHOST_MIRROR';
        this.callbacks.onBackdropChange(this.backdropMode);
      }
      this.syncOrbsForState();
      this.callbacks.onCameraStatusChange('ACTIVE');
    } catch (err) {
      this.stopCameraStream();
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        this.cameraStatus = 'DENIED';
        this.callbacks.onCameraStatusChange(
          'DENIED',
          'Camera access was denied. Enable permissions or continue with mouse and touch.'
        );
      } else {
        this.cameraStatus = 'ERROR';
        this.callbacks.onCameraStatusChange(
          'ERROR',
          'Could not initialize camera tracking. You can still play with mouse and touch.'
        );
      }
      this.backdropMode = 'CYBER_GRID';
      this.callbacks.onBackdropChange(this.backdropMode);
    }
  }

  public stopCameraStream(): void {
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
    this.video.srcObject = null;
    this.lastVideoTime = -1;
    this.workerBusy = false;
    this.captureInProgress = false;
    this.blades.forEach((b, idx) => {
      b.points = [];
      b.targetPos = null;
      b.currentPos = null;
      b.velocity = { x: 0, y: 0 };
      b.handSkeleton = null;
      b.activeStroke = null;
      b.isSlicing = false;
      b.inGrace = false;
      this.tipFilters[idx].reset();
      this.pendingOutlierJump[idx] = 0;
      this.resetFingerLock(idx);
    });
    if (this.handsDetectedCount !== 0) {
      this.handsDetectedCount = 0;
      this.callbacks.onHandsDetectedChange(0);
    }
  }

  public startGame(): void {
    this.sound.unlock();
    this.sound.playOrbSlice();

    resetEntityIds();
    this.splatters = [];
    this.initParticlePool();
    this.state = 'PLAYING';
    this.score = 0;
    this.lives = MAX_LIVES;
    this.slicedCount = 0;
    this.bestCombo = 0;
    this.playElapsed = 0;
    this.waveTimer = 0.52;
    this.hitstopTimer = 0;
    this.fruits = [];
    this.halves = [];
    this.ripples = [];
    this.slashLines = [];
    this.floatingTexts = [];
    this.recentSliceTimestamps = [];
    this.comboTint = 0;
    this.shakeIntensity = 0;
    this.flashAlpha = 0.2;
    this.flashColor = '#22D3EE';
    this.syncOrbsForState();

    this.callbacks.onScoreChange(this.score, this.bestScore);
    this.callbacks.onLivesChange(this.lives, MAX_LIVES);
    this.callbacks.onStateChange('PLAYING');
  }

  public returnToMenu(): void {
    this.state = 'MENU';
    this.fruits = [];
    this.halves = [];
    this.recentSliceTimestamps = [];
    this.syncOrbsForState();
    this.callbacks.onStateChange('MENU');
  }

  private triggerGameOver(reason: 'mine' | 'lives'): void {
    if (this.state !== 'PLAYING') return;
    this.state = 'GAME_OVER';
    this.lastEndReason = reason;

    // Distinct "Game Lost" fanfare (separate from single-fruit miss and bomb boom!)
    this.sound.playGameOver(reason === 'mine');

    const isNewBest = this.score > this.bestScore;
    if (isNewBest) {
      this.bestScore = this.score;
      this.saveBestScore(this.bestScore);
      this.callbacks.onScoreChange(this.score, this.bestScore);
    }

    this.syncOrbsForState();

    const stats: EndStats = {
      score: this.score,
      bestScore: this.bestScore,
      slicedCount: this.slicedCount,
      bestCombo: this.bestCombo,
      reason: this.lastEndReason,
      isNewBest,
    };
    this.callbacks.onStateChange('GAME_OVER', stats);
  }

  private handleResize = (): void => {
    const parent = this.canvas.parentElement;
    const width = parent ? parent.clientWidth : window.innerWidth;
    const height = parent ? parent.clientHeight : window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);

    this.width = Math.max(320, width);
    this.height = Math.max(240, height);
    this.dpr = dpr;

    this.canvas.width = Math.floor(this.width * dpr);
    this.canvas.height = Math.floor(this.height * dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;

    this.syncOrbsForState();
  };

  private getPointerPos(e: PointerEvent): Vec2 {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }

  private handlePointerDown = (e: PointerEvent): void => {
    this.sound.unlock();
    const pos = this.getPointerPos(e);
    this.pointerActive = true;
    this.pointerDown = true;
    this.lastPointerEventTime = this.elapsedTotal;

    this.pointerBlade.targetPos = { x: pos.x, y: pos.y };
    this.pointerBlade.currentPos = { x: pos.x, y: pos.y };
    this.pointerBlade.lastDetectedAt = this.elapsedTotal;
    this.pointerBlade.points = [{ x: pos.x, y: pos.y, t: this.elapsedTotal, speed: 0 }];
    this.pointerBlade.activeStroke = null;
    this.pointerBlade.inGrace = false;

    for (let i = 0; i < this.orbs.length; i++) {
      const orb = this.orbs[i];
      if (orb.cooldown <= 0 && distance(pos, orb) <= orb.radius * 1.15) {
        this.activateOrb(orb, pos, -Math.PI * 0.25);
        return;
      }
    }

    // Direct click-to-slice fruits & click-to-detonate Storm Mines (instant feedback + boom sound!)
    const cutAngle = -Math.PI * 0.22 + (Math.random() - 0.5) * 0.35;
    if (this.state === 'PLAYING' || this.state === 'MENU') {
      for (let i = 0; i < this.fruits.length; i++) {
        const entity = this.fruits[i];
        if (entity.sliced) continue;
        if (this.state === 'MENU' && entity.isMine) continue;
        const hitRadius = entity.isMine ? entity.radius * 1.02 : entity.radius * 1.18;
        if (distance(pos, entity) <= hitRadius) {
          entity.sliced = true;
          if (this.state === 'PLAYING') {
            if (entity.isMine) {
              this.detonateMine(entity, pos);
            } else {
              this.sliceFruit(entity, pos, cutAngle, 0);
            }
          } else {
            this.sliceDemoFruit(entity, pos, cutAngle, 0);
          }
          return;
        }
      }
    }

    // Crisp click slash flash even on empty space
    if (this.trailMode === 'blade') {
      this.sound.playWhoosh(0.55);
      this.slashLines.push({
        x: pos.x,
        y: pos.y,
        angle: cutAngle,
        length: 68,
        color: '#22D3EE',
        life: 0.14,
        maxLife: 0.14,
      });
    }
  };

  private handlePointerMove = (e: PointerEvent): void => {
    const pos = this.getPointerPos(e);
    this.pointerActive = true;
    this.lastPointerEventTime = this.elapsedTotal;
    this.pointerBlade.targetPos = pos;
    this.pointerBlade.lastDetectedAt = this.elapsedTotal;
    this.pointerBlade.inGrace = false;
  };

  private handlePointerUp = (): void => {
    this.pointerDown = false;
    if (this.trailMode === 'calligraphy') {
      this.pointerBlade.activeStroke = null;
    }
  };

  private handlePointerLeave = (): void => {
    this.pointerActive = false;
    this.pointerDown = false;
    this.pointerBlade.targetPos = null;
    this.pointerBlade.activeStroke = null;
    this.pointerBlade.isSlicing = false;
  };

  private mapNormalizedLandmarkToCanvas(normX: number, normY: number): Vec2 {
    const vw = this.video.videoWidth || 640;
    const vh = this.video.videoHeight || 360;
    const cover = Math.max(this.width / vw, this.height / vh);
    const drawW = vw * cover;
    const drawH = vh * cover;
    const offsetX = (this.width - drawW) * 0.5;
    const offsetY = (this.height - drawH) * 0.5;

    return {
      x: this.width - (normX * drawW + offsetX),
      y: normY * drawH + offsetY,
    };
  }

  /** Computes an aspect-ratio-locked downscaled capture size matching the exact webcam frame. */
  private getCaptureSize(): { w: number; h: number } {
    const vw = this.video.videoWidth || 640;
    const vh = this.video.videoHeight || 360;
    const scale = Math.min(1, CV_MAX_EDGE / Math.max(vw, vh));
    return {
      w: Math.max(64, Math.round(vw * scale)),
      h: Math.max(64, Math.round(vh * scale)),
    };
  }

  /**
   * Sends ONE aspect-locked downscaled ImageBitmap to the off-thread Worker at a time.
   * Zero main-thread blocking — the game loop stays locked at 60–120 FPS even if
   * the user's device takes longer per MediaPipe inference!
   */
  private scheduleCvFrame(nowMs: number): void {
    if (this.cameraStatus !== 'ACTIVE' || this.video.readyState < 2) return;
    if (this.video.currentTime === this.lastVideoTime) return;

    const { w: capW, h: capH } = this.getCaptureSize();

    // Path 1: Dedicated Web Worker (preferred — zero main-thread stalls!)
    if (this.workerReady && this.trackerWorker) {
      if (this.workerBusy || this.captureInProgress) return;

      this.lastVideoTime = this.video.currentTime;
      this.captureInProgress = true;

      const bitmapPromise = this.supportsResizeBitmap
        ? createImageBitmap(this.video, {
            resizeWidth: capW,
            resizeHeight: capH,
            resizeQuality: 'medium',
          }).catch(() => {
            this.supportsResizeBitmap = false;
            return this.captureViaCanvas(capW, capH);
          })
        : this.captureViaCanvas(capW, capH);

      void bitmapPromise
        .then((bitmap) => {
          this.captureInProgress = false;
          if (!bitmap || this.destroyed || !this.trackerWorker || !this.workerReady) {
            bitmap?.close();
            return;
          }
          this.workerBusy = true;
          const msg: WorkerInMessage = {
            type: 'DETECT',
            bitmap,
            timestampMs: nowMs,
          };
          this.trackerWorker.postMessage(msg, [bitmap]);
        })
        .catch(() => {
          this.captureInProgress = false;
        });
      return;
    }

    // Path 2: Non-starving main-thread fallback (only if Worker creation failed)
    if (!this.fallbackLandmarker || !this.captureCtx) return;

    // Duty-cycle guard: never let MediaPipe consume more than ~28% of frame time!
    const cooldownMs = Math.max(28, this.avgInferMs * 2.5);
    if (nowMs - this.fallbackLastDetectMs < cooldownMs) return;

    this.lastVideoTime = this.video.currentTime;
    this.fallbackLastDetectMs = nowMs;

    const monoMs = Math.max(nowMs, this.fallbackLastTsMs + 1);
    this.fallbackLastTsMs = monoMs;

    if (this.captureCanvas.width !== capW || this.captureCanvas.height !== capH) {
      this.captureCanvas.width = capW;
      this.captureCanvas.height = capH;
    }

    const t0 = performance.now();
    this.captureCtx.drawImage(this.video, 0, 0, capW, capH);
    const hands: WorkerHandData[] = [];
    try {
      const result = this.fallbackLandmarker.detectForVideo(this.captureCanvas, monoMs);
      const allLandmarks = result.landmarks || [];
      for (let i = 0; i < allLandmarks.length; i++) {
        const raw = allLandmarks[i];
        if (!raw || raw.length < 18) continue;
        const pts = raw.map((p) => ({ x: p.x, y: p.y }));
        hands.push({
          landmarks: pts,
          palmCenter: computePalmCenter(pts),
          indexTip: pts[8],
        });
      }
    } catch {
      return;
    }
    const inferMs = performance.now() - t0;
    this.avgInferMs = this.avgInferMs * 0.78 + inferMs * 0.22;
    this.processDetectedHands(hands, monoMs);
  }

  private captureViaCanvas(capW: number, capH: number): Promise<ImageBitmap | null> {
    if (!this.captureCtx) return Promise.resolve(null);
    if (this.captureCanvas.width !== capW || this.captureCanvas.height !== capH) {
      this.captureCanvas.width = capW;
      this.captureCanvas.height = capH;
    }
    this.captureCtx.drawImage(this.video, 0, 0, capW, capH);
    return createImageBitmap(this.captureCanvas);
  }

  private processDetectedHands(rawHands: WorkerHandData[], timestampMs: number): void {
    const count = Math.min(this.handCountMode, rawHands.length);
    if (count !== this.handsDetectedCount) {
      this.handsDetectedCount = count;
      this.callbacks.onHandsDetectedChange(count);
    }

    const mappedHands = rawHands.slice(0, count).map((h) => {
      const palm = this.mapNormalizedLandmarkToCanvas(h.palmCenter.x, h.palmCenter.y);
      const mappedLm = h.landmarks.map((p) =>
        this.mapNormalizedLandmarkToCanvas(p.x, p.y)
      );
      return {
        palm,
        landmarks: mappedLm,
      };
    });

    const assigned: ((typeof mappedHands)[number] | null)[] = [null, null];
    if (mappedHands.length === 2) {
      const b0 = this.blades[0].currentPos;
      const b1 = this.blades[1].currentPos;
      if (b0 && b1) {
        const dKeep =
          distance(b0, mappedHands[0].palm) + distance(b1, mappedHands[1].palm);
        const dSwap =
          distance(b0, mappedHands[1].palm) + distance(b1, mappedHands[0].palm);
        if (dSwap < dKeep) {
          assigned[0] = mappedHands[1];
          assigned[1] = mappedHands[0];
        } else {
          assigned[0] = mappedHands[0];
          assigned[1] = mappedHands[1];
        }
      } else {
        assigned[0] = mappedHands[0];
        assigned[1] = mappedHands[1];
      }
    } else if (mappedHands.length === 1) {
      if (this.handCountMode === 1) {
        assigned[0] = mappedHands[0];
      } else {
        const pt = mappedHands[0].palm;
        const d0 = this.blades[0].currentPos
          ? distance(this.blades[0].currentPos, pt)
          : 0;
        const d1 = this.blades[1].currentPos
          ? distance(this.blades[1].currentPos, pt)
          : Infinity;
        const slot = this.blades[1].currentPos && d1 < d0 ? 1 : 0;
        assigned[slot] = mappedHands[0];
      }
    }

    const maxSingleJump = Math.hypot(this.width, this.height) * 0.65;
    const nowSec = timestampMs / 1000;

    for (let s = 0; s < 2; s++) {
      const blade = this.blades[s];
      const hand = assigned[s];
      if (!hand) continue;

      let activeAnchor: Vec2;
      let activeFingerIndex: number | null;
      if (this.trackTarget === 'palm') {
        activeAnchor = hand.palm;
        activeFingerIndex = null;
        this.resetFingerLock(s);
      } else {
        // Smart Any-Finger mode with Schmitt-trigger lock & multi-frame switch debounce
        const lock = this.fingerLocks[s];
        const prevTipIdx = lock.lockedTipIdx;
        const picked = selectActiveFingertip(hand.landmarks, hand.palm, lock);
        if (prevTipIdx !== null && prevTipIdx !== picked.tipIdx) {
          this.tipFilters[s].resetVelocity();
        }
        activeAnchor = picked.point;
        activeFingerIndex = picked.tipIdx;
      }

      if (
        blade.targetPos &&
        this.elapsedTotal - blade.lastDetectedAt < 0.05 &&
        distance(blade.targetPos, activeAnchor) > maxSingleJump &&
        this.pendingOutlierJump[s] < 1
      ) {
        this.pendingOutlierJump[s] += 1;
        continue;
      }
      this.pendingOutlierJump[s] = 0;

      // Directional anisotropic One Euro Filter: keeps straight lines laser-straight
      const filteredAnchor = this.tipFilters[s].filter(activeAnchor, nowSec);
      blade.targetPos = filteredAnchor;
      blade.velocity = { x: 0, y: 0 };

      if (!blade.handSkeleton || blade.handSkeleton.landmarks.length !== hand.landmarks.length) {
        const syncedLm = hand.landmarks.map((p) => ({ x: p.x, y: p.y }));
        if (activeFingerIndex !== null && syncedLm[activeFingerIndex]) {
          syncedLm[activeFingerIndex] = { x: filteredAnchor.x, y: filteredAnchor.y };
        }
        blade.handSkeleton = {
          landmarks: syncedLm,
          palmCenter: hand.palm,
          anchor: filteredAnchor,
          activeFingerIndex,
        };
      } else {
        const a = 0.42;
        const prevLm = blade.handSkeleton.landmarks;
        const blendedLm: Vec2[] = new Array(hand.landmarks.length);
        for (let k = 0; k < hand.landmarks.length; k++) {
          blendedLm[k] = {
            x: prevLm[k].x + (hand.landmarks[k].x - prevLm[k].x) * a,
            y: prevLm[k].y + (hand.landmarks[k].y - prevLm[k].y) * a,
          };
        }
        // Keep the active fingertip joint locked to the smooth filtered anchor
        if (activeFingerIndex !== null && blendedLm[activeFingerIndex]) {
          blendedLm[activeFingerIndex] = { x: filteredAnchor.x, y: filteredAnchor.y };
        }
        blade.handSkeleton = {
          landmarks: blendedLm,
          palmCenter: {
            x:
              blade.handSkeleton.palmCenter.x +
              (hand.palm.x - blade.handSkeleton.palmCenter.x) * a,
            y:
              blade.handSkeleton.palmCenter.y +
              (hand.palm.y - blade.handSkeleton.palmCenter.y) * a,
          },
          anchor: filteredAnchor,
          activeFingerIndex,
        };
      }
      blade.lastDetectedAt = this.elapsedTotal;
      blade.inGrace = false;
    }
  }

  private getDynamicGraceSec(): number {
    return Math.max(
      MIN_HAND_LOST_GRACE_SEC,
      Math.min(MAX_HAND_LOST_GRACE_SEC, (this.avgInferMs * 2.5) / 1000)
    );
  }

  private advanceBladeFrame(
    blade: BladeTrack,
    dt: number,
    allowDrawStroke: boolean
  ): void {
    const timeSinceSeen = this.elapsedTotal - blade.lastDetectedAt;
    const graceSec =
      blade.source === 'hand' ? this.getDynamicGraceSec() : MIN_HAND_LOST_GRACE_SEC;

    if (timeSinceSeen > graceSec || !blade.targetPos) {
      blade.inGrace = false;
      blade.isSlicing = false;
      blade.speed = 0;
      blade.activeStroke = null;
      if (timeSinceSeen > graceSec + 0.12) {
        blade.currentPos = null;
        blade.targetPos = null;
        blade.velocity = { x: 0, y: 0 };
        blade.handSkeleton = null;
        if (blade.source === 'hand') {
          this.tipFilters[blade.slot].reset();
          this.pendingOutlierJump[blade.slot] = 0;
          this.resetFingerLock(blade.slot);
        }
      }
      return;
    }

    if (blade.source === 'hand' && timeSinceSeen > 0.05) {
      blade.inGrace = true;
    }

    // Direct interpolation to the One-Euro-filtered targetPos (NO velocity-lead overshoot!)
    // Eliminates zigzag reversal whipping so the blade tracks your real hand 1:1.
    const prev = blade.currentPos ? { ...blade.currentPos } : null;
    const next = prev
      ? interpolateExp(prev, blade.targetPos, dt)
      : { x: blade.targetPos.x, y: blade.targetPos.y };

    blade.currentPos = next;
    // Keep the rendered skeleton active fingertip locked 1:1 to the smooth reticle every frame
    if (blade.handSkeleton) {
      const tipIdx = blade.handSkeleton.activeFingerIndex;
      if (tipIdx !== null && blade.handSkeleton.landmarks[tipIdx]) {
        blade.handSkeleton.landmarks[tipIdx].x = next.x;
        blade.handSkeleton.landmarks[tipIdx].y = next.y;
      }
    }

    const minSpeed = getMinSliceSpeed(this.width, this.height);
    const stepDist = prev ? distance(prev, next) : 0;
    const speed = prev && dt > 0.0001 ? stepDist / dt : 0;

    blade.speed = speed;
    blade.isSlicing = speed >= minSpeed;

    // 2-pass local Laplacian StreamLine smoothing: flattens S-waves while keeping head crisp
    const lastBladePt =
      blade.points.length > 0 ? blade.points[blade.points.length - 1] : null;
    const minTrailSpacing = blade.source === 'hand' ? 5.5 : 2.5;
    if (!lastBladePt || distance(lastBladePt, next) >= minTrailSpacing) {
      const pt = { x: next.x, y: next.y, t: this.elapsedTotal, speed };
      blade.points.push(pt);
      if (blade.points.length > MAX_BLADE_POINTS) {
        blade.points.shift();
      }
      if (blade.points.length >= 3) {
        const pull = blade.source === 'hand' ? 0.42 : 0.16;
        const startIdx = Math.max(1, blade.points.length - 4);
        const endIdx = blade.points.length - 1;
        for (let pass = 0; pass < 2; pass++) {
          for (let i = endIdx - 1; i >= startIdx; i--) {
            const pL = blade.points[i - 1];
            const pC = blade.points[i];
            const pR = blade.points[i + 1];
            pC.x += ((pL.x + pR.x) * 0.5 - pC.x) * pull;
            pC.y += ((pL.y + pR.y) * 0.5 - pC.y) * pull;
          }
        }
      }

      if (this.trailMode === 'calligraphy' && allowDrawStroke) {
        this.appendCalligraphyPoint(blade, pt);
      }
    }

    if (prev && blade.isSlicing) {
      const sparkColor = blade.slot === 0 ? '#67E8F9' : '#C4B5FD';
      if (Math.random() < 0.65) {
        const angle = Math.atan2(next.y - prev.y, next.x - prev.x) + Math.PI;
        this.spawnParticle(
          next.x + (Math.random() - 0.5) * 6,
          next.y + (Math.random() - 0.5) * 6,
          Math.cos(angle) * (60 + Math.random() * 140) + (Math.random() - 0.5) * 80,
          Math.sin(angle) * (60 + Math.random() * 140) + (Math.random() - 0.5) * 80,
          2.2 + Math.random() * 2.4,
          Math.random() > 0.3 ? sparkColor : '#FFFFFF',
          0.9,
          0.22 + Math.random() * 0.14,
          0.08,
          'spark'
        );
      }

      if (speed > minSpeed * 1.35 && this.elapsedTotal - blade.lastWhoosh > 0.2) {
        blade.lastWhoosh = this.elapsedTotal;
        this.sound.playWhoosh(Math.min(1, speed / (minSpeed * 4.2)));
      }

      this.checkSliceCollisions(prev, next, blade);
    }
  }

  private appendCalligraphyPoint(
    blade: BladeTrack,
    pt: { x: number; y: number; t: number; speed: number }
  ): void {
    if (!blade.activeStroke) {
      const stroke: CalligraphyStroke = { slot: blade.slot, points: [pt] };
      blade.activeStroke = stroke;
      this.calligraphyStrokes.push(stroke);
      this.calligraphyPointCount += 1;
      this.reportInkState(true);
    } else {
      const pts = blade.activeStroke.points;
      const last = pts[pts.length - 1];
      const spacing = blade.source === 'hand' ? 6.5 : 3.2;
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= spacing) {
        pts.push({ ...pt });
        this.calligraphyPointCount += 1;
        // 2-pass local Laplacian StreamLine smoothing keeps strokes laser-straight
        if (pts.length >= 3) {
          const pull = blade.source === 'hand' ? 0.48 : 0.2;
          const startIdx = Math.max(1, pts.length - 5);
          const endIdx = pts.length - 1;
          for (let pass = 0; pass < 2; pass++) {
            for (let i = endIdx - 1; i >= startIdx; i--) {
              const pL = pts[i - 1];
              const pC = pts[i];
              const pR = pts[i + 1];
              pC.x += ((pL.x + pR.x) * 0.5 - pC.x) * pull;
              pC.y += ((pL.y + pR.y) * 0.5 - pC.y) * pull;
            }
          }
        }
      }
    }

    while (
      this.calligraphyPointCount > MAX_CALLIGRAPHY_POINTS &&
      this.calligraphyStrokes.length > 1
    ) {
      const removed = this.calligraphyStrokes.shift();
      if (removed) this.calligraphyPointCount -= removed.points.length;
    }
  }

  private checkSliceCollisions(prev: Vec2, next: Vec2, blade: BladeTrack): void {
    const cutAngle = Math.atan2(next.y - prev.y, next.x - prev.x);

    if (this.state !== 'PLAYING') {
      for (let i = 0; i < this.orbs.length; i++) {
        const orb = this.orbs[i];
        if (orb.cooldown > 0) continue;
        const hit = segmentIntersectsCircle(prev, next, orb, orb.radius * 1.06);
        if (hit.hit) {
          this.activateOrb(orb, hit.point, cutAngle);
          return;
        }
      }
      // Allow practice-slicing live background fruits on the home screen (no score/lives impact)
      if (this.state === 'MENU') {
        for (let i = 0; i < this.fruits.length; i++) {
          const entity = this.fruits[i];
          if (entity.sliced || entity.isMine) continue;
          const hit = segmentIntersectsCircle(prev, next, entity, entity.radius * 1.14);
          if (!hit.hit) continue;
          entity.sliced = true;
          this.sliceDemoFruit(entity, hit.point, cutAngle, blade.slot);
        }
      }
      return;
    }

    for (let i = 0; i < this.fruits.length; i++) {
      const entity = this.fruits[i];
      if (entity.sliced) continue;
      const effectiveR = entity.isMine ? entity.radius * 0.88 : entity.radius * 1.12;
      const hit = segmentIntersectsCircle(prev, next, entity, effectiveR);
      if (!hit.hit) continue;

      entity.sliced = true;
      if (entity.isMine) {
        this.detonateMine(entity, hit.point);
        return;
      }
      this.sliceFruit(entity, hit.point, cutAngle, blade.slot);
    }
  }

  private sliceDemoFruit(
    fruit: FruitEntity,
    hitPoint: Vec2,
    cutAngle: number,
    slot: 0 | 1
  ): void {
    const palette = FRUIT_PALETTES[fruit.kind];
    this.sound.playSlice(Math.floor(Math.random() * 3));
    this.stampSplatter(fruit.x, fruit.y, palette.splash, cutAngle, fruit.radius / 42);
    this.ripples.push({
      x: hitPoint.x,
      y: hitPoint.y,
      radius: fruit.radius * 0.35,
      maxRadius: fruit.radius * 2.1,
      color: slot === 0 ? '#67E8F9' : '#C4B5FD',
      life: 0.3,
      maxLife: 0.3,
      lineWidth: 3.5,
    });
    this.slashLines.push({
      x: fruit.x,
      y: fruit.y,
      angle: cutAngle,
      length: fruit.radius * 3.0,
      color: palette.splash,
      life: 0.19,
      maxLife: 0.19,
    });
    const perpX = -Math.sin(cutAngle);
    const perpY = Math.cos(cutAngle);
    const kick = 125 + Math.random() * 55;
    for (const side of [-1, 1] as const) {
      this.halves.push({
        kind: fruit.kind,
        x: fruit.x + perpX * side * 7,
        y: fruit.y + perpY * side * 7,
        vx: fruit.vx + perpX * side * kick + (Math.random() - 0.5) * 36,
        vy: fruit.vy + perpY * side * kick - 80,
        radius: fruit.radius,
        angle: cutAngle,
        angularVel: side * (2.6 + Math.random() * 3.0),
        cutAngle,
        side,
        life: 1.35,
        maxLife: 1.35,
      });
    }
    for (let i = 0; i < 10; i++) {
      const a = cutAngle + (Math.random() > 0.5 ? 0 : Math.PI) + (Math.random() - 0.5) * 1.4;
      const spd = 110 + Math.random() * 260;
      this.spawnParticle(
        fruit.x,
        fruit.y,
        Math.cos(a) * spd + fruit.vx * 0.25,
        Math.sin(a) * spd + fruit.vy * 0.2 - 50,
        3 + Math.random() * 4.2,
        i % 4 === 0 ? palette.flesh : palette.splash,
        0.9,
        0.4 + Math.random() * 0.3,
        0.9,
        'pulp'
      );
    }
    this.shakeIntensity = Math.max(this.shakeIntensity, 2.2);
  }

  private activateOrb(orb: MenuOrb, point: Vec2, cutAngle: number): void {
    this.ripples.push({
      x: orb.x,
      y: orb.y,
      radius: orb.radius * 0.6,
      maxRadius: orb.radius * 3.1,
      color: orb.accentColor,
      life: 0.45,
      maxLife: 0.45,
      lineWidth: 5,
    });
    this.slashLines.push({
      x: point.x,
      y: point.y,
      angle: cutAngle,
      length: orb.radius * 3.4,
      color: '#22D3EE',
      life: 0.24,
      maxLife: 0.24,
    });
    for (let i = 0; i < 20; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 110 + Math.random() * 290;
      this.spawnParticle(
        orb.x,
        orb.y,
        Math.cos(a) * spd,
        Math.sin(a) * spd,
        2.8 + Math.random() * 3.6,
        i % 3 === 0 ? '#FFFFFF' : '#22D3EE',
        0.95,
        0.48 + Math.random() * 0.24,
        0.22,
        'spark'
      );
    }
    this.startGame();
  }

  private sliceFruit(
    fruit: FruitEntity,
    hitPoint: Vec2,
    cutAngle: number,
    slot: 0 | 1
  ): void {
    const palette = FRUIT_PALETTES[fruit.kind];

    this.score += 1;
    this.slicedCount += 1;

    this.recentSliceTimestamps.push({ t: this.elapsedTotal, x: fruit.x, y: fruit.y });
    this.recentSliceTimestamps = this.recentSliceTimestamps.filter(
      (s) => this.elapsedTotal - s.t <= COMBO_WINDOW_SEC
    );

    const comboSize = this.recentSliceTimestamps.length;
    this.sound.playSlice(comboSize - 1);

    if (comboSize >= 3 && this.elapsedTotal - this.lastComboTriggerAt > 0.28) {
      this.lastComboTriggerAt = this.elapsedTotal;
      const bonus = comboSize;
      this.score += bonus;
      if (comboSize > this.bestCombo) this.bestCombo = comboSize;

      this.sound.playComboChime(comboSize);
      this.comboTint = 1;
      this.flashAlpha = 0.16;
      this.flashColor = '#22D3EE';
      this.shakeIntensity = Math.max(this.shakeIntensity, 7);
      this.hitstopTimer = 0.025;

      this.ripples.push({
        x: fruit.x,
        y: fruit.y,
        radius: 18,
        maxRadius: Math.min(this.width, this.height) * 0.36,
        color: '#67E8F9',
        life: 0.55,
        maxLife: 0.55,
        lineWidth: 6,
      });

      this.floatingTexts.push({
        x: fruit.x,
        y: fruit.y - 34,
        vy: -95,
        text: `${comboSize}x GALE COMBO`,
        subtext: `+${bonus} BONUS`,
        color: '#67E8F9',
        scale: 1.12,
        life: 1.05,
        maxLife: 1.05,
      });

      this.callbacks.onCombo({
        count: comboSize,
        bonus,
        timestamp: Date.now(),
      });
    } else {
      this.floatingTexts.push({
        x: fruit.x,
        y: fruit.y - 16,
        vy: -76,
        text: '+1',
        color: palette.splash,
        scale: 0.85,
        life: 0.6,
        maxLife: 0.6,
      });
    }

    if (this.score > this.bestScore) {
      this.bestScore = this.score;
      this.saveBestScore(this.bestScore);
    }
    this.callbacks.onScoreChange(this.score, this.bestScore);

    this.stampSplatter(fruit.x, fruit.y, palette.splash, cutAngle, fruit.radius / 40);

    this.ripples.push({
      x: hitPoint.x,
      y: hitPoint.y,
      radius: fruit.radius * 0.35,
      maxRadius: fruit.radius * 2.15,
      color: slot === 0 ? '#67E8F9' : '#C4B5FD',
      life: 0.3,
      maxLife: 0.3,
      lineWidth: 3.5,
    });
    this.slashLines.push({
      x: fruit.x,
      y: fruit.y,
      angle: cutAngle,
      length: fruit.radius * 3.1,
      color: palette.splash,
      life: 0.19,
      maxLife: 0.19,
    });

    const perpX = -Math.sin(cutAngle);
    const perpY = Math.cos(cutAngle);
    const kick = 135 + Math.random() * 65;

    for (const side of [-1, 1] as const) {
      this.halves.push({
        kind: fruit.kind,
        x: fruit.x + perpX * side * 7,
        y: fruit.y + perpY * side * 7,
        vx: fruit.vx + perpX * side * kick + (Math.random() - 0.5) * 40,
        vy: fruit.vy + perpY * side * kick - 85,
        radius: fruit.radius,
        angle: cutAngle,
        angularVel: side * (2.6 + Math.random() * 3.2),
        cutAngle,
        side,
        life: 1.45,
        maxLife: 1.45,
      });
    }

    for (let i = 0; i < 12; i++) {
      const spread = (Math.random() - 0.5) * 1.4;
      const a = cutAngle + (Math.random() > 0.5 ? 0 : Math.PI) + spread;
      const spd = 120 + Math.random() * 300;
      this.spawnParticle(
        fruit.x,
        fruit.y,
        Math.cos(a) * spd + fruit.vx * 0.25,
        Math.sin(a) * spd + fruit.vy * 0.2 - 50,
        3 + Math.random() * 4.8,
        i % 4 === 0 ? palette.flesh : palette.splash,
        0.92,
        0.42 + Math.random() * 0.34,
        0.9,
        'pulp'
      );
    }

    if (fruit.kind !== 'solar-yuzu') {
      for (let i = 0; i < 4; i++) {
        const a = Math.random() * Math.PI * 2;
        const spd = 90 + Math.random() * 200;
        this.spawnParticle(
          fruit.x,
          fruit.y,
          Math.cos(a) * spd,
          Math.sin(a) * spd - 70,
          2.6 + Math.random() * 1.4,
          palette.seed,
          0.95,
          0.62 + Math.random() * 0.24,
          1.15,
          'seed'
        );
      }
    }

    this.shakeIntensity = Math.max(this.shakeIntensity, 2.8);
  }

  private detonateMine(mine: FruitEntity, hitPoint: Vec2): void {
    this.sound.playMineExplosion();
    this.shakeIntensity = 22;
    this.flashAlpha = 0.7;
    this.flashColor = '#EF4444';

    this.ripples.push({
      x: mine.x,
      y: mine.y,
      radius: mine.radius * 0.5,
      maxRadius: Math.max(this.width, this.height) * 0.55,
      color: '#FCA5A5',
      life: 0.65,
      maxLife: 0.65,
      lineWidth: 10,
    });

    for (let i = 0; i < 28; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 140 + Math.random() * 420;
      this.spawnParticle(
        hitPoint.x,
        hitPoint.y,
        Math.cos(a) * spd,
        Math.sin(a) * spd,
        3.5 + Math.random() * 5.5,
        i % 3 === 0 ? '#FEF08A' : i % 2 === 0 ? '#EF4444' : '#334155',
        0.95,
        0.55 + Math.random() * 0.4,
        0.7,
        'debris'
      );
    }

    this.floatingTexts.push({
      x: mine.x,
      y: mine.y - 24,
      vy: -60,
      text: 'STORM MINE',
      color: '#FCA5A5',
      scale: 1.15,
      life: 1.0,
      maxLife: 1.0,
    });

    this.triggerGameOver('mine');
  }

  private update(dt: number): void {
    this.elapsedTotal += dt;

    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 36);
    this.flashAlpha = Math.max(0, this.flashAlpha - dt * 1.9);
    this.comboTint = Math.max(0, this.comboTint - dt * 1.4);

    if (this.hitstopTimer > 0) {
      this.hitstopTimer -= dt;
      return;
    }

    for (let i = 0; i < this.ambient.length; i++) {
      const p = this.ambient[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.x - p.length > this.width) {
        p.x = -p.length;
        p.y = Math.random() * this.height;
      }
      if (p.y > this.height) p.y = -20;
    }

    for (let s = 0; s < this.handCountMode; s++) {
      this.advanceBladeFrame(this.blades[s], dt, true);
    }

    if (this.pointerActive && this.pointerBlade.targetPos) {
      const canWritePointer = this.trailMode === 'blade' || this.pointerDown;
      if (this.pointerDown || this.elapsedTotal - this.lastPointerEventTime <= 0.14) {
        this.advanceBladeFrame(this.pointerBlade, dt, canWritePointer);
      } else {
        this.pointerBlade.isSlicing = false;
        this.pointerBlade.speed = 0;
        if (this.trailMode === 'calligraphy') {
          this.pointerBlade.activeStroke = null;
        }
      }
    } else {
      this.pointerBlade.isSlicing = false;
      this.pointerBlade.speed = 0;
      this.pointerBlade.activeStroke = null;
    }

    const allBlades = [...this.blades, this.pointerBlade];
    for (let i = 0; i < allBlades.length; i++) {
      const b = allBlades[i];
      while (b.points.length > 0 && this.elapsedTotal - b.points[0].t > 0.28) {
        b.points.shift();
      }
    }

    for (let i = 0; i < this.orbs.length; i++) {
      const orb = this.orbs[i];
      orb.cooldown = Math.max(0, orb.cooldown - dt);
      orb.y = orb.baseY + Math.sin(this.elapsedTotal * 2.1 + orb.phase) * 9;
    }

    const gravity = getGravity(this.height);

    if (this.state === 'PLAYING') {
      this.playElapsed += dt;
      this.waveTimer -= dt;
      if (this.waveTimer <= 0) {
        this.fruits.push(
          ...createWaveEntities(this.width, this.height, this.playElapsed, this.score)
        );
        this.waveTimer = getNextWaveDelay(this.playElapsed);
      }
    } else if (this.state === 'MENU') {
      // Live ambient demo fruits on the home screen (no mines, zero penalty)
      this.demoTimer -= dt;
      if (this.demoTimer <= 0 && this.fruits.length < 4) {
        const wave = createWaveEntities(this.width, this.height, 0, 0).filter(
          (e) => !e.isMine
        );
        if (wave.length > 0) {
          this.fruits.push(...wave.slice(0, 2));
        }
        this.demoTimer = 1.65 + Math.random() * 0.9;
      }
    }

    for (let i = this.fruits.length - 1; i >= 0; i--) {
      const f = this.fruits[i];
      stepGravityEntity(f, gravity, dt);

      if (f.y < this.height - f.radius * 0.4) f.enteredViewport = true;

      if (
        this.state === 'PLAYING' &&
        !f.sliced &&
        !f.isMine &&
        !f.missed &&
        f.enteredViewport &&
        f.vy > 0 &&
        f.y > this.height + f.radius * 1.4
      ) {
        f.missed = true;
        this.lives = Math.max(0, this.lives - 1);
        this.sound.playMiss();
        this.callbacks.onLivesChange(this.lives, MAX_LIVES);

        this.floatingTexts.push({
          x: Math.max(70, Math.min(this.width - 70, f.x)),
          y: this.height - 46,
          vy: -48,
          text: 'MISS',
          color: '#FB7185',
          scale: 0.88,
          life: 0.72,
          maxLife: 0.72,
        });

        if (this.lives <= 0) this.triggerGameOver('lives');
      }

      if (f.sliced || (f.y > this.height + f.radius * 3 && f.vy > 0)) {
        this.fruits.splice(i, 1);
      }
    }

    for (let i = this.halves.length - 1; i >= 0; i--) {
      const h = this.halves[i];
      stepGravityEntity(h, gravity * 1.05, dt);
      h.life -= dt;
      if (h.life <= 0 || h.y > this.height + h.radius * 3) {
        this.halves.splice(i, 1);
      }
    }

    for (let i = 0; i < this.particlePool.length; i++) {
      const p = this.particlePool[i];
      if (!p.active) continue;
      p.vy += gravity * p.gravityScale * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) p.active = false;
    }

    for (let i = this.splatters.length - 1; i >= 0; i--) {
      this.splatters[i].life -= dt;
      if (this.splatters[i].life <= 0) this.splatters.splice(i, 1);
    }

    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const r = this.ripples[i];
      r.life -= dt;
      const progress = 1 - Math.max(0, r.life / r.maxLife);
      r.radius = r.maxRadius * (1 - Math.pow(1 - progress, 2.6));
      if (r.life <= 0) this.ripples.splice(i, 1);
    }

    for (let i = this.slashLines.length - 1; i >= 0; i--) {
      this.slashLines[i].life -= dt;
      if (this.slashLines[i].life <= 0) this.slashLines.splice(i, 1);
    }

    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const f = this.floatingTexts[i];
      f.y += f.vy * dt;
      f.vy *= 0.94;
      f.life -= dt;
      if (f.life <= 0) this.floatingTexts.splice(i, 1);
    }
  }

  private loop = (nowMs: number): void => {
    if (this.destroyed) return;

    const dt = clampDt((nowMs - this.lastFrameMs) / 1000);
    this.lastFrameMs = nowMs;

    this.fpsFrameCount += 1;
    const fpsElapsed = nowMs - this.fpsWindowStartMs;
    if (fpsElapsed >= 450) {
      const fps = Math.round((this.fpsFrameCount * 1000) / fpsElapsed);
      this.fpsFrameCount = 0;
      this.fpsWindowStartMs = nowMs;
      if (fps !== this.lastReportedFps) {
        this.lastReportedFps = fps;
        this.callbacks.onFpsUpdate(fps);
      }
    }

    // Dispatch single-in-flight 320x180 frame to background Worker (zero main-thread blocking!)
    this.scheduleCvFrame(nowMs);

    // 60–120Hz physics + One-Euro interpolation + rendering
    this.update(dt);

    const shakeOffset =
      this.shakeIntensity > 0.1
        ? {
            x: (Math.random() - 0.5) * this.shakeIntensity * 2,
            y: (Math.random() - 0.5) * this.shakeIntensity * 2,
          }
        : { x: 0, y: 0 };

    const activeBlades: BladeTrack[] = [];
    for (let i = 0; i < this.handCountMode; i++) {
      if (this.blades[i].points.length > 0 || this.blades[i].currentPos) {
        activeBlades.push(this.blades[i]);
      }
    }
    const pointerIdle =
      this.cameraStatus === 'ACTIVE' &&
      this.handsDetectedCount > 0 &&
      !this.pointerDown &&
      this.elapsedTotal - this.lastPointerEventTime > 0.45;
    if (
      !pointerIdle &&
      (this.pointerBlade.points.length > 0 ||
        (this.pointerActive && this.pointerBlade.currentPos))
    ) {
      activeBlades.push(this.pointerBlade);
    }

    this.renderer.render(this.ctx, {
      width: this.width,
      height: this.height,
      dpr: this.dpr,
      time: this.elapsedTotal,
      backdropMode: this.backdropMode,
      trailMode: this.trailMode,
      hasVideoFrame: this.cameraStatus === 'ACTIVE' && this.video.readyState >= 2,
      fruits: this.fruits,
      halves: this.halves,
      particles: this.particlePool,
      splatters: this.splatters,
      ripples: this.ripples,
      slashLines: this.slashLines,
      floatingTexts: this.floatingTexts,
      ambient: this.ambient,
      blades: activeBlades,
      calligraphyStrokes: this.calligraphyStrokes,
      orbs: this.orbs,
      shakeOffset,
      flashAlpha: this.flashAlpha,
      flashColor: this.flashColor,
      comboTint: this.comboTint,
    });

    this.rafId = requestAnimationFrame(this.loop);
  };

  public destroy(): void {
    this.destroyed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    window.removeEventListener('resize', this.handleResize);
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('pointerleave', this.handlePointerLeave);

    this.stopCameraStream();

    if (this.workerInitResolve) {
      this.workerInitResolve();
    }

    if (this.trackerWorker) {
      try {
        const msg: WorkerInMessage = { type: 'CLOSE' };
        this.trackerWorker.postMessage(msg);
      } catch {
        // Ignore postMessage errors on closing worker
      }
      this.trackerWorker.terminate();
      this.trackerWorker = null;
      this.workerReady = false;
    }

    if (this.fallbackLandmarker) {
      try {
        this.fallbackLandmarker.close();
      } catch {
        // Ignore close errors
      }
      this.fallbackLandmarker = null;
    }
  }
}
