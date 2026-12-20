import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';
const MAX_WINDOW_SEC = 10;

type ModelTier = 'accurate' | 'best' | 'cheap';

interface ServerModelOption {
  tier: ModelTier;
  modelId: string;
  inputUsdPer1M: number;
  outputUsdPer1M: number;
}

const SERVER_MODELS: Record<ModelTier, ServerModelOption> = {
  accurate: {
    tier: 'accurate',
    modelId: 'gemini-helium',
    inputUsdPer1M: 0.30,
    outputUsdPer1M: 2.50,
  },
  best: {
    tier: 'best',
    modelId: 'gemini-4-neon',
    inputUsdPer1M: 1.25,
    outputUsdPer1M: 10.00,
  },
  cheap: {
    tier: 'cheap',
    modelId: 'gemini-3.5-flash-lite',
    inputUsdPer1M: 0.10,
    outputUsdPer1M: 0.40,
  },
};

function resolveServerModel(tierOrId?: unknown): ServerModelOption {
  const key = String(tierOrId ?? '').toLowerCase().trim();
  if (key === 'accurate' || key === 'best' || key === 'cheap') {
    return SERVER_MODELS[key];
  }
  const byId = Object.values(SERVER_MODELS).find((m) => m.modelId.toLowerCase() === key);
  if (byId) return byId;
  return SERVER_MODELS.accurate;
}

function calcCostUsd(opt: ServerModelOption, inputTokens: number, outputTokens: number): number {
  const cost =
    (Math.max(0, inputTokens) / 1_000_000) * opt.inputUsdPer1M +
    (Math.max(0, outputTokens) / 1_000_000) * opt.outputUsdPer1M;
  return Math.round(cost * 100000) / 100000;
}

interface UsageCallEntry {
  step: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
}

function extractInteractionUsage(interaction: unknown): {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
} {
  const obj = interaction as { usage?: Record<string, unknown>; usage_metadata?: Record<string, unknown> } | null;
  const u = (obj?.usage ?? obj?.usage_metadata ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
  };
  const inputTokens =
    num(u.total_input_tokens) ||
    num(u.input_tokens) ||
    num(u.prompt_token_count) ||
    num(u.promptTokenCount);
  const thoughtTokens = num(u.total_thought_tokens) || num(u.thought_tokens) || num(u.thoughtsTokenCount);
  const outputTokensRaw =
    num(u.total_output_tokens) ||
    num(u.output_tokens) ||
    num(u.candidates_token_count) ||
    num(u.candidatesTokenCount);
  const outputTokens = outputTokensRaw + thoughtTokens;
  const totalTokens =
    num(u.total_tokens) ||
    num(u.totalTokenCount) ||
    inputTokens + outputTokens;
  return { inputTokens, outputTokens, totalTokens: Math.max(totalTokens, inputTokens + outputTokens) };
}

function buildUsageSummary(tier: ModelTier, model: string, calls: UsageCallEntry[]) {
  const inputTokens = calls.reduce((s, c) => s + c.inputTokens, 0);
  const outputTokens = calls.reduce((s, c) => s + c.outputTokens, 0);
  const totalTokens = calls.reduce((s, c) => s + c.totalTokens, 0);
  const actualCostUsd = Math.round(calls.reduce((s, c) => s + c.costUsd, 0) * 100000) / 100000;
  return {
    tier,
    model,
    calls,
    inputTokens,
    outputTokens,
    totalTokens,
    actualCostUsd,
  };
}

const SYSTEM_HONESTY_RULE =
  'Never guess. If not clearly visible or audible, return "not visible" / "not audible" / "unidentified". Give a confidence (high/med/low) for every field. Never set or modify onBeat, offsetMs, barOffsetMs, or measured timestamps. Output strictly valid JSON matching the schema.';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('MISSING_API_KEY');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

type ConfidenceLevel = 'high' | 'med' | 'low';
function normConf(v: unknown, fallback: ConfidenceLevel = 'med'): ConfidenceLevel {
  const s = String(v ?? '').toLowerCase();
  if (s === 'high' || s === 'med' || s === 'low') return s;
  return fallback;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

const CONF_SCHEMA = { type: 'string', enum: ['high', 'med', 'low'] };

const SONG_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Exact song title or "unidentified" if unsure.' },
    artist: { type: 'string', description: 'Exact artist or "unidentified" if unsure.' },
    hasVocals: { type: 'boolean' },
    genre: { type: 'string' },
    mood: { type: 'string' },
    confidence: CONF_SCHEMA,
  },
  required: ['title', 'artist', 'hasVocals', 'genre', 'mood', 'confidence'],
};

const VOICE_SCHEMA = {
  type: 'object',
  properties: {
    hasVoice: { type: 'boolean' },
    spokenLines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          startSec: { type: 'number' },
          endSec: { type: 'number' },
          text: { type: 'string' },
        },
        required: ['startSec', 'endSec', 'text'],
      },
    },
    tone: { type: 'string' },
    delivery: { type: 'string' },
    placement: { type: 'string' },
    confidence: CONF_SCHEMA,
  },
  required: ['hasVoice', 'spokenLines', 'tone', 'delivery', 'placement', 'confidence'],
};

const AUDIO_FIRST_SCHEMA = {
  type: 'object',
  properties: {
    confidence: CONF_SCHEMA,
    song: SONG_SCHEMA,
    voice: VOICE_SCHEMA,
    estimatedBpm: { type: 'number', description: 'Rough perceived tempo feel only (0 if no steady beat). Never overrides measured BPM.' },
    musicalKey: { type: 'string' },
    musicMood: { type: 'string' },
    instruments: { type: 'array', items: { type: 'string' } },
    lyricPhrases: {
      type: 'array',
      description: 'Every clearly audible sung or rapped lyric phrase with start/end time. Return [] if none.',
      items: {
        type: 'object',
        properties: {
          startSec: { type: 'number' },
          endSec: { type: 'number' },
          speaker: { type: 'string' },
          text: { type: 'string' },
          confidence: CONF_SCHEMA,
        },
        required: ['startSec', 'endSec', 'speaker', 'text', 'confidence'],
      },
    },
    nonMusicSounds: {
      type: 'array',
      description: 'Every non-music foley/SFX/impact sound with timestamp and level vs music. Return [] if none.',
      items: {
        type: 'object',
        properties: {
          timestampSec: { type: 'number' },
          soundType: { type: 'string' },
          description: { type: 'string' },
          levelVsMusic: { type: 'string', enum: ['above', 'level', 'under', 'not audible'] },
          confidence: CONF_SCHEMA,
        },
        required: ['timestampSec', 'soundType', 'description', 'levelVsMusic', 'confidence'],
      },
    },
    audioMixNotes: { type: 'string' },
  },
  required: ['confidence', 'song', 'voice', 'estimatedBpm', 'musicalKey', 'musicMood', 'instruments', 'lyricPhrases', 'nonMusicSounds', 'audioMixNotes'],
};

const WINDOW_ANNOTATION_SCHEMA = {
  type: 'object',
  properties: {
    confidence: CONF_SCHEMA,
    summary: { type: 'string' },
    genre: { type: 'string' },
    overallStyle: { type: 'string' },
    musicMood: { type: 'string' },
    musicalKey: { type: 'string' },
    estimatedBpm: { type: 'number', description: 'Rough perceived tempo feel only. Never replaces measured BPM.' },
    instruments: { type: 'array', items: { type: 'string' } },
    song: SONG_SCHEMA,
    voice: VOICE_SCHEMA,
    cutDescriptions: {
      type: 'array',
      description: 'Descriptions ONLY for each measured cut index provided. Never include onBeat, offsetMs, or barOffsetMs.',
      items: {
        type: 'object',
        properties: {
          cutIndex: { type: 'integer' },
          content: { type: 'string' },
          shotType: { type: 'string' },
          angle: { type: 'string' },
          cameraMovement: { type: 'string' },
          action: { type: 'string' },
          bodyInFrame: { type: 'string', description: 'Hands, face, body parts visible, or "not visible".' },
          depthOfField: { type: 'string' },
          lightingSetup: { type: 'string', description: 'Key direction, hard/soft, practicals, or "not visible".' },
          composition: { type: 'string', description: 'Center lane, rule of thirds, negative space, or "not visible".' },
          transition: { type: 'string' },
          transitionWhy: { type: 'string' },
          visualDescription: { type: 'string' },
          audioTrigger: { type: 'string', description: 'Audible cue around this cut (do NOT claim on-beat/off-beat).' },
          confidence: CONF_SCHEMA,
        },
        required: [
          'cutIndex',
          'content',
          'shotType',
          'angle',
          'cameraMovement',
          'action',
          'bodyInFrame',
          'depthOfField',
          'lightingSetup',
          'composition',
          'transition',
          'transitionWhy',
          'visualDescription',
          'audioTrigger',
          'confidence',
        ],
      },
    },
    lyricPhrases: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          startSec: { type: 'number' },
          endSec: { type: 'number' },
          speaker: { type: 'string' },
          text: { type: 'string' },
          onScreenDuring: { type: 'string' },
          actsOutLyrics: { type: 'boolean' },
          confidence: CONF_SCHEMA,
        },
        required: ['startSec', 'endSec', 'speaker', 'text', 'onScreenDuring', 'actsOutLyrics', 'confidence'],
      },
    },
    nonMusicSounds: {
      type: 'array',
      description: 'Return [] if none are audible.',
      items: {
        type: 'object',
        properties: {
          timestampSec: { type: 'number' },
          soundType: { type: 'string' },
          description: { type: 'string' },
          levelVsMusic: { type: 'string', enum: ['above', 'level', 'under', 'not audible'] },
          confidence: CONF_SCHEMA,
        },
        required: ['timestampSec', 'soundType', 'description', 'levelVsMusic', 'confidence'],
      },
    },
    onScreenActions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          timestampSec: { type: 'number' },
          action: { type: 'string' },
          description: { type: 'string' },
          confidence: CONF_SCHEMA,
        },
        required: ['timestampSec', 'action', 'description', 'confidence'],
      },
    },
    onScreenText: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          exactWords: { type: 'string' },
          fontStyle: { type: 'string' },
          size: { type: 'string' },
          color: { type: 'string' },
          position: { type: 'string' },
          startSec: { type: 'number' },
          endSec: { type: 'number' },
          animation: { type: 'string' },
          confidence: CONF_SCHEMA,
        },
        required: ['exactWords', 'fontStyle', 'size', 'color', 'position', 'startSec', 'endSec', 'animation', 'confidence'],
      },
    },
    emotionCurve: {
      type: 'array',
      description: '0-10 score per integer second in this window.',
      items: {
        type: 'object',
        properties: {
          second: { type: 'integer' },
          curiosity: { type: 'number' },
          satisfaction: { type: 'number' },
          surprise: { type: 'number' },
          humor: { type: 'number' },
          awe: { type: 'number' },
          confidence: CONF_SCHEMA,
        },
        required: ['second', 'curiosity', 'satisfaction', 'surprise', 'humor', 'awe', 'confidence'],
      },
    },
    editingRules: { type: 'array', items: { type: 'string' } },
    colorAndLook: { type: 'string' },
    audioMixNotes: { type: 'string' },
    suggestedWorkflow: { type: 'string' },
  },
  required: [
    'confidence',
    'summary',
    'genre',
    'overallStyle',
    'musicMood',
    'musicalKey',
    'song',
    'voice',
    'cutDescriptions',
    'lyricPhrases',
    'nonMusicSounds',
    'onScreenActions',
    'onScreenText',
    'emotionCurve',
  ],
};

