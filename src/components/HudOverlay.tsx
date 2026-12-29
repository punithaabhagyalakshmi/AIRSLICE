import {
  Camera,
  CameraOff,
  Eraser,
  Hand,
  Heart,
  PenTool,
  Pointer,
  Slash,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  BackdropMode,
  CameraStatus,
  ComboEvent,
  GameState,
  HandCountMode,
  TrackTarget,
  TrailMode,
} from '../types/game';

interface HudOverlayProps {
  gameState: GameState;
  score: number;
  bestScore: number;
  fps: number;
  lives: number;
  maxLives: number;
  comboEvent: ComboEvent | null;
  backdropMode: BackdropMode;
  trailMode: TrailMode;
  trackTarget: TrackTarget;
  handCountMode: HandCountMode;
  hasCalligraphyInk: boolean;
  cameraStatus: CameraStatus;
  handsDetected: number;
  muted: boolean;
  onSelectBackdrop: (mode: BackdropMode) => void;
  onSelectTrailMode: (mode: TrailMode) => void;
  onSelectTrackTarget: (target: TrackTarget) => void;
  onClearCalligraphy: () => void;
  onToggleHandCount: () => void;
  onToggleCamera: () => void;
  onToggleMute: () => void;
}

const BACKDROP_OPTIONS: { id: BackdropMode; label: string }[] = [
  { id: 'GHOST_MIRROR', label: 'Ghost Mirror' },
  { id: 'FULL_CAM', label: 'Full Cam' },
  { id: 'CYBER_GRID', label: 'Cyber Grid' },
];

