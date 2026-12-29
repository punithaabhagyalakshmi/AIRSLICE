# 🍉 AIRSLICE

### Slice the virtual world. Write in mid-air. Control everything with your hands.

**AIRSLICE** is a high-performance, browser-based computer vision experience that transforms your webcam into an interactive playground. Using real-time hand tracking, users can slice virtual objects, create glowing light trails, and write in the air — all without touching a keyboard or mouse.

Built with React, TypeScript, MediaPipe and HTML5 Canvas, AIRSLICE combines computer vision, smooth animations, and interactive gameplay into one immersive experience.

---

## ✨ Features

- 🖐️ **Real-Time Hand Tracking** – Track hand movements directly through your webcam using MediaPipe.
- 🍉 **Interactive Blade Mode** – Slice virtual objects using natural hand movements.
- ✍️ **Air-Write Mode** – Draw and create glowing calligraphy trails in mid-air.
- ⚡ **High-FPS Rendering** – Smooth cursor movement with frame-rate-independent interpolation.
- 🎨 **Neon Visual Effects** – Experience glowing trails, particles, and dynamic visual effects.
- 👥 **Single & Dual-Hand Tracking** – Switch between one-hand and two-hand interaction.
- 📷 **Multiple Camera Views** – Choose between Ghost Mirror, Full Cam, and Cyber Grid.
- 🔊 **Synthesized Audio** – Immersive sound effects with mute controls.
- 🧹 **Instant Clear** – Clear your air-writing strokes whenever you want.

---

## 🛠️ Tech Stack

| Technology | Purpose |
|---|---|
| React | UI development |
| TypeScript | Type-safe development |
| Vite | Fast development and build tooling |
| Tailwind CSS | Styling and responsive design |
| MediaPipe Tasks Vision | Real-time hand tracking |
| HTML5 Canvas | Rendering trails and visual effects |
| Web Audio API | Synthesized audio effects |

---

## ⚡ Performance & Architecture

AIRSLICE focuses on maintaining smooth interaction while handling real-time computer vision.

- **Hardware-Composited Video:** Uses a mirrored webcam video backdrop behind a transparent canvas to reduce unnecessary rendering overhead.
- **Optimized Hand Detection:** Processes a downscaled 640 × 360 video stream at approximately 30 FPS.
- **Smooth Interpolation:** Uses requestAnimationFrame and exponential smoothing for responsive cursor movement.
- **Continuous Trail Rendering:** Uses quadratic Bézier curves to create smooth, connected strokes.
- **Memory Optimization:** Uses a capped particle pool and controlled visual effects to manage rendering resources.
- **Efficient Rendering:** Separates computer vision processing from the animation loop.

---

## 🎮 Keyboard Shortcuts

| Key | Action |
|---|---|
| `Space` / `Enter` | Start or restart the game |
| `T` | Toggle Blade / Air-Write mode |
| `C` | Clear Air-Write strokes |
| `M` | Mute / Unmute audio |

---

## 🚀 Getting Started

Follow these steps to run AIRSLICE locally.

### Prerequisites

- Node.js
- npm
- A webcam
- A modern browser with camera access

### 1. Clone the Repository

\`\`\`bash
git clone https://github.com/punithaabhagyalakshmi/AIRSLICE.git
\`\`\`

### 2. Navigate to the Project

\`\`\`bash
cd AIRSLICE
\`\`\`

### 3. Install Dependencies

\`\`\`bash
npm install
\`\`\`

### 4. Start the Development Server

\`\`\`bash
npm run dev
\`\`\`

### 5. Open in Browser

Open the local URL displayed in your terminal.

Allow webcam access when prompted and start interacting!

---

## 📦 Production Build

To generate an optimized production build:

\`\`\`bash
npm run build
\`\`\`

To preview the production build:

\`\`\`bash
npm run preview
\`\`\`

---

## 🌐 Deployment

AIRSLICE is configured for deployment using **GitHub Pages**.

The project includes a GitHub Actions workflow that automatically builds and deploys the application whenever changes are pushed to the `main` branch.

---

## 🎯 Project Highlights

AIRSLICE explores the intersection of:

- Computer Vision
- Human-Computer Interaction (HCI)
- Real-Time Gesture Recognition
- Interactive Web Development
- Performance-Oriented Rendering

The goal is to make digital interaction more natural, intuitive, and engaging through gesture-based experiences.

---

## 🔮 Future Enhancements

- More interactive slicing challenges and game modes.
- Advanced gesture recognition.
- Customizable neon trail effects.
- Score tracking and game statistics.
- More creative air-writing tools.
- Enhanced mobile and device compatibility.

---

## 👩‍💻 Developer

**Punithaa Bhagyalakshmi G**

Computer Science & Engineering | Developer | Tech Enthusiast

🔗 [GitHub Profile](https://github.com/punithaabhagyalakshmi)

---

<p align="center">
  <b>🍉 AIRSLICE — Your Hands. Your Canvas. Your Game.</b>
  <br/>
  Made with ❤️ and a little computer vision magic.
</p>