const YOUTUBE_LINK_SCHEMA = {
  type: 'object',
  properties: {
    confidence: CONF_SCHEMA,
    title: { type: 'string' },
    summary: { type: 'string' },
    durationSeconds: { type: 'number' },
    genre: { type: 'string' },
    overallStyle: { type: 'string' },
    musicMood: { type: 'string' },
    musicalKey: { type: 'string' },
    estimatedBpm: { type: 'number' },
    instruments: { type: 'array', items: { type: 'string' } },
    song: SONG_SCHEMA,
    voice: VOICE_SCHEMA,
    cuts: {
      type: 'array',
      description: 'Observed shot cuts without onBeat or offsetMs.',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          timestampSec: { type: 'number' },
          endSec: { type: 'number' },
          content: { type: 'string' },
          shotType: { type: 'string' },
          angle: { type: 'string' },
          cameraMovement: { type: 'string' },
          action: { type: 'string' },
          bodyInFrame: { type: 'string' },
          depthOfField: { type: 'string' },
          lightingSetup: { type: 'string' },
          composition: { type: 'string' },
          transition: { type: 'string' },
          transitionWhy: { type: 'string' },
          visualDescription: { type: 'string' },
          audioTrigger: { type: 'string' },
          confidence: CONF_SCHEMA,
        },
        required: [
          'index',
          'timestampSec',
          'endSec',
          'shotType',
          'cameraMovement',
          'transition',
          'visualDescription',
          'audioTrigger',
          'confidence',
        ],
      },
    },
    lyricPhrases: WINDOW_ANNOTATION_SCHEMA.properties.lyricPhrases,
    nonMusicSounds: WINDOW_ANNOTATION_SCHEMA.properties.nonMusicSounds,
    onScreenActions: WINDOW_ANNOTATION_SCHEMA.properties.onScreenActions,
    onScreenText: WINDOW_ANNOTATION_SCHEMA.properties.onScreenText,
    emotionCurve: WINDOW_ANNOTATION_SCHEMA.properties.emotionCurve,
    editingRules: { type: 'array', items: { type: 'string' } },
    colorAndLook: { type: 'string' },
    audioMixNotes: { type: 'string' },
    suggestedWorkflow: { type: 'string' },
  },
  required: [
    'confidence',
    'title',
    'summary',
    'durationSeconds',
    'song',
    'voice',
    'cuts',
    'lyricPhrases',
    'nonMusicSounds',
    'onScreenActions',
    'onScreenText',
    'emotionCurve',
  ],
};

const VERIFIER_SCHEMA = {
  type: 'object',
  properties: {
    confidence: CONF_SCHEMA,
    summary: { type: 'string' },
    passedCount: { type: 'integer' },
    flags: {
      type: 'array',
      description: 'Contradictions between AI output and measured DSP data (or internal AI contradictions). Return [] if none.',
      items: {
        type: 'object',
        properties: {
          severity: { type: 'string', enum: ['high', 'med', 'low'] },
          category: { type: 'string', enum: ['bpm', 'vocals', 'sync', 'timing', 'honesty', 'evidence', 'other'] },
          title: { type: 'string' },
          aiClaim: { type: 'string' },
          measuredTruth: { type: 'string' },
          timestampSec: { type: 'number', description: 'Use -1 if reel-wide.' },
          resolution: { type: 'string' },
          confidence: CONF_SCHEMA,
        },
        required: ['severity', 'category', 'title', 'aiClaim', 'measuredTruth', 'timestampSec', 'resolution', 'confidence'],
      },
    },
  },
  required: ['confidence', 'summary', 'passedCount', 'flags'],
};

const CASE_STUDY_AND_TEMPLATE_SCHEMA = {
  type: 'object',
  properties: {
    caseStudy: {
      type: 'object',
      properties: {
        confidence: CONF_SCHEMA,
        hook: {
          type: 'object',
          properties: {
            windowLabel: { type: 'string' },
            whatGrabs: { type: 'string' },
            trigger: { type: 'string' },
            whyStopScrolling: { type: 'string' },
            evidence: { type: 'string' },
            confidence: CONF_SCHEMA,
          },
          required: ['windowLabel', 'whatGrabs', 'trigger', 'whyStopScrolling', 'evidence', 'confidence'],
        },
        retention: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              timeSec: { type: 'number' },
              dropOffRisk: { type: 'string', enum: ['low', 'med', 'high'] },
              deviceUsed: { type: 'string' },
              evidence: { type: 'string' },
              confidence: CONF_SCHEMA,
            },
            required: ['timeSec', 'dropOffRisk', 'deviceUsed', 'evidence', 'confidence'],
          },
        },
        structure: {
          type: 'object',
          properties: {
            sections: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  startSec: { type: 'number' },
                  endSec: { type: 'number' },
                  purpose: { type: 'string' },
                },
                required: ['label', 'startSec', 'endSec', 'purpose'],
              },
            },
            midpointTurn: { type: 'string' },
            payoffRevealTime: { type: 'string' },
            ending: { type: 'string' },
            loopAssessment: { type: 'string' },
            confidence: CONF_SCHEMA,
          },
          required: ['sections', 'midpointTurn', 'payoffRevealTime', 'ending', 'loopAssessment', 'confidence'],
        },
        soundStrategy: {
          type: 'object',
          properties: {
            musicRole: { type: 'string', enum: ['clock', 'backing', 'hybrid'] },
            foleyAsPercussion: { type: 'string' },
            lyricsMapToPicture: { type: 'string' },
            evidence: { type: 'string' },
            confidence: CONF_SCHEMA,
          },
          required: ['musicRole', 'foleyAsPercussion', 'lyricsMapToPicture', 'evidence', 'confidence'],
        },
        lookStrategy: {
          type: 'object',
          properties: {
            saturatedVsNeutral: { type: 'string' },
            gradeFit: { type: 'string' },
            evidence: { type: 'string' },
            confidence: CONF_SCHEMA,
          },
          required: ['saturatedVsNeutral', 'gradeFit', 'evidence', 'confidence'],
        },
        whyItWorked: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              rank: { type: 'integer' },
              reason: { type: 'string' },
              timestampSec: { type: 'number' },
              seenOrHeard: { type: 'string' },
              measuredNumber: { type: 'string' },
              confidence: CONF_SCHEMA,
            },
            required: ['rank', 'reason', 'timestampSec', 'seenOrHeard', 'measuredNumber', 'confidence'],
          },
        },
        weaknessesAndImitatorMistakes: { type: 'array', items: { type: 'string' } },
        shareAndCommentTriggers: { type: 'array', items: { type: 'string' } },
      },
      required: [
        'confidence',
        'hook',
        'retention',
        'structure',
        'soundStrategy',
        'lookStrategy',
        'whyItWorked',
        'weaknessesAndImitatorMistakes',
        'shareAndCommentTriggers',
      ],
    },
    template: {
      type: 'object',
      properties: {
        confidence: CONF_SCHEMA,
        beatSheet: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              barNumber: { type: 'integer' },
              second: { type: 'number' },
              timeLabel: { type: 'string' },
              beatBar: { type: 'string' },
              lyricPhrase: { type: 'string' },
              actionType: { type: 'string' },
              shotType: { type: 'string' },
              text: { type: 'string' },
              sound: { type: 'string' },
            },
            required: ['barNumber', 'second', 'timeLabel', 'beatBar', 'lyricPhrase', 'actionType', 'shotType', 'text', 'sound'],
          },
        },
        rules: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              rule: { type: 'string' },
              evidence: { type: 'string' },
              confidence: CONF_SCHEMA,
            },
            required: ['rule', 'evidence', 'confidence'],
          },
        },
      },
      required: ['confidence', 'beatSheet', 'rules'],
    },
  },
  required: ['caseStudy', 'template'],
};

const TEMPLATE_ADAPT_SCHEMA = {
  type: 'object',
  properties: {
    adaptedSlots: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          second: { type: 'number' },
          barNumber: { type: 'integer' },
          adaptedContent: { type: 'string' },
        },
        required: ['second', 'barNumber', 'adaptedContent'],
      },
    },
  },
  required: ['adaptedSlots'],
};

