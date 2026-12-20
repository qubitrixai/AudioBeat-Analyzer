import { AlertTriangle, Loader2, RefreshCw, Sparkles } from 'lucide-react';
import type { DissectionRecord } from '../types/dissection';
import { formatCompactNumber, formatTimecode, getRecordSourceLabel } from '../utils/format';

interface CaseStudyPanelProps {
  record: DissectionRecord;
  isGenerating: boolean;
  onGenerate: () => void;
  onSeek: (time: number, autoplay?: boolean) => void;
}

function ConfTag({ level }: { level?: 'high' | 'med' | 'low' }) {
  if (!level) return null;
  const cls =
    level === 'high'
      ? 'text-teal-300'
      : level === 'med'
      ? 'text-amber-300'
      : 'text-[#8B95A7]';
  return <span className={`font-mono text-[10px] ${cls}`}>conf:{level}</span>;
}

export function CaseStudyPanel({
  record,
  isGenerating,
  onGenerate,
  onSeek,
}: CaseStudyPanelProps) {
  const cs = record.caseStudy;
  const m = record.measured;
  const ratios = record.contextRatios;
  const ctx = record.context;

  if (!cs) {
    return (
      <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-8 text-center space-y-4">
        <Sparkles className="w-6 h-6 text-amber-400 mx-auto" />
        <div className="space-y-1.5 max-w-lg mx-auto">
          <h3 className="font-display text-lg font-semibold text-white">
            Case Study &amp; Reusable Template
          </h3>
          <p className="text-sm text-[#94A3B8] leading-relaxed">
            Reason over the measured numbers, watch + listen observations, and performance ratios to explain <em>why</em> this reel worked — complete with a ranked evidence list, retention map, loop check, and copyable beat sheet.
          </p>
        </div>
        <button
          type="button"
          onClick={onGenerate}
          disabled={isGenerating || (!record.ai && !record.measured)}
          className="inline-flex items-center gap-2 h-11 px-6 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0B0D11] text-sm font-semibold disabled:opacity-40 cursor-pointer transition-colors"
        >
          {isGenerating ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Building case study…
            </>
          ) : (
            <>
              <Sparkles className="w-4 h-4" />
              Generate Case Study &amp; Template
            </>
          )}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-white/[0.07]">
        <div>
          <h2 className="font-display text-xl font-semibold text-white">
            Why It Worked — Case Study
          </h2>
          <p className="text-xs text-[#8B95A7] mt-0.5 font-mono">
            {getRecordSourceLabel(record)} · reasoning source: ai · <ConfTag level={cs.confidence} />
          </p>
        </div>
        <button
          type="button"
          onClick={onGenerate}
          disabled={isGenerating}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-[#E2E8F0] cursor-pointer disabled:opacity-50"
        >
          {isGenerating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          Regenerate
        </button>
      </div>

      {/* Performance Context Ratios (when entered) */}
      {ratios && (
        <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
            <h3 className="text-sm font-medium text-white">
              Performance Ratios {ctx?.platform ? `· ${ctx.platform}` : ''} {ctx?.creator ? `· ${ctx.creator}` : ''}
            </h3>
            <span className="text-xs font-mono text-teal-300">{ratios.performanceLabel}</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 text-xs">
            <div>
              <div className="text-[#788296]">Views</div>
              <div className="mt-0.5 font-mono tabular-nums text-base text-white">{formatCompactNumber(ctx?.views)}</div>
            </div>
            <div>
              <div className="text-[#788296]">Views / Follower</div>
              <div className="mt-0.5 font-mono tabular-nums text-base text-teal-300">
                {ratios.viewsPerFollower !== null ? `${ratios.viewsPerFollower}×` : '—'}
              </div>
            </div>
            <div>
              <div className="text-[#788296]">Likes / Views</div>
              <div className="mt-0.5 font-mono tabular-nums text-base text-white">
                {ratios.likesPerView !== null ? `${ratios.likesPerView}%` : '—'}
              </div>
            </div>
            <div>
              <div className="text-[#788296]">Shares / Views</div>
              <div className="mt-0.5 font-mono tabular-nums text-base text-amber-300">
                {ratios.sharesPerView !== null ? `${ratios.sharesPerView}%` : '—'}
              </div>
            </div>
            <div>
              <div className="text-[#788296]">Saves / Views</div>
              <div className="mt-0.5 font-mono tabular-nums text-base text-white">
                {ratios.savesPerView !== null ? `${ratios.savesPerView}%` : '—'}
              </div>
            </div>
            <div>
              <div className="text-[#788296]">Comments / Views</div>
              <div className="mt-0.5 font-mono tabular-nums text-base text-white">
                {ratios.commentsPerView !== null ? `${ratios.commentsPerView}%` : '—'}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Hook (0-3s) + Ranked Why It Worked */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 bg-[#12151C] border border-amber-500/25 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium text-amber-300">Hook ({cs.hook.windowLabel})</h3>
            <ConfTag level={cs.hook.confidence} />
          </div>
          <div className="text-lg font-display font-semibold text-white leading-snug">
            {cs.hook.trigger}
          </div>
          <div className="space-y-2 text-xs text-[#CBD5E1] leading-relaxed">
            <p><strong className="text-white">What grabs:</strong> {cs.hook.whatGrabs}</p>
            <p><strong className="text-white">Why stop scrolling:</strong> {cs.hook.whyStopScrolling}</p>
            <p className="pt-2 border-t border-white/[0.06] text-[#94A3B8] font-mono text-[11px]">
              Evidence: {cs.hook.evidence}
            </p>
          </div>
        </div>

        <div className="lg:col-span-7 bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-medium text-white pb-2 border-b border-white/[0.06]">
            Why It Worked (Ranked with Evidence)
          </h3>
          <ol className="space-y-3">
            {cs.whyItWorked.map((item) => (
              <li key={item.rank} className="flex gap-3 text-xs leading-relaxed">
                <button
                  type="button"
                  onClick={() => onSeek(item.timestampSec, true)}
                  className="font-mono tabular-nums text-amber-400 hover:text-amber-300 shrink-0 pt-0.5 text-left cursor-pointer w-16"
                  title="Jump to timestamp"
                >
                  #{item.rank} · {item.timestampSec.toFixed(1)}s
                </button>
                <div className="space-y-0.5 min-w-0">
                  <div className="text-[#E8ECF2] font-medium flex flex-wrap items-center gap-2">
                    <span>{item.reason}</span>
                    <ConfTag level={item.confidence} />
                  </div>
                  <div className="text-[#94A3B8]">{item.seenOrHeard}</div>
                  <div className="text-[11px] font-mono text-teal-300">
                    Measured: {item.measuredNumber}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>

      {/* Structure + Loop Check (first & last frame grabs) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between pb-2 border-b border-white/[0.06]">
            <h3 className="text-sm font-medium text-white">Structure &amp; Narrative Arc</h3>
            <ConfTag level={cs.structure.confidence} />
          </div>
          <div className="space-y-2">
            {cs.structure.sections.map((sec, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => onSeek(sec.startSec, true)}
                className="w-full text-left flex flex-wrap items-baseline justify-between gap-2 px-3 py-2 rounded-lg bg-[#0B0D11] hover:bg-white/[0.04] text-xs cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <span className="font-mono tabular-nums text-amber-400">
                    {formatTimecode(sec.startSec)}–{formatTimecode(sec.endSec)}
                  </span>
                  <span className="font-medium text-white">{sec.label}</span>
                </div>
                <span className="text-[#94A3B8]">{sec.purpose}</span>
              </button>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-white/[0.06] text-xs">
            <div>
              <div className="text-[#788296]">Midpoint Turn</div>
              <div className="text-[#E2E8F0] mt-0.5 leading-relaxed">{cs.structure.midpointTurn}</div>
            </div>
            <div>
              <div className="text-[#788296]">Payoff / Reveal</div>
              <div className="text-[#E2E8F0] mt-0.5 leading-relaxed">{cs.structure.payoffRevealTime}</div>
            </div>
            <div>
              <div className="text-[#788296]">Ending</div>
              <div className="text-[#E2E8F0] mt-0.5 leading-relaxed">{cs.structure.ending}</div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between pb-2 border-b border-white/[0.06]">
            <h3 className="text-sm font-medium text-white">Loop Check (First vs Last Frame)</h3>
            {m?.loopCheck?.similarityPercent !== null && m?.loopCheck?.similarityPercent !== undefined && (
              <span className="font-mono tabular-nums text-xs text-teal-300">
                {m.loopCheck.similarityPercent}% match (measured)
              </span>
            )}
          </div>
          {(m?.loopCheck?.firstFrameDataUrl || m?.loopCheck?.lastFrameDataUrl) ? (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                {m.loopCheck.firstFrameDataUrl && (
                  <img
                    src={m.loopCheck.firstFrameDataUrl}
                    alt="First frame"
                    className="w-full aspect-video object-cover rounded-lg border border-white/[0.08]"
                  />
                )}
                <div className="text-[11px] font-mono text-[#788296]">First frame (0.00s)</div>
              </div>
              <div className="space-y-1">
                {m.loopCheck.lastFrameDataUrl && (
                  <img
                    src={m.loopCheck.lastFrameDataUrl}
                    alt="Last frame"
                    className="w-full aspect-video object-cover rounded-lg border border-white/[0.08]"
                  />
                )}
                <div className="text-[11px] font-mono text-[#788296]">
                  Last frame ({record.durationSec.toFixed(2)}s)
                </div>
              </div>
            </div>
          ) : (
            <div className="py-6 text-center text-xs text-[#64748B] bg-[#0B0D11] rounded-lg border border-white/[0.06]">
              not measured, capture or upload to grab first &amp; last frames
            </div>
          )}
          <p className="text-xs text-[#CBD5E1] leading-relaxed">{cs.structure.loopAssessment}</p>
        </div>
      </div>

      {/* Sound Strategy + Look Strategy */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between pb-2 border-b border-white/[0.06]">
            <h3 className="text-sm font-medium text-white">Sound Strategy</h3>
            <span className="font-mono text-amber-300">role: {cs.soundStrategy.musicRole}</span>
          </div>
          <p className="text-[#CBD5E1] leading-relaxed">
            <strong className="text-white">Foley as percussion:</strong> {cs.soundStrategy.foleyAsPercussion}
          </p>
          <p className="text-[#CBD5E1] leading-relaxed">
            <strong className="text-white">Lyrics map to picture:</strong> {cs.soundStrategy.lyricsMapToPicture}
          </p>
          <p className="text-[11px] font-mono text-[#94A3B8] pt-2 border-t border-white/[0.06]">
            {cs.soundStrategy.evidence}
          </p>
        </div>

        <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between pb-2 border-b border-white/[0.06]">
            <h3 className="text-sm font-medium text-white">Look &amp; Colour Strategy</h3>
            <ConfTag level={cs.lookStrategy.confidence} />
          </div>
          {m?.reelColour && (
            <div className="space-y-2">
              <div className="flex h-7 rounded-md overflow-hidden border border-white/[0.08]">
                {m.reelColour.paletteStrip.map((hex, i) => (
                  <div key={i} className="flex-1" style={{ backgroundColor: hex }} title={hex} />
                ))}
              </div>
              <div className="flex flex-wrap gap-x-4 text-[11px] font-mono text-[#94A3B8]">
                <span>Bright {m.reelColour.avgBrightness}</span>
                <span>Contrast {m.reelColour.avgContrast}</span>
                <span>Sat {m.reelColour.avgSaturation}</span>
                <span>Warm/Cool {m.reelColour.avgWarmCool > 0 ? `+${m.reelColour.avgWarmCool}` : m.reelColour.avgWarmCool}</span>
              </div>
            </div>
          )}
          <p className="text-[#CBD5E1] leading-relaxed">
            <strong className="text-white">Saturated vs neutral:</strong> {cs.lookStrategy.saturatedVsNeutral}
          </p>
          <p className="text-[#CBD5E1] leading-relaxed">
            <strong className="text-white">Grade fit:</strong> {cs.lookStrategy.gradeFit}
          </p>
        </div>
      </div>

      {/* Retention Risk Points */}
      {cs.retention.length > 0 && (
        <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-medium text-white pb-2 border-b border-white/[0.06]">
            Retention Drop-Off Risks &amp; Save Devices
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {cs.retention.map((pt, i) => {
              const riskColor =
                pt.dropOffRisk === 'high'
                  ? 'text-red-300'
                  : pt.dropOffRisk === 'med'
                  ? 'text-amber-300'
                  : 'text-teal-300';
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => onSeek(pt.timeSec, true)}
                  className="text-left p-3 rounded-lg bg-[#0B0D11] border border-white/[0.06] hover:border-white/[0.18] space-y-1 cursor-pointer"
                >
                  <div className="flex items-center justify-between font-mono text-[11px]">
                    <span className="text-white">{pt.timeSec.toFixed(1)}s</span>
                    <span className={riskColor}>risk: {pt.dropOffRisk}</span>
                  </div>
                  <div className="text-[#E2E8F0] font-medium">{pt.deviceUsed}</div>
                  <div className="text-[#8B95A7] leading-relaxed">{pt.evidence}</div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Weaknesses & Share Triggers */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-medium text-white flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400" />
            Weaknesses &amp; What Imitators Get Wrong
          </h3>
          <ul className="space-y-2 text-xs text-[#CBD5E1] leading-relaxed">
            {cs.weaknessesAndImitatorMistakes.map((w, i) => (
              <li key={i} className="flex gap-2.5">
                <span className="text-amber-400 font-mono">0{i + 1}</span>
                <span>{w}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-medium text-white">Shareability &amp; Comment Triggers</h3>
          <ul className="space-y-2 text-xs text-[#CBD5E1] leading-relaxed">
            {cs.shareAndCommentTriggers.map((t, i) => (
              <li key={i} className="flex gap-2.5">
                <span className="text-teal-400 font-mono">0{i + 1}</span>
                <span>{t}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
