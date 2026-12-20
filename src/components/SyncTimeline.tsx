import { useMemo, useRef, useState } from 'react';
import { ZoomIn, ZoomOut } from 'lucide-react';
import type { DissectionRecord, TimelineAlignmentLine } from '../types/dissection';
import type { UnifiedCutItem } from './VideoStage';
import {
  computeTimelineAlignments,
  formatOffsetMs,
  formatTimecode,
} from '../utils/format';

interface SyncTimelineProps {
  record: DissectionRecord;
  cuts: UnifiedCutItem[];
  currentTime: number;
  resolvedDuration: number;
  activeCut: UnifiedCutItem | null;
  onSeek: (time: number, autoplay?: boolean) => void;
  onSelectCut: (cut: UnifiedCutItem, autoplay?: boolean) => void;
}

const ZOOM_LEVELS = [1, 2, 3, 5, 8];

export function SyncTimeline({
  record,
  cuts,
  currentTime,
  resolvedDuration,
  activeCut,
  onSeek,
  onSelectCut,
}: SyncTimelineProps) {
  const [zoom, setZoom] = useState(1);
  const [showAlignLines, setShowAlignLines] = useState(true);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverNote, setHoverNote] = useState<string | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const duration = Math.max(1, resolvedDuration, record.durationSec);
  const pct = (sec: number) => Math.max(0, Math.min(100, (sec / duration) * 100));

  const alignmentLines: TimelineAlignmentLine[] = useMemo(
    () => computeTimelineAlignments(record, 0.06),
    [record]
  );

  const timeFromClientX = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return ratio * duration;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button[data-item="true"]')) return;
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    onSeek(timeFromClientX(e.clientX), false);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    setHoverTime(timeFromClientX(e.clientX));
    if (draggingRef.current) onSeek(timeFromClientX(e.clientX), false);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingRef.current) {
      draggingRef.current = false;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    }
  };

  const rulerTicks = useMemo(() => {
    const target = Math.min(28, Math.max(6, Math.round(10 * zoom)));
    const rawStep = duration / target;
    const nice = [0.5, 1, 2, 5, 10, 15, 20, 30, 60, 120];
    const step = nice.find((s) => s >= rawStep) ?? 120;
    const ticks: number[] = [];
    for (let t = 0; t <= duration; t += step) ticks.push(Number(t.toFixed(2)));
    return ticks;
  }, [duration, zoom]);

  const beatGrid = record.measured?.beatGrid ?? [];
  const waveformPeaks = record.measured?.waveformPeaks ?? [];
  const lyricPhrases = record.ai?.lyricPhrases ?? [];
  const nonMusicSounds = record.ai?.nonMusicSounds ?? [];
  const onScreenActions = record.ai?.onScreenActions ?? [];
  const onScreenText = record.ai?.onScreenText ?? [];
  const emotionCurve = record.ai?.emotionCurve ?? [];

  const emotionSeries = useMemo(
    () => [
      { key: 'curiosity' as const, label: 'Curiosity', color: '#F59E0B' },
      { key: 'satisfaction' as const, label: 'Satisfaction', color: '#2DD4BF' },
      { key: 'surprise' as const, label: 'Surprise', color: '#FB7185' },
      { key: 'humor' as const, label: 'Humor', color: '#A78BFA' },
      { key: 'awe' as const, label: 'Awe', color: '#38BDF8' },
    ],
    []
  );

  const zoomIdx = ZOOM_LEVELS.indexOf(zoom);

  return (
    <section
      id="timeline-section"
      className="bg-[#12151C] border border-white/[0.08] rounded-xl overflow-hidden"
    >
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-white/[0.07] bg-[#0F1218]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="text-sm font-medium text-[#E8ECF2]">7-Row Sync Timeline</h2>
          <span className="text-xs text-[#788296]">
            {record.measured ? 'Measured cuts & beats · AI text & emotion layers' : 'AI-estimated layers'}
          </span>
          <span aria-hidden="true" className="text-[#475569]">·</span>
          <span className="font-mono tabular-nums text-xs text-teal-300">
            {alignmentLines.length} alignments ≤60 ms
          </span>
          {hoverTime !== null && (
            <>
              <span aria-hidden="true" className="text-[#475569]">·</span>
              <span className="font-mono tabular-nums text-xs text-[#CBD5E1]">
                {formatTimecode(hoverTime)}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setShowAlignLines((v) => !v)}
            className={`px-2.5 py-1 text-xs rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              showAlignLines
                ? 'bg-teal-500/20 text-teal-300 border border-teal-500/40'
                : 'bg-white/[0.05] text-[#8B95A7] border border-transparent hover:text-white'
            }`}
          >
            Sync Lines (≤60 ms)
          </button>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => zoomIdx > 0 && setZoom(ZOOM_LEVELS[zoomIdx - 1])}
              disabled={zoomIdx <= 0}
              className="w-7 h-7 inline-flex items-center justify-center rounded-md bg-white/[0.05] text-[#CBD5E1] hover:bg-white/[0.1] disabled:opacity-35 transition-colors cursor-pointer"
              aria-label="Zoom out timeline"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono tabular-nums text-xs text-[#94A3B8] w-9 text-center">
              {zoom}x
            </span>
            <button
              type="button"
              onClick={() => zoomIdx < ZOOM_LEVELS.length - 1 && setZoom(ZOOM_LEVELS[zoomIdx + 1])}
              disabled={zoomIdx >= ZOOM_LEVELS.length - 1}
              className="w-7 h-7 inline-flex items-center justify-center rounded-md bg-white/[0.05] text-[#CBD5E1] hover:bg-white/[0.1] disabled:opacity-35 transition-colors cursor-pointer"
              aria-label="Zoom in timeline"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* 7-Row Grid */}
      <div className="grid grid-cols-[126px_1fr] sm:grid-cols-[148px_1fr]">
        {/* Row Headers */}
        <div className="bg-[#0F1218] border-r border-white/[0.07] text-[11px] font-medium select-none">
          <div className="h-7 px-3 flex items-center border-b border-white/[0.06] font-mono text-[#64748B]">
            TC
          </div>
          <div className="h-14 px-3 flex flex-col justify-center border-b border-white/[0.06]">
            <span className="text-[#E8ECF2]">Picture Cuts</span>
            <span className="text-[10px] text-[#64748B]">
              {record.measured ? 'measured · 30 fps' : 'ai estimate'}
            </span>
          </div>
          <div className="h-16 px-3 flex flex-col justify-center border-b border-white/[0.06]">
            <span className="text-[#E8ECF2]">Beat Grid</span>
            <span className="text-[10px] text-[#64748B]">
              {record.measured ? `${record.measured.bpm} BPM · 4/4` : 'no audio grid'}
            </span>
          </div>
          <div className="h-12 px-3 flex flex-col justify-center border-b border-white/[0.06]">
            <span className="text-[#E8ECF2]">Lyric Phrases</span>
            <span className="text-[10px] text-[#64748B]">ai · {lyricPhrases.length}</span>
          </div>
          <div className="h-12 px-3 flex flex-col justify-center border-b border-white/[0.06]">
            <span className="text-[#E8ECF2]">Non-Music Sounds</span>
            <span className="text-[10px] text-[#64748B]">ai · {nonMusicSounds.length}</span>
          </div>
          <div className="h-12 px-3 flex flex-col justify-center border-b border-white/[0.06]">
            <span className="text-[#E8ECF2]">On-Screen Actions</span>
            <span className="text-[10px] text-[#64748B]">ai · {onScreenActions.length}</span>
          </div>
          <div className="h-12 px-3 flex flex-col justify-center border-b border-white/[0.06]">
            <span className="text-[#E8ECF2]">On-Screen Text</span>
            <span className="text-[10px] text-[#64748B]">ai · {onScreenText.length}</span>
          </div>
          <div className="h-20 px-3 flex flex-col justify-center">
            <span className="text-[#E8ECF2]">Emotion Curve</span>
            <span className="text-[10px] text-[#64748B]">ai · 0–10 / sec</span>
          </div>
        </div>

        {/* Scrollable Tracks */}
        <div className="overflow-x-auto studio-scroll">
          <div
            ref={trackRef}
            className="relative select-none cursor-crosshair"
            style={{ width: `${zoom * 100}%`, minWidth: '100%' }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={() => {
              setHoverTime(null);
              setHoverNote(null);
            }}
          >
            {/* Vertical alignment lines where >=2 rows align within <= 60ms */}
            {showAlignLines &&
              alignmentLines.map((al, i) => (
                <div
                  key={`align-${i}`}
                  onMouseEnter={() =>
                    setHoverNote(`${formatTimecode(al.timeSec)} · Aligned: ${al.label}`)
                  }
                  onMouseLeave={() => setHoverNote(null)}
                  className="absolute top-7 bottom-0 w-px z-10 pointer-events-none"
                  style={{
                    left: `${pct(al.timeSec)}%`,
                    backgroundColor:
                      al.rows.length >= 3
                        ? 'rgba(245, 158, 11, 0.55)'
                        : 'rgba(45, 212, 191, 0.36)',
                  }}
                />
              ))}

            {/* Ruler */}
            <div className="relative h-7 border-b border-white/[0.06] bg-[#0D1016]">
              {rulerTicks.map((t) => (
                <div
                  key={t}
                  className="absolute top-0 bottom-0 flex flex-col justify-between pointer-events-none"
                  style={{ left: `${pct(t)}%` }}
                >
                  <span className="pl-1 pt-0.5 text-[10px] font-mono tabular-nums text-[#788296] whitespace-nowrap">
                    {formatTimecode(t, zoom >= 3)}
                  </span>
                  <span className="w-px h-2 bg-white/[0.14]" />
                </div>
              ))}
            </div>

            {/* Row 1: Picture Cuts */}
            <div className="relative h-14 border-b border-white/[0.06] bg-[#0E1117]">
              {cuts.map((cut, idx) => {
                const left = pct(cut.timestampSec);
                const rawWidth = pct(cut.endSec) - left;
                const width = Math.max(0.35, rawWidth);
                const isActive = activeCut?.index === cut.index;
                return (
                  <button
                    key={cut.index}
                    type="button"
                    data-item="true"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectCut(cut, true);
                    }}
                    onMouseEnter={() =>
                      setHoverNote(
                        `Cut #${cut.index} · ${formatTimecode(cut.timestampSec)} (${formatOffsetMs(cut.offsetMs)}) · ${cut.visualDescription || 'Measured shot'}`
                      )
                    }
                    onMouseLeave={() => setHoverNote(null)}
                    className={`absolute top-1.5 bottom-1.5 rounded-[3px] text-left overflow-hidden px-1.5 transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-amber-500/25 ring-1 ring-amber-400 z-20'
                        : idx % 2 === 0
                        ? 'bg-[#1C2230] hover:bg-[#242C3D]'
                        : 'bg-[#161B26] hover:bg-[#202736]'
                    }`}
                    style={{
                      left: `${left}%`,
                      width: `calc(${width}% - 1px)`,
                      borderTop: `2px solid ${cut.onBeat ? '#2DD4BF' : '#F59E0B'}`,
                    }}
                  >
                    <div className="text-[10px] font-mono tabular-nums text-[#E8ECF2] truncate mt-0.5">
                      {String(cut.index).padStart(2, '0')}
                      {rawWidth > 5 && cut.offsetMs !== null && (
                        <span className="ml-1 text-[9px] text-[#94A3B8]">
                          {formatOffsetMs(cut.offsetMs)}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
              {/* Subtle action-peak impact markers inside measured shots */}
              {record.measured &&
                cuts.map((cut) =>
                  cut.actionPeakSec !== null ? (
                    <span
                      key={`pk-${cut.index}`}
                      title={`Action peak #${cut.index} at ${cut.actionPeakSec.toFixed(2)}s`}
                      className={`pointer-events-none absolute bottom-1.5 w-1.5 h-1.5 -ml-[3px] rounded-full z-20 ${
                        cut.actionPeakOnBeat ? 'bg-teal-300' : 'bg-white/60'
                      }`}
                      style={{ left: `${pct(cut.actionPeakSec)}%` }}
                    />
                  ) : null
                )}
            </div>

            {/* Row 2: Beat Grid (with measured waveform underlay + bold bar starts) */}
            <div className="relative h-16 border-b border-white/[0.06] bg-[#0B0E14] overflow-hidden">
              {waveformPeaks.length > 0 && (
                <svg
                  className="absolute inset-0 w-full h-full pointer-events-none"
                  viewBox={`0 0 ${waveformPeaks.length} 100`}
                  preserveAspectRatio="none"
                >
                  {waveformPeaks.map((p, i) => {
                    const h = Math.max(2, p * 76);
                    return (
                      <rect
                        key={i}
                        x={i + 0.12}
                        y={50 - h / 2}
                        width={0.76}
                        height={h}
                        fill="rgba(45, 212, 191, 0.28)"
                      />
                    );
                  })}
                </svg>
              )}

              {beatGrid.map((b) => (
                <div
                  key={b.index}
                  className="pointer-events-none absolute top-0 bottom-0"
                  style={{
                    left: `${pct(b.timeSec)}%`,
                    width: b.isBarStart ? '2px' : '1px',
                    backgroundColor: b.isBarStart
                      ? 'rgba(248, 250, 252, 0.85)'
                      : 'rgba(45, 212, 191, 0.48)',
                  }}
                >
                  {b.isBarStart && (
                    <span className="absolute top-1 left-1 text-[9px] font-mono tabular-nums font-semibold text-white whitespace-nowrap">
                      B{b.bar}
                    </span>
                  )}
                </div>
              ))}
              {!beatGrid.length && (
                <div className="h-full flex items-center justify-center text-[11px] text-[#64748B]">
                  Upload a local file with audio to measure the exact beat grid &amp; bar starts
                </div>
              )}
            </div>

            {/* Row 3: Lyric Phrases */}
            <div className="relative h-12 border-b border-white/[0.06] bg-[#0E1117]">
              {lyricPhrases.map((lp, i) => {
                const left = pct(lp.startSec);
                const width = Math.max(0.8, pct(lp.endSec) - left);
                return (
                  <button
                    key={`ly-${i}`}
                    type="button"
                    data-item="true"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSeek(lp.startSec, true);
                    }}
                    onMouseEnter={() =>
                      setHoverNote(
                        `Lyric ${formatTimecode(lp.startSec)}–${formatTimecode(lp.endSec)} · "${lp.text}"`
                      )
                    }
                    onMouseLeave={() => setHoverNote(null)}
                    className="absolute top-2 bottom-2 rounded-[3px] bg-sky-500/20 border-t-2 border-sky-400 px-1.5 text-left overflow-hidden hover:bg-sky-500/30 transition-colors cursor-pointer z-20"
                    style={{ left: `${left}%`, width: `${width}%` }}
                  >
                    <span className="text-[10px] text-sky-200 truncate block leading-tight mt-0.5">
                      {lp.text}
                    </span>
                  </button>
                );
              })}
              {!lyricPhrases.length && (
                <div className="h-full flex items-center px-3 text-[10px] text-[#475569]">
                  {record.ai ? 'No lyric / vocal phrases detected' : 'Waiting for AI annotation...'}
                </div>
              )}
            </div>

            {/* Row 4: Non-Music Sounds */}
            <div className="relative h-12 border-b border-white/[0.06] bg-[#0C0F15]">
              {nonMusicSounds.map((s, i) => (
                <button
                  key={`sfx-${i}`}
                  type="button"
                  data-item="true"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSeek(s.timestampSec, true);
                  }}
                  onMouseEnter={() =>
                    setHoverNote(
                      `SFX ${formatTimecode(s.timestampSec)} · ${s.soundType} (${s.levelVsMusic || 'level'}): ${s.description}`
                    )
                  }
                  onMouseLeave={() => setHoverNote(null)}
                  className="absolute top-1.5 bottom-1.5 -ml-1.5 px-1.5 flex items-center gap-1 rounded bg-red-500/18 hover:bg-red-500/30 border border-red-400/35 cursor-pointer z-20 max-w-[140px] overflow-hidden"
                  style={{ left: `${pct(s.timestampSec)}%` }}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-red-400 shrink-0" />
                  <span className="text-[10px] text-red-200 truncate">{s.soundType}</span>
                </button>
              ))}
              {!nonMusicSounds.length && (
                <div className="h-full flex items-center px-3 text-[10px] text-[#475569]">
                  {record.ai ? 'No non-music SFX detected' : 'Waiting for AI annotation...'}
                </div>
              )}
            </div>

            {/* Row 5: On-Screen Actions */}
            <div className="relative h-12 border-b border-white/[0.06] bg-[#0E1117]">
              {onScreenActions.map((ac, i) => (
                <button
                  key={`act-${i}`}
                  type="button"
                  data-item="true"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSeek(ac.timestampSec, true);
                  }}
                  onMouseEnter={() =>
                    setHoverNote(
                      `Action ${formatTimecode(ac.timestampSec)} · ${ac.action}: ${ac.description}`
                    )
                  }
                  onMouseLeave={() => setHoverNote(null)}
                  className="absolute top-1.5 bottom-1.5 -ml-1.5 px-1.5 flex items-center gap-1 rounded bg-amber-500/16 hover:bg-amber-500/28 border border-amber-400/35 cursor-pointer z-20 max-w-[150px] overflow-hidden"
                  style={{ left: `${pct(ac.timestampSec)}%` }}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
                  <span className="text-[10px] text-amber-200 truncate">{ac.action}</span>
                </button>
              ))}
              {!onScreenActions.length && (
                <div className="h-full flex items-center px-3 text-[10px] text-[#475569]">
                  {record.ai ? 'No action cues detected' : 'Waiting for AI annotation...'}
                </div>
              )}
            </div>

            {/* Row 6: On-Screen Text */}
            <div className="relative h-12 border-b border-white/[0.06] bg-[#0C0F15]">
              {onScreenText.map((tx, i) => {
                const left = pct(tx.startSec);
                const width = Math.max(1.2, pct(tx.endSec) - left);
                return (
                  <button
                    key={`txt-${i}`}
                    type="button"
                    data-item="true"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSeek(tx.startSec, true);
                    }}
                    onMouseEnter={() =>
                      setHoverNote(
                        `Text ${formatTimecode(tx.startSec)}–${formatTimecode(tx.endSec)} · "${tx.exactWords}" (${tx.fontStyle}, ${tx.position}, ${tx.animation})`
                      )
                    }
                    onMouseLeave={() => setHoverNote(null)}
                    className="absolute top-2 bottom-2 rounded-[3px] bg-violet-500/22 border-t-2 border-violet-400 px-1.5 text-left overflow-hidden hover:bg-violet-500/35 transition-colors cursor-pointer z-20"
                    style={{ left: `${left}%`, width: `${width}%` }}
                  >
                    <span className="text-[10px] text-violet-200 truncate block leading-tight mt-0.5">
                      {tx.exactWords}
                    </span>
                  </button>
                );
              })}
              {!onScreenText.length && (
                <div className="h-full flex items-center px-3 text-[10px] text-[#475569]">
                  {record.ai ? 'No on-screen text detected' : 'Waiting for AI annotation...'}
                </div>
              )}
            </div>

            {/* Row 7: Emotion Curve (0–10 per second) */}
            <div className="relative h-20 bg-[#0B0E14] overflow-hidden">
              {emotionCurve.length >= 2 ? (
                <svg
                  className="absolute inset-0 w-full h-full pointer-events-none"
                  viewBox="0 0 1000 100"
                  preserveAspectRatio="none"
                >
                  <line x1="0" y1="50" x2="1000" y2="50" stroke="rgba(255,255,255,0.06)" strokeDasharray="4 4" />
                  {emotionSeries.map((ser) => {
                    const pts = emotionCurve
                      .map((pt) => {
                        const x = (Math.max(0, Math.min(duration, pt.second)) / duration) * 1000;
                        const y = 92 - (Math.max(0, Math.min(10, pt[ser.key] ?? 0)) / 10) * 82;
                        return `${x.toFixed(1)},${y.toFixed(1)}`;
                      })
                      .join(' ');
                    return (
                      <polyline
                        key={ser.key}
                        points={pts}
                        fill="none"
                        stroke={ser.color}
                        strokeWidth={2}
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                        opacity={0.9}
                      />
                    );
                  })}
                </svg>
              ) : (
                <div className="h-full flex items-center px-3 text-[10px] text-[#475569]">
                  {record.ai ? 'No emotion curve points returned' : 'Waiting for AI annotation...'}
                </div>
              )}
            </div>

            {/* Hover crosshair */}
            {hoverTime !== null && (
              <div
                className="pointer-events-none absolute top-0 bottom-0 w-px bg-white/25 z-30"
                style={{ left: `${pct(hoverTime)}%` }}
              />
            )}

            {/* Active playhead */}
            <div
              className="pointer-events-none absolute top-0 bottom-0 w-[1.5px] bg-amber-400 z-40"
              style={{ left: `${pct(currentTime)}%` }}
            >
              <div className="w-2.5 h-2.5 -ml-[4.25px] bg-amber-400 rotate-45 -mt-1" />
            </div>
          </div>
        </div>
      </div>

      {/* Footer readout */}
      <div className="px-4 py-2 border-t border-white/[0.06] bg-[#0F1218] min-h-[34px] flex flex-wrap items-center justify-between gap-3 text-xs text-[#8B95A7]">
        <span className="truncate">
          {hoverNote ||
            'Vertical lines mark events from multiple rows aligned within ≤60 ms. Click any marker or drag to scrub.'}
        </span>
        <div className="hidden lg:flex items-center gap-3 text-[10px] font-mono shrink-0">
          {emotionSeries.map((ser) => (
            <span key={ser.key} className="inline-flex items-center gap-1 text-[#94A3B8]">
              <span className="w-2 h-0.5 rounded-full" style={{ backgroundColor: ser.color }} />
              {ser.label}
            </span>
          ))}
          <span className="text-[#475569]">|</span>
          <span className="text-[#64748B]">White ticks = Bar starts</span>
        </div>
      </div>
    </section>
  );
}
