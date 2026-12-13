'use strict';

importScripts('youtube-utils.js');

const {
  extractYouTubeVideoId,
  isDirectAudioUrl,
  parseYouTubeSearchHtml,
  buildYouTubeThumb
} = globalThis.LocoYouTubeUtils;

const DEFAULT_SPATIAL_CONFIG = {
  enabled: true,
  mode: 'track',
  orbitType: '8d',
  sens: 3,
  speed: 1,
  target: { x: 0, y: 0, z: -2 }
};

let hydrated = false;
let hydratePromise = null;
let sidePanelPort = null;
let syncSaveTimer = null;

let state = {
  spatialConfig: { ...DEFAULT_SPATIAL_CONFIG },
  playlist: [],
  currentIndex: -1,
  activeSource: null,
  managedYouTubeTabId: null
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

async function ensureHydrated() {
  if (hydrated) return;
  if (hydratePromise) return hydratePromise;

  hydratePromise = (async () => {
    try {
      const [syncData, localData] = await Promise.all([
        chrome.storage.sync.get(['spatialConfig']),
        chrome.storage.local.get(['playlist', 'currentIndex', 'activeSource', 'managedYouTubeTabId'])
      ]);
      if (syncData && syncData.spatialConfig) {
        state.spatialConfig = {
          ...DEFAULT_SPATIAL_CONFIG,
          ...syncData.spatialConfig,
          target: { ...DEFAULT_SPATIAL_CONFIG.target, ...(syncData.spatialConfig.target || {}) }
        };
      }
      if (localData) {
        if (Array.isArray(localData.playlist)) state.playlist = localData.playlist;
        if (typeof localData.currentIndex === 'number') state.currentIndex = localData.currentIndex;
        if (localData.activeSource) state.activeSource = localData.activeSource;
        if (typeof localData.managedYouTubeTabId === 'number') {
          state.managedYouTubeTabId = localData.managedYouTubeTabId;
        }
      }
    } catch (_) {}
    hydrated = true;
  })();

  return hydratePromise;
}

function persistLocalState() {
  const safePlaylist = state.playlist.filter((t) => t && !t.isLocal);
  chrome.storage.local
    .set({
      playlist: safePlaylist,
      currentIndex: state.currentIndex,
      activeSource: state.activeSource,
      managedYouTubeTabId: state.managedYouTubeTabId
    })
    .catch(() => {});
}

function scheduleSaveSyncConfig() {
  if (syncSaveTimer) clearTimeout(syncSaveTimer);
  syncSaveTimer = setTimeout(() => {
    const toSave = {
      enabled: state.spatialConfig.enabled,
      mode: state.spatialConfig.mode,
      orbitType: state.spatialConfig.orbitType,
      sens: state.spatialConfig.sens,
      speed: state.spatialConfig.speed
    };
    chrome.storage.sync.set({ spatialConfig: toSave }).catch(() => {});
  }, 250);
}

function notifySidePanel(message) {
  if (!sidePanelPort) return;
  try {
    sidePanelPort.postMessage(message);
  } catch (_) {
    sidePanelPort = null;
  }
}

function isYouTubeUrl(url) {
  if (typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    return parsed.hostname === 'www.youtube.com' || parsed.hostname === 'music.youtube.com';
  } catch (_) {
    return false;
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
    isYouTube: isYouTubeUrl(tab.url),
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

async function ensureYouTubeContentScript(tabId) {
  try {
    const ping = await chrome.tabs.sendMessage(tabId, { type: 'YT_PING' });
    if (ping && ping.ok) return true;
  } catch (_) {}

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['src/spatial-math.js', 'src/youtube-content.js']
    });
    return true;
  } catch (_) {
    return false;
  }
}

async function deactivateYouTubeTab(tabId, shouldPause = false) {
  if (typeof tabId !== 'number') return;
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'YT_DEACTIVATE', pause: shouldPause });
  } catch (_) {}
}

async function stopAllRemoteSources({ pauseYouTube = false } = {}) {
  await stopOffscreenCapture();
  if (state.activeSource && state.activeSource.type === 'youtube' && typeof state.activeSource.tabId === 'number') {
    await deactivateYouTubeTab(state.activeSource.tabId, pauseYouTube);
  }
  state.activeSource = null;
  persistLocalState();
  notifySidePanel({ type: 'ACTIVE_SOURCE_CHANGED', activeSource: null });
}

