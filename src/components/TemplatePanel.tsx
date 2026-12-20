import { useState } from 'react';
import { Check, Copy, Download, Loader2, Sparkles } from 'lucide-react';
import type { DissectionRecord, TemplateBundle } from '../types/dissection';
import { exportBeatSheetCsv } from '../utils/exports';

interface TemplatePanelProps {
  record: DissectionRecord;
  isGenerating: boolean;
  onGenerateCaseStudy: () => void;
  onTemplateChange: (next: TemplateBundle) => void;
}

export function TemplatePanel({
  record,
  isGenerating,
  onGenerateCaseStudy,
  onTemplateChange,
}: TemplatePanelProps) {
  const tpl = record.template;
  const [nicheInput, setNicheInput] = useState(tpl?.adaptedForNiche || '');
  const [isAdapting, setIsAdapting] = useState(false);
  const [adaptErr, setAdaptErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  if (!tpl) {
    return (
      <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-8 text-center space-y-4">
        <Sparkles className="w-6 h-6 text-amber-400 mx-auto" />
        <div className="space-y-1.5 max-w-lg mx-auto">
          <h3 className="font-display text-lg font-semibold text-white">
            Copyable Reel Template
          </h3>
          <p className="text-sm text-[#94A3B8]">
            Generate the case study first to produce a second-by-second beat sheet and 8–12 evidence-linked rules you can adapt to your own niche.
          </p>
        </div>
        <button
          type="button"
          onClick={onGenerateCaseStudy}
          disabled={isGenerating}
          className="inline-flex items-center gap-2 h-11 px-6 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0B0D11] text-sm font-semibold disabled:opacity-40 cursor-pointer"
        >
          {isGenerating ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Building template…
            </>
          ) : (
            'Generate Case Study & Template'
          )}
        </button>
      </div>
    );
  }

  const handleAdapt = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdaptErr(null);
    const trimmed = nicheInput.trim();
    if (!trimmed) return;
    setIsAdapting(true);
    try {
      const res = await fetch('/api/template/adapt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          niche: trimmed,
          modelTier: record.modelTier,
          beatSheet: tpl.beatSheet,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not adapt template.');
      const map = new Map<number, string>();
      for (const s of data.adaptedSlots ?? []) {
        map.set(Number(s.second), String(s.adaptedContent ?? ''));
      }
      onTemplateChange({
        ...tpl,
        adaptedForNiche: trimmed,
        beatSheet: tpl.beatSheet.map((row) => ({
          ...row,
          adaptedContent: map.get(row.second) ?? row.adaptedContent ?? '',
        })),
      });
    } catch (err) {
      setAdaptErr(err instanceof Error ? err.message : 'Failed to adapt template.');
    } finally {
      setIsAdapting(false);
    }
  };

  const handleCopyMarkdown = async () => {
    const lines = [
      `# ${record.title} — Reusable Beat Sheet Template`,
      tpl.adaptedForNiche ? `Adapted for: ${tpl.adaptedForNiche}` : '',
      '',
      '## Rules',
      ...tpl.rules.map((r, i) => `${i + 1}. **${r.rule}** — ${r.evidence}`),
      '',
      '## Beat Sheet',
      '| Time | Beat/Bar | Lyric | Action | Shot | Text | Sound | Your Content |',
      '|---|---|---|---|---|---|---|---|',
      ...tpl.beatSheet.map(
        (r) =>
          `| ${r.timeLabel} | ${r.beatBar} | ${r.lyricPhrase} | ${r.actionType} | ${r.shotType} | ${r.text} | ${r.sound} | ${r.adaptedContent || ''} |`
      ),
    ];
    await navigator.clipboard.writeText(lines.join('\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const updateCell = (second: number, value: string) => {
    onTemplateChange({
      ...tpl,
      beatSheet: tpl.beatSheet.map((r) =>
        r.second === second ? { ...r, adaptedContent: value } : r
      ),
    });
  };

  return (
    <div className="space-y-6">
      {/* Header + actions */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-white/[0.07]">
        <div>
          <h2 className="font-display text-xl font-semibold text-white">
            Reusable Template &amp; Beat Sheet
          </h2>
          <p className="text-xs text-[#8B95A7] mt-0.5 font-mono">
            {tpl.beatSheet.length} {tpl.barBased ? 'measured bars' : 'slots'} · {tpl.rules.length} evidence-cited rules · source: ai
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopyMarkdown}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#161B26] hover:bg-[#1E2534] border border-white/[0.1] text-xs text-[#E2E8F0] cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-teal-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy Template'}
          </button>
          <button
            type="button"
            onClick={() => exportBeatSheetCsv(record)}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0B0D11] text-xs font-semibold cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Adapt Box */}
      <form
        onSubmit={handleAdapt}
        className="bg-[#12151C] border border-amber-500/25 rounded-xl p-5 space-y-3"
      >
        <div className="text-sm font-medium text-white">
          Adapt this template to your niche / content
        </div>
        <div className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            value={nicheInput}
            onChange={(e) => setNicheInput(e.target.value)}
            placeholder="e.g. art: pencil sketch, ink linework, watercolor reveal"
            className="flex-1 h-11 px-4 rounded-lg bg-[#0B0D11] border border-white/[0.1] text-sm text-white placeholder:text-[#64748B] focus:border-amber-500/70 focus:outline-none"
          />
          <button
            type="submit"
            disabled={isAdapting || !nicheInput.trim()}
            className="inline-flex items-center justify-center gap-2 h-11 px-5 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0B0D11] text-xs font-semibold disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            {isAdapting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Adapting…
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                Adapt Beat Sheet
              </>
            )}
          </button>
        </div>
        {adaptErr && <div className="text-xs text-red-300">{adaptErr}</div>}
      </form>

      {/* 8-12 Rules */}
      <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-3">
        <h3 className="text-sm font-medium text-white pb-2 border-b border-white/[0.06]">
          Rules Linked to Evidence ({tpl.rules.length})
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          {tpl.rules.map((r, i) => (
            <div key={i} className="p-3 rounded-lg bg-[#0B0D11] border border-white/[0.06] space-y-1">
              <div className="font-medium text-white flex gap-2">
                <span className="font-mono text-amber-400">{String(i + 1).padStart(2, '0')}</span>
                <span>{r.rule}</span>
              </div>
              <div className="text-[#8B95A7] pl-6 leading-relaxed">{r.evidence}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Fillable Beat Sheet */}
      <div className="overflow-x-auto border border-white/[0.08] rounded-xl bg-[#12151C] studio-scroll">
        <table className="w-full text-left border-collapse min-w-[980px] text-xs">
          <thead>
            <tr className="border-b border-white/[0.08] bg-[#0F1218] text-[11px] font-medium text-[#788296]">
              <th className="py-2.5 pl-4 pr-2 w-20">Time</th>
              <th className="py-2.5 px-2 w-24">Bar #</th>
              <th className="py-2.5 px-2 w-32">Lyric Phrase</th>
              <th className="py-2.5 px-2 w-36">Action Type</th>
              <th className="py-2.5 px-2 w-28">Shot Type</th>
              <th className="py-2.5 px-2 w-28">Text</th>
              <th className="py-2.5 px-2 w-28">Sound</th>
              <th className="py-2.5 pl-2 pr-4 w-72 text-amber-300">
                Your Content {tpl.adaptedForNiche ? `(${tpl.adaptedForNiche})` : ''}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {tpl.beatSheet.map((row, idx) => (
              <tr key={row.barNumber ? `bar-${row.barNumber}` : `slot-${row.second}-${idx}`} className="hover:bg-white/[0.02]">
                <td className="py-2 pl-4 pr-2 font-mono tabular-nums text-white whitespace-nowrap">
                  {row.timeLabel}
                </td>
                <td className="py-2 px-2 font-mono text-teal-300 whitespace-nowrap">
                  {row.barNumber ? `Bar ${row.barNumber}` : row.beatBar}
                </td>
                <td className="py-2 px-2 text-[#CBD5E1]">{row.lyricPhrase}</td>
                <td className="py-2 px-2 text-[#E8ECF2]">{row.actionType}</td>
                <td className="py-2 px-2 text-[#94A3B8]">{row.shotType}</td>
                <td className="py-2 px-2 text-[#CBD5E1]">{row.text}</td>
                <td className="py-2 px-2 text-[#94A3B8]">{row.sound}</td>
                <td className="py-1.5 pl-2 pr-4">
                  <input
                    type="text"
                    value={row.adaptedContent || ''}
                    onChange={(e) => updateCell(row.second, e.target.value)}
                    placeholder="Fill with your shot…"
                    className="w-full px-2.5 py-1.5 rounded bg-[#0B0D11] border border-white/[0.08] text-xs text-white placeholder:text-[#4B5563] focus:border-amber-500/60 focus:outline-none"
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
