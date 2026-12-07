import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyBallPixel,
  classifyLineRelativeToStumps,
  DEFAULT_CALIBRATION,
  estimateBallSpeedKph,
  evaluateLbwTrajectory,
  evaluateTipCatch,
  vectorDeflectionDeg,
} from './drsMath';
import type { BallDetection, RecordedFrame } from '../types/drs';

function makeDetection(
  frameIndex: number,
  x: number,
  y: number,
  overrides: Partial<BallDetection> = {},
): BallDetection {
  return {
    frameIndex,
    timestampMs: frameIndex * 33,
    x,
    y,
    radius: 0.018,
    confidence: 0.92,
    velocityX: 0,
    velocityY: 0,
    deflectionDeg: 0,
    ...overrides,
  };
}

test('classifyBallPixel distinguishes red leather, white, and optic tennis balls', () => {
  assert.equal(classifyBallPixel(185, 32, 34, 'RED'), true);
  assert.equal(classifyBallPixel(40, 140, 45, 'RED'), false);

  assert.equal(classifyBallPixel(235, 232, 228, 'WHITE'), true);
  assert.equal(classifyBallPixel(160, 40, 40, 'WHITE'), false);

  assert.equal(classifyBallPixel(195, 220, 45, 'TENNIS'), true);
});

test('vectorDeflectionDeg measures edge deflection angles accurately', () => {
  assert.equal(Math.round(vectorDeflectionDeg(0, 1, 0, 1)), 0);
  assert.equal(Math.round(vectorDeflectionDeg(0, 1, 1, 0)), 90);
  const nick = vectorDeflectionDeg(0.02, 0.1, 0.04, 0.1);
  assert.ok(nick > 8 && nick < 15);
});

test('classifyLineRelativeToStumps accounts for RHB vs LHB stance', () => {
  // Stumps span x = 0.44 .. 0.56
  assert.equal(
    classifyLineRelativeToStumps(0.5, 0.018, DEFAULT_CALIBRATION, 'RHB'),
    'IN_LINE',
  );
  // Left of stumps (0.35): Outside Off for RHB, Outside Leg for LHB
  assert.equal(
    classifyLineRelativeToStumps(0.35, 0.018, DEFAULT_CALIBRATION, 'RHB'),
    'OUTSIDE_OFF',
  );
  assert.equal(
    classifyLineRelativeToStumps(0.35, 0.018, DEFAULT_CALIBRATION, 'LHB'),
    'OUTSIDE_LEG',
  );
});

test('evaluateLbwTrajectory returns OUT for plumb delivery pitching and hitting middle stump', () => {
  const detections: BallDetection[] = [
    makeDetection(0, 0.47, 0.34),
    makeDetection(1, 0.48, 0.48),
    makeDetection(2, 0.49, 0.65), // bounce
    makeDetection(3, 0.495, 0.61),
    makeDetection(4, 0.50, 0.57), // pad impact in line
  ];

  const result = evaluateLbwTrajectory(detections, DEFAULT_CALIBRATION, 'RHB');
  assert.equal(result.pitching, 'IN_LINE');
  assert.equal(result.impact, 'IN_LINE');
  assert.equal(result.wickets, 'HITTING');
  assert.equal(result.verdict, 'OUT');
});

test('evaluateLbwTrajectory returns NOT_OUT when pitched outside leg stump', () => {
  const detections: BallDetection[] = [
    makeDetection(0, 0.66, 0.34),
    makeDetection(1, 0.64, 0.52),
    makeDetection(2, 0.63, 0.66), // pitched outside leg for RHB
    makeDetection(3, 0.58, 0.61),
    makeDetection(4, 0.54, 0.57),
  ];

  const result = evaluateLbwTrajectory(detections, DEFAULT_CALIBRATION, 'RHB');
  assert.equal(result.pitching, 'OUTSIDE_LEG');
  assert.equal(result.verdict, 'NOT_OUT');
});

test('evaluateTipCatch detects synchronized edge spike and clean carry vs turf bounce', () => {
  const frames: RecordedFrame[] = Array.from({ length: 8 }, (_, idx) => ({
    index: idx,
    timestampMs: idx * 33,
    dataUrl: '',
    audioRms: idx === 4 ? 0.48 : 0.03,
    ball: null,
  }));

  const cleanEdgeDetections: BallDetection[] = [
    makeDetection(2, 0.46, 0.45, { deflectionDeg: 1.1 }),
    makeDetection(3, 0.46, 0.5, { deflectionDeg: 1.4 }),
    makeDetection(4, 0.47, 0.54, { deflectionDeg: 11.2 }),
    makeDetection(5, 0.52, 0.56, { deflectionDeg: 2.0 }),
    makeDetection(6, 0.56, 0.57, { deflectionDeg: 1.0 }),
  ];

  const cleanResult = evaluateTipCatch(
    cleanEdgeDetections,
    frames,
    DEFAULT_CALIBRATION,
  );
  assert.equal(cleanResult.edgeDetected, true);
  assert.equal(cleanResult.turfBounceBeforeCatch, false);
  assert.equal(cleanResult.verdict, 'OUT');

  // Now simulate ball bouncing on turf before keeper catch
  const bumpDetections: BallDetection[] = [
    makeDetection(2, 0.46, 0.45, { deflectionDeg: 1.1 }),
    makeDetection(3, 0.46, 0.55, { deflectionDeg: 1.4 }),
    makeDetection(4, 0.47, 0.66, { deflectionDeg: 10.5 }),
    makeDetection(5, 0.51, 0.89, { deflectionDeg: 3.0 }), // hit turf
    makeDetection(6, 0.55, 0.72, { deflectionDeg: 2.0 }), // rose into gloves
  ];

  const bumpResult = evaluateTipCatch(
    bumpDetections,
    frames,
    DEFAULT_CALIBRATION,
  );
  assert.equal(bumpResult.edgeDetected, true);
  assert.equal(bumpResult.turfBounceBeforeCatch, true);
  assert.equal(bumpResult.verdict, 'NOT_OUT');
});

test('estimateBallSpeedKph produces sensible cricket delivery speeds', () => {
  const detections: BallDetection[] = [
    makeDetection(0, 0.48, 0.25),
    makeDetection(5, 0.49, 0.55),
    makeDetection(10, 0.50, 0.78),
  ];
  const kph = estimateBallSpeedKph(detections, 450);
  assert.ok(kph >= 95 && kph <= 150);
});
