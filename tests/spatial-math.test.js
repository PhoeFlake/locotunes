'use strict';

const assert = require('assert');
const math = require('../src/spatial-math.js');

// --- Uncalibrated head tracking filter ---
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

const outsideDz = math.applyHeadTrackingFilter(
  0.125,
  0.075,
  { yaw: 0, pitch: 0 },
  { yaw: 0, pitch: 0 },
  { deadZone: 0.025, smoothing: 0.25, sensitivity: 3 }
);
assert(Math.abs(outsideDz.yaw - 0.025) < 1e-6);
assert(Math.abs(outsideDz.pitch - 0.0125) < 1e-6);
assert(outsideDz.x < 0);
assert(outsideDz.y > 0);

const inverted = math.applyHeadTrackingFilter(
  0.125,
  0.075,
  { yaw: 0, pitch: 0 },
  { yaw: 0, pitch: 0 },
  { deadZone: 0.025, smoothing: 0.25, sensitivity: 3, invertX: true, invertY: true }
);
assert(inverted.x > 0);
assert(inverted.y < 0);

// --- 5-point calibration profile & calibrated filtering ---
const calNormal = math.computeCalibrationProfile({
  center: { yaw: 0.02, pitch: -0.05 },
  left: { yaw: -0.18, pitch: -0.05 },
  right: { yaw: 0.22, pitch: -0.05 },
  up: { yaw: 0.02, pitch: 0.15 },
  down: { yaw: 0.02, pitch: -0.15 }
});
assert.strictEqual(calNormal.version, 2);
assert.strictEqual(calNormal.yawSign, 1);
assert.strictEqual(calNormal.pitchSign, 1);
assert(Math.abs(calNormal.leftSpan - 0.2) < 1e-6);
assert(Math.abs(calNormal.rightSpan - 0.2) < 1e-6);
assert(Math.abs(calNormal.upSpan - 0.2) < 1e-6);
assert(Math.abs(calNormal.downSpan - 0.1) < 1e-6);

// When down sample fails to register (near 0 or wrong sign), mirror valid opposite upSpan
const calMirrorDown = math.computeCalibrationProfile({
  center: { yaw: 0, pitch: 0.01 },
  left: { yaw: -0.2, pitch: 0.01 },
  right: { yaw: 0.2, pitch: 0.01 },
  up: { yaw: 0, pitch: 0.23 },
  down: { yaw: 0, pitch: 0.02 }
});
assert.strictEqual(calMirrorDown.version, 2);
assert.strictEqual(calMirrorDown.pitchSign, 1);
assert(Math.abs(calMirrorDown.upSpan - 0.22) < 1e-6);
assert(Math.abs(calMirrorDown.downSpan - 0.22) < 1e-6);

// --- 3D landmark pose estimation across extreme upward/downward pitch, yaw, and roll ---
function project3DFace(pitchDeg, yawDeg, rollDeg) {
  const pitch = (pitchDeg * Math.PI) / 180;
  const yaw = (yawDeg * Math.PI) / 180;
  const roll = (rollDeg * Math.PI) / 180;
  const proj = (p) => {
    const y1 = p.y * Math.cos(pitch) - p.z * Math.sin(pitch);
    const z1 = p.y * Math.sin(pitch) + p.z * Math.cos(pitch);
    const x2 = p.x * Math.cos(yaw) + z1 * Math.sin(yaw);
    const x3 = x2 * Math.cos(roll) - y1 * Math.sin(roll);
    const y3 = x2 * Math.sin(roll) + y1 * Math.cos(roll);
    return { x: 160 + x3 * 80, y: 120 + y3 * 80 };
  };
  const nosePts = [0, 1, 2, 3, 4].map((i) =>
    proj({ x: 0, y: 0.18 + i * 0.1, z: i === 3 ? 0.48 : 0.22 })
  );
  const mouthPts = new Array(7).fill(null).map((_, i) =>
    proj({ x: -0.35 + (i / 6) * 0.7, y: 0.92, z: 0.05 })
  );
  return {
    leftEye: [proj({ x: -0.5, y: 0, z: 0 })],
    rightEye: [proj({ x: 0.5, y: 0, z: 0 })],
    nose: nosePts,
    mouth: mouthPts
  };
}

