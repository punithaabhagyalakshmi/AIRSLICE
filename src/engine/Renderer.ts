import type {
  AmbientParticle,
  BackdropMode,
  BladePoint,
  BladeTrack,
  CalligraphyStroke,
  FloatingText,
  FruitEntity,
  FruitKind,
  JuiceSplatter,
  MenuOrb,
  Particle,
  Ripple,
  SlashLine,
  SlicedHalf,
  TrailMode,
} from '../types/game';
import { FRUIT_PALETTES } from './Physics';

export interface RenderFrameState {
  width: number;
  height: number;
  dpr: number;
  time: number;
  backdropMode: BackdropMode;
  trailMode: TrailMode;
  hasVideoFrame: boolean;
  fruits: FruitEntity[];
  halves: SlicedHalf[];
  particles: Particle[];
  splatters: JuiceSplatter[];
  ripples: Ripple[];
  slashLines: SlashLine[];
  floatingTexts: FloatingText[];
  ambient: AmbientParticle[];
  blades: BladeTrack[];
  calligraphyStrokes: CalligraphyStroke[];
  orbs: MenuOrb[];
  shakeOffset: { x: number; y: number };
  flashAlpha: number;
  flashColor: string;
  comboTint: number;
}

const BLADE_COLORS = {
  0: {
    outer: 'rgba(34, 211, 238, 0.24)',
    mid: 'rgba(56, 189, 248, 0.72)',
    core: '#F8FAFC',
    ring: '#22D3EE',
  },
  1: {
    outer: 'rgba(167, 139, 250, 0.26)',
    mid: 'rgba(192, 132, 252, 0.72)',
    core: '#FAF5FF',
    ring: '#A78BFA',
  },
} as const;

/**
 * High-FPS Canvas 2D renderer.
 * - Never calls `ctx.drawImage(video)` (video is GPU-composited behind this transparent canvas).
 * - Never uses `ctx.shadowBlur` (neon glows use fast double-pass strokes).
 * - Uses quadratic Bezier midpoint curves for smooth calligraphy & blade ribbons.
 */
