import type {
  BallColor,
  BattingHand,
  CheckMode,
  RecordedFrame,
  SavedClip,
  SimulatorScenario,
} from '../types/drs';
import { DEFAULT_CALIBRATION } from '../cv/drsMath';
import { renderSimulatorFrame } from '../cv/pitchSimulator';
import { buildAnalyzedClip, CricketVisionTracker } from '../cv/visionEngine';

const CLIPS_KEY = 'creasesight_clips_v1';
const SEEDED_KEY = 'creasesight_seeded_v1';

export function loadSavedClips(): SavedClip[] {
  try {
    const raw = localStorage.getItem(CLIPS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function persistSavedClips(clips: SavedClip[]): void {
  try {
    // Keep at most 12 clips and trim frames if approaching storage limits
    const trimmed = clips.slice(0, 12);
    localStorage.setItem(CLIPS_KEY, JSON.stringify(trimmed));
  } catch {
    try {
      // Fallback: keep only newest 4 clips if base64 frames exceed quota
      localStorage.setItem(CLIPS_KEY, JSON.stringify(clips.slice(0, 4)));
    } catch {
      // Ignore storage quota failure gracefully
    }
  }
}

export function hasSeededInitialClips(): boolean {
  try {
    return localStorage.getItem(SEEDED_KEY) === '1';
  } catch {
    return false;
  }
}

export function markSeededInitialClips(): void {
  try {
    localStorage.setItem(SEEDED_KEY, '1');
  } catch {
    // ignore
  }
}

/**
 * Generates a real pixel-analyzed sample delivery clip using an offscreen canvas
 * so first-time visitors immediately have a complete clip to scrub and inspect.
 */
export function generateSimulatedClip(params: {
  scenario: SimulatorScenario;
  mode: CheckMode;
  ballColor: BallColor;
  battingHand: BattingHand;
  title: string;
}): SavedClip {
  const width = 480;
  const height = 320;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  const tracker = new CricketVisionTracker();
  const frames: RecordedFrame[] = [];
  const totalFrames = 22;

  if (ctx) {
    for (let i = 0; i < totalFrames; i++) {
      const progress = i / (totalFrames - 1);
      const step = renderSimulatorFrame(
        ctx,
        width,
        height,
        progress,
        params.scenario,
        params.ballColor,
        params.battingHand,
        DEFAULT_CALIBRATION,
      );
      const imgData = ctx.getImageData(0, 0, width, height);
      const ball = tracker.detectFrame(
        imgData,
        i,
        i * 33,
        params.ballColor,
        i > 0,
      );
      frames.push({
        index: i,
        timestampMs: i * 33,
        dataUrl: canvas.toDataURL('image/jpeg', 0.72),
        audioRms: step.audioRms,
        ball,
      });
    }
  }

  return buildAnalyzedClip({
    id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: params.title,
    mode: params.mode,
    ballColor: params.ballColor,
    battingHand: params.battingHand,
    source: 'SIMULATOR',
    calibration: { ...DEFAULT_CALIBRATION },
    frames,
  });
}
