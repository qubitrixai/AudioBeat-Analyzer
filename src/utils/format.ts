import type {
  DissectionRecord,
  RecordSourceLabel,
  TimelineAlignmentLine,
} from '../types/dissection';

export function getRecordSourceLabel(record: DissectionRecord): RecordSourceLabel {
  if (record.sourceLabel) return record.sourceLabel;
  if (record.origin === 'local_download') return 'measured (local download)';
  if (record.origin === 'tab_capture') return 'measured (tab capture)';
  if (record.origin === 'upload') return 'measured (upload)';
  if (record.measured) return 'measured (upload)';
  return 'AI only (link)';
}

export function formatTimecode(seconds: number, showDecimals = true): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const cs = Math.floor((safe - Math.floor(safe)) * 100);
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (!showDecimals) return `${mm}:${ss}`;
  return `${mm}:${ss}.${String(cs).padStart(2, '0')}`;
}

export function formatDurationCompact(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  if (safe < 60) return `${safe.toFixed(2)}s`;
  const m = Math.floor(safe / 60);
  const s = Math.round(safe % 60);
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

export function formatOffsetMs(offsetMs: number | null): string {
  if (offsetMs === null || !Number.isFinite(offsetMs)) return '—';
  const sign = offsetMs > 0 ? '+' : '';
  return `${sign}${offsetMs} ms`;
}

export function formatCompactNumber(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

export function formatTransitionLabel(transition: string): string {
  const map: Record<string, string> = {
    hard_cut: 'Hard Cut',
    whip_pan: 'Whip Pan',
    match_cut: 'Match Cut',
    action_match: 'Action Match',
    flash: 'Flash',
    dissolve: 'Dissolve',
    speed_ramp: 'Speed Ramp',
    zoom_cut: 'Zoom Cut',
    glitch: 'Glitch',
    j_cut: 'J-Cut',
    l_cut: 'L-Cut',
    fade: 'Fade',
    other: 'Cut',
  };
  return map[transition] ?? transition.replace(/_/g, ' ');
}

export interface CleanedReelUrl {
  url: string | null;
  platform: 'youtube_shorts' | 'youtube' | 'instagram_reel' | 'tiktok' | 'other' | null;
  label: string;
  isSupported: boolean;
  wasCleaned: boolean;
}

/**
 * Trims and cleans a pasted URL string:
 * - Strips extra surrounding text, quotes, angle brackets, and whitespace.
 * - If the same URL (or multiple URLs) are pasted twice — even glued with no space —
 *   extracts the first valid URL.
 * - Detects youtube.com/shorts, youtu.be, youtube.com, instagram.com/reel, and tiktok.com.
 */
export function cleanAndExtractFirstUrl(raw: string): CleanedReelUrl {
  const original = raw;
  const trimmed = raw.trim();
  if (!trimmed) {
    return { url: null, platform: null, label: '', isSupported: false, wasCleaned: false };
  }

  // Extract first http(s) URL, stopping before another embedded "http(s)://" (handles glued duplicates)
  const httpMatch = trimmed.match(/https?:\/\/(?:(?!https?:\/\/)[^\s<>"'])+/i);
  let candidate = httpMatch ? httpMatch[0] : '';

  if (!candidate) {
    // Handle protocol-less pasted URLs inside extra text
    const bareMatch = trimmed.match(
      /(?:www\.|m\.|vm\.|vt\.|music\.|studio\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com|instagram\.com|tiktok\.com)(?:[^\s<>"']+)?/i
    );
    if (bareMatch) {
      candidate = `https://${bareMatch[0].replace(/^\/+/, '')}`;
    } else {
      // Fallback: first whitespace-separated token if it looks like a domain
      const firstToken = trimmed.split(/\s+/)[0] || '';
      if (/^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(firstToken)) {
        candidate = `https://${firstToken}`;
      }
    }
  }

  if (!candidate) {
    return { url: null, platform: null, label: '', isSupported: false, wasCleaned: false };
  }

  // Strip trailing sentence punctuation
  candidate = candidate.replace(/[.,;:!)>\]]+$/, '');

  // Double-check duplicate glued URL without scheme (rare edge case)
  const secondHttps = candidate.slice(8).search(/https?:\/\//i);
  if (secondHttps !== -1) {
    candidate = candidate.slice(0, 8 + secondHttps);
  }

  // Validate with URL constructor
  let parsed: URL;
  try {
    parsed = new URL(candidate);
    if (!/^https?:$/i.test(parsed.protocol)) {
      return { url: null, platform: null, label: '', isSupported: false, wasCleaned: false };
    }
  } catch {
    return { url: null, platform: null, label: '', isSupported: false, wasCleaned: false };
  }

  const normalizedUrl = parsed.toString();
  const host = parsed.hostname.toLowerCase().replace(/^(?:www|m|music|vm|vt)\./, '');
  const path = parsed.pathname.toLowerCase();

  let platform: CleanedReelUrl['platform'] = 'other';
  let label = 'Link';
  let isSupported = false;

  if (host === 'youtu.be') {
    platform = 'youtube';
    label = 'YouTube (youtu.be)';
    isSupported = true;
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'studio.youtube.com') {
    if (path.includes('/shorts/')) {
      platform = 'youtube_shorts';
      label = 'YouTube Shorts';
      isSupported = true;
    } else {
      platform = 'youtube';
      label = 'YouTube';
      isSupported = true;
    }
  } else if (host === 'instagram.com' || host.endsWith('.instagram.com')) {
    if (path.includes('/reel/') || path.includes('/reels/')) {
      platform = 'instagram_reel';
      label = 'Instagram Reel';
      isSupported = true;
    } else {
      platform = 'other';
      label = 'Instagram';
      isSupported = false;
    }
  } else if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
    platform = 'tiktok';
    label = 'TikTok';
    isSupported = true;
  }

  return {
    url: normalizedUrl,
    platform,
    label,
    isSupported,
    wasCleaned: normalizedUrl !== original.trim(),
  };
}

export function extractYouTubeVideoIdClient(raw: string): string | null {
  try {
    const cleaned = cleanAndExtractFirstUrl(raw);
    const target = cleaned.url ?? raw.trim().replace(/^<|>$/g, '');
    if (!target) return null;
    const withProtocol = /^https?:\/\//i.test(target) ? target : `https://${target}`;
    const parsed = new URL(withProtocol);
    const host = parsed.hostname.toLowerCase().replace(/^(?:www|m|music)\./, '');
    if (host === 'youtu.be') {
      const id = parsed.pathname.slice(1).split('/')[0];
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (!['youtube.com', 'youtube-nocookie.com', 'studio.youtube.com'].includes(host)) {
      return null;
    }
    const v = parsed.searchParams.get('v');
    if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
    const m = parsed.pathname.match(/^\/(?:shorts|embed|live|v|video)\/([A-Za-z0-9_-]{11})(?:[/?]|$)/);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

/**
 * Computes vertical alignment lines wherever events from 2+ distinct timeline rows
 * (cuts, beats, lyrics, foley/sounds, actions, on-screen text) line up within <= 60 ms.
 */
export function computeTimelineAlignments(
  record: DissectionRecord,
  toleranceSec = 0.06
): TimelineAlignmentLine[] {
  type EventPoint = {
    timeSec: number;
    row: 'cuts' | 'beats' | 'lyrics' | 'sounds' | 'actions' | 'text';
  };
  const points: EventPoint[] = [];

  if (record.measured) {
    for (const c of record.measured.cuts) {
      if (c.timestampSec > 0) points.push({ timeSec: c.timestampSec, row: 'cuts' });
    }
    for (const b of record.measured.beatGrid) {
      points.push({ timeSec: b.timeSec, row: 'beats' });
    }
  } else if (record.youtubeEstimatedCuts) {
    for (const c of record.youtubeEstimatedCuts) {
      if (c.timestampSec > 0) points.push({ timeSec: c.timestampSec, row: 'cuts' });
    }
  }

  if (record.ai) {
    for (const l of record.ai.lyricPhrases ?? []) {
      points.push({ timeSec: l.startSec, row: 'lyrics' });
    }
    for (const s of record.ai.nonMusicSounds ?? []) {
      points.push({ timeSec: s.timestampSec, row: 'sounds' });
    }
    for (const a of record.ai.onScreenActions ?? []) {
      points.push({ timeSec: a.timestampSec, row: 'actions' });
    }
    for (const t of record.ai.onScreenText ?? []) {
      points.push({ timeSec: t.startSec, row: 'text' });
    }
  }

  points.sort((a, b) => a.timeSec - b.timeSec);

  const lines: TimelineAlignmentLine[] = [];
  let i = 0;
  while (i < points.length) {
    const anchor = points[i];
    const cluster: EventPoint[] = [anchor];
    let j = i + 1;
    while (j < points.length && points[j].timeSec - anchor.timeSec <= toleranceSec) {
      cluster.push(points[j]);
      j++;
    }
    const distinctRows = Array.from(new Set(cluster.map((p) => p.row)));
    if (distinctRows.length >= 2) {
      const minT = cluster[0].timeSec;
      const maxT = cluster[cluster.length - 1].timeSec;
      const spreadMs = Math.round((maxT - minT) * 1000);
      const cutPt = cluster.find((p) => p.row === 'cuts');
      const timeSec = cutPt ? cutPt.timeSec : anchor.timeSec;
      const names: Record<string, string> = {
        cuts: 'Cut',
        beats: 'Beat',
        lyrics: 'Lyric',
        sounds: 'Foley',
        actions: 'Action',
        text: 'Text',
      };
      lines.push({
        timeSec,
        offsetMs: spreadMs,
        rows: distinctRows,
        label: `${distinctRows.map((r) => names[r]).join(' + ')} (Δ${spreadMs} ms)`,
      });
      i = j;
    } else {
      i++;
    }
  }

  return lines;
}

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function slugify(str: string): string {
  return (
    str
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'cutline-dissection'
  );
}

/**
 * Unified JSON export containing every measured field, watch+listen field,
 * case study, and reusable template — each explicitly tagged with
 * "source": "measured" | "ai" and "confidence": "high" | "med" | "low".
 */
export function buildProvenanceJsonPayload(record: DissectionRecord) {
  const m = record.measured;
  const a = record.ai;
  const sourceLabel = getRecordSourceLabel(record);
  const origin = record.origin ?? (m ? 'upload' : 'link');

  return {
    schemaVersion: '3.0',
    exportedAt: new Date().toISOString(),
    media: {
      id: record.id,
      title: record.title,
      sourceType: record.sourceType,
      origin,
      sourceLabel,
      fileName: record.fileName ?? null,
      sourceUrl: record.sourceUrl ?? null,
      audioWarning: record.audioWarning ?? null,
      durationSec: {
        value: record.durationSec,
        source: m ? 'measured' : 'ai',
        confidence: m ? 'high' : 'med',
      },
    },
    context: record.context ?? null,
    contextRatios: record.contextRatios ?? null,
    measured: m
      ? {
          source: 'measured' as const,
          confidence: m.confidence ?? 'high',
          sampleFps: { value: m.sampleFps, source: 'measured' as const, confidence: 'high' as const },
          cutSensitivity: { value: m.cutSensitivity, source: 'measured' as const, confidence: 'high' as const },
          cuts: m.cuts.map((c) => ({ ...c, source: 'measured' as const })),
          cutsPerSecondCurve: { value: m.cutsPerSecondCurve ?? [], source: 'measured' as const, confidence: 'high' as const },
          motionEnergyCurve: { value: m.motionEnergyCurve ?? [], source: 'measured' as const, confidence: 'high' as const },
          speedRamps: m.speedRamps ?? [],
          flashes: m.flashes ?? [],
          zooms: m.zooms ?? [],
          beats: {
            source: 'measured' as const,
            confidence: m.bpm > 0 ? 'high' : 'low',
            bpm: { value: m.bpm, source: 'measured' as const, confidence: m.bpm > 0 ? 'high' : 'low' },
            beatPhaseSec: { value: m.beatPhaseSec, source: 'measured' as const, confidence: 'med' as const },
            beatsPerBar: 4,
            beatGrid: m.beatGrid ?? [],
          },
          onsets: m.onsets ?? [],
          energyCurve: { value: m.energyCurve ?? [], source: 'measured' as const, confidence: 'high' as const },
          drops: m.drops ?? [],
          risers: m.risers ?? [],
          silenceGaps: m.silenceGaps ?? [],
          sync: m.sync,
          loudness: m.loudness ?? null,
          colourByShot: m.colourByShot ?? [],
          reelColour: m.reelColour ?? null,
          loopCheck: m.loopCheck
            ? {
                similarityPercent: m.loopCheck.similarityPercent,
                source: 'measured' as const,
                confidence: m.loopCheck.confidence,
              }
            : null,
        }
      : null,
    ai: a
      ? {
          ...a,
          source: 'ai' as const,
          ...(record.youtubeEstimatedCuts
            ? {
                youtubeEstimatedCuts: record.youtubeEstimatedCuts.map((c) => ({
                  ...c,
                  offsetMs: null,
                  onBeat: null,
                  source: 'ai' as const,
                  confidence: c.confidence ?? 'med',
                })),
                youtubeEstimatedBpm: {
                  value: record.youtubeEstimatedBpm ?? 0,
                  source: 'ai' as const,
                  confidence: 'low' as const,
                },
              }
            : {}),
        }
      : null,
    caseStudy: record.caseStudy ?? null,
    template: record.template ?? null,
  };
}

export function exportProvenanceJson(record: DissectionRecord) {
  const payload = buildProvenanceJsonPayload(record);
  triggerDownload(
    `${slugify(record.title)}-cutline.json`,
    JSON.stringify(payload, null, 2),
    'application/json'
  );
}

const HISTORY_KEY = 'cutline_dissection_history_v3';
const MAX_HISTORY = 20;

export function loadHistory(): DissectionRecord[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY) || localStorage.getItem('cutline_dissection_history_v2');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveToHistory(item: DissectionRecord): DissectionRecord[] {
  const sourceLabel = getRecordSourceLabel(item);
  const origin = item.origin ?? (item.measured ? 'upload' : 'link');
  const enriched: DissectionRecord = {
    ...item,
    origin,
    sourceLabel,
    measured: item.measured
      ? {
          ...item.measured,
          frameDiffs: undefined,
          // Strip large base64 data URLs from localStorage snapshot so 20 studies fit cleanly
          loopCheck: item.measured.loopCheck
            ? {
                ...item.measured.loopCheck,
                firstFrameDataUrl: undefined,
                lastFrameDataUrl: undefined,
              }
            : null,
        }
      : null,
    mergedJson: undefined,
  };
  const existing = loadHistory().filter((x) => x.id !== item.id);
  const next = [enriched, ...existing].slice(0, MAX_HISTORY);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    // Keep most recent half if browser storage is tight
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(next.slice(0, 8)));
    } catch {
      // Ignore quota errors
    }
  }
  return next;
}

export function removeFromHistory(id: string): DissectionRecord[] {
  const next = loadHistory().filter((x) => x.id !== id);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage error
  }
  return next;
}

/**
 * Returns the lyric phrase currently playing at timeSec (or null if none overlaps).
 */
export function getLyricPhraseAtTime(
  record: DissectionRecord | null | undefined,
  timeSec: number | null | undefined
): string | null {
  if (!record?.ai?.lyricPhrases?.length || timeSec === null || timeSec === undefined) return null;
  const match = record.ai.lyricPhrases.find(
    (lp) => timeSec >= lp.startSec - 0.08 && timeSec <= lp.endSec + 0.12
  );
  return match?.text?.trim() || null;
}
