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

  /**
   * Filters raw yaw/pitch head tracking readings with baseline offset,
   * dead zone, exponential smoothing, axis inversion, and sensitivity.
   */
  function applyHeadTrackingFilter(rawYaw, rawPitch, baseline, prevSmoothed, opts) {
    const o = opts || {};
    const deadZone = Number.isFinite(o.deadZone) ? clamp(o.deadZone, 0, 0.25) : 0.025;
    const smoothing = Number.isFinite(o.smoothing) ? clamp(o.smoothing, 0.05, 1) : 0.25;
    const sens = Number.isFinite(o.sensitivity) ? clamp(o.sensitivity, 0.5, 12) : 3;
    const signX = o.invertX ? 1 : -1;
    const signY = o.invertY ? 1 : -1;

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
   * - 2d: left/right sweep only
   * - 4d: full horizontal circle with radius breathing between 0.6x and 1.4x
   * - 8d: 4D horizontal breathing circle plus slower, larger-amplitude elevation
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

    // 8D: independent slower elevation frequency (0.37x) with larger amplitude (1.15x)
    const y = Math.sin(t * 0.37) * (safeRadius * 1.15);
    return { x, y, z };
  }

  /**
   * Computes psychoacoustic cues (front/back LPF, elevation 7.5kHz peaking EQ,
   * distance/backness reverb send, and loudness-matched direct compensation)
   * so 2D, 4D, and 8D sound clearly distinct while keeping volume independent of radius.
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

    const dist = Math.hypot(x, y, z) || 0.001;
    // 0 when directly in front (-Z), 1 when directly behind (+Z)
    const backness = clamp((z / dist + 1) / 2, 0, 1);
    const elevNorm = clamp(y / dist, -1, 1);
    const distNorm = clamp((dist - 0.6) / 10, 0, 1);

    // Front (~16 kHz) -> behind (~5 kHz at depth=0.8) + slight distance air damping
    const depthScale = clamp(depth / 0.8, 0, 1.15);
    const lowpassHz = clamp(16000 - backness * 11000 * depthScale - distNorm * 800 * depth, 3200, 18000);

    // Peaking EQ around 7.5 kHz rises with elevation
    const elevGainDb = clamp(elevNorm * 6.5 * (0.35 + 0.65 * brightness), -4.5, 7.5);

    // Reverb send rises with distance and when behind the listener
    const rawSend = (0.06 + 0.36 * distNorm + 0.3 * backness) * (0.15 + 1.15 * space);
    const reverbSend = space <= 0.001 ? 0 : clamp(rawSend, 0, 0.85);

    // Compensate direct path slightly as reverb increases so total wet loudness stays constant
    const directCompensation = clamp(1 / Math.sqrt(1 + reverbSend * reverbSend * 0.55), 0.72, 1);

    return {
      lowpassHz,
      elevGainDb,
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
