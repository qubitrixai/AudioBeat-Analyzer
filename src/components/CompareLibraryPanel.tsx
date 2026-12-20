import { useMemo, useState } from 'react';
import { Check, Download, Search, Trash2 } from 'lucide-react';
import type { DissectionRecord } from '../types/dissection';
import { exportJsonFull } from '../utils/exports';
import { formatDurationCompact, getRecordSourceLabel } from '../utils/format';

interface CompareLibraryPanelProps {
  history: DissectionRecord[];
  onOpenRecord: (rec: DissectionRecord) => void;
  onDeleteRecord: (id: string) => void;
}

function MiniSparkline({ points, color = '#F59E0B' }: { points: number[]; color?: string }) {
  if (!points.length) return <span className="text-[11px] text-[#64748B]">—</span>;
  const max = Math.max(...points, 1);
  const w = 120;
  const h = 28;
  const d = points
    .map((v, i) => {
      const x = points.length > 1 ? (i / (points.length - 1)) * w : w / 2;
      const y = h - 3 - (v / max) * (h - 6);
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg width={w} height={h} className="overflow-visible">
      <path d={d} fill="none" stroke={color} strokeWidth={1.75} strokeLinejoin="round" />
    </svg>
  );
}

export function CompareLibraryPanel({
  history,
  onOpenRecord,
  onDeleteRecord,
}: CompareLibraryPanelProps) {
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [myReelId, setMyReelId] = useState<string>('');
  const [refReelId, setRefReelId] = useState<string>('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return history;
    return history.filter((item) => {
      const hay = [
        item.title,
        item.context?.niche,
        item.context?.creator,
        item.context?.platform,
        item.caseStudy?.hook?.trigger,
        item.ai?.genre,
        item.sourceUrl,
        getRecordSourceLabel(item),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [history, query]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 5) return prev;
      return [...prev, id];
    });
  };

  const compared = useMemo(
    () => selectedIds.map((id) => history.find((h) => h.id === id)).filter(Boolean) as DissectionRecord[],
    [selectedIds, history]
  );

  // Shared patterns vs differences for 2-5 selected reels
  const comparisonSummary = useMemo(() => {
    if (compared.length < 2) return null;
    const shared: string[] = [];
    const diffs: string[] = [];

    const hooks = compared.map((r) => r.caseStudy?.hook?.trigger).filter(Boolean) as string[];
    const uniqueHooks = Array.from(new Set(hooks.map((h) => h.toLowerCase())));
    if (hooks.length >= 2 && uniqueHooks.length === 1) {
      shared.push(`All ${hooks.length} use the same hook trigger: "${hooks[0]}".`);
    } else if (hooks.length >= 2) {
      diffs.push(`Hook triggers differ: ${compared.map((r) => r.caseStudy?.hook?.trigger || 'unknown').join(' vs ')}.`);
    }

    const syncRates = compared.filter((r) => r.measured).map((r) => r.measured!.sync.onBeatPercent);
    if (syncRates.length >= 2) {
      const min = Math.min(...syncRates);
      const max = Math.max(...syncRates);
      if (max - min <= 15) {
        shared.push(`Similar on-beat cut tightness (${min.toFixed(0)}%–${max.toFixed(0)}% within ±60 ms).`);
      } else {
        diffs.push(`Big gap in beat sync: ${min.toFixed(0)}% vs ${max.toFixed(0)}% on-beat.`);
      }
    }

    const roles = compared.map((r) => r.caseStudy?.soundStrategy?.musicRole).filter(Boolean) as string[];
    if (roles.length >= 2 && new Set(roles).size === 1) {
      shared.push(`Shared sound strategy: music acts as "${roles[0]}" across all ${roles.length}.`);
    }

    const durs = compared.map((r) => r.durationSec);
    if (durs.length >= 2) {
      const minD = Math.min(...durs);
      const maxD = Math.max(...durs);
      if (maxD - minD <= 8) shared.push(`Tight runtime band: ${minD.toFixed(1)}s–${maxD.toFixed(1)}s.`);
      else diffs.push(`Length spread: ${minD.toFixed(1)}s to ${maxD.toFixed(1)}s.`);
    }

    return { shared, diffs };
  }, [compared]);

  // Pattern Library aggregated across all saved studies
  const patternLibrary = useMemo(() => {
    const counts = new Map<string, { label: string; category: string; total: number; highPerf: number }>();
    const bump = (label: string | undefined, category: string, isHigh: boolean) => {
      const key = (label || '').trim();
      if (!key || key === '—' || key === 'not visible') return;
      const k = `${category}:${key.toLowerCase()}`;
      const existing = counts.get(k);
      if (existing) {
        existing.total++;
        if (isHigh) existing.highPerf++;
      } else {
        counts.set(k, { label: key, category, total: 1, highPerf: isHigh ? 1 : 0 });
      }
    };

    for (const item of history) {
      const isHigh = Boolean(
        (item.contextRatios?.viewsPerFollower ?? 0) >= 3 ||
          (item.contextRatios?.engagementRate ?? 0) >= 6 ||
          (item.measured?.sync.deltaVsRandomPercent ?? 0) >= 15
      );
      bump(item.caseStudy?.hook?.trigger, 'Hook Trigger', isHigh);
      bump(item.caseStudy?.soundStrategy?.musicRole, 'Music Role', isHigh);
      bump(item.measured?.reelColour?.lutSummary.contrastStyle, 'Contrast Style', isHigh);
      bump(item.measured?.reelColour?.lutSummary.temperature, 'Colour Temp', isHigh);
      if (item.measured && item.measured.sync.onBeatPercent >= 50) {
        bump('≥50% cuts within ±60 ms', 'Pacing', isHigh);
      }
      if ((item.measured?.loopCheck?.similarityPercent ?? 0) >= 70) {
        bump('High visual loop match (≥70%)', 'Loop', isHigh);
      }
    }

    return Array.from(counts.values()).sort((a, b) => b.highPerf - a.highPerf || b.total - a.total);
  }, [history]);

  // My Reel vs Reference diff
  const myReel = history.find((h) => h.id === myReelId);
  const refReel = history.find((h) => h.id === refReelId);
  const refDiffAdvice = useMemo(() => {
    if (!myReel || !refReel) return [];
    const advice: string[] = [];
    if (myReel.measured && refReel.measured) {
      const syncGap = refReel.measured.sync.onBeatPercent - myReel.measured.sync.onBeatPercent;
      if (syncGap > 10) {
        advice.push(`Tighten beat sync first: reference hits ${refReel.measured.sync.onBeatPercent}% on-beat vs your ${myReel.measured.sync.onBeatPercent}% (Δ -${syncGap.toFixed(1)}%).`);
      }
      const refCps = refReel.measured.cuts.length / Math.max(1, refReel.durationSec);
      const myCps = myReel.measured.cuts.length / Math.max(1, myReel.durationSec);
      if (Math.abs(refCps - myCps) > 0.25) {
        advice.push(`Adjust pacing: reference cuts at ${refCps.toFixed(2)} cuts/sec vs your ${myCps.toFixed(2)} cuts/sec.`);
      }
      if (refReel.measured.loudness && myReel.measured.loudness) {
        const lufsDiff = refReel.measured.loudness.integratedLufs - myReel.measured.loudness.integratedLufs;
        if (Math.abs(lufsDiff) > 2.5) {
          advice.push(`Match loudness target: reference is ${refReel.measured.loudness.integratedLufs} LUFS vs your ${myReel.measured.loudness.integratedLufs} LUFS.`);
        }
      }
      if (refReel.measured.reelColour && myReel.measured.reelColour) {
        const satDiff = refReel.measured.reelColour.avgSaturation - myReel.measured.reelColour.avgSaturation;
        if (Math.abs(satDiff) > 12) {
          advice.push(`Colour grade gap: reference saturation is ${refReel.measured.reelColour.avgSaturation} vs your ${myReel.measured.reelColour.avgSaturation}.`);
        }
      }
    }
    if (refReel.caseStudy?.hook?.trigger && myReel.caseStudy?.hook?.trigger !== refReel.caseStudy.hook.trigger) {
      advice.push(`Hook difference: reference opens with "${refReel.caseStudy.hook.trigger}" while yours opens with "${myReel.caseStudy?.hook?.trigger || 'unset'}".`);
    }
    if (!advice.length) {
      advice.push('Both reels are closely aligned on measured pacing, sync, and colour. Compare their shot lists side-by-side for storytelling differences.');
    }
    return advice;
  }, [myReel, refReel]);

  return (
    <div className="space-y-8">
      {/* Search + Select Library */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-semibold text-white">Case-Study Library</h2>
            <p className="text-xs text-[#8B95A7] mt-0.5">
              Select 2–5 studies to compare pacing, beat sync, colour strips, and structure side by side.
            </p>
          </div>
          <label className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-3 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search niche, creator, hook, source…"
              className="w-full h-9 pl-9 pr-3 rounded-lg bg-[#12151C] border border-white/[0.1] text-xs text-white placeholder:text-[#64748B] focus:border-amber-500/60 focus:outline-none"
            />
          </label>
        </div>

        <div className="divide-y divide-white/[0.06] border border-white/[0.08] rounded-xl bg-[#12151C] overflow-hidden">
          {filtered.map((item) => {
            const isSel = selectedIds.includes(item.id);
            return (
              <div
                key={item.id}
                className={`px-4 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.02] ${
                  isSel ? 'bg-amber-500/[0.06]' : ''
                }`}
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => toggleSelect(item.id)}
                    aria-label={`Select ${item.title} for comparison`}
                    className={`w-5 h-5 rounded border shrink-0 flex items-center justify-center cursor-pointer ${
                      isSel
                        ? 'bg-amber-500 border-amber-500 text-[#0B0D11]'
                        : 'border-white/[0.2] hover:border-white/[0.4]'
                    }`}
                  >
                    {isSel && <Check className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenRecord(item)}
                    className="min-w-0 text-left flex-1 cursor-pointer"
                  >
                    <div className="text-sm font-medium text-[#E8ECF2] truncate">{item.title}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[#788296]">
                      <span className={item.measured ? 'text-teal-300' : 'text-amber-300'}>
                        {getRecordSourceLabel(item)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{formatDurationCompact(item.durationSec)}</span>
                      {item.context?.niche && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{item.context.niche}</span>
                        </>
                      )}
                      {item.context?.creator && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{item.context.creator}</span>
                        </>
                      )}
                      {item.measured && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-teal-300">
                            {item.measured.sync.onBeatPercent}% on-beat
                          </span>
                        </>
                      )}
                    </div>
                  </button>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {item.measured?.reelColour && (
                    <div className="hidden md:flex w-20 h-4 rounded overflow-hidden border border-white/[0.08]">
                      {item.measured.reelColour.paletteStrip.slice(0, 6).map((hex, i) => (
                        <div key={i} className="flex-1" style={{ backgroundColor: hex }} />
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => exportJsonFull(item)}
                    className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#8B95A7] hover:text-amber-300 hover:bg-white/[0.06] cursor-pointer"
                    title="Export JSON"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteRecord(item.id)}
                    className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#64748B] hover:text-red-300 hover:bg-white/[0.06] cursor-pointer"
                    title="Delete"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
          {!filtered.length && (
            <div className="py-10 text-center text-xs text-[#788296]">
              No saved studies match this search.
            </div>
          )}
        </div>
      </section>

      {/* Side-by-side Compare (2-5 reels) */}
      {compared.length >= 2 && (
        <section className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-5">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-medium text-white">
              Side-by-Side Comparison ({compared.length} reels)
            </h3>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="text-xs text-[#8B95A7] hover:text-white cursor-pointer"
            >
              Clear selection
            </button>
          </div>

          <div className="overflow-x-auto studio-scroll">
            <table className="w-full text-left border-collapse min-w-[700px] text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] text-[#788296]">
                  <th className="py-2 pr-4 w-32">Metric</th>
                  {compared.map((r) => (
                    <th key={r.id} className="py-2 px-3 text-white font-medium max-w-[180px] truncate">
                      {r.title}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                <tr>
                  <td className="py-2.5 pr-4 text-[#788296]">Pacing (cuts/sec)</td>
                  {compared.map((r) => (
                    <td key={r.id} className="py-2.5 px-3">
                      <MiniSparkline points={(r.measured?.cutsPerSecondCurve ?? []).map((p) => p.value)} />
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 text-[#788296]">On-Beat (±60 ms)</td>
                  {compared.map((r) => (
                    <td key={r.id} className="py-2.5 px-3 font-mono tabular-nums text-teal-300">
                      {r.measured ? `${r.measured.sync.onBeatPercent}% (Δ${r.measured.sync.deltaVsRandomPercent > 0 ? '+' : ''}${r.measured.sync.deltaVsRandomPercent}%)` : 'not measured'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 text-[#788296]">Hook Type</td>
                  {compared.map((r) => (
                    <td key={r.id} className="py-2.5 px-3 text-[#E2E8F0]">
                      {r.caseStudy?.hook?.trigger || '—'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 text-[#788296]">Colour Strip</td>
                  {compared.map((r) => (
                    <td key={r.id} className="py-2.5 px-3">
                      {r.measured?.reelColour ? (
                        <div className="flex h-5 w-32 rounded overflow-hidden border border-white/[0.08]">
                          {r.measured.reelColour.paletteStrip.map((hex, i) => (
                            <div key={i} className="flex-1" style={{ backgroundColor: hex }} />
                          ))}
                        </div>
                      ) : (
                        <span className="text-[#64748B]">not measured</span>
                      )}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 text-[#788296]">Payoff / Reveal</td>
                  {compared.map((r) => (
                    <td key={r.id} className="py-2.5 px-3 text-[#CBD5E1]">
                      {r.caseStudy?.structure?.payoffRevealTime || '—'}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>

          {comparisonSummary && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-white/[0.07] text-xs">
              <div className="space-y-1.5">
                <div className="text-teal-300 font-medium">Shared Patterns</div>
                {comparisonSummary.shared.map((s, i) => (
                  <div key={i} className="text-[#CBD5E1]">• {s}</div>
                ))}
                {!comparisonSummary.shared.length && <div className="text-[#64748B]">No strong overlaps yet.</div>}
              </div>
              <div className="space-y-1.5">
                <div className="text-amber-300 font-medium">Differences</div>
                {comparisonSummary.diffs.map((d, i) => (
                  <div key={i} className="text-[#CBD5E1]">• {d}</div>
                ))}
                {!comparisonSummary.diffs.length && <div className="text-[#64748B]">Selected reels are closely aligned.</div>}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Pattern Library + My Reel vs Reference */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-medium text-white pb-2 border-b border-white/[0.06]">
            Pattern Library (across saved studies)
          </h3>
          {patternLibrary.length > 0 ? (
            <div className="divide-y divide-white/[0.06] text-xs">
              {patternLibrary.slice(0, 10).map((p, i) => (
                <div key={i} className="py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-[#E8ECF2]">{p.label}</span>
                    <span className="ml-2 text-[#64748B]">{p.category}</span>
                  </div>
                  <div className="font-mono tabular-nums whitespace-nowrap shrink-0 text-[11px]">
                    <span className="text-white">{p.total}×</span>
                    {p.highPerf > 0 && (
                      <span className="text-teal-300 ml-2">{p.highPerf} high-perf</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-xs text-[#64748B] py-6">
              Analyze reels to automatically collect recurring hooks, pacing, colour grades, and loop techniques.
            </div>
          )}
        </section>

        <section className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-medium text-white pb-2 border-b border-white/[0.06]">
            My Reel vs Reference — What to Fix First
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <select
              value={myReelId}
              onChange={(e) => setMyReelId(e.target.value)}
              className="h-9 px-3 rounded-lg bg-[#0B0D11] border border-white/[0.1] text-[#E2E8F0]"
            >
              <option value="">Select my reel…</option>
              {history.map((h) => (
                <option key={h.id} value={h.id}>{h.title}</option>
              ))}
            </select>
            <select
              value={refReelId}
              onChange={(e) => setRefReelId(e.target.value)}
              className="h-9 px-3 rounded-lg bg-[#0B0D11] border border-white/[0.1] text-[#E2E8F0]"
            >
              <option value="">Select reference…</option>
              {history.map((h) => (
                <option key={h.id} value={h.id}>{h.title}</option>
              ))}
            </select>
          </div>
          {myReel && refReel ? (
            <ul className="space-y-2 text-xs text-[#CBD5E1] leading-relaxed pt-2">
              {refDiffAdvice.map((tip, i) => (
                <li key={i} className="flex gap-2">
                  <span className="font-mono text-amber-400">0{i + 1}</span>
                  <span>{tip}</span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="text-xs text-[#64748B] py-4">
              Pick two saved reels above to get prioritized pacing, sync, loudness, colour, and hook fixes.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
