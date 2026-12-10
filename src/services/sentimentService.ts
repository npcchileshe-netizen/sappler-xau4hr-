import type { MarketSentimentReport, SentimentBias } from '../types/argon';

export const SENTIMENT_TIMEOUT_MS = 30_000;
export const MAX_RETRY_ATTEMPTS = 0;
export const BASE_BACKOFF_MS = 0;
export const SENTIMENT_CACHE_STORAGE_KEY = 'sappler_sentiment_cache_v1';
const LEGACY_CACHE_STORAGE_KEY = 'argon_trade_cache_v1_last_sentiment_v1';

export interface SentimentAssetSnapshot {
  symbol: string;
  name: string;
  price: number;
  changePercent24h: number;
}

export interface SentimentFetchParams {
  headlines: string[];
  assets: SentimentAssetSnapshot[];
  customHeadline?: string;
}

export interface SentimentFetchOptions {
  timeoutMs?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  signal?: AbortSignal;
}

export interface CachedSentimentEntry {
  report: MarketSentimentReport;
  cachedAtEpochMs: number;
  cachedAtIso: string;
}

export type SentimentFetchResult =
  | {
      status: 'success';
      report: MarketSentimentReport;
      isStale: false;
      cachedAtEpochMs: number;
      attempts: number;
      latencyMs: number;
    }
  | {
      status: 'stale_cache';
      report: MarketSentimentReport;
      isStale: true;
      cachedAtEpochMs: number;
      staleReason: string;
      attempts: number;
      latencyMs: number;
    }
  | {
      status: 'aborted';
    }
  | {
      status: 'error';
      message: string;
      retryable: boolean;
      httpStatus: number | null;
      attempts: number;
      latencyMs: number;
    };

function isValidSentimentReport(value: unknown): value is MarketSentimentReport {
  if (!value || typeof value !== 'object') return false;
  const r = value as Partial<MarketSentimentReport>;
  return (
    (r.overallBias === 'BULLISH' || r.overallBias === 'BEARISH') &&
    typeof r.overallConfidence === 'number' &&
    typeof r.macroSummary === 'string' &&
    Array.isArray(r.assets) &&
    r.assets.length > 0 &&
    typeof r.analyzedAtUtc === 'string'
  );
}

export function readCachedSentiment(): CachedSentimentEntry | null {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return null;
  }

  try {
    const raw = localStorage.getItem(SENTIMENT_CACHE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CachedSentimentEntry>;
      if (
        parsed &&
        isValidSentimentReport(parsed.report) &&
        typeof parsed.cachedAtEpochMs === 'number' &&
        Number.isFinite(parsed.cachedAtEpochMs)
      ) {
        return {
          report: parsed.report,
          cachedAtEpochMs: parsed.cachedAtEpochMs,
          cachedAtIso:
            typeof parsed.cachedAtIso === 'string'
              ? parsed.cachedAtIso
              : new Date(parsed.cachedAtEpochMs).toISOString(),
        };
      }
    }

    const legacyRaw = localStorage.getItem(LEGACY_CACHE_STORAGE_KEY);
    if (legacyRaw) {
      const legacyParsed = JSON.parse(legacyRaw) as unknown;
      if (isValidSentimentReport(legacyParsed)) {
        const now = Date.now();
        const migrated: CachedSentimentEntry = {
          report: legacyParsed,
          cachedAtEpochMs: now,
          cachedAtIso: new Date(now).toISOString(),
        };
        writeCachedSentiment(legacyParsed, now);
        localStorage.removeItem(LEGACY_CACHE_STORAGE_KEY);
        return migrated;
      }
    }
  } catch {
    return null;
  }

  return null;
}

export function writeCachedSentiment(
  report: MarketSentimentReport,
  timestampMs = Date.now()
): CachedSentimentEntry {
  const entry: CachedSentimentEntry = {
    report,
    cachedAtEpochMs: timestampMs,
    cachedAtIso: new Date(timestampMs).toISOString(),
  };

  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(SENTIMENT_CACHE_STORAGE_KEY, JSON.stringify(entry));
    } catch {
      // Ignore storage quota or private-mode restrictions
    }
  }

  return entry;
}