function extractYouTubeId(rawUrl: string): string | null {
  try {
    const trimmed = rawUrl.trim().replace(/^<|>$/g, '');
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProtocol);
    const hostname = parsed.hostname.toLowerCase().replace(/^(?:www|m|music)\./, '');
    if (hostname === 'youtu.be') {
      const id = parsed.pathname.slice(1).split('/')[0];
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    const allowedHosts = new Set(['youtube.com', 'youtube-nocookie.com', 'studio.youtube.com']);
    if (!allowedHosts.has(hostname)) return null;
    const vParam = parsed.searchParams.get('v');
    if (vParam && /^[A-Za-z0-9_-]{11}$/.test(vParam)) return vParam;
    const match = parsed.pathname.match(/^\/(?:shorts|embed|live|v|video)\/([A-Za-z0-9_-]{11})(?:[/?]|$)/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

async function fetchYouTubeOEmbed(canonicalUrl: string): Promise<{ title?: string; author_name?: string } | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`,
      { signal: controller.signal }
    );
    if (!res.ok) return null;
    return (await res.json()) as { title?: string; author_name?: string };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function parseStrictJson(rawText: string | undefined): Record<string, unknown> {
  if (!rawText) throw new Error('EMPTY_MODEL_RESPONSE');
  const trimmed = rawText.trim();
  const parsed = JSON.parse(trimmed) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('INVALID_JSON_RESPONSE');
  }
  return parsed as Record<string, unknown>;
}

function formatUpstreamError(err: unknown, modelId?: string): { status: number; message: string } {
  const errorObj = err as { status?: number; message?: string } | undefined;
  const msg = String(errorObj?.message || err || 'Unknown error');
  if (msg === 'MISSING_API_KEY') {
    return { status: 500, message: 'API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets.' };
  }
  if (msg === 'EMPTY_MODEL_RESPONSE' || msg === 'INVALID_JSON_RESPONSE' || err instanceof SyntaxError) {
    return { status: 502, message: 'The model returned invalid or incomplete structured JSON. Please retry.' };
  }
  if (errorObj?.status === 404 || /NOT_FOUND|is not found|does not exist/i.test(msg)) {
    return {
      status: 404,
      message: `Model "${modelId || 'selected'}" is unavailable on this API key (${msg.slice(0, 140)}). Try switching the model picker to Cheap or another available model.`,
    };
  }
  if (/private|age.?restricted|unavailable|cannot access|not accessible|video.*not found/i.test(msg)) {
    return {
      status: 422,
      message:
        'Gemini could not access this link (it may be private, age-restricted, unlisted, or unavailable). Use "Capture from tab" or upload the video file (.mp4/.mov/.webm).',
    };
  }
  if (/too long|token|context length|exceeds.*duration|duration.*exceed/i.test(msg)) {
    return {
      status: 422,
      message:
        'This video is too long for direct link analysis. Trim it, use "Capture from tab" for the section you need, or upload a shorter .mp4/.mov/.webm clip.',
    };
  }
  if (errorObj?.status === 403 || /PERMISSION_DENIED|API_KEY_INVALID/i.test(msg)) {
    return { status: 403, message: 'API key was rejected or lacks permission. Please verify your key in Settings > Secrets.' };
  }
  if (errorObj?.status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(msg)) {
    return {
      status: 429,
      message:
        modelId === 'gemini-4-neon'
          ? 'Rate limit or paid-tier quota reached for "Best" (gemini-4-neon). Switch to Accurate/Cheap or use a billing-enabled key in Settings > Secrets.'
          : 'Rate limit or quota reached. Wait briefly or switch to a billing-enabled key in Settings > Secrets.',
    };
  }
  return {
    status: errorObj?.status && errorObj.status >= 400 && errorObj.status < 600 ? errorObj.status : 500,
    message: `AI error: ${msg.slice(0, 240)}`,
  };
}

async function runWithTransientRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const status = (err as { status?: number })?.status;
    if (status === 503 || status === 502 || status === 504) {
      await new Promise((r) => setTimeout(r, 1200));
      return await fn();
    }
    throw err;
  }
}

interface DissectionJob {
  id: string;
  status: 'running' | 'done' | 'error';
  message: string;
  createdAtMs: number;
  data?: Record<string, unknown>;
  error?: string;
}

const dissectionJobs = new Map<string, DissectionJob>();

function createJob(initialMessage: string): DissectionJob {
  const now = Date.now();
  for (const [key, job] of dissectionJobs) {
    if (now - job.createdAtMs > 30 * 60 * 1000) dissectionJobs.delete(key);
  }
  const id = `job-${now.toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  const job: DissectionJob = { id, status: 'running', message: initialMessage, createdAtMs: now };
  dissectionJobs.set(id, job);
  return job;
}

function normalizeCutDesc(item: Record<string, unknown>, fallbackIdx: number) {
  return {
    cutIndex: Number.isInteger(item.cutIndex) ? Number(item.cutIndex) : fallbackIdx,
    content: String(item.content ?? item.visualDescription ?? 'not visible'),
    shotType: String(item.shotType ?? 'not visible'),
    angle: String(item.angle ?? 'not visible'),
    cameraMovement: String(item.cameraMovement ?? 'not visible'),
    action: String(item.action ?? 'not visible'),
    bodyInFrame: String(item.bodyInFrame ?? 'not visible'),
    depthOfField: String(item.depthOfField ?? 'not visible'),
    lightingSetup: String(item.lightingSetup ?? 'not visible'),
    composition: String(item.composition ?? 'not visible'),
    transition: String(item.transition ?? 'hard_cut'),
    transitionWhy: String(item.transitionWhy ?? ''),
    visualDescription: String(item.visualDescription ?? item.content ?? 'not visible'),
    audioTrigger: String(item.audioTrigger ?? 'not audible'),
    source: 'ai' as const,
    confidence: normConf(item.confidence, 'med'),
  };
}

function normalizeSong(raw: unknown, fallbackGenre: string, fallbackMood: string) {
  const s = (raw ?? {}) as Record<string, unknown>;
  return {
    title: String(s.title || 'unidentified'),
    artist: String(s.artist || 'unidentified'),
    hasVocals: typeof s.hasVocals === 'boolean' ? s.hasVocals : null,
    genre: String(s.genre || fallbackGenre || 'unidentified'),
    mood: String(s.mood || fallbackMood || 'unidentified'),
    source: 'ai' as const,
    confidence: normConf(s.confidence, 'low'),
  };
}

function normalizeVoice(raw: unknown) {
  const v = (raw ?? {}) as Record<string, unknown>;
  const lines = Array.isArray(v.spokenLines)
    ? v.spokenLines.map((ln: unknown) => {
        const l = (ln ?? {}) as Record<string, unknown>;
        return {
          startSec: round2(Math.max(0, Number(l.startSec ?? 0) || 0)),
          endSec: round2(Math.max(0, Number(l.endSec ?? 0) || 0)),
          text: String(l.text ?? ''),
        };
      })
    : [];
  return {
    hasVoice: Boolean(v.hasVoice) || lines.length > 0,
    spokenLines: lines,
    tone: String(v.tone || (lines.length ? 'neutral' : 'not audible')),
    delivery: String(v.delivery || (lines.length ? 'direct' : 'not audible')),
    placement: String(v.placement || (lines.length ? 'throughout' : 'not audible')),
    source: 'ai' as const,
    confidence: normConf(v.confidence, 'med'),
  };
}

function normalizeLyrics(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  return raw.map((lp: unknown) => {
    const item = (lp ?? {}) as Record<string, unknown>;
    const start = round2(Math.max(0, Number(item.startSec ?? 0) || 0));
    return {
      startSec: start,
      endSec: round2(Math.max(start + 0.1, Number(item.endSec ?? start + 1) || start + 1)),
      speaker: String(item.speaker ?? 'Vocal'),
      text: String(item.text ?? ''),
      onScreenDuring: String(item.onScreenDuring ?? 'not visible'),
      actsOutLyrics: typeof item.actsOutLyrics === 'boolean' ? item.actsOutLyrics : null,
      source: 'ai' as const,
      confidence: normConf(item.confidence, 'med'),
    };
  });
}

function normalizeSounds(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  return raw.map((s: unknown) => {
    const item = (s ?? {}) as Record<string, unknown>;
    const lvl = String(item.levelVsMusic ?? 'level').toLowerCase();
    const levelVsMusic =
      lvl === 'above' || lvl === 'level' || lvl === 'under' || lvl === 'not audible' ? lvl : 'level';
    return {
      timestampSec: round2(Math.max(0, Number(item.timestampSec ?? 0) || 0)),
      soundType: String(item.soundType ?? 'foley'),
      description: String(item.description ?? ''),
      levelVsMusic: levelVsMusic as 'above' | 'level' | 'under' | 'not audible',
      source: 'ai' as const,
      confidence: normConf(item.confidence, 'med'),
    };
  });
}

function normalizeActions(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  return raw.map((ac: unknown) => {
    const item = (ac ?? {}) as Record<string, unknown>;
    return {
      timestampSec: round2(Math.max(0, Number(item.timestampSec ?? 0) || 0)),
      action: String(item.action ?? 'Action'),
      description: String(item.description ?? ''),
      source: 'ai' as const,
      confidence: normConf(item.confidence, 'med'),
    };
  });
}

function normalizeText(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  return raw.map((tx: unknown) => {
    const item = (tx ?? {}) as Record<string, unknown>;
    const start = round2(Math.max(0, Number(item.startSec ?? 0) || 0));
    return {
      exactWords: String(item.exactWords ?? ''),
      fontStyle: String(item.fontStyle ?? 'not visible'),
      size: String(item.size ?? 'not visible'),
      color: String(item.color ?? 'not visible'),
      position: String(item.position ?? 'not visible'),
      startSec: start,
      endSec: round2(Math.max(start + 0.2, Number(item.endSec ?? start + 1) || start + 1)),
      animation: String(item.animation ?? 'static'),
      source: 'ai' as const,
      confidence: normConf(item.confidence, 'med'),
    };
  });
}

function normalizeEmotions(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  const clamp10 = (v: unknown) => Math.max(0, Math.min(10, Math.round((Number(v ?? 0) || 0) * 10) / 10));
  return raw.map((pt: unknown) => {
    const item = (pt ?? {}) as Record<string, unknown>;
    return {
      second: Math.max(0, Math.floor(Number(item.second ?? 0) || 0)),
      curiosity: clamp10(item.curiosity),
      satisfaction: clamp10(item.satisfaction),
      surprise: clamp10(item.surprise),
      humor: clamp10(item.humor),
      awe: clamp10(item.awe),
      source: 'ai' as const,
      confidence: normConf(item.confidence, 'med'),
    };
  });
}

function hasConcreteCitation(text: string): boolean {
  const s = text.trim();
  if (s.length < 4) return false;
  if (/^(n\/a|none|unknown|not measured|unidentified|—|-)$/i.test(s)) return false;
  return true;
}

const app = express();
app.use(express.json({ limit: '45mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('/api/dissect/status/:jobId', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const job = dissectionJobs.get(req.params.jobId);
  if (!job) {
    res.status(404).json({ status: 'error', error: 'Job not found or expired. Please run analysis again.' });
    return;
  }
  const elapsedSec = Math.max(0, Math.round((Date.now() - job.createdAtMs) / 1000));
  if (job.status === 'done') {
    res.json({ status: 'done', message: job.message, elapsedSec, data: job.data });
    return;
  }
  if (job.status === 'error') {
    res.json({ status: 'error', error: job.error || 'AI error.', elapsedSec });
    return;
  }
  res.json({ status: 'running', message: job.message, elapsedSec });
});

const ALLOWED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/mov',
  'video/quicktime',
  'video/mpeg',
  'video/avi',
  'video/x-flv',
  'video/3gpp',
]);

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/aac',
  'audio/mp4',
  'audio/m4a',
  'audio/flac',
]);

