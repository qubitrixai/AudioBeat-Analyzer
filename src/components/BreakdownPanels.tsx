import { useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { DissectionRecord, FrameThumbnailMap } from '../types/dissection';
import type { UnifiedCutItem } from './VideoStage';
import {
  formatOffsetMs,
  formatTimecode,
  formatTransitionLabel,
} from '../utils/format';

interface ShotListPanelProps {
  record: DissectionRecord;
  cuts: UnifiedCutItem[];
  activeCut: UnifiedCutItem | null;
  thumbnails: FrameThumbnailMap;
  sensitivity: number;
  canAdjustSensitivity: boolean;
  onSensitivityChange: (val: number) => void;
  onSelectCut: (cut: UnifiedCutItem, autoplay?: boolean) => void;
}

export function ShotListPanel({
  record,
  cuts,
  activeCut,
  thumbnails,
  sensitivity,
  canAdjustSensitivity,
  onSensitivityChange,
  onSelectCut,
}: ShotListPanelProps) {
  const [query, setQuery] = useState('');
  const [syncFilter, setSyncFilter] = useState<'all' | 'on_beat' | 'off_beat'>('all');

  const isMeasured = Boolean(record.measured);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return cuts.filter((c) => {
      if (isMeasured && syncFilter === 'on_beat' && c.onBeat !== true) return false;
      if (isMeasured && syncFilter === 'off_beat' && c.onBeat !== false) return false;
      if (!q) return true;
      return (
        (c.visualDescription || '').toLowerCase().includes(q) ||
        (c.shotType || '').toLowerCase().includes(q) ||
        (c.cameraMovement || '').toLowerCase().includes(q) ||
        (c.audioTrigger || '').toLowerCase().includes(q) ||
        (c.transition || '').toLowerCase().includes(q)
      );
    });
  }, [cuts, query, syncFilter, isMeasured]);

  const hasThumbs = Object.keys(thumbnails).length > 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {isMeasured ? (
            <div className="flex items-center gap-1 p-1 bg-[#0F1218] rounded-lg border border-white/[0.07]">
              {(
                [
                  { id: 'all', label: `All (${cuts.length})` },
                  { id: 'on_beat', label: `≤60 ms (${cuts.filter((c) => c.onBeat === true).length})` },
                  { id: 'off_beat', label: `Off Beat (${cuts.filter((c) => c.onBeat === false).length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSyncFilter(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    syncFilter === tab.id
                      ? 'bg-white/[0.12] text-white'
                      : 'text-[#8B95A7] hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          ) : (
            <div className="px-3 py-1.5 rounded-lg bg-[#0F1218] border border-white/[0.07] text-xs text-[#64748B]">
              Sync &amp; offset columns: not measured, capture or upload to measure
            </div>
          )}

          {canAdjustSensitivity && (
            <label className="flex items-center gap-2.5 text-xs text-[#94A3B8] bg-[#0F1218] px-3 py-1.5 rounded-lg border border-white/[0.07]">
              <span className="whitespace-nowrap">Cut Sensitivity</span>
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.05}
                value={sensitivity}
                onChange={(e) => onSensitivityChange(Number(e.target.value))}
                className="w-24 accent-amber-500"
              />
              <span className="font-mono tabular-nums text-[#E8ECF2] w-8">
                {sensitivity.toFixed(2)}
              </span>
            </label>
          )}
        </div>

        <label className="relative flex items-center w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter shot, action, trigger..."
            className="w-full h-9 pl-9 pr-3 rounded-lg bg-[#0F1218] border border-white/[0.08] text-xs text-[#E8ECF2] placeholder:text-[#64748B] focus:border-amber-500/60 focus:outline-none"
          />
        </label>
      </div>

      <div className="overflow-x-auto border border-white/[0.08] rounded-xl bg-[#12151C] studio-scroll">
        <table className="w-full text-left border-collapse min-w-[1040px]">
          <thead>
            <tr className="border-b border-white/[0.08] bg-[#0F1218] text-[11px] font-medium text-[#788296]">
              <th className="py-2.5 pl-4 pr-2 w-10">#</th>
              <th className="py-2.5 px-3 w-24">Time (0.01s)</th>
              <th className="py-2.5 px-3 w-14 text-right">Dur</th>
              {hasThumbs && <th className="py-2.5 px-3 w-28">Frame / Colour</th>}
              <th className={`py-2.5 px-3 w-36 text-right ${!isMeasured ? 'text-[#525B6E] bg-white/[0.02]' : ''}`}>
                Beat / Bar Offset
                {!isMeasured && <div className="text-[10px] font-normal">not measured</div>}
              </th>
              <th className={`py-2.5 px-3 w-36 ${!isMeasured ? 'text-[#525B6E] bg-white/[0.02]' : ''}`}>
                Action Peak
                {!isMeasured && <div className="text-[10px] font-normal">not measured</div>}
              </th>
              <th className={`py-2.5 px-3 w-36 ${!isMeasured ? 'text-[#525B6E] bg-white/[0.02]' : ''}`}>
                Sync (≤60 ms)
                {!isMeasured && <div className="text-[10px] font-normal">not measured</div>}
              </th>
              <th className="py-2.5 px-3 w-36">Shot / Trans (AI)</th>
              <th className="py-2.5 px-3">Visual, Light &amp; Comp (AI)</th>
              <th className="py-2.5 pl-3 pr-4 w-40">Audio Trigger (AI)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06] text-xs">
            {filtered.map((cut) => {
              const isActive = activeCut?.index === cut.index;
              const dur = Math.max(0, cut.endSec - cut.timestampSec);
              return (
                <tr
                  key={cut.index}
                  onClick={() => onSelectCut(cut, true)}
                  className={`cursor-pointer transition-colors ${
                    isActive
                      ? 'bg-amber-500/[0.11] text-white'
                      : 'hover:bg-white/[0.03] text-[#CBD5E1]'
                  }`}
                >
                  <td className="py-2.5 pl-4 pr-2 font-mono tabular-nums text-[#8B95A7]">
                    {String(cut.index).padStart(2, '0')}
                  </td>
                  <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap text-[#E8ECF2]">
                    {cut.timestampSec.toFixed(2)}s
                  </td>
                  <td className="py-2.5 px-3 font-mono tabular-nums text-right text-[#94A3B8]">
                    {dur.toFixed(2)}s
                  </td>
                  {hasThumbs && (
                    <td className="py-2 px-3 space-y-1">
                      {thumbnails[cut.index] ? (
                        <img
                          src={thumbnails[cut.index]}
                          alt={`Cut ${cut.index}`}
                          className="w-20 h-11 object-cover rounded border border-white/[0.08]"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <div className="w-20 h-11 rounded bg-[#0B0D11]" />
                      )}
                      {cut.colour && cut.colour.palette.length > 0 && (
                        <div className="flex w-20 h-2 rounded-sm overflow-hidden border border-white/[0.08]">
                          {cut.colour.palette.map((hex, i) => (
                            <div key={i} className="flex-1" style={{ backgroundColor: hex }} title={hex} />
                          ))}
                        </div>
                      )}
                    </td>
                  )}
                  <td
                    className={`py-2.5 px-3 tabular-nums text-right whitespace-nowrap ${
                      !isMeasured
                        ? 'text-[#525B6E] bg-white/[0.015] text-[10px] font-sans'
                        : cut.onBeat
                        ? 'font-mono text-teal-300 font-medium'
                        : 'font-mono text-[#94A3B8]'
                    }`}
                  >
                    {!isMeasured ? (
                      'not measured'
                    ) : cut.offsetMs !== null ? (
                      <div>
                        <div>{formatOffsetMs(cut.offsetMs)}</div>
                        {cut.barOffsetMs !== null && (
                          <div className="text-[10px] text-[#64748B]">bar {formatOffsetMs(cut.barOffsetMs)}</div>
                        )}
                      </div>
                    ) : (
                      'No audio'
                    )}
                  </td>
                  <td
                    className={`py-2.5 px-3 tabular-nums whitespace-nowrap ${
                      !isMeasured ? 'text-[#525B6E] bg-white/[0.015] text-[10px] font-sans' : 'font-mono text-[#CBD5E1]'
                    }`}
                  >
                    {!isMeasured ? (
                      'not measured'
                    ) : cut.actionPeakSec !== null ? (
                      <div className="space-y-0.5">
                        <div>{cut.actionPeakSec.toFixed(2)}s</div>
                        {cut.actionPeakOffsetMs !== null && (
                          <div className={`text-[10px] ${cut.actionPeakOnBeat ? 'text-teal-300' : 'text-[#64748B]'}`}>
                            beat {formatOffsetMs(cut.actionPeakOffsetMs)}
                            {cut.actionPeakBarOffsetMs !== null
                              ? ` · bar ${formatOffsetMs(cut.actionPeakBarOffsetMs)}`
                              : ''}
                          </div>
                        )}
                        {cut.actionPeakLyric && (
                          <div
                            className="text-[10px] font-sans text-sky-300 max-w-[165px] truncate"
                            title={cut.actionPeakLyric}
                          >
                            &ldquo;{cut.actionPeakLyric}&rdquo;
                          </div>
                        )}
                      </div>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td
                    className={`py-2.5 px-3 ${
                      !isMeasured ? 'text-[#525B6E] bg-white/[0.015] text-[10px] leading-tight' : 'whitespace-nowrap'
                    }`}
                  >
                    {!isMeasured ? (
                      'not measured, capture or upload to measure'
                    ) : cut.offsetMs === null ? (
                      <span className="text-[#64748B]">No audio</span>
                    ) : (
                      <span className={cut.onBeat ? 'text-teal-300 font-medium' : 'text-[#64748B]'}>
                        {cut.onBeat ? 'On Beat' : 'Off'}
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="text-[#E8ECF2]">
                      {cut.shotType || '—'}
                      {cut.angle ? ` · ${cut.angle}` : ''}
                    </div>
                    <div className="text-[#788296]">
                      {cut.transition ? formatTransitionLabel(cut.transition) : '—'}
                    </div>
                    {cut.confidence && (
                      <div className="text-[10px] font-mono text-[#525B6E]">conf:{cut.confidence}</div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 leading-relaxed max-w-xs space-y-1">
                    <div>{cut.visualDescription || (record.ai ? '—' : 'Annotating...')}</div>
                    {(cut.lightingSetup || cut.composition || cut.transitionWhy) && (
                      <div className="text-[10px] text-[#788296] leading-snug">
                        {[cut.lightingSetup, cut.composition, cut.transitionWhy]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 pl-3 pr-4 text-teal-300/90">
                    {cut.audioTrigger || '—'}
                  </td>
                </tr>
              );
            })}
            {!filtered.length && (
              <tr>
                <td colSpan={hasThumbs ? 10 : 9} className="py-10 text-center text-[#788296]">
                  No cuts match your current filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface AudioLoudnessPanelProps {
  record: DissectionRecord;
  onBpmChange: (bpm: number) => void;
  onPhaseChange: (phase: number) => void;
  onSeek: (time: number, autoplay?: boolean) => void;
  onStartCapture?: () => void;
  onStartUpload?: () => void;
}

export function AudioLoudnessPanel({
  record,
  onBpmChange,
  onPhaseChange,
  onSeek,
  onStartCapture,
  onStartUpload,
}: AudioLoudnessPanelProps) {
  const tapsRef = useRef<number[]>([]);
  const [tapLabel, setTapLabel] = useState('Tap Tempo');
  const m = record.measured;

  const handleTapTempo = () => {
    const now = performance.now();
    const taps = tapsRef.current;
    if (taps.length && now - taps[taps.length - 1] > 2200) {
      tapsRef.current = [now];
      setTapLabel('Tap again...');
      return;
    }
    taps.push(now);
    if (taps.length > 8) taps.shift();
    if (taps.length >= 2) {
      const diffs = [];
      for (let i = 1; i < taps.length; i++) diffs.push(taps[i] - taps[i - 1]);
      const avgMs = diffs.reduce((a, b) => a + b, 0) / diffs.length;
      const computed = Math.max(60, Math.min(200, Math.round((60000 / avgMs) * 10) / 10));
      onBpmChange(computed);
      setTapLabel(`${computed} BPM`);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left: Measured Sync vs Random + Loudness */}
      <div className="lg:col-span-6 space-y-5">
        {m ? (
          <>
            <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-white/[0.07]">
                <h3 className="text-sm font-medium text-[#E8ECF2]">
                  Cut-to-Beat Sync vs Random Baseline
                </h3>
                <span className="text-[11px] font-mono text-[#788296]">measured · ±60 ms</span>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-[#E8ECF2]">Action Peaks On-Beat (impact frames)</span>
                    <span className="font-mono tabular-nums text-amber-300 font-semibold">
                      {(m.sync.actionPeakOnBeatPercent ?? 0).toFixed(1)}% ({m.sync.actionPeakOnBeatCount ?? 0}/{m.sync.actionPeakTotal ?? 0})
                    </span>
                  </div>
                  <div className="h-2.5 rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className="h-full bg-amber-400"
                      style={{ width: `${Math.min(100, m.sync.actionPeakOnBeatPercent ?? 0)}%` }}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-[#E8ECF2]">Measured Cuts On-Beat</span>
                    <span className="font-mono tabular-nums text-teal-300 font-semibold">
                      {m.sync.onBeatPercent.toFixed(1)}% ({m.sync.onBeatCount}/{m.sync.totalCuts})
                    </span>
                  </div>
                  <div className="h-2.5 rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className="h-full bg-teal-400"
                      style={{ width: `${Math.min(100, m.sync.onBeatPercent)}%` }}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-[#94A3B8]">Random Cuts Baseline (uniform chance)</span>
                    <span className="font-mono tabular-nums text-[#CBD5E1]">
                      {m.sync.randomBaselinePercent.toFixed(1)}%
                    </span>
                  </div>
                  <div className="h-2.5 rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className="h-full bg-white/30"
                      style={{ width: `${Math.min(100, m.sync.randomBaselinePercent)}%` }}
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-4 pt-3 border-t border-white/[0.07] text-xs">
                <div>
                  <div className="text-[#788296]">Delta vs Random</div>
                  <div
                    className={`mt-0.5 font-mono tabular-nums text-lg font-semibold ${
                      m.sync.deltaVsRandomPercent >= 0 ? 'text-teal-300' : 'text-amber-300'
                    }`}
                  >
                    {m.sync.deltaVsRandomPercent > 0 ? '+' : ''}
                    {m.sync.deltaVsRandomPercent.toFixed(1)}%
                  </div>
                </div>
                <div>
                  <div className="text-[#788296]">Mean |Offset|</div>
                  <div className="mt-0.5 font-mono tabular-nums text-lg font-semibold text-white">
                    {m.sync.meanAbsOffsetMs} ms
                  </div>
                </div>
                <div>
                  <div className="text-[#788296]">Action-Peak Sync</div>
                  <div className="mt-0.5 font-mono tabular-nums text-lg font-semibold text-teal-300">
                    {m.sync.actionPeakOnBeatPercent !== undefined
                      ? `${m.sync.actionPeakOnBeatPercent.toFixed(0)}%`
                      : '—'}
                  </div>
                  <div className="text-[10px] text-[#64748B]">
                    {m.sync.actionPeakOnBeatCount ?? 0}/{m.sync.actionPeakTotal ?? 0} peaks
                  </div>
                </div>
              </div>
            </div>

            {m.loudness && (
              <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-white/[0.07]">
                  <h3 className="text-sm font-medium text-[#E8ECF2]">Loudness &amp; Voice Balance</h3>
                  <span className="text-[11px] font-mono text-[#788296]">measured · approx BS.1770</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                  <div>
                    <div className="text-[#788296]">Integrated</div>
                    <div className="mt-1 font-mono tabular-nums text-lg font-semibold text-white">
                      {m.loudness.integratedLufs.toFixed(1)}
                    </div>
                    <div className="text-[#64748B]">LUFS</div>
                  </div>
                  <div>
                    <div className="text-[#788296]">Short-Term Max</div>
                    <div className="mt-1 font-mono tabular-nums text-lg font-semibold text-white">
                      {m.loudness.shortTermMaxLufs.toFixed(1)}
                    </div>
                    <div className="text-[#64748B]">LUFS</div>
                  </div>
                  <div>
                    <div className="text-[#788296]">Sample Peak</div>
                    <div className="mt-1 font-mono tabular-nums text-lg font-semibold text-white">
                      {m.loudness.peakDbfs.toFixed(1)}
                    </div>
                    <div className="text-[#64748B]">dBFS</div>
                  </div>
                  <div>
                    <div className="text-[#788296]">Crest Factor</div>
                    <div className="mt-1 font-mono tabular-nums text-lg font-semibold text-white">
                      {m.loudness.crestFactorDb.toFixed(1)}
                    </div>
                    <div className="text-[#64748B]">dB</div>
                  </div>
                </div>
                {m.loudness.voiceVsMusicLabel && (
                  <div className="pt-3 border-t border-white/[0.07] text-xs flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[#788296]">Voice vs Music (300–3400 Hz band)</span>
                    <span className="font-mono text-teal-300">
                      {m.loudness.voiceVsMusicLabel}
                      {m.loudness.voiceVsMusicRatio !== null
                        ? ` (${Math.round(m.loudness.voiceVsMusicRatio * 100)}%)`
                        : ''}
                    </span>
                  </div>
                )}
              </div>
            )}

            {(m.drops?.length > 0 || m.risers?.length > 0 || m.silenceGaps?.length > 0) && (
              <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-3 text-xs">
                <div className="flex items-center justify-between pb-2 border-b border-white/[0.07]">
                  <h3 className="text-sm font-medium text-[#E8ECF2]">Drops, Risers &amp; Silence Gaps</h3>
                  <span className="text-[11px] font-mono text-[#788296]">measured</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {(m.drops ?? []).map((d, i) => (
                    <button
                      key={`dr-${i}`}
                      type="button"
                      onClick={() => onSeek(d.timeSec, true)}
                      className="px-2.5 py-1 rounded bg-teal-500/15 border border-teal-500/30 font-mono text-[11px] text-teal-200 cursor-pointer"
                    >
                      Drop {d.timeSec.toFixed(2)}s
                    </button>
                  ))}
                  {(m.risers ?? []).map((r, i) => (
                    <button
                      key={`ri-${i}`}
                      type="button"
                      onClick={() => onSeek(r.startSec, true)}
                      className="px-2.5 py-1 rounded bg-amber-500/15 border border-amber-500/30 font-mono text-[11px] text-amber-200 cursor-pointer"
                    >
                      Riser {r.startSec.toFixed(2)}–{r.endSec.toFixed(2)}s
                    </button>
                  ))}
                  {(m.silenceGaps ?? []).map((g, i) => (
                    <button
                      key={`si-${i}`}
                      type="button"
                      onClick={() => onSeek(g.startSec, true)}
                      className="px-2.5 py-1 rounded bg-white/[0.06] border border-white/[0.12] font-mono text-[11px] text-[#CBD5E1] cursor-pointer"
                    >
                      Gap {g.startSec.toFixed(2)}–{g.endSec.toFixed(2)}s
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-medium text-[#E8ECF2]">Beat Grid Tune (recomputes sync)</h3>
                <button
                  type="button"
                  onClick={handleTapTempo}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-[#E8ECF2] transition-colors cursor-pointer whitespace-nowrap"
                >
                  {tapLabel}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-4 text-xs">
                <label className="space-y-1.5 block">
                  <span className="text-[#94A3B8] flex justify-between">
                    <span>BPM</span>
                    <span className="font-mono tabular-nums text-[#E8ECF2]">{m.bpm.toFixed(1)}</span>
                  </span>
                  <input
                    type="range"
                    min={65}
                    max={185}
                    step={0.5}
                    value={m.bpm || 120}
                    onChange={(e) => onBpmChange(Number(e.target.value))}
                    className="w-full accent-amber-500"
                  />
                </label>
                <label className="space-y-1.5 block">
                  <span className="text-[#94A3B8] flex justify-between">
                    <span>Phase (s)</span>
                    <span className="font-mono tabular-nums text-[#E8ECF2]">
                      {m.beatPhaseSec.toFixed(2)}s
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0.5, m.bpm > 0 ? 60 / m.bpm : 1)}
                    step={0.01}
                    value={m.beatPhaseSec}
                    onChange={(e) => onPhaseChange(Number(e.target.value))}
                    className="w-full accent-teal-400"
                  />
                </label>
              </div>
            </div>
          </>
        ) : (
          <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-6 space-y-4 text-sm text-[#94A3B8] leading-relaxed">
            <div className="text-white font-medium">not measured, capture or upload to measure</div>
            <p className="text-xs text-[#788296]">
              This result came from a link only (AI observations from Gemini watching and hearing the URL directly). Beat offsets, sync %, random baseline, and LUFS loudness are never guessed. Capture the reel from a browser tab with tab audio enabled or upload an `.mp4/.mov/.webm` file for real DSP measurement.
            </p>
            {(onStartCapture || onStartUpload) && (
              <div className="flex flex-wrap gap-2 pt-1">
                {onStartCapture && (
                  <button
                    type="button"
                    onClick={onStartCapture}
                    className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0B0D11] text-xs font-semibold cursor-pointer"
                  >
                    Capture from tab
                  </button>
                )}
                {onStartUpload && (
                  <button
                    type="button"
                    onClick={onStartUpload}
                    className="px-3.5 py-2 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-[#E8ECF2] text-xs font-medium cursor-pointer"
                  >
                    Upload file (.mp4/.mov/.webm)
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Right: Bar Starts & AI Audio Context */}
      <div className="lg:col-span-6 space-y-5">
        <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between pb-3 border-b border-white/[0.07]">
            <h3 className="text-sm font-medium text-[#E8ECF2]">Song &amp; Voice Identification</h3>
            <span className="text-[11px] font-mono text-[#788296]">ai</span>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <div className="text-[#788296]">Track / Artist</div>
              <div className="mt-0.5 text-sm text-white font-medium">
                {record.ai?.song?.title || 'unidentified'}
                {record.ai?.song?.artist ? ` — ${record.ai.song.artist}` : ''}
              </div>
            </div>
            <div>
              <div className="text-[#788296]">Key / Mood</div>
              <div className="mt-0.5 text-sm text-white font-medium">
                {record.ai?.musicalKey || '—'} · {record.ai?.musicMood || '—'}
              </div>
            </div>
          </div>
          {record.ai?.voice && (
            <div className="pt-2 border-t border-white/[0.06] space-y-1">
              <div className="text-[#788296]">Voice</div>
              <div className="text-[#CBD5E1]">
                {record.ai.voice.hasVoice
                  ? `${record.ai.voice.tone} · ${record.ai.voice.delivery} (${record.ai.voice.placement})`
                  : 'not audible'}
              </div>
            </div>
          )}
          {record.ai?.instruments && record.ai.instruments.length > 0 && (
            <div className="pt-2">
              <div className="text-[#788296] mb-1">Instruments</div>
              <div className="text-[#CBD5E1]">{record.ai.instruments.join(' · ')}</div>
            </div>
          )}
        </div>

        {m?.reelColour && (
          <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between pb-2 border-b border-white/[0.07]">
              <h3 className="text-sm font-medium text-[#E8ECF2]">Reel Palette &amp; LUT Summary</h3>
              <span className="text-[11px] font-mono text-[#788296]">measured</span>
            </div>
            <div className="flex h-7 rounded-md overflow-hidden border border-white/[0.08]">
              {m.reelColour.paletteStrip.map((hex, i) => (
                <div key={i} className="flex-1" style={{ backgroundColor: hex }} title={hex} />
              ))}
            </div>
            <div className="text-[#CBD5E1] leading-relaxed">{m.reelColour.lutSummary.description}</div>
            <div className="flex flex-wrap gap-x-4 text-[11px] font-mono text-[#8B95A7]">
              <span>Bright {m.reelColour.avgBrightness}</span>
              <span>Contrast {m.reelColour.avgContrast}</span>
              <span>Sat {m.reelColour.avgSaturation}</span>
              <span>
                Temp {m.reelColour.avgWarmCool > 0 ? `+${m.reelColour.avgWarmCool}` : m.reelColour.avgWarmCool}
              </span>
            </div>
          </div>
        )}

        <div className="bg-[#12151C] border border-white/[0.08] rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-white/[0.07] bg-[#0F1218] flex items-center justify-between">
            <h3 className="text-sm font-medium text-[#E8ECF2]">Bar Starts (4/4 Grid)</h3>
            <span className="font-mono tabular-nums text-xs text-[#788296]">
              {m ? m.beatGrid.filter((b) => b.isBarStart).length : 0} bars
            </span>
          </div>
          <div className="max-h-[340px] overflow-y-auto studio-scroll divide-y divide-white/[0.06]">
            {m?.beatGrid
              .filter((b) => b.isBarStart)
              .map((b) => (
                <button
                  key={b.index}
                  type="button"
                  onClick={() => onSeek(b.timeSec, true)}
                  className="w-full px-5 py-2.5 flex items-center justify-between text-xs hover:bg-white/[0.03] cursor-pointer"
                >
                  <span className="font-medium text-white">Bar {b.bar}</span>
                  <span className="font-mono tabular-nums text-teal-300">
                    {b.timeSec.toFixed(2)}s · {formatTimecode(b.timeSec)}
                  </span>
                </button>
              ))}
            {(!m || !m.beatGrid.length) && (
              <div className="py-10 text-center text-xs text-[#788296]">
                No measured beat grid available.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

interface LayersPanelProps {
  record: DissectionRecord;
  onSeek: (time: number, autoplay?: boolean) => void;
}

export function LayersPanel({ record, onSeek }: LayersPanelProps) {
  const ai = record.ai;
  const onScreenText = ai?.onScreenText ?? [];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      {/* Lyric Phrases */}
      <div className="bg-[#12151C] border border-white/[0.08] rounded-xl overflow-hidden flex flex-col">
        <div className="px-4 py-3 border-b border-white/[0.07] bg-[#0F1218] flex items-center justify-between">
          <h3 className="text-sm font-medium text-[#E8ECF2]">Lyric Phrases</h3>
          <span className="text-[11px] font-mono text-[#788296]">
            ai · {ai?.lyricPhrases.length ?? 0}
          </span>
        </div>
        <div className="divide-y divide-white/[0.06] max-h-[380px] overflow-y-auto studio-scroll">
          {ai?.lyricPhrases.map((lp, i) => (
            <button
              key={i}
              type="button"
              onClick={() => onSeek(lp.startSec, true)}
              className="w-full text-left px-4 py-3 hover:bg-white/[0.03] cursor-pointer space-y-1"
            >
              <div className="flex items-center justify-between text-[11px] text-[#788296]">
                <span className="font-mono tabular-nums text-sky-300">
                  {lp.startSec.toFixed(2)}s – {lp.endSec.toFixed(2)}s
                </span>
                <span className="flex items-center gap-2">
                  {lp.actsOutLyrics && (
                    <span className="text-teal-300 font-mono text-[10px]">acts out</span>
                  )}
                  <span>{lp.speaker}</span>
                </span>
              </div>
              <div className="text-xs text-[#E8ECF2] leading-relaxed">{lp.text}</div>
              {lp.onScreenDuring && (
                <div className="text-[11px] text-[#788296]">On screen: {lp.onScreenDuring}</div>
              )}
            </button>
          ))}
          {!ai?.lyricPhrases.length && (
            <div className="py-10 text-center text-xs text-[#788296]">
              No lyric phrases identified.
            </div>
          )}
        </div>
      </div>

      {/* Non-Music Sounds */}
      <div className="bg-[#12151C] border border-white/[0.08] rounded-xl overflow-hidden flex flex-col">
        <div className="px-4 py-3 border-b border-white/[0.07] bg-[#0F1218] flex items-center justify-between">
          <h3 className="text-sm font-medium text-[#E8ECF2]">Non-Music Sounds (Foley)</h3>
          <span className="text-[11px] font-mono text-[#788296]">
            ai · {ai?.nonMusicSounds.length ?? 0}
          </span>
        </div>
        <div className="divide-y divide-white/[0.06] max-h-[380px] overflow-y-auto studio-scroll">
          {ai?.nonMusicSounds.map((s, i) => (
            <button
              key={i}
              type="button"
              onClick={() => onSeek(s.timestampSec, true)}
              className="w-full text-left px-4 py-3 hover:bg-white/[0.03] cursor-pointer space-y-1"
            >
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-mono tabular-nums text-red-300">
                  {s.timestampSec.toFixed(2)}s
                </span>
                <span className="flex items-center gap-2">
                  <span className="text-[#94A3B8]">{s.soundType}</span>
                  {s.levelVsMusic && (
                    <span className="font-mono text-[10px] text-amber-300">
                      {s.levelVsMusic}
                    </span>
                  )}
                </span>
              </div>
              <div className="text-xs text-[#E8ECF2] leading-relaxed">{s.description}</div>
            </button>
          ))}
          {!ai?.nonMusicSounds.length && (
            <div className="py-10 text-center text-xs text-[#788296]">
              No non-music sounds identified.
            </div>
          )}
        </div>
      </div>

      {/* On-Screen Actions */}
      <div className="bg-[#12151C] border border-white/[0.08] rounded-xl overflow-hidden flex flex-col">
        <div className="px-4 py-3 border-b border-white/[0.07] bg-[#0F1218] flex items-center justify-between">
          <h3 className="text-sm font-medium text-[#E8ECF2]">On-Screen Actions</h3>
          <span className="text-[11px] font-mono text-[#788296]">
            ai · {ai?.onScreenActions.length ?? 0}
          </span>
        </div>
        <div className="divide-y divide-white/[0.06] max-h-[380px] overflow-y-auto studio-scroll">
          {ai?.onScreenActions.map((ac, i) => (
            <button
              key={i}
              type="button"
              onClick={() => onSeek(ac.timestampSec, true)}
              className="w-full text-left px-4 py-3 hover:bg-white/[0.03] cursor-pointer space-y-1"
            >
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-mono tabular-nums text-amber-300">
                  {ac.timestampSec.toFixed(2)}s
                </span>
                <span className="text-[#E8ECF2] font-medium truncate ml-2">{ac.action}</span>
              </div>
              <div className="text-xs text-[#CBD5E1] leading-relaxed">{ac.description}</div>
            </button>
          ))}
          {!ai?.onScreenActions.length && (
            <div className="py-10 text-center text-xs text-[#788296]">
              No on-screen actions identified.
            </div>
          )}
        </div>
      </div>

      {/* On-Screen Text */}
      <div className="bg-[#12151C] border border-white/[0.08] rounded-xl overflow-hidden flex flex-col">
        <div className="px-4 py-3 border-b border-white/[0.07] bg-[#0F1218] flex items-center justify-between">
          <h3 className="text-sm font-medium text-[#E8ECF2]">On-Screen Text &amp; Typography</h3>
          <span className="text-[11px] font-mono text-[#788296]">
            ai · {onScreenText.length}
          </span>
        </div>
        <div className="divide-y divide-white/[0.06] max-h-[380px] overflow-y-auto studio-scroll">
          {onScreenText.map((tx, i) => (
            <button
              key={i}
              type="button"
              onClick={() => onSeek(tx.startSec, true)}
              className="w-full text-left px-4 py-3 hover:bg-white/[0.03] cursor-pointer space-y-1"
            >
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-mono tabular-nums text-violet-300">
                  {tx.startSec.toFixed(2)}s – {tx.endSec.toFixed(2)}s
                </span>
                <span className="text-[#94A3B8]">{tx.position}</span>
              </div>
              <div className="text-xs text-white font-medium">&ldquo;{tx.exactWords}&rdquo;</div>
              <div className="text-[11px] text-[#788296]">
                {tx.fontStyle} · {tx.size} · {tx.color} · {tx.animation}
              </div>
            </button>
          ))}
          {!onScreenText.length && (
            <div className="py-10 text-center text-xs text-[#788296]">
              No on-screen text detected.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function RecipePanel({ record }: { record: DissectionRecord }) {
  const ai = record.ai;
  if (!ai) {
    return (
      <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-6 text-sm text-[#788296]">
        AI annotations are still running or unavailable for this item.
      </div>
    );
  }
  return (
    <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-6 space-y-5">
      <div className="flex items-center justify-between pb-3 border-b border-white/[0.07]">
        <div>
          <h3 className="text-base font-medium text-[#E8ECF2]">Edit Replication Recipe</h3>
          <p className="text-xs text-[#8B95A7] mt-0.5">{ai.overallStyle}</p>
        </div>
        <span className="text-[11px] font-mono text-[#788296]">
          source: ai · {ai.videoFps} fps · {ai.windowSec}s windows
        </span>
      </div>

      {ai.replicationRecipe.editingRules.length > 0 && (
        <ul className="space-y-2 text-sm text-[#CBD5E1]">
          {ai.replicationRecipe.editingRules.map((rule, i) => (
            <li key={i} className="flex gap-3 leading-relaxed">
              <span className="font-mono tabular-nums text-xs text-amber-400 pt-1 shrink-0">
                {String(i + 1).padStart(2, '0')}
              </span>
              <span>{rule}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5 pt-4 border-t border-white/[0.07] text-xs">
        <div>
          <div className="text-[#788296] mb-1">Color &amp; Look</div>
          <p className="text-[#CBD5E1] leading-relaxed">{ai.replicationRecipe.colorAndLook}</p>
        </div>
        <div>
          <div className="text-[#788296] mb-1">Audio Mix</div>
          <p className="text-[#CBD5E1] leading-relaxed">{ai.replicationRecipe.audioMixNotes}</p>
        </div>
        <div>
          <div className="text-[#788296] mb-1">Suggested Workflow</div>
          <p className="text-[#CBD5E1] leading-relaxed">
            {ai.replicationRecipe.suggestedWorkflow}
          </p>
        </div>
      </div>
    </div>
  );
}
