import type { ModelTier } from '../utils/models';

export type { ModelTier };
export type ProvenanceSource = 'measured' | 'ai';
export type ConfidenceLevel = 'high' | 'med' | 'low';
export type RecordOrigin = 'upload' | 'tab_capture' | 'local_download' | 'link';
export type RecordSourceLabel =
  | 'measured (upload)'
  | 'measured (tab capture)'
  | 'measured (local download)'
  | 'AI only (link)';

export interface ReelContext {
  platform?: string;
  creator?: string;
  views?: number | null;
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
  saves?: number | null;
  followerCount?: number | null;
  postDate?: string;
  niche?: string;
}

export interface ContextRatios {
  likesPerView: number | null;
  sharesPerView: number | null;
  savesPerView: number | null;
  commentsPerView: number | null;
  viewsPerFollower: number | null;
  engagementRate: number | null;
  performanceLabel: string;
  source: 'measured';
  confidence: ConfidenceLevel;
}

export interface ShotColourStats {
  cutIndex: number;
  palette: string[]; // 5 dominant hex swatches
  brightness: number; // 0..100
  contrast: number; // 0..100
  saturation: number; // 0..100
  warmCool: number; // -100 (cool) .. +100 (warm)
  blackLevel: number; // 0..255 (2nd percentile)
  whiteLevel: number; // 0..255 (98th percentile)
  histogram: number[]; // 16 luminance bins (0..1 normalized)
  source: 'measured';
  confidence: ConfidenceLevel;
}

export interface ReelColourSummary {
  paletteStrip: string[]; // 12 reel-wide hex swatches
  avgBrightness: number;
  avgContrast: number;
  avgSaturation: number;
  avgWarmCool: number;
  lutSummary: {
    shadows: string;
    highlights: string;
    contrastStyle: string;
    saturationStyle: string;
    temperature: string;
    description: string;
  };
  source: 'measured';
  confidence: ConfidenceLevel;
}

export interface MeasuredCut {
  index: number;
  timestampSec: number; // rounded to 0.01s
  endSec: number; // rounded to 0.01s
  durationSec: number;
  diffScore: number;
  nearestBeatSec: number | null;
  offsetMs: number | null; // signed (cut - beat) in ms
  nearestBarSec: number | null;
  barOffsetMs: number | null; // signed (cut - barStart) in ms
  onBeat: boolean; // true strictly iff |offsetMs| <= 60
  actionPeakSec: number; // impact frame timestamp within this shot
  actionPeakMotion: number; // 0..1 normalized motion spike
  actionPeakOffsetMs: number | null;
  actionPeakBarOffsetMs: number | null;
  actionPeakOnBeat: boolean;
  source: 'measured';
  confidence: ConfidenceLevel;
}

export interface MeasuredBeat {
  index: number;
  timeSec: number; // rounded to 0.01s
  bar: number; // 1-based bar number (4 beats per bar)
  beatInBar: 1 | 2 | 3 | 4;
  isBarStart: boolean;
  isDownbeat: boolean;
  source: 'measured';
  confidence: ConfidenceLevel;
}

export interface MeasuredTimePoint {
  timeSec: number;
  value: number;
}

export interface MeasuredRange {
  startSec: number;
  endSec: number;
  kind: string;
  strength?: number;
  source: 'measured';
  confidence: ConfidenceLevel;
}

export interface MeasuredSyncStats {
  toleranceMs: 60;
  totalCuts: number;
  onBeatCount: number;
  onBeatPercent: number;
  randomBaselinePercent: number;
  deltaVsRandomPercent: number;
  meanAbsOffsetMs: number;
  actionPeakTotal: number;
  actionPeakOnBeatCount: number;
  actionPeakOnBeatPercent: number;
  source: 'measured';
  confidence: ConfidenceLevel;
}

export interface MeasuredLoudness {
  integratedLufs: number;
  shortTermMaxLufs: number;
  peakDbfs: number;
  peakLinear: number;
  crestFactorDb: number;
  voiceVsMusicRatio: number | null; // 0..1 share of vocal-band (300-3400Hz) energy
  voiceVsMusicLabel: string;
  source: 'measured';
  confidence: ConfidenceLevel;
}

export interface FrameDiffPoint {
  timeSec: number;
  diff: number;
}

