(function (root) {
  'use strict';

  function clamp(val, min, max) {
    if (!Number.isFinite(val)) return min;
    return Math.max(min, Math.min(max, val));
  }

  function applyDeadZone(delta, deadZone) {
    if (!Number.isFinite(delta)) return 0;
    const dz = Number.isFinite(deadZone) && deadZone > 0 ? deadZone : 0;
    const abs = Math.abs(delta);
    if (abs <= dz) return 0;
    return Math.sign(delta) * (abs - dz);
  }

  function avgPoints(points) {
    if (!Array.isArray(points) || points.length === 0) return { x: 0, y: 0 };
    let x = 0;
    let y = 0;
    for (let i = 0; i < points.length; i++) {
      x += points[i].x;
      y += points[i].y;
    }
    return { x: x / points.length, y: y / points.length };
  }

  /**
   * Estimates roll-invariant rawYaw and rawPitch from facial landmarks.
   * Uses the nose-to-mouth vertical ratio so downward tilt does not saturate or reverse.
   */
  function estimateHeadPoseFromLandmarks(landmarks) {
    const lm = landmarks || {};
    const leftEyeCenter = avgPoints(lm.leftEye);
    const rightEyeCenter = avgPoints(lm.rightEye);
    const eyeMid = {
      x: (leftEyeCenter.x + rightEyeCenter.x) / 2,
      y: (leftEyeCenter.y + rightEyeCenter.y) / 2
    };

    const eyeDx = rightEyeCenter.x - leftEyeCenter.x;
    const eyeDy = rightEyeCenter.y - leftEyeCenter.y;
    const eyeDist = Math.hypot(eyeDx, eyeDy) || 1;
    const eyeUx = eyeDx / eyeDist;
    const eyeUy = eyeDy / eyeDist;
    const perpUx = -eyeDy / eyeDist;
    const perpUy = eyeDx / eyeDist;

    const noseTip = Array.isArray(lm.nose) && lm.nose.length >= 4 ? lm.nose[3] : avgPoints(lm.nose);
    const noseDx = noseTip.x - eyeMid.x;
    const noseDy = noseTip.y - eyeMid.y;

    const rawYaw = (noseDx * eyeUx + noseDy * eyeUy) / eyeDist;
    const noseAlongDown = noseDx * perpUx + noseDy * perpUy;

    let mouthAnchor = null;
    if (Array.isArray(lm.mouth) && lm.mouth.length >= 7) {
      mouthAnchor = {
        x: (lm.mouth[0].x + lm.mouth[6].x) / 2,
        y: (lm.mouth[0].y + lm.mouth[6].y) / 2
      };
    } else if (Array.isArray(lm.mouth) && lm.mouth.length > 0) {
      mouthAnchor = avgPoints(lm.mouth);
    }

    let rawPitch;
    if (mouthAnchor) {
      const mouthAlongDown =
        (mouthAnchor.x - eyeMid.x) * perpUx + (mouthAnchor.y - eyeMid.y) * perpUy;
      const faceHeight = Math.max(mouthAlongDown, eyeDist * 0.35);
      rawPitch = 0.55 - noseAlongDown / faceHeight;
    } else {
      rawPitch = 0.45 - noseAlongDown / eyeDist;
    }

    return {
      rawYaw: Number.isFinite(rawYaw) ? rawYaw : 0,
      rawPitch: Number.isFinite(rawPitch) ? rawPitch : 0
    };
  }

  /**
   * Builds a 5-point head tracking calibration profile from { center, left, right, up, down }.
   * Auto-detects camera polarity and normalizes asymmetric left/right/up/down travel spans.
   */
  function computeCalibrationProfile(samples) {
    const s = samples || {};
    const centerYaw = s.center && Number.isFinite(s.center.yaw) ? s.center.yaw : 0;
    const centerPitch = s.center && Number.isFinite(s.center.pitch) ? s.center.pitch : 0;

    const leftYaw = s.left && Number.isFinite(s.left.yaw) ? s.left.yaw : centerYaw - 0.12;
    const rightYaw = s.right && Number.isFinite(s.right.yaw) ? s.right.yaw : centerYaw + 0.12;
    const upPitch = s.up && Number.isFinite(s.up.pitch) ? s.up.pitch : centerPitch + 0.08;
    const downPitch = s.down && Number.isFinite(s.down.pitch) ? s.down.pitch : centerPitch - 0.08;

    const leftDelta = leftYaw - centerYaw;
    const rightDelta = rightYaw - centerYaw;
    const yawSign = rightDelta - leftDelta >= 0 ? 1 : -1;

    const upDelta = upPitch - centerPitch;
    const downDelta = downPitch - centerPitch;
    const pitchSign = upDelta - downDelta >= 0 ? 1 : -1;

    const signedLeft = -leftDelta * yawSign;
    const signedRight = rightDelta * yawSign;
    const signedUp = upDelta * pitchSign;
    const signedDown = -downDelta * pitchSign;

    const leftSpan = clamp(
      signedLeft >= 0.025 ? signedLeft : signedRight >= 0.025 ? signedRight : Math.abs(leftDelta),
      0.025,
      1.5
    );
    const rightSpan = clamp(
      signedRight >= 0.025 ? signedRight : signedLeft >= 0.025 ? signedLeft : Math.abs(rightDelta),
      0.025,
      1.5
    );
    const upSpan = clamp(
      signedUp >= 0.025 ? signedUp : signedDown >= 0.025 ? signedDown : Math.abs(upDelta),
      0.025,
      1.5
    );
    const downSpan = clamp(
      signedDown >= 0.025 ? signedDown : signedUp >= 0.025 ? signedUp : Math.abs(downDelta),
      0.025,
      1.5
    );

    return {
      version: 2,
      centerYaw,
      centerPitch,
      yawSign,
      leftSpan,
      rightSpan,
      pitchSign,
      upSpan,
      downSpan,
      calibratedAt: Date.now()
    };
  }

  /**
   * Filters raw yaw/pitch head tracking readings with baseline offset,
   * optional 5-point calibration profile, dead zone, exponential smoothing,
   * axis inversion, and sensitivity.
   */
  function applyHeadTrackingFilter(rawYaw, rawPitch, baseline, prevSmoothed, opts) {
    const o = opts || {};
    const smoothing = Number.isFinite(o.smoothing) ? clamp(o.smoothing, 0.05, 1) : 0.25;
    const sens = Number.isFinite(o.sensitivity) ? clamp(o.sensitivity, 0.5, 12) : 3;
    const cal = o.calibration && Number.isFinite(o.calibration.leftSpan) ? o.calibration : null;

    if (cal) {
      const baseYaw = baseline && Number.isFinite(baseline.yaw) ? baseline.yaw : cal.centerYaw;
      const basePitch = baseline && Number.isFinite(baseline.pitch) ? baseline.pitch : cal.centerPitch;

      const signedYaw = ((Number.isFinite(rawYaw) ? rawYaw : baseYaw) - baseYaw) * (cal.yawSign || 1);
      const signedPitch = ((Number.isFinite(rawPitch) ? rawPitch : basePitch) - basePitch) * (cal.pitchSign || 1);

      const rawNormYaw = clamp(
        signedYaw / (signedYaw >= 0 ? cal.rightSpan : cal.leftSpan),
        -1.25,
        1.25
      );
      const rawNormPitch = clamp(
        signedPitch / (signedPitch >= 0 ? cal.upSpan : cal.downSpan),
        -1.25,
        1.25
      );

      const normDz = clamp((Number.isFinite(o.deadZone) ? o.deadZone : 0.025) * 4, 0, 0.4);
      const activeYaw = applyDeadZone(rawNormYaw, normDz);
      const activePitch = applyDeadZone(rawNormPitch, normDz);

      const prevYaw = prevSmoothed && Number.isFinite(prevSmoothed.yaw) ? prevSmoothed.yaw : 0;
      const prevPitch = prevSmoothed && Number.isFinite(prevSmoothed.pitch) ? prevSmoothed.pitch : 0;

      const yaw = prevYaw + (activeYaw - prevYaw) * smoothing;
      const pitch = prevPitch + (activePitch - prevPitch) * smoothing;

      // Positive yawSign-normalized means user turned right -> sound pans left (-X)
      const signX = o.invertX ? 1 : -1;
      // Positive pitchSign-normalized means user tilted up -> sound moves up (+Y)
      const signY = o.invertY ? -1 : 1;
      const limit = sens * 1.25;

      return {
        yaw: yaw || 0,
        pitch: pitch || 0,
        x: clamp(signX * yaw * sens, -limit, limit) || 0,
        y: clamp(signY * pitch * sens, -limit, limit) || 0,
        z: -2
      };
    }

    const deadZone = Number.isFinite(o.deadZone) ? clamp(o.deadZone, 0, 0.25) : 0.025;
    const signX = o.invertX ? 1 : -1;
    const signY = o.invertY ? -1 : 1;

    const baseYaw = baseline && Number.isFinite(baseline.yaw) ? baseline.yaw : 0;
    const basePitch = baseline && Number.isFinite(baseline.pitch) ? baseline.pitch : 0;

    const activeYaw = applyDeadZone((Number.isFinite(rawYaw) ? rawYaw : baseYaw) - baseYaw, deadZone);
    const activePitch = applyDeadZone((Number.isFinite(rawPitch) ? rawPitch : basePitch) - basePitch, deadZone);

    const prevYaw = prevSmoothed && Number.isFinite(prevSmoothed.yaw) ? prevSmoothed.yaw : 0;
    const prevPitch = prevSmoothed && Number.isFinite(prevSmoothed.pitch) ? prevSmoothed.pitch : 0;

    const yaw = prevYaw + (activeYaw - prevYaw) * smoothing;
    const pitch = prevPitch + (activePitch - prevPitch) * smoothing;

    const limit = sens * 1.5;
    return {
      yaw: yaw || 0,
      pitch: pitch || 0,
      x: clamp(signX * yaw * sens * 3.5, -limit, limit) || 0,
      y: clamp(signY * pitch * sens * 3.5, -limit, limit) || 0,
      z: -2
    };
  }

  /**
   * Computes target (x, y, z) coordinates for 2D, 4D, and 8D orbit modes.
   */
  function computeOrbitTarget(clockT, orbitType, radius, speed, direction) {
    const safeT = Number.isFinite(clockT) ? clockT : 0;
    const safeRadius = Number.isFinite(radius) ? clamp(radius, 0.5, 12) : 3;
    const safeSpeed = Number.isFinite(speed) ? clamp(speed, 0.1, 5) : 1;
    const dir = direction === -1 ? -1 : 1;
    const t = safeT * 0.8 * safeSpeed;

    if (orbitType === '2d') {
      return {
        x: Math.sin(dir * t) * safeRadius,
        y: 0,
        z: -2
      };
    }

    const breath = 1 + 0.4 * Math.sin(t * 0.45);
    const effR = safeRadius * breath;
    const x = Math.sin(dir * t) * effR;
    const z = -Math.cos(dir * t) * effR;

    if (orbitType === '4d') {
      return { x, y: 0, z };
    }

    const y = Math.sin(t * 0.37) * (safeRadius * 1.15);
    return { x, y, z };
  }

  /**
   * Computes psychoacoustic cues (front/back LPF, elevation 7.5kHz peaking EQ,
   * distance/backness reverb send, and loudness-matched direct compensation).
   */
  function computeAcousticCues(pos, opts) {
    const p = pos || { x: 0, y: 0, z: -2 };
    const x = Number.isFinite(p.x) ? p.x : 0;
    const y = Number.isFinite(p.y) ? p.y : 0;
    const z = Number.isFinite(p.z) ? p.z : -2;

    const o = opts || {};
    const space = Number.isFinite(o.space) ? clamp(o.space, 0, 1) : 0.6;
    const depth = Number.isFinite(o.depth) ? clamp(o.depth, 0, 1) : 0.8;
    const brightness = Number.isFinite(o.brightness) ? clamp(o.brightness, 0, 1) : 0.6;
    const warmth = Number.isFinite(o.warmth) ? clamp(o.warmth, 0, 1) : 0.5;

    const dist = Math.hypot(x, y, z) || 0.001;
    const backness = clamp((z / dist + 1) / 2, 0, 1);
    const elevNorm = clamp(y / dist, -1, 1);
    const distNorm = clamp((dist - 0.6) / 10, 0, 1);

    const depthScale = clamp(depth / 0.8, 0, 1.15);
    const lowpassHz = clamp(16000 - backness * 11000 * depthScale - distNorm * 800 * depth, 3200, 18000);
    const elevGainDb = clamp(elevNorm * 6.5 * (0.35 + 0.65 * brightness), -4.5, 7.5);
    // Warmth low-shelf around 180 Hz: 0.5 = 0 dB neutral, 0 = -4 dB, 1 = +5 dB
    const warmthGainDb = warmth >= 0.5 ? (warmth - 0.5) * 10 : (warmth - 0.5) * 8;

    const rawSend = (0.06 + 0.36 * distNorm + 0.3 * backness) * (0.15 + 1.15 * space);
    const reverbSend = space <= 0.001 ? 0 : clamp(rawSend, 0, 0.85);
    const directCompensation = clamp(1 / Math.sqrt(1 + reverbSend * reverbSend * 0.55), 0.72, 1);

    return {
      lowpassHz,
      elevGainDb,
      warmthGainDb,
      reverbSend,
      directCompensation
    };
  }

  /**
   * Frame-rate-independent exponential smoothing matching 0.15 per 60Hz frame.
   */
  function smoothPosition(current, target, dt) {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 1 / 60;
    const alpha = clamp(1 - Math.pow(1 - 0.15, safeDt * 60), 0, 1);

    const cx = current && Number.isFinite(current.x) ? current.x : 0;
    const cy = current && Number.isFinite(current.y) ? current.y : 0;
    const cz = current && Number.isFinite(current.z) ? current.z : -2;

    const tx = target && Number.isFinite(target.x) ? target.x : 0;
    const ty = target && Number.isFinite(target.y) ? target.y : 0;
    const tz = target && Number.isFinite(target.z) ? target.z : -2;

    return {
      x: cx + (tx - cx) * alpha,
      y: cy + (ty - cy) * alpha,
      z: cz + (tz - cz) * alpha
    };
  }

  const api = {
    clamp,
    estimateHeadPoseFromLandmarks,
    computeCalibrationProfile,
    applyHeadTrackingFilter,
    computeOrbitTarget,
    computeAcousticCues,
    smoothPosition
  };

  root.LocoSpatialMath = api;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
