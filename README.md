# LocoTunes — True 8D Spatial Audio Chrome Extension

LocoTunes turns any YouTube video, song search, browser music tab, or local audio file into **2D / 4D / 8D spherical HRTF spatial audio** — right inside Chrome's Side Panel, with **zero Python backend required**.

## Features

- **Paste Any YouTube Link or Search Songs**: Supports `youtube.com/watch`, `youtu.be/`, `music.youtube.com`, `/shorts/`, `/live/`, `/embed/`, or plain song searches (e.g. `Starboy`), resolving metadata and playing directly with 8D HRTF audio.
- **Spatialize Any Browser Tab**: One-click **Spatialize Tab** attaches directly to YouTube tabs or captures live audio from Spotify Web, SoundCloud, Apple Music, Twitch, and more.
- **3 Spatial Modes**:
  - **Head Tracking**: Local webcam face landmark tracking (`@vladmandic/face-api` bundled locally — video never leaves your device) with **Recenter Head**.
  - **Manual Drag**: Drag the sound source around the 2D sonar radar.
  - **Auto Orbit**: Smooth algorithmic movement in **2D**, **4D**, or **8D** (spherical elevation + depth + pan).
- **Playlist Queue & Local Files**: Mix YouTube tracks, direct audio URLs, and multi-selected local audio files in the same queue with Play Now, Play Next, Add in Queue, seekable progress bar, and live frequency visualizer.
- **Master 8D Bypass Toggle**: Instantly compare 8D HRTF vs. original stereo without stopping playback.

## Install (Unpacked Chrome Extension)

1. Open Chrome and navigate to `chrome://extensions`.
2. Enable **Developer mode** in the top-right corner.
3. Click **Load unpacked** and select this repository folder (`/Users/phoeflake/Documents/locotunes`).
4. Click the **LocoTunes** icon in your Chrome toolbar to open the Side Panel.

## Usage Tips

- **YouTube Links & Search**: Open the Side Panel, paste a YouTube link or type a song name under **Search Music / URL**, and press **Enter** or click **Play Now**.
- **Spatializing Spotify / SoundCloud / Other Tabs**: Switch to the tab playing music, click the LocoTunes toolbar icon once (grants tab audio permission), then click **Spatialize Tab**.
- **Head Tracking Camera**: Click **Start Camera**. If Chrome hasn't granted camera access yet, LocoTunes opens a one-time permission tab, requests access locally, and starts tracking automatically.