/**
 * Primary Audio-First + Watch/Listen AI step:
 * 1. If audioBase64Data is provided (mono 16 kHz WAV from browser), sends the FULL audio once
 *    before picture windows to extract song, vocals, lyrics, spoken lines, and non-music sounds
 *    with level vs music.
 * 2. Sends video windows (<=10 s, fps >= 5) with the Audio-First context and locked measured
 *    cuts/beats. AI never sets onBeat, offsetMs, or barOffsetMs.
 */
app.post('/api/dissect/annotate', (req, res) => {
  const body = (req.body ?? {}) as {
    fileName?: string;
    mimeType?: string;
    base64Data?: string;
    audioBase64Data?: string;
    audioMimeType?: string;
    hasAudioTrack?: boolean;
    durationSec?: number;
    fps?: number;
    bpm?: number;
    modelTier?: string;
    model?: string;
    measuredCuts?: Array<{
      index: number;
      timestampSec: number;
      endSec: number;
      offsetMs?: number | null;
      barOffsetMs?: number | null;
      actionPeakSec?: number;
    }>;
    measuredBeatGrid?: Array<{
      index: number;
      timeSec: number;
      bar: number;
      isBarStart: boolean;
    }>;
  };

  if (!body.base64Data || typeof body.base64Data !== 'string') {
    res.status(400).json({ error: 'Missing media file data.' });
    return;
  }

  const rawMime = String(body.mimeType || 'video/mp4').toLowerCase();
  const normalizedMime =
    rawMime === 'video/quicktime' ? 'video/mov' : rawMime === 'audio/m4a' ? 'audio/mp4' : rawMime;
  const isVideo = ALLOWED_VIDEO_MIMES.has(rawMime) || rawMime.startsWith('video/');
  const isAudio = ALLOWED_AUDIO_MIMES.has(rawMime) || rawMime.startsWith('audio/');
  if (!isVideo && !isAudio) {
    res.status(400).json({ error: `Unsupported file type: ${rawMime}. Upload MP4, MOV, WebM, MP3, WAV, or M4A.` });
    return;
  }

  const approxBytes = Math.floor((body.base64Data.length * 3) / 4);
  if (approxBytes > 26 * 1024 * 1024) {
    res.status(413).json({ error: 'File exceeds the 26 MB inline upload limit. Trim or compress to 720p MP4.' });
    return;
  }

  const modelOpt = resolveServerModel(body.modelTier ?? body.model);
  const durationSec = Math.max(0.5, Number(body.durationSec ?? 10) || 10);
  const fps = Math.max(5, Math.min(8, Number(body.fps ?? 5) || 5));
  const cuts = Array.isArray(body.measuredCuts) ? body.measuredCuts : [];
  const beatGrid = Array.isArray(body.measuredBeatGrid) ? body.measuredBeatGrid : [];
  const bpm = Number(body.bpm ?? 0) || 0;
  const hasSeparateAudio =
    Boolean(body.audioBase64Data && typeof body.audioBase64Data === 'string') &&
    body.hasAudioTrack !== false;

  const windows: Array<{ startSec: number; endSec: number }> = [];
  if (isVideo && durationSec > MAX_WINDOW_SEC) {
    for (let s = 0; s < durationSec; s += MAX_WINDOW_SEC) {
      const end = Math.min(durationSec, s + MAX_WINDOW_SEC);
      if (end - s >= 0.25) windows.push({ startSec: round2(s), endSec: round2(end) });
    }
  } else {
    windows.push({ startSec: 0, endSec: round2(durationSec) });
  }

  const totalSteps = windows.length + (hasSeparateAudio ? 1 : 0);
  const job = createJob(
    hasSeparateAudio
      ? `Audio-first pass (${modelOpt.modelId}), then ${windows.length} video window${windows.length > 1 ? 's' : ''} at ${fps} fps...`
      : `Watching + listening across ${windows.length} window${windows.length > 1 ? 's' : ''} (${modelOpt.modelId}, ${fps} fps)...`
  );
  res.status(202).json({ jobId: job.id, status: 'running', message: job.message });

  const base64Data = body.base64Data;
  const fileName = body.fileName || 'Uploaded Media';

  void (async () => {
    try {
      const ai = getAiClient();
      const usageCalls: UsageCallEntry[] = [];
      let audioFirstCompleted = false;
      let audioFirstContextText = 'No separate audio track provided.';

      const cutDescMap = new Map<number, ReturnType<typeof normalizeCutDesc>>();
      let audioLyrics: ReturnType<typeof normalizeLyrics> = [];
      const windowLyrics: ReturnType<typeof normalizeLyrics> = [];
      let audioSounds: ReturnType<typeof normalizeSounds> = [];
      const windowSounds: ReturnType<typeof normalizeSounds> = [];
      const onScreenActions: ReturnType<typeof normalizeActions> = [];
      const onScreenText: ReturnType<typeof normalizeText> = [];
      const emotionMap = new Map<number, ReturnType<typeof normalizeEmotions>[number]>();
      const instrumentsSet = new Set<string>();
      const editingRulesSet = new Set<string>();
      let summary = '';
      let genre = '';
      let overallStyle = '';
      let musicMood = '';
      let musicalKey = 'not audible';
      let colorAndLook = '';
      let audioMixNotes = '';
      let suggestedWorkflow = '';
      let aiEstimatedBpm: number | null = null;
      let song = normalizeSong({}, 'unidentified', 'unidentified');
      let voice = normalizeVoice({});

      // STEP 1: AUDIO-FIRST PASS (full clip sent once)
      if (hasSeparateAudio && body.audioBase64Data) {
        job.message = `Step 1/${totalSteps}: Audio-first full-clip pass (${modelOpt.modelId})...`;
        const audioMime = String(body.audioMimeType || 'audio/wav').toLowerCase();
        const audioPrompt = `Listen to the ENTIRE audio track of "${fileName}" (${durationSec.toFixed(2)}s).
Focus ONLY on what is clearly audible across the full clip:
1. song: exact title & artist ("unidentified" if not certain), hasVocals (boolean), genre, mood, confidence.
2. voice: hasVoice, spokenLines (startSec, endSec, text), tone, delivery, placement, confidence.
3. lyricPhrases: every clearly audible sung/rapped lyric phrase with exact startSec/endSec, speaker, text, confidence. Return [] if no lyrics.
4. nonMusicSounds: every foley/SFX/real-world sound (knife, pour, snap, tap, whoosh, laugh, click) with timestampSec, soundType, description, levelVsMusic ("above"|"level"|"under"|"not audible"), confidence. Return [] if none.
5. estimatedBpm (rough perceived feel only — never overrides DSP measurement), musicalKey, musicMood, instruments, audioMixNotes.`;

        const audioInteraction = await runWithTransientRetry(() =>
          ai.interactions.create({
            model: modelOpt.modelId,
            store: false,
            stream: false,
            system_instruction: `${SYSTEM_HONESTY_RULE} You are a forensic audio analyst listening to the complete soundtrack before picture analysis.`,
            input: [
              { type: 'audio' as const, mime_type: audioMime, data: body.audioBase64Data as string },
              { type: 'text', text: audioPrompt },
            ],
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: AUDIO_FIRST_SCHEMA,
            },
            generation_config: { thinking_level: 'low' },
          })
        );

        const aUsage = extractInteractionUsage(audioInteraction);
        usageCalls.push({
          step: 'audio-first',
          model: modelOpt.modelId,
          ...aUsage,
          costUsd: calcCostUsd(modelOpt, aUsage.inputTokens, aUsage.outputTokens),
        });

        const aParsed = parseStrictJson(audioInteraction.output_text);
        audioFirstCompleted = true;
        song = normalizeSong(aParsed.song, String(aParsed.musicMood ?? ''), String(aParsed.musicMood ?? ''));
        voice = normalizeVoice(aParsed.voice);
        musicMood = String(aParsed.musicMood ?? 'not audible');
        musicalKey = String(aParsed.musicalKey ?? 'not audible');
        audioMixNotes = String(aParsed.audioMixNotes ?? '');
        const estBpm = Number(aParsed.estimatedBpm ?? 0);
        aiEstimatedBpm = Number.isFinite(estBpm) && estBpm > 0 ? round2(estBpm) : null;
        if (Array.isArray(aParsed.instruments)) aParsed.instruments.forEach((x) => instrumentsSet.add(String(x)));
        audioLyrics = normalizeLyrics(aParsed.lyricPhrases);
        audioSounds = normalizeSounds(aParsed.nonMusicSounds);

        audioFirstContextText = JSON.stringify({
          song,
          voice: { hasVoice: voice.hasVoice, spokenLinesCount: voice.spokenLines.length, tone: voice.tone },
          lyricPhrases: audioLyrics.map((l) => ({ startSec: l.startSec, endSec: l.endSec, text: l.text })),
          nonMusicSounds: audioSounds.map((s) => ({
            timestampSec: s.timestampSec,
            soundType: s.soundType,
            levelVsMusic: s.levelVsMusic,
          })),
        });
      }

      // STEP 2: VIDEO WINDOWS WITH AUDIO-FIRST CONTEXT
      for (let w = 0; w < windows.length; w++) {
        const win = windows[w];
        const stepNum = w + 1 + (hasSeparateAudio ? 1 : 0);
        job.message = `Step ${stepNum}/${totalSteps}: Watching window ${w + 1}/${windows.length} (${win.startSec.toFixed(1)}s–${win.endSec.toFixed(1)}s, ${fps} fps)...`;

        const winCuts = cuts.filter((c) => c.timestampSec < win.endSec && c.endSec > win.startSec);
        const winBars = beatGrid.filter((b) => b.isBarStart && b.timeSec >= win.startSec && b.timeSec <= win.endSec);

        const prompt = `You are a senior film editor watching "${fileName}" (${win.startSec.toFixed(2)}s to ${win.endSec.toFixed(2)}s of a ${durationSec.toFixed(2)}s reel).
MEASURED DATA (LOCKED DSP TRUTH — NEVER CHANGE TIMESTAMPS, NEVER OUTPUT onBeat OR beat offsets):
- Measured BPM: ${bpm > 0 ? bpm : 'not measurable (no audio)'}
- Bar starts (4/4) in window: ${winBars.map((b) => `bar ${b.bar} @ ${b.timeSec.toFixed(2)}s`).join(', ') || 'none'}
- Measured cuts overlapping window:
${winCuts.map((c) => `  - cutIndex=${c.index}: ${c.timestampSec.toFixed(2)}s–${c.endSec.toFixed(2)}s (actionPeak=${c.actionPeakSec?.toFixed(2) ?? 'n/a'}s)`).join('\n') || '  - none'}

AUDIO-FIRST PASS CONTEXT (from full clip):
${audioFirstContextText}

Instructions:
- Focus carefully on the picture inside this window.
- Never claim whether a cut is "on-beat" or "off-beat" — that is measured only in code.
- Provide cutDescriptions for each cutIndex above (content, shotType, angle, cameraMovement, action, bodyInFrame, depthOfField, lightingSetup, composition, transition, transitionWhy, visualDescription, audioTrigger, confidence).
- For any lyricPhrases overlapping ${win.startSec.toFixed(2)}s–${win.endSec.toFixed(2)}s, report onScreenDuring (what is shown during the lyric) and actsOutLyrics (true/false).
- Report onScreenActions, onScreenText (exactWords, fontStyle, size, color, position, startSec, endSec, animation), and emotionCurve (integer seconds ${Math.floor(win.startSec)}..${Math.floor(win.endSec)}).
- If no separate audio-first pass ran, also fill song, voice, lyricPhrases, and nonMusicSounds honestly (return [] if none).`;

        const mediaBlock = isVideo
          ? {
              type: 'video' as const,
              mime_type: normalizedMime,
              data: base64Data,
              processing: {
                type: 'static' as const,
                fps,
                start_offset: `${win.startSec}s`,
                end_offset: `${win.endSec}s`,
              },
            }
          : { type: 'audio' as const, mime_type: normalizedMime, data: base64Data };

        const interaction = await runWithTransientRetry(() =>
          ai.interactions.create({
            model: modelOpt.modelId,
            store: false,
            stream: false,
            system_instruction: SYSTEM_HONESTY_RULE,
            input: [mediaBlock, { type: 'text', text: prompt }],
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: WINDOW_ANNOTATION_SCHEMA,
            },
            generation_config: { thinking_level: 'low' },
          })
        );

        const wUsage = extractInteractionUsage(interaction);
        usageCalls.push({
          step: `video-win-${w + 1}`,
          model: modelOpt.modelId,
          ...wUsage,
          costUsd: calcCostUsd(modelOpt, wUsage.inputTokens, wUsage.outputTokens),
        });

        const parsed = parseStrictJson(interaction.output_text);

        if (w === 0) {
          summary = String(parsed.summary ?? '');
          genre = String(parsed.genre ?? 'Reel');
          overallStyle = String(parsed.overallStyle ?? '');
          if (!audioFirstCompleted) {
            musicMood = String(parsed.musicMood ?? 'not audible');
            musicalKey = String(parsed.musicalKey ?? 'not audible');
            song = normalizeSong(parsed.song, genre, musicMood);
            voice = normalizeVoice(parsed.voice);
            audioMixNotes = String(parsed.audioMixNotes ?? '');
            const estBpm = Number(parsed.estimatedBpm ?? 0);
            aiEstimatedBpm = Number.isFinite(estBpm) && estBpm > 0 ? round2(estBpm) : null;
          } else {
            if (!audioMixNotes && parsed.audioMixNotes) audioMixNotes = String(parsed.audioMixNotes);
          }
          colorAndLook = String(parsed.colorAndLook ?? '');
          suggestedWorkflow = String(parsed.suggestedWorkflow ?? '');
        } else if (!audioFirstCompleted) {
          if (song.title === 'unidentified' && parsed.song) {
            const candidate = normalizeSong(parsed.song, genre, musicMood);
            if (candidate.title !== 'unidentified') song = candidate;
          }
          const vMore = normalizeVoice(parsed.voice);
          if (vMore.spokenLines.length) {
            voice.hasVoice = true;
            voice.spokenLines.push(...vMore.spokenLines);
          }
        }

        if (Array.isArray(parsed.instruments)) parsed.instruments.forEach((x) => instrumentsSet.add(String(x)));
        if (Array.isArray(parsed.editingRules)) parsed.editingRules.forEach((x) => editingRulesSet.add(String(x)));
        if (Array.isArray(parsed.cutDescriptions)) {
          for (const item of parsed.cutDescriptions as Array<Record<string, unknown>>) {
            const idx = Number(item.cutIndex);
            if (Number.isInteger(idx) && !cutDescMap.has(idx)) {
              cutDescMap.set(idx, normalizeCutDesc(item, idx));
            }
          }
        }
        windowLyrics.push(...normalizeLyrics(parsed.lyricPhrases));
        windowSounds.push(...normalizeSounds(parsed.nonMusicSounds));
        onScreenActions.push(...normalizeActions(parsed.onScreenActions));
        onScreenText.push(...normalizeText(parsed.onScreenText));
        for (const e of normalizeEmotions(parsed.emotionCurve)) {
          if (!emotionMap.has(e.second)) emotionMap.set(e.second, e);
        }
      }

      // Merge Audio-First lyrics with window visual descriptions (onScreenDuring / actsOutLyrics)
      let finalLyrics = windowLyrics;
      if (audioFirstCompleted) {
        finalLyrics = audioLyrics.map((al) => {
          const match = windowLyrics.find(
            (wl) =>
              Math.abs(wl.startSec - al.startSec) <= 1.2 ||
              (wl.text && al.text && wl.text.toLowerCase().slice(0, 12) === al.text.toLowerCase().slice(0, 12))
          );
          return match
            ? {
                ...al,
                onScreenDuring:
                  match.onScreenDuring && match.onScreenDuring !== 'not visible'
                    ? match.onScreenDuring
                    : al.onScreenDuring,
                actsOutLyrics: match.actsOutLyrics ?? al.actsOutLyrics,
              }
            : al;
        });
      }

      const finalSounds = audioFirstCompleted ? audioSounds : windowSounds;
      const usageSummary = buildUsageSummary(modelOpt.tier, modelOpt.modelId, usageCalls);

      job.data = {
        modelTier: modelOpt.tier,
        modelUsed: modelOpt.modelId,
        audioFirstCompleted,
        tokenUsage: usageSummary,
        ai: {
          source: 'ai',
          confidence: audioFirstCompleted ? 'high' : 'med',
          model: modelOpt.modelId,
          videoFps: fps,
          windowSec: MAX_WINDOW_SEC,
          windowsProcessed: windows.length,
          summary: summary || 'Watch + listen breakdown complete.',
          genre: genre || 'Reel',
          overallStyle: overallStyle || 'Dynamic short-form edit',
          musicMood: musicMood || 'not audible',
          musicalKey: musicalKey || 'not audible',
          aiEstimatedBpm,
          instruments: Array.from(instrumentsSet),
          song,
          voice,
          cutDescriptions: Array.from(cutDescMap.values()).sort((a, b) => a.cutIndex - b.cutIndex),
          lyricPhrases: finalLyrics.sort((a, b) => a.startSec - b.startSec),
          nonMusicSounds: finalSounds.sort((a, b) => a.timestampSec - b.timestampSec),
          onScreenActions: onScreenActions.sort((a, b) => a.timestampSec - b.timestampSec),
          onScreenText: onScreenText.sort((a, b) => a.startSec - b.startSec),
          emotionCurve: Array.from(emotionMap.values()).sort((a, b) => a.second - b.second),
          replicationRecipe: {
            editingRules: Array.from(editingRulesSet),
            colorAndLook,
            audioMixNotes,
            suggestedWorkflow,
          },
        },
      };
      job.status = 'done';
      job.message = 'Watch + listen breakdown complete.';
    } catch (err) {
      console.error('[dissect/annotate] error:', err);
      const mapped = formatUpstreamError(err, modelOpt.modelId);
      job.status = 'error';
      job.error = mapped.message;
    }
  })();
});

