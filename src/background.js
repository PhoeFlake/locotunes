'use strict';

const DEFAULT_SETTINGS = {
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

let hydrated = false;
let hydratePromise = null;
let popupPort = null;
let saveSettingsTimer = null;

let state = {
  settings: { ...DEFAULT_SETTINGS, target: { ...DEFAULT_SETTINGS.target } },
  userPresets: [],
  activePresetId: 'headphone-demo',
  headphonesHintDismissed: false,
  activeSource: null,
  testSoundActive: false,
  headTrackingActive: false,
  headBackend: null,
  pendingCameraStart: false
};

try {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
} catch (_) {}

chrome.runtime.onInstalled.addListener(() => {
  try {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  } catch (_) {}
});

chrome.runtime.onStartup.addListener(() => {
  try {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  } catch (_) {}
});

function mergeSettings(base, diff) {
  if (!diff || typeof diff !== 'object') return base;
  return {
    ...base,
    ...diff,
    target: diff.target
      ? { ...(base.target || DEFAULT_SETTINGS.target), ...diff.target }
      : base.target || { ...DEFAULT_SETTINGS.target }
  };
}

async function ensureHydrated() {
  if (hydrated) return;
  if (hydratePromise) return hydratePromise;

  hydratePromise = (async () => {
    try {
      const localData = await chrome.storage.local.get([
        'settings',
        'userPresets',
        'activePresetId',
        'headphonesHintDismissed',
        'activeSource'
      ]);
      if (localData) {
        if (localData.settings) {
          state.settings = mergeSettings(state.settings, localData.settings);
          if (state.settings.calibration && state.settings.calibration.version !== 2) {
            state.settings.calibration = null;
          }
        }
        if (Array.isArray(localData.userPresets)) {
          state.userPresets = localData.userPresets;
        }
        if (typeof localData.activePresetId === 'string' || localData.activePresetId === null) {
          state.activePresetId = localData.activePresetId;
        }
        if (typeof localData.headphonesHintDismissed === 'boolean') {
          state.headphonesHintDismissed = localData.headphonesHintDismissed;
        }
        if (localData.activeSource) {
          state.activeSource = localData.activeSource;
        }
      }
    } catch (_) {}
    hydrated = true;
    updateBadge();
  })();

  return hydratePromise;
}

function persistRuntimeState() {
  chrome.storage.local
    .set({
      activeSource: state.activeSource,
      userPresets: state.userPresets,
      activePresetId: state.activePresetId,
      headphonesHintDismissed: state.headphonesHintDismissed
    })
    .catch(() => {});
}

function scheduleSaveSettings() {
  if (saveSettingsTimer) clearTimeout(saveSettingsTimer);
  saveSettingsTimer = setTimeout(() => {
    chrome.storage.local.set({ settings: state.settings }).catch(() => {});
  }, 150);
}

function updateBadge() {
  const isAudioRunning = Boolean(state.activeSource || state.testSoundActive);
  if (!isAudioRunning) {
    chrome.action.setBadgeText({ text: '' }).catch(() => {});
    return;
  }

  if (state.settings.enabled) {
    const label =
      state.settings.mode === 'orbit'
        ? String(state.settings.orbitType || '8d').toUpperCase()
        : 'ON';
    chrome.action.setBadgeText({ text: label }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ color: '#e47b89' }).catch(() => {});
    if (chrome.action.setBadgeTextColor) {
      chrome.action.setBadgeTextColor({ color: '#140a24' }).catch(() => {});
    }
  } else {
    chrome.action.setBadgeText({ text: 'OFF' }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ color: '#3b3260' }).catch(() => {});
    if (chrome.action.setBadgeTextColor) {
      chrome.action.setBadgeTextColor({ color: '#f9eff2' }).catch(() => {});
    }
  }
}

function notifyPopup(message) {
  if (!popupPort) return;
  try {
    popupPort.postMessage(message);
  } catch (_) {
    popupPort = null;
  }
}

function isRestrictedUrl(url) {
  if (typeof url !== 'string' || !url) return true;
  return (
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('view-source:') ||
    url.startsWith('devtools://') ||
    url.startsWith('https://chrome.google.com/webstore') ||
    url.startsWith('https://chromewebstore.google.com')
  );
}

