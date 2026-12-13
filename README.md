# LocoTunes — True 8D Spatial Audio Chrome Extension

LocoTunes spatializes audio from any browser tab into **2D / 4D / 8D spherical HRTF spatial audio** using `chrome.tabCapture` and an offscreen Web Audio processor — completely local in your browser.

## Features

- **Any-Tab Spatial Audio**: Click **Spatialize Tab** to capture and spatialize audio from YouTube, Spotify Web, SoundCloud, Twitch, or any other tab.
- **3 Spatial Modes**:
  - **Head Tracking**: Local webcam face landmark tracking (`@vladmandic/face-api` bundled locally — video never leaves your device) with **Recenter Head**.
  - **Manual Drag**: Drag the sound source around the 2D sonar radar.
  - **Auto Orbit**: Algorithmic spatial movement in **2D**, **4D**, or **8D**.
- **Master Bypass Toggle**: Instantly compare 8D HRTF vs. original stereo.

## Install (Unpacked Chrome Extension)

1. Open Chrome and navigate to `chrome://extensions`.
2. Enable **Developer mode** in the top-right corner.
3. Click **Load unpacked** and select `/Users/phoeflake/Documents/locotunes`.
4. Click the **LocoTunes** icon in your Chrome toolbar while on a tab playing audio, then click **Spatialize Tab**.
