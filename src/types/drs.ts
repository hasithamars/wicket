export type CheckMode = 'LBW' | 'TIP_CATCH' | 'RUN_OUT';

export type BallColor = 'RED' | 'WHITE' | 'PINK' | 'TENNIS';

export type BattingHand = 'RHB' | 'LHB';

export type InputSource = 'SIMULATOR' | 'CAMERA' | 'UPLOAD';

export type SimulatorScenario =
  | 'LBW_PLUMB'
  | 'LBW_MISSING_LEG'
  | 'TIP_CATCH_OUT'
  | 'TIP_CATCH_NO_EDGE'
  | 'RUN_OUT_CLOSE';

export interface StumpCalibration {
  /** Normalized left edge of 3-stump wicket (0..1) */
  x: number;
  /** Normalized top edge of bails (0..1) */
  y: number;
  /** Normalized width across all 3 stumps (0..1) */
  width: number;
  /** Normalized height of stumps to turf (0..1) */
  height: number;
  /** Normalized popping crease Y position (0..1) */
  creaseY: number;
}

export interface BallDetection {
  frameIndex: number;
  timestampMs: number;
  /** Normalized center X (0..1) */
  x: number;
  /** Normalized center Y (0..1) */
  y: number;
  /** Normalized radius (0..1) */
  radius: number;
  confidence: number;
  velocityX: number;
  velocityY: number;
  deflectionDeg: number;
}

export interface RecordedFrame {
  index: number;
  timestampMs: number;
  dataUrl: string;
  audioRms: number;
  ball: BallDetection | null;
}

export type LineCall = 'IN_LINE' | 'OUTSIDE_OFF' | 'OUTSIDE_LEG';
export type WicketCall = 'HITTING' | 'UMPIRES_CALL' | 'MISSING';
export type VerdictCall = 'OUT' | 'NOT_OUT' | 'UMPIRES_CALL' | 'INCONCLUSIVE';

export interface LbwEvaluation {
  pitching: LineCall;
  impact: LineCall;
  wickets: WicketCall;
  verdict: VerdictCall;
  projectedX: number;
  projectedY: number;
  bounceFrameIndex: number | null;
  impactFrameIndex: number | null;
  trajectoryPoints: Array<{ x: number; y: number }>;
  reason: string;
}

export interface TipCatchEvaluation {
  edgeDetected: boolean;
  deflectionDeg: number;
  audioSpikeDb: number;
  spikeFrameIndex: number | null;
  carryConfidence: number;
  turfBounceBeforeCatch: boolean;
  verdict: VerdictCall;
  reason: string;
}

export interface RunOutEvaluation {
  ballToStumpsDist: number;
  creaseCrossedBeforeBreak: boolean;
  bailBreakFrameIndex: number | null;
  verdict: VerdictCall;
  reason: string;
}

export interface AiReviewResult {
  verdict: VerdictCall;
  confidence: number;
  summary: string;
  keyObservations: string[];
  ruleBreakdown: string;
  checkedAt: string;
}

export interface SavedClip {
  id: string;
  createdAt: string;
  title: string;
  mode: CheckMode;
  ballColor: BallColor;
  battingHand: BattingHand;
  source: InputSource;
  calibration: StumpCalibration;
  frames: RecordedFrame[];
  lbwEval?: LbwEvaluation;
  tipCatchEval?: TipCatchEvaluation;
  runOutEval?: RunOutEvaluation;
  aiReview?: AiReviewResult;
  estimatedSpeedKph: number;
}
