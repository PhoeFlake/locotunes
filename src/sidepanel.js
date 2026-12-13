(function () {
  'use strict';

  const MathLib = globalThis.LocoSpatialMath;

  const btnMasterToggle = document.getElementById('btnMasterToggle');
  const masterToggleText = document.getElementById('masterToggleText');

  const activeTabIcon = document.getElementById('activeTabIcon');
  const activeTabTitle = document.getElementById('activeTabTitle');
  const activeTabSub = document.getElementById('activeTabSub');
  const btnSpatializeTab = document.getElementById('btnSpatializeTab');

  const video = document.getElementById('video');
  const camBadge = document.getElementById('camBadge');
  const faceFlag = document.getElementById('faceFlag');
  const statusText = document.getElementById('statusText');
  const led = document.getElementById('led');

  const startCamBtn = document.getElementById('startCam');
  const stopCamBtn = document.getElementById('stopCam');
  const recenterBtn = document.getElementById('recenter');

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
  const cameraControls = document.getElementById('cameraControls');
  const spatialOptions = document.getElementById('spatialOptions');
  const orbitTypeSelect = document.getElementById('orbitType');
  const btnTestSound = document.getElementById('btnTestSound');
  const sonarWrap = document.getElementById('sonarWrap');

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

  let baselineYaw = 0;
  let baselinePitch = 0;
  let lastRawYaw = 0;
  let lastRawPitch = 0;
  let filteredHead = { yaw: 0, pitch: 0 };
  let modelsReady = false;
  let camReady = false;
  let camStream = null;
  let awaitingCameraPermission = false;

  let currentActiveTab = null;
  let activeSource = null;
  let testSoundActive = false;
  let remoteTelemetry = null;
  let lastRemoteTargetPushMs = 0;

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
      if (!activeSource && !testSoundActive) {
        remoteTelemetry = null;
      }
      renderActiveTabCard();
    } else if (msg.type === 'TEST_SOUND_CHANGED') {
      testSoundActive = Boolean(msg.active);
      if (!testSoundActive && !activeSource) {
        remoteTelemetry = null;
      }
      renderTestSoundButton();
    } else if (msg.type === 'REMOTE_TELEMETRY') {
      remoteTelemetry = msg.payload || null;
      if (remoteTelemetry && typeof remoteTelemetry.testSoundActive === 'boolean') {
        if (remoteTelemetry.testSoundActive !== testSoundActive) {
          testSoundActive = remoteTelemetry.testSoundActive;
          renderTestSoundButton();
        }
      }
    } else if (msg.type === 'CAMERA_PERMISSION_GRANTED') {
      handleCameraPermissionGranted();
    }
  }

  function handleCameraPermissionGranted() {
    if (!awaitingCameraPermission) return;
    awaitingCameraPermission = false;
    setStatus('Camera permission granted — starting camera...', null);
    setTimeout(() => {
      startCameraFlow();
    }, 250);
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'CAMERA_PERMISSION_GRANTED') {
      handleCameraPermissionGranted();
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

  function pushConfigUpdate(immediate = true) {
    const now = performance.now();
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

    cameraControls.style.display = next === 'track' ? 'flex' : 'none';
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

  function renderActiveTabCard() {
    const isCapturingThisTab =
      activeSource &&
      activeSource.type === 'tabCapture' &&
      currentActiveTab &&
      activeSource.tabId === currentActiveTab.id;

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
        activeTabSub.textContent = 'Live tab capture active';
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

    if (isCapturingThisTab) {
      btnSpatializeTab.textContent = 'Stop';
      btnSpatializeTab.classList.remove('primary');
      btnSpatializeTab.classList.add('danger-outline');
    } else {
      btnSpatializeTab.textContent = 'Spatialize Tab';
      btnSpatializeTab.classList.add('primary');
      btnSpatializeTab.classList.remove('danger-outline');
    }
  }

  btnSpatializeTab.addEventListener('click', async () => {
    const isCapturingThisTab =
      activeSource &&
      activeSource.type === 'tabCapture' &&
      currentActiveTab &&
      activeSource.tabId === currentActiveTab.id;

    if (isCapturingThisTab) {
      await chrome.runtime.sendMessage({ type: 'STOP_ACTIVE_SOURCE' });
      setStatus('Stopped tab spatialization.', null);
      return;
    }

    setStatus('Capturing active tab audio...', null);
    const res = await chrome.runtime.sendMessage({ type: 'SPATIALIZE_ACTIVE_TAB' });
    if (!res || !res.ok) {
      setStatus((res && res.error) || 'Could not spatialize active tab.', 'bad');
      return;
    }

    activeSource = res.activeSource;
    renderActiveTabCard();
    setStatus(`Spatializing: ${activeSource.title}`, 'ok');
  });

  function renderTestSoundButton() {
    if (!btnTestSound) return;
    if (testSoundActive) {
      btnTestSound.textContent = 'Stop Test Sound';
      btnTestSound.classList.add('danger-outline');
    } else {
      btnTestSound.textContent = 'Test Sound (Pink Noise)';
      btnTestSound.classList.remove('danger-outline');
    }
  }

  if (btnTestSound) {
    btnTestSound.addEventListener('click', async () => {
      const res = await chrome.runtime.sendMessage({ type: 'TOGGLE_TEST_SOUND' });
      if (!res || !res.ok) {
        setStatus((res && res.error) || 'Failed to toggle test sound.', 'bad');
        return;
      }
      testSoundActive = Boolean(res.active);
      renderTestSoundButton();
      setStatus(testSoundActive ? 'Playing looping pink noise through spatial graph.' : 'Test sound stopped.', testSoundActive ? 'ok' : null);
    });
  }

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
  function formatError(err, fallback) {
    if (!err) return fallback;
    const name = err.name ? `${err.name}: ` : '';
    const msg = err.message || String(err);
    return `${name}${msg}` || fallback;
  }

  async function loadModels() {
    if (modelsReady) return;
    // Initialize webgl/cpu backend explicitly so TFJS never attempts WASM eval under strict CSP
    if (faceapi.tf && typeof faceapi.tf.setBackend === 'function') {
      try {
        await faceapi.tf.setBackend('webgl');
      } catch (_) {
        await faceapi.tf.setBackend('cpu');
      }
      await faceapi.tf.ready();
    }
    // Use origin-relative pathname because face-api's URI parser strips a slash from chrome-extension://
    const modelPath = new URL(chrome.runtime.getURL('models')).pathname;
    await faceapi.nets.tinyFaceDetector.loadFromUri(modelPath);
    await faceapi.nets.faceLandmark68TinyNet.loadFromUri(modelPath);
    modelsReady = true;
  }

  async function startCameraFlow() {
    startCamBtn.disabled = true;
    setStatus('Checking camera permission...', null);
    setFaceFlag('starting...');

    if (navigator.permissions && navigator.permissions.query) {
      try {
        const perm = await navigator.permissions.query({ name: 'camera' });
        if (perm.state === 'denied') {
          startCamBtn.disabled = false;
          setFaceFlag('blocked', 'bad');
          setStatus('Camera blocked in Chrome settings — allow camera for LocoTunes and retry.', 'bad');
          return;
        }
        if (perm.state === 'prompt') {
          startCamBtn.disabled = false;
          awaitingCameraPermission = true;
          setFaceFlag('grant access', 'bad');
          setStatus('Opening camera permission tab...', null);
          chrome.tabs.create({ url: chrome.runtime.getURL('permissions.html') }).catch(() => {});
          return;
        }
      } catch (_) {}
    }

    setStatus('Requesting camera + loading local tracking models...', null);
    try {
      camStream = await navigator.mediaDevices.getUserMedia({
        video: { width: 320, height: 240 },
        audio: false
      });
      video.srcObject = camStream;
      await video.play().catch(() => {});
      camReady = true;
      camBadge.classList.add('live');
      stopCamBtn.disabled = false;
      try {
        await loadModels();
        setStatus('Tracking — Turn head left/right for pan, nod up/down for elevation.', 'ok');
        recenterBtn.disabled = false;
        setMode('track');
      } catch (modelErr) {
        setStatus(`Model load failed (${formatError(modelErr, 'unknown error')}). Switched to Auto Orbit.`, 'bad');
        setFaceFlag('model failed', 'bad');
        setMode('orbit');
      }
    } catch (camErr) {
      startCamBtn.disabled = false;
      const errName = camErr && camErr.name ? camErr.name : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        awaitingCameraPermission = true;
        setFaceFlag('grant access', 'bad');
        setStatus(`Camera permission needed (${formatError(camErr, 'NotAllowedError')}). Opening helper tab...`, null);
        chrome.tabs.create({ url: chrome.runtime.getURL('permissions.html') }).catch(() => {});
      } else {
        setStatus(`Camera failed (${formatError(camErr, 'unavailable')}). Switched to Auto Orbit.`, 'bad');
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
    filteredHead = { yaw: 0, pitch: 0 };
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
    filteredHead = { yaw: 0, pitch: 0 };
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
    if (spatialConfig.mode === 'track' && camReady && modelsReady && video.readyState >= 2 && video.videoWidth > 0) {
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

          const filtered = MathLib.applyHeadTrackingFilter(
            lastRawYaw,
            lastRawPitch,
            { yaw: baselineYaw, pitch: baselinePitch },
            filteredHead,
            {
              deadZone: 0.025,
              smoothing: 0.25,
              sensitivity: spatialConfig.sens
            }
          );
          filteredHead = { yaw: filtered.yaw, pitch: filtered.pitch };
          targetX = filtered.x;
          targetY = filtered.y;
          targetZ = filtered.z;
          pushConfigUpdate(false);
        } else {
          setFaceFlag('no face detected', 'bad');
        }
      } catch (_) {}
    }
    requestAnimationFrame(detectLoop);
  }
  detectLoop();

  function renderLoop() {
    const now = performance.now();
    const dt = Math.max(0.001, Math.min((now - lastRenderMs) / 1000, 0.25));
    lastRenderMs = now;
    clockT += dt;

    const remoteDrivenOrbit =
      spatialConfig.mode === 'orbit' &&
      ((activeSource && activeSource.type === 'tabCapture') || testSoundActive) &&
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
    requestAnimationFrame(renderLoop);
  }
  requestAnimationFrame(renderLoop);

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
        currentActiveTab = res.activeTab || null;
        activeSource = res.activeSource || null;
        testSoundActive = Boolean(res.testSoundActive);
        renderActiveTabCard();
        renderTestSoundButton();
      }
    } catch (_) {}
  }

  init();
})();
