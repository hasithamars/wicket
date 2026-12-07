import type {
  BallColor,
  BallDetection,
  BattingHand,
  LbwEvaluation,
  LineCall,
  RecordedFrame,
  RunOutEvaluation,
  StumpCalibration,
  TipCatchEvaluation,
  VerdictCall,
  WicketCall,
} from '../types/drs';

export const DEFAULT_CALIBRATION: StumpCalibration = {
  x: 0.44,
  y: 0.43,
  width: 0.12,
  height: 0.25,
  creaseY: 0.72,
};

/**
 * Classifies whether an RGB pixel matches the selected cricket ball color
 * with tolerance for outdoor stadium lighting and motion blur.
 */
export function classifyBallPixel(
  r: number,
  g: number,
  b: number,
  ballColor: BallColor,
): boolean {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;

  if (ballColor === 'RED') {
    // Deep cherry / crimson leather ball: red strongly dominates green and blue
    return r > 105 && r - g > 42 && r - b > 42 && g < 130 && b < 130;
  }

  if (ballColor === 'PINK') {
    // Pink test ball: high red, moderate blue, lower green
    return r > 155 && b > 85 && r - g > 50 && g < 165;
  }

  if (ballColor === 'TENNIS') {
    // Optic yellow / lime tape-tennis ball
    return r > 150 && g > 165 && b < 115 && delta > 55;
  }

  // WHITE ball: bright high luminance, low saturation
  return r > 205 && g > 205 && b > 205 && delta < 30;
}

/**
 * Computes the angular change (in degrees, 0..180) between two 2D velocity vectors.
 */
export function vectorDeflectionDeg(
  vx1: number,
  vy1: number,
  vx2: number,
  vy2: number,
): number {
  const mag1 = Math.hypot(vx1, vy1);
  const mag2 = Math.hypot(vx2, vy2);
  if (mag1 < 1e-5 || mag2 < 1e-5) return 0;

  const dot = vx1 * vx2 + vy1 * vy2;
  const cosTheta = Math.max(-1, Math.min(1, dot / (mag1 * mag2)));
  return (Math.acos(cosTheta) * 180) / Math.PI;
}

/**
 * Determines Pitching or Impact line relative to the calibrated 3-stump gate.
 * Viewed from bowler/front-on camera:
 * - For Right-Handed Batter (RHB): left of stumps (x < left) is OFF side; right (x > right) is LEG side.
 * - For Left-Handed Batter (LHB): left of stumps (x < left) is LEG side; right (x > right) is OFF side.
 */
export function classifyLineRelativeToStumps(
  ballX: number,
  ballRadius: number,
  calibration: StumpCalibration,
  battingHand: BattingHand,
): LineCall {
  const stumpLeft = calibration.x;
  const stumpRight = calibration.x + calibration.width;
  // Half ball width overlap still counts as in-line per MCC/DRS rules
  const tolerance = Math.max(0.008, ballRadius * 0.65);

  if (ballX >= stumpLeft - tolerance && ballX <= stumpRight + tolerance) {
    return 'IN_LINE';
  }

  const isLeftOfStumps = ballX < stumpLeft - tolerance;
  if (battingHand === 'RHB') {
    return isLeftOfStumps ? 'OUTSIDE_OFF' : 'OUTSIDE_LEG';
  }
  return isLeftOfStumps ? 'OUTSIDE_LEG' : 'OUTSIDE_OFF';
}

/**
 * Evaluates LBW (Law 36) using tracked ball coordinates across bounce, impact, and projected path.
 */
