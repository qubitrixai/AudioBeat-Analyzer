import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileAudio,
  Film,
  HardDriveDownload,
  Loader2,
  MonitorPlay,
  SlidersHorizontal,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AiAnnotationBundle,
  CaseStudyBundle,
  DissectionRecord,
  FrameThumbnailMap,
  ModelTier,
  RecordOrigin,
  ReelContext,
  TemplateBundle,
  TokenUsageCall,
  TokenUsageSummary,
  VerificationBundle,
} from './types/dissection';
import {
  buildProvenanceJsonPayload,
  cleanAndExtractFirstUrl,
  exportProvenanceJson,
  extractYouTubeVideoIdClient,
  formatDurationCompact,
  formatOffsetMs,
  formatTimecode,
  getLyricPhraseAtTime,
  getRecordSourceLabel,
  loadHistory,
  removeFromHistory,
  saveToHistory,
} from './utils/format';
import {
  exportBeatSheetCsv,
  exportCaseStudyMarkdown,
  exportContactSheetPng,
  exportForClaudeJson,
  exportJsonFull,
  exportPalettePng,
} from './utils/exports';
import {
  buildBeatGrid,
  computeContextRatios,
  computeSyncMetrics,
  detectCutsFromDiffs,
  encodeFileAudioToMonoWavBase64,
  extractThumbnailsAndColour,
  runFullBrowserMeasurement,
} from './utils/dspMeasurement';
import {
  MODEL_OPTION_LIST,
  MODEL_OPTIONS,
  estimateRunCost,
  formatTokensCompact,
  formatUsd,
  loadSavedModelTier,
  saveModelTier,
} from './utils/models';
import { VideoStage, type UnifiedCutItem } from './components/VideoStage';
import { SyncTimeline } from './components/SyncTimeline';
import {
  AudioLoudnessPanel,
  LayersPanel,
  RecipePanel,
  ShotListPanel,
} from './components/BreakdownPanels';
import { CaseStudyPanel } from './components/CaseStudyPanel';
import { TemplatePanel } from './components/TemplatePanel';
import { CompareLibraryPanel } from './components/CompareLibraryPanel';
import { ChecksPanel } from './components/ChecksPanel';

type InputMode = 'upload' | 'capture' | 'youtube';
type ActiveTab = 'shots' | 'audio' | 'layers' | 'checks' | 'recipe';
type WorkspaceView = 'input' | 'studio' | 'casestudy' | 'template' | 'library';

const MAX_UPLOAD_BYTES = 26 * 1024 * 1024;
const DEFAULT_SENSITIVITY = 0.55;
const DEFAULT_AI_FPS = 5;

function parseOptionalNumber(raw: string): number | null {
  const cleaned = raw.replace(/[,\s]/g, '').trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const str = String(reader.result ?? '');
      const comma = str.indexOf(',');
      resolve(comma >= 0 ? str.slice(comma + 1) : str);
    };
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
}

