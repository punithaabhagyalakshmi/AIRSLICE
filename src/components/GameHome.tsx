import { AlertCircle, Loader2, Play } from 'lucide-react';
import type { CameraStatus, TrackTarget, TrailMode } from '../types/game';

interface GameHomeProps {
  bestScore: number;
  cameraStatus: CameraStatus;
  cameraMessage?: string;
  handsDetected: number;
  trackTarget: TrackTarget;
  trailMode: TrailMode;
  onPlayClick: () => void;
  onPlayMouseOnly: () => void;
}

export function GameHome({
  bestScore,
  cameraStatus,
  cameraMessage,
  handsDetected,
  trackTarget,
  trailMode,
  onPlayClick,
  onPlayMouseOnly,
}: GameHomeProps) {
  const isLoading = cameraStatus === 'LOADING';
  const isActive = cameraStatus === 'ACTIVE';
  const isError = cameraStatus === 'DENIED' || cameraStatus === 'ERROR';

  return (
    <section
      className={`fixed left-0 right-0 z-20 px-6 flex flex-col items-center text-center pointer-events-none ${
        isActive ? 'top-[13%]' : 'top-1/2 -translate-y-1/2'
      }`}
    >
      {/* Hero Wordmark with crisp diagonal blade-cut accent */}
      <div className="relative inline-block select-none">
        <h1
          className="text-6xl sm:text-7xl md:text-8xl font-extrabold tracking-tight text-white drop-shadow-[0_10px_38px_rgba(34,211,238,0.32)] leading-none"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          AIRSLICE
        </h1>
        <svg
          aria-hidden="true"
          viewBox="0 0 420 26"
          className="absolute -left-5 -right-5 top-[51%] -translate-y-1/2 w-[calc(100%+2.5rem)] h-6 pointer-events-none opacity-90"
        >
          <path
            d="M 4 21 Q 210 10 416 5"
            fill="none"
            stroke="#22D3EE"
            strokeWidth="4.5"
            strokeLinecap="round"
            opacity="0.45"
          />
          <path
            d="M 10 20 Q 210 10 410 6"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      </div>

      {/* Concise unboxed game legend */}
      <p className="mt-4 text-sm md:text-base text-slate-200/90 max-w-md text-balance">
        {isActive
          ? handsDetected === 0
            ? 'Raise any finger in front of the camera to lock on'
            : trailMode === 'calligraphy'
              ? 'Locked on — move your raised finger to write glowing light trails'
              : 'Locked on — swipe through the glowing orb below to start'
          : 'Slice fruit for combos · Avoid Storm Mines · 3 lives'}
      </p>

      {isActive && handsDetected > 0 && (
        <p className="mt-1.5 text-xs font-medium text-cyan-300 tabular-nums">
          {handsDetected === 1 ? '1 hand locked' : '2 hands locked'} ·{' '}
          {trackTarget === 'index' ? 'Any raised finger' : 'Palm center'}
        </p>
      )}

      {!isActive && bestScore > 0 && (
        <p
          className="mt-2 text-xs font-semibold text-cyan-300/95 tabular-nums"
          style={{ fontFamily: 'var(--font-mono)' }}
        >
          Best score · {bestScore}
        </p>
      )}

      {isError && cameraMessage && (
        <div className="mt-4 pointer-events-auto max-w-sm flex items-start gap-2 rounded-xl bg-rose-500/15 backdrop-blur-md border border-rose-400/25 px-4 py-2.5 text-left text-xs leading-relaxed text-rose-100">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" />
          <span>{cameraMessage}</span>
        </div>
      )}

      {/* Single unified PLAY button — automatically launches hand tracking & game */}
      <div className="mt-7 pointer-events-auto flex flex-col items-center gap-3">
        <button
          type="button"
          onClick={onPlayClick}
          disabled={isLoading}
          className={`inline-flex items-center justify-center gap-2.5 font-extrabold tracking-wide transition-all cursor-pointer disabled:opacity-80 disabled:cursor-wait focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white whitespace-nowrap ${
            isActive
              ? 'px-6 py-2.5 rounded-xl bg-white/12 hover:bg-white/20 backdrop-blur-md border border-white/15 text-sm font-semibold text-white'
              : 'min-w-[230px] min-h-[58px] px-10 py-4 rounded-2xl bg-cyan-400 text-slate-950 text-lg shadow-[0_0_40px_rgba(34,211,238,0.45)] hover:bg-cyan-300 hover:scale-[1.03] active:scale-[0.98]'
          }`}
          style={{ fontFamily: 'var(--font-display)' }}
        >
          {isLoading ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin shrink-0" />
              <span className="text-sm font-bold">
                {cameraMessage || 'Starting hand tracking...'}
              </span>
            </>
          ) : (
            <>
              <Play
                className={`w-5 h-5 shrink-0 ${
                  isActive ? 'fill-white' : 'fill-slate-950'
                }`}
              />
              <span>{isActive ? 'PLAY NOW' : 'PLAY'}</span>
            </>
          )}
        </button>

        {!isActive && !isLoading && (
          <button
            type="button"
            onClick={onPlayMouseOnly}
            className="text-xs font-medium text-slate-400 hover:text-slate-200 underline underline-offset-4 transition-colors cursor-pointer whitespace-nowrap"
          >
            Play with mouse only
          </button>
        )}
      </div>
    </section>
  );
}