export interface MeasurementBundle {
  source: 'measured';
  confidence: ConfidenceLevel;
  durationSec: number;
  sampleFps: number;
  cutSensitivity: number;
  cuts: MeasuredCut[];
  cutsPerSecondCurve: MeasuredTimePoint[];
  motionEnergyCurve: MeasuredTimePoint[];
  speedRamps: MeasuredRange[];
  flashes: Array<{ timeSec: number; intensity: number; source: 'measured'; confidence: ConfidenceLevel }>;
  zooms: Array<{ timeSec: number; direction: 'in' | 'out'; strength: number; source: 'measured'; confidence: ConfidenceLevel }>;
  bpm: number;
  beatPhaseSec: number;
  beatGrid: MeasuredBeat[];
  onsets: Array<{ timeSec: number; strength: number; source: 'measured'; confidence: ConfidenceLevel }>;
  energyCurve: MeasuredTimePoint[];
  drops: Array<{ timeSec: number; strength: number; source: 'measured'; confidence: ConfidenceLevel }>;
  risers: MeasuredRange[];
  silenceGaps: MeasuredRange[];
  sync: MeasuredSyncStats;
  loudness: MeasuredLoudness | null;
  colourByShot: ShotColourStats[];
  reelColour: ReelColourSummary | null;
  loopCheck: {
    firstFrameDataUrl?: string;
    lastFrameDataUrl?: string;
    similarityPercent: number | null;
    source: 'measured';
    confidence: ConfidenceLevel;
  } | null;
  waveformPeaks: number[];
  onsetEnvelope: number[];
  frameDiffs?: FrameDiffPoint[];
}

export interface AiSongInfo {
  title: string; // "unidentified" if unsure
  artist: string; // "unidentified" if unsure
  hasVocals: boolean | null;
  genre: string;
  mood: string;
  source: 'ai';
  confidence: ConfidenceLevel;
}

export interface AiVoiceInfo {
  hasVoice: boolean;
  spokenLines: Array<{ startSec: number; endSec: number; text: string }>;
  tone: string;
  delivery: string;
  placement: string;
  source: 'ai';
  confidence: ConfidenceLevel;
}

export interface AiCutDescription {
  cutIndex: number;
  content: string;
  shotType: string;
  angle: string;
  cameraMovement: string;
  action: string;
  bodyInFrame: string;
  depthOfField: string;
  lightingSetup: string;
  composition: string;
  transition: string;
  transitionWhy: string;
  visualDescription: string;
  audioTrigger: string;
  source: 'ai';
  confidence: ConfidenceLevel;
}

export interface AiLyricPhrase {
  startSec: number;
  endSec: number;
  text: string;
  speaker: string;
  onScreenDuring: string;
  actsOutLyrics: boolean | null;
  source: 'ai';
  confidence: ConfidenceLevel;
}

export interface AiNonMusicSound {
  timestampSec: number;
  soundType: string;
  description: string;
  levelVsMusic: 'above' | 'level' | 'under' | 'not audible';
  source: 'ai';
  confidence: ConfidenceLevel;
}

export interface AiOnScreenAction {
  timestampSec: number;
  action: string;
  description: string;
  source: 'ai';
  confidence: ConfidenceLevel;
}

export interface AiOnScreenText {
  exactWords: string;
  fontStyle: string;
  size: string;
  color: string;
  position: string;
  startSec: number;
  endSec: number;
  animation: string;
  source: 'ai';
  confidence: ConfidenceLevel;
}

export interface EmotionCurvePoint {
  second: number;
  curiosity: number;
  satisfaction: number;
  surprise: number;
  humor: number;
  awe: number;
  source: 'ai';
  confidence: ConfidenceLevel;
}

export interface AiAnnotationBundle {
  source: 'ai';
  confidence: ConfidenceLevel;
  model: string;
  videoFps: number;
  windowSec: number;
  windowsProcessed: number;
  summary: string;
  genre: string;
  overallStyle: string;
  musicMood: string;
  musicalKey: string;
  /** Rough AI feel only — never replaces measured BPM; used by verifier to flag contradictions. */
  aiEstimatedBpm?: number | null;
  instruments: string[];
  song: AiSongInfo;
  voice: AiVoiceInfo;
  cutDescriptions: AiCutDescription[];
  lyricPhrases: AiLyricPhrase[];
  nonMusicSounds: AiNonMusicSound[];
  onScreenActions: AiOnScreenAction[];
  onScreenText: AiOnScreenText[];
  emotionCurve: EmotionCurvePoint[];
  replicationRecipe: {
    editingRules: string[];
    colorAndLook: string;
    audioMixNotes: string;
    suggestedWorkflow: string;
  };
}

export interface CaseStudyEvidenceItem {
  rank: number;
  reason: string;
  timestampSec: number;
  seenOrHeard: string;
  measuredNumber: string;
  source: 'ai';
  confidence: ConfidenceLevel;
}

