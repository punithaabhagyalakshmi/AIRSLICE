# AIRSLICE

A high-FPS, zero-lag browser-based computer vision slicing game and mid-air light-writing experience built with React, TypeScript, Vite, Tailwind CSS, HTML5 Canvas, Web Audio API, and `@mediapipe/tasks-vision`.

## Zero-Lag Architecture

- **Hardware-Composited `<video>` Backdrop:** The mirrored webcam sits behind a transparent `<canvas>` via CSS (`object-cover`, `scaleX(-1)`) and switches between `Ghost Mirror`, `Full Cam`, and `Cyber Grid` via CSS opacity—no `ctx.drawImage(video)` overhead inside the render loop.
- **30Hz CV + 60–120Hz Interpolation:** MediaPipe runs on a downscaled `640×360` stream throttled to ~30ms intervals (`~33 FPS`), while the RAF loop interpolates cursor movement smoothly every frame using frame-rate-independent exponential smoothing (`1 - Math.pow(0.001, dt)`).
- **Unbroken Mid-Air Handwriting:** A `120ms` `handLostGraceMs` buffer prevents single missed frames from snapping curves. Trails render with quadratic Bezier midpoint splines (`quadraticCurveTo`) and fast double-pass neon strokes (zero `shadowBlur`).
- **Dual Trail Modes:** Switch live between **Blade Mode** (tapering slash ribbon) and **Air-Write / Calligraphy Mode** (persistent multi-stroke light writing with quick **Clear**).
- **Memory & DPR Caps:** DPR clamped to `1.5`, pre-allocated particle pool capped at `80`, and bounded watercolor juice splatters capped at `15`.
- **1-Hand / 2-Hand Toggle:** Default fast single-hand tracking with live `1H` / `2H` dual-wield switching via `handLandmarker.setOptions`.

## Keyboard Shortcuts

- `Space` / `Enter` — Start or restart from menu / game over
- `T` — Toggle Blade / Air-Write trail mode
- `C` — Clear Air-Write calligraphy strokes
- `M` — Mute / unmute synthesized audio

## Local Development

```bash
npm install
npm run dev
```

## Production Build & GitHub Pages

```bash
npm run build
npm run preview
```

Configured with `base: './'` in `vite.config.ts` and `.github/workflows/deploy.yml` for automatic deployment to GitHub Pages on every push to `main`.
