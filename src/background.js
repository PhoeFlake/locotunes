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
  dragHeight: 0,
  space: 0.6,
  depth: 0.8,
  brightness: 0.6,
  volume: 1,
  target: { x: 0, y: 0, z: -2 }
};

let hydrated = false;
let hydratePromise = null;
let sidePanelPort = null;
let saveSettingsTimer = null;

let state = {
  settings: { ...DEFAULT_SETTINGS, target: { ...DEFAULT_SETTINGS.target } },
  userPresets: [],
  headphonesHintDismissed: false,
  activeSource: null,
  testSoundActive: false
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

chrome.action.onClicked.addListener((tab) => {
  if (tab && tab.windowId !== undefined) {
    chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  }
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
        'headphonesHintDismissed',
        'activeSource'
      ]);
      if (localData) {
        if (localData.settings) {
          state.settings = mergeSettings(state.settings, localData.settings);
        }
        if (Array.isArray(localData.userPresets)) {
          state.userPresets = localData.userPresets;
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
    chrome.action.setBadgeBackgroundColor({ color: '#45e8c4' }).catch(() => {});
    if (chrome.action.setBadgeTextColor) {
      chrome.action.setBadgeTextColor({ color: '#06231b' }).catch(() => {});
    }
  } else {
    chrome.action.setBadgeText({ text: 'OFF' }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ color: '#475569' }).catch(() => {});
    if (chrome.action.setBadgeTextColor) {
      chrome.action.setBadgeTextColor({ color: '#eaf0f5' }).catch(() => {});
    }
  }
}

function notifySidePanel(message) {
  if (!sidePanelPort) return;
  try {
    sidePanelPort.postMessage(message);
  } catch (_) {
    sidePanelPort = null;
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

async function ensureOffscreenDocument() {
  try {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT']
    });
    if (contexts && contexts.length > 0) return;
  } catch (_) {
    try {
      if (await chrome.offscreen.hasDocument()) return;
    } catch (__) {}
  }

  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'],
    justification: 'Capture and spatialize browser tab audio using Web Audio HRTF PannerNode.'
  });
}

async function stopOffscreenCapture() {
  try {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT']
    });
    if (contexts && contexts.length > 0) {
      await chrome.runtime.sendMessage({ type: 'OFFSCREEN_STOP_CAPTURE' }).catch(() => {});
    }
  } catch (_) {
    await chrome.runtime.sendMessage({ type: 'OFFSCREEN_STOP_CAPTURE' }).catch(() => {});
  }
}

async function stopTestSound() {
  if (!state.testSoundActive) return;
  state.testSoundActive = false;
  await chrome.runtime.sendMessage({ type: 'OFFSCREEN_STOP_TEST_SOUND' }).catch(() => {});
  updateBadge();
  notifySidePanel({ type: 'TEST_SOUND_CHANGED', active: false });
}

async function stopActiveSource() {
  await stopOffscreenCapture();
  await stopTestSound();
  state.activeSource = null;
  persistRuntimeState();
  updateBadge();
  notifySidePanel({ type: 'ACTIVE_SOURCE_CHANGED', activeSource: null });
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
    notifySidePanel({ type: 'ACTIVE_SOURCE_CHANGED', activeSource: null });
  }

  await ensureOffscreenDocument();
  const res = await chrome.runtime.sendMessage({
    type: 'OFFSCREEN_START_TEST_SOUND',
    config: state.settings,
    telemetryEnabled: Boolean(sidePanelPort)
  });

  if (!res || !res.ok) {
    return { ok: false, error: (res && res.error) || 'Failed to start test sound.' };
  }

  state.testSoundActive = true;
  updateBadge();
  notifySidePanel({ type: 'TEST_SOUND_CHANGED', active: true });
  return { ok: true, active: true };
}

async function setRemoteTelemetry(enabled) {
  await ensureHydrated();
  if (!state.activeSource && !state.testSoundActive) return;
  chrome.runtime.sendMessage({ type: 'OFFSCREEN_SET_TELEMETRY', enabled }).catch(() => {});
}