const pitchAngles = [35, 20, 0, -15, -30, -40];
const pitchPoses = pitchAngles.map((deg) =>
  math.estimateHeadPoseFromLandmarks(project3DFace(deg, 0, 0))
);
for (let i = 1; i < pitchPoses.length; i++) {
  assert(
    pitchPoses[i].rawPitch < pitchPoses[i - 1].rawPitch,
    `Expected rawPitch to decrease monotonically (${pitchAngles[i]}deg vs ${pitchAngles[i - 1]}deg)`
  );
}
const centerPitchPose = pitchPoses[2];
const down30Pose = pitchPoses[4];
const down40Pose = pitchPoses[5];
assert(
  centerPitchPose.rawPitch - down30Pose.rawPitch > 0.18,
  `Expected strong downward pitch delta (>0.18), got ${centerPitchPose.rawPitch - down30Pose.rawPitch}`
);
assert(
  down40Pose.rawPitch < down30Pose.rawPitch,
  'Expected no pitch reversal past -30deg downward tilt'
);

// Roll invariance at +-20 deg roll
const rollPlus = math.estimateHeadPoseFromLandmarks(project3DFace(-25, 0, 20));
const rollMinus = math.estimateHeadPoseFromLandmarks(project3DFace(-25, 0, -20));
const rollZero = math.estimateHeadPoseFromLandmarks(project3DFace(-25, 0, 0));
assert(Math.abs(rollPlus.rawPitch - rollZero.rawPitch) < 1e-6);
assert(Math.abs(rollMinus.rawPitch - rollZero.rawPitch) < 1e-6);

// Yaw monotonicity
const yawLeft = math.estimateHeadPoseFromLandmarks(project3DFace(0, -25, 0));
const yawCenter = math.estimateHeadPoseFromLandmarks(project3DFace(0, 0, 0));
const yawRight = math.estimateHeadPoseFromLandmarks(project3DFace(0, 25, 0));
assert(yawLeft.rawYaw < yawCenter.rawYaw && yawCenter.rawYaw < yawRight.rawYaw);

// Mirrored camera polarity flips yawSign automatically
const calMirrored = math.computeCalibrationProfile({
  center: { yaw: 0, pitch: 0 },
  left: { yaw: 0.25, pitch: 0 },
  right: { yaw: -0.25, pitch: 0 },
  up: { yaw: 0, pitch: -0.1 },
  down: { yaw: 0, pitch: 0.1 }
});
assert.strictEqual(calMirrored.yawSign, -1);
assert.strictEqual(calMirrored.pitchSign, -1);

// Minimum span clamping guards against tiny calibration movements
const calTiny = math.computeCalibrationProfile({
  center: { yaw: 0, pitch: 0 },
  left: { yaw: -0.001, pitch: 0 },
  right: { yaw: 0.001, pitch: 0 },
  up: { yaw: 0, pitch: 0.002 },
  down: { yaw: 0, pitch: -0.002 }
});
assert(calTiny.leftSpan >= 0.025 && calTiny.rightSpan >= 0.025);
assert(calTiny.upSpan >= 0.025 && calTiny.downSpan >= 0.025);

// Calibrated extremes map consistently to ±sensitivity
const calRight = math.applyHeadTrackingFilter(
  0.22,
  -0.05,
  { yaw: calNormal.centerYaw, pitch: calNormal.centerPitch },
  { yaw: 0, pitch: 0 },
  { calibration: calNormal, deadZone: 0, smoothing: 1, sensitivity: 4 }
);
assert(Math.abs(calRight.x - -4) < 1e-6, `Expected -4, got ${calRight.x}`);

