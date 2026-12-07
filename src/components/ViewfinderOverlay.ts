import type {
  BallDetection,
  CheckMode,
  LbwEvaluation,
  StumpCalibration,
  TipCatchEvaluation,
} from '../types/drs';

export interface OverlayOptions {
  showStumps: boolean;
  showTrajectory: boolean;
  showLoupe: boolean;
  isCalibrating?: boolean;
  mode: CheckMode;
  calibration: StumpCalibration;
  trail: BallDetection[];
  currentBall: BallDetection | null;
  lbwEval?: LbwEvaluation;
  tipCatchEval?: TipCatchEvaluation;
  sourceCanvas?: HTMLCanvasElement | HTMLImageElement | null;
}

/**
 * Draws calibrated stump gate, popping crease, ball tracking reticle,
 * Hawk-Eye style projection cone, and optional 2.5x impact magnifier loupe.
 */
export function drawDrsOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: OverlayOptions,
): void {
  const {
    showStumps,
    showTrajectory,
    showLoupe,
    isCalibrating,
    mode,
    calibration,
    trail,
    currentBall,
    lbwEval,
    sourceCanvas,
  } = opts;

  if (showStumps || isCalibrating) {
    const sx = calibration.x * width;
    const sy = calibration.y * height;
    const sw = calibration.width * width;
    const sh = calibration.height * height;
    const creaseY = calibration.creaseY * height;

    // Stump zone framing
    ctx.save();
    ctx.strokeStyle = isCalibrating
      ? 'rgba(16, 185, 129, 0.95)'
      : 'rgba(16, 185, 129, 0.55)';
    ctx.lineWidth = isCalibrating ? 2.5 : 1.5;
    ctx.setLineDash(isCalibrating ? [] : [6, 4]);
    ctx.strokeRect(sx, sy, sw, sh);

    // Individual stump guide lines (Off / Mid / Leg)
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.35)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    for (const frac of [0.15, 0.5, 0.85]) {
      ctx.beginPath();
      ctx.moveTo(sx + sw * frac, sy);
      ctx.lineTo(sx + sw * frac, sy + sh);
      ctx.stroke();
    }

    // Popping crease guide line
    ctx.strokeStyle =
      mode === 'RUN_OUT'
        ? 'rgba(245, 158, 11, 0.9)'
        : 'rgba(248, 250, 252, 0.45)';
    ctx.lineWidth = mode === 'RUN_OUT' ? 2 : 1;
    ctx.setLineDash([8, 4]);
    ctx.beginPath();
    ctx.moveTo(width * 0.2, creaseY);
    ctx.lineTo(width * 0.8, creaseY);
    ctx.stroke();

    // Calibration label
    ctx.setLineDash([]);
    ctx.font = '600 11px "JetBrains Mono", monospace';
    ctx.fillStyle = 'rgba(16, 185, 129, 0.95)';
    ctx.fillText('STUMP GATE', sx, Math.max(14, sy - 6));
    ctx.restore();
  }

  if (showTrajectory && trail.length > 0) {
    ctx.save();
    // Draw historical tracked ball trail
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.85)';
    ctx.beginPath();
    trail.forEach((pt, idx) => {
      const px = pt.x * width;
      const py = pt.y * height;
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();

    // Draw sample dots along the tracked path
    for (const pt of trail) {
      ctx.fillStyle =
        pt.deflectionDeg >= 5.5
          ? '#f59e0b'
          : 'rgba(16, 185, 129, 0.9)';
      ctx.beginPath();
      ctx.arc(pt.x * width, pt.y * height, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Draw LBW projected cone after impact
    if (mode === 'LBW' && lbwEval && lbwEval.trajectoryPoints.length >= 2) {
      const projColor =
        lbwEval.wickets === 'HITTING'
          ? '#ef4444'
          : lbwEval.wickets === 'UMPIRES_CALL'
            ? '#f59e0b'
            : '#10b981';

      const splitIdx = Math.max(
        0,
        lbwEval.trajectoryPoints.length - 5,
      );
      ctx.strokeStyle = projColor;
      ctx.lineWidth = 3;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      for (let i = splitIdx; i < lbwEval.trajectoryPoints.length; i++) {
        const pt = lbwEval.trajectoryPoints[i];
        if (i === splitIdx) ctx.moveTo(pt.x * width, pt.y * height);
        else ctx.lineTo(pt.x * width, pt.y * height);
      }
      ctx.stroke();

      // Projected wicket impact ring
      ctx.setLineDash([]);
      ctx.fillStyle = projColor;
      ctx.beginPath();
      ctx.arc(
        lbwEval.projectedX * width,
        lbwEval.projectedY * height,
        7,
        0,
        Math.PI * 2,
      );
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.restore();
  }

  // Current ball targeting reticle
  if (currentBall) {
    const bx = currentBall.x * width;
    const by = currentBall.y * height;
    const r = Math.max(12, currentBall.radius * width * 1.65);

    ctx.save();
    ctx.strokeStyle =
      currentBall.deflectionDeg >= 5.5 ? '#f59e0b' : '#10b981';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, Math.PI * 2);
    ctx.stroke();

    // Crosshair ticks
    const tick = 5;
    ctx.beginPath();
    ctx.moveTo(bx - r - tick, by);
    ctx.lineTo(bx - r + 2, by);
    ctx.moveTo(bx + r - 2, by);
    ctx.lineTo(bx + r + tick, by);
    ctx.moveTo(bx, by - r - tick);
    ctx.lineTo(bx, by - r + 2);
    ctx.moveTo(bx, by + r - 2);
    ctx.lineTo(bx, by + r + tick);
    ctx.stroke();
    ctx.restore();
  }

  // Optional 2.5x circular magnifier loupe for bat-pad / tip catch inspection
  if (showLoupe && sourceCanvas) {
    const focusX = currentBall
      ? currentBall.x
      : calibration.x + calibration.width / 2;
    const focusY = currentBall
      ? currentBall.y
      : calibration.y + calibration.height * 0.5;

    const loupeR = Math.min(width, height) * 0.16;
    const loupeCx = width - loupeR - 16;
    const loupeCy = loupeR + 16;
    const zoom = 2.4;

    const srcW =
      sourceCanvas instanceof HTMLCanvasElement
        ? sourceCanvas.width
        : sourceCanvas.naturalWidth || width;
    const srcH =
      sourceCanvas instanceof HTMLCanvasElement
        ? sourceCanvas.height
        : sourceCanvas.naturalHeight || height;

    if (srcW > 0 && srcH > 0) {
      const sampleW = (loupeR * 2) / zoom;
      const sampleH = (loupeR * 2) / zoom;
      const sx = Math.max(
        0,
        Math.min(srcW - sampleW, focusX * srcW - sampleW / 2),
      );
      const sy = Math.max(
        0,
        Math.min(srcH - sampleH, focusY * srcH - sampleH / 2),
      );

      ctx.save();
      ctx.beginPath();
      ctx.arc(loupeCx, loupeCy, loupeR, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(
        sourceCanvas,
        sx,
        sy,
        sampleW,
        sampleH,
        loupeCx - loupeR,
        loupeCy - loupeR,
        loupeR * 2,
        loupeR * 2,
      );
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(loupeCx, loupeCy, loupeR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(11, 17, 14, 0.78)';
      ctx.fillRect(loupeCx - 30, loupeCy + loupeR - 22, 60, 14);
      ctx.fillStyle = '#f8fafc';
      ctx.fillText('2.4x ZOOM', loupeCx, loupeCy + loupeR - 11);
      ctx.restore();
    }
  }
}
