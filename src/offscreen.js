(function () {
  'use strict';

  const MathLib = globalThis.LocoSpatialMath;
  const headVideo = document.getElementById('headVideo');

  // Audio state
  let captureStream = null;
  let testNoiseNode = null;
  let testSoundActive = false;

  let audioCtx = null;
  let srcNode = null;
  let inputMix = null;
  let analyser = null;
  let frontBackLpf = null;
  let elevPeaking = null;
  let warmthShelf = null;
  let panner = null;
  let wetDirectGain = null;
  let reverbSendGain = null;
  let convolver = null;
  let wetMasterGain = null;
  let dryGain = null;
  let outputVolumeGain = null;
  let fftData = null;
  let timeData = null;

  // Head tracking state (runs persistently in offscreen even when popup closes)
  let camStream = null;
  let camReady = false;
  let modelsReady = false;
  let tfBackend = null;
  let faceLocked = false;
  let rawYaw = 0;
  let rawPitch = 0;
  let baselineYaw = 0;
  let baselinePitch = 0;
  let hasBaseline = false;
  let filteredHead = { yaw: 0, pitch: 0 };
  let headLoopTimer = null;
  let detectBusy = false;

  // Shared loop & telemetry state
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
    sensitivity: 3,
    headSmoothing: 0.25,
    headDeadZone: 0.025,
    invertX: false,
    invertY: false,
    calibration: null,
    space: 0.6,
    depth: 0.8,
    brightness: 0.6,
    warmth: 0.5,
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
        const env = Math.pow(1 - t, 2.8) * Math.exp(-3.4 * t);
        const white = Math.random() * 2 - 1;
        lp = lp * 0.68 + white * 0.32;
        const sample = lp * env;
        channelData[i] = sample;
        sumSq += sample * sample;
      }
      const rms = Math.sqrt(sumSq / length) || 1;
      const scale = 0.16 / rms;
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

    warmthShelf = audioCtx.createBiquadFilter();
    warmthShelf.type = 'lowshelf';
    warmthShelf.frequency.value = 180;
    warmthShelf.gain.value = 0;

    panner = audioCtx.createPanner();
    panner.panningModel = 'HRTF';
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

    analyser.connect(frontBackLpf);
    frontBackLpf.connect(elevPeaking);
    elevPeaking.connect(warmthShelf);
    warmthShelf.connect(panner);
    panner.connect(wetDirectGain);
    wetDirectGain.connect(wetMasterGain);

    panner.connect(reverbSendGain);
    reverbSendGain.connect(convolver);
    convolver.connect(wetMasterGain);

    wetMasterGain.connect(outputVolumeGain);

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
        brightness: config.brightness,
        warmth: config.warmth
      });
      if (frontBackLpf) frontBackLpf.frequency.setTargetAtTime(cues.lowpassHz, now, 0.04);
      if (elevPeaking) elevPeaking.gain.setTargetAtTime(cues.elevGainDb, now, 0.04);
      if (warmthShelf) warmthShelf.gain.setTargetAtTime(cues.warmthGainDb, now, 0.04);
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

  function teardownAudioOnly() {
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
    warmthShelf = null;
    panner = null;
    wetDirectGain = null;
    reverbSendGain = null;
    convolver = null;
    wetMasterGain = null;
    dryGain = null;
    outputVolumeGain = null;
    fftData = null;
    timeData = null;

    if (!camReady && loopInterval) {
      clearInterval(loopInterval);
      loopInterval = null;
    }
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

  // ---------- HEAD TRACKING (OFFSCREEN) ----------
  function avgPoint(points) {
    let x = 0;
    let y = 0;
    points.forEach((p) => {
      x += p.x;
      y += p.y;
    });
    return { x: x / points.length, y: y / points.length };
  }

  async function loadFaceModels() {
    if (modelsReady) return tfBackend;
    if (faceapi.tf && typeof faceapi.tf.setBackend === 'function') {
      let webglOk = false;
      try {
        await faceapi.tf.setBackend('webgl');
        await faceapi.tf.ready();
        webglOk = faceapi.tf.getBackend() === 'webgl';
      } catch (_) {
        webglOk = false;
      }

      if (!webglOk) {
        await faceapi.tf.setBackend('cpu');
        await faceapi.tf.ready();
        tfBackend = 'cpu';
      } else {
        tfBackend = 'webgl';
      }
    } else {
      tfBackend = 'cpu';
    }

    const modelPath = new URL(chrome.runtime.getURL('models')).pathname;
    await faceapi.nets.tinyFaceDetector.loadFromUri(modelPath);
    await faceapi.nets.faceLandmark68TinyNet.loadFromUri(modelPath);
    modelsReady = true;
    return tfBackend;
  }

  function stopHeadTracking() {
    if (headLoopTimer) {
      clearInterval(headLoopTimer);
      headLoopTimer = null;
    }
    detectBusy = false;
    if (camStream) {
      camStream.getTracks().forEach((tr) => {
        try { tr.stop(); } catch (_) {}
      });
      camStream = null;
    }
    if (headVideo) {
      headVideo.srcObject = null;
    }
    camReady = false;
    faceLocked = false;
    hasBaseline = false;
    filteredHead = { yaw: 0, pitch: 0 };

    if (!captureStream && !testSoundActive && loopInterval) {
      clearInterval(loopInterval);
      loopInterval = null;
    }
  }

  function startHeadDetectionLoop() {
    if (headLoopTimer) clearInterval(headLoopTimer);
    headLoopTimer = setInterval(async () => {
      if (!camReady || !modelsReady || detectBusy) return;
      if (!headVideo || headVideo.readyState < 2 || headVideo.videoWidth <= 0) return;

      detectBusy = true;
      try {
        let det = await faceapi
          .detectSingleFace(
            headVideo,
            new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.25 })
          )
          .withFaceLandmarks(true);

        if (!det) {
          det = await faceapi
            .detectSingleFace(
              headVideo,
              new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.16 })
            )
            .withFaceLandmarks(true);
        }

        if (det) {
          faceLocked = true;
          const lm = det.landmarks;
          if (MathLib && typeof MathLib.estimateHeadPoseFromLandmarks === 'function') {
            const pose = MathLib.estimateHeadPoseFromLandmarks({
              leftEye: lm.getLeftEye(),
              rightEye: lm.getRightEye(),
              nose: lm.getNose(),
              mouth: lm.getMouth()
            });
            rawYaw = pose.rawYaw;
            rawPitch = pose.rawPitch;
          } else {
            const leftEye = avgPoint(lm.getLeftEye());
            const rightEye = avgPoint(lm.getRightEye());
            const nose = avgPoint(lm.getNose());

            const eyeMid = { x: (leftEye.x + rightEye.x) / 2, y: (leftEye.y + rightEye.y) / 2 };
            const eyeDx = rightEye.x - leftEye.x;
            const eyeDy = rightEye.y - leftEye.y;
            const eyeDist = Math.hypot(eyeDx, eyeDy) || 1;
            const noseDx = nose.x - eyeMid.x;
            const noseDy = nose.y - eyeMid.y;

            rawYaw = (noseDx * eyeDx + noseDy * eyeDy) / (eyeDist * eyeDist);
            const perpDx = -eyeDy;
            const perpDy = eyeDx;
            rawPitch = -(noseDx * perpDx + noseDy * perpDy) / (eyeDist * eyeDist);
          }

          if (!hasBaseline) {
            baselineYaw = rawYaw;
            baselinePitch = rawPitch;
            hasBaseline = true;
          }

          if (config.mode === 'track' && MathLib) {
            const filtered = MathLib.applyHeadTrackingFilter(
              rawYaw,
              rawPitch,
              { yaw: baselineYaw, pitch: baselinePitch },
              filteredHead,
              {
                calibration: config.calibration,
                deadZone: config.headDeadZone,
                smoothing: config.headSmoothing,
                sensitivity: config.sensitivity,
                invertX: config.invertX,
                invertY: config.invertY
              }
            );
            filteredHead = { yaw: filtered.yaw, pitch: filtered.pitch };
            config.target = { x: filtered.x, y: filtered.y, z: filtered.z };
          }
        } else {
          faceLocked = false;
        }
      } catch (_) {
      } finally {
        detectBusy = false;
      }
    }, 50);
  }

  async function startHeadTracking(incomingConfig, shouldStreamTelemetry) {
    if (incomingConfig) {
      config = { ...config, ...incomingConfig };
    }
    if (typeof shouldStreamTelemetry === 'boolean') telemetryEnabled = shouldStreamTelemetry;

    if (config.calibration && Number.isFinite(config.calibration.centerYaw)) {
      baselineYaw = config.calibration.centerYaw;
      baselinePitch = config.calibration.centerPitch;
      hasBaseline = true;
    }

    if (!camReady) {
      camStream = await navigator.mediaDevices.getUserMedia({
        video: { width: 320, height: 240 },
        audio: false
      });
      headVideo.srcObject = camStream;
      await headVideo.play().catch(() => {});
      camReady = true;

      try {
        await loadFaceModels();
      } catch (err) {
        stopHeadTracking();
        throw err;
      }
    }

    startHeadDetectionLoop();
    startLoop();
    return tfBackend;
  }

  function recenterHead() {
    baselineYaw = rawYaw;
    baselinePitch = rawPitch;
    hasBaseline = true;
    filteredHead = { yaw: 0, pitch: 0 };
  }

  function startLoop() {
    if (loopInterval) return;
    lastTickMs = performance.now();
    lastTelemetryMs = 0;

    loopInterval = setInterval(() => {
      if (!audioCtx && !camReady) return;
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

      if (audioCtx && panner && config.enabled) {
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
              testSoundActive,
              headState: {
                camReady,
                faceLocked,
                rawYaw,
                rawPitch,
                backend: tfBackend
              }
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
        teardownAudioOnly();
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
    if (!partial) return;
    config = {
      ...config,
      ...partial,
      target: partial.target ? { ...config.target, ...partial.target } : config.target
    };
    if (partial.mode && partial.mode !== 'track' && camReady) {
      stopHeadTracking();
    }
    if (partial.calibration && Number.isFinite(partial.calibration.centerYaw)) {
      baselineYaw = partial.calibration.centerYaw;
      baselinePitch = partial.calibration.centerPitch;
      hasBaseline = true;
      filteredHead = { yaw: 0, pitch: 0 };
    } else if (partial.calibration === null) {
      baselineYaw = rawYaw;
      baselinePitch = rawPitch;
      hasBaseline = faceLocked;
      filteredHead = { yaw: 0, pitch: 0 };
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
          teardownAudioOnly();
          sendResponse({ ok: false, error: err && err.message ? err.message : 'Tab capture failed.' });
        });
      return true;
    }

    if (msg.type === 'OFFSCREEN_STOP_CAPTURE') {
      stopCaptureStreamOnly();
      if (!testSoundActive) teardownAudioOnly();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'OFFSCREEN_START_TEST_SOUND') {
      startTestSound(msg.config, msg.telemetryEnabled)
        .then(() => sendResponse({ ok: true }))
        .catch((err) => {
          stopTestNoiseOnly();
          if (!captureStream) teardownAudioOnly();
          sendResponse({ ok: false, error: err && err.message ? err.message : 'Test sound failed.' });
        });
      return true;
    }

    if (msg.type === 'OFFSCREEN_STOP_TEST_SOUND') {
      stopTestNoiseOnly();
      if (!captureStream) teardownAudioOnly();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'OFFSCREEN_START_HEAD_TRACKING') {
      startHeadTracking(msg.config, msg.telemetryEnabled)
        .then((backend) => sendResponse({ ok: true, camReady, backend }))
        .catch((err) => {
          const name = err && err.name ? err.name : '';
          const message = err && err.message ? err.message : String(err);
          sendResponse({
            ok: false,
            errorName: name,
            error: name ? `${name}: ${message}` : message
          });
        });
      return true;
    }

    if (msg.type === 'OFFSCREEN_STOP_HEAD_TRACKING') {
      stopHeadTracking();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'OFFSCREEN_RECENTER_HEAD') {
      recenterHead();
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
