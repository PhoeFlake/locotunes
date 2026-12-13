(function () {
  'use strict';

  const MathLib = globalThis.LocoSpatialMath;

  // DOM references
  const btnMasterToggle = document.getElementById('btnMasterToggle');
  const masterToggleText = document.getElementById('masterToggleText');

  const activeTabIcon = document.getElementById('activeTabIcon');
  const activeTabTitle = document.getElementById('activeTabTitle');
  const activeTabSub = document.getElementById('activeTabSub');
  const btnSpatializeTab = document.getElementById('btnSpatializeTab');
  const suspendedBanner = document.getElementById('suspendedBanner');
  const btnFocusTab = document.getElementById('btnFocusTab');

  const video = document.getElementById('video');
  const camBadge = document.getElementById('camBadge');
  const faceFlag = document.getElementById('faceFlag');
  const statusText = document.getElementById('statusText');
  const led = document.getElementById('led');

  const startCamBtn = document.getElementById('startCam');
  const stopCamBtn = document.getElementById('stopCam');
  const recenterBtn = document.getElementById('recenter');

  const tabLocal = document.getElementById('tabLocal');
  const tabUrl = document.getElementById('tabUrl');
  const localInputWrap = document.getElementById('localInputWrap');
  const urlInputWrap = document.getElementById('urlInputWrap');
  const fileInput = document.getElementById('fileInput');
  const localFileName = document.getElementById('localFileName');
  const urlInput = document.getElementById('urlInput');

  const resolvedPreview = document.getElementById('resolvedPreview');
  const resolvedThumb = document.getElementById('resolvedThumb');
  const resolvedTitle = document.getElementById('resolvedTitle');
  const resolvedBadge = document.getElementById('resolvedBadge');

  const btnPlayNow = document.getElementById('btnPlayNow');
  const btnPlayNext = document.getElementById('btnPlayNext');
  const btnAddQueue = document.getElementById('btnAddQueue');
  const queueListEl = document.getElementById('queueList');

  const nowPlayingTitle = document.getElementById('nowPlayingTitle');
  const visCanvas = document.getElementById('visCanvas');
  const canvasCtx = visCanvas.getContext('2d');
  const timeCurrentEl = document.getElementById('timeCurrent');
  const timeTotalEl = document.getElementById('timeTotal');
  const progressBar = document.getElementById('progressBar');
  const progressFill = document.getElementById('progressFill');

  const btnPrev = document.getElementById('btnPrev');
  const btnTogglePlay = document.getElementById('btnTogglePlay');
  const btnNext = document.getElementById('btnNext');

  const trackImage = document.getElementById('trackImage');
  const artPlaceholder = document.getElementById('artPlaceholder');

  const sensSlider = document.getElementById('sens');
  const sensVal = document.getElementById('sensVal');
  const speedSlider = document.getElementById('speed');
  const speedVal = document.getElementById('speedVal');

  const dot = document.getElementById('dot');
  const trail = document.getElementById('trail');
  const xValEl = document.getElementById('xVal');
  const yValEl = document.getElementById('yVal');
  const zValEl = document.getElementById('zVal');

  const modeTrackBtn = document.getElementById('modeTrack');
  const modeManualBtn = document.getElementById('modeManual');
  const modeOrbitBtn = document.getElementById('modeOrbit');
  const spatialOptions = document.getElementById('spatialOptions');
  const orbitTypeSelect = document.getElementById('orbitType');
  const sonarWrap = document.getElementById('sonarWrap');

  // Spatial state
  let spatialConfig = {
    enabled: true,
    mode: 'track',
    orbitType: '8d',
    sens: 3,
    speed: 1,
    target: { x: 0, y: 0, z: -2 }
  };

  let clockT = 0;
  let lastRenderMs = performance.now();
  let targetX = 0;
  let targetY = 0;
  let targetZ = -2;
  let smX = 0;
  let smY = 0;
  let smZ = -2;

  // Head tracking state
  let baselineYaw = 0;
  let baselinePitch = 0;
  let lastRawYaw = 0;
  let lastRawPitch = 0;
  let modelsReady = false;
  let camReady = false;
  let camStream = null;
  let awaitingCameraPermission = false;

  // Local audio graph state
  let audioCtx = null;
  let srcNode = null;
  let panner = null;
  let analyser = null;
  let wetGain = null;
  let dryGain = null;
  let masterGain = null;
  let audioEl = null;
  let localFftBuf = null;

  // Playlist & remote state
  let playlist = [];
  let currentIndex = -1;
  let pendingTracks = [];
  let currentActiveTab = null;
  let activeSource = null;
  let remoteTelemetry = null;
  let lastRemoteTargetPushMs = 0;
  let resolveSeq = 0;

  // Connect port to background service worker
  let port = null;
  function connectPort() {
    try {
      port = chrome.runtime.connect({ name: 'locotunes-sidepanel' });
      port.onMessage.addListener(handleBackgroundPortMessage);
      port.onDisconnect.addListener(() => {
        port = null;
      });
    } catch (_) {}
  }

  function handleBackgroundPortMessage(msg) {
    if (!msg || !msg.type) return;

    if (msg.type === 'ACTIVE_TAB_CHANGED') {
      currentActiveTab = msg.activeTab;
      renderActiveTabCard();
    } else if (msg.type === 'ACTIVE_SOURCE_CHANGED') {
      activeSource = msg.activeSource;
      if (!activeSource || activeSource.type === 'local' || activeSource.type === 'direct') {
        remoteTelemetry = null;
        suspendedBanner.style.display = 'none';
      }
      renderActiveTabCard();
      syncPlayerMetaFromSource();
    } else if (msg.type === 'REMOTE_TELEMETRY') {
      remoteTelemetry = msg.payload || null;
      if (msg.source === 'youtube' && remoteTelemetry) {
        suspendedBanner.style.display = remoteTelemetry.audioSuspended ? 'flex' : 'none';
        btnTogglePlay.innerHTML = remoteTelemetry.paused ? '&#9654;' : '&#10074;&#10074;';
        if (remoteTelemetry.title) {
          nowPlayingTitle.textContent = remoteTelemetry.title;
        }
        if (remoteTelemetry.artwork) {
          setArtwork(remoteTelemetry.artwork);
        }
      }
    } else if (msg.type === 'TRACK_ENDED') {
      playNextLogic();
    } else if (msg.type === 'CAMERA_PERMISSION_GRANTED') {
      if (awaitingCameraPermission) {
        awaitingCameraPermission = false;
        startCameraFlow();
      }
    }
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'CAMERA_PERMISSION_GRANTED' && awaitingCameraPermission) {
      awaitingCameraPermission = false;
      startCameraFlow();
    }
  });

  function setStatus(msg, state) {
    statusText.textContent = msg;
    led.className = 'dot-led' + (state ? ' ' + state : '');
  }

  function setFaceFlag(msg, state) {
    faceFlag.textContent = msg;
    faceFlag.className = 'face-flag' + (state ? ' ' + state : '');
  }

  function setArtwork(url) {
    if (url) {
      trackImage.src = url;
      trackImage.style.display = 'block';
      artPlaceholder.style.display = 'none';
    } else {
      trackImage.style.display = 'none';
      artPlaceholder.style.display = 'block';
    }
  }

  function pushConfigUpdate(immediate = true) {
    const now = performance.now();
    if (!immediate && now - lastRenderMs < 0) return;
    if (!immediate && now - lastRemoteTargetPushMs < 33) return;
    lastRemoteTargetPushMs = now;

    spatialConfig.target = { x: targetX, y: targetY, z: targetZ };
    chrome.runtime
      .sendMessage({
        type: 'UPDATE_SPATIAL_CONFIG',
        config: spatialConfig
      })
      .catch(() => {});
  }

  function syncMasterToggleUI() {
    if (spatialConfig.enabled) {
      btnMasterToggle.classList.add('active');
      masterToggleText.textContent = '8D Active';
    } else {
      btnMasterToggle.classList.remove('active');
      masterToggleText.textContent = 'Bypassed';
    }
    applyLocalGains();
  }

  btnMasterToggle.addEventListener('click', () => {
    spatialConfig.enabled = !spatialConfig.enabled;
    syncMasterToggleUI();
    pushConfigUpdate(true);
    setStatus(
      spatialConfig.enabled ? '8D spatial processing active.' : 'Spatial audio bypassed (original stereo).',
      spatialConfig.enabled ? 'ok' : null
    );
  });

  function setMode(next, shouldBroadcast = true) {
    spatialConfig.mode = next;
    [modeTrackBtn, modeManualBtn, modeOrbitBtn].forEach((b) => b.classList.remove('active'));
    ({ track: modeTrackBtn, manual: modeManualBtn, orbit: modeOrbitBtn }[next] || modeOrbitBtn).classList.add('active');

    spatialOptions.style.display = next === 'orbit' || next === 'manual' ? 'flex' : 'none';
    if (next === 'track' && !camReady && shouldBroadcast) {
      setStatus('Head Tracking selected — click Start Camera.', null);
    }
    if (shouldBroadcast) {
      pushConfigUpdate(true);
    }
  }

  modeTrackBtn.addEventListener('click', () => setMode('track'));
  modeManualBtn.addEventListener('click', () => setMode('manual'));
  modeOrbitBtn.addEventListener('click', () => setMode('orbit'));

  orbitTypeSelect.addEventListener('change', () => {
    spatialConfig.orbitType = orbitTypeSelect.value;
    pushConfigUpdate(true);
  });

  sensSlider.addEventListener('input', () => {
    spatialConfig.sens = parseFloat(sensSlider.value);
    sensVal.textContent = sensSlider.value + 'x';
    pushConfigUpdate(true);
  });

  speedSlider.addEventListener('input', () => {
    spatialConfig.speed = parseFloat(speedSlider.value);
    speedVal.textContent = parseFloat(speedSlider.value).toFixed(1) + 'x';
    pushConfigUpdate(true);
  });

  // ---------- LIVE TAB SPATIALIZER ----------
  function renderActiveTabCard() {
    const isCapturingThisTab =
      activeSource &&
      (activeSource.type === 'tabCapture' || activeSource.type === 'youtube') &&
      currentActiveTab &&
      activeSource.tabId === currentActiveTab.id;

    const isAnyRemoteActive = activeSource && (activeSource.type === 'tabCapture' || activeSource.type === 'youtube');

    if (currentActiveTab) {
      activeTabTitle.textContent = currentActiveTab.title || 'Active Tab';
      if (currentActiveTab.favIconUrl) {
        activeTabIcon.src = currentActiveTab.favIconUrl;
        activeTabIcon.style.display = 'block';
      } else {
        activeTabIcon.style.display = 'none';
      }

      if (currentActiveTab.restricted) {
        activeTabSub.textContent = 'System page — switch to a music/video tab';
        btnSpatializeTab.disabled = true;
      } else if (isCapturingThisTab) {
        activeTabSub.textContent =
          activeSource.type === 'youtube' ? 'YouTube HRTF spatial audio active' : 'Live tab capture active';
        btnSpatializeTab.disabled = false;
      } else if (currentActiveTab.isYouTube) {
        activeTabSub.textContent = 'YouTube detected — direct HRTF hook';
        btnSpatializeTab.disabled = false;
      } else {
        activeTabSub.textContent = 'Capture tab audio in 8D';
        btnSpatializeTab.disabled = false;
      }
    } else {
      activeTabTitle.textContent = 'No active browser tab';
      activeTabSub.textContent = 'Open YouTube or any music tab';
      activeTabIcon.style.display = 'none';
      btnSpatializeTab.disabled = true;
    }

    if (isCapturingThisTab || isAnyRemoteActive) {
      if (isCapturingThisTab) {
        btnSpatializeTab.textContent = 'Stop Spatializing';
        btnSpatializeTab.classList.remove('primary');
        btnSpatializeTab.classList.add('danger-outline');
      } else {
        btnSpatializeTab.textContent = 'Spatialize Tab';
        btnSpatializeTab.classList.add('primary');
        btnSpatializeTab.classList.remove('danger-outline');
      }
    } else {
      btnSpatializeTab.textContent = 'Spatialize Tab';
      btnSpatializeTab.classList.add('primary');
      btnSpatializeTab.classList.remove('danger-outline');
    }
  }

  function syncPlayerMetaFromSource() {
    if (!activeSource) {
      if (currentIndex === -1) {
        nowPlayingTitle.textContent = 'No track loaded';
        setArtwork(null);
      }
      return;
    }
    if (activeSource.title) {
      nowPlayingTitle.textContent = activeSource.title;
    }
    if (activeSource.artwork) {
      setArtwork(activeSource.artwork);
    }
  }

  btnSpatializeTab.addEventListener('click', async () => {
    const isCapturingThisTab =
      activeSource &&
      (activeSource.type === 'tabCapture' || activeSource.type === 'youtube') &&
      currentActiveTab &&
      activeSource.tabId === currentActiveTab.id;

    if (isCapturingThisTab) {
      await chrome.runtime.sendMessage({ type: 'STOP_ACTIVE_SOURCE', pauseYouTube: false });
      setStatus('Stopped tab spatialization.', null);
      return;
    }

    if (audioEl && !audioEl.paused) {
      audioEl.pause();
    }

    setStatus('Attaching 8D spatial processor to active tab...', null);
    const res = await chrome.runtime.sendMessage({ type: 'SPATIALIZE_ACTIVE_TAB' });
    if (!res || !res.ok) {
      setStatus((res && res.error) || 'Could not spatialize active tab.', 'bad');
      return;
    }

    activeSource = res.activeSource;
    renderActiveTabCard();
    syncPlayerMetaFromSource();
    if (res.audioSuspended) {
      suspendedBanner.style.display = 'flex';
      setStatus('Tab attached — click Focus Tab to Unlock audio.', 'bad');
    } else {
      suspendedBanner.style.display = 'none';
      setStatus(`Spatializing: ${activeSource.title}`, 'ok');
    }
  });

  btnFocusTab.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'FOCUS_SOURCE_TAB' }).catch(() => {});
  });

  // ---------- INPUT TABS & SEARCH / URL RESOLUTION ----------
  tabLocal.addEventListener('click', () => {
    tabLocal.classList.add('active');
    tabUrl.classList.remove('active');
    localInputWrap.style.display = 'flex';
    urlInputWrap.style.display = 'none';
    evaluatePending();
  });

  tabUrl.addEventListener('click', () => {
    tabUrl.classList.add('active');
    tabLocal.classList.remove('active');
    urlInputWrap.style.display = 'flex';
    localInputWrap.style.display = 'none';
    evaluatePending();
  });

  fileInput.addEventListener('change', () => {
    const files = Array.from(fileInput.files || []);
    if (files.length === 0) {
      clearPending();
      return;
    }
    localFileName.textContent = files.length === 1 ? files[0].name : `${files.length} files selected`;
    pendingTracks = files.map((file) => ({
      kind: 'local',
      title: file.name,
      url: URL.createObjectURL(file),
      isLocal: true,
      artwork: null
    }));
    evaluatePending();
  });

  function showResolvedPreview(title, badge, thumbUrl) {
    resolvedPreview.style.display = 'flex';
    resolvedTitle.textContent = title;
    resolvedBadge.textContent = badge;
    if (thumbUrl) {
      resolvedThumb.src = thumbUrl;
      resolvedThumb.style.display = 'block';
    } else {
      resolvedThumb.style.display = 'none';
    }
  }

  function hideResolvedPreview() {
    resolvedPreview.style.display = 'none';
    resolvedThumb.style.display = 'none';
    resolvedTitle.textContent = '';
    resolvedBadge.textContent = '';
  }

  let fetchTimeout = null;

  async function resolveInputValue(val) {
    const mySeq = ++resolveSeq;
    showResolvedPreview(val, 'Resolving YouTube / track...', null);

    try {
      const res = await chrome.runtime.sendMessage({ type: 'RESOLVE_QUERY', query: val });
      if (mySeq !== resolveSeq) return null;

      if (res && res.ok && res.track) {
        pendingTracks = [res.track];
        const badge = res.track.kind === 'youtube' ? 'YouTube 8D' : 'Direct Audio';
        showResolvedPreview(res.track.title, badge, res.track.artwork);
        evaluatePending();
        return res.track;
      } else {
        pendingTracks = [];
        showResolvedPreview((res && res.error) || 'No match found', 'Not found', null);
        evaluatePending();
        return null;
      }
    } catch (_) {
      if (mySeq !== resolveSeq) return null;
      pendingTracks = [];
      showResolvedPreview('Could not resolve query', 'Error', null);
      evaluatePending();
      return null;
    }
  }

  urlInput.addEventListener('input', () => {
    clearTimeout(fetchTimeout);
    const val = urlInput.value.trim();
    if (!val) {
      resolveSeq++;
      clearPending();
      return;
    }
    pendingTracks = [];
    evaluatePending();
    showResolvedPreview(val, 'Searching...', null);

    fetchTimeout = setTimeout(() => {
      resolveInputValue(val);
    }, 450);
  });

  urlInput.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const val = urlInput.value.trim();
    if (!val) return;
    clearTimeout(fetchTimeout);
    if (pendingTracks.length === 0) {
      const resolved = await resolveInputValue(val);
      if (!resolved) return;
    }
    playNowPending();
  });

  function evaluatePending() {
    if (!pendingTracks || pendingTracks.length === 0) {
      btnPlayNow.style.display = 'none';
      btnPlayNext.style.display = 'none';
      btnAddQueue.style.display = 'none';
      return;
    }
    const len = playlist.length;
    if (len === 0) {
      btnPlayNow.style.display = 'inline-block';
      btnPlayNext.style.display = 'none';
      btnAddQueue.style.display = 'none';
    } else if (len === 1) {
      btnPlayNow.style.display = 'inline-block';
      btnPlayNext.style.display = 'inline-block';
      btnAddQueue.style.display = 'none';
    } else {
      btnPlayNow.style.display = 'inline-block';
      btnPlayNext.style.display = 'inline-block';
      btnAddQueue.style.display = 'inline-block';
    }
  }

  function syncPlaylistToBackground() {
    chrome.runtime
      .sendMessage({
        type: 'SYNC_PLAYLIST',
        playlist,
        currentIndex
      })
      .catch(() => {});
  }

  function playNowPending() {
    if (!pendingTracks || pendingTracks.length === 0) return;
    if (playlist.length === 0) {
      playlist.push(...pendingTracks);
      currentIndex = 0;
    } else {
      playlist.splice(currentIndex + 1, 0, ...pendingTracks);
      currentIndex += 1;
    }
    const playIdx = currentIndex;
    clearPending();
    renderQueue();
    syncPlaylistToBackground();
    loadTrack(playIdx, true);
  }

  btnPlayNow.addEventListener('click', playNowPending);

  btnPlayNext.addEventListener('click', () => {
    if (!pendingTracks || pendingTracks.length === 0) return;
    playlist.splice(currentIndex + 1, 0, ...pendingTracks);
    clearPending();
    renderQueue();
    syncPlaylistToBackground();
  });

  btnAddQueue.addEventListener('click', () => {
    if (!pendingTracks || pendingTracks.length === 0) return;
    playlist.push(...pendingTracks);
    clearPending();
    renderQueue();
    syncPlaylistToBackground();
  });

  function clearPending() {
    pendingTracks = [];
    localFileName.textContent = 'No file selected';
    fileInput.value = '';
    urlInput.value = '';
    hideResolvedPreview();
    evaluatePending();
  }

  function renderQueue() {
    if (playlist.length === 0) {
      queueListEl.innerHTML = '<div class="empty-queue">Queue is empty.</div>';
      return;
    }
    queueListEl.innerHTML = '';
    playlist.forEach((track, idx) => {
      const div = document.createElement('div');
      div.className = 'queue-item';
      if (idx === currentIndex) div.classList.add('playing');
      if (track._error) div.classList.add('error');

      const span = document.createElement('span');
      span.textContent = `${idx + 1}. ${track.title}`;

      const rmBtn = document.createElement('button');
      rmBtn.className = 'queue-rm';
      rmBtn.type = 'button';
      rmBtn.title = 'Remove';
      rmBtn.textContent = '×';

      div.appendChild(span);
      div.appendChild(rmBtn);

      div.addEventListener('click', (e) => {
        if (e.target === rmBtn) {
          e.stopPropagation();
          playlist.splice(idx, 1);
          if (idx < currentIndex) {
            currentIndex--;
          } else if (idx === currentIndex && playlist.length > 0) {
            const nextIdx = Math.min(currentIndex, playlist.length - 1);
            syncPlaylistToBackground();
            loadTrack(nextIdx, true);
            return;
          } else if (playlist.length === 0) {
            currentIndex = -1;
            if (audioEl) audioEl.pause();
            chrome.runtime.sendMessage({ type: 'STOP_ACTIVE_SOURCE', pauseYouTube: true }).catch(() => {});
            btnTogglePlay.innerHTML = '&#9654;';
            nowPlayingTitle.textContent = 'No track loaded';
            setArtwork(null);
          }
          renderQueue();
          syncPlaylistToBackground();
        } else {
          loadTrack(idx, true);
        }
      });

      queueListEl.appendChild(div);
    });
  }

  // ---------- LOCAL WEB AUDIO GRAPH ----------
  function applyLocalGains() {
    if (!audioCtx || !wetGain || !dryGain) return;
    const now = audioCtx.currentTime;
    const wet = spatialConfig.enabled ? 1 : 0;
    const dry = spatialConfig.enabled ? 0 : 1;
    wetGain.gain.setTargetAtTime(wet, now, 0.02);
    dryGain.gain.setTargetAtTime(dry, now, 0.02);
  }

  function ensureLocalGraph() {
    if (audioCtx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AudioCtx();

    panner = audioCtx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 1;
    panner.maxDistance = 10000;
    panner.rolloffFactor = 1.2;

    const listener = audioCtx.listener;
    if (listener.positionX) {
      listener.positionX.value = 0;
      listener.positionY.value = 0;
      listener.positionZ.value = 0;
      listener.forwardX.value = 0;
      listener.forwardY.value = 0;
      listener.forwardZ.value = -1;
      listener.upX.value = 0;
      listener.upY.value = 1;
      listener.upZ.value = 0;
    } else {
      listener.setPosition(0, 0, 0);
      listener.setOrientation(0, 0, -1, 0, 1, 0);
    }

    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 128;
    localFftBuf = new Uint8Array(analyser.frequencyBinCount);

    wetGain = audioCtx.createGain();
    dryGain = audioCtx.createGain();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = 1.0;

    analyser.connect(panner);
    panner.connect(wetGain);
    wetGain.connect(masterGain);

    analyser.connect(dryGain);
    dryGain.connect(masterGain);
    masterGain.connect(audioCtx.destination);

    applyLocalGains();
  }

  async function loadTrack(idx, autoPlay = false) {
    if (idx < 0 || idx >= playlist.length) return;
    currentIndex = idx;
    const track = playlist[idx];
    track._error = false;
    renderQueue();
    syncPlaylistToBackground();

    nowPlayingTitle.textContent = track.title || 'Loading...';
    setArtwork(track.artwork || null);

    if (track.kind === 'youtube') {
      if (audioEl && !audioEl.paused) {
        audioEl.pause();
      }
      remoteTelemetry = null;
      setStatus(`Opening YouTube 8D player: ${track.title}`, null);
      const res = await chrome.runtime.sendMessage({
        type: 'PLAY_YOUTUBE_TRACK',
        track
      });

      if (!res || !res.ok) {
        track._error = true;
        renderQueue();
        setStatus((res && res.error) || 'Failed to start YouTube playback.', 'bad');
        return;
      }

      activeSource = res.activeSource;
      renderActiveTabCard();
      btnTogglePlay.innerHTML = '&#10074;&#10074;';
      if (res.audioSuspended) {
        suspendedBanner.style.display = 'flex';
        setStatus('YouTube loaded — click Focus Tab to Unlock audio.', 'bad');
      } else {
        suspendedBanner.style.display = 'none';
        setStatus(`Playing in 8D: ${track.title}`, 'ok');
      }
      return;
    }

    // Local file or direct audio URL inside Side Panel
    remoteTelemetry = null;
    suspendedBanner.style.display = 'none';
    await chrome.runtime
      .sendMessage({
        type: 'SET_ACTIVE_LOCAL_SOURCE',
        source: {
          type: track.isLocal ? 'local' : 'direct',
          tabId: null,
          title: track.title,
          artwork: track.artwork || null,
          url: track.url
        }
      })
      .catch(() => {});

    ensureLocalGraph();
    if (audioEl) {
      audioEl.pause();
    }

    audioEl = new Audio();
    if (!track.isLocal) {
      audioEl.crossOrigin = 'anonymous';
    }
    audioEl.src = track.url;

    if (srcNode) srcNode.disconnect();
    srcNode = audioCtx.createMediaElementSource(audioEl);
    srcNode.connect(analyser);

    audioEl.onerror = () => {
      track._error = true;
      renderQueue();
      setStatus('Error loading audio track. Skipping...', 'bad');
      setTimeout(() => playNextLogic(), 1500);
    };

    audioEl.onended = () => playNextLogic();

    if (autoPlay) {
      await audioCtx.resume();
      audioEl
        .play()
        .then(() => {
          btnTogglePlay.innerHTML = '&#10074;&#10074;';
          setStatus(`Playing: ${track.title}`, 'ok');
        })
        .catch(() => {
          setStatus('Playback blocked — click the play button.', 'bad');
        });
    }
  }

  function playNextLogic() {
    if (currentIndex < playlist.length - 1) {
      loadTrack(currentIndex + 1, true);
    } else {
      btnTogglePlay.innerHTML = '&#9654;';
    }
  }

  btnTogglePlay.addEventListener('click', async () => {
    if (activeSource && activeSource.type === 'youtube') {
      const res = await chrome.runtime.sendMessage({ type: 'YT_CONTROL', action: 'toggle' });
      if (res && res.ok && res.state) {
        btnTogglePlay.innerHTML = res.state.paused ? '&#9654;' : '&#10074;&#10074;';
        suspendedBanner.style.display = res.state.audioSuspended ? 'flex' : 'none';
      }
      return;
    }

    if (playlist.length === 0) return;
    if (currentIndex === -1) {
      loadTrack(0, true);
      return;
    }

    const currentTrack = playlist[currentIndex];
    if (currentTrack && currentTrack.kind === 'youtube') {
      loadTrack(currentIndex, true);
      return;
    }

    ensureLocalGraph();
    if (audioCtx.state === 'suspended') await audioCtx.resume();

    if (!audioEl) {
      loadTrack(currentIndex, true);
      return;
    }

    if (audioEl.paused) {
      await audioEl.play();
      btnTogglePlay.innerHTML = '&#10074;&#10074;';
    } else {
      audioEl.pause();
      btnTogglePlay.innerHTML = '&#9654;';
    }
  });

  btnPrev.addEventListener('click', () => {
    if (activeSource && activeSource.type === 'youtube' && remoteTelemetry && remoteTelemetry.currentTime > 3) {
      chrome.runtime.sendMessage({ type: 'YT_CONTROL', action: 'seek', time: 0 }).catch(() => {});
      return;
    }
    if (audioEl && audioEl.currentTime > 3) {
      audioEl.currentTime = 0;
    } else if (currentIndex > 0) {
      loadTrack(currentIndex - 1, true);
    }
  });

  btnNext.addEventListener('click', () => playNextLogic());

  progressBar.addEventListener('click', (e) => {
    const rect = progressBar.getBoundingClientRect();
    const pos = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));

    if (activeSource && activeSource.type === 'youtube' && remoteTelemetry && remoteTelemetry.duration > 0) {
      chrome.runtime
        .sendMessage({
          type: 'YT_CONTROL',
          action: 'seek',
          time: pos * remoteTelemetry.duration
        })
        .catch(() => {});
      return;
    }

    if (audioEl && Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
      audioEl.currentTime = pos * audioEl.duration;
    }
  });

  function formatTime(s) {
    if (!Number.isFinite(s) || s < 0) return '0:00';
    const mins = Math.floor(s / 60);
    const secs = Math.floor(s % 60);
    return mins + ':' + (secs < 10 ? '0' : '') + secs;
  }

  // ---------- VISUALIZER ----------
  function drawVisualizer() {
    requestAnimationFrame(drawVisualizer);
    canvasCtx.clearRect(0, 0, visCanvas.width, visCanvas.height);

    let dataArray = null;
    if (activeSource && (activeSource.type === 'youtube' || activeSource.type === 'tabCapture')) {
      if (remoteTelemetry) {
        if (
          activeSource.type === 'youtube' &&
          Number.isFinite(remoteTelemetry.duration) &&
          remoteTelemetry.duration > 0
        ) {
          const pct = (remoteTelemetry.currentTime / remoteTelemetry.duration) * 100;
          progressFill.style.width = Math.min(100, pct) + '%';
          timeCurrentEl.textContent = formatTime(remoteTelemetry.currentTime);
          timeTotalEl.textContent = formatTime(remoteTelemetry.duration);
        } else {
          progressFill.style.width = '0%';
          timeCurrentEl.textContent = '0:00';
          timeTotalEl.textContent = '0:00';
        }
        if (Array.isArray(remoteTelemetry.fft) && remoteTelemetry.fft.length > 0) {
          dataArray = remoteTelemetry.fft;
        }
      }
    } else if (audioEl && Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
      const pct = (audioEl.currentTime / audioEl.duration) * 100;
      progressFill.style.width = pct + '%';
      timeCurrentEl.textContent = formatTime(audioEl.currentTime);
      timeTotalEl.textContent = formatTime(audioEl.duration);
      if (analyser && localFftBuf) {
        analyser.getByteFrequencyData(localFftBuf);
        dataArray = localFftBuf;
      }
    } else {
      timeCurrentEl.textContent = '0:00';
      timeTotalEl.textContent = '0:00';
      progressFill.style.width = '0%';
      if (analyser && localFftBuf) {
        analyser.getByteFrequencyData(localFftBuf);
        dataArray = localFftBuf;
      }
    }

    if (!dataArray || dataArray.length === 0) return;

    const bufferLength = dataArray.length;
    const maxBarHeight = visCanvas.height * 0.9;
    const barWidth = (visCanvas.width / bufferLength) * 0.4;
    const centerX = visCanvas.width / 2;
    const spacing = barWidth + 2.5;

    canvasCtx.fillStyle = '#45e8c4';
    for (let i = 0; i < bufferLength; i++) {
      const val = dataArray[i] || 0;
      const barHeight = (val / 255) * maxBarHeight;
      const y = visCanvas.height - barHeight;
      canvasCtx.fillRect(centerX + i * spacing, y, barWidth, barHeight);
      if (i > 0) canvasCtx.fillRect(centerX - i * spacing, y, barWidth, barHeight);
    }
  }
  requestAnimationFrame(drawVisualizer);

  // ---------- MANUAL DRAG ----------
  function handleManualPoint(clientX, clientY) {
    const rect = sonarWrap.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const r = rect.width / 2;
    const sens = spatialConfig.sens;
    const type = spatialConfig.orbitType;

    targetX = Math.max(-1, Math.min(1, (clientX - cx) / r)) * sens;
    const rawY = Math.max(-1, Math.min(1, -(clientY - cy) / r)) * sens;

    if (type === '2d') {
      targetY = 0;
      targetZ = -2;
    } else if (type === '4d') {
      targetY = 0;
      targetZ = rawY - 2;
    } else {
      targetZ = rawY - 2;
      targetY = Math.sin(clockT * 3) * (sens * 0.4);
    }
    pushConfigUpdate(false);
  }

  let dragging = false;
  sonarWrap.addEventListener('pointerdown', (e) => {
    if (spatialConfig.mode !== 'manual') return;
    dragging = true;
    handleManualPoint(e.clientX, e.clientY);
  });
  window.addEventListener('pointermove', (e) => {
    if (dragging && spatialConfig.mode === 'manual') handleManualPoint(e.clientX, e.clientY);
  });
  window.addEventListener('pointerup', () => {
    dragging = false;
  });

  // ---------- HEAD TRACKING ----------
  async function loadModels() {
    if (modelsReady) return;
    const MODEL_URL = chrome.runtime.getURL('models');
    await faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL);
    await faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODEL_URL);
    modelsReady = true;
  }

  async function startCameraFlow() {
    startCamBtn.disabled = true;
    setStatus('Requesting camera + loading local tracking models...', null);
    setFaceFlag('starting...');
    try {
      camStream = await navigator.mediaDevices.getUserMedia({
        video: { width: 320, height: 240 },
        audio: false
      });
      video.srcObject = camStream;
      camReady = true;
      camBadge.classList.add('live');
      stopCamBtn.disabled = false;
      try {
        await loadModels();
        setStatus('Tracking — Turn head left/right for pan, nod up/down for elevation.', 'ok');
        recenterBtn.disabled = false;
        setMode('track');
      } catch (_) {
        setStatus('Camera on, but model load failed. Switched to Auto Orbit.', 'bad');
        setFaceFlag('model failed', 'bad');
        setMode('orbit');
      }
    } catch (camErr) {
      startCamBtn.disabled = false;
      const errName = camErr && camErr.name ? camErr.name : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        awaitingCameraPermission = true;
        setFaceFlag('grant access', 'bad');
        setStatus('Opening camera permission tab...', null);
        chrome.tabs.create({ url: chrome.runtime.getURL('permissions.html') }).catch(() => {});
      } else {
        setStatus('Camera unavailable. Switched to Auto Orbit.', 'bad');
        setFaceFlag('camera error', 'bad');
        setMode('orbit');
      }
    }
  }

  startCamBtn.addEventListener('click', startCameraFlow);

  stopCamBtn.addEventListener('click', () => {
    if (camStream) {
      camStream.getTracks().forEach((tr) => tr.stop());
      camStream = null;
    }
    video.srcObject = null;
    camReady = false;
    camBadge.classList.remove('live');
    stopCamBtn.disabled = true;
    recenterBtn.disabled = true;
    startCamBtn.disabled = false;
    setFaceFlag('camera off');
    setStatus('Camera stopped. Switched to Auto Orbit.', null);
    if (spatialConfig.mode === 'track') setMode('orbit');
  });

  recenterBtn.addEventListener('click', () => {
    baselineYaw = lastRawYaw;
    baselinePitch = lastRawPitch;
    setStatus('Recentered to current head position.', 'ok');
  });

  function avgPoint(points) {
    let x = 0;
    let y = 0;
    points.forEach((p) => {
      x += p.x;
      y += p.y;
    });
    return { x: x / points.length, y: y / points.length };
  }

  async function detectLoop() {
    if (spatialConfig.mode === 'track' && camReady && modelsReady) {
      try {
        const det = await faceapi
          .detectSingleFace(
            video,
            new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.35 })
          )
          .withFaceLandmarks(true);

        if (det) {
          setFaceFlag('face locked', 'ok');
          const lm = det.landmarks;
          const leftEye = avgPoint(lm.getLeftEye());
          const rightEye = avgPoint(lm.getRightEye());
          const nose = avgPoint(lm.getNose());

          const eyeMid = { x: (leftEye.x + rightEye.x) / 2, y: (leftEye.y + rightEye.y) / 2 };
          const eyeDx = rightEye.x - leftEye.x;
          const eyeDy = rightEye.y - leftEye.y;
          const eyeDist = Math.hypot(eyeDx, eyeDy) || 1;
          const noseDx = nose.x - eyeMid.x;
          const noseDy = nose.y - eyeMid.y;

          lastRawYaw = (noseDx * eyeDx + noseDy * eyeDy) / (eyeDist * eyeDist);
          const perpDx = -eyeDy;
          const perpDy = eyeDx;
          lastRawPitch = (noseDx * perpDx + noseDy * perpDy) / (eyeDist * eyeDist);

          const sens = spatialConfig.sens;
          targetX = -(lastRawYaw - baselineYaw) * sens * 3.5;
          targetY = -(lastRawPitch - baselinePitch) * sens * 3.5;
          targetZ = -2;
          pushConfigUpdate(false);
        } else {
          setFaceFlag('no face detected', 'bad');
        }
      } catch (_) {}
    }
    requestAnimationFrame(detectLoop);
  }
  detectLoop();

  // ---------- SPATIAL & SONAR RENDER LOOP ----------
  function renderLoop() {
    const now = performance.now();
    const dt = Math.max(0.001, Math.min((now - lastRenderMs) / 1000, 0.25));
    lastRenderMs = now;
    clockT += dt;

    const remoteDrivenOrbit =
      spatialConfig.mode === 'orbit' &&
      activeSource &&
      (activeSource.type === 'youtube' || activeSource.type === 'tabCapture') &&
      remoteTelemetry &&
      remoteTelemetry.position;

    if (remoteDrivenOrbit) {
      smX = remoteTelemetry.position.x;
      smY = remoteTelemetry.position.y;
      smZ = remoteTelemetry.position.z;
    } else {
      if (spatialConfig.mode === 'orbit' && MathLib) {
        const orbit = MathLib.computeOrbitTarget(
          clockT,
          spatialConfig.orbitType,
          spatialConfig.sens,
          spatialConfig.speed
        );
        targetX = orbit.x;
        targetY = orbit.y;
        targetZ = orbit.z;
      }

      if (MathLib) {
        const next = MathLib.smoothPosition({ x: smX, y: smY, z: smZ }, { x: targetX, y: targetY, z: targetZ }, dt);
        smX = next.x;
        smY = next.y;
        smZ = next.z;
      } else {
        smX = targetX;
        smY = targetY;
        smZ = targetZ;
      }
    }

    updateVisual(smX, smY, smZ);
    updateLocalAudio(smX, smY, smZ);
    requestAnimationFrame(renderLoop);
  }
  requestAnimationFrame(renderLoop);

  function updateLocalAudio(x, y, z) {
    if (!panner || !audioCtx) return;
    const now = audioCtx.currentTime;
    if (panner.positionX) {
      panner.positionX.setTargetAtTime(x, now, 0.05);
      panner.positionY.setTargetAtTime(y, now, 0.05);
      panner.positionZ.setTargetAtTime(z, now, 0.05);
    } else {
      panner.setPosition(x, y, z);
    }
  }

  function updateVisual(x, y, z) {
    xValEl.textContent = x.toFixed(1);
    yValEl.textContent = y.toFixed(1);
    zValEl.textContent = z.toFixed(1);

    const mapScale = 15;
    let cx = 100 + x * mapScale;
    let cy = 100 - z * mapScale;
    cx = Math.max(10, Math.min(190, cx));
    cy = Math.max(10, Math.min(190, cy));

    dot.setAttribute('cx', cx);
    dot.setAttribute('cy', cy);
    trail.setAttribute('cx', cx);
    trail.setAttribute('cy', cy);

    let dotSize = 6 - z * 1.5;
    dotSize = Math.max(2, Math.min(14, dotSize));
    dot.setAttribute('r', dotSize);
    trail.setAttribute('r', dotSize * 2);

    const yEffect = Math.abs(y);
    trail.style.opacity = Math.max(0.05, 0.25 - yEffect * 0.02);
  }

  // ---------- INIT HYDRATION ----------
  async function init() {
    connectPort();
    try {
      const res = await chrome.runtime.sendMessage({ type: 'GET_INIT_STATE' });
      if (res && res.ok) {
        if (res.spatialConfig) {
          spatialConfig = { ...spatialConfig, ...res.spatialConfig };
          sensSlider.value = String(spatialConfig.sens);
          sensVal.textContent = spatialConfig.sens + 'x';
          speedSlider.value = String(spatialConfig.speed);
          speedVal.textContent = Number(spatialConfig.speed).toFixed(1) + 'x';
          orbitTypeSelect.value = spatialConfig.orbitType || '8d';
          syncMasterToggleUI();
          setMode(spatialConfig.mode || 'track', false);
        }
        if (Array.isArray(res.playlist)) {
          playlist = res.playlist;
          currentIndex = typeof res.currentIndex === 'number' ? res.currentIndex : -1;
          renderQueue();
        }
        currentActiveTab = res.activeTab || null;
        activeSource = res.activeSource || null;
        renderActiveTabCard();
        syncPlayerMetaFromSource();
      }
    } catch (_) {}
  }

  init();
})();