export function clearCachedSentiment(): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(SENTIMENT_CACHE_STORAGE_KEY);
    localStorage.removeItem(LEGACY_CACHE_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export function cancelPendingSentimentFetch(): void {
  // Deterministic local scoring completes synchronously; no pending network requests to cancel.
}

const DEFAULT_ASSETS: SentimentAssetSnapshot[] = [
  { symbol: 'XAU/USD', name: 'Gold Spot / US Dollar', price: 3875.33, changePercent24h: 0 },
  { symbol: 'EUR/USD', name: 'Euro / US Dollar', price: 1.0854, changePercent24h: 0 },
  { symbol: 'GBP/USD', name: 'British Pound / US Dollar', price: 1.2982, changePercent24h: 0 },
  { symbol: 'USD/JPY', name: 'US Dollar / Japanese Yen', price: 153.25, changePercent24h: 0 },
  { symbol: 'XAG/USD', name: 'Spot Silver', price: 33.75, changePercent24h: 0 },
  { symbol: 'US10Y', name: 'US 10Y Benchmark Treasury Yield', price: 4.285, changePercent24h: 0 },
];

const DOVISH_GOLD_BULL_REGEX =
  /\b(cut|cuts|dovish|pause|cool|cooling|slow|slowing|safe[- ]haven|geopolit|tension|war|gold\s+(?:rall|surg|ris|climb|jump|record|high)|central bank buy|dollar\s+(?:fall|drop|slip|weak)|yields?\s+(?:fall|drop|slip|retreat))\b/i;

const HAWKISH_USD_BULL_REGEX =
  /\b(hike|hikes|hawkish|hotter|hot\s+cpi|sticky\s+inflation|higher\s+for\s+longer|strong\s+(?:jobs|payroll|nfp|dollar)|dollar\s+(?:rall|surg|ris|gain|climb)|yields?\s+(?:surg|ris|jump|climb)|gold\s+(?:drop|fall|slump|slip|retreat))\b/i;

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

function scoreHeadlineMacroImpulse(headline: string): number {
  let score = 0;
  if (DOVISH_GOLD_BULL_REGEX.test(headline)) score += 1;
  if (HAWKISH_USD_BULL_REGEX.test(headline)) score -= 1;
  return score;
}

function pickHeadlineForAsset(symbol: string, headlines: string[]): string {
  if (headlines.length === 0) return 'Live quote momentum & deterministic cross-asset matrix';
  const patterns: Record<string, RegExp> = {
    'XAU/USD': /gold|xau|bullion|fed|cpi|inflation|yield|safe[- ]haven/i,
    'XAG/USD': /silver|xag|gold|metal|bullion|fed|cpi/i,
    'EUR/USD': /ecb|euro|eur|dollar|fed|cpi/i,
    'GBP/USD': /boe|uk|pound|sterling|gbp|dollar|fed/i,
    'USD/JPY': /boj|yen|japan|jpy|treasury|yield|dollar|fed/i,
    US10Y: /yield|treasury|bond|fed|fomc|cpi|inflation|payroll|nfp/i,
  };
  const rx = patterns[symbol];
  if (rx) {
    const match = headlines.find((h) => rx.test(h));
    if (match) return match;
  }
  return headlines[0];
}

function computeDeterministicSentiment(params: SentimentFetchParams): MarketSentimentReport {
  const startMs = Date.now();
  const safeHeadlines = Array.isArray(params?.headlines) ? params.headlines : [];
  const trimmedCustom = params?.customHeadline?.trim().slice(0, 180) || '';

  const finalHeadlines: string[] = [];
  if (trimmedCustom) {
    finalHeadlines.push(`BREAKING: ${trimmedCustom}`);
  }
  for (const h of safeHeadlines) {
    if (finalHeadlines.length >= 8) break;
    if (typeof h === 'string' && h.trim().length > 0) {
      finalHeadlines.push(h.trim().slice(0, 150));
    }
  }

  const assetSnapshots =
    Array.isArray(params?.assets) && params.assets.length > 0
      ? params.assets.slice(0, 6).map((a, idx) => ({
          symbol: a.symbol || DEFAULT_ASSETS[idx]?.symbol || 'XAU/USD',
          name: a.name || DEFAULT_ASSETS[idx]?.name || 'Asset',
          price: Number.isFinite(a.price) ? a.price : DEFAULT_ASSETS[idx]?.price ?? 0,
          changePercent24h: Number.isFinite(a.changePercent24h)
            ? a.changePercent24h
            : DEFAULT_ASSETS[idx]?.changePercent24h ?? 0,
        }))
      : DEFAULT_ASSETS;

  // Macro impulse: positive favors gold/metals/non-USD majors; negative favors USD/yields
  let macroGoldImpulse = 0;
  finalHeadlines.forEach((h, idx) => {
    const weight = idx === 0 && trimmedCustom ? 2 : 1;
    macroGoldImpulse += scoreHeadlineMacroImpulse(h) * weight;
  });

  const scoredAssets = assetSnapshots.map((snap) => {
    const isUsdOrYieldPositive = snap.symbol === 'USD/JPY' || snap.symbol === 'US10Y';
    const headlineTilt = isUsdOrYieldPositive ? -macroGoldImpulse : macroGoldImpulse;
    const priceMomentum = snap.changePercent24h * 22;
    const rawScore = priceMomentum + headlineTilt * 14;

    const sentiment: SentimentBias = rawScore >= 0 ? 'BULLISH' : 'BEARISH';
    const absScore = clampInt(Math.max(14, Math.abs(rawScore) + 18), 14, 92);
    const score = sentiment === 'BULLISH' ? absScore : -absScore;
    const confidencePercent = clampInt(54 + absScore * 0.42, 54, 92);

    const changeStr = `${snap.changePercent24h >= 0 ? '+' : ''}${snap.changePercent24h.toFixed(2)}%`;
    const driverDirection =
      sentiment === 'BULLISH' ? 'supportive momentum' : 'defensive pressure';
    const macroContext =
      headlineTilt > 0
        ? 'with supportive macro wire impulse'
        : headlineTilt < 0
          ? 'against hawkish macro headwinds'
          : 'driven primarily by session price momentum';

    return {
      symbol: snap.symbol,
      assetName: snap.name,
      sentiment,
      confidencePercent,
      score,
      keyDriver: `${snap.symbol} (${changeStr} 24h) shows ${driverDirection} ${macroContext}.`,
      headlineReference: pickHeadlineForAsset(snap.symbol, finalHeadlines),
    };
  });

  const avgScore =
    scoredAssets.reduce((acc, item) => acc + item.score, 0) / Math.max(1, scoredAssets.length);
  const overallBias: SentimentBias = avgScore >= 0 ? 'BULLISH' : 'BEARISH';
  const overallConfidence = clampInt(
    scoredAssets.reduce((acc, item) => acc + item.confidencePercent, 0) /
      Math.max(1, scoredAssets.length),
    54,
    92
  );

  const bullCount = scoredAssets.filter((a) => a.sentiment === 'BULLISH').length;
  const bearCount = scoredAssets.length - bullCount;
  const macroSummary =
    finalHeadlines.length > 0
      ? `Local macro sentiment engine evaluated ${finalHeadlines.length} wire headline(s) and 6 live quotes: ${bullCount} bullish vs ${bearCount} bearish assets (${overallBias} lean, ${overallConfidence}% rule conviction).`
      : `Local sentiment engine evaluated 6 live cross-asset quotes: ${bullCount} bullish vs ${bearCount} bearish assets (${overallBias} lean). Refresh the RSS wire to incorporate live headlines.`;

  const endMs = Date.now();
  return {
    overallBias,
    overallConfidence,
    macroSummary,
    analyzedHeadlineCount: finalHeadlines.length,
    analyzedHeadlines: finalHeadlines,
    assets: scoredAssets,
    analyzedAtUtc: `${new Date(endMs).toISOString().slice(11, 19)} UTC`,
    modelName: 'local-deterministic-macro-v1',
  };
}

export async function fetchMarketSentiment(
  params: SentimentFetchParams,
  options: SentimentFetchOptions = {}
): Promise<SentimentFetchResult> {
  if (options.signal?.aborted) {
    return { status: 'aborted' };
  }

  const startMs = Date.now();
  const report = computeDeterministicSentiment(params);
  const completedMs = Date.now();
  const cached = writeCachedSentiment(report, completedMs);

  return {
    status: 'success',
    report,
    isStale: false,
    cachedAtEpochMs: cached.cachedAtEpochMs,
    attempts: 1,
    latencyMs: Math.max(1, completedMs - startMs),
  };
}
