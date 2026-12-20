import type {
  ContextRatios,
  FrameDiffPoint,
  FrameThumbnailMap,
  MeasuredBeat,
  MeasuredCut,
  MeasuredLoudness,
  MeasuredRange,
  MeasuredSyncStats,
  MeasuredTimePoint,
  MeasurementBundle,
  ReelColourSummary,
  ReelContext,
  ShotColourStats,
} from '../types/dissection';

export const SYNC_TOLERANCE_MS = 60;
export const CUT_SAMPLE_FPS = 30;

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function computeContextRatios(ctx?: ReelContext): ContextRatios | undefined {
  if (!ctx) return undefined;
  const views = ctx.views && ctx.views > 0 ? ctx.views : null;
  const likes = ctx.likes !== null && ctx.likes !== undefined && ctx.likes >= 0 ? ctx.likes : null;
  const comments = ctx.comments !== null && ctx.comments !== undefined && ctx.comments >= 0 ? ctx.comments : null;
  const shares = ctx.shares !== null && ctx.shares !== undefined && ctx.shares >= 0 ? ctx.shares : null;
  const saves = ctx.saves !== null && ctx.saves !== undefined && ctx.saves >= 0 ? ctx.saves : null;
  const followers = ctx.followerCount && ctx.followerCount > 0 ? ctx.followerCount : null;

  if (!views && !followers) return undefined;

  const likesPerView = views && likes !== null ? round2((likes / views) * 100) : null;
  const sharesPerView = views && shares !== null ? round2((shares / views) * 100) : null;
  const savesPerView = views && saves !== null ? round2((saves / views) * 100) : null;
  const commentsPerView = views && comments !== null ? round2((comments / views) * 100) : null;
  const viewsPerFollower = views && followers ? round2(views / followers) : null;

  const totalEng = (likes ?? 0) + (comments ?? 0) + (shares ?? 0) + (saves ?? 0);
  const engagementRate = views && totalEng > 0 ? round2((totalEng / views) * 100) : null;

  let performanceLabel = 'Insufficient metrics';
  if (viewsPerFollower !== null) {
    if (viewsPerFollower >= 10) performanceLabel = 'Breakout outlier (≥10× followers)';
    else if (viewsPerFollower >= 3) performanceLabel = 'Strong over-performer (3–10×)';
    else if (viewsPerFollower >= 1) performanceLabel = 'Above baseline (1–3×)';
    else performanceLabel = 'Below follower baseline (<1×)';
  } else if (engagementRate !== null) {
    if (engagementRate >= 8) performanceLabel = 'High engagement (≥8%)';
    else if (engagementRate >= 4) performanceLabel = 'Solid engagement (4–8%)';
    else performanceLabel = 'Baseline engagement (<4%)';
  }

  return {
    likesPerView,
    sharesPerView,
    savesPerView,
    commentsPerView,
    viewsPerFollower,
    engagementRate,
    performanceLabel,
    source: 'measured',
    confidence: views ? 'high' : 'med',
  };
}

function nearestValue(sorted: number[], target: number): { value: number | null; offsetMs: number | null } {
  if (!sorted.length) return { value: null, offsetMs: null };
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  let best = sorted[lo];
  if (lo > 0 && Math.abs(sorted[lo - 1] - target) < Math.abs(best - target)) {
    best = sorted[lo - 1];
  }
  return {
    value: round2(best),
    offsetMs: Math.round((target - best) * 1000),
  };
}

export function buildBeatGrid(
  durationSec: number,
  bpm: number,
  beatPhaseSec: number
): MeasuredBeat[] {
  if (!Number.isFinite(bpm) || bpm < 35 || bpm > 240 || durationSec <= 0) {
    return [];
  }
  const period = 60 / bpm;
  let first = beatPhaseSec % period;
  if (first < 0) first += period;

  const beats: MeasuredBeat[] = [];
  let idx = 0;
  for (let t = first; t <= durationSec + 0.005; t += period) {
    const beatInBar = ((idx % 4) + 1) as 1 | 2 | 3 | 4;
    beats.push({
      index: idx + 1,
      timeSec: round2(t),
      bar: Math.floor(idx / 4) + 1,
      beatInBar,
      isBarStart: beatInBar === 1,
      isDownbeat: beatInBar === 1,
      source: 'measured',
      confidence: 'high',
    });
    idx++;
  }
  return beats;
}