async function getCurrentBrowserTab() {
  try {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tabs && tabs.length > 0) return tabs[0];
  } catch (_) {}
  return null;
}

function formatTabInfo(tab) {
  if (!tab) return null;
  return {
    id: tab.id,
    title: tab.title || 'Untitled Tab',
    url: tab.url || '',
    favIconUrl: tab.favIconUrl || null,
    restricted: isRestrictedUrl(tab.url)
  };
}

async function hasOffscreenDocument() {
  try {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT']
    });
    return Boolean(contexts && contexts.length > 0);
  } catch (_) {
    try {
      return await chrome.offscreen.hasDocument();
    } catch (__) {
      return false;
    }
  }
}

async function ensureOffscreenDocument() {
  if (await hasOffscreenDocument()) return;
  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'],
    justification: 'Capture tab audio and run local Web Audio HRTF + webcam head tracking.'
  });
}

async function stopOffscreenCapture() {
  if (await hasOffscreenDocument()) {
    await chrome.runtime.sendMessage({ type: 'OFFSCREEN_STOP_CAPTURE' }).catch(() => {});
  }
}

async function stopTestSound() {
  if (!state.testSoundActive) return;
  state.testSoundActive = false;
  if (await hasOffscreenDocument()) {
    await chrome.runtime.sendMessage({ type: 'OFFSCREEN_STOP_TEST_SOUND' }).catch(() => {});
  }
  updateBadge();
  notifyPopup({ type: 'TEST_SOUND_CHANGED', active: false });
}

async function stopActiveSource() {
  await stopOffscreenCapture();
  await stopTestSound();
  state.activeSource = null;
  persistRuntimeState();
  updateBadge();
  notifyPopup({ type: 'ACTIVE_SOURCE_CHANGED', activeSource: null });
}

async function toggleTestSound() {
  if (state.testSoundActive) {
    await stopTestSound();
    return { ok: true, active: false };
  }

  if (state.activeSource) {
    await stopOffscreenCapture();
    state.activeSource = null;
    persistRuntimeState();
    notifyPopup({ type: 'ACTIVE_SOURCE_CHANGED', activeSource: null });
  }

  await ensureOffscreenDocument();
  const res = await chrome.runtime.sendMessage({
    type: 'OFFSCREEN_START_TEST_SOUND',
    config: state.settings,
    telemetryEnabled: Boolean(popupPort)
  });

  if (!res || !res.ok) {
    return { ok: false, error: (res && res.error) || 'Failed to start test sound.' };
  }

  state.testSoundActive = true;
  updateBadge();
  notifyPopup({ type: 'TEST_SOUND_CHANGED', active: true });
  return { ok: true, active: true };
}

async function startHeadTracking() {
  await ensureOffscreenDocument();
  const res = await chrome.runtime.sendMessage({
    type: 'OFFSCREEN_START_HEAD_TRACKING',
    config: state.settings,
    telemetryEnabled: Boolean(popupPort)
  });

  if (!res || !res.ok) {
    const errName = (res && res.errorName) || '';
    const errMsg = (res && res.error) || 'Failed to start head tracking.';
    const needsPermission = /NotAllowedError|PermissionDeniedError|Permission dismissed/i.test(
      `${errName} ${errMsg}`
    );
    if (needsPermission) {
      state.pendingCameraStart = true;
    }
    return { ok: false, needsPermission, error: errMsg };
  }

  state.headTrackingActive = true;
  state.headBackend = res.backend || 'webgl';
  state.pendingCameraStart = false;
  notifyPopup({ type: 'HEAD_TRACKING_CHANGED', active: true, backend: state.headBackend });
  return { ok: true, active: true, backend: state.headBackend };
}

async function stopHeadTracking() {
  state.headTrackingActive = false;
  state.headBackend = null;
  state.pendingCameraStart = false;
  if (await hasOffscreenDocument()) {
    await chrome.runtime.sendMessage({ type: 'OFFSCREEN_STOP_HEAD_TRACKING' }).catch(() => {});
  }
  notifyPopup({ type: 'HEAD_TRACKING_CHANGED', active: false, backend: null });
  return { ok: true, active: false };
}

