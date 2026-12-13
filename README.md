# LocoTunes — 8D Spatial Audio Chrome Extension

LocoTunes is a compact toolbar popup extension that spatializes audio from any browser tab (Spotify Web, YouTube Music, YouTube, SoundCloud, Twitch, Netflix, and more) into **2D / 4D / 8D spherical HRTF spatial audio** — 100% locally in your browser.

## Features

- **Toolbar Popup UX (`372px` compact popover)**: Click the LocoTunes toolbar icon on any audio-playing tab and click **Spatialize this tab**.
- **Works on Every Audio Tab**: Uses `chrome.tabCapture` + an offscreen Web Audio engine to capture decoded audio from any normal web tab (excluding Chrome system pages like `chrome://`).
- **Background-Persistent Head Tracking + 5-Step Calibration**:
  - Webcam head tracking runs in `offscreen.html` so it continues working even after the popup closes.
  - Built-in **5-Step Calibration** (`Center → Left → Right → Up → Down`) auto-detects camera mirroring polarity and normalizes your personal head-turn and pitch range.
- **Distinct 2D / 4D / 8D Spatialization**:
  - **2D**: Left/right stereo sweep.
  - **4D**: Full horizontal circle with depth breathing (`0.6x`–`1.4x`), front/back low-pass shading (`16 kHz` to `5 kHz`), and distance/rear reverb send.
  - **8D**: 4D plus independent slower, wider elevation with `7.5 kHz` height peaking EQ.
- **Hold to Compare, Presets & Shortcuts**:
  - Press-and-hold **Hold to compare** for instant loudness-matched A/B stereo comparison.
  - Built-in (`Studio`, `Concert hall`, `Dreamy`, `Headphone demo`) and custom saved presets.
  - `Alt+Shift+S` (toggle spatial) and `Alt+Shift+B` (compare bypass), configurable at `chrome://extensions/shortcuts`.

## Privacy & Security

All audio processing and webcam tracking run strictly locally inside your browser. Captured audio is never recorded, stored, or uploaded.

## Install (Unpacked Chrome Extension)

1. Open Chrome and navigate to `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `/Users/phoeflake/Documents/locotunes`.
4. Click the **LocoTunes** toolbar icon while on any tab playing music or video.