export function computeSyncMetrics(
  cuts: Array<{
    index: number;
    timestampSec: number;
    endSec: number;
    diffScore: number;
    actionPeakSec?: number;
    actionPeakMotion?: number;
  }>,
  beatGrid: MeasuredBeat[],
  bpm: number,
  motionCurve?: MeasuredTimePoint[]
): { cuts: MeasuredCut[]; sync: MeasuredSyncStats } {
  const beatTimes = beatGrid.map((b) => b.timeSec);
  const barTimes = beatGrid.filter((b) => b.isBarStart).map((b) => b.timeSec);
  const hasBeats = beatTimes.length > 0 && bpm > 0;

  let onBeatCount = 0;
  let absOffsetSum = 0;
  let measuredOffsets = 0;
  let actionPeakOnBeatCount = 0;
  let actionPeakTotal = 0;

  const measuredCuts: MeasuredCut[] = cuts.map((c) => {
    const startSec = round2(c.timestampSec);
    const endSec = round2(c.endSec);

    // Find action-peak (impact) frame inside this shot using motionEnergyCurve
    let actionPeakSec = c.actionPeakSec !== undefined ? round2(c.actionPeakSec) : startSec;
    let actionPeakMotion = c.actionPeakMotion !== undefined ? round2(c.actionPeakMotion) : 0;
    if (c.actionPeakSec === undefined && motionCurve && motionCurve.length > 0) {
      let bestVal = -1;
      let bestTime = round2(startSec + (endSec - startSec) * 0.5);
      // Skip very first 60ms of shot so cut transition doesn't masquerade as action peak
      const searchStart = Math.min(endSec, startSec + 0.06);
      const searchEnd = Math.max(searchStart, endSec - 0.03);
      for (const pt of motionCurve) {
        if (pt.timeSec >= searchStart && pt.timeSec <= searchEnd) {
          if (pt.value > bestVal) {
            bestVal = pt.value;
            bestTime = pt.timeSec;
          }
        }
      }
      if (bestVal >= 0) {
        actionPeakSec = round2(bestTime);
        actionPeakMotion = round2(bestVal);
      }
    }

    const nearestBeat = hasBeats ? nearestValue(beatTimes, startSec) : { value: null, offsetMs: null };
    const nearestBar = hasBeats ? nearestValue(barTimes, startSec) : { value: null, offsetMs: null };
    const onBeat = nearestBeat.offsetMs !== null && Math.abs(nearestBeat.offsetMs) <= SYNC_TOLERANCE_MS;
    if (hasBeats && nearestBeat.offsetMs !== null) {
      if (onBeat) onBeatCount++;
      absOffsetSum += Math.abs(nearestBeat.offsetMs);
      measuredOffsets++;
    }

    const peakBeat = hasBeats ? nearestValue(beatTimes, actionPeakSec) : { value: null, offsetMs: null };
    const peakBar = hasBeats ? nearestValue(barTimes, actionPeakSec) : { value: null, offsetMs: null };
    const actionPeakOnBeat = peakBeat.offsetMs !== null && Math.abs(peakBeat.offsetMs) <= SYNC_TOLERANCE_MS;
    if (hasBeats && peakBeat.offsetMs !== null) {
      actionPeakTotal++;
      if (actionPeakOnBeat) actionPeakOnBeatCount++;
    }

    return {
      index: c.index,
      timestampSec: startSec,
      endSec,
      durationSec: round2(Math.max(0, endSec - startSec)),
      diffScore: round2(c.diffScore),
      nearestBeatSec: nearestBeat.value,
      offsetMs: nearestBeat.offsetMs,
      nearestBarSec: nearestBar.value,
      barOffsetMs: nearestBar.offsetMs,
      onBeat,
      actionPeakSec,
      actionPeakMotion,
      actionPeakOffsetMs: peakBeat.offsetMs,
      actionPeakBarOffsetMs: peakBar.offsetMs,
      actionPeakOnBeat,
      source: 'measured',
      confidence: hasBeats ? 'high' : 'med',
    };
  });

  const totalCuts = measuredCuts.length;
  const onBeatPercent = totalCuts > 0 ? round1((onBeatCount / totalCuts) * 100) : 0;
  const beatPeriodMs = hasBeats ? 60000 / bpm : 0;
  const randomBaselinePercent =
    hasBeats && beatPeriodMs > 0
      ? round1(Math.min(100, ((2 * SYNC_TOLERANCE_MS) / beatPeriodMs) * 100))
      : 0;
  const deltaVsRandomPercent = round1(onBeatPercent - randomBaselinePercent);
  const meanAbsOffsetMs = measuredOffsets > 0 ? Math.round(absOffsetSum / measuredOffsets) : 0;
  const actionPeakOnBeatPercent =
    actionPeakTotal > 0 ? round1((actionPeakOnBeatCount / actionPeakTotal) * 100) : 0;

  return {
    cuts: measuredCuts,
    sync: {
      toleranceMs: 60,
      totalCuts,
      onBeatCount,
      onBeatPercent,
      randomBaselinePercent,
      deltaVsRandomPercent,
      meanAbsOffsetMs,
      actionPeakTotal,
      actionPeakOnBeatCount,
      actionPeakOnBeatPercent,
      source: 'measured',
      confidence: hasBeats ? 'high' : 'low',
    },
  };
}

export function buildCutsPerSecondCurve(
  cuts: Array<{ timestampSec: number }>,
  durationSec: number
): MeasuredTimePoint[] {
  const secs = Math.max(1, Math.ceil(durationSec));
  const out: MeasuredTimePoint[] = [];
  for (let s = 0; s < secs; s++) {
    const count = cuts.filter((c) => c.timestampSec >= s && c.timestampSec < s + 1).length;
    out.push({ timeSec: s, value: count });
  }
  return out;
}