const calDown = math.applyHeadTrackingFilter(
  0.02,
  -0.15,
  { yaw: calNormal.centerYaw, pitch: calNormal.centerPitch },
  { yaw: 0, pitch: 0 },
  { calibration: calNormal, deadZone: 0, smoothing: 1, sensitivity: 4 }
);
assert(Math.abs(calDown.y - -4) < 1e-6, `Expected -4 for calibrated down tilt, got ${calDown.y}`);

// --- 2D vs 4D vs 8D orbit trajectories ---
for (let t = 0; t < 20; t += 0.5) {
  const p2 = math.computeOrbitTarget(t, '2d', 4, 1);
  assert.strictEqual(p2.y, 0);
  assert.strictEqual(p2.z, -2);
  assert(Math.abs(p2.x) <= 4.0001);
}

let minR4 = Infinity;
let maxR4 = 0;
for (let t = 0; t < 40; t += 0.1) {
  const p4 = math.computeOrbitTarget(t, '4d', 4, 1);
  assert.strictEqual(p4.y, 0);
  const r4 = Math.hypot(p4.x, p4.z);
  minR4 = Math.min(minR4, r4);
  maxR4 = Math.max(maxR4, r4);
}
assert(minR4 <= 4 * 0.62);
assert(maxR4 >= 4 * 1.38);

let maxY8 = 0;
let ySignChanges = 0;
let prevY = 0;
for (let t = 0; t < 40; t += 0.1) {
  const p8 = math.computeOrbitTarget(t, '8d', 4, 1);
  maxY8 = Math.max(maxY8, Math.abs(p8.y));
  if (t > 0 && ((prevY < 0 && p8.y >= 0) || (prevY > 0 && p8.y <= 0))) {
    ySignChanges++;
  }
  prevY = p8.y;
}
assert(maxY8 > 4 * 1.1);
assert(ySignChanges < 6);

const cw = math.computeOrbitTarget(1.0, '4d', 3, 1, 1);
const ccw = math.computeOrbitTarget(1.0, '4d', 3, 1, -1);
assert(Math.abs(cw.x + ccw.x) < 1e-6 && Math.abs(cw.z - ccw.z) < 1e-6);

// --- Acoustic cues ---
const frontCue = math.computeAcousticCues({ x: 0, y: 0, z: -2 }, { space: 0.6, depth: 0.8, brightness: 0.6 });
const backCue = math.computeAcousticCues({ x: 0, y: 0, z: 2 }, { space: 0.6, depth: 0.8, brightness: 0.6 });
assert(frontCue.lowpassHz > 14000);
assert(backCue.lowpassHz <= 5500);
assert(backCue.reverbSend > frontCue.reverbSend);

const farCue = math.computeAcousticCues({ x: 0, y: 0, z: -9 }, { space: 0.6, depth: 0.8, brightness: 0.6 });
assert(farCue.reverbSend > frontCue.reverbSend);
assert(farCue.directCompensation >= 0.72 && farCue.directCompensation <= 1);

const highCue = math.computeAcousticCues({ x: 0, y: 4, z: -1 }, { brightness: 0.8 });
const lowCue = math.computeAcousticCues({ x: 0, y: -4, z: -1 }, { brightness: 0.8 });
assert(highCue.elevGainDb > 3 && lowCue.elevGainDb < 0);

const warmNeutral = math.computeAcousticCues({ x: 0, y: 0, z: -2 }, { warmth: 0.5 });
const warmRich = math.computeAcousticCues({ x: 0, y: 0, z: -2 }, { warmth: 1.0 });
const warmLean = math.computeAcousticCues({ x: 0, y: 0, z: -2 }, { warmth: 0.0 });
assert.strictEqual(warmNeutral.warmthGainDb, 0);
assert(warmRich.warmthGainDb > 0 && warmLean.warmthGainDb < 0);

const sm = math.smoothPosition({ x: 0, y: 0, z: -2 }, { x: 3, y: 1, z: -4 }, 1 / 60);
assert(Math.abs(sm.x - 0.45) < 1e-6);
assert(Number.isFinite(sm.y) && Number.isFinite(sm.z));

console.log('SPATIAL_MATH_TESTS_OK');
