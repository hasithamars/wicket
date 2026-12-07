import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Crosshair,
  Film,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Upload,
  Video,
} from 'lucide-react';
import type {
  BallColor,
  BallDetection,
  BattingHand,
  CheckMode,
  InputSource,
  RecordedFrame,
  SavedClip,
  SimulatorScenario,
  StumpCalibration,
} from '../types/drs';
import { DEFAULT_CALIBRATION } from '../cv/drsMath';
import { renderSimulatorFrame } from '../cv/pitchSimulator';
import { buildAnalyzedClip, CricketVisionTracker } from '../cv/visionEngine';
import { drawDrsOverlay } from './ViewfinderOverlay';

interface CameraRecorderViewProps {
  mode: CheckMode;
  onModeChange: (mode: CheckMode) => void;
  ballColor: BallColor;
  onBallColorChange: (color: BallColor) => void;
  battingHand: BattingHand;
  onBattingHandChange: (hand: BattingHand) => void;
  calibration: StumpCalibration;
  onCalibrationChange: (cal: StumpCalibration) => void;
  isCalibrating: boolean;
  onToggleCalibrating: (active: boolean) => void;
  onClipReady: (clip: SavedClip) => void;
}

const SCENARIO_BY_MODE: Record<CheckMode, SimulatorScenario[]> = {
  LBW: ['LBW_PLUMB', 'LBW_MISSING_LEG'],
  TIP_CATCH: ['TIP_CATCH_OUT', 'TIP_CATCH_NO_EDGE'],
  RUN_OUT: ['RUN_OUT_CLOSE'],
};

const SCENARIO_LABELS: Record<SimulatorScenario, string> = {
  LBW_PLUMB: 'LBW Plumb (In-Line)',
  LBW_MISSING_LEG: 'LBW Outside Leg',
  TIP_CATCH_OUT: 'Tip Catch (Faint Edge)',
  TIP_CATCH_NO_EDGE: 'Play & Miss (No Edge)',
  RUN_OUT_CLOSE: 'Close Stumping / Run-Out',
};