export class Renderer {
  public render(ctx: CanvasRenderingContext2D, state: RenderFrameState): void {
    const { width, height, dpr, time, shakeOffset } = state;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 1. Transparent scrim / Cyber Grid backdrop (no video drawImage)
    this.drawBackdropOverlay(ctx, state);

    // World shake offset
    ctx.save();
    ctx.translate(shakeOffset.x, shakeOffset.y);

    // 2. Ambient wind particles
    this.drawAmbientWind(ctx, state.ambient);

    // 3. Bounded watercolor juice splatters (max 15)
    this.drawJuiceSplatters(ctx, state.splatters);

    // 4. Cut ripples & shockwaves
    this.drawRipples(ctx, state.ripples);

    // 5. Sliced fruit halves
    for (let i = 0; i < state.halves.length; i++) {
      this.drawSlicedHalf(ctx, state.halves[i]);
    }

    // 6. Active fruits & Storm Mines
    for (let i = 0; i < state.fruits.length; i++) {
      const entity = state.fruits[i];
      if (entity.sliced) continue;
      if (entity.isMine) {
        this.drawStormMine(ctx, entity, time);
      } else {
        this.drawFruit(ctx, entity);
      }
    }

    // 7. Sliceable Menu / Game Over Orbs
    for (let i = 0; i < state.orbs.length; i++) {
      this.drawMenuOrb(ctx, state.orbs[i], time);
    }

    // 8. Pooled particles (max 80)
    this.drawParticles(ctx, state.particles);

    // 9. Crisp impact slash lines
    this.drawSlashLines(ctx, state.slashLines);

    // 10. Persistent calligraphy strokes (Air-Write mode)
    if (state.trailMode === 'calligraphy') {
      for (let i = 0; i < state.calligraphyStrokes.length; i++) {
        this.drawCalligraphyStroke(ctx, state.calligraphyStrokes[i]);
      }
    }

    // 11. Active blade trails & fingertip reticles (drawn at ANY speed for handwriting)
    for (let i = 0; i < state.blades.length; i++) {
      this.drawBladeTrack(ctx, state.blades[i], state.trailMode, time);
    }

    // 12. Floating score & combo text pops
    this.drawFloatingTexts(ctx, state.floatingTexts);

    ctx.restore();

    // 13. Full-frame flash (Gale combo shimmer / mine flash)
    if (state.flashAlpha > 0.005) {
      ctx.save();
      ctx.globalAlpha = state.flashAlpha;
      ctx.fillStyle = state.flashColor;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    ctx.restore();
  }

  private drawBackdropOverlay(
    ctx: CanvasRenderingContext2D,
    state: RenderFrameState
  ): void {
    const { width, height, time, backdropMode, hasVideoFrame, ripples, comboTint } =
      state;

    if (backdropMode === 'CYBER_GRID' || !hasVideoFrame) {
      this.drawCyberGrid(ctx, width, height, time, ripples, comboTint);
      return;
    }

    // Clear canvas to transparent so the CSS GPU-composited <video> shows right through
    ctx.clearRect(0, 0, width, height);

    if (backdropMode === 'GHOST_MIRROR') {
      const tint = ctx.createRadialGradient(
        width * 0.5,
        height * 0.44,
        Math.min(width, height) * 0.08,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.8
      );
      tint.addColorStop(0, 'rgba(11, 18, 42, 0.36)');
      tint.addColorStop(1, 'rgba(7, 11, 25, 0.82)');
      ctx.fillStyle = tint;
      ctx.fillRect(0, 0, width, height);

      // Subtle architectural horizon guideline
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.09)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, height * 0.78);
      ctx.lineTo(width, height * 0.78);
      ctx.stroke();
    } else {
      // FULL_CAM: lightweight edge scrim preserving webcam clarity
      const vig = ctx.createRadialGradient(
        width * 0.5,
        height * 0.5,
        Math.min(width, height) * 0.35,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.78
      );
      vig.addColorStop(0, 'rgba(7, 11, 25, 0.03)');
      vig.addColorStop(1, 'rgba(7, 11, 25, 0.52)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, width, height);
    }

    if (comboTint > 0.01) {
      ctx.save();
      ctx.globalAlpha = comboTint * 0.14;
      ctx.strokeStyle = '#22D3EE';
      ctx.lineWidth = 18;
      ctx.strokeRect(0, 0, width, height);
      ctx.restore();
    }
  }

