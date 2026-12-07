import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Pause,
  Play,
  Scale,
  Search,
  ShieldAlert,
  ShieldCheck,
  Volume2,
} from 'lucide-react';
import type { AiReviewResult, SavedClip, VerdictCall } from '../types/drs';
import { drawDrsOverlay } from './ViewfinderOverlay';

interface ReviewDeckViewProps {
  clip: SavedClip | null;
  onUpdateClip: (updated: SavedClip) => void;
  onGoToCamera: () => void;
}

function formatLineLabel(val: string): string {
  return val.replace(/_/g, ' ');
}

function verdictStyle(verdict: VerdictCall): {
  bg: string;
  text: string;
  label: string;
} {
  if (verdict === 'OUT') {
    return {
      bg: 'bg-red-600/20 border-red-500/50',
      text: 'text-red-400',
      label: 'OUT',
    };
  }
  if (verdict === 'UMPIRES_CALL') {
    return {
      bg: 'bg-amber-500/15 border-amber-500/50',
      text: 'text-amber-300',
      label: "UMPIRE'S CALL",
    };
  }
  if (verdict === 'INCONCLUSIVE') {
    return {
      bg: 'bg-slate-800/70 border-slate-700',
      text: 'text-slate-200',
      label: 'INCONCLUSIVE',
    };
  }
  return {
    bg: 'bg-emerald-500/15 border-emerald-500/50',
    text: 'text-emerald-400',
    label: 'NOT OUT',
  };
}

