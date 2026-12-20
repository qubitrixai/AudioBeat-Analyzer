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
const MODEL_NAME = 'gemini-3.5-flash-lite';
const MAX_WINDOW_SEC = 10;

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

const WINDOW_ANNOTATION_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    genre: { type: 'string' },
    overallStyle: { type: 'string' },
    musicMood: { type: 'string' },
    musicalKey: { type: 'string' },
    instruments: { type: 'array', items: { type: 'string' } },
    song: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Use "unidentified" if not certain.' },
        artist: { type: 'string', description: 'Use "unidentified" if not certain.' },
        hasVocals: { type: 'boolean' },
        genre: { type: 'string' },
        mood: { type: 'string' },
        confidence: CONF_SCHEMA,
      },
    },
    voice: {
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
    },
    cutDescriptions: {
      type: 'array',
      description: 'Descriptions ONLY for each measured cut index provided. Never change measured timestamps.',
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
          lightingSetup: { type: 'string', description: 'Key direction, hard/soft, practicals.' },
          composition: { type: 'string', description: 'Center lane, rule of thirds, negative space.' },
          transition: { type: 'string' },
          transitionWhy: { type: 'string' },
          visualDescription: { type: 'string' },
          audioTrigger: { type: 'string' },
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
      description: '0-10 score per second in this window.',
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
  required: ['summary', 'cutDescriptions', 'lyricPhrases', 'nonMusicSounds', 'onScreenActions', 'onScreenText', 'emotionCurve'],
};

const YOUTUBE_LINK_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    summary: { type: 'string' },
    durationSeconds: { type: 'number' },
    genre: { type: 'string' },
    overallStyle: { type: 'string' },
    musicMood: { type: 'string' },
    musicalKey: { type: 'string' },
    estimatedBpm: { type: 'number' },
    instruments: { type: 'array', items: { type: 'string' } },
    song: WINDOW_ANNOTATION_SCHEMA.properties.song,
    voice: WINDOW_ANNOTATION_SCHEMA.properties.voice,
    cuts: {
      type: 'array',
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
        required: ['index', 'timestampSec', 'endSec', 'shotType', 'cameraMovement', 'transition', 'visualDescription', 'audioTrigger', 'confidence'],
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
  required: ['title', 'summary', 'durationSeconds', 'cuts', 'lyricPhrases', 'nonMusicSounds', 'onScreenActions', 'onScreenText', 'emotionCurve'],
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
              second: { type: 'integer' },
              timeLabel: { type: 'string' },
              beatBar: { type: 'string' },
              lyricPhrase: { type: 'string' },
              actionType: { type: 'string' },
              shotType: { type: 'string' },
              text: { type: 'string' },
              sound: { type: 'string' },
            },
            required: ['second', 'timeLabel', 'beatBar', 'lyricPhrase', 'actionType', 'shotType', 'text', 'sound'],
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
          second: { type: 'integer' },
          adaptedContent: { type: 'string' },
        },
        required: ['second', 'adaptedContent'],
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

function parseJsonSafe(rawText: string | undefined): Record<string, unknown> {
  if (!rawText) throw new Error('EMPTY_MODEL_RESPONSE');
  const trimmed = rawText.trim();
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) return JSON.parse(fenced[1].trim()) as Record<string, unknown>;
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
    }
    throw new Error('INVALID_JSON_RESPONSE');
  }
}

