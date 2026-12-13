(function () {
  'use strict';

  const MathLib = globalThis.LocoSpatialMath;

  const BUILTIN_PRESETS = [
    {
      id: 'studio',
      name: 'Studio',
      values: { mode: 'orbit', orbitType: '4d', speed: 0.7, width: 2.5, direction: 1, space: 0.25, depth: 0.65, brightness: 0.55 }
    },
    {
      id: 'concert-hall',
      name: 'Concert hall',
      values: { mode: 'orbit', orbitType: '8d', speed: 0.9, width: 5.5, direction: 1, space: 0.9, depth: 0.85, brightness: 0.65 }
    },
    {
      id: 'dreamy',
      name: 'Dreamy',
      values: { mode: 'orbit', orbitType: '8d', speed: 0.5, width: 4.5, direction: -1, space: 0.95, depth: 0.9, brightness: 0.4 }
    },
    {
      id: 'headphone-demo',
      name: 'Headphone demo',
      values: { mode: 'orbit', orbitType: '8d', speed: 1.4, width: 6.0, direction: 1, space: 0.65, depth: 0.95, brightness: 0.75 }
    }
  ];

  const ORBIT_HINTS = {
    '2d': '2D: Left/right sweep only',
    '4d': '4D: Horizontal circle with depth breathing',
    '8d': '8D: Full sphere with elevation and depth'
  };

  const TAB_ORDER = ['orbit', 'head', 'drag', 'sound'];

  // Single source of truth
  let settings = {
    enabled: true,
    mode: 'orbit',
    orbitType: '8d',
    speed: 1,
    width: 3,
    direction: 1,
    sensitivity: 3,
    headSmoothing: 0.25,
    headDeadZone: 0.025,
    invertX: false,
    invertY: false,
    dragHeight: 0,
    space: 0.6,
    depth: 0.8,
    brightness: 0.6,
    volume: 1,
    target: { x: 0, y: 0, z: -2 }
  };

  let activeTabName = 'orbit';
  let userPresets = [];
  let activePresetId = null;
  let currentActiveTab = null;
  let activeSource = null;
  let testSoundActive = false;
  let remoteTelemetry = null;
  let compareSavedEnabled = null;

  // Head tracking runtime state
  let baselineYaw = 0;
  let baselinePitch = 0;
  let lastRawYaw = 0;
  let lastRawPitch = 0;
  let filteredHead = { yaw: 0, pitch: 0 };
  let modelsReady = false;
  let camReady = false;
  let camStream = null;
  let awaitingCameraPermission = false;

  // Local radar state
  let clockT = 0;
  let lastRenderMs = performance.now();
  let smX = 0;
  let smY = 0;
  let smZ = -2;
  let lastTargetPushMs = 0;

  // DOM elements
  const headphonesBanner = document.getElementById('headphonesBanner');
  const btnDismissHint = document.getElementById('btnDismissHint');
  const btnMasterSwitch = document.getElementById('btnMasterSwitch');
  const masterSwitchLabel = document.getElementById('masterSwitchLabel');

  const activeTabIcon = document.getElementById('activeTabIcon');
  const activeTabTitle = document.getElementById('activeTabTitle');
  const sonarWrap = document.getElementById('sonarWrap');
  const dot = document.getElementById('dot');
  const trail = document.getElementById('trail');
  const camBadge = document.getElementById('camBadge');
  const video = document.getElementById('video');
  const faceFlag = document.getElementById('faceFlag');
  const btnSpatializeTab = document.getElementById('btnSpatializeTab');
  const led = document.getElementById('led');
  const statusText = document.getElementById('statusText');
  const btnStatusAction = document.getElementById('btnStatusAction');

  const tabIndicator = document.getElementById('tabIndicator');
  const navTabs = Array.from(document.querySelectorAll('.nav-tab'));
  const tabPanels = {
    orbit: document.getElementById('panel-orbit'),
    head: document.getElementById('panel-head'),
    drag: document.getElementById('panel-drag'),
    sound: document.getElementById('panel-sound')
  };
  const modeDots = {
    orbit: document.getElementById('dot-orbit'),
    track: document.getElementById('dot-head'),
    manual: document.getElementById('dot-drag')
  };

  // Orbit controls
  const dimButtons = Array.from(document.querySelectorAll('[data-dim]'));
  const orbitHint = document.getElementById('orbitHint');
  const speedSlider = document.getElementById('speedSlider');
  const speedVal = document.getElementById('speedVal');
  const widthSlider = document.getElementById('widthSlider');
  const widthVal = document.getElementById('widthVal');
  const btnDirection = document.getElementById('btnDirection');

  // Head controls
  const btnCameraSwitch = document.getElementById('btnCameraSwitch');
  const cameraSwitchLabel = document.getElementById('cameraSwitchLabel');
  const btnRecenter = document.getElementById('btnRecenter');
  const sensSlider = document.getElementById('sensSlider');
  const sensVal = document.getElementById('sensVal');
  const smoothingSlider = document.getElementById('smoothingSlider');
  const smoothingVal = document.getElementById('smoothingVal');
  const deadZoneSlider = document.getElementById('deadZoneSlider');
  const deadZoneVal = document.getElementById('deadZoneVal');
  const btnInvertX = document.getElementById('btnInvertX');
  const btnInvertY = document.getElementById('btnInvertY');

  // Drag controls
  const heightSlider = document.getElementById('heightSlider');
  const heightVal = document.getElementById('heightVal');

  // Sound controls
  const spaceSlider = document.getElementById('spaceSlider');
  const spaceVal = document.getElementById('spaceVal');
  const depthSlider = document.getElementById('depthSlider');
  const depthVal = document.getElementById('depthVal');
  const brightnessSlider = document.getElementById('brightnessSlider');
  const brightnessVal = document.getElementById('brightnessVal');
  const volumeSlider = document.getElementById('volumeSlider');
  const volumeVal = document.getElementById('volumeVal');
  const btnTestSound = document.getElementById('btnTestSound');

  // Footer controls
  const btnHoldCompare = document.getElementById('btnHoldCompare');
  const presetsRow = document.getElementById('presetsRow');

  // Port messaging
  let port = null;
  function connectPort() {
    try {
      port = chrome.runtime.connect({ name: 'locotunes-sidepanel' });
      port.onMessage.addListener(handlePortMessage);
      port.onDisconnect.addListener(() => {
        port = null;
      });
    } catch (_) {}
  }

  function handlePortMessage(msg) {
    if (!msg || !msg.type) return;

    if (msg.type === 'ACTIVE_TAB_CHANGED') {
      currentActiveTab = msg.activeTab;
      renderHero();
    } else if (msg.type === 'ACTIVE_SOURCE_CHANGED') {
      activeSource = msg.activeSource;
      if (!activeSource && !testSoundActive) remoteTelemetry = null;
      renderHero();
    } else if (msg.type === 'TEST_SOUND_CHANGED') {
      testSoundActive = Boolean(msg.active);
      if (!testSoundActive && !activeSource) remoteTelemetry = null;
      renderSoundButton();
      renderHero();
    } else if (msg.type === 'SETTINGS_UPDATED' && msg.settings) {
      settings = { ...settings, ...msg.settings, target: { ...settings.target, ...(msg.settings.target || {}) } };
      if (settings.mode !== 'track' && camReady) {
        stopCamera();
      }
      renderSettings();
    } else if (msg.type === 'REMOTE_TELEMETRY') {
      remoteTelemetry = msg.payload || null;
      if (remoteTelemetry && typeof remoteTelemetry.testSoundActive === 'boolean') {
        if (remoteTelemetry.testSoundActive !== testSoundActive) {
          testSoundActive = remoteTelemetry.testSoundActive;
          renderSoundButton();
        }
      }
    } else if (msg.type === 'CAMERA_PERMISSION_GRANTED') {
      handleCameraPermissionGranted();
    }
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'CAMERA_PERMISSION_GRANTED') {
      handleCameraPermissionGranted();
    }
  });

  function setStatus(msg, state, actionLabel, actionCb) {
    statusText.textContent = msg;
    led.className = 'dot-led' + (state ? ' ' + state : '');
    if (actionLabel && typeof actionCb === 'function') {
      btnStatusAction.textContent = actionLabel;
      btnStatusAction.onclick = actionCb;
      btnStatusAction.style.display = 'inline-block';
    } else {
      btnStatusAction.style.display = 'none';
      btnStatusAction.onclick = null;
    }
  }

  function setFaceFlag(msg, state) {
    faceFlag.textContent = msg;
    faceFlag.className = 'face-flag' + (state ? ' ' + state : '');
  }

  function patchSettings(diff, options = {}) {
    const immediate = options.immediate !== false;
    const clearPreset = options.clearPreset !== false;

    settings = {
      ...settings,
      ...diff,
      target: diff.target ? { ...settings.target, ...diff.target } : settings.target
    };
    if (clearPreset) activePresetId = null;

    renderSettings();

    const now = performance.now();
    if (!immediate && now - lastTargetPushMs < 33) return;
    lastTargetPushMs = now;

    chrome.runtime.sendMessage({ type: 'UPDATE_CONFIG_DIFF', diff }).catch(() => {});
  }

  function renderSettings() {
    // Master switch
    const enabled = Boolean(settings.enabled);
    btnMasterSwitch.setAttribute('aria-checked', String(enabled));
    masterSwitchLabel.textContent = enabled ? 'On' : 'Off';

    // Mode live dots
    Object.entries(modeDots).forEach(([modeKey, dotEl]) => {
      if (dotEl) dotEl.classList.toggle('active', settings.mode === modeKey);
    });

    // Orbit tab
    const orbitType = settings.orbitType || '8d';
    dimButtons.forEach((btn) => {
      const active = btn.dataset.dim === orbitType;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', String(active));
    });
    orbitHint.textContent = ORBIT_HINTS[orbitType] || ORBIT_HINTS['8d'];

    speedSlider.value = String(settings.speed);
    speedVal.textContent = Number(settings.speed).toFixed(1) + 'x';
    widthSlider.value = String(settings.width);
    widthVal.textContent = Number(settings.width).toFixed(1) + 'x';
    btnDirection.textContent = settings.direction === -1 ? 'Counter-clockwise' : 'Clockwise';

    // Head tab
    btnCameraSwitch.setAttribute('aria-checked', String(camReady));
    cameraSwitchLabel.textContent = camReady ? 'On' : 'Off';
    camBadge.style.display = camReady ? 'block' : 'none';
    faceFlag.style.display = camReady ? 'block' : 'none';
    btnRecenter.disabled = !camReady;

    sensSlider.value = String(settings.sensitivity);
    sensVal.textContent = Number(settings.sensitivity).toFixed(1) + 'x';
    smoothingSlider.value = String(settings.headSmoothing);
    smoothingVal.textContent = Number(settings.headSmoothing).toFixed(2);
    deadZoneSlider.value = String(settings.headDeadZone);
    deadZoneVal.textContent = Number(settings.headDeadZone).toFixed(3);
    btnInvertX.setAttribute('aria-pressed', String(Boolean(settings.invertX)));
    btnInvertY.setAttribute('aria-pressed', String(Boolean(settings.invertY)));

    // Drag tab
    heightSlider.value = String(settings.dragHeight);
    heightVal.textContent = Number(settings.dragHeight).toFixed(1);

    // Sound tab
    spaceSlider.value = String(settings.space);
    spaceVal.textContent = Math.round(settings.space * 100) + '%';
    depthSlider.value = String(settings.depth);
    depthVal.textContent = Math.round(settings.depth * 100) + '%';
    brightnessSlider.value = String(settings.brightness);
    brightnessVal.textContent = Math.round(settings.brightness * 100) + '%';
    volumeSlider.value = String(settings.volume);
    volumeVal.textContent = Math.round(settings.volume * 100) + '%';

    renderPresets();
  }

  function renderHero() {
    const isCapturingThisTab =
      activeSource &&
      activeSource.type === 'tabCapture' &&
      currentActiveTab &&
      activeSource.tabId === currentActiveTab.id;

    const isAnyCapturing = Boolean(activeSource && activeSource.type === 'tabCapture');

    if (currentActiveTab) {
      activeTabTitle.textContent = currentActiveTab.title || 'Active tab';
      if (currentActiveTab.favIconUrl) {
        activeTabIcon.src = currentActiveTab.favIconUrl;
        activeTabIcon.style.display = 'block';
      } else {
        activeTabIcon.style.display = 'none';
      }
      btnSpatializeTab.disabled = Boolean(currentActiveTab.restricted && !isAnyCapturing);
    } else {
      activeTabTitle.textContent = 'No active tab';
      activeTabIcon.style.display = 'none';
      btnSpatializeTab.disabled = !isAnyCapturing;
    }

    if (isCapturingThisTab || isAnyCapturing) {
      btnSpatializeTab.textContent = 'Stop';
      btnSpatializeTab.classList.add('stopping');
    } else {
      btnSpatializeTab.textContent = 'Spatialize this tab';
      btnSpatializeTab.classList.remove('stopping');
    }
  }

  function renderSoundButton() {
    if (testSoundActive) {
      btnTestSound.textContent = 'Stop test sound';
      btnTestSound.classList.add('active-alt');
    } else {
      btnTestSound.textContent = 'Test sound';
      btnTestSound.classList.remove('active-alt');
    }
  }

  function renderPresets() {
    presetsRow.innerHTML = '';

    const allPresets = [...BUILTIN_PRESETS, ...userPresets];
    allPresets.forEach((preset) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'preset-chip' + (activePresetId === preset.id ? ' active' : '');

      const label = document.createElement('span');
      label.textContent = preset.name;
      chip.appendChild(label);

      if (!BUILTIN_PRESETS.some((b) => b.id === preset.id)) {
        const del = document.createElement('span');
        del.className = 'preset-del';
        del.textContent = '×';
        del.setAttribute('aria-label', `Delete ${preset.name}`);
        del.addEventListener('click', async (e) => {
          e.stopPropagation();
          const res = await chrome.runtime.sendMessage({ type: 'DELETE_USER_PRESET', id: preset.id });
          if (res && res.ok) {
            userPresets = res.userPresets || [];
            if (activePresetId === preset.id) activePresetId = null;
            renderPresets();
          }
        });
        chip.appendChild(del);
      }

      chip.addEventListener('click', () => {
        activePresetId = preset.id;
        const v = preset.values || {};
        const nextMode = v.mode || settings.mode;
        if (nextMode !== 'track' && camReady) {
          stopCamera();
        }
        patchSettings(v, { clearPreset: false });
        const targetTab = nextMode === 'track' ? 'head' : nextMode === 'manual' ? 'drag' : 'orbit';
        if (activeTabName !== 'sound') {
          selectTab(targetTab, { syncMode: false });
        }
        setStatus(`Applied preset: ${preset.name}`, 'ok');
      });

      presetsRow.appendChild(chip);
    });

    const saveChip = document.createElement('button');
    saveChip.type = 'button';
    saveChip.className = 'preset-chip save';
    saveChip.textContent = 'Save current';
    saveChip.addEventListener('click', async () => {
      const num = userPresets.length + 1;
      const preset = {
        id: 'user-' + Date.now(),
        name: `Custom ${num}`,
        values: {
          mode: settings.mode,
          orbitType: settings.orbitType,
          speed: settings.speed,
          width: settings.width,
          direction: settings.direction,
          space: settings.space,
          depth: settings.depth,
          brightness: settings.brightness
        }
      };
      const res = await chrome.runtime.sendMessage({ type: 'SAVE_USER_PRESET', preset });
      if (res && res.ok) {
        userPresets = res.userPresets || [];
        activePresetId = preset.id;
        renderPresets();
        setStatus(`Saved preset: ${preset.name}`, 'ok');
      }
    });
    presetsRow.appendChild(saveChip);
  }

  // ---------- TAB BAR ----------
  function selectTab(tabName, options = {}) {
    const syncMode = options.syncMode !== false;
    if (!TAB_ORDER.includes(tabName)) return;

    activeTabName = tabName;
    const idx = TAB_ORDER.indexOf(tabName);
    tabIndicator.style.transform = `translateX(${idx * 100}%)`;

    navTabs.forEach((btn) => {
      const isSelected = btn.dataset.tab === tabName;
      btn.classList.toggle('active', isSelected);
      btn.setAttribute('aria-selected', String(isSelected));
      btn.setAttribute('tabindex', isSelected ? '0' : '-1');
    });

    Object.entries(tabPanels).forEach(([key, panel]) => {
      const show = key === tabName;
      panel.classList.toggle('active', show);
      panel.hidden = !show;
    });

    if (syncMode) {
      if (tabName === 'orbit' && settings.mode !== 'orbit') {
        if (camReady) stopCamera();
        patchSettings({ mode: 'orbit' });
      } else if (tabName === 'head' && settings.mode !== 'track') {
        patchSettings({ mode: 'track' });
      } else if (tabName === 'drag' && settings.mode !== 'manual') {
        if (camReady) stopCamera();
        patchSettings({ mode: 'manual' });
      }
    }
  }

  navTabs.forEach((btn) => {
    btn.addEventListener('click', () => selectTab(btn.dataset.tab));
    btn.addEventListener('keydown', (e) => {
      const idx = TAB_ORDER.indexOf(btn.dataset.tab);
      let nextIdx = -1;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % TAB_ORDER.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + TAB_ORDER.length) % TAB_ORDER.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = TAB_ORDER.length - 1;

      if (nextIdx >= 0) {
        e.preventDefault();
        const nextTab = TAB_ORDER[nextIdx];
        selectTab(nextTab);
        navTabs[nextIdx].focus();
      }
    });
  });

  // ---------- EVENTS ----------
  btnDismissHint.addEventListener('click', () => {
    headphonesBanner.style.display = 'none';
    chrome.runtime.sendMessage({ type: 'DISMISS_HEADPHONES_HINT' }).catch(() => {});
  });

  btnMasterSwitch.addEventListener('click', () => {
    const nextEnabled = !settings.enabled;
    patchSettings({ enabled: nextEnabled }, { clearPreset: false });
    setStatus(nextEnabled ? 'Spatial audio active.' : 'Spatial audio bypassed.', nextEnabled ? 'ok' : null);
  });

  btnSpatializeTab.addEventListener('click', async () => {
    const isCapturing = Boolean(activeSource && activeSource.type === 'tabCapture');
    if (isCapturing) {
      await chrome.runtime.sendMessage({ type: 'STOP_ACTIVE_SOURCE' });
      setStatus('Stopped tab spatialization.', null);
      return;
    }

    setStatus('Capturing active tab audio...', null);
    const res = await chrome.runtime.sendMessage({ type: 'SPATIALIZE_ACTIVE_TAB' });
    if (!res || !res.ok) {
      setStatus((res && res.error) || 'Could not spatialize tab.', 'bad', 'Retry', () => btnSpatializeTab.click());
      return;
    }
    activeSource = res.activeSource;
    renderHero();
    setStatus(`Spatializing: ${activeSource.title}`, 'ok');
  });

  // Orbit controls
  dimButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      patchSettings({ orbitType: btn.dataset.dim });
    });
  });
  speedSlider.addEventListener('input', () => patchSettings({ speed: parseFloat(speedSlider.value) }));
  widthSlider.addEventListener('input', () => patchSettings({ width: parseFloat(widthSlider.value) }));
  btnDirection.addEventListener('click', () => {
    patchSettings({ direction: settings.direction === -1 ? 1 : -1 });
  });

  // Head controls
  btnCameraSwitch.addEventListener('click', () => {
    if (camReady) {
      stopCamera();
      setStatus('Camera stopped.', null);
    } else {
      startCameraFlow();
    }
  });
  btnRecenter.addEventListener('click', () => {
    baselineYaw = lastRawYaw;
    baselinePitch = lastRawPitch;
    filteredHead = { yaw: 0, pitch: 0 };
    setStatus('Head tracking recentered.', 'ok');
  });
  sensSlider.addEventListener('input', () => patchSettings({ sensitivity: parseFloat(sensSlider.value) }));
  smoothingSlider.addEventListener('input', () => patchSettings({ headSmoothing: parseFloat(smoothingSlider.value) }));
  deadZoneSlider.addEventListener('input', () => patchSettings({ headDeadZone: parseFloat(deadZoneSlider.value) }));
  btnInvertX.addEventListener('click', () => patchSettings({ invertX: !settings.invertX }));
  btnInvertY.addEventListener('click', () => patchSettings({ invertY: !settings.invertY }));

  // Drag controls
  heightSlider.addEventListener('input', () => {
    const h = parseFloat(heightSlider.value);
    patchSettings({
      dragHeight: h,
      target: { x: settings.target.x, y: h, z: settings.target.z }
    });
  });

  // Sound controls
  spaceSlider.addEventListener('input', () => patchSettings({ space: parseFloat(spaceSlider.value) }));
  depthSlider.addEventListener('input', () => patchSettings({ depth: parseFloat(depthSlider.value) }));
  brightnessSlider.addEventListener('input', () => patchSettings({ brightness: parseFloat(brightnessSlider.value) }));
  volumeSlider.addEventListener('input', () => patchSettings({ volume: parseFloat(volumeSlider.value) }));
  btnTestSound.addEventListener('click', async () => {
    const res = await chrome.runtime.sendMessage({ type: 'TOGGLE_TEST_SOUND' });
    if (!res || !res.ok) {
      setStatus((res && res.error) || 'Failed to toggle test sound.', 'bad');
      return;
    }
    testSoundActive = Boolean(res.active);
    renderSoundButton();
    renderHero();
    setStatus(testSoundActive ? 'Playing pink noise test loop.' : 'Test sound stopped.', testSoundActive ? 'ok' : null);
  });

  // Hold to compare
  function beginCompare() {
    if (compareSavedEnabled !== null) return;
    compareSavedEnabled = settings.enabled;
    btnHoldCompare.classList.add('comparing');
    if (settings.enabled) {
      patchSettings({ enabled: false }, { clearPreset: false });
      setStatus('Comparing bypassed stereo...', null);
    }
  }

  function endCompare() {
    if (compareSavedEnabled === null) return;
    const restore = compareSavedEnabled;
    compareSavedEnabled = null;
    btnHoldCompare.classList.remove('comparing');
    if (settings.enabled !== restore) {
      patchSettings({ enabled: restore }, { clearPreset: false });
      setStatus(restore ? 'Spatial audio restored.' : 'Spatial audio bypassed.', restore ? 'ok' : null);
    }
  }

  btnHoldCompare.addEventListener('pointerdown', beginCompare);
  window.addEventListener('pointerup', endCompare);
  window.addEventListener('pointercancel', endCompare);
  btnHoldCompare.addEventListener('pointerleave', endCompare);
  btnHoldCompare.addEventListener('keydown', (e) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      beginCompare();
    }
  });
  btnHoldCompare.addEventListener('keyup', (e) => {
    if (e.key === ' ' || e.key === 'Enter') endCompare();
  });
  window.addEventListener('blur', endCompare);

  // ---------- SONAR MANUAL DRAG ----------
  function handleManualPoint(clientX, clientY) {
    const rect = sonarWrap.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const r = rect.width / 2;
    const width = settings.width || 3;

    const x = Math.max(-1, Math.min(1, (clientX - cx) / r)) * width;
    const z = -(Math.max(-1, Math.min(1, -(clientY - cy) / r)) * width);
    const y = Number.isFinite(settings.dragHeight) ? settings.dragHeight : 0;

    patchSettings(
      { mode: 'manual', target: { x, y, z } },
      { immediate: false, clearPreset: false }
    );
  }

  let dragging = false;
  sonarWrap.addEventListener('pointerdown', (e) => {
    if (settings.mode !== 'manual') {
      selectTab('drag');
    }
    dragging = true;
    handleManualPoint(e.clientX, e.clientY);
  });
  window.addEventListener('pointermove', (e) => {
    if (dragging && settings.mode === 'manual') handleManualPoint(e.clientX, e.clientY);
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
    if (faceapi.tf && typeof faceapi.tf.setBackend === 'function') {
      try {
        await faceapi.tf.setBackend('webgl');
      } catch (_) {
        await faceapi.tf.setBackend('cpu');
      }
      await faceapi.tf.ready();
    }
    const modelPath = new URL(chrome.runtime.getURL('models')).pathname;
    await faceapi.nets.tinyFaceDetector.loadFromUri(modelPath);
    await faceapi.nets.faceLandmark68TinyNet.loadFromUri(modelPath);
    modelsReady = true;
  }

  function stopCamera() {
    if (camStream) {
      camStream.getTracks().forEach((tr) => tr.stop());
      camStream = null;
    }
    video.srcObject = null;
    camReady = false;
    filteredHead = { yaw: 0, pitch: 0 };
    setFaceFlag('camera off');
    renderSettings();
  }

  function handleCameraPermissionGranted() {
    if (!awaitingCameraPermission) return;
    awaitingCameraPermission = false;
    setStatus('Camera allowed — starting head tracking...', null);
    setTimeout(() => {
      startCameraFlow();
    }, 250);
  }

  async function startCameraFlow() {
    setStatus('Checking camera permission...', null);
    setFaceFlag('starting...');

    if (navigator.permissions && navigator.permissions.query) {
      try {
        const perm = await navigator.permissions.query({ name: 'camera' });
        if (perm.state === 'denied') {
          setFaceFlag('blocked', 'bad');
          setStatus('Camera blocked in Chrome settings.', 'bad', 'Retry', startCameraFlow);
          renderSettings();
          return;
        }
        if (perm.state === 'prompt') {
          awaitingCameraPermission = true;
          setFaceFlag('grant access', 'bad');
          setStatus('Allow camera access in the opened tab.', null);
          chrome.tabs.create({ url: chrome.runtime.getURL('permissions.html') }).catch(() => {});
          return;
        }
      } catch (_) {}
    }

    try {
      camStream = await navigator.mediaDevices.getUserMedia({
        video: { width: 320, height: 240 },
        audio: false
      });
      video.srcObject = camStream;
      await video.play().catch(() => {});
      camReady = true;
      renderSettings();
      try {
        await loadModels();
        setStatus('Head tracking active.', 'ok');
      } catch (modelErr) {
        stopCamera();
        setStatus(`Model load failed (${formatError(modelErr, 'unknown')}).`, 'bad', 'Retry', startCameraFlow);
      }
    } catch (camErr) {
      const errName = camErr && camErr.name ? camErr.name : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        awaitingCameraPermission = true;
        setStatus('Camera permission required.', 'bad', 'Allow', () => {
          chrome.tabs.create({ url: chrome.runtime.getURL('permissions.html') }).catch(() => {});
        });
        chrome.tabs.create({ url: chrome.runtime.getURL('permissions.html') }).catch(() => {});
      } else {
        setStatus(`Camera failed (${formatError(camErr, 'unavailable')}).`, 'bad', 'Retry', startCameraFlow);
      }
      renderSettings();
    }
  }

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
    if (settings.mode === 'track' && camReady && modelsReady && video.readyState >= 2 && video.videoWidth > 0) {
      try {
        const det = await faceapi
          .detectSingleFace(
            video,
            new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.35 })
          )
          .withFaceLandmarks(true);

        if (det) {
          setFaceFlag('locked', 'ok');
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
              deadZone: settings.headDeadZone,
              smoothing: settings.headSmoothing,
              sensitivity: settings.sensitivity,
              invertX: settings.invertX,
              invertY: settings.invertY
            }
          );
          filteredHead = { yaw: filtered.yaw, pitch: filtered.pitch };
          patchSettings(
            { target: { x: filtered.x, y: filtered.y, z: filtered.z } },
            { immediate: false, clearPreset: false }
          );
        } else {
          setFaceFlag('no face', 'bad');
        }
      } catch (_) {}
    }
    requestAnimationFrame(detectLoop);
  }
  detectLoop();

  // ---------- RADAR RENDER LOOP ----------
  function renderLoop() {
    const now = performance.now();
    const dt = Math.max(0.001, Math.min((now - lastRenderMs) / 1000, 0.25));
    lastRenderMs = now;
    clockT += dt;

    const remoteDrivenOrbit =
      settings.mode === 'orbit' &&
      ((activeSource && activeSource.type === 'tabCapture') || testSoundActive) &&
      remoteTelemetry &&
      remoteTelemetry.position;

    if (remoteDrivenOrbit) {
      smX = remoteTelemetry.position.x;
      smY = remoteTelemetry.position.y;
      smZ = remoteTelemetry.position.z;
    } else {
      let target = settings.target || { x: 0, y: 0, z: -2 };
      if (settings.mode === 'orbit' && MathLib) {
        target = MathLib.computeOrbitTarget(
          clockT,
          settings.orbitType,
          settings.width,
          settings.speed,
          settings.direction
        );
      }

      if (MathLib) {
        const next = MathLib.smoothPosition({ x: smX, y: smY, z: smZ }, target, dt);
        smX = next.x;
        smY = next.y;
        smZ = next.z;
      } else {
        smX = target.x;
        smY = target.y;
        smZ = target.z;
      }
    }

    const level = remoteTelemetry && Number.isFinite(remoteTelemetry.level) ? remoteTelemetry.level : 0;
    document.documentElement.style.setProperty('--audio-level', level.toFixed(3));
    updateSonarDot(smX, smY, smZ);
    requestAnimationFrame(renderLoop);
  }
  requestAnimationFrame(renderLoop);

  function updateSonarDot(x, y, z) {
    const mapScale = 14;
    let cx = 100 + x * mapScale;
    let cy = 100 + z * mapScale;
    cx = Math.max(10, Math.min(190, cx));
    cy = Math.max(10, Math.min(190, cy));

    dot.setAttribute('cx', cx);
    dot.setAttribute('cy', cy);
    trail.setAttribute('cx', cx);
    trail.setAttribute('cy', cy);

    const dotSize = Math.max(3, Math.min(13, 6 - z * 0.9));
    dot.setAttribute('r', dotSize);
    trail.setAttribute('r', dotSize * 2);

    const yEffect = Math.abs(y);
    trail.style.opacity = String(Math.max(0.06, 0.25 - yEffect * 0.02));
  }

  // ---------- INIT ----------
  async function init() {
    connectPort();
    try {
      const res = await chrome.runtime.sendMessage({ type: 'GET_INIT_STATE' });
      if (res && res.ok) {
        if (res.settings) {
          settings = {
            ...settings,
            ...res.settings,
            target: { ...settings.target, ...(res.settings.target || {}) }
          };
        }
        if (Array.isArray(res.userPresets)) userPresets = res.userPresets;
        headphonesBanner.style.display = res.headphonesHintDismissed ? 'none' : 'flex';
        currentActiveTab = res.activeTab || null;
        activeSource = res.activeSource || null;
        testSoundActive = Boolean(res.testSoundActive);

        const initialTab =
          settings.mode === 'track' ? 'head' : settings.mode === 'manual' ? 'drag' : 'orbit';
        selectTab(initialTab, { syncMode: false });
        renderSettings();
        renderHero();
        renderSoundButton();
      }
    } catch (_) {}
  }

  init();
})();