async function setRemoteTelemetry(enabled) {
  await ensureHydrated();
  if (!state.activeSource) return;
  if (state.activeSource.type === 'youtube' && typeof state.activeSource.tabId === 'number') {
    chrome.tabs.sendMessage(state.activeSource.tabId, { type: 'YT_SET_TELEMETRY', enabled }).catch(() => {});
  } else if (state.activeSource.type === 'tabCapture') {
    chrome.runtime.sendMessage({ type: 'OFFSCREEN_SET_TELEMETRY', enabled }).catch(() => {});
  }
}

async function forwardSpatialConfig() {
  if (!state.activeSource) return;
  if (state.activeSource.type === 'youtube' && typeof state.activeSource.tabId === 'number') {
    chrome.tabs
      .sendMessage(state.activeSource.tabId, {
        type: 'YT_UPDATE_CONFIG',
        config: state.spatialConfig
      })
      .catch(() => {});
  } else if (state.activeSource.type === 'tabCapture') {
    chrome.runtime
      .sendMessage({
        type: 'OFFSCREEN_UPDATE_CONFIG',
        config: state.spatialConfig
      })
      .catch(() => {});
  }
}

function waitForTabComplete(tabId, expectedVideoId, timeoutMs = 15000) {
  return new Promise((resolve) => {
    let settled = false;
    let sawLoading = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearTimeout(timer);
      resolve();
    };

    const onUpdated = (updatedTabId, info, tab) => {
      if (updatedTabId !== tabId) return;
      if (info.status === 'loading') sawLoading = true;
      if (info.status === 'complete') {
        if (!expectedVideoId || sawLoading || (tab && tab.url && tab.url.includes(expectedVideoId))) {
          finish();
        }
      }
    };

    const timer = setTimeout(finish, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);

    chrome.tabs
      .get(tabId)
      .then((tab) => {
        if (
          tab &&
          tab.status === 'complete' &&
          (!expectedVideoId || (tab.url && tab.url.includes(expectedVideoId)))
        ) {
          finish();
        }
      })
      .catch(finish);
  });
}

async function activateYouTubeTab(tabId, meta = {}) {
  const ready = await ensureYouTubeContentScript(tabId);
  if (!ready) {
    throw new Error('Could not connect to the YouTube tab.');
  }

  const resp = await chrome.tabs.sendMessage(tabId, {
    type: 'YT_ACTIVATE',
    config: state.spatialConfig,
    telemetryEnabled: Boolean(sidePanelPort)
  });

  state.activeSource = {
    type: 'youtube',
    tabId,
    title: meta.title || 'YouTube Audio',
    videoId: meta.videoId || null,
    artwork: meta.artwork || (meta.videoId ? buildYouTubeThumb(meta.videoId) : null),
    url: meta.url || ''
  };
  persistLocalState();
  notifySidePanel({ type: 'ACTIVE_SOURCE_CHANGED', activeSource: state.activeSource });
  return resp;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 6000) {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(id);
  }
}

