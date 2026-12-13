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
   * Computes the target (x, y, z) spatial coordinate for Auto Orbit mode.
   */
  function computeOrbitTarget(clockT, orbitType, radius, speed) {
    const safeT = Number.isFinite(clockT) ? clockT : 0;
    const safeRadius = Number.isFinite(radius) ? radius : 3;
    const safeSpeed = Number.isFinite(speed) ? speed : 1;
    const t = safeT * 0.8 * safeSpeed;

    if (orbitType === '2d') {
      return {
        x: Math.sin(t) * safeRadius,
        y: 0,
        z: -2
      };
    }

    if (orbitType === '4d') {
      return {
        x: Math.sin(t) * safeRadius,
        y: 0,
        z: -Math.cos(t) * safeRadius
      };
    }

    return {
      x: Math.sin(t) * safeRadius,
      y: Math.sin(t * 2) * (safeRadius * 0.75),
      z: -Math.cos(t) * safeRadius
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
    smoothPosition
  };

  root.LocoSpatialMath = api;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
