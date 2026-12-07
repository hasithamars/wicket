import React from 'react';
import { ChevronRight, Trash2, Video } from 'lucide-react';
import type { SavedClip, VerdictCall } from '../types/drs';

interface ClipsLibraryViewProps {
  clips: SavedClip[];
  activeClipId: string | null;
  onSelectClip: (clip: SavedClip) => void;
  onDeleteClip: (id: string) => void;
  onGoToCamera: () => void;
}

function getClipVerdict(clip: SavedClip): VerdictCall {
  if (clip.mode === 'LBW' && clip.lbwEval) return clip.lbwEval.verdict;
  if (clip.mode === 'TIP_CATCH' && clip.tipCatchEval)
    return clip.tipCatchEval.verdict;
  if (clip.mode === 'RUN_OUT' && clip.runOutEval)
    return clip.runOutEval.verdict;
  return 'INCONCLUSIVE';
}

export const ClipsLibraryView: React.FC<ClipsLibraryViewProps> = ({
  clips,
  activeClipId,
  onSelectClip,
  onDeleteClip,
  onGoToCamera,
}) => {
  if (clips.length === 0) {
    return (
      <div className="rounded-2xl bg-[#121B16] border border-emerald-950/70 p-8 text-center max-w-xl mx-auto my-8">
        <Video className="w-8 h-8 text-emerald-400 mx-auto mb-3" />
        <h2 className="font-display text-2xl font-bold text-white">
          No Saved Deliveries Yet
        </h2>
        <p className="text-sm text-slate-400 mt-2">
          Captured LBW appeals, tip catches, and run-out checks appear here for side-by-side replay.
        </p>
        <button
          type="button"
          onClick={onGoToCamera}
          className="mt-5 min-h-[48px] px-6 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm"
        >
          Record First Delivery
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto flex flex-col gap-3">
      <div className="flex items-center justify-between px-1">
        <h2 className="font-display text-xl font-bold text-white">
          Saved Delivery Reviews
        </h2>
        <span className="text-xs font-mono tabular-nums text-slate-400">
          {clips.length} {clips.length === 1 ? 'clip' : 'clips'}
        </span>
      </div>

      <div className="rounded-2xl bg-[#121B16] border border-emerald-950/70 divide-y divide-emerald-950/60 overflow-hidden">
        {clips.map((clip) => {
          const verdict = getClipVerdict(clip);
          const thumb =
            clip.frames[Math.floor(clip.frames.length * 0.65)]?.dataUrl ||
            clip.frames[0]?.dataUrl;
          const isSelected = clip.id === activeClipId;
          const timeLabel = new Date(clip.createdAt).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          });

          const verdictColor =
            verdict === 'OUT'
              ? 'text-red-400'
              : verdict === 'UMPIRES_CALL'
                ? 'text-amber-300'
                : 'text-emerald-400';

          return (
            <div
              key={clip.id}
              className={`flex items-center gap-3 p-3 transition-colors ${
                isSelected ? 'bg-emerald-950/35' : 'hover:bg-[#17231D]'
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectClip(clip)}
                className="flex-1 min-w-0 flex items-center gap-3 text-left min-h-[56px]"
              >
                <div className="w-20 h-14 rounded-xl overflow-hidden bg-[#0B110E] shrink-0 border border-emerald-950/80">
                  {thumb ? (
                    <img
                      src={thumb}
                      alt={clip.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : null}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-white truncate">
                    {clip.title}
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5 font-mono tabular-nums">
                    <span className={`font-semibold ${verdictColor}`}>
                      {verdict.replace('_', ' ')}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{clip.mode.replace('_', ' ')}</span>
                    <span aria-hidden="true">·</span>
                    <span>{clip.estimatedSpeedKph} kph</span>
                    <span aria-hidden="true">·</span>
                    <span>{timeLabel}</span>
                  </div>
                </div>

                <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => onDeleteClip(clip.id)}
                aria-label={`Delete '${clip.title}'`}
                className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-slate-400 hover:text-red-400 hover:bg-red-950/30 transition-colors shrink-0"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};