async function setRemoteTelemetry(enabled) {
  await ensureHydrated();
  if (!(await hasOffscreenDocument())) return;
  chrome.runtime.sendMessage({ type: 'OFFSCREEN_SET_TELEMETRY', enabled }).catch(() => {});
}

async function forwardConfigDiff(diff) {
  if (!(await hasOffscreenDocument())) return;
  chrome.runtime
    .sendMessage({
      type: 'OFFSCREEN_UPDATE_CONFIG_DIFF',
      diff
    })
    .catch(() => {});
}

async function applySettingsDiff(diff, { broadcast = false } = {}) {
  state.settings = mergeSettings(state.settings, diff);
  scheduleSaveSettings();
  updateBadge();

  if (diff && diff.mode && diff.mode !== 'track' && state.headTrackingActive) {
    await stopHeadTracking();
  }

  await forwardConfigDiff(diff);
  if (broadcast) {
    notifyPopup({ type: 'SETTINGS_UPDATED', settings: state.settings });
  }
}

async function spatializeActiveTab() {
  const tab = await getCurrentBrowserTab();
  if (!tab || typeof tab.id !== 'number') {
    return { ok: false, error: 'No active browser tab found.' };
  }

  if (isRestrictedUrl(tab.url)) {
    return {
      ok: false,
      error: 'Browser system pages cannot be spatialized.'
    };
  }

  let streamId;
  try {
    streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    return { ok: false, error: `Tab capture unavailable: ${msg}` };
  }

  await ensureOffscreenDocument();
  state.testSoundActive = false;
  const res = await chrome.runtime.sendMessage({
    type: 'OFFSCREEN_START_CAPTURE',
    streamId,
    config: state.settings,
    telemetryEnabled: Boolean(popupPort)
  });

  if (!res || !res.ok) {
    return { ok: false, error: (res && res.error) || 'Failed to start offscreen audio capture.' };
  }

  state.activeSource = {
    type: 'tabCapture',
    tabId: tab.id,
    title: tab.title || 'Browser Tab',
    artwork: tab.favIconUrl || null,
    url: tab.url
  };
  // First successful spatialize dismisses the first-run headphones hint
  state.headphonesHintDismissed = true;
  persistRuntimeState();
  updateBadge();
  notifyPopup({ type: 'TEST_SOUND_CHANGED', active: false });
  notifyPopup({ type: 'ACTIVE_SOURCE_CHANGED', activeSource: state.activeSource });
  return {
    ok: true,
    activeSource: state.activeSource,
    headphonesHintDismissed: state.headphonesHintDismissed
  };
}

chrome.commands.onCommand.addListener(async (command) => {
  await ensureHydrated();
  if (command === 'toggle-spatial' || command === 'hold-to-bypass') {
    await applySettingsDiff({ enabled: !state.settings.enabled }, { broadcast: true });
  }
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'locotunes-popup') return;
  popupPort = port;
  setRemoteTelemetry(true);
  port.onDisconnect.addListener(() => {
    if (popupPort === port) {
      popupPort = null;
      setRemoteTelemetry(false);
    }
  });
});

chrome.tabs.onActivated.addListener(async () => {
  const tab = await getCurrentBrowserTab();
  notifyPopup({ type: 'ACTIVE_TAB_CHANGED', activeTab: formatTabInfo(tab) });
});

