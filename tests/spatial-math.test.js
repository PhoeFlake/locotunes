'use strict';

const assert = require('assert');
const math = require('../src/spatial-math.js');

// Dead zone keeps minor jitter centered at zero
const insideDz = math.applyHeadTrackingFilter(
  0.015,
  -0.018,
  { yaw: 0, pitch: 0 },
  { yaw: 0, pitch: 0 },
  { deadZone: 0.025, smoothing: 0.5, sensitivity: 3 }
);
assert.strictEqual(insideDz.yaw, 0);
assert.strictEqual(insideDz.pitch, 0);
assert.strictEqual(insideDz.x, 0);
assert.strictEqual(insideDz.y, 0);

// Outside dead zone smooths step input without jumping straight to full target
const outsideDz = math.applyHeadTrackingFilter(
  0.125,
  -0.075,
  { yaw: 0, pitch: 0 },
  { yaw: 0, pitch: 0 },
  { deadZone: 0.025, smoothing: 0.25, sensitivity: 3 }
);
assert(Math.abs(outsideDz.yaw - 0.025) < 1e-6);
assert(Math.abs(outsideDz.pitch - -0.0125) < 1e-6);
assert(outsideDz.x < 0, 'Positive yaw turns head right -> default negative X pan');
assert(outsideDz.y > 0, 'Negative pitch -> positive Y elevation');

// Axis inversion flips sign cleanly
const inverted = math.applyHeadTrackingFilter(
  0.125,
  -0.075,
  { yaw: 0, pitch: 0 },
  { yaw: 0, pitch: 0 },
  { deadZone: 0.025, smoothing: 0.25, sensitivity: 3, invertX: true, invertY: true }
);
assert(inverted.x > 0);
assert(inverted.y < 0);

// Smooth position sanity
const sm = math.smoothPosition({ x: 0, y: 0, z: -2 }, { x: 3, y: 1, z: -4 }, 1 / 60);
assert(Math.abs(sm.x - 0.45) < 1e-6);
assert(Number.isFinite(sm.y) && Number.isFinite(sm.z));

console.log('SPATIAL_MATH_TESTS_OK');