export const ReviewDeckView: React.FC<ReviewDeckViewProps> = ({
  clip,
  onUpdateClip,
  onGoToCamera,
}) => {
  const [frameIdx, setFrameIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(0.25);
  const [showStumps, setShowStumps] = useState(true);
  const [showTrajectory, setShowTrajectory] = useState(true);
  const [showLoupe, setShowLoupe] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());

  // Focus key impact/spike frame when switching clips so trajectory & loupe show immediately
  useEffect(() => {
    if (!clip) {
      setFrameIdx(0);
      return;
    }
    const keyIdx =
      clip.mode === 'TIP_CATCH'
        ? (clip.tipCatchEval?.spikeFrameIndex ?? Math.floor(clip.frames.length * 0.55))
        : clip.mode === 'LBW'
          ? (clip.lbwEval?.impactFrameIndex ?? Math.max(0, clip.frames.length - 1))
          : (clip.runOutEval?.bailBreakFrameIndex ?? Math.floor(clip.frames.length * 0.75));
    setFrameIdx(Math.max(0, Math.min(clip.frames.length - 1, keyIdx)));
    setIsPlaying(false);
    setAiError(null);
    setShowLoupe(clip.mode === 'TIP_CATCH');
  }, [clip?.id, clip?.mode]);

  // Preload frame images into memory cache for instant frame stepping
  useEffect(() => {
    if (!clip) return;
    for (const f of clip.frames) {
      if (f.dataUrl && !imageCacheRef.current.has(f.dataUrl)) {
        const img = new Image();
        img.src = f.dataUrl;
        imageCacheRef.current.set(f.dataUrl, img);
      }
    }
  }, [clip]);

  // Playback timer scaled by super-slow-mo speed
  useEffect(() => {
    if (!isPlaying || !clip || clip.frames.length <= 1) return;
    const intervalMs = Math.max(35, Math.round(33 / speed));
    const timer = window.setInterval(() => {
      setFrameIdx((prev) => (prev + 1 >= clip.frames.length ? 0 : prev + 1));
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, clip, speed]);

  // Draw current frame + CV overlays on canvas
  useEffect(() => {
    if (!clip || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const frame = clip.frames[frameIdx];
    if (!frame) return;

    const trail = clip.frames
      .slice(0, frameIdx + 1)
      .map((f) => f.ball)
      .filter((b): b is NonNullable<typeof b> => b !== null);

    const renderFrame = (imgEl: HTMLImageElement | null) => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (imgEl && imgEl.complete && imgEl.naturalWidth > 0) {
        ctx.drawImage(imgEl, 0, 0, canvas.width, canvas.height);
      } else {
        ctx.fillStyle = '#0f1714';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }

      drawDrsOverlay(ctx, canvas.width, canvas.height, {
        showStumps,
        showTrajectory,
        showLoupe,
        mode: clip.mode,
        calibration: clip.calibration,
        trail,
        currentBall: frame.ball,
        lbwEval: clip.lbwEval,
        tipCatchEval: clip.tipCatchEval,
        sourceCanvas: imgEl,
      });
    };

    const cached = imageCacheRef.current.get(frame.dataUrl);
    if (cached && cached.complete) {
      renderFrame(cached);
    } else if (frame.dataUrl) {
      const img = new Image();
      img.onload = () => {
        imageCacheRef.current.set(frame.dataUrl, img);
        renderFrame(img);
      };
      img.src = frame.dataUrl;
    } else {
      renderFrame(null);
    }
  }, [clip, frameIdx, showStumps, showTrajectory, showLoupe]);

  const activeVerdict: VerdictCall = useMemo(() => {
    if (!clip) return 'INCONCLUSIVE';
    if (clip.mode === 'LBW' && clip.lbwEval) return clip.lbwEval.verdict;
    if (clip.mode === 'TIP_CATCH' && clip.tipCatchEval)
      return clip.tipCatchEval.verdict;
    if (clip.mode === 'RUN_OUT' && clip.runOutEval)
      return clip.runOutEval.verdict;
    return 'INCONCLUSIVE';
  }, [clip]);

  if (!clip) {
    return (
      <div className="rounded-2xl bg-[#121B16] border border-emerald-950/70 p-8 text-center max-w-xl mx-auto my-8">
        <h2 className="font-display text-2xl font-bold text-white">
          No Delivery Loaded for Review
        </h2>
        <p className="text-sm text-slate-400 mt-2">
          Record a delivery on the pitch camera or run the Field Sim to inspect LBW trajectory and tip-catch spikes frame by frame.
        </p>
        <button
          type="button"
          onClick={onGoToCamera}
          className="mt-5 min-h-[48px] px-6 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm"
        >
          Open Camera Recorder
        </button>
      </div>
    );
  }

  const totalFrames = clip.frames.length;
  const maxRms = Math.max(0.08, ...clip.frames.map((f) => f.audioRms));
  const cvBadge = verdictStyle(activeVerdict);

  const handleRequestAiReview = async () => {
    if (aiLoading) return;
    setAiLoading(true);
    setAiError(null);
    try {
      // Pick up to 4 informative keyframes (start, bounce/mid, spike/current, end)
      const indices = new Set<number>([
        0,
        Math.floor(totalFrames * 0.4),
        clip.tipCatchEval?.spikeFrameIndex ??
          clip.lbwEval?.impactFrameIndex ??
          frameIdx,
        Math.max(0, totalFrames - 1),
      ]);
      const selectedFrames = Array.from(indices)
        .filter((i) => i >= 0 && i < totalFrames)
        .sort((a, b) => a - b)
        .map((i) => clip.frames[i]?.dataUrl)
        .filter((url): url is string => Boolean(url));

      const response = await fetch('/api/analyze-delivery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: clip.mode,
          battingHand: clip.battingHand,
          ballColor: clip.ballColor,
          frames: selectedFrames,
          cvMetrics: {
            estimatedSpeedKph: clip.estimatedSpeedKph,
            lbwEval: clip.lbwEval,
            tipCatchEval: clip.tipCatchEval,
            runOutEval: clip.runOutEval,
          },
        }),
      });

      const payload = await response.json();
      if (!response.ok) {
        throw new Error(
          payload.error || `Review request failed (${response.status}).`,
        );
      }

      onUpdateClip({
        ...clip,
        aiReview: payload as AiReviewResult,
      });
    } catch (err) {
      setAiError(
        err instanceof Error
          ? err.message
          : 'Unable to reach AI Third Umpire service.',
      );
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left: Frame-by-Frame Player & UltraEdge Timeline */}
      <section className="lg:col-span-7 flex flex-col gap-3">
        <div className="relative rounded-2xl overflow-hidden bg-[#0E1612] border border-emerald-950/80 shadow-xl">
          <canvas
            ref={canvasRef}
            width={720}
            height={480}
            data-testid="review-canvas"
            className="w-full aspect-[3/2] block"
          />

          <div className="absolute top-3 left-3 flex items-center gap-2 bg-black/75 backdrop-blur-sm px-2.5 py-1 rounded-lg text-xs font-mono tabular-nums text-slate-200 pointer-events-none">
            <span>
              Frame {frameIdx + 1}/{totalFrames}
            </span>
            <span aria-hidden="true" className="text-slate-500">·</span>
            <span>{clip.estimatedSpeedKph} kph</span>
            <span aria-hidden="true" className="text-slate-500">·</span>
            <span>{speed}x</span>
          </div>
        </div>

        {/* Scrubber + Precision Frame Stepper Bar */}
        <div className="rounded-2xl bg-[#121B16] border border-emerald-950/70 p-3 flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <input
              type="range"
              min={0}
              max={Math.max(0, totalFrames - 1)}
              value={frameIdx}
              onChange={(e) => {
                setIsPlaying(false);
                setFrameIdx(Number(e.target.value));
              }}
              aria-label="Frame scrubber"
              className="drs-scrubber flex-1"
            />
          </div>

          {/* UltraEdge Acoustic Spike Bar Timeline */}
          <div>
            <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5">
              <span className="flex items-center gap-1.5">
                <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
                Acoustic Edge Timeline
              </span>
              <span className="font-mono tabular-nums">
                {clip.tipCatchEval
                  ? `Peak +${clip.tipCatchEval.audioSpikeDb} dB`
                  : 'Synced Audio'}
              </span>
            </div>
            <div className="flex items-end gap-1 h-12 bg-[#0B110E] rounded-xl p-2">
              {clip.frames.map((frame, idx) => {
                const ratio = Math.max(0.1, frame.audioRms / maxRms);
                const isSpike =
                  clip.tipCatchEval?.spikeFrameIndex === idx || ratio > 0.65;
                const isCurrent = idx === frameIdx;
                return (
                  <button
                    key={frame.index}
                    type="button"
                    onClick={() => {
                      setIsPlaying(false);
                      setFrameIdx(idx);
                    }}
                    aria-label={`Jump to frame ${idx + 1}`}
                    className="flex-1 h-full flex items-end justify-center group"
                  >
                    <span
                      style={{ height: `${Math.round(ratio * 100)}%` }}
                      className={`w-full rounded-sm transition-colors ${
                        isCurrent
                          ? 'bg-white'
                          : isSpike
                            ? 'bg-amber-400'
                            : 'bg-emerald-600/60 group-hover:bg-emerald-400'
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Playback & Overlay Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setFrameIdx((prev) => Math.max(0, prev - 1));
                }}
                aria-label="Step -1 Frame"
                className="min-h-[44px] px-3 rounded-xl bg-[#0B110E] hover:bg-slate-800 text-slate-200 text-xs font-semibold flex items-center gap-1"
              >
                <ChevronLeft className="w-4 h-4" />
                -1f
              </button>
              <button
                type="button"
                onClick={() => setIsPlaying((p) => !p)}
                aria-label={isPlaying ? 'Pause replay' : 'Play replay'}
                className="min-h-[44px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5"
              >
                {isPlaying ? (
                  <>
                    <Pause className="w-4 h-4" />
                    Pause
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4" />
                    Play
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setFrameIdx((prev) =>
                    Math.min(totalFrames - 1, prev + 1),
                  );
                }}
                aria-label="Step +1 Frame"
                className="min-h-[44px] px-3 rounded-xl bg-[#0B110E] hover:bg-slate-800 text-slate-200 text-xs font-semibold flex items-center gap-1"
              >
                +1f
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              {[0.1, 0.25, 0.5, 1].map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => setSpeed(spd)}
                  className={`min-h-[44px] px-2.5 rounded-xl text-xs font-mono tabular-nums font-semibold transition-colors ${
                    speed === spd
                      ? 'bg-slate-800 text-white'
                      : 'bg-[#0B110E] text-slate-400 hover:text-white'
                  }`}
                >
                  {spd}x
                </button>
              ))}
            </div>
          </div>

          {/* Overlay toggles */}
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-emerald-950/60">
            <button
              type="button"
              onClick={() => setShowTrajectory((v) => !v)}
              className={`min-h-[44px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                showTrajectory
                  ? 'bg-emerald-600/25 text-emerald-300 border border-emerald-500/40'
                  : 'bg-[#0B110E] text-slate-400 border border-transparent'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              Ball Trajectory
            </button>
            <button
              type="button"
              onClick={() => setShowStumps((v) => !v)}
              className={`min-h-[44px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                showStumps
                  ? 'bg-emerald-600/25 text-emerald-300 border border-emerald-500/40'
                  : 'bg-[#0B110E] text-slate-400 border border-transparent'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              Stump Gate
            </button>
            <button
              type="button"
              onClick={() => setShowLoupe((v) => !v)}
              className={`min-h-[44px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                showLoupe
                  ? 'bg-emerald-600/25 text-emerald-300 border border-emerald-500/40'
                  : 'bg-[#0B110E] text-slate-400 border border-transparent'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
              2.4x Impact Loupe
            </button>
          </div>
        </div>
      </section>

      {/* Right: Computer Vision Verdict & AI Third Umpire */}
      <aside className="lg:col-span-5 flex flex-col gap-4">
        {/* Primary CV Verdict Card */}
        <div className="rounded-2xl bg-[#121B16] border border-emerald-950/70 p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-xs text-slate-400">
                {clip.mode.replace('_', ' ')} · {clip.battingHand} ·{' '}
                {clip.ballColor}
              </div>
              <h2 className="font-display text-2xl font-bold text-white mt-0.5">
                {clip.title}
              </h2>
            </div>
            <div
              data-testid="cv-verdict-box"
              className={`px-3 py-1.5 rounded-xl border font-display text-lg font-bold tracking-wide whitespace-nowrap shrink-0 flex items-center gap-1.5 ${cvBadge.bg} ${cvBadge.text}`}
            >
              {activeVerdict === 'OUT' ? (
                <ShieldAlert className="w-4 h-4" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              <span>{cvBadge.label}</span>
            </div>
          </div>

          {/* Mode-Specific Breakdown */}
          {clip.mode === 'LBW' && clip.lbwEval && (
            <div className="mt-4 flex flex-col gap-2.5">
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl bg-[#0B110E] p-3">
                  <div className="text-xs text-slate-400">Pitching</div>
                  <div className="text-sm font-semibold text-white mt-1">
                    {formatLineLabel(clip.lbwEval.pitching)}
                  </div>
                </div>
                <div className="rounded-xl bg-[#0B110E] p-3">
                  <div className="text-xs text-slate-400">Impact</div>
                  <div className="text-sm font-semibold text-white mt-1">
                    {formatLineLabel(clip.lbwEval.impact)}
                  </div>
                </div>
                <div className="rounded-xl bg-[#0B110E] p-3">
                  <div className="text-xs text-slate-400">Wickets</div>
                  <div
                    className={`text-sm font-semibold mt-1 ${
                      clip.lbwEval.wickets === 'HITTING'
                        ? 'text-red-400'
                        : clip.lbwEval.wickets === 'UMPIRES_CALL'
                          ? 'text-amber-300'
                          : 'text-emerald-400'
                    }`}
                  >
                    {formatLineLabel(clip.lbwEval.wickets)}
                  </div>
                </div>
              </div>
              <p className="text-sm text-slate-300 leading-relaxed">
                {clip.lbwEval.reason}
              </p>
            </div>
          )}

          {clip.mode === 'TIP_CATCH' && clip.tipCatchEval && (
            <div className="mt-4 flex flex-col gap-2.5">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl bg-[#0B110E] p-3">
                  <div className="text-xs text-slate-400">Bat Edge</div>
                  <div className="text-sm font-semibold text-white mt-1">
                    {clip.tipCatchEval.edgeDetected
                      ? 'Edge Spike Detected'
                      : 'Clear Gap'}
                  </div>
                </div>
                <div className="rounded-xl bg-[#0B110E] p-3">
                  <div className="text-xs text-slate-400">Turf Carry</div>
                  <div className="text-sm font-semibold text-white mt-1">
                    {clip.tipCatchEval.turfBounceBeforeCatch
                      ? 'Bounced on Turf'
                      : 'Clean Carry'}
                  </div>
                </div>
                <div className="rounded-xl bg-[#0B110E] p-3">
                  <div className="text-xs text-slate-400">Deflection Angle</div>
                  <div className="text-sm font-mono tabular-nums font-semibold text-white mt-1">
                    {clip.tipCatchEval.deflectionDeg.toFixed(1)}°
                  </div>
                </div>
                <div className="rounded-xl bg-[#0B110E] p-3">
                  <div className="text-xs text-slate-400">Acoustic Spike</div>
                  <div className="text-sm font-mono tabular-nums font-semibold text-white mt-1">
                    +{clip.tipCatchEval.audioSpikeDb.toFixed(1)} dB
                  </div>
                </div>
              </div>
              <p className="text-sm text-slate-300 leading-relaxed">
                {clip.tipCatchEval.reason}
              </p>
            </div>
          )}

          {clip.mode === 'RUN_OUT' && clip.runOutEval && (
            <div className="mt-4 flex flex-col gap-2.5">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl bg-[#0B110E] p-3">
                  <div className="text-xs text-slate-400">Stump Distance</div>
                  <div className="text-sm font-mono tabular-nums font-semibold text-white mt-1">
                    {clip.runOutEval.ballToStumpsDist} norm
                  </div>
                </div>
                <div className="rounded-xl bg-[#0B110E] p-3">
                  <div className="text-xs text-slate-400">Peak Frame</div>
                  <div className="text-sm font-mono tabular-nums font-semibold text-white mt-1">
                    {clip.runOutEval.bailBreakFrameIndex !== null
                      ? `Frame ${clip.runOutEval.bailBreakFrameIndex + 1}`
                      : 'Not Detected'}
                  </div>
                </div>
              </div>
              <p className="text-sm text-slate-300 leading-relaxed">
                {clip.runOutEval.reason}
              </p>
            </div>
          )}
        </div>

        {/* AI Third Umpire Multimodal Verification */}
        <div className="rounded-2xl bg-[#121B16] border border-emerald-950/70 p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-lg font-semibold text-white">
                Third Umpire Multimodal Review
              </h3>
              <p className="text-xs text-slate-400">
                Verifies bat-pad order, edge gap, and stump carry across keyframes.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleRequestAiReview}
            disabled={aiLoading}
            className="min-h-[48px] w-full px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-white disabled:opacity-60 text-slate-950 font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
          >
            <Scale className="w-4 h-4" />
            {aiLoading
              ? 'Reviewing Keyframes...'
              : clip.aiReview
                ? 'Re-run AI Third Umpire'
                : 'Ask AI Third Umpire'}
          </button>

          {aiError && (
            <div
              role="alert"
              className="rounded-xl border border-red-500/40 bg-red-950/30 px-3.5 py-2.5 text-xs text-red-200"
            >
              {aiError}
            </div>
          )}

          {clip.aiReview && (
            <div className="pt-3 border-t border-emerald-950/60 flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-400">AI Decision</span>
                <span className="font-mono tabular-nums text-xs text-emerald-300 font-semibold">
                  {clip.aiReview.verdict.replace('_', ' ')} ·{' '}
                  {clip.aiReview.confidence}% confidence
                </span>
              </div>
              <p className="text-sm font-medium text-white leading-relaxed">
                {clip.aiReview.summary}
              </p>
              {clip.aiReview.keyObservations.length > 0 && (
                <ul className="space-y-1.5 text-xs text-slate-300 list-disc pl-4">
                  {clip.aiReview.keyObservations.map((obs, i) => (
                    <li key={i}>{obs}</li>
                  ))}
                </ul>
              )}
              {clip.aiReview.ruleBreakdown && (
                <p className="text-xs text-slate-400 leading-relaxed">
                  {clip.aiReview.ruleBreakdown}
                </p>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
