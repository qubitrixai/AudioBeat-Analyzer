import type { DissectionRecord, FrameThumbnailMap } from '../types/dissection';
import {
  buildProvenanceJsonPayload,
  formatDurationCompact,
  formatOffsetMs,
  getLyricPhraseAtTime,
  getRecordSourceLabel,
} from './format';

function slugify(str: string): string {
  return (
    str
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'cutline-case-study'
  );
}

function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

export function exportCaseStudyMarkdown(record: DissectionRecord) {
  const m = record.measured;
  const ai = record.ai;
  const cs = record.caseStudy;
  const tpl = record.template;
  const lines: string[] = [];

  lines.push(`# ${record.title} — Cutline Case Study`);
  lines.push('');
  lines.push(`- **Source**: ${getRecordSourceLabel(record)}`);
  if (record.sourceUrl) lines.push(`- **URL**: ${record.sourceUrl}`);
  if (record.context?.platform) lines.push(`- **Platform**: ${record.context.platform}`);
  if (record.context?.creator) lines.push(`- **Creator**: ${record.context.creator}`);
  if (record.context?.niche) lines.push(`- **Niche**: ${record.context.niche}`);
  lines.push(`- **Duration**: ${formatDurationCompact(record.durationSec)} (${m ? 'measured' : 'ai'})`);
  lines.push('');

  if (record.contextRatios) {
    lines.push('## Performance Ratios (measured)');
    lines.push(`- **Assessment**: ${record.contextRatios.performanceLabel}`);
    if (record.contextRatios.viewsPerFollower !== null)
      lines.push(`- **Views / Followers**: ${record.contextRatios.viewsPerFollower}×`);
    if (record.contextRatios.likesPerView !== null)
      lines.push(`- **Likes / Views**: ${record.contextRatios.likesPerView}%`);
    if (record.contextRatios.sharesPerView !== null)
      lines.push(`- **Shares / Views**: ${record.contextRatios.sharesPerView}%`);
    if (record.contextRatios.savesPerView !== null)
      lines.push(`- **Saves / Views**: ${record.contextRatios.savesPerView}%`);
    lines.push('');
  }

  lines.push('## Measured Metrics');
  if (m) {
    lines.push(`- **Cuts**: ${m.cuts.length} (source: measured, confidence: high)`);
    lines.push(`- **BPM**: ${m.bpm} (${m.beatGrid.filter((b) => b.isBarStart).length} bars, 4/4)`);
    lines.push(
      `- **Cut Sync (±60 ms)**: ${m.sync.onBeatPercent}% on-beat vs ${m.sync.randomBaselinePercent}% random baseline (Δ ${m.sync.deltaVsRandomPercent >= 0 ? '+' : ''}${m.sync.deltaVsRandomPercent}%)`
    );
    lines.push(
      `- **Action-Peak Sync (±60 ms)**: ${m.sync.actionPeakOnBeatPercent}% (${m.sync.actionPeakOnBeatCount}/${m.sync.actionPeakTotal})`
    );
    if (m.loudness) {
      lines.push(
        `- **Loudness**: ${m.loudness.integratedLufs} LUFS integrated, ${m.loudness.peakDbfs} dBFS peak, ${m.loudness.crestFactorDb} dB crest`
      );
      lines.push(`- **Voice vs Music**: ${m.loudness.voiceVsMusicLabel}`);
    }
    if (m.reelColour) {
      lines.push(`- **Colour / LUT**: ${m.reelColour.lutSummary.description}`);
      lines.push(`- **Palette**: ${m.reelColour.paletteStrip.join(', ')}`);
    }
    if (m.loopCheck && m.loopCheck.similarityPercent !== null) {
      lines.push(`- **Loop Frame Similarity**: ${m.loopCheck.similarityPercent}% (first vs last frame)`);
    }
  } else {
    lines.push('- *not measured, capture or upload to measure*');
  }
  lines.push('');

  if (ai) {
    lines.push('## Watch + Listen (source: ai)');
    lines.push(`- **Song**: ${ai.song?.title || 'unidentified'} — ${ai.song?.artist || 'unidentified'} (${ai.song?.genre || ai.genre}, ${ai.song?.mood || ai.musicMood})`);
    lines.push(`- **Key**: ${ai.musicalKey}`);
    lines.push(`- **Voice**: ${ai.voice?.hasVoice ? `${ai.voice.tone} / ${ai.voice.delivery} (${ai.voice.placement})` : 'not audible'}`);
    lines.push(`- **Summary**: ${ai.summary}`);
    lines.push('');

    if (ai.nonMusicSounds.length > 0) {
      lines.push('### Non-Music Sounds / Foley (source: ai)');
      for (const s of ai.nonMusicSounds) {
        lines.push(`- \`${s.timestampSec.toFixed(2)}s\` **${s.soundType}** (${s.levelVsMusic}): ${s.description}`);
      }
      lines.push('');
    }
  }

  if (cs) {
    lines.push('## Case Study (source: ai)');
    lines.push(`### Hook (${cs.hook.windowLabel})`);
    lines.push(`- **Trigger**: ${cs.hook.trigger}`);
    lines.push(`- **What grabs**: ${cs.hook.whatGrabs}`);
    lines.push(`- **Why stop scrolling**: ${cs.hook.whyStopScrolling}`);
    lines.push(`- **Evidence**: ${cs.hook.evidence}`);
    lines.push('');

    lines.push('### Why It Worked (Ranked)');
    for (const item of cs.whyItWorked) {
      lines.push(`${item.rank}. **${item.reason}** (\`${item.timestampSec.toFixed(2)}s\`) — ${item.seenOrHeard}. *Measured*: ${item.measuredNumber} [confidence: ${item.confidence}]`);
    }
    lines.push('');

    lines.push('### Structure & Loop');
    lines.push(`- **Midpoint turn**: ${cs.structure.midpointTurn}`);
    lines.push(`- **Payoff / reveal**: ${cs.structure.payoffRevealTime}`);
    lines.push(`- **Ending**: ${cs.structure.ending}`);
    lines.push(`- **Loop check**: ${cs.structure.loopAssessment}`);
    lines.push('');

    lines.push('### Sound Strategy');
    lines.push(`- **Music role**: ${cs.soundStrategy.musicRole}`);
    lines.push(`- **Foley as percussion**: ${cs.soundStrategy.foleyAsPercussion}`);
    lines.push(`- **Lyrics map to picture**: ${cs.soundStrategy.lyricsMapToPicture}`);
    lines.push('');

    lines.push('### Look Strategy');
    lines.push(`- **Saturated vs neutral**: ${cs.lookStrategy.saturatedVsNeutral}`);
    lines.push(`- **Grade fit**: ${cs.lookStrategy.gradeFit}`);
    lines.push('');

    if (cs.weaknessesAndImitatorMistakes.length) {
      lines.push('### Weaknesses / Imitator Mistakes');
      for (const w of cs.weaknessesAndImitatorMistakes) lines.push(`- ${w}`);
      lines.push('');
    }

    if (cs.shareAndCommentTriggers.length) {
      lines.push('### Share & Comment Triggers');
      for (const t of cs.shareAndCommentTriggers) lines.push(`- ${t}`);
      lines.push('');
    }
  }

  if (tpl) {
    lines.push('## Reusable Template');
    lines.push('### Rules');
    for (const r of tpl.rules) lines.push(`- **${r.rule}** — ${r.evidence}`);
    lines.push('');
    lines.push('### Beat Sheet');
    lines.push('| Time | Beat/Bar | Lyric | Action | Shot | Text | Sound | Adapted |');
    lines.push('|---|---|---|---|---|---|---|---|');
    for (const row of tpl.beatSheet) {
      lines.push(
        `| ${row.timeLabel} | ${row.beatBar} | ${row.lyricPhrase} | ${row.actionType} | ${row.shotType} | ${row.text} | ${row.sound} | ${row.adaptedContent || ''} |`
      );
    }
    lines.push('');
  }

  if (m) {
    lines.push('## Measured Cuts');
    lines.push('| # | Start | End | Dur | Beat Offset | Bar Offset | On Beat | Action Peak |');
    lines.push('|---|---|---|---|---|---|---|---|');
    for (const c of m.cuts) {
      lines.push(
        `| ${c.index} | ${c.timestampSec.toFixed(2)}s | ${c.endSec.toFixed(2)}s | ${c.durationSec.toFixed(2)}s | ${formatOffsetMs(c.offsetMs)} | ${formatOffsetMs(c.barOffsetMs)} | ${c.onBeat ? 'yes' : 'no'} | ${c.actionPeakSec.toFixed(2)}s (${formatOffsetMs(c.actionPeakOffsetMs)}) |`
      );
    }
  }

  downloadBlob(
    `${slugify(record.title)}-case-study.md`,
    new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' })
  );
}