function formatUpstreamError(err: unknown): { status: number; message: string } {
  const errorObj = err as { status?: number; message?: string } | undefined;
  const msg = String(errorObj?.message || err || 'Unknown error');
  if (msg === 'MISSING_API_KEY') {
    return { status: 500, message: 'API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets.' };
  }
  if (msg === 'EMPTY_MODEL_RESPONSE' || msg === 'INVALID_JSON_RESPONSE') {
    return { status: 502, message: 'The model returned an incomplete JSON response. Try retrying the analysis.' };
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
    return { status: 429, message: 'Rate limit or quota reached. Wait briefly or switch to a billing-enabled key in Settings > Secrets.' };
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
    content: String(item.content ?? item.visualDescription ?? ''),
    shotType: String(item.shotType ?? 'Shot'),
    angle: String(item.angle ?? 'eye level'),
    cameraMovement: String(item.cameraMovement ?? 'Static'),
    action: String(item.action ?? ''),
    bodyInFrame: String(item.bodyInFrame ?? 'not visible'),
    depthOfField: String(item.depthOfField ?? 'medium'),
    lightingSetup: String(item.lightingSetup ?? 'not visible'),
    composition: String(item.composition ?? 'not visible'),
    transition: String(item.transition ?? 'hard_cut'),
    transitionWhy: String(item.transitionWhy ?? ''),
    visualDescription: String(item.visualDescription ?? item.content ?? ''),
    audioTrigger: String(item.audioTrigger ?? ''),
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
    genre: String(s.genre || fallbackGenre || 'Video'),
    mood: String(s.mood || fallbackMood || '—'),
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
      fontStyle: String(item.fontStyle ?? 'sans-serif'),
      size: String(item.size ?? 'medium'),
      color: String(item.color ?? 'white'),
      position: String(item.position ?? 'center'),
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

const app = express();
app.use(express.json({ limit: '40mb' }));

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
 * Primary Watch + Listen AI step:
 * Sends uploaded/tab-captured video + locked measured cuts/beats to Gemini
 * in <=10 s windows at fps >= 5. Never modifies measured numbers.
 */
app.post('/api/dissect/annotate', (req, res) => {
  const body = (req.body ?? {}) as {
    fileName?: string;
    mimeType?: string;
    base64Data?: string;
    durationSec?: number;
    fps?: number;
    bpm?: number;
    measuredCuts?: Array<{
      index: number;
      timestampSec: number;
      endSec: number;
      offsetMs?: number | null;
      barOffsetMs?: number | null;
      actionPeakSec?: number;
      onBeat?: boolean;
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

  const durationSec = Math.max(0.5, Number(body.durationSec ?? 10) || 10);
  const fps = Math.max(5, Math.min(8, Number(body.fps ?? 5) || 5));
  const cuts = Array.isArray(body.measuredCuts) ? body.measuredCuts : [];
  const beatGrid = Array.isArray(body.measuredBeatGrid) ? body.measuredBeatGrid : [];
  const bpm = Number(body.bpm ?? 0) || 0;

  const windows: Array<{ startSec: number; endSec: number }> = [];
  if (isVideo && durationSec > MAX_WINDOW_SEC) {
    for (let s = 0; s < durationSec; s += MAX_WINDOW_SEC) {
      const end = Math.min(durationSec, s + MAX_WINDOW_SEC);
      if (end - s >= 0.25) windows.push({ startSec: round2(s), endSec: round2(end) });
    }
  } else {
    windows.push({ startSec: 0, endSec: round2(durationSec) });
  }

  const job = createJob(`Watching + listening across ${windows.length} window${windows.length > 1 ? 's' : ''} at ${fps} fps...`);
  res.status(202).json({ jobId: job.id, status: 'running', message: job.message });

  const base64Data = body.base64Data;
  const fileName = body.fileName || 'Uploaded Media';

  void (async () => {
    try {
      const ai = getAiClient();
      const cutDescMap = new Map<number, ReturnType<typeof normalizeCutDesc>>();
      const lyricPhrases: ReturnType<typeof normalizeLyrics> = [];
      const nonMusicSounds: ReturnType<typeof normalizeSounds> = [];
      const onScreenActions: ReturnType<typeof normalizeActions> = [];
      const onScreenText: ReturnType<typeof normalizeText> = [];
      const emotionMap = new Map<number, ReturnType<typeof normalizeEmotions>[number]>();
      const instrumentsSet = new Set<string>();
      const editingRulesSet = new Set<string>();
      let summary = '';
      let genre = '';
      let overallStyle = '';
      let musicMood = '';
      let musicalKey = 'N/A';
      let colorAndLook = '';
      let audioMixNotes = '';
      let suggestedWorkflow = '';
      let song = normalizeSong({}, 'Video', '—');
      let voice = normalizeVoice({});

      for (let w = 0; w < windows.length; w++) {
        const win = windows[w];
        job.message = `Watching + listening window ${w + 1}/${windows.length} (${win.startSec.toFixed(1)}s–${win.endSec.toFixed(1)}s)...`;

        const winCuts = cuts.filter((c) => c.timestampSec < win.endSec && c.endSec > win.startSec);
        const winBars = beatGrid.filter((b) => b.isBarStart && b.timeSec >= win.startSec && b.timeSec <= win.endSec);

        const prompt = `You are a senior film editor & sound designer watching and listening to "${fileName}" (${win.startSec.toFixed(2)}s to ${win.endSec.toFixed(2)}s of a ${durationSec.toFixed(2)}s reel).
MEASURED DATA (DO NOT CHANGE THESE TIMESTAMPS — they are locked DSP truth):
- Measured BPM: ${bpm > 0 ? bpm : 'not measurable (no audio)'}
- Bar starts (4/4) in window: ${winBars.map((b) => `bar ${b.bar} @ ${b.timeSec.toFixed(2)}s`).join(', ') || 'none'}
- Measured cuts overlapping window:
${winCuts.map((c) => `  - cutIndex=${c.index}: ${c.timestampSec.toFixed(2)}s–${c.endSec.toFixed(2)}s (beatOffset=${c.offsetMs !== null && c.offsetMs !== undefined ? `${c.offsetMs}ms` : 'n/a'}, actionPeak=${c.actionPeakSec?.toFixed(2) ?? 'n/a'}s)`).join('\n') || '  - none'}

Strict honesty rules:
- Never invent. If something is not visible or audible, write "not visible" or "not audible". If unsure of a song title/artist, write "unidentified".
- Include confidence ("high"|"med"|"low") on every entry.
- Return valid JSON matching the schema:
  1. song (title, artist, hasVocals, genre, mood) & voice (hasVoice, spokenLines, tone, delivery, placement).
  2. cutDescriptions: one entry per cutIndex above (content, shotType, angle, cameraMovement, action, bodyInFrame, depthOfField, lightingSetup, composition, transition, transitionWhy, visualDescription, audioTrigger).
  3. lyricPhrases (startSec, endSec, text, speaker, onScreenDuring, actsOutLyrics).
  4. nonMusicSounds (foley/real sounds: knife, crack, pour, tap, whoosh, voice, with timestampSec and levelVsMusic: "above"|"level"|"under"). Return [] if none.
  5. onScreenActions & onScreenText (exactWords, fontStyle, size, color, position, startSec, endSec, animation).
  6. emotionCurve: one entry per integer second ${Math.floor(win.startSec)}..${Math.floor(win.endSec)} scoring curiosity, satisfaction, surprise, humor, awe (0–10).`;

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
            model: MODEL_NAME,
            store: false,
            stream: false,
            system_instruction:
              'You are an honest, forensic reel analyst. Watch every frame AND listen to every sound. Never modify measured timestamps and never fabricate unidentified songs or sounds. Output valid JSON.',
            input: [mediaBlock, { type: 'text', text: prompt }],
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: WINDOW_ANNOTATION_SCHEMA,
            },
            generation_config: { thinking_level: 'low' },
          })
        );

        const parsed = parseJsonSafe(interaction.output_text);

        if (w === 0) {
          summary = String(parsed.summary ?? '');
          genre = String(parsed.genre ?? 'Reel');
          overallStyle = String(parsed.overallStyle ?? '');
          musicMood = String(parsed.musicMood ?? '—');
          musicalKey = String(parsed.musicalKey ?? 'N/A');
          colorAndLook = String(parsed.colorAndLook ?? '');
          audioMixNotes = String(parsed.audioMixNotes ?? '');
          suggestedWorkflow = String(parsed.suggestedWorkflow ?? '');
          song = normalizeSong(parsed.song, genre, musicMood);
          voice = normalizeVoice(parsed.voice);
        } else {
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
        lyricPhrases.push(...normalizeLyrics(parsed.lyricPhrases));
        nonMusicSounds.push(...normalizeSounds(parsed.nonMusicSounds));
        onScreenActions.push(...normalizeActions(parsed.onScreenActions));
        onScreenText.push(...normalizeText(parsed.onScreenText));
        for (const e of normalizeEmotions(parsed.emotionCurve)) {
          if (!emotionMap.has(e.second)) emotionMap.set(e.second, e);
        }
      }

      job.data = {
        ai: {
          source: 'ai',
          confidence: 'med',
          model: MODEL_NAME,
          videoFps: fps,
          windowSec: MAX_WINDOW_SEC,
          windowsProcessed: windows.length,
          summary: summary || 'Watch + listen breakdown complete.',
          genre: genre || 'Reel',
          overallStyle: overallStyle || 'Dynamic short-form edit',
          musicMood: musicMood || '—',
          musicalKey: musicalKey || 'N/A',
          instruments: Array.from(instrumentsSet),
          song,
          voice,
          cutDescriptions: Array.from(cutDescMap.values()).sort((a, b) => a.cutIndex - b.cutIndex),
          lyricPhrases: lyricPhrases.sort((a, b) => a.startSec - b.startSec),
          nonMusicSounds: nonMusicSounds.sort((a, b) => a.timestampSec - b.timestampSec),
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
      const mapped = formatUpstreamError(err);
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
        ? 'Gemini API cannot ingest Instagram URLs directly. Use "Capture from tab" to record the reel with audio, or upload the .mp4/.mov/.webm file.'
        : 'Unrecognized YouTube URL. Supported formats: youtube.com/watch?v=..., youtube.com/shorts/..., youtu.be/..., youtube.com/live/.... For other sites, use "Capture from tab" or upload the file.',
    });
    return;
  }

  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const isShortUrl = /\/shorts\//i.test(rawInputUrl);
  const fps = Math.max(5, Math.min(8, Number(body.fps) || (isShortUrl ? 6 : 5)));

  const job = createJob(`Sending YouTube link directly to Gemini (${fps} fps video + audio)...`);
  res.status(202).json({ jobId: job.id, status: 'running', message: job.message });

  void (async () => {
    try {
      const ai = getAiClient();
      const oembed = await fetchYouTubeOEmbed(canonicalUrl);
      job.message = `Gemini is watching and listening directly (${fps} fps)...`;

      const interaction = await runWithTransientRetry(() =>
        ai.interactions.create({
          model: MODEL_NAME,
          store: false,
          stream: false,
          system_instruction:
            'You are a forensic reel analyst. Watch the picture AND listen carefully to the full audio track. Never invent songs or claim millisecond DSP measurements. Use "unidentified" / "not visible" / "not audible" when unsure. Output valid JSON.',
          input: [
            { type: 'video', uri: canonicalUrl, mime_type: 'video/*', processing: { type: 'static', fps } },
            {
              type: 'text',
              text: `Analyze BOTH the video frames and the full audio track of ${oembed?.title ? `"${oembed.title}"` : canonicalUrl}.
1. List EVERY observed shot cut across the full video from 0.00s to the end (do not skip rapid cuts). Include timestampSec, endSec, content, shotType, angle, cameraMovement, action, bodyInFrame, depthOfField, lightingSetup, composition, transition, transitionWhy, visualDescription, audioTrigger, and confidence. Do NOT guess millisecond beat offsets.
2. Listen closely: song (title, artist, hasVocals, genre, mood — "unidentified" if unsure), voice (hasVoice, spokenLines, tone, delivery, placement), estimatedBpm (rough feel only), musicalKey, musicMood, instruments, lyricPhrases (with onScreenDuring & actsOutLyrics), and nonMusicSounds (with levelVsMusic: "above"|"level"|"under"; [] if none).
3. List onScreenActions, onScreenText (exactWords, fontStyle, size, color, position, startSec, endSec, animation), and emotionCurve (0-10 per second for curiosity, satisfaction, surprise, humor, awe).
4. Provide editingRules, colorAndLook, audioMixNotes, suggestedWorkflow. Return valid JSON.`,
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

      const parsed = parseJsonSafe(interaction.output_text);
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
      const musicMood = String(parsed.musicMood ?? '—');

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
        audioWarning:
          'AI only (link) — Gemini watched and heard the YouTube link directly, but beat offsets, sync %, colour, and LUFS are not measured without capturing or uploading.',
        measured: null,
        youtubeEstimatedCuts: cuts.map(({ _full: _omit, ...rest }) => rest),
        youtubeEstimatedBpm: Number(parsed.estimatedBpm ?? 0) || 0,
        ai: {
          source: 'ai',
          confidence: 'med',
          model: MODEL_NAME,
          videoFps: fps,
          windowSec: durationSec,
          windowsProcessed: 1,
          summary: String(parsed.summary ?? ''),
          genre,
          overallStyle: String(parsed.overallStyle ?? ''),
          musicMood,
          musicalKey: String(parsed.musicalKey ?? 'N/A'),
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
      const mapped = formatUpstreamError(err);
      job.status = 'error';
      job.error = mapped.message;
    }
  })();
});

/**
 * Case Study + Reusable Template generator:
 * Reasons over measured data + watched/heard AI data + context ratios.
 * Every claim MUST cite timestamp + seen/heard + measured number.
 */
app.post('/api/case-study', (req, res) => {
  const body = (req.body ?? {}) as {
    title?: string;
    durationSec?: number;
    sourceLabel?: string;
    context?: Record<string, unknown>;
    contextRatios?: Record<string, unknown>;
    measuredSummary?: Record<string, unknown> | null;
    aiSummary?: Record<string, unknown> | null;
  };

  if (!body.aiSummary && !body.measuredSummary) {
    res.status(400).json({ error: 'Provide measured or AI breakdown data first.' });
    return;
  }

  const job = createJob('Generating evidence-backed case study & reusable template...');
  res.status(202).json({ jobId: job.id, status: 'running', message: job.message });

  void (async () => {
    try {
      const ai = getAiClient();
      const interaction = await runWithTransientRetry(() =>
        ai.interactions.create({
          model: MODEL_NAME,
          store: false,
          stream: false,
          system_instruction:
            'You are a world-class short-form creative strategist writing a forensic reel case study and reusable creator template. Every claim MUST cite timestamp + what is seen/heard + the measured number behind it (or explicitly state "not measured (AI only link)" when missing). Never invent metrics. Output valid JSON.',
          input: [
            {
              type: 'text',
              text: `Write a sharp, honest CASE STUDY and COPYABLE TEMPLATE for "${body.title || 'Reel'}" (${Number(body.durationSec ?? 0).toFixed(2)}s, source: ${body.sourceLabel || 'unknown'}).

CONTEXT & PERFORMANCE RATIOS:
${JSON.stringify({ context: body.context ?? null, ratios: body.contextRatios ?? null })}

MEASURED DATA (DSP truth — null if link-only):
${JSON.stringify(body.measuredSummary ?? null)}

WATCH + LISTEN DATA (AI observations):
${JSON.stringify(body.aiSummary ?? null)}

Requirements:
1. hook (0–3 s): whatGrabs, trigger, whyStopScrolling, evidence (cite timestamp + number).
2. retention: risk points across the duration with dropOffRisk (low|med|high), deviceUsed, evidence.
3. structure: sections[], midpointTurn, payoffRevealTime, ending, loopAssessment (cite loop frame similarity % if measured!).
4. soundStrategy: musicRole (clock|backing|hybrid), foleyAsPercussion, lyricsMapToPicture, evidence.
5. lookStrategy: saturatedVsNeutral, gradeFit, evidence (cite measured contrast/saturation/warmCool if available).
6. whyItWorked: 5 to 7 ranked reasons, each with timestampSec, seenOrHeard, measuredNumber, confidence.
7. weaknessesAndImitatorMistakes: 3–5 concrete things that could be weaker or imitators mess up.
8. shareAndCommentTriggers: 2–4 concrete reasons people share or comment.
9. template.beatSheet: second-by-second slots covering the reel (up to 35 slots; group evenly if >35s), each with second, timeLabel, beatBar, lyricPhrase, actionType, shotType, text, sound.
10. template.rules: 8–12 actionable, memorable rules (e.g., "Cut on the impact frame"), each with evidence.`,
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

      const parsed = parseJsonSafe(interaction.output_text);
      const csRaw = (parsed.caseStudy ?? {}) as Record<string, unknown>;
      const tplRaw = (parsed.template ?? {}) as Record<string, unknown>;

      job.data = {
        caseStudy: {
          source: 'ai',
          confidence: normConf(csRaw.confidence, 'med'),
          generatedAt: new Date().toISOString(),
          hook: csRaw.hook,
          retention: Array.isArray(csRaw.retention) ? csRaw.retention : [],
          structure: csRaw.structure,
          soundStrategy: csRaw.soundStrategy,
          lookStrategy: csRaw.lookStrategy,
          whyItWorked: Array.isArray(csRaw.whyItWorked)
            ? csRaw.whyItWorked.map((item: unknown, i: number) => {
                const it = (item ?? {}) as Record<string, unknown>;
                return {
                  rank: Number.isInteger(it.rank) ? Number(it.rank) : i + 1,
                  reason: String(it.reason ?? ''),
                  timestampSec: round2(Number(it.timestampSec ?? 0) || 0),
                  seenOrHeard: String(it.seenOrHeard ?? ''),
                  measuredNumber: String(it.measuredNumber ?? 'not measured'),
                  source: 'ai',
                  confidence: normConf(it.confidence, 'med'),
                };
              })
            : [],
          weaknessesAndImitatorMistakes: Array.isArray(csRaw.weaknessesAndImitatorMistakes)
            ? csRaw.weaknessesAndImitatorMistakes.map(String)
            : [],
          shareAndCommentTriggers: Array.isArray(csRaw.shareAndCommentTriggers)
            ? csRaw.shareAndCommentTriggers.map(String)
            : [],
        },
        template: {
          source: 'ai',
          confidence: normConf(tplRaw.confidence, 'med'),
          beatSheet: Array.isArray(tplRaw.beatSheet) ? tplRaw.beatSheet : [],
          rules: Array.isArray(tplRaw.rules) ? tplRaw.rules : [],
        },
      };
      job.status = 'done';
      job.message = 'Case study & template ready.';
    } catch (err) {
      console.error('[case-study] error:', err);
      const mapped = formatUpstreamError(err);
      job.status = 'error';
      job.error = mapped.message;
    }
  })();
});

/**
 * Adapt Box: maps every slot of a saved template beat sheet to the user's niche/content.
 */
app.post('/api/template/adapt', async (req, res) => {
  const body = (req.body ?? {}) as {
    niche?: string;
    beatSheet?: Array<{
      second: number;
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

  try {
    const ai = getAiClient();
    const interaction = await runWithTransientRetry(() =>
      ai.interactions.create({
        model: MODEL_NAME,
        store: false,
        stream: false,
        system_instruction:
          'Adapt a proven reel beat sheet slot-by-slot to the user’s niche/content. Keep each adapted slot specific, shootable, and concise (1 short sentence). Return valid JSON.',
        input: [
          {
            type: 'text',
            text: `USER NICHE / CONTENT: "${String(body.niche ?? '').trim()}"

TEMPLATE BEAT SHEET:
${JSON.stringify(body.beatSheet)}

Map every slot's "second" to concrete "adaptedContent" tailored to the user's niche.`,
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
    const parsed = parseJsonSafe(interaction.output_text);
    res.json({
      adaptedForNiche: body.niche.trim(),
      adaptedSlots: Array.isArray(parsed.adaptedSlots) ? parsed.adaptedSlots : [],
    });
  } catch (err) {
    const mapped = formatUpstreamError(err);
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
