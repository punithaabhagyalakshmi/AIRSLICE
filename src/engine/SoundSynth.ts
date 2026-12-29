/**
 * Zero-asset Web Audio API procedural sound synthesizer for AIRSLICE.
 */
export class SoundSynth {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;

  // D minor / airy pentatonic intervals (Hz)
  private readonly pentatonic = [
    587.33, // D5
    659.25, // E5
    783.99, // G5
    880.0,  // A5
    1046.5, // C6
    1174.66 // D6
  ];

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    return this.muted;
  }

  public unlock(): void {
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (typeof window === 'undefined') return null;

    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtor) return null;
      this.ctx = new AudioCtor();
      this.noiseBuffer = this.buildNoiseBuffer(this.ctx, 1.2);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private buildNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const sampleCount = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  public playWhoosh(intensity = 0.6): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;

    const now = ctx.currentTime;
    const clamped = Math.max(0.28, Math.min(1, intensity));
    const duration = 0.14 + (1 - clamped) * 0.05;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(1.8, now);
    filter.frequency.setValueAtTime(420 + clamped * 500, now);
    filter.frequency.exponentialRampToValueAtTime(1800 + clamped * 1100, now + duration * 0.42);
    filter.frequency.exponentialRampToValueAtTime(260, now + duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.085 * clamped, now + duration * 0.24);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    src.start(now, Math.random() * 0.3, duration + 0.02);
  }

  public playSlice(streakIndex = 0): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;

    const now = ctx.currentTime;
    const pitchBoost = Math.min(streakIndex, 8) * 38;

    // 1. Juicy wet pulp burst
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.setValueAtTime(1.25, now);
    bp.frequency.setValueAtTime(2200 + pitchBoost, now);
    bp.frequency.exponentialRampToValueAtTime(480, now + 0.12);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.0001, now);
    noiseGain.gain.linearRampToValueAtTime(0.22, now + 0.007);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);

    noise.connect(bp);
    bp.connect(noiseGain);
    noiseGain.connect(ctx.destination);
    noise.start(now, Math.random() * 0.4, 0.15);

    // 2. Crisp steel blade "shing" snip
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(760 + pitchBoost * 1.5, now);
    osc.frequency.exponentialRampToValueAtTime(190, now + 0.095);

    const oscGain = ctx.createGain();
    oscGain.gain.setValueAtTime(0.0001, now);
    oscGain.gain.linearRampToValueAtTime(0.16, now + 0.006);
    oscGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);

    osc.connect(oscGain);
    oscGain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.12);

    // 3. Subtle high metallic slice zing
    const zing = ctx.createOscillator();
    zing.type = 'sine';
    zing.frequency.setValueAtTime(2100 + pitchBoost * 2.5, now);
    zing.frequency.exponentialRampToValueAtTime(1100, now + 0.065);

    const zingGain = ctx.createGain();
    zingGain.gain.setValueAtTime(0.0001, now);
    zingGain.gain.linearRampToValueAtTime(0.055, now + 0.005);
    zingGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);

    zing.connect(zingGain);
    zingGain.connect(ctx.destination);
    zing.start(now);
    zing.stop(now + 0.08);
  }

  public playComboChime(comboCount: number): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notesToPlay = Math.min(3, Math.max(2, comboCount - 1));
    const baseIdx = Math.min(this.pentatonic.length - 1, Math.max(0, comboCount - 3));

    for (let i = 0; i < notesToPlay; i++) {
      const freq = this.pentatonic[Math.min(this.pentatonic.length - 1, baseIdx + i)];
      const t = now + i * 0.055;

      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);

      const overtone = ctx.createOscillator();
      overtone.type = 'triangle';
      overtone.frequency.setValueAtTime(freq * 2, t);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.13, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.44);

      const overGain = ctx.createGain();
      overGain.gain.setValueAtTime(0.0001, t);
      overGain.gain.linearRampToValueAtTime(0.04, t + 0.01);
      overGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);

      osc.connect(gain);
      overtone.connect(overGain);
      overGain.connect(gain);
      gain.connect(ctx.destination);

      osc.start(t);
      overtone.start(t);
      osc.stop(t + 0.46);
      overtone.stop(t + 0.24);
    }
  }

  public playOrbSlice(): void {
    this.playGameStart();
  }

  /** Rising katana-draw + arcade chord when pressing Play or slicing the Start orb. */
  public playGameStart(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;

    const now = ctx.currentTime;

    // Quick blade unsheathe shimmer
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.Q.setValueAtTime(3.0, now);
    hp.frequency.setValueAtTime(1200, now);
    hp.frequency.exponentialRampToValueAtTime(4200, now + 0.14);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, now);
    nGain.gain.linearRampToValueAtTime(0.075, now + 0.025);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    noise.connect(hp);
    hp.connect(nGain);
    nGain.connect(ctx.destination);
    noise.start(now, 0.1, 0.18);

    // Bright rising power chord
    const freqs = [392.0, 587.33, 880.0];
    freqs.forEach((f, idx) => {
      const t = now + idx * 0.035;
      const osc = ctx.createOscillator();
      osc.type = idx === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f, t);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(idx === 0 ? 0.16 : 0.095, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.52);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.55);
    });
  }

  /** Distinct single-fruit "MISS" sound (hollow descending two-tone droop). */
  public playMiss(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;

    // Sharp downward "bwomp" drop
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(98, now + 0.24);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.28);

    // Quick warning blip accent
    const blip = ctx.createOscillator();
    blip.type = 'sine';
    blip.frequency.setValueAtTime(210, now + 0.06);
    blip.frequency.exponentialRampToValueAtTime(78, now + 0.24);

    const bGain = ctx.createGain();
    bGain.gain.setValueAtTime(0.0001, now + 0.06);
    bGain.gain.linearRampToValueAtTime(0.11, now + 0.075);
    bGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);

    blip.connect(bGain);
    bGain.connect(ctx.destination);
    blip.start(now + 0.06);
    blip.stop(now + 0.27);
  }

  /** Massive Storm Mine "BOOM" detonation sound. */
  public playMineExplosion(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;

    const now = ctx.currentTime;

    // 1. Heavy sub-bass chest thump
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(155, now);
    sub.frequency.exponentialRampToValueAtTime(24, now + 0.85);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(0.48, now + 0.01);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.9);

    sub.connect(subGain);
    subGain.connect(ctx.destination);
    sub.start(now);
    sub.stop(now + 0.95);

    // 2. Broadband blast shockwave & crackling debris rumble
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(4200, now);
    lp.frequency.exponentialRampToValueAtTime(110, now + 0.82);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.0001, now);
    noiseGain.gain.linearRampToValueAtTime(0.38, now + 0.008);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.86);

    noise.connect(lp);
    lp.connect(noiseGain);
    noiseGain.connect(ctx.destination);
    noise.start(now, 0, 0.92);

    // 3. Crunch / metallic shrapnel punch
    const ring = ctx.createOscillator();
    ring.type = 'sawtooth';
    ring.frequency.setValueAtTime(280, now);
    ring.frequency.exponentialRampToValueAtTime(44, now + 0.38);

    const ringFilter = ctx.createBiquadFilter();
    ringFilter.type = 'lowpass';
    ringFilter.frequency.setValueAtTime(950, now);
    ringFilter.frequency.exponentialRampToValueAtTime(180, now + 0.36);

    const ringGain = ctx.createGain();
    ringGain.gain.setValueAtTime(0.0001, now);
    ringGain.gain.linearRampToValueAtTime(0.14, now + 0.006);
    ringGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);

    ring.connect(ringFilter);
    ringFilter.connect(ringGain);
    ringGain.connect(ctx.destination);
    ring.start(now);
    ring.stop(now + 0.42);
  }

  /** Distinct dramatic "YOU LOST / GAME OVER" falling minor defeat fanfare. */
  public playGameOver(afterMine = false): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime + (afterMine ? 0.34 : 0.16);
    // D4 -> C4 -> A3 -> D3 classic arcade lose progression
    const notes = [
      { f: 293.66, d: 0.19, t: 0.0, g: 0.15 },
      { f: 261.63, d: 0.19, t: 0.18, g: 0.15 },
      { f: 220.0, d: 0.24, t: 0.36, g: 0.16 },
      { f: 146.83, d: 0.62, t: 0.56, g: 0.2 },
    ];

    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      const start = now + n.t;

      const osc = ctx.createOscillator();
      osc.type = i === notes.length - 1 ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(n.f, start);
      if (i === notes.length - 1) {
        osc.frequency.exponentialRampToValueAtTime(n.f * 0.9, start + n.d);
      }

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(980, start);
      lp.frequency.exponentialRampToValueAtTime(320, start + n.d);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(n.g, start + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + n.d);

      osc.connect(lp);
      lp.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + n.d + 0.04);
    }
  }
}