export function exportBeatSheetCsv(record: DissectionRecord) {
  const esc = (v: string | number | undefined) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = ['Second', 'Time', 'Beat/Bar', 'Lyric Phrase', 'Action Type', 'Shot Type', 'Text', 'Sound', 'Adapted Content'];
  const rows: string[] = [header.join(',')];

  const sheet = record.template?.beatSheet ?? [];
  if (sheet.length > 0) {
    for (const s of sheet) {
      rows.push(
        [
          s.second,
          s.timeLabel,
          s.beatBar,
          s.lyricPhrase,
          s.actionType,
          s.shotType,
          s.text,
          s.sound,
          s.adaptedContent || '',
        ]
          .map(esc)
          .join(',')
      );
    }
  } else if (record.measured) {
    for (const c of record.measured.cuts) {
      const desc = record.ai?.cutDescriptions.find((d) => d.cutIndex === c.index);
      rows.push(
        [
          c.timestampSec,
          `${c.timestampSec.toFixed(2)}s`,
          c.nearestBarSec !== null ? `bar Δ${c.barOffsetMs}ms` : '',
          '',
          desc?.action || '',
          desc?.shotType || '',
          '',
          desc?.audioTrigger || '',
          '',
        ]
          .map(esc)
          .join(',')
      );
    }
  }

  downloadBlob(
    `${slugify(record.title)}-beat-sheet.csv`,
    new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' })
  );
}

