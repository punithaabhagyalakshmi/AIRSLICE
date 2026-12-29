import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { computePalmCenter } from './Physics';

const WASM_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm';
const HAND_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export interface WorkerPoint {
  x: number;
  y: number;
}

export interface WorkerHandData {
  /** All 21 normalized MediaPipe landmarks */
  landmarks: WorkerPoint[];
  /** Weighted rigid-bone palm centroid (wrist + MCP knuckles 5, 9, 13, 17) */
  palmCenter: WorkerPoint;
  /** Index fingertip (landmark 8) */
  indexTip: WorkerPoint;
}

export type WorkerInMessage =
  | { type: 'INIT'; numHands: 1 | 2 }
  | { type: 'DETECT'; bitmap: ImageBitmap; timestampMs: number }
  | { type: 'SET_NUM_HANDS'; numHands: 1 | 2 }
  | { type: 'CLOSE' };

export type WorkerOutMessage =
  | { type: 'READY'; delegate: 'GPU' | 'CPU' }
  | { type: 'ERROR'; message: string }
  | {
      type: 'RESULT';
      hands: WorkerHandData[];
      inferMs: number;
      timestampMs: number;
      delegate: 'GPU' | 'CPU';
    };

let visionFileset: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>> | null =
  null;
let landmarker: HandLandmarker | null = null;
let activeDelegate: 'GPU' | 'CPU' = 'GPU';
let currentNumHands: 1 | 2 = 1;
let lastTimestampMs = 0;

let benchmarkedFallback = false;
let gpuHandFrames = 0;
let gpuHandInferSum = 0;
let cpuTestFrames = 0;
let cpuTestInferSum = 0;
let switchingDelegate = false;

function post(msg: WorkerOutMessage): void {
  self.postMessage(msg);
}

async function createLandmarkerForDelegate(
  delegate: 'GPU' | 'CPU',
  numHands: 1 | 2
): Promise<HandLandmarker> {
  if (!visionFileset) {
    visionFileset = await FilesetResolver.forVisionTasks(WASM_CDN, true);
  }
  return HandLandmarker.createFromOptions(visionFileset, {
    baseOptions: {
      modelAssetPath: HAND_MODEL_URL,
      delegate,
    },
    runningMode: 'VIDEO',
    numHands,
    minHandDetectionConfidence: 0.54,
    minHandPresenceConfidence: 0.54,
    minTrackingConfidence: 0.58,
  });
}

async function init(numHands: 1 | 2): Promise<void> {
  currentNumHands = numHands;
  try {
    try {
      landmarker = await createLandmarkerForDelegate('GPU', numHands);
      activeDelegate = 'GPU';
    } catch {
      landmarker = await createLandmarkerForDelegate('CPU', numHands);
      activeDelegate = 'CPU';
      benchmarkedFallback = true;
    }
    post({ type: 'READY', delegate: activeDelegate });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to initialize hand tracker worker';
    post({ type: 'ERROR', message });
  }
}

async function maybeSwitchToFasterDelegate(
  inferMs: number,
  hasHand: boolean
): Promise<void> {
  if (switchingDelegate || !hasHand) return;

  if (activeDelegate === 'GPU' && !benchmarkedFallback) {
    gpuHandFrames += 1;
    gpuHandInferSum += inferMs;
    if (gpuHandFrames >= 8) {
      const avgGpu = gpuHandInferSum / gpuHandFrames;
      benchmarkedFallback = true;
      if (avgGpu > 90) {
        switchingDelegate = true;
        try {
          const cpuLandmarker = await createLandmarkerForDelegate('CPU', currentNumHands);
          landmarker?.close();
          landmarker = cpuLandmarker;
          activeDelegate = 'CPU';
          cpuTestFrames = 0;
          cpuTestInferSum = 0;
        } catch {
          // Keep GPU if CPU creation fails
        } finally {
          switchingDelegate = false;
        }
      }
    }
  } else if (activeDelegate === 'CPU' && gpuHandFrames >= 6 && cpuTestFrames < 6) {
    cpuTestFrames += 1;
    cpuTestInferSum += inferMs;
    if (cpuTestFrames >= 6) {
      const avgGpu = gpuHandInferSum / gpuHandFrames;
      const avgCpu = cpuTestInferSum / cpuTestFrames;
      if (avgCpu > avgGpu * 1.1) {
        switchingDelegate = true;
        try {
          const gpuLandmarker = await createLandmarkerForDelegate('GPU', currentNumHands);
          landmarker?.close();
          landmarker = gpuLandmarker;
          activeDelegate = 'GPU';
        } catch {
          // Stay on CPU
        } finally {
          switchingDelegate = false;
        }
      }
    }
  }
}

self.onmessage = async (event: MessageEvent<WorkerInMessage>) => {
  const data = event.data;

  if (data.type === 'INIT') {
    await init(data.numHands);
    return;
  }

  if (data.type === 'SET_NUM_HANDS') {
    currentNumHands = data.numHands;
    if (landmarker) {
      try {
        await landmarker.setOptions({ numHands: data.numHands });
      } catch {
        // Ignore transient option errors
      }
    }
    return;
  }

  if (data.type === 'CLOSE') {
    if (landmarker) {
      try {
        landmarker.close();
      } catch {
        // Ignore close errors
      }
      landmarker = null;
    }
    self.close();
    return;
  }

  if (data.type === 'DETECT') {
    const { bitmap, timestampMs } = data;
    if (!landmarker || switchingDelegate) {
      bitmap.close();
      post({
        type: 'RESULT',
        hands: [],
        inferMs: 0,
        timestampMs,
        delegate: activeDelegate,
      });
      return;
    }

    const monoMs = Math.max(timestampMs, lastTimestampMs + 1);
    lastTimestampMs = monoMs;

    const t0 = performance.now();
    const hands: WorkerHandData[] = [];

    try {
      const result = landmarker.detectForVideo(bitmap, monoMs);
      const allLandmarks = result.landmarks || [];
      for (let i = 0; i < allLandmarks.length; i++) {
        const raw = allLandmarks[i];
        if (!raw || raw.length < 18) continue;
        const pts: WorkerPoint[] = new Array(raw.length);
        for (let k = 0; k < raw.length; k++) {
          pts[k] = { x: raw[k].x, y: raw[k].y };
        }
        hands.push({
          landmarks: pts,
          palmCenter: computePalmCenter(pts),
          indexTip: pts[8],
        });
      }
    } catch {
      // Skip malformed frame
    } finally {
      bitmap.close();
    }

    const inferMs = performance.now() - t0;
    post({
      type: 'RESULT',
      hands,
      inferMs,
      timestampMs: monoMs,
      delegate: activeDelegate,
    });

    if (hands.length > 0) {
      void maybeSwitchToFasterDelegate(inferMs, true);
    }
  }
};
