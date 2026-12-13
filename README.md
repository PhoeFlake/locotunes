# LocoTunes — 8D Spatial Audio Chrome Extension

LocoTunes is a compact `360×540` Chrome extension that spatializes audio from any browser tab (Spotify Web, YouTube Music, YouTube, SoundCloud, Twitch, Netflix, and more) into **2D / 4D / 8D spherical HRTF spatial audio** — 100% locally in your browser.

## Features

- **Compact Two-Column Hero (`360×540`)**: `130px` audio-reactive sonar alongside active tab status, first-run headphones hint, and a single **Start / Stop** button (with optional **Open in side panel** inside the header `···` menu).
- **Works on Every Audio Tab**: Uses `chrome.tabCapture` + an offscreen Web Audio engine to capture decoded audio from any normal web tab (excluding Chrome system pages like `chrome://`).
- **Background-Persistent Head Tracking + 5-Step Calibration**:
  - Webcam capture and `@vladmandic/face-api` run inside `offscreen.html` (WebGL with automatic CPU fallback) so tracking keeps running after the popup closes.
  - Built-in **5-Step Calibration** (`Center → Left → Right → Up → Down`) auto-detects camera polarity and normalizes your personal head-turn and pitch range.
- **Distinct 2D / 4D / 8D Spatialization**:
  - **2D**: Left and right stereo sweep.
  - **4D**: Horizontal circle with breathing depth (`0.6x`–`1.4x`), front/back low-pass shading (`16 kHz` to `5 kHz`), and distance/rear reverb send.
  - **8D**: Full sphere with independent slower, wider elevation and `7.5 kHz` height peaking EQ.
- **Hold to Compare, Preset Popover & Shortcuts**:
  - Press-and-hold **Hold to compare** for instant loudness-matched A/B comparison plus a clean preset popover (`Studio`, `Concert hall`, `Dreamy`, `Headphone demo`, `Save current`).
  - `Alt+Shift+S` (toggle spatial) and `Alt+Shift+B` (compare bypass), configurable via `··· → Shortcuts`.

## Privacy & Security

All audio processing and webcam tracking run strictly locally inside your browser. Captured audio and webcam frames are never recorded, stored, or uploaded.

## Install (Unpacked Chrome Extension)

1. Open Chrome and navigate to `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `/Users/phoeflake/Documents/locotunes`.
4. Click the **LocoTunes** toolbar icon while on any tab playing music or video.