async function resolveQuery(rawQuery) {
  const query = typeof rawQuery === 'string' ? rawQuery.trim() : '';
  if (!query) {
    return { ok: false, error: 'Empty search query.' };
  }

  const videoId = extractYouTubeVideoId(query);
  if (videoId) {
    const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
    let title = `YouTube (${videoId})`;
    try {
      const oembedRes = await fetchWithTimeout(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
        {},
        5000
      );
      if (oembedRes.ok) {
        const data = await oembedRes.json();
        if (data && data.title) {
          title = data.title;
        }
      }
    } catch (_) {}

    return {
      ok: true,
      track: {
        kind: 'youtube',
        videoId,
        title,
        artwork: buildYouTubeThumb(videoId),
        url: watchUrl,
        isLocal: false
      }
    };
  }

  if (isDirectAudioUrl(query)) {
    let filename = 'Audio Stream';
    try {
      const u = new URL(query);
      const seg = u.pathname.split('/').filter(Boolean).pop();
      if (seg) filename = decodeURIComponent(seg);
    } catch (_) {}
    return {
      ok: true,
      track: {
        kind: 'direct',
        title: filename,
        url: query,
        artwork: null,
        isLocal: false
      }
    };
  }

  // Text query: fetch iTunes metadata + YouTube search result in parallel
  const [itunesResult, ytResult] = await Promise.allSettled([
    (async () => {
      const res = await fetchWithTimeout(
        `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=1`,
        {},
        5000
      );
      if (!res.ok) return null;
      const json = await res.json();
      if (json && Array.isArray(json.results) && json.results.length > 0) {
        const t = json.results[0];
        return {
          title: `${t.artistName} - ${t.trackName}`,
          artwork: t.artworkUrl100 ? t.artworkUrl100.replace('100x100bb', '500x500bb') : null
        };
      }
      return null;
    })(),
    (async () => {
      const res = await fetchWithTimeout(
        `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
        {},
        7000
      );
      if (!res.ok) return null;
      const html = await res.text();
      return parseYouTubeSearchHtml(html);
    })()
  ]);

  const itunes = itunesResult.status === 'fulfilled' ? itunesResult.value : null;
  const yt = ytResult.status === 'fulfilled' ? ytResult.value : null;

  if (!yt || !yt.videoId) {
    return { ok: false, error: `Could not find "${query}" on YouTube.` };
  }

  const watchUrl = `https://www.youtube.com/watch?v=${yt.videoId}`;
  const title = (itunes && itunes.title) || yt.title || query;
  const artwork = (itunes && itunes.artwork) || buildYouTubeThumb(yt.videoId);

  return {
    ok: true,
    track: {
      kind: 'youtube',
      videoId: yt.videoId,
      title,
      artwork,
      url: watchUrl,
      isLocal: false
    }
  };
}

async function playYouTubeTrack(track) {
  if (!track || !track.videoId) {
    return { ok: false, error: 'Missing YouTube video ID.' };
  }

  await stopOffscreenCapture();
  const targetUrl = `https://www.youtube.com/watch?v=${track.videoId}`;

  let targetTabId = null;

  if (typeof state.managedYouTubeTabId === 'number') {
    try {
      await chrome.tabs.get(state.managedYouTubeTabId);
      targetTabId = state.managedYouTubeTabId;
    } catch (_) {
      state.managedYouTubeTabId = null;
    }
  }

  if (targetTabId === null) {
    const activeTab = await getCurrentBrowserTab();
    if (activeTab && isYouTubeUrl(activeTab.url)) {
      targetTabId = activeTab.id;
    }
  }

  if (
    state.activeSource &&
    state.activeSource.type === 'youtube' &&
    typeof state.activeSource.tabId === 'number' &&
    state.activeSource.tabId !== targetTabId
  ) {
    await deactivateYouTubeTab(state.activeSource.tabId, true);
  }

  if (targetTabId !== null) {
    await chrome.tabs.update(targetTabId, { url: targetUrl });
  } else {
    const created = await chrome.tabs.create({ url: targetUrl, active: true });
    targetTabId = created.id;
  }

  state.managedYouTubeTabId = targetTabId;
  state.activeSource = {
    type: 'youtube',
    tabId: targetTabId,
    title: track.title || 'YouTube Audio',
    videoId: track.videoId,
    artwork: track.artwork || buildYouTubeThumb(track.videoId),
    url: targetUrl
  };
  persistLocalState();

  await waitForTabComplete(targetTabId, track.videoId);
  const resp = await activateYouTubeTab(targetTabId, track);
  return { ok: true, activeSource: state.activeSource, audioSuspended: Boolean(resp && resp.audioSuspended) };
}

async function spatializeActiveTab() {
  const tab = await getCurrentBrowserTab();
  if (!tab || typeof tab.id !== 'number') {
    return { ok: false, error: 'No active browser tab found.' };
  }

  if (isRestrictedUrl(tab.url)) {
    return {
      ok: false,
      error: 'Browser system pages cannot be spatialized. Switch to a music or video tab.'
    };
  }

  if (isYouTubeUrl(tab.url)) {
    await stopOffscreenCapture();
    if (
      state.activeSource &&
      state.activeSource.type === 'youtube' &&
      state.activeSource.tabId !== tab.id
    ) {
      await deactivateYouTubeTab(state.activeSource.tabId, false);
    }

    const videoId = extractYouTubeVideoId(tab.url);
    const title = (tab.title || 'YouTube Audio').replace(/\s*-\s*YouTube(?:\s+Music)?$/i, '').trim();
    const resp = await activateYouTubeTab(tab.id, {
      title,
      videoId,
      artwork: videoId ? buildYouTubeThumb(videoId) : tab.favIconUrl || null,
      url: tab.url
    });
    return { ok: true, activeSource: state.activeSource, audioSuspended: Boolean(resp && resp.audioSuspended) };
  }

  // Non-YouTube tab: use tabCapture -> Offscreen Document
  if (state.activeSource && state.activeSource.type === 'youtube') {
    await deactivateYouTubeTab(state.activeSource.tabId, false);
  }

  let streamId;
  try {
    streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    if (/invoked|permission|activeTab/i.test(msg)) {
      return {
        ok: false,
        error: 'Click the LocoTunes toolbar icon once while on that tab, then click Spatialize This Tab again.'
      };
    }
    return { ok: false, error: `Tab capture unavailable: ${msg}` };
  }

  await ensureOffscreenDocument();
  const res = await chrome.runtime.sendMessage({
    type: 'OFFSCREEN_START_CAPTURE',
    streamId,
    config: state.spatialConfig,
    telemetryEnabled: Boolean(sidePanelPort)
  });

  if (!res || !res.ok) {
    return { ok: false, error: (res && res.error) || 'Failed to start offscreen audio capture.' };
  }

  state.activeSource = {
    type: 'tabCapture',
    tabId: tab.id,
    title: tab.title || 'Browser Tab',
    videoId: null,
    artwork: tab.favIconUrl || null,
    url: tab.url
  };
  persistLocalState();
  notifySidePanel({ type: 'ACTIVE_SOURCE_CHANGED', activeSource: state.activeSource });
  return { ok: true, activeSource: state.activeSource };
}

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

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  await ensureHydrated();

  if (tab && tab.active) {
    const cur = await getCurrentBrowserTab();
    if (cur && cur.id === tabId) {
      notifySidePanel({ type: 'ACTIVE_TAB_CHANGED', activeTab: formatTabInfo(tab) });
    }
  }

  if (
    changeInfo.status === 'complete' &&
    state.activeSource &&
    state.activeSource.type === 'youtube' &&
    state.activeSource.tabId === tabId &&
    isYouTubeUrl(tab.url)
  ) {
    const videoId = extractYouTubeVideoId(tab.url);
    const title = (tab.title || state.activeSource.title || 'YouTube Audio')
      .replace(/\s*-\s*YouTube(?:\s+Music)?$/i, '')
      .trim();
    activateYouTubeTab(tabId, {
      title,
      videoId,
      artwork: videoId ? buildYouTubeThumb(videoId) : state.activeSource.artwork,
      url: tab.url
    }).catch(() => {});
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await ensureHydrated();
  if (state.managedYouTubeTabId === tabId) {
    state.managedYouTubeTabId = null;
  }
  if (state.activeSource && state.activeSource.tabId === tabId) {
    if (state.activeSource.type === 'tabCapture') {
      await stopOffscreenCapture();
    }
    state.activeSource = null;
    persistLocalState();
    notifySidePanel({ type: 'ACTIVE_SOURCE_CHANGED', activeSource: null });
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  // High-frequency telemetry relays
  if (msg.type === 'YT_TELEMETRY') {
    if (state.activeSource && sender.tab && sender.tab.id === state.activeSource.tabId) {
      notifySidePanel({ type: 'REMOTE_TELEMETRY', source: 'youtube', payload: msg.payload });
    }
    return false;
  }

  if (msg.type === 'OFFSCREEN_TELEMETRY') {
    if (state.activeSource && state.activeSource.type === 'tabCapture') {
      notifySidePanel({ type: 'REMOTE_TELEMETRY', source: 'tabCapture', payload: msg.payload });
    }
    return false;
  }

  if (msg.type === 'OFFSCREEN_CAPTURE_ENDED') {
    ensureHydrated().then(() => {
      if (state.activeSource && state.activeSource.type === 'tabCapture') {
        state.activeSource = null;
        persistLocalState();
        notifySidePanel({ type: 'ACTIVE_SOURCE_CHANGED', activeSource: null });
      }
    });
    return false;
  }

  if (msg.type === 'CAMERA_PERMISSION_GRANTED') {
    notifySidePanel({ type: 'CAMERA_PERMISSION_GRANTED' });
    return false;
  }

  if (msg.type === 'YT_TRACK_ENDED') {
    ensureHydrated().then(async () => {
      if (!state.activeSource || !sender.tab || sender.tab.id !== state.activeSource.tabId) return;
      if (sidePanelPort) {
        notifySidePanel({ type: 'TRACK_ENDED', videoId: msg.videoId });
      } else if (state.currentIndex >= 0 && state.currentIndex < state.playlist.length - 1) {
        const nextIdx = state.currentIndex + 1;
        const nextTrack = state.playlist[nextIdx];
        if (nextTrack && nextTrack.kind === 'youtube') {
          state.currentIndex = nextIdx;
          persistLocalState();
          await playYouTubeTrack(nextTrack);
        }
      }
    });
    return false;
  }

  (async () => {
    await ensureHydrated();

    if (msg.type === 'GET_INIT_STATE') {
      const activeTab = await getCurrentBrowserTab();
      return {
        ok: true,
        spatialConfig: state.spatialConfig,
        playlist: state.playlist,
        currentIndex: state.currentIndex,
        activeSource: state.activeSource,
        activeTab: formatTabInfo(activeTab)
      };
    }

    if (msg.type === 'RESOLVE_QUERY') {
      return await resolveQuery(msg.query);
    }

    if (msg.type === 'PLAY_YOUTUBE_TRACK') {
      return await playYouTubeTrack(msg.track);
    }

    if (msg.type === 'SPATIALIZE_ACTIVE_TAB') {
      return await spatializeActiveTab();
    }

    if (msg.type === 'STOP_ACTIVE_SOURCE' || msg.type === 'DEACTIVATE_REMOTE') {
      await stopAllRemoteSources({ pauseYouTube: Boolean(msg.pauseYouTube) });
      return { ok: true };
    }

    if (msg.type === 'UPDATE_SPATIAL_CONFIG') {
      if (msg.config) {
        state.spatialConfig = {
          ...state.spatialConfig,
          ...msg.config,
          target: msg.config.target
            ? { ...state.spatialConfig.target, ...msg.config.target }
            : state.spatialConfig.target
        };
      }
      scheduleSaveSyncConfig();
      await forwardSpatialConfig();
      return { ok: true };
    }

    if (msg.type === 'YT_CONTROL') {
      if (!state.activeSource || state.activeSource.type !== 'youtube') {
        return { ok: false, error: 'No active YouTube source.' };
      }
      try {
        return await chrome.tabs.sendMessage(state.activeSource.tabId, {
          type: 'YT_CONTROL',
          action: msg.action,
          time: msg.time
        });
      } catch (_) {
        return { ok: false, error: 'Failed to control YouTube tab.' };
      }
    }

    if (msg.type === 'FOCUS_SOURCE_TAB') {
      if (!state.activeSource || typeof state.activeSource.tabId !== 'number') {
        return { ok: false, error: 'No active source tab.' };
      }
      try {
        const tab = await chrome.tabs.update(state.activeSource.tabId, { active: true });
        if (tab && tab.windowId !== undefined) {
          await chrome.windows.update(tab.windowId, { focused: true });
        }
        return { ok: true };
      } catch (_) {
        return { ok: false, error: 'Source tab is no longer open.' };
      }
    }

    if (msg.type === 'SYNC_PLAYLIST') {
      if (Array.isArray(msg.playlist)) {
        state.playlist = msg.playlist;
      }
      if (typeof msg.currentIndex === 'number') {
        state.currentIndex = msg.currentIndex;
      }
      persistLocalState();
      return { ok: true };
    }

    if (msg.type === 'SET_ACTIVE_LOCAL_SOURCE') {
      await stopAllRemoteSources({ pauseYouTube: true });
      state.activeSource = msg.source || null;
      persistLocalState();
      notifySidePanel({ type: 'ACTIVE_SOURCE_CHANGED', activeSource: state.activeSource });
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