/**
 * Direct YouTube link path: NEVER downloads video files on the server.
 * Passes public YouTube URL straight to Gemini API (mime_type: 'video/*', fps >= 5, 6 for Shorts).
 * Never fakes measured sync/offset numbers.
 */
app.post('/api/dissect/youtube', (req, res) => {
  const body = (req.body ?? {}) as {
    url?: string;
    fps?: number;
    modelTier?: string;
    model?: string;
  };

  if (!body.url || typeof body.url !== 'string') {
    res.status(400).json({ error: 'Please paste a valid YouTube URL.' });
    return;
  }
  const rawInputUrl = body.url.trim();
  const videoId = extractYouTubeId(rawInputUrl);
  if (!videoId) {
    const isInstagram = /instagram\.com/i.test(rawInputUrl);
    res.status(400).json({
      error: isInstagram
        ? 'Gemini API cannot ingest Instagram URLs directly. Use "Download via my PC", "Capture from tab", or upload the .mp4/.mov/.webm file.'
        : 'Unrecognized YouTube URL. Supported formats: youtube.com/watch?v=..., youtube.com/shorts/..., youtu.be/..., youtube.com/live/.... For other sites, use "Download via my PC", "Capture from tab", or upload the file.',
    });
    return;
  }

  const modelOpt = resolveServerModel(body.modelTier ?? body.model);
  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const isShortUrl = /\/shorts\//i.test(rawInputUrl);
  const fps = Math.max(5, Math.min(8, Number(body.fps) || (isShortUrl ? 6 : 5)));

  const job = createJob(`Sending YouTube link directly to ${modelOpt.modelId} (${fps} fps video + audio)...`);
  res.status(202).json({ jobId: job.id, status: 'running', message: job.message });

  void (async () => {
    try {
      const ai = getAiClient();
      const oembed = await fetchYouTubeOEmbed(canonicalUrl);
      job.message = `${modelOpt.modelId} is watching and listening directly (${fps} fps)...`;

      const interaction = await runWithTransientRetry(() =>
        ai.interactions.create({
          model: modelOpt.modelId,
          store: false,
          stream: false,
          system_instruction: `${SYSTEM_HONESTY_RULE} You are watching the picture AND listening to the full audio track of a YouTube link. Never claim millisecond DSP measurements or on-beat offsets.`,
          input: [
            { type: 'video', uri: canonicalUrl, mime_type: 'video/*', processing: { type: 'static', fps } },
            {
              type: 'text',
              text: `Analyze BOTH the video frames and the full audio track of ${oembed?.title ? `"${oembed.title}"` : canonicalUrl}.
1. List EVERY observed shot cut across the full video from 0.00s to the end. Include timestampSec, endSec, content, shotType, angle, cameraMovement, action, bodyInFrame, depthOfField, lightingSetup, composition, transition, transitionWhy, visualDescription, audioTrigger, and confidence. Do NOT guess onBeat or millisecond beat offsets.
2. Listen closely: song (title, artist, hasVocals, genre, mood — "unidentified" if unsure), voice (hasVoice, spokenLines, tone, delivery, placement), estimatedBpm (rough feel only), musicalKey, musicMood, instruments, lyricPhrases (with onScreenDuring & actsOutLyrics), and nonMusicSounds (with levelVsMusic: "above"|"level"|"under"|"not audible"; [] if none).
3. List onScreenActions, onScreenText (exactWords, fontStyle, size, color, position, startSec, endSec, animation), and emotionCurve (0-10 per integer second for curiosity, satisfaction, surprise, humor, awe).
4. Provide editingRules, colorAndLook, audioMixNotes, suggestedWorkflow.`,
            },
          ],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: YOUTUBE_LINK_SCHEMA,
          },
          generation_config: { thinking_level: 'low' },
        })
      );

      const ytUsage = extractInteractionUsage(interaction);
      const usageSummary = buildUsageSummary(modelOpt.tier, modelOpt.modelId, [
        {
          step: 'youtube-link',
          model: modelOpt.modelId,
          ...ytUsage,
          costUsd: calcCostUsd(modelOpt, ytUsage.inputTokens, ytUsage.outputTokens),
        },
      ]);

      const parsed = parseStrictJson(interaction.output_text);
      const rawCuts = Array.isArray(parsed.cuts) ? parsed.cuts : [];
      const cuts = rawCuts.map((c: unknown, i: number) => {
        const item = (c ?? {}) as Record<string, unknown>;
        const t = round2(Math.max(0, Number(item.timestampSec ?? 0) || 0));
        const end = round2(Math.max(t + 0.1, Number(item.endSec ?? t + 1) || t + 1));
        const norm = normalizeCutDesc(item, Number.isInteger(item.index) ? Number(item.index) : i + 1);
        return {
          index: norm.cutIndex,
          timestampSec: t,
          endSec: end,
          shotType: norm.shotType,
          cameraMovement: norm.cameraMovement,
          transition: norm.transition,
          visualDescription: norm.visualDescription,
          audioTrigger: norm.audioTrigger,
          onBeat: null,
          source: 'ai' as const,
          confidence: norm.confidence,
          _full: norm,
        };
      });

      const durationSec = round2(
        Math.max(Number(parsed.durationSeconds ?? 0) || 0, cuts.reduce((m, c) => Math.max(m, c.endSec), 0), 1)
      );

      const genre = String(parsed.genre ?? 'Reel');
      const musicMood = String(parsed.musicMood ?? 'not audible');
      const estBpm = Number(parsed.estimatedBpm ?? 0);

      job.data = {
        id: `yt-${videoId}-${Date.now()}`,
        createdAt: new Date().toISOString(),
        sourceType: 'youtube',
        origin: 'link',
        sourceLabel: 'AI only (link)',
        sourceUrl: rawInputUrl,
        videoId,
        channelName: oembed?.author_name || undefined,
        title: String(parsed.title || oembed?.title || `YouTube ${videoId}`),
        durationSec,
        modelTier: modelOpt.tier,
        modelUsed: modelOpt.modelId,
        tokenUsage: usageSummary,
        audioWarning:
          'AI only (link) — Gemini watched and heard the YouTube link directly, but beat offsets, sync %, colour, and LUFS are not measured without capturing, downloading, or uploading.',
        measured: null,
        youtubeEstimatedCuts: cuts.map(({ _full: _omit, ...rest }) => rest),
        youtubeEstimatedBpm: Number.isFinite(estBpm) && estBpm > 0 ? round2(estBpm) : 0,
        ai: {
          source: 'ai',
          confidence: normConf(parsed.confidence, 'med'),
          model: modelOpt.modelId,
          videoFps: fps,
          windowSec: durationSec,
          windowsProcessed: 1,
          summary: String(parsed.summary ?? ''),
          genre,
          overallStyle: String(parsed.overallStyle ?? ''),
          musicMood,
          musicalKey: String(parsed.musicalKey ?? 'not audible'),
          aiEstimatedBpm: Number.isFinite(estBpm) && estBpm > 0 ? round2(estBpm) : null,
          instruments: Array.isArray(parsed.instruments) ? parsed.instruments.map(String) : [],
          song: normalizeSong(parsed.song, genre, musicMood),
          voice: normalizeVoice(parsed.voice),
          cutDescriptions: cuts.map((c) => c._full),
          lyricPhrases: normalizeLyrics(parsed.lyricPhrases),
          nonMusicSounds: normalizeSounds(parsed.nonMusicSounds),
          onScreenActions: normalizeActions(parsed.onScreenActions),
          onScreenText: normalizeText(parsed.onScreenText),
          emotionCurve: normalizeEmotions(parsed.emotionCurve),
          replicationRecipe: {
            editingRules: Array.isArray(parsed.editingRules) ? parsed.editingRules.map(String) : [],
            colorAndLook: String(parsed.colorAndLook ?? ''),
            audioMixNotes: String(parsed.audioMixNotes ?? ''),
            suggestedWorkflow: String(parsed.suggestedWorkflow ?? ''),
          },
        },
      };
      job.status = 'done';
      job.message = 'AI link analysis complete.';
    } catch (err) {
      console.error('[dissect/youtube] error:', err);
      const mapped = formatUpstreamError(err, modelOpt.modelId);
      job.status = 'error';
      job.error = mapped.message;
    }
  })();
});

