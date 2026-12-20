export type ModelTier = 'accurate' | 'best' | 'cheap';

export interface ModelOption {
  tier: ModelTier;
  label: string;
  modelId: string;
  shortDesc: string;
  inputUsdPer1M: number;
  outputUsdPer1M: number;
  requiresPaidKey?: boolean;
}

export const MODEL_STORAGE_KEY = 'cutline_model_tier';
export const DEFAULT_MODEL_TIER: ModelTier = 'accurate';

export const MODEL_OPTIONS: Record<ModelTier, ModelOption> = {
  accurate: {
    tier: 'accurate',
    label: 'Accurate',
    modelId: 'gemini-helium',
    shortDesc: 'Balanced accuracy & speed (Gemini Flash, default)',
    inputUsdPer1M: 0.30,
    outputUsdPer1M: 2.50,
  },
  best: {
    tier: 'best',
    label: 'Best',
    modelId: 'gemini-4-neon',
    shortDesc: 'Gemini Pro tier (paid API key)',
    inputUsdPer1M: 1.25,
    outputUsdPer1M: 10.00,
    requiresPaidKey: true,
  },
  cheap: {
    tier: 'cheap',
    label: 'Cheap',
    modelId: 'gemini-3.5-flash-lite',
    shortDesc: 'Lowest cost & fastest',
    inputUsdPer1M: 0.10,
    outputUsdPer1M: 0.40,
  },
};

export const MODEL_OPTION_LIST: ModelOption[] = [
  MODEL_OPTIONS.accurate,
  MODEL_OPTIONS.best,
  MODEL_OPTIONS.cheap,
];

export function resolveModelOption(tierOrId?: string | null): ModelOption {
  const key = String(tierOrId ?? '').toLowerCase().trim();
  if (key === 'accurate' || key === 'best' || key === 'cheap') {
    return MODEL_OPTIONS[key];
  }
  const byId = MODEL_OPTION_LIST.find((m) => m.modelId.toLowerCase() === key);
  if (byId) return byId;
  return MODEL_OPTIONS[DEFAULT_MODEL_TIER];
}

export function loadSavedModelTier(): ModelTier {
  try {
    const raw = localStorage.getItem(MODEL_STORAGE_KEY);
    if (raw === 'accurate' || raw === 'best' || raw === 'cheap') return raw;
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_MODEL_TIER;
}

export function saveModelTier(tier: ModelTier): void {
  try {
    localStorage.setItem(MODEL_STORAGE_KEY, tier);
  } catch {
    // Ignore storage errors
  }
}

export interface RunCostEstimate {
  tier: ModelTier;
  modelId: string;
  estInputTokens: number;
  estOutputTokens: number;
  estTotalTokens: number;
  estCostUsd: number;
}

/**
 * Estimates total tokens and USD cost before a Cutline run.
 * Approximations: ~260 tokens/frame for video, ~32 tokens/sec for audio,
 * plus system/measured context prompt overhead and structured JSON outputs.
 */
export function estimateRunCost(
  tier: ModelTier,
  params: {
    durationSec: number;
    fps: number;
    hasAudio?: boolean;
    isLinkOnly?: boolean;
    includeAudioFirst?: boolean;
    includeCaseStudy?: boolean;
    includeVerifier?: boolean;
  }
): RunCostEstimate {
  const opt = MODEL_OPTIONS[tier] ?? MODEL_OPTIONS[DEFAULT_MODEL_TIER];
  const dur = Math.max(5, Math.min(180, params.durationSec || 25));
  const fps = Math.max(5, Math.min(8, params.fps || 5));
  const windowCount = params.isLinkOnly ? 1 : Math.max(1, Math.ceil(dur / 10));

  const videoTokens = Math.round(dur * fps * 260);
  const audioTokens = params.hasAudio === false ? 0 : Math.round(dur * 32);

  let estInputTokens = videoTokens + audioTokens + windowCount * 900;
  let estOutputTokens = windowCount * 1100;

  if (params.includeAudioFirst && !params.isLinkOnly && params.hasAudio !== false) {
    // Full audio sent once separately
    estInputTokens += audioTokens + 700;
    estOutputTokens += 700;
  }
  if (params.includeVerifier !== false) {
    estInputTokens += 1600;
    estOutputTokens += 450;
  }
  if (params.includeCaseStudy !== false) {
    estInputTokens += 2400;
    estOutputTokens += 1800;
  }

  const estTotalTokens = estInputTokens + estOutputTokens;
  const estCostUsd = computeActualCostUsd(opt.tier, estInputTokens, estOutputTokens);

  return {
    tier: opt.tier,
    modelId: opt.modelId,
    estInputTokens,
    estOutputTokens,
    estTotalTokens,
    estCostUsd,
  };
}

export function computeActualCostUsd(
  tierOrModelId: string | undefined,
  inputTokens: number,
  outputTokens: number
): number {
  const opt = resolveModelOption(tierOrModelId);
  const cost =
    (Math.max(0, inputTokens) / 1_000_000) * opt.inputUsdPer1M +
    (Math.max(0, outputTokens) / 1_000_000) * opt.outputUsdPer1M;
  return Math.round(cost * 100000) / 100000;
}

export function formatUsd(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return '$0.000';
  if (usd < 0.001) return `<$0.001`;
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(3)}`;
}

export function formatTokensCompact(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return '0';
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`;
  return String(Math.round(tokens));
}
