import { Play } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { GameHome } from './components/GameHome';
import { HudOverlay } from './components/HudOverlay';
import { AirsliceEngine } from './engine/AirsliceEngine';
import type {
  BackdropMode,
  CameraStatus,
  ComboEvent,
  EndStats,
  GameState,
  HandCountMode,
  TrackTarget,
  TrailMode,
} from './types/game';

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const engineRef = useRef<AirsliceEngine | null>(null);

  const [gameState, setGameState] = useState<GameState>('MENU');
  const [score, setScore] = useState(0);
  const [bestScore, setBestScore] = useState(0);
  const [fps, setFps] = useState(0);
  const [lives, setLives] = useState(3);
  const [maxLives, setMaxLives] = useState(3);
  const [comboEvent, setComboEvent] = useState<ComboEvent | null>(null);
  const [backdropMode, setBackdropMode] = useState<BackdropMode>('CYBER_GRID');
  const [trailMode, setTrailMode] = useState<TrailMode>('blade');
  const [trackTarget, setTrackTarget] = useState<TrackTarget>('index');
  const [handCountMode, setHandCountMode] = useState<HandCountMode>(1);
  const [hasCalligraphyInk, setHasCalligraphyInk] = useState(false);
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('IDLE');
  const [cameraMessage, setCameraMessage] = useState<string | undefined>();
  const [handsDetected, setHandsDetected] = useState(0);
  const [muted, setMuted] = useState(false);
  const [endStats, setEndStats] = useState<EndStats | null>(null);

  const comboTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;

    const engine = new AirsliceEngine(canvas, video, {
      onScoreChange: (nextScore, nextBest) => {
        setScore(nextScore);
        setBestScore(nextBest);
      },
      onLivesChange: (nextLives, nextMax) => {
        setLives(nextLives);
        setMaxLives(nextMax);
      },
      onStateChange: (nextState, stats) => {
        setGameState(nextState);
        if (stats) setEndStats(stats);
        if (nextState !== 'PLAYING') setComboEvent(null);
      },
      onCombo: (event) => {
        setComboEvent(event);
        if (comboTimeoutRef.current !== null) {
          window.clearTimeout(comboTimeoutRef.current);
        }
        comboTimeoutRef.current = window.setTimeout(() => {
          setComboEvent(null);
        }, 1200);
      },
      onFpsUpdate: (nextFps) => {
        setFps(nextFps);
      },
      onCameraStatusChange: (status, message) => {
        setCameraStatus(status);
        setCameraMessage(message);
      },
      onHandsDetectedChange: (count) => {
        setHandsDetected(count);
      },
      onBackdropChange: (mode) => {
        setBackdropMode(mode);
      },
      onTrailModeChange: (mode) => {
        setTrailMode(mode);
      },
      onTrackTargetChange: (target) => {
        setTrackTarget(target);
      },
      onHandCountModeChange: (count) => {
        setHandCountMode(count);
      },
      onCalligraphyInkChange: (hasInk) => {
        setHasCalligraphyInk(hasInk);
      },
    });

    engineRef.current = engine;

    return () => {
      if (comboTimeoutRef.current !== null) {
        window.clearTimeout(comboTimeoutRef.current);
      }
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  const handlePlayClick = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    if (cameraStatus === 'IDLE' || cameraStatus === 'DENIED' || cameraStatus === 'ERROR') {
      await engine.enableCamera();
    }
    engine.startGame();
  }, [cameraStatus]);

  const handlePlayMouseOnly = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.useMouseOnly();
    engine.startGame();
  }, []);

  const handleSelectBackdrop = useCallback((mode: BackdropMode) => {
    engineRef.current?.setBackdropMode(mode);
  }, []);

  const handleSelectTrailMode = useCallback((mode: TrailMode) => {
    engineRef.current?.setTrailMode(mode);
  }, []);

  const handleSelectTrackTarget = useCallback((target: TrackTarget) => {
    engineRef.current?.setTrackTarget(target);
  }, []);

  const handleClearCalligraphy = useCallback(() => {
    engineRef.current?.clearCalligraphy();
  }, []);

  const handleToggleHandCount = useCallback(() => {
    const next: HandCountMode = handCountMode === 1 ? 2 : 1;
    void engineRef.current?.setHandCountMode(next);
  }, [handCountMode]);

  const handleToggleCamera = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (cameraStatus === 'ACTIVE') {
      engine.useMouseOnly();
    } else {
      void engine.enableCamera();
    }
  }, [cameraStatus]);

  const handleToggleMute = useCallback(() => {
    const nextMuted = engineRef.current?.toggleMute();
    if (typeof nextMuted === 'boolean') {
      setMuted(nextMuted);
    }
  }, []);

  // Keyboard shortcuts (Space/Enter start/restart, M mute, T trail mode, C clear calligraphy)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.key === 'm' || e.key === 'M') {
        handleToggleMute();
        return;
      }
      if (e.key === 't' || e.key === 'T') {
        handleSelectTrailMode(trailMode === 'blade' ? 'calligraphy' : 'blade');
        return;
      }
      if (e.key === 'c' || e.key === 'C') {
        handleClearCalligraphy();
        return;
      }
      if (
        (e.key === ' ' || e.key === 'Enter') &&
        (gameState === 'MENU' || gameState === 'GAME_OVER')
      ) {
        e.preventDefault();
        void handlePlayClick();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    gameState,
    trailMode,
    handleToggleMute,
    handleSelectTrailMode,
    handleClearCalligraphy,
    handlePlayClick,
  ]);

  // GPU-composited <video> backdrop styling (zero ctx.drawImage overhead)
  const videoActive = cameraStatus === 'ACTIVE';
  const videoClasses =
    !videoActive || backdropMode === 'CYBER_GRID'
      ? 'opacity-0'
      : backdropMode === 'GHOST_MIRROR'
        ? 'opacity-30 grayscale-[0.75] contrast-110 brightness-90'
        : 'opacity-95';

  return (
    <main className="relative w-full h-full overflow-hidden bg-[#070B19]">
      {/* Hardware-composited mirrored webcam layer positioned behind transparent canvas */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        aria-hidden="true"
        className={`absolute inset-0 w-full h-full object-cover -scale-x-100 pointer-events-none will-change-transform transition-opacity duration-200 ${videoClasses}`}
      />

      {/* Transparent 60–120 FPS Canvas layered above composited video (custom katana blade cursor!) */}
      <canvas
        ref={canvasRef}
        className={`relative z-[1] block w-full h-full touch-none will-change-transform ${
          trailMode === 'blade' ? 'cursor-none' : 'cursor-crosshair'
        }`}
      />

      {/* Glassmorphic HUD */}
      <HudOverlay
        gameState={gameState}
        score={score}
        bestScore={bestScore}
        fps={fps}
        lives={lives}
        maxLives={maxLives}
        comboEvent={comboEvent}
        backdropMode={backdropMode}
        trailMode={trailMode}
        trackTarget={trackTarget}
        handCountMode={handCountMode}
        hasCalligraphyInk={hasCalligraphyInk}
        cameraStatus={cameraStatus}
        handsDetected={handsDetected}
        muted={muted}
        onSelectBackdrop={handleSelectBackdrop}
        onSelectTrailMode={handleSelectTrailMode}
        onSelectTrackTarget={handleSelectTrackTarget}
        onClearCalligraphy={handleClearCalligraphy}
        onToggleHandCount={handleToggleHandCount}
        onToggleCamera={handleToggleCamera}
        onToggleMute={handleToggleMute}
      />

      {/* Real Arcade Game Title Screen — single PLAY button launches hand tracking + game */}
      {gameState === 'MENU' && (
        <GameHome
          bestScore={bestScore}
          cameraStatus={cameraStatus}
          cameraMessage={cameraMessage}
          handsDetected={handsDetected}
          trackTarget={trackTarget}
          trailMode={trailMode}
          onPlayClick={() => void handlePlayClick()}
          onPlayMouseOnly={handlePlayMouseOnly}
        />
      )}

      {/* GAME_OVER summary with direct Play Again button (and sliceable orb when camera active) */}
      {gameState === 'GAME_OVER' && endStats && (
        <section
          className={`fixed left-0 right-0 z-20 px-6 flex flex-col items-center pointer-events-none ${
            videoActive ? 'top-[13%]' : 'top-1/2 -translate-y-1/2'
          }`}
        >
          <div className="w-full max-w-md rounded-2xl bg-[#0A1024]/84 backdrop-blur-md border border-white/10 p-6 md:p-8 text-center shadow-2xl shadow-black/50 pointer-events-auto">
            <p className="text-xs font-semibold text-rose-300">
              {endStats.reason === 'mine' ? 'BOOM · Storm Mine hit' : 'Out of lives'}
              {endStats.isNewBest ? ' · New best score' : ''}
            </p>

            <h2
              className="mt-2 text-6xl font-extrabold text-white tabular-nums leading-none"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {endStats.score}
            </h2>

            <div className="mt-5 pt-4 border-t border-white/10 grid grid-cols-3 gap-4 text-center">
              <div>
                <div
                  className="text-lg font-bold text-slate-100 tabular-nums"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  {endStats.bestScore}
                </div>
                <div className="text-xs text-slate-400">Best</div>
              </div>
              <div>
                <div
                  className="text-lg font-bold text-slate-100 tabular-nums"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  {endStats.slicedCount}
                </div>
                <div className="text-xs text-slate-400">Sliced</div>
              </div>
              <div>
                <div
                  className="text-lg font-bold text-slate-100 tabular-nums"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  {endStats.bestCombo > 0 ? `${endStats.bestCombo}x` : '—'}
                </div>
                <div className="text-xs text-slate-400">Max Combo</div>
              </div>
            </div>

            {!videoActive && (
              <button
                type="button"
                onClick={handlePlayClick}
                className="mt-6 w-full inline-flex items-center justify-center gap-2 min-h-[50px] px-6 py-3 rounded-xl bg-cyan-400 text-slate-950 text-base font-extrabold hover:bg-cyan-300 active:scale-[0.98] transition-all cursor-pointer shadow-[0_0_28px_rgba(34,211,238,0.34)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white whitespace-nowrap"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                <Play className="w-5 h-5 fill-slate-950 shrink-0" />
                <span>PLAY AGAIN</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => engineRef.current?.returnToMenu()}
            className="mt-3 pointer-events-auto text-xs font-medium text-slate-300 hover:text-white underline underline-offset-4 transition-colors cursor-pointer"
          >
            Back to home
          </button>
        </section>
      )}
    </main>
  );
}
