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

  const CALIBRATION_STEPS = [
    { key: 'center', title: 'Step 1/5 — Center', hint: 'Look straight at your screen, then click Capture.' },
    { key: 'left', title: 'Step 2/5 — Left', hint: 'Turn your head comfortably left, then click Capture.' },
    { key: 'right', title: 'Step 3/5 — Right', hint: 'Turn your head comfortably right, then click Capture.' },
    { key: 'up', title: 'Step 4/5 — Up', hint: 'Tilt your head comfortably up, then click Capture.' },
    { key: 'down', title: 'Step 5/5 — Down', hint: 'Tilt your head comfortably down, then click Capture.' }
  ];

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
    calibration: null,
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
  let headTrackingActive = false;
  let remoteTelemetry = null;
  let compareSavedEnabled = null;

  // Calibration runtime state
  let calibrationStepIdx = -1;
  let calibrationSamples = {};
  let recentHeadFrames = [];

  // Local radar state
  let clockT = 0;
  let lastRenderMs = performance.now();
  let smX = 0;
  let smY = 0;
  let smZ = -2;
  let lastTargetPushMs = 0;

  // DOM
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
  const camPreviewImg = document.getElementById('camPreviewImg');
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

  // Orbit
  const dimButtons = Array.from(document.querySelectorAll('[data-dim]'));
  const orbitHint = document.getElementById('orbitHint');
  const speedSlider = document.getElementById('speedSlider');
  const speedVal = document.getElementById('speedVal');
  const widthSlider = document.getElementById('widthSlider');
  const widthVal = document.getElementById('widthVal');
  const btnDirection = document.getElementById('btnDirection');

  // Head + Calibration
  const btnCameraSwitch = document.getElementById('btnCameraSwitch');
  const cameraSwitchLabel = document.getElementById('cameraSwitchLabel');
  const btnCalibrate = document.getElementById('btnCalibrate');
  const btnRecenter = document.getElementById('btnRecenter');
  const calibrationCard = document.getElementById('calibrationCard');
  const calStepTitle = document.getElementById('calStepTitle');
  const calInstruction = document.getElementById('calInstruction');
  const calDots = Array.from(document.querySelectorAll('#calDots .cal-dot'));
  const btnCalCapture = document.getElementById('btnCalCapture');
  const btnCalCancel = document.getElementById('btnCalCancel');
  const sensSlider = document.getElementById('sensSlider');
  const sensVal = document.getElementById('sensVal');
  const smoothingSlider = document.getElementById('smoothingSlider');
  const smoothingVal = document.getElementById('smoothingVal');
  const deadZoneSlider = document.getElementById('deadZoneSlider');
  const deadZoneVal = document.getElementById('deadZoneVal');
  const btnInvertX = document.getElementById('btnInvertX');
  const btnInvertY = document.getElementById('btnInvertY');
  const btnResetCal = document.getElementById('btnResetCal');

  // Drag
  const heightSlider = document.getElementById('heightSlider');
  const heightVal = document.getElementById('heightVal');

  // Sound
  const spaceSlider = document.getElementById('spaceSlider');
  const spaceVal = document.getElementById('spaceVal');
  const depthSlider = document.getElementById('depthSlider');
  const depthVal = document.getElementById('depthVal');
  const brightnessSlider = document.getElementById('brightnessSlider');
  const brightnessVal = document.getElementById('brightnessVal');
  const volumeSlider = document.getElementById('volumeSlider');
  const volumeVal = document.getElementById('volumeVal');
  const btnTestSound = document.getElementById('btnTestSound');

  // Footer
  const btnHoldCompare = document.getElementById('btnHoldCompare');
  const btnShortcuts = document.getElementById('btnShortcuts');
  const presetsRow = document.getElementById('presetsRow');

  // Port messaging
  let port = null;
  function connectPort() {
    try {
      port = chrome.runtime.connect({ name: 'locotunes-popup' });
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
      if (!activeSource && !testSoundActive && !headTrackingActive) remoteTelemetry = null;
      renderHero();
    } else if (msg.type === 'TEST_SOUND_CHANGED') {
      testSoundActive = Boolean(msg.active);
      if (!testSoundActive && !activeSource && !headTrackingActive) remoteTelemetry = null;
      renderSoundButton();
      renderHero();
    } else if (msg.type === 'HEAD_TRACKING_CHANGED') {
      headTrackingActive = Boolean(msg.active);
      if (!headTrackingActive) cancelCalibration();
      renderSettings();
    } else if (msg.type === 'SETTINGS_UPDATED' && msg.settings) {
      settings = { ...settings, ...msg.settings, target: { ...settings.target, ...(msg.settings.target || {}) } };
      renderSettings();
    } else if (msg.type === 'REMOTE_TELEMETRY') {
      remoteTelemetry = msg.payload || null;
      if (remoteTelemetry) {
        if (typeof remoteTelemetry.testSoundActive === 'boolean' && remoteTelemetry.testSoundActive !== testSoundActive) {
          testSoundActive = remoteTelemetry.testSoundActive;
          renderSoundButton();
        }
        if (remoteTelemetry.headState) {
          const hs = remoteTelemetry.headState;
          if (hs.camReady !== headTrackingActive) {
            headTrackingActive = Boolean(hs.camReady);
            renderSettings();
          }
          if (hs.previewDataUrl) {
            camPreviewImg.src = hs.previewDataUrl;
          }
          if (hs.camReady) {
            setFaceFlag(hs.faceLocked ? 'locked' : 'no face', hs.faceLocked ? 'ok' : 'bad');
            if (hs.faceLocked && Number.isFinite(hs.rawYaw) && Number.isFinite(hs.rawPitch)) {
              recentHeadFrames.push({ yaw: hs.rawYaw, pitch: hs.rawPitch });
              if (recentHeadFrames.length > 8) recentHeadFrames.shift();
            }
          }
        }
      }
    }
  }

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
    const enabled = Boolean(settings.enabled);
    btnMasterSwitch.setAttribute('aria-checked', String(enabled));
    masterSwitchLabel.textContent = enabled ? 'On' : 'Off';

    Object.entries(modeDots).forEach(([modeKey, dotEl]) => {
      if (dotEl) dotEl.classList.toggle('active', settings.mode === modeKey);
    });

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

    btnCameraSwitch.setAttribute('aria-checked', String(headTrackingActive));
    cameraSwitchLabel.textContent = headTrackingActive ? 'On' : 'Off';
    camBadge.style.display = headTrackingActive ? 'block' : 'none';
    faceFlag.style.display = headTrackingActive ? 'block' : 'none';
    btnCalibrate.disabled = !headTrackingActive;
    btnRecenter.disabled = !headTrackingActive;

    const isCalibrated = Boolean(settings.calibration && Number.isFinite(settings.calibration.leftSpan));
    btnCalibrate.textContent = isCalibrated ? 'Calibrated ✓' : 'Calibrate';
    btnCalibrate.classList.toggle('active-teal', isCalibrated);
    btnResetCal.disabled = !isCalibrated;

    sensSlider.value = String(settings.sensitivity);
    sensVal.textContent = Number(settings.sensitivity).toFixed(1) + 'x';
    smoothingSlider.value = String(settings.headSmoothing);
    smoothingVal.textContent = Number(settings.headSmoothing).toFixed(2);
    deadZoneSlider.value = String(settings.headDeadZone);
    deadZoneVal.textContent = Number(settings.headDeadZone).toFixed(3);
    btnInvertX.setAttribute('aria-pressed', String(Boolean(settings.invertX)));
    btnInvertY.setAttribute('aria-pressed', String(Boolean(settings.invertY)));

    heightSlider.value = String(settings.dragHeight);
    heightVal.textContent = Number(settings.dragHeight).toFixed(1);

    spaceSlider.value = String(settings.space);
    spaceVal.textContent = Math.round(settings.space * 100) + '%';
    depthSlider.value = String(settings.depth);
    depthVal.textContent = Math.round(settings.depth * 100) + '%';
    brightnessSlider.value = String(settings.brightness);
    brightnessVal.textContent = Math.round(settings.brightness * 100) + '%';
    volumeSlider.value = String(settings.volume);
    volumeVal.textContent = Math.round(settings.volume * 100) + '%';

    renderCalibrationCard();
    renderPresets();
  }

  function renderCalibrationCard() {
    if (calibrationStepIdx < 0 || calibrationStepIdx >= CALIBRATION_STEPS.length || !headTrackingActive) {
      calibrationCard.style.display = 'none';
      return;
    }
    const step = CALIBRATION_STEPS[calibrationStepIdx];
    calibrationCard.style.display = 'flex';
    calStepTitle.textContent = step.title;
    calInstruction.textContent = step.hint;
    calDots.forEach((dotEl, i) => {
      dotEl.classList.toggle('done', i < calibrationStepIdx);
      dotEl.classList.toggle('active', i === calibrationStepIdx);
    });
    btnCalCapture.textContent = calibrationStepIdx === CALIBRATION_STEPS.length - 1 ? 'Finish' : 'Capture';
  }

  function startCalibration() {
    if (!headTrackingActive) return;
    calibrationStepIdx = 0;
    calibrationSamples = {};
    renderCalibrationCard();
    setStatus('Calibration started — follow the 5 steps.', null);
  }

  function cancelCalibration() {
    if (calibrationStepIdx === -1) return;
    calibrationStepIdx = -1;
    calibrationSamples = {};
    renderCalibrationCard();
  }

  function captureCalibrationStep() {
    if (calibrationStepIdx < 0 || !headTrackingActive) return;
    const hs = remoteTelemetry && remoteTelemetry.headState;
    if ((!hs || !hs.faceLocked) && recentHeadFrames.length === 0) {
      setStatus('Center your face in the camera first.', 'bad');
      return;
    }

    let avgYaw = hs && Number.isFinite(hs.rawYaw) ? hs.rawYaw : 0;
    let avgPitch = hs && Number.isFinite(hs.rawPitch) ? hs.rawPitch : 0;
    if (recentHeadFrames.length > 0) {
      avgYaw = recentHeadFrames.reduce((acc, f) => acc + f.yaw, 0) / recentHeadFrames.length;
      avgPitch = recentHeadFrames.reduce((acc, f) => acc + f.pitch, 0) / recentHeadFrames.length;
    }

    const step = CALIBRATION_STEPS[calibrationStepIdx];
    calibrationSamples[step.key] = { yaw: avgYaw, pitch: avgPitch };
    recentHeadFrames = [];

    if (calibrationStepIdx < CALIBRATION_STEPS.length - 1) {
      calibrationStepIdx++;
      renderCalibrationCard();
    } else {
      const profile = MathLib.computeCalibrationProfile(calibrationSamples);
      calibrationStepIdx = -1;
      calibrationSamples = {};
      patchSettings({ calibration: profile });
      setStatus('Head tracking calibrated.', 'ok');
    }
  }

  function renderHero() {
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

    if (isAnyCapturing) {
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

    chrome.runtime
      .sendMessage({ type: 'SET_PREVIEW_ENABLED', enabled: tabName === 'head' })
      .catch(() => {});

    if (syncMode) {
      if (tabName === 'orbit' && settings.mode !== 'orbit') {
        cancelCalibration();
        patchSettings({ mode: 'orbit' });
      } else if (tabName === 'head' && settings.mode !== 'track') {
        patchSettings({ mode: 'track' });
      } else if (tabName === 'drag' && settings.mode !== 'manual') {
        cancelCalibration();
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

  // Orbit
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

  // Head + Offscreen camera control
  async function startCameraFlow() {
    setStatus('Checking camera permission...', null);

    if (navigator.permissions && navigator.permissions.query) {
      try {
        const perm = await navigator.permissions.query({ name: 'camera' });
        if (perm.state === 'denied') {
          setStatus('Camera blocked in Chrome settings.', 'bad', 'Retry', startCameraFlow);
          return;
        }
        if (perm.state === 'prompt') {
          setStatus('Allow camera access in the opened tab.', null);
          chrome.runtime.sendMessage({ type: 'OPEN_CAMERA_PERMISSION' }).catch(() => {});
          return;
        }
      } catch (_) {}
    }

    setStatus('Starting offscreen head tracking...', null);
    const res = await chrome.runtime.sendMessage({
      type: 'START_HEAD_TRACKING',
      previewEnabled: activeTabName === 'head'
    });

    if (!res || !res.ok) {
      if (res && res.needsPermission) {
        setStatus('Camera permission required.', 'bad', 'Allow', () => {
          chrome.runtime.sendMessage({ type: 'OPEN_CAMERA_PERMISSION' }).catch(() => {});
        });
        chrome.runtime.sendMessage({ type: 'OPEN_CAMERA_PERMISSION' }).catch(() => {});
      } else {
        setStatus((res && res.error) || 'Camera start failed.', 'bad', 'Retry', startCameraFlow);
      }
      return;
    }

    headTrackingActive = true;
    renderSettings();
    setStatus(
      settings.calibration ? 'Head tracking active (calibrated).' : 'Head tracking active — try Calibrate.',
      'ok'
    );
  }

  btnCameraSwitch.addEventListener('click', async () => {
    if (headTrackingActive) {
      cancelCalibration();
      await chrome.runtime.sendMessage({ type: 'STOP_HEAD_TRACKING' }).catch(() => {});
      headTrackingActive = false;
      renderSettings();
      setStatus('Camera stopped.', null);
    } else {
      startCameraFlow();
    }
  });

  btnCalibrate.addEventListener('click', startCalibration);
  btnCalCapture.addEventListener('click', captureCalibrationStep);
  btnCalCancel.addEventListener('click', cancelCalibration);
  btnResetCal.addEventListener('click', () => {
    cancelCalibration();
    patchSettings({ calibration: null });
    setStatus('Calibration reset.', null);
  });

  btnRecenter.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'RECENTER_HEAD' }).catch(() => {});
    setStatus('Head tracking recentered.', 'ok');
  });

  sensSlider.addEventListener('input', () => patchSettings({ sensitivity: parseFloat(sensSlider.value) }));
  smoothingSlider.addEventListener('input', () => patchSettings({ headSmoothing: parseFloat(smoothingSlider.value) }));
  deadZoneSlider.addEventListener('input', () => patchSettings({ headDeadZone: parseFloat(deadZoneSlider.value) }));
  btnInvertX.addEventListener('click', () => patchSettings({ invertX: !settings.invertX }));
  btnInvertY.addEventListener('click', () => patchSettings({ invertY: !settings.invertY }));

  // Drag
  heightSlider.addEventListener('input', () => {
    const h = parseFloat(heightSlider.value);
    patchSettings({
      dragHeight: h,
      target: { x: settings.target.x, y: h, z: settings.target.z }
    });
  });

  // Sound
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

  // Footer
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

  btnShortcuts.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'OPEN_SHORTCUTS_PAGE' }).catch(() => {});
  });

  // ---------- SONAR DRAG ----------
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

  // ---------- RADAR RENDER LOOP ----------
  function renderLoop() {
    const now = performance.now();
    const dt = Math.max(0.001, Math.min((now - lastRenderMs) / 1000, 0.25));
    lastRenderMs = now;
    clockT += dt;

    const remoteDriven =
      ((activeSource && activeSource.type === 'tabCapture') || testSoundActive || headTrackingActive) &&
      remoteTelemetry &&
      remoteTelemetry.position;

    if (remoteDriven) {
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
        headTrackingActive = Boolean(res.headTrackingActive);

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