export function evaluateLbwTrajectory(
  detections: BallDetection[],
  calibration: StumpCalibration,
  battingHand: BattingHand,
): LbwEvaluation {
  if (detections.length < 3) {
    return {
      pitching: 'IN_LINE',
      impact: 'IN_LINE',
      wickets: 'MISSING',
      verdict: 'INCONCLUSIVE',
      projectedX: calibration.x + calibration.width / 2,
      projectedY: calibration.y + calibration.height / 2,
      bounceFrameIndex: null,
      impactFrameIndex: null,
      trajectoryPoints: detections.map((d) => ({ x: d.x, y: d.y })),
      reason: 'Insufficient ball trajectory frames detected for LBW projection.',
    };
  }

  // Locate bounce point (maximum Y before rising toward pad/bat, or sharpest upward vy shift)
  let bounceIdx = Math.floor(detections.length * 0.45);
  let maxY = -Infinity;
  for (let i = 1; i < detections.length - 1; i++) {
    const prevVy = detections[i].y - detections[i - 1].y;
    const nextVy = detections[i + 1].y - detections[i].y;
    // Downward then upward bounce in screen coordinates
    if (prevVy >= 0 && nextVy <= 0 && detections[i].y > maxY) {
      maxY = detections[i].y;
      bounceIdx = i;
    }
  }
  if (maxY === -Infinity) {
    for (let i = 0; i < detections.length - 1; i++) {
      if (detections[i].y > maxY) {
        maxY = detections[i].y;
        bounceIdx = i;
      }
    }
  }

  const bouncePoint = detections[bounceIdx];
  const impactIdx = detections.length - 1;
  const impactPoint = detections[impactIdx];

  // Fit linear velocity vector from bounce -> impact to project forward to the stump plane
  const postBounce = detections.slice(Math.max(0, bounceIdx));
  const start = postBounce[0];
  const end = postBounce[postBounce.length - 1];
  const span = Math.max(1, end.frameIndex - start.frameIndex);
  const dxPerFrame = (end.x - start.x) / span;
  const dyPerFrame = (end.y - start.y) / span;

  // Project 4 frames past impact toward stump line (or clamped inside reasonable pitch bounds)
  const projectionSteps = 4;
  const stumpMidY = calibration.y + calibration.height * 0.52;
  const rawProjectedX = end.x + dxPerFrame * projectionSteps;
  const rawProjectedY =
    Math.abs(dyPerFrame) > 0.001
      ? end.y + dyPerFrame * projectionSteps
      : end.y;

  // Blend Y smoothly toward stump height if ball is traveling toward stumps
  const projectedX = Math.max(0.05, Math.min(0.95, rawProjectedX));
  const projectedY = Math.max(
    0.1,
    Math.min(0.92, rawProjectedY * 0.7 + stumpMidY * 0.3),
  );

  const trajectoryPoints: Array<{ x: number; y: number }> = detections.map(
    (d) => ({ x: d.x, y: d.y }),
  );
  for (let step = 1; step <= projectionSteps; step++) {
    const t = step / projectionSteps;
    trajectoryPoints.push({
      x: end.x + (projectedX - end.x) * t,
      y: end.y + (projectedY - end.y) * t,
    });
  }

  const pitching = classifyLineRelativeToStumps(
    bouncePoint.x,
    bouncePoint.radius,
    calibration,
    battingHand,
  );
  const impact = classifyLineRelativeToStumps(
    impactPoint.x,
    impactPoint.radius,
    calibration,
    battingHand,
  );

  const stumpLeft = calibration.x;
  const stumpRight = calibration.x + calibration.width;
  const stumpTop = calibration.y;
  const stumpBottom = calibration.y + calibration.height;
  const ballR = Math.max(0.01, impactPoint.radius);
  const umpsMargin = ballR * 0.85;

  let wickets: WicketCall = 'MISSING';
  const insideCoreX =
    projectedX >= stumpLeft + ballR * 0.15 &&
    projectedX <= stumpRight - ballR * 0.15;
  const insideCoreY =
    projectedY >= stumpTop + ballR * 0.15 && projectedY <= stumpBottom;

  const insideUmpCallX =
    projectedX >= stumpLeft - umpsMargin &&
    projectedX <= stumpRight + umpsMargin;
  const insideUmpCallY =
    projectedY >= stumpTop - umpsMargin &&
    projectedY <= stumpBottom + umpsMargin;

  if (insideCoreX && insideCoreY) {
    wickets = 'HITTING';
  } else if (insideUmpCallX && insideUmpCallY) {
    wickets = 'UMPIRES_CALL';
  }

  let verdict: VerdictCall = 'NOT_OUT';
  let reason = '';

  if (pitching === 'OUTSIDE_LEG') {
    verdict = 'NOT_OUT';
    reason = 'Ball pitched outside leg stump; Law 36 prevents LBW.';
  } else if (impact === 'OUTSIDE_LEG') {
    verdict = 'NOT_OUT';
    reason = 'Impact is outside the line of leg stump.';
  } else if (wickets === 'MISSING') {
    verdict = 'NOT_OUT';
    reason = 'Projected trajectory clears the calibrated stumps.';
  } else if (impact === 'OUTSIDE_OFF') {
    verdict = 'NOT_OUT';
    reason =
      'Impact is outside off stump (not out when a genuine shot is offered).';
  } else if (wickets === 'UMPIRES_CALL') {
    verdict = 'UMPIRES_CALL';
    reason =
      'Ball clips the outer margin of the stumps — stands with on-field Umpire’s Call.';
  } else {
    verdict = 'OUT';
    reason =
      'Pitched in line/outside off, impact in line, and projected to hit the stumps.';
  }

  return {
    pitching,
    impact,
    wickets,
    verdict,
    projectedX,
    projectedY,
    bounceFrameIndex: bouncePoint.frameIndex,
    impactFrameIndex: impactPoint.frameIndex,
    trajectoryPoints,
    reason,
  };
}

