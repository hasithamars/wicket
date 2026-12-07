import type {
  BallColor,
  BallDetection,
  BattingHand,
  CheckMode,
  RecordedFrame,
  SavedClip,
  StumpCalibration,
  InputSource,
} from '../types/drs';
import {
  classifyBallPixel,
  estimateBallSpeedKph,
  evaluateLbwTrajectory,
  evaluateRunOut,
  evaluateTipCatch,
  vectorDeflectionDeg,
} from './drsMath';

/**
 * Stateful computer vision ball detector operating on downscaled RGBA pixel buffers.
 * Combines frame-to-frame temporal motion differencing with cricket ball color
 * classification and spatial centroid clustering.
 */
export class CricketVisionTracker {
  private prevLuma: Uint8Array | null = null;
  private prevWidth = 0;
  private prevHeight = 0;
  private prevDetection: BallDetection | null = null;
  private prevVx = 0;
  private prevVy = 0;

  reset(): void {
    this.prevLuma = null;
    this.prevDetection = null;
    this.prevVx = 0;
    this.prevVy = 0;
  }

  /**
   * Detects the primary moving cricket ball in an ImageData buffer.
   * Downsamples on a 2px stride for crisp 30-60fps mobile CPU performance.
   */
  detectFrame(
    imageData: ImageData,
    frameIndex: number,
    timestampMs: number,
    ballColor: BallColor,
    requireMotion = true,
  ): BallDetection | null {
    const { data, width, height } = imageData;
    const stride = 2;
    const gridW = Math.floor(width / stride);
    const gridH = Math.floor(height / stride);
    const currentLuma = new Uint8Array(gridW * gridH);

    let sumX = 0;
    let sumY = 0;
    let weightedCount = 0;
    let minGx = gridW;
    let maxGx = 0;
    let minGy = gridH;
    let maxGy = 0;

    const hasPrev =
      this.prevLuma !== null &&
      this.prevWidth === gridW &&
      this.prevHeight === gridH;

    for (let gy = 0; gy < gridH; gy++) {
      const py = gy * stride;
      const rowOffset = py * width;
      for (let gx = 0; gx < gridW; gx++) {
        const px = gx * stride;
        const idx = (rowOffset + px) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];

        const luma = (r * 77 + g * 150 + b * 29) >> 8;
        const gIdx = gy * gridW + gx;
        currentLuma[gIdx] = luma;

        const isBallHue = classifyBallPixel(r, g, b, ballColor);
        if (!isBallHue) continue;

        let motionBoost = 1;
        if (hasPrev && this.prevLuma) {
          const diff = Math.abs(luma - this.prevLuma[gIdx]);
          if (requireMotion && diff < 14) {
            continue;
          }
          motionBoost = diff >= 14 ? 2.5 : 1;
        }

        // Spatial proximity prior around previous tracked ball to avoid background false positives
        let spatialWeight = motionBoost;
        if (this.prevDetection) {
          const nx = gx / gridW;
          const ny = gy / gridH;
          const dist = Math.hypot(
            nx - this.prevDetection.x,
            ny - this.prevDetection.y,
          );
          if (dist > 0.28) {
            spatialWeight *= 0.12;
          } else {
            spatialWeight *= 1.6;
          }
        }

        sumX += gx * spatialWeight;
        sumY += gy * spatialWeight;
        weightedCount += spatialWeight;

        if (spatialWeight > 0.5) {
          if (gx < minGx) minGx = gx;
          if (gx > maxGx) maxGx = gx;
          if (gy < minGy) minGy = gy;
          if (gy > maxGy) maxGy = gy;
        }
      }
    }

    this.prevLuma = currentLuma;
    this.prevWidth = gridW;
    this.prevHeight = gridH;

    // Require minimum coherent ball cluster (not single-pixel noise)
    if (weightedCount < 6) {
      return null;
    }

    const normX = Math.max(0.02, Math.min(0.98, sumX / weightedCount / gridW));
    const normY = Math.max(0.02, Math.min(0.98, sumY / weightedCount / gridH));
    const spanW = Math.max(1, maxGx - minGx) / gridW;
    const spanH = Math.max(1, maxGy - minGy) / gridH;
    const estRadius = Math.max(
      0.012,
      Math.min(0.055, (spanW + spanH) * 0.25),
    );

    let vx = 0;
    let vy = 0;
    let deflectionDeg = 0;

    if (this.prevDetection) {
      const dtFrames = Math.max(1, frameIndex - this.prevDetection.frameIndex);
      vx = (normX - this.prevDetection.x) / dtFrames;
      vy = (normY - this.prevDetection.y) / dtFrames;
      deflectionDeg = vectorDeflectionDeg(this.prevVx, this.prevVy, vx, vy);
      this.prevVx = vx;
      this.prevVy = vy;
    }

    const confidence = Math.min(0.99, Math.max(0.45, weightedCount / 38));
    const detection: BallDetection = {
      frameIndex,
      timestampMs,
      x: Number(normX.toFixed(4)),
      y: Number(normY.toFixed(4)),
      radius: Number(estRadius.toFixed(4)),
      confidence: Number(confidence.toFixed(2)),
      velocityX: Number(vx.toFixed(4)),
      velocityY: Number(vy.toFixed(4)),
      deflectionDeg: Number(deflectionDeg.toFixed(1)),
    };

    this.prevDetection = detection;
    return detection;
  }
}

/**
 * Compiles a complete SavedClip and runs all relevant CV evaluators on the captured frames.
 */
export function buildAnalyzedClip(params: {
  id: string;
  title: string;
  mode: CheckMode;
  ballColor: BallColor;
  battingHand: BattingHand;
  source: InputSource;
  calibration: StumpCalibration;
  frames: RecordedFrame[];
}): SavedClip {
  const {
    id,
    title,
    mode,
    ballColor,
    battingHand,
    source,
    calibration,
    frames,
  } = params;

  const detections = frames
    .map((f) => f.ball)
    .filter((b): b is NonNullable<typeof b> => b !== null);

  const durationMs =
    frames.length >= 2
      ? frames[frames.length - 1].timestampMs - frames[0].timestampMs
      : 400;

  const estimatedSpeedKph = estimateBallSpeedKph(detections, durationMs);
  const lbwEval = evaluateLbwTrajectory(detections, calibration, battingHand);
  const tipCatchEval = evaluateTipCatch(detections, frames, calibration);
  const runOutEval = evaluateRunOut(detections, frames, calibration);

  return {
    id,
    createdAt: new Date().toISOString(),
    title,
    mode,
    ballColor,
    battingHand,
    source,
    calibration,
    frames,
    lbwEval,
    tipCatchEval,
    runOutEval,
    estimatedSpeedKph,
  };
}
