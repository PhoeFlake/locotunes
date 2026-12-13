(function () {
  'use strict';

  const MathLib = globalThis.LocoSpatialMath;

  let captureStream = null;
  let testNoiseNode = null;
  let testSoundActive = false;

  let audioCtx = null;
  let srcNode = null;
  let inputMix = null;
  let analyser = null;
  let frontBackLpf = null;
  let elevPeaking = null;
  let panner = null;
  let wetDirectGain = null;
  let reverbSendGain = null;
  let convolver = null;
  let wetMasterGain = null;
  let dryGain = null;
  let outputVolumeGain = null;
  let fftData = null;
  let timeData = null;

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
    width: 3,
    sens: 3,
    speed: 1,
    direction: 1,
    space: 0.6,
    depth: 0.8,
    brightness: 0.6,
    volume: 1,
    target: { x: 0, y: 0, z: -2 }
  };

  function createReverbImpulse(ctx, durationSec) {
    const sampleRate = ctx.sampleRate;
    const length = Math.max(1, Math.floor(sampleRate * durationSec));
    const impulse = ctx.createBuffer(2, length, sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const channelData = impulse.getChannelData(ch);
      let lp = 0;
      let sumSq = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        // Early-to-late exponential decay (~1.2s) with mild high-frequency air damping
        const env = Math.pow(1 - t, 2.8) * Math.exp(-3.4 * t);
        const white = Math.random() * 2 - 1;
        lp = lp * 0.68 + white * 0.32;
        const sample = lp * env;
        channelData[i] = sample;
        sumSq += sample * sample;
      }
      const rms = Math.sqrt(sumSq / length) || 1;
      const targetRms = 0.16;
      const scale = targetRms / rms;
      for (let i = 0; i < length; i++) {
        channelData[i] *= scale;
      }
    }
    return impulse;
  }

  function createPinkNoiseBuffer(ctx, durationSec) {
    const sampleRate = ctx.sampleRate;
    const length = Math.max(1, Math.floor(sampleRate * durationSec));
    const buffer = ctx.createBuffer(2, length, sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const out = buffer.getChannelData(ch);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.045;
        b6 = white * 0.115926;
        out[i] = Math.max(-0.9, Math.min(0.9, pink));
      }
    }
    return buffer;
  }

  function ensureAudioGraph() {
    if (audioCtx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AudioCtx();

    inputMix = audioCtx.createGain();
    inputMix.gain.value = 1.0;

    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 128;
    fftData = new Uint8Array(analyser.frequencyBinCount);
    timeData = new Uint8Array(analyser.fftSize);

    frontBackLpf = audioCtx.createBiquadFilter();
    frontBackLpf.type = 'lowpass';
    frontBackLpf.frequency.value = 16000;
    frontBackLpf.Q.value = 0.707;

    elevPeaking = audioCtx.createBiquadFilter();
    elevPeaking.type = 'peaking';
    elevPeaking.frequency.value = 7500;
    elevPeaking.Q.value = 1.4;
    elevPeaking.gain.value = 0;

    panner = audioCtx.createPanner();
    panner.panningModel = 'HRTF';
    // Keep distance attenuation off so Movement Scale changes spatial cues, not volume
    panner.distanceModel = 'linear';
    panner.refDistance = 1;
    panner.maxDistance = 10000;
    panner.rolloffFactor = 0;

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

    wetDirectGain = audioCtx.createGain();
    wetDirectGain.gain.value = 1.0;

    reverbSendGain = audioCtx.createGain();
    reverbSendGain.gain.value = 0.15;

    convolver = audioCtx.createConvolver();
    convolver.normalize = true;
    convolver.buffer = createReverbImpulse(audioCtx, 1.2);

    wetMasterGain = audioCtx.createGain();
    dryGain = audioCtx.createGain();
    outputVolumeGain = audioCtx.createGain();
    outputVolumeGain.gain.value = Number.isFinite(config.volume) ? config.volume : 1.0;

    inputMix.connect(analyser);

    // Wet spatial path
    analyser.connect(frontBackLpf);
    frontBackLpf.connect(elevPeaking);
    elevPeaking.connect(panner);
    panner.connect(wetDirectGain);
    wetDirectGain.connect(wetMasterGain);

    // Reverb send path
    panner.connect(reverbSendGain);
    reverbSendGain.connect(convolver);
    convolver.connect(wetMasterGain);

    wetMasterGain.connect(outputVolumeGain);

    // Dry bypass path
    analyser.connect(dryGain);
    dryGain.connect(outputVolumeGain);

    outputVolumeGain.connect(audioCtx.destination);
    applyGains();
  }

  function applyGains() {
    if (!audioCtx || !wetMasterGain || !dryGain || !outputVolumeGain) return;
    const now = audioCtx.currentTime;
    const wet = config.enabled ? 1 : 0;
    const dry = config.enabled ? 0 : 1;
    const vol = Number.isFinite(config.volume) ? Math.max(0, Math.min(1.5, config.volume)) : 1.0;
    wetMasterGain.gain.setTargetAtTime(wet, now, 0.02);
    dryGain.gain.setTargetAtTime(dry, now, 0.02);
    outputVolumeGain.gain.setTargetAtTime(vol, now, 0.02);
  }

  function applySpatialState(pos) {
    if (!audioCtx || !panner) return;
    const now = audioCtx.currentTime;

    if (panner.positionX) {
      panner.positionX.setTargetAtTime(pos.x, now, 0.04);
      panner.positionY.setTargetAtTime(pos.y, now, 0.04);
      panner.positionZ.setTargetAtTime(pos.z, now, 0.04);
    } else {
      panner.setPosition(pos.x, pos.y, pos.z);
    }

    if (MathLib && typeof MathLib.computeAcousticCues === 'function') {
      const cues = MathLib.computeAcousticCues(pos, {
        space: config.space,
        depth: config.depth,
        brightness: config.brightness
      });
      if (frontBackLpf) frontBackLpf.frequency.setTargetAtTime(cues.lowpassHz, now, 0.04);
      if (elevPeaking) elevPeaking.gain.setTargetAtTime(cues.elevGainDb, now, 0.04);
      if (reverbSendGain) reverbSendGain.gain.setTargetAtTime(cues.reverbSend, now, 0.04);
      if (wetDirectGain) wetDirectGain.gain.setTargetAtTime(cues.directCompensation, now, 0.04);
    }
  }

  function stopTestNoiseOnly() {
    testSoundActive = false;
    if (testNoiseNode) {
      try {
        testNoiseNode.stop();
        testNoiseNode.disconnect();
      } catch (_) {}
      testNoiseNode = null;
    }
  }

  function stopCaptureStreamOnly() {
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
  }

  function teardownAll() {
    if (loopInterval) {
      clearInterval(loopInterval);
      loopInterval = null;
    }
    stopTestNoiseOnly();
    stopCaptureStreamOnly();

    if (audioCtx) {
      try { audioCtx.close(); } catch (_) {}
      audioCtx = null;
    }
    inputMix = null;
    analyser = null;
    frontBackLpf = null;
    elevPeaking = null;
    panner = null;
    wetDirectGain = null;
    reverbSendGain = null;
    convolver = null;
    wetMasterGain = null;
    dryGain = null;
    outputVolumeGain = null;
    fftData = null;
    timeData = null;
  }

  function computeAudioLevel() {
    if (!analyser || !timeData) return 0;
    analyser.getByteTimeDomainData(timeData);
    let sum = 0;
    for (let i = 0; i < timeData.length; i++) {
      const n = (timeData[i] - 128) / 128;
      sum += n * n;
    }
    const rms = Math.sqrt(sum / timeData.length);
    return Math.min(1, rms * 3.2);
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
        const radius = Number.isFinite(config.width) ? config.width : config.sens;
        target = MathLib.computeOrbitTarget(
          clockT,
          config.orbitType,
          radius,
          config.speed,
          config.direction
        );
      }

      currentPos = MathLib ? MathLib.smoothPosition(currentPos, target, dt) : target;

      if (config.enabled) {
        applySpatialState(currentPos);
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
              fft,
              level: computeAudioLevel(),
              testSoundActive
            }
          })
          .catch(() => {});
      }
    }, 20);
  }

  async function startCapture(streamId, incomingConfig, shouldStreamTelemetry) {
    stopTestNoiseOnly();
    stopCaptureStreamOnly();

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

    ensureAudioGraph();
    srcNode = audioCtx.createMediaStreamSource(captureStream);
    srcNode.connect(inputMix);

    if (audioCtx.state === 'suspended') {
      await audioCtx.resume().catch(() => {});
    }
    applyGains();
    applySpatialState(currentPos);

    const audioTrack = captureStream.getAudioTracks()[0];
    if (audioTrack) {
      audioTrack.onended = () => {
        stopCaptureStreamOnly();
        if (!testSoundActive) {
          teardownAll();
        }
        chrome.runtime.sendMessage({ type: 'OFFSCREEN_CAPTURE_ENDED' }).catch(() => {});
      };
    }

    startLoop();
  }

  async function startTestSound(incomingConfig, shouldStreamTelemetry) {
    stopCaptureStreamOnly();
    stopTestNoiseOnly();

    if (incomingConfig) {
      config = { ...config, ...incomingConfig };
    }
    if (typeof shouldStreamTelemetry === 'boolean') {
      telemetryEnabled = shouldStreamTelemetry;
    }

    ensureAudioGraph();
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume().catch(() => {});
    }

    const buffer = createPinkNoiseBuffer(audioCtx, 4.0);
    testNoiseNode = audioCtx.createBufferSource();
    testNoiseNode.buffer = buffer;
    testNoiseNode.loop = true;
    testNoiseNode.connect(inputMix);
    testNoiseNode.start();
    testSoundActive = true;

    applyGains();
    applySpatialState(currentPos);
    startLoop();
  }

  function applyConfigUpdate(partial) {
    if (partial) {
      config = {
        ...config,
        ...partial,
        target: partial.target ? { ...config.target, ...partial.target } : config.target
      };
    }
    applyGains();
    if (config.enabled) {
      applySpatialState(currentPos);
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return false;

    if (msg.type === 'OFFSCREEN_START_CAPTURE') {
      startCapture(msg.streamId, msg.config, msg.telemetryEnabled)
        .then(() => sendResponse({ ok: true }))
        .catch((err) => {
          teardownAll();
          sendResponse({ ok: false, error: err && err.message ? err.message : 'Tab capture failed.' });
        });
      return true;
    }

    if (msg.type === 'OFFSCREEN_STOP_CAPTURE') {
      stopCaptureStreamOnly();
      if (!testSoundActive) teardownAll();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'OFFSCREEN_START_TEST_SOUND') {
      startTestSound(msg.config, msg.telemetryEnabled)
        .then(() => sendResponse({ ok: true }))
        .catch((err) => {
          stopTestNoiseOnly();
          sendResponse({ ok: false, error: err && err.message ? err.message : 'Test sound failed.' });
        });
      return true;
    }

    if (msg.type === 'OFFSCREEN_STOP_TEST_SOUND') {
      stopTestNoiseOnly();
      if (!captureStream) teardownAll();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'OFFSCREEN_UPDATE_CONFIG' || msg.type === 'OFFSCREEN_UPDATE_CONFIG_DIFF') {
      applyConfigUpdate(msg.diff || msg.config);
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