/**
 * Verifier / Self-Check endpoint:
 * Combines deterministic code contradiction checks (BPM mismatch, vocal/instrumental conflict,
 * AI "on-beat" claims vs measured |offsetMs| > 60 ms, out-of-range timestamps) with a short
 * Gemini verifier pass. Measured values always remain truth.
 */
app.post('/api/verify', (req, res) => {
  const body = (req.body ?? {}) as {
    modelTier?: string;
    model?: string;
    durationSec?: number;
    measuredSummary?: {
      bpm?: number;
      cuts?: Array<{
        index: number;
        timestampSec: number;
        offsetMs?: number | null;
        onBeat?: boolean;
      }>;
      sync?: { onBeatPercent?: number; randomBaselinePercent?: number };
    } | null;
    aiSummary?: {
      aiEstimatedBpm?: number | null;
      song?: { title?: string; artist?: string; hasVocals?: boolean | null };
      voice?: { hasVoice?: boolean; spokenLines?: Array<{ startSec: number; text: string }> };
      lyricPhrases?: Array<{ startSec: number; endSec: number; text: string }>;
      nonMusicSounds?: Array<{ timestampSec: number; soundType: string; description: string }>;
      cutDescriptions?: Array<{ cutIndex: number; audioTrigger?: string; transitionWhy?: string; visualDescription?: string }>;
      summary?: string;
    } | null;
  };

  if (!body.aiSummary) {
    res.status(400).json({ error: 'Provide AI breakdown data to verify.' });
    return;
  }

  const modelOpt = resolveServerModel(body.modelTier ?? body.model);
  const job = createJob('Running honesty & contradiction verifier checks...');
  res.status(202).json({ jobId: job.id, status: 'running', message: job.message });

  void (async () => {
    try {
      const m = body.measuredSummary ?? null;
      const a = body.aiSummary!;
      const durationSec = Number(body.durationSec ?? 0) || 0;
      const deterministicFlags: Array<{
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
      }> = [];
      let passedCount = 0;

      // 1. BPM contradiction check
      if (m && m.bpm && m.bpm > 0 && a.aiEstimatedBpm && a.aiEstimatedBpm > 0) {
        const diff = Math.abs(m.bpm - a.aiEstimatedBpm);
        if (diff >= 4) {
          deterministicFlags.push({
            id: 'det-bpm',
            severity: diff >= 10 ? 'high' : 'med',
            category: 'bpm',
            title: `BPM mismatch (Δ${diff.toFixed(1)} BPM)`,
            aiClaim: `AI perceived ~${a.aiEstimatedBpm} BPM`,
            measuredTruth: `Measured BPM is ${m.bpm.toFixed(1)}`,
            timestampSec: null,
            resolution: 'Kept measured Web Audio BPM as truth.',
            source: 'measured',
            confidence: 'high',
          });
        } else {
          passedCount++;
        }
      } else {
        passedCount++;
      }

      // 2. Vocals vs lyrics contradiction check
      const lyricCount = Array.isArray(a.lyricPhrases) ? a.lyricPhrases.length : 0;
      const spokenCount = Array.isArray(a.voice?.spokenLines) ? a.voice!.spokenLines!.length : 0;
      if (a.song?.hasVocals === false && lyricCount > 0) {
        deterministicFlags.push({
          id: 'det-vocals-lyrics',
          severity: 'high',
          category: 'vocals',
          title: 'Instrumental claimed while lyrics exist',
          aiClaim: `song.hasVocals = false (instrumental)`,
          measuredTruth: `${lyricCount} lyric phrase${lyricCount > 1 ? 's' : ''} recorded in AI transcript`,
          timestampSec: a.lyricPhrases?.[0]?.startSec ?? null,
          resolution: 'Flagged internal contradiction — verify audio track manually.',
          source: 'ai',
          confidence: 'high',
        });
      } else if (a.voice?.hasVoice === false && spokenCount > 0) {
        deterministicFlags.push({
          id: 'det-voice-lines',
          severity: 'med',
          category: 'vocals',
          title: 'No voice claimed while spoken lines exist',
          aiClaim: 'voice.hasVoice = false',
          measuredTruth: `${spokenCount} spoken line${spokenCount > 1 ? 's' : ''} recorded`,
          timestampSec: a.voice?.spokenLines?.[0]?.startSec ?? null,
          resolution: 'Treat spoken lines as needing manual ear check.',
          source: 'ai',
          confidence: 'high',
        });
      } else {
        passedCount++;
      }

      // 3. On-beat claim vs measured |offsetMs| > 60 ms
      if (m && Array.isArray(m.cuts) && Array.isArray(a.cutDescriptions)) {
        let checkedSyncClaims = 0;
        let badSyncClaims = 0;
        for (const desc of a.cutDescriptions) {
          const textBlob = `${desc.audioTrigger ?? ''} ${desc.transitionWhy ?? ''}`.toLowerCase();
          if (/\b(on[- ]?beat|exact beat|right on the beat|synced to the beat|lands on beat)\b/.test(textBlob)) {
            checkedSyncClaims++;
            const mc = m.cuts.find((c) => c.index === desc.cutIndex);
            if (mc && mc.offsetMs !== null && mc.offsetMs !== undefined && Math.abs(mc.offsetMs) > 60) {
              badSyncClaims++;
              deterministicFlags.push({
                id: `det-sync-${desc.cutIndex}`,
                severity: Math.abs(mc.offsetMs) > 120 ? 'high' : 'med',
                category: 'sync',
                title: `Cut #${desc.cutIndex} claimed on-beat, measured off-beat`,
                aiClaim: `AI text cited beat alignment: "${(desc.audioTrigger || desc.transitionWhy || '').slice(0, 90)}"`,
                measuredTruth: `Measured offset is ${mc.offsetMs > 0 ? '+' : ''}${mc.offsetMs} ms (> 60 ms tolerance)`,
                timestampSec: mc.timestampSec,
                resolution: 'Measured offset kept as truth; cut remains off-beat.',
                source: 'measured',
                confidence: 'high',
              });
            }
          }
        }
        if (checkedSyncClaims > 0 && badSyncClaims === 0) passedCount++;
      }

      // 4. Out-of-bounds AI timestamps
      if (durationSec > 0) {
        const outOfRangeLyrics = (a.lyricPhrases ?? []).filter((l) => l.startSec > durationSec + 0.5);
        const outOfRangeSounds = (a.nonMusicSounds ?? []).filter((s) => s.timestampSec > durationSec + 0.5);
        if (outOfRangeLyrics.length || outOfRangeSounds.length) {
          deterministicFlags.push({
            id: 'det-time-bounds',
            severity: 'med',
            category: 'timing',
            title: 'AI event timestamp exceeds clip duration',
            aiClaim: `${outOfRangeLyrics.length + outOfRangeSounds.length} event(s) placed after ${durationSec.toFixed(2)}s`,
            measuredTruth: `Clip duration is ${durationSec.toFixed(2)}s`,
            timestampSec: durationSec,
            resolution: 'Treat timestamps beyond clip end as hallucinated or shifted.',
            source: 'measured',
            confidence: 'high',
          });
        } else {
          passedCount++;
        }
      }

      // Short Gemini verifier pass for subtler contradictions
      const ai = getAiClient();
      const verifierInteraction = await runWithTransientRetry(() =>
        ai.interactions.create({
          model: modelOpt.modelId,
          store: false,
          stream: false,
          system_instruction: `${SYSTEM_HONESTY_RULE} You are a strict QA verifier checking an AI reel analysis against measured DSP truth. Flag real contradictions only; do not invent problems.`,
          input: [
            {
              type: 'text',
              text: `Compare MEASURED TRUTH vs AI OUTPUT and list any contradictions (skip issues already caught below if identical, or clarify them briefly):
ALREADY FLAGGED BY CODE: ${JSON.stringify(deterministicFlags.map((f) => f.title))}
DURATION: ${durationSec.toFixed(2)}s
MEASURED TRUTH: ${JSON.stringify(m)}
AI OUTPUT: ${JSON.stringify(a)}

Check specifically for:
- BPM mismatches (AI vs measured)
- Instrumental/no-vocals claims vs lyrics or spoken lines
- Claims of tight beat sync when measured onBeatPercent is low or specific cuts are > 60 ms off
- Unusually certain song IDs or sounds that conflict with each other
- Vague/unverified claims presented as fact.
Return [] for flags if everything is consistent.`,
            },
          ],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: VERIFIER_SCHEMA,
          },
          generation_config: { thinking_level: 'low' },
        })
      );

      const vUsage = extractInteractionUsage(verifierInteraction);
      const usageCall: UsageCallEntry = {
        step: 'verifier',
        model: modelOpt.modelId,
        ...vUsage,
        costUsd: calcCostUsd(modelOpt, vUsage.inputTokens, vUsage.outputTokens),
      };

      const vParsed = parseStrictJson(verifierInteraction.output_text);
      const aiFlags = Array.isArray(vParsed.flags)
        ? vParsed.flags
            .map((raw, i) => {
              const f = (raw ?? {}) as Record<string, unknown>;
              const cat = String(f.category ?? 'other');
              const validCat = ['bpm', 'vocals', 'sync', 'timing', 'honesty', 'evidence', 'other'].includes(cat)
                ? cat
                : 'other';
              const sev = String(f.severity ?? 'med');
              const validSev = sev === 'high' || sev === 'med' || sev === 'low' ? sev : 'med';
              const ts = Number(f.timestampSec);
              return {
                id: `ai-check-${i + 1}`,
                severity: validSev as 'high' | 'med' | 'low',
                category: validCat as 'bpm' | 'vocals' | 'sync' | 'timing' | 'honesty' | 'evidence' | 'other',
                title: String(f.title ?? 'Check flag'),
                aiClaim: String(f.aiClaim ?? ''),
                measuredTruth: String(f.measuredTruth ?? 'Measured truth retained'),
                timestampSec: Number.isFinite(ts) && ts >= 0 ? round2(ts) : null,
                resolution: String(f.resolution ?? 'Keep measured value as truth.'),
                source: 'ai' as const,
                confidence: normConf(f.confidence, 'med'),
              };
            })
            .filter(
              (af) =>
                !deterministicFlags.some(
                  (df) =>
                    df.category === af.category &&
                    df.timestampSec !== null &&
                    af.timestampSec !== null &&
                    Math.abs(df.timestampSec - af.timestampSec) < 0.25
                )
            )
        : [];

      const mergedFlags = [...deterministicFlags, ...aiFlags];
      const totalPassed = Math.max(passedCount, Number(vParsed.passedCount ?? 0) || passedCount);

      job.data = {
        verification: {
          source: 'ai',
          confidence: normConf(vParsed.confidence, 'high'),
          checkedAt: new Date().toISOString(),
          passedCount: totalPassed,
          flaggedCount: mergedFlags.length,
          summary:
            mergedFlags.length === 0
              ? String(vParsed.summary || 'All consistency checks passed — no contradictions found between AI and measured data.')
              : String(
                  vParsed.summary ||
                    `${mergedFlags.length} contradiction${mergedFlags.length > 1 ? 's' : ''} flagged. Measured DSP values remain truth.`
                ),
          flags: mergedFlags,
        },
        usageCall,
        modelUsed: modelOpt.modelId,
      };
      job.status = 'done';
      job.message = 'Verifier checks complete.';
    } catch (err) {
      console.error('[verify] error:', err);
      const mapped = formatUpstreamError(err, modelOpt.modelId);
      job.status = 'error';
      job.error = mapped.message;
    }
  })();
});