export default function App() {
  // File upload (.mp4 with audio) is the PRIMARY default path
  const [inputMode, setInputMode] = useState<InputMode>('upload');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [urlInput, setUrlInput] = useState('');

  const [sensitivity, setSensitivity] = useState(DEFAULT_SENSITIVITY);
  const [aiFps, setAiFps] = useState(DEFAULT_AI_FPS);
  const [modelTier, setModelTier] = useState<ModelTier>(() => loadSavedModelTier());
  const [showOptions, setShowOptions] = useState(false);

  const [isMeasuring, setIsMeasuring] = useState(false);
  const [measureLabel, setMeasureLabel] = useState('');
  const [measurePct, setMeasurePct] = useState(0);

  const [isAnnotating, setIsAnnotating] = useState(false);
  const [annotateStatus, setAnnotateStatus] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);
  const [verifyStatus, setVerifyStatus] = useState('');
  const [isGeneratingCaseStudy, setIsGeneratingCaseStudy] = useState(false);
  const [caseStudyStatus, setCaseStudyStatus] = useState('');
  const [isYoutubeLoading, setIsYoutubeLoading] = useState(false);
  const [youtubeStatus, setYoutubeStatus] = useState('');

  const [isLocalDownloading, setIsLocalDownloading] = useState(false);
  const [localDownloadStatus, setLocalDownloadStatus] = useState('');
  const [localDownloadElapsedSec, setLocalDownloadElapsedSec] = useState(0);
  const localDownloadTimerRef = useRef<number | null>(null);
  const localDownloadAbortRef = useRef<AbortController | null>(null);

  const [showContextForm, setShowContextForm] = useState(false);
  const [ctxPlatform, setCtxPlatform] = useState('');
  const [ctxCreator, setCtxCreator] = useState('');
  const [ctxNiche, setCtxNiche] = useState('');
  const [ctxPostDate, setCtxPostDate] = useState('');
  const [ctxViews, setCtxViews] = useState('');
  const [ctxLikes, setCtxLikes] = useState('');
  const [ctxComments, setCtxComments] = useState('');
  const [ctxShares, setCtxShares] = useState('');
  const [ctxSaves, setCtxSaves] = useState('');
  const [ctxFollowers, setCtxFollowers] = useState('');

  const [showExportMenu, setShowExportMenu] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const [isCapturing, setIsCapturing] = useState(false);
  const [captureElapsedSec, setCaptureElapsedSec] = useState(0);
  const [captureHasAudio, setCaptureHasAudio] = useState<boolean | null>(null);
  const [captureWarning, setCaptureWarning] = useState<string | null>(null);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorShowsFallbackActions, setErrorShowsFallbackActions] = useState(false);
  const [aiErrorMsg, setAiErrorMsg] = useState<string | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);

  const [record, setRecord] = useState<DissectionRecord | null>(null);
  const [history, setHistory] = useState<DissectionRecord[]>(() => loadHistory());
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>('input');

  const [localObjectUrl, setLocalObjectUrl] = useState<string | null>(null);
  const [thumbnails, setThumbnails] = useState<FrameThumbnailMap>({});

  const [currentTime, setCurrentTime] = useState(0);
  const [resolvedDuration, setResolvedDuration] = useState(0);
  const [seekRequest, setSeekRequest] = useState<{
    time: number;
    seq: number;
    autoplay?: boolean;
  } | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('shots');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const seekSeqRef = useRef(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const captureStreamRef = useRef<MediaStream | null>(null);
  const captureChunksRef = useRef<Blob[]>([]);
  const captureStartedAtRef = useRef<number>(0);
  const captureTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!showExportMenu) return;
    const onDocClick = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setShowExportMenu(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [showExportMenu]);

  const currentContext = useMemo<ReelContext | undefined>(() => {
    const ctx: ReelContext = {
      platform: ctxPlatform.trim() || undefined,
      creator: ctxCreator.trim() || undefined,
      niche: ctxNiche.trim() || undefined,
      postDate: ctxPostDate.trim() || undefined,
      views: parseOptionalNumber(ctxViews),
      likes: parseOptionalNumber(ctxLikes),
      comments: parseOptionalNumber(ctxComments),
      shares: parseOptionalNumber(ctxShares),
      saves: parseOptionalNumber(ctxSaves),
      followerCount: parseOptionalNumber(ctxFollowers),
    };
    const hasAny = Object.values(ctx).some((v) => v !== undefined && v !== null && v !== '');
    return hasAny ? ctx : undefined;
  }, [
    ctxPlatform,
    ctxCreator,
    ctxNiche,
    ctxPostDate,
    ctxViews,
    ctxLikes,
    ctxComments,
    ctxShares,
    ctxSaves,
    ctxFollowers,
  ]);

  const liveContextRatios = useMemo(
    () => computeContextRatios(currentContext),
    [currentContext]
  );

  useEffect(() => {
    return () => {
      if (captureTimerRef.current !== null) window.clearInterval(captureTimerRef.current);
      if (captureStreamRef.current) {
        captureStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (localObjectUrl) URL.revokeObjectURL(localObjectUrl);
    };
  }, [localObjectUrl]);

  // Unified cut list merging measured timestamps (locked) with AI descriptions & colour stats
  const unifiedCuts: UnifiedCutItem[] = useMemo(() => {
    if (!record) return [];
    if (record.measured) {
      const descMap = new Map(
        (record.ai?.cutDescriptions ?? []).map((d) => [d.cutIndex, d])
      );
      const colourMap = new Map(
        (record.measured.colourByShot ?? []).map((cs) => [cs.cutIndex, cs])
      );
      return record.measured.cuts.map((c) => {
        const d = descMap.get(c.index);
        const colour = colourMap.get(c.index) ?? null;
        return {
          index: c.index,
          timestampSec: c.timestampSec,
          endSec: c.endSec,
          offsetMs: c.offsetMs,
          barOffsetMs: c.barOffsetMs ?? null,
          nearestBeatSec: c.nearestBeatSec,
          onBeat: c.onBeat,
          actionPeakSec: c.actionPeakSec ?? null,
          actionPeakOffsetMs: c.actionPeakOffsetMs ?? null,
          actionPeakBarOffsetMs: c.actionPeakBarOffsetMs ?? null,
          actionPeakOnBeat: c.actionPeakOnBeat ?? null,
          actionPeakLyric: getLyricPhraseAtTime(record, c.actionPeakSec),
          diffScore: c.diffScore,
          source: 'measured',
          confidence: c.confidence,
          colour,
          shotType: d?.shotType,
          angle: d?.angle,
          cameraMovement: d?.cameraMovement,
          action: d?.action,
          bodyInFrame: d?.bodyInFrame,
          depthOfField: d?.depthOfField,
          lightingSetup: d?.lightingSetup,
          composition: d?.composition,
          transition: d?.transition,
          transitionWhy: d?.transitionWhy,
          visualDescription: d?.visualDescription,
          audioTrigger: d?.audioTrigger,
        };
      });
    }
    if (record.youtubeEstimatedCuts) {
      const descMap = new Map(
        (record.ai?.cutDescriptions ?? []).map((d) => [d.cutIndex, d])
      );
      return record.youtubeEstimatedCuts.map((c) => {
        const d = descMap.get(c.index);
        return {
          index: c.index,
          timestampSec: c.timestampSec,
          endSec: c.endSec,
          offsetMs: null,
          barOffsetMs: null,
          nearestBeatSec: null,
          onBeat: null,
          actionPeakSec: null,
          actionPeakOffsetMs: null,
          actionPeakBarOffsetMs: null,
          actionPeakOnBeat: null,
          diffScore: null,
          source: 'ai',
          confidence: c.confidence ?? d?.confidence,
          colour: null,
          shotType: c.shotType || d?.shotType,
          angle: d?.angle,
          cameraMovement: c.cameraMovement || d?.cameraMovement,
          action: d?.action,
          bodyInFrame: d?.bodyInFrame,
          depthOfField: d?.depthOfField,
          lightingSetup: d?.lightingSetup,
          composition: d?.composition,
          transition: c.transition || d?.transition,
          transitionWhy: d?.transitionWhy,
          visualDescription: c.visualDescription || d?.visualDescription,
          audioTrigger: c.audioTrigger || d?.audioTrigger,
        };
      });
    }
    return [];
  }, [record]);

  const activeCut: UnifiedCutItem | null = useMemo(() => {
    if (!unifiedCuts.length) return null;
    const match = unifiedCuts.find(
      (c) => currentTime >= c.timestampSec && currentTime < c.endSec
    );
    if (match) return match;
    if (currentTime >= unifiedCuts[unifiedCuts.length - 1].endSec) {
      return unifiedCuts[unifiedCuts.length - 1];
    }
    return unifiedCuts[0];
  }, [unifiedCuts, currentTime]);

  const handleSeek = useCallback((time: number, autoplay = false) => {
    seekSeqRef.current += 1;
    setSeekRequest({ time: Math.max(0, time), seq: seekSeqRef.current, autoplay });
    setCurrentTime(Math.max(0, time));
  }, []);

  const handleSelectCut = useCallback(
    (cut: UnifiedCutItem, autoplay = true) => {
      handleSeek(cut.timestampSec, autoplay);
    },
    [handleSeek]
  );

  const parseJsonResponse = async (
    res: Response,
    fallbackError: string
  ): Promise<Record<string, unknown>> => {
    const rawText = await res.text();
    try {
      return JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      if (/^\s*</.test(rawText)) {
        throw new Error(
          `Server temporarily unreachable (HTTP ${res.status || 'error'}). Please retry.`
        );
      }
      throw new Error(fallbackError);
    }
  };

  const pollJob = async (
    res: Response,
    onStatus: (msg: string) => void,
    fallbackError: string
  ): Promise<Record<string, unknown>> => {
    const initial = await parseJsonResponse(res, fallbackError);
    if (!res.ok) throw new Error(String(initial.error || fallbackError));
    const jobId = String(initial.jobId || '');
    if (!jobId) throw new Error(fallbackError);
    if (typeof initial.message === 'string') onStatus(initial.message);

    let consecutiveErrors = 0;
    const startedAt = Date.now();
    const maxWaitMs = 5 * 60 * 1000;

    while (Date.now() - startedAt < maxWaitMs) {
      await new Promise((r) => setTimeout(r, 1200));
      try {
        const pollRes = await fetch(`/api/dissect/status/${encodeURIComponent(jobId)}`, {
          cache: 'no-store',
        });
        const payload = await parseJsonResponse(pollRes, fallbackError);
        consecutiveErrors = 0;
        if (payload.status === 'done' && payload.data) {
          return payload.data as Record<string, unknown>;
        }
        if (payload.status === 'error' || !pollRes.ok) {
          throw new Error(String(payload.error || fallbackError));
        }
        const msg = typeof payload.message === 'string' ? payload.message : 'Working...';
        const elapsed = typeof payload.elapsedSec === 'number' ? ` (${payload.elapsedSec}s)` : '';
        onStatus(`${msg}${elapsed}`);
      } catch (err) {
        const message = err instanceof Error ? err.message : fallbackError;
        const isTransient = /temporarily unreachable|Failed to fetch|NetworkError|HTTP 50[234]/i.test(message);
        if (!isTransient) throw err;
        consecutiveErrors++;
        if (consecutiveErrors >= 5) throw err;
      }
    }
    throw new Error('AI job timed out. Try a shorter video clip.');
  };

  const handleFileChosen = (file: File | null) => {
    setErrorMsg(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setErrorMsg(
        `File is ${(file.size / 1024 / 1024).toFixed(1)} MB. Inline AI annotation supports up to 26 MB — trim or export a 720p MP4.`
      );
      setSelectedFile(null);
      return;
    }
    setSelectedFile(file);
  };

  const appendUsageCall = (
    existing: TokenUsageSummary | undefined,
    call: TokenUsageCall,
    tierFallback: ModelTier,
    estCostUsd?: number
  ): TokenUsageSummary => {
    const prevCalls = existing?.calls ?? [];
    const calls = [...prevCalls, call];
    const inputTokens = calls.reduce((s, c) => s + c.inputTokens, 0);
    const outputTokens = calls.reduce((s, c) => s + c.outputTokens, 0);
    const totalTokens = calls.reduce((s, c) => s + c.totalTokens, 0);
    const actualCostUsd = Math.round(calls.reduce((s, c) => s + c.costUsd, 0) * 100000) / 100000;
    return {
      tier: existing?.tier ?? tierFallback,
      model: existing?.model ?? call.model,
      calls,
      inputTokens,
      outputTokens,
      totalTokens,
      estimatedCostUsd: existing?.estimatedCostUsd ?? estCostUsd,
      actualCostUsd,
    };
  };

  const handleSelectModelTier = (next: ModelTier) => {
    setModelTier(next);
    saveModelTier(next);
  };

  const handleRunVerifier = async (targetRecord?: DissectionRecord) => {
    const rec = targetRecord ?? record;
    if (!rec?.ai) return;
    setIsVerifying(true);
    setVerifyStatus('Running honesty & contradiction verifier checks...');
    try {
      const m = rec.measured;
      const a = rec.ai;
      const res = await fetch('/api/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelTier: rec.modelTier ?? modelTier,
          durationSec: rec.durationSec,
          measuredSummary: m
            ? {
                bpm: m.bpm,
                cuts: m.cuts.slice(0, 60).map((c) => ({
                  index: c.index,
                  timestampSec: c.timestampSec,
                  offsetMs: c.offsetMs,
                  onBeat: c.onBeat,
                })),
                sync: {
                  onBeatPercent: m.sync.onBeatPercent,
                  randomBaselinePercent: m.sync.randomBaselinePercent,
                  actionPeakOnBeatPercent: m.sync.actionPeakOnBeatPercent,
                },
              }
            : null,
          aiSummary: {
            aiEstimatedBpm: a.aiEstimatedBpm ?? rec.youtubeEstimatedBpm ?? null,
            song: a.song,
            voice: {
              hasVoice: a.voice?.hasVoice,
              spokenLines: (a.voice?.spokenLines ?? []).slice(0, 20),
            },
            lyricPhrases: (a.lyricPhrases ?? []).slice(0, 30).map((l) => ({
              startSec: l.startSec,
              endSec: l.endSec,
              text: l.text,
            })),
            nonMusicSounds: (a.nonMusicSounds ?? []).slice(0, 25).map((s) => ({
              timestampSec: s.timestampSec,
              soundType: s.soundType,
              description: s.description,
            })),
            cutDescriptions: (a.cutDescriptions ?? []).slice(0, 40).map((d) => ({
              cutIndex: d.cutIndex,
              audioTrigger: d.audioTrigger,
              transitionWhy: d.transitionWhy,
            })),
            summary: a.summary,
          },
        }),
      });
      const data = await pollJob(
        res,
        (msg) => setVerifyStatus(msg),
        'Verifier check failed.'
      );
      const verification = data.verification as VerificationBundle;
      const usageCall = data.usageCall as TokenUsageCall | undefined;
      setRecord((prev) => {
        if (!prev || prev.id !== rec.id) return prev;
        const nextUsage = usageCall
          ? appendUsageCall(prev.tokenUsage, usageCall, prev.modelTier ?? modelTier)
          : prev.tokenUsage;
        const updated: DissectionRecord = {
          ...prev,
          verification,
          tokenUsage: nextUsage,
        };
        setHistory(saveToHistory(updated));
        return updated;
      });
    } catch (err) {
      setAiErrorMsg(
        err instanceof Error
          ? `Verifier note: ${err.message}`
          : 'Verifier could not complete.'
      );
    } finally {
      setIsVerifying(false);
      setVerifyStatus('');
    }
  };

  const handleGenerateCaseStudy = async (targetRecord?: DissectionRecord) => {
    const rec = targetRecord ?? record;
    if (!rec) return;
    setIsGeneratingCaseStudy(true);
    setCaseStudyStatus('Building evidence-cited case study & bar-based template...');
    try {
      const m = rec.measured;
      const ai = rec.ai;
      const barStarts = m ? m.beatGrid.filter((b) => b.isBarStart) : [];
      const measuredBars = barStarts.map((b, i) => ({
        bar: b.bar,
        startSec: b.timeSec,
        endSec: i + 1 < barStarts.length ? barStarts[i + 1].timeSec : m?.durationSec ?? rec.durationSec,
      }));
      const measuredSummary = m
        ? {
            cutsCount: m.cuts.length,
            durationSec: m.durationSec,
            bpm: m.bpm,
            bars: barStarts.length,
            sync: m.sync,
            loudness: m.loudness,
            drops: m.drops,
            risers: m.risers,
            silenceGaps: m.silenceGaps,
            speedRamps: m.speedRamps,
            flashes: m.flashes,
            zooms: m.zooms,
            loopSimilarityPercent: m.loopCheck?.similarityPercent ?? null,
            reelColour: m.reelColour
              ? {
                  avgBrightness: m.reelColour.avgBrightness,
                  avgContrast: m.reelColour.avgContrast,
                  avgSaturation: m.reelColour.avgSaturation,
                  avgWarmCool: m.reelColour.avgWarmCool,
                  lutSummary: m.reelColour.lutSummary,
                }
              : null,
            cutsSample: m.cuts.slice(0, 32).map((c) => ({
              i: c.index,
              t: c.timestampSec,
              dur: c.durationSec,
              offsetMs: c.offsetMs,
              barOffsetMs: c.barOffsetMs,
              onBeat: c.onBeat,
              peak: c.actionPeakSec,
              peakOffsetMs: c.actionPeakOffsetMs,
              peakBarOffsetMs: c.actionPeakBarOffsetMs,
              peakLyric: getLyricPhraseAtTime(rec, c.actionPeakSec),
            })),
          }
        : null;

      const aiSummary = ai
        ? {
            summary: ai.summary,
            genre: ai.genre,
            style: ai.overallStyle,
            song: ai.song,
            voice: ai.voice,
            lyrics: ai.lyricPhrases.slice(0, 30),
            nonMusicSounds: ai.nonMusicSounds.slice(0, 25),
            onScreenActions: ai.onScreenActions.slice(0, 25),
            onScreenText: (ai.onScreenText ?? []).slice(0, 20),
            cutDescriptions: ai.cutDescriptions.slice(0, 28).map((d) => ({
              i: d.cutIndex,
              shotType: d.shotType,
              angle: d.angle,
              action: d.action,
              transition: d.transition,
              transitionWhy: d.transitionWhy,
              lightingSetup: d.lightingSetup,
              composition: d.composition,
              audioTrigger: d.audioTrigger,
            })),
          }
        : null;

      const res = await fetch('/api/case-study', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: rec.title,
          durationSec: rec.durationSec,
          sourceLabel: getRecordSourceLabel(rec),
          modelTier: rec.modelTier ?? modelTier,
          context: rec.context,
          contextRatios: rec.contextRatios,
          measuredSummary,
          measuredBars,
          aiSummary,
        }),
      });
      const data = await pollJob(
        res,
        (msg) => setCaseStudyStatus(msg),
        'Case study generation failed.'
      );
      const caseStudy = data.caseStudy as CaseStudyBundle;
      const template = data.template as TemplateBundle;
      const usageCall = data.usageCall as TokenUsageCall | undefined;
      setRecord((prev) => {
        if (!prev || prev.id !== rec.id) return prev;
        const nextUsage = usageCall
          ? appendUsageCall(prev.tokenUsage, usageCall, prev.modelTier ?? modelTier)
          : prev.tokenUsage;
        const updated: DissectionRecord = {
          ...prev,
          caseStudy,
          template,
          tokenUsage: nextUsage,
        };
        setHistory(saveToHistory(updated));
        return updated;
      });
    } catch (err) {
      setAiErrorMsg(
        err instanceof Error
          ? `${err.message} (Measured & Watch+Listen data remain intact.)`
          : 'Could not generate case study.'
      );
    } finally {
      setIsGeneratingCaseStudy(false);
      setCaseStudyStatus('');
    }
  };

  const handleTemplateChange = useCallback((nextTemplate: TemplateBundle) => {
    setRecord((prev) => {
      if (!prev) return prev;
      const updated: DissectionRecord = { ...prev, template: nextTemplate };
      setHistory(saveToHistory(updated));
      return updated;
    });
  }, []);

  const runMeasuredPipeline = async (
    file: File,
    origin: RecordOrigin = 'upload',
    sourceUrl?: string,
    fallbackDurationSec?: number,
    extraWarning?: string
  ) => {
    const newObjUrl = URL.createObjectURL(file);
    if (localObjectUrl) URL.revokeObjectURL(localObjectUrl);
    setLocalObjectUrl(newObjUrl);
    setThumbnails({});

    setIsMeasuring(true);
    setMeasurePct(4);
    setMeasureLabel('Preparing video for 30 fps frame, motion, audio & colour measurement...');

    let measuredBundle;
    try {
      measuredBundle = await runFullBrowserMeasurement(
        file,
        newObjUrl,
        sensitivity,
        (label, pct) => {
          setMeasureLabel(label);
          setMeasurePct(pct);
        },
        fallbackDurationSec
      );
    } catch (err) {
      setIsMeasuring(false);
      setErrorMsg(err instanceof Error ? err.message : 'Failed to measure video/audio in browser.');
      return;
    }

    const sourceLabel =
      origin === 'local_download'
        ? 'measured (local download)'
        : origin === 'tab_capture'
        ? 'measured (tab capture)'
        : 'measured (upload)';
    const noAudioWarn =
      extraWarning ||
      (!measuredBundle.loudness
        ? 'No audio track was detected in this file — cuts were measured at 30 fps, but BPM, beat grid, sync %, and LUFS require an audio track.'
        : undefined);

    const idPrefix =
      origin === 'local_download' ? 'dl' : origin === 'tab_capture' ? 'cap' : 'up';

    const initialRecord: DissectionRecord = {
      id: `${idPrefix}-${Date.now()}`,
      createdAt: new Date().toISOString(),
      sourceType: 'upload',
      origin,
      sourceLabel,
      sourceUrl: sourceUrl?.trim() || undefined,
      fileName: file.name,
      mimeType: file.type || 'video/mp4',
      title:
        origin === 'tab_capture'
          ? sourceUrl?.trim()
            ? `Tab Capture · ${sourceUrl.trim().replace(/^https?:\/\//i, '').slice(0, 48)}`
            : `Tab Capture · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
          : file.name.replace(/\.[^.]+$/, ''),
      durationSec: measuredBundle.durationSec,
      context: currentContext,
      contextRatios: liveContextRatios,
      measured: measuredBundle,
      ai: null,
      caseStudy: null,
      template: null,
      audioWarning: noAudioWarn,
    };

    setIsMeasuring(false);
    setRecord(initialRecord);
    setWorkspaceView('studio');
    setCurrentTime(0);
    setResolvedDuration(measuredBundle.durationSec);
    setActiveTab('shots');
    setHistory(saveToHistory(initialRecord));

    let latestRecord: DissectionRecord = initialRecord;
    if (file.type.startsWith('video/')) {
      extractThumbnailsAndColour(newObjUrl, measuredBundle.cuts)
        .then(({ thumbnails: map, colourByShot, reelColour }) => {
          setThumbnails(map);
          setRecord((prev) => {
            if (!prev || prev.id !== initialRecord.id || !prev.measured) return prev;
            const updated: DissectionRecord = {
              ...prev,
              measured: { ...prev.measured, colourByShot, reelColour },
            };
            latestRecord = updated;
            setHistory(saveToHistory(updated));
            return updated;
          });
        })
        .catch(() => undefined);
    }

    const runEst = estimateRunCost(modelTier, {
      durationSec: measuredBundle.durationSec,
      fps: Math.max(5, aiFps),
      hasAudio: Boolean(measuredBundle.loudness),
      isLinkOnly: false,
      includeAudioFirst: Boolean(measuredBundle.loudness),
      includeCaseStudy: true,
      includeVerifier: true,
    });

    setIsAnnotating(true);
    setAnnotateStatus(
      `Preparing ${measuredBundle.loudness ? 'Audio-First + ' : ''}Watch/Listen (${MODEL_OPTIONS[modelTier].modelId}, ${aiFps} fps)...`
    );
    try {
      const [base64Data, wavResult] = await Promise.all([
        fileToBase64(file),
        measuredBundle.loudness ? encodeFileAudioToMonoWavBase64(file, 16000) : Promise.resolve(null),
      ]);
      const res = await fetch('/api/dissect/annotate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: file.name,
          mimeType: file.type || 'video/mp4',
          base64Data,
          audioBase64Data: wavResult?.base64,
          audioMimeType: wavResult?.mimeType,
          hasAudioTrack: Boolean(measuredBundle.loudness),
          modelTier,
          durationSec: measuredBundle.durationSec,
          fps: Math.max(5, aiFps),
          bpm: measuredBundle.bpm,
          measuredCuts: measuredBundle.cuts.map((c) => ({
            index: c.index,
            timestampSec: c.timestampSec,
            endSec: c.endSec,
            offsetMs: c.offsetMs,
            barOffsetMs: c.barOffsetMs,
            actionPeakSec: c.actionPeakSec,
          })),
          measuredBeatGrid: measuredBundle.beatGrid.map((b) => ({
            index: b.index,
            timeSec: b.timeSec,
            bar: b.bar,
            isBarStart: b.isBarStart,
          })),
        }),
      });
      const payload = await pollJob(
        res,
        (msg) => setAnnotateStatus(msg),
        'AI annotation failed.'
      );
      const aiBundle = payload.ai as AiAnnotationBundle;
      const rawUsage = payload.tokenUsage as TokenUsageSummary | undefined;
      const mergedUsage = rawUsage
        ? { ...rawUsage, estimatedCostUsd: runEst.estCostUsd }
        : undefined;
      const resolvedModelTier = (payload.modelTier as ModelTier | undefined) ?? modelTier;
      const resolvedModelUsed = (payload.modelUsed as string | undefined) ?? aiBundle.model;
      const audioFirstCompleted = Boolean(payload.audioFirstCompleted);

      const enrichedAfterAi: DissectionRecord = {
        ...latestRecord,
        ai: aiBundle,
        modelTier: resolvedModelTier,
        modelUsed: resolvedModelUsed,
        tokenUsage: mergedUsage,
        audioFirstCompleted,
      };
      latestRecord = enrichedAfterAi;

      setRecord((prev) => {
        if (!prev || prev.id !== initialRecord.id) return prev;
        const updated: DissectionRecord = {
          ...prev,
          ai: aiBundle,
          modelTier: resolvedModelTier,
          modelUsed: resolvedModelUsed,
          tokenUsage: mergedUsage,
          audioFirstCompleted,
        };
        latestRecord = updated;
        setHistory(saveToHistory(updated));
        return updated;
      });
      setIsAnnotating(false);
      setAnnotateStatus('');

      // Run Verifier + Case Study & Bar-Based Template sequentially so usage merges cleanly
      await handleRunVerifier(enrichedAfterAi);
      await handleGenerateCaseStudy(enrichedAfterAi);
    } catch (err) {
      setAiErrorMsg(
        err instanceof Error
          ? `${err.message} (Measured cuts, beats, sync, and loudness remain intact.)`
          : 'AI descriptions failed. Measured numbers remain intact.'
      );
      setIsAnnotating(false);
      setAnnotateStatus('');
    }
  };

  /**
   * Primary pipeline:
   * 1. Measure cuts (30 fps canvas diff), BPM/beat grid (Web Audio), sync (<=60ms vs random), and LUFS IN CODE.
   * 2. Immediately show measured workspace + thumbnails.
   * 3. Run windowed AI annotation (fps >= 5, <=10s windows) passing locked measured cuts/beats.
   */
  const handleAnalyzeUpload = async () => {
    setErrorMsg(null);
    setErrorShowsFallbackActions(false);
    setAiErrorMsg(null);
    if (!selectedFile) {
      setErrorMsg('Select a local .mp4, .mov, or .webm file (with audio) first.');
      return;
    }
    await runMeasuredPipeline(selectedFile, 'upload');
  };

  /**
   * Stops active tab capture and hands the recorded WebM blob straight into
   * the local DSP + Web Audio + LUFS + windowed AI measurement pipeline.
   */
  const stopTabCapture = useCallback(() => {
    if (captureTimerRef.current !== null) {
      window.clearInterval(captureTimerRef.current);
      captureTimerRef.current = null;
    }
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    } else if (captureStreamRef.current) {
      captureStreamRef.current.getTracks().forEach((t) => t.stop());
      captureStreamRef.current = null;
      setIsCapturing(false);
    }
  }, []);

  const handleStartTabCapture = async () => {
    setErrorMsg(null);
    setErrorShowsFallbackActions(false);
    setAiErrorMsg(null);
    setCaptureWarning(null);

    if (!navigator.mediaDevices?.getDisplayMedia) {
      setErrorMsg(
        'Tab capture (getDisplayMedia) is not supported in this browser. Use desktop Chrome/Edge, or upload the .mp4/.mov/.webm file.'
      );
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!/cancel|denied|abort/i.test(msg)) {
        setErrorMsg(`Could not start tab capture: ${msg || 'permission denied'}`);
      }
      return;
    }

    const audioTracks = stream.getAudioTracks();
    const hasAudio = audioTracks.length > 0;
    setCaptureHasAudio(hasAudio);
    const noAudioMsg = hasAudio
      ? undefined
      : "No audio track was captured — tick 'Share tab audio' in the browser tab picker to measure BPM, beat grid, sync %, and LUFS.";
    if (noAudioMsg) {
      setCaptureWarning(noAudioMsg);
    }

    const mimeCandidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    const supportedMime = mimeCandidates.find(
      (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)
    );

    captureStreamRef.current = stream;
    captureChunksRef.current = [];
    captureStartedAtRef.current = Date.now();
    setCaptureElapsedSec(0);
    setIsCapturing(true);

    const recorder = new MediaRecorder(
      stream,
      supportedMime ? { mimeType: supportedMime } : undefined
    );
    mediaRecorderRef.current = recorder;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        captureChunksRef.current.push(ev.data);
      }
    };

    recorder.onstop = () => {
      if (captureTimerRef.current !== null) {
        window.clearInterval(captureTimerRef.current);
        captureTimerRef.current = null;
      }
      stream.getTracks().forEach((t) => t.stop());
      captureStreamRef.current = null;
      mediaRecorderRef.current = null;
      setIsCapturing(false);

      const elapsedSec = Math.max(0.5, (Date.now() - captureStartedAtRef.current) / 1000);
      const blob = new Blob(captureChunksRef.current, { type: 'video/webm' });
      captureChunksRef.current = [];

      if (blob.size < 2048) {
        setErrorMsg('Recording was empty. Try again and let the video play before stopping.');
        return;
      }
      if (blob.size > MAX_UPLOAD_BYTES) {
        setErrorMsg(
          `Captured recording is ${(blob.size / 1024 / 1024).toFixed(1)} MB (over the 26 MB AI upload limit). Capture a shorter clip or upload a compressed .mp4.`
        );
        return;
      }

      const file = new File([blob], `tab-capture-${Date.now()}.webm`, {
        type: 'video/webm',
      });
      void runMeasuredPipeline(file, 'tab_capture', urlInput.trim() || undefined, elapsedSec, noAudioMsg);
    };

    // Stop automatically when the user stops sharing or the tab video ends/closes
    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.onended = () => {
        stopTabCapture();
      };
    }

    recorder.start(500);
    captureTimerRef.current = window.setInterval(() => {
      setCaptureElapsedSec((Date.now() - captureStartedAtRef.current) / 1000);
    }, 100);
  };

  const stopLocalDownloadTimer = () => {
    if (localDownloadTimerRef.current !== null) {
      window.clearInterval(localDownloadTimerRef.current);
      localDownloadTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      stopLocalDownloadTimer();
      localDownloadAbortRef.current?.abort();
    };
  }, []);

  /**
   * Local PC helper download path (http://localhost:8765):
   * Runs yt-dlp on the user's own PC so YouTube/Instagram/TikTok downloads work cleanly
   * without cloud bot blocking, then hands the mp4 File into the full measured pipeline.
   */
  const handleLocalHelperDownload = async () => {
    setErrorMsg(null);
    setErrorShowsFallbackActions(false);
    setAiErrorMsg(null);

    const cleaned = cleanAndExtractFirstUrl(urlInput);
    if (!cleaned.url) {
      setErrorMsg('Paste a valid YouTube, Shorts, Instagram Reel, or TikTok URL first.');
      return;
    }
    if (cleaned.url !== urlInput) {
      setUrlInput(cleaned.url);
    }

    const HELPER_BASE = 'http://localhost:8765';
    const HELPER_MISSING_MSG = 'Start the Cutline helper on your PC (double-click start-helper.bat)';

    // Step 1: check local helper health
    setIsLocalDownloading(true);
    setLocalDownloadElapsedSec(0);
    setLocalDownloadStatus('Checking local Cutline helper at localhost:8765...');

    try {
      const healthCtrl = new AbortController();
      const healthTimer = window.setTimeout(() => healthCtrl.abort(), 3500);
      let healthOk = false;
      try {
        const healthRes = await fetch(`${HELPER_BASE}/health`, {
          method: 'GET',
          signal: healthCtrl.signal,
          cache: 'no-store',
        });
        if (healthRes.ok) {
          const data = (await healthRes.json().catch(() => null)) as { ok?: boolean } | null;
          healthOk = Boolean(data?.ok);
        }
      } catch {
        healthOk = false;
      } finally {
        window.clearTimeout(healthTimer);
      }

      if (!healthOk) {
        setIsLocalDownloading(false);
        setLocalDownloadStatus('');
        setErrorShowsFallbackActions(true);
        setErrorMsg(HELPER_MISSING_MSG);
        return;
      }

      // Step 2: POST /download with 120s timeout
      const startedAt = Date.now();
      setLocalDownloadStatus(`Downloading ${cleaned.label || 'video'} via your PC helper...`);
      stopLocalDownloadTimer();
      localDownloadTimerRef.current = window.setInterval(() => {
        setLocalDownloadElapsedSec((Date.now() - startedAt) / 1000);
      }, 200);

      const dlCtrl = new AbortController();
      localDownloadAbortRef.current = dlCtrl;
      const dlTimeout = window.setTimeout(() => dlCtrl.abort(), 120_000);

      let dlRes: Response;
      try {
        dlRes = await fetch(`${HELPER_BASE}/download`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: cleaned.url }),
          signal: dlCtrl.signal,
        });
      } catch (err) {
        const isAbort = err instanceof DOMException && err.name === 'AbortError';
        setErrorShowsFallbackActions(true);
        setErrorMsg(
          isAbort
            ? 'Local helper download timed out after 120 seconds. Try a shorter clip, Capture from tab, or Upload file.'
            : err instanceof Error
            ? `Helper request failed: ${err.message}`
            : 'Helper request failed.'
        );
        return;
      } finally {
        window.clearTimeout(dlTimeout);
        localDownloadAbortRef.current = null;
      }

      if (!dlRes.ok) {
        const rawText = await dlRes.text().catch(() => '');
        let helperError = '';
        try {
          const parsed = JSON.parse(rawText) as {
            error?: string;
            message?: string;
            detail?: string;
          };
          helperError = parsed.error || parsed.message || parsed.detail || '';
        } catch {
          helperError = rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        }
        setErrorShowsFallbackActions(true);
        setErrorMsg(
          helperError || `Local helper download failed (HTTP ${dlRes.status}).`
        );
        return;
      }

      setLocalDownloadStatus('Reading downloaded MP4 and starting measurement...');
      const blob = await dlRes.blob();
      if (blob.size < 1024) {
        setErrorShowsFallbackActions(true);
        setErrorMsg('Local helper returned an empty file. Check the URL and helper logs.');
        return;
      }
      if (blob.size > MAX_UPLOAD_BYTES) {
        setErrorShowsFallbackActions(true);
        setErrorMsg(
          `Downloaded video is ${(blob.size / 1024 / 1024).toFixed(1)} MB (over the 26 MB inline AI limit). Trim or compress to 720p MP4 and upload it.`
        );
        return;
      }

      const rawHeader = dlRes.headers.get('X-Filename') || '';
      let decodedName = rawHeader;
      try {
        decodedName = rawHeader ? decodeURIComponent(rawHeader) : '';
      } catch {
        decodedName = rawHeader;
      }
      const cleanName = decodedName.replace(/[\\/:*?"<>|]+/g, '_').trim();
      const fileName = cleanName
        ? /\.mp4$/i.test(cleanName)
          ? cleanName
          : `${cleanName}.mp4`
        : `cutline-download-${Date.now()}.mp4`;

      const file = new File([blob], fileName, { type: 'video/mp4' });
      stopLocalDownloadTimer();
      setIsLocalDownloading(false);
      setLocalDownloadStatus('');
      await runMeasuredPipeline(file, 'local_download', cleaned.url);
    } finally {
      stopLocalDownloadTimer();
      setIsLocalDownloading(false);
      setLocalDownloadStatus('');
    }
  };

  /**
   * Link-only AI path: NEVER downloads video files on the server.
   * Sends public YouTube URLs directly to the Gemini API (video input with mimeType video/*,
   * fps 5+ or 6 for Shorts) so Gemini watches and hears it directly.
   * Sync and offset columns are NEVER faked for link-only results.
   */
  const handleAnalyzeYouTube = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setErrorMsg(null);
    setErrorShowsFallbackActions(false);
    setAiErrorMsg(null);
    const cleaned = cleanAndExtractFirstUrl(urlInput);
    const trimmed = cleaned.url ?? urlInput.trim();
    if (!trimmed) {
      setErrorMsg('Paste a public YouTube URL, or switch to Capture from tab / Upload file.');
      return;
    }
    if (cleaned.url && cleaned.url !== urlInput) {
      setUrlInput(cleaned.url);
    }

    const videoId = extractYouTubeVideoIdClient(trimmed);
    if (!videoId) {
      const isInstagram = cleaned.platform === 'instagram_reel' || /instagram\.com/i.test(trimmed);
      const isTikTok = cleaned.platform === 'tiktok' || /tiktok\.com/i.test(trimmed);
      setErrorShowsFallbackActions(true);
      setErrorMsg(
        isInstagram
          ? 'Gemini cannot read Instagram URLs directly. Click "Download via my PC" (with the local helper running), use "Capture from tab" (with tab audio ticked), or upload the .mp4/.mov/.webm file.'
          : isTikTok
          ? 'Gemini cannot read TikTok URLs directly. Click "Download via my PC" (with the local helper running), use "Capture from tab" (with tab audio ticked), or upload the .mp4/.mov/.webm file.'
          : 'Only public YouTube links can be sent straight to Gemini. For this link, use "Download via my PC", "Capture from tab", or upload the .mp4/.mov/.webm file.'
      );
      return;
    }

    if (localObjectUrl) {
      URL.revokeObjectURL(localObjectUrl);
      setLocalObjectUrl(null);
    }
    setThumbnails({});
    setIsYoutubeLoading(true);
    const isShort = /\/shorts\//i.test(trimmed);
    const targetFps = isShort ? 6 : 5;
    const ytEst = estimateRunCost(modelTier, {
      durationSec: isShort ? 30 : 45,
      fps: targetFps,
      hasAudio: true,
      isLinkOnly: true,
      includeCaseStudy: true,
      includeVerifier: true,
    });
    setYoutubeStatus(
      `Sending YouTube link directly to ${MODEL_OPTIONS[modelTier].modelId} (${targetFps} fps video + audio)...`
    );

    try {
      const res = await fetch('/api/dissect/youtube', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmed, fps: targetFps, modelTier }),
      });
      const data = (await pollJob(
        res,
        (msg) => setYoutubeStatus(msg),
        'Gemini could not analyze this YouTube link.'
      )) as unknown as DissectionRecord;

      const normalized: DissectionRecord = {
        ...data,
        origin: 'link',
        sourceLabel: 'AI only (link)',
        sourceUrl: data.sourceUrl || trimmed,
        modelTier: data.modelTier ?? modelTier,
        modelUsed: data.modelUsed ?? MODEL_OPTIONS[modelTier].modelId,
        tokenUsage: data.tokenUsage
          ? { ...data.tokenUsage, estimatedCostUsd: ytEst.estCostUsd }
          : undefined,
        context: currentContext,
        contextRatios: liveContextRatios,
        caseStudy: null,
        template: null,
      };

      setRecord(normalized);
      setWorkspaceView('studio');
      setCurrentTime(0);
      setResolvedDuration(normalized.durationSec);
      setActiveTab('shots');
      setHistory(saveToHistory(normalized));
      // Run Verifier + Case Study & Template automatically
      void (async () => {
        await handleRunVerifier(normalized);
        await handleGenerateCaseStudy(normalized);
      })();
    } catch (err) {
      setErrorShowsFallbackActions(true);
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Gemini rejected this URL (it may be private, age-restricted, or too long). Use "Capture from tab" or upload the video file.'
      );
    } finally {
      setIsYoutubeLoading(false);
      setYoutubeStatus('');
    }
  };

  // Live sensitivity re-thresholding using cached 30 fps frameDiffs (instant, zero re-decode)
  const handleLiveSensitivityChange = (nextSens: number) => {
    setSensitivity(nextSens);
    setRecord((prev) => {
      const m = prev?.measured;
      const diffs = m?.frameDiffs;
      if (!prev || !m || !diffs?.length) return prev;
      const { cuts, sync, cutsPerSecondCurve } = detectCutsFromDiffs(
        diffs,
        m.durationSec,
        nextSens,
        m.beatGrid,
        m.bpm,
        m.motionEnergyCurve
      );
      const updated: DissectionRecord = {
        ...prev,
        measured: { ...m, cutSensitivity: nextSens, cuts, sync, cutsPerSecondCurve },
      };
      setHistory(saveToHistory(updated));
      return updated;
    });
  };

  // Live BPM & phase adjustment recalculating beat grid and all cut sync offsets
  const handleLiveBpmChange = (nextBpm: number) => {
    setRecord((prev) => {
      if (!prev?.measured) return prev;
      const m = prev.measured;
      const beatGrid = buildBeatGrid(m.durationSec, nextBpm, m.beatPhaseSec);
      const { cuts, sync } = computeSyncMetrics(m.cuts, beatGrid, nextBpm);
      const updated: DissectionRecord = {
        ...prev,
        measured: { ...m, bpm: nextBpm, beatGrid, cuts, sync },
      };
      setHistory(saveToHistory(updated));
      return updated;
    });
  };

  const handleLivePhaseChange = (nextPhase: number) => {
    setRecord((prev) => {
      if (!prev?.measured) return prev;
      const m = prev.measured;
      const beatGrid = buildBeatGrid(m.durationSec, m.bpm, nextPhase);
      const { cuts, sync } = computeSyncMetrics(m.cuts, beatGrid, m.bpm);
      const updated: DissectionRecord = {
        ...prev,
        measured: { ...m, beatPhaseSec: nextPhase, beatGrid, cuts, sync },
      };
      setHistory(saveToHistory(updated));
      return updated;
    });
  };

  const handleOpenHistoryItem = (item: DissectionRecord) => {
    if (localObjectUrl) {
      URL.revokeObjectURL(localObjectUrl);
      setLocalObjectUrl(null);
    }
    setThumbnails({});
    setAiErrorMsg(null);
    setErrorMsg(null);
    setRecord(item);
    setWorkspaceView('studio');
    setCurrentTime(0);
    setResolvedDuration(item.durationSec);
    if (item.measured) setSensitivity(item.measured.cutSensitivity);
    setActiveTab('shots');
  };

  const handleDeleteHistoryItem = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    setHistory(removeFromHistory(id));
    if (record?.id === id) {
      setRecord(null);
      setWorkspaceView('input');
    }
  };

  const handleDeleteLibraryItem = (id: string) => {
    setHistory(removeFromHistory(id));
    if (record?.id === id) {
      setRecord(null);
      setWorkspaceView('library');
    }
  };

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const cleanedLink = useMemo(() => cleanAndExtractFirstUrl(urlInput), [urlInput]);
  const parsedYouTubeId = useMemo(() => extractYouTubeVideoIdClient(urlInput), [urlInput]);

  const preRunEstimate = useMemo(
    () =>
      estimateRunCost(modelTier, {
        durationSec: inputMode === 'youtube' ? (/\/shorts\//i.test(urlInput) ? 30 : 45) : 30,
        fps: inputMode === 'youtube' ? (/\/shorts\//i.test(urlInput) ? 6 : 5) : Math.max(5, aiFps),
        hasAudio: true,
        isLinkOnly: inputMode === 'youtube',
        includeAudioFirst: inputMode !== 'youtube',
        includeCaseStudy: true,
        includeVerifier: true,
      }),
    [modelTier, inputMode, urlInput, aiFps]
  );

  return (
    <div className="min-h-screen bg-[#0B0D11] text-[#E8ECF2] flex flex-col">
      {/* Top Bar Contract: 3 zones, gap-8 */}
      <header className="sticky top-0 z-40 h-16 px-6 lg:px-10 bg-[#0B0D11]/92 backdrop-blur-md border-b border-white/[0.07] flex items-center justify-between gap-8">
        <button
          type="button"
          onClick={() => setWorkspaceView('input')}
          className="font-display text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer"
        >
          Cutline
        </button>

        <nav className="hidden md:flex items-center gap-6 text-sm text-[#94A3B8]">
          <button
            type="button"
            onClick={() => setWorkspaceView('input')}
            className={`hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              workspaceView === 'input' ? 'text-white font-medium' : ''
            }`}
          >
            Dissector
          </button>
          <button
            type="button"
            onClick={() => {
              if (record) {
                setWorkspaceView('studio');
                setTimeout(() => scrollToSection('timeline-section'), 60);
              }
            }}
            disabled={!record}
            className={`hover:text-white disabled:opacity-35 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed ${
              workspaceView === 'studio' ? 'text-white font-medium' : ''
            }`}
          >
            Timeline
          </button>
          <button
            type="button"
            onClick={() => record && setWorkspaceView('casestudy')}
            disabled={!record}
            className={`hover:text-white disabled:opacity-35 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed ${
              workspaceView === 'casestudy' ? 'text-white font-medium' : ''
            }`}
          >
            Case Study
          </button>
          <button
            type="button"
            onClick={() => record && setWorkspaceView('template')}
            disabled={!record}
            className={`hover:text-white disabled:opacity-35 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed ${
              workspaceView === 'template' ? 'text-white font-medium' : ''
            }`}
          >
            Template
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceView('library')}
            className={`hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              workspaceView === 'library' ? 'text-white font-medium' : ''
            }`}
          >
            Compare &amp; Library
          </button>
        </nav>

        <button
          type="button"
          onClick={() => setWorkspaceView('input')}
          className="px-4 py-2 rounded-lg bg-amber-500 text-[#0B0D11] text-xs font-semibold hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {workspaceView === 'input' ? 'New Study' : 'Analyze Another'}
        </button>
      </header>

      <main className="flex-1 w-full max-w-[1380px] mx-auto px-6 lg:px-10 py-8 lg:py-10">
        {errorMsg && (
          <div
            role="alert"
            className="mb-6 px-4 py-3.5 rounded-xl bg-red-500/10 border border-red-400/30 text-sm text-red-200 flex items-start justify-between gap-4"
          >
            <div className="space-y-2.5 flex-1">
              <div>{errorMsg}</div>
              {errorShowsFallbackActions && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setErrorShowsFallbackActions(false);
                      setInputMode('capture');
                      setWorkspaceView('input');
                    }}
                    className="px-3 py-1.5 rounded-md bg-amber-500 text-[#0B0D11] text-xs font-semibold hover:bg-amber-400 cursor-pointer"
                  >
                    Capture from tab
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setErrorShowsFallbackActions(false);
                      setInputMode('upload');
                      setWorkspaceView('input');
                    }}
                    className="px-3 py-1.5 rounded-md bg-white/[0.1] text-white text-xs font-medium hover:bg-white/[0.18] cursor-pointer"
                  >
                    Upload file (.mp4/.mov/.webm)
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setErrorShowsFallbackActions(false);
              }}
              className="text-xs text-red-300 hover:text-white shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Phase 1 Browser Measurement / Local Download Progress */}
        {(isMeasuring || isYoutubeLoading || isLocalDownloading) && (
          <div className="py-14 max-w-2xl space-y-5">
            <div className="flex items-center gap-3">
              <Loader2 className="w-5 h-5 text-amber-400 animate-spin shrink-0" />
              <div>
                <h2 className="font-display text-xl font-semibold text-white">
                  {isLocalDownloading
                    ? 'Downloading via your PC helper'
                    : isMeasuring
                    ? 'Measuring cuts, beats, and loudness in code'
                    : 'Running YouTube AI breakdown'}
                </h2>
                <p className="text-sm text-[#94A3B8] mt-0.5">
                  {isLocalDownloading
                    ? localDownloadStatus
                    : isMeasuring
                    ? measureLabel
                    : youtubeStatus}
                </p>
              </div>
            </div>
            {isLocalDownloading && (
              <div className="flex items-center justify-between gap-4 text-xs font-mono text-[#788296]">
                <span className="tabular-nums">
                  Elapsed: {localDownloadElapsedSec.toFixed(1)}s / 120s timeout
                </span>
                <button
                  type="button"
                  onClick={() => localDownloadAbortRef.current?.abort()}
                  className="text-red-300 hover:text-red-200 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}
            {isMeasuring && (
              <div className="space-y-1.5">
                <div className="h-2 rounded-full bg-white/[0.08] overflow-hidden">
                  <div
                    className="h-full bg-amber-500 transition-all duration-150"
                    style={{ width: `${Math.max(4, measurePct)}%` }}
                  />
                </div>
                <div className="text-xs font-mono tabular-nums text-[#788296] text-right">
                  {measurePct}%
                </div>
              </div>
            )}
          </div>
        )}

        {/* Input / Landing Workbench */}
        {!isMeasuring && !isYoutubeLoading && !isLocalDownloading && workspaceView === 'input' && (
          <div className="space-y-11 py-4 lg:py-6">
            <div className="max-w-3xl">
              <h1
                className="font-display font-semibold text-white tracking-tight leading-[1.08]"
                style={{ fontSize: 'clamp(2.2rem, 4.4vw, 3.6rem)', textWrap: 'balance' }}
              >
                Measure, dissect, and reverse-engineer any reel.
              </h1>
              <p className="mt-4 text-base text-[#94A3B8] leading-relaxed max-w-2xl">
                Upload an .mp4/.mov/.webm or capture a browser tab to measure cuts at 30 fps, beat grids, ±60 ms sync, action peaks, colour palettes, and LUFS in code. Gemini adds Watch + Listen observations, an evidence-cited case study, and a reusable beat sheet template.
              </p>
            </div>

            {/* Primary Upload-First Console */}
            <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#0B0D11] rounded-lg border border-white/[0.07]">
                  <button
                    type="button"
                    onClick={() => {
                      setInputMode('upload');
                      setErrorMsg(null);
                      setErrorShowsFallbackActions(false);
                    }}
                    className={`px-3.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      inputMode === 'upload'
                        ? 'bg-amber-500 text-[#0B0D11] font-semibold'
                        : 'text-[#8B95A7] hover:text-white'
                    }`}
                  >
                    Upload (.mp4/.mov/.webm)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setInputMode('capture');
                      setErrorMsg(null);
                      setErrorShowsFallbackActions(false);
                    }}
                    className={`px-3.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      inputMode === 'capture'
                        ? 'bg-amber-500 text-[#0B0D11] font-semibold'
                        : 'text-[#8B95A7] hover:text-white'
                    }`}
                  >
                    Capture from tab
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setInputMode('youtube');
                      setErrorMsg(null);
                      setErrorShowsFallbackActions(false);
                    }}
                    className={`px-3.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      inputMode === 'youtube'
                        ? 'bg-white/[0.12] text-white'
                        : 'text-[#8B95A7] hover:text-white'
                    }`}
                  >
                    Link (YouTube / IG / TikTok)
                  </button>
                </div>

                {(inputMode === 'upload' || inputMode === 'capture') && (
                  <button
                    type="button"
                    onClick={() => setShowOptions((v) => !v)}
                    className="inline-flex items-center gap-2 text-xs text-[#94A3B8] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    Sensitivity &amp; AI FPS
                  </button>
                )}
              </div>

              {/* Model Picker + Pre-Run Estimated Cost Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/[0.07]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-mono text-[#788296] uppercase tracking-wide mr-1">
                    Model
                  </span>
                  {MODEL_OPTION_LIST.map((opt) => (
                    <button
                      key={opt.tier}
                      type="button"
                      onClick={() => handleSelectModelTier(opt.tier)}
                      title={`${opt.modelId} — ${opt.shortDesc}`}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        modelTier === opt.tier
                          ? 'bg-white/[0.14] text-white border border-amber-500/40'
                          : 'text-[#8B95A7] hover:text-white border border-transparent'
                      }`}
                    >
                      {opt.label}
                      <span className="ml-1.5 font-mono text-[10px] text-[#788296] hidden sm:inline">
                        {opt.tier === 'accurate' ? 'flash' : opt.tier === 'best' ? 'pro' : 'lite'}
                      </span>
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2.5 text-[11px] font-mono text-[#94A3B8]">
                  <span className="text-[#CBD5E1]">{MODEL_OPTIONS[modelTier].modelId}</span>
                  <span aria-hidden="true">·</span>
                  <span title="Estimated total input + output tokens for a ~30s reel incl. audio-first, verifier, and case study">
                    ~{formatTokensCompact(preRunEstimate.estTotalTokens)} tok
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-teal-300 font-semibold">
                    est. {formatUsd(preRunEstimate.estCostUsd)}
                  </span>
                </div>
              </div>

              {inputMode === 'upload' ? (
                <div className="space-y-4">
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragActive(true);
                    }}
                    onDragLeave={() => setDragActive(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragActive(false);
                      handleFileChosen(e.dataTransfer.files?.[0] ?? null);
                    }}
                    onClick={() => fileInputRef.current?.click()}
                    className={`rounded-lg border border-dashed px-6 py-9 text-center cursor-pointer transition-colors ${
                      dragActive
                        ? 'border-amber-400 bg-amber-500/[0.06]'
                        : 'border-white/[0.18] bg-[#0B0D11] hover:border-white/[0.3]'
                    }`}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".mp4,.mov,.webm,video/mp4,video/quicktime,video/webm,video/*,audio/*"
                      className="hidden"
                      onChange={(e) => handleFileChosen(e.target.files?.[0] ?? null)}
                    />
                    <Upload className="w-5 h-5 text-amber-400 mx-auto mb-2.5" />
                    {selectedFile ? (
                      <div className="space-y-1">
                        <div className="text-sm font-medium text-white inline-flex items-center gap-2">
                          {selectedFile.type.startsWith('audio/') ? (
                            <FileAudio className="w-4 h-4 text-teal-400" />
                          ) : (
                            <Film className="w-4 h-4 text-amber-400" />
                          )}
                          {selectedFile.name}
                        </div>
                        <div className="text-xs text-[#8B95A7] font-mono tabular-nums">
                          {(selectedFile.size / 1024 / 1024).toFixed(1)} MB · Click to change file
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-1">
                        <div className="text-sm text-white font-medium">
                          Drop an .mp4, .mov, or .webm video (including yt-dlp downloads) here
                        </div>
                        <div className="text-xs text-[#788296]">
                          Best path · Full 30 fps cut detection · Web Audio BPM &amp; beat grid · ±60 ms sync vs random · Rough LUFS &amp; peak (up to 26 MB)
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Inline Sensitivity Control */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
                    <label className="flex items-center gap-3 text-xs text-[#94A3B8]">
                      <span className="whitespace-nowrap">Cut Sensitivity</span>
                      <input
                        type="range"
                        min={0.1}
                        max={1}
                        step={0.05}
                        value={sensitivity}
                        onChange={(e) => setSensitivity(Number(e.target.value))}
                        className="w-36 accent-amber-500"
                      />
                      <span className="font-mono tabular-nums text-[#E8ECF2] w-8">
                        {sensitivity.toFixed(2)}
                      </span>
                    </label>

                    <button
                      type="button"
                      onClick={handleAnalyzeUpload}
                      disabled={!selectedFile}
                      className="h-11 px-6 rounded-lg bg-amber-500 text-[#0B0D11] text-sm font-semibold hover:bg-amber-400 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Measure &amp; Dissect
                    </button>
                  </div>

                  {showOptions && (
                    <div className="pt-4 border-t border-white/[0.07] grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                      <label className="space-y-1.5 block">
                        <span className="text-[#94A3B8]">
                          AI Window Sampling Rate (min 5 fps, ≤10 s windows)
                        </span>
                        <select
                          value={aiFps}
                          onChange={(e) => setAiFps(Number(e.target.value))}
                          className="w-full h-10 px-3 rounded-lg bg-[#0B0D11] border border-white/[0.1] text-[#E8ECF2]"
                        >
                          <option value={5}>5 fps (default — balanced speed &amp; detail)</option>
                          <option value={6}>6 fps (higher action detail)</option>
                          <option value={8}>8 fps (dense micro-action)</option>
                        </select>
                      </label>
                      <div className="text-[#788296] leading-relaxed self-center">
                        Cuts are always measured locally at 30 fps regardless of AI FPS. You can adjust cut sensitivity live after measurement without re-decoding.
                      </div>
                    </div>
                  )}
                </div>
              ) : inputMode === 'capture' ? (
                <div className="space-y-4">
                  <div className="px-4 py-3.5 rounded-lg bg-[#0B0D11] border border-white/[0.1] space-y-2">
                    <div className="flex items-start gap-2.5 text-sm text-[#E2E8F0]">
                      <MonitorPlay className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <span>
                        Open the reel in another tab, choose that tab, tick &apos;Share tab audio&apos;, press play; recording stops when the video ends or you click Stop.
                      </span>
                    </div>
                    <p className="text-xs text-[#788296] pl-6">
                      Records WebM (video + audio) directly in your browser and runs the exact same 30 fps cut detection, Web Audio BPM/beat grid, ±60 ms sync, and LUFS loudness pipeline as an uploaded file. Works for YouTube, Shorts, Instagram Reels, TikTok, and more.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs text-[#94A3B8] block">
                      Reel URL (optional — saved in History)
                    </label>
                    <input
                      type="text"
                      inputMode="url"
                      value={urlInput}
                      onChange={(e) => setUrlInput(e.target.value)}
                      disabled={isCapturing}
                      placeholder="https://youtube.com/shorts/... or https://www.instagram.com/reel/..."
                      className="w-full h-11 px-4 rounded-lg bg-[#0B0D11] border border-white/[0.1] text-xs text-white placeholder:text-[#64748B] focus:border-amber-500/70 focus:outline-none font-mono disabled:opacity-60"
                    />
                  </div>

                  {captureWarning && (
                    <div className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                      <span>{captureWarning}</span>
                    </div>
                  )}

                  {isCapturing ? (
                    <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5 rounded-lg bg-red-500/10 border border-red-500/35">
                      <div className="flex items-center gap-3 text-sm">
                        <span className="w-2.5 h-2.5 rounded-full bg-red-400 animate-pulse" />
                        <span className="font-medium text-white">Recording tab…</span>
                        <span className="font-mono tabular-nums text-red-200">
                          {formatTimecode(captureElapsedSec)}
                        </span>
                        <span className="text-xs text-[#CBD5E1]">
                          {captureHasAudio ? 'Audio track active' : 'No audio track'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={stopTabCapture}
                        className="inline-flex items-center gap-2 h-10 px-5 rounded-lg bg-red-500 hover:bg-red-400 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        <Square className="w-3.5 h-3.5 fill-current" />
                        Stop &amp; Measure
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
                      <label className="flex items-center gap-3 text-xs text-[#94A3B8]">
                        <span className="whitespace-nowrap">Cut Sensitivity</span>
                        <input
                          type="range"
                          min={0.1}
                          max={1}
                          step={0.05}
                          value={sensitivity}
                          onChange={(e) => setSensitivity(Number(e.target.value))}
                          className="w-36 accent-amber-500"
                        />
                        <span className="font-mono tabular-nums text-[#E8ECF2] w-8">
                          {sensitivity.toFixed(2)}
                        </span>
                      </label>

                      <button
                        type="button"
                        onClick={handleStartTabCapture}
                        className="inline-flex items-center justify-center gap-2 h-11 px-6 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0B0D11] text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <MonitorPlay className="w-4 h-4" />
                        Capture from tab
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <form onSubmit={handleAnalyzeYouTube} className="space-y-4">
                  <div className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg bg-white/[0.04] border border-white/[0.1] text-xs text-[#CBD5E1]">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                    <span>
                      Use <strong className="text-white">Download via my PC</strong> (local helper on{' '}
                      <code className="font-mono text-teal-300">localhost:8765</code>) to fetch YouTube, Shorts, Instagram Reels, or TikTok with full 30 fps measurement. Or send public YouTube links straight to Gemini labeled <strong className="text-white">AI only (link)</strong> — sync and beat offsets stay greyed out unless you download, <button type="button" onClick={() => setInputMode('capture')} className="underline text-amber-300 hover:text-amber-200 cursor-pointer">capture from tab</button>, or <button type="button" onClick={() => setInputMode('upload')} className="underline text-amber-300 hover:text-amber-200 cursor-pointer">upload the file</button>.
                    </span>
                  </div>
                  <div className="flex flex-col lg:flex-row gap-3">
                    <input
                      ref={urlInputRef}
                      type="text"
                      inputMode="url"
                      autoComplete="url"
                      value={urlInput}
                      onChange={(e) => setUrlInput(e.target.value)}
                      onBlur={() => {
                        const c = cleanAndExtractFirstUrl(urlInput);
                        if (c.url && c.url !== urlInput) setUrlInput(c.url);
                      }}
                      placeholder="https://youtube.com/shorts/..., instagram.com/reel/..., or tiktok.com/..."
                      className="flex-1 h-12 px-4 rounded-lg bg-[#0B0D11] border border-white/[0.1] text-sm text-white placeholder:text-[#64748B] focus:border-amber-500/70 focus:outline-none font-mono"
                    />
                    <div className="flex flex-col sm:flex-row gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleLocalHelperDownload()}
                        disabled={isLocalDownloading}
                        className="inline-flex items-center justify-center gap-2 h-12 px-5 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0B0D11] text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        <HardDriveDownload className="w-4 h-4" />
                        Download via my PC
                      </button>
                      <button
                        type="submit"
                        className="h-12 px-5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.1] text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Analyze Link (AI only)
                      </button>
                    </div>
                  </div>
                  {cleanedLink.url ? (
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-mono">
                      <span className={cleanedLink.isSupported ? 'text-teal-300' : 'text-amber-300'}>
                        Detected: {cleanedLink.label}
                      </span>
                      {parsedYouTubeId && (
                        <span className="text-[#94A3B8]">
                          · ID {parsedYouTubeId} · AI link mode uses {/\/shorts\//i.test(cleanedLink.url) ? '6' : '5'} fps
                        </span>
                      )}
                      {cleanedLink.wasCleaned && (
                        <span className="text-[#788296]">· Cleaned first valid URL</span>
                      )}
                      {!parsedYouTubeId && cleanedLink.isSupported && (
                        <span className="text-[#94A3B8]">
                          · Use &quot;Download via my PC&quot; or <button type="button" onClick={() => setInputMode('capture')} className="underline text-amber-300 cursor-pointer">Capture from tab</button>
                        </span>
                      )}
                    </div>
                  ) : urlInput.trim() ? (
                    <div className="text-xs text-amber-300">
                      Could not find a valid URL in that text. Paste a YouTube, Shorts, Instagram Reel, or TikTok link.
                    </div>
                  ) : null}
                </form>
              )}

              {/* Collapsible Optional Reel Context Form */}
              <div className="pt-4 border-t border-white/[0.07]">
                <button
                  type="button"
                  onClick={() => setShowContextForm((v) => !v)}
                  className="inline-flex items-center gap-2 text-xs text-[#94A3B8] hover:text-white cursor-pointer"
                >
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${showContextForm ? 'rotate-180' : ''}`}
                  />
                  <span>
                    Reel Context &amp; Metrics (optional — computes over-performance ratios)
                  </span>
                  {liveContextRatios && (
                    <span className="font-mono text-teal-300 ml-1">
                      · {liveContextRatios.performanceLabel}
                    </span>
                  )}
                </button>
                {showContextForm && (
                  <div className="mt-4 space-y-3">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                      <input
                        type="text"
                        value={ctxPlatform}
                        onChange={(e) => setCtxPlatform(e.target.value)}
                        placeholder="Platform (IG, TikTok, Shorts)"
                        className="h-9 px-3 rounded-lg bg-[#0B0D11] border border-white/[0.1] text-white placeholder:text-[#64748B]"
                      />
                      <input
                        type="text"
                        value={ctxCreator}
                        onChange={(e) => setCtxCreator(e.target.value)}
                        placeholder="Creator (@handle)"
                        className="h-9 px-3 rounded-lg bg-[#0B0D11] border border-white/[0.1] text-white placeholder:text-[#64748B]"
                      />
                      <input
                        type="text"
                        value={ctxNiche}
                        onChange={(e) => setCtxNiche(e.target.value)}
                        placeholder="Niche (art, cooking, fitness)"
                        className="h-9 px-3 rounded-lg bg-[#0B0D11] border border-white/[0.1] text-white placeholder:text-[#64748B]"
                      />
                      <input
                        type="text"
                        value={ctxPostDate}
                        onChange={(e) => setCtxPostDate(e.target.value)}
                        placeholder="Post date (YYYY-MM-DD)"
                        className="h-9 px-3 rounded-lg bg-[#0B0D11] border border-white/[0.1] text-white placeholder:text-[#64748B]"
                      />
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 text-xs">
                      <input
                        type="number"
                        min="0"
                        value={ctxViews}
                        onChange={(e) => setCtxViews(e.target.value)}
                        placeholder="Views"
                        className="h-9 px-3 rounded-lg bg-[#0B0D11] border border-white/[0.1] text-white placeholder:text-[#64748B] font-mono"
                      />
                      <input
                        type="number"
                        min="0"
                        value={ctxLikes}
                        onChange={(e) => setCtxLikes(e.target.value)}
                        placeholder="Likes"
                        className="h-9 px-3 rounded-lg bg-[#0B0D11] border border-white/[0.1] text-white placeholder:text-[#64748B] font-mono"
                      />
                      <input
                        type="number"
                        min="0"
                        value={ctxComments}
                        onChange={(e) => setCtxComments(e.target.value)}
                        placeholder="Comments"
                        className="h-9 px-3 rounded-lg bg-[#0B0D11] border border-white/[0.1] text-white placeholder:text-[#64748B] font-mono"
                      />
                      <input
                        type="number"
                        min="0"
                        value={ctxShares}
                        onChange={(e) => setCtxShares(e.target.value)}
                        placeholder="Shares"
                        className="h-9 px-3 rounded-lg bg-[#0B0D11] border border-white/[0.1] text-white placeholder:text-[#64748B] font-mono"
                      />
                      <input
                        type="number"
                        min="0"
                        value={ctxSaves}
                        onChange={(e) => setCtxSaves(e.target.value)}
                        placeholder="Saves"
                        className="h-9 px-3 rounded-lg bg-[#0B0D11] border border-white/[0.1] text-white placeholder:text-[#64748B] font-mono"
                      />
                      <input
                        type="number"
                        min="0"
                        value={ctxFollowers}
                        onChange={(e) => setCtxFollowers(e.target.value)}
                        placeholder="Followers"
                        className="h-9 px-3 rounded-lg bg-[#0B0D11] border border-white/[0.1] text-white placeholder:text-[#64748B] font-mono"
                      />
                    </div>
                    {liveContextRatios && (
                      <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11px] font-mono text-[#94A3B8]">
                        {liveContextRatios.viewsPerFollower !== null && (
                          <span className="text-teal-300">
                            Views/Followers: {liveContextRatios.viewsPerFollower}×
                          </span>
                        )}
                        {liveContextRatios.likesPerView !== null && (
                          <span>Likes/Views: {liveContextRatios.likesPerView}%</span>
                        )}
                        {liveContextRatios.sharesPerView !== null && (
                          <span className="text-amber-300">
                            Shares/Views: {liveContextRatios.sharesPerView}%
                          </span>
                        )}
                        {liveContextRatios.savesPerView !== null && (
                          <span>Saves/Views: {liveContextRatios.savesPerView}%</span>
                        )}
                        {liveContextRatios.commentsPerView !== null && (
                          <span>Comments/Views: {liveContextRatios.commentsPerView}%</span>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* 3-Column Pipeline Summary */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 pt-2 border-t border-white/[0.07]">
              <div className="space-y-2 pt-5">
                <h2 className="font-display text-base font-semibold text-white">
                  01. Browser DSP Measurement
                </h2>
                <p className="text-sm text-[#94A3B8] leading-relaxed">
                  Decodes video at 30 fps for RGB + histogram cut spikes (0.01 s), Web Audio autocorrelation BPM &amp; 4/4 beat grid, ±60 ms sync vs random baseline, and K-weighted LUFS.
                </p>
              </div>
              <div className="space-y-2 pt-5">
                <h2 className="font-display text-base font-semibold text-white">
                  02. Windowed AI Descriptions
                </h2>
                <p className="text-sm text-[#94A3B8] leading-relaxed">
                  Sends ≤10 s slices at 5+ fps along with your locked measured cut and beat timestamps. AI only identifies shots, lyrics, non-music sounds, and on-screen actions.
                </p>
              </div>
              <div className="space-y-2 pt-5">
                <h2 className="font-display text-base font-semibold text-white">
                  03. Provenance JSON Export
                </h2>
                <p className="text-sm text-[#94A3B8] leading-relaxed">
                  Every single exported field explicitly declares <code className="font-mono text-xs text-teal-300">&quot;source&quot;: &quot;measured&quot;</code> or <code className="font-mono text-xs text-amber-300">&quot;source&quot;: &quot;ai&quot;</code>.
                </p>
              </div>
            </div>

            {/* History */}
            <section id="history-section" className="space-y-3 pt-4 border-t border-white/[0.07]">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-medium text-[#E8ECF2]">History</h2>
                <span className="text-xs text-[#788296] font-mono tabular-nums">
                  {history.length} saved locally
                </span>
              </div>
              {history.length > 0 ? (
                <div className="divide-y divide-white/[0.06] border border-white/[0.08] rounded-xl bg-[#12151C] overflow-hidden">
                  {history.map((item) => (
                    <div
                      key={item.id}
                      onClick={() => handleOpenHistoryItem(item)}
                      className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-white/[0.03] transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#E8ECF2] truncate">
                          {item.title}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[#788296]">
                          <span className={item.measured ? 'text-teal-300' : 'text-amber-300'}>
                            {getRecordSourceLabel(item)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {formatDurationCompact(item.durationSec)}
                          </span>
                          {item.measured ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {item.measured.cuts.length} cuts
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {item.measured.bpm} BPM
                              </span>
                              {item.measured.loudness && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums text-teal-300">
                                    {item.measured.sync.onBeatPercent}% on-beat
                                  </span>
                                </>
                              )}
                            </>
                          ) : (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{item.youtubeEstimatedCuts?.length ?? 0} AI cuts</span>
                            </>
                          )}
                        </div>
                        {item.sourceUrl && (
                          <div className="mt-0.5 text-[11px] font-mono text-[#64748B] truncate">
                            {item.sourceUrl}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            exportProvenanceJson(item);
                          }}
                          aria-label={`Export JSON for ${item.title}`}
                          title="Export merged JSON"
                          className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#8B95A7] hover:text-amber-300 hover:bg-white/[0.06] cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => handleDeleteHistoryItem(e, item.id)}
                          aria-label={`Delete ${item.title}`}
                          className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#64748B] hover:text-red-300 hover:bg-white/[0.06] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                        <ChevronRight className="w-4 h-4 text-[#64748B]" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-[#788296] py-5">
                  Completed dissections are saved locally in your browser.
                </div>
              )}
            </section>
          </div>
        )}

        {/* Compare & Pattern Library View */}
        {!isMeasuring && !isYoutubeLoading && !isLocalDownloading && workspaceView === 'library' && (
          <CompareLibraryPanel
            history={history}
            onOpenRecord={handleOpenHistoryItem}
            onDeleteRecord={handleDeleteLibraryItem}
          />
        )}

        {/* Active Dissection / Case Study / Template Studio Workbench */}
        {!isMeasuring &&
          !isYoutubeLoading &&
          !isLocalDownloading &&
          record &&
          (workspaceView === 'studio' ||
            workspaceView === 'casestudy' ||
            workspaceView === 'template') && (
          <div className="space-y-6">
            {/* Header + Export JSON */}
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-white/[0.07]">
              <div className="min-w-0 space-y-1.5">
                <h1 className="font-display text-2xl sm:text-3xl font-semibold text-white tracking-tight truncate">
                  {record.title}
                </h1>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#94A3B8]">
                  <span className={record.measured ? 'text-teal-300 font-medium' : 'text-amber-300 font-medium'}>
                    {getRecordSourceLabel(record)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {formatDurationCompact(resolvedDuration || record.durationSec)}
                  </span>
                  {record.measured && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {record.measured.sampleFps} fps cuts
                      </span>
                    </>
                  )}
                  {record.ai && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        AI {record.ai.videoFps} fps ({record.ai.windowsProcessed} win)
                      </span>
                    </>
                  )}
                  {record.tokenUsage && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-teal-300" title={`Model: ${record.tokenUsage.model}`}>
                        {formatTokensCompact(record.tokenUsage.totalTokens)} tok ({formatUsd(record.tokenUsage.actualCostUsd)})
                      </span>
                    </>
                  )}
                  {record.verification && (
                    <>
                      <span aria-hidden="true">·</span>
                      <button
                        type="button"
                        onClick={() => {
                          setWorkspaceView('studio');
                          setActiveTab('checks');
                        }}
                        className={`font-mono cursor-pointer ${
                          record.verification.flaggedCount > 0 ? 'text-amber-300 hover:text-amber-200' : 'text-teal-300'
                        }`}
                      >
                        {record.verification.flaggedCount === 0
                          ? 'Checks OK'
                          : `${record.verification.flaggedCount} check flag${record.verification.flaggedCount > 1 ? 's' : ''}`}
                      </button>
                    </>
                  )}
                  {record.sourceUrl && (
                    <>
                      <span aria-hidden="true">·</span>
                      <a
                        href={record.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-amber-400 hover:text-amber-300"
                      >
                        Source
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </>
                  )}
                </div>
                {record.audioWarning && (
                  <div className="inline-flex items-center gap-2 text-xs text-amber-300 pt-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>{record.audioWarning}</span>
                  </div>
                )}
                {record.ai?.summary && (
                  <p className="text-sm text-[#94A3B8] max-w-3xl leading-relaxed pt-1">
                    {record.ai.summary}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const json = JSON.stringify(buildProvenanceJsonPayload(record), null, 2);
                      await navigator.clipboard.writeText(json);
                      setCopiedJson(true);
                      setTimeout(() => setCopiedJson(false), 1800);
                    } catch {
                      exportProvenanceJson(record);
                    }
                  }}
                  className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg bg-[#161B26] hover:bg-[#1E2534] border border-white/[0.1] text-[#E2E8F0] text-xs font-medium whitespace-nowrap cursor-pointer transition-colors"
                >
                  {copiedJson ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-teal-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy JSON
                    </>
                  )}
                </button>
                <div ref={exportMenuRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setShowExportMenu((v) => !v)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0B0D11] text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export
                    <ChevronDown className="w-3.5 h-3.5" />
                  </button>
                  {showExportMenu && (
                    <div className="absolute right-0 mt-2 w-64 rounded-xl bg-[#161B26] border border-white/[0.12] shadow-2xl py-1.5 z-50 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          exportForClaudeJson(record);
                          setShowExportMenu(false);
                        }}
                        className="w-full text-left px-4 py-2 text-amber-300 font-semibold hover:bg-white/[0.06] cursor-pointer border-b border-white/[0.07]"
                      >
                        Export for Claude (.json)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          exportJsonFull(record);
                          setShowExportMenu(false);
                        }}
                        className="w-full text-left px-4 py-2 text-[#E8ECF2] hover:bg-white/[0.06] cursor-pointer"
                      >
                        Unified JSON (v3)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          exportCaseStudyMarkdown(record);
                          setShowExportMenu(false);
                        }}
                        className="w-full text-left px-4 py-2 text-[#E8ECF2] hover:bg-white/[0.06] cursor-pointer"
                      >
                        Markdown Case Study (.md)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          exportBeatSheetCsv(record);
                          setShowExportMenu(false);
                        }}
                        className="w-full text-left px-4 py-2 text-[#E8ECF2] hover:bg-white/[0.06] cursor-pointer"
                      >
                        Beat Sheet (.csv)
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          setShowExportMenu(false);
                          const ok = await exportContactSheetPng(record, thumbnails);
                          if (!ok) {
                            setExportNotice('Contact sheet requires loaded video frames (upload or capture this video).');
                            setTimeout(() => setExportNotice(null), 3500);
                          }
                        }}
                        className="w-full text-left px-4 py-2 text-[#E8ECF2] hover:bg-white/[0.06] cursor-pointer"
                      >
                        Contact Sheet (.png)
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          setShowExportMenu(false);
                          const ok = await exportPalettePng(record);
                          if (!ok) {
                            setExportNotice('Palette strip requires measured colour stats (upload or capture this video).');
                            setTimeout(() => setExportNotice(null), 3500);
                          }
                        }}
                        className="w-full text-left px-4 py-2 text-[#E8ECF2] hover:bg-white/[0.06] cursor-pointer"
                      >
                        Palette Strip (.png)
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {exportNotice && (
              <div className="px-4 py-2.5 rounded-lg bg-white/[0.05] border border-white/[0.1] text-xs text-[#CBD5E1]">
                {exportNotice}
              </div>
            )}

            {/* Live AI Annotation Progress Strip (non-blocking — measured data already interactive!) */}
            {isAnnotating && (
              <div className="px-4 py-3 rounded-xl bg-[#12151C] border border-amber-500/30 flex items-center gap-3 text-xs text-amber-200">
                <Loader2 className="w-4 h-4 text-amber-400 animate-spin shrink-0" />
                <span>{annotateStatus}</span>
                <span className="ml-auto text-[#788296] hidden sm:inline">
                  Measured cuts &amp; beats are locked and ready to inspect
                </span>
              </div>
            )}
            {isVerifying && !isAnnotating && (
              <div className="px-4 py-3 rounded-xl bg-[#12151C] border border-amber-500/30 flex items-center gap-3 text-xs text-amber-200">
                <Loader2 className="w-4 h-4 text-amber-400 animate-spin shrink-0" />
                <span>{verifyStatus}</span>
              </div>
            )}
            {isGeneratingCaseStudy && !isAnnotating && !isVerifying && (
              <div className="px-4 py-3 rounded-xl bg-[#12151C] border border-teal-500/30 flex items-center gap-3 text-xs text-teal-200">
                <Loader2 className="w-4 h-4 text-teal-400 animate-spin shrink-0" />
                <span>{caseStudyStatus}</span>
              </div>
            )}
            {aiErrorMsg && (
              <div className="px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-start justify-between gap-4 text-xs text-amber-200">
                <span>{aiErrorMsg}</span>
                <button
                  type="button"
                  onClick={() => setAiErrorMsg(null)}
                  className="text-amber-300 hover:text-white shrink-0 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* Studio Sub-View Switcher (mobile friendly + instant switch) */}
            <div className="flex items-center gap-1 p-1 bg-[#12151C] rounded-lg border border-white/[0.08] w-fit max-w-full overflow-x-auto">
              {(
                [
                  { id: 'studio', label: 'Timeline & Breakdown' },
                  { id: 'casestudy', label: 'Case Study' },
                  { id: 'template', label: 'Template & Beat Sheet' },
                ] as const
              ).map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setWorkspaceView(v.id)}
                  className={`px-3.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    workspaceView === v.id
                      ? 'bg-white/[0.12] text-white'
                      : 'text-[#94A3B8] hover:text-white'
                  }`}
                >
                  {v.label}
                </button>
              ))}
            </div>

            {workspaceView === 'casestudy' && (
              <CaseStudyPanel
                record={record}
                isGenerating={isGeneratingCaseStudy}
                onGenerate={() => void handleGenerateCaseStudy()}
                onSeek={(t, autoplay) => {
                  setWorkspaceView('studio');
                  handleSeek(t, autoplay);
                }}
              />
            )}

            {workspaceView === 'template' && (
              <TemplatePanel
                record={record}
                isGenerating={isGeneratingCaseStudy}
                onGenerateCaseStudy={() => void handleGenerateCaseStudy()}
                onTemplateChange={handleTemplateChange}
              />
            )}

            {workspaceView === 'studio' && (
              <>
            {/* Player + Active Cut Inspector */}
            <VideoStage
              record={record}
              cuts={unifiedCuts}
              localObjectUrl={localObjectUrl}
              currentTime={currentTime}
              onTimeUpdate={setCurrentTime}
              seekRequest={seekRequest}
              activeCut={activeCut}
              thumbnails={thumbnails}
              onSelectCut={handleSelectCut}
              onDurationResolved={setResolvedDuration}
            />

            {/* 4-Column Measured Summary Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 border border-white/[0.08] rounded-xl bg-[#12151C] divide-x divide-y lg:divide-y-0 divide-white/[0.07]">
              <div className="px-5 py-4">
                <div className="text-xs text-[#788296]">
                  {record.measured ? 'Measured BPM' : 'AI Estimated BPM'}
                </div>
                <div className="mt-1 font-mono tabular-nums text-2xl font-semibold text-white">
                  {record.measured
                    ? `${record.measured.bpm.toFixed(1)}`
                    : record.youtubeEstimatedBpm
                    ? `~${record.youtubeEstimatedBpm}`
                    : '—'}
                </div>
                <div className="mt-0.5 text-xs text-[#8B95A7] font-mono tabular-nums">
                  {record.measured
                    ? `${record.measured.beatGrid.filter((b) => b.isBarStart).length} bars (4/4)`
                    : 'source: ai'}
                </div>
              </div>
              <div className="px-5 py-4">
                <div className="text-xs text-[#788296]">
                  {record.measured ? 'Measured Cuts' : 'AI Cuts'}
                </div>
                <div className="mt-1 font-mono tabular-nums text-2xl font-semibold text-white">
                  {unifiedCuts.length}
                </div>
                <div className="mt-0.5 text-xs text-[#8B95A7] font-mono tabular-nums">
                  {activeCut?.offsetMs !== null && activeCut?.offsetMs !== undefined
                    ? `Active offset: ${formatOffsetMs(activeCut.offsetMs)}`
                    : record.measured
                    ? `Sensitivity ${record.measured.cutSensitivity.toFixed(2)}`
                    : 'source: ai'}
                </div>
              </div>
              <div className={`px-5 py-4 ${!record.measured ? 'opacity-50' : ''}`}>
                <div className="text-xs text-[#788296]">On-Beat (≤60 ms) vs Random</div>
                <div
                  className={`mt-1 tabular-nums font-semibold ${
                    record.measured
                      ? 'font-mono text-2xl text-teal-300'
                      : 'text-sm text-[#64748B] font-normal leading-snug'
                  }`}
                >
                  {record.measured
                    ? `${record.measured.sync.onBeatPercent.toFixed(1)}%`
                    : 'not measured, capture or upload to measure'}
                </div>
                <div className="mt-0.5 text-xs text-[#8B95A7] font-mono tabular-nums">
                  {record.measured
                    ? `Random: ${record.measured.sync.randomBaselinePercent.toFixed(1)}% (${record.measured.sync.deltaVsRandomPercent >= 0 ? '+' : ''}${record.measured.sync.deltaVsRandomPercent.toFixed(1)}%)`
                    : 'AI only (link)'}
                </div>
              </div>
              <div className={`px-5 py-4 ${!record.measured ? 'opacity-50' : ''}`}>
                <div className="text-xs text-[#788296]">Rough Loudness / Peak</div>
                <div
                  className={`mt-1 tabular-nums font-semibold ${
                    record.measured?.loudness
                      ? 'font-mono text-2xl text-white'
                      : 'text-sm text-[#64748B] font-normal leading-snug'
                  }`}
                >
                  {record.measured?.loudness
                    ? `${record.measured.loudness.integratedLufs.toFixed(1)} LUFS`
                    : record.measured
                    ? 'No audio track'
                    : 'not measured, capture or upload to measure'}
                </div>
                <div className="mt-0.5 text-xs text-[#8B95A7] font-mono tabular-nums">
                  {record.measured?.loudness
                    ? `Peak ${record.measured.loudness.peakDbfs.toFixed(1)} dBFS`
                    : record.measured
                    ? 'Tick Share tab audio to measure'
                    : 'AI only (link)'}
                </div>
              </div>
            </div>

            {/* 7-Row Aligned Sync Timeline */}
            <SyncTimeline
              record={record}
              cuts={unifiedCuts}
              currentTime={currentTime}
              resolvedDuration={resolvedDuration}
              activeCut={activeCut}
              onSeek={handleSeek}
              onSelectCut={handleSelectCut}
            />

            {/* Breakdown Tabs */}
            <section id="breakdown-section" className="space-y-5 pt-2">
              <div className="flex items-center gap-1 p-1 bg-[#12151C] rounded-lg border border-white/[0.08] w-fit max-w-full overflow-x-auto">
                {(
                  [
                    { id: 'shots', label: 'Shot List' },
                    { id: 'audio', label: 'Beats, Sync & LUFS' },
                    { id: 'layers', label: 'Lyrics, SFX, Actions & Text' },
                    {
                      id: 'checks',
                      label:
                        record.verification && record.verification.flaggedCount > 0
                          ? `Checks (${record.verification.flaggedCount})`
                          : 'Checks',
                    },
                    { id: 'recipe', label: 'Recipe' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`px-4 py-2 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      activeTab === tab.id
                        ? 'bg-amber-500 text-[#0B0D11]'
                        : 'text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {activeTab === 'shots' && (
                <ShotListPanel
                  record={record}
                  cuts={unifiedCuts}
                  activeCut={activeCut}
                  thumbnails={thumbnails}
                  sensitivity={sensitivity}
                  canAdjustSensitivity={Boolean(record.measured?.frameDiffs?.length)}
                  onSensitivityChange={handleLiveSensitivityChange}
                  onSelectCut={handleSelectCut}
                />
              )}
              {activeTab === 'audio' && (
                <AudioLoudnessPanel
                  record={record}
                  onBpmChange={handleLiveBpmChange}
                  onPhaseChange={handleLivePhaseChange}
                  onSeek={handleSeek}
                  onStartCapture={() => {
                    setInputMode('capture');
                    setWorkspaceView('input');
                    if (record.sourceUrl) setUrlInput(record.sourceUrl);
                  }}
                  onStartUpload={() => {
                    setInputMode('upload');
                    setWorkspaceView('input');
                  }}
                />
              )}
              {activeTab === 'layers' && (
                <LayersPanel record={record} onSeek={handleSeek} />
              )}
              {activeTab === 'checks' && (
                <ChecksPanel
                  record={record}
                  isVerifying={isVerifying}
                  onRunVerify={() => void handleRunVerifier()}
                  onSeek={handleSeek}
                />
              )}
              {activeTab === 'recipe' && <RecipePanel record={record} />}
            </section>
              </>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