export interface CaseStudyBundle {
  source: 'ai';
  confidence: ConfidenceLevel;
  generatedAt: string;
  hook: {
    windowLabel: string;
    whatGrabs: string;
    trigger: string;
    whyStopScrolling: string;
    evidence: string;
    confidence: ConfidenceLevel;
  };
  retention: Array<{
    timeSec: number;
    dropOffRisk: 'low' | 'med' | 'high';
    deviceUsed: string;
    evidence: string;
    confidence: ConfidenceLevel;
  }>;
  structure: {
    sections: Array<{ label: string; startSec: number; endSec: number; purpose: string }>;
    midpointTurn: string;
    payoffRevealTime: string;
    ending: string;
    loopAssessment: string;
    confidence: ConfidenceLevel;
  };
  soundStrategy: {
    musicRole: 'clock' | 'backing' | 'hybrid';
    foleyAsPercussion: string;
    lyricsMapToPicture: string;
    evidence: string;
    confidence: ConfidenceLevel;
  };
  lookStrategy: {
    saturatedVsNeutral: string;
    gradeFit: string;
    evidence: string;
    confidence: ConfidenceLevel;
  };
  whyItWorked: CaseStudyEvidenceItem[];
  weaknessesAndImitatorMistakes: string[];
  shareAndCommentTriggers: string[];
}

export interface TemplateBeatSlot {
  second: number;
  timeLabel: string;
  beatBar: string;
  barNumber?: number;
  lyricPhrase: string;
  actionType: string;
  shotType: string;
  text: string;
  sound: string;
  adaptedContent?: string;
}

export interface TemplateRule {
  rule: string;
  evidence: string;
  confidence: ConfidenceLevel;
}

export interface TemplateBundle {
  source: 'ai';
  confidence: ConfidenceLevel;
  barBased?: boolean;
  beatSheet: TemplateBeatSlot[];
  rules: TemplateRule[];
  adaptedForNiche?: string;
}

export interface TokenUsageCall {
  step: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
}

export interface TokenUsageSummary {
  tier: ModelTier;
  model: string;
  calls: TokenUsageCall[];
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd?: number;
  actualCostUsd: number;
}

export interface VerificationCheckFlag {
  id: string;
  severity: 'high' | 'med' | 'low';
  category: 'bpm' | 'vocals' | 'sync' | 'timing' | 'honesty' | 'evidence' | 'other';
  title: string;
  aiClaim: string;
  measuredTruth: string;
  timestampSec: number | null;
  resolution: string;
  source: 'measured' | 'ai';
  confidence: ConfidenceLevel;
}

export interface VerificationBundle {
  source: 'ai';
  confidence: ConfidenceLevel;
  checkedAt: string;
  passedCount: number;
  flaggedCount: number;
  summary: string;
  flags: VerificationCheckFlag[];
}

export interface DissectionRecord {
  id: string;
  createdAt: string;
  sourceType: 'upload' | 'youtube';
  origin?: RecordOrigin;
  sourceLabel?: RecordSourceLabel;
  fileName?: string;
  mimeType?: string;
  sourceUrl?: string;
  videoId?: string;
  channelName?: string;
  title: string;
  durationSec: number;
  context?: ReelContext;
  contextRatios?: ContextRatios;
  measured: MeasurementBundle | null;
  ai: AiAnnotationBundle | null;
  caseStudy?: CaseStudyBundle | null;
  template?: TemplateBundle | null;
  verification?: VerificationBundle | null;
  modelTier?: ModelTier;
  modelUsed?: string;
  tokenUsage?: TokenUsageSummary;
  audioFirstCompleted?: boolean;
  /** For link-only YouTube analyses where sync/offset/LUFS are NOT measured */
  youtubeEstimatedCuts?: Array<{
    index: number;
    timestampSec: number;
    endSec: number;
    shotType: string;
    cameraMovement: string;
    transition: string;
    visualDescription: string;
    audioTrigger: string;
    onBeat: boolean | null;
    source: 'ai';
    confidence?: ConfidenceLevel;
  }>;
  youtubeEstimatedBpm?: number;
  audioWarning?: string;
  /** Snapshot of the merged provenance JSON saved with History entries */
  mergedJson?: Record<string, unknown>;
}

export interface TimelineAlignmentLine {
  timeSec: number;
  offsetMs: number;
  rows: Array<'cuts' | 'beats' | 'lyrics' | 'sounds' | 'actions' | 'text'>;
  label: string;
}

export interface FrameThumbnailMap {
  [cutIndex: number]: string;
}
