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
    '2d': 'Left and right stereo sweep.',
    '4d': 'Horizontal circle with breathing depth.',
    '8d': 'Full sphere: pan, height and depth.'
  };

  const CALIBRATION_STEPS = [
    { key: 'center', title: 'Step 1/5 — Center', hint: 'Look straight (or drag sonar), then Capture.' },
    { key: 'left', title: 'Step 2/5 — Left', hint: 'Turn left (or drag sonar), then Capture.' },
    { key: 'right', title: 'Step 3/5 — Right', hint: 'Turn right (or drag sonar), then Capture.' },
    { key: 'up', title: 'Step 4/5 — Up', hint: 'Tilt up (or drag sonar), then Capture.' },
    { key: 'down', title: 'Step 5/5 — Down', hint: 'Tilt down (or drag sonar), then Capture.' }
  ];

  const TAB_ORDER = ['orbit', 'head', 'drag', 'sound'];

  const urlParams = new URLSearchParams(location.search);
  const isSidePanelView = urlParams.get('view') === 'sidepanel';
  let debugEnabled = false;
  try {
    debugEnabled = urlParams.get('debug') === '1' || localStorage.getItem('locotunes_debug') === '1';
  } catch (_) {}
  if (isSidePanelView) {
    document.documentElement.classList.add('is-sidepanel');
    document.body.classList.add('is-sidepanel');
  }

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
    warmth: 0.5,
    volume: 1,
    target: { x: 0, y: 0, z: -2 }
  };

  let activeTabName = 'orbit';
  let userPresets = [];
  let activePresetId = 'headphone-demo';
  let headphonesHintDismissed = false;
  let currentActiveTab = null;
  let activeSource = null;
  let testSoundActive = false;
  let headTrackingActive = false;
  let headBackend = null;
  let faceLocked = false;
  let remoteTelemetry = null;
  let compareSavedEnabled = null;
  let errorState = null;

  // Calibration runtime state
  let calibrationStepIdx = -1;
  let calibrationSamples = {};
  let recentHeadFrames = [];
  let calibrationDragPose = null;

  function isCalibrating() {
    return calibrationStepIdx >= 0 && calibrationStepIdx < CALIBRATION_STEPS.length && headTrackingActive;
  }

  // Local radar state
  let clockT = 0;
  let lastRenderMs = performance.now();
  let smX = 0;
  let smY = 0;
  let smZ = -2;
  let lastTargetPushMs = 0;

  // DOM
  const btnMasterSwitch = document.getElementById('btnMasterSwitch');
  const btnHeaderMenu = document.getElementById('btnHeaderMenu');
  const headerMenu = document.getElementById('headerMenu');
  const menuShortcuts = document.getElementById('menuShortcuts');
  const menuSidePanel = document.getElementById('menuSidePanel');

  const activeTabIcon = document.getElementById('activeTabIcon');
  const activeTabTitle = document.getElementById('activeTabTitle');
  const sonarWrap = document.getElementById('sonarWrap');
  const dot = document.getElementById('dot');
  const trail = document.getElementById('trail');
  const btnSpatializeTab = document.getElementById('btnSpatializeTab');
  const led = document.getElementById('led');
  const statusText = document.getElementById('statusText');
  const btnStatusAction = document.getElementById('btnStatusAction');
  const firstRunHint = document.getElementById('firstRunHint');
  const debugReadout = document.getElementById('debugReadout');
  const xValEl = document.getElementById('xVal');
  const yValEl = document.getElementById('yVal');
  const zValEl = document.getElementById('zVal');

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
  const dirButtons = Array.from(document.querySelectorAll('[data-dir]'));

  // Head
  const faceChip = document.getElementById('faceChip');
  const btnCameraSwitch = document.getElementById('btnCameraSwitch');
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
  const btnCenterDrag = document.getElementById('btnCenterDrag');

  // Sound
  const spaceSlider = document.getElementById('spaceSlider');
  const spaceVal = document.getElementById('spaceVal');
  const depthSlider = document.getElementById('depthSlider');
  const depthVal = document.getElementById('depthVal');
  const volumeSlider = document.getElementById('volumeSlider');
  const volumeVal = document.getElementById('volumeVal');
  const brightnessSlider = document.getElementById('brightnessSlider');
  const brightnessVal = document.getElementById('brightnessVal');
  const warmthSlider = document.getElementById('warmthSlider');
  const warmthVal = document.getElementById('warmthVal');
  const btnTestSound = document.getElementById('btnTestSound');

  // Footer
  const btnHoldCompare = document.getElementById('btnHoldCompare');
  const btnPresetDropdown = document.getElementById('btnPresetDropdown');
  const presetDropdownLabel = document.getElementById('presetDropdownLabel');
  const presetPopover = document.getElementById('presetPopover');

  debugReadout.hidden = !debugEnabled;
  if (isSidePanelView) {
    menuSidePanel.hidden = true;
  }

  function updateRangeFill(slider) {
    if (!slider) return;
    const min = parseFloat(slider.min) || 0;
    const max = parseFloat(slider.max) || 100;
    const val = parseFloat(slider.value) || 0;
    const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
    slider.style.setProperty('--pct', `${Math.max(0, Math.min(100, pct))}%`);
  }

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
      if (activeSource) {
        errorState = null;
        headphonesHintDismissed = true;
      }
      if (!activeSource && !testSoundActive && !headTrackingActive) remoteTelemetry = null;
      renderHero();
    } else if (msg.type === 'TEST_SOUND_CHANGED') {
      testSoundActive = Boolean(msg.active);
      if (testSoundActive) errorState = null;
      if (!testSoundActive && !activeSource && !headTrackingActive) remoteTelemetry = null;
      renderSoundButton();
      renderHero();
    } else if (msg.type === 'HEAD_TRACKING_CHANGED') {
      headTrackingActive = Boolean(msg.active);
      headBackend = msg.backend || null;
      if (!headTrackingActive) {
        faceLocked = false;
        cancelCalibration();
      } else {
        errorState = null;
      }
      renderSettings();
      renderStatus();
    } else if (msg.type === 'SETTINGS_UPDATED' && msg.settings) {
      settings = { ...settings, ...msg.settings, target: { ...settings.target, ...(msg.settings.target || {}) } };
      renderSettings();
      renderStatus();
    } else if (msg.type === 'REMOTE_TELEMETRY') {
      remoteTelemetry = msg.payload || null;
      if (remoteTelemetry) {
        if (typeof remoteTelemetry.testSoundActive === 'boolean' && remoteTelemetry.testSoundActive !== testSoundActive) {
          testSoundActive = remoteTelemetry.testSoundActive;
          renderSoundButton();
          renderStatus();
        }
        if (remoteTelemetry.headState) {
          const hs = remoteTelemetry.headState;
          let changed = false;
          if (Boolean(hs.camReady) !== headTrackingActive) {
            headTrackingActive = Boolean(hs.camReady);
            changed = true;
          }
          if (hs.backend && hs.backend !== headBackend) {
            headBackend = hs.backend;
            changed = true;
          }
          if (Boolean(hs.faceLocked) !== faceLocked) {
            faceLocked = Boolean(hs.faceLocked);
            changed = true;
          }
          if (hs.camReady && hs.faceLocked && Number.isFinite(hs.rawYaw) && Number.isFinite(hs.rawPitch)) {
            const nowMs = performance.now();
            recentHeadFrames.push({ yaw: hs.rawYaw, pitch: hs.rawPitch, ts: nowMs });
            recentHeadFrames = recentHeadFrames.filter((f) => nowMs - f.ts <= 1500);
            if (recentHeadFrames.length > 8) recentHeadFrames.shift();
          }
          if (changed) {
            renderHeadStatus();
            renderStatus();
          }
        }
      }
    }
  }

  function clearError() {
    errorState = null;
  }

  function setError(message, actionLabel, actionCb) {
    errorState = { message, actionLabel, actionCb };
    renderStatus();
  }

  function renderStatus() {
    if (errorState) {
      statusText.textContent = errorState.message;
      led.className = 'dot-led bad';
      if (errorState.actionLabel && typeof errorState.actionCb === 'function') {
        btnStatusAction.textContent = errorState.actionLabel;
        btnStatusAction.onclick = errorState.actionCb;
        btnStatusAction.hidden = false;
      } else {
        btnStatusAction.hidden = true;
        btnStatusAction.onclick = null;
      }
      return;
    }

    btnStatusAction.hidden = true;
    btnStatusAction.onclick = null;

    if (activeSource && activeSource.type === 'tabCapture') {
      const title = activeSource.title || 'Tab';
      statusText.textContent = settings.enabled ? `Spatializing "${title}"` : `Bypassed "${title}"`;
      led.className = settings.enabled ? 'dot-led ok' : 'dot-led';
      return;
    }

    if (testSoundActive) {
      statusText.textContent = settings.enabled ? 'Test sound' : 'Test sound (Bypassed)';
      led.className = settings.enabled ? 'dot-led ok' : 'dot-led';
      return;
    }

    if (headTrackingActive) {
      statusText.textContent =
        headBackend === 'cpu' ? 'Camera tracking (CPU fallback)' : 'Camera tracking';
      led.className = 'dot-led ok';
      return;
    }

    statusText.textContent = 'Idle';
    led.className = 'dot-led';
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
    renderStatus();

    const now = performance.now();
    if (!immediate && now - lastTargetPushMs < 33) return;
    lastTargetPushMs = now;

    chrome.runtime
      .sendMessage({
        type: 'UPDATE_CONFIG_DIFF',
        diff,
        activePresetId: clearPreset ? null : activePresetId
      })
      .catch(() => {});
  }

  function renderHeadStatus() {
    btnCameraSwitch.setAttribute('aria-checked', String(headTrackingActive));
    btnCalibrate.disabled = !headTrackingActive;
    btnRecenter.disabled = !headTrackingActive;

    if (!headTrackingActive) {
      faceChip.textContent = 'Off';
      faceChip.className = 'face-chip';
    } else if (faceLocked) {
      faceChip.textContent = 'Face locked';
      faceChip.className = 'face-chip ok';
    } else {
      faceChip.textContent = 'No face';
      faceChip.className = 'face-chip bad';
    }
  }

  function renderSettings() {
    btnMasterSwitch.setAttribute('aria-checked', String(Boolean(settings.enabled)));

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
    updateRangeFill(speedSlider);

    widthSlider.value = String(settings.width);
    widthVal.textContent = Number(settings.width) + 'x';
    updateRangeFill(widthSlider);

    const dirVal = settings.direction === -1 ? -1 : 1;
    dirButtons.forEach((btn) => {
      const isActive = parseInt(btn.dataset.dir, 10) === dirVal;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-checked', String(isActive));
    });

    renderHeadStatus();

    const isCalibrated = Boolean(settings.calibration && Number.isFinite(settings.calibration.leftSpan));
    btnCalibrate.textContent = isCalibrated ? 'Calibrated ✓' : 'Calibrate';
    btnCalibrate.classList.toggle('selected-outline', isCalibrated);
    btnResetCal.disabled = !isCalibrated;

    sensSlider.value = String(settings.sensitivity);
    sensVal.textContent = Number(settings.sensitivity).toFixed(1) + 'x';
    updateRangeFill(sensSlider);

    smoothingSlider.value = String(settings.headSmoothing);
    smoothingVal.textContent = Number(settings.headSmoothing).toFixed(2);
    updateRangeFill(smoothingSlider);

    deadZoneSlider.value = String(settings.headDeadZone);
    deadZoneVal.textContent = Number(settings.headDeadZone).toFixed(3);
    updateRangeFill(deadZoneSlider);

    btnInvertX.setAttribute('aria-pressed', String(Boolean(settings.invertX)));
    btnInvertY.setAttribute('aria-pressed', String(Boolean(settings.invertY)));

    heightSlider.value = String(settings.dragHeight);
    heightVal.textContent = Number(settings.dragHeight).toFixed(1);
    updateRangeFill(heightSlider);

    spaceSlider.value = String(settings.space);
    spaceVal.textContent = Math.round(settings.space * 100) + '%';
    updateRangeFill(spaceSlider);

    depthSlider.value = String(settings.depth);
    depthVal.textContent = Math.round(settings.depth * 100) + '%';
    updateRangeFill(depthSlider);

    volumeSlider.value = String(settings.volume);
    volumeVal.textContent = Math.round(settings.volume * 100) + '%';
    updateRangeFill(volumeSlider);

    brightnessSlider.value = String(settings.brightness);
    brightnessVal.textContent = Math.round(settings.brightness * 100) + '%';
    updateRangeFill(brightnessSlider);

    warmthSlider.value = String(settings.warmth);
    warmthVal.textContent = Math.round(settings.warmth * 100) + '%';
    updateRangeFill(warmthSlider);

    renderCalibrationCard();
    renderPresets();
  }

  function renderCalibrationCard() {
    if (calibrationStepIdx < 0 || calibrationStepIdx >= CALIBRATION_STEPS.length || !headTrackingActive) {
      calibrationCard.hidden = true;
      return;
    }
    const step = CALIBRATION_STEPS[calibrationStepIdx];
    calibrationCard.hidden = false;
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
    calibrationDragPose = null;
    clearError();
    renderStatus();
    renderCalibrationCard();
  }

  function cancelCalibration() {
    if (calibrationStepIdx === -1) return;
    calibrationStepIdx = -1;
    calibrationSamples = {};
    calibrationDragPose = null;
    renderCalibrationCard();
  }

  function captureCalibrationStep() {
    if (!isCalibrating()) return;
    const hs = remoteTelemetry && remoteTelemetry.headState;
    const nowMs = performance.now();
    const freshFrames = recentHeadFrames.filter((f) => nowMs - f.ts <= 1500);

    let sample = null;
    if (calibrationDragPose) {
      sample = { yaw: calibrationDragPose.yaw, pitch: calibrationDragPose.pitch };
    } else if (freshFrames.length > 0) {
      sample = {
        yaw: freshFrames.reduce((acc, f) => acc + f.yaw, 0) / freshFrames.length,
        pitch: freshFrames.reduce((acc, f) => acc + f.pitch, 0) / freshFrames.length
      };
    } else if (hs && hs.faceLocked && Number.isFinite(hs.rawYaw) && Number.isFinite(hs.rawPitch)) {
      sample = { yaw: hs.rawYaw, pitch: hs.rawPitch };
    }

    if (!sample) {
      setError('Center face or drag sonar first');
      return;
    }

    clearError();
    renderStatus();

    const step = CALIBRATION_STEPS[calibrationStepIdx];
    calibrationSamples[step.key] = sample;
    if (step.key === 'center') {
      chrome.runtime.sendMessage({ type: 'RECENTER_HEAD' }).catch(() => {});
    }
    calibrationDragPose = null;
    recentHeadFrames = [];

    if (calibrationStepIdx < CALIBRATION_STEPS.length - 1) {
      calibrationStepIdx++;
      renderCalibrationCard();
    } else {
      const profile = MathLib.computeCalibrationProfile(calibrationSamples);
      calibrationStepIdx = -1;
      calibrationSamples = {};
      patchSettings({ calibration: profile });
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
      btnSpatializeTab.classList.remove('is-start');
      btnSpatializeTab.classList.add('is-stop');
    } else {
      btnSpatializeTab.textContent = 'Start';
      btnSpatializeTab.classList.remove('is-stop');
      btnSpatializeTab.classList.add('is-start');
    }

    firstRunHint.hidden = Boolean(headphonesHintDismissed);
    renderStatus();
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
    const allPresets = [...BUILTIN_PRESETS, ...userPresets];
    const current = allPresets.find((p) => p.id === activePresetId);
    presetDropdownLabel.textContent = current ? current.name : 'Presets';

    presetPopover.innerHTML = '';

    allPresets.forEach((preset) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'menu-item' + (activePresetId === preset.id ? ' active' : '');
      item.setAttribute('role', 'menuitem');

      const label = document.createElement('span');
      label.textContent = preset.name;
      item.appendChild(label);

      if (!BUILTIN_PRESETS.some((b) => b.id === preset.id)) {
        const del = document.createElement('span');
        del.className = 'menu-del';
        del.textContent = '×';
        del.setAttribute('aria-label', `Delete ${preset.name}`);
        del.addEventListener('click', async (e) => {
          e.stopPropagation();
          const res = await chrome.runtime.sendMessage({ type: 'DELETE_USER_PRESET', id: preset.id });
          if (res && res.ok) {
            userPresets = res.userPresets || [];
            if (typeof res.activePresetId !== 'undefined') activePresetId = res.activePresetId;
            renderPresets();
          }
        });
        item.appendChild(del);
      }

      item.addEventListener('click', () => {
        activePresetId = preset.id;
        closeMenus();
        const v = preset.values || {};
        const nextMode = v.mode || settings.mode;
        patchSettings(v, { clearPreset: false });
        const targetTab = nextMode === 'track' ? 'head' : nextMode === 'manual' ? 'drag' : 'orbit';
        if (activeTabName !== 'sound') {
          selectTab(targetTab, { syncMode: false });
        }
      });

      presetPopover.appendChild(item);
    });

    const saveItem = document.createElement('button');
    saveItem.type = 'button';
    saveItem.className = 'menu-item save-item';
    saveItem.setAttribute('role', 'menuitem');
    saveItem.textContent = 'Save current';
    saveItem.addEventListener('click', async () => {
      closeMenus();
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
          brightness: settings.brightness,
          warmth: settings.warmth
        }
      };
      const res = await chrome.runtime.sendMessage({ type: 'SAVE_USER_PRESET', preset });
      if (res && res.ok) {
        userPresets = res.userPresets || [];
        activePresetId = preset.id;
        renderPresets();
      }
    });
    presetPopover.appendChild(saveItem);
  }

  // ---------- MENUS & POPOVERS ----------
  function closeMenus() {
    headerMenu.hidden = true;
    btnHeaderMenu.setAttribute('aria-expanded', 'false');
    presetPopover.hidden = true;
    btnPresetDropdown.setAttribute('aria-expanded', 'false');
  }

  btnHeaderMenu.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = headerMenu.hidden;
    closeMenus();
    headerMenu.hidden = !opening;
    btnHeaderMenu.setAttribute('aria-expanded', String(opening));
  });

  btnPresetDropdown.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = presetPopover.hidden;
    closeMenus();
    presetPopover.hidden = !opening;
    btnPresetDropdown.setAttribute('aria-expanded', String(opening));
  });

  document.addEventListener('click', (e) => {
    if (!headerMenu.hidden && !headerMenu.contains(e.target) && e.target !== btnHeaderMenu) {
      closeMenus();
    }
    if (!presetPopover.hidden && !presetPopover.contains(e.target) && e.target !== btnPresetDropdown) {
      closeMenus();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMenus();
  });

  menuShortcuts.addEventListener('click', () => {
    closeMenus();
    chrome.runtime.sendMessage({ type: 'OPEN_SHORTCUTS_PAGE' }).catch(() => {});
  });

  menuSidePanel.addEventListener('click', () => {
    closeMenus();
    if (chrome.sidePanel && chrome.windows && chrome.windows.getCurrent) {
      chrome.windows.getCurrent((win) => {
        if (win && win.id !== undefined) {
          chrome.sidePanel
            .open({ windowId: win.id })
            .then(() => window.close())
            .catch(() => {});
        }
      });
    }
  });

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

  // ---------- CONTROLS ----------
  btnMasterSwitch.addEventListener('click', () => {
    clearError();
    patchSettings({ enabled: !settings.enabled }, { clearPreset: false });
  });

  btnSpatializeTab.addEventListener('click', async () => {
    const isCapturing = Boolean(activeSource && activeSource.type === 'tabCapture');
    if (isCapturing) {
      clearError();
      await chrome.runtime.sendMessage({ type: 'STOP_ACTIVE_SOURCE' });
      return;
    }

    clearError();
    statusText.textContent = 'Starting capture...';
    const res = await chrome.runtime.sendMessage({ type: 'SPATIALIZE_ACTIVE_TAB' });
    if (!res || !res.ok) {
      setError((res && res.error) || 'Capture failed', 'Retry', () => btnSpatializeTab.click());
      return;
    }
    activeSource = res.activeSource;
    if (res.headphonesHintDismissed) headphonesHintDismissed = true;
    renderHero();
  });

  // Orbit
  dimButtons.forEach((btn) => {
    btn.addEventListener('click', () => patchSettings({ orbitType: btn.dataset.dim }));
  });
  speedSlider.addEventListener('input', () => patchSettings({ speed: parseFloat(speedSlider.value) }));
  widthSlider.addEventListener('input', () => patchSettings({ width: parseFloat(widthSlider.value) }));
  dirButtons.forEach((btn) => {
    btn.addEventListener('click', () => patchSettings({ direction: parseInt(btn.dataset.dir, 10) }));
  });

  // Head
  async function startCameraFlow() {
    clearError();
    statusText.textContent = 'Starting camera...';

    if (navigator.permissions && navigator.permissions.query) {
      try {
        const perm = await navigator.permissions.query({ name: 'camera' });
        if (perm.state === 'denied') {
          setError('Camera blocked in settings', 'Retry', startCameraFlow);
          return;
        }
        if (perm.state === 'prompt') {
          setError('Camera access needed', 'Allow', () => {
            chrome.runtime.sendMessage({ type: 'OPEN_CAMERA_PERMISSION' }).catch(() => {});
          });
          chrome.runtime.sendMessage({ type: 'OPEN_CAMERA_PERMISSION' }).catch(() => {});
          return;
        }
      } catch (_) {}
    }

    const res = await chrome.runtime.sendMessage({ type: 'START_HEAD_TRACKING' });
    if (!res || !res.ok) {
      if (res && res.needsPermission) {
        setError('Camera permission required', 'Allow', () => {
          chrome.runtime.sendMessage({ type: 'OPEN_CAMERA_PERMISSION' }).catch(() => {});
        });
        chrome.runtime.sendMessage({ type: 'OPEN_CAMERA_PERMISSION' }).catch(() => {});
      } else {
        setError((res && res.error) || 'Camera start failed', 'Retry', startCameraFlow);
      }
      return;
    }

    headTrackingActive = true;
    headBackend = res.backend || 'webgl';
    renderSettings();
    renderStatus();
  }

  btnCameraSwitch.addEventListener('click', async () => {
    if (headTrackingActive) {
      cancelCalibration();
      clearError();
      await chrome.runtime.sendMessage({ type: 'STOP_HEAD_TRACKING' }).catch(() => {});
      headTrackingActive = false;
      headBackend = null;
      faceLocked = false;
      renderSettings();
      renderStatus();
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
  });
  btnRecenter.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'RECENTER_HEAD' }).catch(() => {});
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

  btnCenterDrag.addEventListener('click', () => {
    patchSettings({
      dragHeight: 0,
      target: { x: 0, y: 0, z: -2 }
    });
  });

  // Sound
  spaceSlider.addEventListener('input', () => patchSettings({ space: parseFloat(spaceSlider.value) }));
  depthSlider.addEventListener('input', () => patchSettings({ depth: parseFloat(depthSlider.value) }));
  volumeSlider.addEventListener('input', () => patchSettings({ volume: parseFloat(volumeSlider.value) }));
  brightnessSlider.addEventListener('input', () => patchSettings({ brightness: parseFloat(brightnessSlider.value) }));
  warmthSlider.addEventListener('input', () => patchSettings({ warmth: parseFloat(warmthSlider.value) }));
  btnTestSound.addEventListener('click', async () => {
    clearError();
    const res = await chrome.runtime.sendMessage({ type: 'TOGGLE_TEST_SOUND' });
    if (!res || !res.ok) {
      setError((res && res.error) || 'Test sound failed');
      return;
    }
    testSoundActive = Boolean(res.active);
    renderSoundButton();
    renderHero();
  });

  // Footer: Hold to compare
  function beginCompare() {
    if (compareSavedEnabled !== null) return;
    compareSavedEnabled = settings.enabled;
    btnHoldCompare.classList.add('comparing');
    if (settings.enabled) {
      patchSettings({ enabled: false }, { clearPreset: false });
    }
  }

  function endCompare() {
    if (compareSavedEnabled === null) return;
    const restore = compareSavedEnabled;
    compareSavedEnabled = null;
    btnHoldCompare.classList.remove('comparing');
    if (settings.enabled !== restore) {
      patchSettings({ enabled: restore }, { clearPreset: false });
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

  // ---------- SONAR DRAG ----------
  function handleCalibrationDrag(clientX, clientY) {
    const rect = sonarWrap.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const r = rect.width / 2 || 1;

    const nx = Math.max(-1, Math.min(1, (clientX - cx) / r));
    const ny = Math.max(-1, Math.min(1, -(clientY - cy) / r));

    const centerYaw = calibrationSamples.center ? calibrationSamples.center.yaw : 0;
    const centerPitch = calibrationSamples.center ? calibrationSamples.center.pitch : 0;
    const yawDir = calibrationSamples.left
      ? Math.sign(centerYaw - calibrationSamples.left.yaw) || 1
      : 1;
    const pitchDir = calibrationSamples.up
      ? Math.sign(calibrationSamples.up.pitch - centerPitch) || 1
      : 1;

    calibrationDragPose = {
      yaw: centerYaw + nx * yawDir * 0.22,
      pitch: centerPitch + ny * pitchDir * 0.22,
      x: nx * 6,
      y: ny * 6,
      z: -2
    };
    clearError();
    renderStatus();
    calInstruction.textContent = 'Adjusted by drag — click Capture (or drag again).';
  }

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
    dragging = true;
    if (isCalibrating()) {
      handleCalibrationDrag(e.clientX, e.clientY);
      return;
    }
    if (settings.mode !== 'manual') {
      selectTab('drag');
    }
    handleManualPoint(e.clientX, e.clientY);
  });
  window.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    if (isCalibrating()) {
      handleCalibrationDrag(e.clientX, e.clientY);
    } else if (settings.mode === 'manual') {
      handleManualPoint(e.clientX, e.clientY);
    }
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

    if (isCalibrating() && calibrationDragPose) {
      smX = calibrationDragPose.x;
      smY = calibrationDragPose.y;
      smZ = calibrationDragPose.z;
    } else if (
      isCalibrating() &&
      !calibrationDragPose &&
      remoteTelemetry &&
      remoteTelemetry.headState &&
      remoteTelemetry.headState.faceLocked &&
      calibrationSamples.center
    ) {
      const hs = remoteTelemetry.headState;
      const signX = settings.invertX ? 1 : -1;
      const signY = settings.invertY ? -1 : 1;
      const sens = Number.isFinite(settings.sensitivity) ? settings.sensitivity : 3;
      const rawDx = Number.isFinite(hs.rawYaw) ? hs.rawYaw - calibrationSamples.center.yaw : 0;
      const rawDy = Number.isFinite(hs.rawPitch) ? hs.rawPitch - calibrationSamples.center.pitch : 0;
      const liveTarget = {
        x: Math.max(-6, Math.min(6, signX * rawDx * sens * 5)),
        y: Math.max(-6, Math.min(6, signY * rawDy * sens * 5)),
        z: -2
      };
      const next = MathLib
        ? MathLib.smoothPosition({ x: smX, y: smY, z: smZ }, liveTarget, dt)
        : liveTarget;
      smX = next.x;
      smY = next.y;
      smZ = next.z;
    } else if (remoteDriven) {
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
    if (debugEnabled) {
      xValEl.textContent = x.toFixed(1);
      yValEl.textContent = y.toFixed(1);
      zValEl.textContent = z.toFixed(1);
    }

    const mapScale = 14;
    let cx = 100 + x * mapScale;
    let cy = settings.mode === 'track' ? 100 - y * mapScale : 100 + z * mapScale;
    cx = Math.max(10, Math.min(190, cx));
    cy = Math.max(10, Math.min(190, cy));

    dot.setAttribute('cx', cx);
    dot.setAttribute('cy', cy);
    trail.setAttribute('cx', cx);
    trail.setAttribute('cy', cy);

    const dotSize =
      settings.mode === 'track'
        ? Math.max(4.5, Math.min(10.5, 7 + y * 0.35))
        : Math.max(3, Math.min(13, 6 - z * 0.9));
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
        if (typeof res.activePresetId !== 'undefined') activePresetId = res.activePresetId;
        headphonesHintDismissed = Boolean(res.headphonesHintDismissed);
        currentActiveTab = res.activeTab || null;
        activeSource = res.activeSource || null;
        testSoundActive = Boolean(res.testSoundActive);
        headTrackingActive = Boolean(res.headTrackingActive);
        headBackend = res.headBackend || null;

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
