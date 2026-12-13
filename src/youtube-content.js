(function () {
  'use strict';

  if (window.__locotunesInjected) return;
  window.__locotunesInjected = true;

  const MathLib = globalThis.LocoSpatialMath;
  const videoGraphs = new WeakMap();

  let attached = false;
  let telemetryEnabled = false;
  let activeVideo = null;
  let videoWatchObserver = null;
  let loopInterval = null;
  let lastTickMs = 0;
  let lastTelemetryMs = 0;

  let clockT = 0;
  let currentPos = { x: 0, y: 0, z: -2 };

  let config = {
    enabled: true,
    mode: 'orbit',
    orbitType: '8d',
    sens: 3,
    speed: 1,
    target: { x: 0, y: 0, z: -2 }
  };

  function findVideoElement() {
    return (
      document.querySelector('video.html5-main-video') ||
      document.querySelector('#movie_player video') ||
      document.querySelector('video')
    );
  }

  function getCurrentVideoId() {
    try {
      const url = new URL(location.href);
      const v = url.searchParams.get('v');
      if (v) return v;
      const m = url.pathname.match(/^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})/);
      return m ? m[1] : null;
    } catch (_) {
      return null;
    }
  }

  function getYouTubeTitle() {
    const selectors = [
      'ytd-watch-metadata h1 yt-formatted-string',
      '#above-the-fold #title h1 yt-formatted-string',
      'ytmusic-player-bar .content-info-wrapper .title',
      'h1.ytd-video-primary-info-renderer'
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && el.textContent && el.textContent.trim()) {
        return el.textContent.trim();
      }
    }
    return document.title.replace(/\s*-\s*YouTube(?:\s+Music)?$/i, '').trim() || 'YouTube Audio';
  }

  function applyGains(graph) {
    if (!graph) return;
    const now = graph.ctx.currentTime;
    const wet = attached && config.enabled ? 1 : 0;
    const dry = attached && config.enabled ? 0 : 1;
    graph.wetGain.gain.setTargetAtTime(wet, now, 0.02);
    graph.dryGain.gain.setTargetAtTime(dry, now, 0.02);
  }

  function applyPanner(graph, pos) {
    if (!graph || !graph.panner) return;
    const now = graph.ctx.currentTime;
    const p = graph.panner;
    if (p.positionX) {
      p.positionX.setTargetAtTime(pos.x, now, 0.05);
      p.positionY.setTargetAtTime(pos.y, now, 0.05);
      p.positionZ.setTargetAtTime(pos.z, now, 0.05);
    } else {
      p.setPosition(pos.x, pos.y, pos.z);
    }
  }

  function ensureResumeHooks(ctx) {
    const resume = () => {
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
    };
    window.addEventListener('pointerdown', resume, { passive: true, once: true });
    window.addEventListener('keydown', resume, { passive: true, once: true });
  }

  function ensureGraphForVideo(video) {
    if (!video) return null;
    let graph = videoGraphs.get(video);
    if (graph) {
      applyGains(graph);
      return graph;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    const src = ctx.createMediaElementSource(video);

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;

    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 1;
    panner.maxDistance = 10000;
    panner.rolloffFactor = 1.2;

    const listener = ctx.listener;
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

    const wetGain = ctx.createGain();
    const dryGain = ctx.createGain();
    const masterGain = ctx.createGain();
    masterGain.gain.value = 1.0;

    src.connect(analyser);
    analyser.connect(panner);
    panner.connect(wetGain);
    wetGain.connect(masterGain);

    analyser.connect(dryGain);
    dryGain.connect(masterGain);
    masterGain.connect(ctx.destination);

    const fftData = new Uint8Array(analyser.frequencyBinCount);

    graph = { ctx, src, analyser, panner, wetGain, dryGain, masterGain, fftData };
    videoGraphs.set(video, graph);

    video.addEventListener('play', () => {
      if (attached && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
    });

    video.addEventListener('ended', () => {
      if (!attached) return;
      if (document.querySelector('.ad-showing')) return;
      if (!Number.isFinite(video.duration) || video.duration <= 0) return;
      chrome.runtime
        .sendMessage({
          type: 'YT_TRACK_ENDED',
          videoId: getCurrentVideoId()
        })
        .catch(() => {});
    });

    ensureResumeHooks(ctx);
    applyGains(graph);
    return graph;
  }

  function attachVideoIfReady() {
    const vid = findVideoElement();
    if (!vid) return false;
    if (activeVideo !== vid) {
      activeVideo = vid;
    }
    const graph = ensureGraphForVideo(vid);
    if (graph && attached && graph.ctx.state === 'suspended') {
      graph.ctx.resume().catch(() => {});
    }
    return true;
  }

  function stopVideoObserver() {
    if (videoWatchObserver) {
      videoWatchObserver.disconnect();
      videoWatchObserver = null;
    }
  }

  function startVideoObserver() {
    stopVideoObserver();
    if (attachVideoIfReady()) return;
    videoWatchObserver = new MutationObserver(() => {
      if (attached && attachVideoIfReady()) {
        stopVideoObserver();
      }
    });
    videoWatchObserver.observe(document.documentElement || document.body, {
      childList: true,
      subtree: true
    });
  }

  function emitTelemetry(graph) {
    const vid = activeVideo || findVideoElement();
    let fft = [];
    if (graph && graph.analyser && graph.fftData) {
      graph.analyser.getByteFrequencyData(graph.fftData);
      fft = Array.from(graph.fftData);
    }

    const videoId = getCurrentVideoId();
    chrome.runtime
      .sendMessage({
        type: 'YT_TELEMETRY',
        payload: {
          currentTime: vid && Number.isFinite(vid.currentTime) ? vid.currentTime : 0,
          duration: vid && Number.isFinite(vid.duration) ? vid.duration : 0,
          paused: vid ? vid.paused : true,
          title: getYouTubeTitle(),
          videoId,
          artwork: videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : null,
          audioSuspended: graph ? graph.ctx.state === 'suspended' : false,
          position: currentPos,
          fft
        }
      })
      .catch(() => {});
  }

  function startLoop() {
    if (loopInterval) return;
    lastTickMs = performance.now();
    lastTelemetryMs = 0;

    loopInterval = setInterval(() => {
      if (!attached) return;

      const vid = findVideoElement();
      if (vid && vid !== activeVideo) {
        activeVideo = vid;
      }
      const graph = activeVideo ? ensureGraphForVideo(activeVideo) : null;

      const now = performance.now();
      const dt = Math.max(0.001, Math.min((now - lastTickMs) / 1000, 0.25));
      lastTickMs = now;

      let target = config.target || { x: 0, y: 0, z: -2 };
      if (config.mode === 'orbit' && MathLib) {
        clockT += dt;
        target = MathLib.computeOrbitTarget(clockT, config.orbitType, config.sens, config.speed);
      }

      if (MathLib) {
        currentPos = MathLib.smoothPosition(currentPos, target, dt);
      } else {
        currentPos = target;
      }

      if (graph) {
        applyGains(graph);
        if (config.enabled) {
          applyPanner(graph, currentPos);
        }
      }

      if (telemetryEnabled && now - lastTelemetryMs >= 45) {
        lastTelemetryMs = now;
        emitTelemetry(graph);
      }
    }, 20);
  }

  function stopLoop() {
    if (loopInterval) {
      clearInterval(loopInterval);
      loopInterval = null;
    }
  }

  function activate(incomingConfig, shouldStreamTelemetry) {
    if (incomingConfig) {
      config = { ...config, ...incomingConfig };
    }
    if (typeof shouldStreamTelemetry === 'boolean') {
      telemetryEnabled = shouldStreamTelemetry;
    }
    attached = true;
    startVideoObserver();
    const vid = activeVideo || findVideoElement();
    if (vid) {
      const graph = ensureGraphForVideo(vid);
      if (graph && graph.ctx.state === 'suspended') {
        graph.ctx.resume().catch(() => {});
      }
      applyGains(graph);
    }
    startLoop();
  }

  function deactivate(shouldPause) {
    attached = false;
    telemetryEnabled = false;
    stopVideoObserver();
    stopLoop();
    const vid = activeVideo || findVideoElement();
    if (vid) {
      const graph = videoGraphs.get(vid);
      if (graph) applyGains(graph);
      if (shouldPause && !vid.paused) {
        vid.pause();
      }
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return false;

    if (msg.type === 'YT_PING') {
      sendResponse({ ok: true, attached });
      return false;
    }

    if (msg.type === 'YT_ACTIVATE') {
      activate(msg.config, msg.telemetryEnabled);
      const vid = activeVideo || findVideoElement();
      const graph = vid ? videoGraphs.get(vid) : null;
      sendResponse({
        ok: true,
        hasVideo: Boolean(vid),
        audioSuspended: graph ? graph.ctx.state === 'suspended' : false
      });
      return false;
    }

    if (msg.type === 'YT_DEACTIVATE') {
      deactivate(Boolean(msg.pause));
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'YT_UPDATE_CONFIG') {
      if (msg.config) {
        config = { ...config, ...msg.config };
      }
      const vid = activeVideo || findVideoElement();
      if (vid) {
        const graph = videoGraphs.get(vid);
        if (graph) applyGains(graph);
      }
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'YT_SET_TELEMETRY') {
      telemetryEnabled = Boolean(msg.enabled);
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'YT_CONTROL') {
      const vid = activeVideo || findVideoElement();
      if (!vid) {
        sendResponse({ ok: false, error: 'No video element found.' });
        return false;
      }
      const graph = ensureGraphForVideo(vid);
      if (graph && graph.ctx.state === 'suspended') {
        graph.ctx.resume().catch(() => {});
      }

      if (msg.action === 'play') {
        vid.play().catch(() => {});
      } else if (msg.action === 'pause') {
        vid.pause();
      } else if (msg.action === 'toggle') {
        if (vid.paused) vid.play().catch(() => {});
        else vid.pause();
      } else if (msg.action === 'seek' && Number.isFinite(msg.time)) {
        vid.currentTime = Math.max(0, Math.min(vid.duration || msg.time, msg.time));
      }

      const videoId = getCurrentVideoId();
      sendResponse({
        ok: true,
        state: {
          attached,
          currentTime: Number.isFinite(vid.currentTime) ? vid.currentTime : 0,
          duration: Number.isFinite(vid.duration) ? vid.duration : 0,
          paused: vid.paused,
          title: getYouTubeTitle(),
          videoId,
          artwork: videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : null,
          audioSuspended: graph ? graph.ctx.state === 'suspended' : false
        }
      });
      return false;
    }

    return false;
  });
})();
