# LocoTunes — 8D Spatial Audio Chrome Extension

LocoTunes spatializes audio from any browser tab into **2D / 4D / 8D spherical HRTF spatial audio** using `chrome.tabCapture` and an offscreen Web Audio processor — 100% local in your browser.

## Features

- **Any-Tab Spatial Audio**: Click **Spatialize this tab** to capture and spatialize audio from YouTube, Spotify Web, SoundCloud, Twitch, or any playing tab.
- **Distinct 2D / 4D / 8D Spatialization**:
  - **2D**: Left/right stereo sweep.
  - **4D**: Full horizontal circle with depth breathing (`0.6x`–`1.4x`), front/back low-pass shading (`16 kHz` to `5 kHz`), and distance/rear reverb send.
  - **8D**: 4D plus independent slower, wider elevation with `7.5 kHz` height peaking EQ.
- **4 Focused Tabs (`Orbit`, `Head`, `Drag`, `Sound`)**:
  - **Orbit**: 2D/4D/8D dimensions, speed, width (volume-invariant), and direction.
  - **Head**: Local `@vladmandic/face-api` webcam head tracking with Recenter, sensitivity, smoothing, dead zone, and axis inversion (camera stops automatically when leaving Head mode).
  - **Drag**: Drag the sonar dot and adjust height.
  - **Sound**: Space (reverb), Depth, Brightness, Output volume, and a Pink Noise **Test sound** loop.
- **Hold to Compare & Presets**: Press-and-hold A/B bypass comparison plus built-in (`Studio`, `Concert hall`, `Dreamy`, `Headphone demo`) and custom saved presets.
- **Keyboard Shortcuts**:
  - `Alt+Shift+S`: Toggle spatial audio on/off
  - `Alt+Shift+B`: Toggle compare bypass

## Privacy & Security

All audio processing and webcam tracking run strictly locally inside your browser. Captured audio is never recorded, stored, or uploaded.

## Install (Unpacked Chrome Extension)

1. Open Chrome and navigate to `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `/Users/phoeflake/Documents/locotunes`.
4. Click the **LocoTunes** toolbar icon while on a tab playing audio, then click **Spatialize this tab**.