chrome.tabs.onUpdated.addListener(async (tabId, _changeInfo, tab) => {
  await ensureHydrated();
  if (tab && tab.active) {
    const cur = await getCurrentBrowserTab();
    if (cur && cur.id === tabId) {
      notifyPopup({ type: 'ACTIVE_TAB_CHANGED', activeTab: formatTabInfo(tab) });
    }
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await ensureHydrated();
  if (state.activeSource && state.activeSource.tabId === tabId) {
    await stopOffscreenCapture();
    state.activeSource = null;
    persistRuntimeState();
    updateBadge();
    notifyPopup({ type: 'ACTIVE_SOURCE_CHANGED', activeSource: null });
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  if (msg.type === 'OFFSCREEN_TELEMETRY') {
    if (msg.payload && msg.payload.headState && msg.payload.headState.backend) {
      state.headBackend = msg.payload.headState.backend;
    }
    if (
      (state.activeSource && state.activeSource.type === 'tabCapture') ||
      state.testSoundActive ||
      state.headTrackingActive
    ) {
      notifyPopup({ type: 'REMOTE_TELEMETRY', source: 'offscreen', payload: msg.payload });
    }
    return false;
  }

  if (msg.type === 'OFFSCREEN_CAPTURE_ENDED') {
    ensureHydrated().then(() => {
      if (state.activeSource && state.activeSource.type === 'tabCapture') {
        state.activeSource = null;
        persistRuntimeState();
        updateBadge();
        notifyPopup({ type: 'ACTIVE_SOURCE_CHANGED', activeSource: null });
      }
    });
    return false;
  }

  if (msg.type === 'CAMERA_PERMISSION_GRANTED') {
    ensureHydrated().then(async () => {
      if (state.pendingCameraStart) {
        state.pendingCameraStart = false;
        setTimeout(async () => {
          await applySettingsDiff({ mode: 'track' }, { broadcast: true });
          await startHeadTracking();
        }, 250);
      }
      notifyPopup({ type: 'CAMERA_PERMISSION_GRANTED' });
    });
    return false;
  }

  (async () => {
    await ensureHydrated();

    if (msg.type === 'GET_INIT_STATE') {
      const activeTab = await getCurrentBrowserTab();
      return {
        ok: true,
        settings: state.settings,
        userPresets: state.userPresets,
        activePresetId: state.activePresetId,
        headphonesHintDismissed: state.headphonesHintDismissed,
        activeSource: state.activeSource,
        testSoundActive: state.testSoundActive,
        headTrackingActive: state.headTrackingActive,
        headBackend: state.headBackend,
        activeTab: formatTabInfo(activeTab)
      };
    }

    if (msg.type === 'SPATIALIZE_ACTIVE_TAB') {
      return await spatializeActiveTab();
    }

    if (msg.type === 'STOP_ACTIVE_SOURCE') {
      await stopActiveSource();
      return { ok: true };
    }

    if (msg.type === 'TOGGLE_TEST_SOUND') {
      return await toggleTestSound();
    }

    if (msg.type === 'START_HEAD_TRACKING') {
      return await startHeadTracking();
    }

    if (msg.type === 'STOP_HEAD_TRACKING') {
      return await stopHeadTracking();
    }

    if (msg.type === 'RECENTER_HEAD') {
      if (await hasOffscreenDocument()) {
        await chrome.runtime.sendMessage({ type: 'OFFSCREEN_RECENTER_HEAD' }).catch(() => {});
      }
      return { ok: true };
    }

    if (msg.type === 'OPEN_CAMERA_PERMISSION') {
      state.pendingCameraStart = true;
      await chrome.tabs.create({ url: chrome.runtime.getURL('permissions.html') });
      return { ok: true };
    }

    if (msg.type === 'OPEN_SHORTCUTS_PAGE') {
      await chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
      return { ok: true };
    }

    if (msg.type === 'UPDATE_CONFIG_DIFF' || msg.type === 'UPDATE_SPATIAL_CONFIG') {
      const diff = msg.diff || msg.config || {};
      if (typeof msg.activePresetId !== 'undefined') {
        state.activePresetId = msg.activePresetId;
        persistRuntimeState();
      }
      await applySettingsDiff(diff, { broadcast: false });
      return { ok: true };
    }

    if (msg.type === 'SAVE_USER_PRESET') {
      const preset = msg.preset;
      if (!preset || !preset.id || !preset.name || !preset.values) {
        return { ok: false, error: 'Invalid preset.' };
      }
      state.userPresets = [...state.userPresets.filter((p) => p.id !== preset.id), preset];
      state.activePresetId = preset.id;
      persistRuntimeState();
      return { ok: true, userPresets: state.userPresets, activePresetId: state.activePresetId };
    }

    if (msg.type === 'DELETE_USER_PRESET') {
      state.userPresets = state.userPresets.filter((p) => p.id !== msg.id);
      if (state.activePresetId === msg.id) state.activePresetId = null;
      persistRuntimeState();
      return { ok: true, userPresets: state.userPresets, activePresetId: state.activePresetId };
    }

    return { ok: false, error: 'Unknown message type.' };
  })()
    .then(sendResponse)
    .catch((err) => {
      sendResponse({ ok: false, error: err && err.message ? err.message : 'Internal error' });
    });

  return true;
});