async function forwardConfigDiff(diff) {
  if (!state.activeSource && !state.testSoundActive) return;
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
  await forwardConfigDiff(diff);
  if (broadcast) {
    notifySidePanel({ type: 'SETTINGS_UPDATED', settings: state.settings });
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
    if (/invoked|permission|activeTab/i.test(msg)) {
      return {
        ok: false,
        error: 'Click the LocoTunes toolbar icon once on this tab, then retry.'
      };
    }
    return { ok: false, error: `Tab capture unavailable: ${msg}` };
  }

  await ensureOffscreenDocument();
  state.testSoundActive = false;
  const res = await chrome.runtime.sendMessage({
    type: 'OFFSCREEN_START_CAPTURE',
    streamId,
    config: state.settings,
    telemetryEnabled: Boolean(sidePanelPort)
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
  persistRuntimeState();
  updateBadge();
  notifySidePanel({ type: 'TEST_SOUND_CHANGED', active: false });
  notifySidePanel({ type: 'ACTIVE_SOURCE_CHANGED', activeSource: state.activeSource });
  return { ok: true, activeSource: state.activeSource };
}

chrome.commands.onCommand.addListener(async (command) => {
  await ensureHydrated();
  if (command === 'toggle-spatial' || command === 'hold-to-bypass') {
    await applySettingsDiff({ enabled: !state.settings.enabled }, { broadcast: true });
  }
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'locotunes-sidepanel') return;
  sidePanelPort = port;
  setRemoteTelemetry(true);
  port.onDisconnect.addListener(() => {
    if (sidePanelPort === port) {
      sidePanelPort = null;
      setRemoteTelemetry(false);
    }
  });
});

chrome.tabs.onActivated.addListener(async () => {
  const tab = await getCurrentBrowserTab();
  notifySidePanel({ type: 'ACTIVE_TAB_CHANGED', activeTab: formatTabInfo(tab) });
});

chrome.tabs.onUpdated.addListener(async (tabId, _changeInfo, tab) => {
  await ensureHydrated();
  if (tab && tab.active) {
    const cur = await getCurrentBrowserTab();
    if (cur && cur.id === tabId) {
      notifySidePanel({ type: 'ACTIVE_TAB_CHANGED', activeTab: formatTabInfo(tab) });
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
    notifySidePanel({ type: 'ACTIVE_SOURCE_CHANGED', activeSource: null });
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  if (msg.type === 'OFFSCREEN_TELEMETRY') {
    if ((state.activeSource && state.activeSource.type === 'tabCapture') || state.testSoundActive) {
      notifySidePanel({ type: 'REMOTE_TELEMETRY', source: 'offscreen', payload: msg.payload });
    }
    return false;
  }

  if (msg.type === 'OFFSCREEN_CAPTURE_ENDED') {
    ensureHydrated().then(() => {
      if (state.activeSource && state.activeSource.type === 'tabCapture') {
        state.activeSource = null;
        persistRuntimeState();
        updateBadge();
        notifySidePanel({ type: 'ACTIVE_SOURCE_CHANGED', activeSource: null });
      }
    });
    return false;
  }

  if (msg.type === 'CAMERA_PERMISSION_GRANTED') {
    notifySidePanel({ type: 'CAMERA_PERMISSION_GRANTED' });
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
        headphonesHintDismissed: state.headphonesHintDismissed,
        activeSource: state.activeSource,
        testSoundActive: state.testSoundActive,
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

    if (msg.type === 'UPDATE_CONFIG_DIFF' || msg.type === 'UPDATE_SPATIAL_CONFIG') {
      const diff = msg.diff || msg.config || {};
      await applySettingsDiff(diff, { broadcast: false });
      return { ok: true };
    }

    if (msg.type === 'SAVE_USER_PRESET') {
      const preset = msg.preset;
      if (!preset || !preset.id || !preset.name || !preset.values) {
        return { ok: false, error: 'Invalid preset.' };
      }
      state.userPresets = [...state.userPresets.filter((p) => p.id !== preset.id), preset];
      persistRuntimeState();
      return { ok: true, userPresets: state.userPresets };
    }

    if (msg.type === 'DELETE_USER_PRESET') {
      state.userPresets = state.userPresets.filter((p) => p.id !== msg.id);
      persistRuntimeState();
      return { ok: true, userPresets: state.userPresets };
    }

    if (msg.type === 'DISMISS_HEADPHONES_HINT') {
      state.headphonesHintDismissed = true;
      persistRuntimeState();
      return { ok: true };
    }

    return { ok: false, error: 'Unknown message type.' };
  })()
    .then(sendResponse)
    .catch((err) => {
      sendResponse({ ok: false, error: err && err.message ? err.message : 'Internal error' });
    });

  return true;
});
