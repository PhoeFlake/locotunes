(function () {
  'use strict';

  const MathLib = globalThis.LocoSpatialMath;

  let captureStream = null;
  let audioCtx = null;
  let srcNode = null;
  let analyser = null;
  let panner = null;
  let wetGain = null;
  let dryGain = null;
  let masterGain = null;
  let fftData = null;

  let loopInterval = null;
  let telemetryEnabled = false;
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

  function applyGains() {
    if (!audioCtx || !wetGain || !dryGain) return;
    const now = audioCtx.currentTime;
    const wet = config.enabled ? 1 : 0;
    const dry = config.enabled ? 0 : 1;
    wetGain.gain.setTargetAtTime(wet, now, 0.02);
    dryGain.gain.setTargetAtTime(dry, now, 0.02);
  }

  function applyPanner(pos) {
    if (!panner || !audioCtx) return;
    const now = audioCtx.currentTime;
    if (panner.positionX) {
      panner.positionX.setTargetAtTime(pos.x, now, 0.05);
      panner.positionY.setTargetAtTime(pos.y, now, 0.05);
      panner.positionZ.setTargetAtTime(pos.z, now, 0.05);
    } else {
      panner.setPosition(pos.x, pos.y, pos.z);
    }
  }

  function stopCapture() {
    if (loopInterval) {
      clearInterval(loopInterval);
      loopInterval = null;
    }
    if (captureStream) {
      captureStream.getTracks().forEach((t) => {
        try {
          t.onended = null;
          t.stop();
        } catch (_) {}
      });
      captureStream = null;
    }
    if (srcNode) {
      try { srcNode.disconnect(); } catch (_) {}
      srcNode = null;
    }
    if (audioCtx) {
      try { audioCtx.close(); } catch (_) {}
      audioCtx = null;
    }
    analyser = null;
    panner = null;
    wetGain = null;
    dryGain = null;
    masterGain = null;
    fftData = null;
  }

  function startLoop() {
    if (loopInterval) clearInterval(loopInterval);
    lastTickMs = performance.now();
    lastTelemetryMs = 0;

    loopInterval = setInterval(() => {
      if (!audioCtx || !panner) return;
      const now = performance.now();
      const dt = Math.max(0.001, Math.min((now - lastTickMs) / 1000, 0.25));
      lastTickMs = now;

      let target = config.target || { x: 0, y: 0, z: -2 };
      if (config.mode === 'orbit' && MathLib) {
        clockT += dt;
        target = MathLib.computeOrbitTarget(clockT, config.orbitType, config.sens, config.speed);
      }

      currentPos = MathLib ? MathLib.smoothPosition(currentPos, target, dt) : target;

      if (config.enabled) {
        applyPanner(currentPos);
      }

      if (telemetryEnabled && now - lastTelemetryMs >= 45) {
        lastTelemetryMs = now;
        let fft = [];
        if (analyser && fftData) {
          analyser.getByteFrequencyData(fftData);
          fft = Array.from(fftData);
        }
        chrome.runtime
          .sendMessage({
            type: 'OFFSCREEN_TELEMETRY',
            payload: {
              position: currentPos,
              fft
            }
          })
          .catch(() => {});
      }
    }, 20);
  }

  async function startCapture(streamId, incomingConfig, shouldStreamTelemetry) {
    stopCapture();
    if (incomingConfig) {
      config = { ...config, ...incomingConfig };
    }
    if (typeof shouldStreamTelemetry === 'boolean') {
      telemetryEnabled = shouldStreamTelemetry;
    }

    captureStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: streamId
        }
      },
      video: false
    });

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AudioCtx();
    srcNode = audioCtx.createMediaStreamSource(captureStream);

    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 128;
    fftData = new Uint8Array(analyser.frequencyBinCount);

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

    wetGain = audioCtx.createGain();
    dryGain = audioCtx.createGain();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = 1.0;

    srcNode.connect(analyser);
    analyser.connect(panner);
    panner.connect(wetGain);
    wetGain.connect(masterGain);

    analyser.connect(dryGain);
    dryGain.connect(masterGain);
    masterGain.connect(audioCtx.destination);

    if (audioCtx.state === 'suspended') {
      await audioCtx.resume().catch(() => {});
    }
    applyGains();

    const audioTrack = captureStream.getAudioTracks()[0];
    if (audioTrack) {
      audioTrack.onended = () => {
        stopCapture();
        chrome.runtime.sendMessage({ type: 'OFFSCREEN_CAPTURE_ENDED' }).catch(() => {});
      };
    }

    startLoop();
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return false;

    if (msg.type === 'OFFSCREEN_START_CAPTURE') {
      startCapture(msg.streamId, msg.config, msg.telemetryEnabled)
        .then(() => sendResponse({ ok: true }))
        .catch((err) => {
          stopCapture();
          sendResponse({ ok: false, error: err && err.message ? err.message : 'Tab capture failed.' });
        });
      return true;
    }

    if (msg.type === 'OFFSCREEN_STOP_CAPTURE') {
      stopCapture();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'OFFSCREEN_UPDATE_CONFIG') {
      if (msg.config) {
        config = { ...config, ...msg.config };
      }
      applyGains();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'OFFSCREEN_SET_TELEMETRY') {
      telemetryEnabled = Boolean(msg.enabled);
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });
})();