export function detectCutsFromDiffs(
  frameDiffs: FrameDiffPoint[],
  durationSec: number,
  sensitivity: number,
  beatGrid: MeasuredBeat[],
  bpm: number,
  motionCurve?: MeasuredTimePoint[]
): { cuts: MeasuredCut[]; sync: MeasuredSyncStats; cutsPerSecondCurve: MeasuredTimePoint[] } {
  const safeSens = Math.max(0.1, Math.min(1, sensitivity));
  const clampedDur = round2(Math.max(0.1, durationSec));

  if (!frameDiffs.length) {
    const res = computeSyncMetrics(
      [{ index: 1, timestampSec: 0, endSec: clampedDur, diffScore: 0 }],
      beatGrid,
      bpm,
      motionCurve
    );
    return { ...res, cutsPerSecondCurve: buildCutsPerSecondCurve(res.cuts, clampedDur) };
  }

  const radius = 15;
  const diffs = frameDiffs.map((f) => f.diff);
  const absFloor = 0.08 + (1 - safeSens) * 0.24;
  const zFactor = 1.6 + (1 - safeSens) * 2.4;
  const minGapSec = 0.18;

  const cutPoints: Array<{ timeSec: number; diffScore: number }> = [];

  for (let i = 1; i < frameDiffs.length - 1; i++) {
    const val = diffs[i];
    if (val < absFloor) continue;
    if (val < diffs[i - 1] || val < diffs[i + 1]) continue;

    const start = Math.max(0, i - radius);
    const end = Math.min(diffs.length - 1, i + radius);
    let sum = 0;
    let count = 0;
    for (let j = start; j <= end; j++) {
      if (j === i) continue;
      sum += diffs[j];
      count++;
    }
    const mean = count > 0 ? sum / count : 0;
    let varSum = 0;
    for (let j = start; j <= end; j++) {
      if (j === i) continue;
      const d = diffs[j] - mean;
      varSum += d * d;
    }
    const std = Math.sqrt(count > 0 ? varSum / count : 0);
    const threshold = Math.max(absFloor, mean + zFactor * Math.max(0.015, std));

    if (val >= threshold) {
      const t = round2(frameDiffs[i].timeSec);
      const last = cutPoints[cutPoints.length - 1];
      if (!last || t - last.timeSec >= minGapSec) {
        cutPoints.push({ timeSec: t, diffScore: round2(val) });
      } else if (val > last.diffScore) {
        last.timeSec = t;
        last.diffScore = round2(val);
      }
    }
  }

  const rawCuts: Array<{ index: number; timestampSec: number; endSec: number; diffScore: number }> = [];
  if (!cutPoints.length || cutPoints[0].timeSec > 0.2) {
    rawCuts.push({
      index: 1,
      timestampSec: 0,
      endSec: cutPoints.length ? cutPoints[0].timeSec : clampedDur,
      diffScore: 0,
    });
  }

  for (let i = 0; i < cutPoints.length; i++) {
    const start = cutPoints[i].timeSec;
    const end = i + 1 < cutPoints.length ? cutPoints[i + 1].timeSec : clampedDur;
    if (end - start < 0.08) continue;
    rawCuts.push({
      index: rawCuts.length + 1,
      timestampSec: start,
      endSec: end,
      diffScore: cutPoints[i].diffScore,
    });
  }

  if (!rawCuts.length) {
    rawCuts.push({ index: 1, timestampSec: 0, endSec: clampedDur, diffScore: 0 });
  }

  const res = computeSyncMetrics(rawCuts, beatGrid, bpm, motionCurve);
  return { ...res, cutsPerSecondCurve: buildCutsPerSecondCurve(res.cuts, clampedDur) };
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return `#${[clamp(r), clamp(g), clamp(b)].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

function computeImageColourStats(
  data: Uint8ClampedArray,
  cutIndex: number
): ShotColourStats {
  const pixelCount = Math.floor(data.length / 4);
  const lumList: number[] = new Array(pixelCount);
  const hist = new Array<number>(16).fill(0);
  const buckets = new Map<number, { count: number; r: number; g: number; b: number }>();

  let lumSum = 0;
  let satSum = 0;
  let warmSum = 0;

  for (let i = 0; i < pixelCount; i++) {
    const o = i * 4;
    const r = data[o];
    const g = data[o + 1];
    const b = data[o + 2];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    lumList[i] = lum;
    lumSum += lum;
    hist[Math.min(15, Math.floor((lum / 256) * 16))]++;

    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
    satSum += sat;
    warmSum += (r - b) / 255;

    // 5-bit per channel quantization for dominant swatch extraction
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    const existing = buckets.get(key);
    if (existing) {
      existing.count++;
      existing.r += r;
      existing.g += g;
      existing.b += b;
    } else {
      buckets.set(key, { count: 1, r, g, b });
    }
  }

  const meanLum = pixelCount > 0 ? lumSum / pixelCount : 0;
  let varSum = 0;
  for (let i = 0; i < pixelCount; i++) {
    const d = lumList[i] - meanLum;
    varSum += d * d;
  }
  const stdLum = Math.sqrt(pixelCount > 0 ? varSum / pixelCount : 0);

  lumList.sort((a, b) => a - b);
  const blackLevel = Math.round(lumList[Math.floor(pixelCount * 0.02)] ?? 0);
  const whiteLevel = Math.round(lumList[Math.floor(pixelCount * 0.98)] ?? 255);

  const maxHist = Math.max(...hist, 1);
  const normHist = hist.map((v) => round2(v / maxHist));

  const sortedBuckets = Array.from(buckets.values()).sort((a, b) => b.count - a.count);
  const palette: string[] = [];
  for (const bk of sortedBuckets) {
    if (palette.length >= 5) break;
    const hex = rgbToHex(bk.r / bk.count, bk.g / bk.count, bk.b / bk.count);
    if (!palette.includes(hex)) palette.push(hex);
  }
  while (palette.length < 5) {
    palette.push(palette[palette.length - 1] ?? '#1f2430');
  }

  return {
    cutIndex,
    palette,
    brightness: round1((meanLum / 255) * 100),
    contrast: round1(Math.min(100, (stdLum / 80) * 100)),
    saturation: round1((satSum / Math.max(1, pixelCount)) * 100),
    warmCool: round1((warmSum / Math.max(1, pixelCount)) * 100),
    blackLevel,
    whiteLevel,
    histogram: normHist,
    source: 'measured',
    confidence: 'high',
  };
}

function summarizeReelColour(stats: ShotColourStats[]): ReelColourSummary | null {
  if (!stats.length) return null;
  const avgBrightness = round1(stats.reduce((a, s) => a + s.brightness, 0) / stats.length);
  const avgContrast = round1(stats.reduce((a, s) => a + s.contrast, 0) / stats.length);
  const avgSaturation = round1(stats.reduce((a, s) => a + s.saturation, 0) / stats.length);
  const avgWarmCool = round1(stats.reduce((a, s) => a + s.warmCool, 0) / stats.length);
  const avgBlack = stats.reduce((a, s) => a + s.blackLevel, 0) / stats.length;
  const avgWhite = stats.reduce((a, s) => a + s.whiteLevel, 0) / stats.length;

  const paletteStrip: string[] = [];
  for (let i = 0; i < 12; i++) {
    const src = stats[Math.min(stats.length - 1, Math.floor((i / 12) * stats.length))];
    paletteStrip.push(src.palette[0]);
  }

  const contrastStyle =
    avgContrast >= 68 ? 'High-contrast punchy' : avgContrast >= 45 ? 'Balanced cinematic' : 'Low-contrast flat/log';
  const saturationStyle =
    avgSaturation >= 48 ? 'Rich / vibrant' : avgSaturation >= 28 ? 'Natural / moderate' : 'Muted / desaturated';
  const temperature =
    avgWarmCool >= 10 ? 'Warm golden cast' : avgWarmCool <= -10 ? 'Cool cyan/blue cast' : 'Neutral white balance';
  const shadows = avgBlack >= 24 ? 'Lifted matte blacks' : 'Deep anchored blacks';
  const highlights = avgWhite <= 232 ? 'Rolled-off highlights' : 'Crisp bright highlights';

  return {
    paletteStrip,
    avgBrightness,
    avgContrast,
    avgSaturation,
    avgWarmCool,
    lutSummary: {
      shadows,
      highlights,
      contrastStyle,
      saturationStyle,
      temperature,
      description: `${contrastStyle}, ${saturationStyle}, ${temperature}. ${shadows} with ${highlights.toLowerCase()}.`,
    },
    source: 'measured',
    confidence: 'high',
  };
}

/**
 * Decodes video frames at 30 fps on a 96x54 canvas to measure:
 * frame diffs, motion energy curve, flashes, zooms, and speed ramps.
 */
export async function measureVideoVisualSignals(
  objectUrl: string,
  onProgress?: (pct: number, frameIdx: number, totalFrames: number) => void,
  fallbackDurationSec?: number
): Promise<{
  frameDiffs: FrameDiffPoint[];
  motionEnergyCurve: MeasuredTimePoint[];
  flashes: Array<{ timeSec: number; intensity: number; source: 'measured'; confidence: 'high' | 'med' }>;
  zooms: Array<{ timeSec: number; direction: 'in' | 'out'; strength: number; source: 'measured'; confidence: 'med' | 'low' }>;
  speedRamps: MeasuredRange[];
  durationSec: number;
  firstFrameDataUrl?: string;
  lastFrameDataUrl?: string;
  loopSimilarityPercent: number | null;
}> {
  const video = document.createElement('video');
  video.src = objectUrl;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Video metadata timed out.')), 10000);
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener('loadedmetadata', onMeta);
      video.removeEventListener('error', onErr);
    };
    const onMeta = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(new Error('Could not decode video stream in browser.'));
    };
    video.addEventListener('loadedmetadata', onMeta);
    video.addEventListener('error', onErr);
  });

  let durationSec = video.duration;
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    if (fallbackDurationSec && Number.isFinite(fallbackDurationSec) && fallbackDurationSec > 0.2) {
      durationSec = fallbackDurationSec;
    } else {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 2500);
        const onUpdate = () => {
          if (Number.isFinite(video.duration) && video.duration > 0) {
            clearTimeout(timer);
            video.removeEventListener('timeupdate', onUpdate);
            video.removeEventListener('durationchange', onUpdate);
            resolve();
          }
        };
        video.addEventListener('timeupdate', onUpdate);
        video.addEventListener('durationchange', onUpdate);
        video.currentTime = 1e6;
      });
      durationSec = video.duration;
      video.currentTime = 0;
    }
  }
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error('Could not determine video duration from this recording.');
  }

  const width = 96;
  const height = 54;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  // Separate crisp preview canvas for loop check first/last frame grabs
  const grabCanvas = document.createElement('canvas');
  grabCanvas.width = 240;
  grabCanvas.height = Math.max(120, Math.round((video.videoHeight / Math.max(1, video.videoWidth)) * 240));
  const grabCtx = grabCanvas.getContext('2d');

  const totalFrames = Math.max(2, Math.floor(durationSec * CUT_SAMPLE_FPS));
  const pixelCount = width * height;
  const bins = 16;

  let prevData: Uint8ClampedArray | null = null;
  let prevHist: Float32Array | null = null;
  let prevMeanLum = 0;
  let prevCenterEnergy = 0;
  let firstData: Uint8ClampedArray | null = null;
  let lastData: Uint8ClampedArray | null = null;
  let firstFrameDataUrl: string | undefined;
  let lastFrameDataUrl: string | undefined;

  const frameDiffs: FrameDiffPoint[] = [];
  const rawMotion: Array<{ timeSec: number; val: number }> = [];
  const flashes: Array<{ timeSec: number; intensity: number; source: 'measured'; confidence: 'high' | 'med' }> = [];
  const zooms: Array<{ timeSec: number; direction: 'in' | 'out'; strength: number; source: 'measured'; confidence: 'med' | 'low' }> = [];

  for (let i = 0; i < totalFrames; i++) {
    const targetTime = Math.min(Math.max(0, durationSec - 0.004), i / CUT_SAMPLE_FPS);

    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 180);
      const onSeeked = () => {
        clearTimeout(timer);
        video.removeEventListener('seeked', onSeeked);
        resolve();
      };
      video.addEventListener('seeked', onSeeked);
      video.currentTime = targetTime;
    });

    ctx.drawImage(video, 0, 0, width, height);
    const img = ctx.getImageData(0, 0, width, height);
    const data = img.data;

    if (i === 0) {
      firstData = new Uint8ClampedArray(data);
      if (grabCtx) {
        grabCtx.drawImage(video, 0, 0, grabCanvas.width, grabCanvas.height);
        firstFrameDataUrl = grabCanvas.toDataURL('image/jpeg', 0.72);
      }
    }
    if (i === totalFrames - 1) {
      lastData = new Uint8ClampedArray(data);
      if (grabCtx) {
        grabCtx.drawImage(video, 0, 0, grabCanvas.width, grabCanvas.height);
        lastFrameDataUrl = grabCanvas.toDataURL('image/jpeg', 0.72);
      }
    }

    const hist = new Float32Array(bins);
    let lumSum = 0;
    let centerDiff = 0;
    let edgeDiff = 0;
    let centerCount = 0;
    let edgeCount = 0;
    let rgbDiffSum = 0;

    for (let y = 0; y < height; y++) {
      const inCenterY = y > height * 0.28 && y < height * 0.72;
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        lumSum += lum;
        hist[Math.min(bins - 1, Math.floor((lum / 256) * bins))]++;

        if (prevData) {
          const d = (Math.abs(r - prevData[idx]) + Math.abs(g - prevData[idx + 1]) + Math.abs(b - prevData[idx + 2])) / (3 * 255);
          rgbDiffSum += d;
          const inCenter = inCenterY && x > width * 0.28 && x < width * 0.72;
          if (inCenter) {
            centerDiff += d;
            centerCount++;
          } else {
            edgeDiff += d;
            edgeCount++;
          }
        }
      }
    }

    for (let b = 0; b < bins; b++) hist[b] /= pixelCount;
    const meanLum = lumSum / pixelCount;

    if (prevData && prevHist) {
      const avgRgbDiff = rgbDiffSum / pixelCount;
      let histDiff = 0;
      for (let b = 0; b < bins; b++) histDiff += Math.abs(hist[b] - prevHist[b]);
      histDiff /= 2;
      const combined = 0.55 * avgRgbDiff + 0.45 * histDiff;
      const t = round2(i / CUT_SAMPLE_FPS);
      frameDiffs.push({ timeSec: t, diff: combined });
      rawMotion.push({ timeSec: t, val: avgRgbDiff });

      // Flash detector: sudden bright global luminance spike
      const lumJump = meanLum - prevMeanLum;
      if (lumJump > 52 && meanLum > 165) {
        const lastFlash = flashes[flashes.length - 1];
        if (!lastFlash || t - lastFlash.timeSec > 0.25) {
          flashes.push({
            timeSec: t,
            intensity: round2(Math.min(1, lumJump / 120)),
            source: 'measured',
            confidence: 'high',
          });
        }
      }

      // Zoom heuristic: strong radial divergence where outer border moves markedly faster than center
      const cMean = centerCount > 0 ? centerDiff / centerCount : 0;
      const eMean = edgeCount > 0 ? edgeDiff / edgeCount : 0;
      if (eMean > 0.08 && eMean > cMean * 1.65 && avgRgbDiff < 0.26) {
        const lastZoom = zooms[zooms.length - 1];
        if (!lastZoom || t - lastZoom.timeSec > 0.6) {
          const dir = cMean > prevCenterEnergy ? 'in' : 'out';
          zooms.push({
            timeSec: t,
            direction: dir,
            strength: round2(Math.min(1, (eMean - cMean) * 4)),
            source: 'measured',
            confidence: 'low',
          });
        }
      }
      prevCenterEnergy = cMean;
    } else {
      frameDiffs.push({ timeSec: 0, diff: 0 });
      rawMotion.push({ timeSec: 0, val: 0 });
    }

    prevData = new Uint8ClampedArray(data);
    prevHist = hist;
    prevMeanLum = meanLum;

    if (i % 8 === 0 || i === totalFrames - 1) {
      onProgress?.(Math.round(((i + 1) / totalFrames) * 100), i + 1, totalFrames);
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  video.removeAttribute('src');
  video.load();

  // Normalize motion energy curve (~5 Hz sample rate so timeline stays lightweight)
  const maxMotion = Math.max(...rawMotion.map((m) => m.val), 0.001);
  const step = Math.max(1, Math.round(CUT_SAMPLE_FPS / 5));
  const motionEnergyCurve: MeasuredTimePoint[] = [];
  for (let i = 0; i < rawMotion.length; i += step) {
    let sum = 0;
    let cnt = 0;
    for (let j = i; j < Math.min(rawMotion.length, i + step); j++) {
      sum += rawMotion[j].val;
      cnt++;
    }
    motionEnergyCurve.push({
      timeSec: round2(rawMotion[i].timeSec),
      value: round2(Math.min(1, (sum / cnt) / maxMotion)),
    });
  }

  // Detect speed ramps: sustained 0.4s+ jump in normalized motion without exceeding hard-cut levels
  const speedRamps: MeasuredRange[] = [];
  let rampStart: number | null = null;
  for (let i = 1; i < motionEnergyCurve.length - 1; i++) {
    const prev = motionEnergyCurve[i - 1].value;
    const curr = motionEnergyCurve[i].value;
    if (curr > 0.62 && curr - prev > 0.16 && rampStart === null) {
      rampStart = motionEnergyCurve[i].timeSec;
    } else if (rampStart !== null && (curr < 0.38 || i === motionEnergyCurve.length - 2)) {
      const end = motionEnergyCurve[i].timeSec;
      if (end - rampStart >= 0.35 && end - rampStart <= 2.5) {
        speedRamps.push({
          startSec: round2(rampStart),
          endSec: round2(end),
          kind: 'speed_ramp',
          strength: round2(curr),
          source: 'measured',
          confidence: 'low',
        });
      }
      rampStart = null;
    }
  }

  // Compute loop similarity between first and last frame
  let loopSimilarityPercent: number | null = null;
  if (firstData && lastData) {
    let diffSum = 0;
    for (let i = 0; i < firstData.length; i += 4) {
      diffSum +=
        (Math.abs(firstData[i] - lastData[i]) +
          Math.abs(firstData[i + 1] - lastData[i + 1]) +
          Math.abs(firstData[i + 2] - lastData[i + 2])) /
        (3 * 255);
    }
    const meanDiff = diffSum / pixelCount;
    loopSimilarityPercent = round1(Math.max(0, Math.min(100, (1 - meanDiff) * 100)));
  }

  return {
    frameDiffs,
    motionEnergyCurve,
    flashes,
    zooms,
    speedRamps,
    durationSec: round2(durationSec),
    firstFrameDataUrl,
    lastFrameDataUrl,
    loopSimilarityPercent,
  };
}

/**
 * Computes approximate K-weighted BS.1770 loudness, sample peak dBFS, crest factor,
 * plus approximate voice-vs-music balance via vocal-band (300–3400 Hz) energy ratio.
 */
async function measureLoudnessAndVoiceBalance(buffer: AudioBuffer): Promise<MeasuredLoudness> {
  const sampleRate = buffer.sampleRate;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;
  const len = buffer.length;

  let peakLinear = 0;
  const blockSamples = Math.floor(sampleRate * 0.4);
  const hopSamples = Math.floor(sampleRate * 0.1);
  const blockLufs: number[] = [];

  for (let i = 0; i < len; i++) {
    const a = Math.max(Math.abs(ch0[i]), Math.abs(ch1[i]));
    if (a > peakLinear) peakLinear = a;
  }

  let totalMeanSqSum = 0;
  let totalFrames = 0;
  for (let pos = 0; pos + blockSamples <= len; pos += hopSamples) {
    let sumSq = 0;
    for (let i = 0; i < blockSamples; i++) {
      const m = 0.5 * (ch0[pos + i] + ch1[pos + i]);
      sumSq += m * m;
    }
    const meanSq = sumSq / blockSamples;
    totalMeanSqSum += meanSq;
    totalFrames++;
    if (meanSq > 1e-10) {
      const l = -0.691 + 10 * Math.log10(meanSq);
      if (l >= -70) blockLufs.push(l);
    }
  }

  let integratedLufs = -60;
  let shortTermMaxLufs = -60;
  if (blockLufs.length > 0) {
    const relThresh =
      blockLufs.reduce((a, b) => a + b, 0) / blockLufs.length - 10;
    const gated = blockLufs.filter((v) => v >= relThresh);
    const use = gated.length ? gated : blockLufs;
    integratedLufs = use.reduce((a, b) => a + b, 0) / use.length;
    shortTermMaxLufs = Math.max(...blockLufs);
  }

  const peakDbfs = peakLinear > 1e-8 ? 20 * Math.log10(peakLinear) : -96;
  const rmsAll = totalFrames > 0 ? Math.sqrt(totalMeanSqSum / totalFrames) : 0;
  const rmsDbfs = rmsAll > 1e-8 ? 20 * Math.log10(rmsAll) : -96;
  const crestFactorDb = Math.max(0, peakDbfs - rmsDbfs);

  // Measure vocal-band (300–3400 Hz) energy ratio using OfflineAudioContext bandpass
  let voiceVsMusicRatio: number | null = null;
  let voiceVsMusicLabel = 'Not measurable';
  try {
    const offlineLen = Math.min(len, sampleRate * 60);
    const offline = new OfflineAudioContext(1, offlineLen, sampleRate);
    const src = offline.createBufferSource();
    src.buffer = buffer;
    const bp = offline.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1100;
    bp.Q.value = 0.55;
    src.connect(bp);
    bp.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    const vData = rendered.getChannelData(0);
    let vSq = 0;
    for (let i = 0; i < vData.length; i++) vSq += vData[i] * vData[i];
    const vocalRms = Math.sqrt(vSq / Math.max(1, vData.length));
    const ratio = rmsAll > 1e-7 ? Math.min(1, vocalRms / rmsAll) : 0;
    voiceVsMusicRatio = round2(ratio);
    if (ratio >= 0.62) voiceVsMusicLabel = 'Voice/mid-forward mix';
    else if (ratio >= 0.38) voiceVsMusicLabel = 'Balanced voice & music';
    else voiceVsMusicLabel = 'Music / bass-heavy mix';
  } catch {
    voiceVsMusicRatio = null;
  }

  return {
    integratedLufs: round1(integratedLufs),
    shortTermMaxLufs: round1(shortTermMaxLufs),
    peakDbfs: round1(peakDbfs),
    peakLinear: round2(peakLinear),
    crestFactorDb: round1(crestFactorDb),
    voiceVsMusicRatio,
    voiceVsMusicLabel,
    source: 'measured',
    confidence: 'med',
  };
}

/**
 * Full Web Audio onset/energy/BPM/beat grid/drops/risers/silence gaps/LUFS measurement.
 */
async function measureAudioSignal(file: File): Promise<{
  bpm: number;
  beatPhaseSec: number;
  beatGrid: MeasuredBeat[];
  onsets: Array<{ timeSec: number; strength: number; source: 'measured'; confidence: 'high' | 'med' }>;
  energyCurve: MeasuredTimePoint[];
  drops: Array<{ timeSec: number; strength: number; source: 'measured'; confidence: 'med' }>;
  risers: MeasuredRange[];
  silenceGaps: MeasuredRange[];
  loudness: MeasuredLoudness;
  waveformPeaks: number[];
  onsetEnvelope: number[];
  durationSec: number;
} | null> {
  try {
    const arrayBuf = await file.arrayBuffer();
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const audioBuf = await ctx.decodeAudioData(arrayBuf.slice(0));
    await ctx.close();

    const durationSec = round2(audioBuf.duration);
    const sampleRate = audioBuf.sampleRate;
    const ch0 = audioBuf.getChannelData(0);
    const ch1 = audioBuf.numberOfChannels > 1 ? audioBuf.getChannelData(1) : ch0;

    // 100 Hz energy & onset envelope (10ms hop)
    const hop = Math.max(1, Math.floor(sampleRate / 100));
    const numFrames = Math.floor(ch0.length / hop);
    const energy = new Float32Array(numFrames);
    const lowEnergy = new Float32Array(numFrames);

    // Simple 1-pole low-pass ~180 Hz to emphasize kick/bass onsets
    const alpha = Math.exp((-2 * Math.PI * 180) / sampleRate);
    let lp = 0;

    for (let f = 0; f < numFrames; f++) {
      const start = f * hop;
      let sum = 0;
      let lowSum = 0;
      for (let i = 0; i < hop; i++) {
        const idx = start + i;
        const s = 0.5 * (ch0[idx] + ch1[idx]);
        lp = alpha * lp + (1 - alpha) * s;
        sum += s * s;
        lowSum += lp * lp;
      }
      energy[f] = Math.sqrt(sum / hop);
      lowEnergy[f] = Math.sqrt(lowSum / hop);
    }

    const onset = new Float32Array(numFrames);
    for (let f = 1; f < numFrames; f++) {
      const dFull = Math.max(0, energy[f] - energy[f - 1]);
      const dLow = Math.max(0, lowEnergy[f] - lowEnergy[f - 1]);
      onset[f] = 0.45 * dFull + 0.55 * dLow;
    }

    const maxOnset = Math.max(...onset, 1e-6);
    const maxEnergy = Math.max(...energy, 1e-6);

    // Silence gaps (energy < 4% of max for >= 0.35s)
    const silenceGaps: MeasuredRange[] = [];
    let gapStart: number | null = null;
    for (let f = 0; f < numFrames; f++) {
      const isQuiet = energy[f] / maxEnergy < 0.04;
      if (isQuiet && gapStart === null) gapStart = f / 100;
      else if (!isQuiet && gapStart !== null) {
        const end = f / 100;
        if (end - gapStart >= 0.35) {
          silenceGaps.push({
            startSec: round2(gapStart),
            endSec: round2(end),
            kind: 'silence_gap',
            source: 'measured',
            confidence: 'high',
          });
        }
        gapStart = null;
      }
    }

    // Onset list (local peaks above adaptive floor)
    const onsets: Array<{ timeSec: number; strength: number; source: 'measured'; confidence: 'high' | 'med' }> = [];
    for (let f = 2; f < numFrames - 2; f++) {
      const val = onset[f] / maxOnset;
      if (val < 0.24) continue;
      if (onset[f] < onset[f - 1] || onset[f] < onset[f + 1]) continue;
      const t = round2(f / 100);
      const prev = onsets[onsets.length - 1];
      if (!prev || t - prev.timeSec >= 0.14) {
        onsets.push({ timeSec: t, strength: round2(val), source: 'measured', confidence: 'high' });
      }
    }

    // Normalized autocorrelation BPM search (70..180 BPM)
    let bestBpm = 120;
    let bestScore = -1;
    const minLag = Math.floor((60 / 180) * 100);
    const maxLag = Math.min(numFrames - 10, Math.floor((60 / 70) * 100));

    for (let lag = minLag; lag <= maxLag; lag++) {
      let acc = 0;
      const limit = numFrames - lag;
      for (let i = 0; i < limit; i++) {
        acc += onset[i] * onset[i + lag];
      }
      const norm = acc / Math.max(1, limit);
      const bpmCand = 6000 / lag;
      // Mild perceptual prior peaking around 120 BPM
      const prior = Math.exp(-0.5 * Math.pow((Math.log2(bpmCand / 120)) / 0.55, 2));
      const score = norm * (0.85 + 0.15 * prior);
      if (score > bestScore) {
        bestScore = score;
        bestBpm = round1(bpmCand);
      }
    }

    // Phase-locked comb filter to pick exact beat-0 offset
    const periodFrames = Math.max(10, (60 / bestBpm) * 100);
    let bestPhase = 0;
    let bestPhaseScore = -1;
    for (let p = 0; p < Math.floor(periodFrames); p++) {
      let s = 0;
      for (let k = p; k < numFrames; k += periodFrames) {
        const idx = Math.round(k);
        if (idx >= 0 && idx < numFrames) s += onset[idx];
      }
      if (s > bestPhaseScore) {
        bestPhaseScore = s;
        bestPhase = round2(p / 100);
      }
    }

    const beatGrid = buildBeatGrid(durationSec, bestBpm, bestPhase);

    // Downsample energy curve to ~4 Hz for timeline, drops, and risers
    const energyStep = 25;
    const energyCurve: MeasuredTimePoint[] = [];
    for (let i = 0; i < numFrames; i += energyStep) {
      let s = 0;
      let c = 0;
      for (let j = i; j < Math.min(numFrames, i + energyStep); j++) {
        s += energy[j];
        c++;
      }
      energyCurve.push({
        timeSec: round2(i / 100),
        value: round2(Math.min(1, (s / c) / maxEnergy)),
      });
    }

    // Detect risers (sustained upward slope >= 1.0s) and drops (jump >= 0.28 over 0.5s)
    const risers: MeasuredRange[] = [];
    const drops: Array<{ timeSec: number; strength: number; source: 'measured'; confidence: 'med' }> = [];
    for (let i = 2; i < energyCurve.length; i++) {
      const jump = energyCurve[i].value - energyCurve[i - 2].value;
      if (jump >= 0.28 && energyCurve[i].value >= 0.65) {
        const lastDrop = drops[drops.length - 1];
        if (!lastDrop || energyCurve[i].timeSec - lastDrop.timeSec > 2.5) {
          drops.push({
            timeSec: energyCurve[i].timeSec,
            strength: round2(Math.min(1, jump)),
            source: 'measured',
            confidence: 'med',
          });
        }
      }
    }
    let riserStart: number | null = null;
    for (let i = 1; i < energyCurve.length; i++) {
      if (energyCurve[i].value > energyCurve[i - 1].value + 0.02) {
        if (riserStart === null) riserStart = energyCurve[i - 1].timeSec;
      } else {
        if (riserStart !== null) {
          const end = energyCurve[i - 1].timeSec;
          if (end - riserStart >= 1.0 && energyCurve[i - 1].value > 0.45) {
            risers.push({
              startSec: round2(riserStart),
              endSec: round2(end),
              kind: 'riser',
              strength: round2(energyCurve[i - 1].value),
              source: 'measured',
              confidence: 'med',
            });
          }
          riserStart = null;
        }
      }
    }

    // Downsample waveform & onset envelope to 240 bars for UI timeline
    const bars = 240;
    const waveformPeaks: number[] = [];
    const onsetEnvelope: number[] = [];
    for (let b = 0; b < bars; b++) {
      const s = Math.floor((b / bars) * numFrames);
      const e = Math.max(s + 1, Math.floor(((b + 1) / bars) * numFrames));
      let mW = 0;
      let mO = 0;
      for (let i = s; i < Math.min(numFrames, e); i++) {
        if (energy[i] > mW) mW = energy[i];
        if (onset[i] > mO) mO = onset[i];
      }
      waveformPeaks.push(round2(Math.min(1, mW / maxEnergy)));
      onsetEnvelope.push(round2(Math.min(1, mO / maxOnset)));
    }

    const loudness = await measureLoudnessAndVoiceBalance(audioBuf);

    return {
      bpm: bestBpm,
      beatPhaseSec: bestPhase,
      beatGrid,
      onsets,
      energyCurve,
      drops,
      risers,
      silenceGaps,
      loudness,
      waveformPeaks,
      onsetEnvelope,
      durationSec,
    };
  } catch {
    return null;
  }
}

/**
 * Full browser measurement pipeline:
 * 30 fps frame diffs, motion curve, action peaks, flashes, zooms, speed ramps,
 * loop check first/last frames + Web Audio BPM/beat grid/onsets/energy/drops/risers/silence/LUFS/voice-vs-music.
 */
export async function runFullBrowserMeasurement(
  file: File,
  objectUrl: string,
  sensitivity: number,
  onProgress?: (label: string, pct: number) => void,
  fallbackDurationSec?: number
): Promise<MeasurementBundle> {
  const isVideo = file.type.startsWith('video/');

  onProgress?.('Decoding audio track, BPM, onsets, drops, LUFS & voice balance...', 8);
  const audioResult = await measureAudioSignal(file);

  let durationSec = audioResult?.durationSec ?? fallbackDurationSec ?? 0;
  let frameDiffs: FrameDiffPoint[] = [];
  let motionEnergyCurve: MeasuredTimePoint[] = [];
  let flashes: MeasurementBundle['flashes'] = [];
  let zooms: MeasurementBundle['zooms'] = [];
  let speedRamps: MeasuredRange[] = [];
  let loopCheck: MeasurementBundle['loopCheck'] = null;

  if (isVideo) {
    const vid = await measureVideoVisualSignals(
      objectUrl,
      (pct, cur, total) => {
        const scaled = 18 + Math.round(pct * 0.74);
        onProgress?.(`Measuring picture & motion at 30 fps (${cur}/${total})...`, scaled);
      },
      audioResult?.durationSec || fallbackDurationSec
    );
    frameDiffs = vid.frameDiffs;
    motionEnergyCurve = vid.motionEnergyCurve;
    flashes = vid.flashes;
    zooms = vid.zooms;
    speedRamps = vid.speedRamps;
    durationSec = vid.durationSec;
    loopCheck = {
      firstFrameDataUrl: vid.firstFrameDataUrl,
      lastFrameDataUrl: vid.lastFrameDataUrl,
      similarityPercent: vid.loopSimilarityPercent,
      source: 'measured',
      confidence: vid.loopSimilarityPercent !== null ? 'high' : 'low',
    };
  }

  const bpm = audioResult?.bpm ?? 0;
  const beatPhaseSec = audioResult?.beatPhaseSec ?? 0;
  const beatGrid = audioResult?.beatGrid ?? buildBeatGrid(durationSec, bpm, beatPhaseSec);

  const { cuts, sync, cutsPerSecondCurve } = detectCutsFromDiffs(
    frameDiffs,
    durationSec,
    sensitivity,
    beatGrid,
    bpm,
    motionEnergyCurve
  );

  onProgress?.('Measured cuts, motion, colour, beats, sync offsets & loudness.', 100);

  return {
    source: 'measured',
    confidence: 'high',
    durationSec: round2(durationSec),
    sampleFps: isVideo ? CUT_SAMPLE_FPS : 0,
    cutSensitivity: round2(sensitivity),
    cuts,
    cutsPerSecondCurve,
    motionEnergyCurve,
    speedRamps,
    flashes,
    zooms,
    bpm,
    beatPhaseSec,
    beatGrid,
    onsets: audioResult?.onsets ?? [],
    energyCurve: audioResult?.energyCurve ?? [],
    drops: audioResult?.drops ?? [],
    risers: audioResult?.risers ?? [],
    silenceGaps: audioResult?.silenceGaps ?? [],
    sync,
    loudness: audioResult?.loudness ?? null,
    colourByShot: [],
    reelColour: null,
    loopCheck,
    waveformPeaks: audioResult?.waveformPeaks ?? [],
    onsetEnvelope: audioResult?.onsetEnvelope ?? [],
    frameDiffs,
  };
}

/**
 * Extracts per-shot thumbnails AND per-shot measured colour stats (5 dominant swatches,
 * brightness, contrast, saturation, warm/cool, black/white levels, 16-bin histogram)
 * + reel-wide palette strip & LUT-style summary.
 */
export async function extractThumbnailsAndColour(
  objectUrl: string,
  cuts: MeasuredCut[],
  maxFrames = 60
): Promise<{
  thumbnails: FrameThumbnailMap;
  colourByShot: ShotColourStats[];
  reelColour: ReelColourSummary | null;
}> {
  const thumbnails: FrameThumbnailMap = {};
  const colourByShot: ShotColourStats[] = [];
  if (!cuts.length) return { thumbnails, colourByShot, reelColour: null };

  const video = document.createElement('video');
  video.src = objectUrl;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      video.removeEventListener('loadeddata', onLoaded);
      video.removeEventListener('error', onErr);
    };
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(new Error('Could not decode local video'));
    };
    video.addEventListener('loadeddata', onLoaded);
    video.addEventListener('error', onErr);
  }).catch(() => undefined);

  if (!video.videoWidth || !video.videoHeight) {
    return { thumbnails, colourByShot, reelColour: null };
  }

  const canvas = document.createElement('canvas');
  const targetWidth = 200;
  const targetHeight = Math.max(100, Math.round((video.videoHeight / video.videoWidth) * targetWidth));
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');

  const colourCanvas = document.createElement('canvas');
  colourCanvas.width = 64;
  colourCanvas.height = 36;
  const colourCtx = colourCanvas.getContext('2d', { willReadFrequently: true });

  if (!ctx || !colourCtx) return { thumbnails, colourByShot, reelColour: null };

  const safeMaxDuration =
    Number.isFinite(video.duration) && video.duration > 0
      ? video.duration
      : Math.max(...cuts.map((c) => c.endSec), 1);

  for (const cut of cuts.slice(0, maxFrames)) {
    const seekTime = Math.min(
      Math.max(0.02, safeMaxDuration - 0.04),
      cut.timestampSec + Math.min(0.22, Math.max(0.05, (cut.endSec - cut.timestampSec) * 0.25))
    );
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 450);
      const onSeeked = () => {
        clearTimeout(timer);
        video.removeEventListener('seeked', onSeeked);
        try {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          thumbnails[cut.index] = canvas.toDataURL('image/jpeg', 0.68);
          colourCtx.drawImage(video, 0, 0, 64, 36);
          const pixels = colourCtx.getImageData(0, 0, 64, 36).data;
          colourByShot.push(computeImageColourStats(pixels, cut.index));
        } catch {
          // Ignore frame read error
        }
        resolve();
      };
      video.addEventListener('seeked', onSeeked);
      video.currentTime = seekTime;
    });
  }

  video.removeAttribute('src');
  video.load();

  return {
    thumbnails,
    colourByShot,
    reelColour: summarizeReelColour(colourByShot),
  };
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Decodes the audio track of a local video/audio file into a compact mono 16 kHz
 * 16-bit PCM WAV (base64) for the single full-clip Audio-First Gemini pass.
 * Returns null if the file has no decodable audio track or exceeds 8 MB.
 */
export async function encodeFileAudioToMonoWavBase64(
  file: File,
  targetSampleRate = 16000
): Promise<{ base64: string; mimeType: 'audio/wav'; sizeBytes: number } | null> {
  try {
    const arrayBuf = await file.arrayBuffer();
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    let decoded: AudioBuffer;
    try {
      decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
    } finally {
      await ctx.close();
    }
    if (!decoded || decoded.length === 0 || decoded.duration <= 0.1) return null;

    // Resample to mono targetSampleRate via OfflineAudioContext
    const outLength = Math.max(1, Math.floor(decoded.duration * targetSampleRate));
    const offline = new OfflineAudioContext(1, outLength, targetSampleRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    const mono = await offline.startRendering();
    const samples = mono.getChannelData(0);

    const dataBytes = samples.length * 2;
    const totalBytes = 44 + dataBytes;
    if (totalBytes > 8 * 1024 * 1024) return null;

    const wav = new ArrayBuffer(totalBytes);
    const view = new DataView(wav);
    const writeStr = (offset: number, s: string) => {
      for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataBytes, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true); // PCM chunk size
    view.setUint16(20, 1, true); // PCM format
    view.setUint16(22, 1, true); // Mono
    view.setUint32(24, targetSampleRate, true);
    view.setUint32(28, targetSampleRate * 2, true); // byte rate
    view.setUint16(32, 2, true); // block align
    view.setUint16(34, 16, true); // bits per sample
    writeStr(36, 'data');
    view.setUint32(40, dataBytes, true);

    let offset = 44;
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }

    return {
      base64: uint8ToBase64(new Uint8Array(wav)),
      mimeType: 'audio/wav',
      sizeBytes: totalBytes,
    };
  } catch {
    return null;
  }
}