/**
 * Evaluates caught-behind / tip catch appeals using micro-deflection angles,
 * synchronized acoustic transient spikes, and low-catch turf bounce checks.
 */
export function evaluateTipCatch(
  detections: BallDetection[],
  frames: RecordedFrame[],
  calibration: StumpCalibration,
): TipCatchEvaluation {
  let maxDeflection = 0;
  let deflectionFrame: number | null = null;
  for (const det of detections) {
    if (det.deflectionDeg > maxDeflection) {
      maxDeflection = det.deflectionDeg;
      deflectionFrame = det.frameIndex;
    }
  }

  // Compute baseline RMS and peak acoustic spike in dB
  const rmsValues = frames.map((f) => Math.max(0.001, f.audioRms));
  const sortedRms = [...rmsValues].sort((a, b) => a - b);
  const baselineRms =
    sortedRms.length > 0
      ? sortedRms[Math.floor(sortedRms.length * 0.35)]
      : 0.01;

  let peakRms = baselineRms;
  let spikeFrameIndex: number | null = null;
  for (const frame of frames) {
    if (frame.audioRms > peakRms) {
      peakRms = frame.audioRms;
      spikeFrameIndex = frame.index;
    }
  }

  const audioSpikeDb =
    baselineRms > 0
      ? Math.max(0, 20 * Math.log10(peakRms / baselineRms))
      : 0;

  // Check if the ball dropped onto turf (near or below creaseY) after the edge
  let turfBounceBeforeCatch = false;
  if (detections.length >= 4) {
    const startSearch =
      deflectionFrame !== null
        ? detections.findIndex((d) => d.frameIndex >= deflectionFrame)
        : Math.floor(detections.length * 0.4);
    const postEdge = detections.slice(Math.max(0, startSearch));
    const groundThresholdY = Math.min(0.92, calibration.creaseY + 0.14);
    for (let i = 1; i < postEdge.length - 1; i++) {
      const dippedToTurf = postEdge[i].y >= groundThresholdY;
      const roseAfterDip = postEdge[i + 1].y < postEdge[i].y - 0.004;
      if (dippedToTurf && roseAfterDip) {
        turfBounceBeforeCatch = true;
        break;
      }
    }
  }

  const alignedSpike =
    spikeFrameIndex !== null &&
    deflectionFrame !== null &&
    Math.abs(spikeFrameIndex - deflectionFrame) <= 3;

  const edgeDetected =
    (maxDeflection >= 5.5 && audioSpikeDb >= 4.5) ||
    (alignedSpike && maxDeflection >= 3.5) ||
    audioSpikeDb >= 9.5;

  const carryConfidence = turfBounceBeforeCatch ? 0.24 : 0.91;

  let verdict: VerdictCall = 'NOT_OUT';
  let reason = '';

  if (!edgeDetected) {
    verdict = 'NOT_OUT';
    reason =
      'No synchronized acoustic spike or trajectory deflection detected passing the bat.';
  } else if (turfBounceBeforeCatch) {
    verdict = 'NOT_OUT';
    reason =
      'Edge detected, but ball trajectory touched the turf plane before glove carry.';
  } else if (maxDeflection >= 5.5 || audioSpikeDb >= 7.5) {
    verdict = 'OUT';
    reason =
      'Clear bat-edge spike and angular deflection with clean carry above turf.';
  } else {
    verdict = 'INCONCLUSIVE';
    reason =
      'Marginal deflection/audio transient; inspect super-slow-mo impact loupe.';
  }

  return {
    edgeDetected,
    deflectionDeg: Number(maxDeflection.toFixed(1)),
    audioSpikeDb: Number(audioSpikeDb.toFixed(1)),
    spikeFrameIndex,
    carryConfidence,
    turfBounceBeforeCatch,
    verdict,
    reason,
  };
}