  private drawCyberGrid(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    time: number,
    ripples: Ripple[],
    comboTint: number
  ): void {
    const sky = ctx.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, '#050814');
    sky.addColorStop(0.62, '#091026');
    sky.addColorStop(1, '#0E1938');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);

    const glow = ctx.createRadialGradient(
      width * 0.5,
      height * 0.74,
      10,
      width * 0.5,
      height * 0.74,
      Math.max(width, height) * 0.52
    );
    glow.addColorStop(0, `rgba(34, 211, 238, ${0.13 + comboTint * 0.09})`);
    glow.addColorStop(0.55, 'rgba(99, 102, 241, 0.05)');
    glow.addColorStop(1, 'rgba(7, 11, 25, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    const gridSpacing = Math.max(58, Math.min(86, width / 17));
    const horizonY = height * 0.72;

    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.055)';
    ctx.lineWidth = 1;

    const cols = Math.ceil(width / gridSpacing) + 1;
    const rows = Math.ceil(horizonY / gridSpacing) + 1;
    ctx.beginPath();
    for (let c = 0; c <= cols; c++) {
      const x = c * gridSpacing;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, horizonY);
    }
    ctx.stroke();

    const driftY = (time * 9) % gridSpacing;
    for (let r = 0; r <= rows; r++) {
      const y = r * gridSpacing - driftY * 0.2;
      if (y < 0 || y > horizonY) continue;
      ctx.beginPath();
      for (let x = 0; x <= width; x += 80) {
        let waveOffset = Math.sin(x * 0.007 + time + r * 0.5) * 1.8;
        if (ripples.length > 0) {
          const rp = ripples[ripples.length - 1];
          const d = Math.hypot(x - rp.x, y - rp.y);
          if (d < 160) {
            waveOffset +=
              Math.sin((d - rp.radius) * 0.09) *
              (1 - d / 160) *
              (rp.life / rp.maxLife) *
              7;
          }
        }
        if (x === 0) ctx.moveTo(x, y + waveOffset);
        else ctx.lineTo(x, y + waveOffset);
      }
      ctx.stroke();
    }

    // Perspective dojo floor
    const floorH = height - horizonY;
    ctx.strokeStyle = `rgba(34, 211, 238, ${0.15 + comboTint * 0.1})`;
    ctx.beginPath();
    ctx.moveTo(0, horizonY);
    ctx.lineTo(width, horizonY);
    ctx.stroke();

    const vanishX = width * 0.5;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.085)';
    ctx.beginPath();
    for (let i = -12; i <= 12; i++) {
      ctx.moveTo(vanishX + i * 24, horizonY);
      ctx.lineTo(vanishX + i * (width / 9.5), height);
    }
    ctx.stroke();

    const scroll = (time * 0.4) % 1;
    for (let i = 0; i < 7; i++) {
      const t = (i + scroll) / 7;
      const py = horizonY + t * t * floorH;
      ctx.globalAlpha = 0.08 + t * 0.22;
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(width, py);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawAmbientWind(
    ctx: CanvasRenderingContext2D,
    ambient: AmbientParticle[]
  ): void {
    ctx.save();
    ctx.lineCap = 'round';
    for (let i = 0; i < ambient.length; i++) {
      const p = ambient[i];
      ctx.strokeStyle = `rgba(186, 230, 253, ${p.alpha})`;
      ctx.lineWidth = p.width;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.length, p.y - p.vy * 0.08);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawJuiceSplatters(
    ctx: CanvasRenderingContext2D,
    splatters: JuiceSplatter[]
  ): void {
    if (splatters.length === 0) return;
    ctx.save();
    for (let i = 0; i < splatters.length; i++) {
      const s = splatters[i];
      const fade = Math.max(0, Math.min(1, s.life / (s.maxLife * 0.35)));
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.cutAngle);
      ctx.fillStyle = s.color;
      for (let j = 0; j < s.lobes.length; j++) {
        const l = s.lobes[j];
        ctx.globalAlpha = l.alpha * fade;
        ctx.beginPath();
        ctx.ellipse(l.x, l.y, l.rx, l.ry, l.rot, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  private drawRipples(ctx: CanvasRenderingContext2D, ripples: Ripple[]): void {
    if (ripples.length === 0) return;
    ctx.save();
    for (let i = 0; i < ripples.length; i++) {
      const r = ripples[i];
      const progress = 1 - r.life / r.maxLife;
      const alpha = Math.max(0, 1 - progress);
      ctx.globalAlpha = alpha * 0.85;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = r.lineWidth * (0.4 + alpha * 0.6);
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawFruit(ctx: CanvasRenderingContext2D, fruit: FruitEntity): void {
    const r = fruit.radius;
    const palette = FRUIT_PALETTES[fruit.kind];

    ctx.save();
    ctx.translate(fruit.x, fruit.y);

    // Fast translucent ring halo instead of expensive shadowBlur or per-frame gradient
    ctx.fillStyle = `${palette.splash}22`;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.24, 0, Math.PI * 2);
    ctx.fill();

    ctx.rotate(fruit.angle);

    switch (fruit.kind) {
      case 'aero-melon': {
        ctx.fillStyle = '#047857';
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.save();
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.clip();
        ctx.strokeStyle = '#34D399';
        ctx.lineWidth = r * 0.14;
        for (let i = -2; i <= 2; i++) {
          ctx.beginPath();
          ctx.ellipse(i * r * 0.32, 0, r * 0.18, r * 1.05, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();

        ctx.strokeStyle = 'rgba(236, 253, 245, 0.35)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.stroke();
        break;
      }

      case 'solar-yuzu': {
        ctx.fillStyle = '#F59E0B';
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#FDE047';
        ctx.beginPath();
        ctx.arc(-r * 0.12, -r * 0.12, r * 0.78, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = 'rgba(180, 83, 9, 0.22)';
        for (let i = 0; i < 8; i++) {
          const a = i * 2.1;
          const d = r * (0.28 + (i % 3) * 0.18);
          ctx.beginPath();
          ctx.arc(Math.cos(a) * d, Math.sin(a) * d, r * 0.05, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = '#10B981';
        ctx.beginPath();
        ctx.ellipse(r * 0.18, -r * 0.94, r * 0.32, r * 0.13, -0.5, 0, Math.PI * 2);
        ctx.fill();
        break;
      }

      case 'crimson-dragonfruit': {
        ctx.fillStyle = '#86EFAC';
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          ctx.save();
          ctx.rotate(a);
          ctx.beginPath();
          ctx.moveTo(r * 0.8, -r * 0.14);
          ctx.lineTo(r * 1.18, 0);
          ctx.lineTo(r * 0.8, r * 0.14);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }

        ctx.fillStyle = '#BE185D';
        ctx.beginPath();
        ctx.ellipse(0, 0, r * 0.92, r * 1.02, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#EC4899';
        ctx.beginPath();
        ctx.ellipse(-r * 0.09, -r * 0.11, r * 0.72, r * 0.8, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(253, 242, 248, 0.32)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, r * 0.15, r * 0.56, Math.PI * 1.1, Math.PI * 1.9);
        ctx.stroke();
        break;
      }

      case 'emerald-kiwi': {
        ctx.fillStyle = '#6B4423';
        ctx.beginPath();
        ctx.ellipse(0, 0, r * 1.04, r * 0.92, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#8C5B32';
        ctx.beginPath();
        ctx.ellipse(-r * 0.1, -r * 0.1, r * 0.82, r * 0.72, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(214, 179, 134, 0.36)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2;
          const ox = Math.cos(a) * r * 1.0;
          const oy = Math.sin(a) * r * 0.89;
          ctx.moveTo(ox, oy);
          ctx.lineTo(ox + Math.cos(a) * r * 0.1, oy + Math.sin(a) * r * 0.09);
        }
        ctx.stroke();
        break;
      }
    }

    // Glossy specular arc
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.44)';
    ctx.lineWidth = Math.max(2, r * 0.09);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.68, Math.PI * 1.14, Math.PI * 1.48);
    ctx.stroke();

    ctx.restore();
  }

  private drawSlicedHalf(ctx: CanvasRenderingContext2D, half: SlicedHalf): void {
    const r = half.radius;
    const alpha = Math.max(0, Math.min(1, half.life / (half.maxLife * 0.35)));
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(half.x, half.y);
    ctx.rotate(half.angle);

    ctx.beginPath();
    if (half.side === -1) {
      ctx.arc(0, 0, r, Math.PI, Math.PI * 2);
    } else {
      ctx.arc(0, 0, r, 0, Math.PI);
    }
    ctx.closePath();
    ctx.save();
    ctx.clip();

    this.drawFruitCrossSection(ctx, half.kind, r);

    ctx.restore();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.52)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-r, 0);
    ctx.lineTo(r, 0);
    ctx.stroke();

    ctx.restore();
  }

  private drawFruitCrossSection(
    ctx: CanvasRenderingContext2D,
    kind: FruitKind,
    r: number
  ): void {
    switch (kind) {
      case 'aero-melon': {
        ctx.fillStyle = '#059669';
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ECFDF5';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.86, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#F43F5E';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.77, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#111827';
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          ctx.beginPath();
          ctx.ellipse(
            Math.cos(a) * r * 0.48,
            Math.sin(a) * r * 0.48,
            r * 0.055,
            r * 0.09,
            a + Math.PI * 0.5,
            0,
            Math.PI * 2
          );
          ctx.fill();
        }
        break;
      }

      case 'solar-yuzu': {
        ctx.fillStyle = '#F59E0B';
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FEFCE8';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.88, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FACC15';
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.arc(0, 0, r * 0.78, a + 0.08, a + (Math.PI * 2) / 8 - 0.08);
          ctx.closePath();
          ctx.fill();
        }
        break;
      }

      case 'crimson-dragonfruit': {
        ctx.fillStyle = '#DB2777';
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FFF1F7';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.84, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#1E1B4B';
        for (let i = 0; i < 14; i++) {
          const a = i * 2.39996;
          const d = Math.sqrt(i / 14) * r * 0.72;
          ctx.beginPath();
          ctx.arc(Math.cos(a) * d, Math.sin(a) * d, r * 0.045, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }

      case 'emerald-kiwi': {
        ctx.fillStyle = '#785233';
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#22C55E';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.87, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#DCFCE7';
        ctx.beginPath();
        ctx.ellipse(0, 0, r * 0.28, r * 0.25, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0F172A';
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2;
          ctx.beginPath();
          ctx.arc(Math.cos(a) * r * 0.44, Math.sin(a) * r * 0.44, r * 0.04, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
    }
  }

  private drawStormMine(
    ctx: CanvasRenderingContext2D,
    mine: FruitEntity,
    time: number
  ): void {
    const r = mine.radius;
    const pulse = 0.5 + 0.5 * Math.sin(time * 9 + mine.id);

    ctx.save();
    ctx.translate(mine.x, mine.y);

    // Fast double-circle warning aura (no shadowBlur)
    ctx.fillStyle = `rgba(239, 68, 68, ${0.14 + pulse * 0.14})`;
    ctx.beginPath();
    ctx.arc(0, 0, r * (1.42 + pulse * 0.18), 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.rotate(-time * 1.5);
    ctx.strokeStyle = `rgba(251, 113, 133, ${0.42 + pulse * 0.42})`;
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 7]);
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.38, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    ctx.rotate(mine.angle);

    ctx.fillStyle = '#334155';
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      ctx.save();
      ctx.rotate(a);
      ctx.beginPath();
      ctx.moveTo(r * 0.72, -r * 0.16);
      ctx.lineTo(r * 1.18, 0);
      ctx.lineTo(r * 0.72, r * 0.16);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    ctx.fillStyle = '#0F172A';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.9, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#1E293B';
    ctx.beginPath();
    ctx.arc(-r * 0.16, -r * 0.16, r * 0.56, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.9, 0, Math.PI * 2);
    ctx.stroke();

    // Non-hue-only hazard X emblem
    ctx.strokeStyle = pulse > 0.5 ? '#FCA5A5' : '#EF4444';
    ctx.lineWidth = Math.max(2.5, r * 0.1);
    ctx.lineCap = 'round';
    const xSize = r * 0.28;
    ctx.beginPath();
    ctx.moveTo(-xSize, -xSize);
    ctx.lineTo(xSize, xSize);
    ctx.moveTo(xSize, -xSize);
    ctx.lineTo(-xSize, xSize);
    ctx.stroke();

    ctx.fillStyle = pulse > 0.45 ? '#FDE047' : '#FB923C';
    ctx.beginPath();
    ctx.arc(0, -r * 1.24, r * (0.1 + pulse * 0.08), 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  private drawMenuOrb(
    ctx: CanvasRenderingContext2D,
    orb: MenuOrb,
    time: number
  ): void {
    const pulse = 0.5 + 0.5 * Math.sin(time * 3.2 + orb.phase);
    const r = orb.radius;

    ctx.save();
    ctx.translate(orb.x, orb.y);

    // Fast outer wind aura (no shadowBlur)
    ctx.fillStyle = `rgba(34, 211, 238, ${0.09 + pulse * 0.07})`;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.56, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.rotate(time * 0.85);
    ctx.strokeStyle = `${orb.accentColor}AA`;
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.22, 0.2, Math.PI * 0.78);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.22, Math.PI + 0.2, Math.PI * 1.78);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.rotate(-time * 0.6);
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.32)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.36, 0.9, 2.2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.36, Math.PI + 0.9, Math.PI + 2.2);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = 'rgba(11, 19, 43, 0.82)';
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(34, 211, 238, 0.14)';
    ctx.beginPath();
    ctx.arc(-r * 0.18, -r * 0.2, r * 0.68, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = orb.accentColor;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#F8FAFC';
    ctx.strokeStyle = '#F8FAFC';
    if (orb.id === 'start') {
      const s = r * 0.35;
      ctx.beginPath();
      ctx.moveTo(-s * 0.55, -s * 0.85);
      ctx.lineTo(s * 0.95, 0);
      ctx.lineTo(-s * 0.55, s * 0.85);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.lineWidth = 3.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.32, -Math.PI * 0.25, Math.PI * 1.25);
      ctx.stroke();
      const ax = Math.cos(-Math.PI * 0.25) * r * 0.32;
      const ay = Math.sin(-Math.PI * 0.25) * r * 0.32;
      ctx.beginPath();
      ctx.moveTo(ax - 7, ay - 2);
      ctx.lineTo(ax + 1, ay + 2);
      ctx.lineTo(ax - 1, ay - 9);
      ctx.closePath();
      ctx.fill();
    }

    ctx.font = '700 15px "Outfit", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#F8FAFC';
    ctx.fillText(orb.label, 0, r * 1.62);

    ctx.font = '500 12px "DM Sans", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(203, 213, 225, 0.82)';
    ctx.fillText(orb.sublabel, 0, r * 1.88);

    ctx.restore();
  }

  private drawParticles(ctx: CanvasRenderingContext2D, particles: Particle[]): void {
    ctx.save();
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      if (!p.active) continue;
      const lifeRatio = Math.max(0, p.life / p.maxLife);
      ctx.globalAlpha = p.alpha * lifeRatio;
      ctx.fillStyle = p.color;

      if (p.kind === 'seed') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(Math.atan2(p.vy, p.vx));
        ctx.beginPath();
        ctx.ellipse(0, 0, p.size * 1.45, p.size * 0.7, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (0.45 + lifeRatio * 0.55), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawSlashLines(ctx: CanvasRenderingContext2D, lines: SlashLine[]): void {
    if (lines.length === 0) return;
    ctx.save();
    ctx.lineCap = 'round';
    for (let i = 0; i < lines.length; i++) {
      const s = lines[i];
      const ratio = Math.max(0, s.life / s.maxLife);
      const halfLen = s.length * 0.5 * (0.7 + (1 - ratio) * 0.45);
      const dx = Math.cos(s.angle) * halfLen;
      const dy = Math.sin(s.angle) * halfLen;

      ctx.globalAlpha = ratio * 0.85;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 10 * ratio;
      ctx.beginPath();
      ctx.moveTo(s.x - dx, s.y - dy);
      ctx.lineTo(s.x + dx, s.y + dy);
      ctx.stroke();

      ctx.globalAlpha = ratio;
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 3.2 * ratio;
      ctx.beginPath();
      ctx.moveTo(s.x - dx * 0.85, s.y - dy * 0.85);
      ctx.lineTo(s.x + dx * 0.85, s.y + dy * 0.85);
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Builds a smooth quadratic Bezier midpoint spline path (organic curves, zero stair-stepping).
   */
  private traceQuadraticSpline(ctx: CanvasRenderingContext2D, points: BladePoint[]): void {
    const n = points.length;
    if (n < 2) return;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    if (n === 2) {
      ctx.lineTo(points[1].x, points[1].y);
      return;
    }
    for (let i = 1; i < n - 1; i++) {
      const midX = (points[i].x + points[i + 1].x) * 0.5;
      const midY = (points[i].y + points[i + 1].y) * 0.5;
      ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
    }
    const last = points[n - 1];
    ctx.lineTo(last.x, last.y);
  }

  /**
   * Renders persistent Air-Write calligraphy strokes with fast double-pass neon glow.
   */
  private drawCalligraphyStroke(
    ctx: CanvasRenderingContext2D,
    stroke: CalligraphyStroke
  ): void {
    const pts = stroke.points;
    if (pts.length < 2) return;
    const palette = BLADE_COLORS[stroke.slot];

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Pass 1: Wide low-opacity outer aura (replaces shadowBlur)
    this.traceQuadraticSpline(ctx, pts);
    ctx.strokeStyle = palette.outer;
    ctx.lineWidth = 18;
    ctx.stroke();

    // Pass 2: Crisp colored mid glow
    this.traceQuadraticSpline(ctx, pts);
    ctx.strokeStyle = palette.mid;
    ctx.lineWidth = 7.5;
    ctx.stroke();

    // Pass 3: Razor-bright white filament core
    this.traceQuadraticSpline(ctx, pts);
    ctx.strokeStyle = palette.core;
    ctx.lineWidth = 2.8;
    ctx.stroke();

    ctx.restore();
  }

  private drawBladeTrack(
    ctx: CanvasRenderingContext2D,
    track: BladeTrack,
    trailMode: TrailMode,
    time: number
  ): void {
    const palette = BLADE_COLORS[track.slot];
    const pts = track.points;

    // In blade mode, always draw smooth quadratic Bezier neon ribbon even at slow speed!
    if (trailMode === 'blade' && pts.length >= 2) {
      const n = pts.length;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Fast double-pass tapered curve glow (zero shadowBlur)
      for (let i = 1; i < n; i++) {
        const p0 = pts[i - 1];
        const p1 = pts[i];
        const p2 = pts[Math.min(n - 1, i + 1)];
        const startX = i === 1 ? p0.x : (p0.x + p1.x) * 0.5;
        const startY = i === 1 ? p0.y : (p0.y + p1.y) * 0.5;
        const endX = i === n - 1 ? p1.x : (p1.x + p2.x) * 0.5;
        const endY = i === n - 1 ? p1.y : (p1.y + p2.y) * 0.5;

        const freshness = Math.max(0, 1 - (time - p1.t) / 0.28);
        const taper = i / (n - 1);
        const speedBoost = track.isSlicing
          ? Math.min(1.25, 0.85 + p1.speed / 1800)
          : 0.72;
        const factor = taper * freshness * speedBoost;
        if (factor < 0.04) continue;

        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.quadraticCurveTo(p1.x, p1.y, endX, endY);
        ctx.strokeStyle = palette.outer;
        ctx.lineWidth = 22 * factor;
        ctx.stroke();

        ctx.strokeStyle = palette.mid;
        ctx.lineWidth = 9.5 * factor;
        ctx.stroke();

        ctx.strokeStyle = palette.core;
        ctx.lineWidth = 3.6 * factor;
        ctx.stroke();
      }
      ctx.restore();
    }

    // Full-hand Dojo wireframe + soft palm energy field (single batched path for max FPS)
    if (track.handSkeleton && track.handSkeleton.landmarks.length >= 21) {
      const lm = track.handSkeleton.landmarks;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Subtle glowing palm fill (wrist + 4 rigid knuckles)
      ctx.globalAlpha = track.inGrace ? 0.06 : 0.14;
      ctx.fillStyle = palette.ring;
      ctx.beginPath();
      ctx.moveTo(lm[0].x, lm[0].y);
      ctx.lineTo(lm[5].x, lm[5].y);
      ctx.lineTo(lm[9].x, lm[9].y);
      ctx.lineTo(lm[13].x, lm[13].y);
      ctx.lineTo(lm[17].x, lm[17].y);
      ctx.closePath();
      ctx.fill();

      // Batched 21-landmark skeleton connections
      const bones: readonly [number, number][] = [
        [0, 1], [1, 2], [2, 3], [3, 4],
        [0, 5], [5, 6], [6, 7], [7, 8],
        [5, 9], [9, 10], [10, 11], [11, 12],
        [9, 13], [13, 14], [14, 15], [15, 16],
        [13, 17], [17, 18], [18, 19], [19, 20],
        [0, 17],
      ];
      ctx.globalAlpha = track.inGrace ? 0.16 : 0.38;
      ctx.strokeStyle = palette.ring;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let i = 0; i < bones.length; i++) {
        const [a, b] = bones[i];
        ctx.moveTo(lm[a].x, lm[a].y);
        ctx.lineTo(lm[b].x, lm[b].y);
      }
      ctx.stroke();

      // Highlight the currently active extended finger bone chain for crystal-clear feedback
      const activeTip = track.handSkeleton.activeFingerIndex;
      if (activeTip !== null) {
        const chain: Record<number, number[]> = {
          4: [1, 2, 3, 4],
          8: [5, 6, 7, 8],
          12: [9, 10, 11, 12],
          16: [13, 14, 15, 16],
          20: [17, 18, 19, 20],
        };
        const seg = chain[activeTip];
        if (seg) {
          ctx.globalAlpha = track.inGrace ? 0.35 : 0.85;
          ctx.strokeStyle = palette.core;
          ctx.lineWidth = 2.8;
          ctx.beginPath();
          ctx.moveTo(lm[seg[0]].x, lm[seg[0]].y);
          for (let i = 1; i < seg.length; i++) {
            ctx.lineTo(lm[seg[i]].x, lm[seg[i]].y);
          }
          ctx.stroke();
        }
      }

      // Subtle fingertip + knuckle dots in one batched path
      ctx.fillStyle = palette.core;
      ctx.globalAlpha = track.inGrace ? 0.2 : 0.55;
      const dots = [0, 4, 5, 8, 9, 12, 13, 16, 17, 20];
      ctx.beginPath();
      for (let i = 0; i < dots.length; i++) {
        const p = lm[dots[i]];
        ctx.moveTo(p.x + 2.4, p.y);
        ctx.arc(p.x, p.y, 2.4, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.restore();
    }

    // Real-game directional blade cursor (rotates along movement, gleams white when slicing)
    const tip = track.currentPos;
    if (tip) {
      let heading = -Math.PI * 0.25;
      if (pts.length >= 2) {
        const prev = pts[pts.length - 2];
        const dx = tip.x - prev.x;
        const dy = tip.y - prev.y;
        if (dx * dx + dy * dy > 4) {
          heading = Math.atan2(dy, dx);
        }
      }

      ctx.save();
      ctx.translate(tip.x, tip.y);
      ctx.rotate(heading);

      const slicing = track.isSlicing;
      const scale = slicing ? 1.18 : 1;
      ctx.scale(scale, scale);

      if (trailMode === 'calligraphy') {
        // Fine glowing stylus nib for Air-Write mode
        ctx.strokeStyle = palette.ring;
        ctx.globalAlpha = track.inGrace ? 0.45 : 0.85;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = palette.core;
        ctx.beginPath();
        ctx.arc(0, 0, 3.6, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Outer glow halo (fast translucent fill, zero shadowBlur)
        ctx.fillStyle = palette.outer;
        ctx.globalAlpha = slicing ? 0.72 : 0.4;
        ctx.beginPath();
        ctx.arc(0, 0, slicing ? 18 : 14, 0, Math.PI * 2);
        ctx.fill();

        // Sleek directional katana diamond blade tip
        ctx.globalAlpha = slicing ? 0.98 : track.inGrace ? 0.45 : 0.9;
        ctx.fillStyle = palette.core;
        ctx.beginPath();
        ctx.moveTo(16, 0);
        ctx.lineTo(-2, -5.2);
        ctx.lineTo(-9, 0);
        ctx.lineTo(-2, 5.2);
        ctx.closePath();
        ctx.fill();

        // Colored energy edge trim
        ctx.strokeStyle = palette.ring;
        ctx.lineWidth = slicing ? 2 : 1.5;
        ctx.stroke();

        // Crisp spark glint across the blade guard when slicing fast
        if (slicing) {
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(0, -13);
          ctx.lineTo(0, 13);
          ctx.stroke();
        }
      }

      ctx.restore();
    }
  }

  private drawFloatingTexts(
    ctx: CanvasRenderingContext2D,
    texts: FloatingText[]
  ): void {
    if (texts.length === 0) return;
    ctx.save();
    ctx.textAlign = 'center';
    for (let i = 0; i < texts.length; i++) {
      const f = texts[i];
      const ratio = Math.max(0, f.life / f.maxLife);
      ctx.globalAlpha = Math.min(1, ratio * 1.45);
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.scale(f.scale, f.scale);

      ctx.font = '800 26px "Outfit", system-ui, sans-serif';
      ctx.strokeStyle = 'rgba(7, 11, 25, 0.85)';
      ctx.lineWidth = 5;
      ctx.lineJoin = 'round';
      ctx.strokeText(f.text, 0, 0);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, 0, 0);

      if (f.subtext) {
        ctx.font = '700 13px "JetBrains Mono", monospace';
        ctx.strokeText(f.subtext, 0, 20);
        ctx.fillStyle = '#F8FAFC';
        ctx.fillText(f.subtext, 0, 20);
      }

      ctx.restore();
    }
    ctx.restore();
  }
}