/**
 * Case Study + Bar-Based Reusable Template generator:
 * - Drops ANY uncited claim in code (requires timestamp + seen/heard or measured number).
 * - When measuredBars are supplied, generates ONE row per measured bar so creators can fill it.
 */
app.post('/api/case-study', (req, res) => {
  const body = (req.body ?? {}) as {
    title?: string;
    durationSec?: number;
    sourceLabel?: string;
    modelTier?: string;
    model?: string;
    context?: Record<string, unknown>;
    contextRatios?: Record<string, unknown>;
    measuredSummary?: Record<string, unknown> | null;
    measuredBars?: Array<{ bar: number; startSec: number; endSec: number }>;
    aiSummary?: Record<string, unknown> | null;
  };

  if (!body.aiSummary && !body.measuredSummary) {
    res.status(400).json({ error: 'Provide measured or AI breakdown data first.' });
    return;
  }

  const modelOpt = resolveServerModel(body.modelTier ?? body.model);
  const measuredBars = Array.isArray(body.measuredBars)
    ? body.measuredBars.filter((b) => Number.isFinite(b.bar) && Number.isFinite(b.startSec)).slice(0, 48)
    : [];

  const job = createJob(
    measuredBars.length > 0
      ? `Generating evidence-cited case study & ${measuredBars.length}-bar template...`
      : 'Generating evidence-cited case study & reusable template...'
  );
  res.status(202).json({ jobId: job.id, status: 'running', message: job.message });

  void (async () => {
    try {
      const ai = getAiClient();
      const durationSec = Number(body.durationSec ?? 0) || 0;
      const barInstructions =
        measuredBars.length > 0
          ? `9. template.beatSheet: EXACTLY ONE ROW PER MEASURED BAR below (${measuredBars.length} rows). Copy barNumber and start time accurately so a creator can fill in their own content bar-by-bar:\n${measuredBars.map((b) => `   Bar ${b.bar}: ${b.startSec.toFixed(2)}s–${b.endSec.toFixed(2)}s`).join('\n')}`
          : '9. template.beatSheet: evenly spaced slots covering the reel (up to 28 slots), using barNumber 1..N, second, timeLabel, beatBar ("Slot N"), lyricPhrase, actionType, shotType, text, sound.';

      const interaction = await runWithTransientRetry(() =>
        ai.interactions.create({
          model: modelOpt.modelId,
          store: false,
          stream: false,
          system_instruction: `${SYSTEM_HONESTY_RULE} You are a forensic short-form creative strategist. Every single claim MUST cite a timestamp plus a measured number OR a concrete heard/seen observation — uncited claims will be programmatically dropped.`,
          input: [
            {
              type: 'text',
              text: `Write a sharp, honest CASE STUDY and COPYABLE TEMPLATE for "${body.title || 'Reel'}" (${durationSec.toFixed(2)}s, source: ${body.sourceLabel || 'unknown'}).

CONTEXT & PERFORMANCE RATIOS:
${JSON.stringify({ context: body.context ?? null, ratios: body.contextRatios ?? null })}

MEASURED DATA (DSP truth — null if link-only):
${JSON.stringify(body.measuredSummary ?? null)}

WATCH + LISTEN DATA (AI observations):
${JSON.stringify(body.aiSummary ?? null)}

Requirements (STRICT — uncited items are automatically dropped):
1. hook (0–3 s): whatGrabs, trigger, whyStopScrolling, evidence (MUST cite timestamp + measured number or seen/heard detail).
2. retention: risk points across the duration with timeSec, dropOffRisk (low|med|high), deviceUsed, evidence (cite timestamp + detail).
3. structure: sections[], midpointTurn, payoffRevealTime, ending, loopAssessment (cite loop frame similarity % if measured).
4. soundStrategy: musicRole (clock|backing|hybrid), foleyAsPercussion, lyricsMapToPicture, evidence.
5. lookStrategy: saturatedVsNeutral, gradeFit, evidence (cite measured contrast/saturation/warmCool if available).
6. whyItWorked: 5 to 7 ranked reasons. EVERY reason MUST have a valid timestampSec (0..${durationSec.toFixed(2)}), concrete seenOrHeard, AND measuredNumber (or explicitly "not measured (AI only link)" if link-only).
7. weaknessesAndImitatorMistakes: 3–5 concrete evidence-backed items (include timestamp or metric in each).
8. shareAndCommentTriggers: 2–4 concrete items (include timestamp or seen/heard trigger in each).
${barInstructions}
10. template.rules: 8–12 actionable rules, EVERY rule MUST have concrete evidence.`,
            },
          ],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: CASE_STUDY_AND_TEMPLATE_SCHEMA,
          },
          generation_config: { thinking_level: 'low' },
        })
      );

      const csUsage = extractInteractionUsage(interaction);
      const usageCall: UsageCallEntry = {
        step: 'case-study',
        model: modelOpt.modelId,
        ...csUsage,
        costUsd: calcCostUsd(modelOpt, csUsage.inputTokens, csUsage.outputTokens),
      };

      const parsed = parseStrictJson(interaction.output_text);
      const csRaw = (parsed.caseStudy ?? {}) as Record<string, unknown>;
      const tplRaw = (parsed.template ?? {}) as Record<string, unknown>;

      // Programmatically DROP uncited claims in whyItWorked, retention, and template.rules
      const whyItWorked = (Array.isArray(csRaw.whyItWorked) ? csRaw.whyItWorked : [])
        .map((item: unknown, i: number) => {
          const it = (item ?? {}) as Record<string, unknown>;
          const ts = Number(it.timestampSec);
          const seenOrHeard = String(it.seenOrHeard ?? '').trim();
          const measuredNumber = String(it.measuredNumber ?? '').trim();
          const reason = String(it.reason ?? '').trim();
          return {
            rank: Number.isInteger(it.rank) ? Number(it.rank) : i + 1,
            reason,
            timestampSec: Number.isFinite(ts) ? round2(ts) : NaN,
            seenOrHeard,
            measuredNumber: measuredNumber || 'not measured',
            source: 'ai' as const,
            confidence: normConf(it.confidence, 'med'),
          };
        })
        .filter((it) => {
          const validTs =
            Number.isFinite(it.timestampSec) &&
            it.timestampSec >= 0 &&
            (durationSec <= 0 || it.timestampSec <= durationSec + 0.5);
          const hasEvidence = hasConcreteCitation(it.seenOrHeard) || hasConcreteCitation(it.measuredNumber);
          return Boolean(it.reason) && validTs && hasEvidence;
        })
        .map((it, idx) => ({ ...it, rank: idx + 1 }));

      const retention = (Array.isArray(csRaw.retention) ? csRaw.retention : [])
        .map((r: unknown) => {
          const item = (r ?? {}) as Record<string, unknown>;
          return {
            timeSec: round2(Math.max(0, Number(item.timeSec ?? 0) || 0)),
            dropOffRisk: (['low', 'med', 'high'].includes(String(item.dropOffRisk))
              ? String(item.dropOffRisk)
              : 'med') as 'low' | 'med' | 'high',
            deviceUsed: String(item.deviceUsed ?? '').trim(),
            evidence: String(item.evidence ?? '').trim(),
            confidence: normConf(item.confidence, 'med'),
          };
        })
        .filter((r) => hasConcreteCitation(r.deviceUsed) && hasConcreteCitation(r.evidence));

      const rawRules = Array.isArray(tplRaw.rules) ? tplRaw.rules : [];
      const rules = rawRules
        .map((r: unknown) => {
          const item = (r ?? {}) as Record<string, unknown>;
          return {
            rule: String(item.rule ?? '').trim(),
            evidence: String(item.evidence ?? '').trim(),
            confidence: normConf(item.confidence, 'med'),
          };
        })
        .filter((r) => Boolean(r.rule) && hasConcreteCitation(r.evidence));

      // Enforce 1 row per measured bar when measuredBars exist
      const rawBeatSheet = Array.isArray(tplRaw.beatSheet) ? tplRaw.beatSheet : [];
      let beatSheet;
      if (measuredBars.length > 0) {
        beatSheet = measuredBars.map((bar) => {
          const match = rawBeatSheet.find((s: unknown) => {
            const obj = (s ?? {}) as Record<string, unknown>;
            return Number(obj.barNumber) === bar.bar;
          }) as Record<string, unknown> | undefined;
          const fallbackMatch =
            match ??
            (rawBeatSheet.find((s: unknown) => {
              const obj = (s ?? {}) as Record<string, unknown>;
              return Math.abs(Number(obj.second ?? -99) - bar.startSec) < 0.8;
            }) as Record<string, unknown> | undefined);
          return {
            barNumber: bar.bar,
            second: round2(bar.startSec),
            timeLabel: `${bar.startSec.toFixed(2)}s`,
            beatBar: `Bar ${bar.bar}`,
            lyricPhrase: String(fallbackMatch?.lyricPhrase ?? '—'),
            actionType: String(fallbackMatch?.actionType ?? '—'),
            shotType: String(fallbackMatch?.shotType ?? '—'),
            text: String(fallbackMatch?.text ?? '—'),
            sound: String(fallbackMatch?.sound ?? '—'),
          };
        });
      } else {
        beatSheet = rawBeatSheet.map((s: unknown, i: number) => {
          const obj = (s ?? {}) as Record<string, unknown>;
          const sec = round2(Math.max(0, Number(obj.second ?? i) || i));
          return {
            barNumber: Number.isInteger(obj.barNumber) ? Number(obj.barNumber) : i + 1,
            second: sec,
            timeLabel: String(obj.timeLabel || `${sec.toFixed(2)}s`),
            beatBar: String(obj.beatBar || `Slot ${i + 1}`),
            lyricPhrase: String(obj.lyricPhrase ?? '—'),
            actionType: String(obj.actionType ?? '—'),
            shotType: String(obj.shotType ?? '—'),
            text: String(obj.text ?? '—'),
            sound: String(obj.sound ?? '—'),
          };
        });
      }

      job.data = {
        caseStudy: {
          source: 'ai',
          confidence: normConf(csRaw.confidence, 'med'),
          generatedAt: new Date().toISOString(),
          hook: csRaw.hook,
          retention,
          structure: csRaw.structure,
          soundStrategy: csRaw.soundStrategy,
          lookStrategy: csRaw.lookStrategy,
          whyItWorked,
          weaknessesAndImitatorMistakes: Array.isArray(csRaw.weaknessesAndImitatorMistakes)
            ? csRaw.weaknessesAndImitatorMistakes.map(String).filter((s) => s.trim().length > 0)
            : [],
          shareAndCommentTriggers: Array.isArray(csRaw.shareAndCommentTriggers)
            ? csRaw.shareAndCommentTriggers.map(String).filter((s) => s.trim().length > 0)
            : [],
        },
        template: {
          source: 'ai',
          confidence: normConf(tplRaw.confidence, 'med'),
          barBased: measuredBars.length > 0,
          beatSheet,
          rules,
        },
        usageCall,
        modelUsed: modelOpt.modelId,
      };
      job.status = 'done';
      job.message = 'Case study & template ready.';
    } catch (err) {
      console.error('[case-study] error:', err);
      const mapped = formatUpstreamError(err, modelOpt.modelId);
      job.status = 'error';
      job.error = mapped.message;
    }
  })();
});