export const CameraRecorderView: React.FC<CameraRecorderViewProps> = ({
  mode,
  onModeChange,
  ballColor,
  onBallColorChange,
  battingHand,
  onBattingHandChange,
  calibration,
  onCalibrationChange,
  isCalibrating,
  onToggleCalibrating,
  onClipReady,
}) => {
  const [source, setSource] = useState<InputSource>('SIMULATOR');
  const [scenario, setScenario] = useState<SimulatorScenario>('LBW_PLUMB');
  const [isRecording, setIsRecording] = useState(false);
  const [recordCount, setRecordCount] = useState(0);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [uploadedVideoUrl, setUploadedVideoUrl] = useState<string | null>(null);
  const [liveTelemetry, setLiveTelemetry] = useState<{
    confidence: number;
    deflection: number;
    audioDb: number;
    phase: string;
    tracked: boolean;
  }>({
    confidence: 0,
    deflection: 0,
    audioDb: 0,
    phase: 'Ready',
    tracked: false,
  });

  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const workCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const trackerRef = useRef(new CricketVisionTracker());
  const trailRef = useRef<BallDetection[]>([]);
  const frameIndexRef = useRef(0);
  const simProgressRef = useRef(0);
  const recordedFramesRef = useRef<RecordedFrame[]>([]);
  const isRecordingRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioDataRef = useRef<Float32Array | null>(null);
  const draggingGateRef = useRef(false);

  // Sync default scenario when check mode changes
  useEffect(() => {
    const allowed = SCENARIO_BY_MODE[mode];
    if (!allowed.includes(scenario)) {
      setScenario(allowed[0]);
    }
  }, [mode, scenario]);

  const stopMediaStreams = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
    audioDataRef.current = null;
  }, []);

  // Setup Live Camera when source === 'CAMERA'
  useEffect(() => {
    if (source !== 'CAMERA') {
      stopMediaStreams();
      setCameraError(null);
      return;
    }

    let cancelled = false;
    async function startCamera() {
      setCameraError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError(
          'Camera access is unavailable in this browser context. Use Field Sim or Upload Video instead.',
        );
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: true,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        // Setup Web Audio RMS analyzer for real-time edge spike detection
        try {
          const AudioCtx = window.AudioContext;
          if (AudioCtx) {
            const ctx = new AudioCtx();
            const srcNode = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 512;
            srcNode.connect(analyser);
            audioCtxRef.current = ctx;
            analyserRef.current = analyser;
            audioDataRef.current = new Float32Array(analyser.fftSize);
          }
        } catch {
          // Audio optional if mic denied
        }
      } catch (err) {
        if (!cancelled) {
          const msg =
            err instanceof Error ? err.message : 'Camera permission denied.';
          setCameraError(
            `Could not open camera (${msg}). Switch to Field Sim or upload a video clip.`,
          );
        }
      }
    }

    startCamera();
    return () => {
      cancelled = true;
      stopMediaStreams();
    };
  }, [source, stopMediaStreams]);

  // Setup Uploaded Video when source === 'UPLOAD'
  useEffect(() => {
    const vid = videoRef.current;
    if (source !== 'UPLOAD' || !vid || !uploadedVideoUrl) return;
    vid.srcObject = null;
    vid.src = uploadedVideoUrl;
    vid.loop = true;
    vid.muted = true;
    vid.play().catch(() => {});
  }, [source, uploadedVideoUrl]);

  const finishRecordingAndAnalyze = useCallback(() => {
    isRecordingRef.current = false;
    setIsRecording(false);
    const captured = [...recordedFramesRef.current];
    recordedFramesRef.current = [];
    setRecordCount(0);

    if (captured.length < 3) return;

    const title =
      source === 'SIMULATOR'
        ? SCENARIO_LABELS[scenario]
        : source === 'CAMERA'
          ? `Live Pitch · ${mode.replace('_', ' ')}`
          : `Match Clip · ${mode.replace('_', ' ')}`;

    const clip = buildAnalyzedClip({
      id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      mode,
      ballColor,
      battingHand,
      source,
      calibration: { ...calibration },
      frames: captured,
    });
    onClipReady(clip);
  }, [
    ballColor,
    battingHand,
    calibration,
    mode,
    onClipReady,
    scenario,
    source,
  ]);

  // Real-time 30fps Computer Vision Processing Loop
  useEffect(() => {
    let rafId = 0;
    let lastTick = 0;

    const workCanvas =
      workCanvasRef.current ?? document.createElement('canvas');
    workCanvas.width = 480;
    workCanvas.height = 320;
    workCanvasRef.current = workCanvas;
    const workCtx = workCanvas.getContext('2d', { willReadFrequently: true });

    const loop = (now: number) => {
      rafId = requestAnimationFrame(loop);
      if (now - lastTick < 33) return;
      lastTick = now;

      const display = displayCanvasRef.current;
      if (!display || !workCtx) return;
      const dCtx = display.getContext('2d');
      if (!dCtx) return;

      const w = workCanvas.width;
      const h = workCanvas.height;
      let audioRms = 0.02;
      let phase = 'Scanning';

      if (source === 'SIMULATOR') {
        const stepSize = isRecordingRef.current ? 1 / 21 : 1 / 36;
        simProgressRef.current += stepSize;
        if (simProgressRef.current > 1) {
          simProgressRef.current = 0;
          trailRef.current = [];
          trackerRef.current.reset();
        }
        const simRes = renderSimulatorFrame(
          workCtx,
          w,
          h,
          simProgressRef.current,
          scenario,
          ballColor,
          battingHand,
          calibration,
        );
        audioRms = simRes.audioRms;
        phase = simRes.phaseLabel;
      } else {
        const vid = videoRef.current;
        if (vid && vid.readyState >= 2) {
          workCtx.drawImage(vid, 0, 0, w, h);
          phase = source === 'CAMERA' ? 'Live Optical Feed' : 'Video Feed';
        } else {
          workCtx.fillStyle = '#0f1714';
          workCtx.fillRect(0, 0, w, h);
          workCtx.fillStyle = '#94a3b8';
          workCtx.font = '500 14px "Plus Jakarta Sans", sans-serif';
          workCtx.textAlign = 'center';
          workCtx.fillText(
            source === 'CAMERA'
              ? 'Waiting for camera feed...'
              : 'Select a video file to analyze',
            w / 2,
            h / 2,
          );
          workCtx.textAlign = 'start';
        }

        if (analyserRef.current && audioDataRef.current) {
          const buf = audioDataRef.current as Float32Array<ArrayBuffer>;
          analyserRef.current.getFloatTimeDomainData(buf);
          let sumSq = 0;
          for (let i = 0; i < buf.length; i++) {
            sumSq += buf[i] * buf[i];
          }
          audioRms = Math.sqrt(sumSq / buf.length);
        }
      }

      const idx = frameIndexRef.current++;
      const imgData = workCtx.getImageData(0, 0, w, h);
      const detection = trackerRef.current.detectFrame(
        imgData,
        idx,
        Math.round(now),
        ballColor,
        true,
      );

      if (detection) {
        trailRef.current = [...trailRef.current.slice(-18), detection];
      }

      // Draw crisp clean frame to visible canvas + CV overlays
      dCtx.clearRect(0, 0, display.width, display.height);
      dCtx.drawImage(workCanvas, 0, 0, display.width, display.height);

      drawDrsOverlay(dCtx, display.width, display.height, {
        showStumps: true,
        showTrajectory: true,
        showLoupe: false,
        isCalibrating,
        mode,
        calibration,
        trail: trailRef.current,
        currentBall: detection,
        sourceCanvas: workCanvas,
      });

      if (idx % 3 === 0) {
        const audioDb = Math.max(
          0,
          Math.round(20 * Math.log10(Math.max(0.005, audioRms) / 0.015)),
        );
        setLiveTelemetry({
          confidence: detection ? Math.round(detection.confidence * 100) : 0,
          deflection: detection ? detection.deflectionDeg : 0,
          audioDb,
          phase,
          tracked: Boolean(detection),
        });
      }

      if (isRecordingRef.current) {
        const capIdx = recordedFramesRef.current.length;
        recordedFramesRef.current.push({
          index: capIdx,
          timestampMs: capIdx * 33,
          dataUrl: workCanvas.toDataURL('image/jpeg', 0.72),
          audioRms,
          ball: detection,
        });
        setRecordCount(capIdx + 1);

        const maxAutoFrames = source === 'SIMULATOR' ? 22 : 36;
        if (recordedFramesRef.current.length >= maxAutoFrames) {
          finishRecordingAndAnalyze();
        }
      }
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [
    ballColor,
    battingHand,
    calibration,
    finishRecordingAndAnalyze,
    isCalibrating,
    mode,
    scenario,
    source,
  ]);

  const handleToggleRecord = () => {
    if (isRecording) {
      finishRecordingAndAnalyze();
      return;
    }
    trackerRef.current.reset();
    trailRef.current = [];
    recordedFramesRef.current = [];
    if (source === 'SIMULATOR') {
      simProgressRef.current = 0;
    }
    setRecordCount(0);
    isRecordingRef.current = true;
    setIsRecording(true);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (uploadedVideoUrl) {
      URL.revokeObjectURL(uploadedVideoUrl);
    }
    const url = URL.createObjectURL(file);
    setUploadedVideoUrl(url);
    setSource('UPLOAD');
  };

  // Drag-to-align stump gate directly on viewfinder when calibrating
  const updateGateFromPointer = (
    e: React.PointerEvent<HTMLCanvasElement>,
  ) => {
    if (!isCalibrating || !displayCanvasRef.current) return;
    const rect = displayCanvasRef.current.getBoundingClientRect();
    const nx = Math.max(0.1, Math.min(0.9, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0.1, Math.min(0.85, (e.clientY - rect.top) / rect.height));
    onCalibrationChange({
      ...calibration,
      x: Number(
        Math.max(0.05, Math.min(0.95 - calibration.width, nx - calibration.width / 2)).toFixed(3),
      ),
      y: Number(
        Math.max(0.05, Math.min(0.9 - calibration.height, ny - calibration.height / 2)).toFixed(3),
      ),
    });
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Hidden video element for live camera / uploaded video */}
      <video ref={videoRef} playsInline muted className="hidden" />
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*"
        onChange={handleFileChange}
        className="hidden"
        aria-label="Upload cricket match video"
      />

      {/* Left Column: Viewfinder & Thumb-Zone Recorder Controls */}
      <section className="lg:col-span-7 flex flex-col gap-3">
        <div className="relative rounded-2xl overflow-hidden bg-[#0E1612] border border-emerald-950/80 shadow-xl">
          <canvas
            ref={displayCanvasRef}
            width={720}
            height={480}
            data-testid="viewfinder-canvas"
            onPointerDown={(e) => {
              if (!isCalibrating) return;
              draggingGateRef.current = true;
              updateGateFromPointer(e);
            }}
            onPointerMove={(e) => {
              if (draggingGateRef.current) updateGateFromPointer(e);
            }}
            onPointerUp={() => {
              draggingGateRef.current = false;
            }}
            onPointerLeave={() => {
              draggingGateRef.current = false;
            }}
            className={`w-full aspect-[3/2] block ${isCalibrating ? 'cursor-crosshair' : ''}`}
          />

          {/* Top-left subtle viewfinder HUD */}
          <div className="absolute top-3 left-3 flex items-center gap-2 bg-black/70 backdrop-blur-sm px-2.5 py-1 rounded-lg text-xs font-mono tabular-nums text-slate-200 pointer-events-none">
            <span>{mode.replace('_', ' ')}</span>
            <span aria-hidden="true" className="text-slate-500">·</span>
            <span>{battingHand}</span>
            <span aria-hidden="true" className="text-slate-500">·</span>
            <span>{liveTelemetry.phase}</span>
          </div>

          {isRecording && (
            <div className="absolute top-3 right-3 flex items-center gap-1.5 bg-red-600/90 px-2.5 py-1 rounded-lg text-xs font-mono tabular-nums font-semibold text-white pointer-events-none">
              <span className="w-2 h-2 rounded-full bg-white" />
              <span>REC {recordCount}f</span>
            </div>
          )}

          {isCalibrating && (
            <div className="absolute bottom-3 left-3 right-3 bg-black/80 backdrop-blur-md border border-emerald-500/40 rounded-xl px-3 py-2 text-xs text-emerald-200 flex items-center justify-between gap-2">
              <span>Tap or drag anywhere on the pitch to position the 3-stump gate.</span>
              <button
                type="button"
                onClick={() => onToggleCalibrating(false)}
                className="min-h-[36px] px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold whitespace-nowrap shrink-0 flex items-center gap-1"
              >
                <Check className="w-3.5 h-3.5" />
                Done
              </button>
            </div>
          )}
        </div>

        {/* Camera permission error banner with instant fallback action */}
        {cameraError && (
          <div
            role="alert"
            className="rounded-xl border border-amber-500/40 bg-amber-950/30 px-4 py-3 text-sm text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <span>{cameraError}</span>
            <button
              type="button"
              onClick={() => setSource('SIMULATOR')}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-amber-500 text-slate-950 font-semibold text-xs whitespace-nowrap shrink-0"
            >
              Use Field Sim
            </button>
          </div>
        )}

        {/* Primary Thumb-Zone Recorder Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-[#121B16] border border-emerald-950/70 rounded-2xl p-3">
          <div className="flex items-center gap-1 bg-[#0B110E] p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setSource('SIMULATOR')}
              className={`min-h-[44px] px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                source === 'SIMULATOR'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Play className="w-3.5 h-3.5" />
              Field Sim
            </button>
            <button
              type="button"
              onClick={() => setSource('CAMERA')}
              className={`min-h-[44px] px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                source === 'CAMERA'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Camera className="w-3.5 h-3.5" />
              Camera
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className={`min-h-[44px] px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                source === 'UPLOAD'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              Upload
            </button>
          </div>

          <button
            type="button"
            onClick={handleToggleRecord}
            className={`min-h-[48px] flex-1 sm:flex-initial px-6 py-2.5 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-transform active:scale-[0.98] ${
              isRecording
                ? 'bg-red-600 hover:bg-red-500 text-white'
                : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
            }`}
          >
            {isRecording ? (
              <>
                <Square className="w-4 h-4 fill-current" />
                Stop &amp; Analyze
              </>
            ) : (
              <>
                <Video className="w-4 h-4" />
                Record Delivery
              </>
            )}
          </button>
        </div>
      </section>

      {/* Right Column: Wicket Appeal Setup & Live Optical Telemetry */}
      <aside className="lg:col-span-5 flex flex-col gap-4">
        {/* Decision Mode & Match Setup */}
        <div className="rounded-2xl bg-[#121B16] border border-emerald-950/70 p-4 flex flex-col gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-2">
              Wicket Appeal Mode
            </label>
            <div className="grid grid-cols-3 gap-1.5 bg-[#0B110E] p-1 rounded-xl">
              {(
                [
                  { id: 'LBW', label: 'LBW' },
                  { id: 'TIP_CATCH', label: 'Tip Catch' },
                  { id: 'RUN_OUT', label: 'Run-Out' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onModeChange(item.id)}
                  className={`min-h-[44px] px-2 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                    mode === item.id
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {source === 'SIMULATOR' && (
            <div>
              <label
                htmlFor="sim-scenario-select"
                className="block text-xs font-medium text-slate-400 mb-2"
              >
                Simulated Delivery Scenario
              </label>
              <select
                id="sim-scenario-select"
                value={scenario}
                onChange={(e) =>
                  setScenario(e.target.value as SimulatorScenario)
                }
                className="w-full min-h-[44px] rounded-xl bg-[#0B110E] border border-emerald-950/80 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              >
                {SCENARIO_BY_MODE[mode].map((sc) => (
                  <option key={sc} value={sc}>
                    {SCENARIO_LABELS[sc]}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-2">
                Batter Stance
              </label>
              <div className="grid grid-cols-2 gap-1 bg-[#0B110E] p-1 rounded-xl">
                {(['RHB', 'LHB'] as const).map((hand) => (
                  <button
                    key={hand}
                    type="button"
                    onClick={() => onBattingHandChange(hand)}
                    className={`min-h-[44px] rounded-lg text-xs font-semibold transition-colors ${
                      battingHand === hand
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {hand}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label
                htmlFor="ball-color-select"
                className="block text-xs font-medium text-slate-400 mb-2"
              >
                Ball Color
              </label>
              <select
                id="ball-color-select"
                value={ballColor}
                onChange={(e) => onBallColorChange(e.target.value as BallColor)}
                className="w-full min-h-[52px] rounded-xl bg-[#0B110E] border border-emerald-950/80 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              >
                <option value="RED">Red Leather</option>
                <option value="WHITE">White ODI</option>
                <option value="PINK">Pink Test</option>
                <option value="TENNIS">Tennis / Tape</option>
              </select>
            </div>
          </div>

          {/* Stump Gate Calibration Controls */}
          <div className="pt-3 border-t border-emerald-950/60">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
                <SlidersHorizontal className="w-4 h-4 text-emerald-400" />
                <span>Stump Gate Calibration</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onCalibrationChange({ ...DEFAULT_CALIBRATION })}
                  className="min-h-[36px] px-2.5 py-1 rounded-lg text-xs text-slate-300 hover:text-white bg-[#0B110E] flex items-center gap-1"
                  aria-label="Reset stump calibration"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset
                </button>
                <button
                  type="button"
                  onClick={() => onToggleCalibrating(!isCalibrating)}
                  className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors ${
                    isCalibrating
                      ? 'bg-emerald-600 text-white'
                      : 'bg-[#0B110E] text-emerald-400 hover:bg-emerald-950/60'
                  }`}
                >
                  <Crosshair className="w-3.5 h-3.5" />
                  {isCalibrating ? 'Editing Gate' : 'Drag Gate'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="flex flex-col gap-1 text-slate-400">
                <span>Gate Width ({Math.round(calibration.width * 100)}%)</span>
                <input
                  type="range"
                  min={0.06}
                  max={0.28}
                  step={0.01}
                  value={calibration.width}
                  onChange={(e) =>
                    onCalibrationChange({
                      ...calibration,
                      width: Number(e.target.value),
                    })
                  }
                  className="drs-scrubber w-full"
                />
              </label>
              <label className="flex flex-col gap-1 text-slate-400">
                <span>Crease Line ({Math.round(calibration.creaseY * 100)}%)</span>
                <input
                  type="range"
                  min={0.45}
                  max={0.88}
                  step={0.01}
                  value={calibration.creaseY}
                  onChange={(e) =>
                    onCalibrationChange({
                      ...calibration,
                      creaseY: Number(e.target.value),
                    })
                  }
                  className="drs-scrubber w-full"
                />
              </label>
            </div>
          </div>
        </div>

        {/* Live Computer Vision Readout */}
        <div className="rounded-2xl bg-[#121B16] border border-emerald-950/70 p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-lg font-semibold tracking-wide text-slate-100">
              Live Optical Telemetry
            </h2>
            <span className="text-xs font-mono text-emerald-400">
              {liveTelemetry.tracked ? 'Ball Locked' : 'Scanning Pitch'}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-3 pt-2 border-t border-emerald-950/60">
            <div>
              <div className="text-xs text-slate-400">Ball Lock</div>
              <div className="text-xl font-mono tabular-nums font-semibold text-white mt-0.5">
                {liveTelemetry.confidence}%
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-400">Deflection</div>
              <div className="text-xl font-mono tabular-nums font-semibold text-white mt-0.5">
                {liveTelemetry.deflection.toFixed(1)}°
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-400">Audio Spike</div>
              <div className="text-xl font-mono tabular-nums font-semibold text-white mt-0.5">
                +{liveTelemetry.audioDb} dB
              </div>
            </div>
          </div>
        </div>

        <div className="text-xs text-slate-400 flex items-center gap-2 px-1">
          <Film className="w-4 h-4 text-emerald-500 shrink-0" />
          <span>
            Mount phone steady behind bowler’s arm or square leg for best LBW &amp; edge tracking accuracy.
          </span>
        </div>
      </aside>
    </div>
  );
};