export function HudOverlay({
  gameState,
  score,
  bestScore,
  fps,
  lives,
  maxLives,
  comboEvent,
  backdropMode,
  trailMode,
  trackTarget,
  handCountMode,
  hasCalligraphyInk,
  cameraStatus,
  handsDetected,
  muted,
  onSelectBackdrop,
  onSelectTrailMode,
  onSelectTrackTarget,
  onClearCalligraphy,
  onToggleHandCount,
  onToggleCamera,
  onToggleMute,
}: HudOverlayProps) {
  const cameraActive = cameraStatus === 'ACTIVE';

  return (
    <>
      <header className="fixed top-0 left-0 right-0 z-20 px-4 py-3 md:px-6 md:py-4 flex items-start justify-between gap-3 pointer-events-none">
        {/* Left: Brand/Score + Best + FPS Pill */}
        <div className="flex items-center gap-2.5 min-w-0">
          {gameState === 'PLAYING' ? (
            <div className="flex items-baseline gap-3.5 px-4 py-2 rounded-xl bg-[#070B19]/68 backdrop-blur-md border border-white/10">
              <span
                className="text-3xl md:text-4xl font-extrabold leading-none text-white tabular-nums"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {score}
              </span>
              <span className="text-xs font-medium text-slate-300 tabular-nums whitespace-nowrap">
                Best {bestScore}
              </span>
            </div>
          ) : gameState === 'GAME_OVER' ? (
            <div className="px-3.5 py-2 rounded-xl bg-[#070B19]/60 backdrop-blur-md border border-white/10 flex items-baseline gap-3">
              <span
                className="text-base md:text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                AIRSLICE
              </span>
            </div>
          ) : null}

          {/* Requested FPS readout pill */}
          <div
            className={`hidden sm:inline-flex items-center px-2.5 py-1.5 rounded-full bg-[#070B19]/68 backdrop-blur-md border border-white/10 text-[11px] font-semibold tabular-nums whitespace-nowrap ${
              fps === 0
                ? 'text-slate-300'
                : fps >= 55
                  ? 'text-emerald-300'
                  : fps >= 35
                    ? 'text-amber-300'
                    : 'text-rose-300'
            }`}
            style={{ fontFamily: 'var(--font-mono)' }}
            aria-label={`Frames per second: ${fps}`}
          >
            {fps > 0 ? `${fps} FPS` : '-- FPS'}
          </div>

          {cameraActive && (
            <span
              className={`hidden sm:inline text-xs tabular-nums whitespace-nowrap ${
                handsDetected === 0 ? 'text-amber-200/90' : 'text-cyan-200/90'
              }`}
            >
              {handsDetected === 0
                ? 'Show open hand'
                : `${handsDetected}/${handCountMode} locked`}
            </span>
          )}
        </div>

        {/* Center: Transient Gale Combo Pop */}
        {comboEvent && gameState === 'PLAYING' && (
          <div
            key={comboEvent.timestamp}
            aria-live="polite"
            className="fixed top-20 left-1/2 pointer-events-none animate-combo-pop text-center"
          >
            <div
              className="text-2xl md:text-3xl font-extrabold tracking-tight text-cyan-300 drop-shadow-[0_2px_16px_rgba(34,211,238,0.55)] whitespace-nowrap"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {comboEvent.count}x Gale Combo
            </div>
            <div
              className="text-xs font-semibold text-white/90 tabular-nums"
              style={{ fontFamily: 'var(--font-mono)' }}
            >
              +{comboEvent.bonus} bonus points
            </div>
          </div>
        )}

        {/* Right: Lives + Cam Mode + 1H/2H + Camera + Sound */}
        <div className="flex items-center gap-2 shrink-0 pointer-events-auto">
          {gameState === 'PLAYING' && (
            <div
              className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#070B19]/68 backdrop-blur-md border border-white/10"
              aria-label={`${lives} of ${maxLives} lives remaining`}
            >
              <div className="flex items-center gap-1">
                {Array.from({ length: maxLives }, (_, idx) => {
                  const alive = idx < lives;
                  return (
                    <Heart
                      key={idx}
                      className={`w-4 h-4 transition-all duration-200 ${
                        alive
                          ? 'text-rose-400 fill-rose-400 scale-100'
                          : 'text-slate-600 scale-90 opacity-60'
                      }`}
                    />
                  );
                })}
              </div>
              <span
                className="hidden sm:inline text-xs font-semibold text-slate-200 tabular-nums"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                {lives}/{maxLives}
              </span>
            </div>
          )}

          {/* Cam Mode Segmented Control */}
          <div
            role="group"
            aria-label="Cam Mode"
            className="hidden lg:flex items-center gap-0.5 p-1 rounded-xl bg-[#070B19]/68 backdrop-blur-md border border-white/10"
          >
            {BACKDROP_OPTIONS.map((opt) => {
              const active = backdropMode === opt.id;
              const disabled = !cameraActive && opt.id !== 'CYBER_GRID';
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onSelectBackdrop(opt.id)}
                  disabled={disabled}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${
                    active
                      ? 'bg-cyan-400/20 text-cyan-200 border border-cyan-300/30'
                      : 'text-slate-300 border border-transparent hover:text-white hover:bg-white/[0.06]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* 1H / 2H Dual-Wield Toggle */}
          <button
            type="button"
            onClick={onToggleHandCount}
            aria-label={`Switch hand tracking mode (currently ${handCountMode} hand)`}
            title={
              handCountMode === 1
                ? 'Switch to 2-Hand Dual tracking'
                : 'Switch to 1-Hand Fast tracking'
            }
            className={`inline-flex items-center justify-center min-w-[44px] h-10 px-2.5 rounded-xl backdrop-blur-md border text-xs font-semibold tabular-nums transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${
              handCountMode === 2
                ? 'bg-violet-400/20 border-violet-300/35 text-violet-200 hover:bg-violet-400/30'
                : 'bg-[#070B19]/68 border-white/10 text-slate-200 hover:text-white hover:bg-white/[0.08]'
            }`}
            style={{ fontFamily: 'var(--font-mono)' }}
          >
            {handCountMode === 2 ? '2H' : '1H'}
          </button>

          {/* Camera Toggle */}
          <button
            type="button"
            onClick={onToggleCamera}
            aria-label={cameraActive ? 'Disable camera' : 'Enable camera'}
            title={
              cameraActive
                ? 'Switch to mouse/touch mode'
                : 'Enable webcam hand tracking'
            }
            className={`inline-flex items-center justify-center w-10 h-10 rounded-xl backdrop-blur-md border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${
              cameraActive
                ? 'bg-cyan-400/20 border-cyan-300/35 text-cyan-200 hover:bg-cyan-400/30'
                : 'bg-[#070B19]/68 border-white/10 text-slate-300 hover:text-white hover:bg-white/[0.08]'
            }`}
          >
            {cameraActive ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
          </button>

          {/* Mute Toggle */}
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            title={muted ? 'Unmute sound effects (M)' : 'Mute sound effects (M)'}
            className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-[#070B19]/68 backdrop-blur-md border border-white/10 text-slate-300 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Bottom Floating Trail Mode Switcher (Blade / Air-Write) + Clear Ink */}
      <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 pointer-events-auto">
        <div
          role="group"
          aria-label="Trail Mode"
          className="flex items-center gap-1 p-1 rounded-xl bg-[#070B19]/72 backdrop-blur-md border border-white/10"
        >
          <button
            type="button"
            onClick={() => onSelectTrailMode('blade')}
            title="Blade Mode (T)"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${
              trailMode === 'blade'
                ? 'bg-cyan-400/20 text-cyan-200 border border-cyan-300/30'
                : 'text-slate-300 border border-transparent hover:text-white hover:bg-white/[0.06]'
            }`}
          >
            <Slash className="w-3.5 h-3.5 shrink-0" />
            <span>Blade</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectTrailMode('calligraphy')}
            title="Air-Write / Calligraphy Mode (T)"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${
              trailMode === 'calligraphy'
                ? 'bg-cyan-400/20 text-cyan-200 border border-cyan-300/30'
                : 'text-slate-300 border border-transparent hover:text-white hover:bg-white/[0.06]'
            }`}
          >
            <PenTool className="w-3.5 h-3.5 shrink-0" />
            <span>Air-Write</span>
          </button>
        </div>

        {cameraActive && (
          <div
            role="group"
            aria-label="Tracking Anchor"
            className="flex items-center gap-1 p-1 rounded-xl bg-[#070B19]/72 backdrop-blur-md border border-white/10"
          >
            <button
              type="button"
              onClick={() => onSelectTrackTarget('index')}
              title="Auto-locks onto any open finger (thumb, index, middle, ring, or pinky)"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${
                trackTarget === 'index'
                  ? 'bg-cyan-400/20 text-cyan-200 border border-cyan-300/30'
                  : 'text-slate-300 border border-transparent hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              <Pointer className="w-3.5 h-3.5 shrink-0" />
              <span>Finger</span>
            </button>
            <button
              type="button"
              onClick={() => onSelectTrackTarget('palm')}
              title="Track center of palm"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${
                trackTarget === 'palm'
                  ? 'bg-cyan-400/20 text-cyan-200 border border-cyan-300/30'
                  : 'text-slate-300 border border-transparent hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              <Hand className="w-3.5 h-3.5 shrink-0" />
              <span>Palm</span>
            </button>
          </div>
        )}

        {trailMode === 'calligraphy' && hasCalligraphyInk && (
          <button
            type="button"
            onClick={onClearCalligraphy}
            title="Clear light-writing (C)"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#070B19]/78 backdrop-blur-md border border-white/10 text-xs font-medium text-slate-200 hover:text-white hover:bg-white/[0.1] whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
          >
            <Eraser className="w-3.5 h-3.5 shrink-0 text-cyan-300" />
            <span>Clear</span>
          </button>
        )}

        {/* Compact mobile Cam Mode toggle when camera is active */}
        {cameraActive && (
          <div className="flex lg:hidden items-center gap-0.5 p-1 rounded-xl bg-[#070B19]/72 backdrop-blur-md border border-white/10">
            {(
              [
                { id: 'GHOST_MIRROR', label: 'Ghost' },
                { id: 'FULL_CAM', label: 'Cam' },
                { id: 'CYBER_GRID', label: 'Grid' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onSelectBackdrop(opt.id)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                  backdropMode === opt.id
                    ? 'bg-cyan-400/20 text-cyan-200 border border-cyan-300/30'
                    : 'text-slate-300 border border-transparent'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
