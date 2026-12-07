import type {
  BallColor,
  BattingHand,
  SimulatorScenario,
  StumpCalibration,
} from '../types/drs';

export interface SimStepResult {
  /** Synthetic acoustic RMS amplitude for this frame (0..1) */
  audioRms: number;
  /** Label of current simulation phase */
  phaseLabel: string;
  /** Whether the delivery cycle has finished */
  finished: boolean;
}

const BALL_RGB: Record<BallColor, { fill: string; seam: string }> = {
  RED: { fill: '#b81d24', seam: '#f1e5d1' },
  WHITE: { fill: '#f4f4f5', seam: '#1f2937' },
  PINK: { fill: '#ec4899', seam: '#ffffff' },
  TENNIS: { fill: '#c8e61e', seam: '#f8fafc' },
};

/**
 * Renders a realistic animated cricket delivery frame onto a 2D canvas so
 * the real computer vision pixel tracker runs end-to-end on real canvas pixels.
 */
export function renderSimulatorFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  progress: number, // 0..1 across 28 frames
  scenario: SimulatorScenario,
  ballColor: BallColor,
  battingHand: BattingHand,
  calibration: StumpCalibration,
): SimStepResult {
  const clamped = Math.max(0, Math.min(1, progress));

  // 1. Outfield & turf sky backdrop
  const skyGrad = ctx.createLinearGradient(0, 0, 0, height * 0.42);
  skyGrad.addColorStop(0, '#0f1c18');
  skyGrad.addColorStop(1, '#1a2f27');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, width, height);

  // Outfield grass
  const grassGrad = ctx.createLinearGradient(0, height * 0.36, 0, height);
  grassGrad.addColorStop(0, '#183c26');
  grassGrad.addColorStop(1, '#10291a');
  ctx.fillStyle = grassGrad;
  ctx.fillRect(0, height * 0.36, width, height * 0.64);

  // 2. Pitch strip in perspective
  ctx.fillStyle = '#9a8462';
  ctx.beginPath();
  ctx.moveTo(width * 0.38, height * 0.38);
  ctx.lineTo(width * 0.62, height * 0.38);
  ctx.lineTo(width * 0.78, height);
  ctx.lineTo(width * 0.22, height);
  ctx.closePath();
  ctx.fill();

  // Subtle pitch wear marks
  ctx.fillStyle = 'rgba(72, 57, 39, 0.28)';
  ctx.beginPath();
  ctx.ellipse(width * 0.5, height * 0.74, width * 0.09, height * 0.05, 0, 0, Math.PI * 2);
  ctx.fill();

  // Popping crease line
  const creaseY = calibration.creaseY * height;
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.85)';
  ctx.lineWidth = Math.max(2, width * 0.004);
  ctx.beginPath();
  ctx.moveTo(width * 0.25, creaseY);
  ctx.lineTo(width * 0.75, creaseY);
  ctx.stroke();

  // 3. Three wooden stumps + bails aligned with calibration box
  const sx = calibration.x * width;
  const sy = calibration.y * height;
  const sw = calibration.width * width;
  const sh = calibration.height * height;
  const stumpPositions = [sx + sw * 0.14, sx + sw * 0.5, sx + sw * 0.86];

  const bailBroken =
    scenario === 'RUN_OUT_CLOSE' && clamped > 0.72;

  for (const pos of stumpPositions) {
    ctx.fillStyle = '#e2c286';
    ctx.fillRect(pos - sw * 0.04, sy, sw * 0.08, sh);
    ctx.fillStyle = '#b99352';
    ctx.fillRect(pos, sy, sw * 0.04, sh);
  }

  // Bails
  if (!bailBroken) {
    ctx.fillStyle = '#f3dfb6';
    ctx.fillRect(sx + sw * 0.1, sy - sh * 0.04, sw * 0.38, sh * 0.04);
    ctx.fillRect(sx + sw * 0.52, sy - sh * 0.04, sw * 0.38, sh * 0.04);
  } else {
    ctx.save();
    ctx.translate(sx + sw * 0.22, sy - sh * 0.15);
    ctx.rotate(-0.45);
    ctx.fillStyle = '#f3dfb6';
    ctx.fillRect(0, 0, sw * 0.34, sh * 0.04);
    ctx.restore();

    ctx.save();
    ctx.translate(sx + sw * 0.65, sy - sh * 0.11);
    ctx.rotate(0.55);
    ctx.fillStyle = '#f3dfb6';
    ctx.fillRect(0, 0, sw * 0.34, sh * 0.04);
    ctx.restore();
  }

  // 4. Batter silhouette + willow bat + pads (positioned cleanly for RHB/LHB)
  const dir = battingHand === 'RHB' ? -1 : 1;
  const padX = sx + sw * (battingHand === 'RHB' ? 0.42 : 0.58);
  const padY = sy + sh * 0.58;

  // Pads
  ctx.fillStyle = '#cbd5e1';
  ctx.beginPath();
  ctx.roundRect(padX - sw * 0.16, padY - sh * 0.18, sw * 0.3, sh * 0.52, 6);
  ctx.fill();

  // Bat swing
  const batPivotX = padX + dir * sw * 0.68;
  const batPivotY = sy + sh * 0.18;
  const batAngle =
    scenario === 'TIP_CATCH_OUT' || scenario === 'TIP_CATCH_NO_EDGE'
      ? dir * (0.28 + Math.sin(clamped * Math.PI) * 0.22)
      : dir * (0.58 - clamped * 0.35);

  ctx.save();
  ctx.translate(batPivotX, batPivotY);
  ctx.rotate(batAngle);
  // Handle
  ctx.fillStyle = '#334155';
  ctx.fillRect(-sw * 0.04, -sh * 0.28, sw * 0.08, sh * 0.28);
  // Willow blade
  ctx.fillStyle = '#d9b98c';
  ctx.beginPath();
  ctx.roundRect(-sw * 0.12, 0, sw * 0.24, sh * 0.62, 4);
  ctx.fill();
  ctx.restore();

  // Wicketkeeper gloves for tip catches
  if (scenario === 'TIP_CATCH_OUT' || scenario === 'TIP_CATCH_NO_EDGE') {
    const gloveX = sx + sw * (battingHand === 'RHB' ? -0.35 : 1.35);
    const gloveY = sy + sh * 0.48;
    ctx.fillStyle = '#0f766e';
    ctx.beginPath();
    ctx.arc(gloveX, gloveY, sw * 0.22, 0, Math.PI * 2);
    ctx.fill();
  }

  // 5. Compute ball path & acoustic RMS for each realistic scenario
  let bx = 0.5;
  let by = 0.28;
  let radiusPx = Math.max(7, width * 0.017);
  let audioRms = 0.025 + Math.sin(clamped * 37) * 0.008;
  let phaseLabel = 'Flight';

  if (scenario === 'LBW_PLUMB') {
    if (clamped < 0.52) {
      const t = clamped / 0.52;
      bx = 0.47 + t * 0.02;
      by = 0.28 + t * t * 0.43;
      radiusPx = width * (0.011 + t * 0.008);
      phaseLabel = 'Pre-Bounce';
    } else {
      const t = (clamped - 0.52) / 0.48;
      bx = 0.49 + t * 0.012;
      by = 0.71 - t * 0.15;
      radiusPx = width * (0.019 + t * 0.006);
      phaseLabel = t > 0.75 ? 'Pad Impact' : 'Post-Bounce';
      if (t > 0.72 && t < 0.88) audioRms = 0.31;
    }
  } else if (scenario === 'LBW_MISSING_LEG') {
    const legSign = battingHand === 'RHB' ? 1 : -1;
    if (clamped < 0.5) {
      const t = clamped / 0.5;
      bx = 0.5 + legSign * (0.14 - t * 0.01);
      by = 0.28 + t * t * 0.43;
      radiusPx = width * (0.011 + t * 0.008);
      phaseLabel = 'Pre-Bounce';
    } else {
      const t = (clamped - 0.5) / 0.5;
      bx = 0.5 + legSign * (0.13 - t * 0.06);
      by = 0.71 - t * 0.14;
      radiusPx = width * (0.019 + t * 0.006);
      phaseLabel = t > 0.75 ? 'Pad Impact' : 'In-Swing';
      if (t > 0.74 && t < 0.88) audioRms = 0.28;
    }
  } else if (scenario === 'TIP_CATCH_OUT') {
    const offSign = battingHand === 'RHB' ? -1 : 1;
    if (clamped < 0.48) {
      const t = clamped / 0.48;
      bx = 0.5 + offSign * 0.04;
      by = 0.34 + t * 0.22;
      radiusPx = width * (0.012 + t * 0.008);
      phaseLabel = 'Approaching Bat';
    } else {
      const t = (clamped - 0.48) / 0.52;
      // Realistic faint outer-edge nick (~18 deg outward toward keeper gloves)
      bx = 0.5 + offSign * (0.04 + t * 0.09);
      by = 0.56 + t * 0.11;
      radiusPx = width * (0.02 + t * 0.005);
      phaseLabel = t < 0.25 ? 'Bat Edge Nick' : 'Keeper Carry';
      if (t < 0.18) audioRms = 0.54;
    }
  } else if (scenario === 'TIP_CATCH_NO_EDGE') {
    const offSign = battingHand === 'RHB' ? -1 : 1;
    const t = clamped;
    bx = 0.5 + offSign * (0.08 + t * 0.015);
    by = 0.35 + t * 0.22;
    radiusPx = width * (0.012 + t * 0.01);
    phaseLabel = 'Past Outside Edge';
    audioRms = 0.03;
  } else {
    // RUN_OUT_CLOSE
    const t = clamped;
    bx = 0.28 + t * 0.23;
    by = 0.62 - Math.sin(t * Math.PI) * 0.09;
    radiusPx = width * 0.022;
    phaseLabel = t > 0.72 ? 'Bails Dislodged' : 'Throw To Stumps';
    if (t > 0.7 && t < 0.84) audioRms = 0.48;
  }

  // 6. Draw high-contrast cricket ball with stitched seam
  const palette = BALL_RGB[ballColor];
  const cx = bx * width;
  const cy = by * height;

  ctx.save();
  ctx.fillStyle = palette.fill;
  ctx.beginPath();
  ctx.arc(cx, cy, radiusPx, 0, Math.PI * 2);
  ctx.fill();

  // Specular highlight & seam
  ctx.strokeStyle = palette.seam;
  ctx.lineWidth = Math.max(1.2, radiusPx * 0.16);
  ctx.beginPath();
  ctx.arc(cx, cy, radiusPx * 0.65, -0.6, 0.8);
  ctx.stroke();
  ctx.restore();

  return {
    audioRms,
    phaseLabel,
    finished: clamped >= 1,
  };
}