export async function exportContactSheetPng(
  record: DissectionRecord,
  thumbnails: FrameThumbnailMap
): Promise<boolean> {
  const cuts = record.measured?.cuts ?? [];
  const entries = cuts
    .map((c) => ({ cut: c, src: thumbnails[c.index] }))
    .filter((x) => Boolean(x.src));

  if (!entries.length) return false;

  const cols = Math.min(5, Math.max(2, Math.ceil(Math.sqrt(entries.length))));
  const rows = Math.ceil(entries.length / cols);
  const cellW = 240;
  const cellH = 166;
  const pad = 16;

  const canvas = document.createElement('canvas');
  canvas.width = cols * cellW + (cols + 1) * pad;
  canvas.height = rows * cellH + (rows + 1) * pad + 56;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  ctx.fillStyle = '#0B0D11';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText(`${record.title} — Contact Sheet (${entries.length} shots)`, pad, 34);
  ctx.fillStyle = '#94A3B8';
  ctx.font = '12px monospace';
  ctx.fillText(
    `${getRecordSourceLabel(record)} · ${record.measured?.bpm ?? 0} BPM · ${record.measured?.sync.onBeatPercent ?? 0}% on-beat`,
    pad,
    52
  );

  for (let i = 0; i < entries.length; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = pad + col * (cellW + pad);
    const y = 64 + row * (cellH + pad);
    const { cut, src } = entries[i];

    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => resolve(null);
      el.src = src;
    });

    ctx.fillStyle = '#12151C';
    ctx.fillRect(x, y, cellW, cellH);

    if (img) {
      ctx.drawImage(img, x, y, cellW, 134);
    }

    ctx.fillStyle = '#E8ECF2';
    ctx.font = 'bold 11px monospace';
    ctx.fillText(`#${String(cut.index).padStart(2, '0')}  ${cut.timestampSec.toFixed(2)}s`, x + 8, y + 150);

    ctx.fillStyle = cut.onBeat ? '#2DD4BF' : '#94A3B8';
    ctx.font = '11px monospace';
    ctx.fillText(
      cut.offsetMs !== null ? `${cut.offsetMs > 0 ? '+' : ''}${cut.offsetMs}ms` : 'no audio',
      x + cellW - 72,
      y + 150
    );
  }

  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        resolve(false);
        return;
      }
      downloadBlob(`${slugify(record.title)}-contact-sheet.png`, blob);
      resolve(true);
    }, 'image/png');
  });
}

