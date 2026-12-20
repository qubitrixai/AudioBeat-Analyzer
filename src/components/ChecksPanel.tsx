import { AlertTriangle, CheckCircle2, Loader2, ShieldCheck } from 'lucide-react';
import type { DissectionRecord } from '../types/dissection';
import { formatTokensCompact, formatUsd } from '../utils/models';

interface ChecksPanelProps {
  record: DissectionRecord;
  isVerifying: boolean;
  onRunVerify: () => void;
  onSeek: (time: number, autoplay?: boolean) => void;
}

export function ChecksPanel({
  record,
  isVerifying,
  onRunVerify,
  onSeek,
}: ChecksPanelProps) {
  const v = record.verification;
  const usage = record.tokenUsage;

  return (
    <div className="space-y-5">
      {/* Model & Token Usage Summary */}
      <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.07]">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-4 h-4 text-teal-400" />
            <h3 className="text-sm font-medium text-[#E8ECF2]">
              Honesty Checks &amp; Token Usage
            </h3>
          </div>
          <button
            type="button"
            onClick={onRunVerify}
            disabled={isVerifying || !record.ai}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.1] text-xs font-medium text-white disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            {isVerifying ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Checking…
              </>
            ) : (
              'Re-run Verifier'
            )}
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
          <div>
            <div className="text-[#788296]">Model Used</div>
            <div className="mt-1 font-mono text-sm text-white truncate">
              {record.modelUsed || record.ai?.model || '—'}
            </div>
            <div className="text-[11px] text-[#64748B] capitalize">
              {record.modelTier || 'default'} tier
              {record.audioFirstCompleted ? ' · audio-first' : ''}
            </div>
          </div>
          <div>
            <div className="text-[#788296]">Input / Output Tokens</div>
            <div className="mt-1 font-mono tabular-nums text-sm text-white">
              {usage
                ? `${formatTokensCompact(usage.inputTokens)} / ${formatTokensCompact(usage.outputTokens)}`
                : '—'}
            </div>
            <div className="text-[11px] text-[#64748B] font-mono tabular-nums">
              {usage ? `${formatTokensCompact(usage.totalTokens)} total` : 'No usage recorded'}
            </div>
          </div>
          <div>
            <div className="text-[#788296]">Actual Cost (est. vs actual)</div>
            <div className="mt-1 font-mono tabular-nums text-sm text-teal-300 font-semibold">
              {usage ? formatUsd(usage.actualCostUsd) : '—'}
            </div>
            <div className="text-[11px] text-[#64748B] font-mono tabular-nums">
              {usage?.estimatedCostUsd !== undefined
                ? `Est. ${formatUsd(usage.estimatedCostUsd)}`
                : 'Token-rate estimate'}
            </div>
          </div>
          <div>
            <div className="text-[#788296]">Verifier Status</div>
            <div
              className={`mt-1 text-sm font-medium ${
                !v
                  ? 'text-[#8B95A7]'
                  : v.flaggedCount === 0
                  ? 'text-teal-300'
                  : 'text-amber-300'
              }`}
            >
              {!v
                ? 'Not checked yet'
                : v.flaggedCount === 0
                ? 'No contradictions'
                : `${v.flaggedCount} flag${v.flaggedCount > 1 ? 's' : ''} found`}
            </div>
            <div className="text-[11px] text-[#64748B]">
              {v ? `${v.passedCount} checks passed` : 'Measured values always win'}
            </div>
          </div>
        </div>

        {usage && usage.calls.length > 0 && (
          <div className="pt-3 border-t border-white/[0.06] overflow-x-auto">
            <table className="w-full text-left text-[11px] font-mono min-w-[460px]">
              <thead>
                <tr className="text-[#64748B]">
                  <th className="py-1 pr-3 font-medium">Step</th>
                  <th className="py-1 px-3 font-medium">Model</th>
                  <th className="py-1 px-3 font-medium text-right">In</th>
                  <th className="py-1 px-3 font-medium text-right">Out</th>
                  <th className="py-1 pl-3 font-medium text-right">Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04] text-[#CBD5E1]">
                {usage.calls.map((c, i) => (
                  <tr key={`${c.step}-${i}`}>
                    <td className="py-1.5 pr-3 text-white">{c.step}</td>
                    <td className="py-1.5 px-3 text-[#8B95A7]">{c.model}</td>
                    <td className="py-1.5 px-3 text-right tabular-nums">{c.inputTokens.toLocaleString()}</td>
                    <td className="py-1.5 px-3 text-right tabular-nums">{c.outputTokens.toLocaleString()}</td>
                    <td className="py-1.5 pl-3 text-right tabular-nums text-teal-300">{formatUsd(c.costUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Contradiction Flags */}
      <div className="bg-[#12151C] border border-white/[0.08] rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-white/[0.07] bg-[#0F1218] flex items-center justify-between">
          <h3 className="text-sm font-medium text-[#E8ECF2]">
            Self-Check Contradiction Flags
          </h3>
          <span className="text-[11px] font-mono text-[#788296]">
            measured data always kept as truth
          </span>
        </div>

        {isVerifying && !v ? (
          <div className="p-8 flex items-center justify-center gap-3 text-xs text-[#94A3B8]">
            <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
            Comparing AI claims against measured DSP data…
          </div>
        ) : !v ? (
          <div className="p-8 text-center text-xs text-[#788296] space-y-3">
            <p>
              Run the verifier to check for BPM mismatches, instrumental/lyric contradictions, or cuts claimed on-beat when measured offset exceeds 60 ms.
            </p>
          </div>
        ) : v.flags.length === 0 ? (
          <div className="p-6 flex items-start gap-3 text-xs text-teal-200 bg-teal-500/[0.04]">
            <CheckCircle2 className="w-4 h-4 text-teal-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-medium text-teal-300">All checks passed</div>
              <p className="text-[#94A3B8] leading-relaxed">{v.summary}</p>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            <div className="px-5 py-3 text-xs text-[#94A3B8] bg-amber-500/[0.04]">
              {v.summary}
            </div>
            {v.flags.map((flag) => {
              const sevColor =
                flag.severity === 'high'
                  ? 'text-red-300 border-red-500/30 bg-red-500/10'
                  : flag.severity === 'med'
                  ? 'text-amber-300 border-amber-500/30 bg-amber-500/10'
                  : 'text-[#CBD5E1] border-white/[0.12] bg-white/[0.05]';
              return (
                <div key={flag.id} className="p-5 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <AlertTriangle
                        className={`w-3.5 h-3.5 shrink-0 ${
                          flag.severity === 'high'
                            ? 'text-red-400'
                            : flag.severity === 'med'
                            ? 'text-amber-400'
                            : 'text-[#94A3B8]'
                        }`}
                      />
                      <span className="font-medium text-white text-sm">{flag.title}</span>
                    </div>
                    <div className="flex items-center gap-2 font-mono text-[10px]">
                      <span className={`px-2 py-0.5 rounded border uppercase ${sevColor}`}>
                        {flag.severity} · {flag.category}
                      </span>
                      {flag.timestampSec !== null && (
                        <button
                          type="button"
                          onClick={() => onSeek(flag.timestampSec!, true)}
                          className="px-2 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.12] text-amber-300 cursor-pointer"
                        >
                          @{flag.timestampSec.toFixed(2)}s
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pl-5">
                    <div className="p-2.5 rounded-lg bg-[#0B0D11] border border-white/[0.06]">
                      <div className="text-[10px] font-mono text-[#788296] mb-0.5">AI CLAIM</div>
                      <div className="text-[#CBD5E1] leading-relaxed">{flag.aiClaim}</div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-teal-500/[0.05] border border-teal-500/25">
                      <div className="text-[10px] font-mono text-teal-400 mb-0.5">
                        MEASURED TRUTH ({flag.source})
                      </div>
                      <div className="text-white leading-relaxed">{flag.measuredTruth}</div>
                    </div>
                  </div>
                  <div className="pl-5 text-[11px] text-[#8B95A7]">
                    <span className="text-[#64748B]">Resolution: </span>
                    {flag.resolution}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
