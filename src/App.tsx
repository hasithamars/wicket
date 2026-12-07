import { useCallback, useEffect, useState } from 'react';
import { Camera, Film, PlayCircle } from 'lucide-react';
import type {
  BallColor,
  BattingHand,
  CheckMode,
  SavedClip,
  StumpCalibration,
} from './types/drs';
import { DEFAULT_CALIBRATION } from './cv/drsMath';
import {
  generateSimulatedClip,
  hasSeededInitialClips,
  loadSavedClips,
  markSeededInitialClips,
  persistSavedClips,
} from './utils/storage';
import { CameraRecorderView } from './components/CameraRecorderView';
import { ReviewDeckView } from './components/ReviewDeckView';
import { ClipsLibraryView } from './components/ClipsLibraryView';

type AppTab = 'camera' | 'review' | 'clips';

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('camera');
  const [mode, setMode] = useState<CheckMode>('LBW');
  const [ballColor, setBallColor] = useState<BallColor>('RED');
  const [battingHand, setBattingHand] = useState<BattingHand>('RHB');
  const [calibration, setCalibration] = useState<StumpCalibration>({
    ...DEFAULT_CALIBRATION,
  });
  const [isCalibrating, setIsCalibrating] = useState(false);

  const [clips, setClips] = useState<SavedClip[]>([]);
  const [activeClipId, setActiveClipId] = useState<string | null>(null);

  // Initialize saved clips and deterministic demo deliveries on first visit
  useEffect(() => {
    const existing = loadSavedClips();
    if (existing.length > 0 || hasSeededInitialClips()) {
      setClips(existing);
      setActiveClipId(existing[0]?.id ?? null);
      return;
    }

    const lbwSeed = generateSimulatedClip({
      scenario: 'LBW_PLUMB',
      mode: 'LBW',
      ballColor: 'RED',
      battingHand: 'RHB',
      title: 'LBW Plumb (Sample Over 14.2)',
    });
    const tipSeed = generateSimulatedClip({
      scenario: 'TIP_CATCH_OUT',
      mode: 'TIP_CATCH',
      ballColor: 'RED',
      battingHand: 'RHB',
      title: 'Tip Catch Edge (Sample Over 16.4)',
    });

    const initial = [lbwSeed, tipSeed];
    setClips(initial);
    setActiveClipId(lbwSeed.id);
    persistSavedClips(initial);
    markSeededInitialClips();
  }, []);

  const handleClipReady = useCallback((newClip: SavedClip) => {
    setClips((prev) => {
      const next = [newClip, ...prev];
      persistSavedClips(next);
      return next;
    });
    setActiveClipId(newClip.id);
    setIsCalibrating(false);
    setActiveTab('review');
  }, []);

  const handleUpdateClip = useCallback((updated: SavedClip) => {
    setClips((prev) => {
      const next = prev.map((c) => (c.id === updated.id ? updated : c));
      persistSavedClips(next);
      return next;
    });
  }, []);

  const handleDeleteClip = useCallback(
    (id: string) => {
      setClips((prev) => {
        const next = prev.filter((c) => c.id !== id);
        persistSavedClips(next);
        if (activeClipId === id) {
          setActiveClipId(next[0]?.id ?? null);
        }
        return next;
      });
    },
    [activeClipId],
  );

  const activeClip = clips.find((c) => c.id === activeClipId) ?? null;

  return (
    <div
      className="min-h-screen bg-[#0B110E] text-slate-100 flex flex-col pb-16 md:pb-6"
      data-active-tab={activeTab}
    >
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 h-14 bg-[#0B110E]/90 backdrop-blur-md border-b border-emerald-950/70">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-8">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('camera');
            }}
            className="font-display text-2xl font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            CreaseSight
          </a>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium"
          >
            <button
              type="button"
              onClick={() => setActiveTab('camera')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'camera'
                  ? 'border-emerald-400 text-white'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              Camera Recorder
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('review')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'review'
                  ? 'border-emerald-400 text-white'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              Frame Review
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('clips')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'clips'
                  ? 'border-emerald-400 text-white'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              Saved Clips
            </button>
          </nav>

          <div className="flex items-center shrink-0">
            {activeTab === 'camera' ? (
              <button
                type="button"
                onClick={() => setIsCalibrating((v) => !v)}
                className={`min-h-[40px] px-4 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  isCalibrating
                    ? 'bg-emerald-500 text-slate-950'
                    : 'bg-[#121B16] border border-emerald-900/70 text-emerald-300 hover:bg-emerald-950/60'
                }`}
              >
                {isCalibrating ? 'Finish Gate' : 'Calibrate Stumps'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab('camera')}
                className="min-h-[40px] px-4 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
              >
                New Delivery
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-4 sm:py-6">
        {activeTab === 'camera' && (
          <CameraRecorderView
            mode={mode}
            onModeChange={setMode}
            ballColor={ballColor}
            onBallColorChange={setBallColor}
            battingHand={battingHand}
            onBattingHandChange={setBattingHand}
            calibration={calibration}
            onCalibrationChange={setCalibration}
            isCalibrating={isCalibrating}
            onToggleCalibrating={setIsCalibrating}
            onClipReady={handleClipReady}
          />
        )}

        {activeTab === 'review' && (
          <ReviewDeckView
            clip={activeClip}
            onUpdateClip={handleUpdateClip}
            onGoToCamera={() => setActiveTab('camera')}
          />
        )}

        {activeTab === 'clips' && (
          <ClipsLibraryView
            clips={clips}
            activeClipId={activeClipId}
            onSelectClip={(selected) => {
              setActiveClipId(selected.id);
              setActiveTab('review');
            }}
            onDeleteClip={handleDeleteClip}
            onGoToCamera={() => setActiveTab('camera')}
          />
        )}
      </main>

      {/* Mobile Fixed Bottom Navigation Bar (56px = 6.6% of 844px viewport) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-[#0B110E]/95 backdrop-blur-md border-t border-emerald-950/80 grid grid-cols-3"
      >
        <button
          type="button"
          onClick={() => setActiveTab('camera')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
            activeTab === 'camera' ? 'text-emerald-400' : 'text-slate-400'
          }`}
        >
          <Camera className="w-5 h-5" />
          <span>Camera</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('review')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
            activeTab === 'review' ? 'text-emerald-400' : 'text-slate-400'
          }`}
        >
          <PlayCircle className="w-5 h-5" />
          <span>Review</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('clips')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
            activeTab === 'clips' ? 'text-emerald-400' : 'text-slate-400'
          }`}
        >
          <Film className="w-5 h-5" />
          <span>Clips ({clips.length})</span>
        </button>
      </nav>
    </div>
  );
}