export async function exportPalettePng(record: DissectionRecord): Promise<boolean> {
  const m = record.measured;
  const colourShots = m?.colourByShot ?? [];
  const strip = m?.reelColour?.paletteStrip ?? [];
  if (!strip.length && !colourShots.length) return false;

  const w = 1200;
  const rowH = 26;
  const headerH = 140;
  const h = headerH + Math.min(40, colourShots.length) * rowH + 40;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  ctx.fillStyle = '#0B0D11';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText(`${record.title} — Colour Palette Strip`, 32, 38);

  if (m?.reelColour) {
    ctx.fillStyle = '#94A3B8';
    ctx.font = '13px sans-serif';
    ctx.fillText(m.reelColour.lutSummary.description, 32, 62);
  }

  const swW = (w - 64) / Math.max(1, strip.length);
  strip.forEach((hex, idx) => {
    ctx.fillStyle = hex;
    ctx.fillRect(32 + idx * swW, 80, swW + 1, 44);
  });

  colourShots.slice(0, 40).forEach((shot, idx) => {
    const y = headerH + idx * rowH;
    ctx.fillStyle = '#94A3B8';
    ctx.font = '11px monospace';
    ctx.fillText(`#${String(shot.cutIndex).padStart(2, '0')}`, 32, y + 17);
    const cellW = (w - 220) / 5;
    shot.palette.forEach((hex, pIdx) => {
      ctx.fillStyle = hex;
      ctx.fillRect(88 + pIdx * cellW, y + 4, cellW - 2, rowH - 8);
    });
    ctx.fillStyle = '#64748B';
    ctx.fillText(`B${shot.brightness} C${shot.contrast} S${shot.saturation}`, w - 122, y + 17);
  });

  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        resolve(false);
        return;
      }
      downloadBlob(`${slugify(record.title)}-palette.png`, blob);
      resolve(true);
    }, 'image/png');
  });
}

export function exportJsonFull(record: DissectionRecord) {
  const payload = buildProvenanceJsonPayload(record);
  downloadBlob(
    `${slugify(record.title)}-cutline.json`,
    new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  );
}

/**
 * Single AI-assistant-ready JSON ("Export for Claude") combining:
 * measured data (with source+confidence), AI data (with source+confidence),
 * action peaks × beats × lyrics summary, verifier checks/flags, case study,
 * bar-based template, and model + token usage.
 */
export function buildClaudeExportPayload(record: DissectionRecord) {
  const base = buildProvenanceJsonPayload(record);
  const m = record.measured;

  const actionPeaksWithLyrics = m
    ? m.cuts.map((c) => ({
        cutIndex: c.index,
        cutStartSec: c.timestampSec,
        cutEndSec: c.endSec,
        actionPeakSec: c.actionPeakSec,
        actionPeakMotion: c.actionPeakMotion,
        actionPeakOffsetMs: c.actionPeakOffsetMs,
        actionPeakBarOffsetMs: c.actionPeakBarOffsetMs,
        actionPeakOnBeat: c.actionPeakOnBeat,
        lyricPhraseAtPeak: getLyricPhraseAtTime(record, c.actionPeakSec),
        source: 'measured' as const,
        confidence: c.confidence,
      }))
    : [];

  return {
    schemaVersion: 'cutline-claude-v4',
    exportedAt: new Date().toISOString(),
    assistantBrief:
      'Every field is labeled "source": "measured" (computed in browser DSP code — truth) or "source": "ai" (Gemini Watch + Listen). Measured values always override conflicting AI claims; see checks.flags.',
    model: {
      tier: record.modelTier ?? null,
      modelId: record.modelUsed ?? record.ai?.model ?? null,
      audioFirstCompleted: Boolean(record.audioFirstCompleted),
      tokenUsage: record.tokenUsage ?? null,
    },
    media: base.media,
    context: base.context,
    contextRatios: base.contextRatios,
    syncComparison: m
      ? {
          toleranceMs: 60,
          actionPeaksOnBeatPercent: m.sync.actionPeakOnBeatPercent,
          cutsOnBeatPercent: m.sync.onBeatPercent,
          randomBaselinePercent: m.sync.randomBaselinePercent,
          cutsDeltaVsRandomPercent: m.sync.deltaVsRandomPercent,
          actionPeaksDeltaVsRandomPercent:
            Math.round((m.sync.actionPeakOnBeatPercent - m.sync.randomBaselinePercent) * 10) / 10,
          source: 'measured' as const,
          confidence: m.sync.confidence,
        }
      : null,
    actionPeaksWithLyrics,
    measured: base.measured,
    ai: base.ai,
    checks: record.verification ?? null,
    caseStudy: record.caseStudy ?? null,
    template: record.template ?? null,
  };
}

export function exportForClaudeJson(record: DissectionRecord) {
  const payload = buildClaudeExportPayload(record);
  downloadBlob(
    `${slugify(record.title)}-for-claude.json`,
    new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  );
}