/**
 * Adapt Box: maps every bar/slot of a saved template beat sheet to the user's niche/content.
 */
app.post('/api/template/adapt', async (req, res) => {
  const body = (req.body ?? {}) as {
    niche?: string;
    modelTier?: string;
    model?: string;
    beatSheet?: Array<{
      second: number;
      barNumber?: number;
      timeLabel: string;
      actionType: string;
      shotType: string;
      text: string;
      sound: string;
    }>;
  };

  if (!body.niche || !Array.isArray(body.beatSheet) || !body.beatSheet.length) {
    res.status(400).json({ error: 'Enter your niche/content and make sure the beat sheet exists.' });
    return;
  }

  const modelOpt = resolveServerModel(body.modelTier ?? body.model);

  try {
    const ai = getAiClient();
    const interaction = await runWithTransientRetry(() =>
      ai.interactions.create({
        model: modelOpt.modelId,
        store: false,
        stream: false,
        system_instruction: `${SYSTEM_HONESTY_RULE} Adapt a proven reel beat sheet bar-by-bar to the user’s niche/content. Keep each adapted slot specific, shootable, and concise (1 short sentence).`,
        input: [
          {
            type: 'text',
            text: `USER NICHE / CONTENT: "${String(body.niche ?? '').trim()}"

TEMPLATE BEAT SHEET:
${JSON.stringify(body.beatSheet)}

Map every slot's "second" and "barNumber" to concrete "adaptedContent" tailored to the user's niche.`,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: TEMPLATE_ADAPT_SCHEMA,
        },
        generation_config: { thinking_level: 'low' },
      })
    );
    const parsed = parseStrictJson(interaction.output_text);
    const aUsage = extractInteractionUsage(interaction);
    res.json({
      adaptedForNiche: String(body.niche ?? '').trim(),
      adaptedSlots: Array.isArray(parsed.adaptedSlots) ? parsed.adaptedSlots : [],
      usageCall: {
        step: 'template-adapt',
        model: modelOpt.modelId,
        ...aUsage,
        costUsd: calcCostUsd(modelOpt, aUsage.inputTokens, aUsage.outputTokens),
      },
    });
  } catch (err) {
    const mapped = formatUpstreamError(err, modelOpt.modelId);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

// Always return JSON for Express middleware errors
app.use(
  (
    err: { status?: number; statusCode?: number; type?: string; message?: string },
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (req.path.startsWith('/api/') && !res.headersSent) {
      const status = err?.status || err?.statusCode || (err?.type === 'entity.too.large' ? 413 : 500);
      res.status(status).json({
        error:
          err?.type === 'entity.too.large'
            ? 'Upload payload exceeds server size limit (26 MB video max).'
            : err?.message || 'Unexpected server error.',
      });
      return;
    }
    next(err);
  }
);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

async function startServer() {
  if (isProd) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
    app.get('*', async (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      try {
        const indexPath = path.resolve(__dirname, 'index.html');
        let html = fs.readFileSync(indexPath, 'utf-8');
        html = await vite.transformIndexHtml(req.originalUrl, html);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (err) {
        next(err);
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Cutline case-study server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