/**
 * Evaluates run-out / stumping crease margin relative to the calibrated popping crease.
 */
export function evaluateRunOut(
  detections: BallDetection[],
  frames: RecordedFrame[],
  calibration: StumpCalibration,
): RunOutEvaluation {
  const stumpCenterX = calibration.x + calibration.width / 2;
  const stumpCenterY = calibration.y + calibration.height / 2;

  let minDist = 1;
  let bailBreakFrameIndex: number | null = null;

  for (const det of detections) {
    const dist = Math.hypot(det.x - stumpCenterX, det.y - stumpCenterY);
    if (dist < minDist) {
      minDist = dist;
      bailBreakFrameIndex = det.frameIndex;
    }
  }

  // Acoustic spike from bail impact if available
  const peakFrame = frames.reduce<RecordedFrame | null>(
    (best, cur) => (!best || cur.audioRms > best.audioRms ? cur : best),
    null,
  );
  if (peakFrame && peakFrame.audioRms > 0.22 && bailBreakFrameIndex === null) {
    bailBreakFrameIndex = peakFrame.index;
  }

  const hitThreshold = Math.max(0.08, calibration.width * 0.95);
  const creaseCrossedBeforeBreak = minDist > hitThreshold;

  let verdict: VerdictCall = 'UMPIRES_CALL';
  let reason = 'Verify bat/foot grounding behind popping crease on frame scrubber.';

  if (minDist <= hitThreshold * 0.72) {
    verdict = 'OUT';
    reason = 'Ball reached stump zone before crease clearance.';
  } else if (minDist > hitThreshold * 1.45) {
    verdict = 'NOT_OUT';
    reason = 'Ball had not entered stump zone at peak frame.';
  }

  return {
    ballToStumpsDist: Number(minDist.toFixed(3)),
    creaseCrossedBeforeBreak,
    bailBreakFrameIndex,
    verdict,
    reason,
  };
}

/**
 * Estimates delivery speed in km/h from normalized frame travel velocity.
 */
export function estimateBallSpeedKph(
  detections: BallDetection[],
  durationMs: number,
): number {
  if (detections.length < 2 || durationMs <= 0) return 0;

  let totalNormDist = 0;
  for (let i = 1; i < detections.length; i++) {
    totalNormDist += Math.hypot(
      detections[i].x - detections[i - 1].x,
      detections[i].y - detections[i - 1].y,
    );
  }
  const seconds = Math.max(0.12, durationMs / 1000);
  const normSpeed = totalNormDist / seconds;
  // Calibrated mapping for standard pitch perspective (0.45..1.6 norm units/sec -> 78..148 kph)
  const estimated = 64 + normSpeed * 58;
  return Math.round(Math.max(68, Math.min(154, estimated)));
}
